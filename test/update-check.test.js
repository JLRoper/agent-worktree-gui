// The reload decision, as a pure function of what the page knows.
//
// public/core/update-check.js is a classic script in the browser and a plain module to node (it
// exports nothing, publishes itself on globalThis and skips its page wiring when there is no
// document), so this imports the ONE implementation the page runs rather than a copy of it.
import assert from "node:assert/strict";
import test from "node:test";

await import("../public/core/update-check.js");
const { MODES, DEFAULT_MODE, normaliseMode, reloadDecision, buildRows, NO_LINE, DOCS_ONLY, chipControls, forceConfirm, FORCE_LABEL, HELD_TAG, buildName, chipSentence, pinPlan } = globalThis.wtUpdateCheck;

test("the setting is off / prompt / auto, and prompt is the default", () => {
  assert.deepEqual(MODES, ["off", "prompt", "auto"]);
  assert.equal(DEFAULT_MODE, "prompt", "a reader who never opens Settings is offered the reload, never given it");
  assert.equal(normaliseMode(undefined), "prompt");
  assert.equal(normaliseMode("nonsense"), "prompt", "a stored value that is not a mode falls back to the default");
  assert.equal(normaliseMode("auto"), "auto");
});

test("a page running the served build has nothing to do, whatever the mode", () => {
  for (const mode of MODES) {
    assert.deepEqual(
      reloadDecision({ versionChanged: false, drafting: false, streaming: false, mode }),
      { action: "none", hold: false, reason: "current" },
      `mode ${mode}`
    );
  }
  assert.deepEqual(reloadDecision(), { action: "none", hold: false, reason: "current" }, "no arguments is not a change");
});

test("off never reloads and never offers, even when the build moved", () => {
  for (const drafting of [false, true]) {
    for (const streaming of [false, true]) {
      assert.deepEqual(
        reloadDecision({ versionChanged: true, drafting, streaming, mode: "off" }),
        { action: "none", hold: false, reason: "off" },
        `drafting=${drafting} streaming=${streaming}`
      );
    }
  }
});

test("prompt offers the reload when the page is idle", () => {
  assert.deepEqual(
    reloadDecision({ versionChanged: true, drafting: false, streaming: false, mode: "prompt" }),
    { action: "prompt", hold: false, reason: "prompt" }
  );
});

test("auto takes the reload when the page is idle", () => {
  assert.deepEqual(
    reloadDecision({ versionChanged: true, drafting: false, streaming: false, mode: "auto" }),
    { action: "reload", hold: false, reason: "auto" }
  );
});

test("a draft holds the reload in both modes — it is never thrown away", () => {
  for (const mode of ["prompt", "auto"]) {
    assert.deepEqual(
      reloadDecision({ versionChanged: true, drafting: true, streaming: false, mode }),
      { action: "hold", hold: true, reason: "drafting" },
      `mode ${mode}`
    );
  }
});

test("a streaming turn holds the reload in both modes", () => {
  for (const mode of ["prompt", "auto"]) {
    assert.deepEqual(
      reloadDecision({ versionChanged: true, drafting: false, streaming: true, mode }),
      { action: "hold", hold: true, reason: "streaming" },
      `mode ${mode}`
    );
  }
});

test("streaming is named first when both guards are up — it is the one that is over on its own", () => {
  for (const mode of ["prompt", "auto"]) {
    assert.deepEqual(
      reloadDecision({ versionChanged: true, drafting: true, streaming: true, mode }),
      { action: "hold", hold: true, reason: "streaming" },
      `mode ${mode}`
    );
  }
});

test("a missing or unknown mode behaves as prompt, not as auto", () => {
  assert.deepEqual(reloadDecision({ versionChanged: true, drafting: false, streaming: false }), { action: "prompt", hold: false, reason: "prompt" });
  assert.deepEqual(reloadDecision({ versionChanged: true, drafting: false, streaming: false, mode: "" }), { action: "prompt", hold: false, reason: "prompt" });
  assert.deepEqual(reloadDecision({ versionChanged: true, drafting: false, streaming: false, mode: "off " }), { action: "prompt", hold: false, reason: "prompt" });
});

