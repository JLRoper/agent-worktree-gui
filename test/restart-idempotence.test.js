// The three small rules the restart storm needed, at their own scale: no restart without a reason, a wait that
// can be withdrawn before it runs, and a boot that does not replay a brief whose work already landed.
//
//   node --test test/restart-idempotence.test.js
//
// The controller half drives the real RestartController with a fake job store (only `list`/`runningJobs`, which is
// all the wait reads) and an injected restart command, so a test never bounces anything. The landedness half uses
// throwaway git repositories, because the rule under test IS git's answer: patch-id, tree equality and the PR —
// never "ahead by N".
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant } from "../lib/assistant.js";
import { RestartController } from "../lib/restart.js";
import { parseActions } from "../lib/assistant/actions.js";
import { judgeLanded, pickBase } from "../lib/assistant/landed.js";
import { resolveExistingTarget } from "../lib/spawn-target.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-restart-idem-"));
const home = path.join(dir, "hermes");
mkdirSync(home, { recursive: true });
writeFileSync(path.join(home, ".env"), "OPENROUTER_API_KEY=test-key\n", "utf8");

let seq = 0;
// Only what the controller's wait reads: a list of jobs with threads and statuses.
const fakeJobs = (jobs = []) => {
  const store = { jobs, list: () => store.jobs, runningJobs: () => store.jobs.filter((j) => j.status === "running") };
  return store;
};
const makeController = (over = {}) => {
  const runs = [];
  const file = over.restartFile || path.join(dir, `restart-${++seq}.json`);
  const controller = new RestartController({
    config: { restartFile: file, pythonBin: "node" },
    jobs: over.jobs || fakeJobs(),
    assistant: null,
    home,
    log: () => {},
    credentials: () => ({ url: "http://127.0.0.1:1", key: "k" }),
    // The one thing substituted: the command. The verdict (pid guard, proof) is not injectable, and no test here
    // reaches it — a restart that starts at all is the failure these tests look for.
    runGatewayRestart: () => {
      runs.push(Date.now());
      return { command: "stub gateway restart", pid: 4242, at: new Date().toISOString() };
    },
    identity: () => null,
    gatewayState: () => null,
    proveGateway: () => ({ ok: true, ms: 1, runId: "proof-1", status: "completed", output: "ok" }),
    pollMs: 40,
    identityWaitMs: 200,
    identityPollMs: 20,
    ...over,
  });
  return { controller, runs, file };
};

test("a restart with no reason is a 400, and nothing is queued", async () => {
  const { controller, runs } = makeController();
  for (const request of [{ target: "gateway" }, { target: "gateway", reason: "" }, { target: "gateway", reason: "   " }, { target: "panel", reason: null }]) {
    assert.throws(
      () => controller.request(request),
      (e) => e.status === 400 && /reason/.test(e.message),
      JSON.stringify(request),
    );
  }
  assert.equal(controller.state().queued.length, 0, "a refused request leaves no wait behind");
  await sleep(150);
  assert.equal(runs.length, 0, "and it starts nothing");
});

test("a reason is kept, trimmed, and the request is still accepted at once", async () => {
  const { controller } = makeController({ jobs: fakeJobs([{ thread: "held", status: "running" }]) });
  const rec = controller.request({ target: "gateway", reason: "  pick up the new config  ", waitFor: "held" });
  assert.equal(rec.accepted, true);
  assert.equal(rec.reason, "pick up the new config");
  assert.equal(controller.state().queued[0].waitFor, "held");
  controller.cancel(rec.id);
});

// ---- the request table: five shapes the storm produced ---------------------------------------------
// One row per failure, and each test's name states the failure it prevents rather than repeating the input.
// The controller is real; the only substitution is the restart command, so a queued entry can never bounce
// anything here. Every row also asserts the queue is exactly what the rule allows, because "refused" that still
// left a wait behind is the defect twice over.
const runCase = async (row) => {
  const ctx = await row.setup();
  let error = null;
  if (row.boot) {
    await ctx.controller.resumePending();
  } else {
    try {
      ctx.entry = ctx.controller.request(row.request);
    } catch (e) {
      error = e;
    }
  }
  return { ...ctx, error };
};
const REQUEST_CASES = [
  {
    label: "missing target",
    prevents: "a restart request with nothing named to restart",
    setup: async () => makeController({ version: "0.67.0" }),
    request: { reason: "serve the new build" },
    status: 400,
    patterns: [/needs a target/, /RESTART <gateway\|panel>/, /reason/],
    queue: 0,
  },
  {
    label: "leading pipe",
    prevents: "the grammar's separator being stored as the reason",
    setup: async () => makeController({ version: "0.67.0" }),
    request: { target: "panel", reason: "| serve 0.68.0" },
    status: 400,
    patterns: [/must not start with a pipe/, /RESTART <gateway\|panel>/, /reason itself after the pipe/],
    queue: 0,
  },
  {
    label: "stale version",
    prevents: "a second bounce for a version the panel already serves",
    setup: async () => makeController({ version: "0.67.0" }),
    request: { target: "panel", reason: "serve 0.67.0 to pick up the approvals dock" },
    status: 409,
    patterns: [/already serves/, /"0\.67\.0"/, /bounce it for nothing/],
    queue: 0,
  },
  {
    label: "second queued restart",
    prevents: "a second wait holding the slot without naming the entry that blocks it",
    setup: async () => {
      const ctx = makeController({ version: "0.67.0", jobs: fakeJobs([{ thread: "held", status: "running" }]) });
      ctx.first = ctx.controller.request({ target: "gateway", reason: "pick up the new config", waitFor: "held" });
      return ctx;
    },
    request: { target: "gateway", reason: "a second ask", waitFor: "held" },
    status: 409,
    patterns: (ctx) => [new RegExp(`already queued \\(${ctx.first.id}\\)`), /pick up the new config/, /cancel it before asking again/],
    queue: 1,
  },
  {
    label: "boot drop",
    prevents: "a queued entry recorded for a version already served replaying on the next boot",
    setup: async () => {
      const file = path.join(dir, `restart-boot-${++seq}.json`);
      writeFileSync(
        file,
        JSON.stringify({
          queued: [
            { id: "old00001", target: "gateway", reason: "serve the old build", waitFor: "held", version: "0.66.0", queuedAt: new Date().toISOString() },
          ],
        }),
        "utf8",
      );
      return makeController({ restartFile: file, version: "0.67.0" });
    },
    boot: true,
    status: null,
    queue: 0,
  },
];

