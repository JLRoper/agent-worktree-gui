// `npm run test:module <path>` - one file's tests, run without the suite.
//
// The command is the answer to "I changed one cut, which tests read it?" and it must be right in both directions:
// a hit runs the tests that name or import the file (and nothing else), and a miss says so as a sentence rather
// than a silent pass. Both are asserted here against a fixture tree, so the claim is the command's behaviour and
// not this repo's current layout. One smoke case runs it against this repo's own lib/jobs.js.
//
// THE ARGV HALF IS PINNED HERE TOO. The command hands node paths RELATIVE to the repo root with cwd set to it, and
// packs the set into as many `node --test` runs as the budget allows (the batches got the same treatment, row 1199):
// a deep worktree root must not reach the command line, and a deliberately tiny budget must split the set into more
// runs instead of failing the spawn. The pure half is asserted through moduleCommand, the printed half through the
// CLI's own output.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { moduleCommand, moduleSet } from "../tools/test-module.mjs";
import { hostCores, testPoolCap } from "../tools/test-concurrency.mjs";
import { ARGV_LIMIT } from "../tools/test-runs.mjs";

const HERE = path.resolve(new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const COMMAND = path.join(HERE, "tools", "test-module.mjs");

const sweep = (...dirs) => {
  for (const d of dirs) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    } catch {
      /* a handle on Windows; the OS temp dir is throwaway */
    }
  }
};

const FILES = {
  "package.json": JSON.stringify({ name: "module-fixture", private: true, type: "module" }, null, 1),
  "lib/alpha.js": "export const alpha = 1;\n",
  "lib/beta.js": 'import { alpha } from "./alpha.js";\nexport const beta = alpha + 1;\n',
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
  "test/plain.test.js": 'import test from "node:test";\ntest("nothing in particular", () => {});\n',
};

// A second fixture for the budget half: one module three tests name, so the set is large enough to be packed by a
// deliberately tiny limit and small enough that a split is one file per run.
const WIDE = {
  "package.json": JSON.stringify({ name: "module-wide-fixture", private: true, type: "module" }, null, 1),
  "lib/wide.js": "export const wide = 3;\n",
  "test/wide-one.test.js": '// lib/wide.js\nimport test from "node:test";\ntest("wide one ran", () => {});\n',
  "test/wide-two.test.js": '// lib/wide.js\nimport test from "node:test";\ntest("wide two ran", () => {});\n',
  "test/wide-three.test.js": '// lib/wide.js\nimport test from "node:test";\ntest("wide three ran", () => {});\n',
};

function fill(dir, files) {
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, body);
  }
  return dir;
}

function makeTree(files = FILES, parent = null) {
  if (parent) mkdirSync(parent, { recursive: true });
  return fill(mkdtempSync(path.join(parent || tmpdir(), "wtgui-module-")), files);
}

// NODE_TEST_CONTEXT is dropped on purpose: this test runs INSIDE `node --test`, and a `node --test` grandchild that
// inherits that variable believes it is a runner's child and keeps its reporter output to itself. The command's own
// behaviour is unchanged; only this harness's environment is cleaned, so what the command prints can be read here.
const run = (args) => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [COMMAND, ...args], { encoding: "utf8", timeout: 120_000, windowsHide: true, env });
};

