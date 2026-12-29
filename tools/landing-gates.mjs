#!/usr/bin/env node
// tools/landing-gates.mjs - the five repo-wide checks a landing meets BEFORE any test file is selected, and their six
// readings: the css split is one check read as two halves.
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
// WHAT IT IS NOT. It is not the full suite and it replaces nothing: it is the fixed cost (measured 20.4 s on this
// tree at 7ce839eb: the whole-tree scan 2 s, the two css-split halves 3 s, and the anchor gate's two refs the rest -
// 7 s a ref, where the same check cost 112 s before its 140 per-tag tree reads became one call) a landing pays before
// it selects a test file, so a gate whose subject is the whole tree is not reachable only by remembering to run it.
// The session-cost gate added about 2 s to that figure on 2026-12-24 (17.1 s -> 19.1 s measured on this host).
// All five checks are cheap because all five already exist; this file is the wiring. The css split is counted once:
// its pin half reads the origin half's measurement, so wiring it added no second scan of the sheets.
//
//   node tools/landing-gates.mjs            # all five checks (the css split as its pin and its origin)
//   node tools/landing-gates.mjs --base X   # compare the anchor gate against X instead of origin/main
//   npm run test:changed                    # runs these first (tools/test-changed.mjs)
//   npm run verify:landing-gates            # the same, as a verify:<surface>
//
// Exit 0 when all five pass, 1 when any refuses, 2 on a usage error. A css-split origin half that cannot resolve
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

// All of them, with the lines a caller prints. The summaries always print - a green run says what it measured - and a
// refusal adds the block that names the file, the line and the fix. The css split is one check with two halves, and
// both are read here (row 1497): the pin's summary prints beside the origin's, before it, in the order the gate itself
// prints them. The pin takes the origin's own measurement of the sheets, so the two halves judge one read of the
// files rather than two.
export function landingGates({ root = ROOT, base = null } = {}) {
  const absolutePaths = absolutePathsGate({ root });
  const cssOrigin = cssOriginGate({ root });
  const cssPin = cssPinGate({ root, sheets: cssOrigin.measured && cssOrigin.measured.length ? cssOrigin.measured : null });
  const versionTags = versionTagsGate({ root, base });
  const sessionCost = sessionCostGate({ root });
  const stalePins = staleSourcePinsGate({ root, base });
  const reportVersions = reportVersionsGate({ root, base });
  const ok = absolutePaths.ok && cssPin.ok && cssOrigin.ok && versionTags.ok && sessionCost.ok && stalePins.ok && reportVersions.ok;
  // EACH GATE'S NOTES PRINT UNDER ITS OWN SUMMARY (row 1506). The summaries used to be listed first and every note
  // appended after them, so the anchor gate's carried repair instructions landed under the NEXT gate's summary - and
  // with a fourth gate refusing, five tag commands read as that refusal's output. The order a reader sees is now the
  // order the checks run in, and a refusal block is only ever the refusing gate's.
  const lines = [];
  for (const gate of [absolutePaths, cssPin, cssOrigin, versionTags, sessionCost, stalePins, reportVersions]) {
    lines.push(gate.summary);
    if (gate.notes) lines.push(...gate.notes);
    if (gate.ok) continue;
    lines.push(...gate.lines);
    lines.push("");
  }
  return { ok, absolutePaths, cssPin, cssOrigin, versionTags, sessionCost, stalePins, reportVersions, lines };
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
  const summary = read.claimed
    ? `report-versions: ${read.claimed} landing-time report${read.claimed === 1 ? "" : "s"} under ${REPORT_DIR}, ` +
      `${read.claimed - mismatched} naming the release that carries ${read.claimed === 1 ? "it" : "them"}` +
      `${read.inFlight ? ` (${read.inFlight} still in flight)` : ""}` +
      `${undeclared ? `, ${undeclared} page${undeclared === 1 ? "" : "s"} added with a number and no declaration` : ""}` +
      `${read.base ? "" : " - no base ref, so this change's own pages were not judged"}`
    : `report-versions: ${read.pages} page${read.pages === 1 ? "" : "s"} under ${REPORT_DIR}, none claims a landing version, so nothing was compared`;
  if (read.ok) return { ok: true, summary, lines: [], claimed: read.claimed, pages: read.pages };
  const lines = [];
  for (const f of read.printed) lines.push(`  ${f.kind.padEnd(10)} ${f.message}`);
  if (read.more) lines.push(`  ... and ${read.more} more (node tools/report-landing-version.mjs --limit 0)`);
  lines.push(
    `  fix: declare the release that will carry the page, ${landingField(read.version)}, then run this again`,
    "       (node tools/report-landing-version.mjs --write <version> writes it into every page this change ADDS;",
    "        --repair restores the release that first carried a page, and removes a field no release ever carried)",
  );
  return { ok: false, summary, lines, claimed: read.claimed, findings: read.findings };
}

// ---------- the command line ----------

function main(argv) {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log("usage: node tools/landing-gates.mjs [--base <ref>]   (all six checks, seven readings, on this working tree)");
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
    console.error("usage: node tools/landing-gates.mjs [--base <ref>]   (all six checks, seven readings, on this working tree)");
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
    console.log("landing gates: PASS - all six checks ran on this tree, the css split as both its pin and its origin, the queue card's cost row drawn at 480 and 1160 px, every landing-time report naming the release that carries it, and every test pin's literal found in a file its binding reads; a landing that changes a rule, adds a path, moves a version anchor, teaches a card a new page global or empties a file a pin greps must record it");
    return 0;
  }
  console.log("");
  console.log("landing gates: REFUSED - record the change above in the commit that makes it, then run this again");
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
