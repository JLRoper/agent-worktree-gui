// The assistant's command lines, drawn as the tool card - every readable one, titled or not.
//
// A reply ends with lines in the panel's own vocabulary (`QUEUE assistant-3 | ...`, `TODO ADD ...`), and the reader
// met them as prose. This proves the reading that turns one of them into a card, on all three surfaces a reader
// meets it: the board's tail, the Messages pane, and the agent card's own transcript. The title is a display nicety
// on top of that card: a malformed bracket is not a title, and it never changes what the line is or what the panel
// does with it.
//
//   1. the emoji map: one emoji per kind, twelve kinds, no kind without one;
//   2. the 80-character rule, named and exported: a title of 80 characters counts, 81 does not - and the line is a
//      card either way, because the rule decides the TITLE and never whether a readable line is drawn;
//   3. the header: the kind's emoji, then the recipient, then the title when one parses;
//   4. a card for ANY readable line: untitled QUEUE, MESSAGE and SPAWN, and a titled one alongside them - and an
//      INITIATIVE NOTE, with the initiative before its pipe on the head; a malformed one stays the prose it was;
//   5. a TO is a card too - its thread on the head, its own colon grammar (the FIRST colon after the thread), an
//      empty payload still a card, and its message NEVER clamped: the whole text is behind the frame's own head;
//   6. the card is the SAME component a tool's result uses (core/console-format.js's frame), with a real button for
//      its head and a body folded to two lines;
//   7. the agent card's transcript reaches that card through the one prose renderer, and holds no builder of its own;
//   8. the four lines the panel asks to see still run: an unclosed bracket, an 81-character bracket, a bracket on a
//      TODO line and a line with no bracket at all, each parsed by the EXECUTING grammar into the same row as before;
//   9. the queue row is byte-for-byte what it was: the title is not stripped from what executes - and the TO line the
//      card draws is the same line the executor sends, read by lib/assistant/actions.js, which is untouched;
//  10. the panes call the one module, the page loads it after the frame it needs, and no surface builds a second card.
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import test from "node:test";

import { parseActions } from "../lib/assistant/actions.js";
import { readStyleSheets } from "./style-sheets.js";
import { consoleSource } from "../tools/panel-testkit.mjs";

// The frame the page loads first (core/console-format.js) and this module draws with. In a browser it is
// `window`; here it is the same object, because the module is a classic script and says so.
globalThis.window = globalThis;
await import("../public/core/console-format.js");
await import("../public/core/assistant-command.js");
const M = globalThis.wtAssistantCommand;
const frame = globalThis.WMApp.core.consoleFormat;

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const turns = read("../public/turns.js");
const assistant = read("../public/assistant.js");
// Cut 1 of render-jobs.js: the turn body is public/board/stream-body.js, loaded first.
const jobs = `${read("../public/board/stream-body.js")}\n${read("../public/render-jobs.js")}`;
const markdown = read("../public/core/console-markdown.js");
const board = consoleSource(); // public/board/console.js and its four cuts, in page order
const html = read("../public/index.html");
const css = readStyleSheets();
// The click router lives in public/board/click-router.js since step 2.1, loaded immediately before app.js: the code
// fold's press is that module's now, so the page's two scripts are read in page order.
const app = [read("../public/board/click-router.js"), read("../public/app.js")].join("\n");

const QUEUE = "QUEUE assistant-3 | [Playwright test] corner resize";
const PLAIN_QUEUE = "QUEUE assistant-3 | corner resize";
const PLAIN_MESSAGE = "MESSAGE assistant-3 | the deploy moved";
const PLAIN_SPAWN = "SPAWN IN #12 agent-worktree-gui | card it";
const UNCLOSED = "QUEUE assistant-3 | [Playwright test corner resize";
const TOO_LONG = `QUEUE assistant-3 | [${"x".repeat(81)}] body`;
const INNER = "QUEUE assistant-3 | see [Playwright] below";

const EM = M.COMMAND_EMOJI;
const head = (what) => `<span class="code-what">${what}</span>`;

test("one emoji per kind, and a kind with no emoji is a bug", () => {
  assert.equal(M.KINDS.length, 12);
  const glyphs = M.KINDS.map((k) => M.COMMAND_EMOJI[k]);
  assert.deepEqual(Object.keys(M.COMMAND_EMOJI).sort(), [...M.KINDS].sort());
  assert.equal(new Set(glyphs).size, glyphs.length, "two kinds share an emoji");
  for (const glyph of glyphs) assert.ok(glyph && glyph.length >= 1, "a kind has no emoji");
  // The twelve the panel names, in the head's order, and TO leads them: it is the one line a worker receives, and the
  // card is a second reading of the line - it changes nothing about the send path. STEER sits beside it: the grammar
  // lists it there, and it is the other line that reaches a thread directly.
  assert.deepEqual(M.KINDS, [
    "TO",
    "STEER",
    "QUEUE",
    "MESSAGE",
    "SPAWN",
    "TODO",
    "RULE",
    "NOTE",
    "INITIATIVE NOTE",
    "WATCH",
    "CHARTER",
    "RESTART",
  ]);
  assert.equal(M.parseCommandLine("TO panel-assistant: hello").kind, "TO");
  // …and a line that is not of the vocabulary is not a card at all.
  assert.equal(M.cardHtml("just a sentence about QUEUEing work", { key: "k" }), "");
  // A sentence that merely begins with the word is not a TO line: its field break is the colon right after the
  // thread, and there is no such colon in `TO be clear, this is fine`.
  assert.equal(M.parseCommandLine("TO be clear, this is fine"), null);
});

test("the header is the emoji, then the recipient, then the title when one parses", () => {
  const parsed = M.parseCommandLine(QUEUE);
  assert.equal(parsed.kind, "QUEUE");
  assert.equal(parsed.recipient, "assistant-3");
  assert.equal(parsed.title, "Playwright test");
  assert.equal(parsed.body, "corner resize");
  assert.equal(M.headerOf(parsed), `${EM.QUEUE} assistant-3 | Playwright test`);
  // A kind that addresses nobody draws the emoji and the title alone.
  const rule = M.parseCommandLine("RULE: [Never PROD] deploy to QA only");
  assert.equal(rule.recipient, "");
  assert.equal(M.headerOf(rule), `${EM.RULE} Never PROD`);
  // Without a title the head is the emoji and the recipient - which is all the line itself names.
  assert.equal(M.headerOf(M.parseCommandLine(PLAIN_MESSAGE)), `${EM.MESSAGE} assistant-3`);
  assert.equal(M.headerOf(M.parseCommandLine(PLAIN_SPAWN)), `${EM.SPAWN} IN #12 agent-worktree-gui`);
  // A kind that addresses nobody and carries no title says its own kind, so a head is never a bare glyph.
  assert.equal(M.headerOf(M.parseCommandLine("RULE: deploy to QA only")), `${EM.RULE} RULE`);
});

test("the 80-character rule: 80 is a title, 81 is not, and the line is a card either way", () => {
  assert.equal(M.COMMAND_TITLE_MAX, 80);
  const at = (n) => M.parseCommandLine(`QUEUE a | [${"x".repeat(n)}] body`);
  assert.equal(at(80).title.length, 80);
  assert.equal(at(81).title, null);
  // The rule decides the TITLE, never whether a readable line is drawn: both are cards, one just has no title.
  const eighty = M.cardHtml(`QUEUE a | [${"x".repeat(80)}] body`, { key: "k" });
  const eightyOne = M.cardHtml(`QUEUE a | [${"x".repeat(81)}] body`, { key: "k" });
  assert.notEqual(eighty, "");
  assert.notEqual(eightyOne, "");
  assert.ok(eighty.includes(head(`${EM.QUEUE} a | ${"x".repeat(80)}`)), "80 characters is a title");
  assert.ok(eightyOne.includes(head(`${EM.QUEUE} a`)), "81 characters is not a title, and the head says so");
  // …and the bracket that is not a title stays in the body, as the payload it is.
  assert.ok(eightyOne.includes(`[${"x".repeat(81)}] body`), "the payload keeps its bracket");
});

