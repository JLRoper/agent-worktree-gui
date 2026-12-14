// Row 1090: a new model gets the charter in full.
//
// The charter is the long tier of an assistant's memory: ~20 KB of reasoning that a turn reads in full, with a
// one-line marker carrying the sha of the bytes last sent on every other turn. The send record was keyed per assistant
// on {sha, turn}, which answers "which bytes did this session read" and cannot answer "WHICH MODEL read them". A model
// switch keeps the same session, so its first turn could be handed a marker describing text only the previous model had
// ever been given - the one turn where a model that just changed needs the whole file.
//
// This file is the contract for the fix: the model rides in the send record beside the sha and the turn, and the charter
// goes out in full on the first turn whose model differs from the model recorded at the last FULL send. The four cases:
//
//   1. a model change sends the charter in full, and the line says the model changed, naming both models;
//   2. an unchanged model keeps today's schedule exactly: first turn full, sha change full, every CHARTER_RESEND_EVERY
//      turns full, the marker otherwise;
//   3. a sha change still sends in full, under the ordinary full line - it must not read like a model switch;
//   4. the first turn of a session is still a full send, and never claims a model changed (nothing was sent before it).
//
// An empty or unset model is the literal "(gateway default)", so a switch to or from the default is a change too.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant, CHARTER_RESEND_EVERY } from "../lib/assistant.js";
import { PRIMARY_ASSISTANT } from "../lib/assistants.js";

// The literal the brief names, written here rather than imported: a test that reads the constant it is checking would
// agree with any spelling the code chose, and this string is the contract.
const GATEWAY_DEFAULT = "(gateway default)";

// Today's ordinary full-send head, spelled with an escape for its one long dash so this file carries no long dash of its
// own. The bytes it names are the product's: an unchanged model must render exactly this.
const FULL_HEAD = "Charter \u2014 the long tier, read in full this turn (";

const sha12 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 12);

// A charter with a body line a test can grep for: every case is about WHICH revision's text reached the turn, so each
// revision is named rather than counted. Long enough to look like a real file, small enough to keep the suite fast.
function charterText(tag) {
  const body = Array.from({ length: 40 }, (_, i) => `- charter line ${i} (${tag})`).join("\n");
  return `# The long tier\n\nBODY-${tag}\n\n${body}\n`;
}

// `enabled: false` on purpose: a settings save restarts the sentry, and a live interval calling tick() would build a
// turn of its own and move the charter's counter under the assertions. The schedule under test does not read `enabled`.
async function panel(t, { model = "", threadModel = null } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-charter-model-"));
  const assistantFile = path.join(dir, "assistant.json");
  const charterFile = path.join(dir, "assistant-charter.md");
  await writeFile(
    assistantFile,
    JSON.stringify({
      version: 2,
      settings: { enabled: false, model },
      notes: "",
      rules: [],
      watches: [],
      alerts: [],
      journal: [],
    }),
  );
  await writeFile(charterFile, charterText("v1"));
  const thread = threadModel ? { value: threadModel } : null;
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, charterFile },
    jobs: {
      list: () => [],
      firstOfThread: () => null,
      // The thread's own model preference: what `jobs.create` falls back to when this assistant's setting is empty.
      modelFor: () => (thread ? thread.value : null),
      create: async (body) => ({ id: "job-1", ...body }),
    },
    onLog: () => {},
  });
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { assistant, dir, assistantFile, charterFile, thread };
}

const record = (assistant, id = PRIMARY_ASSISTANT) => assistant.charterSends.get(id);

test("a model change sends the charter in full on the very next turn, and the line says so", async (t) => {
  const { assistant } = await panel(t, { model: "model-a" });
  const first = assistant.preamble();
  assert.ok(first.includes("BODY-v1"), "turn 1: the whole charter");
  assert.ok(!assistant.preamble().includes("BODY-v1"), "turn 2 on the SAME model: the marker");

  assistant.setSettings({ model: "model-b" });
  const third = assistant.preamble();
  assert.ok(third.includes("BODY-v1"), "the first turn on the new model gets the whole charter");
  assert.match(third, /the model changed from model-a to model-b, so the long tier is sent in full this turn/, "and the line says why, naming both models");
  assert.equal(record(assistant).model, "model-b", "and the record moves to the model that just read the text");
  assert.ok(!third.includes("unchanged and withheld"), "it is a full send, not a marker");
  assert.ok(!assistant.preamble().includes("BODY-v1"), "the next turn on the same new model is a marker again");

  // Switching to the DEFAULT has to count too: an empty model is not "no model", it is the gateway's own default, and a
  // model that ran on model-b must not be handed a marker for text it was never given.
  assistant.setSettings({ model: "" });
  const fourth = assistant.preamble();
  assert.ok(fourth.includes("BODY-v1"), "the first turn back on the gateway's default is full too");
  assert.match(fourth, /the model changed from model-b to \(gateway default\)/, "and it names the default as a model");
  assert.equal(record(assistant).model, GATEWAY_DEFAULT, "the record stores the literal default, never an empty string");

  // And from the default back to a named model: the switch is a change in both directions.
  assistant.setSettings({ model: "model-c" });
  const fifth = assistant.preamble();
  assert.ok(fifth.includes("BODY-v1"), "from the default to a named model is a change as well");
  assert.match(fifth, /the model changed from \(gateway default\) to model-c/);
});

