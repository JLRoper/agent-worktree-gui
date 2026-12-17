#!/usr/bin/env node
// THE CLOSED CARD CARRIES THE RE-ASK, AND A RE-ASK FOLDS IT TO ONE LINE.
// HARNESS: LIVE GATE - `npm run verify:clarify-reask-line`, an alias for `node tools/verify-clarify-reask-line.mjs`.
//
//   node tools/verify-clarify-reask-line.mjs              # this checkout, one headless Chromium
//   node tools/verify-clarify-reask-line.mjs --keep       # leave the sandbox on disk
//   node tools/verify-clarify-reask-line.mjs --shot <dir> # where the captures go
//
// Queue row 1160. The header popup has always drawn a re-ask on an expired question. The turn stream had two expired
// cards: `questionEnded` (a turn that ended with its question open) already carried the button, and the closed-record
// card (`questionAnswered`, "closed unanswered - nothing was sent") had no control at all - even though
// `closeQuestion` stores the question's key, so the card held everything the press needs. And a press, from either
// surface, left the whole dead card standing: the store recorded the re-ask and the turn card never learned of it.
//
// WHAT THIS PINS, against a real page on a real panel:
//   1. THE CLOSED CARD SHOWS THE RE-ASK. An expired closed card draws the button, carrying the STORED key, and one
//      card (never a copy) for the question.
//   2. ONE PRESS FOLDS IT TO ONE LINE. The page's own press posts to `POST /api/clarify/reask`; with the asking
//      thread's live run still out the route answers QUEUED, and the card becomes one strip - the queued wording, the
//      ask clipped to a line, the closed clock - with no question body and no live control on it.
//   3. THE STORE CARRIES IT. The record the fold was drawn from is the store's own (read back from the route as
//      `reasked`), not a page mark: the panel's answer is the evidence.
//   4. THE LINE OPENS THE CARD, AND THE POPUP READS THE SAME RECORD. Pressing the strip brings the full question and
//      its choices back, and the Clarify popup's own row for the same question draws the same queued record.
//
// WHAT IS THE SHIPPED CODE. The server is this checkout's server.js on a spare port with a state folder of its own;
// the jobs are a seeded store (one finished turn that closed with its question still open, beside a live turn on the
// same thread, which is what makes the press queue); the clarify rows are the same `clarify-history.json` the panel
// writes in life; the button, the click, the strip and the popup are the page's own. A loopback stub runs API exists
// only so the boot reconcile can read the live turn's run.
//
// Exit: 0 every claim held; 1 one failed; 2 the run could not measure what it claims (no Playwright).
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./browser.mjs";
import { configureRepo, git, startPanel } from "./panel-testkit.mjs";
import { ClarifyHistory } from "../lib/clarify-history.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const KEEP = argv.includes("--keep");
const TREE = path.resolve(HERE, "..");
const SHOT_DIR = path.resolve(opt("--shot", path.join(TREE, "docs", "reports", "assets", "clarify-reask-line")));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let checks = 0;
let failures = 0;
const results = [];
const check = (name, cond, extra = "") => {
  checks += 1;
  if (!cond) failures += 1;
  results.push({ name, ok: Boolean(cond), extra });
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `: ${extra}` : ""}`);
};

// ---- the seed ------------------------------------------------------------------------------------------------
const THREAD = "reask-line-thread";
const CLOSED_JOB = "closedjob1";
const LIVE_JOB = "livejob1";
const LIVE_RUN = "run_reask_line_live";
const PROMPT = "prompt-line-1";
const KEY = `clarify:${CLOSED_JOB}:${PROMPT}`;
const QUESTION =
  "Should the closed card carry the re-ask button, and fold to one line once the question has been asked again, with the full question one press away behind the line?";
const CHOICES = ["the button and the one line (Recommended)", "the button only", "the line only", "leave the card as it is"];
const CLOSED_WHY = "closed unanswered";

// The stub Runs API: one scripted run that is parked and plain, so the boot reconcile can read the live turn's run
// and the thread stays busy. Nothing here answers a question.
function makeGateway() {
  const runs = new Map();
  runs.set(LIVE_RUN, { id: LIVE_RUN, promptId: null, kind: "plain" });
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const json = (code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/v1/capabilities") {
      return json(200, {
        version: "clarify-reask-line-stub",
        features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_cwd: true },
      });
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      req.resume();
      return req.on("end", () => json(202, { run_id: `run_reask_line_${Date.now()}`, status: "running" }));
    }
    const one = /^\/v1\/runs\/([^/]+)$/.exec(url.pathname);
    if (one && req.method === "GET") {
      if (!runs.has(one[1])) return json(404, { error: { code: "run_not_found", message: "no such run" } });
      return json(200, { run_id: one[1], status: "running", output: "", pending_controls: [] });
    }
    const ev = /^\/v1\/runs\/([^/]+)\/events$/.exec(url.pathname);
    if (ev && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": open\n\n");
      const tick = setInterval(() => res.write(": keep\n\n"), 5_000);
      req.on("close", () => clearInterval(tick));
      return undefined;
    }
    const stop = /^\/v1\/runs\/([^/]+)\/stop$/.exec(url.pathname);
    if (stop && req.method === "POST") {
      req.resume();
      return req.on("end", () => json(200, { status: "stopped" }));
    }
    return json(404, { error: { code: "not_found", message: url.pathname } });
  });
  return {
    server,
    listen: () =>
      new Promise((resolve) => {
        server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`));
      }),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

