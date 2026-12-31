// The header's Clarify button and its history popup, proved headless at 1440x900 and at 768 wide.
// HARNESS: LIVE GATE. `npm run verify:clarify-history`.
//
//   node tools/verify-clarify-history.mjs                # this checkout
//   node tools/verify-clarify-history.mjs --keep         # leave the sandbox on disk
//   node tools/verify-clarify-history.mjs --out <dir>    # where the screenshots go
//
// THE BRIEF, and the section that proves each line:
//
//   1. THE CONTROLS, in order and in colour. Assistant search, the Hot Agent pen, Clarify, Collisions: the purple
//      button is the third, sitting between the pen and Collisions, and its colour is the header's violet rather than
//      the grey the other controls use. The controls beside it are unchanged (the pen still has its glyph and its own
//      keys, Collisions still reads "Collisions"), and the removed Human control is proved absent with its badge and
//      its Settings tab.
//   2. THE ROWS, by state. The store is seeded newest first with an unanswered question, an answered one and a
//      CANCELED one. The unanswered row is in full colour, carries its marker, both choices and the no-preference
//      answer last (each a real button, because the popup ANSWERS a card, not only lists it), and names the agent,
//      the tree and the assistant. The answered row is greyed, the answer the reader chose is its loudest element and
//      the question sits muted behind it. The cancelled row says "cancelled after 16m" and is NOT greyed as answered.
//   3. THE HONEST CAP, AND THE BOUNDED READ. Sixty rows in the store: the popup's own request asks the route for one
//      page (fifty), so a first open draws fifty and the footer says "showing 50 of 60" with Show all beside it (the
//      unit test covers 137, the store keeps 400). Show all is the one deliberate read of the rest, and the sections
//      that follow press it when they are about the whole store rather than about the page.
//   3c. THE SEARCH BOX. The box under the head is the Links box - an input, an x and a count - and it narrows the list
//      through the board's ONE matcher (public/core/link-search.js): typed with real keys, a space means AND and is
//      still a character, a quoted phrase keeps its space, two words the other way round match nothing. The count beside
//      it is the MATCHED records (fifty-four of sixty while the cap draws fifty, over a store Show all has loaded), the
//      head keeps the store's total, the caret and the value survive the repaint that rebuilds the rows, Escape clears
//      before it closes, and the popup is screenshotted narrowed.
//   3b. THE POPUP ANSWERS A CARD. The seeded open row's choices are real buttons (the two offered, then no-preference),
//      a press sends the card's own turn, answer and prompt id to POST /api/jobs/answer, the row becomes its receipt
//      in place (answered, the label, the time), and the waiting count and the store both read settled. Nothing is
//      stubbed at the route: the panel answers through the same path a turn's card uses.
//   4. LANDING ON THE ASKING TURN. The unanswered row belongs to the OLDEST of eight turns, so clicking it has to page
//      the card back to that turn: the project opens, the row unfolds, the turn is unfolded and on screen, its question
//      box is centred and ringed purple, its first choice takes the caret, and the AGENT'S ROW wears the purple row
//      flash (the worktree link's own animation, in the header's colour). The answered row, on a turn that is NOT the
//      current one, opens that turn too rather than only the agent.
//   5. THE SIZE IS REMEMBERED. The panel resizes from its corner handle, and the size is written to localStorage
//      `wtgui.clarify.rect`; Escape closes it and hands the caret back; reopening restores that size.
//   6. KEYBOARD. Enter on the button opens it, ArrowDown steps one row per press, ArrowUp steps back, Enter opens the
//      row under the caret, Escape closes.
//   7. NO CLIPPING AT 768. At 768x900 the panel is inside the viewport on all four edges, the page has no horizontal
//      scroll, and the list does not overflow sideways.
//   7b. THE REPLIED ROW LANDS ON THE TURN THE READER WROTE. A row the panel recorded as answered in a reply opens the
//      REPLY turn, unfolded and on screen, with the reader's own words on it - never the turn that ASKED (queue row
//      1748: the row's attempts carry the same turn the item does).
//   8. A RESTART DOES NOT EMPTY IT. The panel is stopped and booted again on the same state folder; the route still
//      answers 60 rows and the answered one keeps its answer, because the list reads the stored record and never
//      re-derives it from the live prompts. AND THE PARK SURVIVES THE RESTART: the job store keeps no live prompt, so
//      the restored card re-adopts its clarify park from the run's own pending control and the open row still reads
//      open - quoted from the job store on the check's own line.
//
// WHAT IS REAL HERE. The server is this checkout's server.js on its own port and its own state folder; the page is the
// one it serves; the store is the same `clarify-history.json` the panel writes in life, read through
// /api/clarify/history. Nothing fabricates page state: the clicks, the drag, the keys and the localStorage reads are
// the page's own.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { ROOT, freePort, startPanel, waitFor, waitForState } from "./panel-testkit.mjs";
import { loadPlaywright, withBrowser } from "./browser.mjs";
import { captureDir } from "./capture-dir.mjs";

const argv = process.argv.slice(2);
const argOf = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};
const keep = argv.includes("--keep");
const outDir = argOf("out", captureDir("clarify-history", "docs/assets/clarify-history"));
const dir = argOf("dir", path.join(os.tmpdir(), "wag-clarify-history-sandbox"));
mkdirSync(outDir, { recursive: true });
// A clean fixture every run: the worktree add and the store seed both assume an empty folder.
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

let checks = 0;
let failures = 0;
const ok = (label, cond, detail = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${label}${detail ? `: ${detail}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${label}${detail ? ` - ${detail}` : ""}`);
  }
};
const is = (label, got, want) => ok(label, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
const note = (t) => console.log(`      ${t}`);
// THE CARD'S OWN VOCABULARY (row 1705, and the row this file answers). The popup draws the state as a WORD in the
// card's band - `.ch-band .ch-mark.ch-state` - and the word for a row still parked on its turn is "unanswered". A gate
// that compared the band against a printed phrase ("● unanswered") is what rotted when the band landed; a gate that
// reads the word and the RECORD side by side cannot pass on a card whose band says one thing and whose store row says
// another, which is the failure this comparison exists to catch.
const bandWord = (state, late = false) => (String(state || "") === "open" ? (late ? "late" : "unanswered") : String(state || ""));
const section = (t) => console.log(`\n-- ${t}`);
const shot = (name) => path.join(outDir, name);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- the fixture: one project, one worktree, eight turns ---------------------------------------------------------
const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=Gate", "-c", "user.email=gate@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
  });
const repos = path.join(dir, "repos");
const project = path.join(repos, "demo");
const worktree = path.join(project, ".worktrees", "wt-clarify");
mkdirSync(repos, { recursive: true });
mkdirSync(project, { recursive: true });
git(project, "init", "-q", "-b", "main");
writeFileSync(path.join(project, "README.md"), "the gate's project\n", "utf8");
git(project, "add", "-A");
git(project, "commit", "-q", "-m", "fixture: one commit");
git(project, "worktree", "add", "-q", "-b", "wt/clarify", worktree);

const now = Date.now();
const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
const THREAD = "wt-agent-thread";
const TREE = "wt-clarify";
const turns = [];
for (let i = 1; i <= 8; i += 1) {
  // t1 is the OLDEST turn (two hours ago) and the one an unanswered question belongs to, so a landing on it has to page
  // a card that opens on its newest page back to an older one. t8 is the current turn.
  const at = now - (9 - i) * 15 * MIN;
  const t = {
    id: `t${i}`,
    thread: THREAD,
    turn: i,
    origin: "worker",
    status: "done",
    startedAt: iso(at),
    endedAt: iso(at + 4 * MIN),
    lastActiveAt: iso(at + 4 * MIN),
    prompt: `turn ${i}: work in the tree`,
    finalMessage: `turn ${i} finished`,
    cwd: worktree,
    ownerPath: worktree,
    worktreePath: worktree,
    worktree: TREE,
    branch: "wt/clarify",
    title: "the clarify gate's agent",
    lines: [],
  };
  if (i === 1) {
    // t1 is PARKED: the unanswered history row has to open the box that is still on the card, not a turn that merely
    // remembers having asked. A restart reconciler keeps this one open because the prompt is still on the job.
    t.status = "running";
    t.runId = "run-gate";
    t.endedAt = null;
    t.lastActiveAt = iso(now - 5 * MIN);
    t.question = {
      key: `clarify:t1:p1`,
      requestId: "p1",
      question: "Land it on the turn that asked, or only on the agent?",
      choices: ["the turn that asked", "only the agent"],
      links: [],
      multiSelect: false,
      base: "",
      timeoutSeconds: 3600,
      deadline: now + 50 * MIN,
      at: iso(now - 20 * MIN),
      reasks: 0,
      lastAskedAt: null,
    };
  }
  if (i === 2) {
    // t2 is the reader's own REPLY: the tailor-made evidence that a question which closed unanswered was answered in
    // the reply box. It is a real job record with the origin a reply carries (`assistant-reply` by `reader`), so the
    // route's own reply evidence finds it without the gate touching the store, and it keeps the fixture at eight turns
    // (so t1 is still the oldest and still has to be paged in).
    t.reply = true;
    t.origin = { kind: "assistant-reply", by: "reader" };
    t.prompt = "yes, push it once the docs pair lands";
    t.finalMessage = "pushed";
    t.startedAt = iso(now - 80 * MIN);
    t.endedAt = iso(now - 76 * MIN);
    t.lastActiveAt = iso(now - 76 * MIN);
  }
  turns.push(t);
}
const jobsStore = { version: 3, savedAt: iso(now), jobs: turns };