for (const row of REQUEST_CASES) {
  test(`${row.label} — ${row.prevents}`, async () => {
    const ctx = await runCase(row);
    if (row.status) {
      assert.ok(ctx.error, `${row.label}: the request was refused`);
      assert.equal(ctx.error.status, row.status);
      const patterns = typeof row.patterns === "function" ? row.patterns(ctx) : row.patterns;
      for (const re of patterns) assert.match(ctx.error.message, re);
    }
    assert.equal(ctx.controller.state().queued.length, row.queue, "the queue is exactly what the rule allows");
    if (row.boot) {
      const line = ctx.controller.state().journal.find((j) => /dropped queued/.test(j.text));
      assert.ok(line, "the boot drop is in the journal");
      assert.match(String(line.text), /old00001/);
      assert.match(String(line.text), /0\.66\.0/);
      assert.match(String(line.text), /0\.67\.0/);
    }
    await sleep(150);
    assert.equal(ctx.runs.length, 0, "nothing restarted");
    // The row's own wait (the duplicate case's first entry) must not outlive the test: a loop polling a thread
    // that never ends is a test run that never exits.
    if (ctx.first && ctx.controller.state().queued.some((e) => e.id === ctx.first.id)) ctx.controller.cancel(ctx.first.id);
  });
}

test("a version this panel does not serve is still a reason to restart", async () => {
  // The guard refuses the version ALREADY served, not every number in a reason: a bump on disk that this process
  // has not picked up is exactly the restart worth queueing.
  const { controller } = makeController({ version: "0.67.0", jobs: fakeJobs([{ thread: "held", status: "running" }]) });
  const rec = controller.request({ target: "gateway", reason: "serve 0.68.0, which is on disk but not running", waitFor: "held" });
  assert.equal(rec.accepted, true);
  assert.equal(rec.version, "0.67.0");
  assert.equal(controller.state().queued.length, 1);
  controller.cancel(rec.id);
});

test("a boot keeps a queued entry for a version this panel does not serve yet", async () => {
  // The other half of the drop rule: `<=` is a filter, not a policy against restoring the queue. A boot that
  // dropped everything would make the version recorded on the entry meaningless.
  const file = path.join(dir, `restart-boot-keep-${++seq}.json`);
  writeFileSync(
    file,
    JSON.stringify({
      queued: [
        { id: "new00001", target: "gateway", reason: "serve 0.68.0 after the bump", waitFor: "held", version: "0.68.0" },
      ],
    }),
    "utf8",
  );
  const jobs = fakeJobs([{ id: "job-hold", thread: "held", status: "running" }]);
  const { controller, runs } = makeController({ restartFile: file, version: "0.67.0", jobs });
  await controller.resumePending();
  await sleep(30);
  const queued = controller.state().queued;
  assert.equal(queued.length, 1);
  assert.equal(queued[0].reason, "serve 0.68.0 after the bump");
  assert.equal(queued[0].version, "0.68.0");
  assert.equal(queued[0].state, "waiting");
  controller.cancel(queued[0].id);
  await sleep(120);
  assert.equal(runs.length, 0);
});
// ---- a queued entry is ONE bounce ------------------------------------------------------------
// Two panel bounces ten minutes apart, the second carrying the first one's reason on a tree that had moved
// on since: the ledger's entry had run, but nothing on disk said so (`"reason": null`, `"resumedAt": null`).
// An entry is consumed when it runs — its id goes into the ledger with the moment it was resumed, and the
// queue stops naming it — and a boot handed that id again refuses it by name instead of executing it.
const ledgerController = (file) => {
  let executions = 0;
  let shutdowns = 0;
  let proofs = 0;
  const controller = new RestartController({
    config: { restartFile: file },
    jobs: {
      list: () => [],
      runningJobs: () => [],
      reconcileRestored: async () => [],
    },
    home,
    version: "1.0.0",
    log: () => {},
    credentials: () => null,
    proveGateway: () => {
      proofs += 1;
      return { ok: true, stage: "turn", runId: "proof-ledger", status: "completed", output: "PANEL-RESTART-OK", ms: 3 };
    },
    spawnPanel: () => {
      executions += 1;
      return { command: "stub panel", pid: 5150, at: new Date().toISOString() };
    },
    shutdown: () => {
      shutdowns += 1;
    },
    pollMs: 10,
  });
  return { controller, ran: () => executions, shutdowns: () => shutdowns, proofs: () => proofs };
};
const waitUntil = async (fn, what, timeoutMs = 5_000) => {
  const until = Date.now() + timeoutMs;
  for (;;) {
    if (fn()) return;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(20);
  }
};

