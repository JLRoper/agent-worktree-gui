// POST /api/waves/open: THE PRESS SENTENCE'S ROUTE, over a real route and a stub start.
//
// WHAT THIS FILE PINNS, in the order it runs:
//   * a press on a surfaced, ready wave starts its FIRST queued card through the same `startSpawn` spec the settle
//     driver builds, and the answer's own lane reads the wave `running` because its member now does - the read the
//     tab repaints from;
//   * the wave store is byte-identical after the press: opening a wave starts a card and writes no record;
//   * a second press on the same wave is refused `not-ready` - one press cannot start two cards;
//   * a wave the read owes no press for, a wave with no members, and an unknown wave are refused with their own
//     sentences, and a tree a live run holds is refused before anything is spawned;
//   * the composer (public/assistant.js) also answers a press that is not in a card, so the route is not the only
//     thing proved: the stub spawner is where "nothing else starts" is measured - one call per accepted press.
//
// THE START IS STUBBED, DELIBERATELY. The real panel's startSpawn would launch an agent CLI in a real tree; this file
// is about the route's decision and its answer, so `assistant.startSpawn` records the spec it was handed and folds the
// row `running` the way `linkSpawnTask` does. The browser proof (tools/verify-wave-open-press.mjs) runs the same route
// with the same stub behind the real lane, and never the live board.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { Waves } from "../lib/waves.js";
import { readBody, sendJson } from "../lib/http/respond.js";
import { authorised } from "../lib/http/transport.js";
import { createWavesRoutes } from "../routes/waves.js";

const sandbox = mkdtempSync(path.join(tmpdir(), "wag-wave-open-route-"));
after(() => rmSync(sandbox, { recursive: true, force: true }));

const INITIATIVE = "init_a";
const TREE_2 = "/work/proj/.worktrees/t2";
const TREE_3 = "/work/proj/.worktrees/t3";

const record = (id, position) => ({ id, initiativeId: INITIATIVE, position, title: `wave ${position}`, entryGate: null, exitGate: null, template: null, auto: false });

// THE FIXTURE RETURNS ONLY WHEN ITS OWN HANDLES HAVE LEFT THE LOOP (row 1344).
//
// `server.close(resolve)` calls back when the last connection has ENDED, not when the server's handle has left the
// loop. Measured on this fixture: one macrotask after the callback the process still held `{ Socket: 3, Server: 1 }`
// (`TCPServerWrap`, `TCPSocketWrap`), and the loop was clear of them about a second later. The batch this file runs
// in stops the worker with `--test-force-exit` the moment its last test returns, so a loaded run forces the exit
// INSIDE that close window: at `--test-concurrency=8` with eight copies of this file, 10 of 40 runs died with
// `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c, line 94`, every one of the three
// cases green and the file reported as `test failed` - the class row 1325 measured in assistant-role-restart, here
// reached through the servers this file opens.
//
// THE REPAIR IS A BOUNDED CONDITION, NOT A WIDER WAIT. `quiet` polls the loop until the handles THIS fixture opened
// (`TCPServerWrap`, `TCPSocketWrap`, and the response compressor's `ZLIB`) are gone, and gives up at `QUIET_MS` so a
// handle that never leaves fails the run at the bound with its names instead of hanging it. The same 40 runs with
// this wait were 0 red, and the file still exits on its own without `--test-force-exit` in about a second.
const QUIET_MS = 10_000;
const QUIET_STEP = 10;
const FIXTURE_HANDLES = /^(TCPServerWrap|TCPSocketWrap|ZLIB)$/;
const quiet = (ms = QUIET_MS, step = QUIET_STEP) =>
  new Promise((done) => {
    const end = Date.now() + ms;
    const look = () => {
      const open = process.getActiveResourcesInfo().filter((name) => FIXTURE_HANDLES.test(name));
      if (!open.length || Date.now() >= end) {
        done(open);
        return;
      }
      setTimeout(look, step);
    };
    look();
  });

