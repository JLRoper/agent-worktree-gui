// THE LINK ROW'S BUTTONS AND THE INITIATIVE ARROWS' SECOND GESTURE (row 887).
//
// Two UI facts that a pure read of the store cannot carry, and both have a wrong answer that looks right:
//
//   1. THE LINK ROW'S EDIT AND REMOVE SIT IN THE HEAD, LEFT OF THE POSITION COUNTER AND THE ARROWS. The row costs one
//      line less than the stacked block did, and the DOM order is the tab order: the title's anchor, then Edit, then
//      Remove, then up, then down. A later edit that moves the block back under the description, or appends the arrows
//      before the buttons, would still look plausible and would silently return the extra line and the wrong tab order.
//   2. A CTRL PRESS IS THE JUMP. Ctrl+up is the top of the ACTIVE list and Ctrl+down its bottom through the SAME
//      POST /api/initiatives/reorder, with `by` naming the reader; a plain press stays one step. The card's two titles
//      name both gestures, and a one-initiative or all-archived list returns the sentence that says the move does
//      nothing instead of a phantom target. The active list is the only list the route moves, so an archived record is
//      never counted - and it keeps its slot for Restore.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readFileSync } from "node:fs";
import { sliceBetween } from "../tools/panel-testkit.mjs";
import { Initiatives } from "../lib/initiatives.js";

// The classifier the pane's chips read their colour from, loaded exactly as public/index.html loads it (a classic
// script that publishes `wtLinkKind`): the row renderer reaches the map through `linkKindStyle`, so the stub below
// hands it the real `chipStyle` rather than a second answer this test invented.
await import("../public/core/link-kind.js");
const linkKind = globalThis.wtLinkKind;

const assistant = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8");

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The row renderer, cut from the file that draws it, with its module state stubbed: the editing branch is off and no
// link is armed or busy, which is the row the reader sees at rest. The helper list is the renderer's own dependency
// list: `linkKindStyle` is the one the chip's colour comes through, and it is the real classifier's `chipStyle`, so a
// stub can never hand the renderer a row the page cannot draw.
const rowSrc = sliceBetween(assistant, "function initLinkRowHtml(init, link, index, total) {", "\n  // THE SECTION.");
const initLinkRowHtml = new Function(
  "esc",
  "initLinkEdit",
  "initLinkArm",
  "initLinkBusy",
  "initDoc",
  "linkKindLabel",
  "linkKindClass",
  "linkKindStyle",
  "initLinkKindChipsHtml",
  `${rowSrc}; return initLinkRowHtml;`,
)(esc, new Map(), "", new Set(), { caps: {} }, (kind) => String(kind), () => "", linkKind.chipStyle, () => "");

// The two helpers the card and the press share, cut together so a change to one cannot leave the other behind.
const planSrc = sliceBetween(assistant, "function initArrowHint(", "async function initReorder(");
const { initArrowHint, initArrowPlan } = new Function(`${planSrc}; return { initArrowHint, initArrowPlan };`)();

const at = (haystack, needle) => {
  const i = haystack.indexOf(needle);
  assert.ok(i > 0, `the row is missing ${needle}`);
  return i;
};

test("a link row puts Edit and Remove in the head, left of the counter and the arrows, and costs one line less", () => {
  const html = initLinkRowHtml(
    { id: "init_1", title: "SSO" },
    {
      id: "lnk_1",
      title: "the pull request",
      url: "https://example.test/pr/1",
      kind: "pull request",
      order: 2,
      description: "the change that ships the work",
    },
    1,
    4,
  );
  const headStart = at(html, '<div class="init-link-head">');
  const headEnd = html.indexOf("</div>", headStart);
  assert.ok(headEnd > headStart, "the head closes before the description");
  const head = html.slice(headStart, headEnd);
  for (const needle of ["data-init-linkedit=", "data-init-linkdel=", "init-link-pos", "data-init-linkup=", "data-init-linkdown="]) {
    assert.ok(head.includes(needle), `the head is missing ${needle}`);
  }
  // NOTHING IS DRAWN UNDER THE DESCRIPTION: the stacked actions block is gone, so one link costs one line less.
  const tail = html.slice(headEnd);
  assert.ok(!tail.includes("data-init-linkedit="), "Edit is not drawn a second time below the head");
  assert.ok(!tail.includes("data-init-linkdel="), "Remove is not drawn a second time below the head");
  assert.ok(tail.includes("init-link-desc"), "the description is still the row's second line");
  // LEFT TO RIGHT: Edit, Remove, the counter, then the arrows.
  const leftToRight = [
    at(head, "data-init-linkedit="),
    at(head, "data-init-linkdel="),
    at(head, "init-link-pos"),
    at(head, "data-init-linkup="),
    at(head, "data-init-linkdown="),
  ];
  assert.deepEqual([...leftToRight].sort((a, b) => a - b), leftToRight, "the two buttons are left of the counter, and the counter is left of the arrows");
  // THE TAB ORDER IS THE DOM ORDER: the title's anchor, then the two buttons, then the arrows.
  const tabOrder = [
    at(html, '<a class="init-link-title"'),
    at(html, "data-init-linkedit="),
    at(html, "data-init-linkdel="),
    at(html, "data-init-linkup="),
    at(html, "data-init-linkdown="),
  ];
  assert.deepEqual([...tabOrder].sort((a, b) => a - b), tabOrder, "the tab order reads the buttons before the arrows");
  assert.ok(!/tabindex=/.test(html), "no tabindex reorders the group");
  // THE KIND CHIP IN THE HEAD DRAWS THE SHARED MAP: its inline style is the classifier's own `chipStyle` answer, the
  // one helper the pane and the Links tab both read (public/core/link-kind.js). The stub hands the renderer that real
  // function, so this case also proves the row's dependency list is complete.
  const chipStart = at(head, '<span class="chip init-link-chip');
  const chip = head.slice(chipStart, head.indexOf("</span>", chipStart));
  assert.ok(chip.includes(`style="${linkKind.chipStyle("pull request")}"`), "the row's kind chip carries the classifier's chipStyle");
});

