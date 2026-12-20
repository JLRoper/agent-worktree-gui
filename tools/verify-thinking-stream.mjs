#!/usr/bin/env node
// Thinking and tool calls in ONE console stream, with the live mark, proved on a real run.
//
//   node tools/verify-thinking-stream.mjs                      # this checkout
//   node tools/verify-thinking-stream.mjs --root <dir>          # a `git archive` of another build (expected to fail)
//   node tools/verify-thinking-stream.mjs --out <dir>           # where the screenshots and results.json go
//
// WHAT THIS PINS (the reader's four decisions on row #276)
//   (1) one stream: the reasoning is rows of the console, interleaved with the tool calls in the order they happened -
//       there is no `details.think` pane above it and no thought is drawn twice;
//   (2) the LIVE view splits at every tool boundary: the reasoning before a call is its own row, and reasoning that
//       resumes after the call is a NEW row rather than the old one rewritten;
//   (3) the live row carries the still-thinking mark IN the console output: it exists while deltas are arriving and is
//       gone at the first tool and at the end of the turn;
//   (4) the row is dim and clipped to a few lines, and a press opens it in place; the console is still readable at a
//       narrow viewport;
//   (5) a settled reload reproduces the same order with ONE copy of each block: the store's blocks are merged by `at`
//       and the live preview rows are taken out;
//   (6) a FOLDED row never paints past its four-line lid, at any painted frame: not while the stream grows it, not
//       while the page measures its cut, and not when a card rebuild draws the row again mid-stream. It never gains
//       is-open on its own; only the reader's press opens it. Sampled every animation frame (window.__lid), because
//       a row that is over the lid for one frame is exactly the flash the reader reported, and no poll can see it.
//   (7) the brain control's THREE POSITIONS (queue row 1306), on ONE card: one press walks off, folded, auto; folded
//       is what the two-state switch always did; the third position opens a thought that ARRIVES after the press and
//       leaves the thoughts already on the card folded in the SAME capture; a press on the newest thought still closes
//       it by hand and it stays shut while the NEXT thought opens; off draws no row at all; and the button carries no
//       words in any of the three, with the position said in its title on hover.
//
// WHAT IS DRIVEN. A sandbox panel of its own on a spare port (tools/panel-testkit.mjs: own PANEL_CONFIG / HERMES_HOME
// / jobs.json, no reader's store touched), with a stub Runs API playing a scripted turn over REAL SSE:
// reasoning.delta x7 (one console line each), tool.started/terminal, tool.completed, reasoning.delta x2,
// message.delta, run.completed - with one card rebuild forced in the middle of the live window. The card
// is spawned through the panel's own POST /api/agents into a fixture repo, so the console is a real run drawn by the
// page's own painters. /api/thinking is answered by this gate (the sandbox has no session store); the settled read is
// driven with the block stamps the page itself recorded, so the merge under test is the shipped one.
//
// Exit codes: 0 every assertion held; 1 one failed; 2 the run could not measure what it claims (no Playwright).
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const OUT = opt("--out", path.join(os.tmpdir(), "wag", "thinking-stream"));

const THOUGHT_A = [
  "First, read the fixture: one file, one heading.",
  "The row is clipped at four lines of the console's own leading, so this thought is longer than that on purpose.",
  "Line three says the same thing again, so the scrollHeight is measurably past the clip.",
  "Line four is still on screen.",
  "Line five is hidden until the reader presses the row.",
  "Line six is hidden too.",
  "Line seven ends the thought.",
].join("\n");
const THOUGHT_B = "The read came back; the heading is what the answer needs.";
const THOUGHT_C = "The first call answered; the second question is what the answer needs.";
const THOUGHT_D = "Nothing else in the folder, so the heading is the whole answer.";
const ANSWER = "The fixture's heading is Title and the body is one line.";

// The three sentences the button carries in its title, one per position (public/board/conversation.js). They are
// copied here on purpose: the gate pins the WORDS the reader reads on hover, so a rewrite has to come past this file.
const TITLE_OFF = "reasoning is hidden; a press shows this session's reasoning as rows of the console, read from the session store";
const TITLE_FOLDED = "this session's reasoning is shown folded to a few lines; a press opens new thoughts as they arrive";
const TITLE_AUTO = "new thoughts open as they arrive; a press turns this session's reasoning off";

// ---- a scripted turn over the real Runs SSE -----------------------------------------------------------
// One event per 320 ms. The reasoning is SEVEN deltas - one console line each, so the row is over its four-line lid
// while the stream is still writing it - then a call and its result, then two more deltas, then the answer and the
// terminal event. That is the shape a reasoning model produces: a thought, the call it led to, the next thought after
// the result. Splitting the thought finer than four deltas is what gives the lid case in the middle of the live
// window its own frames to judge: a row that only reached the lid on the last delta would be judged after it stopped.
//
// TWO HOLDS hold the turn still, and they are what makes the three-position proof a measurement rather than a race:
// the presses and their captures happen while the run stands at a point the GATE chose, so "a thought that arrives
// after the press" is a thought the gate then let in (POST /v1/hold/release), not one that happened to land between
// two polls. After the second hold a third call and a fourth thought give the hand collapse something to be followed
// by: the collapsed row has to stay shut while the next thought opens.
const THOUGHT_LINES = THOUGHT_A.split("\n");
function nextEvent(rec) {
  const script = [
    ...THOUGHT_LINES.map((line, i) => ({ event: "reasoning.delta", delta: i < THOUGHT_LINES.length - 1 ? `${line}\n` : line })),
    { event: "tool.started", tool: "read_file", preview: "docs/a.md" },
    { event: "tool.completed", tool: "read_file", duration: 0.21, preview: "# Title\n\nbody line\n" },
    { event: "reasoning.delta", delta: "The read came back; " },
    { event: "reasoning.delta", delta: "the heading is what the answer needs." },
    { event: "hold", label: "after-b" },
    { event: "tool.started", tool: "search_files", preview: "docs/b.md" },
    { event: "tool.completed", tool: "search_files", duration: 0.18, preview: "b.md: one line\n" },
    { event: "reasoning.delta", delta: "The first call answered; " },
    { event: "reasoning.delta", delta: "the second question is what the answer needs." },
    { event: "hold", label: "after-c" },
    { event: "tool.started", tool: "search_files", preview: "docs" },
    { event: "tool.completed", tool: "search_files", duration: 0.12, preview: "1 file\n" },
    { event: "reasoning.delta", delta: "Nothing else in the folder, so " },
    { event: "reasoning.delta", delta: "the heading is the whole answer." },
    { event: "hold", label: "after-d" },
    { event: "message.delta", delta: `\n\n${ANSWER}` },
    { event: "run.completed", output: ANSWER, usage: { total_tokens: 4200, input_tokens: 3800, output_tokens: 400 } },
  ].filter((e) => e.delta !== "");
  const evt = script[Math.min(rec.step, script.length - 1)];
  rec.step += 1;
  if (evt.event === "run.completed") rec.done = true;
  return evt;
}

