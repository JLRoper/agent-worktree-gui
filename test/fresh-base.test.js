// A FRESH BASE BEFORE A CUT FROM MAIN (reader decision 2026-12-01, item 2).
//
// The rule: before a cut that starts at main, fetch and compare the checkout's main with its upstream. Clean and behind
// is fast-forwarded automatically and the cut starts at the tip; level or ahead cuts as before; dirty or diverged raises
// the permission card with three routes (stash and fast-forward, cut from the remote, cancel).
//
// What this file pins, one claim per test:
//
//   1. the pure decision: level, ahead, fast-forwardable, dirty and diverged;
//   2. the read: a checkout level with its upstream answers `current`, one behind answers `ff` AND is moved, one behind
//      with an uncommitted file answers `ask` with the file named;
//   2b. a checkout AHEAD of its upstream cuts on the base it has;
//   3. a checkout with no remote, or a fetch that cannot run, answers `skip` - a cut must not stop for a fixture;
//   4. the card's two write routes: `cut-from-remote` moves nothing, `stash-ff` keeps the reader's bytes in a stash and
//      fast-forwards;
//   5. THE GRANT (DMR-45335): a stale checkout the reader answered `cut-from-remote` for is cut from the remote's tip
//      on the replay, and the same question is never raised a second time for that project and checkout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { FRESH_BASE_ASK_CODE, FRESH_BASE_CHOICES, applyFreshBaseChoice, decideFreshBase, freshBaseForCut } from "../lib/fresh-base.js";
import { Jobs } from "../lib/jobs.js";

const EMAIL = ["fresh", "example.invalid"].join(String.fromCharCode(64));

function repo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-fresh-base-"));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=Fresh Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Fresh Fixture");
  git("config", "user.email", EMAIL);
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "seed.txt"), "seed\n");
  git("add", "-A");
  git("commit", "-qm", "seed");
  // A REAL remote: a bare repository beside the checkout, pushed once. `git fetch` has to have something to talk to, and
  // a remote-tracking ref alone is not enough.
  const bare = mkdtempSync(path.join(tmpdir(), "wag-fresh-remote-"));
  execFileSync("git", ["-C", bare, "init", "-q", "--bare", "-b", "main"], { stdio: ["ignore", "pipe", "pipe"] });
  const url = bare.split(path.sep).join("/");
  git("remote", "add", "origin", url);
  git("push", "-q", "origin", "main");
  git("fetch", "-q", "origin");
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
    rmSync(bare, { recursive: true, force: true });
  });
  return { dir, git, bare };
}

// One commit on main that the remote does not have: the checkout is AHEAD of its upstream.
function commitAhead(r, name) {
  writeFileSync(path.join(r.dir, "docs", `${name}.txt`), `${name}\n`);
  r.git("add", "-A");
  r.git("commit", "-qm", name);
  return r.git("rev-parse", "HEAD");
}

// A commit pushed to the remote while the checkout's own main stays put: the upstream moves, the checkout does not.
// `base` is what the fixture's own branch is cut from: a second landing on top of the first names `origin/main`, because
// the local main the checkout still stands on has not taken the first one.
function landOnRemote(r, name, base = "main") {
  r.git("checkout", "-q", "-b", `remote-${name}`, base);
  writeFileSync(path.join(r.dir, "docs", `${name}.txt`), `${name}\n`);
  r.git("add", "-A");
  r.git("commit", "-qm", name);
  const sha = r.git("rev-parse", "HEAD");
  r.git("push", "-q", "origin", "HEAD:main");
  r.git("checkout", "-q", "main");
  r.git("branch", "-q", "-D", `remote-${name}`);
  r.git("fetch", "-q", "origin");
  return sha;
}

test("1. the decision: level, ahead, fast-forwardable, dirty and diverged", () => {
  assert.equal(decideFreshBase({ behind: 0, ahead: 0 }).action, "current");
  assert.equal(decideFreshBase({ behind: 0, ahead: 2 }).action, "ahead", "its own work is the base");
  assert.equal(decideFreshBase({ behind: 1, ahead: 0 }).action, "ff");
  assert.equal(decideFreshBase({ behind: 3, ahead: 0, dirty: 1 }).action, "ask", "uncommitted files make the ff the reader's");
  assert.equal(decideFreshBase({ behind: 1, ahead: 1 }).action, "ask", "a divergence is never fast-forwarded");
  assert.equal(decideFreshBase({}).action, "current");
  assert.deepEqual(FRESH_BASE_CHOICES, ["stash-ff", "cut-from-remote", "cancel"], "the card's three routes, in order");
});

