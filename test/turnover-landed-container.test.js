// A LANDED CONTAINER IS CLEARED BY THE BRANCH, NOT BY A RECORD, AND THE PRE-FLIGHT SAYS SO TOO (queue row 1794).
//
// MEASURED 2027-01-01 at 11:41Z on ai-provider-control. A KIND turnover cut was refused with
//
//   the feature's turnover branch `20270101_0546_KEY-741984_governanceSuiteTruth4` has already landed on origin/main
//   - a landed branch is not a container, so a KIND turnover cut cannot stand on it. File the work under a new task
//   id, or remove `20270101_0546_KEY-741984_governanceSuiteTruth4` from the project's turnover branches.
//
// while `GET /api/assistant/spawn-check` on the same row answered ok a minute earlier, and while the field the remedy
// named was read empty. What actually cleared it was `git push origin --delete` on that branch. Two runs of row 1726
// died in 13 and 33 seconds, and the same wall was cleared by hand four times that night.
//
// THE TWO HALVES THIS FILE PINS, one fixture pair each (the check is the ROUTE, called beside the cut on the same
// state, and the pair must agree word for word):
//
//   1. the container is merged AND still on the remote -> the cut refuses, naming the remote delete and saying the
//      record STILL lists the branch; the check refuses with the same sentence.
//   2. the same project after the branch is deleted on the remote -> the cut stands and cuts a tree; the check is ok.
//   3. a container branch that is NOT merged -> the cut stands on it, and the cut writes it to the project's list; the
//      check is ok.
//   4. a merged container that lives ONLY on this checkout (never pushed) -> the cut refuses with the LOCAL delete and
//      the check refuses with the same sentence.
//
// Plus the sentence the 11:41Z report needed and never got: when the project's turnover list does NOT name the branch,
// `turnoverLandedRefusal` says so and stops sending the operator at an empty field.
//
// The store is a fixture: a real git repository with a real bare remote, a real `Jobs`, a real `Assistant` and the
// panel's own route handler. No live queue, no live job store, no gateway.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { Assistant } from "../lib/assistant.js";
import { SPAWN_CHECK_PATH, createSpawnCheckRoutes } from "../routes/assistant-spawn-check.js";
import { planTurnoverCut, turnoverBranchesOf, turnoverLookup } from "../lib/project-turnover.js";
import { turnoverLandedRefusal } from "../lib/spawn-check.js";
import { readQueueFile } from "../lib/assistant/queue.js";

const EMAIL = ["landed", "example.invalid"].join(String.fromCharCode(64));
const slash = (p) => String(p).replace(/\\/g, "/");

// A real repository with a real bare REMOTE, because the whole defect is about where a branch stands: a local ref, a
// remote-tracking ref, or neither. A string fixture cannot answer that.
function repo(t) {
  const base = slash(mkdtempSync(path.join(os.tmpdir(), "wag-turnover-landed-")));
  const dir = `${base}/work`;
  const origin = `${base}/origin.git`;
  mkdirSync(dir, { recursive: true });
  const git = (cwd, ...args) =>
    execFileSync("git", ["-C", cwd, "-c", "user.name=Landed Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", origin], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.name", "Landed Fixture");
  git(dir, "config", "user.email", EMAIL);
  git(dir, "config", "commit.gpgsign", "false");
  git(dir, "config", "core.autocrlf", "false");
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "seed.txt"), "the base's own work\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "the base's own work");
  git(dir, "remote", "add", "origin", origin);
  git(dir, "push", "-q", "-u", "origin", "main");
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return { base, dir, origin, git };
}

// The container branch committed, merged with a merge commit, and main moved PAST it: the shape `turnoverLanded` calls
// dead. `push` puts it on the remote; `local` says whether a copy stays on the checkout.
function container({ r, branch, merged = true, push = true, local = true }) {
  r.git(r.dir, "checkout", "-q", "-b", branch, "main");
  writeFileSync(path.join(r.dir, "docs", `${branch}.txt`), "the container's own work\n");
  r.git(r.dir, "add", "-A");
  r.git(r.dir, "commit", "-qm", "the container's own work");
  r.git(r.dir, "checkout", "-q", "main");
  if (merged) {
    r.git(r.dir, "merge", "-q", "--no-ff", "-m", `merge ${branch}`, branch);
    writeFileSync(path.join(r.dir, "docs", `${branch}-after.txt`), "main moved on\n");
    r.git(r.dir, "add", "-A");
    r.git(r.dir, "commit", "-qm", "main moved on");
    r.git(r.dir, "push", "-q", "origin", "main");
  }
  if (push) {
    r.git(r.dir, "push", "-q", "origin", branch);
    r.git(r.dir, "fetch", "-q", "origin");
  }
  if (!local) r.git(r.dir, "branch", "-D", branch);
  return branch;
}

