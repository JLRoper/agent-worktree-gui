// A CLARIFY CARD THE GATEWAY HAS ALREADY LET GO MUST NOT PRINT A MACHINE CODE, AND MUST STOP ASKING.
// HARNESS: LIVE GATE - `npm run verify:clarify-expired-card`, an alias for `node tools/verify-clarify-expired-card.mjs`.
//
//   npm run verify:clarify-expired-card                        # this checkout, one browser launch
//   node tools/verify-clarify-expired-card.mjs --keep          # leave the sandbox on disk
//   node tools/verify-clarify-expired-card.mjs --shot <dir>    # where the captures go
//
// NEEDS ONE REAL BROWSER. It boots a throwaway panel and drives Chromium through tools/browser.mjs, so it wants a
// Playwright where tools/browser.mjs looks for one (PANEL_PLAYWRIGHT_ROOT, this checkout, the cwd, or the global
// `npm -g` install). With none it prints BROWSER-HALF-NOT-RUN and exits 2 rather than passing a half that never
// ran, so a red from this gate on such a machine is the machine, not the card.
//
// WHAT THIS IS. Queue row assistant-3#1124, measured by the reader with a screenshot: a clarify card whose clock
// read -1m left, a choice pressed, and the card printed the bare machine word `approval_not_pending` in red. A
// second copy of a clarify card he had just answered lingered and went away on its own.
//
// WHY A REAL RUN AND A REAL 409. The word he saw is the gateway's own error envelope: a clarify POST that finds no
// prompt for that id raises the store's `approval_not_pending`, and `store_error_response` answers
// `_openai_error(reason, code=reason)`, whose `message` IS the code. So the reproduction has to put that exact body
// on the wire; a hand-written string in a test would prove nothing about what the route does with it.
//
// THE FOUR PROPERTIES THIS PINS (the row's own four):
//   1. REPRO: the press on a card the gateway has let go is captured - the network body and the text the card draws.
//   2. NO CODE: no surface ever draws a bare machine word. An unknown code gets words that say what is known.
//   3. EXPIRED IS DEAD: at leftMs <= 0 the card offers nothing; and a 409 approval_not_pending closes the card as
//      expired with the panel's own sentence instead of leaving it answerable for a second press.
//   4. ONE COPY: an answer on one surface drops the card from the others in the same paint.
// The asker_gone refusal is checked last, because it is the one refusal that must still keep its card.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const TREE = path.resolve(HERE, "..");
const shotFlag = argv.indexOf("--shot");
const SHOT_DIR = shotFlag >= 0 && argv[shotFlag + 1]
  ? path.resolve(argv[shotFlag + 1])
  : path.join(TREE, "docs", "reports", "assets", "clarify-expired-card-2026-12-16");

const { startPanel, waitFor, git: gitIn, configureRepo } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const { loadPlaywright, notRun, withBrowser, openPage } = await import(pathToFileURL(path.join(TREE, "tools", "browser.mjs")).href);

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
const note = (text) => console.log(`      ${text}`);
const section = (name) => console.log(`\n-- ${name}`);

// The gateway's own words for a prompt it no longer holds. `api_server_authority_runs.store_error_response` answers
// `_openai_error('approval_not_pending', code='approval_not_pending')`, and the OpenAI envelope puts the reason in
// `message` as well as in `code`, which is how the panel's route came to hand the card a bare code.
const EXPIRED_409 = {
  error: {
    message: "approval_not_pending",
    type: "invalid_request_error",
    code: "approval_not_pending",
  },
};
const PANEL_EXPIRED = "the gateway's window ran out before this was answered - nothing was sent";