test("a hit runs the module's own test and the tests that import a dependent of it", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const r = run(["lib/alpha.js", "--root", dir]);
  assert.equal(r.status, 0, `the command exits with its run's status:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /test:module - lib\/alpha\.js: 2 test files name or import it\./, "the set is named before it runs");
  assert.match(r.stdout, /test\/alpha\.test\.js {2}\(names lib\/alpha\.js\)/, "the module's own test, by name");
  assert.match(r.stdout, /test\/beta\.test\.js {2}\(imports lib\/alpha\.js via lib\/beta\.js\)/, "beta's test, by import");
  assert.match(r.stdout, /alpha is one/, "the test really ran, not just printed");
  assert.match(r.stdout, /2 file\(s\), .*exit 0/);
});

test("--list prints the set and runs nothing", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const r = run(["lib/alpha.js", "--root", dir, "--list"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 test files name or import it/);
  assert.match(r.stdout, /the set is \d+ argv chars in 1 run within 30000, relative paths from the repo root/, "the plan names what the run would cost");
  assert.doesNotMatch(r.stdout, /file\(s\), .*exit/, "no run line: the set was printed, nothing was started");
  assert.doesNotMatch(r.stdout, /alpha is one/, "the test's own output is absent");
});

test("a miss is a sentence and an exit 0, not a silent pass", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const r = run(["lib/lonely.js", "--root", dir, "--list"]);
  assert.equal(r.status, 0, "an empty set is not a failure of the command");
  assert.match(r.stdout, /test:module - lib\/lonely\.js: 0 test files name or import it\./);
  assert.match(r.stdout, /nothing in test\/ names or imports it\. That is a finding, not a pass/);
});

test("a test named is the set, and nothing else runs", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const r = run(["test/beta.test.js", "--root", dir, "--list"]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /test:module - test\/beta\.test\.js: 1 test file name or import it\./);
  assert.match(r.stdout, /test\/beta\.test\.js {2}\(named itself\)/);
});

test("a path this tree does not have is refused with the reason, not guessed", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const r = run(["lib/nowhere.js", "--root", dir]);
  assert.equal(r.status, 2, "the command cannot answer a question about a file it cannot find");
  assert.match(r.stderr, /lib\/nowhere\.js is not a file in this tree/);
});

test("against this repo it answers for a real module", (t) => {
  const r = run(["lib/jobs.js", "--list"]);
  assert.equal(r.status, 0, r.stderr);
  const count = Number((r.stdout.match(/test:module - lib\/jobs\.js: (\d+) test files?/) || [])[1]);
  assert.ok(count > 20, `lib/jobs.js is a hub, so its set is large (measured ${count}):\n${r.stdout.slice(0, 600)}`);
  assert.match(r.stdout, /test\/brief-follows-the-policy\.test\.js {2}\(names lib\/jobs\.js\)/, "the brief tests read jobs.js");
});

// THE LANES ARE THE LANDING'S CAP, AND THE CLI SAYS SO (row 1702). This command used to start `node --test` at the
// per-run rule with no cap and no ears: a worker running it beside a landing put the host back where row 1647 found
// it. Three things are asserted here on real output, against this host's own cap: the pool line is printed with the
// cap and the core count, an explicit `--lanes 1` is honoured and printed, and a wider request is clamped with both
// numbers in the sentence. The numbers are read from the module, never written into the test.
test("the pool line carries the cap, an explicit --lanes 1 is honoured, and a wider request is clamped", (t) => {
  const dir = makeTree();
  t.after(() => sweep(dir));
  const cap = testPoolCap();
  const cores = hostCores();

  const one = run(["lib/alpha.js", "--root", dir, "--lanes", "1"]);
  assert.equal(one.status, 0, `a narrower request still runs the set:\n${one.stdout}\n${one.stderr}`);
  const head = `test:module - the landing's pool: 2 file(s) selected, cap ${cap} lane(s) on ${cores} core(s)`;
  assert.ok(one.stdout.includes(`${head}, 1 at a time,`), `the run line does not carry the cap and the one lane it used:\n${one.stdout}`);
  assert.ok(one.stdout.includes("exit 0"), "the run line carries its exit");
  assert.doesNotMatch(one.stdout, /CLAMPED/, "one lane is under the cap and is not a clamp");

  const wide = run(["lib/alpha.js", "--root", dir, "--lanes", String(cap + 4)]);
  assert.equal(wide.status, 0, `a clamped request still runs the set:\n${wide.stdout}\n${wide.stderr}`);
  assert.ok(
    wide.stdout.includes(`the request for ${cap + 4} lane(s) is above the landing cap on ${cores} core(s), ${cap}; CLAMPED to ${cap}`),
    `a wider request is not said out loud:\n${wide.stdout}`,
  );
  assert.ok(wide.stdout.includes(`(asked ${cap + 4}, clamped to ${cap}), ${cap} at a time`), "the run line keeps the ask and the cap");

  // The default is the cap, not the per-run rule: no flag, no wider number.
  assert.ok(
    moduleCommand(["test/alpha.test.js"], { root: dir }).runs[0].args.includes(`--test-concurrency=${cap}`),
    "moduleCommand's own default is not the landing's cap",
  );
});

// THE ARGV HALF. The batches lost this ceiling first (row 1199): a file argument built with path.join(root, file)
// spent the worktree's own path length on every file, so a deep tree pushed the whole line past Windows' 32,767
// CreateProcess ceiling and spawnSync refused the spawn with nothing run. `test:module` had the same shape one tool
// over. Measured on this tree's own root (88 characters): the set used below (lib/jobs.js, 261 files before row
// 1349's hub guard cut it to 185) was 31,352 characters of executable, flags and absolute paths - inside the ceiling
// by 1,415, and 32,918 (refused) six root characters deeper; the tree's widest set (tools/panel-testkit.mjs, 265
// files) was 31,724, over the ceiling five characters deeper. The arguments are repo-relative now with cwd at the
// root, and a set is packed by tools/test-runs.mjs into as many runs as its budget needs.
test("a file argument is relative to the repo root, and every run fits the argv budget", () => {
  const chosen = moduleSet(HERE, "lib/jobs.js");
  assert.ok(!chosen.error, chosen.error);
  assert.ok(chosen.set.length > 150, `lib/jobs.js is a hub, so its set is large (measured ${chosen.set.length})`);
  const command = moduleCommand(chosen.set.map((s) => s.file), { root: HERE });
  assert.equal(command.files.length, chosen.set.length);
  assert.equal(path.resolve(command.cwd), path.resolve(HERE), "the set does not run from the repo root");
  for (const run of command.runs) {
    for (const arg of run.args.filter((a) => a.endsWith(".test.js"))) {
      assert.ok(!path.isAbsolute(arg), `test:module hands node an absolute path: ${arg}`);
    }
    assert.ok(run.argvChars <= ARGV_LIMIT, `a ${run.argvChars}-char argv is over the ${ARGV_LIMIT} budget`);
  }
  assert.equal(command.argvChars, command.runs.reduce((n, r) => n + r.argvChars, 0), "the total is not the runs' total");
});

