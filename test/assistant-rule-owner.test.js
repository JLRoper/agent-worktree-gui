// A RULE line belongs to the assistant whose TURN wrote it.
//
// The defect this file is the contract against: `applyActions` works out the turn's assistant once (`who`) and the
// NOTE path uses it, but the RULE path called `addRule(text, "assistant")` with no id. `Assistant#addRule` forwards
// to `addRuleToAssistant`, which wrote `assistant.rules` - the panel instance's own list, which is Assistant #1's.
// So a RULE line in a turn run for assistant-2 landed in #1's list: it was briefed into #1's turns, absent from
// #2's own, and #2's record on assistants.json never heard of it.
//
// The claim, one test: a RULE applied on a job stamped `assistantId: "assistant-2"` is in assistant-2's rules, is
// NOT in #1's, and is on disk on #2's record. #2's list carries a rule #1's does not, so a rule written into the
// wrong list is visible rather than hidden by identical seeded copies.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { newAudit } from "../lib/assistant/audit.js";
import { parseActions } from "../lib/assistant/actions.js";
import { PRIMARY_ASSISTANT, threadFor } from "../lib/assistants.js";

const iso = (ms = 0) => new Date(1_700_000_000_000 + ms).toISOString();
const WORKER = "wtgui-worker-2";

async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-rule-owner-"));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(
    assistantFile,
    JSON.stringify({
      version: 2,
      settings: {},
      notes: "",
      rules: [{ id: "r1", text: "the panel's own standing rule", by: "reader", at: iso(0) }],
      watches: [],
      alerts: [],
      journal: [],
    }),
  );
  // Both records are already stamped as seeded, so the boot pass copies nothing: each list is exactly what is
  // written here and a rule on the wrong one is a rule the test can see.
  await writeFile(
    path.join(dir, "assistants.json"),
    JSON.stringify({
      version: 1,
      assistants: [
        { id: PRIMARY_ASSISTANT, name: "Assistant #1", roleId: "assistant-agent-manager", threadId: ASSISTANT_THREAD, rules: [], rulesSeededAt: iso(0), createdAt: iso(0) },
        {
          id: "assistant-2",
          name: "Assistant #2",
          roleId: "assistant-agent-manager",
          threadId: threadFor("assistant-2"),
          rules: [{ id: "r2", text: "assistant-2's own standing rule", by: "reader", at: iso(1) }],
          rulesSeededAt: iso(1),
          createdAt: iso(1),
        },
      ],
    }),
  );
  const rows = [{ id: "job-1", thread: WORKER, assistantId: "assistant-2", title: "the review" }];
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      assistantFile,
      charterFile: path.join(dir, "assistant-charter.md"),
      defaultCwd: dir,
    },
    jobs: {
      list: () => rows,
      get: (id) => rows.find((j) => j.id === id) || null,
      firstOfThread: (thread) => rows.find((j) => j.thread === thread) || null,
      create: async () => ({}),
    },
    getProjects: () => [],
    onLog: () => {},
  });
  // THE TIMERS BEFORE THE DIRECTORY: a pending 400 ms persist recreates assistant.json mid-removal and Windows answers
  // ENOTEMPTY (measured 2026-12-08 in one gate run).
  t.after(async () => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { assistant, dir, assistantFile, rows };
}

test("a RULE line on an assistant-2 job lands in assistant-2's list, not assistant-1's", async (t) => {
  const { assistant, dir, assistantFile, rows } = await panel(t);
  assert.equal(assistant.assistantIdForJob(rows[0]), "assistant-2", "the job resolves to #2 before the line is applied");

  const text = "a review branch is cut from the turnover branch, never from main";
  const line = `RULE: ${text}`;
  const audit = newAudit({ id: "turn-1", thread: WORKER }, [{ index: 0, kind: "rule", line, parsed: true }]);
  // The job the harvest hands `applyActions`, stamp and all: its `assistantId` is what names the turn's assistant
  // when the thread is a worker's and no tree owner answers.
  await assistant.applyActions(rows[0], parseActions(line), audit);

  const two = assistant.rulesFor("assistant-2");
  const landed = two.find((r) => r.text === text);
  assert.ok(landed, "the rule is in assistant-2's list");
  assert.equal(landed.by, "assistant", "and it is stamped as the assistant's own");
  assert.ok(two.some((r) => r.id === "r2"), "the rule #2 already held is untouched");
  assert.ok(!assistant.rules.some((r) => r.text === text), "assistant-1's own list did not take it");
  assert.deepEqual(assistant.rules.map((r) => r.id), ["r1"], "and #1's list is exactly what it was");

  assert.equal(audit.lines[0].outcome, "applied", "the line is settled applied on the turn's ledger");
  assert.ok(
    assistant.journal.some((j) => j.kind === "rule" && String(j.text || "").includes(text)),
    "the journal still records the rule",
  );

  // Where #2's list lives: its record on assistants.json, and not in assistant.json.
  const stored = JSON.parse(await readFile(path.join(dir, "assistants.json"), "utf8"));
  const rec = stored.assistants.find((a) => a.id === "assistant-2");
  assert.ok(rec.rules.some((r) => r.text === text), "assistant-2's record on disk carries the rule");
  const primary = JSON.parse(await readFile(assistantFile, "utf8"));
  assert.ok(!primary.rules.some((r) => r.text === text), "assistant.json did not take it");
});
