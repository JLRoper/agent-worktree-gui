// THE SORTED LISTS' CACHE, AND THE GUARD THAT HAS TO INVALIDATE IT (queue row 1833).
//
// `initiativeList()` and `archivedList()` hold the reader's sorted order in a field and rebuild it when a guard says
// the store moved. The guard was written against `this.doc`, and NOTHING in this store ever replaces `this.doc`: all
// thirteen mutations replace `doc.initiatives` (a map, a spread) or arrive through `load()` with a fresh array. It
// therefore compared two references that are equal by construction and could never fire. The cache stayed honest
// only because every mutation also wrote `this.indexCache = null` and every write runs `save()`, so the order a
// reader saw depended on thirteen call sites remembering an invariant nobody had told them about - and the next
// method written without those two lines would have served a stale order silently, behind a guard that looks like
// exactly the thing that prevents it.
//
// WHAT THIS FILE PINS, and the wrong answer behind each:
//
//   1. A WRITE THAT REPLACES THE ARRAY AND TOUCHES NOTHING ELSE IS DRAWN BY THE NEXT READ. The array identity is the
//      one fact every write here already changes, so it is the fact the guard has to read. The wrong answer is the
//      stale list - what a guard on `this.doc` answers, and the reading this test failed with before the fix.
//   2. THE KEY IS THE ARRAY, BY IDENTITY, never the document. This is the refactor-proof half: it fails if the guard
//      goes back to comparing a reference no write moves, including under a new field name.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { Initiatives } from "../lib/initiatives.js";

// No tree record and no drive letter anywhere in this file: the subject is the cache over `doc.initiatives`, and a
// literal drive-letter path is what tools/absolute-paths.mjs refuses in a tracked file.
function store(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-initiatives-sort-cache-"));
  const file = path.join(dir, "initiatives.json");
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  return { file, make: () => new Initiatives({ file, log: () => {} }) };
}

// A store as this panel writes one: cards carrying the reader's number, each with its own stamps so a fallback sort
// is as measurable as an ordered one.
function seed(file, records) {
  const body = { version: 1, savedAt: "2026-12-20T00:00:00.000Z", initiatives: records };
  writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, "utf8");
}

const card = (id, order, day = "01", extra = {}) => ({
  id,
  title: id.toUpperCase(),
  order,
  createdAt: `2026-12-${day}T00:00:00.000Z`,
  updatedAt: `2026-12-${day}T00:00:00.000Z`,
  lastChangedAt: `2026-12-${day}T00:00:00.000Z`,
  ...extra,
});

const ids = (list) => list.map((i) => i.id);

test("a write that replaces the array and touches nothing else is drawn by the next read", (t) => {
  const { file, make } = store(t);
  seed(file, [card("init_a", 1, "01"), card("init_b", 2, "02"), card("init_c", 3, "03")]);
  const s = make();
  // The index is built and held so that a write going through the `indexCache` setter would be visible below: this
  // test's whole premise is that the mutation path it uses touches neither.
  const index = s.index();
  assert.deepEqual(ids(s.initiativeList()), ["init_a", "init_b", "init_c"], "the reader's order, 1 to 3");

  // THE SHAPE EVERY MUTATION IN THIS STORE USES: replace the ARRAY and nothing else - no `save()`, no
  // `indexCache = null`. That is what the next mutator written looks like, and the guard is what has to cover it.
  const moved = new Map([["init_c", 1], ["init_a", 2], ["init_b", 3]]);
  s.doc.initiatives = s.doc.initiatives.map((i) => ({ ...i, order: moved.get(i.id) }));
  assert.equal(s.indexCache, index, "the write went through no setter: nothing cleared the sorted lists for it");

  assert.deepEqual(ids(s.initiativeList()), ["init_c", "init_a", "init_b"], "the next read reflects the move");
});

test("the guard's key is the array every write replaces, never the document", (t) => {
  const { file, make } = store(t);
  seed(file, [card("init_a", 1, "01"), card("init_b", 2, "02"), card("init_c", 3, "03", { archivedAt: "2026-12-10T00:00:00.000Z" })]);
  const s = make();

  s.initiativeList();
  assert.equal(s._sortedFor, s.doc.initiatives, "the cache records the array it was built from");
  assert.notEqual(s._sortedFor, s.doc, "never the document, which no write in this store replaces");
  assert.equal("_sortedDoc" in s, false, "the key that compared two equal references is gone");

  // Identity, not content: the same records in a NEW array are a change to the guard, so the read rebuilds. This is
  // the claim a later refactor cannot quietly drop.
  const before = s.doc.initiatives;
  s.doc.initiatives = before.slice();
  s.initiativeList();
  assert.notEqual(s._sortedFor, before, "a replacement array re-sorts even when every record in it is equal");
  assert.equal(s._sortedFor, s.doc.initiatives, "the key moved to the array the read just built from");

  // The archived list runs the same guard over the same array, and it is the read that is cached second, so a guard
  // that only worked for the first list would pass the reading above and fail this one.
  assert.deepEqual(ids(s.archivedList()), ["init_c"]);
  assert.equal(s._sortedFor, s.doc.initiatives, "one key, whichever of the two lists was built last");
  const archivedFrom = s.doc.initiatives;
  s.doc.initiatives = archivedFrom.slice();
  assert.deepEqual(ids(s.archivedList()), ["init_c"], "a replacement array re-sorts the archived list too");
  assert.equal(s._sortedFor, s.doc.initiatives);

  // Belt and braces, kept from the setter: an index cleared by hand still drops every list, and the key with them.
  s.indexCache = null;
  assert.equal(s._activeSorted, null, "the setter's clear is still there");
  assert.equal(s._archivedSorted, null);
  assert.equal(s._sortedFor, null, "and it drops the key, so no list survives against an array nobody points at");
});
