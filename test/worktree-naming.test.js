// A tree's name is static for life, with exactly one rename allowed and only right after the tree is cut.
//
//   node --test test/worktree-naming.test.js
//
// Two halves, because the rule lives in two places:
//
//   * lib/tree-names.js + lib/worktree-naming.js directly — the decisions, with no git in them: a tree the panel
//     FOUND is seeded and never renamed by a later run (whatever that run's own `existing` flag says); a tree the
//     panel CUT is renamed exactly once, on the first title, even when a done and a failed event land on one tick;
//   * a real panel (tools/panel-testkit.mjs) over a throwaway repo — the halves that are git: the boot backfill
//     writing down the trees that were already there, a reader's rename settling the record, and the 409 a taken
//     directory earns without moving anything.
//
// Nothing here touches the live panel or the live fleet: its own temp repo, its own config, its own logs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

import { TreeNames, autoNameRefusal, describeNaming, namingState, tagOf, treeKey } from "../lib/tree-names.js";
import { WorktreeNaming, settleRefusal, titlePromise } from "../lib/worktree-naming.js";
import { boot, git, post, stopBootedPanels } from "../tools/panel-testkit.mjs";

// One file-level hook, registered once and never per test: boot()'s registry, swept after the last test.
after(stopBootedPanels);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
async function waitFor(fn, { timeoutMs = 30_000, stepMs = 200, what = "condition" } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    let got = false;
    try {
      got = await fn();
    } catch {
      got = false;
    }
    if (got) return true;
    if (Date.now() > until) throw new Error(`timed out after ${timeoutMs}ms waiting for ${what}`);
    await sleep(stepMs);
  }
}

// THE BOOT BACKFILL'S SUMMARY IS AN EVENT, AND IT IS THE LAST ONE. `seedTreeName` writes the ledger and logs
// its own line inside the pass, tree by tree (server.js); this one sentence is written once, after the last
// lane has returned. A wait on the ledger is therefore a wait on the EARLIER of the two, and the assertions
// below are about the later one: under a batch the sentence can still be inside the pass or on the pipe when
// the assertion runs, so the test used to assert on it before it was written (queue row 1323). Wait for the
// sentence itself, which is the event the assertion is about.
//
// TWO SENTENCES ARE HONEST, and both say the same thing: the fleet this pass found is written down. The pass
// either wrote N records itself, or it found them already on record because the discovery scan (which calls
// the same `seedTreeName` for every worktree a listing turns up) listed the project first. The second is not a
// defect - the record it would have written is byte for byte the one that is there, `seeded` by the panel
// under the name it was found with - so which pass won that race must not decide this test.
const BOOT_REPORT = /tree-names: (\d+) tree\(s\) (?:had no record and now do|on record, nothing to seed at boot)/;
async function bootReport() {
  await waitFor(() => BOOT_REPORT.test(panel.log()), {
    timeoutMs: 30_000,
    what: "the boot backfill's summary line",
  });
  return BOOT_REPORT.exec(panel.log());
}

// A ledger of its own per test: a temp directory, no shared file, no state from a previous case.
function freshLedger() {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-names-"));
  return { dir, ledger: new TreeNames({ file: path.join(dir, "tree-names.json") }) };
}

// The policy with a fake rename: everything WorktreeNaming asks of the panel, answered from the test.
function namingHarness({ ledger, project = { name: "demo", path: "/repo/demo" }, title = "Fix the delete button", busy = false, rename = null, ready = null }) {
  const calls = [];
  const naming = new WorktreeNaming({
    ledger,
    projectForPath: () => project,
    titleFor: (job) => job.title ?? title,
    isBusy: () => busy,
    rename: async (args) => {
      calls.push(args);
      return rename ? rename(args) : { ok: true, moved: true };
    },
    log: () => {},
    ready,
  });
  return { naming, calls };
}

