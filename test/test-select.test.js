// The mapping behind `npm run test:changed` and `npm run test:module`, asserted on a tree built for it.
//
// The two rules are the claim. TEXT: a test whose own text names a changed path is in the set - the original rule,
// kept as it was. IMPORTS: a test whose import chain reaches a changed module is in the set even though its text
// never names it - added after the replay of the last ten landings on origin/main found direct importers already
// covered (0 missed, because a direct import spells the path out) and second-order tests missed. This file builds a
// three-deep chain so "second-order" is a fact of the fixture and not of the real repo's layout.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { changedPaths, HUB_FANOUT, importGraph, moduleFiles, namesFile, resolveTarget, selectTests, testFiles } from "../tools/test-select.mjs";

const sweep = (...dirs) => {
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    } catch {
      /* a handle on Windows; the OS temp dir is throwaway */
    }
  }
};

// alpha <- beta <- gamma: a change to alpha is named by alpha's own test and reached by beta's and gamma's tests.
const FILES = {
  "package.json": JSON.stringify({ name: "selector-fixture", private: true, type: "module" }, null, 1),
  "lib/alpha.js": 'export const alpha = 1;\n',
  "lib/beta.js": 'import { alpha } from "./alpha.js";\nexport const beta = alpha + 1;\n',
  "lib/gamma.js": 'import { beta } from "./beta.js";\nexport const gamma = beta + 1;\n',
  "lib/lonely.js": "export const lonely = true;\n",
  "test/alpha.test.js": [
    "// lib/alpha.js - the module's own test.",
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    'import { alpha } from "../lib/alpha.js";',
    'test("alpha is one", () => assert.equal(alpha, 1));',
    "",
  ].join("\n"),
  "test/beta.test.js": [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    'import { beta } from "../lib/beta.js";',
    'test("beta is two", () => assert.equal(beta, 2));',
    "",
  ].join("\n"),
  "test/gamma.test.js": [
    'import test from "node:test";',
    'import assert from "node:assert/strict";',
    'import { gamma } from "../lib/gamma.js";',
    'test("gamma is three", () => assert.equal(gamma, 3));',
    "",
  ].join("\n"),
  "test/plain.test.js": [
    'import test from "node:test";',
    'test("nothing in particular", () => {});',
    "",
  ].join("\n"),
};

function makeTree(files = FILES) {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-select-"));
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, body);
  }
  return dir;
}

const filesOf = (picked) => picked.map((p) => p.file).sort();
const pickOf = (picked, file) => picked.find((p) => p.file === file) || null;

test("a test whose text names the changed path is picked by text", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const { picked, byText } = selectTests({ root: dir, changed: ["lib/alpha.js"] });
  const hit = pickOf(picked, "test/alpha.test.js");
  assert.ok(hit, `the module's own test is in the set:\n${filesOf(picked).join("\n")}`);
  assert.equal(hit.how, "text", "its own text names lib/alpha.js");
  assert.equal(hit.because, "lib/alpha.js");
  assert.equal(byText, 1, "one file by name");
});

test("a test that only imports a dependent module is picked by import, one and two hops out", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const { picked } = selectTests({ root: dir, changed: ["lib/alpha.js"] });
  const beta = pickOf(picked, "test/beta.test.js");
  const gamma = pickOf(picked, "test/gamma.test.js");
  assert.ok(beta, "beta's test imports lib/beta.js, which imports the changed lib/alpha.js");
  assert.equal(beta.how, "import", "beta's test never names lib/alpha.js, so only the import rule can find it");
  assert.equal(beta.because, "lib/alpha.js via lib/beta.js");
  assert.ok(gamma, "gamma's test is two modules away from the change");
  assert.equal(gamma.how, "import");
  assert.equal(gamma.because, "lib/alpha.js via lib/gamma.js", "the sentence names the module the test does import");
});

test("a test that neither names nor imports the change stays out of the set", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const { picked } = selectTests({ root: dir, changed: ["lib/alpha.js"] });
  assert.equal(pickOf(picked, "test/plain.test.js"), null, "an unrelated test is not swept in");
});

test("the import rule is additive: the text hits are still there beside it", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const { picked, bySelf, byText, byImport } = selectTests({ root: dir, changed: ["lib/alpha.js"] });
  assert.equal(picked.length, bySelf + byText + byImport, "every pick is counted as one rule");
  assert.equal(bySelf, 0, "no test file is in this diff");
  assert.equal(byText, 1);
  assert.equal(byImport, 2, "beta's test and gamma's test");
});

test("a changed test file is in the set itself, though it never writes its own path", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  // test/plain.test.js names nothing and nothing imports it: the text and import rules both answer nothing for it.
  const { picked, bySelf, byText, byImport } = selectTests({ root: dir, changed: ["test/plain.test.js"] });
  assert.deepEqual(filesOf(picked), ["test/plain.test.js"], "the diff's own test is the set");
  const hit = pickOf(picked, "test/plain.test.js");
  assert.equal(hit.how, "self", "reported as the diff's own file, not as a text or import hit");
  assert.equal(hit.because, "the file the diff changes");
  assert.equal(bySelf, 1);
  assert.equal(byText, 0);
  assert.equal(byImport, 0);
});

