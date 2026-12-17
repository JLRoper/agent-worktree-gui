// lib/loop-wake.js - a detected tool-call loop, turned into ONE owner-facing wake.
//
// WHY THIS EXISTS. lib/assistant.js `evaluate` has detected a repeated call for a long time, but the
// detection was an alert by default, and its subject was the CALL (tool plus input). A run could raise a
// fresh alert for every input it touched and wake nobody. Row #904 measured that: a worker called patch
// twelve times with the same input at 10:42, the board drew the loop, and the owning assistant heard about
// it only because the Director read the board. A looping worker burns its whole budget with nobody deciding.
//
// WHAT THIS MODULE DECIDES, and nothing else:
//
//   loopSignals   every call that repeats enough, strongest first (lib/assistant/read.js `detectRepeats`),
//                 or the one cycle when no single call is loud enough. `detectRepeat` is still the
//                 best-only answer its other callers use. A repeat with a WRITE under the run's tree
//                 between two of its calls is progress, not a loop: the count restarts at the last write,
//                 and a streak shorter than the bar is no signal at all (queue row 1184).
//   treeWriteOf   the tree fact `loopSignals` judges by: the newest write under the run's tree, as a sweep
//                 read it (lib/assistant/loop-watch.js). A stamp that is missing, older than
//                 LOOP_TREE_TRUST_MS, or followed by a write in the console is NOT evidence, and a notice
//                 waits for the next read instead of being raised on the console alone.
//   loopProgress  whether the run wrote a file or made a commit SINCE the loop began, read from the run's
//                 own console. The repeating calls themselves are not progress past the loop: a patch loop
//                 that keeps patching the same input has written nothing NEW since it started, which is the
//                 fact the owner needs to judge it. Neither is a read.
//   loopWakesOf   the subject, the words and the evidence for one wake per run and per tool. It answers an
//                 empty list for a run that already settled, and an empty list for a run with no loop.
//
// THE SUBJECT IS THE RUN AND THE TOOL, never the repeat count. A loop that grows from 4 to 40 repeats names
// the same subject, so `fired` in lib/assistant.js sees one alert and owns the rearm window. A second tool
// looping in the same run is a different subject and does wake again. A cycle is keyed by its chain, because
// one cycle is not "a tool".
//
// WHAT IT DOES NOT DO. It does not wake, journal, write state or read a file. The tree is READ by
// lib/assistant/loop-watch.js and handed in as `job.treeWrite`; the assistant calls `fired` with what this
// returns, and `fired` owns the level, the dedupe window and the wake itself.
import { clip, detectCycle, detectRepeats, repeatBar, toolSigs } from "./assistant/read.js";
import { jobTreePath } from "./job-trees.js";

// A tool that WROTE something on this host. `execute_code` and `skill_manage` write files too; the browser
// and delegation tools do not write into the run's tree, so they are not here. The list is deliberately
// about the run's own files: a loop is judged by whether the tree moved, not by whether a turn did anything.
export const LOOP_WRITE_TOOLS = new Set([
  "write_file",
  "patch",
  "apply_patch",
  "create_file",
  "edit_file",
  "multi_edit",
  "notebook_edit",
  "str_replace_editor",
  "execute_code",
  "skill_manage",
]);

