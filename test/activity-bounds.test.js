import assert from "node:assert/strict";
import test from "node:test";
import {
  activityStats,
  boardEntries,
  boundRowMap,
  boundTouchedMap,
  clearActivityCaches,
  declaredPorts,
  MEMO_CACHE_MAX,
  MEMO_CACHE_MIN,
  MEMO_GLOBAL_KEYS,
  MEMO_KEYS_PER_WORKTREE,
  memoCapFor,
  narrowTouched,
  noteLiveWorktrees,
  panelThreadCpuUsage,
  placeSessions,
  TOUCHED_MAX_SESSIONS,
} from "../lib/activity.js";

// The touched map the attribution reads is built from a SQL read that is already capped to the newest tool-call
// rows, but the MAP itself had no documented ceiling: a store shape with many sessions could make one build hold
// an arbitrary number of them. These pin the two bounds and the no-change-for-open-sessions rule.

test("the touched map never exceeds its documented session bound and keeps the newest sessions", () => {
  const map = new Map();
  for (let i = 0; i < TOUCHED_MAX_SESSIONS + 50; i += 1) {
    map.set(`s${i}`, [{ at: i, paths: [`c:/w/${i}`] }]);
  }
  const bound = boundTouchedMap(map, { maxSessions: 10 });
  assert.equal(bound.size, 10);
  const newest = Array.from({ length: 10 }, (_, k) => `s${TOUCHED_MAX_SESSIONS + 49 - k}`);
  assert.deepEqual([...bound.keys()], newest, "the kept sessions are the newest by their newest call");
});

test("the touched map is returned unchanged when it is already inside both bounds", () => {
  const small = new Map([["a", [{ at: 1, paths: ["c:/w/a"] }]]]);
  assert.strictEqual(boundTouchedMap(small), small, "no copy for the common small case");
});

test("the call cap trims across sessions, newest first", () => {
  const map = new Map([
    ["a", [{ at: 3, paths: [] }, { at: 2, paths: [] }]],
    ["b", [{ at: 1, paths: [] }]],
  ]);
  const bound = boundTouchedMap(map, { maxSessions: 10, maxCalls: 2 });
  const kept = [...bound.values()].reduce((n, list) => n + list.length, 0);
  assert.equal(kept, 2);
  assert.equal(bound.get("a").length, 2);
  assert.equal(bound.has("b"), false);
});

test("narrowing to the sessions in scope drops closed ones and leaves an open session's attribution identical", () => {
  // `pathsIn` lowercases and normalises separators before the map is built; an entry's paths are already in that
  // form here.
  const sessions = [
    { id: "open", open: true, cwd: "c:/work/a", title: "A", running: false, lastActivityAt: 1 },
    { id: "closed", open: false, cwd: "c:/work/b", title: "B", running: false, lastActivityAt: 1 },
  ];
  const touched = new Map([
    ["open", [{ at: 2, paths: ["c:/work/a/src/x.js"] }]],
    ["closed", [{ at: 3, paths: ["c:/work/b/src/y.js"] }]],
  ]);
  const roots = ["c:/work/a", "c:/work/b"];

  const narrowed = narrowTouched(touched, new Set(["open"]));
  assert.deepEqual([...narrowed.keys()], ["open"], "the closed session's entries are not retained");

  const fromNarrowed = placeSessions(sessions, narrowed, roots);
  const fromFull = placeSessions(sessions, touched, roots);
  assert.equal(fromNarrowed.get("c:/work/a")?.[0]?.id, "open");
  assert.deepEqual(
    fromNarrowed.get("c:/work/a"),
    fromFull.get("c:/work/a"),
    "an open session lands on the same worktree either way",
  );
  // A closed session is never attributed, so dropping it changes no chip.
  assert.equal(fromFull.has("c:/work/b"), false);
});

test("a closed session still falls back to its cwd when its touched entry is dropped — but it is not drawn", () => {
  // Guards the quoted contract: narrowing only removes entries `placeSessions` already ignored.
  const sessions = [{ id: "closed", open: false, cwd: "c:/work/b", title: "B", running: false, lastActivityAt: 1 }];
  const touched = new Map([["closed", [{ at: 1, paths: ["c:/work/b/src/y.js"] }]]]);
  assert.equal(placeSessions(sessions, touched, ["c:/work/b"]).size, 0);
  assert.equal(placeSessions(sessions, narrowTouched(touched, new Set()), ["c:/work/b"]).size, 0);
});

// ---- the memo cache: bounded by the rows the panel serves (queue row 1644) ---------------------------------------
//
// The three shapes the row names are one job: an entry keyed by a LIVE row must survive, an entry keyed by a row
// the store no longer holds must go, and the size has to be readable. The memo cache is the panel's own per-row
// cache; `boundRowMap` is the same rule as a primitive a row-print ledger can use, so the two cannot drift.

