// The TODO list of a worktree: written by the assistant, kept up to date by every agent in the tree, and read by
// the reader in the row.
//
// One list per WORKTREE, keyed the way the board's row already is (`keyOf(project, path)`, shared with
// public/app.js), not per thread: a tree outlives its threads, and the section the reader asked for is on the row.
// The store lives beside the panel's job store — never inside the worktree, where it would be git noise and a merge
// conflict — and it is written atomically like the panel's other stores.
//
// The file-race problem the other shared-task-list systems fight does not exist here: every writer in this fleet
// (the assistant, every worker's harvested final message, the reader's own edits in the page) goes through this one
// Node process, so this module is the single writer and serialises by construction.
//
// The schema, and why each field is there:
//
//   id         a monotonically increasing integer WITHIN this list, never reused. A stale report that says
//              `TODO DONE 3` months later cannot close a different item, because 3 is never handed out twice.
//   text       what has to happen, in the words of whoever wrote it.
//   status     todo | doing | done | dropped.
//   owner      the thread that claimed or completed it (null when nobody has).
//   claimedAt  when it was claimed — how a crashed agent's stale claim is spotted and taken over.
//   files      optional: what the item touches, so two agents do not edit the same thing.
//   note       optional: why it was dropped, what is left, what the reader said.
//   at         when the item last CHANGED (not when it was created).
//   by         who changed it: `worker:<thread>` | `assistant` | `reader`.
//
// Nothing here invents an item, and nothing here marks anything done on its own: a wrong auto-completion is worse
// than an unfinished line, so the panel only ever applies a change somebody actually wrote.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { jobTreePath } from "./job-trees.js";

export const TODOS_VERSION = 1;
export const TODO_STATUSES = ["todo", "doing", "done", "dropped"];
// What "incomplete" means for the collapsed line: the reader asked for the OLDEST item yet to be completed, and
// `doing` is not completed either.
export const TODO_OPEN = ["todo", "doing"];
export const TODO_JOURNAL_CAP = 60;
// HOW LONG A CHANGE MAY SIT IN MEMORY BEFORE THE FILE IS WRITTEN (queue row 1821). Every mutation used to write the
// whole store synchronously on its own turn: on the live state, one save of todos.json is 142.1 ms p50 and 149.3 ms
// max over six calls (16.7 MB, 3,219 lists, 15,199 items, 25,959 journal entries), and a turn's final message
// carrying six TODO lines paid it six times in a row, because the harvest is one request's turn. No reader is served
// from the file: `this.lists` is the list every answer comes from, so the write is the store's own business, and a
// burst of changes inside one window costs ONE write instead of one per change. The window is the same 700 ms the job
// store waits (lib/jobs/persist.js PERSIST_DEBOUNCE_MS) and it means the same thing there: a reader of the FILE - a
// backup tool, the next process after a restart - is answered by `flush()`, not by the clock.
export const TODO_WRITE_MS = 700;
// How long a row's built view stays good: long enough that a poll's rebuild is free, short enough that an age line
// ("2d ago") never lags a visible change.
const TODO_ROW_FRESH_MS = 30_000;
const TODO_ROW_CACHE_CAP = 512;
export const TODO_TEXT_CAP = 400;

// One key, two spellings of the same tree. `keyOf(project, path)` in public/app.js is exactly `${project}::${path}`
// over the row's forward-slashed path (lib/scan.js), so normalising here is what makes the page's key and the
// store's key the same string.
export const normTodoPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
export const todoKey = (project, treePath) => `${String(project ?? "")}::${normTodoPath(treePath)}`;
export const isTodoStatus = (s) => TODO_STATUSES.includes(String(s || "").toLowerCase());

// ONE FLEET LOOKUP TABLE, BUILT ONCE FOR A PASS (queue row 1655). `treeFor` asks the provider for the whole fleet and
// walks it, so a caller that resolves every row of a board pays the fleet once PER ROW: on the live board that was 744
// provider calls, each allocating the ~880 trees server.js panelTrees() returns, and together they were most of a
// 587 ms withTodos pass. The index is the same comparison `treeFor` makes, made once: an exact lowercase path map, and
// the prefixes longest first, which is the order its filter-and-sort answered with. A pass builds it and throws it
// away, so a scan that adds a tree between two passes is read by the next one.
export function buildTreeIndex(trees = []) {
  const exact = new Map();
  const prefixes = [];
  for (const t of Array.isArray(trees) ? trees : []) {
    if (!t || !t.path) continue;
    const p = normTodoPath(t.path).toLowerCase();
    if (!p || exact.has(p)) continue;
    exact.set(p, t);
    prefixes.push({ path: p, tree: t });
  }
  // Longest prefix first, and the sort is stable, so two trees whose paths are the same length answer in fleet order -
  // the same one the filter-and-sort in treeFor picked.
  prefixes.sort((a, b) => b.path.length - a.path.length);
  return { exact, prefixes };
}
// The answer `treeFor` would give, from the index instead of the provider: the exact tree, else the longest tree path
// the asked path sits inside - never a path under another tree's `.worktrees/` folder, which is a different tree.
export function treeInIndex(index, treePath) {
  const want = normTodoPath(treePath).toLowerCase();
  if (!want || !index) return null;
  const exact = index.exact.get(want);
  if (exact) return exact;
  for (const { path: base, tree } of index.prefixes) {
    if (!want.startsWith(`${base}/`)) continue;
    if (want.slice(base.length + 1).startsWith(".worktrees/")) continue;
    return tree;
  }
  return null;
}

const oneLine = (s, n = 200) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const clip = (s, n) => (String(s ?? "").length > n ? String(s).slice(0, n) : String(s ?? ""));
const nowIso = () => new Date().toISOString();

// ---- the pure half -----------------------------------------------------------------------------------------------
// Everything below is a pure function of the items, so the collapsed line, the counts and the proposals are testable
// without a panel, a store or a browser.

// The item the collapsed strip reads: the LOWEST id whose status is todo or doing. Out-of-order completion is the
// normal case — a later item finished first is not what the reader wants to be told about — so this is deliberately
// not "the most recently touched item".
export function oldestOpen(items = []) {
  let best = null;
  for (const item of items) {
    if (!TODO_OPEN.includes(String(item?.status || ""))) continue;
    if (!best || Number(item.id) < Number(best.id)) best = item;
  }
  return best;
}

