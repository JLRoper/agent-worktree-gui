// The answer reaches the console: the last thing a settled turn draws is its own words, not a thought.
//
// THE DEFECT THIS HARNESS REPRODUCES (row #1021). A run's last reasoning can reach the page after its own answer:
// lib/jobs.js closes a thought when the reply's words arrive, and a delta relayed behind them opens a NEW preview
// row, which syncThoughtRows appends where the wire put it - at the console's tail, BELOW the answer the reply had
// already drawn. The reader's console then ends on thinking and the answer reads as if it never landed.
//
// The store holds the answer (run_35d0ae76 completed with the full TL;DR and 10,206 output tokens) and jobs.json
// recorded it as a text line, so the loss was the DRAW ORDER, not the model and not the record. The order a reload
// draws is core/stream-merge.js's: a block goes in front of the words its own reply produced. settleThoughts() runs
// the panel's own settle path - the preview rows come out, the store's blocks are merged by that rule, and the
// console is drawn again - and this harness drives the SHIPPED region, the SHIPPED drop and the SHIPPED renderer.
//
//   node tools/verify-answer-reaches-console.mjs                 # exit 0 = the answer is the tail
//   SHOT=docs/assets/answer-reaches-console/before.png node tools/verify-answer-reaches-console.mjs
//   PANEL_ROOT=<git archive of the base> node tools/verify-answer-reaches-console.mjs   # the red proof
import { createServer } from "node:http";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openPage, withBrowser } from "./browser.mjs";
import { styleLinkTags } from "./style-sheets.mjs";
import { consoleScriptTags } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.PANEL_ROOT ? path.resolve(process.env.PANEL_ROOT) : path.join(HERE, "..");
const WIDTH = Number(process.env.WIDTH || 900);
const HEIGHT = Number(process.env.HEIGHT || 560);
const SHOT = process.env.SHOT ? path.resolve(process.env.SHOT) : "";
// The two frames a report shows side by side: the record as the wire left it, and the same record after the settle.
const SHOT_BEFORE = process.env.SHOT_BEFORE ? path.resolve(process.env.SHOT_BEFORE) : SHOT && SHOT.replace(/\.png$/, "-before.png");
const SHOT_AFTER = process.env.SHOT_AFTER ? path.resolve(process.env.SHOT_AFTER) : SHOT && SHOT.replace(/\.png$/, "-after.png");
const shoot = async (page, file) => {
  if (!file) return;
  mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, fullPage: true });
};

// The turn the wire built, as lib/jobs.js stores it: the answer is ONE text line with its newlines inside, stamped
// 18:17:51.818 on turn 51. The store's stamp on that turn's last reasoning block is 18:17:55.950 - 4.1 s LATER,
// because the store writes an assistant message when the reply is complete.
const ANSWER_AT = 1796667471818;
const BLOCK_AT = 1796667475950;
const ANSWER = [
  "TL;DR",
  "- **Nothing in the wake path is broken: Assistant #1 has no clock at all.**",
  "- **Its standing look is 0**: it has no settings.json, and 0 is what an assistant that was never given a number gets.",
  "- **Its queue's own look skips it**: all 23 of its open rows are parked with an empty hold.",
  "",
  "OUTPUT",
  "- #1020 filed for the durable fix; the two things only you can do now are the cadence and the parked rows.",
].join("\n");
const THOUGHT = [
  "Row #1020 filed, queued. Now answer the reader.",
  "Should I mention that I did not start it? I could start it ... but the reader asked to check settings; the fix row is queued.",
  "Starting it would be reasonable, but it is a panel change touching the wake system and the reader may want to decide.",
  "The queue rule says start what can be started. A worker would land it via PR. It is safe enough.",
  "Let me write the reply.",
].join("\n");

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>answer reaches console</title>
${styleLinkTags({ root: ROOT })}
</head>
<body style="margin:0;padding:18px;background:#0d1117">
<div class="job" id="card" style="max-width:640px">
  <div class="job-head mono">Assistant #3</div>
  <div class="job-body" id="body"><div class="turn"><div class="out-wrap" id="wrap"><pre class="job-out" data-out="turn-51"></pre></div></div></div>
  <div class="job-foot mono">done · 2m31s · tokens 4.29M</div>
