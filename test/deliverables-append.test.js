// ONE FILE AN ASSISTANT TURN CAN HAND OVER: the write door, the card that presents it, and the boundary that refuses.
//
// The gap, measured on queue rows 1231 and 1232: an assistant turn wrote a report and had no way to put it in the
// reader's Deliverables tab. The action grammar has no DELIVER marker, a worker's DELIVER line is read only at settle
// (so deliver-then-ask is not producible), and the store had no append route at all - only GET plus seen/forget/open.
// The clarify tool exposes no links field either, so every card an assistant raised stored `links: []` and adopted no
// file. The reader's decision: an assistant's clarify deliverables have to show up in that tab, because it is where
// he searches for and reopens them later.
//
// THE THREE THINGS PINNED HERE, one per acceptance clause:
//
//   1. POST /api/deliverables appends the SAME record a worker's DELIVER writes - it appears in GET /api/deliverables
//      with an `at` (so the age renders) and it can be opened from the popup, which is why the Open route now admits
//      the panel's own data directory as a root and not only the delivering tree;
//   2. a card that NAMES the same file in its question text records it with a `clarify` ref whose key opens that card
//      (the assistant's own clarify tool sends no links, so the prose is what the panel reads);
//   3. a path outside the allowed roots is refused by name and nothing is written.
//
// The browser half of the marker (the purple chip and the age) is test/deliver-rows-age.test.js; this file is the
// store, the route and the ask seam.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { boot, post, stopBootedPanels } from "../tools/panel-testkit.mjs";

// Off this box's own Hermes install: importing lib/jobs.js must not read the reader's state.
process.env.HERMES_HOME = mkdtempSync(path.join(tmpdir(), "wtgui-deliver-append-home-"));
process.env.API_SERVER_KEY = "";

const { Deliverables } = await import("../lib/deliverables.js");
const { Jobs } = await import("../lib/jobs.js");

// One file-level hook, registered once and never per test: boot()'s registry, swept after the last test.
after(stopBootedPanels);

const slash = (p) => String(p).replace(/\\/g, "/");
const sandbox = mkdtempSync(path.join(tmpdir(), "wag-deliver-append-"));
after(() => {
  try {
    rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* a Windows handle on the temp folder; the OS temp is throwaway */
  }
});

// The panel's own ground, as lib/paths.js resolves it: the durable half, and the store half the sandbox's jobs file
// names. The report lives under the data half, the way an assistant writes one (it has no repository).
const dataDir = path.join(sandbox, "data");
const storeDir = path.join(sandbox, "logs");
const reports = path.join(dataDir, "state", "assistants", "assistant-3", "reports");
mkdirSync(reports, { recursive: true });
const REPORT = path.join(reports, "append-proof-2026-12-18.html");
writeFileSync(REPORT, "<!doctype html><title>the append proof</title>\n<h1>handed over by an assistant turn</h1>\n");

// A file that exists and is NOT the panel's, and NOT inside any tree it was handed: the refusal case.
const outside = path.join(sandbox, "elsewhere");
mkdirSync(outside, { recursive: true });
const OUTSIDE = path.join(outside, "not-yours.html");
writeFileSync(OUTSIDE, "<!doctype html><title>somebody else's file</title>\n");

const panel = await boot({
  dir: sandbox,
  config: {
    dataDir,
    // The panel's report list has to be the sandbox's own file, not the reader's live store.
    deliverablesFile: path.join(storeDir, "deliverables.json"),
  },
});
after(() => panel.stop());
const base = panel.base;

const listNow = async () => (await fetch(`${base}/api/deliverables`).then((r) => r.json())).entries || [];
const byTarget = (entries, target) => entries.find((e) => slash(e.target).toLowerCase() === slash(target).toLowerCase());

// ---- 1. the write door: the row, its age, and an Open that admits the panel's own data directory ---------------
test("a deliverable appended through POST /api/deliverables appears in GET with an at and opens", async () => {
  const before = await listNow();
  assert.equal(before.length, 0, "the sandbox's list starts empty");

  const added = await post(base, "/api/deliverables", {
    body: {
      assistantId: "assistant-3",
      path: REPORT,
      text: "The append proof report",
    },
  });
  assert.equal(added.status, 201, added.text);
  assert.equal(added.json.added, 1);
  const at = added.json.entry && added.json.entry.at;
  assert.ok(at && Number.isFinite(new Date(at).getTime()), `the row carries an at the age can render (got ${at})`);

  // What the popup's list reads: one row, the same identity, its age field, and no served URL (it is a file on disk).
  const listed = await listNow();
  assert.equal(listed.length, 1, "GET /api/deliverables serves exactly the row the write created");
  const entry = byTarget(listed, REPORT);
  assert.ok(entry, `the row names the file the caller handed over: ${listed.map((e) => e.target).join(", ")}`);
  assert.equal(entry.kind, "file", "a .html report is a file");
  assert.equal(entry.title, "The append proof report");
  assert.equal(entry.at, at, "the at in the list is the one the write answered");
  assert.equal(entry.agent, "assistant-3", "the row says which assistant handed it over");
  assert.equal(entry.href, null, "a file under .wag is not served by the panel, so it has no tab URL");

  // CAN IT BE OPENED? The popup's Open route, asked in its check mode: the same roots decision, no window thrown at
  // the reader. Before this change the route rooted only at the delivering tree, and a report under .wag had no tree
  // at all - every Open was a 403.
  const opened = await post(base, "/api/deliverables/open", { body: { seq: entry.seq, mode: "check" } });
  assert.equal(opened.status, 200, opened.text);
  assert.equal(opened.json.ok, true);
  assert.equal(opened.json.open, "launch", "there is no tab for it: the file goes to the registered browser");
  assert.equal(path.resolve(opened.json.root), path.resolve(dataDir), "the data directory is the root that admitted it");

  // A repeat of the same hand-over is ONE row, not two, and it says so.
  const again = await post(base, "/api/deliverables", { body: { assistantId: "assistant-3", path: REPORT, text: "The append proof report" } });
  assert.equal(again.status, 200, again.text);
  assert.equal(again.json.updated, 0, "nothing changed, so nothing was rewritten");
  assert.equal((await listNow()).length, 1, "and the list still carries one row");
});