test("2. the read and the move: current, ff, and the dirty card", async (t) => {
  const r = repo(t);
  const seed = r.git("rev-parse", "main");

  const current = await freshBaseForCut({ repoDir: r.dir, mainBranch: "main", remote: "origin" });
  assert.equal(current.action, "current", `level with its upstream: ${JSON.stringify(current)}`);

  // The upstream moves one commit; the checkout is clean and behind -> fast-forwarded, and the answer carries the tip.
  const landed = landOnRemote(r, "landed");
  assert.equal(r.git("rev-parse", "main"), seed, "the fixture moved only the remote");
  const ff = await freshBaseForCut({ repoDir: r.dir, mainBranch: "main", remote: "origin" });
  assert.equal(ff.action, "ff", `clean and behind is fast-forwarded: ${JSON.stringify(ff)}`);
  assert.equal(ff.sha, landed, "the answer names the tip the cut starts at");
  assert.equal(r.git("rev-parse", "main"), landed, "the local main really moved");
  assert.equal(r.git("rev-parse", "--abbrev-ref", "HEAD"), "main", "the checkout stays on main");

  // Dirty and behind: the card, naming the file.
  landOnRemote(r, "upstream");
  writeFileSync(path.join(r.dir, "docs", "reader.txt"), "not committed\n");
  const dirty = await freshBaseForCut({ repoDir: r.dir, mainBranch: "main", remote: "origin" });
  assert.equal(dirty.action, "ask", `uncommitted work is the reader's question: ${JSON.stringify(dirty)}`);
  assert.ok(dirty.files.includes("docs/reader.txt"), `the card names the file: ${JSON.stringify(dirty.files)}`);
  assert.equal(r.git("rev-parse", "main"), landed, "nothing moved while the question is open");
});

test("2b. a checkout AHEAD of its upstream cuts on the base it has", async (t) => {
  const r = repo(t);
  const mine = commitAhead(r, "mine");
  const answer = await freshBaseForCut({ repoDir: r.dir, mainBranch: "main", remote: "origin" });
  assert.equal(answer.action, "ahead", `its own work is not overwritten: ${JSON.stringify(answer)}`);
  assert.equal(r.git("rev-parse", "main"), mine, "the checkout keeps the commit it made");
});

test("3. a checkout with no remote answers skip, and a fetch that cannot run is not a refusal", async (t) => {
  const r = repo(t);
  r.git("remote", "remove", "origin");
  const noRemote = await freshBaseForCut({ repoDir: r.dir, mainBranch: "main" });
  assert.equal(noRemote.action, "skip", `no remote to compare against: ${JSON.stringify(noRemote)}`);
  assert.match(noRemote.why, /no remote/);

  // A named remote that is not in the checkout cannot be fetched: skip, never a refusal.
  const missing = await freshBaseForCut({ repoDir: r.dir, mainBranch: "main", remote: "nowhere" });
  assert.equal(missing.action, "skip", `an unfetchable remote skips: ${JSON.stringify(missing)}`);
});

test("4. the card's write routes: cut-from-remote moves nothing, stash-ff keeps the bytes and fast-forwards", async (t) => {
  const r = repo(t);
  const seed = r.git("rev-parse", "main");
  const upstream = landOnRemote(r, "upstream");
  writeFileSync(path.join(r.dir, "docs", "reader.txt"), "uncommitted, and mine\n");

  const remote = await applyFreshBaseChoice({ repoDir: r.dir, branch: "main", upstream: "origin/main", choice: "cut-from-remote" });
  assert.equal(remote.ok, true);
  assert.equal(remote.sha, null, "cut-from-remote writes nothing");
  assert.equal(r.git("rev-parse", "main"), seed, "the checkout is untouched");
  assert.equal(r.git("status", "--porcelain").includes("docs/reader.txt"), true, "and so is the reader's file");

  const stashed = await applyFreshBaseChoice({ repoDir: r.dir, branch: "main", upstream: "origin/main", choice: "stash-ff" });
  assert.equal(stashed.ok, true, `stash-ff applies: ${JSON.stringify(stashed)}`);
  assert.equal(stashed.sha, upstream, "the branch is at the upstream's tip");
  assert.equal(r.git("rev-parse", "main"), upstream);
  assert.match(stashed.stash || "", /stash@\{0\}/, "the reader's bytes are in a stash");
  assert.equal(r.git("status", "--porcelain"), "", "the checkout is clean");
  assert.equal(r.git("stash", "list").includes("wag: before a cut from origin/main"), true, "the stash is named for what it is");

  const cancel = await applyFreshBaseChoice({ repoDir: r.dir, branch: "main", upstream: "origin/main", choice: "cancel" });
  assert.equal(cancel.ok, false, "cancel is not a write route");
});

