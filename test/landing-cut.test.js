// THE LANDING CUT: a landing task is a TURNOVER tree - the feature container itself - and an implementation never
// stands at the repository root.
//
// The reader's model, restated on 2026-12-01 (docs/tree-kinds.md): the kind is STATED on the line, never derived from
// the brief. A lone turnover is a turnover tree: the row whose work needs no children cuts the feature container
// straight from main, the worker works ON that container, and it lands by pull request. Children may be added later,
// so there is no one-off sub-kind and no shape that forbids a second cut for one key.
//
// What this file pins, one claim per test:
//
//   1. the brief decides NOTHING: a landing brief with no KIND is refused, and the same brief under `KIND turnover`
//      cuts the container while `KIND implementation` at the root is refused;
//   2. a KIND turnover cut with a registered branch key reuses its branch, and two keys both read back from the
//      registry, which accumulates and is never overwritten;
//   3. a KIND turnover cut that names no key is refused by the cut, in the sentence that says why, and nothing is cut;
//   4. a registered turnover branch that has already landed is refused by name: a landed branch is not a container;
//   5. the job record stamps the queue row a SPAWN named.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { openProvingBox } from "../tools/landing-scratch-owner.mjs";
import { planCut } from "../lib/branch-kind.js";
import { Jobs } from "../lib/jobs.js";
import { ParentBook } from "../lib/parents.js";
import { planTurnoverCut, turnoverLookup } from "../lib/project-turnover.js";

const EMAIL = ["landing", "example.invalid"].join(String.fromCharCode(64));
const FIXED_AT = new Date("2026-11-26T18:00:00");

// A real repository on main, with one commit: the cut reads the checkout's own branch, so every cut below is a real
// `git worktree add` rather than a comparison of strings.
//
// THE BOX IS STAMPED AND RETIRED (queue row 1698). `openProvingBox` is the one call: the box names this test's pid,
// host and kit, and the `t` retires it when the test ends however the assertions went. A run killed outright writes no
// stamp-less box for the next sweep to shrug at - it leaves one the sweep can prove dead.
const KIT = "landing-cut.test.js";
function repo(t) {
  const dir = openProvingBox("wag-landing-cut-", { kit: KIT, t });
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=Landing Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Landing Fixture");
  git("config", "user.email", EMAIL);
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "seed.txt"), "the base's own work\n");
  git("add", "-A");
  git("commit", "-qm", "the base's own work");
  return { dir, git };
}

function jobsAt(dir) {
  const jobs = new Jobs({
    config: { apiServer: { url: "http://127.0.0.1:1" }, jobsFile: path.join(dir, "logs", "jobs.json"), jobMaxRuntimeSeconds: 60 },
    onEvent: () => {},
    onLog: () => {},
  });
  jobs.parents = new ParentBook({ file: path.join(dir, "logs", "parents.json"), onLog: () => {} });
  return jobs;
}

// The registry a cut reads and writes: one project record, its list accumulating one entry per key, exactly the
// shape `server.js` `rememberTurnoverBranch` writes.
function registryOf(project) {
  return { projects: [project] };
}

test("1. the brief decides nothing: the KIND is the answer, and only turnover lands at the root", () => {
  // THE SAME LANDING BRIEF, three lines. The brief names merge, push and a version bump; under the old rule that
  // made it implementation and cut - or reused - a container behind the reader's back. Now it decides nothing.
  const brief = "Row #402 is the complete brief. When the work is done, merge the branch locally and do not push.";
  assert.equal(planCut({ parent: "main", mainBranch: "main", brief }).refusal?.code, "kind-missing", "a landing brief with no KIND is refused");
  assert.equal(planCut({ parent: "main", mainBranch: "main", brief, kind: "turnover" }).kind, "turnover", "KIND turnover is the container at the root");
  assert.equal(planCut({ parent: "main", mainBranch: "main", brief, kind: "research" }).kind, "research", "KIND research may stand beside main");
  assert.equal(planCut({ parent: "main", mainBranch: "main", brief, kind: "implementation" }).refusal?.code, "implementation-at-root");
});

