#!/usr/bin/env node
// tools/landing-gates.mjs - the seven repo-wide checks a landing meets BEFORE any test file is selected, and their
// eight readings: the css split is one check read as two halves.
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
//   FOUR   verify:css-split's PIN half was still unread here (row 1497). ONE wired the origin half by name and left
//        the pin inside `npm run verify:css-split` and two test files, so a tree whose sheets had moved past
//        tools/css-split-pin.txt passed the landing: the origin half passes any rule a later row added, and the pin
//        is the only claim that NOTHING moved since it was written. That is what made every row after a sheet change
//        pay the "prove the stale pin is not mine" step. The pin is read here now, from the same measurement of the
//        sheets the origin half makes, in about 5 ms and with no browser: HALF B (the rule stream the browser
//        applied) still runs only under `npm run verify:css-split`, and that is the one claim the landing does not
//        make.
//
//   FIVE   verify:session-cost was registered, correct, and run by NOBODY (row 1506). It measures the queue card's
//        session row and its task tally, drawn from the shipped renderer at 480 and 1160 px, and it rotted against main
//        for weeks: row 1322 made the card read a page global the harness did not hand in, the gate threw at its first
//        card and ran no check at all, and the only people who found out were workers who ran it by accident and paid a
//        red that was not theirs. Row 1502 fixed the crash and gave it a HARNESS-NOT-RUN guard - which stops the next
//        false red, not the next rot. It is the fourth check below now, and the cost is why that is affordable: about
//        2 s measured on this host, because it boots no panel, opens no port and reads no queue file.
//
//   SIX    Web pages that drifted into a shape the provider's content filter refuses were judged by NOTHING on the
//        landing path (row 1682). tools/docs-shape-scan.mjs could already catch an address, a naked digit run or a
//        credential in a page, and row 1669 had taught it to say which hits it inherited from the base and which this
//        change added - but a landing only met it by running it by hand, so a branch could add a hit, land green and
//        find it in a later red on main. It is the shapes gate below, and it fails only on a hit this
//        change adds: the 59 hits main already carries are recorded in tools/docs-shape-baseline.json and printed as
//        inherited on a line of their own, so the gate cannot become the fourth one found red on base by accident.
//
//   SEVEN  The set said nothing a reader could audit when it passed (row 1721). A gate printed its summary and its
//        refusal block, and a green run was silence after the eight summary lines - so the inherited findings the
//        gates had just learned to compute (the report gate's stale stamps on pages this change does not touch, the
//        shapes gate's standing hits, the anchor gate's "none of them this change's" failures) went into a COUNT and
//        no line ever named one. Landing briefs quote this output as evidence, and an empty block is quoted as clean.
//        Every gate now hands back its inherited entries, and landingGates prints one inherited block on EVERY run:
//        the sentence that nothing is inherited, or one line per finding naming the gate, the subject and why it
//        belongs elsewhere - with the fix where a gate knows one. Not one exit code, refusal or refusal count moved:
//        the block says what the set saw, it does not decide anything.
//
// WHAT IT IS NOT. It is not the full suite and it replaces nothing: it is the fixed cost (measured 20.4 s on this
// tree at 7ce839eb: the whole-tree scan 2 s, the two css-split halves 3 s, and the anchor gate's two refs the rest -
// 7 s a ref, where the same check cost 112 s before its 140 per-tag tree reads became one call) a landing pays before
// it selects a test file, so a gate whose subject is the whole tree is not reachable only by remembering to run it.
// The session-cost gate added about 2 s to that figure on 2026-12-24 (17.1 s -> 19.1 s measured on this host), and the
// shapes gate about 0.3 s on 2026-12-30: it reads the pages the change touches, and the whole docs tree (about 2 s)
// only when the diff moves the detector or the baseline. Each check's own wall clock prints on the set's last line,
// beside that total.
// All seven checks are cheap because all seven already exist; this file is the wiring. The css split is counted once:
// its pin half reads the origin half's measurement, so wiring it added no second scan of the sheets.
//
//   node tools/landing-gates.mjs            # all seven checks (the css split as its pin and its origin)
//   node tools/landing-gates.mjs --base X   # compare the anchor gate against X instead of origin/main
//   npm run test:changed                    # runs these first (tools/test-changed.mjs)
//   npm run verify:landing-gates            # the same, as a verify:<surface>
//
// Exit 0 when all seven pass, 1 when any refuses, 2 on a usage error. A css-split origin half that cannot resolve
// its base (a shallow clone, an export), or a pin half on a tree that links no sheets (an export of another project,
// a fixture), is reported as SKIPPED with the reason and does not refuse: a gate that cannot see its evidence says so,
// and never reports a pass it did not run. A tree that DOES link sheets and carries no readable pin is a refusal - the
// comparison cannot be made, and the pin is that half's whole evidence. The anchor gate is the other way round: a
// base it cannot read is a refusal, because a comparison it did not make is not a comparison.
import { ALLOW_FILE, evaluate, loadAllowlist, refusalLines, scanWorktree } from "./absolute-paths.mjs";
import { carriedAtBase, scan as scanStalePins } from "./stale-source-pins.mjs";
import { originHalf, pinHalf } from "./verify-css-split.mjs";
import { findingIdentity, repairHint } from "./verify-version-tags.mjs";
import { REPORT_DIR, checkReportVersions, landingField } from "./report-landing-version.mjs";
import { SHAPES, findShapes, maskLine } from "./docs-shape-scan.mjs";
import { changedPaths } from "./test-select.mjs";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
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

// The origin and pin halves of verify:css-split, read against the working tree (row 1280, row 1497). The origin half
// refuses a rule edit whose (selector, was, now) is not in ACCEPTED_EDITS, and the lines name the sheet, the line, both
// values and the receipt to add; a rule that left both the sheets and chart.css refuses with the line it used to sit
// on. The pin half refuses a tree whose sheets no longer match tools/css-split-pin.txt - the claim the origin half
// cannot make, because a rule a later row added passes the origin as "added since". Both are read here because a
// landing that read one of them by name read half the check: the pin was the half that was missing until row 1497.
// Nothing here loosens either gate: a receipt is still a named decision in tools/verify-css-split.mjs, and the pin is
// still what proves nothing moved since it was written.
export function cssOriginGate({ root }) {
  const half = originHalf({ root });
  if (half.skipped) {
    return { ok: true, skipped: half.skipped, summary: `css-split origin: SKIPPED - ${half.skipped}`, lines: [], measured: [] };
  }
  const v = half.verdict;
  const summary =
    `css-split origin: ${v.ok ? "green" : "REFUSED"} - ${half.measured.length} sheets, ${v.accepted.length} accepted ` +
    `edit(s), ${v.removed.length} accepted removal(s), ${v.unexplained.length} unexplained, ${v.gone.length} lost`;
  return { ok: v.ok, skipped: null, summary, lines: half.lines, verdict: v, sheets: half.measured.length, measured: half.measured };
}

