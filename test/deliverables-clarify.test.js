// A FILE A CLARIFY CARD PRESENTED IS A DELIVERABLE - the store half, driven through the seam that asks the question.
//
// The reader's gap, in his own terms: a report shown on a question (a `links` entry) was never DELIVERed, so it was not
// in the deliverables list at all, and no marker could point at a row that did not exist. So the ask seam records the
// file, the row carries the card's identity (`clarify: { key, seq, askedAt, question }`), and a later DELIVER of the
// same path keeps the mark rather than replacing the row.
//
// WHAT IS PINNED HERE, and the failure each case would hide:
//
//   1. a card that names a report CREATES the row, with the card's own identity, and GET's own list carries it;
//   2. a card that names a path a row already has MARKS it - no second row, and a later delivery does not drop the mark;
//   3. the match is the RESOLVED PATH and nothing else: two files with one basename stay two rows, and a title never
//      claims a row it did not name;
//   4. a link whose file is not on disk is skipped, never invented as a row whose Open could only fail;
//   5. a URL link is not a file and is not adopted;
//   6. a question still QUEUED behind another card records nothing until it reaches the card, and records on promotion;
//   7. asking twice (a re-ask) writes once.
//
// The row's render half (the age and the purple marker) is test/deliver-rows-age.test.js.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

// Off this box's own Hermes install: importing lib/jobs.js must not read the reader's state.
process.env.HERMES_HOME = mkdtempSync(path.join(tmpdir(), "wtgui-deliver-clarify-home-"));
process.env.API_SERVER_KEY = "";

const { Jobs } = await import("../lib/jobs.js");
const { Deliverables } = await import("../lib/deliverables.js");
const { ClarifyHistory } = await import("../lib/clarify-history.js");

function sandbox(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-deliver-clarify-"));
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* a Windows handle on the temp folder; the OS temp is throwaway */
    }
  });
  return dir;
}

// A tree with two reports of the SAME basename in two folders, and one image: the shapes a card's path is matched
// against. The store file sits beside the tree, the way lib/paths.js lays the state folder out.
function fixture(t) {
  const dir = sandbox(t);
  const tree = path.join(dir, "tree");
  mkdirSync(path.join(tree, "docs"), { recursive: true });
  mkdirSync(path.join(tree, "archive"), { recursive: true });
  writeFileSync(path.join(tree, "docs", "report.html"), "<h1>the report</h1>\n");
  writeFileSync(path.join(tree, "archive", "report.html"), "<h1>an older report</h1>\n");
  writeFileSync(path.join(tree, "docs", "shot.png"), "png-bytes\n");
  const store = new Deliverables({ file: path.join(dir, "logs", "deliverables.json"), log: () => {} });
  const history = new ClarifyHistory({ file: path.join(dir, "logs", "clarify-history.json"), log: () => {} });
  // The seam under test: a bare Jobs with the two stores it writes to, on the prototype every test in this repo uses.
  const jobs = Object.create(Jobs.prototype);
  jobs.deliverables = store;
  jobs.clarifyHistory = history;
  // The two fields `historyNamesFor` reads through real methods (labelFor's map); everything else it asks for is
  // optional-chained, so a bare prototype answers "an agent" without pretending to know the panel's sessions.
  jobs.labels = new Map();
  jobs.push = () => {};
  jobs.onLog = () => {};
  return { dir, tree, store, history, jobs };
}

const ASKED = "2026-12-18T02:44:16.777Z";
const jobFor = (tree, extra = {}) => ({
  id: "run-9f1e",
  thread: "wtgui-row-1218-the-card",
  turn: 2,
  project: "agent-worktree-gui",
  worktreePath: tree,
  branch: "20261217_2158_KEY-741984_deliverAgeClarify",
  ...extra,
});
// A question as lib/jobs.js records it: its links are already normalized by lib/clarify-links.js, and `base` is the
// run's own cwd, which is the only thing a RELATIVE link can be resolved against. A card without a base cannot name a
// file, which is why every case passes one.
const questionFor = (tree, extra = {}) => ({
  key: "clarify:run-9f1e:prompt-1",
  requestId: "prompt-1",
  question: "Which of the two reports is the one I should fold into the review?",
  choices: ["Finish: the new one", "Deeper: the older one", "Route: neither", "Ask: you pick"],
  links: [{ label: "the new report", kind: "file", target: "docs/report.html", index: 0 }],
  base: tree,
  at: ASKED,
  ...extra,
});

