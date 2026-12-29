// The rules read is assistant-scoped (queue row 1592).
//
// The standing rules are a PER-ASSISTANT list, and the preamble has read them that way since the split: the record's
// own array, through lib/assistant/rules.js `briefingRules` (briefing.js:510). The panel's state read did not follow:
// its `assistant.rules` is Assistant #1's array and only ever #1's, so a rule written on assistant-3 appeared in
// assistant-3's preamble and the same read answered #1's list for every id.
//
// These tests pin the read that closes it - GET /api/state/rules?assistantId=<id> (routes/state.js) - to the
// behaviour the row asks for: TWO assistants answering their OWN lists, in the field shape the Notes tab already
// draws, out of the frame the board already polls. The frame builder below is a real one in miniature: a top-level
// `assistant.rules` (#1's, the field that never moved), a roster whose entries carry their own lists, and the
// per-assistant settings map whose `rules` is the wake/alert/log DECISION table rather than a rule list - the trap
// that made this read look answered when it was not.

import test from "node:test";
import assert from "node:assert/strict";

import { createStateRoutes, STATE_PATH, RULES_PATH } from "../routes/state.js";
import { RULE_MAX } from "../lib/assistants.js";
import { RULE_BRIEFING_CHARS, RULE_BRIEFING_MAX, RULE_TEXT_MAX } from "../lib/assistant/rules.js";

/** The recorder routes/state.js is driven with: what status, what body. */
function recorder() {
  const out = { status: 0, body: "" };
  const res = {
    writeHead(status) {
      out.status = status;
    },
    end(body) {
      out.body = String(body);
    },
  };
  return { out, res };
}

const rule = (id, text, by = "reader", at = "2026-12-29T09:00:00.000Z") => ({ id, text, at, by });

/** Two assistants with their own lists: the same shape `assistantList` answers, plus #1's old top-level field. */
const ASSISTANT_1 = {
  id: "assistant-1",
  name: "Assistant #1",
  roleLabel: "Manager 1",
  rules: [rule("a1one", "Assistant #1's own rule"), rule("a1two", "Assistant #1's second rule")],
};
const ASSISTANT_3 = {
  id: "assistant-3",
  name: "Assistant #3",
  roleLabel: "Manager 3",
  rules: [rule("a3one", "Assistant #3's own rule"), rule("a3two", "A rule only assistant-3 carries", "assistant")],
};

/** The frame the board polls, in miniature: every list appears ONCE, on its own record. */
function frame(assistants, extra = {}) {
  return JSON.stringify({
    generatedAt: extra.generatedAt || "2026-12-29T10:00:00.000Z",
    // The per-assistant SETTINGS map, whose `rules` is the decision table (wake/alert/log) - never a rules list. A
    // read that answered this key would look plausible and be wrong, which is why it is here.
    assistant: {
      assistantId: "assistant-1",
      rules: assistants.find((a) => a.id === "assistant-1")?.rules || [],
      settingScope: {},
      assistantSettings: Object.fromEntries(
        assistants.map((a) => [a.id, { enabled: true, rules: { loop: "wake", quiet: "log", stranded: "alert" } }]),
      ),
      assistants,
    },
    ...(extra.top || {}),
  });
}

/** The route factory with a real snapshot string and no boot gate. */
function routesOver(text, { ready = true } = {}) {
  const calls = { snapshot: 0 };
  const routes = createStateRoutes({
    snapshotText: () => {
      calls.snapshot += 1;
      return typeof text === "function" ? text() : text;
    },
    boardText: () => '{"board":true}',
    sendJsonText: (res, status, body) => {
      res.writeHead(status);
      res.end(body);
    },
    fullReady: () => ready,
  });
  return { routes, calls };
}

async function read(routes, url, method = "GET") {
  const out = recorder();
  assert.equal(await routes({ method, url }, out.res, RULES_PATH), true, `${url} is this module's route`);
  return { status: out.out.status, body: JSON.parse(out.out.body) };
}