// The PIN half (row 1497). It reads the sheets and tools/css-split-pin.txt on disk: no git history, no browser. The
// measurement is shared with the origin half when that half has already made it, so the landing's two readings of the
// sheets are one read of the same files and the added cost is the pin's parse and compare (about 5 ms on this tree;
// shortly under 30 ms when it has to measure the sheets itself).
//
// HALF B - the rule stream the BROWSER applied - is deliberately NOT read here. It boots the real panel under
// Playwright and reads document.styleSheets, which is not a cost a gate that runs on every landing may pay; `npm run
// verify:css-split` is where that half runs, and test/css-split-pin.test.js holds the file parser the pin was written
// with. So what stays unread on the landing path is exactly the parse-divergence claim: whether the browser parsed
// these sheets into the rules this parser read.
export function cssPinGate({ root, sheets = null }) {
  const half = pinHalf({ root, sheets });
  if (half.skipped) {
    return { ok: true, skipped: half.skipped, summary: `css-split pin: SKIPPED - ${half.skipped}`, lines: [] };
  }
  if (half.unreadable) {
    return { ok: false, summary: `css-split pin: REFUSED - ${half.unreadable}`, lines: half.lines };
  }
  const d = half.delta;
  const summary = half.ok
    ? `css-split pin: green - ${half.rules} rules in ${half.measured.length} sheets match tools/css-split-pin.txt`
    : `css-split pin: REFUSED - ${d.lost.length} lost, ${d.added.length} added, ${d.missing.length} sheet(s) gone, ` +
      `${d.extra.length} sheet(s) unpinned${d.orderChanged ? ", load order changed" : ""}` +
      `${half.countsAgree ? "" : ", header counts disagree with the sheets"}`;
  return { ok: half.ok, skipped: null, summary, lines: half.lines, verdict: d, sheets: half.measured.length, rules: half.rules };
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
  // THE FINDINGS THE BASE ALREADY CARRIED (row 1721). `headFails` counts them and the summary says "none of them this
  // change's", and until this line nothing named ONE of them: a number with no subject is the defect the wave keeps
  // finding. Each is handed to the set as an inherited entry, with the repair hint, so the run that passes still says
  // which tag is missing and which branch holds the tag that is off main.
  const headFailures = [...H.findings, ...H.refused, ...H.stalePins];
  const carriedFailures = headFailures.filter((f) => baseAll.has(findingIdentity(f)));
  const inheritedLines = carriedFailures.slice(0, 8).map((f) => ({
    message: f.message || `${f.kind} ${f.version} ${short(f.sha)}`,
    hint: repairHint(f) || null,
  }));
  if (carriedFailures.length > 8) {
    inheritedLines.push({ message: `... and ${carriedFailures.length - 8} more carried by ${baseRef}: node tools/verify-version-tags.mjs --limit 0` });
  }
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
      inherited: carriedFailures.length,
      inheritedLines,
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
    inherited: carriedFailures.length,
    inheritedLines,
    head: H,
    base: B,
  };
}

// ---------- the session-cost gate (row 1506) ----------

const SESSION_COST_TOOL = "tools/verify-session-cost.mjs";
// The page the gate measures: the queue card's session row and its task tally, drawn by the shipped renderer. Its
// absence is the signal that this tree has no such subject (an export of another project, a fixture), and it is the
// file whose page globals the harness has to hand in, so it is also the file whose change this gate is watching.
const SESSION_COST_SUBJECT = "public/board/queue-row.js";

// The tool, run as a child in the tree being landed. `cwd: root` is what makes it measure THIS tree: the tool resolves
// its own repository from its own file URL, so a gate that ran it from this checkout would judge the wrong build. Exit
// codes are the tool's own documented contract (0 every check held, 1 a check failed, 2 the harness could not run), and
// a run that does not finish inside the ceiling is a refusal, never a pass.
function runSessionCost({ root, tool }) {
  const r = spawnSync(process.execPath, [tool], { cwd: root, encoding: "utf8", timeout: 180000, windowsHide: true });
  return { status: r.status, signal: r.signal, error: r.error, stdout: String(r.stdout || ""), stderr: String(r.stderr || "") };
}