// ---- 1. a card records the file it presents ------------------------------------------------------------------------
test("a clarify card that names a file records it, and the list the popup reads carries it", (t) => {
  const { tree, store, jobs } = fixture(t);
  const job = jobFor(tree);
  const q = questionFor(tree);
  const row = jobs.noteQuestionAsked(job, q);
  assert.ok(row && row.seq > 0, "the question itself is recorded");

  const list = store.list();
  assert.equal(list.entries.length, 1, "the file the card presented is ONE row in the list GET serves");
  const entry = list.entries[0];
  assert.equal(entry.target, path.join(tree, "docs", "report.html").replace(/\\/g, "/"), "the row is the RESOLVED absolute path, not the relative link");
  assert.equal(entry.title, "the new report", "the row's title is the link's own label");
  assert.equal(entry.kind, "file");
  assert.equal(entry.at, ASKED, "its age counts from the moment the card asked, which is when the reader saw it");
  assert.deepEqual(entry.clarify, {
    seq: row.seq,
    key: "clarify:run-9f1e:prompt-1",
    askedAt: ASKED,
    question: q.question,
  }, "the card's own id and time travel on the row");
  assert.equal(entry.project, "agent-worktree-gui", "the row names the project the asking turn was in");
  assert.equal(entry.thread, job.thread);
  assert.equal(entry.jobId, job.id);

  // ASKING TWICE IS ONE ROW AND ONE WRITE: the second pass finds the same resolved path and the same card.
  const again = jobs.noteQuestionAsked(job, q);
  assert.equal(again.seq, row.seq, "a re-ask updates the same history row");
  assert.equal(store.list().entries.length, 1, "and does not grow a second deliverable");
});

// ---- 2. an existing delivery is MARKED, not duplicated -------------------------------------------------------------
test("a card marks the row the same path already has, and a later DELIVER keeps the mark", (t) => {
  const { tree, store, jobs } = fixture(t);
  // The report was formally handed back first, by an earlier run.
  const first = store.record({
    job: jobFor(tree, { id: "run-earlier", thread: "wtgui-earlier" }),
    tree: { path: tree, branch: "an-earlier-branch" },
    finalText: "DELIVER file docs/report.html | The earlier hand-back\n",
    now: Date.parse("2026-12-18T01:00:00.000Z"),
  });
  assert.equal(first.added, 1);
  const before = store.list().entries[0];
  assert.equal(before.clarify, undefined, "a harvest records no card");

  jobs.noteQuestionAsked(jobFor(tree), questionFor(tree));
  const rows = store.list().entries;
  assert.equal(rows.length, 1, "the card MARKS the row it names instead of adding a second one");
  assert.equal(rows[0].seq, before.seq, "the same seq, so an open popup keeps pointing at the same row");
  assert.equal(rows[0].title, "The earlier hand-back", "the delivery's own title is not rewritten by a question");
  assert.equal(rows[0].at, before.at, "and neither is when it was delivered");
  assert.equal(rows[0].clarify.key, "clarify:run-9f1e:prompt-1", "the marker names the card");

  // A later run hands the same file back again: the row updates and KEEPS the card it came from.
  store.record({
    job: jobFor(tree, { id: "run-later", thread: "wtgui-later" }),
    tree: { path: tree, branch: "a-later-branch" },
    finalText: "DELIVER file docs/report.html | The report, revised\n",
    now: Date.parse("2026-12-18T03:10:00.000Z"),
  });
  const after = store.list().entries;
  assert.equal(after.length, 1);
  assert.equal(after[0].title, "The report, revised");
  assert.equal(after[0].clarify.key, "clarify:run-9f1e:prompt-1", "a delivery does not take the card's mark off");
});

