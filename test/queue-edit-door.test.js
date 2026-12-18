// THE EDIT DOOR REFUSES A FIELD IT DOES NOT CARRY, BY NAME (queue row 1201).
//
// Measured: `POST /api/assistant/queue {action: "edit", id, threads: [...]}` answered 200 and wrote nothing, and the
// same for `threadTrees`. A caller that posted one believed it had written it - the row looked edited in the reply and
// was untouched on disk. The rule now is the one the brief states: a field the door does not carry is REFUSED BY NAME,
// with the door that does carry it where one exists, and nothing is written.
//
// What this file pins:
//
//   1. `threads`, `threadTrees`, `members` and an invented field are 400s that name the field, and the row on disk is
//      byte-for-byte untouched;
//   2. a field another door writes names that door (`state` -> the `state` action, `owner` -> `reassign`);
//   3. the POST envelope (`action`, `assistantId`, `id`, `by`) is not a field: an ordinary edit still lands, and its
//      answer is the row as written;
//   4. `editTask` itself throws `queue-field` for a direct caller, so a script that drives the transform gets the same
//      answer as the route.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { createQueueRoutes } from "../routes/assistant-queue.js";
import { editRefusal, editTask, EDIT_FIELDS } from "../lib/assistant/queue.js";

async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-edit-door-"));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], firstOfThread: () => null, create: async (body) => ({ id: "job-1", ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  t.after(async () => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const sent = [];
  const routes = createQueueRoutes({
    assistant,
    config: { token: "queue-token" },
    sendJson: (res, status, payload) => sent.push({ status, payload }),
    readBody: async (req) => JSON.parse(req.bodyText ?? "{}"),
    authorised: (req, token) => req.headers?.["x-panel-token"] === token,
  });
  const call = async (body) => {
    const url = new URL("http://127.0.0.1/api/assistant/queue");
    const req = { method: "POST", url: url.pathname, headers: { "x-panel-token": "queue-token" }, bodyText: JSON.stringify(body) };
    assert.equal(await routes(req, {}, "/api/assistant/queue", url), true);
    return sent.at(-1);
  };
  const row = (id = 1) => JSON.parse(readFileSync(path.join(dir, "assistants", "assistant-1", "queue.json"), "utf8")).tasks.find((t) => Number(t.id) === Number(id));
  assistant.queueMutate("assistant-1", "add", { title: "the row an edit is asked about" }, { by: "reader" });
  return { assistant, call, row };
}

test("an edit naming threads, threadTrees, members or an invented field is refused by name and writes nothing", async (t) => {
  const { call, row } = await panel(t);
  const before = row();
  for (const [field, value] of [
    ["threads", ["wtgui-hand-written-aaaaaa"]],
    ["threadTrees", { "wtgui-hand-written-aaaaaa": { path: "a/tree" } }],
    ["members", [2, 3]],
    ["nonsense", true],
  ]) {
    const answer = await call({ assistantId: "assistant-1", action: "edit", id: 1, [field]: value });
    assert.equal(answer.status, 400, `${field} must be a refusal, got ${answer.status} ${JSON.stringify(answer.payload)}`);
    assert.match(String(answer.payload.error), new RegExp(`\\\`${field}\\\``), `the sentence names ${field}`);
    assert.match(String(answer.payload.error), /refused by name rather than answered ok/);
  }
  assert.deepEqual(row(), before, "the file is untouched");
});

test("a field another action writes names that action", async (t) => {
  const { call } = await panel(t);
  const state = await call({ assistantId: "assistant-1", action: "edit", id: 1, state: "running" });
  assert.equal(state.status, 400);
  assert.match(String(state.payload.error), /`state`/);
  assert.match(String(state.payload.error), /the `state` action/);
  const owner = await call({ assistantId: "assistant-1", action: "edit", id: 1, owner: "assistant-2" });
  assert.equal(owner.status, 400);
  assert.match(String(owner.payload.error), /the `reassign` action/);
});

test("the POST envelope is not a field: an ordinary edit still lands", async (t) => {
  const { call, row } = await panel(t);
  const answer = await call({ assistantId: "assistant-1", action: "edit", id: 1, title: "renamed by the door", by: "reader" });
  assert.equal(answer.status, 200, JSON.stringify(answer.payload));
  assert.equal(answer.payload.task.title, "renamed by the door");
  assert.equal(row().title, "renamed by the door", "and the file agrees");
});

test("every field the door DOES carry is accepted, so the list is the contract and not a guess", () => {
  assert.deepEqual(editRefusal({ ...Object.fromEntries(EDIT_FIELDS.map((field) => [field, null])) }), null);
  const refusal = editRefusal({ threads: [] });
  assert.equal(refusal.code, "queue-field");
  assert.match(refusal.remedy, /linkTaskRun/, "the remedy names where a thread IS written");
  assert.throws(() => editTask([{ id: 1, title: "x", files: [] }], 1, { threads: ["t"] }), (err) => err.code === "queue-field" && /threads/.test(err.message));
});