// THE SESSION-COST GATE, IN THE LANDING PATH (row 1506). `npm run verify:session-cost` was registered and correct and
// nothing ran it, so the queue card's cost row and tally rotted against main: row 1322 made the shipped card read
// `state.settings.taskPriceLimitUsd`, the harness never handed `state` in, and the gate threw at the first card and ran
// no check for weeks. Row 1502 fixed that and made the crash a named HARNESS-NOT-RUN exit 2 - a guard, which stops the
// next FALSE RED and not the next ROT, because rot needs a runner. This is the runner: `npm run test:changed` reads it
// on every landing, whatever the diff selects, the same way it reads the other four.
//
// THE COST IS WHY IT CAN BE HERE (measured on this host, 2026-12-24): 1.59 / 1.95 / 2.39 s standalone, and 1.72 / 1.77 /
// 2.11 / 2.13 s with four of them running at once - against the 17.1 s the checks below already cost. A browser gate is
// not automatically a landing cost: this one boots no panel, opens no port and reads no queue file, it sets one
// synthetic page built from the shipped files and measures it. css-split's HALF B, the other browser half in this repo,
// boots the real panel and is deliberately NOT here - that is the difference this gate does not have to pay.
//
// EXIT 2 IS TWO DIFFERENT ANSWERS and they are kept apart. A machine with no Playwright is SKIPPED with the tool's own
// sentence (a gate that cannot see its evidence says so, and never reports a pass it did not run). A HARNESS-NOT-RUN is
// REFUSED, because that one is this tree's defect: the shipped card reads a page global the harness does not pass, which
// is exactly the rot above. An exit 2 that names neither is refused as well - a status nobody can explain is not a pass.
export function sessionCostGate({ root, run = runSessionCost } = {}) {
  const tool = path.join(root, SESSION_COST_TOOL);
  if (!existsSync(tool)) {
    const skipped = `this tree carries no ${SESSION_COST_TOOL}`;
    return { ok: true, skipped, summary: `session-cost: SKIPPED - ${skipped}, so it has no queue card to measure`, lines: [] };
  }
  if (!existsSync(path.join(root, SESSION_COST_SUBJECT))) {
    const skipped = `this tree carries no ${SESSION_COST_SUBJECT}`;
    return { ok: true, skipped, summary: `session-cost: SKIPPED - ${skipped}, so there is no shipped card to draw`, lines: [] };
  }
  const r = run({ root, tool });
  const out = `${r.stdout}${r.stderr}`.trim();
  const rows = out.split(/\r?\n/).map((l) => l.trim());
  const line = (re) => rows.find((l) => re.test(l)) || null;
  const total = line(/^\d+\/\d+ checks held/) || line(/\bchecks held\b/);
  const fails = rows.filter((l) => /^FAIL\b/.test(l));
  const reason = line(/^HARNESS-NOT-RUN\b/) || line(/^BROWSER-HALF-NOT-RUN\b/) || line(/\bno Playwright install found\b/);
  const fix = (lines) => [
    ...lines,
    "  fix: the harness hands the page's globals in as arguments, so a name a card in public/board/ adds to what it reads is a name tools/verify-session-cost.mjs must pass too; node tools/verify-session-cost.mjs reads the whole check",
  ];

  if (r.error || r.signal) {
    const why = r.error ? `${r.error.code || r.error.message}` : `killed by ${r.signal}`;
    return { ok: false, summary: `session-cost: REFUSED - the gate did not finish (${why})`, lines: [`  node tools/verify-session-cost.mjs did not answer: ${why}`] };
  }
  if (r.status === 0) {
    // A green run has to carry its count: 0 with no total is a runner that printed nothing, which is not a measurement.
    if (!total) {
      return {
        ok: false,
        summary: "session-cost: REFUSED - the gate exited 0 and printed no check total",
        lines: ['  node tools/verify-session-cost.mjs exited 0 with no "<n>/<n> checks held" line, so nothing was measured'],
      };
    }
    return { ok: true, skipped: null, summary: `session-cost: green - ${total}`, lines: [], checks: total };
  }
  if (r.status === 1) {
    const lines = fails.length ? fails.slice(0, 10).map((f) => `  ${f}`) : [`  ${reason || "the gate exited 1 and named no check"}`];
    if (fails.length > 10) lines.push(`  ... and ${fails.length - 10} more: node tools/verify-session-cost.mjs`);
    return {
      ok: false,
      summary: `session-cost: REFUSED - ${fails.length} check${fails.length === 1 ? "" : "s"} failed${total ? ` (${total})` : ""}`,
      lines: fix([...lines, `  ${total || "no summary line"}`]),
    };
  }
  if (r.status === 2 && /BROWSER-HALF-NOT-RUN|no Playwright install found/.test(out)) {
    const skipped = String(reason || "no Playwright install found on this machine").replace(/^BROWSER-HALF-NOT-RUN\s+/, "");
    return { ok: true, skipped, summary: `session-cost: SKIPPED - ${skipped}`, lines: [] };
  }
  if (r.status === 2 && /HARNESS-NOT-RUN/.test(out)) {
    return { ok: false, summary: "session-cost: REFUSED - the harness is short of a page name the shipped card reads", lines: fix([`  ${reason}`]) };
  }
  return {
    ok: false,
    summary: `session-cost: REFUSED - the gate exited ${r.status === null ? "with no status" : r.status} and named no reason`,
    lines: [
      `  node tools/verify-session-cost.mjs exited ${r.status} without a HARNESS-NOT-RUN or BROWSER-HALF-NOT-RUN line`,
      "  a status nobody can explain is not a pass: run it by hand and read what it printed",
    ],
  };
}

// ---------- the stale-source-pin gate (row 1508) ----------

const STALE_PINS_TOOL = "tools/stale-source-pins.mjs";

// THE STALE-SOURCE-PIN GATE, IN THE LANDING PATH (row 1508). Row 1507 fixed six test pins that greped a file a cut had
// emptied, and its sweep stayed a throwaway in scratch: the class keeps producing members (a cut empties a file, the
// pins that named it stay behind, and the failure surfaces only when a worker happens to run that one test file - one
// of the six was not even red, its slice ran to the end of app.js and its assertions could be satisfied by anything).
// This is the runner row 1506's lesson asks for: a check outside the path that gates landings is a check nobody
// watches, so `npm run test:changed` reads it on every landing whatever the diff selects.
//
// IT REFUSES ONLY WHAT THE CHANGE ADDS. A stale pin main already carries is the cutter's debt, not this landing's: the
// finding is compared with the base - the base's own copy of the test file, read with the same rules against the base's
// own copies of the sources it reads - and a finding the base carried is printed as carried and does not refuse. The
// comparison costs a few `git show`s, and only when there ARE findings, so a clean landing pays nothing for it.
//
// TWO ANSWERS ARE BOTH REFUSALS: a finding (a pin whose literal no file of its set carries) and a NOT-RUN (a test file
// the scan could not tokenize, a binding it could not resolve, a pin whose SUBJECT names no binding). The second is why
// this gate is worth its cost - a pin nobody could read is exactly the silent member - and it is never reported as a
// pass. The subject class is read here because the scan's exit 2 covers it: a pin whose subject names nothing is a pin
// that was never judged, and reading exit 2 as green is the failure this gate exists to stop (row 1523).
//
// THE COST, measured on this host (2026-12-24): 2.3 s for 781 test files, 1,710 source bindings and 1,192 absence pins
// on a clean tree, against the ~19 s the other four checks already cost. That is why it rides here rather than in a
// separate command: it is one static pass over files this machine reads anyway, it runs no test and boots nothing.
const STALE_PINS_SUBJECT = "test";

