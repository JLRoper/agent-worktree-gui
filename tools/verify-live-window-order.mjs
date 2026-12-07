// The live window keeps draw order: a RUNNING turn's console ends on its answer, not on a thought relayed behind it.
//
// THE DEFECT THIS HARNESS REPRODUCES (row #1023, the live half of #1021). While a turn runs the console record is the
// order the wire delivered: the answer is pushed as one text line when the reply's words arrive, and a reasoning delta
// relayed behind it opens a NEW preview row, which syncThoughtRows appends at the record's tail - BELOW the answer
// already drawn. The reader watching the live turn then sees the console end on thinking, exactly as before 2.11.18
// fixed the SETTLED turn; the answer reads as if it never landed until the terminal line settles the turn.
//
// The store poll is the moment the panel can put the record back in draw order while the turn is still live: the same
// core/stream-merge.js rule the settled console uses (a block goes in front of the words its own reply produced).
// This harness drives the SHIPPED loadThinking (the live read), the SHIPPED syncThoughtRows, the SHIPPED reorder and
// the SHIPPED renderer, with the store's answer supplied by the page's own apiFetch stub.
//
//   node tools/verify-live-window-order.mjs                 # exit 0 = a running turn ends on the answer
//   SHOT=docs/assets/live-window-order/before.png node tools/verify-live-window-order.mjs
//   PANEL_ROOT=<git archive of 2.12.1> node tools/verify-live-window-order.mjs   # the red proof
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
const SHOT_BEFORE = process.env.SHOT_BEFORE ? path.resolve(process.env.SHOT_BEFORE) : SHOT && SHOT.replace(/\.png$/, "-before.png");
const SHOT_AFTER = process.env.SHOT_AFTER ? path.resolve(process.env.SHOT_AFTER) : SHOT && SHOT.replace(/\.png$/, "-after.png");
const shoot = async (page, file) => {
  if (!file) return;
  mkdirSync(path.dirname(file), { recursive: true });
  await page.screenshot({ path: file, fullPage: true });
};

