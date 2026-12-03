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
//                 best-only answer its other callers use.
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
// WHAT IT DOES NOT DO. It does not wake, journal, write state or read a file. The assistant calls `fired`
// with what this returns, and `fired` owns the level, the dedupe window and the wake itself.
import { clip, detectCycle, detectRepeats, toolSigs } from "./assistant/read.js";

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

/** The index of the first call with this key, or 0 when the key is not in the list. */
function firstIndexOf(sigs, key) {
  for (let i = 0; i < sigs.length; i += 1) if (sigs[i].key === key) return i;
  return 0;
}

/**
 * Every loop the console shows, strongest first. A repeat wins over a cycle exactly as the old rule did:
 * `detectCycle` is the fallback for A -> B -> C -> A -> B -> C, where no single call repeats enough.
 *
 * A signal is { kind, tool, argument, count, chain, firstIndex, firstAt, lastAt, key }. `chain` is the call
 * keys the loop is made of, and is what `loopProgress` excludes when it asks what else the run did.
 */
export function loopSignals(lines, limit = 3) {
  const sigs = toolSigs(lines);
  const repeats = detectRepeats(lines, limit).map((c) => ({
    kind: "repeat",
    tool: c.tool,
    argument: c.input,
    count: c.count,
    chain: [c.key],
    firstIndex: firstIndexOf(sigs, c.key),
    firstAt: c.firstAt || 0,
    lastAt: c.lastAt || 0,
    key: c.key,
  }));
  if (repeats.length) return repeats;

  const cycle = detectCycle(lines);
  if (!cycle) return [];
  const calls = sigs.slice(-cycle.len);
  if (!calls.length) return [];
  const chain = calls.map((c) => c.key);
  return [
    {
      kind: "cycle",
      tool: calls[0].tool,
      argument: calls.map((c) => `${c.tool} ${c.input}`.trim()).join(" then "),
      count: cycle.repeats,
      chain,
      firstIndex: Math.max(0, sigs.length - cycle.len),
      firstAt: calls[0].at || 0,
      lastAt: calls[calls.length - 1].at || 0,
      key: chain.join(">"),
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
 * The wakes one run's console calls for: one per distinct tool, in the order the loops are loudest first.
 *
 * A run that has already ended is not judged, however many repeats its console holds: a loop is a live
 * condition, and waking an owner about one that is over is the alert the settle already carries. A run whose
 * status is not `running` (a `starting` cut, a `waiting` gateway hold) has no console to loop on either.
 */
export function loopWakesOf(job, lines, limit = 3) {
  if (!job) return [];
  if (job.endedAt) return [];
  if (String(job.status || "").toLowerCase() !== "running") return [];
  const out = [];
  for (const signal of loopSignals(lines, limit)) {
    const progress = loopProgress(lines, signal);
    const since = progressText(progress);
    const repeat = signal.kind === "repeat";
    out.push({
      // The rearm dedupe in `fired` is keyed on this, so it holds the whole identity: run, then tool.
      key: `${job.id}|${repeat ? signal.tool : `cycle:${signal.tool}`}`,
      tool: signal.tool,
      count: signal.count,
      argument: signal.argument,
      since,
      title: repeat
        ? `${signal.tool} called ${signal.count}× with the same input`
        : `${signal.chain.length}-call cycle repeated ${signal.count}×`,
      detail: repeat
        ? `${signal.tool} · ${clip(signal.argument, 120)} · ${signal.count} repeat${signal.count === 1 ? "" : "s"} · ${since}`
        : `${clip(signal.argument, 120)} · ${signal.count} repeats · ${since}`,
      evidence: [
        { label: "tool", value: signal.tool },
        { label: "repeats", value: String(signal.count) },
        { label: "argument", value: clip(signal.argument, 140) },
        { label: "since the loop began", value: since },
      ],
    });
  }
  return out;
}
