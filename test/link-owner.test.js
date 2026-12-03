// THE OWNER'S WORDS on a link row, and the sentence its M badge starts: public/core/link-owner.js.
//
// WHY THIS FILE EXISTS. The row must never claim more than the panel knows. A task that is in the owner's queue is
// "Assistant #2 owns #708"; a task that left it is "the task is no longer in Assistant #2's queue" with NO ownership
// claim; a key parsed out of the row's own text says "derived from the row's text" beside the name. The press's
// sentence is pinned word for word, because it is what the reader's question starts as and a rewrite of the row must
// not quietly reword it.
import assert from "node:assert/strict";
import test from "node:test";

await import("../public/core/link-owner.js");
const owner = globalThis.wtLinkOwner;

const TASK = { assistant: "assistant-2", id: 708, derived: false };
const OWNER = { assistantId: "assistant-2", name: "Assistant #2", label: "Manager 2", found: true, title: "Links tab", state: "done" };

test("the module publishes the five words a link row reads", () => {
  for (const name of ["taskId", "ownerName", "ownerLine", "derivedLine", "questionLine", "badgeWords"]) {
    assert.equal(typeof owner?.[name], "function", `wtLinkOwner.${name} is a function`);
  }
});

test("an owned task names its assistant and its row", () => {
  assert.equal(owner.taskId(TASK), "708");
  assert.equal(owner.ownerName(OWNER), "Assistant #2");
  assert.deepEqual(owner.ownerLine(OWNER, TASK), { kind: "owned", text: "Assistant #2 owns #708" });
  assert.equal(owner.badgeWords({ ...OWNER, tag: "M2" }, TASK), "Assistant #2 (M2) owns task #708 - press to open Assistant #2's chat about this link, with the question already typed");
});

test("a link whose task is gone keeps the id and makes NO owner claim", () => {
  const gone = { ...OWNER, found: false, title: "", state: "" };
  const words = owner.ownerLine(gone, TASK);
  assert.equal(words.kind, "gone");
  assert.equal(words.text, "the task is no longer in Assistant #2's queue");
  assert.doesNotMatch(words.text, /owns/, "the row does not claim a row that is not in the queue any more");
  assert.match(owner.badgeWords(gone, TASK), /no longer in its queue/);
});

test("a derived key says so, and a recorded one says nothing", () => {
  assert.equal(owner.derivedLine({ ...TASK, derived: true }), "derived from the row's text");
  assert.equal(owner.derivedLine(TASK), "");
  assert.equal(owner.derivedLine(null), "");
});

test("an assistant that left the board has no name, so the row claims nobody", () => {
  const words = owner.ownerLine(null, TASK);
  assert.deepEqual(words, { kind: "unknown", text: "" });
  assert.equal(owner.taskId({ id: 0 }), "");
  assert.equal(owner.taskId(null), "");
});

test("the press's sentence names the link, its url and the task, word for word", () => {
  assert.equal(
    owner.questionLine({
      name: "IT/picture-viewer-lib PR 12 - DMR-44921 downloadUnknownTypes (Farich)",
      url: "https://git.sefl.com/projects/IT/repos/picture-viewer-lib/pull-requests/12",
      taskId: 708,
    }),
    "We have a question about IT/picture-viewer-lib PR 12 - DMR-44921 downloadUnknownTypes (Farich) (https://git.sefl.com/projects/IT/repos/picture-viewer-lib/pull-requests/12), related to task #708.",
  );
  assert.equal(owner.questionLine({ name: "the ticket", url: "https://jira.example.test/browse/A-1", taskId: "#41" }), "We have a question about the ticket (https://jira.example.test/browse/A-1), related to task #41.");
  assert.equal(owner.questionLine({ name: "", url: "", taskId: 9 }), "We have a question about this link, related to task #9.");
});
