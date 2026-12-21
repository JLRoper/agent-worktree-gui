#!/usr/bin/env node
// MEASURE: what a /api/state read costs after a save, and what the save itself pays, on two checkouts (queue rows 1358
// and 1365).
//
//   node tools/measure-state-read-after-save.mjs                     # both arms, 6 rounds + 4 ticks each, on a ~380 ms board
//   node tools/measure-state-read-after-save.mjs --rounds 10 --json out.json
//   node tools/measure-state-read-after-save.mjs --arm after         # one arm, for a quick look
//
// WHY. Row 1345 served the last built frame to a read that landed while a chunked rebuild was in flight, and left one
// case open: after a write DROPS the board text, no rebuild is running yet (the refresh floor is 3 s), so `/api/state`
// had nothing to answer with and built and stringified the whole board on the request's own turn - 1032 ms measured on
// the live panel. Row 1358 decided the write path commits a text instead, so the read that follows a save answers the
// text the save built. That moved the cost rather than removing it: the SAVE rose 5.9 to 525.1 ms, 452 ms of it the
// build. Row 1365 splices the part the write moved into the text the drop took away, so the save pays the delta.
// This harness is the instrument and the before/after pair: the SAME script, the SAME fixture, the SAME requests (a
// save, then the read the page makes the moment it answers, then the page's own sequenced tick), run against two
// checkouts.
//
// THE ARMS. `--base` (default origin/main) is exported to the work directory with `git archive` (never a worktree), and
// `--after` (default this checkout) is the tree the script lives in. Each arm is ASSERTED against the source it boots:
// both must carry the write path's commit (`function commitSnapshotText`), and only the arm that should carry the
// splice (`function spliceSnapshotText`) may carry it - so a mis-pointed arm is a loud failure instead of a plausible
// table. The board's own build time is printed too, so a fixture that got too small to measure says so.
//
// WHAT IS MEASURED, per round and per arm:
//
//   save   POST /api/settings/looks, timed around the whole request. Its own turn is what a commit is paid in.
//   read   GET /api/state immediately after, with `Accept-Encoding: identity` so gzip (a constant on both arms) does
//          not bury the number under test. Timed around the request; the body is parsed and the saved value is checked,
//          so an arm that answers fast and wrong is a failure, not a win.
//   builds the cache's own counters on both sides of each request: a text built (`saveBuilds`) or spliced
//          (`savePatches`) on the SAVE's turn, and built on the READ's turn (`readBuilds`). This is the claim in counts,
//          not milliseconds.
//   tick   /api/state?seq=<n> straight after a save, in its own rounds: the read public/core/transport.js makes on the
//          page's own clock. Its delta path builds the snapshot OBJECT when the generation moved, so it is the other
//          side of this trade and it is priced rather than hidden.
//
// The fixture is real: git repositories with real linked worktrees, discovered and scanned by the panel's own boot pass,
// plus a seeded job store (the board carries every card). One warmup round per arm is measured and discarded: the first
// committed text is also the first write of the state directory's snapshot file, and that disk write belongs to neither
// side of this comparison.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { post, startPanel, waitForState } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const flag = (name) => argv.includes(name);

