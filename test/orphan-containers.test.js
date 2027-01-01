// THE ORPHAN RULE, AND THE GROUP THE CHART DRAWS FROM IT.
//
// Queue row 1175. The reader's screenshot showed about twenty container rows in agent-worktree-gui's worktree chart,
// every one of them a 2026-12-03..05 branch with no tree, no run and no local head, drawn as if a feature waited
// there. They survived the registry prune on purpose (lib/turnover-prune.js keeps a branch that resolves on the
// remote) and could never be retired by an ancestry test (a squash landing leaves `--is-ancestor` false forever), so
// the chart has to stop drawing them as containers in use. This file pins the two halves that can be wrong
// independently:
//
//   1. THE RULE (public/core/orphan-containers.js): four facts keep a container row - a worktree on it, a local head,
//      a live run, uncommitted changes - and one folds it: a branch that exists only on the remote with none of the
//      four. A branch that resolves nowhere is KEPT (the registry prune owns that name), and a branch nobody has read
//      yet is KEPT (an unread branch is not a dead one).
//   2. THE CHART (public/board/project-row.js, the grouping region): the orphans of one project become ONE collapsed
//      group row whose count is exactly the rows that moved, each member hangs under it with its branch and its ahead
//      count, the group and its members are never held back by the chart's top N, and taking the facts away puts every
//      row back where it was. Nothing is deleted anywhere.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import "../public/core/orphan-containers.js";
import { containerFactsFrom, orphanTurnoverEntries, readContainerLosses } from "../lib/turnover-prune.js";
import { git } from "../tools/panel-testkit.mjs";

const rule = globalThis.wtOrphanContainers;
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

// ---- 1. the rule ------------------------------------------------------------------------------------------------
test("the four keep reasons each keep the row, over the one fold reason", () => {
  const orphan = { branch: "b", tree: false, local: false, remote: true, run: false, dirty: false };
  assert.equal(rule.containerFate(orphan).fold, true, "remote-only, nothing running: the one fold reason");
  assert.equal(rule.containerFate(orphan).reason, "orphan");
  for (const key of ["tree", "local", "run", "dirty"]) {
    const facts = { ...orphan, [key]: true };
    const fate = rule.containerFate(facts);
    assert.equal(fate.fold, false, `a row with ${key} true is kept`);
    assert.equal(fate.reason, key, `the reason names the fact that kept it: ${key}`);
  }
});

test("a branch that resolves nowhere, and a branch nobody read, are both KEPT", () => {
  const nowhere = rule.containerFate({ branch: "b", tree: false, local: false, remote: false, run: false, dirty: false });
  assert.equal(nowhere.fold, false, "the registry prune retires a nowhere branch - the chart does not fold it");
  assert.equal(nowhere.reason, "not-remote");
  const unread = rule.containerFate({ branch: "b" });
  assert.equal(unread.fold, false, "no stamp is not evidence of death");
  assert.equal(unread.reason, "unread");
  assert.equal(rule.factsFor({}, "b"), null, "a project with no stamp has no facts for any branch");
  assert.equal(rule.fateOfBranch({}, "b"), null, "and answers null rather than a verdict");
});

test("the group's name carries the count the chart folded", () => {
  assert.equal(rule.groupName(20), "orphan branches - 20, nothing running");
  assert.equal(rule.groupName(1), "orphan branch - 1, nothing running");
  assert.equal(rule.groupName(0), "orphan branches - 0, nothing running");
});

