// The three gates a landing meets before it selects a test file (row 1280, row 1474).
//
// WHY THIS FILE EXISTS. Both original checks were right and neither ran where a landing looks. The css-split origin
// half was reachable only from `npm run verify:css-split`, and the absolute-paths gate only from .githooks/pre-push -
// so a receipt-less rule edit sat red on main until a later row happened to run the gate, and two records row 1273
// landed unrecorded refused every push until the row after it allowlisted them. tools/landing-gates.mjs is the
// wiring: `npm run test:changed` runs all three, whatever the diff selects.
//
// WHAT IT PINS:
//   - this repository's own tree passes all three, so the wiring is not a red on the tree that carries it - and the
//     css split passes as BOTH halves, the pin beside the origin (row 1497);
//   - an absolute path with no ALLOW entry is REFUSED, and the refusal names the file, the line and the exact entry to
//     add - on a fixture, so the count in the entry is the fixture's and not this repo's;
//   - a file that grew past its recorded count is refused with its NEW total, which is the count the allowlist means;
//   - a tree that cannot resolve the css-split base says SKIPPED with the reason instead of passing silently, and so
//     does the pin half on a tree that links no sheets;
//   - a pin nobody re-measured REFUSES the landing, naming the assertion, the sheet and the rule that moved - on a
//     fixture whose origin half is SKIPPED, so the pin half is the only thing that can refuse it. That is the defect
//     row 1497 was opened for: the landing gate imported originHalf alone and never read the pin;
//   - re-pinning the fixture turns the same tree green, which is the fix the refusal names;
//   - a landing that adds an untagged release is REFUSED by the anchor gate, with the tag, the commit and the command;
//   - a repair-instruction pin over that release does NOT make it pass - the row that adds a pin to record a defect
//     it cannot fix is the defect this gate was built for;
//   - the same bump, tagged at the commit that declares it, passes;
//   - tools/test-changed.mjs runs landingGates BEFORE it selects a test, and the hook still runs the same tool;
//   - landing-gates.mjs imports BOTH halves of verify:css-split by name, so a later edit cannot delete one of them
//     and leave the file reading half a check;
//   - the session-cost gate is the fourth check (row 1506): the queue card's cost row and tally are drawn from the
//     shipped renderer, and the gate refuses when its own tool reports a failed check - but it SKIPS on a machine with
//     no browser and REFUSES on a HARNESS-NOT-RUN, which is the rot that went unnoticed for weeks because nothing ran
//     it. Its tool is run as a child in the tree being landed, never in this checkout.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ALLOW_FILE } from "../tools/absolute-paths.mjs";
import { absolutePathsGate, cssOriginGate, cssPinGate, landingGates, reportVersionsGate, sessionCostGate, shapesGate, staleSourcePinsGate, versionTagsGate } from "../tools/landing-gates.mjs";
import { measureSheetSet, pinText } from "../tools/verify-css-split.mjs";
import { ROOT, configureRepo, git } from "../tools/panel-testkit.mjs";

// The fixture's path, declared once. The gate under test refuses a drive-letter path, so a fixture has to hold one;
// this literal is the only one in this file, and it is recorded in tools/absolute-paths.allow with its reason. A
// second literal would be refused by the same gate on the commit that adds it, which is the rule this file proves.
const FIXTURE = "C:/Users/roper/AppData/Local/Temp/wag/landing-gates/x.html";
const FIXTURE_TWO = FIXTURE.replace("x.html", "y.log");

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wtgui-landing-gates-"));
  t.after(() => rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const repo = path.join(root, "repo");
  await mkdir(repo, { recursive: true });
  git(root, "init", "-q", "-b", "main", repo);
  configureRepo(repo);
  return repo;
}

async function commit(repo, files) {
  for (const [name, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(repo, name)), { recursive: true });
    await writeFile(path.join(repo, name), body, "utf8");
  }
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "fixture");
}

test("this repository's tree passes all seven gates - the wiring is not a red on the tree that carries it", () => {
  const gates = landingGates({ root: ROOT });
  assert.equal(gates.absolutePaths.ok, true, gates.absolutePaths.lines.join("\n"));
  assert.match(gates.absolutePaths.summary, /^absolute-paths: clean - \d+ tracked files, \d+ paths in \d+ allowlisted files, none new$/, gates.absolutePaths.summary);
  assert.equal(gates.cssPin.ok, true, gates.cssPin.lines.join("\n"));
  assert.match(gates.cssPin.summary, /^css-split pin: green - \d+ rules in \d+ sheets match tools\/css-split-pin\.txt$/, gates.cssPin.summary);
  assert.equal(gates.cssOrigin.ok, true, gates.cssOrigin.lines.join("\n"));
  assert.match(gates.cssOrigin.summary, /^css-split origin: (green - \d+ sheets|SKIPPED - )/, gates.cssOrigin.summary);
  assert.equal(gates.versionTags.ok, true, gates.versionTags.lines.join("\n"));
  assert.match(gates.versionTags.summary, /^version-tags: (PASS - |SKIPPED - )/, gates.versionTags.summary);
  assert.equal(gates.sessionCost.ok, true, gates.sessionCost.lines.join("\n"));
  // A machine with no Playwright is the one legitimate skip: the gate says so, and says why. A green run carries the
  // count it measured, so "green" here is never a line with no number behind it.
  assert.match(gates.sessionCost.summary, /^session-cost: (green - \d+\/\d+ checks held|SKIPPED - )/, gates.sessionCost.summary);
  // THE SHAPES GATE IS IN THE SET (row 1682): this tree's standing 59 hits are baselined, so wiring it cannot be a red
  // on the tree that carries it - and the summary says what it judged either way.
  assert.equal(gates.shapes.ok, true, gates.shapes.lines.join("\n"));
  assert.match(gates.shapes.summary, /^docs-shapes: (green - |SKIPPED - )/, gates.shapes.summary);
  assert.equal(gates.ok, true, gates.lines.join("\n"));
  // The pin's summary prints before the origin's, in the order verify:css-split itself prints its two halves, and the
  // session-cost gate prints last - the order the landing reads them in.
  assert.ok(
    gates.lines.indexOf(gates.cssPin.summary) < gates.lines.indexOf(gates.cssOrigin.summary),
    `the pin is read first, like the gate it comes from\n${gates.lines.join("\n")}`,
  );
  assert.ok(
    gates.lines.indexOf(gates.sessionCost.summary) > gates.lines.indexOf(gates.versionTags.summary),
    `the session-cost gate is printed after the anchor gate\n${gates.lines.join("\n")}`,
  );
  // THE SET'S TIMING LINE IS ITS LAST, AND IT CARRIES THE SHAPES GATE'S OWN SHARE (row 1682): the cost of a gate is the
  // reason a worker disables it, so the number prints beside the total rather than living in a brief.
  assert.equal(gates.lines[gates.lines.length - 1], gates.timing, "the timing line is the last thing the set prints");
  assert.match(gates.timing, /^landing gates: [\d.]+ s for seven checks, eight readings, on this tree - /, gates.timing);
  assert.match(gates.timing, /\bdocs-shapes \d+\.\d\d\b/, `the shapes gate's own seconds are named\n${gates.timing}`);
  assert.equal(typeof gates.shapes.elapsed, "number", "every check is timed");

  // A GREEN RUN SAYS WHAT IT SAW (row 1721). Every reading gets one line carrying its own name and its verdict, and the
  // run always states the inherited census - "nothing inherited" or the findings that belong elsewhere - so a green run
  // is never silence a brief can quote as clean.
  for (const gate of [gates.absolutePaths, gates.cssPin, gates.cssOrigin, gates.versionTags, gates.sessionCost, gates.stalePins, gates.reportVersions, gates.shapes]) {
    assert.ok(gates.lines.includes(gate.summary), `every gate's own line is printed\n${gates.lines.join("\n")}`);
    assert.match(
      gate.summary,
      /^(absolute-paths|css-split pin|css-split origin|version-tags|session-cost|stale-pins|report-versions|docs-shapes): (clean|green|PASS|SKIPPED|REFUSED) - /,
      `a gate's line names the gate AND its verdict\n${gate.summary}`,
    );
  }
  assert.equal(gates.readings, 8, "eight readings are composed");
  assert.equal(gates.ran + gates.skipped + gates.refused, gates.readings, "every reading is green, skipped or refused, and none is uncounted");
  const inheritedLine = gates.lines.find((line) => line.startsWith("inherited: "));
  assert.ok(inheritedLine, `the run says whether anything is inherited\n${gates.lines.join("\n")}`);
  assert.match(inheritedLine, /^inherited: (nothing inherited - |\d+ findings? belongs? to another change - named here)/, inheritedLine);
  assert.equal(
    gates.inheritedCount === 0,
    /^inherited: nothing inherited/.test(inheritedLine),
    "the sentence and the count agree: a count with no line, or a line with no count, is the defect itself",
  );
});

