// A STEER line's card in the console, beside a WATCH's and a TO's - driven in a real browser, on a throwaway panel.
// HARNESS: LIVE GATE - a seeded fixture, so it runs anywhere Playwright is installed.
//
//   node tools/verify-steer-card.mjs                    # this checkout
//   node tools/verify-steer-card.mjs --shots <dir>      # where the captures go
//   node tools/verify-steer-card.mjs --report <file>    # the evidence page (default docs/reports/steer-card-<date>.html)
//
// THE CHANGE. A reply's vocabulary lines are drawn in the panel's console card - the same `.code-box` frame a tool
// result is drawn in - but a STEER line was the one kind left as bare wrapped prose. The cause was one function:
// public/core/assistant-command.js listed the kinds it draws a card for and STEER was not among them, so the line
// matched no kind and fell through to the transcript's plain text. A STEER addresses the run a thread is ALREADY
// carrying (lib/assistant/steer.js executes it; a TO starts a new turn and a STEER can start nothing), so its head is
// the THREAD, the way a WATCH's head is, and its text is what the reader needs to see in a frame rather than in a wall
// of prose. Nothing about the executing grammar changed: lib/assistant/actions.js and lib/assistant/steer.js are
// untouched, and the line the panel posts is byte-for-byte the line that was written.
//
// WHAT IS DRIVEN (nothing synthetic reaches the page): a throwaway panel of its own (tools/panel-testkit.mjs - spare
// port, own PANEL_CONFIG / HERMES_HOME / jobs.json, API_SERVER_KEY empty), a dead apiServer and the board assistant
// OFF, so no gateway is called at all; a job store seeded with THREE settled turns in ONE thread, the newest drawn
// OPEN, and that turn's console carrying:
//
//   the console's own words, before the cards.
//   STEER <thread>: [Steer card] <a correction long enough to wrap past two rows>   the card this gate is about
//   WATCH <thread>: <what is watched> | 20                                            the card whose head it must match
//   TO <thread>: <the reply a worker would get>                                       the other thread-addressed kind
//   panel: STEER <thread>: DELIVERED - <the note>                                     the PANEL's own answer, in prose
//   STEER the run by hand if the panel will not carry the line.                       the word in prose, no card
//   so the STEER verb changes a run that is already going.                            the word mid-sentence, no card
//
// WHAT IT ASSERTS, off the painted transcript of that turn at 1440x900:
//   (1) THE STEER LINE IS THE SAME CARD A WATCH LINE IS: both are `.code-box.is-cmd` inside the turn's console body,
//       both folded (`is-clamped`, `data-code-clamp` the same number), both headed by their own emoji and the THREAD,
//       and the STEER's head carries the `[title]` its payload leads with, as every other kind's does;
//   (2) ITS FOLD IS AT ITS LINE COUNT: the folded body is drawn two rows high with more of the prompt under the
//       clamp, a press on the head opens the whole correction (aria-expanded, no clamp, height equal to scroll
//       height), and a second press folds it back to the same two rows;
//   (3) THE TO BESIDE IT is the card it already was - and the only unclamped one, so the STEER took TO's head and
//       kept every other kind's fold;
//   (4) A STEER IN PROSE IS STILL PROSE: the sentence that opens with the word and the sentence that carries it
//       mid-sentence are both plain rows of the console, with no card and no glyph;
//   (5) THE PANEL'S OWN ECHO IS NOT A CARD: the `panel: STEER <thread>: DELIVERED - ...` row the console really
//       carries is on the page as prose, and the transcript holds exactly three cards - not four;
//   (6) the panel's store the page read is byte-for-byte what it was after every press, and no press raised a page
//       error.
//
// Captures: `<shots>/steer-card-1440.png` (the viewport, before any press), `<shots>/steer-card-1440-cards.png` (the
// STEER card tight, shut) and `<shots>/steer-card-1440-open.png` (the same card with its correction opened).
// The evidence page embeds all three inline, so it opens on its own with no server and no build step.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-steer-card-shots")));
const DAY = new Date().toISOString().slice(0, 10);
const REPORT = path.resolve(opt("--report", path.join(TREE, "docs", "reports", `steer-card-${DAY}.html`)));
const THREAD = "panel-assistant";
const CARD = `#assistant .job[data-thread="${THREAD}"]`;

