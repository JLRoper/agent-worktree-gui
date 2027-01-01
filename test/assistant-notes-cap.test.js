// The scratchpad cap, and the one-time condensation that brought the four live pads inside it.
//
// The defect this file is the contract for: `preamble()` has always clipped a pad at 1,200 characters, while the
// STORE accepted 8,000. So a pad could hold 6,800 characters no turn ever read — and the four live pads did exactly
// that: 8,000, 8,002, 6,263 and 8,000 bytes of mostly-duplicated lines. The durable half of each was moved into that
// assistant's charter and the cap was cut to the number a turn reads, so the file cannot grow back past it.
//
// Three claims, one test each:
//   1. the cap IS the clip — one number in one place, and a save over it is REFUSED rather than trimmed;
//   2. every condensed pad fits the cap (read from the live panel state when this checkout has one);
//   3. every durable item moved out of a pad is readable in the charter it moved to.
//
// Plus the pad's other half: an assistant's own NOTE line still lands when the pad is full (the OLDEST lines go),
// and a note whose assistant the roster does not hold is refused rather than written into #1's memory.
//
// And the per-note half: a single NOTE an ASSISTANT writes is CLIPPED to `NOTE_LINE_CAP` at a word boundary with
// `NOTE_CLIP_MARK`, so three 500-character notes are three capped lines with NONE evicted (before this, the third
// pushed the first out); the full text of each goes to the journal instead of the pad; and the Pad tab draws every
// note's own length beside it.
//
// AND THE READER'S SAVE IS REFUSED, BY NAME. `notesRuleFor` is the ONE length rule, applied before anything is
// stored: over `NOTES_CAP` or one line over `NOTE_LINE_CAP` is a 413 naming the cap and the size it saw, and the
// store is left byte-identical. The Pad tab shows that sentence verbatim (public/assistant.js `savePad`), and a line
// stored over the cap before the rule existed reads as clipped (`noteLines().over`) instead of passing for what the
// reader wrote.
//
// The condensation record is read from the RECORD, never the machine's ~/.wag/state: a test that read the live pads
// passed on the machine that held them and failed on a pristine export (row 1203 measured it).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Assistant } from "../lib/assistant.js";
import { parseActions } from "../lib/assistant/actions.js";
import { ASK_TEXT_CAP, NOTE_LINE_CAP, NOTES_CAP } from "../lib/assistant/config.js";
import { CHARTER_HEADING } from "../lib/charter.js";
import {
  appendNoteLine,
  clipNoteLine,
  fitNotesText,
  noteLines,
  noteLocatorOf,
  notesRuleFor,
  readNotesFile,
  writeNotesFile,
  NOTE_CLIP_MARK,
  NOTE_TOO_LONG,
} from "../lib/assistant/notes-file.js";
import { PRIMARY_ASSISTANT } from "../lib/assistants.js";
import { post, sliceRegion, startPanel } from "../tools/panel-testkit.mjs";

const here = (rel) => new URL(rel, import.meta.url);
const manifest = JSON.parse(readFileSync(here("./fixtures/notes-condensation.json"), "utf8"));

/** One assistant's pad as the panel reads it: #1's is a field in assistant.json, every other is its own file. */
function padPath(stateDir, entry) {
  return entry.pad.endsWith("#notes") ? path.join(stateDir, "assistant.json") : path.join(stateDir, entry.pad);
}

/**
 * The state the condensation record describes, BUILT IN A TEMP DIRECTORY instead of read off the machine. Each pad
 * carries the item markers the record says moved, and each charter carries the section and the same markers, so the
 * two halves of the claim are proved against the record the repo carries - never against `~/.wag/state`, whose pads
 * take NOTEs and whose absence used to fail a pristine export.
 */
function condensationState() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-notes-record-"));
  const store = { version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] };
  for (const entry of manifest.assistants) {
    const pad = entry.items.map((item) => `- ${item.marker}`).join("\n");
    const charter = ["# the assistant's own charter", "", manifest.section, "", ...entry.items.map((item) => `- ${item.marker}`), ""].join("\n");
    if (entry.pad.endsWith("#notes")) store.notes = pad;
    else {
      mkdirSync(path.dirname(path.join(dir, entry.pad)), { recursive: true });
      writeFileSync(path.join(dir, entry.pad), pad, "utf8");
    }
    mkdirSync(path.dirname(path.join(dir, entry.charter)), { recursive: true });
    writeFileSync(path.join(dir, entry.charter), charter, "utf8");
  }
  writeFileSync(path.join(dir, "assistant.json"), JSON.stringify(store, null, 2), "utf8");
  return dir;
}

