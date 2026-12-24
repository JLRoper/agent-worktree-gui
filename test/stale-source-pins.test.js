// test/stale-source-pins.test.js - the scan that reads every test pin, and the four shapes that fool it.
//
// WHY THIS FILE EXISTS. tools/stale-source-pins.mjs is a GATE: a wrong answer here refuses a landing that is fine, or
// passes one that is not. Both directions are pinned on built trees under a temp directory, so a test never depends on
// a real file's contents (which is the class the tool exists for):
//
//   * each of the five shapes row 1507's manual sweep was fooled by, and the one the sweep's own tool then missed - a
//     source binding (with a concatenation and a testkit family helper), a test-local reader arrow, a region marker
//     that left the file, an end of -1, and assert.match, whose subject is its FIRST argument and was read as the
//     receiver `assert` (no binding), so every match pin was skipped in silence - is DETECTED on a tree where it is
//     planted, and the same tree without it is clean;
//   * a value COMPUTED by a source binding (`chip.render()`) is not the file's text, and a loop variable of the same
//     name shadows it: judging either would refuse a landing over a rendered row (the false findings the assert.match
//     fix exposed on three real test files);
//   * an absence pin is NOT detected: assert.doesNotMatch, includes(...) === false and indexOf(...) === -1 pass
//     harder as code leaves a file, and a gate that flagged them would refuse the edits that retire dead code;
//   * a file the scan cannot tokenize is a NOT-RUN that names the file, never a pass;
//   * a pin whose SUBJECT names no source binding is a NOT-RUN too (exit 2), naming the test file, the line and the
//     subject as the test wrote it - it is never a finding and never a pass. The shapes that name nothing BY DESIGN
//     (a loop variable, a function parameter, a destructured or imported name) are named allowances, counted on every
//     run, so a pin that stops being judged says so;
//   * a path a test makes at run time (a fixture dir, a state file) is neither a finding nor a NOT-RUN;
//   * the base comparison answers "carried" for a finding the base already had, so a landing is refused only for what
//     it ADDS;
//   * the family helper file lists are READ from the modules that own them, and this test fails when one of those
//     modules changes shape - the drift that would otherwise make the gate quietly stop judging a whole family.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { carriedAtBase, findingIdentity, resolveFamilyHelpers, scan } from "../tools/stale-source-pins.mjs";

const TEMP = mkdtempSync(path.join(os.tmpdir(), "stale-pins-"));
test.after(() => rmSync(TEMP, { recursive: true, force: true }));

// ---- the fixture tree ------------------------------------------------------------------------------------------
//
// A source file with ONE function in it, a second file the same binding reads, and a test file written by each case.
// The panel testkit is not in the fixture: the family helpers are exercised on the REAL modules below instead.
const SOURCE = [
  "// ---- the fixture region -----------------------------------------------------------------------------------------",
  "function flashHotCard(thread) {",
  "  state.hotFlash = { thread, until: Date.now() + 400 };",
  "  const node = document.querySelector(`.job[data-thread=\"${thread}\"]`);",
  "  node?.classList.add(\"hot\");",
  "}",
  "",
  "// ---- after the fixture region ----------------------------------------------------------------------------------",
  "function afterCard() { return 1; }",
  "",
].join("\n");
const SECOND = "function secondFile() {\n  return \"second\";\n}\n";

let counter = 0;
function tree({ testSource, sources = {} }) {
  counter += 1;
  const root = path.join(TEMP, `case-${counter}`);
  mkdirSync(path.join(root, "test"), { recursive: true });
  mkdirSync(path.join(root, "public"), { recursive: true });
  mkdirSync(path.join(root, "tools"), { recursive: true });
  writeFileSync(path.join(root, "public", "app.js"), sources.app ?? SOURCE, "utf8");
  writeFileSync(path.join(root, "public", "second.js"), sources.second ?? SECOND, "utf8");
  const name = testSource.name || "case.test.js";
  writeFileSync(path.join(root, "test", name), testSource.body, "utf8");
  return root;
}

