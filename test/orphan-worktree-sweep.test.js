// The orphan sweep: `.worktrees` diffed against `git worktree list --porcelain`, so a directory git no longer knows is
// either taken off the disk or named with the reason it stood.
//
// The defect these pin: a `git worktree remove --force` that failed its final rmdir answered "Permission denied" while
// git had ALREADY dropped the record, and its branch was deleted. Nothing on the panel ever looked at that folder
// again, because the boot sweep reads the removals ledger (lib/worktree-remove.js `recordLeftover`) and a tree that
// never reached the ledger is invisible to it. Measured on this checkout on 2026-12-14: 102 worktrees registered, 128
// directories under `.worktrees`, 27 unknown to git, the oldest 12.7 days old.
//
// Four rules come out of that, and each one is a test here:
//
//   1. an unregistered directory with no branch of its name is a leftover, and it is removed;
//   2. a REGISTERED worktree is never a candidate - the pass is not a second, worse `git worktree prune`;
//   3. an unregistered directory whose branch exists and is NOT merged is reported and kept: the folder may be the
//      only checkout of work nobody has landed;
//   4. a removal refused with Permission denied is retried on the remover's own clock and then REPORTED, with the
//      attempt count and the filesystem's words - never as a silent success.
//
// The fixture is a real repository, and the sweeps run through the panel's own remover (`deleteWorktreeRow`), so a
// guard that lives there is proved here rather than restated.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { orphanSweepLine, sweepOrphanWorktrees } from "../lib/cleanup-run.js";
import { deleteWorktreeRow, readLeftovers } from "../lib/worktree-remove.js";
import { boot, configureRepo, git, post, slash } from "../tools/panel-testkit.mjs";

// Three attempts a few milliseconds apart: the SHAPE of the default (five attempts, 0/2/4/6/8s) is what the code
// uses, and the clock is the only thing this file shortens - no test waits twenty seconds for a holder to let go.
const FAST = [0, 1, 1];
const DENIED = "EPERM: operation not permitted, rmdir";

