// THE FRAME AS PARTS (queue row 1352, plan item 1). A full snapshot is 6.0 MB on this board, and every write used to
// re-serialise all of it: 132 projects, of which one had moved. The parts module keeps one blob per project and re-makes
// only the blobs whose rows moved, keyed on the row-print ledger the push path already keeps (lib/snapshot-delta.js
// rowFingerprint / snapshotRowPrints).
//
// The facts pinned here:
//
//   1. the assembled text is EXACTLY JSON.stringify of the same value - same key order, same bytes - so a reader of the
//      frame cannot tell which projects were re-made and which were reused;
//   2. a project whose prints did not move is NOT re-serialised (the counting serializer is not called for it), and the
//      text still carries the moved project's new value;
//   3. a row the print map cannot vouch for makes that PROJECT be re-made, never reused;
//   4. no prints at all falls back to one full stringify, and the fallback leaves the cache alone;
//   5. a project that leaves the board leaves the cache, so the memory is the board's own size;
//   6. the counters name WHICH projects were re-made, which is what the report quotes and what the diagnostics read shows.
import assert from "node:assert/strict";
import test from "node:test";

import { createFrameParts } from "../lib/frame-parts.js";
import { rowFingerprint } from "../lib/snapshot-delta.js";

const row = (path, extra = {}) => ({ path, name: path.split("/").pop(), branch: "main", verdict: "MERGED", ...extra });
const project = (name, rows) => ({ name, summary: { rows: rows.length }, worktrees: rows });

// The prints a build hands the parts module: the same shape snapshotRowPrints answers, keyed "project::path".
function printsOf(projects) {
  const out = new Map();
  for (const p of projects) for (const r of p.worktrees || []) out.set(`${p.name}::${r.path}`, rowFingerprint(r));
  return out;
}

const board = (projects) => ({ generatedAt: "2026-12-21T00:00:00.000Z", settings: { chartTopCount: 10 }, projects, stats: { rows: 3 }, paths: { dataDir: "C:/x" } });

test("the assembled text is byte-identical to JSON.stringify of the same value", () => {
  const parts = createFrameParts();
  const value = board([
    project("alpha", [row("C:/w/a", { todo: { total: 1, sig: "1|0|0|0|-" }, collisions: [{ other: "b", line: 'x "y" and a - z' }] })]),
    project("beta", []),
    // A field whose value is undefined is dropped by JSON.stringify and must be dropped here too.
    { name: "gamma", summary: { rows: 0, note: undefined }, worktrees: [row("C:/w/g")] },
  ]);
  const text = parts.textFor(value, { prints: printsOf(value.projects) });
  assert.equal(text, JSON.stringify(value));
});

test("a project whose prints did not move is not re-serialised, and one whose print moved is", () => {
  const parts = createFrameParts();
  const before = board([
    project("alpha", [row("C:/w/a1"), row("C:/w/a2")]),
    project("beta", [row("C:/w/b1")]),
    project("gamma", [row("C:/w/g1")]),
  ]);
  const first = parts.textFor(before, { prints: printsOf(before.projects) });
  assert.equal(first, JSON.stringify(before));
  assert.equal(parts.stats().blobsBuilt, 3, "the first build makes every blob");

  // One row of beta moves, and nothing else.
  const after = board([
    project("alpha", [row("C:/w/a1"), row("C:/w/a2")]),
    project("beta", [row("C:/w/b1", { verdict: "UNMERGED", ahead: 3 })]),
    project("gamma", [row("C:/w/g1")]),
  ]);
  const second = parts.textFor(after, { prints: printsOf(after.projects) });
  assert.equal(second, JSON.stringify(after), "the assembled text is still exact");
  assert.deepEqual(parts.stats().lastRebuilt, ["beta"], "only the project whose print moved is re-made");
  assert.equal(parts.stats().blobsBuilt, 1, "exactly one project blob was serialised");
  assert.equal(parts.stats().reused, 2);
  assert.ok(second.includes("UNMERGED"), "the moved row's value is in the frame");
});