test("2. a KIND turnover cut makes its own turnover branch keyed to its task id, and two keys both read back", async (t) => {
  const r = repo(t);
  const jobs = jobsAt(r.dir);
  const project = { name: "demo", mainBranch: "main", turnoverBranches: [], turnoverPolicy: "free" };
  const registry = registryOf(project);
  jobs.turnoverCutFor = (name, key, opts) => planTurnoverCut({ project, key, name: opts?.name || "", at: FIXED_AT, landing: opts?.landing === true });
  jobs.rememberTurnoverFor = async (_name, branch, key) => {
    if (!project.turnoverBranches.some((entry) => entry.branch === branch)) project.turnoverBranches.push({ branch, key });
  };

  const first = await jobs.makeWorktree(r.dir, "land the landing cut", { project: "demo", title: "land the landing cut", turnoverKey: "task 402", statedKind: "turnover", mainBranch: "main" });
  assert.equal(first.kind, "turnover", "the line's word is the tree's kind");
  assert.equal(first.branch, first.container.branch, "the tree IS the container, not a child of one");
  assert.match(first.container.branch, /^20261126_1800_landLandingCut$/, "the branch is the cut's minute and the phrase - a row key drops the TASK half");
  assert.equal(first.parentName, "main", "the container is cut from the project's base");
  assert.equal(r.git("rev-parse", "--verify", "--quiet", `refs/heads/${first.container.branch}`).length, 40, "the branch exists locally");
  assert.equal(existsSync(first.path), true, "the container's tree stands");
  assert.equal(project.turnoverBranches.length, 1, "the cut filed the branch under its key");

  const second = await jobs.makeWorktree(r.dir, "land the other row", { project: "demo", title: "land the other row", turnoverKey: "task 403", statedKind: "turnover", mainBranch: "main" });
  assert.ok(second.container);
  assert.match(second.container.branch, /^20261126_1800_landOtherRow$/, "a second key gets its own branch");
  assert.notEqual(second.container.branch, first.container.branch, "one key never borrows the other's branch");
  assert.equal(project.turnoverBranches.length, 2, "the registry accumulates, one entry per key, never overwritten");
  assert.deepEqual(
    project.turnoverBranches.map((entry) => entry.key).sort(),
    ["task 402", "task 403"],
    "both keys read back",
  );
  assert.equal(turnoverLookup({ registry })("demo", "task 402"), first.container.branch, "the key's own branch resolves");
  assert.equal(turnoverLookup({ registry })("demo", "task 999"), "", "a key with no entry resolves nothing, never another feature's branch");
});

test("3. a KIND turnover cut with no key under one-per-feature asks, and cuts nothing", async (t) => {
  const r = repo(t);
  const jobs = jobsAt(r.dir);
  const asked = [];
  const project = { name: "demo", mainBranch: "main", turnoverBranches: [], turnoverPolicy: "one-per-feature" };
  jobs.turnoverCutFor = (name, key, opts) => planTurnoverCut({ project, key, name: opts?.name || "", at: FIXED_AT, landing: opts?.landing === true });
  jobs.requestTurnoverBranch = async (request) => {
    asked.push(request);
    return { id: "req-500", deadline: null, timeoutSeconds: 300 };
  };
  await assert.rejects(
    () => jobs.makeWorktree(r.dir, "land the change and push it", { project: "demo", title: "land the change and push it", statedKind: "turnover", mainBranch: "main" }),
    (e) => {
      assert.match(String(e.message), /KIND turnover cut/, "the refusal says which kind asked");
      assert.match(String(e.message), /one-per-feature/, "and names the policy that asked");
      assert.match(String(e.message), /permission card \(req-500\)/, "and the card the row parked on");
      return true;
    },
  );
  assert.equal(asked.length, 1, "the one-per-feature question was raised");
  assert.equal(existsSync(path.join(r.dir, ".worktrees")), false, "nothing was cut");
});

