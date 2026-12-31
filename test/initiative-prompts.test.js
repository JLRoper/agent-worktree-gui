// The prompt button in an initiative card's head: the served file, the chip that picks the target, the fill, the
// press, the toast and the route.
//
// WHAT THIS FILE IS REALLY PINNING. A prompt is a sentence that goes straight into an assistant's composer, and every
// rule below has a wrong answer that still looks right on a screenshot:
//
//   1. THE BUTTON IS ON THE CARD, NOT ON A ROW (the reader's second design, row 1618). The Assistants fold lists only
//      assistants that have FILED a task and starts collapsed, so a row button was missing on a fresh initiative. The
//      placement is pinned from the shipped source: the attribute lives in the card head's group and NOT in the
//      assistant row's markup - the browser gate proves the rest (a card with no assistants draws it). Its FACE is one
//      memo emoji on the four glyphs' own 22px box since row 1756, and every word it used to show lives in its
//      aria-label and title, so the picture is still a named control.
//   2. THE FILL IS THE CARD'S OWN, AT PRESS TIME. The message must name the initiative whose button was pressed, its
//      id, its wave count, its open-card count and the press's own stamp - and two cards must produce two different
//      messages. A fill that read a "last opened" card or a cached title would send a reader's question about one
//      initiative to another one's assistant, which is the failure this whole surface exists to make impossible.
//   3. THE TARGET IS CHOSEN AND SHOWN BEFORE THE PRESS. The chips default to the assistant with the most OPEN cards on
//      the initiative, then to the one that filed its most recent card, then to the first assistant in the roster -
//      which is also why a fresh card, with no assistant entries at all, has a target the moment the sheet opens.
//   4. THE PRESS BRANCHES ON WHAT THE SEND DID. A message into a busy thread is QUEUED and Undo can take it back; a
//      message into an idle thread starts a run and NOTHING can unsend it, so that toast must draw no Undo at all.
//   5. A MALFORMED OR UNFILLABLE TEMPLATE IS REFUSED OUT LOUD, NEVER HALF-FILLED - by the route for the file, and
//      again by the fill at the press. The two lists of placeholders are one list.
//   6. NO TEMPLATE CARRIES A LITERAL WAVE TITLE, PROJECT NAME OR ROW ID: it is filled from the live record, so a
//      literal in the file would be stale the moment it was written.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { boot, stopBootedPanels } from "../tools/panel-testkit.mjs";
import { readStyleSheets } from "./style-sheets.js";
import {
  PROMPT_PLACEHOLDERS,
  PROMPTS_FILE,
  PROMPTS_PATH,
  createInitiativePromptsRoutes,
  promptProblems,
  readPromptsDoc,
  templateTokens,
} from "../routes/initiative-prompts.js";

// The page's own copy of the rules, imported the way the browser loads it: a classic script that publishes
// `wtInitiativePrompts` on the global. Nothing here needs a page - the module touches no DOM until a sheet or a toast
// is asked for.
await import("../public/initiative-prompts.js");
const prompts = globalThis.wtInitiativePrompts;

after(stopBootedPanels);

const assistantSource = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const SERVED = readPromptsDoc(PROMPTS_FILE);
const SEEDED_IDS = ["cleanup", "resume", "hygiene", "waves", "bugs", "cost", "retitle"];
// The sentence every seeded prompt ends on: nothing is filed, changed or started until the clarify card is answered.
const TAIL = "File, change and start NOTHING until I answer your clarify card.";

// Two initiatives as the read serves them: `counts` is the card's own four chips, summed across its assistants.
const CARD_A = {
  id: "init_alpha",
  title: "Prove the Okta callback through the VIP",
  waves: [{ id: "w1" }, { id: "w2" }, { id: "w3" }],
  assistants: [
    { id: "assistant-2", name: "Assistant #2", counts: { queued: 2, running: 1, ready: 0, done: 9, parked: 1 }, lastAt: "2026-12-29T10:00:00.000Z" },
    { id: "assistant-3", name: "Assistant #3", counts: { queued: 0, running: 0, ready: 0, done: 14, parked: 0 }, lastAt: "2026-12-30T04:00:00.000Z" },
  ],
};
const CARD_B = {
  id: "init_beta",
  title: "Retire the LDAP fallback",
  waves: [{ id: "b1" }],
  assistants: [{ id: "assistant-2", name: "Assistant #2", counts: { queued: 0, running: 0, ready: 0, done: 6, parked: 0 }, lastAt: "2026-12-28T09:00:00.000Z" }],
};
const ROSTER = [
  { id: "assistant-1", name: "Manager", threadId: "panel-assistant" },
  { id: "assistant-2", name: "Reviewer", threadId: "panel-assistant-2" },
  { id: "assistant-3", name: "Builder", threadId: "panel-assistant-3" },
];
const AT = new Date("2026-12-30T12:34:56.000Z");

