// A forced RESTART line: the one bounce a plain line can never ask for.
//
//   node --test test/assistant-restart-force.test.js
//
// The panel refuses a `RESTART panel` whose checkout's package.json names the version this process already serves,
// because that bounce would put the same build back. The refusal is right for a plain line, and it was impossible to
// override from a turn: POST /api/restart has taken `force: true` since the controller was written, but the
// assistant's line grammar had no word for it, so a deliberate same-version bounce (a boot-timing proof, a health
// bounce) could not be asked for from any turn at all.
//
// `RESTART panel force | <why>` is that word. The parser owns it - it is read only as the word alone between the
// target and the pipe, never out of the reason's prose - and it travels to restart.request as `force: true`. The
// entry queues exactly as a plain one does (no thread handed over, so it starts as the turn ends), the turn journal
// says FORCED, and a forced line with no reason is refused by the controller in its own words. The version guard a
// plain line meets is untouched: the last test asks for a plain line after a forced one has been queued and gets the
// same refusal the plain line always got.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { parseActions } from "../lib/assistant/actions.js";
import { RestartController } from "../lib/restart.js";

// The version the fixture panel serves, and the version its checkout names unless a test says otherwise.
const VERSION = "1.9.0";
const thread = "panel-assistant";

function makeHarness(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-restart-force-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = path.join(dir, "hermes");
  mkdirSync(home, { recursive: true });
  // The provider preflight wants a key NAME with a value; the value is a placeholder on purpose.
  writeFileSync(path.join(home, ".env"), "OPENROUTER_API_KEY=sandbox-placeholder-not-a-real-key\n", "utf8");

  // A live job on the assistant's own thread, as in the plain-line test: the turn end is the boundary, so this job
  // must not hold the entry.
  const jobs = {
    jobs: [{ id: "sweep-1", thread, status: "running" }],
    list() {
      return this.jobs;
    },
    runningJobs() {
      return this.jobs.filter((j) => j.status === "running");
    },
    firstOfThread: () => null,
    create: async () => ({ id: "unused" }),
  };

  const exits = [];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json"), defaultCwd: dir },
    jobs,
    getProjects: () => [],
    getRows: () => [],
    onLog: () => {},
  });
  t.after(() => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
  });

  const controller = new RestartController({
    config: { restartFile: path.join(dir, "restart.json"), pythonBin: "node" },
    jobs,
    assistant: null,
    home,
    log: () => {},
    credentials: () => ({ url: "http://127.0.0.1:1", key: "k" }),
    // The panel path with a stub replacement: nothing here bounces the gateway or exits this process.
    spawnPanel: () => ({ command: "stub panel replacement", pid: 5150, at: new Date().toISOString() }),
    shutdown: (code) => exits.push(code),
    pollMs: 20,
    version: VERSION,
    packageVersion: () => VERSION,
    onState: () => {},
  });

  const seen = [];
  const records = [];
  assistant.onRestart = (spec) => {
    seen.push(spec);
    const rec = controller.request(spec);
    records.push(rec);
    return rec;
  };

  return { dir, assistant, controller, seen, records, exits };
}

async function harvestLine(h, text, id) {
  await h.assistant.harvest({
    id,
    thread,
    assistantId: "assistant-1",
    status: "done",
    prompt: "",
    startedAt: new Date().toISOString(),
    lines: [{ kind: "text", text }],
  });
}

