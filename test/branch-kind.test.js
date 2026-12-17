// THE BRANCH-KIND RULE: what kind of tree a cut made, how the brief decides, and what that kind does to a push.
//
// A tree records what it IS at the one moment the fact is knowable, and the record has exactly three kinds:
//
//   turnover        the FEATURE CONTAINER - the tree standing on a turnover branch. It is not a child of anything:
//                   the only way a tree records turnover is the container's own cut (`planTurnoverContainer`,
//                   lib/jobs.js `cutTurnoverTreeFor`).
//   research        a tree cut to answer a question, local only, never lands;
//   implementation  a tree cut to change code, local only, lands by merging into its turnover branch locally.
//
// THERE IS NO TURNOVER CHILD. A branch cut from a turnover branch - and a nested child of a research or
// implementation tree - classifies research or implementation by its own brief, never turnover. The brief is
// lib/branch-kind.js `inferKindFromBrief`; `planCut` never answers turnover and never blocks a cut.
//
// THE GATE ON THE KIND: research and implementation are LOCAL ONLY, so a push or a landing from either is REFUSED by
// name, never parked on a permission card - only a turnover tree (or one the reader personally lifted) may be granted
// one. A PANEL PRE-LIFT is not that grant: `preLiftedBy` marks the cut's own answer, and the three worktreeLayer
// children keep their I.
//
// Eight claims, each one a way this can look right and be wrong:
//
//   1. the turnover TREE records turnover, and its children record research or implementation - never turnover;
//   2. an implementation cut asked for with a main parent first auto-cuts the feature's turnover tree under a `free`
//      policy, then cuts the child from it: one press, two trees, the parent recorded;
//   3. under `ask` the auto-cut raises the permission card and cuts nothing;
//   4. planCut never answers turnover, for any parent or stated kind, and the dialog offers the two child kinds;
//   5. the parent options preselect the feature's turnover branch on a main row, with main still offered;
//   6. a push from a local-only tree is REFUSED where the panel is asked, naming the tree and the kind, no card;
//   7. the reader's own lift is the one grant; a panel pre-lift is not, and `never` still refuses outright;
//   8. the row's Kind cell names the turnover tree as the container, draws all three letters, lifts on the reader's
//      answer, and keeps a PRE-LIFTED child's own letter - the three worktreeLayer children read I.
//   9. a tree cut with a phrase is named for it, and a child of a turnover inherits the family's phrase;
//  10. a child cut records research or implementation, never turnover - the writer refuses the word.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  BRANCH_KINDS,
  CHILD_KINDS,
  KIND_LABELS,
  KIND_NOTES,
  SPAWN_KINDS,
  branchKindFor,
  cutParentChoices,
  inferKindFromBrief,
  isTurnoverBranch,
  kindChoices,
  planCut,
  planTurnoverContainer,
  turnoverChildRefusal,
} from "../lib/branch-kind.js";
import { Jobs } from "../lib/jobs.js";
import { ParentBook } from "../lib/parents.js";
import { planTurnoverCut } from "../lib/project-turnover.js";
import { LOCAL_ONLY_TREE_KINDS, permissionForPush, pushPermissionFor, resolvePushPermissions, treeKindRefusal } from "../lib/push-permissions.js";

const EMAIL = ["kind", "example.invalid"].join(String.fromCharCode(64));
const TURNOVER = "20261112_0900_DMR-44001_the_turnover";
const FIXED_AT = new Date("2026-11-26T18:00:00");

// A real repository, on main, with one commit. The cut reads the checkout's own branch, so this is what a plain
// spawn cuts from - and it is what makes the research and implementation halves real cuts rather than a comparison.
function repo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-branch-kind-"));
  const git = (...args) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=Kind Fixture", "-c", `user.email=${EMAIL}`, "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false", ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Kind Fixture");
  git("config", "user.email", EMAIL);
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  mkdirSync(path.join(dir, "docs"), { recursive: true });
  writeFileSync(path.join(dir, "docs", "seed.txt"), "the parent's own work\n");
  git("add", "-A");
  git("commit", "-qm", "the parent's own work");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, git };
}

function jobsAt(dir) {
  const jobs = new Jobs({
    config: { apiServer: { url: "http://127.0.0.1:1" }, jobsFile: path.join(dir, "logs", "jobs.json"), jobMaxRuntimeSeconds: 60 },
    onEvent: () => {},
    onLog: () => {},
  });
  jobs.parents = new ParentBook({ file: path.join(dir, "logs", "parents.json"), onLog: () => {} });
  return jobs;
}

// The book the rule writes: one JSON object keyed by the tree's tag (or its path when a turnover branch carries no
// tag), each entry naming the parent, the branch, the tree and the kind. Read from disk because that is the record a
// later run sees, not the store in memory.
function parentsBook(dir) {
  const file = path.join(dir, "logs", "branch-parents.json");
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8"));
}