const BASE_REF = opt("--base", "origin/main");
const AFTER_ROOT = path.resolve(opt("--after", ROOT));
const WORKDIR = path.resolve(opt("--workdir", path.join(os.tmpdir(), "wag-state-read-after-save")));
const PROJECTS = Number(opt("--projects", 4));
const TREES = Number(opt("--trees", 3));
const CARDS = Number(opt("--cards", 600));
const LINES = Number(opt("--lines", 60));
const ROUNDS = Number(opt("--rounds", 6));
const TICKS = Number(opt("--ticks", 4));
const ONLY = opt("--arm", "");
const JSON_OUT = opt("--json", "");
// WHICH ARM IS WHICH. Row 1358's arms were "the read builds" against "the write commits a text (by building the board)".
// Row 1365's are "the write commits a full build" (origin/main today) against "the write splices the part it moved", so
// the marker that separates them is the splice, not the commit.
const COMMIT_MARKER = "function commitSnapshotText";
const SPLICE_MARKER = "function spliceSnapshotText";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);
const git = (cwd, args) =>
  execFileSync("git", ["-c", "user.name=perf", "-c", "user.email=perf@localhost", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

function summary(values) {
  const s = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return { n: 0, p50: null, min: null, max: null };
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: r1(q(0.5)), min: r1(s[0]), max: r1(s[s.length - 1]) };
}

// ---- the base checkout, exported (never a worktree) ------------------------------------------------------------
function exportBase(ref) {
  const sha = git(ROOT, ["rev-parse", "--short", ref]).trim();
  const dir = path.join(WORKDIR, `base-${sha}`);
  if (existsSync(path.join(dir, "server.js"))) return { dir, sha, reused: true };
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // BOTH TAR PATHS STAY RELATIVE, with the work directory as the child's cwd: GNU tar reads a Windows drive path as a
  // remote host name (`tar: Cannot connect to C: resolve failed`), and this shell does not translate it on the way
  // through. The archive itself is written from git's stdout rather than with `-o`, so no path is resolved by a process
  // that changed its own working directory first.
  const tar = `base-${sha}.tar`;
  const body = execFileSync("git", ["-C", rootArg(ROOT), "archive", "--format=tar", ref], {
    maxBuffer: 512 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
  writeFileSync(path.join(WORKDIR, tar), body);
  execFileSync("tar", ["-xf", tar, "-C", `base-${sha}`], { cwd: WORKDIR, stdio: ["ignore", "pipe", "pipe"] });
  return { dir, sha, reused: false };
}

// A native path with forward slashes, for a child that resolves it itself.
const rootArg = (p) => String(p).replace(/\\/g, "/");

// ---- the fixture: real repositories, real linked worktrees, a seeded job store -----------------------------------
function buildFixture() {
  const root = path.join(WORKDIR, "fixture");
  const repos = path.join(root, "repos");
  const marker = path.join(root, "fixture.json");
  const want = { projects: PROJECTS, trees: TREES };
  if (existsSync(marker)) {
    try {
      const held = JSON.parse(readFileSync(marker, "utf8"));
      if (held.projects === want.projects && held.trees === want.trees && existsSync(repos)) {
        return { repos, built: false, buildMs: 0 };
      }
    } catch {
      /* a marker that cannot be read is a fixture that is rebuilt */
    }
  }
  const startedAt = Date.now();
  rmSync(repos, { recursive: true, force: true });
  mkdirSync(repos, { recursive: true });
  for (let p = 0; p < PROJECTS; p += 1) {
    const dir = path.join(repos, `fixture-project-${p}`);
    mkdirSync(dir, { recursive: true });
    git(dir, ["init", "-q", "-b", "main"]);
    writeFileSync(path.join(dir, "README.md"), `# fixture project ${p}\n`);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "first"]);
    for (let t = 0; t < TREES; t += 1) {
      git(dir, ["worktree", "add", "-q", "-b", `lane-${t}`, path.join(dir, ".worktrees", `lane-${t}`)]);
    }
  }
  mkdirSync(root, { recursive: true });
  writeFileSync(marker, JSON.stringify({ ...want, at: new Date().toISOString() }));
  return { repos, built: true, buildMs: Date.now() - startedAt };
}

// The board's own weight is the job pane as much as the rows: the snapshot carries every card, and the live panel's
// own store holds 80. Seeded here so a fixture this size still builds a board whose build is worth measuring.
function seedJobs(sandbox) {
  const lines = Array.from({ length: LINES }, (_, i) => ({
    lid: i + 1,
    kind: i % 3 === 0 ? "tool" : "text",
    text: `line ${i} of a transcript nobody changed, at the width a console card really draws`,
  }));
  const jobs = Array.from({ length: CARDS }, (_, i) => ({
    id: `job${String(i).padStart(4, "0")}`,
    thread: `fixture-thread-${i}`,
    turn: 1,
    reply: false,
    prompt: `a prompt for fixture job ${i}, long enough to be a card the board has to carry`,
    status: "done",
    startedAt: "2026-12-20T10:00:00.000Z",
    endedAt: "2026-12-20T10:30:00.000Z",
    lines,
  }));
  mkdirSync(path.join(sandbox, "logs"), { recursive: true });
  writeFileSync(path.join(sandbox, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date().toISOString(), jobs, flushed: true }));
}

// ---- one arm ---------------------------------------------------------------------------------------------------
const statsOf = async (base) => await (await fetch(`${base}/api/stats`)).json();

// The board's refresh is on a 3 s floor and its timer is armed by a stale read. Waiting until both caches' last builds
// are older than that floor means nothing is armed to fire inside a round, so the counts in a round belong to the two
// requests in it. The margin is a second above the floor rather than a tenth: a save is a few milliseconds now, and a
// refresh that fires inside the request would be measured as the save's own latency (queue row 1365).
async function quiesce(base) {
  for (let i = 0; i < 400; i += 1) {
    const s = await statsOf(base);
    const built = [s.snapshot, s.board].map((c) => (c.lastBuiltAt ? Date.parse(c.lastBuiltAt) : 0));
    const building = s.snapshot.textBuilding || s.board.textBuilding;
    if (!building && built.every((at) => Date.now() - at > 4500)) return s;
    await sleep(150);
  }
  throw new Error("the board never went quiet: a refresh kept building");
}

