// AN ENTRY CANNOT OUTLIVE ITS BRANCH ON THE ABSENCE OF THE BRANCH ALONE (queue row 1465).
//
// THE MEASUREMENT THIS FILE EXISTS FOR. agent-worktree-gui names 205 turnover branches, 192 of them resolve nowhere, and
// nothing in the panel had ever removed one: the three deleters (lib/worktrees.js, lib/cleanup-run.js,
// lib/cut-receipt.js) delete a ref and do not know the registry exists. The chip drew 51 dead containers off a stamp 19
// minutes old, because a stamp is inherited across a restart and nothing on the chip said how old it was.
//
// WHAT IS PINNED HERE, one claim per test:
//
//   1. THE RULE. A name is retired only when a landing proof holds, nothing hangs under it, and a clock says how long the
//      record has been wrong. A name whose branch is gone with no proof is KEPT and named - the row's 19.
//   2. THE THREE PROOFS, over a real repository: a merged pull request at the recorded tip (a stamp), the tip on main,
//      and the tip's content on main. A rewritten commit whose bytes landed retires; an unlanded tip does not.
//   3. THE INVARIANT. The view never offers a name that resolves nowhere - over the whole list, after the plan's write.
//   4. THE CLOCK IS A FILE. `absentSince` survives a restart, is written once, and is cleared by a name coming back.
//   5. THE CHIP says both counts and the age, and marks a stamp older than twice the check clock. This is the case that
//      would have caught the 51: a 19-minute-old answer drawn as today's.
//   6. THE WRITER'S GUARD. The list signature the retirement write compares is order- and field-sensitive, so a reader's
//      save that lands mid-pass is refused rather than overwritten.
//   7. IDEMPOTENCE. A second plan at the same instant retires nothing, and the fold it would write is the list it read.
//
// Fixtures live under the OS temp dir; nothing here touches this checkout, the panel's state or a real branch.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { boot, configureRepo, git, sliceRegion, slash, waitForState } from "../tools/panel-testkit.mjs";
import { turnoverListSignature, turnoverBranchesOf } from "../lib/project-turnover.js";
import { readTurnoverRefs } from "../lib/turnover-prune.js";
import { resolveTurnoverRefs, turnoverView } from "../lib/turnover-ref.js";
import {
  TURNOVER_PROOFS,
  planTurnoverRetirement,
  turnoverDependants,
  turnoverRetireClock,
  turnoverRetirementLine,
  withoutTurnoverBranches,
} from "../lib/turnover-retire.js";
import { turnoverLandingProofs } from "../lib/turnover-proofs.js";
import { TurnoverTips } from "../lib/turnover-tips.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = "2026-12-23T03:00:00.000Z";
const TIP = "a".repeat(40);
const OTHER = "b".repeat(40);
const sha = (n) => String(n).repeat(40).slice(0, 40);

// The panel's git reader, in the shape lib/turnover-prune.js and lib/turnover-proofs.js take. `git()` from the testkit
// throws on failure and returns the trimmed stdout, so this is the only translation needed.
const reader = (repo, argv, timeout = 20000) => {
  try {
    return { ok: true, out: git(repo, argv) };
  } catch (e) {
    return { ok: false, out: "", err: String(e?.stderr || e?.message || e).trim() };
  }
};

const roots = [];
const tempRepo = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-turnover-retire-"));
  roots.push(dir);
  return dir;
};
test.after(() => {
  for (const dir of roots) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* a Windows file lock is not a failed assertion */
    }
  }
});