test("a bracket that never closes, one that does not lead, and no bracket at all are cards without a title", () => {
  for (const line of [UNCLOSED, INNER, PLAIN_QUEUE]) {
    const parsed = M.parseCommandLine(line);
    assert.ok(parsed, `the line is still a QUEUE line: ${line}`);
    assert.equal(parsed.title, null);
    const card = M.cardHtml(line, { key: "k" });
    assert.notEqual(card, "", `a readable line is a card: ${line}`);
    assert.ok(card.includes(head(`${EM.QUEUE} assistant-3`)), `the head is the kind and the recipient: ${line}`);
    assert.ok(card.includes(parsed.body), "the body is the payload, as written");
  }
  // A TODO line with a bracket is a card with its title; an id op carries no text, so there is no body to show.
  const todo = M.parseCommandLine("TODO ADD [Playwright test] corner resize");
  assert.equal(todo.kind, "TODO");
  assert.equal(todo.title, "Playwright test");
  assert.match(M.cardHtml("TODO ADD [Playwright test] corner resize", { key: "k" }), /✓?|☑/u);
  assert.equal(M.parseCommandLine("TODO DONE 3").title, null);
  assert.equal(M.cardHtml("TODO DONE 3", { key: "k" }), "", "nothing but the command: the prose line is the whole command");
});

