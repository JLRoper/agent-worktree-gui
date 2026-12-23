// THE BOARD'S ANSWER FOR A RELEASED CONTAINER, MEASURED ON A BOOTED PANEL (queue row 1478).
//
// The defect was reported from the board and it has to be proved on the board's own server: a turnover container whose
// BRANCH resolves and whose WORKTREE does not exist read `live`, so its row was blue, armed, and had nothing to press.
// This file boots the real server.js over a real repository and walks the whole life of the fact:
//
//   1. A TREE STANDS ON THE BRANCH -> the ledger says `live`, and the board offers the container.
//   2. THE TREE IS REMOVED (the release the panel's own removal does) -> the next ref check answers `no-tree`, writes
//      `treeReleasedAt`/`treeReleasedSha` onto the entry in config.json, and carries the container in `turnoverNoTree`.
//      THE BRANCH IS STILL OFFERED: a cut from it is legal and its children still hang under it.
//   3. THE HEADER'S COUNT AND THE ROWS DRAWN are read from the SERVED record with the page's own functions, so the two
//      cannot be asserted apart: N branches means N container rows, and the no-tree one is stated in the count.
//   4. THE DELETE IS A REAL GATE: the branch that carries two commits is refused (409, nothing deleted), and a branch that
//      carries nothing main lacks is deleted through the same route, with the registry entry dropped.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { boot, configureRepo, git, slash, stopBootedPanels, waitForState } from "../tools/panel-testkit.mjs";
import { sliceBetween, sliceRegion } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const LIVE = "20261222_2348_ASSISTANT-2_oauth2BranchTriage";
const SPENT = "20261220_1010_KEY-2_spentContainer";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

function fixture(t) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "wag-no-tree-"));
  const repo = path.join(sandbox, "repos", "oauth2-multi");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "master");
  configureRepo(repo);
  writeFileSync(path.join(repo, "seed.txt"), "the base\n", "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-qm", "seed the repository");
  // THE REPORTED SHAPE: a branch with two commits of its own on its own worktree.
  const tree = path.join(repo, ".worktrees", "assistant-2-oauth2-branch-triage");
  git(repo, "worktree", "add", "-q", "-b", LIVE, tree, "master");
  writeFileSync(path.join(tree, "one.txt"), "one\n", "utf8");
  git(tree, "add", "-A");
  git(tree, "commit", "-qm", "the first commit of its own");
  writeFileSync(path.join(tree, "two.txt"), "two\n", "utf8");
  git(tree, "add", "-A");
  git(tree, "commit", "-qm", "the second commit of its own");
  // A container that carries nothing master lacks: the branch main already holds, and no tree anywhere.
  git(repo, "branch", SPENT, "master");
  t.after(() => rmSync(sandbox, { recursive: true, force: true }));
  return { sandbox, repo, tree };
}

const projectOf = (state, name = "oauth2-multi") => (state.projects || []).find((p) => p.name === name) || null;
const entryOf = (project, branch) => (project.turnoverBranches || []).find((e) => String(e.branch || "").toLowerCase() === branch.toLowerCase()) || null;