// =============================================================================================
// the decisions
// =============================================================================================
test("a tree cut with a phrase is named for good: a settled session title never renames it (row 796)", async () => {
  const { ledger } = freshLedger();
  const tree = "/repo/demo/.worktrees/menuSsoToggle-4b5c6d";
  const key = treeKey({ project: "demo", path: tree });
  // The cut recorded the phrase - the one moment it is known. The record is a CUT record, so the old rule would have
  // let the next settled title take the name.
  ledger.claimCut(key, { name: "menuSsoToggle-4b5c6d", cutRun: "run-cut", tag: "4b5c6d", by: "run run-cut (t)", at: new Date().toISOString(), phrase: "menuSsoToggle", phrased: true });
  assert.equal(namingState(ledger.get(key)), "cut", "the tree is still waiting for a name in the ledger's terms");
  const refusal = autoNameRefusal(ledger.get(key), "run-cut");
  assert.match(refusal, /cut with the phrase `menuSsoToggle`/, "and the automatic half is refused BY the phrase");

  // A settled run with a title that describes the work: the path asks, and the rename is never called.
  const { naming, calls } = namingHarness({ ledger, title: "Fix the delete button" });
  const out = await naming.consider({ id: "run-cut", thread: "t", worktreePath: tree, status: "done", title: "Fix the delete button" });
  assert.equal(calls.length, 0, "no rename was attempted");
  assert.match(out.skipped, /cut with the phrase/, "and the skip says why");

  // A LEGACY tree keeps its behaviour: a cut with no phrase is still renamed once, by its settled title.
  const legacyTree = "/repo/demo/.worktrees/land-the-export-7a8b9c";
  const legacyKey = treeKey({ project: "demo", path: legacyTree });
  ledger.claimCut(legacyKey, { name: "land-the-export-7a8b9c", cutRun: "run-legacy", tag: "7a8b9c", by: "run run-legacy (t)", at: new Date().toISOString() });
  assert.equal(autoNameRefusal(ledger.get(legacyKey), "run-legacy"), null, "a legacy cut still has its one name to give");
  const again = namingHarness({ ledger, title: "Fix the export button" });
  const renamed = await again.naming.consider({ id: "run-legacy", thread: "t2", worktreePath: legacyTree, status: "done", title: "Fix the export button" });
  assert.equal(again.calls.length, 1, "the legacy tree is renamed as it always was");
  assert.equal(renamed.ok, true);
});

test("a name already taken spends the automatic half's one chance instead of retrying it", async () => {
  const { ledger } = freshLedger();
  const tree = "/repo/demo/.worktrees/land-the-export-4b5c6d";
  const key = treeKey({ project: "demo", path: tree });
  ledger.claimCut(key, { name: "land-the-export-4b5c6d", cutRun: "run-cut", tag: "4b5c6d", by: "run run-cut (t)", at: new Date().toISOString() });
  assert.equal(namingState(ledger.get(key)), "cut");

  // Exactly what renameWorktree writes when the directory it would move the tree to is already there: the tree
  // keeps its first name and the record is settled, so the name is not re-derived on the next event.
  ledger.settle(key, {
    name: "land-the-export-4b5c6d",
    dir: "land-the-export-4b5c6d",
    by: "the panel",
    how: "left under its first name — fix-the-export-4b5c6d was already taken",
    collision: true,
    moved: false,
  });
  const rec = ledger.get(key);
  assert.equal(rec.collision, true);
  assert.equal(namingState(rec), "named", "a collision is a settled name, not an open one");
  assert.match(autoNameRefusal(rec, "run-cut"), /already named by the panel/);

  const { naming, calls } = namingHarness({ ledger });
  await naming.consider({ id: "run-cut", thread: "t", worktreePath: tree, status: "done", title: "A name it cannot have" });
  assert.equal(calls.length, 0, "and nothing offers it another name, so the taken target is not tried again");
});

test("a seeded tree cannot be renamed by a later run, even one that says it cut it", async () => {
  const { ledger } = freshLedger();
  const tree = "/repo/demo/.worktrees/build-a-project-steward-667552";
  const key = treeKey({ project: "demo", path: tree });
  const seeded = ledger.seed(key, {
    name: "build-a-project-steward-667552",
    dir: "build-a-project-steward-667552",
    branch: "wtgui/build-a-project-steward-667552",
    tag: "667552",
    by: "the panel",
    how: "seeded — this tree was already here the first time the panel listed it",
    at: new Date().toISOString(),
  });

  assert.equal(namingState(seeded), "named", "a seeded tree is named from the moment it is recorded");
  assert.match(autoNameRefusal(seeded, "run-later"), /already named by the panel/);

  const { naming, calls } = namingHarness({ ledger });
  // `existing: false` is the job's own claim that its run cut the tree — the flag that used to be the only guard.
  // It is deliberately wrong here: the ledger, not the flag, decides.
  const out = await naming.consider({
    id: "run-later",
    thread: "thread-later",
    worktreePath: tree,
    status: "done",
    existing: false,
    title: "A brand new name the tree must not take",
  });
  assert.equal(calls.length, 0, "no rename was attempted");
  assert.match(out.skipped, /already named/);
  assert.equal(ledger.get(key).name, "build-a-project-steward-667552", "the record still says the name it was found with");
  assert.equal(ledger.get(key).seeded, true, "seed() is what wrote it, and nothing overwrote it");
});

