// THE TURNOVER THE BOARD REPORTS IS A FACT IT CHECKS (queue row 1217).
//
// Measured 2026-12-18: GET /api/state reported `20261203_2250_KEY-741984_cleanupTurnoverDrop` as agent-worktree-gui's
// turnoverBranch while `git branch --list` answered nothing for that ref. The board advertised a turnover a SPAWN
// could not cut from, and the old repair (the registry prune) DROPPED the name on its next 300s pass: no sha, no
// reason, and a renamed branch would have been lost with it.
//
// This file pins the three reads the row asks for, in a TEMPORARY REPOSITORY so none of them depends on this machine's
// state:
//
//   1. a live branch is reported as the turnover (the offered list, the first branch, and its sha);
//   2. a deleted branch is reported ABSENT with the sha it used to carry and a reason, and is NOT offered;
//   3. a renamed branch is FOLLOWED to its new name rather than lost - in the state read AND in the config row the
//      next cut reads.
//
// The fixture is a real git repository under os.tmpdir(), configured through the panel's own config, and the reads are
// the panel's own `GET /api/state` from a sandbox booted by tools/panel-testkit.mjs. The pure resolver, the view and
// the tip book are pinned separately first, so a red says which half moved.
//
// BOTH PANELS GO THROUGH boot(). This file starts two sandboxes, and the stop for each is the finally beside it, so a
// throw between a start and its own stop line is the only way a child could be stranded - but the panel-boot gate
// reads call sites, not control flow, and a file calling startPanel() directly is exactly what it cannot see. boot()
// registers every child this file starts in the kit's registry, which after(stopBootedPanels) sweeps, and it unrefs
// the child so a panel nobody reached cannot hold the worker open. The finally stays as the fast path: it frees the
// port and, for the first sandbox, decides when the folder may be read (keep: true) or removed (keep: false).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { reflogRename, resolveTurnoverRefs, turnoverAbsenceLine, turnoverView } from "../lib/turnover-ref.js";
import { TurnoverTips } from "../lib/turnover-tips.js";
import { boot, configureRepo, git, slash, stopBootedPanels, waitForState } from "../tools/panel-testkit.mjs";

// One file-level hook, registered once and never per test: boot()'s registry, swept after the last test.
after(stopBootedPanels);

const AT = "2026-12-18T03:00:00.000Z";
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(40);
const entries = (...pairs) => pairs.map(([branch, key]) => ({ branch, key: key || null }));

// ---- 1. the pure rule: live, absent, renamed ---------------------------------------------------------------
test("a branch that resolves locally or on the remote is live, with the sha the read returned", () => {
  const out = resolveTurnoverRefs({
    entries: entries(["local-one"], ["remote-one"]),
    heads: ["local-one"],
    remoteBranches: ["remote-one"],
    shas: { "local-one": SHA_A, "remote-one": SHA_B },
    at: AT,
  });
  assert.deepEqual(out.offered.map((e) => [e.branch, e.state, e.sha]), [
    ["local-one", "live", SHA_A],
    ["remote-one", "live", SHA_B],
  ]);
  assert.deepEqual(out.absent, []);
  assert.deepEqual(out.tips.set["local-one"], { branch: "local-one", sha: SHA_A, at: AT });
});

test("a deleted branch with a recorded tip is absent with that sha and a reason, and is not offered", () => {
  const out = resolveTurnoverRefs({
    entries: entries(["gone"]),
    heads: ["something-else"],
    remoteBranches: [],
    shas: { "something-else": SHA_C },
    tips: { gone: { branch: "gone", sha: SHA_A, at: AT } },
    at: AT,
  });
  assert.deepEqual(out.offered, []);
  assert.equal(out.absent.length, 1);
  assert.equal(out.absent[0].state, "absent");
  assert.equal(out.absent[0].sha, SHA_A, "the sha the branch used to carry");
  assert.equal(out.absent[0].at, AT);
  assert.match(out.absent[0].reason, /no current branch carries its last recorded tip aaaaaaaaaaaa/);
});

test("a deleted branch the panel never saw live is absent with no sha, and says so", () => {
  const out = resolveTurnoverRefs({ entries: entries(["never-seen"]), heads: [], remoteBranches: [], at: AT });
  assert.equal(out.absent.length, 1);
  assert.equal(out.absent[0].sha, null);
  assert.match(out.absent[0].reason, /no recorded tip/);
});