// THE SEQUENCE THE PAGE HOLDS, for the delta tick. `/api/state?shape=full` is stamped with one only while the cache
// holds the CURRENT generation's text (server.js stateFrameText), and a moving board is invalidated between builds, so
// the read is retried until a stamp lands. Null means this fixture never stood still long enough to be issued one, and
// the tick rounds then measure the shape the page would really ask for (`?seq=` with nothing to name is a full read).
async function waitForSeq(base) {
  for (let i = 0; i < 60; i += 1) {
    const full = await (await fetch(`${base}/api/state?shape=full`, { headers: { "accept-encoding": "identity" } })).json();
    const seq = Number(full.seq);
    if (Number.isFinite(seq)) return seq;
    await sleep(150);
  }
  return null;
}

async function measureArm({ name, root, expectSplice, fixture }) {
  const source = readFileSync(path.join(root, "server.js"), "utf8");
  const carries = source.includes(COMMIT_MARKER);
  const splices = source.includes(SPLICE_MARKER);
  if (!carries || splices !== expectSplice) {
    throw new Error(
      `arm ${name}: ${path.join(root, "server.js")} ${carries ? "carries" : "does NOT carry"} the write path's commit ` +
        `and ${splices ? "carries" : "does NOT carry"} the splice, which is not what this arm measures - point ` +
        `${expectSplice ? "--after" : "--base"} at the right checkout`,
    );
  }
  const sandbox = mkdtempSync(path.join(WORKDIR, `sandbox-${name}-`));
  seedJobs(sandbox);
  const panel = await startPanel({ dir: sandbox, root, config: { scanRoots: [fixture.repos] }, freeze: false });
  try {
    await waitForState(panel.base, (s) => s.jobs !== undefined && (s.projects || []).length >= PROJECTS, "the full frame", {
      timeout: 240_000,
    });
    await quiesce(panel.base);
    const head = await statsOf(panel.base);
    // WHAT THE READ COSTS WHEN THERE IS NOTHING TO BUILD: five reads of the same frame with no write between them. The
    // rounds below are reported against it, because that residue - the assembly of a 3.9 MB string onto a socket - is
    // the transport and belongs to neither side of this comparison.
    const hits = [];
    for (let i = 0; i < 5; i += 1) {
      const started = process.hrtime.bigint();
      await (await fetch(`${panel.base}/api/state`, { headers: { "accept-encoding": "identity" } })).text();
      hits.push(Number(process.hrtime.bigint() - started) / 1e6);
    }

    const rounds = [];
    // One warmup round, measured and discarded: its commit is also the first write of the state directory's snapshot
    // file, and that disk write belongs to neither side of this comparison.
    for (let i = 0; i <= ROUNDS; i += 1) {
      const record = i > 0;
      await quiesce(panel.base);
      const before = await statsOf(panel.base);
      const termSize = 13 + (i % 3);
      const saveStarted = process.hrtime.bigint();
      const saved = await post(panel.base, "/api/settings/looks", { body: { termSize } });
      const saveMs = Number(process.hrtime.bigint() - saveStarted) / 1e6;
      if (saved.status !== 200) throw new Error(`arm ${name}: the save answered ${saved.status}: ${saved.text}`);
      const afterSave = await statsOf(panel.base);
      const readStarted = process.hrtime.bigint();
      const res = await fetch(`${panel.base}/api/state`, { headers: { "accept-encoding": "identity" } });
      const text = await res.text();
      const readMs = Number(process.hrtime.bigint() - readStarted) / 1e6;
      const afterRead = await statsOf(panel.base);
      const state = JSON.parse(text);
      if (state.settings?.looks?.termSize !== termSize) {
        throw new Error(`arm ${name}: the read after the save did not carry the saved value (${state.settings?.looks?.termSize})`);
      }
      if (record) {
        rounds.push({
          saveMs: r1(saveMs),
          readMs: r1(readMs),
          saveBuilds: afterSave.snapshot.textMisses - before.snapshot.textMisses,
          savePatches: afterSave.snapshot.textPatches - before.snapshot.textPatches,
          readBuilds: afterRead.snapshot.textMisses - afterSave.snapshot.textMisses,
          bytes: Buffer.byteLength(text, "utf8"),
          boardMs: before.snapshot.lastBuildMs,
        });
      }
    }
    // THE PAGE'S OWN TICK, PRICED SEPARATELY (queue row 1365). public/core/transport.js asks `/api/state?seq=<n>`, the
    // delta read, and that path builds the snapshot OBJECT when the generation moved (server.js stateFrameText ->
    // snapshot()). The rounds above read the plain frame, which is the promise row 1358 pinned. This prices what the
    // page's own poll pays in the same breath as a save, on both arms: it is the other side of the trade, and a number
    // the report quotes rather than hides.
    const ticks = [];
    for (let i = 0; i < TICKS; i += 1) {
      await quiesce(panel.base);
      const seq = await waitForSeq(panel.base);
      const termSize = 13 + (i % 3);
      const saved = await post(panel.base, "/api/settings/looks", { body: { termSize } });
      if (saved.status !== 200) throw new Error(`arm ${name}: the tick round's save answered ${saved.status}: ${saved.text}`);
      const started = process.hrtime.bigint();
      const res = await fetch(`${panel.base}/api/state?seq=${seq === null ? "" : seq}`, { headers: { "accept-encoding": "identity" } });
      const body = await res.text();
      ticks.push({
        tickMs: r1(Number(process.hrtime.bigint() - started) / 1e6),
        bytes: Buffer.byteLength(body, "utf8"),
        answer: body.includes('"snapshotDelta"') ? "delta" : "full",
        seq,
      });
    }
    return {
      name,
      root,
      commit: expectSplice,
      boardBuildMs: head.snapshot.lastBuildMs,
      boardTextBytes: rounds[0]?.bytes ?? null,
      invalidations: head.snapshot.invalidations,
      hit: summary(hits),
      save: summary(rounds.map((r) => r.saveMs)),
      read: summary(rounds.map((r) => r.readMs)),
      saveBuilds: summary(rounds.map((r) => r.saveBuilds)),
      savePatches: summary(rounds.map((r) => r.savePatches)),
      readBuilds: summary(rounds.map((r) => r.readBuilds)),
      tick: summary(ticks.map((t) => t.tickMs)),
      tickDeltas: ticks.filter((t) => t.answer === "delta").length,
      rounds,
      ticks,
    };
  } finally {
    await panel.stop();
    rmSync(sandbox, { recursive: true, force: true });
  }
}

