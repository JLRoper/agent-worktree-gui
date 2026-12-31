// The command audit store: one entry per action line, journalled before the effect and reconciled against the
// store it was meant to change.
//
// The defect class this file pins, in the row's own example: a route answers `ok: true` and silently drops the
// change. Counts of "did the call throw" cannot see it; a read-back can. Each case below is one verb, a fake route
// that answers ok without writing, and the field the store is caught disagreeing on.
//
// The last two cases drive the real harvest: the intent reaches the file before the spawner is called, and a QUEUE
// line through the real carrying path is MISSING when the queue method answers ok and files nothing.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { ASSISTANT_DIRECTOR_ID } from "../lib/roles.js";
import { CommandAuditStore, readCommandAudit, reconcileEntry, warningLine } from "../lib/assistant/command-audit.js";

const settle = (ms = 40) => new Promise((r) => setTimeout(r, ms));
const sha = (text) => createHash("sha256").update(String(text || "")).digest("hex");

const entryFor = (over = {}) => ({
  assistantId: "assistant-1",
  thread: ASSISTANT_THREAD,
  runId: "run-1",
  turn: "turn-1",
  verb: "queue",
  raw: "QUEUE assistant-1 | re-land the docs",
  parsed: {},
  at: new Date().toISOString(),
  lineIndex: 0,
  occurrence: 0,
  baseline: {},
  state: "pending",
  ...over,
});

// A route that answers ok and writes nothing. The point of every case below is that the reply is never read.
const okRoute = () => ({ ok: true });

test("a re-harvest of one turn journals one row, not two", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-command-audit-store-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new CommandAuditStore({ file: path.join(dir, "command-audit.json") });
  const entry = entryFor({ parsed: { assistantId: "assistant-1", text: "re-land the docs", title: "re-land the docs", detail: "", carriedKey: "turn-1|queue|0" } });
  const first = store.journal(entry);
  const second = store.journal(entry);
  assert.equal(store.all().length, 1, "the same turn, verb, occurrence and raw text are one row");
  assert.equal(first.id, second.id, "the id is stable across parses");
  assert.equal(readCommandAudit(store.file).length, 1, "and the file agrees");
});

test("a queue add that answered ok and dropped the thread is MISSING with the field named", () => {
  const entry = entryFor({
    parsed: {
      assistantId: "assistant-2",
      text: "re-land the docs",
      title: "re-land the docs",
      detail: "",
      thread: "wtgui/wanted",
      carriedKey: "turn-1|queue|0",
    },
  });
  const route = okRoute();
  // The route "succeeded" and the row the store holds is the old one: title and detail agree, thread does not.
  const tasks = [{ id: 7, title: "re-land the docs", detail: "", thread: "wtgui/kept", state: "queued", carriedKey: "turn-1|queue|0" }];
  const out = reconcileEntry(entry, { tasks: () => tasks, journal: () => [] });
  assert.equal(route.ok, true);
  assert.equal(out.state, "MISSING");
  assert.equal(out.field, "thread", "the disagreeing field is named");
  assert.match(out.showed, /wtgui\/kept/);
  assert.match(warningLine({ ...entry, ...out }), /^your turn wrote QUEUE .* and thread reads .* - re-issue it or correct it$/);
});

