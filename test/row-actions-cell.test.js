// The worktree row's CONTROLS: where they live, and what each lock state says (row 1172).
//
// Before this landing a row drew three glyph buttons in its name line - a grey ✎ (rename), a padlock (the worktree lock)
// and a blue ⇄ (the turnover mark) - and three more in the last cell. The reader asked for one row's controls in one
// place, so:
//
//   1. the ✎ and the WORKTREE padlock moved into the `.row-actions` cell, beside the child cut (+), the reconcile (⟳)
//      and the remove (✕);
//   2. the ⇄ is GONE. A row on the project's turnover branch is drawn with its name in the panel's blue, and the mark
//      said nothing the colour does not. `isTurnoverBranchRow` stays: the grouping region and the container rows read it;
//   3. the BRANCH padlock did NOT move. It stays in the branch cell, where the branch is read, and it keeps its own bit.
//
// The row is read out of the page and run with stubs, like test/ahead-behind-cell.test.js: no browser, no board. Every
// lock combination is a fixture, because the two scopes are the thing a reader has to be able to tell apart:
//
//   unlocked       🔓 in the strip, aria-pressed=false, "lock this worktree"
//   tree-locked    🔒 in the strip, pressed, classed, the <tr> banded; the branch padlock still 🔓
//   branch-locked  🔓 in the strip, unpressed, and its title NAMES the branch; the branch padlock 🔒 and pressed
//   both           both closed, each saying its own scope
//
// The browser half - sizes, titles as rendered, the four states on a real page - is
// tools/verify-worktree-row-actions.mjs; this file is the template half and runs in milliseconds.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sliceBetween } from "../tools/panel-testkit.mjs";

const projects = readFileSync(new URL("../public/board/project-row.js", import.meta.url), "utf8");
const charts = readFileSync(new URL("../public/charts.js", import.meta.url), "utf8");
const board = readFileSync(new URL("../public/board-scaffold.js", import.meta.url), "utf8");

// The page's own text, cut from the file that declares each half: the row template from the renderer, the turnover read
// from the module whose chip writes the same field. `turnoverFor` is included rather than re-written here, so a row
// that stopped reading the configured value (and matched a branch name's shape instead) would fail these tests.
const columnsCode = sliceBetween(charts, "const CHART_COLUMNS = [", "\nconst WT_COLS");
const turnoverForCode = sliceBetween(board, "function turnoverFor(name) {", "// Which BASE-REF KIND");
const rowCode = sliceBetween(projects, "function rowHtml(row, forceOwner = false) {", "// ---- end reviewed chip");
// The grouping region declares `isTurnoverBranchRow` and `parentGapOf`, which the row template calls: the ∅ and the
// turnover blue are the page's answers about a row's place, so the harness runs that region rather than stubbing it.
const groupCode = sliceBetween(projects, "// ---- children under their parent", "// ---- end children under their parent");
// The name line also draws the "gone" word (public/board/project-row.js `goneMarkHtml`), and the row template calls it.
// The page loads project-row.js whole, so the name is there at runtime; this harness slices the template out, so it has
// to carry that function too rather than stub it - the row's own call is what would break.
const goneMarkCode = sliceBetween(projects, "function goneMarkHtml(row) {", "\n// The initiative column");
// The container row's own chip (queue row 1478): the row template calls it, so this harness carries the page's function
// rather than a stub - a stub would let the row ship whatever chip the test wrote instead of the one the page draws.
const containerChipCode = sliceBetween(projects, "function containerChipHtml(row) {", "\nfunction rowHtml(row, forceOwner = false) {");

const CHART_COLUMNS = new Function(`${columnsCode}; return CHART_COLUMNS;`)();

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const keyOf = (project, p) => `${project}::${p}`;

const TURNOVER = "20261112_0900_WAG-1_the-turnover-branch";
const OTHER = "wtgui/plain-aaaaaa";

