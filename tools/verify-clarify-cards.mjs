// THE CLARIFY CARD'S THREE SHAPES, proved on REAL CARDS in a real page: a live panel, a seeded store, and a stub
// gateway that answers the run read so the cards stay live.
// HARNESS: LIVE GATE - `npm run verify:clarify-cards`.
//
//   node tools/verify-clarify-cards.mjs            # this checkout, one browser launch
//   node tools/verify-clarify-cards.mjs --keep     # leave the sandbox on disk
//
// WHY SEEDED RECORDS. The three cases are the reader's own report (row 1078): a wall of one sentence repeated, a
// choice-less prompt that ends in a numbered list, and an ordinary short card with real choices. The first two are
// shapes the panel now BOUNCES when an agent raises them (lib/clarify-shape.js `checkAsk`), so a gate that started
// real runs would measure the gate instead of the card. The cards are seeded exactly as the seam would have stored
// them and the page is asked what it DREW and what is CLICKABLE.
//
// WHAT EACH CARD PROVES:
//   1. wall      one copy of the sentence plus an "x 30" count, the character count with the folded number, and the
//                expand control; opening it shows the stored text 30 times (the record is never altered).
//   2. numbered  three lettered buttons lifted from the list, the head as the question, no free-text label, and a
//                press sends that option's own words to the gateway.
//   3. choices   four real choices, no fold, no lift, no free-text label; a press sends the choice verbatim.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { captureDir } from "./capture-dir.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const TREE = path.resolve(HERE, "..");
const SHOT_DIR = captureDir("clarify-card-shape", "docs/reports/assets/clarify-card-shape");
const WALL_SHOT = path.join(SHOT_DIR, "card-wall.png");
const WALL_OPEN_SHOT = path.join(SHOT_DIR, "card-wall-open.png");
const LIFT_SHOT = path.join(SHOT_DIR, "card-lifted.png");
const CHOICE_SHOT = path.join(SHOT_DIR, "card-choices.png");

const { startPanel, waitFor } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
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
  return Boolean(cond);
};
const note = (text) => console.log(`      ${text}`);
const section = (name) => console.log(`\n-- ${name}`);

// ---- the three records ----------------------------------------------------------------------------------------------
// The wall is the gateway note's own shape with a plain hyphen where the shipped note carries a long dash: fixture
// text written here, never copied out of the instruction the asking agent receives.
const NOTE =
  "Note: this gateway build delivers a clarify question. If you need a decision from the reader, call the clarify tool with your question and the choices you would accept, and wait - the answer comes back into this same turn. Do not end your turn on the question in prose: that stops the run with the work unfinished. If the decision needs the reader to look at something, pass it as links ... a bare path or URL in the question text is linked too.";
const WALL = Array(30).fill(NOTE).join(" ");
const THREAD = "th-cards";
const CARDS = [
  {
    id: "card-wall",
    promptId: "req-wall",
    question: WALL,
    choices: [],
    lifted: null,
    shape: { ok: false, count: 0, kinds: [], missing: ["finish", "deeper", "route", "ask"], repeated: [], recommendedIndex: -1, ordered: true, why: "0 choices, not 4; missing Finish, Deeper, Route, Ask", line: "no choices offered · missing Finish, Deeper, Route, Ask", warning: "" },
  },
  {
    id: "card-lift",
    promptId: "req-lift",
    question: "Which next step do you want? 1. Land the fix 2. Add the ignore rule 3. Delete the branch",
    choices: [],
    lifted: {
      head: "Which next step do you want?",
      options: ["Land the fix", "Add the ignore rule", "Delete the branch"],
      letters: ["A", "B", "C"],
    },
    shape: { ok: false, count: 3, kinds: [], missing: ["finish", "deeper", "route", "ask"], repeated: [], recommendedIndex: -1, ordered: true, why: "3 choices, not 4; missing Finish, Deeper, Route, Ask", line: "short: none of the 4 directions in 3 choices · missing Finish, Deeper, Route, Ask", warning: "" },
  },
  {
    id: "card-choices",
    promptId: "req-choices",
    question: "The landing is done. Which direction next?",
    choices: [
      "Finish: land this and stop (Recommended)",
      "Deeper: build the seam check",
      "Route: build the answer-to-row bridge",
      "Ask: park the build",
    ],
    lifted: null,
    shape: { ok: true, count: 4, kinds: ["finish", "deeper", "route", "ask"], missing: [], repeated: [], recommendedIndex: 0, ordered: true, why: "four directions, in order", line: "four directions, in order: Finish, Deeper, Route, Ask", warning: "" },
  },
];