test("a container whose tree was released reads no-tree, is written down, counted, and deleted only when proved spent", async (t) => {
  const fx = fixture(t);
  const panel = await boot({
    config: {
      scanRoots: [slash(path.dirname(fx.repo))],
      projects: [
        {
          name: "oauth2-multi",
          path: slash(fx.repo),
          mainBranch: "master",
          // The two containers, in the order the chip counts them. `free` so nothing parks on a card.
          turnoverBranches: [{ branch: LIVE, key: "task assistant-2#1512" }, { branch: SPENT, key: null }],
          turnoverPolicy: "free",
        },
      ],
      assistant: { enabled: false },
      turnoverCheckSeconds: 5,
      worktreeSeconds: 5,
      midSeconds: 5,
      dormantSeconds: 5,
      slowSeconds: 5,
    },
  });
  const post = async (body) => {
    const r = await fetch(`${panel.base}/api/project-turnover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };

  try {
    // 1. A TREE STANDS ON THE BRANCH: the ledger reads live, and nothing is in the no-tree list.
    const armed = await waitForState(
      panel.base,
      (s) => {
        const p = projectOf(s);
        return p && p.turnoverRef && entryOf(p, LIVE) ? p : null;
      },
      "the first turnover check",
      { timeout: 120_000 },
    );
    const armedProject = projectOf(armed);
    assert.equal(entryOf(armedProject, LIVE).state, "live", "a worktree stands on the branch: the container is armed");
    // THE SECOND CONTAINER NEVER HAD A TREE, and it is already `no-tree` - with NO release record, because nothing was
    // released. That distinction is the whole point: a container cut and not yet started is not a released one.
    const neverStarted = (armedProject.turnoverNoTree || []).find((r) => r.branch === SPENT);
    assert.ok(neverStarted, "a container with no worktree is reported as such from the first check");
    assert.equal(neverStarted.treeReleasedAt || "", "", "and it claims no release it never had");
    assert.equal(entryOf(armedProject, LIVE).treeReleasedAt || "", "", "the armed container carries no release record either");

    // 2. THE TREE GOES, the release the panel's own removal performs, and the next check writes the record.
    git(fx.repo, "worktree", "remove", "--force", fx.tree);
    assert.equal(git(fx.repo, "worktree", "list", "--porcelain").includes("assistant-2-oauth2-branch-triage"), false);
    assert.notEqual(git(fx.repo, "branch", "--list", LIVE).trim(), "", "the branch it stood on is untouched");

    const released = await waitForState(
      panel.base,
      (s) => {
        const p = projectOf(s);
        const e = p && entryOf(p, LIVE);
        return e && e.state === "no-tree" && e.treeReleasedAt ? p : null;
      },
      "the container reported as no-tree with its release written",
      { timeout: 120_000 },
    );
    const project = projectOf(released);
    const liveEntry = entryOf(project, LIVE);
    assert.equal(liveEntry.state, "no-tree", "the branch resolves and no tree stands on it");
    assert.match(liveEntry.treeReleasedAt, /^\d{4}-\d\d-\d\dT/, "the instant its tree went is written, not inferred at paint time");
    assert.equal(liveEntry.treeReleasedSha, git(fx.repo, "rev-parse", LIVE).trim(), "and the tip the branch carried then");
    assert.equal(entryOf(project, LIVE).key, "task assistant-2#1512", "the key the container serves survives the write");

    const noTree = project.turnoverNoTree || [];
    assert.deepEqual(noTree.map((r) => r.branch).sort(), [LIVE, SPENT].sort(), "the ledger lists both containers with no tree");
    const liveNoTree = noTree.find((r) => r.branch === LIVE);
    assert.equal(liveNoTree.treeReleasedAt, liveEntry.treeReleasedAt);
    assert.equal(noTree.find((r) => r.branch === SPENT).treeReleasedAt || "", "", "the never-started one still claims no release");
    assert.equal(project.turnoverBranches.length, 2, "BOTH branches are still offered: a cut from either is legal");
    assert.equal(project.turnoverAbsent.length, 0, "and neither is reported as gone");

    // THE CONFIG ROW CARRIES IT (read before stop(): a sandbox booted without `keep` deletes its folder on stop).
    const stored = JSON.parse(readFileSync(path.join(panel.dir, "config.json"), "utf8"));
    const storedRow = (stored.projects || []).find((p) => p.name === "oauth2-multi") || {};
    const storedEntry = (storedRow.turnoverBranches || []).find((e) => (typeof e === "string" ? e : e.branch) === LIVE) || {};
    assert.equal(storedEntry.treeReleasedAt, liveEntry.treeReleasedAt, "the release record is in the file, not only on the wire");
    assert.equal(storedEntry.treeReleasedSha, liveEntry.treeReleasedSha);

    // 3. THE HEADER AND THE ROWS, from the served record with the page's own functions.
    const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const chipState = { projects: new Map([["oauth2-multi", project]]), turnoverBar: null, turnoverCaps: null, bars: new Map() };
    const chipFns = new Function(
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
      `${sliceRegion(read("public/board-scaffold.js"), "a project's turnover branch")}\nreturn { turnoverKindShort, turnoverEntries, turnoverNoTreeList };`,
    )(
      chipState,
      esc,
      { querySelector: () => null, querySelectorAll: () => [] },
      { escape: (s) => String(s ?? "") },
      async () => ({ ok: true, status: 200, json: async () => ({}) }),
      (name) => chipState.bars.get(name) || [],
      (name, kind) => chipState.bars.set(name, [...(chipState.bars.get(name) || []).filter((k) => k !== kind), kind]),
      () => {},
      () => {},
      () => {},
      () => {},
      () => null,
      () => {},
      null,
    );
    const rowsState = { rows: new Map(), foldedParents: new Set(), projects: chipState.projects };
    const rowsFns = new Function(
      "state",
      "keyOf",
      "esc",
      "normPath",
      `${sliceBetween(read("public/board/project-row.js"), "// ---- children under their parent", "// ---- end children under their parent")}; return { turnoverBranchNames, applyTurnoverRows };`,
    )(rowsState, (project, p) => `${project}::${p}`, esc, (p) => String(p || "").split(String.fromCharCode(92)).join("/"));

    const counted = chipFns.turnoverEntries("oauth2-multi").length;
    const drawn = rowsFns.turnoverBranchNames("oauth2-multi").size;
    assert.equal(counted, 2, "two branches are offered");
    assert.equal(drawn, counted, "and the chart draws a container row for each of them - the count and the rows are one answer");
    assert.equal(
      chipFns.turnoverKindShort("oauth2-multi"),
      "2 branches (2 no tree), 0 gone",
      "the header states the number of rows AND how many of them have no tree",
    );
    assert.equal(rowsFns.applyTurnoverRows("oauth2-multi").length, 2, "the two rows are synthesized for the branches that have no tree");

    // 4a. THE DELETE, REFUSED FOR THE BRANCH THAT CARRIES WORK. Two commits of its own, no merged pull request.
    const refused = await post({ project: "oauth2-multi", branch: LIVE, action: "delete-branch" });
    assert.equal(refused.status, 409, JSON.stringify(refused.json).slice(0, 400));
    assert.equal(refused.json.ok, false);
    assert.equal(refused.json.gate, "proof");
    assert.match(refused.json.error, /not proved spent/);
    assert.match(refused.json.error, /2 commits ahead of the base/);
    assert.notEqual(git(fx.repo, "branch", "--list", LIVE).trim(), "", "the branch with unlanded work is still there");
    const stillListed = await waitForState(panel.base, () => true, "a state read after the refusal");
    assert.equal(entryOf(projectOf(stillListed), LIVE).state, "no-tree", "and the row is unchanged: still a container with no tree");

    // 4b. THE DELETE, ALLOWED FOR THE BRANCH THAT CARRIES NOTHING MAIN LACKS.
    const deleted = await post({ project: "oauth2-multi", branch: SPENT, action: "delete-branch" });
    assert.equal(deleted.status, 200, JSON.stringify(deleted.json).slice(0, 400));
    assert.equal(deleted.json.ok, true);
    assert.equal(deleted.json.proof.proof, "zero-ahead", "the proof it measured rides the answer");
    assert.equal(git(fx.repo, "branch", "--list", SPENT).trim(), "", "the spent branch is gone");
    const afterDelete = await waitForState(
      panel.base,
      (s) => {
        const p = projectOf(s);
        return p && !entryOf(p, SPENT) ? p : null;
      },
      "the deleted branch's registry entry dropped",
      { timeout: 60_000 },
    );
    assert.equal(entryOf(projectOf(afterDelete), SPENT), null, "and its name left the registry through the one writer");
    assert.equal(entryOf(projectOf(afterDelete), LIVE).state, "no-tree", "the other container is untouched");

    // 4c. A BRANCH THE PROJECT DOES NOT NAME IS NOT THIS ROUTE'S BUSINESS.
    const foreign = await post({ project: "oauth2-multi", branch: "master", action: "delete-branch" });
    assert.equal(foreign.status, 409);
    assert.match(foreign.json.error, /is not one of oauth2-multi's turnover branches/);
  } finally {
    await panel.stop();
  }
});
