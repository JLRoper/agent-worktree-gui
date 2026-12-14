// A THOUGHT IS NOT SILENCE. The reader's screenshot at 18:04, turn 29 of the assistant float: the head said
// "running 31s", the grey row said "the run is still live - the gateway has sent nothing for 30s", and DIRECTLY UNDER
// IT the turn was printing its reasoning. The row was not lying about its own subject - the panel holds the run's
// stream and that stream had sent nothing - but it was the only sentence on the card, and a card that is printing a
// thought while telling the reader the gateway is dead is the defect.
//
// WHERE THE THOUGHT COMES FROM, PROVEN HERE AND NOT ASSUMED: not from the run's stream. public/board/console-rows.js
// `loadThinking` polls GET /api/thinking (server.js, lib/thinking.js over the Hermes session store) and the block is
// merged into the console by its own `at`; lib/jobs.js `consume()` never sees that read, so `j.eventCount` stays 0 and
// neither `noteFirstEvent` nor `noteNoEventAtSettle` ever runs for it. The first case below starts a REAL run on a
// gateway that holds its stream open and writes nothing, and asserts exactly that: eventCount 0, the server's record
// still waiting, and the page's row ended by the thought.
//
// WHAT IS PINNED (all four drive the SHIPPED source, read out of the files rather than copied here):
//
//   1. a thought ALONE ends the row, with the age it waited, and the clock stops;
//   2. a genuinely silent run keeps the row, with its age ticking and the silence stated plainly;
//   3. a thought and then a real event leave ONE "an event from the gateway arrived after Xs" on ONE row - the
//      sentence the stream's ender owns, printed once, never beside the thought's;
//   4. a turn that settles having sent nothing keeps its "the run ended after Xs with no event from the gateway",
//      even with a thought drawn under it.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Jobs } from "../lib/jobs.js";
import { consoleSource, sliceBetween, sliceRegion } from "../tools/panel-testkit.mjs";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtSeconds = (s) => {
  const n = Math.max(0, Math.round(Number(s) || 0));
  return n < 60 ? `${n}s` : `${Math.floor(n / 60)}m ${String(n % 60).padStart(2, "0")}s`;
};
// The thinking row's own renderer lives in another cut of the console; a case here only needs its words back.
const thinkRowHtml = (l, cls = "") => `<div class="jl jl-think${cls ? ` ${cls}` : ""}">${esc(String(l.text ?? ""))}</div>`;

const waitRegion = sliceRegion(consoleSource(), "gateway wait line");
const lineHtmlSrc = sliceBetween(consoleSource(), 'function lineHtml(l, live = "", cls = "") {', "\nfunction burstGroups(");

// The page's own functions, with the clock held still: `now` is the only thing a case moves.
function page(now, silent = 20) {
  const Date2 = { now: () => now };
  const make = new Function(
    "esc",
    "fmtSeconds",
    "PULSE_SILENT_SECONDS",
    "Date",
    "typedShown",
    "consoleMdIsProse",
    "linkifyText",
    "thinkRowHtml",
    // A tree that carries no ender answers null rather than throwing: the cases below then assert what the reader
    // SEES when nothing ends the row, which is the defect this file was written for.
    `${waitRegion}\n${lineHtmlSrc}\nreturn { waitLineHtml, waitLineWords, waitAgeSecs, lineHtml,` +
      ` waitBlockWords: typeof waitBlockWords === "function" ? waitBlockWords : null,` +
      ` endWaitRows: typeof endWaitRows === "function" ? endWaitRows : null };`,
  );
  return make(esc, fmtSeconds, silent, Date2, () => null, () => false, (t) => String(t), thinkRowHtml);
}

// What the page does when a block is drawn while the row waits. On a tree with no ender there is nothing to call, so
// the record is left exactly as lib/jobs.js wrote it - which is the row that kept ticking over the thought.
function afterBlock(p, rows, block, now) {
  return typeof p.endWaitRows === "function" ? p.endWaitRows(rows, { block, now }) : rows;
}

