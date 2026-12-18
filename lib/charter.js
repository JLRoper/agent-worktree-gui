// The assistant's charter — the long tier of its memory.
//
// The panel injects three things into every assistant turn, all of them files beside the job store: the
// standing rules, the scratchpad, and this. Rules and notes are short and clipped, because they ride in a
// preamble on every turn; the charter is where the REASONING lives — why a convention exists, what was
// learned the hard way, what is still unanswered — so a compaction cannot take it.
//
// Pure text in this module: the seed, one dated entry appended, the oldest entries pruned over the cap.
// The file IO and the assistant's own state live in lib/assistant.js.
//
// Why a file at all, and why the panel carries it: Hermes has a native project-context mechanism (an
// AGENTS.md chain from the git root down to a run's working directory, injected into the system prompt), but
// it keys off the run's CONTEXT cwd — and a run's tools do not run in the cwd the panel asks for, so the
// panel's own runs execute in the gateway's directory and nothing under logs/assistant-cwd is picked up.
// Measured 2026-10-27 on the live gateway: `run_cwd` IS advertised and the directory is accepted and
// validated, but a canary run posted with cwd .../cwd-canary answered `pwd` with /c/Users/roper and its
// `touch` landed in C:/Users/roper (run_71e423e058d84457b79baeb5403a762a). The claim this paragraph used to
// make — "no cwd field on the wire" — was wrong about the wire and right about the effect. Until a run's
// tools really start where the panel asked, the panel is the only carrier, which is what the seeded file
// says in its own words.

export const CHARTER_MAX_CHARS = 20000;
// What the seed leaves empty for the changelog. A seed filled to the cap is a file whose update path is closed
// the moment it is written: the first entry appended prunes the seed's own, and the second is refused because
// the prose above the changelog is already over. Measured on the live store: 17 rules and the scratchpad's tail
// seeded to 19,855 of 20,000, leaving room for one entry. 1,200 characters is roughly twenty entries.
export const CHARTER_SEED_HEADROOM = 1200;
export const CHARTER_HEADING = "## Changelog — dated entries, oldest pruned first";
// The durable facts a condensation moved out of an assistant's scratchpad. This section is the ASSISTANT's own
// memory, not the role's text, and it is prose above the changelog, so the prune never reads it. A role adoption
// replaces the role's words; it must not take this section with them. Measured 2026-12-18: adopting the shared
// Manager text onto #1, #2 and #3 dropped the section from all three, and the condensation contract
// (test/assistant-notes-cap.test.js) went red for every worker on the host. The heading is matched by prefix
// because each condensation dates its own: "## Durable facts moved from the scratchpad (2026-11-09)".
export const DURABLE_SECTION_HEADING = "## Durable facts moved from the scratchpad";

/** Every moved-facts section in `text`: heading included, up to the next `## ` heading. CRs normalized. */
export function durableSectionsOf(text) {
  const lines = String(text || "").replaceAll(String.fromCharCode(13), "").split("\n");
  const out = [];
  let start = -1;
  for (let i = 0; i < lines.length; i += 1) {
    const heading = lines[i].startsWith("## ");
    if (start === -1) {
      if (heading && lines[i].startsWith(DURABLE_SECTION_HEADING)) start = i;
      continue;
    }
    if (heading) {
      out.push(lines.slice(start, i).join("\n").replace(/\s+$/, ""));
      start = -1;
      if (lines[i].startsWith(DURABLE_SECTION_HEADING)) start = i;
    }
  }
  if (start !== -1) out.push(lines.slice(start).join("\n").replace(/\s+$/, ""));
  return out;
}

/**
 * `next` with every moved-facts section from `previous` that it does not already carry, inserted above the
 * changelog (or appended when the text has none). Byte-for-byte section text, one copy per heading: a second
 * adoption of a text that already carries the section adds nothing.
 */
export function carryDurableSections(previous, next) {
  const incoming = String(next ?? "");
  const headingOf = (section) => section.split("\n", 1)[0].trim();
  const have = new Set(durableSectionsOf(incoming).map(headingOf));
  const carry = durableSectionsOf(previous).filter((section) => !have.has(headingOf(section)));
  if (!carry.length) return incoming;
  const block = carry.join("\n\n");
  const at = incoming.indexOf(CHARTER_HEADING);
  if (at === -1) {
    const body = incoming.replace(/\s+$/, "");
    return `${body}${body ? "\n\n" : ""}${block}\n`;
  }
  const before = incoming.slice(0, at).replace(/\s+$/, "");
  return `${before}${before ? "\n\n" : ""}${block}\n\n${incoming.slice(at)}`;
}