test("a panel entry is consumed when it runs, with its id and a resumedAt on the ledger", async () => {
  const file = path.join(dir, `restart-consumed-${++seq}.json`);
  const { controller, ran, shutdowns } = ledgerController(file);
  const rec = controller.request({ target: "panel", reason: "serve 1.2.0 after the landing", waitFor: "no-thread" });
  await waitUntil(() => ran() === 1, "the entry to run");
  assert.equal(shutdowns(), 1, "the panel exits through the shared shutdown path");

  const ledger = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(ledger.id, rec.id, "the ledger names the entry that bounced it");
  assert.equal(ledger.reason, "serve 1.2.0 after the landing", "…and what it was for");
  assert.equal(ledger.resumedAt, null, "…and that the replacement has not resumed it yet");
  const consumed = (ledger.consumed || []).find((e) => e.id === rec.id);
  assert.ok(consumed, "the id is on the consumed list");
  assert.match(String(consumed.resumedAt || ""), /^\d{4}-\d{2}-\d{2}T/, "…with the moment it was consumed");
  assert.equal(consumed.reason, "serve 1.2.0 after the landing", "…and its reason, so the ledger can say what ran");
  assert.equal((ledger.queued || []).filter((e) => e.id === rec.id).length, 0, "the persisted queue no longer asks for it");
});

test("a replay of a consumed id is refused with a journal line instead of executed", async () => {
  const file = path.join(dir, `restart-replay-${++seq}.json`);
  const first = ledgerController(file);
  const rec = first.controller.request({ target: "panel", reason: "serve 1.2.0 after the landing", waitFor: "no-thread" });
  await waitUntil(() => first.ran() === 1, "the first entry to run");

  // The stale ledger a death between the write and the replacement leaves: the same entry still in `queued`.
  const ledger = JSON.parse(readFileSync(file, "utf8"));
  ledger.queued = [
    {
      id: rec.id,
      target: "panel",
      reason: rec.reason,
      waitFor: "no-thread",
      version: "2.0.0",
      requestedBy: "reader",
      queuedAt: new Date().toISOString(),
      state: "queued",
    },
  ];
  writeFileSync(file, JSON.stringify(ledger), "utf8");

  const second = ledgerController(file);
  await second.controller.resumePending();
  await sleep(150);
  assert.equal(second.ran(), 0, "the replay was not executed");
  assert.equal(second.controller.state().queued.length, 0, "…and it was not left in the queue");
  const line = second.controller.state().journal.find((j) => /refused a replay/.test(String(j.text || "")));
  assert.ok(line, "the refusal is journalled");
  assert.match(String(line.text), new RegExp(rec.id), "…naming the id");
  assert.match(String(line.text), /already ran at/, "…and saying that it already ran, with when");
});

test("a queued entry whose reason is null is refused at boot, with a journal line", async () => {
  const file = path.join(dir, `restart-null-reason-${++seq}.json`);
  writeFileSync(
    file,
    JSON.stringify({
      queued: [{ id: "null0001", target: "panel", reason: null, waitFor: "no-thread", version: "2.0.0", queuedAt: new Date().toISOString() }],
    }),
    "utf8",
  );
  const { controller, ran } = ledgerController(file);
  await controller.resumePending();
  await sleep(150);
  assert.equal(ran(), 0, "a bounce that cannot say what it is for is not run");
  assert.equal(controller.state().queued.length, 0);
  const line = controller.state().journal.find((j) => /records a null reason/.test(String(j.text || "")));
  assert.ok(line, "the refusal is journalled");
  assert.match(String(line.text), /null0001/);
});

test("a request with a null reason is a 400 at the queue, and nothing is queued", () => {
  const { controller, ran } = ledgerController(path.join(dir, `restart-null-request-${++seq}.json`));
  assert.throws(() => controller.request({ target: "panel", reason: null }), (e) => e.status === 400 && /reason/.test(e.message));
  assert.equal(controller.state().queued.length, 0);
  assert.equal(ran(), 0);
});

test("the grammar's pipe is a separator: RESTART panel | <why> keeps the reason, not the pipe", () => {
  const parsed = parseActions("SPAWN-worthy summary follows.\nRESTART panel | serve 0.68.0 after the bump");
  assert.equal(parsed.restart.length, 1);
  assert.equal(parsed.restart[0].target, "panel");
  assert.equal(parsed.restart[0].reason, "serve 0.68.0 after the bump");
  const bare = parseActions("RESTART | serve 0.68.0");
  assert.equal(bare.restart.length, 1, "a line with no target is still an attempt, not a silent drop");
  assert.equal(bare.restart[0].target, "");
  assert.equal(bare.restart[0].reason, "serve 0.68.0");
});

