// A PIPELINE'S STAGE CUT ASKS NO KIND - and a person's SPAWN without one still does.
//
// Row 1147: the KIND guardrail (lib/branch-kind.js `planCut`, "the SPAWN states no KIND") landed on every cut that
// was not pinned to a commit, and the FIRST lane of a fan-out that starts at a pipeline is exactly that cut - it has no
// block base yet, because its cut is what supplies it (lib/task-pipeline-drive.js). So the panel's own
// `Assistant.cutPipelineTree` was refused `kind-missing` and the row was parked before its first lane ran, while every
// LATER lane (pinned to the base) ran. The tool that measures the whole fan-out, tools/verify-pipeline-fanout.mjs, died
// at its first cut for the same reason.
//
// The two halves are proved here, against a real repository, a real `Jobs` and the real `Assistant`:
//
//   1. THE PIPELINE'S OWN CUT: a fan-out's first lane is cut with no base, no round and no KIND, and it SUCCEEDS - the
//      row stays queued, keeps its stage, and carries a tree cut at the repository's tip. The tree records no kind,
//      which is the record a pinned lane cut has always written.
//   2. THE PERSON'S CUT: `Jobs.makeWorktree` with no KIND, no base and no pipeline flag is still refused with the
//      `kind-missing` sentence, so the exemption is the pipeline's and not a hole in the guardrail.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import { fixtureGitArgs } from "../tools/panel-testkit.mjs";
import { Jobs } from "../lib/jobs.js";

const CLOCK = "2026-12-16T12:00:00.000Z";
const EMAIL = ["pipeline", "example.invalid"].join(String.fromCharCode(64));

// A three-stage fan-out whose START is the fork: S1 and S2 are lanes, S3 the aggregate. The block's base is null at the
// first cut, which is the whole point.
const BUNDLE = {
  bundleVersion: 1,
  name: "fanout",
  pipelines: [
    {
      id: "reports",
      title: "Two reports, one aggregate",
      isolation: "per-stage",
      stages: [
        { id: "S1", title: "Write report 1", prompt: "Write reports/S1.md.", artifact: { id: "report-1", path: "reports/S1.md", schema: "report/1", writer: "writer-1" } },
        { id: "S2", title: "Write report 2", prompt: "Write reports/S2.md.", artifact: { id: "report-2", path: "reports/S2.md", schema: "report/1", writer: "writer-2" } },
        { id: "S3", title: "Combine", prompt: "Combine the reports.", artifact: { id: "all", path: "reports/all.md", schema: "report/1", writer: "writer-3" } },
      ],
      gates: [],
      handoffs: [
        { id: "h1", from: "S1", to: "S3", artifact: "report-1", kind: "sequence" },
        { id: "h2", from: "S2", to: "S3", artifact: "report-2", kind: "sequence" },
      ],
    },
  ],
};

