// THE M BADGE ON A LINK ROW, AND THE PRESS BEHIND IT (row 886, ask 3).
//
// WHY THIS FILE EXISTS. The badge is the board's own tag, the press opens the RIGHT assistant's float, and the
// sentence it starts is the reader's: "We have a question about <link name> (<url>), related to task #<id>." Those are
// three separate promises and each is pinned here without a browser, the same way test/initiative-chip-press.test.js
// pins the chart's chip:
//
//   1. THE MARKUP (public/assistant.js `linkTaskHtml`): an owned row draws the id, the owner BY NAME, the derived note
//      when the key came from the row's text, and a `.owner-tag` button carrying the assistant and the task;
//   2. A GONE TASK: the badge is still there (the assistant is still on the board, so the reader can still ask it) but
//      the words make no ownership claim;
//   3. THE PRESS (`openLinkQuestion`): that assistant's Chat, its own thread's composer, and the sentence written
//      through `startAssistantLine` - the float's DRAFT path - never into the box behind its back.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { sliceBetween } from "../tools/panel-testkit.mjs";

await import("../public/core/link-owner.js");

const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");
const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The renderer's own code, cut from the file that draws it, with the board's tag rule stubbed to the value the chart
// would answer for "Manager 2" - the badge is the board's rule, not a second spelling invented here.
const renderCode = sliceBetween(assistant, "function linkOwnerTag(owner) {", "function linkRowHtml(link) {");
const { linkTaskHtml } = new Function("esc", "window", `${renderCode}; return { linkTaskHtml };`)(esc, {
  WMApp: { merge: { ownerTagOf: (row) => (row?.assistant?.label === "Manager 2" ? "M2" : "A1") } },
});

const OWNER = { assistantId: "assistant-2", name: "Assistant #2", label: "Manager 2", found: true, title: "Links tab: kind and owner", state: "done" };
const TASK = { assistant: "assistant-2", id: 708, derived: true };
const LINK = { id: "link_1", name: "IT/picture-viewer-lib PR 12 - DMR-44921", url: "https://git.sefl.com/projects/IT/repos/picture-viewer-lib/pull-requests/12", kind: "pull request" };

