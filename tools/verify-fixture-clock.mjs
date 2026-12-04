#!/usr/bin/env node
// tools/verify-fixture-clock.mjs - two consecutive boots of one board must read the same liveness.
//
// THE DEFECT IT GUARDS (row 962, found by row 961). The panel decides a row is live from the newest commit date and
// the mtime of the row's dirty and untracked files (`lib/scan.js` sets `lastEdit` from them, `lib/activity.js` calls
// the row live inside `liveMinutes`, 5 minutes by default). A harness that seeds a board fixture writes those files
// at seed time, so the same board reads "Files edited 0s ago / Verdict: live via files" on one boot and "Verdict: not
// live" on the next, and a browser gate that photographs the same board twice disagrees with itself. Row 961 fixed it
// in one fixture; this tool proves the fix every seeding harness now inherits (tools/fixture-clock.mjs).
//
// WHAT IT PROVES, three fixtures, each booted TWICE from the same seed:
//   kit     the sandbox every kit-booted harness uses (tools/panel-testkit.mjs), seeded with a dirty edit, an
//           untracked file and a commit made at seed time - the three clocks the liveness signal reads.
//   init    the Initiatives tab's fixture (tools/initiatives-fixture.mjs), nine trees across three projects.
//   kind    the Kind column's fixture (tools/kind-fixture.mjs), five rows, one of them MERGED.
// For each: the digest of every row's `live`, `liveWhy`, `lastEdit` and `signals.files` is byte-identical across the
// two boots.
//
// AND THAT THE GATE CAN BITE. A fourth boot of the kit sandbox runs with the freeze off and the two seeded files
// stamped six minutes back - what the wall clock would have done to them by then - and the tree's row must read "not
// live". The next boot with the freeze on must read it live again, from the same seed, which is the whole claim: the
// reading is the fixture's clock, and moving that clock moves the row.
//
// Exit: 0 all checks pass; 1 a check failed.
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { git, startPanel } from "./panel-testkit.mjs";
import { buildFixture, startFixturePanel, waitForFixtureRows } from "./initiatives-fixture.mjs";
import { buildKindFixture } from "./kind-fixture.mjs";
import { livenessDigest, FIXTURE_INSTANT } from "./fixture-clock.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const line = (s = "") => console.log(s);
let failures = 0;
const check = (name, cond, extra = "") => {
  line(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `: ${extra}` : ""}`);
  if (!cond) failures += 1;
  return cond;
};
const note = (s) => line(`      ${s}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const scratch = mkdtempSync(path.join(os.tmpdir(), "wag-fixture-clock-"));
const cleanups = [];

async function stateOf(base) {
  const r = await fetch(`${base}/api/state`, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`/api/state answered ${r.status}`);
  return r.json();
}

async function waitForRows(base, count, what) {
  const deadline = Date.now() + 60_000;
  let last = null;
  for (;;) {
    try {
      last = await stateOf(base);
      const rows = (last.projects || []).flatMap((p) => (p.worktrees || []).map((w) => w));
      // The board is SETTLED when the count is there and the liveness reading has stopped moving: a row is read on one
      // pass and given its verdict on the next, and a project discovered this boot spends its first pass stat-gated.
      if (rows.length >= count && rows.every((w) => w.head !== undefined && w.lastEdit)) {
        // A project discovered on this boot spends its first pass stat-gated and is parked a moment later, so the
        // first answer is not the board: give discovery its moment, then take the reading twice.
        await sleep(3000);
        const before = digestOf(await stateOf(base));
        await sleep(2000);
        const after = await stateOf(base);
        if (digestOf(after) === before) return after;
        continue;
      }
    } catch {
      /* a scan can reset the socket mid-sweep */
    }
    if (Date.now() > deadline) {
      const rows = (last?.projects || []).flatMap((p) => (p.worktrees || []).map((w) => w.name));
      throw new Error(`timed out waiting for ${what}: ${rows.join(", ") || "no rows"}`);
    }
    await sleep(250);
  }
}

const digestOf = (state) => JSON.stringify(livenessDigest(state), null, 1);
const liveRows = (state) => livenessDigest(state).filter((r) => r.live).map((r) => `${r.name} (${r.liveWhy})`);
// Which rows the two boots disagree about, so a failing run says what moved and not only that something did.
const digestDiff = (a, b) => {
  const A = JSON.parse(a);
  const B = JSON.parse(b);
  const byName = new Map(A.map((r) => [r.path, r]));
  const out = [];
  for (const y of B) {
    const x = byName.get(y.path);
    if (!x) {
      out.push(`${y.name}: only on the second boot`);
      continue;
    }
    byName.delete(y.path);
    if (JSON.stringify(x) !== JSON.stringify(y)) out.push(`${y.name}: ${JSON.stringify(x)} -> ${JSON.stringify(y)}`);
  }
  for (const x of byName.values()) out.push(`${x.name}: only on the first boot`);
  return out.join(" | ") || "the same rows in a different order";
};

// ---------------------------------------------------------------------------------------------
// 1. THE KIT SANDBOX - what every kit-booted harness inherits
// ---------------------------------------------------------------------------------------------
line("== the kit's sandbox (tools/panel-testkit.mjs)");
const kitDir = path.join(scratch, "kit");
const kitRepos = path.join(kitDir, "repos");
const kitRepo = path.join(kitRepos, "clock-proj");
const kitTree = path.join(kitRepo, ".worktrees", "clock-tree");
mkdirSync(kitTree, { recursive: true });
// The seed commits are dated from the fixture clock, the way a fixture that must repeat itself dates them: a commit
// made at seed time is the wall clock, and it would keep the row live for the first five minutes of every run.
const KIT_SEED_DATE = { GIT_AUTHOR_DATE: FIXTURE_INSTANT, GIT_COMMITTER_DATE: FIXTURE_INSTANT };
git(kitRepo, ["init", "-q", "-b", "main"]);
writeFileSync(path.join(kitRepo, "README.md"), "# clock project\n", "utf8");
git(kitRepo, ["add", "-A"]);
git(kitRepo, ["commit", "-q", "-m", "seed the clock project"], KIT_SEED_DATE);
git(kitRepo, ["worktree", "add", "-q", "-b", "wtgui/clock-tree", kitTree]);
writeFileSync(path.join(kitTree, "work.txt"), "committed work\n", "utf8");
git(kitTree, ["add", "-A"]);
git(kitTree, ["commit", "-q", "-m", "start the clock tree"], KIT_SEED_DATE);
const dirtyFile = path.join(kitTree, "work.txt");
const untrackedFile = path.join(kitTree, "probe.txt");
writeFileSync(dirtyFile, "edited after the commit\n", "utf8");
writeFileSync(untrackedFile, "never added\n", "utf8");

const kitConfig = {
  scanRoots: [kitRepos],
  scanMode: "all",
  // The project's commits are dated from the fixture instant, which is older than the panel's 7-day recent window.
  // `tierDays` keeps it on the recent tier, which is the fixture's choice when it dates its commits absolutely: a
  // project past that window is parked on the hourly stat gate and its rows never get a liveness reading at all.
  tierDays: 3650,
  refreshSeconds: 4,
  worktreeSeconds: 2,
  midSeconds: 8,
  dormantSeconds: 15,
  slowSeconds: 20,
  fetchSeconds: -1,
  assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
  apiServer: { url: "http://127.0.0.1:9", key: "" },
};
const commitConfig = {
  ...kitConfig,
  scanRoots: [path.join(path.dirname(kitDir), "commit-clock", "repos")],
};

const kitBoot = async () => startPanel({ dir: kitDir, keep: true, config: kitConfig });
let kit = await kitBoot();
cleanups.push(() => kit.stop());
let kitState = await waitForRows(kit.base, 2, "the kit's two rows");
const kitFirst = digestOf(kitState);
note(`boot 1: ${livenessDigest(kitState).map((r) => `${r.name} live=${r.live}${r.liveWhy ? ` (${r.liveWhy})` : ""} lastEdit=${r.lastEdit}`).join(" | ")}`);
check("the seeded tree reads LIVE on the first boot", livenessDigest(kitState).some((r) => r.name === "clock-tree" && r.live), liveRows(kitState).join(", ") || "no live rows");
await kit.stop();

kit = await kitBoot();
kitState = await waitForRows(kit.base, 2, "the kit's two rows on the second boot");
const kitSecond = digestOf(kitState);
note(`boot 2: ${livenessDigest(kitState).map((r) => `${r.name} live=${r.live}${r.liveWhy ? ` (${r.liveWhy})` : ""} lastEdit=${r.lastEdit}`).join(" | ")}`);
check("the two boots read the SAME liveness digest, byte for byte", kitFirst === kitSecond, kitFirst === kitSecond ? "identical" : digestDiff(kitFirst, kitSecond));
await kit.stop();

// THE COUNTERFACTUAL: the wall clock moves the two seeded files six minutes back, the freeze is off, and the row must
// go stale. That is the reading a second boot of the same seed took this morning.
const sixMinutesAgo = new Date(Date.now() - 6 * 60_000);
utimesSync(dirtyFile, sixMinutesAgo, sixMinutesAgo);
utimesSync(untrackedFile, sixMinutesAgo, sixMinutesAgo);
kit = await startPanel({ dir: kitDir, keep: true, freeze: false, config: kitConfig });
kitState = await waitForRows(kit.base, 2, "the kit's rows with the freeze off");
const staleRow = livenessDigest(kitState).find((r) => r.name === "clock-tree");
check("with the freeze off and the files six minutes old, the tree reads NOT live", Boolean(staleRow) && staleRow.live === false, staleRow ? `live=${staleRow.live} filesOn=${staleRow.filesOn} lastEdit=${staleRow.lastEdit}` : "no row");
await kit.stop();

kit = await kitBoot();
kitState = await waitForRows(kit.base, 2, "the kit's rows with the freeze back on");
const restored = digestOf(kitState);
check("with the freeze on, the same seed reads live again", livenessDigest(kitState).some((r) => r.name === "clock-tree" && r.live), liveRows(kitState).join(", ") || "no live rows");
check("and its digest is the first boot's again", restored === kitFirst, restored === kitFirst ? "identical" : "they differ");
await kit.stop();

// ---------------------------------------------------------------------------------------------
// 2. THE OTHER CLOCK - a commit made at seed time, which is why a fixture dates its commits
// ---------------------------------------------------------------------------------------------
line("\n== the commit date is the second clock (lib/scan.js reads it into the same lastEdit)");
const commitDir = path.join(scratch, "commit-clock");
const commitRepo = path.join(commitDir, "repos", "commit-proj");
const recentTree = path.join(commitRepo, ".worktrees", "recent-tree");
const oldTree = path.join(commitRepo, ".worktrees", "old-tree");
mkdirSync(recentTree, { recursive: true });
mkdirSync(oldTree, { recursive: true });
git(commitRepo, ["init", "-q", "-b", "main"]);
// `.worktrees/` is ignored so the project's own checkout has no untracked entry: the two worktrees' commit dates are
// then the ONLY clock on this board, which is the point of the section.
writeFileSync(path.join(commitRepo, ".gitignore"), ".worktrees/\n", "utf8");
writeFileSync(path.join(commitRepo, "README.md"), "# commit clock\n", "utf8");
git(commitRepo, ["add", "-A"]);
git(commitRepo, ["commit", "-q", "-m", "seed the commit clock"], { GIT_AUTHOR_DATE: new Date(Date.now() - 20 * 60_000).toISOString(), GIT_COMMITTER_DATE: new Date(Date.now() - 20 * 60_000).toISOString() });
git(commitRepo, ["worktree", "add", "-q", "-b", "wtgui/recent-tree", recentTree]);
writeFileSync(path.join(recentTree, "work.txt"), "six minutes of work\n", "utf8");
git(recentTree, ["add", "-A"]);
git(recentTree, ["commit", "-q", "-m", "worked three minutes ago"], { GIT_AUTHOR_DATE: new Date(Date.now() - 3 * 60_000).toISOString(), GIT_COMMITTER_DATE: new Date(Date.now() - 3 * 60_000).toISOString() });
git(commitRepo, ["worktree", "add", "-q", "-b", "wtgui/old-tree", oldTree]);
writeFileSync(path.join(oldTree, "work.txt"), "eleven minutes of work\n", "utf8");
git(oldTree, ["add", "-A"]);
git(oldTree, ["commit", "-q", "-m", "worked eleven minutes ago"], { GIT_AUTHOR_DATE: new Date(Date.now() - 11 * 60_000).toISOString(), GIT_COMMITTER_DATE: new Date(Date.now() - 11 * 60_000).toISOString() });
const commitPanel = await startPanel({ dir: commitDir, keep: true, freeze: false, config: commitConfig });
cleanups.push(() => commitPanel.stop());
const commitState = await waitForRows(commitPanel.base, 3, "the commit-clock rows");
const recentRow = livenessDigest(commitState).find((r) => r.name === "recent-tree");
const oldRow = livenessDigest(commitState).find((r) => r.name === "old-tree");
note(`recent-tree live=${recentRow?.live} lastEdit=${recentRow?.lastEdit} | old-tree live=${oldRow?.live} lastEdit=${oldRow?.lastEdit}`);
check("a commit three minutes old leaves the row live", Boolean(recentRow) && recentRow.live === true, `live=${recentRow?.live}`);
check("a commit eleven minutes old leaves the row stale, with no file touched", Boolean(oldRow) && oldRow.live === false, `live=${oldRow?.live}`);
note("so a fixture that commits at seed time carries the wall clock too: the two shared modules date their commits");
await commitPanel.stop();

// ---------------------------------------------------------------------------------------------
// 3. THE INITIATIVES FIXTURE - nine trees, one snapshot
// ---------------------------------------------------------------------------------------------
line("\n== the Initiatives tab's fixture (tools/initiatives-fixture.mjs)");
const initHome = path.join(scratch, "initiatives");
buildFixture({ home: initHome });
const initBoot = async () => {
  const p = await startFixturePanel({ home: initHome, root: ROOT });
  cleanups.push(() => p.stop());
  return p;
};
let init = await initBoot();
let initState = await waitForFixtureRows(init.base);
const initFirst = digestOf(initState);
note(`${livenessDigest(initState).length} rows; live: ${liveRows(initState).join(", ") || "none"}`);
check("all twelve rows are on the board (nine trees plus three project checkouts)", livenessDigest(initState).length === 12, String(livenessDigest(initState).length));
check("the seeded board reads NOT live (the fixture is a snapshot)", liveRows(initState).length === 0, liveRows(initState).join(", "));
await init.stop();
init = await initBoot();
initState = await waitForFixtureRows(init.base);
const initSecond = digestOf(initState);
check("the two boots read the SAME liveness digest, byte for byte", initFirst === initSecond, initFirst === initSecond ? "identical" : digestDiff(initFirst, initSecond));
await init.stop();

// ---------------------------------------------------------------------------------------------
// 4. THE KIND FIXTURE - five rows, one MERGED
// ---------------------------------------------------------------------------------------------
line("\n== the Kind column's fixture (tools/kind-fixture.mjs)");
const kindDir = path.join(scratch, "kind");
mkdirSync(path.join(kindDir, "repos"), { recursive: true });
const kind = buildKindFixture(kindDir);
const kindConfig = {
  branchParentsFile: kind.bookFile,
  sameRepoScan: true,
  scanMode: "all",
  defaultCwd: kind.repo,
  refreshSeconds: 4,
  worktreeSeconds: 2,
  midSeconds: 8,
  dormantSeconds: 15,
  slowSeconds: 20,
  fetchSeconds: -1,
  assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
  apiServer: { url: "http://127.0.0.1:9", key: "" },
};
const kindBoot = async () => startPanel({ dir: kindDir, keep: true, config: kindConfig });
let kindPanel = await kindBoot();
cleanups.push(() => kindPanel.stop());
let kindState = await waitForRows(kindPanel.base, 5, "the kind fixture's five rows");
const kindFirst = digestOf(kindState);
note(`${livenessDigest(kindState).length} rows; live: ${liveRows(kindState).join(", ") || "none"}`);
check("the five rows are on the board", livenessDigest(kindState).length === 5, String(livenessDigest(kindState).length));
check("the seeded board reads NOT live (the fixture is a snapshot)", liveRows(kindState).length === 0, liveRows(kindState).join(", "));
await kindPanel.stop();
kindPanel = await kindBoot();
kindState = await waitForRows(kindPanel.base, 5, "the kind fixture's five rows on the second boot");
const kindSecond = digestOf(kindState);
check("the two boots read the SAME liveness digest, byte for byte", kindFirst === kindSecond, kindFirst === kindSecond ? "identical" : digestDiff(kindFirst, kindSecond));
await kindPanel.stop();

// ---------------------------------------------------------------------------------------------
// the net: nothing this tool booted may still be running, and the scratch is not left behind
// ---------------------------------------------------------------------------------------------
for (const stop of cleanups) {
  try {
    await stop();
  } catch {
    /* a panel already stopped by the flow above */
  }
}
try {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
} catch {
  note(`the scratch sandbox could not be removed: ${scratch}`);
}

line(`\n${failures === 0 ? "PASS" : "FAIL"}  ${failures === 0 ? "two consecutive boots of every seeding fixture agree" : `${failures} check(s) failed`}`);
process.exit(failures === 0 ? 0 : 1);
