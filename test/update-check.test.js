// The reload decision, as a pure function of what the page knows.
//
// public/core/update-check.js is a classic script in the browser and a plain module to node (it
// exports nothing, publishes itself on globalThis and skips its page wiring when there is no
// document), so this imports the ONE implementation the page runs rather than a copy of it.
import assert from "node:assert/strict";
import test from "node:test";

await import("../public/core/update-check.js");
const { MODES, DEFAULT_MODE, normaliseMode, reloadDecision, buildRows, NO_LINE, chipControls, forceConfirm, FORCE_LABEL } = globalThis.wtUpdateCheck;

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
        { version: "1.76.25", note: "feat: the expanded chip (aaa1111)" },
        { version: "1.76.24", note: null },
        { version: "1.76.23", note: "fix: a real fix (fff6666)" },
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
  assert.equal(NO_LINE, "no changelog line found", "the sentence a release with no non-docs bullet gets");
  assert.equal(rows.note, "", "rows are their own answer; the note is only for none");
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