function repo(t) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "wag-pipeline-cut-kind-"));
  const dir = path.join(sandbox, "repo");
  mkdirSync(path.join(dir, ".worktrees"), { recursive: true });
  const git = (...args) =>
    execFileSync("git", [...fixtureGitArgs(), "-C", dir, "-c", "user.name=Pipeline Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(dir, "README.md"), "# base\n");
  git("add", "-A");
  git("commit", "-qm", "base");
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  return { dir, git, base: git("rev-parse", "HEAD") };
}

// The panel's own Assistant over the panel's own cutter: `cutPipelineTree` is the method that performs the cut the
// driver asked for, so the proof has to run through it rather than around it.
function panel(t, dir) {
  const logs = path.join(dir, "logs");
  mkdirSync(logs, { recursive: true });
  const bundleFile = path.join(logs, "pipeline-bundle.json");
  writeFileSync(bundleFile, JSON.stringify(BUNDLE));
  const jobs = new Jobs({ config: { apiServer: { url: "http://127.0.0.1:1" }, jobsFile: path.join(logs, "jobs.json"), jobMaxRuntimeSeconds: 60 }, onEvent: () => {}, onLog: () => {} });
  const assistant = new Assistant({
    config: { jobsFile: path.join(logs, "jobs.json"), assistantFile: path.join(logs, "assistant.json"), defaultCwd: dir, pipelineBundleFile: bundleFile },
    jobs: {
      list: () => [],
      firstOfThread: () => null,
      busyFor: () => ({ held: false, where: null, by: [] }),
      modelFor: () => null,
      get: () => null,
      create: async (opts) => ({ id: "job-1", status: "running", ...opts }),
      answerQuestion: async () => ({ ok: true }),
      stop: async () => ({ ok: true }),
      clarify: { state: () => null },
      makeWorktree: (repoDir, prompt, opts) => jobs.makeWorktree(repoDir, prompt, opts),
    },
    getProjects: () => [{ name: "demo", path: dir }],
    getRows: () => [],
    onLog: () => {},
    now: () => Date.parse(CLOCK),
  });
  // The cut is what this file proves; the sweep the cut hands off to would need a spawner.
  assistant.sweepQueues = () => {};
  t.after(() => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
  });
  return { assistant, jobs };
}

test("a fan-out's first lane is cut with no base and no KIND, and the row keeps its stage", async (t) => {
  const r = repo(t);
  const { assistant } = panel(t, r.dir);
  const added = assistant.queueMutate("assistant-1", "add", { title: "the fan-out row", project: "demo" });
  assert.equal(added.ok, true, added.error || "the row must be filed");
  const id = added.task.id;
  const assigned = assistant.queueMutate("assistant-1", "pipeline", { id, pipeline: "reports", stage: "S1" });
  assert.equal(assigned.ok, true, assigned.error || "the row must be put on a stage");

  // THE DRIVER'S OWN REQUEST for a fan-out's first lane: base null, no round, a lane plan with no fork.
  const plans = { fork: null, lanes: ["S1", "S2"], join: "S3" };
  const cut = await assistant.cutPipelineTree("assistant-1", {
    taskId: id,
    pipeline: "reports",
    stage: "S1",
    prompt: "Write reports/S1.md.",
    project: "demo",
    base: null,
    parent: null,
    role: "lane",
    plans,
    stageName: "Write report 1",
    position: 1,
    visit: 1,
  });
  assert.ok(cut && cut.pipelineRun, "the cut writes the row");
  const row = cut;
  assert.equal(row.state, "queued", `the row stays queued, not parked: ${row.reason || ""}`);
  assert.equal(row.pipelineRun.stage, "S1", "and keeps the stage it was cut for");
  const tree = row.pipelineRun.trees.S1;
  assert.ok(tree && tree.path, "the lane has a tree of its own");
  assert.equal(tree.startSha, r.base, "cut at the repository's tip, which is the block's base");
  assert.match(tree.branch, /^wtgui\//, "on a wtgui branch");
  // The record is the pinned lane cut's record: no kind. A stage tree is the pipeline's workspace, not a research or
  // implementation tree, and nothing here may claim one.
  assert.equal(tree.kind, undefined, "the stage's tree records no kind");
  assert.equal(row.pipelineRun.fanout.base, r.base, "and its cut SUPPLIES the block's base");
});

test("a person's cut with no KIND is still refused, and nothing is cut", async (t) => {
  const r = repo(t);
  const { jobs } = panel(t, r.dir);
  await assert.rejects(
    () => jobs.makeWorktree(r.dir, "land the permission card", { project: "demo" }),
    (err) => /the SPAWN states no KIND/.test(String(err && err.message)) && err.code === "kind-missing",
    "an unpinned, unflagged cut is a person's SPAWN and must state a kind",
  );
  const worktrees = execFileSync("git", [...fixtureGitArgs(), "-C", r.dir, "worktree", "list", "--porcelain"], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.startsWith("worktree "));
  assert.equal(worktrees.length, 1, "the refusal cut nothing");
});
