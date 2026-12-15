// THE CARD KEEPS ITS FOUR DIRECTIONS, AND GAINS ONE ROW BESIDE THEM.
//
// A clarify card ends a piece of work with four directions (Finish:, Deeper:, Route:, Ask:) and one answer that is not
// a direction (Doesn't matter, drawn last inside the choices). This file pins the third thing a reader can do: hand the
// card to the assistant that owns the asking run. The owner row is OUTSIDE `.tq-choices`, carries no answer value, is
// drawn on every live card including a free-text one, and is drawn disabled with its reason when it cannot be offered.
//
// Everything here is the SHIPPED renderer and the SHIPPED press path, sliced out of public/app.js the way
// test/clarify-no-preference.test.js and test/clarify-question-link.test.js slice them, so a later edit to the card
// breaks this file rather than a copy of it.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const page = async () => (await readFile(new URL("../public/app.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");

async function card(question, { live = true } = {}) {
  const source = await page();
  const dom = await readFile(new URL("../public/core/dom-format.js", import.meta.url), "utf8");
  const sourceText = [
    sliceBetween(dom, "const esc = (s) =>", "\n// A path as a card"),
    sliceBetween(dom, "const OUT_URL_RE", "\nfunction fmtBytes"),
    sliceBetween(source, "const browserName =", "function paintQLook"),
    sliceBetween(source, "function questionLinks(q) {", "function questionPrompt("),
    sliceBetween(source, "const RECOMMENDED_RE", "// ---- the question box's look (Settings > Display)"),
    sliceBetween(source, 'function questionPrompt(turn, copy = "")', '// "~49m left"'),
  ].join("\n");
  const build = new Function(
    "turnLive",
    "questionInFlight",
    "qLookState",
    "fmtLeft",
    "questionPicks",
    "questionDrafts",
    "questionBrowser",
    `${sourceText}\nreturn { questionPrompt, questionOwner };`,
  );
  const turn = {
    id: "turn-owner",
    thread: "wtgui-clarify-ask-owner-1",
    status: "running",
    questionDone: null,
    question,
  };
  return build(
    () => live,
    () => null,
    { typed: false },
    () => "10m",
    new Map(),
    new Map(),
    null,
  ).questionPrompt(turn);
}

const FOUR = ["Finish: land it (Recommended)", "Deeper: extend it", "Route: move it", "Ask: park it"];
const ready = (over = {}) => ({
  state: "ready",
  offered: true,
  assistantId: "assistant-2",
  name: "Assistant #2",
  kind: "assistant",
  why: "the assistant that owns the asking run decides",
  at: null,
  until: null,
  decidedBy: "",
  decidedWhy: "",
  line: "",
  ...over,
});
const question = (over = {}) => ({
  question: "Which summary do you want?",
  choices: FOUR,
  requestId: "p-1",
  multiSelect: false,
  ownerAsk: ready(),
  ...over,
});

test("the four directions are exactly as they were, and the owner row is not one of them", async () => {
  const html = await card(question());
  const block = /<div class="tq-choices[^"]*">([\s\S]*?)<\/div>/.exec(html);
  assert.ok(block, "the choices block is drawn");
  const values = [...block[1].matchAll(/data-qvalue="([^"]*)"/g)].map((m) => m[1].replace(/&#39;/g, "'"));
  assert.deepEqual(values, [...FOUR, "Doesn't matter"], "four directions, then the no-preference answer, unchanged");
  assert.doesNotMatch(block[1], /data-qowner/, "the owner control is not inside the choices");
  assert.match(html, /class="tq-owner-row/, "it is drawn as its own row");
  const blockAt = html.indexOf('class="tq-choices');
  const ownerAt = html.indexOf('class="tq-owner-row');
  assert.ok(ownerAt > blockAt, "it sits beside the directions, after them");
  assert.ok(!/<button[^>]*class="tq-owner[^"]*"[^>]*data-qvalue=/.test(html), "a press of it can never be an answer");
});