test("a renamed branch is followed: the tip is the new name's, and the old name is dropped from the book", () => {
  const out = resolveTurnoverRefs({
    entries: entries(["old-name"]),
    heads: ["new-name"],
    remoteBranches: [],
    shas: { "new-name": SHA_A },
    tips: { "old-name": { branch: "old-name", sha: SHA_A, at: AT } },
    at: AT,
  });
  assert.equal(out.renamed.length, 1);
  assert.deepEqual({ from: out.renamed[0].from, to: out.renamed[0].to, sha: out.renamed[0].sha }, { from: "old-name", to: "new-name", sha: SHA_A });
  assert.deepEqual(out.offered.map((e) => [e.branch, e.state]), [["new-name", "renamed"]]);
  assert.deepEqual(out.absent, []);
  assert.deepEqual(out.tips.drop, ["old-name"]);
  assert.deepEqual(out.tips.set["new-name"], { branch: "new-name", sha: SHA_A, at: AT });
});

test("a rename is NOT guessed when two branches carry the recorded tip", () => {
  const out = resolveTurnoverRefs({
    entries: entries(["old-name"]),
    heads: ["copy-a", "copy-b"],
    remoteBranches: [],
    shas: { "copy-a": SHA_A, "copy-b": SHA_A },
    tips: { "old-name": { branch: "old-name", sha: SHA_A, at: AT } },
    at: AT,
  });
  assert.deepEqual(out.renamed, []);
  assert.equal(out.absent.length, 1);
  assert.equal(out.absent[0].sha, SHA_A);
  assert.match(out.absent[0].reason, /2 branches carry its last recorded tip/);
  assert.match(out.absent[0].reason, /copy-a/);
});

test("a reflog-confirmed rename wins over a shared tip the sha cannot tell apart", () => {
  const out = resolveTurnoverRefs({
    entries: entries(["old"]),
    heads: ["copy-a", "copy-b"],
    remoteBranches: [],
    shas: { "copy-a": SHA_A, "copy-b": SHA_A },
    tips: { old: { branch: "old", sha: SHA_A, at: AT } },
    confirmed: { old: "copy-b" },
    at: AT,
  });
  assert.deepEqual(out.renamed.map((r) => [r.from, r.to]), [["old", "copy-b"]]);
  assert.deepEqual(out.absent, []);
});

