// A rule ONE assistant wrote is readable from that assistant's own path, rides that assistant's next preamble, and
// never appears in Assistant #1's.
//
// The defect this file is the contract against (queue row 1585): a rule list is per assistant, and a new assistant's
// list is SEEDED with a copy of Assistant #1's reader rules. The briefing window gave the reader's rules every seat
// first, so on the live board sixteen inherited reader rules held all twelve seats of assistant-3's preamble. A RULE
// line from that assistant was written to its record - the journal said so - and then read back into NO preamble: the
// correction looked exactly like a dropped line, and there was no surface that could tell the two apart.
//
// The fixture is the live shape: assistant-3 carries sixteen reader rules it inherited and twenty it wrote itself.
// The claim, one test each way: the rule it adds now is in its own list, on its record on disk and in its NEXT
// preamble; and it is in neither Assistant #1's list nor Assistant #1's preamble.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { PRIMARY_ASSISTANT, threadFor } from "../lib/assistants.js";

const iso = (ms = 0) => new Date(1_700_000_000_000 + ms).toISOString();
const THIRD = "assistant-3";
// The rule the assistant writes for itself in these tests. Its words are its own: a near-restatement of one already
// on the list would be refined into that rule instead of added (lib/assistant/rules.js `refinedRule`), which is a
// different behaviour and would leave this file measuring the wrong thing.
const NEW_RULE = "quote the sample count beside every measured number a report states";

// Sixteen reader rules, worded the way Assistant #1's inherited answers read.
const READER_TEXTS = Array.from({ length: 16 }, (_, i) => `reader answer ${i + 1}: land by pull request, never by a push to main`);
// Twenty sentences assistant-3 wrote for itself, all textually distinct from each other and from NEW_RULE.
const OWN_TEXTS = [
  "name the merge commit in the landing report",
  "quote the failing assertion before touching the code",
  "read the queue before the board on every wake",
  "stop a worker that has been silent for an hour",
  "report a refused spawn with the panel's reason",
  "keep a reply under three sentences",
  "check the live run before starting a second one",
  "say which worktree a change belongs to",
  "never widen a test to make it pass",
  "leave the scratchpad shorter than you found it",
  "name the branch when a tree is mentioned",
  "copy evidence into the reply, not a summary",
  "watch the digest for a row that stopped moving",
  "ask the reader before restarting a live worker",
  "close a watch when its thread finishes",
  "mention the version a fix shipped in",
  "read the charter marker before rewriting it",
  "park a task that waits on a person",
  "spell out the command you would run",
  "count the rows before claiming the board is clean",
];

const rule = (id, text, by, at) => ({ id, text, at: iso(at), by });

/** Assistant-3's record: sixteen inherited reader rules, then twenty it wrote, in the order they were written. */
function thirdRules() {
  return [
    ...READER_TEXTS.map((text, i) => rule(`r${i + 1}`, text, "reader", i)),
    ...OWN_TEXTS.map((text, i) => rule(`a${i + 1}`, text, "assistant", READER_TEXTS.length + i)),
  ];
}

async function panel(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-rule-per-assistant-"));
  const assistantFile = path.join(dir, "assistant.json");
  const assistantsFile = path.join(dir, "assistants.json");
  // Assistant #1's own store: twelve reader answers, none of them the sentence assistant-3 will add.
  await writeFile(
    assistantFile,
    JSON.stringify({
      version: 2,
      settings: {},
      notes: "",
      rules: Array.from({ length: 12 }, (_, i) => rule(`p${i + 1}`, `panel answer ${i + 1}: report what you verified`, "reader", i)),
      watches: [],
      alerts: [],
      journal: [],
    }),
  );
  // Both records are already stamped as seeded, so the boot pass copies nothing and each list is exactly what is
  // written here: a rule on the wrong list is a rule the test can see.
  await writeFile(
    assistantsFile,
    JSON.stringify({
      version: 1,
      assistants: [
        {
          id: PRIMARY_ASSISTANT,
          name: "Assistant #1",
          roleId: "assistant-agent-manager",
          threadId: ASSISTANT_THREAD,
          rules: [],
          rulesSeededAt: iso(0),
          createdAt: iso(0),
        },
        {
          id: THIRD,
          name: "Assistant #3",
          roleId: "assistant-agent-manager",
          threadId: threadFor(THIRD),
          rules: thirdRules(),
          rulesSeededAt: iso(1),
          createdAt: iso(1),
        },
      ],
    }),
  );
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      assistantFile,
      charterFile: path.join(dir, "assistant-charter.md"),
      defaultCwd: dir,
    },
    jobs: { list: () => [], get: () => null, firstOfThread: () => null, create: async (body) => body },
    getProjects: () => [],
    getRows: () => [],
    onLog: () => {},
  });
  // THE TIMERS BEFORE THE DIRECTORY: a pending 400 ms persist recreates assistant.json mid-removal and Windows
  // answers ENOTEMPTY.
  t.after(async () => {
    for (const timer of [assistant.persistTimer, assistant.wakeTimer, assistant.timer, assistant.settleTimer]) clearTimeout(timer);
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  return { assistant, assistantsFile };
}

const textsOf = (rules) => (Array.isArray(rules) ? rules : []).map((r) => String(r.text || ""));

test("a rule added to assistant-3 is readable from its own path and rides its next preamble", async (t) => {
  const { assistant, assistantsFile } = await panel(t);
  assert.equal(assistant.rulesFor(THIRD).length, 36, "the fixture is exactly the sixteen inherited answers plus its own twenty");

  assistant.addRuleFor(THIRD, NEW_RULE, "assistant");

  // 1. Its own read path answers it.
  assert.ok(textsOf(assistant.rulesFor(THIRD)).includes(NEW_RULE), "assistant-3's own rules hold the rule it just wrote");

  // 2. A reboot reads it off disk: the write is on the record, not only in memory.
  const onDisk = JSON.parse(await readFile(assistantsFile, "utf8"));
  const record = onDisk.assistants.find((r) => r.id === THIRD);
  assert.ok(textsOf(record.rules).includes(NEW_RULE), "and the record in assistants.json holds it after the write");

  // 3. Its NEXT preamble carries it, which is the whole point: a rule stored but never shown is a correction lost.
  const turn = assistant.turnBriefing(THIRD);
  assert.ok(turn.includes(NEW_RULE), "assistant-3's next turn briefing shows the rule it just wrote");
  assert.ok(!assistant.systemBriefing(THIRD).includes(NEW_RULE), "dynamic rules do not ride in systemBriefing()");
  // The block is still the twelve-seat window, not a list that grew to fit.
  const lines = turn.split("\n");
  const start = lines.findIndex((line) => line.startsWith("Standing rules"));
  const end = lines.findIndex((line, i) => i > start && (line.startsWith("Per-project landing rules") || line.startsWith("Notes")));
  assert.equal(lines.slice(start + 1, end).filter((line) => /^\d+\. /.test(line)).length, 12, "the preamble still shows twelve rules");
});

test("a rule added to assistant-3 does not reach assistant-1's list or preamble", async (t) => {
  const { assistant } = await panel(t);

  assistant.addRuleFor(THIRD, NEW_RULE, "assistant");

  assert.ok(!textsOf(assistant.rulesFor(PRIMARY_ASSISTANT)).includes(NEW_RULE), "Assistant #1's list does not hold it");
  assert.ok(!assistant.turnBriefing(PRIMARY_ASSISTANT).includes(NEW_RULE), "and Assistant #1's turn briefing does not show it");
});