const entryFor = (id) => SERVED.prompts.find((p) => p.id === id);

// ---- 1. where the button lives ---------------------------------------------------------------------------------
// A slice of the shipped source, cut by two markers that the layout itself keeps: the head's action group, and the
// assistant row's renderer. This is a PLACEMENT test - the button must be drawn by the card and not by a row - and the
// browser gate proves the same fact on a card with no assistants.
test("the prompts button is drawn by the card's head and NOT by an assistant row", () => {
  const headStart = assistantSource.indexOf("const headActsHtml =");
  assert.ok(headStart > 0, "the card head's action group is in public/assistant.js");
  const head = assistantSource.slice(headStart, assistantSource.indexOf("`;", headStart));
  assert.ok(head.includes('data-init-prompt="${esc(init.id)}"'), "the head draws ONE prompts button, keyed by the initiative");
  assert.ok(head.includes("aria-haspopup=\"dialog\""), "the button says it opens a dialog");
  // THE FACE AND THE NAME, TOGETHER (row 1756): the visible word is gone and one memo emoji stands in its place, while
  // the aria-label - the string a screen reader announces - keeps saying prompts AND names the card it belongs to.
  assert.ok(head.includes(">📝</button>"), "the button's face is ONE memo emoji");
  assert.ok(!head.includes(">prompts</button>"), "and the visible word is gone");
  assert.ok(
    head.includes('aria-label="${esc(`pre-written prompts about ${init.title}`)}"'),
    "the spoken name still says pre-written prompts about THIS card's title",
  );

  const rowStart = assistantSource.indexOf("function initAssistantRowHtml(");
  assert.ok(rowStart > 0, "the assistant row's renderer is in public/assistant.js");
  const row = assistantSource.slice(rowStart, assistantSource.indexOf("\n  function ", rowStart + 10));
  assert.equal(row.includes("data-init-prompt"), false, "the assistant row no longer carries the button");
});

// ---- 1b. the box the face sits in ------------------------------------------------------------------------------
// THE LOOK IS HALF THE JOB (row 1756). The button was styled for a word - 8px of side padding and no width - so an
// emoji would have floated in a wide, mostly empty box. It is now the pencil's own 22px square, centred, with the
// hover and active faces reading the same three --tab-* properties the .init-mini glyphs beside it read. This rule
// lives in the module's own stylesheet, which no <link> in index.html carries, so it is pinned from the module's text
// here and MEASURED in the browser by tools/verify-initiative-prompts.mjs at two pane widths.
const promptModule = readFileSync(new URL("../public/initiative-prompts.js", import.meta.url), "utf8");
const sheetText = readStyleSheets();
const ruleOf = (sel, text) => text.match(new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\{[^}]*\\}`))?.[0] || "";
const PROMPT_RULE = "#as-initiatives .init-acts .init-prompt";
const GLYPH_RULE = "#as-initiatives .init-acts .init-mini";

test("the memo occupies the glyphs' own 22px box, with their hover and active faces", () => {
  const box = ruleOf(PROMPT_RULE, promptModule);
  const glyph = ruleOf(GLYPH_RULE, sheetText);
  assert.ok(box, "the button's own rule is in public/initiative-prompts.js");
  assert.ok(glyph, "and the glyphs' rule is in the pane's sheet");
  // The same box the pencil, the two carets and the archive glyph draw: one width, one height, centred.
  for (const decl of ["display: inline-flex", "align-items: center", "justify-content: center", "width: 22px", "min-width: 22px", "height: 22px", "padding: 0"]) {
    assert.ok(box.includes(decl), `the memo's box declares ${decl}`);
    assert.ok(glyph.includes(decl), `the pencil's box declares the same ${decl}`);
  }
  assert.ok(box.includes("flex: 0 0 auto"), "and it never shrinks, so the group keeps the title's loss fixed");
  // THE HEIGHT IS THE PANE'S TOKEN, NOT A LITERAL. The glyphs' computed box is 22 wide and 30 tall: their height: 22px
  // is a floor that the base .init-mini rule's min-height: var(--tab-control) raises, so the memo mirrors both - the
  // same 22px width, the same token for the height - and a density change moves the two together.
  assert.ok(box.includes("min-height: var(--tab-control, 30px)"), "the memo's height follows the pane's control token");
  assert.ok(ruleOf("#as-initiatives .init-mini", sheetText).includes("min-height: var(--tab-control)"), "which is where the pencil gets its own height");
  // A word box let a glyph float in the middle of it: the side padding and the word's own floor are what made it wide.
  assert.ok(!box.includes("padding: 0 8px"), "the word-shaped side padding is gone");
  assert.ok(!/white-space: normal/.test(box) && !/min-width: 2\d{2}px/.test(box), "and nothing reserves a word's width");
  // THE COLOURS: the same three tokens, in the same order, on the same two faces as the glyphs beside it.
  const tokens = (text) => [...text.matchAll(/var\((--tab-[a-z-]+)/g)].map((m) => m[1]);
  assert.deepEqual(tokens(ruleOf(`${PROMPT_RULE}:hover`, promptModule)), tokens(ruleOf("#as-initiatives .init-mini:hover", sheetText)), "hover reads the glyphs' own background, border and ink");
  assert.deepEqual(tokens(ruleOf(`${PROMPT_RULE}:active`, promptModule)), tokens(ruleOf("#as-initiatives .init-mini:active", sheetText)), "and so does the pressed face");
  // The emoji fonts are named before the interface font, or Chromium falls back to a grey monochrome symbol.
  assert.ok(/font-family: "Segoe UI Emoji"/.test(box), "the colour emoji font leads the stack");
});

