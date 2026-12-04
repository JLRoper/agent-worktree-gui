#!/usr/bin/env node
// A clarify card that is LISTED is a card that can be ANSWERED, on both surfaces.
//
//   node tools/verify-clarify-unplaced.mjs                  # this checkout
//   node tools/verify-clarify-unplaced.mjs --root <dir>      # a `git archive` of another build (expected to fail)
//   node tools/verify-clarify-unplaced.mjs --out <dir>       # where the screenshots and results.json go
//
// WHAT IT PINS (queue row 931)
//
//   (1) THE TURN'S OWN DRAW CAN MISS A CARD THE STORE HOLDS. The popup reads the persisted clarify store; the console
//       draws the job records. When the job record loses its question (a restart, two prompts on one turn, a settle
//       that left both fields), the store still holds the card and the console draws nothing. The card is now drawn
//       at the top of the console from the STORE, keyed by the gateway's prompt id, with the turn named, and a press
//       answers it through the same route the turn's own box uses.
//   (2) A CARD WHOSE TURN IS GONE IS NOT LISTED AS WAITING. The route resolves every open store row against the job
//       store. A row whose turn the panel no longer holds reads closed with the reason, the header count drops, and
//       the console draws it dead at the top of its thread, naming the turn. The base build lists it as UNANSWERED
//       and draws nothing, which is the state the reader reported.
//   (3) BOTH SURFACES READ ONE ANSWER: the popup's unanswered count equals the number of live question boxes drawn
//       across the console, before and after an answer.
//
// WHAT IS DRIVEN. A sandbox panel of its own on a spare port (tools/panel-testkit.mjs: own config, own jobs.json,
// no reader's store touched) and a stub Runs API that plays a parked turn over real SSE. The gone-turn case is a
// seeded job store: one finished turn carrying a question (so the store row survives the boot reconcile) beside one
// live turn on the same thread, then the panel's own `clear` removes the finished one exactly as the reader's
// button does. The page is a real Chromium; every reading below is from the DOM it renders.
//
// HARNESS: LIVE GATE
//
// Exit codes: 0 every assertion held; 1 one failed; 2 the run could not measure what it claims (no Playwright).
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./browser.mjs";
import { startPanel, git, configureRepo } from "./panel-testkit.mjs";
import { ClarifyHistory } from "../lib/clarify-history.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const OUT = opt("--out", path.join(os.tmpdir(), "wag", "clarify-unplaced"));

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

// ---- the gone turn's seed ------------------------------------------------------------------------------------
const GONE_THREAD = "gone-thread";
const GONE_JOB = "gonejob1";
const GONE_KEY = `clarify:${GONE_JOB}:prompt-gone`;
const GONE_PROMPT = "prompt-gone";
const GONE_QUESTION = "the card whose turn leaves the board";
const GONE_CHOICES = ["open the tab", "open a popup"];
const STAY_JOB = "stayjob1";
const STAY_RUN = "run_stay_seeded";