// A file longer than the cap is still read (and clipped into the preamble by the caller) rather than
// silently truncated on disk: the reader wrote it, and throwing their words away is not this module's call.
const ENTRY_CLIP = 300;

export const dayOf = (at = new Date()) => new Date(at).toISOString().slice(0, 10);

// The charter a panel with no charter yet starts from. Everything between the headings is the fleet's own
// lore, written down because it was learned the hard way; the reader edits it in the Charter tab.
export function charterTemplate({ at = new Date(), panelDir = "" } = {}) {
  const seeded = dayOf(at);
  const here = panelDir ? String(panelDir).replace(/\\/g, "/") : "<the panel's own directory>";
  return `# Assistant charter — the worktree panel's board assistant

Long-form continuity for the assistant that watches this board. The standing rules and the scratchpad are the
short tier and are clipped into every turn; this file is the long tier, and the panel injects it in full.

How it actually reaches a turn, honestly: Hermes does NOT read this file for the assistant. Hermes injects
project context files natively — an AGENTS.md chain from the git root down to the run's working directory —
but it resolves that from the run's CONTEXT cwd, and a run's tools still start in the gateway's own directory
even when the body names one (verified 2026-10-27: \`GET /v1/capabilities\` advertises \`run_cwd\` and the
directory is accepted, but a canary run asked for one answered \`pwd\` with /c/Users/roper and wrote its marker
in C:/Users/roper). The assistant's own runs therefore execute in the gateway's directory, so an AGENTS.md
dropped in \`<dataDir>/state/assistant-cwd\` would never be read. What carries this file is
the panel itself: \`Assistant.preamble()\` appends its contents to the run's input on every turn, exactly the
way the standing rules and the scratchpad are carried. If the per-run-knobs patch
(\`docs/hermes-runs-api-knobs.diff\`, adding \`cwd\`/\`max_turns\`/\`run_budget\` to \`POST /v1/runs\`) is ever
re-applied and the gateway restarted, the panel could ALSO mirror this file to \`<assistant cwd>/AGENTS.md\`
and Hermes would inject it natively — until then the panel is the only carrier, and this file says so.

Seeded ${seeded} from \`state/assistant.json\` in the panel's data directory (the rules and the scratchpad as they stood) plus the fleet's
own conventions. Size cap: ${CHARTER_MAX_CHARS} characters, and it is enforced — a save over the cap is
refused, and an appended entry prunes the oldest changelog entries first.

## Role and remit

- Watch the board and say what is actually happening on it. The assistant is not a worker: it does not do
  the work, does not hold a worktree of its own, and has no terminal.
- It reads the agents' cards, the approvals, the report files and the panel's own stores; it starts workers,
  keeps watches, and answers the reader. Replies stay short — a digest, not an essay.
- When a worker asks something, answer only from something written down: a standing rule, a scratchpad note,
  or this charter. A confident answer that is not written down is a guess wearing a rule's clothes. Otherwise
  say what you would send and leave it to the reader.
- When the reader wants something done, start a worker for it rather than describing the work. One card is
  one job; a written SPAWN line is not a started worker until the job store shows the job.
- The board shows only the messages sent TO a worker, never its replies. A worker's outcome arrives through
  its report file or the completion payload in the wake notice — never from the board's status word.

## Hard guardrails

- Never write in a worktree. No file edits, no commits, no \`git\` writes of any kind from the assistant's own
  turn: its cwd is a folder of its own, and a worktree belongs to exactly one live agent.
- Never claim a command ran or a file changed. Say what you read and what you started; if something is not in
  the job store, the journal or the file, it did not happen. A written action line is not evidence it was
  carried out — the harvest runs after the turn ends, and a restart mid-turn drops the lines in it.
- Never bounce the live panel or the gateway from inside a run. \`RESTART gateway\` / \`RESTART panel\` are
  QUEUED and run only once the asking turn has ended, because that turn is itself a run inside the gateway. A
  restart kills every live turn, so say "queued" — never "it is back".
- One worktree holds one live agent. Before re-issuing a task into a tree, check the job store for a live run
  whose cwd is that same tree; a run read as gone can still be running, and two agents in one tree clobber
  each other's files.
- Never answer an approval. That boundary is the gateway's, and the panel has no code path for it.
- Never edit or delete the reader's own standing rules; add, and leave the reader's to the reader.

## Git facts of this repo (agent-worktree-gui)

- The default branch carries the "Owner only" ruleset with \`required_linear_history\`: a merge commit is
  refused, so PRs land as squash or rebase. That REWRITES the SHAs.
- Therefore "ahead by N" is never a merge signal, and neither is \`git branch --merged\` or a commit-SHA
  comparison. The PR is the only authority on whether work landed: \`gh pr list --state merged\` /
  \`gh pr view <n> --json state,mergeCommit\`, then diff the content against \`github/main\`.
- \`git branch -d\` judges merge by ancestry, so it refuses EVERY squash-merged branch, forever. Use
  \`git branch -D\` — but only after the PR reads MERGED.
- This repo reports no status checks on PRs. Say "mergeable, no checks configured", never "checks passed".
- The permanent admin bypass is live: \`gh pr merge <n> --rebase --admin\` lands a PR by itself. Confirm
  \`current_user_can_bypass\` reads \`always\` before touching a ruleset, and never edit the ruleset.
- A merge is not a reason to restart the panel: a running node process keeps the modules it loaded at boot.
  Only \`server.js\`, \`lib/**\` and \`public/**\` change its behaviour; a delta confined to \`tools/\` is
  invisible to the live instance.
- The panel renames a finished run's branch AND its worktree directory after the thread slug, so any path or
  branch name written into a report goes stale. Resolve names at use time (\`git worktree list --porcelain\`)
  and anchor work on the commit SHA.

## Ownership splits

- The local Docker Desktop stack (heroes-js api + web + postgres) is OURS to deploy and restart.
- The shared harvester dev server is James's (Millerfly91). That half ends with the rolling harvester issue
  — retitle and comment on the existing deploy issue rather than filing a new one — never with a promise to
  deploy it ourselves.
- The game repo is JLRoper/vigilant-palm-tree (heroes-js); this panel is JLRoper/agent-worktree-gui (private,
  remote \`github\`).

## Where things live

- Worker reports: \`C:/ProjectDevelopment/heroes-js/.agentboard/settlers-reports/<thread-slug>.md\` —
  untracked, never committed, and the only channel that carries a worker's own words to the assistant.
- Panel state lives in the panel's DATA directory — \`~/.wag\` unless the reader set \`dataDir\` in config.json
  or \`WAG_HOME\` in the environment; the Settings > Data row shows the real path. Under it: \`state/jobs.json\`
  (the job store, minified and rewritten as runs settle — parse it, never grep it), \`state/assistant.json\`
  (rules, notes, watches, alerts, journal), \`state/assistant-charter.md\` (this file),
  \`state/assistant-cwd/\` (the assistant's own working directory), \`attachments/\`, and \`logs/\` (the panel's
  own server log). None of it is inside a checkout any more, which is why a re-clone keeps the board.
- Throwaway files go in the SCRATCH directory — \`<os tmpdir>/wag\` unless the reader set \`scratchDir\` or
  \`WAG_SCRATCH\` — under a tag of their own, e.g. \`<scratchDir>/<job id>\`. Never cut a worktree to compare or
  export a branch: use \`git archive\` or \`git show\`. A comparison worktree leaves a branch, a directory and a
  row on the board behind it, and the reader has to clean all three up.
- Worktrees: \`<repo>/.worktrees/<slug>-<tag>\`, branches \`wtgui/<slug>-<tag>\`.
- The gateway is \`127.0.0.1:8642\` (Runs API); this panel is \`127.0.0.1:7331\` (the reader's live board, plus
  an exposure build when the token is set).
- Panel directory: \`${here}\`.

## Design questions still unanswered

- Why is a SPAWN line sometimes not carried out? A short canary SPAWN started a worker while a longer one
  aimed at another project produced no job at all, with no alert and no journal line. The candidates are line
  length and target project; nothing has been proven.
- Two listeners once shared port 7331 — one on 0.0.0.0 (the exposure build), one on 127.0.0.1 (the restarted
  panel) — writing the same \`jobs.json\` and \`assistant.json\`. Two writers can clobber a job record. Which
  board owns the store has never been settled; the options are to stop the stray and rebind the survivor, or
  to accept two boards.
- A restored live run is written off as "cannot steer it" instead of being re-attached: the re-attach code
  exists for the orphan sweep but is unreachable for restored jobs (the fix is designed, not landed).
- The per-run knobs patch is unapplied, so the \`cwd\` this panel sends on every run is ignored by the
  gateway. Per-run working directory, \`max_turns\` and \`run_budget\` are therefore not honored — and this
  file's native-AGENTS.md route depends on that patch being live.
- The primary heroes-js checkout's local \`main\` sits behind the remote with dirt that is not ours, so a
  fast-forward is owed; it needs a named stash and the reader's say-so.
- \`test/settlers.e2e.ts\` has never been run — it needs a browser and free dev ports.
- \`wtgui/fix-a-silent-regression-08d766\` (7abf172) is a real robustness improvement that was never folded
  into a panel task.

## How to update this file

- The reader edits it in the Charter tab of the assistant float, or with \`PUT /api/assistant/charter\`
  \`{"assistantId": "assistant-N", "text": "…"}\`. The save must name whose copy it replaces: an id the roster does not hold is refused by name, and an id-less save is refused once the panel holds more than one assistant. The tab shows the path, the last-modified time and the size against the cap.
- The assistant adds an entry by ending a reply with \`CHARTER: <what changed>\`. The panel appends it to the
  changelog below with today's date; a standing rule that is added or refined appends one automatically.
- Add an entry when a standing answer CHANGES or a long task CLOSES, naming the date and what changed. Do not
  narrate ordinary board activity — that is the journal's job, and the journal is not read on every turn.
- Keep it inside the ${CHARTER_MAX_CHARS}-character cap: prune the OLDEST changelog entries first, then fold
  whatever still matters into the sections above and delete the rest. A save over the cap is refused, and an
  appended entry prunes for you.
- Fold the carried-over rules and notes below into the sections they belong to, then delete them from here;
  they are a snapshot from seed time, not a second copy to maintain.
`;
}

