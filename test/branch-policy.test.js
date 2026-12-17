// The branch-landing policy: per project, and explicit in the run body.
//
// Three facts, each driven rather than read off the source:
//
//   1. a project's own `remoteBranchPolicy` overrides the global one, the global default is local-only, and the
//      value the guard is INSTALLED with is the project's — so a repo that lands by PR (this panel, heroes-js) keeps
//      pushing while every other checkout stays local;
//   2. a worker's run body names the branch its tree was really cut from — read at the cut, not assumed to be main —
//      and says the two different things that follow from it: merge into the parent locally, or push and open a PR
//      when the parent is main/master. A tree nobody can name gets the blanket rule and NO invented parent;
//   3. the panel's own assistant gets none of it: its turn has no directory, so it has no tree to land.
//
// The run body is asserted against a stub Runs API that records what was actually POSTed, because "what the worker
// reads" is the claim, not "what the formatter returns".
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { Jobs } from "../lib/jobs.js";
import { branchLandingLine } from "../lib/branch-policy.js";
import { policyForProject, policyFrom } from "../lib/remote-writes.js";
import { installGuard, guardPaths, commonDirOf } from "../lib/push-guard.js";
import { ROOT, configureRepo, git as runGit } from "../tools/panel-testkit.mjs";

// Off this box's own Hermes install: a run body is what is under test, and reading the developer's real session
// store for its counters is both slow and none of this suite's business. Set before any Jobs is constructed.
process.env.HERMES_HOME = mkdtempSync(path.join(tmpdir(), "wtgui-policy-home-"));
process.env.API_SERVER_KEY = "";

const git = (dir, args) => {
  try {
    return runGit(dir, args);
  } catch (e) {
    throw new Error(`git ${args.join(" ")} failed in ${dir}: ${String((e && e.message) || e)}`);
  }
};
const commit = (dir, message = "work") =>
  git(dir, ["commit", "-q", "--allow-empty", "-m", message]);

const TURNOVER_BRANCH = "20261121_1200_ROPER-186_demo";

// A repo with one commit on `branch`, ready to be cut from. `-b <branch>` is what makes the parent interesting: the
// panel branches from whatever this checkout has checked out, and the whole point is that it is not always main.
function makeRepo(branch = "main") {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-policy-repo-"));
  git(dir, ["init", "-q", "-b", branch]);
  configureRepo(dir);
  writeFileSync(path.join(dir, "README.md"), "# policy sandbox\n");
  git(dir, ["add", "."]);
  commit(dir, "first");
  return dir;
}

