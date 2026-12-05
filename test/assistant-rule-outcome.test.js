// Every RULE line ends with ONE visible outcome: added (with its id), added with the oldest assistant rule
// bumped and named, updated in place, or refused with a reason and a remedy. Nothing about a RULE line may end
// in silence.
//
// The defect this file is the contract against, measured on the live panel at 19:18:42Z on 2026-12-05: a turn
// wrote `RULE: A dirty worktree is not a refusal: ...` and the reader reported the rule "never landed" - the
// rules list still read 40, the sentence was absent from it, and nothing in the reply said what had happened.
// The rule HAD landed; it landed on the writing assistant's own record (assistants.json), while the list the
// reader was reading (#1's `assistant.rules`) stayed at 40. The journal said "assistant wrote: ...", with no
// id, no list and no receipt in the turn, so a landed rule and a lost one read identically to the person who
// wrote it.
//
// What is asserted here, one case per shape the brief names:
//
//   · under the cap: the rule is added, its id is in the journal AND in the turn's transcript, and it reads
//     back by that id from the store after the write;
//   · at the cap: the OLDEST assistant rule is bumped, its id and text are named in both places, and the
//     reader's rules are untouched;
//   · at the cap with nothing of the assistant's own: the line is refused with a reason and a remedy, loudly,
//     and not one rule moves;
//   · a malformed RULE line: refused by name with a reason and the shape to write instead, never dropped;
//   · a store write that fails: refused loudly with the file and the remedy, and the in-memory list is rolled
//     back so the panel does not hold a rule the file never got.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { newAudit } from "../lib/assistant/audit.js";
import { parseActions } from "../lib/assistant/actions.js";
import { RULE_MAX, PRIMARY_ASSISTANT, threadFor } from "../lib/assistants.js";

const iso = (ms = 0) => new Date(1_700_000_000_000 + ms).toISOString();
const reader = (i, text) => ({ id: `reader-${i}`, text: text || `reader rule ${i}`, by: "reader", at: iso(i) });
const assistantRule = (i, text) => ({ id: `assistant-${i}`, text: text || `assistant rule ${i}`, by: "assistant", at: iso(i) });

// A panel with an isolated state dir, a real Assistant, and a job store whose `push` is what the console reads:
// the transcript a turn's outcome is written into. `breakFile` turns a store path into a DIRECTORY after boot,
// which is a write that fails on every platform without touching permissions.
async function panel(t, { rules = [], records = null, breakFile = null } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-rule-outcome-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules, watches: [], alerts: [], journal: [] }));
  if (records) await writeFile(path.join(dir, "assistants.json"), JSON.stringify({ version: 1, assistants: records }));
  const rows = [];
  const transcript = [];
  const jobs = {
    push: (j, line) => {
      const grown = { ...line, at: Date.now() };
      (j.lines || (j.lines = [])).push(grown);
      transcript.push(grown);
      return grown;
    },
    list: () => rows,
    get: (id) => rows.find((j) => j.id === id) || null,
    firstOfThread: (thread) => rows.find((j) => j.thread === thread) || null,
    create: async (body) => {
      const job = { id: `job-${rows.length + 1}`, ...body };
      rows.push(job);
      return job;
    },
  };
  const assistant = new Assistant({
    config: {
      jobsFile: path.join(dir, "jobs.json"),
      assistantFile,
      charterFile: path.join(dir, "assistant-charter.md"),
      defaultCwd: dir,
    },
    jobs,
    getProjects: () => [],
    onLog: () => {},
  });
  if (breakFile) {
    await rm(breakFile === "assistant.json" ? assistantFile : path.join(dir, "assistants.json"), { force: true });
    await mkdir(breakFile === "assistant.json" ? assistantFile : path.join(dir, "assistants.json"));
  }
  const flush = () => assistant.writeNow();
  const stored = async () => JSON.parse(await readFile(assistantFile, "utf8"));
  const turnOf = (text, id = "turn-1") => ({ id, thread: ASSISTANT_THREAD, lines: [{ kind: "text", text }] });
  const said = () => transcript.map((l) => String(l.text || ""));
  const journal = (kind) => assistant.journal.filter((e) => e.kind === kind).map((e) => String(e.text || ""));
  return { assistant, dir, assistantFile, stored, flush, jobs, rows, transcript, turnOf, said, journal };
}

