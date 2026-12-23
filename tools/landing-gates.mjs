#!/usr/bin/env node
// tools/landing-gates.mjs - the three repo-wide checks a landing meets BEFORE any test file is selected.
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
//   THREE  verify:version-tags printed every off-main tag and every untagged release on every landing and failed
//        nowhere (row 1474). It is now the anchor gate below: the working tree against the base ref, refusing a
//        finding this change adds, a pin over a finding the base never carried, a repair instruction relabelled as
//        allowed, a pin left naming nothing, or any net increase in the check's failures. The history main already
//        carries is printed with its command and does not block - that is what the pins file is for - but nothing
//        it prints is a pass, and the check itself exits 1 until each repair instruction is run.
//
// WHAT IT IS NOT. It is not the full suite and it replaces nothing: it is the fixed cost (about fourteen seconds on
// this tree: the whole-tree scan 2 s, the origin half 3 s, and the anchor gate's two refs the rest - 7 s a ref, where
// the same check cost 112 s before its 140 per-tag tree reads became one call) a landing pays before it selects a
// test file, so a gate whose subject is the whole tree is not reachable only by remembering to run it. All three
// checks are cheap because all three already exist; this file is the wiring.
//
//   node tools/landing-gates.mjs            # all three checks on this working tree
//   node tools/landing-gates.mjs --base X   # compare the anchor gate against X instead of origin/main
//   npm run test:changed                    # runs these first (tools/test-changed.mjs)
//   npm run verify:landing-gates            # the same, as a verify:<surface>
//
// Exit 0 when all three pass, 1 when any refuses, 2 on a usage error. A css-split origin half that cannot resolve
// its base (a shallow clone, an export) is reported as SKIPPED with the reason and does not refuse: a gate that
// cannot see its evidence says so, and never reports a pass it did not run. The anchor gate is the other way
// round: a base it cannot read is a refusal, because a comparison it did not make is not a comparison.
import { ALLOW_FILE, evaluate, loadAllowlist, refusalLines, scanWorktree } from "./absolute-paths.mjs";
import { originHalf } from "./verify-css-split.mjs";
import { findingIdentity, repairHint } from "./verify-version-tags.mjs";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync, spawnSync } from "node:child_process";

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

// ---------- the anchor gate's two readings ----------

const short = (sha) => String(sha || "").slice(0, 10);

