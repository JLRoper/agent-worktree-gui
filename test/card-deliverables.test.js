// A card's FILES and LINKS popup: the conversation's DELIVERABLES, with the write_file artifacts only as a fallback.
//
// The defect this file pins: the popup was built from conv.turns[].artifacts, which lib/jobs.js fills only from a
// write_file tool event and from http(s) urls scraped out of prose. A worker that wrote its report through a shell
// heredoc and then ended with `DELIVER file docs/reports/report.html | ...` appeared nowhere on its own card, while two
// api urls it merely mentioned were listed as its links. The store has recorded every DELIVER line since
// lib/deliverables.js landed; the popup now reads it.
//
// The merge is public/core/card-deliverables.js, the same file the page loads as a classic script, so these cases
// drive the shipped merge rather than a copy. The five the brief names, in order:
//
//   1. a delivered file written by a shell command is in the files list (its title is the row's label);
//   2. a delivered link is in the links list and not in files;
//   3. a prose url with no DELIVER line is not a deliverable at all;
//   4. an old conversation with write_file artifacts and no deliveries still lists its files;
//   5. the x on a delivered row forgets the row and leaves the file on disk - store, route and page wiring.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { startPanel } from "../tools/panel-testkit.mjs";

await import("../public/core/card-deliverables.js");
const { merge } = globalThis.wtCardDeliverables;
// The row renderer the card's popup and the header list share. It used to be extracted out of public/app.js; the
// delivered row moved into this module when the popup became the mini copy of the list, so the test drives the
// shipped renderer itself.
await import("../public/core/deliver-scopes.js");
const { rowsHtml } = globalThis.wtDeliverScopes;

const { Deliverables } = await import("../lib/deliverables.js");

// app.js no longer carries the click router: the press that forgets a delivery row moved to
// public/board/click-router.js (step 2.1), which the page loads immediately before app.js.
const APP = [readFileSync(new URL("../public/board/click-router.js", import.meta.url), "utf8"), readFileSync(new URL("../public/app.js", import.meta.url), "utf8")]
  .join("\n")
  .replace(/\r\n/g, "\n");
