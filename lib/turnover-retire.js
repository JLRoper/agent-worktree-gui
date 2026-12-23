// THE RETIREMENT PLAN: which turnover names have PROVED they landed and may leave the list (queue row 1465).
//
// WHY THIS FILE EXISTS. A turnover name is a record the reader wrote, and three separate facts keep it alive: it is
// the parent record that hangs child trees under their container (parents.json, branch-parents.json read these names),
// its pull request may still be open, and its tip is the only pointer to work that may not have landed. The panel has
// never removed one: measured 2026-12-23 on this host, agent-worktree-gui keeps 205 names, 192 of them resolve nowhere,
// and the chip drew 59 of them as live off a stamp 19 minutes old. Nothing in the panel deletes a branch AND updates
// the record - the three deleters (lib/worktrees.js, lib/cleanup-run.js, lib/cut-receipt.js) do not know the list
// exists - so the list can only be corrected by a rule that reads the evidence, not by a hook on the deleter.
//
// THE RULE IS A LANDING PROOF, NEVER THE ABSENCE OF A BRANCH. "The branch is gone" is the one fact that is true of a
// merged name, a lost name and a mistyped one alike, so it retires nothing here. Three proofs are accepted, and each
// binds the TIP, not the name (a reused name is exactly the case a name-only match gets wrong):
//
//   pr-at-tip        a MERGED pull request whose head ref is the name and whose head sha IS the recorded tip
//                    (lib/turnover-release.js earned the stamp this reads; the stamp must already be ON the entry)
//   tip-on-main      the recorded tip is an ancestor of the project's main: a local merge landed it, which is a
//                    deliberate path on this board (a container merges its children locally, then lands)
//   content-on-main  every file the tip touched is byte-identical between the tip and main: a rewritten commit whose
//                    bytes are on main. Weaker than the other two by construction, so it is the LAST tier and the
//                    caller must have measured it (lib/turnover-prune.js, or tools/turnover-retire.mjs)
//
// A name that vanished with no proof at any tier is KEPT and named. So is a name something still hangs under, and so is
// a name with no clock: a retirement this file cannot date is not a retirement.
//
// THE CLOCK. A proof says the work landed; the clock says the record has been wrong long enough to correct. Two kinds
// of clock, both PERSISTED, because a restart must not reset either:
//
//   release  releasedAt from the stamp: the merge instant the host recorded. Thirty days from it is the window the
//            reader chose (A's report), long enough that a re-cut under a released name reads live before it closes.
//   absence  absentSince from the tips book (lib/turnover-tips.js), the first check that saw the name gone. It exists
//            for the proofs that carry no merge instant (tip-on-main, content-on-main), and it is written into a FILE
//            so a panel that restarts four times in an hour does not restart the clock four times (B's report).
//
// A name that resolves AGAIN wins over every proof: the resolver offers it, and this plan only ever looks at the
// resolver's absent records. That is what makes a re-cut safe without a flag.
//
// WHAT THIS FILE DOES NOT DO: no fs, no git, no clock of its own, no write. It is handed every fact and answers a plan;
// the writer is setProjectTurnover (server.js), the one writer of the four places a turnover save moves together.
import { releasedAtFrom, releasedPrFrom } from "./project-turnover.js";

/** The window the reader chose: a landed name is retired thirty days after its release (or after its first absence). */
export const TURNOVER_RETIRE_WINDOW_DAYS = 30;
export const TURNOVER_RETIRE_WINDOW_MS = TURNOVER_RETIRE_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** The three proofs, in the order they are preferred. The value is what a record and a report carry. */
export const TURNOVER_PROOFS = { pr: "pr-at-tip", ancestor: "tip-on-main", content: "content-on-main" };

/** The one sentence each proof earns, for the log line, the journal line and the report's row. */
export const TURNOVER_PROOF_SENTENCES = {
  "pr-at-tip": "its pull request merged at the tip the panel recorded",
  "tip-on-main": "its recorded tip is an ancestor of main, so a local merge landed it",
  "content-on-main": "every file its tip touched is byte-identical on main, so a rewrite landed it",
};

const collapse = (value) => String(value ?? "").trim().toLowerCase();
const cleanSha = (value) => {
  const sha = String(value ?? "").trim().toLowerCase();
  return /^[0-9a-f]{7,64}$/.test(sha) ? sha : "";
};
// THE CALLER'S PROOF IS CHECKED, NOT TRUSTED: a typo ("ancestor", "content", a stale word from an older build) must
// never read as a proof, because a proof is what removes a record. The two spellings each tier answers are accepted so
// a caller can hand back the reading it took without translating it.
const PROOF_ALIASES = new Map([
  ["pr-at-tip", TURNOVER_PROOFS.pr],
  ["tip-on-main", TURNOVER_PROOFS.ancestor],
  ["ancestor", TURNOVER_PROOFS.ancestor],
  ["content-on-main", TURNOVER_PROOFS.content],
  ["content", TURNOVER_PROOFS.content],
]);
function proofKind(value) {
  return PROOF_ALIASES.get(String(value ?? "").trim().toLowerCase()) || "";
}
const ms = (value) => {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const text = String(value ?? "").trim();
  if (!text) return NaN;
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : NaN;
};
const iso = (value) => {
  const at = ms(value);
  return Number.isFinite(at) ? new Date(at).toISOString() : "";
};

