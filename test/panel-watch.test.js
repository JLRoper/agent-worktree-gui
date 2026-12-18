// The board's watchdog sweep, driven directly: no panel, no HTTP, no clock of its own.
//
// What this file is the contract for:
//
//   1. A FAILED RUN THE JOB STORE NO LONGER HOLDS is reported once and then never again. The panel resurrects
//      runs from the gateway that its own store has let go; nothing on the board can act on one, and the same
//      two ids being named every ten minutes for hours is the defect this sweep is fixing.
//   2. A FAILED RECORD THAT ALREADY CARRIES `endedAt` is reported once and then never again, while the store
//      still holds it. An ended run is a fact about the past, not a condition that becomes true again.
//   3. A LIVE FAILED RUN STILL ALERTS. The store holds it and nothing has stamped its end: it is failing now,
//      so every pass says so. This is the half a "dedupe everything" fix would have silenced.
//   4. THE REPORTED SET IS NOT PRUNED BY ID ORDER. The old watch sorted its ids and cut the list to the newest
//      200 by that order, so an id that sorts low (0359dfb2, 08cca297) was dropped on every save and reported
//      again on every pass. Here a reported id the feed still names survives any number of neighbours.
//   5. A RUN THAT LEAVES THE FEED AND COMES BACK is still remembered inside the retention window.
//   6. NO STORE, NO "GONE" CLAIM. A caller that cannot read the job store must not have real failures silenced.
//   7. A RUN STILL MARKED RUNNING past the window is news while it is true, and stops when it ends.
//   8. A REPORT ABOUT A REPORT IS A NO-OP. A failed run whose own prompt is a watchdog alert ("Watchdog: FAILED
//      <id> - ...") was woken by an alert the watch already said, so its failure is not news: the line is
//      suppressed and recorded. A second-generation run whose subject is not in the reported set carries the
//      FIRST run's id and a fixed phrase - it never quotes the prompt's chain of FAILED lines.
//
// The lines themselves are pinned for shape too: the panel's assistant has been reading `FAILED <id> -
// <title> [<why>]` for weeks, and no line may carry an em or en dash.
import assert from "node:assert/strict";
import test from "node:test";
import {
  FAILED_STATUS,
  announceText,
  failedLine,
  jobStoreIds,
  normalizeWatchState,
  pruneReported,
  sweepBoard,
  watchdogOriginOf,
  watchdogSubjectOf,
  withOwner,
} from "../lib/panel-watch.js";

const T0 = Date.parse("2026-11-07T10:00:00.000Z");
const MINUTE = 60_000;
const DASHES = /[\u2013\u2014]/;

// The two runs the reader was being told about: failed at 05:4x, ended, and gone from the job store.
const GONE_RUN = {
  id: "0359dfb2",
  status: "failed",
  title: "Read assistant-2 queue and manage agent board",
  thread: "panel-assistant-2",
  startedAt: "2026-11-07T05:38:52.629Z",
  endedAt: "2026-11-07T05:40:40.873Z",
  outcome: { word: "failed", reason: "cannot reach the Hermes gateway at http://127.0.0.1:8642: the gateway did not answer within 20s" },
};
const HELD_RUN = {
  id: "08cca297",
  status: "failed",
  title: "Agent board assistant setup",
  thread: "panel-assistant",
  startedAt: "2026-11-07T05:37:55.938Z",
  endedAt: "2026-11-07T05:39:20.954Z",
  outcome: { word: "failed", reason: "cannot reach the Hermes gateway at http://127.0.0.1:8642: the gateway did not answer within 20s" },
};
const storeOf = (...ids) => ({ jobs: ids.map((id) => ({ id })) });

