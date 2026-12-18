// The DELIVERABLES list: everything every agent on this panel handed back, in one durable list.
//
// A worker cannot paint the panel. It writes ONE line in its FINAL message —
//
//     DELIVER <link|file|image> <target> | <title>
//
// — and the panel reads it at settle, on the same seam that already reads TODO and RELEASE
// (`Jobs.measureTree` → `Jobs.harvestDeliverables`). The worker never learns a path, an id or an API: parsing,
// validation, dedupe, ordering, storage and the opening are the panel's. That is the whole point of the grammar —
// a marker nobody told the model about is a grammar nobody can use, and an HTTP route a worker could reach would be
// a second surface to guard.
//
// Four rules are this module's argument:
//
//   1. A target is validated NOW, not later: a file must stat as a file, an image must carry an image suffix, a link
//      must be http(s). A delivery the panel cannot open is refused OUT LOUD on the card (one `⚠` line), never
//      stored and never dropped in silence — a silently refused marker is the failure this feature exists to end.
//   2. One row per TARGET. `seq` is the identity the page sends back, so a repeat updates its row in place and a
//      popover open across the update still points at the same row. The dedupe key is DERIVED from the entry, not
//      stored, so a hand-edited record cannot invent a second spelling of one key.
//   3. A repeat that changes nothing writes nothing. A thread of replies each repeating the marker is not ten
//      deliveries, and the row must not climb to the top of the list every turn.
//   4. The list is capped and pruned ON WRITE. A cap of 200 rows is bounded work for the popover; "every deliverable
//      forever" would make it a second job store. Pruning forgets a ROW — the file stays on disk, and the footer says so.
//   5. "SEEN" IS PERSISTED, AND IT IS ONE MARK PER SCOPE. `seenSeq` (with `seenAt`) is the BOARD's watermark and sits
//      beside the entries in the same file, so the header badge counts what arrived AFTER it and a restart cannot
//      resurrect a cleared one. Beside it `scopes` holds one mark per `session:<thread>`, `task:<assistant>#<row>` and
//      `wave:<id>`, because a task line, a wave head and the board are three readers of one list: opening a task's
//      list must not clear the wave's glow, and opening the board must not clear either. `markSeen()` is still the
//      single door for all of them, every mark only ever moves forward, and there is no per-entry `seen` flag to
//      disagree with them.
//
//   6. A DELIVERY KNOWS ITS TASK. `task` is `assistantId#rowId`, written at harvest from the row that ran it (the
//      run's id, its thread, or its worktree, in that order), and one backfill pass joins the entries recorded before
//      that field existed. A row id alone is not unique - two assistants both own an #879 - so an unqualified number
//      could only ever be guessed about, and a task line that filtered on one would merge two pieces of work.
//
// The file is `deliverables.json` in the state folder beside `jobs.json` (lib/paths.js owns that spelling), never
// inside a checkout: it is state, not source. One Node process writes it, so the store is its own lock, and every
// write goes through a temp file + rename so a reader never sees half a list.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { jobTreePath } from "./job-trees.js";
import { tagOf } from "./tree-names.js";
import { insideDir } from "./paths.js";

