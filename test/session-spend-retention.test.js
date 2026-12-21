// WHAT THE SPEND STORE IS ALLOWED TO KEEP, AND HOW IT SURVIVES A FILE IT CANNOT READ (queue row 1334).
//
// `state/session-spend.json` is written one entry per settled session (queue row 1331) and nothing ever pruned it, so
// every card that was closed, renamed or deleted left its rows in the live state directory for ever. The store is the
// ONLY record of what a session cost once that session has been cleaned up, so a retention rule has to drop the growth
// without dropping the evidence:
//
//   KEEP every entry whose card is still open in the queue (any state but done), however old the entry is.
//   KEEP the entries of a card that closed inside the 30 day window, so a reader can still answer what it cost.
//   DROP the rest, and only the rest.
//
// The three cases below are the row's acceptance, one test each:
//
//   1. one open card, one card closed inside the window, one closed long ago: the first two survive and the third goes.
//      The OPEN card's entry is deliberately the OLDEST in the file (90 days), so a sweep that dropped by the entry's
//      own age instead of by its card's queue state fails this test rather than passing it by luck.
//   2. a truncated store is quarantined with its bytes intact and the store comes back EMPTY instead of throwing.
//   3. a second sweep changes nothing: no byte, no mtime, nothing dropped.
//
// The sweep runs at LOAD (lib/jobs.js constructor, so a panel boot is the only cost), which is why case 1 asserts on the
// store after `new Jobs(...)` and no explicit call: the boot is the sweep.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";
import { SESSION_SPEND_FILE } from "../lib/session-usage.js";

const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();
const CARD_OPEN = "assistant-3:1334";
const CARD_RECENT = "assistant-3:1340";
const CARD_OLD = "assistant-3:1350";

