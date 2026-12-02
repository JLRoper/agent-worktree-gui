// THE KIND PRESS, on the two records that look alike: a tree the READER lifted and a tree the panel's SPAWN
// PRE-LIFTED. Both read `branchKindLifted: true` in the row snapshot; only the pre-lift carries
// `branchKindPreLiftedBy`, and that field is the whole difference (row 860).
//
// WHY THIS FILE EXISTS. public/board/worktrees.js `showKindConfirm` returned on the bare `branchKindLifted` flag, so
// the press died on a pre-lifted tree - while public/board/project-row.js `kindMarkHtml` deliberately keeps the R or I
// as a BUTTON for exactly that record, because the reader may give the lift themselves. The control was drawn and its
// question was never asked. These two cases pin the guard half:
//
//   1. a PRE-LIFTED row (lifted, `branchKindPreLiftedBy: "row 857"`) reaches the ordinary confirm, names the tree it
//      is about, and the confirm's Lift button POSTs /api/worktree/kind-lift for THAT tree;
//   2. a READER-lifted row (lifted, no pre-lift) does nothing at all - no question, no element, no request.
//
// The write behind the request is lib/jobs.js `liftKind`, proved against a real record file in
// test/spawn-row-prelift.test.js ("the press is the reader's answer").
//
// The page's own functions are read out of the source and run with a tiny fake DOM, the way test/tree-list-row-rule
// reads its region: no browser is needed for a guard, and a browser is what tools/verify-branch-kind.mjs is for.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceRegion } from "../tools/panel-testkit.mjs";

const SRC = readFileSync(new URL("../public/board/worktrees.js", import.meta.url), "utf8");
const REGION = sliceRegion(SRC, "lifting a local-only kind", "the kind's lift");

// The smallest DOM the region touches: one row element that can take the confirm after it, one element the confirm
// builder can fill, and a document that counts what was created. Every answer the guard gives is visible in these
// three counters, which is what makes "does nothing" a measurement rather than a claim.
function harness(rows) {
  const created = [];
  const inserted = [];
  const makeEl = () => ({
    className: "",
    dataset: {},
    innerHTML: "",
    remove() {},
    querySelector: () => ({ focus: () => {} }),
    addEventListener() {},
  });
  const rowEl = { after: (el) => inserted.push(el) };
  const document = {
    createElement: () => {
      const el = makeEl();
      created.push(el);
      return el;
    },
    querySelector: () => null,
  };
  const state = { rows: new Map(rows.map((r) => [`demo::${r.path}`, r])) };
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const posts = [];
  const notes = [];
  const apiFetch = async (url, init) => {
    posts.push({ url, body: JSON.parse(init.body), method: init.method });
    return { ok: true, json: async () => ({ ok: true, branchKind: "implementation", branchKindLifted: true }) };
  };
  const factory = new Function(
    "state",
    "document",
    "CSS",
    "esc",
    "wtColspan",
    "markUnder",
    "apiFetch",
    "resync",
    "showNote",
    "showBanner",
    `${REGION}; return { showKindConfirm, confirmKindLift, kindConfirmOf };`,
  );
  const api = factory(
    state,
    document,
    { escape: (s) => s },
    esc,
    () => 12,
    () => {},
    apiFetch,
    async () => {},
    (m) => notes.push(m),
    () => {},
  );
  const trigger = { closest: (sel) => (sel === "tr.row" ? rowEl : null) };
  return { api, trigger, created, inserted, posts, notes };
}

const PRE_LIFTED = {
  project: "demo",
  path: "demo/repo/.worktrees/pre-857",
  branch: "wtgui/preLifted-857abc",
  name: "preLifted",
  branchKind: "implementation",
  branchKindLifted: true,
  branchKindPreLiftedBy: "row 857",
};
const READER_LIFTED = {
  project: "demo",
  path: "demo/repo/.worktrees/reader-abc123",
  branch: "wtgui/readerLifted-abc123",
  name: "readerLifted",
  branchKind: "implementation",
  branchKindLifted: true,
};

test("a press on a PRE-LIFTED tree opens the ordinary confirm and posts the lift for that tree", async () => {
  const h = harness([PRE_LIFTED]);
  const key = "demo::demo/repo/.worktrees/pre-857";
  const el = h.api.showKindConfirm(key, h.trigger);
  assert.ok(el, "the confirm is returned, so the press was answered rather than swallowed");
  assert.equal(h.created.length, 1, "one confirm element was built");
  assert.equal(h.inserted.length, 1, "and inserted under the row the press came from");
  assert.equal(el.dataset.kindConfirm, key, "it names the row it is about");
  assert.equal(el.dataset.kindPath, PRE_LIFTED.path, "and binds the tree's path at the moment it is asked");
  assert.match(el.innerHTML, /Lift the implementation kind/, "the ordinary question, in the kind's words");
  assert.match(el.innerHTML, /preLifted/, "naming the tree the reader pressed");

  await h.api.confirmKindLift(key);
  assert.equal(h.posts.length, 1, "answering the question sends one request");
  assert.equal(h.posts[0].url, "/api/worktree/kind-lift", "to the lift route");
  assert.equal(h.posts[0].method, "POST");
  assert.equal(h.posts[0].body.path, PRE_LIFTED.path, "for the path the question was asked about");
  assert.equal(h.posts[0].body.branch, PRE_LIFTED.branch, "and its branch");
  assert.equal(h.notes.length, 1, "the row is told the lift landed");
});

test("a press on a READER-lifted tree does nothing", () => {
  const h = harness([READER_LIFTED]);
  const el = h.api.showKindConfirm("demo::demo/repo/.worktrees/reader-abc123", h.trigger);
  assert.equal(el, undefined, "the guard returns before the question is built");
  assert.equal(h.created.length, 0, "no confirm element is created");
  assert.equal(h.inserted.length, 0, "nothing is inserted under the row");
  assert.equal(h.api.kindConfirmOf("demo::demo/repo/.worktrees/reader-abc123"), null, "and no question is on record");
});

test("an UNLIFTED tree still opens the confirm, so the fix did not close the ordinary case", () => {
  const h = harness([{ ...READER_LIFTED, branchKindLifted: false }]);
  const el = h.api.showKindConfirm("demo::demo/repo/.worktrees/reader-abc123", h.trigger);
  assert.ok(el, "an unlifted tree is the case the control shipped for");
  assert.equal(h.created.length, 1);
});