test("what a delete would lose is named in words, and an unread fact says so instead of printing a zero", () => {
  const known = rule.lossOf({ branch: "b", ahead: 4, lastSubject: "chore: 3.2.0", lastDate: "2026-12-17T04:47:18-05:00", identical: true, files: 10 });
  assert.equal(known.ahead, "4 commits ahead of main");
  assert.match(known.last, /chore: 3\.2\.0/);
  assert.match(known.last, /2026-12-17/);
  assert.equal(known.identical, "its touched files are byte-identical to main");
  assert.match(known.line, /^b: 4 commits ahead of main, /);
  const differing = rule.lossOf({ branch: "c", ahead: 1, lastSubject: "x", lastDate: null, identical: false, files: 2 });
  assert.equal(differing.ahead, "1 commit ahead of main");
  assert.equal(differing.identical, "its touched files differ from main");
  const unread = rule.lossOf({ branch: "d" });
  assert.equal(unread.ahead, "its ahead count was not read");
  assert.equal(unread.identical, "its touched files were not compared to main");
  assert.equal(unread.last, "its last commit was not read");
});

// ---- 2. the chart's group ---------------------------------------------------------------------------------------
const page = read("public/board/project-row.js");
const start = page.indexOf("// ---- children under their parent");
const end = page.indexOf("// ---- end children under their parent");
const region = page.slice(start, end);
const keyOf = (project, p) => `${project}::${p}`;
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const normPath = (p) => {
  const s = String(p || "").split(String.fromCharCode(92)).join("/");
  return s.endsWith("/") ? s.slice(0, -1) : s;
};
const state = { rows: new Map(), foldedParents: new Set(), projects: new Map(), rowEls: new Map(), detailEls: new Map(), confirmEls: new Map() };
const saved = { folded: 0 };
const pageFns = new Function(
  "state",
  "keyOf",
  "esc",
  "normPath",
  "wtOrphanContainers",
  "saveFoldedParents",
  `${region}; return { childTreeOf, groupCtxOf, nestRowKeys, applyTurnoverRows, applyOrphanGroup, isOrphanContainer, orphanGroupPath, orphanLossLines, orphanAheadHtml, foldWords, chartParentKeyOf, turnoverKeepsRow, turnoverKeptKeys, turnoverRowPath };`,
)(state, keyOf, esc, normPath, rule, () => {
  saved.folded += 1;
});
const { childTreeOf, groupCtxOf, applyTurnoverRows, isOrphanContainer, orphanGroupPath, orphanLossLines, orphanAheadHtml, foldWords, turnoverKeepsRow, turnoverKeptKeys } = pageFns;

const TEAM = "20261203_2250_KEY-741984_cleanupChipApply";
const LOCAL = "20261217_0417_KEY-741984_queueReadCheap";
const STANDING = "20261210_2105_KEY-741984_clarifyQueue";
const ROOT = "/repo/demo";

function project(containers) {
  return {
    name: "demo",
    path: ROOT,
    mainBranch: "main",
    turnoverBranches: [{ branch: TEAM }, { branch: LOCAL }, { branch: STANDING }],
    turnoverContainers: containers,
  };
}

const orphanFacts = (branch, extra = {}) => ({
  branch,
  tree: false,
  local: false,
  remote: true,
  run: false,
  dirty: false,
  ahead: 4,
  lastSubject: "chore: 3.2.0 - the version this landing carries",
  lastDate: "2026-12-17T04:47:18-05:00",
  identical: true,
  files: 10,
  ...extra,
});

function reset(containers) {
  state.projects = new Map([["demo", project(containers)]]);
  state.rows = new Map([
    [keyOf("demo", ROOT), { project: "demo", path: ROOT, branch: "main", parent: null }],
    [keyOf("demo", `${ROOT}/.worktrees/standing-tree`), { project: "demo", path: `${ROOT}/.worktrees/standing-tree`, branch: STANDING, parent: null }],
  ]);
  state.foldedParents = new Set();
  state.rowEls = new Map();
  state.detailEls = new Map();
  state.confirmEls = new Map();
  saved.folded = 0;
}

