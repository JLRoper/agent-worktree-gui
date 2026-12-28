// THE SWEEP THAT KEEPS A KILLED TEST RUN FROM LEAVING A BOARD BEHIND: tools/reap-test-panels.mjs.
//
// What this file pins:
//   * a sandbox file with no pid, no port or no readable start is not a candidate (a hand-edited file kills nothing);
//   * ownership is re-proven against the live process — the command line, the port the panel answered on, and a
//     creation time close to the file's start — so a recycled PID is not enough;
//   * POSIX proves it by the process cwd instead of a port;
//   * a young sandbox and an unproven one are left alone; a dead one's own temp directory is removed (no process to
//     kill, and nothing can be writing to it).
//   * a PLAIN temp tree (no sandbox file) is owned by one exact name shape, selected by the age of its newest entry,
//     and removed by the same sweep; a neighbour of another family is never a candidate.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  DEFAULT_MAX_AGE_MS,
  collectPlainTrees,
  newestEntryMs,
  ownedByProof,
  ownersByProof,
  plainTreePrefix,
  readSandbox,
  scanPlainTrees,
  selectDead,
  selectDue,
  selectPlainTrees,
  untouched,
} from "../tools/reap-test-panels.mjs";

const NOW = Date.parse("2026-11-29T06:00:00.000Z");
const OLD = new Date(NOW - DEFAULT_MAX_AGE_MS - 60_000).toISOString();
const sandbox = (over = {}) => ({
  pid: 4242,
  port: 50123,
  dir: path.join(os.tmpdir(), "wtgui-test-abc123"),
  startedAt: OLD,
  startedAtMs: Date.parse(OLD),
  ...over,
});