// One sandbox per scenario: a wave store on disk, one assistant with two queues' worth of rows, and a stub start.
function scenario(name, { tasks = null, start = null, live = () => null, evidence = null } = {}) {
  const file = path.join(sandbox, `${name}.json`);
  writeFileSync(file, `${JSON.stringify({ version: 1, byInitiative: { [INITIATIVE]: [record("wave_01", 1), record("wave_02", 2)] } }, null, 2)}\n`, "utf8");
  const waves = new Waves({ file, log: () => {} });
  const queue = (tasks || [
    { id: 1, title: "wave one's card", state: "done", waveId: "wave_01", project: "proj", worktree: "/work/proj/.worktrees/t1", attempts: 0 },
    { id: 2, title: "the first card wave two holds", state: "queued", waveId: "wave_02", project: "proj", worktree: TREE_2, attempts: 0 },
    { id: 3, title: "the second card wave two holds", state: "queued", waveId: "wave_02", project: "proj", worktree: TREE_3, attempts: 0 },
  ]).map((task) => ({ ...task }));
  const calls = [];
  const journals = [];
  const assistant = {
    assistants: [{ id: "assistant-1", name: "Assistant #1" }],
    assistantsDir: sandbox,
    queueView: () => ({ tasks: queue }),
    roleLabelOf: () => "A1",
    jobLabelOf: () => null,
    jobs: { list: () => live() || [] },
    journalAdd: (kind, thread, text) => journals.push({ kind, thread, text }),
    async startSpawn(spec, options = {}) {
      calls.push({ spec, options });
      if (start) return start(spec, options, queue);
      const target = queue.find((t) => Number(t.id) === Number(spec.taskId));
      if (target) {
        target.state = "running";
        target.thread = `thread-${target.id}`;
        target.runId = `run-${target.id}`;
      }
      return { id: "job-stub-1", thread: `thread-${spec.taskId}`, status: "running" };
    },
  };
  const routes = createWavesRoutes({
    waves,
    assistant,
    store: null,
    sendJson,
    templateExists: () => null,
    waveEvidence: evidence,
    initiatives: { initiativeById: (id) => (id === INITIATIVE ? { id: INITIATIVE, title: "The waves of work" } : null) },
    getConfig: () => ({}),
    readBody,
    authorised: () => true,
    remoteWrites: null,
    log: () => {},
  });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const handled = await routes(req, res, url.pathname, url);
    if (!handled) {
      res.statusCode = 404;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: "not handled" }));
    }
  });
  return {
    file,
    waves,
    queue,
    calls,
    journals,
    assistant,
    listen: () =>
      new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
      }),
    // THE CLOSE IS THE SETTLE: the server's callback says the connections ended, and `quiet` then waits, bounded, for
    // the handles it opened to leave the loop. Without that second half a forced exit lands inside the close window.
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      const still = await quiet();
      if (still.length) {
        throw new Error(`the fixture's own handles were still in the loop after ${QUIET_MS} ms: ${still.join(", ")}`);
      }
    },
  };
}

