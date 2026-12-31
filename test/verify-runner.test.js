// The verification runner, asserted: what it finds, what it runs, and what it calls a failure.
//
// The runner is the one thing every other harness now goes through, so its own mistakes are the loudest: a
// discovery that silently skips a file (a harness nobody runs again), a timeout that reports PASS (a claim that
// was never measured), or a summary that counts the wrong thing. Each is a claim here, driven by three throwaway
// harnesses in a temp directory — the runner's --dir exists for this test, and nothing under tools/ is executed.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { RUN_STATE } from "../lib/worktree-prune.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RUNNER = path.join(ROOT, "tools", "verify.mjs");

/**
 * execFile's callback error as one of the three ends the repo's runners speak (lib/worktree-prune.js's RUN_STATE,
 * queue row 1744). A spawn failure carries a STRING code (`ENOENT`) and NO exit status: reading it as 1 made "the
 * runner failed" true for a tool that never started, and every case below that asserts a failure would have gone
 * green on a broken spawn instead of on the runner's own answer.
 */
function ended(error) {
  if (!error) return { state: RUN_STATE.PASSED, code: 0, spawnError: null };
  if (typeof error.code === "number") return { state: RUN_STATE.FAILED, code: error.code, spawnError: null };
  return { state: RUN_STATE.COULD_NOT_RUN, code: null, spawnError: typeof error.code === "string" ? error.code : null };
}

function run(args, { timeout = 60_000, command = process.execPath } = {}) {
  return new Promise((resolve) => {
    execFile(command, [RUNNER, ...args], { cwd: ROOT, timeout, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ ...ended(error), stdout, stderr });
    });
  });
}

/** The exit a case measured: a real exit is `code`, and the state must say the tool RAN. A spawn failure is
 *  could-not-run with `code: null`, so a broken spawn can never satisfy one of these cases. */
function exited(r, code, message = "") {
  assert.notEqual(r.state, RUN_STATE.COULD_NOT_RUN, `the runner's own process never started (${r.spawnError || "spawn error"})`);
  assert.equal(r.state, code === 0 ? RUN_STATE.PASSED : RUN_STATE.FAILED, `the state for exit ${code}`);
  assert.equal(r.code, code, message);
}

async function fixture({ slow = true } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "wtgui-runner-"));
  const files = {
    "verify-ok.mjs": '// a harness that measures something and agrees\nconsole.log("measured 1 thing");\nprocess.exit(0);\n',
    "verify-bad.mjs": '// a harness whose claim did not hold\nconsole.log("measured 2 things; one was wrong");\nprocess.exit(3);\n',
    "verify-slow.mjs": '// a harness that never finishes\nsetTimeout(() => process.exit(0), 30_000);\n',
    "not-a-harness.mjs": "process.exit(1);\n",
  };
  for (const [name, body] of Object.entries(files)) {
    if (!slow && name === "verify-slow.mjs") continue;
    await writeFile(path.join(dir, name), body, "utf8");
  }
  return dir;
}

// THE THREE ENDS at this file's own window on the tool (queue row 1744): a spawn failure is could-not-run with no
// exit code claimed, so no case that asserts "the runner failed" can be satisfied by a tool that never ran.
test("the test's own runner reads a spawn failure as could-not-run, claiming no exit code", async () => {
  const gone = await run(["--version"], { command: "wtgui-no-such-binary-1744" });
  assert.equal(gone.state, RUN_STATE.COULD_NOT_RUN);
  assert.equal(gone.code, null, "a process that never started has no exit code");
  assert.equal(gone.spawnError, "ENOENT");
  assert.equal(gone.stdout, "");
});

test("--list finds the harnesses and reads each one's own sentence", async (t) => {
  const dir = await fixture();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const r = await run(["--list", "--dir", dir]);
  exited(r, 0, r.stderr);
  assert.match(r.stdout, /verify-ok\.mjs\n {4}a harness that measures something and agrees/);
  assert.match(r.stdout, /verify-bad\.mjs/);
  assert.match(r.stdout, /verify-slow\.mjs/);
  assert.doesNotMatch(r.stdout, /not-a-harness/, "only verify-*.mjs is a harness");
  assert.match(r.stdout, /3 harnesses in/);
});

test("--all runs every harness, passes the ones that pass and fails the one that does not", async (t) => {
  const dir = await fixture({ slow: false });
  t.after(() => rm(dir, { recursive: true, force: true }));
  const r = await run(["--all", "--dir", dir, "--timeout", "20000"]);
  exited(r, 1, "one harness exited 3, so the runner fails");
  assert.match(r.stdout, /PASS {2}.*verify-ok\.mjs/);
  assert.match(r.stdout, /FAIL {2}.*verify-bad\.mjs {2}\d+\.\ds {2}\(exit 3\)/);
  assert.match(r.stdout, /\| measured 2 things; one was wrong/, "a failing harness's own last lines are echoed");
  assert.match(r.stdout, /1\/2 passed, 1 failed/);
});

test("a selector runs one thing, and an unmatched selector is exit 2, not a pass", async (t) => {
  const dir = await fixture();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const one = await run(["--only", "verify-ok", "--dir", dir]);
  exited(one, 0, "verify-ok passes and nothing else ran");
  assert.match(one.stdout, /1\/1 passed/);
  assert.doesNotMatch(one.stdout, /verify-bad/);

  const none = await run(["--only", "nothing-matches-this", "--dir", dir]);
  exited(none, 2, "no harness selected is not a green run");
  assert.match(none.stderr, /no harness matches/);
});