test("4. a registered turnover branch that has already landed is refused by name", async (t) => {
  const r = repo(t);
  // A turnover branch with a commit of its own, merged to main, and main then moved PAST it: the exact shape
  // `turnoverLanded` calls dead.
  r.git("checkout", "-q", "-b", "20261120_0900_TASK-500_the_landed_feature");
  writeFileSync(path.join(r.dir, "docs", "landed.txt"), "landed work\n");
  r.git("add", "-A");
  r.git("commit", "-qm", "the feature's landed work");
  r.git("checkout", "-q", "main");
  r.git("merge", "-q", "--no-ff", "-m", "merge the feature", "20261120_0900_TASK-500_the_landed_feature");
  writeFileSync(path.join(r.dir, "docs", "after.txt"), "main moved on\n");
  r.git("add", "-A");
  r.git("commit", "-qm", "main moved on");

  const jobs = jobsAt(r.dir);
  const landed = "20261120_0900_TASK-500_the_landed_feature";
  const project = { name: "demo", mainBranch: "main", turnoverBranches: [{ branch: landed, key: "task 500" }], turnoverPolicy: "free" };
  const registry = registryOf(project);
  jobs.turnoverBranchFor = turnoverLookup({ registry });
  jobs.turnoverCutFor = (name, key, opts) => planTurnoverCut({ project, key, name: opts?.name || "", at: FIXED_AT, landing: opts?.landing === true });

  await assert.rejects(
    () => jobs.makeWorktree(r.dir, "land the next change", { project: "demo", turnoverKey: "task 500", statedKind: "turnover", mainBranch: "main" }),
    (e) => {
      assert.match(String(e.message), new RegExp(landed), "the refusal names the landed branch");
      assert.match(String(e.message), /has already landed on/, "and says it has landed");
      assert.match(String(e.message), /a landed branch is not a container/, "and why it cannot be a parent");
      assert.match(String(e.message), /new task id/, "and the remedy");
      return true;
    },
  );
});

// ---------------------------------------------------------------------------------------------
// 6. an EMPTY container is unused, not landed: main moving past it does not refuse the cut
// ---------------------------------------------------------------------------------------------
//
// Measured 2026-12-03 07:42 (queue row 899, its fourth gate): a KIND turnover cut resolved its container from the
// project's registry, the branch had never been committed to, main had moved past the commit it was cut at - and
// `turnoverLanded`'s two facts (an ancestor of main, main moved on) called it LANDED. "A landed branch is not a
// container" then refused the cut, though the branch carried nothing at all. An empty container is unused.
test("6. a container with no commits of its own is unused, not landed, and the cut stands on it", async (t) => {
  const r = repo(t);
  const empty = "20261126_1800_TASK-501_emptyFeature";
  r.git("branch", empty, "main");
  // Main moves past the empty container: the shape that used to read as a landing.
  writeFileSync(path.join(r.dir, "docs", "after.txt"), "main moved on\n");
  r.git("add", "-A");
  r.git("commit", "-qm", "main moved on");
  assert.equal(r.git("rev-list", "--count", `${empty}..main`), "1", "the container is behind main, and carries nothing");

  const jobs = jobsAt(r.dir);
  const project = { name: "demo", mainBranch: "main", turnoverBranches: [{ branch: empty, key: "task 501" }], turnoverPolicy: "free" };
  const registry = registryOf(project);
  jobs.turnoverBranchFor = turnoverLookup({ registry });
  jobs.turnoverCutFor = (name, key, opts) => planTurnoverCut({ project, key, name: opts?.name || "", at: FIXED_AT, landing: opts?.landing === true });

  const made = await jobs.makeWorktree(r.dir, "carry the empty feature", { project: "demo", title: "carry the empty feature", turnoverKey: "task 501", statedKind: "turnover", mainBranch: "main" });
  assert.equal(made.branch, empty, "the registered container is the tree's branch");
  assert.equal(existsSync(made.path), true, "its tree stands");
  assert.equal(r.git("rev-parse", "--abbrev-ref", "HEAD"), "main", "and the test left the checkout where it found it");
  assert.equal(r.git("rev-list", "--count", `${empty}..main`), "1", "the empty container was not rewritten by the cut");
});

test("7. the job record stamps the queue row a SPAWN named", async (t) => {
  const r = repo(t);
  const jobs = jobsAt(r.dir);
  // The shortest possible run: `anchorCwd: false` keeps the brief and the cwd bare, and the gateway at port 1 refuses
  // the start at once, so the record can be read back without a worker.
  const job = await jobs.create({ prompt: "land the row's work", cwd: r.dir, project: "demo", existing: true, anchorCwd: false, reply: true, queueRow: 402, worktree: false });
  const record = jobs.jobs.get(job.id);
  assert.ok(record, "the cut wrote a job record");
  assert.equal(record.queueRow, 402, "the record stamps the queue row");
});
