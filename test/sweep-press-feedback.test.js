// THE PRESS ANSWERS ITS OWN READ (queue row 1742).
//
// The dry run of a 120-branch checkout is a 27 to 50 second read. The reader pressed the chip, watched a card that did
// not change, and reported the control as inert - the only feedback was a line inside a bar that opens BELOW the strip
// he was looking at. What this file pins is that the press is answered AT the press, and that none of the answers costs
// the read anything:
//
//   1. THE CHIP IS THE BUSY STATE: `is-busy`, `aria-busy="true"`, `disabled`, a spinner and a ticking clock, drawn from
//      `state.sweepBar.busy` - so a repaint of the strip cannot put a squeezable chip back over a read in flight.
//   2. A SECOND PRESS IS REFUSED, NOT A TOGGLE. It used to close the bar, and the answer was discarded with it (its own
//      `state.sweepBar?.project !== name` guard) - a measured 52.3 s of work thrown away by an accidental double press.
//      The refusal touches no state and starts no second read.
//   3. THE WAIT IS LEGIBLE and it is legible IN PLACE: one interval writes two text nodes once a second, and no repaint
//      or re-render rides it.
//   4. THE SENTENCE NAMES THE HALF THAT IS RUNNING, and after the cheap stage it carries the real counts - the numbers
//      the slow half will end on, not an estimate.
//   5. THE BAR IS NOT DISMISSABLE WHILE ITS READ IS IN FLIGHT (the answer would have nowhere to land), and a bar that
//      already sits fully in the window is never scrolled: a press must not move the board under the reader.
//   6. THE ROUTE'S CHEAP STAGE IS THREE GIT READS AND NO VERDICT: no plan, no rows, no counts and no name of any branch -
//      and a request without it still takes the full path.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { createSweepBranchRoutes, SWEEP_PATH } from "../routes/sweep-branches.js";
import { sliceRegion } from "../tools/panel-testkit.mjs";

const scaffold = readFileSync(new URL("../public/board-scaffold.js", import.meta.url), "utf8");
const code = sliceRegion(scaffold, "the sweep's press");

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const NAMES = [
  "sweepBarOf",
  "sweepBarOpen",
  "sweepBusy",
  "sweepClockText",
  "sweepElapsedText",
  "sweepPressHtml",
  "sweepBarLine",
  "sweepBarHtml",
  "paintSweepClocks",
  "startSweepClock",
  "stopSweepClock",
  "paintSweepChip",
  "revealSweepBar",
  "refuseSweepPress",
  "toggleSweepBar",
  "closeSweepBar",
  "pressSweepBranches",
];

