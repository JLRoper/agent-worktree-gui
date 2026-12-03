// THE TASK A LINK NAMES, as an assistant-qualified key: lib/link-task.js.
//
// WHY THIS FILE EXISTS. A queue numbers its rows per assistant, so `#708` alone names two different rows when two
// assistants both hold a 708. The link's stored key is `{ assistant, id }` for that reason, and the derivation from a
// legacy row's free text is BEST EFFORT: an id that exactly one queue holds is a key; an id two queues hold is not a
// guess but no answer, and an id nobody holds is nothing at all. Every one of those rules is a row here, so a later
// rewrite of the parser has to keep the whole table true.
import assert from "node:assert/strict";
import test from "node:test";

import { deriveTaskRef, normaliseTaskRef, taskIdIn } from "../lib/link-task.js";

test("the parser reads the row number a sentence names, and nothing that only looks like one", () => {
  const TABLE = [
    ["Review row #708 - opened 2026-12-01T19:56Z", 708],
    ["#12", 12],
    ["related to task #3.", 3],
    ["the ticket (see #4401) and #4402", 4401],
    ["a colour #708090 is not a row", 708090],
    ["an entity &#35; is not a row", null],
    ["no number here", null],
    ["#0 is not a row", null],
    ["", null],
    [null, null],
  ];
  for (const [text, want] of TABLE) assert.equal(taskIdIn(text), want, `${JSON.stringify(text)} -> ${want}`);
});

test("a stored key needs an assistant as well as a row number: the number alone is the ambiguity", () => {
  assert.deepEqual(normaliseTaskRef({ assistant: "assistant-2", id: 708 }), { assistant: "assistant-2", id: 708, derived: false });
  assert.deepEqual(normaliseTaskRef({ assistantId: "assistant-3", taskId: "9", derived: true }), { assistant: "assistant-3", id: 9, derived: true });
  assert.equal(normaliseTaskRef({ id: 708 }), null, "a bare number is refused");
  assert.equal(normaliseTaskRef({ assistant: "", id: 708 }), null);
  assert.equal(normaliseTaskRef({ assistant: "assistant-2", id: 0 }), null);
  assert.equal(normaliseTaskRef({ assistant: "assistant-2", id: 1.5 }), null);
  assert.equal(normaliseTaskRef(null), null);
  assert.equal(normaliseTaskRef("assistant-2"), null);
});

test("derivation answers only when exactly ONE assistant's queue holds the row", () => {
  const link = { name: "IT/picture-viewer-lib PR 12", description: "Review row #708 - opened 2026-12-01T19:56Z" };
  const one = deriveTaskRef(link, () => ["assistant-2"]);
  assert.deepEqual(one, { assistant: "assistant-2", id: 708, derived: true }, "one holder is a key, marked derived");

  assert.equal(deriveTaskRef(link, () => []), null, "no holder is not a key");
  assert.equal(deriveTaskRef(link, () => ["assistant-2", "assistant-3"]), null, "two holders reuse the number - no guess");
  assert.deepEqual(deriveTaskRef(link, () => ["assistant-2", "assistant-2"]), { assistant: "assistant-2", id: 708, derived: true }, "one holder named twice is still one");
  assert.equal(deriveTaskRef({ name: "no row named", description: "just words" }, () => ["assistant-2"]), null, "no id in the text is not a reference");
  assert.equal(deriveTaskRef(link, null), null, "no holder reader is not a derivation");
});

test("the derivation reads the name AND the description, with the title spelling accepted", () => {
  assert.deepEqual(deriveTaskRef({ name: "release notes", description: "closes #41" }, () => ["assistant-1"]), { assistant: "assistant-1", id: 41, derived: true });
  assert.deepEqual(deriveTaskRef({ title: "the ticket behind #77" }, () => ["assistant-1"]), { assistant: "assistant-1", id: 77, derived: true });
});