export function todoCounts(items = []) {
  const out = { total: items.length, done: 0, dropped: 0, doing: 0, open: 0 };
  for (const item of items) {
    const s = String(item?.status || "");
    if (s === "done") out.done += 1;
    else if (s === "dropped") out.dropped += 1;
    else if (s === "doing") out.doing += 1;
    if (TODO_OPEN.includes(s)) out.open += 1;
  }
  return out;
}

// `ageMs` is measured against a caller-supplied clock so a test can drive it without waiting.
export function itemAge(item, now = Date.now()) {
  const at = Date.parse(String(item?.at || ""));
  if (!Number.isFinite(at)) return null;
  return Math.max(0, now - at);
}

// What a row carries: the counts, the OLDEST incomplete item, and nothing that would grow the row.
export function todoSummary(items = [], { now = Date.now() } = {}) {
  const counts = todoCounts(items);
  const oldest = oldestOpen(items);
  return {
    ...counts,
    nextId: items.reduce((n, i) => Math.max(n, Number(i?.id) || 0), 0) + 1,
    oldest: oldest
      ? {
          id: oldest.id,
          text: oldest.text,
          status: oldest.status,
          owner: oldest.owner || null,
          by: oldest.by || null,
          at: oldest.at || null,
          ageMs: itemAge(oldest, now),
        }
      : null,
  };
}

// The glyph the strip draws per status. Kept beside the statuses so the two cannot drift.
export const TODO_GLYPH = { todo: "□", doing: "▶", done: "✓", dropped: "⊘" };

// ---- the action lines --------------------------------------------------------------------------------------------
// ONE grammar, read by three callers: the assistant's own reply (lib/assistant/actions.js), a worker's final message
// (harvested at the end of a run) and the reader's edits (which do not go through text at all, but share the ops).
//
//   TODO <text>                     add, in the tree this reply is about
//   TODO IN <tree> | <text>         add, in the named tree
//   TODO ADD <text>                 the same as `TODO <text>`, spelled out
//   TODO DONE <id>                  mark done
//   TODO DOING <id>                 claim it
//   TODO DROP <id>                  drop it
//   TODO REOPEN <id>                put a done/dropped item back to todo
//   (each of the four id forms also accepts `IN <tree> | <id>` in EITHER position: `TODO IN <tree> | DROP 7`
//   and `TODO DROP IN <tree> | 7` are the same line)
//
// THE IN CLAUSE IS READ AT THE HEAD **AND** AFTER THE OP WORD. It used to be read only at the head, so the spelling
// agents actually write - `TODO DROP IN <tree path> | 55` - was not a target at all: the id read `IN <path> | 55`,
// the line came back as "TODO DROP needs an item id", and with no target on it the turn's SPAWN was the only tree
// left to blame (`no TODO list exists for the tree the SPAWN above names`, even on a turn carrying no SPAWN). The
// directory was on the line the whole time; the parser was the only thing not reading it.
//
// In every id form the id is the LEADING integer and a trailing reason is ignored: `TODO DROP 2 — obsolete` drops
// item 2 exactly as `TODO DROP 2` does. Reading the whole argument as the id refused the line whole while the writer
// was already telling the reader it had dropped the item, so the list and the prose disagreed. A missing id, and an
// argument that does not START with an integer (`TODO DROP reason`), are still refused.
//
// Nothing is dropped in silence: a line that looks like a TODO line and cannot be read comes back with an `error`,
// and the caller is expected to SAY it (on the card, in the journal) rather than swallow it.
const TODO_OP_WORDS = ["ADD", "DONE", "DOING", "DROP", "REOPEN"];
const ID_OPS = { DONE: "done", DOING: "doing", DROP: "drop", REOPEN: "reopen" };

export function parseTodoLines(text) {
  const out = [];
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!/^TODO\b/i.test(line)) continue;
    const body = line.replace(/^TODO\b/i, "").trim();
    if (!body) {
      out.push({ op: "add", id: null, text: "", target: null, raw: line, error: "a TODO line needs some text" });
      continue;
    }
    // `IN <tree> | <rest>` on any op. The pipe is the separator, exactly as SPAWN uses it: a Windows path carries
    // colons, so a colon cannot also be the field break. The clause is read at the HEAD of the body and, for the
    // four id forms, again after the op word - `TODO IN <tree> | DROP 7` and `TODO DROP IN <tree> | 7` are one
    // line, and an explicit IN is the tree the line means whichever position it was written in.
    const IN_CLAUSE = /^IN\s+(.+?)\s*\|\s*([^]*)$/i;
    const dirOf = (raw) => String(raw ?? "").trim().replace(/^["']|["']$/g, "");
    let target = null;
    let rest = body;
    const inHead = IN_CLAUSE.exec(body);
    if (inHead) {
      target = dirOf(inHead[1]);
      rest = inHead[2].trim();
      if (!target) {
        out.push({ op: "add", id: null, text: "", target: null, raw: line, error: "TODO IN needs a worktree (a path, a directory name, a branch or a thread)" });
        continue;
      }
    }
    const word = /^([A-Za-z]+)\b\s*([^]*)$/.exec(rest);
    const opWord = word && TODO_OP_WORDS.includes(word[1].toUpperCase()) ? word[1].toUpperCase() : null;
    if (opWord && ID_OPS[opWord]) {
      // The id is the LEADING integer; anything after it is the author's reason for the change and is not part of the
      // id. A reason is a trailing word, not a run of digits glued to the number, so `2x` is still refused rather than
      // read as item 2 — the id has to end at a boundary (whitespace, punctuation, the end of the line).
      let arg = String(word[2] || "").trim();
      // `TODO DROP IN <tree> | 55`: the IN after the op word is the same clause, read here and taken out of the
      // argument. It only wins when the line named no tree at the head - one line names one tree.
      if (!target) {
        const inTail = IN_CLAUSE.exec(arg);
        if (inTail) {
          const named = dirOf(inTail[1]);
          if (!named) {
            out.push({ op: ID_OPS[opWord], id: null, text: "", target: null, raw: line, error: "TODO IN needs a worktree (a path, a directory name, a branch or a thread)" });
            continue;
          }
          target = named;
          arg = inTail[2].trim();
        }
      }
      const idm = /^#?(\d+)(?![0-9A-Za-z_])/.exec(arg);
      if (!idm) {
        out.push({
          op: ID_OPS[opWord],
          id: null,
          text: "",
          target,
          raw: line,
          error: `TODO ${opWord} needs an item id${arg ? ` (got “${oneLine(arg, 40)}”)` : ""} — the ids are the numbers the panel lists with the items`,
        });
        continue;
      }
      out.push({ op: ID_OPS[opWord], id: Number(idm[1]), text: "", target, raw: line, error: null });
      continue;
    }
    if (opWord === "ADD") rest = String(word[2] || "").trim();
    if (!rest) {
      out.push({ op: "add", id: null, text: "", target, raw: line, error: `TODO ${opWord || ""}`.trim() + " needs some text" });
      continue;
    }
    out.push({ op: "add", id: null, text: clip(rest, TODO_TEXT_CAP), target, raw: line, error: null });
  }
  return out;
}

