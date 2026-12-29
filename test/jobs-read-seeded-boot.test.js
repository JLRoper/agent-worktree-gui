// THE FIRST JOBS READ AFTER A BOUNCE, ON THE WIRE (queue row 1583).
//
// Two claims are proved here against a real booted panel, because both are about the wire and neither is a unit:
//
//   (a) a BOOT-SHAPED STORE answers `/api/jobs` from the seeded cache: the rows ride the read, each one marked `cached`,
//       and when the scan that reads that tree lands the row is REPLACED in place - the count does not move by it and
//       the path is listed once, never twice;
//   (b) `?since=0` DOES NOT REBUILD the list. The panel's read cache keys an answer on path AND query, so before this
//       change `/api/jobs?since=0` was a second key and its first read rebuilt every card (measured 1540 ms against
//       108 ms warm). GET /api/jobs reads no query parameter, so the route is now asked for its held bytes and the
//       answer carries `x-wag-read-cache: hit` - the panel's own word that the handler did not run.
//
// The fixture: one real repo with two real worktrees, plus a tree-cache.json naming those two paths and one that is
// gone. That is exactly what a bounce sees - a list the last successful scan wrote, read before this process has
// scanned anything.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configureRepo, git, startPanel, waitFor } from "../tools/panel-testkit.mjs";

const SEEDED_AT = "2026-12-29T05:59:50.674Z";
const SHA = "a".repeat(40);

function seedTreeCache(dir, repo) {
  const cacheDir = join(dir, "logs", "cache");
  mkdirSync(cacheDir, { recursive: true });
  const trees = [
    { path: join(repo, ".worktrees", "w-0"), branch: "cached/one", project: "alpha", parentBranch: "main", sha: SHA, readAt: SEEDED_AT, name: "w-0" },
    { path: join(repo, ".worktrees", "w-1"), branch: "cached/two", project: "alpha", parentBranch: "main", sha: SHA, readAt: SEEDED_AT, name: "w-1" },
    { path: join(repo, ".worktrees", "gone"), branch: "cached/three", project: "alpha", parentBranch: "main", sha: SHA, readAt: SEEDED_AT, name: "gone" },
  ].map((t) => ({ ...t, path: t.path.replace(/\\/g, "/") }));
  writeFileSync(
    join(cacheDir, "tree-cache.json"),
    JSON.stringify({ version: 1, at: SEEDED_AT, trees, projects: [{ name: "alpha", path: repo.replace(/\\/g, "/"), mainBranch: "main", hasRemote: false }] }),
    "utf8",
  );
  return trees;
}

function fixtureRepo(dir) {
  const repo = join(dir, "repos", "alpha");
  mkdirSync(repo, { recursive: true });
  writeFileSync(join(repo, "README.md"), "alpha\n", "utf8");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "alpha");
  configureRepo(repo);
  git(repo, "worktree", "add", "-q", "-b", "fixture/w-0", join(repo, ".worktrees", "w-0"), "HEAD");
  git(repo, "worktree", "add", "-q", "-b", "fixture/w-1", join(repo, ".worktrees", "w-1"), "HEAD");
  return repo;
}

const readJobs = async (panel, query = "") => {
  const res = await fetch(`${panel.base}/api/jobs${query}`);
  const text = await res.text();
  return { status: res.status, cache: res.headers.get("x-wag-read-cache"), text, body: JSON.parse(text) };
};

test("the first jobs read after a bounce answers from the seeded list, and the scan replaces its row in place", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "jobs-seeded-boot-"));
  const repo = fixtureRepo(dir);
  const seeded = seedTreeCache(dir, repo);
  const panel = await startPanel({ dir });
  t.after(() => panel.stop());

  // (a) THE BOOT-SHAPED ANSWER. Read before the panel has scanned anything: the rows are the ones the last successful
  // scan wrote, and the flag says so. `rows.length === count` is the whole-list invariant: every row the store holds is
  // on the read, which is what lets a waker place a card without a second request for /api/state.
  const first = await readJobs(panel);
  assert.equal(first.status, 200);
  const list = first.body.treeList;
  assert.ok(list, "the jobs read carries the board's list");
  assert.equal(typeof list.count, "number");
  assert.equal(list.rows.length, list.count, "the rows on the read are the rows the list counts");
  assert.equal(list.cached, true, "and the list is the cached one: nothing on this process has scanned yet");
  assert.equal(list.cachedTrees, list.rows.filter((r) => r.cached).length, "the cached count is the rows that say cached");
  for (const entry of seeded) {
    const row = list.rows.find((r) => r.path === entry.path);
    assert.ok(row, `the seeded row ${entry.name} is on the first read, before any scan landed`);
    assert.equal(row.project, "alpha");
    assert.equal(row.cached, true, `${entry.name} is marked cached`);
  }
  // The cached branch is what the last successful scan read, not a verdict this process invented.
  assert.equal(list.rows.find((r) => r.path === seeded[0].path).branch, "cached/one");

  // (b) `?since=0` DOES NOT REBUILD. Asked immediately after the read that filled the cache: the panel answers the
  // bytes it is holding (its own header says so) and the body is the same list, rows and all.
  const since = await readJobs(panel, "?since=0");
  assert.equal(since.status, 200);
  assert.equal(since.cache, "hit", "a query parameter the route does not read cannot cost a rebuild");
  assert.equal(since.text, first.text, "and the held answer is the one just built, rows included");

  // (a continued) THE SCAN LANDS. The pass reads the real worktrees, so the placeholder for w-0 is REPLACED by the row
  // the scan wrote - same project, same path, same store key - and the path is still listed exactly once.
  const replaced = await waitFor(
    async () => {
      const now = await readJobs(panel);
      const row = now.body.treeList.rows.find((r) => r.path === seeded[0].path);
      return row && row.cached === false ? now.body.treeList : false;
    },
    { timeoutMs: 90_000, stepMs: 500, what: "the scan to replace the seeded row for w-0" },
  );
  assert.ok(replaced, "the scan landed and the placeholder row was read");
  const mine = replaced.rows.filter((r) => r.path === seeded[0].path);
  assert.equal(mine.length, 1, "the row was replaced in place, not duplicated");
  assert.equal(mine[0].branch, "fixture/w-0", "and it carries the branch the scan read, not the cached one");
  assert.equal(mine[0].cached, false);
  assert.equal(replaced.rows.length, replaced.count, "the list is still one row per tree");
  assert.ok(replaced.count >= seeded.length, "and no seeded path was dropped by the replace");

  // The list's own flag is the LAST placeholder to clear: the pass reads a project's trees over several passes, so the
  // list stops calling itself the cached one only when the last seeded row has been read. Wait for that rather than
  // asserting it on the same read that replaced the first row - the flag is a statement about the WHOLE list.
  const settled = await waitFor(
    async () => {
      const now = await readJobs(panel);
      return now.body.treeList.cached === false ? now.body.treeList : false;
    },
    { timeoutMs: 90_000, stepMs: 500, what: "the last seeded row to be read, so the list stops calling itself cached" },
  );
  assert.ok(settled, "every seeded row was read and the list stopped calling itself the cached one");
  assert.equal(settled.cachedTrees, 0);
  assert.equal(settled.rows.length, settled.count, "and the list is still one row per tree");
});
