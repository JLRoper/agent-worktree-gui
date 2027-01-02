// THE BUG LIST OVER A REAL SERVER: the counts a header draws, one project's entries, the create, and the update.
//
// What this file pins, in the reader's own terms:
//
//   * A CREATE NEEDS NO ID AND NO PRIOR FILE. A project that has never had a bug gets its file on the first POST, the
//     store allocates the number, and a second create takes the next one - so a worker brief can name the call in one
//     line.
//   * THE ORDER IS SEVERITY THEN AGE, and it is the STORE's order, not the page's: a blocker filed last sits above a
//     clunky thing filed first, and two of one severity come back oldest first.
//   * ONLY `open` COUNTS. A promoted or fixed entry stays in the list with its own status and the project's open count
//     drops.
//   * A PROMOTION MUST NAME ITS ROW. `status promoted` without a row id is a 400; with one it is stored, and the row id
//     comes back on every later read. A row id on any other status is refused too, because the reference is what
//     "promoted" means.
//   * THE QUEUE STORE IS NEVER TOUCHED. Every assistant queue file is byte-identical after the whole run: promoting is
//     the page's second write to THIS store, and the queue's own add route is the only thing that files a row.
//   * THE WRITE GUARD IS THE PANEL'S. A route driven from a non-loopback address with no token is refused 403.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { boot, git, stopBootedPanels, waitForState } from "../tools/panel-testkit.mjs";
import { BUGS_PATH, BUGS_RECHECK_PATH, BUGS_UPDATE_PATH, createBugRoutes } from "../routes/bugs.js";
import { Bugs, bugOrder } from "../lib/bugs.js";

after(stopBootedPanels);

const sandbox = mkdtempSync(path.join(tmpdir(), "wag-bugs-route-"));
after(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));

// A PROJECT THE PANEL SCANS, with real code in it, so a re-check has a working tree to read. It is made BEFORE the boot
// because discovery is what gives the route a project path: the anchor tests are about what the working tree holds, not
// about a path handed in by the test.
const scanRepo = path.join(sandbox, "repos", "scan-repo");
mkdirSync(path.join(scanRepo, "src"), { recursive: true });
writeFileSync(path.join(scanRepo, "src", "keep.js"), "export const KEPT = \"the snippet that stays\";\nexport const OTHER = 1;\n", "utf8");
writeFileSync(path.join(scanRepo, "src", "new.js"), "export const MOVED_LINE = \"this moved to src/new.js\";\n", "utf8");
writeFileSync(path.join(scanRepo, "src", "gone.js"), "export const LAST_LINE = 1;\n", "utf8");
git(scanRepo, ["init", "-q", "."]);
git(scanRepo, ["add", "-A"]);
git(scanRepo, ["commit", "-q", "-m", "the fixture a re-check reads"]);
const scanSha = git(scanRepo, ["rev-parse", "--short", "HEAD"]);

const panel = await boot({ dir: sandbox });
after(() => panel.stop());
const base = panel.base;

