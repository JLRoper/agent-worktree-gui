// test/e2e/own-send-focus.spec.mjs - the reader's own send, measured on a real card in headless Chromium.
//
// ROW 939. public/core/turn-own-send.js owns the rule, public/app.js's ownSendFocus is the page action and
// public/board/replies.js asks the predicate after the console's own POST answers. This spec is the browser half.
//
// THE THREAD IT SEEDS. Twelve settled turns in one agent's thread, each with a console long enough that the card is
// taller than the window. The card pages five at a time, so twelve turns is three pages and the OLDEST page draws the
// first two. Four turns are open while the card sits there: the two that page draws, and the two pinned copies the
// card repeats above every page (the pin is the only way a 12-turn thread can show four open turns on its oldest
// page, and it also exercises the fold book's two copies of a turn).
//
// THE TWO HALVES, both driven through the page's own controls:
//
//   own send    the box's Send reply button. Afterwards every older turn is closed (both copies of the pinned ones),
//               only the new turn is open, the card is on its last page with the newer arrow disabled, and its console
//               is on the card's foot and still there after the run's lines have all arrived.
//   automated   one turn posted to the panel's own /api/agents/reply with an origin on it - the shape every automated
//               writer uses. The page index, every fold of the turns that were already there, and every scrollTop
//               (the page's and each console's) are exactly what they were.
//
// A FAILING CASE IS A FAILURE, NOT A TEST TO RE-AIM. If a case disagrees with the page, the page is what the report is
// about.
//
//   RUN   node --test --test-reporter=spec test/e2e/own-send-focus.spec.mjs
//         npm run test:e2e:own-send-focus
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";

import { attachPageCollectors, loadPlaywright } from "../../tools/browser.mjs";
import { configureRepo, git, startPanel } from "../../tools/panel-testkit.mjs";

const PW = loadPlaywright();
const SKIP = PW
  ? null
  : "BROWSER-HALF-NOT-RUN: no Playwright install found (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)";
const it = (name, fn) => (PW ? test(name, fn) : test(name, { skip: SKIP }, () => {}));

const THREAD = "tkownsend";
const TURNS = 12;
const SEED_LINES = 25;
// How many lines the stub gateway streams into each accepted turn. Enough that an open turn outgrows the window, so
// "the console is on the card's foot" is a statement about a scrolled page rather than a page with nothing to scroll.
const RUN_LINES = 60;
const LINE_EVERY_MS = 20;

const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-own-send-"));
// Outside the panel's scan root on purpose: a job whose tree the board has not filed under a project row is drawn in
// the unattached list, which is the card this spec drives. It is still a real checkout, so a reply can run in it.
const repo = path.join(dir, "fixture-repo");
mkdirSync(repo, { recursive: true });
git(repo, ["init", "-q", "-b", "main"]);
configureRepo(repo);
writeFileSync(path.join(repo, "README.md"), "# own send fixture\n");
git(repo, ["add", "."]);
git(repo, ["commit", "-q", "-m", "first"]);

function seedTurns() {
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  const now = Date.now();
  const jobs = [];
  for (let i = 0; i < TURNS; i += 1) {
    const at = now - (TURNS - i) * 600_000;
    const lines = [
      { kind: "init", text: `turn ${i + 1} starting in ${repo}`, at },
      ...Array.from({ length: SEED_LINES }, (_, k) => ({
        kind: "out",
        text: `turn ${i + 1} line ${k + 1}: the console draws this many lines so the card is taller than the window`,
        lid: k + 1,
        at: at + 1_000 + k,
      })),
    ];
    jobs.push({
      id: `tkown${i + 1}`,
      thread: THREAD,
      turn: i + 1,
      prompt: `fixture turn ${i + 1}`,
      status: "done",
      exitCode: 0,
      startedAt: new Date(at).toISOString(),
      endedAt: new Date(at + 30_000).toISOString(),
      durationMs: 30_000,
      finalMessage: "done",
      cwd: repo,
      ownerPath: repo,
      worktreePath: repo,
      lines,
    });
  }
  writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));
}

