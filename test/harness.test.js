// The harness itself, asserted. If these fail, every other test in this directory is lying.
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import {
  ROOT,
  createVerifier,
  readSource,
  sliceBetween,
  sliceRegion,
  slash,
  startPanel,
  waitFor,
} from "../tools/panel-testkit.mjs";
import { discover, stateOf } from "../tools/verify.mjs";

const pkg = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));

test("the project stays zero-dependency and ESM", () => {
  assert.equal(pkg.type, "module", "server.js and lib/ are ESM");
  assert.deepEqual(pkg.dependencies ?? {}, {}, "no runtime dependencies: the panel runs from a bare clone");
});

test("npm test is a refusal, and the node:test runner is test:full", () => {
  assert.equal(typeof pkg.scripts?.test, "string", "package.json has a test script");
  // `npm test` is the gate a turn meets by habit, and what it must do is REFUSE the suite: the runner moved to
  // test:full (tools/test-guard.mjs states which commands a turn may run instead, and exits 1).
  assert.match(pkg.scripts.test, /tools\/test-guard\.mjs/, "npm test is the guard that refuses the full suite");
  assert.equal(typeof pkg.scripts?.["test:full"], "string", "package.json has test:full, the real suite");
  assert.match(pkg.scripts["test:full"], /node --test/, "the runner is Node's built-in, so no install is needed");
  // A bare `node --test` discovers every matching file under the checkout, including a nested
  // worktree's copy of this suite; scoping the target is what keeps one checkout to one run.
  assert.match(pkg.scripts["test:full"], /test\/\*\.test\.js/, "the target is this project's test directory, not a bare scan");
  // The reaper must be test:full's first step, never a pretest hook: npm runs pretest BEFORE the guard, and the
  // sweep costs ~16 s on this host, which is the whole point of the refusal being immediate.
  assert.equal(pkg.scripts.pretest, undefined, "a pretest hook would spend the reaper's seconds before the refusal");
  assert.match(pkg.scripts["test:full"], /tools\/reap-test-panels\.mjs/, "the suite still reaps leaked test panels first");
});

test("the harness boots a real server and can stop it", async (t) => {
  const panel = await startPanel();
  t.after(() => panel.stop());
  const r = await fetch(`${panel.base}/api/health`);
  assert.equal(r.status, 200);
  const health = await r.json();
  assert.equal(health.ok, true);
  assert.deepEqual(health.projects, [], "the sandbox config scans an empty directory, so there are no projects");
  assert.equal(typeof health.settings.version, "string", "the running build reports its own version");
});

test("shared testkit helpers normalize paths, slice source regions, and track verifier assertions", async () => {
  assert.equal(slash(["C:", "repo", ".worktrees", "wt"].join("\\")), "C:/repo/.worktrees/wt");
  const sample = "// prefix\n// ---- alpha\nconst x = 1;\n// ---- end alpha\n// suffix\n";
  assert.equal(sliceRegion(sample, "alpha").trim(), "const x = 1;");
  assert.equal(sliceBetween(sample, "// ---- alpha", "// ---- end alpha").trim(), "// ---- alpha\nconst x = 1;");
  assert.ok(readSource("package.json").includes('"name"'));
  const v = createVerifier();
  v.ok("passes", true);
  v.check("matches", { a: 1 }, { a: 1 });
  assert.equal(v.checks, 2);
  assert.equal(v.failures, 0);
  assert.equal(await waitFor(() => "ready", { timeoutMs: 200, stepMs: 10 }), "ready");
});