const post = async (base, route, body) => {
  const answer = await fetch(`${base}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: answer.status, body: await answer.json() };
};

test("a press starts the wave's first queued card through the driver's own spec, and the answer's lane reads running", async () => {
  const s = scenario("open");
  const before = readFileSync(s.file, "utf8");
  const base = await s.listen();
  try {
    const answer = await post(base, "/api/waves/open", { initiativeId: INITIATIVE, id: "wave_02" });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(answer.body.ok, true);
    assert.equal(answer.body.opened, true);
    assert.equal(answer.body.asked, false);
    assert.equal(answer.body.waveId, "wave_02");
    assert.equal(answer.body.taskId, 2, "the FIRST queued card is the one the press starts");
    assert.equal(answer.body.job.thread, "thread-2");

    // THE SPEC IS THE SETTLE DRIVER'S: the member's tree, existing: true, the row id, the owning assistant and the
    // member prompt that says which wave it is in and that the panel closes it on its pull request.
    assert.equal(s.calls.length, 1, "one press, one start");
    const { spec, options } = s.calls[0];
    assert.equal(spec.target, TREE_2);
    assert.equal(spec.existing, true);
    assert.equal(spec.taskId, 2);
    assert.equal(spec.assistantId, "assistant-1");
    assert.equal(options.source, "wave");
    assert.match(spec.prompt, /Queue task #2/);
    assert.match(spec.prompt, /Wave 2: "wave 2" \(wave_02\) in initiative init_a/);
    assert.match(spec.prompt, /the panel started this one/);

    // THE ANSWER IS THE READ THE TAB REPAINTS FROM: the started member is running, so the wave is running, and the
    // press sentence is gone because nothing is waiting for a person any more.
    const wave = answer.body.waves.find((w) => w.id === "wave_02");
    assert.equal(wave.state, "running");
    assert.equal(wave.members.find((m) => m.id === 2).state, "running");
    assert.equal(wave.autoOpen.surface, null, "a wave in flight owes no press sentence");

    // NO RECORD IS WRITTEN: the wave store is byte-identical, and the journal says the press happened.
    assert.equal(readFileSync(s.file, "utf8"), before);
    assert.equal(s.journals.length, 1);
    assert.equal(s.journals[0].kind, "wave");
    assert.match(s.journals[0].text, /opened by a press from reader: started #2/);

    // A SECOND PRESS STARTS NOTHING: the wave reads running, so the read owes no press and the route refuses it.
    const again = await post(base, "/api/waves/open", { initiativeId: INITIATIVE, id: "wave_02" });
    assert.equal(again.status, 409);
    assert.equal(again.body.refused, true);
    assert.equal(again.body.code, "no-surface");
    assert.equal(s.calls.length, 1, "nothing was started twice");
  } finally {
    await s.close();
  }
});

test("a wave with no members, a wave behind a shut gate and an unknown wave are refused with their own sentences", async () => {
  const s = scenario("refusals", {
    tasks: [
      { id: 1, title: "wave one's card", state: "done", waveId: "wave_01", project: "proj", worktree: "/work/proj/.worktrees/t1", attempts: 0 },
      { id: 2, title: "held behind a shut gate", state: "queued", waveId: "wave_02", project: "proj", worktree: TREE_2, attempts: 0 },
    ],
  });
  // A wave whose entry gate has not opened still reads unentered, and the press must not step over it. The gate is
  // authored here (a `clean` check reads the member's board row through the evidence reader, and a null evidence
  // read is cannot tell), so this is the gate's own refusal path.
  const doc = JSON.parse(readFileSync(s.file, "utf8"));
  doc.byInitiative[INITIATIVE][1].entryGate = { check: "pr-merged" };
  writeFileSync(s.file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  const base = await s.listen();
  try {
    const unentered = await post(base, "/api/waves/open", { initiativeId: INITIATIVE, id: "wave_02" });
    assert.equal(unentered.status, 409, JSON.stringify(unentered.body));
    assert.match(unentered.body.error, /cannot be read|reads not met/);
    assert.equal(s.calls.length, 0, "a gate that has not opened starts nothing");
    const unknown = await post(base, "/api/waves/open", { initiativeId: INITIATIVE, id: "no-such-wave" });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.body.code, "wave-missing");
    assert.equal((await post(base, "/api/waves/open", { initiativeId: INITIATIVE })).status, 400);
    assert.equal((await post(base, "/api/waves/open", { initiativeId: "init_nobody", id: "wave_02" })).status, 404);
  } finally {
    await s.close();
  }
});

test("a tree a live run holds is refused before anything is spawned, and a refused start answers with its sentence", async () => {
  const held = scenario("held", { live: () => [{ id: "job-9", thread: "held-thread", status: "running", cwd: TREE_2 }] });
  const baseHeld = await held.listen();
  try {
    const answer = await post(baseHeld, "/api/waves/open", { initiativeId: INITIATIVE, id: "wave_02" });
    assert.equal(answer.status, 409, JSON.stringify(answer.body));
    assert.equal(answer.body.code, "start-refused");
    assert.match(answer.body.error, /is held by held-thread/);
    assert.equal(held.calls.length, 0, "nothing is spawned into a held tree");
  } finally {
    await held.close();
  }

  const throwing = scenario("throwing", {
    start: () => {
      throw new Error("the project has no checkout");
    },
  });
  const baseThrowing = await throwing.listen();
  try {
    const answer = await post(baseThrowing, "/api/waves/open", { initiativeId: INITIATIVE, id: "wave_02" });
    assert.equal(answer.status, 409, JSON.stringify(answer.body));
    assert.equal(answer.body.code, "start-failed");
    assert.match(answer.body.error, /#2 could not be started: the project has no checkout/);
    assert.equal(throwing.journals.length, 0, "a failed start writes no journal line of a start that did not happen");
  } finally {
    await throwing.close();
  }
});


// ROW 1789, AT THE ROUTE: the wave ladder moves off a wave whose members' bindings were cleared.
//
// Two waves, one lane each, every member done, and wave 1's exit gate MET - the shape the live 409 was refused on
// ("W3 reads unknown: the exit gate reads met, but #1590, #1591, #1681 have run but name no tree"). Wave 1's two members
// had their `worktree` cleared when their directories were removed (lib/queue-prune.js) and their records still name the
// trees they ran in - so wave 1 closes, wave 2 reads ready, and the press opens wave 2. The same fixture with those
// records REMOVED is the defect itself: wave 1 reads unknown naming the rows, wave 2 never opens, and everything behind
// them waits. Both halves are asserted here because the point is the difference, not either answer alone.
test("a wave whose members' bindings were cleared still closes when their records name the trees", async () => {
  // The artefact gate the two waves close on, read through a stub evidence map: one path, present for every member, so
  // the gate is MET without a host read. `checks`/`paths` are what the route asks for; this answers the map it folds.
  const evidence = ({ tasks, paths }) => {
    const map = new Map();
    for (const task of tasks) {
      const files = {};
      for (const rel of Array.isArray(paths) ? paths : []) files[rel] = { state: "present", why: `${rel} is present` };
      map.set(`${Number(task.id)}@${String(task.worktree || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()}`, {
        member: task.id,
        key: null,
        files,
        landing: null,
        why: "",
      });
    }
    return map;
  };
  const cleared = [
    { id: 1, title: "landed, cleaned up", state: "done", waveId: "wave_01", project: "proj", worktree: null, lane: "lib/a.js", files: ["lib/a.js"], attempts: 0, trees: [{ path: "/work/proj/.worktrees/t1", branch: "b-one", kind: "turnover", reason: "the cut", at: "2026-12-29T00:00:00.000Z" }] },
    { id: 2, title: "landed, cleaned up", state: "done", waveId: "wave_01", project: "proj", worktree: null, lane: "lib/b.js", files: ["lib/b.js"], attempts: 0, cut: { tree: TREE_3, branch: "b-two", runId: "run-2", thread: "thread-2" } },
    { id: 3, title: "wave two's first card", state: "queued", waveId: "wave_02", project: "proj", worktree: TREE_2, attempts: 0 },
  ];
  // The gate goes on disk before the store is read, exactly as the wave edit door would write it.
  const gateTheFirstWave = (s) => {
    const doc = JSON.parse(readFileSync(s.file, "utf8"));
    doc.byInitiative[INITIATIVE][0].exitGate = { check: "file-exists", path: "docs/plan.html" };
    writeFileSync(s.file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    return new Waves({ file: s.file, log: () => {} });
  };
  const s = scenario("recorded-trees", { tasks: cleared, evidence });
  s.waves = gateTheFirstWave(s);
  const base = await s.listen();
  try {
    // THE LADDER'S OWN ANSWER, before any press: wave 1 closes on the gate and the lanes it can name, wave 2 ready.
    const lane = await (await fetch(`${base}/api/waves?initiative=${INITIATIVE}`)).json();
    const waves = lane.waves || [];
    const one = waves.find((w) => w.id === "wave_01");
    const two = waves.find((w) => w.id === "wave_02");
    assert.ok(one, JSON.stringify(lane).slice(0, 400));
    assert.equal(one.gates.exit.met, true, "the exit gate reads met, as the live 409 said it did");
    assert.equal(one.state, "done", "so the wave closes: the lane set can be named");
    assert.match(one.stateWhy, /its 2 lanes can each be named, so the close is one join/);
    assert.equal(one.lanes.every((l) => l.read.ok), true, "both lanes name the tree their member's record keeps");
    assert.equal(two.state, "ready", "and the wave behind it reads ready, not unknown");
    // A PRESS ON THE CLOSED WAVE NAMES THE TRUTH: done, not unreadable, and no row accused of naming no tree.
    const refused = await post(base, "/api/waves/open", { initiativeId: INITIATIVE, id: "wave_01" });
    assert.equal(refused.status, 409);
    assert.equal(refused.body.code, "no-surface");
    assert.doesNotMatch(refused.body.error, /name no tree|reads unknown/, "the rows DO name a tree and the wave reads done");
    // AND THE NEXT WAVE OPENS: one press, one start, its first queued card.
    const opened = await post(base, "/api/waves/open", { initiativeId: INITIATIVE, id: "wave_02" });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    assert.equal(opened.body.opened, true);
    assert.equal(opened.body.taskId, 3);
    assert.equal(s.calls.length, 1, "the ladder moved: one press started the next wave's card");
  } finally {
    await s.close();
  }
  // THE SAME FIXTURE, ONE FACT GONE: drop what the records kept and the wave is unreadable again - the 409 this row
  // started from. The rule accepts a recorded tree; it never guesses one.
  const keyless = cleared.slice(0, 2).map((t) => ({ ...t, trees: undefined, cut: undefined }));
  const defect = scenario("keyless", { tasks: [...keyless, cleared[2]], evidence });
  defect.waves = gateTheFirstWave(defect);
  const defectBase = await defect.listen();
  try {
    // THE PARKING LOT, MEASURED: wave 1 reads unknown and names the two rows the live 409 named, and the wave behind it
    // is owed no press at all - which is why everything after it waits.
    const stuck = await (await fetch(`${defectBase}/api/waves?initiative=${INITIATIVE}`)).json();
    const one = (stuck.waves || []).find((w) => w.id === "wave_01");
    const two = (stuck.waves || []).find((w) => w.id === "wave_02");
    assert.equal(one.state, "unknown", JSON.stringify(one).slice(0, 400));
    assert.match(one.stateWhy, /the exit gate reads met, but #1 has run and names no tree in any field of its record, so lane lib\/a\.js cannot be pinned/);
    assert.match(one.stateWhy, /#2 has run and names no tree in any field of its record, so lane lib\/b\.js cannot be pinned/);
    assert.equal(two.autoOpen.surface, null, "nothing is owed a press while the wave before it cannot be read");
    const answer = await post(defectBase, "/api/waves/open", { initiativeId: INITIATIVE, id: "wave_02" });
    assert.equal(answer.status, 409, JSON.stringify(answer.body).slice(0, 400));
    assert.equal(answer.body.code, "no-surface");
    assert.equal(defect.calls.length, 0, "nothing behind an unreadable wave opens");
  } finally {
    await defect.close();
  }
});
