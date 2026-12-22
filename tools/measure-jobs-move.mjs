#!/usr/bin/env node
// MEASURE: what a job status move costs on the write path, and what the read after it answers (queue row 1367).
//
//   node tools/measure-jobs-move.mjs                     # both arms, 8 job moves and 6 board builds
//   node tools/measure-jobs-move.mjs --moves 12 --json out.json
//   node tools/measure-jobs-move.mjs --arm jobs          # one arm, for a quick look
//
// WHY. Row 1365 moved the board build off the write: a write names the top-level part of the frame it changed, that
// part's bytes are spliced into the text the drop took away, and the read after the write answers it. It measured a
// SETTINGS move that way (save p50 378 to 6.7 ms) and wired broadcastJobs to the same splice, but left the jobs move
// unmeasured: on its fixture a card seeded as running is settled at boot, so no live status move ever crossed the
// write path. This is the instrument for that case, and the two arms are the trade:
//
//   jobs   a job status move (POST /api/jobs/stop on a card the stub Runs API keeps alive), so the write names
//          ["jobs"]. What it must cost is the delta: single-digit milliseconds, one spliced text, no build.
//   board  a write that names no part (POST /api/settings/chart-top, routes/settings.js dropBoardText() with no
//          keys), which is the whole board build landing on the write's turn. This is what a jobs move would cost if
//          the splice did not exist, measured on the same fixture in the same run.
//
// WHAT IS MEASURED, per round: the write's own latency; the cache counters on both sides of it (snapshot.textPatches,
// snapshot.textMisses) so a splice is counted rather than assumed; the read the page makes the moment the write
// answers, its latency, and whether it carries the moved status (the save-visibility promise); and the raw bytes of
// that read against the raw bytes of the frame before the write, so "the text the drop took away" is a byte count and
// not an adjective: every byte outside the top-level `jobs` value must be identical.
//
// THE CARD IS LIVE BECAUSE SOMETHING ANSWERS FOR ITS RUN (tools/jobs-move-kit.mjs): the fixture seeds live cards
// (status running, with a run id) and a stub Runs API answers their status as running, so the panel's boot reconcile
// re-attaches them instead of writing them off. Each jobs round stops one of them.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { git } from "./panel-testkit.mjs";
import { ROOT, bootPanel, makeRunsStub, outsideDiff, sleep } from "./jobs-move-kit.mjs";

const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const WORKDIR = path.resolve(opt("--workdir", path.join(os.tmpdir(), "wag-jobs-move")));
const PROJECTS = Number(opt("--projects", 1));
const TREES = Number(opt("--trees", 1));
const CARDS = Number(opt("--cards", 900));
const LINES = Number(opt("--lines", 40));
const MOVES = Number(opt("--moves", 8));
const BUILDS = Number(opt("--builds", 6));
const ONLY = opt("--arm", "");
const JSON_OUT = opt("--json", "");

const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const r1 = (n) => (Number.isFinite(n) ? Math.round(n * 10) / 10 : null);

function summary(values) {
  const s = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return { n: 0, p50: null, min: null, max: null };
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, p50: r1(q(0.5)), min: r1(s[0]), max: r1(s[s.length - 1]) };
}

// ---- the fixture: one real repository with a worktree, and a job store with live cards ---------------------------
function buildFixture() {
  const root = path.join(WORKDIR, "fixture");
  const repos = path.join(root, "repos");
  const marker = path.join(root, "fixture.json");
  const want = { projects: PROJECTS, trees: TREES };
  if (existsSync(marker)) {
    try {
      const held = JSON.parse(readFileSync(marker, "utf8"));
      if (held.projects === want.projects && held.trees === want.trees && existsSync(repos)) return { repos, built: false };
    } catch {
      /* a marker that cannot be read is a fixture that is rebuilt */
    }
  }
  rmSync(repos, { recursive: true, force: true });
  mkdirSync(repos, { recursive: true });
  for (let p = 0; p < PROJECTS; p += 1) {
    const dir = path.join(repos, `fixture-project-${p}`);
    mkdirSync(dir, { recursive: true });
    git(dir, ["init", "-q", "-b", "main"]);
    writeFileSync(path.join(dir, "README.md"), `# fixture project ${p}\n`);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "first"]);
    for (let t = 0; t < TREES; t += 1) git(dir, ["worktree", "add", "-q", "-b", `lane-${t}`, path.join(dir, ".worktrees", `lane-${t}`)]);
  }
  mkdirSync(root, { recursive: true });
  writeFileSync(marker, JSON.stringify({ ...want, at: new Date().toISOString() }));
  return { repos, built: true };
}