/**
 * WHEN THIS NAME MAY BE RETIRED, and the fact that dates it. `releasedAt` is the merge instant the release rule
 * stamped; `absentSince` is the first check that saw the name gone (the tips book). A name with neither has no clock
 * and is never retired here, because "we cannot say how long this has been wrong" is not a licence to drop a record.
 *
 * @returns `{ at, source: "release"|"absence"|""` }
 */
export function turnoverRetireClock(entry = {}, tip = null) {
  const released = releasedAtFrom(entry?.releasedAt);
  if (released) return { at: released, source: "release" };
  const absent = iso(tip?.absentSince);
  if (absent) return { at: absent, source: "absence" };
  return { at: "", source: "" };
}

/**
 * THE PLAN. Every entry is classified exactly once, in the list's own order, and the answer is pure: the same inputs
 * at the same instant give the same plan, which is what makes a dry run and the run after it comparable.
 *
 * @param {object} input
 * @param {Array}  input.entries     the list as it would be written (stamps already applied), `{ branch, key, ... }`
 * @param {Array}  input.absent      `resolveTurnoverRefs().absent` - names that resolve nowhere, each with its tip
 * @param {Array}  input.offered     `resolveTurnoverRefs().offered` - names that resolve now (live or renamed)
 * @param {object} input.tips        the project's row of the tips book: `{ <lower>: { branch, sha, at, absentSince } }`
 * @param {object} input.proofs      `{ <lower>: "tip-on-main"|"content-on-main" }` measured by the caller; absent means
 *                                   the caller could not prove it (a failed read must never look like a landing)
 * @param {Array}  input.dependants  names something still hangs under (a child tree's parent, a row's branch)
 * @param {Date|string|number} input.now   the instant the plan is made
 * @param {number} input.windowDays  the window, in days (default TURNOVER_RETIRE_WINDOW_DAYS)
 *
 * @returns {{ retired: Array, waiting: Array, kept: Array, offered: string[], classes: object }}
 *          `retired` is the set whose clock has closed and which the check writes away now; `waiting` is the set whose
 *          proof is held but whose clock is still running, with `eligibleAt` on each record - the dry run prints both,
 *          and only a plan the reader NAMES retires a name ahead of its clock.
 */