// One project, one Assistant, one route - the composition server.js builds, with the fixture's own store and the
// production wiring for the two turnover lookups (a cut reads the project's branch by NAME, so the fixture must too).
function board(t, { dir }) {
  const project = { name: "demo", path: dir, mainBranch: "main", turnoverBranches: [], turnoverPolicy: "free" };
  const config = {
    jobsFile: path.join(dir, "logs", "jobs.json"),
    branchParentsFile: path.join(dir, "logs", "branch-parents.json"),
    assistantFile: path.join(dir, "logs", "assistant.json"),
    defaultCwd: dir,
  };
  const jobs = new Jobs({ config, onEvent: () => {}, onLog: () => {} });
  jobs.turnoverCutFor = (name, key = "", opts = {}) =>
    planTurnoverCut({ project: project.name === name ? project : null, key, name: opts?.name || "", landing: false });
  jobs.turnoverBranchFor = turnoverLookup({ registry: { projects: [project] }, config: null });
  jobs.projectRecordFor = (name) => (name === project.name ? project : null);
  const rows = [];
  const assistant = new Assistant({
    config,
    jobs,
    getProjects: () => [project],
    getRows: () => rows,
    getChildren: () => ({}),
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of ["wakeTimer", "settleTimer", "timer", "persistTimer"]) if (assistant[timer]) clearTimeout(assistant[timer]);
  });
  const ask = async ({ task = "", project: asked = "demo", assistantId = "", kind = "", rowToken = false, token = "tok-landed" } = {}) => {
    const out = { status: null, body: null };
    const handler = createSpawnCheckRoutes({
      assistant,
      getProjects: () => [project],
      config: { token: "tok-landed" },
      sendJson: (res, status, body) => {
        out.status = status;
        out.body = body;
      },
      authorised: (req, t2) => req.headers["x-panel-token"] === t2,
    });
    const query = new URLSearchParams();
    if (task) query.set("task", String(task));
    if (asked) query.set("project", asked);
    if (assistantId) query.set("assistantId", assistantId);
    if (kind) query.set("kind", kind);
    if (rowToken) query.set("rowToken", "1");
    const url = new URL(`http://localhost${SPAWN_CHECK_PATH}?${query}`);
    await handler({ method: "GET", headers: { "x-panel-token": token } }, {}, SPAWN_CHECK_PATH, url);
    return out;
  };
  // THE CUT, exactly as a `ROW <id>` KIND turnover line resolves it: the row is the link, the cut files under NO
  // campaign key, and the container it would stand on is the project's own turnover branch for an unkeyed cut.
  const cut = () =>
    jobs.makeWorktree(dir, "carry the feature", {
      project: project.name,
      title: "carry the feature",
      phrase: "carryTheFeature",
      turnoverKey: "",
      statedKind: "turnover",
      mainBranch: "main",
      kindCut: true,
    });
  return { project, jobs, assistant, rows, ask, cut };
}

const rowOf = (b, id) => readQueueFile(b.assistant.queuePathOf(b.assistant.assistantRecord("assistant-1"))).tasks.find((r) => Number(r.id) === Number(id)) || null;

// The check on a row filed as turnover: the SAME shape the refused line carried (`ROW <id>`, KIND turnover).
async function checkBeside(b, row) {
  return b.ask({ task: row.id, project: b.project.name, assistantId: "assistant-1", kind: "turnover", rowToken: true });
}

// The pair, printed: what the cut answered and what the check answered on the same state. A pair that does not read
// `cut ... / check ...` identically is the defect this file exists to catch, so the verdicts are rendered from the
// answers themselves rather than from what the test hoped for.
function pair(n, { cutOk, cutCode = "", check, sameWords = false, note = "" }) {
  const verdict = (a) => (a?.ok ? "allowed" : `refused(${a?.code || a?.checks?.[0]?.code || "?"})`);
  const line =
    `pair ${n} - cut ${cutOk ? "allowed" : `refused(${cutCode || "?"})`} / check ${verdict(check)}` +
    `${sameWords ? " - one sentence, both doors" : ""}` +
    `${note ? ` | ${note}` : ""}`;
  console.log(line);
  return line;
}