/** The page the region runs in: one `state`, one bar stack, one fetch, and a document that answers what is asked of it. */
function harness({ dom = null, answer = () => ({ ok: true, status: 200, body: {} }) } = {}) {
  const seen = { fetches: [], bars: [], closedBars: 0, openedBars: [], repaints: 0, chips: 0, scrolled: 0, timers: 0, cleared: 0, banners: [] };
  const clockNodes = [];
  const doc = dom || {
    querySelector: () => null,
    querySelectorAll: () => clockNodes,
  };
  const stubs = {
    state: { sweepBar: null },
    esc,
    CSS: { escape: (s) => String(s ?? "").replace(/["\\]/g, "\\$&") },
    document: doc,
    window: { innerHeight: 900 },
    apiFetch: async (url, opts = {}) => {
      seen.fetches.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
      const r = await answer(seen.fetches.length, url, opts);
      return { ok: r.ok !== false, status: r.status || 200, json: async () => r.body || {} };
    },
    showBanner: (m) => seen.banners.push(String(m)),
    resync: async () => {},
    programmaticScroll: () => {
      seen.scrolled += 1;
    },
    barsOf: (name) => (seen.bars.includes(name) ? ["sweep"] : []),
    openBar: (name, kind) => {
      if (!seen.bars.includes(name)) seen.bars.push(name);
      seen.openedBars.push(kind);
    },
    closeBar: () => {
      seen.bars = [];
      seen.closedBars += 1;
    },
    repaintBars: () => {
      seen.repaints += 1;
    },
    repaintBar: () => {
      seen.repaints += 1;
    },
    refreshChips: () => {
      seen.chips += 1;
    },
    setInterval: () => {
      seen.timers += 1;
      return { id: seen.timers };
    },
    clearInterval: () => {
      seen.cleared += 1;
    },
  };
  const api = new Function(...Object.keys(stubs), `${code}\nreturn { ${NAMES.join(", ")} };`)(...Object.values(stubs));
  return { ...api, seen, state: stubs.state, clockNodes, doc };
}

const BUSY_PLAN = {
  project: "proj",
  busy: true,
  stage: "plan",
  startedAt: Date.now() - 27_400,
  base: "origin/main",
  baseSha: "2f7ce3a37c9a3dd1c8ca163795e9f6ac44bf42c4",
  heads: 123,
  trees: 64,
  treeless: 60,
  error: false,
  line: "",
  lines: [],
  plan: null,
  counts: null,
  result: null,
};

const LANDED = {
  project: "proj",
  busy: false,
  stage: "plan",
  startedAt: Date.now() - 48_000,
  error: false,
  line: "",
  lines: ["a line"],
  plan: { repo: "/r", base: "origin/main", rows: [{ branch: "x", deletable: "sweep" }, { branch: "main", deletable: "keep" }] },
  counts: { total: 123, deletable: 4, pile2: 54, kept: 63, awaiting: 2 },
  result: null,
};

const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

test("the chip is the busy state on the frame it is pressed", () => {
  const h = harness();
  h.state.sweepBar = { ...BUSY_PLAN };
  h.seen.bars = ["proj"];
  const html = h.sweepPressHtml("proj");
  assert.match(html, /class="btn-sweep is-open is-busy"/, "the chip carries the busy class");
  assert.match(html, /aria-busy="true"/, "and says busy to assistive tech");
  assert.match(html, /disabled/, "and cannot be pressed a second time");
  assert.match(html, /class="sweep-spin"/, "a spinner turns on it");
  assert.match(html, /data-sweep-elapsed="proj">0:2\d</, "and it carries the elapsed clock, not a static label");
  assert.match(text(html), /^sweep 0:2\d$/, `the label is the working state, never the idle one: ${text(html)}`);
  assert.match(html, /The press is refused until it answers/, "its sentence says the press is refused, not that nothing happened");

  h.state.sweepBar = null;
  h.seen.bars = [];
  const idle = h.sweepPressHtml("proj");
  assert.match(idle, /class="btn-sweep"/, "idle, the chip is the control it always was");
  assert.match(idle, /aria-busy="false"/);
  assert.doesNotMatch(idle, /is-busy|disabled|sweep-spin|data-sweep-elapsed/, "an idle chip has none of the busy machinery");
  assert.equal(text(idle), "sweep...");
});

test("a second press during the read is refused, not a toggle: no close, no second read", async () => {
  const h = harness();
  h.state.sweepBar = { ...BUSY_PLAN };
  h.seen.bars = ["proj"];
  const answer = await h.toggleSweepBar("proj");
  assert.equal(answer, false, "the press answers nothing (it is not an open nor a close)");
  assert.equal(h.seen.closedBars, 0, "the bar was not closed");
  assert.deepEqual(h.seen.bars, ["proj"], "the bar is still up");
  assert.equal(h.seen.fetches.length, 0, "and no second read was started");
  assert.equal(h.sweepBusy("proj"), true, "the read is still in flight, which is what the next press will be told");

  // Closing is the same rule: the answer already in flight has nowhere to land without the bar.
  h.closeSweepBar("proj");
  assert.equal(h.seen.closedBars, 0, "close is refused while the read is in flight");
  assert.equal(h.state.sweepBar?.busy, true, "and the state did not move");

  // Idle, the toggle is still a toggle.
  h.state.sweepBar = null;
  h.seen.bars = ["proj"];
  await h.toggleSweepBar("proj");
  assert.equal(h.seen.closedBars, 1, "an idle press still closes the bar");
});

test("the clock ticks in place, from the press, and rewrites nothing else", () => {
  const h = harness();
  assert.equal(h.sweepClockText(27_400), "0:27", "seconds, as the reader counts them");
  assert.equal(h.sweepClockText(62_000), "1:02", "and past a minute");
  assert.equal(h.sweepClockText(0), "0:00");
  h.state.sweepBar = { ...BUSY_PLAN, startedAt: Date.now() - 7_000 };
  const chip = { textContent: "0:00" };
  const bar = { textContent: "0:00" };
  h.clockNodes.push(chip, bar);
  const before = h.seen.repaints;
  h.paintSweepClocks();
  assert.equal(chip.textContent, "0:07", "the chip's clock moved");
  assert.equal(bar.textContent, "0:07", "and so did the bar's, from the same read");
  assert.equal(h.seen.repaints, before, "by writing two text nodes: no repaint, no re-render");

  // Nothing busy: the interval stops itself rather than running on a quiet board.
  h.startSweepClock();
  assert.equal(h.seen.timers, 1, "one interval while a read is in flight");
  h.state.sweepBar = { ...LANDED };
  h.paintSweepClocks();
  assert.equal(h.seen.cleared, 1, "the ticker is cleared once the read answers");
});

test("the bar's sentence names the half that is running, then the counts it will end on", () => {
  const h = harness();
  const reading = h.sweepBarLine("proj", { project: "proj", busy: true, stage: "heads" });
  assert.match(reading, /reading the checkout's local heads and worktrees/, reading);
  assert.match(reading, /the plan follows/, "and says the plan is coming rather than leaving the reader to guess");

  const testing = h.sweepBarLine("proj", { ...BUSY_PLAN });
  assert.match(testing, /123 local heads, 64 worktrees, 60 with no tree/, `the real numbers, from the cheap stage: ${testing}`);
  assert.match(testing, /2f7ce3a37c9a/, "the base's tip, shortened the way the command shortens it");
  assert.match(testing, /slow half/, "and it says which half the seconds are going into");

  const applying = h.sweepBarLine("proj", { ...BUSY_PLAN, stage: "apply" });
  assert.match(applying, /re-measuring every row the plan named/, applying);

  // The landed sentence is the one it always was: the counts, and whether anything was removed.
  const landed = h.sweepBarLine("proj", { ...LANDED });
  assert.equal(
    landed,
    "proj: 123 local heads read, 4 removable now (pile 1), 54 work the base does not have, 63 kept by a fact, 2 awaiting your decision - nothing has been removed.",
  );
  const after = h.sweepBarLine("proj", { ...LANDED, result: { removed: 2, refused: 1 } });
  assert.match(after, /removed 2, refused 1\.$/, after);
});

test("the bar carries the same clock, and neither of its controls can be pressed mid-read", () => {
  const h = harness();
  h.state.sweepBar = { ...BUSY_PLAN };
  const busy = h.sweepBarHtml("proj");
  assert.match(busy, /data-sweep-status>proj: base origin\/main/, "the line is the sentence");
  assert.match(busy, /<span class="sweep-clock" data-sweep-elapsed="proj"/, "with the clock on it");
  assert.match(busy, /class="sweep-remove"[^>]*disabled/, "remove is disabled while the read is in flight");
  assert.match(busy, /data-sweep-close="proj"[^>]*disabled/, "and so is close: the answer has nowhere to land without the bar");
  assert.match(busy, /the dry run is still reading/, "and close says why it will not act");

  h.state.sweepBar = { ...LANDED };
  const landed = h.sweepBarHtml("proj");
  assert.doesNotMatch(landed, /data-sweep-elapsed/, "a landed bar carries no clock");
  assert.match(landed, /data-sweep-apply="proj"[^>]*>remove 1 branch</, "and its remove control is live for the one deletable row");
  assert.doesNotMatch(landed, /data-sweep-close="proj"[^>]*disabled/, "close is live again");
});

test("the bar is scrolled into view when it is off screen, and never when it is already in view", () => {
  let box = { top: 850, bottom: 990 };
  let scrolls = 0;
  const bar = {
    getBoundingClientRect: () => box,
    scrollIntoView: () => {
      scrolls += 1;
    },
  };
  const h = harness({ dom: { querySelector: () => bar, querySelectorAll: () => [] } });
  assert.equal(h.revealSweepBar("proj"), true, "a bar that opens below the fold is brought into view");
  assert.equal(scrolls, 1);
  assert.equal(h.seen.scrolled, 1, "through programmaticScroll, so the board's follow does not read it as the reader leaving");

  box = { top: 300, bottom: 420 };
  assert.equal(h.revealSweepBar("proj"), false, "a bar the reader can already see is left where it is");
  assert.equal(scrolls, 1, "no scroll at all: a press must not move the board under the reader");

  box = { top: -30, bottom: 90 };
  assert.equal(h.revealSweepBar("proj"), true, "a bar half above the top edge is pulled in too");
  assert.equal(scrolls, 2);

  const missing = harness({ dom: { querySelector: () => null, querySelectorAll: () => [] } });
  assert.equal(missing.revealSweepBar("proj"), false, "and no bar means nothing to reveal");
});

// ---- the route's cheap stage -----------------------------------------------------------------------------------

function routeHarness({ git }) {
  const answers = [];
  const sendJson = (res, status, body) => {
    res.status = status;
    res.body = body;
    answers.push({ status, body });
  };
  const fn = createSweepBranchRoutes({
    registry: { projects: [{ name: "proj", path: "/fixture/proj", mainBranch: "main" }] },
    sendJson,
    readBody: async () => ({}),
    authorised: () => true,
    getConfig: () => ({ token: "" }),
    liveTrees: () => [],
    git,
  });
  const call = async (query) => {
    const res = {};
    const url = new URL(`http://127.0.0.1${SWEEP_PATH}${query}`);
    const handled = await fn({ method: "GET", url: url.toString() }, res, SWEEP_PATH, url);
    return { handled, res, body: res.body || {} };
  };
  return { call, answers };
}

test("the route's cheap stage is three git reads and no verdict", async () => {
  const calls = [];
  const git = async (dir, args) => {
    calls.push(args.join(" "));
    const cmd = args.join(" ");
    if (cmd.startsWith("rev-parse")) return { ok: true, out: "2f7ce3a37c9a3dd1c8ca163795e9f6ac44bf42c4\n", err: "" };
    if (cmd.startsWith("for-each-ref"))
      return { ok: true, out: "main\nsquash/topic\nonly/work\n", err: "" };
    if (cmd.startsWith("worktree list"))
      return {
        ok: true,
        out: "worktree /fixture/proj\nHEAD 1111111111111111111111111111111111111111\nbranch refs/heads/main\n\nworktree /fixture/proj/.worktrees/t\nHEAD 2222222222222222222222222222222222222222\nbranch refs/heads/squash/topic\n\nworktree /fixture/detached\nHEAD 3333333333333333333333333333333333333333\ndetached\n\n",
        err: "",
      };
    return { ok: false, out: "", err: "unexpected" };
  };
  const h = routeHarness({ git });
  const { handled, body } = await h.call("?project=proj&stage=heads");
  assert.equal(handled, true, "the route answered");
  assert.equal(body.ok, true);
  assert.equal(body.stage, "heads");
  assert.equal(body.heads, 3, "every local head is counted");
  assert.equal(body.trees, 3, "every worktree is counted, detached ones included");
  assert.equal(body.treeless, 1, "and the one head no worktree stands on is the treeless count");
  assert.equal(body.base, "origin/main", "the base is the project's own, resolved the way the full read resolves it");
  assert.equal(body.baseSha, "2f7ce3a37c9a3dd1c8ca163795e9f6ac44bf42c4", "with its tip");
  assert.equal(typeof body.ms, "number", "and how long the three reads took");
  for (const key of ["plan", "rows", "counts", "lines"]) {
    assert.equal(body[key], undefined, `the cheap stage decides nothing: it carries no ${key}`);
  }
  assert.deepEqual(calls, [
    "rev-parse --verify --quiet origin/main^{commit}",
    "for-each-ref --format=%(refname:short) refs/heads",
    "worktree list --porcelain",
  ], "three reads, none of them a content comparison");
});

test("a request without the stage takes the full path, which is still one producer", async () => {
  // Every read refuses: the full dry run cannot measure this checkout, and it says so instead of falling back to a
  // stage-shaped answer. That is what proves the stage did not swallow the request.
  const git = async () => ({ ok: false, out: "", err: "not a repository" });
  const h = routeHarness({ git });
  const { handled, res, body } = await h.call("?project=proj");
  assert.equal(handled, true);
  assert.equal(res.status, 502, "an unread checkout is refused, never answered with a zero");
  assert.equal(body.ok, false);
  assert.equal(body.stage, undefined, "no stage quiet on a full request");
  assert.ok(Array.isArray(body.lines) && body.lines.length, "and the refusal is in the command's own words");
});