test("two assistants answer their own lists, in the field shape the Notes tab draws", async () => {
  const { routes } = routesOver(frame([ASSISTANT_1, ASSISTANT_3]));

  const third = await read(routes, `${RULES_PATH}?assistantId=assistant-3`);
  assert.equal(third.status, 200);
  assert.equal(third.body.assistantId, "assistant-3");
  assert.equal(third.body.found, true);
  assert.equal(third.body.name, "Assistant #3");
  assert.equal(third.body.label, "Manager 3");
  // VERBATIM: the stored objects, not a re-shaping of them - `.text`, `.by`, `.at` and an assistant-authored rule's
  // `by: "assistant"` are exactly what renderAssistantPad reads and draws.
  assert.deepEqual(third.body.rules, ASSISTANT_3.rules);
  assert.equal(third.body.count, 2);

  const first = await read(routes, `${RULES_PATH}?assistantId=assistant-1`);
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.rules, ASSISTANT_1.rules);
  assert.deepEqual(
    third.body.rules.map((r) => r.text),
    ["Assistant #3's own rule", "A rule only assistant-3 carries"],
    "assistant-3's answer is assistant-3's list",
  );
  assert.notDeepEqual(third.body.rules, first.body.rules, "the two assistants cannot answer the same list");
  // The roster names both, with the count each one's answer will carry, so a caller that does not know the ids can
  // still find the one it wants.
  assert.deepEqual(third.body.roster, [
    { id: "assistant-1", name: "Assistant #1", label: "Manager 1", count: 2 },
    { id: "assistant-3", name: "Assistant #3", label: "Manager 3", count: 2 },
  ]);
});

test("the state read's own rules field is Assistant #1's, which is the defect this route closes", async () => {
  const text = frame([ASSISTANT_1, ASSISTANT_3]);
  const snapshot = JSON.parse(text);
  assert.deepEqual(snapshot.assistant.rules, ASSISTANT_1.rules, "`assistant.rules` is #1's list, for every caller");
  // ...and the frame carries no other copy of #3's list, so the old read could not answer it without walking the
  // roster: exactly the gap the row names.
  assert.equal(snapshot.assistant.rules.some((r) => r.id.startsWith("a3")), false);
  // The route needs no row of its own in the server's mount table: the loop skips a row whose prefix the path does
  // not start with, so the row that owns /api/state answers this one too.
  assert.ok(RULES_PATH.startsWith(STATE_PATH), `${RULES_PATH} is answered by the ${STATE_PATH} mount row`);
});

test("no assistantId answers Assistant #1 and says whose list it is", async () => {
  const { routes } = routesOver(frame([ASSISTANT_1, ASSISTANT_3]));
  const bare = await read(routes, RULES_PATH);
  assert.equal(bare.status, 200);
  assert.equal(bare.body.asked, "");
  assert.equal(bare.body.assistantId, "assistant-1");
  assert.deepEqual(bare.body.rules, ASSISTANT_1.rules, "the old read's answer, now labelled with whose it is");
});