// The block the panel prepends to a worker's brief (and to a steer). It carries the list WITH ITS IDS — an agent
// cannot mark an item done without knowing which number it is — and the standing instruction, whose last line is
// the one the reader named as the hard part: reconcile against your own commits before you finish.
export function todoBlock(items = [], { where = "", project = "", standing = true } = {}) {
  const lines = [];
  lines.push(`TODO — the list for this worktree${where ? ` (${where})` : ""}${project ? ` in project ${project}` : ""}, kept by the panel:`);
  if (!items.length) {
    lines.push("  (empty — nothing has been written down for this tree yet)");
  } else {
    for (const item of items) {
      const id = String(item.id).padStart(2, " ");
      const owner = item.owner ? ` · ${item.owner}` : "";
      const note = item.note ? ` — ${oneLine(item.note, 120)}` : "";
      lines.push(`  ${id}. [${String(item.status || "todo").padEnd(7)}] ${oneLine(item.text, 220)}${owner}${note}`);
    }
    const c = todoCounts(items);
    lines.push(`  (${c.done}/${c.total} done${c.dropped ? `, ${c.dropped} dropped` : ""})`);
  }
  if (!standing) return lines.join("\n");
  lines.push("Keep it current as you work — write these lines on their own lines in your FINAL message, because the panel reads the list out of your last words and not out of the middle of your transcript:");
  lines.push("  TODO DONE <id>      an item YOUR OWN work has just closed (do this as you go, not at the end)");
  lines.push("  TODO DOING <id>     you are starting it now");
  lines.push("  TODO ADD <text>     something you found that has to be fixed too");
  lines.push("  TODO DROP <id>      it no longer applies — a reason after the id is fine and is not read as part of it");
  lines.push("  (each of those also takes `IN <tree> | <id>` when you mean a different worktree)");
  lines.push("BEFORE YOU END YOUR TURN, RECONCILE THIS LIST AGAINST WHAT YOU ACTUALLY COMMITTED: run `git log --oneline <base>..HEAD` on this branch and mark done every item your own commits already closed. Nothing else closes them — the panel never marks an item done on its own, and a run that leaves commits while claiming nothing is reported to the reader as unfinished.");
  return lines.join("\n");
}

// What a run that left commits and claimed nothing may PROPOSE (never do). A commit subject and an item share a few
// long words is a hint worth showing the reader; it is a proposal and the card says so.
const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "when", "them", "then", "than", "over", "under", "item", "list", "todo", "done", "worktree", "branch", "commit", "commits", "panel", "agent", "agents", "file", "files", "code"]);
export function words(s) {
  return new Set(
    String(s ?? "")
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 4 && !STOP.has(w)),
  );
}

export function proposeClosed(items = [], subjects = [], { max = 3 } = {}) {
  const commits = (subjects || []).map((s) => ({ raw: String(s), words: words(String(s).replace(/^[0-9a-f]{7,}\s+/i, "")) }));
  const out = [];
  for (const item of items) {
    if (!TODO_OPEN.includes(String(item?.status || ""))) continue;
    const mine = words(item.text);
    if (!mine.size) continue;
    for (const c of commits) {
      let shared = 0;
      for (const w of mine) if (c.words.has(w)) shared += 1;
      if (shared >= 2) {
        out.push({ id: item.id, text: item.text, because: oneLine(c.raw, 90), shared });
        break;
      }
    }
    if (out.length >= max) break;
  }
  return out;
}

// ---- the store ---------------------------------------------------------------------------------------------------
// THE STORES THAT OWE A WRITE, AND THE ONE HOOK THAT WRITES THEM ON THE WAY OUT (queue row 1821). A change is now
// answered from memory and written when its window elapses, so an ending process owes a write the timer will never
// reach. A panel has one store; a test file can build a dozen, so the hook is installed once per process and walks
// this set instead of each store owning a listener nobody else can see. The exit event allows no asynchronous work, so
// the flush it runs is the synchronous one - the same writer a change's own window timer uses.
const armedStores = new Set();
let exitFlushInstalled = false;
function installExitFlush() {
  if (exitFlushInstalled) return;
  exitFlushInstalled = true;
  process.once("exit", () => {
    for (const store of [...armedStores]) {
      try {
        store.flush({ fromEnding: true });
      } catch {
        /* an ending process reports nothing; a write it could not do is already a line the store logged */
      }
    }
  });
}

export class TodoLists {
  // `trees` and `jobs` are the two things this store cannot know by itself: which worktrees the panel has (to turn
  // a name, a branch or a tag into a project+path) and the job store (to turn a THREAD into the tree it ran in).
  // Both are providers rather than values, so they can be wired after construction (server.js).
  constructor({ file = null, log = () => {}, trees = null, jobs = null, writeWindowMs = TODO_WRITE_MS } = {}) {
    this.file = file;
    this.log = log;
    this.treesProvider = trees;
    this.jobsProvider = jobs;
    this.lists = new Map();
    this.loaded = false;
    // The row view is rebuilt per tree per snapshot build (see forRow): `rev` moves on every CHANGE, so a cached view
    // can never outlive the list it was built from. It moved from the write to the change when the write was deferred
    // (queue row 1821): a row must not keep showing the list as it was for the length of a write window.
    this.rev = 0;
    this.rowCache = new Map();
    // The deferred write's own state: the window a change waits, the timer it armed, whether a write is owed, how many
    // writes this store has actually performed, and whether the folder was there when the change was accepted (which
    // is how an ending process tells a torn-down sandbox from a fresh install).
    this.writeWindowMs = Number.isFinite(Number(writeWindowMs)) && Number(writeWindowMs) >= 0 ? Number(writeWindowMs) : TODO_WRITE_MS;
    this.writeTimer = null;
    this.pendingSave = false;
    this.writes = 0;
    this.writeDirSeen = false;
  }

