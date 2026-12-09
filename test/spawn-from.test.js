// A SPAWN that cuts its tree from a NAMED parent ref (`SPAWN FROM <ref> <project>`).
//
// ae6888ca made the turnover branch first-class: a project can name the branch its work rolls up into, a plain cut
// starts from it instead of from whatever the checkout stands on, the parent book records it, and the landing
// paragraph says "merge locally, do not push". What it could not do is let a SPAWN name a DIFFERENT parent for one
// cut: `from` existed only as the fan-out's base commit, and a name passed there was handed to `worktree add` with no
// sha and (worse) recorded as a tree with no parent at all.
//
// What is pinned here, each one a way this can look right and be wrong:
//
//   1. the LINE: `FROM <ref>` is read off the SPAWN's target and is not part of the project name, with or without a
//      leading task id, and `SPAWN IN` still reads as a tree that already stands (no parent, nothing cut);
//   2. the PROMPT offers the shape, because a grammar the model is not told is a line the panel silently drops;
//   3. the CUT: the tree is cut at the named branch's commit, not at the checkout's, and the parent book records
//      `parent: <ref>`, `parentSource: "cut"` and the RESOLVED sha - that triple is what the chart and a later
//      roll-up read;
//   4. a LANDING branch named on purpose is recorded as the parent (main is a name, not "unknown"), and the
//      project's turnover branch does not override the paragraph for a cut the caller pinned to main;
//   5. a ref that resolves to NOTHING refuses the line, cuts nothing and posts no run - never a fallback to the
//      checkout, which would put the tree somewhere nobody asked for;
//   6. the CARD: `ask` mode records the ref on the card and on its evidence, and the press cuts from it - a card that
//      forgot the ref would start the worker on the checkout's branch, which is the one thing the line said not to do.
//
// Driven through the REAL parser, the REAL assistant harvest, the REAL spawner (lib/features/spawn.js
// `assistantSpawnRun`), the REAL `Jobs.create`/`makeWorktree` and a real repository: a stub gateway only counts what
// it was asked to start.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant, ASSISTANT_THREAD } from "../lib/assistant.js";
import { createSpawn } from "../lib/features/spawn.js";
import { ParentBook } from "../lib/parents.js";
import { actionGrammar, parseActions } from "../lib/assistant/actions.js";

const slash = (p) => String(p).replace(/\\/g, "/");
const turn = (id, line) => ({ id, thread: ASSISTANT_THREAD, lines: [{ kind: "text", text: line, at: Date.now(), lid: Math.random() }] });