test("an absolute path with no ALLOW entry is refused, naming the file, the line and the exact entry to add", async (t) => {
  const repo = await fixture(t);
  await commit(repo, {
    "docs/landing.md": ["# a landing note", "", `the report is at ${FIXTURE}`, ""].join("\n"),
    "README.md": "fixture\n",
  });

  const refused = absolutePathsGate({ root: repo });
  assert.equal(refused.ok, false, "an unrecorded path must refuse the gate");
  const text = refused.lines.join("\n");
  assert.match(text, /absolute-paths: refused/, text);
  assert.match(text, /docs\/landing\.md:3\b/, `the refusal names the file and the line\n${text}`);
  // The exact entry, at the fixture's own count, with the reason slot the reader fills: that is the fix the row asks
  // the message to name.
  assert.match(text, /add to tools\/absolute-paths\.allow:/, `the refusal says where the record goes\n${text}`);
  assert.match(text, /^ {4}docs\/landing\.md \| 1 \| <say why this path is there.*>$/m, `the refusal names the entry to add\n${text}`);

  // Recording it - the count and a reason, in the allowlist the commit carries - turns the same tree green.
  await mkdir(path.dirname(path.join(repo, ALLOW_FILE)), { recursive: true });
  await writeFile(path.join(repo, ALLOW_FILE), "docs/landing.md | 1 | the fixture's landing note records where its report sat\n", "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "chore: record the fixture path");
  const allowed = absolutePathsGate({ root: repo });
  assert.equal(allowed.ok, true, allowed.lines.join("\n"));
  assert.match(allowed.summary, /absolute-paths: clean/);
});

test("a file over its recorded count is refused with its NEW total, which is the count the allowlist means", async (t) => {
  const repo = await fixture(t);
  await commit(repo, {
    "docs/landing.md": `the report is at ${FIXTURE}\n`,
    [ALLOW_FILE]: "docs/landing.md | 1 | the fixture's landing note records where its report sat\n",
  });
  // One more path in a file recorded with one: a frozen record cannot quietly grow a newer one.
  await writeFile(
    path.join(repo, "docs/landing.md"),
    `the report is at ${FIXTURE}\nand the log at ${FIXTURE_TWO}\n`,
    "utf8",
  );
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "docs: one more record in the allowed file");

  const refused = absolutePathsGate({ root: repo });
  assert.equal(refused.ok, false, "a grown file must refuse the gate");
  const text = refused.lines.join("\n");
  assert.match(text, /docs\/landing\.md:2\b/, `the refusal names the new line\n${text}`);
  assert.match(text, /2 paths, 1 recorded/, `the refusal names the count it recorded\n${text}`);
  assert.match(text, /raise its count in tools\/absolute-paths\.allow:/, text);
  assert.match(text, /^ {4}docs\/landing\.md \| 2 \| /m, `the entry carries the file's NEW total\n${text}`);
});

test("a tree with no css-split base says SKIPPED, with the reason, rather than passing silently", async (t) => {
  const repo = await fixture(t);
  await commit(repo, { "README.md": "no sheets, no history\n" });
  const gate = cssOriginGate({ root: repo });
  assert.equal(gate.ok, true, "a gate that cannot see its base does not refuse the landing");
  assert.ok(gate.skipped, "and it must say why, rather than report a pass it did not run");
  assert.match(gate.summary, /^css-split origin: SKIPPED - /, gate.summary);
  assert.match(gate.skipped, /public\/style\.css/, `the reason names the file it could not find\n${gate.skipped}`);

  // The pin half has its own evidence to miss - the page that links the sheets - and says so the same way, so a
  // fixture or an export of another project is not refused for a pin it never had.
  const pin = cssPinGate({ root: repo });
  assert.equal(pin.ok, true, "a tree that links no sheets does not refuse the landing");
  assert.ok(pin.skipped, "and it must say why");
  assert.match(pin.summary, /^css-split pin: SKIPPED - /, pin.summary);
  assert.match(pin.skipped, /public\/index\.html/, `the reason names the page it could not find\n${pin.skipped}`);
});

// ---------- the pin half: a landing must read the pin, not only the origin ----------

// A sheet set small enough to read, with the pin written the way the row that changes a sheet writes it: measured,
// never typed. The origin half has no history here, so this fixture is exactly the shape where reading it alone
// passes a tree whose pin nobody re-measured.
async function sheetRepo(t) {
  const repo = await fixture(t);
  const files = {
    "public/index.html": [
      "<!doctype html>",
      "<html><head>",
      '<link rel="stylesheet" href="/base.css" />',
      '<link rel="stylesheet" href="/chrome.css" />',
      "</head><body></body></html>",
      "",
    ].join("\n"),
    "public/base.css": ".card { color: #111; }\n.card-title { font-weight: 600; }\n",
    "public/chrome.css": ".bar { height: 32px; }\n",
    "README.md": "sheet fixture\n",
  };
  for (const [name, body] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(repo, name)), { recursive: true });
    await writeFile(path.join(repo, name), body, "utf8");
  }
  await writePin(repo);
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "fixture: two sheets and the pin that measures them");
  return repo;
}

async function writePin(repo) {
  await mkdir(path.join(repo, "tools"), { recursive: true });
  await writeFile(path.join(repo, "tools", "css-split-pin.txt"), pinText(measureSheetSet(repo)), "utf8");
}