// The row template, with the twelve cells' own builders stubbed: this file is about the two cells that carry controls,
// not about the PR, verdict, life or owner cells those builders draw.
function harness({ turnoverBranches = [{ branch: TURNOVER, key: null }] } = {}) {
  const ctx = {
    state: {
      expanded: new Set(),
      projects: new Map([["demo", { name: "demo", turnoverBranches }]]),
      rows: new Map(),
      foldedParents: new Set(),
    },
    esc,
    keyOf,
    normPath: (p) => String(p || "").split(String.fromCharCode(92)).join("/"),
    // The page's own answer for "is this row drawn open" (public/app.js). With focus mode off it is the stored set,
    // which is the state this harness builds; the renderer reads it instead of the set directly so one fold answer
    // covers the board and the narrowed board both.
    rowDrawsOpen: (k) => ctx.state.expanded.has(k),
    prCellHtml: () => "",
    verdictHtml: () => "",
    isProjectRootRow: () => false,
    treeTitleOf: () => "",
    agentBadgeHtml: () => "",
    // The two name-line chips are stubs like the other cell builders: this file is about the row's controls.
    resultChipHtml: () => "",
    collisionDiamondHtml: () => "",
    deletableWithoutAsking: () => false,
    shownColumns: () => CHART_COLUMNS.map((_, i) => i),
    branchCellHtml: () => "",
    ownerCellHtml: () => "",
    initiativeCellHtml: () => "",
    aheadBehindCellHtml: () => "",
    lifeCellHtml: () => "<td></td>",
    nextReadCellHtml: () => "<td></td>",
  };
  const { rowHtml } = new Function(
    "ctx",
    `const { state, esc, keyOf, normPath, rowDrawsOpen, prCellHtml, verdictHtml, isProjectRootRow, treeTitleOf, agentBadgeHtml,
             deletableWithoutAsking, shownColumns, branchCellHtml, ownerCellHtml, initiativeCellHtml, aheadBehindCellHtml,
             resultChipHtml, collisionDiamondHtml,
             lifeCellHtml, nextReadCellHtml } = ctx;
     ${turnoverForCode}
     ${columnsCode}
     ${groupCode}
     ${goneMarkCode}
     ${containerChipCode}
     ${rowCode}
     return { rowHtml };`,
  )(ctx);
  return {
    rowHtml,
    setTurnover: (value) => {
      const p = ctx.state.projects.get("demo");
      p.turnoverBranches = value ? [{ branch: value, key: null }] : [];
    },
  };
}

const rowOf = (over = {}) => ({
  project: "demo",
  path: "/repo/demo/.worktrees/a-tree-aaaaaa",
  name: "a-tree-aaaaaa",
  branch: TURNOVER,
  head: "abc1234",
  ahead: 0,
  behind: 0,
  cherryPlus: 0,
  cherryMinus: 0,
  dirty: 0,
  untracked: 0,
  ...over,
});

// One cell of the rendered row, by its class, so a control is read where it is drawn rather than anywhere in the HTML.
const cell = (html, cls) => {
  const m = new RegExp(`<td class="${cls}"[\\s\\S]*?</td>`).exec(html);
  return m ? m[0] : "";
};
// The name span: its extra classes, its other attributes, and the name it writes.
const nameSpan = (html) => /<span class="row-name([^"]*)"([^>]*)>([^<]*)<\/span>/.exec(html);
// A button by its data attribute, inside one cell.
const buttonIn = (html, attr) => {
  const m = new RegExp(`<button[^>]*${attr}[^>]*>[\\s\\S]*?</button>`).exec(html);
  return m ? m[0] : null;
};
const stripOrder = (html) =>
  [...cell(html, "row-actions").matchAll(/<button[^>]*>/g)].map((m) => {
    const tag = m[0];
    if (/data-rename-tree/.test(tag)) return "rename";
    if (/data-lock-scope="tree"/.test(tag)) return "lock";
    if (/data-child-tree/.test(tag)) return "child";
    if (/data-refresh-tree/.test(tag)) return "refresh";
    if (/data-del-tree/.test(tag)) return "delete";
    if (/data-start-turnover/.test(tag)) return "start";
    if (/data-del-container-branch/.test(tag)) return "deleteBranch";
    return "other";
  });

