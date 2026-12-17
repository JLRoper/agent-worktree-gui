// HARNESS: LIVE GATE. The queue list read's TREE QUESTION, on a fixture that can answer both ways (queue row 1174).
//
//   node tools/verify-queue-read-cheap.mjs
//
// WHAT THIS PROVES, on a seeded store of its own and through the panel's own classes and route:
//
//   1. THE COUNT. One list read of every queue asks the disk about every OPEN row and the newest twenty finished rows -
//      and about nothing else: three queues of 3 open + 30 finished rows cost 3 x (3 + 20) stats, not 3 x 33 twice over.
//   2. THE TTL. A second read inside the TTL costs ZERO stats, and the answer is the same answer.
//   3. THE FLAG, BOTH WAYS. A gone tree on an OPEN row reads `worktreeGone`; so does the newest finished row's (it is
//      drawn on open). A finished row OUTSIDE the window that nothing has ever looked at carries NO flag - an absent
//      flag is "not looked", never "gone" - and once a wide read has looked at it, the row keeps that answer through the
//      next window read, which stat-ed nothing new for it.
//   4. THE ROUTE. `GET /api/assistant/queue?profile=1` answers the read's phases and its `tree stat` count through the
//      real handler, so the number a report quotes is the number the route reports.
//
// WHY THE STORE IS SEEDED, NOT THE READER'S: the live queues are someone else's work in flight, and a gone tree there is
// a race (the panel's own sweep prunes it between two reads). This fixture writes the three cases the flag has to tell
// apart and never touches the live board - no panel is started at all.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Assistant } from "../lib/assistant.js";
import { TREE_READ_WINDOW, queueCounts } from "../lib/assistant/queue-read.js";