test("a freshly cut tree is named when its first run settles, and never while the run is still going", async () => {
  const { ledger } = freshLedger();
  const tree = "/repo/demo/.worktrees/land-every-piece-of-unla-adc74e";
  const key = treeKey({ project: "demo", path: tree });
  ledger.claimCut(key, {
    name: "land-every-piece-of-unla-adc74e",
    dir: "land-every-piece-of-unla-adc74e",
    branch: "wtgui/land-every-piece-of-unla-adc74e",
    tag: "adc74e",
    by: "run run-cut (thread-cut)",
    how: "cut by this panel",
    at: new Date().toISOString(),
    cutRun: "run-cut",
    cutThread: "thread-cut",
  });
  assert.equal(namingState(ledger.get(key)), "cut");
  // A tree waiting for its name must not read as a named one anywhere: the ledger's own predicate and the
  // sentence the row's tooltip shows both say it is still to come.
  assert.equal(ledger.isNamed(key), false, "a cut tree has no name yet");
  assert.match(describeNaming(ledger.get(key)), /still to come/);

  let renames = 0;
  const { naming, calls } = namingHarness({
    ledger,
    rename: async () => {
      renames += 1;
      await sleep(25); // the git work takes a moment; a second event lands inside it
      ledger.settle(key, {
        name: "fix-delete-worktree-button-adc74e",
        dir: "fix-delete-worktree-button-adc74e",
        branch: "wtgui/fix-delete-worktree-button-adc74e",
        tag: "adc74e",
        by: "run run-cut (thread-cut)",
        how: "Hermes named the session",
        at: new Date().toISOString(),
        moved: true,
      });
      return { ok: true, moved: true };
    },
  });

  // A RUNNING run's title is not a name yet: the tree was moved under a live turn by exactly this, and the turn's
  // own record and the reader's path went with it (the panel's dogfood run). Nothing may move until the run ends.
  const base = { id: "run-cut", thread: "thread-cut", worktreePath: tree, title: "Fix delete worktree button" };
  const live = await naming.consider({ ...base, status: "running" });
  assert.equal(renames, 0, "a live run's title moves nothing");
  assert.equal(calls.length, 0);
  assert.match(live.skipped, /still going/, "and the skip says why");
  assert.equal(namingState(ledger.get(key)), "cut", "the tree is still waiting for its name");
  // The same title, offered by the event that settles the run — and the SECOND settled event of that same tick
  // lands inside the first rename's git work, so the in-flight guard has to hold as it always did.
  const [a, b] = await Promise.all([
    naming.consider({ ...base, status: "done" }),
    naming.consider({ ...base, status: "failed" }),
  ]);
  assert.equal(renames, 1, "one title, one rename — the second settled event on the same tick changed nothing");
  assert.ok(a || b, "at least one attempt ran");
  assert.equal(calls.length, 1);
  assert.equal(ledger.get(key).name, "fix-delete-worktree-button-adc74e");
  assert.equal(namingState(ledger.get(key)), "named");
  assert.equal(ledger.isNamed(key), true, "and once it lands the tree is named");
  assert.match(describeNaming(ledger.get(key)), /^named by run run-cut/);

  // Every later event of the same run, and every later run into the tree, leaves it alone.
  await naming.consider({ ...base, status: "failed" });
  await naming.consider({ ...base, status: "cancelled" });
  await naming.consider({ ...base, id: "run-other", thread: "thread-other", status: "done", title: "Something else" });
  assert.equal(renames, 1, "no second rename for this tree, whatever arrives");
});

test("a run that did not cut the tree cannot name it, even before the cut run has", async () => {
  const { ledger } = freshLedger();
  const tree = "/repo/demo/.worktrees/shared-tree-1a2b3c";
  const key = treeKey({ project: "demo", path: tree });
  ledger.claimCut(key, { name: "shared-tree-1a2b3c", cutRun: "run-cut", tag: "1a2b3c", by: "run run-cut (t)", at: new Date().toISOString() });

  const { naming, calls } = namingHarness({ ledger });
  await naming.consider({ id: "run-second", thread: "t2", worktreePath: tree, status: "done", title: "Second run's title" });
  assert.equal(calls.length, 0, "the second run's title was not used");
  // The cut run itself still may, so the refusal is about the run, not about the tree being frozen too early.
  await naming.consider({ id: "run-cut", thread: "t", worktreePath: tree, status: "done", title: "The cut run's title" });
  assert.equal(calls.length, 1, "the run that cut it still gets its one name");
});

test("a tree nobody recorded is never renamed, and nothing is decided before the boot seeding lands", async () => {
  const { ledger } = freshLedger();
  const unknown = "/repo/demo/.worktrees/unknown-tree-9f9f9f";
  const { naming, calls } = namingHarness({ ledger });

  // The shape a pre-ledger tree had: NO entry at all. It reads as "unnamed" to every rule that asks the ledger
  // only "is there a record?", so the policy refuses it — the name it has is the name it keeps.
  await naming.consider({ id: "run-old", thread: "t", worktreePath: unknown, status: "done", title: "Old run's title" });
  assert.equal(calls.length, 0);
  assert.match(autoNameRefusal(ledger.get(treeKey({ project: "demo", path: unknown })), "run-old"), /no cut record/);

  // And a tree that IS this run's to name is still not decided before the backfill has had its say: the first
  // event of a restored run can arrive while `git worktree list` is still walking the fleet.
  const cut = "/repo/demo/.worktrees/fresh-tree-2c3d4e";
  const cutKey = treeKey({ project: "demo", path: cut });
  ledger.claimCut(cutKey, { name: "fresh-tree-2c3d4e", cutRun: "run-cut", tag: "2c3d4e", by: "run run-cut (t)", at: new Date().toISOString() });
  let release = null;
  const gate = new Promise((r) => (release = r));
  const gated = namingHarness({ ledger, ready: gate, title: "The title of the first turn" });
  const pending = gated.naming.consider({ id: "run-cut", thread: "t", worktreePath: cut, status: "done", title: "The title of the first turn" });
  await sleep(30);
  assert.equal(gated.calls.length, 0, "nothing is attempted while the boot seeding is still running");
  release();
  await pending;
  assert.equal(gated.calls.length, 1, "and the attempt lands as soon as it has");
});