// The popup's own half of the card lives in public/board/deliver-popovers.js since the app.js split's rank 4
// (row 1361): cardDeliverableSplit, artifactsFor, the openers and the forget. The page wiring that presses them
// stays in app.js, so both files are read here.
const POPOVERS = readFileSync(new URL("../public/board/deliver-popovers.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const CARD = readFileSync(new URL("../public/board/conversation.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const SERVER = readFileSync(new URL("../server.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");

function sandbox(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-card-deliver-"));
  t.after(() => {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* a git handle on Windows; the OS temp is throwaway */
    }
  });
  return dir;
}

// A real report on disk, a store beside it, and the job a finished run settles with. No write_file event anywhere:
// this is the shell-heredoc case.
function fixture(t) {
  const dir = sandbox(t);
  const tree = path.join(dir, "tree");
  mkdirSync(path.join(tree, "docs", "reports"), { recursive: true });
  const report = path.join(tree, "docs", "reports", "review-pictureviewer-pr14-recheck-2026-12-02.html");
  writeFileSync(report, "<h1>the recheck</h1>\n");
  const file = path.join(dir, "logs", "deliverables.json");
  const store = new Deliverables({ file, log: () => {} });
  const job = {
    id: "run-3192",
    thread: "wtgui-review-pictureviewer-pr14-0e0c63",
    turn: 1,
    project: "agent-worktree-gui",
    worktreePath: tree,
    branch: "wtgui/review-pictureviewer-pr14-0e0c63",
  };
  return { dir, tree, report, file, store, job, treeAt: { path: tree, branch: job.branch } };
}

const conv = (thread, artifacts = []) => ({
  thread,
  turns: artifacts.length ? artifacts.map((list, i) => ({ id: `turn-${i + 1}`, artifacts: list })) : [{ id: "turn-1", artifacts: [] }],
});

// 1. A file written by a shell command, delivered by its final line, is the card's file row.
test("a delivered file written by a shell command is in the files list, labelled with its delivered title", (t) => {
  const f = fixture(t);
  const marker = `DELIVER file ${f.report} | The PR 14 recheck report`;
  const out = f.store.record({ job: f.job, tree: f.treeAt, finalText: marker, agent: "review-lane" });
  assert.equal(out.added, 1, "the store recorded the DELIVER line");

  const split = merge(f.job.thread, [], f.store.list().entries);
  assert.equal(split.files.length, 1, "one file deliverable on the card");
  assert.equal(split.urls.length, 0, "a file is not a link");
  const row = split.files[0];
  assert.equal(row.source, "deliver");
  assert.equal(row.seq, out.added ? f.store.list().entries[0].seq : null);
  assert.equal(row.label, "The PR 14 recheck report", "the delivered title is the row's label");
  assert.equal(row.target.replace(/\\/g, "/"), f.report.replace(/\\/g, "/"));
  // The criterion that made this a bug: the conversation recorded NO write_file artifact at all.
  assert.equal(conv(f.job.thread).turns[0].artifacts.length, 0);
});

// 2. A delivered link lands in the links list, and never among the files.
test("a delivered link is in the links list and not in the files list", () => {
  const entries = [
    {
      seq: 12,
      kind: "link",
      target: "https://example.test/run/7",
      title: "The build that proved it",
      at: "2026-12-03T01:00:00.000Z",
      thread: "t-links",
      href: "https://example.test/run/7",
    },
  ];
  const split = merge("t-links", [], entries);
  assert.equal(split.urls.length, 1);
  assert.equal(split.files.length, 0);
  assert.equal(split.urls[0].label, "The build that proved it");
  assert.equal(split.urls[0].kind, "link");
  assert.equal(split.urls[0].seq, 12);
});

// 3. A prose url no DELIVER line names is not a deliverable, and that is the confusion the reader reported.
test("a prose url that no DELIVER line names is not a deliverable", () => {
  const prose = [
    [{ kind: "url", url: "http://127.0.0.1:7473/api/report" }],
    [{ kind: "url", url: "http://127.0.0.1:7473/api/status" }],
  ];
  const split = merge("t-prose", prose.flat(), []);
  assert.equal(split.urls.length, 0, "a mentioned url is not a hand-back");
  assert.equal(split.files.length, 0);
});

// 4. A card old enough to have no DELIVER line keeps its recorded write_file files.
test("an old conversation with write_file artifacts and no deliverables still lists its files", () => {
  const artifacts = [
    [{ kind: "file", path: "tree/docs/reports/old-report.html", at: 1_800_000_000_000 }],
    [{ kind: "file", path: "tree/docs/notes.md", at: 1_800_000_060_000 }],
    [{ kind: "url", url: "http://localhost:3000/preview", at: 1_800_000_030_000 }],
  ];
  const split = merge("t-old", artifacts.flat(), []);
  assert.equal(split.files.length, 2, "both recorded files are still listed");
  assert.deepEqual(
    split.files.map((r) => r.label),
    ["old-report.html", "notes.md"],
    "oldest first, and a file with no delivered title falls back to its own name",
  );
  assert.equal(split.files[0].source, "artifact");
  assert.equal(split.files[0].seq, null);
  assert.equal(split.urls.length, 0, "the recorded url is not a deliverable");
});

// The fallback never doubles a delivered file: the store's row wins, and the two spellings are one target.
test("a delivery and an artifact naming the same file are one row, and the delivery wins", () => {
  const entries = [
    {
      seq: 31,
      kind: "file",
      target: "Tree/Docs/Reports/Recheck.HTML",
      title: "The recheck",
      at: "2026-12-03T02:00:00.000Z",
      thread: "t-same",
      href: null,
    },
  ];
  const artifacts = [[{ kind: "file", path: "tree/docs/reports/recheck.html", at: 1_800_000_000_000 }]];
  const split = merge("t-same", artifacts.flat(), entries);
  assert.equal(split.files.length, 1, "one row per normalised target");
  assert.equal(split.files[0].source, "deliver");
  assert.equal(split.files[0].seq, 31);
  assert.equal(split.files[0].label, "The recheck");
});

test("the card lists every turn's deliveries once, oldest first, and only its own thread", () => {
  const entries = [
    { seq: 9, kind: "file", target: "t/late.html", title: "Late", at: "2026-12-03T03:00:00.000Z", thread: "t-order" },
    { seq: 8, kind: "file", target: "t/early.html", title: "Early", at: "2026-12-03T01:00:00.000Z", thread: "t-order" },
    { seq: 8, kind: "file", target: "t/EARLY.html", title: "Early again", at: "2026-12-03T01:00:00.000Z", thread: "t-order" },
    { seq: 7, kind: "file", target: "t/other.html", title: "Another card", at: "2026-12-03T00:00:00.000Z", thread: "t-other" },
  ];
  const split = merge("t-order", [], entries);
  assert.deepEqual(split.files.map((r) => r.label), ["Early", "Late"], "oldest first, deduped on the normalised target");
  assert.ok(!split.files.some((r) => r.target.includes("other")), "another thread's delivery is not on this card");
});

// 5a. The store's own forget: the row goes, the file stays.
test("forget removes the row from the store and leaves the report on disk", (t) => {
  const f = fixture(t);
  f.store.record({ job: f.job, tree: f.treeAt, finalText: `DELIVER file ${f.report} | The recheck`, agent: "review-lane" });
  const seq = f.store.list().entries[0].seq;

  const out = f.store.forget(seq);
  assert.equal(out.error, null);
  assert.equal(out.saved, true);
  assert.equal(out.removed.seq, seq);
  assert.equal(f.store.get(seq), null, "the store no longer carries the row");
  assert.equal(existsSync(f.report), true, "the report on disk is untouched");
  assert.ok(f.store.list().entries.every((e) => e.seq !== seq), "the list read no longer shows it");

  // A restart reads the written file, so the removal is durable, and the seq is never handed out again.
  const reopened = new Deliverables({ file: f.file, log: () => {} });
  assert.equal(reopened.list().entries.length, 0, "the removal was written, not just held in memory");
  assert.ok(reopened.nextSeq > seq, "a forgotten seq is not reused");

  const again = f.store.forget(seq);
  assert.equal(again.removed, null);
  assert.equal(again.why, "gone");
  assert.match(again.error, /no deliverable/);
  const bad = f.store.forget("nope");
  assert.equal(bad.why, "bad");
});

// 5b. The route the page's yes button posts to: token-carrying, and the file survives it.
test("POST /api/deliverables/forget forgets the row and never deletes the report", async (t) => {
  const dir = sandbox(t);
  const report = path.join(dir, "tree", "docs", "reports", "recheck.html");
  mkdirSync(path.dirname(report), { recursive: true });
  writeFileSync(report, "<h1>the recheck</h1>\n");
  const deliverablesFile = path.join(dir, "logs", "deliverables.json");
  mkdirSync(path.dirname(deliverablesFile), { recursive: true });
  writeFileSync(
    deliverablesFile,
    JSON.stringify({
      version: 1,
      nextSeq: 340,
      seenSeq: 0,
      entries: [
        {
          seq: 339,
          kind: "file",
          target: report.replace(/\\/g, "/"),
          title: "The recheck",
          at: "2026-12-03T01:00:00.000Z",
          project: "agent-worktree-gui",
          thread: "t-route",
          agent: "review-lane",
        },
      ],
    }),
  );

  const panel = await startPanel({ token: "card-deliver-token", config: { deliverablesFile } });
  t.after(() => panel.stop());
  const auth = { "x-panel-token": "card-deliver-token", "content-type": "application/json" };

  const before = await (await fetch(`${panel.base}/api/deliverables`)).json();
  assert.equal(before.entries.length, 1, "the seeded row is on the list");
  assert.equal(before.entries[0].thread, "t-route", "the store carries the thread the card filters on");

  // A loopback request is the panel's own reader and needs no token, so the gate is read from the route's source
  // rather than asserted as a status here: a write carries the token into `refuseWrite` (queue row 1753).
  assert.match(SERVER, /route === "\/api\/deliverables\/forget"[\s\S]{0,160}?refuseWrite\(req, res, config\.token/, "the forget route is a token-carrying write");
  assert.equal(existsSync(report), true);

  const gone = await fetch(`${panel.base}/api/deliverables/forget`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ seq: 339 }),
  });
  const answer = await gone.json();
  assert.equal(gone.status, 200, JSON.stringify(answer));
  assert.equal(answer.ok, true);
  assert.equal(answer.forgotten.seq, 339);
  assert.equal(answer.kept, 0);
  assert.equal(existsSync(report), true, "the route touched the list, not the file");

  const after = await (await fetch(`${panel.base}/api/deliverables`)).json();
  assert.equal(after.entries.length, 0, "the read back carries no row");

  const twice = await fetch(`${panel.base}/api/deliverables/forget`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ seq: 339 }),
  });
  assert.equal(twice.status, 404, "a row the list no longer carries is a 404, not a second removal");
  assert.equal((await twice.json()).error.includes("no deliverable 339"), true);
});

