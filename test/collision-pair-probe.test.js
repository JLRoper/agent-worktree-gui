// THE MERGE QUESTION, ASKED WITHOUT HOLDING THE LOOP: the async twin of `probePairMerge`, and the sweep that awaits it.
//
// WHY THESE CASES (queue row 1715). `probePairMerge` runs a real `git merge-tree` pair per candidate with
// `execFileSync`, capped at `COLLISION_PROBE_CAP` per sweep, and it opened no phase - so a merge question that held the
// panel's only thread read, in W17's latency gate, as `no synchronous phase`. The fix is the one row 1691 gave the
// evidence probe: an async twin through `execFile`, the sweep awaiting either shape, a named phase around it. What has
// to hold for that to be a fix rather than a second opinion:
//
//   * the two twins answer THE SAME THING on the same pair - a clean pair with its tie-break facts, a conflicted pair
//     with its paths, a tip that does not resolve, a path that is not a repository - asserted as the ANSWER, not as
//     "it finished";
//   * a conflicted `merge-tree`'s stdout survives the async runner (that is where the conflict list comes from, and an
//     exit code alone would call every refusal an empty overlap);
//   * a tip git cannot resolve is a REFUSAL with a sentence, never a conflict with no paths;
//   * the sweep probes at most `COLLISION_PROBE_CAP` pairs a sweep through EITHER twin, names the `collision merge
//     probe` phase on every probe, and gives the loop back between pairs when the probe is the async one - the six a
//     sweep leaves over are the next sweep's, which is what the cap costs in coverage.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { CollisionBook } from "../lib/collisions.js";
import { COLLISION_PROBE_CAP, sweepCollisions } from "../lib/collision-flow.js";
import { probePairMerge } from "../lib/collision-merge.js";
import { probePairMergeAsync } from "../lib/collision-merge-async.js";

const EMAIL = ["t", "example.test"].join("@");
const PROJECT = "probe-proj";

// A REAL REPOSITORY, because the whole question is git's: four branches off one base, two of them sharing a file's
// hunks (a conflict in both directions), one touching a path the others do not (clean both ways), one carrying nothing
// the pair shares.
function probeFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "collision-pair-probe-"));
  const repo = path.join(dir, "repo");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const commit = (message) => git("-c", "user.name=t", "-c", `user.email=${EMAIL}`, "commit", "-m", message);
  mkdirSync(repo);
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "base\n");
  git("add", ".");
  commit("base");
  const base = git("rev-parse", "HEAD").trim();
  mkdirSync(path.join(repo, "lib"), { recursive: true });
  const branch = (name, files) => {
    git("checkout", "-q", "-b", name, "main");
    mkdirSync(path.join(repo, "lib"), { recursive: true });
    for (const [file, body] of Object.entries(files)) writeFileSync(path.join(repo, file), body);
    git("add", ".");
    commit(name);
    return git("rev-parse", "HEAD").trim();
  };
  const tipA = branch("probe-a", { "lib/shared.js": "a\n", "lib/only-a.js": "a\n" });
  const tipB = branch("probe-b", { "lib/shared.js": "b\n", "lib/only-b.js": "b\n" });
  const tipC = branch("probe-c", { "lib/only-c.js": "c\n" });
  git("checkout", "-q", "main");
  return { dir, repo, base, tipA, tipB, tipC };
}

const at = () => new Date("2026-06-06T06:06:06.000Z");