  load() {
    if (this.loaded) return this;
    this.loaded = true;
    if (!this.file) return this;
    try {
      const raw = JSON.parse(readFileSync(this.file, "utf8"));
      const lists = raw && typeof raw === "object" && raw.lists && typeof raw.lists === "object" ? raw.lists : {};
      for (const [key, rec] of Object.entries(lists)) {
        if (!rec || typeof rec !== "object") continue;
        const items = (Array.isArray(rec.items) ? rec.items : [])
          .filter((i) => i && Number.isFinite(Number(i.id)) && String(i.text || "").trim())
          .map((i) => ({
            id: Number(i.id),
            text: String(i.text),
            status: isTodoStatus(i.status) ? String(i.status).toLowerCase() : "todo",
            owner: i.owner || null,
            claimedAt: i.claimedAt || null,
            files: Array.isArray(i.files) ? i.files.map(String) : [],
            note: i.note ? String(i.note) : "",
            at: i.at || null,
            by: i.by || null,
          }));
        // `nextId` is DERIVED on load rather than trusted: a file written by an older build (or edited by hand)
        // must never be able to hand the same id out twice, which is the one property the whole scheme rests on.
        const nextId = Math.max(Number(rec.nextId) || 1, items.reduce((n, i) => Math.max(n, i.id), 0) + 1);
        this.lists.set(key, {
          key,
          project: rec.project || String(key).split("::")[0] || null,
          path: normTodoPath(rec.path || String(key).slice(String(key).indexOf("::") + 2)),
          nextId,
          items,
          // A reconcile's proposal is a QUESTION kept beside the list, not a change to it: it survives a reload so a
          // reader who comes back still sees what the ⟳ thought looked closed, and it is cleared by the first real
          // change to the list (see `write`).
          proposal: (Array.isArray(rec.proposal) ? rec.proposal : [])
            .filter((p) => p && Number.isFinite(Number(p.id)))
            .map((p) => ({ id: Number(p.id), text: String(p.text || ""), because: String(p.because || ""), matched: p.matched || null, at: p.at || null })),
          journal: (Array.isArray(rec.journal) ? rec.journal : []).slice(-TODO_JOURNAL_CAP),
        });
      }
    } catch (err) {
      if (existsSync(this.file)) this.log(`todos: could not read ${this.file} (${String((err && err.message) || err)}) — starting empty`);
    }
    return this;
  }

  get size() {
    this.load();
    return this.lists.size;
  }

  list(key) {
    this.load();
    return (key && this.lists.get(key)) || null;
  }

  items(key) {
    return this.list(key)?.items || [];
  }

  // Create-on-demand: a list is a fact about a tree, not something the reader has to make first.
  ensure({ project, path: treePath, key: listKey = null } = {}) {
    this.load();
    const at = this.canonical({ project, path: treePath, key: listKey });
    const key = at.key;
    if (!key) return null;
    const prev = this.lists.get(key);
    if (prev) {
      if (project && !prev.project) prev.project = String(project);
      return prev;
    }
    const rec = { key, project: String(project || at.project || key.split("::")[0]), path: at.path, nextId: 1, items: [], proposal: [], journal: [] };
    this.lists.set(key, rec);
    return rec;
  }

  // One tree, one key, one path. A caller may hand over a directory INSIDE a tree (a job's cwd can be `…/lib`), so
  // the path is canonicalised to the tree the panel knows before it becomes part of a key or of a record.
  //
  // A caller that has ALREADY resolved its target (a `TODO IN` line, see resolve) hands over that key and it wins:
  // the key a resolution answered with is the key the write must land on, even if the row list moved underneath it.
  canonical({ project = null, path: treePath = null, key: listKey = null, index = null } = {}) {
    if (listKey) {
      const s = String(listKey);
      const i = s.indexOf("::");
      if (i < 0) return { key: null, project: project || null, path: normTodoPath(treePath) || null };
      return { key: s, project: s.slice(0, i) || project || null, path: normTodoPath(s.slice(i + 2)) };
    }
    const p = normTodoPath(treePath);
    if (!p) return { key: null, project: project || null, path: null };
    // `index` is a pass's own fleet table (buildTreeIndex/treeIndex): the same answer as treeFor, without asking the
    // provider once per row. A caller that resolves a single path passes nothing and pays treeFor's walk.
    const found = index ? treeInIndex(index, p) : this.treeFor(p);
    const resolvedProject = project || found?.project || this.projectForPath(p);
    const resolvedPath = found?.path ? normTodoPath(found.path) : p;
    return { key: resolvedProject ? todoKey(resolvedProject, resolvedPath) : null, project: resolvedProject, path: resolvedPath };
  }

  // `${project}::${path}`, with the project resolved from the panel's own trees when the caller does not know it
  // (a worker's card carries a path; the assistant's line may name only a directory).
  keyFor(args = {}) {
    return this.canonical(args).key;
  }

  trees() {
    if (typeof this.treesProvider !== "function") return [];
    try {
      const out = this.treesProvider() || [];
      return out.filter((t) => t && t.path);
    } catch {
      return [];
    }
  }

  // The fleet table a pass resolves its rows against (queue row 1655): one provider call, built once, handed to
  // every forRow in the pass. `withTodos` builds one per core pass; a single lookup elsewhere still uses treeFor.
  treeIndex() {
    return buildTreeIndex(this.trees());
  }