// ---- 1. the rule, with the facts handed in ---------------------------------------------------------------
// One list, one resolver answer, and every class the rule can answer. The fixture is written by hand so each case is
// visible in the test rather than buried in a repository's history.
const AT = "2026-11-01T00:00:00.000Z"; // a release old enough that the 30-day window has closed
const FRESH = "2026-12-20T00:00:00.000Z"; // a release inside the window
const entries = [
  { branch: "live-branch" },
  { branch: "stamped-old", releasedAt: AT, releasedPr: 1500 },
  { branch: "stamped-fresh", releasedAt: FRESH, releasedPr: 1501 },
  { branch: "ancestor-proved" },
  { branch: "content-proved" },
  { branch: "no-proof" },
  { branch: "held-by-child" },
  { branch: "no-clock" },
];
const absent = [
  { branch: "stamped-old", state: "absent", sha: sha("1") },
  { branch: "stamped-fresh", state: "absent", sha: sha("2") },
  { branch: "ancestor-proved", state: "absent", sha: sha("3") },
  { branch: "content-proved", state: "absent", sha: sha("4") },
  { branch: "no-proof", state: "absent", sha: sha("5") },
  { branch: "held-by-child", state: "absent", sha: sha("6") },
  { branch: "no-clock", state: "absent", sha: sha("7") },
];
const offered = [{ branch: "live-branch", state: "live", sha: sha("8") }];
const tips = {
  "ancestor-proved": { branch: "ancestor-proved", sha: sha("3"), at: AT, absentSince: AT },
  "content-proved": { branch: "content-proved", sha: sha("4"), at: AT, absentSince: AT },
  "no-proof": { branch: "no-proof", sha: sha("5"), at: AT, absentSince: AT },
  "held-by-child": { branch: "held-by-child", sha: sha("6"), at: AT, absentSince: AT },
  "no-clock": { branch: "no-clock", sha: sha("7"), at: AT },
};
const proofs = {
  "ancestor-proved": TURNOVER_PROOFS.ancestor,
  "content-proved": TURNOVER_PROOFS.content,
  "held-by-child": TURNOVER_PROOFS.ancestor,
  "no-clock": TURNOVER_PROOFS.content,
};

