// test/e2e/own-send-assistant.spec.mjs - the reader's own send, from an ASSISTANT's console, in headless Chromium.
//
// ROW 939. The reader's report was measured on his own assistant console (job 74bdf991, thread panel-assistant-3,
// origin null): the tail followed his turn, and neither the fold nor the page did. public/board/replies.js asked the
// predicate and then called the landing only when the thread was NOT an assistant's:
//
//     if (!toAssistant && ownSend) ownSendFocus(thread, d.job.id);
//
// so an assistant's console - the one the reader briefs his assistant from all day - never folded its older turns and
// never moved off the page it was showing. The tail still worked, because the press arms the session pane's own
// follow latch before the POST, which is exactly the split he reported.
//
// WHAT THIS SPEC PROVES, on a real assistant card in a real float: twelve settled turns, the card walked to its
// oldest page with four turns open (two on the page, two pinned copies above it), one send from the console's own box.
// Afterwards every older turn is closed (both copies of a pinned one), only the new turn is open, the card is on its
// last page with the newer arrow disabled, and the console's foot follows the run's own lines.
//
// A FAILING CASE IS A FAILURE, NOT A TEST TO RE-AIM. Before the fix this spec's first assertion after the send fails:
// the four turns are still open and the card is still on its oldest page.
//
//   RUN   node --test --test-reporter=spec test/e2e/own-send-assistant.spec.mjs
//         npm run test:e2e:own-send-assistant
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

// The primary assistant's own thread in a fresh store is `panel-assistant`; the float draws its card from the same
// conversationHtml every worker card uses, pager and all.
const THREAD = "panel-assistant";
const TURNS = 12;
const SEED_LINES = 25;
const RUN_LINES = 60;
const LINE_EVERY_MS = 20;

const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-own-send-assistant-"));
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
      id: `tkassist${i + 1}`,
      thread: THREAD,
      turn: i + 1,
      prompt: `fixture turn ${i + 1}`,
      status: "done",
      exitCode: 0,
      startedAt: new Date(at).toISOString(),
      endedAt: new Date(at + 30_000).toISOString(),
      durationMs: 30_000,
      finalMessage: "done",
      assistant: true,
      cwd: repo,
      ownerPath: repo,
      worktreePath: repo,
      lines,
    });
  }
  writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));
}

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
          res.write(`event: run.completed\ndata: ${JSON.stringify({ event: "run.completed", output: "", exit_code: 0 })}\n\n`);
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

// The assistant card's own reads. Its body is a scrollport inside the float, so the console and the body both have a
// scrollTop worth naming.
const READ = (thread) => {
  const card = document.querySelector(`#assistant .job[data-thread="${thread}"]`);
  if (!card) return { missing: "the assistant's card is not on the page" };
  const body = card.querySelector(":scope > .job-body");
  const row = (t) => ({ id: t.dataset.turn, folded: t.classList.contains("folded") });
  const pageTurns = [...body.querySelectorAll(":scope > .turn")];
  const pinTurns = [...card.querySelectorAll(".pinned-turns .turn")];
  const consoles = [...card.querySelectorAll(".turn .job-out")].map((out) => ({
    turn: out.closest(".turn")?.dataset.turn || null,
    pinned: Boolean(out.closest(".pinned-turns")),
    scrollTop: Math.round(out.scrollTop),
    scrollMax: Math.round(out.scrollHeight - out.clientHeight),
    bottom: Math.round(out.getBoundingClientRect().bottom),
    viewBottom: Math.round(body.getBoundingClientRect().bottom),
    streamed: (out.textContent.match(/run line \d+:/g) || []).length,
  }));
  return {
    pager: card.querySelector(".pager-n")?.textContent.trim() || null,
    olderDisabled: card.querySelector('[data-turn-page="older"]')?.disabled ?? null,
    newerDisabled: card.querySelector('[data-turn-page="newer"]')?.disabled ?? null,
    page: pageTurns.map(row),
    pinned: pinTurns.map(row),
    open: [...pageTurns, ...pinTurns].filter((t) => !t.classList.contains("folded")).map((t) => t.dataset.turn),
    consoles,
    bodyTop: Math.round(body.scrollTop),
    bodyMax: Math.round(body.scrollHeight - body.clientHeight),
  };
};

const read = () => page.evaluate(READ, THREAD);

async function openAssistant() {
  await page.evaluate(() => {
    localStorage.setItem("wm.assistantFloat", JSON.stringify({ x: 380, y: 40, w: 720, h: 760 }));
    localStorage.setItem("wm.assistantOpen", "1");
    localStorage.removeItem("wtgui.zoom");
  });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector(`#assistant .job[data-thread="${THREAD}"]`, { timeout: 45_000 });
  await page.waitForSelector(`#assistant .job[data-thread="${THREAD}"] .reply-box[data-reply="${THREAD}"]`, { state: "visible", timeout: 30_000 });
}

async function pagerStep(which) {
  await page.locator(`#assistant .job[data-thread="${THREAD}"] [data-turn-page="${which}"]`).click();
  await page.waitForTimeout(140);
}

async function pagerToOldest() {
  for (let guard = 0; guard < 8; guard += 1) {
    const disabled = await page.evaluate(
      (thread) => document.querySelector(`#assistant .job[data-thread="${thread}"] [data-turn-page="older"]`)?.disabled ?? true,
      THREAD,
    );
    if (disabled) return;
    await pagerStep("older");
  }
  throw new Error("the assistant's card never reached its oldest page");
}