test("under the cap: the rule is added, its id is in the journal and the turn's transcript, and it reads back by id", async (t) => {
  const { assistant, stored, flush, turnOf, said, journal } = await panel(t, { rules: [reader(0), reader(1)] });

  await assistant.harvest(turnOf("Setting this down so it survives the turn."
    + "\nRULE: A landing branch is cut from main, never from the lane it lands into."));

  assert.equal(assistant.rules.length, 3, "the line added exactly one rule");
  const added = assistant.rules.at(-1);
  assert.match(added.id, /^[0-9a-f]{8}$/, "the rule carries an id the reader can name");
  assert.equal(added.by, "assistant");
  assert.equal(added.text, "A landing branch is cut from main, never from the lane it lands into.");

  const journalLine = journal("rule").at(-1) || "";
  assert.match(journalLine, new RegExp(added.id), "the journal names the rule's id");
  assert.match(journalLine, /added/i, "the journal says what happened");

  const reply = said().at(-1) || "";
  assert.match(reply, new RegExp(added.id), "the panel's reply names the rule's id");
  assert.match(reply, /RULE added/i, "the panel's reply says the rule was added");

  // Read back BY ID from the file, not only from memory: the acceptance is about the store.
  flush();
  const saved = await stored();
  const onDisk = saved.rules.find((r) => r.id === added.id);
  assert.ok(onDisk, "the rule reads back from the store by its id");
  assert.equal(onDisk.text, added.text);
});

test("at the cap: the oldest assistant rule is bumped, and both the journal and the reply name it", async (t) => {
  const rules = [assistantRule(0), reader(1, "reader rule 1"), reader(2)];
  for (let i = 3; i < RULE_MAX; i += 1) rules.push(reader(i));
  const { assistant, stored, flush, turnOf, said, journal } = await panel(t, { rules });
  assert.equal(assistant.rules.length, RULE_MAX);

  await assistant.harvest(turnOf("RULE: A dirty worktree with no live run is a resume, not a refusal."));

  assert.equal(assistant.rules.length, RULE_MAX, "the list is still exactly at the cap");
  const added = assistant.rules.at(-1);
  assert.equal(added.text, "A dirty worktree with no live run is a resume, not a refusal.");
  assert.ok(!assistant.rules.some((r) => r.id === "assistant-0"), "the oldest assistant rule is the one that made room");
  assert.ok(assistant.rules.some((r) => r.id === "reader-1"), "the reader's rules are never the ones bumped");

  const journalLine = journal("rule").at(-1) || "";
  assert.match(journalLine, new RegExp(added.id), "the journal names the rule that landed");
  assert.match(journalLine, /assistant-0/, "the journal names the bumped rule's id");
  assert.match(journalLine, /assistant rule 0/, "the journal names the bumped rule's text");

  const reply = said().at(-1) || "";
  assert.match(reply, new RegExp(added.id), "the reply names the rule that landed");
  assert.match(reply, /assistant-0/, "the reply names the bumped rule's id");
  assert.match(reply, /assistant rule 0/, "the reply names the bumped rule's text");

  flush();
  const saved = await stored();
  assert.ok(saved.rules.some((r) => r.id === added.id), "the landing rule is on disk");
  assert.ok(!saved.rules.some((r) => r.id === "assistant-0"), "and the bumped rule is not");
});

test("at the cap with nothing of the assistant's own: refused with a reason and a remedy, and nothing moves", async (t) => {
  const rules = Array.from({ length: RULE_MAX }, (_, i) => reader(i));
  const { assistant, turnOf, said, journal } = await panel(t, { rules });
  const before = assistant.rules.map((r) => `${r.id}:${r.text}`);

  const line = "RULE: the panel restarts only after the turn ends";
  const audit = newAudit({ id: "turn-1", thread: ASSISTANT_THREAD }, [{ index: 0, kind: "rule", line, parsed: true }]);
  await assistant.applyActions(turnOf(line), parseActions(line), audit);

  assert.deepEqual(assistant.rules.map((r) => `${r.id}:${r.text}`), before, "not one of the reader's rules moved");

  const journalLine = journal("rule-skipped").at(-1) || "";
  assert.match(journalLine, /none the assistant wrote/, "the journal says why there is nothing to bump");
  assert.match(journalLine, /Remedy:/, "and gives the reader a way out");

  const reply = said().at(-1) || "";
  assert.match(reply, /RULE refused/i, "the reply refuses the line out loud");
  assert.match(reply, /Remedy:/, "the reply carries the remedy too");
  assert.equal(audit.lines[0]?.outcome, "refused", "the line is settled refused on the turn's ledger");
});

