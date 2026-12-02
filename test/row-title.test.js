// THE ROW IS THE ONLY TITLE.
//
// Measured on this board (job 91b460ea): a brief whose first words were a negation was labelled with the thing it
// forbade - "Remove multiple choice options from clarify card" on work whose instruction was to make a choices-less
// card impossible. A label that inverts its brief is how good work gets reverted, so the panel now takes a run's
// title from the QUEUE ROW and from nowhere else: the row is what a person wrote and can be held to, while the
// brief's first sentence is prose that can begin with "Do not".
//
// Three derivations existed and all three are pinned here:
//
//   1. `taskTitle(prompt)` - the first sentence of the brief - was passed to `jobs.create` and fed the tree slug.
//      It is GONE; `rowTitle(task)` is the only accessor and it reads `task.title` alone.
//   2. `makeWorktree` fell back to `taskTitle(prompt)` when no title and no phrase named the tree. It now falls back
//      to `treeSlug`'s own "agent", which says nothing rather than saying the opposite.
//   3. The run record carried no title, so `summary()` showed Hermes' session title - generated from the same brief.
//      The row title now rides the record, and the session title is not consulted for it.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { jobRecord } from "../lib/jobs/job-record.js";
import { rowTitle } from "../lib/tree-slug.js";
import { configureRepo, git } from "../tools/panel-testkit.mjs";

const slash = (p) => String(p).replace(/\\/g, "/");

// The measured brief, verbatim in shape: its first sentence is a negation.
const NEGATED_BRIEF =
  "Do not remove multiple choice options from the clarify card. Make a choices-less card impossible, and leave every existing card working.";

const ROW_TITLE = "Keep the clarify card choices while making an empty one impossible";

function repoUnder(root) {
  const repo = slash(path.join(root, "demo"));
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  configureRepo(repo);
  writeFileSync(path.join(repo, "README.md"), "seed\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "seed");
  mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
  return repo;
}

function jobsAt(t, root) {
  const jobs = new Jobs({ config: { jobsFile: path.join(root, "jobs.json"), defaultCwd: root }, onEvent: () => {}, onLog: () => {} });
  t.after(() => {
    for (const timer of ["persistTimer", "titleSweep", "approvalSweep"]) clearTimeout(jobs[timer]);
  });
  return jobs;
}

// ---- 1: the accessor --------------------------------------------------------------------------

test("item titles: rowTitle is the row's own title, trimmed, and reads nothing else", () => {
  assert.equal(rowTitle({ title: "  Make a choices-less card impossible  " }), "Make a choices-less card impossible");
  assert.equal(rowTitle({ title: "a   title\nwith\twhitespace" }), "a title with whitespace");
  assert.equal(rowTitle({ title: "   " }), "", "a blank row title is empty, not the brief");
  assert.equal(rowTitle({ title: "", prompt: NEGATED_BRIEF }), "", "the brief body is never a title");
  assert.equal(rowTitle(null), "");
});

// ---- 2: a tree is never named by the brief ----------------------------------------------------

test("item titles: a brief that opens with a negation cannot name a tree", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-row-title-"));
  const repo = repoUnder(root);
  const jobs = jobsAt(t, root);
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));

  const made = await jobs.makeWorktree(repo, NEGATED_BRIEF, { project: "demo", title: "", mainBranch: "main", statedKind: "research" });
  const name = path.basename(made.path);
  assert.doesNotMatch(name, /remove|do-not|choice/i, `the tree name ${name} must not invert the brief`);
  assert.match(name, /^agent-[0-9a-f]{6}$/, "with no row title the tree says nothing, rather than the opposite");
});

test("item titles: a row title names the tree, and the brief does not add words to it", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-row-title-row-"));
  const repo = repoUnder(root);
  const jobs = jobsAt(t, root);
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));

  const made = await jobs.makeWorktree(repo, NEGATED_BRIEF, { project: "demo", title: rowTitle({ title: ROW_TITLE }), mainBranch: "main", statedKind: "research" });
  const name = path.basename(made.path);
  assert.match(name, /^keep-the-clarify-card-choices-w/, `the row's words name the tree, got ${name}`);
  assert.doesNotMatch(name, /remove|do-not/i);
});

// ---- 3: the run record and the summary --------------------------------------------------------

test("item titles: the run record carries the row title, never the prompt's first sentence", () => {
  const job = jobRecord({
    opts: { title: `  ${ROW_TITLE}  `, queueRow: 12 },
    prompt: NEGATED_BRIEF,
    thread: "t-row-title",
    siblings: [],
    sessionId: "t-row-title",
    priorSession: "t-row-title",
    lost: null,
    carrySteer: null,
    reissue: null,
    reasoningEffort: null,
    model: null,
  });
  assert.equal(job.title, ROW_TITLE, "the row's title rides the record, trimmed");
  assert.doesNotMatch(String(job.title), /remove multiple choice/i);
});

test("item titles: summary() answers the row title and never Hermes' session title", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-row-title-summary-"));
  const jobs = jobsAt(t, root);
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
  // Hermes' own name for the session, generated from the brief body. It must not reach the card.
  jobs.sessionInfoFor = () => ({ title: "Remove multiple choice options from clarify card", at: null });

  const withRow = jobs.summary({ id: "job-1", thread: "t-1", title: ROW_TITLE, status: "running", lines: [] });
  assert.equal(withRow.title, ROW_TITLE, "the row title is what the card shows");
  assert.doesNotMatch(String(withRow.title), /remove multiple choice/i);

  const noRow = jobs.summary({ id: "job-2", thread: "t-2", title: null, status: "running", lines: [] });
  assert.equal(noRow.title, null, "a run with no row title has no title, not the brief's");
});

// ---- 4: the source scan: no derivation left behind -------------------------------------------

test("item titles: no module derives a title from the brief body", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const roots = ["lib", "routes"].map((dir) => path.join(process.cwd(), dir));
  roots.push(path.join(process.cwd(), "server.js"));
  const offenders = [];
  const holds = (at) => {
    // The rule is about CODE: a comment that names the removed function is history, not a derivation.
    const code = readFileSync(at, "utf8")
      .split(/\r?\n/)
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
      .join("\n");
    return /taskTitle\s*\(/.test(code);
  };
  const walk = (at) => {
    let entries;
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const here = path.join(at, entry.name);
      if (entry.isDirectory()) walk(here);
      else if (entry.name.endsWith(".js") && holds(here)) offenders.push(path.relative(process.cwd(), here));
    }
  };
  for (const root of roots) {
    if (root.endsWith(".js")) {
      if (holds(root)) offenders.push(path.relative(process.cwd(), root));
    } else walk(root);
  }
  assert.deepEqual(offenders, [], `these still derive a title from prose: ${offenders.join(", ")}`);
});
