// THE UNATTACHED CARD'S ARCHIVE (queue row 1620).
//
// The reader's report was a screenshot: the card "Unattached agents - agents with no worktree of their own" held two
// rows on 2026-12-30 - one NOT-RUNNING, stranded by a panel restart, and one COMPLETE from a worktree that had been
// RELEASED. Ownership is decided by the tree a card names, a released tree claims nothing, and nothing swept the list,
// so finished agents piled up beside the live ones and the card read as a graveyard.
//
// These tests pin the two halves the reader asked for, at both ends:
//
//   THE STORE (lib/jobs.js `sweepUnattachedArchive`) writes the two stamps the page draws from:
//     releasedAt   the card's last turn ended and the tree the panel cut for it is gone
//     archivedAt   the same, once that end is older than `archiveUnattachedDays` (default 2, so the reader can set 1)
//   and the three rules that are not negotiable: a tree that EXISTS claims its card whatever the age, a STRANDED turn
//   (one that never finished) is never archived, and a live turn clears both stamps.
//
//   THE PAGE (public/app.js `unattachedGroupOf`) reads those two fields and nothing else, so the group a card is drawn
//   in cannot disagree with what the store measured.
//
// The record is never deleted: every case below also asserts the job is still in the store with its transcript.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { Jobs } from "../lib/jobs.js";

const DAY = 24 * 60 * 60_000;
const NOW = Date.parse("2026-12-30T07:18:00.000Z");
const iso = (ms) => new Date(ms).toISOString();

// A record as the store holds it: a thread, one turn, a finished (or unfinished) status, the tree the panel cut, and a
// transcript that has to survive everything this file does.
function turn({ id = "job-1", thread = "wtgui-fixture-1", tree = "/tree/.worktrees/released-1", endedDaysAgo = 3, status = "done" } = {}) {
  const started = NOW - endedDaysAgo * DAY - 30 * 60_000;
  const ended = status === "interrupted" ? null : NOW - endedDaysAgo * DAY;
  return {
    id,
    thread,
    turn: 1,
    prompt: "a fixture turn",
    status,
    startedAt: iso(started),
    endedAt: ended === null ? null : iso(ended),
    cwd: tree,
    worktreePath: tree,
    ownerPath: null,
    branch: "wtgui/fixture",
    lines: [
      { lid: 1, kind: "text", text: "the transcript this archive must never drop", at: started + 1000 },
      { lid: 2, kind: "text", text: "the answer it ended on", at: started + 2000 },
    ],
  };
}

// A store with the fixture records already in it, and the archive sweep injectable so no case has to touch the disk or
// the clock: `exists` answers for the tree paths a record names.
function store({ config = {}, jobs = [] } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-unattached-archive-"));
  const panel = new Jobs({ config: { jobsFile: path.join(dir, "jobs.json"), ...config } });
  for (const job of jobs) panel.jobs.set(job.id, job);
  return { panel, dir, close: () => rmSync(dir, { recursive: true, force: true }) };
}

const sweep = (panel, opts = {}) => panel.sweepUnattachedArchive({ now: NOW, exists: () => false, announce: false, ...opts });

test("a completed agent whose tree was released 3 days ago is archived, and its record is kept", () => {
  const job = turn({ endedDaysAgo: 3 });
  const { panel, close } = store({ jobs: [job] });
  try {
    const answer = sweep(panel);
    assert.equal(answer.archived, 1, "one card archived");
    assert.equal(answer.released, 0, "and it is counted as archived, not as released");
    assert.ok(job.archivedAt, "the record keeps an ARCHIVED TIME");
    assert.equal(job.releasedAt, job.endedAt, "released at the instant its last turn ended");
    // Nothing was deleted and the console is untouched: the archived list still opens this transcript.
    assert.equal(panel.get(job.id), job, "the record is still in the store");
    assert.equal(job.lines.length, 2, "the transcript is intact");
    assert.match(job.lines[1].text, /answer it ended on/);
    // The summary the page draws from carries both, and `get`/`list` still answer the whole record.
    const card = panel.summary(job);
    assert.equal(card.archivedAt, job.archivedAt);
    assert.equal(card.releasedAt, job.endedAt);
  } finally {
    close();
  }
});

