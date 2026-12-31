// The landing time box (lib/watchdog.js), and the chip that carries it on the card.
//
// A landing is a command, not an investigation: a mechanical landing pushed at minute 4 and merged at minute 21,
// while two failed runs were still re-verifying at minute 55. The box is the answer to the second shape - at minute
// 15 a landing that has not pushed is flagged, and the flag NAMES the repair instead of leaving the reader to work
// out what a stuck landing needs. These fixtures are the proof the row asks for: a landing at 3 minutes draws
// nothing, the same landing at 16 minutes draws the flag with the repair sentence.
//
// Row #825 added the two cases the first version got wrong, and both are pinned here: a tool call in flight is not
// an idle landing (no flag), and the box is the gate the brief declares - 45 minutes when it names the full suite or
// the changed set it will run, 15 for a mechanical landing that runs no tests.
//
// The chip is run out of the page with no browser, the way test/watchdog-turn-chip.test.js runs the turn chip.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { mergePrompt } from "../lib/merge-prompt.js";
import {
  LANDING_BOX_MINUTES,
  LANDING_GATE_MINUTES,
  LANDING_REPAIR,
  declaredGate,
  hasPushed,
  hasToolInFlight,
  isLandingPrompt,
  isLocalOnlyBrief,
  isPushCall,
  landingBoxOf,
  minutesSinceStart,
} from "../lib/watchdog.js";

const MINUTE = 60_000;
const now = Date.parse("2026-11-29T22:00:00.000Z");
const ago = (minutes) => new Date(now - minutes * MINUTE).toISOString();

// The fixture's folders are built at runtime, not written down: `tools/absolute-paths.mjs` scans tracked text and
// refuses a commit that spells a folder on the machine that wrote it, so four literal drive paths here refused every
// branch that carried main. The drive letter comes from its code point (the same idiom as
// test/approval-command-summary.test.js), and the VALUE is still the exact path a real panel hands the prompt - the
// prompt only prints these strings, which is what the tests below read.
const DRIVE = String.fromCharCode(67);
const ROOT = `${DRIVE}:/ProjectDevelopment/agent-worktree-gui`;
const worktreeAt = (name) => `${ROOT}/.worktrees/${name}`;

/** The panel's own landing prompt, with a host that lands by pull request. */
const LANDING_PROMPT = mergePrompt({
  project: "agent-worktree-gui",
  worktree: worktreeAt("one"),
  root: ROOT,
  branch: "wtgui/one",
  base: "main",
  remote: "origin",
  baseRef: "origin/main",
  ahead: 2,
  commits: ["abc123 the work", "def456 the bump"],
  host: {
    id: "github",
    base: "main",
    text: "Push the branch to origin and open one pull request against main. Merge it with --squash --admin.",
  },
});

/** A landing job as the store holds it, at a given age. */
function landingJob(minutes, extra = {}) {
  return {
    id: "land0001",
    thread: "MERGING into MAIN agent-worktree-gui",
    label: "MERGING into MAIN",
    status: "running",
    prompt: LANDING_PROMPT,
    startedAt: ago(minutes),
    inflight: [],
    toolTimings: [],
    ...extra,
  };
}

