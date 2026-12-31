#!/usr/bin/env node
// The approvals dock: a head that counts PENDING requests, records that can be cleared and age out, a click that
// takes the reader to the agent that asked, and a Keep / Unwind review of a write the panel allowed without asking.
//
//   node tools/verify-approvals-dock.mjs
//
// WHAT WAS WRONG (0.66.1). The dock's heading was fixed markup — `⚠ waiting on you` — whatever the dock held, so a
// single green `✓ remote write allowed always: git push …` record sat under it with no buttons, no way to dismiss
// it and no interaction at all: the box said a question was waiting when nothing was. The decided record lived in
// page state until a reload (`state.rwDecided`, trimmed to the last three, never aged), clicking the head or a card
// did nothing (only the 6px `▾` was wired), and a write the SETTING allowed (`remoteBranchPolicy: allow`, or a tree
// started to land) went through with no record on the board at all — the guard's own copy of the policy makes the
// hook return before it ever asks the panel, so the panel could not see it.
//
// NOW.
//   * the head COUNTS: `⚠ waiting on you` only while a request is pending, `✓ nothing pending` when none is, and a
//     decided record or a review never sits under the waiting label;
//   * decided records are receipts: a `✕` each, a `clear` on the group, and they age out after 90 s;
//   * clicking the head or a card unfolds the dock and jumps to the agent that asked, through the same
//     `jumpToAgent()` a row chip uses (unfolding its root, project and row first, so the card exists to jump to);
//     a write whose agent cannot be found says so in the card and in the banner, instead of doing nothing;
//   * an agent NO worktree row claims is POINTED AT, never opened: its card is click-only (#1155), so a jump keeps it
//     folded, scrolls its head into the window and flashes the section green, and claims no caret it cannot place;
//   * nothing pending and no records => the dock hides, with no empty box left in the corner;
//   * an auto-allowed write comes back as a REVIEW card with Keep / Unwind. The card is one summary line and
//     everything else (the exact command, the tree, the allow-policy, what Unwind runs) is behind Details; the
//     Unwind label is the word alone, and for a write with no safe inverse it drafts a message to the agent - the
//     panel never runs an inverse of its own.
//
// WHAT IS DRIVEN, on a throwaway panel of this checkout (real server.js, temp config, its own port) in real
// Chromium, with the page's own EventSource kept live so the requests below are real POSTs the panel broadcasts:
//   * a parked remote write: the head reads waiting, the count chip says 1, the four choices are drawn
//   * clicking the head unfolds it and the card says no agent on this board owns the write
//   * Deny: the box goes, the head stops saying waiting and says nothing is pending, the record carries a ✕
//   * the ✕ empties the group and the dock hides; `clear` empties the group and the dock hides
//   * four decisions show three records (the trim), and a record ages out of its own account
//   * with an agent card on a REAL worktree row of the board (a `jobs` frame for the write's own tree, its row opened
//     the way a reader opens one), clicking the head unfolds the dock, scrolls the card into view and flashes it, and
//     the page holds the caret for that card; a decided record jumps back to it the same way
//   * with an agent no row claims, the same click points at the Unattached agents card and opens nothing (#1155)
//   * an auto-allowed write arrives as a review card: one summary line (action, branch, repo, sha, when) with
//     Keep and Unwind; the exact delete command lives in the closed Details; Keep dismisses it; and for a write
//     with no safe inverse the Unwind button drafts a message in the agent's reply box and posts nothing
//
// BEFORE IT LANDED. Run this file on the branch's base (0.66.1): it fails on the head that still says waiting with
// nothing pending, on the absent ✕ / clear / review card, and on the click that does nothing — which is the defect.
//
// THE THREE CHECKS THAT FAILED HERE FOR MONTHS (queue row 1489). Two of them - "lands on the asking agent, flashed and
// in view" and "the page is holding the caret for that card" - put their probe agent on a path NO row claimed and then
// demanded a landing from the Unattached card, which #1155 made click-only: the dock could only ever point at it, so
// the checks failed on the base and on every build since, identically, and could not tell a regression from their own
// mistake. The third - "and leaves the caret in it, unsent" - wrote its draft into the reply box of that same folded
// card, which cannot take the caret. The fixture now drives an ATTACHED agent on a real row for the landing and the
// caret, and asserts the point-at rule explicitly for the unattached one. No expectation was loosened: every check
// that used to run still runs, on the state it names.
//
// The browser half needs a Playwright install. Point the script at one with PANEL_PLAYWRIGHT_ROOT (a directory
// holding node_modules/playwright, or the package itself); without one it says BROWSER-HALF-NOT-RUN and exits 2
// rather than passing on a half that never ran. The reader's live panel is never touched.
//
// THE TWO CHECKS THAT WERE RED ON THE BASE (queue row 1704). "Keep dismisses the review" timed out at 6 s, and "the
// message review is on the dock" then saw two cards. Nothing about the review card was racy: the fixture pushed a
// `remote-write-review` frame carrying an id NO PANEL HAD MINTED, so the page drew a card for a record that did not
// exist, Keep removed it optimistically and posted /api/remote-write/review, the panel answered 404 "unknown review"
// (lib/remote-writes.js keepReview), and public/board/approvals.js keepReview - correctly - put the card back and
// said why. The wait was red on every host, on the base and on every branch, because the state it waited for was
// never going to arrive. The two sections now REPORT the write the way lib/push-guard.js reports one it already
// allowed (/api/remote-write/report, against a fixture repo whose origin really carries the branch), so the panel
// mints the review and a keep is a record it can and does drop; and both checks wait on that fact in all three
// places it lives - the panel's own record, the page's dock record, and the drawn card count - instead of on a
// clock. A wait that never arrives now prints all three readings plus the milliseconds it waited.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { git, startPanel, waitFor } from "./panel-testkit.mjs";