const head = (name) => [
  "import assert from \"node:assert/strict\";",
  "import test from \"node:test\";",
  "import { readFileSync } from \"node:fs\";",
  `const name = ${JSON.stringify(name)};`,
  "const app = readFileSync(new URL(\"../public/app.js\", import.meta.url), \"utf8\");",
  "const second = readFileSync(new URL(\"../public/second.js\", import.meta.url), \"utf8\");",
  "const both = app + \"\\n\" + second;",
  "",
].join("\n");

function clean() {
  return head("fixture") +
    [
      "test(\"a pin that holds\", () => {",
      "  assert.ok(app.includes(\"function flashHotCard(thread)\"));",
      "  assert.ok(second.includes(\"function secondFile()\"));",
      "  assert.ok(both.includes(\"state.hotFlash = { thread, until: Date.now() + 400 }\"));",
      "  assert.match(both, /afterCard/);",
      "});",
      "",
    ].join("\n");
}

function findingsOf(root) {
  return scan({ root }).findings;
}

// ---- the four shapes -------------------------------------------------------------------------------------------

test("shape ONE: a literal the source binding cannot carry is a finding, and the clean tree is not", () => {
  assert.deepEqual(findingsOf(tree({ testSource: { body: clean() } })), []);
  const root = tree({
    testSource: {
      body: head("fixture").replace("const both = app + \"\\n\" + second;", "const both = app + \"\\n\" + second; // a concatenation into one") +
        [
          "test(\"shape one\", () => {",
          // the code left public/app.js, so this assertion is over a file that no longer carries it
          "  assert.ok(both.includes(\"function revealHotTurn(thread)\"));",
          "});",
          "",
        ].join("\n"),
    },
  });
  const findings = findingsOf(root);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "literal");
  assert.equal(findings[0].literal, "function revealHotTurn(thread)");
  assert.deepEqual(findings[0].files, ["public/app.js", "public/second.js"]);
  assert.equal(findings[0].line, 9);
});

test("shape TWO: a reader arrow is judged at its CALL SITES, and a call site naming another file changes the answer", () => {
  const readerCase = (file) =>
    head("fixture") +
    [
      "const readPage = (f) => readFileSync(new URL(`../${f}`, import.meta.url), \"utf8\");",
      `const page = readPage(${JSON.stringify(file)});`,
      "test(\"shape two\", () => {",
      "  assert.ok(page.includes(\"function secondFile()\"));",
      "});",
      "",
    ].join("\n");
  // the call site reads public/second.js, where the literal is
  assert.deepEqual(findingsOf(tree({ testSource: { body: readerCase("public/second.js") } })), []);
  // ...and the same assertion against public/app.js, which does not carry it
  const root = tree({ testSource: { body: readerCase("public/app.js") } });
  const findings = findingsOf(root);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "literal");
  assert.equal(findings[0].literal, "function secondFile()");
  assert.deepEqual(findings[0].files, ["public/app.js"]);
});