test("an owned row draws the id, the assistant BY NAME, the derived note and the board's own M badge", () => {
  const html = linkTaskHtml({ ...LINK, task: TASK, owner: OWNER });
  assert.match(html, /class="links-taskline"/);
  assert.match(html, /#708/);
  assert.match(html, /Assistant #2 owns #708/, "the owner is named in reports, not left to the badge alone");
  assert.match(html, /derived from the row&#39;s text|derived from the row's text/, "a parsed key says where it came from");
  assert.match(html, /class="owner-tag links-owner"/, "the badge is the board's own owner-tag");
  assert.match(html, />M2<\/button>/, "its tag comes from the board's ownerTagOf");
  assert.match(html, /data-links-owner="assistant-2"/);
  assert.match(html, /data-links-task="708"/);
  assert.match(html, /data-links-name="IT\/picture-viewer-lib PR 12 - DMR-44921"/, "the press carries the row's own words");
  assert.match(html, /data-links-url="https:\/\/git\.sefl\.com\/projects\/IT\/repos\/picture-viewer-lib\/pull-requests\/12"/);
  assert.match(html, /owns task #708 - press to open Assistant #2's chat about this link/, "the badge says what the press does");
});

test("a recorded key says nothing about being derived; a key with no owner still shows the id and claims nobody", () => {
  const recorded = linkTaskHtml({ ...LINK, task: { ...TASK, derived: false }, owner: OWNER });
  assert.doesNotMatch(recorded, /derived from/, "a recorded key is a fact and carries no note");

  const orphan = linkTaskHtml({ ...LINK, task: TASK, owner: null });
  assert.match(orphan, /#708/, "the id is still the row's own fact");
  assert.doesNotMatch(orphan, /owns #708/, "no owner, no claim");
  assert.doesNotMatch(orphan, /class="owner-tag/, "no badge for an assistant that is not on the board");
  assert.equal(linkTaskHtml({ ...LINK, task: null }), "", "a link that names no row draws no task line");
});

test("a link whose task is GONE still carries the badge, and its words make no owner claim", () => {
  const gone = linkTaskHtml({ ...LINK, task: { assistant: "assistant-2", id: 708, derived: false }, owner: { ...OWNER, found: false } });
  assert.match(gone, /data-links-taskstate="gone"/);
  assert.match(gone, /the task is no longer in Assistant #2&#39;s queue|the task is no longer in Assistant #2's queue/);
  assert.doesNotMatch(gone, /owns #708/, "there is no row left to own");
  assert.match(gone, /data-links-owner="assistant-2"/, "the press still has an assistant to open");
  assert.match(gone, /no longer in its queue/);
});

// ---- the press --------------------------------------------------------------------------------------------------
const pressCode = sliceBetween(assistant, "function openLinkQuestion(at) {", "// A queue row is a CONSOLE row");

test("the press opens THAT assistant's Chat and starts the reader's sentence through the draft path", () => {
  const calls = { pane: null, boxThread: null, line: null };
  const opener = new Function(
    "showAssistantPane",
    "showBanner",
    "sessionById",
    "chatBoxOf",
    "startAssistantLine",
    `${pressCode}; return openLinkQuestion;`,
  )(
    (own, sub) => {
      calls.pane = [own, sub];
      return true;
    },
    () => {},
    (own) => ({ id: own, threadId: "panel-assistant-2-r3" }),
    (own, thread) => {
      calls.boxThread = [own, thread];
      return { id: "the-box" };
    },
    (box, line) => {
      assert.equal(box.id, "the-box");
      calls.line = line;
      return true;
    },
  );

  const ok = opener({
    assistantId: "assistant-2",
    taskId: "708",
    name: "IT/picture-viewer-lib PR 12 - DMR-44921",
    url: "https://git.sefl.com/projects/IT/repos/picture-viewer-lib/pull-requests/12",
  });
  assert.equal(ok, true);
  assert.deepEqual(calls.pane, ["assistant-2", "chat"], "the OWNING assistant's Chat, not Assistant #1's");
  assert.deepEqual(calls.boxThread, ["assistant-2", "panel-assistant-2-r3"], "the composer on that assistant's own thread");
  assert.equal(
    calls.line,
    "We have a question about IT/picture-viewer-lib PR 12 - DMR-44921 (https://git.sefl.com/projects/IT/repos/picture-viewer-lib/pull-requests/12), related to task #708.",
  );
  assert.doesNotMatch(pressCode, /writeBox\(/, "the sentence is a DRAFT through startAssistantLine, never typed into the box behind its back");
  assert.doesNotMatch(pressCode, /\.value\s*=/, "nothing writes the textarea directly");
});

test("a link whose task is gone opens the same float, and an assistant that left the board is refused honestly", () => {
  const opener = new Function(
    "showAssistantPane",
    "showBanner",
    "sessionById",
    "chatBoxOf",
    "startAssistantLine",
    `${pressCode}; return openLinkQuestion;`,
  )(
    () => true,
    () => {},
    () => ({ threadId: "t" }),
    () => ({ id: "box" }),
    (_box, line) => Boolean(line),
  );
  // The opener asks nothing of the queue, so the same fields work for a gone task: the stored key names the assistant.
  assert.equal(opener({ assistantId: "assistant-2", taskId: "708", name: "the ticket", url: "https://jira.example.test/browse/A-1" }), true);

  const banners = [];
  const refused = new Function(
    "showAssistantPane",
    "showBanner",
    "sessionById",
    "chatBoxOf",
    "startAssistantLine",
    `${pressCode}; return openLinkQuestion;`,
  )(
    () => false,
    (text) => banners.push(text),
    () => null,
    () => null,
    () => true,
  );
  assert.equal(refused({ assistantId: "assistant-9", taskId: "1", name: "x", url: "https://example.test" }), false);
  assert.match(banners[0], /assistant-9.*not on the board/, "the reader is told why nothing opened");
});

test("the row's delegated press routes the badge to the opener", () => {
  const wire = sliceBetween(assistant, "function wireLinksPane() {", "// THE SEARCH BOX FILTERS AS THE READER TYPES");
  assert.match(wire, /\[data-links-owner\]/, "the badge is in the one selector the pane delegates");
  assert.match(wire, /el\.hasAttribute\("data-links-owner"\)/);
  assert.match(wire, /openLinkQuestion\(\{/);
  assert.match(wire, /taskId: el\.getAttribute\("data-links-task"\)/);
  assert.match(wire, /name: el\.getAttribute\("data-links-name"\)/);
  assert.match(wire, /url: el\.getAttribute\("data-links-url"\)/);
});