// The row lib/jobs.js pushes at subscribe, in the record's own shape.
const waitRow = (at) => ({ kind: "dim", lid: 7, at, wait: "gateway", text: "run started - the gateway has sent nothing yet" });
// The block the store poll draws: a thought, named `think:<at>` by both of its writers.
const thinkRow = (at, text = "Question: did the spawn work? Evidence: the queue digest says #1090 running") => ({
  kind: "think",
  lid: `think:${at}`,
  at,
  text,
  preview: true,
  live: true,
});
const initRow = { kind: "init", lid: 3, text: "run run_fixture · continuing session fixture · turn 29 · cwd /tmp" };
const thought = { kind: "think" };

// A gateway that accepts the run and then holds its event stream open, writing NOTHING: the measured case, and the one
// the screenshot was taken on.
async function silentRun(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-wait-reasoning-"));
  const home = process.env.HERMES_HOME;
  process.env.HERMES_HOME = path.join(dir, "hermes");
  const held = [];
  const frames = [];
  const server = createServer(async (req, res) => {
    const json = (data, code = 200) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(data));
    if (req.url === "/v1/capabilities") return json({ features: { run_submission: true, run_events_sse: true } });
    if (req.url === "/v1/runs" && req.method === "POST") {
      for await (const chunk of req) void chunk;
      return json({ run_id: "run_wait_reasoning" });
    }
    if (/\/events$/.test(req.url)) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      held.push(res);
      return;
    }
    if (/^\/v1\/runs\/[^/]+$/.test(req.url) && req.method === "GET") return json({ status: "running" });
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const config = { apiServer: { url: `http://127.0.0.1:${server.address().port}`, key: "fixture-key" }, jobsFile: path.join(dir, "jobs.json") };
  const store = new Jobs({ config, onLog: () => {}, onEvent: (evt) => frames.push(evt) });
  const summary = await store.create({ prompt: "wait for the gateway", thread: "wtgui-wait-reasoning", cwd: dir, existing: true, remoteWrite: "none" });
  t.after(async () => {
    for (const job of store.jobs.values()) store.settle(job, "cancelled", {});
    clearInterval(store.titleSweep);
    clearInterval(store.approvalSweep);
    clearInterval(store.approvalReconcile);
    clearTimeout(store.persistTimer);
    for (const res of held) res.destroy();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    if (home === undefined) delete process.env.HERMES_HOME;
    else process.env.HERMES_HOME = home;
  });
  return { store, frames, job: store.get(summary.id) };
}

// A store read that draws rows without any of them landing on the run's stream: what loadThinking does, and what the
// page's record looks like afterwards (the block at the console's tail, above or below the wait row depending on the
// merge - the ender does not care which).
const withThought = (rows, at) => [...rows, thinkRow(at)];

