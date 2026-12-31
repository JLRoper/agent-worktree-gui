// THE PARKED CARD'S THREE PRESSES (queue row 1791).
//
// PR #1813 (v3.91.0) filed ONE card at level `alert` on Assistant #1's page listing every row parked on a person or a
// permission, and every action on that card already knew the exact queue write it means: `leave parked` writes
// nothing, `unpark` is `{action: "state", state: "queued"}` and `drop` is `{action: "delete"}`. What it did not have
// was a surface - the reader read the card in the alerts pane and then walked to the Queue tab to act. This file is
// the contract for the surface that closed that gap (public/assistant/parked-offer.js, drawn by public/assistant.js's
// alerts pane):
//
//   1. THE THREE ANSWERS ARE DRAWN BESIDE THE CARD, in the card's own order, with the card's own labels. Nothing is
//      invented and nothing is reordered: `leave parked` is first because it is the answer that writes nothing,
//      `drop` is last and is marked destructive, and no fourth answer exists on this surface.
//   2. EACH PRESS POSTS THE WRITE THE CARD FILED WITH IT, to the queue that holds the row, and the state it reports
//      is the state the QUEUE's own answer carried - never a local guess.
//   3. `leave parked` POSTS NOTHING and says so in the card's own text.
//   4. A SECOND IDENTICAL PRESS WRITES NOTHING and says the row already reads that state, so nothing is doubled: the
//      press reads the row first and only writes when the row is not already where the action would put it.
//   5. `drop` deletes a row's RECORD, so its first press only asks; the second press is the one that writes.
//   6. NOTHING ON THIS SURFACE NAMES THE PERSON A ROW WAITS ON: the whole posted payload and the rendered card are
//      matched for `@`, `mail`, `jira`, `github`, `comment` and `mention`, and the match is empty - printed by this
//      file's own run.
//
// THE ALERT UNDER TEST IS THE SERVER'S OWN. A real Assistant (`lib/assistant.js` `fileParkedCard`) files the card from
// a real offer (`lib/idle-queue.js` `offerOf` and `parkedCard`), and the pane is drawn from the record that Assistant
// then holds - so the fixture is the shape the page is actually handed, `rows` included.
//
// THE TRANSPORT IS A STAND-IN FOR THE ROUTE, and it is the route's own semantics: `queueMutate`'s `state` write moves
// the row and clears the hold a park left, its `delete` removes the row, and both answer with the queue view the real
// route answers with (`routes/assistant-queue.js`). What is asserted is the request the press makes, not the stub's
// arithmetic: the browser half (tools/verify-parked-card-press.mjs) presses the same card against a booted panel.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ASSISTANT_THREAD, Assistant } from "../lib/assistant.js";
import { PRIMARY_ASSISTANT, threadFor } from "../lib/assistants.js";
import { offerOf, parkedCard } from "../lib/idle-queue.js";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const T0 = Date.parse("2026-12-31T10:00:00.000Z");
const iso = (ms = 0) => new Date(T0 + ms).toISOString();
const THREE = [
  { id: "assistant-1", name: "Assistant #1", threadId: ASSISTANT_THREAD, rules: [] },
  { id: "assistant-2", name: "Assistant #2", threadId: threadFor("assistant-2"), rules: [] },
  { id: "assistant-3", name: "Assistant #3", threadId: threadFor("assistant-3"), rules: [] },
];

// ---- the card the panel files -------------------------------------------------------------------------------------

// One parked row, in the queue's own shape. The title carries nothing that could look like a ping: the row is about
// publishing a branch, and the person it waits on is named nowhere.
const ROW = {
  id: 1801,
  title: "publish the branch and report the head",
  state: "parked",
  reason: "parked: the reader has to say whether this goes out today",
  hold: { kind: "manual", value: "the reader", since: iso(-14 * 60_000) },
  createdAt: iso(-3 * 60 * 60_000),
  files: [],
};