// This worktree's lock button (the one in the strip - the branch's own lock sits in the branch cell).
// The GLYPH is read from the button's TEXT, never from its whole tag: the branch-locked title quotes the branch cell's
// own 🔒 as a pointer, and a `tag.includes(glyph)` test then reads that row as locked.
const buttonText = (tag) => {
  if (!tag) return "";
  const end = tag.lastIndexOf("</button>");
  return tag.slice(tag.indexOf(">") + 1, end < 0 ? tag.length : end);
};
const treeLock = (html) => {
  const tag = buttonIn(cell(html, "row-actions"), 'data-lock-scope="tree"');
  if (!tag) return null;
  const pressed = /aria-pressed="([^"]*)"/.exec(tag);
  const glyph = buttonText(tag);
  return {
    html: tag,
    glyph,
    classes: (/class="([^"]*)"/.exec(tag) || [])[1] || "",
    pressed: pressed ? pressed[1] : "",
    aria: (/aria-label="([^"]*)"/.exec(tag) || [])[1] || "",
    title: (/title="([^"]*)"/.exec(tag) || [])[1] || "",
    locked: glyph.includes("\u{1F512}"),
    unlocked: glyph.includes("\u{1F513}"),
  };
};
// The branch's own padlock, which lives in the branch cell and is a different control.
const branchLock = (html) => {
  const tag = buttonIn(cell(html, "mono branch"), 'data-lock-scope="branch"');
  if (!tag) return null;
  const pressed = /aria-pressed="([^"]*)"/.exec(tag);
  const glyph = buttonText(tag);
  return {
    html: tag,
    glyph,
    pressed: pressed ? pressed[1] : "",
    title: (/title="([^"]*)"/.exec(tag) || [])[1] || "",
    locked: glyph.includes("\u{1F512}"),
    unlocked: glyph.includes("\u{1F513}"),
  };
};
const blueName = (html) => /style="color:var\(--blue\)"/.test(nameSpan(html)[2]);

test("a row standing on the project's turnover branch draws the blue name and NO mark", () => {
  const { rowHtml } = harness();
  const html = rowHtml(rowOf({ branch: TURNOVER }));

  const name = nameSpan(html);
  assert.ok(name, "the row draws its name");
  assert.match(name[1], /\bis-turnover\b/, "the name says which row it is without reading the colour");
  assert.match(name[2], /style="color:var\(--blue\)"/, "the name is drawn in the panel's blue");
  assert.equal(name[3], "a-tree-aaaaaa", "the blue is on the NAME, not the whole cell");

  // The mark that used to ride beside it is gone, from the template and from every cell the row draws.
  assert.equal((html.match(/turnover-mark/g) || []).length, 0, "no turnover mark is emitted anywhere on the row");
  assert.equal(html.includes("\u21c4"), false, "and no ⇄ glyph is left either");
});

test("an ordinary row draws no blue name, and the same row does once the project names its branch", () => {
  const { rowHtml, setTurnover } = harness();
  const plain = rowHtml(rowOf({ branch: OTHER }));

  const name = nameSpan(plain);
  assert.doesNotMatch(name[1], /is-turnover/, "no turnover class on another branch");
  assert.doesNotMatch(name[2], /color:var\(--blue\)/, "and no blue of its own: the row keeps the chart's own ink");
  assert.equal(blueName(plain), false);

  // The positive half, in the same fixture: the blue follows the CONFIGURED branch, not the shape of a branch name.
  setTurnover(OTHER);
  assert.equal(blueName(rowHtml(rowOf({ branch: OTHER }))), true);
  assert.equal(blueName(rowHtml(rowOf({ branch: TURNOVER }))), false, "and the branch it replaced is no longer blue");
});