// ---- 1: the line, and the grammar it is documented in ----------------------------------------------------------
test("`FROM <ref>` is read off a SPAWN line and the prompt offers the shape", () => {
  const plain = parseActions("SPAWN KIND research FROM feature/roll-up demo | carry the docs").spawn[0];
  assert.equal(plain.target, "demo", "the ref is not part of the project name");
  assert.equal(plain.from, "feature/roll-up");
  assert.equal(plain.existing, false);
  assert.equal(plain.prompt, "carry the docs");
  assert.equal(plain.kind, "research", "the KIND token is read off the line");

  // The task id may lead the line or follow FROM, like it may lead a plain SPAWN or follow IN.
  assert.equal(parseActions("SPAWN #12 KIND research FROM feature/roll-up demo | x").spawn[0].taskId, 12);
  const after = parseActions("SPAWN FROM feature/roll-up KIND research #12 demo | x").spawn[0];
  assert.equal(after.taskId, 12);
  assert.equal(after.target, "demo");
  assert.equal(after.from, "feature/roll-up");

  // Quotes a model likes to add around a path are stripped off the ref too.
  assert.equal(parseActions('SPAWN FROM "feature/roll-up" KIND research demo | x').spawn[0].from, "feature/roll-up");
  // KIND is read after FROM, AS and the id alike: a model writes the words in whatever order it thinks them.
  const afterKind = parseActions("SPAWN FROM feature/roll-up AS probeChildA KIND turnover #841 demo | x").spawn[0];
  assert.equal(afterKind.kind, "turnover");
  assert.equal(afterKind.phrase, "probeChildA");
  assert.equal(afterKind.from, "feature/roll-up");
  assert.equal(afterKind.taskId, 841);
  // A line with no KIND still PARSES: the refusal is the spawner's, so the reader gets a card naming the line rather
  // than a line that vanished into the unparsed count.
  assert.equal(parseActions("SPAWN FROM feature/roll-up demo | x").spawn[0].kind, null);

  // `AS <phrase>` may also FOLLOW the ref. The grammar offers it before `FROM`, and a model that thinks of the parent
  // first writes `SPAWN FROM <ref> AS <phrase> #841 <project>` - which is exactly what happened on 2026-12-01: the
  // phrase stayed in the target, the parser counted the line as read, and the cut refused it as
  // `unknown project: AS <phrase> #841 kafka-topic-workspace`. It is the same cut, so it must read as one.
  const afterAs = parseActions("SPAWN FROM feature/roll-up AS probeChildA KIND research #841 demo | x").spawn[0];
  assert.equal(afterAs.target, "demo", "a phrase after the ref is not part of the project name");
  assert.equal(afterAs.phrase, "probeChildA");
  assert.equal(afterAs.taskId, 841);
  assert.equal(afterAs.from, "feature/roll-up");
  const badAs = parseActions("SPAWN FROM feature/roll-up AS bad-phrase KIND research demo | x");
  assert.equal(badAs.spawn.length, 0, "a malformed phrase after the ref leaves no spawn");
  assert.equal(badAs.unparsed.length, 1, "and is refused by name instead of becoming the project");
  assert.match(badAs.unparsed[0].reason, /phrase after AS is refused/);

  // Nothing changes for the shapes that were already there: a plain SPAWN names no parent, and a SPAWN IN is a tree
  // that already stands, so it can name none.
  assert.equal(parseActions("SPAWN KIND research demo | x").spawn[0].from, null);
  const inside = parseActions("SPAWN KIND research IN demo/.worktrees/one | x").spawn[0];
  assert.equal(inside.existing, true);
  assert.equal(inside.from, null);
  assert.equal(inside.target, "demo/.worktrees/one");

  // The prompt has to offer the shape: a line it is not told about is a line the panel drops without a word. Since
  // queue row 933 the shape is ONE line built from the parser's own `SPAWN_TOKEN_ORDER` table, and FROM/IN are said on
  // that same line - so the assertion reads the slots in their order and the FROM sentence beside them.
  const grammar = actionGrammar({ spawn: "auto" }).join("\n");
  assert.match(grammar, /^SPAWN \[EPHEMERAL\] \[AS <phrase>\] \[KIND <kind>\] \[BUDGET <seconds>\] \[<task id>\] \[ROW <row id>\] <project name> \|/m);
  assert.match(grammar, /FROM <parent ref> goes where the project name goes/);
  assert.match(grammar, /IN <tree> goes there to start in a tree that already stands/);
  assert.match(grammar, /refuses the line and cuts nothing/);
  // The token is TAUGHT, with its three words: a grammar the model is not told is a line the panel refuses.
  assert.match(grammar, /`KIND` is required on every SPAWN/);
  assert.match(grammar, /KIND research/, "the preamble names research");
  assert.match(grammar, /KIND implementation/, "the preamble names implementation");
  assert.match(grammar, /KIND turnover/, "the preamble names turnover");
});

// ---- the panel: a real store, a real assistant, the real spawner ------------------------------------------------
async function stubGateway() {
  const posts = [];
  const server = createServer((req, res) => {
    const url = String(req.url || "");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") : {};
      const json = (code, out) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(out));
      if (req.method === "GET" && url === "/v1/capabilities") {
        return json(200, {
          version: "stub",
          features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true },
        });
      }
      if (req.method === "POST" && url === "/v1/runs") {
        posts.push(body);
        return json(200, { run_id: `run_${posts.length}`, session_id: String(body.session_id || "") });
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+\/events$/.test(url)) {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": open\n\n");
        req.on("close", () => res.end());
        return;
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) return json(200, { status: "running", output: "" });
      if (req.method === "POST") return json(200, {});
      json(404, { error: { message: "no such route" } });
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    posts,
    close: () =>
      new Promise((done) => {
        server.closeAllConnections?.();
        server.close(done);
      }),
  };
}