// 5c. The page's wiring: the popup's rows are the shared mini rows, a delivered row opens by seq, and its x forgets.
function artifactRows() {
  return rowsHtml;
}

test("the popup's file row opens and forgets through the store, and no delivered row offers the disk delete", () => {
  const rows = artifactRows();
  const delivered = rows([
    { source: "deliver", kind: "file", seq: 3192, target: "tree/docs/reports/recheck.html", label: "The recheck" },
  ]);
  assert.match(delivered, /data-open-deliverable="3192"/, "a delivered file opens by its seq");
  assert.match(delivered, /data-deliver-forget="3192"/, "its x forgets the row");
  assert.match(delivered, /The recheck/, "the delivered title is the label");
  assert.doesNotMatch(delivered, /data-open-path=/, "it is not opened as a recorded artifact path");
  assert.doesNotMatch(delivered, /data-del-artifact=/, "and its x is not the artifact delete");
  assert.match(delivered, /the file stays on disk/, "the tooltip says what the press does");

  const link = rows([{ source: "deliver", kind: "link", seq: 12, target: "https://example.test/x", label: "The page" }]);
  assert.match(link, /data-open-deliverable-link="https:\/\/example\.test\/x"/, "a delivered link opens in a tab");
  assert.match(link, /data-deliver-forget="12"/);

  const old = rows([{ source: "artifact", kind: "file", seq: null, target: "tree/old.html", label: "old.html" }]);
  assert.match(old, /data-open-path="tree\/old.html"/, "an old card still opens its recorded path");
  assert.match(old, /data-del-artifact="tree\/old.html"/, "and keeps its old delete");
  assert.doesNotMatch(old, /data-deliver-forget=/);
});

