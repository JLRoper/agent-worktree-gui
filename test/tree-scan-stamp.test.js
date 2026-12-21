// A TREE WHOSE STAMP DID NOT CHANGE IS NOT RE-SCANNED (queue row 1345).
//
// A non-boot pass reads every row at depth "full" (lib/scheduler-passes.js `const depth = boot ? "fast" : "full"`), and
// the full depth's commit facts - merge-base, cherry, the branch reflog, the diff against the base, the commit list -
// are functions of the tree's HEAD ref and its base ref alone. This file pins the stamp those reads are keyed on
// (lib/worktrees.js `treeScanStamp`): the HEAD ref, the tree's own mtime, the base ref's tip and the branch reflog's
// mtime, all read without a git process. When the stamp holds, the commit facts are the ones the last read produced and
// no git process is started for them; the working tree is STILL read with `status`, because a tracked file's edit moves
// neither the tree's mtime nor its HEAD ref and a row that skipped `status` would freeze its dirty count.
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { scanHeldFor, scanWorktree, setChildTracker } from "../lib/scan.js";
import { treeScanStamp } from "../lib/worktrees.js";

const EMAIL = ["scan", "example.invalid"].join(String.fromCharCode(64));

// A child registry that runs the real git and records every process it starts: the scan's own cost on this host is the
// number of CreateProcess calls, which is the thing the stamp exists to reduce.
function countingTracker() {
  const calls = [];
  return {
    calls,
    exec: (scope, cmd, args, opts) =>
      new Promise((resolve, reject) => {
        calls.push(`${cmd} ${args.filter((a) => a !== "-C").slice(0, 2).join(" ")}`);
        execFile(cmd, args, { ...opts, windowsHide: true, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
          if (err) {
            err.stdout = stdout;
            err.stderr = stderr;
            return reject(err);
          }
          resolve({ stdout, stderr });
        });
      }),
  };
}

function repo(t) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "wag-tree-stamp-"));
  const dir = path.join(sandbox, "repo");
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=Stamp Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  execFileSync("git", ["init", "-q", "-b", "main", dir], { stdio: ["ignore", "pipe", "pipe"] });
  writeFileSync(path.join(dir, "seed.txt"), "the trunk\n");
  git("add", "-A");
  git("commit", "-qm", "the trunk");
  git("checkout", "-q", "-b", "feature");
  writeFileSync(path.join(dir, "feature.txt"), "the feature\n");
  git("add", "-A");
  git("commit", "-qm", "the feature's commit");
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  return { dir, git };
}

const CTX = { remoteRef: "main", mainBranch: "main", remote: null, bases: [], liveMinutes: 5, nested: [], parents: [] };

const FACTS = ["verdict", "isAncestor", "cherryPlus", "cherryMinus", "reflogEntries", "branchBase", "everMoved", "ownCommits", "mergedCount", "unmergedCommits", "diffSummary"];

test("the stamp is the tree's own keys, read without a git process", async (t) => {
  const r = repo(t);
  const tracker = countingTracker();
  setChildTracker(tracker);
  t.after(() => setChildTracker(null));
  const stamp = treeScanStamp(r.dir, { bases: ["main"] });
  assert.equal(tracker.calls.length, 0, "the keys are file reads, not a spawn");
  assert.equal(stamp.ok, true);
  assert.equal(stamp.branch, "feature");
  assert.equal(stamp.head, r.git("rev-parse", "feature"), "the HEAD ref, resolved from the git directory");
  assert.equal(stamp.baseShas.main, r.git("rev-parse", "main"), "the base's tip is part of the stamp");
  assert.ok(stamp.mtimeMs > 0, "the tree's own mtime is part of the stamp");
  assert.match(stamp.key, /^[0-9a-f]{40}\|main:/);
});

test("a tree whose stamp did not change is not re-scanned, and an edit it cannot see is still reported", async (t) => {
  const r = repo(t);
  const tracker = countingTracker();
  setChildTracker(tracker);
  t.after(() => setChildTracker(null));

  const first = await scanWorktree(r.dir, CTX, "full");
  const firstCalls = tracker.calls.length;
  assert.ok(firstCalls >= 6, `the full read spends its commit processes (${firstCalls})`);
  assert.equal(first.verdict, "UNMERGED (1 commit)");
  assert.ok(first.scanStamp, "the read stamps itself with the keys it was read at");

  tracker.calls.length = 0;
  const second = await scanWorktree(r.dir, { ...CTX, rowCache: scanHeldFor(first) }, "full");
  const secondCalls = tracker.calls.length;
  assert.ok(secondCalls < firstCalls, `the second read of an unchanged tree spent ${secondCalls} processes against ${firstCalls}`);
  assert.ok(secondCalls <= 2, `only the working-tree read is left: ${tracker.calls.join(" · ")}`);
  for (const field of FACTS) assert.deepEqual(second[field], first[field], `${field} is the fact the last read measured`);
  assert.equal(second.scanStamp, first.scanStamp, "the stamp it was read at");

  // AN EDIT THE STAMP CANNOT SEE IS STILL REPORTED: a directory's mtime does not move when a tracked file's contents do,
  // so the skip is the commit half only and `status` is always read.
  writeFileSync(path.join(r.dir, "feature.txt"), "edited in place\n");
  const edited = await scanWorktree(r.dir, { ...CTX, rowCache: scanHeldFor(second) }, "full");
  assert.equal(edited.dirty, 1, "the working tree is read whatever the stamp says");
  assert.equal(edited.dirtyFiles[0].path, "feature.txt");
  assert.equal(edited.verdict, first.verdict, "and the commit facts are still the held ones");
});

test("a moved HEAD ref is a new stamp, so the commit facts are read again", async (t) => {
  const r = repo(t);
  const tracker = countingTracker();
  setChildTracker(tracker);
  t.after(() => setChildTracker(null));

  const first = await scanWorktree(r.dir, CTX, "full");
  writeFileSync(path.join(r.dir, "second.txt"), "another one\n");
  r.git("add", "-A");
  r.git("commit", "-qm", "a second commit of its own");
  tracker.calls.length = 0;
  const moved = await scanWorktree(r.dir, { ...CTX, rowCache: scanHeldFor(first) }, "full");
  assert.notEqual(moved.scanStamp, first.scanStamp, "a new tip is a new stamp");
  assert.equal(moved.verdict, "UNMERGED (2 commits)", "the new commit is measured, not inherited");
  assert.ok(tracker.calls.length >= 3, `the commit processes came back: ${tracker.calls.join(" · ")}`);
});

test("a held row with no stamp is read in full, so an older store never skips on faith", async (t) => {
  const r = repo(t);
  const tracker = countingTracker();
  setChildTracker(tracker);
  t.after(() => setChildTracker(null));
  const first = await scanWorktree(r.dir, CTX, "full");
  tracker.calls.length = 0;
  const again = await scanWorktree(r.dir, { ...CTX, rowCache: { headFull: first.headFull, lastCommit: first.lastCommit } }, "full");
  assert.equal(again.verdict, first.verdict);
  assert.ok(tracker.calls.length >= 3, "a row that carries no stamp is re-read in full");
});