test("a title that promises a PR, a commit or a merge never names the tree — and never spends its one name", async () => {
  const { ledger } = freshLedger();
  const tree = "/repo/demo/.worktrees/work-only-inside-c-users-9791a7";
  const key = treeKey({ project: "demo", path: tree });
  ledger.claimCut(key, {
    name: "work-only-inside-c-users-9791a7",
    dir: "work-only-inside-c-users-9791a7",
    branch: "wtgui/work-only-inside-c-users-9791a7",
    tag: "9791a7",
    by: "run run-cut (thread-cut)",
    how: "cut by this panel — its one name is the run's to give",
    at: new Date().toISOString(),
    cutRun: "run-cut",
    thread: "thread-cut",
  });
  const { naming, calls } = namingHarness({ ledger });
  const base = { id: "run-cut", thread: "thread-cut", worktreePath: tree, status: "done" };
  // The exact title the panel's own dogfood run was renamed to. That run changed nothing, so there was no commit
  // and no PR — the sentence described work that never happened, and the tree wore it anyway.
  const out = await naming.consider({ ...base, title: "Commit notes.txt and open PR" });
  assert.equal(calls.length, 0, "nothing was renamed");
  assert.match(out.skipped, /promises work that has not been done/, "and the refusal says what is wrong with it");
  assert.match(out.skipped, /open PR/, "quoting the clause that made the promise");
  const rec = ledger.get(key);
  assert.equal(namingState(rec), "cut", "the tree is still the cut run's to name — the one name was not spent");
  assert.equal(rec.offered.title, "Commit notes.txt and open PR", "the title was recorded beside the record");
  assert.match(rec.offered.why, /promises work/);
  assert.match(describeNaming(rec), /“Commit notes\.txt and open PR” was offered and declined/, "and the row can say so");
  assert.equal(ledger.isNamed(key), false, "a declined offer is not a name anyone may read back");

  // The run's later turn writes a title that describes what the tree now holds. THAT may name it — the refusal
  // above cost the tree nothing.
  await naming.consider({ ...base, status: "done", title: "Retention sweep for the job store" });
  assert.equal(calls.length, 1, "a settled title that describes the work still names the tree");
  assert.equal(calls[0].name, "Retention sweep for the job store");
});

test("a title is refused for the deliverable it PROMISES, not for the one it merely describes", () => {
  // Promises: an action clause whose object is a commit, a push, a PR, a merge, a landing, a deploy, a release.
  for (const title of [
    "Commit notes.txt and open PR",
    "Push the branch and open a pull request",
    "Land unmerged work onto main via PR",
    "Merge #12",
    "Commit notes.txt",
    "Open PR for the rename",
    "Build and deploy Menu OAuth2 WAR",
    "Will open a PR when the tests pass",
  ]) {
    assert.notEqual(titlePromise(title), "", `“${title}” promises work and must not name a tree`);
  }
  // Describes: a deliverable is mentioned, but the clause's verb is about the work itself.
  for (const title of [
    "Read-only review of Bitbucket PR #1",
    "Show the push guard chip",
    "Open the settings modal by default",
    "Fix delete worktree button not removing directory",
    "Retention sweep for the job store",
    "Add merge status column",
    "Stop board showing deleted worktrees",
    "Review Menu OAuth2 gateway integration diff",
  ]) {
    assert.equal(titlePromise(title), "", `“${title}” describes work, so it may name the tree`);
  }
});

test("a settled run is still not allowed to name a tree another live run is standing in", async () => {
  const { ledger } = freshLedger();
  const tree = "/repo/demo/.worktrees/shared-tree-2b3c4d";
  const key = treeKey({ project: "demo", path: tree });
  ledger.claimCut(key, { name: "shared-tree-2b3c4d", dir: "shared-tree-2b3c4d", tag: "2b3c4d", by: "run run-cut (t)", at: new Date().toISOString(), cutRun: "run-cut" });
  // The run that cut it has settled, but a second turn is still live in the same directory: the branch half can
  // land while the directory half cannot, and that split is what the guard exists to prevent.
  const { naming, calls } = namingHarness({ ledger, busy: true });
  const out = await naming.consider({ id: "run-cut", thread: "t", worktreePath: tree, status: "done", title: "Fix the export" });
  assert.equal(calls.length, 0);
  assert.match(out.skipped, /a run is still in the tree/);
  assert.equal(namingState(ledger.get(key)), "cut", "and the name is still there to give later");
});