const get = async (route) => {
  const r = await fetch(`${base}${route}`);
  return { status: r.status, json: await r.json().catch(() => ({})) };
};
const post = async (route, body) => {
  const r = await fetch(`${base}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
};

// Every queue file the sandbox holds, keyed by path, at this instant. The point of the comparison is that the bug
// route never writes one: a promotion is the page filing a row through the queue's own route, which a route test
// cannot do (and must not fake).
const queueFiles = () => {
  const root = path.join(sandbox, "logs");
  const out = new Map();
  const walk = (dir) => {
    let names = [];
    try {
      names = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of names) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === "queue.json") out.set(full, readFileSync(full, "utf8"));
    }
  };
  walk(root);
  return out;
};
const queueBefore = queueFiles();

test("the counts read answers an empty store, with the vocabularies and the caps a caller needs", async () => {
  const { status, json } = await get(BUGS_PATH);
  assert.equal(status, 200);
  assert.deepEqual(json.projects, [], "no project has a file yet");
  assert.deepEqual(json.errors, []);
  assert.deepEqual(json.severities, ["blocker", "bug", "clunky", "idea"]);
  assert.deepEqual(json.statuses, ["open", "fixed", "wontfix", "promoted", "gone"], "gone is the re-check's own state, and it is in the vocabulary");
  assert.equal(json.caps.title, 200);
  assert.ok(Array.isArray(json.assistants), "the roster a promotion may file into travels with the read");
  assert.ok(json.store.dir.endsWith(path.join("logs", "bugs")), `the store is under the state directory (got ${json.store.dir})`);
});

test("a create needs no id and no prior file, and the second create takes the next number", async () => {
  const first = await post(BUGS_PATH, {
    project: "repo-one",
    title: "the save button answers 404 on the second press",
    body: "first press saves; the second answers 404",
    repro: "1. open /settings\n2. press save\n3. press save again",
    severity: "bug",
    found_by: { assistant: "assistant-2", row: "1248", thread: "wtgui-x", jobId: "run_abc" },
    found_at: { commit: "56620aa", build: "3.24.2" },
    links: [{ label: "capture", url: "https://example.invalid/a.png" }, { label: "report", path: "docs/reports/a.html" }],
  });
  assert.equal(first.status, 201);
  assert.equal(first.json.bug.id, 1);
  assert.equal(first.json.bug.status, "open");
  assert.equal(first.json.bug.project, "repo-one");
  assert.equal(first.json.bug.repro, "1. open /settings\n2. press save\n3. press save again", "the repro is stored verbatim");
  assert.deepEqual(first.json.bug.found_by, { assistant: "assistant-2", row: "1248", thread: "wtgui-x", jobId: "run_abc" });
  assert.equal(first.json.bug.found_at.commit, "56620aa");
  assert.equal(first.json.bug.links.length, 2);
  assert.equal(first.json.projectKnown, false, "a repo this board does not scan can still hold an observation; the answer says so");
  assert.ok(existsSync(first.json.file), "the first create makes the project's file");

  const second = await post(BUGS_PATH, { project: "repo-one", title: "the legend overlaps the ring", repro: "zoom to 150%", severity: "clunky" });
  assert.equal(second.status, 201);
  assert.equal(second.json.bug.id, 2);
  assert.equal(second.json.bug.severity, "clunky");
  assert.equal(second.json.counts.open, 2);

  const stored = JSON.parse(readFileSync(second.json.file, "utf8"));
  assert.equal(stored.version, 1);
  assert.equal(stored.project, "repo-one");
  assert.equal(stored.seq, 2, "the seq is what the next id comes from");
  assert.equal(stored.bugs.length, 2);
});

test("refusals name what to fix: no title, an unknown severity, a project that is not there", async () => {
  const noTitle = await post(BUGS_PATH, { project: "repo-one", severity: "bug" });
  assert.equal(noTitle.status, 400);
  assert.match(noTitle.json.error, /title is required/);

  const badSeverity = await post(BUGS_PATH, { project: "repo-one", title: "x", severity: "catastrophe" });
  assert.equal(badSeverity.status, 400);
  assert.match(badSeverity.json.error, /severity must be one of blocker, bug, clunky, idea/);

  const noProject = await post(BUGS_PATH, { title: "x" });
  assert.equal(noProject.status, 400);
  assert.match(noProject.json.error, /project is required/);

  const missing = await get(`${BUGS_PATH}?project=no-such-repo`);
  assert.equal(missing.status, 200, "an absent file is an empty list, not a 404");
  assert.deepEqual(missing.json.bugs, []);
  assert.equal(missing.json.found, false);
});

test("the list is ordered severity first, then age, then id", async () => {
  await post(BUGS_PATH, { project: "repo-two", title: "an idea for later", severity: "idea" });
  await post(BUGS_PATH, { project: "repo-two", title: "clunky but survivable", severity: "clunky" });
  await post(BUGS_PATH, { project: "repo-two", title: "it breaks the save", severity: "blocker" });
  await post(BUGS_PATH, { project: "repo-two", title: "another idea", severity: "idea" });
  const { status, json } = await get(`${BUGS_PATH}?project=repo-two`);
  assert.equal(status, 200);
  assert.deepEqual(
    json.bugs.map((b) => [b.severity, b.id]),
    [["blocker", 3], ["clunky", 2], ["idea", 1], ["idea", 4]],
    "blocker above clunky above idea, and the two ideas oldest first",
  );
  assert.equal(json.order, "severity, then age (oldest first), then id");
});

test("an update moves the status, and the open count follows only `open`", async () => {
  const created = await post(BUGS_PATH, { project: "repo-three", title: "the dialog never closes", severity: "bug" });
  const id = created.json.bug.id;

  const fixed = await post(BUGS_UPDATE_PATH, { project: "repo-three", id, status: "fixed" });
  assert.equal(fixed.status, 200);
  assert.equal(fixed.json.bug.status, "fixed");
  assert.equal(fixed.json.counts.open, 0, "a fixed entry is not work outstanding");
  assert.equal(fixed.json.counts.total, 1, "and it is still in the list");

  const again = await post(BUGS_UPDATE_PATH, { project: "repo-three", id, status: "fixed" });
  assert.equal(again.status, 200);
  assert.equal(again.json.changed, false, "the same state twice writes nothing");

  const badStatus = await post(BUGS_UPDATE_PATH, { project: "repo-three", id, status: "openish" });
  assert.equal(badStatus.status, 400);
  assert.match(badStatus.json.error, /status must be one of/);

  const badId = await post(BUGS_UPDATE_PATH, { project: "repo-three", id: 999, status: "open" });
  assert.equal(badId.status, 404);
});

test("a promotion must name the row it became, and every read carries it back", async () => {
  const created = await post(BUGS_PATH, { project: "repo-four", title: "the row that never lands", severity: "blocker" });
  const id = created.json.bug.id;

  const vague = await post(BUGS_UPDATE_PATH, { project: "repo-four", id, status: "promoted" });
  assert.equal(vague.status, 400);
  assert.match(vague.json.error, /rowId/);
  assert.equal((await get(`${BUGS_PATH}?project=repo-four`)).json.bugs[0].status, "open", "a refused write changes nothing");

  const strayRow = await post(BUGS_UPDATE_PATH, { project: "repo-four", id, status: "fixed", rowId: 12 });
  assert.equal(strayRow.status, 400, "a row id belongs with status promoted");
  assert.match(strayRow.json.error, /rowId belongs with status promoted/);

  const promoted = await post(BUGS_UPDATE_PATH, { project: "repo-four", id, status: "promoted", rowId: 1249, rowAssistant: "assistant-2" });
  assert.equal(promoted.status, 200);
  assert.equal(promoted.json.bug.rowId, "1249");
  assert.equal(promoted.json.bug.rowAssistant, "assistant-2");
  assert.ok(promoted.json.bug.promotedAt, "the moment is recorded with the row");
  assert.equal(promoted.json.counts.open, 0);

  const read = await get(`${BUGS_PATH}?project=repo-four`);
  const entry = read.json.bugs[0];
  assert.equal(entry.status, "promoted");
  assert.equal(entry.rowId, "1249");
  assert.equal(entry.rowAssistant, "assistant-2");

  // Taking it back off promoted drops the reference: the row still exists, but this entry no longer claims it.
  const reopened = await post(BUGS_UPDATE_PATH, { project: "repo-four", id, status: "open" });
  assert.equal(reopened.status, 200);
  assert.equal(reopened.json.bug.rowId, null);
  assert.equal(reopened.json.counts.open, 1);
});

test("the counts read reports every project's open count, and the list keeps its file", async () => {
  const { json } = await get(BUGS_PATH);
  const byName = new Map(json.projects.map((p) => [p.project, p.counts]));
  assert.ok(byName.get("repo-one").open >= 2);
  assert.equal(byName.get("repo-three").open, 0);
  assert.equal(byName.get("repo-four").open, 1);
  for (const rec of json.projects) assert.ok(existsSync(rec.file), `${rec.project}: the counts name the file they read`);
});

test("the queue store is untouched by every bug write above", () => {
  const after_ = queueFiles();
  assert.deepEqual([...after_.keys()].sort(), [...queueBefore.keys()].sort(), "no queue file was created");
  for (const [file, bytes] of queueBefore) assert.equal(after_.get(file), bytes, `${file} is byte-identical`);
});

test("the write guard is the panel's own: a non-loopback POST with no token is a 403", async () => {
  const dir = path.join(sandbox, "bugs-unit");
  mkdirSync(dir, { recursive: true });
  const bugs = new Bugs({ dir });
  const sent = [];
  const handler = createBugRoutes({
    bugs,
    assistants: () => [{ id: "assistant-1", name: "Assistant #1" }],
    getConfig: () => ({ token: "a-test-token" }),
    sendJson: (res, status, body) => sent.push({ status, body }),
    readBody: async () => ({ project: "p", title: "t" }),
    authorised: (req, token) => {
      // The real predicate refuses a non-loopback request without the header; this stands in for that address.
      const real = String(req.headers["x-panel-token"] || "") === token;
      return req.loopback === true || real;
    },
  });
  const req = { method: "POST", url: BUGS_PATH, headers: {}, loopback: false, socket: { remoteAddress: "10.0.0.9" } };
  const handled = await handler(req, {}, BUGS_PATH, new URL(`http://127.0.0.1${BUGS_PATH}`));
  assert.equal(handled, true);
  assert.equal(sent[0].status, 403);
  // Queue row 1753: the sentence names the check and the field it was reading, not the retired one-liner that fitted
  // three different faults.
  assert.match(sent[0].body.error, /carried no x-panel-token header/);
  assert.equal(sent[0].body.code, "panel-token-absent");
  assert.deepEqual(bugs.list("p").bugs, [], "nothing was written by a refused request");
});