// ---- the expanded chip -------------------------------------------------------------------------
// `buildRows` is the panel's content as data: the build a reload would pick up, and one line per
// release between this tab's build and that one. It sits beside reloadDecision on the export, so
// every case below is decided without a document - which is the half of a hover panel a node test
// can honestly prove.

test("the expanded chip names the build a reload would pick up: release, then short hash", () => {
  const rows = buildRows({
    served: {
      version: "d25f985c1234",
      semver: "1.76.24",
      restart: { semver: "1.76.25", version: "d25f985c1234" },
      since: "1.76.24",
      releases: [],
    },
    loadedSemver: "1.76.24",
  });
  assert.equal(rows.head, "1.76.25 · d25f985c", "the release and the first eight characters of the hash");
  assert.deepEqual(rows.rows, []);
  assert.equal(rows.note, "no released version between this build and the one on disk", "an empty range says so instead of drawing a blank box");
});

test("every release between the two builds gets its line, and one with no line still gets a row", () => {
  const rows = buildRows({
    served: {
      version: "aaaa1111bbbb",
      restart: { semver: "1.76.25", version: "aaaa1111bbbb" },
      since: "1.76.22",
      releases: [
        { version: "1.76.25", note: "feat: the expanded chip (aaa1111)", docs: false },
        { version: "1.76.24", note: null, docs: false },
        { version: "1.76.23", note: "fix: a real fix (fff6666)", docs: false },
      ],
    },
    loadedSemver: "1.76.22",
  });
  assert.equal(rows.head, "1.76.25 · aaaa1111");
  assert.deepEqual(rows.rows, [
    { version: "1.76.25", line: "feat: the expanded chip (aaa1111)" },
    { version: "1.76.24", line: NO_LINE },
    { version: "1.76.23", line: "fix: a real fix (fff6666)" },
  ]);
  assert.equal(NO_LINE, "no changelog line found", "the sentence a release the changelog has no section for yet gets");
  assert.equal(rows.note, "", "rows are their own answer; the note is only for none");
});

// THE CAST THE ROW ASKED FOR: three builds, one docs-only release, one carrying a product line, and the
// current build. The fixture is this repo's own history, which is where the reader met the defect: 3.43.127
// carried one commit (the changelog render), 3.43.129 carried a refactor, and 3.43.130 - the build on disk,
// the one a reload would put into service - carried the render and a report note. Every sentence below is
// asserted, because the sentence IS the fix: the chip used to say "no changelog line found" for all three of
// the docs-only ones, which reads as a broken changelog rather than as a release that carried documentation.
test("a docs-only release says 'docs only', a product release says its bullet, and the current build is named", () => {
  const served = {
    version: "db29442f11aa",
    semver: "3.43.130",
    restart: { semver: "3.43.130", version: "db29442f11aa" },
    since: "3.43.126",
    releases: [
      { version: "3.43.130", note: null, docs: true },
      { version: "3.43.129", note: "refactor(board): the live pulse moves to public/board/live-pulse.js (cut 8, row 1361)", docs: false },
      { version: "3.43.127", note: null, docs: true },
    ],
  };
  const rows = buildRows({ served, loadedSemver: "3.43.126" });
  assert.equal(rows.head, "3.43.130 · db29442f", "the current build: the release a reload would put into service, and its short hash");
  assert.deepEqual(rows.rows, [
    { version: "3.43.130", line: "docs only" },
    { version: "3.43.129", line: "refactor(board): the live pulse moves to public/board/live-pulse.js (cut 8, row 1361)" },
    { version: "3.43.127", line: "docs only" },
  ]);
  assert.equal(DOCS_ONLY, "docs only");
  assert.doesNotMatch(DOCS_ONLY, /[\u2013\u2014]/, "no dash of any kind in the reader's own words");
  for (const row of rows.rows) {
    assert.notEqual(row.line, NO_LINE, `${row.version} carries documentation, so the chip must not imply its changelog is missing`);
  }

  // The flag is the whole difference. Take it off one release and nothing changes in the payload except
  // that fact - which is what a release the post-merge render has not reached yet looks like, and that one
  // really does have nothing to show.
  const unrendered = buildRows({
    served: { ...served, version: "eeee5555ffff", restart: { semver: "3.43.131", version: "eeee5555ffff" }, since: "3.43.130", releases: [{ version: "3.43.131", note: null, docs: false }] },
    loadedSemver: "3.43.130",
  });
  assert.equal(unrendered.head, "3.43.131 · eeee5555", "a bump whose render has not run is still the build a reload picks up");
  assert.deepEqual(unrendered.rows, [{ version: "3.43.131", line: NO_LINE }], "and nothing describes it yet, which is a different sentence");

  // A panel that predates the flag answers no `docs` at all: the page must not invent "docs only" from a
  // missing field, so the absent case keeps the old sentence.
  const legacy = buildRows({
    served: { version: "aaaa1111bbbb", restart: { semver: "1.76.25", version: "aaaa1111bbbb" }, since: "1.76.24", releases: [{ version: "1.76.25", note: null }] },
    loadedSemver: "1.76.24",
  });
  assert.deepEqual(legacy.rows, [{ version: "1.76.25", line: NO_LINE }], "no flag is not a docs-only claim");
});