  // The tree a path names: exact, then "a directory inside it" (a job's cwd can be `…/lib`). A path under
  // another tree's `.worktrees/` folder is a DIFFERENT tree and never a directory inside its host: folding it
  // onto the host is how a `TODO IN <worktree path>` line changed the PROJECT's own list (row 881).
  treeFor(treePath) {
    const want = normTodoPath(treePath).toLowerCase();
    if (!want) return null;
    const exact = this.treeAt(treePath);
    if (exact) return exact;
    const all = this.trees();
    return (
      all
        .filter((t) => {
          const base = normTodoPath(t.path).toLowerCase();
          if (!want.startsWith(`${base}/`)) return false;
          return !want.slice(base.length + 1).startsWith(".worktrees/");
        })
        .sort((a, b) => normTodoPath(b.path).length - normTodoPath(a.path).length)[0] || null
    );
  }

  // The tree at EXACTLY this path - never a directory inside another tree. This is the only lookup a named
  // path may use: a worktree that is not a row is not its project, and must never be answered as one.
  treeAt(treePath) {
    const want = normTodoPath(treePath).toLowerCase();
    if (!want) return null;
    return this.trees().find((t) => normTodoPath(t.path).toLowerCase() === want) || null;
  }

  // A list the store ALREADY keeps at this path, matched exactly (optionally inside one project). A target
  // naming a tree the panel has stopped scanning - a released row, a worktree cut a second ago - still has a
  // list when the store holds one, and that list is the one the writer meant. It is never the project's.
  listAt(treePath, project = null) {
    this.load();
    const want = normTodoPath(treePath).toLowerCase();
    if (!want) return null;
    const wantProject = String(project ?? "").toLowerCase();
    for (const rec of this.lists.values()) {
      if (normTodoPath(rec.path).toLowerCase() !== want) continue;
      if (wantProject && String(rec.project || "").toLowerCase() !== wantProject) continue;
      return { key: rec.key, project: rec.project, path: rec.path };
    }
    return null;
  }