test("shape THREE: a region marker that left the file is a finding, in both spellings", () => {
  const indexOfCase = (marker, endMarker) =>
    head("fixture") +
    [
      `const at = app.indexOf(${JSON.stringify(marker)});`,
      `const end = app.indexOf(${JSON.stringify(endMarker)});`,
      "const band = app.slice(at, end);",
      "test(\"shape three\", () => {",
      "  assert.ok(band.includes(\"state.hotFlash\"));",
      "});",
      "",
    ].join("\n");
  // both markers are where the test believes they are
  assert.deepEqual(findingsOf(tree({ testSource: { body: indexOfCase("function flashHotCard(thread)", "// ---- after the fixture region") } })), []);
  // the end marker was cut, so indexOf answers -1
  const cut = tree({ testSource: { body: indexOfCase("function flashHotCard(thread)", "// ---- HUMAN") } });
  const findings = findingsOf(cut);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "marker");
  assert.equal(findings[0].literal, "// ---- HUMAN");
  assert.deepEqual(findings[0].files, ["public/app.js"]);

  // sliceBetween is the other spelling, and its marker check reads the same way
  const betweenCase = (endMarker) =>
    head("fixture").replace("import { readFileSync } from \"node:fs\";", "import { readFileSync } from \"node:fs\";\nimport { sliceBetween } from \"../tools/panel-testkit.mjs\";") +
    [
      `const band = sliceBetween(app, "function flashHotCard(thread)", ${JSON.stringify(endMarker)});`,
      "test(\"shape three\", () => {",
      "  assert.ok(band.includes(\"state.hotFlash\"));",
      "});",
      "",
    ].join("\n");
  const between = findingsOf(tree({ testSource: { body: betweenCase("// ---- GONE") } }));
  assert.equal(between.length, 1);
  assert.equal(between[0].kind, "marker");
  assert.equal(between[0].literal, "// ---- GONE");
  assert.deepEqual(findingsOf(tree({ testSource: { body: betweenCase("// ---- after the fixture region") } })), []);
});

test("shape FOUR: an end of -1 is a finding even when every literal the band asserts is present", () => {
  const minusOne = (end) =>
    head("fixture") +
    [
      "const at = app.indexOf(\"function flashHotCard(thread)\");",
      `const band = app.slice(at, ${end});`,
      "test(\"shape four\", () => {",
      "  assert.ok(band.includes(\"state.hotFlash\"));",
      "});",
      "",
    ].join("\n");
  // the assertion is true of the whole tail, which is the defect: it can be satisfied by anything below the function
  const findings = findingsOf(tree({ testSource: { body: minusOne("-1") } }));
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, "end-minus-one");
  assert.deepEqual(findings[0].files, ["public/app.js"]);
  // a slice that ends at a marker is the shape the fix takes, and it is not a finding
  assert.deepEqual(findingsOf(tree({ testSource: { body: minusOne("app.indexOf(\"// ---- after the fixture region\")") } })), []);
});

// ---- shape FIVE: the assertion form that was not parsed at all --------------------------------------------------

test("shape FIVE: assert.match names its subject as its FIRST argument, and a string's own match names its receiver", () => {
  const body = (line) =>
    head("fixture") +
    [
      "test(\"shape five\", () => {",
      `  ${line}`,
      "});",
      "",
    ].join("\n");
  // node:assert's match: the binding under test is the FIRST argument. Read as the receiver (`assert`, no binding) it
  // was skipped in silence, which is how a real pin stayed red beside a PASS on the real tree (row 1516).
  const missing = findingsOf(tree({ testSource: { body: body("assert.match(app, /function revealHotTurn\\(thread\\)/);") } }));
  assert.equal(missing.length, 1, JSON.stringify(missing));
  assert.equal(missing[0].kind, "literal");
  assert.equal(missing[0].name, "app");
  assert.equal(missing[0].literal, "function revealHotTurn(thread)");
  assert.deepEqual(missing[0].files, ["public/app.js"]);
  // the same literal present in a file the binding reads is not a finding
  assert.deepEqual(findingsOf(tree({ testSource: { body: body("assert.match(app, /function flashHotCard\\(thread\\)/);") } })), []);
  // a subject that is not one binding is not guessed at: a rendered cell is neither a finding nor a NOT-RUN
  assert.deepEqual(findingsOf(tree({ testSource: { body: body("assert.match(said[0].text, /function revealHotTurn\\(/);") } })), []);
});