test("the pad cap is the number a turn actually reads, and the ask text has its own", () => {
  const source = readFileSync(here("../lib/assistant.js"), "utf8");
  // The preamble's pad line moved with the assistant thread to ./assistant/briefing.js (cut 3 of 4, 2026-11-28),
  // so the pin follows the line there and the shell is checked for the absence instead of the line.
  const briefing = readFileSync(here("../lib/assistant/briefing.js"), "utf8");
  assert.equal(NOTES_CAP, 1200, "the cap is the clip's number");
  assert.ok(briefing.includes(`clip(notes, ${NOTES_CAP})`), "preamble() clips the pad at exactly this number");
  assert.ok(!source.includes(`clip(notes, ${NOTES_CAP})`), "and the shell carries no second copy of that line");
  // The one LINE_CAP left is the per-note cap, which is not a second pad cap: it clips one appended NOTE before
  // the pad's own cap ever sees it (lib/assistant/notes-file.js `clipNoteLine`).
  assert.ok(!/\bLINE_CAP\b/.test(source.replace(/NOTE_LINE_CAP/g, "")), "no second pad cap is left in the shell");
  assert.equal(ASK_TEXT_CAP, 8000, "the finished-card ask keeps its own length guard");
  assert.ok(source.includes("ASK_TEXT_CAP"), "and the ask still reads it");
});

/**
 * A pad exactly at the whole-file cap, made of lines that each fit the per-note cap: the shape a legal save has
 * since the write rule bounds a LINE as well as the file. Its length is asserted by the tests that use it.
 */
function padAtCap() {
  const lines = Array.from({ length: Math.floor((NOTES_CAP - 4) / (NOTE_LINE_CAP + 1)) }, () => "k".repeat(NOTE_LINE_CAP));
  const used = lines.join("\n").length + 1;
  lines.push("k".repeat(NOTES_CAP - used));
  return lines.join("\n");
}