// ---- run -------------------------------------------------------------------------------------------------------
mkdirSync(WORKDIR, { recursive: true });
const fixture = buildFixture();
console.log(
  `fixture: ${PROJECTS} projects x ${TREES} worktrees + ${CARDS} job cards (${fixture.built ? `built in ${Math.round(fixture.buildMs / 1000)} s` : "reused"})`,
);

const arms = [];
if (ONLY !== "after") {
  const base = exportBase(BASE_REF);
  console.log(`arm before: ${BASE_REF} @ ${base.sha} exported to ${base.dir}${base.reused ? " (reused)" : ""}`);
  arms.push(await measureArm({ name: "before", root: base.dir, expectSplice: false, fixture }));
}
if (ONLY !== "before") {
  console.log(`arm after : this tree, ${AFTER_ROOT}`);
  arms.push(await measureArm({ name: "after", root: AFTER_ROOT, expectSplice: true, fixture }));
}

const line = (label, s) => `${label.padEnd(12)} p50 ${String(s.p50).padStart(8)} ms   min ${String(s.min).padStart(8)}   max ${String(s.max).padStart(8)}`;
for (const arm of arms) {
  console.log(`\n${arm.name} (${arm.commit ? "the write splices the part it moved" : "the write commits a whole build"})`);
  console.log(`  board: ${(arm.boardTextBytes / 1048576).toFixed(2)} MB of text, its own build ${arm.boardBuildMs} ms (snapshot.lastBuildMs), ${arm.invalidations} invalidations seen`);
  console.log(`  ${line("save", arm.save)}`);
  console.log(`  ${line("read", arm.read)}`);
  console.log(`  ${line("cache hit", arm.hit)}   <- the same frame, nothing built, nothing saved`);
  console.log(`  ${line("seq tick", arm.tick)}   <- /api/state?seq=<n>, the read the page makes on its own clock (${arm.tickDeltas}/${arm.ticks.length} answered as a delta)`);
  console.log(
    `  per round: the save built ${arm.saveBuilds.p50} text(s) and spliced ${arm.savePatches.p50};` +
      ` the read built ${arm.readBuilds.p50}`,
  );
  const share = Number.isFinite(arm.read.p50) && Number.isFinite(arm.hit.p50) ? r1(arm.read.p50 - arm.hit.p50) : null;
  console.log(`  the read's own build, over the cost of serving that frame: ${share} ms`);
}
if (arms.length === 2) {
  const [before, after] = arms;
  console.log(
    `\nread after a save: ${before.read.p50} ms -> ${after.read.p50} ms; ` +
      `save: ${before.save.p50} ms -> ${after.save.p50} ms; ` +
      `the page's seq tick after the same save: ${before.tick.p50} ms -> ${after.tick.p50} ms`,
  );
}
if (JSON_OUT) {
  writeFileSync(JSON_OUT, JSON.stringify({ at: new Date().toISOString(), baseRef: BASE_REF, fixture: { PROJECTS, TREES, CARDS, LINES }, rounds: ROUNDS, arms }, null, 2));
  console.log(`\nwrote ${JSON_OUT}`);
}