export function staleSourcePinsGate({ root = ROOT, base = null, scan = scanStalePins, carried = carriedAtBase } = {}) {
  const tool = path.join(root, STALE_PINS_TOOL);
  if (!existsSync(tool)) {
    const skipped = `this tree carries no ${STALE_PINS_TOOL}`;
    return { ok: true, skipped, summary: `stale-pins: SKIPPED - ${skipped}, so it has no pins to read`, lines: [] };
  }
  if (!existsSync(path.join(root, STALE_PINS_SUBJECT))) {
    const skipped = `this tree carries no ${STALE_PINS_SUBJECT}/ directory`;
    return { ok: true, skipped, summary: `stale-pins: SKIPPED - ${skipped}, so it has no pins to read`, lines: [] };
  }
  const result = scan({ root });
  const counts =
    `${result.stats.parsed}/${result.stats.files} test file(s), ${result.stats.bindings} source binding(s), ` +
    `${result.stats.absences} absence pin(s) excluded, ${result.stats.subjectsAllowed || 0} subject(s) allowed`;
  const notRun = [
    ...result.parseErrors.map((e) => `  ${e.test}:${e.line || "?"} could not be parsed: ${e.why}`),
    ...result.unresolved.map((u) => `  ${u.test}:${u.line || "?"} ${u.name}: ${u.why}${u.rhs ? ` (${u.rhs})` : ""}`),
    ...(result.unbound || []).map(
      (u) => `  ${u.test}:${u.line || "?"} the subject ${JSON.stringify(u.subject || u.name)} names no binding, so the pin was never judged`,
    ),
  ];
  if (notRun.length) {
    return {
      ok: false,
      summary: `stale-pins: REFUSED - the scan could not judge ${notRun.length} pin(s) in ${counts}`,
      lines: [
        ...notRun.slice(0, 10),
        ...(notRun.length > 10 ? [`  ... and ${notRun.length - 10} more: node tools/stale-source-pins.mjs`] : []),
        "  a pin this scan cannot read is a test nobody looked at: teach tools/stale-source-pins.mjs the shape (it names",
        "  the expression above), bind the subject to the file it reads, or name the shape in the scan's allowance table",
        "  when it answers to nothing by design. NOT-RUN is never a pass.",
      ],
      seconds: result.seconds,
    };
  }
  if (!result.findings.length) {
    return {
      ok: true,
      skipped: null,
      summary: `stale-pins: green - every pin's literal is in a file its binding reads (${counts}, ${result.seconds.toFixed(2)}s)`,
      lines: [],
      seconds: result.seconds,
      findings: 0,
      carried: 0,
    };
  }
  const baseRef = base || (refExists(root, "origin/main") ? "origin/main" : "main");
  if (!refExists(root, baseRef)) {
    return {
      ok: false,
      summary: `stale-pins: REFUSED - ${result.findings.length} finding(s) could not be compared with ${baseRef}, which cannot be read`,
      lines: [
        ...result.findings.slice(0, 5).map((f) => `  ${f.test}:${f.line} ${f.kind} ${JSON.stringify(f.literal)}`),
        `  read ${baseRef} first (git fetch origin ${baseRef.replace(/^origin\//, "")}); a gate that cannot see the base judges nothing`,
      ],
      seconds: result.seconds,
    };
  }
  const fresh = [];
  const carriedFindings = [];
  for (const finding of result.findings) {
    const at = carried({ root, base: baseRef, finding });
    if (at.carried) carriedFindings.push(finding);
    else fresh.push({ ...finding, baseWhy: at.why });
  }
  const lines = [];
  for (const f of fresh.slice(0, 10)) {
    lines.push(`  ${f.test}:${f.line}  ${f.kind}  ${f.name}`);
    lines.push(`    requires ${JSON.stringify(f.literal)} - no file of ${f.files.join(", ")} carries it`);
    if (f.moved && f.moved.length) lines.push(`    it lives in ${f.moved.join(", ")}: read the file that has it now`);
    if (f.how) lines.push(`    shape: ${f.how}`);
  }
  if (fresh.length > 10) lines.push(`  ... and ${fresh.length - 10} more: node tools/stale-source-pins.mjs`);
  if (fresh.length) {
    lines.push("  a pin that greps a file a cut emptied reads as a pass over nothing: point the binding at the file that");
    lines.push("  carries the code now (or end the region on a marker that stayed, and assert the marker).");
  }
  for (const f of carriedFindings.slice(0, 10)) {
    lines.push(`  ${f.test}:${f.line}  carried from ${baseRef}  ${f.kind}  ${JSON.stringify(f.literal)} - not this change's`);
  }
  if (carriedFindings.length > 10) lines.push(`  ... and ${carriedFindings.length - 10} more carried from ${baseRef}`);
  return {
    ok: fresh.length === 0,
    skipped: null,
    summary:
      `stale-pins: ${fresh.length ? "REFUSED" : "green"} - ${fresh.length} pin(s) this change adds` +
      `${carriedFindings.length ? `, ${carriedFindings.length} carried from ${baseRef}` : ""} (${counts}, ${result.seconds.toFixed(2)}s)`,
    lines,
    seconds: result.seconds,
    findings: fresh.length,
    carried: carriedFindings.length,
  };
}

// ---------- the shapes gate (row 1682) ----------

const SHAPES_TOOL = "tools/docs-shape-scan.mjs";
const SHAPES_SUBJECT = "tools/docs-shape-baseline.json";
// The trees the scan owns: tools/docs-shape-scan.mjs's own default roots, and nothing wider. A page outside them is
// not a shape subject, so this gate never judges text the tool itself does not judge - two readings of one rule that
// disagree teach a worker to trust neither.
const SHAPES_SCOPE = ["docs", "AGENTS.md"];
// A change to the detector or to the standing set judges text this diff does not hold: the rule that moved decides
// which pages are hits, and the pages it newly catches are exactly the ones no path in this diff names. Those two
// paths make the whole scope the selection, and the summary says the scan was run whole.
const SHAPES_WIDENERS = new Set([SHAPES_TOOL, SHAPES_SUBJECT]);

const posixOf = (value) => String(value).replace(/\\/g, "/");

// git, read once per question. null is "this tree could not answer"; "" is a real answer (nothing changed), and the
// two must not be confused - a selection nobody could read is not an empty selection.
function gitText(root, args) {
  try {
    return execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 20000,
      windowsHide: true,
    });
  } catch {
    return null;
  }
}

// THE CHANGE'S OWN SELECTION, read the way tools/test-changed.mjs reads it: what the branch commits since its merge base
// plus what is staged, dirty and untracked, because a turn asks this question BEFORE it commits and an untracked page
// is still a page the landing would carry. The parser is tools/test-select.mjs's, so a rename arrives as the two paths
// it is here exactly as the test selection sees it.
//
// TWO GIT CALLS, NOT FOUR. `A...B` is git's own merge-base diff, so the committed half is one call and needs no
// separate merge-base read; `status --porcelain` already covers the index and the worktree, so the cached diff is the
// same paths a second time. The cost is a number this gate answers to (about 0.3 s on this host, where a git spawn is
// 0.15 s of it), and a redundant read is the kind of cost that gets a gate switched off.
export function shapesSelection({ root, base = null }) {
  const candidates = base ? [base] : ["origin/main", "main"];
  for (const baseRef of candidates) {
    // --no-renames on purpose: a committed rename then reads as the delete and the add it is, so BOTH paths are in the
    // selection and the page whose hits travelled can be found at the path it came from.
    const diff = gitText(root, ["diff", "--name-only", "--no-renames", `${baseRef}...HEAD`]);
    if (diff === null) continue;
    const paths = changedPaths([diff, gitText(root, ["status", "--porcelain"]) ?? ""]).map(posixOf);
    return { baseRef, readable: true, paths };
  }
  return { baseRef: candidates[candidates.length - 1] || "main", readable: false, paths: [] };
}