// The live cards the jobs arm moves, plus the settled cards that give the pane its weight. A card's `lines` are what
// the board carries per card, so the board is as heavy as the live panel's own store.
function seedJobs(sandbox, live) {
  const lines = Array.from({ length: LINES }, (_, i) => ({
    lid: i + 1,
    kind: i % 3 === 0 ? "tool" : "text",
    text: `line ${i} of a transcript nobody changed, at the width a console card really draws`,
  }));
  const card = (id, over = {}) => ({
    id,
    thread: `fixture-thread-${id}`,
    sessionId: `fixture-thread-${id}`,
    turn: 1,
    reply: false,
    prompt: `a prompt for fixture job ${id}, long enough to be a card the board has to carry`,
    status: "done",
    startedAt: "2026-12-20T10:00:00.000Z",
    endedAt: "2026-12-20T10:30:00.000Z",
    exitCode: 0,
    runId: null,
    lines,
    ...over,
  });
  const jobs = [];
  for (let i = 0; i < CARDS; i += 1) jobs.push(card(`job${String(i).padStart(4, "0")}`));
  for (let i = 0; i < live; i += 1) {
    jobs.push(card(`jlive${String(i).padStart(3, "0")}`, { status: "running", exitCode: null, endedAt: null, runId: `run_live_${String(i).padStart(3, "0")}` }));
  }
  mkdirSync(path.join(sandbox, "logs"), { recursive: true });
  writeFileSync(path.join(sandbox, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date().toISOString(), jobs, flushed: true }));
}

const statsOf = async (base) => await (await fetch(`${base}/api/stats`)).json();
// A FRAME THAT CARRIES NO JOBS KEY IS A FAILED READ, NOT AN EMPTY PANE (queue row 1367). The first small-board run of
// this instrument died inside jobsValueSpan with "the frame carries no top-level jobs key", which reads like a board
// with no jobs and was really a read that answered something else: the status was never looked at, so the error body
// became "the frame". A read is checked here - status, and the key this instrument measures - so the failure names
// what answered instead of the shape it expected.
const stateTextOf = async (base) => {
  const res = await fetch(`${base}/api/state`, { headers: { "accept-encoding": "identity" } });
  const text = await res.text();
  if (!res.ok || !text.includes('"jobs":')) {
    throw new Error(`/api/state answered ${res.status} with ${text.length} bytes and no top-level jobs key: ${text.slice(0, 200)}`);
  }
  return text;
};

// THE REFRESH FLOOR AND WHY THE WAIT IS "CURRENT AND IDLE", NOT "OLD AND IDLE" (queue row 1367). A spliced text is
// served stale-while by design, so a read of it arms the refresh floor; the floor is already spent by the time a
// previous round's wait is over, so that timer fires 25 ms later and its build lands inside the next round, where it
// commits over the splice and the round's two frames stop describing the same board (this is how the first two runs of
// this instrument died, on their third and eighth move). Waiting for `textGeneration === generation` means the
// answerable text was BUILT, not spliced, and a read of it arms nothing - so nothing is armed to fire inside a round.
// AND NOTHING REBUILDS A STALE TEXT BY ITSELF: the floor is armed by a READ of a stale text, and this loop only reads
// /api/stats, so a stale round reads /api/state once to arm the floor and then waits on the build.
//
// A TEXT BUILT BEFORE THE JOBS STORE LOADED IS NOT THE BOARD. The first text a fresh sandbox builds can be built
// before logs/jobs.json is read (the store loads behind the boot), so it carries no jobs pane at all and it is served
// stale-while like any other; a read that takes it would be measuring a frame this instrument cannot splice. Such a
// read is RETRIED here (stateTextOf names it), never measured and never fatal: the small-board arm died on it before,
// with the misleading "the frame carries no top-level jobs key" from the span helper.
async function frame(base) {
  for (let i = 0; i < 40; i += 1) {
    try {
      return await stateTextOf(base);
    } catch (e) {
      if (i === 39) throw e;
    }
    await sleep(150);
  }
  return null;
}

