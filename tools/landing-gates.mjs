#!/usr/bin/env node
// tools/landing-gates.mjs - the two repo-wide checks a landing meets BEFORE any test file is selected.
//
// WHY THIS FILE EXISTS (row 1280). Two gates were right and neither one ran on the landing that broke it:
//
//   ONE  verify:css-split's ORIGIN half refused a rule edit with no receipt, and it lived inside a script that only
//        `npm run verify:css-split` calls. `npm run test:full` runs test/*.test.js, and no file there read the
//        origin half, so a receipt-less edit was found by whichever LATER row happened to run the gate. That is how
//        row 1218's three .deliver-pop edits stayed red from 88d26985 until row 1276 recorded them by name.
//        test/css-split-origin.test.js and test/css-split-pin.test.js now read it in the suite; this module is what
//        makes `npm run test:changed` - the gate a landing actually runs (AGENTS.md, docs/agents/driving-the-board.md)
//        - reach it too, without waiting for a test to be selected by name.
//
//   TWO  The absolute-paths gate refused every push over two records row 1273 landed unrecorded, because the tool
//        ran only in .githooks/pre-push: the landing that ADDED a path never met it, and the next landing paid.
//        The hook judges the commit being pushed (`--rev`); this module judges the working tree, which is what the
//        next commit will carry, through the same evaluate() the hook's run uses. One rule, two readings.
//
// WHAT IT IS NOT. It is not the full suite and it replaces nothing: it is the fixed cost (about five seconds on this
// tree: the whole-tree scan is 2 s and the origin half 3 s) a landing pays before it selects a test file, so a gate
// whose subject is the whole tree is not reachable only by remembering to run it. Both checks are cheap because both
// already exist; this file is the wiring.
//
//   node tools/landing-gates.mjs          # both checks on this working tree
//   npm run test:changed                  # runs these first (tools/test-changed.mjs)
//   npm run verify:landing-gates          # the same, as a verify:<surface>
//
// Exit 0 when both pass, 1 when either refuses, 2 on a usage error. A css-split origin half that cannot resolve its
// base (a shallow clone, an export) is reported as SKIPPED with the reason and does not refuse: a gate that cannot
// see its evidence says so, and never reports a pass it did not run.
import { ALLOW_FILE, evaluate, loadAllowlist, refusalLines, scanWorktree } from "./absolute-paths.mjs";
import { originHalf } from "./verify-css-split.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

// The check .githooks/pre-push runs, read against the working tree: every tracked file, the allowlist that is on disk,
// and the same evaluate() the hook's `--rev` run uses. `fresh` is a path that arrived with this change; `grown` is one
// that arrived in a file already allowed to hold older ones. Both are refusals, and the lines name the file, the line
// and the allow entry to add (tools/absolute-paths.mjs's refusalLines).
export function absolutePathsGate({ root }) {
  const { files, hits } = scanWorktree(root);
  const allow = loadAllowlist(root);
  const result = evaluate(hits, allow.entries);
  const refusals = refusalLines(result, allow);
  const problems = allow.problems || [];
  const missingAndHit = allow.missing && hits.length > 0;
  const ok = refusals.length === 0 && problems.length === 0 && !missingAndHit;
  const summary = ok
    ? `absolute-paths: clean - ${files} tracked files, ${hits.length} paths in ${allow.entries.size} allowlisted files, none new`
    : `absolute-paths: REFUSED - ${result.fresh.length} file(s) new, ${result.grown.length} over their recorded count` +
      `${problems.length ? `, ${problems.length} unreadable allowlist line(s)` : ""}${allow.missing ? `, no ${ALLOW_FILE}` : ""}`;
  const lines = [...refusals];
  if (problems.length && !refusals.length) {
    for (const p of problems) lines.push(`absolute-paths: allowlist line ${p.line}: ${p.why}`);
    lines.push(`  fix the line in ${ALLOW_FILE}: <path> | <count> | <why the path is there>`);
  }
  if (missingAndHit && !refusals.length) lines.push(`absolute-paths: no ${ALLOW_FILE} in this tree - record each path`);
  return { ok, summary, lines, files, hits: hits.length, allowlisted: allow.entries.size };
}

// The origin half of verify:css-split, read against the working tree. A rule edit whose (selector, was, now) is not in
// ACCEPTED_EDITS refuses, and the lines name the sheet, the line, both values and the receipt to add; a rule that left
// both the sheets and chart.css refuses with the line it used to sit on. Nothing here loosens the gate: a receipt is
// still a named decision in tools/verify-css-split.mjs, and the pin is still what proves nothing moved since.
export function cssOriginGate({ root }) {
  const half = originHalf({ root });
  if (half.skipped) {
    return { ok: true, skipped: half.skipped, summary: `css-split origin: SKIPPED - ${half.skipped}`, lines: [] };
  }
  const v = half.verdict;
  const summary =
    `css-split origin: ${v.ok ? "green" : "REFUSED"} - ${half.measured.length} sheets, ${v.accepted.length} accepted ` +
    `edit(s), ${v.removed.length} accepted removal(s), ${v.unexplained.length} unexplained, ${v.gone.length} lost`;
  return { ok: v.ok, skipped: null, summary, lines: half.lines, verdict: v, sheets: half.measured.length };
}

// Both, with the lines a caller prints. The summaries always print - a green run says what it measured - and a
// refusal adds the block that names the file, the line and the fix.
export function landingGates({ root = ROOT } = {}) {
  const absolutePaths = absolutePathsGate({ root });
  const cssOrigin = cssOriginGate({ root });
  const ok = absolutePaths.ok && cssOrigin.ok;
  const lines = [absolutePaths.summary, cssOrigin.summary];
  for (const gate of [absolutePaths, cssOrigin]) {
    if (gate.ok) continue;
    lines.push(...gate.lines);
    lines.push("");
  }
  return { ok, absolutePaths, cssOrigin, lines };
}

// ---------- the command line ----------

function main(argv) {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log("usage: node tools/landing-gates.mjs   (both checks on this working tree)");
    return 0;
  }
  if (argv.length) {
    console.error(`landing-gates: unknown argument "${argv[0]}"`);
    console.error("usage: node tools/landing-gates.mjs   (both checks on this working tree)");
    return 2;
  }
  let root = process.cwd();
  try {
    root = execFileSync("git", ["-C", root, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim() || root;
  } catch {
    /* not a git tree: the absolute-paths gate answers with its own refusal */
  }
  const verdict = landingGates({ root });
  for (const l of verdict.lines) console.log(l);
  if (verdict.ok) {
    console.log("");
    console.log("landing gates: PASS - both checks ran on this tree; a landing that changes a rule or adds a path must record it");
    return 0;
  }
  console.log("");
  console.log("landing gates: REFUSED - record the change above in the commit that makes it, then run this again");
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