test("an unchanged model keeps today's schedule exactly", async (t) => {
  const { assistant } = await panel(t, { model: "model-a" });
  const first = assistant.preamble();
  assert.ok(first.includes(FULL_HEAD), "turn 1 carries today's full line");
  assert.ok(!/the model changed/.test(first), "and never claims a switch: nothing was sent before it");

  const markers = [];
  for (let turn = 2; turn < CHARTER_RESEND_EVERY; turn += 1) {
    const text = assistant.preamble();
    assert.ok(!text.includes("BODY-v1"), `turn ${turn} withholds the charter`);
    assert.match(text, /unchanged and withheld this turn/, `turn ${turn} carries the marker`);
    assert.ok(!/the model changed/.test(text), `turn ${turn} must not mention a model change`);
    markers.push(text.slice(text.indexOf("the long tier is unchanged")));
  }
  // One revision, one model: every withheld turn of this revision says the same bytes, as it did before this change.
  assert.equal(new Set(markers).size, 1, "every marker of one revision on one model is the same line");

  const twentieth = assistant.preamble();
  assert.ok(twentieth.includes("BODY-v1"), `turn ${CHARTER_RESEND_EVERY} re-sends the whole file`);
  assert.match(twentieth, /read in full this turn/, "as an ordinary full send");
  assert.ok(!/the model changed/.test(twentieth), "an ordinary 20-turn re-send must not read like a model switch");
  assert.ok(!assistant.preamble().includes("BODY-v1"), "and the next turn is back to the marker");
});

test("a sha change still sends in full, under the ordinary full line", async (t) => {
  const { assistant, charterFile } = await panel(t, { model: "model-a" });
  assert.ok(assistant.preamble().includes("BODY-v1"), "turn 1: in full");
  assert.ok(!assistant.preamble().includes("BODY-v1"), "turn 2: withheld, so the edit below is the only thing that can bring it back");

  await writeFile(charterFile, charterText("v2"));
  const third = assistant.preamble();
  assert.ok(third.includes("BODY-v2"), "the edit is sent on the very next turn");
  assert.ok(third.includes(FULL_HEAD), "with today's full line");
  assert.ok(!/the model changed/.test(third), "the model did not move, so the line must not say it did");
  assert.ok(third.includes(`sha256:${sha12(charterText("v2"))}`), "and the label names the new bytes");
});

test("the first turn of a session is still a full send, and never claims a switch", async (t) => {
  const { assistant } = await panel(t, { model: "" });
  const first = assistant.preamble();
  assert.ok(first.includes("BODY-v1"), "the first turn reads the file in full");
  assert.ok(first.includes(FULL_HEAD), "labelled as the full read it is");
  assert.ok(!/the model changed/.test(first), "nothing was sent before this turn, so no model changed");
  assert.equal(record(assistant).turn, 1, "the record counts the first turn");
});

// The brief names two places the panel knows the model: the assistant's setting and `jobs.modelFor(thread)`. A turn
// whose setting is empty runs on the thread's model (jobs.create: opts.model || modelFor(thread)), so the record has to
// name THAT one, or the first real switch on that thread is invisible.
test("the thread's own model is what the record names when the setting names none", async (t) => {
  const { assistant, thread } = await panel(t, { threadModel: "thread-model-a" });
  assert.ok(assistant.preamble().includes("BODY-v1"), "turn 1: in full");
  assert.equal(record(assistant).model, "thread-model-a", "the recorded model is the thread's, not the literal default");
  assert.ok(!assistant.preamble().includes("BODY-v1"), "turn 2: the marker");

  thread.value = "thread-model-b";
  const third = assistant.preamble();
  assert.ok(third.includes("BODY-v1"), "the first turn on the thread's new model gets the whole charter");
  assert.match(third, /the model changed from thread-model-a to thread-model-b/);
  assert.equal(record(assistant).model, "thread-model-b");
});
