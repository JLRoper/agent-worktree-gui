// npm test is a REFUSAL, not a runner. The suite is `npm run test:full`, and it runs only when the row asks for it.
//
// WHY PIN THIS. A guard nobody tests is a suggestion: a later edit can drop a gate from the message, exit 0 by
// accident, or leave the suite wired back into `test`, and every worker's habit goes back to spending a turn's clock
// on 497 node processes. This file holds the four halves apart:
//
//   1. the refusal names every gate a turn may run (test:changed, test:fast, test:batch1..4) and the one command
//      that runs the suite (test:full, or WTGUI_FULL_SUITE=1 npm test);
//   2. `npm test` as a process exits 1, prints that refusal, and starts no test file;
//   3. the opt-in is exactly `1`: an empty value, `0` and `true` refuse;
//   4. package.json's wiring keeps the runner and the reaper under test:full and leaves `npm test` as the guard.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { FULL_ENV, REFUSAL, fullStep, shouldRunFull } from "../tools/test-guard.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));

test("the refusal names every gate a turn may run and the one command that runs the suite", () => {
  for (const name of ["test:changed", "test:fast", "test:batch1", "test:batch2", "test:batch3", "test:batch4"]) {
    assert.ok(REFUSAL.includes(`npm run ${name}`), `the refusal does not name npm run ${name}`);
  }
  assert.match(REFUSAL, /npm run test:full/, "the suite is named as a command, not only as an environment variable");
  assert.match(REFUSAL, new RegExp(`${FULL_ENV}=1 npm test`), "the opt-in is spelled the way a shell needs it");
  assert.match(REFUSAL, /refused/, "the first word says what happened");
});

test("npm test exits 1, prints the refusal and starts no test file", () => {
  const env = { ...process.env };
  delete env[FULL_ENV];
  const started = Date.now();
  const res = spawnSync(process.execPath, [path.join(ROOT, "tools", "test-guard.mjs")], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    timeout: 60_000,
  });
  const seconds = (Date.now() - started) / 1000;
  assert.equal(res.status, 1, `npm test without the opt-in must exit 1; got ${res.status} (${res.signal || "no signal"})`);
  assert.match(String(res.stderr || ""), /npm test refused/);
  assert.match(String(res.stderr || ""), /test:changed/);
  // No runner: node's own reporter prints a "# tests" block, and a suite that started would also be slow. Both
  // halves are checked because the exit code alone cannot tell a refusal from a run that failed early.
  assert.doesNotMatch(String(res.stdout || ""), /^# tests/m, "no test runner started");
  assert.ok(seconds < 60, `the refusal returned in ${seconds}s; it must not wait on the suite`);
});

test("the opt-in is exactly 1", () => {
  assert.equal(shouldRunFull({ [FULL_ENV]: "1" }), true);
  for (const value of [undefined, "", "0", "true", "yes", " 0 "]) {
    assert.equal(shouldRunFull({ [FULL_ENV]: value }), false, `${JSON.stringify(value)} must not opt in`);
  }
});

test("the suite command is delegated to package.json, never restated in the guard", () => {
  const viaNpm = fullStep({ npm_execpath: "C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js" }, "win32");
  assert.equal(viaNpm.cmd, process.execPath, "under npm the CLI runs on this node");
  assert.deepEqual(viaNpm.args.slice(1), ["run", "test:full"], "and the named script is test:full");
  assert.equal(viaNpm.shell, false, "no shell is needed when the CLI path is known");
  const bare = fullStep({}, "linux");
  assert.equal(bare.cmd, "npm", "outside npm the platform's npm is the fallback");
  assert.deepEqual(bare.args, ["run", "test:full"]);
});

test("with the opt-in, the guard runs npm run test:full and passes its exit code through", (t) => {
  // A stub CLI in npm_execpath, so the claim is about the guard's routing, not about a suite run: the guard must
  // ask npm for the named script and hand back whatever it answers.
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-test-guard-stub-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }));
  const stub = path.join(dir, "npm-stub.mjs");
  writeFileSync(stub, 'console.log(`ARGS ${process.argv.slice(2).join(" ")}`);\nprocess.exit(7);\n');
  const env = { ...process.env, [FULL_ENV]: "1", npm_execpath: stub };
  const res = spawnSync(process.execPath, [path.join(ROOT, "tools", "test-guard.mjs")], { cwd: ROOT, env, encoding: "utf8", timeout: 60_000 });
  assert.equal(res.status, 7, `the delegated exit code is the guard's; got ${res.status}`);
  assert.match(String(res.stdout || ""), /ARGS run test:full/, "the guard asked npm for the test:full script");
});

test("package.json keeps the runner and the reaper under test:full, and npm test as the guard", () => {
  assert.match(pkg.scripts.test, /tools\/test-guard\.mjs/, "npm test runs the guard");
  assert.match(pkg.scripts["test:full"], /node --test/, "test:full runs the node:test runner");
  assert.match(pkg.scripts["test:full"], /test\/\*\.test\.js/, "over this project's test files");
  assert.match(pkg.scripts["test:full"], /tools\/reap-test-panels\.mjs/, "the leaked-panel sweep is test:full's first step");
  assert.equal(pkg.scripts.pretest, undefined, "no pretest hook: it would run before the guard and delay every refusal");
});