function refExists(root, ref) {
  try {
    execFileSync("git", ["-C", root, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`], {
      stdio: ["ignore", "ignore", "ignore"],
      timeout: 20000,
    });
    return true;
  } catch {
    return false;
  }
}

// One reading of tools/verify-version-tags.mjs, as its documented JSON contract. Exit 2 is a check that could not
// run and there is no JSON to read, so it is a refusal with the tool's own first line; exit 1 still prints the
// JSON, and that is what this gate compares.
function runVersionTags(root, args) {
  const tool = path.join(root, "tools", "verify-version-tags.mjs");
  if (!existsSync(tool)) return { error: "tools/verify-version-tags.mjs is not in this tree, so the anchor cannot be judged" };
  const r = spawnSync(process.execPath, [tool, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 180000,
    windowsHide: true,
  });
  const first = (text) => String(text || "").trim().split("\n").filter(Boolean)[0] || "no reason printed";
  if (r.status === 2) return { error: `the check could not run (exit 2): ${first(r.stderr)}` };
  try {
    return { json: JSON.parse(String(r.stdout || "").trim()) };
  } catch {
    return { error: `the check printed no JSON (exit ${r.status}): ${first(r.stderr) || String(r.stdout || "").slice(0, 200) || "nothing"}` };
  }
}

// THE ANCHOR GATE, IN THE LANDING PATH (row 1474). verify:version-tags is where a version's tag is judged, and it
// used to be advisory: its findings were printed and ignored by every landing. This gate refuses a change that
// ADDS a finding, ADDS a pin over a finding the base never carried, RECLASSIFIES a repair instruction as allowed,
// LEAVES a pin naming nothing, or leaves the check with more failures than the base had. It judges the two refs and
// compares them, because the check is legitimately red on main for history this change may not write a tag for: a
// gate that refused every landing for those would be the "same historical findings" the pins file exists to stop
// being a signal. What it does NOT do is pass them - every carried repair instruction is printed with its command
// and with the sentence that the check exits 1 until it runs.
//
// The base is read with its own rules and its own pins file (`--pins-from`), so a historical v1 file needs no
// migration before a branch can be compared with it. Both runs are `--offline`: this gate reads refs, never the
// network, and it says which ref it compared.
export function versionTagsGate({ root = ROOT, base = null } = {}) {
  // A tree that does not carry the check has no anchor to judge - a fixture, an export, another project. It says
  // SKIPPED with that reason rather than refusing a landing it has no evidence about, the way the css-split half
  // answers a clone that cannot resolve its base.
  if (!existsSync(path.join(root, "tools", "verify-version-tags.mjs"))) {
    const skipped = "this tree carries no tools/verify-version-tags.mjs";
    return { ok: true, skipped, summary: `version-tags: SKIPPED - ${skipped}, so it has no version anchors to judge`, lines: [] };
  }
  const baseRef = base || (refExists(root, "origin/main") ? "origin/main" : "main");
  if (!refExists(root, baseRef)) {
    return {
      ok: false,
      summary: `version-tags: REFUSED - ${baseRef} cannot be read, so no anchor could be compared`,
      lines: [`  read ${baseRef} first (git fetch origin ${baseRef.replace(/^origin\//, "")}); a gate that cannot see the base judges nothing`],
    };
  }
  const head = runVersionTags(root, ["--json", "--offline"]);
  if (head.error) return { ok: false, summary: `version-tags: REFUSED - ${head.error}`, lines: [] };
  const atBase = runVersionTags(root, ["--json", "--offline", "--ref", baseRef, "--pins-from", baseRef]);
  if (atBase.error) {
    return { ok: false, summary: `version-tags: REFUSED - ${baseRef}'s own reading failed: ${atBase.error}`, lines: [] };
  }
  const H = head.json;
  const B = atBase.json;
  const baseAll = new Set(B.all);
  const headPins = new Map(H.pins.entries.map((e) => [e.identity, e.class]));
  const basePins = new Map(B.pins.entries.map((e) => [e.identity, e.class]));
  const byId = new Map();
  for (const f of [...H.findings, ...H.pinned, ...H.refused, ...H.stalePins]) byId.set(findingIdentity(f), f);

  const refusals = [];
  for (const id of H.all) {
    if (baseAll.has(id)) continue;
    const pin = headPins.get(id);
    refusals.push({
      line: pin
        ? `a class ${pin} pin covers a finding ${baseRef} never carried - a pin may not introduce a defect and pass`
        : `this change adds a finding ${baseRef} never carried, and nobody has named it`,
      finding: byId.get(id) || null,
    });
  }
  for (const [id, cls] of headPins) {
    if (cls !== "allowed" || basePins.get(id) !== "repair") continue;
    refusals.push({ line: "a repair instruction was reclassified as allowed - the anchor has to be repaired, not re-labelled", finding: byId.get(id) || null });
  }
  for (const p of H.stalePins) {
    const id = findingIdentity(p);
    // A pin whose tag now resolves on main is refused whoever repaired the anchor: main carries the release, so the
    // entry's premise is gone and the fix is to delete it - the "the file cannot silently shrink in meaning" rule,
    // with teeth in the landing path. Any other stale pin is refused when this change is what added it.
    if (p.staleWhy) {
      refusals.push({ line: `a pin says a tag is unanchored and that tag now resolves on main - delete the pin in the commit that repaired the anchor`, finding: byId.get(id) || null });
      continue;
    }
    if (basePins.has(id)) continue;
    refusals.push({
      line: `a pin this change adds names no finding at HEAD - a pin must describe something the gate reports`,
      finding: byId.get(id) || null,
    });
  }
  const headFails = H.findings.length + H.refused.length + H.stalePins.length;
  const baseFails = B.findings.length + B.refused.length + B.stalePins.length;
  if (!refusals.length && headFails > baseFails) {
    refusals.push({
      line: `the check at HEAD reports ${headFails} failures against ${baseFails} at ${baseRef} - this change leaves the anchor gate worse than it found it`,
      finding: null,
    });
  }

  const carried = H.refused.filter((p) => basePins.get(findingIdentity(p)) === "repair");
  const notes = [];
  if (carried.length) {
    notes.push(
      `  ${carried.length} repair instruction${carried.length === 1 ? "" : "s"} carried from ${baseRef}: the check exits 1 until each command runs, and this change does not add one`,
    );
    for (const p of carried.slice(0, 6)) {
      notes.push(`    v${p.version}  ${p.repair || repairHint(p) || "repair the anchor, then delete the pin"}`);
    }
    if (carried.length > 6) notes.push(`    ... and ${carried.length - 6} more: node tools/verify-version-tags.mjs --limit 0`);
  }
  if (refusals.length) {
    const lines = [];
    for (const r of refusals.slice(0, 10)) {
      lines.push(`  ${r.line}`);
      if (r.finding && r.finding.message) lines.push(`    ${r.finding.message}`);
      const hint = r.finding ? repairHint(r.finding) : null;
      if (hint) lines.push(`    fix: ${hint}`);
    }
    if (refusals.length > 10) lines.push(`  ... and ${refusals.length - 10} more: node tools/verify-version-tags.mjs --limit 0`);
    lines.push(...notes);
    return {
      ok: false,
      summary: `version-tags: REFUSED - ${refusals.length} failure${refusals.length === 1 ? "" : "s"} this change adds or leaves, against ${baseRef} at ${short(B.commit)}`,
      lines,
      head: H,
      base: B,
    };
  }
  return {
    ok: true,
    summary:
      `version-tags: PASS - ${H.versions} bumps, ${H.pinned.length} allowed pin${H.pinned.length === 1 ? "" : "s"}, ` +
      `${carried.length} repair instruction${carried.length === 1 ? "" : "s"} carried, ${headFails} failure${headFails === 1 ? "" : "s"} at HEAD ` +
      `against ${baseFails} at ${baseRef} and none of them this change's`,
    notes,
    lines: notes,
    head: H,
    base: B,
  };
}

// Both, with the lines a caller prints. The summaries always print - a green run says what it measured - and a
// refusal adds the block that names the file, the line and the fix.
export function landingGates({ root = ROOT, base = null } = {}) {
  const absolutePaths = absolutePathsGate({ root });
  const cssOrigin = cssOriginGate({ root });
  const versionTags = versionTagsGate({ root, base });
  const ok = absolutePaths.ok && cssOrigin.ok && versionTags.ok;
  const lines = [absolutePaths.summary, cssOrigin.summary, versionTags.summary];
  for (const gate of [absolutePaths, cssOrigin, versionTags]) {
    if (gate.notes) lines.push(...gate.notes);
    if (gate.ok) continue;
    lines.push(...gate.lines);
    lines.push("");
  }
  return { ok, absolutePaths, cssOrigin, versionTags, lines };
}

// ---------- the command line ----------

function main(argv) {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log("usage: node tools/landing-gates.mjs [--base <ref>]   (all three checks on this working tree)");
    return 0;
  }
  let base = null;
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--base") base = String(argv[(i += 1)] || "") || null;
    else rest.push(argv[i]);
  }
  if (rest.length) {
    console.error(`landing-gates: unknown argument "${rest[0]}"`);
    console.error("usage: node tools/landing-gates.mjs [--base <ref>]   (all three checks on this working tree)");
    return 2;
  }
  let root = process.cwd();
  try {
    root = execFileSync("git", ["-C", root, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim() || root;
  } catch {
    /* not a git tree: the absolute-paths gate answers with its own refusal */
  }
  const verdict = landingGates({ root, base });
  for (const l of verdict.lines) console.log(l);
  if (verdict.ok) {
    console.log("");
    console.log("landing gates: PASS - all three checks ran on this tree; a landing that changes a rule, adds a path or moves a version anchor must record it");
    return 0;
  }
  console.log("");
  console.log("landing gates: REFUSED - record the change above in the commit that makes it, then run this again");
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
