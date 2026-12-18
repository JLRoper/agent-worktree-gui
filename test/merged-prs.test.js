// The landing-record read: what it asks GitHub for, how it reads the answer, and how it fails.
//
// The planner's third proof (lib/cleanup-plan.js rule 8b) rests on this module, so the read has to be pinned without a
// network: a fake `exec` answers the exact argv the panel would run, and the cache is counted rather than timed.
//
// What is pinned, each one a way the proof could read as landed when it is not:
//
//   1. the slug comes from the project's recorded prRepo, or from a GitHub remote URL, and a non-GitHub project has no
//      landing record at all (no gh call, no throw);
//   2. the read is PAGED and the filter keeps MERGED pull requests only (a closed-but-unmerged PR never enters the
//      set), with the head ref and the head sha travelling together;
//   3. a branch name used by two pull requests cites the NEWER number;
//   4. a failed read is an answer, not an exception, and it is NOT cached: the next plan must try again;
//   5. one plan costs one read: the second call inside the window asks nothing, and a window that has passed asks
//      again.
import assert from "node:assert/strict";
import test from "node:test";

import {
  MERGED_PR_PAGE_SIZE,
  clearMergedPrCache,
  mergedPrsFor,
  parseMergedPrs,
  readMergedPrs,
  repoSlugOf,
} from "../lib/merged-prs.js";

const PROJECT = { name: "demo", path: "/repos/demo", prRepo: "JLRoper/agent-worktree-gui" };

test("the slug comes from prRepo, else a GitHub remote URL, and never from a non-GitHub host", () => {
  assert.equal(repoSlugOf(PROJECT), "JLRoper/agent-worktree-gui");
  assert.equal(repoSlugOf({ remoteUrl: "git@github.com:JLRoper/demo.git" }), "JLRoper/demo");
  assert.equal(repoSlugOf({ remoteUrl: "https://github.com/JLRoper/demo" }), "JLRoper/demo");
  assert.equal(repoSlugOf({ remoteUrl: "ssh://git@github.com/JLRoper/demo.git" }), "JLRoper/demo");
  assert.equal(repoSlugOf({ remoteUrl: "git@git.sefl.com:IT/menu.git" }), "");
  assert.equal(repoSlugOf({}), "");
});

test("the read is paged, asks for MERGED pull requests only, and carries the head ref with its sha", async () => {
  let asked = null;
  const exec = async (bin, args, opts) => {
    asked = { bin, args, opts };
    return { stdout: `1297\twtgui/squashed\t${"d".repeat(40)}\n` };
  };
  const out = await readMergedPrs({ project: PROJECT, exec });
  assert.equal(out.ok, true);
  assert.equal(out.answered, true);
  assert.equal(out.prs, 1);
  assert.deepEqual(out.byBranch.get("wtgui/squashed"), { number: 1297, head: "d".repeat(40) });
  assert.equal(asked.bin, "gh");
  assert.equal(asked.args[0], "api");
  assert.equal(asked.args[1], "--paginate");
  assert.match(asked.args[2], new RegExp(`^repos/JLRoper/agent-worktree-gui/pulls\\?state=closed&per_page=${MERGED_PR_PAGE_SIZE}$`));
  // The filter is part of the read: without it a CLOSED pull request would enter the landing record.
  assert.match(asked.args[4], /merged_at/);
  assert.match(asked.args[4], /head\.ref/);
  assert.match(asked.args[4], /head\.sha/);
});

test("a branch name used twice cites the newer pull request", () => {
  const { byBranch, prs } = parseMergedPrs(["1200\twtgui/x\tabc", "1297\twtgui/x\tdef", "1300\tother\tghi", "", "not a row"].join("\n"));
  assert.equal(prs, 3, "only well-formed rows count, and an unmerged row never reaches this parser");
  assert.deepEqual(byBranch.get("wtgui/x"), { number: 1297, head: "def" });
  assert.equal(byBranch.get("other").number, 1300);
  assert.equal(byBranch.size, 2);
});

test("a project with no GitHub repository has no landing record: no gh call, no throw", async () => {
  let called = 0;
  const out = await readMergedPrs({
    project: { name: "menu", path: "/repos/menu" },
    exec: async () => {
      called += 1;
      return { stdout: "" };
    },
  });
  assert.equal(called, 0);
  assert.equal(out.ok, false);
  assert.equal(out.answered, false);
  assert.match(out.error, /no GitHub repository/);
  assert.equal(out.byBranch.size, 0);
});

test("a failed read is an answer with its reason, never an exception", async () => {
  const missing = await readMergedPrs({
    project: PROJECT,
    exec: async () => {
      const e = new Error("spawn gh ENOENT");
      e.code = "ENOENT";
      throw e;
    },
  });
  assert.equal(missing.ok, false);
  assert.equal(missing.answered, false);
  assert.match(missing.error, /not on PATH/);

  const refused = await readMergedPrs({
    project: PROJECT,
    exec: async () => {
      const e = new Error("Command failed: gh api");
      e.stderr = "HTTP 404: Not Found (https://api.github.com/repos/JLRoper/gone)\nsecond line";
      throw e;
    },
  });
  assert.equal(refused.answered, false);
  assert.match(refused.error, /HTTP 404/);
  assert.equal(refused.error.includes("\n"), false, "the reason is the first line, not a wall of gh output");
});

test("one plan costs one read: the cache answers the second call, and a passed window asks again", async () => {
  clearMergedPrCache();
  let reads = 0;
  const read = async () => {
    reads += 1;
    return { ok: true, answered: true, repo: "JLRoper/demo", byBranch: new Map([["b", { number: reads, head: "x" }]]), prs: 1, error: "" };
  };
  let clock = 1_000;
  const now = () => clock;
  const first = await mergedPrsFor({ ...PROJECT, prRepo: "JLRoper/demo" }, { read, now });
  const second = await mergedPrsFor({ ...PROJECT, prRepo: "JLRoper/demo" }, { read, now });
  assert.equal(reads, 1, "a 100-tree plan asks once");
  assert.equal(first, second);
  clock += 6 * 60_000;
  await mergedPrsFor({ ...PROJECT, prRepo: "JLRoper/demo" }, { read, now });
  assert.equal(reads, 2, "past the window the landing record is read again");
  clearMergedPrCache();
});

test("a failed read is not cached: the next plan tries the landing record again", async () => {
  clearMergedPrCache();
  let reads = 0;
  const read = async () => {
    reads += 1;
    return reads === 1
      ? { ok: false, answered: false, repo: "JLRoper/demo", byBranch: new Map(), prs: 0, error: "the GitHub read failed" }
      : { ok: true, answered: true, repo: "JLRoper/demo", byBranch: new Map([["b", { number: 1, head: "x" }]]), prs: 1, error: "" };
  };
  const now = () => 5_000;
  const project = { ...PROJECT, prRepo: "JLRoper/demo" };
  assert.equal((await mergedPrsFor(project, { read, now })).ok, false);
  assert.equal((await mergedPrsFor(project, { read, now })).ok, true, "a failure must not pin the plan's third proof off");
  assert.equal(reads, 2);
  clearMergedPrCache();
});