test("the memo cap is derived from the rows the panel serves, inside its named floor and ceiling", () => {
  clearActivityCaches();
  assert.equal(memoCapFor(0), MEMO_CACHE_MIN, "a boot with no rows yet has the floor");
  assert.equal(memoCapFor(4), MEMO_CACHE_MIN, "a small board is still covered by the floor");
  assert.equal(memoCapFor(300), MEMO_GLOBAL_KEYS + MEMO_KEYS_PER_WORKTREE * 300, "two keys per row, plus the globals");
  assert.equal(memoCapFor(100_000), MEMO_CACHE_MAX, "a tree list this large is capped by the named ceiling");
  assert.equal(activityStats().memoCap, MEMO_CACHE_MIN, "the stats read the derived bound, not the ceiling");
  assert.deepEqual(activityStats().memoCapBase, {
    globals: MEMO_GLOBAL_KEYS,
    perWorktree: MEMO_KEYS_PER_WORKTREE,
    floor: MEMO_CACHE_MIN,
    ceiling: MEMO_CACHE_MAX,
  });
});

test("every live row keeps both of its memo entries; rows the store no longer holds are what the bound spends", async () => {
  clearActivityCaches();
  const live = Array.from({ length: 300 }, (_, i) => `fixtures/rows/live-${i}`);
  noteLiveWorktrees(live);
  const cap = memoCapFor();
  assert.equal(cap, MEMO_GLOBAL_KEYS + MEMO_KEYS_PER_WORKTREE * 300);

  // Both per-row reads the liveness pass makes: one `env:` key and one `board:` key per row.
  for (const p of live) {
    await declaredPorts(p);
    await boardEntries(p);
  }
  // And 600 rows the store no longer holds, read after them so they are the newest entries in the map.
  for (let i = 0; i < 600; i += 1) await declaredPorts(`fixtures/rows/gone-${i}`);

  const stats = activityStats();
  assert.ok(stats.memoKeys <= stats.memoCap, `memo keys ${stats.memoKeys} exceed the ${stats.memoCap} bound`);
  assert.equal(stats.memoLiveWorktrees, 300);
  assert.equal(stats.memoLiveKeys, 300 * MEMO_KEYS_PER_WORKTREE, "both entries for every live row survived");
  assert.ok(stats.memoDeadKeys <= cap - 300 * MEMO_KEYS_PER_WORKTREE, "dead keys fill the slack, never a live row's slot");
  assert.ok(stats.memoEvictions > 0, "the 600 dead rows were evicted, and the count says so");
  assert.equal(stats.memoOverCap, 0, "the live rows fit their own bound");
  clearActivityCaches();
});

test("a pass that names fewer rows evicts the rows that left the store, and keeps the ones it serves", async () => {
  clearActivityCaches();
  const rows = Array.from({ length: 120 }, (_, i) => `fixtures/rows/row-${i}`);
  noteLiveWorktrees(rows);
  for (const p of rows) {
    await declaredPorts(p);
    await boardEntries(p);
  }
  assert.equal(activityStats().memoKeys, 240);

  // The store now serves 40 of those rows: the cap falls to 86 keys and the other 80 rows are dead. Naming the
  // smaller set is what trims the cache - no other read has to arrive first.
  const kept = rows.slice(0, 40);
  noteLiveWorktrees(kept);
  const stats = activityStats();
  assert.ok(stats.memoKeys <= stats.memoCap, `memo keys ${stats.memoKeys} exceed the ${stats.memoCap} bound`);
  assert.equal(stats.memoCap, MEMO_GLOBAL_KEYS + MEMO_KEYS_PER_WORKTREE * 40);
  assert.equal(stats.memoLiveKeys, 40 * MEMO_KEYS_PER_WORKTREE, "every row still served kept both entries");
  assert.equal(stats.memoDeadKeys, 0, "and no row that left the store kept one");
  clearActivityCaches();
});

test("the flat ceiling is a backstop, not the bound: a store larger than it reports over-cap rather than growing", async () => {
  clearActivityCaches();
  // No live set at all: the floor is the bound, and an empty-store read cannot grow past it.
  for (let i = 0; i < MEMO_CACHE_MIN + 40; i += 1) await declaredPorts(`fixtures/rows/dead-${i}`);
  const stats = activityStats();
  assert.equal(stats.memoCap, MEMO_CACHE_MIN);
  assert.ok(stats.memoKeys <= MEMO_CACHE_MIN, `memo keys ${stats.memoKeys} exceed the floor ${MEMO_CACHE_MIN}`);
  clearActivityCaches();
});

// ---- boundRowMap: the row-print ledger's rule, proved on the ledger's own shape ---------------------------------