const roots = [];
test.after(async () => {
  for (const root of roots) await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

/**
 * A repo on `main` with one REGISTERED worktree under `.worktrees`, one empty leftover with no branch, one empty
 * directory whose branch is unmerged, and one content folder that is not a worktree at all.
 */
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "wtgui-orphan-"));
  roots.push(root);
  const repo = path.join(root, "proj");
  await mkdir(repo, { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  await writeFile(path.join(repo, "README.md"), "# test\n", "utf8");
  git(repo, ["add", "."]);
  git(repo, ["commit", "-q", "-m", "init"]);

  // The one tree git knows, and the one this pass must never touch.
  const live = path.join(repo, ".worktrees", "wt-live");
  git(repo, ["worktree", "add", "-q", "-b", "feat/live", live]);

  // An unmerged branch named after a directory that only EXISTS: the folder is empty, the work is not on main.
  git(repo, ["checkout", "-q", "-b", "orphan-unmerged"]);
  await writeFile(path.join(repo, "unmerged.txt"), "nobody has this yet\n", "utf8");
  git(repo, ["add", "unmerged.txt"]);
  git(repo, ["commit", "-q", "-m", "work that main does not have"]);
  git(repo, ["checkout", "-q", "main"]);
  const unmergedSha = git(repo, ["rev-parse", "orphan-unmerged"]);

  const base = path.join(repo, ".worktrees");
  await mkdir(path.join(base, "orphan-nobranch"), { recursive: true });
  await mkdir(path.join(base, "orphan-unmerged"), { recursive: true });
  // Not a worktree: content and no .git entry. This is the shape of `.worktrees/.board-header-shots` on the real
  // checkout, and the pass has no business deleting a folder of somebody's evidence.
  await mkdir(path.join(base, "shots-folder"), { recursive: true });
  await writeFile(path.join(base, "shots-folder", "shot.png"), "not really a png\n", "utf8");

  const project = { name: "proj", path: repo, mainBranch: "main" };
  return { root, repo, live, base, unmergedSha, project, ledger: path.join(root, "state", "worktree-removals.json") };
}

const quiet = { list: () => [], check: () => ({ locked: false }) };

/** The sweep under test, with the panel's own remover and this file's shortened clock. */
const sweep = (f, extra = {}) =>
  sweepOrphanWorktrees({
    projects: [f.project],
    jobs: quiet,
    locks: quiet,
    leftoversFile: f.ledger,
    platform: "linux",
    retryDelays: FAST,
    removeTree: (args) => deleteWorktreeRow({ ...args, retryDelays: FAST }),
    ...extra,
  });

test("an unregistered directory with no branch of that name is removed, and the counts say so", async () => {
  const f = await fixture();
  const orphan = path.join(f.base, "orphan-nobranch");

  const out = await sweep(f);

  assert.equal(out.found, 3, "the three unregistered directories are the candidates");
  assert.deepEqual(out.removed.map(slash), [slash(orphan)], "an empty, branchless leftover is the one that goes");
  assert.equal(existsSync(orphan), false, "the folder is gone");
  assert.match(git(f.repo, ["worktree", "list", "--porcelain"]), /wt-live/, "and git's listing is unchanged for the live tree");
  assert.match(orphanSweepLine(out), /^worktree orphans: 3 found, 1 removed, 2 still standing: /, "one line, with all three counts");
  assert.doesNotMatch(orphanSweepLine(out), /\n/, "the line is one line");
});

test("a registered worktree is never a candidate, and never appears in the answer", async () => {
  const f = await fixture();

  const out = await sweep(f);

  assert.equal(existsSync(f.live), true, "the registered tree is still on disk");
  assert.match(git(f.repo, ["worktree", "list", "--porcelain"]), /wt-live/, "and git still lists it");
  const named = [...out.removed, ...out.standing.map((s) => s.path)].map(slash);
  assert.equal(named.includes(slash(f.live)), false, "a registered tree is not in removed, and not in standing either");
  assert.equal(out.registered, 2, "the read reports what git knows: the primary checkout and the one tree");
  assert.equal(out.onDisk, 4, "and what is on disk");
});

test("an unregistered directory whose branch is unmerged is reported and kept, with the tip that decided", async () => {
  const f = await fixture();
  const kept = path.join(f.base, "orphan-unmerged");

  const out = await sweep(f);

  assert.equal(existsSync(kept), true, "the directory stands: its branch has work main lacks");
  assert.match(git(f.repo, ["branch", "--list", "orphan-unmerged"]), /orphan-unmerged/, "and the branch is untouched");
  assert.equal(git(f.repo, ["rev-parse", "orphan-unmerged"]), f.unmergedSha, "at the commit it was at");
  const stand = out.standing.find((s) => slash(s.path) === slash(kept));
  assert.ok(stand, "it is named among the standing directories");
  assert.match(stand.why, /not merged into main/, "with the reason a reader can act on");
  assert.equal(out.removed.map(slash).includes(slash(kept)), false, "and it was not removed");
});

test("a Permission-denied removal is retried, then reported with its attempt count", async () => {
  const f = await fixture();
  const held = path.join(f.base, "orphan-nobranch");
  let tries = 0;
  // The folder half of the removal, refused every time: this is the holder a real run cannot hold for twenty seconds.
  const removeDir = async () => {
    tries += 1;
    return { ok: false, error: `${DENIED} '${held}'` };
  };

  const out = await sweep(f, {
    removeTree: (args) => deleteWorktreeRow({ ...args, retryDelays: FAST, removeDir }),
  });

  assert.equal(tries, FAST.length, "the refusal was retried on the remover's own clock");
  assert.equal(existsSync(held), true, "the folder is still there");
  const stand = out.standing.find((s) => slash(s.path) === slash(held));
  assert.ok(stand, "the tree that would not come off disk is reported, not silently kept");
  assert.equal(stand.attempts, FAST.length, "with the attempt count");
  assert.match(stand.why, /Permission denied|EPERM/, "and the filesystem's own words");
  assert.equal(readLeftovers(f.ledger).length, 1, "and it is on the ledger, so the next boot tries it again");
});

test("a content folder with no .git entry is reported and kept: it is not a worktree", async () => {
  const f = await fixture();
  const shots = path.join(f.base, "shots-folder");

  const out = await sweep(f);

  assert.equal(existsSync(path.join(shots, "shot.png")), true, "the folder's content is untouched");
  const stand = out.standing.find((s) => slash(s.path) === slash(shots));
  assert.ok(stand, "it is named among the standing directories");
  assert.match(stand.why, /no .git entry/, "with the reason");
});

test("the route runs the same pass without a bounce: a dry run names, an apply removes", async (t) => {
  const f = await fixture();
  const panel = await boot({ config: { scanRoots: [f.root] } });
  t.after(async () => {
    await panel.stop();
  });
  const reloaded = await post(panel.base, "/api/reload", { body: {} });
  assert.equal(reloaded.status, 200, `reload must succeed: ${reloaded.text.slice(0, 200)}`);

  // Created AFTER the boot, so the boot pass cannot have taken it first: this test is about the route.
  const late = path.join(f.base, "orphan-later");
  await mkdir(late, { recursive: true });

  const dry = await post(panel.base, "/api/worktree/sweep-orphans", { body: { project: "proj", dryRun: true } });
  assert.equal(dry.status, 200, `the route must answer: ${dry.text.slice(0, 300)}`);
  assert.equal(dry.json.dryRun, true, "a dry run is the default");
  assert.ok(dry.json.found >= 1, "the dry run found the directory");
  assert.match(dry.json.line, /still standing/, "and its one line carries the counts");
  assert.equal(existsSync(late), true, "a dry run removes nothing");

  const real = await post(panel.base, "/api/worktree/sweep-orphans", { body: { project: "proj", dryRun: false } });
  assert.equal(real.status, 200, `the apply must answer: ${real.text.slice(0, 300)}`);
  assert.equal(existsSync(late), false, "the route removed the leftover without a bounce");
  assert.equal(existsSync(f.live), true, "and the registered worktree is still on disk");
  assert.match(git(f.repo, ["worktree", "list", "--porcelain"]), /wt-live/, "still registered with git");
});