test("a row that moved inside a project re-makes that project and leaves the one beside it alone", () => {
  const parts = createFrameParts();
  const value = board([project("alpha", [row("C:/w/a1")]), project("beta", [row("C:/w/b1")])]);
  parts.textFor(value, { prints: printsOf(value.projects) });
  const held = parts.blobFor("alpha");
  const moved = board([project("alpha", [row("C:/w/a1", { todo: { total: 9 } })]), project("beta", [row("C:/w/b1")])]);
  parts.textFor(moved, { prints: printsOf(moved.projects) });
  assert.deepEqual(parts.stats().lastRebuilt, ["alpha"]);
  assert.equal(parts.stats().reused, 1, "the project beside it was not re-made");
  assert.ok(parts.blobFor("alpha") !== held, "a moved project's blob is new bytes");
});

test("a row the print map cannot vouch for re-makes that project, never reuses it", () => {
  const parts = createFrameParts();
  const value = board([project("alpha", [row("C:/w/a1")]), project("beta", [row("C:/w/b1")])]);
  parts.textFor(value, { prints: printsOf(value.projects) });
  const prints = printsOf(value.projects);
  prints.delete("beta::C:/w/b1");
  const changed = board([project("alpha", [row("C:/w/a1")]), project("beta", [row("C:/w/b1", { verdict: "ERROR" })])]);
  const text = parts.textFor(changed, { prints });
  assert.equal(text, JSON.stringify(changed), "a project it cannot vouch for is re-made from the value, so the frame is right");
  assert.deepEqual(parts.stats().lastRebuilt, ["beta"]);
});

test("no prints at all is one full stringify, and the cache is left alone", () => {
  const parts = createFrameParts();
  const value = board([project("alpha", [row("C:/w/a1")])]);
  parts.textFor(value, { prints: printsOf(value.projects) });
  const held = parts.blobFor("alpha");
  const again = board([project("alpha", [row("C:/w/a1", { verdict: "ON MAIN" })])]);
  const text = parts.textFor(again);
  assert.equal(text, JSON.stringify(again), "the fallback is the whole frame, exact");
  assert.equal(parts.stats().fallbackBuilds, 1);
  assert.equal(parts.blobFor("alpha"), held, "a fallback build does not overwrite a blob it did not build");
});

test("a project that leaves the board leaves the cache", () => {
  const parts = createFrameParts();
  const value = board([project("alpha", [row("C:/w/a1")]), project("beta", [row("C:/w/b1")])]);
  parts.textFor(value, { prints: printsOf(value.projects) });
  assert.equal(parts.stats().cachedProjects, 2);
  const smaller = board([project("alpha", [row("C:/w/a1")])]);
  parts.textFor(smaller, { prints: printsOf(smaller.projects) });
  assert.equal(parts.stats().cachedProjects, 1);
  assert.equal(parts.blobFor("beta"), null);
  assert.equal(parts.stats().lastRebuilt.length, 0, "the project that stayed is still reused");
});

test("a project that arrives is built, and the counters read what happened", () => {
  const parts = createFrameParts();
  const one = board([project("alpha", [row("C:/w/a1")])]);
  parts.textFor(one, { prints: printsOf(one.projects) });
  const two = board([project("alpha", [row("C:/w/a1")]), project("delta", [row("C:/w/d1"), row("C:/w/d2")])]);
  const text = parts.textFor(two, { prints: printsOf(two.projects) });
  assert.equal(text, JSON.stringify(two));
  assert.deepEqual(parts.stats().lastRebuilt, ["delta"]);
  const s = parts.stats();
  assert.equal(s.builds, 2);
  assert.equal(s.cachedProjects, 2);
  assert.ok(s.lastMs >= 0 && Number(s.lastMs) === s.lastMs);
  assert.ok(s.cachedBytes > 0);
});

test("a value that is not a project board falls back to the whole stringify", () => {
  const parts = createFrameParts();
  assert.equal(parts.textFor({ projects: "not-an-array" }, { prints: new Map() }), JSON.stringify({ projects: "not-an-array" }));
  assert.equal(parts.textFor(null), "null");
  assert.equal(parts.textFor([1, 2]), "[1,2]");
});