// ---- 2. the file the reader edits ------------------------------------------------------------------------------
test("the served file carries SEVEN prompts, each with the four fields and only the five placeholders", () => {
  assert.equal(SERVED.ok, true);
  assert.equal(SERVED.count, 7);
  assert.deepEqual(SERVED.problems, []);
  assert.deepEqual(
    SERVED.prompts.map((p) => p.id),
    SEEDED_IDS,
  );
  for (const entry of SERVED.prompts) {
    for (const field of ["id", "label", "group", "template"]) {
      assert.ok(String(entry[field] || "").trim(), `${entry.id} carries a ${field}`);
    }
    assert.deepEqual(entry.problems, [], `${entry.id} has no problem`);
    const { tokens, unclosed } = templateTokens(entry.template);
    assert.equal(unclosed, false, `${entry.id} closes every brace it opens`);
    assert.ok(tokens.length > 0, `${entry.id} names at least one placeholder`);
    for (const name of tokens) {
      assert.ok(PROMPT_PLACEHOLDERS.includes(name), `${entry.id} uses only the five placeholders (saw {${name}})`);
    }
    // A prompt that could not name the initiative is a prompt that could be sent about the wrong one.
    assert.ok(entry.template.includes("{initiative}"), `${entry.id} names {initiative}`);
    assert.ok(entry.template.includes("{initiativeId}"), `${entry.id} names {initiativeId}`);
  }
});