async function filedCard(t, { row = ROW, assistantId = "assistant-1" } = {}) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-parked-press-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const assistantFile = path.join(dir, "assistant.json");
  await writeFile(assistantFile, JSON.stringify({ version: 2, settings: {}, notes: "", rules: [], watches: [], alerts: [], journal: [] }));
  const assistant = new Assistant({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile },
    jobs: { list: () => [], get: () => null, firstOfThread: () => null },
    getProjects: () => [],
    onLog: () => {},
  });
  // The watchdog's own two steps: the offer from the row, the card from the offer.
  const card = parkedCard({ offers: [offerOf(row, { assistantId, now: T0 })], now: T0 });
  assert.ok(card, "the offer produced a card");
  const filed = assistant.fileParkedCard(card);
  const record = assistant.state().alerts.find((a) => a.id === filed.card.id);
  assert.ok(record, "the card is on the page's own alerts");
  return { card, record, assistant };
}

// ---- the pane, drawn from its shipped bytes -----------------------------------------------------------------------

const paneSrc = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const moduleSrc = readFileSync(new URL("../public/assistant/parked-offer.js", import.meta.url), "utf8");
const REGION = sliceBetween(paneSrc, "// ---- what arrives from the server", "// ---- the watchlist lives in public/assistant/watches.js", "public/assistant.js");
const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const sessionById = (id) => THREE.find((a) => a.id === String(id || "")) || null;
const assistantIds = () => THREE.map((a) => a.id);
const paneIdFor = (id, sub) => (id === PRIMARY_ASSISTANT ? `as-${sub}` : `as-${sub}-${String(id).replace(/^assistant-/, "")}`);
const el = () => ({ innerHTML: "", textContent: "", hidden: false, title: "", className: "", dataset: {}, classList: { toggle() {} }, querySelectorAll: () => [] });

// The module, at its own page path, over the stand-in transport.
function loadModule({ queues = {}, onPost = null, posted = [] } = {}) {
  const tasksOf = (id) => (queues[id] = Array.isArray(queues[id]) ? queues[id] : []);
  const answer = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
  const apiFetch = async (url) => {
    const u = new URL(String(url), "http://panel.test");
    if (u.pathname !== "/api/assistant/queue") return answer(404, { error: `no route under test answers ${u.pathname}` });
    const id = String(u.searchParams.get("assistantId") || "");
    const rowId = Number(u.searchParams.get("row") || 0);
    const hit = tasksOf(id).find((r) => Number(r.id) === rowId) || null;
    return hit ? answer(200, { queue: { assistantId: id, tasks: [hit] }, row: rowId }) : answer(404, { error: `no task #${rowId} in ${id}'s queue` });
  };
  // The route's own two writes (routes/assistant-queue.js -> lib/assistant/queue-ops.js `queueMutate`).
  const asPost = async (route, body) => {
    posted.push({ route, body, at: iso(posted.length) });
    if (onPost) onPost(body, posted);
    const list = tasksOf(body.assistantId);
    const i = list.findIndex((r) => Number(r.id) === Number(body.id));
    if (i < 0) throw new Error(`no task #${body.id} in ${body.assistantId}'s queue`);
    let task = list[i];
    if (String(body.action) === "delete") {
      list.splice(i, 1);
    } else if (String(body.action) === "state") {
      task = { ...task, state: String(body.state), hold: String(body.state) === "queued" ? null : task.hold, reason: String(body.reason || "") };
      list[i] = task;
    }
    return { ok: true, action: body.action, task, queue: { assistantId: body.assistantId, tasks: list }, assistant: { alerts: [] } };
  };
  const api = new Function(
    "window",
    "apiFetch",
    "asPost",
    `${moduleSrc}
return window.WMApp.parkedOffer({ esc: (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"), apiFetch, asPost });`,
  )({ WMApp: {} }, apiFetch, asPost);
  return api;
}

