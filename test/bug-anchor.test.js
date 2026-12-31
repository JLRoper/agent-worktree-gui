// THE BUG ANCHOR'S THREE ANSWERS, and the one that must never be guessed: present, moved, gone - or UNANSWERED when
// git could not be asked.
//
// The defect this file pins (queue row 1734, the shape row 1706 landed for the prune runner): `gitInRepo` resolved
// `code: 1` for any error that was not a number. A spawn failure's STRING code (`ENOENT`) therefore became the same
// "1" that `git grep` uses for "no match", and a check run on a machine with no git on PATH answered GONE for a
// snippet that was still in the working tree - the one reading lib/bug-anchor.js's own header refuses ("Reporting
// `gone` because git was missing would delete a finding that is still there"). Three ends now: RAN AND PASSED (exit
// 0), RAN AND FAILED (exit N), COULD NOT RUN (spawn <code>) with no code claimed.
//
// The fixture is a real repository, so the passing readings are the real git's answers; only the failure readings are
// planted, because a machine that runs this suite has git on it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { gitEnd, gitInRepo, recheckAnchor } from "../lib/bug-anchor.js";
import { runLine, RUN_STATE } from "../lib/worktree-prune.js";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const roots = [];
function scratch(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wtgui-bug-anchor-${prefix}-`));
  roots.push(dir);
  return dir;
}
test.after(() => {
  for (const dir of roots) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* a held directory left on disk is the OS's problem, not the suite's */
    }
  }
});

const SNIPPET = "const keepsTheCopy = true;";

/** A repo on main holding `SHELL` (no snippet) and, when asked, `OTHER` - the file a moved snippet is found in. */
function fixture({ snippetElsewhere = true } = {}) {
  const repo = scratch("repo");
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  mkdirSync(path.join(repo, "lib"), { recursive: true });
  writeFileSync(path.join(repo, "lib", "shell.js"), "// the file the bug names, with the snippet gone from it\n");
  if (snippetElsewhere) writeFileSync(path.join(repo, "lib", "other.js"), `${SNIPPET}\n`);
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "the fixture"]);
  return repo;
}

/** Every file under a directory, by relative name and sha256: the "byte-identical before and after" reading. */
function treeHashes(dir) {
  const lines = [];
  const walk = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) walk(full);
      else lines.push(`${path.relative(dir, full).replace(/\\/g, "/")}:${createHash("sha256").update(readFileSync(full)).digest("hex")}`);
    }
  };
  walk(dir);
  return lines.sort().join("\n");
}

const anchor = (over = {}) => ({ file: "lib/shell.js", snippet: SNIPPET, commit: "", ...over });

/** The real gitInRepo, except `grep`, which answers what the test plants - the shape a missing binary produces. */
const plantGrep = (answer) => async (repo, args) => (args[0] === "grep" ? answer : gitInRepo(repo, args));

test("gitEnd: a missing binary is COULD NOT RUN with no code, exit 3 is RAN AND FAILED, and 0 is RAN AND PASSED", () => {
  const missing = gitEnd({ error: Object.assign(new Error("spawn git ENOENT"), { code: "ENOENT", errno: -4058 }), args: ["grep", "-F", "x"] });
  assert.equal(missing.state, RUN_STATE.COULD_NOT_RUN);
  assert.equal(missing.code, null, "a command that never started has no exit code");
  assert.equal(missing.spawnError, "ENOENT");
  const missingLine = runLine(missing, { label: "git grep -F -n -I" });
  assert.match(missingLine, /COULD NOT RUN/);
  assert.match(missingLine, /spawn ENOENT/);
  assert.doesNotMatch(missingLine, /exit \d/, `no exit code may be claimed: ${missingLine}`);

  const three = gitEnd({ error: Object.assign(new Error("boom"), { code: 3 }), args: ["grep"] });
  assert.equal(three.state, RUN_STATE.FAILED);
  assert.equal(three.code, 3);
  assert.match(runLine(three), /RAN AND FAILED \(exit 3\)/);

  const pass = gitEnd({ stdout: "hit\n", args: ["grep"] });
  assert.equal(pass.state, RUN_STATE.PASSED);
  assert.equal(pass.code, 0);
  assert.match(runLine(pass), /RAN AND PASSED \(exit 0\)/);
});

test("a git that never started does not answer GONE: the check is unanswered and the entry keeps its state", async () => {
  const repo = fixture();
  const before = treeHashes(repo);
  const out = await recheckAnchor({
    repo,
    anchor: anchor(),
    runGit: plantGrep({ ok: false, code: null, state: RUN_STATE.COULD_NOT_RUN, spawnError: "ENOENT", signal: null, err: "spawn git ENOENT", out: "", label: "git grep" }),
  });
  assert.equal(out.ok, false, "an unanswered check is not a finding about the snippet");
  assert.equal(out.status, 503);
  assert.match(out.error, /COULD NOT RUN/, out.error);
  assert.match(out.error, /spawn ENOENT/);
  assert.doesNotMatch(out.error, /exit \d/, "the old error claimed an exit code it never had");
  assert.match(out.output, /answer: unanswered/);
  assert.doesNotMatch(out.output, /answer: gone/, "the reading that used to delete a live finding");
  assert.equal(treeHashes(repo), before, "the check writes nothing into the working tree");
});

test("a real git failure keeps its real exit code: 3 and 128 are RAN AND FAILED and neither is 'gone'", async () => {
  const repo = fixture();
  for (const code of [3, 128]) {
    const out = await recheckAnchor({
      repo,
      anchor: anchor(),
      runGit: plantGrep({ ok: false, code, state: RUN_STATE.FAILED, spawnError: null, signal: null, err: `fatal: git broke (${code})`, out: "", label: "git grep" }),
    });
    assert.equal(out.ok, false);
    assert.equal(out.status, 503);
    assert.match(out.error, new RegExp(`RAN AND FAILED \\(exit ${code}\\)`), out.error);
    assert.match(out.output, /answer: unanswered/);
    assert.doesNotMatch(out.output, /answer: gone/);
  }
});

test("a passing fixture is byte-identical before and after, and the real exit 1 is still 'gone'", async () => {
  const repo = fixture();
  const before = treeHashes(repo);

  const moved = await recheckAnchor({ repo, anchor: anchor() });
  assert.equal(moved.ok, true, moved.error);
  assert.equal(moved.state, "moved", "the snippet is in lib/other.js, so git grep finds it");
  assert.match(moved.output, /answer: moved/);

  const present = await recheckAnchor({ repo, anchor: anchor({ file: "lib/other.js" }) });
  assert.equal(present.ok, true, present.error);
  assert.equal(present.state, "present");

  const nowhere = await recheckAnchor({ repo, anchor: anchor({ snippet: "const thisSnippetIsInNoFile = 1;" }) });
  assert.equal(nowhere.ok, true, nowhere.error);
  assert.equal(nowhere.state, "gone", "a real exit 1 really is no-match, and it is the only answer that means gone");

  assert.equal(treeHashes(repo), before, "a passing check leaves the fixture byte-identical");
});