test("a value COMPUTED by a source binding is not its text, and a loop variable of the name shadows it", () => {
  // `chip` is built over the page source, and `row` is what chip RENDERS - a string from fixture data, not a substring
  // of public/app.js. Judging it against the page was the false finding the assert.match fix exposed on
  // test/turnover-retire.test.js (three of them) and test/pipeline-truth.test.js.
  const computed =
    head("fixture") +
    [
      "const chip = wrap(app);",
      "const row = chip.render();",
      "test(\"a rendered row\", () => {",
      "  assert.match(row, /13 branches, 192 gone/);",
      "  assert.ok(row.includes(\"13 branches, 192 gone\"));",
      "});",
      "",
    ].join("\n");
  assert.deepEqual(findingsOf(tree({ testSource: { body: computed } })), []);
  // A LOOP VARIABLE IS A DECLARATION TOO: the `button` a loop binds is rendered markup, and the sheet's `button`
  // matched rule is a different value. The name is dropped, not judged against the sheet
  // (test/initiatives-card-controls.test.js carried exactly this shape).
  const shadowed =
    head("fixture") +
    [
      "const button = app.match(/function flashHotCard\\(thread\\)/)?.[0] || \"\";",
      "for (const button of [\"<button>\", \"<button>\"]) {",
      "  assert.match(button, /aria-label=\"/);",
      "  assert.ok(button.includes(\"title=\\\"\"));",
      "}",
      "",
    ].join("\n");
  assert.deepEqual(findingsOf(tree({ testSource: { body: shadowed } })), []);
  // ...and the sheet-derived button itself is still judged when nothing shadows it
  const alone =
    head("fixture") +
    [
      "const button = app.match(/function flashHotCard\\(thread\\)/)?.[0] || \"\";",
      "test(\"a matched rule\", () => {",
      "  assert.match(button, /aria-label=\"/);",
      "});",
      "",
    ].join("\n");
  const found = findingsOf(tree({ testSource: { body: alone } }));
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.equal(found[0].name, "button");
  assert.deepEqual(found[0].files, ["public/app.js"]);
});

// ---- what must NOT be reported ---------------------------------------------------------------------------------

test("an absence pin is not this class, in all of its spellings", () => {
  const body = head("fixture") +
    [
      "test(\"absence\", () => {",
      "  assert.doesNotMatch(app, /function revealHotTurn/);",
      "  assert.ok(!app.includes(\"function revealHotTurn\"));",
      "  assert.equal(app.includes(\"function revealHotTurn\"), false);",
      "  assert.equal(app.indexOf(\"function revealHotTurn\"), -1);",
      "  assert.ok(app.indexOf(\"function revealHotTurn\") < 0);",
      "});",
      "",
    ].join("\n");
  const result = scan({ root: tree({ testSource: { body } }) });
  assert.deepEqual(result.findings, []);
  assert.ok(result.stats.absences >= 5, `the absence pins are counted, not ignored (${result.stats.absences})`);
});

test("a marker its region only asserts ABSENT is an absence pin too", () => {
  const body = head("fixture") +
    [
      "const ruleAt = app.indexOf(\".gone .rule\");",
      "const ruleEnd = app.indexOf(\"}\", ruleAt);",
      "test(\"a removed rule draws nothing\", () => {",
      "  if (ruleAt >= 0) assert.doesNotMatch(app.slice(ruleAt, ruleEnd), /border/);",
      "});",
      "",
    ].join("\n");
  assert.deepEqual(scan({ root: tree({ testSource: { body } }) }).findings, []);
});

test("a path the test makes at run time is neither a finding nor a NOT-RUN", () => {
  const body = head("fixture") +
    [
      "const readFixture = (file) => readFileSync(file, \"utf8\");",
      "test(\"a fixture read\", () => {",
      "  const tmp = os.tmpdir() + \"/made-up.json\";",
      "  const made = readFixture(tmp);",
      "  assert.ok(made.includes(\"anything at all\"));",
      "});",
      "",
    ].join("\n");
  const result = scan({ root: tree({ testSource: { body } }) });
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.unresolved, []);
  assert.equal(result.parseErrors.length, 0);
  assert.ok(result.stats.runtime >= 2, `the runtime reads are counted (${result.stats.runtime})`);
});

// ---- the tool's own not-run case -------------------------------------------------------------------------------