async function quiesce(base) {
  for (let i = 0; i < 400; i += 1) {
    const s = await statsOf(base);
    const building = s.snapshot.textBuilding || s.board.textBuilding;
    const current = s.snapshot.textGeneration === s.snapshot.generation;
    if (!building && current) return s.snapshot;
    if (!building && !current) await frame(base);
    await sleep(150);
  }
  throw new Error("the board never went quiet: a refresh kept building");
}

async function run() {
  mkdirSync(WORKDIR, { recursive: true });
  const fixture = buildFixture();
  // One warmup move plus a spare or two: a round that a rebuild straddles is DISCARDED and taken again on the next
  // live card (a stop spends its card), so the fixture carries more live cards than measured rounds.
  const liveCount = MOVES + 3;
  console.log(`fixture: ${PROJECTS} projects x ${TREES} worktrees + ${CARDS} settled cards and ${liveCount} live ones (${fixture.built ? "built" : "reused"})`);

  const stub = makeRunsStub();
  const stubUrl = await stub.listen();
  const sandbox = mkdtempSync(path.join(WORKDIR, "sandbox-"));
  seedJobs(sandbox, liveCount);
  for (let i = 0; i < liveCount; i += 1) stub.set(`run_live_${String(i).padStart(3, "0")}`, { status: "running" });

  const panel = await bootPanel({
    dir: sandbox,
    config: { scanRoots: [fixture.repos], apiServer: { url: stubUrl, key: "stub-key" } },
    env: { API_SERVER_URL: stubUrl, API_SERVER_KEY: "stub-key" },
  });
  const live = [];
  try {
    // The primer: every live card has to be running before a move can be taken.
    for (let i = 0; i < liveCount; i += 1) {
      const id = `jlive${String(i).padStart(3, "0")}`;
      let up = false;
      for (let wait = 0; wait < 600; wait += 1) {
        const body = await (await fetch(`${panel.base}/api/jobs`)).json();
        const c = (body.jobs || []).find((j) => j.id === id);
        if (c?.status === "running") {
          live.push(id);
          up = true;
          break;
        }
        await sleep(150);
      }
      if (!up) throw new Error(`the boot reconcile never re-attached ${id} as running:\n${panel.log().slice(-3000)}`);
    }
    const head = await quiesce(panel.base);
    console.log(`board: ${head.lastBuildMs} ms to build (snapshot.lastBuildMs), version ${version}`);

    const jobsRounds = [];
    const buildRounds = [];

    if (ONLY !== "build") {
      let recorded = 0;
      let warmed = false;
      for (const id of live) {
        if (recorded >= MOVES) break;
        // A BASE FRAME THAT IS THE CURRENT GENERATION AND NOT ABOUT TO BE REBUILT. The read that takes it can arm the
        // refresh floor (a spanning text is served stale-while, and an armed timer whose floor is spent fires in 25 ms),
        // so the base is taken, held for one breath, and kept only if no build started in it. A base that failed the
        // breath is retaken from a fresh quiesce; nothing has moved yet, so the card is untouched.
        let base = null;
        for (let attempt = 0; attempt < 6 && base === null; attempt += 1) {
          const quiet = await quiesce(panel.base);
          const before = await frame(panel.base);
          if (!before) continue;
          await sleep(80);
          const armed = (await statsOf(panel.base)).snapshot;
          if (!armed.textBuilding && armed.textMisses === quiet.textMisses) base = { quiet, before };
        }
        if (base === null) {
          console.log(`  no quiet base for ${id}: a rebuild kept landing inside the breath`);
          continue;
        }
        const { quiet, before } = base;
        const started = process.hrtime.bigint();
        const res = await fetch(`${panel.base}/api/jobs/stop`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, why: "the jobs move measurement" }),
        });
        const body = await res.text();
        const writeMs = Number(process.hrtime.bigint() - started) / 1e6;
        if (res.status !== 200) throw new Error(`the move on ${id} answered ${res.status}: ${body}`);
        const afterWrite = (await statsOf(panel.base)).snapshot;
        const readStarted = process.hrtime.bigint();
        const after = await stateTextOf(panel.base);
        const readMs = Number(process.hrtime.bigint() - readStarted) / 1e6;
        const afterRead = (await statsOf(panel.base)).snapshot;
        const carried = (JSON.parse(after).jobs || []).find((j) => j.id === id)?.status === "cancelled";
        const bytes = outsideDiff(before, after);
        // THE READ ANSWERED THE TEXT THE DROP TOOK AWAY, and its own clock says so: a rebuilt frame stamps a new
        // generatedAt, so an equal one plus byte-identical bytes outside the jobs value is the spliced answer, not a
        // build that happens to carry the move.
        const sameClock = JSON.parse(after).generatedAt === JSON.parse(before).generatedAt;
        const spliced = bytes.valueClosed && bytes.headSame && bytes.tailSame && sameClock && carried;
        const builtOnWrite = afterWrite.textMisses !== quiet.textMisses;
        // A ROUND A REBUILD STRADDLED IS DISCARDED, NOT REPORTED. Its card is spent either way, so the next live card
        // takes the round; the report says how many rounds it had to take.
        if (!spliced || builtOnWrite) {
          console.log(`  discarded a round on ${id}: spliced ${spliced}, built on the write ${builtOnWrite}`);
          continue;
        }
        const round = {
          id,
          writeMs: r1(writeMs),
          readMs: r1(readMs),
          savePatches: afterWrite.textPatches - quiet.textPatches,
          saveBuilds: afterWrite.textMisses - quiet.textMisses,
          readBuilds: afterRead.textMisses - afterWrite.textMisses,
          carried,
          sameClock,
          headBytes: bytes.headBytes,
          tailBytes: bytes.tailBytes,
          jobsBefore: bytes.jobsBefore,
          jobsAfter: bytes.jobsAfter,
          staleWhile: afterRead.textGeneration === null || afterRead.textGeneration < afterRead.generation,
          boardMs: quiet.lastBuildMs,
        };
        if (!warmed) {
          warmed = true;
          console.log(`  warmup round on ${id}: ${round.writeMs} ms, discarded`);
          continue;
        }
        jobsRounds.push(round);
        recorded += 1;
      }
      if (recorded < MOVES) throw new Error(`only ${recorded} of ${MOVES} jobs rounds could be taken on ${live.length} live cards`);
    }

    if (ONLY !== "jobs") {
      for (let i = 0; i <= BUILDS; i += 1) {
        const record = i > 0;
        const quiet = await quiesce(panel.base);
        const started = process.hrtime.bigint();
        const res = await fetch(`${panel.base}/api/settings/chart-top`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ count: 5 + (i % 3) }),
        });
        const body = await res.text();
        const writeMs = Number(process.hrtime.bigint() - started) / 1e6;
        if (res.status !== 200) throw new Error(`the chart-top write answered ${res.status}: ${body}`);
        const afterWrite = (await statsOf(panel.base)).snapshot;
        const readStarted = process.hrtime.bigint();
        const after = await stateTextOf(panel.base);
        const readMs = Number(process.hrtime.bigint() - readStarted) / 1e6;
        const afterRead = (await statsOf(panel.base)).snapshot;
        if (record) {
          buildRounds.push({
            writeMs: r1(writeMs),
            readMs: r1(readMs),
            savePatches: afterWrite.textPatches - quiet.textPatches,
            saveBuilds: afterWrite.textMisses - quiet.textMisses,
            readBuilds: afterRead.textMisses - afterWrite.textMisses,
            boardMs: quiet.lastBuildMs,
            bytes: Buffer.byteLength(after, "utf8"),
          });
        }
      }
    }

    const jobs = {
      write: summary(jobsRounds.map((r) => r.writeMs)),
      read: summary(jobsRounds.map((r) => r.readMs)),
      savePatches: summary(jobsRounds.map((r) => r.savePatches)),
      saveBuilds: summary(jobsRounds.map((r) => r.saveBuilds)),
      readBuilds: summary(jobsRounds.map((r) => r.readBuilds)),
      carried: jobsRounds.filter((r) => r.carried).length,
      sameClock: jobsRounds.filter((r) => r.sameClock).length,
      outsideIdentical: jobsRounds.filter((r) => r.headBytes && r.tailBytes).length,
      staleWhile: jobsRounds.filter((r) => r.staleWhile).length,
      headBytes: summary(jobsRounds.map((r) => r.headBytes)),
      tailBytes: summary(jobsRounds.map((r) => r.tailBytes)),
      jobsBefore: summary(jobsRounds.map((r) => r.jobsBefore)),
      jobsAfter: summary(jobsRounds.map((r) => r.jobsAfter)),
    };
    const build = {
      write: summary(buildRounds.map((r) => r.writeMs)),
      read: summary(buildRounds.map((r) => r.readMs)),
      saveBuilds: summary(buildRounds.map((r) => r.saveBuilds)),
      boardMs: buildRounds[0]?.boardMs ?? null,
    };

    const line = (label, s) => `${label.padEnd(22)} p50 ${String(s.p50).padStart(8)} ms   min ${String(s.min).padStart(8)}   max ${String(s.max).padStart(8)}`;
    if (jobsRounds.length) {
      console.log(`\narm jobs: a status move names ["jobs"] and the write splices it`);
      console.log(`  ${line("write (the move)", jobs.write)}`);
      console.log(`  ${line("read after the move", jobs.read)}`);
      console.log(`  per round: spliced ${jobs.savePatches.p50} text(s), built ${jobs.saveBuilds.p50} on the write's turn`);
      console.log(`  the moved status was in the read that followed: ${jobs.carried}/${jobsRounds.length} rounds; the read answered the pre-move frame (same generatedAt): ${jobs.sameClock}/${jobsRounds.length}`);
      console.log(`  bytes outside the jobs value identical to the frame before the move: ${jobs.outsideIdentical}/${jobsRounds.length} rounds (head ${jobs.headBytes.p50} bytes p50, tail ${jobs.tailBytes.p50} bytes p50)`);
      console.log(`  the jobs part itself: ${jobs.jobsBefore.p50} bytes p50 before the move, ${jobs.jobsAfter.p50} after`);
      const r = jobsRounds[jobsRounds.length - 1];
      console.log(`  last round: ${r.headBytes} head bytes and ${r.tailBytes} tail bytes identical, jobs value ${r.jobsBefore} -> ${r.jobsAfter} bytes, board ${r.boardMs} ms`);
    }
    if (buildRounds.length) {
      console.log(`\narm board: a write that names no part pays the whole build (the pre-1365 shape)`);
      console.log(`  ${line("write (chart top)", build.write)}`);
      console.log(`  ${line("read after the write", build.read)}`);
      console.log(`  per round: built ${build.saveBuilds.p50} text(s) on the write's turn; the board's own build ${build.boardMs} ms`);
    }
    if (jobsRounds.length && buildRounds.length) {
      console.log(`\nthe jobs move: ${jobs.write.p50} ms p50 against the board write's ${build.write.p50} ms p50 (${r1(build.write.p50 / Math.max(jobs.write.p50, 0.1))}x)`);
    }
    if (JSON_OUT) {
      writeFileSync(JSON_OUT, JSON.stringify({ at: new Date().toISOString(), version, fixture: { PROJECTS, TREES, CARDS, LINES, live: liveCount }, moves: MOVES, builds: BUILDS, jobs: jobsRounds, build: buildRounds, summary: { jobs, build } }, null, 2));
      console.log(`\nwrote ${JSON_OUT}`);
    }
  } finally {
    await panel.stop();
    await stub.close();
    rmSync(sandbox, { recursive: true, force: true });
  }
}

await run();