test("a thought ALONE ends the wait row, and lib/jobs.js never saw it", async (t) => {
  const f = await silentRun(t);
  const job = f.job;
  // The premise: the run's stream really has sent nothing, and the row says so.
  assert.equal(job.eventCount || 0, 0, "consume() has taken no event off the run's stream");
  assert.equal(f.store.waitLineOf(job)?.wait, "gateway", "the server's record is still waiting");
  const now = Number(f.store.waitLineOf(job).at) + 30_000;
  const p = page(now);
  const rows = withThought(job.lines.slice(), now - 1_000);
  const ended = afterBlock(p, rows, { kind: "think" }, now);
  assert.notEqual(ended, rows, "the rule wrote a new record");
  const row = ended.find((l) => l.wait === "blocked");
  assert.ok(row, "the wait row is ended, not left waiting over the thought");
  assert.equal(row.text, "a thought arrived after 30s - the gateway's stream has sent nothing");
  assert.equal(ended.filter((l) => l.wait).length, 1, "one row about one wait, still the same row");
  assert.equal(row.lid, f.store.waitLineOf(job).lid, "it keeps its lid, so a later annotation lands on the same node");
  // Drawn: no clock, no waiting mark, the sentence above the thought.
  const html = p.lineHtml(row);
  assert.doesNotMatch(html, /data-gwait|jl-gwait/, "the one-second clock has nothing to tick");
  assert.match(html, /a thought arrived after 30s - the gateway's stream has sent nothing/);
  assert.doesNotMatch(html, /the gateway has sent nothing yet|the run is still live/, "the waiting wording is gone");
});

test("a genuinely silent run keeps the row, stating the silence with its age", async (t) => {
  const f = await silentRun(t);
  const job = f.job;
  const line = f.store.waitLineOf(job);
  assert.ok(line, "the server drew the row at subscribe");
  assert.equal(job.eventCount || 0, 0, "no event, so nothing the stream can end it with");
  // No block was drawn, so no caller has a block to hand the rule: the row is untouched by identity.
  const p = page(Number(line.at) + 82_000);
  const rows = job.lines.slice();
  assert.equal(afterBlock(p, rows, null, Number(line.at) + 82_000), rows, "no block, no ending");
  const html = p.lineHtml(line);
  assert.match(html, /class="jl jl-dim jl-gwait"/);
  assert.match(html, /the run is still live - the gateway has sent nothing for /);
  assert.match(html, /data-gwait-age>1m 22s</, "the age is measured, not promised");
  assert.match(html, new RegExp(`data-gwait="${Number(line.at)}"`), "the stamp the clock ticks from survives");
});

test("a thought then a real event says 'arrived after Xs' once, on the one row", () => {
  const at = 1_000_000;
  const p = page(at + 34_000);
  // 1. the thought, drawn while the row waited.
  const seen = afterBlock(p, [initRow, waitRow(at), thinkRow(at + 30_000)], thought, at + 30_000);
  assert.match(seen.find((l) => l.wait).text, /^a thought arrived after 30s/);
  // 2. the run's stream answers later: lib/jobs.js noteFirstEvent rewrites THIS row (mode "set", same lid) with what
  //    it measured. The page's record merge is `{...row, ...line}`, which is what recordJobLine does.
  const annotated = seen.map((l) =>
    l.lid === 7 ? { ...l, wait: "first", text: "an event from the gateway arrived after 34s" } : l,
  );
  const after = afterBlock(p, annotated, thought, at + 40_000);
  assert.equal(after, annotated, "an ended row is not ended a second time");
  // One sentence, on one row: the arrived one the stream's ender wrote, never the thought's as well.
  const arrivals = after.filter((l) => /arrived after/.test(String(l.text || "")));
  assert.equal(arrivals.length, 1, "one row in the console says anything arrived");
  assert.equal(arrivals[0].text, "an event from the gateway arrived after 34s", "and it is the stream's own");
  assert.equal(after.filter((l) => /a thought arrived/.test(String(l.text || ""))).length, 0, "the thought's sentence is gone");
  const drawn = p.lineHtml(arrivals[0]);
  assert.match(drawn, /an event from the gateway arrived after 34s/);
  assert.doesNotMatch(drawn, /data-gwait|jl-gwait/, "the row is drawn as finished text, not as a clock");
  assert.equal(after.filter((l) => l.wait).length, 1, "still one row about one wait");
});

test("a turn that settles with no events keeps its 'never' sentence, even with a thought under it", async (t) => {
  const f = await silentRun(t);
  const job = f.job;
  const line = f.store.waitLineOf(job);
  assert.ok(line);
  f.store.settle(job, "cancelled", {});
  assert.equal(line.wait, "never", "the server wrote the verdict in the row it drew");
  assert.match(line.text, /^the run ended after \d+(\.\d+)?s with no event from the gateway$/);
  const p = page(Date.now());
  const rows = withThought(job.lines.slice(), Date.now());
  assert.equal(afterBlock(p, rows, thought, Date.now()), rows, "the page does not rewrite a verdict");
  const marked = rows.filter((l) => l.wait);
  assert.equal(marked.length, 1, "one row");
  const html = p.lineHtml(marked[0]);
  assert.match(html, /the run ended after .* with no event from the gateway/, "the settled sentence stands");
  assert.doesNotMatch(html, /data-gwait|jl-gwait/, "and it is not a clock");
});