// The console's view of the thread's card: every closed trace, the folded strip, and the full card's own parts.
const readCard = (page) =>
  page.evaluate((thread) => {
    const card = document.querySelector(`.job[data-thread="${thread}"]`);
    if (!card) return null;
    const done = [...card.querySelectorAll(".turn-question-done")];
    return {
      cards: done.length,
      closed: done.filter((el) => el.classList.contains("is-closed")).length,
      ended: done.filter((el) => el.classList.contains("is-ended")).length,
      folded: done.filter((el) => el.classList.contains("is-reaskline")).map((el) => ({
        text: (el.innerText || "").replace(/\s+/g, " ").trim(),
        key: el.dataset.qreaskline || "",
        question: Boolean(el.querySelector(".tqd-question")),
        reaskPress: Boolean(el.querySelector("[data-qreask]")),
      })),
      bodies: done.map((el) => ({
        closed: el.classList.contains("is-closed"),
        question: (el.querySelector(".tqd-question")?.innerText || "").replace(/\s+/g, " ").trim(),
        choices: [...el.querySelectorAll(".tqd-choice")].map((c) => (c.innerText || "").replace(/\s+/g, " ").trim()),
        reask: el.querySelector("[data-qreask]")?.dataset?.qreask || "",
        reaskLine: el.querySelector("[data-qreaskline]")?.dataset?.qreaskline || "",
        // The press control's own words: on an open card with a record it is the sent/queued note, not a send.
        press: (el.querySelector("[data-qreaskline]")?.innerText || "").replace(/\s+/g, " ").trim(),
        note: (el.querySelector("[data-qreask-note]")?.innerText || "").replace(/\s+/g, " ").trim(),
      })),
      answers: card.querySelectorAll("[data-qanswer], [data-qsend], [data-qpick], textarea").length,
    };
  }, THREAD);