test("a waiting entry can be cancelled, and then the restart never runs", async () => {
  const jobs = fakeJobs([{ thread: "held", status: "running" }]);
  const { controller, runs } = makeController({ jobs });
  const rec = controller.request({ target: "gateway", reason: "a wait worth dropping", waitFor: "held" });
  await sleep(120); // let the loop reach its poll
  assert.equal(controller.state().queued[0].state, "waiting");

  const out = controller.cancel(rec.id);
  assert.equal(out.dropped, true);
  assert.equal(out.id, rec.id);
  assert.equal(out.queue.length, 0);
  assert.equal(controller.state().queued.length, 0);
  assert.ok(controller.state().journal.some((j) => /cancelled before it ran/.test(j.text)), "the withdrawal is journalled");
  assert.equal(controller.state().last, null, "a cancelled wait is not a restart");

  // The turn it was waiting for ends. Without the loop's own check the entry would now execute.
  jobs.jobs[0].status = "done";
  await sleep(400);
  assert.equal(runs.length, 0, "the wait ended and nothing restarted");
  assert.equal(controller.state().running, null);
  assert.equal(controller.state().last, null);
});

test("cancelling is about a wait only: an unknown id is null, an empty id is a 400", async () => {
  const { controller } = makeController();
  assert.equal(controller.cancel("nope"), null);
  assert.throws(() => controller.cancel(""), (e) => e.status === 400);
});

// ---- the landedness rule -------------------------------------------------------------------------
const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=Test", "-c", `user.email=${["tester", "example.invalid"].join(String.fromCharCode(64))}`, "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
    windowsHide: true,
  }).trim();
const repo = (name) => {
  const p = path.join(dir, name);
  mkdirSync(p, { recursive: true });
  git(p, "init", "-q", "-b", "main");
  writeFileSync(path.join(p, "README.md"), "# fixture\n", "utf8");
  git(p, "add", ".");
  git(p, "commit", "-q", "-m", "first");
  return p;
};

test("a branch ahead by one whose commit was cherry-picked has LANDED (patch-id, not a count)", async () => {
  const p = repo("cherry");
  git(p, "checkout", "-q", "-b", "feature/brief");
  writeFileSync(path.join(p, "brief.txt"), "the brief\n", "utf8");
  git(p, "add", ".");
  git(p, "commit", "-q", "-m", "the brief");
  const sha = git(p, "rev-parse", "HEAD");
  git(p, "checkout", "-q", "main");
  // The base moves on first, so the cherry-pick cannot reproduce the same commit object.
  writeFileSync(path.join(p, "base.txt"), "the base moved\n", "utf8");
  git(p, "add", ".");
  git(p, "commit", "-q", "-m", "the base moves on");
  git(p, "cherry-pick", sha);

  assert.equal(git(p, "rev-list", "--count", "main..feature/brief"), "1", "the fixture is ahead — a count would call it unlanded");
  assert.match(git(p, "cherry", "-v", "main", "feature/brief"), /^- /, "and every commit of its own is on main by patch-id");

  const verdict = await judgeLanded({ tree: p, branch: "feature/brief" });
  assert.equal(verdict.landed, true);
  assert.equal(verdict.evidence, "patch-id");
  assert.equal(await pickBase(p), "main");
});

test("a branch whose tree is main's tree has LANDED (nothing left to replay)", async () => {
  const p = repo("tree");
  git(p, "checkout", "-q", "-b", "feature/noop");
  writeFileSync(path.join(p, "temp.txt"), "added\n", "utf8");
  git(p, "add", ".");
  git(p, "commit", "-q", "-m", "add it");
  git(p, "rm", "-q", "temp.txt");
  git(p, "commit", "-q", "-m", "and take it away");
  assert.equal(git(p, "rev-parse", "feature/noop^{tree}"), git(p, "rev-parse", "main^{tree}"), "the fixture's trees are identical");
  const verdict = await judgeLanded({ tree: p, branch: "feature/noop" });
  assert.equal(verdict.landed, true);
  assert.equal(verdict.evidence, "tree");
});

test("a branch with work main does not hold has NOT landed", async () => {
  const p = repo("open");
  git(p, "checkout", "-q", "-b", "feature/open");
  writeFileSync(path.join(p, "open.txt"), "unfinished\n", "utf8");
  git(p, "add", ".");
  git(p, "commit", "-q", "-m", "not on main");
  const verdict = await judgeLanded({ tree: p, branch: "feature/open" });
  assert.equal(verdict.landed, false);
  assert.equal(verdict.gone, undefined);
  assert.match(verdict.why, /holds work main does not|main does not/);
});

test("a tree that is gone is a skip with a reason — never a guess at another tree", async () => {
  const verdict = await judgeLanded({ tree: path.join(dir, "no-such-tree"), branch: "feature/whatever" });
  assert.equal(verdict.landed, false);
  assert.equal(verdict.gone, true);
  assert.match(verdict.why, /tree is gone/);
});