  // A tree named the way an agent writes it: a path, a directory name, a branch, a six-hex tag, a project::path key,
  // or a THREAD (which is how the assistant can name a tree it only knows by its card). Several matches are refused
  // with every candidate named - never silently picked.
  //
  // A target resolves to EXACTLY ONE list key. A path or a `project::path` key is answered by itself - a tree the
  // panel knows, or a list the store already keeps at that path - and never by a name that happens to match the
  // same string; when neither exists it is REFUSED BY NAME. It is never folded onto the project that contains it:
  // that fold is row 881, where `TODO IN <worktree path> | DONE 9` closed three of the project's own items.
  resolve(target, { allTrees = null, treeIndex = null, jobByThread = null } = {}) {
    const asked = String(target ?? "").trim().replace(/^["']|["']$/g, "");
    if (!asked) return { ok: false, error: "no worktree named" };
    const trees = Array.isArray(allTrees) ? allTrees : this.trees();
    const index = treeIndex || buildTreeIndex(trees);
    const exactAt = (p) => {
      const want = normTodoPath(p).toLowerCase();
      return want ? index.exact.get(want) || null : null;
    };
    const projectInIndex = (treePath) => {
      const want = normTodoPath(treePath).toLowerCase();
      if (!want) return null;
      const exact = index.exact.get(want);
      if (exact?.project) return exact.project;
      for (const { path: base, tree } of index.prefixes) {
        if (want.startsWith(`${base}/`)) return tree.project || null;
      }
      return null;
    };
    const jobs = jobByThread ? null : typeof this.jobsProvider === "function" ? this.jobsProvider() : null;
    const found = [];
    const push = (how, t) => {
      if (!t?.path) return;
      const key = todoKey(t.project, t.path);
      if (!found.some((f) => f.key === key)) found.push({ key, project: t.project, path: normTodoPath(t.path), branch: t.branch || null, how });
    };
    const answer = () => {
      const unique = [...new Map(found.filter((f) => f.project).map((f) => [f.key, f])).values()];
      if (unique.length === 1) return { ok: true, ...unique[0] };
      if (unique.length > 1) return { ok: false, error: `“${asked}” names ${unique.length} list keys`, candidates: unique.map((f) => f.path) };
      return { ok: false, error: `“${asked}” names no worktree, project or list - nothing was written` };
    };
    // 1. The key as written, then a real path. BOTH are matched exactly, and a path or a key that matches nothing
    // is REFUSED on the spot: a path is never re-read as a name, and never folded onto the project that holds it.
    const isPath = asked.includes("::") || /\\/.test(asked) || /^[A-Za-z]:[\\/]/.test(asked) || /^\//.test(asked) || /^\.\.?\//.test(asked);
    if (isPath) {
      if (asked.includes("::")) {
        const [project, ...rest] = asked.split("::");
        const p = rest.join("::");
        const t = exactAt(p);
        if (t) push("the row's own key", { ...t, project: t.project || project });
        else {
          const at = this.listAt(p, project);
          if (at) push("the list at that key", at);
        }
      }
      if (/[\\/]/.test(asked)) {
        const t = exactAt(asked);
        if (t) push("that path", t);
        else {
          const at = this.listAt(asked);
          if (at) push("the list at that path", at);
        }
      }
      return answer();
    }
    // 2. A six-hex tag - the one part of a name a rename keeps.
    const tag = /(?:^|[^0-9a-z])([0-9a-f]{6})(?:$|[^0-9a-z])/i.exec(asked);
    if (tag) {
      const hex = tag[1].toLowerCase();
      for (const t of trees) {
        if (normTodoPath(t.path).split("/").filter(Boolean).pop()?.toLowerCase().endsWith(`-${hex}`)) push("its six-hex tag", t);
      }
    }
    // 3. A branch name, and 4. a directory leaf.
    const askedLower = asked.toLowerCase();
    for (const t of trees) {
      const leaf = normTodoPath(t.path).split("/").filter(Boolean).pop() || "";
      if (t.branch && String(t.branch).toLowerCase() === askedLower) push("its branch", t);
      else if (leaf.toLowerCase() === askedLower) push("its directory name", t);
    }
    // 5. A thread: the tree that thread ran in (its first turn's own record).
    const jobMap = jobByThread || TodoLists.buildJobThreadMap(jobs);
    if (jobMap) {
      const job = jobMap.get(asked) || null;
      if (job) {
        // The run's own tree first: the owner record can be the checkout that CONTAINS the tree, and a TODO list
        // filed on the parent row is a list the worker cannot see (lib/job-trees.js).
        for (const p of [jobTreePath(job), job.worktreePath, job.cwd]) {
          if (!p) continue;
          const t = treeInIndex(index, p);
          push(`the tree thread ${asked} ran in`, t || { project: job.project ? job.project : projectInIndex(index, p), path: p });
          break;
        }
      }
    }
    // 6. A project name, when that project has exactly ONE tree: the assistant's `TODO IN <project>`.
    const proj = trees.filter((t) => String(t.project).toLowerCase() === askedLower);
    if (proj.length === 1) push("the only tree in that project", proj[0]);
    return answer();
  }

  static buildJobThreadMap(jobs) {
    if (!jobs?.jobs || typeof jobs.jobs.values !== "function") return null;
    const map = new Map();
    for (const j of jobs.jobs.values()) {
      if (j && j.thread != null && !map.has(j.thread)) map.set(j.thread, j);
    }
    return map;
  }

  // The project a path belongs to, from the panel's own registry/rows: the last resort when a caller knows only a
  // directory. Prefix match, longest first, so a worktree inside a project is still that project's.
  projectForPath(treePath) {
    const want = normTodoPath(treePath).toLowerCase();
    if (!want) return null;
    const all = this.trees();
    const exact = all.find((t) => normTodoPath(t.path).toLowerCase() === want);
    if (exact?.project) return exact.project;
    return (
      all
        .filter((t) => want.startsWith(`${normTodoPath(t.path).toLowerCase()}/`))
        .sort((a, b) => normTodoPath(b.path).length - normTodoPath(a.path).length)[0]?.project || null
    );
  }

  // ---- writes ----------------------------------------------------------------------------------------------------
  // Every write goes through here: it stamps the item, journals who did it and why, saves, and returns a result the
  // caller is expected to SAY. `by` is `worker:<thread>` / `assistant` / `reader` — never guessed.
  write({ project = null, path: treePath = null, key: listKey = null, op, id = null, text = "", status = null, by = null, owner = null, files = null, note = null, from = null }) {
    this.load();
    const key = this.canonical({ project, path: treePath, key: listKey }).key;
    if (!key) return { ok: false, error: `no project could be worked out for ${treePath || "(no path)"} - the list is keyed on the row` };
    // A LIST IS CREATED BY AN ADD AND BY NOTHING ELSE. `ensure` used to run for every op, so a DONE, DROP or REOPEN
    // aimed at a tree whose list did not exist yet CREATED the list on its way to refusing the id - a refusal that
    // leaves a list behind is a drop that invented the list it was refused on. A status change needs the list to be
    // there already and says so with the directory it tried, and nothing is written.
    const held = this.list(key);
    if (!held && op !== "add") {
      const where = this.canonical({ key }).path || key;
      return { ok: false, op, key, error: `no TODO list exists for ${where} - only an add creates one, and nothing was written` };
    }
    const rec = this.ensure({ project, path: treePath, key });
    const at = nowIso();
    const who = String(by || owner || "unknown");
    const journal = (entry) => {
      rec.journal.push({ at, by: who, op, id: entry?.id ?? id ?? null, text: entry?.text ?? oneLine(text, 160), from: from || null });
      if (rec.journal.length > TODO_JOURNAL_CAP) rec.journal = rec.journal.slice(-TODO_JOURNAL_CAP);
    };

    if (op === "add") {
      const body = oneLine(text, TODO_TEXT_CAP);
      if (!body) return { ok: false, error: "an item needs some text" };
      const item = {
        id: rec.nextId,
        text: body,
        status: isTodoStatus(status) ? String(status).toLowerCase() : "todo",
        owner: owner || null,
        claimedAt: TODO_OPEN.includes(String(status || "todo")) && owner ? at : null,
        files: Array.isArray(files) ? files.map(String) : [],
        note: note ? oneLine(note, 400) : "",
        at,
        by: who,
      };
      rec.nextId += 1;
      rec.items.push(item);
      journal(item);
      this.save();
      return { ok: true, op, key, list: rec, item };
    }

    const item = rec.items.find((i) => Number(i.id) === Number(id));
    if (!item) {
      // Said, never swallowed: an id that does not exist in this list is the one line a stale report writes.
      const highest = rec.items.reduce((n, i) => Math.max(n, i.id), 0);
      return {
        ok: false,
        op,
        key,
        list: rec,
        error: `no item ${id} in this list${highest ? ` — its ids run 1..${highest}` : " — it has no items yet"}`,
      };
    }

    if (op === "edit") {
      const body = oneLine(text, TODO_TEXT_CAP);
      if (!body) return { ok: false, op, key, list: rec, error: "an item needs some text" };
      item.text = body;
    } else if (op === "note") {
      item.note = note ? oneLine(note, 400) : "";
    } else if (op === "files") {
      item.files = Array.isArray(files) ? files.map(String) : [];
    } else if (op === "status") {
      const want = String(status || "").toLowerCase();
      if (!isTodoStatus(want)) return { ok: false, op, key, list: rec, error: `“${status}” is not one of ${TODO_STATUSES.join(" / ")}` };
      item.status = want;
      if (TODO_OPEN.includes(want)) item.claimedAt = want === "doing" ? at : item.claimedAt || null;
      else item.claimedAt = null;
    } else {
      return { ok: false, op, key, list: rec, error: `unknown todo op “${op}”` };
    }
    item.at = at;
    item.by = who;
    if (owner) item.owner = owner;
    if (note !== null && op !== "note") item.note = note ? oneLine(note, 400) : "";
    if (files !== null && op !== "files") item.files = Array.isArray(files) ? files.map(String) : [];
    // The list moved, so a reconcile's proposal no longer describes it: any change to an item settles it. An `add` is
    // the one write that leaves the proposal standing — a new line does not answer a question about the old ones.
    rec.proposal = [];
    journal(item);
    this.save();
    return { ok: true, op, key, list: rec, item };
  }

  // The four status changes the action lines map to, plus the reader's own buttons.
  setStatus(args) {
    const map = { done: "done", doing: "doing", drop: "dropped", dropped: "dropped", reopen: "todo", todo: "todo" };
    const want = map[String(args?.op || "").toLowerCase()];
    if (!want) return { ok: false, error: `unknown todo op “${args?.op}”` };
    return this.write({ ...args, op: "status", status: want });
  }

  // Apply a batch of parsed action lines (parseTodoLines) to this tree's list — the ONE path every writer takes:
  // the assistant's reply, a worker's harvested final message, and the reader's page all end up here. Each line
  // comes back with its own result, so the caller can say the refusals instead of dropping them: a line whose id
  // is not in the list, or whose text is empty, is a failure with a reason and never a silent no-op.
  //
  // A line that carries its own `IN <tree>` is resolved first; when it names nothing the panel knows, or names
  // several trees, THAT is the refusal — a change is never guessed into a tree.
  applyLines({ project = null, path: treePath = null, lines = [], by = "assistant", owner = null, from = null } = {}) {
    const results = [];
    let resolveCtx = null;
    for (const line of Array.isArray(lines) ? lines : []) {
      if (!line || typeof line !== "object") continue;
      const base = { project, path: treePath, by, owner, from: from || line.op || null };
      let args = base;
      if (line.target) {
        if (!resolveCtx) {
          const allTrees = this.trees();
          const jobs = typeof this.jobsProvider === "function" ? this.jobsProvider() : null;
          resolveCtx = {
            allTrees,
            treeIndex: buildTreeIndex(allTrees),
            jobByThread: TodoLists.buildJobThreadMap(jobs),
          };
        }
        const hit = this.resolve(line.target, resolveCtx);
        if (!hit.ok) {
          // The refusal keeps the target AS WRITTEN: it is what the journal line says, and a name the reader
          // can match against the tree they meant (row 881's three project items were closed by a line that
          // named a worktree the panel could not place).
          results.push({
            ok: false,
            op: line.op,
            id: line.id ?? null,
            text: line.text || "",
            raw: line.raw || "",
            target: line.target,
            error: hit.error,
            candidates: hit.candidates || null,
          });
          continue;
        }
        args = { ...base, project: hit.project, path: hit.path, key: hit.key };
      }
      if (line.error) {
        results.push({ ok: false, op: line.op, id: line.id ?? null, text: line.text || "", raw: line.raw || "", target: line.target || null, error: line.error });
        continue;
      }
      let r;
      if (line.op === "add") r = this.write({ ...args, op: "add", text: line.text });
      else r = this.setStatus({ ...args, op: line.op, id: line.id });
      results.push({ ...r, op: line.op, id: line.id ?? null, text: line.text || "", raw: line.raw || "", target: line.target || null });
    }
    return results;
  }

  // A run's last words, harvested. This is the worker half of the protocol: an agent cannot call the panel, so it
  // writes `TODO DONE 3` on its own line and the panel reads it out of the message when the run settles. The lines
  // are applied under `by: "worker:<thread>"`, with the thread as the owner, and the journal records it.
  //
  // Returns the changes it made and the lines it refused, in the caller's own words — the card is where a refusal
  // is said. It never marks anything done on its own: only a line the worker actually wrote closes an item.
  harvest({ job = {}, finalText = "", by = null, owner = null } = {}) {
    const treePath = jobTreePath(job) || null; // the run's own directory; see lib/job-trees.js
    const project = job.project || this.projectForPath(treePath);
    const who = by || (job.thread ? `worker:${job.thread}` : "worker");
    const lines = parseTodoLines(finalText);
    if (!lines.length) return { lines: 0, changes: [], refused: [], key: this.keyFor({ project, path: treePath }) };
    const results = this.applyLines({ project, path: treePath, lines, by: who, owner: owner ?? job.thread ?? null, from: "worker" });
    return {
      lines: lines.length,
      key: this.keyFor({ project, path: treePath }),
      changes: results.filter((r) => r.ok).map((r) => ({ id: r.item?.id ?? r.id ?? null, op: r.op, text: r.item?.text || r.text || "", status: r.item?.status || null })),
      refused: results.filter((r) => !r.ok).map((r) => ({ op: r.op, id: r.id ?? null, text: r.text || "", raw: r.raw || "", error: r.error })),
    };
  }

  // The assistant's seeding of a new tree: the acceptance items of a brief, in order, as the list. One call, ids
  // handed out in order, and the journal says where they came from.
  seed({ project, path: treePath, texts = [], by = "assistant", owner = null, from = null }) {
    const out = [];
    for (const text of texts) {
      const r = this.write({ project, path: treePath, op: "add", text, by, owner, from });
      if (r.ok) out.push(r.item);
      else if (r.error) this.log(`todos: could not seed “${oneLine(text, 60)}” — ${r.error}`);
    }
    return out;
  }

  // The reconcile the ⟳ runs: what this tree's commits and touched files make look CLOSED. It writes a proposal beside
  // the list — shown on the row's TODO badge — and never touches a status: a wrong auto-completion is worse than an
  // unfinished line, so the only thing this method can do is ask. It journals the proposal once, so the list's own
  // journal carries the evidence, and an unchanged proposal writes nothing (a click that finds the same answer twice is
  // not two events).
  propose({ project = null, path: treePath = null, proposals = [], by = "panel" } = {}) {
    this.load();
    const key = this.keyFor({ project, path: treePath });
    const rec = key ? this.list(key) : null;
    if (!rec) return { ok: false, key, changed: false, proposals: [], error: `no TODO list for ${treePath || "(no path)"} — nothing to reconcile` };
    const at = nowIso();
    const next = (Array.isArray(proposals) ? proposals : [])
      .filter((p) => p && Number.isFinite(Number(p.id)) && String(p.because || "").trim())
      .map((p) => ({ id: Number(p.id), text: String(p.text || ""), because: oneLine(p.because, 120), matched: p.matched || null, at }));
    const sig = (list) => JSON.stringify((list || []).map((p) => [Number(p.id), String(p.because || "")]));
    const changed = sig(rec.proposal) !== sig(next);
    rec.proposal = next;
    if (changed) {
      const sentence = next.length
        ? `${next.length} item${next.length === 1 ? "" : "s"} look closed: ${next.map((p) => `#${p.id} “${oneLine(p.text, 60)}” (${p.because})`).join("; ")} — nothing marked done`
        : "no open item is named by this tree's commits or touched files";
      rec.journal.push({ at, by: String(by || "panel"), op: "reconcile", id: null, text: sentence, from: "refresh" });
      if (rec.journal.length > TODO_JOURNAL_CAP) rec.journal = rec.journal.slice(-TODO_JOURNAL_CAP);
      this.save();
    }
    return { ok: true, key, changed, proposals: next };
  }

  summary(key, { now = Date.now() } = {}) {
    const rec = this.list(key);
    if (!rec) return null;
    return { key: rec.key, project: rec.project, path: rec.path, ...todoSummary(rec.items, { now }) };
  }

  // Everything a row needs to draw the strip, journal included (the expanded strip quotes it).
  forRow(project, treePath, { now = Date.now(), journal = 6, index = null } = {}) {
    const key = this.keyFor({ project, path: treePath, index });
    const rec = key ? this.list(key) : null;
    if (!rec || !rec.items.length) return null;
    // THE ROW'S LIST WAS REBUILT FOR EVERY ROW OF EVERY SNAPSHOT. A build asks once per tree (155 on 2026-11-24) and
    // the panel rebuilds far more often than a list changes; measured then, this loop was ~1s of a build's 3.5s of
    // synchronous work. The answer depends only on the list (this.rev) and the clock (the ages), so it is kept until
    // the list is written or the ages are old enough to be worth recomputing.
    const hit = this.rowCache.get(key);
    if (hit && hit.rev === this.rev && now - hit.at < TODO_ROW_FRESH_MS) return hit.value;
    const value = {
      ...todoSummary(rec.items, { now }),
      // What the last ⟳ thought looked closed. On the row's badge, never applied: the reader's click is the only thing
      // that closes an item.
      proposal: rec.proposal || [],
      items: rec.items.map((i) => ({
        id: i.id,
        text: i.text,
        status: i.status,
        owner: i.owner || null,
        claimedAt: i.claimedAt || null,
        files: i.files || [],
        note: i.note || "",
        at: i.at || null,
        by: i.by || null,
        ageMs: itemAge(i, now),
      })),
      journal: rec.journal.slice(-journal),
    };
    if (this.rowCache.size > TODO_ROW_CACHE_CAP) this.rowCache.delete(this.rowCache.keys().next().value);
    this.rowCache.set(key, { rev: this.rev, at: now, value });
    return value;
  }

  // A renamed worktree: the directory moved, so the key the row is drawn with moved with it. The list follows the
  // tree — that is the whole point of keying it on the row — and the old key is dropped.
  repointPath(oldPath, newPath) {
    this.load();
    const from = normTodoPath(oldPath).toLowerCase();
    const to = normTodoPath(newPath);
    if (!from || !to) return 0;
    let moved = 0;
    for (const [key, rec] of [...this.lists]) {
      if (normTodoPath(rec.path).toLowerCase() !== from) continue;
      const next = todoKey(rec.project, to);
      if (next === key) continue;
      this.lists.delete(key);
      rec.key = next;
      rec.path = to;
      rec.journal.push({ at: nowIso(), by: "panel", op: "repoint", id: null, text: `the worktree was renamed to ${to}`, from: null });
      this.lists.set(next, rec);
      moved += 1;
    }
    if (moved) this.save();
    return moved;
  }

  forget(key) {
    this.load();
    if (!key || !this.lists.delete(key)) return false;
    this.save();
    return true;
  }

  // A change the store has accepted (queue row 1821). Every reader is served from `this.lists`, so this marks the FILE
  // out of date and arms one write for the window instead of writing 16.7 MB on the change's own turn. The answer is
  // `true` for "the store holds it", which is what the caller's `ok` has always meant; the row view is invalidated
  // HERE, on the change, never on the write.
  save() {
    if (!this.file) return false;
    this.rev += 1;
    this.rowCache.clear();
    this.pendingSave = true;
    this.writeDirSeen = existsSync(path.dirname(this.file));
    armedStores.add(this);
    installExitFlush();
    // A window that is already open takes this change with it: one timer, one write, however many changes arrive. A
    // window of 0 is the caller asking for the old timing - the write lands on the change's own turn.
    if (this.writeTimer) return true;
    if (!this.writeWindowMs) {
      this.flush();
      return true;
    }
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null;
      this.flush({ fromEnding: true });
    }, this.writeWindowMs);
    // AN ARMED WRITE IS NEVER A REASON FOR A PROCESS TO STAY ALIVE (the job store's own rule, lib/jobs/persist.js):
    // the window's timer and the exit hook both write it, so nothing is lost by letting the timer be unref'd.
    this.writeTimer.unref?.();
    return true;
  }