// The turn the wire built, as lib/jobs.js stores it: the answer is ONE text line stamped 18:17:51.818 on turn 51.
const ANSWER_AT = 1796667471818;
const PREVIEW_AT = 1796667474000; // the reasoning delta arrived 2.2 s BEHIND the answer it belongs before
const BLOCK_AT = 1796667475950; // the store's stamp on that turn's last reasoning block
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
<html><head><meta charset="utf-8"><title>live window order</title>
${styleLinkTags({ root: ROOT })}
</head>
<body style="margin:0;padding:18px;background:#0d1117">
<div class="job" id="card" data-thread="panel-assistant-3" style="max-width:640px">
  <div class="job-head mono">Assistant #3</div>
  <div class="job-body" id="body"><div class="turn"><div class="out-wrap" id="wrap"><pre class="job-out" data-out="turn-51"></pre></div></div></div>
  <div class="job-foot mono">running · 2m31s · tokens 4.29M</div>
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
  const PREVIEW_AT = ${PREVIEW_AT};
  const BLOCK_AT = ${BLOCK_AT};
  // The turn is RUNNING: no terminal line has landed, so no settle has run and none may be needed for this proof.
  const TURN = { id: "turn-51", thread: "panel-assistant-3", status: "running", startedAt: new Date(ANSWER_AT - 151000).toISOString() };
  window.__out = { errors: [] };
  window.addEventListener("error", (e) => window.__out.errors.push(String((e.error && e.error.stack) || e.message)));

  // The page's scaffold: only what this console reads. The pacer is OFF (state.typeStream null) so every row draws
  // its record whole and the harness measures ORDER, never typing.
  window.state = {
    typeStream: null, jobs: new Map([[TURN.id, TURN]]), jobLines: new Map(), jobLineVersion: new Map(),
    thinkCache: new Map(), thinkLoading: new Set(), thinkFed: new Set(), reasoningReads: new Map(), thinkSettled: new Set(),
    outPinned: {}, consoleFocus: new Set(), consoleRaw: new Set(), codeBoxOpen: new Set(), foldRows: new Map(),
    toolGroups: new Map(), toolGroupOpen: new Map(), toolStore: new Map(), typed: new Map(), thinkOpen: new Set(),
    thinkPinned: new Map(), thinkScroll: new Map(), collapsedSubs: new Set(), openSubConsole: new Set(), subConsoles: new Map(),
    callOpen: new Set(), callFolded: new Set(), batchCalls: new Map(), storeOffsets: new Map(), codeBoxShut: new Set(),
    foldPending: new Map(), toolStorePending: new Set(), thinkClosed: new Set(), approvals: new Map(), pinnedTurns: new Set(),
  };
  // The two page facts this fixture does not boot: the card shows thinking, and the turn IS STILL RUNNING.
  window.thinkingOn = () => true;
  window.turnLive = (t) => String(t && t.status) === "running";
  window.isBookkeeping = (l) => !l || l.kind === "init";
  window.toolGroupsOn = () => false;
  // public/app.js's record reader, cut to the one branch a console uses (its own buffer, else the job's lines).
  window.jobLines = (id) => state.jobLines.get(String(id)) || state.jobs.get(String(id))?.lines || [];
  window.trimJobLines = () => {};
  // public/app.js's card preview refresh, called by drawJobLine once a row has been drawn.
  window.refreshJobPreview = () => {};
  // public/app.js's turn clock, cut to the turn's own start and now.
  window.turnBounds = () => ({ from: new Date(ANSWER_AT - 151000).toISOString(), to: Date.now() });
  // The live mark's clock label (public/board/liveness.js in the page).
  window.liveSuffix = () => " · 3s";
  // The store: the answer's reply, whose reasoning block is stamped AFTER the answer text line. The live turn's
  // next store poll asks for it, and the shipped loadThinking is what this harness drives.
  window.apiFetch = async () => ({
    ok: true,
    json: async () => ({ blocks: [{ at: BLOCK_AT, text: THOUGHT }] }),
  });

  const out = () => document.querySelector('pre.job-out[data-out="' + TURN.id + '"]');
  function render() {
    const lines = jobLines(TURN.id);
    const html = streamBodyHtml(TURN, lines, false, TURN.thread);
    const el = out();
    el.innerHTML = html;
    el.scrollTop = el.scrollHeight;
    return el;
  }
  // What the console's OWN record holds while the turn runs: the answer, and then the wire's preview row for the
  // thought whose deltas came behind it. The preview is already in the store's reconciled cache - the shape a live
  // turn is in the moment its answer lands.
  function liveRecord() {
    state.jobLines.set(TURN.id, [
      { kind: "tool", lid: 1, at: ANSWER_AT - 60000, text: "💻 terminal · curl -s http://127.0.0.1:7331/api/assistant/queue" },
      { kind: "tool-out", lid: 2, at: ANSWER_AT - 59000, text: "  ↳ terminal" },
      { kind: "text", lid: 3, at: ANSWER_AT, text: ANSWER },
      { kind: "think", lid: "think:" + PREVIEW_AT, at: PREVIEW_AT, text: THOUGHT, preview: true, live: true },
    ]);
    state.thinkCache.set(TURN.id, {
      blocks: [{ at: PREVIEW_AT, text: THOUGHT, preview: true, live: true }],
      at: Date.now(),
    });
  }

  function rows(el) {
    return Array.from(el.children).map((r) => {
      const isThink = r.classList.contains("jl-think");
      return {
        kind: isThink ? "think" : r.classList.contains("md-block") ? "text" : r.className,
        text: (r.textContent || "").slice(0, 100),
        live: Boolean(r.querySelector("[data-think-live]")),
      };
    });
  }
  function tail(el) {
    // The last row the reader can SEE at the bottom of a box that scrolls.
    const box = el.getBoundingClientRect();
    const seen = Array.from(el.children).filter((r) => r.getBoundingClientRect().bottom <= box.bottom + 1);
    const last = seen[seen.length - 1] || null;
    if (!last) return null;
    const isThink = last.classList.contains("jl-think");
    return {
      kind: isThink ? "think" : last.classList.contains("md-block") ? "text" : last.className,
      text: (last.textContent || "").slice(0, 120),
      scrollable: el.scrollHeight - el.clientHeight,
    };
  }

  window.__stage = async (n) => {
    if (n === 1) {
      liveRecord();
      const el = render();
      window.__out.before = {
        last: tail(el),
        rows: rows(el),
        recordTail: jobLines(TURN.id).slice(-1)[0].kind,
        settled: state.thinkSettled.size,
        live: turnLive(TURN),
      };
      return window.__out.before;
    }
    // The live turn's next store poll: the SHIPPED read. No settle is called and none may run: the turn still runs.
    await loadThinking(TURN);
    const el = out();
    window.__out.after = {
      last: tail(el),
      rows: rows(el),
      recordTail: jobLines(TURN.id).slice(-1)[0].kind,
      settled: state.thinkSettled.size,
      live: turnLive(TURN),
      answerWhole: (el.textContent || "").includes("the two things only you can do now are the cadence and the parked rows"),
      thoughtWhole: (el.textContent || "").includes("Should I mention that I did not start it?"),
    };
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
    ok("the turn is RUNNING before the poll", before.live === true && after.live === true, `before=${before.live} after=${after.live}`);
    ok("no settle ran: this is the live window, not the terminal line", before.settled === 0 && after.settled === 0, `before=${before.settled} after=${after.settled}`);
    ok("the live record ends on the wire's preview row before the poll", before.recordTail === "think" && before.last && before.last.kind === "think",
      `record=${before.recordTail} drawn=${before.last && before.last.kind}`);
    ok("the live console already carries the answer text, above the thought", before.rows.some((r) => r.kind === "text" && /Nothing in the wake path/.test(r.text)));
    ok("the store poll ends the RUNNING console on the answer, not the thought", after.last && after.last.kind === "text",
      `${after.last && after.last.kind}: ${JSON.stringify(after.last && after.last.text)}`);
    ok("the record itself now ends on the answer", after.recordTail === "text", `record ends on ${after.recordTail}`);
    ok("the answer's own last line is on the console", after.answerWhole === true);
    ok("the thought is still drawn, in front of the answer", after.thoughtWhole === true && after.rows.some((r) => r.kind === "think"));
    ok("the moved thinking row kept its still-thinking mark", after.rows.some((r) => r.kind === "think" && r.live === true));
    const kinds = after.rows.map((r) => r.kind);
    ok("the thought sits above the answer in draw order", kinds.lastIndexOf("think") < kinds.lastIndexOf("text"), kinds.join(" | "));
    if (after.last) console.log(`  last row: ${after.last.kind} ${JSON.stringify(after.last.text)} (scrollable ${after.last.scrollable}px)`);
  }
} finally {
  server.close();
}
console.log(`\n${failures ? "FAIL" : "PASS"}  ${failures ? `${failures} failed` : "all checks"}`);
process.exitCode = failures ? 1 : 0;
