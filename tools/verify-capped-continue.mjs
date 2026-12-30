// tools/verify-capped-continue.mjs - a run that stopped at its tool-call cap, proved on a REAL TURNED-ON PANEL.
//
//   node tools/verify-capped-continue.mjs            # this checkout, one sandbox panel
//   node tools/verify-capped-continue.mjs --keep     # leave the sandbox on disk
//
// WHAT IT IS. Queue row 1625's three claims, read through the panel's own routes rather than its source:
//
//   (1) A CAPPED ROW READS CAPPED. A run the gateway ended cleanly at its tool-call budget (200 calls, exit 0, status
//       done) leaves its row `running` with the work in its tree. The row must say CAPPED with the count it spent and
//       the count of unfinished TODOs, must NOT say STALE (that word is for a run whose thread died), and must offer
//       the one press that continues it. A run that ended normally BELOW the cap keeps the old STALE shape, with
//       Requeue, and is checked here beside it so the new word cannot swallow the old one.
//   (2) THE LANE IS RELEASED AT THE CAP. The dependant row claiming the same file heads the lane and is not SKIPPED,
//       because the capped row's run has ended and holds nothing. This is the twenty minutes row 1624 spent behind a
//       run that had already finished.
//   (3) CONTINUE IN THIS TREE. One POST cuts a NEW session in the SAME tree, whose brief carries the row id, the tree,
//       the branch, the last commit SHA, the dirty files and the leftover TODO list - and the row is running again on
//       the new run in the same read. With it: the lane is RE-TAKEN by the continuing session (the dependant row is
//       SKIPPED again), and a second capped row that claims the same file is REFUSED BY NAME because that lane was
//       taken meanwhile, not started beside it.
//
// HOW. `tools/panel-testkit.mjs` boots the real server.js against a throwaway data directory, a real git fixture with a
// worktree, a seeded job store, a seeded queue file and a seeded TODO list; the gateway is a stub that answers `POST
// /v1/runs`, so the continue's cut is a real cut against a real HTTP door and the reader's own board on 7331 is never
// touched (its listener count is compared before and after).
//
// A RED RUN. The press this gate drives does not exist before queue row 1625: against a `git archive` of the base
// commit the row reads STALE with a Requeue repair, the dependant row reads "after #1", and the POST answers 400
// `unknown queue action`. Every one of those is a FAIL line here, which is what makes a green run mean something.
import { execFileSync, execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const ROOT = path.resolve(opt("--root", path.resolve(HERE, "..")));
const KEEP = argv.includes("--keep");

let checks = 0;
let failures = 0;
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const check = (name, got, want) => {
  const pass = JSON.stringify(got) === JSON.stringify(want);
  checks += 1;
  if (!pass) failures += 1;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? `: ${JSON.stringify(got)}` : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const note = (t) => console.log(`      ${t}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const slash = (p) => String(p || "").replace(/\\/g, "/");
const listenersOn = (port) => {
  let out = "";
  try {
    out = execSync("netstat -ano", { encoding: "utf8", windowsHide: true });
  } catch (e) {
    out = String((e && e.stdout) || "");
  }
  return out.split(/\r?\n/).filter((l) => l.includes(`:${port} `) && l.includes("LISTENING")).length;
};

// ---- the fixture --------------------------------------------------------------------------------------------
const T1 = "wtgui-row-1625-capped-aaa111";
const T2 = "wtgui-row-1625-capped-bbb222";
const T3 = "wtgui-row-1625-ended-ccc333";

function gitIn(dir, ...args) {
  const email = ["tester", "example.invalid"].join(String.fromCharCode(64));
  return execFileSync("git", ["-C", dir, "-c", "user.name=Test", "-c", `user.email=${email}`, "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// A repo with two worktrees, because the brief's branch and SHA are read by git from the tree the run works in.
function makeFixture(dir) {
  const repo = path.join(dir, "repos", "proj");
  mkdirSync(repo, { recursive: true });
  gitIn(repo, "init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "seed\n");
  gitIn(repo, "add", "-A");
  gitIn(repo, "commit", "-q", "-m", "seed");
  const tree = path.join(repo, ".worktrees", "20261230_row-1625");
  mkdirSync(path.dirname(tree), { recursive: true });
  gitIn(repo, "worktree", "add", "-q", "-b", "20261230_row-1625", tree);
  // THE WORK A CAPPED RUN LEAVES: one tracked file edited, one untracked.
  writeFileSync(path.join(tree, "README.md"), "seed\nhalf written\n");
  writeFileSync(path.join(tree, "newer.js"), "// not added yet\n");
  const head = gitIn(tree, "rev-parse", "HEAD").trim();
  const branch = gitIn(tree, "rev-parse", "--abbrev-ref", "HEAD").trim();
  // A second tree, for the row whose lane must be refused: same repo, its own worktree.
  const tree2 = path.join(repo, ".worktrees", "20261230_row-1625-b");
  gitIn(repo, "worktree", "add", "-q", "-b", "20261230_row-1625-b", tree2);
  writeFileSync(path.join(tree2, "README.md"), "seed\nother half\n");
  return { repo, tree: slash(tree), tree2: slash(tree2), head, branch };
}

function jobRecord({ id, thread, runId, cwd, status, toolCallCount, cap, outcome, endedAt, startedAt }) {
  return {
    id,
    thread,
    runId,
    status,
    prompt: "seed run",
    cwd,
    worktreePath: cwd,
    startedAt,
    endedAt,
    exitCode: status === "done" ? 0 : null,
    toolCallCount,
    cap,
    outcome,
    lines: [],
    artifacts: [],
    attachments: [],
    toolTimings: [],
    sessionId: `sess-${id}`,
  };
}

function taskRecord({ id, title, thread, runId, worktree, files, state }) {
  return {
    id,
    title,
    state,
    thread,
    threads: thread ? [thread] : [],
    runId,
    worktree,
    files,
    project: "proj",
    createdAt: "2026-12-30T08:00:00.000Z",
    startedAt: "2026-12-30T08:05:00.000Z",
    reason: "",
    detail: "",
    attempts: 1,
  };
}

// ---- the stub gateway ---------------------------------------------------------------------------------------
async function stubGateway() {
  const runs = new Map();
  let seq = 0;
  const server = createServer((req, res) => {
    const url = String(req.url || "");
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") : {};
      if (req.method === "GET" && url === "/v1/capabilities") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ version: "capped-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true } }));
        return;
      }
      if (req.method === "POST" && url === "/v1/runs") {
        const id = `run_stub_${++seq}`;
        runs.set(id, { thread: String(body.session_id || ""), input: String(body.input || "") });
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ run_id: id, session_id: String(body.session_id || "") }));
        return;
      }
      if (req.method === "GET" && /^\/v1\/runs\/[^/]+$/.test(url)) {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ status: "running" }));
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: { message: "no such route" } }));
    });
  });
  await new Promise((open) => server.listen(0, "127.0.0.1", open));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    runs,
    close: () =>
      new Promise((done) => {
        try {
          server.closeAllConnections?.();
        } catch {
          /* an older Node gets the plain close */
        }
        server.close(done);
      }),
  };
}

// ---- the run ------------------------------------------------------------------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-cap-verify-"));
let panel = null;
let gw = null;
try {
  const fixture = makeFixture(dir);
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  gw = await stubGateway();

  // THE RUNS THE ROWS NAME: #1 and #4 ended AT THE CAP (200 calls, exit 0, done); #3 ended normally at 41 calls, which
  // is the shape that must keep reading STALE.
  const jobs = [
    jobRecord({
      id: "cap00001",
      thread: T1,
      runId: "run_cap_one",
      cwd: fixture.tree,
      status: "done",
      toolCallCount: 200,
      cap: { hit: true, calls: 200, cap: 200 },
      outcome: { word: "capped", exitCode: 0, source: "the run's completed result", reason: "stopped at its tool-call cap: 200 of 200 calls" },
      startedAt: "2026-12-30T08:05:00.000Z",
      endedAt: "2026-12-30T09:40:00.000Z",
    }),
    jobRecord({
      id: "cap00002",
      thread: T2,
      runId: "run_cap_two",
      cwd: fixture.tree2,
      status: "done",
      toolCallCount: 200,
      cap: { hit: true, calls: 200, cap: 200 },
      outcome: { word: "capped", exitCode: 0, source: "the run's completed result", reason: "stopped at its tool-call cap: 200 of 200 calls" },
      startedAt: "2026-12-30T08:06:00.000Z",
      endedAt: "2026-12-30T09:41:00.000Z",
    }),
    jobRecord({
      id: "end00003",
      thread: T3,
      runId: "run_end_three",
      cwd: fixture.tree,
      status: "done",
      toolCallCount: 41,
      cap: null,
      outcome: { word: "normal", exitCode: 0, source: "the run's completed result", reason: "" },
      startedAt: "2026-12-30T08:07:00.000Z",
      endedAt: "2026-12-30T09:42:00.000Z",
    }),
  ];
  writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date().toISOString(), jobs }), "utf8");

  // THE QUEUE: #1 capped on lib/x.js, #2 queued on the same file (the dependant), #3 a row whose run ended normally,
  // #4 a second capped row on lib/x.js in its own tree (the lane that must be refused once #1 is continued).
  const tasks = [
    taskRecord({ id: 1, title: "the capped run", thread: T1, runId: "cap00001", worktree: fixture.tree, files: ["lib/x.js"], state: "running" }),
    taskRecord({ id: 2, title: "wants the same file", thread: null, runId: null, worktree: null, files: ["lib/x.js"], state: "queued" }),
    taskRecord({ id: 3, title: "ended normally, unfinished", thread: T3, runId: "end00003", worktree: fixture.tree, files: ["lib/y.js"], state: "running" }),
    taskRecord({ id: 4, title: "a second capped run on the same lane", thread: T2, runId: "cap00002", worktree: fixture.tree2, files: ["lib/x.js"], state: "running" }),
  ];
  mkdirSync(path.join(dir, "logs", "assistants", "assistant-1"), { recursive: true });
  writeFileSync(path.join(dir, "logs", "assistants", "assistant-1", "queue.json"), JSON.stringify({ version: 1, nextId: 5, tasks }), "utf8");

  // THE TREE'S OWN TODO LIST: five items, one closed, one claimed, three never reached - the count the card carries and
  // the list the continue's brief copies.
  const todoKey = `proj::${fixture.tree}`;
  const todoList = {
    version: 1,
    lists: {
      [todoKey]: {
        key: todoKey,
        project: "proj",
        path: fixture.tree,
        nextId: 6,
        items: [
          { id: 1, text: "read the row", status: "done", owner: T1, at: "2026-12-30T08:10:00.000Z", by: `worker:${T1}` },
          { id: 2, text: "wire the red row", status: "todo", owner: null, at: "2026-12-30T08:11:00.000Z", by: "assistant" },
          { id: 3, text: "prove the lane is released", status: "doing", owner: T1, at: "2026-12-30T08:12:00.000Z", by: `worker:${T1}` },
          { id: 4, text: "run the page gate", status: "todo", owner: null, at: "2026-12-30T08:13:00.000Z", by: "assistant" },
          { id: 5, text: "land it", status: "todo", owner: null, at: "2026-12-30T08:14:00.000Z", by: "assistant" },
        ],
        proposal: [],
        journal: [],
      },
    },
  };
  writeFileSync(path.join(dir, "logs", "todos.json"), JSON.stringify(todoList), "utf8");

  const liveBefore = listenersOn(7331);
  const { startPanel } = await import(pathToFileURL(path.join(ROOT, "tools", "panel-testkit.mjs")).href);
  panel = await startPanel({
    dir,
    keep: KEEP,
    root: ROOT,
    config: {
      scanRoots: [path.join(dir, "repos")],
      todosFile: path.join(dir, "logs", "todos.json"),
      refreshSeconds: 60,
      worktreeSeconds: 60,
      midSeconds: 60,
      assistant: { enabled: false, seconds: 60, maxWakesPerHour: 0 },
      apiServer: { url: gw.url, key: "sandbox" },
    },
    env: { API_SERVER_KEY: "sandbox", PANEL_TOKEN: "" },
  });
  note(`build ${slash(ROOT)}`);
  note(`panel ${panel.base} over ${dir} (reader's board 7331 untouched: ${liveBefore} listener(s) before)`);
  ok("the sandbox is not the reader's board", panel.port !== 7331, `port ${panel.port}`);

  const GET = async (p) => {
    const r = await fetch(`${panel.base}${p}`);
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const POST = async (body) => {
    const r = await fetch(`${panel.base}/api/assistant/queue`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ assistantId: "assistant-1", ...body }) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const queue = async () => (await GET(`/api/assistant/queue?assistantId=assistant-1`)).body.queue || { tasks: [], counts: {} };
  const task = async (id) => (await queue()).tasks.find((t) => Number(t.id) === Number(id)) || null;
  const waitFor = async (fn, ms = 20_000) => {
    const until = Date.now() + ms;
    for (;;) {
      const got = await fn();
      if (got) return got;
      if (Date.now() > until) return null;
      await sleep(200);
    }
  };

  // ---- 1. the capped row -----------------------------------------------------------------------------------
  console.log("\n== 1. a capped row reads CAPPED with its counts ==");
  const q0 = await queue();
  ok("the seeded queue is found at boot", q0.found === true, slash(q0.file));
  const row1 = q0.tasks.find((t) => t.id === 1) || null;
  ok("#1 is still the work in flight", row1?.state === "running", row1?.state);
  ok("#1 does NOT read stale", !row1?.stale, JSON.stringify({ stale: row1?.stale, staleWhy: row1?.staleWhy }));
  check("#1's word is CAPPED", row1?.capped?.word, "CAPPED");
  check("#1 carries the count spent and the cap", [row1?.capped?.calls, row1?.capped?.cap], [200, 200]);
  check("#1 carries the count of unfinished TODOs", [row1?.capped?.todos?.open, row1?.capped?.todos?.total], [4, 5]);
  ok("#1 offers the one press", row1?.capRepair?.action === "continue" && row1?.capRepair?.label === "Continue in this tree", JSON.stringify(row1?.capRepair?.label || null));
  ok("#1 offers NO Requeue", !row1?.staleRepair, JSON.stringify(row1?.staleRepair || null));
  check("the counts count it as capped, not stale", [q0.counts?.capped, q0.counts?.stale], [2, 1]);

  console.log("\n== 1b. a run that ended normally keeps the old STALE shape ==");
  const row3 = await task(3);
  ok("#3 reads stale", row3?.stale === true, JSON.stringify({ stale: row3?.stale, why: row3?.staleWhy }));
  ok("#3 has no capped block", !row3?.capped, JSON.stringify(row3?.capped || null));
  check("#3's repair is still Requeue", row3?.staleRepair?.action, "requeue");

  // ---- 2. the lane is released at the cap ------------------------------------------------------------------
  console.log("\n== 2. the lane frees at the cap, so the dependant row can start ==");
  const row2 = await task(2);
  check("#2 is not SKIPPED by the capped row", row2?.conflict || null, null);
  check("#2 heads the lane", [row2?.laneHead, row2?.lane, row2?.waitingOn || null], [true, "lib/x.js", null]);

  // ---- 3. continue in this tree ----------------------------------------------------------------------------
  console.log("\n== 3. continue in this tree cuts a NEW session in the SAME tree ==");
  const press = await POST({ action: "continue", id: 1, by: "reader" });
  ok("the press is served", press.status === 200 && press.body.ok === true, `${press.status} ${press.body.error || ""}`);
  const brief = String(press.body.brief || "");
  const lines = brief.split("\n");
  check("the brief's first line names the row and the tree", lines[0], `CONTINUE #1 in ${fixture.tree}`);
  for (const want of [`row: 1`, `tree: ${fixture.tree}`, `branch: ${fixture.branch}`, `head: ${fixture.head}`, "capped: 200 of 200 tool calls", "todo: 1/5 done, 4 unfinished"]) {
    ok(`the brief carries "${want.split(":")[0]}"`, brief.includes(want), want);
  }
  const dirtyLine = (brief.match(/^dirty: .*$/m) || [""])[0];
  ok("the brief names the dirty files it found", /^dirty: .*README\.md/.test(dirtyLine) && dirtyLine.includes("newer.js"), dirtyLine);
  ok("the brief carries the leftover items with their ids", /^ {2}2\. \[todo\] wire the red row$/m.test(brief), /^ {2}2\. \[todo\] wire the red row$/m.test(brief) ? "items 2..5" : "item 2 missing");
  // NO MANAGER PROSE: every line is the head, a `label: value`, or a numbered item.
  check("no line is prose a manager had to write", lines.filter((l) => !/^CONTINUE #?\d* in |^[a-z]+: |^ {2}\d+\. \[/.test(l)), []);
  ok("the row now names the new run", press.body.taskId === 1 && Boolean(press.body.jobId), JSON.stringify({ jobId: press.body.jobId, thread: press.body.thread }));
  check("the new run is in the SAME tree", slash(press.body.tree), fixture.tree);
  ok("it is a NEW session, not a reply into the capped one", String(press.body.thread || "") !== T1, press.body.thread);

  const after = await waitFor(async () => {
    const t = await task(1);
    return t && String(t.runId || "") === String(press.body.jobId || "") ? t : null;
  });
  ok("#1 reads running on the new run", Boolean(after) && after.state === "running", JSON.stringify({ state: after?.state, runId: after?.runId }));
  check("#1 no longer reads capped", after?.capped || null, null);
  ok("#1's reason says what it continues", /continued in its own tree/.test(String(after?.reason || "")), after?.reason);
  ok("the gateway was asked to run the facts", [...gw.runs.values()].some((r) => String(r.input || "").includes(brief)), `${gw.runs.size} run(s) posted`);

  console.log("\n== 3b. the continuing session re-takes the lane ==");
  const relaned = await waitFor(async () => {
    const t = await task(2);
    return t?.conflict ? t : null;
  });
  ok("#2 is SKIPPED again, by the run that continues #1", Boolean(relaned), JSON.stringify(relaned?.conflict || null));
  check("…and the holder it names is #1", relaned?.conflict?.with?.[0]?.id ?? null, 1);

  console.log("\n== 3c. a continue refused because the lane was taken names the holder ==");
  const refused = await POST({ action: "continue", id: 4, by: "reader" });
  check("the press is refused with a conflict", refused.status, 409);
  ok("…by name, naming #1 and the file", /#1/.test(refused.body.error || "") && /lib\/x\.js/.test(refused.body.error || ""), refused.body.error);
  ok("…and it says nothing was cut", /nothing was cut/.test(refused.body.error || ""), refused.body.error);
  check("…and #4 is still the capped row it was", (await task(4))?.capped?.word, "CAPPED");

  console.log("\n== 3d. a row that is not capped is refused by name too ==");
  const notCapped = await POST({ action: "continue", id: 3, by: "reader" });
  check("the press is refused", notCapped.status, 409);
  ok("…saying the row's repair is Requeue, not Continue", /Requeue, not Continue/.test(notCapped.body.error || ""), notCapped.body.error);

  console.log("\n== the reader's board was never touched ==");
  ok("7331 still has the listeners it had", listenersOn(7331) === liveBefore, `${listenersOn(7331)} now, ${liveBefore} before`);
} catch (err) {
  failures += 1;
  console.log(`FAIL  the gate itself threw: ${String((err && err.stack) || err)}`);
  if (panel) console.log(`--- panel log (tail)\n${String(panel.log?.() || "").split(/\r?\n/).slice(-20).join("\n")}`);
} finally {
  try {
    if (panel) await panel.stop?.();
  } catch {
    /* the kit's own teardown */
  }
  try {
    if (gw) await gw.close();
  } catch {
    /* a stub with no listener left */
  }
  if (!KEEP) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 });
    } catch {
      /* a tree a late write put back is not a failed case */
    }
  }
}

console.log(`\n${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ""}`);
if (!failures) console.log("CAPPED-CONTINUE-OK");
process.exit(failures ? 1 : 0);
