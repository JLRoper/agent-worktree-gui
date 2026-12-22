// THE TURNOVER BAR SAYS EACH FACT ONCE (queue row 1383).
//
// MEASURED on the served 3.43.30 panel: agent-worktree-gui's turnover bar printed 63,059 characters, of which 32,851
// was the status line's roll-call of every branch with its key and 29,088 was 100 sentences about gone branches, each
// naming the branch twice and the sha twice. The bar is a settings editor: the 54 branch rows print the names and the
// keys, so the sentence above them was the same fact a second time, 100 times over.
//
// WHAT THIS FILE PINS, each one a way the fold can look right and be wrong:
//
//   1. THE INVARIANT. The folded bar's text is the SAME with 8 gone branches as with 400 - digits aside, byte for byte.
//      That is what "the bar stops growing with the gone branches" means, and a screenshot cannot say it.
//   2. THE COST OF OPENING. The table costs exactly one row per branch and nothing else: with equal-length names the
//      characters per gone branch are constant, so opening 400 costs 400 rows' worth and no sentence anywhere.
//   3. EVERY FACT the old sentence carried is still there: the branch, its tip in seven characters, the verdict, the
//      full sha and the recorded time (the tip cell's title), and the drop control the row already carries.
//   4. THE COUNT LINE. The status line names counts, not branches, and says how many no longer resolve once.
//
// Read out of public/board-scaffold.js and run with no browser, like test/cleanup-chip.test.js: the section is cut by
// its own `// ----` markers and executed against stubs, so the bar's own logic is what is under test.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { sliceRegion } from "../tools/panel-testkit.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const scaffold = readFileSync(path.join(ROOT, "public", "board-scaffold.js"), "utf8");
const code = sliceRegion(scaffold, "a project's turnover branch");

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const AT = "2026-12-18T04:11:45.563Z";
const SHA = (n) => String(n).padStart(4, "0").repeat(10).slice(0, 40);

// The section is the page's own source, run in the page's own shape: a `state` with a project map and a bar stack.
function harness() {
  const state = { projects: new Map(), turnoverBar: null, turnoverCaps: null, bars: new Map() };
  const factory = new Function(
    "state",
    "esc",
    "document",
    "CSS",
    "apiFetch",
    "barsOf",
    "openBar",
    "closeBar",
    "repaintBars",
    "repaintBar",
    "projectNode",
    "showBanner",
    code +
      "\nreturn { turnoverBarHtml, turnoverLine, turnoverGoneTableHtml, turnoverGoneVerdict, turnoverGoneProjects, turnoverAbsentList };",
  );
  return {
    state,
    ...factory(
      state,
      esc,
      { querySelector: () => null, querySelectorAll: () => [] },
      { escape: (s) => String(s ?? "") },
      async () => ({ ok: true, status: 200, json: async () => ({}) }),
      (name) => state.bars.get(name) || [],
      (name, kind) => {
        const list = state.bars.get(name) || [];
        state.bars.set(name, [...list.filter((k) => k !== kind), kind]);
      },
      () => {},
      () => {},
      () => {},
      () => null,
      () => {},
    ),
  };
}

// THE TEXT A READER READS: tags gone, entities decoded, whitespace collapsed, the way `node.textContent` reads.
function textOf(html) {
  return String(html)
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

// EVERY COUNT IS A DIGIT RUN, and nothing else in the folded bar may move: replacing the runs with `#` says whether
// two bars say the same thing about a different number of gone branches.
const digitsOut = (text) => String(text).replace(/\d+/g, "#");

// A GONE BRANCH'S FACTS, one of each verdict so the table's words are exercised at every size, and names of ONE LENGTH
// so the characters per row are comparable between counts (that is what makes the cost of opening exact).
const VERDICTS = [
  { verdict: "dropped" },
  { verdict: "no-tip", sha: null, at: null },
  { verdict: "carried", carrier: "20261201_0900_TASK-1_alpha" },
  { verdict: "shared", carriers: ["keep-aa", "keep-bb"] },
];
function gone(n) {
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    const shape = VERDICTS[i % VERDICTS.length];
    const sha = shape.sha === null ? null : SHA(i);
    rows.push({
      branch: `gone-${String(i).padStart(4, "0")}`,
      key: null,
      sha,
      at: sha ? AT : null,
      verdict: shape.verdict,
      ...(shape.carrier ? { carrier: shape.carrier } : {}),
      ...(shape.carriers ? { carriers: shape.carriers } : {}),
    });
  }
  return rows;
}

const LIVE = [
  { branch: "20261201_0900_TASK-1_alpha", key: "task 1" },
  { branch: "20261201_0900_TASK-2_beta", key: "task 2" },
];

// One render: the same project with `absent` gone branches, the bar open, and the table folded or open.
function render(absent, { open = false, live = LIVE } = {}) {
  const h = harness();
  h.state.projects.set("demo", {
    name: "demo",
    baseRefKind: "turnover",
    turnoverPolicy: "free",
    turnoverBranches: live,
    turnoverAbsent: absent,
  });
  h.state.bars.set("demo", ["turnover"]);
  h.turnoverGoneProjects.clear();
  if (open) h.turnoverGoneProjects.add("demo");
  h.state.turnoverBar = {
    project: "demo",
    busy: false,
    error: false,
    line: h.turnoverLine("demo"),
    entries: [...live, ...absent.map((row) => ({ branch: row.branch, key: row.key }))],
  };
  const html = h.turnoverBarHtml("demo");
  return { html, text: textOf(html), h };
}

