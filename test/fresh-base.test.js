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
//   6. THE QUESTION IS ON THE APPROVALS READ (queue row 1750): the card a cut parks on is a row of
//      `GET /api/approvals`, with the id the answer route addresses, both commits, the row it parked and what each
//      answer does - and a press on it releases the row and restarts the cut;
//   7. a parked row whose card was WITHDRAWN reads as the defect it is, not as a row that is merely waiting;
//   8. a fresh base raises nothing at all;
//   9. the card's three sentences are the dock's three sentences (the drift gate between this module and
//      public/board/approvals.js, which cannot import it);
//   10. the turnover question rides the same read (the same defect, the same seam).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { FRESH_BASE_ASK_CODE, FRESH_BASE_ANSWER_EFFECTS, FRESH_BASE_CHOICES, applyFreshBaseChoice, decideFreshBase, freshBaseAskBody, freshBaseForCut } from "../lib/fresh-base.js";
import { Jobs } from "../lib/jobs.js";
import { approvalFeed } from "../lib/approval-feed.js";
import { Approvals } from "../lib/approvals.js";
import { RemoteWrites } from "../lib/remote-writes.js";
import { permissionStateOf, freshBaseAskTitle } from "../lib/turnover-ask.js";
import { settleTasks } from "../lib/assistant/queue-read.js";
import { holdState } from "../lib/assistant/queue-hold.js";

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

// ---- THE QUESTION ON THE APPROVALS READ (queue row 1750) --------------------------------------------------------
//
// MEASURED, 2026-12-31 05:58-06:00: three queue rows held `rw_fresh_*` values for a quarter of an hour while
// `GET /api/approvals` answered `{"pending":[]}`, because the card a cut raises is a lib/remote-writes.js record and
// that read merged only the CLI transport's queue and the approvals a RUN is parked on. A run waiting on a question
// the board does not draw is a silent refusal with extra steps.

// The panel's own three stores, wired the way server.js wires them: the card in lib/remote-writes.js, the transport's
// queue (empty here), and the job store whose `requestFreshBase` composes the record with server.js's own lines
// (server.js:2951-2987) with only the `resume` left to the caller.
function panelFor(t, project, checkout) {
  const rw = new RemoteWrites({ onEvent: () => {}, onLog: () => {} });
  const approvals = new Approvals({ home: checkout, onEvent: () => {} });
  const jobs = new Jobs({
    config: { apiServer: { url: "http://127.0.0.1:1" }, jobsFile: path.join(checkout, "logs", "jobs.json"), jobMaxRuntimeSeconds: 60 },
    onEvent: () => {},
    onLog: () => {},
  });
  // THE ONE LINE THIS CHANGE ADDS TO server.js, beside the Assistant's own reader: a cut question's state is the
  // permission record's state, through the same function the queue's `permission` hold uses.
  jobs.permissionStatus = (id) => permissionStateOf(rw.status(id));
  jobs.requestFreshBase = (input) => {
    const rowId = Number(input.row) > 0 ? Number(input.row) : null;
    const id = `rw_fresh_fixture_${Math.random().toString(36).slice(2, 8)}`;
    return rw.request({
      id,
      kind: "fresh-base",
      worktree: checkout,
      project: input.project || "",
      branch: input.branch,
      remote: String(input.upstream || "").split("/")[0] || "",
      title: String(input.title || "").trim() || freshBaseAskTitle({ project: input.project }),
      command: `before cutting from ${input.branch || "main"} in ${input.project}: compare the checkout with ${input.upstream}`,
      description:
        `${input.why}. There are ${Number(input.behind) || 0} commit(s) to take and ${Number(input.ahead) || 0} of the checkout's own` +
        `${Number(input.dirty) ? `, with ${Number(input.dirty)} uncommitted file(s)` : ""}.`,
      allowed: FRESH_BASE_CHOICES,
      grants: false,
      dedupeKey: `fresh-base:${input.project}:${input.branch || "main"}:${rowId ?? "no-row"}`,
      resume: async () => ({ ok: true }),
    });
  };
  t.after(() => {
    rmSync(path.join(checkout, "logs"), { recursive: true, force: true });
  });
  return { rw, approvals, jobs, read: () => approvalFeed({ approvals, jobs }) };
}