async function openOnPage(count) {
  const ids = await page.evaluate(
    ([thread, n]) => {
      const card = document.querySelector(`#assistant .job[data-thread="${thread}"]`);
      return [...card.querySelectorAll(":scope > .job-body > .turn.folded")].map((t) => t.dataset.turn).slice(0, n);
    },
    [THREAD, count],
  );
  for (const id of ids) {
    await page.locator(`#assistant .job[data-thread="${THREAD}"] [data-toggle-turn="${id}"] .turn-text`).click();
    await page.waitForTimeout(90);
  }
  return ids;
}

async function pinAndOpen(id) {
  await page.locator(`#assistant .job[data-thread="${THREAD}"] [data-star-turn="${id}"]`).click();
  await page.waitForTimeout(120);
  await page.locator(`#assistant .job[data-thread="${THREAD}"] .pinned-turns [data-toggle-turn="pin:${id}"] .turn-text`).click();
  await page.waitForTimeout(90);
}

it("an assistant console's own send folds the thread, opens the new turn and lands the card on its last page", async () => {
  seedTurns();
  stub = await stubGateway();
  panel = await startPanel({
    dir,
    config: { apiServer: { url: stub.url, key: "sandbox-key" }, fetchSeconds: -1, refreshSeconds: 3600 },
  });

  const { chromium } = PW;
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 960 }, deviceScaleFactor: 1 });
  const errors = attachPageCollectors(page);

  await page.goto(panel.base, { waitUntil: "domcontentloaded" });
  await openAssistant();

  // Two pinned turns open above the page, then the card walked to its oldest page with every turn it draws opened.
  await pinAndOpen("tkassist11");
  await pinAndOpen("tkassist12");
  await pagerToOldest();
  const opened = await openOnPage(9);
  const before = await read();
  ledger.before = before;
  ledger.opened = opened;

  assert.equal(before.missing, undefined, `the assistant's card reached the page (${before.missing || "ok"})`);
  assert.equal(before.olderDisabled, true, `the card is on its oldest page: ${before.pager}`);
  assert.equal(before.newerDisabled, false, "the oldest page has a newer page to go to");
  assert.ok(before.open.includes("tkassist11") && before.open.includes("tkassist12"), `both pinned copies are open: ${JSON.stringify(before.open)}`);
  assert.ok(before.open.length >= 4, `four turns are open before the send: ${JSON.stringify(before.open)}`);

  // ---- THE READER'S OWN SEND, from the assistant console's own box --------------------------------------------
  const sent = page.waitForResponse((r) => r.url().includes("/api/assistant/say") && r.request().method() === "POST");
  await page.locator(`#assistant .reply-box[data-reply="${THREAD}"]`).fill("a message the reader typed");
  await page.locator(`#assistant .btn-reply[data-thread="${THREAD}"]`).click();
  const answer = await sent;
  const answerJson = await answer.json().catch(() => null);
  const newest = answerJson?.job?.id;
  const sendStatus = answer.status();
  const sendOrigin = answerJson?.job?.origin ?? null;
  assert.ok(newest, `the assistant route answered with a turn: ${JSON.stringify(answerJson).slice(0, 300)}`);
  // The page has APPLIED the turn when the card's own signature names it - that is a fact about the store, not about
  // the fold or the page, and it is what lets the assertions below report the defect instead of waiting on it.
  await page.waitForFunction(
    ([thread, id]) => {
      const card = document.querySelector(`#assistant .job[data-thread="${thread}"]`);
      return Boolean(card) && String(card.dataset.sig || "").includes(id);
    },
    [THREAD, newest],
    { timeout: 20_000 },
  );
  await page.waitForTimeout(500);
  const after = await read();
  ledger.after = after;
  ledger.send = { status: sendStatus, id: newest, origin: sendOrigin };

  assert.equal(sendStatus, 202, `the panel accepted the send: ${sendStatus}`);
  assert.equal(sendOrigin, null, "the assistant console's own send carries no origin");

  assert.equal(after.newerDisabled, true, `the card is on its last page: ${after.pager}`);
  assert.equal(after.olderDisabled, false, "the last page still has older pages behind it");
  assert.deepEqual(after.open.filter((id) => id !== newest), [], `every older turn is closed, pinned copies included: ${JSON.stringify(after.open)}`);
  assert.equal(after.page.filter((t) => !t.folded).length, 1, "exactly one turn is open on the page, and it is the new one");
  assert.equal(after.page.find((t) => !t.folded)?.id, newest, "the open turn is the one the reader just sent");
  assert.equal(after.pinned.every((t) => t.folded), true, `the pinned copies are folded too: ${JSON.stringify(after.pinned)}`);
  // The float's body IS the scrollport (`isCardScrollport`), so the tail the landing arms is that body at its end.
  assert.equal(after.bodyTop, after.bodyMax, `the card's body is on its foot (${after.bodyTop} == ${after.bodyMax})`);
  const fresh = after.consoles.find((c) => c.turn === newest && !c.pinned);
  assert.ok(fresh && fresh.bottom <= fresh.viewBottom + 2, `the new console's foot is inside the card (${fresh?.bottom} <= ${fresh?.viewBottom})`);

  assert.deepEqual(errors.pageErrors, [], "the page raised no errors");
  assert.deepEqual(errors.consoleErrors, [], "the page logged no console errors");
});