test("a timed-out harness is a TIMEOUT failure, never a pass", async (t) => {
  const dir = await fixture();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const started = Date.now();
  const r = await run(["--only", "verify-slow", "--dir", dir, "--timeout", "600"]);
  exited(r, 1, "the child was killed, so the claim was never measured");
  assert.match(r.stdout, /TIMEOUT {2}.*verify-slow\.mjs/);
  assert.ok(Date.now() - started < 25_000, "the runner killed it instead of waiting for 30s");
});

test("--json is one object a caller can read, with no child output in it", async (t) => {
  const dir = await fixture();
  t.after(() => rm(dir, { recursive: true, force: true }));
  const r = await run(["--only", "verify-ok", "--dir", dir, "--json"]);
  exited(r, 0, r.stderr);
  const payload = JSON.parse(r.stdout);
  assert.equal(payload.ran, 1);
  assert.equal(payload.failed, 0);
  assert.equal(payload.results[0].ok, true);
  assert.equal(payload.results[0].timedOut, false);
  assert.equal(typeof payload.results[0].ms, "number");
});

// A harness whose own header says FROZEN EVIDENCE is a record of one commit, not a claim about main: it is named and
// SKIPPED, and a body that would fail if it ran is the proof that it did not. The fixture is built to fail loudly —
// if the skip ever regresses, this test's own assertion is the thing that goes red, which is the opposite of the
// week-long silence a stale harness used to get.
test("a FROZEN EVIDENCE harness is named and skipped, never run as a gate", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "wtgui-runner-frozen-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, "verify-ok.mjs"), '// a harness that measures something and agrees\nconsole.log("measured 1 thing");\n', "utf8");
  await writeFile(
    path.join(dir, "verify-frozen.mjs"),
    '// HARNESS: FROZEN EVIDENCE — it proved 0123456789abcdef, a tree that no longer exists; never run as a gate\nconsole.log("THIS BODY MUST NOT RUN");\nprocess.exit(1);\n',
    "utf8",
  );

  const r = await run(["--all", "--dir", dir, "--timeout", "20000"]);
  exited(r, 0, `the frozen fixture did not fail the run: ${r.stdout}`);
  assert.match(r.stdout, /FROZEN {2}.*verify-frozen\.mjs/, "the frozen harness is named, not silently dropped");
  assert.doesNotMatch(r.stdout, /THIS BODY MUST NOT RUN/, "a frozen harness's body never executes");
  assert.match(r.stdout, /1\/1 passed/, "it counts as neither a pass nor a failure");
  assert.match(r.stdout, /1 frozen \(not run\): .*verify-frozen\.mjs/);

  const json = await run(["--all", "--dir", dir, "--json"]);
  const payload = JSON.parse(json.stdout);
  assert.equal(payload.frozen.length, 1);
  assert.match(payload.frozen[0], /verify-frozen\.mjs$/);
  assert.equal(payload.ran, 1, "only the live fixture ran");

  // A selector that reaches ONLY frozen artefacts has measured nothing: exit 2, the same as an unmatched selector,
  // rather than a green run. (`--only verify-frozen`, not `--only frozen`: a selector also matches a DIRECTORY's own
  // name, and the fixture folder is called wtgui-runner-frozen-…, so the loose form would pick up the live fixture
  // beside it and measure something after all.)
  const none = await run(["--only", "verify-frozen", "--dir", dir]);
  exited(none, 2);
  assert.match(none.stderr, /FROZEN EVIDENCE/);
});

// Two harnesses that each write a marker and then wait for the OTHER's marker. One at a time the first gives up before
// the second ever starts; only a runner that has both children live at once lets them meet. That makes "runs them in
// parallel" a fact the fixtures prove, not a measurement of how fast the machine happens to be.
function rendezvous(dir, own, peer) {
  return `import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
const here = ${JSON.stringify(dir)};
writeFileSync(path.join(here, ${JSON.stringify(own)}), "");
const until = Date.now() + 5000;
while (!existsSync(path.join(here, ${JSON.stringify(peer)}))) {
  if (Date.now() > until) {
    console.log("the peer never started: these two never ran at the same time");
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, 25));
}
console.log("the peer was running too");
`;
}

test("--jobs starts more than one harness at a time, and keeps the table in discovery order", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "wtgui-runner-jobs-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(path.join(dir, "verify-left.mjs"), rendezvous(dir, "left.marker", "right.marker"), "utf8");
  await writeFile(path.join(dir, "verify-right.mjs"), rendezvous(dir, "right.marker", "left.marker"), "utf8");

  // One at a time: the first lane waits for a marker the second only writes after the first has finished, so it
  // gives up — and that gives-up line is echoed as the failure, never folded into a pass.
  const serial = await run(["--all", "--dir", dir, "--timeout", "20000"]);
  exited(serial, 1, "neither fixture can meet its peer one at a time");
  assert.match(serial.stdout, /1\/2 passed/);
  assert.match(serial.stdout, /\| the peer never started/);

  // Both at once: each is live before either looks, so both meet and pass.
  for (const name of ["left.marker", "right.marker"]) await rm(path.join(dir, name), { force: true });
  const parallel = await run(["--all", "--dir", dir, "--jobs", "2", "--timeout", "20000"]);
  exited(parallel, 0, parallel.stdout);
  assert.match(parallel.stdout, /2\/2 passed/);

  const json = await run(["--all", "--dir", dir, "--jobs", "2", "--json"]);
  exited(json, 0, json.stdout);
  const payload = JSON.parse(json.stdout);
  assert.deepEqual(
    payload.results.map((r) => path.basename(r.name)),
    ["verify-left.mjs", "verify-right.mjs"],
    "the payload is in discovery order however the children finished",
  );
});