test("a file the scan cannot tokenize is NOT-RUN, naming the file, and the command exits 2", () => {
  const root = tree({ testSource: { body: clean() } });
  writeFileSync(path.join(root, "test", "broken.test.js"), "const broken = \"never closed\n", "utf8");
  const result = scan({ root });
  assert.equal(result.parseErrors.length, 1);
  assert.equal(result.parseErrors[0].test, "test/broken.test.js");
  assert.match(result.parseErrors[0].why, /not closed on its line/);
  // the same answer from the command line: exit 2, and the file is named on stderr/stdout
  const tool = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "tools", "stale-source-pins.mjs");
  const run = (args) => {
    try {
      return { status: 0, out: execFileSync(process.execPath, [tool, ...args], { encoding: "utf8", cwd: root }) };
    } catch (err) {
      return { status: err.status, out: `${err.stdout || ""}${err.stderr || ""}` };
    }
  };
  const broken = run(["--root", root]);
  assert.equal(broken.status, 2, "an unreadable pin is not a pass");
  assert.match(broken.out, /NOT-RUN\s+test\/broken\.test\.js/);
  // and the clean tree on the same command exits 0
  rmSync(path.join(root, "test", "broken.test.js"));
  const ok = run(["--root", root]);
  assert.equal(ok.status, 0, ok.out);
  assert.match(ok.out, /PASS/);
  assert.ok(existsSync(path.join(root, "public", "app.js")));
});

test("a pin whose subject names no binding is NOT-RUN: exit 2, naming the file, the line and the subject", () => {
  const body = head("fixture") +
    [
      "test(\"a pin nobody can bind\", () => {",
      "  assert.match(nothingHere, /a tail that no binding carries/);",
      "});",
      "",
    ].join("\n");
  const root = tree({ testSource: { body } });
  const result = scan({ root });
  assert.deepEqual(result.findings, [], "it is not a finding: nothing was judged");
  assert.equal(result.unbound.length, 1, JSON.stringify(result.unbound));
  assert.equal(result.unbound[0].test, "test/case.test.js");
  assert.equal(result.unbound[0].subject, "nothingHere");
  assert.equal(result.unbound[0].line, 9);
  assert.match(result.unbound[0].literal, /a tail that no binding carries/, "the pin's own literal is carried, so the NOT-RUN names what was lost");
  const tool = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "tools", "stale-source-pins.mjs");
  const run = (args) => {
    try {
      return { status: 0, out: execFileSync(process.execPath, [tool, ...args], { encoding: "utf8", cwd: root }) };
    } catch (err) {
      return { status: err.status, out: `${err.stdout || ""}${err.stderr || ""}` };
    }
  };
  const got = run(["--root", root]);
  assert.equal(got.status, 2, `NOT-RUN is not a pass: ${got.out}`);
  assert.match(got.out, /NOT-RUN\s+test\/case\.test\.js:9\s+the subject "nothingHere" names no binding/);
  assert.doesNotMatch(got.out, /\bPASS\b/, "and the tree is never reported as a pass");
  const json = run(["--root", root, "--json"]);
  assert.equal(json.status, 2);
  assert.equal(JSON.parse(json.out).unbound[0].subject, "nothingHere");
});

test("the shapes that name nothing by design are ALLOWED by name and counted, never skipped", () => {
  const body = head("fixture") +
    [
      "const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), \"utf8\");",
      "test(\"allowed shapes\", () => {",
      "  const page = read(\"public/app.js\");",
      "  assert.ok(page.includes(\"function flashHotCard(thread)\"));",
      "  for (const line of page.split(\"\\n\")) {",
      "    if (line.startsWith(\"function flashHotCard\")) assert.ok(line.length > 0);",
      "  }",
      "  const render = (html) => {",
      "    assert.match(html, /hot/);",
      "    return html;",
      "  };",
      "  render(\"<b class=\\\"hot\\\">\");",
      "});",
      "",
    ].join("\n");
  const result = scan({ root: tree({ testSource: { body } }) });
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.unbound, [], "every subject is either bound or named by an allowance");
  const kinds = result.allowanceCounts.map((c) => c.kind);
  assert.ok(kinds.includes("a loop variable"), JSON.stringify(result.allowanceCounts));
  assert.ok(kinds.includes("a function parameter"), JSON.stringify(result.allowanceCounts));
  assert.equal(result.stats.subjectsAllowed, result.allowances.length, "and the count line's total is the allowances it counted");
});