test("a row-print ledger keeps every live row's print and drops the rows the store no longer holds", () => {
  const map = new Map();
  for (let i = 0; i < 500; i += 1) map.set(`proj::fixtures/tree-${i}`, JSON.stringify({ path: `fixtures/tree-${i}`, verdict: "old", files: "x".repeat(200) }));
  const bytesOf = (m) => {
    let n = 0;
    for (const [k, v] of m) n += (k.length + v.length) * 2;
    return n;
  };
  const before = bytesOf(map);
  // 40 rows the store still serves, spread through the insertion order so liveness - not recency - is what saves them.
  const live = new Set(Array.from({ length: 40 }, (_, i) => `proj::fixtures/tree-${i * 10}`));

  const out = boundRowMap(map, { live, cap: 60 });
  assert.equal(out.kept, 60);
  assert.equal(out.evicted, 440);
  assert.equal(out.over, 0);
  for (const key of live) assert.ok(map.has(key), `a live row's print was evicted: ${key}`);
  // The 20 dead prints the bound keeps are the newest ones: order is recency, so the oldest dead prints paid.
  assert.equal(map.has("proj::fixtures/tree-499"), true, "the newest dead print is kept inside the slack");
  assert.equal(map.has("proj::fixtures/tree-1"), false, "the oldest dead print is gone");
  assert.ok(bytesOf(map) < before / 4, `the ledger shrank: ${before} -> ${bytesOf(map)} bytes`);
});

test("a cap smaller than the live set yields to the live rows and reports how far over it is", () => {
  const map = new Map([["a::1", "p1"], ["b::2", "p2"], ["c::3", "p3"]]);
  const out = boundRowMap(map, { live: new Set(["a::1", "b::2", "c::3"]), cap: 1 });
  assert.equal(out.evicted, 0, "nothing a live row is drawn from is evicted");
  assert.equal(out.kept, 3);
  assert.equal(out.over, 2, "and the readout says the bound is exceeded rather than pretending it holds");
});

test("a refresh in flight keeps its slot, and a map already inside its bound is untouched", () => {
  const pending = { pending: true };
  const map = new Map([
    ["a::1", pending],
    ["b::2", { pending: false }],
    ["c::3", { pending: false }],
  ]);
  const out = boundRowMap(map, { cap: 1, live: new Set(), keep: (entry) => Boolean(entry?.pending) });
  assert.equal(map.has("a::1"), true, "the entry a refresh will write back was not spent");
  assert.equal(out.kept, 1, "the bound is met by dropping both dead entries, and the pending one is the survivor");

  const small = new Map([["k", "v"]]);
  const untouched = boundRowMap(small, { cap: 10 });
  assert.equal(untouched.evicted, 0);
  assert.equal(small.has("k"), true);
});

test("the activity memo cache is bounded, and the stats report the bound, the live keys and the evictions", async () => {
  clearActivityCaches();
  const stats = activityStats();
  assert.equal(typeof stats.memoKeys, "number");
  assert.equal(typeof stats.memoBytes, "number");
  assert.equal(typeof stats.memoCap, "number");
  assert.equal(typeof stats.memoLiveWorktrees, "number");
  assert.equal(typeof stats.memoLiveKeys, "number");
  assert.equal(typeof stats.memoDeadKeys, "number");
  assert.equal(typeof stats.memoEvictions, "number");
  assert.equal(typeof stats.memoOverCap, "number");
  assert.equal(stats.memoLiveKeys + stats.memoDeadKeys, stats.memoKeys);
});

test("activityStats reports the documented touched-map caps", () => {
  const stats = activityStats();
  assert.equal(typeof stats.memoKeys, "number");
  assert.equal(stats.touched.sessionCap, TOUCHED_MAX_SESSIONS);
  assert.equal(typeof stats.touched.callCap, "number");
  assert.equal(typeof stats.sessions, "number");
  assert.equal(typeof stats.openSessions, "number");
});

// ---- the panel's OWN thread: the CPU the loop-lag classifier measures (queue row 1591) ----

test("activityStats names the panel's own thread and the scope its CPU reading has", () => {
  assert.deepEqual(activityStats().panelThread, { id: 0, main: true, cpuScope: "thread" });
});

test("panelThreadCpuUsage is this thread's own time, and it moves when this thread works", () => {
  const total = (u) => (Number(u?.user) || 0) + (Number(u?.system) || 0);
  const before = total(panelThreadCpuUsage());
  const end = Date.now() + 120;
  let n = 0;
  while (Date.now() < end) n += Math.sqrt(n + 1); // synchronous work on THIS thread
  const spentMs = (total(panelThreadCpuUsage()) - before) / 1000;
  assert.ok(n > 0);
  assert.ok(spentMs >= 50, `a 120ms busy loop is this thread's own CPU (read ${Math.round(spentMs)} ms)`);
});