// THE LOOP, REPRODUCED 2026-12-10 (DMR-45335): a checkout two commits behind with the panel's own untracked `.kilo/`
// beside it parks a cut on the fresh-base card. The reader answers `cut-from-remote`; the panel records the answer,
// replays the owed cut against the SAME unchanged checkout, re-runs the freshness check, and mints a NEW permission id
// - three ids in 100 seconds, the same card re-asking for ever. The grant is the answer, and it belongs to the project
// and checkout, not to the card that asked: the replay must cut from the remote's tip without touching the worktree
// and without raising a second question.
test("5. a granted cut-from-remote cuts once from the remote ref and a replay raises no second card", async (t) => {
  const r = repo(t);
  // The checkout the reader was shown: two commits behind its upstream, no tracked change, and the panel's own
  // untracked directories beside it. `.worktrees/` is excluded from the dirty count by the read itself; `.kilo/` is
  // the one that makes this the reader's question.
  landOnRemote(r, "one");
  const upstreamTip = landOnRemote(r, "two", "origin/main");
  mkdirSync(path.join(r.dir, ".kilo"), { recursive: true });
  writeFileSync(path.join(r.dir, ".kilo", "settings.json"), "{}\n");
  const behind = r.git("rev-parse", "main");
  assert.equal(r.git("status", "--porcelain", "--untracked-files=no"), "", "no tracked modification");

  const jobs = new Jobs({
    config: { apiServer: { url: "http://127.0.0.1:1" }, jobsFile: path.join(r.dir, "logs", "jobs.json"), jobMaxRuntimeSeconds: 60 },
    onEvent: () => {},
    onLog: () => {},
  });
  const asks = [];
  jobs.requestFreshBase = async (input) => {
    asks.push(input);
    return { id: `rw_fresh_fixture_${asks.length}`, ...input };
  };
  const cut = () =>
    jobs.makeWorktree(r.dir, "read the permission loop and report", { project: "demo", mainBranch: "main", statedKind: "research" });

  await assert.rejects(cut, (e) => e.code === FRESH_BASE_ASK_CODE, "a stale checkout asks before anything is cut");
  assert.equal(asks.length, 1, "one card, for the project and checkout");
  assert.equal(asks[0].upstream, "origin/main", "the card compares the checkout with its upstream");
  // THE RECORD'S OWN TITLE (queue row 1684). It is the dock's head, so it has to read as a base question: the project
  // and the choice of base, and none of the push guard's words (the record grants nothing and writes nothing).
  assert.equal(
    asks[0].title,
    "demo: main is not fresh - choose the base the new tree starts from",
    `the title names the base question, not a push: ${asks[0].title}`,
  );
  assert.doesNotMatch(asks[0].title, /push|local-only/);
  assert.equal(r.git("rev-parse", "main"), behind, "nothing moved while the question was open");

  // THE READER'S ANSWER, the way the panel's own resume applies it: `cut-from-remote` writes nothing to the checkout,
  // and the grant is recorded against this project and checkout.
  const applied = await applyFreshBaseChoice({ repoDir: r.dir, branch: "main", upstream: asks[0].upstream, choice: "cut-from-remote" });
  assert.equal(applied.ok, true, `the answer applies: ${JSON.stringify(applied)}`);
  assert.equal(r.git("rev-parse", "main"), behind, "cut-from-remote leaves the checkout where it was");

  // THE REPLAY. The same cut is asked again - the owed SPAWN - against the same unchanged checkout.
  const made = await cut();
  assert.equal(asks.length, 1, "the replay raises no second card for a granted project and checkout");
  assert.equal(made.startRef, "origin/main", "the cut names the remote ref");
  assert.equal(made.startSha, upstreamTip, "and starts at the remote's tip");
  assert.equal(execFileSync("git", ["-C", made.path, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), upstreamTip, "the tree stands on the remote's tip");
  assert.equal(r.git("rev-parse", "main"), behind, "the checkout is still untouched");
  assert.equal(r.git("status", "--porcelain").includes("?? .kilo/"), true, "and so is the reader's untracked directory");
  assert.equal(existsSync(path.join(r.dir, ".kilo", "settings.json")), true);

  // EXACTLY ONE CUT: the checkout and the one tree the replay made.
  const trees = execFileSync("git", ["-C", r.dir, "worktree", "list", "--porcelain"], { encoding: "utf8" })
    .split(String.fromCharCode(10))
    .filter((line) => line.startsWith("worktree ")).length;
  assert.equal(trees, 2, "one checkout and one tree - nothing was cut twice");
});
