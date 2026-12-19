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
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { boot, stopBootedPanels } from "../tools/panel-testkit.mjs";
import { BUGS_PATH, BUGS_UPDATE_PATH, createBugRoutes } from "../routes/bugs.js";
import { Bugs, bugOrder } from "../lib/bugs.js";

after(stopBootedPanels);

const sandbox = mkdtempSync(path.join(tmpdir(), "wag-bugs-route-"));
after(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));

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
  assert.deepEqual(json.statuses, ["open", "fixed", "wontfix", "promoted"]);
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
  assert.equal(sent[0].body.error, "bad or missing x-panel-token");
  assert.deepEqual(bugs.list("p").bugs, [], "nothing was written by a refused request");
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
