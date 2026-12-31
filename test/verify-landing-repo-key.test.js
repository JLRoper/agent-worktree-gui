// THE REPOSITORY THE PR IS READ FROM, WHEN THE RUN IS NOT STANDING IN IT (queue row 1735).
//
// The defect: `verify:landing` honoured `--repo` and `--repo-key` for the RECEIPT's key and for the git reads, but not
// for the PR READ. `gh pr view` resolves against the directory it runs in, so a run started from the panel checkout
// verified agent-worktree-gui#86 and #37 while the brief named IA/n8n-workflow, and wrote two RED receipts against
// unrelated pull requests; it read the right PR only when run from inside the target checkout.
//
// The rule this file pins, in both of the shapes the brief allows:
//   1. the named repository IS READ: the PR read runs in the checkout being verified, and `--repo-key` is handed to the
//      host as `--repo`, so the receipt that comes back is keyed to the repository the brief named;
//   2. a read that comes back naming ANOTHER repository is REFUSED by name, with both repositories in the sentence,
//      rather than written as a red (or a green) about the wrong PR;
//   3. a `--repo-key` that disagrees with the checkout's own origin is refused the same way, because every file this
//      tool compares comes from the checkout.
//
// The host is a function, not `gh`: the point is which repository the tool asked for and what it does with an answer
// that names another one, and a real host would make that a network test.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readReceipt } from "../lib/landing-receipt.js";
import { verifyLanding } from "../tools/verify-landing.mjs";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const PR_NUMBER = 4242;
const NAMED_REPO = "IA/n8n-workflow";
const OTHER_REPO = "IA/ai-pipeline-gui";
const TOUCHED = ["lib/thing.js", "test/new.test.js"];

/**
 * A real origin, a real main and a real landing: the branch `pr` changes one source file and adds one test, and
 * `land()` merges it with `--no-ff` and publishes main, exactly as a landing does. Small on purpose - this file is
 * about WHICH repository was read, so the content proof only has to be able to come out green.
 */