test("a tab whose shell carried no release number lists the disk build and says the range is unknown", () => {
  const rows = buildRows({
    served: {
      version: "aaaa1111bbbb",
      restart: { semver: "1.76.25", version: "aaaa1111bbbb" },
      since: null,
      releases: [{ version: "1.76.25", note: null }],
    },
    loadedSemver: "",
  });
  assert.equal(rows.rows.length, 1, "the release on disk is still named");
  assert.equal(rows.rows[0].line, NO_LINE);

  const empty = buildRows({ served: { version: "aaaa1111bbbb", restart: { semver: "1.76.25", version: "aaaa1111bbbb" }, since: null, releases: [] }, loadedSemver: "" });
  assert.equal(empty.note, "this tab did not name the version it is running");
});

test("a served answer with no releases key paints nothing rather than throwing", () => {
  const rows = buildRows({ served: { version: "aaaa1111bbbb", restart: { semver: "1.76.25", version: "aaaa1111bbbb" } }, loadedSemver: "1.76.24" });
  assert.deepEqual(rows.rows, []);
  assert.equal(rows.head, "1.76.25 · aaaa1111");
  assert.deepEqual(buildRows(), { head: "unknown", rows: [], note: "this tab did not name the version it is running" });
});

// ---- the Force reload control -------------------------------------------------------------------
// The chip's second act: the one way past a hold, drawn ONLY while the hold is on, and never a mode of
// its own. Both halves are data - `chipControls` says what the chip draws, `forceConfirm` says what the
// question costs - so a node test decides them without a document; the painted chip is driven in a real
// browser by tools/verify-update-chip-force.mjs.

test("a held decision renders Force reload, and an unheld one does not", () => {
  const held = [
    reloadDecision({ versionChanged: true, drafting: true, streaming: false, mode: "prompt" }),
    reloadDecision({ versionChanged: true, drafting: false, streaming: true, mode: "prompt" }),
    reloadDecision({ versionChanged: true, drafting: true, streaming: false, mode: "auto" }),
    reloadDecision({ versionChanged: true, drafting: false, streaming: true, mode: "auto" }),
  ];
  for (const decision of held) {
    const controls = chipControls(decision);
    assert.equal(decision.hold, true, `the fixture is held for ${decision.reason}`);
    assert.equal(controls.forceDrawn, true, `a held reload draws the way through it (${decision.reason})`);
    assert.equal(controls.forceLabel, "Force reload");
    assert.equal(controls.reloadDisabled, true, "Reload itself stays disabled: the force control is a second act, not an enabled Reload");
    assert.match(controls.forceTitle, /confirm/);
  }
  const unheld = [
    reloadDecision({ versionChanged: true, drafting: false, streaming: false, mode: "prompt" }),
    reloadDecision({ versionChanged: true, drafting: false, streaming: false, mode: "auto" }),
    reloadDecision({ versionChanged: false, drafting: true, streaming: true, mode: "prompt" }),
    reloadDecision({ versionChanged: true, drafting: false, streaming: false, mode: "off" }),
  ];
  for (const decision of unheld) {
    const controls = chipControls(decision);
    assert.equal(decision.hold, false, `the fixture is not held (${decision.reason})`);
    assert.equal(controls.forceDrawn, false, `nothing is held, so there is no force control (${decision.reason})`);
    assert.equal(controls.reloadDisabled, false);
  }
  assert.equal(FORCE_LABEL, "Force reload");
});