test("1. the turnover tree records turnover, and a child of it records research or implementation", async (t) => {
  const r = repo(t);
  // The container: a tree standing on a turnover branch, cut from main. Its own record is the ONLY turnover record.
  // The branch exists with no worktree (a `git branch`, not a checkout): the container cut is what puts a tree on it.
  r.git("branch", TURNOVER);
  const jobs = jobsAt(r.dir);
  const container = await jobs.cutTurnoverTreeFor({ repoDir: r.dir, project: "demo", branch: TURNOVER, base: "main", mainBranch: "main", key: "task 18" });
  assert.equal(container.ok, true, `the container is cut: ${container.error || ""}`);
  assert.equal(container.reused, false);
  assert.equal(container.parent, "main", "the container is cut from the project's base");
  assert.equal(isTurnoverBranch(TURNOVER), true, "the turnover shape is recognised");
  assert.equal(branchKindFor({ parent: TURNOVER }).kind, null, "a turnover parent names no CHILD kind by itself");
  assert.equal(branchKindFor({ parent: TURNOVER }).container, true, "it names the container");

  // Its children are research or implementation by their brief - the same code brief that used to read "turnover".
  const impl = await jobs.makeWorktree(r.dir, "fix the roll-up in lib/jobs.js", { project: "demo", turnoverBranch: TURNOVER, mainBranch: "main", statedKind: "implementation" });
  assert.equal(impl.parentName, TURNOVER, "the child is cut from the container");
  assert.equal(impl.kind, "implementation", "a code brief is implementation, never turnover");
  const research = await jobs.makeWorktree(r.dir, "explain how the roll-up decides", { project: "demo", turnoverBranch: TURNOVER, mainBranch: "main", statedKind: "research" });
  assert.equal(research.parentName, TURNOVER);
  assert.equal(research.kind, "research", "a question is research, never turnover");

  const book = parentsBook(r.dir);
  assert.ok(book, "the cut wrote branch-parents.json");
  const entries = Object.values(book);
  const kinds = entries.map((rec) => rec.kind).sort();
  assert.deepEqual(kinds, ["implementation", "research", "turnover"], "one container and two children, three kinds");
  const containerRec = entries.find((rec) => rec.branch === TURNOVER);
  assert.ok(containerRec, "the container has its own record");
  assert.equal(containerRec.kind, "turnover", "the container records turnover");
  assert.equal(containerRec.parent, "main", "and the base it was cut from");
  for (const made of [impl, research]) {
    const rec = entries.find((row) => row.branch === made.branch);
    assert.equal(rec.parent, TURNOVER, "each child's parent is the container");
    assert.notEqual(rec.kind, "turnover", "a child of a turnover branch is never turnover");
  }
  // ...and it survives a restart, which is the only reason it is on disk.
  const again = jobsAt(r.dir);
  assert.equal(again.treeKindFor({ tree: container.path, branch: TURNOVER })?.kind, "turnover", "a fresh store reads the container back");
  assert.equal(again.treeKindFor({ tree: impl.path, branch: impl.branch })?.kind, "implementation");
});