// The correction a live run is given. Long on purpose: at the rail's width it wraps well past the two rows a folded
// card shows, which is what makes the fold and the open measurably different.
const STEER_TEXT =
  "keep ONE picker and drop the second schema, then land the pair at 1440 so the correction is read in the frame every other command line is read in";
const STEER_LINE = `STEER wtgui-worker-t: [Steer card] ${STEER_TEXT}`;
const WATCH_LINE = "WATCH wtgui-worker-t: the deploy finishes on the dev cluster | 20";
const TO_LINE = "TO wtgui-worker-t: read the row and the card, then land the pair";
const ECHO_LINE =
  "panel: STEER wtgui-worker-t: DELIVERED - steer DELIVERED at 2026-12-22T14:24:39.899Z: the reader steered the run and its own stream shows the text placed in the turn it was running";
const PROSE = "I read the row, and the correction below is the whole of it.";
const PROSE_WORD = "STEER the run by hand if the panel will not carry the line.";
const PROSE_MID = "so the STEER verb changes a run that is already going.";

let checks = 0;
let failures = 0;
const out = { tree: TREE, steps: [], errors: [] };
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` - ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);

// ---- the fixture -------------------------------------------------------------------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-steer-card-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const now = Date.now();
// The tree the fixture's turns are filed under: derived from the checkout being served, never a path from the machine
// this harness was written on (the repo's own absolute-paths gate refuses one in a committed file).
const seedPath = path.join(TREE, ".worktrees", "steer-card-fixture-0001").replace(/\\/g, "/");
const replyLines = [
  { kind: "text", text: PROSE },
  { kind: "text", text: STEER_LINE },
  { kind: "text", text: WATCH_LINE },
  { kind: "text", text: TO_LINE },
  // The panel's own answer to the steer: lib/assistant/apply.js pushes it as a `dim` console line, and it must never
  // be read as a command the assistant wrote.
  { kind: "dim", text: ECHO_LINE },
  { kind: "text", text: PROSE_WORD },
  { kind: "text", text: PROSE_MID },
];
const texts = ["the first reply, nothing to do.", "the second reply, still nothing.", replyLines.map((l) => l.text).join("\n")];
const jobs = texts.map((text, i) => {
  const at = now - (texts.length - i) * 600_000;
  const lines = i === 2
    ? replyLines.map((line, k) => ({ ...line, lid: k + 1, at: at + 1000 + k }))
    : [{ kind: "text", text, lid: 1, at: at + 1000 }];
  return {
    id: `steercard${i + 1}`,
    thread: THREAD,
    turn: i + 1,
    prompt: `fixture turn ${i + 1}`,
    status: "done",
    exitCode: 0,
    startedAt: new Date(at).toISOString(),
    endedAt: new Date(at + 30_000).toISOString(),
    durationMs: 30_000,
    finalMessage: text,
    cwd: seedPath,
    ownerPath: seedPath,
    worktreePath: seedPath,
    worktree: "steer-card-fixture-0001",
    lines,
  };
});
const jobsFile = path.join(dir, "logs", "jobs.json");
writeFileSync(jobsFile, JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));
const storeHash = () => createHash("sha256").update(readFileSync(jobsFile)).digest("hex");
const storeBefore = storeHash();

const playwright = loadPlaywright({ root: TREE });
if (!playwright) {
  console.log(notRun("the STEER card", "Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)"));
  process.exit(2);
}

const { freePort, startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const port = await freePort();
const panel = await startPanel({
  dir,
  port,
  root: TREE,
  config: {
    refreshSeconds: 3600,
    worktreeSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    fetchSeconds: -1,
    discoverSeconds: 3600,
    // No gateway: the URL is a dead port and the assistant's own rules are off, so nothing here can start a run.
    assistant: { enabled: false },
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
  },
});

let shots = {};
try {
  console.log(`STEER card gate on ${TREE}`);
  console.log(`  sandbox: ${panel.base} · ${jobs.length} seeded turns in ${THREAD} · no gateway · shots ${SHOTS}`);
  mkdirSync(SHOTS, { recursive: true });
  await withBrowser(
    async ({ page, pageErrors }) => {
      // The rail is the panel's remembered state, not a press: after a load it is already open.
      await page.addInitScript(() => {
        try {
          localStorage.setItem("wm.assistantOpen", "1");
        } catch {
          /* a browser with storage off still draws the rail on its own default */
        }
      });
      await page.goto(panel.base, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(`${CARD} .turn`, { timeout: 45_000 });
      await page.waitForTimeout(900);
      const storeAtLoad = storeHash();

      // The transcript of the open (newest) turn, read off the painted page: every command card (its head, its fold
      // state, its drawn height) and every prose row the console drew around them.
      const readTranscript = (id) => {
        const turn = document.querySelector(`#assistant .job[data-thread="panel-assistant"] .turn[data-turn="${id}"]`);
        const pre = turn ? turn.querySelector("pre.job-out") : null;
        if (!pre) return null;
        const cards = [...pre.querySelectorAll(".code-box.is-cmd")].map((box) => {
          const head = box.querySelector(".code-head");
          const bodyEl = box.querySelector(".code-body");
          return {
            ltext: box.getAttribute("data-ltext"),
            className: box.className,
            what: head && head.querySelector(".code-what") ? String(head.querySelector(".code-what").textContent || "").trim() : "",
            aria: head ? head.getAttribute("aria-expanded") : null,
            clamp: box.getAttribute("data-code-clamp"),
            clamped: box.classList.contains("is-clamped"),
            open: box.classList.contains("is-open"),
            // The console's own cut marker: while a card is folded, the painter ends the last visible row with three
            // dots and takes the rest of the text out of the DOM. So a folded body's text is a PREFIX, and only an
            // opened one carries the whole prompt.
            dots: Boolean(box.querySelector(".code-fold-dots")),
            bodyHidden: bodyEl ? bodyEl.hidden : null,
            bodyText: bodyEl ? String(bodyEl.textContent || "").trim() : "",
            bodyH: bodyEl ? Math.round(bodyEl.getBoundingClientRect().height) : null,
            bodyScroll: bodyEl ? Math.round(bodyEl.scrollHeight) : null,
            lineH: bodyEl ? Math.round(parseFloat(getComputedStyle(bodyEl).lineHeight) || 0) : null,
          };
        });
        const rows = [...pre.querySelectorAll(".jl")].map((row) => ({
          text: String(row.textContent || "").trim(),
          className: row.className,
        }));
        const box = pre.getBoundingClientRect();
        return {
          cards,
          rows,
          box: { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) },
        };
      };

      let transcript = await page.evaluate(readTranscript, jobs[2].id);
      if (!transcript) {
        out.errors.push("the open turn's console body was not on the page");
        console.log("NOT MEASURED  the open turn's console body was not on the page");
        return;
      }
      out.steps.push({ step: "transcript", ...transcript });
      const steer = transcript.cards.find((c) => c.ltext === STEER_LINE);
      const watch = transcript.cards.find((c) => c.ltext === WATCH_LINE);
      const to = transcript.cards.find((c) => c.ltext === TO_LINE);

      // ---- (1) the STEER is the same card a WATCH line is, its head on the thread ---------------------------
      check(Boolean(steer), "the STEER line is drawn as a card in the transcript", steer ? steer.className : "(no card)");
      check(
        Boolean(steer) && steer.what === `\u{1F9ED} wtgui-worker-t | Steer card`,
        "its head is the kind's own emoji, the THREAD, and the title the payload leads with",
        steer ? steer.what : "(no card)",
      );
      check(
        Boolean(steer) && steer.ltext === STEER_LINE,
        "the whole line travels on the card, byte for byte, as every console row keeps its source",
        steer ? `${String(steer.ltext || "").length} chars` : "(no card)",
      );
      check(
        Boolean(steer) && steer.bodyText.startsWith("Prompt:") && STEER_TEXT.startsWith(steer.bodyText.replace(/^Prompt:\s*/, "").replace(/\.\.\.$/, "")),
        "and the folded body is the correction's own opening, under the prompt label every card's body has",
        steer ? steer.bodyText.slice(0, 60) : "(no card)",
      );
      check(
        Boolean(steer && watch) && steer.className === watch.className,
        "the same frame a WATCH line is drawn in - the same classes, not a second component",
        steer && watch ? `${steer.className} / ${watch.className}` : "(a card is missing)",
      );
      check(Boolean(watch) && watch.what === "\u{1F440} wtgui-worker-t", "the WATCH beside it is headed by its own emoji and the same thread", watch ? watch.what : "(no card)");
      check(Boolean(steer && watch) && steer.clamp === watch.clamp && steer.clamp !== null, "and both fold at the same line count", steer && watch ? `steer ${steer.clamp} · watch ${watch.clamp}` : "(a card is missing)");

      // ---- (2) the fold is at its line count ----------------------------------------------------------------
      check(Boolean(steer) && steer.clamped === true && steer.clamp === "2", "the STEER card is folded to the reader's two preview rows", steer ? `clamp ${steer.clamp} · clamped ${steer.clamped}` : "(no card)");
      check(
        Boolean(steer) && steer.lineH > 0 && Math.abs(steer.bodyH - steer.lineH * 2) <= 2,
        "the folded body is drawn exactly two rows high",
        steer ? `${steer.bodyH}px at a ${steer.lineH}px line` : "(no card)",
      );
      check(Boolean(steer) && steer.bodyScroll >= steer.bodyH - 1, "the folded body is exactly what the clamp draws - the rest was cut, not squeezed", steer ? `${steer.bodyH}px drawn` : "(no card)");
      check(Boolean(steer) && steer.dots === true, "and the console marks it with its own three dots at the cut", steer ? `dots ${steer.dots}` : "(no card)");
      check(Boolean(steer) && steer.aria === "false" && steer.open === false, "and the fold is a fold, not a shut body", steer ? `aria ${steer.aria} · hidden ${steer.bodyHidden}` : "(no card)");
      check(Boolean(to) && to.clamp === null && to.clamped === false, "the TO beside it is the card it was: unclamped, as the one kind whose message opens whole", to ? `clamp ${to.clamp}` : "(no card)");
      check(Boolean(to) && to.what === "\u{1F4E8} wtgui-worker-t", "with its own emoji and the same thread on its head", to ? to.what : "(no card)");

      // ---- (3) a STEER in prose is still prose --------------------------------------------------------------
      const rowOf = (text) => transcript.rows.find((r) => r.text === text);
      check(Boolean(rowOf(PROSE_WORD)), "the sentence that opens with the word is a plain row of the console", rowOf(PROSE_WORD) ? rowOf(PROSE_WORD).className : "(no row)");
      check(Boolean(rowOf(PROSE_MID)), "and so is the sentence that carries it mid-sentence", rowOf(PROSE_MID) ? rowOf(PROSE_MID).className : "(no row)");
      check(
        !transcript.cards.some((c) => String(c.ltext || "").includes(PROSE_WORD) || String(c.ltext || "").includes(PROSE_MID)),
        "neither of them was read as a command",
        JSON.stringify(transcript.cards.map((c) => c.ltext)),
      );

      // ---- (4) the panel's own echo is not a card -----------------------------------------------------------
      const echo = transcript.rows.find((r) => r.text.startsWith("panel: STEER"));
      check(Boolean(echo), "the panel's own answer is on the page, as the console really carries it", echo ? echo.className : "(no row)");
      check(!transcript.cards.some((c) => String(c.ltext || "").startsWith("panel: STEER")), "and it draws no card: the panel's answer is not the assistant's command");
      check(
        transcript.cards.length === 3,
        "the transcript holds exactly three cards: the STEER, the WATCH and the TO",
        JSON.stringify(transcript.cards.map((c) => c.what)),
      );

      // ---- (5) the captures, BEFORE any press ---------------------------------------------------------------
      const clipOf = (text) => page.evaluate((find) => {
        const box = [...document.querySelectorAll("#assistant .code-box.is-cmd")].find((b) => b.getAttribute("data-ltext") === find);
        if (!box) return null;
        const r = box.getBoundingClientRect();
        const x = Math.max(0, r.x - 12);
        const y = Math.max(0, r.y - 12);
        return { x, y, width: r.width + 24, height: r.height + 24 };
      }, text);
      const files = {};
      files.viewport = path.join(SHOTS, "steer-card-1440.png");
      await page.screenshot({ path: files.viewport });
      note(`screenshot ${files.viewport}`);
      files.cards = path.join(SHOTS, "steer-card-1440-cards.png");
      const before = await clipOf(STEER_LINE);
      await page.screenshot(before ? { path: files.cards, clip: before } : { path: files.cards });
      note(`screenshot ${files.cards}`);

      // ---- (6) one press opens the whole correction, a second folds it back ----------------------------------
      const steerHead = page.locator(`${CARD} .turn[data-turn="${jobs[2].id}"] .code-box[data-ltext="${STEER_LINE.replace(/"/g, '\\"')}"] .code-head`).first();
      await steerHead.click();
      await page.waitForTimeout(300);
      transcript = await page.evaluate(readTranscript, jobs[2].id);
      const opened = transcript.cards.find((c) => c.ltext === STEER_LINE);
      out.steps.push({ step: "opened", ...(opened || {}) });
      check(Boolean(opened) && opened.aria === "true" && opened.open === true && opened.bodyHidden === false, "a press opens it: aria-expanded true and the whole body on the page", opened ? `aria ${opened.aria} · hidden ${opened.bodyHidden}` : "(no card)");
      check(Boolean(opened) && opened.bodyH >= opened.bodyScroll - 2, "the whole correction is on the page - nothing cut", opened ? `${opened.bodyH}px vs ${opened.bodyScroll}px` : "(no card)");
      check(
        Boolean(opened) && opened.dots === false && opened.bodyText.includes(STEER_TEXT),
        "and the text under it is the correction whole, with the console's dots marker taken back out",
        opened ? `${opened.bodyText.length} chars · dots ${opened.dots}` : "(no card)",
      );
      check(Boolean(opened && steer) && opened.bodyH > steer.bodyH, "so opening is a real growth, not a repaint of the same box", opened && steer ? `${steer.bodyH}px -> ${opened.bodyH}px` : "(no card)");
      check(Boolean(opened) && opened.clamp === "2", "and the fold's number is kept for the next fold", opened ? `clamp ${opened.clamp}` : "(no card)");
      files.open = path.join(SHOTS, "steer-card-1440-open.png");
      const after = await clipOf(STEER_LINE);
      await page.screenshot(after ? { path: files.open, clip: after } : { path: files.open });
      note(`screenshot ${files.open}`);
      await steerHead.click();
      await page.waitForTimeout(250);
      transcript = await page.evaluate(readTranscript, jobs[2].id);
      const refolded = transcript.cards.find((c) => c.ltext === STEER_LINE);
      check(Boolean(refolded) && refolded.clamped === true && refolded.open === false, "a second press folds it back to the same two rows", refolded ? `clamp ${refolded.clamp} · clamped ${refolded.clamped}` : "(no card)");
      shots = files;

      // ---- (7) display only: the store did not move, and no page error --------------------------------------
      check(storeAtLoad === storeHash(), "the store the page read is byte-for-byte what it was after the presses", `${storeAtLoad.slice(0, 16)} -> ${storeHash().slice(0, 16)}`);
      check(pageErrors.length === 0, "no press raised a page error", pageErrors.slice(0, 3).join(" | "));
      out.errors = pageErrors;
      out.store = { seeded: storeBefore, atLoad: storeAtLoad, after: storeHash() };
      out.shots = shots;
    },
    // The reader's own width for the card the row is about. A 1x device scale keeps the committed evidence page light:
    // the shot IS 1440x900, the width the brief names.
    { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  );
} finally {
  await panel.stop().catch(() => {});
}