test("an interrupted run cannot name a tree it may still be working in", async () => {
  const { ledger } = freshLedger();
  const tree = "/repo/demo/.worktrees/lost-stream-3c4d5e";
  const key = treeKey({ project: "demo", path: tree });
  ledger.claimCut(key, { name: "lost-stream-3c4d5e", dir: "lost-stream-3c4d5e", tag: "3c4d5e", by: "run run-cut (t)", at: new Date().toISOString(), cutRun: "run-cut" });
  const { naming, calls } = namingHarness({ ledger });
  const out = await naming.consider({ id: "run-cut", thread: "t", worktreePath: tree, status: "interrupted", title: "Fix the export" });
  assert.equal(calls.length, 0, "a lost stream is not proof the run ended");
  assert.match(out.skipped, /cannot prove the run ended/);
  // The settled statuses are exactly the ones the panel watched end; `settleRefusal` is the one answer both this
  // policy and any future caller asks.
  assert.equal(settleRefusal({ status: "done" }), "");
  assert.equal(settleRefusal({ status: "failed" }), "");
  assert.equal(settleRefusal({ status: "cancelled" }), "");
  assert.match(settleRefusal({ status: "running" }), /still going/);
  assert.match(settleRefusal({ status: "waiting" }), /still going/);
  assert.match(settleRefusal({ status: "interrupted" }), /cannot prove/);
});

// =============================================================================================
// the rule, stated three ways: ONE name for the session that first runs in a new tree, NOTHING for
// the sessions that follow it, and nothing at all for a tree whose name predates the lock
// =============================================================================================

// A tree whose directory and branch this harness models, so "untouched" can be asserted rather than assumed: the
// fake rename below is the only thing that may move them, and the only thing counted.
function modelledTree(name, tag) {
  return { path: `/repo/demo/.worktrees/${name}-${tag}`, branch: `wtgui/${name}-${tag}`, tag };
}

// The same slug rule the panel's rename uses (server.js `worktreeDirName`), so the fake rename lands on the same
// directory name a real one would and a second rename would be visible as a second move.
function dirNameFor(name, tag) {
  const slug = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug ? `${slug}-${tag}` : "";
}

// A rename that behaves like the real one: it moves the modelled tree and settles the ledger record. Anything the
// policy refuses therefore shows up twice — no rename counted, and the tree exactly where it was.
function renamingHarness({ ledger, tree, session, thread, renames }) {
  return namingHarness({
    ledger,
    rename: async ({ name }) => {
      renames.count += 1;
      // The git work is not instant, so a second event of the same turn lands inside the first attempt.
      await sleep(20);
      const dirName = dirNameFor(name, tree.tag);
      tree.path = `/repo/demo/.worktrees/${dirName}`;
      tree.branch = `wtgui/${dirName}`;
      ledger.settle(treeKey({ project: "demo", path: tree.path }), {
        name: dirName,
        dir: dirName,
        branch: tree.branch,
        tag: tree.tag,
        by: `run ${session} (${thread})`,
        how: `Hermes named the session “${name}”`,
        at: new Date().toISOString(),
        moved: true,
      });
      return { ok: true, moved: true };
    },
  });
}

test("the first session in a new tree names it once, and the lock it writes outlives the panel", async () => {
  const { dir, ledger } = freshLedger();
  const session = "sess-first";
  const thread = "thread-first";
  const tree = modelledTree("land-every-piece-of-unla", "adc74e");
  const key = treeKey({ project: "demo", path: tree.path });
  // What lib/jobs.js writes before `git worktree add`: this session, and only this session, may name the tree.
  ledger.claimCut(key, {
    name: path.basename(tree.path),
    dir: path.basename(tree.path),
    branch: tree.branch,
    tag: tree.tag,
    by: `run ${session} (${thread})`,
    how: "cut by this panel — its one name is the run's to give",
    at: new Date().toISOString(),
    cutRun: session,
    cutThread: thread,
  });

  const renames = { count: 0 };
  const { naming, calls } = renamingHarness({ ledger, tree, session, thread, renames });
  const base = { id: session, thread, worktreePath: tree.path, title: "Fix the export" };
  // Two settled events on one tick — a `done` and a `failed` for the same turn — then one more from the same
  // session. One tree, one name.
  await Promise.all([
    naming.consider({ ...base, status: "done" }),
    naming.consider({ ...base, status: "failed" }),
  ]);
  await naming.consider({ ...base, status: "failed", title: "A later title from the same session" });
  assert.equal(renames.count, 1, "the first session named the tree exactly once");
  assert.equal(calls.length, 1);

  // The lock, read off the record the rename wrote: WHO named it (the session id, not a path) and WHEN.
  const rec = ledger.get(key);
  assert.equal(rec.cut, false, "settled — the tree is nobody's to cut again");
  assert.equal(rec.by, `run ${session} (${thread})`, "the lock names the session that renamed it");
  assert.ok(Number.isFinite(Date.parse(rec.renamedAt || "")), "and stamps the moment it happened");
  assert.equal(rec.name, path.basename(tree.path), "the record's name is the name the tree now carries");

  // Written down, not held in memory: a fresh ledger over the same file is the panel after a restart, and it must
  // still know this tree is named — otherwise the very first event after a restart would rename it again.
  const reloaded = new TreeNames({ file: path.join(dir, "tree-names.json") });
  const after = reloaded.get(key);
  assert.equal(namingState(after), "named");
  assert.equal(after.by, `run ${session} (${thread})`, "the session that named it is on disk");
  assert.equal(after.renamedAt, rec.renamedAt, "and so is the moment");
  assert.match(autoNameRefusal(after, "sess-second"), /already named by run sess-first/);
});