test("the added stamp is drawn between the kind chip and the title, and a row with none stays quiet", () => {
  const iso = "2026-12-10T07:20:00.000Z";
  const link = {
    id: "lnk_1",
    title: "the pull request",
    url: "https://example.test/pr/1",
    kind: "pull request",
    order: 2,
    description: "the change that ships the work",
    createdAt: iso,
  };
  const html = initLinkRowHtml({ id: "init_1", title: "SSO" }, link, 1, 4);
  const grip = at(html, '<span class="init-link-grip"');
  const chip = at(html, '<span class="chip init-link-chip');
  const when = at(html, '<span class="init-link-when');
  const anchor = at(html, '<a class="init-link-title"');
  // THE HEAD'S ORDER IS UNCHANGED except for the stamp: grip, chip, stamp, title. The stamp is not a control, so the tab
  // order (title, Edit, Remove, up, down) and the grip's own attributes are exactly what they were.
  assert.ok(grip < chip && chip < when && when < anchor, `the stamp sits after the chip and before the title: ${[grip, chip, when, anchor]}`);
  const whenHtml = html.slice(when, html.indexOf("</span>", when));
  assert.ok(whenHtml.includes(`data-init-link-when="${iso}"`), "the row carries the stored stamp");
  assert.ok(whenHtml.includes(`title="added ${iso}"`), "the tooltip carries the full ISO stamp");
  assert.match(whenHtml, />\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, "the drawn text is a readable date and time");
  assert.ok(!/is-empty/.test(whenHtml), "a stamped row is not the empty state");

  // A ROW WITH NO STAMP: no invented date, no dash, no "Invalid Date" - the same span marked empty, hidden by the sheet.
  const bare = initLinkRowHtml({ id: "init_1", title: "SSO" }, { ...link, createdAt: undefined }, 1, 4);
  const bareWhen = bare.slice(at(bare, '<span class="init-link-when'), bare.indexOf("</span>", at(bare, '<span class="init-link-when')));
  assert.ok(bareWhen.includes("init-link-when is-empty"), bareWhen);
  assert.ok(!/Invalid Date|undefined|>NaN</.test(bare), "an absent stamp draws nothing readable");
  assert.match(bareWhen, />\s*$/, "the empty state is an empty span");
});

test("Ctrl+up jumps to the top and Ctrl+down to the bottom of the active list", () => {
  assert.equal(initArrowPlan({ up: true, ctrl: true, position: 4, total: 6 }).to, 1);
  assert.equal(initArrowPlan({ up: false, ctrl: true, position: 2, total: 6 }).to, 6);
  // From the far end the jump is the plain press's own place, and the sentinel ends stay sentinels.
  assert.equal(initArrowPlan({ up: true, ctrl: true, position: 2, total: 6 }).to, 1);
  assert.equal(initArrowPlan({ up: false, ctrl: true, position: 5, total: 6 }).to, 6);
});

test("a plain press is still one step, up or down", () => {
  assert.equal(initArrowPlan({ up: true, ctrl: false, position: 4, total: 6 }).to, 3);
  assert.equal(initArrowPlan({ up: false, ctrl: false, position: 4, total: 6 }).to, 5);
  // The disabled ends row 297 promised answer a sentence rather than a target.
  assert.equal(initArrowPlan({ up: true, ctrl: false, position: 1, total: 6 }).to, null);
  assert.equal(initArrowPlan({ up: false, ctrl: false, position: 6, total: 6 }).to, null);
});