// The alerts pane, at its shipped region, over a stub host per assistant.
function loadPane({ alerts, who = PRIMARY_ASSISTANT, module: mod }) {
  const hosts = new Map();
  for (const id of ["assistant-1", "assistant-2", "assistant-3"]) hosts.set(`as-alerts${id === "assistant-1" ? "" : `-${id.replace(/^assistant-/, "")}`}`, el());
  for (const id of ["btn-assistant", "assistant-spawn-badge", "spawn-strip"]) hosts.set(id, el());
  const state = {
    assistant: { alerts, watches: [], settings: { seconds: 5 }, spawnCards: { open: 0, unstarted: 0, nextDueAt: null, byAssistant: {} } },
    assistantThread: ASSISTANT_THREAD,
    assistantView: { assistant: who, subTab: "alerts" },
  };
  const values = {
    state,
    as$: (id) => hosts.get(id) || null,
    esc,
    fmtDur: (n) => `${n}ms`,
    conversations: () => [],
    sessionById,
    assistantIds,
    FIRST_ASSISTANT: PRIMARY_ASSISTANT,
    SPAWN_WATCH_MS: 120_000,
    waited: (n) => `${n}ms`,
    oneLine: (s, n = 90) => String(s ?? "").slice(0, n),
    parkedPicks: new Map(),
    stripRecommended: (c) => String(c),
    hostFor: (id, sub) => hosts.get(paneIdFor(id, sub)) || null,
    paneIdFor,
    frameSessionId: () => state.assistantView.assistant,
    isParkedOffer: mod.isParkedOffer,
    parkedOfferActions: mod.parkedOfferActions,
    // The page's own state accessor (bug #23): the region reads the reader's state through it, so this harness answers
    // the pane's own object.
    assistantStateHome: () => state,
  };
  const names = Object.keys(values);
  const api = new Function(...names, `${REGION}\nreturn { renderAssistantAlerts };`)(...names.map((n) => values[n]));
  return {
    api,
    state,
    pane: (id = who) => hosts.get(paneIdFor(id, "alerts")),
    render: (id = who) => {
      api.renderAssistantAlerts(true, id);
      return hosts.get(paneIdFor(id, "alerts")).innerHTML;
    },
  };
}

// The three presses, read out of the RENDERED card rather than out of the source: a button surface is judged by the
// buttons it draws.
function buttonsIn(html) {
  const out = [];
  const re = /<button type="button" data-as-parkedact="([^"]*)" data-id="([^"]*)"( data-destructive="true")? title="([^"]*)">([^<]*)<\/button>/g;
  let m;
  while ((m = re.exec(html))) {
    out.push({ value: unesc(m[1]), id: unesc(m[2]), destructive: Boolean(m[3]), title: unesc(m[4]), label: unesc(m[5]) });
  }
  return out;
}
const unesc = (s) =>
  String(s)
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
const textIn = (html) => unesc(String(html).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
const saidIn = (html) => {
  const m = /data-as-offer-said="[^"]*">([^<]*)</.exec(String(html));
  return m ? unesc(m[1]) : null;
};

// ---- 1. the three answers, drawn beside the card --------------------------------------------------------------