test("a merged PR is the last authority when git cannot see the landing (a squash)", async () => {
  const p = repo("pr");
  git(p, "checkout", "-q", "-b", "feature/squashed");
  writeFileSync(path.join(p, "squash.txt"), "squashed\n", "utf8");
  git(p, "add", ".");
  git(p, "commit", "-q", "-m", "the brief");
  // The branch's work is NOT on main here — only the merged PR says it landed.
  const withoutPr = await judgeLanded({ tree: p, branch: "feature/squashed" });
  assert.equal(withoutPr.landed, false);
  const withPr = await judgeLanded({ tree: p, branch: "feature/squashed", pr: { number: 12, state: "MERGED" } });
  assert.equal(withPr.landed, true);
  assert.equal(withPr.evidence, "pr");
  assert.match(withPr.why, /#12/);
});

// ---- the replay itself: a debt whose tree is not there -------------------------------------------
//
// `judgeLanded` answers `gone` for a tree that is missing or that is only a SHELL — an empty `.worktrees/`
// directory the removal left behind, where every `git -C` call walks up and answers for the primary checkout.
// skipLandedReplays used to read that verdict and then drop it (`if (!verdict.landed) continue;`), so the debt
// stayed owed, the digest kept advertising it, and every boot re-issued it. These drive the pass itself.
const replayBoard = async (t, project) => {
  const store = await mkdtemp(path.join(tmpdir(), "wtgui-replay-"));
  const started = [];
  // One project, or several: the cross-project case needs a registry a bare name could be matched in more than once.
  const projects = (Array.isArray(project) ? project : [project]).map((p) => ({ name: path.basename(p), path: p, mainBranch: "main", remote: "origin" }));
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(store, "jobs.json"),
      defaultCwd: store,
      assistantFile: path.join(store, "assistant.json"),
      charterFile: path.join(store, "assistant-charter.md"),
    },
    jobs: {
      list: () => [],
      get: () => null,
      firstOfThread: () => null,
      busyFor: () => ({ held: false, where: null, by: [] }),
    },
    getProjects: () => projects,
    spawner: async (spec) => {
      started.push(spec);
      return null;
    },
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(async () => {
    clearTimeout(assistant.persistTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    await rm(store, { recursive: true, force: true });
  });
  return { assistant, started };
};
const debt = (over = {}) => ({
  id: "debt0001",
  turnId: "turn-debt",
  thread: "wtgui-landed-brief",
  at: Date.now() - 10 * 60_000,
  target: "(none)",
  existing: true,
  prompt: "the brief whose tree is not there",
  outcome: "lost",
  tree: null,
  branch: null,
  ...over,
});

test("an EMPTY leftover directory is not a tree: the verdict is `gone`, not the primary checkout's branch", async () => {
  // The shape that made the 0.58.2 boot read a dead tree as landed: the worktree was removed and the empty
  // directory stayed behind, so `existsSync` said yes and `git rev-parse --abbrev-ref HEAD` inside it said `main`
  // — the PRIMARY checkout's branch, already in origin/main.
  const p = repo("replay-husk");
  const husk = path.join(p, ".worktrees", "landed-brief-bdf617");
  mkdirSync(husk, { recursive: true });
  assert.deepEqual(readdirSync(husk), [], "the fixture is an EMPTY directory that still exists");
  assert.equal(git(husk, "rev-parse", "--abbrev-ref", "HEAD"), "main", "…and git inside it answers for the primary checkout");

  const verdict = await judgeLanded({ tree: husk, branch: "wtgui/landed-brief-bdf617" });
  assert.equal(verdict.gone, true, "an empty directory where a tree used to be is GONE");
  assert.equal(verdict.landed, false);
  assert.match(verdict.why, /leftover directory/);
  assert.match(verdict.why, /replay-husk/, "the reason names the checkout git would answer for");
});

test("a debt whose tree is a leftover directory is SETTLED, journalled and not started", async (t) => {
  const p = repo("replay-settle-husk");
  const husk = path.join(p, ".worktrees", "landed-brief-da6402");
  mkdirSync(husk, { recursive: true });
  const { assistant, started } = await replayBoard(t, p);
  assistant.spawnIntents = [debt({ target: husk, tree: husk, branch: "wtgui/landed-brief-da6402" })];

  const out = await assistant.skipLandedReplays();
  assert.equal(out.length, 1, "the debt is settled rather than left owed");
  assert.equal(assistant.spawnIntents[0].outcome, "landed");
  assert.match(String(assistant.spawnIntents[0].landedWhy), /leftover directory/);
  assert.equal(started.length, 0, "no replay was started");

  const line = assistant.journal.find((j) => j.kind === "replay-skipped");
  assert.ok(line, "the skip is journalled");
  assert.match(String(line.text), /replay skipped: already landed/);
  assert.match(String(line.text), /leftover directory/);
  assert.match(String(line.text), /nothing was started/);
  assert.doesNotMatch(assistant.digest(), /the brief whose tree is not there/, "the digest stops advertising the debt");
});

test("a debt written before the tree and branch were recorded is settled too", async (t) => {
  // Every SPAWN recorded before #213 carries no tree at all, and `tree = ""` fell through the same
  // `!verdict.landed` continue — so those debts were re-advertised on every boot as well.
  const p = repo("replay-bare");
  const { assistant, started } = await replayBoard(t, p);
  assistant.spawnIntents = [debt({ target: path.basename(p), existing: false })];

  const out = await assistant.skipLandedReplays();
  assert.equal(out.length, 1);
  assert.equal(assistant.spawnIntents[0].outcome, "landed");
  assert.match(String(assistant.spawnIntents[0].landedWhy), /names no tree/);
  assert.equal(started.length, 0);
  assert.match(String(assistant.journal.find((j) => j.kind === "replay-skipped")?.text || ""), /names no tree at all/);
});

test("a debt whose tree is missing outright is settled as gone", async (t) => {
  const p = repo("replay-missing");
  const gone = path.join(p, ".worktrees", "vanished-brief-9bfebb");
  const { assistant, started } = await replayBoard(t, p);
  assistant.spawnIntents = [debt({ target: gone, tree: gone, branch: "wtgui/vanished-brief-9bfebb" })];

  const out = await assistant.skipLandedReplays();
  assert.equal(out.length, 1);
  assert.equal(assistant.spawnIntents[0].outcome, "landed");
  assert.match(String(assistant.spawnIntents[0].landedWhy), /tree is gone/);
  assert.equal(started.length, 0);
});

test("a SPAWN line that matches a settled debt is refused, not carried out again", async (t) => {
  // Settling the debt is bookkeeping on the sentry's loop; the tree is cut by `applyActions`, and that path never
  // read the debt's outcome. So a line settled as landed could still be carried out — which is exactly what a boot
  // does when it re-reads one of the assistant's old turns: `harvested` holds 50 turn ids, the oldest fall out, and
  // the turn reads as one this process never harvested. Measured on the 0.59.0 boot: `065afb5b` was settled
  // "it names no tree at all" at 10:44:58.691 and the same record was carried out at 10:45:08, cutting a fresh tree
  // from df3b95d for a brief that had landed as #212.
  const p = repo("replay-guard");
  const gone = path.join(p, ".worktrees", "task-1-make-the-queue-ro-2d2c78");
  const { assistant, started } = await replayBoard(t, p);
  assistant.settings.spawn = "auto"; // at `ask` a line becomes a card instead of reaching the spawner
  const name = path.basename(p);
  assistant.spawnIntents = [
    debt({ turnId: "turn-settled", target: name, existing: false, prompt: "the brief whose tree is not there", tree: gone, branch: "wtgui/gone-2d2c78" }),
  ];
  await assistant.skipLandedReplays({ force: true });
  assert.equal(assistant.spawnIntents[0].outcome, "landed", "the debt is settled first");

  await assistant.applyActions({ id: "turn-settled", thread: "panel-assistant", lines: [] }, parseActions(`SPAWN KIND research ${name} | the brief whose tree is not there`));
  assert.equal(started.length, 0, "the settled line cut no tree and started no run");
  const line = assistant.journal.find((j) => j.kind === "spawn-replay-refused");
  assert.ok(line, "the refusal is journalled");
  assert.match(String(line.text), /already landed/);
  assert.match(String(line.text), /was not carried out again/);
  assert.equal(assistant.spawnIntents.length, 1, "the refusal did not book a second debt for the same line");

  // …and the same words in a NEW turn are a new line: the guard is about one line, not about the brief.
  await assistant.applyActions({ id: "turn-new", thread: "panel-assistant", lines: [] }, parseActions(`SPAWN KIND research ${name} | the brief whose tree is not there`));
  assert.equal(started.length, 1, "a new turn's line is still carried");
});

test("a restart wake settles the debt BEFORE the wake is composed", async (t) => {
  // The digest rides in the preamble, and the preamble is built when the turn starts — so a settle that runs on
  // the next sentry pass arrives after the turn has already read the debt. `wakeAfterRestart` therefore settles
  // first, and this pins the order rather than the outcome: at the moment the wake is composed, the debt must
  // already read landed.
  const p = repo("replay-order");
  const vanished = path.join(p, ".worktrees", "vanished-brief-order");
  const { assistant } = await replayBoard(t, p);
  assistant.spawnIntents = [debt({ turnId: "turn-order", target: vanished, tree: vanished, branch: "wtgui/vanished-order" })];
  const composed = [];
  assistant.say = async (text) => {
    composed.push({ outcome: assistant.spawnIntents[0].outcome, text: String(text) });
    return { id: "wake-job" };
  };

  await assistant.wakeAfterRestart([], { target: "gateway", reason: "the gate's own restart" });
  await sleep(350);
  assert.equal(composed.length, 1, "the restart produced one wake");
  assert.equal(composed[0].outcome, "landed", "the debt was already settled when the wake was composed");
  assert.equal(assistant.spawnIntents[0].outcome, "landed");
  assert.doesNotMatch(assistant.digest(), /the brief whose tree is not there/, "the digest the turn would read carries no owed line");
  assert.match(composed[0].text, /settled before this wake/, "the wake says it settled one, so the reader is not left inferring a silent pass");
});

test("a live tree holding work main does not have is NOT settled — the skip must not over-reach", async (t) => {
  const p = repo("replay-live");
  const wt = path.join(p, ".worktrees", "live-brief-abc123");
  git(p, "checkout", "-q", "-b", "wtgui/live-brief-abc123");
  writeFileSync(path.join(p, "live.txt"), "not on main\n", "utf8");
  git(p, "add", ".");
  git(p, "commit", "-q", "-m", "the brief main does not hold");
  git(p, "checkout", "-q", "main");
  git(p, "worktree", "add", "-q", wt, "wtgui/live-brief-abc123");
  const { assistant, started } = await replayBoard(t, p);
  assistant.spawnIntents = [debt({ target: wt, tree: wt, branch: "wtgui/live-brief-abc123" })];

  const out = await assistant.skipLandedReplays();
  assert.equal(out.length, 0, "work main does not hold is not a landing");
  assert.equal(assistant.spawnIntents[0].outcome, "lost");
  assert.equal(started.length, 0);
  assert.match(assistant.digest(), /the brief whose tree is not there/, "…and it stays on the digest as owed");
});

test("a SPAWN IN a leftover directory is refused, and the refusal names the checkout it would have run in", async () => {
  // The other end of the same bug: the route accepted the husk (`isDir` was true), so the replay's run got the
  // husk as its cwd and every git call in it answered for the primary checkout.
  const p = repo("resolve-husk");
  const husk = path.join(p, ".worktrees", "gone-brief-da6402");
  mkdirSync(husk, { recursive: true });
  const projects = [{ name: "resolve-husk", path: p }];

  const refused = await resolveExistingTarget({ target: husk, projects });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, "leftover");
  assert.match(refused.error, /not a tree any more/);
  assert.match(refused.error, /resolve-husk/, "the refusal says which checkout would have run it");

  const own = await resolveExistingTarget({ target: p, projects });
  assert.equal(own.ok, true, "a project's own checkout is still a tree to start in");
});

