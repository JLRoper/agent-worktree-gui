// The version gate has two policies now, and this file pins the line between them by running the shipped hook and
// the shipped tool in a real repository with a real bare remote.
//
//   a push to a work branch  -> `check --advise`: prints the comparison, the commits the branch adds and the level it
//                              would suggest, and PASSES. The number is decided at the landing: npm run land:pr reads
//                              the branch against the base at merge time and writes the next free number into it
//                              before the merge (tools/land-pr.mjs landingBump), and docs/versioning.md is the scale.
//   a push to the base       -> `check`, strict: a number that is not above the base's is refused, and the refusal
//                              names both numbers. Every refusal the hook had before is still there.
//   the limit of the advice  -> `check --advise` cannot be used to pass a branch whose base cannot be resolved: it
//                              still refuses ("nothing was compared"), because a gate that cannot say what it
//                              measured has passed nothing.
//
// The hook is the shipped `.githooks/pre-push`, wired with core.hooksPath exactly as `npm run hooks:install` does,
// so the ref-by-ref split under test is the file that runs on every push, not a copy of its logic.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GIT_TEST_ENV, ROOT, configureRepo, fixtureGitArgs, git } from "../tools/panel-testkit.mjs";

const CR = String.fromCharCode(13);
const LF = String.fromCharCode(10);

// A tracked file as it is in the repository: the checkout on this host is CRLF, the blob is not, and a fixture must
// carry the blob or the hook would be shipped with CRLF shebang lines.
const shipped = (rel) => readFileSync(path.join(ROOT, rel), "utf8").split(CR + LF).join(LF);

function write(root, rel, text) {
  const p = path.join(root, rel);
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, text, "utf8");
}

// A repository on main at 2.0.0 with the tool and the hook already tracked and pushed, which is the state a branch
// is cut from.
function sandbox() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-vgate-"));
  const work = path.join(dir, "work");
  const remote = path.join(dir, "remote.git");
  mkdirSync(work, { recursive: true });
  git(dir, ["init", "-q", "--bare", "-b", "main", remote]);
  git(work, ["init", "-q", "-b", "main"]);
  configureRepo(work);
  git(work, ["config", "core.autocrlf", "false"]);
  for (const f of ["version.mjs", "version-number.mjs", "release-history.mjs"]) write(work, `tools/${f}`, shipped(`tools/${f}`));
  write(work, ".githooks/pre-push", shipped(".githooks/pre-push"));
  chmodSync(path.join(work, ".githooks", "pre-push"), 0o755);
  write(work, "package.json", `{\n  "name": "sandbox",\n  "version": "2.0.0",\n  "private": true\n}\n`);
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "Add the manifest, the tool and the hook the gate needs"]);
  git(work, ["remote", "add", "origin", remote.split(path.sep).join("/")]);
  git(work, ["push", "-q", "-u", "origin", "main"]);
  git(work, ["config", "core.hooksPath", ".githooks"]);
  return { dir, work, remote, done: () => rmSync(dir, { recursive: true, force: true }) };
}

function commit(work, rel, text, subject) {
  write(work, rel, text);
  git(work, ["add", "--", rel]);
  git(work, ["commit", "-q", "-m", subject]);
}

function check(work, args = []) {
  const r = spawnSync(process.execPath, [path.join(work, "tools", "version.mjs"), "check", ...args], {
    cwd: work,
    encoding: "utf8",
    env: { ...GIT_TEST_ENV, VERSION_NO_GH: "1" },
    windowsHide: true,
  });
  return { status: r.status, text: `${r.stdout || ""}${r.stderr || ""}` };
}

// A push the way a worker makes it, through the installed hook. The fixture's git is isolated from this host's
// ignore file, and a failure is an answer here rather than an exception.
function push(work, args) {
  const r = spawnSync("git", ["-C", work, ...fixtureGitArgs(), "push", ...args], {
    encoding: "utf8",
    env: GIT_TEST_ENV,
    windowsHide: true,
  });
  return { status: r.status, text: `${r.stdout || ""}${r.stderr || ""}` };
}

test("a work-branch push is advised and passes; a base push still refuses, naming both numbers", () => {
  const box = sandbox();
  try {
    const { work } = box;

    // ---- a branch cut from main, one doc commit, no version edit ----
    git(work, ["checkout", "-q", "-b", "gate-advised"]);
    commit(work, "docs/gate.md", "the gate\n", "docs: describe where the number is enforced");

    const advised = check(work, ["--advise"]);
    assert.equal(advised.status, 0, `the advisory run passes\n${advised.text}`);
    assert.match(advised.text, /version check: advised/);
    assert.match(advised.text, /branch\s+2\.0\.0\s+\(HEAD's package\.json\)/);
    assert.match(advised.text, /base\s+origin\/main\s+2\.0\.0/);
    assert.match(advised.text, /docs: describe where the number is enforced/);
    assert.match(advised.text, /the tool would suggest: patch/);
    assert.match(advised.text, /a PATCH when the two numbers are equal/);

    // The same tree under the strict policy is still refused: the flag is the difference, not the tree.
    const strict = check(work);
    assert.equal(strict.status, 1, `strict still refuses the same tree\n${strict.text}`);
    assert.match(strict.text, /version check: refused/);

    // ---- the shipped hook, handed that branch's ref, prints the advice and lets the push through ----
    const branchPush = push(work, ["origin", "gate-advised"]);
    assert.equal(branchPush.status, 0, `the branch push passes\n${branchPush.text}`);
    assert.match(branchPush.text, /version check: advised/);
    assert.match(branchPush.text, /the tool would suggest: patch/);
    assert.match(
      git(work, ["ls-remote", "origin", "refs/heads/gate-advised"]),
      /refs\/heads\/gate-advised/,
      "the remote carries the branch the hook allowed",
    );

    // ---- a push to main whose number is the remote's own is still refused, and names both numbers ----
    git(work, ["checkout", "-q", "main"]);
    commit(work, "docs/more.md", "one more\n", "docs: one more note on the gate");
    const remoteMainBefore = git(work, ["rev-parse", "origin/main"]);
    const basePush = push(work, ["origin", "main"]);
    assert.notEqual(basePush.status, 0, `the base push is refused\n${basePush.text}`);
    assert.match(basePush.text, /pre-push: refused - a push to the base/);
    assert.match(basePush.text, /version check: refused/);
    assert.match(basePush.text, /branch\s+2\.0\.0/);
    assert.match(basePush.text, /base\s+origin\/main\s+2\.0\.0/);
    assert.match(basePush.text, /no version bump/);
    assert.equal(git(work, ["rev-parse", "origin/main"]), remoteMainBefore, "the remote main did not move");
  } finally {
    box.done();
  }
});

test("--advise still refuses when it cannot compare the branch with a base", () => {
  const box = sandbox();
  try {
    git(box.work, ["checkout", "-q", "-b", "gate-no-base"]);
    commit(box.work, "docs/gate.md", "the gate\n", "docs: describe where the number is enforced");
    const unreadable = check(box.work, ["--advise", "--base", "no-such-ref"]);
    assert.equal(unreadable.status, 1, `an unreadable base must not pass\n${unreadable.text}`);
    assert.match(unreadable.text, /nothing was compared/);
  } finally {
    box.done();
  }
});