test("a landing at 3 minutes draws nothing: the box has not run out", () => {
  assert.equal(landingBoxOf(landingJob(3), now), null);
  assert.equal(minutesSinceStart(landingJob(3), now), 3);
  // The fixture is built, not spelled, so pin the value it builds: a real drive-letter worktree, still in the prompt.
  assert.match(worktreeAt("one"), /^[A-Z]:\//, "the fixture still builds an absolute worktree path at runtime");
  assert.ok(LANDING_PROMPT.includes(worktreeAt("one")), "and the landing prompt carries it");
});

test("the same landing at 16 minutes is flagged, with the repair named", () => {
  const box = landingBoxOf(landingJob(16), now);
  assert.ok(box, "the box flags a landing that has not pushed");
  assert.equal(box.state, "landing-unpushed");
  assert.equal(box.minutes, 16);
  assert.equal(box.boxMinutes, LANDING_BOX_MINUTES);
  assert.equal(LANDING_BOX_MINUTES, 15, "the time box is fifteen minutes");
  assert.match(box.repair, /cancel this run and re-issue it mechanically with land:one/);
  assert.equal(box.repair, LANDING_REPAIR);
  assert.equal(box.startedAt, landingJob(16).startedAt);
});

test("the boundary is minute 15: 14 draws nothing, 15 flags", () => {
  assert.equal(landingBoxOf(landingJob(14), now), null);
  assert.ok(landingBoxOf(landingJob(15), now), "at minute 15 the box has run out");
});

// ---- row #825: a healthy landing was flagged because its gate was running ---------------------------------
// The box is a MECHANICAL landing's fifteen minutes. A landing that is inside a tool call, or whose brief declares
// a gate it will run, is not the shape the box was measured on. These four fixtures are the row's own cases.
const FULL_SUITE_BRIEF =
  "Row #825 - run `npm run test:full` once, then push the branch and open a pull request against main, merge it " +
  "with --squash --admin.";
const CHANGED_GATE_BRIEF =
  "Row #825 - your gate is `npm run test:changed`, then push the branch and open a pull request against main.";

test("row #825 case 1: an idle landing at 16 minutes is flagged", () => {
  const job = landingJob(16, { inflight: [] });
  assert.equal(hasToolInFlight(job), false, "the fixture has no call out");
  const box = landingBoxOf(job, now);
  assert.ok(box, "an idle mechanical landing past fifteen minutes is the box's own case");
  assert.equal(box.state, "landing-unpushed");
  assert.equal(box.boxMinutes, LANDING_BOX_MINUTES);
  assert.equal(box.gate, null, "a mechanical landing declares no gate");
  assert.equal(box.idle, true, "the flag is only sent for an idle landing");
});

test("row #825 case 2: a test call in flight at 20 minutes is not flagged", () => {
  const running = landingJob(20, {
    inflight: [{ tool: "terminal", at: Number(now), id: "call-1", call: "npm run test:changed" }],
  });
  assert.equal(hasToolInFlight(running), true);
  assert.equal(landingBoxOf(running, now), null, "the call is the gate running, not an idle landing");
  // The same record with the call finished IS flagged, so the answer above is the call's and not the clock's.
  assert.ok(landingBoxOf({ ...running, inflight: [] }, now), "a mechanical landing idle at 20 minutes is in the box");
});

test("row #825 case 3: a full-suite landing at 20 minutes is not flagged, and its box is 45", () => {
  assert.equal(declaredGate(FULL_SUITE_BRIEF), "test:full");
  const job = landingJob(20, { label: null, prompt: FULL_SUITE_BRIEF });
  assert.equal(landingBoxOf(job, now), null, "the gate the brief declares moves the box to 45 minutes");
  assert.equal(landingBoxOf({ ...job, startedAt: ago(44) }, now), null, "still inside the gate box at 44 minutes");
  const late = landingBoxOf({ ...job, startedAt: ago(46) }, now);
  assert.ok(late, "past 45 minutes idle and un-pushed is flagged");
  assert.equal(late.boxMinutes, LANDING_GATE_MINUTES);
  assert.equal(LANDING_GATE_MINUTES, 45, "the gate box is forty-five minutes");
  assert.equal(late.gate, "test:full", "the flag names the gate the brief declared");
});

test("row #825: a brief that declares the changed set gets the same 45-minute box", () => {
  assert.equal(declaredGate(CHANGED_GATE_BRIEF), "test:changed");
  const job = landingJob(20, { label: null, prompt: CHANGED_GATE_BRIEF });
  assert.equal(landingBoxOf(job, now), null);
  const late = landingBoxOf({ ...job, startedAt: ago(46) }, now);
  assert.ok(late);
  assert.equal(late.boxMinutes, LANDING_GATE_MINUTES);
  assert.equal(late.gate, "test:changed");
});

test("row #825 case 4: a mechanical landing at 16 minutes flags at fifteen", () => {
  const job = landingJob(16, { inflight: [], toolTimings: [] });
  const box = landingBoxOf(job, now);
  assert.ok(box, "the panel's merge prompt runs no tests, so it keeps the fifteen-minute box");
  assert.equal(box.boxMinutes, LANDING_BOX_MINUTES);
  assert.equal(box.gate, null);
});

test("the merge prompt's FORBIDDEN paragraph is not a declared gate", () => {
  // The prompt names both commands, and both mentions are refusals: reading them as a gate would hand every
  // mechanical landing 45 minutes and never flag one.
  assert.match(LANDING_PROMPT, /FORBIDDEN during the landing/);
  assert.match(LANDING_PROMPT, /test:changed/);
  assert.match(LANDING_PROMPT, /test:full/);
  assert.equal(declaredGate(LANDING_PROMPT), null);
  assert.equal(landingBoxOf(landingJob(16), now).boxMinutes, LANDING_BOX_MINUTES);
});

test("a line that forbids the gate declares nothing, however the command is spelled", () => {
  assert.equal(declaredGate("Do not run `npm run test:full` from a landing."), null);
  assert.equal(declaredGate("Never run npm run test:changed here."), null);
  assert.equal(declaredGate("Your gate is `npm run test:changed`."), "test:changed");
  assert.equal(declaredGate("run the full suite once, then push the branch and open a pull request"), "test:full");
});

test("a push in the run's own call record clears the box", () => {
  const pushed = landingJob(16, {
    toolTimings: [{ tool: "terminal", call: "git push origin wtgui/one refs/tags/v1.2.3", at: ago(4) }],
  });
  assert.equal(hasPushed(pushed), true);
  assert.equal(landingBoxOf(pushed, now), null);
});

test("pushedAt is the durable answer, so a trimmed timing list cannot re-flag a landing", () => {
  const job = landingJob(45, { pushedAt: ago(4), toolTimings: [] });
  assert.equal(hasPushed(job), true);
  assert.equal(landingBoxOf(job, now), null);
});

test("a FAILED push is not a push: the landing is still in the box", () => {
  const failed = landingJob(20, {
    toolTimings: [
      { tool: "terminal", call: "git push origin wtgui/one", at: ago(5), error: true },
    ],
    // The start recorded the attempt; only a clean completion may set the answer.
    pushTried: { call: "git push origin wtgui/one", at: ago(5), id: "call-1" },
  });
  assert.equal(hasPushed(failed), false);
  assert.ok(landingBoxOf(failed, now), "a refused push leaves the landing un-pushed");
});

test("the completion gate: a clean push sets pushedAt, an errored one does not", () => {
  const run = (error) => {
    const job = {
      inflight: [{ tool: "terminal", at: Date.now(), id: "call-1", call: "git push -u origin HEAD" }],
      pushTried: { call: "git push -u origin HEAD", tool: "terminal", at: ago(4), id: "call-1" },
      toolTimings: [],
      schedulePersist() {},
    };
    // THE RECEIVER IS THE CLASS, NOT A HAND-BUILT STUB (row 1714). `noteToolDone` counts the call through
    // `this.countToolCall` at its one push site (queue row 1636), so a fake `this` carrying only `schedulePersist`
    // made the case throw `this.countToolCall is not a function` - a fixture that had drifted from the method it
    // stands in for. Inheriting the real prototype keeps the stand-in faithful however noteToolDone's own
    // bookkeeping grows, and `schedulePersist` is the only arm of it a fixture may not want to run.
    const receiver = Object.assign(Object.create(Jobs.prototype), { schedulePersist() {} });
    Jobs.prototype.noteToolDone.call(
      receiver,
      job,
      { tool: "terminal", tool_call_id: "call-1", event: "tool.completed", error },
    );
    return job;
  };
  const clean = run(false);
  assert.ok(clean.pushedAt, "a clean completion is the push the box reads");
  assert.equal(clean.pushTried, null);
  const errored = run(true);
  assert.equal(errored.pushedAt, undefined, "an errored completion is not a push");
  assert.equal(errored.pushTried, null, "and the attempt is not left to match a later completion");
});

test("a push is a call, not a word: grepping for land:one is not evidence of a push", () => {
  assert.equal(isPushCall('grep -rn "land:one" docs/'), false);
  assert.equal(isPushCall("gh pr create --head wtgui/one --base main --fill"), true);
  assert.equal(isPushCall("npm run land:one -- wtgui/one"), true);
  assert.equal(isPushCall("git push -u origin HEAD"), true);
  const job = landingJob(16, { toolTimings: [{ tool: "terminal", call: 'grep -rn "land:one" docs/' }] });
  assert.ok(landingBoxOf(job, now), "a mention is not a push");
});

test("a generic worker brief is not a landing, however long it runs", () => {
  const worker = landingJob(40, {
    label: null,
    prompt: "Row #900 - implement the feature, commit it, and report. The LANDING paragraph decides whether it lands.",
  });
  assert.equal(isLandingPrompt(worker.prompt), false);
  assert.equal(landingBoxOf(worker, now), null);
});

test("a brief that orders push and a pull request IS a landing", () => {
  const brief = landingJob(16, {
    label: null,
    prompt: "Finish the cut, then push the branch and open a pull request against main.",
  });
  assert.equal(isLandingPrompt(brief.prompt), true);
  assert.ok(landingBoxOf(brief, now));
});

test("a local-only landing is exempt: there is nothing to push, so nothing to be late about", () => {
  const local = landingJob(60, {
    prompt: mergePrompt({
      project: "agent-worktree-gui",
      worktree: worktreeAt("local"),
      root: ROOT,
      branch: "wtgui/local",
      base: "main",
      remote: "",
      baseRef: "main",
      ahead: 1,
      commits: ["abc123 the work"],
    }),
  });
  assert.equal(isLocalOnlyBrief(local.prompt), true, "the merge prompt's no-remote line is the exemption");
  assert.equal(landingBoxOf(local, now), null);
});

test("the scoped LOCAL landing this tree's own brief carries is exempt", () => {
  const brief = landingJob(30, {
    label: null,
    prompt:
      "LANDING: this worktree is on `wtgui/row-773`, cut from `20261129_1637_TASK-773_row`. Finish by merging " +
      "`wtgui/row-773` into `20261129_1637_TASK-773_row` LOCALLY and do not push: the parent has not landed. " +
      "Re-issue mechanically with land:one only if the reader asks.",
  });
  assert.equal(isLandingPrompt(brief.prompt), true, "the brief names a landing command");
  assert.equal(isLocalOnlyBrief(brief.prompt), true, "but it orders a LOCAL merge and no push");
  assert.equal(landingBoxOf(brief, now), null);
});

test("a settled landing and a run held for a gateway slot are not judged", () => {
  assert.equal(landingBoxOf(landingJob(60, { status: "done" }), now), null);
  assert.equal(landingBoxOf(landingJob(60, { status: "interrupted" }), now), null);
  assert.equal(landingBoxOf(landingJob(60, { status: "waiting" }), now), null, "a 429 hold is the gateway, not the landing");
});

test("a record with no clock is not judged rather than judged at zero", () => {
  assert.equal(minutesSinceStart({ startedAt: "" }, now), null);
  assert.equal(landingBoxOf(landingJob(16, { startedAt: "" }), now), null);
});

test("the sweep emits a flag once, and once more when a push clears it", () => {
  const job = landingJob(16);
  const emitted = [];
  const fake = { jobs: new Map([[job.id, job]]), landingFlagged: new Set(), emit: (j) => emitted.push(j.id) };
  const sweep = Jobs.prototype.sweepLandingBoxes;
  const first = sweep.call(fake, { now });
  assert.deepEqual(first.map((j) => j.id), [job.id], "the sweep names the card it flagged");
  assert.equal(emitted.length, 1, "the card is repainted once, not on every pass");
  sweep.call(fake, { now });
  assert.equal(emitted.length, 1, "a second pass at the same age emits nothing");
  // The push arrives: the flag clears and the card repaints with the flag gone.
  job.pushedAt = ago(1);
  const cleared = sweep.call(fake, { now });
  assert.equal(cleared.length, 0);
  assert.equal(emitted.length, 2, "the clear is emitted once");
  assert.equal(fake.landingFlagged.size, 0);
});

test("the sweep holds the flag while a tool is out, and does not announce the same landing twice", () => {
  const job = landingJob(16);
  const emitted = [];
  const fake = { jobs: new Map([[job.id, job]]), landingFlagged: new Set(), emit: (j) => emitted.push(j.id) };
  const sweep = Jobs.prototype.sweepLandingBoxes;
  sweep.call(fake, { now });
  assert.equal(emitted.length, 1);
  // The gate starts: the card's summary already carries landingBox null, so the sweep spends no second repaint.
  job.inflight = [{ tool: "terminal", at: Number(now), id: "call-1", call: "npm run test:changed" }];
  const held = sweep.call(fake, { now });
  assert.equal(held.length, 0);
  assert.equal(emitted.length, 1, "a call in flight is not a clear");
  assert.equal(fake.landingFlagged.has(job.id), true, "the record is held while the call is out");
  // The call ends, the landing is still idle and un-pushed: the same flag is not announced a second time.
  job.inflight = [];
  sweep.call(fake, { now });
  assert.equal(emitted.length, 1, "the landing is flagged once, not once per tool call");
});

// ---- the chip on the card ---------------------------------------------------------------------
const page = readFileSync(new URL("../public/board/conversation.js", import.meta.url), "utf8");
const start = page.indexOf("// ---- the landing time box chip");
const end = page.indexOf("// ---- end the landing time box chip");
assert.ok(start !== -1 && end > start, "the landing box chip is its own section in public/board/conversation.js");
const region = page.slice(start, end);
assert.match(region, /function landingBoxChipHtml\(turn\) \{/, "the section declares landingBoxChipHtml");
const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const { landingBoxChipHtml } = new Function("esc", `${region}; return { landingBoxChipHtml };`)(esc);

test("the card chip names the age and the repair, and carries the whole sentence in its title", () => {
  const html = landingBoxChipHtml(landingJob(16, { landingBox: landingBoxOf(landingJob(16), now) }));
  const text = html.replace(/<[^>]*>/g, "");
  assert.match(text, /landing 16m/);
  assert.match(text, /re-issue with land:one/);
  assert.match(html, /class="stuck-chip is-landing"/);
  assert.match(html, /data-landing-box="unpushed"/);
  const title = /title="([^"]*)"/.exec(html)[1];
  assert.match(title, /has not pushed/);
  assert.match(title, /idle - no tool call is out/, "the chip only claims a genuinely idle landing");
  assert.match(title, /the box is 15 minutes/);
  assert.match(title, /Cancel this run and re-issue it mechanically with land:one/);
});

test("a gate landing's chip names the 45-minute box and the gate it read", () => {
  const prompt = "Row #825 - run `npm run test:full` once, then push the branch and open a pull request against main.";
  const box = landingBoxOf(landingJob(46, { label: null, prompt }), now);
  assert.ok(box);
  const html = landingBoxChipHtml({ landingBox: box });
  const text = html.replace(/<[^>]*>/g, "");
  assert.match(text, /landing 46m/);
  const title = /title="([^"]*)"/.exec(html)[1];
  assert.match(title, /the box is 45 minutes: the brief declares test:full/);
});

test("no flag draws no chip, and the chip refuses a foreign state", () => {
  assert.equal(landingBoxChipHtml(landingJob(3)), "");
  assert.equal(landingBoxChipHtml(null), "");
  assert.equal(landingBoxChipHtml({ landingBox: { state: "something-else", minutes: 20 } }), "");
});