test("a second and a third session in the same tree leave its branch and its directory alone", async () => {
  const { ledger } = freshLedger();
  const session = "sess-first";
  const thread = "thread-first";
  const tree = modelledTree("land-every-piece-of-unla", "470b28");
  const key = treeKey({ project: "demo", path: tree.path });
  ledger.claimCut(key, {
    name: path.basename(tree.path),
    dir: path.basename(tree.path),
    branch: tree.branch,
    tag: tree.tag,
    by: `run ${session} (${thread})`,
    how: "cut by this panel — its one name is the run's to give",
    at: new Date().toISOString(),
    cutRun: session,
    cutThread: thread,
  });

  const renames = { count: 0 };
  const { naming, calls } = renamingHarness({ ledger, tree, session, thread, renames });
  await naming.consider({ id: session, thread, worktreePath: tree.path, status: "done", title: "Fix the export" });
  assert.equal(renames.count, 1, "the first session names it");
  const named = { path: tree.path, branch: tree.branch, name: ledger.get(key).name };

  // Two more threads in the same tree, each with a title of its own. Their slugs reach their thread titles and
  // nothing else: no rename is attempted, so neither the directory nor the branch can move.
  const second = await naming.consider({
    id: "sess-second",
    thread: "thread-second",
    worktreePath: tree.path,
    status: "done",
    title: "Something the second session decided to call it",
  });
  const third = await naming.consider({
    id: "sess-third",
    thread: "thread-third",
    worktreePath: tree.path,
    status: "running",
    title: "And a third session's title",
  });
  assert.equal(renames.count, 1, "no second rename was even attempted");
  assert.equal(calls.length, 1);
  assert.equal(tree.path, named.path, "the directory is exactly where the first session left it");
  assert.equal(tree.branch, named.branch, "and the branch is still the one the first session gave it");
  assert.match(second.skipped, /already named by run sess-first/, "the second session is told whose name it is");
  assert.match(third.skipped, /already named by run sess-first/, "so is the third");
  assert.equal(ledger.get(key).name, named.name, "the record still carries the first name");
  assert.equal(ledger.get(key).by, `run ${session} (${thread})`, "and credits the first session, not the later ones");
});

test("a tree whose name predates the lock — a wtgui branch and a directory, no record — is left alone", async () => {
  const { ledger } = freshLedger();
  const tree = modelledTree("build-a-project-steward", "667552");
  const at = { path: tree.path, branch: tree.branch };
  const key = treeKey({ project: "demo", path: tree.path });
  assert.equal(ledger.get(key), null, "no record at all: what every tree cut before the ledger looked like");

  const renames = { count: 0 };
  const { naming, calls } = namingHarness({
    ledger,
    rename: async () => {
      renames.count += 1;
      return { ok: true, moved: true };
    },
  });
  // A session starts in it. The tree already HAS a wtgui/… branch and a directory, so it is already named —
  // the absence of a lock is not an invitation to write one.
  const second = await naming.consider({
    id: "sess-second",
    thread: "thread-second",
    worktreePath: tree.path,
    status: "done",
    existing: false,
    title: "A name it must not take",
  });
  assert.equal(renames.count, 0, "nothing moved it");
  assert.equal(calls.length, 0);
  assert.equal(tree.path, at.path, "the directory is where it was");
  assert.equal(tree.branch, at.branch, "and so is the branch");
  assert.match(second.skipped, /no cut record/, "the refusal says why: no run cut this tree");

  // The boot backfill then writes it down under the name it was found with — and that is a NAME, not a licence.
  ledger.seed(key, {
    name: path.basename(tree.path),
    dir: path.basename(tree.path),
    branch: tree.branch,
    tag: tree.tag,
    by: "the panel",
    how: "seeded — this tree was already here the first time the panel listed it",
    at: new Date().toISOString(),
  });
  const third = await naming.consider({
    id: "sess-third",
    thread: "thread-third",
    worktreePath: tree.path,
    status: "done",
    title: "Another name entirely",
  });
  assert.equal(renames.count, 0, "still nothing moved it");
  assert.equal(tree.path, at.path);
  assert.equal(tree.branch, at.branch);
  assert.match(third.skipped, /already named by the panel/);
  assert.equal(namingState(ledger.get(key)), "named", "the record says named, so no later session may ask again");
});