// One panel state directory: the job store this Jobs loads, the assistant's queue beside it (which is what says whether
// a card is open), and the spend store written by hand so the shape under test is the file on disk, not a helper.
function stateDir({ tasks = [], entries = null } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-spend-retention-"));
  writeFileSync(path.join(dir, "jobs.json"), JSON.stringify({ jobs: [] }), "utf8");
  const assistant = path.join(dir, "assistants", "assistant-3");
  mkdirSync(assistant, { recursive: true });
  writeFileSync(
    path.join(assistant, "queue.json"),
    JSON.stringify({ version: 1, nextId: 1400, tasks }, null, 1),
    "utf8",
  );
  const file = path.join(dir, SESSION_SPEND_FILE);
  if (entries) writeFileSync(file, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
  return { dir, file };
}

const task = ({ id, title, state, doneAt = null }) => ({ id, title, state, doneAt });

// A panel booted over that directory, with its own log lines captured (the sweep's line is one of them) and every
// clock cleared on the way out so the test leaves nothing running.
function boot(t, { dir }) {
  const logs = [];
  const jobs = new Jobs({
    config: { jobsFile: path.join(dir, "jobs.json") },
    onEvent: () => {},
    onLog: (line) => logs.push(String(line)),
  });
  t.after(() => {
    for (const clock of [jobs.titleSweep, jobs.approvalSweep, jobs.ownerSweep, jobs.clarifySweep, jobs.approvalReconcile]) {
      clearInterval(clock);
    }
    jobs.close("test teardown");
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  return { jobs, logs };
}

const sweepLines = (logs) => logs.filter((line) => line.startsWith("session spend: sweep "));
const spendOf = (file) => JSON.parse(readFileSync(file, "utf8"));

test("a sweep keeps an open card and a card closed inside the window, and drops one closed long ago", (t) => {
  const now = Date.now();
  const { dir, file } = stateDir({
    tasks: [
      task({ id: 1334, title: "still open", state: "running" }),
      task({ id: 1340, title: "closed five days ago", state: "done", doneAt: iso(now - 5 * DAY) }),
      task({ id: 1350, title: "closed ninety days ago", state: "done", doneAt: iso(now - 90 * DAY) }),
    ],
    entries: {
      // THE OLDEST ENTRY IN THE FILE, and it must survive: the card is still open, so its age is not a reason to drop it.
      "session-open": { cardId: CARD_OPEN, thread: "wtgui-open", sessionId: "session-open", usd: 1.25, estimated: false, at: iso(now - 90 * DAY) },
      "session-recent": { cardId: CARD_RECENT, thread: "wtgui-recent", sessionId: "session-recent", usd: 0.5, estimated: true, at: iso(now - 5 * DAY) },
      "session-old": { cardId: CARD_OLD, thread: "wtgui-old", sessionId: "session-old", usd: 9.75, estimated: false, at: iso(now - 90 * DAY) },
    },
  });
  assert.deepEqual(Object.keys(spendOf(file)).sort(), ["session-old", "session-open", "session-recent"], "three entries to start");
  const { logs } = boot(t, { dir });

  const after = spendOf(file);
  assert.deepEqual(
    Object.keys(after).sort(),
    ["session-open", "session-recent"],
    "the open card and the card closed five days ago survive; the card closed ninety days ago is dropped",
  );
  assert.equal(after["session-open"].usd, 1.25, "the surviving entry keeps its figure, not just its key");
  assert.equal(after["session-recent"].estimated, true, "and keeps the estimate marker the card prints a tilde from");

  // ONE LINE PER SWEEP, with the counts in and out, so growth is visible on the board and not only in the file's size.
  const lines = sweepLines(logs);
  assert.equal(lines.length, 1, "the boot sweep logged exactly one counts line");
  assert.match(lines[0], /in 3/, "the count going in");
  assert.match(lines[0], /out 2/, "the count coming out");
  assert.match(lines[0], /dropped 1/, "and what went");
  assert.match(lines[0], /1 open/, "the reason one entry was kept");
});

test("a corrupt store is quarantined with its bytes intact and the store resumes empty instead of throwing", (t) => {
  const { dir, file } = stateDir();
  // A TRUNCATED FILE: a write that lost the end of the document, which is what a kill inside an unatomic write leaves.
  const bad = `${JSON.stringify({ "session-open": { cardId: CARD_OPEN, usd: 1.25, at: iso(Date.now()) } }, null, 2)}\n`.slice(0, -14);
  writeFileSync(file, bad, "utf8");
  const badBytes = readFileSync(file);

  let logs = [];
  assert.doesNotThrow(() => {
    logs = boot(t, { dir }).logs;
  }, "an unreadable store must not take the boot down with it");

  // THE STORE RESUMES EMPTY: a parseable object with no entries, so the next read is a read rather than a failure.
  assert.deepEqual(spendOf(file), {}, "the live store comes back empty rather than throwing or keeping the bad bytes");

  // THE BAD BYTES ARE KEPT, beside the original, byte for byte.
  const backups = path.join(dir, "backups");
  const kept = readdirSync(backups);
  assert.equal(kept.length, 1, "exactly one quarantine copy");
  assert.deepEqual(readFileSync(path.join(backups, kept[0])), badBytes, "every byte of the unreadable file is kept");
  assert.doesNotMatch(kept[0], /[0-9]{11,}/, "and its name carries no long digit run, the pattern the provider's filter redacts");

  const lines = sweepLines(logs);
  assert.equal(lines.length, 1, "the sweep still logs one counts line");
  assert.match(lines[0], /quarantined/, "and says what it kept and where");
  assert.match(lines[0], /in 0/, "the store it resumed is empty");

  // A SECOND SWEEP DOES NOT QUARANTINE AGAIN, because the file it now reads is a clean empty store.
  assert.equal(readdirSync(backups).length, 1, "a clean store is not quarantined twice");
});

test("a sweep run twice changes nothing the second time", (t) => {
  const now = Date.now();
  const { dir, file } = stateDir({
    tasks: [
      task({ id: 1334, title: "still open", state: "running" }),
      task({ id: 1340, title: "closed five days ago", state: "done", doneAt: iso(now - 5 * DAY) }),
      task({ id: 1350, title: "closed ninety days ago", state: "done", doneAt: iso(now - 90 * DAY) }),
    ],
    entries: {
      "session-open": { cardId: CARD_OPEN, thread: "wtgui-open", sessionId: "session-open", usd: 1.25, estimated: false, at: iso(now - 90 * DAY) },
      "session-recent": { cardId: CARD_RECENT, thread: "wtgui-recent", sessionId: "session-recent", usd: 0.5, estimated: true, at: iso(now - 5 * DAY) },
      "session-old": { cardId: CARD_OLD, thread: "wtgui-old", sessionId: "session-old", usd: 9.75, estimated: false, at: iso(now - 90 * DAY) },
    },
  });
  const { jobs, logs } = boot(t, { dir });

  const bytes = readFileSync(file);
  const stamp = statSync(file).mtimeMs;
  assert.deepEqual(Object.keys(JSON.parse(String(bytes))).sort(), ["session-open", "session-recent"], "the boot sweep dropped the stale one");

  const second = jobs.sweepSessionSpend();
  const third = jobs.sweepSessionSpend();
  assert.equal(second.dropped, 0, "nothing left to drop");
  assert.equal(second.wrote, false, "and so nothing is written");
  assert.equal(second.in, second.out, "the counts agree: what went in is what came out");
  assert.equal(third.dropped, 0, "and the same on a third pass");
  assert.deepEqual(readFileSync(file), bytes, "not one byte of the store changes");
  assert.equal(statSync(file).mtimeMs, stamp, "and the file is not even touched, so a second panel's read is not invalidated");
  assert.equal(sweepLines(logs).length, 3, "a line per sweep, dropped or not");
  assert.match(sweepLines(logs)[2], /out 2/, "the later lines report the store as it stands");
});