test("the orphans of one project become ONE collapsed group, and its count is what the chart moved", () => {
  reset([orphanFacts(TEAM), orphanFacts(LOCAL, { local: true }), { branch: STANDING, tree: true, local: true, remote: true, run: false, dirty: false }]);
  // The standing branch already has a real row, so only the two with no worktree get placeholder rows.
  const added = applyTurnoverRows("demo");
  assert.equal(added.length, 2, "two branches with no worktree, two placeholder rows");

  const groupKey = keyOf("demo", orphanGroupPath("demo"));
  const group = state.rows.get(groupKey);
  assert.ok(group, "the group row exists");
  assert.equal(group.name, "orphan branch - 1, nothing running", "one of the two is a local head, so only one folds");
  assert.equal(group.orphanGroup, true);
  assert.equal(state.foldedParents.has(groupKey), true, "it starts collapsed");
  assert.equal(saved.folded, 1, "and the fold answer is remembered once, not on every snapshot");

  const tree = childTreeOf("demo");
  assert.equal(tree.parentOf.get(keyOf("demo", `turnover:${TEAM}`)), groupKey, "the orphan hangs under the group");
  assert.equal(tree.parentOf.get(keyOf("demo", `turnover:${LOCAL}`)), undefined, "a local head keeps its own top-level row");
  assert.equal(groupCtxOf(tree, groupKey).depth, 0, "the group is not an indent in itself");
  assert.equal(groupCtxOf(tree, keyOf("demo", `turnover:${TEAM}`)).depth, 1, "its member is one indent in");
  assert.equal(groupCtxOf(tree, keyOf("demo", `turnover:${TEAM}`)).hidden, true, "and hidden while the group is folded");
  assert.equal(turnoverKeepsRow(group), true, "the group is never held back by the chart's top N");
  assert.equal(turnoverKeepsRow(state.rows.get(keyOf("demo", `turnover:${TEAM}`))), true, "nor is its member");
  assert.equal(turnoverKeptKeys("demo").has(groupKey), true);
});

test("the count equals the rows that moved, and a second snapshot does not re-close an opened group", () => {
  reset([orphanFacts(TEAM), orphanFacts(LOCAL), { branch: STANDING, tree: true, local: true, remote: true, run: false, dirty: false }]);
  applyTurnoverRows("demo");
  const groupKey = keyOf("demo", orphanGroupPath("demo"));
  assert.equal(state.rows.get(groupKey).name, "orphan branches - 2, nothing running");
  // The reader opens it, then a scan tick rebuilds the rows.
  state.foldedParents.delete(groupKey);
  applyTurnoverRows("demo");
  assert.equal(state.foldedParents.has(groupKey), false, "the reader's own answer survives the next snapshot");
  assert.equal(saved.folded, 1, "the seed ran once, when the group first appeared");
  // Two rows left the project's main list - the two placeholders, which now hang under the group - and one group row
  // arrived in their place: the main checkout, the standing container and the group are what is drawn at depth 0.
  const parentOf = childTreeOf("demo").parentOf;
  const topLevel = [...state.rows.values()].filter((r) => r.project === "demo" && !parentOf.has(keyOf("demo", r.path)));
  assert.equal(topLevel.length, 3, "main checkout, the standing container, and the group");
  assert.equal(state.rows.get(groupKey).name, "orphan branches - 2, nothing running", "and the group counts both");
});

test("without the facts nothing folds: the rows come back exactly as today, and the group goes", () => {
  reset([orphanFacts(TEAM)]);
  applyTurnoverRows("demo");
  assert.ok(state.rows.get(keyOf("demo", orphanGroupPath("demo"))), "the group is there while the stamp says orphan");
  // The stamp goes away - a project whose turnover pass has not run, a git read that did not answer.
  state.projects.get("demo").turnoverContainers = [];
  applyTurnoverRows("demo");
  assert.equal(state.rows.get(keyOf("demo", orphanGroupPath("demo"))), undefined, "the group is removed with its reason");
  const tree = childTreeOf("demo");
  assert.equal(tree.parentOf.get(keyOf("demo", `turnover:${TEAM}`)), undefined, "and its member stands at the top level again");
  assert.equal(isOrphanContainer(state.rows.get(keyOf("demo", `turnover:${TEAM}`))), false);
});