// =============================================================================================
// the panel, over a real repo
// =============================================================================================
const FIXED = "build-a-project-steward-667552"; // a tree that predates the ledger: no entry, must be seeded
const MANUAL = "second-tree-abcdef"; // the tree a reader renames by hand
const COLLIDE = "collide-here-667552"; // a plain directory already sitting where FIXED's rename would land

let sandbox = null;
let panel = null;
let projectName = null;
const repo = () => path.join(sandbox, "demo-repo");
const treePath = (name) => path.join(repo(), ".worktrees", name);
const ledgerPath = () => path.join(sandbox, "panel-logs", "tree-names.json");
const ledgerFile = () => JSON.parse(readFileSync(ledgerPath(), "utf8"));
const state = async () => (await fetch(`${panel.base}/api/state`)).json();

before(async () => {
  sandbox = mkdtempSync(path.join(tmpdir(), "wtgui-naming-panel-"));
  const repoDir = repo();
  mkdirSync(repoDir, { recursive: true });
  mkdirSync(path.join(repoDir, ".worktrees"), { recursive: true });
  git(repoDir, ["init", "-q", "-b", "main"]);
  writeFileSync(path.join(repoDir, "README.md"), "# demo\n", "utf8");
  git(repoDir, ["add", "."]);
  git(repoDir, ["-c", "user.name=test", "-c", "user.email=test@localhost", "commit", "-q", "-m", "first"]);
  git(repoDir, ["worktree", "add", "-q", "-b", `wtgui/${FIXED}`, treePath(FIXED), "HEAD"]);
  git(repoDir, ["worktree", "add", "-q", "-b", `wtgui/${MANUAL}`, treePath(MANUAL), "HEAD"]);
  // Taken already, by a folder that is not a worktree: the rename must refuse and leave the tree as it was.
  // THE FILE INSIDE IT IS LOAD-BEARING (queue row 1297). The panel's own boot orphan sweep reclaims an EMPTY
  // directory under `.worktrees` as the leftover of a held rmdir (lib/cleanup-run.js, guard 3), and it runs
  // about fifteen seconds after the panel boots: before this file's last test when the file has the box to
  // itself, after it in a `test:changed` batch, where every test costs several times its lone cost. An empty
  // fixture directory is therefore gone by the time the rename asks, the name reads free, and the rename
  // answers 200 where the check wants the 409. A folder with content and no `.git` entry is the one shape that
  // sweep keeps (it reports it and leaves it), and it is what "already taken" means in the first place: a
  // folder somebody left there, not this panel's own leftover.
  mkdirSync(treePath(COLLIDE), { recursive: true });
  writeFileSync(path.join(treePath(COLLIDE), "notes.txt"), "somebody's folder, not a worktree\n", "utf8");

  // The discovery cache is what the boot backfill reads: naming it here is the "panel restarted over a fleet it
  // already knew" case, which is exactly the fleet that had no entries.
  const logs = path.join(sandbox, "panel-logs");
  mkdirSync(logs, { recursive: true });
  writeFileSync(
    path.join(logs, "projects.json"),
    JSON.stringify({ savedAt: new Date().toISOString(), projects: [{ name: "demo-repo", path: repoDir }] }),
    "utf8",
  );
  panel = await boot({
    config: {
      scanRoots: [],
      jobsFile: path.join(logs, "jobs.json"),
      projectsCacheFile: path.join(logs, "projects.json"),
    },
  });
  await waitFor(
    async () => {
      const s = await state();
      const p = s.projects?.find((x) => norm(x.path) === norm(repoDir));
      if (!p) return false;
      projectName = p.name;
      return [FIXED, MANUAL].every((t) => p.worktrees?.some((w) => norm(w.path) === norm(treePath(t))));
    },
    { timeoutMs: 60_000, what: "the sandbox repo and its two worktree rows" },
  );
});