  // THE WRITE ITSELF, unchanged in what it writes: the whole store beside the target and renamed over it, so a reader
  // (or a crash) never sees half a file. Called by the window's timer, by the process-exit hook, and by any caller that
  // needs the bytes on disk now - a test that reads the file, a tool about to copy it. `fromEnding` marks a write on a
  // process's way out: a folder that was there when the change was accepted and is gone by then belonged to a sandbox
  // already torn down, and a store does not resurrect it (lib/jobs/persist.js makes the same exception).
  flush({ fromEnding = false } = {}) {
    if (this.writeTimer) {
      clearTimeout(this.writeTimer);
      this.writeTimer = null;
    }
    if (!this.pendingSave || !this.file) return false;
    const dir = path.dirname(this.file);
    if (fromEnding && this.writeDirSeen && !existsSync(dir)) {
      this.pendingSave = false;
      return false;
    }
    try {
      mkdirSync(dir, { recursive: true });
      const body = {
        version: TODOS_VERSION,
        savedAt: nowIso(),
        lists: Object.fromEntries([...this.lists].map(([k, v]) => [k, { key: v.key, project: v.project, path: v.path, nextId: v.nextId, items: v.items, proposal: v.proposal || [], journal: v.journal }])),
      };
      // Written beside the target and renamed over it, so a reader (or a crash) never sees half a file.
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, "utf8");
      renameSync(tmp, this.file);
      this.writes += 1;
      this.pendingSave = false;
      return true;
    } catch (err) {
      // The change is still owed: the next change arms another window and the exit hook retries it, rather than a
      // failed write being quietly counted as one that happened.
      this.log(`todos: could not write ${this.file} (${String((err && err.message) || err)})`);
      return false;
    }
  }
}