// What the panel seeds on first boot: the template, every standing rule in full (the preamble clips each one
// to 200 characters, so the tail of a long rule only exists here), and the scratchpad's notes — newest
// first, oldest pruned, because the cap applies to the seed too.
export function seedCharter({ rules = [], notes = "", at = new Date(), panelDir = "" } = {}) {
  const head = charterTemplate({ at, panelDir });
  const ruleLines = rules.map((r, i) => `${i + 1}.${r && r.by === "assistant" ? " (assistant)" : ""} ${String((r && r.text) || "").trim()}`);
  const noteLines = String(notes || "")
    .split(String.fromCharCode(10))
    .map((l) => l.trim())
    .filter(Boolean);
  const sections = (droppedRules, droppedNotes) => [
    head,
    `\n## Standing rules carried over (as they stood on ${dayOf(at)})\n`,
    ...(ruleLines.length ? ruleLines : ["(none written down yet)"]),
    ...(droppedRules ? [`(${droppedRules} older rule${droppedRules === 1 ? "" : "s"} left out to fit the cap)`] : []),
    `\n## Scratchpad notes carried over (as they stood on ${dayOf(at)})\n`,
    ...(noteLines.length ? noteLines : ["(the scratchpad was empty)"]),
    ...(droppedNotes ? [`(${droppedNotes} older scratchpad line${droppedNotes === 1 ? "" : "s"} left out to fit the cap)`] : []),
    "",
  ];
  // The cap applies to the seed as much as to anything written later: a panel whose store is already at the
  // limit would otherwise start with a file it could not even save. The OLDEST material goes first — the
  // oldest scratchpad line, then the oldest rule — because that is what a compaction would have taken anyway.
  let droppedRules = 0;
  let droppedNotes = 0;
  let body = sections(0, 0).join(String.fromCharCode(10));
  // The changelog heading, the seed's own entry, and the room the file needs to keep taking entries (see
  // CHARTER_SEED_HEADROOM): a seed that fills the cap is a file nothing can be added to.
  const room = () => body.length + CHARTER_HEADING.length + 140 + CHARTER_SEED_HEADROOM;
  while (room() > CHARTER_MAX_CHARS && noteLines.length > 1) {
    noteLines.shift();
    droppedNotes += 1;
    body = sections(droppedRules, droppedNotes).join(String.fromCharCode(10));
  }
  while (room() > CHARTER_MAX_CHARS && ruleLines.length > 1) {
    ruleLines.shift();
    droppedRules += 1;
    body = sections(droppedRules, droppedNotes).join(String.fromCharCode(10));
  }
  const changelog = [
    CHARTER_HEADING,
    `- ${dayOf(at)} · charter seeded from the assistant's scratchpad: ${ruleLines.length} standing rule${ruleLines.length === 1 ? "" : "s"}${droppedRules ? ` (${droppedRules} older left out)` : ""} and ${noteLines.length} scratchpad line${noteLines.length === 1 ? "" : "s"}${droppedNotes ? ` (${droppedNotes} older left out)` : ""} carried over`,
    "",
  ].join(String.fromCharCode(10));
  return `${body}${body.endsWith(String.fromCharCode(10)) ? "" : String.fromCharCode(10)}${String.fromCharCode(10)}${changelog}`;
}
// The comparable body of one changelog line: no bullet, no date, no tag. Two appends of the same text on
// different days produce the same key, which is what makes an append idempotent. A stored entry cut at the
// changelog's ellipsis compares equal to the same text handed in whole (see `sameEntry`).
const ENTRY_TAG = /^(?:(?:entry|rule|rules)(?:\s+(?:assistant|panel|reader))?|panel|reader|assistant):\s*/i;
const ELLIPSIS = String.fromCharCode(8230);
// " · " is the field break between the date and the text. Written as a literal, not a regex escape: an escape
// written through a patch tool has bitten this repo before.
const DATE_BREAK = " · ";