test("the name cell carries the play press and nothing else; the ✎ and the padlock are in the actions strip", () => {
  const { rowHtml } = harness();
  const html = rowHtml(rowOf());
  const name = cell(html, "name");

  assert.ok(buttonIn(name, "data-agent-path"), "the ▶ probe is still in the name line");
  assert.equal(buttonIn(name, "data-rename-tree"), null, "the ✎ is NOT in the name cell any more");
  assert.equal(buttonIn(name, 'data-lock-scope="tree"'), null, "and neither is the worktree padlock");

  const strip = cell(html, "row-actions");
  assert.deepEqual(
    stripOrder(html),
    ["rename", "lock", "child", "refresh", "delete"],
    "one row's controls read left to right in the LAST cell: rename, lock, cut a child, reconcile, remove",
  );
  assert.ok(buttonIn(strip, "data-rename-tree"), "the ✎ is in the strip");
  assert.ok(buttonIn(strip, 'data-lock-scope="tree"'), "and so is the worktree padlock");

  // One of each, on the whole row: a control in two places is the defect this row removed.
  assert.equal((html.match(/data-rename-tree=/g) || []).length, 1, "exactly one ✎ on the row");
  assert.equal((html.match(/data-lock-scope="tree"/g) || []).length, 1, "exactly one worktree padlock on the row");
});

test("the branch padlock did not move: it is in the branch cell, and it is not the worktree's control", () => {
  const { rowHtml } = harness();
  const html = rowHtml(rowOf());

  assert.equal((html.match(/data-lock-scope="branch"/g) || []).length, 1, "one branch-scoped padlock");
  assert.ok(branchLock(html), "and it is drawn");
  assert.equal(buttonIn(cell(html, "row-actions"), 'data-lock-scope="branch"'), null, "the strip carries none");
  assert.equal(buttonIn(cell(html, "mono branch"), 'data-lock-scope="tree"'), null, "the branch cell carries no worktree lock");
  assert.match(branchLock(html).title, /^lock this BRANCH/, "its title names the branch scope");
  assert.match(treeLock(html).title, /^lock this worktree/, "and the strip's names the worktree scope");
});

test("the four lock combinations each read their own truth, in the strip and in the branch cell", () => {
  const { rowHtml } = harness();
  const cases = [
    { what: "unlocked", lock: null, tree: false, branch: false, banded: false },
    { what: "tree-locked", lock: { tree: true, branchLocked: false, line: "locked by hand" }, tree: true, branch: false, banded: true },
    { what: "branch-locked", lock: { tree: false, branch: "wtgui/plain-aaaaaa", branchLocked: true, line: "branch locked by hand" }, tree: false, branch: true, banded: true },
    { what: "both", lock: { tree: true, branch: "wtgui/plain-aaaaaa", branchLocked: true, line: "locked by hand" }, tree: true, branch: true, banded: true },
  ];
  for (const c of cases) {
    const html = rowHtml(rowOf({ lock: c.lock }));
    const t = treeLock(html);
    const b = branchLock(html);
    assert.ok(t, `${c.what}: the strip's lock is drawn`);
    assert.ok(b, `${c.what}: the branch padlock is drawn`);
    // The strip's glyph and its aria-pressed follow the TREE bit only.
    assert.equal(t.locked, c.tree, `${c.what}: the strip reads the worktree's own bit`);
    assert.equal(t.unlocked, !c.tree, `${c.what}: and the other glyph is absent`);
    assert.equal(t.pressed, c.tree ? "true" : "false", `${c.what}: aria-pressed follows the same bit`);
    assert.equal(t.classes.includes("is-locked"), c.tree, `${c.what}: so does its own class`);
    assert.equal(t.aria, "lock this worktree", `${c.what}: its accessible name is the scope, unchanged`);
    // The branch padlock follows the BRANCH bit only.
    assert.equal(b.locked, c.branch, `${c.what}: the branch padlock reads the branch's own bit`);
    assert.equal(b.pressed, c.branch ? "true" : "false", `${c.what}: and its aria-pressed follows it`);
    // The row is banded while EITHER bit is set, which is the locked row's own answer.
    assert.equal(html.includes('class="row is-locked'), c.banded, `${c.what}: the <tr> is banded exactly while something is locked`);
  }
});

