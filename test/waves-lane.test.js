// The lane's markup, as strings: position, members, gate state, and the three answers a gate chip must keep apart.
//
// This file is the unit half of the lane acceptance. A pane that is 1440 or 768 wide is a CSS question proved by the
// capture gate (tools/verify-waves-lane.mjs); what CAN be proved here is that the markup carries what the pane has to
// show and nothing it must not:
//
//   * every member row carries the TASK'S OWN state, and a member with no state reads queued rather than a guess;
//   * a gate chip carries the check, the live answer and the sentence, and "met", "not met", "cannot tell" and
//     "no gate" are four different chips - the design keeps blindness apart from failure;
//   * the derived state word is drawn from the read, so a wave the read called `running` cannot be drawn `ready`;
//   * a wave with no member says so instead of drawing a green nothing;
//   * an unreadable store is SAID, not drawn as "no waves".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import "../public/core/waves-lane.js";

const lane = globalThis.wtWavesLane;

const wave = (over = {}) => ({
  id: "wave_01",
  initiativeId: "init_a",
  position: 1,
  title: "The read path",
  template: null,
  templateResolved: null,
  auto: false,
  entryGate: null,
  exitGate: { check: "pr-merged" },
  gates: {
    entry: { check: null, state: "none", met: false, cannotTell: false, why: "no entry gate - this wave opens by hand" },
    exit: { check: "pr-merged", state: "unknown", met: false, cannotTell: true, why: "#1 names no pull request, so merging cannot be confirmed" },
  },
  state: "running",
  stateWord: "running",
  stateWhy: "#1 is running",
  members: [
    { id: 4, title: "the record", project: "agent-worktree-gui", state: "running", pipeline: null, pipelineFrom: null },
    { id: 5, title: "the fold", project: "agent-worktree-gui", state: "done", pipeline: null, pipelineFrom: null },
  ],
  ...over,
});

test("the module publishes the lane and its four gate words", () => {
  assert.equal(typeof lane.laneHtml, "function");
  assert.deepEqual(lane.GATE_WORDS, { met: "met", unmet: "not met", unknown: "cannot tell", none: "no gate", abandoned: "abandoned" });
});