</div>
<script src="/public/core/dom-format.js"></script>
<script src="/public/core/console-format.js"></script>
<script src="/public/core/console-markdown.js"></script>
<script src="/public/core/stream-merge.js"></script>
<script src="/public/core/type-stream.js"></script>
${consoleScriptTags()}
<script src="/public/board/stream-body.js"></script>
<script>
  const ANSWER = ${JSON.stringify(ANSWER)};
  const THOUGHT = ${JSON.stringify(THOUGHT)};
  const ANSWER_AT = ${ANSWER_AT};
  const BLOCK_AT = ${BLOCK_AT};
  const TURN = { id: "turn-51", thread: "panel-assistant-3", status: "done", startedAt: new Date(ANSWER_AT - 151000).toISOString(), endedAt: new Date(ANSWER_AT + 4500).toISOString() };
  window.__out = { errors: [] };
  window.addEventListener("error", (e) => window.__out.errors.push(String((e.error && e.error.stack) || e.message)));

  // The page's scaffold: only what this console reads. The pacer is OFF (state.typeStream null) so every row draws
  // its record whole and the harness measures ORDER, never typing.
  window.state = {
    typeStream: null, jobs: new Map([[TURN.id, TURN]]), jobLines: new Map(), jobLineVersion: new Map(),
    thinkCache: new Map(), thinkLoading: new Set(), thinkFed: new Set(), reasoningReads: new Map(),
    outPinned: {}, consoleFocus: new Set(), consoleRaw: new Set(), codeBoxOpen: new Set(), foldRows: new Map(),
    toolGroups: new Map(), toolGroupOpen: new Map(), toolStore: new Map(), typed: new Map(), thinkOpen: new Set(),
    thinkPinned: new Map(), thinkScroll: new Map(), collapsedSubs: new Set(), openSubConsole: new Set(), subConsoles: new Map(),
    callOpen: new Set(), callFolded: new Set(), batchCalls: new Map(), storeOffsets: new Map(), codeBoxShut: new Set(),
    foldPending: new Map(), toolStorePending: new Set(), thinkClosed: new Set(), approvals: new Map(), pinnedTurns: new Set(),
  };
  // The two page facts this fixture does not boot: the card shows thinking, and the turn is settled.
  window.thinkingOn = () => true;
  window.turnLive = () => false;
  window.isBookkeeping = (l) => !l || l.kind === "init";
  window.toolGroupsOn = () => false;
  window.apiFetch = () => Promise.reject(new Error("no api in the fixture"));
  // public/app.js's record reader, cut to the one branch a console uses (its own buffer, else the job's lines).
  window.jobLines = (id) => state.jobLines.get(String(id)) || state.jobs.get(String(id))?.lines || [];
  // The live mark's clock label (public/board/liveness.js in the page).
  window.liveSuffix = () => " · 3s";

  const out = () => document.querySelector('pre.job-out[data-out="' + TURN.id + '"]');
  function render() {
    const lines = jobLines(TURN.id);
    const html = streamBodyHtml(TURN, lines, false, TURN.thread);
    const el = out();
    el.innerHTML = html;
    // A console follows its newest line unless the reader scrolled away - the panel's own default. The captures and
    // the "last row" reading are therefore what the reader has in front of them at the bottom of the box.
    el.scrollTop = el.scrollHeight;
    return el;
  }
  // What the console's OWN record holds at the moment the turn's terminal line lands: the answer, and then the
  // wire's preview row for the thought whose deltas came behind it.
  function liveRecord() {
    state.jobLines.set(TURN.id, [
      { kind: "tool", lid: 1, at: ANSWER_AT - 60000, text: "💻 terminal · curl -s http://127.0.0.1:7331/api/assistant/queue" },
      { kind: "tool-out", lid: 2, at: ANSWER_AT - 59000, text: "  ↳ terminal" },
      { kind: "text", lid: 3, at: ANSWER_AT, text: ANSWER },
      { kind: "think", lid: "think:1796667474000", at: 1796667474000, text: THOUGHT, preview: true, live: true },
    ]);
    // The store's own blocks, read before the answer's last frame: the thought of the reply that produced it.
    state.thinkCache.set(TURN.id, { blocks: [{ at: BLOCK_AT, text: THOUGHT }], at: Date.now() });
  }

  // The page's repaint and store read, replaced for this fixture: the repaint draws the turn's console with the
  // SHIPPED renderer, and the read is already in the cache.
  window.repaintThoughts = () => { render(); };
  window.loadThinking = async () => {};

  function lastRow(el) {
    // The last row the reader can SEE at the bottom of a box that scrolls: rows below it are out of view.
    const box = el.getBoundingClientRect();
    const rows = Array.from(el.children);
    const seen = rows.filter((r) => r.getBoundingClientRect().bottom <= box.bottom + 1);
    const tail = seen[seen.length - 1] || null;
    return tail ? { cls: tail.className, kind: tail.classList.contains("jl-think") ? "think" : tail.classList.contains("md-block") ? "text" : tail.className,
      text: (tail.textContent || "").slice(0, 120), hasAnswer: (el.textContent || "").includes("Nothing in the wake path is broken"),
      scrollable: el.scrollHeight - el.clientHeight } : null;
  }

  window.__stage = async (n) => {
    if (n === 1) {
      liveRecord();
      const el = render();
      window.__out.before = { last: lastRow(el),
        rows: Array.from(el.children).map((r) => r.className),
        hasAnswer: (el.textContent || "").includes("#1020 filed for the durable fix") };
      return window.__out.before;
    }
    // The turn's terminal line: the shipped settle path, on the shipped record. A base that has no settle (the
    // red proof) leaves the record exactly as the wire built it, and the checks below say what that draws.
    if (typeof settleThoughts === "function") await settleThoughts(TURN);
    const el = render();
    window.__out.after = { last: lastRow(el),
      rows: Array.from(el.children).map((r) => r.className),
      hasAnswer: (el.textContent || "").includes("#1020 filed for the durable fix"),
      answerWhole: (el.textContent || "").includes("the two things only you can do now are the cadence and the parked rows"),
      previewGone: !jobLines(TURN.id).some((l) => l && l.preview && l.kind === "think") };
    return window.__out.after;
  };