// A real repo parked on `main`, with `feature/roll-up` ONE COMMIT AHEAD of it: a cut from the checkout's branch and a
// cut from the named branch start at different commits, so "cut from the right place" is measured, not assumed.
function repo(dir) {
  const tree = slash(path.join(dir, "demo"));
  const email = ["tester", "example.invalid"].join(String.fromCharCode(64));
  mkdirSync(tree, { recursive: true });
  const run = (cwd, ...args) =>
    execFileSync("git", ["-C", cwd, "-c", "user.name=Test", "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const git = (...args) => run(tree, ...args);
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(tree, "README.md"), "seed\n");
  git("add", "-A");
  git("commit", "-q", "-m", "seed");
  const mainSha = git("rev-parse", "main");
  git("checkout", "-q", "-b", "feature/roll-up");
  writeFileSync(path.join(tree, "roll-up.md"), "the work that has not landed\n");
  git("add", "-A");
  git("commit", "-q", "-m", "the roll-up work");
  const rollUpSha = git("rev-parse", "feature/roll-up");
  git("checkout", "-q", "main");
  mkdirSync(path.join(tree, ".worktrees"), { recursive: true });
  return { tree, git, inDir: (cwd, ...args) => run(cwd, ...args), mainSha, rollUpSha };
}

async function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-spawn-from-"));
  const gw = await stubGateway();
  const r = repo(dir);
  const project = { name: "demo", path: r.tree, mainBranch: "main" };

  const config = {
    jobsFile: path.join(dir, "logs", "jobs.json"),
    apiServer: { url: gw.url, key: "stub" },
    defaultCwd: dir,
    // The project's turnover branch, read per cut exactly as server.js wires it (lib/project-turnover.js
    // `turnoverLookup`). Empty until a test sets one.
    turnoverBranchFor: (name) => (getProjects().find((p) => p.name === name)?.turnoverBranch || ""),
  };
  const getProjects = () => [project];
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  const parents = new ParentBook({ file: path.join(dir, "logs", "parents.json"), onLog: () => {} });
  jobs.parents = parents;
  const spawn = createSpawn({ getConfig: () => config, getProjects, jobs, getRows: () => [] });
  const a = new Assistant({
    config: { ...config, assistantFile: path.join(dir, "logs", "assistant.json") },
    jobs,
    getProjects,
    getRows: () => [],
    getChildren: () => ({}),
    spawner: spawn.assistantSpawnRun,
    onEvent: () => {},
    onLog: () => {},
  });
  a.settings.spawn = "auto";
  a.settings.autonomy = "auto";

  t.after(async () => {
    for (const j of jobs.jobs.values()) {
      j.ctrl?.abort();
      for (const timer of [j.timer, j.poller, j.textTimer, j.statsTimer]) {
        clearTimeout(timer);
        clearInterval(timer);
      }
    }
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (a[timer]) clearTimeout(a[timer]);
    await gw.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });

  const spawns = () => [...jobs.jobs.values()].filter((j) => j.origin?.kind === "assistant-spawn");
  // The STORED record, not the summary `create` returns: the cut's parent fields live on the job the store holds (the
  // summary is the card's own shape and carries origin, cwd, branch and worktree only).
  const recordOf = (job) => jobs.jobs.get(job.id);
  const trees = () => (existsSync(path.join(r.tree, ".worktrees")) ? readdirSync(path.join(r.tree, ".worktrees")) : []);
  return { dir, gw, repo: r, project, jobs, assistant: a, parents, spawns, trees, recordOf };
}