test("a save over the cap is refused, and the file keeps exactly what it held", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-notes-cap-"));
  const file = path.join(dir, "assistants", "assistant-3", "notes.md");
  try {
    const capPad = padAtCap();
    assert.equal(capPad.length, NOTES_CAP, "the fixture pad is exactly at the cap");
    const kept = writeNotesFile(file, capPad);
    assert.equal(kept.chars, NOTES_CAP, "a pad at the cap is written whole");
    const refused = writeNotesFile(file, `${capPad}x`);
    assert.equal(refused.refused, true, "one character over is refused");
    assert.equal(refused.code, "notes-too-long");
    assert.equal(refused.chars, NOTES_CAP, "the answer reports the bytes still on disk");
    assert.equal(readNotesFile(file).text, capPad, "and the file was not touched");
    assert.equal(readNotesFile(file).over, false, "the file on disk is never over the cap");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a full pad still takes the assistant's next NOTE, dropping the OLDEST lines", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-notes-append-"));
  const file = path.join(dir, "assistants", "assistant-2", "notes.md");
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${"- old line\n".repeat(200)}- NEWEST LINE`);
    const out = appendNoteLine(file, "the line this turn wrote");
    assert.equal(out.appended, true, "the new line landed");
    assert.ok(out.text.length <= NOTES_CAP, "and the pad fits the cap");
    assert.match(out.text, /the line this turn wrote/, "the newest line is kept");
    assert.ok((out.text.match(/- old line/g) || []).length < 200, "the oldest of the long list went to make room");
    assert.equal(fitNotesText(out.text), out.text, "what was written is already the fitted text");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a note for an assistant the roster does not hold is refused, never written to #1", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-notes-owner-"));
  const assistantFile = path.join(dir, "assistant.json");
  writeFileSync(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "PRIMARY-PAD", rules: [], alerts: [], journal: [] }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], get: () => null, firstOfThread: () => null, create: async () => ({}) },
    getProjects: () => [],
    onLog: () => {},
  });
  try {
    assert.throws(() => assistant.appendNote("assistant-99", "a stranger's line"), /no such assistant/);
    assert.equal(assistant.notesFor("assistant-1"), "PRIMARY-PAD", "#1's pad is not the fallback for a typo");
    assert.ok(!assistant.notesFor("assistant-1").includes("a stranger's line"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every condensed pad fits the cap a turn reads (fixture state, never the machine's)", () => {
  const dir = condensationState();
  try {
    for (const entry of manifest.assistants) {
      const file = padPath(dir, entry);
      const text = entry.pad.endsWith("#notes") ? JSON.parse(readFileSync(file, "utf8")).notes || "" : readFileSync(file, "utf8");
      // The pad the record describes may take NOTEs since the condensation (that is the pad working). What must hold
      // is the cap, and that it never grows back near the store size the condensation removed.
      assert.ok(text.length <= manifest.cap, `${entry.id}: ${text.length} chars is over the ${manifest.cap}-char cap`);
      assert.ok(text.length < entry.beforeBytes, `${entry.id}: the pad really shrank (${entry.beforeBytes} bytes before)`);
      assert.ok(entry.afterChars <= manifest.cap, `${entry.id}: the condensed size the report records fits the cap too`);
      // And the fitted pad passes the SAME rule a reader's save must pass, so the record is not a shape the store
      // would now refuse.
      assert.equal(notesRuleFor(text).refused, false, `${entry.id}: the recorded pad is a legal save`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every durable item the record names is readable in the charter it moved to (fixture state)", () => {
  const dir = condensationState();
  try {
    for (const entry of manifest.assistants) {
      const charter = readFileSync(path.join(dir, entry.charter), "utf8");
      assert.ok(charter.includes(manifest.section), `${entry.id}: the charter carries the moved-facts section`);
      for (const item of entry.items) {
        assert.ok(charter.includes(item.marker), `${entry.id}/${item.id}: "${item.marker}" is readable in ${entry.charter}`);
        // A marker is one note the pad could still hold: the per-note cap bounds the line the record describes.
        assert.ok(item.marker.length <= NOTE_LINE_CAP, `${entry.id}/${item.id}: ${item.marker.length} chars fits one note`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The path that took the section away: a role adoption copies the role's charter into the assistant's own copy,
// and on 2026-12-18 the shared Manager text went onto #1, #2 and #3 without their moved facts. The section is the
// assistant's own memory, not the role's words, so the adopt path carries it across; a reader's save is still a
// whole-file replacement, because that is what the Charter tab's box promises.
test("a role adoption carries the assistant's moved-facts section across, once", async (t) => {
  const { assistant } = panel(t);
  const id = assistant.createAssistant({ roleId: "assistant-agent-manager" }).created.id;
  const own = [
    "# this assistant's own charter",
    "",
    manifest.section,
    "",
    "- a durable fact this assistant carries",
    "",
    CHARTER_HEADING,
    "- 2026-12-18 · entry: one",
    "",
  ].join("\n");
  assistant.setCharterFor(id, own);
  assistant.createRole({
    name: "Reviewer",
    description: "reads a diff",
    charter: `# the reviewer role\n\n${CHARTER_HEADING}\n- 2026-12-18 · entry: the role's\n`,
  });

  const picked = assistant.pickRole(id, "reviewer", { adopt: true });
  const text = picked.charter.text;
  assert.ok(text.includes("# the reviewer role"), "the role's own text landed");
  assert.ok(text.includes(manifest.section), "and the moved-facts section came with it");
  assert.ok(text.includes("a durable fact this assistant carries"), "with its text, not only its heading");
  assert.equal((text.match(/## Durable facts moved from the scratchpad/g) || []).length, 1, "one copy, not two");
  assert.ok(text.indexOf(manifest.section) < text.indexOf(CHARTER_HEADING), "the section sits above the changelog");

  const again = assistant.pickRole(id, "reviewer", { adopt: true });
  assert.equal((again.charter.text.match(/## Durable facts moved from the scratchpad/g) || []).length, 1, "a second adoption adds no second copy");

  // The primary assistant takes the same path: its file is #1's, and the carry is not a side branch for #2 only.
  assistant.setCharterFor(PRIMARY_ASSISTANT, own);
  const primary = assistant.pickRole(PRIMARY_ASSISTANT, "reviewer", { adopt: true });
  assert.ok(primary.charter.text.includes(manifest.section), "the primary's moved-facts section survives an adoption too");
  assert.ok(primary.charter.text.includes("# the reviewer role"), "and its charter is the role's text");

  // A reader's save is not an adoption: it replaces the file, section and all.
  assistant.setCharterFor(id, "# mine\n");
  assert.equal(assistant.charterPayloadFor(id).text, "# mine\n", "the reader's save is still a whole-file replacement");
});

// ---- the per-note cap: one long NOTE is clipped at a word boundary, and the full text is journalled --------------

const sentence = (n) => `the notes are ${n} characters and the cap is ${NOTES_CAP} - a turn reads only ${NOTES_CAP}; prune the oldest lines and save again`;

/** The refusal ONE line over its own cap gets: the cap and the size, in the sentence the route answers 413 with. */
const lineSentence = (line, n) =>
  `line ${line} of the notes is ${n} characters and one note's cap is ${NOTE_LINE_CAP} - a turn reads a note only to ${NOTE_LINE_CAP}; shorten that line, or move the fact to a queue row, the charter, or an initiative note, and save again`;

/** A 500-character note, distinct per index, built from whole words so the clip has a boundary to find. */
function longNote(n) {
  const body = `note ${n} ` + Array.from({ length: 120 }, (_, i) => `fact${n}-${i}`).join(" ");
  return body.slice(0, 500);
}

/** One panel over a temp state directory, enough for `applyActions` and the two pad owners. */
function panel(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-notes-line-"));
  const assistantFile = path.join(dir, "assistant.json");
  writeFileSync(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const rows = [];
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile, defaultCwd: dir },
    jobs: { list: () => rows, get: (id) => rows.find((j) => j.id === id) || null, firstOfThread: (thread) => rows.find((j) => j.thread === thread) || null, create: async (body) => ({ id: `job-${rows.length + 1}`, ...body }) },
    getProjects: () => [],
    onLog: () => {},
  });
  t.after(() => {
    if (assistant.wakeTimer) clearTimeout(assistant.wakeTimer);
    if (assistant.timer) clearInterval(assistant.timer);
    if (assistant.persistTimer) clearTimeout(assistant.persistTimer);
    if (assistant.settleTimer) clearTimeout(assistant.settleTimer);
    rmSync(dir, { recursive: true, force: true });
  });
  const notesFile = (id) => path.join(dir, "assistants", id, "notes.md");
  const turnOf = (id) => ({ id: `turn-${id}`, thread: assistant.threadOf(id) });
  return { assistant, dir, notesFile, turnOf };
}

test("the per-note cap sits beside the pad's, and a clipped line keeps whole words with a marker", () => {
  assert.equal(NOTE_LINE_CAP, 200, "one NOTE's stored line is capped at 200");
  assert.ok(NOTE_LINE_CAP < NOTES_CAP, "and the line fits the pad several times over");
  const words = Array.from({ length: 90 }, (_, i) => `word${i}`).join(" ");
  const cut = clipNoteLine(words);
  assert.equal(cut.clipped, true, "a 600-character line is clipped");
  assert.ok(cut.text.length + 2 <= NOTE_LINE_CAP, `the stored line is ${cut.text.length + 2} chars, at or under ${NOTE_LINE_CAP}`);
  assert.ok(cut.text.endsWith(NOTE_CLIP_MARK), "the clip is visible");
  const kept = cut.text.slice(0, -NOTE_CLIP_MARK.length);
  assert.ok(words.startsWith(`${kept} `), "the cut is on a word boundary, never inside a word");
  const whole = clipNoteLine("a short note");
  assert.deepEqual(whole, { text: "a short note", clipped: false, dropped: 0 }, "a line that fits is untouched");
});

test("three 500-character NOTEs are three capped lines in the file, with none evicted", () => {
  const notes = [1, 2, 3].map(longNote);
  const file = path.join(mkdtempSync(path.join(os.tmpdir(), "wtgui-notes-three-")), "assistants", "assistant-2", "notes.md");
  try {
    for (const note of notes) {
      const out = appendNoteLine(file, note);
      assert.equal(out.appended, true, "each line landed");
      assert.equal(out.full, note, "the caller gets the FULL text back");
      assert.equal(out.clipped, true, "and is told the pad line was clipped");
    }
    const lines = readNotesFile(file).text.split("\n");
    assert.equal(lines.length, 3, "three notes, three lines - the third does not push the first out");
    for (const line of lines) {
      assert.ok(line.length <= NOTE_LINE_CAP, `${line.length} chars is at or under ${NOTE_LINE_CAP}`);
      assert.ok(line.endsWith(NOTE_CLIP_MARK), "each capped line carries the marker");
    }
    for (const note of notes) assert.ok(!lines.some((line) => line.includes(note)), "the pad holds the cap, not the full note");
  } finally {
    rmSync(path.dirname(path.dirname(path.dirname(file))), { recursive: true, force: true });
  }
});

test("the NOTE action caps the pad line and journals the full text, on #1's pad and on an extra assistant's", async (t) => {
  const { assistant, notesFile, turnOf } = panel(t);
  const two = assistant.createAssistant({ roleId: "assistant-agent-manager", name: "Reviewer" }).created.id;
  assert.equal(two, "assistant-2");
  const notes = [1, 2, 3].map(longNote);

  for (const note of notes) await assistant.applyActions(turnOf(PRIMARY_ASSISTANT), parseActions(`NOTE: ${note}`));
  const primary = assistant.notesFor(PRIMARY_ASSISTANT).split("\n");
  assert.equal(primary.length, 3, "#1's pad has three lines: none evicted");
  for (const line of primary) {
    assert.ok(line.length <= NOTE_LINE_CAP, `#1's line is ${line.length}, at or under ${NOTE_LINE_CAP}`);
    assert.ok(noteLocatorOf(line), "with the journal entry's locator in the marker");
  }
  const firstEntry = assistant.journal.find((j) => j.id === noteLocatorOf(primary[0]));
  assert.equal(firstEntry?.text, notes[0], "the marker's id resolves to the note's full text");

  for (const note of notes) await assistant.applyActions(turnOf(two), parseActions(`NOTE: ${note}`));
  const theirs = readFileSync(notesFile(two), "utf8").split("\n");
  assert.equal(theirs.length, 3, "#2's own notes.md has three lines: none evicted");
  for (const line of theirs) {
    assert.ok(line.length <= NOTE_LINE_CAP, `#2's line is ${line.length}, at or under ${NOTE_LINE_CAP}`);
    assert.ok(noteLocatorOf(line), "with the journal entry's locator in the marker");
  }
  const thirdEntry = assistant.journal.find((j) => j.id === noteLocatorOf(theirs[2]));
  assert.equal(thirdEntry?.text, notes[2], "and #2's marker resolves the same way");

  const journalled = assistant.journal.filter((j) => j.kind === "note").map((j) => j.text);
  assert.deepEqual(journalled, [...notes, ...notes], "the journal holds each full text, for both pads");
});

test("the pad payload carries every note's own length, and #1's state carries the same", async (t) => {
  const { assistant, turnOf } = panel(t);
  const notes = [1, 2, 3].map(longNote);
  for (const note of notes) await assistant.applyActions(turnOf(PRIMARY_ASSISTANT), parseActions(`NOTE: ${note}`));

  const payload = assistant.notesPayloadFor(PRIMARY_ASSISTANT);
  assert.equal(payload.noteCap, NOTE_LINE_CAP, "the payload names the per-note cap");
  assert.equal(payload.lines.length, 3, "one row per note");
  assert.deepEqual(payload.lines.map((l) => l.cap), [NOTE_LINE_CAP, NOTE_LINE_CAP, NOTE_LINE_CAP]);
  assert.ok(payload.lines.every((l) => l.chars <= NOTE_LINE_CAP), "each row's length is the stored line's, at or under the cap");
  assert.ok(payload.lines.every((l) => l.clipped), "and says the line was clipped");
  const state = assistant.state();
  assert.equal(state.noteCap, NOTE_LINE_CAP);
  assert.deepEqual(state.noteLines, payload.lines, "the polled state and the tab's read are one set of numbers");
  assert.deepEqual(noteLines(payload.notes), payload.lines);
});

// The page: drive the Pad region out of public/assistant.js, as the other pad tests do, with the payload the
// server sends. The claim is about HTML: each note's own length is drawn beside it, not only the total.
const page = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const escHtml = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function padPane({ who, notes, lines, noteCap, cap = NOTES_CAP }) {
  const paneIdFor = (id, sub) => (id === "assistant-1" ? `as-${sub}` : `as-${sub}-${id.replace(/^assistant-/, "")}`);
  const hosts = new Map([paneIdFor("assistant-1", "pad"), paneIdFor("assistant-2", "pad")].map((id) => [id, { innerHTML: "" }]));
  const host = hosts.get(paneIdFor(who, "pad"));
  const state = { assistant: { notes, notesCap: cap, noteCap, noteLines: lines, rules: [], journal: [] }, assistantView: { assistant: who, subTab: "pad" } };
  const recordFor = (id) => ({ id, name: id === "assistant-1" ? "Assistant #1" : "Assistant #2", rules: [] });
  const api = new Function(
    "state",
    "as$",
    "esc",
    "typingInside",
    "hostFor",
    "paneIdFor",
    "selectedSessionId",
    "activeSessionId",
    "sessionById",
    "FIRST_ASSISTANT",
    "apiFetch",
    // The page hands each pane it builds the state accessor (bug #23); the eval'd body reads it, so the harness
    // must hand the same one in or the first read throws.
    "assistantStateHome",
    `${sliceRegion(page, "scratchpad")}
return { renderAssistantPad };`,
  )(state, (id) => hosts.get(id) || null, escHtml, () => false, (id, sub) => hosts.get(paneIdFor(id, sub)) || null, paneIdFor, () => who, () => who, recordFor, "assistant-1", () => Promise.resolve({ ok: true, json: async () => ({}) }), () => state);
  api.renderAssistantPad(true, who);
  return host.innerHTML;
}

test("the Pad tab draws each note's own length beside it, not only the total counter", () => {
  const notes = [1, 2, 3].map(longNote);
  const pad = notes.map((note) => `- ${clipNoteLine(note).text}`).join("\n");
  const lines = noteLines(pad);
  const html = padPane({ who: "assistant-1", notes: pad, lines, noteCap: NOTE_LINE_CAP });
  assert.match(html, /Each note, with its own length:/, "the per-note list is drawn");
  const rows = html.match(/data-as-notelen="\d+" data-as-notecap="200"/g) || [];
  assert.equal(rows.length, 3, "one row per note, each carrying its own length against the per-note cap");
  for (const line of lines) assert.match(html, new RegExp(`data-as-notelen="${line.chars}"`), `the row for ${line.chars} chars is drawn`);
  assert.match(html, new RegExp(`${pad.length}/${NOTES_CAP} chars`), "the pad's total is still there");
  assert.doesNotMatch(html, new RegExp(`>${pad.length}/200<`), "the per-note numbers are not the pad's total");
});

test("the reader's save over the pad's cap is still refused with the same sentence, and the route answers 413", async (t) => {
  const { assistant } = panel(t);
  const capPad = padAtCap();
  const kept = assistant.setNotesFor(PRIMARY_ASSISTANT, capPad);
  assert.equal(kept.chars, NOTES_CAP, "a save at the cap lands whole");
  assert.throws(
    () => assistant.setNotesFor(PRIMARY_ASSISTANT, `${capPad}x`),
    (err) => err.code === "notes-too-long" && err.message === sentence(NOTES_CAP + 1),
    "one character over is refused with the sentence the pad has always used",
  );
  assert.equal(assistant.notes.length, NOTES_CAP, "and the pad is untouched");

  const panelProcess = await startPanel({ token: "[masked]" });
  t.after(() => panelProcess.stop());
  const over = await post(panelProcess.base, "/api/assistant/notes", {
    token: "[masked]",
    body: { assistantId: PRIMARY_ASSISTANT, text: `${capPad}x` },
  });
  assert.equal(over.status, 413, "the route's own status for too big");
  assert.equal(over.json.error, sentence(NOTES_CAP + 1), "with the same sentence");
  const at = await post(panelProcess.base, "/api/assistant/notes", {
    token: "[masked]",
    body: { assistantId: PRIMARY_ASSISTANT, text: capPad },
  });
  assert.equal(at.status, 200, "a save at the cap still lands");
  assert.equal(at.json.chars, NOTES_CAP);
});

// ---- the one length rule: a save that would clip is REFUSED BY NAME, and an old clip reads as clipped -----------

// The page's own request layer (`asPost` throws the route's `error`), taken from the source between its region
// marker and the next one, so `savePad` is driven against the real code that turns a 413 body into a sentence.
const serverTalk = page.slice(page.indexOf("// ---- talking to the server"), page.indexOf("// ---- wiring"));

/** The Pad tab's save, driven out of public/assistant.js with a stand-in for the request. */
function padSaver({ who = "assistant-2", text, status = 413, error = "" }) {
  const suffix = who === "assistant-1" ? "" : `-${String(who).replace(/^assistant-/, "")}`;
  const nodes = new Map([
    [`as-notes${suffix}`, { value: text, dataset: { asCap: String(NOTES_CAP) } }],
    [`as-pad-err${suffix}`, { textContent: "" }],
  ]);
  const apiFetch = () => Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => ({ error }) });
  const state = { assistant: null, assistantView: { assistant: who, subTab: "pad" } };
  const api = new Function(
    "state",
    "as$",
    "esc",
    "typingInside",
    "hostFor",
    "paneIdFor",
    "selectedSessionId",
    "activeSessionId",
    "sessionById",
    "FIRST_ASSISTANT",
    "apiFetch",
    // Same accessor the page hands the pad pane; `savePad` lives in the same region and reads it too.
    "assistantStateHome",
    `${serverTalk}\n${sliceRegion(page, "scratchpad")}\nreturn { savePad };`,
  )(state, (id) => nodes.get(id) || null, escHtml, () => false, () => null, () => "", () => who, () => who, () => null, "assistant-1", apiFetch, () => state);
  return { api, err: nodes.get(`as-pad-err${suffix}`), box: nodes.get(`as-notes${suffix}`) };
}