// The smallest gateway that accepts a run and records its body.
async function stubGateway() {
  const submitted = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        try {
          submitted.push(JSON.parse(raw || "{}"));
        } catch {
          submitted.push({});
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ run_id: `stub-run-${submitted.length}`, status: "running" }));
      });
      return;
    }
    if (/^\/v1\/runs\/[^/]+\/events$/.test(url.pathname)) {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.write(`event: run.completed\ndata: ${JSON.stringify({ event: "run.completed", output: "done", exit_code: 0 })}\n\n`);
      return res.end();
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ run_id: "stub-run-0", status: "completed" }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    submitted,
    last: () => String(submitted[submitted.length - 1]?.input || ""),
    stop: () =>
      new Promise((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

// A Jobs instance pointed at the stub, with its store in a temp dir. The timers are cleared by `dispose` — the suite
// asserts what was POSTed, it never waits for a run to end.
function makeJobs(dir, url) {
  const jobs = new Jobs({
    config: { apiServer: { url }, jobsFile: path.join(dir, "logs", "jobs.json"), jobMaxRuntimeSeconds: 3600 },
    onEvent: () => {},
    onLog: () => {},
  });
  jobs.dispose = () => {
    for (const j of jobs.jobs.values()) {
      clearTimeout(j.timer);
      clearTimeout(j.persistTimer);
      clearInterval(j.poller);
      clearInterval(j.statsTimer);
      try {
        j.ctrl?.abort();
      } catch {
        /* an aborted stream is the point */
      }
    }
    clearTimeout(jobs.persistTimer);
  };
  return jobs;
}

test("a project's own policy overrides the global, and the global defaults to local-only", async (t) => {
  // The default: a value nobody set, and a value that cannot be read, both mean "the closed one".
  assert.equal(policyFrom(undefined), "local-only", "the global default is local-only");
  assert.equal(policyForProject({}, undefined), "local-only", "a project with no policy of its own inherits local-only");
  assert.equal(policyForProject(null, undefined), "local-only", "no project at all is still local-only");
  // The override, in both directions — this is what keeps a landing repo pushing under a local-only global.
  assert.equal(policyForProject({ name: "agent-worktree-gui", remoteBranchPolicy: "allow" }, "local-only"), "allow");
  assert.equal(policyForProject({ name: "heroes-js", remoteBranchPolicy: "allow" }, "local-only"), "allow");
  assert.equal(policyForProject({ name: "Menu", remoteBranchPolicy: "deny" }, "allow"), "deny");
  // An unreadable per-project value falls back to the global, never to a permissive guess.
  assert.equal(policyForProject({ remoteBranchPolicy: "whatever" }, "deny"), "deny");

  // The enforcement half reads the same value: the guard is installed with the PROJECT's policy, and that is what
  // its own `policy` file says afterwards — the file the hook reads on every push.
  const repo = makeRepo("main");
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-policy-guard-"));
  t.after(() =>
    Promise.all([rmSync(repo, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }), rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })]),
  );
  const project = { name: "heroes-js", path: repo, remote: "github", mainBranch: "main", remoteBranchPolicy: "allow" };
  const out = await installGuard({
    projectPath: repo,
    worktree: repo,
    panelUrl: "http://127.0.0.1:7331",
    policy: policyForProject(project, "local-only"),
  });
  assert.equal(out.ok, true, `the guard installs: ${out.error || ""}`);
  const common = await commonDirOf(repo);
  const policyFile = readFileSync(guardPaths(common).policy, "utf8").trim();
  assert.equal(policyFile, "allow", "the guard's own copy of the policy is the project's, not the global local-only");

  // …and the shipped example declares exactly that shape: a local-only global with these two repos explicitly
  // allowed, because a blanket deny would break their landing path (push a branch, open a PR). config.json is the
  // reader's own file and is untracked; config.example.json is the copy every clone carries.
  const cfg = JSON.parse(readFileSync(path.join(ROOT, "config.example.json"), "utf8"));
  assert.equal(policyFrom(cfg.remoteBranchPolicy), "local-only", "the example's global is local-only");
  for (const name of ["agent-worktree-gui", "heroes-js"]) {
    const entry = (cfg.projects || []).find((p) => p.name === name);
    assert.ok(entry, `the example carries an explicit ${name} entry`);
    assert.equal(entry.remoteBranchPolicy, "allow", `${name} stays allowed to push a branch and open a PR`);
  }
});