// ---- a SPAWN IN that names its tree by a BARE WORKTREE NAME -----------------------------------------
//
// `judgeLanded` stats whatever string it is handed relative to this process's cwd, so a debt whose target is a bare
// directory name read as GONE, and gone settles the debt as landed. Measured 2026-12-02: two SPAWN IN lines naming
// `baseLabel-9b043b` were settled as "already landed - its tree is gone" while row #859's four commits waited. The
// guard now resolves the name to the path the CUT would start in, and a name it cannot resolve stays owed.

test("a bare SPAWN IN name is resolved to its live worktree, so the debt stays owed and the line still starts", async (t) => {
  const p = repo("replay-bare-name");
  // A tree of this project, holding a commit main does not have, named only by its directory name on the debt.
  git(p, "checkout", "-q", "-b", "wtgui/named-brief-abc123");
  writeFileSync(path.join(p, "named.txt"), "unlanded\n", "utf8");
  git(p, "add", ".");
  git(p, "commit", "-q", "-m", "the brief main does not hold");
  git(p, "checkout", "-q", "main");
  const wt = path.join(p, ".worktrees", "named-brief-abc123");
  git(p, "worktree", "add", "-q", wt, "wtgui/named-brief-abc123");

  const { assistant, started } = await replayBoard(t, p);
  assistant.settings.spawn = "auto";
  assistant.spawnIntents = [debt({ turnId: "turn-bare-name", target: "named-brief-abc123", existing: true, outcome: null, prompt: "the named brief" })];

  // The resolution itself lands on the tree the cut would start in, not on this process's cwd.
  const where = await assistant.replayTreeFor(assistant.spawnIntents[0]);
  assert.equal(where.ok, true);
  assert.equal(path.resolve(where.path).toLowerCase(), path.resolve(wt).toLowerCase());
  assert.equal(where.resolved, true, "the name was resolved, not taken as written");

  // The measured shape too: the debt names a row whose own `worktree` field carries the full path (row #859). That
  // field is used first, and only because its directory name is the name on the line.
  assistant.assistants = [{ id: "assistant-1", name: "Assistant 1" }];
  const queueFile = assistant.queuePathOf({ id: "assistant-1" });
  mkdirSync(path.dirname(queueFile), { recursive: true });
  writeFileSync(queueFile, JSON.stringify({ nextId: 8, tasks: [{ id: 7, title: "the named row", state: "queued", project: "replay-bare-name", worktree: wt }] }), "utf8");
  const byRow = await assistant.replayTreeFor({ ...assistant.spawnIntents[0], taskId: 7 });
  assert.equal(byRow.ok, true);
  assert.equal(path.resolve(byRow.path).toLowerCase(), path.resolve(wt).toLowerCase(), "the row's own worktree is the tree");

  const out = await assistant.skipLandedReplays();
  assert.equal(out.length, 0, "a live tree holding work is not settled");
  assert.equal(assistant.spawnIntents[0].outcome, null, "the debt stays owed");
  assert.equal(started.length, 0, "the pass starts nothing itself");
  assert.equal(assistant.journal.some((j) => j.kind === "replay-skipped"), false, "nothing was settled as landed");

  // The line is carried on the next turn: the guard did not settle it as landed, so it is not refused as a replay.
  await assistant.applyActions({ id: "turn-bare-name", thread: "panel-assistant", lines: [] }, parseActions("SPAWN IN named-brief-abc123 | the named brief"));
  assert.equal(started.length, 1, "the line reached the spawner instead of being refused as already landed");
  assert.equal(started[0].existing, true);
  assert.equal(started[0].target, "named-brief-abc123");
});