// A terminal call that writes. `terminal` is one tool for everything, so its text is what says whether the
// call changed a file: a redirect, an in-place edit, a copy or a commit. A bare `npm test` is not a write.
const TERMINAL_WRITE = /(^|[\s;&|(])(?:>|>>|tee\b|sed\s+-i\b|perl\s+-i\b|cp\b|mv\b|touch\b|mkdir\b|rm\b|git\s+(?:add|commit|merge|rebase)\b)/i;
const COMMIT_CALL = /\bgit\b[^\n]{0,120}\bcommit\b/i;

// How long a tree stamp may be trusted. The sweep that reads it runs every 15s (lib/assistant/loop-watch.js
// LOOP_TREE_READ_MS) on the panel's fifteen-second clock, so a stamp older than this means the reads stopped:
// the notice waits for the next one instead of guessing what the tree did since.
export const LOOP_TREE_TRUST_MS = 30_000;

// The cycle detector's own bar (lib/assistant/read.js `detectCycle`, its minRepeats default): three repeats.
const CYCLE_MIN_REPEATS = 3;

/** Did this call write a file or make a commit? One predicate, so "a write" cannot mean two things here. */
function isWriteCall(sig) {
  if (!sig) return false;
  if (LOOP_WRITE_TOOLS.has(sig.tool)) return true;
  if (COMMIT_CALL.test(String(sig.input || ""))) return true;
  return sig.tool === "terminal" && TERMINAL_WRITE.test(String(sig.input || ""));
}

/** A tree fact in the one shape this module compares: `none`, `pending`, `unreadable` or `read`. A raw
 *  mtime is accepted as `read`, because a caller that already holds one must not have to spell the record. */
const NONE = { state: "none" };
function treeFact(tree) {
  if (!tree) return NONE;
  if (typeof tree === "number") return Number.isFinite(tree) && tree > 0 ? { state: "read", at: tree, path: "" } : NONE;
  const state = String(tree.state || "");
  if (state === "pending" || state === "none" || state === "unreadable" || state === "read") return tree;
  const at = Number(tree.mtimeMs ?? tree.at);
  return Number.isFinite(at) && at > 0 ? { state: "read", at, path: String(tree.path || "") } : NONE;
}

/**
 * The tree fact a loop is judged by, from the run and the stamp a sweep left on it (queue row 1184).
 *
 * `pending` is what makes "read the tree BEFORE a notice" true by construction: a run with a tree but no
 * usable stamp produces no signal this pass, and the next sweep's read decides it. A stamp is not usable
 * when it is missing, when it is older than LOOP_TREE_TRUST_MS, or when the console shows a WRITE call
 * after it was taken - a worker that patched a file after the read may have moved the tree, and a notice
 * that claims otherwise is the false positive this row measured.
 */
export function treeWriteOf(job, lines = [], now = Date.now()) {
  const tree = jobTreePath(job || {}) || "";
  if (!tree) return { state: "none", tree: "" };
  const rec = job && job.treeWrite;
  const checkedAt = Number(rec && (rec.checkedAtMs ?? Date.parse(String(rec.checkedAt || ""))));
  if (!rec || !Number.isFinite(checkedAt) || checkedAt <= 0) return { state: "pending", tree };
  const age = Number(now) - checkedAt;
  if (age > LOOP_TREE_TRUST_MS) {
    return { state: "pending", tree, why: `the tree was last read ${Math.round(Math.max(0, age) / 1000)}s ago` };
  }
  for (const s of toolSigs(lines)) {
    if (Number(s.at) > checkedAt && isWriteCall(s)) {
      return { state: "pending", tree, why: "the console shows a write after the tree was last read" };
    }
  }
  const at = Number(rec.mtimeMs ?? Date.parse(String(rec.at || "")));
  if (!Number.isFinite(at) || at <= 0) {
    return { state: "unreadable", tree, path: String(rec.path || ""), why: String(rec.error || "no file under the tree") };
  }
  // A write stamped in the future cannot be placed against the console at all (a clock skew or an archive's
  // timestamps), so it is no evidence either way: the notice falls back to the console rather than going quiet.
  if (at > Number(now) + 60_000) {
    return { state: "unreadable", tree, path: String(rec.path || ""), why: "the newest write is stamped in the future" };
  }
  return { state: "read", tree, at, path: String(rec.path || ""), checkedAt };
}

/** Does this console show anything the loop detector would look at? The cheap gate the tree sweep reads
 *  before it walks a run's tree: a run with no repeat and no cycle costs no filesystem read at all. */
export function hasLoopShape(lines, limit = 2) {
  return detectRepeats(lines, limit).length > 0 || Boolean(detectCycle(lines));
}

/**
 * Every loop the console shows, strongest first. A repeat wins over a cycle exactly as the old rule did:
 * `detectCycle` is the fallback for A -> B -> C -> A -> B -> C, where no single call repeats enough.
 *
 * A signal is { kind, tool, argument, count, chain, firstIndex, firstAt, lastAt, key, tree, resetAt }.
 * `chain` is the call keys the loop is made of, and is what `loopProgress` excludes when it asks what else
 * the run did. `count` is the CURRENT streak, not the lifetime total: calls at or before the newest write
 * under the tree are progress between cycles and do not count (queue row 1184), and `resetAt` is that
 * write when it falls inside the repeat.
 *
 * `tree` is what `treeWriteOf` answered. `pending` answers no signals at all for this pass: the tree must
 * be read before a repeat is called a loop.
 */
export function loopSignals(lines, limit = 3, { tree = null } = {}) {
  const fact = treeFact(tree);
  if (fact.state === "pending") return [];
  const since = fact.state === "read" ? Number(fact.at) || 0 : 0;
  const sigs = toolSigs(lines);

  const signals = [];
  for (const c of detectRepeats(lines, limit)) {
    const all = [];
    for (let i = 0; i < sigs.length; i += 1) if (sigs[i].key === c.key) all.push(i);
    // A call with no stamp cannot be placed before or after the write, so it is KEPT: the honest failure is a
    // repeat counted once too often, never a real loop silenced by a console line the panel could not time.
    const kept = since > 0 ? all.filter((i) => !(Number(sigs[i].at) > 0) || Number(sigs[i].at) > since) : all;
    if (kept.length < repeatBar(c.tool, limit)) continue;
    const first = kept[0];
    const last = kept[kept.length - 1];
    signals.push({
      kind: "repeat",
      tool: c.tool,
      argument: c.input,
      count: kept.length,
      chain: [c.key],
      firstIndex: first,
      firstAt: Number(sigs[first].at) || 0,
      lastAt: Number(sigs[last].at) || 0,
      key: c.key,
      tree: fact,
      resetAt: since > 0 && since > Number(c.firstAt) ? since : 0,
    });
  }
  if (signals.length) return signals;

  const cycle = detectCycle(lines);
  if (!cycle) return [];
  const keys = sigs.map((s) => s.key);
  const tail = keys.slice(-cycle.len);
  const starts = [];
  for (let end = keys.length; end - cycle.len >= 0; end -= cycle.len) {
    if (keys.slice(end - cycle.len, end).join(">") !== tail.join(">")) break;
    starts.unshift(end - cycle.len);
  }
  const kept = since > 0 ? starts.filter((i) => !(Number(sigs[i] && sigs[i].at) > 0) || Number(sigs[i] && sigs[i].at) > since) : starts;
  if (kept.length < CYCLE_MIN_REPEATS) return [];
  const first = kept[0];
  const lastIndex = kept[kept.length - 1] + cycle.len - 1;
  const chain = sigs.slice(first, first + cycle.len).map((c) => c.key);
  return [
    {
      kind: "cycle",
      tool: sigs[first].tool,
      argument: sigs
        .slice(first, first + cycle.len)
        .map((c) => `${c.tool} ${c.input}`.trim())
        .join(" then "),
      count: kept.length,
      chain,
      firstIndex: first,
      firstAt: Number(sigs[first].at) || 0,
      lastAt: Number(sigs[lastIndex] && sigs[lastIndex].at) || 0,
      key: chain.join(">"),
      tree: fact,
      resetAt: since > 0 && since > Number(sigs[starts[0]] && sigs[starts[0]].at) ? since : 0,
    },
  ];
}

/**
 * What the run did AFTER the loop began, past the repeating calls themselves. `wrote` and `committed` are
 * the two facts the wake carries; `calls` is how many calls were judged, so a reader can tell "nothing else
 * ran" from "several things ran and none of them wrote".
 */
export function loopProgress(lines, signal) {
  const sigs = toolSigs(lines);
  const chain = new Set(signal?.chain || []);
  const start = Math.max(0, Number(signal?.firstIndex) || 0);
  let wrote = false;
  let committed = false;
  let calls = 0;
  for (let i = start; i < sigs.length; i += 1) {
    const s = sigs[i];
    if (chain.has(s.key)) continue; // the repeating call is the loop, not progress past it
    calls += 1;
    if (COMMIT_CALL.test(s.input)) committed = true;
    if (LOOP_WRITE_TOOLS.has(s.tool)) wrote = true;
    else if (s.tool === "terminal" && TERMINAL_WRITE.test(s.input)) wrote = true;
  }
  return { wrote, committed, calls };
}

/** The one sentence the wake carries about progress, so the two surfaces cannot word it differently. */
export function progressText({ wrote, committed } = {}) {
  if (wrote && committed) return "wrote a file and made a commit since the loop began";
  if (committed) return "made a commit since the loop began";
  if (wrote) return "wrote a file since the loop began";
  return "nothing written or committed since the loop began";
}

/**
 * The tree evidence, in the two lengths the notice draws: `short` for the detail line, `long` for the
 * evidence row. It names WHICH read answered (queue row 1184): a quiet tree with the instant it has been
 * quiet since, a tree that moved and the instant the count restarted, or - and this must never read as
 * quiet - a tree nobody could read, which leaves the notice resting on the console alone.
 */
export function treeEvidence(tree, { from = 0, reset = false } = {}) {
  const fact = treeFact(tree);
  const iso = (ms) => new Date(Number(ms)).toISOString();
  if (fact.state === "read") {
    const newest = `${iso(fact.at)}${fact.path ? ` (${clip(fact.path, 120)})` : ""}`;
    // A console line with no stamp cannot say when the streak began. The read still can: it was taken after the
    // newest write, and that is the claim the notice makes - never "quiet since 1970".
    if (!(Number(from) > 0)) {
      const read = Number(fact.checkedAt) > 0 ? fact.checkedAt : fact.at;
      return {
        short: `tree quiet at the read ${iso(read)}`,
        long: `the run's tree was quiet when it was read at ${iso(read)}: the newest write under it is ${newest}`,
      };
    }
    if (reset && Number(from) > fact.at) {
      return {
        short: `tree moved ${iso(fact.at)}, quiet since ${iso(from)}`,
        long: `the run's tree last moved at ${iso(fact.at)}${fact.path ? ` (${clip(fact.path, 140)})` : ""}, and nothing under it has been written since ${iso(from)} - the count restarted there`,
      };
    }
    return {
      short: `tree quiet since ${iso(from)}`,
      long: `the run's tree is quiet: nothing under it has been written since ${iso(from)} (the newest write is ${newest})`,
    };
  }
  if (fact.state === "unreadable") {
    return {
      short: `tree unreadable${fact.why ? ` (${fact.why})` : ""}`,
      long: `the run's tree could not be read${fact.why ? ` (${fact.why})` : ""} - this notice rests on the console alone`,
    };
  }
  return {
    short: "tree not read",
    long: "the run's tree was not read - this notice rests on the console alone",
  };
}

/**
 * The wakes one run's console calls for: one per distinct tool, in the order the loops are loudest first.
 *
 * A run that has already ended is not judged, however many repeats its console holds: a loop is a live
 * condition, and waking an owner about one that is over is the alert the settle already carries. A run whose
 * status is not `running` (a `starting` cut, a `waiting` gateway hold) has no console to loop on either.
 *
 * `now` is the sentry's pass clock, not this module's read: the tree stamp's freshness and the reset are
 * both judged against it, so a sweep driven at a chosen instant answers the same question twice the same way.
 */
export function loopWakesOf(job, lines, limit = 3, { now = Date.now() } = {}) {
  if (!job) return [];
  if (job.endedAt) return [];
  if (String(job.status || "").toLowerCase() !== "running") return [];
  const tree = treeWriteOf(job, lines, now);
  const out = [];
  for (const signal of loopSignals(lines, limit, { tree })) {
    const progress = loopProgress(lines, signal);
    const since = progressText(progress);
    const evidence = treeEvidence(signal.tree, { from: signal.firstAt, reset: Boolean(signal.resetAt) });
    const repeat = signal.kind === "repeat";
    out.push({
      // The rearm dedupe in `fired` is keyed on this, so it holds the whole identity: run, then tool.
      key: `${job.id}|${repeat ? signal.tool : `cycle:${signal.tool}`}`,
      tool: signal.tool,
      count: signal.count,
      argument: signal.argument,
      since,
      tree: evidence.short,
      title: repeat
        ? `${signal.tool} called ${signal.count}× with the same input`
        : `${signal.chain.length}-call cycle repeated ${signal.count}×`,
      detail: repeat
        ? `${signal.tool} · ${clip(signal.argument, 120)} · ${signal.count} repeat${signal.count === 1 ? "" : "s"} · ${since} · ${evidence.short}`
        : `${clip(signal.argument, 120)} · ${signal.count} repeats · ${since} · ${evidence.short}`,
      evidence: [
        { label: "tool", value: signal.tool },
        { label: "repeats", value: String(signal.count) },
        { label: "argument", value: clip(signal.argument, 140) },
        { label: "tree", value: evidence.long },
        { label: "since the loop began", value: since },
      ],
    });
  }
  return out;
}