test("an id that is not on the roster is a 404 that names the roster", async () => {
  const { routes } = routesOver(frame([ASSISTANT_1, ASSISTANT_3]));
  const gone = await read(routes, `${RULES_PATH}?assistantId=assistant-9`);
  assert.equal(gone.status, 404);
  assert.match(gone.body.error, /assistant-9 is not on this panel's roster/);
  assert.match(gone.body.error, /assistant-1, assistant-3/, "the refusal names who could be asked");
  assert.equal(gone.body.roster.length, 2);
});

test("every method but GET is refused on the rules path", async () => {
  const { routes } = routesOver(frame([ASSISTANT_1, ASSISTANT_3]));
  const posted = await read(routes, `${RULES_PATH}?assistantId=assistant-3`, "POST");
  assert.equal(posted.status, 405);
  assert.match(posted.body.error, /POST is not allowed on \/api\/state\/rules/);
});

test("a mid-boot read answers 503 and does not build the panes", async () => {
  const { routes, calls } = routesOver(frame([ASSISTANT_1, ASSISTANT_3]), { ready: false });
  const mid = await read(routes, `${RULES_PATH}?assistantId=assistant-3`);
  assert.equal(mid.status, 503);
  assert.equal(mid.body.retry, true);
  assert.match(mid.body.error, /still building its first frame/);
  assert.equal(calls.snapshot, 0, "the boot gate exists so this read costs the build nothing");
});

test("a board frame with no assistant pane is a 503, never an empty list", async () => {
  const { routes } = routesOver('{"generatedAt":"2026-12-29T10:00:00.000Z","board":true}');
  const thin = await read(routes, `${RULES_PATH}?assistantId=assistant-3`);
  assert.equal(thin.status, 503);
  assert.match(thin.body.error, /carries no assistant pane/);
});

test("a frame that moved answers the new list, not the one before it", async () => {
  let text = frame([ASSISTANT_1, ASSISTANT_3]);
  const { routes } = routesOver(() => text);
  const before = await read(routes, `${RULES_PATH}?assistantId=assistant-3`);
  assert.equal(before.body.count, 2);

  // The reader adds a rule to assistant-3: the frame the board polls carries it on that record, and the very next
  // read of the SAME route answers it - the memo is keyed by the frame, so a moved frame cannot be served stale.
  const grown = [
    { ...ASSISTANT_3, rules: [...ASSISTANT_3.rules, rule("a3three", "A rule added after the first read")] },
  ];
  text = frame([ASSISTANT_1, ...grown], { generatedAt: "2026-12-29T10:01:00.000Z" });
  const after = await read(routes, `${RULES_PATH}?assistantId=assistant-3`);
  assert.equal(after.body.count, 3);
  assert.equal(after.body.rules.at(-1).text, "A rule added after the first read");
  assert.equal(after.body.frameAt, "2026-12-29T10:01:00.000Z", "the answer names the frame it was sliced from");
});

test("caps are the store's own numbers, and the briefing window names what a turn is shown", async () => {
  // Fifteen reader rules and one the assistant wrote: the window is twelve, and the assistant's own newest keeps a
  // seat, so three of the reader's oldest are left out - and the answer says which, instead of hiding it.
  const many = [
    ...Array.from({ length: 15 }, (_, i) => rule(`r${i}`, `reader rule ${i + 1}`)),
    rule("mine", "the rule the assistant wrote for itself", "assistant"),
  ];
  const { routes } = routesOver(frame([{ ...ASSISTANT_3, rules: many }]));
  const answer = await read(routes, `${RULES_PATH}?assistantId=assistant-3`);

  assert.deepEqual(answer.body.caps, {
    max: RULE_MAX,
    textMax: RULE_TEXT_MAX,
    briefingMax: RULE_BRIEFING_MAX,
    briefingChars: RULE_BRIEFING_CHARS,
  });
  assert.equal(answer.body.count, 16, "the STORED list is answered whole");
  assert.equal(answer.body.briefing.count, RULE_BRIEFING_MAX);
  assert.equal(answer.body.briefing.leftOut, 4);
  assert.ok(answer.body.briefing.ids.includes("mine"), "the assistant's own newest rule keeps a seat in the window");
  assert.deepEqual(
    answer.body.briefing.ids,
    answer.body.rules.filter((r) => answer.body.briefing.ids.includes(r.id)).map((r) => r.id),
    "every id in the window is one of the stored rules",
  );
});

test("the state read itself is untouched: /api/state still answers the whole frame", async () => {
  const text = frame([ASSISTANT_1, ASSISTANT_3]);
  const { routes } = routesOver(text);
  const out = recorder();
  assert.equal(await routes({ method: "GET", url: STATE_PATH }, out.res, STATE_PATH), true);
  assert.equal(out.out.status, 200);
  assert.equal(out.out.body, text, "the polled read answers the same bytes it always did");
});