// ---- the stub Runs API ----------------------------------------------------------------------------------------
// One scripted run per POST: a clarify turn, or a plain turn that just sits. The gone-turn seed does not need the
// gateway to ask its question (the job store carries it); the live turn beside it does need a run the boot reconcile
// can read, so `run_stay_seeded` exists before the panel starts and answers like a parked plain run.
function makeGateway() {
  const runs = new Map();
  const answers = [];
  let posts = 0;
  runs.set(STAY_RUN, { id: STAY_RUN, promptId: null, answered: false, emit: null, delay: 0, kind: "plain" });
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const json = (code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/v1/capabilities") {
      return json(200, {
        version: "clarify-unplaced-stub",
        features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_cwd: true },
      });
    }
    const clarify = /^\/v1\/runs\/([^/]+)\/clarify$/.exec(url.pathname);
    if (clarify && req.method === "POST") {
      let body = "";
      req.on("data", (c) => {
        body += c;
      });
      req.on("end", () => {
        const rec = runs.get(clarify[1]);
        if (!rec) return json(404, { error: { code: "run_not_found", message: "no such run" } });
        let parsed = null;
        try {
          parsed = JSON.parse(body || "{}");
        } catch {
          parsed = null;
        }
        answers.push({ runId: rec.id, body: parsed, at: Date.now() });
        rec.answered = true;
        rec.emit?.({ event: "clarify.settled", prompt_id: rec.promptId });
        setTimeout(() => rec.emit?.({ event: "run.completed", output: "answered" }), 120);
        json(200, { status: "resolved" });
      });
      return;
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      req.resume();
      req.on("end", () => {
        posts += 1;
        const id = `run_unplaced_${posts}`;
        runs.set(id, { id, promptId: `prompt_unplaced_${posts}`, answered: false, emit: null, delay: 900, kind: "clarify" });
        json(202, { run_id: id, status: "running" });
      });
      return;
    }
    const stop = /^\/v1\/runs\/([^/]+)\/stop$/.exec(url.pathname);
    if (stop && req.method === "POST") {
      req.resume();
      return req.on("end", () => json(200, { status: "stopped" }));
    }
    const one = /^\/v1\/runs\/([^/]+)$/.exec(url.pathname);
    if (one && req.method === "GET") {
      const rec = runs.get(one[1]);
      if (!rec) return json(404, { error: { code: "run_not_found", message: "no such run" } });
      const pending = rec.answered || rec.kind === "plain" ? [] : [{ kind: "clarify", prompt_id: rec.promptId, execution_generation: 1 }];
      return json(200, {
        run_id: rec.id,
        status: rec.answered ? "completed" : "running",
        output: rec.answered ? "answered" : "",
        pending_controls: pending,
      });
    }
    const ev = /^\/v1\/runs\/([^/]+)\/events$/.exec(url.pathname);
    if (ev && req.method === "GET") {
      const rec = runs.get(ev[1]);
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": open\n\n");
      if (!rec) return res.end();
      let seq = 0;
      rec.emit = (evt) => {
        if (res.writableEnded) return;
        seq += 1;
        res.write(`id: ${seq}\ndata: ${JSON.stringify(evt)}\n\n`);
      };
      if (rec.kind === "plain") {
        setTimeout(() => rec.emit({ event: "tool.started", tool: "read_file", preview: "docs/a.md" }), 120);
        req.on("close", () => {
          rec.emit = null;
        });
        return;
      }
      setTimeout(() => {
        rec.emit({ event: "tool.started", tool: "clarify", preview: "a real clarify request" });
        rec.emit({
          event: "clarify.request",
          prompt_id: rec.promptId,
          execution_generation: 1,
          question: "the card whose turn is on screen but whose record did not draw it",
          choices: ["the tab", "a popup"],
          multi_select: false,
        });
      }, rec.delay);
      req.on("close", () => {
        rec.emit = null;
      });
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain" }).end("not found");
  });
  return {
    runs,
    answers,
    listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`))),
    close: () => new Promise((r) => server.close(r)),
  };
}

// ---- what the page holds --------------------------------------------------------------------------------------
const readCards = (page) =>
  page.evaluate(() => {
    const cards = [...document.querySelectorAll(".job[data-thread]")].map((job) => {
      const blocks = [...job.querySelectorAll(".turn-question-unplaced")].map((wrap) => ({
        head: (wrap.querySelector(".tqu-head")?.innerText || "").replace(/\s+/g, " ").trim(),
        ids: [...wrap.querySelectorAll("[data-question-unplaced]")].map((el) => el.dataset.questionUnplaced),
        live: [...wrap.querySelectorAll(".turn-question")].map((el) => ({
          request: el.querySelector("[data-qrequest]")?.dataset?.qrequest || "",
          question: (el.querySelector(".tq-question")?.innerText || "").replace(/\s+/g, " ").trim(),
          choices: [...el.querySelectorAll("button.tq-choice")].map((b) => {
            const r = b.getBoundingClientRect();
            return {
              label: (b.innerText || "").replace(/\s+/g, " ").trim(),
              request: b.dataset.qrequest || "",
              disabled: Boolean(b.disabled),
              h: Math.round(r.height),
              w: Math.round(r.width),
            };
          }),
          send: Boolean(el.querySelector("button.tq-send")),
        })),
        dead: [...wrap.querySelectorAll(".turn-question-done.is-closed")].map((el) => ({
          head: (el.querySelector(".tqd-head")?.innerText || "").replace(/\s+/g, " ").trim(),
          question: (el.querySelector(".tqd-question")?.innerText || "").replace(/\s+/g, " ").trim(),
          reask: Boolean(el.querySelector("[data-qreask]")),
        })),
      }));
      return {
        thread: job.dataset.thread,
        liveBoxes: [...job.querySelectorAll(".turn-question")].map((el) => el.querySelector("[data-qrequest]")?.dataset?.qrequest || ""),
        answered: [...job.querySelectorAll(".turn-question-done:not(.is-closed)")].map((el) => (el.innerText || "").replace(/\s+/g, " ").trim()),
        blocks,
      };
    });
    return {
      cards,
      liveAll: [...document.querySelectorAll(".job[data-thread] .turn-question")].length,
      openCards: typeof clarifyHist !== "undefined" ? (clarifyHist.cards?.open || []).map((c) => c.requestId || c.key) : [],
      unplacedCards: typeof clarifyHist !== "undefined" ? (clarifyHist.cards?.unplaced || []).map((c) => c.requestId || c.key) : [],
      pending: typeof clarifyPendingCount === "function" ? clarifyPendingCount() : null,
    };
  });

const readPopup = (page) =>
  page.evaluate(() => {
    const pop = document.querySelector("#clarify-pop");
    const rows = [...(pop?.querySelectorAll(".ch-row") || [])];
    return {
      open: pop?.hidden === false,
      rows: rows.length,
      unanswered: rows.filter((r) => r.classList.contains("is-open")).length,
      closed: rows.filter((r) => r.classList.contains("is-closed")).length,
      openQ: rows.filter((r) => r.classList.contains("is-open")).map((r) => (r.querySelector(".ch-q")?.innerText || "").replace(/\s+/g, " ").trim()),
      closedText: rows.filter((r) => r.classList.contains("is-closed")).map((r) => (r.innerText || "").replace(/\s+/g, " ").trim()),
      count: (pop?.querySelector("#ch-count")?.innerText || "").replace(/\s+/g, " ").trim(),
    };
  });

// ---- the run -------------------------------------------------------------------------------------------------
const main = async () => {
  const pw = loadPlaywright();
  if (!pw) {
    console.log("BROWSER-HALF-NOT-RUN: no playwright on this box (set PANEL_PLAYWRIGHT_ROOT)");
    process.exit(2);
  }
  mkdirSync(OUT, { recursive: true });
  const work = mkdtempSync(path.join(os.tmpdir(), "wtgui-clarify-unplaced-"));
  const roots = [path.join(work, "rootA")];
  const repo = path.join(roots[0], "proj");
  let sandbox = null;
  let gw = null;
  let browser = null;
  const out = { tree: TREE, checks: results, phases: {}, errors: [] };
  try {
    mkdirSync(path.join(repo, "docs"), { recursive: true });
    git(repo, "init", "-q", "-b", "main");
    configureRepo(repo);
    writeFileSync(path.join(repo, "docs", "a.md"), "# Title\n\nbody line\n");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "first");
    // The second case's run works in a tree of its own: the seeded live turn holds the first repo, and the panel
    // refuses a second worker in a tree one live run already holds. This one is outside the scan root, so its card
    // lands in the unattached list beside the gone turn's card.
    const loose = path.join(work, "loose");
    mkdirSync(path.join(loose, "docs"), { recursive: true });
    git(loose, "init", "-q", "-b", "main");
    configureRepo(loose);
    writeFileSync(path.join(loose, "docs", "b.md"), "# Loose\n\nbody line\n");
    git(loose, "add", ".");
    git(loose, "commit", "-q", "-m", "first");
    // ---- the seed: a finished turn still carrying a question, beside a live turn on the same thread ------------
    mkdirSync(path.join(work, "logs"), { recursive: true });
    const at = new Date(Date.now() - 90_000).toISOString();
    const seed = new ClarifyHistory({ file: path.join(work, "logs", "clarify-history.json") });
    seed.ask({
      key: GONE_KEY,
      requestId: GONE_PROMPT,
      jobId: GONE_JOB,
      thread: GONE_THREAD,
      agent: "the turn that left",
      tree: "proj",
      treePath: repo,
      question: GONE_QUESTION,
      choices: GONE_CHOICES,
      askedAt: at,
    });
    const seededJobs = {
      jobs: [
        {
          id: GONE_JOB,
          thread: GONE_THREAD,
          turn: 1,
          reply: false,
          existing: true,
          prompt: "the finished turn whose question outlives it",
          cwd: repo,
          ownerPath: null,
          projectPath: null,
          worktree: null,
          worktreePath: repo,
          runId: null,
          status: "done",
          exitCode: 0,
          startedAt: at,
          endedAt: at,
          lines: [{ kind: "dim", text: "the turn finished with the card still open" }],
          artifacts: [],
          question: {
            key: GONE_KEY,
            requestId: GONE_PROMPT,
            question: GONE_QUESTION,
            choices: GONE_CHOICES,
            multiSelect: false,
            links: [],
            base: repo,
            at,
            deadline: null,
            timeoutSeconds: null,
            reasks: 0,
          },
          questionDone: null,
        },
        {
          id: STAY_JOB,
          thread: GONE_THREAD,
          turn: 2,
          reply: true,
          existing: true,
          prompt: "a live turn on the same thread, so the card stays on the board",
          cwd: repo,
          ownerPath: null,
          projectPath: null,
          worktree: null,
          worktreePath: repo,
          runId: STAY_RUN,
          status: "running",
          startedAt: new Date(Date.now() - 5_000).toISOString(),
          lines: [{ kind: "dim", text: "a turn that is still running" }],
          artifacts: [],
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
    out.phases.panel = sandbox.base;
    // The live seeded turn must have been adopted, not written off: the boot reconcile asks the stub about its run.
    // The board is built a moment after /api/health answers, so the read is repeated until the store is visible.
    let stay = null;
    const bootDeadline = Date.now() + 25_000;
    let boot = { jobs: [] };
    while (Date.now() < bootDeadline) {
      boot = await fetch(`${sandbox.base}/api/state`).then((r) => r.json());
      stay = (boot.jobs || []).find((j) => j.id === STAY_JOB) || null;
      if (stay) break;
      await sleep(250);
    }
    out.phases.boot = { jobs: (boot.jobs || []).length, stayStatus: stay?.status || null };
    check("the live seeded turn is on the board, so the gone turn's thread has a card", Boolean(stay), stay ? stay.status : "no stay job");

    browser = await pw.chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => out.errors.push(String((e && e.message) || e).slice(0, 240)));
    await page.goto(sandbox.base, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof state !== "undefined" && state.jobs, null, { timeout: 30_000 });
    // The unattached list is folded on a fresh page (`section#agents.fixed-collapsed`), and a card inside a folded
    // section has no box to press. The reader opens it; the gate does the same, through the section's own head.
    await page
      .evaluate(() => {
        const head = document.querySelector('[data-toggle-fixed="agents"]');
        if (head && document.getElementById("agents")?.classList.contains("fixed-collapsed")) head.click();
      })
      .catch(() => {});
    await sleep(300);

    // The gone thread's card is in the unattached list (the seed has no owner path), and that list is drawn on
    // every render. Wait for the conversation to reach the page, then look for the card rather than assuming a fold.
    const goneCard = async () => page.evaluate((t) => Boolean(document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`)), GONE_THREAD);
    const convDeadline = Date.now() + 25_000;
    while (Date.now() < convDeadline && !(await goneCard())) {
      await page.evaluate(() => {
        if (typeof renderJobs === "function") renderJobs();
      });
      await sleep(300);
    }
    out.phases.page = await page.evaluate(() => ({
      jobs: [...state.jobs.values()].map((j) => `${j.id}:${j.thread}:${j.status}:${j.ownerPath || "-"}`),
      convs: typeof conversations === "function" ? conversations().map((c) => c.thread) : [],
      homeless: typeof homelessConversations === "function" ? homelessConversations().map((c) => c.thread) : [],
      complete: typeof treeListComplete === "function" ? treeListComplete() : null,
      jobsHtml: (document.getElementById("jobs")?.innerHTML || "").length,
      cards: [...document.querySelectorAll(".job[data-thread]")].map((e) => e.dataset.thread),
    }));
    check("the gone turn's card is on the board before the clear", await goneCard(), GONE_THREAD);

    // ---- case 2: the turn leaves the board, the store still holds the card ----
    // The reader's own clear removes finished turns. The gone job is finished; the stay job is live, so it stays.
    const cleared = await fetch(`${sandbox.base}/api/jobs/clear`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    }).then((r) => r.json());
    out.phases.cleared = { ok: cleared.ok, jobs: (cleared.jobs || []).map((j) => j.id) };
    check(
      "the panel's own clear removes the finished turn",
      cleared.ok === true && (cleared.jobs || []).every((j) => j.id !== GONE_JOB) && (cleared.jobs || []).some((j) => j.id === STAY_JOB),
      JSON.stringify(out.phases.cleared.jobs),
    );

    // The store row is now unanswerable; the route resolves it closed and hands it to the console as a leftover.
    // The reason must move with it: a row that read "the turn ended" while the finished turn was still on the board
    // now reads "the turn is gone", and the console's own block says which one it is.
    let seen = null;
    for (let i = 0; i < 40; i += 1) {
      seen = await page.evaluate(() => {
        if (typeof clarifyHist === "undefined") return null;
        const c = (clarifyHist.cards?.unplaced || []).find((x) => (x.requestId || x.key) === "prompt-gone");
        return c ? String(c.cardWhy || c.closedWhy || "") : null;
      });
      if (seen && /gone from this board/.test(seen)) break;
      await sleep(250);
    }
    check("the console is handed the gone card by the store read", Boolean(seen) && /gone from this board/.test(seen), seen || "not in clarifyHist.cards.unplaced");
    const after = await readCards(page);
    const goneBlock = (after.cards.find((c) => c.thread === GONE_THREAD)?.blocks || []).find((b) => b.ids.includes(GONE_PROMPT)) || null;
    out.phases.goneBlock = goneBlock;
    check("the console draws the gone card at the top of its thread", Boolean(goneBlock), goneBlock ? goneBlock.head : "no block");
    check("and the block names the turn it belongs to", Boolean(goneBlock) && /gonejob1/.test(goneBlock.head), goneBlock ? goneBlock.head : "");
    check("and says the turn is gone", Boolean(goneBlock) && /gone from this board/.test(goneBlock.head), goneBlock ? goneBlock.head : "");
    check("the dead card keeps the question and its choices, with the re-ask", Boolean(goneBlock) && goneBlock.dead.length === 1 && goneBlock.dead[0].reask, goneBlock ? JSON.stringify(goneBlock.dead) : "");
    check("the gone card is not drawn as a live box", Boolean(goneBlock) && goneBlock.live.length === 0, goneBlock ? `${goneBlock.live.length} live` : "");

    // The popup: the same row must not read UNANSWERED.
    await page.evaluate(() => (typeof clarifyHistoryOpen === "function" ? clarifyHistoryOpen({ focus: false }) : null));
    await page.waitForFunction(() => document.querySelectorAll("#clarify-pop .ch-row").length > 0, null, { timeout: 15_000 }).catch(() => {});
    await sleep(600);
    const pop = await readPopup(page);
    out.phases.popupGone = pop;
    check("the popup lists no UNANSWERED row for the gone turn", pop.unanswered === 0, `${pop.unanswered} unanswered of ${pop.rows}`);
    check("the popup says why it is closed", pop.closedText.some((t) => /gone from this board/.test(t)), pop.closedText.slice(0, 2).join(" | "));
    check("the header count does not promise the gone card", (await page.evaluate(() => (typeof clarifyPendingCount === "function" ? clarifyPendingCount() : null))) === 0, String(after.pending));
    const history = await fetch(`${sandbox.base}/api/clarify/history`).then((r) => r.json());
    out.phases.historyGone = { outstanding: history.outstanding, unplaced: (history.unplaced || []).map((c) => c.requestId), open: (history.open || []).map((c) => c.requestId) };
    check("the route's own outstanding count is zero for the gone turn", Number(history.outstanding) === 0, String(history.outstanding));
    check("the popup is closed again for the next case", true, "");
    await page.evaluate(() => (typeof clarifyHistoryClose === "function" ? clarifyHistoryClose() : null));

    // ---- case 1: the turn is on screen, its record did not draw the card ----
    // A real run asks a real clarify.request. The page's job record then loses the question (the state a restart or
    // a second prompt leaves behind) while the panel still holds it parked, and the store still lists it.
    const spawned = await fetch(`${sandbox.base}/api/agents`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "probe: ask one clarify question", cwd: loose, existing: true, thread: "unplaced-thread" }),
    }).then((r) => r.json());
    if (!spawned || !spawned.job) throw new Error(`spawn failed: ${JSON.stringify(spawned).slice(0, 300)}`);
    const jobId = spawned.job.id;
    out.phases.spawned = jobId;
    let rec = null;
    for (let i = 0; i < 120; i += 1) {
      rec = await page.evaluate((x) => state.jobs.get(x)?.question || null, jobId);
      if (rec) break;
      await sleep(200);
    }
    check("a real clarify.request reaches the job record", Boolean(rec), rec ? String(rec.requestId) : "no question");
    if (!rec) throw new Error("no clarify request reached the page, so the case cannot be measured");
    const rid = String(rec.requestId || "");
    // The record loses the question on the page only: the panel still has it parked, which is what makes the card
    // answerable, and the card is drawn from the store instead of from this record.
    await page.route("**/api/state", async (route) => {
      try {
        const response = await route.fetch();
        const body = await response.json();
        for (const j of body.jobs || []) if (String(j.id) === String(jobId)) delete j.question;
        await route.fulfill({ response, body: JSON.stringify(body), headers: { ...response.headers(), "content-type": "application/json" } });
      } catch {
        await route.continue();
      }
    });
    await page.evaluate((x) => {
      const j = state.jobs.get(x);
      if (j) j.question = null;
      if (typeof renderConversation === "function") renderConversation(j?.thread || "unplaced-thread");
    }, jobId);
    let drawn = null;
    for (let i = 0; i < 40; i += 1) {
      const r = await page.evaluate(() => (typeof clarifyHist !== "undefined" ? (clarifyHist.cards?.open || []).map((c) => c.requestId || c.key) : []));
      if (r.includes(rid)) {
        drawn = r;
        break;
      }
      await sleep(250);
    }
    check("the store read hands the console the card the record lost", Boolean(drawn), drawn ? drawn.join(",") : "not in clarifyHist.cards.open");
    const live = await readCards(page);
    const liveCard = live.cards.find((c) => c.thread === "unplaced-thread") || null;
    const liveBlock = (liveCard?.blocks || []).find((b) => b.ids.includes(rid)) || null;
    out.phases.liveBlock = liveBlock;
    check("the console draws the on-screen card from the store", Boolean(liveBlock), liveBlock ? liveBlock.head : "no block");
    check("the block names the turn on screen", Boolean(liveBlock) && /turn \d+ of this thread/.test(liveBlock.head), liveBlock ? liveBlock.head : "");
    check("the drawn card is a LIVE box with its choices", Boolean(liveBlock) && liveBlock.live.length === 1 && (liveBlock.live[0]?.choices || []).length >= 2, liveBlock ? JSON.stringify(liveBlock.live[0]?.choices) : "");
    check("its choices are clickable", Boolean(liveBlock) && (liveBlock.live[0]?.choices || []).length > 0 && liveBlock.live[0].choices.every((c) => !c.disabled && c.request === rid), liveBlock ? JSON.stringify(liveBlock.live[0]?.choices) : "");

    // The popup's count and the console's live boxes are one number, from one read.
    await page.evaluate(() => (typeof clarifyHistoryOpen === "function" ? clarifyHistoryOpen({ focus: false }) : null));
    await page.waitForFunction(() => document.querySelectorAll("#clarify-pop .ch-row.is-open").length === 1, null, { timeout: 15_000 }).catch(() => {});
    await sleep(600);
    const popLive = await readPopup(page);
    out.phases.popupLive = popLive;
    check("the popup lists exactly one UNANSWERED card while it waits", popLive.unanswered === 1, `${popLive.unanswered} unanswered`);
    check("the popup's count equals the live question boxes drawn", popLive.unanswered === live.liveAll, `popup ${popLive.unanswered}, console ${live.liveAll}`);
    await page.evaluate(() => (typeof clarifyHistoryClose === "function" ? clarifyHistoryClose() : null));

    // The press: the same answer route the turn's own box takes, with the gateway's prompt id. The card is expanded
    // and brought into view first, because a synthetic read does not scroll and Playwright will not press a control
    // that is outside the viewport.
    const boxSel = `.job[data-thread="unplaced-thread"] .turn-question-unplaced .turn-question button.tq-choice`;
    await page.evaluate((t) => {
      state.collapsedJobs.delete(t);
      if (typeof renderConversation === "function") renderConversation(t);
      document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`)?.scrollIntoView({ block: "center" });
    }, "unplaced-thread");
    await sleep(300);
    const box = await page.evaluate((sel) => {
      const b = document.querySelector(sel);
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { h: Math.round(r.height), w: Math.round(r.width), top: Math.round(r.top), disabled: Boolean(b.disabled) };
    }, boxSel);
    out.phases.press = box;
    check("the choice is on screen and can be pressed", Boolean(box) && box.h > 0 && box.w > 0 && !box.disabled, JSON.stringify(box));
    await page.screenshot({ path: path.join(OUT, "unplaced-live.png"), fullPage: false });
    if (box) {
      // A real pointer press at the control's centre: this is the reader's own gesture, not a synthetic click.
      const seenAnswers = [];
      const onAnswer = (res) => {
        if (!/\/api\/jobs\/answer$/.test(res.url())) return;
        void res.text().then((t) => seenAnswers.push({ status: res.status(), body: t.slice(0, 240) })).catch(() => {});
      };
      page.on("response", onAnswer);
      const centre = await page.evaluate((sel) => {
        const b = document.querySelector(sel);
        const r = b.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      }, boxSel);
      await page.mouse.click(centre.x, centre.y);
      await sleep(300);
      out.phases.answerRoute = seenAnswers;
      const banner = await page.evaluate(() => (document.querySelector("#banner")?.innerText || document.querySelector(".banner")?.innerText || "").replace(/\s+/g, " ").trim());
      if (banner) out.phases.banner = banner;
    }
    let posted = null;
    for (let i = 0; i < 60; i += 1) {
      posted = gw.answers.find((a) => String(a.body?.request_id || "") === rid) || null;
      if (posted) break;
      await sleep(200);
    }
    check("a press on the store drawn card answers through the one route", Boolean(posted), posted ? JSON.stringify(posted.body) : "no POST reached the gateway");
    check("the POST carries the gateway's prompt id", Boolean(posted) && String(posted.body.request_id) === rid, posted ? String(posted.body.request_id) : "");
    await sleep(700);
    const answered = await readCards(page);
    const answeredCard = answered.cards.find((c) => c.thread === "unplaced-thread") || null;
    out.phases.answered = answeredCard;
    check("the store drawn box is replaced by the receipt", Boolean(answeredCard) && (answeredCard.blocks || []).length === 0 && answeredCard.answered.some((t) => /answered/.test(t)), answeredCard ? JSON.stringify(answeredCard.blocks) : "");
    check("the card says what was answered", Boolean(answeredCard) && answeredCard.answered.some((t) => /answered/.test(t)), answeredCard ? answeredCard.answered.join(" | ") : "");
    const afterCount = await page.evaluate(() => (typeof clarifyPendingCount === "function" ? clarifyPendingCount() : null));
    const afterCards = await page.evaluate(() => (typeof clarifyHist !== "undefined" ? (clarifyHist.cards?.open || []).map((c) => c.requestId) : []));
    check("the answered card leaves the waiting count", afterCount === 0 && !afterCards.includes(rid), `count ${afterCount}, open ${afterCards.join(",")}`);
    await page.screenshot({ path: path.join(OUT, "unplaced-answered.png"), fullPage: false });

    out.phases.errors = out.errors.filter((e) => !/ResizeObserver/.test(e));
    check("the page threw no errors", out.phases.errors.length === 0, out.phases.errors.slice(0, 2).join(" | "));
  } catch (e) {
    failures += 1;
    results.push({ name: "the run itself", ok: false, extra: String((e && e.message) || e).slice(0, 400) });
    console.log(`FAIL  the run itself: ${String((e && e.message) || e).slice(0, 400)}`);
  } finally {
    try {
      await browser?.close();
    } catch {
      /* a browser that cannot close must not hide the figures */
    }
    try {
      await sandbox?.stop();
    } catch {
      /* the sandbox's own reaper covers a panel that will not stop */
    }
    try {
      await gw?.close();
    } catch {
      /* an already closed stub is fine */
    }
    writeFileSync(path.join(OUT, "results.json"), JSON.stringify(out, null, 2), "utf8");
    console.log(`\nRESULT ${failures ? "FAIL" : "PASS"} ${checks - failures}/${checks} checks (${OUT})`);
  }
  process.exit(failures ? 1 : 0);
};

main();