export const DELIVER_VERSION = 1;
// What the footer reads and what the file is trimmed to. A cap is the only thing that keeps "everything ever
// delivered" from growing without a bound; the row is forgotten, never the file.
export const DELIVER_KEEP = 200;
export const DELIVER_TITLE_CAP = 160;
export const DELIVER_TARGET_CAP = 1024;
export const DELIVER_KINDS = ["link", "file", "image"];
export const IMAGE_SUFFIXES = [".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg"];
// THE TASK A DELIVERY BELONGS TO. A row id is per assistant (#879 is a different piece of work in two queues), so a
// bare number cannot name a task and a delivery that stored one could only be guessed about. The key is therefore
// assistant-qualified: `assistant-3#879`. It is written into the entry at harvest and is the ONLY thing a task line
// and a wave aggregate filter on, so an entry never has to be joined back to a queue at read time.
export const TASK_KEY_RE = /^[^\s#]+#\d+$/;
// How many per-scope seen marks the store keeps. A scope is one short record (a seq and a timestamp), and the panel
// has at most a few hundred live task lines; the cap stops a hand-edited or long-lived file from growing without a
// bound. The oldest marks are dropped, which only ever re-lights a glow on a scope nobody has opened in months.
export const DELIVER_SCOPE_KEEP = 200;
// The scopes a seen mark may name. `board` is the header list's own watermark and is stored in its historical fields
// (`seenSeq`/`seenAt`); the other three are the per-scope marks beside them.
export const DELIVER_SCOPE_RE = /^(board|session:.+|task:[^\s#]+#\d+|wave:.+)$/;
// A CLARIFY CARD THAT PRESENTED A ROW. The reference a deliverable carries when a question the panel asked showed its
// file: the card's own identity (`clarify:<job>:<prompt>`, the key lib/clarify-history.js stores), the row's `seq` in
// that store (what the popup opens the card by), the moment it asked, and a short copy of the question so a tooltip
// can name the card in the reader's own words. It is written by `adoptClarify`, never guessed at read time: a title
// that looks like a question is not a card.
export const CLARIFY_REF_KEY_CAP = 200;
export const CLARIFY_REF_QUESTION_CAP = 120;
export function normaliseClarifyRef(raw) {
  if (!raw || typeof raw !== "object") return null;
  const seq = Number(raw.seq);
  const key = String(raw.key ?? "").trim();
  const askedAt = String(raw.askedAt ?? "").trim();
  if (!Number.isInteger(seq) || seq <= 0) return null;
  if (!key.startsWith("clarify:") || key.length > CLARIFY_REF_KEY_CAP) return null;
  if (!Number.isFinite(new Date(askedAt).getTime())) return null;
  return {
    seq,
    key,
    askedAt: new Date(askedAt).toISOString(),
    question: oneLine(raw.question, CLARIFY_REF_QUESTION_CAP),
  };
}
const scopeKeyOf = (scope) => {
  const key = String(scope ?? "").trim();
  if (!key || key === "board") return null; // the board keeps its historical fields
  return DELIVER_SCOPE_RE.test(key) ? key : undefined; // undefined is "not a scope", null is "the board"
};
// A key from the two halves, or null when it cannot name a task: an id that is not a positive integer and an
// assistant that is empty both name nothing, and a made-up key would be a scope no row ever matches.
export function taskKeyOf(assistantId, rowId) {
  const who = String(assistantId ?? "").trim();
  const id = Number(rowId);
  if (!who || !Number.isInteger(id) || id <= 0) return null;
  if (!TASK_KEY_RE.test(`${who}#${id}`)) return null;
  return `${who}#${id}`;
}

const nowIso = (now = Date.now()) => new Date(now).toISOString();
const oneLine = (s, n = 200) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const slash = (p) => String(p ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");
const lastSegment = (p) => String(p || "").split("/").filter(Boolean).pop() || "";
// One pair of surrounding quotes or backticks, so a path with spaces can be written the way a shell would want it and
// still mean the path. Nothing else is stripped: the pipe delimits the target, so no punctuation heuristic is needed
// and a URL's own trailing `/`, `?a=1` or `#frag` survives byte for byte.
const unquote = (s) => String(s ?? "").trim().replace(/^["'`]|["'`]$/g, "").trim();
const isPlaceholder = (s) => /^<[^<>]*>$/.test(String(s ?? "").trim());
// One letter, a colon: a Windows drive and a URL scheme are the same shape, so the drive is tested first wherever this
// is used. Kept beside `unquote` because both halves of the grammar read it.
const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

// ---- the grammar ---------------------------------------------------------------------------------------------------
// The pure half: text in, markers out, nothing here knowing about the panel. The shape is `parseReleaseLines`' own
// (`lib/worktrees.js`): a line that starts with the marker and cannot be read comes back with `error` set rather
// than being dropped, so the caller can say it on the card.
//
// A line whose kind / target / title slot is a single `<…>` placeholder is a TEMPLATE ECHO, not a delivery: the brief
// prints `syntax: DELIVER <link|file|image> <target> | <title>`, and a model repeating the paragraph it was handed
// must not paint a warning on an otherwise good turn. It is ignored, not refused.
export function parseDeliverLines(text) {
  const out = [];
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    // Exactly `parseReleaseLines`' rule: the word must end at `DELIVER`, so `DELIVERED` is not a marker, and a
    // Markdown fence line (`\`\`\`DELIVER …`) is not one either because the backticks are part of the line.
    if (!/^DELIVER\b/i.test(line)) continue;
    const body = line.replace(/^DELIVER\b/i, "").trim();
    if (!body) {
      out.push({
        kind: null,
        target: null,
        title: "",
        raw: line,
        error: "a DELIVER line needs `<link|file|image> <target> | <title>`",
      });
      continue;
    }
    // `<kind>` is the first word and it is the ONLY word that is not free text — which is what lets a target contain
    // spaces with no quoting. Parsed before the pipe, so a placeholder echo (`DELIVER <link|file|image> …`, whose first
    // pipe is INSIDE the placeholder) is recognised instead of being read as a malformed kind.
    const head = body.match(/^(\S+)(?:\s+([\s\S]*))?$/);
    const kindWord = head ? head[1] : "";
    if (isPlaceholder(kindWord)) continue;
    const kind = kindWord.toLowerCase();
    if (!DELIVER_KINDS.includes(kind)) {
      out.push({ kind: null, target: null, title: "", raw: line, error: `“${oneLine(kindWord, 40)}” is not one of link / file / image` });
      continue;
    }
    const rest = (head?.[2] || "").trim();
    // The pipe is the one separator: a Windows path carries colons and spaces, and a link carries `:` and `//`, so
    // neither can also be the field break. Split on the FIRST pipe; a title may well contain another one.
    const at = rest.indexOf("|");
    if (at < 0) {
      out.push({ kind, target: null, title: "", raw: line, error: "DELIVER needs `| <title>` after the target" });
      continue;
    }
    const target = unquote(rest.slice(0, at));
    const title = oneLine(rest.slice(at + 1), DELIVER_TITLE_CAP);
    if (isPlaceholder(target) || isPlaceholder(title)) continue;
    if (!target) {
      out.push({ kind, target: null, title: "", raw: line, error: "DELIVER names no target" });
      continue;
    }
    if (!title) {
      out.push({ kind, target, title: "", raw: line, error: "DELIVER names no title — say what the reader should do with it, in a few words" });
      continue;
    }
    out.push({ kind, target, title, raw: line, error: null });
  }
  return out;
}

// The key a target dedupes on, DERIVED from the entry it is asked about: `link:<the normalised URL>` or
// `file:<lower-cased, forward-slashed absolute path>`. An image shares the `file:` space on purpose — the same bytes
// delivered once as `file` and once as `image` are one deliverable, not two rows for one thing.
export function dedupeKey(entry) {
  if (!entry || !entry.target) return "";
  if (entry.kind === "link") return `link:${String(entry.target).trim()}`;
  return `file:${slash(entry.target).toLowerCase()}`;
}

// A target resolved against the tree this measure pass located, and validated by what the filesystem says NOW.
// Returns `{target, bytes, mtimeMs}` or `{error}`; it never throws, because the settle path has no try/catch and a
// stat that throws inside it would be an unhandled rejection in `measureTree`.
export function resolveTarget({ kind, target, job = {}, tree = null }) {
  const written = String(target ?? "").trim();
  if (kind === "link") {
    let parsed;
    try {
      parsed = new URL(written);
    } catch {
      return { error: `“${oneLine(written, 120)}” is not a URL — a link needs http:// or https://` };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { error: `only http(s) links can be delivered (got “${parsed.protocol}”)` };
    }
    return { target: parsed.toString(), bytes: null, mtimeMs: null };
  }
  // A file or an image. The tree this pass measured is the base, and the job's recorded paths are only the fallback
  // for a run with no tree at all: the job fields are set once at creation and go stale the moment the panel
  // auto-names a finished tree, which is exactly when `docs/report.html` would be refused while the file sat one
  // directory over (the review's B2). The refusal names the directory that was used, so the reader can see which.
  const base = slash(tree?.path || jobTreePath(job) || "");
  let abs;
  try {
    const looksAbsolute = /^[a-z]:\//i.test(written) || path.isAbsolute(written);
    abs = slash(looksAbsolute ? path.resolve(written) : base ? path.resolve(base, written) : path.resolve(written));
  } catch {
    return { error: `that target cannot be resolved: ${oneLine(written, 120)}` };
  }
  if (kind === "image" && !IMAGE_SUFFIXES.includes(path.extname(abs).toLowerCase())) {
    return { error: `an image must end in .png / .jpg / .jpeg / .gif / .webp / .bmp / .svg — deliver it as a “file” if it is not one` };
  }
  if (abs.length > DELIVER_TARGET_CAP) {
    return { error: `the target is ${abs.length} characters; the panel keeps at most ${DELIVER_TARGET_CAP}` };
  }
  let info;
  try {
    info = statSync(abs);
  } catch {
    return { error: `no such file: ${abs} — resolved from “${oneLine(written, 200)}” against ${base || "the panel's own directory"}` };
  }
  if (info.isDirectory()) return { error: `that is a directory, not a file: ${abs}` };
  if (!info.isFile()) return { error: `that is not a regular file: ${abs}` };
  // Rounded: `mtimeMs` is fractional on Windows, and the repeat signature (§4.3) compares two reads of it, so the
  // number that is written to JSON has to be the number a later `stat` produces.
  return { target: abs, bytes: info.size, mtimeMs: Math.round(info.mtimeMs) };
}

// A clarify card's file target as the ABSOLUTE path the store may already hold, or null. EXACT ONLY: an absolute path
// is resolved as written, a relative one against the card's own `base` (the run's cwd, recorded with the question), and
// a target with a scheme (http, https, file:///, data) is not a deliverable file here. Nothing is matched by title and
// nothing is guessed: a path this function cannot resolve to a file's own name is a path the marker never claims.
export function cardPathOf(target, base = "") {
  const written = unquote(target);
  if (!written) return null;
  // A drive letter is not a scheme: a Windows path matches the scheme pattern too, so the drive is tested first and
  // the path falls through to the resolver below instead of being refused as "not http(s)".
  if (URL_SCHEME_RE.test(written) && !/^[a-z]:[\\/]/i.test(written)) return null;
  try {
    const abs = path.isAbsolute(written) ? path.resolve(written) : base ? path.resolve(slash(base), written) : null;
    return abs ? slash(abs) : null;
  } catch {
    return null;
  }
}

const byNewest = (a, b) => String(b.at).localeCompare(String(a.at)) || Number(b.seq) - Number(a.seq);

// WHICH ROOT ADMITS A DELIVERED FILE, or null when none does. The rule is the panel's own `insideDir` (lib/paths.js:
// case-folded, forward slashes, one folder not two spellings), measured on absolute paths only - a relative root would
// admit whatever the panel's cwd happened to be, which is not a boundary. It is shared by the append door and the
// Open route so a file the store accepted can always be opened: one rule, two callers, and a row that opens nothing
// is exactly the state this store exists to avoid.
export function rootAdmitting(target, roots = []) {
  const t = String(target || "").trim();
  if (!t || !path.isAbsolute(t)) return null;
  for (const root of Array.isArray(roots) ? roots : []) {
    const r = String(root || "").trim();
    if (!r || !path.isAbsolute(r)) continue;
    if (insideDir(path.resolve(t), path.resolve(r))) return r;
  }
  return null;
}


// One entry read back from the file, or null when it cannot address or describe anything. A single unusable record
// is dropped and logged by `load()`; the rest of the list survives, because one bad hand-edit is not a reason to
// lose 199 good rows.
function normaliseEntry(e) {
  if (!e || typeof e !== "object") return null;
  const seq = Number(e.seq);
  const kind = String(e.kind || "").toLowerCase();
  const target = String(e.target || "").trim();
  const at = String(e.at || "").trim();
  if (!Number.isInteger(seq) || seq <= 0) return null;
  if (!DELIVER_KINDS.includes(kind) || !target || !at) return null;
  if (!Number.isFinite(new Date(at).getTime())) return null;
  const bytes = e.bytes === null || e.bytes === undefined ? null : Number(e.bytes);
  const mtimeMs = e.mtimeMs === null || e.mtimeMs === undefined ? null : Number(e.mtimeMs);
  return {
    seq,
    kind,
    target,
    title: oneLine(e.title, DELIVER_TITLE_CAP),
    at,
    project: e.project || null,
    treePath: e.treePath ? slash(e.treePath) : null,
    branch: e.branch || null,
    tag: e.tag || null,
    jobId: e.jobId || null,
    // The task this delivery belongs to, when the store could resolve one at harvest (or in the one backfill pass).
    // A key that does not read as `assistant#row` is dropped rather than carried: a malformed key would be a scope no
    // task line ever names, which is worse than the entry living only in the board list.
    task: typeof e.task === "string" && TASK_KEY_RE.test(e.task.trim()) ? e.task.trim() : null,
    thread: e.thread || null,
    turn: Number.isInteger(e.turn) ? e.turn : null,
    agent: e.agent || null,
    bytes: Number.isFinite(bytes) ? bytes : null,
    mtimeMs: Number.isFinite(mtimeMs) ? mtimeMs : null,
    missingAt: e.missingAt || null,
    // The card that presented it, when one did. Read back through the same validator the write used, so a hand-edited
    // reference cannot make a row claim a card the store cannot open.
    clarify: normaliseClarifyRef(e.clarify),
    // The root that admitted the file at an append (`Deliverables.append`), when the row was written through that door.
    // A row harvested from a DELIVER line has none and keeps resolving against its tree.
    root: typeof e.root === "string" && e.root.trim() ? slash(e.root.trim()) : null,
  };
}

// A row as the LIST paints it: `project`/`treePath`/`branch` are re-resolved against the panel's trees AT READ TIME,
// matching the six-hex tag first (the one part of a name an auto-rename keeps) and then the exact path. That is what
// makes "a rename moves the row with the tree" a behaviour rather than a sentence; a tree that is gone leaves the
// stored values standing, so a row whose worktree was removed still says where it came from.
function resolveRow(entry, trees) {
  if (!trees || !trees.length) return { ...entry };
  const tag = entry.tag || null;
  const wantPath = String(entry.treePath || "").toLowerCase();
  const hit =
    (tag ? trees.find((t) => t && t.path && (tagOf(t.branch || "") === tag || tagOf(lastSegment(t.path)) === tag)) : null) ||
    (wantPath ? trees.find((t) => t && t.path && String(t.path).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === wantPath) : null) ||
    null;
  if (!hit) return { ...entry };
  return {
    ...entry,
    project: hit.project || entry.project,
    treePath: slash(hit.path) || entry.treePath,
    branch: hit.branch || entry.branch,
  };
}

export class Deliverables {
  // `trees` is the panel's own provider (`panelTrees` in server.js), handed over exactly as TodoLists and
  // ReleaseRequests get it, and here it has the stated job above.
  constructor({ file = null, log = () => {}, trees = null, tasks = null, now = () => Date.now() } = {}) {
    this.file = file;
    this.log = log;
    this.treesProvider = trees;
    // The queue rows this panel holds, flattened across every assistant (`routes/waves.js` queueRows, stamped by
    // taskWithOwner). It answers two questions the store cannot answer alone: which task a settled run belongs to,
    // and which task an entry recorded before this feature belongs to. Absent, every entry stays unfiled and lives
    // only in the board list - the honest answer for a fixture that holds no queues.
    this.tasksProvider = tasks;
    this.now = now;
    this.entries = [];
    // The persisted "the reader has seen the list up to here" watermark. Loaded from the file, never derived from the
    // page: a restart, a second tab and a refreshed page all read the SAME number.
    this.seenSeq = 0;
    this.seenAt = null;
    // THE PER-SCOPE SEEN MARKS, beside the board's watermark and keyed by the scope string (`session:<thread>`,
    // `task:<assistant>#<row>`, `wave:<id>`). One map, one door (`markSeen`), and a write to one key never moves
    // another: opening a task's list cannot clear the wave head's glow or the header badge.
    this.scopes = {};
    this.backfilled = false;
    this.unseenCount = 0;
    this.nextSeq = 1;
    this.loaded = false;
    this.corrupt = false;
    this.error = null;
    this.onChange = null;
  }

  get size() {
    this.load();
    return this.entries.length;
  }

  trees() {
    try {
      return (this.treesProvider ? this.treesProvider() : []) || [];
    } catch {
      return [];
    }
  }

  // Every queue row on the panel, as the wave read flattens it. Same belt as `trees`: a provider that throws is a
  // store that cannot file a delivery, never a settle path that throws.
  tasks() {
    try {
      return (this.tasksProvider ? this.tasksProvider() : []) || [];
    } catch {
      return [];
    }
  }

  // WHICH QUEUE ROW A DELIVERY BELONGS TO, or null when nothing matches - and then the entry lives only in the board
  // list. Three joins, in the order the design settled:
  //
  //   1. the run's own id, which a row names when it started one (`row.runId`): the most direct answer at harvest;
  //   2. the row whose `threads[]` carries this thread (a row that names the thread itself preferred over one that
  //      merely lists it) - the join the backfill uses for entries recorded before this feature;
  //   3. the row whose worktree is the tree the delivery sat in, which is all a re-cut row or an unmatched run leaves.
  //
  // A re-cut keeps the ROW, so the key survives the tree moving: that is what makes the wave aggregate follow a task
  // across re-cuts rather than a thread that comes and goes.
  taskFor({ thread = null, treePath = null, jobId = null } = {}) {
    const rows = this.tasks().filter((r) => r && r.id != null && taskKeyOf(r.assistantId, r.id));
    if (!rows.length) return null;
    const key = (r) => taskKeyOf(r.assistantId, r.id);
    const threadsOf = (r) =>
      Array.isArray(r.threads) ? r.threads.map((t) => String(t || "").trim()).filter(Boolean) : [];
    const wantRun = String(jobId || "").trim();
    if (wantRun) {
      const hit = rows.find((r) => String(r.runId || "").trim() === wantRun);
      if (hit) return key(hit);
    }
    const wantThread = String(thread || "").trim();
    if (wantThread) {
      const own = rows.find((r) => String(r.thread || "").trim() === wantThread);
      if (own) return key(own);
      const listed = rows.find((r) => threadsOf(r).includes(wantThread));
      if (listed) return key(listed);
    }
    const wantTree = slash(treePath || "").toLowerCase();
    if (wantTree) {
      const hit = rows.find((r) => slash(r.worktree || "").toLowerCase() === wantTree);
      if (hit) return key(hit);
    }
    return null;
  }

  // THE ONE BACKFILL PASS for entries recorded before a delivery carried its task. It runs after the file is read,
  // joins each bare entry through `taskFor` (the row's threads first, then the row's worktree against the entry's
  // tree path), and writes the file only when it actually filed something. `backfilled` makes it once per process:
  // an entry no row can claim stays unfiled and is not retried on every read, which is the difference between a
  // migration and a per-request scan of every queue.
  backfillTasks() {
    if (this.backfilled) return 0;
    this.backfilled = true;
    const missing = this.entries.filter((e) => !e.task);
    if (!missing.length) return 0;
    if (!this.tasks().length) return 0; // no queues to join against; the entries stay in the board list only
    let filled = 0;
    for (const entry of missing) {
      const task = this.taskFor({ thread: entry.thread, treePath: entry.treePath, jobId: entry.jobId });
      if (!task) continue;
      entry.task = task;
      filled += 1;
    }
    if (filled) {
      this.save();
      this.log(`deliverables: backfilled ${filled} of ${missing.length} entries with the task each was delivered for`);
    }
    return filled;
  }

  // Lazy, then cached — the first GET or the first harvest reads the file. A file that cannot be parsed is REMEMBERED
  // and moved aside at the next write, so `deliverables.json.corrupt-*` holds the evidence instead of being
  // overwritten by the first delivery after the fault.
  load() {
    if (this.loaded) return this;
    this.loaded = true;
    if (!this.file || !existsSync(this.file)) return this;
    let raw;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8"));
    } catch (err) {
      this.corrupt = true;
      this.log(`deliverables: could not read ${this.file} (${String((err && err.message) || err)}) — starting empty; the file is moved aside at the next write`);
      return this;
    }
    const listed = Array.isArray(raw?.entries) ? raw.entries : [];
    const kept = [];
    for (const e of listed) {
      const entry = normaliseEntry(e);
      if (!entry) {
        this.log(`deliverables: dropped an unreadable entry (${e && e.seq !== undefined ? `seq ${e.seq}` : "no seq"}) from ${this.file}`);
        continue;
      }
      kept.push(entry);
    }
    // Sorted and capped IN MEMORY only: a file written by a build with a larger cap is brought to this one on the
    // next boot, and the FILE itself is rewritten at the next delivery, not here.
    kept.sort(byNewest);
    this.entries = kept.slice(0, DELIVER_KEEP);
    const maxSeq = this.entries.reduce((n, e) => Math.max(n, e.seq), 0);
    const stored = Number(raw?.nextSeq);
    // A hand-edited or older file can never hand a live `seq` out twice — the same rule `TodoLists.nextId` follows.
    this.nextSeq = Math.max(Number.isFinite(stored) && stored > 0 ? stored : 1, maxSeq + 1);
    // The watermark, read from the SAME record as the entries. Clamped to the newest row: a hand-edited or older file
    // can claim a number that no row carries, and "everything up to 9999 is seen" would then silently clear a badge
    // forever. `seenAt` is kept only when it is a real timestamp, and only beside a watermark that exists.
    const storedSeen = Number(raw?.seenSeq);
    this.seenSeq = Number.isInteger(storedSeen) && storedSeen > 0 ? Math.min(storedSeen, maxSeq) : 0;
    this.seenAt =
      this.seenSeq > 0 && typeof raw?.seenAt === "string" && Number.isFinite(new Date(raw.seenAt).getTime()) ? raw.seenAt : null;
    // The per-scope marks, read from the same record. A key that no longer reads as a scope is dropped (a hand-edit
    // cannot invent a fourth kind), a seq that is not a positive integer is dropped, and every seq is clamped to the
    // newest row for the same reason the board's is: a claim beyond the list would clear a glow forever.
    const scopes = raw && typeof raw.scopes === "object" && raw.scopes ? raw.scopes : {};
    this.scopes = {};
    for (const [key, value] of Object.entries(scopes)) {
      if (!DELIVER_SCOPE_RE.test(key) || key === "board") continue;
      const seq = Number(value && value.seq);
      if (!Number.isInteger(seq) || seq <= 0) continue;
      const at = value && typeof value.at === "string" && Number.isFinite(new Date(value.at).getTime()) ? value.at : null;
      this.scopes[key] = { seq: Math.min(seq, maxSeq), at };
    }
    this.recount();
    // The one migration pass: entries recorded before a delivery carried its task get one now, from the queues this
    // panel holds. It writes only when it filed something, so a settled file is read and not rewritten.
    this.backfillTasks();
    return this;
  }

  // The one derived number the page reads: rows ABOVE the watermark. Recomputed on load, on a write and on a delivery
  // — never inside a GET — so a request costs a field read and the count can never drift from the rows it counts.
  recount() {
    this.unseenCount = this.entries.reduce((n, e) => n + (Number(e.seq) > this.seenSeq ? 1 : 0), 0);
    return this.unseenCount;
  }

  save() {
    if (!this.file) return false;
    this.load();
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      if (this.corrupt) this.moveCorrupt();
      const kept = [...this.entries].sort(byNewest).slice(0, DELIVER_KEEP);
      this.entries = kept; // memory and file agree, so a pruned row cannot come back on the next read
      // The per-scope marks are pruned on the same write: oldest `at` first, so a panel used for a year keeps the
      // scopes the reader actually opens. A mark is one seq and one timestamp; the cap is what keeps the record
      // bounded, not a second store.
      const marks = Object.entries(this.scopes)
        .filter(([, v]) => v && Number.isInteger(Number(v.seq)) && Number(v.seq) > 0)
        .sort((a, b) => String(b[1].at || "").localeCompare(String(a[1].at || "")))
        .slice(0, DELIVER_SCOPE_KEEP);
      this.scopes = Object.fromEntries(marks);
      this.recount();
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(
        tmp,
        `${JSON.stringify({ version: DELIVER_VERSION, savedAt: nowIso(this.now()), nextSeq: this.nextSeq, seenSeq: this.seenSeq, seenAt: this.seenAt, scopes: this.scopes, entries: kept }, null, 2)}\n`,
        "utf8",
      );
      renameSync(tmp, this.file); // atomic: a reader never sees half a file
      this.error = null;
      return true;
    } catch (err) {
      this.error = String((err && err.message) || err);
      this.log(`deliverables: could not write ${this.file} (${this.error})`);
      return false; // record() reports saved:false and the harvest leaves its mark unset, so the next pass retries
    }
  }

  moveCorrupt() {
    try {
      renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
      this.log(`deliverables: ${this.file} was not readable — moved aside`);
    } catch (err) {
      this.log(`deliverables: could not move ${this.file} aside (${String((err && err.message) || err)}) — writing over it`);
    }
    this.corrupt = false;
  }

  // The page's read: the §7.1 shape, newest first, with the cap and the count a footer needs — plus the watermark the
  // badge counts from. `unseenCount` is the STORED value (recounted on every write), never a walk of the list per GET.
  list() {
    this.load();
    const trees = this.trees();
    const entries = this.entries.map((e) => resolveRow(e, trees));
    return {
      version: DELIVER_VERSION,
      cap: DELIVER_KEEP,
      kept: entries.length,
      nextSeq: this.nextSeq,
      seenSeq: this.seenSeq,
      seenAt: this.seenAt,
      // The per-scope marks, so a page paints every glow and every quiet button from ONE read. `board` is not in the
      // map: the header's watermark is `seenSeq` above, exactly as it has always been.
      scopes: { ...this.scopes },
      unseenCount: this.unseenCount,
      at: nowIso(),
      entries,
    };
  }

  // "The reader has seen `seq` in `scope`." The board is ONE watermark and one direction, exactly as before; a
  // session, a task and a wave each keep their OWN mark in `scopes`, so opening a task line never clears the wave
  // head, the header badge or another session. Every mark is clamped to the newest row, so a page cannot claim a
  // future it was never given. A mark only moves forward, and the answer carries the whole map so a page needs no
  // second read.
  markSeen(seq, { now = null, scope = null } = {}) {
    this.load();
    const want = Number(seq);
    if (!Number.isInteger(want) || want < 0) {
      return {
        error: "`seq` must be the integer a deliverable's row carries",
        seenSeq: this.seenSeq,
        seenAt: this.seenAt,
        unseenCount: this.unseenCount,
        moved: false,
        saved: true,
      };
    }
    const key = scopeKeyOf(scope);
    if (key === undefined) {
      return {
        error: "`scope` must be board, session:<thread>, task:<assistant>#<row> or wave:<id>",
        seenSeq: this.seenSeq,
        seenAt: this.seenAt,
        unseenCount: this.unseenCount,
        moved: false,
        saved: true,
      };
    }
    const newest = this.entries.reduce((n, e) => Math.max(n, Number(e.seq) || 0), 0);
    const target = Math.min(want, newest);
    if (key) {
      const current = this.scopes[key] && Number.isInteger(Number(this.scopes[key].seq)) ? Number(this.scopes[key].seq) : 0;
      const moved = target > current;
      if (moved) {
        this.scopes[key] = { seq: target, at: nowIso(now ?? this.now()) };
      }
      const saved = moved ? this.save() : true;
      return {
        scope: key,
        seq: target,
        at: this.scopes[key] ? this.scopes[key].at : null,
        seenSeq: this.seenSeq,
        seenAt: this.seenAt,
        unseenCount: this.unseenCount,
        scopes: { ...this.scopes },
        moved,
        saved,
      };
    }
    const moved = target > this.seenSeq;
    if (moved) {
      this.seenSeq = target;
      this.seenAt = nowIso(now ?? this.now());
      this.recount();
    }
    const saved = moved ? this.save() : true;
    return {
      scope: "board",
      seq: target,
      seenSeq: this.seenSeq,
      seenAt: this.seenAt,
      unseenCount: this.unseenCount,
      scopes: { ...this.scopes },
      moved,
      saved,
    };
  }

  // What the open route acts on: the STORE's own row, by the `seq` the page sent back. Nothing else — a page can
  // name a number, never a path.
  get(seq) {
    this.load();
    const want = Number(seq);
    if (!Number.isInteger(want)) return null;
    return this.entries.find((e) => e.seq === want) || null;
  }

  // The reader's x on a DELIVERY: forget the ROW, never the file. A delivered report is the reader's, so a press
  // that removes it from the list must leave it on disk; the old artifact rows' delete is a different act and stays
  // on the job store. `seq` is the only thing a page sends, and it names a row the store already has, so this
  // cannot reach a path the list does not carry. The seq is not reused (nextSeq never moves backwards).
  forget(seq) {
    this.load();
    const want = Number(seq);
    if (!Number.isInteger(want) || want <= 0) {
      return {
        removed: null,
        kept: this.entries.length,
        saved: true,
        error: "`seq` must be the integer a deliverable's row carries",
        why: "bad",
      };
    }
    const at = this.entries.findIndex((e) => e.seq === want);
    if (at < 0) {
      return {
        removed: null,
        kept: this.entries.length,
        saved: true,
        error: `no deliverable ${want} on this panel — the list was pruned, or this page is older than the store`,
        why: "gone",
      };
    }
    const [removed] = this.entries.splice(at, 1);
    this.recount();
    const saved = this.save();
    // A second tab's badge and list move with the removal, the same one frame a delivery sends. The entry is the
    // row that is gone, so the page re-reads rather than adding anything.
    if (saved) {
      try {
        this.onChange?.(removed);
      } catch {
        /* a listener (an SSE broadcast) must never break the write that already landed */
      }
    }
    return {
      removed,
      kept: this.entries.length,
      saved,
      error: saved ? null : this.error,
      why: saved ? null : "write",
    };
  }

  // A click found the file gone. The stamp is what makes the second click honest: the row says `gone` instead of
  // pretending, and the list does not accumulate dead rows that look alive. Cleared the next time the file is there.
  markMissing(seq) {
    const entry = this.get(seq);
    if (!entry) return null;
    if (!entry.missingAt) {
      entry.missingAt = nowIso(this.now());
      this.save();
    }
    return entry;
  }

  clearMissing(seq) {
    const entry = this.get(seq);
    if (!entry) return null;
    if (entry.missingAt) {
      entry.missingAt = null;
      this.save();
    }
    return entry;
  }

  // A DELIVERABLE THE READER FIRST SAW ON A QUESTION. A report handed over with `links` on a clarify card is a file the
  // reader could open, but it never passed through a DELIVER line, so without this it is not in the list at all and the
  // reader hunts a popup for something no row carries. So a card that names a FILE records that file as a row (or marks
  // the row the same path already has) with the card's own identity on it.
  //
  // THE MATCH IS THE PATH AND NOTHING ELSE. Every target is resolved to one absolute path first (`cardPathOf`), and the
  // row is found by `dedupeKey`, the store's one file identity. A title is never compared, and no fuzzy name, prefix or
  // case-folded tail can make a card claim a row it did not name: a marker on the wrong report is worse than no marker.
  //
  // A CARD'S ROW IS NOT A SECOND KIND OF DELIVERY. It carries the same fields a harvest writes, its `at` is the moment
  // the card asked (that is when the reader was shown it, and what the row's age should count), and its title is the
  // link's own label. A later DELIVER of the same path updates the row in place and keeps `clarify`, so the marker
  // survives the report being formally handed back. One write per call, and each touched row goes out on `onChange`
  // exactly as a harvest's does, so an open popup repaints without waiting for its next poll.
  //
  // A path that does not stat is SKIPPED, not created: a link may name a page that was never written, and a row whose
  // Open could only fail is the thing this store exists to avoid. The skip is returned, never thrown.
  adoptClarify({ key, seq, askedAt, question = "", links = [], attachments = [], base = "", job = {}, treePath = null, project = null, agent = null, thread = null, jobId = null, turn = null, now = null } = {}) {
    this.load();
    const out = { added: 0, marked: 0, skipped: [], saved: true, error: null };
    const ref = normaliseClarifyRef({ key, seq, askedAt, question });
    if (!ref) {
      out.error = "the card has no id or no ask time, so nothing can be marked with it";
      return out;
    }
    // Every file the card presents, in the card's own order: its links (a URL is not a file) and the documents the
    // asking turn was handed. Two spellings of one path are one row, so the first wins.
    const named = [];
    for (const link of Array.isArray(links) ? links : []) {
      if (!link || typeof link !== "object" || String(link.kind || "") === "url") continue;
      const abs = cardPathOf(link.target, base);
      if (abs) named.push({ path: abs, title: oneLine(link.label, DELIVER_TITLE_CAP) });
    }
    for (const att of Array.isArray(attachments) ? attachments : []) {
      const abs = cardPathOf(att && att.path, base);
      if (abs) named.push({ path: abs, title: oneLine(att.name || att.title, DELIVER_TITLE_CAP) });
    }
    if (!named.length) return out;

    const tree = slash(treePath || jobTreePath(job) || job.worktreePath || job.ownerPath || "");
    const who = agent || null;
    const from = thread || job.thread || null;
    const runId = jobId || job.id || null;
    const task = this.taskFor({ thread: from, treePath: tree, jobId: runId });
    const touched = [];
    const seen = new Set();
    for (const item of named) {
      const identity = dedupeKey({ kind: "file", target: item.path });
      if (seen.has(identity)) continue;
      seen.add(identity);
      const existing = this.entries.find((e) => dedupeKey(e) === identity) || null;
      if (existing) {
        // The FIRST card that presented a row names it. A later card showing the same report does not take the marker
        // over, so a row's tooltip cannot change every time somebody asks about the same file. The same card asking
        // again (a re-ask) refreshes its own time and question.
        if (!existing.clarify || existing.clarify.key === ref.key) {
          const changed = !existing.clarify || existing.clarify.seq !== ref.seq || existing.clarify.askedAt !== ref.askedAt || existing.clarify.question !== ref.question;
          existing.clarify = ref;
          if (changed) {
            out.marked += 1;
            touched.push(existing);
          }
        }
        continue;
      }
      const kind = IMAGE_SUFFIXES.includes(path.extname(item.path).toLowerCase()) ? "image" : "file";
      const hit = resolveTarget({ kind, target: item.path });
      if (hit.error) {
        out.skipped.push({ target: item.path, error: hit.error });
        continue;
      }
      const entry = {
        seq: this.nextSeq++,
        kind,
        target: hit.target,
        title: oneLine(item.title || lastSegment(hit.target), DELIVER_TITLE_CAP),
        // When the reader was shown it. The card's ask time, never "now": a row's age is when the file reached the
        // reader, and for a card that already happened.
        at: ref.askedAt,
        project: project || job.project || null,
        treePath: tree || null,
        branch: job.branch || null,
        tag: tagOf(job.branch || "") || tagOf(lastSegment(tree)) || null,
        jobId: runId,
        task,
        thread: from,
        turn: Number.isInteger(turn) ? turn : Number.isInteger(job.turn) ? job.turn : null,
        agent: who,
        bytes: hit.bytes,
        mtimeMs: hit.mtimeMs,
        missingAt: null,
        clarify: ref,
      };
      this.entries.push(entry);
      this.entries.sort(byNewest);
      out.added += 1;
      touched.push(entry);
    }

    if (touched.length) {
      this.recount();
      out.saved = this.save();
      out.error = out.saved ? null : this.error;
      if (out.saved !== false) {
        for (const entry of touched) {
          try {
            this.onChange?.(entry);
          } catch {
            /* a listener (an SSE broadcast) must never break the card that asked */
          }
        }
      }
    }
    return out;
  }

  // One settled run's final message. The impure half: resolve and stat each target, upsert, write, and hand back the
  // console lines the card shows. It is written never to throw — every failure is an `error` on a returned object —
  // because its caller is the settle seam and an exception there is an unhandled rejection in `measureTree`.
  record({ job = {}, tree = null, finalText = "", agent = null, now = null } = {}) {
    this.load();
    const at = nowIso(now ?? this.now());
    const out = { parsed: 0, added: 0, updated: 0, refused: [], lines: [], saved: true, error: null };
    const markers = parseDeliverLines(finalText);
    out.parsed = markers.length;
    if (!markers.length) return out;
    const touched = [];
    const jobId = job.id || null;
    // The task this run belongs to, resolved ONCE for the whole message: every marker in one final message is the
    // same run's work, and a key written here is what a task line and a wave aggregate filter on, so a delivery never
    // has to be joined back to a queue later. A run nothing matches stays unfiled on purpose and lives only in the
    // board list.
    const task = this.taskFor({
      thread: job.thread || null,
      treePath: tree?.path || jobTreePath(job) || job.worktreePath || job.ownerPath || "",
      jobId,
    });
    for (const mark of markers) {
      if (mark.error) {
        out.refused.push({ raw: mark.raw, error: mark.error });
        out.lines.push({ kind: "raw", text: `⚠ DELIVER was NOT recorded — ${mark.error}` });
        continue;
      }
      const hit = resolveTarget({ kind: mark.kind, target: mark.target, job, tree });
      if (hit.error) {
        out.refused.push({ raw: mark.raw, error: hit.error });
        out.lines.push({ kind: "raw", text: `⚠ DELIVER was NOT recorded — ${hit.error}` });
        continue;
      }
      const key = dedupeKey({ kind: mark.kind, target: hit.target });
      const existing = this.entries.find((e) => dedupeKey(e) === key) || null;

      if (!existing) {
        const entry = {
          seq: this.nextSeq++,
          kind: mark.kind,
          target: hit.target,
          title: mark.title,
          at,
          project: job.project || null,
          // Where it came from, stored as of harvest: a row whose tree is later removed still says where it was.
          treePath: slash(tree?.path || job.worktreePath || job.ownerPath || "") || null,
          branch: tree?.branch || job.branch || null,
          tag: tagOf(tree?.branch || job.branch || "") || tagOf(lastSegment(tree?.path || job.worktreePath || "")) || null,
          jobId,
          task,
          thread: job.thread || null,
          turn: Number.isInteger(job.turn) ? job.turn : null,
          agent: agent || null,
          bytes: hit.bytes,
          mtimeMs: hit.mtimeMs,
          missingAt: null,
        };
        this.entries.push(entry);
        this.entries.sort(byNewest);
        out.added += 1;
        touched.push(entry);
        out.lines.push({ kind: "dim", text: `⇢ DELIVER ${mark.kind} recorded: ${oneLine(mark.title, 120)}` });
        continue;
      }

      // A repeat. The SAME run writing the line twice (or a second pass re-reading one message) may only correct the
      // title: `at`, `jobId` and the row's place are untouched, because the delivery happened when it happened.
      if (jobId && existing.jobId === jobId) {
        if (existing.title !== mark.title) {
          existing.title = mark.title;
          out.updated += 1;
          touched.push(existing);
          out.lines.push({ kind: "dim", text: `⇢ DELIVER ${existing.kind} updated: ${oneLine(mark.title, 120)}` });
        }
        continue;
      }

      // A DIFFERENT run. It is a delivery only if the thing changed: the signature is mtime + size for a file/image
      // and the normalised URL for a link, and the title has to change too. A reply that merely echoes the marker is
      // not a new delivery — which is what keeps a thread of replies from bumping one report to the top every turn.
      const sameThing =
        existing.kind === "link"
          ? existing.target === hit.target
          : existing.mtimeMs === hit.mtimeMs && existing.bytes === hit.bytes;
      if (sameThing && existing.title === mark.title) continue;

      Object.assign(existing, {
        title: mark.title,
        at,
        jobId,
        // A later run that re-delivers the same target fills a task the entry never had; it never rewrites a task the
        // entry already names, because the row's key is the one fact here that a second run cannot know better.
        task: existing.task || task,
        thread: job.thread || existing.thread,
        turn: Number.isInteger(job.turn) ? job.turn : existing.turn,
        agent: agent || existing.agent,
        branch: tree?.branch || job.branch || existing.branch,
        bytes: hit.bytes,
        mtimeMs: hit.mtimeMs,
      });
      this.entries.sort(byNewest);
      out.updated += 1;
      touched.push(existing);
      out.lines.push({ kind: "dim", text: `⇢ DELIVER ${existing.kind} updated: ${oneLine(mark.title, 120)}` });
    }

    // The count the badge reads is derived from memory, so it moves with the rows whether or not the write landed.
    this.recount();

    // A write is the ONLY thing that grows the file, so a message that changed nothing does not write. A store whose
    // last write failed retries even with nothing new: the rows it accepted are in memory, and the next pass is the
    // one that puts them on disk.
    if (out.added + out.updated > 0 || this.error) {
      out.saved = this.save();
      out.error = out.saved ? null : this.error;
    }
    if (out.saved !== false) {
      for (const entry of touched) {
        try {
          this.onChange?.(entry);
        } catch {
          /* a listener (an SSE broadcast) must never break the settle path */
        }
      }
    }
    return out;
  }

  // ONE FILE HANDED OVER BY A CALLER THAT IS NOT A SETTLE. A DELIVER line is read when a run's final message lands, so
  // an assistant turn - which has no DELIVER line and no settle of its own to speak at - had no way to put a file in
  // this list at all. This is that one door: the same entry `record` writes (same dedupe key, same fields, same
  // `at`), written for a caller that names a file and a title instead of a message.
  //
  // THE ALLOWED ROOT IS THE SAFETY, and it is required: a deliverable is a file an agent put where it was working, so
  // `allowedRoots` is the tree of the run that is handing it over, or the panel's own data directory an assistant
  // writes its reports under. A target inside none of them is REFUSED BY NAME - the error says the path and the roots
  // it was measured against - and nothing is stored. An empty list refuses every file, which is the honest answer for
  // a caller that named no root: the route always passes at least the data directory.
  //
  // `clarify` is the card that presented the file, when one did: the same reference `adoptClarify` writes, so a row
  // handed over this way carries the purple marker and its key opens the card. It is only ever the caller's own
  // record of a card it asked - normalised here, never invented from a title.
  append({ kind = "file", target = "", title = "", clarify = null, job = {}, tree = null, treePath = null, project = null, agent = null, thread = null, jobId = null, turn = null, allowedRoots = [], now = null } = {}) {
    this.load();
    const out = { added: 0, updated: 0, refused: null, entry: null, saved: true, error: null };
    const ref = clarify ? normaliseClarifyRef(clarify) : null;
    if (clarify && !ref) {
      out.refused = "the clarify reference names no card: it needs the card's key, its seq and the moment it asked";
      out.error = out.refused;
      return out;
    }
    const hit = resolveTarget({ kind, target, job, tree: tree || (treePath ? { path: treePath } : null) });
    if (hit.error) {
      out.refused = hit.error;
      out.error = hit.error;
      return out;
    }
    const roots = (Array.isArray(allowedRoots) ? allowedRoots : []).filter((r) => typeof r === "string" && r.trim());
    if (kind !== "link") {
      const root = rootAdmitting(hit.target, roots);
      if (!root) {
        const where = roots.length ? roots.map((r) => slash(r)).join(" or ") : "a root this caller names";
        out.refused = `outside the allowed roots: ${hit.target} - a delivered file must be inside ${where}`;
        out.error = out.refused;
        return out;
      }
      out.root = root;
    }
    const at = nowIso(now ?? this.now());
    const resolvedTree = slash(treePath || tree?.path || jobTreePath(job) || "");
    const key = dedupeKey({ kind, target: hit.target });
    const existing = this.entries.find((e) => dedupeKey(e) === key) || null;
    const niceTitle = oneLine(title, DELIVER_TITLE_CAP);
    if (!niceTitle) {
      out.refused = "a delivered file needs a title - say what the reader should do with it, in a few words";
      out.error = out.refused;
      return out;
    }
    if (existing) {
      // A repeat of one target: the row is updated in place and its `clarify` is kept, so a report the reader was
      // shown on a card and then formally handed over keeps its marker. `at` moves only when something changed -
      // the age counts the hand-over, not every repeat of it. The FIRST card that presented a row names it, exactly
      // as `adoptClarify` decides, so a later card showing the same report cannot take the marker over.
      const sameThing = existing.kind === "link" ? existing.target === hit.target : existing.mtimeMs === hit.mtimeMs && existing.bytes === hit.bytes;
      const refTake = Boolean(ref) && (!existing.clarify || existing.clarify.key === ref.key);
      const refNew =
        refTake &&
        (!existing.clarify ||
          existing.clarify.seq !== ref.seq ||
          existing.clarify.askedAt !== ref.askedAt ||
          existing.clarify.question !== ref.question);
      const changed = existing.title !== niceTitle || !sameThing || refNew;
      if (changed) {
        existing.title = niceTitle;
        existing.at = at;
        existing.jobId = jobId || existing.jobId;
        existing.agent = agent || existing.agent;
        existing.bytes = hit.bytes;
        existing.mtimeMs = hit.mtimeMs;
        existing.missingAt = null;
        if (refTake) existing.clarify = ref;
        this.entries.sort(byNewest);
        out.updated += 1;
        out.entry = existing;
        this.recount();
        out.saved = this.save();
        out.error = out.saved ? null : this.error;
        if (out.saved !== false) {
          try {
            this.onChange?.(existing);
          } catch {
            /* a listener must never break the caller */
          }
        }
      } else {
        out.entry = existing;
      }
      return out;
    }
    const who = agent || null;
    const from = thread || job.thread || null;
    const runId = jobId || job.id || null;
    const entry = {
      seq: this.nextSeq++,
      kind,
      target: hit.target,
      title: niceTitle,
      at,
      project: project || job.project || null,
      treePath: resolvedTree || null,
      // The root this file was admitted by, so the Open control can say which boundary accepted it on a row whose
      // tree is not the file's home (an assistant's report under the panel's own data directory).
      root: out.root || null,
      branch: tree?.branch || job.branch || null,
      tag: tagOf(tree?.branch || job.branch || "") || tagOf(lastSegment(resolvedTree)) || null,
      jobId: runId,
      task: this.taskFor({ thread: from, treePath: resolvedTree, jobId: runId }),
      thread: from,
      turn: Number.isInteger(turn) ? turn : Number.isInteger(job.turn) ? job.turn : null,
      agent: who,
      bytes: hit.bytes,
      mtimeMs: hit.mtimeMs,
      missingAt: null,
      clarify: ref,
    };
    this.entries.push(entry);
    this.entries.sort(byNewest);
    out.added += 1;
    out.entry = entry;
    this.recount();
    out.saved = this.save();
    out.error = out.saved ? null : this.error;
    if (out.saved !== false) {
      try {
        this.onChange?.(entry);
      } catch {
        /* a listener must never break the caller */
      }
    }
    return out;
  }
}