test("the force control is a second act on the chip, not a fourth mode", () => {
  assert.deepEqual(MODES, ["off", "prompt", "auto"], "the three modes are untouched");
  // Every decision the chip can be handed draws the control from the hold and from nothing else, and
  // the decision itself is unchanged: an idle page in prompt mode is still one Reload press away.
  for (const mode of MODES) {
    for (const drafting of [false, true]) {
      for (const streaming of [false, true]) {
        for (const versionChanged of [false, true]) {
          const decision = reloadDecision({ versionChanged, drafting, streaming, mode });
          const controls = chipControls(decision);
          assert.equal(controls.forceDrawn, decision.hold);
          assert.equal(controls.reloadDisabled, decision.hold);
          if (!decision.hold) assert.equal(controls.forceTitle, "", "an undrawn control carries no tooltip to stumble into");
        }
      }
    }
  }
  // A prompt on an idle page is not a hold: the reader gets the ordinary Reload and no way past it.
  assert.deepEqual(reloadDecision({ versionChanged: true, mode: "prompt" }), { action: "prompt", hold: false, reason: "prompt" });
});

test("the confirm names exactly what the force costs: the draft, the streaming turn, or both", () => {
  const draft = forceConfirm({ drafting: true, streaming: false });
  assert.match(draft, /unsent draft text/);
  assert.match(draft, /lost/);
  assert.doesNotMatch(draft, /gateway/, "nothing streams, so no run is named");

  const stream = forceConfirm({ drafting: false, streaming: true });
  assert.match(stream, /keeps running in the gateway/, "the run survives the reload");
  assert.match(stream, /attaches again on the new page/, "and the card comes back on the new page");
  assert.match(stream, /not killed/, "the reader is told the run is not killed");
  assert.doesNotMatch(stream, /draft/, "nothing is unsent, so no draft is named");

  const both = forceConfirm({ drafting: true, streaming: true });
  assert.match(both, /unsent draft text/);
  assert.match(both, /lost/);
  assert.match(both, /keeps running in the gateway/);
  assert.match(both, /not killed/);

  for (const message of [draft, stream, both]) {
    assert.ok(message.startsWith("Force reload"), message);
    assert.doesNotMatch(message, /[\u2013\u2014]/, "no dash of any kind in the reader's own words");
  }
  assert.match(forceConfirm(), /Nothing is held now/, "the press that lands after the hold let go costs nothing");
});

// ---- the HELD state, in the reader's words ------------------------------------------------------
// This is the state that stranded the reader: the build had moved, the composer still held text the
// server already had, and the chip that could have told him said so in a dim line at the bottom-left of
// the page. The sentence is therefore data, decided here, and the page half only applies it.