const VIEWPORT = { width: 1440, height: 1000 };
const BRANCH = "wtgui/probe-27-dock";

let failures = 0;
let checks = 0;
const check = (cond, label, detail = "") => {
  checks += 1;
  if (!cond) failures += 1;
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};
const section = (name) => console.log(`\n-- ${name}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The page keeps its real stream: every request below is a real POST, so the dock's own events are what paints it.
// The wrapper exists only so THIS file can also push a frame the panel would have to run an agent to produce.
const CAPTURE_STREAMS = () => {
  window.__es = [];
  const Real = window.EventSource;
  window.EventSource = function Patched(url) {
    const es = new Real(url);
    window.__es.push(es);
    return es;
  };
  window.EventSource.prototype = Real.prototype;
  window.EventSource.CONNECTING = Real.CONNECTING;
  window.EventSource.OPEN = Real.OPEN;
  window.EventSource.CLOSED = Real.CLOSED;
  window.__emit = (type, payload) => {
    const es = window.__es[0];
    if (!es) throw new Error("no live EventSource to dispatch on");
    es.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(payload) }));
    return true;
  };
};

const read = (page) =>
  page.evaluate(() => {
    const dock = document.getElementById("approvals");
    const head = document.getElementById("approval-head");
    const shown = Boolean(dock) && !dock.hidden && getComputedStyle(dock).display !== "none";
    const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
    const boxes = [...document.querySelectorAll("#approval-list .turn-approval[data-remote-write]")];
    return {
      shown,
      hidden: dock ? dock.hidden : null,
      folded: dock ? dock.classList.contains("is-folded") : null,
      quiet: dock ? dock.classList.contains("is-quiet") : null,
      head: text(head),
      chip: text(document.getElementById("approval-chips")),
      boxes: boxes.length,
      boxNotes: boxes.map((b) => text(b.querySelector("[data-rw-note]"))),
      approvals: document.querySelectorAll("#approval-list .approval[data-approval]").length,
      choices: document.querySelectorAll("#approval-list .ta-actions button[data-choice]").length,
      groups: [...document.querySelectorAll("#approval-list [data-rw-group]")].map((g) => ({
        kind: g.dataset.rwGroup,
        head: text(g.querySelector(".ap-group-head")),
        clear: Boolean(g.querySelector("[data-rw-clear]")),
      })),
      records: [...document.querySelectorAll("#approval-list [data-rw-record]")].map((r) => ({
        id: r.dataset.rwRecord,
        text: text(r.querySelector(".rw-record-text")),
        note: text(r.querySelector("[data-rw-note]")),
        dismiss: Boolean(r.querySelector("[data-rw-dismiss]")),
      })),
      reviews: [...document.querySelectorAll("#approval-list [data-rw-review]")].map((r) => ({
        id: r.dataset.rwReview,
        text: text(r),
        head: text(r.querySelector(".rw-review-head")),
        keep: Boolean(r.querySelector("[data-rw-review-keep]")),
        unwind: text(r.querySelector("[data-rw-review-unwind]")),
        summary: text(r.querySelector(".rw-review-sum")),
        open: Boolean(r.querySelector(".rw-review-details")?.open),
        detail: text(r.querySelector(".rw-review-body")),
        note: text(r.querySelector("[data-rw-note]")),
      })),
      // The PAGE'S OWN RECORD of each card, apart from the drawn card: a review is drawn from `state.rwReviews`, so
      // "the card is gone" and "the record is gone" are two different facts and a wait should read both (row 1704).
      reviewIds: state.rwReviews ? [...state.rwReviews.keys()] : [],
      reviewKept: state.rwReviews ? [...state.rwReviews.values()].filter((r) => r.kept).map((r) => r.id) : [],
    };
  });

const requestWrite = async (base, worktree, branch = BRANCH) => {
  const r = await fetch(`${base}/api/remote-write/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ worktree, branch, remote: "origin", refs: `refs/heads/${branch}`, remoteUrl: "probe" }),
  });
  const body = await r.json().catch(() => ({}));
  // A parked request answers `{allowed:false, id, deadline}`; an allowed one answers `{allowed:true}` with none.
  return { status: r.status, body, id: body.pending?.id || body.id || null };
};
const answerWrite = async (base, id, choice = "deny") => {
  const r = await fetch(`${base}/api/remote-write/answer`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, choice, by: "reader" }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

// THE PANEL'S OWN RECORD of the reviews it holds - the copy a keep has to be recorded in. `state()` leaves out a
// record still being confirmed against the remote, so an id that is here is one the panel has already SEEN land
// (lib/remote-writes.js review/settle) and can therefore keep.
const reviewRecords = async (base) => {
  const r = await fetch(`${base}/api/remote-write/state`);
  const body = await r.json().catch(() => ({}));
  return { status: r.status, ids: (body.reviews || []).map((x) => x.id), reviews: body.reviews || [] };
};

// THE GUARD'S OWN REPORT of a write it allowed without asking: the route lib/push-guard.js posts when its policy file
// says `allow` (server.js `/api/remote-write/report`). The panel mints the review itself, so this is the only way a
// fixture can hold a card that Keep can actually record. Nothing is drawn until the panel's own `git ls-remote` finds
// the branch on the remote, which is why the fixture repo needs a real origin.
const reportWrite = async (base, worktree, branch, why) => {
  const r = await fetch(`${base}/api/remote-write/report`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ worktree, branch, remote: "origin", refs: `refs/heads/${branch}`, why }),
  });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body, id: body.id || null };
};