function makeGateway() {
  const runs = new Map();
  let posts = 0;
  const timers = new Set();
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const json = (code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/v1/capabilities") {
      return json(200, {
        version: "thinking-stream-stub",
        features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true, run_cwd: true },
      });
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      req.resume();
      req.on("end", () => {
        posts += 1;
        const id = `run_think_${posts}`;
        runs.set(id, { id, step: 0, done: false });
        json(200, { run_id: id, status: "running" });
      });
      return;
    }
    const one = /^\/v1\/runs\/([^/]+)$/.exec(url.pathname);
    if (one && req.method === "GET") {
      const rec = runs.get(one[1]);
      if (!rec) return json(404, { error: { message: "Run not found", code: "run_not_found" } });
      return json(200, {
        run_id: rec.id,
        status: rec.done ? "completed" : "running",
        output: rec.done ? ANSWER : "",
        usage: { total_tokens: 4200, input_tokens: 3800, output_tokens: 400 },
      });
    }
    const ev = /^\/v1\/runs\/([^/]+)\/events$/.exec(url.pathname);
    if (ev && req.method === "GET") {
      const rec = runs.get(ev[1]);
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": open\n\n");
      if (!rec) return res.end();
      let seq = 0;
      // ONE event per 320 ms, and a scripted `hold` is not sent at all: it stops the chain where it stands and records
      // its label, and POST /v1/hold/release resumes it. That is how the gate chooses the moment a thought arrives.
      const pump = () => {
        if (rec.closed) return;
        const evt = nextEvent(rec);
        if (evt.event === "hold") {
          rec.held = String(evt.label || "hold");
          return;
        }
        res.write(`id: ${seq}\ndata: ${JSON.stringify({ ...evt, run_id: rec.id, seq: seq++, timestamp: Date.now() / 1000 })}\n\n`);
        if (rec.done) {
          setTimeout(() => res.end(), 400);
          return;
        }
        rec.timer = setTimeout(pump, 320);
        timers.add(rec.timer);
      };
      rec.resume = () => {
        rec.held = null;
        pump();
      };
      pump();
      req.on("close", () => {
        rec.closed = true;
        clearTimeout(rec.timer);
        timers.delete(rec.timer);
      });
      return;
    }
    // The gate's own hand on the script: which hold the run is standing at, and the release that lets it go on.
    if (url.pathname === "/v1/hold" && req.method === "GET") {
      const held = [...runs.values()].find((r) => r.held) || null;
      return json(200, { held: held ? held.held : null, runs: runs.size });
    }
    if (url.pathname === "/v1/hold/release" && req.method === "POST") {
      req.resume();
      const held = [...runs.values()].find((r) => r.held);
      if (!held) return json(404, { error: { message: "no run is held", code: "hold_not_found" } });
      const label = held.held;
      held.resume();
      return json(200, { released: label });
    }
    json(404, {});
  });
  return {
    listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port))),
    close: () =>
      new Promise((r) => {
        for (const h of timers) clearInterval(h);
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

// ---- helpers --------------------------------------------------------------------------------------------
const norm = (s) => String(s || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const git = (args, cwd) =>
  execFileSync("git", ["-c", "user.name=probe", "-c", "user.email=probe@localhost", ...args], { cwd, stdio: "pipe", encoding: "utf8" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  - ${detail}` : ""}`);
  return Boolean(ok);
};

// The console as the page drew it: rows in order, which are thoughts, where the mark is, and what each row says.
const readConsole = (page, thread) =>
  page.evaluate((t) => {
    const card = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
    const out = card?.querySelector("pre.job-out");
    if (!out) return { found: false };
    const rows = [...out.children].map((n) => ({
      kind: n.dataset.lkind || n.className,
      lid: n.dataset.lid || "",
      think: n.classList.contains("jl-think"),
      text: (n.innerText || "").replace(/\s+/g, " ").trim(),
    }));
    const thinks = [...out.querySelectorAll(".jl-think")];
    const first = thinks[0] || null;
    const text = first?.querySelector(".think-text") || null;
    const cs = text ? getComputedStyle(text) : null;
    return {
      found: true,
      rows,
      thinkRows: thinks.length,
      liveMarks: out.querySelectorAll("[data-think-live]").length,
      pane: Boolean(card.querySelector("details.think, .think-body")),
      clip: text
        ? {
            maxHeight: cs.maxHeight,
            clientHeight: text.clientHeight,
            scrollHeight: text.scrollHeight,
            overflowY: cs.overflowY,
            ends: text.textContent.endsWith("...."),
            source: first.dataset.ltext || "",
            drawn: text.textContent,
          }
        : null,
      open: Boolean(first?.classList.contains("is-open")),
      width: { client: out.clientWidth, scroll: out.scrollWidth },
      text: out.textContent.replace(/\s+/g, " ").trim(),
    };
  }, thread);

const occurrences = (haystack, needle) =>
  String(haystack).split(String(needle).replace(/\s+/g, " ").trim()).length - 1;
const order = (rows, pick) => rows.map((r, i) => (pick(r) ? i : -1)).filter((i) => i >= 0);
const why = (s) =>
  s.found
    ? `rows ${s.rows.length} (${s.rows.map((r) => (r.think ? "think" : r.kind)).join(" | ")}), marks ${s.liveMarks}, pane ${s.pane}`
    : "no console";

// ---- the brain control, read as the page draws it ---------------------------------------------------------
// The position it is in, what it says on its face, and the look it carries. The face is the claim that no position
// says a word: `text` must be the one glyph, with no child nodes and no text either side of it.
const readThinkButton = (page, thread) =>
  page.evaluate((t) => {
    const card = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
    const btn = card ? card.querySelector("button.btn-think") : null;
    if (!btn) return { found: false };
    const cs = getComputedStyle(btn);
    return {
      found: true,
      text: btn.textContent,
      glyph: btn.textContent.trim(),
      children: btn.children.length,
      nodes: btn.childNodes.length,
      classes: [...btn.classList],
      title: btn.getAttribute("title"),
      mode: btn.classList.contains("is-auto") ? "auto" : btn.classList.contains("is-on") ? "folded" : "off",
      colour: cs.color,
      border: cs.borderColor,
      background: cs.backgroundColor,
      font: cs.fontFamily,
      box: { w: Math.round(btn.getBoundingClientRect().width), h: Math.round(btn.getBoundingClientRect().height) },
    };
  }, thread);

// Every reasoning row of that card, in the console's order: its lid, whether it is drawn open, and what is clipped.
const readThinkRows = (page, thread) =>
  page.evaluate((t) => {
    const card = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
    const out = card ? card.querySelector("pre.job-out") : null;
    if (!out) return [];
    return [...out.querySelectorAll(".jl-think[data-think-row]")].map((n) => {
      const box = n.querySelector(":scope > .think-text");
      return {
        lid: n.dataset.lid || "",
        open: n.classList.contains("is-open"),
        aria: n.getAttribute("aria-expanded"),
        text: (n.innerText || "").replace(/\s+/g, " ").trim().slice(0, 44),
        drawn: box ? box.textContent.length : 0,
        clipped: Boolean(box) && box.scrollHeight > box.clientHeight + 1,
      };
    });
  }, thread);

// The page's own waits, not fixed sleeps: a row count, a hold, a settled run.
const waitRows = async (page, thread, n, ms = 25_000) => {
  const at = Date.now();
  while (Date.now() - at < ms) {
    const rows = await readThinkRows(page, thread);
    if (rows.length >= n) return rows;
    await sleep(100);
  }
  return readThinkRows(page, thread);
};
const gwHold = async (gwBase) => fetch(`${gwBase}/v1/hold`).then((r) => r.json());
const waitHold = async (gwBase, label, ms = 60_000) => {
  const at = Date.now();
  while (Date.now() - at < ms) {
    const h = await gwHold(gwBase);
    if (h && h.held === label) return true;
    await sleep(100);
  }
  return false;
};
const releaseHold = async (gwBase) =>
  fetch(`${gwBase}/v1/hold/release`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).then((r) => r.json());

// ---- the run --------------------------------------------------------------------------------------------
const main = async () => {
  const pw = loadPlaywright();
  if (!pw) {
    console.log("BROWSER-HALF-NOT-RUN: no playwright on this box (set PANEL_PLAYWRIGHT_ROOT)");
    process.exit(2);
  }
  mkdirSync(OUT, { recursive: true });
  const work = mkdtempSync(path.join(os.tmpdir(), "wtgui-thinking-stream-"));
  const roots = [path.join(work, "rootA")];
  const repo = path.join(roots[0], "proj");
  let sandbox = null;
  let gw = null;
  let browser = null;
  const out = { tree: TREE, checks: results, phases: {}, errors: [], thoughtA: THOUGHT_A, thoughtB: THOUGHT_B, answer: ANSWER };
  try {
    mkdirSync(path.join(repo, "docs"), { recursive: true });
    git(["init", "-q", "-b", "main"], repo);
    writeFileSync(path.join(repo, "docs", "a.md"), "# Title\n\nbody line\n");
    git(["add", "."], repo);
    git(["commit", "-q", "-m", "first"], repo);

    gw = makeGateway();
    const gwPort = await gw.listen();
    sandbox = await startPanel({
      dir: work,
      // Boot the checkout named by --root (a `git archive` of another commit) rather than the one beside this file:
      // without this the base-tree run would quietly measure this tree and report the fix as a failure.
      root: TREE,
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
        apiServer: { url: `http://127.0.0.1:${gwPort}`, key: "probe" },
      },
      env: { API_SERVER_KEY: "" },
    });
    console.log(`panel ${sandbox.base} (${TREE})`);

    const thread = "think-stream";
    const spawn = async () => {
      const r = await fetch(`${sandbox.base}/api/agents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "probe: one stream, thinking and tools", cwd: repo, existing: true, thread }),
      }).then((x) => x.json());
      if (!r || !r.job) throw new Error(`spawn failed: ${JSON.stringify(r).slice(0, 300)}`);
      return r.job.id;
    };

    browser = await pw.chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    // The folded row's own instrument: one sample per PAINTED frame of the first thinking row, so a row that is
    // over its lid for a single frame is counted rather than missed between two polls. It reads the row's drawn
    // height, its box's content height (what the row would paint if the lid were not there), the open state and the
    // number of characters in the box. A frame is "over the lid" when the content the row holds is taller than the
    // four-line lid by more than 1 px - which on the pre-fix tree happens on every card paint and every measurement.
    await ctx.addInitScript(
      ({ thread }) => {
        const lid = (window.__lid = { frames: [], sampling: false, thread });
        const row = () => document.querySelector(`.job[data-thread="${CSS.escape(lid.thread)}"] pre.job-out .jl-think[data-think-row]`);
        lid.measure = () => {
          const r = row();
          if (!r) return null;
          const box = r.querySelector(":scope > .think-text");
          if (!box) return null;
          const cs = getComputedStyle(box);
          const maxH = parseFloat(cs.maxHeight);
          return {
            rowH: r.clientHeight,
            boxH: box.clientHeight,
            boxSH: box.scrollHeight,
            maxH: Number.isFinite(maxH) ? maxH : null,
            open: r.classList.contains("is-open"),
            aria: r.getAttribute("aria-expanded"),
            drawn: box.textContent.length,
            dots: box.textContent.endsWith("...."),
          };
        };
        lid.start = () => {
          lid.frames = [];
          const tick = () => {
            const m = lid.measure();
            if (m) lid.frames.push({ t: Math.round(performance.now()), ...m });
            if (lid.sampling) requestAnimationFrame(tick);
          };
          lid.sampling = true;
          requestAnimationFrame(tick);
        };
        lid.stop = () => {
          lid.sampling = false;
          return lid.frames;
        };
        lid.reset = () => {
          lid.frames = [];
        };
        // The reader's press, sampled the same way: one sample per painted frame of the FIRST thinking row while it
        // is open, so a delta or a card rebuild that closed it is counted rather than missed between two polls.
        const opened = (window.__open = { frames: [], sampling: false, thread });
        opened.measure = () => {
          const r = document.querySelectorAll(`.job[data-thread="${CSS.escape(opened.thread)}"] pre.job-out .jl-think[data-think-row]`)[0];
          const box = r?.querySelector(":scope > .think-text");
          if (!r || !box) return null;
          return {
            open: r.classList.contains("is-open"),
            aria: r.getAttribute("aria-expanded"),
            drawn: box.textContent.length,
            boxH: box.clientHeight,
            boxSH: box.scrollHeight,
          };
        };
        opened.start = () => {
          opened.frames = [];
          const tick = () => {
            const m = opened.measure();
            if (m) opened.frames.push({ t: Math.round(performance.now()), ...m });
            if (opened.sampling) requestAnimationFrame(tick);
          };
          opened.sampling = true;
          requestAnimationFrame(tick);
        };
        opened.stop = () => {
          opened.sampling = false;
          return opened.frames;
        };
      },
      { thread },
    );
    const page = await ctx.newPage();
    page.on("pageerror", (e) => out.errors.push(String((e && e.message) || e).slice(0, 240)));
    // The sandbox has no session store. Empty until the settled phase, which answers with the stamps the page recorded.
    let storeBlocks = [];
    await page.route("**/api/thinking**", (route) => route.fulfill({ json: { blocks: storeBlocks, error: null } }));
    await page.goto(sandbox.base, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof state !== "undefined" && state.jobs, null, { timeout: 30_000 });

    const reveal = async () =>
      page.evaluate((p) => {
        const n2 = (s) => String(s || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
        const row = [...state.rows.values()].find((r) => n2(r.path) === p);
        if (!row) return false;
        state.expandedProjects.add(row.project);
        state.expanded.add(`${row.project}::${row.path}`);
        renderAll();
        return true;
      }, norm(repo));

    // The 🧠 must be on for the reasoning rows to be drawn at all.
    await page.evaluate((t) => localStorage.setItem(`wtgui.think.${t}`, "1"), thread);
    await reveal();
    const jobId = await spawn();
    await reveal();
    await page.waitForSelector(`.job[data-thread="${thread}"] pre.job-out`, { timeout: 60_000 });
    // The row's frames are collected from here, before the first delta, so the whole growth of the folded row is
    // sampled and not only the moment a poll happened to look.
    await page.evaluate(() => window.__lid.start());

    // ---- the live mark starts with the first delta ------------------------------------------------------
    const started = Date.now();
    let sawMark = false;
    while (Date.now() - started < 20_000) {
      const s = await readConsole(page, thread);
      if (s.found && s.liveMarks > 0) {
        sawMark = true;
        break;
      }
      if (s.found && s.thinkRows > 0 && s.liveMarks === 0) break;
      await sleep(120);
    }
    check("the still-thinking mark appears in the console while reasoning arrives", sawMark);
    const live = await readConsole(page, thread);
    out.phases.live = live;
    check("the mark is inside the thinking row, not a separate pane", live.found && live.liveMarks === 1 && live.thinkRows === 1, why(live));

    // ---- a press opens the live row, and it stays open while the thought grows --------------------------
    // The reader's press is the ONLY writer of `is-open`; a delta or a state frame must not close it (nor open a row
    // they left folded, which the frame case below measures). One press here, one sample per painted frame through
    // the next deltas and a card rebuild forced in the middle, then the press again to fold it for that case.
    const thinkBox = `.job[data-thread="${thread}"] .jl-think .think-text`;
    await page.click(thinkBox);
    await page.evaluate(() => window.__open.start());
    await sleep(600);
    await page.evaluate((t) => {
      const el = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
      if (el) delete el.dataset.sig; // a signature is the card's own reason to repaint; a caller may not fake one
      renderConversation(t);
    }, thread);
    await sleep(600);
    const openFrames = await page.evaluate(() => window.__open.stop());
    const openStats = {
      frames: openFrames.length,
      closed: openFrames.filter((f) => !f.open || f.aria !== "true").length,
      first: openFrames.length ? openFrames[0].drawn : null,
      last: openFrames.length ? openFrames[openFrames.length - 1].drawn : null,
      peak: openFrames.length ? Math.max(...openFrames.map((f) => f.drawn)) : null,
      peakBox: openFrames.length ? Math.max(...openFrames.map((f) => f.boxSH)) : null,
    };
    out.phases.openGrowth = openStats;
    check(
      "a press opens the live row, and it stays open while the thought grows through a card rebuild",
      openStats.frames > 1 && openStats.closed === 0 && openStats.peak > openStats.first,
      JSON.stringify(openStats),
    );
    // Fold it again: the frame case below is about a row the reader left folded. Its frames before this point were
    // the open row's, so the folded sampler starts from here.
    await page.click(thinkBox);
    await page.evaluate(() => window.__lid.reset());

    // ---- it stops at the first tool, and the call is drawn after the thought ------------------------------
    const stop = Date.now();
    let atTool = null;
    while (Date.now() - stop < 25_000) {
      const s = await readConsole(page, thread);
      const groupAt = order(s.rows, (r) => !r.think && /tgrp/.test(r.kind))[0];
      if (groupAt != null && groupAt >= 0) {
        atTool = s;
        break;
      }
      await sleep(120);
    }
    out.phases.atTool = atTool;
    check("a tool call is drawn in the same stream", Boolean(atTool), atTool ? why(atTool) : "no tool group");
    check("the mark stops at the first tool", Boolean(atTool) && atTool.liveMarks === 0, atTool ? `marks ${atTool.liveMarks}` : "no tool group");
    const thinkAt = order(atTool?.rows || [], (r) => r.think)[0];
    const groupAt = order(atTool?.rows || [], (r) => !r.think && /tgrp/.test(r.kind))[0];
    check("the thought is above the call it led to", thinkAt != null && groupAt != null && thinkAt < groupAt, `think ${thinkAt}, group ${groupAt}`);

    // ---- the next thought after the result is a NEW row ---------------------------------------------------
    const second = Date.now();
    let two = null;
    while (Date.now() - second < 25_000) {
      const s = await readConsole(page, thread);
      if (s.thinkRows >= 2) {
        two = s;
        break;
      }
      await sleep(120);
    }
    out.phases.twoThoughts = two;
    check("reasoning that resumes after a call starts a NEW row", Boolean(two) && two.thinkRows === 2, two ? why(two) : "one thought only");
    const thoughtRows = (two?.rows || []).filter((r) => r.think).map((r) => r.text);
    check(
      "the first row keeps the first thought and the second row carries the second",
      thoughtRows.length === 2 && thoughtRows[0].includes("First, read the fixture") && thoughtRows[1].includes("The read came back"),
      JSON.stringify(thoughtRows.map((t) => t.slice(0, 48))),
    );
    const firstGroup = order(two?.rows || [], (r) => !r.think && /tgrp/.test(r.kind))[0];
    const secondThink = order(two?.rows || [], (r) => r.think)[1];
    check("the new thought is drawn below the call it followed", secondThink != null && firstGroup != null && secondThink > firstGroup, `group ${firstGroup}, think ${secondThink}`);

    // ---- one copy of each thought, and no pane -------------------------------------------------------------
    check("no separate brain pane on the card", Boolean(two) && two.pane === false);
    check(
      "each thought is drawn exactly once",
      occurrences(two?.text || "", "First, read the fixture") === 1 && occurrences(two?.text || "", "The read came back") === 1,
      `first ${occurrences(two?.text || "", "First, read the fixture")}, second ${occurrences(two?.text || "", "The read came back")}`,
    );

    // ---- dim, minimized, and a press opens it --------------------------------------------------------------
    // A minimized row draws its first section (here: the whole long first paragraph, so the four-line lid cuts it)
    // and marks the cut with four dots; the source is still the whole thought on data-ltext (queue row #292).
    check(
      "the thinking row draws its first section inside the four-line lid, marked with the four dots",
      Boolean(two?.clip) && two.clip.overflowY === "hidden" && two.clip.ends === true && two.clip.source === THOUGHT_A && two.clip.clientHeight <= parseFloat(two.clip.maxHeight) + 1,
      two?.clip ? JSON.stringify({ ends: two.clip.ends, source: two.clip.source === THOUGHT_A, clientHeight: two.clip.clientHeight, maxHeight: two.clip.maxHeight }) : "no row",
    );
    check("the row's clip is finite at the console's leading", Boolean(two?.clip) && /px$/.test(two.clip.maxHeight) && parseFloat(two.clip.maxHeight) > 0, two?.clip ? two.clip.maxHeight : "no row");
    // ---- the folded row never paints past its lid ---------------------------------------------------------
    // The reader's bug: a FOLDED thinking row flashes the whole thought and re-folds on the reasoning events. The
    // invariant is about what the row PAINTS at every frame the stream drew, not about what a poll happens to catch:
    // the row's drawn height and the content its box holds are both inside the four-line lid, and the row never gains
    // is-open on its own. `boxSH` is the content height of the box, i.e. what the row would paint if the lid were not
    // there, so a box holding the whole section - the measuring write, or a card rebuild that drew the source text -
    // counts as over the lid even though the CSS clip holds the row itself at four lines.
    const lidStats = (frames) => {
      const lids = frames.map((f) => f.maxH).filter((n) => Number.isFinite(n) && n > 0);
      const lid = lids.length ? Math.min(...lids) : null;
      const over = lid == null ? [] : frames.filter((f) => f.boxSH > lid + 1);
      const tall = lid == null ? [] : frames.filter((f) => f.rowH > lid + 1);
      const opened = frames.filter((f) => f.open || f.aria === "true");
      return {
        lid,
        frames: frames.length,
        overLid: over.length,
        tall: tall.length,
        opened: opened.length,
        peakContent: frames.length ? Math.max(...frames.map((f) => f.boxSH)) : null,
        peakRow: frames.length ? Math.max(...frames.map((f) => f.rowH)) : null,
        peakDrawn: frames.length ? Math.max(...frames.map((f) => f.drawn)) : null,
        firstOver: over[0] ? { boxSH: over[0].boxSH, boxH: over[0].boxH, drawn: over[0].drawn, dots: over[0].dots, maxH: over[0].maxH } : null,
      };
    };
    // The row reaches its lid while the thought is still arriving - the moment the reader's report is about - and a
    // card rebuild is forced THERE, in the middle of the stream: a rebuild is how the row is drawn again from its
    // source text whenever the page is handed a new version of the card, which is once per state frame of a live turn.
    const lidAt = Date.now();
    let reached = null;
    while (Date.now() - lidAt < 25_000) {
      const s = await readConsole(page, thread);
      const m = await page.evaluate(() => window.__lid.measure());
      if (s.thinkRows > 0 && s.liveMarks === 0) break;
      if (m && m.maxH && m.rowH >= m.maxH - 1 && s.liveMarks > 0) {
        reached = m;
        break;
      }
      await sleep(60);
    }
    out.phases.lidReached = reached;
    check("the live row reaches its four-line lid while the thought is still arriving", Boolean(reached), JSON.stringify(reached));
    await page.evaluate((t) => {
      const el = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
      if (el) delete el.dataset.sig; // a signature is the card's own reason to repaint; a caller may not fake one
      renderConversation(t);
    }, thread);
    await sleep(700);
    const liveLid = lidStats(await page.evaluate(() => window.__lid.stop()));
    out.phases.liveLid = liveLid;
    out.folded = liveLid;
    check(
      "no frame painted the folded row past its lid, across the stream and the card rebuild in it",
      liveLid.frames > 0 && liveLid.overLid === 0 && liveLid.tall === 0 && liveLid.opened === 0,
      JSON.stringify(liveLid),
    );
    if (liveLid.overLid) await page.screenshot({ path: path.join(OUT, "folded-row-over-lid.png") }).catch(() => {});

    await page.click(`.job[data-thread="${thread}"] .jl-think .think-text`);
    const opened = await readConsole(page, thread);
    out.phases.opened = opened;
    check("a press on the row opens the whole thought in place", opened.open === true && opened.clip && opened.clip.drawn === opened.clip.source && !opened.clip.drawn.endsWith("...."), `open ${opened.open}, same ${opened.clip ? opened.clip.drawn === opened.clip.source : false}`);

    // ---- the brain control: ONE press, three positions, on THIS card --------------------------------------------
    // The reader's four answers (queue row 1306), measured on the card that is streaming. The turn is HELD at the
    // point the script reached, so a thought that arrives "after the press" arrives because this gate let it in.
    const gwBase = `http://127.0.0.1:${gwPort}`;
    const captures = [];
    // The board's card is WIDER than the 1400 px window the rest of this gate measures at (its console reports 1440 px
    // at any viewport), and the brain control sits at the head's right edge: at 1400 the head's controls fall outside
    // the frame and the capture would be missing the very control this phase is about. The phase takes a wider window
    // so the card fits whole, and puts the measuring viewport back when it is done.
    await page.setViewportSize({ width: 1660, height: 1100 });
    await sleep(400);
    // A picture of the card the presses are on, cut to its head and console: the button and the rows in ONE frame,
    // which is what every claim here is about.
    const shootCard = async (name) => {
      const box = await page.evaluate((t) => {
        const card = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
        if (!card) return null;
        const head = card.querySelector(".job-head") || card;
        // Both axes: `nearest` on the inline axis scrolls the column to reveal the head's RIGHT edge and takes the
        // card's left edge (and the start of every row) off the frame, which is what the first draft of this capture
        // did. `start` aligns the card's own left edge with its scroller and the whole card then fits the wider window.
        head.scrollIntoView({ block: "start", inline: "start" });
        const c = card.getBoundingClientRect();
        const a = head.getBoundingClientRect();
        const out = card.querySelector("pre.job-out");
        const b = out ? out.getBoundingClientRect() : a;
        const top = Math.max(0, Math.min(a.top, b.top) - 8);
        const bottom = Math.min(window.innerHeight - 6, Math.max(a.bottom, b.bottom) + 8);
        const left = Math.max(0, Math.min(c.left, a.left, b.left) - 8);
        const right = Math.min(window.innerWidth, Math.max(c.right, a.right, b.right) + 8);
        return {
          clip: { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) },
          card: { left: Math.round(c.left), right: Math.round(c.right), width: Math.round(c.width), height: Math.round(c.height) },
          window: { w: window.innerWidth, h: window.innerHeight },
          actions: (() => {
            const act = card.querySelector(".job-actions");
            if (!act) return null;
            const r = act.getBoundingClientRect();
            return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) };
          })(),
        };
      }, thread);
      if (!box) return null;
      await sleep(160);
      const file = path.join(OUT, `${name}.png`);
      await page.screenshot({ path: file, clip: box.clip }).catch((e) => out.errors.push(`capture ${name}: ${e.message}`));
      const shot = { name, file, ...box };
      captures.push(shot);
      return shot;
    };
    // The control at native scale: the face of the button is the whole question in the fourth answer, and a card-wide
    // picture is too small to answer it by eye.
    const shootActions = async (name) => {
      const box = await page.evaluate((t) => {
        const card = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
        const act = card ? card.querySelector(".job-actions") : null;
        if (!act) return null;
        act.scrollIntoView({ block: "nearest" });
        const r = act.getBoundingClientRect();
        return { x: Math.max(0, Math.round(r.left - 12)), y: Math.max(0, Math.round(r.top - 10)), width: Math.round(r.width + 24), height: Math.round(r.height + 20) };
      }, thread);
      if (!box) return null;
      await sleep(80);
      const file = path.join(OUT, `${name}.png`);
      await page.screenshot({ path: file, clip: box }).catch((e) => out.errors.push(`capture ${name}: ${e.message}`));
      const shot = { name, file, box };
      captures.push(shot);
      return shot;
    };
    const pressButton = async () => {
      await page.click(`.job[data-thread="${thread}"] button.btn-think`);
      await sleep(300); // one repaint per press, the same task as the write
      return readThinkButton(page, thread);
    };
    const faceOnly = (b) => b.found && b.text === b.glyph && b.children === 0 && b.nodes === 1;

    // The row the gate opened in the phase above is folded again, so the card is back to the state a reader meets it in.
    await page.click(`.job[data-thread="${thread}"] .jl-think .think-text`);
    await sleep(200);
    const heldB = await waitHold(gwBase, "after-b");
    check("the scripted turn is standing at its first hold, so the press has a moment the gate chose", heldB, JSON.stringify(await gwHold(gwBase)));
    const before = await readThinkRows(page, thread);
    check("two thoughts are on the card before the press, both folded", before.length === 2 && before.every((r) => !r.open), JSON.stringify(before.map((r) => ({ lid: r.lid, open: r.open }))));

    // POSITION 1 of 3: folded. What the two-state switch has always drawn, and the position the reader starts in.
    const bFolded = await readThinkButton(page, thread);
    out.phases.buttonFolded = bFolded;
    check("the button stands on the folded position with no words on its face", bFolded.found && bFolded.mode === "folded" && faceOnly(bFolded), JSON.stringify({ mode: bFolded.mode, text: bFolded.text, nodes: bFolded.nodes }));
    check("folded says it shows the reasoning folded and a press opens new ones as they arrive", bFolded.title === TITLE_FOLDED, bFolded.title || "no title");
    await shootCard("1-folded-card");
    await shootActions("1-folded-button");

    // POSITION 2 of 3: the press. The thoughts already on the card must not move.
    const bAuto = await pressButton();
    out.phases.buttonAuto = bAuto;
    check("one press takes folded to the third position, and it is drawn differently", bAuto.mode === "auto" && bAuto.classes.includes("is-auto") && bAuto.colour !== bFolded.colour, JSON.stringify({ mode: bAuto.mode, colour: bAuto.colour, folded: bFolded.colour }));
    check("auto says new thoughts open as they arrive and a press turns it off", bAuto.title === TITLE_AUTO, bAuto.title || "no title");
    check("the third position carries no words on its face either", faceOnly(bAuto), JSON.stringify({ text: bAuto.text, nodes: bAuto.nodes }));
    const afterPress = await readThinkRows(page, thread);
    check("the press opens none of the thoughts already on the card", afterPress.length === 2 && afterPress.every((r) => !r.open), JSON.stringify(afterPress.map((r) => ({ lid: r.lid, open: r.open }))));
    await shootCard("2-auto-nothing-new");
    await shootActions("2-auto-button");

    // The thought that arrives AFTER the press: the gate lets the turn go on, and the next reasoning row must open on
    // its own while the older rows stay folded in the SAME capture.
    const rel1 = await releaseHold(gwBase);
    check("the turn was released from its first hold", rel1 && rel1.released === "after-b", JSON.stringify(rel1));
    const three = await waitRows(page, thread, 3);
    out.phases.autoArrival = three;
    check("a thought that arrives after the press opens by itself", three.length === 3 && three[2].open === true && three[2].aria === "true", JSON.stringify(three.map((r) => ({ lid: r.lid, open: r.open, aria: r.aria }))));
    check("and the thoughts that were already on the card stay folded beside it", three.length === 3 && !three[0].open && !three[1].open, JSON.stringify(three.map((r) => ({ lid: r.lid, open: r.open }))));
    await shootCard("3-auto-new-thought-open-older-folded");

    // The reader's own press on a row, in the third position: it closes by hand, and the position does not drop.
    const heldC = await waitHold(gwBase, "after-c");
    check("the turn is standing at its second hold with the new thought still open", heldC && (await readThinkRows(page, thread))[2].open === true, JSON.stringify(await gwHold(gwBase)));
    const lidC = three[2].lid;
    await page.click(`.job[data-thread="${thread}"] .jl-think[data-lid="${lidC}"] .think-text`);
    await sleep(250);
    const collapsed = await readThinkRows(page, thread);
    const bStillAuto = await readThinkButton(page, thread);
    out.phases.handCollapsed = { rows: collapsed, button: bStillAuto };
    check("a press on the newest thought still closes it by hand", collapsed.length === 3 && collapsed[2].open === false, JSON.stringify(collapsed.map((r) => ({ lid: r.lid, open: r.open }))));
    check("and the position does not drop: only that row is shut", bStillAuto.mode === "auto", bStillAuto.mode);
    await shootCard("4-hand-collapsed-newest");

    // ...and it stays shut while the NEXT thought opens, which is the fourth answer's whole sentence.
    const rel2 = await releaseHold(gwBase);
    check("the turn was released from its second hold", rel2 && rel2.released === "after-c", JSON.stringify(rel2));
    const four = await waitRows(page, thread, 4);
    out.phases.afterCollapse = four;
    check(
      "the next thought opens, and the row the reader closed stays shut",
      four.length === 4 && four[3].open === true && four[2].open === false && !four[0].open && !four[1].open,
      JSON.stringify(four.map((r) => ({ lid: r.lid, open: r.open }))),
    );
    await shootCard("5-next-thought-open-collapsed-stays-shut");

    // POSITION 3 of 3: off. One press from the third position, and no reasoning row is drawn at all.
    const bOff = await pressButton();
    const none = await readThinkRows(page, thread);
    out.phases.buttonOff = bOff;
    check("the third press turns it off, and no reasoning row is drawn", bOff.mode === "off" && none.length === 0, JSON.stringify({ mode: bOff.mode, rows: none.length }));
    check("off says what showing the reasoning would do", bOff.title === TITLE_OFF, bOff.title || "no title");
    check("off carries no words on its face", faceOnly(bOff), JSON.stringify({ text: bOff.text, nodes: bOff.nodes, box: bOff.box }));
    await shootCard("6-off-card");
    await shootActions("6-off-button");

    // ...and the walk wraps: a fourth press is folded again, with every row drawn shut once more, which is where the
    // settled read below expects the card to be.
    const bBack = await pressButton();
    const back = await waitRows(page, thread, 4);
    check("a fourth press comes back round to folded, every row drawn shut again", bBack.mode === "folded" && back.length === 4 && back.every((r) => !r.open), JSON.stringify({ mode: bBack.mode, rows: back.length, open: back.filter((r) => r.open).length }));
    await shootCard("7-folded-again");
    out.phases.captures = captures;
    // Back to the window the rest of this gate measures at (the narrow phase below sets its own).
    await page.setViewportSize({ width: 1400, height: 1000 });
    await sleep(250);

    // The turn is let go of its last hold: the settled read below needs it finished.
    const rel3 = await releaseHold(gwBase);
    check("the turn was released from its last hold", rel3 && rel3.released === "after-d", JSON.stringify(rel3));

    // ---- the settled read: store blocks replace the previews, once each -------------------------------------
    // Wait for the run to settle in the page.
    const settleAt = Date.now();
    let stateOf = null;
    while (Date.now() - settleAt < 40_000) {
      stateOf = await page.evaluate((id) => {
        const j = state.jobs.get(id);
        return j ? { status: j.status, endedAt: j.endedAt } : null;
      }, jobId);
      if (stateOf && stateOf.status && !["running", "starting", "waiting", "waiting_for_approval", "queued"].includes(stateOf.status)) break;
      await sleep(200);
    }
    check("the run settled in the page", Boolean(stateOf) && ["done", "completed", "failed", "cancelled", "interrupted"].includes(stateOf.status), JSON.stringify(stateOf));

    // The store's own stamps: an assistant message is written 10-110 ms BEFORE the call it made, so each block is
    // placed by the line it led to. The page recorded those line stamps; answer the settled read with them. There are
    // FOUR thoughts now, one before each of the three calls and the last one before the answer, which is the order the
    // stream drew them in.
    const stamps = await page.evaluate((id) => {
      const lines = jobLines(id).filter((l) => l && !l.preview);
      return lines.map((l) => ({ kind: l.kind, at: Number(l.at) || 0, text: String(l.text || "").slice(0, 40) }));
    }, jobId);
    const toolLines = stamps.filter((l) => l.kind === "tool");
    const textLine = stamps.find((l) => l.kind === "text");
    const answerAt = Math.max(2, (textLine?.at || Date.now()) - 40);
    const beforeCall = (i) => Math.max(1, ((toolLines[i] || {}).at || answerAt + 3 * i) - 40);
    storeBlocks = [
      { at: beforeCall(0), text: THOUGHT_A },
      { at: beforeCall(1), text: THOUGHT_B },
      { at: beforeCall(2), text: THOUGHT_C },
      { at: Math.max(1, answerAt - 1), text: THOUGHT_D },
    ];
    out.phases.storeBlocks = storeBlocks;
    out.phases.lineStamps = stamps;
    out.phases.toolLines = toolLines.length;
    // Drive the shipped settled read directly (the sweep would do it within 500 ms; this makes the moment exact).
    await page.evaluate(async (id) => {
      const turn = state.jobs.get(id);
      if (turn) await loadThinking(turn);
    }, jobId);
    await sleep(500);
    const settled = await readConsole(page, thread);
    out.phases.settled = settled;
    check("the settled console keeps exactly four thinking rows", settled.thinkRows === 4, why(settled));
    check(
      "the live previews are gone, so no thought is drawn twice",
      settled.liveMarks === 0 &&
        occurrences(settled.text, "First, read the fixture") === 1 &&
        occurrences(settled.text, THOUGHT_B) === 1 &&
        occurrences(settled.text, THOUGHT_C) === 1 &&
        occurrences(settled.text, THOUGHT_D) === 1,
      `marks ${settled.liveMarks}, A ${occurrences(settled.text, "First, read the fixture")}, B ${occurrences(settled.text, THOUGHT_B)}, C ${occurrences(settled.text, THOUGHT_C)}, D ${occurrences(settled.text, THOUGHT_D)}`,
    );
    const settledThink = order(settled.rows, (r) => r.think);
    const settledGroup = order(settled.rows, (r) => !r.think && /tgrp/.test(r.kind))[0];
    const settledText = settled.rows.findIndex((r) => r.text.includes(ANSWER));
    check(
      "settled order is block, that message's tools, the next block, and the answer last",
      settledThink.length === 4 &&
        settledThink[0] < settledThink[1] && settledThink[1] < settledThink[2] && settledThink[2] < settledThink[3] &&
        settledGroup != null && settledThink[0] < settledGroup && settledGroup < settledThink[3] && settledThink[3] < settledText,
      `think ${settledThink.join(",")}, groups ${order(settled.rows, (r) => !r.think && /tgrp/.test(r.kind)).join(",")}, answer at ${settledText}`,
    );

    // ---- a reload of the settled turn reproduces it ----------------------------------------------------------
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof state !== "undefined" && state.jobs, null, { timeout: 30_000 });
    const revealReady = async () => {
      const t0 = Date.now();
      while (Date.now() - t0 < 30_000) {
        const there = await page.evaluate((t) => Boolean(document.querySelector(`.job[data-thread="${CSS.escape(t)}"] pre.job-out`)), thread);
        if (there) return true;
        await reveal();
        await sleep(300);
      }
      return false;
    };
    const arrived = await revealReady();
    if (!arrived) {
      const diag = await page.evaluate((id) => ({
        jobs: state.jobs.size,
        hasJob: state.jobs.has(id),
        threads: [...new Set([...state.jobs.values()].map((j) => j.thread))].slice(0, 10),
        cards: [...document.querySelectorAll(".job[data-thread]")].map((n) => n.dataset.thread).slice(0, 10),
      }), jobId);
      out.phases.reloadDiagnostics = diag;
    }
    check("the settled turn is on the page after a reload", arrived, arrived ? "card drawn" : JSON.stringify(out.phases.reloadDiagnostics));
    await page.waitForSelector(`.job[data-thread="${thread}"] pre.job-out`, { timeout: arrived ? 5_000 : 1 }).catch(() => {});
    const reloadAt = Date.now();
    let reloaded = null;
    while (Date.now() - reloadAt < 25_000) {
      const s = await readConsole(page, thread);
      if (s.thinkRows === 4) {
        reloaded = s;
        break;
      }
      await sleep(200);
    }
    out.phases.reloaded = reloaded;
    check("a settled reload reproduces all four thoughts", Boolean(reloaded) && reloaded.thinkRows === 4, reloaded ? why(reloaded) : "none drawn");
    check(
      "…with one copy of each and no mark",
      Boolean(reloaded) &&
        reloaded.liveMarks === 0 &&
        occurrences(reloaded.text, "First, read the fixture") === 1 &&
        occurrences(reloaded.text, THOUGHT_B) === 1 &&
        occurrences(reloaded.text, THOUGHT_C) === 1 &&
        occurrences(reloaded.text, THOUGHT_D) === 1,
      reloaded
        ? `marks ${reloaded.liveMarks}, A ${occurrences(reloaded.text, "First, read the fixture")}, B ${occurrences(reloaded.text, THOUGHT_B)}, C ${occurrences(reloaded.text, THOUGHT_C)}, D ${occurrences(reloaded.text, THOUGHT_D)}`
        : "none drawn",
    );

    // ---- the narrow dock: the console is still readable ------------------------------------------------------
    await page.setViewportSize({ width: 460, height: 900 });
    await sleep(400);
    const narrow = await readConsole(page, thread);
    out.phases.narrow = narrow;
    check("the console is readable at a 460 px viewport", narrow.found && narrow.width.client > 120 && narrow.width.scroll <= narrow.width.client + 2, JSON.stringify(narrow.width));
    await page.screenshot({ path: path.join(OUT, "narrow-console.png") }).catch(() => {});
    await page.setViewportSize({ width: 1400, height: 1000 });
    await page.screenshot({ path: path.join(OUT, "settled-console.png") }).catch(() => {});

    if (out.errors.length) check("the page threw nothing", false, out.errors.join(" | "));
    else check("the page threw nothing", true);
  } catch (e) {
    check(`the run completed: ${String((e && e.message) || e).slice(0, 240)}`, false);
  } finally {
    try {
      await browser?.close();
    } catch {
      /* ignore */
    }
    try {
      await sandbox?.stop();
    } catch {
      /* ignore */
    }
    try {
      await gw?.close();
    } catch {
      /* ignore */
    }
    try {
      writeFileSync(path.join(OUT, "results.json"), JSON.stringify(out, null, 2));
    } catch {
      /* ignore */
    }
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed - ${path.join(OUT, "results.json")}`);
  process.exit(failed ? 1 : 0);
};

main();