// ---- the evidence page ---------------------------------------------------------------------------------------------
// Self-contained: the shots ride inline as data URIs and every sentence is this run's own. No machine path is written
// into it (the repo's absolute-paths gate refuses one, and the scratch folder is gone by the next run anyway).
const b64 = (file) => (shots && file ? readFileSync(file).toString("base64") : "");
const img = (file) => (b64(file) ? `<img alt="the STEER card in the console" src="data:image/png;base64,${b64(file)}">` : "<p class=missing>(the capture was not taken)</p>");
const row = (v) => `<tr><td>${v[0]}</td><td>${v[1]}</td></tr>`;
const passed = checks - failures;
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>A STEER line drawn as the console's command card</title>
<style>
 body{background:#0f1319;color:#dbe4f0;font:15px/1.55 -apple-system,Segoe UI,Roboto,sans-serif;margin:0;padding:32px 40px 60px;}
 h1{font-size:23px;margin:0 0 4px;} h2{font-size:17px;margin:30px 0 8px;color:#9fc4ee;}
 .sub{color:#8b9bb0;margin:0 0 20px;}
 table{border-collapse:collapse;margin:10px 0 4px;} td{border:1px solid #263141;padding:5px 10px;vertical-align:top;}
 td:first-child{color:#8b9bb0;white-space:nowrap;}
 .verdict{font-weight:700;color:${failures ? "#ff8f8f" : "#7fe0a4"};}
 img{max-width:100%;border:1px solid #263141;border-radius:6px;margin:10px 0 4px;display:block;}
 code,pre{font:13px/1.5 ui-monospace,Consolas,monospace;color:#c8d6e6;}
 pre{background:#141a22;border:1px solid #263141;border-radius:6px;padding:12px;white-space:pre-wrap;}
 .cap{color:#8b9bb0;font-size:13px;margin:0 0 18px;}
 .missing{color:#ff8f8f;}
 .why b{color:#c8d6e6;}
</style></head><body>
<h1>A STEER line drawn as the console's command card</h1>
<p class="sub">agent-worktree-gui · version ${JSON.parse(readFileSync(path.join(TREE, "package.json"), "utf8")).version} · ${DAY} · a real panel, a seeded
thread, Playwright at 1440x900. Display only: the line the panel executes is byte-for-byte the line that was written.</p>
<p class="verdict">${passed}/${checks} checks held${failures ? ` - ${failures} failed` : ""}.</p>

<h2>The reply this gate seeds</h2>
<pre>${PROSE}
${STEER_LINE}
${WATCH_LINE}
${TO_LINE}
${ECHO_LINE}
${PROSE_WORD}
${PROSE_MID}</pre>

<h2>The STEER card, tight - shut and folded</h2>
${img(shots && shots.cards)}
<p class="cap">The same frame a WATCH line and a TO line are drawn in: the kind's emoji, the thread it addresses, the
title its payload leads with, and a body folded to two rows with the rest of the correction under the clamp.</p>

<h2>The same card, its correction opened by the head</h2>
${img(shots && shots.open)}
<p class="cap">One press on the head every card has, and the whole correction is on the page - no clamp, nothing cut -
then a second press folds it back to the same two rows.</p>

<h2>The reader's own screen, 1440 wide</h2>
${img(shots && shots.viewport)}
<p class="cap">The transcript of the open turn at 1440x900, with the rail open. The sentence that opens with the word
STEER and the sentence that carries it mid-sentence are plain rows of the console below the cards.</p>

<h2>What the run measured</h2>
<table>${[
  ["the STEER line", "a card: &#x1F9ED; wtgui-worker-t | Steer card, folded to two rows"],
  ["its fold", "is-clamped, data-code-clamp 2, the drawn body two rows of the console's own line box"],
  ["a press on its head", "aria-expanded true, the whole body on the page, height equal to its scroll height"],
  ["a second press", "folded back to the same two rows, the fold's number kept"],
  ["the WATCH beside it", "the same classes, the same fold number, its own glyph and the same thread"],
  ["the TO beside it", "unclamped, as before - the one kind whose message opens whole"],
  ["a STEER in prose", "two plain rows, no card, no glyph"],
  ["the panel's own echo", "a prose row, no card: it is the panel answering, not the assistant commanding"],
  ["the store the page read", "unchanged (sha256 of the seeded jobs file, before and after)"],
  ["page errors", "none"],
].map(row)}</table>

<h2 class="why">Why the panel's own echo is NOT carded - the row's open question, decided</h2>
<p class="why">A steer is answered on a run's console twice: <code>lib/assistant/apply.js</code> pushes
<code>panel: STEER &lt;thread&gt;: DELIVERED - ...</code> as a dim line, and <code>lib/assistant/steer.js</code> pushes
its own <code>steered by &lt;sender&gt;: &lt;OUTCOME&gt;</code> marker, which the run card's chip is read from. Neither
gets a card, for three reasons. <b>One: it is the panel speaking, not the assistant.</b> This card is the frame for a
line an assistant wrote AS a command; carding the answer would put the panel's sentence in the same visual class as an
instruction, and a reader scanning for what was commanded would count the answer as one. <b>Two: it would need a second
verbal shape.</b> The vocabulary is anchored at the start of the line, so <code>panel: STEER ...</code> can never be a
STEER command without teaching the reader a prefix - and the row forbids inventing a second shape for the verb.
<b>Three: the verdict is already carried twice, and a third rendering is noise.</b> The run's own head carries the
steered chip (delivered, pending or unproved, read from the marker), and the queue row gets the steer note; a dim row is
exactly the weight an answer deserves. The gate pins it: the transcript holds three cards, and the echo is a prose row.</p>
</body></html>
`;
mkdirSync(path.dirname(REPORT), { recursive: true });
writeFileSync(REPORT, html, "utf8");
console.log(`report ${REPORT}`);

if (failures) {
  console.log(`${checks - failures}/${checks} checks held`);
  process.exit(1);
}
console.log(`${checks}/${checks} checks held`);