test("the row is on a free-text card too, which is the card with nothing to choose between", async () => {
  const html = await card(question({ choices: [], ownerAsk: ready({ name: "Assistant #3" }) }));
  assert.doesNotMatch(html, /class="tq-choices/, "no choices block is drawn");
  assert.match(html, /class="tq-owner-row/, "and the hand-off is still offered");
  assert.match(html, /Ask Assistant #3 to decide/);
});

test("a ready card offers the owner by name, with no sentence under it", async () => {
  const html = await card(question());
  assert.match(html, /data-qowner-action="ask"/);
  assert.match(html, /Ask Assistant #2 to decide/);
  assert.doesNotMatch(html, /data-qowner-line/, "a ready card says nothing under the button");
  assert.doesNotMatch(html, /disabled/, "the control is pressable");
  assert.match(html, /waiting on you/, "the head keeps its sentence until the press");
});

test("a card with an owner says who is deciding and keeps every reader control live", async () => {
  const html = await card(
    question({
      ownerAsk: ready({ state: "asked", until: 1_764_000_000_000, line: "Assistant #2 is deciding - back to you at 14:05" }),
    }),
  );
    assert.match(html, /Take it back/, "the button turns into the take-back");
  assert.match(html, /data-qowner-action="back"/);
  assert.match(html, /Assistant #2 is deciding - back to you at 14:05/);
  assert.match(html, /data-qanswer="turn-owner"/, "the directions are still answerable");
  assert.doesNotMatch(html, /data-qanswer="turn-owner"[^>]*disabled/, "and none of them is greyed while the owner decides");
  assert.doesNotMatch(html, /<div class="turn-question is-sending"/, "the card is not greyscaled as though it were sending an answer");
});

test("a returned card is the reader's again, and can be handed on again", async () => {
  const html = await card(
    question({ ownerAsk: ready({ state: "returned", line: "no answer from Assistant #2 - the card is yours again" }) }),
  );
  assert.match(html, /Ask Assistant #2 to decide/, "the ask control is back");
  assert.match(html, /data-qowner-action="ask"/);
  assert.match(html, /no answer from Assistant #2 - the card is yours again/);
  assert.match(html, /waiting on you/, "and the head is the reader's own again");
});

test("a control that cannot be offered is DRAWN, disabled, with its reason", async () => {
  const html = await card(
    question({
      ownerAsk: ready({
        offered: false,
        name: "",
        why: "an assistant's own card goes up to the director, and this board has no director",
        line: "an assistant's own card goes up to the director, and this board has no director",
      }),
    }),
  );
  assert.match(html, /class="tq-owner-row/, "the control is permanent, so it is drawn");
  assert.match(html, /Ask the owner to decide/);
  assert.match(html, /disabled/, "but it cannot be pressed");
  assert.match(html, /no director/, "and the reason is on the card");
});

test("a card from a build before this one draws no owner row and settles as it did", async () => {
  const html = await card(question({ ownerAsk: null }));
  assert.doesNotMatch(html, /tq-owner/, "no field, no row");
  assert.match(html, /class="tq-choices/, "the four directions are untouched");
  assert.match(html, /waiting on you/);
});

test("the press posts to the hand-off route, never to the answer route", async () => {
  const source = await page();
  const body = sliceBetween(source, "async function askOwnerQuestion(", "\nfunction landParkBlock");
  const calls = [];
  const apiFetch = async (url, opts) => {
    calls.push({ url, body: JSON.parse(opts.body) });
    return { ok: true, status: 200, json: async () => ({ ok: true, ownerAsk: { state: "asked" } }) };
  };
  const showBanner = () => {};
  const questionFlightKey = (turnId, requestId) => `${turnId}:${requestId || ""}`;
  const questionFlights = new Map();
  const build = new Function(
    "apiFetch",
    "showBanner",
    "questionFlightKey",
    "questionFlights",
    `${body}\nreturn { askOwnerQuestion };`,
  );
  const fn = build(apiFetch, showBanner, questionFlightKey, questionFlights).askOwnerQuestion;

  await fn("turn-owner", "p-1", "ask");
  assert.deepEqual(calls[0], {
    url: "/api/jobs/ask-owner",
    body: { id: "turn-owner", requestId: "p-1", action: "ask" },
  });
  assert.notEqual(calls[0].url, "/api/jobs/answer", "the press is not an answer");

  await fn("turn-owner", "p-1", "back");
  assert.deepEqual(calls[1].body, { id: "turn-owner", requestId: "p-1", action: "back" });
});

test("the press is taken at release, before the answer handler", async () => {
  const source = await page();
  const handler = sliceBetween(source, 'document.addEventListener("pointerup"', '// Cancel/Delete on a worktree confirmation');
  const ownerAt = handler.indexOf('closest("[data-qowner]")');
  const answerAt = handler.indexOf('closest("[data-qanswer]")');
  assert.ok(ownerAt > 0, "the owner control is claimed by the same release listener");
  assert.ok(ownerAt < answerAt, "and it is claimed BEFORE the answer handler, because it is not an answer");
  assert.match(handler, /askOwnerQuestion\(qOwner\.dataset\.qowner, qOwner\.dataset\.qrequest, qOwner\.dataset\.qownerAction\)/);
});