// ---- 3. the match is the path, never the title ---------------------------------------------------------------------
test("the match is the exact resolved path: one basename in two folders stays two rows", (t) => {
  const { dir, tree, store, jobs } = fixture(t);
  const earlier = store.record({
    job: jobFor(tree, { id: "run-earlier", thread: "wtgui-earlier" }),
    tree: { path: tree, branch: "an-earlier-branch" },
    finalText: "DELIVER file docs/report.html | The report\n",
    now: Date.parse("2026-12-18T01:00:00.000Z"),
  });
  assert.equal(earlier.added, 1);

  // A card that names the OTHER report (same basename, same title word) with an ABSOLUTE path.
  const other = path.join(tree, "archive", "report.html");
  jobs.noteQuestionAsked(
    jobFor(tree),
    questionFor(tree, { links: [{ label: "The report", kind: "file", target: other.replace(/\\/g, "/"), index: 0 }] }),
  );
  const rows = store.list().entries;
  assert.equal(rows.length, 2, "the card's file is its own row");
  const mine = rows.find((e) => e.target === other.replace(/\\/g, "/"));
  assert.ok(mine, "the card's own path is the row it made");
  assert.equal(mine.clarify.key, "clarify:run-9f1e:prompt-1");
  const delivered = rows.find((e) => e.target.endsWith("/docs/report.html"));
  assert.ok(!delivered.clarify, "a row with the same title and basename is NOT marked by a card that never named it");

  // A path outside the tree that merely repeats the tail is still a different file, and a missing one is skipped.
  const skipped = store.adoptClarify({
    key: "clarify:run-9f1e:prompt-2",
    seq: 99,
    askedAt: ASKED,
    question: "and this one?",
    links: [{ label: "The report", kind: "file", target: path.join(dir, "elsewhere", "report.html"), index: 0 }],
    base: tree,
  });
  assert.equal(skipped.added, 0, "a file no disk carries becomes no row");
  assert.equal(skipped.skipped.length, 1, "and the refusal is returned, not thrown");
  assert.equal(store.list().entries.length, 2, "the list is unchanged");
});

// ---- 4. a URL is not a file ----------------------------------------------------------------------------------------
test("a URL link is not adopted; only a file a card presents is a deliverable here", (t) => {
  const { tree, store, jobs } = fixture(t);
  jobs.noteQuestionAsked(
    jobFor(tree),
    questionFor(tree, { links: [{ label: "the run", kind: "url", target: "https://example.test/run/7", index: 0 }] }),
  );
  assert.equal(store.list().entries.length, 0, "a page a card points at is not a file this panel can open");
});

// ---- 5. a queued question presents nothing until it reaches the card ------------------------------------------------
test("a question queued behind another card records its file when it reaches the card, not before", (t) => {
  const { tree, store, history, jobs } = fixture(t);
  const job = jobFor(tree);
  const queued = questionFor(tree, { key: "clarify:run-9f1e:prompt-2", requestId: "prompt-2", at: "2026-12-18T02:50:00.000Z" });
  jobs.noteQuestionAsked(job, queued, { unshown: true });
  assert.equal(store.list().entries.length, 0, "a question nobody saw presented nothing");
  assert.equal(history.find(queued.key)?.unshown, true, "the history row says it was never drawn");

  job.question = queued;
  job.questionsPending = [queued];
  jobs.promotePendingQuestion(job);
  const rows = store.list().entries;
  assert.equal(rows.length, 1, "on the card, its file is a deliverable");
  assert.equal(rows[0].clarify.askedAt, "2026-12-18T02:50:00.000Z", "with the ask time it arrived with");
  assert.equal(history.find(queued.key)?.unshown, undefined, "and the row stops reading as never shown");
});