// ---------------------------------------------------------------------------------------------
// 1. merged and still on the remote: the measured wall
// ---------------------------------------------------------------------------------------------
test("1. a container merged on the remote is refused by the cut and by the check, in one sentence naming the delete", async (t) => {
  const r = repo(t);
  const branch = container({ r, branch: "20270101_0546_KEY-741984_governanceSuiteTruth4", local: false });
  const b = board(t, { dir: r.dir });
  b.project.turnoverBranches = [{ branch }];
  const row = b.assistant.queueMutate("assistant-1", "add", { title: "carry the feature", kind: "turnover" }).task;

  // THE CUT: refused, before anything is cut.
  let thrown = null;
  try {
    await b.cut();
  } catch (e) {
    thrown = e;
  }
  assert.ok(thrown, "a container that has landed is refused at the cut");
  assert.equal(thrown.code, "turnover-landed");
  assert.match(thrown.message, new RegExp(branch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the merged branch is named");
  assert.match(thrown.message, /git push origin --delete/, "and the act that clears it is named, on the REMOTE");
  assert.match(thrown.message, /turnover branches still name it/, "and the record is measured, not assumed");

  // THE CHECK, beside it, on the same state.
  const out = await checkBeside(b, row);
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, false, "the check refuses what the cut refuses");
  assert.equal(out.body.checks[0].code, "turnover-landed");
  assert.equal(out.body.reason, thrown.reason, "one reason, both doors");
  assert.equal(out.body.remedy, thrown.remedy, "one remedy, both doors");
  assert.equal(`${out.body.reason}. ${out.body.remedy}.`, thrown.message, "the check's words ARE the cut's sentence");
  assert.equal(rowOf(b, row.id).state, "queued", "and nothing was cut");
  // THE CONSOLE LINE IS CLIPPED AT 500 (`journalAdd`'s `clip`), so the act AND the record note have to survive it: the
  // old sentence's trailing remedy was the part a reader never saw.
  const journal = `refused, no tree cut: ${thrown.message}`;
  assert.ok(journal.length <= 500, `the refusal reaches the console whole (${journal.length} chars of a 500 clip)`);

  const same = pair(1, {
    cutOk: false,
    cutCode: thrown.code,
    check: out.body,
    sameWords: true,
    note: `both name \`git push origin --delete ${branch}\`; cut's sentence ${String(thrown.message).length} chars`,
  });
  assert.match(same, /one sentence, both doors/);
});

// ---------------------------------------------------------------------------------------------
// 2. the same project after the branch is deleted on the remote
// ---------------------------------------------------------------------------------------------
test("2. the same project after the branch is deleted on the remote: the cut stands and cuts a tree, and the check is ok", async (t) => {
  const r = repo(t);
  const branch = container({ r, branch: "20270101_0546_KEY-741984_governanceSuiteTruth4", local: false });
  const b = board(t, { dir: r.dir });
  b.project.turnoverBranches = [{ branch }];
  const row = b.assistant.queueMutate("assistant-1", "add", { title: "carry the feature", kind: "turnover" }).task;
  let cut = { ok: true };
  try {
    await b.cut();
  } catch (e) {
    cut = { ok: false, code: e.code };
  }
  assert.equal(cut.code, "turnover-landed", "the wall stands while the branch is on the remote");

  // THE MEASURED CLEARING ACT, and nothing else: the branch leaves the remote (its content is already on main through
  // the merge commit), the tracking ref is pruned, and the record is left exactly as the operator left it.
  r.git(r.dir, "push", "-q", "origin", "--delete", branch);
  r.git(r.dir, "fetch", "-q", "--prune", "origin");

  const made = await b.cut();
  assert.ok(made && made.branch, "the very next cut stands and makes a tree");
  assert.equal(made.container?.branch, made.branch);
  const out = await checkBeside(b, row);
  assert.equal(out.body.ok, true, "and the check is ok, beside it");

  pair(2, {
    cutOk: true,
    check: out.body,
    note: `cut made ${made.branch} after \`git push origin --delete ${branch}\`; the record was not touched`,
  });
});

// ---------------------------------------------------------------------------------------------
// 3. a container that is NOT merged: the cut stands on it and the record keeps it
// ---------------------------------------------------------------------------------------------
test("3. a container that is not merged is allowed, and the cut writes it to the project's list", async (t) => {
  const r = repo(t);
  const branch = container({ r, branch: "20270101_0900_KEY-741984_unmergedContainer", merged: false });
  const b = board(t, { dir: r.dir });
  b.project.turnoverBranches = [{ branch }];
  const row = b.assistant.queueMutate("assistant-1", "add", { title: "carry the feature", kind: "turnover" }).task;
  const written = [];
  b.jobs.rememberTurnoverFor = async (project, made, key) => {
    written.push({ project, branch: made, key });
    if (!turnoverBranchesOf(b.project).some((entry) => entry.branch === made)) b.project.turnoverBranches.push({ branch: made });
  };

  const made = await b.cut();
  assert.ok(made && made.branch, "an unmerged container is a container: the cut stands on it");
  assert.equal(made.branch, branch, "and it is the project's own branch, not a fresh one");
  assert.deepEqual(written.map((w) => w.branch), [branch], "the cut adds the branch it stood on to the project's list");
  assert.ok(turnoverBranchesOf(b.project).some((entry) => entry.branch === branch), "and the list carries it afterwards");
  const out = await checkBeside(b, row);
  assert.equal(out.body.ok, true, "the check agrees: unmerged is allowed");

  pair(3, { cutOk: true, check: out.body, note: `record keeps \`${branch}\`; nothing was refused` });
});

// ---------------------------------------------------------------------------------------------
// 4. a merged container that lives only on this checkout
// ---------------------------------------------------------------------------------------------
test("4. a merged container that was never pushed is refused with the LOCAL delete, and the check says the same", async (t) => {
  const r = repo(t);
  const branch = container({ r, branch: "20270101_1000_KEY-741984_localOnlyContainer", push: false });
  const b = board(t, { dir: r.dir });
  b.project.turnoverBranches = [{ branch }];
  const row = b.assistant.queueMutate("assistant-1", "add", { title: "carry the feature", kind: "turnover" }).task;

  let thrown = null;
  try {
    await b.cut();
  } catch (e) {
    thrown = e;
  }
  assert.ok(thrown, "a merged local branch is still not a container");
  assert.equal(thrown.code, "turnover-landed");
  assert.match(thrown.message, /git branch -D/, "the act names the local delete");
  assert.doesNotMatch(thrown.message, /git push origin --delete/, "and does not send the operator at a remote that has no such branch");

  const out = await checkBeside(b, row);
  assert.equal(out.body.ok, false);
  assert.equal(out.body.checks[0].code, "turnover-landed");
  assert.equal(`${out.body.reason}. ${out.body.remedy}.`, thrown.message, "the check's words ARE the cut's sentence");

  pair(4, { cutOk: false, cutCode: thrown.code, check: out.body, sameWords: true, note: `both name \`git branch -D ${branch}\`` });
});

// ---------------------------------------------------------------------------------------------
// the sentence for the state the 11:41Z refusal could not describe: the record does not name the branch
// ---------------------------------------------------------------------------------------------
test("5. the refusal says the record field is not the cause when the list does not name the branch", () => {
  const branch = "20270101_0546_KEY-741984_governanceSuiteTruth4";
  const empty = turnoverLandedRefusal({ name: branch, mainRef: "origin/main", where: "remote", recorded: false });
  assert.match(empty.remedy, /git push origin --delete/, "the act is still named");
  assert.match(empty.remedy, /turnover branches do NOT name it, so that field is not the cause/, "and the operator is told the field is empty");
  const listed = turnoverLandedRefusal({ name: branch, mainRef: "origin/main", where: "remote", recorded: true });
  assert.match(listed.remedy, /still name it - remove it there too/, "a listed branch says so instead");
  const local = turnoverLandedRefusal({ name: branch, mainRef: "origin/main", where: "local", recorded: false });
  assert.match(local.remedy, /git branch -D/, "a local-only branch gets the local act");
  console.log(`sentence - empty record: ${empty.remedy}`);
  console.log(`sentence - listed record: ${listed.remedy}`);
});