// ---- 3: the cut -------------------------------------------------------------------------------------------------
test("a SPAWN FROM cuts at the named branch and records it as the cut parent, with the resolved sha", async (t) => {
  const p = await panel(t);
  const job = await p.assistant.startSpawn({ target: "demo", project: "demo", from: "feature/roll-up", kind: "research", prompt: "carry the roll-up docs" }, { source: "assistant" });
  assert.ok(job?.id, "the cut started a run");

  // The tree stands at the NAMED branch's commit, not where the checkout is: that is the whole point of the line.
  assert.equal(p.repo.inDir(job.cwd, "rev-parse", "HEAD"), p.repo.rollUpSha, "the tree was cut at feature/roll-up's commit");
  assert.notEqual(p.repo.rollUpSha, p.repo.mainSha, "the fixture must make the two tips differ");
  assert.equal(p.repo.inDir(job.cwd, "rev-parse", "--abbrev-ref", "HEAD"), job.branch, "the new tree is on its own branch");

  // What the chart and a later roll-up read: the parent book, written at the cut.
  const rec = p.parents.rowsFor("demo").find((x) => x.branch === job.branch);
  assert.ok(rec, `the cut is in the parent book: ${JSON.stringify(p.parents.rowsFor("demo"))}`);
  assert.equal(rec.parent, "feature/roll-up");
  assert.equal(rec.parentSource, "cut");
  assert.equal(rec.parentSha, p.repo.rollUpSha, "the RESOLVED commit, not just the name");
  // …and on the job's own record, which is what the card and a later run read without a second lookup.
  const stored = p.recordOf(job);
  assert.equal(stored.parent, "feature/roll-up");
  assert.equal(stored.parentSource, "cut");
  assert.equal(stored.parentSha, p.repo.rollUpSha);
  assert.equal(job.origin?.fromRef, "feature/roll-up", "the origin names what was asked for");

  // The worker is told where the work goes: the LINE stated research, so the tree is a research tree (it merges into
  // nothing) - and the cut still landed at the named branch's commit, which is what this case is about.
  const brief = p.gw.posts.at(-1)?.input || "";
  assert.match(brief, /LANDING:/);
  assert.match(brief, /This is a research tree/);
  assert.match(brief, /Do not merge it into any branch, do not push it and do not open a pull request/);
  assert.doesNotMatch(brief, /merging .* into `feature\/roll-up` LOCALLY/, "a research tree does not roll up");
  // The record says the same thing the paragraph does: one answer, read by the panel and by the worker.
  const kindRec = p.jobs.treeKindFor({ tree: job.cwd, branch: job.branch });
  assert.equal(kindRec?.kind, "research", "the tree that was cut is a research tree on its record");
  // The journal says which parent it cut from, so the assistant reading its own wake can find it.
  assert.ok(p.assistant.journal.some((e) => e.kind === "spawned" && /new worktree in demo from feature\/roll-up/.test(e.text)), "the journal names the parent");
});

// ---- 3b: a project with NO remote at all --------------------------------------------------------------------------
test("a project whose record has no remote still takes a FROM cut from a local branch, phrase read after the ref", async (t) => {
  const p = await panel(t);
  // The record is what the board holds for a hand-cut repo: no remote, no remote URL, no PR repo (the kafka-topic-
  // workspace row measured on 2026-12-01). Measured on the checkout too, so this is a repo that really has none.
  p.project.remote = null;
  assert.equal(p.project.remote, null);
  assert.equal(p.repo.inDir(p.repo.tree, "remote"), "", "the fixture checkout has no remote at all");

  // The line that failed: the phrase sits AFTER the ref, and the cut has only a LOCAL branch to start from.
  await p.assistant.harvest(turn("turn-remote-null", "SPAWN FROM feature/roll-up AS probeChildA KIND research demo | carry the roll-up docs"));
  const [job] = p.spawns();
  assert.ok(job, `the line cut a tree in a project with no remote: ${JSON.stringify(p.assistant.journal.filter((e) => e.kind === "spawn-failed"))}`);
  assert.equal(p.assistant.journal.some((e) => /unknown project/.test(e.text)), false, "the phrase is not read as part of the project name");

  // The local branch IS the parent: the record names it and the commit, and the tree stands on that commit.
  const stored = p.recordOf(job);
  assert.equal(stored.parent, "feature/roll-up");
  assert.equal(stored.parentSha, p.repo.rollUpSha);
  assert.equal(p.repo.inDir(job.cwd, "rev-parse", "HEAD"), p.repo.rollUpSha, "cut from the local branch, no remote involved");
  // The phrase names the tree, as it does for a cut with a remote.
  assert.match(path.basename(job.cwd), /^probeChildA-[0-9a-f]{6}$/);
  assert.match(job.branch, /^wtgui\/probeChildA-[0-9a-f]{6}$/);
  assert.equal(p.gw.posts.length, 1, "one line, one run");
});

