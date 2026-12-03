// A LINK'S TASK OWNER IS READ FROM THE QUEUE, NOT STORED ON THE LINK (row 886).
//
// WHY THIS FILE EXISTS. `lib/links.js` keeps only the qualified key (`{ assistant, id }`). The name, the role label,
// the title and the state are answered here, at read time, and the two answers that matter are:
//
//   * `taskHolders` collects EVERY assistant whose queue holds that number - a task id is per assistant, so two
//     holders is a real answer and the route's derivation refuses to choose between them;
//   * `taskOwnerOf` names the owner from the roster and reports `found: false` when the assistant is on the board but
//     its queue no longer holds the row - the state in which the row keeps the id and drops the ownership claim.
//
// The manager is built exactly as test/assistant-alerts-owners.test.js builds it: a temp assistant.json, a roster in
// assistants.json, and real queue files under the state directory.
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Assistant, ASSISTANT_THREAD } from "../lib/assistant.js";
import { threadFor } from "../lib/assistants.js";

const ROSTER = [
  { id: "assistant-1", name: "Assistant #1", threadId: ASSISTANT_THREAD, rules: [] },
  { id: "assistant-2", name: "Assistant #2", threadId: threadFor("assistant-2"), rules: [] },
  { id: "assistant-3", name: "Assistant #3", threadId: threadFor("assistant-3"), rules: [] },
];

async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-link-owner-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  await writeFile(path.join(dir, "assistants.json"), JSON.stringify({ version: 1, assistants: ROSTER }));
  await mkdir(path.join(dir, "assistants", "assistant-2"), { recursive: true });
  await mkdir(path.join(dir, "assistants", "assistant-3"), { recursive: true });
  const queue = (own, tasks) => writeFile(path.join(dir, "assistants", own, "queue.json"), JSON.stringify({ version: 2, nextId: 900, tasks }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], get: () => null, firstOfThread: () => null },
    getProjects: () => [],
    onLog: () => {},
  });
  return { assistant, queue };
}

const ROW_708 = { id: 708, title: "Links tab: kind and owner", state: "done", detail: "", files: [] };

test("holders answers EVERY queue that holds the number, and no other", async (t) => {
  const { assistant, queue } = await panel(t);
  await queue("assistant-2", [ROW_708, { id: 12, title: "another row", state: "queued" }]);
  await queue("assistant-3", [{ id: 708, title: "a different 708", state: "queued" }]);

  assert.deepEqual(assistant.taskHolders(708), ["assistant-2", "assistant-3"], "both queues hold a 708 - exactly the ambiguity the key exists for");
  assert.deepEqual(assistant.taskHolders(12), ["assistant-2"]);
  assert.deepEqual(assistant.taskHolders(999), [], "nobody holds it");
  assert.deepEqual(assistant.taskHolders("nonsense"), []);
  assert.deepEqual(assistant.taskHolders(0), []);
});

test("the owner is named from the roster, and the row's own title and state come with it", async (t) => {
  const { assistant, queue } = await panel(t);
  await queue("assistant-2", [ROW_708]);

  const owner = assistant.taskOwnerOf("assistant-2", 708);
  assert.equal(owner.assistantId, "assistant-2");
  assert.equal(owner.name, "Assistant #2");
  assert.equal(owner.found, true);
  assert.equal(owner.title, "Links tab: kind and owner");
  assert.equal(owner.state, "done");

  assert.equal(assistant.taskOwnerOf("assistant-9", 708), null, "an assistant that is not on the board has no owner");
  assert.equal(assistant.taskOwnerOf("assistant-2", 12).found, false, "the assistant exists, the row does not");
});

test("a task that leaves its queue reports found false, and the assistant is still named", async (t) => {
  const { assistant, queue } = await panel(t);
  await queue("assistant-2", [ROW_708]);
  assert.equal(assistant.taskOwnerOf("assistant-2", 708).found, true);

  // The row is deleted (or the queue replaced). The file's size changes, so the store's stamp cache re-parses it.
  await queue("assistant-2", [{ id: 12, title: "another row", state: "queued" }]);
  const gone = assistant.taskOwnerOf("assistant-2", 708);
  assert.equal(gone.found, false, "the read is not a copy: the queue is asked again");
  assert.equal(gone.name, "Assistant #2", "the assistant is still on the board, so the badge can still open it");
  assert.equal(gone.title, "");
});

test("an unreadable queue is not evidence: holders skips it and the owner reads as gone rather than throwing", async (t) => {
  const { assistant, queue } = await panel(t);
  await queue("assistant-2", [{ id: 708, title: "a row", state: "queued" }]);
  await writeFile(path.join(path.dirname(assistant.assistantsFile), "assistants", "assistant-3", "queue.json"), "{ not json");
  assert.deepEqual(assistant.taskHolders(708), ["assistant-2"], "the broken queue does not answer, and does not take the read down");
  const owner = assistant.taskOwnerOf("assistant-3", 708);
  assert.equal(owner.found, false);
  assert.equal(owner.name, "Assistant #3");
});