// The history: an unanswered pair, an answered row and a cancelled row in the first three places, then 57 older rows
// so the 50-row cap has something honest to say. `seq` is the order the page draws, newest first.
const entry = (n, over) => ({
  seq: 60 - n,
  key: `clarify:seed:${n}`,
  requestId: `seed-${n}`,
  jobId: "t1",
  thread: THREAD,
  agent: "the clarify gate's agent",
  tree: TREE,
  treePath: worktree.replace(/\\/g, "/"),
  project: "demo",
  assistantId: "assistant-1",
  assistantName: "Assistant #1",
  question: `seeded question ${n}?`,
  choices: ["yes", "no"],
  multiSelect: false,
  links: [],
  base: "",
  askedAt: iso(now - 2 * HOUR - n * MIN),
  deadline: null,
  timeoutSeconds: null,
  reasks: 0,
  status: "answered",
  answer: "yes",
  answeredBy: "reader",
  answeredAt: iso(now - 2 * HOUR - n * MIN + 3 * MIN),
  closedWhy: "",
  closedAt: iso(now - 2 * HOUR - n * MIN + 3 * MIN),
  ...over,
});
const history = {
  version: 1,
  // Highest first: seq 60 is the newest row, so the three rows the gate reads are the first three drawn.
  seq: 60,
  entries: [
    entry(1, {
      seq: 60,
      key: "clarify:t1:p1",
      requestId: "p1",
      jobId: "t1",
      question: "Land it on the turn that asked, or only on the agent?",
      choices: ["the turn that asked", "only the agent"],
      askedAt: iso(now - 20 * MIN),
      deadline: now + 50 * MIN,
      timeoutSeconds: 3600,
      status: "open",
      answer: "",
      answeredBy: "",
      answeredAt: null,
      closedWhy: "",
      closedAt: null,
    }),
    entry(2, {
      seq: 59,
      key: "clarify:t6:p2",
      requestId: "p2",
      jobId: "t6",
      question: "Which side of the merge goes first?",
      choices: ["the tree", "main"],
      askedAt: iso(now - 40 * MIN),
      status: "answered",
      answer: "the tree, then main",
      answeredBy: "reader",
      answeredAt: iso(now - 39 * MIN),
      closedWhy: "",
      closedAt: iso(now - 39 * MIN),
    }),
    entry(3, {
      seq: 58,
      key: "clarify:t3:p3",
      requestId: "p3",
      jobId: "t3",
      question: "Should this turn keep waiting on the reader?",
      choices: ["wait", "stop"],
      askedAt: iso(now - 60 * MIN),
      status: "closed",
      answer: "",
      answeredBy: "",
      answeredAt: null,
      closedWhy: "cancelled",
      closedAt: iso(now - 60 * MIN + 16 * MIN),
    }),
    // A GENUINE MISS: closed with no answer and no record that one landed. A reader's reply turn (t2) does exist LATER
    // on this same thread, which is exactly what the popup must never pair with it: a later turn is not an answer, so
    // this row keeps saying "closed unanswered" while the replied row below says how its answer actually arrived.
    entry(4, {
      seq: 57,
      key: "clarify:t4:p4",
      requestId: "p4",
      jobId: "t4",
      question: "Did the runner report the cached build?",
      choices: ["it did", "it did not"],
      askedAt: iso(now - 120 * MIN),
      status: "closed",
      answer: "",
      answeredBy: "",
      answeredAt: null,
      closedWhy: "closed unanswered",
      closedAt: iso(now - 110 * MIN),
    }),
    // ANSWERED IN A REPLY: the panel delivered the answer as a turn, and the store RECORDED it - status answered,
    // `via: "reply"`, and the reply turn (t2) it landed on. That record is the only thing that may draw this row: the
    // popup no longer pairs a closed card with the next turn on its thread, so without these fields this row would
    // (correctly) read closed unanswered.
    entry(5, {
      seq: 56,
      key: "clarify:t5:p5",
      requestId: "p5",
      jobId: "t5",
      question: "Was the tag pushed for the docs pair?",
      choices: ["push it", "leave it"],
      askedAt: iso(now - 90 * MIN),
      // THE STORE HOLDS IT CLOSED, and the read's recorded reply is what draws it as replied
      // (lib/clarify-history.js `withRecordedReply`: only a CLOSED row with a reply record takes the replied state;
      // an answered row stays answered and says "answered in a reply" from `via`). This is the shape the page draws
      // the replied row from, so a fixture that answers it by hand stops proving the row at all.
      status: "closed",
      answer: "",
      answeredBy: "",
      answeredAt: null,
      closedWhy: "closed unanswered",
      closedAt: iso(now - 80 * MIN),
      reply: { jobId: "t2", thread: THREAD, at: iso(now - 80 * MIN), text: "yes, push it once the docs pair lands" },
    }),
    // THE SAME QUESTION TWICE: closed unanswered at 35m, then asked again at 26m and answered. These two rows are ONE
    // item, and it must read ANSWERED - never one answered row beside a "closed unanswered" one.
    entry(6, {
      seq: 54,
      key: "clarify:t6:p6a",
      requestId: "p6a",
      jobId: "t6",
      question: "Should the runner skip the cached build when the tree is clean?",
      choices: ["skip it", "rebuild anyway"],
      askedAt: iso(now - 35 * MIN),
      status: "closed",
      answer: "",
      answeredBy: "",
      answeredAt: null,
      closedWhy: "closed unanswered",
      closedAt: iso(now - 34 * MIN),
    }),
    entry(7, {
      seq: 55,
      key: "clarify:t7:p6b",
      requestId: "p6b",
      jobId: "t7",
      question: "Should the runner skip the cached build when the tree is clean?",
      choices: ["skip it", "rebuild anyway"],
      askedAt: iso(now - 26 * MIN),
      status: "answered",
      answer: "skip the cache, it is clean",
      answeredBy: "reader",
      answeredAt: iso(now - 25 * MIN),
      closedWhy: "",
      closedAt: iso(now - 25 * MIN),
    }),
    ...Array.from({ length: 54 }, (_, i) => entry(i + 8, { seq: 53 - i, askedAt: iso(now - 3 * HOUR - i * 7 * MIN) })),
  ],
};
const logs = path.join(dir, "logs");
mkdirSync(logs, { recursive: true });
// THE SEED AS IT WAS. Section 10 boots the sandbox again to answer the seeded open card, and a panel that has already
// written the answer into the store (or settled the question on its job) must not be able to bleed into it: these two
// strings are what every later boot is restored from, so "the seeded state" means one thing for the whole gate.
const seededJobs = JSON.stringify(jobsStore, null, 1);
const seededHistory = JSON.stringify(history, null, 1);
writeFileSync(path.join(logs, "jobs.json"), seededJobs, "utf8");
writeFileSync(path.join(logs, "clarify-history.json"), seededHistory, "utf8");
writeFileSync(path.join(logs, "assistants.json"), JSON.stringify({ version: 1, assistants: [{ id: "assistant-1", name: "Assistant #1", threadId: "panel-assistant", rules: [] }] }, null, 1), "utf8");
note(`fixture: ${turns.length} turns on ${TREE}, ${history.entries.length} history rows (open, answered, cancelled, a miss, a reply, one question asked twice, then 54 older)`);

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-HALF-NOT-RUN: no playwright on this machine, so nothing was checked in a page");
  process.exit(2);
}

// A stub Runs API holding ONE parked run. The panel re-attaches to it after the boot reconcile, which keeps t1 live
// (an interrupted card draws no question box, so an unanswered row would land on nothing to answer), and the SSE hold
// keeps the re-attach from settling the run on its own.
const stubPort = await freePort();
const stub = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const json = (code, body) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  };
  // The panel asks the listener what it can do before it trusts it with a restored run (lib/jobs.js `probe`), and a
  // 404 there is a transport verdict, not a missing run: without this the card is left `unknown` and its question
  // reads closed. The same shape tools/verify-clarify-reask.mjs answers with.
  if (url.pathname === "/v1/capabilities") {
    return json(200, {
      version: "clarify-history-stub",
      features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_cwd: true },
    });
  }
  if (url.pathname.endsWith("/events")) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.write(": attached\n\n");
    const hold = setInterval(() => {
      try {
        res.write(": hold\n\n");
      } catch {
        clearInterval(hold);
      }
    }, 1000);
    req.on("close", () => clearInterval(hold));
    return;
  }
  const m = /^\/v1\/runs\/([^/]+)/.exec(url.pathname);
  if (m && decodeURIComponent(m[1]) === "run-gate") {
    return json(200, {
      run_id: "run-gate",
      status: "running",
      pending_controls: [{ kind: "clarify", prompt_id: "p1", question: "Land it on the turn that asked, or only on the agent?" }],
    });
  }
  return json(404, { error: { message: "no such run" } });
});
await new Promise((r) => stub.listen(stubPort, "127.0.0.1", r));
const API = { url: `http://127.0.0.1:${stubPort}`, key: "gate-key" };