// THE FAMILY'S OWN CONTRACT. A harness that NOTHING runs is a rumour: its red is not evidence of a regression and its
// green is not evidence of a fix, which is exactly how two of them rotted against main for a week while every reader
// assumed somebody was watching. So each one declares what it is on its own header line, and this test holds the
// declaration to something:
//
//   // HARNESS: LIVE GATE        it tracks main, and the repo can run it by NAME — a `verify:*` script in package.json
//   // HARNESS: FROZEN EVIDENCE  it records one commit, that commit is named, and it must NEVER be used as a gate
//
// The runner skips the frozen ones (test/verify-runner.test.js proves the skip against a fixture that would fail if it
// ran). This half is the other direction: a live gate that loses its registration, or its header, fails here — in
// `npm test`, which is the gate somebody actually runs.
test("every declared harness is wired the way its own header says", async () => {
  const pkg = JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8"));
  const commands = Object.values(pkg.scripts ?? {}).join("\n");
  const files = [...discover(path.join(ROOT, "tools")), ...discover(path.join(ROOT, "harness"))];
  const declared = files.map((f) => ({ rel: slash(path.relative(ROOT, f)), state: stateOf(f), file: f })).filter((x) => x.state);

  const live = declared.filter((x) => x.state === "LIVE GATE");
  const frozen = declared.filter((x) => x.state === "FROZEN EVIDENCE");

  // The members this contract was written for, by name. A rename or a dropped header fails here rather than
  // quietly turning a gate back into a rumour - and it is the reason a red from this test cannot be cleared by
  // deleting the offending `HARNESS:` line: the gate is named in package.json, the file and here, three places.
  for (const name of [
    "tools/verify-action-harvest.mjs",
    "tools/verify-restart-line-harvest.mjs",
    "tools/verify-clarify-expired-card.mjs",
    "tools/verify-state-before-app.mjs",
  ]) {
    assert.ok(
      live.some((x) => x.rel === name),
      `${name} must declare \`// HARNESS: LIVE GATE\` in its header — it is the live gate for a rule main still has to keep`,
    );
  }

  for (const x of live) {
    assert.ok(
      commands.includes(x.rel),
      `${x.rel} says LIVE GATE but no package.json script runs it — wire it (npm run verify:<name>), or it is a rumour`,
    );
    assert.match(
      (await readFile(x.file, "utf8")).split(/\n/).slice(0, 40).join("\n"),
      /^\/\/\s*HARNESS:\s*LIVE GATE\b/m,
      `${x.rel} must carry its declaration in the header, where the runner and a reader look for it`,
    );
  }

  for (const x of frozen) {
    const head = (await readFile(x.file, "utf8")).split(/\n/).slice(0, 12).join("\n");
    assert.match(head, /\b[0-9a-f]{7,40}\b/, `${x.rel} says FROZEN EVIDENCE but names no commit it proved`);
    assert.match(head, /\bnever\b/i, `${x.rel} says FROZEN EVIDENCE but does not say it must never be run as a gate`);
  }

  assert.ok(live.length >= 2, `the fleet keeps at least the two live gates this contract exists for; found ${live.length}`);
});

// A HARNESS LINE THAT POINTS AT NOTHING IS WORSE THAN NO LINE. The line is what a reader and a brief writer act on:
// `npm run verify:<subject>` is meant to re-run the measurement, and a `tools/<name>.mjs` it names is meant to be the
// subject. Two tools carried a line naming a `verify:*` entry no manifest defined, so the command a brief quoted
// answered "Missing script" while the file itself looked trustworthy - the declaration outlived the wiring and nothing
// said so. This holds the other direction: it reads every tool's harness line (the SAME header region the runner
// reads: the first 40 lines, a line-leading `//`), resolves each `verify:<name>` through package.json to the file that
// script runs, and requires that file to be on disk. A renamed script, a dropped manifest entry or a script pointing
// at a file that moved fails HERE, at the landing, naming both the tool and the script - not later, in a brief.
test("every harness line names a script that exists, in the manifest and on disk", async () => {
  const scripts = pkg.scripts ?? {};
  const files = [];
  for (const dir of ["tools", "harness"]) {
    const abs = path.join(ROOT, dir);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs).filter((f) => f.endsWith(".mjs")).sort()) {
      files.push({ rel: `${dir}/${name}`, abs: path.join(abs, name) });
    }
  }
  // A scan over an empty or renamed directory would report a clean sweep forever, so the population is asserted too.
  assert.ok(files.length >= 100, `the sweep must read the tool tree; found ${files.length} file(s) under tools/ and harness/`);

  const findings = [];
  let declared = 0;
  for (const f of files) {
    const head = (await readFile(f.abs, "utf8")).split(/\r?\n/).slice(0, 40);
    const line = head.find((l) => /^\s*\/\/\s*HARNESS:/.test(l));
    if (!line) continue;
    declared += 1;
    for (const npmName of line.match(/\bverify:[a-z0-9-]+/g) ?? []) {
      const command = scripts[npmName];
      if (typeof command !== "string") {
        findings.push(`${f.rel} names ${npmName}, which package.json does not define`);
        continue;
      }
      for (const target of String(command).match(/\b(?:tools|harness)\/[A-Za-z0-9._-]+\.mjs/g) ?? []) {
        if (!existsSync(path.join(ROOT, target))) findings.push(`${f.rel} names ${npmName} -> ${target}, which is not on disk`);
      }
    }
    for (const target of line.match(/\b(?:tools|harness)\/[A-Za-z0-9._-]+\.mjs/g) ?? []) {
      if (!existsSync(path.join(ROOT, target))) findings.push(`${f.rel} names ${target}, which is not on disk`);
    }
  }
  assert.ok(declared >= 100, `the sweep found ${declared} harness line(s); a tree with none is a broken scan, not a clean one`);
  assert.deepEqual(findings, [], `a harness line that points at nothing is worse than none:\n  ${findings.join("\n  ")}`);
});