test("a stale pin refuses the landing, naming the assertion - and the origin half cannot see it", async (t) => {
  const repo = await sheetRepo(t);
  const green = landingGates({ root: repo });
  assert.equal(green.cssPin.ok, true, green.cssPin.lines.join("\n"));
  assert.match(green.cssPin.summary, /^css-split pin: green - 3 rules in 2 sheets match tools\/css-split-pin\.txt$/, green.cssPin.summary);
  // The reason the pin half has to be wired at all: on this tree the origin half is SKIPPED, so a landing that read
  // only the origin half would pass a pin nobody has re-measured.
  assert.ok(green.cssOrigin.skipped, "the fixture carries no pre-split history, so the origin half cannot judge it");
  assert.match(green.cssOrigin.summary, /^css-split origin: SKIPPED - /);

  // One rule moved - a declaration edited - and the pin left where it was: the state a row that changed a sheet and
  // forgot the re-pin lands with.
  const sheet = path.join(repo, "public", "chrome.css");
  const was = await readFile(sheet, "utf8");
  await writeFile(sheet, was.replace("height: 32px", "height: 48px"), "utf8");
  assert.notEqual(await readFile(sheet, "utf8"), was, "the fixture sheet really changed");

  const stale = landingGates({ root: repo });
  assert.equal(stale.ok, false, "a stale pin must refuse the landing");
  assert.equal(stale.cssPin.ok, false, stale.cssPin.lines.join("\n"));
  assert.match(
    stale.cssPin.summary,
    /^css-split pin: REFUSED - 1 lost, 1 added, 0 sheet\(s\) gone, 0 sheet\(s\) unpinned$/,
    stale.cssPin.summary,
  );
  const text = stale.cssPin.lines.join("\n");
  assert.match(text, /pin: every sheet the page links holds exactly the rules the pin measured, once each and unedited/, `the refusal names the assertion\n${text}`);
  assert.match(text, /lost {3}chrome\.css {2}\|\.bar\|height:32px;/, `the lost rule is named with its sheet\n${text}`);
  assert.match(text, /added {2}chrome\.css {2}\|\.bar\|height:48px;/, `the added rule is named with its sheet\n${text}`);
  assert.match(text, /fix: node tools\/verify-css-split\.mjs --pin/, `the refusal carries the fix\n${text}`);

  // The command line says the same thing: exit 1, the pin named, the landing refused.
  const cli = spawnSync(process.execPath, [path.join(ROOT, "tools", "landing-gates.mjs")], { cwd: repo, encoding: "utf8", windowsHide: true });
  assert.equal(cli.status, 1, `${cli.stdout}${cli.stderr}`);
  assert.match(`${cli.stdout}${cli.stderr}`, /css-split pin: REFUSED - 1 lost, 1 added/, "the CLI names the pin half");
  assert.match(`${cli.stdout}${cli.stderr}`, /landing gates: REFUSED/);

  // And the fix the refusal names is the fix that works: re-measure the pin, and the same tree passes.
  await writePin(repo);
  const repaired = landingGates({ root: repo });
  assert.equal(repaired.cssPin.ok, true, repaired.cssPin.lines.join("\n"));
  assert.match(repaired.cssPin.summary, /^css-split pin: green - 3 rules in 2 sheets match tools\/css-split-pin\.txt$/);
});

test("a tree that links sheets but carries no pin is refused, not skipped", async (t) => {
  // The other side of the same doctrine: the origin half may SKIP a base it cannot read, but the pin's evidence is a
  // file this tree is supposed to carry. A tree with sheets and no pin has no comparison to make, and a silent pass
  // there is the defect the wiring exists to stop.
  const repo = await sheetRepo(t);
  await rm(path.join(repo, "tools", "css-split-pin.txt"), { force: true });
  const gate = cssPinGate({ root: repo });
  assert.equal(gate.ok, false, "a missing pin must refuse the landing");
  assert.match(gate.summary, /^css-split pin: REFUSED - tools\/css-split-pin\.txt does not exist/, gate.summary);
  assert.match(gate.lines.join("\n"), /fix: node tools\/verify-css-split\.mjs --pin/, gate.lines.join("\n"));
});