test("a bare SPAWN IN name that matches no worktree stays OWED, and the journal says why", async (t) => {
  const p = repo("replay-bare-none");
  const { assistant, started } = await replayBoard(t, p);
  // The trap: the row names the project's own checkout (already on main, so `landed`), while the line names a tree
  // that does not exist. A guard that trusted the row's worktree without tying it to the name would settle this debt
  // as landed against another brief's tree.
  assistant.assistants = [{ id: "assistant-1", name: "Assistant 1" }];
  const queueFile = assistant.queuePathOf({ id: "assistant-1" });
  mkdirSync(path.dirname(queueFile), { recursive: true });
  writeFileSync(queueFile, JSON.stringify({ nextId: 8, tasks: [{ id: 7, title: "a row that moved on", state: "queued", project: "replay-bare-none", worktree: p }] }), "utf8");
  assistant.spawnIntents = [debt({ turnId: "turn-bare-none", target: "no-such-tree-fd9c21", existing: true, taskId: 7, outcome: null, prompt: "the missing brief" })];

  const out = await assistant.skipLandedReplays();
  assert.equal(out.length, 0, "an unresolvable name is not a landing");
  assert.equal(assistant.spawnIntents[0].outcome, null, "the debt stays owed");
  assert.equal(assistant.spawnIntents[0].landedWhy || null, null, "no landing reason was written");
  assert.equal(started.length, 0);
  const line = assistant.journal.find((j) => j.kind === "replay-unresolved");
  assert.ok(line, "the held pass is journalled");
  assert.match(String(line.text), /no-such-tree-fd9c21/, "the line names the target");
  assert.match(String(line.text), /could not be resolved/);
  assert.match(String(line.text), /stays owed/);
  assert.match(String(line.text), /nothing was settled/);

  // The shape the 2026-12-02 skip was measured in: a debt already reported LOST. It stays lost rather than reading
  // landed, so the digest keeps naming it and the reader still sees the work waiting.
  assistant.spawnIntents[0].outcome = "lost";
  const second = await assistant.skipLandedReplays({ force: true });
  assert.equal(second.length, 0, "a lost debt with an unresolvable name is not settled either");
  assert.equal(assistant.spawnIntents[0].outcome, "lost", "it is still reported lost, not landed");
  assert.equal(assistant.spawnIntents[0].landedAt, undefined, "no landing time was written");
  assert.match(assistant.digest(), /the missing brief/, "the digest keeps advertising the debt");
});