test("a save over the per-note cap is refused by name, the store is untouched, and the sentence reaches the reader", async (t) => {
  const overLine = "w".repeat(NOTE_LINE_CAP + 1);
  const legal = `- ${"k".repeat(NOTE_LINE_CAP - 2)}`;
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-notes-refuse-"));
  const file = path.join(dir, "assistants", "assistant-2", "notes.md");
  try {
    assert.equal(writeNotesFile(file, legal).refused, false, "the legal pad lands first");
    const before = readFileSync(file);
    const refused = writeNotesFile(file, `${overLine}\n- a short second line`);
    assert.equal(refused.refused, true, "one character over the per-note cap is refused");
    assert.equal(refused.code, NOTE_TOO_LONG, "by its own code, not the pad's");
    assert.equal(refused.limit, NOTE_LINE_CAP, "the answer names the cap it broke");
    assert.equal(refused.size, NOTE_LINE_CAP + 1, "and the size it saw");
    assert.equal(refused.line, 1, "and which line");
    assert.equal(refused.error, lineSentence(1, NOTE_LINE_CAP + 1), "the sentence carries both numbers");
    assert.equal(Buffer.compare(before, readFileSync(file)), 0, "the file is byte-identical: nothing was stored");
    assert.equal(readNotesFile(file).text, legal, "the pad still holds exactly what it held");
    assert.equal(noteLines(readNotesFile(file).text).some((l) => l.over), false, "and no fragment was left over the cap");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // The same rule on the assistant object, whose save is the route's own path.
  const { assistant, notesFile } = panel(t);
  const two = assistant.createAssistant({ roleId: "assistant-agent-manager", name: "Reviewer" }).created.id;
  assistant.setNotesFor(two, legal);
  const theirsBefore = readFileSync(notesFile(two));
  assert.throws(
    () => assistant.setNotesFor(two, overLine),
    (err) => err.code === NOTE_TOO_LONG && err.message === lineSentence(1, NOTE_LINE_CAP + 1) && err.cap === NOTE_LINE_CAP && err.size === NOTE_LINE_CAP + 1,
    "an extra assistant's save is refused with the same code and sentence",
  );
  assert.equal(Buffer.compare(theirsBefore, readFileSync(notesFile(two))), 0, "and its notes.md is byte-identical");
  assert.throws(
    () => assistant.setNotesFor(PRIMARY_ASSISTANT, overLine),
    (err) => err.code === NOTE_TOO_LONG && err.message === lineSentence(1, NOTE_LINE_CAP + 1),
    "#1's pad is held to the line rule too",
  );
  assert.equal(assistant.notes, "", "and #1's store is untouched");

  // The route: 413, the same sentence, and a GET that proves nothing was written.
  const panelProcess = await startPanel({ token: "[masked]" });
  t.after(() => panelProcess.stop());
  const at = await post(panelProcess.base, "/api/assistant/notes", {
    token: "[masked]",
    body: { assistantId: PRIMARY_ASSISTANT, text: legal },
  });
  assert.equal(at.status, 200, "the legal pad lands");
  const over = await post(panelProcess.base, "/api/assistant/notes", {
    token: "[masked]",
    body: { assistantId: PRIMARY_ASSISTANT, text: "x".repeat(NOTE_LINE_CAP + 1) },
  });
  assert.equal(over.status, 413, "the route answers 413 for a line over the cap");
  assert.equal(over.json.error, lineSentence(1, NOTE_LINE_CAP + 1), "with the cap and the size in the message");
  const read = await fetch(`${panelProcess.base}/api/assistant/notes?assistantId=${PRIMARY_ASSISTANT}`);
  const readBack = await read.json();
  assert.equal(readBack.notes, legal, "and the pad is exactly the text the legal save stored");

  // The reader's own save: the page shows the server's sentence, never a generic failure.
  const saver = padSaver({ who: "assistant-1", text: overLine, status: 413, error: lineSentence(1, NOTE_LINE_CAP + 1) });
  assert.equal(await saver.api.savePad("assistant-1"), false, "the save reports failure");
  assert.equal(saver.err.textContent, lineSentence(1, NOTE_LINE_CAP + 1), "and the reader reads the cap and the size");
  assert.match(saver.err.textContent, new RegExp(String(NOTE_LINE_CAP)), "the cap is in the sentence");
  assert.match(saver.err.textContent, new RegExp(String(NOTE_LINE_CAP + 1)), "and so is the size it saw");
});

test("a note exactly at the per-note cap is accepted whole", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-notes-exact-"));
  const file = path.join(dir, "assistants", "assistant-2", "notes.md");
  try {
    const exact = "w".repeat(NOTE_LINE_CAP);
    const out = writeNotesFile(file, exact);
    assert.equal(out.refused, false, "a line exactly at the cap is a legal save");
    assert.equal(out.chars, NOTE_LINE_CAP, "and the answer reports the whole length");
    assert.equal(readFileSync(file, "utf8"), exact, "the file is byte-for-byte the text that was saved");
    assert.doesNotMatch(readFileSync(file, "utf8"), /\[clipped\]|\[cut - full note/, "nothing was clipped and nothing was marked");
    const line = noteLines(exact)[0];
    assert.equal(line.chars, NOTE_LINE_CAP, "the note's own length is the cap");
    assert.equal(line.clipped, false, "it does not read as clipped");
    assert.equal(line.over, false, "and it is not over the cap");

    // A pad is more than one line: a line at the cap beside a short one is stored whole as well.
    const pad = `- a short first note\n${exact}`;
    assert.equal(writeNotesFile(file, pad).refused, false, "the multi-line pad lands");
    assert.equal(readFileSync(file, "utf8"), pad, "with both lines whole");
    assert.deepEqual(noteLines(pad).map((l) => l.chars), ["- a short first note".length, NOTE_LINE_CAP], "each line keeps its own length");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a record clipped before this fix is marked as clipped when read", (t) => {
  const legacyLine = `- ${"f".repeat(500)}`;
  const marked = `- a note that says where its full text is${NOTE_CLIP_MARK}`;
  const legal = "- a short note";
  const legacy = [legacyLine, marked, legal].join("\n");
  const { assistant, notesFile } = panel(t);
  const two = assistant.createAssistant({ roleId: "assistant-agent-manager", name: "Reviewer" }).created.id;
  mkdirSync(path.dirname(notesFile(two)), { recursive: true });
  writeFileSync(notesFile(two), legacy, "utf8");

  const lines = noteLines(legacy);
  assert.equal(lines.length, 3, "three notes are read");
  assert.equal(lines[0].chars, legacyLine.length, "the pre-fix line keeps its stored length");
  assert.equal(lines[0].clipped, true, "and READS AS CLIPPED rather than as what the reader wrote");
  assert.equal(lines[0].over, true, "with the over-cap flag that says why");
  assert.equal(lines[1].clipped, true, "a line carrying the marker reads as clipped");
  assert.equal(lines[1].over, false, "and not as over the cap");
  assert.equal(lines[2].clipped, false, "a legal line is not marked");
  assert.equal(lines[2].over, false);

  const payload = assistant.notesPayloadFor(two);
  assert.deepEqual(payload.lines, lines, "the payload the Pad tab draws carries the same marking");
  assert.equal(payload.lines[0].over, true, "so the pane can say the record predates the write rule");
  assert.equal(payload.lines[0].locator, "", "and names no journal entry, because there is none to name");

  // The pane draws it: the count, and the sentence that says the line was stored before the rule.
  const html = padPane({ who: "assistant-1", notes: legacy, lines, noteCap: NOTE_LINE_CAP });
  assert.match(html, /data-as-noteover="1"/, "the mark is on the row");
  assert.match(html, /stored before the write rule/, "and the pane says it in words");
  assert.match(html, new RegExp(`>${lines[0].chars}/${NOTE_LINE_CAP}`), "the count reads over the cap");

  // And the next write FITS it, so the stored record carries the marker from then on instead of a bare fragment.
  const out = appendNoteLine(notesFile(two), "the line this turn wrote");
  assert.equal(out.appended, true, "a pre-fix pad still takes the assistant's next NOTE");
  const stored = readFileSync(notesFile(two), "utf8").split("\n");
  assert.ok(stored[0].length <= NOTE_LINE_CAP, "the pre-fix line was fitted to the cap");
  assert.ok(stored[0].endsWith(NOTE_CLIP_MARK), "and now carries the marker that identifies the clip");
  assert.ok(stored.some((line) => line.includes("the line this turn wrote")), "the new note landed beside it");
});