test("a held chip names the box that holds the draft, the count, and both builds", () => {
  assert.equal(HELD_TAG, "reload held", "the badge's own words; the stylesheet draws them in capitals");
  assert.equal(buildName("b056eec7fe37", "3.25.0"), "3.25.0 b056eec7", "the release, then the short hash");
  assert.equal(buildName("b056eec7fe37", ""), "b056eec7", "a tab that named no release still names its build");

  const held = chipSentence({
    hold: true,
    reason: "drafting",
    loaded: "b056eec7fe37",
    served: "9a11c0de9a11",
    loadedSemver: "3.25.0",
    servedSemver: "3.26.0",
    host: "the New agent prompt",
    chars: 37,
  });
  assert.equal(
    held,
    "a newer panel build is ready (3.25.0 b056eec7 -> 3.26.0 9a11c0de). Reload held by the unsent draft in the New agent prompt (37 characters). Send or clear it, then press Reload."
  );
  assert.match(held, /the New agent prompt/, "the box is NAMED, not referred to as 'a draft'");
  assert.match(held, /37 characters/, "how much is being protected is on the chip");
  assert.match(held, /Send or clear it, then press Reload/, "the way out is on the chip, not in a hover panel");

  const one = chipSentence({ hold: true, reason: "drafting", loaded: "aaaa1111", served: "bbbb2222", loadedSemver: "3.25.0", servedSemver: "3.26.0", host: "the reply to row 1275", chars: 1 });
  assert.match(one, /\(1 character\)/, "one character is not '1 characters'");

  const anon = chipSentence({ hold: true, reason: "drafting", loaded: "aaaa1111", served: "bbbb2222", loadedSemver: "3.25.0", servedSemver: "3.26.0", host: "", chars: 0 });
  assert.match(anon, /Reload held by an unsent draft\./, "a draft with no box to name says so, with no empty brackets");
  assert.doesNotMatch(anon, /\(\)/, "no empty parentheses");

  const streaming = chipSentence({ hold: true, reason: "streaming", loaded: "aaaa1111", served: "bbbb2222", loadedSemver: "3.25.0", servedSemver: "3.26.0" });
  assert.match(streaming, /Reload held by a turn that is still streaming/);
  assert.match(streaming, /when the turn finishes/, "the reader is told the hold lifts on its own");
  assert.doesNotMatch(streaming, /draft/, "nothing unsent is named when nothing is unsent");

  const offered = chipSentence({ hold: false, reason: "prompt", loaded: "aaaa1111", served: "bbbb2222", loadedSemver: "3.25.0", servedSemver: "3.26.0" });
  assert.equal(offered, "a newer panel build is ready (3.25.0 aaaa1111 -> 3.26.0 bbbb2222)");
  assert.doesNotMatch(offered, /Reload held/, "an unheld chip never claims a hold");
});

test("every sentence the chip can say is free of em dashes and en dashes", () => {
  const cases = [
    chipSentence(),
    chipSentence({ hold: true, reason: "drafting", loaded: "aaaa1111", served: "bbbb2222", host: "the New agent prompt", chars: 12 }),
    chipSentence({ hold: true, reason: "drafting", loaded: "aaaa1111", served: "bbbb2222" }),
    chipSentence({ hold: true, reason: "streaming", loaded: "aaaa1111", served: "bbbb2222" }),
    chipSentence({ loadedKnown: false, served: "bbbb2222", servedSemver: "3.26.0" }),
  ];
  for (const sentence of cases) assert.doesNotMatch(sentence, /[\u2013\u2014]/, sentence);
});

// ---- a page with no build meta at all -----------------------------------------------------------
// A shell older than the build meta carries no panel-build, and a hand-made page may carry none. Such a
// page cannot prove which build it is running, so the one answer it must never get is "current": that is
// how a tab sits on old bytes forever. It is offered the reload, and never given it by auto.

test("a page with no meta is never told it is current, and never auto reloads", () => {
  assert.deepEqual(reloadDecision({ loadedKnown: false, mode: "prompt" }), { action: "prompt", hold: false, reason: "unknown" });
  assert.deepEqual(reloadDecision({ loadedKnown: false, mode: "auto" }), { action: "prompt", hold: false, reason: "unknown" }, "auto cannot take a reload it cannot prove is stale");
  assert.deepEqual(reloadDecision({ loadedKnown: false, mode: "" }), { action: "prompt", hold: false, reason: "unknown" }, "a page with no setting behaves as prompt");
  assert.deepEqual(reloadDecision({ loadedKnown: false, mode: "off" }), { action: "none", hold: false, reason: "off" }, "off still means off");

  for (const mode of ["prompt", "auto"]) {
    assert.deepEqual(reloadDecision({ loadedKnown: false, drafting: true, mode }), { action: "hold", hold: true, reason: "drafting" });
    assert.deepEqual(reloadDecision({ loadedKnown: false, streaming: true, mode }), { action: "hold", hold: true, reason: "streaming" });
    assert.deepEqual(reloadDecision({ loadedKnown: false, drafting: true, streaming: true, mode }), { action: "hold", hold: true, reason: "streaming" });
  }
  assert.deepEqual(reloadDecision({ versionChanged: true, loadedKnown: false, mode: "auto" }), { action: "prompt", hold: false, reason: "unknown" });

  // The sentence says what the page does know, and offers the one act that would put it on a known build.
  const sentence = chipSentence({ loadedKnown: false, served: "b056eec7fe37", servedSemver: "3.26.0" });
  assert.equal(sentence, "this tab did not name the build it loaded; the panel serves 3.26.0 b056eec7. Press Reload to start from a build this page can see.");
  assert.doesNotMatch(sentence, /current/, "never told it is current");
});