// ---- 4: a landing branch, named on purpose ------------------------------------------------------------------------
test("a SPAWN FROM main records main as the cut parent, and origin/main is recorded as main", async (t) => {
  const p = await panel(t);
  // The remote's own main, as a remote-tracking ref: `FROM origin/main` is the named landing cut item 4 allows, and
  // the parent it records must be `main` - not `origin/main`, which is not a branch on this machine.
  p.repo.git("update-ref", "refs/remotes/origin/main", p.repo.mainSha);
  const job = await p.assistant.startSpawn({ target: "demo", project: "demo", from: "origin/main", kind: "research", prompt: "a branch for a reviewable answer" }, { source: "assistant" });
  const stored = p.recordOf(job);
  assert.equal(stored.parent, "main", "a remote-tracking main is recorded as main, the branch the chart and the paragraph name");
  assert.equal(stored.parentSource, "cut");
  assert.equal(stored.parentSha, p.repo.mainSha);
  assert.equal(p.repo.inDir(job.cwd, "rev-parse", "HEAD"), p.repo.mainSha);
  assert.equal(job.origin?.fromRef, "origin/main", "the origin still names what the line asked for");
  assert.match(p.gw.posts.at(-1)?.input || "", /This is a research tree/, "the KIND decides the paragraph");

  // A PLAIN SPAWN on a project with a turnover branch still cuts from it and rolls up: the ordinary implementation.
  p.project.turnoverBranch = "feature/roll-up";
  const plain = await p.assistant.startSpawn({ target: "demo", project: "demo", kind: "implementation", prompt: "the ordinary fix on this project" }, { source: "assistant" });
  assert.equal(p.recordOf(plain).parent, "feature/roll-up", "a plain cut still follows the project's turnover branch");
  assert.match(p.gw.posts.at(-1)?.input || "", /cut from `feature\/roll-up` - a turnover branch/);
  assert.match(p.gw.posts.at(-1)?.input || "", /merge it into `feature\/roll-up` LOCALLY/);
});

// ---- 4b: a sha a branch carries is a cut point; a sha no branch carries is refused ----
test("a SPAWN FROM a commit sha cuts at that commit and records the branch that carries it", async (t) => {
  const p = await panel(t);
  const job = await p.assistant.startSpawn(
    { target: "demo", project: "demo", from: p.repo.rollUpSha, kind: "research", prompt: "cut from a commit on the roll-up" },
    { source: "assistant" },
  );
  assert.ok(job?.id, "the cut started a run");
  assert.equal(p.repo.inDir(job.cwd, "rev-parse", "HEAD"), p.repo.rollUpSha, "the tree stands at the commit the line named");
  const stored = p.recordOf(job);
  assert.equal(stored.parent, "feature/roll-up", "the branch git says carries the commit is the parent the chart hangs it under");
  assert.equal(stored.parentSha, p.repo.rollUpSha, "the pin is the parent's commit");
  assert.equal(job.origin?.fromRef, p.repo.rollUpSha, "the origin still names what the line asked for");
});

test("a SPAWN FROM a commit NO branch carries is refused by name with its two remedies, and nothing is cut", async (t) => {
  const p = await panel(t);
  // A commit made on a detached HEAD: it exists in the object database and no branch contains it, which is the one
  // shape a pin cannot be given a parent record for.
  p.repo.git("checkout", "-q", "--detach", p.repo.mainSha);
  writeFileSync(path.join(p.repo.tree, "loose.md"), "a commit on no branch\n");
  p.repo.git("add", "-A");
  p.repo.git("commit", "-q", "-m", "loose work");
  const loose = p.repo.git("rev-parse", "HEAD");
  p.repo.git("checkout", "-q", "main");
  assert.notEqual(loose, p.repo.mainSha, "the fixture makes a commit main does not carry");
  const before = p.trees();
  const jobsBefore = p.jobs.jobs.size;
  await assert.rejects(
    () => p.assistant.startSpawn({ target: "demo", project: "demo", from: loose, kind: "research", prompt: "cut from a commit on no branch" }, { source: "assistant" }),
    (e) => {
      assert.equal(e.code, "from-commit");
      assert.match(e.message, /names a commit no branch carries/, "the refusal says what the sha lacks");
      assert.match(e.message, /Name the BRANCH/, "and offers the branch");
      assert.match(e.message, /REMOTE that carries it/, "and the remote");
      assert.doesNotMatch(e.message, /is not a ref/, "the sha resolved; the refusal is about the shape");
      return true;
    },
  );
  assert.equal(p.gw.posts.length, 0, "the gateway was never asked");
  assert.deepEqual(p.trees(), before, "nothing was cut");
  assert.equal(p.jobs.jobs.size, jobsBefore, "and no job record was left behind");
});