test("2. a stated implementation is cut from the branch it named and is never re-pointed; at the root it is refused", async (t) => {
  const r = repo(t);
  const mainSha = r.git("rev-parse", "HEAD");
  r.git("branch", TURNOVER);
  const jobs = jobsAt(r.dir);
  const made = await jobs.makeWorktree(r.dir, "fix the push gate in lib/push-permissions.js", {
    project: "demo",
    title: "fix the push gate in lib/push-permissions.js",
    turnoverKey: "task 186",
    turnoverBranch: TURNOVER,
    statedKind: "implementation",
    mainBranch: "main",
  });
  assert.equal(made.kind, "implementation", "the line's kind is the tree's kind");
  assert.equal(made.container, null, "no container is cut behind the line: the parent it named is the parent it gets");
  assert.equal(made.parentName, TURNOVER, "the child is cut from the turnover branch it named");
  assert.equal(execFileSync("git", ["-C", made.path, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), mainSha, "and starts at that branch's tip");
  const book = parentsBook(r.dir);
  const childRec = Object.values(book).find((rec) => rec.branch === made.branch);
  assert.equal(childRec.kind, "implementation");
  assert.equal(childRec.statedKind, "implementation", "the record says the line stated it");
  assert.equal(childRec.parent, TURNOVER);

  // AN IMPLEMENTATION AT THE ROOT IS THE ONE REFUSED SHAPE, pinned or not.
  await assert.rejects(
    () => jobs.makeWorktree(r.dir, "fix the push gate", { project: "demo", title: "fix the push gate", statedKind: "implementation", mainBranch: "main" }),
    (e) => e.code === "implementation-at-root" && /KIND turnover/.test(e.message) && /turnover branch/.test(e.message),
    "an implementation at the main parent is refused with its two remedies",
  );
});

test("3. a stated turnover cuts the container itself, and the project's policy still asks", async (t) => {
  const r = repo(t);
  const jobs = jobsAt(r.dir);
  const asked = [];
  jobs.turnoverCutFor = (name, key, opts) =>
    planTurnoverCut({ project: { turnoverBranches: [], turnoverPolicy: "ask" }, key: key || "task 7", name: opts?.name || "", at: FIXED_AT, landing: opts?.landing === true });
  jobs.requestTurnoverBranch = async (request) => {
    asked.push(request);
    return { id: "req-7", deadline: null, timeoutSeconds: 300 };
  };
  await assert.rejects(
    () =>
      jobs.makeWorktree(r.dir, "land the permission card", {
        project: "demo",
        title: "land the permission card",
        turnoverKey: "task 7",
        statedKind: "turnover",
        mainBranch: "main",
      }),
    (e) => e.code === "turnover-ask" && e.asked?.kind === "turnover",
    "under `ask` the container waits for the reader, and the ask carries the line's kind",
  );
  assert.equal(asked.length, 1, "the one-per-feature question was raised");
  assert.match(asked[0].branch, /^20261126_1800_landPermissionCard$/, "the container's name is the cut's minute and the ROW's phrase");

  // Under `free` the same cut makes the container at once, and THE TREE IT MADE IS THE CONTAINER.
  const free = jobsAt(r.dir);
  free.turnoverCutFor = (name, key, opts) =>
    planTurnoverCut({ project: { turnoverBranches: [], turnoverPolicy: "free" }, key: key || "task 7", name: opts?.name || "", at: FIXED_AT });
  free.rememberTurnoverFor = async () => {};
  const made = await free.makeWorktree(r.dir, "land the permission card", {
    project: "demo",
    title: "land the permission card",
    turnoverKey: "task 7",
    statedKind: "turnover",
    mainBranch: "main",
  });
  assert.equal(made.kind, "turnover", "the cut records the container's own kind");
  assert.equal(made.branch, made.container.branch, "the tree IS the container, not a child of one");
  assert.equal(made.parentName, "main", "cut from the project's base");
  assert.equal(existsSync(made.path), true, "the container's tree stands");
  assert.equal(execFileSync("git", ["-C", made.path, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(), r.git("rev-parse", "main"), "at the base's tip");
  const rec = Object.values(parentsBook(r.dir) || {}).find((v) => v && v.branch === made.branch);
  assert.equal(rec?.kind, "turnover", "the container's own cut is the one record that may carry turnover");
  assert.equal(rec?.parent, "main");
});

test("4. planCut only validates the stated word: three refusals, and no re-pointing", () => {
  // NO KIND: refused by name, with the three words as the remedies.
  const missing = planCut({ project: "demo", parent: TURNOVER, brief: "fix lib/x.js" });
  assert.equal(missing.cut, false);
  assert.equal(missing.refusal.code, "kind-missing");
  assert.match(missing.refusal.message, /KIND research/);
  assert.deepEqual(missing.refusal.remedies, ["KIND research", "KIND implementation", "KIND turnover"]);
  assert.match(missing.why, /states no KIND/, "the brief is not read: the sentence is about the missing word");

  // A WORD THAT IS NOT ONE OF THE THREE.
  const unknown = planCut({ parent: TURNOVER, kind: "chore" });
  assert.equal(unknown.cut, false);
  assert.equal(unknown.refusal.code, "kind-unknown");
  assert.match(unknown.refusal.message, /chore/);

  // EVERY LEGAL COMBINATION, un-re-pointed: the parent's kind is a picture, not an answer.
  const featured = "20261130_1200_DMR-39015_seam";
  assert.equal(planCut({ parent: featured, kind: "implementation" }).kind, "implementation");
  assert.equal(planCut({ parent: featured, kind: "research" }).kind, "research");
  assert.equal(planCut({ parent: "wtgui/other-tree-abc123", kind: "implementation" }).kind, "implementation", "a nested child may be implementation");
  assert.equal(planCut({ parent: "main", mainBranch: "main", kind: "research" }).root, true, "research may stand at the root");
  assert.equal(planCut({ parent: "main", mainBranch: "main", kind: "turnover" }).kind, "turnover", "turnover is the root container");
  assert.equal(planCut({ parent: "origin/main", mainBranch: "main", kind: "turnover" }).root, true, "origin/main is the root, not a strange branch");
  assert.equal(planCut({ parent: "origin/main", mainBranch: "main", kind: "research" }).kind, "research");

  // THE ROOT REFUSES IMPLEMENTATION, with the two remedies.
  const root = planCut({ project: "demo", parent: "main", mainBranch: "main", kind: "implementation" });
  assert.equal(root.cut, false);
  assert.equal(root.refusal.code, "implementation-at-root");
  assert.match(root.refusal.message, /KIND turnover/);
  assert.match(root.refusal.message, /SPAWN FROM <turnover branch> KIND implementation/);
  assert.deepEqual(root.refusal.remedies, ["KIND turnover", "SPAWN FROM <turnover branch> KIND implementation"]);
  assert.equal(planCut({ project: "demo", parent: "master", kind: "implementation" }).refusal?.code, "implementation-at-root", "master is a root name");
  assert.equal(planCut({ project: "demo", parent: "origin/main", mainBranch: "main", kind: "implementation" }).refusal?.code, "implementation-at-root", "a pinned root is still the root");

  // The container's OWN cut is the only turnover answer the writer accepts.
  const container = planTurnoverContainer({ project: "demo", key: "task 18", parent: "main", mainBranch: "main", branch: TURNOVER });
  assert.equal(container.kind, "turnover");
  assert.equal(container.container, true);
  assert.equal(container.localOnly, false);
  assert.match(container.why, /feature container itself/);

  // A CHILD PRESS THAT STATES TURNOVER IS REFUSED BY NAME. planCut validates the word, and the child route is the one
  // caller that must then say no: the writer refuses turnover on a child (`rememberParent`), so a cut let through here
  // would stand with no kind while its answer claimed one.
  const childTurnover = turnoverChildRefusal({ parent: TURNOVER });
  assert.equal(childTurnover.code, "turnover-child");
  assert.match(childTurnover.message, /never turnover/);
  assert.match(childTurnover.message, /feature CONTAINER/);
  assert.deepEqual(childTurnover.remedies, ["KIND research", "KIND implementation"]);

  // The vocabulary is the three, with a label and a note each; the CHILD dialog offers only the two child kinds.
  assert.deepEqual(BRANCH_KINDS, ["turnover", "research", "implementation"]);
  assert.deepEqual(SPAWN_KINDS, ["research", "implementation", "turnover"]);
  assert.deepEqual(CHILD_KINDS, ["research", "implementation"]);
  assert.deepEqual(kindChoices().map((c) => c.value), CHILD_KINDS, "the dialog offers the two child kinds");
  for (const kind of BRANCH_KINDS) {
    assert.ok(KIND_LABELS[kind], `${kind} has a label`);
    assert.ok(KIND_NOTES[kind], `${kind} has a note`);
  }
  assert.equal(KIND_LABELS.turnover, "turnover tree", "the container's own name, not a child's");

  // THE BACKFILL'S HEURISTIC SURVIVES FOR OLD TREES, and only there.
  assert.equal(inferKindFromBrief("fix lib/x.js"), "implementation");
  assert.equal(inferKindFromBrief("how does the roll-up decide?"), "research");
});

test("5. the parent options preselect the feature's turnover branch, with main still offered", () => {
  const feature = "20261126_1800_TASK-186_fix-the-seam";
  const choices = cutParentChoices({ parent: "main", mainBranch: "main", turnoverBranch: feature });
  assert.equal(choices.length, 2, "a main row has a real choice");
  assert.deepEqual(choices.map((c) => c.branch), [feature, "main"], "the feature's turnover branch first, main second");
  assert.equal(choices[0].preselected, true, "the turnover branch is preselected");
  assert.equal(choices[0].role, "turnover");
  assert.equal(choices[1].preselected, false, "main is offered, not imposed");
  assert.equal(choices[1].role, "main");

  // A project with no turnover branch: main, alone.
  const plain = cutParentChoices({ parent: "main", mainBranch: "main" });
  assert.deepEqual(plain.map((c) => c.branch), ["main"]);
  assert.equal(plain[0].preselected, true);

  // A row already on the container cuts from it, with no alternative.
  const onTurnover = cutParentChoices({ parent: feature, mainBranch: "main", turnoverBranch: feature });
  assert.deepEqual(onTurnover.map((c) => c.branch), [feature]);
  assert.equal(onTurnover[0].role, "turnover");

  // A nested row cuts from its own branch, alone.
  const nested = cutParentChoices({ parent: "wtgui/fix-the-guard-abc123", mainBranch: "main", turnoverBranch: feature });
  assert.deepEqual(nested.map((c) => c.branch), ["wtgui/fix-the-guard-abc123"]);
  assert.equal(nested[0].role, "nested");
});

test("6. a push from a local-only tree is refused where the panel is asked, naming the tree and the kind, and no card is offered", () => {
  // A directory that looks like a tree on this machine, built at run time so the file states no absolute path.
  const tree = path.resolve(process.cwd(), "demo", ".worktrees", "fix-the-guard-19d782");
  const refusal = treeKindRefusal({ tree, kind: "research" });
  assert.ok(refusal, "a local-only kind earns a refusal");
  assert.match(refusal, /fix-the-guard-19d782/, "the refusal names the tree");
  assert.match(refusal, /research/, "the refusal names the kind");
  assert.match(refusal, /only a turnover tree/, "and the rule it breaks");
  assert.match(refusal, /a push or a landing/, "the same refusal covers a landing as well as a push");
  assert.match(refusal, /refused by name/, "and says it is a refusal");
  assert.match(refusal, /no permission card is offered/, "with no card");
  assert.ok(treeKindRefusal({ tree, kind: "implementation" }), "implementation is local only too");

  // Where the control would ASK - the only place the panel is actually consulted - a local-only kind is a REFUSAL.
  const asking = resolvePushPermissions({ name: "demo" }, {});
  assert.equal(asking.newBranches, "always-ask", "the default control asks");
  assert.equal(
    permissionForPush(asking, { branch: "wtgui/fix-the-guard-19d782", isNew: true, tree, kind: "research" }),
    "refuse",
    "where the control would ask, a research tree is refused by name",
  );
  assert.equal(
    permissionForPush(asking, { branch: "wtgui/fix-the-guard-19d782", isNew: true, tree, kind: "implementation" }),
    "refuse",
    "implementation refuses the same way",
  );
  const answer = pushPermissionFor(asking, { branch: "wtgui/fix-the-guard-19d782", isNew: true, tree, kind: "research" });
  assert.equal(answer.permission, "refuse", "the answer carries the decision");
  assert.match(answer.reason || "", /fix-the-guard-19d782/, "the answer carries the tree");
  assert.match(answer.reason || "", /research/, "the answer carries the kind");
  assert.doesNotMatch(answer.reason || "", /parks on/, "and never promises a card");

  // An ALLOW-ALL control is the reader's standing answer, not a grant: the guard never asks the panel, so the panel's
  // kind gate cannot refuse it. This is the shape a wtgui/* landing tree pushes under in this project.
  const allowing = resolvePushPermissions({ name: "demo", pushNewBranches: "allow-all", pushExistingBranches: "allow-all" }, {});
  assert.equal(permissionForPush(allowing, { branch: "wtgui/fix-the-guard-19d782", isNew: true }), "allow", "without a kind the controls allow it");
  assert.equal(
    permissionForPush(allowing, { branch: "wtgui/fix-the-guard-19d782", isNew: true, tree, kind: "research" }),
    "allow",
    "an allow-all control still lets a research tree push - no grant is involved",
  );

  // A turnover tree is the container, not local only, so its push meets the ordinary controls.
  assert.equal(treeKindRefusal({ tree, kind: "turnover" }), null, "a turnover tree earns no refusal by its kind");
  assert.equal(permissionForPush(allowing, { branch: TURNOVER, isNew: true, tree, kind: "turnover" }), "allow");
  // A PANEL PRE-LIFT is the cut's own answer, not the reader's grant, so it does not lift the refusal.
  const pre = treeKindRefusal({ tree, kind: "implementation", lifted: true, preLiftedBy: "row 861" });
  assert.ok(pre, "a pre-lifted implementation is still refused where the panel is asked");
  assert.match(pre, /row 861/, "the pre-lift is named");
  assert.match(pre, /pre-lift is not the reader's grant/, "and told apart from the reader's answer");
  assert.equal(permissionForPush(asking, { branch: "wtgui/fix-the-guard-19d782", isNew: true, tree, kind: "implementation", lifted: true, preLiftedBy: "row 861" }), "refuse");
  // The reader's own lift (no preLiftedBy) IS the grant.
  assert.equal(treeKindRefusal({ tree, kind: "implementation", lifted: true }), null, "a reader-lifted tree earns no refusal");
});

test("7. the reader's own lift is the one grant; a panel pre-lift is not, and never still refuses outright", async (t) => {
  const r = repo(t);
  r.git("branch", TURNOVER);
  const jobs = jobsAt(r.dir);
  const made = await jobs.makeWorktree(r.dir, "fix the guard in lib/push-guard.js", { turnoverBranch: TURNOVER, statedKind: "implementation" });
  const tree = made.path;
  const asking = resolvePushPermissions({ name: "demo" }, {});
  const allowing = resolvePushPermissions({ name: "demo", pushNewBranches: "allow-all", pushExistingBranches: "allow-all" }, {});

  assert.equal(permissionForPush(asking, { branch: made.branch, isNew: true, tree, kind: "implementation" }), "refuse", "refused where the control would ask");

  const lifted = await jobs.liftKind({ tree, branch: made.branch });
  assert.equal(lifted?.lifted, true, "the lift is written on the tree's own record");
  assert.equal(lifted?.kind, "implementation", "lifting does not rewrite the kind");
  assert.equal(lifted?.preLiftedBy, undefined, "a person's lift writes no preLiftedBy");
  assert.equal(jobsAt(r.dir).treeKindFor({ tree, branch: made.branch })?.lifted, true, "the lift survives a restart");

  const rec = jobs.treeKindFor({ tree, branch: made.branch });
  assert.equal(
    permissionForPush(asking, { branch: made.branch, isNew: true, tree, kind: rec.kind, lifted: rec.lifted, preLiftedBy: rec.preLiftedBy }),
    "ask",
    "the reader's own lift makes it meet the ordinary controls, which ask here",
  );
  assert.equal(
    permissionForPush(allowing, { branch: made.branch, isNew: true, tree, kind: rec.kind, lifted: rec.lifted, preLiftedBy: rec.preLiftedBy }),
    "allow",
    "and under an allow-all control it goes through",
  );
  assert.equal(treeKindRefusal({ tree, kind: "implementation", lifted: true }), null, "a reader-lifted tree earns no refusal");

  // A PANEL PRE-LIFT is not the reader's grant: the record is lifted, but preLiftedBy names the cut's own line, and the
  // refusal stands. This is the shape the three worktreeLayer children carry.
  await jobs.rememberParent(tree, made.branch, TURNOVER, { kind: "implementation", localOnly: true, lifted: true, preLiftedBy: "row 861", container: false });
  const pre = jobs.treeKindFor({ tree, branch: made.branch });
  assert.equal(pre.preLiftedBy, "row 861");
  assert.equal(
    permissionForPush(asking, { branch: made.branch, isNew: true, tree, kind: pre.kind, lifted: pre.lifted, preLiftedBy: pre.preLiftedBy }),
    "refuse",
    "a pre-lifted implementation is still refused where the panel is asked",
  );

  const never = resolvePushPermissions({ name: "demo", pushNewBranches: "never", pushExistingBranches: "never" }, {});
  assert.equal(permissionForPush(never, { branch: "wtgui/x-19d782", isNew: true, tree, kind: "research" }), "refuse", "never beats the refusal");
  const refusal = pushPermissionFor(never, { branch: "wtgui/x-19d782", isNew: true, tree, kind: "research" });
  assert.equal(refusal.permission, "refuse");
  assert.match(refusal.reason || "", /never/, "the refusal names the control");
  assert.doesNotMatch(refusal.reason || "", /permission card is offered/, "and offers no card");
});

// 8. THE ROW'S KIND CELL, evaluated from the page's own source: all three letters, the container named as the
// container, BOTH local kinds drawn as the button that lifts them, a READER-LIFTED one drawn as T (the one grant that
// makes it behave as a turnover tree), and a PANEL PRE-LIFTED one keeping its own letter. The page cannot be imported
// (it is a classic script), so the region between KIND_MARK and the turnover mark is evaluated with the two helpers it
// calls.
test("8. the Kind column names the container, the local kinds, the reader's lift, and a pre-lifted child's own letter", () => {
  const src = readFileSync(path.resolve("public", "board", "project-row.js"), "utf8");
  const start = src.indexOf("const KIND_MARK =");
  // The region ends where the kind column ends. It used to be the turnover mark's comment; that mark is gone (row 1172),
  // so the cut is at the comment that records its removal.
  const end = src.indexOf("// THE TURNOVER MARK IS GONE", start);
  assert.ok(start > 0 && end > start, "the kind-mark region is in public/board/project-row.js");
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  const keyOf = (project, tree) => `${project}::${tree}`;
  const kindMarkHtml = new Function("esc", "keyOf", `${src.slice(start, end)}; return kindMarkHtml;`)(esc, keyOf);

  const container = kindMarkHtml({ branchKind: "turnover", project: "demo", path: "/w/t", branchKindParent: "main" });
  assert.match(container, />T</);
  assert.doesNotMatch(container, /data-kind-lift/, "the container has a destination already and no lift");
  assert.match(container, /kind-turnover/);
  assert.match(container, /turnover tree/, "T is called a turnover tree, not a child");
  assert.match(container, /feature container/, "and the tooltip says what it is");
  assert.match(container, /research and implementation trees are cut from it/, "and where its children come from");

  for (const kind of ["research", "implementation"]) {
    const letter = kind === "research" ? "R" : "I";
    const unlifted = kindMarkHtml({ branchKind: kind, project: "demo", path: `/w/${kind}`, branchKindParent: TURNOVER });
    assert.match(unlifted, new RegExp(`>${letter}<`), `${kind} draws its own letter`);
    assert.match(unlifted, /<button[^>]*data-kind-lift="demo::\/w\//, `${kind} is the button that lifts it`);
    assert.match(unlifted, /local only - press to lift/, "and says what pressing does");
    assert.match(unlifted, /refused by name/, "a local-only tree's push is refused, not parked");
    assert.match(unlifted, /only a turnover tree may be granted one/, "and the rule is named");

    // THE READER'S OWN LIFT is the one grant: no preLiftedBy, and the cell reads T with the kind it was in its tooltip.
    const lifted = kindMarkHtml({ branchKind: kind, branchKindLifted: true, project: "demo", path: `/w/${kind}`, branchKindParent: TURNOVER });
    assert.match(lifted, />T</, `${kind} lifted by the reader reads T, the kind it behaves as`);
    assert.match(lifted, /kind-turnover/, "in the turnover chip, not its old letter");
    assert.doesNotMatch(lifted, new RegExp(`kind-${kind}`), "with the recorded kind no longer drawn");
    assert.match(lifted, /is-lifted/, "and the lifted ink still separates it from a recorded T");
    const was = kind === "research" ? "a research tree" : "an implementation tree";
    assert.match(lifted, new RegExp(`was ${was}, lifted by the reader`), "the tooltip names the kind the record keeps");
    assert.doesNotMatch(lifted, /data-kind-lift/, "and no second lift");

    // A PANEL PRE-LIFT is not that grant: the row keeps its own letter, and the tooltip says why.
    const pre = kindMarkHtml({ branchKind: kind, branchKindLifted: true, branchKindPreLiftedBy: "row 861", project: "demo", path: `/w/${kind}`, branchKindParent: TURNOVER });
    assert.match(pre, new RegExp(`>${letter}<`), `${kind} pre-lifted by a SPAWN keeps its own letter`);
    assert.match(pre, new RegExp(`kind-${kind}`), "in its own chip");
    assert.doesNotMatch(pre, />T</, "never in the turnover chip");
    assert.match(pre, /row 861/, "the pre-lift is named");
    assert.match(pre, /pre-lift is not the reader's grant/, "and told apart from the reader's answer");
    assert.match(pre, /<button[^>]*data-kind-lift=/, "a person may still lift it");
  }

  // THE THREE WORKTREELAYER CHILDREN, from the board's own book: implementation, pre-lifted by their SPAWN rows. They
  // are children of the registered turnover branch 20261130_2040_worktreeLayerTests, and each must read I, not T.
  const CHILDREN = [
    { branch: "wtgui/worktreeCensus-e93424", path: ".worktrees/worktreeCensus-e93424", pre: "row 861" },
    { branch: "wtgui/worktreeLayerFixes-679eab", path: ".worktrees/worktreeLayerFixes-679eab", pre: "row 860" },
    { branch: "wtgui/worktreeLayerTests-ac5eff", path: ".worktrees/worktreeLayerTests-ac5eff", pre: "row 853" },
  ];
  for (const child of CHILDREN) {
    const cell = kindMarkHtml({
      branch: child.branch,
      path: child.path,
      project: "agent-worktree-gui",
      branchKind: "implementation",
      branchKindLabel: "implementation tree",
      branchKindLifted: true,
      branchKindPreLiftedBy: child.pre,
      branchKindParent: "20261130_2040_worktreeLayerTests",
    });
    assert.match(cell, />I</, `${child.branch} renders I, not T`);
    assert.doesNotMatch(cell, />T</, "a pre-lifted implementation is not a turnover tree");
    assert.match(cell, /kind-implementation/, "in the implementation chip");
  }
  assert.match(
    kindMarkHtml({ branchKind: "implementation", project: "demo", path: "/w/i", branchKindParent: TURNOVER }),
    /merges into its turnover branch/,
    "the implementation tooltip says where the work goes",
  );
  // NO BLANK CELL (row 570): a tree with no recorded kind says unknown and why, and never invents a letter.
  const unknown = kindMarkHtml({ branchKind: "", project: "demo", path: "/w/x", branch: "wtgui/old-tree-abc123" });
  assert.match(unknown, /class="kind-mark kind-unknown"/, "an unclassified tree draws the unknown chip");
  assert.match(unknown, />\?</, "the mark is a question mark, the column's word for it");
  assert.match(unknown, /aria-label="kind unknown"/, "and a screen reader is told the word");
  assert.match(unknown, /no kind for it, or the tree was cut before kinds were recorded/, "the reason names the missing record");
  assert.match(unknown, /wtgui\/old-tree-abc123 is not one of the project's turnover branches/, "and the second fact that makes it unknown");
  assert.match(unknown, /cannot say research or implementation without inventing one/, "the chart refuses to guess between R and I");
  assert.doesNotMatch(unknown, /kind-research|kind-implementation|data-kind-lift/, "an unknown tree is not a classified one");
  const branchless = kindMarkHtml({ branchKind: "", project: "demo", path: "/w/y", branch: "" });
  assert.match(branchless, /kind-unknown/, "a row with no branch is still answered, not blank");
  assert.match(branchless, /carries no branch and no kind record/, "with the reason its case earns");
  assert.notEqual(kindMarkHtml({ branchKind: "bogus", project: "demo", path: "/w/z", branch: "x" }), "", "an unknown kind string is unknown, not blank");
});

// ---- 9. the phrase (row 796): the directory and the branch carry the SAME name ------------------------------------
test("9. a tree cut with a phrase is named for it, and a child of a turnover inherits the family's phrase", async (t) => {
  const r = repo(t);
  const jobs = jobsAt(r.dir);
  // A SPAWN's phrase names the tree: the directory is <phrase>-<tag> and the branch is wtgui/<phrase>-<tag>, with the
  // same phrase on both halves - a directory and a branch that disagree is the drift this name exists to prevent.
  const made = await jobs.makeWorktree(r.dir, "a brief that says nothing about the name", { project: "demo", phrase: "menuSsoToggle", statedKind: "research", mainBranch: "main" });
  const dir = path.basename(made.path);
  assert.match(dir, /^menuSsoToggle-[0-9a-f]{6}$/, "the directory is <phrase>-<tag>");
  assert.equal(made.branch, `wtgui/${dir}`, "the branch is wtgui/<phrase>-<tag> - the same phrase, one tag");
  assert.equal(existsSync(made.path), true, "the tree stands where the name says");

  // A child of a turnover INHERITS the parent's phrase: its own brief says nothing about the family, and the branch it
  // is cut from is the name it takes.
  r.git("branch", "20261129_1430_DMR-39015_menuSsoToggle");
  const child = await jobs.makeWorktree(r.dir, "read the notes and answer the question", {
    project: "demo",
    from: "20261129_1430_DMR-39015_menuSsoToggle",
    statedKind: "research",
    mainBranch: "main",
  });
  assert.match(path.basename(child.path), /^menuSsoToggle-[0-9a-f]{6}$/, "the child's directory carries the parent's phrase");
  assert.equal(child.branch, `wtgui/${path.basename(child.path)}`, "and so does its branch");
  assert.equal(child.parentName, "20261129_1430_DMR-39015_menuSsoToggle", "the child is cut from the turnover, not from main");
});

// ---- 10. the writer: a child cut stores only research or implementation ------------------------------------------
// The six `wtgui/` branches stamped turnover in one board's book are the defect this pins: a cut whose parent was a
// turnover branch recorded `turnover` itself, so a child read as the feature container it was cut from. The writer now
// refuses that word for every cut that is not the container's own, and says why in `kindReason`.
test("10. a child cut records research or implementation, never turnover - the writer refuses the word", async (t) => {
  const r = repo(t);
  const jobs = jobsAt(r.dir);
  const tree = path.join(r.dir, ".worktrees", "child-abc123");
  const branch = "wtgui/child-abc123";
  await jobs.rememberParent(tree, branch, TURNOVER, { kind: "turnover", by: "kind writer test", container: false });
  let rec = jobs.treeKindFor({ tree, branch });
  assert.ok(!rec?.kind, "a child cut does not store turnover");
  assert.match(rec?.kindReason || "", /only research or implementation/, "and the record says why the kind was not written");
  // With the cut's own child kind beside it, that kind is what survives; turnover is simply not a word a child records.
  await jobs.rememberParent(tree, branch, TURNOVER, { kind: "turnover", inferredKind: "research", by: "kind writer test", container: false });
  rec = jobs.treeKindFor({ tree, branch });
  assert.equal(rec?.kind, "research", "the derivation beside the refused word is kept");
  assert.equal(rec?.inferredKind, "research");
  // The CONTAINER's own cut is the one place turnover is a kind a record may carry.
  r.git("branch", TURNOVER);
  const container = await jobs.cutTurnoverTreeFor({ repoDir: r.dir, project: "demo", branch: TURNOVER, base: "main", mainBranch: "main", key: "task 18" });
  assert.equal(container.ok, true, container.error || "");
  const containerRec = Object.values(parentsBook(r.dir) || {}).find((v) => v && v.branch === TURNOVER);
  assert.equal(containerRec?.kind, "turnover", "the feature container's own cut records turnover");
  // And a real child cut records research or implementation, never turnover (the same code path test 1 cuts on).
  const child = await jobs.makeWorktree(r.dir, "explain how the roll-up decides", { project: "demo", turnoverBranch: TURNOVER, statedKind: "research", mainBranch: "main" });
  assert.equal(child.kind, "research");
  const childRec = Object.values(parentsBook(r.dir) || {}).find((v) => v && v.branch === child.branch);
  assert.equal(childRec?.kind, "research", "the child's record is research, not turnover");
});