test("the card draws its two buttons from cardDeliverableSplit, and the x posts to the forget route", () => {
  assert.match(CARD, /const artSplit = cardDeliverableSplit\(conv\);/, "the card's split is the merge, not artifactsFor alone");
  assert.match(CARD, /cardDeliverableSplit\(conv\)/, "the signature reads the same list");
  assert.match(POPOVERS, /function cardDeliverableSplit\(conv\)\s*\{[\s\S]{0,220}?deliver\.entries/, "the one store read is deliver.entries");
  assert.match(POPOVERS, /window\.wtCardDeliverables\.merge\(conv\.thread, artifactsFor\(conv\), entries\)/, "the merge is the core module's");
  assert.match(POPOVERS, /async function forgetDeliverable\(thread, seq\)[\s\S]{0,600}?\/api\/deliverables\/forget/, "the x posts to the forget route");
  assert.doesNotMatch(
    POPOVERS.slice(POPOVERS.indexOf("async function forgetDeliverable("), POPOVERS.indexOf("// One row per deliverable")),
    /artifact\/delete/,
    "a delivered row's x never reaches the file-delete route",
  );
  assert.match(APP, /const forgetBtn = e\.target\.closest\("\[data-deliver-forget\]"\)/, "the x has its own press");
  assert.match(APP, /void forgetDeliverable\(forgetYes\.dataset\.pop, Number\(forgetYes\.dataset\.deliverForgetYes\)\)/, "the yes button forgets");
  // The old url rows are gone: an artifact url is not a deliverable, so no row is built from one.
  assert.doesNotMatch(APP, /data-open-url="\$\{esc\(a\.url\)/, "a prose url is no longer a popup row");
});