after(async () => {
  if (panel) await panel.stop();
  if (sandbox) rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

test("the boot backfill writes down every tree it finds, under the name it was found with", async () => {
  await waitFor(() => existsSync(ledgerPath()) && Object.keys(ledgerFile().trees || {}).length >= 2, {
    timeoutMs: 30_000,
    what: "the ledger to hold the fleet",
  });
  const trees = ledgerFile().trees;
  for (const [dir, tag] of [[FIXED, "667552"], [MANUAL, "abcdef"]]) {
    const rec = trees[`${projectName}::${tag}`];
    assert.ok(rec, `${dir} has a record`);
    assert.equal(rec.name, dir, "the name it was found with is the name written down");
    assert.equal(rec.seeded, true);
    assert.equal(rec.cut, false, "a tree the panel found is not a tree it cut");
    assert.equal(rec.by, "the panel");
    assert.match(String(rec.how || ""), /seeded/);
    assert.ok(Number.isFinite(Date.parse(rec.at || "")), "the moment it was written down is real");
    assert.equal(namingState(rec), "named");
  }
  // What the board's row reads: the same record, so the tooltip can say who named it and when.
  const s = await state();
  const row = s.projects.find((p) => p.name === projectName).worktrees.find((w) => norm(w.path) === norm(treePath(FIXED)));
  assert.match(String(row.named?.line || ""), /named by the panel/);

  // The seeding is the panel's own act, and it says so in the log — a fleet written down by something else
  // would leave exactly the hole this closes (a tree with no entry reads as one waiting for a name). The
  // summary is read LAST and by its own wait: everything above is about the ledger, this is about the sentence
  // the pass writes once it has finished writing it (see bootReport).
  const log = panel.log();
  assert.match(log, /tree-names: seeded demo-repo::build-a-project-steward-667552 as it was found/, `the seed is logged\n${log.slice(-1500)}`);
  const report = await bootReport();
  assert.ok(report, `the boot backfill reports the fleet it found\n${panel.log().slice(-1500)}`);
  // The number is the fleet the pass accounts for: the records it wrote itself, or the ones already on record
  // when it reported (the ledger holds exactly these two, asserted above). Zero would deny the listing that
  // produced the seed line just above.
  assert.ok(Number(report[1]) >= 1 && Number(report[1]) <= 2, `the boot backfill counted the fleet it found (${report[0]})\n${panel.log().slice(-1500)}`);

  // The project's own checkout is not a tree the panel names — its name is the folder's — so it is not seeded.
  assert.ok(!trees[`${projectName}::path:${norm(repo())}`], "the checkout at the project path has no naming record");
  assert.ok(
    Object.values(trees).every((rec) => norm(rec.dir || "") !== norm(repo())),
    "nothing in the ledger calls the project checkout a named tree",
  );
});

test("the boot backfill seeds the fleet from `git worktree list`, before any row is scanned", async () => {
  // The panel booted above with `scanRoots: []` over a discovery cache naming the repo. The only listing that
  // could answer for these trees is `git worktree list`, which is what "seeded at boot" means: the record exists
  // even when scanRoots is empty.
  const file = ledgerPath();
  await waitFor(() => existsSync(file) && Object.keys(ledgerFile().trees || {}).length >= 2, {
    timeoutMs: 30_000,
    what: "the boot backfill to write the fleet down",
  });
  const trees = ledgerFile().trees;
  for (const [dirName, tag] of [[FIXED, "667552"], [MANUAL, "abcdef"]]) {
    const rec = trees[`${projectName}::${tag}`];
    assert.ok(rec, `${dirName} was written down by the boot backfill`);
    assert.equal(rec.name, dirName);
    assert.equal(rec.seeded, true);
    assert.equal(namingState(rec), "named");
  }
  const report = await bootReport();
  assert.ok(report, `the boot backfill reported the fleet it found\n${panel.log().slice(-1500)}`);
  assert.ok(Number(report[1]) >= 1 && Number(report[1]) <= 2, `the boot backfill accounted for the fleet it found (${report[0]})\n${panel.log().slice(-1500)}`);
});

test("a manual rename moves the tree once, writes the ledger, and settles it for good", async () => {
  const wasAt = treePath(MANUAL);
  const out = await post(panel.base, "/api/worktree/rename", {
    body: { project: projectName, path: wasAt, name: "a better name", by: "the reader" },
  });
  assert.equal(out.status, 200, out.text);
  assert.equal(out.json.moved, true, "nothing held the directory, so it moved");
  const nowAt = treePath("a-better-name-abcdef");
  assert.equal(existsSync(wasAt), false, "the old directory is gone");
  assert.equal(existsSync(nowAt), true, "the new one is there");
  assert.equal(git(nowAt, ["symbolic-ref", "--short", "HEAD"]), "wtgui/a-better-name-abcdef");

  const rec = ledgerFile().trees[`${projectName}::abcdef`];
  assert.equal(rec.name, "a-better-name-abcdef");
  assert.equal(rec.by, "the reader");
  assert.equal(rec.cut, false);
  assert.ok(rec.renamedAt, "the record says when the name was settled");
  // The record a manual rename writes is the same one the automatic half consults — and it refuses it.
  assert.match(autoNameRefusal(rec, "run-that-came-later"), /already named by the reader/);
});

test("a taken directory is a 409 that moves nothing and settles nothing", async () => {
  const wasAt = treePath(FIXED);
  const out = await post(panel.base, "/api/worktree/rename", {
    body: { project: projectName, path: wasAt, name: "collide here", by: "the reader" },
  });
  assert.equal(out.status, 409, out.text);
  assert.match(String(out.json.error || ""), /already exists/);
  assert.equal(existsSync(wasAt), true, "the tree is where it was");
  assert.equal(existsSync(treePath(COLLIDE)), true, "and the directory that was in the way is untouched");

  const rec = ledgerFile().trees[`${projectName}::667552`];
  assert.equal(rec.name, FIXED, "the record still says the name it was found with");
  assert.equal(rec.seeded, true);
  assert.equal(rec.cut, false);
  // A refused reader's rename is not a name: the tree stays exactly as it was, seeded and un-renamed.
  assert.equal(tagOf(wasAt), "667552");
  assert.match(autoNameRefusal(rec, "run-later"), /already named by the panel/);
});