// ---- 2. a path outside the allowed roots is refused by name, and nothing is written ------------------------------
test("a path outside the allowed roots is refused by name", async () => {
  const before = await listNow();
  const refused = await post(base, "/api/deliverables", { body: { assistantId: "assistant-3", path: OUTSIDE, text: "Not mine" } });
  assert.equal(refused.status, 403, refused.text);
  assert.match(String(refused.json.error), /^outside the allowed roots:/, "the sentence leads with the reason");
  assert.ok(String(refused.json.error).includes(slash(OUTSIDE)), "it names the path it refused");
  assert.ok(String(refused.json.error).includes(slash(dataDir)), "and the root it measured against");
  assert.deepEqual(refused.json.roots.map((r) => path.resolve(r)), [path.resolve(dataDir), path.resolve(storeDir)], "the roots are the panel's own two, never a repository");
  assert.equal((await listNow()).length, before.length, "a refused path stores nothing");
});

// ---- 3. the card: the question names the file, and the row it records opens that card ---------------------------
test("a clarify question that names the file records it with a clarify ref whose key opens that card", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-deliver-card-"));
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* a Windows handle on the temp folder; the OS temp is throwaway */
    }
  });
  const reportsDir = path.join(dir, "data", "state", "assistants", "assistant-3", "reports");
  mkdirSync(reportsDir, { recursive: true });
  const report = path.join(reportsDir, "named-on-a-card-2026-12-18.html");
  writeFileSync(report, "<!doctype html><title>named on a card</title>\n");
  const gone = path.join(reportsDir, "never-written.html");

  // The stores the panel wires together: the assistant's queue store, the clarify history it writes the card into,
  // and the deliverables list the popup reads.
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, "jobs.json"), clarifyHistoryFile: path.join(dir, "clarify-history.json") },
    onEvent: () => {},
    onLog: () => {},
  });
  jobs.deliverables = new Deliverables({ file: path.join(dir, "deliverables.json"), log: () => {} });

  // AN ASSISTANT'S OWN ASK: no `links` field at all (its clarify tool has none), the report named in the prose, one
  // path that was never written, and a URL. This is the shape row 1232 measured on six real cards.
  const askedAt = "2026-12-18T04:44:16.777Z";
  const question = `The report is ready at ${slash(report)} and the build is https://example.test/run/7. A stale copy would be ${slash(gone)}. Which one should I fold into the review?`;
  const job = {
    id: "run-assistant-ask",
    runId: "run-assistant-ask",
    thread: "panel-assistant-3",
    status: "running",
    startedAt: askedAt,
    endedAt: null,
    lines: [],
    title: "The assistant's own turn",
    question: null,
    questions: [],
    questionsPending: [],
    project: "agent-worktree-gui",
  };
  jobs.jobs.set(job.id, job);
  jobs.consume(job, {
    event: "clarify.request",
    prompt_id: "prompt-assistant-1",
    question,
    choices: ["Finish: the new one", "Deeper: rebuild it", "Route: neither", "Ask: you pick"],
    timeout_s: 300,
  });

  const card = jobs.jobs.get(job.id).question;
  assert.ok(card && card.key, "the card was raised");
  // 2a. the prose became LINKS, which is what the card anchors and what the store adopts.
  const fileLink = (card.links || []).find((l) => l.kind === "file");
  assert.ok(fileLink, `the report named in the question is a link on the card (got ${JSON.stringify(card.links)})`);
  assert.equal(slash(fileLink.target), slash(report));
  assert.ok((card.links || []).some((l) => l.kind === "url" && l.target.includes("example.test")), "the URL is a link too");
  assert.equal((card.links || []).filter((l) => /never-written/.test(String(l.target))).length, 0, "a path that does not stat is never a link");

  // 2b. the row the popup reads, with the card's own identity on it.
  const entries = jobs.deliverables.list().entries;
  const entry = byTarget(entries, report);
  assert.ok(entry, `the file the card presented is a deliverable: ${entries.map((e) => e.target).join(", ")}`);
  assert.equal(entry.at, card.at, "its age counts from the moment the card asked");
  assert.ok(entry.clarify && typeof entry.clarify === "object", "the row carries the card that presented it");
  assert.equal(entry.clarify.key, card.key, "the ref's key is the card's own key");
  assert.equal(entry.clarify.seq, jobs.clarifyHistory.find(card.key).seq, "and its seq is the history row the popup opens");
  assert.equal(entry.clarify.askedAt, card.at);
  assert.equal(entries.filter((e) => /never-written/.test(e.target)).length, 0, "the dead path left no row");
  assert.equal(entries.filter((e) => e.kind === "link").length, 0, "a URL is never a file row");

  // 2c. the key OPENS that card: what the purple marker does on a press is `find` the card by this ref and open its
  // row, so the ref the store wrote has to resolve in the same history the popup reads.
  const opened = jobs.clarifyHistory.find(entry.clarify.key);
  assert.ok(opened, "the ref's key resolves in the clarify history");
  assert.equal(opened.seq, entry.clarify.seq, "to the very card whose seq the ref carries");
  assert.equal(opened.key, card.key);
});
