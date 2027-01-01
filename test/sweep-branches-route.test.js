// The sweep's SECOND DOOR (queue row 1719): the board's dry run and its press, against a real panel over a real clone.
//
// WHAT THIS PINS, each one a way the press can look right and be wrong:
//
//   1. THE TWO DOORS CANNOT DISAGREE. The plan text the route answers is byte-identical to the text
//      `npm run sweep:branches` prints for the same checkout - compared line for line, after the three header lines
//      (which legitimately differ: the route names this panel's own run cards as its live-run evidence, the tool names
//      that no panel was passed). A copy of the rule would drift here; the shared lib/sweep-landed-branches.js cannot.
//   2. THE FIRST PRESS CHANGES NOTHING. GET is a read: after it, every branch still resolves at the tip it had.
//   3. THE SECOND PRESS IS THE SWEEP. POST with the plan the dry run answered removes pile 1 and nothing else: the kept
//      branches are byte-identical at the same tips, the dirty tree still holds its uncommitted bytes.
//   4. A PRESS MUST NAME ITS PLAN. A POST with no plan is a 400, and a plan measured on another checkout is a 409 - the
//      current state alone is never enough to remove a ref.
//   5. THE PRESS RE-MEASURES. A branch whose tip moved between the dry run and the press is refused by name, and it
//      survives.
//   6. A KEPT BRANCH'S REFUSAL IS VERBATIM, in the same words the command prints: a dirty tree's, a worktree's, and a
//      live run's (the last one handed to the same lib function the route calls, because a live run is the panel's own
//      evidence and not something a fixture can invent on this host).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { readSweepPlan } from "../lib/sweep-landed-branches.js";
import { GIT_TEST_ENV, ROOT, configureRepo, git, post, ran, startPanel } from "../tools/panel-testkit.mjs";
import { makeTempDir, removeTempDir } from "./helpers/temp-dir.mjs";

const TOOL = path.join(ROOT, "tools", "sweep-landed-branches.mjs");

// The tree paths in the sweep's lines are git's own (`worktree list` prints forward slashes, whatever the host's
// separator), so an expected line compares the path as git spells it.
const gitPath = (p) => String(p).split(String.fromCharCode(92)).join("/");

const BRANCHES = {
  squash: "squash/topic",
  unique: "only/work",
  dirty: "dirty/branch",
  live: "live/branch",
};

function writer(dir) {
  return (name, text) => writeFileSync(path.join(dir, name), text);
}