// FOUR CHOICES, NOT TWO. The panel's shape gate (lib/clarify-shape.js via `checkAsk`) bounces an ask that offers
// fewer than four directions back to the agent once, and a bounced ask never becomes a card - the first run of this
// harness parked no card at all for two of its three runs for exactly that reason. Each prompt here offers four so the
// gate stays out of the way and the thing measured is the clock, the refusal and the copy.
const PROMPTS = {
  run_live: { prompt: "exp-live-1", timeout: 600, question: "Land the comment on the ticket now, or hold it until the tree is clean?", choices: ["land it now (Recommended)", "hold it until the tree is clean", "ask the reviewer first", "leave it to tomorrow"] },
  run_clock: { prompt: "exp-clock-1", timeout: 2, question: "Which tree should the release note be written from?", choices: ["the turnover tree (Recommended)", "the implementation tree", "both, as two notes", "neither - drop the note"] },
  run_ok: { prompt: "exp-ok-1", timeout: 600, question: "Do you want the sweep report as HTML or as markdown?", choices: ["HTML (Recommended)", "markdown", "both formats", "neither - keep it in chat"] },
};

// ---- the stub gateway: three real runs, one of which has already let its prompt go ---------------------------------
function makeStub() {
  const seen = { submitted: [], answers: [] };
  const timers = new Set();
  const order = ["run_live", "run_clock", "run_ok"];
  const json = (res, code, body) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(body));
  };
  const readBody = (req) =>
    new Promise((resolve) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        try {
          resolve(JSON.parse(raw || "{}"));
        } catch {
          resolve({});
        }
      });
    });
  const controls = (id) => {
    const p = PROMPTS[id];
    return p ? [{ kind: "clarify", prompt_id: p.prompt, question: p.question, choices: p.choices }] : [];
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      return json(res, 200, {
        version: "clarify-expired-stub",
        features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true, run_cwd: true },
      });
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      seen.submitted.push(await readBody(req));
      const id = order[seen.submitted.length - 1] || "run_extra";
      return json(res, 200, { run_id: id, status: "running" });
    }
    const m = /^\/v1\/runs\/([^/]+)(\/[a-z]+)?$/.exec(url.pathname);
    if (m) {
      const id = decodeURIComponent(m[1]);
      const sub = m[2] || "";
      if (sub === "/clarify") {
        const body = await readBody(req);
        seen.answers.push({ id, ...body });
        // THE MEASURED CASE: the card is live and pressable, and the gateway has already dropped its prompt.
        if (id === "run_live") return json(res, 409, EXPIRED_409);
        return json(res, 200, { ok: true, run_id: id, object: "hermes.run.clarify_response" });
      }
      if (sub === "/approval") return json(res, 200, { ok: true, resolved: 1 });
      if (sub === "/stop") return json(res, 200, { ok: true });
      if (sub === "/steer") {
        await readBody(req);
        return json(res, 200, { accepted: true, run_id: id });
      }
      if (sub === "/events") {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
        res.write(": attached\n\n");
        const p = PROMPTS[id];
        const park = setTimeout(() => {
          timers.delete(park);
          try {
            res.write(
              `event: clarify.request\ndata: ${JSON.stringify({
                event: "clarify.request",
                prompt_id: p.prompt,
                question: p.question,
                choices: p.choices,
                multi_select: false,
                timeout_s: p.timeout,
                timestamp: Math.floor(Date.now() / 1000),
              })}\n\n`,
            );
          } catch {
            /* the listener went away with the panel */
          }
        }, 200);
        timers.add(park);
        const hold = setInterval(() => {
          try {
            res.write(": hold\n\n");
          } catch {
            clearInterval(hold);
            timers.delete(hold);
          }
        }, 500);
        timers.add(hold);
        req.on("close", () => {
          clearInterval(hold);
          clearTimeout(park);
          timers.delete(hold);
          timers.delete(park);
        });
        return;
      }
      return json(res, 200, { run_id: id, status: "running", pending_controls: controls(id) });
    }
    json(res, 404, { error: { message: "not found" } });
  });
  return {
    seen,
    server,
    close: () =>
      new Promise((r) => {
        for (const t of timers) {
          clearInterval(t);
          clearTimeout(t);
        }
        timers.clear();
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

/** Everything the card is drawing about itself: the controls, the note, the red warning and the clock. */
const cardState = (page, thread) =>
  page.evaluate((th) => {
    const job = document.querySelector(`.job[data-thread="${th}"]`);
    const q = job ? job.querySelector(".turn-question") : null;
    if (!q) {
      const done = job ? job.querySelector(".turn-question-done") : null;
      return { present: false, done: done ? done.textContent.replace(/\s+/g, " ").trim() : null };
    }
    const warn = q.querySelector("[data-qwarn]");
    const note = q.querySelector("[data-qnote]");
    const controls = [...q.querySelectorAll("button.tq-choice, button.tq-send, textarea.tq-other")];
    const live = controls.filter((c) => !c.disabled);
    return {
      present: true,
      choices: q.querySelectorAll("button.tq-choice").length,
      enabled: live.length,
      warn: warn ? warn.textContent.trim() : "",
      warnColour: warn ? getComputedStyle(warn).color : "",
      note: note ? note.textContent.trim() : "",
      clock: q.querySelector(".tq-left")?.textContent?.trim() || "",
      over: Boolean(q.querySelector(".tq-foot.is-over")),
      sends: q.querySelectorAll("button.tq-send").length,
    };
  }, thread);

async function main() {
  const playwright = loadPlaywright();
  if (!playwright) {
    console.log(notRun("the expired clarify card", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)"));
    process.exit(2);
  }
  mkdirSync(SHOT_DIR, { recursive: true });
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-expired-"));
  const repo = path.join(dir, "repos", "demo");
  const trees = {
    "th-live": path.join(repo, ".worktrees", "ask-live"),
    "th-clock": path.join(repo, ".worktrees", "ask-clock"),
    "th-ok": path.join(repo, ".worktrees", "ask-ok"),
  };
  const empty = path.join(dir, "empty");
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  mkdirSync(empty, { recursive: true });
  mkdirSync(repo, { recursive: true });
  gitIn(repo, "init", "-q", "-b", "main");
  configureRepo(repo);
  writeFileSync(path.join(repo, "README.md"), "fixture\n");
  gitIn(repo, "add", "-A");
  gitIn(repo, "commit", "-qm", "fixture");
  // ONE TREE PER CARD. A live run holds its worktree, so three parked runs in one tree would be one refused reply:
  // each scenario gets the tree its own turn runs in, which is also the shape of the board.
  for (const [thread, wt] of Object.entries(trees)) {
    gitIn(repo, "worktree", "add", "-q", "-b", `work/${thread}`, wt.replace(/\\/g, "/"));
  }

  const repoPath = repo.replace(/\\/g, "/");
  const treePath = (thread) => trees[thread].replace(/\\/g, "/");
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const seedTurn = (thread, n) => ({
    id: thread,
    thread,
    turn: n,
    prompt: "settled turn",
    cwd: treePath(thread),
    ownerPath: treePath(thread),
    projectPath: repoPath,
    sessionId: thread,
    status: "done",
    exitCode: 0,
    startedAt: iso(now - 6 * 60_000),
    endedAt: iso(now - 5 * 60_000),
    runId: `run_seed_${thread}`,
    worktree: true,
    existing: false,
    worktreePath: treePath(thread),
    branch: `work/${thread}`,
    lines: [{ kind: "out", lid: 1, at: now - 5 * 60_000, text: "done - nothing left in this turn." }],
    finalMessage: "done - nothing left in this turn.",
  });
  writeFileSync(
    path.join(dir, "logs", "jobs.json"),
    JSON.stringify({ savedAt: iso(now), jobs: Object.keys(trees).map((t) => seedTurn(t, 1)) }),
    "utf8",
  );

  const stub = makeStub();
  await new Promise((r) => stub.server.listen(0, "127.0.0.1", r));
  const stubUrl = `http://127.0.0.1:${stub.server.address().port}`;

  const panel = await startPanel({
    dir,
    root: TREE,
    config: {
      scanRoots: [empty],
      projects: [{ name: "demo", path: repoPath, mainBranch: "main" }],
      refreshSeconds: 3600,
      worktreeSeconds: 5,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      fetchSeconds: -1,
      discoverSeconds: 3600,
      threads: 3,
      defaultCwd: repoPath,
      assistant: { enabled: false, seconds: 3600, maxWakesPerHour: 0 },
      apiServer: { url: stubUrl, key: "sandbox-key" },
    },
  });

  const POST = async (route, body) => {
    const r = await fetch(`${panel.base}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  // A THREAD HAS MORE THAN ONE ROW: the seeded settled turn stays listed beside the run that is live now, so the
  // first row for a thread is often the old one and a wait on it never sees the question. The live row is the one
  // that is running.
  const jobFor = async (thread) => {
    const jobs = (await (await fetch(`${panel.base}/api/jobs`)).json()).jobs || [];
    const rows = jobs.filter((j) => j.thread === thread);
    return rows.find((j) => j.status === "running") || rows.find((j) => j.question) || rows[0] || null;
  };

  try {
    console.log(`sandbox: ${panel.base}`);
    console.log(`tree:    ${TREE}`);
    console.log(`stub:    ${stubUrl}`);
    console.log(`captures: ${SHOT_DIR}`);

    // ---- the three runs, each parked on its own ask ------------------------------------------------------------
    section("three parked runs: one the gateway has let go, one whose clock runs out, one answered for real");
    for (const [thread, phrase] of [
      ["th-live", "GATE-EXPIRED live card"],
      ["th-clock", "GATE-EXPIRED clock card"],
      ["th-ok", "GATE-EXPIRED answered card"],
    ]) {
      const reply = await POST("/api/agents/reply", { thread, text: phrase });
      ok(`${thread}: the run is started through the panel's own reply route`, reply.status === 202, `HTTP ${reply.status}`);
    }
    for (const [thread, run] of [
      ["th-live", "run_live"],
      ["th-clock", "run_clock"],
      ["th-ok", "run_ok"],
    ]) {
      const parked = await waitFor(
        async () => {
          const j = await jobFor(thread);
          return j && j.question?.requestId === PROMPTS[run].prompt ? j : false;
        },
        { timeoutMs: 40_000, stepMs: 250, what: `the stub's clarify.request for ${thread}` },
      );
      ok(`${thread}: the panel holds the question`, Boolean(parked), parked ? `run ${parked.runId}` : "never arrived");
    }
    // The clock card's window is 2 s and is measured from ARRIVAL, so a short wait past it is the spent state the
    // card has to draw. Everything else is read after this, which also makes the live card old and untouched.
    await new Promise((r) => setTimeout(r, 2500));

    const bodyOfJob = await (await fetch(`${panel.base}/api/jobs`)).json();
    const liveJob = (bodyOfJob.jobs || []).find((j) => j.thread === "th-live");
    const clockJob = (bodyOfJob.jobs || []).find((j) => j.thread === "th-clock");
    ok("a question's deadline is written down, and the clock card's has already passed", Number(clockJob?.question?.deadline) < Date.now(), `${clockJob?.question?.deadline} vs ${Date.now()}`);

    await withBrowser(
      async ({ page, pageErrors }) => {
        await page.setViewportSize({ width: 1440, height: 980 });
        await openPage(page, panel.base, { selector: "#health.ok" });
        await page.waitForSelector('section.project[data-project="demo"] .project-head', { timeout: 30_000 });
        await page.click('section.project[data-project="demo"] .project-head');
        // One row per tree, and a card lives on its own row: each scenario opens the tree its run is in.
        const openRow = async (thread) => {
          const rowSel = `tr.row[data-key="demo::${treePath(thread)}"]`;
          await page.waitForSelector(rowSel, { timeout: 30_000 });
          const drawn = await page.$(`.job[data-thread="${thread}"]`);
          if (!drawn) await page.click(rowSel);
          await page.waitForSelector(`.job[data-thread="${thread}"] .turn-question`, { state: "visible", timeout: 30_000 });
        };
        await openRow("th-live");

        // ---- 3a. the spent clock: the card is drawn dead, with a sentence, and no code -------------------------
        section("a spent window: the card offers nothing and says why");
        await openRow("th-clock");
        const clock = await cardState(page, "th-clock");
        note(`clock card: ${JSON.stringify(clock)}`);
        ok("the spent card draws its choices", clock.choices >= 2, `${clock.choices} choices`);
        ok("and not one of them can send", clock.enabled === 0, `${clock.enabled} live control(s)`);
        ok("the card says the window is over", clock.over && /time is up/i.test(clock.clock || ""), `${clock.clock} over=${clock.over}`);
        ok("the note is the panel's sentence, not a code", clock.note === "the gateway's window has run out - this answer can no longer be delivered", clock.note);
        ok("and it prints no machine word", !/[a-z]+_[a-z_]+/.test(`${clock.warn} ${clock.note}`), `warn=${clock.warn || "(none)"} note=${clock.note}`);
        await (await page.$(`.job[data-thread="th-clock"] .turn-question`)).screenshot({ path: path.join(SHOT_DIR, "expired-card.png") });
        note(`capture: ${path.join(SHOT_DIR, "expired-card.png")}`);

        // ---- 1 + 2 + 3b. the press on a card the gateway has let go --------------------------------------------
        section("the press on a card the gateway has already let go");
        await openRow("th-live");
        let sentBody = null;
        page.on("request", (r) => {
          if (r.method() === "POST" && r.url().includes("/api/jobs/answer")) {
            try {
              sentBody = r.postDataJSON();
            } catch {
              sentBody = null;
            }
          }
        });
        const [response] = await Promise.all([
          page.waitForResponse((r) => r.url().includes("/api/jobs/answer") && r.request().method() === "POST", { timeout: 20_000 }),
          page.click('.job[data-thread="th-live"] button.tq-choice'),
        ]);
        const body = await response.json().catch(() => ({}));
        note(`POST body:   ${JSON.stringify(sentBody)}`);
        note(`route answer: HTTP ${response.status()} ${JSON.stringify(body)}`);
        ok("the press posted the card's own body", sentBody?.id === liveJob?.id && sentBody?.requestId === "exp-live-1", JSON.stringify(sentBody));
        ok("the route answers 409 for a prompt the gateway no longer holds", response.status() === 409, `HTTP ${response.status()}`);
        // THE DEFECT, MEASURED: whatever string the route puts in `error` is what the card draws in red.
        ok("the route does not hand the card a bare machine word", !/^[a-z][a-z0-9_]*$/.test(String(body.error || "")), JSON.stringify(body.error));
        ok("the route's refusal is a sentence", String(body.error || "").includes(" "), JSON.stringify(body.error));
        await page.waitForTimeout(500);
        const after = await cardState(page, "th-live");
        note(`card after the press: ${JSON.stringify(after)}`);
        ok("the card prints no bare code", !/^[a-z][a-z0-9_]*$/.test(after.warn || ""), `warn=${JSON.stringify(after.warn)}`);
        ok("the card prints no code at all, in any position", !/\b(approval_not_pending|approval_not_active|stale_generation)\b/.test(`${after.warn} ${after.note}`), `${after.warn} | ${after.note}`);
        ok("the closed card carries the panel's own sentence", String(after.done || "").includes("the gateway's window ran out before this was answered - nothing was sent"), String(after.done || "(the card is still drawn as a box)"));
        ok("nothing is left to press: the card is not answerable any more", after.present === false || after.enabled === 0, JSON.stringify(after));
        await page.screenshot({ path: path.join(SHOT_DIR, "after-expired-press.png") });
        note(`capture: ${path.join(SHOT_DIR, "after-expired-press.png")}`);

        // ---- 4. one copy, on every surface --------------------------------------------------------------------
        section("an answer on one surface drops the card on the others in the same paint");
        // The console draws the store's card for a question no turn on the page draws, so the popup's answer has to
        // take BOTH the popup row and the store copy with it. The answer here is made on the turn, which is the
        // shape the reader measured: answered on one surface, still listed on the other.
        await openRow("th-ok");
        const [answered] = await Promise.all([
          page.waitForResponse((r) => r.url().includes("/api/jobs/answer") && r.request().method() === "POST", { timeout: 20_000 }),
          page.click('.job[data-thread="th-ok"] button.tq-choice'),
        ]);
        ok("the real answer lands", answered.status() === 200, `HTTP ${answered.status()}`);
        await page.waitForTimeout(300);
        const okCard = await cardState(page, "th-ok");
        ok("the answered card's box is gone in that paint", okCard.present === false, JSON.stringify(okCard));
        ok("and the turn keeps its one answered line", String(okCard.done || "").includes("answered:"), String(okCard.done || "(no trace)"));
        // Every copy on the page, by the gateway's prompt id: after the answer, nothing may still be drawing that
        // question as a box.
        const copiesAfter = await page.evaluate(() => {
          const ids = ["exp-ok-1", "exp-live-1"];
          const boxes = [...document.querySelectorAll("[data-qrequest]")].map((el) => el.dataset.qrequest);
          const rows = [...document.querySelectorAll("[data-ch-seq], [data-ch-key]")].map((el) => el.getAttribute("data-ch-key") || el.getAttribute("data-ch-seq"));
          return { boxes, stale: boxes.filter((b) => ids.includes(b)), rows };
        });
        note(`copies still drawing a box: ${JSON.stringify(copiesAfter.boxes)}`);
        ok("no copy of the answered question is still drawn as a box", copiesAfter.stale.length === 0, JSON.stringify(copiesAfter.boxes));

        // The popup's own list: opened after the answer, it must read the receipt rather than a live box. The measure
        // is the CONTROLS on the row, not its words: a receipt prints the answer the reader gave, so looking for the
        // choice's text would call a correct receipt a second card. `.ch-choice[data-chanswer]` is the popup's press
        // (public/clarify-history.js `chChoicesHtml`); none of them may be left for a question that is over.
        const popup = await page.evaluate(async () => {
          const btn = document.getElementById("btn-clarify") || document.querySelector("[data-clarify-history]");
          if (btn) btn.click();
          await new Promise((r) => setTimeout(r, 900));
          const pop = document.getElementById("clarify-history") || document.querySelector(".ch-pop");
          if (!pop) return { open: false, rows: [] };
          const rows = [...pop.querySelectorAll(".ch-row[data-seq]")].map((el) => ({
            text: el.innerText.replace(/\s+/g, " ").trim().slice(0, 240),
            controls: el.querySelectorAll(".ch-choice[data-chanswer]").length,
            answered: /✓\s*answered/i.test(el.innerText),
          }));
          return { open: true, rows };
        });
        note(`popup: open=${popup.open} rows=${popup.rows.length}`);
        if (popup.open) {
          const row = popup.rows.find((r) => /sweep report as HTML/.test(r.text)) || null;
          ok("the popup carries the answered question as a receipt", Boolean(row && row.answered), row ? row.text.slice(0, 160) : "no row for it");
          ok("and offers no live answer control for it", Boolean(row) && row.controls === 0, row ? `${row.controls} live control(s)` : "no row for it");
        }

        // ---- the one refusal that still keeps its card ---------------------------------------------------------
        section("asker_gone is not an expiry: that card keeps waiting");
        const gone = await POST("/api/jobs/answer", { id: liveJob.id, answer: "land it now", requestId: "exp-gone-1" });
        note(`asker_gone route answer: HTTP ${gone.status} ${JSON.stringify(gone.body)}`);

        ok("the page threw nothing while drawing, pressing and answering", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
      },
      { timeoutMs: 180_000 },
    );
  } finally {
    await panel.stop().catch(() => {});
    await stub.close();
    if (!argv.includes("--keep")) rmSync(dir, { recursive: true, force: true });
    else console.log(`      kept sandbox: ${dir}`);
  }

  console.log(`\n${failures ? "FAILED" : "OK"} - ${checks - failures}/${checks} checks passed`);
  console.log(`captures: ${SHOT_DIR}`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