test("no seeded template carries a literal wave title, project name or row id", () => {
  for (const entry of SERVED.prompts) {
    assert.equal(/#\d/.test(entry.template), false, `${entry.id} names no row id`);
    assert.equal(/wave[-_][a-z0-9]/i.test(entry.template), false, `${entry.id} names no wave id`);
    assert.equal(/\b\d{2,}\b/.test(entry.template.replace(/\{\w+\}/g, "")), false, `${entry.id} carries no bare number`);
    // A literal of this repo's own project names would be the same staleness one level up.
    for (const project of ["oauth2-multi", "optym-integration-multi", "agent-worktree-gui"]) {
      assert.equal(entry.template.includes(project), false, `${entry.id} names no project`);
    }
  }
});

test("every seeded template ends by saying it files, changes and starts nothing until the clarify card is answered", () => {
  for (const entry of SERVED.prompts) {
    assert.ok(entry.template.trim().endsWith(TAIL), `${entry.id} ends on the sentence that promises nothing is started`);
  }
});

// ---- 3. the fill ------------------------------------------------------------------------------------------------
test("the fill names the card the press came from: title, id, wave count, open-card count and the press's stamp", () => {
  const values = prompts.initiativeValues(CARD_A, { at: AT });
  assert.deepEqual(values, {
    initiative: "Prove the Okta callback through the VIP",
    initiativeId: "init_alpha",
    waves: 3,
    openCards: 4, // 2 queued + 1 running + 1 parked on #2; #3 has nothing open, and the 23 done cards are not open
    stamp: "2026-12-30T12:34:56.000Z",
    counts: { queued: 2, running: 1, ready: 0, parked: 1, done: 23 },
  });
  const filled = prompts.textFor(CARD_A, entryFor("resume"), { at: AT });
  assert.ok(filled.includes("Prove the Okta callback through the VIP (init_alpha)"), "the card's own title and id");
  assert.ok(filled.includes("3 waves"), "the card's wave count");
  assert.ok(filled.includes("4 open cards"), "the card's open-card count");
  assert.ok(filled.includes("as of 2026-12-30T12:34:56.000Z"), "the press's own stamp");
  assert.equal(filled.includes("{"), false, "no placeholder survives the fill");
});

test("two cards produce two different messages, and neither carries the other's name", () => {
  const a = prompts.textFor(CARD_A, entryFor("cleanup"), { at: AT });
  const b = prompts.textFor(CARD_B, entryFor("cleanup"), { at: AT });
  assert.notEqual(a, b);
  assert.ok(a.includes("init_alpha") && !a.includes("init_beta"));
  assert.ok(b.includes("init_beta") && !b.includes("init_alpha"));
  assert.ok(b.includes("1 waves") && b.includes("0 open cards"), "the second card's own numbers, stale-free");
  for (const entry of SERVED.prompts) {
    assert.ok(prompts.textFor(CARD_A, entry, { at: AT }).includes("init_alpha"), `${entry.id} fills for the first card`);
    assert.ok(prompts.textFor(CARD_B, entry, { at: AT }).includes("init_beta"), `${entry.id} fills for the second card`);
  }
});

test("the values are read at PRESS time, never at the moment the sheet opened", () => {
  const later = { ...CARD_A, waves: [{ id: "w1" }, { id: "w2" }], assistants: [{ ...CARD_A.assistants[0], counts: { queued: 0, running: 0, ready: 0, parked: 0, done: 12 } }, CARD_A.assistants[1]] };
  const first = prompts.textFor(CARD_A, entryFor("cost"), { at: AT });
  const second = prompts.textFor(later, entryFor("cost"), { at: new Date("2026-12-30T13:00:00.000Z") });
  assert.ok(first.includes("3 waves") && first.includes("4 open cards") && first.includes("12:34:56"));
  assert.ok(second.includes("2 waves") && second.includes("0 open cards") && second.includes("13:00:00"), "the numbers and the stamp are the live ones");
});

test("an unknown placeholder is refused loudly, never half-filled", () => {
  assert.throws(() => prompts.fillTemplate("Sweep {initiative} for {project}", prompts.initiativeValues(CARD_A, { at: AT })), /names \{project\}, which is not a placeholder this panel fills/);
});

test("a placeholder with no value on the card is refused, and so are a template with none and an unclosed brace", () => {
  const noTitle = { ...CARD_A, title: "" };
  assert.throws(() => prompts.fillTemplate("About {initiative} ({initiativeId})", prompts.initiativeValues(noTitle, { at: AT })), /needs \{initiative\} and this card has no value/);
  const noWaves = { id: "init_nowaves", title: "A card with no wave list", assistants: [] };
  assert.throws(() => prompts.fillTemplate("{initiative} has {waves} waves", prompts.initiativeValues(noWaves, { at: AT })), /needs \{waves\}/);
  assert.throws(() => prompts.fillTemplate("Just a sentence about nothing", prompts.initiativeValues(CARD_A, { at: AT })), /carries no placeholder/);
  assert.throws(() => prompts.fillTemplate("Sweep {initiative and more", prompts.initiativeValues(CARD_A, { at: AT })), /brace this panel cannot fill/);
  assert.throws(() => prompts.fillTemplate("   ", prompts.initiativeValues(CARD_A, { at: AT })), /template is empty/);
});

test("the route's placeholder list and the client's are one list", () => {
  assert.deepEqual([...PROMPT_PLACEHOLDERS], [...prompts.PLACEHOLDERS]);
});

// ---- 4. the chip a sheet opens on ------------------------------------------------------------------------------
test("the target defaults to the most open cards, then to the most recent card, then to the first assistant", () => {
  assert.equal(prompts.defaultTarget(CARD_A, ROSTER), "assistant-2", "2 queued, 1 running and 1 parked beat no open cards");
  const quiet = {
    ...CARD_A,
    assistants: [
      { ...CARD_A.assistants[0], counts: { queued: 0, running: 0, ready: 0, done: 9, parked: 0 } },
      CARD_A.assistants[1],
    ],
  };
  assert.equal(prompts.defaultTarget(quiet, ROSTER), "assistant-3", "with nothing open, the most recent card wins");
  const fresh = { id: "init_fresh", title: "A fresh initiative", waves: [], assistants: [] };
  assert.equal(prompts.defaultTarget(fresh, ROSTER), "assistant-1", "a card with no assistants still has the first assistant as its target");
  assert.equal(prompts.defaultTarget(fresh, []), "", "no roster, no target - and the sheet says so");
  assert.equal(prompts.openCardsOf(CARD_A.assistants[0]), 4);
  assert.equal(prompts.openCardsOf(CARD_A.assistants[1]), 0);
});

test("the chips show which assistant is selected BEFORE any press", () => {
  const html = prompts.targetChipsHtml({ roster: ROSTER, init: CARD_A, selected: "assistant-2" });
  assert.equal((html.match(/data-ip-target=/g) || []).length, 3, "every assistant the panel holds is offered");
  assert.match(html, /data-ip-target="assistant-2" aria-pressed="true"/);
  assert.match(html, /data-ip-target="assistant-3" aria-pressed="false"/);
  assert.ok(html.includes("4 open"), "the selected chip carries its open-card count");
  const sheet = prompts.popupHtml(SERVED, { initiative: CARD_A.title, roster: ROSTER, selected: "assistant-2", init: CARD_A });
  assert.match(sheet, /data-ip-selected="assistant-2"/, "the sheet records the target it would send to");
  assert.match(sheet, /data-ip-target-note>A press fills <b>Reviewer<\/b>/, "the foot names the target in words");
  assert.match(sheet, /data-ip-target="assistant-2" aria-pressed="true"/, "the preselected chip is pressed, not merely first");
});

// ---- 5. the press, both arms ------------------------------------------------------------------------------------
// The panel's send path for ONE assistant, faked at the questions the module asks it. `log` is the observable: what was
// written, through which door, and whether the queue's own removal was asked for.
function ioFor({ holds, queueOk = true, sendOk = true, entryAt = 41 } = {}) {
  const log = [];
  const held = [];
  let filled = "";
  const box = { id: "a-reply-box" };
  return {
    log,
    held,
    io: {
      who: "Reviewer",
      box: () => (log.push(["box"]), box),
      fill: (text, target) => {
        filled = text;
        log.push(["fill", text, target === box]);
      },
      offersQueue: () => (log.push(["offersQueue"]), holds),
      queued: () => held,
      queue: async () => {
        log.push(["queue"]);
        if (queueOk) held.push({ at: entryAt, text: filled, sending: false });
        return queueOk;
      },
      send: async () => (log.push(["send"]), sendOk),
      undo: (at) => (log.push(["undo", at]), "cancelled"),
    },
  };
}

// A page just big enough for the toast: the ids this module owns, an element that appends children, and the two
// listener slots the sheet binds on the document.
function fakeDocument() {
  const byId = new Map();
  const element = (tag) => {
    const node = {
      tagName: String(tag).toUpperCase(),
      id: "",
      className: "",
      textContent: "",
      title: "",
      type: "",
      disabled: false,
      dataset: {},
      style: {},
      children: [],
      parentNode: null,
      listeners: {},
      appendChild(child) {
        child.parentNode = node;
        node.children.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
      removeChild(child) {
        const i = node.children.indexOf(child);
        if (i >= 0) node.children.splice(i, 1);
        child.parentNode = null;
        if (child.id && byId.get(child.id) === child) byId.delete(child.id);
        return child;
      },
      setAttribute(k, v) {
        node[k] = v;
      },
      getAttribute(k) {
        return node[k] == null ? null : node[k];
      },
      addEventListener(k, fn) {
        (node.listeners[k] = node.listeners[k] || []).push(fn);
      },
      querySelectorAll() {
        return [];
      },
      contains() {
        return false;
      },
      focus() {},
    };
    return node;
  };
  const body = element("body");
  const head = element("head");
  return { body, head, byId, createElement: element, getElementById: (id) => byId.get(id) || null, addEventListener() {}, removeEventListener() {} };
}

async function withFakePage(fn) {
  const doc = fakeDocument();
  globalThis.document = doc;
  try {
    return await fn(doc);
  } finally {
    prompts.hideToast();
    delete globalThis.document;
  }
}

test("a busy thread queues the message and Undo removes that one entry", async () => {
  await withFakePage(async () => {
    const { io, log, held } = ioFor({ holds: true });
    const result = await prompts.press({ init: CARD_A, entry: entryFor("hygiene"), io, at: AT });
    assert.equal(result.mode, "queued");
    assert.equal(result.at, 41);
    assert.ok(result.text.includes("init_alpha") && result.text.includes("MERGED"), "the words are the filled prompt");
    assert.deepEqual(
      log.map((row) => row[0]),
      ["box", "fill", "offersQueue", "queue"],
      "the box is filled BEFORE the queue is asked, and nothing is sent down the send door",
    );
    assert.equal(log[1][1], result.text, "the box received exactly the message the result reports");
    assert.equal(log[1][2], true, "the words went into the box the panel named");

    const said = prompts.toastFor(result);
    assert.equal(said.undo, true, "a queued press is the one that may offer Undo");
    assert.match(said.text, /queued behind the live turn/);

    const el = prompts.announce(result, io);
    const undoBtn = el.children.find((c) => c.dataset && c.dataset.ipUndo === "1");
    assert.ok(undoBtn, "the toast draws an Undo control");
    assert.equal(undoBtn.textContent, "Undo");
    await undoBtn.listeners.click[0]();
    assert.deepEqual(log.at(-1), ["undo", 41], "Undo runs the queue's own removal on the entry the press created");
    assert.equal(held.length, 1, "no second queue and no second entry was invented");
  });
});

test("an idle thread sends, and the toast offers no Undo because a run cannot be unsent", async () => {
  await withFakePage(async () => {
    const { io, log } = ioFor({ holds: false });
    const result = await prompts.press({ init: CARD_B, entry: entryFor("cost"), io, at: AT });
    assert.equal(result.mode, "sent");
    assert.ok(result.text.includes("init_beta"), "the message names the card the press came from");
    assert.deepEqual(
      log.map((row) => row[0]),
      ["box", "fill", "offersQueue", "send"],
      "no queue door was used, because no Queue reply button was drawn for the card",
    );
    const said = prompts.toastFor(result);
    assert.equal(said.undo, false, "a started run is not undoable");
    assert.equal(said.text, "sent - a run has started");
    const el = prompts.announce(result, io);
    assert.equal(
      el.children.some((c) => c.dataset && c.dataset.ipUndo === "1"),
      false,
      "the sent toast draws NO Undo control",
    );
    assert.equal(
      el.children.some((c) => c.className === "ip-toast-text" && c.textContent === "sent - a run has started"),
      true,
    );
  });
});

test("the queue refusing the message is reported, and nothing claims it was queued", async () => {
  await withFakePage(async () => {
    const { io } = ioFor({ holds: true, queueOk: false });
    const result = await prompts.press({ init: CARD_A, entry: entryFor("resume"), io, at: AT });
    assert.equal(result.mode, "refused");
    assert.match(result.why, /queue did not take the message/);
    const said = prompts.toastFor(result);
    assert.equal(said.undo, false);
    assert.match(said.text, /^not sent: the queue did not take the message/);
    const el = prompts.announce(result, io);
    assert.equal(el.children.some((c) => c.dataset && c.dataset.ipUndo === "1"), false);
  });
});

test("a malformed template is refused at the press, and nothing is written into a box", async () => {
  await withFakePage(async () => {
    const { io, log } = ioFor({ holds: true });
    const broken = { ...entryFor("cleanup"), template: "Sweep {initiative} for {project} please" };
    const result = await prompts.press({ init: CARD_A, entry: broken, io, at: AT });
    assert.equal(result.mode, "refused");
    assert.match(result.why, /\{project\}/);
    assert.deepEqual(log, [], "the box was never asked for, so nothing was filled or sent");
    assert.match(prompts.toastFor(result).text, /^not sent: the template names \{project\}/);
  });
});

test("an assistant with no composer on screen is refused rather than half-sent", async () => {
  await withFakePage(async () => {
    const { io } = ioFor({ holds: true });
    const noBox = { ...io, box: () => null };
    const result = await prompts.press({ init: CARD_A, entry: entryFor("cleanup"), io: noBox, at: AT });
    assert.equal(result.mode, "refused");
    assert.match(result.why, /no composer on screen/);
  });
});

// ---- 6. the sheet ----------------------------------------------------------------------------------------------
test("the sheet lists every prompt from the served file, in its groups, and draws a broken one with its refusal", () => {
  const html = prompts.popupHtml(SERVED, { initiative: CARD_A.title, roster: ROSTER, selected: "assistant-2", init: CARD_A });
  for (const entry of SERVED.prompts) {
    assert.ok(html.includes(`data-ip-pick="${entry.id}"`), `${entry.id} is drawn`);
    assert.ok(html.includes(prompts.escapeHtml(entry.label)), `${entry.id}'s label is drawn`);
  }
  assert.equal((html.match(/data-ip-pick=/g) || []).length, 7, "exactly seven pressable entries");
  for (const group of ["Tidy up", "Resume", "Sweeps", "Cost"]) {
    assert.ok(html.includes(`>${group}<`), `the ${group} heading is drawn`);
  }
  assert.ok(html.includes("Prove the Okta callback through the VIP"), "the sheet names the card it belongs to");

  const withBroken = prompts.normalise({
    file: "a copy",
    prompts: [
      { id: "good", label: "Fine", group: "Sweeps", template: "About {initiative}" },
      { id: "bad", label: "Broken", group: "Sweeps", template: "About {project}" },
    ],
    problems: ["bad: names {project}, which is not a placeholder this panel fills"],
  });
  const brokenHtml = prompts.popupHtml(withBroken, { initiative: CARD_B.title, roster: ROSTER, selected: "assistant-2", init: CARD_B });
  assert.ok(brokenHtml.includes("is-broken"), "the broken entry is marked");
  assert.ok(brokenHtml.includes("refused: names {project}"), "the unfillable token is named on the entry itself");
  assert.ok(brokenHtml.includes("names {project}"), "the file's own problem sentence travels with the list");
});

// ---- 7. the read -----------------------------------------------------------------------------------------------
test("the client reads the served file once, and falls back to the static docs door once", async () => {
  prompts.reset();
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    if (url === PROMPTS_PATH) return { ok: true, status: 200, json: async () => ({ ...SERVED, via: PROMPTS_PATH }) };
    throw new Error(`unexpected ${url}`);
  };
  const first = await prompts.loadPrompts({ fetch: fakeFetch });
  const second = await prompts.loadPrompts({ fetch: fakeFetch });
  assert.equal(first.count, 7);
  assert.equal(second, first, "the second open is the same read, not a second request");
  assert.deepEqual(calls, [PROMPTS_PATH], "the route is asked once, and nothing else is");

  // A panel whose route is not there: the same bytes under docs/ answer, once, and the route's own refusal travels.
  prompts.reset();
  const fallbackCalls = [];
  const fallbackFetch = async (url) => {
    fallbackCalls.push(url);
    if (url === PROMPTS_PATH) return { ok: false, status: 404, json: async () => ({ error: "not found" }) };
    if (url === prompts.DATA_URL) return { ok: true, status: 200, json: async () => SERVED };
    throw new Error(`unexpected ${url}`);
  };
  const fell = await prompts.loadPrompts({ fetch: fallbackFetch });
  assert.equal(fell.count, 7);
  assert.equal(fell.via, prompts.DATA_URL);
  assert.match(fell.routeError, /HTTP 404/);
  assert.deepEqual(fallbackCalls, [PROMPTS_PATH, prompts.DATA_URL]);

  // Both doors down: a refusal that names both, so the sheet can say what happened.
  prompts.reset();
  const deadFetch = async (url) => ({ ok: false, status: 500, json: async () => ({ error: `no ${url}` }) });
  await assert.rejects(() => prompts.loadPrompts({ fetch: deadFetch }), /the prompts could not be read: .*HTTP 500.*and \/docs\/initiative-prompts\.json answered/);
  prompts.reset();
});

// ---- 8. the route ----------------------------------------------------------------------------------------------
test("the route answers the file and flags a broken entry instead of dropping it", async () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "wag-prompts-route-"));
  after(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const good = path.join(sandbox, "good.json");
  const broken = path.join(sandbox, "broken.json");
  const notJson = path.join(sandbox, "not-json.json");
  const answer = { prompts: SERVED.prompts.map((p) => ({ id: p.id, label: p.label, group: p.group, template: p.template })) };
  writeFileSync(good, JSON.stringify(answer, null, 2), "utf8");
  writeFileSync(
    broken,
    JSON.stringify({
      prompts: [
        { id: "sound", label: "Sound", group: "Sweeps", template: "About {initiative}" },
        { id: "typo", label: "Unknown token", group: "Sweeps", template: "About {project}" },
        { id: "noplace", label: "No placeholder", group: "Sweeps", template: "A sentence about nothing" },
        { id: "open", label: "Unclosed", group: "Sweeps", template: "About {initiative and more" },
        { id: "sound", label: "Twice", group: "Sweeps", template: "About {initiativeId}" },
      ],
    }),
    "utf8",
  );
  writeFileSync(notJson, "{ this is not json", "utf8");

  const goodRead = readPromptsDoc(good);
  assert.equal(goodRead.ok, true);
  assert.equal(goodRead.count, 7);
  assert.deepEqual(goodRead.problems, []);

  const brokenRead = readPromptsDoc(broken);
  assert.equal(brokenRead.ok, true, "a file with a broken entry is still a readable file");
  assert.equal(brokenRead.count, 5, "the broken entries are DRAWN, not dropped");
  const byId = (id) => brokenRead.prompts.find((p) => p.id === id);
  assert.equal(byId("sound").ok, false, "the duplicated id is a problem on both copies");
  assert.match(byId("typo").problems.join(" "), /names \{project\}/);
  assert.match(byId("noplace").problems.join(" "), /carries no placeholder/);
  assert.match(byId("open").problems.join(" "), /brace that does not close/);
  assert.equal(brokenRead.problems.length, 5, "one line per entry that cannot be filled - the duplicated id is a line on BOTH copies");

  const unreadable = readPromptsDoc(notJson);
  assert.equal(unreadable.ok, false);
  assert.match(unreadable.error, /is not JSON/);
  assert.deepEqual(unreadable.prompts, []);

  const missing = readPromptsDoc(path.join(sandbox, "not-there.json"));
  assert.equal(missing.ok, false);
  assert.match(missing.error, /could not be read/);

  assert.deepEqual(promptProblems({ id: "x", label: "y", group: "z", template: "About {waves} and {stamp}" }), []);
  assert.deepEqual(promptProblems(null), ["the entry is not an object"]);

  // The handler itself: the read, the refusal of a write, and `false` for another path (the mount table's contract).
  const runs = [];
  const sendJson = (res, status, body) => runs.push({ res, status, body });
  const handler = createInitiativePromptsRoutes({ file: good, sendJson });
  assert.equal(await handler({ method: "GET" }, {}, "/api/initiative-prompts", null), true);
  assert.equal(runs[0].status, 200);
  assert.equal(runs[0].body.count, 7);
  assert.equal(runs[0].body.file, good);
  assert.equal(await handler({ method: "POST" }, {}, PROMPTS_PATH, null), true);
  assert.equal(runs[1].status, 405);
  assert.match(runs[1].body.error, /only GET reads the prompts/);
  assert.equal(await handler({ method: "GET" }, {}, "/api/initiatives", null), false);
});

test("the route is mounted on a real panel and the shell loads the module before the panel script", async () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "wag-prompts-mount-"));
  after(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const panel = await boot({ dir: sandbox });
  after(() => panel.stop());
  const res = await fetch(`${panel.base}${PROMPTS_PATH}`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.count, 7);
  assert.equal(path.resolve(body.file), path.resolve(PROMPTS_FILE), "the panel reads this checkout's own file");
  assert.deepEqual(
    body.prompts.map((p) => p.id),
    SEEDED_IDS,
  );

  const shell = await (await fetch(`${panel.base}/`)).text();
  assert.ok(shell.includes("<script src=\"/initiative-prompts.js?v="), "the shell loads the module with the bundle's version");
  assert.ok(
    shell.indexOf("/initiative-prompts.js?v=") < shell.indexOf("/assistant.js?v="),
    "the module loads BEFORE assistant.js, which draws the button and hands it the send path",
  );
  // And the module the shell names really answers, so a mistyped tag would fail here rather than as a blank sheet.
  const module = await fetch(`${panel.base}/initiative-prompts.js`);
  assert.equal(module.status, 200);
  assert.match(await module.text(), /wtInitiativePrompts/);
});