test("every verb is MISSING when its store holds no change, and each names its own field", () => {
  // A SPAWN-FAMILY LINE IS JUDGED ON THE CUT'S CLOCK (queue row 1177): inside the window a cut is known to take it
  // reads `unresolved` (its own case below), so these two are dated past the window - the store has been read and
  // the cut had its six minutes, which is exactly when MISSING becomes the true word.
  const OLD = "2026-12-14T21:59:28.000Z";
  const LATER = Date.parse("2026-12-14T22:10:00.000Z");
  const cases = [
    {
      verb: "spawn",
      parsed: { target: "demo", existing: false, phrase: "auditDemo", prompt: "write it" },
      at: OLD,
      read: { jobs: () => [], alerts: () => [], now: () => LATER },
      field: "job.cwd",
    },
    {
      verb: "spawnIn",
      parsed: { target: "C:/trees/existing", existing: true, prompt: "tidy it" },
      at: OLD,
      read: { jobs: () => [], alerts: () => [], now: () => LATER },
      field: "job.cwd",
    },
    {
      verb: "queue",
      parsed: { action: "edit", assistantId: "assistant-2", id: 7, fields: { thread: "wtgui/wanted" } },
      read: { tasks: () => [{ id: 7, title: "row", thread: "wtgui/kept" }], journal: () => [] },
      field: "thread",
    },
    {
      verb: "queue",
      parsed: { action: "state", assistantId: "assistant-2", id: 7, fields: { state: "done" } },
      read: { tasks: () => [{ id: 7, title: "row", state: "queued" }], journal: () => [] },
      field: "state",
    },
    {
      verb: "note",
      parsed: { text: "keep this" },
      read: { journal: () => [] },
      field: "journal.id",
    },
    {
      verb: "watch",
      parsed: { thread: "wtgui-worker", title: "the gate" },
      read: { watches: () => [] },
      field: "watch.thread",
    },
    {
      verb: "todo",
      parsed: { op: "add", text: "run the gate", target: "C:/trees/one" },
      read: { todos: () => ({ key: "demo::C:/trees/one", items: [] }) },
      field: "item.text",
    },
    {
      verb: "rule",
      parsed: { text: "a red gate is re-run once" },
      read: { rules: () => [] },
      field: "rule.id",
    },
    {
      verb: "answer",
      parsed: { card: "job-card-1", text: "the first option" },
      read: { card: () => ({ id: "job-card-1", question: { ownerAsk: { state: "asked" } } }) },
      field: "ownerAsk.state",
    },
    {
      verb: "restart",
      parsed: { target: "panel", reason: "the build moved" },
      read: { restart: () => ({ queued: [], consumed: [] }) },
      field: "restart.id",
    },
    {
      verb: "charter",
      parsed: { text: "the long answer" },
      read: { charter: () => "unchanged text" },
      field: "charter.sha",
      baseline: { charterSha: sha("unchanged text") },
    },
    {
      verb: "to",
      parsed: { thread: "wtgui-worker", text: "keep going" },
      read: { jobs: () => [], alerts: () => [] },
      field: "job.thread",
    },
    {
      verb: "message",
      parsed: { assistantId: "assistant-2", thread: "panel-assistant-2", text: "read the queue" },
      read: { jobs: () => [] },
      field: "job.thread",
    },
  ];
  for (const one of cases) {
    const entry = entryFor({ verb: one.verb, parsed: one.parsed, baseline: one.baseline || {}, raw: `${one.verb.toUpperCase()} the line`, ...(one.at ? { at: one.at } : {}) });
    const out = reconcileEntry(entry, one.read);
    assert.equal(out.state, "MISSING", `${one.verb} is missing when its store holds nothing`);
    assert.equal(out.field, one.field, `${one.verb} names the field that disagreed`);
    assert.match(warningLine({ ...entry, ...out }), / - re-issue it or correct it$/);
  }
});

// THE CUT'S OWN CLOCK (queue row 1177): a SPAWN's job registers two to several minutes after its turn. A store read
// inside that window must NOT call the line dropped, and it must say "not yet resolved" rather than "not carried
// out" - the second word tells a careful author to write the line again, which is a second worker on one row.
test("a SPAWN inside the cut window is not yet resolved, not MISSING, and asks for nothing", () => {
  const AT = "2026-12-14T21:59:28.000Z";
  const now = Date.parse(AT) + 60_000; // a minute in: the read the panel actually makes
  const entry = entryFor({
    verb: "spawn",
    raw: "SPAWN KIND research demo | cut it",
    parsed: { target: "demo", existing: false, phrase: "auditDemo", prompt: "cut it" },
    at: AT,
  });
  const out = reconcileEntry(entry, { jobs: () => [], alerts: () => [], journal: () => [], now: () => now });
  assert.equal(out.state, "unresolved", "a store that has not filled yet is not a verdict about the line");
  assert.equal(out.cutReads, 1, "the first read is counted");
  assert.ok(out.cutReadAt, "and its time recorded");
  assert.match(out.showed, /not yet resolved/, `the answer says what is true: ${out.showed}`);
  assert.doesNotMatch(out.showed, /nothing was started/, "and never says nothing was started");
  const asked = warningLine({ ...entry, ...out, cutReads: out.cutReads });
  assert.match(asked, /NOT YET RESOLVED/, `one formatter, its own voice: ${asked}`);
  assert.match(asked, /nothing is re-issued/, "nothing is asked of the author while the window is open");
  assert.doesNotMatch(asked, /re-issue it or correct it/, "the MISSING instruction is not printed for it");
});