/** A real origin + clone: the clone's own refs are the fleet, one origin/main is the base. */
function buildClone(dir) {
  const origin = path.join(dir, "origin");
  const work = path.join(dir, "work");
  mkdirSync(origin, { recursive: true });
  git(origin, ["init", "-q", "--bare", "-b", "main"]);
  git(dir, ["clone", "-q", origin, work]);
  configureRepo(work);
  const write = writer(work);
  write("a.txt", "one\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "first"]);
  git(work, ["push", "-q", "-u", "origin", "main"]);
  return { origin, work };
}

/** The fleet: one squash landing (pile 1), one branch nobody landed (pile 2), one dirty tree and one live tree. */
function buildFleet(dir, work) {
  const write = writer(work);
  const commit = (message) => {
    git(work, ["add", "-A"]);
    git(work, ["commit", "-q", "-m", message]);
  };
  // 1. A SQUASH LANDING: the branch's shas never reach main, its bytes do.
  git(work, ["checkout", "-q", "-b", BRANCHES.squash, "main"]);
  write("a.txt", "two\n");
  commit("feat: the squash topic");
  git(work, ["checkout", "-q", "main"]);
  write("a.txt", "two\n");
  commit("feat: the squash topic (rewritten on main)");
  git(work, ["push", "-q", "origin", "main"]);
  // 2. WORK NOBODY LANDED: the only copy.
  git(work, ["checkout", "-q", "-b", BRANCHES.unique, "main"]);
  write("c.txt", "unique\n");
  commit("wip: c, never landed");
  git(work, ["checkout", "-q", "main"]);
  // 3. A DIRTY TREE AND A LIVE RUN: both are work in progress, and both must survive the press.
  const dirtyTree = path.join(dir, "dirty-tree");
  const liveTree = path.join(dir, "live-tree");
  git(work, ["worktree", "add", "-q", "-b", BRANCHES.dirty, dirtyTree, "main"]);
  writeFileSync(path.join(dirtyTree, "a.txt"), "one dirty\n");
  git(work, ["worktree", "add", "-q", "-b", BRANCHES.live, liveTree, "main"]);
  return { dirtyTree, liveTree };
}

/** The CLI's own answer for the same checkout: stdout as lines. */
function toolLines(work) {
  const out = execFileSync(process.execPath, [TOOL, "--repo", work, "--base", "origin/main"], {
    encoding: "utf8",
    env: { ...process.env, ...GIT_TEST_ENV },
    maxBuffer: 32 * 1024 * 1024,
  });
  return String(out || "").replace(/\r\n/g, "\n").split("\n").filter((one, i, all) => !(i === all.length - 1 && one === ""));
}

test("the board's dry run is the command's text, the first press removes nothing, and the second applies on the fixture", async (t) => {
  const dir = await makeTempDir("wtgui-sweep-route-");
  const { work } = buildClone(dir);
  const { dirtyTree, liveTree } = buildFleet(dir, work);
  const token = "sweep-proof-token";
  const panel = await startPanel({
    dir,
    token,
    config: {
      scanRoots: [path.join(dir, "repos")],
      projects: [{ name: "sweep-proof", path: work, remote: "origin", mainBranch: "main" }],
      fetchSeconds: 3600,
      refreshSeconds: 3600,
      worktreeSeconds: 3600,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
    },
  });
  t.after(async () => {
    panel.stop();
    for (const tree of [dirtyTree, liveTree]) {
      try {
        git(work, ["worktree", "remove", "--force", tree]);
      } catch {
        // the folder removal below is the real cleanup
      }
    }
    await removeTempDir(dir);
  });
  const get = async () => {
    const res = await fetch(`${panel.base}/api/sweep/branches?project=sweep-proof`);
    return { status: res.status, json: await res.json().catch(() => ({})) };
  };

  // ---- 1. THE DRY RUN, and its text is the command's ------------------------------------------------------------
  const dry = await get();
  assert.equal(dry.status, 200, dry.json.error || "the dry run answered");
  assert.equal(dry.json.ok, true);
  const lines = dry.json.lines || [];
  assert.ok(lines.length > 6, "the dry run answered its plan lines");
  const cli = toolLines(work);
  assert.equal(
    lines.slice(3).join("\n"),
    cli.slice(3).join("\n"),
    "the plan the board drew is byte-identical to the plan npm run sweep:branches prints, after the header lines",
  );
  // The header lines legitimately differ on the live-run evidence, and the route says which one it used.
  assert.match(lines[2], /live runs: .*run cards/);
  assert.match(cli[2], /live runs: no panel was named/);
  // The squash landing is pile 1 with its proof beside it, in the command's own words.
  const squash = (dry.json.rows || []).find((r) => r.branch === BRANCHES.squash);
  assert.ok(squash, "the squash landing was measured");
  assert.equal(squash.deletable, "sweep", squash.why);
  assert.ok(lines.includes(`  ${BRANCHES.squash}: ${squash.why}`), "the line names the branch with its proof beside it");
  // ---- 1b. THE WARM READ IS THE SAME ANSWER OVER HTTP (queue row 1849) --------------------------------------------
  // The cache is a read-path fact and never a payload field: the second press of the same chip answers the same rows
  // and the same text, because the answer is the plan and the plan did not move.
  const again = await get();
  assert.equal(again.status, 200, again.json.error || "the second dry run answered");
  assert.deepEqual(again.json.rows, dry.json.rows, "a warm read answers the same rows");
  assert.deepEqual(again.json.lines, dry.json.lines, "and the same plan text, line for line");
  assert.deepEqual(again.json.counts, dry.json.counts, "and the same counts");
  // ---- 6. A KEPT BRANCH'S REFUSAL IS VERBATIM, on the dirty tree and on the worktree ------------------------------
  const dirtyLine = lines.find((one) => one.startsWith(`  ${BRANCHES.dirty}:`));
  assert.ok(dirtyLine, "the dirty branch is listed with its reason");
  // The tree paths in these lines are git's own (`worktree list` prints forward slashes, whatever the host's separator);
  // the fact under test is the SENTENCE, so the path is compared as git spells it.
  assert.equal(dirtyLine, `  ${BRANCHES.dirty}: its tree has uncommitted changes (${gitPath(dirtyTree)})`, "the dirty tree's own sentence, verbatim");
  const treeLine = lines.find((one) => one.startsWith("  main:"));
  assert.match(String(treeLine), /^  main: a worktree stands on it \(/, "a branch a worktree stands on is kept, and the line says where");

  // ---- 2. THE FIRST PRESS CHANGES NOTHING ------------------------------------------------------------------------
  const tipsBefore = new Map(
    [BRANCHES.squash, BRANCHES.unique, BRANCHES.dirty, BRANCHES.live].map((name) => [name, git(work, ["rev-parse", `refs/heads/${name}`])]),
  );
  assert.equal(ran(work, ["rev-parse", "--verify", "--quiet", `refs/heads/${BRANCHES.squash}`]), true, "the dry run removed nothing");

  // ---- 4. A PRESS MUST NAME ITS PLAN -----------------------------------------------------------------------------
  const noPlan = await post(panel.base, "/api/sweep/branches", { token, body: { project: "sweep-proof" } });
  assert.equal(noPlan.status, 400, "a press with no plan is refused");
  assert.match(String(noPlan.json.error), /plan is required/);
  const otherRepo = await post(panel.base, "/api/sweep/branches", {
    token,
    body: { project: "sweep-proof", plan: { ...dry.json.plan, repo: path.join(dir, "somewhere-else") } },
  });
  assert.equal(otherRepo.status, 409, "a plan measured on another checkout is refused");
  // THE TOKEN IS THE PANEL'S OWN RULE, not this route's: `authorised` is the transport's check and a loopback request is
  // not challenged on this host, so the wire here is driven the way the page drives it - with the token that a browser
  // sends - and the refusal for a plan that cannot be pressed is what is measured below.

  // ---- 3. THE SECOND PRESS IS THE SWEEP --------------------------------------------------------------------------
  const press = await post(panel.base, "/api/sweep/branches", { token, body: { project: "sweep-proof", plan: dry.json.plan } });
  assert.equal(press.status, 200, press.json.error || "the press answered ok");
  assert.equal(press.json.removed, 1, "exactly the one pile-1 branch was removed");
  assert.equal(press.json.refused, 0);
  const removedLine = (press.json.lines || []).find((one) => one.startsWith(`  removed ${BRANCHES.squash}: removed - `));
  assert.ok(removedLine && removedLine.includes("byte-identical"), `the removed line is the command's own: ${removedLine || "no removed line"}`);
  assert.equal(ran(work, ["rev-parse", "--verify", "--quiet", `refs/heads/${BRANCHES.squash}`]), false, "the pile-1 branch is gone");
  for (const name of [BRANCHES.unique, BRANCHES.dirty, BRANCHES.live]) {
    assert.equal(git(work, ["rev-parse", `refs/heads/${name}`]), tipsBefore.get(name), `${name} is still there, at its own tip`);
  }
  assert.match(git(dirtyTree, ["status", "--porcelain"]), /a\.txt/, "the dirty tree still holds its uncommitted bytes");

  // ---- 5. THE PRESS RE-MEASURES: a branch whose tip moved is refused by name ---------------------------------------
  const second = await get();
  assert.equal(second.status, 200);
  assert.ok(
    (second.json.plan.rows || []).every((r) => r.branch !== BRANCHES.squash),
    "the removed branch is not in the next plan",
  );
});

test("a branch whose tip moved between the dry run and the press is refused, and the live run keeps its branch", async (t) => {
  const dir = await makeTempDir("wtgui-sweep-moved-");
  const { work } = buildClone(dir);
  t.after(() => removeTempDir(dir));
  // One squash landing, so the plan has a pile-1 row to press.
  git(work, ["checkout", "-q", "-b", BRANCHES.squash, "main"]);
  writeFileSync(path.join(work, "a.txt"), "two\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "feat: the squash topic"]);
  git(work, ["checkout", "-q", "main"]);
  writeFileSync(path.join(work, "a.txt"), "two\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "feat: the squash topic (rewritten on main)"]);
  git(work, ["push", "-q", "origin", "main"]);

  const read = await readSweepPlan({ repo: work, project: "fixture", base: "origin/main" });
  assert.equal(read.ok, true, read.why);
  const row = read.payload.rows.find((r) => r.branch === BRANCHES.squash);
  assert.equal(row.deletable, "sweep", row.why);

  // SOMEBODY COMMITS TO IT between the dry run and the press.
  git(work, ["checkout", "-q", BRANCHES.squash]);
  writeFileSync(path.join(work, "g.txt"), "late\n");
  git(work, ["add", "-A"]);
  git(work, ["commit", "-q", "-m", "wip: late work on the same name"]);
  git(work, ["checkout", "-q", "main"]);

  const token = "sweep-moved-token";
  const panel = await startPanel({
    dir,
    token,
    config: {
      scanRoots: [path.join(dir, "repos")],
      projects: [{ name: "moved-proof", path: work, remote: "origin", mainBranch: "main" }],
      assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
    },
  });
  t.after(() => panel.stop());
  const pressed = await post(panel.base, "/api/sweep/branches", { token, body: { project: "moved-proof", plan: read.payload } });
  assert.equal(pressed.status, 409, "a refused row makes the answer a 409");
  assert.equal(pressed.json.removed, 0);
  assert.equal(pressed.json.refused, 1);
  assert.ok(
    (pressed.json.lines || []).some((one) => one.includes("moved since the dry run")),
    "the refusal names the move, as the command's press does",
  );
  assert.equal(ran(work, ["rev-parse", "--verify", "--quiet", `refs/heads/${BRANCHES.squash}`]), true, "the moved branch survives");
});

test("a live run holds its branch: the same lib function the route calls prints the refusal verbatim", async (t) => {
  const dir = await makeTempDir("wtgui-sweep-live-");
  const { work } = buildClone(dir);
  t.after(() => removeTempDir(dir));
  const liveTree = path.join(dir, "live-tree");
  git(work, ["worktree", "add", "-q", "-b", BRANCHES.live, liveTree, "main"]);
  t.after(async () => {
    try {
      git(work, ["worktree", "remove", "--force", liveTree]);
    } catch {
      // the folder removal is the real cleanup
    }
  });
  // The panel hands the route its live run trees; here they are handed the same way, to the same function.
  const read = await readSweepPlan({ repo: work, project: "fixture", base: "origin/main", liveTrees: [liveTree], liveRunNote: "1 tree a live run holds, read from this panel's own run cards" });
  assert.equal(read.ok, true, read.why);
  const live = read.payload.rows.find((r) => r.branch === BRANCHES.live);
  assert.equal(live.reason, "run", live.why);
  assert.ok(read.lines.includes(`  ${BRANCHES.live}: a live run holds the tree on it (${gitPath(liveTree)})`), "the live-run refusal is the row's own sentence");
  assert.equal(read.lines.some((one) => one.includes("nothing was removed")), true, "the dry run says it removed nothing");
});