// ---- the stub gateway ----------------------------------------------------------------------------------------------
// A run read per card (so the panel keeps the seeded turn live and never sweeps it), and the clarify POST every press
// takes. The run's pending control names the same prompt the card carries, which is what `controlContext` reads.
function makeStub() {
  const seen = { answers: [], reads: 0 };
  const cardForRun = (runId) => CARDS.find((c) => runId === `run-${c.id}`) || null;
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
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      return json(res, 200, { version: "clarify-cards-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true, run_cwd: true } });
    }
    const m = /^\/v1\/runs\/([^/]+)(\/[a-z]+)?$/.exec(url.pathname);
    if (m) {
      const id = decodeURIComponent(m[1]);
      const card = cardForRun(id);
      const sub = m[2] || "";
      if (sub === "/clarify") {
        const body = await readBody(req);
        seen.answers.push({ id, ...body });
        return json(res, 200, { ok: true, run_id: id });
      }
      if (sub === "/stop") return json(res, 200, { ok: true });
      if (sub === "/steer") {
        await readBody(req);
        return json(res, 200, { accepted: true, run_id: id });
      }
      seen.reads += 1;
      return json(res, 200, {
        run_id: id,
        status: "running",
        execution_generation: 1,
        pending_controls: card ? [{ kind: "clarify", prompt_id: card.promptId, question: card.question, choices: card.choices }] : [],
      });
    }
    json(res, 404, { error: { message: "not found" } });
  });
  return {
    seen,
    server,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

async function main() {
  const playwright = loadPlaywright();
  if (!playwright) {
    console.log(notRun("the clarify card gate", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)"));
    process.exit(2);
  }
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-clarify-cards-"));
  const repo = path.join(dir, "repos", "demo");
  const empty = path.join(dir, "empty");
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  mkdirSync(empty, { recursive: true });
  mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "clarify cards gate");
  git("config", "user.email", ["cards", "gate.local"].join(String.fromCharCode(64)));
  writeFileSync(path.join(repo, "README.md"), "fixture\n");
  git("add", "-A");
  git("commit", "-qm", "fixture");
  const repoPath = repo.replace(/\\/g, "/");

  // THE THREE SEEDED TURNS, written the way the clarify seam writes them. `questionDone: null` and a status outside
  // the terminal set are what make each card live, so the page draws the answerable box rather than a trace.
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  const jobs = CARDS.map((card, i) => ({
    id: card.id,
    thread: THREAD,
    turn: i + 1,
    prompt: `GATE-CARDS turn ${i + 1}`,
    cwd: repoPath,
    ownerPath: repoPath,
    projectPath: repoPath,
    sessionId: THREAD,
    status: "running",
    exitCode: null,
    startedAt: iso(now - (CARDS.length - i) * 60_000),
    endedAt: null,
    runId: `run-${card.id}`,
    worktree: false,
    existing: false,
    title: card.id,
    lines: [{ kind: "out", lid: 1, at: now - (CARDS.length - i) * 60_000, text: `GATE-CARDS turn ${i + 1}` }],
    questionDone: null,
    question: {
      key: `clarify:${card.id}:${card.promptId}`,
      requestId: card.promptId,
      question: card.question,
      questionChars: card.question.length,
      questionCut: 0,
      choices: card.choices,
      lifted: card.lifted,
      shape: card.shape,
      links: [],
      multiSelect: false,
      base: repoPath,
      timeoutSeconds: 600,
      deadline: now + 600_000,
      windowFrom: "the gateway's own timeout_s for this prompt",
      at: iso(now - 30_000),
      reasks: 0,
      lastAskedAt: null,
      ownerAsk: null,
    },
  }));
  writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: iso(now), jobs }), "utf8");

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
      threads: 1,
      defaultCwd: repoPath,
      assistant: { enabled: false, seconds: 3600, maxWakesPerHour: 0 },
      apiServer: { url: stubUrl, key: "sandbox-key" },
    },
  });

  const JOBS = async () => (await (await fetch(`${panel.base}/api/jobs`)).json()).jobs || [];

  let verdict = 1;
  try {
    console.log(`sandbox: ${panel.base}`);
    console.log(`stub:    ${stubUrl}`);
    const seeded = await waitFor(async () => {
      const list = await JOBS();
      return CARDS.every((c) => list.some((j) => j.id === c.id && j.question)) ? list : false;
    }, { timeoutMs: 20_000, stepMs: 200, what: "the three seeded cards in the job store" });
    ok("the panel holds all three seeded cards", Boolean(seeded), seeded ? `${seeded.filter((j) => j.thread === THREAD).length} on ${THREAD}` : "missing");

    mkdirSync(SHOT_DIR, { recursive: true });
    await withBrowser(
      async ({ page, pageErrors }) => {
        await page.setViewportSize({ width: 1560, height: 1500 });
        await openPage(page, panel.base, { selector: "#health.ok" });
        await page.waitForSelector('section.project[data-project="demo"] .project-head', { timeout: 30_000 });
        await page.click('section.project[data-project="demo"] .project-head');
        const rowSel = `tr.row[data-key="demo::${repoPath}"]`;
        await page.waitForSelector(rowSel, { timeout: 30_000 });
        await page.click(rowSel);
        await page.waitForSelector(`.job[data-thread="${THREAD}"] .turn-question`, { state: "visible", timeout: 30_000 });

        const cardOf = (promptId) =>
          page.locator(`.job[data-thread="${THREAD}"] .turn-question:has([data-qrequest="${promptId}"])`).first();

        // A capture of one card, with every scroller put back to its left edge first: the wall's expanded body is
        // tall enough that a click can scroll the console sideways, and a card photographed mid-scroll reads as a
        // layout defect it does not have.
        const shot = async (locator, file) => {
          // Put the card in the MIDDLE of its scroller: at the top edge the sticky panel header is painted over it,
          // and a card photographed under the header reads as a clipped card.
          await locator.evaluate((el) => el.scrollIntoView({ block: "center", inline: "nearest" }));
          await page.evaluate(() => {
            for (const el of document.querySelectorAll("*")) if (el.scrollLeft) el.scrollLeft = 0;
          });
          await page.waitForTimeout(150);
          // The panel's fixed header is painted a second time in the middle of a capture-beyond-viewport image (the
          // tall expanded card). Hidden for the press of the shutter only: the subject is the card, not the chrome.
          await page.evaluate(() => {
            window.__hidden = [];
            for (const el of document.querySelectorAll("header, .topbar, #topbar, #float-head, .float-head")) {
              if (!el || el.dataset.qShotHidden) continue;
              el.dataset.qShotHidden = "1";
              window.__hidden.push([el, el.style.visibility]);
              el.style.visibility = "hidden";
            }
          });
          await locator.screenshot({ path: file });
          await page.evaluate(() => {
            for (const [el, prev] of window.__hidden || []) {
              el.style.visibility = prev || "";
              delete el.dataset.qShotHidden;
            }
            window.__hidden = [];
          });
          note(`capture: ${file}`);
        };

        // ---- card 1: the wall --------------------------------------------------------------------------------
        section("the wall: one copy, the count, and the stored text behind the control");
        const wall = cardOf("req-wall");
        await wall.waitFor({ state: "visible", timeout: 20_000 });
        const wallRead = () =>
          page.evaluate((pid) => {
            const q = document.querySelector(`.job[data-thread="th-cards"] .turn-question [data-qrequest="${pid}"]`)?.closest(".turn-question");
            if (!q) return null;
            const collapsed = q.querySelector("[data-qcollapsed]");
            const full = q.querySelector("[data-qfull]");
            const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
            return {
              visible: q.getBoundingClientRect().height > 0,
              collapsedCopies: (text(collapsed).match(/Note: this gateway build delivers/g) || []).length,
              fullCopies: (text(full).match(/Note: this gateway build delivers/g) || []).length,
              collapsedHidden: Boolean(collapsed?.hidden),
              fullHidden: Boolean(full?.hidden),
              dup: q.querySelector(".tq-dup")?.textContent.replace(/\s+/g, " ").trim() || "",
              count: q.querySelector("[data-qcount]")?.textContent.replace(/\s+/g, " ").trim() || "",
              more: q.querySelector("[data-qmore]")?.textContent.trim() || "",
              bounded: q.querySelector(".tq-question")?.classList.contains("is-bounded") || false,
              choices: q.querySelectorAll("button.tq-choice").length,
              free: Boolean(q.querySelector("[data-qfree]")),
            };
          }, "req-wall");
        let seen = await wallRead();
        const fit = await page.evaluate(() => {
          const q = document.querySelector('.job[data-thread="th-cards"] .turn-question');
          const body = q?.querySelector(".tq-question");
          const blk = q?.querySelector(".tq-block");
          const box = (el) => (el ? { w: Math.round(el.getBoundingClientRect().width), scroll: el.scrollWidth } : null);
          return {
            card: box(q),
            body: box(body),
            block: box(blk),
            wrap: body ? getComputedStyle(body).whiteSpace : "",
            font: body ? getComputedStyle(body).font : "",
            page: { scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth },
          };
        });
        note(`fit: ${JSON.stringify(fit)}`);
        ok("the card fits its pane: the page has no horizontal overflow", fit.page.scroll <= fit.page.client + 1, `page ${fit.page.scroll} vs ${fit.page.client}`);
        ok("the wall card is painted", Boolean(seen) && seen.visible === true);
        ok("the sentence is drawn ONCE in the folded half", seen.collapsedCopies === 1, `${seen.collapsedCopies} copies`);
        ok("the stored text is in the DOM whole, hidden", seen.fullCopies === 30 && seen.fullHidden === true, `${seen.fullCopies} copies, hidden=${seen.fullHidden}`);
        ok("the count is on the block", /^x 30$/.test(seen.dup), seen.dup || "(no badge)");
        ok("the bar names the length and what was folded", seen.count === "13,379 characters · 29 repeats collapsed", seen.count || "(no count)");
        ok("the expand control is drawn", seen.more === "Show the rest", seen.more || "(no control)");
        ok("a folded body is not also a scroll box", seen.bounded === false);
        await shot(wall, WALL_SHOT);

        await wall.locator("[data-qmore]").click();
        const opened = await waitFor(async () => {
          const now = await wallRead();
          return now.fullHidden === false && now.collapsedHidden === true ? now : false;
        }, { timeoutMs: 10_000, stepMs: 100, what: "the expand control to show the stored half" });
        ok("expanding shows the stored text whole", Boolean(opened) && opened.fullCopies === 30 && opened.more === "Show less", opened ? `${opened.fullCopies} copies` : "never opened");
        await shot(wall, WALL_OPEN_SHOT);
        await wall.locator("[data-qmore]").click();
        const folded = await waitFor(async () => ((await wallRead()).fullHidden === true ? true : false), { timeoutMs: 10_000, stepMs: 100, what: "the control to fold again" });
        ok("and folds back to the count", folded === true);

        // ---- card 2: the lift --------------------------------------------------------------------------------
        section("the numbered list: three lettered buttons, the head as the question, nothing to type");
        const lift = cardOf("req-lift");
        await lift.waitFor({ state: "visible", timeout: 20_000 });
        const liftRead = () =>
          page.evaluate(() => {
            const q = document.querySelector('.job[data-thread="th-cards"] .turn-question [data-qrequest="req-lift"]')?.closest(".turn-question");
            if (!q) return null;
            const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
            return {
              body: text(q.querySelector(".tq-question")),
              free: Boolean(q.querySelector("[data-qfree]")),
              lifted: [...q.querySelectorAll("button.tq-choice.is-lifted")].map((b) => ({
                value: b.dataset.qvalue,
                letter: b.dataset.qletter,
                drawn: text(b.querySelector(".tq-letter")),
                disabled: b.disabled,
              })),
              allChoices: q.querySelectorAll("button.tq-choice").length,
            };
          });
        seen = await liftRead();
        ok("the head is the question", seen.body === "Which next step do you want?", seen.body || "(no body)");
        ok("the numbered steps are not ALSO a paragraph", !/1\. Land the fix/.test(seen.body));
        ok("three options were lifted", seen.lifted.length === 3, JSON.stringify(seen.lifted.map((o) => o.value)));
        ok("each carries the room's letter", seen.lifted.map((o) => o.letter).join("") === "ABC" && seen.lifted.map((o) => o.drawn).join("") === "ABC", JSON.stringify(seen.lifted.map((o) => o.drawn)));
        ok("every lifted option is enabled", seen.lifted.every((o) => !o.disabled));
        ok("the no-preference answer is offered last", seen.allChoices === 4, `${seen.allChoices} buttons`);
        ok("a lifted card is not a free-text card", seen.free === false);
        await shot(lift, LIFT_SHOT);

        section("pressing B sends that option's own words");
        await lift.locator('button.tq-choice[data-qletter="B"]').click();
        const sentB = await waitFor(() => stub.seen.answers.find((a) => String(a.answer || "") === "Add the ignore rule"), { timeoutMs: 15_000, stepMs: 100, what: "the lifted option's answer" });
        ok("the answer is the option, verbatim", Boolean(sentB), sentB ? JSON.stringify(sentB.answer) : JSON.stringify(stub.seen.answers.at(-1) || null));

        // ---- card 3: real choices ----------------------------------------------------------------------------
        section("a short card with real choices: four buttons, no fold, no lift, no free-text label");
        const choicesCard = cardOf("req-choices");
        await choicesCard.waitFor({ state: "visible", timeout: 20_000 });
        const choiceRead = () =>
          page.evaluate(() => {
            const q = document.querySelector('.job[data-thread="th-cards"] .turn-question [data-qrequest="req-choices"]')?.closest(".turn-question");
            if (!q) return null;
            const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
            return {
              body: text(q.querySelector(".tq-question")),
              free: Boolean(q.querySelector("[data-qfree]")),
              more: Boolean(q.querySelector("[data-qmore]")),
              lifted: q.querySelectorAll(".tq-choice.is-lifted").length,
              choices: [...q.querySelectorAll("button.tq-choice:not(.is-any)")].map((b) => ({ value: b.dataset.qvalue, letter: b.dataset.qletter || "", disabled: b.disabled })),
            };
          });
        seen = await choiceRead();
        ok("the question is drawn as it arrived", seen.body === "The landing is done. Which direction next?", seen.body || "(no body)");
        ok("four real choices are offered, enabled", seen.choices.length === 4 && seen.choices.every((c) => !c.disabled), JSON.stringify(seen.choices.map((c) => c.disabled)));
        ok("none is marked as a lift", seen.lifted === 0);
        ok("no free-text label on a card that has buttons", seen.free === false);
        ok("no fold control on a short body", seen.more === false);
        await shot(choicesCard, CHOICE_SHOT);

        section("a press on a real choice sends it verbatim");
        await choicesCard.locator('button.tq-choice[data-qvalue="Deeper: build the seam check"]').click();
        const sentChoice = await waitFor(() => stub.seen.answers.find((a) => String(a.answer || "") === "Deeper: build the seam check"), { timeoutMs: 15_000, stepMs: 100, what: "the chosen answer" });
        ok("the chosen label reached the gateway", Boolean(sentChoice), sentChoice ? JSON.stringify(sentChoice.answer) : JSON.stringify(stub.seen.answers.at(-1) || null));

        ok("the page threw nothing while drawing or answering the cards", pageErrors.length === 0, pageErrors.slice(0, 2).join(" | "));
      },
      { timeoutMs: 180_000 },
    );

    verdict = failures === 0 ? 0 : 1;
  } catch (e) {
    console.log(`FAIL  the gate threw: ${String((e && e.stack) || e)}`);
    failures += 1;
    verdict = 1;
  } finally {
    console.log(`\n${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ""}`);
    await panel.stop().catch(() => {});
    await stub.close().catch(() => {});
    if (!argv.includes("--keep")) rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    else console.log(`kept: ${dir}`);
  }
  process.exit(verdict);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