test("a worker's run body names the parent its tree was really cut from", async (t) => {
  const stub = await stubGateway();
  const repos = [];
  const dirs = [];
  t.after(async () => {
    await stub.stop();
    for (const d of [...repos, ...dirs]) rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  // 1. A turnover branch: the tree is cut FROM it, so the worker is told to merge back into it locally and not push.
  const turnover = makeRepo("main");
  repos.push(turnover);
  git(turnover, ["checkout", "-q", "-b", TURNOVER_BRANCH]);
  const dirA = mkdtempSync(path.join(tmpdir(), "wtgui-policy-jobs-"));
  dirs.push(dirA);
  const jobsA = makeJobs(dirA, stub.url);
  t.after(() => jobsA.dispose());

  const jobA = await jobsA.create({ prompt: "fix the roll-up in lib/jobs.js", cwd: turnover, existing: false, project: "Menu", kind: "implementation" });
  const bodyA = stub.last();
  assert.equal(jobA.status !== "failed", true, `the run was accepted: ${jobA.error || ""}`);
  assert.match(bodyA, new RegExp("cut from `" + TURNOVER_BRANCH + "`"), `the body names the real parent, not main:\n${bodyA}`);
  assert.match(bodyA, new RegExp("merge it into `" + TURNOVER_BRANCH + "` LOCALLY"), "the body says to merge into the parent locally, as an implementation tree");
  assert.match(bodyA, /This is an implementation tree/, "a child of a turnover branch is research or implementation, and this brief names code");
  assert.doesNotMatch(bodyA, /cut from `main`/, "the parent is read, never assumed to be main");
  assert.doesNotMatch(bodyA, /push it and open a pull request/, "a tree cut from a turnover branch is not told to push and open a PR");

  // The cut is RECORDED, so a later worker in the same tree is told the same parent even though the tree has no
  // upstream and git remembers nothing about where it branched from.
  const treeA = jobA.worktreePath;
  const jobsA2 = makeJobs(dirA, stub.url);
  t.after(() => jobsA2.dispose());
  await jobsA2.create({ prompt: "follow-up in the same tree", cwd: treeA, existing: true, project: "Menu" });
  assert.match(stub.last(), new RegExp(`cut from \`${TURNOVER_BRANCH}\``), `a second run in the tree reads the recorded parent:\n${stub.last()}`);

  // 2. Cut from main with a code brief and no task id: the reader's rule REFUSES it. Implementation is landing work,
  // so it must be cut from its feature's turnover branch; a landing cut that names no key cannot make one.
  git(turnover, ["checkout", "-q", "main"]);
  const jobsB = makeJobs(dirA, stub.url);
  t.after(() => jobsB.dispose());
  const refused = await jobsB.create({ prompt: "fix the landing guard", cwd: turnover, existing: false, project: "agent-worktree-gui", branchPolicy: "allow", remote: "github", kind: "implementation" });
  assert.equal(refused.status, "failed", "the cut refuses rather than putting an implementation at the root");
  assert.match(String(refused.error || ""), /an implementation tree cannot stand at the repository root/, "the refusal says why");
  assert.match(String(refused.error || ""), /KIND turnover/, "and names the container it should cut instead");
  assert.equal(existsSync(path.join(turnover, ".worktrees", String(refused.branch || "never-cut"))), false, "no tree was cut for it");

  // 3. A tree nobody can name (cut by hand, no record, no upstream) gets the blanket rule and NO invented parent.
  const handTree = path.join(turnover, ".worktrees", "by-hand");
  mkdirSync(path.dirname(handTree), { recursive: true });
  git(turnover, ["worktree", "add", "-q", "-b", "by-hand", handTree]);
  const jobsC = makeJobs(dirA, stub.url);
  t.after(() => jobsC.dispose());
  await jobsC.create({ prompt: "work in a hand cut tree", cwd: handTree, existing: true });
  const bodyC = stub.last();
  assert.doesNotMatch(bodyC, /cut from `/, `no parent is invented for a tree that records none:\n${bodyC}`);
  assert.match(bodyC, /LOCAL-ONLY/, "the blanket local-only rule stands instead");
});

// A project that NAMES its turnover branch is cut from it, even when its checkout stands on master. That is the
// defect this case exists for: a plain SPAWN cut from the project checkout's HEAD, so for a repo parked on master the
// parent read master and every worker was briefed to push a new remote branch - which is how children of an
// unpublished turnover branch reached the shared remote.
test("a project's turnover branch is the parent of a tree cut on a master checkout", async (t) => {
  const stub = await stubGateway();
  const repo = makeRepo("master");
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-policy-turnover-"));
  t.after(async () => {
    await stub.stop();
    rmSync(repo, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  // The turnover branch carries one commit master does not, so the start point of the cut is provable.
  git(repo, ["checkout", "-q", "-b", "dmr-7-turnover"]);
  writeFileSync(path.join(repo, "turnover.txt"), "rolled up work\n");
  git(repo, ["add", "."]);
  commit(repo, "turnover work");
  const turnoverTip = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-q", "master"]);

  const jobs = makeJobs(dir, stub.url);
  t.after(() => jobs.dispose());
  const job = await jobs.create({
    prompt: "fix the roll-up in lib/steward.js",
    cwd: repo,
    existing: false,
    project: "Menu",
    kind: "implementation",
    turnoverBranch: "dmr-7-turnover",
    branchPolicy: "allow",
    remote: "origin",
  });
  assert.notEqual(job.status, "failed", `the run was accepted: ${job.error || ""}`);
  const body = stub.last();
  assert.match(body, /cut from `dmr-7-turnover`/, `the turnover branch is the parent:\n${body}`);
  assert.match(body, /This is an implementation tree/, "a code brief makes it implementation, even cut from the turnover branch");
  assert.match(body, /merge it into `dmr-7-turnover` LOCALLY/, "the worker rolls up locally, into the branch it was cut from");
  assert.doesNotMatch(body, /push it and open a pull request|gh pr create/, "and is never told to open one");
  assert.doesNotMatch(body, /cut from `master`/, "the checkout's own branch is not the parent");
  // The cut really started at the turnover tip, and the reader's checkout did not move.
  assert.equal(git(job.worktreePath, ["rev-parse", "HEAD"]), turnoverTip, "the tree starts at the turnover branch's tip");
  assert.equal(git(repo, ["rev-parse", "--abbrev-ref", "HEAD"]), "master", "the checkout is still where the reader left it");
});

// The paragraph's two halves, driven directly: the turnover case reads the same whether the branch is remote-backed
// or local only, and a landing parent may say a new remote branch is permitted ONLY when no turnover branch exists.
test("the turnover parent's paragraph is local-only, remote-backed or not, and main may push only without one", () => {
  const localOnly = branchLandingLine({
    parent: "feature/turnover",
    branch: "wtgui/roll-the-fix-up-a1b2c3",
    turnoverBranch: "feature/turnover",
    policy: "allow",
    remote: "origin",
  });
  assert.match(localOnly, /cut from `feature\/turnover` - this project's turnover branch \(local only\)/);
  assert.match(localOnly, /merging `[^`]+` into `feature\/turnover` LOCALLY and do not push/);
  assert.match(localOnly, /Do not open a pull request/);
  assert.doesNotMatch(localOnly, /push it and open a pull request|gh pr create/);

  const backed = branchLandingLine({
    parent: "feature/turnover",
    branch: "wtgui/roll-the-fix-up-a1b2c3",
    turnoverBranch: "feature/turnover",
    turnoverOnRemote: true,
    policy: "allow",
    remote: "origin",
  });
  assert.match(backed, /this project's turnover branch \(it is remote-backed/, "the remote-backed branch is named, not hidden");
  assert.match(backed, /merging `[^`]+` into `feature\/turnover` LOCALLY and do not push/, "and the instruction is the same one");
  assert.doesNotMatch(backed, /push it and open a pull request|gh pr create/);

  // A landing parent with no turnover branch keeps the push, and says why it is allowed to.
  const plain = branchLandingLine({ parent: "main", branch: "wtgui/x-a1b2c3", policy: "allow", remote: "origin" });
  assert.match(plain, /push it and open a pull request/);
  assert.match(plain, /A new remote branch is permitted here only because this project has no turnover branch configured and there is none on origin/);

  // A landing parent WITH one never says push: the work rolls into the declared branch instead.
  const declared = branchLandingLine({
    parent: "main",
    branch: "wtgui/x-a1b2c3",
    turnoverBranch: "feature/turnover",
    policy: "allow",
    remote: "origin",
  });
  assert.match(declared, /This project's turnover branch is `feature\/turnover`, so do not push a new remote branch/);
  assert.match(declared, /merging `[^`]+` into `feature\/turnover` LOCALLY and do not open a pull request/);
  assert.doesNotMatch(declared, /push it and open a pull request/);
  assert.doesNotMatch(declared, /`git push -u/);
});

// The stage's own case, and the one that was missing: a stage whose declared artifact is a document has nothing to
// land, so its worker is told to commit and report - on a tree cut from main, where the parent's paragraph used to say
// "push it and open a pull request". The paragraph is asserted where a worker READS it: the run body the spy gateway
// received. The ping-pong's drafter pushed a branch and opened PR #607 under the old rendering.
test("a stage whose artifact is not a pull request is local-only: commit and report, no push and no PR", async (t) => {
  const stub = await stubGateway();
  const repo = makeRepo("main");
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-policy-stage-"));
  t.after(async () => {
    await stub.stop();
    rmSync(repo, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const jobs = makeJobs(dir, stub.url);
  t.after(() => jobs.dispose());

  // 1. The same tree, cut from main, for a stage whose artifact IS the pull request: the parent's rule, unchanged.
  const pr = await jobs.create({ prompt: "land the patch", cwd: repo, existing: false, project: "agent-worktree-gui", branchPolicy: "allow", remote: "github", remoteWrite: "pr", kind: "turnover", turnoverBranch: "feature/land-the-patch" });
  assert.notEqual(pr.status, "failed", `the pr stage's cut was accepted: ${pr.error || ""}`);
  assert.equal(pr.status, "running", `the pr stage's worker started: ${JSON.stringify(pr).slice(0, 600)}`);
  for (let i = 0; i < 40 && !stub.last(); i += 1) await new Promise((r) => setTimeout(r, 25));
  const prBody = stub.last();
  assert.match(prBody, /cut from `main`/, `a pr stage keeps the parent's paragraph:\n${prBody}`);
  assert.match(prBody, /push `feature\/land-the-patch` and open the pull request/, "a stage that lands by PR is still told to open one");
  assert.match(prBody, /gh pr create --fill/);

  // 2. The same cut, for a stage that writes a document: local-only, whatever the parent is.
  await jobs.create({ prompt: "write the draft", cwd: repo, existing: false, project: "agent-worktree-gui", branchPolicy: "allow", remote: "github", remoteWrite: "local", kind: "research" });
  const body = stub.last();
  assert.match(body, /This stage's artifact is not a pull request, so this tree is local-only/, `the stage's own case is rendered:\n${body}`);
  assert.match(body, /commit on `[^`]+` and report the commit/, "it is told to commit on the stage branch and report the commit");
  assert.doesNotMatch(body, /gh pr create/, "and never to open a PR");
  assert.doesNotMatch(body, /push it and open a pull request/, "nor to push the branch for one");
  assert.doesNotMatch(body, /cut from `main`/, "the parent is not named — it would not change the answer");

  // 3. A tree nobody can name still gets a true sentence, because the stage's case does not need the parent at all.
  const line = branchLandingLine({ localOnly: true, branch: "wtgui/write-the-draft-a1b2c3", policy: "allow" });
  assert.match(line, /^LANDING: /);
  assert.match(line, /local-only/);
  assert.doesNotMatch(line, /\{\{|\$/, "no placeholders in a sentence a worker has to obey");
});

// THE PARAGRAPH PER KIND. Research releases the work and merges into nothing; implementation is always a child of a
// turnover branch and lands LOCALLY into it; a turnover tree is the feature container and lands by the project's own
// rule. A stage's local-only artifact still wins over every kind.
test("the landing paragraph per kind: research releases, implementation rolls up locally", () => {
  const research = branchLandingLine({ kind: "research", parent: "main", branch: "wtgui/research-a1b2c3", policy: "allow", remote: "origin", mainBranch: "main" });
  assert.match(research, /This is a research tree/);
  assert.match(research, /commit on `wtgui\/research-a1b2c3` and report the commit/);
  assert.match(research, /Do not merge it into any branch, do not push it and do not open a pull request/);
  assert.match(research, /copied out and released/);
  assert.doesNotMatch(research, /merge it into `main`|gh pr create|git push -u/, "a research tree is never told to land");

  const implFromTurnover = branchLandingLine({
    kind: "implementation",
    parent: TURNOVER_BRANCH,
    turnoverBranch: TURNOVER_BRANCH,
    branch: "wtgui/fix-a1b2c3",
    policy: "allow",
  });
  assert.match(implFromTurnover, /This is an implementation tree/);
  assert.match(implFromTurnover, new RegExp(`merge it into \\\`${TURNOVER_BRANCH}\\\` LOCALLY`));
  assert.match(implFromTurnover, /A push from this tree is not part of this landing: it parks on the reader's permission card, one grant covers one push from this tree/);
  assert.doesNotMatch(implFromTurnover, /push it and open a pull request|gh pr create/);

  // Parent is not a turnover branch, but the project has one: the work rolls into THAT branch, never into the parent.
  const implConfigured = branchLandingLine({
    kind: "implementation",
    parent: "feature/some-old-branch",
    turnoverBranch: "feature/turnover",
    branch: "wtgui/fix-a1b2c3",
    policy: "allow",
  });
  assert.match(implConfigured, /This project's turnover branch is `feature\/turnover`/);
  assert.match(implConfigured, /merge it into `feature\/turnover` LOCALLY - do not merge into `feature\/some-old-branch`/);
  assert.doesNotMatch(implConfigured, /push it and open a pull request/);

  // No turnover branch at all: main, and only on the reader's explicit grant.
  const implMain = branchLandingLine({ kind: "implementation", parent: "main", branch: "wtgui/fix-a1b2c3", policy: "allow", mainBranch: "main" });
  assert.match(implMain, /Merge it into `main` LOCALLY only if the reader grants that explicitly/);
  assert.match(implMain, /do not merge into it on your own, and do not push/);
  assert.doesNotMatch(implMain, /push it and open a pull request|gh pr create/);
  // A project that refuses every push says so, and the kind NEVER tells a worker a push would be allowed without a card:
  // the recorded kind outranks the project's controls, so `allow` still parks and `deny` still refuses.
  const implDeny = branchLandingLine({ kind: "implementation", parent: "main", branch: "wtgui/fix-a1b2c3", policy: "deny" });
  assert.match(implDeny, /refuses a push outright \(deny\)/);
  assert.doesNotMatch(implDeny, /parks on the reader's permission card/);
  assert.doesNotMatch(implMain, /Remote writes are allowed for this project/, "an allow policy never reads as a push grant to a local-only kind");

  // A TURNOVER tree is the feature container: it commits, its children merge into it, and IT is the tree that LANDS -
  // so the paragraph reads the project's landing policy. Without a mode it gets the shipped default, pr-only: open the
  // PR and stop, and the row parks on the reviewer with the PR and head sha.
  const container = branchLandingLine({ kind: "turnover", parent: "main", turnoverBranch: "feature/turnover", branch: "feature/turnover", policy: "allow" });
  assert.match(container, /TURNOVER TREE - the feature container/);
  assert.match(container, /research and implementation trees are cut from/);
  assert.match(container, /merges back into it LOCALLY/);
  assert.match(container, /landing policy is PR-ONLY/);
  assert.match(container, /parks on the reviewer with the PR and head sha/);
  assert.doesNotMatch(container, /project's own rule/, "the old sentence that left the landing to a guess is gone");
  assert.doesNotMatch(container, /gh pr create/, "pr-only opens the PR through the house flow, not a gh line on a host that has no GitHub remote");

  // self-merge is the same paragraph with the other sentence: open the PR and land it - with the repository's own
  // land:pr where its package.json has one, else by the authenticated REST merge - then prove the files on main.
  const selfMerge = branchLandingLine({ kind: "turnover", parent: "main", turnoverBranch: "feature/turnover", branch: "feature/turnover", policy: "allow", landing: "self-merge" });
  assert.match(selfMerge, /landing policy is SELF-MERGE/);
  assert.match(selfMerge, /the repository's own `npm run land:pr` script where its package\.json has one/);
  assert.match(selfMerge, /else by the authenticated REST merge as the signed-in user/);
  assert.match(selfMerge, /read back MERGED, and prove the touched files on origin\/main/);
  assert.doesNotMatch(selfMerge, /parks on the reviewer/, "a self-merge project does not park its row on a reviewer");

  // A stage whose artifact is not a pull request wins over the kind: it has nothing to land.
  const stage = branchLandingLine({ kind: "implementation", localOnly: true, branch: "wtgui/stage-a1b2c3" });
  assert.match(stage, /This stage's artifact is not a pull request/);
  assert.doesNotMatch(stage, /implementation tree/);

  // A LIFTED tree is not given its kind's "do not push" paragraph: the reader already said it may land on the remote,
  // so the parent's own case stands (with the policy tail to make it truthful).
  for (const kind of ["research", "implementation"]) {
    const lifted = branchLandingLine({ kind, lifted: true, parent: "main", branch: "wtgui/lifted-a1b2c3", policy: "allow", remote: "origin" });
    assert.match(lifted, /cut from `main` - a landing branch/, `${kind} lifted reads as the parent's case`);
    assert.match(lifted, /Remote writes are allowed for this project/);
    assert.doesNotMatch(lifted, new RegExp(`This is a ${kind} tree`), "a lifted tree is not told to stay local");
  }
});

test("the panel's own assistant is handed no landing paragraph at all", async (t) => {
  const stub = await stubGateway();
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-policy-assistant-"));
  t.after(async () => {
    await stub.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  const jobs = makeJobs(dir, stub.url);
  t.after(() => jobs.dispose());

  // How lib/assistant.js starts its own turn: no worktree, and `anchorCwd: false` because it reads the board rather
  // than working in a directory. There is no tree, so there is nothing to land and nothing to promise.
  await jobs.create({
    prompt: "what is on the board?",
    cwd: dir,
    worktree: false,
    anchorCwd: false,
    preamble: "the board digest rides here",
  });
  const body = stub.last();
  assert.match(body, /the board digest rides here/, "the assistant's own context still rides ahead of its prompt");
  assert.doesNotMatch(body, /LANDING: this worktree/, "no landing paragraph on the assistant's turn");
  assert.doesNotMatch(body, /cut from `/, "nothing about parents on the assistant's turn");
  assert.doesNotMatch(body, /do not \`git push\`/, "no push rule on the assistant's turn");
});