test("an expression subject that derives from a source is still judged against it", () => {
  const body = head("fixture") +
    [
      "test(\"derived\", () => {",
      "  assert.match(app.slice(0, 400), /function revealHotTurn/);",
      "});",
      "",
    ].join("\n");
  const found = scan({ root: tree({ testSource: { body } }) }).findings;
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.deepEqual(found[0].files, ["public/app.js"], "the subject named no binding, but it named a file");
  assert.equal(found[0].name, "app . slice ( 0 , 400 )");
});

// ---- shape SIX: a pin on a SLICE of a source -------------------------------------------------------------------

test("shape SIX: a slice of a source is collected, and a literal the sliced file no longer carries is a finding", () => {
  const body = (line) =>
    head("fixture") +
    [
      "test(\"a pin on a region\", () => {",
      `  ${line}`,
      "});",
      "",
    ].join("\n");
  // the literal is in the file the slice was taken from
  assert.deepEqual(findingsOf(tree({ testSource: { body: body("assert.ok(app.slice(0, 40).includes(\"function flashHotCard(thread)\"));") } })), []);
  // the same pin, a literal the file no longer carries, is a finding against public/app.js
  const missing = findingsOf(tree({ testSource: { body: body("assert.ok(app.slice(0, 40).includes(\"function revealHotTurn(thread)\"));") } }));
  assert.equal(missing.length, 1, JSON.stringify(missing));
  assert.equal(missing[0].kind, "literal");
  assert.equal(missing[0].name, "app");
  assert.equal(missing[0].literal, "function revealHotTurn(thread)");
  assert.deepEqual(missing[0].files, ["public/app.js"], "the file is the one the slice was read from, not the test file's name");
  assert.match(missing[0].how, /\.slice\(\.\.\.\)\.includes/);
  // the negated spelling is an absence pin: counted, never a finding, in the slice shape too
  const negated = scan({ root: tree({ testSource: { body: body("assert.ok(!app.slice(0, 40).includes(\"function revealHotTurn(thread)\"));") } }) });
  assert.deepEqual(negated.findings, []);
  assert.ok(negated.stats.absences >= 1, "the negated slice pin is an absence pin and is counted");
});

test("shape SIX: a slice subject is resolved through the reader variable it was cut from, never its duplicate", () => {
  const readDeclaration = "const read = (f) => readFileSync(new URL(`../public/${f}`, import.meta.url), \"utf8\");";
  const pin = (name) =>
    head("fixture").replace("const both = app + \"\\n\" + second;", "") +
    [
      readDeclaration,
      "const html = await read(\"app.js\");",
      "const html = await read(\"app.js\");",
      "test(\"a slice of an awaited reader\", () => {",
      `  assert.ok(${name}.slice(0, 40).includes("function revealHotTurn(thread)"));`,
      "});",
      "",
    ].join("\n");
  // both declarations read public/app.js: the name is not ambiguous about its origin, so the pin is judged
  const found = findingsOf(tree({ testSource: { body: pin("html") } }));
  assert.equal(found.length, 1, JSON.stringify(found));
  assert.deepEqual(found[0].files, ["public/app.js"]);
  // two declarations that read DIFFERENT files are still not one source: named allowance, no guess, no NOT-RUN
  const disagreeing = pin("html").replace("const html = await read(\"app.js\");\nconst html = await read(\"app.js\");", "const html = await read(\"app.js\");\nconst html = await read(\"second.js\");");
  const result = scan({ root: tree({ testSource: { body: disagreeing } }) });
  assert.deepEqual(result.findings, []);
  assert.deepEqual(result.unbound, []);
  assert.ok(result.allowanceCounts.some((c) => c.kind === "a name declared twice or rebound"), JSON.stringify(result.allowanceCounts));
});