test("the async twin answers exactly what the synchronous one answers, pair for pair", async () => {
  const fx = probeFixture();
  const slash = (p) => String(p).replace(/\\/g, "/");
  try {
    const side = (head) => ({ path: slash(fx.repo), head });
    // BOTH DIRECTIONS CLEAN: the only case that spends the two extra calls on the tie-break facts, so the facts are part
    // of the parity - a cut time or a commit count that drifted with the thread model would settle the pair the other way.
    const cleanPair = { a: side(fx.tipA), b: side(fx.tipC) };
    const cleanSync = probePairMerge(cleanPair, { now: at });
    const cleanAsync = await probePairMergeAsync(cleanPair, { now: at });
    assert.deepEqual(cleanAsync, cleanSync, "a clean pair is one answer, not two");
    assert.equal(cleanAsync.ok, true);
    assert.equal(cleanAsync.aFirst.clean, true);
    assert.equal(cleanAsync.bFirst.clean, true);
    assert.equal(cleanAsync.mergeBase, fx.base);
    assert.deepEqual(cleanAsync.tips, { a: fx.tipA, b: fx.tipC });
    assert.ok(cleanAsync.a && cleanAsync.b, "both sides carry their tie-break facts");
    assert.equal(cleanAsync.a.commits, cleanSync.a.commits);
    assert.equal(cleanAsync.a.cutAt, cleanSync.a.cutAt);

    // BOTH DIRECTIONS CONFLICT: the paths git printed are the answer, and both twins print them.
    const conflictPair = { a: side(fx.tipA), b: side(fx.tipB) };
    const conflictSync = probePairMerge(conflictPair, { now: at });
    const conflictAsync = await probePairMergeAsync(conflictPair, { now: at });
    assert.deepEqual(conflictAsync, conflictSync);
    assert.equal(conflictAsync.aFirst.clean, false);
    assert.equal(conflictAsync.bFirst.clean, false, "the same file changed both ways conflicts in either order");
    assert.deepEqual(conflictAsync.aFirst.conflicts, ["lib/shared.js"]);
    assert.deepEqual(conflictAsync.bFirst.conflicts, ["lib/shared.js"]);
    assert.equal(conflictAsync.a, null, "tie-break facts are not measured when git has an answer of its own");
    assert.equal(conflictAsync.b, null);

    // A TIP THE REPOSITORY CANNOT RESOLVE is a refusal from both twins, in the same words, and it names the side.
    const brokenPair = { a: { ...side("d".repeat(40)), name: "probe-a" }, b: side(fx.tipB) };
    const brokenSync = probePairMerge(brokenPair, { now: at });
    const brokenAsync = await probePairMergeAsync(brokenPair, { now: at });
    assert.deepEqual(brokenAsync, brokenSync);
    assert.equal(brokenAsync.ok, false);
    assert.equal(brokenAsync.aFirst, null, "a refusal is not a conflict answer");
    assert.equal(brokenAsync.bFirst, null);
    assert.match(String(brokenAsync.error), /the tip of probe-a does not resolve/);
    assert.match(String(brokenAsync.error), /so git cannot be asked/);

    // A DIRECTORY THAT IS NOT A REPOSITORY: the other refusal, again identical.
    const notRepo = path.join(fx.dir, "not-a-repository");
    mkdirSync(notRepo);
    const nowhere = { a: { path: slash(notRepo), head: fx.tipA }, b: { path: slash(notRepo), head: fx.tipB } };
    const nowhereSync = probePairMerge(nowhere, { now: at });
    const nowhereAsync = await probePairMergeAsync(nowhere, { now: at });
    assert.deepEqual(nowhereAsync, nowhereSync);
    assert.equal(nowhereAsync.ok, false);
    assert.match(String(nowhereAsync.error), /does not resolve/);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

// THE VERIFIED BEHAVIOUR, ASSERTED: a conflicted `merge-tree` exits 1 and prints the conflicted paths, and the async
// runner reads them off its rejection. If it did not, every conflict would arrive as a conflict with no path - which is
// the "empty overlap" this row refuses to record. A name git cannot resolve exits 1 too, with nothing on stdout, and
// the probe turns that into a refusal before merge-tree is ever asked.
test("the conflict paths git prints survive the async runner, and a refusal never becomes an empty overlap", async () => {
  const fx = probeFixture();
  try {
    const pair = { a: { path: fx.repo, head: fx.tipA }, b: { path: fx.repo, head: fx.tipB } };
    const answer = await probePairMergeAsync(pair);
    assert.deepEqual(answer.aFirst.conflicts, ["lib/shared.js"], "the path is on stdout, and stdout is on the rejection");
    assert.equal(answer.aFirst.error, null);
    // The other half of the same fact: a clean merge is exit 0 and no paths, so an empty list means clean ONLY there.
    const clean = await probePairMergeAsync({ a: { path: fx.repo, head: fx.tipA }, b: { path: fx.repo, head: fx.tipC } });
    assert.equal(clean.aFirst.clean, true);
    assert.deepEqual(clean.aFirst.conflicts, []);
    // An unresolvable tip reaches the probe as a refusal with a sentence - not as `clean: false` with no paths, which
    // would put a conflict on the card that git never reported.
    const refused = await probePairMergeAsync({ a: { path: fx.repo, head: "e".repeat(40) }, b: { path: fx.repo, head: fx.tipB } });
    assert.equal(refused.ok, false);
    assert.deepEqual({ aFirst: refused.aFirst, bFirst: refused.bFirst, tips: refused.tips }, { aFirst: null, bFirst: null, tips: null });
    assert.match(String(refused.error), /does not resolve/);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

// THE SWEEP'S OWN SHAPE: twelve detected pairs, six probed per sweep (the cap), the same six questions through either
// twin, the phase named on each, and the loop given back - which is the whole point of the twin. The counter is a
// pending `setImmediate`: a synchronous probe never lets it run, an awaited one does.
//
// The twelve pairs are built by ONE `git fast-import` rather than twenty-four checkout/add/commit triples: this branch
// (a file: on the left, then its halves) is what has to be twelve real pairs, and on this host a checkout per branch
// would spend more than a minute doing it.
function capFixture(pairs = 12) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "collision-pair-cap-"));
  const repo = path.join(dir, "repo");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(repo);
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(repo, "README.md"), "base\n");
  git("add", ".");
  git("-c", "user.name=t", "-c", `user.email=${EMAIL}`, "commit", "-m", "base");
  const base = git("rev-parse", "HEAD").trim();
  const marks = path.join(dir, "marks");
  let stream = "";
  const mark = (i, side) => 100 + i * 2 + (side === "b" ? 1 : 0);
  for (let i = 1; i <= pairs; i += 1) {
    for (const side of ["a", "b"]) {
      const branch = `pair-${i}-${side}`;
      const body = `${side}\n`;
      stream +=
        `commit refs/heads/${branch}\n` +
        `mark :${mark(i, side)}\n` +
        `committer t <${EMAIL}> 1780272000 +0000\n` +
        `data ${Buffer.byteLength(branch)}\n${branch}\n` +
        `from ${base}\n` +
        `M 100644 inline lib/pair-${i}.js\n` +
        `data ${Buffer.byteLength(body)}\n${body}\n`;
    }
  }
  execFileSync("git", ["-C", repo, "fast-import", "--quiet", `--export-marks=${marks}`], { input: `${stream}\n`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  const tips = new Map(
    String(readFileSync(marks, "utf8"))
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split(" "))
      .map(([id, sha]) => [Number(id), sha]),
  );
  const rows = [];
  for (let i = 1; i <= pairs; i += 1) {
    for (const side of ["a", "b"]) {
      const branch = `pair-${i}-${side}`;
      // A real directory inside the repository: the probe asks git from the row's own path, as the panel's rows do.
      const tree = path.join(repo, "trees", branch);
      mkdirSync(tree, { recursive: true });
      rows.push({
        project: PROJECT,
        path: String(tree).replace(/\\/g, "/"),
        name: branch,
        branch,
        head: tips.get(mark(i, side)),
        parent: "main",
        live: true,
        dirtyFiles: [],
        untrackedFiles: [],
        commitFiles: [`lib/pair-${i}.js`],
      });
    }
  }
  return { dir, repo, base, rows };
}

test("twelve pairs, six probed a sweep: the cap holds through either twin, the phase is named, and the loop is given back", async () => {
  const fx = capFixture();
  try {
    assert.equal(fx.rows.length, 24, "twelve pairs of trees");
    const run = async ({ probe }) => {
      const book = new CollisionBook({});
      const phases = [];
      const inside = [];
      let ticks = 0;
      let live = true;
      const tick = () => {
        if (!live) return;
        ticks += 1;
        setImmediate(tick);
      };
      const probeMerge = async (pair) => {
        const before = ticks;
        const answer = probe(pair);
        // A HOLD IS THE STRETCH INSIDE ONE PROBE, so that is where the loop's own turn is counted: `ticks` can only
        // move while this awaits, and a synchronous probe never lets it move at all.
        const settled = answer && typeof answer.then === "function" ? await answer : answer;
        inside.push(ticks > before);
        return settled;
      };
      const report = await (async () => {
        setImmediate(tick);
        try {
          return await sweepCollisions({
            rows: fx.rows,
            book,
            now: Date.parse("2026-06-06T06:06:06.000Z"),
            ownerOf: () => "assistant-1",
            tasksFor: () => [],
            fileQueue: () => ({ taskId: 1 }),
            probeMerge,
            measure: (name, fn) => {
              phases.push(name);
              return fn();
            },
          });
        } finally {
          live = false;
        }
      })();
      return { book, report, phases, ticks, inside };
    };
    // THE SYNCHRONOUS TWIN, as the composition root wired it before this row: the same twelve pairs, the same six
    // questions, and no turn for the loop inside a single probe.
    const sync = await run({ probe: (pair) => probePairMerge(pair, { now: at }) });
    assert.equal(sync.report.pairs, 12, "the fixture really is twelve detected pairs");
    assert.equal(sync.phases.filter((n) => n === "collision merge probe").length, COLLISION_PROBE_CAP, "six probed, not twelve");
    assert.deepEqual(sync.inside, [false, false, false, false, false, false], "a synchronous merge-tree never gives the loop a turn");
    // THE ASYNC TWIN, through the same seam: the same six probes, the phase still named, and the loop runs inside each.
    const async = await run({ probe: (pair) => probePairMergeAsync(pair, { now: at }) });
    assert.equal(async.report.pairs, 12);
    assert.equal(async.phases.filter((n) => n === "collision merge probe").length, COLLISION_PROBE_CAP);
    assert.deepEqual(async.inside, [true, true, true, true, true, true], "the loop ran inside every probed pair");
    assert.ok(async.ticks >= COLLISION_PROBE_CAP, `the loop was given back between probed pairs (${async.ticks} tick(s) for 6 probes)`);
    // THE ANSWER EITHER WAY: the six pairs this sweep asked carry git's two conflicting directions, the six it did not
    // ask carry no merge evidence at all, and neither sweep settles one - so the answer is the same fact from either
    // twin, and the cap is visible in the book rather than inferred from a count.
    const syncRecords = sync.book.all();
    const asyncRecords = async.book.all();
    assert.equal(syncRecords.length, 12);
    assert.equal(asyncRecords.length, 12);
    assert.equal(asyncRecords.filter((rec) => rec.merge).length, COLLISION_PROBE_CAP, "six pairs carry a merge answer, six wait");
    for (const rec of asyncRecords) {
      const match = syncRecords.find((one) => one.key === rec.key);
      assert.ok(match, "the same pair, whichever twin asked");
      assert.deepEqual(rec.merge, match.merge, `the merge answer for ${rec.key} is the same from both twins`);
      assert.equal(rec.ruling, null, "two conflicting directions are not an order");
      if (!rec.merge) continue;
      assert.equal(rec.merge.ok, true);
      assert.equal(rec.merge.aFirst.clean, false);
      // The rows stand in DIRECTORIES INSIDE the repository (cheap), and git prints a merge-tree's paths relative to
      // the directory it was asked from - so the conflict names its file behind a `../..` prefix. Stripping the
      // climbs gives the path the record shares, and the repo-root pair in the parity case above asserts the exact
      // path with no prefix at all.
      assert.equal(rec.merge.aFirst.conflicts.length, 1);
      assert.equal(rec.merge.aFirst.conflicts[0].replace(/^(\.\.\/)+/, ""), rec.files[0]);
    }
    // THE CAP'S COVERAGE COST, stated: six pairs wait for the next sweep, and the next sweep asks exactly those six.
    const later = await sweepCollisions({
      rows: fx.rows,
      book: async.book,
      now: Date.parse("2026-06-06T06:06:16.000Z"),
      ownerOf: () => "assistant-1",
      tasksFor: () => [],
      fileQueue: () => ({ taskId: 1 }),
      probeMerge: (pair) => probePairMergeAsync(pair),
      measure: (name, fn) => {
        async.phases.push(name);
        return fn();
      },
    });
    assert.equal(later.pairs, 12);
    assert.equal(async.phases.filter((n) => n === "collision merge probe").length, 12, "the second sweep probed the six the first left over");
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

// A PROMISE THAT REJECTS IS A REFUSAL THE BOOK SAYS (the same rule row 1691 gave the evidence probe), and a pair git
// refused is never ruled on by the sweep.
test("a merge probe whose promise rejects is recorded as a refusal, not as a settled pair", async () => {
  const book = new CollisionBook({});
  const rows = [
    { project: PROJECT, path: "/repos/probe-proj/.worktrees/one", name: "one", branch: "probe-a", head: "a".repeat(40), parent: "main", live: true, commitFiles: ["lib/shared.js"] },
    { project: PROJECT, path: "/repos/probe-proj/.worktrees/two", name: "two", branch: "probe-b", head: "b".repeat(40), parent: "main", live: true, commitFiles: ["lib/shared.js"] },
  ];
  const report = await sweepCollisions({
    rows,
    book,
    now: Date.parse("2026-06-06T06:06:06.000Z"),
    ownerOf: () => "assistant-1",
    tasksFor: () => [],
    fileQueue: () => ({ taskId: 7 }),
    probeMerge: async () => {
      throw new Error("git could not be asked for the pair");
    },
  });
  assert.equal(report.pairs, 1);
  assert.deepEqual(report.settled, []);
  const rec = book.all()[0];
  assert.equal(rec.merge.ok, false);
  assert.match(String(rec.merge.error), /git could not be asked for the pair/);
  assert.equal(rec.ruling, null, "a refusal asks nobody and rules nothing");
});