test("landing-gates.mjs imports both halves of verify:css-split by name, and composes the session-cost and stale-pin gates", async () => {
  // Being read is the part a later edit deletes silently: the defect row 1497 found was one import line short, and
  // nothing in the suite noticed because the pin's own test read the module directly.
  const source = await readFile(path.join(ROOT, "tools", "landing-gates.mjs"), "utf8");
  assert.match(
    source,
    /import \{ originHalf, pinHalf \} from "\.\/verify-css-split\.mjs"/,
    "the landing gate takes both halves of the css split, by name",
  );
  assert.match(source, /export function cssPinGate\(\{ root, sheets = null \}\)/, "and composes the pin half into a gate of its own");
  const compose = source.indexOf("const cssPin = timed(() => cssPinGate({ root");
  const list = source.indexOf("const gates = [absolutePaths, cssPin, cssOrigin, versionTags, sessionCost, stalePins, reportVersions, shapes]");
  assert.ok(compose > 0 && list > compose, "the pin gate is computed and printed by landingGates()");
  assert.match(
    source,
    /const ok = absolutePaths\.ok && cssPin\.ok && cssOrigin\.ok && versionTags\.ok && sessionCost\.ok && stalePins\.ok && reportVersions\.ok && shapes\.ok/,
    "and it refuses the landing",
  );

  // THE FOURTH CHECK (row 1506). The session-cost gate is a tool this module runs by name, so the wiring a later edit
  // could delete is the path, the exported gate and its place in the composed verdict - the same three places the pin
  // is held in above. It is named as a constant so the refusal and the run cannot disagree about which file.
  assert.match(source, /const SESSION_COST_TOOL = "tools\/verify-session-cost\.mjs"/, "the session-cost tool is named once");
  assert.match(source, /export function sessionCostGate\(\{ root, run = runSessionCost \} = \{\}\)/, "and composed into a gate of its own");
  assert.match(source, /spawnSync\(process\.execPath, \[tool\], \{ cwd: root/, "which runs the tool in the tree being landed, not this checkout");
  assert.match(source, /const sessionCost = timed\(\(\) => sessionCostGate\(\{ root \}\)\)/, "landingGates() computes it");
  assert.match(
    source,
    /for \(const gate of gates\)/,
    "and prints every gate's summary, notes and refusal in the order the checks run",
  );

  // THE FIFTH CHECK (row 1508). The stale-source-pin scan is a module this file imports, so the wiring a later edit
  // could delete is the same three places the pin and the session-cost gate are held in: the module it takes the scan
  // from, the exported gate, and its place in the composed verdict and the printed order. It also has to judge the
  // TREE being landed (`scan({ root })`) rather than this checkout, which is what a captured root would get wrong.
  assert.match(source, /import \{ carriedAtBase, scan as scanStalePins \} from "\.\/stale-source-pins\.mjs"/, "the scan is imported by name");
  assert.match(source, /const STALE_PINS_TOOL = "tools\/stale-source-pins\.mjs"/, "the tool is named once");
  assert.match(source, /export function staleSourcePinsGate\(\{ root = ROOT, base = null/, "and composed into a gate of its own");
  assert.match(source, /const result = scan\(\{ root \}\)/, "which reads the tree being landed, not this checkout");
  assert.match(source, /const stalePins = timed\(\(\) => staleSourcePinsGate\(\{ root, base \}\)\)/, "landingGates() computes it");
  assert.match(source, /carried\(\{ root, base: baseRef, finding \}\)/, "and compares a finding with the base, so only what the change ADDS refuses");

  // THE SHAPES CHECK (row 1682). It is the tool this repo already has, read over the change's own pages, so the wiring
  // a later edit could delete is the same three places plus the one that makes it safe: the tool named once, the gate
  // exported, its place in the printed order and the verdict - and the CHANGED SELECTION, because a gate that ran the
  // whole docs tree on every landing is the 2 s one a hurried worker turns off.
  assert.match(source, /const SHAPES_TOOL = "tools\/docs-shape-scan\.mjs"/, "the shapes tool is named once");
  assert.match(source, /export function shapesGate\(\{ root = ROOT, base = null, scan = runShapeScan \} = \{\}\)/, "and composed into a gate of its own");
  assert.match(source, /const shapes = timed\(\(\) => shapesGate\(\{ root, base \}\)\)/, "landingGates() computes it");
  assert.match(source, /const targets = widened[\s\S]{0,120}selection\.paths\.filter\(inShapesScope\)/, "it reads the change's own selection, not the whole docs tree");
  assert.match(source, /\[tool, \.\.\.targets, "--check", "--quiet", "--json", jsonPath\]/, "the delta is the tool's own --check, not a second detector");
  assert.match(source, /takeFrom\(poolOf\(hit\.file\), key\)/, "and a hit the base already carried is taken out of the delta before it can refuse");
  assert.match(source, /lines\.push\(timing\)/, "the set's timing line is printed with the gates");

  // THE INHERITED BLOCK IS THE SET'S OWN LINE, ON EVERY RUN (row 1721). It is composed from the entries each gate
  // hands back and printed before the timing line, so a later edit cannot delete the one line that says whether a
  // green run inherited anything - and the report gate's split findings are what it reads.
  assert.match(source, /const inheritedEntries = gates\.flatMap\(\(gate, at\) => \(gate\.inheritedLines \|\| \[\]\)/, "the set takes every gate's inherited entries");
  assert.match(source, /const inheritedCount = gates\.reduce\(\(sum, gate\) => sum \+ \(gate\.inherited \|\| 0\), 0\)/, "and counts them across the set");
  assert.match(source, /inherited: nothing inherited - \$\{gates\.length\} readings on this tree/, "a run with nothing inherited says so in as many words");
  assert.match(source, /const inheritedFindings = read\.inherited \|\| \[\]/, "the report gate reads the split the check already makes");
  assert.match(source, /inherited: inheritedFindings\.length, inheritedLines/, "and hands the inherited ones back instead of dropping them on a pass");
});

test("the stale-pin gate refuses a pin whose subject names no binding, and never reads it as green", () => {
  // The scan's exit 2 covers three classes, and the subject class is the one row 1523 opened: a pin whose subject
  // answers to no binding was dropped with no finding and no NOT-RUN, so the gate printed green over a pin nobody
  // judged. The gate reads the scan's answer, so the answer is what this fakes - and it must refuse it.
  const fake = (unbound) => ({
    root: ROOT,
    files: ["test/x.test.js"],
    stats: { files: 1, parsed: 1, bindings: 0, absences: 1, skippedRegex: 0, runtime: 0, literals: 1, subjectsAllowed: 0 },
    findings: [],
    parseErrors: [],
    unresolved: [],
    runtime: [],
    unbound,
    allowances: [],
    allowanceCounts: [],
    helperNotes: [],
    seconds: 0.05,
  });
  const refused = staleSourcePinsGate({ root: ROOT, scan: () => fake([{ test: "test/x.test.js", line: 9, name: "nothingHere", subject: "nothingHere" }]) });
  assert.equal(refused.ok, false, "a subject nobody could bind is not a pass");
  assert.match(refused.summary, /stale-pins: REFUSED - the scan could not judge 1 pin/);
  assert.match(refused.lines.join("\n"), /test\/x\.test\.js:9 the subject "nothingHere" names no binding/);
  const green = staleSourcePinsGate({ root: ROOT, scan: () => fake([]) });
  assert.equal(green.ok, true, green.summary);
  assert.match(green.summary, /0 subject\(s\) allowed/, "and a green run says how many subjects it allowed");
});

test("test:changed runs both gates before it selects a test file, and the pre-push hook runs the same tool", async () => {
  const source = await readFile(path.join(ROOT, "tools", "test-changed.mjs"), "utf8");
  assert.match(source, /import \{ landingGates \} from "\.\/landing-gates\.mjs"/, "test:changed takes the one landing-gates module");
  const call = source.indexOf("landingGates({ root, base })");
  const select = source.indexOf("selectTests({");
  assert.ok(call > 0, "test:changed calls the gates");
  assert.ok(select > 0, "test:changed selects a set");
  assert.ok(call < select, "the gates run BEFORE a test file is selected: a receipt-less edit is not the selection's business");
  assert.match(source, /process\.exit\(1\)/, "a refused gate stops the run");

  const hook = await readFile(path.join(ROOT, ".githooks", "pre-push"), "utf8");
  assert.match(hook, /tools\/absolute-paths\.mjs" --rev "\$sha"/, "the hook judges the commit being pushed with the same tool");
  const pkg = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));
  assert.match(pkg.scripts["verify:landing-gates"] || "", /node tools\/landing-gates\.mjs/, "the gates have a verify:<surface> of their own");
  assert.match(pkg.scripts["test:changed"] || "", /tools\/test-changed\.mjs/, "and test:changed is still the landing's command");
});

test("the command line answers both ways, so a reader can run the gate on its own", async (t) => {
  const repo = await fixture(t);
  await commit(repo, { "README.md": "clean\n" });
  const clean = spawnSync(process.execPath, [path.join(ROOT, "tools", "landing-gates.mjs")], { cwd: repo, encoding: "utf8", windowsHide: true });
  assert.equal(clean.status, 0, `${clean.stdout}${clean.stderr}`);
  assert.match(clean.stdout, /landing gates: PASS/, clean.stdout);
  // THE GREEN RUN IS READABLE (row 1721): it names the readings that ran and the readings that skipped, and it says in
  // one sentence that nothing was inherited. A tree with no tools is a run of skips, and the line now says so instead
  // of claiming every check ran.
  assert.match(clean.stdout, /^inherited: nothing inherited - 8 readings on this tree/m, clean.stdout);
  assert.match(clean.stdout, /landing gates: PASS - 1 of 8 readings ran and passed, 7 SKIPPED with the reason on its own line, 0 refused, nothing inherited;/, clean.stdout);

  await writeFile(path.join(repo, "docs.md"), `the shots are in ${FIXTURE}\n`, "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "docs: a path nobody can open");
  const refused = spawnSync(process.execPath, [path.join(ROOT, "tools", "landing-gates.mjs")], { cwd: repo, encoding: "utf8", windowsHide: true });
  assert.equal(refused.status, 1, `${refused.stdout}${refused.stderr}`);
  assert.match(`${refused.stdout}${refused.stderr}`, /landing gates: REFUSED/, "the refusal is named on the command line too");
  assert.match(`${refused.stdout}${refused.stderr}`, /docs\.md:1\b/, "and it names the file and line");
  // THE REFUSED RUN STILL SAYS WHAT IT INHERITED (row 1721): the block is not skipped because a gate refused, and the
  // refusal's own wording and exit code are the ones it always printed.
  assert.match(refused.stdout, /^inherited: nothing inherited - 8 readings on this tree/m, refused.stdout);
  assert.match(refused.stdout, /^landing gates: REFUSED - record the change above in the commit that makes it, then run this again$/m, refused.stdout);
});

// ---------- the anchor gate: a pin may never pass a landing by recording a defect ----------

const PKG = (version) => `{\n  "name": "fixture",\n  "version": "${version}"\n}\n`;

// A repository that carries the anchor tool itself, main anchored at 0.1.0, and a work branch that bumped to 0.2.0
// with nothing tagging it and THEN moved the number on to 0.3.0. The tip number is the release the branch is landing -
// written before the merge and tagged after it, which this gate now reads as PENDING and names - so the defect this
// fixture has to build is the number the branch bumped PAST: 0.2.0 exists in this history, nothing anchors it, and no
// landing will ever write its tag. The tool is copied from this repo so the gate runs the real check, not a stand-in:
// a fixture that re-implemented it would prove nothing about it.
async function anchorRepo(t) {
  const repo = await fixture(t);
  await commit(repo, {
    "tools/verify-version-tags.mjs": await readFile(path.join(ROOT, "tools", "verify-version-tags.mjs"), "utf8"),
    "tools/release-history.mjs": await readFile(path.join(ROOT, "tools", "release-history.mjs"), "utf8"),
    "package.json": PKG("0.1.0"),
    "README.md": "anchor fixture\n",
  });
  git(repo, "tag", "-a", "v0.1.0", "-m", "v0.1.0");
  git(repo, "checkout", "-q", "-b", "work");
  await writeFile(path.join(repo, "package.json"), PKG("0.2.0"), "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "chore: 0.2.0 - a number this branch bumped past");
  const bump = git(repo, "rev-parse", "HEAD");
  await writeFile(path.join(repo, "package.json"), PKG("0.3.0"), "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "chore: 0.3.0 - the version this landing carries");
  return { repo, bump };
}

test("a landing that adds an untagged release is refused, naming the tag, the commit and the command", async (t) => {
  const { repo, bump } = await anchorRepo(t);
  const gate = versionTagsGate({ root: repo, base: "main" });
  assert.equal(gate.ok, false, gate.lines.join("\n"));
  assert.match(gate.summary, /^version-tags: REFUSED - 1 failure this change adds or leaves/, gate.summary);
  const text = gate.lines.join("\n");
  assert.match(text, /this change adds a finding main never carried, and nobody has named it/, text);
  assert.match(text, new RegExp(`v0\\.2\\.0 is not tagged - first declared at ${bump.slice(0, 10)}`), text);
  assert.match(text, new RegExp(`fix: git tag -a v0\\.2\\.0 ${bump.slice(0, 10)} -m "v0\\.2\\.0"`), text);
});

test("a repair-instruction pin cannot make a new finding pass a landing", async (t) => {
  const { repo, bump } = await anchorRepo(t);
  await writeFile(
    path.join(repo, "tools", "version-tags-pins.json"),
    JSON.stringify({
      version: 2,
      pins: [
        {
          kind: "missing",
          version: "0.2.0",
          sha: bump,
          class: "repair",
          reason: "the fixture's 0.2.0 shipped with no tag at all, so this build is red until the command runs",
          repair: `git tag -a v0.2.0 ${bump} -m "v0.2.0" && git push origin v0.2.0`,
        },
      ],
    }),
    "utf8",
  );
  const gate = versionTagsGate({ root: repo, base: "main" });
  assert.equal(gate.ok, false, gate.lines.join("\n"));
  const text = gate.lines.join("\n");
  assert.match(text, /a class repair pin covers a finding main never carried - a pin may not introduce a defect and pass/, text);
  assert.match(text, /v0\.2\.0 is not tagged - first declared at/, "and the entry is printed as the refusal it is, not as a decision");
});

test("the same bump, tagged at the commit that declares it, passes the anchor gate", async (t) => {
  const { repo, bump } = await anchorRepo(t);
  git(repo, "tag", "-a", "v0.2.0", bump, "-m", "v0.2.0");
  const gate = versionTagsGate({ root: repo, base: "main" });
  assert.equal(gate.ok, true, gate.lines.join("\n"));
  assert.match(gate.summary, /^version-tags: PASS - /, gate.summary);
  assert.deepEqual(gate.head.findings, [], "the anchor is at the commit that declares the number");
});

test("a pin this change adds that names no finding is refused", async (t) => {
  const { repo, bump } = await anchorRepo(t);
  git(repo, "tag", "-a", "v0.2.0", bump, "-m", "v0.2.0");
  await writeFile(
    path.join(repo, "tools", "version-tags-pins.json"),
    JSON.stringify({
      version: 2,
      pins: [
        {
          kind: "off-main",
          version: "9.9.9",
          sha: bump,
          class: "allowed",
          reason: "a pin for a tag this fixture never had, so the gate must refuse the entry it cannot match",
        },
      ],
    }),
    "utf8",
  );
  const gate = versionTagsGate({ root: repo, base: "main" });
  assert.equal(gate.ok, false, gate.lines.join("\n"));
  assert.match(gate.lines.join("\n"), /a pin this change adds names no finding at HEAD - a pin must describe something the gate reports/);
});

test("a tree with no version-anchor tool says SKIPPED, with the reason, rather than passing silently", async (t) => {
  const repo = await fixture(t);
  await commit(repo, { "README.md": "no tool here\n" });
  const gate = versionTagsGate({ root: repo });
  assert.equal(gate.ok, true, "a gate that cannot see its evidence does not refuse a landing it knows nothing about");
  assert.ok(gate.skipped, "and it must say why, rather than report a pass it did not run");
  assert.match(gate.summary, /^version-tags: SKIPPED - this tree carries no tools\/verify-version-tags\.mjs/);
});

// ---------- the session-cost gate: the runner that stops the next rot (row 1506) ----------

// The tool's four answers, injected. The point of this seam is that the VERDICT is exercised without a browser: the
// real tool is a 555-line harness that boots Chromium, and a test that can only ever see its green proves nothing
// about whether a red would refuse a landing. Each shape below is a real one the tool prints.
const toolSays = (status, stdout) => () => ({ status, signal: null, error: null, stdout, stderr: "" });

test("the session-cost gate turns its own tool's four answers into a pass, a refusal, or a named skip", () => {
  const green = sessionCostGate({ root: ROOT, run: toolSays(0, "PASS  a check\n\n53/53 checks held - records: the three built in\n") });
  assert.equal(green.ok, true, green.lines.join("\n"));
  assert.match(green.summary, /^session-cost: green - 53\/53 checks held/, "a green run carries the count it measured");

  // Exit 1: a check failed. The refusal quotes the FAIL line and carries the fix, because a refusal that names no
  // edit is a refusal the next run reproduces identically.
  const red = sessionCostGate({
    root: ROOT,
    run: toolSays(1, "PASS  a check\nFAIL  the tally's own figure is the sum of the records  0.24 vs 0.25\n\n52/53 checks held, 1 FAILED\n"),
  });
  assert.equal(red.ok, false, "a failed check must refuse the landing");
  assert.match(red.summary, /^session-cost: REFUSED - 1 check failed/, red.summary);
  assert.match(red.lines.join("\n"), /FAIL {2}the tally's own figure is the sum of the records/, "the failing check is quoted");
  assert.match(red.lines.join("\n"), /fix: the harness hands the page's globals in as arguments/, "and the refusal carries the fix");

  // Exit 2a: no browser on this machine. That is the one legitimate skip - and it says so, so a reader is never told
  // a check ran that did not.
  const noBrowser = sessionCostGate({
    root: ROOT,
    run: toolSays(2, "BROWSER-HALF-NOT-RUN  the session row's cost and the task's tally - no Playwright install found (set PANEL_PLAYWRIGHT_ROOT)\n"),
  });
  assert.equal(noBrowser.ok, true, "a machine with no Playwright does not refuse the landing");
  assert.ok(noBrowser.skipped, "and it must say why");
  assert.match(noBrowser.summary, /^session-cost: SKIPPED - /, noBrowser.summary);
  assert.match(noBrowser.skipped, /no Playwright install found/, "the reason is the tool's own sentence");

  // Exit 2b: HARNESS-NOT-RUN. THIS is the rot row 1506 exists for - the shipped card reads a page global the harness
  // does not hand in - and it must REFUSE, not skip: treating it as a skip is the whole defect, because then the tree
  // that broke the card lands and the harness stays broken.
  const harness = sessionCostGate({ root: ROOT, run: toolSays(2, "HARNESS-NOT-RUN  the session-cost cards could not be drawn - state is not defined\n") });
  assert.equal(harness.ok, false, "a HARNESS-NOT-RUN is this tree's defect and must refuse the landing");
  assert.match(harness.summary, /^session-cost: REFUSED - the harness is short of a page name/, harness.summary);
  assert.match(harness.lines.join("\n"), /state is not defined/, "the refusal quotes the name the card wanted");

  // Exit 2c and an exit 0 with no total: fail closed. A status nobody can explain, and a runner that printed nothing,
  // are both refusals - never a pass.
  const mystery = sessionCostGate({ root: ROOT, run: toolSays(2, "something went wrong\n") });
  assert.equal(mystery.ok, false, "an exit 2 that names neither marker is not a pass");
  assert.match(mystery.summary, /exited 2 and named no reason/);
  const silent = sessionCostGate({ root: ROOT, run: toolSays(0, "PASS  a check\n") });
  assert.equal(silent.ok, false, "exit 0 with no check total measured nothing");
  assert.match(silent.summary, /printed no check total/);
  const died = sessionCostGate({ root: ROOT, run: () => ({ status: null, signal: "SIGTERM", error: null, stdout: "", stderr: "" }) });
  assert.equal(died.ok, false, "a killed run is a refusal");
  assert.match(died.summary, /did not finish/);
});

test("the session-cost gate says SKIPPED on a tree that carries no queue card, and never boots a browser to find out", async (t) => {
  const repo = await fixture(t);
  await commit(repo, { "README.md": "no card here\n" });
  let runs = 0;
  const gate = sessionCostGate({ root: repo, run: () => { runs += 1; return { status: 0, stdout: "1/1 checks held", stderr: "" }; } });
  assert.equal(gate.ok, true, "a fixture has no subject to measure");
  assert.ok(gate.skipped, "and the gate says why");
  assert.match(gate.summary, /^session-cost: SKIPPED - this tree carries no tools\/verify-session-cost\.mjs/);
  assert.equal(runs, 0, "and it did not run the tool to discover that");

  // The other half of the subject test: the tool is here, the page it draws is not.
  await commit(repo, { "tools/verify-session-cost.mjs": "// a stand-in: this test never runs it\n" });
  const noSubject = sessionCostGate({ root: repo, run: () => { runs += 1; return { status: 0, stdout: "1/1 checks held", stderr: "" }; } });
  assert.equal(noSubject.ok, true);
  assert.ok(noSubject.skipped);
  assert.match(noSubject.summary, /^session-cost: SKIPPED - this tree carries no public\/board\/queue-row\.js/);
  assert.equal(runs, 0, "still no run: the subject test comes before the tool");
});

// ---------- the shapes gate: the runner for a page whose structure drifted (row 1682) ----------

// THE RUNS ARE BUILT, NEVER WRITTEN (the tool's own rule): a fixture page has to carry the shape this gate hunts, and
// this file must not carry one - so the digits are two halves joined at run time, and every assertion about the
// refusal checks the run is MASKED rather than quoted.
const DIGIT_RUN = ["123456", "789012"].join("");

// A fixture that carries the real scanner, because the gate runs the tool as a child in the tree being landed: a
// stand-in would prove the wiring and nothing about the shape it is meant to catch.
async function shapesRepo(t, page) {
  const repo = await fixture(t);
  const tool = await readFile(path.join(ROOT, "tools", "docs-shape-scan.mjs"), "utf8");
  await commit(repo, { "tools/docs-shape-scan.mjs": tool, ...page });
  return repo;
}

test("a change that adds no shape hit is green, and the hits it inherited are counted and named as inherited", async (t) => {
  const page = "docs/notes/record.html";
  const repo = await shapesRepo(t, { [page]: `<p>the record was written at ${DIGIT_RUN}</p>\n` });
  // A paragraph lands ABOVE the record: the standing hit moves down a line, which is exactly the edit the baseline's
  // path#line#shape key cannot follow. The base's own copy of the page is what has to answer for it.
  await commit(repo, { [page]: `<!-- a paragraph landed above the record -->\n<p>the record was written at ${DIGIT_RUN}</p>\n` });

  const gate = shapesGate({ root: repo, base: "HEAD~1" });
  assert.equal(gate.ok, true, gate.lines.join("\n"));
  assert.match(gate.summary, /^docs-shapes: green - 1 page judged of 1 path in this change, 0 new hits, 1 inherited \(1 carried by HEAD~1\)$/, gate.summary);
  // A GREEN GATE HANDS ITS STANDING HITS BACK, IT DOES NOT SWALLOW THEM (row 1721): the entry names the page, the line
  // and where the hit came from, and `lines` is empty because the set prints these in its inherited block.
  const inheritedText = gate.inheritedLines.map((entry) => entry.message).join("\n");
  assert.match(inheritedText, /^docs\/notes\/record\.html:2 col \d+  digit-run  carried by HEAD~1$/m, `the inherited hit gets a line of its own\n${inheritedText}`);
  assert.deepEqual(gate.lines, [], "a green gate prints no refusal block; the set carries the inherited entries");
  assert.equal(gate.fresh, 0);
  assert.equal(gate.inherited, 1);
});

test("a change that adds one hit is refused, naming that page, that line and the masked text, and only that hit", async (t) => {
  const moved = "docs/notes/record.html";
  const added = "docs/notes/added.html";
  const repo = await shapesRepo(t, { [moved]: `<p>the record was written at ${DIGIT_RUN}</p>\n` });
  await commit(repo, {
    [moved]: `<!-- a paragraph landed above the record -->\n<p>the record was written at ${DIGIT_RUN}</p>\n`,
    [added]: `<p>a receipt id of ${DIGIT_RUN} landed in a new page</p>\n`,
  });

  const gate = shapesGate({ root: repo, base: "HEAD~1" });
  assert.equal(gate.ok, false, "a page this change adds a shape to must refuse the landing");
  assert.match(gate.summary, /^docs-shapes: REFUSED - 2 pages judged of 2 paths in this change, 1 hit this change adds; 1 inherited \(1 carried by HEAD~1\) and none of those fails$/, gate.summary);
  const text = gate.lines.join("\n");
  // ONE new hit, named by page, line, shape and length - and the masked line beside it, never the run itself.
  const fresh = gate.lines.filter((line) => /^ {2}docs\/notes\/[a-z]+\.html:\d+ {2}digit-run/.test(line));
  assert.equal(fresh.length, 1, `exactly one hit is the refusal's subject\n${text}`);
  assert.match(fresh[0], new RegExp(`^ {2}${added.replace(".", "\\.")}:1 {2}digit-run {2}12 digits {2}col \\d+$`), fresh[0]);
  assert.match(text, /\[masked\]/, "the masked line is the text named, so the hit never travels");
  assert.ok(!text.includes(DIGIT_RUN), "the gate must not print the hit it refuses");
  // The inherited one is said to be inherited, in its own block - nobody should read it as this branch's.
  const inheritedText = gate.inheritedLines.map((entry) => entry.message).join("\n");
  assert.match(inheritedText, /^docs\/notes\/record\.html:2 col \d+  digit-run  carried by HEAD~1$/m, `the inherited hit is named as inherited\n${inheritedText}`);
  assert.ok(!text.includes("inherited  docs/notes/record.html"), "and it is not inside the refusal block, where a count reads as the branch's");
});

test("a page renamed by the change keeps the hits it carried: the path is new, the shape is not", async (t) => {
  const repo = await shapesRepo(t, { "docs/notes/old.html": `<p>the record was written at ${DIGIT_RUN}</p>\n` });
  git(repo, "mv", "docs/notes/old.html", "docs/notes/new.html");
  git(repo, "commit", "-q", "-m", "rename the note");

  // A rename alone adds no hit: the path is new, the shape is the one main already carried. A green run prints the
  // count (the tool's own --inherited is where each line with its reason lives).
  const green = shapesGate({ root: repo, base: "HEAD~1" });
  assert.equal(green.ok, true, green.lines.join("\n"));
  assert.match(green.summary, /^docs-shapes: green - 1 page judged of 2 paths in this change, 0 new hits, 1 inherited \(1 carried by HEAD~1\)$/, green.summary);
  assert.equal(green.inherited, 1);
  assert.equal(green.fresh, 0);

  // ...and when the same change also adds a real hit, the inherited line says WHERE it came from, so nobody reads the
  // renamed page's standing hit as this branch's.
  await commit(repo, { "docs/notes/added.html": `<p>a receipt id of ${DIGIT_RUN} landed in a new page</p>\n` });
  const red = shapesGate({ root: repo, base: "HEAD~2" });
  assert.equal(red.ok, false, red.lines.join("\n"));
  const text = red.inheritedLines.map((entry) => entry.message).join("\n");
  assert.match(text, /carried by HEAD~2 at docs\/notes\/old\.html, renamed here/, text);
  assert.equal(red.fresh, 1, "the added page's hit is the one this change adds");
});

test("a tree with no scanner, and a tree with no diff to read, both says SKIPPED with the reason", async (t) => {
  const bare = await fixture(t);
  await commit(bare, { "docs/notes/plain.html": "<p>no scanner in this tree</p>\n" });
  const missing = shapesGate({ root: bare, base: "HEAD" });
  assert.equal(missing.ok, true, "a gate that cannot see its evidence does not refuse a landing it knows nothing about");
  assert.ok(missing.skipped);
  assert.match(missing.summary, /^docs-shapes: SKIPPED - this tree carries no tools\/docs-shape-scan\.mjs/);

  // The scanner is here and the base is a ref this tree cannot resolve: the selection is unreadable, and a comparison
  // nobody made is said, not passed.
  const tool = await readFile(path.join(ROOT, "tools", "docs-shape-scan.mjs"), "utf8");
  await commit(bare, { "tools/docs-shape-scan.mjs": tool });
  const noBase = shapesGate({ root: bare, base: "no-such-ref" });
  assert.equal(noBase.ok, true);
  assert.match(noBase.summary, /^docs-shapes: SKIPPED - this tree has no readable diff against no-such-ref/);
});

// ---------- what a green run says (row 1721): the inherited block ----------

// A LANDING SHAPED LIKE THIS REPO'S, with the real page check in it: the number's tag on main, a page main carries
// whose stamp no release backs, and a branch that touches no page. The check's files are copied from this repo - a
// fixture that re-implemented the check would prove nothing about the split the gate now reads.
async function reportVersionFixture(t) {
  const repo = await fixture(t);
  const files = {};
  for (const rel of [
    "tools/report-landing-version.mjs",
    "tools/land-version.mjs",
    "tools/changelog.mjs",
    "tools/changelog-scope.mjs",
    "tools/release-history.mjs",
    "tools/version-number.mjs",
    "lib/landing-receipt.js",
  ]) {
    files[rel] = await readFile(path.join(ROOT, rel), "utf8");
  }
  const page = (version) =>
    `<!doctype html>\n<html lang="en"><head>\n<meta charset="utf-8">\n<meta name="landing-version" content="${version}">\n<title>t</title>\n</head><body>\n<p>a page</p>\n</body></html>\n`;

  const pkg = (version) => `${JSON.stringify({ name: "fixture", version }, null, 2)}\n`;
  await commit(repo, { ...files, "package.json": pkg("3.47.0"), "README.md": "the base\n", "docs/reports/agrees.html": page("3.47.0") });
  git(repo, "tag", "-a", "v3.47.0", "-m", "v3.47.0");
  // another row's page, stamped with a number no release backs, and the release that carries it on top
  await commit(repo, { "docs/reports/stale.html": page("3.44.0") });
  await commit(repo, { "package.json": pkg("3.48.0") });
  git(repo, "tag", "-a", "v3.48.0", "-m", "v3.48.0");
  git(repo, "checkout", "-q", "-b", "work");
  await commit(repo, { "README.md": "the branch's own edit, and no page is touched\n" });
  return repo;
}

test("a green run names the inherited report stamp instead of counting it away", async (t) => {
  const repo = await reportVersionFixture(t);
  const gate = reportVersionsGate({ root: repo, base: "main" });
  assert.equal(gate.ok, true, `an inherited stamp never refuses this landing\n${gate.lines.join("\n")}`);
  assert.match(
    gate.summary,
    /^report-versions: green - 2 landing-time reports under docs\/reports, 1 naming the release that carries them, 1 inherited from main and named below$/,
    gate.summary,
  );
  assert.equal(gate.inherited, 1, "the inherited stamp is counted as inherited, not as a finding of this change");
  assert.deepEqual(gate.lines, [], "a green gate prints no refusal block");
  const text = gate.inheritedLines.map((entry) => entry.message).join("\n");
  assert.match(
    text,
    /^docs\/reports\/stale\.html claims 3\.44\.0, but the release that carries it is 3\.48\.0 \(v3\.48\.0 at [0-9a-f]{10}\) - inherited: .*this change does not touch the page/m,
    `the inherited stamp is NAMED, with the release that carries it\n${text}`,
  );

  // AND THE SET PRINTS IT, WHICH IS THE ROW: a green set now carries an inherited block naming the page, instead of a
  // count with no subject behind it.
  const set = landingGates({ root: repo, base: "main" });
  assert.equal(set.ok, true, set.lines.join("\n"));
  assert.equal(set.inheritedCount, 1, set.lines.join("\n"));
  const blockAt = set.lines.findIndex((line) => /^inherited: 1 finding belongs to another change - named here, and it is not counted as this landing's refusal:$/.test(line));
  assert.ok(blockAt >= 0, `the inherited heading is printed\n${set.lines.join("\n")}`);
  assert.match(
    set.lines[blockAt + 1],
    /^ {2}inherited {2}report-versions +docs\/reports\/stale\.html claims 3\.44\.0, but the release that carries it is 3\.48\.0 \(v3\.48\.0 at [0-9a-f]{10}\) - inherited: /,
    `the entry names the gate that found it and the page that owns it\n${set.lines[blockAt + 1]}`,
  );
  assert.ok(set.lines[blockAt].length > 0 && set.timing === set.lines[set.lines.length - 1], "the block sits above the timing line");
});

test("a run with its own red keeps its refusal and still names what it inherited", async (t) => {
  const repo = await reportVersionFixture(t);
  // the branch's own page, stamped with a number this landing will not write: the refusal the report gate must keep
  await commit(repo, {
    "package.json": `${JSON.stringify({ name: "fixture", version: "3.49.0" }, null, 2)}\n`,
    "docs/reports/mine.html":
      `<!doctype html>\n<html lang="en"><head>\n<meta charset="utf-8">\n<meta name="landing-version" content="3.47.0">\n<title>t</title>\n</head><body>\n<p>the branch's own page</p>\n</body></html>\n`,
  });
  const set = landingGates({ root: repo, base: "main" });
  assert.equal(set.ok, false, "a page this change adds with the wrong number still refuses the landing");
  assert.equal(set.refused, 1, "one reading refused, and the count is this change's - not the inherited page's");
  assert.equal(set.inheritedCount, 1, set.lines.join("\n"));
  const text = set.lines.join("\n");
  assert.match(text, /^report-versions: REFUSED - /m, text);
  assert.match(text, /^ {2}mismatch +docs\/reports\/mine\.html claims 3\.47\.0, but this landing will write 3\.49\.0 - this change adds the page$/m, text);
  assert.match(text, /^inherited: 1 finding belongs to another change/m, "the inherited block is printed on a red run too");
  assert.match(text, /^ {2}inherited {2}report-versions +docs\/reports\/stale\.html /m, text);
});

// ---------- row 1807: a page main already carries is never a page this change adds ----------

// THE SHAPE A SQUASH LANDING LEAVES, AND THE SHAPE MAIN CARRIED WHEN THIS ROW WAS FILED. The page lands on main and is
// tagged; the branch that did the work keeps its OWN add commit - a sha main has never seen - and stands behind main
// with a byte-identical copy of the page still in its tree. `git diff --diff-filter=A main...HEAD` calls that page
// ADDED, and the gate refused the landing for a page main already carried: one refusal each on rows 1799 and 1738, so
// neither run learned anything about its own code. The tests below read that diff back, because a fixture whose diff
// said nothing would prove nothing about this reading.
async function behindMainPageFixture(t) {
  const repo = await fixture(t);
  const files = {};
  for (const rel of [
    "tools/report-landing-version.mjs",
    "tools/land-version.mjs",
    "tools/changelog.mjs",
    "tools/changelog-scope.mjs",
    "tools/release-history.mjs",
    "tools/version-number.mjs",
    "lib/landing-receipt.js",
  ]) {
    files[rel] = await readFile(path.join(ROOT, rel), "utf8");
  }
  const reportPage = (version, body = "a page") =>
    `<!doctype html>\n<html lang="en"><head>\n<meta charset="utf-8">\n<meta name="landing-version" content="${version}">\n<title>t</title>\n</head><body>\n<p>${body}</p>\n</body></html>\n`;
  const pkg = (version) => `${JSON.stringify({ name: "fixture", version }, null, 2)}\n`;

  // the trunk the branch is cut from: no report page yet
  await commit(repo, { ...files, "package.json": pkg("3.92.5"), "README.md": "the base\n" });
  const cut = git(repo, "rev-parse", "HEAD");
  // main gains the page and the release that carries it, then moves on: this landing writes 3.92.9
  await commit(repo, { "package.json": pkg("3.92.7"), "docs/reports/head-tree-cut.html": reportPage("3.92.7") });
  git(repo, "tag", "-a", "v3.92.7", "-m", "v3.92.7");
  await commit(repo, { "package.json": pkg("3.92.8") });
  // the branch: cut before the page, and carrying its own copy of that same work behind main
  git(repo, "checkout", "-q", "-b", "work", cut);
  await commit(repo, { "package.json": pkg("3.92.9"), "docs/reports/head-tree-cut.html": reportPage("3.92.7") });
  return { repo, cut, reportPage };
}

test("a page main already carries is not added by a branch that stands behind main (row 1807)", async (t) => {
  const { repo } = await behindMainPageFixture(t);
  // THE FIXTURE IS THE DEFECT, IN GIT'S OWN WORDS: the diff calls the page ADDED against main, and main carries it.
  assert.deepEqual(
    git(repo, "diff", "--diff-filter=A", "--name-only", "main...HEAD", "--", "docs/reports").split("\n").filter(Boolean),
    ["docs/reports/head-tree-cut.html"],
    "the fixture's diff really does report the page as added by this branch",
  );
  assert.match(git(repo, "ls-tree", "-r", "--name-only", "main", "--", "docs/reports"), /head-tree-cut\.html/, "and main really does carry that page");

  const gate = reportVersionsGate({ root: repo, base: "main" });
  assert.equal(gate.ok, true, `a page main carries is never this landing's refusal\n${gate.lines.join("\n")}`);
  assert.equal(gate.inherited, 0, "the page is judged as the release's own: there is nothing wrong with it to inherit");
  // AND IT IS JUDGED AS THE RELEASE'S PAGE, not as the page this landing is about to write: a page judged "in flight"
  // would put the landing's own number against a page that shipped two releases ago.
  assert.match(
    gate.summary,
    /^report-versions: green - 1 landing-time report under docs\/reports, 1 naming the release that carries it$/,
    gate.summary,
  );
});

test("a page on disk that main carries is not this change's page either (row 1807)", async (t) => {
  // THE ROW'S OTHER ROUTE: a tree that stands behind main may hold main's page on disk without carrying it at HEAD.
  // The reading used to call every such page added by this change, and refused the landing for a page this branch
  // never wrote. It is main's page, on main's release, and the branch is not asked to repair it.
  const { repo, cut, reportPage } = await behindMainPageFixture(t);
  git(repo, "checkout", "-q", "--detach", cut);
  await mkdir(path.join(repo, "docs/reports"), { recursive: true });
  await writeFile(path.join(repo, "docs/reports/head-tree-cut.html"), reportPage("3.92.7"), "utf8");

  const gate = reportVersionsGate({ root: repo, base: "main" });
  assert.equal(gate.ok, true, `a page HEAD does not carry but main does is main's\n${gate.lines.join("\n")}`);
  assert.equal(gate.inherited, 0, "nothing is wrong with the page, so nothing is inherited");
});

test("a genuinely new page with a stale claim still refuses behind main (row 1807)", async (t) => {
  const { repo, reportPage } = await behindMainPageFixture(t);
  // the branch's own page, stamped with a number this landing will not write: the refusal this gate exists for
  await commit(repo, { "docs/reports/mine.html": reportPage("3.92.0") });

  const set = landingGates({ root: repo, base: "main" });
  assert.equal(set.ok, false, "the false refusal is gone; the true one is not");
  assert.equal(set.refused, 1, set.lines.join("\n"));
  const text = set.lines.join("\n");
  assert.match(text, /^report-versions: REFUSED - /m, text);
  assert.match(text, /^ {2}mismatch +docs\/reports\/mine\.html claims 3\.92\.0, but this landing will write 3\.92\.9 - this change adds the page$/m, text);
});

test("a page main carries, rewritten by this change, is still judged on its own release (row 1807)", async (t) => {
  // THE GUARD AGAINST LOOSENING IT ONE STEP TOO FAR: a page main carries is not this change's to ADD, but a page this
  // change rewrites is still read against the release that carried it - and a wrong claim still refuses.
  const { repo, reportPage } = await behindMainPageFixture(t);
  await commit(repo, { "docs/reports/head-tree-cut.html": reportPage("3.91.0", "the branch's own rewording") });

  const gate = reportVersionsGate({ root: repo, base: "main" });
  const text = gate.lines.join("\n");
  assert.equal(gate.ok, false, `a page this change rewrites is this change's to get right\n${text}`);
  assert.match(
    text,
    /^ {2}mismatch +docs\/reports\/head-tree-cut\.html claims 3\.91\.0, but the version it landed as is 3\.92\.7 \(the release that carries it, v3\.92\.7 at [0-9a-f]{10}\) - this change touches the page$/m,
    text,
  );
});

test("the shapes gate's standing hits reach the block, so a green run on a page change names them", async (t) => {
  const page = "docs/notes/record.html";
  const repo = await shapesRepo(t, { [page]: `<p>the record was written at ${DIGIT_RUN}</p>\n` });
  // a paragraph lands above the standing hit: the path is the change's, the hit is the base's
  await commit(repo, { [page]: `<!-- a paragraph landed above the record -->\n<p>the record was written at ${DIGIT_RUN}</p>\n` });

  const set = landingGates({ root: repo, base: "HEAD~1" });
  assert.equal(set.ok, true, set.lines.join("\n"));
  assert.equal(set.shapes.ok, true);
  assert.equal(set.inheritedCount, 1, set.lines.join("\n"));
  const entry = set.lines.find((line) => /^ {2}inherited {2}docs-shapes +docs\/notes\/record\.html/.test(line));
  assert.ok(entry, `the set names the page and the gate that inherited it\n${set.lines.join("\n")}`);
  assert.match(entry, /carried by HEAD~1$/, entry);
  assert.ok(!set.lines.join("\n").includes(DIGIT_RUN), "and the hit itself still never travels");
});