test("a known page is unaffected by the no-meta case: every old combination still returns its old answer", () => {
  // The same matrix the earlier tests walk, asserted again through the explicit flag, so a future change
  // to the unknown branch cannot quietly move a known page's decision.
  for (const mode of MODES) {
    for (const drafting of [false, true]) {
      for (const streaming of [false, true]) {
        for (const versionChanged of [false, true]) {
          const withFlag = reloadDecision({ versionChanged, drafting, streaming, mode, loadedKnown: true });
          const without = reloadDecision({ versionChanged, drafting, streaming, mode });
          assert.deepEqual(withFlag, without, `loadedKnown true must be the identical act (${mode} ${drafting} ${streaming} ${versionChanged})`);
        }
      }
    }
  }
});

// ---- where the held chip sits -------------------------------------------------------------------
// The pinning is the fix the reader asked for: the chip leaves the corner for the box that holds the
// draft. The geometry is pure, so the browser half proves it is applied rather than invented.

test("a held chip is pinned above the box, clamped into the window", () => {
  const viewport = { width: 1440, height: 900 };
  const chip = { width: 420, height: 44 };
  const above = pinPlan({ host: { top: 600, left: 200, width: 600, height: 80 }, chip, viewport });
  assert.deepEqual(above, { pinned: true, left: 200, top: 544, panelDown: false }, "bottom-left of the box, one margin above it");

  const clamped = pinPlan({ host: { top: 600, left: 1200, width: 400, height: 80 }, chip: { width: 452, height: 44 }, viewport });
  assert.equal(clamped.left, 976, "a box at the right edge pulls the chip back inside the window");
  assert.equal(clamped.pinned, true);

  const narrow = pinPlan({ host: { top: 600, left: 60, width: 400, height: 80 }, chip: { width: 2000, height: 44 }, viewport });
  assert.equal(narrow.left, 12, "a chip wider than the window still starts at the margin");
});

test("no room above the box puts the chip below it, and the panel opens downward", () => {
  const plan = pinPlan({ host: { top: 30, left: 100, width: 600, height: 80 }, chip: { width: 420, height: 44 }, viewport: { width: 1440, height: 900 } });
  assert.deepEqual(plan, { pinned: true, left: 100, top: 122, panelDown: true });

  const high = pinPlan({ host: { top: 20, left: 100, width: 600, height: 850 }, chip: { width: 420, height: 44 }, viewport: { width: 1440, height: 900 } });
  assert.equal(high.top, 12, "a box with room neither above nor below pins the chip at the top margin rather than off screen");
  assert.equal(high.panelDown, true, "and the release list opens downward so it is not clipped");
});

test("a box that is off screen sends the chip home instead of pinning it to nothing", () => {
  const viewport = { width: 1440, height: 900 };
  for (const host of [
    { top: -400, left: 100, width: 600, height: 80 },
    { top: 5000, left: 100, width: 600, height: 80 },
    { top: 400, left: -900, width: 600, height: 80 },
    { top: 400, left: 1500, width: 600, height: 80 },
  ]) {
    assert.deepEqual(pinPlan({ host, viewport }), { pinned: false, left: null, top: null, panelDown: false }, JSON.stringify(host));
  }
  assert.deepEqual(pinPlan({ host: null, viewport }), { pinned: false, left: null, top: null, panelDown: false }, "no box at all is the home corner");
  assert.deepEqual(pinPlan(), { pinned: false, left: null, top: null, panelDown: false });
});