// A checkout that is BEHIND its upstream and carries one untracked file: the one shape that raises the card.
function staleFixture(t) {
  const r = repo(t);
  landOnRemote(r, "one");
  const baseSha = landOnRemote(r, "two", "origin/main");
  mkdirSync(path.join(r.dir, ".kilo"), { recursive: true });
  writeFileSync(path.join(r.dir, ".kilo", "settings.json"), "{}\n");
  return { r, baseSha, branchSha: r.git("rev-parse", "main") };
}

// The one parked queue row, read the way the queue reads it.
const parkedRow = (card) => [
  { id: 17, title: "the cut that parks", state: "parked", worktree: "", hold: { kind: "permission", value: card }, reason: "waiting on the permission card", createdAt: "2026-12-31T05:58:00.000Z", history: [] },
];
const settleOf = (rw, tasks) => settleTasks(tasks, { jobs: [], isLive: () => false, permissionStatus: (id) => permissionStateOf(rw.status(id)), at: new Date() });

test("6. the question a cut parks on is a row of GET /api/approvals, and a press on it releases the row and restarts the cut", async (t) => {
  const { r, baseSha, branchSha } = staleFixture(t);
  const p = panelFor(t, "demo", r.dir);
  const cut = (extra = {}) => p.jobs.makeWorktree(r.dir, "the cut that parks", { project: "demo", mainBranch: "main", statedKind: "research", queueRow: 17, assistantId: "assistant-3", ...extra });

  let asked = null;
  assert.equal(p.read().length, 0, "nothing is on the read before the cut asks");
  await assert.rejects(cut, (e) => e.code === FRESH_BASE_ASK_CODE && (asked = e.asked) !== null);
  assert.equal(asked.branchSha, branchSha, "the ask names the commit the checkout stands on");
  assert.equal(asked.baseSha, baseSha, "and the commit a cut from the remote would start at");

  // THE READ THE READER WAS NEVER SHOWN (queue row 1750). One row, under the id the answer route addresses.
  const read = p.read();
  assert.equal(read.length, 1, `the parked question is on the approvals read: ${JSON.stringify(read)}`);
  const [card] = read;
  assert.equal(card.id, asked.requestId, "the read's id is the record's id - the one /api/approvals/answer answers");
  assert.equal(card.requestId, asked.requestId);
  assert.equal(card.kind, "fresh-base");
  assert.equal(card.asker, "panel", "this panel asked it");
  assert.equal(card.runApproval, false, "and there is no run to send the answer to");
  assert.equal(card.row, 17, "the row it parked is on the card");
  assert.deepEqual(card.choices, FRESH_BASE_CHOICES, "the three answers the store offers, in order");
  assert.equal(card.baseSha, baseSha);
  assert.equal(card.branchSha, branchSha);
  assert.equal(card.title, "demo: main is not fresh - choose the base the new tree starts from", `the title is the base question: ${card.title}`);
  // WHAT IT IS ASKING, IN THE READER'S WORDS, WITH BOTH COMMITS AND WHAT EACH ANSWER WILL DO.
  assert.match(card.description, new RegExp(branchSha.slice(0, 8)), "the card prints the branch's commit");
  assert.match(card.description, new RegExp(baseSha.slice(0, 8)), "and the base's commit");
  assert.match(card.description, /picks the commit the new tree starts from/);
  for (const choice of FRESH_BASE_CHOICES) assert.ok(card.description.includes(FRESH_BASE_ANSWER_EFFECTS[choice]), `the card says what ${choice} does`);
  assert.match(card.description, /leaves row #17 where it is/);
  assert.ok(card.deadline > Date.now(), `the card carries the store's own window: ${card.deadline}`);
  assert.ok(card.remainingSeconds > 0, `and the time left at the instant it was read: ${card.remainingSeconds}`);

  // THE ROW IT PARKED, read by the queue: waiting on the record whose card is now on the read.
  const hold = holdState(parkedRow(asked.requestId)[0].hold, { permissionStatus: (id) => permissionStateOf(p.rw.status(id)) });
  assert.equal(hold.held, true, `the row is held while the card waits: ${JSON.stringify(hold)}`);

  // THE PRESS. The store records the answer (the route's third branch: `remoteWrites.holds(id)`), the resume applies
  // the choice, and the same row is cut again.
  const answer = p.rw.answer(asked.requestId, "cut-from-remote", { by: "reader" });
  assert.equal(answer.ok, true, `the card answers: ${JSON.stringify(answer)}`);
  assert.equal(p.read().length, 0, "the card leaves the read the moment it is answered");
  const applied = await applyFreshBaseChoice({ repoDir: r.dir, branch: "main", upstream: asked.upstream, choice: "cut-from-remote", project: "demo" });
  assert.equal(applied.ok, true);
  const after = settleOf(p.rw, parkedRow(asked.requestId));
  assert.equal(after.tasks[0].state, "queued", `the row is released by its own hold read: ${after.changed.map((c) => c.why).join("; ")}`);
  assert.match(after.tasks[0].reason, /answered cut-from-remote/);
  const made = await cut({ skipFreshBase: true, from: asked.upstream });
  assert.equal(execFileSync("git", ["-C", made.path, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), baseSha, "the restarted cut stands on the base the card named");
  assert.equal(r.git("rev-parse", "main"), branchSha, "and the checkout was never touched");
  assert.equal(p.read().length, 0, "the answered question leaves no card behind");
});

test("7. a parked row whose card was withdrawn reads as the defect it is, not as a row that is merely waiting", async (t) => {
  const { r } = staleFixture(t);
  const p = panelFor(t, "demo", r.dir);
  let asked = null;
  await assert.rejects(
    () => p.jobs.makeWorktree(r.dir, "the second cut that parks", { project: "demo", mainBranch: "main", statedKind: "research", queueRow: 18 }),
    (e) => (asked = e.asked) !== null,
  );
  assert.equal(p.read().length, 1);

  // THE CARD IS WITHDRAWN: the record is taken off the panel's board with NO answer recorded - a panel restart that
  // lost it, or a sweep that dropped it. The store says `unknown`, which is exactly what a reader of it sees.
  p.rw.pending.delete(asked.requestId);
  assert.deepEqual(p.rw.status(asked.requestId), { status: "unknown", choice: null }, "the record is gone, not answered");

  const read = p.read();
  assert.equal(read.length, 1, `the read still carries the row it parked, as a defect: ${JSON.stringify(read)}`);
  const [notice] = read;
  assert.equal(notice.defect, true);
  assert.equal(notice.kind, "parked-without-card");
  assert.deepEqual(notice.choices, [], "nothing to press: the question it is about does not exist any more");
  assert.deepEqual(notice.allowed, []);
  assert.equal(notice.answerable, false);
  assert.equal(notice.row, 18, "the notice names the row");
  assert.match(notice.title, /row #18/);
  assert.match(notice.description, /this is a defect, not a wait/);
  assert.match(notice.description, /nothing was cut/);
  assert.match(notice.description, /re-issue the cut for row #18/);
  assert.match(notice.description, new RegExp(asked.requestId), "the notice names the record that is gone");

  // AND THE ROW'S OWN READ SAYS IT TOO: the hold ends with the record's absence, so the row cannot sit looking idle.
  const settled = settleOf(p.rw, parkedRow(asked.requestId));
  assert.equal(settled.tasks[0].state, "queued");
  assert.match(settled.tasks[0].reason, /the permission record is gone/);
});

test("8. a fresh base raises nothing: the cut goes ahead and the approvals read stays empty", async (t) => {
  const r = repo(t);
  const p = panelFor(t, "demo", r.dir);
  const made = await p.jobs.makeWorktree(r.dir, "the cut on a fresh base", { project: "demo", mainBranch: "main", statedKind: "research", queueRow: 19 });
  assert.ok(made.path, `the cut went ahead: ${JSON.stringify(made)}`);
  assert.equal(p.rw.list().length, 0, "no card was raised");
  assert.deepEqual(p.read(), [], "and the approvals read says nothing is waiting");
});

test("9. the card's three sentences are the dock's three sentences", () => {
  // The dock (public/board/approvals.js `FRESH_BASE_LINE`) draws the same three lines under the same three answers,
  // and a browser module cannot import lib/fresh-base.js. The two lists exist twice; this is the gate that keeps them
  // saying one thing.
  const sheet = readFileSync(new URL("../public/board/approvals.js", import.meta.url), "utf8");
  const block = sheet.slice(sheet.indexOf("const FRESH_BASE_LINE = {"));
  const body = block.slice(0, block.indexOf("};"));
  const read = {};
  for (const m of body.matchAll(/^\s*"?([a-z-]+)"?:\s*"((?:[^"\\]|\\.)*)",?$/gm)) read[m[1]] = m[2].replace(/\\"/g, '"');
  assert.deepEqual(read, { ...FRESH_BASE_ANSWER_EFFECTS }, `the dock and the module must say one thing: dock=${JSON.stringify(read)} module=${JSON.stringify(FRESH_BASE_ANSWER_EFFECTS)}`);
  // And the body composer prints them, one per answer, in the order the store offers them.
  const said = freshBaseAskBody({ why: "the checkout is 2 commits behind origin/main", branch: "main", branchSha: "aaaaaaaa11", upstream: "origin/main", baseSha: "bbbbbbbb22", choices: FRESH_BASE_CHOICES, row: 7 });
  assert.match(said, /base {6}origin\/main at bbbbbbbb/);
  assert.match(said, /branch {4}main at aaaaaaaa/);
  assert.match(said, /stash-ff - moves the checkout's uncommitted files/);
  assert.match(said, /no answer inside the panel's window leaves row #7 where it is/);
});

test("10. the turnover question rides the same read, on the same id", (t) => {
  const p = panelFor(t, "demo", mkdtempSync(path.join(tmpdir(), "wag-fresh-panel-")));
  // The two records a pair of turnover asks would leave in the panel's own store: this test is about the read, not
  // about the cut, so the cards are put in the store the way server.js puts them there.
  for (const id of ["rw_turnover_fixture", "rw_turnover_fixture_2"])
    p.rw.request({ id, kind: "turnover", project: "demo", branch: "wtgui/feature", title: "demo: new turnover branch wtgui/feature", command: "add the feature's turnover branch wtgui/feature", allowed: ["once", "deny"], grants: false });
  const card = p.jobs.rememberCutAsk({
    card: "rw_turnover_fixture",
    kind: "turnover",
    project: "demo",
    branch: "wtgui/feature",
    title: "demo: new turnover branch wtgui/feature",
    description: "this project's turnover policy is ask, so a new turnover branch waits for you.",
    choices: ["once", "deny"],
    row: 21,
  });
  assert.ok(card);
  const read = p.read();
  assert.equal(read.length, 1);
  assert.equal(read[0].id, "rw_turnover_fixture");
  assert.equal(read[0].kind, "turnover");
  assert.deepEqual(read[0].choices, ["once", "deny"]);
  assert.equal(read[0].runApproval, false);
  // One question per row and kind: a re-raise replaces the card it supersedes rather than drawing two.
  p.jobs.rememberCutAsk({ card: "rw_turnover_fixture_2", kind: "turnover", project: "demo", branch: "wtgui/feature", title: "demo: new turnover branch wtgui/feature", choices: ["once", "deny"], row: 21 });
  assert.deepEqual(
    p.read().map((r) => r.id),
    ["rw_turnover_fixture_2"],
    "the second raise replaces the first for that row",
  );
});