test("a failed run the job store no longer holds is reported once and then never again", () => {
  const store = storeOf(); // the store let it go: the run exists only in the panel's feed
  const first = sweepBoard({ jobs: [GONE_RUN], store, state: null, now: T0 });
  assert.equal(first.alerts.length, 1, "the first pass names the run");
  assert.match(first.alerts[0], /^FAILED 0359dfb2 - Read assistant-2 queue and manage agent board \[cannot reach the Hermes gateway/);
  assert.match(first.alerts[0], /the job store no longer holds this run/, "the line says why it is history");
  assert.equal(first.counts.history, 1);
  assert.equal(first.counts.live, 0);
  assert.ok(first.state.reported["0359dfb2"], "the report is recorded by id");

  // The next pass, ten minutes later, with the same feed and the same store: nothing.
  const second = sweepBoard({ jobs: [GONE_RUN], store, state: first.state, now: T0 + 11 * MINUTE });
  assert.equal(second.alerts.length, 0, "one alert at most, and this pass is silent");
  assert.deepEqual(second.state.reported, first.state.reported, "the record survives the second pass");
});

test("a failed record that already carries endedAt is reported once while the store still holds it", () => {
  const store = storeOf(HELD_RUN.id);
  const first = sweepBoard({ jobs: [HELD_RUN], store, state: null, now: T0 });
  assert.equal(first.alerts.length, 1);
  assert.match(first.alerts[0], /^FAILED 08cca297 - /);
  assert.match(first.alerts[0], /already ended/);
  assert.doesNotMatch(first.alerts[0], /no longer holds/, "the store holds this one; the ended stamp is the reason");

  const second = sweepBoard({ jobs: [HELD_RUN], store, state: first.state, now: T0 + 11 * MINUTE });
  assert.equal(second.alerts.length, 0, "an ended run does not become news a second time");
});

test("a live failed run still alerts, on every pass", () => {
  // No endedAt and still in the store: this run is failing NOW.
  const live = { id: "aa11bb22", status: "failed", title: "the live one", thread: "wtgui-live", startedAt: "2026-11-07T09:55:00.000Z" };
  const store = storeOf(live.id);
  const first = sweepBoard({ jobs: [live], store, state: null, now: T0 });
  assert.equal(first.alerts.length, 1, "the live failure is named");
  assert.equal(first.counts.live, 1);
  assert.equal(first.counts.history, 0);
  assert.equal(first.state.reported[live.id], undefined, "a live failure is not put on the one-shot list");

  const second = sweepBoard({ jobs: [live], store, state: first.state, now: T0 + 11 * MINUTE });
  assert.equal(second.alerts.length, 1, "and it is named again while it is still failing");
  assert.match(second.alerts[0], /^FAILED aa11bb22 - the live one \(owner unknown\)$/);
});

test("a reported id the feed still names is never dropped by id order", () => {
  // The regression: 300 reported ids, and the one that sorts LOWEST is the one that must survive.
  const reported = { [GONE_RUN.id]: new Date(T0 - MINUTE).toISOString() };
  for (let i = 0; i < 299; i += 1) {
    const id = `ff${String(i).padStart(6, "0")}`;
    reported[id] = new Date(T0 - 2 * MINUTE).toISOString();
  }
  const feed = [GONE_RUN, ...Object.keys(reported).filter((id) => id !== GONE_RUN.id).map((id) => ({ id, status: "done" }))];
  const out = sweepBoard({ jobs: feed, store: storeOf(), state: { reported }, now: T0 });
  assert.equal(out.alerts.length, 0, "the low-sorting id is still remembered after 300 neighbours were saved");
  assert.ok(out.state.reported[GONE_RUN.id], "and it is still in the saved state");
  assert.equal(Object.keys(out.state.reported).length, 300, "no neighbour was dropped either");

  // A prune keeps every visible id even when the retention window would have expired it.
  const old = pruneReported({ [GONE_RUN.id]: new Date(0).toISOString() }, new Set([GONE_RUN.id]), T0);
  assert.ok(old[GONE_RUN.id], "visible ids are kept regardless of age");
});

test("a run that leaves the feed and comes back is not reported again", () => {
  const first = sweepBoard({ jobs: [GONE_RUN], store: storeOf(), state: null, now: T0 });
  assert.equal(first.alerts.length, 1);

  const empty = sweepBoard({ jobs: [], store: storeOf(), state: first.state, now: T0 + MINUTE });
  assert.equal(empty.alerts.length, 0);
  assert.ok(empty.state.reported[GONE_RUN.id], "a run merely absent from one pass keeps its record");

  // A gateway restart puts it back on the feed an hour later. Still not news.
  const back = sweepBoard({ jobs: [GONE_RUN], store: storeOf(), state: empty.state, now: T0 + 60 * MINUTE });
  assert.equal(back.alerts.length, 0, "and it stays silent when the feed names it again");
});

test("with no store handed in, a live failure is not called gone and not silenced", () => {
  const live = { id: "cc33dd44", status: "failed", title: "unjudged", startedAt: "2026-11-07T09:55:00.000Z" };
  const first = sweepBoard({ jobs: [live], store: null, state: null, now: T0 });
  assert.equal(first.alerts.length, 1);
  assert.doesNotMatch(first.alerts[0], /no longer holds/, "no store means no claim about the store");
  const second = sweepBoard({ jobs: [live], store: null, state: first.state, now: T0 + MINUTE });
  assert.equal(second.alerts.length, 1, "and it keeps alerting while it has no end stamp");
});

test("a run still marked running past the window is news while it is true", () => {
  const stuck = { id: "ee55ff66", status: "running", title: "a long build", startedAt: "2026-11-07T08:50:00.000Z" };
  const out = sweepBoard({ jobs: [stuck], store: storeOf(stuck.id), state: null, now: T0 });
  assert.equal(out.alerts.length, 1);
  assert.match(out.alerts[0], /^LONG RUN ee55ff66 - a long build has been running 70 min \(owner unknown\)$/);

  // With the board's resolver, the same run names its owner - and the ITEM carries it too, so the announce can
  // deliver it without parsing the text.
  const owned = sweepBoard({
    jobs: [stuck],
    store: storeOf(stuck.id),
    state: null,
    now: T0,
    ownerOf: () => "assistant-3",
  });
  assert.match(owned.alerts[0], /^LONG RUN ee55ff66 - a long build has been running 70 min \(owner: assistant-3\)$/);
  assert.deepEqual(owned.items, [
    { id: "ee55ff66", kind: "longrun", line: owned.alerts[0], owner: "assistant-3", thread: null, runId: null },
  ]);

  const young = { ...stuck, startedAt: "2026-11-07T09:56:00.000Z" };
  assert.equal(sweepBoard({ jobs: [young], store: storeOf(young.id), state: null, now: T0 }).alerts.length, 0);

  // A record whose end is stamped is not "still running" whatever its status field says.
  const ended = { ...stuck, endedAt: "2026-11-07T09:30:00.000Z" };
  assert.equal(sweepBoard({ jobs: [ended], store: storeOf(ended.id), state: null, now: T0 }).alerts.length, 0);
});

test("a run whose last activity predates the panel's own boot is not a long run", () => {
  // Queue row 1207: at the 00:34:14Z restart four killed runs came back `running` with 182-198 minute ages and woke
  // the board about turns nobody was executing. A card the panel INHERITED has an age that is the panel's absence,
  // not the run's length, so the watchdog stays quiet on it.
  const bootedAt = "2026-11-07T09:55:00.000Z";
  const inherited = {
    id: "a1b2c3d4",
    status: "running",
    title: "a run from the last process",
    startedAt: "2026-11-07T08:50:00.000Z",
    lastActiveAt: Date.parse("2026-11-07T08:52:00.000Z"),
  };
  assert.equal(sweepBoard({ jobs: [inherited], store: storeOf(inherited.id), state: null, now: T0, bootedAt }).alerts.length, 0);
  // The same card, seen working by THIS process: the run really is long, and the window still reports it.
  const seenHere = { ...inherited, lastActiveAt: Date.parse("2026-11-07T09:57:00.000Z") };
  const out = sweepBoard({ jobs: [seenHere], store: storeOf(seenHere.id), state: null, now: T0, bootedAt });
  assert.equal(out.alerts.length, 1);
  assert.match(out.alerts[0], /^LONG RUN a1b2c3d4 - a run from the last process has been running 70 min/);
  // An ISO stamp and a numeric one are the same fact, and a card with no stamp at all falls back to its start, which
  // is what keeps this from silencing a job whose session row was never written.
  const iso = { ...inherited, lastActiveAt: "2026-11-07T08:52:00.000Z" };
  assert.equal(sweepBoard({ jobs: [iso], store: storeOf(iso.id), state: null, now: T0, bootedAt }).alerts.length, 0);
  const bare = { id: inherited.id, status: "running", title: inherited.title, startedAt: inherited.startedAt };
  assert.equal(sweepBoard({ jobs: [bare], store: storeOf(bare.id), state: null, now: T0, bootedAt }).alerts.length, 0);
  assert.equal(sweepBoard({ jobs: [bare], store: storeOf(bare.id), state: null, now: T0 }).alerts.length, 1, "no boot stamp, no suppression");
  // The third state is not a run at all, so it is never reported as a long one (queue row 1207).
  const unresolved = { ...seenHere, status: "unknown" };
  assert.equal(sweepBoard({ jobs: [unresolved], store: storeOf(unresolved.id), state: null, now: T0, bootedAt }).alerts.length, 0);
  // A NEW RUN ON AN OLD THREAD is this panel's own turn (queue row 1226). Measured live: two watch turns started at
  // 03:09:51Z and 03:10:08Z carried `lastActiveAt` stamps 48 hours old from the threads they continue, and judging an
  // inherited card by activity alone silenced the window for both. Only a run whose START and whose activity BOTH
  // predate the boot is inherited. This case carries its OWN boot stamp, because "started after boot" and "past the
  // 55 minute window" cannot both hold at once on the fixture's clock above.
  const oldThreadBoot = "2026-11-07T03:00:00.000Z";
  const watchTurn = {
    id: "c0ffee12",
    status: "running",
    title: "a watch turn on an old thread",
    startedAt: "2026-11-07T03:09:51.000Z",
    lastActiveAt: Date.parse("2026-11-05T03:09:51.000Z"),
  };
  // Inside its own window, 20 minutes in: the thread's ancient stamp neither silences it nor makes it long.
  const inside = sweepBoard({ jobs: [watchTurn], store: storeOf(watchTurn.id), state: null, now: Date.parse("2026-11-07T03:30:00.000Z"), bootedAt: oldThreadBoot });
  assert.equal(inside.alerts.length, 0, "a new run inside its window is not long, whatever its thread's stamp says");
  // The SAME run once its own startedAt is past the window: 80 minutes from 03:09:51 and reported.
  const aged = sweepBoard({ jobs: [watchTurn], store: storeOf(watchTurn.id), state: null, now: Date.parse("2026-11-07T04:30:00.000Z"), bootedAt: oldThreadBoot });
  assert.equal(aged.alerts.length, 1, "a turn this process started is judged by its own age, whatever its thread's stamp says");
  assert.match(aged.alerts[0], /^LONG RUN c0ffee12 - a watch turn on an old thread has been running 80 min/);
});

test("a resolver that throws, or answers nothing, says owner unknown rather than naming Assistant #1", () => {
  const stuck = { id: "7711aa55", status: "running", title: "a long build", startedAt: "2026-11-07T08:50:00.000Z" };
  const broken = sweepBoard({ jobs: [stuck], store: storeOf(stuck.id), state: null, now: T0, ownerOf: () => { throw new Error("no queue"); } });
  assert.match(broken.alerts[0], /\(owner unknown\)$/);
  const blank = sweepBoard({ jobs: [stuck], store: storeOf(stuck.id), state: null, now: T0, ownerOf: () => "" });
  assert.match(blank.alerts[0], /\(owner unknown\)$/);
  // withOwner is the one shape: re-labelling replaces the label instead of stacking a second one.
  assert.equal(withOwner("LONG RUN abc - a build has been running 70 min (owner unknown)", "assistant-3"), "LONG RUN abc - a build has been running 70 min (owner: assistant-3)");
  assert.equal(withOwner("LONG RUN abc - a build has been running 70 min (owner: assistant-2)", null), "LONG RUN abc - a build has been running 70 min (owner unknown)");
});

test("a second-generation FAILED report is a no-op and never quotes the chain", () => {
  // The chain from 2026-12-05, as the board served it: a run died, the watch said "Watchdog: FAILED <id> - ...",
  // the turn woken by that line died on 402 asking for 131072 max tokens, and the next pass reported THAT line.
  const original = {
    id: "aaaa1111",
    status: "failed",
    title: "a landing that died on its gate",
    prompt: "land this branch",
    thread: "wtgui-land-aaaa",
    startedAt: "2026-12-05T11:28:00.000Z",
    endedAt: "2026-12-05T11:30:00.000Z",
    outcome: { reason: "the gate exited 1" },
  };
  const first = sweepBoard({ jobs: [original], store: storeOf(original.id), state: null, now: T0, ownerOf: () => "assistant-3" });
  assert.equal(first.alerts.length, 1, "the original failure is news once");
  assert.ok(first.alerts[0].startsWith("FAILED aaaa1111 - "), "and it names its own run");

  const second = {
    id: "bbbb2222",
    status: "failed",
    prompt: "Watchdog: FAILED aaaa1111 - a landing that died on its gate [the gate exited 1] (owner: assistant-3)",
    thread: "panel-assistant-3",
    startedAt: "2026-12-05T11:38:40.000Z",
    endedAt: "2026-12-05T11:39:40.000Z",
    outcome: { reason: "HTTP 402: This request requires more credits, or fewer max_tokens. You requested up to 131072 tokens" },
  };
  const pass = sweepBoard({
    jobs: [original, second],
    store: storeOf(original.id, second.id),
    state: first.state,
    now: T0 + 11 * MINUTE,
    ownerOf: () => "assistant-3",
  });
  assert.equal(pass.alerts.length, 0, "a report about a report the reader already has is not news");
  assert.ok(pass.state.reported[second.id], "the second-generation id is recorded, so no later pass asks again");
  assert.equal(pass.counts.secondGeneration, 1, "the pass counts it even while it says nothing");

  // Generation 3 quotes generation 2. Still nothing to say, and still no chain.
  const third = {
    ...second,
    id: "cccc3333",
    prompt: `Watchdog: FAILED bbbb2222 - ${second.prompt.slice(0, 60)}`,
    startedAt: "2026-12-05T11:49:40.000Z",
    endedAt: "2026-12-05T11:50:40.000Z",
  };
  const later = sweepBoard({
    jobs: [original, second, third],
    store: storeOf(original.id, second.id, third.id),
    state: pass.state,
    now: T0 + 22 * MINUTE,
    ownerOf: () => "assistant-3",
  });
  assert.equal(later.alerts.length, 0, "the chain stops at depth two");
  for (const line of later.alerts) assert.doesNotMatch(line, /Watchdog: FAILED/);

  // A blank state file must not resurrect the chain either: the origin's own line says the failure, and the
  // link that names it is silent.
  const fresh = sweepBoard({ jobs: [original, second], store: storeOf(original.id, second.id), state: null, now: T0 });
  assert.equal(fresh.alerts.length, 1, "a blank state says the origin once, not the link");
  assert.match(fresh.alerts[0], /^FAILED aaaa1111 - a landing that died on its gate/);
});

test("a second-generation report whose subject is unknown carries the first run id, not the chain", () => {
  const orphan = {
    id: "dddd4444",
    status: "failed",
    prompt:
      "Watchdog: FAILED eeee5555 - Watchdog: FAILED ffff6666 - Watchdog: FAI… [HTTP 402: fewer max_tokens] (owner: assistant-5)",
    thread: "panel-assistant-5",
    startedAt: "2026-12-05T12:00:40.000Z",
    endedAt: "2026-12-05T12:01:40.000Z",
    outcome: { reason: "HTTP 402: This request requires more credits, or fewer max_tokens" },
  };
  const out = sweepBoard({ jobs: [orphan], store: storeOf(orphan.id), state: null, now: T0, ownerOf: () => "assistant-5" });
  assert.equal(out.alerts.length, 1, "a link the board has never reported is said once");
  assert.match(out.alerts[0], /^FAILED eeee5555 - the watchdog report about this run failed \[HTTP 402/);
  assert.match(out.alerts[0], /\(owner: assistant-5\)$/);
  assert.doesNotMatch(out.alerts[0], /Watchdog: FAILED|ffff6666/, "the chain is never copied into a new line");
  assert.ok(out.state.reported[orphan.id], "the link is recorded");
  assert.ok(out.state.reported.eeee5555, "and the first run, so its own line cannot follow");

  const again = sweepBoard({ jobs: [orphan], store: storeOf(orphan.id), state: out.state, now: T0 + MINUTE, ownerOf: () => "assistant-5" });
  assert.equal(again.alerts.length, 0, "and it is never said on a later pass");

  // The helper reads both alert shapes and leaves a human turn that merely begins with the word alone.
  assert.equal(watchdogSubjectOf({ prompt: "Watchdog: LONG RUN 2975504c - a build has been running 61 min" }), "2975504c");
  assert.equal(watchdogSubjectOf({ title: "Watchdog: FAILED 12ab34cd - a run" }), "12ab34cd");
  assert.equal(watchdogSubjectOf({ prompt: "Watchdog: why is this here" }), null);
  assert.equal(watchdogSubjectOf({ prompt: "Read row 790 first" }), null);
  assert.equal(watchdogSubjectOf(null), null);

  // The walk follows a chain to the run it started from, and stops at a run that is not an alert.
  const feed = new Map([
    ["l1", { id: "l1", prompt: "Watchdog: FAILED real01 - a real failure" }],
    ["l2", { id: "l2", prompt: "Watchdog: FAILED l1 - Watchdog: FAILED real01 - a real failure" }],
  ]);
  assert.equal(watchdogOriginOf({ prompt: "Watchdog: FAILED l2 - Watchdog: FAILED l1 - ..." }, feed), "real01");
  assert.equal(watchdogOriginOf({ prompt: "Watchdog: FAILED real01 - a real failure" }, feed), "real01");
  assert.equal(watchdogOriginOf({ prompt: "Read row 790 first" }, feed), null);
});

test("the announce keeps the panel's shape and never carries an em or en dash", () => {
  const a = failedLine(GONE_RUN, { gone: true });
  const b = failedLine(HELD_RUN, { ended: true });
  const text = announceText([a, b]);
  assert.match(text, /^Watchdog: FAILED 0359dfb2 - /);
  assert.equal(text, `Watchdog: ${a} | ${b}`);
  assert.doesNotMatch(text, DASHES);
  assert.ok(announceText(["x".repeat(4000)]).length <= 1200, "the block is capped");
});

test("the state document reads whatever the file held", () => {
  assert.deepEqual(normalizeWatchState(null).reported, {});
  assert.deepEqual(normalizeWatchState({ reported: { abc: "nonsense", "": T0 } }).reported, { abc: new Date(0).toISOString() });
  assert.deepEqual([...FAILED_STATUS], ["failed", "rejected", "error"]);
  assert.deepEqual([...jobStoreIds({ jobs: [{ id: "a" }, { id: " b " }, {}, null] })], ["a", "b"]);
});