test("an orphan member's row carries its ahead count, and an unread count is the dash", () => {
  reset([orphanFacts(TEAM, { ahead: 4 }), orphanFacts(LOCAL, { local: true })]);
  applyTurnoverRows("demo");
  const member = state.rows.get(keyOf("demo", `turnover:${TEAM}`));
  const ahead = orphanAheadHtml(member);
  assert.match(ahead, />\+4</, "four commits ahead is drawn on the member's own row");
  assert.match(ahead, /4 commits ahead of main/, "and the tooltip says it in the rule's words");
  // A read that did not answer prints the dash and says so - never a zero.
  const unread = orphanAheadHtml({ ...member, branch: TEAM, project: "demo" });
  state.projects.get("demo").turnoverContainers = [orphanFacts(TEAM, { ahead: null })];
  const unreadRow = state.rows.get(keyOf("demo", `turnover:${TEAM}`));
  assert.match(orphanAheadHtml(unreadRow), /\u2014|—/, "an unread ahead count is the chart's dash");
  assert.doesNotMatch(orphanAheadHtml(unreadRow), /\+0/, "and never a zero");
  // A container that is KEPT (a local head) is not an orphan, so the ordinary container dash stands.
  const kept = state.rows.get(keyOf("demo", `turnover:${LOCAL}`));
  assert.equal(orphanAheadHtml(kept), null);
  // The group itself gathers branches and has no count of its own.
  assert.equal(orphanAheadHtml(state.rows.get(keyOf("demo", orphanGroupPath("demo")))), null);
  void unread;
});

test("a released leaf container with no child row folds like a remote-only orphan; a child row keeps it visible", () => {
  reset([orphanFacts(LOCAL, { local: true })]);
  // The turnover registry marks it released: its tree went, the branch ref stands as a local head.
  state.projects.get("demo").turnoverBranches = [{ branch: LOCAL, key: null, state: "no-tree", treeReleasedAt: "2027-01-01T04:44:46.469Z" }];
  applyTurnoverRows("demo");
  const leafKey = keyOf("demo", `turnover:${LOCAL}`);
  const leaf = state.rows.get(leafKey);
  assert.equal(leaf.containerState, "no-tree");
  assert.equal(isOrphanContainer(leaf), true, "a released container with no child row is a dead leaf and folds");
  const groupKey = keyOf("demo", orphanGroupPath("demo"));
  assert.ok(state.rows.get(groupKey), "the group row is created for the leaf");
  assert.equal(state.rows.get(groupKey).orphanCount, 1);

  // A real worktree row hangs under the branch now: the container is in use as a parent and stays visible.
  reset([orphanFacts(LOCAL, { local: true })]);
  state.projects.get("demo").turnoverBranches = [{ branch: LOCAL, key: null, state: "no-tree", treeReleasedAt: "2027-01-01T04:44:46.469Z" }];
  state.rows.set(keyOf("demo", `${ROOT}/.worktrees/kid`), {
    project: "demo",
    path: `${ROOT}/.worktrees/kid`,
    branch: "wtgui/kid",
    parent: LOCAL,
    parentLine: { kind: "recorded", parent: LOCAL },
  });
  applyTurnoverRows("demo");
  assert.equal(isOrphanContainer(state.rows.get(leafKey)), false, "a container with a child worktree row keeps its row");
  assert.equal(state.rows.get(groupKey), undefined, "and no orphan group is created");
});

test("the fold says what it hides, in the group's own words", () => {
  reset([orphanFacts(TEAM)]);
  const group = { orphanGroup: true, branch: "" };
  const folded = foldWords(group, 20, true);
  assert.equal(folded.label, "show the 20 orphan branches - remote only, nothing running");
  assert.match(folded.title, /nothing is deleted by opening this/);
  const open = foldWords(group, 20, false);
  assert.equal(open.label, "hide the 20 orphan branches - remote only, nothing running");
  assert.match(open.title, /no branch is deleted by this fold/);
  // A worktree row's words are untouched by any of this.
  assert.equal(foldWords({ branch: "b" }, 2, false).label, "hide the 2 worktrees cut from b");
});