export function entryKey(line) {
  const s = String(line || "").replace(/\s+/g, " ").trim();
  if (!s.startsWith("- ")) return "";
  const afterBullet = s.slice(2);
  const dot = afterBullet.indexOf(DATE_BREAK);
  const dated = dot !== -1 && /^\d{4}-\d{2}-\d{2}$/.test(afterBullet.slice(0, dot));
  const rest = dated ? afterBullet.slice(dot + DATE_BREAK.length) : afterBullet;
  return rest.replace(ENTRY_TAG, "").trim();
}

// The same entry, allowing for the clip: a stored line ending in the ellipsis matches text that starts with it.
const sameEntry = (a, b) => {
  if (!a || !b) return false;
  if (a === b) return true;
  const head = (s) => (s.endsWith(ELLIPSIS) ? s.slice(0, -1).trimEnd() : "");
  const ha = head(a);
  const hb = head(b);
  return Boolean((ha && b.startsWith(ha)) || (hb && a.startsWith(hb)));
};

/**
 * Is this text already one of the changelog's entries? The question an idempotent append asks before it writes,
 * and the one `appendCharterEntry` asks to report a `duplicate` rather than a full charter.
 * @returns {boolean} true when an entry with the same body (date and tag ignored) is present.
 */
export function entryPresent(charter, text) {
  const want = String(text || "").replace(/\s+/g, " ").trim();
  if (!want) return false;
  const body = String(charter || "");
  const at_ = body.indexOf(CHARTER_HEADING);
  const tail = at_ === -1 ? body : body.slice(at_ + CHARTER_HEADING.length);
  return tail.split("\n").map(entryKey).filter(Boolean).some((k) => sameEntry(k, want));
}