// The smallest gateway that accepts a run, streams RUN_LINES of console text into it and ends it. `/v1/capabilities`
// is answered too, because the real panel probes it before it promises a card.
async function stubGateway() {
  const submitted = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ version: "stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, model_options: true } }));
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        try {
          submitted.push(JSON.parse(raw || "{}"));
        } catch {
          submitted.push({});
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ run_id: `stub-run-${submitted.length}`, status: "running" }));
      });
      return;
    }
    if (/^\/v1\/runs\/[^/]+\/events$/.test(url.pathname)) {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      let n = 0;
      const tick = setInterval(() => {
        n += 1;
        res.write(`event: message.interim\ndata: ${JSON.stringify({ event: "message.interim", text: `run line ${n}: the answer is still being written` })}\n\n`);
        if (n >= RUN_LINES) {
          clearInterval(tick);
          res.write(`event: run.completed\ndata: ${JSON.stringify({ event: "run.completed", output: "done", exit_code: 0 })}\n\n`);
          res.end();
        }
      }, LINE_EVERY_MS);
      req.on("close", () => clearInterval(tick));
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ run_id: "stub-run-0", status: "completed" }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    submitted,
    stop: () =>
      new Promise((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

let panel = null;
let stub = null;
let browser = null;
let page = null;
const ledger = {};

after(async () => {
  if (browser) await browser.close().catch(() => {});
  if (panel) await panel.stop().catch(() => {});
  if (stub) await stub.stop().catch(() => {});
  console.log("LEDGER " + JSON.stringify(ledger, null, 1));
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
});

// ---- the reads: everything a claim below is a statement about ------------------------------------------------------
// Painted from the DOM the reader sees. `page` is the turns the pager drew, `pinned` the starred copies the card
// repeats above them; both carry the same data-turn and differ only in the fold key that opened them.
const READ = (thread) => {
  const card = document.querySelector(`.job[data-thread="${thread}"]`);
  if (!card) return { missing: "the card is not on the page" };
  const body = card.querySelector(":scope > .job-body");
  const row = (t) => ({
    id: t.dataset.turn,
    folded: t.classList.contains("folded"),
    compact: t.classList.contains("compact"),
  });
  const pageTurns = [...body.querySelectorAll(":scope > .turn")];
  const pinTurns = [...card.querySelectorAll(".pinned-turns .turn")];
  const consoles = [...card.querySelectorAll(".turn .job-out")].map((out) => ({
    turn: out.closest(".turn")?.dataset.turn || null,
    pinned: Boolean(out.closest(".pinned-turns")),
    scrollTop: Math.round(out.scrollTop),
    scrollMax: Math.round(out.scrollHeight - out.clientHeight),
    bottom: Math.round(out.getBoundingClientRect().bottom),
    lines: out.querySelectorAll("[data-lid]").length,
    streamed: (out.textContent.match(/run line \d+:/g) || []).length,
  }));
  return {
    collapsed: card.classList.contains("collapsed"),
    pager: card.querySelector(".pager-n")?.textContent.trim() || null,
    olderDisabled: card.querySelector('[data-turn-page="older"]')?.disabled ?? null,
    newerDisabled: card.querySelector('[data-turn-page="newer"]')?.disabled ?? null,
    page: pageTurns.map(row),
    pinned: pinTurns.map(row),
    open: [...pageTurns, ...pinTurns].filter((t) => !t.classList.contains("folded")).map((t) => t.dataset.turn),
    windowY: Math.round(window.scrollY),
    windowMax: Math.round(document.documentElement.scrollHeight - window.innerHeight),
    cardScrollTop: Math.round(body.scrollTop),
    cardScrollMax: Math.round(body.scrollHeight - body.clientHeight),
    consoles,
    viewport: { h: window.innerHeight },
    bodyBottom: Math.round(body.getBoundingClientRect().bottom),
  };
};

const read = () => page.evaluate(READ, THREAD);

async function openCard() {
  // The unattached list starts folded on every boot, and this fixture's agent has no worktree row to be filed under.
  const folded = await page.evaluate(() => document.querySelector("#agents")?.classList.contains("fixed-collapsed") ?? false);
  if (folded) await page.locator('#agents > .project-head[data-toggle-fixed="agents"]').click();
  await page.waitForSelector(`.job[data-thread="${THREAD}"]`, { timeout: 45_000 });
  const card = page.locator(`.job[data-thread="${THREAD}"]`);
  if (await card.evaluate((el) => el.classList.contains("collapsed"))) await card.locator(":scope > .job-head").click();
  await page.waitForSelector(`.job[data-thread="${THREAD}"] .reply-box[data-reply="${THREAD}"]`, { state: "visible", timeout: 30_000 });
}

async function pagerStep(which) {
  await page.locator(`.job[data-thread="${THREAD}"] [data-turn-page="${which}"]`).click();
  await page.waitForTimeout(140);
}

async function pagerToOldest() {
  for (let guard = 0; guard < 8; guard += 1) {
    const disabled = await page.evaluate(
      (thread) => document.querySelector(`.job[data-thread="${thread}"] [data-turn-page="older"]`)?.disabled ?? true,
      THREAD,
    );
    if (disabled) return;
    await pagerStep("older");
  }
  throw new Error("the card never reached its oldest page");
}

// Open the folded turns this page draws, by the head the reader presses.
async function openOnPage(count) {
  const ids = await page.evaluate(
    ([thread, n]) => {
      const card = document.querySelector(`.job[data-thread="${thread}"]`);
      return [...card.querySelectorAll(":scope > .job-body > .turn.folded")].map((t) => t.dataset.turn).slice(0, n);
    },
    [THREAD, count],
  );
  for (const id of ids) {
    await page.locator(`.job[data-thread="${THREAD}"] [data-toggle-turn="${id}"] .turn-text`).click();
    await page.waitForTimeout(90);
  }
  return ids;
}

// Star a turn (its page copy's star) and open the copy the card repeats above the page.
async function pinAndOpen(id) {
  await page.locator(`.job[data-thread="${THREAD}"] [data-star-turn="${id}"]`).click();
  await page.waitForTimeout(120);
  await page.locator(`.job[data-thread="${THREAD}"] .pinned-turns [data-toggle-turn="pin:${id}"] .turn-text`).click();
  await page.waitForTimeout(90);
}

const post = (base, route, body) =>
  fetch(base + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({
    status: r.status,
    json: await r.json().catch(() => null),
  }));

it("a console send folds the thread, opens the new turn and lands the card on its last page; an automated turn moves nothing", async () => {
  seedTurns();
  stub = await stubGateway();
  panel = await startPanel({
    dir,
    config: { apiServer: { url: stub.url, key: "sandbox-key" }, assistant: { enabled: false }, fetchSeconds: -1, refreshSeconds: 3600 },
  });

  const { chromium } = PW;
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const errors = attachPageCollectors(page);

  await page.goto(panel.base, { waitUntil: "domcontentloaded" });
  await openCard();

  // Two pinned turns open above the page, then the card walked to its oldest page with two more opened there.
  await pinAndOpen("tkown11");
  await pinAndOpen("tkown12");
  const pinnedOpen = await page.evaluate(
    (thread) => [...document.querySelectorAll(`.job[data-thread="${thread}"] .pinned-turns .turn:not(.folded)`)].map((t) => t.dataset.turn),
    THREAD,
  );
  await pagerToOldest();
  const openedOldest = await openOnPage(2);
  const before = await read();
  ledger.before = before;
  ledger.pinnedOpen = pinnedOpen;
  ledger.openedOldest = openedOldest;

  assert.equal(before.pager, "1–2 / 12", `the card is on its oldest page: ${before.pager}`);
  assert.equal(before.olderDisabled, true, "the oldest page has no older page to go to");
  assert.equal(before.newerDisabled, false, "the oldest page has a newer page to go to");
  assert.deepEqual(pinnedOpen.sort(), ["tkown11", "tkown12"], "both pinned copies are open");
  assert.deepEqual(before.open.sort(), ["tkown1", "tkown11", "tkown12", "tkown2"], `four turns are open before the send: ${JSON.stringify(before.open)}`);
  assert.ok(before.windowMax > 0, "the card is taller than the window, so its foot is a real place on the page");

  // ---- THE READER'S OWN SEND, from the console's own box ------------------------------------------------------
  // The turn the panel creates carries its own id (a hex stamp), so the id is read from the POST's answer rather than
  // guessed from the fixture's names.
  const sent = page.waitForResponse((r) => r.url().includes("/api/agents/reply") && r.request().method() === "POST");
  await page.locator(`.reply-box[data-reply="${THREAD}"]`).fill("a message the reader typed");
  await page.locator(`.btn-reply[data-thread="${THREAD}"]`).click();
  const answer = await sent;
  const answerJson = await answer.json().catch(() => null);
  const newest = answerJson?.job?.id;
  const sendStatus = answer.status();
  const sendOrigin = answerJson?.job?.origin ?? null;
  assert.ok(newest, `the panel answered with a turn: ${JSON.stringify(answerJson)}`);
  await page.waitForFunction(
    ([thread, id]) => Boolean(document.querySelector(`.job[data-thread="${thread}"] .turn[data-turn="${id}"]:not(.folded)`)),
    [THREAD, newest],
    { timeout: 20_000 },
  );
  // The turn's lines arrive over the panel's own stream. The console's tail is recorded PER FRAME from the moment the
  // turn is accepted, so the claim is every drawn position of the console while its answer was still being written -
  // not two samples that can land either side of a paint. `scrollMax` is the console's own slack: a console whose
  // answer fits has none, and those frames are not "leaving the foot".
  await page.evaluate(
    ([thread, id]) => {
      window.__foot = [];
      // A timer, not a frame callback: the panel coalesces its own repaints into frames, and on a busy one the frame
      // loop is exactly what is starved. 30 ms is faster than any two draws the console makes for one line.
      window.__footTimer = setInterval(() => {
        const out = document.querySelector(`.job[data-thread="${thread}"] .job-body > .turn[data-turn="${id}"] .job-out`);
        if (out) {
          window.__foot.push({
            at: Math.round(performance.now()),
            top: Math.round(out.scrollTop),
            max: Math.round(out.scrollHeight - out.clientHeight),
            bottom: Math.round(out.getBoundingClientRect().bottom),
            h: window.innerHeight,
          });
        }
      }, 30);
    },
    [THREAD, newest],
  );
  const waitForLine = (n) =>
    page.waitForFunction(
      ([thread, id, at]) => {
        const out = document.querySelector(`.job[data-thread="${thread}"] .job-body > .turn[data-turn="${id}"] .job-out`);
        return Boolean(out) && out.textContent.includes(`run line ${at}:`);
      },
      [THREAD, newest, n],
      { timeout: 30_000 },
    );
  try {
    await waitForLine(RUN_LINES);
  } catch (e) {
    const seen = await page.evaluate(
      ([thread, id]) => {
        const out = document.querySelector(`.job[data-thread="${thread}"] .job-body > .turn[data-turn="${id}"] .job-out`);
        return { found: Boolean(out), lines: (out?.textContent.match(/run line \d+:/g) || []).length, tail: (out?.textContent || "").slice(-260) };
      },
      [THREAD, newest],
    );
    console.log("TIMEOUT-SEEN " + JSON.stringify(seen));
    throw e;
  }
  await page.waitForTimeout(250);
  const foot = await page.evaluate(() => {
    clearInterval(window.__footTimer);
    const samples = window.__foot || [];
    return { samples: samples.length, overflowing: samples.filter((s) => s.max > 0), last: samples[samples.length - 1] || null };
  });
  const after = await read();
  ledger.after = after;
  ledger.foot = {
    samples: foot.samples,
    overflowing: foot.overflowing.length,
    offFoot: foot.overflowing.filter((s) => Math.abs(s.top - s.max) > 2).length,
    last: foot.last,
  };
  ledger.send = { status: sendStatus, id: newest, origin: sendOrigin };
  ledger.postCount = stub.submitted.length;

  assert.equal(sendStatus, 202, `the panel accepted the send: ${sendStatus}`);
  assert.equal(sendOrigin, null, "a console send carries no origin, so the predicate can see it is the reader's");
  assert.equal(stub.submitted.length, 1, "exactly one run was posted for the reader's send");

  assert.equal(after.pager, "9–13 / 13", `the card is on its last page: ${after.pager}`);
  assert.equal(after.newerDisabled, true, "the last page's newer arrow is disabled");
  assert.equal(after.olderDisabled, false, "the last page still has older pages behind it");
  assert.deepEqual(after.open.filter((id) => id !== newest), [], `every older turn is closed, pinned copies included: ${JSON.stringify(after.open)}`);
  assert.equal(after.page.filter((t) => !t.folded).length, 1, "exactly one turn is open on the page, and it is the new one");
  assert.equal(after.page.find((t) => !t.folded)?.id, newest, "the open turn is the one the reader just sent");
  assert.equal(after.pinned.every((t) => t.folded), true, `the pinned copies are folded too: ${JSON.stringify(after.pinned)}`);

  // The console on the card's foot: every frame in which it was taller than its window had its scrollTop at its own
  // end, and the last drawn foot was inside the glass. A console that stopped following would have frames with slack
  // below the last drawn line, and a foot that left the window would fail the bound on the last frame.
  assert.ok(foot.samples > 10, `the recorder saw the turn while it streamed (${foot.samples} frames)`);
  assert.ok(foot.overflowing.length > 5, `the console outgrew its window while the answer streamed (${foot.overflowing.length} frames)`);
  assert.equal(foot.overflowing.filter((s) => Math.abs(s.top - s.max) > 2).length, 0, "every overflowing frame was on the console's foot");
  assert.ok(foot.last && foot.last.bottom <= foot.last.h + 2, `the console's foot is inside the window (${foot.last?.bottom} <= ${foot.last?.h})`);
  assert.ok(foot.last && Math.abs(foot.last.top - foot.last.max) <= 2, `and it is at the console's own foot (${foot.last?.top} == ${foot.last?.max})`);
  const newConsole = after.consoles.find((c) => c.turn === newest && !c.pinned);
  assert.ok(newConsole && newConsole.streamed >= RUN_LINES, `every streamed line reached the console: ${newConsole?.streamed}`);

  // ---- THE AUTOMATED TURN ---------------------------------------------------------------------------------------
  // The reader's turn must be QUIET first. A run does not settle in one frame: the completion frame clears the turn's
  // running mark, and the panel's review lane then pushes one more row into the console a moment later, which would
  // look like the automated turn moving a scrollTop. So the last thing the fixture writes is waited for BY NAME, and
  // only then is the arrival measured. (The lane records every settled run; a build without it fails this wait loudly
  // rather than measuring a half-settled card.)
  await page.waitForFunction(
    ([thread, id]) => {
      const t = document.querySelector(`.job[data-thread="${thread}"] .turn[data-turn="${id}"]`);
      if (!t || t.classList.contains("is-running")) return false;
      const out = t.querySelector(".job-out");
      return Boolean(out) && /result ready for review/.test(out.textContent);
    },
    [THREAD, newest],
    { timeout: 20_000 },
  );
  await page.waitForTimeout(200);
  const autoBefore = await read();
  const auto = await post(panel.base, "/api/agents/reply", { thread: THREAD, text: "a turn the panel wrote", origin: { kind: "assistant-message" } });
  assert.equal(auto.status, 202, `an automated turn is accepted: ${auto.status} ${JSON.stringify(auto.json)}`);
  const autoId = auto.json?.job?.id;
  assert.ok(autoId, "the automated turn has an id");
  await page.waitForFunction(
    ([thread, id]) => Boolean(document.querySelector(`.job[data-thread="${thread}"] .turn[data-turn="${id}"]`)),
    [THREAD, autoId],
    { timeout: 20_000 },
  );
  await page.waitForTimeout(400);
  const autoAfter = await read();
  ledger.auto = { id: autoId, before: autoBefore, after: autoAfter };

  // The page index: still the newest page, still with the newer arrow disabled. The pager's count moves because the
  // thread is one turn longer; the page the reader is on does not.
  assert.equal(autoAfter.newerDisabled, true, "an automated turn does not page the card");
  assert.equal(autoAfter.olderDisabled, false, "and does not walk it back either");

  // Every fold that existed before the arrival is what it was, compared by id rather than by slot, because the page's
  // slice shifted by one when the newer turn arrived.
  const foldMap = (snapshot) => {
    const out = {};
    for (const t of snapshot.page) out[t.id] = t.folded;
    for (const t of snapshot.pinned) out[`${t.id}:pin`] = t.folded;
    return out;
  };
  const beforeFolds = foldMap(autoBefore);
  const afterFolds = foldMap(autoAfter);
  for (const id of ["tkown10", "tkown11", "tkown12", newest]) {
    assert.equal(afterFolds[id], beforeFolds[id], `turn ${id} keeps its fold`);
  }
  assert.equal(afterFolds[newest], false, "the turn the reader sent is still open");
  assert.equal(afterFolds["tkown11:pin"], true, "pinned turn 11 stays folded");
  assert.equal(afterFolds["tkown12:pin"], true, "pinned turn 12 stays folded");

  // Every scrollTop: the page's and each console's that is on the page in both reads.
  assert.equal(autoAfter.windowY, autoBefore.windowY, `the page did not move (${autoBefore.windowY} -> ${autoAfter.windowY})`);
  assert.equal(autoAfter.cardScrollTop, autoBefore.cardScrollTop, "the card's own scroll did not move");
  const consoles = (snapshot) => {
    const out = {};
    for (const c of snapshot.consoles) out[`${c.turn}${c.pinned ? ":pin" : ""}`] = c.scrollTop;
    return out;
  };
  const cb = consoles(autoBefore);
  const ca = consoles(autoAfter);
  for (const key of Object.keys(cb)) {
    if (ca[key] === undefined) continue;
    assert.equal(ca[key], cb[key], `console ${key} keeps its scrollTop`);
  }

  assert.deepEqual(errors.pageErrors, [], "the page raised no errors");
  assert.deepEqual(errors.consoleErrors, [], "the page logged no console errors");
});