// ---- the anchors, the re-check, the authorship split and the research write-back (row 1249) ----------------------

test("a re-check answers present, moved and gone on three anchored entries, and every answer is kept as evidence", async () => {
  await waitForState(base, (s) => (s.projects || []).some((p) => p.name === "scan-repo"), "scan-repo discovered at boot");
  const present = await post(BUGS_PATH, {
    project: "scan-repo",
    title: "a line that is still there",
    severity: "bug",
    anchor: { file: "src/keep.js", snippet: 'export const KEPT = "the snippet that stays";', commit: scanSha },
    found_by: { assistant: "assistant-2" },
    found_at: { commit: scanSha },
  });
  assert.equal(present.status, 201);
  assert.equal(present.json.bug.anchor.file, "src/keep.js");
  assert.equal(present.json.bug.anchor.commit, scanSha, "the anchor keeps the commit it was found on");

  const moved = await post(BUGS_PATH, {
    project: "scan-repo",
    title: "a line that moved to another file",
    anchor: { file: "src/old.js", snippet: 'export const MOVED_LINE = "this moved to src/new.js";' },
    found_by: { assistant: "assistant-2" },
  });
  const gone = await post(BUGS_PATH, {
    project: "scan-repo",
    title: "a line the working tree does not carry",
    anchor: { file: "src/gone.js", snippet: 'const VANISHED = "nowhere";' },
    found_by: { assistant: "assistant-2" },
  });

  const still = await post(BUGS_RECHECK_PATH, { project: "scan-repo", id: present.json.bug.id });
  assert.equal(still.status, 200);
  assert.equal(still.json.state, "present");
  assert.equal(still.json.bug.check.state, "present");
  assert.equal(still.json.bug.check.file, "src/keep.js");
  assert.equal(still.json.bug.check.line, 1, "the check names the line it found the snippet on");
  assert.match(still.json.bug.check.output, /answer: present/, "the check's own output is the evidence");
  assert.equal(still.json.bug.status, "open", "a present finding stays open");

  const shifted = await post(BUGS_RECHECK_PATH, { project: "scan-repo", id: moved.json.bug.id });
  assert.equal(shifted.status, 200);
  assert.equal(shifted.json.state, "moved");
  assert.equal(shifted.json.bug.check.file, "src/new.js", "moved names the file the snippet is in NOW");
  assert.match(shifted.json.bug.check.output, /answer: moved/);
  assert.equal(shifted.json.bug.status, "open", "moved is still present code, so the entry stays open");

  const vanished = await post(BUGS_RECHECK_PATH, { project: "scan-repo", id: gone.json.bug.id });
  assert.equal(vanished.status, 200);
  assert.equal(vanished.json.state, "gone");
  assert.equal(vanished.json.statusMoved, true);
  assert.equal(vanished.json.bug.status, "gone", "gone is a status, not a deletion");
  assert.match(vanished.json.bug.check.output, /answer: gone/);
  assert.equal(vanished.json.bug.anchor.file, "src/gone.js", "the anchor is untouched: the check is evidence beside it");
  assert.equal(vanished.json.counts.open, 2, "a gone entry is not work outstanding");
  assert.equal(vanished.json.counts.gone, 1, "and it is still counted in the list");
  assert.equal(vanished.json.counts.total, 3, "nothing was removed from the store");

  const read = await get(`${BUGS_PATH}?project=scan-repo`);
  const kept = read.json.bugs.find((b) => b.id === gone.json.bug.id);
  assert.equal(kept.status, "gone");
  assert.match(kept.check.output, /search: no match in the working tree/, "the stored evidence names the search it ran");
});