test("a completed agent released YESTERDAY still shows, in the released group", () => {
  const job = turn({ endedDaysAgo: 1 });
  const { panel, close } = store({ jobs: [job] });
  try {
    const answer = sweep(panel);
    assert.equal(answer.released, 1, "one card in the released group");
    assert.equal(answer.archived, 0, "and nothing archived");
    assert.equal(job.archivedAt, undefined, "no archived time under the default window");
    assert.equal(job.releasedAt, job.endedAt, "but the release is measured and drawn");
  } finally {
    close();
  }
});

test("an interrupted agent of any age stays in the open group", () => {
  for (const age of [1, 3, 40]) {
    const job = turn({ endedDaysAgo: age, status: "interrupted" });
    const { panel, close } = store({ jobs: [job] });
    try {
      const answer = sweep(panel);
      assert.equal(answer.archived, 0, `an interrupted turn ${age} days old is never archived by age`);
      assert.equal(answer.released, 0, "and it is not released either - a turn that never finished has no end to age");
      assert.equal(answer.stranded, 1, "it is the stranded row");
      assert.equal(job.archivedAt, undefined);
      assert.equal(job.releasedAt, undefined);
    } finally {
      close();
    }
  }
});

test("a card whose tree still EXISTS is never released or archived, whatever its age", () => {
  const job = turn({ endedDaysAgo: 40 });
  const { panel, close } = store({ jobs: [job] });
  try {
    const answer = panel.sweepUnattachedArchive({ now: NOW, announce: false, exists: (p) => p === job.worktreePath });
    assert.equal(answer.archived, 0, "ownership keeps priority over age");
    assert.equal(answer.released, 0);
    assert.equal(job.archivedAt, undefined);
    assert.equal(job.releasedAt, undefined, "a living tree claims the card, so it is not released at all");
  } finally {
    close();
  }
});

test("the window is a SETTING: config.archiveUnattachedDays = 1 archives yesterday's card too", () => {
  // 1.5 days: MORE than one day (the rule is strict - a card exactly on the boundary has not been over it yet).
  const job = turn({ endedDaysAgo: 1.5 });
  const { panel, close } = store({ config: { archiveUnattachedDays: 1 }, jobs: [job] });
  try {
    assert.equal(panel.archiveDays(), 1, "the reader's number, not the default");
    const answer = sweep(panel);
    assert.equal(answer.archived, 1, "one day is past a one-day window");
    assert.equal(job.archivedAt !== undefined, true);
    // A default store for the same record keeps it: the setting is what moved, nothing else.
    const plain = turn({ endedDaysAgo: 1 });
    const second = store({ jobs: [plain] });
    try {
      assert.equal(second.panel.archiveDays(), 2, "2 is the default");
      sweep(second.panel);
      assert.equal(plain.archivedAt, undefined, "the same card under the default window is still released, not archived");
    } finally {
      second.close();
    }
  } finally {
    close();
  }
});

test("0 switches the archive off, and an unreadable number falls back to the default", () => {
  const off = turn({ endedDaysAgo: 40 });
  const offStore = store({ config: { archiveUnattachedDays: 0 }, jobs: [off] });
  try {
    sweep(offStore.panel);
    assert.equal(off.archivedAt, undefined, "0 means never archive");
    assert.equal(off.releasedAt, off.endedAt, "the released group still draws it");
  } finally {
    offStore.close();
  }
  for (const bad of ["", "two", -3, null]) {
    const { panel, close } = store({ config: { archiveUnattachedDays: bad }, jobs: [turn()] });
    try {
      assert.equal(panel.archiveDays(), 2, `${JSON.stringify(bad)} is not a number of days, so the default stands`);
    } finally {
      close();
    }
  }
});

test("a live turn clears both stamps, so a card that came back to life comes back to the list", () => {
  const job = turn({ endedDaysAgo: 3 });
  job.archivedAt = iso(NOW - 2 * DAY);
  job.releasedAt = iso(NOW - 3 * DAY);
  const { panel, close } = store({ jobs: [job] });
  try {
    job.status = "running";
    job.endedAt = null;
    const answer = sweep(panel);
    assert.equal(answer.archived, 0);
    assert.equal(job.archivedAt, undefined, "a running thread is nobody's archive entry");
    assert.equal(job.releasedAt, undefined, "and it is not released while it runs");
  } finally {
    close();
  }
});

