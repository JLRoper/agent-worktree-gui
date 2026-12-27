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

import { absenceFacts, absenceVerdictLine, reflogRename, resolveTurnoverRefs, turnoverAbsenceLine, turnoverView } from "../lib/turnover-ref.js";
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
  assert.equal(out.absent[0].verdict, "dropped", "no current branch carries the tip: the FACTS, not a sentence");
});

test("a deleted branch the panel never saw live is absent with no sha, and says so", () => {
  const out = resolveTurnoverRefs({ entries: entries(["never-seen"]), heads: [], remoteBranches: [], at: AT });
  assert.equal(out.absent.length, 1);
  assert.equal(out.absent[0].sha, null);
  assert.equal(out.absent[0].verdict, "no-tip");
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
  assert.equal(out.absent[0].verdict, "shared");
  assert.deepEqual(out.absent[0].carriers, ["copy-a", "copy-b"], "the candidates are FACTS a column can name");
});

test("a tip one other turnover branch of this project already carries is absent, with that branch named", () => {
  const out = resolveTurnoverRefs({
    entries: entries(["gone"], ["keep"]),
    heads: ["keep"],
    remoteBranches: [],
    shas: { keep: SHA_A },
    tips: { gone: { branch: "gone", sha: SHA_A, at: AT } },
    at: AT,
  });
  assert.deepEqual(out.renamed, [], "a branch this project already names is not this entry's rename");
  assert.equal(out.absent.length, 1);
  assert.equal(out.absent[0].verdict, "carried");
  assert.equal(out.absent[0].carrier, "keep");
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
  // A stamp written before the verdict existed carries a `reason` sentence; the view reads it back into a verdict once,
  // so an upgrade words the column without waiting for the next ref check (queue row 1383).
  assert.deepEqual(view.turnoverAbsent, [{ branch: "gone", key: null, sha: SHA_B, at: AT, verdict: "dropped" }]);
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

test("a record of facts composes the same sentence the old reason carried", () => {
  // The bar spends a column and the log spends this clause, both from the same facts: the sentence did not stop
  // existing, it stopped being the RECORD (queue row 1383).
  assert.equal(
    absenceVerdictLine({ sha: SHA_A, verdict: "dropped" }),
    "no longer resolves under refs/heads or the remote, and no current branch carries its last recorded tip aaaaaaaaaaaa",
  );
  assert.equal(absenceVerdictLine({ verdict: "no-tip" }), "no longer resolves under refs/heads or the remote, and the panel has no recorded tip for it");
  assert.equal(
    absenceVerdictLine({ sha: SHA_A, verdict: "carried", carrier: "keep" }),
    "no longer resolves under refs/heads or the remote, and its last recorded tip aaaaaaaaaaaa now names `keep`, which is already another turnover branch of this project",
  );
  assert.equal(
    absenceVerdictLine({ sha: SHA_A, verdict: "shared", carriers: ["copy-a", "copy-b"] }),
    "no longer resolves under refs/heads or the remote, and 2 branches carry its last recorded tip aaaaaaaaaaaa (`copy-a`, `copy-b`), so the panel cannot tell which one is the renamed turnover",
  );
});

test("a stamp written before the verdict is read back into one, and a stated verdict wins", () => {
  assert.equal(absenceFacts({ sha: SHA_A, reason: "`gone` no longer resolves under refs/heads or the remote, and no current branch carries its last recorded tip aaaaaaaaaaaa" }).verdict, "dropped");
  assert.equal(absenceFacts({ reason: "`gone` no longer resolves under refs/heads or the remote, and the panel has no recorded tip for it" }).verdict, "no-tip");
  const carried = absenceFacts({ sha: SHA_A, reason: "`gone` no longer resolves under refs/heads or the remote, and its last recorded tip aaaaaaaaaaaa now names `keep`, which is already another turnover branch of this project" });
  assert.deepEqual(carried, { verdict: "carried", carrier: "keep", carriers: ["keep"] });
  const shared = absenceFacts({ sha: SHA_A, reason: "`gone` no longer resolves under refs/heads or the remote, and 2 branches carry its last recorded tip aaaaaaaaaaaa (`copy-a`, `copy-b`), so the panel cannot tell which one is the renamed turnover" });
  assert.deepEqual(shared, { verdict: "shared", carrier: "", carriers: ["copy-a", "copy-b"] });
  // A record that states its facts is not re-read from prose.
  assert.deepEqual(absenceFacts({ sha: SHA_A, verdict: "shared", carriers: ["a"], reason: "anything at all" }), { verdict: "shared", carrier: "", carriers: ["a"] });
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
test("the state read reports a live turnover, then the deleted one as absent with its sha, and follows a rename", { timeout: 120_000 }, async () => {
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
      // THE CLOCK THAT DECIDES WHEN THE CHECK RUNS IS THE PROJECT PASS, not `turnoverCheckSeconds`. That guard only
      // stops a second call inside ONE pass (lib/scheduler-passes.js checkTurnoverRefs); the pass itself is due on
      // `slowSeconds`, and a restart seeds its first one at a RANDOM point inside that window, so the kit's 60 s
      // default put the second read's answer up to a minute away and a loaded suite past the wait's whole ceiling
      // (measured 2026-12-27: 202 s in the suite, 157 s alone, the stamp landing at 67 s). Ten seconds is the
      // fixture's own pass clock: the check the wait is waiting for lands inside the wait, and the wait's bound says
      // what it is waiting for rather than outlasting it.
      slowSeconds: 10,
      turnoverCheckSeconds: 10,
      turnoverPruneSeconds: 60,
    };
    const demo = (state) => (state.projects || []).find((p) => p.name === "demo") || null;
    // ONE LINE PER ANSWER, so a red says what the board was showing rather than how many rows it had. The wait's own
    // failure carries every distinct answer with the moment it first appeared, and the panel's log tail beside it.
    //
    // WHICH LINE IS WATCHED MATTERS, and it is not the same one twice. `stallAfter` measures the line `watch` returns,
    // so a line carrying `checkedAt` never stands still while the panel keeps re-checking: a mutation run of this case
    // (the board made to never report an absence) sat on an advancing stamp for its whole 60 s instead of failing at
    // the 30 s stall. Read 1 watches the stamp because the stamp's EXISTENCE is what it waits for - a check that never
    // ran leaves the line standing still. Read 2 watches the FACTS, because the stamp moves every pass and the fact is
    // the thing that has to appear.
    const turnoverFacts = (state) => {
      const p = demo(state);
      if (!p) return "no demo project on the board";
      const names = (list) => (Array.isArray(list) ? list.map((e) => (typeof e === "string" ? e : e.branch)) : []).join(", ");
      const renamed = (p.turnoverRenamed || []).map((r) => `${r.from}->${r.to}`).join(", ");
      return `offered [${names(p.turnoverBranches)}] absent [${names(p.turnoverAbsent)}] renamed [${renamed}]`;
    };
    const turnoverStamp = (state) => `${turnoverFacts(state)} checked ${demo(state)?.turnoverRef?.checkedAt || "never"}`;
    // The widest answer a wait should ever see: the absence alone, with no other field in it.
    const absentLine = (state) => `absent [${(demo(state)?.turnoverAbsent || []).map((e) => e.branch).join(", ")}]`;
    // 300 ms is the fixture's answer cadence: the check's own clock is 10 s and the snapshot may hold for 10 s while a
    // pass walks, so a read every 150 ms was seven snapshot builds a second for an answer that cannot change that fast.
    // 30 s of one answer is three passes of this fixture, and it is measured from the last change, not from the start.
    const READ_WAIT = { timeout: 60_000, interval: 300, stallAfter: 30_000, watch: turnoverFacts };

    // READ 1: every branch resolves, and the first entry is the turnover.
    const first = await boot({ dir, config: bootConfig, keep: true });
    let state;
    try {
      state = await waitForState(first.base, (s) => {
        const p = demo(s);
        return Boolean(p && Array.isArray(p.turnoverBranches) && p.turnoverBranches.length === 4 && p.turnoverRef);
      }, "the live turnover read", { ...READ_WAIT, watch: turnoverStamp, panel: first });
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
      }, "the deleted turnover reported absent", { ...READ_WAIT, panel: second });
      // THE WAIT CANNOT PASS BY GIVING UP (this is the 202 s red's own defect). Asked for an answer the board does not
      // carry - two absent names where this fixture has exactly one - the SAME wait must go red in seconds and say what
      // it never saw. A wait that returned its last read instead of throwing would be green here, and the row's red
      // would come back as a cheerful pass.
      const redStarted = Date.now();
      await assert.rejects(
        waitForState(second.base, (s) => (demo(s)?.turnoverAbsent || []).length === 2, "two absent turnovers", {
          timeout: 60_000,
          interval: 300,
          stallAfter: 8_000,
          watch: absentLine,
          panel: second,
        }),
        (error) => {
          const said = String(error?.message || "");
          assert.match(said, /stopped changing while waiting for two absent turnovers/);
          assert.match(said, /never saw: two absent turnovers/);
          assert.match(said, /last answer: absent \[gone\]/, "the failure names the answer it kept getting");
          return true;
        },
      );
      const redMs = Date.now() - redStarted;
      assert.ok(redMs < 30_000, `a state that never settles must go red in seconds; it took ${(redMs / 1000).toFixed(1)}s`);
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
    assert.equal(after.turnoverAbsent[0].verdict, "dropped", "the state read answers the FACT, not a 250-character sentence");
    assert.deepEqual(after.turnoverRenamed.map((r) => [r.from, r.to]).sort(), [["ren", "ren2"], ["same", "same2"]]);
    // THE REGISTRY FOLLOWED THE RENAMES, so the next cut reads the live name without depending on the stamp.
    assert.deepEqual((storedRow?.turnoverBranches || []).map((e) => (typeof e === "string" ? e : e.branch)).sort(), ["gone", "keep", "ren2", "same2"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