test("a malformed RULE line is refused by name, with the shape to write, and adds nothing", async (t) => {
  const { assistant, turnOf, said, journal } = await panel(t, { rules: [reader(0)] });

  const parsed = parseActions("RULE:");
  assert.deepEqual(parsed.rule, [], "a RULE with no text parses to nothing");
  assert.equal(parsed.unparsed.filter((u) => u.kind === "rule").length, 1, "the parser records the attempt instead of dropping it");

  await assistant.harvest(turnOf("RULE:"));

  assert.equal(assistant.rules.length, 1, "nothing was added");
  const journalLine = journal("rule-unparsed").at(-1) || "";
  assert.match(journalLine, /names no rule text/, "the journal says what was wrong with the line");
  assert.match(journalLine, /RULE: <the standing answer>/, "the journal gives the shape to write instead");

  const reply = said().at(-1) || "";
  assert.match(reply, /RULE refused/i, "the reply refuses the line out loud");
  assert.match(reply, /RULE: <the standing answer>/, "the reply carries the remedy");
});

test("a store write that fails is loud, names the file, and leaves no phantom rule in memory", async (t) => {
  const { assistant, turnOf, said, journal } = await panel(t, { rules: [reader(0)], breakFile: "assistant.json" });

  await assistant.harvest(turnOf("RULE: a rule the store cannot take must not be believed"));

  assert.equal(assistant.rules.length, 1, "the in-memory list is rolled back to what the file holds");
  assert.ok(!assistant.rules.some((r) => /store cannot take/.test(r.text)), "the rule that could not be written is not in memory either");

  const journalLine = journal("rule-refused").at(-1) || "";
  assert.match(journalLine, /could not be written/i, "the journal names the failure");
  assert.match(journalLine, /assistant\.json/, "the journal names the file");
  assert.match(journalLine, /Remedy:/, "the journal gives the remedy");

  const reply = said().at(-1) || "";
  assert.match(reply, /RULE refused/i, "the reply refuses the line out loud");
  assert.match(reply, /Remedy:/, "the reply carries the remedy");
});

test("an extra assistant's store write that fails is loud and rolled back on its own record", async (t) => {
  const records = [
    { id: PRIMARY_ASSISTANT, name: "Assistant #1", roleId: "assistant-agent-manager", threadId: ASSISTANT_THREAD, rules: [], rulesSeededAt: iso(0), createdAt: iso(0) },
    { id: "assistant-2", name: "Assistant #2", roleId: "assistant-agent-manager", threadId: threadFor("assistant-2"), rules: [reader(5)], rulesSeededAt: iso(1), createdAt: iso(1) },
  ];
  const { assistant, turnOf, said, journal } = await panel(t, { rules: [], records, breakFile: "assistants.json" });
  const rec = () => assistant.assistants.find((a) => a.id === "assistant-2");

  await assistant.harvest({ id: "turn-2", thread: threadFor("assistant-2"), assistantId: "assistant-2", lines: [{ kind: "text", text: "RULE: #2's own store cannot take this either" }] });

  assert.equal(rec().rules.length, 1, "the record's list is rolled back to what the file holds");
  assert.ok(!rec().rules.some((r) => /cannot take this either/.test(r.text)), "the unwritten rule is not on the record");

  const journalLine = journal("rule-refused").at(-1) || "";
  assert.match(journalLine, /could not be written/i, "the journal names the failure");
  assert.match(journalLine, /assistants\.json/, "the journal names the file");

  const reply = said().at(-1) || "";
  assert.match(reply, /RULE refused/i, "the reply refuses the line out loud");
  assert.match(reply, /Remedy:/, "the reply carries the remedy");
});

test("a RULE line that repeats one already on the list says so, with the id of the rule that holds it", async (t) => {
  const existing = assistantRule(0, "say where the work landed before reporting a row done");
  const { assistant, turnOf, said, journal } = await panel(t, { rules: [existing] });

  await assistant.harvest(turnOf("RULE: say where the work landed before reporting a row done"));

  assert.equal(assistant.rules.length, 1, "the sentence is one rule, not two");
  const journalLine = journal("rule-duplicate").at(-1) || "";
  assert.match(journalLine, new RegExp(existing.id), "the journal names the rule that already holds it");
  const reply = said().at(-1) || "";
  assert.match(reply, /already holds/i, "the reply says it is already there");
  assert.match(reply, new RegExp(existing.id), "and names it");
});