test("the parser owns the word: `force` alone before the pipe is the flag, a reason that says it is prose", () => {
  const forced = parseActions("RESTART panel force | boot timing proof");
  assert.equal(forced.restart.length, 1);
  assert.equal(forced.restart[0].target, "panel");
  assert.equal(forced.restart[0].force, true, "the word between the target and the pipe is the flag");
  assert.equal(forced.restart[0].reason, "boot timing proof", "and it is not part of the reason");

  const prose = parseActions("RESTART panel | force the toggle to reload");
  assert.equal(prose.restart[0].force, undefined, "a reason beginning with the word is not the flag");
  assert.equal(prose.restart[0].reason, "force the toggle to reload");

  const proseNoPipe = parseActions("RESTART panel force the reload after the toggle");
  assert.equal(proseNoPipe.restart[0].force, undefined, "the flag is the word alone, never the head of the reason");
  assert.equal(proseNoPipe.restart[0].reason, "force the reload after the toggle");

  const bare = parseActions("RESTART panel force");
  assert.equal(bare.restart[0].force, true, "a forced line with no reason is still a forced attempt, refused by the controller");

  const gateway = parseActions("RESTART gateway force | reload the .env");
  assert.equal(gateway.restart[0].force, true, "the word parses the same on either target");
});

test("a forced line on the version already served queues, records force, and journals FORCED", async (t) => {
  const h = makeHarness(t);
  const reason = "boot timing proof for the same 1.9.0 build, so the panel must come back on this version";
  await harvestLine(h, `RESTART panel force | ${reason}`, "turn-restart-force");

  assert.equal(h.seen.length, 1, "the forced line was read and carried");
  assert.deepEqual(
    h.seen[0],
    { target: "panel", reason, requestedBy: "assistant", force: true },
    "the parser's force reached the restart request",
  );
  assert.equal("waitFor" in h.seen[0], false, "no thread is handed to the controller - the turn end is the boundary");
  assert.equal(h.records[0]?.accepted, true, "the controller accepted the bounce the version guard would refuse");
  assert.equal(h.records[0]?.force, true, "and the record says it was forced");
  assert.equal(h.records[0]?.waitingFor, null, "a forced entry has nothing to wait for either");
  assert.equal(h.records[0]?.reason, reason, "and the reason the turn wrote rides into the queue");

  const queued = h.assistant.journal.find((j) => j.kind === "restart-queued");
  assert.ok(queued, "the queue is journalled on the turn");
  assert.match(queued.text, /FORCED/, "and the journal line says forced");
  assert.ok(queued.text.includes(reason), "with the reason the turn wrote");
  assert.ok(
    h.controller.state().journal.some((j) => /forced past the same-version refusal/.test(j.text)),
    "the controller's own journal records that the version refusal was skipped on purpose",
  );
});

test("a forced line with no reason is refused by name, and nothing is queued", async (t) => {
  const h = makeHarness(t);
  await harvestLine(h, "RESTART panel force", "turn-restart-force-no-reason");

  assert.equal(h.records.length, 0, "no entry was made");
  const refused = h.assistant.journal.find((j) => j.kind === "restart-refused");
  assert.ok(refused, "the refusal is journalled on the turn");
  assert.match(refused.text, /forced restart needs a reason/, "in the forced sentence, not the plain one");
  assert.match(refused.text, /RESTART panel force/, "and it names the shape that is missing the reason");
});

test("the version guard still refuses a plain line, including after a forced one has landed", async (t) => {
  // The forced entry first: the same reader, the same version, the flag given deliberately.
  const forced = makeHarness(t);
  await harvestLine(forced, "RESTART panel force | health bounce after the gateway restart", "turn-force-first");
  assert.equal(forced.records[0]?.force, true, "the forced line queued");

  // Then a plain line on a panel that names the version it serves. It is the refusal the forced flag must not weaken.
  const plain = makeHarness(t);
  await harvestLine(plain, "RESTART panel | pick up whatever landed", "turn-plain-after-force");
  assert.equal(plain.records.length, 0, "a plain line is still refused, so nothing was queued");
  assert.equal(plain.seen[0]?.force, false, "the flag is stated false for a plain line, never left to a default");
  const refused = plain.assistant.journal.find((j) => j.kind === "restart-refused");
  assert.ok(refused, "the refusal is journalled");
  assert.match(refused.text, /already serves/, "the version guard is the one that spoke");
  assert.match(refused.text, /bounce it for nothing/);
});
