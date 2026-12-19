// The panel's own instruction about how a reply is written, pinned where it is assembled (queue row 1250).
//
// The panel talks to the gateway as a bare API server, so a stock gateway build hands every run its own plain-text
// block: no markdown, no bullets, no headers. This board does the opposite - it renders markdown, and the reader's
// standing rule is a bulleted TL;DR - so the panel's standing briefing must say so plainly and say that it wins.
//
// WHAT THIS FILE PINS, and why each assertion earns its place:
//
//   1. the assembled SYSTEM text carries the statement - every line of BOARD_RENDER_LINES, in the assembled string a
//      turn actually sends, so a template edit that drops the section fails here rather than silently handing the next
//      turn back to the platform's block;
//   2. the run's POST really carries it - `instructions` on the body `jobs.create` receives, which is the field the
//      gateway applies as the run's system prompt;
//   3. the TURN half does NOT repeat it - the fix is structural (standing text, stated once per turn), so a later
//      change that papered it over with a per-turn repetition is a failure, not a pass;
//   4. the three claims are present as words: markdown is rendered, the TL;DR is bulleted and required, and the
//      platform's plain-text block is overridden.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { makeTempDir, teardownTempDir } from "./helpers/temp-dir.mjs";
import { Assistant } from "../lib/assistant.js";
import { BOARD_RENDER_LINES } from "../lib/assistant/briefing.js";
import { writeQueueFile } from "../lib/assistant/queue.js";
import { PRIMARY_ASSISTANT } from "../lib/assistants.js";

const QUESTION = "Sweep your queue. Say what you make of the board in one line.";

async function panel(t) {
  const dir = await makeTempDir("wtgui-markdown-briefing-");
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(
    assistantFile,
    JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }),
  );
  const created = [];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, charterFile: path.join(dir, "assistant-charter.md") },
    jobs: {
      list: () => [],
      firstOfThread: () => null,
      create: async (body) => {
        created.push(body);
        return { id: `job-${created.length}`, ...body };
      },
    },
    getProjects: () => [],
    getRows: () => [],
    onLog: () => {},
  });
  // One queued row, so the turn half builds a queue digest and there is something for the turn's question to carry.
  writeQueueFile(assistant.queuePathOf(assistant.assistantRecord()), [{ id: 1, title: "shape a reply", state: "queued" }], 2);
  t.after(() => {
    clearTimeout(assistant.persistTimer);
    assistant.persistTimer = null;
  });
  teardownTempDir(t, dir);
  return { assistant, created };
}

test("the standing briefing states the board renders markdown and overrides the platform's plain-text block", async (t) => {
  const { assistant } = await panel(t);
  const system = assistant.systemBriefing(PRIMARY_ASSISTANT);

  // 1. Every line the panel owns is in the assembled system text, byte for byte.
  for (const line of BOARD_RENDER_LINES) {
    assert.ok(system.includes(line), `the standing briefing carries: ${line}`);
  }

  // 4. The claims, as words a reader can check: the renderer, the required shape, and the override.
  assert.match(system, /RENDERS MARKDOWN/, "it says the board renders markdown");
  assert.match(system, /bulleted TL;DR is the required shape/, "it names the bulleted TL;DR as the required shape");
  assert.match(system, /stock plain-text block .*OVERRIDDEN here/, "it says the platform's plain-text block is overridden here");
  assert.match(system, /no markdown, no bullets, no headers/, "and it names the block it overrides rather than alluding to it");
});

test("the run's instructions carry the statement, and the turn's question does not repeat it", async (t) => {
  const { assistant, created } = await panel(t);
  await assistant.say(QUESTION, { origin: { kind: "assistant-wake", rule: "quiet", reason: "sweep" } });
  const [job] = created;
  assert.ok(job, "the turn created one run");

  // 2. The field the gateway applies as the run's system prompt: the assembled instructions, end to end.
  assert.equal(typeof job.system, "string", "the run carries a standing block");
  for (const line of BOARD_RENDER_LINES) {
    assert.ok(job.system.includes(line), `the run's instructions carry: ${line}`);
  }

  // 3. The turn half is the queue, the board and the charter: a per-turn repetition of the statement is the shape
  // this row refused, so its absence is what makes the fix structural rather than papered over.
  const turn = assistant.turnBriefing(PRIMARY_ASSISTANT, { queue: true, board: "the board tail" });
  for (const line of BOARD_RENDER_LINES) {
    assert.ok(!turn.includes(line), "the turn half does not repeat the statement");
  }
  assert.ok(!job.preamble.includes("RENDERS MARKDOWN"), "and the question appended to the run does not either");
});

test("the statement is one standing block, not a sentence repeated per wake", async (t) => {
  const { assistant, created } = await panel(t);
  const first = assistant.systemBriefing(PRIMARY_ASSISTANT);
  await assistant.say(QUESTION, { origin: { kind: "assistant-wake", rule: "quiet", reason: "sweep" } });
  await assistant.say(QUESTION, { origin: { kind: "assistant-wake", rule: "quiet", reason: "sweep" } });
  assert.equal(created.length, 2, "two turns ran");
  assert.equal(created[0].system, created[1].system, "and both sent the same standing block, byte for byte");
  assert.equal(created[0].system, first, "which is the one systemBriefing assembles");

  // The section appears ONCE in that block: a second copy would be the per-turn repetition under another name.
  const at = first.indexOf(BOARD_RENDER_LINES[0]);
  assert.ok(at >= 0, "the first line is present");
  assert.equal(first.indexOf(BOARD_RENDER_LINES[0], at + 1), -1, "and it appears once");
});