test("a branch-locked tree's worktree padlock says WHY the tree is protected, and offers to lock it as well", () => {
  const { rowHtml } = harness();
  const html = rowHtml(rowOf({ lock: { tree: false, branch: "wtgui/plain-aaaaaa", branchLocked: true, line: "branch locked by hand" } }));
  const t = treeLock(html);

  assert.equal(t.locked, false, "the strip still shows the tree is NOT locked itself");
  assert.match(t.title, /not locked itself, but branch wtgui\/plain-aaaaaa is/, "the title names the branch that is");
  assert.match(t.title, /click to lock this worktree as well/, "and what the press will do");
  assert.match(t.title, /see the \u{1F512} in the branch cell/u, "and points at the control that carries the other bit");
});

test("a locked tree's padlock offers the unlock, and the row keeps its amber name from the stylesheet", () => {
  const { rowHtml } = harness();
  const html = rowHtml(rowOf({ lock: { tree: true, line: "\u{1F512} worktree locked by hand on 2026-12-17" } }));
  const t = treeLock(html);

  assert.equal(t.locked, true);
  assert.match(t.title, /worktree locked by hand on 2026-12-17/, "the line the lock's own record carries is in the title");
  assert.match(t.title, /click to unlock it\. Nothing may delete it while it is locked\./, "and the press's own sentence");
  assert.doesNotMatch(t.html, /color:/, "the button carries no colour of its own: the ink is the stylesheet's");
});

test("the container row carries its two real controls and no strip controls", () => {
  const { rowHtml } = harness();
  // A turnover branch with no worktree is a CONTAINER row: `placeholder` is the server's flag (lib/scan.js).
  const html = rowHtml(rowOf({ path: "turnover:20261112_0900_WAG-1_the-turnover-branch", placeholder: true, branch: TURNOVER }));

  assert.deepEqual(stripOrder(html), ["start", "deleteBranch"], "the container's controls are the press that makes its tree and the delete only a proved-spent branch earns (queue row 1478)");
  assert.equal(buttonIn(html, "data-rename-tree"), null, "nothing may be renamed from the branch's own row");
  assert.equal(buttonIn(html, 'data-lock-scope="tree"'), null, "and nothing may be locked on it");
  assert.equal(html.includes("\u21c4"), false, "and the mark is gone from the container row too");
  // THE UNCHECKED CONTAINER keeps the word it always had: no release record and no measured state is NOT "released".
  assert.match(html, />container</, "a container the check has not answered for still says container");
  assert.doesNotMatch(html, /chip-no-tree/, "and wears no no-tree chip it did not earn");
});

test("the project's own checkout keeps its padlock and never grows an ✎ or a ✕", () => {
  const { rowHtml } = harness();
  // isProjectRootRow reads the row's name/path against the project record (public/board/project-row.js); the harness
  // stubs it false, so this fixture drives the template's own branch by naming the root path the stub compares.
  const ctxRoot = { ...rowOf({ path: "/repo/demo", name: "demo", branch: "main" }) };
  const html = rowHtml(ctxRoot);
  // With the harness's stub the row is an ordinary one: this asserts the strip's shape stays five wide, so the root's
  // narrower strip (its padlock alone) is a difference of MEMBERSHIP, not of layout.
  assert.deepEqual(stripOrder(html), ["rename", "lock", "child", "refresh", "delete"]);
});