test("a deep worktree root adds nothing to the command line", () => {
  const files = ["test/alpha.test.js", "test/beta.test.js"];
  const shallow = moduleCommand(files, { root: HERE });
  const deep = moduleCommand(files, { root: path.join(HERE, "0123456789".repeat(40)) });
  assert.ok(deep.cwd.length > 400, "the fixture root is not deep enough to have failed before");
  assert.deepEqual(deep.runs.map((r) => r.args), shallow.runs.map((r) => r.args), "the root's length reached the argv");
  assert.equal(deep.argvChars, shallow.argvChars);
  assert.ok(deep.argvChars < ARGV_LIMIT, `a ${deep.argvChars}-char argv still exceeds the ${ARGV_LIMIT} budget`);
});

test("a set past the budget is packed into more runs, in its own order", () => {
  const files = ["test/wide-one.test.js", "test/wide-two.test.js", "test/wide-three.test.js"];
  const command = moduleCommand(files, { root: HERE, limit: 40 });
  assert.ok(command.runs.length > 1, "a set past the budget stayed in one run");
  assert.deepEqual(command.runs.flatMap((r) => r.files), files, "packing dropped or reordered a file");
  assert.equal(command.files.length, files.length);
  for (const run of command.runs) assert.ok(run.files.length >= 1, "a run was left empty");
});

test("a module run from a deep worktree path starts and reports its argv length", (t) => {
  const shallow = makeTree();
  const base = mkdtempSync(path.join(tmpdir(), "wtgui-module-deep-"));
  const deep = path.join(base, ...Array.from({ length: 6 }, (_, i) => `deep-segment-${i}-0123456789`));
  const dir = makeTree(FILES, deep);
  t.after(() => sweep(shallow, base));
  const near = run(["lib/alpha.js", "--root", shallow]);
  const far = run(["lib/alpha.js", "--root", dir]);
  assert.equal(near.status, 0, `the shallow run exits with its run's status:\n${near.stdout}\n${near.stderr}`);
  assert.equal(far.status, 0, `the deep run starts and passes:\n${far.stdout}\n${far.stderr}`);
  const chars = (out) => Number((out.match(/the set is (\d+) argv chars/) || [])[1]);
  assert.ok(chars(near.stdout) > 0, "the set's argv length is printed");
  assert.equal(chars(far.stdout), chars(near.stdout), "the deep root's length reached the command line");
  assert.match(far.stdout, /in 1 run within 30000, relative paths from the repo root/);
  assert.match(far.stdout, /alpha is one/, "the deep run really ran its tests");
  assert.match(far.stdout, /2 file\(s\), \d+ argv chars, 1 run, .*exit 0/);
});

test("a deliberately tiny budget splits the set into runs instead of failing", (t) => {
  const dir = makeTree(WIDE);
  t.after(() => sweep(dir));
  const r = run(["lib/wide.js", "--root", dir, "--argv-limit", "40"]);
  assert.equal(r.status, 0, `the split set ran and passed:\n${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /lib\/wide\.js: 3 test files name or import it\./);
  assert.match(r.stdout, /the set is \d+ argv chars in 3 runs within 40/);
  assert.match(r.stdout, /run 1\/3: 1 file\(s\), \d+ argv chars/);
  assert.match(r.stdout, /run 3\/3: 1 file\(s\), \d+ argv chars/);
  for (const named of ["wide one ran", "wide two ran", "wide three ran"]) {
    assert.match(r.stdout, new RegExp(named), `${named} did not run`);
  }
  assert.match(r.stdout, /3 file\(s\), \d+ argv chars, 3 runs, .*exit 0/);
});

// THE RECEIPT'S OWN RULE, PROVEN FROM THE OUTSIDE (row 1702). tools/verify-landing.mjs matches every `test-*` script
// in this repository by name and runs it with `node --test`; PR 1769's pre-flight refused because
// `node --test tools/test-module.mjs` called main() with no target and exited 2, and the receipt read that as
// "tools/test-module.mjs FAILS (0 pass, 1 fail)". Each runner now does nothing under the runner's own child, so the
// file passes and the command is never run as a test. These are the real commands, run the way the receipt runs them.
test("run as a file under node --test, the three runners are inert and pass", () => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  for (const name of ["test-module.mjs", "test-batches.mjs", "test-changed.mjs"]) {
    const r = spawnSync(process.execPath, ["--test", path.join(HERE, "tools", name)], { encoding: "utf8", timeout: 120_000, windowsHide: true, env });
    const text = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 0, `${name} fails when the landing receipt's runner runs it as a test:\n${text}`);
    assert.doesNotMatch(text, /'test failed'/, `${name} was read as a failing test:\n${text}`);
    // Inert: no batch, no gate and no module set started under the runner.
    assert.doesNotMatch(text, /test:batch\d|test:changed - |test:module - /, `${name} did work under the test runner:\n${text}`);
  }
});