test("untitled MESSAGE, QUEUE and SPAWN lines are cards, and a titled one keeps its title", () => {
  const cases = [
    { line: PLAIN_QUEUE, what: `${EM.QUEUE} assistant-3`, body: "corner resize" },
    { line: PLAIN_MESSAGE, what: `${EM.MESSAGE} assistant-3`, body: "the deploy moved" },
    { line: PLAIN_SPAWN, what: `${EM.SPAWN} IN #12 agent-worktree-gui`, body: "card it" },
    { line: QUEUE, what: `${EM.QUEUE} assistant-3 | Playwright test`, body: "corner resize" },
  ];
  for (const c of cases) {
    const card = M.cardHtml(c.line, { key: `k|${c.what}` });
    assert.notEqual(card, "", `no card for: ${c.line}`);
    assert.ok(card.includes(head(c.what)), `the head of ${c.line} is wrong`);
    assert.ok(
      card.includes(`<div class="jl jl-text"><b class="code-prompt-label">Prompt:</b> ${c.body}</div>`),
      `the body of ${c.line} is wrong: it starts with the bold label, then the payload`,
    );
    assert.match(card, /data-code-clamp="2"/, "folded to two lines");
  }
  // A block of the four: every one of them a card, and the prose around them still prose.
  const block = M.cardsHtml(["here is what is queued.", ...cases.map((c) => c.line)].join("\n"), { scope: "msg|1", open: new Set() });
  assert.equal((block.match(/class="code-box is-cmd/g) || []).length, 4, "four cards, one per line");
  assert.ok(block.includes(`<div class="jl jl-text">here is what is queued.</div>`), "the prose line is not a card");
  // The four keys are the lines' own places in the message, so a repaint keeps each card's fold apart.
  for (let i = 1; i <= 4; i += 1) assert.match(block, new RegExp(`data-code-key="cmd\\|msg\\|1\\|${i}"`));
});

// ---- a TO is the line a worker receives, so it is carded and never folded ------------------------------------
// The reader's decision: a TO was left as prose because it addresses a WORKER thread rather than the panel's own
// command. That reason was about OWNERSHIP, not readability - and a TO is the one line in a reply a worker actually
// acts on, the hardest of them to find in a wall of prose. So it gets the same card as QUEUE and SPAWN, with its own
// colon grammar, and the card does not fold its message.

const TO_LINE = "TO wtgui-worker-a: read docs/reports/card.html:12 and land it";
const TO_DRIVE = "TO wtgui-worker-a: keep C: in the text: it is a drive letter, not a field";
const TO_EMPTY = "TO wtgui-worker-a:";

test("a TO line is a card with its thread as the recipient, split on the first colon only", () => {
  const parsed = M.parseCommandLine(TO_LINE);
  assert.ok(parsed, "a TO line is readable");
  assert.equal(parsed.kind, "TO");
  assert.equal(parsed.recipient, "wtgui-worker-a", "the thread is the recipient");
  assert.equal(parsed.body, "read docs/reports/card.html:12 and land it", "the payload is everything after the first colon");
  assert.equal(M.headerOf(parsed), `${EM.TO} wtgui-worker-a`, "the head is the kind's emoji and the thread");
  // A colon inside the payload never re-splits it: the path's own `:12` and a drive letter stay in the text.
  for (const line of [TO_LINE, TO_DRIVE]) {
    const p = M.parseCommandLine(line);
    assert.ok(p, `a TO is readable: ${line}`);
    assert.equal(p.recipient, "wtgui-worker-a", "the first colon is the only field break");
    assert.ok(p.body.includes(":"), "the payload keeps its own colon");
  }
  assert.equal(M.parseCommandLine(TO_DRIVE).body, "keep C: in the text: it is a drive letter, not a field");
  // The thread may be written in quotes; the quotes are display dressing and are not part of the name.
  assert.equal(M.parseCommandLine('TO "wtgui-worker-a": hello').recipient, "wtgui-worker-a");
  // A TO with NO payload is still a TO: the line addresses the worker even when the text starts on the next line.
  const empty = M.parseCommandLine(TO_EMPTY);
  assert.ok(empty, "an empty-payload TO is still readable");
  assert.equal(empty.recipient, "wtgui-worker-a");
  assert.equal(empty.body, "");
  const emptyCard = M.cardHtml(TO_EMPTY, { key: "k-empty" });
  assert.notEqual(emptyCard, "", "an empty-payload TO still cards");
  // The count slot is hidden on a command card (the stylesheet shows it only for a SPAWN's bullets), so the marker
  // for "there is no text yet" is on the head itself, where the reader actually sees it.
  assert.ok(emptyCard.includes(head(`${EM.TO} wtgui-worker-a (no text)`)), "with the thread on its head and the fact that it has no text");
  assert.equal(emptyCard.includes("code-prompt-label"), false, "and no empty prompt row under a label");
  // A sentence that merely starts with the word is not a TO line, and neither is a TO with no thread.
  assert.equal(M.parseCommandLine("TO be clear, this is fine"), null);
  assert.equal(M.parseCommandLine("TO : hello"), null);
});

test("a TO card does not fold its message, and never shows it behind the two-line clamp", () => {
  const card = M.cardHtml(TO_LINE, { key: "cmd|msg|1|3" });
  assert.notEqual(card, "");
  // The whole message is the body, and the card carries NO clamp: no `data-code-clamp`, no `is-clamped`, and the
  // body is the frame's own shut body until the reader presses the head - the same affordance every card has.
  assert.equal(card.includes("is-clamped"), false, "a TO card is never clamped");
  assert.equal(card.includes("data-code-clamp"), false, "a TO card names no preview rows");
  assert.match(card, /<div class="code-body" hidden>/);
  assert.ok(card.includes("read docs/reports/card.html:12 and land it"), "the message is in the body, whole");
  // A caller that asks for a clamp gets none for a TO: this is the one kind whose text must not be cut.
  const asked = M.cardHtml(TO_LINE, { key: "k", clamp: 2 });
  assert.equal(asked.includes("data-code-clamp"), false, "a caller's clamp is not applied to a TO");
  // Opened (the reader's own press, kept in the page's open book), the whole message is on the page.
  const opened = M.cardHtml(TO_LINE, { key: "k-open", open: new Set(["k-open"]) });
  assert.match(opened, /class="code-box is-cmd is-open"/);
  assert.equal(opened.includes("code-body\" hidden"), false, "an opened TO shows its body");
  assert.ok(opened.includes("read docs/reports/card.html:12 and land it"));
  // The contrast, in the same block: the SPAWN beside it is still folded to the reader's preview rows.
  const spawn = M.cardHtml(PLAIN_SPAWN, { key: "k-spawn" });
  assert.match(spawn, /class="code-box is-cmd is-clamped"/);
  assert.match(spawn, /data-code-clamp="2"/);
});

// ---- a STEER line is a card, its head on the thread whose live run it changes --------------------------------
// A STEER addresses the run a thread is ALREADY carrying (lib/assistant/steer.js executes it; a TO starts a new
// turn), and it was the one line of the vocabulary left as bare prose. It gets the same frame, the same emoji, the
// same fold and the same thread-on-the-head a WATCH has - and a STEER that is not a command (the word in prose, a
// line with no text, a line with no space after the verb) stays the prose it was, because a card may never be a
// reading the panel's own grammar does not have.

const STEER_LINE = "STEER wtgui-worker-a: [Steer card] keep the picker, drop the second schema";
const STEER_PLAIN = "STEER wtgui-worker-a: keep the picker and drop the second schema";
const STEER_EMPTY = "STEER wtgui-worker-a:";
const STEER_PROSE = "STEER the run by hand if the panel will not carry the line.";
const STEER_PROSE_MID = "so the STEER verb changes a run that is already going.";
const STEER_ECHO = "panel: STEER wtgui-worker-a: DELIVERED - steer DELIVERED at 2026-12-22T14:24:39.899Z: the reader steered run_ab90e48a88694e06bd6f71f4be86f858";
const STEER_MARK_LINE = "steered by the reader: DELIVERED - the run's own stream shows it placed (run run_ab90e48a88694e06bd6f71f4be86f858)";
const WATCH_LINE = "WATCH wtgui-worker-a: the deploy finishes | 20";

test("a STEER line is a card with the thread on its head, folded like every other kind", () => {
  const parsed = M.parseCommandLine(STEER_LINE);
  assert.ok(parsed, "a STEER line is readable");
  assert.equal(parsed.kind, "STEER");
  assert.equal(parsed.recipient, "wtgui-worker-a", "the thread is the recipient");
  assert.equal(parsed.title, "Steer card");
  assert.equal(parsed.body, "keep the picker, drop the second schema");
  assert.equal(M.headerOf(parsed), `${EM.STEER} wtgui-worker-a | Steer card`, "the head is the glyph, the thread and the title");
  // The executing grammar reads the same fields off the same line, so the card is a second reading and not a new
  // grammar: the line is not rewritten and the payload is not stripped.
  const executed = parseActions(STEER_LINE).steer;
  assert.equal(executed.length, 1, "the panel's own grammar reads one STEER off this line");
  assert.equal(executed[0].thread, parsed.recipient);
  // The title is the CARD's reading only: what the panel sends still carries the bracket, exactly as it was written.
  assert.equal(executed[0].text, "[Steer card] keep the picker, drop the second schema");
  // The card: the frame the tool result gets, folded to the reader's preview rows, the whole line on `data-ltext`.
  const card = M.cardHtml(STEER_LINE, { key: "k-steer" });
  assert.match(card, /class="code-box is-cmd is-clamped"/, "the line is drawn as a card");
  assert.match(card, /data-code-clamp="2"/, "folded at the reader's line count, like every folded card");
  assert.match(card, /<button type="button" class="code-head"[^>]*aria-expanded="false"/, "the head is a real button");
  assert.ok(card.includes(head(`${EM.STEER} wtgui-worker-a | Steer card`)), "the head carries the thread");
  assert.ok(card.includes(`data-ltext="${STEER_LINE}"`), "the whole line travels on the card, untouched");
  // Untitled: still a card, the head still the glyph and the thread - the title is never the reason a line is drawn.
  const plain = M.cardHtml(STEER_PLAIN, { key: "k-steer-plain" });
  assert.match(plain, /class="code-box is-cmd is-clamped"/);
  assert.ok(plain.includes(head(`${EM.STEER} wtgui-worker-a`)), "an untitled STEER has the thread on its head");
  // The first colon after the thread is the only field break: a `file:line` in the correction stays in the text.
  const colon = M.parseCommandLine("STEER wtgui-worker-a: read docs/reports/steer.html:12 and keep it");
  assert.equal(colon.recipient, "wtgui-worker-a");
  assert.equal(colon.body, "read docs/reports/steer.html:12 and keep it");
  // The fold is the same one a WATCH line gets, and the two heads are the same shape: glyph, thread, title.
  const watch = M.parseCommandLine(WATCH_LINE);
  assert.ok(watch, "a WATCH line is readable");
  assert.equal(watch.recipient, "wtgui-worker-a");
  assert.match(M.cardHtml(WATCH_LINE, { key: "k-watch" }), /data-code-clamp="2"/, "a WATCH folds at the same line count");
  assert.ok(M.cardHtml(WATCH_LINE, { key: "k-watch" }).includes(head(`${EM.WATCH} wtgui-worker-a`)));
  // …and the fold is the reader's number, not a pinned two: the one setting moves both cards.
  assert.match(M.cardHtml(STEER_LINE, { key: "k8", clamp: 8 }), /data-code-clamp="8"/);
});

test("a STEER that is not a command stays prose: no text, no space after the verb, or the word in a sentence", () => {
  for (const line of [STEER_EMPTY, STEER_PROSE, STEER_PROSE_MID, "STEER:foo"]) {
    assert.equal(M.parseCommandLine(line), null, `not a STEER command: ${line}`);
    assert.equal(M.cardHtml(line, { key: "k" }), "", `draws no card: ${line}`);
  }
  // The grammar and the card agree line for line: where the panel executes nothing, the console draws nothing.
  assert.equal(parseActions(STEER_EMPTY).steer.length, 0, "`STEER <thread>:` with no text runs nothing");
  assert.equal(parseActions(STEER_PROSE).steer.length, 0);
  assert.equal(parseActions(STEER_PROSE_MID).steer.length, 0);
  // A reply carrying both: one card, and the prose around it is handed back to the caller's own renderer.
  const reply = [STEER_PROSE, STEER_LINE, STEER_PROSE_MID].join("\n");
  const block = M.cardsHtml(reply, { scope: "msg|7", open: new Set() });
  assert.equal((block.match(/class="code-box is-cmd/g) || []).length, 1, "exactly one card");
  assert.ok(block.includes(`<div class="jl jl-text">${STEER_PROSE}</div>`), "the sentence that opens with the word is still prose");
  assert.ok(block.includes(`<div class="jl jl-text">${STEER_PROSE_MID}</div>`), "and so is the one that carries it mid-sentence");
});

test("the panel's own STEER echo is not a card, in either shape the console carries it", () => {
  // Two writers answer a steer on a run's console, and both are the PANEL speaking: lib/assistant/apply.js's reply
  // line (the console shows it as `panel: ...`) and lib/assistant/steer.js's `steered by ...` marker, which the run
  // card's chip is read from. Neither is in the vocabulary, so neither may be drawn as the assistant's command - and
  // the verdict is already on the run's chip and in the queue row's steer note, not in a second card.
  for (const line of [STEER_ECHO, STEER_MARK_LINE]) {
    assert.equal(M.parseCommandLine(line), null, `the echo is not a command: ${line.slice(0, 30)}`);
    assert.equal(M.cardHtml(line, { key: "k" }), "", "so it draws no card");
  }
  // The reply line the assistant wrote is carded; the panel's answer under it is not - in one block, that is one card.
  const block = M.cardsHtml([STEER_LINE, STEER_ECHO].join("\n"), { scope: "msg|8", open: new Set() });
  assert.equal((block.match(/class="code-box is-cmd/g) || []).length, 1, "one card: the line, not the answer");
  assert.ok(block.includes(`<div class="jl jl-text">${STEER_ECHO}</div>`), "the panel's echo is still a prose row");
});
test("a reply with a TO, a QUEUE, a SPAWN and a NOTE cards the four and swallows no prose", () => {
  const reply = [
    "here is what I did, and what the worker should do next.",
    TO_LINE,
    "the queue line below is for the director.",
    PLAIN_QUEUE,
    "and the tree it cut:",
    PLAIN_SPAWN,
    "NOTE: the rail was resized, nothing else moved.",
    "that is the whole reply.",
  ].join("\n");
  const block = M.cardsHtml(reply, { scope: "msg|9", open: new Set() });
  assert.equal((block.match(/class="code-box is-cmd/g) || []).length, 4, "four cards: TO, QUEUE, SPAWN, NOTE");
  assert.ok(block.includes(head(`${EM.TO} wtgui-worker-a`)), "the TO card's head is its thread");
  assert.ok(block.includes(head(`${EM.QUEUE} assistant-3`)), "the QUEUE card is drawn as before");
  assert.ok(block.includes(head(`${EM.SPAWN} IN #12 agent-worktree-gui`)), "the SPAWN card is drawn as before");
  assert.ok(block.includes(head(`${EM.NOTE} NOTE`)), "the NOTE card is drawn as before");
  // The prose around them is untouched - nothing is swallowed by a card.
  for (const line of ["here is what I did, and what the worker should do next.", "the queue line below is for the director.", "and the tree it cut:", "that is the whole reply."]) {
    assert.ok(block.includes(`<div class="jl jl-text">${line}</div>`), `prose is still prose: ${line}`);
  }
  // MESSAGE keeps its pipe grammar: a TO's colon did not change the field break of any other kind.
  const message = M.cardHtml("MESSAGE assistant-3 | the deploy moved", { key: "k" });
  assert.ok(message.includes(head(`${EM.MESSAGE} assistant-3`)));
  assert.match(message, /data-code-clamp="2"/, "MESSAGE still folds to two lines");
  // The four card keys are the lines' own places in the message; the TO is line 2 of the reply and the NOTE line 7.
  assert.match(block, /data-code-key="cmd\|msg\|9\|1"/);
  assert.match(block, /data-code-key="cmd\|msg\|9\|6"/);
});

// ---- an INITIATIVE NOTE is a card, its head on the initiative the line writes to -----------------------------
// `INITIATIVE NOTE <initiative id or title> | <what to remember>` is the shared memory of a piece of work. The
// executing grammar reads it already; the display module did not, so the line fell through to grey prose. It now gets
// the frame every other kind gets: the initiative before the pipe on the head, the remembered text as the body folded
// to two rows exactly as a NOTE is, and the whole card opening on a press. A line with no pipe is not this kind and
// draws exactly the prose it drew before; a note whose text is only a URL keeps that URL where the store's link rule
// reads it.

const INITIATIVE_LINE =
  "INITIATIVE NOTE init xgqh5z10 zmqql | Playwright probe report suite-front-door-probe-2026-12-17.html is being landed with its two medium fixes; the DEV roll follows as its own row";
const INITIATIVE_BAD = "INITIATIVE NOTE init xgqh5z10 zmqql no pipe on this line";
const INITIATIVE_URL = "https://github.com/o/r/pull/1";

test("an INITIATIVE NOTE line is a card: the initiative on its head, the remembered text folded to two rows", () => {
  const parsed = M.parseCommandLine(INITIATIVE_LINE);
  assert.ok(parsed, "the line is readable");
  assert.equal(parsed.kind, "INITIATIVE NOTE");
  assert.equal(parsed.recipient, "init xgqh5z10 zmqql", "the id before the pipe is the head's field");
  assert.equal(parsed.title, null, "the remembered text is the body, not a title");
  assert.match(parsed.body, /^Playwright probe report /);
  assert.equal(M.headerOf(parsed), `${EM["INITIATIVE NOTE"]} init xgqh5z10 zmqql`, "the head is the glyph and the initiative");
  // The executor reads the same fields, so the card is a second reading of the line and not a new grammar.
  const executed = parseActions(INITIATIVE_LINE).initiativeNote;
  assert.equal(executed.length, 1);
  assert.equal(executed[0].initiative, parsed.recipient);
  assert.equal(executed[0].text, parsed.body);
  const card = M.cardHtml(INITIATIVE_LINE, { key: "k" });
  assert.match(card, /class="code-box is-cmd is-clamped"/, "the line is drawn as a card");
  assert.match(card, /data-code-clamp="2"/, "folded to two rows exactly as a NOTE is");
  assert.ok(card.includes(head(`${EM["INITIATIVE NOTE"]} init xgqh5z10 zmqql`)), "the head carries the initiative id");
  assert.ok(
    card.includes('<div class="jl jl-text"><b class="code-prompt-label">Prompt:</b> Playwright probe report '),
    "the remembered text starts the body, under the same label every card's body uses",
  );
  // The press is the frame's own: a real button head, keyed so a repaint keeps the reader's fold.
  assert.match(card, /<button type="button" class="code-head" data-code-fold="1" data-code-key="k" aria-expanded="false"/);
  assert.match(card, /data-ltext="INITIATIVE NOTE init xgqh5z10 zmqql \| Playwright /, "the whole line travels on the card");
  // One card in a block, and the prose around it is still prose.
  const block = M.cardsHtml(`here is the note.\n${INITIATIVE_LINE}\nthat is the whole reply.`, { scope: "msg|7", open: new Set() });
  assert.equal((block.match(/class="code-box is-cmd/g) || []).length, 1, "one card");
  assert.ok(block.includes('<div class="jl jl-text">here is the note.</div>'), "the prose above it is untouched");
  assert.ok(block.includes('<div class="jl jl-text">that is the whole reply.</div>'), "and so is the prose below it");
});

test("a malformed INITIATIVE NOTE stays prose, and a URL-only note keeps the text the executor links", () => {
  // No pipe: not this kind at all, so the card is empty and the caller keeps the line it always drew.
  assert.equal(M.parseCommandLine(INITIATIVE_BAD), null);
  assert.equal(M.cardHtml(INITIATIVE_BAD, { key: "k-bad" }), "");
  const ctx = vm.createContext({ console });
  vm.runInContext("globalThis.window = globalThis;", ctx);
  for (const file of [
    "../public/core/dom-format.js",
    "../public/core/console-format.js",
    "../public/core/assistant-command.js",
    "../public/core/console-markdown.js",
  ]) {
    vm.runInContext(read(file), ctx, { filename: file });
  }
  const md = ctx.window.WMApp.core.consoleMarkdown;
  const drawn = md.html(
    [INITIATIVE_LINE, INITIATIVE_BAD].map((text, i) => ({ kind: "text", text, lid: 400 + i })),
    { cards: { scope: "turn-8", open: new Set() } },
  );
  assert.equal((drawn.match(/class="code-box is-cmd/g) || []).length, 1, "one card: the well-formed line");
  assert.ok(
    drawn.includes(`<div class="jl jl-text md-l" data-ltext="${INITIATIVE_BAD}"`),
    "the malformed line is still the prose row it was, with the line on it",
  );
  // A malformed line is not an initiative note to the executor either, and this change never made one.
  assert.deepEqual(parseActions(INITIATIVE_BAD).initiativeNote, []);
  // A note whose text is only a URL: the executor hands the store that exact text, so the store's own link rule still
  // fires. The card shows the same URL and carries the whole line, byte for byte - it never rewrites what runs.
  const urlLine = `INITIATIVE NOTE init_abc | ${INITIATIVE_URL}`;
  assert.deepEqual(parseActions(urlLine).initiativeNote, [{ initiative: "init_abc", text: INITIATIVE_URL }]);
  const urlCard = M.cardHtml(urlLine, { key: "k-url" });
  assert.match(urlCard, /class="code-box is-cmd is-clamped"/);
  assert.ok(urlCard.includes(`${INITIATIVE_URL}`), "the URL is the body, as written");
  assert.ok(urlCard.includes(`data-ltext="INITIATIVE NOTE init_abc | ${INITIATIVE_URL}"`), "and the line is on the card, byte for byte");
});

test("the same TO line that cards is the same line that sends: the executing grammar is unchanged", () => {
  // The line, read by the panel's own action reader. The card's recipient and body are the parse's thread and text -
  // not a second grammar, and not a stripped one.
  for (const line of [TO_LINE, TO_DRIVE]) {
    const rows = parseActions(line);
    assert.equal(rows.to.length, 1, "one TO row, as before");
    const p = M.parseCommandLine(line);
    assert.equal(rows.to[0].thread, p.recipient, "the card's recipient is the thread the panel sends to");
    assert.equal(rows.to[0].text, p.body, "the card's body is the text the panel sends, byte for byte");
  }
  // An empty-payload TO is a card and NOT a send: the executing grammar requires text after the colon, and this
  // change does not touch it. The card says `no text`; it does not imply a delivery.
  assert.equal(M.cardHtml(TO_EMPTY, { key: "k" }) === "", false);
  assert.deepEqual(parseActions(TO_EMPTY).to, [], "the empty-payload TO sends nothing, exactly as before");
  // The reading that decides autonomy and delivery is lib/assistant/actions.js's, and the card imports none of it.
  const source = read("../public/core/assistant-command.js");
  assert.doesNotMatch(source, /(?:import|require)\s*\(?\s*["'][^"']*assistant\/actions/, "the card does not import the executor");
  assert.match(read("../lib/assistant/actions.js"), /const to = \/\^\\s\*TO\\s\+\(\[A-Za-z0-9\._:-\]\+\)\\s\*:\\s\*\(\.\+\)\$\//, "the TO grammar is untouched");
});

test("the card is the tool card's own frame, with a button head and a two-line body", () => {
  // It is drawn BY the published frame, not by a copy: a frame that answers with a marker is what comes back.
  const original = frame.box;
  let called = 0;
  frame.box = (opts) => {
    called += 1;
    return original({ ...opts, what: `MARKED ${opts.what}` });
  };
  try {
    const card = M.cardHtml(QUEUE, { key: "cmd|t1|0" });
    assert.equal(called, 1, "the card did not go through core/console-format.js's frame");
    assert.match(card, /MARKED/);
  } finally {
    frame.box = original;
  }
  const card = M.cardHtml(QUEUE, { key: "cmd|t1|0" });
  assert.match(card, /^<div class="code-box is-cmd is-clamped" data-ltext="QUEUE assistant-3 \| \[Playwright test\] corner resize"/);
  assert.match(card, /<button type="button" class="code-head" data-code-fold="1" data-code-key="cmd\|t1\|0" aria-expanded="false"/);
  assert.match(card, /<span class="code-caret">/);
  assert.ok(card.includes(head(`${EM.QUEUE} assistant-3 | Playwright test`)));
  // The frame does not spell out the gesture any more: the whole card is the handle (public/app.js's codeBoxHit), so
  // "click to read" was a caption under something already clickable. The hint span stays, empty, as the slot a fold
  // note writes its fetching status into.
  assert.doesNotMatch(card, /click to read|click to fold/);
  assert.match(card, /<span class="code-hint"><\/span>/);
  // Folded, the body is on the page (folded to two lines by the stylesheet), never `hidden`.
  assert.match(card, /<div class="code-body">/);
  assert.doesNotMatch(card, /code-body" hidden/);
  // The same stylesheet rule, and the number it reads: the reader's preview rows, with today's two as the fallback
  // (2 rows at this card's 18px line = the 36px the rule used to spell as 3em), plus the two inside paddings that
  // are added back on so a reader's top or bottom padding never eats a preview row.
  assert.match(css, /\.code-box\.is-cmd\.is-clamped > \.code-body \{ max-height: calc\(var\(--cmd-rows, 2\) \* 1\.5em \+ var\(--cmd-pad-top, 0px\) \+ var\(--cmd-pad-bottom, 0px\)\); overflow: hidden; \}/);
  assert.doesNotMatch(css, /max-height: 3em;/, "the fold reads the setting, not a fixed three em");
  // A head that is a real button is the keyboard's own control: Tab reaches it, Enter and Space press it, and it
  // carries the state. Nothing here draws a div pretending to be a press.
  const press = /<button type="button" class="code-head"[^>]*aria-expanded="false"[^>]*>/.exec(card);
  assert.ok(press, "the head is not a button with its expanded state");
  // The press handler is the console's own, and it knows the clamped body is not a hidden one.
  assert.match(app, /const clamp = Number\(box\.dataset\.codeClamp\) \|\| 0;/);
  assert.match(app, /box\.classList\.toggle\("is-clamped", !open\)/);
});

test("the agent card's transcript draws the same card, through the one prose renderer and no builder of its own", () => {
  // public/render-jobs.js draws a turn's prose with core/console-markdown.js, which is the one renderer both the
  // console and the transcript use. Loaded the way the page loads it: classic scripts, window === globalThis.
  const ctx = vm.createContext({ console });
  vm.runInContext("globalThis.window = globalThis;", ctx);
  for (const file of [
    "../public/core/dom-format.js",
    "../public/core/console-format.js",
    "../public/core/assistant-command.js",
    "../public/core/console-markdown.js",
  ]) {
    vm.runInContext(read(file), ctx, { filename: file });
  }
  const md = ctx.window.WMApp.core.consoleMarkdown;
  const lines = [PLAIN_MESSAGE, PLAIN_QUEUE, PLAIN_SPAWN, QUEUE].map((text, i) => ({ kind: "text", text, lid: 200 + i }));
  // A caller that did not ask keeps the rows it always drew: the console's own live path is untouched.
  assert.doesNotMatch(md.html(lines), /code-box/);
  const drawn = md.html(lines, { cards: { scope: "turn-7", open: new Set() } });
  assert.equal((drawn.match(/class="code-box is-cmd is-clamped"/g) || []).length, 4, "all four are cards in a transcript");
  assert.ok(drawn.includes(head(`${EM.MESSAGE} assistant-3`)));
  assert.ok(drawn.includes(head(`${EM.SPAWN} IN #12 agent-worktree-gui`)));
  assert.ok(drawn.includes(head(`${EM.QUEUE} assistant-3 | Playwright test`)));
  // Each card carries the line itself, keyed by the line's own id, so a repaint keeps the reader's fold and the
  // console's copy lifts the line rather than the card's chrome.
  assert.match(drawn, /class="code-box is-cmd is-clamped" data-ltext="MESSAGE assistant-3 \| the deploy moved" data-lkind="text" data-lid="200"/);
  assert.match(drawn, /data-code-key="cmd\|turn-7\|200"/);
  // The renderer this page hands a turn's prose to, and the scope it hands over: one line per call site, no builder.
  assert.match(jobs, /mdRunHtml\(mdRun\.lines, mdRun\.sep, \{ scope: turn\.id, open: state\.codeBoxOpen \}(, taskLink)?\)/);
  assert.match(jobs, /mdRunHtml\(run, "", \{ scope: turn\.id, open: state\.codeBoxOpen \}(, taskLink)?\)/);
  for (const source of [jobs, markdown]) {
    assert.doesNotMatch(source, /class="code-box/, "a second card builder in the transcript's own files");
    assert.doesNotMatch(source, /class="code-head/);
    assert.doesNotMatch(source, /data-code-clamp/);
  }
  // One seam: the prose renderer asks console-format, which asks the one module. The copy walker lifts the line.
  assert.match(markdown, /cf\.commandLine\(/);
  assert.match(markdown, /cf\.commandCard\(/);
  assert.match(board, /\.code-box\[data-ltext\]/);
});

test("the executed text is untouched: the queue row is byte-for-byte what it was", () => {
  // What the EXECUTING grammar reads. The title is a second reading of the same string: it is not stripped here.
  const rows = parseActions(QUEUE);
  assert.equal(rows.queue.length, 1);
  assert.equal(rows.queue[0].assistant, "assistant-3");
  assert.equal(rows.queue[0].text, "[Playwright test] corner resize");
  // The card's own reading must never be what runs: the line it was handed is unchanged, and so is the parse.
  const before = JSON.stringify(parseActions(QUEUE));
  M.cardHtml(QUEUE, { key: "k" });
  M.cardHtml(PLAIN_QUEUE, { key: "k" });
  M.cardsHtml(`one\n${QUEUE}\ntwo\n${PLAIN_MESSAGE}`, { scope: "m" });
  assert.equal(JSON.stringify(parseActions(QUEUE)), before);
  assert.equal(parseActions(QUEUE).queue[0].text, "[Playwright test] corner resize");
});

test("the four lines still execute and still parse into the rows they did before", () => {
  // 1. an unclosed bracket: the QUEUE row is the whole payload, exactly as it was written.
  assert.deepEqual(parseActions(UNCLOSED).queue, [{ assistant: "assistant-3", text: "[Playwright test corner resize" }]);
  // 2. an 81-character bracket: the title is not a title, and the row is still the whole payload.
  assert.equal(parseActions(TOO_LONG).queue[0].text, `[${"x".repeat(81)}] body`);
  assert.equal(M.parseCommandLine(TOO_LONG).title, null);
  // 3. a bracket on a TODO line: the item's text keeps the bracket, so the list reads what was written.
  const todo = parseActions("TODO ADD [Playwright test] corner resize");
  assert.equal(todo.todo.length, 1);
  assert.equal(todo.todo[0].op, "add");
  assert.equal(todo.todo[0].text, "[Playwright test] corner resize");
  // 4. a command with no bracket at all: nothing about it changes, and it is a card like any other readable line.
  assert.deepEqual(parseActions(PLAIN_QUEUE).queue, [{ assistant: "assistant-3", text: "corner resize" }]);
  assert.notEqual(M.cardHtml(PLAIN_QUEUE, { key: "k" }), "");
});

test("a folded turn's peek draws the same cards, in its own one line", () => {
  // `peekHtml` is public/turns.js's ONE closed form, and the reader meets the command line there long after the
  // turn ended. The file is a classic script over globals, so it is loaded as one, into a context that answers the
  // four names it reaches for - the same four the page gives it.
  const src = read("../public/turns.js");
  const sandbox = {
    state: { jobLines: new Map(), jobs: new Map(), codeBoxOpen: new Set(), pinnedTurns: new Set() },
    esc: (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    linkifyText: (v) => sandbox.esc(v),
    isBookkeeping: () => false,
    jobLines: (id) => sandbox.state.jobLines.get(id) || [],
    CSS: { escape: (v) => String(v) },
    localStorage: { getItem: () => null, setItem: () => {} },
    turnLive: () => false,
    turnStateText: () => "",
    setScroll: () => {},
    // The module the page loads as a classic script; here the very object the page would get.
    wtAssistantCommand: M,
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext(src, ctx);
  assert.equal(typeof sandbox.peekHtml, "function", "turns.js did not load as the classic script it is");
  assert.equal(sandbox.compactHtml, undefined, "the closed turn has no second form to draw");
  const turn = { id: "t-peek", lines: [{ kind: "text", text: QUEUE }] };
  sandbox.state.jobLines.set(turn.id, turn.lines);
  const peek = sandbox.peekHtml(turn);
  assert.match(peek, /data-peek-turn="t-peek"/);
  assert.match(peek, /<div class="turn-peek is-command"/);
  assert.match(peek, /class="code-box is-cmd is-clamped"/);
  assert.ok(peek.includes(head(`${EM.QUEUE} assistant-3 | Playwright test`)));
  // The three that carry no title are still cards - the line the reader meets is a command either way - and each
  // one is drawn with its emoji, its recipient and its own payload.
  for (const text of [UNCLOSED, TOO_LONG, PLAIN_QUEUE]) {
    sandbox.state.jobLines.set(turn.id, [{ kind: "text", text }]);
    const card = sandbox.peekHtml(turn);
    assert.match(card, /code-box is-cmd/, `a peek card was not drawn for: ${text.slice(0, 40)}`);
    assert.ok(card.includes(head(`${EM.QUEUE} assistant-3`)), "the card's head is the kind and the recipient");
    assert.ok(card.includes(text.replace(/&/g, "&amp;")), "the card carries the line itself");
  }
  // A line that is not a command keeps the peek's plain text.
  sandbox.state.jobLines.set(turn.id, [{ kind: "text", text: "TODO DONE 3" }]);
  const plain = sandbox.peekHtml(turn);
  assert.doesNotMatch(plain, /code-box/);
  assert.match(plain, /class="turn-peek"/);
  assert.ok(plain.includes("TODO DONE 3"));
});

test("every pane calls the one module, and the page loads it after the frame it draws with", () => {
  assert.match(turns, /wtAssistantCommand/);
  assert.match(assistant, /wtAssistantCommand/);
  // The board's tail: the peek a closed turn draws, and the one card a command line is drawn with.
  assert.match(turns, /function commandCardHtml/);
  assert.match(turns, /commandCardHtml\(peek\.text/);
  assert.doesNotMatch(turns, /commandCardsHtml\(answer/, "the compact block that drew a whole answer as cards is gone");
  // The transcript: the entry's own body.
  assert.match(assistant, /msgCommandCards\(/);
  // No second card: neither surface writes the frame's markup itself, and `box` is the only place it lives.
  for (const source of [turns, assistant]) {
    assert.doesNotMatch(source, /class="code-box/);
    assert.doesNotMatch(source, /class="code-head/);
    assert.doesNotMatch(source, /data-code-clamp/);
  }
  // Loaded after the frame, and before the two surfaces that read it. console-markdown comes after the module it
  // asks for a card, because the transcript's route runs through it.
  const at = (src) => html.indexOf(`<script src="${src}"></script>`);
  assert.ok(at("/core/console-format.js") > 0);
  assert.ok(at("/core/assistant-command.js") > at("/core/console-format.js"));
  assert.ok(at("/core/console-markdown.js") > at("/core/assistant-command.js"));
  assert.ok(at("/turns.js") > at("/core/assistant-command.js"));
  assert.ok(at("/assistant.js") > at("/core/assistant-command.js"));
});

// ---- a SPAWN's TODOs, as its own card's bullets ------------------------------------------------------
// A TODO written under a SPAWN belongs to the tree that SPAWN names (the grammar's own words), so it is one bullet of
// the SPAWN's card instead of a card of its own. The bullet reads `<category> - <todo>`, the category being the TODO's
// leading `[Title]`, and the rows sit BETWEEN the head and the body - outside the clamp - so a folded card still
// shows every item. A TODO with no SPAWN above it keeps its card.

const SWEEP = [
  "SPAWN IN #398 sales-citdev-POC-build-1 | [Tight sweep] inventory, salvage, squash, land, delete - local only",
  "TODO [Inventory first] Write docs/reports/worktree-cleanup.md naming every tree",
  "TODO [Salvage] Cut one branch from 88d1538 and take the four trees' commits",
  "TODO ADD [Squash and prove] Squash to one commit and prove the tree hash",
];

test("a SPAWN's TODOs are its card's bullets, and stop being cards of their own", () => {
  const plan = M.foldSpawnTodos(SWEEP.map((text, i) => ({ text, i })));
  assert.equal(plan[0].todos.length, 3, "the SPAWN owns the three TODOs below it");
  for (const at of [1, 2, 3]) assert.equal(plan[at].folded, true, `the TODO on line ${at} is folded into the card`);
  // The bullet's own reading, in the one place that names it.
  assert.deepEqual(
    plan[0].todos.map(M.bulletLabel),
    [
      "Inventory first - Write docs/reports/worktree-cleanup.md naming every tree",
      "Salvage - Cut one branch from 88d1538 and take the four trees' commits",
      "Squash and prove - Squash to one commit and prove the tree hash",
    ],
  );
  const block = M.cardsHtml(SWEEP.join("\n"), { scope: "msg|398", open: new Set() });
  assert.equal((block.match(/class="code-box/g) || []).length, 1, "one card, not four: the TODOs drew none of their own");
  assert.equal((block.match(/class="code-bullet"/g) || []).length, 3, "three bullet rows inside it");
  assert.ok(!block.includes(`<span class="code-what">${EM.TODO}`), "no TODO card is drawn");
  // Each bullet reads: the checkbox glyph, the category, then the item - and carries the TODO it came from.
  for (const [i, todo] of plan[0].todos.entries()) {
    assert.ok(block.includes(`<span class="code-bullet-glyph" aria-hidden="true">${EM.TODO}</span>`), "a bullet carries the TODO glyph");
    assert.ok(
      block.includes(`<span class="code-bullet-text"><b class="code-bullet-cat">${todo.category}</b> - ${todo.text}</span>`),
      `bullet ${i + 1} reads a bold category, a hyphen, then the item`,
    );
    assert.ok(block.includes(`title="${SWEEP[i + 1]}"`), `bullet ${i + 1} carries its TODO line`);
  }
  // The category is the label, so it is drawn bold: the markup says it, and the stylesheet gives it the weight.
  assert.equal(M.bulletText({ category: "A", text: "one" }), '<b class="code-bullet-cat">A</b> - one', "one reading of a bullet's markup");
  assert.equal(M.bulletText({ category: "", text: "no bracket" }), "no bracket", "no category, no weight, no invented label");
  assert.match(css, /\.code-bullet-cat \{ font-weight: 700;/, "the stylesheet makes the category the bold part");
  // The head shows the count, and the card is still the same frame with the same line on it.
  assert.ok(block.includes(`<span class="code-n">3 todos</span>`), "the head counts the bullets");
  assert.ok(block.includes('data-cmd-bullets="3"'), "the card says how many it carries");
  assert.ok(block.includes(`data-ltext="${SWEEP[0]}"`), "the box still carries the SPAWN line itself");
  // BULLETS STAY VISIBLE WHEN THE BODY IS FOLDED. They are rows BETWEEN the head and the body, and the clamp is on
  // the body, so the folded card is two lines of payload with the whole list above it.
  const head = block.indexOf("</button>");
  const bulletsAt = block.indexOf('<div class="code-bullets"');
  const bodyAt = block.indexOf('<div class="code-body"');
  assert.ok(head > 0 && bulletsAt > head && bodyAt > bulletsAt, "the bullets sit between the head and the body");
  assert.match(block, /class="code-box is-cmd is-clamped"/, "the body is folded to two lines");
  const bodyOnly = block.slice(bodyAt, block.indexOf("</div>", block.lastIndexOf("</div>")));
  assert.ok(!bodyOnly.includes("code-bullet"), "and no bullet is inside the clamped body");
  // The stylesheet keeps the count on a bullets-bearing card, and the fold is the same two lines.
  assert.match(css, /\.code-box\.is-cmd\[data-cmd-bullets\] > \.code-head \.code-n \{ display: inline; \}/);
  assert.match(css, /\.code-box\.is-cmd > \.code-bullets \{/);
});

test("a TODO with no SPAWN above it keeps its card, and the nearest SPAWN owns the rest", () => {
  const solo = M.cardsHtml("TODO ADD [Solo] no spawn above this", { scope: "msg|2", open: new Set() });
  assert.equal((solo.match(/class="code-box/g) || []).length, 1, "a TODO with no SPAWN above it is still a card");
  assert.ok(solo.includes(`<span class="code-what">${EM.TODO} Solo</span>`), "with its own head");
  assert.ok(!solo.includes("code-bullets"), "and no bullets, because it owns no tree");
  // Two SPAWNs: each TODO goes to the nearest one above it, and neither card steals the other's work.
  const two = ["SPAWN IN a | first", "TODO [A] one", "SPAWN IN b | second", "TODO [B] two"];
  const pair = M.cardsHtml(two.join("\n"), { scope: "msg|3", open: new Set() });
  assert.equal((pair.match(/class="code-box/g) || []).length, 2, "two SPAWN cards");
  assert.equal((pair.match(/class="code-bullet"/g) || []).length, 2, "one bullet each");
  assert.ok(pair.includes('<b class="code-bullet-cat">A</b> - one') && pair.includes('<b class="code-bullet-cat">B</b> - two'));
  assert.equal((pair.match(/<span class="code-n">1 todo<\/span>/g) || []).length, 2, "each head says one todo");
  // An id op carries no text: it is not a bullet, and it keeps the prose line it always was.
  const idOp = M.cardsHtml("SPAWN IN a | first\nTODO DONE 3", { scope: "msg|4", open: new Set() });
  assert.ok(!idOp.includes("code-bullet"), "an id op is not folded into the card");
  assert.ok(idOp.includes("TODO DONE 3"), "and it is still drawn, as the line it always was");
  // A TODO with no bracket is still the SPAWN's bullet: the glyph and the item, with no invented category.
  const bare = M.cardsHtml("SPAWN IN a | first\nTODO ADD no bracket here", { scope: "msg|5", open: new Set() });
  assert.ok(bare.includes("<span class=\"code-bullet-text\">no bracket here</span>"), "no bracket, no category, the item as written");
  // A SPAWN with no TODOs is untouched: no bullet row, no count, the card it always was.
  const plain = M.cardHtml(PLAIN_SPAWN, { key: "k" });
  assert.ok(!plain.includes("code-bullets") && !plain.includes("data-cmd-bullets"), "a SPAWN with no TODOs draws no bullets");
});

test("the fold is display-only: the executing grammar still reads every TODO row, bracket and all", () => {
  const rows = parseActions(SWEEP.join("\n"));
  assert.equal(rows.todo.length, 3, "three TODO rows, exactly as before the card drew them");
  assert.deepEqual(
    rows.todo.map((t) => t.text),
    [
      "[Inventory first] Write docs/reports/worktree-cleanup.md naming every tree",
      "[Salvage] Cut one branch from 88d1538 and take the four trees' commits",
      "[Squash and prove] Squash to one commit and prove the tree hash",
    ],
    "the category is NOT stripped from what runs",
  );
  assert.deepEqual(rows.todo.map((t) => t.op), ["add", "add", "add"]);
  // Drawing the card changes neither the parse nor the line: the bullets are a second reading of the same strings.
  const before = JSON.stringify(parseActions(SWEEP.join("\n")));
  M.cardsHtml(SWEEP.join("\n"), { scope: "msg|398", open: new Set() });
  assert.equal(JSON.stringify(parseActions(SWEEP.join("\n"))), before);
  // And the executing modules this card must never reach for are named here, so a later change cannot quietly move
  // the reading into them: the parser is the grammar's, the list is lib/todos.js's, and neither is imported here.
  const source = read("../public/core/assistant-command.js");
  assert.doesNotMatch(source, /(?:import|require)\s*\(?\s*["'][^"']*(?:assistant\/actions|todos)\.js/, "the card imports neither executor");
});

test("the agent card's transcript folds the same TODOs into the same card, through the same module", () => {
  const ctx = vm.createContext({ console });
  vm.runInContext("globalThis.window = globalThis;", ctx);
  for (const file of [
    "../public/core/dom-format.js",
    "../public/core/console-format.js",
    "../public/core/assistant-command.js",
    "../public/core/console-markdown.js",
  ]) {
    vm.runInContext(read(file), ctx, { filename: file });
  }
  const md = ctx.window.WMApp.core.consoleMarkdown;
  const lines = ["nothing else to report.", ...SWEEP].map((text, i) => ({ kind: "text", text, lid: 300 + i }));
  // A caller that did not ask for cards keeps every row it always drew - the console's own live path.
  const plain = md.html(lines);
  assert.doesNotMatch(plain, /code-box/);
  assert.equal((plain.match(/class="jl /g) || []).length, 5, "five rows, the TODOs included");
  // Asked for cards, the transcript draws ONE SPAWN card with three bullets, and no TODO card at all.
  const drawn = md.html(lines, { cards: { scope: "turn-9", open: new Set() } });
  assert.equal((drawn.match(/class="code-box is-cmd is-clamped"/g) || []).length, 1, "one card in the transcript");
  assert.equal((drawn.match(/class="code-bullet"/g) || []).length, 3, "carrying the three bullets");
  assert.ok(!drawn.includes("code-what\">" + EM.TODO), "and no TODO card");
  for (const line of SWEEP.slice(1)) {
    assert.ok(!drawn.includes(`data-ltext="${line}"`), "a folded TODO line is not drawn as a row of its own");
  }
  assert.ok(drawn.includes(`<span class="code-n">3 todos</span>`), "the head counts them here too");
  assert.match(drawn, /data-code-key="cmd\|turn-9\|301"/, "keyed by the SPAWN line's own id");
  // The seam, in one place: the transcript asks the frame for the fold, and the frame asks the one module.
  assert.match(markdown, /cf\.commandFold\(/);
  assert.match(read("../public/core/console-format.js"), /commandFold: cfCommandFold/);
});

// The browser proof is named here because a verify script no test names is a script nobody runs: `npm run
// test:module tools/verify-to-card.mjs` treats that as a finding, not a pass.
test("the TO card's browser proof is wired the way the repo reads a harness", () => {
  const harness = read("../tools/verify-to-card.mjs");
  assert.match(harness.split("\n").slice(0, 40).join("\n"), /^\/\/\s*HARNESS:\s*LIVE GATE\b/m);
  const pkg = JSON.parse(read("../package.json"));
  assert.equal(pkg.scripts["verify:to-card"], "node tools/verify-to-card.mjs");
  // Its own throwaway panel and its own browser profile under the OS temp folder, and it reaps the panel.
  assert.match(harness, /mkdtempSync\(path\.join\(tmpdir\(\), "wtgui-to-card-"\)\)/);
  assert.match(harness, /await panel\.stop\(\)/);
  // The 1440 proof the reader asked for, and the evidence page that carries the shots inline (no machine path).
  assert.match(harness, /viewport: \{ width: 1440, height: 900 \}/);
  assert.match(harness, /data:image\/png;base64/);
});

// The INITIATIVE NOTE card's own browser proof is named here for the same reason: a verify script no test names is a
// script nobody runs. Its second mode is what takes the BEFORE picture: the same harness against a `git archive` of the
// base, where the line has no card and stays the prose row the change replaced.
test("the INITIATIVE NOTE card's browser proof is wired the way the repo reads a harness", () => {
  const harness = read("../tools/verify-initiative-note-card.mjs");
  assert.match(harness.split("\n").slice(0, 40).join("\n"), /^\/\/\s*HARNESS:\s*LIVE GATE\b/m);
  const pkg = JSON.parse(read("../package.json"));
  assert.equal(pkg.scripts["verify:initiative-note-card"], "node tools/verify-initiative-note-card.mjs");
  // Its own throwaway panel and its own browser profile under the OS temp folder, and it reaps the panel.
  assert.match(harness, /mkdtempSync\(path\.join\(tmpdir\(\), "wtgui-initiative-note-"\)\)/);
  assert.match(harness, /await panel\.stop\(\)/);
  // The 1440 proof, and the before half: the same gate on a base archive, where the line must draw no card at all.
  assert.match(harness, /viewport: \{ width: 1440, height: 900 \}/);
  assert.match(harness, /--expect prose --root/);
  assert.match(harness, /opt\("--root", TREE\)/);
  assert.match(harness, /check\(!card, "the well-formed line draws NO card on the base/);
});

// The STEER card's browser proof is named here for the same reason: a verify script no test names is a script nobody
// runs. It is the one gate that pins the row against the DOM the console really builds rather than against the
// classifier's return value: the line drawn as the card a WATCH line gets, and both of the lines that only CARRY the
// word (a sentence, and the panel's own echo) left as the prose they were.
test("the STEER card's browser proof is wired the way the repo reads a harness", () => {
  const harness = read("../tools/verify-steer-card.mjs");
  assert.match(harness.split("\n").slice(0, 40).join("\n"), /^\/\/\s*HARNESS:\s*LIVE GATE\b/m);
  const pkg = JSON.parse(read("../package.json"));
  assert.equal(pkg.scripts["verify:steer-card"], "node tools/verify-steer-card.mjs");
  // Its own throwaway panel and its own browser profile under the OS temp folder, and it reaps the panel.
  assert.match(harness, /mkdtempSync\(path\.join\(tmpdir\(\), "wtgui-steer-card-"\)\)/);
  assert.match(harness, /await panel\.stop\(\)/);
  // The 1440 proof, the evidence page that carries the shots inline (no machine path), and both halves asserted off
  // the painted transcript: the card, and the two prose rows that must never become one.
  assert.match(harness, /viewport: \{ width: 1440, height: 900 \}/);
  assert.match(harness, /data:image\/png;base64/);
  assert.match(harness, /the STEER line is drawn as a card in the transcript/);
  assert.match(harness, /the sentence that opens with the word is a plain row of the console/);
  assert.match(harness, /and it draws no card: the panel's answer is not the assistant's command/);
});