let panel = await startPanel({ dir, keep: true, config: { apiServer: API } });
try {
  await waitForState(
    panel.base,
    (s) =>
      (s.projects || []).some((p) =>
        (p.worktrees || []).some((w) => String(w.path || "").replace(/\\/g, "/").toLowerCase().endsWith("/wt-clarify")),
      ),
    "the fixture worktree row",
    { timeout: 40_000 },
  );
  const before = await (await fetch(`${panel.base}/api/clarify/history`)).json();
  is("the route answers the seeded history, newest first", before.entries.slice(0, 3).map((e) => e.status), ["open", "answered", "closed"]);
  is("the route reports the honest total", before.total, 60);

  await withBrowser(async ({ page }) => {
    // Any throw this feature causes is a defect, not noise: the page's own errors are collected and named at the end.
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e && e.message ? e.message : e)));
    page.on("console", (m) => {
      if (m.type() === "error" && /clarify/i.test(m.text())) pageErrors.push(m.text());
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(panel.base, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#btn-clarify", { timeout: 45_000 });
    // A fresh profile draws every project folded and the Agents card closed, so the board is expanded the way a reader
    // would: the project's own bar, then the card. Both are the page's own toggles, not a state edit, and the head only
    // exists once the first snapshot has painted, so the wait is on the HEAD and not on the static shell.
    await page.waitForSelector('.project-head[data-toggle-project="demo"]', { timeout: 45_000 });
    await page.evaluate(() => {
      if (!state.expandedProjects.has("demo")) document.querySelector('.project-head[data-toggle-project="demo"]')?.click();
      if (state.collapsedFixed.has("agents")) document.querySelector('[data-toggle-fixed="agents"]')?.click();
    });
    await page.waitForSelector("tr.row", { timeout: 30_000 });
    // No card wait here: the fixture's turns are ATTACHED to the worktree, so their card lives inside that row's detail
    // and only mounts when the row opens. The row is opened by the history click itself (that is the landing), and the
    // section that reads the card polls for it after that press. This is the reader's own path, not a pre-warmed one.

    const control = async () =>
      page.evaluate(() => {
        const btn = document.getElementById("btn-clarify");
        const collisions = document.getElementById("btn-collisions");
        const pen = document.getElementById("ha-search-open");
        const assistant = document.getElementById("btn-assistant");
        const pos = (a, b) => {
          if (!a || !b) return null;
          const r = a.compareDocumentPosition(b);
          return r & Node.DOCUMENT_POSITION_FOLLOWING ? "before" : "after";
        };
        const cs = btn ? getComputedStyle(btn) : null;
        return {
          present: Boolean(btn),
          purple: cs ? cs.color : null,
          border: cs ? cs.borderTopColor : null,
          bg: cs ? cs.backgroundColor : null,
          // The LABEL, not the whole button: the badge is a second child of the same button and its count is read
          // on its own below.
          label: btn ? (btn.querySelector(".cl-label")?.textContent.trim() ?? btn.textContent.trim()) : null,
          // The four controls of the brief, in the order the header draws them.
          order: {
            penBeforeClarify: pos(pen, btn),
            clarifyBeforeCollisions: pos(btn, collisions),
            assistantBeforePen: pos(assistant, pen),
          },
          humanGone: !document.getElementById("btn-human") && !document.getElementById("human-badge") && !document.getElementById("settings-tab-human"),
          penLabel: pen ? pen.getAttribute("aria-label") : null,
          penGlyph: Boolean(pen && pen.querySelector("svg.ha-search-glyph")),
          clarifyAria: btn ? { haspopup: btn.getAttribute("aria-haspopup"), expanded: btn.getAttribute("aria-expanded") } : null,
          wired: btn ? btn.dataset.wired || null : null,
        };
      });

    // THE BUTTON'S COUNT, read from the page before the popup is ever opened: the number is on the header, not behind a
    // press. `clarifyPendingCount` is the same function the painting code reads, so this is not a parallel count.
    const button = async () =>
      page.evaluate(() => {
        const btn = document.getElementById("btn-clarify");
        const badge = document.getElementById("clarify-badge");
        const cs = getComputedStyle(btn);
        return {
          badgePresent: Boolean(badge),
          badgeHidden: badge ? badge.hidden : null,
          badgeText: badge ? badge.textContent.trim() : null,
          hasUnanswered: btn.classList.contains("has-unanswered"),
          bg: cs.backgroundColor,
          border: cs.borderTopColor,
          count: typeof clarifyPendingCount === "function" ? clarifyPendingCount() : null,
          aria: btn.getAttribute("aria-label"),
        };
      });
    // The count is a read of its own route, so it lands a moment after the page does; the wait is on the number the
    // button is painted from rather than on a fixed sleep.
    for (let i = 0; i < 60; i += 1) {
      if ((await button()).count === 1) break;
      await sleep(250);
    }

    section("1. the control: fourth in the header, purple");
    const c = await control();
    ok("the Clarify control exists and app.js wired it", c.present && c.wired === "1", JSON.stringify({ present: c.present, wired: c.wired }));
    is("the header's own order: assistant, pen, Clarify, Collisions", [c.order.assistantBeforePen, c.order.penBeforeClarify, c.order.clarifyBeforeCollisions], ["before", "before", "before"]);
    is("the label reads Clarify", c.label, "Clarify");
    // While a question waits the button is HIGHLIGHTED, so its text is the light violet over the violet border; the
    // quiet state (zero waiting) is the button's own violet, and section 9 reads that one for itself.
    is("its colour is the header's light violet while a question waits", c.purple, "rgb(231, 214, 255)");
    ok("its border is purple too, not the grey the other controls use", c.border === "rgb(163, 113, 247)", JSON.stringify({ border: c.border }));
    is("the Hot Agent pen is untouched", { label: c.penLabel, glyph: c.penGlyph }, { label: "Hot Agent search (Ctrl+Shift+Q)", glyph: true });
    ok("the Human control is gone, with its badge and its Settings tab", c.humanGone === true);
    is("it starts closed and says so", c.clarifyAria, { haspopup: "dialog", expanded: "false" });

    // 1b. THE COUNT ON THE BUTTON, while one question is waiting: the badge is on, it reads 1 (one ITEM, not one ask),
    // and the button wears the violet wash. The zero state is proved at the end, after the store stops waiting.
    const btn1 = await button();
    is("the badge is on and reads the items waiting, not the attempts", [btn1.badgePresent, btn1.badgeHidden, btn1.badgeText, btn1.count], [true, false, "1", 1]);
    ok("the button is highlighted while something is unanswered", btn1.hasUnanswered === true, JSON.stringify({ class: btn1.hasUnanswered, bg: btn1.bg }));
    is("the highlight is the header's violet wash", btn1.bg, "rgb(42, 31, 69)");
    ok("and its label says what is waiting", /^Clarify - 1 question waiting on you\./.test(String(btn1.aria)), btn1.aria);

    // The header crop, for the report: the four controls at the size the reader sees them.
    const bar = await page.locator("header.topbar").boundingBox();
    if (bar) await page.screenshot({ path: shot("01-four-controls-1440.png"), clip: { x: Math.max(0, bar.x), y: Math.max(0, bar.y), width: Math.min(1440, bar.width), height: Math.min(120, bar.height + 10) } });
    await page.screenshot({ path: shot("00-board-1440.png") });

    section("2. the rows: an unanswered pair, an answered row and a cancelled one");
    await page.click("#btn-clarify");
    await page.waitForSelector("#clarify-pop:not([hidden]) .ch-row", { timeout: 10_000 });
    // THE POPUP PAINTS THE WARM HEAD FIRST AND THE PAGE READ RECONCILES IT (public/clarify-history.js
    // `clarifyHistoryOpen`). The head carries no `attempts` - that is the whole point of the light projection - and its
    // count says "reading…" while the page read is in flight, so a claim about the fold or the store's total has to be
    // made after that read LANDS. Without this wait the two were read off the head's paint: measured here as
    // ["reading…", null, null] on a boot where the local read took longer than the click, then correct a moment later.
    // A wait, not a check: the claims below are about the read's own shape, and this only says when it is there to read.
    const readLanded = await page
      .waitForFunction(() => String(document.getElementById("ch-count")?.textContent || "").trim() !== "reading…", { timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    if (!readLanded) console.log("      (the popup never stopped reading before the list was judged)");
    const rows = async () =>
      page.evaluate(() => {
        const pop = document.getElementById("clarify-pop");
        const list = document.getElementById("ch-list");
        const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
        const colour = (el) => (el ? getComputedStyle(el).color : null);
        const weight = (el) => (el ? getComputedStyle(el).fontWeight : null);
        return {
          open: !pop.hidden,
          expanded: document.getElementById("btn-clarify").getAttribute("aria-expanded"),
          count: document.getElementById("ch-count").textContent.trim(),
          foot: document.getElementById("ch-foot-text").textContent.trim(),
          more: document.getElementById("ch-more").hidden ? null : document.getElementById("ch-more").textContent.trim(),
          rect: (() => {
            const r = pop.getBoundingClientRect();
            return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
          })(),
          rows: [...list.querySelectorAll(".ch-row")].map((row) => ({
            state: row.classList.contains("is-open")
              ? "open"
              : row.classList.contains("is-answered")
                ? "answered"
                : row.classList.contains("is-replied")
                  ? "replied"
                  : row.classList.contains("is-closed")
                    ? "closed"
                    : "?",
            // THE BAND: the state as a WORD, the card's own element for it (public/clarify-history.js chBandHtml).
            band: text(row.querySelector(".ch-band .ch-mark.ch-state")),
            // The heading is the record's `agent` string, the card's own element for it (chHeadingHtml). The old
            // `.ch-agent` span is what the footer drew before the card had a heading; it is not on the page now.
            heading: text(row.querySelector(".ch-heading")),
            // The state's own sentence under the question: "cancelled after 16m", "the reader replied ...", "its turn
            // ended - an answer continues it". The reason moved here when the band took the word.
            when: text(row.querySelector(".ch-when")),
            question: text(row.querySelector(".ch-q")),
            questionColour: colour(row.querySelector(".ch-q")),
            questionWeight: weight(row.querySelector(".ch-q")),
            answer: text(row.querySelector(".ch-answer")),
            answerColour: colour(row.querySelector(".ch-answer")),
            answerWeight: weight(row.querySelector(".ch-answer")),
            choices: [...row.querySelectorAll(".ch-choice")].map((c) => text(c)),
            // THE FOLD: the same question's earlier asks, each with its own timestamp, closed by default.
            attempts: (() => {
              const box = row.querySelector(".ch-attempts");
              if (!box) return null;
              const toggle = box.querySelector(".ch-attempt-toggle");
              const foldList = box.querySelector(".ch-attempt-list");
              return {
                toggle: text(toggle),
                expanded: toggle ? toggle.getAttribute("aria-expanded") : null,
                hidden: foldList ? foldList.hidden : null,
                lines: [...box.querySelectorAll(".ch-attempt")].map((a) => text(a)),
              };
            })(),
            live: Boolean(row.querySelector(".ch-live")),
            agent: text(row.querySelector(".ch-agent")),
            tree: text(row.querySelector(".ch-tree")),
            assistant: text(row.querySelector(".ch-assistant")),
            seq: Number(row.dataset.seq),
          })),
          total: [...list.querySelectorAll(".ch-row")].length,
          listScrollW: list.scrollWidth,
          listClientW: list.clientWidth,
        };
      });
    const r0 = await rows();
    ok("the popup is open and the button says so", r0.open && r0.expanded === "true", JSON.stringify({ open: r0.open, expanded: r0.expanded }));
    is("the honest cap: fifty rows drawn of sixty", [r0.total, r0.foot, r0.more], [50, "showing 50 of 60", "show all 60"]);
    is("the header count names the store's total", r0.count, "60 questions");

    // THE RECORD's own status for a row, read from the route that drew the list: every band assertion below is made
    // against this, never against a phrase typed into the gate.
    const statusAt = (seq) => String((before.entries.find((e) => Number(e.seq) === Number(seq)) || {}).status || "");

    const open = r0.rows[0];
    is("the newest row is UNANSWERED, in the band's own word, with both choices and no-preference last", [open.state, open.band, ...open.choices], ["open", "unanswered", "the turn that asked", "only the agent", "Doesn't matter"]);
    ok("…and the band's word is the record's own status for that row", open.band === bandWord(statusAt(open.seq)), `band ${open.band} / record ${statusAt(open.seq)}`);
    is("the unanswered row names the agent in the card's heading, the tree and the assistant", [open.heading, open.tree, open.assistant], ["the clarify gate's agent", TREE, "Assistant #1"]);

    const answered = r0.rows[1];
    ok("the answered row is greyed and its band says answered, the word its record holds", answered.state === "answered" && answered.band === "answered" && answered.band === bandWord(statusAt(answered.seq)), JSON.stringify({ state: answered.state, band: answered.band, record: statusAt(answered.seq) }));
    is("it shows the answer the reader actually chose", answered.answer, "the tree, then main");
    ok("the ANSWER is the loudest element of the answered row", Number(answered.answerWeight) > Number(answered.questionWeight) && answered.answerColour !== answered.questionColour, JSON.stringify({ answerWeight: answered.answerWeight, questionWeight: answered.questionWeight }));
    ok("the question is muted behind it", answered.questionColour !== open.questionColour && Number(answered.questionWeight) < Number(open.questionWeight), JSON.stringify({ answered: answered.questionColour, open: open.questionColour }));

    const closed = r0.rows[2];
    ok("the cancelled row's band says closed, its own line says why, and it is not an answered row", closed.state === "closed" && closed.band === "closed" && /cancelled after 16m/.test(closed.when || "") && closed.band === bandWord(statusAt(closed.seq)), JSON.stringify({ state: closed.state, band: closed.band, when: closed.when, record: statusAt(closed.seq) }));
    ok("its question keeps its weight instead of being greyed as answered", Number(closed.questionWeight) >= Number(open.questionWeight) && closed.answer === "", JSON.stringify({ weight: closed.questionWeight, answer: closed.answer }));
    // THE NEGATIVE CONTROL. A band assertion is worth what its own red is worth: the band's word is rewritten here to
    // a state its record does not hold, the SAME comparison this section makes is read against that pair, and the
    // popup's own repaint puts the record's word back. Nothing is stubbed - the drawn element is the one under test.
    const agrees = (band, recordStatus, late = false) => String(band || "") === bandWord(recordStatus, late);
    const forged = await page.evaluate(() => {
      const row = document.querySelector('#clarify-pop .ch-row[data-seq="60"]');
      const el = row?.querySelector(".ch-band .ch-mark.ch-state");
      if (!el) return null;
      const drawn = el.textContent.trim();
      el.textContent = "answered";
      const asForged = el.textContent.trim();
      paintClarifyHistory();
      const back = document.querySelector('#clarify-pop .ch-row[data-seq="60"] .ch-band .ch-mark.ch-state')?.textContent.trim() || "";
      return { drawn, asForged, back };
    });
    ok("NEGATIVE CONTROL: the band can be made to say a state its record does not hold", forged?.drawn === "unanswered" && forged?.asForged === "answered", JSON.stringify(forged));
    ok("…and the comparison this section makes is RED on that pair, never green", agrees(forged?.asForged, statusAt(60)) === false, `${forged?.asForged} vs record ${statusAt(60)} (${bandWord(statusAt(60))})`);
    is("…and the popup's own repaint draws the record's word again", forged?.back, "unanswered");

    is("the popup scrolls inside itself, with no sideways overflow", r0.listScrollW <= r0.listClientW, true);
    await page.screenshot({ path: shot("02-rows-1440.png") });

    section("2b. one row per question: the fold, a reply, and a real miss");
    // THE ROW'S OWN CASES. A question asked, closed and asked again; a question the panel RECORDED as answered in a
    // reply (the store names the turn); and a question nobody answered while a later reply turn sat on its thread. The
    // first must read ANSWERED once, the second "answered in a reply" with the way to the turn, and the third must still
    // read missed - a later turn is never evidence about a card.
    const COLLAPSED = "Should the runner skip the cached build when the tree is clean?";
    const collapsedRows = r0.rows.filter((x) => x.question === COLLAPSED);
    is("a question asked twice is drawn ONCE", collapsedRows.length, 1);
    const coll = collapsedRows[0] || {};
    is("and it reads ANSWERED in the band, because an answer in either attempt wins", [coll.state, coll.band, coll.answer], ["answered", "answered", "skip the cache, it is clean"]);
    ok("…the same word its record holds", coll.band === bandWord(statusAt(coll.seq)), `band ${coll.band} / record ${statusAt(coll.seq)}`);
    is("its two attempts sit behind a fold that starts closed", [coll.attempts?.toggle, coll.attempts?.lines?.length, coll.attempts?.hidden, coll.attempts?.expanded], ["2 attempts ▸", 2, true, "false"]);
    ok(
      "each attempt keeps its own timestamp and its own ending",
      /^asked .* · answered: skip the cache, it is clean$/.test(coll.attempts?.lines?.[0] || "") &&
        /^asked .* · closed unanswered after 1m$/.test(coll.attempts?.lines?.[1] || ""),
      JSON.stringify(coll.attempts?.lines),
    );
    ok("no row anywhere calls that question missed", !r0.rows.some((x) => x.question === COLLAPSED && x.state === "closed"));
    // The fold opens in place, and pressing it does NOT take the row's press (which would close the popup and land).
    await page.evaluate(() => {
      const row = document.querySelector('#clarify-pop .ch-row[data-seq="55"]');
      row.querySelector(".ch-attempt-toggle").click();
      row.scrollIntoView({ block: "center" });
    });
    const folded = await page.evaluate(() => {
      const row = document.querySelector('#clarify-pop .ch-row[data-seq="55"]');
      const foldList = row?.querySelector(".ch-attempt-list");
      return {
        hidden: foldList ? foldList.hidden : null,
        expanded: row?.querySelector(".ch-attempt-toggle")?.getAttribute("aria-expanded") || null,
        open: !document.getElementById("clarify-pop").hidden,
        seen: [...(foldList?.querySelectorAll(".ch-attempt") || [])].map((a) => a.textContent.replace(/\s+/g, " ").trim()),
      };
    });
    is("the fold opens the attempts in place, and the row's own press is left alone", [folded.hidden, folded.expanded, folded.open], [false, "true", true]);
    ok("the opened fold shows both asks with their times", folded.seen.length === 2 && folded.seen.every((l) => /^asked /.test(l)), JSON.stringify(folded.seen));
    // THE POLL MUST NOT SHUT IT. The list is rebuilt every five seconds (and on every frame); the fold's state is in the
    // model, so a repaint draws it open. This forces the same repaint the poll would.
    const afterRepaint = await page.evaluate(() => {
      paintClarifyHistory();
      const row = document.querySelector('#clarify-pop .ch-row[data-seq="55"]');
      const foldList = row?.querySelector(".ch-attempt-list");
      return { hidden: foldList ? foldList.hidden : null, expanded: row?.querySelector(".ch-attempt-toggle")?.getAttribute("aria-expanded") || null };
    });
    is("a repaint under the reader's hands leaves the fold open", [afterRepaint.hidden, afterRepaint.expanded], [false, "true"]);
    await page.screenshot({ path: shot("02b-fold-1440.png") });

    const replied = r0.rows.find((x) => x.question === "Was the tag pushed for the docs pair?") || {};
    is("an item the reader answered in a reply says so in the band's own word", [replied.state, replied.band], ["replied", "replied"]);
    ok("…and its own line says how the answer arrived", /the reader replied/.test(replied.when || ""), replied.when);
    is("it shows the reader's own words, read off the reply turn", replied.answer, "yes, push it once the docs pair lands");
    ok("and it carries the way to that turn", replied.live === true, String(replied.live));
    const missed = r0.rows.find((x) => x.question === "Did the runner report the cached build?") || {};
    ok("a genuinely missed item reads closed in the band, with its reason in its own line", missed.state === "closed" && missed.band === "closed" && /closed unanswered after 10m/.test(missed.when || ""), JSON.stringify({ state: missed.state, band: missed.band, when: missed.when }));
    await page.screenshot({ path: shot("02c-replied-and-missed-1440.png") });

    section("2d. the search box: the board's one matcher, the matched count, and the caret across a repaint");
    // THE BOX IS THE LINKS BOX - an input, an x and a count, over a Clarify record's own fields, through the same
    // public/core/link-search.js. It is typed with REAL KEYS, so the popup's own keydown has to leave Space and Enter to
    // the box: Space is the AND separator here, and a press that opened a row instead would close the popup.
    const boxSel = "#clarify-pop [data-ch-search]";
    const searchState = () =>
      page.evaluate(() => {
        const pop = document.getElementById("clarify-pop");
        const input = pop.querySelector("[data-ch-search]");
        const text = (sel) => {
          const el = pop.querySelector(sel);
          return el ? el.textContent.replace(/\s+/g, " ").trim() : "";
        };
        return {
          present: Boolean(input),
          value: input ? input.value : null,
          focused: document.activeElement === input,
          count: text("[data-ch-searchcount]"),
          head: document.getElementById("ch-count").textContent.trim(),
          foot: document.getElementById("ch-foot-text").textContent.trim(),
          more: document.getElementById("ch-more").hidden ? null : document.getElementById("ch-more").textContent.trim(),
          rows: [...document.querySelectorAll("#ch-list .ch-row")].map((r) => ({
            seq: Number(r.dataset.seq),
            question: (r.querySelector(".ch-q")?.textContent || "").replace(/\s+/g, " ").trim(),
          })),
          empty: text("#ch-list .ch-none"),
          open: !pop.hidden,
        };
      });
    // Replace the query through the box itself: the caret goes in, Select all, and the new words are typed.
    const typeQuery = async (text) => {
      await page.click(boxSel);
      await page.keyboard.press("Control+a");
      await page.keyboard.type(text);
    };

    // THE PAGE IS THE PAGE, AND THE SEARCH CLAIMS BELOW ARE ABOUT THE WHOLE STORE. The popup reads one bounded page
    // (row 1248: 462 KB in 0.44 s instead of 3,526,158 bytes in 2.73 s), so Show all is pressed first: it is the
    // deliberate read of the older rows, and the matched-count claims that follow are about all sixty rather than
    // about the fifty a first open carries.
    await page.click("#ch-more");
    await page.waitForFunction(() => clarifyHist.entries.length === clarifyHist.total, null, { timeout: 20000 });

    const s0 = await searchState();
    ok(
      "the popup carries the search box, empty, with the store's total beside it",
      s0.present && s0.value === "" && s0.count === "60 questions",
      JSON.stringify({ present: s0.present, value: s0.value, count: s0.count }),
    );

    await typeQuery("skip cached");
    const s1 = await searchState();
    is(
      "a space is a character in the box, and two words mean AND: one row holds both",
      [s1.rows.length, s1.rows[0]?.seq, s1.count, s1.foot],
      [1, 55, "1 of 60 questions", "showing all 1"],
    );
    ok("the head still names the store's own total, so a narrowed list is never passed off as all that exists", s1.head === "60 questions", s1.head);
    is("the box keeps what was typed, and the space opened no row", [s1.value, s1.open, s1.focused], ["skip cached", true, true]);
    await page.screenshot({ path: shot("02d-search-narrowed-1440.png") });

    await typeQuery('"cached build"');
    const s2 = await searchState();
    is("a quoted phrase keeps its space and finds only the rows that hold it adjacently", [s2.rows.length, s2.count], [2, "2 of 60 questions"]);

    await typeQuery('"build cached"');
    const s3 = await searchState();
    ok(
      "the same two words the other way round are not a phrase, and the block names the query that hid everything",
      // The sentence echoes the query VERBATIM, quotes included - the reader typed them, and a block that silently
      // dropped them would be quoting something the reader did not write.
      s3.rows.length === 0 && s3.count === "0 of 60 questions" && /no clarify question matches ""build cached""/.test(s3.empty),
      JSON.stringify({ rows: s3.rows.length, count: s3.count, empty: s3.empty }),
    );

    // THE COUNT IS THE MATCHED RECORDS, NOT THE DRAWN PAGE: fifty-four rows hold "seeded", the cap draws fifty of them,
    // and the number beside the box says fifty-four.
    await typeQuery("seeded");
    const broad = await page.evaluate(() => ({
      matched: wtClarifyHistory.filterEntries(clarifyHist.entries, "seeded").length,
      count: document.querySelector("#clarify-pop [data-ch-searchcount]").textContent.trim(),
      drawn: document.querySelectorAll("#ch-list .ch-row").length,
      foot: document.getElementById("ch-foot-text").textContent.trim(),
      more: document.getElementById("ch-more").hidden ? null : document.getElementById("ch-more").textContent.trim(),
    }));
    ok(
      "the count beside the box is the matched records, never the rows the cap drew",
      broad.matched > 50 &&
        broad.count === `${broad.matched} of 60 questions` &&
        broad.drawn === 50 &&
        broad.foot === `showing 50 of ${broad.matched}` &&
        broad.more === `show all ${broad.matched}`,
      JSON.stringify(broad),
    );

    // THE CARET ACROSS A REPAINT. A marker on the ROW node is gone after the paint (the list was rebuilt) while the
    // marker on the BOX survives (the node was not), and the box still holds the word and the caret it had. This is the
    // same repaint the five-second poll runs.
    await typeQuery("skip");
    await page.evaluate(() => {
      const input = document.querySelector("#clarify-pop [data-ch-search]");
      input.setSelectionRange(2, 2);
      const row = document.querySelector("#ch-list .ch-row");
      if (row) row.dataset.paintedBefore = "yes";
      input.dataset.paintedBefore = "yes";
    });
    const repaint = await page.evaluate(() => {
      paintClarifyHistory();
      const input = document.querySelector("#clarify-pop [data-ch-search]");
      return {
        value: input.value,
        caret: input.selectionStart,
        focused: document.activeElement === input,
        boxSurvived: input.dataset.paintedBefore === "yes",
        rowsRebuilt: !document.querySelector("#ch-list .ch-row")?.dataset.paintedBefore,
        rows: document.querySelectorAll("#ch-list .ch-row").length,
      };
    });
    ok(
      "a repaint rebuilds the rows but keeps the box's own node, its value and its caret",
      repaint.value === "skip" && repaint.caret === 2 && repaint.focused && repaint.boxSurvived && repaint.rowsRebuilt && repaint.rows === 1,
      JSON.stringify(repaint),
    );

    // ENTER IS A CHARACTER IN THE BOX, NOT A ROW PRESS: the popup must stay open on the same query.
    await page.keyboard.press("Enter");
    const boxAfterEnter = await searchState();
    ok(
      "Enter in the box does not land on a row",
      boxAfterEnter.open && boxAfterEnter.value === "skip" && boxAfterEnter.rows.length === 1,
      JSON.stringify({ open: boxAfterEnter.open, value: boxAfterEnter.value, rows: boxAfterEnter.rows.length }),
    );

    // ESCAPE CLEARS, AND ONLY WHILE THERE IS SOMETHING TO CLEAR. The first press takes the query and keeps the popup
    // with the caret in the box; the second, on an empty box, is the popup's own and closes it.
    await page.keyboard.press("Escape");
    const afterEsc = await searchState();
    ok(
      "Escape in the box clears the query and keeps the popup open with the caret in the box",
      afterEsc.open && afterEsc.value === "" && afterEsc.rows.length === 50 && afterEsc.focused,
      JSON.stringify({ open: afterEsc.open, value: afterEsc.value, rows: afterEsc.rows.length, focused: afterEsc.focused }),
    );
    await page.keyboard.press("Escape");
    const afterEsc2 = await page.evaluate(() => ({ open: !document.getElementById("clarify-pop").hidden, focus: document.activeElement?.id || "" }));
    is("a second Escape, with the box empty, closes the popup and hands the caret back", [afterEsc2.open, afterEsc2.focus], [false, "btn-clarify"]);
    // Back to the shape the next section expects: open, and not narrowed.
    await page.click("#btn-clarify");
    await page.waitForSelector("#clarify-pop:not([hidden]) .ch-row", { timeout: 10_000 });

    // The route's own numbers, read from the store rather than from the page's paint: 61 asks are 60 items, and only
    // the one open item is outstanding.
    const shape = await (await fetch(`${panel.base}/api/clarify/history`)).json();
    is("the route answers 60 items over 61 asks, with one outstanding", [shape.items.length, shape.total, shape.attempts, shape.outstanding], [60, 60, 61, 1]);
    is("and the same question is one item there too", shape.items.filter((i) => i.question === COLLAPSED).length, 1);

    section("3. a row lands on the turn that asked");
    // t1 is the oldest of eight turns, so the card opens on its newest page and this click has to page it back.
    const beforeLand = await page.evaluate(() => ({ page: state.turnPage.get("wt-agent-thread") ?? null }));
    is("the card starts on the newest page", beforeLand.page, null);
    // A ROW PRESS IS THE ROW'S, NOT A CHOICE'S. An open row now holds answer buttons (the popup answers a card), and a
    // click at the row's centre can land on one of them - which is an ANSWER, not the landing this section is about.
    // So the press lands on the question itself, which is the row's own press on every surface.
    await page.click('#clarify-pop .ch-row[data-seq="60"] .ch-q');
    await page.waitForSelector("#clarify-pop[hidden]", { timeout: 5000 }).catch(() => {});
    // The flash is 900ms and the ring 1.9s, both of them measured from the press, and a Playwright click returns only
    // after its own actionability waits - long enough that a round-trip poll can miss a flash that really did happen.
    // So the PAGE records its own state from just before the press, at 60ms, and the assertions are read off that
    // recording: this is the page's own evidence of what the reader saw, not a guess made from far away.
    await page.evaluate(() => {
      window.__chSamples = [];
      const t0 = performance.now();
      window.__chIv = setInterval(() => {
        const row = document.querySelector('tr.row[data-key*="wt-clarify"]');
        const box = document.querySelector('.turn[data-turn="t1"] .turn-question');
        const r = box ? box.getBoundingClientRect() : null;
        window.__chSamples.push({
          t: Math.round(performance.now() - t0),
          row: row ? row.className : "",
          box: box ? box.className : "",
          centre: r ? Math.round(r.top + r.height / 2 - window.innerHeight / 2) : null,
          focus: document.activeElement ? String(document.activeElement.className || document.activeElement.tagName) : "",
        });
        if (performance.now() - t0 > 2600) clearInterval(window.__chIv);
      }, 60);
    });
    // The press is made IN THE PAGE, in the same turn as the open: a Playwright click waits for its own actionability
    // checks (and the popup's 5s poll can replace the row while it waits), so the reader's gesture is replayed as a real
    // MouseEvent on the real row button instead of a marionette whose timing is the harness's, not the page's.
    await page.evaluate(() => {
      if (!clarifyHist.open) clarifyHistoryOpen({ focus: false });
      document.querySelector('#clarify-pop .ch-row[data-seq="60"]').click();
    });
    // The row flash is 900ms: this shot is taken the moment the press lands, so the purple wash on the agent's row is
    // in the picture rather than a story about it. The later shot (03) is the settled landing.
    await page.screenshot({ path: shot("03a-landing-flash-1440.png") });
    // The recorder samples for 2.6s (the flash is 900ms, the ring 1.9s); read it after it has finished rather than
    // stopping it a tick after the press, when it would have nothing to show.
    await page.waitForTimeout(2700);
    const samples = await page.evaluate(() => {
      clearInterval(window.__chIv);
      return window.__chSamples;
    });
    const landedOnBox = samples.filter((x) => /clarify-flash/.test(x.box) && x.centre != null && Math.abs(x.centre) < 300 && /tq-choice/.test(x.focus));
    const rowFlashed = samples.filter((x) => /flash-clarify/.test(x.row));
    ok("the popup closed when the row was taken", (await page.evaluate(() => document.getElementById("clarify-pop").hidden)) === true);
    ok("the agent's ROW wears the purple row flash", rowFlashed.length > 0, `${rowFlashed.length} samples, first at ${rowFlashed[0]?.t ?? "-"}ms`);
    ok("the question box wears the purple ring, centred, with the first choice under the caret", landedOnBox.length > 0, landedOnBox.length ? `first at ${landedOnBox[0].t}ms, centre off by ${landedOnBox[0].centre}px` : `samples: ${JSON.stringify(samples.slice(0, 4))}`);
    // The landing as it stands a moment later (the panel may repaint the card, which is its own business): the turn is
    // unfolded and on the page it lives on, and the card shows it.
    const landed = await (async () => {
      const until = Date.now() + 20_000;
      let last = null;
      for (;;) {
        last = await page.evaluate(() => {
          const thread = "wt-agent-thread";
          const card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
          const turn = card?.querySelector('.turn[data-turn="t1"]') || null;
          return { card: Boolean(card), page: state.turnPage.get(thread) ?? null, turn: Boolean(turn), folded: turn ? turn.classList.contains("folded") : null };
        });
        if (last.card && last.turn && last.folded === false) return last;
        if (Date.now() > until) return last;
        await sleep(150);
      }
    })();
    ok("the agent's card is on the board", landed.card === true);
    is("the turn that asked was paged in as the current context", landed.page, 1);
    ok("that turn is unfolded in the card", landed.turn === true && landed.folded === false, JSON.stringify({ turn: landed.turn, folded: landed.folded }));
    await page.screenshot({ path: shot("03-landed-1440.png") });

    section("4. an answered row opens its own previous turn, not only the agent");
    await page.evaluate(() => {
      if (!clarifyHist.open) clarifyHistoryOpen({ focus: false });
      document.querySelector('#clarify-pop .ch-row[data-seq="59"]').click();
    });
    const second = await (async () => {
      const until = Date.now() + 10_000;
      for (;;) {
        const s = await page.evaluate(() => {
          const thread = "wt-agent-thread";
          const card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
          const turn = card?.querySelector('.turn[data-turn="t6"]') || null;
          return { card: Boolean(card), page: state.turnPage.get(thread) ?? null, turn: Boolean(turn), folded: turn ? turn.classList.contains("folded") : null };
        });
        if (s.card && s.turn && s.folded === false) return s;
        if (Date.now() > until) return s;
        await sleep(100);
      }
    })();
    ok("the answered row opened t6 unfolded", second.card && second.turn && second.folded === false, JSON.stringify(second));
    ok("and the card stayed on the page that holds t6", second.page === null || second.page === 0, JSON.stringify({ page: second.page }));

    section("5. the size is remembered");
    await page.click("#btn-clarify");
    await page.waitForSelector("#clarify-pop:not([hidden])", { timeout: 5000 });
    const geo0 = await page.evaluate(() => {
      const r = document.getElementById("clarify-pop").getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    });
    const grip = await page.locator("#ch-resize").boundingBox();
    ok("the corner handle is on screen", Boolean(grip), JSON.stringify(grip));
    if (grip) {
      await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
      await page.mouse.down();
      await page.mouse.move(grip.x + grip.width / 2 + 120, grip.y + grip.height / 2 + 90, { steps: 8 });
      await page.mouse.up();
    }
    const geo1 = await page.evaluate(() => {
      const r = document.getElementById("clarify-pop").getBoundingClientRect();
      let stored = null;
      try {
        stored = JSON.parse(localStorage.getItem("wtgui.clarify.rect") || "null");
      } catch {
        stored = null;
      }
      return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), stored };
    });
    ok("the drag handle made it bigger", geo1.w > geo0.w + 80 && geo1.h > geo0.h + 60, JSON.stringify({ before: geo0, after: geo1 }));
    ok("the size was written to localStorage wgui.clarify.rect", Boolean(geo1.stored) && Math.abs(geo1.stored.w - geo1.w) <= 2 && Math.abs(geo1.stored.h - geo1.h) <= 2, JSON.stringify(geo1.stored));

    await page.keyboard.press("Escape");
    const closedByKey = await page.evaluate(() => ({
      hidden: document.getElementById("clarify-pop").hidden,
      focus: document.activeElement ? document.activeElement.id : null,
      stored: localStorage.getItem("wtgui.clarify.rect") || null,
    }));
    ok("Escape closes it and hands the caret back to the button", closedByKey.hidden === true && closedByKey.focus === "btn-clarify", JSON.stringify(closedByKey));
    ok("the remembered size survives the close", Boolean(closedByKey.stored));

    await page.click("#btn-clarify");
    await page.waitForSelector("#clarify-pop:not([hidden])", { timeout: 5000 });
    const geo2 = await page.evaluate(() => {
      const r = document.getElementById("clarify-pop").getBoundingClientRect();
      return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
    });
    ok("reopening restores that size", Math.abs(geo2.w - geo1.w) <= 2 && Math.abs(geo2.h - geo1.h) <= 2, JSON.stringify({ remembered: geo1, again: geo2 }));
    await page.screenshot({ path: shot("04-resized-1440.png") });

    section("6. the keyboard");
    await page.keyboard.press("Escape");
    await page.focus("#btn-clarify");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#clarify-pop:not([hidden])", { timeout: 5000 });
    const focusOnPopup = await page.evaluate(() => document.activeElement?.id || document.activeElement?.className || null);
    is("Enter on the button opens the popup and puts the caret in it", focusOnPopup, "clarify-pop");
    await page.keyboard.press("ArrowDown");
    const one = await page.evaluate(() => ({ seq: document.activeElement?.dataset?.seq || null, active: document.querySelector(".ch-row.is-active")?.dataset.seq || null }));
    is("ArrowDown steps to the newest row", [one.seq, one.active], ["60", "60"]);
    await page.keyboard.press("ArrowDown");
    const two = await page.evaluate(() => ({ seq: document.activeElement?.dataset?.seq || null, active: document.querySelector(".ch-row.is-active")?.dataset.seq || null }));
    is("ArrowDown again steps one row", [two.seq, two.active], ["59", "59"]);
    await page.keyboard.press("ArrowUp");
    const back = await page.evaluate(() => document.activeElement?.dataset?.seq || null);
    is("ArrowUp steps back", back, "60");
    await page.keyboard.press("Enter");
    await page.waitForSelector("#clarify-pop[hidden]", { timeout: 5000 }).catch(() => {});
    const afterEnter = await page.evaluate(() => ({ hidden: document.getElementById("clarify-pop").hidden, page: state.turnPage.get("wt-agent-thread") ?? null }));
    ok("Enter opens the row under the caret", afterEnter.hidden === true && afterEnter.page === 1, JSON.stringify(afterEnter));

    section("7. no clipping at 768 wide");
    await page.setViewportSize({ width: 768, height: 900 });
    await sleep(250);
    await page.click("#btn-clarify");
    await page.waitForSelector("#clarify-pop:not([hidden])", { timeout: 5000 });
    // The remembered 560-odd width no longer fits nothing... at 768 it still fits; the point is that it is INSIDE the
    // window on all four edges and that neither the page nor the list scrolls sideways.
    const narrow = await page.evaluate(() => {
      const pop = document.getElementById("clarify-pop");
      const r = pop.getBoundingClientRect();
      const list = document.getElementById("ch-list");
      return {
        rect: { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) },
        viewport: { w: window.innerWidth, h: window.innerHeight },
        pageScrollW: document.documentElement.scrollWidth,
        listScrollW: list.scrollWidth,
        listClientW: list.clientWidth,
        foot: document.getElementById("ch-foot-text").textContent.trim(),
      };
    });
    ok("the popup is inside the 768-wide window on all four edges", narrow.rect.left >= 8 && narrow.rect.top >= 8 && narrow.rect.right <= narrow.viewport.w - 8 && narrow.rect.bottom <= narrow.viewport.h - 8, JSON.stringify(narrow.rect));
    ok("the page itself does not scroll sideways", narrow.pageScrollW <= narrow.viewport.w, String(narrow.pageScrollW));
    is("the list has no horizontal overflow", narrow.listScrollW <= narrow.listClientW, true);
    is("the honest cap is still said at 768", narrow.foot, "showing 50 of 60");
    await page.screenshot({ path: shot("05-narrow-768.png") });
    section("7b. the replied row lands on the turn the reader wrote");
    await page.setViewportSize({ width: 1440, height: 900 });
    await sleep(200);
    await page.evaluate(() => {
      if (!clarifyHist.open) clarifyHistoryOpen({ focus: false });
      document.querySelector('#clarify-pop .ch-row[data-seq="56"]').click();
    });
    const replyLand = await (async () => {
      const until = Date.now() + 15_000;
      let last = null;
      for (;;) {
        last = await page.evaluate(() => {
          const thread = "wt-agent-thread";
          const card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
          const turn = card?.querySelector('.turn[data-turn="t2"]') || null;
          const box = turn?.getBoundingClientRect?.() || null;
          return {
            card: Boolean(card),
            hidden: document.getElementById("clarify-pop").hidden,
            turn: Boolean(turn),
            folded: turn ? turn.classList.contains("folded") : null,
            onScreen: box ? box.top < window.innerHeight && box.bottom > 0 : false,
            page: state.turnPage.get(thread) ?? null,
            text: turn ? turn.textContent.replace(/\s+/g, " ").slice(0, 120) : "",
          };
        });
        if (last.turn && last.folded === false && last.onScreen) return last;
        if (Date.now() > until) return last;
        await sleep(150);
      }
    })();
    ok("pressing it closes the popup and lands on the reply turn, unfolded and on screen", replyLand.hidden === true && replyLand.turn === true && replyLand.folded === false && replyLand.onScreen === true, JSON.stringify(replyLand));
    ok("that turn carries the reader's own words", /yes, push it once the docs pair lands/.test(replyLand.text), replyLand.text);
    await page.screenshot({ path: shot("06-reply-landed-1440.png") });

    is("the page threw nothing while the control was driven", pageErrors.slice(0, 3), []);
  });

  section("8. a restart does not empty the history");
  await panel.stop();
  panel = await startPanel({ dir, keep: true, reuseConfig: true, config: { apiServer: API } });
  // THE PARK SURVIVES THE RESTART, QUOTED FROM THE JOB STORE (queue row 1748). The store keeps `questionDone` and
  // never the live prompt, so a panel that restarts while a run waits on a question comes back with a live card and no
  // record of what it waits on - and the history row for that prompt read closed over a question the reader could
  // still answer. The boot reconcile rebuilds the park from the run's own pending control; this waits for THAT record,
  // so the read below is an assertion about a fact, not a race against a boot.
  const adopted = await waitFor(
    async () => {
      const body = await (await fetch(`${panel.base}/api/jobs`)).json();
      const job = (body.jobs || []).find((j) => String(j.id || "") === "t1") || null;
      const q = job && job.question && typeof job.question === "object" ? job.question : null;
      return q && String(q.key || "") === "clarify:t1:p1" ? { job, question: q } : false;
    },
    { timeoutMs: 30_000, what: "the restored card to re-adopt its clarify park" },
  );
  const afterRestart = await (await fetch(`${panel.base}/api/clarify/history`)).json();
  is("the same sixty rows answer after a restart", afterRestart.total, 60);
  const keptAnswer = afterRestart.entries.find((e) => e.key === "clarify:t6:p2");
  ok("the answered row kept its answer, who and when", keptAnswer?.status === "answered" && keptAnswer.answer === "the tree, then main" && keptAnswer.answeredBy === "reader" && Boolean(keptAnswer.answeredAt), JSON.stringify(keptAnswer && { status: keptAnswer.status, answer: keptAnswer.answer, by: keptAnswer.answeredBy, at: keptAnswer.answeredAt }));
  const stillOpen = afterRestart.entries.find((e) => e.key === "clarify:t1:p1");
  // THE JOB STORE IS QUOTED IN THE DETAIL, because the row is open BECAUSE the restored card re-adopted the park from
  // the run's own pending control (queue row 1748) - the read and the record are one proof, not two.
  ok(
    "the question still parked on a live turn is still open",
    stillOpen?.status === "open",
    `got ${JSON.stringify(stillOpen?.status)} want "open" - quoted from the job store: ${JSON.stringify(
      adopted
        ? {
            id: adopted.job.id,
            status: adopted.job.status,
            key: adopted.question.key,
            requestId: adopted.question.requestId,
            adopted: adopted.question.adopted === true,
          }
        : null,
    )}`,
  );

  // ---- 9. the count clears when the last one is answered --------------------------------------------------------
  // The row's other half of the button: zero is quiet. The store is edited the way the panel writes it (the same file,
  // the same fields) so the last open question carries an answer, and the panel is booted again on it. The button must
  // lose its badge AND its highlight, and the popup must still hold every question it ever asked.
  section("9. the count clears when the last question is answered");
  await panel.stop();
  const storePath = path.join(dir, "logs", "clarify-history.json");
  const onDisk = JSON.parse(readFileSync(storePath, "utf8"));
  const openRow = onDisk.entries.find((e) => e.key === "clarify:t1:p1");
  openRow.status = "answered";
  openRow.answer = "the turn that asked";
  openRow.answeredBy = "reader";
  openRow.answeredAt = iso(now);
  openRow.closedWhy = "";
  openRow.closedAt = iso(now);
  writeFileSync(storePath, JSON.stringify(onDisk, null, 1), "utf8");
  panel = await startPanel({ dir, keep: true, reuseConfig: true, config: { apiServer: API } });
  const afterAnswer = await (await fetch(`${panel.base}/api/clarify/history`)).json();
  is("the route reports nothing outstanding once the last one is answered", [afterAnswer.outstanding, afterAnswer.total], [0, 60]);
  await withBrowser(async ({ page }) => {
    await page.goto(panel.base, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#btn-clarify", { timeout: 45_000 });
    const read = () =>
      page.evaluate(() => {
        const btn = document.getElementById("btn-clarify");
        const badge = document.getElementById("clarify-badge");
        return {
          badgeHidden: badge.hidden,
          badgeText: badge.textContent.trim(),
          hasUnanswered: btn.classList.contains("has-unanswered"),
          count: typeof clarifyPendingCount === "function" ? clarifyPendingCount() : null,
          bg: getComputedStyle(btn).backgroundColor,
          aria: btn.getAttribute("aria-label"),
        };
      });
    let zero = await read();
    for (let i = 0; i < 60 && zero.count !== 0; i += 1) {
      await sleep(250);
      zero = await read();
    }
    is("zero hides the badge and drops the violet highlight", [zero.badgeHidden, zero.hasUnanswered, zero.count], [true, false, 0]);
    ok("the button goes back to its own quiet colour, not the violet wash", zero.bg !== "rgb(42, 31, 69)", zero.bg);
    ok("and its label says nothing is waiting", /^Clarify - nothing is waiting on you/.test(String(zero.aria)), zero.aria);
    await page.screenshot({ path: shot("07-count-zero-1440.png") });
    // The history is not emptied by the answer: the popup still lists what was asked.
    await page.click("#btn-clarify");
    await page.waitForSelector("#clarify-pop:not([hidden]) .ch-row", { timeout: 10_000 });
    // THE READ LANDS AFTER THE POPUP OPENS. The list paints "reading..." until the route answers, so the count is
    // waited for rather than read off the first frame: the assertion is about the store's total, not about how fast
    // this machine answered it.
    const stillRead = () => page.evaluate(() => ({
      foot: document.getElementById("ch-foot-text").textContent.trim(),
      count: document.getElementById("ch-count").textContent.trim(),
      open: [...document.querySelectorAll("#ch-list .ch-row.is-open")].length,
    }));
    let still = await stillRead();
    for (let i = 0; i < 40 && still.count !== "60 questions"; i += 1) {
      await sleep(250);
      still = await stillRead();
    }
    is("the popup still holds every question, and none of them is open", [still.foot, still.count, still.open], ["showing 50 of 60", "60 questions", 0]);
    await page.screenshot({ path: shot("08-answered-rows-1440.png") });
  });

  // ---- 10. the popup ANSWERS the card, through the panel's one answer route ------------------------------------
  // Row 932: the popup listed a card and could only jump to its turn, so a card whose turn cannot draw it was
  // answerable nowhere. Section 9 answered the seeded card in the STORE by hand; this puts the seed back and answers
  // it from the POPUP. The press goes through the page's own answer function to POST /api/jobs/answer, the panel's
  // route resumes the parked run on the stub gateway, and the store records the answer - so the receipt on the row and
  // the record in the store are the same decision, written by the route and not by the page.
  section("10. the popup answers the card, through the panel's one answer route");
  await panel.stop();
  writeFileSync(path.join(dir, "logs", "jobs.json"), seededJobs, "utf8");
  writeFileSync(storePath, seededHistory, "utf8");
  panel = await startPanel({ dir, keep: true, reuseConfig: true, config: { apiServer: API } });
  const restored = await (await fetch(`${panel.base}/api/clarify/history`)).json();
  is("the seeded open card is back, and it is the only one waiting", [restored.outstanding, restored.items.find((i) => i.requestId === "p1")?.state], [1, "open"]);
  await withBrowser(async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e && e.message ? e.message : e)));
    page.on("console", (m) => {
      if (m.type() === "error" && /clarify/i.test(m.text())) pageErrors.push(m.text());
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(panel.base, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#btn-clarify", { timeout: 45_000 });
    await page.waitForFunction(() => typeof clarifyPendingCount === "function" && clarifyPendingCount() === 1, { timeout: 45_000 });
    await page.click("#btn-clarify");
    await page.waitForSelector('#clarify-pop:not([hidden]) .ch-row[data-seq="60"]', { timeout: 10_000 });
    const picks = await page.evaluate(() =>
      [...document.querySelectorAll('#clarify-pop .ch-row[data-seq="60"] button.ch-choice')].map((b) => ({ tag: b.tagName, value: b.dataset.chvalue })),
    );
    is("the open card's choices are three real buttons, the no-preference answer last", picks, [
      { tag: "BUTTON", value: "the turn that asked" },
      { tag: "BUTTON", value: "only the agent" },
      { tag: "BUTTON", value: "Doesn't matter" },
    ]);
    await page.click('#clarify-pop .ch-row[data-seq="60"] button.ch-choice[data-chvalue="the turn that asked"]');
    await page.waitForFunction(() => document.querySelector('#clarify-pop .ch-row[data-seq="60"]')?.classList.contains("is-answered"), { timeout: 20_000 });
    const receipt = await page.evaluate(() => {
      const row = document.querySelector('#clarify-pop .ch-row[data-seq="60"]');
      const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
      return {
        band: text(row.querySelector(".ch-band .ch-mark.ch-state")),
        answer: text(row.querySelector(".ch-answer")),
        when: text(row.querySelector(".ch-when")),
        buttons: row.querySelectorAll("button.ch-choice").length,
        waiting: typeof clarifyPendingCount === "function" ? clarifyPendingCount() : null,
        badgeHidden: document.getElementById("clarify-badge").hidden,
        label: document.getElementById("btn-clarify").getAttribute("aria-label"),
      };
    });
    ok(
      "the row is replaced by its receipt: the band's answered, the label, and the time",
      receipt.band === "answered" && receipt.answer === "the turn that asked" && /answered by the reader · \d\d:\d\d/.test(receipt.when),
      JSON.stringify(receipt),
    );
    is("no live button is left on it, and nothing is waiting any more", [receipt.buttons, receipt.waiting, receipt.badgeHidden], [0, 0, true]);
    ok("the header says nothing is waiting on the reader", /^Clarify - nothing is waiting on you/.test(String(receipt.label)), receipt.label);
    await page.screenshot({ path: shot("09-answered-from-popup-1440.png") });
    ok("the page threw nothing while the popup answered a card", pageErrors.length === 0, JSON.stringify(pageErrors));
  });
  // THE STORE'S OWN FILE, read after the press: this is what the route wrote, not the page's receipt painted over it.
  const answeredStore = JSON.parse(readFileSync(path.join(dir, "logs", "clarify-history.json"), "utf8"));
  const landed = answeredStore.entries.find((e) => e.key === "clarify:t1:p1");
  ok(
    "the answer is in the store, sent from the popup, and the question is settled there",
    landed?.status === "answered" && landed.answer === "the turn that asked" && landed.answeredBy === "reader" && Boolean(landed.answeredAt),
    JSON.stringify(landed && { status: landed.status, answer: landed.answer, by: landed.answeredBy, at: landed.answeredAt }),
  );
} finally {
  await panel.stop();
  await new Promise((r) => stub.close(() => r()));
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
console.log(`screenshots: ${outDir}`);