test("a FULL path is judged exactly as before: a missing one is still gone and settled", async (t) => {
  const p = repo("replay-full-path");
  // A live tree whose directory name is the basename of the missing path. Resolving a full path by NAME would find
  // this tree and leave the debt owed; a full path must not be resolved at all.
  git(p, "checkout", "-q", "-b", "wtgui/twins-brief-4a8e01");
  writeFileSync(path.join(p, "twins.txt"), "unlanded\n", "utf8");
  git(p, "add", ".");
  git(p, "commit", "-q", "-m", "the twin brief");
  git(p, "checkout", "-q", "main");
  git(p, "worktree", "add", "-q", path.join(p, ".worktrees", "twins-brief-4a8e01"), "wtgui/twins-brief-4a8e01");
  const missing = path.join(p, ".worktrees", "old-place", "twins-brief-4a8e01");

  const { assistant, started } = await replayBoard(t, p);
  assistant.spawnIntents = [debt({ turnId: "turn-full-path", target: missing, tree: missing, existing: true, branch: "wtgui/twins-brief-4a8e01" })];

  const out = await assistant.skipLandedReplays();
  assert.equal(out.length, 1, "a missing full path is still settled");
  assert.equal(assistant.spawnIntents[0].outcome, "landed");
  assert.match(String(assistant.spawnIntents[0].landedWhy), /tree is gone/);
  assert.equal(assistant.journal.some((j) => j.kind === "replay-unresolved"), false, "a full path is never resolved by name");
  assert.equal(started.length, 0);
});

test("a bare name matching ANOTHER project's worktree is not resolved into that tree", async (t) => {
  const a = repo("cross-home");
  const b = repo("cross-other");
  // Project B has a live worktree whose directory name is the bare name the debt carries. It is NOT this debt's tree.
  git(b, "checkout", "-q", "-b", "wtgui/shared-name-7c1d02");
  writeFileSync(path.join(b, "shared.txt"), "b's work\n", "utf8");
  git(b, "add", ".");
  git(b, "commit", "-q", "-m", "b's brief");
  git(b, "checkout", "-q", "main");
  git(b, "worktree", "add", "-q", path.join(b, ".worktrees", "shared-name-7c1d02"), "wtgui/shared-name-7c1d02");

  const { assistant } = await replayBoard(t, [a, b]);
  // The row the debt names belongs to project A and names no worktree: the line is about A, so A is the search space.
  assistant.assistants = [{ id: "assistant-1", name: "Assistant 1" }];
  const queueFile = assistant.queuePathOf({ id: "assistant-1" });
  mkdirSync(path.dirname(queueFile), { recursive: true });
  writeFileSync(queueFile, JSON.stringify({ nextId: 8, tasks: [{ id: 7, title: "a row of project A", state: "queued", project: "cross-home" }] }), "utf8");
  const intent = debt({ turnId: "turn-cross", target: "shared-name-7c1d02", existing: true, taskId: 7, outcome: null, prompt: "the cross project brief" });
  assistant.spawnIntents = [intent];

  const where = await assistant.replayTreeFor(intent);
  assert.equal(where.ok, false, "the name is not resolved into the other project's tree");
  assert.doesNotMatch(String(where.why), /holds work/, "no verdict was taken from the other project's tree");

  const out = await assistant.skipLandedReplays();
  assert.equal(out.length, 0);
  assert.equal(assistant.spawnIntents[0].outcome, null, "the debt stays owed");
  assert.match(String(assistant.journal.find((j) => j.kind === "replay-unresolved")?.text || ""), /stays owed/);

  // With no row to say which project the line is about, a name is not matched across projects either.
  const alone = await assistant.replayTreeFor({ target: "shared-name-7c1d02", existing: true });
  assert.equal(alone.ok, false);
  assert.match(String(alone.why), /no one project/);
});