// ---- 5: a ref that names nothing ----------------------------------------------------------------------------------
test("a FROM that resolves to nothing refuses the line, cuts nothing and posts no run", async (t) => {
  const p = await panel(t);
  const before = p.trees();
  await assert.rejects(
    () => p.assistant.startSpawn({ target: "demo", project: "demo", from: "no/such-branch", kind: "research", prompt: "cut from a branch nobody has" }, { source: "assistant" }),
    (e) => {
      assert.match(e.message, /no\/such-branch is not a ref in/);
      return true;
    },
  );
  assert.equal(p.gw.posts.length, 0, "the gateway was never asked");
  assert.equal(p.spawns().length, 0, "no job was left on the board");
  assert.deepEqual(p.trees(), before, "nothing was cut");

  // Through the harvest the refusal is written down, which is the only way the assistant finds out its line did not
  // run: a policy refusal is a CARD with the cut's own sentence and remedy (lib/assistant.js `raiseSpawnRefusalCard`),
  // never the generic failed-spawn bucket - the reader's card says "nothing was cut: no tree, no job and no thread
  // exist for this line", and a line the spawner refused before making a job is exactly that.
  await p.assistant.harvest(turn("turn-bad-from", "SPAWN KIND research FROM no/such-branch demo | cut from a branch nobody has"));
  const refused = p.assistant.journal.filter((e) => e.kind === "spawn-refused");
  assert.ok(refused.length >= 1, `the refusal is journalled by name: ${JSON.stringify(p.assistant.journal.map((e) => e.kind))}`);
  assert.match(refused.at(-1).text, /SPAWN FROM no\/such-branch demo/);
  assert.match(refused.at(-1).text, /is not a ref in/);
  assert.doesNotMatch(refused.at(-1).text, /states no KIND/, "the line was read; its ref was the problem");
  const card = p.assistant.alerts.find((a) => a.rule === "spawn-refused" && a.status === "open");
  assert.ok(card, "the author has a card naming the refusal and its fix");
  assert.match(card.detail, /is not a ref in/, "the card carries the cut's own sentence");
  assert.match(card.detail, /write instead: SPAWN/, "and a rewritten line to write");
  assert.equal(p.assistant.journal.filter((e) => e.kind === "spawn-failed").length, 0, "a named refusal is not the generic failed bucket");
  assert.equal(p.spawns().length, 0, "the line produced no run");
  assert.deepEqual(p.trees(), before, "and no tree");
  assert.equal(p.assistant.spawnIntents.find((x) => x.turnId === "turn-bad-from")?.outcome, "failed", "the debt is settled, not left owed");
});

test("a SPAWN IN cannot be cut from a ref: an existing tree keeps the parent it was cut with", async (t) => {
  const p = await panel(t);
  await assert.rejects(
    () => p.assistant.startSpawn({ existing: true, target: p.repo.tree, from: "feature/roll-up", prompt: "work in the checkout" }, { source: "assistant" }),
    /SPAWN IN starts in a tree that already exists/,
  );
  assert.equal(p.gw.posts.length, 0);
});

// ---- 6: the card, and the press -----------------------------------------------------------------------------------
test("the ask-mode card carries the ref on its evidence, and the press cuts from it", async (t) => {
  const p = await panel(t);
  p.assistant.settings.spawn = "ask";
  await p.assistant.harvest(turn("turn-card-from", "SPAWN KIND research FROM feature/roll-up demo | carry the roll-up docs"));
  assert.equal(p.gw.posts.length, 0, "a card starts nothing");

  const card = p.assistant.alerts.find((a) => a.rule === "spawn" && a.status === "open");
  assert.ok(card, "the line became a card");
  assert.equal(card.spawn.from, "feature/roll-up");
  assert.equal(card.spawn.kind, "research", "the card keeps the stated kind, so the press cuts the same tree");
  assert.equal(card.spawn.project, "demo");
  assert.ok(card.evidence.some((e) => e.label === "cut from" && e.value === "feature/roll-up"), `the card says where it is cut from: ${JSON.stringify(card.evidence)}`);
  assert.match(card.title, /from feature\/roll-up/);

  // The press is the cut. A card that forgot the ref would start the worker on the checkout's branch.
  const job = await p.assistant.startSpawn(p.assistant.pendingSpawn(card.id), { alertId: card.id, source: "reader" });
  assert.equal(p.gw.posts.length, 1, "one press, one run");
  assert.equal(p.recordOf(job).parent, "feature/roll-up");
  assert.equal(p.repo.inDir(job.cwd, "rev-parse", "HEAD"), p.repo.rollUpSha);
  assert.equal(p.assistant.alerts.find((a) => a.id === card.id)?.status, "done", "the card is closed against the run it started");
});