export function planTurnoverRetirement({
  entries = [],
  absent = [],
  offered = [],
  tips = {},
  proofs = {},
  dependants = [],
  now = new Date(),
  windowDays = TURNOVER_RETIRE_WINDOW_DAYS,
} = {}) {
  const atMs = ms(now);
  const nowIso = Number.isFinite(atMs) ? new Date(atMs).toISOString() : new Date().toISOString();
  const windowMs = (Number(windowDays) > 0 ? Number(windowDays) : TURNOVER_RETIRE_WINDOW_DAYS) * 24 * 60 * 60 * 1000;
  const offeredNames = new Set(
    (Array.isArray(offered) ? offered : [])
      .map((row) => collapse(row?.branch))
      .filter(Boolean),
  );
  const absentByName = new Map();
  for (const row of Array.isArray(absent) ? absent : []) {
    const name = collapse(row?.branch);
    if (name) absentByName.set(name, row);
  }
  const hangsUnder = new Set((Array.isArray(dependants) ? dependants : []).map(collapse).filter(Boolean));

  const retired = [];
  const waiting = [];
  const kept = [];
  const offeredOut = [];
  let unchecked = 0;

  for (const entry of Array.isArray(entries) ? entries : []) {
    const branch = String(entry?.branch ?? "").trim();
    if (!branch) continue;
    const name = collapse(branch);
    const key = entry?.key || null;
    const tip = tips && typeof tips === "object" ? tips[name] || null : null;
    const absence = absentByName.get(name) || null;
    const sha = cleanSha(absence?.sha) || cleanSha(tip?.sha) || cleanSha(entry?.sha);

    // A NAME THAT RESOLVES IS NOT PLANNED, whatever it carries: a re-cut under a released name is a branch the panel
    // must offer, and a stamp on it is history rather than a licence. The resolver already separates the two, and this
    // is the second read of that fact so a caller that hands a stale absent list cannot retire a live name.
    if (offeredNames.has(name) || !absence) {
      if (!absence && !offeredNames.has(name)) unchecked += 1;
      offeredOut.push(branch);
      continue;
    }

    // THE PROOF, in the order the reader ranked it: the stamp first (it names the pull request), then the two tiers the
    // caller measured. A stamp is only a proof when it came from a MERGED record at this tip; lib/turnover-release.js
    // refuses everything else, and this plan never re-reads a pull request to second-guess it.
    const stamped = Boolean(releasedAtFrom(entry?.releasedAt) || releasedPrFrom(entry?.releasedPr));
    const proof = stamped ? TURNOVER_PROOFS.pr : proofKind(proofs?.[name]);
    if (!proof) {
      kept.push({
        branch,
        key,
        sha,
        cls: "inDoubt",
        proof: "",
        why: "its branch is gone and no landing record proves the tip landed - a merged pull request at another sha, a name reused, or an unlanded tip",
      });
      continue;
    }

    // SOMETHING STILL HANGS UNDER IT. A child tree's parent is this name, or a row stands on it: the record is what
    // holds the tree on the chart, so it stays until the tree does, however strong the proof.
    if (hangsUnder.has(name)) {
      kept.push({
        branch,
        key,
        sha,
        cls: "held",
        proof,
        why: "a tree or a row still hangs under this name, and the entry is what holds it on the board",
      });
      continue;
    }

    const clock = turnoverRetireClock(entry, tip);
    const clockMs = ms(clock.at);
    if (!Number.isFinite(clockMs)) {
      kept.push({
        branch,
        key,
        sha,
        cls: "noClock",
        proof,
        // A PROOF THE CLOCK CANNOT DATE IS STILL A PROOF, and the reader is owed that fact: these retire thirty days
        // after the check first reports them gone, not never.
        why: `its landing is proved (${TURNOVER_PROOF_SENTENCES[proof] || proof}) but no release stamp and no first-absence dates the window - the next check starts that clock, and the name retires ${windowDays} days after it`,
      });
      continue;
    }
    const eligibleMs = clockMs + windowMs;
    const record = {
      branch,
      key,
      sha,
      proof,
      proofWhy: TURNOVER_PROOF_SENTENCES[proof] || proof,
      releasedAt: releasedAtFrom(entry?.releasedAt) || "",
      releasedPr: releasedPrFrom(entry?.releasedPr) || 0,
      clock: clock.source,
      clockAt: clock.at,
      eligibleAt: new Date(eligibleMs).toISOString(),
      windowDays: Math.round(windowMs / (24 * 60 * 60 * 1000)),
      at: nowIso,
    };
    if (Number.isFinite(atMs) && atMs >= eligibleMs) retired.push(record);
    else waiting.push(record);
  }

  return {
    retired,
    waiting,
    kept,
    offered: offeredOut,
    classes: {
      total: retired.length + waiting.length + kept.length + offeredOut.length,
      live: offeredOut.length,
      unchecked,
      inDoubt: kept.filter((row) => row.cls === "inDoubt").length,
      held: kept.filter((row) => row.cls === "held").length,
      noClock: kept.filter((row) => row.cls === "noClock").length,
      waiting: waiting.length,
      retire: retired.length,
      // THE SET A NAMED PLAN RETIRES: every name with a proof and nothing hanging under it, ahead of the clock or not.
      // The check writes only `retired`; the tool writes this when the reader names the plan, which is the sweep A's
      // report calls "a separate, named decision".
      plan: retired.length + waiting.length,
    },
  };
}

/** The list without the branches a plan retired: the writer's input, in the list's own order. */
export function withoutTurnoverBranches(entries = [], branches = []) {
  const drop = new Set((Array.isArray(branches) ? branches : []).map(collapse).filter(Boolean));
  if (!drop.size) return Array.isArray(entries) ? entries.slice() : [];
  return (Array.isArray(entries) ? entries : []).filter((entry) => !drop.has(collapse(entry?.branch)));
}

/**
 * WHAT STILL HANGS UNDER A NAME, from the panel's own books. A turnover name is the parent record that holds a child
 * tree on the board, so a name with a live child is never retired however strong its proof: the record IS the tree's
 * place. Three sources answer, and each caller reads the ones it has (server.js from its live books, the tool from the
 * JSON files beside the state):
 *
 *   parents      `{ parent }` rows (parents.json, via ParentBook.rowsFor)
 *   treeParents  `{ parent, tree }` records (branch-parents.json, the cut's own book)
 *   rows         `{ branch }` board rows (a tree or a container row standing on the name)
 *
 * @returns the lower-cased names something hangs under, deduped.
 */
export function turnoverDependants({ parents = [], treeParents = [], rows = [] } = {}) {
  const out = new Set();
  const add = (value) => {
    const name = collapse(value);
    if (name) out.add(name);
  };
  for (const row of Array.isArray(parents) ? parents : []) add(row?.parent);
  for (const row of Array.isArray(treeParents) ? treeParents : []) add(row?.parent);
  for (const row of Array.isArray(rows) ? rows : []) add(row?.branch);
  return [...out];
}

/** ONE RETIRED NAME, in the sentence the log, the journal and the report all print. */
export function turnoverRetirementLine(record = {}, { project = "" } = {}) {
  const where = project ? `${project}: ` : "";
  const branch = String(record?.branch ?? "").trim() || "(no branch)";
  const key = record?.key ? ` (key ${record.key})` : "";
  const proof = TURNOVER_PROOF_SENTENCES[record?.proof] || record?.proof || "a landing record";
  const sha = cleanSha(record?.sha);
  const carried = sha ? `; its recorded tip was ${sha.slice(0, 12)}` : "";
  const pr = Number(record?.releasedPr) > 0 ? ` (pull request #${record.releasedPr})` : "";
  return `${where}turnover registry: retired ${branch}${key} - ${proof}${pr}${carried}`;
}