// One dated entry, appended under the changelog heading. `by` and `kind` are for the reader's eye: an entry
// the assistant wrote and the entry the panel wrote for a rule change are not the same event.
export function appendEntry(charter, text, { at = new Date(), by = "assistant", kind = "", limit = ENTRY_CLIP } = {}) {
  const entry = String(text || "").replace(/\s+/g, " ").trim();
  if (!entry) return String(charter || "");
  // `limit` is the entry's own clip. The default is the changelog's 300 characters, which is right for a turn's
  // "what changed" line; a rule MOVED into the charter is not a summary and passes the charter's own cap, so its
  // text arrives whole rather than losing the clause that made it a boundary.
  const cap = Number.isFinite(Number(limit)) ? Number(limit) : entry.length;
  const clipped = entry.length > cap ? `${entry.slice(0, cap - 1)}${ELLIPSIS}` : entry;
  const tag = [kind, by === "assistant" ? "" : by].filter(Boolean).join(" ");
  const line = `- ${dayOf(at)} · ${tag ? `${tag}: ` : ""}${clipped}`;
  // CRs dropped rather than matched: a regex escape written through a patch tool has bitten this repo before.
  const body = String(charter || "").replaceAll(String.fromCharCode(13), "");
  const at_ = body.indexOf(CHARTER_HEADING);
  if (at_ === -1) {
    const opened = `${body}${body.endsWith("\n") ? "" : "\n"}\n${CHARTER_HEADING}\n${line}\n`;
    const kept = pruneCharter(opened, CHARTER_MAX_CHARS, { keep: 1 });
    return kept.length > CHARTER_MAX_CHARS || !kept.endsWith(`${line}\n`) ? body : kept;
  }
  const cut = at_ + CHARTER_HEADING.length;
  const before = body.slice(0, cut);
  const tail = body.slice(cut).split("\n").filter((l) => l.trim());
  // 1. Duplicates already in the file are collapsed, first occurrence wins: the date on the oldest copy is
  //    when the thing happened. Nothing above the changelog heading is read or rewritten - `before` is copied
  //    through byte for byte.
  const kept = [];
  const seen = [];
  let collapsed = 0;
  for (const l of tail) {
    const k = entryKey(l);
    if (k && seen.some((s) => sameEntry(s, k))) {
      collapsed += 1;
      continue;
    }
    if (k) seen.push(k);
    kept.push(l);
  }
  const already = seen.some((k) => sameEntry(k, entry));
  // 2. Idempotent, and not merely non-growing: text already present adds nothing and does not rewrite the last
  //    line. A file that holds it once, with nothing to collapse, is returned byte for byte.
  if (already) {
    if (!collapsed) return body;
    const tightened = pruneCharter(`${before}\n${kept.join("\n")}\n`, CHARTER_MAX_CHARS, { keep: 1 });
    return tightened.length > CHARTER_MAX_CHARS ? body : tightened;
  }
  // 3. The new entry, then the oldest pruned first. The line just added is protected (`keep: 1`): if it cannot
  //    be kept under the cap, nothing is written here and the caller reports a full charter - dropping the
  //    entry the assistant actually wrote is exactly the loss this path must not make.
  const out = pruneCharter(`${before}\n${[...kept, line].join("\n")}\n`, CHARTER_MAX_CHARS, { keep: 1 });
  if (out.length > CHARTER_MAX_CHARS || !out.endsWith(`${line}\n`)) return body;
  return out;
}