// ---- 1. THE INVARIANT ---------------------------------------------------------------------------------------------
test("the folded bar's text does not grow when gone branches are added", () => {
  const eight = render(gone(8)).text;
  const fourHundred = render(gone(400)).text;
  assert.equal(
    digitsOut(fourHundred),
    digitsOut(eight),
    "400 gone branches print the same folded bar as 8: only the counts' digits move",
  );
  // ...and the count itself is there, once, in the status line and once on the toggle.
  assert.match(eight, /; 8 no longer resolve/);
  assert.match(fourHundred, /; 400 no longer resolve/);
  // A project with none of them says neither.
  const none = render([]).text;
  assert.doesNotMatch(none, /no longer resolve/);
  assert.doesNotMatch(none, /gone/);
  // The growth from none to some is the constant clause, not one clause per branch.
  assert.ok(eight.length - none.length < 60, `the first gone branch costs a clause, not a sentence (${eight.length - none.length})`);
});

// ---- 2. THE COST OF OPENING ---------------------------------------------------------------------------------------
test("opening the table costs exactly one row per branch and nothing else", () => {
  // Two four-row windows, one near the top of a short table and one at the end of a long one, both inside a count with
  // the same number of digits so the toggle's own text cannot move: what is left is the cost of FOUR ROWS, and it is the
  // same at both ends. A sentence per branch could not pass this.
  const openAt = (n) => render(gone(n), { open: true }).text.length;
  const step = (n) => (openAt(n + 4) - openAt(n)) / 4;
  const early = step(40);
  const late = step(400);
  assert.equal(late, early, `four rows cost the same at the top of a short table as at the end of a long one (${early} vs ${late})`);
  assert.ok(early > 0 && early < 60, `a row is a row: ${early} characters`);
  // The open table names each gone branch exactly once, and no sentence is printed anywhere.
  const open = render(gone(40), { open: true }).text;
  for (const row of gone(40)) {
    assert.equal(open.split(row.branch).length - 1, 1, `${row.branch} is printed once`);
  }
  assert.equal((open.match(/no longer resolves under refs\/heads or the remote/g) || []).length, 0, "no row prints the sentence: it is the row's title, not its text");
  const openHtml = render(gone(40), { open: true }).html;
  const toggleTitle = /data-turnover-gone-toggle="demo"[^>]*title="([^"]*)"/.exec(openHtml)?.[1] || "";
  assert.match(toggleTitle, /no longer resolve under refs\/heads or the remote/, "the phrase is said once, on the toggle");
});

// ---- 3. EVERY FACT THE OLD SENTENCE CARRIED -----------------------------------------------------------------------
test("the table carries the branch, its seven-character tip, the verdict and the drop control", () => {
  const rows = gone(4);
  const { html } = render(rows, { open: true });
  // The tip is the first SEVEN characters of the recorded sha, and the full sha plus its time are the cell's title.
  for (const row of rows.filter((r) => r.sha)) {
    const tip = row.sha.slice(0, 7);
    assert.match(html, new RegExp(`>${tip}</td>`), `${row.branch}'s tip is seven characters`);
    assert.ok(html.includes(`its last recorded tip was ${row.sha}, recorded ${AT}`), "the full sha and its time are the title");
  }
  // The four verdicts, each named with the branch that carries the tip when there is one.
  const dropped = render([rows[0]], { open: true }).text;
  assert.match(dropped, /dropped/);
  const noTip = render([rows[1]], { open: true }).text;
  assert.match(noTip, /no tip recorded/);
  assert.match(render([rows[1]], { open: true }).html, />-<\/td>/, "a branch with no recorded tip spends one character on it");
  const carried = render([rows[2]], { open: true }).text;
  assert.match(carried, /tip now carried by 20261201_0900_TASK-1_alpha/);
  const shared = render([rows[3]], { open: true }).text;
  assert.match(shared, /tip shared by keep-aa, keep-bb/);
  // The drop control the rows already carry, addressing the entry the save reads (live rows are 0 and 1, so this gone
  // entry is the third of the stored list).
  assert.match(html, /data-turnover-drop="demo" data-turnover-index="2"/);
  // The key a gone entry serves is a fact too: it rides the branch cell's title, and it is in the save payload.
  const keyed = render([{ ...rows[0], key: "task 7" }], { open: true }).html;
  assert.ok(keyed.includes("gone-0000 - key task 7"), "the key is on the branch cell's title");
  assert.match(keyed, /data-turnover-gone-key="task 7"/, "and the table row carries it for the save");
});

// ---- 4. THE COUNT LINE --------------------------------------------------------------------------------------------
test("the status line counts the branches and does not roll-call them", () => {
  const { h } = render(gone(8));
  const line = h.turnoverLine("demo");
  assert.equal(line, "demo: 2 turnover branches, 2 keyed, 0 unkeyed; 8 no longer resolve");
  assert.doesNotMatch(line, /_alpha|_beta|gone-0000/, "no branch name is printed on the line");
  const unkeyed = render([], { live: [{ branch: "solo", key: "" }] }).h.turnoverLine("demo");
  assert.equal(unkeyed, "demo: 1 turnover branch, 0 keyed, 1 unkeyed");
});

// ---- 5. THE FOLD IS A PRESS, AND IT SAYS WHICH WAY IT GOES -------------------------------------------------------
test("the toggle says how many are behind it and whether it is open", () => {
  const folded = render(gone(8)).html;
  assert.match(folded, /data-turnover-gone-toggle="demo" aria-expanded="false"/);
  assert.match(folded, />8 gone ▸</);
  assert.doesNotMatch(folded, /data-turnover-gone="demo"/, "the table is not drawn while it is folded");
  const open = render(gone(8), { open: true }).html;
  assert.match(open, /aria-expanded="true"/);
  assert.match(open, />8 gone ▾</);
  assert.match(open, /<table class="turnover-gone" data-turnover-gone="demo">/);
});