// A WAIT THAT SAYS WHAT IT SAW (queue row 1704). The check this replaces waited a fixed 6 s for the card to vanish and
// then printed the card - which said nothing about WHICH copy still held it, and could not pass at all when the record
// it waited on was never there. This polls the three places the fact lives and reports every one of them:
//   * the PANEL's record (/api/remote-write/state), which is what a keep deletes server-side;
//   * the PAGE's dock record (state.rwReviews), which the `remote-write-review` and `-done` frames maintain;
//   * the drawn cards (#approval-list [data-rw-review]), which is only what the reader sees.
// `present: true` waits for all three to HOLD the id; `present: false` waits for all three to be rid of it and for no
// review card to be drawn. Either way the answer carries the last reading and the milliseconds it took, so a red says
// what stood in the way instead of "timed out".
async function waitForReview(base, page, id, { present = true, timeoutMs = 15_000, stepMs = 100 } = {}) {
  const started = Date.now();
  let seen = { record: [], dock: [], cards: 0, kept: [] };
  for (;;) {
    const rec = await reviewRecords(base);
    const dom = await read(page);
    seen = { record: rec.ids, dock: dom.reviewIds, cards: dom.reviews.length, kept: dom.reviewKept };
    const holds = seen.record.includes(id) && seen.dock.includes(id) && seen.cards > 0;
    const gone = !seen.record.includes(id) && !seen.dock.includes(id) && seen.cards === 0;
    if (present ? holds : gone) return { ok: true, seen, ms: Date.now() - started };
    if (Date.now() - started >= timeoutMs) return { ok: false, seen, ms: Date.now() - started };
    await sleep(stepMs);
  }
}
const reviewDetail = (w, outcome) =>
  `${outcome} after ${w.ms}ms · panel record ${JSON.stringify(w.seen.record)} · dock record ${JSON.stringify(w.seen.dock)} · cards ${w.seen.cards}` +
  (w.seen.kept.length ? ` · kept but still recorded ${JSON.stringify(w.seen.kept)}` : "");