test("a name is retired only with a landing proof, a closed clock and nothing hanging under it", () => {
  const plan = planTurnoverRetirement({
    entries,
    absent,
    offered,
    tips,
    proofs,
    dependants: ["held-by-child"],
    now: NOW,
  });
  assert.deepEqual(
    plan.retired.map((row) => row.branch).sort(),
    ["ancestor-proved", "content-proved", "stamped-old"],
    "the stamp past its window and the two git proofs retire; nothing else does",
  );
  assert.deepEqual(plan.waiting.map((row) => row.branch), ["stamped-fresh"], "a release inside the window waits");
  const why = Object.fromEntries(plan.kept.map((row) => [row.branch, row.cls]));
  assert.deepEqual(why, { "held-by-child": "held", "no-clock": "noClock", "no-proof": "inDoubt" });
  assert.deepEqual(plan.offered, ["live-branch"], "a name that resolves is offered, never planned");
  // THE PROOF IS ON THE RECORD, so the log line and the report can say which tier retired it.
  const byProof = Object.fromEntries(plan.retired.map((row) => [row.branch, row.proof]));
  assert.deepEqual(byProof, {
    "ancestor-proved": TURNOVER_PROOFS.ancestor,
    "content-proved": TURNOVER_PROOFS.content,
    "stamped-old": TURNOVER_PROOFS.pr,
  });
  assert.equal(plan.classes.live, 1);
  assert.equal(plan.classes.retire, 3);
  assert.equal(plan.classes.waiting, 1);
  // THE SENTENCE: a retired name leaves one line, and the line carries the proof and the tip it carried.
  const line = turnoverRetirementLine(plan.retired.find((row) => row.branch === "stamped-old"), { project: "demo" });
  assert.match(line, /^demo: turnover registry: retired stamped-old/);
  assert.match(line, /pull request #1500/);
  assert.match(line, /its recorded tip was 111111111111/);
});

test("the clock is the release stamp when there is one and the first absence when there is not", () => {
  assert.deepEqual(turnoverRetireClock({ releasedAt: AT }, { absentSince: FRESH }), { at: AT, source: "release" });
  assert.deepEqual(turnoverRetireClock({}, { absentSince: FRESH }), { at: FRESH, source: "absence" });
  assert.deepEqual(turnoverRetireClock({}, null), { at: "", source: "" });
  // A RECORDED TIP IS NOT A CLOCK: `at` says when the sha was seen, not when the name went away, and dating a window
  // from it would retire a name the panel had only just noticed.
  assert.deepEqual(turnoverRetireClock({}, { at: AT }), { at: "", source: "" });
});

test("no proof means no retirement, at any age and with no dependants", () => {
  const plan = planTurnoverRetirement({
    entries: [{ branch: "lost" }],
    absent: [{ branch: "lost", sha: sha("9") }],
    offered: [],
    tips: { lost: { branch: "lost", sha: sha("9"), at: "2020-01-01T00:00:00.000Z", absentSince: "2020-01-01T00:00:00.000Z" } },
    proofs: {},
    dependants: [],
    now: "2030-01-01T00:00:00.000Z",
  });
  assert.deepEqual(plan.retired, [], "ten years absent and unlanded is still kept: absence is not evidence");
  assert.equal(plan.kept.length, 1);
  assert.equal(plan.kept[0].cls, "inDoubt");
});

// ---- 2. the three proofs over a real repository -----------------------------------------------------------
// The shape A's report asked for: one live branch, one landed by a merge, one lost, one rewritten, one held by a child
// tree. Every read is the panel's own - `readTurnoverRefs`, `turnoverLandingProofs`, `planTurnoverRetirement` - so the
// test measures the modules the check calls, not a second copy of them.
function buildFixture() {
  const repo = tempRepo();
  git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  writeFileSync(path.join(repo, "file.txt"), "base\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "base"]);

  // LIVE: a branch that still exists.
  git(repo, ["branch", "live-branch"]);

  // LANDED: a merge put its tip on main, then the branch was deleted.
  git(repo, ["checkout", "-q", "-b", "landed-merge"]);
  writeFileSync(path.join(repo, "landed.txt"), "landed\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "landed"]);
  const landedTip = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-q", "main"]);
  git(repo, ["merge", "-q", "--no-ff", "-m", "merge landed", "landed-merge"]);
  git(repo, ["branch", "-D", "landed-merge"]);

  // HELD: the same landing, but a child tree is cut from the name, so the record must stay.
  git(repo, ["checkout", "-q", "-b", "held-branch"]);
  writeFileSync(path.join(repo, "held.txt"), "held\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "held"]);
  const heldTip = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-q", "main"]);
  git(repo, ["merge", "-q", "--no-ff", "-m", "merge held", "held-branch"]);
  git(repo, ["branch", "-D", "held-branch"]);

  // LOST: deleted with its work never merged. The commit object survives; main does not carry it.
  git(repo, ["checkout", "-q", "-b", "lost-branch"]);
  writeFileSync(path.join(repo, "lost.txt"), "lost\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "lost"]);
  const lostTip = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-q", "main"]);
  git(repo, ["branch", "-D", "lost-branch"]);

  // REWRITTEN: the same bytes reached main under a different commit, so the tip is neither merged nor an ancestor.
  git(repo, ["checkout", "-q", "-b", "rewritten"]);
  writeFileSync(path.join(repo, "file.txt"), "rewritten\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "rewritten"]);
  const rewrittenTip = git(repo, ["rev-parse", "HEAD"]);
  git(repo, ["checkout", "-q", "main"]);
  writeFileSync(path.join(repo, "file.txt"), "rewritten\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "the same bytes landed here"]);
  git(repo, ["branch", "-D", "rewritten"]);

  return { repo, landedTip, heldTip, lostTip, rewrittenTip };
}

test("over a real repository the proofs retire the landed names and keep the lost one", async () => {
  const { repo, landedTip, heldTip, lostTip, rewrittenTip } = buildFixture();
  const project = { name: "fixture", path: repo, mainBranch: "main" };
  const list = [
    { branch: "live-branch" },
    { branch: "landed-merge" },
    { branch: "held-branch" },
    { branch: "lost-branch" },
    { branch: "rewritten" },
  ];
  const absentSince = new Date(Date.parse(NOW) - 40 * DAY).toISOString();
  const tips = {
    "landed-merge": { branch: "landed-merge", sha: landedTip, at: absentSince, absentSince },
    "held-branch": { branch: "held-branch", sha: heldTip, at: absentSince, absentSince },
    "lost-branch": { branch: "lost-branch", sha: lostTip, at: absentSince, absentSince },
    rewritten: { branch: "rewritten", sha: rewrittenTip, at: absentSince, absentSince },
  };
  const refs = await readTurnoverRefs(project, { git: reader });
  assert.equal(refs.ok, true, `the fixture's refs read (${refs.why || ""})`);
  const resolution = resolveTurnoverRefs({
    entries: list,
    heads: refs.heads,
    remoteBranches: refs.remoteBranches,
    shas: refs.shas,
    tips,
    confirmed: {},
    at: NOW,
  });
  assert.deepEqual(resolution.offered.map((row) => row.branch), ["live-branch"]);
  assert.deepEqual(resolution.absent.map((row) => row.branch).sort(), ["held-branch", "landed-merge", "lost-branch", "rewritten"]);

  const proofReading = await turnoverLandingProofs({
    project,
    absent: [...resolution.absent, ...resolution.released],
    tips,
    now: NOW,
    windowDays: 30,
    git: reader,
  });
  assert.equal(proofReading.proofs["landed-merge"], TURNOVER_PROOFS.ancestor, "a local merge puts the tip on main");
  assert.equal(proofReading.proofs.held, undefined);
  assert.equal(proofReading.proofs["held-branch"], TURNOVER_PROOFS.ancestor);
  assert.equal(proofReading.proofs["lost-branch"], undefined, "an unlanded tip proves nothing");
  assert.equal(proofReading.proofs.rewritten, TURNOVER_PROOFS.content, "a rewrite whose bytes are on main is proved");

  const plan = planTurnoverRetirement({
    entries: list,
    absent: [...resolution.absent, ...resolution.released],
    offered: resolution.offered,
    tips,
    proofs: proofReading.proofs,
    dependants: turnoverDependants({ treeParents: [{ parent: "held-branch", tree: path.join(repo, ".worktrees", "child") }] }),
    now: NOW,
  });
  assert.deepEqual(plan.retired.map((row) => row.branch).sort(), ["landed-merge", "rewritten"]);
  assert.deepEqual(plan.kept.map((row) => [row.branch, row.cls]), [
    ["held-branch", "held"],
    ["lost-branch", "inDoubt"],
  ]);

  const next = withoutTurnoverBranches(list, plan.retired.map((row) => row.branch));
  assert.deepEqual(next.map((row) => row.branch), ["live-branch", "held-branch", "lost-branch"]);

  // ---- 3. THE INVARIANT, over the list the write would leave ---------------------------------------------------------
  // A fresh stamp from the resolution, as the check writes it, and the view the board draws from that list: NO NAME THAT
  // RESOLVES NOWHERE IS EVER OFFERED. This is the property the row's chip defect violated in the other direction - it
  // offered 47 names that resolved nowhere - and it is asserted here over the whole list rather than one case.
  const byBranch = {};
  for (const row of resolution.byBranch && typeof resolution.byBranch === "object" ? Object.entries(resolution.byBranch) : []) byBranch[row[0]] = row[1];
  const stamp = { checkedAt: NOW, byBranch, absent: resolution.absent, released: resolution.released, renamed: [] };
  const view = turnoverView({ turnoverBranches: next, turnoverRef: stamp });
  const resolved = new Set([...refs.heads.map((row) => row.toLowerCase())]);
  for (const row of view.turnoverBranches) {
    assert.ok(resolved.has(String(row.branch).toLowerCase()), `${row.branch} is offered and it resolves`);
  }
  assert.deepEqual(view.turnoverBranches.map((row) => row.branch), ["live-branch"]);
  assert.deepEqual(view.turnoverAbsent.map((row) => row.branch).sort(), ["held-branch", "lost-branch"]);
});

// ---- 4. the clock is a file ------------------------------------------------------------------------------
test("absentSince is written once, survives a restart, and is cleared by the name coming back", () => {
  const dir = tempRepo();
  const file = path.join(dir, "turnover-tips.json");
  const book = new TurnoverTips({ file });
  book.remember("demo", {
    set: {
      a: { branch: "a", sha: sha("1"), at: "2026-12-01T00:00:00.000Z" },
      b: { branch: "b", sha: sha("2"), at: "2026-12-01T00:00:00.000Z" },
    },
  });
  assert.equal(book.noteAbsence("demo", { absent: ["a"], at: AT }), 1, "one clock starts");
  assert.equal(book.get("demo").a.absentSince, AT);
  assert.equal(book.get("demo").b.absentSince, undefined, "a name that resolves has no clock");
  // A SECOND PASS MOVES NOTHING: the first instant is the clock.
  assert.equal(book.noteAbsence("demo", { absent: ["a"], at: NOW }), 0);
  assert.equal(book.get("demo").a.absentSince, AT);
  // A RESTART IS A NEW READ OF THE FILE, and the clock is the one the file carries.
  const restarted = new TurnoverTips({ file });
  assert.equal(restarted.get("demo").a.absentSince, AT, "a restart cannot reset the window");
  // A TIP RE-READ DOES NOT CLEAR THE CLOCK either: `remember` is what a resolving branch writes, and the clock is about
  // the name being gone, not about the sha.
  restarted.remember("demo", { set: { a: { branch: "a", sha: sha("3"), at: NOW } } });
  assert.equal(restarted.get("demo").a.absentSince, AT);
  // THE NAME COMES BACK: the clock goes, and a later absence starts its own.
  assert.equal(restarted.noteAbsence("demo", { absent: ["b"], at: NOW }), 2);
  assert.equal(restarted.get("demo").a.absentSince, undefined, "the clock is removed, not blanked");
  assert.equal(restarted.get("demo").b.absentSince, NOW);
  const third = new TurnoverTips({ file });
  assert.equal(third.get("demo").a.absentSince, undefined);
  assert.equal(third.get("demo").b.absentSince, NOW);
});

// ---- 5. the chip: both counts, the age, and the stale mark -----------------------------------------------
test("the chip carries both counts and marks a stamp older than twice the check clock", () => {
  const scaffold = readFileSync(new URL("../public/board-scaffold.js", import.meta.url), "utf8");
  const code = sliceRegion(scaffold, "a project's turnover branch");
  const state = { projects: new Map(), turnoverBar: null, turnoverCaps: null, bars: new Map() };
  const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const wtWorktreeCount = {
    agoText(at, now = Date.now()) {
      const t = Date.parse(String(at || ""));
      if (!Number.isFinite(t)) return "";
      const s = Math.max(0, Math.round((now - t) / 1000));
      if (s < 60) return `${s}s`;
      const m = Math.round(s / 60);
      if (m < 60) return `${m}m`;
      const h = Math.round(m / 60);
      return h < 24 ? `${h}h` : `${Math.round(h / 24)}d`;
    },
  };
  const factory = new Function(
    "state",
    "esc",
    "document",
    "CSS",
    "apiFetch",
    "barsOf",
    "openBar",
    "closeBar",
    "repaintBars",
    "repaintBar",
    "projectNode",
    "showBanner",
    "wtWorktreeCount",
    code + "\nreturn { turnoverKindShort, turnoverChipHtml, turnoverChecked, turnoverLine };",
  );
  const chip = factory(
    state,
    esc,
    { querySelector: () => null, querySelectorAll: () => [] },
    { escape: (s) => String(s ?? "") },
    async () => ({ ok: true, status: 200, json: async () => ({}) }),
    (name) => state.bars.get(name) || [],
    () => {},
    () => {},
    () => {},
    () => {},
    () => null,
    () => {},
    wtWorktreeCount,
  );
  const project = {
    turnoverBranches: Array.from({ length: 13 }, (_, i) => ({ branch: `offered-${i}`, key: null })),
    turnoverAbsent: Array.from({ length: 192 }, (_, i) => ({ branch: `gone-${i}`, sha: sha("c"), at: null, verdict: "lost" })),
    turnoverReleased: [],
    turnoverCheckedAt: new Date(Date.now() - 19 * 60 * 1000).toISOString(),
    turnoverStaleAfterMs: 2 * 60 * 1000, // twice a one-minute clock, so 19 minutes is stale
  };
  state.projects.set("demo", project);
  assert.equal(chip.turnoverKindShort("demo"), "13 branches, 192 gone", "both counts, on the label");
  const html = chip.turnoverChipHtml("demo");
  assert.match(html, /13 branches, 192 gone/);
  assert.match(html, /checked 19m ago/, "the age is on the chip");
  assert.match(html, /is-stale/, "past twice the check clock the chip is marked");
  assert.match(html, /· stale/);
  // A FRESH STAMP IS NOT MARKED, and the age is still said: the mark means something only because it can be absent.
  project.turnoverCheckedAt = new Date(Date.now() - 20 * 1000).toISOString();
  const fresh = chip.turnoverChipHtml("demo");
  assert.doesNotMatch(fresh, /is-stale/);
  assert.doesNotMatch(fresh, /· stale/);
  assert.match(fresh, /checked 20s ago/);
  // NO STAMP AT ALL: the counts are still drawn, and no age is invented for a check that never ran.
  project.turnoverCheckedAt = null;
  const unchecked = chip.turnoverChipHtml("demo");
  assert.match(unchecked, /13 branches, 192 gone/);
  assert.doesNotMatch(unchecked, /checked/);
  // AND THE CASE THAT WOULD HAVE CAUGHT THE 51: the bar still counts the gone names in words, so the chip and the bar
  // cannot disagree about how many there are.
  const line = chip.turnoverLine("demo");
  assert.match(line, /13 turnover branches/);
  assert.match(line, /192 no longer resolve/);
});

// ---- 6. the writer's guard ---------------------------------------------------------------------------------
test("the list signature the retirement write compares is order- and field-sensitive", () => {
  const one = [
    { branch: "a", key: null },
    { branch: "b", releasedAt: AT, releasedPr: 7 },
  ];
  assert.equal(turnoverListSignature(one), turnoverListSignature(turnoverBranchesOf({ turnoverBranches: one })), "a read-back list signs the same");
  assert.notEqual(turnoverListSignature(one), turnoverListSignature([one[1], one[0]]), "order is part of the list");
  assert.notEqual(turnoverListSignature(one), turnoverListSignature([{ branch: "a", key: null }]), "a removal moves it");
  assert.notEqual(
    turnoverListSignature(one),
    turnoverListSignature([one[0], { branch: "b", releasedAt: AT, releasedPr: 8 }]),
    "a stamp moves it: a reader's save that stamped an entry is not the list the plan read",
  );
});

// ---- 8. the check itself, against a booted panel -----------------------------------------------------------
// THE PURE TESTS ABOVE CANNOT PROVE THE WIRING. `checkTurnoverRefs` lives in server.js, the composition root, so the one
// honest way to prove a name actually LEAVES the stored list is to boot the panel against a fixture repository and read
// the file it wrote. The entry carries a release stamp 45 days old - tier one, the clock already closed - so the first
// pass retires it; the live branch beside it stays, and is still offered.
test("a booted panel retires a stamped name past its window and keeps the live one", async () => {
  const dir = tempRepo();
  const repo = path.join(dir, "repos", "demo");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  configureRepo(repo);
  writeFileSync(path.join(repo, "a.txt"), "a\n");
  git(repo, "add", "a.txt");
  git(repo, "commit", "-q", "-m", "one");
  git(repo, ["branch", "keep"]);
  // The landed name: its work is merged into main and its branch is deleted, exactly as a merge landing leaves it.
  git(repo, "checkout", "-q", "-b", "landed");
  writeFileSync(path.join(repo, "landed.txt"), "landed\n");
  git(repo, "add", "landed.txt");
  git(repo, "commit", "-q", "-m", "landed work");
  git(repo, "checkout", "-q", "main");
  git(repo, "merge", "-q", "--no-ff", "-m", "merge landed", "landed");
  git(repo, "branch", "-D", "landed");
  const released = new Date(Date.now() - 45 * DAY).toISOString();
  const config = {
    scanRoots: [slash(path.join(dir, "repos"))],
    projects: [
      {
        name: "demo",
        path: slash(repo),
        remote: "origin",
        mainBranch: "main",
        turnoverPolicy: "free",
        turnoverBranches: [{ branch: "keep" }, { branch: "landed", releasedAt: released, releasedPr: 4242 }],
      },
    ],
    turnoverCheckSeconds: 10,
    turnoverPruneSeconds: 60,
  };
  const panel = await boot({ dir, config, keep: true });
  let state;
  try {
    state = await waitForState(
      panel.base,
      (s) => {
        const p = (s.projects || []).find((row) => row.name === "demo") || null;
        return Boolean(p && Array.isArray(p.turnoverBranches) && !p.turnoverBranches.some((row) => row.branch === "landed") && p.turnoverCheckedAt);
      },
      "the stamped name retired",
      { timeout: 180_000 },
    );
    const stored = JSON.parse(readFileSync(path.join(dir, "config.json"), "utf8"));
    const row = (stored.projects || []).find((p) => p.name === "demo") || null;
    const names = turnoverBranchesOf(row).map((entry) => entry.branch);
    assert.deepEqual(names, ["keep"], "the retired name left the stored list and the live one stayed");
  } finally {
    await panel.stop();
  }
  const demo = (state.projects || []).find((row) => row.name === "demo") || null;
  assert.deepEqual(demo.turnoverBranches.map((row) => row.branch), ["keep"], "the board never offers the retired name");
  assert.ok(demo.turnoverCheckedAt, "the wire carries the age of the answer");
  assert.ok(Number(demo.turnoverStaleAfterMs) > 0, "and the clock the stale mark is measured against");
});

test("a second plan at the same instant retires nothing and the fold leaves the list it read", () => {
  const once = planTurnoverRetirement({ entries, absent, offered, tips, proofs, dependants: ["held-by-child"], now: NOW });
  const next = withoutTurnoverBranches(entries, once.retired.map((row) => row.branch));
  const absentAfter = absent.filter((row) => !once.retired.some((out) => out.branch === row.branch));
  const twice = planTurnoverRetirement({ entries: next, absent: absentAfter, offered, tips, proofs, dependants: ["held-by-child"], now: NOW });
  assert.deepEqual(twice.retired, [], "the second pass retires nothing");
  assert.deepEqual(withoutTurnoverBranches(next, twice.retired.map((row) => row.branch)), next, "and the fold is the list it read");
});