test("a changed test that another test names is one pick counted once, by the self rule", (t) => {
  const dir = makeTree({
    ...FILES,
    "test/mentions.test.js": [
      "// test/plain.test.js - a test that names another test's path.",
      'import test from "node:test";',
      'test("mentions", () => {});',
      "",
    ].join("\n"),
  });
  t.after(() => sweep(dir));
  const { picked, bySelf, byText, byImport } = selectTests({ root: dir, changed: ["test/plain.test.js"] });
  assert.deepEqual(filesOf(picked), ["test/mentions.test.js", "test/plain.test.js"]);
  assert.equal(pickOf(picked, "test/plain.test.js").how, "self", "the first rule that reaches the file owns it");
  assert.equal(pickOf(picked, "test/mentions.test.js").how, "text", "the other test still arrives by name");
  assert.equal(bySelf, 1);
  assert.equal(byText, 1);
  assert.equal(byImport, 0);
  assert.equal(picked.length, bySelf + byText + byImport, "no file is counted twice");
});

test("a test the diff deleted is not invented into the set", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const { picked, bySelf } = selectTests({ root: dir, changed: ["test/gone.test.js"] });
  assert.deepEqual(filesOf(picked), [], "there is nothing left to run");
  assert.equal(bySelf, 0);
});

test("a changed path list is read from diff and status output, with both sides of a rename", () => {
  const plain = ["lib/alpha.js", "test/beta.test.js"].join("\n");
  const status = [" M lib/alpha.js", "?? test/new.test.js", "R  test/old.test.js -> test/renamed.test.js"].join("\n");
  assert.deepEqual(changedPaths([plain]), ["lib/alpha.js", "test/beta.test.js"]);
  const parsed = changedPaths([plain, status]);
  for (const p of ["lib/alpha.js", "test/beta.test.js", "test/new.test.js", "test/old.test.js", "test/renamed.test.js"]) {
    assert.ok(parsed.includes(p), `${p} is in the parsed list: ${parsed.join(", ")}`);
  }
  assert.equal(parsed.some((p) => p.includes("->")), false, "no path keeps the arrow");
  assert.equal(parsed.filter((p) => p === "lib/alpha.js").length, 1, "a path named twice is one entry");
  assert.equal(new Set(parsed).size, parsed.length);
});

test("a bare file name is still a text hit, as it was before the import rule", (t) => {
  const dir = makeTree({
    ...FILES,
    "test/leaf-name.test.js": 'import test from "node:test";\n// alpha.js is the stem this test writes\n',
  });
  t.after(() => sweep(dir));
  const { picked } = selectTests({ root: dir, changed: ["lib/alpha.js"] });
  const hit = pickOf(picked, "test/leaf-name.test.js");
  assert.ok(hit, "a test that writes only the bare name still matches");
  assert.equal(hit.how, "text");
  assert.equal(hit.because, "alpha.js");
});

// ROW 1349, CUT A. A name ends where the file name ends. `jobs.js` used to match inside `jobs.json`, and 104 of one
// landing's picks were that mistake: none of the tests writing a data file called jobs.json can be broken by a module
// called jobs.js. The boundary is on both sides, so `render-jobs.js` is a different file too.
test("a name matches only where the file name ends, never inside a longer name", () => {
  assert.equal(namesFile('path.join(dir, "jobs.json")', "jobs.js"), false, "jobs.js is not jobs.json");
  assert.equal(namesFile("// Cut 1 of render-jobs.js: the body", "jobs.js"), false, "render-jobs.js is another file");
  assert.equal(namesFile('path.join(dir, "jobs.js")', "jobs.js"), true, "a quoted bare name matches");
  assert.equal(namesFile('import { x } from "../lib/jobs.js";', "lib/jobs.js"), true, "a quoted path matches");
  assert.equal(namesFile("// see lib/jobs.js for the rule", "lib/jobs.js"), true, "a path ending a sentence matches");
  assert.equal(namesFile("lib/jobs.js", "lib/jobs.js"), true, "a whole-file text is a match at both edges");
  // The same page writes the wrong name first and the right one later: every occurrence is checked.
  assert.equal(namesFile('load("jobs.json"); import x from "../lib/jobs.js";', "lib/jobs.js"), true);
});

test("a test that writes a longer name is not selected for the file whose name it contains", (t) => {
  const dir = makeTree({
    ...FILES,
    "test/data-name.test.js": 'import test from "node:test";\nconst f = path.join(dir, "alpha.json");\ntest("reads a data file", () => {});\n',
    "test/longer-name.test.js": 'import test from "node:test";\n// pre-alpha.js is another module\n',
  });
  t.after(() => sweep(dir));
  const { picked } = selectTests({ root: dir, changed: ["lib/alpha.js"] });
  assert.equal(pickOf(picked, "test/data-name.test.js"), null, "alpha.json is not alpha.js");
  assert.equal(pickOf(picked, "test/longer-name.test.js"), null, "pre-alpha.js is not alpha.js");
});