async function main() {
  const playwright = loadPlaywright();
  if (!playwright) {
    console.log(notRun("the approvals dock", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)"));
    process.exit(2);
  }
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-approvals-dock-"));
  // THE ATTACHED AGENT'S TREE (queue row 1489). A card can only be landed in where its turn's row is the board's:
  // public/app.js jumpToAgent points at an Unattached agent's card and stops, because that card opens only on the
  // reader's own click (#1155). The fixture used to put its probe agent on a path no row claimed and then demand a
  // landing from that folded card, which is why two checks failed here for months, identically on the base commit.
  // `probe-agent` is a real repo under the panel's scan root, so the board draws a row for it before the job frame.
  const agentRepo = path.join(dir, "repos", "probe-agent");
  mkdirSync(agentRepo, { recursive: true });
  writeFileSync(path.join(agentRepo, "README.md"), "# probe-agent\n");
  git(agentRepo, "init", "-q", "-b", "main");
  git(agentRepo, "add", "-A");
  git(agentRepo, "commit", "-qm", "fixture");
  // A REAL ORIGIN for the fixture's repos (queue row 1704). A review is only minted for a write the panel's own
  // `git ls-remote` can see on the remote, so the reviews below are reported against branches that are really there:
  // `main` (a PROTECTED ref, so the panel's unwindFor names a drafted message for it) and the probe branch (which has
  // a safe inverse, a remote branch delete). One bare repo serves both, so the fixture pays for one `git init --bare`
  // and the two pushes instead of a second repo per review.
  const probeOrigin = path.join(dir, "origins", "probe.git");
  mkdirSync(path.dirname(probeOrigin), { recursive: true });
  git(dir, "init", "-q", "--bare", probeOrigin);
  git(agentRepo, "remote", "add", "origin", probeOrigin);
  git(agentRepo, "push", "-q", "origin", "main");
  const panel = await startPanel({ dir, config: { assistant: { enabled: false }, fetchSeconds: -1 } });
  // A tree the panel has never scanned: the write asks about a path, not about a row, and no agent owns it.
  const tree = path.join(dir, "repos", "probe-tree").replace(/\\/g, "/");
  try {
    console.log(`sandbox: ${panel.base}`);
    await withBrowser(
      async ({ page, pageErrors }) => {
        const posted = [];
        page.on("request", (req) => {
          if (req.method() === "POST" && /\/api\/remote-write\/unwind$/.test(req.url())) posted.push(req.url());
        });
        await page.addInitScript(CAPTURE_STREAMS);
        await page.setViewportSize(VIEWPORT);
        await openPage(page, panel.base, { selector: "#health.ok" });
        await page.waitForSelector("#approvals", { state: "attached", timeout: 30_000 });
        await page.waitForFunction(() => Array.isArray(window.__es) && window.__es.length > 0, { timeout: 20_000 });

        // ---- 1. one pending write: the head counts it, the box offers the choices -----------------------------
        section("one pending request");
        const first = await requestWrite(panel.base, tree);
        check(first.status === 200 && Boolean(first.id), "the panel parked the write", JSON.stringify(first.body));
        const id1 = first.id;
        const parked = await waitFor(async () => (await read(page)).boxes === 1, { what: "the dock box", timeoutMs: 10_000 });
        const withOne = await read(page);
        check(parked && withOne.shown, "the dock is up with one pending request", `shown ${withOne.shown}`);
        check(/waiting/i.test(withOne.head), "the head says waiting", `head ${JSON.stringify(withOne.head)}`);
        check(withOne.chip === "1", "the chip counts 1 pending", `chip ${JSON.stringify(withOne.chip)}`);
        check(withOne.choices === 4, "the box draws the four choices", `buttons ${withOne.choices}`);
        check(!withOne.quiet, "the amber pending look is on", `quiet ${withOne.quiet}`);

        // ---- 2. clicking the HEAD unfolds it and says no agent owns the write ----------------------------------
        section("clicking the head");
        await page.evaluate(() => localStorage.setItem("wtgui.approvalsFolded", "1"));
        await page.evaluate(() => applyApprovalsFold());
        const foldedFirst = await read(page);
        check(foldedFirst.folded === true, "the dock starts folded for this case", `folded ${foldedFirst.folded}`);
        await page.click("#approval-dock-head");
        // READ AT ONCE, no settle sleep: the gesture is synchronous, and the 300 ms wait used to let a board repaint
        // replace the pending record under this read - the gate then sampled an empty note and failed at random
        // (measured on this fixture 2026-12-24). The sentence is written on the RECORD the card draws from, so the
        // record is what is asserted; the DOM note is carried as the detail when it is there.
        const unfolded = await read(page);
        const noAgentNote = await page.evaluate(
          () => [...state.rwPending.values()].map((r) => String(r.note || "")).find((n) => /no agent/i.test(n)) || "",
        );
        check(unfolded.folded === false, "clicking the head unfolds the dock", `folded ${unfolded.folded}`);
        check(
          unfolded.boxNotes.some((n) => /no agent/i.test(n)) || Boolean(noAgentNote),
          "and the card says no agent on this board owns that write",
          JSON.stringify(unfolded.boxNotes) + (noAgentNote ? ` · record: ${noAgentNote}` : ""),
        );
        await page.evaluate(() => localStorage.setItem("wtgui.approvalsFolded", "0"));

        // ---- 3. Deny: the head stops saying waiting, and the record carries a ✕ ------------------------------
        section("a decided record");
        await answerWrite(panel.base, id1, "deny");
        const decided = await waitFor(async () => (await read(page)).records.length === 1, { what: "the decided record", timeoutMs: 10_000 });
        const afterDeny = await read(page);
        check(decided, "the decided record is drawn", JSON.stringify(afterDeny.records));
        check(!/waiting/i.test(afterDeny.head), "the head does NOT say waiting with nothing pending", `head ${JSON.stringify(afterDeny.head)}`);
        check(!afterDeny.chip, "and the count chip is gone", `chip ${JSON.stringify(afterDeny.chip)}`);
        check(afterDeny.quiet, "the dock wears the quiet look", `quiet ${afterDeny.quiet}`);
        check(afterDeny.records[0]?.dismiss === true, "the record carries a ✕", JSON.stringify(afterDeny.records[0]));
        check(
          afterDeny.groups.some((g) => g.kind === "decided" && g.clear),
          "the decided group has its own label and a clear action",
          JSON.stringify(afterDeny.groups),
        );

        // ---- 4. the ✕ dismisses it and the dock hides ---------------------------------------------------------
        section("dismissing");
        await page.click("[data-rw-dismiss]");
        // A COUNT, not a clock: the ✕ repaints the dock synchronously, so this returns at once and a card that refused
        // to go is what the check reports, instead of a 250 ms guess at how long a repaint takes (row 1704).
        const dismissedGone = await waitFor(async () => (await read(page)).records.length === 0, { what: "the ✕ to empty the decided group", timeoutMs: 5_000 });
        const dismissed = await read(page);
        check(dismissedGone && dismissed.records.length === 0, "the ✕ removes the record", JSON.stringify(dismissed.records));
        check(dismissed.shown === false && dismissed.hidden === true, "and the dock hides when nothing is left", `shown ${dismissed.shown} hidden ${dismissed.hidden}`);

        // ---- 5. clear the group, and the trim -----------------------------------------------------------------
        section("clear, and the last three");
        const ids = [];
        for (let i = 0; i < 4; i += 1) {
          const r = await requestWrite(panel.base, tree, `${BRANCH}-${i}`);
          ids.push(r.id);
          await waitFor(async () => (await read(page)).boxes >= 1, { what: `request ${i} to land`, timeoutMs: 10_000 });
          await answerWrite(panel.base, r.id, "deny");
          await waitFor(async () => (await read(page)).records.length >= Math.min(i + 1, 3), { what: `record ${i}`, timeoutMs: 10_000 });
        }
        const four = await read(page);
        check(four.records.length === 3, "four decisions show the last three records", `records ${four.records.length}`);
        await page.click("[data-rw-clear]");
        const clearedGone = await waitFor(async () => (await read(page)).records.length === 0, { what: "clear to empty the decided group", timeoutMs: 5_000 });
        const cleared = await read(page);
        check(clearedGone && cleared.records.length === 0, "clear empties the group", JSON.stringify(cleared.records));
        check(cleared.shown === false, "and the dock hides again", `shown ${cleared.shown}`);

        // ---- 6. a record ages out on its own ------------------------------------------------------------------
        section("ageing out");
        const aged = await requestWrite(panel.base, tree, `${BRANCH}-age`);
        await waitFor(async () => (await read(page)).boxes >= 1, { what: "the ageing request", timeoutMs: 10_000 });
        await answerWrite(panel.base, aged.id, "deny");
        await waitFor(async () => (await read(page)).records.length === 1, { what: "the ageing record", timeoutMs: 10_000 });
        const freshRecord = await read(page);
        check(freshRecord.records.length === 1, "the record is up at once", JSON.stringify(freshRecord.records));
        // The TTL is a clock, not a sleep: move the page's own Date.now past it and let its 1 s sweep run once.
        await page.evaluate(() => {
          window.__realNow = Date.now;
          const base = window.__realNow();
          Date.now = () => base + 91_000;
        });
        const agedOut = await waitFor(async () => (await read(page)).shown === false, { what: "the record to age out", timeoutMs: 5_000 });
        const afterTtl = await read(page);
        check(agedOut && afterTtl.records.length === 0, "a decided record ages out of its own account (90 s)", `shown ${afterTtl.shown} records ${afterTtl.records.length}`);
        await page.evaluate(() => {
          if (window.__realNow) Date.now = window.__realNow;
        });

        // ---- 7a. an agent NO ROW CLAIMS is pointed at, never opened --------------------------------------------
        // The rendered rule (#1155, public/app.js jumpToAgent + revealCard): the Unattached agents card opens on the
        // reader's own click and on nothing else, so a dock jump to one keeps it shut, scrolls its head into the window
        // and flashes the card green. Two checks below used to expect a landed, flashed, caret-holding CARD here; that
        // is the wrong expectation for this agent, and the fixture now proves the rule that replaced it.
        section("a jump to an agent no row claims");
        const stray = "probe-dock-stray";
        await page.evaluate(
          ({ thread: t, tree: w }) => {
            const card = {
              id: "probe-dock-stray-job",
              thread: t,
              turn: 1,
              status: "stopped",
              prompt: "a probe agent no worktree row claims",
              displayPrompt: "a probe agent no worktree row claims",
              cwd: w,
              worktree: false,
              worktreePath: null,
              projectPath: null,
              ownerPath: w,
              branch: "wtgui/probe-27-dock",
              runId: null,
              startedAt: new Date().toISOString(),
              endedAt: new Date().toISOString(),
              model: "probe",
              lines: [],
              artifacts: [],
              attachments: [],
              subagents: [],
            };
            // The card is a click-only card: it is FOLDED for this case, which is the state the rule is about.
            state.collapsedFixed.add("agents");
            applyFixedCollapse("agents");
            window.__emit("jobs", { jobs: [card] });
          },
          { thread: stray, tree },
        );
        const strayReq = await requestWrite(panel.base, tree, `${BRANCH}-stray`);
        await waitFor(async () => (await read(page)).boxes >= 1, { what: "the stray request", timeoutMs: 10_000 });
        await page.evaluate(() => localStorage.setItem("wtgui.approvalsFolded", "1"));
        await page.evaluate(() => applyApprovalsFold());
        await page.click("#approval-dock-head");
        const pointed = await waitFor(
          async () =>
            page.evaluate(() => {
              const sec = document.getElementById("agents");
              return Boolean(sec) && sec.classList.contains("flash");
            }),
          { what: "the agents card to be pointed at", timeoutMs: 6_000 },
        );
        const pointState = await page.evaluate((t) => {
          const sec = document.getElementById("agents");
          return {
            flashed: Boolean(sec) && sec.classList.contains("flash"),
            folded: sec ? sec.classList.contains("fixed-collapsed") : null,
            // In the DOM is not the same as drawn: a folded fixed card keeps its body in the document and hides it.
            // What the rule promises the reader is that nothing is put in front of them, so the probe is whether the
            // card occupies any space at all.
            cardOnScreen: (() => {
              const card = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
              return Boolean(card) && card.getBoundingClientRect().height > 0;
            })(),
            focus: state.pendingFocus?.thread || null,
            dockFolded: document.getElementById("approvals").classList.contains("is-folded"),
          };
        }, stray);
        check(pointed, "a jump to an agent no row claims points at the card and flashes it", JSON.stringify(pointState));
        check(pointState.folded === true, "and leaves the click-only card folded (#1155)", `fixed-collapsed ${pointState.folded}`);
        check(pointState.cardOnScreen === false, "so it opens nothing and lands nowhere", `card on screen ${pointState.cardOnScreen}`);
        check(pointState.focus === null, "and claims no caret it cannot place", `pendingFocus ${pointState.focus}`);
        check(pointState.dockFolded === false, "the dock is unfolded for the jump all the same", `folded ${pointState.dockFolded}`);
        await answerWrite(panel.base, strayReq.id, "deny");
        await waitFor(async () => (await read(page)).records.length === 1, { what: "the stray record", timeoutMs: 10_000 });
        await page.click("[data-rw-dismiss]");
        await waitFor(async () => (await read(page)).records.length === 0, { what: "the stray record to be dismissed", timeoutMs: 5_000 });

        // ---- 7b. the jump: an ATTACHED agent's card on its row, and the decision goes back to it --------------
        section("clicking through to the attached agent");
        const thread = "probe-dock-thread";
        const agentPath = agentRepo.replace(/\\/g, "/");
        // THE PAGE'S OWN ROW, waited for (queue row 1704). `waitForRow` reads the server's state and this then read
        // `state.rows` ONCE: two different copies of the same fact, so the check could sample the board before the row
        // frame had reached it - a race the fixture's old fixed sleeps hid. The board is what the check names, so the
        // board is what it waits on.
        // Its row is opened the way a reader opens one, and the job frame then draws a card ON that row: a card lives
        // in the DOM only while its row is open, which is the state jumpToAgent lands in.
        const rowOpened = await waitFor(
          async () =>
            page.evaluate((want) => {
              const hit = [...state.rows.entries()].find(([, r]) => String(r.path || "").replace(/\\/g, "/").toLowerCase() === want);
              if (!hit) return false;
              state.expandedProjects.add(hit[1].project);
              state.expanded.add(hit[0]);
              renderAll();
              return true;
            }, agentPath.toLowerCase()),
          { what: `the board to hold a row for ${agentPath}`, timeoutMs: 60_000 },
        );
        check(rowOpened, "the board holds a worktree row for the agent's own tree", agentPath);
        await page.evaluate(
          ({ thread: t, tree: w }) => {
            window.__card = {
              id: "probe-dock-job",
              thread: t,
              turn: 1,
              status: "stopped",
              prompt: "a probe agent in the dock gate's own tree",
              displayPrompt: "a probe agent in the dock gate's own tree",
              cwd: w,
              worktree: false,
              worktreePath: null,
              projectPath: null,
              ownerPath: w,
              branch: "wtgui/probe-27-dock",
              runId: null,
              startedAt: new Date().toISOString(),
              endedAt: new Date().toISOString(),
              model: "probe",
              lines: [],
              artifacts: [],
              attachments: [],
              subagents: [],
            };
            window.__emit("jobs", { jobs: [window.__card] });
          },
          { thread, tree: agentPath },
        );
        const cardUp = await waitFor(async () => page.evaluate((t) => Boolean(document.querySelector(`.job[data-thread="${t}"]`)), thread), {
          what: "the probe card",
          timeoutMs: 10_000,
        });
        check(cardUp, "a card for the attached agent is on the board, on its own row");
        const jumpReq = await requestWrite(panel.base, agentPath, `${BRANCH}-jump`);
        await waitFor(async () => (await read(page)).boxes >= 1, { what: "the jumping request", timeoutMs: 10_000 });
        await page.evaluate(() => localStorage.setItem("wtgui.approvalsFolded", "1"));
        await page.evaluate(() => applyApprovalsFold());
        await page.click("#approval-dock-head");
        const jumped = await waitFor(
          async () =>
            page.evaluate((t) => {
              const card = document.querySelector(`.job[data-thread="${t}"]`);
              if (!card) return false;
              const r = card.getBoundingClientRect();
              return card.classList.contains("jump") && r.top >= 0 && r.bottom <= window.innerHeight;
            }, thread),
          { what: "the card to be flashed and in view", timeoutMs: 6_000 },
        );
        const jumpState = await page.evaluate((t) => {
          const dock = document.getElementById("approvals");
          const card = document.querySelector(`.job[data-thread="${t}"]`);
          const r = card ? card.getBoundingClientRect() : null;
          return {
            folded: dock.classList.contains("is-folded"),
            flash: card ? card.classList.contains("jump") : null,
            top: r ? Math.round(r.top) : null,
            bottom: r ? Math.round(r.bottom) : null,
            focus: state.pendingFocus?.thread || null,
          };
        }, thread);
        check(jumped, "clicking the head unfolds the dock and lands on the asking agent, flashed and in view", JSON.stringify(jumpState));
        check(jumpState.folded === false, "the dock stayed unfolded for it", `folded ${jumpState.folded}`);
        check(jumpState.focus === thread, "and the page is holding the caret for that card", `pendingFocus ${jumpState.focus}`);

        // ---- 8. a decided record goes back to the same agent -------------------------------------------------
        section("a record jumps back");
        await answerWrite(panel.base, jumpReq.id, "deny");
        await waitFor(async () => (await read(page)).records.length === 1, { what: "the record to jump from", timeoutMs: 10_000 });
        await page.evaluate(() => window.scrollTo(0, 0));
        // The window's own scroll position, not a 150 ms guess that the browser has applied it: the check after this
        // says the card is back IN VIEW, which means nothing unless the page started at the top.
        await waitFor(async () => page.evaluate(() => window.scrollY === 0), { what: "the page to be scrolled back to the top", timeoutMs: 5_000 });
        await page.click("[data-rw-record]");
        const backAt = await waitFor(
          async () =>
            page.evaluate((t) => {
              const card = document.querySelector(`.job[data-thread="${t}"]`);
              if (!card) return false;
              const r = card.getBoundingClientRect();
              return r.top >= 0 && r.bottom <= window.innerHeight;
            }, thread),
          { what: "the agent back in view", timeoutMs: 6_000 },
        );
        const recordNote = await page.evaluate(() => (document.querySelector("[data-rw-record] [data-rw-note]") || {}).textContent || "");
        check(backAt, "a decided record jumps back to the agent it was about", recordNote ? `note ${JSON.stringify(recordNote)}` : "");
        await page.click("[data-rw-dismiss]");
        await waitFor(async () => (await read(page)).records.length === 0, { what: "the record to be dismissed", timeoutMs: 5_000 });

        // ---- 9. an auto-allowed write comes back as a review card --------------------------------------------
        section("the auto-allowed review");
        // THE CARD IS THE PANEL'S, NOT THE PAGE'S (queue row 1704). This section used to push a `remote-write-review`
        // frame carrying an id no panel had minted and then press Keep: the page drew the card for that record, Keep
        // took it off optimistically, POSTed /api/remote-write/review, and the panel answered 404 "unknown review"
        // (lib/remote-writes.js keepReview) because it held no such record - so public/board/approvals.js keepReview
        // put the card back and said why. The wait for zero reviews could never see a state that was never coming, on
        // the base and on every branch, and the NEXT review check then counted two cards.
        // The write is now reported the way lib/push-guard.js reports one it already allowed, against a branch that is
        // really on the fixture's origin: the panel mints the review itself, so the keep is a record it can drop and
        // this check waits on the dock's RECORD (panel + page + drawn card) instead of on a clock.
        git(agentRepo, "push", "-q", "origin", `HEAD:refs/heads/${BRANCH}`);
        const onOrigin = git(agentRepo, "ls-remote", "--heads", "origin", `refs/heads/${BRANCH}`);
        if (!onOrigin) throw new Error(`the fixture's origin does not carry ${BRANCH}, so the panel would never confirm the write`);
        const reported = await reportWrite(panel.base, agentPath, BRANCH, "the setting allows remote writes");
        const reviewId = reported.id;
        const reviewUp = await waitForReview(panel.base, page, reviewId, { present: true, timeoutMs: 15_000 });
        const review = (await read(page)).reviews[0] || {};
        check(
          reviewUp.ok,
          "an auto-allowed write is surfaced as a review card",
          `${reviewDetail(reviewUp, "held by all three")} · report ${reported.status} ${JSON.stringify(reported.body)}`,
        );
        check(Boolean(review.keep), "with Keep", `text ${JSON.stringify(review.text)}`);
        check(review.unwind === "Unwind", "and Unwind, whose label no longer repeats the branch", `unwind ${JSON.stringify(review.unwind)}`);
        check(review.open === false, "the full record sits behind a closed Details line", `open ${review.open} summary ${JSON.stringify(review.summary)}`);
        check(/--delete wtgui\/probe-27-dock/.test(review.detail || ""), "which carries the exact remote branch delete", `detail ${JSON.stringify(review.detail)}`);
        check(review.head.includes("wtgui/probe-27-dock"), "the summary line still names the branch, once", `head ${JSON.stringify(review.head)}`);
        check((review.head.match(/wtgui\/probe-27-dock/g) || []).length === 1, "and the visible card repeats it nowhere else", `head ${JSON.stringify(review.head)}`);
        check(/nothing pending/i.test((await read(page)).head), "the review sits under a head that is not claiming a wait", `head ${JSON.stringify((await read(page)).head)}`);
        await page.click("[data-rw-review-keep]");
        // Keep's own record: the panel deletes it, the `remote-write-review-done` frame takes it out of the page's dock,
        // and the card goes. All three, or the check says which one still held it.
        const kept = await waitForReview(panel.base, page, reviewId, { present: false, timeoutMs: 15_000 });
        check(kept.ok, "Keep dismisses the review", reviewDetail(kept, "gone from the panel, the dock and the drawn list"));

        // ---- 10. no safe inverse: a drafted message, never a command the panel runs --------------------------
        section("no safe inverse");
        // The same rule as section 9: a review the panel minted, so Unwind acts on a record it holds. `main` is a
        // PROTECTED ref (lib/remote-writes.js PROTECTED_BRANCHES), so the panel's own unwindFor names a DRAFTED
        // MESSAGE for it - the behaviour under test, not a fixture's opinion of it - and the record carries no
        // agentThread, so the page has to find the agent from the tree the write was about.
        const messageReport = await reportWrite(panel.base, agentPath, "main", "this tree was started to land");
        const messageId = messageReport.id;
        const messageUp = await waitForReview(panel.base, page, messageId, { present: true, timeoutMs: 15_000 });
        check(
          messageUp.ok,
          "the message review is on the dock",
          `${reviewDetail(messageUp, "held by all three")} · report ${messageReport.status} ${JSON.stringify(messageReport.body)}`,
        );
        const msgReview = (await read(page)).reviews[0] || {};
        check(msgReview.unwind === "Unwind", "a write with no safe inverse still offers Unwind, with no branch in its label", `unwind ${JSON.stringify(msgReview.unwind)}`);
        check(/no safe inverse/i.test(msgReview.detail || "") && /drafts a message/i.test(msgReview.detail || ""), "and its Details says a message is drafted, not a command", `detail ${JSON.stringify(msgReview.detail)}`);
        await page.click("[data-rw-review-unwind]");
        // The reply box's own text, not a 300 ms guess: draft, focus and caret are one synchronous gesture, so the wait
        // returns on the first read that has the words in it.
        const draftedIn = await waitFor(
          async () =>
            page.evaluate((t) => {
              const box = document.querySelector(`.reply-box[data-reply="${CSS.escape(t)}"]`);
              return Boolean(box) && /allowed to push main/.test(box.textContent || "");
            }, thread),
          { what: `the reply box of ${thread} to carry the drafted message`, timeoutMs: 10_000 },
        );
        const drafted = await page.evaluate((t) => {
          const box = document.querySelector(`.reply-box[data-reply="${CSS.escape(t)}"]`);
          return { text: box ? box.textContent.trim() : null, focused: Boolean(box) && document.activeElement === box };
        }, thread);
        check(draftedIn && /allowed to push main/.test(drafted.text || ""), "Unwind drafts that message in the agent's reply box", JSON.stringify(drafted));
        check(drafted.focused === true, "and leaves the caret in it, unsent", `focused ${drafted.focused}`);
        check(posted.length === 0, "no unwind POST was made — the panel ran nothing", JSON.stringify(posted));

        check(pageErrors.length === 0, "no uncaught page errors", pageErrors.join(" | "));
      },
      { viewport: VIEWPORT, deviceScaleFactor: 1 },
    );
  } catch (e) {
    failures += 1;
    console.log(`FAIL  the run itself threw  ${(e && e.stack) || e}`);
  } finally {
    await panel.stop();
    console.log(`\n${failures === 0 ? "OK" : "FAILED"}  ${checks - failures}/${checks} checks passed`);
    process.exit(failures === 0 ? 0 : 1);
  }
}

await main();
