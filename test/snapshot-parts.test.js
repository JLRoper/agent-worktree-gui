// THE SPLICED BYTES ARE THE BUILT BYTES (queue row 1641, item 3).
//
// A write that names the part of the frame it moved skips the build: server.js `spliceSnapshotText` takes the pane's own
// JSON and splices it into the text the drop took away, and the read after the save is answered without a board build.
// That is only correct if `SNAPSHOT_PARTS[key].json()` is the SAME call the build makes for that key - a pane whose bytes
// drift between the two paths would answer a reader with a frame no build would ever have produced, and nothing else in
// the suite would notice, because the build path and the splice path never meet.
//
// So this file reads both blocks out of server.js, runs the pane steps over a stub board, and compares, key by key: the
// bytes the table would splice against `JSON.stringify` of the pane the build filled. It also pins which frames carry
// each key - the compact board frame has no jobs, approvals, assistant or remoteWrites at all, and a key it cannot
// carry is a refusal in spliceFrameText, never a guess.
//
// The blocks are sliced rather than imported because the composition root is not importable without booting a panel;
// test/snapshot-push.test.js reads server.js the same way.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(new URL("../server.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");

function slice(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `server.js no longer carries ${startMarker}`);
  const end = source.indexOf(endMarker, start);
  assert.ok(end > start, `${startMarker} has no closing marker in server.js`);
  return source.slice(start, end + endMarker.length);
}

const PARTS = slice("const SNAPSHOT_PARTS = {", "\n};");
const PANES = slice("const SNAPSHOT_PANE_STEPS = [", "\n];");
const CORE = slice("function snapshotCoreBase() {", "\n}");

// One board's worth of panes. Every binding is a stub that answers the same value on every call, so the comparison is
// about WHICH call the two paths make and with what arguments, not about what the real stores hold.
const made = {
  settings: { threads: 8, scanMode: "all", stories: [] },
  jobs: [{ id: "job_1", status: "running", lines: [] }],
  approvals: [{ id: "ap_1", kind: "command" }],
  remoteWrites: [{ id: "rw_1", kind: "push" }],
  assistant: { thread: "t1", alerts: [], scratchpad: "" },
  treeList: { count: 3, at: "2026-12-30T00:00:00.000Z", trees: [] },
  paths: { migrated: 0, roots: [] },
  turnLatencyPool: { ms: 12, p95: 40, live: 1 },
  hosts: { projects: { a: { url: "http://127.0.0.1:1" } } },
  skipped: [{ root: "/roots/none", reason: "not a directory" }],
  scanRoots: ["/roots/dev"],
  spawn: { transport: { kind: "api_server", reachable: true }, defaultCwd: "/checkout/x", maxRuntimeSeconds: 7200 },
};
const boardJobs = (list) => list.map((job) => ({ id: job.id, status: job.status }));
const bindings = {
  settingsOut: () => made.settings,
  boardJobs,
  jobs: { list: () => made.jobs, transportInfo: () => made.spawn.transport, maxRuntimeSeconds: made.spawn.maxRuntimeSeconds },
  approvalFeed: () => made.approvals,
  approvals: { count: 1 },
  remoteWrites: { state: () => made.remoteWrites },
  assistant: { state: () => made.assistant },
  treeListInfo: () => made.treeList,
  pathsInfo: () => made.paths,
  turnLatencyPoolNow: () => made.turnLatencyPool,
  hosts: { state: () => ({ projects: made.hosts.projects }), view: () => ({ url: "http://127.0.0.1:1" }) },
  registry: { projects: [{ name: "a", path: "/repos/a" }], skipped: made.skipped },
  config: { scanRoots: made.scanRoots, defaultCwd: made.spawn.defaultCwd },
  store: { snapshot: ({ settings }) => ({ generatedAt: "2026-12-30T00:00:00.000Z", settings, projects: [], stats: {} }) },
};

const api = new Function(
  ...Object.keys(bindings),
  `${PARTS}\n${PANES}\n${CORE}\nreturn { SNAPSHOT_PARTS, SNAPSHOT_PANE_STEPS, snapshotCoreBase };\n`,
)(...Object.values(bindings));

function buildBoard() {
  const snap = api.snapshotCoreBase();
  for (const [, step] of api.SNAPSHOT_PANE_STEPS) step(snap);
  return snap;
}

test("every part a write may splice carries the bytes the build writes", () => {
  const snap = buildBoard();
  const keys = Object.keys(api.SNAPSHOT_PARTS);
  assert.ok(keys.length >= 6, `the table widened to every pane a write can name, and now carries ${keys.join(", ")}`);
  for (const key of keys) {
    assert.ok(key in snap, `${key} is a key the board actually carries - a part for a key no frame has is a refusal`);
    assert.equal(
      api.SNAPSHOT_PARTS[key].json(),
      JSON.stringify(snap[key]),
      `${key}: the spliced bytes are the bytes a build writes, call for call`,
    );
  }
});

test("the frames each part rides are the frames that carry it", () => {
  const frames = Object.fromEntries(Object.entries(api.SNAPSHOT_PARTS).map(([key, part]) => [key, part.frames]));
  // THE COMPACT BOARD FRAME is the fast first paint: settings and the tree list, and nothing else. A pane it does not
  // carry must refuse a splice (spliceFrameText) rather than answer a reader with a key the page cannot draw.
  assert.deepEqual(frames.settings, ["snapshot", "board"]);
  assert.deepEqual(frames.treeList, ["snapshot", "board"]);
  for (const key of ["jobs", "approvals", "remoteWrites", "assistant"]) {
    assert.deepEqual(frames[key], ["snapshot"], `${key} rides the full snapshot only`);
  }
});

test("a pane the board has no key for is not in the table", () => {
  // The table is the set of parts a write may name; a key that is not a top-level key of the board would splice into a
  // frame that cannot carry it. `paths` and `spawn` are panes too, and they are deliberately absent: no write moves them
  // on its own, so a splice there would be a guess at bytes nobody asked for.
  const snap = buildBoard();
  for (const key of Object.keys(api.SNAPSHOT_PARTS)) {
    assert.ok(Object.hasOwn(snap, key), `${key} is a top-level key of the board`);
  }
  assert.ok(!Object.hasOwn(api.SNAPSHOT_PARTS, "paths"));
  assert.ok(!Object.hasOwn(api.SNAPSHOT_PARTS, "spawn"));
});