test("the card's three answers are drawn beside it, in the card's own order, with the card's own labels", async (t) => {
  const { card, record } = await filedCard(t);
  const mod = loadModule({ queues: { "assistant-1": [{ ...ROW }] } });
  const pane = loadPane({ alerts: [record], module: mod });
  const html = pane.render();

  const buttons = buttonsIn(html);
  assert.deepEqual(buttons.map((b) => b.value), ["leave parked", "unpark", "drop"], "the card's own three values, in its own order");
  assert.deepEqual(
    buttons.map((b) => b.label),
    card.choices.map((c) => c.label),
    "the labels are the card's own words, exactly as filed",
  );
  assert.equal(buttons[0].label, "leave parked - it stays as it is and nothing runs", "the first answer is the one that writes nothing");
  assert.equal(buttons[2].label, "drop - delete the row from the queue", "drop is drawn last");
  assert.deepEqual(buttons.map((b) => b.destructive), [false, false, true], "only drop is marked destructive");
  assert.equal(buttons.length, 3, "three answers and no fourth");
  assert.match(buttons[0].title, /writes nothing/, "the safe answer says it writes nothing, before the press");
  assert.match(buttons[2].title, /first press only asks/, "and drop says a press only asks");
  // The row the answers are about is drawn on the card beside them.
  assert.match(textIn(html), /#1801 \(assistant-1\) publish the branch and report the head - parked on a person/);
  assert.equal(saidIn(html), "", "nothing has been pressed yet, so the card carries no answer");
});

test("a card whose choices are a parked question's is not this surface, and a card with no write on any choice draws nothing", async (t) => {
  const { record } = await filedCard(t);
  const mod = loadModule({ queues: { "assistant-1": [{ ...ROW }] } });
  // A parked question: `parked: true` and string choices. It must not grow three queue presses.
  const question = { ...record, id: "q1", parked: true, rows: [], choices: ["Yes", "No"] };
  const pane = loadPane({ alerts: [question], module: mod });
  assert.deepEqual(buttonsIn(pane.render()), [], "a parked question draws its own choices, not this card's");
  // An offer whose choices carry no write is not one either: the surface adds no write of its own.
  const noWrite = { ...record, id: "x1", choices: [{ value: "unpark", label: "unpark" }, { value: "drop", label: "drop" }] };
  const pane2 = loadPane({ alerts: [noWrite], module: mod });
  assert.deepEqual(buttonsIn(pane2.render()), [], "a choice with no write is not a press this surface can post");
});

// ---- 2. unpark: the write the card names, read back from the queue ----------------------------------------------

test("a press of unpark writes the row to queued and quotes the queue's own state back, before and after", async (t) => {
  const { record } = await filedCard(t);
  const queues = { "assistant-1": [{ ...ROW }] };
  const posted = [];
  const mod = loadModule({ queues, posted });
  const pane = loadPane({ alerts: [record], module: mod });

  const before = pane.render();
  assert.match(textIn(before), /parked on a person/, "before the press the card reads parked");
  assert.equal(queues["assistant-1"][0].state, "parked", "and so does the queue");

  const answer = await mod.press(record, "unpark");
  assert.equal(posted.length, 1, "one press, one write");
  assert.deepEqual(
    { route: posted[0].route, action: posted[0].body.action, state: posted[0].body.state, id: posted[0].body.id, assistantId: posted[0].body.assistantId },
    { route: "/api/assistant/queue", action: "state", state: "queued", id: ROW.id, assistantId: "assistant-1" },
    "the write is the one the card filed with `unpark`",
  );
  assert.match(posted[0].body.reason, /unparked by hand/, "and the row's reason records the reader's decision");
  assert.equal(queues["assistant-1"][0].state, "queued", "the queue's own state moved");
  assert.equal(queues["assistant-1"][0].hold, null, "and the hold the park left is gone with it");
  assert.match(answer, /#1801 \(assistant-1\) was parked and the queue now reads queued/, "the card's answer quotes the queue, not a guess");

  const after = pane.render();
  assert.match(saidIn(after), /was parked and the queue now reads queued/, "the card's own text carries the answer after the repaint");
});

// ---- 3. leave parked writes nothing ---------------------------------------------------------------------------

test("a press of leave parked posts nothing at all and says so in the card's own text", async (t) => {
  const { record } = await filedCard(t);
  const queues = { "assistant-1": [{ ...ROW }] };
  const posted = [];
  const mod = loadModule({ queues, posted });
  const pane = loadPane({ alerts: [record], module: mod });

  const answer = await mod.press(record, "leave parked");
  assert.equal(posted.length, 0, "no request was made: leave parked is the answer that writes nothing");
  assert.equal(queues["assistant-1"][0].state, "parked", "the row is exactly where it was");
  assert.match(answer, /^leave parked: nothing was written/, "and the card says so, first");
  assert.match(answer, /#1801 \(assistant-1\) stays parked/, "naming the row it left alone");
  assert.match(saidIn(pane.render()), /nothing was written/, "the sentence is in the card, not only in the return value");
});

// ---- 4. a second identical press does not double anything -----------------------------------------------------

test("a second press of unpark writes nothing and answers that the row already reads queued", async (t) => {
  const { record } = await filedCard(t);
  const queues = { "assistant-1": [{ ...ROW }] };
  const posted = [];
  const mod = loadModule({ queues, posted });

  const first = await mod.press(record, "unpark");
  const second = await mod.press(record, "unpark");
  assert.equal(posted.length, 1, "the second press posted nothing: the row was already where the action would put it");
  assert.match(first, /the queue now reads queued/);
  assert.match(second, /^nothing was written: #1801 \(assistant-1\) already reads queued/, "the same press, answered with the same state");
  assert.match(second, /no second row was created/, "and it says the row was not doubled");
  assert.equal(queues["assistant-1"].length, 1, "the queue still holds exactly one row");
  assert.equal(queues["assistant-1"][0].id, ROW.id);
  assert.equal(queues["assistant-1"][0].state, "queued");
  assert.match(saidIn(loadPane({ alerts: [record], module: mod }).render()), /already reads queued/, "and the card shows the second press's answer");
});

// ---- 5. drop asks once, then deletes --------------------------------------------------------------------------

test("drop asks on its first press and deletes the record on the second, and a third press asks again", async (t) => {
  const { record } = await filedCard(t);
  const queues = { "assistant-1": [{ ...ROW }] };
  const posted = [];
  const mod = loadModule({ queues, posted });

  const asked = await mod.press(record, "drop");
  assert.equal(posted.length, 0, "the first press writes nothing: a record cannot be brought back");
  assert.match(asked, /^drop was asked and nothing was deleted/, "and says what the second press would delete");
  assert.match(asked, /#1801 \(assistant-1\)/, "naming the row");

  const gone = await mod.press(record, "drop");
  assert.equal(posted.length, 1, "the second press is the one that writes");
  assert.deepEqual({ action: posted[0].body.action, id: posted[0].body.id }, { action: "delete", id: ROW.id }, "the write the card filed with drop");
  assert.equal(queues["assistant-1"].length, 0, "the row's record is gone");
  assert.match(gone, /^drop deleted the row/, "and the card says what it deleted");
  assert.match(gone, /no longer lists it/, "quoting the queue's own answer");

  const again = await mod.press(record, "drop");
  assert.equal(posted.length, 1, "a third press writes nothing: the ask is spent, and the row is not there");
  assert.match(again, /^nothing was written: #1801 \(assistant-1\) is not in that queue any more, so there is nothing to drop/, "it answers with the queue's own emptiness rather than deleting on a stale ask");
});

// ---- 6. the no-ping rule, over the payload and the rendering --------------------------------------------------

test("nothing on this surface names the person a row waits on: the no-ping match is empty over payload and rendering", async (t) => {
  const { record } = await filedCard(t);
  const queues = { "assistant-1": [{ ...ROW }] };
  const posted = [];
  const mod = loadModule({ queues, posted });
  const pane = loadPane({ alerts: [record], module: mod });

  const before = pane.render();
  await mod.press(record, "leave parked");
  await mod.press(record, "unpark");
  const after = pane.render();
  await mod.press(record, "drop");
  await mod.press(record, "drop");
  const last = pane.render();

  // @, mail, jira, github, comment and mention: the six words the rule is about, in one match.
  const NO_PING = /@|mail|jira|github|comment|mention/i;
  const payload = JSON.stringify(posted);
  const rendering = textIn(before) + " " + textIn(after) + " " + textIn(last);
  const html = before + after + last;
  const hits = { payload: NO_PING.exec(payload), rendering: NO_PING.exec(rendering), html: NO_PING.exec(html) };
  assert.deepEqual(hits, { payload: null, rendering: null, html: null }, `the no-ping match is empty over both: ${JSON.stringify(hits)}`);
  // What it says instead is who owns the decision, not who owes it: the blocker is a class, and the only sentence the
  // press writes into the queue is the same class plus the state the row was in.
  assert.match(rendering, /parked on a person or a permission/, "the blocker is a class, never a name");
  assert.match(payload, /it had been parked on a person/, "and the posted reason says the same");
  assert.deepEqual([...new Set(posted.map((p) => p.route))], ["/api/assistant/queue"], "every posted request is the queue's own route");
});
