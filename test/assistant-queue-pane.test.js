// The Queue sub-tab's PANE — what a reader sees when there is nothing to list, and what a paint is allowed to spend.
//
// The pane has four states and one rule about requests. The states, in the order the painter decides them:
//
//   error    the read failed (or the file could not be parsed) — the reason and a Retry, never a spinner;
//   missing  state/assistants/<id>/queue.json does not exist yet (`found: false`) — "no queue yet — Add task
//            creates it", because "(empty)" and "no file" are different facts and only one of them is a bug;
//   loading  a read is in flight and there is nothing cached yet — "reading its queue…";
//   ready    rows, or "(empty — this assistant is carrying nothing)".
//
// The rule is single-flight: a paint may ask for a read, and only ONE read per assistant may be in flight. The defect
// this pins is the spinner that never stopped — `loadQueue`'s `.finally()` repainted with `force = true`, a forced
// repaint calls `loadQueue` again, and every superseded answer was then dropped by the sequence guard, so the pane
// read "reading its queue…" for as long as the tab was open. A read's own completion must repaint WITHOUT force.
//
// The add form is the third thing here: no owner picker. A task is created into the assistant whose page it is, and
// the only way work changes hands is the explicit Move control on an existing row (pinned in assistant-queue-ui).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { queueCardsSource, sliceRegions } from "../tools/panel-testkit.mjs";

const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const cards = queueCardsSource(); // public/queue-cards.js and its cuts, in page order
const region = sliceRegions(cards, "the queue sub-tab");

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const reply = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const QUEUE_FILE = "C:/panel/state/assistants/assistant-1/queue.json";
const view = (extra = {}) => ({
  assistantId: "assistant-1",
  name: "Assistant #1",
  thread: "panel-assistant-1",
  file: QUEUE_FILE,
  found: true,
  error: null,
  tasks: [],
  counts: {},
  digest: [],
  ...extra,
});

// The page's own region, run against the six things it asks of the page: a host per pane, the tab record, the fetch,
// and three no-ops. `queueInflight` is returned so a test can await the read a paint started instead of guessing at a
// timer — the same map the painter's single-flight guard reads.
function pane({ read, post = async () => ({}), onErr = () => {} }) {
  const hosts = new Map();
  const calls = [];
  const state = { assistant: { assistantId: "assistant-1" }, assistantView: { subTab: "queue", assistant: "assistant-1" } };
  const hostFor = (id) => {
    if (!hosts.has(id)) hosts.set(id, { id, innerHTML: "" });
    return hosts.get(id);
  };
  // `/api/jobs` is answered here and kept out of `calls`: the queue painter asks for the agents' own statuses on its
  // own clock, and every count in this file is about the QUEUE reads the cache gate is responsible for. `jobCalls`
  // is what the run-status read is judged by instead.
  const jobCalls = [];
  const apiFetch = (url) => {
    if (String(url).startsWith("/api/jobs")) {
      jobCalls.push(url);
      return Promise.resolve(reply({ jobs: [] }));
    }
    calls.push(url);
    return read(url);
  };
  const api = new Function(
    "esc",
    "assistantIds",
    "sessionById",
    "assistantThreadName",
    "hostFor",
    "paneIdFor",
    "typingInside",
    "state",
    "apiFetch",
    "applyAssistant",
    "setErr",
    "asPost",
    "as$",
    "activeSessionId",
    "isAssistant",
    `${region}
return { renderAssistantQueue, loadQueue, queueAct, queuePaneState, queueStateHtml, queueCache, queueInflight, queueJobs, queueShown, queueWindowOf, queueWindowIds, queueWindowRows, queueSorted, queueMoreHtml, queueCatalogue, queuePipelineOffering, queueStageMap, fillQueueStages };`,
  )(
    esc,
    () => ["assistant-1", "assistant-2"],
    // The page's own session record: the server's `assistants[]` row when a test set one - that is where `queueStamp`
    // lives - and the bare id/name otherwise, which is the page's own fallback for a payload with no list.
    (id) =>
      (Array.isArray(state.assistant?.assistants) ? state.assistant.assistants.find((x) => x.id === String(id)) : null) ||
      { id, name: id === "assistant-1" ? "Assistant #1" : "Assistant #2" },
    (t) => t,
    hostFor,
    (id, kind) => `as-${id}-${kind}`,
    () => false,
    state,
    apiFetch,
    () => {},
    onErr,
    post,
    () => null,
    () => "assistant-1",
    (id) => ["assistant-1", "assistant-2"].includes(String(id)),
  );
  return { api, calls, jobCalls, state, host: (id = "assistant-1") => hostFor(id) };
}