function fixture(name) {
  const dir = mkdtempSync(path.join(os.tmpdir(), `wag-verify-repo-${name}-`));
  const origin = path.join(dir, "origin.git");
  const repo = path.join(dir, "repo");
  git(dir, "init", "-q", "--bare", origin);
  git(dir, "init", "-q", repo);
  configureRepo(repo);
  git(repo, "config", "core.autocrlf", "false");
  const write = (rel, text) => {
    mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    writeFileSync(path.join(repo, rel), text, "utf8");
  };
  write("test/pass.test.js", "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('one', () => assert.equal(1, 1));\n");
  write("lib/thing.js", "export const thing = 'v1';\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "base");
  git(repo, "branch", "-M", "main");
  git(repo, "remote", "add", "origin", origin);
  git(repo, "push", "-q", "origin", "main:main");
  git(repo, "fetch", "-q", "origin");

  git(repo, "checkout", "-q", "-b", "pr");
  write("test/new.test.js", "import assert from 'node:assert/strict';\nimport test from 'node:test';\ntest('the new one', () => assert.equal(1, 1));\n");
  write("lib/thing.js", "export const thing = 'v2';\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "the change under test");
  const tip = git(repo, "rev-parse", "HEAD");

  return {
    dir,
    repo,
    origin,
    tip,
    land() {
      git(repo, "checkout", "-q", "main");
      git(repo, "merge", "-q", "--no-ff", "pr", "-m", `Merge pull request #${PR_NUMBER}`);
      const merge = git(repo, "rev-parse", "HEAD");
      git(repo, "push", "-q", "origin", "main:main");
      git(repo, "fetch", "-q", "origin");
      return merge;
    },
    done() {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

/** The record a host answers for the pull request, named for the repository it was asked about. */
const record = (box, merge, repoName) => ({
  number: PR_NUMBER,
  url: `https://git.sefl.com/projects/${repoName.split("/")[0]}/repos/${repoName.split("/")[1]}/pull-requests/${PR_NUMBER}`,
  repo: repoName,
  state: "MERGED",
  mergeCommit: { oid: merge },
  baseRefName: "main",
  headRefName: "pr",
  headRefOid: box.tip,
  files: TOUCHED.map((p) => ({ path: p })),
});

/**
 * A stand-in host that behaves like `gh`: it answers for the repository it was TOLD (`--repo`), else for the one it
 * believes it is standing in (`fallbackRepo`), and it records every call so the test can prove which directory and
 * which repository the tool asked for.
 */
function standIn({ box, merge, fallbackRepo, honourFlag = true, seen = [] }) {
  return (args, ctx) => {
    seen.push({ args, cwd: ctx && ctx.cwd });
    const at = args.indexOf("--repo");
    const named = at >= 0 ? args[at + 1] : null;
    const answered = honourFlag && named ? named : fallbackRepo;
    return JSON.stringify(record(box, merge, answered));
  };
}

test("the PR read runs in the named checkout and asks for the named repository, and the receipt is keyed to it", () => {
  const box = fixture("named");
  try {
    const merge = box.land();
    const stateDir = path.join(box.dir, "state");
    const seen = [];
    const result = verifyLanding({
      repo: box.repo,
      pr: PR_NUMBER,
      gh: standIn({ box, merge, fallbackRepo: "JLRoper/agent-worktree-gui", seen }),
      stateDir,
      repoKey: NAMED_REPO,
      fetch: true,
      phase: "post",
      timeoutS: 90,
      budgetS: 300,
    });
    assert.equal(result.code, 0, `the named repository was read and the proof is green: ${JSON.stringify(result.receipt && result.receipt.reds)} ${result.error || ""}`);
    // WHICH REPOSITORY AND WHICH DIRECTORY: `--repo` carries the flag, and the read runs in the checkout being verified.
    assert.equal(seen.length, 1, "one PR read");
    assert.ok(seen[0].args.includes("--repo"), `the read asks for a repository: ${seen[0].args.join(" ")}`);
    assert.equal(seen[0].args[seen[0].args.indexOf("--repo") + 1], NAMED_REPO);
    assert.equal(seen[0].cwd, box.repo, "the host runs in the checkout being verified, not in the caller's directory");
    // AND THE RECEIPT IS THE NAMED REPOSITORY'S, not the one the caller happened to be standing in.
    assert.equal(result.receipt.repo, NAMED_REPO);
    assert.match(String(result.path).replace(/\\/g, "/"), /pr-4242-ia-n8n-workflow\.json$/);
    assert.equal(readReceipt(stateDir, PR_NUMBER, NAMED_REPO).ok, true);
    assert.equal(readReceipt(stateDir, PR_NUMBER, "JLRoper/agent-worktree-gui"), null, "nothing was keyed to the checkout the run was started from");
  } finally {
    box.done();
  }
});

test("a read that answers for another repository is refused by name, with both repositories in the sentence", () => {
  const box = fixture("mismatch");
  try {
    const merge = box.land();
    const stateDir = path.join(box.dir, "state");
    // A host that ignores `--repo` and answers for the repository it believes it is standing in - the shape that wrote
    // two RED receipts against agent-worktree-gui#86 and #37 while the brief named IA/n8n-workflow.
    const result = verifyLanding({
      repo: box.repo,
      pr: PR_NUMBER,
      gh: standIn({ box, merge, fallbackRepo: "JLRoper/agent-worktree-gui", honourFlag: false }),
      stateDir,
      repoKey: NAMED_REPO,
      fetch: true,
      phase: "post",
      timeoutS: 90,
      budgetS: 300,
    });
    assert.equal(result.code, 2, "nothing could be judged, so it exits 2 rather than reddening the wrong repository");
    assert.equal(result.receipt, null, "no receipt is written for a repository that was never read");
    assert.match(String(result.error), /JLRoper\/agent-worktree-gui/);
    assert.match(String(result.error), /IA\/n8n-workflow/);
    assert.match(String(result.error), /--repo-key JLRoper\/agent-worktree-gui/, "the refusal names the flag that settles it");
    assert.match(String(result.error), /--repo <path>/, "and the checkout that would read the named repository");
    assert.equal(readReceipt(stateDir, PR_NUMBER, NAMED_REPO), null);
    assert.equal(readReceipt(stateDir, PR_NUMBER, "JLRoper/agent-worktree-gui"), null);
  } finally {
    box.done();
  }
});

test("a --repo-key that disagrees with the checkout's origin is refused by name, before anything is read", () => {
  const box = fixture("origin");
  try {
    box.land();
    const stateDir = path.join(box.dir, "state");
    // The checkout really is IA/n8n-workflow (its origin says so), and the caller asked for another repository's
    // receipt: the files this tool compares would come from IA/n8n-workflow and the receipt would be keyed elsewhere.
    git(box.repo, "remote", "set-url", "origin", "https://git.sefl.com/projects/IA/repos/n8n-workflow");
    const seen = [];
    const result = verifyLanding({
      repo: box.repo,
      pr: PR_NUMBER,
      gh: standIn({ box, merge: box.tip, fallbackRepo: OTHER_REPO, seen }),
      stateDir,
      repoKey: OTHER_REPO,
      fetch: true,
      phase: "post",
      timeoutS: 90,
      budgetS: 300,
    });
    assert.equal(result.code, 2);
    assert.equal(seen.length, 0, "nothing was read from the host");
    assert.equal(result.receipt, null);
    assert.match(String(result.error), /--repo-key names IA\/ai-pipeline-gui/);
    assert.match(String(result.error), /is IA\/n8n-workflow \(its origin\)/);
    assert.match(String(result.error), /--repo <path>/, "the refusal says how to run it from the repository it named");
    assert.match(String(result.error), /--repo-key IA\/n8n-workflow/, "and names the key this checkout really is");
  } finally {
    box.done();
  }
});