// ROW 1349, CUT B. A shared hub is not climbed. On this repo a change to lib/child-tree.js (4 test files import it
// directly) reached 332 test files, because the walk climbed into lib/assistant.js (130) and lib/jobs.js (127) and
// took every consumer of those. The fixture is the shape: one module the changed file imports, and HUB_FANOUT test
// files importing it.
test("the import walk stops at a shared hub, and says which hub it stopped at", (t) => {
  const hubTests = {};
  for (let i = 1; i <= HUB_FANOUT; i += 1) {
    hubTests[`test/hub-${i}.test.js`] = [
      'import test from "node:test";',
      'import { hub } from "../lib/hub.js";',
      `test("hub ${i}", () => hub);`,
      "",
    ].join("\n");
  }
  const dir = makeTree({
    ...FILES,
    "lib/hub.js": 'import { alpha } from "./alpha.js";\nexport const hub = alpha;\n',
    ...hubTests,
  });
  t.after(() => sweep(dir));
  const { picked, cut } = selectTests({ root: dir, changed: ["lib/alpha.js"] });
  assert.equal(
    picked.filter((p) => p.file.startsWith("test/hub-")).length,
    0,
    `a hub's ${HUB_FANOUT} consumers are not the set for a change beneath it:\n${filesOf(picked).join("\n")}`,
  );
  assert.equal(cut.length, 1, "one hub was met, and it is reported: a cut nobody can see reads like a reach of 0");
  assert.equal(cut[0].module, "lib/hub.js");
  assert.equal(cut[0].tests, HUB_FANOUT, "the count is how many test files import the hub directly");

  // ...and the guard is the only difference: the same walk without a limit takes every consumer, which is what the
  // tool ran before this row and what its `--deep` knob still runs on request.
  const deep = selectTests({ root: dir, changed: ["lib/alpha.js"], hubLimit: Number.POSITIVE_INFINITY });
  assert.equal(deep.picked.filter((p) => p.file.startsWith("test/hub-")).length, HUB_FANOUT);
  assert.equal(deep.cut.length, 0, "nothing is cut when the walk has no limit");
});

test("a bridge below the hub fan-out is still followed, which is what the import rule was built on", (t) => {
  // lib/beta.js is imported by one test file and lib/gamma.js by one: the shape of tools/bench-pipeline.mjs (1) and
  // lib/worktrees.js (6) in this repo, the two bridges docs/reports/focused-testing-replay-2026-11-09.md names.
  const dir = makeTree();
  t.after(() => sweep(dir));
  const { picked, cut } = selectTests({ root: dir, changed: ["lib/alpha.js"] });
  assert.ok(pickOf(picked, "test/gamma.test.js"), "the second-order test is still in the set");
  assert.deepEqual(cut, [], "a bridge this small stops nothing");
});

test("a module nothing names and nothing imports answers with an empty set", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const { picked } = selectTests({ root: dir, changed: ["lib/lonely.js"] });
  assert.deepEqual(filesOf(picked), [], "no test reads it: an empty set, which the commands print as a sentence");
});

test("a changed file that is not a module is not followed into the import graph", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const { picked } = selectTests({ root: dir, changed: ["README.md"] });
  assert.deepEqual(filesOf(picked), [], "a markdown file has no importers to walk");
});

test("the graph reads relative imports and skips bare ones", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const g = importGraph(dir);
  assert.deepEqual(g.imports.get("lib/beta.js"), ["lib/alpha.js"], "the relative specifier resolves to the file");
  assert.equal(g.importers.get("lib/alpha.js").has("lib/beta.js"), true);
  assert.equal(g.imports.get("test/gamma.test.js").includes("lib/gamma.js"), true);
});

test("the walk skips the directories this repo does not import from", (t) => {
  const dir = makeTree({
    ...FILES,
    "node_modules/dep/index.js": "export const dep = 1;\n",
    "data/scratch.js": "export const scratch = 1;\n",
  });
  t.after(() => sweep(dir));
  const mods = moduleFiles(dir);
  assert.equal(mods.some((f) => f.startsWith("node_modules/")), false);
  assert.equal(mods.some((f) => f.startsWith("data/")), false);
  assert.equal(testFiles(dir).length, 4, "the four .test.js files under test/");
});

test("a target resolves by exact path, by unique suffix, and refuses an ambiguous or absent one", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  assert.deepEqual(resolveTarget(dir, "lib/alpha.js"), { file: "lib/alpha.js" });
  assert.deepEqual(resolveTarget(dir, "alpha.js"), { file: "lib/alpha.js" }, "a bare name resolves when unique");
  const many = resolveTarget(dir, "lib/nope.js");
  assert.match(many.error, /is not a file in this tree/);
  const ambiguous = makeTree({ ...FILES, "other/gamma.js": "export const gamma = 9;\n" });
  try {
    const two = resolveTarget(ambiguous, "gamma.js");
    assert.match(two.error, /names more than one file/);
    assert.deepEqual(two.candidates.sort(), ["lib/gamma.js", "other/gamma.js"]);
  } finally {
    sweep(ambiguous);
  }
});