let checks = 0;
const say = (ok, name, extra = "") => {
  checks += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? `: ${extra}` : ""}`);
  if (!ok) process.exitCode = 1;
};

const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-queue-read-"));
const slash = (p) => String(p).replace(/\\/g, "/");
const OPEN = 3;
const FINISHED = 30;
const IDS = ["assistant-1", "assistant-2", "assistant-3"];

// The fixture: every tree exists except the three the flags have to tell apart. `gone.open` is an open row's tree,
// `gone.newest` is the newest finished row's, and `gone.old` is a finished row the pane's window never reaches.
const GONE = { open: "gone-open", newest: "gone-newest", old: "gone-old" };
function seed() {
  const state = path.join(dir, "state");
  mkdirSync(path.join(state, "assistants"), { recursive: true });
  writeFileSync(path.join(state, "assistants.json"), `${JSON.stringify({ version: 1, assistants: IDS.map((id, i) => ({ id, name: `Assistant #${i + 1}`, threadId: `panel-${id}` })) }, null, 2)}\n`);
  writeFileSync(path.join(state, "assistant.json"), `${JSON.stringify({ version: 1, settings: { seconds: 3600 }, watches: [], alerts: [], journal: [] }, null, 2)}\n`);
  writeFileSync(path.join(state, "jobs.json"), `${JSON.stringify({ version: 1, jobs: [] }, null, 2)}\n`);
  for (const id of IDS) {
    const trees = path.join(dir, "trees", id);
    mkdirSync(trees, { recursive: true });
    const tree = (name) => {
      const full = path.join(trees, name);
      mkdirSync(full, { recursive: true });
      return slash(full);
    };
    const tasks = [];
    for (let i = 1; i <= OPEN; i += 1) {
      tasks.push({ id: i, title: `open ${i}`, state: i === 1 ? "queued" : i === 2 ? "parked" : "ready", worktree: tree(`open-${i}`), files: [], threads: [] });
    }
    for (let i = 1; i <= FINISHED; i += 1) {
      tasks.push({ id: OPEN + i, title: `finished ${i}`, state: "done", worktree: tree(`done-${i}`), files: [], threads: [], doneAt: "2026-12-16T00:00:00.000Z", doneBy: "panel" });
    }
    // The three absent trees: the open row, the newest finished row and the oldest finished row.
    const goneAt = { [tasks[0].id]: GONE.open, [tasks[tasks.length - 1].id]: GONE.newest, [tasks[OPEN].id]: GONE.old };
    for (const [taskId, name] of Object.entries(goneAt)) {
      const row = tasks.find((t) => t.id === Number(taskId));
      if (row) row.worktree = `${slash(path.join(trees, name))}`; // never created
    }
    mkdirSync(path.join(state, "assistants", id), { recursive: true });
    writeFileSync(path.join(state, "assistants", id, "queue.json"), `${JSON.stringify({ version: 1, nextId: OPEN + FINISHED + 1, tasks }, null, 2)}\n`);
  }
  return state;
}

try {
  const state = seed();
  const assistantFile = path.join(state, "assistant.json");
  const assistant = new Assistant({
    config: { jobsFile: path.join(state, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (b) => ({ id: "job-1", ...b }) },
    getRows: () => [],
    getProjects: () => [],
    onLog: () => {},
  });

  const checker = assistant.treeReadChecker();
  assert.equal(typeof checker.known, "function", "the read paths share one TTL checker");

  // ---- 1. the count --------------------------------------------------------------------------------------------
  checker.reset();
  const views = IDS.map((id) => assistant.queueView(id));
  const first = checker.counts();
  const perQueue = OPEN + TREE_READ_WINDOW;
  say(
    first.stats === IDS.length * perQueue,
    `one list read asks the disk ${perQueue} times per queue (${IDS.length} queues)`,
    `${first.stats} stats (want ${IDS.length * perQueue}); rows read ${views.reduce((n, v) => n + v.tasks.length, 0)}`,
  );
  say(
    views.every((v) => v.tasks.length === OPEN + FINISHED),
    "every row is still decorated and returned",
    `${views.map((v) => v.tasks.length).join(" + ")} rows`,
  );
  say(first.paths === IDS.length * perQueue, "and each answer is remembered per path", `${first.paths} paths known`);

  // ---- 2. the TTL ---------------------------------------------------------------------------------------------
  checker.reset();
  const again = IDS.map((id) => assistant.queueView(id));
  const second = checker.counts();
  say(second.stats === 0, "a second read inside the TTL costs the disk nothing", `${second.stats} stats, ${second.hits} answers from the cache`);
  say(
    JSON.stringify(again.map((v) => v.tasks.filter((t) => t.worktreeGone).map((t) => t.id))) ===
      JSON.stringify(views.map((v) => v.tasks.filter((t) => t.worktreeGone).map((t) => t.id))),
    "and answers the same flags as the first",
  );

  // ---- 3. the flag, both ways ---------------------------------------------------------------------------------
  const [one] = views;
  const openGone = one.tasks.find((t) => t.state !== "done" && String(t.worktree || "").endsWith(GONE.open));
  const newestDone = one.tasks.filter((t) => t.state === "done").sort((a, b) => Number(b.id) - Number(a.id))[0];
  const oldDone = one.tasks.find((t) => String(t.worktree || "").endsWith(GONE.old));
  say(openGone?.worktreeGone === true, "an open row on a missing tree reads worktreeGone", `#${openGone?.id}`);
  say(newestDone?.worktreeGone === true, "so does the newest finished row (the pane draws it on open)", `#${newestDone?.id}`);
  say(oldDone !== undefined && oldDone.worktreeGone === undefined, "a finished row outside the window carries no claim", `#${oldDone?.id}`);
  say(
    one.counts.done === FINISHED && one.counts.total === OPEN + FINISHED,
    "the counts are untouched by which rows were looked at",
    JSON.stringify(queueCounts(one.tasks)),
  );
  // The digest draws only open rows, so its gone sentence must still be there for the open row's tree.
  const line = (one.digest || []).find((l) => String(l).includes(`#${openGone.id}`)) || "";
  say(/\(gone\)/.test(line), "the digest still names an open row's tree GONE", line.slice(0, 120));

  // ---- 4. the wide read, then the window again ----------------------------------------------------------------
  // A caller may ask about every row (`treeWindow: Infinity`): the old row's answer is then read, and the NEXT window
  // read carries it without a stat - the row keeps a truthful flag for as long as this process remembers it.
  const { decorateTasks } = await import("../lib/assistant/queue-read.js");
  const { readQueueFile } = await import("../lib/assistant/queue.js");
  const rows = readQueueFile(path.join(state, "assistants", "assistant-1", "queue.json")).tasks;
  const wide = decorateTasks(rows, { treeExists: checker, treeWindow: Infinity });
  say(wide.find((t) => t.id === oldDone.id)?.worktreeGone === true, "a wide read looks at the old row and finds it gone");
  checker.reset();
  const windowAgain = assistant.queueView("assistant-1");
  say(checker.counts().stats === 0, "the next window read still stats nothing for it", `${checker.counts().stats} stats`);
  say(
    windowAgain.tasks.find((t) => t.id === oldDone.id)?.worktreeGone === true,
    "and the old row still reads gone from the remembered answer",
  );

  // ---- 5. the route -------------------------------------------------------------------------------------------
  // The real handler, with the server's transport stubbed: `?profile=1` answers the read's phases and the `tree stat`
  // count, which is the number the report and the PR quote.
  const { createQueueRoutes, QUEUE_PATH } = await import("../routes/assistant-queue.js");
  const answers = [];
  const routes = createQueueRoutes({
    assistant,
    config: {},
    sendJson: (_res, code, body) => answers.push({ code, body }),
    readBody: async () => ({}),
    authorised: () => true,
  });
  checker.forget();
  checker.reset();
  await routes({ method: "GET", url: `${QUEUE_PATH}?profile=1` }, {}, QUEUE_PATH, new URL(`${QUEUE_PATH}?profile=1`, "http://127.0.0.1"));
  const answer = answers.pop() || {};
  const profile = answer.body?.profile || {};
  const ops = profile.operations || {};
  say(answer.code === 200, "GET /api/assistant/queue?profile=1 answers 200", `${answer.code}`);
  say(ops["tree stat"] === IDS.length * perQueue, "the profile counts the tree stats the read made", JSON.stringify(ops));
  say(Number.isFinite(Number(profile.totalMs)) && Number(profile.totalMs) > 0, "and quotes the read's milliseconds", `${profile.totalMs} ms`);
  say(
    JSON.stringify(profile.phases || {}).includes("queue views"),
    "beside the phase that owns the work",
    JSON.stringify(profile.phases || {}),
  );
  // A plain read answers no profile key at all: the tab's bytes are unchanged.
  await routes({ method: "GET", url: QUEUE_PATH }, {}, QUEUE_PATH, new URL(QUEUE_PATH, "http://127.0.0.1"));
  const plain = answers.pop() || {};
  say(plain.body && plain.body.profile === undefined, "a read without the flag carries no profile key");
} finally {
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${process.exitCode ? "FAILED" : "OK"} - ${checks} checks`);