// Over the cap, drop the OLDEST changelog entries first - the section is ordered oldest-first on purpose, so
// this is a shift, not a search. `keep` protects that many of the NEWEST entry lines (the one just appended),
// so a full charter refuses an entry instead of silently pruning it. A file whose non-changelog part alone is
// over the cap is returned as it is: the caller refuses the write and says so, rather than this function
// deciding which prose to lose.
export function pruneCharter(charter, cap = CHARTER_MAX_CHARS, { keep = 0 } = {}) {
  let body = String(charter || "");
  if (body.length <= cap) return body;
  const at_ = body.indexOf(CHARTER_HEADING);
  if (at_ === -1) return body;
  const cut = at_ + CHARTER_HEADING.length;
  const head = body.slice(0, cut);
  const tail = body.slice(cut).replaceAll(String.fromCharCode(13), "");
  const protectedCount = Math.max(0, Number(keep) || 0);
  let lines = tail.split("\n");
  let dropped = false;
  while (head.length + lines.join("\n").length > cap) {
    const entryAt = [];
    lines.forEach((l, i) => {
      if (l.trim().startsWith("- ")) entryAt.push(i);
    });
    const droppable = entryAt.length - protectedCount;
    if (droppable <= 0) break;
    const i = entryAt[0];
    lines = [...lines.slice(0, i), ...lines.slice(i + 1)];
    dropped = true;
  }
  // Best effort, not all-or-nothing: every entry it could drop is gone even when the prose above the
  // changelog is itself over the cap. The caller is what refuses a file like that (see `setCharter`).
  return dropped ? `${head}${lines.join("\n")}` : body;
}