test("a refusal the panel wrote is refused, with the panel's own words, not MISSING", () => {
  const entry = entryFor({
    verb: "spawn",
    raw: "SPAWN KIND implementation demo | cut it",
    parsed: { target: "demo", existing: false, phrase: "auditDemo", prompt: "cut it" },
  });
  const out = reconcileEntry(entry, {
    jobs: () => [],
    alerts: () => [],
    journal: () => [{ id: 1, kind: "spawn-refused", at: new Date().toISOString(), text: "SPAWN KIND implementation demo: no such project demo - nothing was cut" }],
  });
  assert.equal(out.state, "refused");
  assert.match(out.reason, /no such project demo/);
});

test("a line the grammar could not read is refused at journal time, never warned about", () => {
  const out = reconcileEntry(entryFor({ verb: "to", parsed: null, state: "refused", reason: "the grammar did not read this line" }), {});
  assert.equal(out.state, "refused");
  assert.doesNotMatch(warningLine({ ...entryFor({ verb: "to", parsed: null }), ...out }), /MISSING/);
});

async function board(t, { spawner = null } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-command-audit-harvest-"));
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "logs", "jobs.json"),
      defaultCwd: dir,
      assistantFile: path.join(dir, "logs", "assistant.json"),
      charterFile: path.join(dir, "logs", "assistant-charter.md"),
    },
    jobs: {
      list: () => [],
      get: () => null,
      firstOfThread: () => null,
      busyFor: () => ({ held: false, where: null, by: [] }),
    },
    getProjects: () => [{ name: "demo", path: path.join(dir, "demo"), mainBranch: "main", remote: "origin" }],
    spawner,
    onEvent: () => {},
    onLog: () => {},
  });
  t.after(async () => {
    clearTimeout(assistant.persistTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    await rm(dir, { recursive: true, force: true });
  });
  return { assistant, dir };
}

// THE JOB STORE'S OWN STATE REACHES A VERDICT (queue row 1803): an absence sentence has to say whether the store it
// read was settled or still holding a write. The read bundle publishes that fact from the store itself
// (`persistState()`, lib/jobs/persist.js), and a jobs object without it answers null rather than guessing.
test("the job store's write state reaches the audit's read bundle", async (t) => {
  const { assistant } = await board(t);
  assert.equal(assistant.commandAuditReads().jobsState(), null, "a store that does not report its write state says so");

  assistant.jobs.persistState = () => ({ armed: true, pending: null, inFlight: 0, lastWrite: null });
  const armed = assistant.commandAuditReads().jobsState();
  assert.equal(armed.settling, true, "an armed write is a store that is settling");
  assert.match(String(armed.why), /a write is armed/, armed.why);

  assistant.jobs.persistState = () => ({ armed: false, pending: null, inFlight: 2, lastWrite: { at: "2026-12-31T16:13:20.000Z" } });
  const flying = assistant.commandAuditReads().jobsState();
  assert.equal(flying.settling, true);
  assert.match(String(flying.why), /a write is in flight \(2\)/, flying.why);
  assert.equal(flying.lastWriteAt, "2026-12-31T16:13:20.000Z");

  assistant.jobs.persistState = () => ({ armed: false, pending: null, inFlight: 0, lastWrite: null });
  assert.equal(assistant.commandAuditReads().jobsState().settling, false, "and a quiet store is settled");
});