test("the delete card's lines are the three facts, per branch", () => {
  reset([orphanFacts(TEAM), orphanFacts(LOCAL)]);
  const lines = orphanLossLines("demo");
  assert.equal(lines.length, 2, "one line per orphan, in the registry's order");
  assert.equal(lines[0].branch, TEAM);
  assert.equal(lines[0].ahead, "4 commits ahead of main");
  assert.equal(lines[0].identical, "its touched files are byte-identical to main");
  assert.match(lines[0].line, /chore: 3\.2\.0/);
});

// ---- 3. the git half ---------------------------------------------------------------------------------------------
// A real repository: a bare "remote", a branch pushed to it, the local head deleted. That is the shape the twenty rows
// had, and it is the only shape that proves the facts and the loss reads against git rather than against a fixture.
const dirs = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

test("a branch pushed then deleted locally is remote-only, and its loss reads off the remote ref", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "orphan-rule-"));
  dirs.push(dir);
  const remote = path.join(dir, "remote.git");
  const repo = path.join(dir, "repo");
  mkdirSync(remote, { recursive: true });
  mkdirSync(repo, { recursive: true });
  git(remote, ["init", "-q", "--bare", "-b", "main"]);
  git(repo, ["init", "-q", "-b", "main"]);
  writeFileSync(path.join(repo, "README.md"), "# base\n", "utf8");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "seed"]);
  git(repo, ["remote", "add", "origin", remote]);
  git(repo, ["push", "-q", "-u", "origin", "main"]);
  const branch = "20261203_2250_KEY-741984_cleanupChipApply";
  git(repo, ["checkout", "-q", "-b", branch]);
  writeFileSync(path.join(repo, "work.txt"), "the work this branch did\n", "utf8");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "the branch's own commit"]);
  git(repo, ["push", "-q", "-u", "origin", branch]);
  // Back to main, and the local head is gone: exactly what the twenty rows looked like.
  git(repo, ["checkout", "-q", "main"]);
  git(repo, ["branch", "-D", branch]);

  const heads = ["main"];
  const remoteBranches = [branch, "main"];
  const facts = containerFactsFrom({ branch, key: null }, { heads, remoteBranches });
  assert.equal(facts.local, false);
  assert.equal(facts.remote, true);
  assert.equal(facts.tree, false);
  assert.equal(rule.containerFate(facts).fold, true, "the rule folds it");
  assert.equal(orphanTurnoverEntries([facts]).length, 1);

  const project = { name: "demo", path: repo, remote: "origin" };
  const read = await readContainerLosses({ project, facts: [facts], git: gitIn, base: "origin/main" });
  assert.equal(read[0].ahead, 1, "one commit ahead of main");
  assert.equal(read[0].lastSubject, "the branch's own commit");
  assert.ok(read[0].lastDate, "and the commit's date");
  assert.equal(read[0].files, 1);
  assert.equal(read[0].identical, false, "the file it added is not on main, so the touched set differs");

  // A local head, or a worktree, keeps it - the same two facts the chart asks about.
  assert.equal(rule.containerFate(containerFactsFrom({ branch }, { heads: [branch], remoteBranches })).fold, false);
});

// The panel's own git reader, the one server.js hands in: same shape, same answers.
async function gitIn(cwd, args, timeout = 20000) {
  const { spawnSync } = await import("node:child_process");
  const out = spawnSync("git", ["-C", cwd, ...args], { encoding: "utf8", timeout, windowsHide: true });
  if (out.status !== 0) return { ok: false, out: String(out.stdout || "").trim(), err: String(out.stderr || "").trim() };
  return { ok: true, out: String(out.stdout || "").replace(/\r\n/g, "\n").trim() };
}