const inShapesScope = (rel) => {
  const label = posixOf(rel).replace(/^\.\//, "");
  return label === "AGENTS.md" || label.startsWith("docs/");
};

// The scan as it already is, run over the selection as a child in the tree being landed: `--check` is its one-new-hit
// exit and `--json` its masked hit list, so the delta this gate acts on is the tool's own and not a second copy of
// it. `--quiet` keeps its per-file lines out of the capture; every fact read here comes from the JSON.
function runShapeScan({ root, targets, jsonPath }) {
  const tool = path.join(root, SHAPES_TOOL);
  const r = spawnSync(process.execPath, [tool, ...targets, "--check", "--quiet", "--json", jsonPath], {
    cwd: root,
    encoding: "utf8",
    timeout: 180000,
    windowsHide: true,
  });
  const first = (text) => String(text || "").trim().split("\n").filter(Boolean)[0] || "no reason printed";
  if (r.error || r.signal) {
    const why = r.error ? r.error.code || r.error.message : `killed by ${r.signal}`;
    return { error: `the scan did not finish (${why})` };
  }
  try {
    return { json: JSON.parse(readFileSync(jsonPath, "utf8")), status: r.status };
  } catch {
    return { error: `the scan wrote no readable JSON (exit ${r.status}): ${first(r.stderr) || first(r.stdout)}` };
  }
}

// ONE HIT'S IDENTITY, for the comparison with the base. It is shape, length and the masked line the hit sits on -
// never the matched value, which no hit carries and no line of this gate prints. The line is masked by the tool's own
// maskLine, so the identity is stable across the line numbers an edit above a hit moves, and the trailing carriage
// return is dropped because the base's copy comes from a blob (LF) while the working tree is checked out CRLF on this
// host - an identity that kept it would call every inherited hit new on its own line ending.
function hitIdentity(hit, lineText) {
  return `${hit.kind}|${hit.length}|${maskLine(String(lineText || "").replace(/\r$/, ""))}`;
}

function baseHitCounts(text) {
  const counts = new Map();
  if (text == null) return counts;
  const lines = text.split("\n");
  for (const hit of findShapes(text, "")) {
    const key = hitIdentity(hit, lines[hit.line - 1] ?? "");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

// take one occurrence out of a pool, if it holds one. A multiset, not a set: two identical hits on one page are two
// hits, and a change that adds the second one is adding one.
function takeFrom(pool, key) {
  const left = pool ? pool.get(key) ?? 0 : 0;
  if (!left) return false;
  pool.set(key, left - 1);
  return true;
}

// THE SHAPES GATE, IN THE LANDING PATH (row 1682). tools/docs-shape-scan.mjs is the one check that catches a page
// whose structure drifted into a shape a provider's content filter refuses - an address written into a sentence, a
// naked run of eleven or more digits, a credential assigned in a snippet - and no landing ran it: a branch could ADD
// such a hit, land on a green gate, and meet the hit only in a later red on main, in a run that had nothing to do
// with the page. Two gates were found red on base by accident for exactly this reason (rows 1663 and 1669), and the
// third is that this gate is the runner for.
//
// IT FAILS ONLY ON A HIT THIS CHANGE ADDS, which is the whole reason it is safe to sit here: main already carries 59
// of them, every one recorded in tools/docs-shape-baseline.json with the reason it stays, and a gate that refused
// those would be the fourth gate found red on base - the one every worker in a hurry learns to skip. So the delta is
// two readings, and it takes the tool's own for both:
//
//   THE TOOL'S OWN DELTA, unchanged. The scan runs as the child the tool already is, over the change's own selection,
//   as `--check --quiet --json`: a hit the baseline explains is counted as justified and does not fail, and a hit it
//   does not explain is what the tool's exit 1 is about. Nothing here re-derives the three shapes - a second detector
//   drifts, and the copy that drifts quiet is the one that lets a hit through.
//
//   THE BASE, FOR THE HITS THE BASELINE CANNOT EXPLAIN. The baseline is keyed by path, line and shape, so a page
//   whose standing hit MOVED - a paragraph added above it - reads there as a new hit, and a landing that only added a
//   paragraph would be refused for the page's own record. Every hit the tool calls new is therefore compared with the
//   base's own copy of that file (or with the path this change renamed it from) by shape, length and masked line: a
//   moved hit is recognised as the one main already carries, and a genuinely added one is not. The base-only hits are
//   printed under their own heading with the ref, and never refuse.
//
// THE COST IS WHY IT CAN BE HERE: about 0.3 s on this tree (one node child for the scan plus a `git show` per page
// whose hits need the base), measured beside the 20.4 s the other gates already cost. It reads the changed pages
// only - the whole docs tree is 2 s, and that is paid only when the diff touches the detector or the baseline, where
// every page it newly catches is the subject. A red stops the landing before a test file starts.
export function shapesGate({ root = ROOT, base = null, scan = runShapeScan } = {}) {
  if (!existsSync(path.join(root, SHAPES_TOOL))) {
    const skipped = `this tree carries no ${SHAPES_TOOL}`;
    return { ok: true, skipped, summary: `docs-shapes: SKIPPED - ${skipped}, so it has no page shapes to judge`, lines: [] };
  }
  const selection = shapesSelection({ root, base });
  if (!selection.readable) {
    // A tree with no git history (an export, a fixture) has no change to judge, and this gate never reports a pass it
    // did not run: it says so and lets the lifted-without-gates case be somebody's deliberate decision.
    const skipped = `this tree has no readable diff against ${selection.baseRef}, so no page could be held to this change`;
    return { ok: true, skipped, summary: `docs-shapes: SKIPPED - ${skipped}`, lines: [] };
  }
  const widened = selection.paths.some((rel) => SHAPES_WIDENERS.has(rel));
  const targets = widened
    ? [...SHAPES_SCOPE]
    : [...new Set(selection.paths.filter(inShapesScope))].sort();
  const scope = `${SHAPES_SCOPE.join(" and ")}`;
  if (!targets.length) {
    return {
      ok: true,
      skipped: null,
      summary: `docs-shapes: green - no path in this change is under ${scope}, so 0 pages were judged, 0 new hits, 0 inherited`,
      lines: [],
      changed: 0,
      judged: 0,
      fresh: 0,
      inherited: 0,
    };
  }
  const scratch = mkdtempSync(path.join(os.tmpdir(), "wtgui-shapes-"));
  const jsonPath = path.join(scratch, "shapes.json");
  let scanned;
  try {
    scanned = scan({ root, targets, jsonPath });
  } finally {
    // The JSON is read inside scan(); the folder is this gate's own and never outlives it.
    rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
  if (scanned.error) {
    return {
      ok: false,
      summary: `docs-shapes: REFUSED - ${scanned.error}`,
      lines: [`  node ${SHAPES_TOOL} ${targets.length > 3 ? `<${targets.length} changed paths>` : targets.join(" ")} was not answered`, "  a scan that could not run is not a pass: run it by hand and read what it printed"],
    };
  }
  // The read happens inside runShapeScan, so the parsed document has to come back with it. `scanned.json` is that
  // document; a caller that injects its own scan returns the same shape.
  const report = scanned.json;
  const hitsAtHead = (report.files || []).flatMap((entry) => entry.hits.map((hit) => ({ ...hit, file: entry.file })));
  const justified = hitsAtHead.filter((hit) => hit.justified);
  const claimedNew = (report.newHits || []).map((hit) => ({ ...hit, file: posixOf(hit.file) }));
  const baseRef = selection.baseRef;

  // The base's own copies, read only for the pages that need one: the pages carrying a hit the baseline cannot
  // explain, and the paths this change no longer holds (a rename's from-side is the page whose hits travelled).
  const headLines = new Map();
  const linesOf = (label) => {
    if (!headLines.has(label)) {
      try {
        headLines.set(label, readFileSync(path.join(root, label), "utf8").split("\n"));
      } catch {
        headLines.set(label, []);
      }
    }
    return headLines.get(label);
  };
  const gone = [...new Set(selection.paths.filter((rel) => inShapesScope(rel) && !existsSync(path.join(root, rel))))];
  const pools = new Map();
  const poolOf = (label) => {
    if (!pools.has(label)) pools.set(label, baseHitCounts(gitText(root, ["show", `${baseRef}:${label}`])));
    return pools.get(label);
  };
  const inheritedBase = [];
  const fresh = [];
  for (const hit of claimedNew) {
    const key = hitIdentity(hit, linesOf(hit.file)[hit.line - 1] ?? "");
    if (takeFrom(poolOf(hit.file), key)) {
      inheritedBase.push({ ...hit, why: `carried by ${baseRef}` });
      continue;
    }
    // A page this change ADDS, renamed from one it held: the path is new, and the hits it carries are the ones the
    // old path already had. The two sides of a rename are both in the selection, and the old one is gone from disk.
    const movedFrom = gone.find((oldPath) => oldPath !== hit.file && takeFrom(poolOf(oldPath), key));
    if (movedFrom) {
      inheritedBase.push({ ...hit, why: `carried by ${baseRef} at ${movedFrom}, renamed here` });
      continue;
    }
    fresh.push(hit);
  }

  const inherited = justified.length + inheritedBase.length;
  const where = [
    justified.length ? `${justified.length} in ${SHAPES_SUBJECT}` : "",
    inheritedBase.length ? `${inheritedBase.length} carried by ${baseRef}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  const census =
    `${report.judgedFiles} page${report.judgedFiles === 1 ? "" : "s"} judged of ${targets.length} path` +
    `${targets.length === 1 ? "" : "s"} in this change${widened ? ` (the whole ${SHAPES_SCOPE[0]} tree: this change touches the detector or its baseline)` : ""}`;

  const shapeName = (hit) => (SHAPES[hit.kind] ? SHAPES[hit.kind].label : hit.kind);
  const unit = (hit) => (hit.kind === "digits" ? "digits" : "chars");
  const masked = (hit) => {
    const line = linesOf(hit.file)[hit.line - 1] ?? "";
    const shown = maskLine(line).trim();
    if (!shown) return null;
    return shown.length > 240 ? `${shown.slice(0, 240)} ...` : shown;
  };

  // ONE HOME FOR THE INHERITED LINES (row 1721). These are the hits the change did not add - a standing one the base
  // carried, or one a baseline justifies. They used to be pushed into the refusal block, which only prints when the
  // gate REFUSES, so a green run said "1 inherited" in its summary and named nothing. They are handed back as entries
  // now and the set prints them whether the gate passes or refuses, which is what makes a green run readable as
  // "green, with the base's own hits named" rather than as "nothing found".
  const inheritedLines = [];
  for (const hit of inheritedBase.slice(0, 8)) {
    inheritedLines.push({ message: `${hit.file}:${hit.line} col ${hit.column}  ${shapeName(hit)}  ${hit.why}` });
  }
  if (inheritedBase.length > 8) {
    inheritedLines.push({ message: `... and ${inheritedBase.length - 8} more inherited from ${baseRef}: node ${SHAPES_TOOL} --inherited` });
  }
  for (const hit of justified.slice(0, 8)) {
    inheritedLines.push({
      message: `${hit.file}:${hit.line}  ${shapeName(hit)}  justified in ${SHAPES_SUBJECT}${hit.reason ? `: ${hit.reason}` : ""}`,
    });
  }
  if (justified.length > 8) {
    inheritedLines.push({ message: `... and ${justified.length - 8} more justified in ${SHAPES_SUBJECT}: node ${SHAPES_TOOL} --inherited` });
  }

  if (fresh.length) {
    const lines = [];
    for (const hit of fresh.slice(0, 10)) {
      lines.push(`  ${hit.file}:${hit.line}  ${shapeName(hit)}  ${hit.length} ${unit(hit)}  col ${hit.column}`);
      const shown = masked(hit);
      if (shown) lines.push(`    ${shown}`);
    }
    if (fresh.length > 10) lines.push(`  ... and ${fresh.length - 10} more: node ${SHAPES_TOOL} --check --context`);
    lines.push(
      `  a hit is a shape a provider's content filter refuses, so a page carrying a new one can lose a run that has`,
      `  nothing to do with it: write the value so it stops matching (a date instead of a stamp, a link instead of an`,
      `  address, a reference instead of a literal), or record it in ${SHAPES_SUBJECT} with the reason it stays - the`,
      `  baseline is where a hit the base already carries is allowed to live`,
    );
    return {
      ok: false,
      summary:
        `docs-shapes: REFUSED - ${census}, ${fresh.length} hit${fresh.length === 1 ? "" : "s"} this change adds` +
        `${inherited ? `; ${inherited} inherited (${where}) and none of those fails` : ""}`,
      lines,
      inheritedLines,
      changed: targets.length,
      judged: report.judgedFiles,
      fresh: fresh.length,
      inherited,
    };
  }

  return {
    ok: true,
    skipped: null,
    summary: `docs-shapes: green - ${census}, 0 new hits${inherited ? `, ${inherited} inherited (${where})` : ", 0 inherited"}`,
    lines: [],
    inheritedLines,
    changed: targets.length,
    judged: report.judgedFiles,
    fresh: 0,
    inherited,
  };
}

// All of them, with the lines a caller prints. The summaries always print - a green run says what it measured - and a
// refusal adds the block that names the file, the line and the fix. The css split is one check with two halves, and
// both are read here (row 1497): the pin's summary prints beside the origin's, before it, in the order the gate itself
// prints them. The pin takes the origin's own measurement of the sheets, so the two halves judge one read of the
// files rather than two.
//
// WHAT A GREEN RUN SAYS (row 1721). Every gate's line carries its own name and its verdict - PASS, green, SKIPPED with
// its reason, or REFUSED - so "all green" is read off the eight lines and never inferred from silence. Then ONE
// inherited block follows, always: either the sentence that nothing inherited exists, or one line per finding this
// tree carries from another change, naming the gate it came from, the subject, and why it is not this landing's. The
// exit code and the refusal count are exactly what they were: a finding that belongs elsewhere is NAMED, never paid
// for, and a green run with three inherited reds must not read like a run with none.
//
// EVERY CHECK IS TIMED, AND THE WHOLE SET PRINTS ONE TIMING LINE (row 1682). The cost of a gate is the reason a worker
// in a hurry disables it, so the number is on the output rather than in a brief: the last line is the set's total, and
// beside it each check's own wall clock - the shapes gate's share of a landing is the number that had to be measured
// before it could sit here at all. `elapsed` never overwrites a gate's own `seconds`, which is its scan's own number.
export function landingGates({ root = ROOT, base = null } = {}) {
  const timed = (run) => {
    const started = Date.now();
    const result = run();
    result.elapsed = (Date.now() - started) / 1000;
    return result;
  };
  const absolutePaths = timed(() => absolutePathsGate({ root }));
  const cssOrigin = timed(() => cssOriginGate({ root }));
  const cssPin = timed(() => cssPinGate({ root, sheets: cssOrigin.measured && cssOrigin.measured.length ? cssOrigin.measured : null }));
  const versionTags = timed(() => versionTagsGate({ root, base }));
  const sessionCost = timed(() => sessionCostGate({ root }));
  const stalePins = timed(() => staleSourcePinsGate({ root, base }));
  const reportVersions = timed(() => reportVersionsGate({ root, base }));
  const shapes = timed(() => shapesGate({ root, base }));
  const ok = absolutePaths.ok && cssPin.ok && cssOrigin.ok && versionTags.ok && sessionCost.ok && stalePins.ok && reportVersions.ok && shapes.ok;
  const gates = [absolutePaths, cssPin, cssOrigin, versionTags, sessionCost, stalePins, reportVersions, shapes];
  const names = ["absolute-paths", "css-split pin", "css-split origin", "version-tags", "session-cost", "stale-pins", "report-versions", "docs-shapes"];
  // EACH GATE'S NOTES PRINT UNDER ITS OWN SUMMARY (row 1506). The summaries used to be listed first and every note
  // appended after them, so the anchor gate's carried repair instructions landed under the NEXT gate's summary - and
  // with a fourth gate refusing, five tag commands read as that refusal's output. The order a reader sees is now the
  // order the checks run in, and a refusal block is only ever the refusing gate's.
  const lines = [];
  for (const gate of gates) {
    lines.push(gate.summary);
    if (gate.notes) lines.push(...gate.notes);
    if (gate.ok) continue;
    lines.push(...gate.lines);
    lines.push("");
  }
  // THE INHERITED BLOCK, PRINTED ON EVERY RUN (row 1721). It sits after the gate lines and before the timing line, so
  // the order a reader sees is still the order the checks run in, and it is the one place a finding that belongs to
  // another change is named. A gate that passes still hands its inherited entries here - the shapes gate's standing
  // hits and the report gate's stale stamps are exactly the findings a green run used to swallow - and a gate that
  // refuses hands them here too, rather than burying them inside its refusal block where a refusal count reads as if
  // every line were the branch's.
  const inheritedEntries = gates.flatMap((gate, at) => (gate.inheritedLines || []).map((entry) => ({ gate: names[at], ...entry })));
  const inheritedCount = gates.reduce((sum, gate) => sum + (gate.inherited || 0), 0);
  if (!inheritedCount) {
    lines.push(
      `inherited: nothing inherited - ${gates.length} readings on this tree, and none of them reports a finding that was ` +
        `carried by the base or belongs to another change`,
    );
  } else {
    lines.push(
      `inherited: ${inheritedCount} finding${inheritedCount === 1 ? " belongs" : "s belong"} to another change - named here, ` +
        `${inheritedCount === 1 ? "and it is not counted" : "and none of them is counted"} as this landing's refusal:`,
    );
    for (const entry of inheritedEntries) {
      lines.push(`  ${"inherited".padEnd(10)} ${entry.gate.padEnd(15)} ${entry.message}`);
      if (entry.hint) lines.push(`    fix: ${entry.hint}`);
    }
    if (inheritedCount > inheritedEntries.length) {
      lines.push(`  ... and ${inheritedCount - inheritedEntries.length} more inherited: each gate's own tool names them (--inherited)`);
    }
  }
  const total = gates.reduce((sum, gate) => sum + gate.elapsed, 0);
  const seconds = (value) => (value >= 10 ? value.toFixed(1) : value.toFixed(2));
  const timing =
    `landing gates: ${seconds(total)} s for seven checks, eight readings, on this tree - ` +
    gates.map((gate, at) => `${names[at]} ${seconds(gate.elapsed)}`).join(", ") +
    ` (docs-shapes is the changed selection's pages only; the whole docs tree is the reading a detector or baseline change takes)`;
  lines.push(timing);
  return {
    ok,
    absolutePaths,
    cssPin,
    cssOrigin,
    versionTags,
    sessionCost,
    stalePins,
    reportVersions,
    shapes,
    inherited: inheritedEntries,
    inheritedCount,
    // THE CENSUS A READER CHECKS THE GREEN LINE AGAINST (row 1721): how many readings the set holds, how many of them
    // ran and passed, and how many answered SKIPPED with a reason. `ran` is a reading that judged evidence; a SKIPPED
    // one is not a pass and is never counted as one.
    readings: gates.length,
    ran: gates.filter((gate) => gate.ok && !gate.skipped).length,
    skipped: gates.filter((gate) => gate.ok && gate.skipped).length,
    refused: gates.filter((gate) => !gate.ok).length,
    timing,
    seconds: total,
    lines,
  };
}

// THE VERSION A LANDING-TIME REPORT CLAIMS (row 1573). Three pages landed naming a release they did not ship in: one
// said in prose that its landing carries 3.46.0 and landed as 3.47.0, and two carried the number in their file names
// from the same cause. A page cannot know its own landing version - the number is spent on the base at merge time and
// another lane can take it first - so a page declares the release it ships in with one field, and tools/land-pr.mjs
// rewrites that field inside the landing. This is the reading that a landing meets BEFORE any test file is selected:
// a disagreement (or a page added with a number and no declaration) refuses the landing, and the lines name the file,
// what it claims and the release that carries it.
//
// The comparison is inside the tree - a page that a release already carries is judged against that release, and a
// page no release carries yet against the number this tree declares - so the check is as useful on a branch as it is
// on main, which is what makes it a gate rather than a post-mortem. The change's own pages (a page this branch adds,
// with a version bump in the same branch) must declare: that rule needs the base, and a base that cannot be read is
// said in the summary rather than passed over.
export function reportVersionsGate({ root = ROOT, base = null } = {}) {
  if (!existsSync(path.join(root, "tools", "report-landing-version.mjs"))) {
    const skipped = "this tree carries no tools/report-landing-version.mjs";
    return { ok: true, skipped, summary: `report-versions: SKIPPED - ${skipped}, so it has no page claiming a landing version`, lines: [] };
  }
  const read = checkReportVersions({ root, base, limit: 20 });
  if (read.code === 2) {
    return {
      ok: false,
      summary: `report-versions: REFUSED - ${read.error}`,
      lines: [`  nothing was compared: a report's landing version cannot be judged without the tree it lives in`],
    };
  }
  const mismatched = read.findings.filter((f) => f.kind === "mismatch" || f.kind === "unreadable" || f.kind === "ambiguous").length;
  const undeclared = read.findings.filter((f) => f.kind === "undeclared").length;
  // THE PAGES THIS CHANGE DOES NOT TOUCH (row 1721). The check splits its findings - a page this change adds or edits
  // refuses it, a page it does not touch is inherited and NAMED - and this gate read only the summary, so the inherited
  // ones vanished into a count and a green line that never said which page, which release, or that the page was not
  // this branch's. Every inherited finding is handed to the set as an entry now; none of them changes ok or the count.
  const inheritedFindings = read.inherited || [];
  const inheritedLines = inheritedFindings.map((f) => ({ message: f.message }));
  const verdict = read.ok ? "green" : "REFUSED";
  const summary = read.claimed
    ? `report-versions: ${verdict} - ${read.claimed} landing-time report${read.claimed === 1 ? "" : "s"} under ${REPORT_DIR}, ` +
      `${read.claimed - mismatched} naming the release that carries ${read.claimed === 1 ? "it" : "them"}` +
      `${read.inFlight ? ` (${read.inFlight} still in flight)` : ""}` +
      `${undeclared ? `, ${undeclared} page${undeclared === 1 ? "" : "s"} added with a number and no declaration` : ""}` +
      `${inheritedFindings.length ? `, ${inheritedFindings.length} inherited from ${read.base || "the base"} and named below` : ""}` +
      `${read.base ? "" : " - no base ref, so this change's own pages were not judged"}`
    : `report-versions: ${verdict} - ${read.pages} page${read.pages === 1 ? "" : "s"} under ${REPORT_DIR}, none claims a landing version, so nothing was compared`;
  if (read.ok) return { ok: true, summary, lines: [], inherited: inheritedFindings.length, inheritedLines, claimed: read.claimed, pages: read.pages };
  const lines = [];
  for (const f of read.printed) lines.push(`  ${f.kind.padEnd(10)} ${f.message}`);
  if (read.more) lines.push(`  ... and ${read.more} more (node tools/report-landing-version.mjs --limit 0)`);
  lines.push(
    `  fix: declare the release that will carry the page, ${landingField(read.version)}, then run this again`,
    "       (node tools/report-landing-version.mjs --write <version> writes it into every page this change ADDS;",
    "        --repair restores the release that first carried a page, and removes a field no release ever carried)",
  );
  return { ok: false, summary, lines, inherited: inheritedFindings.length, inheritedLines, claimed: read.claimed, findings: read.findings };
}

// ---------- the command line ----------

function main(argv) {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log("usage: node tools/landing-gates.mjs [--base <ref>]   (all seven checks, eight readings, on this working tree)");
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
    console.error("usage: node tools/landing-gates.mjs [--base <ref>]   (all seven checks, eight readings, on this working tree)");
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
    // WHAT THE GREEN LINE COUNTS (row 1721). "all seven checks ran" was a claim a run of eight readings could not back:
    // a tree with no tools SKIPPED every one of them and still read as a full pass. The line now states the census it
    // measured - how many readings ran and passed, how many were SKIPPED with their reason, and whether anything was
    // inherited - so a reader can tell "all green" from "green with three inherited reds" without counting lines.
    const ran = verdict.ran;
    const skipped = verdict.skipped;
    console.log("");
    console.log(
      `landing gates: PASS - ${ran} of ${verdict.readings} readings ran and passed` +
        `${skipped ? `, ${skipped} SKIPPED with the reason on its own line` : ""}, 0 refused, ` +
        `${verdict.inheritedCount ? `${verdict.inheritedCount} inherited and named above` : "nothing inherited"}; ` +
        "the css split as both its pin and its origin, the queue card's cost row drawn at 480 and 1160 px, every landing-time report naming the release that carries it, every test pin's literal found in a file its binding reads, and every page shape this change adds named by its file, line and masked text; a landing that changes a rule, adds a path, moves a version anchor, teaches a card a new page global, empties a file a pin greps or writes a page shape must record it",
    );
    return 0;
  }
  console.log("");
  console.log("landing gates: REFUSED - record the change above in the commit that makes it, then run this again");
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