test("shape SIX: a slice of a name no binding answers to is NOT-RUN, naming the file, the line and the subject", () => {
  const body = head("fixture") +
    [
      "test(\"a slice of nothing\", () => {",
      "  assert.ok(nothingHere.slice(0, 40).includes(\"function flashHotCard(thread)\"));",
      "});",
      "",
    ].join("\n");
  const root = tree({ testSource: { body } });
  const result = scan({ root });
  assert.deepEqual(result.findings, [], "it is not a finding: nothing was judged");
  assert.equal(result.unbound.length, 1, JSON.stringify(result.unbound));
  assert.equal(result.unbound[0].test, "test/case.test.js");
  assert.equal(result.unbound[0].line, 9);
  assert.match(result.unbound[0].subject, /nothingHere\s*\.\s*slice\s*\(/);
  // the command line answers the same way: exit 2, the subject as the test wrote it, and never a PASS
  const tool = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "tools", "stale-source-pins.mjs");
  const run = (args) => {
    try {
      return { status: 0, out: execFileSync(process.execPath, [tool, ...args], { encoding: "utf8", cwd: root }) };
    } catch (err) {
      return { status: err.status, out: `${err.stdout || ""}${err.stderr || ""}` };
    }
  };
  const got = run(["--root", root]);
  assert.equal(got.status, 2, `NOT-RUN is not a pass: ${got.out}`);
  assert.match(got.out, /NOT-RUN\s+test\/case\.test\.js:9\s+the subject "nothingHere \. slice \( 0 , 40 \)" names no binding/);
  assert.doesNotMatch(got.out, /\bPASS\b/, "and the tree is never reported as a pass");
  // ...and the SAME shape reads no repo file by design is a named allowance, counted, not NOT-RUN
  const derived = head("fixture") +
    [
      "function checkFrame(before) {",
      "  const beforeRaw = unseq(before);",
      "  assert.ok(beforeRaw.slice(0, 40).includes(\"\\\"generatedAt\\\":\"));",
      "}",
      "",
    ].join("\n");
  const allowed = scan({ root: tree({ testSource: { body: derived } }) });
  assert.deepEqual(allowed.findings, []);
  assert.deepEqual(allowed.unbound, []);
  assert.ok(allowed.allowanceCounts.some((c) => c.kind === "a declaration that reads no repo file"), JSON.stringify(allowed.allowanceCounts));
});

// ---- the subject count is the flood measure -------------------------------------------------------------------

test("shape SIX: every collected pin counts as a subject, and the count is what the run prints", () => {
  const cleanResult = scan({ root: tree({ testSource: { body: clean() } }) });
  // the clean fixture is four pins: three includes and one match, all judged
  assert.equal(cleanResult.stats.subjects, 4, JSON.stringify(cleanResult.stats));
  const sliceResult = scan({
    root: tree({
      testSource: {
        body: head("fixture") + [
          "test(\"slice\", () => {",
          "  assert.ok(app.slice(0, 40).includes(\"function flashHotCard(thread)\"));",
          "});",
          "",
        ].join("\n"),
      },
    }),
  });
  assert.equal(sliceResult.stats.subjects, 1);
  assert.equal(sliceResult.stats.absences, 0);
});