</script>
</body></html>`;

const TYPES = { ".css": "text/css", ".js": "text/javascript", ".html": "text/html" };
function serve() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    if (url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(PAGE);
      return;
    }
    const file = path.join(ROOT, decodeURIComponent(url.pathname));
    if (!file.startsWith(ROOT)) {
      res.writeHead(403).end();
      return;
    }
    try {
      const body = readFileSync(file);
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] || "application/octet-stream" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` })));
}

let failures = 0;
const ok = (name, cond, extra = "") => {
  if (!cond) failures += 1;
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `: ${extra}` : ""}`);
};

console.log(`\n== fixture over ${ROOT}`);
const { server, base } = await serve();
try {
  const res = await withBrowser(async ({ page }) => {
    const errs = [];
    page.on("pageerror", (e) => errs.push(String(e.message || e)));
    await openPage(page, base, { selector: "pre.job-out" });
    const before = await page.evaluate(() => window.__stage(1));
    await shoot(page, SHOT_BEFORE);
    const after = await page.evaluate(() => window.__stage(2));
    await page.waitForTimeout(120);
    await shoot(page, SHOT_AFTER);
    return { before, after, errs, errors: await page.evaluate(() => window.__out.errors) };
  }, { viewport: { width: WIDTH, height: HEIGHT } });
  if (res && res.skipped) {
    console.log("BROWSER-HALF-NOT-RUN");
    failures += 1;
  } else {
    const { before, after, errs, errors } = res;
    ok("the page threw nothing", errs.length === 0 && errors.length === 0, [...errs, ...errors].join(" | ").slice(0, 240));
    ok("the live record ends on the wire's preview row", before.last && before.last.kind === "think",
      `${before.last && before.last.kind}: ${JSON.stringify(before.last && before.last.text)}`);
    ok("the live console already carries the answer text, above the thought", before.hasAnswer === true);
    ok("the shipped settle takes the preview out of the record", after.previewGone === true);
    ok("the settled console ends on the answer, not the thought", after.last && after.last.kind === "text",
      `${after.last && after.last.kind}: ${JSON.stringify(after.last && after.last.text)}`);
    ok("the answer's own last line is on the console", after.answerWhole === true);
    ok("the thought is still drawn, in front of the answer", after.rows.some((c) => /jl-think/.test(c)));
    if (after.rows.length) console.log(`  order: ${after.rows.join(" | ")}`);
  }
} finally {
  server.close();
}
console.log(`\n${failures ? "FAIL" : "PASS"}  ${failures ? `${failures} failed` : "all checks"}`);
process.exitCode = failures ? 1 : 0;
