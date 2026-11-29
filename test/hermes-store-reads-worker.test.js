// THE CARD READS THAT USED TO BLOCK THE HTTP LOOP: thinking and tool-results through the SQLite worker.
//
// What this file pins:
//   * the worker answers a thinking read against a real store, with the same shape the route serves;
//   * the worker answers a tool-results read, unwrapped by the same helper the console preview uses;
//   * a store that cannot be opened is a rejection the route turns into its own answer, not a hang or a crash;
//   * the synchronous wrappers still read the same rows (the tests that use them stay the contract).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { after } from "node:test";

import { closeActivityWorkers, hermesStoreRead } from "../lib/activity.js";
import { thinkingFor } from "../lib/thinking.js";
import { toolResults } from "../lib/tool-results.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "hermes-store-reads-"));
const dbPath = path.join(dir, "state.db");
{
  const db = new DatabaseSync(dbPath);
  db.exec(
    "create table messages (id integer primary key, session_id text, timestamp real, role text, tool_name text, " +
      "reasoning_content text, reasoning text, content text, tool_call_id text)",
  );
  db.prepare("insert into messages (session_id, timestamp, role, reasoning_content) values (?, ?, ?, ?)").run(
    "s1",
    1_760_000_000,
    "assistant",
    "a block of reasoning text long enough to pass the length guard",
  );
  db.prepare("insert into messages (session_id, timestamp, role, tool_name, content, tool_call_id) values (?, ?, ?, ?, ?, ?)").run(
    "s1",
    1_760_000_001,
    "tool",
    "read_file",
    JSON.stringify({ output: "the tool output" }),
    "call-1",
  );
  db.close();
}

after(async () => {
  await closeActivityWorkers();
  rmSync(dir, { recursive: true, force: true });
});

test("the worker answers a thinking read", async () => {
  const read = await hermesStoreRead("thinking", dbPath, { sessionId: "s1", from: null, to: null });
  assert.equal(read.error, null);
  assert.equal(read.blocks.length, 1);
  assert.match(read.blocks[0].text, /reasoning text long enough/);
  assert.equal(read.blocks[0].at, 1_760_000_000_000);
});

test("the worker answers a tool-results read", async () => {
  const rows = await hermesStoreRead("tool-results", dbPath, {
    sessionId: "s1",
    tool: "read_file",
    from: 0,
    to: 0,
    limit: 20,
  });
  assert.equal(rows.length, 1);
  assert.match(rows[0].text, /the tool output/);
  assert.equal(rows[0].truncated, false);
});

test("the synchronous wrappers agree with the worker", async () => {
  const sync = thinkingFor("s1", { dbPath });
  const worker = await hermesStoreRead("thinking", dbPath, { sessionId: "s1", from: null, to: null });
  assert.deepEqual(worker, sync);
  assert.deepEqual(toolResults({ dbPath, sessionId: "s1", tool: "read_file" }), await hermesStoreRead("tool-results", dbPath, { sessionId: "s1", tool: "read_file" }));
});

test("a store that cannot be opened is a rejection for the route to word", async () => {
  await assert.rejects(hermesStoreRead("thinking", path.join(dir, "no-such.db"), { sessionId: "s1" }), /unable to open|no such file|not a database/i);
});