test("a finding exits 1 from the command line, and --json carries it", () => {
  const root = tree({
    testSource: {
      body: head("fixture") + "test(\"stale\", () => { assert.ok(app.includes(\"function revealHotTurn(thread)\")); });\n",
    },
  });
  const tool = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..", "tools", "stale-source-pins.mjs");
  let out = "";
  let status = 0;
  try {
    out = execFileSync(process.execPath, [tool, "--root", root, "--json"], { encoding: "utf8", cwd: root });
  } catch (err) {
    status = err.status;
    out = err.stdout || "";
  }
  assert.equal(status, 1);
  const doc = JSON.parse(out);
  assert.equal(doc.findings.length, 1);
  assert.equal(doc.findings[0].kind, "literal");
  assert.equal(doc.stats.parsed, 1);
});

// ---- the family helpers are read from the modules that own them -------------------------------------------------

test("the family helper file lists are the ones the modules declare, and a module that changes shape is caught", () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")), "..");
  const { helpers, notes } = resolveFamilyHelpers(root);
  assert.deepEqual(notes, [], "the real tree derives every family helper it knows");
  // tools/panel-testkit.mjs's own arrays, read by this test as the source of truth
  const kit = readFileSync(path.join(root, "tools", "panel-testkit.mjs"), "utf8");
  const array = (name) => [...new RegExp(`const ${name} = \\[([\\s\\S]*?)\\]`, "m").exec(kit)[1].matchAll(/"([^"]+)"/g)].map((m) => `public/${m[1]}`);
  assert.deepEqual(helpers.get("consoleSource").files, array("CONSOLE_FILES"));
  assert.deepEqual(helpers.get("queueCardsSource").files, array("QUEUE_CARD_FILES"));
  // test/deliver-source.js's two exports, both of which must be in the tree it names
  assert.deepEqual(helpers.get("deliverEntry").files, ["public/deliverables.js"]);
  assert.deepEqual(helpers.get("deliverRows").files, ["public/board/deliver-rows.js"]);
  assert.deepEqual(helpers.get("deliverSource").files, ["public/deliverables.js", "public/board/deliver-rows.js"]);
  // the sheets are the page's own link order, minus the two the panel testkit's tests filter out
  const index = readFileSync(path.join(root, "public", "index.html"), "utf8");
  const linked = [...index.matchAll(/<link\s+rel="stylesheet"\s+href="\/([^"]+\.css)"/g)].map((m) => m[1]);
  assert.deepEqual(
    helpers.get("readStyleSheets").files,
    linked.filter((href) => href !== "chart.css" && !href.startsWith("core/")).map((href) => `public/${href}`),
  );
  for (const [, helper] of helpers) for (const file of helper.files) assert.ok(existsSync(path.join(root, file)), `${helper.from} names ${file}, which is not on disk`);
});

// ---- the base comparison: a landing is refused only for what it ADDS --------------------------------------------

test("a finding the base already carried does not fail the landing, and a new one does", () => {
  // ONE commit, and it IS the base: the tree that already carries the defect. A landing whose diff adds nothing to
  // it must not be refused for it (row 1506's rule, and the reason this gate compares instead of refusing every red).
  const root = tree({
    testSource: {
      body: head("fixture") + "test(\"stale\", () => { assert.ok(app.includes(\"function revealHotTurn(thread)\")); });\n",
    },
  });
  const git = (...args) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  git("init", "-b", "main");
  git("-c", "user.name=Test", "-c", "user.email=t@example.invalid", "add", "-A");
  git("-c", "user.name=Test", "-c", "user.email=t@example.invalid", "commit", "-m", "the stale pin, on the base");
  const finding = scan({ root }).findings[0];
  assert.equal(finding.kind, "literal");
  // the same tree is the base now, so the finding is carried
  const carried = carriedAtBase({ root, base: "HEAD", finding });
  assert.equal(carried.carried, true, JSON.stringify(carried));
  // a landing that moves the pin to a different file is a NEW finding: same identity, different source set
  const moved = { ...finding, literal: "function openHotAt(" };
  assert.equal(carriedAtBase({ root, base: "HEAD", finding: moved }).carried, false);
  assert.equal(findingIdentity(finding), ["test/case.test.js", "literal", "function revealHotTurn(thread)"].join("\u0000"));
});