test("the reflog names the branch git itself recorded the rename onto, and only for a matching old name", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-turnover-reflog-"));
  const repo = path.join(dir, "repo");
  const run = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  try {
    execFileSync("git", ["init", "-q", "-b", "main", repo], { encoding: "utf8" });
    run("config", "user.email", "test@example.invalid");
    run("config", "user.name", "test");
    writeFileSync(path.join(repo, "a.txt"), "a\n");
    run("add", "a.txt");
    run("commit", "-q", "-m", "one");
    run("branch", "old");
    run("branch", "twin", "old");
    run("branch", "-m", "old", "new");
    const gitReader = async (cwd, args) => {
      try {
        return { ok: true, out: execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r\n/g, "\n").trim() };
      } catch (e) {
        return { ok: false, err: String(e.stderr || e.message || "") };
      }
    };
    assert.equal(await reflogRename({ git: gitReader, repo, from: "old", branches: ["twin", "new"] }), "new");
    assert.equal(await reflogRename({ git: gitReader, repo, from: "someone-else", branches: ["twin", "new"] }), "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the comparison is case-insensitive, like every ref name on Windows", () => {
  const out = resolveTurnoverRefs({
    entries: entries(["Feat/Kept"]),
    heads: ["feat/kept"],
    shas: { "feat/kept": SHA_A },
    at: AT,
  });
  assert.equal(out.offered[0].state, "live");
  assert.equal(out.offered[0].branch, "Feat/Kept", "the reader's spelling is what is presented");
});

test("a tip whose sha did not move keeps the time it was first recorded with", () => {
  const out = resolveTurnoverRefs({
    entries: entries(["still-here"]),
    heads: ["still-here"],
    shas: { "still-here": SHA_A },
    tips: { "still-here": { branch: "still-here", sha: SHA_A, at: "2026-12-17T00:00:00.000Z" } },
    at: AT,
  });
  assert.equal(out.offered[0].at, "2026-12-17T00:00:00.000Z");
});

// ---- 2. the view the state read presents --------------------------------------------------------------------
test("the view offers only resolvable branches and reports the absent one beside them", () => {
  const project = {
    turnoverBranches: [{ branch: "keep" }, { branch: "gone" }, { branch: "unchecked" }],
    turnoverRef: {
      checkedAt: AT,
      byBranch: {
        keep: { branch: "keep", state: "live", sha: SHA_A },
        gone: { branch: "gone", state: "absent", sha: SHA_B, at: AT, reason: "the branch is gone" },
      },
      renamed: [],
    },
  };
  const view = turnoverView(project);
  assert.deepEqual(view.turnoverBranches.map((e) => e.branch), ["keep", "unchecked"]);
  assert.equal(view.turnoverBranch, "keep", "the live first branch is the turnover");
  assert.deepEqual(view.turnoverAbsent, [{ branch: "gone", key: null, sha: SHA_B, at: AT, reason: "the branch is gone" }]);
});

test("a project whose only turnover is absent reads as no turnover, with the absence carried", () => {
  const view = turnoverView({
    turnoverBranches: [{ branch: "gone" }],
    turnoverRef: { byBranch: { gone: { branch: "gone", state: "absent", sha: SHA_A, at: AT, reason: "gone" } } },
  });
  assert.equal(view.turnoverBranch, "", "the board offers nothing a SPAWN cannot use");
  assert.deepEqual(view.turnoverBranches, []);
  assert.equal(view.turnoverAbsent[0].sha, SHA_A);
});

test("a rename that the registry has not been rewritten to still reads as the new branch", () => {
  const view = turnoverView({
    turnoverBranches: [{ branch: "old-name" }],
    turnoverRef: { byBranch: { "old-name": { branch: "new-name", state: "renamed", sha: SHA_A } }, renamed: [{ from: "old-name", to: "new-name", sha: SHA_A }] },
  });
  assert.equal(view.turnoverBranch, "new-name");
  assert.deepEqual(view.turnoverBranches.map((e) => [e.branch, e.renamedFrom]), [["new-name", "old-name"]]);
  assert.deepEqual(view.turnoverRenamed.map((r) => [r.from, r.to]), [["old-name", "new-name"]]);
});

test("one absence sentence names the branch, the sha it carried and the reason", () => {
  const line = turnoverAbsenceLine({ branch: "gone", sha: SHA_A, at: AT, reason: "the branch is gone" });
  assert.match(line, /^gone is absent; its last recorded tip was aaaaaaaaaaaa at 2026-12-18T03:00:00.000Z - the branch is gone$/);
});

// ---- 3. the tip book -----------------------------------------------------------------------------------------
test("the tip book remembers, reloads, drops a renamed name and skips a write that says nothing new", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-turnover-tips-"));
  const file = path.join(dir, "turnover-tips.json");
  try {
    const book = new TurnoverTips({ file });
    assert.equal(book.remember("demo", { set: { main: { branch: "main", sha: SHA_A, at: AT } } }), 1);
    assert.equal(book.remember("demo", { set: { main: { branch: "main", sha: SHA_A, at: AT } } }), 0, "the same sha is not news");
    const reread = new TurnoverTips({ file });
    assert.deepEqual(reread.get("demo").main, { branch: "main", sha: SHA_A, at: AT });
    assert.deepEqual(reread.names("demo"), ["main"]);
    assert.equal(reread.remember("demo", { set: { renamed: { branch: "renamed", sha: SHA_A, at: AT } }, drop: ["main"] }), 2);
    assert.deepEqual(new TurnoverTips({ file }).names("demo"), ["renamed"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- 4. the three reads, against a REAL repository and the panel's own /api/state ---------------------------
test("the state read reports a live turnover, then the deleted one as absent with its sha, and follows a rename", { timeout: 300_000 }, async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-turnover-ref-"));
  const repo = path.join(dir, "repos", "demo");
  try {
    // A REAL repository with branches that DIVERGE: `gone` and `ren` carry their own commits, so their recorded tips
    // name exactly one branch (the sha rule follows the rename). `same` shares its commit with `twin`, which is the
    // normal shape of a fresh repository; the sha alone cannot tell which one the rename became, and git's own reflog
    // line is the answer there.
    assert.equal(git(dir, "init", "-b", "main", repo) !== undefined, true);
    configureRepo(repo);
    writeFileSync(path.join(repo, "a.txt"), "a\n");
    git(repo, "add", "a.txt");
    git(repo, "commit", "-m", "one");
    git(repo, "branch", "keep", "HEAD");
    git(repo, "checkout", "-q", "-b", "gone");
    writeFileSync(path.join(repo, "gone.txt"), "gone\n");
    git(repo, "add", "gone.txt");
    git(repo, "commit", "-m", "gone work");
    git(repo, "checkout", "-q", "main");
    git(repo, "checkout", "-q", "-b", "ren");
    writeFileSync(path.join(repo, "ren.txt"), "ren\n");
    git(repo, "add", "ren.txt");
    git(repo, "commit", "-m", "ren work");
    git(repo, "checkout", "-q", "main");
    git(repo, "checkout", "-q", "-b", "same");
    writeFileSync(path.join(repo, "same.txt"), "same\n");
    git(repo, "add", "same.txt");
    git(repo, "commit", "-m", "same work");
    git(repo, "branch", "twin", "same");
    git(repo, "checkout", "-q", "main");
    const goneSha = git(repo, "rev-parse", "gone");
    const keepSha = git(repo, "rev-parse", "keep");
    const project = {
      name: "demo",
      path: slash(repo),
      remote: "origin",
      mainBranch: "main",
      turnoverPolicy: "free",
      turnoverBranches: [{ branch: "keep" }, { branch: "gone" }, { branch: "ren" }, { branch: "same" }],
    };
    const bootConfig = {
      scanRoots: [slash(path.join(dir, "repos"))],
      projects: [project],
      // The check's own clock is short enough that a pass inside the wait sees a change; the boot pass asks at once.
      turnoverCheckSeconds: 10,
      turnoverPruneSeconds: 60,
    };
    const demo = (state) => (state.projects || []).find((p) => p.name === "demo") || null;

    // READ 1: every branch resolves, and the first entry is the turnover.
    const first = await boot({ dir, config: bootConfig, keep: true });
    let state;
    try {
      state = await waitForState(first.base, (s) => {
        const p = demo(s);
        return Boolean(p && Array.isArray(p.turnoverBranches) && p.turnoverBranches.length === 4 && p.turnoverRef);
      }, "the live turnover read", { timeout: 180_000 });
    } finally {
      await first.stop();
    }
    const live = demo(state);
    assert.deepEqual(live.turnoverBranches.map((e) => e.branch).sort(), ["gone", "keep", "ren", "same"]);
    assert.equal(live.turnoverBranch, "keep");
    assert.deepEqual(live.turnoverAbsent, [], "nothing is absent while every branch resolves");
    assert.equal(live.turnoverBranches.find((e) => e.branch === "keep").sha, keepSha, "the read carries each branch's sha");

    // THE BRANCH IS DELETED, one branch is RENAMED (its tip names it uniquely), and another is RENAMED ONTO A COMMIT IT
    // SHARES with `twin` - while the panel is down. The tip book is the only record of the deleted branch's sha, and
    // the reflog is the only record of which shared-commit branch the second rename became.
    git(repo, "branch", "-D", "gone");
    git(repo, "branch", "-m", "ren", "ren2");
    git(repo, "branch", "-m", "same", "same2");
    const second = await boot({ dir, reuseConfig: true, config: bootConfig });
    let storedRow = null;
    try {
      state = await waitForState(second.base, (s) => {
        const p = demo(s);
        return Boolean(p && Array.isArray(p.turnoverAbsent) && p.turnoverAbsent.length === 1);
      }, "the deleted turnover reported absent", { timeout: 180_000 });
      // Read the file BEFORE stop(): a sandbox booted without `keep` deletes its folder on stop.
      const stored = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8"));
      storedRow = (stored.projects || []).find((p) => p.name === "demo") || null;
    } finally {
      await second.stop();
    }
    const after = demo(state);
    assert.deepEqual(after.turnoverBranches.map((e) => e.branch).sort(), ["keep", "ren2", "same2"], "the deleted name is not offered and both renames were followed");
    assert.equal(after.turnoverBranches.some((e) => e.branch === "gone"), false, "the board never offers a turnover a SPAWN cannot use");
    assert.equal(after.turnoverAbsent[0].branch, "gone");
    assert.equal(after.turnoverAbsent[0].sha, goneSha, "the sha it used to carry");
    assert.match(after.turnoverAbsent[0].reason, /no current branch carries its last recorded tip/);
    assert.deepEqual(after.turnoverRenamed.map((r) => [r.from, r.to]).sort(), [["ren", "ren2"], ["same", "same2"]]);
    // THE REGISTRY FOLLOWED THE RENAMES, so the next cut reads the live name without depending on the stamp.
    assert.deepEqual((storedRow?.turnoverBranches || []).map((e) => (typeof e === "string" ? e : e.branch)).sort(), ["gone", "keep", "ren2", "same2"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