test("a sandbox file needs a pid, a port and a readable start", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-reap-"));
  try {
    writeFileSync(path.join(dir, "sandbox.json"), JSON.stringify({ pid: 12, port: 5000, startedAt: OLD, dir }));
    const read = readSandbox(dir);
    assert.equal(read.pid, 12);
    assert.equal(read.port, 5000);
    assert.equal(read.startedAtMs, Date.parse(OLD));

    for (const bad of [{ port: 5000, startedAt: OLD }, { pid: "x", port: 5000, startedAt: OLD }, { pid: 12, startedAt: OLD }, { pid: 12, port: 5000, startedAt: "not a date" }]) {
      writeFileSync(path.join(dir, "sandbox.json"), JSON.stringify(bad));
      assert.equal(readSandbox(dir), null, JSON.stringify(bad));
    }
    writeFileSync(path.join(dir, "sandbox.json"), "{not json");
    assert.equal(readSandbox(dir), null);
    rmSync(path.join(dir, "sandbox.json"));
    assert.equal(readSandbox(dir), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Windows proof: the live process names server.js, the sandbox port, and a matching creation time", () => {
  const s = sandbox();
  assert.equal(ownedByProof(s, { commandLine: `"C:\\node.exe" server.js`, ports: [50123], creationDate: s.startedAt }), true);
  assert.equal(ownedByProof(s, { commandLine: `"C:\\node.exe" server.js`, ports: [50999], creationDate: s.startedAt }), false, "the port is the panel's, not another server's");
  assert.equal(ownedByProof(s, { commandLine: `"C:\\node.exe" some-other.js`, ports: [50123], creationDate: s.startedAt }), false, "a node process that is not a panel");
  assert.equal(ownedByProof(s, { commandLine: `"C:\\node.exe" server.js`, ports: [50123], creationDate: new Date(s.startedAtMs - 10 * 60_000).toISOString() }), false, "a recycled PID starts at a different time");
  assert.equal(ownedByProof(s, { commandLine: `"C:\\node.exe" server.js`, ports: [50123] }), false, "no creation time is no proof");
  assert.equal(ownedByProof(s, null), false);
});

test("POSIX proof: the live process cwd is the sandbox", () => {
  const s = sandbox();
  assert.equal(ownedByProof(s, { commandLine: "node server.js", cwd: s.dir }), true);
  assert.equal(ownedByProof(s, { commandLine: "node server.js", cwd: path.join(os.tmpdir(), "elsewhere") }), false);
  assert.equal(ownedByProof(s, { commandLine: "node other.js", cwd: s.dir }), false);
});

test("the selection leaves young, dead and unproven sandboxes alone", () => {
  const old = sandbox({ pid: 1 });
  const young = sandbox({ pid: 2, startedAt: new Date(NOW).toISOString(), startedAtMs: NOW });
  const dead = sandbox({ pid: 3 });
  const unproven = sandbox({ pid: 4 });
  const alive = new Set([1, 2, 4]);
  const due = selectDue([old, young, dead, unproven], {
    now: NOW,
    alive: (pid) => alive.has(pid),
    owns: (s) => s.pid !== 4,
  });
  assert.deepEqual(due.map((s) => s.pid), [1]);
});

test("a dead sandbox is due for its directory to be removed; a live or young one is not", () => {
  const oldDead = sandbox({ pid: 9 });
  const oldAlive = sandbox({ pid: 10 });
  const youngDead = sandbox({ pid: 11, startedAt: new Date(NOW).toISOString(), startedAtMs: NOW });
  const dead = selectDead([oldDead, oldAlive, youngDead], { now: NOW, alive: (pid) => pid === 10 });
  assert.deepEqual(dead.map((s) => s.pid), [9]);
});

// THE 2026-12-17 LEAK: a test bounced a sandbox panel, the recorded child died and a detached supervisor took over.
// The supervisor's argv names the sandbox's own logs, and its child is a fresh `server.js` on the sandbox port whose
// pid is nowhere in sandbox.json. These cases pin the proof that finds those processes without touching another one.
test("a sandbox whose recorded pid died still owns the supervisor that restarted it and its replacement child", () => {
  const s = sandbox({ pid: 4242, port: 55936 });
  // Forward-slash shapes built from the temp dir, never a drive-letter literal: absolute-paths refuses a path that
  // exists on only one machine, and the rule being pinned is about the shape of the command line.
  const logs = `${s.dir.replace(/\\/g, "/")}/logs`;
  const supervisorCmd = `"node.exe" "srv/repo/lib/panel-log-supervisor.cjs" "srv/repo/server.js" "${logs}/server.pid" "${logs}/server.out.log" "${logs}/server.err.log" 55936`;
  const rows = [
    { pid: 5001, ppid: 5416, commandLine: supervisorCmd, creationDate: "2026-11-29T05:58:00.000Z", ports: [] },
    { pid: 5002, ppid: 5001, commandLine: "node.exe server.js", creationDate: "2026-11-29T05:59:00.000Z", ports: [55936] },
    { pid: 5003, ppid: 1, commandLine: '"node.exe" "srv/other/lib/panel-log-supervisor.cjs" "srv/other/server.js" "srv/tmp/wtgui-test-other/logs/server.pid" "x" "y" 56000', creationDate: "2026-11-29T05:58:00.000Z", ports: [] },
    { pid: 5004, ppid: 5003, commandLine: "node.exe server.js", creationDate: "2026-11-29T05:59:00.000Z", ports: [56000] },
    { pid: 5005, ppid: 1, commandLine: '"node.exe" "srv/repo/server.js" --other', creationDate: "2026-11-29T05:59:00.000Z", ports: [55936] },
  ];
  assert.deepEqual(ownersByProof(s, rows), [5001, 5002], "the supervisor and its replacement only, supervisor first");
  assert.deepEqual(ownersByProof(s, []), [], "no rows, nothing proven");
  assert.deepEqual(ownersByProof(s, null), [], "no probe, nothing proven");
});

test("a standalone server.js on the sandbox port is only proven while its start time still matches the sandbox", () => {
  const s = sandbox({ pid: 4242, port: 50123 });
  const onPort = (created) => [{ pid: 6001, ppid: 1, commandLine: "node server.js", creationDate: created, ports: [50123] }];
  assert.deepEqual(ownersByProof(s, onPort(s.startedAt)), [6001], "same start time: the sandbox's own panel");
  assert.deepEqual(ownersByProof(s, onPort("2026-11-29T05:40:00.000Z")), [], "a much older listener on a recycled port is not the sandbox's");
});

// ---- THE PLAIN FAMILY: a temp tree with no sandbox file ------------------------------------------------
// THE LEAK THIS PINS (2026-12-27). test/assistant-attachment-spawn.test.js makes five temp trees per run, and a write
// that lands after its teardown puts them back: the host held 6668 `wtgui-attach-spawn-*` directories. The prefix was
// not on the sandbox list, and even on it nothing would have been collected, because these trees carry no
// `sandbox.json`. The ownership rule is one exact name (the prefix plus mkdtemp's six characters) and an age read
// from the newest entry anywhere in the tree. Everything else in the temp root stays where it is.

test("a plain tree is the exact prefix plus mkdtemp's six characters, and nothing else", () => {
  assert.equal(plainTreePrefix("wtgui-attach-spawn-00NKAh"), "wtgui-attach-spawn-");
  const notAPlainTree = [
    "wtgui-attach-spawn-",
    "wtgui-attach-spawn-00NKA",
    "wtgui-attach-spawn-00NKAh1",
    "wtgui-attach-spawn-00NKA/",
    "wtgui-attach-spawn-..%2F..",
    "wtgui-",
    "wtgui-spawn-00NKAh",
    "wtgui-attach-message-00NKAh",
    "wag-attach-spawn-00NKAh",
    "attach-spawn-00NKAh",
    "",
    null,
  ];
  for (const name of notAPlainTree) assert.equal(plainTreePrefix(name), null, String(name));
});

test("an old plain tree is due; a young one and one carrying sandbox.json are left with the reason", () => {
  const rows = [
    { dir: "old", name: "old", newestMs: NOW - DEFAULT_MAX_AGE_MS - 60_000 },
    { dir: "young", name: "young", newestMs: NOW - 60_000 },
    { dir: "sandboxed", name: "sandboxed", newestMs: NOW - DEFAULT_MAX_AGE_MS - 60_000, hasSandbox: true },
    { dir: "unreadable", name: "unreadable", newestMs: 0 },
  ];
  const { due, left } = selectPlainTrees(rows, { now: NOW });
  assert.deepEqual(due.map((r) => r.dir), ["old"]);
  assert.deepEqual(
    left.map((e) => [e.row.dir, e.reason]),
    [
      ["young", "written within 30 min"],
      ["sandboxed", "carries sandbox.json (sandbox class)"],
      ["unreadable", "no readable entry"],
    ],
  );
});

test("a scan reads the newest entry in the tree, owns the exact family only, and never a link", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-reap-"));
  try {
    const owned = path.join(root, "wtgui-attach-spawn-aa11bb");
    mkdirSync(path.join(owned, "tree"), { recursive: true });
    writeFileSync(path.join(owned, "tree", "README.md"), "seed\n");
    mkdirSync(path.join(root, "wtgui-spawn-links-cc22dd"), { recursive: true });
    mkdirSync(path.join(root, "wtgui-attach-spawn-ee33ff"), { recursive: true });
    writeFileSync(path.join(root, "wtgui-attach-spawn-ee33ff", "sandbox.json"), "{}");

    const rows = scanPlainTrees(root);
    assert.deepEqual(rows.map((r) => r.name).sort(), ["wtgui-attach-spawn-aa11bb", "wtgui-attach-spawn-ee33ff"]);
    assert.equal(rows.find((r) => r.name.endsWith("ee33ff")).hasSandbox, true);

    // A write deep inside an existing directory does not move the top directory's mtime: the age has to come from
    // the entry that was written. Backdate the tree, then touch the deep file and watch the newest entry move.
    const stamp = new Date(NOW - 90 * 60_000);
    utimesSync(path.join(owned, "tree", "README.md"), stamp, stamp);
    utimesSync(path.join(owned, "tree"), stamp, stamp);
    utimesSync(owned, stamp, stamp);
    const quiet = newestEntryMs(owned);
    assert.ok(Math.abs(quiet - stamp.getTime()) < 2_000, `newest entry ${quiet} should sit at ${stamp.getTime()}`);
    const later = new Date(NOW - 60_000);
    utimesSync(path.join(owned, "tree", "README.md"), later, later);
    assert.ok(newestEntryMs(owned) >= later.getTime() - 2_000, "the deep write is the tree's age, not the directory's");
    const rescanned = selectPlainTrees(scanPlainTrees(root), { now: NOW });
    assert.deepEqual(rescanned.due.map((r) => r.name), [], "the tree just written to is young and stays");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the collection removes an old tree and counts one a holder refuses, leaving it in place", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-reap-"));
  try {
    const free = path.join(root, "wtgui-attach-spawn-aa11bb");
    const held = path.join(root, "wtgui-attach-spawn-bb22cc");
    mkdirSync(free, { recursive: true });
    writeFileSync(path.join(free, "jobs.json"), "{}");
    mkdirSync(held, { recursive: true });
    writeFileSync(path.join(held, "jobs.json"), "{}");
    const rows = [
      { dir: free, name: "free", newestMs: NOW - DEFAULT_MAX_AGE_MS - 60_000 },
      { dir: held, name: "held", newestMs: NOW - DEFAULT_MAX_AGE_MS - 60_000 },
    ];
    const { removed, failed } = collectPlainTrees(rows, {
      now: NOW,
      remove: (dir) => {
        if (dir === held) {
          const err = new Error("EPERM: operation not permitted");
          err.code = "EPERM";
          throw err;
        }
        rmSync(dir, { recursive: true, force: true });
      },
    });
    assert.deepEqual(removed.map((r) => r.dir), [free]);
    assert.equal(failed.length, 1);
    assert.equal(failed[0].row.dir, held);
    assert.equal(existsSync(free), false);
    assert.equal(existsSync(held), true, "a refusal is left, never forced");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the dry run names neighbours it does not own and counts no owned name among them", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-reap-"));
  try {
    for (const name of ["wtgui-attach-spawn-aa11bb", "wtgui-spawn-links-cc22dd", "clarify-zz99", "wag", "wtgui-test-aa11bb"]) {
      mkdirSync(path.join(root, name), { recursive: true });
    }
    const rest = untouched(root, 3);
    assert.equal(rest.count, 2, "the wtgui-spawn- neighbour and clarify- only: wag and wtgui-test- are owned");
    assert.deepEqual(rest.examples, ["wtgui-spawn-links-cc22dd", "clarify-zz99"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- THE FIVE FAMILIES ADOPTED ON 2026-12-27 (row 1563) ------------------------------------------------
// 51691 trees under wtgui-spawn-, wtgui-names-, wtgui-system-, wtgui-queue- and clarify-, each name written by one
// test file. The rule is still one whole name: the prefix below, then mkdtemp's six characters. The family token on
// its own is never owned, and neither is a fixed name a verify harness makes by hand - those are the survivors a
// narrower rule would have to name one by one, so they stay where they are.
const ADOPTED = [
  "wtgui-names-",
  "wtgui-system-briefing-",
  "wtgui-system-wire-",
  "wtgui-queue-research-sweep-",
  "wtgui-queue-park-prose-",
  "wtgui-queue-wave-route-",
  "wtgui-queue-directive-",
  "wtgui-queue-edit-run-",
  "wtgui-queue-noaction-",
  "wtgui-queue-archive-",
  "wtgui-queue-requeue-",
  "wtgui-queue-resume-",
  "wtgui-queue-cross-",
  "wtgui-queue-order-",
  "wtgui-queue-reown-",
  "wtgui-queue-round-",
  "wtgui-queue-move-",
  "wtgui-queue-seed-",
  "wtgui-spawn-prohibition-",
  "wtgui-spawn-form-suite-",
  "wtgui-spawn-in-applied-",
  "wtgui-spawn-kind-http-",
  "wtgui-spawn-row-lift-",
  "wtgui-spawn-dropped-",
  "wtgui-spawn-in-hold-",
  "wtgui-spawn-record-",
  "wtgui-spawn-remedy-",
  "wtgui-spawn-check-",
  "wtgui-spawn-prose-",
  "wtgui-spawn-reuse-",
  "wtgui-spawn-watch-",
  "wtgui-spawn-busy-",
  "wtgui-spawn-from-",
  "wtgui-spawn-kind-",
  "wtgui-spawn-lane-",
  "wtgui-spawn-line-",
  "wtgui-spawn-link-",
  "clarify-answer-recorded-",
  "clarify-history-",
  "clarify-shape-",
  "clarify-gate-",
  "clarify-no-pref-",
  "clarify-multi-question-",
];

test("each adopted family is owned by its own mkdtemp name, and the bare prefix or a longer tail is not", () => {
  for (const prefix of ADOPTED) {
    assert.equal(plainTreePrefix(`${prefix}aB3xY9`), prefix, prefix);
    assert.equal(plainTreePrefix(`${prefix}0fG7hJ`), prefix, `${prefix} (a second mkdtemp draw)`);
    for (const refused of [`${prefix}`, `${prefix}aB3xY`, `${prefix}aB3xY9Z`, `${prefix}../..`, `${prefix}-aB3xY9`, `${prefix}aB3xY9/`]) {
      assert.equal(plainTreePrefix(refused), null, refused);
    }
  }
});

test("the family token alone, a fixed verify name and an orphan sub-prefix stay unowned", () => {
  for (const name of [
    "wtgui-spawn-",
    "wtgui-names-",
    "wtgui-system-",
    "wtgui-queue-",
    "clarify-",
    "wtgui-test-",
    "wtgui-queue-cards",
    "wtgui-queue-drag",
    "wtgui-spawn-todo-bullets",
    "clarify-question-queue-aa11bb",
    "wtgui-",
  ]) {
    assert.equal(plainTreePrefix(name), null, name);
  }
});

test("a scan of a root owns the five families and leaves their fixed-name and orphan neighbours", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-reap-"));
  try {
    for (const name of [
      "wtgui-names-aa11bb",
      "wtgui-system-wire-cc22dd",
      "wtgui-queue-cards",
      "clarify-question-queue-ee33ff",
      "clarify-shape-gg44hh",
      "wtgui-test-ii55jj",
    ]) {
      mkdirSync(path.join(root, name), { recursive: true });
    }
    const names = scanPlainTrees(root).map((r) => r.name).sort();
    assert.deepEqual(names, ["clarify-shape-gg44hh", "wtgui-names-aa11bb", "wtgui-system-wire-cc22dd"]);
    const rest = untouched(root, 5);
    assert.equal(rest.count, 2, "the fixed name and the orphan sub-prefix: wtgui-test- belongs to the sandbox class");
    assert.deepEqual(rest.examples, ["wtgui-queue-cards", "clarify-question-queue-ee33ff"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