test("a queue file that does not exist yet draws its own empty state, and the spinner stops", async () => {
  const { api, calls, host } = pane({ read: async () => reply({ queue: view({ found: false }), assistant: {} }) });
  api.renderAssistantQueue("assistant-1", true);
  assert.match(host().innerHTML, /reading its queue…/, "the first paint says it is reading");
  await api.queueInflight.get("assistant-1");
  const html = host().innerHTML;
  assert.doesNotMatch(html, /reading its queue…/, "the answer clears the spinner");
  assert.match(html, /no queue yet — <b>Add task<\/b> creates it/, "an absent store gets its own sentence, not an empty list");
  assert.match(html, /as-qstate-1/, "in the pane's own state slot");
  assert.match(html, new RegExp(QUEUE_FILE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "and it names the file that will be created");
  assert.equal(calls.length, 1, "one read, for the one paint that asked");
  assert.equal(api.queueCache.get("assistant-1").loading, false, "and the cache is not left reading");
});

test("the pane counts a dropped row apart from done, and draws its word and reason (queue row 1780)", async () => {
  const abandoned = {
    id: 2,
    title: "the copy nobody will finish",
    state: "abandoned",
    owner: "assistant-1",
    files: [],
    abandoned: { reason: "the branch was rebuilt as #43", at: "2026-12-31T09:00:00.000Z", by: "reader" },
  };
  const { api, host } = pane({
    read: async () =>
      reply({
        queue: view({
          tasks: [{ id: 1, title: "landed", state: "done", owner: "assistant-1", files: [] }, abandoned],
          counts: { total: 2, done: 1, abandoned: 1 },
        }),
        assistant: {},
      }),
  });
  api.renderAssistantQueue("assistant-1", true);
  await api.queueInflight.get("assistant-1");
  const html = host().innerHTML;
  assert.match(html, /· 1 done · 1 abandoned/, "the counts line says the sixth close by name, beside done");
  assert.match(html, /class="as-task-state is-abandoned"/, "the row wears its own word");
  assert.match(html, /abandoned - the branch was rebuilt as #43/, "and the reason the door required is on the card");
  assert.doesNotMatch(html, />queued<\/span>/, "nothing in the painted pane calls the dropped row queued");
});

test("a queue with no dropped row reads exactly as it did, with no abandoned segment (queue row 1780)", async () => {
  const { api, host } = pane({
    read: async () =>
      reply({
        queue: view({
          tasks: [{ id: 1, title: "waiting", state: "queued", owner: "assistant-1", files: [] }],
          counts: { total: 1, queued: 1 },
        }),
        assistant: {},
      }),
  });
  api.renderAssistantQueue("assistant-1", true);
  await api.queueInflight.get("assistant-1");
  const html = host().innerHTML;
  assert.equal(html.includes("abandoned"), false, "an ordinary pane says nothing about a state it does not hold");
  assert.match(html, /class="as-task-state is-queued"/, "and the queued row draws as it always did");
});

test("three forced paints start ONE read, and the read's own repaint starts none", async () => {
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const { api, calls, host } = pane({
    read: async () => {
      await gate;
      return reply({ queue: view({ tasks: [{ id: 1, title: "carry it", state: "queued", owner: "assistant-1", files: [] }], counts: { queued: 1 } }), assistant: {} });
    },
  });
  api.renderAssistantQueue("assistant-1", true);
  api.renderAssistantQueue("assistant-1", true);
  api.renderAssistantQueue("assistant-1", true);
  assert.equal(calls.length, 1, "a paint that lands while a read is in flight joins it");
  release();
  await api.queueInflight.get("assistant-1");
  assert.equal(calls.length, 1, "the read's own repaint does not re-arm the read that just finished");
  for (let i = 0; i < 5; i += 1) api.renderAssistantQueue("assistant-1");
  assert.equal(calls.length, 1, "and neither do the board's polls, once the answer is cached");
  assert.match(host().innerHTML, /#1<\/b>/, "the row the answer brought is on the pane");
});

test("a read for one assistant does not stand in for another's", async () => {
  let release;
  const gate = new Promise((r) => {
    release = r;
  });
  const { api, calls, host } = pane({
    read: async (url) => {
      if (url.includes("assistant-1")) await gate;
      const id = url.includes("assistant-2") ? "assistant-2" : "assistant-1";
      return reply({ queue: view({ assistantId: id, found: false, file: `C:/panel/state/assistants/${id}/queue.json` }), assistant: {} });
    },
  });
  api.renderAssistantQueue("assistant-1", true);
  api.renderAssistantQueue("assistant-2", true);
  assert.equal(calls.length, 2, "two assistants, two reads — the guard is per id");
  release();
  await Promise.all([api.queueInflight.get("assistant-1"), api.queueInflight.get("assistant-2")]);
  assert.match(host("assistant-2").innerHTML, /assistant-2\/queue.json/, "#2's pane is painted from #2's answer");
});

test("a read that fails draws the error and a Retry, not a spinner that never ends", async () => {
  const { api, calls, host } = pane({
    read: async () => {
      throw new Error("HTTP 500");
    },
  });
  api.renderAssistantQueue("assistant-1", true);
  await api.queueInflight.get("assistant-1");
  const html = host().innerHTML;
  assert.doesNotMatch(html, /reading its queue…/, "the failure is a state, not a spinner");
  assert.match(html, /could not read its queue — HTTP 500/, "and it says what failed");
  assert.match(html, /data-as-qact="reload"[^>]*>Retry</, "with the Retry the reader presses to try again");
  assert.equal(calls.length, 1, "a failed read does not re-arm itself either");
});

test("a queue file that is there but unparseable reads as an error, not as an empty queue", async () => {
  const { api, host } = pane({ read: async () => reply({ queue: view({ found: false, error: "Unexpected token < in JSON" }), assistant: {} }) });
  api.renderAssistantQueue("assistant-1", true);
  await api.queueInflight.get("assistant-1");
  assert.match(host().innerHTML, /could not read its queue — Unexpected token/);
  assert.match(host().innerHTML, />Retry</);
});

test("the add form has no owner picker: a task is created into the assistant whose page it is", async () => {
  const { api, host } = pane({ read: async () => reply({ queue: view(), assistant: {} }) });
  api.renderAssistantQueue("assistant-1", true);
  const html = host().innerHTML;
  assert.doesNotMatch(html, /as-qowner/, "no owner select on the add form");
  assert.doesNotMatch(html, /<label[^>]*>\s*owner\b/, "and no owner label either");
  assert.match(html, /data-as-qact="add"/, "Add task is still the one control that creates a task");
  assert.match(html, /files work into THIS assistant's queue/, "the help says where the work goes");
  assert.match(html, /<dt>Move<\/dt><dd>the control on an existing row/, "and that moving work is the explicit action on a task");
  // A handler that still read a control the pane no longer draws would throw on the first press, so the page must not
  // name the picker at all.
  assert.doesNotMatch(assistant, /as-qowner/, "nothing in the page still looks for the owner picker");
  assert.match(assistant, /owner: own,/, "and the add sends the page's own assistant as the owner");
});

// THE ADD FORM TAKES A PIPELINE AND A STAGE IN ONE ACT (row 877). The API always could `add` and `pipeline` separately;
// what was missing was the form, and a stage the chosen pipeline does not hold is the one thing a picker must not be able
// to offer. The pane is driven here without a DOM, so the three states of the pipeline picker are read as markup:
//   - not read yet: both pickers are drawn and DISABLED, saying why, never an empty list that reads as "no pipelines";
//   - the catalogue's answer: one option per pipeline, the stage map riding on the select for the change handler, and
//     the stage picker waiting for a pipeline;
//   - a refused catalogue: the loader's own sentence, printed, and nothing to pick.
test("the add form takes a pipeline and a stage in the same act, drawn from the catalogue", async () => {
  const { api, host } = pane({ read: async () => reply({ queue: view(), assistant: {} }) });
  api.renderAssistantQueue("assistant-1", true);
  await api.queueInflight.get("assistant-1");
  let html = host().innerHTML;
  assert.match(html, /id="as-qpipeline-1"/, "the form draws a pipeline picker");
  assert.match(html, /id="as-qstage-1"/, "and the stage picker beside it");
  assert.match(html, /reading the pipelines…/, "before the catalogue is read it says so");
  assert.match(html, /data-as-qstage-target="as-qstage-1"/, "the pipeline picker names the stage picker it fills");
  assert.equal((html.match(/<select id="as-qpipeline-1"[^>]*\bdisabled\b/g) || []).length, 1, "and cannot be used yet");
  assert.doesNotMatch(html, /<option value="poc-to-uat"/, "no pipeline is offered before the catalogue is read");

  // The catalogue's answer, in the cache the read fills: one option per pipeline, and the stage map on the picker.
  Object.assign(api.queueCatalogue, {
    at: Date.now(),
    ok: true,
    reason: null,
    pipelines: [{ id: "poc-to-uat", title: "POC to UAT", stageCount: 2, stages: [{ id: "S1", title: "Gather", position: 1 }, { id: "S2", title: "Scope", position: 2 }] }],
  });
  api.renderAssistantQueue("assistant-1", true);
  html = host().innerHTML;
  assert.match(html, /<option value="">none - the assistant decides<\/option>/, "the default path is the first choice");
  assert.match(html, /<option value="poc-to-uat">POC to UAT - 2 stages<\/option>/, "the pipeline is offered with its stage count");
  assert.match(html, /data-as-qstages="[^"]*&quot;S1&quot;[^"]*&quot;S2&quot;/, "the stage map rides on the picker, in order");
  assert.match(html, /<select id="as-qstage-1"[^>]*disabled/, "the stage picker still waits for a pipeline");
  assert.match(html, /pick a pipeline first/, "and says what it is waiting for");

  // A refused catalogue is a sentence, never an empty list: the loader's own reason is what the picker prints.
  Object.assign(api.queueCatalogue, { at: Date.now(), ok: false, reason: "no bundle was read - there is nothing to assign a stage from", pipelines: [] });
  api.renderAssistantQueue("assistant-1", true);
  html = host().innerHTML;
  assert.match(html, /no pipeline catalogue - no bundle was read/, "the refusal is on the picker");
  assert.equal((html.match(/<select id="as-qpipeline-1"[^>]*\bdisabled\b/g) || []).length, 1, "and there is nothing to pick");
});

// The change handler's half, without a browser: choosing a pipeline must offer ITS stages and nobody else's, and
// choosing "none" must take the stage picker back to its placeholder and disable it - a stage with no pipeline is what
// the route refuses, so the form must not be able to assemble it.
test("choosing a pipeline fills the stage picker with that pipeline's stages only", () => {
  const { api } = pane({ read: async () => reply({ queue: view(), assistant: {} }) });
  Object.assign(api.queueCatalogue, {
    at: Date.now(),
    ok: true,
    pipelines: [
      { id: "poc-to-uat", title: "POC to UAT", stageCount: 2, stages: [{ id: "S1", title: "Gather", position: 1 }, { id: "S2", title: "Scope", position: 2 }] },
      { id: "triage", title: "Triage", stageCount: 1, stages: [{ id: "T1", title: "Sort", position: 1 }] },
    ],
  });
  const stageSel = { innerHTML: "", disabled: true };
  const before = globalThis.document;
  globalThis.document = { getElementById: (id) => (id === "as-qstage-1" ? stageSel : null) };
  try {
    const pipe = { value: "triage", dataset: { asQstageTarget: "as-qstage-1", asQstages: JSON.stringify(api.queueStageMap()) } };
    api.fillQueueStages(pipe);
    assert.match(stageSel.innerHTML, /<option value="">choose a stage<\/option>/);
    assert.match(stageSel.innerHTML, /<option value="T1">T1 - Sort<\/option>/, "the chosen pipeline's own stage");
    assert.doesNotMatch(stageSel.innerHTML, /S1 - Gather/, "and not another pipeline's");
    assert.equal(stageSel.disabled, false);
    pipe.value = "";
    api.fillQueueStages(pipe);
    assert.match(stageSel.innerHTML, /pick a pipeline first/);
    assert.equal(stageSel.disabled, true, "none is no stage");
    pipe.value = "poc-to-uat";
    api.fillQueueStages(pipe);
    assert.equal((stageSel.innerHTML.match(/<option /g) || []).length, 3, "a placeholder and the pipeline's two stages");
  } finally {
    globalThis.document = before;
  }
});

// The explainer's SHAPE. It was one nine-line paragraph with <b> sprinkled through it; the rewrite is a one-line lead
// and five labelled entries in a real <dl>. Every fact the paragraph carried has to survive that re-shape, so the
// facts are pinned here by the words that state them — a shorter rewrite that drops one is a red test, not a tidy-up.
test("the explainer is a lead and five labelled lines, every fact kept", async () => {
  const { api, host } = pane({ read: async () => reply({ queue: view(), assistant: {} }) });
  api.renderAssistantQueue("assistant-1", true);
  const html = host().innerHTML;
  const help = html.slice(html.indexOf('<div class="as-help">'), html.indexOf("</details>", html.indexOf('<div class="as-help">')));

  assert.match(help, /<p class="as-qlead">the work this assistant is carrying - queued, running, ready \(pushed, PR open and mergeable\), parked, done - and how it gets in and out\.<\/p>/, "one sentence of lead");
  assert.equal(help.split("<dt>").length - 1, 5, "five labelled lines");
  assert.deepEqual([...help.matchAll(/<dt>([^<]+)<\/dt>/g)].map((m) => m[1]), ["Add task", "Move", "Order", "Waiting and STALE", "Where it lives"]);
  assert.doesNotMatch(help, /<b>/, "the labels are <dt>s, not bold inside another paragraph");
  for (const fact of [
    /the one this page belongs to/,
    /queue nobody is watching/,
    /leaves this queue/,
    /an id of its own/,
    /movedFrom/,
    /drag a queued card/i,
    /written to the file/,
    /survives the next read/,
    /running, ready, parked and done keep their own sections/i,
    /held by #N/,
    /cannot go above that row/,
    /skipped only by a row a live job is working/,
    /restored run reads/,
    /until the gateway answers/,
    /no live run reads STALE/,
    /phantom progress/,
    /<code>state\/assistants\/assistant-1\/queue\.json<\/code>/,
    /beside the charter/,
    /every wake before the board/,
    /state, thread, worktree, PR/,
    /LIVE, STALE or PARKED/,
  ]) {
    assert.match(help, fact, `the rewrite dropped a fact: ${fact}`);
  }
});

// The pane's way into Settings → Pipeline: the same class the pane already styles, beside Refresh, and the press is
// the settings tab strip's own two calls. The outside-click closer is the trap (app.js closes Settings on a click
// that did not land inside it), so the opener stops propagating exactly as #btn-settings does.
test("the qline's Pipeline button is the quiet class beside Refresh, and presses the tab strip's own two calls", async () => {
  const { api, host } = pane({ read: async () => reply({ queue: view(), assistant: {} }) });
  api.renderAssistantQueue("assistant-1", true);
  const html = host().innerHTML;
  assert.match(html, /data-as-qact="reload"[^>]*>Refresh<\/button>\s*<button type="button" class="as-qquiet" data-as-qact="pipeline"/, "immediately after Refresh, in the existing quiet class");
  assert.match(html, /class="as-qquiet" data-as-qact="pipeline" data-as-qown="assistant-1"[^>]*>Pipeline settings<\/button>/, "and it belongs to this pane's assistant");
  // The rule is about a CLASS: the button borrows `.as-qquiet` instead of inventing a style. The add form's own
  // pipeline picker carries `as-qpipeline-<n>` as an ID and `data-as-qpipeline` as an attribute, which are not classes.
  assert.doesNotMatch(html, /class="[^"]*\bas-qpipeline\b/, "no new class was invented for it");
  const handler = assistant.slice(assistant.indexOf('if (action === "pipeline")'));
  const body = handler.slice(0, handler.indexOf('if (action === "add")'));
  assert.match(body, /e\.stopPropagation\(\);/, "the press stops before app.js's outside-click closer");
  assert.match(body, /toggleSettings\(true\);/, "and opens a closed Settings");
  assert.match(body, /selectSettingsTab\("pipeline"\);/, "on the Pipeline tab, with the tab strip's own call");
});

// The window: a queue can hold 200 tasks and the pane is repainted on every board tick and after every action, so it
// opens at the newest 20 and appends 50 per press. The count lives OUTSIDE the painter - that is the whole point: a
// repaint that started at 20 again would throw the reader back to the newest slice on the next tick.
test("the pane opens on the newest 20, appends 50 per press, and retires the control at the end", async () => {
  const tasks = Array.from({ length: 120 }, (_, i) => ({ id: i + 1, title: `task ${i + 1}`, state: "done", files: [] }));
  const { api, host } = pane({ read: async () => reply({ queue: view({ tasks, counts: { total: 120, done: 120 } }), assistant: {} }) });
  const render = () => api.renderAssistantQueue("assistant-1");
  const rows = () => [...host().innerHTML.matchAll(/data-as-qrow="(\d+)"/g)].map((m) => Number(m[1]));
  api.renderAssistantQueue("assistant-1", true);
  await api.queueInflight.get("assistant-1");
  assert.equal(rows().length, 20, "twenty rows on open");
  assert.deepEqual([...rows()].sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => 101 + i), "and they are the NEWEST twenty ids");
  assert.deepEqual(rows().slice(0, 3), [120, 119, 118], "the finished history reads newest first");
  assert.deepEqual(rows().slice(-2), [102, 101], "down to the oldest row the window carries");
  assert.match(host().innerHTML, /data-as-qact="more"[^>]*>Load 50 more</, "one control appends the next slice");
  assert.match(host().innerHTML, /100 older tasks not shown/, "and says how much it is still hiding");
  // The press the delegated handler makes: 50 more, from the same cache. `queueShown` is the record a repaint reads.
  const press = () => {
    api.queueShown.set("assistant-1", api.queueWindowOf("assistant-1") + 50);
    render();
  };
  render();
  render();
  assert.equal(rows().length, 20, "a repaint that is not the press keeps the window");
  press();
  assert.equal(rows().length, 70, "one press appends fifty");
  assert.deepEqual(rows().slice(0, 2), [120, 119], "the rows already on screen keep their place");
  assert.deepEqual(rows().slice(-2), [52, 51], "and the fifty older tasks land under them");
  render();
  assert.equal(rows().length, 70, "and the next repaint keeps them");
  press();
  assert.equal(rows().length, 120, "the second press reaches the end of the list");
  assert.doesNotMatch(host().innerHTML, /data-as-qact="more"/, "the control retires at the end");
  render();
  assert.equal(rows().length, 120, "and the retirement survives a repaint");
  assert.doesNotMatch(host().innerHTML, /data-as-qact="more"/, "with no control back");
});

test("the more press is the delegated handler's own window write, not a route", () => {
  const handler = assistant.slice(assistant.indexOf('if (action === "more")'), assistant.indexOf('if (action === "pipeline")'));
  assert.match(handler, /queueShown\.set\(own, queueWindowOf\(own\) \+ QUEUE_MORE\)/, "the press grows the stored window");
  assert.match(handler, /renderAssistantQueue\(own, true\)/, "and forces a repaint past the focused button it was pressed on");
  assert.doesNotMatch(handler, /apiFetch|queueAct|await /, "the press itself owes no request and no state write");
});

// THE READER'S DEFECT, 2026-11-28: the caption read "4 queued - 5 running - 1 parked - 190 done" while the list drew
// exactly two running cards (#438 and #443). The window counted from the newest task ID, so #402, #404 and #411 - three
// running rows, three live runs - were not drawn at all: work the assistant is CARRYING was hidden by a rule meant to
// bound its finished history. The window bounds the FINISHED bucket and nothing else.
test("the window bounds the finished history only: every open row is drawn, however old its id", () => {
  const { api: apiBare } = pane({ read: async () => reply({ queue: view(), assistant: {} }) });
  const running = [402, 404, 411, 438, 443];
  const queued = [420, 425, 430, 435];
  const parked = 300;
  const tasks = [];
  for (let id = 244; id <= 443; id += 1) {
    const state = running.includes(id) ? "running" : id === parked ? "parked" : queued.includes(id) ? "queued" : "done";
    tasks.push({ id, title: `task ${id}`, state, files: [] });
  }
  const shown = apiBare.queueWindowRows(apiBare.queueSorted(tasks), 20);
  const ids = shown.map((t) => Number(t.id));
  assert.deepEqual(running.filter((id) => !ids.includes(id)), [], "every running row is drawn");
  assert.deepEqual([...queued, parked].filter((id) => !ids.includes(id)), [], "and every queued and parked one");
  assert.equal(shown.filter((t) => t.state === "done").length, 20, "the finished history is still the newest twenty");
  assert.equal(shown.length, 30, "ten open rows plus twenty finished - the window never touches an open row");
  assert.deepEqual(ids.slice(0, 3), [402, 404, 411], "the open rows lead, in the pane's own bucket/order");
});

// THE REPAINT, 2026-11-28: the pane re-read its queue on a twenty-second clock, so a page open while rows went running
// kept drawing them as they were. The panel now stamps each assistant with its queue file's mtime+size, and the pane
// re-reads when that stamp MOVES - one read per change, and none for a board frame that changed nothing.
//
// THE FLOOR ON A MOVED STAMP (queue row 1615): the pane re-reads a moved stamp AT MOST once per QUEUE_MOVED_GUARD_MS
// (2.5 s, public/board/queue-row.js), because the head read's own answer repaints and an unfloored disagreement is the
// read-per-paint loop this pane was fixed for once. That is the pane moving, not this assertion loosening: the case
// still asks for exactly one read per moved stamp, on a clock the test holds. Inside the floor the same move asks for
// NOTHING, and one past it asks for its one read. Date.now is installed for this case only and restored in `finally`.
test("a queue file whose stamp moved is re-read on the next paint; an unchanged one is not", async () => {
  const realNow = Date.now;
  let clock = 1_000_000;
  Date.now = () => clock;
  try {
    let stamp = "1:100";
    const { api, calls, state } = pane({ read: async () => reply({ queue: view({ stamp }), assistant: {} }) });
    state.assistant = { assistantId: "assistant-1", assistants: [{ id: "assistant-1", name: "Assistant #1", queueStamp: stamp }] };
    api.renderAssistantQueue("assistant-1", true);
    await api.queueInflight.get("assistant-1");
    assert.equal(calls.length, 1, "the first paint read the queue once");
    api.renderAssistantQueue("assistant-1");
    assert.equal(calls.length, 1, "an unchanged stamp asks for nothing - a board frame is not a reason to read");
    // A stamp that moved a moment after the last read waits out the floor rather than starting a second read.
    clock += 1_000;
    stamp = "2:140";
    state.assistant.assistants[0].queueStamp = stamp;
    api.renderAssistantQueue("assistant-1");
    assert.equal(calls.length, 1, "a moved stamp inside the 2.5 s floor asks for nothing");
    // Past the floor, the same move asks for exactly one read.
    clock += 1_600;
    api.renderAssistantQueue("assistant-1");
    assert.equal(calls.length, 2, "a moved stamp asks for exactly one read");
    await api.queueInflight.get("assistant-1");
    api.renderAssistantQueue("assistant-1");
    assert.equal(calls.length, 2, "and the answer's own stamp is what settles it");
  } finally {
    Date.now = realNow;
  }
});

// The one control under the list: the remainder is offered as itself, and the note says what is drawn against the whole
// queue - "showing N of M" is the affordance the reader's bug report asked for, so a hidden row is never silent.
test("the more control names the remainder and says what is drawn", () => {
  const { api } = pane({ read: async () => reply({ queue: view(), assistant: {} }) });
  const html = api.queueMoreHtml("assistant-1", 3, 118, 121);
  assert.match(html, />Load 3 more</, "a remainder is offered as itself, not as a full fifty");
  assert.match(html, /showing 118 of 121 - 3 older tasks not shown/, "and the note counts what is drawn against the whole queue");
  assert.equal(api.queueMoreHtml("assistant-1", 0, 121, 121), "", "nothing hidden means no control at all");
});

// A READ THAT IS OUT OVER A LIST THAT IS ALREADY DRAWN (queue row 1174): the reader's report was a tab that showed old
// rows for ten to fifteen seconds with nothing saying so. The pane still paints the cached list on its first frame - that
// is what makes a tab switch instant - and while the read is in flight the head carries `refreshing`, in the same paint
// that draws the stale rows. The answer's own repaint clears it, and a pane with nothing cached says it is reading in its
// body instead (the four states above), so the mark is only ever about rows on screen.
test("a paint over a warm cache draws its rows and says refreshing until the answer lands", async () => {
  let calls = 0;
  let release = null;
  const held = new Promise((r) => {
    release = r;
  });
  const tasks = [{ id: 7, title: "the row already drawn", state: "queued", files: [] }];
  const { api, host } = pane({
    read: async () => {
      calls += 1;
      if (calls > 1) await held;
      return reply({ queue: view({ tasks, counts: { queued: 1 } }), assistant: {} });
    },
  });
  // The board tick's own warm-up: one read, settled. This is the cache a tab switch paints.
  api.renderAssistantQueue("assistant-1", true);
  await api.queueInflight.get("assistant-1");
  assert.doesNotMatch(host().innerHTML, /as-qrefreshing/, "a settled pane carries no mark");
  assert.match(host().innerHTML, /the row already drawn/, "and the cached row is on screen");
  // A forced paint asks for a read; the paint that follows it draws the SAME rows and marks them as the last read.
  api.renderAssistantQueue("assistant-1", true);
  const during = host().innerHTML;
  assert.match(during, /the row already drawn/, "the cached list is painted on the first frame, not replaced by a spinner");
  assert.match(during, /data-as-qrefreshing="1"/, "and the paint says the list is being refreshed");
  assert.match(during, /refreshing…/, "in a word the reader can read");
  release();
  await api.queueInflight.get("assistant-1");
  assert.doesNotMatch(host().innerHTML, /data-as-qrefreshing/, "the answer's own repaint clears the mark");
  assert.equal(calls, 2, "two paints that asked, two reads - the answer repaints without force");
});

// ---- the Add task form's wave, and the press that sends it (queue row 1766) ------------------------------
// The pane's filing form had no wave field at all, so the one door a reader presses could not file a row into a wave:
// the row landed with no membership and its wave never counted the work. Three things are pinned here, because a form
// field nobody reads is the same lie the route used to tell: the markup carries it, the PRESS reads it, and the body it
// posts names it under `wave` - the field the row's edit door takes and the one the digest's one-press payload prints.
test("the Add task form carries a wave field, and the add press posts it as `wave`", () => {
  const { api, host, calls } = pane({ read: async () => reply({ queue: view(), assistant: {} }) });
  api.renderAssistantQueue("assistant-1", true);
  assert.match(host().innerHTML, /id="as-qwave-1"/, "the filing form has a wave field");
  assert.match(host().innerHTML, /maxlength="120" id="as-qwave-1"|id="as-qwave-1"[^>]*maxlength="120"/, "capped at the id's own length");
  assert.equal(calls.length, 1, "drawing the form owes no extra read");

  // The press is the page's delegated handler in public/assistant.js: it reads the field by the id the form renders and
  // spreads the id into the add body only when the reader typed one.
  const handler = assistant.slice(assistant.indexOf('if (action === "add")'), assistant.indexOf('if (action === "reassign")'));
  assert.match(handler, /as\$\(`as-qwave-\$\{n\}`\)/, "the press reads the same id the form renders");
  assert.match(handler, /\.\.\.\(String\(waveEl\?\.value \|\| ""\)\.trim\(\) \? \{ wave: String\(waveEl\.value\)\.trim\(\) \} : \{\}\)/, "and sends it as `wave`, only when it was typed");
  assert.match(handler, /queueAct\(own, "add", \{/, "through the pane's one write path");
});

// THE SAME THREE CASES THROUGH THE PAGE'S OWN WRITE PATH, so the form and a script that posts the route answer the
// same: an add that names a wave posts it and caches the row that came back attached; an add naming a wave the store
// does not hold posts it, is refused, shows the refusal and writes nothing into the cache; an add with no wave posts a
// body with no wave key at all.
test("the page's add press posts the wave it was given and surfaces the route's refusal for one it cannot attach", async () => {
  const posted = [];
  const errors = [];
  const { api } = pane({
    read: async () => reply({ queue: view(), assistant: {} }),
    onErr: (id, text) => errors.push({ id, text }),
    post: async (url, body) => {
      posted.push({ url, body });
      if (String(body.wave || "") === "wave_nope") {
        throw new Error('no wave "wave_nope" in this panel\'s wave store, so the id would be written onto a row no member list holds - the row was not filed');
      }
      const task = { id: posted.length, title: body.title, state: "queued", waveId: body.wave || null, files: [] };
      return { ok: true, action: "add", task, queue: view({ tasks: [task], counts: { queued: 1 } }) };
    },
  });

  const attached = await api.queueAct("assistant-1", "add", { title: "join the wave as it is filed", wave: "wave_01" });
  assert.equal(posted[0].url, "/api/assistant/queue", "the press posts the queue's own route");
  assert.equal(posted[0].body.wave, "wave_01", "carrying the wave the reader typed");
  assert.equal(attached.task.waveId, "wave_01", "and the row that comes back is the attached one");
  assert.equal(api.queueCache.get("assistant-1").view.tasks[0].waveId, "wave_01", "which the pane caches for the next paint");

  const refused = await api.queueAct("assistant-1", "add", { title: "a row no wave can hold", wave: "wave_nope" });
  assert.equal(posted[1].body.wave, "wave_nope", "the refusal is the route's own, not the form's guess");
  assert.equal(refused, null, "a refused add answers nothing to draw");
  assert.equal(errors.length, 1, "and the pane says why");
  assert.match(errors[0].text, /wave_nope/, "naming the wave it was given");
  assert.equal(
    (api.queueCache.get("assistant-1").view?.tasks || []).some((t) => t.title === "a row no wave can hold"),
    false,
    "and no row is drawn as filed: the refused add wrote nothing into the pane",
  );

  const plain = await api.queueAct("assistant-1", "add", { title: "the ordinary filing" });
  assert.equal("wave" in posted[2].body, false, "an add with no wave sends no wave key at all");
  assert.equal(plain.task.waveId, null);
});