// THE READ A VERDICT WAS TAKEN AGAINST SURVIVES THE FILE (queue row 1803): a boot that reads the store again must not
// lose the instant, the re-read, the store's word or which absence was claimed.
test("an absence's read stamp and store state survive the store file", async (t) => {
  const { assistant } = await board(t);
  const written = assistant.commandAudit.journal({
    id: "entry-absence-1",
    assistantId: "assistant-1",
    thread: ASSISTANT_THREAD,
    turn: "turn-absence",
    verb: "spawn",
    raw: "SPAWN AS aPhrase KIND turnover demo | cut it",
    parsed: { target: "demo", existing: false, phrase: "aPhrase", prompt: "cut it" },
    at: "2026-12-31T16:13:10.101Z",
    lineIndex: 0,
    occurrence: 0,
    baseline: { jobIds: [] },
    state: "unresolved",
    showed: "a cut for this tree is in flight and has not recorded its job yet",
    readAt: "2026-12-31T16:13:26.083Z",
    reReadAt: "2026-12-31T16:13:26.104Z",
    reads: 2,
    storeState: "settled",
    absence: "unseen",
  });
  assert.ok(written, "the entry was journalled");
  const back = readCommandAudit(assistant.commandAudit.file).find((e) => e.id === "entry-absence-1");
  assert.equal(back.readAt, "2026-12-31T16:13:26.083Z");
  assert.equal(back.reReadAt, "2026-12-31T16:13:26.104Z");
  assert.equal(back.reads, 2);
  assert.equal(back.storeState, "settled");
  assert.equal(back.absence, "unseen");
});

const turn = (id, text, extra = {}) => ({
  id,
  thread: ASSISTANT_THREAD,
  turn: 1,
  status: "done",
  startedAt: new Date(Date.now() - 120_000).toISOString(),
  endedAt: new Date().toISOString(),
  lines: [{ kind: "text", text, at: Date.now() - 60_000 }],
  ...extra,
});

test("the intent is on disk before the effect: the spawner sees its own journal row", async (t) => {
  let seen = null;
  const { assistant } = await board(t, {
    spawner: async () => {
      seen = readCommandAudit(path.join(path.dirname(assistant.file), "command-audit.json"));
      return null;
    },
  });
  assistant.setSettings({ spawn: "auto" });
  await assistant.harvest(turn("turn-before-1", "SPAWN KIND research demo | write the notes"));
  assert.ok(seen, "the spawner was called");
  assert.equal(seen.length, 1, "one entry existed before the spawner ran");
  assert.equal(seen[0].verb, "spawn");
  assert.equal(seen[0].state, "pending", "the effect had not answered yet");
});

test("a QUEUE line carried through the real harvest is MISSING when the queue answers ok and files nothing", async (t) => {
  const { assistant } = await board(t);
  assistant.createAssistant({ roleId: ASSISTANT_DIRECTOR_ID, name: "Assistant #2" });
  const second = assistant.assistantRecord("assistant-2");
  // The route's reply is `ok: true`. The store is not written: the row the line asked for does not exist.
  assistant.queueMutate = () => ({ ok: true });
  await assistant.harvest(
    turn("turn-queue-1", "QUEUE assistant-1 | re-land the docs branch", {
      thread: second.threadId,
      assistantId: "assistant-2",
      lines: [{ kind: "text", text: "QUEUE assistant-1 | re-land the docs branch", at: Date.now() - 60_000 }],
    }),
  );
  await settle();
  const rows = assistant.commandAudit.forTurn("turn-queue-1");
  const queue = rows.find((row) => row.verb === "queue");
  assert.ok(queue, "the line was journalled");
  assert.equal(queue.state, "MISSING", "the read-back disagrees with the ok reply");
  assert.equal(queue.field, "row");
  const card = assistant.alerts.find((a) => a.rule === "command-missing" && a.auditId === queue.id);
  assert.ok(card, "one board alert names the missing line");
  assert.match(card.warning, /^your turn wrote QUEUE /);
  assert.doesNotMatch(card.warning, /QUEUE QUEUE/, "the line's own verb is written once");
  assert.match(card.warning, /no row in assistant-1's queue carries/);
  assert.match(assistant.digest("assistant-2"), /Command lines the panel did NOT carry out/);
});