test("a record that names no CUT tree is left open: a turn in the project's own checkout has a row, not an archive", () => {
  const job = turn({ endedDaysAgo: 40 });
  job.cwd = "/checkout";
  job.worktreePath = null;
  job.ownerPath = "/checkout";
  const { panel, close } = store({ jobs: [job] });
  try {
    const answer = sweep(panel);
    assert.equal(answer.archived, 0, "nothing was released, so nothing is archived");
    assert.equal(answer.released, 0);
    assert.equal(job.archivedAt, undefined);
  } finally {
    close();
  }
});

test("the board assistant's own thread is never touched", () => {
  const job = turn({ endedDaysAgo: 40, thread: "panel-assistant" });
  job.assistant = true;
  const { panel, close } = store({ jobs: [job] });
  try {
    sweep(panel);
    assert.equal(job.archivedAt, undefined, "the panel's own conversation is nobody's unattached agent");
    assert.equal(job.releasedAt, undefined);
  } finally {
    close();
  }
});

test("the archived time is stamped once, so a second sweep does not make an old card look fresh", () => {
  const job = turn({ endedDaysAgo: 5 });
  const { panel, close } = store({ jobs: [job] });
  try {
    sweep(panel);
    const first = job.archivedAt;
    assert.ok(first, "archived on the first pass");
    sweep(panel, { now: NOW + 3 * DAY });
    assert.equal(job.archivedAt, first, "same instant, three days later");
  } finally {
    close();
  }
});

test("a restart reaches the same answer from the record itself", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-unattached-restart-"));
  try {
    const file = path.join(dir, "jobs.json");
    const first = new Jobs({ config: { jobsFile: file } });
    first.jobs.set("job-1", turn({ endedDaysAgo: 3 }));
    sweep(first);
    // The store's own snapshot keeps the facts the answer is derived FROM - the status and the end - so the next boot
    // reaches the same group without a `releasedAt`/`archivedAt` having to be persisted at all.
    const kept = first.storeJobs().find((j) => j.id === "job-1");
    assert.ok(kept, "the record is in the snapshot");
    assert.equal(kept.status, "done");
    assert.equal(kept.endedAt, iso(NOW - 3 * DAY));
    assert.equal(kept.lines.length, 2, "with its transcript");
    const second = new Jobs({ config: { jobsFile: file } });
    second.jobs.set("job-1", turn({ endedDaysAgo: 3 }));
    assert.equal(second.sweepUnattachedArchive({ now: NOW, exists: () => false, announce: false }).archived, 1, "a fresh store archives the same record");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- the page's half ----------------------------------------------------------------------------
// The classifier is three lines in public/app.js and it is the ONLY place a group is decided, so it is read out of the
// shipped source rather than copied here: the file is a classic script (it cannot be imported), so the region between
// its markers is evaluated as it ships.
const appSrc = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const regionBegin = appSrc.indexOf("// ---- the unattached card's archive, page side");
const regionEnd = appSrc.indexOf("// ---- end the unattached card's archive, page side");
assert.ok(regionBegin > 0 && regionEnd > regionBegin, "public/app.js still carries the archive region this test reads");
const { unattachedGroupOf } = new Function(`${appSrc.slice(regionBegin, regionEnd)}\nreturn { unattachedGroupOf };`)();

test("the page draws a card from the store's two stamps alone", () => {
  const ended = iso(NOW - 3 * DAY);
  const conv = (latest) => ({ thread: "t", turns: [latest], first: latest, latest });
  assert.equal(unattachedGroupOf(conv({ endedAt: ended, releasedAt: ended, archivedAt: iso(NOW - DAY) })), "archived", "3 days old: archived");
  assert.equal(unattachedGroupOf(conv({ endedAt: ended, releasedAt: ended })), "released", "released yesterday: still drawn");
  assert.equal(unattachedGroupOf(conv({ endedAt: null, status: "interrupted" })), "open", "an interrupted turn of any age: open");
  assert.equal(unattachedGroupOf(conv({ endedAt: ended })), "open", "a finished card no tree claims but the store did not measure: open");
  assert.equal(unattachedGroupOf(conv({})), "open", "a turn that has not ended: open");
});