const main = async () => {
  const pw = loadPlaywright();
  if (!pw) {
    console.log("BROWSER-HALF-NOT-RUN: no playwright on this box (set PANEL_PLAYWRIGHT_ROOT)");
    process.exit(2);
  }
  mkdirSync(SHOT_DIR, { recursive: true });
  const work = mkdtempSync(path.join(os.tmpdir(), "wtgui-reask-line-"));
  const roots = [path.join(work, "rootA")];
  const repo = path.join(roots[0], "proj");
  let sandbox = null;
  let gw = null;
  let browser = null;
  try {
    mkdirSync(path.join(repo, "docs"), { recursive: true });
    git(repo, "init", "-q", "-b", "main");
    configureRepo(repo);
    writeFileSync(path.join(repo, "docs", "a.md"), "# Title\n\nbody line\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "first");

    // ---- the seed: the question that closed unanswered, and a live turn on the same thread -------------------
    mkdirSync(path.join(work, "logs"), { recursive: true });
    const askedAt = new Date(Date.now() - 180_000).toISOString();
    const closedAt = new Date(Date.now() - 60_000).toISOString();
    const seed = new ClarifyHistory({ file: path.join(work, "logs", "clarify-history.json") });
    seed.ask({
      key: KEY,
      requestId: PROMPT,
      jobId: CLOSED_JOB,
      thread: THREAD,
      agent: "the turn that closed",
      tree: "proj",
      treePath: repo,
      question: QUESTION,
      choices: CHOICES,
      askedAt,
    });
    seed.closed(KEY, { why: CLOSED_WHY, at: closedAt });

    const seededJobs = {
      jobs: [
        {
          id: CLOSED_JOB,
          thread: THREAD,
          turn: 1,
          reply: false,
          existing: true,
          prompt: "the turn that closed with its question still open",
          cwd: repo,
          ownerPath: null,
          projectPath: null,
          worktree: null,
          worktreePath: repo,
          runId: null,
          status: "done",
          exitCode: 0,
          startedAt: askedAt,
          endedAt: closedAt,
          lines: [{ kind: "dim", text: "the turn finished while the card was still open" }],
          artifacts: [],
          question: null,
          questionDone: {
            closed: true,
            why: CLOSED_WHY,
            key: KEY,
            requestId: PROMPT,
            jobId: CLOSED_JOB,
            thread: THREAD,
            question: QUESTION,
            choices: CHOICES,
            askedAt,
            at: closedAt,
          },
        },
        {
          id: LIVE_JOB,
          thread: THREAD,
          turn: 2,
          reply: true,
          existing: true,
          prompt: "a live turn on the same thread, so the thread is busy and the press queues",
          cwd: repo,
          ownerPath: null,
          projectPath: null,
          worktree: null,
          worktreePath: repo,
          runId: LIVE_RUN,
          status: "running",
          startedAt: new Date(Date.now() - 5_000).toISOString(),
          lines: [{ kind: "dim", text: "a turn that is still running" }],
          artifacts: [],
          question: null,
          questionDone: null,
        },
      ],
    };
    writeFileSync(path.join(work, "logs", "jobs.json"), JSON.stringify(seededJobs), "utf8");

    gw = makeGateway();
    const gwUrl = await gw.listen();
    sandbox = await startPanel({
      root: TREE,
      dir: work,
      config: {
        scanRoots: roots,
        projects: [],
        refreshSeconds: 30,
        worktreeSeconds: 60,
        midSeconds: 60,
        dormantSeconds: 60,
        slowSeconds: 300,
        fetchSeconds: -1,
        assistant: { enabled: false },
        remoteBranchPolicy: "local-only",
        defaultCwd: repo,
        apiServer: { url: gwUrl, key: "probe" },
      },
      env: { API_SERVER_KEY: "" },
    });
    console.log(`panel ${sandbox.base} (${TREE})`);

    browser = await pw.chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(String((e && e.message) || e).slice(0, 240)));
    await page.goto(sandbox.base, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof state !== "undefined" && state.jobs, null, { timeout: 30_000 });

    // The seed has no owner path, so the thread's card lands in the unattached list, which is folded on a fresh page.
    await page
      .evaluate(() => {
        const head = document.querySelector('[data-toggle-fixed="agents"]');
        if (head && document.getElementById("agents")?.classList.contains("fixed-collapsed")) head.click();
      })
      .catch(() => {});

    // ---- 1. the closed card shows the re-ask ----------------------------------------------------------------
    let card = null;
    const seen = Date.now() + 20_000;
    while (Date.now() < seen) {
      card = await readCard(page);
      if (card && card.closed) break;
      await sleep(250);
    }
    check("the expired closed card is drawn on its thread", Boolean(card && card.closed === 1), card ? `${card.cards} trace(s)` : "no card");
    check("its record's key is what the re-ask carries", Boolean(card?.bodies?.[0]?.reask), card?.bodies?.[0]?.reask || "no button");
    check("the button IS the stored key, not a copy of the question", card?.bodies?.[0]?.reask === KEY, card?.bodies?.[0]?.reask || "");
    check("a closed trace offers no answer control", card?.answers === 0, `${card?.answers} answer control(s)`);
    check("one copy of the question, never two", card?.cards === 1, `${card?.cards} trace(s)`);
    await page.screenshot({ path: path.join(SHOT_DIR, "closed-card-with-reask.png") });

    // ---- 2. the press folds it to one line ------------------------------------------------------------------
    await page.click(`.job[data-thread="${THREAD}"] [data-qreask]`);
    let folded = null;
    const foldedBy = Date.now() + 20_000;
    while (Date.now() < foldedBy) {
      card = await readCard(page);
      folded = card?.folded?.[0] || null;
      if (folded) break;
      await sleep(250);
    }
    check("the press folds the card to the one-line strip", Boolean(folded), folded ? folded.text : "still the full card");
    check("the strip is ONE line, not a second copy of the card", Boolean(folded && folded.question === false), folded ? `question body: ${folded.question}` : "");
    check("the strip says the re-ask is queued behind the running turn", Boolean(folded && /queued - sends when the turn ends/.test(folded.text)), folded?.text || "");
    check("the strip names the question's key", folded?.key === KEY, folded?.key || "");
    check("the strip offers no re-ask press of its own", Boolean(folded && folded.reaskPress === false), folded ? `press: ${folded.reaskPress}` : "");
    check("the strip keeps the closed clock", Boolean(folded && /closed \d\d:\d\d/.test(folded.text)), folded?.text || "");
    // The store is the authority: the panel's own read must carry the record the fold was drawn from.
    const cards = await fetch(`${sandbox.base}/api/clarify/history?cards=1`).then((r) => r.json());
    const reasked = (cards.reasked || []).find((r) => r.key === KEY) || null;
    check("the panel's own read carries the re-ask record", Boolean(reasked && reasked.reask), reasked ? JSON.stringify(reasked.reask).slice(0, 120) : "no reasked row");
    check("the record is queued, not sent", reasked?.reask?.queued === true, String(reasked?.reask?.queued));
    await page.screenshot({ path: path.join(SHOT_DIR, "folded-one-line.png") });

    // ---- 3. the line opens the card again -------------------------------------------------------------------
    await page.click(`[data-qreaskline="${KEY}"]`);
    let open = null;
    const openBy = Date.now() + 20_000;
    while (Date.now() < openBy) {
      card = await readCard(page);
      open = card && card.folded.length === 0 ? card.bodies[0] : null;
      if (open) break;
      await sleep(250);
    }
    check("pressing the strip opens the full card again", Boolean(open), open ? "open" : "still folded");
    check("the question is back, whole", Boolean(open && open.question === QUESTION), open ? open.question.slice(0, 80) : "");
    check("the choices are back", Boolean(open && open.choices.length === CHOICES.length), open ? `${open.choices.length} choice(s)` : "");
    check("the note is the way back to the line, and is not a second send", Boolean(open && open.reaskLine === KEY && !open.reask), open ? `${open.reaskLine} / press=${open.reask}` : "");
    check("the note draws the queued record", Boolean(open && /queued - sends when the turn ends/.test(open.press)), open?.press || open?.note || "");
    await page.screenshot({ path: path.join(SHOT_DIR, "expanded-again.png") });

    // ---- 4. the popup reads the same record -----------------------------------------------------------------
    await page.evaluate(() => window.clarifyHistoryOpen?.());
    await page.waitForFunction(() => document.querySelector("#clarify-pop") && document.querySelector("#clarify-pop").hidden === false, null, { timeout: 15_000 });
    let popup = null;
    const popBy = Date.now() + 15_000;
    while (Date.now() < popBy) {
      popup = await page.evaluate(() => {
        const pop = document.querySelector("#clarify-pop");
        const rows = [...(pop?.querySelectorAll(".ch-row") || [])];
        return {
          rows: rows.length,
          all: rows.map((r) => r.className),
          closed: rows.filter((r) => r.classList.contains("is-closed")),
          text: rows.filter((r) => r.classList.contains("is-closed")).map((r) => (r.innerText || "").replace(/\s+/g, " ").trim()),
          anyText: rows.map((r) => (r.innerText || "").replace(/\s+/g, " ").trim()),
        };
      });
      if (popup.anyText.some((t) => /queued - sends when/.test(t))) break;
      await sleep(250);
    }
    // The store row is closed, and its thread still has a live turn: the popup resolves it as a LATE row (answerable
    // by a reply), not as is-closed. The record is what matters here, and it is drawn on that row.
    check("the popup lists the question as one row", Boolean(popup && popup.rows === 1), popup ? `${popup.rows} row(s): ${popup.all.join(" | ")}` : "no popup");
    check(
      "the popup's row draws the SAME queued record, and names the run it waits behind",
      Boolean(popup && /queued - sends when turn livejob1/.test(popup.anyText[0] || "")),
      popup?.anyText?.[0] || "",
    );
    await page.screenshot({ path: path.join(SHOT_DIR, "popup-same-record.png") });

    check("the page raised no script error while folding and opening", errors.length === 0, errors.join(" | "));
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (sandbox) await sandbox.stop?.().catch(() => {});
    if (gw) await gw.close().catch(() => {});
    if (!KEEP) rmSync(work, { recursive: true, force: true });
    else console.log(`kept ${work}`);
  }
  console.log(`\n${failures ? "FAIL" : "PASS"}  ${checks - failures}/${checks} checks`);
  process.exit(failures ? 1 : 0);
};

main().catch((err) => {
  console.error(`the gate could not finish: ${String((err && err.stack) || err)}`);
  process.exit(1);
});