test("a manual gone is refused, and a re-check says why when it has nothing to read", async () => {
  const created = await post(BUGS_PATH, { project: "scan-repo", title: "still open, no anchor", severity: "idea" });
  const manual = await post(BUGS_UPDATE_PATH, { project: "scan-repo", id: created.json.bug.id, status: "gone" });
  assert.equal(manual.status, 409);
  assert.match(manual.json.error, /written by the re-check/);

  const noAnchor = await post(BUGS_RECHECK_PATH, { project: "scan-repo", id: created.json.bug.id });
  assert.equal(noAnchor.status, 409);
  assert.match(noAnchor.json.error, /carries no anchor/);

  const unscanned = await post(BUGS_PATH, {
    project: "repo-one",
    title: "an anchor in a repo this panel does not scan",
    anchor: { file: "lib/a.js", snippet: "const a = 1;" },
  });
  const noTree = await post(BUGS_RECHECK_PATH, { project: "repo-one", id: unscanned.json.bug.id });
  assert.equal(noTree.status, 409);
  assert.match(noTree.json.error, /not a project this panel scans/, "an unknown project has no working tree, and the route says so");
});

test("only the author may rewrite an entry's text; anybody may note it and set its status", async () => {
  const created = await post(BUGS_PATH, {
    project: "repo-auth",
    title: "the finder's own words",
    body: "the exact sentence the finder wrote",
    severity: "bug",
    found_by: { assistant: "assistant-2" },
  });
  const id = created.json.bug.id;
  assert.equal(created.json.bug.author, "assistant-2", "the finder is the author, recorded on the entry");

  const foreignEdit = await post(BUGS_UPDATE_PATH, { project: "repo-auth", id, title: "someone else's title", by: "assistant-3" });
  assert.equal(foreignEdit.status, 403);
  assert.match(foreignEdit.json.error, /only assistant-2 may rewrite this entry's title/);
  assert.match(foreignEdit.json.error, /append a note with note, or set status/, "the refusal names the two doors that are open");

  const foreignBody = await post(BUGS_UPDATE_PATH, { project: "repo-auth", id, body: "a different observation", by: "assistant-3" });
  assert.equal(foreignBody.status, 403, "the body is the author's too");

  const foreignStatus = await post(BUGS_UPDATE_PATH, { project: "repo-auth", id, status: "fixed", by: "assistant-3" });
  assert.equal(foreignStatus.status, 200, "anyone may set a status");
  assert.equal(foreignStatus.json.bug.status, "fixed");

  const noted = await post(BUGS_UPDATE_PATH, { project: "repo-auth", id, note: "I disagree: the dialog does close on Escape", by: "assistant-3" });
  assert.equal(noted.status, 200);
  assert.equal(noted.json.bug.notes.length, 1);
  assert.equal(noted.json.bug.notes[0].by, "assistant-3");
  assert.equal(noted.json.bug.notes[0].text, "I disagree: the dialog does close on Escape");
  assert.equal(noted.json.bug.title, "the finder's own words", "the entry's own text is unchanged by a note");
  assert.equal(noted.json.bug.body, "the exact sentence the finder wrote");

  const authorEdit = await post(BUGS_UPDATE_PATH, { project: "repo-auth", id, title: "the finder's corrected title", by: "assistant-2" });
  assert.equal(authorEdit.status, 200, "the author may rewrite the entry");
  assert.equal(authorEdit.json.bug.title, "the finder's corrected title");

  const emptyNote = await post(BUGS_UPDATE_PATH, { project: "repo-auth", id, note: "   ", by: "assistant-3" });
  assert.equal(emptyNote.status, 400);
  assert.match(emptyNote.json.error, /a note needs text/);
});

test("one press records a RESEARCH row on the entry, and a second press is refused", async () => {
  const created = await post(BUGS_PATH, {
    project: "repo-research",
    title: "the anchor this check is about",
    anchor: { file: "lib/x.js", snippet: "const X = 1;" },
    found_by: { assistant: "assistant-2" },
  });
  const id = created.json.bug.id;
  const recorded = await post(BUGS_UPDATE_PATH, { project: "repo-research", id, researchRowId: 4242, researchRowAssistant: "assistant-2" });
  assert.equal(recorded.status, 200);
  assert.equal(recorded.json.bug.research.rowId, "4242");
  assert.equal(recorded.json.bug.research.rowAssistant, "assistant-2");
  assert.match(recorded.json.note, /research row 4242/);
  assert.equal(recorded.json.bug.status, "open", "a check is not a fix: the entry stays open");

  const read = await get(`${BUGS_PATH}?project=repo-research`);
  assert.equal(read.json.bugs[0].research.rowId, "4242", "the row id comes back on every later read");

  const second = await post(BUGS_UPDATE_PATH, { project: "repo-research", id, researchRowId: 4243, researchRowAssistant: "assistant-2" });
  assert.equal(second.status, 409);
  assert.match(second.json.error, /already has research row 4242/);

  // A settled entry has nothing left to check.
  const goneEntry = (await get(`${BUGS_PATH}?project=scan-repo`)).json.bugs.find((b) => b.status === "gone");
  assert.ok(goneEntry, "the gone entry from the re-check tests is still in the list");
  const onGone = await post(BUGS_UPDATE_PATH, { project: "scan-repo", id: goneEntry.id, researchRowId: 4244 });
  assert.equal(onGone.status, 409);
  assert.match(onGone.json.error, /needs no research row/);
});

test("the fleet-wide read answers every project's entries in one list, each with its project", async () => {
  const { status, json } = await get(`${BUGS_PATH}?all=1`);
  assert.equal(status, 200);
  assert.ok(Array.isArray(json.entries) && json.entries.length >= 8, "every entry the store holds is in the one list");
  for (const entry of json.entries) assert.ok(entry.project, `#${entry.id} names its project`);
  const names = new Set(json.entries.map((e) => e.project));
  for (const name of ["repo-one", "repo-two", "scan-repo", "repo-auth"]) assert.ok(names.has(name), `${name} is represented`);
  assert.equal(json.totals.total, json.entries.length, "the totals are the list's own counts");
  assert.ok(json.projects.some((p) => p.project === "scan-repo"), "the per-project counts travel with the fleet read");
  assert.deepEqual(json.statuses, ["open", "fixed", "wontfix", "promoted", "gone"]);
});

test("bugOrder is the one order, and it does not mutate its input", () => {
  const list = [
    { id: 3, severity: "idea", createdAt: "2026-01-01T00:00:00.000Z" },
    { id: 1, severity: "bug", createdAt: "2026-01-02T00:00:00.000Z" },
    { id: 2, severity: "bug", createdAt: "2026-01-01T00:00:00.000Z" },
  ];
  const order = bugOrder(list);
  assert.deepEqual(order.map((b) => b.id), [2, 1, 3]);
  assert.deepEqual(list.map((b) => b.id), [3, 1, 2], "the caller's array is left alone");
});