test("the card's two arrows name both gestures and say when there is nothing to do", () => {
  const up = initArrowHint({ up: true, position: 3, total: 5 });
  const down = initArrowHint({ up: false, position: 3, total: 5 });
  assert.match(up, /one place up/);
  assert.match(up, /TOP/);
  assert.match(down, /one place down/);
  assert.match(down, /BOTTOM/);
  for (const hint of [up, down]) assert.match(hint, /archived initiatives are never counted/);
  const first = initArrowHint({ up: true, position: 1, total: 5 });
  const last = initArrowHint({ up: false, position: 5, total: 5 });
  assert.match(first, /already the first/);
  assert.match(first, /Ctrl\+up/);
  assert.match(last, /already the last/);
  assert.match(last, /Ctrl\+down/);
  // The card draws these titles through the two consts above the markup, and the press path reads the plan built on
  // the same helper.
  const hintAt = sliceBetween(assistant, "const upHint = initArrowHint(", "const headActsHtml =");
  assert.match(hintAt, /initArrowHint\(\{ up: true, position, total, pinned \}\)/);
  assert.match(hintAt, /initArrowHint\(\{ up: false, position, total, pinned \}\)/);
  const order = sliceBetween(assistant, "const headActsHtml =", "const fold = (name)");
  assert.match(order, /title="\$\{esc\(upHint\)\}"/);
  assert.match(order, /title="\$\{esc\(downHint\)\}"/);
});

test("a single-initiative list does nothing and says so", () => {
  const up = initArrowPlan({ up: true, ctrl: true, position: 1, total: 1 });
  const down = initArrowPlan({ up: false, ctrl: true, position: 1, total: 1 });
  assert.equal(up.to, null);
  assert.equal(down.to, null);
  assert.match(up.why, /only active initiative/);
  assert.match(up.why, /do nothing/);
  assert.match(down.why, /only active initiative/);
  // The card's titles carry the same sentence, so the reader is told before pressing a disabled arrow.
  assert.equal(initArrowHint({ up: true, position: 1, total: 1 }), up.why);
  assert.equal(initArrowHint({ up: false, position: 1, total: 1 }), down.why);
});

test("an all-archived list does nothing and says so", () => {
  const plan = initArrowPlan({ up: true, ctrl: true, position: 1, total: 0 });
  assert.equal(plan.to, null);
  assert.match(plan.why, /every initiative is archived/);
  assert.match(plan.why, /never counted/);
  // The active view's empty block names the archive rule, so an all-archived store is not drawn as "No initiatives yet".
  const empty = sliceBetween(assistant, "const empty = !showingArchived && !list.length", "const emptyFiltered");
  assert.match(empty, /No active initiatives/);
  assert.match(empty, /arrows move the active list only/);
  assert.match(empty, /never counted/);
  assert.match(empty, /No initiatives yet/, "a genuinely empty store keeps its old sentence");
});

test("the ctrl move uses the existing reorder route with id, to and by, and adopts its answer", () => {
  const press = sliceBetween(
    assistant,
    'const arrow = e.target && e.target.closest ? e.target.closest("[data-init-up], [data-init-down]") : null;',
    "const viewBtn =",
  );
  assert.match(press, /e\.ctrlKey \|\| e\.metaKey/);
  assert.match(press, /initArrowPlan\(\{ up: Boolean\(arrow\.dataset\.initUp\), ctrl, position: at, total: listed\.length, pinned: init\.pinned === true \}\)/);
  assert.match(press, /initReorder\(id, plan\.to, ctrl\)/);
  const reorder = sliceBetween(assistant, "async function initReorder(", "// ARCHIVE, AND THE REFUSAL");
  assert.match(reorder, /"\/api\/initiatives\/reorder", ctrlMove \? \{ id, to, by: "reader" \} : \{ id, to \}/);
  assert.match(reorder, /adoptInitiatives\(d\)/);
});

test("the ctrl targets count the active list only, and the archived record keeps its slot", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-initiatives-ctrl-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  const file = path.join(dir, "initiatives.json");
  const doc = {
    version: 1,
    initiatives: [
      { id: "init_a", title: "Alpha", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z", order: 1 },
      { id: "init_b", title: "Beta", createdAt: "2026-11-02T00:00:00.000Z", updatedAt: "2026-11-02T00:00:00.000Z", order: 2 },
      { id: "init_c", title: "Gamma", createdAt: "2026-11-03T00:00:00.000Z", updatedAt: "2026-11-03T00:00:00.000Z", order: 3 },
    ],
    trees: {},
  };
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  const s = new Initiatives({ file, log: () => {} });
  assert.equal(s.archive({ id: "init_b", by: "reader" }).ok, true);
  // Two active cards, so Ctrl+down's foot is 2 and Ctrl+up's top is 1 - never the three records the file holds.
  assert.deepEqual(s.initiativeList().map((i) => i.id), ["init_a", "init_c"]);
  assert.equal(s.reorder({ id: "init_a", to: 2, by: "reader" }).to, 2);
  assert.deepEqual(s.initiativeList().map((i) => i.id), ["init_c", "init_a"]);
  assert.equal(s.reorder({ id: "init_a", to: 1, by: "reader" }).to, 1);
  assert.deepEqual(s.initiativeList().map((i) => i.id), ["init_a", "init_c"]);
  // The archived record still carries the slot it went away with, so Restore returns it between the two actives.
  assert.equal(s.restore({ id: "init_b", by: "reader" }).ok, true);
  assert.deepEqual(s.initiativeList().map((i) => i.id), ["init_a", "init_b", "init_c"]);
});