test("a member row carries the task's own state, its id and its project", () => {
  const html = lane.waveHtml(wave(), null);
  assert.match(html, /data-wave-member="4"[^>]*data-member-state="running"/);
  assert.match(html, /data-wave-member="5"[^>]*data-member-state="done"/);
  assert.match(html, /wave-member-id">#4</);
  assert.match(html, /the record/);
  assert.match(html, /agent-worktree-gui/);
  assert.match(html, /wave-mstate is-running">running</);
  assert.match(html, /wave-mstate is-done">done</);
});

test("a member with no state reads queued, never a silent guess", () => {
  const html = lane.waveHtml(wave({ members: [{ id: 9, title: "x", state: undefined }] }), null);
  assert.match(html, /data-member-state="queued"/);
});

test("the derived state word is the read's, and it is on the row", () => {
  const html = lane.waveHtml(wave({ state: "running", stateWord: "running" }), null);
  assert.match(html, /data-wave-state="running"/);
  assert.match(html, /data-wave-state-chip="running"/);
  assert.match(html, />running</);
  // A read that called a wave blocked cannot be drawn as ready: the word is the read's field, not a default.
  const blocked = lane.waveHtml(wave({ state: "blocked", stateWord: "blocked" }), null);
  assert.match(blocked, /data-wave-state="blocked"/);
  assert.doesNotMatch(blocked, /is-ready/);
});

test("a met, an unmet, an unknown and a missing gate are four different chips", () => {
  const gates = (state) => ({ entry: { check: "clean", state, met: state === "met", cannotTell: state === "unknown", why: `why ${state}` }, exit: null });
  const met = lane.waveHtml(wave({ gates: gates("met") }), null);
  const unmet = lane.waveHtml(wave({ gates: gates("unmet") }), null);
  const unknown = lane.waveHtml(wave({ gates: gates("unknown") }), null);
  const none = lane.waveHtml(wave({ gates: gates("none") }), null);
  assert.match(met, /data-gate-state="met"/);
  assert.match(met, /- met</);
  assert.match(unmet, /data-gate-state="unmet"/);
  assert.match(unmet, /- not met</);
  assert.match(unknown, /data-gate-state="unknown"/);
  assert.match(unknown, /- cannot tell</);
  assert.match(none, /data-gate-state="none"/);
  assert.match(none, /- no gate</);
  // The sentence behind the answer rides the title, so a chip is never a bare word.
  assert.match(met, /title="entry clean: met - why met"/);
});

test("both gates are drawn, and a wave with no entry gate says so", () => {
  const html = lane.waveHtml(wave(), null);
  assert.match(html, /data-wave-gate="entry"/);
  assert.match(html, /data-wave-gate="exit"/);
  assert.match(html, /entry no check - no gate/);
  assert.match(html, /exit pr-merged - cannot tell/);
});

test("the auto chip is drawn off by default, and on only when the record says true", () => {
  assert.match(lane.waveHtml(wave(), null), /wave-auto is-off" title="off: this wave never opens the next one, however its exit gate reads - a person opens it">auto off</);
  assert.match(lane.waveHtml(wave({ auto: true }), null), /wave-auto is-on" title="on: when this wave closes, the next wave opens and its first queued card is started by the settle that closed this one/);
});

test("a predecessor with the switch off adds nothing to the markup: default-off draws exactly as before", () => {
  const plain = wave();
  const readBack = wave({ autoOpen: { open: false, by: "hand", from: "wave_00", switchOn: false, gate: null, why: "wave_00 has auto off" } });
  assert.equal(lane.waveHtml(readBack, null), lane.waveHtml(plain, null), "the switch-off answer draws no chip at all");
  assert.doesNotMatch(lane.waveHtml(readBack, null), /wave-auto-open/);
});

test("a wave a switch opened says which wave opened it, and the sentence rides the title", () => {
  const html = lane.waveHtml(
    wave({
      auto: false,
      autoOpen: {
        open: true,
        by: "auto",
        from: "wave_01",
        switchOn: true,
        gate: { state: "met", met: true },
        why: "wave_01 has auto on and its exit gate reads met (origin/main holds the content), so wave_02 opened by itself on this read - nothing was started",
      },
    }),
    null,
  );
  assert.match(html, /data-wave-auto-open="true" data-auto-from="wave_01"/);
  assert.match(html, />opened by wave_01</);
  assert.match(html, /title="wave_01 has auto on and its exit gate reads met/);
  assert.match(html, /nothing was started/);
  // The opened wave's OWN switch is still its record's: off here, and the lane says so beside the open.
  assert.match(html, /wave-auto is-off/);
});

test("a next wave that waits for a person draws the fold's one sentence as a real button, and nothing else starts", () => {
  const html = lane.waveHtml(
    wave({
      state: "ready",
      stateWord: "ready",
      members: [
        { id: 7, title: "the first queued card", project: "agent-worktree-gui", state: "queued", pipeline: null, pipelineFrom: null },
        { id: 8, title: "a card already closed", project: "agent-worktree-gui", state: "done", pipeline: null, pipelineFrom: null },
      ],
      autoOpen: {
        open: false,
        by: "hand",
        from: "wave_01",
        switchOn: false,
        gate: { state: "none", met: false },
        surface: "W1 done, W2 ready - press to open",
        why: "wave_01 has auto off, so it never opens wave_02 whatever its exit gate reads: a person opens it",
      },
    }),
    null,
  );
  // THE SENTENCE IS A BUTTON (row 1001): a real control, the wave it opens, and the card its press starts named in
  // its own words. A `span` here was the reader's report - the sentence promised a press that did not exist.
  assert.match(html, /<button type="button" class="chip wave-next is-wait" data-wave-next="W1 done, W2 ready - press to open" data-wave-start="wave_01"/);
  assert.match(html, />W1 done, W2 ready - press to open</);
  assert.match(html, /title="wave_01 has auto off/);
  assert.match(html, /pressing this starts #7, its first queued card/);
  assert.doesNotMatch(html, /data-wave-auto-open/, "nothing opened: the chip is a press, not an open");
});

test("a wave that cannot open keeps the sentence as text, because a control that would start nothing must not claim a press", () => {
  const surfaceOf = (surface) => ({
    open: false,
    by: "hand",
    from: "wave_01",
    switchOn: false,
    gate: { state: "none", met: false },
    surface,
    why: "wave_01 has auto off, so it never opens wave_02 whatever its exit gate reads: a person opens it",
  });
  // NO CARDS: the fold already says so, and there is no member to start.
  const empty = lane.waveHtml(wave({ id: "wave_02", position: 2, state: "empty", stateWord: "empty", members: [], autoOpen: surfaceOf("W1 done, W2 has no members - file its tasks") }), null);
  assert.match(empty, /<span class="chip wave-next is-wait" data-wave-next="W1 done, W2 has no members - file its tasks"/);
  assert.doesNotMatch(empty, /data-wave-start/);
  const queued = { id: 9, title: "the card behind a shut gate", project: "agent-worktree-gui", state: "queued", pipeline: null, pipelineFrom: null };
  // A GATE NOT MET: the wave reads unentered, so its press would start nothing under a shut gate.
  const unentered = lane.waveHtml(
    wave({ id: "wave_02", position: 2, state: "unentered", stateWord: "unentered", members: [queued], autoOpen: surfaceOf("W1 done, W2 waits on its entry gate - the gate reads not met") }),
    null,
  );
  assert.match(unentered, /<span class="chip wave-next is-wait"/);
  assert.doesNotMatch(unentered, /data-wave-start/);
  // READY WITH NO QUEUED MEMBER is the same answer: nothing to start, so no button.
  const noQueued = lane.waveHtml(
    wave({ id: "wave_02", position: 2, state: "ready", stateWord: "ready", members: [{ ...queued, state: "done" }], autoOpen: surfaceOf("W1 done, W2 ready - press to open") }),
    null,
  );
  assert.match(noQueued, /<span class="chip wave-next is-wait"/);
  assert.doesNotMatch(noQueued, /data-wave-start/);
});

test("a next wave with no cards is said plainly, never skipped", () => {
  const html = lane.waveHtml(
    wave({
      autoOpen: { open: true, by: "auto", from: "wave_01", switchOn: true, gate: { state: "none", met: false }, surface: "W1 done, W2 has no members - file its tasks", why: "wave_01 names no exit gate, and every member is closed" },
    }),
    null,
  );
  assert.match(html, /data-wave-next="W1 done, W2 has no members - file its tasks"/);
  assert.match(html, />W1 done, W2 has no members - file its tasks</);
});

test("a switch that is on and did not open says why, with the gate's own word", () => {
  const blocked = lane.waveHtml(
    wave({
      autoOpen: {
        open: false,
        by: "hand",
        from: "wave_01",
        switchOn: true,
        gate: { state: "unknown", cannotTell: true },
        why: "wave_01 has auto on, but its exit gate cannot be read: wave_02 stays shut - the member names no pull request",
      },
    }),
    null,
  );
  assert.match(blocked, /data-wave-auto-wait="true" data-auto-from="wave_01" data-auto-gate="unknown"/);
  assert.match(blocked, />auto wait - cannot tell</);
  assert.match(blocked, /names no pull request/);
  assert.doesNotMatch(blocked, /data-wave-auto-open/);
  assert.doesNotMatch(blocked, /wave-auto-open is-on/);

  // A met gate under a wave that has not closed is not "met" on this chip: the gate passed, the wave did not close,
  // and a chip that said "auto wait - met" would read as if the open were being held for no reason.
  const notClosed = lane.waveHtml(
    wave({
      autoOpen: {
        open: false,
        by: "hand",
        from: "wave_01",
        switchOn: true,
        gate: { state: "met", met: true },
        why: "wave_01 has auto on and its exit gate reads met, but wave_01 still reads running: #2 is running - a successor never opens under a wave that has not closed",
      },
    }),
    null,
  );
  assert.match(notClosed, /data-auto-gate="met"/);
  assert.match(notClosed, />auto wait - not closed</);
  assert.doesNotMatch(notClosed, /data-wave-auto-open/);
});

test("a template is drawn with its resolution, and an unresolved one says so", () => {
  const unresolved = lane.waveHtml(wave({ template: "poc-to-uat", templateResolved: false }), null);
  assert.match(unresolved, /data-wave-template="poc-to-uat" data-template-resolved="false"/);
  assert.match(unresolved, /unresolved - the bundle does not hold this id/);
  const fine = lane.waveHtml(wave({ template: "poc-to-uat", templateResolved: true }), null);
  assert.match(fine, /data-template-resolved="true"/);
  assert.doesNotMatch(fine, /unresolved/);
  assert.doesNotMatch(lane.waveHtml(wave(), null), /wave-template/);
});

test("a wave with no member says so instead of drawing a green nothing", () => {
  const html = lane.waveHtml(wave({ members: [], state: "empty", stateWord: "no members" }), null);
  assert.match(html, /no task names this wave yet/);
  assert.match(html, /no members/);
});

test("the current wave is marked, and only the one the read named", () => {
  assert.match(lane.waveHtml(wave(), "wave_01"), /data-wave-current="true"/);
  assert.doesNotMatch(lane.waveHtml(wave(), "wave_02"), /data-wave-current/);
});

test("a lane of two waves draws both in the order given, with a count", () => {
  const html = lane.laneHtml({ id: "init_a", waves: [wave(), wave({ id: "wave_02", position: 2, title: "Next" })], waveCurrentId: "wave_01" }, null);
  assert.match(html, /data-init-waves="init_a"/);
  assert.match(html, /Waves <span class="chip">2<\/span>/);
  assert.ok(html.indexOf("wave_01") < html.indexOf("wave_02"));
  assert.match(html, />Next</);
});

test("an initiative with no waves draws no lane at all, so the card is as it was", () => {
  assert.equal(lane.laneHtml({ id: "init_a", waves: [] }, { readable: true, found: true }), "");
  assert.equal(lane.laneHtml({ id: "init_a", waves: [], waveSkipped: [] }, null), "");
});

test("an unreadable store is said as unreadable, never as nothing at all", () => {
  const html = lane.laneHtml({ id: "init_a", waves: [] }, { readable: false, found: true, error: "Unexpected token } in JSON" });
  assert.match(html, /wave-store-bad/);
  assert.match(html, /cannot be read/);
  assert.match(html, /The file is left exactly as it is/);
  assert.doesNotMatch(html, /data-wave-none/);
});

test("a refused record is drawn beside the lane with its sentence", () => {
  const html = lane.laneHtml(
    { id: "init_a", waves: [wave()], waveSkipped: [{ id: "wave_09", initiativeId: "init_a", error: "repeats position 1" }] },
    { readable: true },
  );
  assert.match(html, /data-wave-skip="init_a"/);
  assert.match(html, /wave_09: repeats position 1/);
});

test("every wave id, title and member title is escaped", () => {
  const html = lane.waveHtml(
    wave({
      id: "w<1>",
      title: '<img src=x onerror="alert(1)">',
      members: [{ id: 1, title: "</span><script>bad()</script>", state: "queued" }],
    }),
    null,
  );
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(html, /&lt;\/span&gt;&lt;script&gt;bad\(\)&lt;\/script&gt;/);
});

test("a member abandoned with a NAMED reason is drawn abandoned, with the reason, not as its stale state word", () => {
  // The row's own state is `queued`; the person's decision is what the lane must draw.
  const html = lane.memberHtml({ id: 6, title: "the retired feed", project: "agent-worktree-gui", state: "queued", abandoned: { reason: "the upstream feed was retired", by: "roper" } });
  assert.match(html, /data-member-state="abandoned"/);
  assert.match(html, /data-member-abandoned="the upstream feed was retired"/);
  assert.match(html, /is-abandoned/);
  assert.match(html, /abandoned: the upstream feed was retired/);
  assert.doesNotMatch(html, /data-member-state="queued"/);
  // A member abandoned WITHOUT a reason is not an abandonment at all: the lane draws the row's state, and the gate
  // (not the lane) is what refuses it.
  const bare = lane.memberHtml({ id: 7, title: "no reason", state: "queued", abandoned: { reason: "  " } });
  assert.match(bare, /data-member-state="queued"/);
  assert.doesNotMatch(bare, /is-abandoned/);
});

test("the abandoned gate answer is a chip of its own, not drawn as met or as cannot tell", () => {
  const w = wave({
    state: "abandoned",
    stateWord: "abandoned",
    gates: { entry: { check: null, state: "none", met: false, cannotTell: false, why: "no entry gate" }, exit: { check: "pr-merged", state: "abandoned", met: false, cannotTell: false, clamped: true, why: "#2 was abandoned: the feed was retired" } },
  });
  const html = lane.waveHtml(w);
  assert.match(html, /data-gate-state="abandoned"/);
  assert.match(html, /#2 was abandoned: the feed was retired/);
  assert.doesNotMatch(html, /data-gate-state="met"/);
});

test("the lane set is the wave's own row, not a flex item of the member strip", () => {
  const twoLanes = lane.waveHtml(
    wave({
      lanes: [
        { name: "cookie", state: "running", read: { ok: true }, trees: [{}], members: [{ id: 11, title: "the cookie lane", state: "running" }] },
        { name: "login", state: "queued", read: { ok: true }, trees: [{}], members: [{ id: 13, title: "the login lane", state: "queued" }] },
      ],
      laneJoinOwed: true,
    }),
    null,
  );
  // Two lanes are a block of their own inside the wave row, drawn as the two-line card (O4)...
  assert.match(twoLanes, /<div class="wave-lanes" data-wave-lanes="2" data-lane-drawing="cards">/);
  // ...and NOT nested in the member strip: nested, the block was a flex item and shrank to its content, so the two
  // lanes could only ever stack, however wide the pane was.
  assert.doesNotMatch(twoLanes, /<div class="wave-members"[^>]*>\s*<div class="wave-lanes"/);
  // The flat member row is not drawn beside the lanes either: one member list per wave, or the grouping reads twice.
  // Each lane's box is also one of the boxes the wave's fold hides (row 921), so it carries the fold's id and marker.
  assert.equal((twoLanes.match(/<div class="wave-members" id="wave-members-wave_01-\d" data-wave-members-box>/g) || []).length, 2, "one member list per lane, none beside them");
  // A wave with no lanes keeps exactly the member strip it always drew, now named for the fold.
  const flat = lane.waveHtml(wave(), null);
  assert.match(flat, /<div class="wave-members" id="wave-members-wave_01" data-wave-members-box>/);
  assert.doesNotMatch(flat, /wave-lanes/);
});

// ---- the lane count decides the drawing (row 491) ----------------------------------------------------------------
// The 2026-11-28 report's section 5 measured the same wave at two, four and six lanes and the ranking flips with the
// count: two lanes is the two-line card, three or more is the manifest table. These tests pin WHICH drawing a count
// gets and what each one owes the reader - a gate measures the pixels at each count, and neither can pass by accident.
const lanesOf = (names, perLane = 1) =>
  names.map((name, i) => ({
    name,
    state: i === 0 ? "running" : "queued",
    read: { ok: true, why: `lane ${name} names 1 tree` },
    trees: [{}],
    members: Array.from({ length: perLane }, (_, k) => ({ id: 100 + i * 10 + k, title: `the ${name} work ${k}`, project: "agent-worktree-gui", state: i === 0 ? "running" : "queued" })),
  }));

test("two lanes draw the two-line card: the title is its own line and the meta line keeps the reader's order", () => {
  const html = lane.waveHtml(wave({ lanes: lanesOf(["public/index.html", "late.css"]), laneJoinOwed: true }), null);
  assert.match(html, /data-wave-lanes="2" data-lane-drawing="cards"/);
  // Every member of a lane is a card row, and NONE of them is a table row: the drawings are exclusive.
  assert.equal((html.match(/data-member-draw="card"/g) || []).length, 2);
  assert.doesNotMatch(html, /data-member-draw="table"/);
  assert.doesNotMatch(html, /wave-lane-cell/, "the card drawing has no lane column");
  // The DOM keeps the reader's order even though the drawing puts the title first: id, owner/state, title, project,
  // then the reports chip - a screen reader hears the row in the order row 295 asked for.
  const row = html.slice(html.indexOf('data-wave-member="100"'), html.indexOf('data-wave-member="110"'));
  const at = (needle) => row.indexOf(needle);
  assert.ok(at("wave-member-id") < at("wave-member-title"), "the id is before the title in the DOM");
  assert.ok(at("wave-member-title") < at("wave-member-project"), "the title is before the project in the DOM");
  assert.ok(at("wave-member-project") < at("wave-reports"), "the reports chip is last in the DOM");
});

test("three lanes draw the manifest table: the lane is a column, the summary strip keeps every lane's read", () => {
  const java = "src/main/java/com/sefl/rating/RatingRetryConsumer.java";
  const html = lane.waveHtml(wave({ lanes: lanesOf(["public/index.html", "late.css", java], 2), laneJoinOwed: true }), null);
  assert.match(html, /data-wave-lanes="3" data-lane-drawing="table"/);
  // One table, one head, and every member row is a table row with a lane cell in front of the id. The manifest is the
  // box the wave's fold hides (row 921), so it carries the fold's id and marker.
  assert.match(html, /<div class="wave-manifest" id="wave-manifest-wave_01" data-wave-members-box>/);
  assert.match(html, /<div class="wave-manifest-head" aria-hidden="true"><span>lane<\/span><span>id<\/span><span>owner<\/span><span>state<\/span><span>title<\/span><span>project<\/span><span>reports<\/span><\/div>/);
  assert.equal((html.match(/data-member-draw="table"/g) || []).length, 6);
  // THE SHORT LABEL: a 55-character Java path is drawn as the file's own name, and the whole path stays on the cell's
  // title - so the column never breaks a basename mid-token and the path is one hover away.
  assert.match(html, new RegExp(`data-lane-full="${java.replace(/[.]/g, "\\.")}" title="${java.replace(/[.]/g, "\\.")} - lane queued"><i class="wave-lane-dot is-queued" aria-hidden="true"></i><span class="wave-lane-name">RatingRetryConsumer\\.java</span>`));
  // A lane's SECOND member repeats the column's rule with a dot, not the name again.
  assert.equal((html.match(/wave-lane-cell is-rep/g) || []).length, 3, "one repeat cell per lane's second member");
  // The summary strip keeps the whole path in words, beside the state and the read sentence: the lane's read is not
  // lost when the lane stops being a box.
  assert.match(html, /<span class="chip wave-mstate is-running">lane public\/index\.html - running<\/span><span class="as-hint wave-lane-read">runs in 1 tree<\/span>/);
  assert.match(html, new RegExp(`lane ${java.replace(/[.]/g, "\\.")} - queued`));
});

test("every count from three up is the table, and the count is on the block where a gate can read it", () => {
  assert.equal(lane.laneDrawingOf(2), "cards");
  assert.equal(lane.laneDrawingOf(3), "table");
  assert.equal(lane.laneDrawingOf(4), "table");
  assert.equal(lane.laneDrawingOf(6), "table");
  for (const count of [3, 4, 6]) {
    const names = Array.from({ length: count }, (_, i) => `surface-${i}.js`);
    const html = lane.waveHtml(wave({ lanes: lanesOf(names), laneJoinOwed: true }), null);
    assert.match(html, new RegExp(`data-wave-lanes="${count}" data-lane-drawing="table"`), `the ${count}-lane wave is a table`);
    assert.equal((html.match(/data-member-draw="table"/g) || []).length, count, `every member of the ${count}-lane wave is a table row`);
  }
});

test("a lane's short label is its last path segment, and a lane with no path is still named", () => {
  assert.equal(lane.laneLabel({ name: "public/index.html" }), "index.html");
  assert.equal(lane.laneLabel({ name: "src/main/java/com/sefl/rating/RatingRetryConsumer.java" }), "RatingRetryConsumer.java");
  assert.equal(lane.laneLabel({ name: "src\\main\\java\\A.java" }), "A.java");
  assert.equal(lane.laneLabel({ name: "unlaned" }), "unlaned");
  assert.equal(lane.laneLabel({ label: "late.css" }), "late.css");
  assert.equal(lane.laneLabel({}), "unlaned");
});

test("the closing note is a note: the count leads, and the lanes and the note are one block", () => {
  const lanes = [
    { name: "cookie", state: "running", read: { ok: true }, trees: [{}], members: [{ id: 11, title: "the cookie lane", state: "running" }] },
    { name: "login", state: "queued", read: { ok: true }, trees: [{}], members: [{ id: 13, title: "the login lane", state: "queued" }] },
  ];
  const html = lane.waveHtml(wave({ lanes, laneJoinOwed: true }), null);
  // One block holds the lanes and the note.
  assert.match(html, /<div class="wave-close"><div class="wave-lanes" data-wave-lanes="2" data-lane-drawing="cards">/);
  // ROW 923: the count and the rule are ONE line, joined by a plain hyphen, the count still bold. The markup carries no
  // line break between them, so the previous two-line drawing cannot come back by a block on the count.
  assert.match(html, /<div class="wave-join" data-wave-join="2"><b>2 lanes<\/b> - <span>closing this wave is ONE commit that names them all<\/span><\/div>/);
  // A refused set keeps its lanes and draws no note at all - the two sentences would contradict each other.
  const refused = lane.waveHtml(wave({ lanes, laneJoinOwed: true, laneRefused: "both lanes hold tree x" }), null);
  assert.match(refused, /wave-lanes" data-wave-lanes="2"/);
  assert.doesNotMatch(refused, /wave-close/);
  assert.doesNotMatch(refused, /data-wave-join/);
});

test("the lanes sentence is one flowing line, and a folded wave hides it", () => {
  const lanes = [
    { name: "cookie", state: "running", read: { ok: true }, trees: [{}], members: [{ id: 11, title: "the cookie lane", state: "running" }] },
    { name: "login", state: "queued", read: { ok: true }, trees: [{}], members: [{ id: 13, title: "the login lane", state: "queued" }] },
  ];
  const css = readFileSync(new URL("../public/initiatives.css", import.meta.url), "utf8");
  const ruleOf = (selector) => {
    const start = css.indexOf(selector);
    assert.ok(start >= 0, `${selector} has its own rule`);
    return css.slice(start, css.indexOf("}", start));
  };
  // The count is INLINE and joins the sentence with a plain hyphen: a block on `b` is what split the two lines.
  const count = ruleOf("#as-initiatives .wave-join b {");
  assert.match(count, /display: inline/);
  assert.doesNotMatch(count, /display: block/);
  // The sentence is hidden, not left out of the markup, so the fold press brings it straight back on the same row.
  assert.match(css, /#as-initiatives \.wave-row\[data-wave-folded="true"\] \.wave-join \{ display: none; \}/);
  // The 196px side column that could only hold a stacked note is gone with the two-line drawing.
  assert.doesNotMatch(css, /\.wave-close > \.wave-join \{ flex: 0 0 196px/);
  // And the markup keeps the sentence on a folded wave's row so the in-place unfold can show it again.
  const folded = lane.waveHtml(wave({ lanes, laneJoinOwed: true }), null, undefined, { folded: true });
  assert.match(folded, /data-wave-folded="true"/);
  assert.match(folded, /data-wave-join="2"/);
});

test("a lane set that cannot be isolated does not also promise a one-commit close", () => {
  const lanes = [
    { name: "a", state: "running", read: { ok: true }, trees: [{}], members: [] },
    { name: "b", state: "queued", read: { ok: false, why: "both lanes hold the same tree" }, trees: [], members: [] },
  ];
  const refused = lane.waveHtml(wave({ lanes, laneJoinOwed: true, laneRefused: "cookie and login both hold tree x" }), null);
  assert.match(refused, /The lanes cannot be isolated, so this wave cannot close/);
  assert.match(refused, /cookie and login both hold tree x/);
  // The join sentence would contradict the refusal, so it is not owed while the set is refused.
  assert.doesNotMatch(refused, /data-wave-join/);
  assert.doesNotMatch(refused, /ONE commit/);
  const joined = lane.waveHtml(wave({ lanes, laneJoinOwed: true }), null);
  assert.match(joined, /data-wave-join="2"/);
  assert.match(joined, /ONE commit that names them all/);
});

test("the wave section head says the lane is a read, and keeps its count where it was", () => {
  const html = lane.laneHtml({ id: "init_a", waves: [wave()] }, { readable: true, found: true });
  // The count is the same chip a test already pinned; the sentence beside it is the tab's own statement that no
  // press here writes a wave (round B 6.3).
  assert.match(html, /Waves <span class="chip">1<\/span>/);
  assert.match(html, /read from the wave store/);
});

// ---- the controls a writer adds ------------------------------------------------------------------------------------
// The lane is the same string whether or not a writer exists; the controls are drawn only when the caller says one does
// (`opts.canWrite`), so the read this module drew before them is still the default answer.
test("with no writer a card with no waves draws nothing, and with one it draws its Add control and no form", () => {
  const bare = lane.laneHtml({ id: "init_a", waves: [] }, { readable: true, found: true });
  assert.equal(bare, "");
  const writable = lane.laneHtml({ id: "init_a", waves: [] }, { readable: true, found: true }, undefined, { canWrite: true });
  assert.match(writable, /data-wave-add="init_a"/);
  assert.match(writable, /\+ Add a wave/);
  assert.match(writable, /no waves recorded on this initiative yet/);
  // DECISION 4: the press opens the form, it does not create a default-titled wave.
  assert.doesNotMatch(writable, /data-wave-form=/);
  assert.doesNotMatch(writable, /Wave 1|Untitled/);
});

test("the Add form is a title and both gates, empty, with Create and Cancel", () => {
  const html = lane.laneHtml({ id: "init_a", waves: [] }, { readable: true, found: true }, undefined, {
    canWrite: true,
    checks: ["clean", "pr-merged"],
    form: { mode: "add", title: "", entry: "", exit: "", template: "", auto: false, base: {}, error: "" },
  });
  assert.match(html, /data-wave-form="init_a"/);
  assert.match(html, /data-wave-form-mode="add"/);
  assert.match(html, /data-wave-field="title"[^>]*value=""/);
  assert.match(html, /data-wave-field="entry"/);
  assert.match(html, /data-wave-field="exit"/);
  assert.match(html, /data-wave-field="template"/);
  assert.match(html, /data-wave-field="auto"/);
  assert.match(html, /data-wave-save="init_a">Create wave</);
  assert.match(html, /data-wave-cancel="init_a"/);
  // The pickers offer the server's checks and the "no gate" answer; nothing else.
  assert.match(html, /<option value="clean">clean<\/option>/);
  assert.match(html, /<option value="pr-merged">pr-merged<\/option>/);
  assert.match(html, /<option value="">no gate<\/option>/);
  // While the form is open, the Add control that opened it is not drawn a second time.
  assert.doesNotMatch(html, /data-wave-add=/);
  // THE FORM IS A RECORD'S FIELDS AND NOTHING ELSE: no state, no lane, no member.
  const fields = [...html.matchAll(/data-wave-field="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(fields)].sort(), ["auto", "entry", "exit", "template", "title"]);
});

test("the Edit form carries the record's words, and a gate with parameters is kept rather than dropped", () => {
  const html = lane.laneHtml({ id: "init_a", waves: [wave()] }, { readable: true, found: true }, undefined, {
    canWrite: true,
    checks: ["clean", "pr-merged"],
    form: {
      mode: "edit",
      id: "wave_01",
      title: "The read path",
      entry: "",
      exit: "file-exists",
      template: "bundle.deploy",
      auto: true,
      base: { entry: null, exit: { check: "file-exists", path: "docs/design.md" } },
      error: "the title cannot be empty",
    },
  });
  assert.match(html, /data-wave-form-mode="edit"/);
  assert.match(html, /data-wave-form-id="wave_01"/);
  assert.match(html, /data-wave-field="title"[^>]*value="The read path"/);
  assert.match(html, /data-wave-field="template"[^>]*value="bundle.deploy"/);
  assert.match(html, /data-wave-field="auto" checked/);
  assert.match(html, /Save wave/);
  // A check outside the picker's list is drawn selected WITH its parameters kept, not silently reset to "no gate".
  assert.match(html, /<option value="file-exists" selected>file-exists \(keeps its parameters\)<\/option>/);
  assert.match(html, /wave-form-error[^>]*>the title cannot be empty</);
});

test("a station carries Edit, Up, Down and Delete, and the ends are disabled rather than posting a no-op", () => {
  const first = lane.laneHtml({ id: "init_a", waves: [wave()] }, { readable: true, found: true }, undefined, { canWrite: true });
  assert.match(first, /data-wave-edit="init_a\|wave_01"/);
  assert.match(first, /data-wave-up="init_a\|wave_01"[^>]*disabled/);
  assert.match(first, /data-wave-down="init_a\|wave_01"[^>]*disabled/);
  assert.match(first, /data-wave-del="init_a\|wave_01"/);
  // Two waves: the first can go down, the second can go up, and only the ends are shut.
  const two = lane.laneHtml(
    { id: "init_a", waves: [wave(), wave({ id: "wave_02", position: 2, title: "The write path" })] },
    { readable: true, found: true },
    undefined,
    { canWrite: true },
  );
  const firstBlock = two.slice(0, two.indexOf("wave_02"));
  assert.match(firstBlock, /data-wave-down="init_a\|wave_01"(?![^>]*disabled)/);
  assert.match(two, /data-wave-up="init_a\|wave_02"(?![^>]*disabled)/);
});

// ROW 923: the four presses are INLINE SVG icon buttons, and they sit at the right end of the wave's OWN head line in
// both states. What a press routes on (the data attribute), what a reader hears (the aria-label) and what a hover
// shows (the title) are the strings this lane already carried, so the routing and the tooltips did not move with them.
// ROW 930: the head line is the TITLE line - the number, the name and the four presses - and every chip
// lives on the information line under it. The pane half (one line, the presses rightmost, a folded wave exactly two
// lines tall) is measured in tools/verify-wave-head-line.mjs; what is proved here is the markup those measurements read.
test("the four controls are icon buttons on the title line, Delete last and set apart", () => {
  const one = lane.waveHtml(wave(), null, undefined, { canWrite: true, initiativeId: "init_a", index: 0, count: 2 });
  const headStart = one.indexOf('<div class="wave-head"');
  const headEnd = one.indexOf('<div class="wave-info"');
  assert.ok(headStart > -1 && headEnd > headStart, "the wave draws a head and then its information line");
  const head = one.slice(headStart, headEnd);
  for (const attr of ["data-wave-edit", "data-wave-up", "data-wave-down", "data-wave-del"]) {
    assert.ok(head.includes(attr), `${attr} is drawn in the head line, not under the row`);
    assert.equal((one.match(new RegExp(attr, "g")) || []).length, 1, `${attr} is drawn once per station`);
  }
  // Icon buttons: every one holds an inline SVG and no word of its own.
  const buttons = [...head.matchAll(/<button type="button" class="init-mini wave-act[^"]*"[^>]*>(.*?)<\/button>/g)].map((m) => m[1]);
  assert.equal(buttons.length, 4, "four icon buttons");
  for (const inside of buttons) {
    assert.match(inside, /^<svg class="wave-icon"/, "the button's only child is its inline SVG");
    assert.match(inside, /aria-hidden="true"/, "the picture is not announced twice");
    assert.doesNotMatch(inside, />[A-Za-z]/, "no visible word survives in the button");
  }
  // Delete is LAST and is the one the stylesheet sets apart from the pair that moves the record.
  const order = ["data-wave-edit", "data-wave-up", "data-wave-down", "data-wave-del"].map((a) => head.indexOf(a));
  assert.deepEqual([...order].sort((a, b) => a - b), order, "the tab order is Edit, Up, Down, Delete");
  assert.match(head, /class="init-mini wave-act wave-del" data-wave-del=/);
  const css = readFileSync(new URL("../public/initiatives.css", import.meta.url), "utf8");
  const del = css.slice(css.indexOf("#as-initiatives .wave-actions .wave-del {"), css.indexOf("}", css.indexOf("#as-initiatives .wave-actions .wave-del {")));
  assert.match(del, /margin-left: 10px/, "Delete is set slightly apart from Up and Down");
  const group = css.slice(css.indexOf("#as-initiatives .wave-actions {"), css.indexOf("}", css.indexOf("#as-initiatives .wave-actions {")));
  assert.match(group, /margin-left: auto/, "the group is pushed to the right end of the title line");
  // The names a press and a reader use are the ones the words carried.
  assert.match(head, /data-wave-edit="init_a\|wave_01" aria-label="edit The read path" title="edit this wave's title, its gates, its template and its switch - the record only, never its state"/);
  assert.match(head, /data-wave-up="init_a\|wave_01" disabled aria-label="move The read path one place earlier" title="this is already the first wave"/);
  assert.match(head, /data-wave-del="init_a\|wave_01" aria-label="delete The read path" title="delete this wave record - its task rows keep their wave id and read as members of no wave, and your tier decides whether this asks"/);
  // A FOLDED wave draws the same four controls in the same head: folding moves nothing off the line.
  const folded = lane.waveHtml(wave(), null, undefined, { canWrite: true, initiativeId: "init_a", index: 0, count: 2, folded: true });
  const foldedHead = folded.slice(folded.indexOf('<div class="wave-head"'), folded.indexOf('<div class="wave-info"'));
  for (const attr of ["data-wave-edit", "data-wave-up", "data-wave-down", "data-wave-del"]) {
    assert.ok(foldedHead.includes(attr), `${attr} stays on a folded wave's head line`);
  }
  assert.match(foldedHead, /data-wave-up="init_a\|wave_01" disabled/, "the disabled ends are untouched by the fold");
});

test("the head line is the number, the title and the presses, and holds no chip at all", () => {
  const one = lane.waveHtml(wave(), null, undefined, { canWrite: true, initiativeId: "init_a", index: 0, count: 2 });
  const head = one.slice(one.indexOf('<div class="wave-head"'), one.indexOf('<div class="wave-info"'));
  // The title line's own three things, in the order the reader reads them, and nothing between them.
  const parts = ['class="wave-pos"', 'class="wave-title"', 'class="wave-actions"'].map((k) => head.indexOf(k));
  assert.ok(parts.every((at) => at > -1), "the marker, the name and the presses are all on it");
  assert.deepEqual([...parts].sort((a, b) => a - b), parts, "the order is marker, name, presses");
  assert.doesNotMatch(head, /class="wave-fold"/, "no chevron control is left on the title line");
  assert.doesNotMatch(head, /class="chip/, "no chip is left on the title line");
  assert.doesNotMatch(head, /wave-template/, "the template hint is not on the title line");
  // ...and every chip the wave draws is on the information line.
  const info = one.slice(one.indexOf('<div class="wave-info"'), one.indexOf('<div class="wave-close">') > -1 ? one.indexOf('<div class="wave-close">') : one.indexOf('data-wave-members-box'));
  for (const chip of ["wave-state", "wave-count", "wave-deliver", "wave-gate", "wave-auto"]) {
    assert.ok(info.includes(chip), `${chip} is on the information line`);
  }
  assert.equal((one.match(/class="chip wave-state/g) || []).length, 1, "the state chip is drawn once, on the information line");
  assert.equal((one.match(/class="chip wave-count/g) || []).length, 1, "the count chip is drawn once, on the information line");
  // A wave with a template hint draws it on the information line too, never as a line of its own under the head.
  const withTemplate = lane.waveHtml(wave({ template: "bundle.deploy", templateResolved: true }), null);
  const tInfo = withTemplate.slice(withTemplate.indexOf('<div class="wave-info"'), withTemplate.indexOf('data-wave-members-box'));
  assert.match(tInfo, /class="wave-template as-hint"/, "the template hint is the last item on the information line");
  // The order the reader named: the state word, the count, deliverables, current, then the gates and the switch.
  const orderOf = (html) => ["wave-state", "wave-count", "wave-deliver", "wave-current", "wave-gate", "wave-auto"].map((k) => html.indexOf(k));
  const order = orderOf(tInfo);
  assert.equal(order[0] < order[1] && order[1] < order[2] && order[2] < order[4] && order[4] < order[5], true, "the chips keep the order the head drew them in");
  // A folded wave draws the same two lines: nothing is moved out of them when the rows are hidden.
  const folded = lane.waveHtml(wave({ template: "bundle.deploy", templateResolved: true }), null, undefined, { folded: true });
  assert.equal((folded.match(/<div class="wave-head"/g) || []).length, 1, "one head line");
  assert.equal((folded.match(/<div class="wave-info"/g) || []).length, 1, "one information line");
  assert.match(folded, /<div class="wave-info"[\s\S]*class="wave-template/, "the template hint stays on the information line when folded");
});

test("the stylesheet keeps the head on one line and lets the title give before the presses do", () => {
  const css = readFileSync(new URL("../public/initiatives.css", import.meta.url), "utf8");
  const rule = (selector) => css.slice(css.indexOf(`${selector} {`), css.indexOf("}", css.indexOf(`${selector} {`)));
  const head = rule("#as-initiatives .wave-head");
  assert.match(head, /flex-wrap: nowrap/, "the title line never wraps the presses onto a second line");
  const title = rule("#as-initiatives .wave-title");
  assert.match(title, /white-space: nowrap/, "the title is one line");
  assert.match(title, /overflow: hidden/, "the title clip is stated, not left to the paint");
  assert.match(title, /text-overflow: ellipsis/, "a title that does not fit is ellipsised, never wrapped");
  assert.doesNotMatch(title, /max-width/, "no cap that ellipsises a title the pane had room for");
  const info = rule("#as-initiatives .wave-info");
  assert.match(info, /flex-wrap: wrap/, "the information line wraps only when the card cannot hold it");
  assert.match(info, /margin-top: var\(--tab-s2\)/, "the information line sits under the head");
  assert.doesNotMatch(css, /\.wave-gates \{/, "the old gates row is gone, not left as a second layout");
});

test("with no writer a station carries none of the controls", () => {
  const html = lane.laneHtml({ id: "init_a", waves: [wave()] }, { readable: true, found: true });
  assert.doesNotMatch(html, /data-wave-edit=/);
  assert.doesNotMatch(html, /data-wave-del=/);
  assert.doesNotMatch(html, /data-wave-add=/);
});

test("the section head says the tab AUTHORS waves and still starts nothing", () => {
  const html = lane.laneHtml({ id: "init_a", waves: [wave()] }, { readable: true, found: true }, undefined, { canWrite: true });
  assert.match(html, /This tab AUTHORS waves/);
  assert.match(html, /still opens nothing, closes nothing and starts nothing/);
  assert.doesNotMatch(html, /has no write route/);
});

test("an unreadable store draws no Add control, because there is nothing to add to", () => {
  const html = lane.laneHtml({ id: "init_a", waves: [] }, { readable: false, found: true, error: "boom" }, undefined, { canWrite: true });
  assert.match(html, /The wave store cannot be read/);
  assert.doesNotMatch(html, /data-wave-add=/);
});

// ---- the reports chip ----------------------------------------------------------------------------------------------
// The reader's ask: a chip on a task row that lists the .html reports the agents on that task left, and opens one in a
// new tab of the browser it was clicked in. What the MARKUP must carry is proved here (the route is
// test/reports-route.test.js's, the paint is tools/verify-wave-reports.mjs's):
//
//   * the chip names the task, its thread and its project, because those three are what the route is keyed by;
//   * the list is drawn only while it is unfolded, and every link is a NEW TAB (`target="_blank" rel="noopener"`);
//   * an answer with nothing to open is words, never a silent no-op or a link to a file that is not there.
const reportMember = (over = {}) => ({ id: 4, title: "the record", project: "agent-worktree-gui", state: "running", thread: "t-a", ...over });

test("every member row draws the reports chip, with the three fields the route is keyed by", () => {
  lane.resetReports();
  const html = lane.memberHtml(reportMember());
  assert.match(html, /<button type="button" class="chip wave-reports" data-wave-reports="t-a\|4" data-task="4" data-thread="t-a" data-project="agent-worktree-gui" aria-expanded="false"/);
  assert.match(html, />reports<\/button>/);
  // Closed, it draws no list at all - the chip is the whole markup until the reader presses it.
  assert.doesNotMatch(html, /data-wave-report-list/);
});

test("a task with no thread still draws the chip, disabled, and says why it cannot answer", () => {
  lane.resetReports();
  const html = lane.memberHtml(reportMember({ thread: null }));
  assert.match(html, /data-wave-reports=""[^>]*disabled/);
  assert.match(html, /this task names no thread, so its reports cannot be located/);
});

test("unfolded, the list is one new-tab link per report, and the chip carries the count", () => {
  lane.resetReports();
  const key = lane.reportKey(reportMember());
  lane.setReports(key, {
    status: "ok",
    reports: [
      { name: "a.html", path: "docs/reports/a.html", rel: "docs/reports/a.html", title: "The first report", at: new Date().toISOString(), source: "deliverable", url: "/api/reports/view?thread=t-a&task=4&path=docs%2Freports%2Fa.html" },
      { name: "b.html", path: "docs/reports/b.html", rel: "docs/reports/b.html", title: "The second report", at: new Date().toISOString(), source: "tree", url: "/api/reports/view?thread=t-a&task=4&path=docs%2Freports%2Fb.html" },
    ],
  });
  lane.openReports(key);
  const closed = lane.memberHtml(reportMember());
  // The count is on the chip even before the list is drawn again by a repaint.
  assert.match(closed, /aria-expanded="true"/);
  assert.match(closed, />reports 2<\/button>/);
  const html = lane.reportsListHtml(reportMember());
  assert.match(html, /data-wave-report-list="t-a\|4"/);
  assert.match(html, /<a class="wave-report-link" href="\/api\/reports\/view\?thread=t-a&amp;task=4&amp;path=docs%2Freports%2Fa\.html" target="_blank" rel="noopener"/);
  assert.match(html, /The first report/);
  assert.match(html, /The second report/);
  assert.match(html, /docs\/reports\/a\.html/);
  // Both links are new tabs; the reader asked for one and the list must not decide otherwise for a nested path.
  assert.equal([...html.matchAll(/<a /g)].length, 2);
  assert.equal([...html.matchAll(/target="_blank"/g)].length, 2);
  assert.equal([...html.matchAll(/rel="noopener"/g)].length, 2);
});

test("an answer with no report is said in words, not drawn as an empty list", () => {
  lane.resetReports();
  const key = lane.reportKey(reportMember());
  lane.setReports(key, { status: "ok", reports: [] });
  lane.openReports(key);
  const html = lane.memberHtml(reportMember());
  assert.match(html, />no reports<\/button>/);
  assert.match(html, /no \.html report recorded for this task/);
});

test("a report with no file is named with its reason and given no link", () => {
  lane.resetReports();
  const key = lane.reportKey(reportMember());
  lane.setReports(key, {
    status: "ok",
    reports: [{ name: "gone.html", path: "docs/reports/gone.html", rel: null, title: "The gone report", at: null, source: "deliverable", url: null, why: "the delivered file is gone" }],
  });
  lane.openReports(key);
  const html = lane.reportsListHtml(reportMember());
  assert.doesNotMatch(html, /<a /);
  assert.match(html, /The gone report/);
  assert.match(html, /the delivered file is gone/);
});

test("a failed read is an alert in the list, never a silent empty one", () => {
  lane.resetReports();
  const key = lane.reportKey(reportMember());
  lane.setReports(key, { status: "error", reports: [], error: "HTTP 500" });
  lane.openReports(key);
  const html = lane.reportsListHtml(reportMember());
  assert.match(html, /role="alert"/);
  assert.match(html, /the reports read failed: HTTP 500/);
});

test("the chip's state is per task, and closing one leaves the other's answer cached", () => {
  lane.resetReports();
  const one = lane.reportKey(reportMember({ id: 4 }));
  const two = lane.reportKey(reportMember({ id: 5 }));
  assert.notEqual(one, two);
  lane.setReports(one, { status: "ok", reports: [{ name: "a.html", title: "A", url: "/x", at: null, source: "tree", path: "a", rel: "a" }] });
  lane.openReports(one);
  lane.closeReports(one);
  assert.equal(lane.reportsOpenFor(one), false);
  assert.equal(lane.reportsFor(one).reports.length, 1, "the answer survives the fold, so the next press is not a second read");
  assert.equal(lane.reportsFor(two), null);
  const html = lane.memberHtml(reportMember({ id: 5 }));
  assert.match(html, />reports<\/button>/, "a task nobody read yet says reports, not another task's count");
});

// ---- the end group and the tree each row names (row 882) -------------------------------------------------------------
// The reader's three asks, in markup terms: the two end chips are ONE group with the list outside it; the count is the
// chip's own label with the CSS that keeps it whole; and each row's meta names the tree the file came from.
test("the reports chip sits beside the deliverables chip in one end group, and the open list stays outside it", () => {
  lane.resetReports();
  const member = reportMember({ id: 4, assistantId: "assistant-3", assistantLabel: "Assistant #3" });
  const key = lane.reportKey(member);
  lane.setReports(key, {
    status: "ok",
    reports: [{ name: "a.html", path: "docs/reports/a.html", rel: "docs/reports/a.html", title: "The report", at: null, source: "tree", tree: "p/.worktrees/one", branch: "feat/one", url: "/x" }],
  });
  lane.openReports(key);
  const html = lane.memberHtml(member);
  // ONE group holds both buttons, the deliverables button first and the reports chip immediately after it.
  const group = html.match(/<span class="wave-member-ends">([\s\S]*?)<\/span><div class="wave-reports-list"/);
  assert.ok(group, `the two chips are one group and the list follows it: ${html.slice(html.indexOf("wave-member-ends"), html.indexOf("wave-member-ends") + 600)}`);
  const inside = group[1];
  assert.match(inside, /class="chip wave-deliver/, "the deliverables button is in the group");
  assert.match(inside, /class="chip wave-reports/, "the reports chip is in the group");
  assert.ok(inside.indexOf("wave-deliver") < inside.indexOf("wave-reports"), "deliverables comes first, reports immediately beside it");
  // The list is a BLOCK UNDER the line: it is after the group closes, not inside the inline-flex group.
  assert.ok(html.indexOf("</span><div class=\"wave-reports-list\"") > html.indexOf("<span class=\"wave-member-ends\">"));
  assert.equal((html.match(/wave-reports-list/g) || []).length, 1, "exactly one list, outside the group");
});

test("a long count is the chip's own whole label, and the sheet sizes and keeps it on one line", () => {
  lane.resetReports();
  const member = reportMember();
  const key = lane.reportKey(member);
  lane.setReports(key, { status: "ok", reports: Array.from({ length: 10000 }, () => ({})) });
  const html = lane.memberHtml(member);
  // The count is inside the chip's text, not spilling into a second element or a tooltip.
  assert.match(html, /<button type="button" class="chip wave-reports"[^>]*>reports 10000<\/button>/);
  // The rules that keep it whole: content width, one line, no clipping, and no growth past the row's last track.
  const css = readFileSync(new URL("../public/initiatives.css", import.meta.url), "utf8");
  const start = css.indexOf("#as-initiatives .wave-member .wave-reports {");
  const rule = css.slice(start, css.indexOf("}", start));
  assert.ok(start >= 0, "the reports chip has its own rule");
  assert.match(rule, /width: max-content/);
  assert.match(rule, /min-width: max-content/);
  assert.match(rule, /white-space: nowrap/);
  assert.match(rule, /overflow: visible/);
  assert.match(rule, /max-width: 100%/);
  assert.match(rule, /font-variant-numeric: tabular-nums/);
});

test("every report row names its own tree, and two rows from two trees read differently", () => {
  const one = lane.reportRowHtml({ title: "From the first tree", rel: "docs/reports/a.html", at: null, source: "tree", tree: "p/.worktrees/first", branch: "feat/first" });
  const two = lane.reportRowHtml({ title: "From the second tree", rel: "docs/reports/b.html", at: null, source: "deliverable", tree: "p/.worktrees/second", branch: "feat/second" });
  assert.match(one, /from feat\/first/);
  assert.match(two, /from feat\/second/);
  assert.doesNotMatch(one + two, /from tree|from deliverable/, "a row that knows its tree never falls back to the source word");
  assert.match(one, /data-report-tree="feat\/first"/);
  assert.match(two, /data-report-tree="feat\/second"/);
});

test("a row whose tree is gone still names the directory it had", () => {
  const gone = lane.reportRowHtml({ title: "The gone tree's report", rel: null, path: "p/.worktrees/gone/docs/reports/x.html", at: null, source: "deliverable", tree: "p/.worktrees/gone", branch: null });
  // No branch survives, so the directory is the name - and it is still specific, not "from deliverable".
  assert.match(gone, /from p\/\.worktrees\/gone/);
  assert.doesNotMatch(gone, /from deliverable/);
  assert.match(gone, /data-report-tree="p\/\.worktrees\/gone"/);
});

// ---- the bar's two presses, and who owns it (row 291) ---------------------------------------------------------------
// The reader's three asks are one element's layout plus two behaviours. The WIDTH is a CSS question proved on the real
// page (tools/verify-waves-lane.mjs measures every bar against its section at 1440 and 768, with no card scrollbar);
// what THIS file proves is the markup the presses are wired from:
//
//   * a member whose read carries its owner draws ONE chip with the id, the task and the title on it, in the worktree
//     column's own tag language, and the tag is the same string that column derives for the same assistant;
//   * the bar names the owner and the task, and its title is a real button, so the pointer presses the row and the
//     keyboard presses the title;
//   * a member whose row names no owner draws no press and no chip, instead of a chip that would name a guess.
const ownedMember = (over = {}) => ({
  id: 309,
  title: "the record of a long task title that has to wrap rather than widen the bar",
  project: "agent-worktree-gui",
  state: "done",
  thread: "t-a",
  assistantId: "assistant-3",
  assistantName: "Assistant #3",
  assistantLabel: "Manager 3",
  ...over,
});

test("an owned member carries the owner chip as the worktree column draws it: the tag, the id and the task", () => {
  const html = lane.memberHtml(ownedMember());
  assert.match(html, /data-member-owner="assistant-3"/);
  assert.match(html, /data-wave-open="assistant-3" data-wave-task="309"/);
  assert.match(html, /class="owner-tag wave-owner" data-wave-owner="assistant-3" data-wave-task="309"/);
  // The tag is derived exactly as public/app.js `ownerTagOf` derives the worktree column's: initials + number.
  assert.match(html, /"owner-tag wave-owner"[^>]*>M3<\/button>/);
  assert.equal(lane.ownerTagOf(ownedMember()), "M3");
  assert.equal(lane.ownerTagOf({ assistantLabel: "Manager 12" }), "M12");
  assert.equal(lane.ownerTagOf({ assistantName: "Assistant #3" }), "A3");
  // The chip carries the sentence's own fields, never a lookup at press time.
  assert.match(html, /data-wave-title="the record of a long task title that has to wrap rather than widen the bar"/);
});

test("the bar's title is a button for the keyboard and the row carries the same press for the pointer", () => {
  const html = lane.memberHtml(ownedMember());
  assert.match(html, /<button type="button" class="wave-member-title wave-open" data-wave-open="assistant-3" data-wave-task="309"/);
  assert.match(html, /<div class="wave-member"[^>]*data-wave-open="assistant-3" data-wave-task="309"/);
  // The title is the words it always drew, not a control the reader has to learn.
  assert.match(html, />the record of a long task title that has to wrap rather than widen the bar<\/button>/);
});

test("a member whose row names no owner keeps its title as text and grows no chip", () => {
  const html = lane.memberHtml(ownedMember({ assistantId: null, assistantName: null, assistantLabel: null }));
  assert.doesNotMatch(html, /data-wave-open=/);
  assert.doesNotMatch(html, /data-wave-owner=/);
  assert.match(html, /<span class="wave-member-title">/);
});

// WHY A WAVE THAT CANNOT OPEN SAYS WHY ON ITS OWN ROW (queue row 1789). The state chip carried the fold's sentence in
// its `title` only, so a wave reading `unknown` drew two words and the blocking rows it named - #1590, #1591, #1681 and
// the rest - existed only inside the 409 body POST /api/waves/open answers. A blocking fact is not a hover: the row
// prints it, above the body, folded or not - the same rule the refused lane set already follows.
test("a wave that cannot open prints its blocking rows on the row, not only in a tooltip", () => {
  const unknown = lane.waveHtml(
    wave({ state: "unknown", stateWord: "unknown", stateWhy: "the exit gate reads met, but #1590, #1591 have run and name no tree" }),
    null,
  );
  const said = /<div class="as-ask is-bad wave-blocked" role="alert" data-wave-blocked="unknown">([\s\S]*?)<\/div>/.exec(unknown);
  assert.ok(said, "the sentence is drawn as its own alert, outside the body");
  assert.match(said[1], /This wave cannot open: its state cannot be read\./);
  assert.match(said[1], /#1590, #1591 have run and name no tree/, "the rows it names are on the line, where a reader can see them");
  // A blocked wave says blocked, not "cannot be read": the two states are different facts.
  const blocked = lane.waveHtml(wave({ state: "blocked", stateWord: "blocked", stateWhy: "#7 is parked" }), null);
  assert.match(blocked, /data-wave-blocked="blocked"/);
  assert.match(blocked, /This wave cannot open: it is blocked\./);
  assert.match(blocked, /#7 is parked/);
  // A wave that can open draws none of it: a warning about work going right is noise.
  assert.doesNotMatch(lane.waveHtml(wave({ state: "ready", stateWord: "ready", stateWhy: "the entry gate reads met: clean" }), null), /wave-blocked/);
  assert.doesNotMatch(lane.waveHtml(wave({ state: "done", stateWord: "done", stateWhy: "the exit gate reads met: #1 merged" }), null), /wave-blocked/);
  assert.doesNotMatch(lane.waveHtml(wave({ state: "running", stateWord: "running", stateWhy: "#1 is running" }), null), /wave-blocked/);
  // And a refused lane set keeps its one sentence: the fold's why is that same refusal, and saying it twice is not twice
  // the fact. A refusal is a two-lane fact, so the fixture carries the lanes it needs to reach the drawing.
  const refused = lane.waveHtml(
    wave({
      state: "blocked",
      stateWord: "blocked",
      stateWhy: "lane a and lane b share the tree /w",
      laneRefused: "lane a and lane b share the tree /w",
      laneCount: 2,
      laneJoinOwed: true,
      lanes: [
        { key: "a", label: "a", state: "done", members: [], trees: ["/w"], read: { ok: true, why: "lane a names 1 tree" } },
        { key: "b", label: "b", state: "done", members: [], trees: ["/w"], read: { ok: true, why: "lane b names 1 tree" } },
      ],
    }),
    null,
  );
  assert.match(refused, /wave-lanes-bad/);
  assert.doesNotMatch(refused, /wave-blocked/);
});
