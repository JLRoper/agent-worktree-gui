#!/usr/bin/env node
// The reasoning row stops looking like a document: upright, measured at 68 characters, one step quieter (row 1389).
//
//   node tools/verify-think-row-quiet.mjs                          # this checkout, label "run"
//   node tools/verify-think-row-quiet.mjs --tree <dir> --label before --out <dir>
//   node tools/verify-think-row-quiet.mjs --tree <dir> --label after  --out <dir>
//
// WHAT THIS PINS. The reader chose this change himself: the reasoning row rendered the model's thinking verbatim in
// an italic mono face, the hardest thing on the pane to read at length. Three declarations moved and nothing else:
//
//   (1) .jl-think is UPRIGHT - long italic in a mono face was the legibility defect, and the row is read at length;
//   (2) .jl-think .think-text is capped at 68ch, so a long thought wraps earlier instead of running the console's
//       whole width and reading like a justified document;
//   (3) the colour is one step quieter in the same violet family (#9c94b4), so thinking stops competing with the
//       reply beside it - and var(--think-color) is still the fallback, so a reader's own setting still wins.
//
// ...while every behaviour the row already had is checked unchanged, on BOTH builds: the four-row lid still cuts at
// four lines and from the TOP, the live dot is up while the thought streams and gone after the turn, the hover still
// tints the row, the 92px copy reservation is intact, a press opens the row in place (aria-expanded follows), a second
// press folds it back to four, the role/tab stop are unchanged, and "use defaults" removes the property.
//
// WHAT IS DRIVEN. A sandbox panel of its own (tools/panel-testkit.mjs: own PANEL_CONFIG / HERMES_HOME / jobs.json, so
// the reader's store is never touched), a stub Runs API playing one turn over REAL SSE, and /api/thinking answered by
// this gate with the store's block at settle. The rows are read from the shipped page's DOM and its computed styles,
// and the clamped/open figures are element screenshots of the console the reader is looking at.
//
// A BASE BUILD IS EXPECTED TO FAIL THE THREE FACE CHECKS. Point --tree at a `git archive` of the base commit and the
// run is the control: upright/measure/colour read red there while every behaviour check stays green. The pair of
// ledgers (--out/<label>.json) and the four PNGs are the evidence a report quotes.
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
const TREE = path.resolve(opt("--tree", path.resolve(HERE, "..")));
const LABEL = opt("--label", "run");
const OUT = path.resolve(opt("--out", path.join(os.tmpdir(), "wag", "think-row-quiet")));

const NL = String.fromCharCode(10);
const NL2 = NL + NL;
const DOTS = "....";
// One paragraph, no blank line, long enough to overrun four lines at 68 characters: about 970 characters, which is 16
// lines at the capped measure and 5 at the console's full width.
const THOUGHT = Array.from({ length: 14 }, (_, i) =>
  `the thought keeps going so the measure has something to wrap at (${i + 1})`,
).join(", ") + ".";
const ANSWER = "The fixture read the file and the row is above this line.";

const SCRIPT = [
  { event: "reasoning.delta", delta: THOUGHT },
  // A pause follows: the live row stays on screen until the next tool call, so the clamped and open states are read
  // while the turn is still running and the live mark is up.
  { event: "tool.started", tool: "read_file", preview: "docs/a.md" },
  { event: "tool.completed", tool: "read_file", duration: 0.2, preview: "# Title" + NL2 + "body line" + NL },
  { event: "message.delta", delta: NL2 + ANSWER },
  { event: "run.completed", output: ANSWER, usage: { total_tokens: 1200, input_tokens: 900, output_tokens: 300 } },
];

function makeGateway() {
  const runs = new Map();
  let posts = 0;
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const json = (code, body) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    if (url.pathname === "/v1/capabilities") {
      return json(200, { version: "think-row-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true, run_cwd: true } });
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      req.resume();
      req.on("end", () => {
        posts += 1;
        const id = `run_row_${posts}`;
        runs.set(id, { id, done: false });
        json(200, { run_id: id, status: "running" });
      });
      return;
    }
    const one = /^\/v1\/runs\/([^/]+)$/.exec(url.pathname);
    if (one && req.method === "GET") {
      const rec = runs.get(one[1]);
      if (!rec) return json(404, { error: { message: "Run not found", code: "run_not_found" } });
      return json(200, { run_id: rec.id, status: rec.done ? "completed" : "running", output: rec.done ? ANSWER : "", usage: { total_tokens: 1200, input_tokens: 900, output_tokens: 300 } });
    }
    const ev = /^\/v1\/runs\/([^/]+)\/events$/.exec(url.pathname);
    if (ev && req.method === "GET") {
      const rec = runs.get(ev[1]);
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": open" + NL2);
      if (!rec) return res.end();
      let seq = 0;
      // One delta, then a long pause, then the rest: the row is measured between them. The first delta waits long
      // enough for the page's own event stream to be subscribed (an event written before that is lost, not replayed).
      const PLAN = [{ at: 1500, evt: SCRIPT[0] }, { at: 18000, evt: SCRIPT[1] }, { at: 1200, evt: SCRIPT[2] }, { at: 600, evt: SCRIPT[3] }, { at: 400, evt: SCRIPT[4] }];
      let i = 0;
      const tick = () => {
        if (i >= PLAN.length) return;
        const step = PLAN[i++];
        const evt = step.evt;
        if (evt.event === "run.completed") rec.done = true;
        res.write(`id: ${seq}${NL}data: ${JSON.stringify({ ...evt, run_id: rec.id, seq: seq++, timestamp: Date.now() / 1000 })}${NL2}`);
        if (rec.done) return setTimeout(() => res.end(), 300);
        setTimeout(tick, step.at);
      };
      const timer = setTimeout(tick, 60);
      req.on("close", () => clearTimeout(timer));
      return;
    }
    json(404, {});
  });
  return {
    listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port))),
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}

const norm = (s) => String(s || "").split(String.fromCharCode(92)).join("/").toLowerCase();
const git = (args, cwd) => execFileSync("git", ["-c", "user.name=probe", "-c", "user.email=probe@localhost", ...args], { cwd, stdio: "pipe", encoding: "utf8" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  - ${detail}` : ""}`);
};

// Every reading the report quotes, in one evaluate so no repaint can move one of them.
const READ = (thread) => {
  const card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
  const out = card && card.querySelector("pre.job-out");
  const row = out && out.querySelector(".jl-think[data-think-row]");
  if (!row) return null;
  const box = row.querySelector(":scope > .think-text") || row;
  const cs = getComputedStyle(box);
  const rs = getComputedStyle(row);
  // The width of one character in the box's own face: the cap is written in `ch`, so the character count is the
  // claim's own unit and a pixel count is not.
  const chCanvas = document.createElement("canvas");
  const ctx = chCanvas.getContext("2d");
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const chPx = ctx.measureText("0").width;
  const r = document.createRange();
  r.selectNodeContents(box);
  const tops = [...new Set([...r.getClientRects()].map((x) => Math.round(x.top)))];
  let firstLine = null;
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const first = walk.nextNode();
  if (first && first.length) {
    const rr = document.createRange();
    rr.setStart(first, 0);
    rr.setEnd(first, 1);
    const a = rr.getClientRects()[0];
    const b = box.getBoundingClientRect();
    if (a) firstLine = Math.round(a.top - b.top);
  }
  return {
    open: row.classList.contains("is-open"),
    role: row.getAttribute("role"),
    tab: row.getAttribute("tabindex"),
    aria: row.getAttribute("aria-expanded"),
    text: box.textContent,
    dots: Boolean(box.querySelector(":scope > .think-more")),
    textLen: box.textContent.length,
    fontStyle: cs.fontStyle,
    color: rs.color,
    boxColor: cs.color,
    fontSize: cs.fontSize,
    lineHeightPx: parseFloat(cs.lineHeight),
    maxHeight: cs.maxHeight,
    maxWidth: cs.maxWidth,
    clientWidth: box.clientWidth,
    scrollWidth: box.scrollWidth,
    clientHeight: box.clientHeight,
    scrollHeight: box.scrollHeight,
    lines: tops.length,
    firstLine,
    chPx: Math.round(chPx * 1000) / 1000,
    chars: chPx ? Math.round((box.clientWidth / chPx) * 10) / 10 : null,
    rowWidth: row.clientWidth,
    consoleWidth: out.clientWidth,
    rowPaddingRight: rs.paddingRight,
    rowHoverBg: rs.backgroundColor,
    live: Boolean(out.querySelector(".think-live")),
    liveDot: Boolean(out.querySelector(".think-dot")),
    picker: (document.getElementById("think-color") || {}).value || null,
    rootVar: getComputedStyle(document.documentElement).getPropertyValue("--think-color").trim(),
    source: row.dataset.ltext || "",
  };
};

const main = async () => {
  const pw = loadPlaywright();
  if (!pw) {
    console.log("BROWSER-HALF-NOT-RUN: no playwright on this box (set PANEL_PLAYWRIGHT_ROOT)");
    process.exit(2);
  }
  mkdirSync(OUT, { recursive: true });
  const work = mkdtempSync(path.join(os.tmpdir(), "wag-think-row-"));
  const rootDir = path.join(work, "rootA");
  const repo = path.join(rootDir, "proj");
  let sandbox = null;
  let gw = null;
  let browser = null;
  const out = { tree: TREE, label: LABEL, checks: results, thought: THOUGHT, phases: {}, errors: [] };
  try {
    mkdirSync(path.join(repo, "docs"), { recursive: true });
    git(["init", "-q", "-b", "main"], repo);
    writeFileSync(path.join(repo, "docs", "a.md"), "# Title" + NL2 + "body line" + NL);
    git(["add", "."], repo);
    git(["commit", "-q", "-m", "first"], repo);

    gw = makeGateway();
    const gwPort = await gw.listen();
    sandbox = await startPanel({
      dir: work,
      root: TREE,
      config: {
        scanRoots: [rootDir],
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

    const thread = "think-row-proof";
    let store = { blocks: [] };
    browser = await pw.chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => out.errors.push(String((e && e.message) || e).slice(0, 240)));
    await page.route("**/api/thinking**", (route) => route.fulfill({ json: { blocks: store.blocks, error: null } }));
    await page.goto(sandbox.base, { waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof state !== "undefined" && state.jobs, null, { timeout: 30_000 });

    const reveal = async () =>
      page.evaluate((p) => {
        const n2 = (s) => String(s || "").split(String.fromCharCode(92)).join("/").replace(/\/+$/, "").toLowerCase();
        const row = [...state.rows.values()].find((r) => n2(r.path) === p);
        if (!row) return false;
        state.expandedProjects.add(row.project);
        state.expanded.add(`${row.project}::${row.path}`);
        renderAll();
        return true;
      }, norm(repo));

    await page.evaluate((t) => localStorage.setItem(`wtgui.think.${t}`, "1"), thread);
    await reveal();
    const jobId = await page.evaluate(
      async ({ p, t }) => {
        const r = await fetch("/api/agents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: "probe: the reasoning row's face and measure", cwd: p, existing: true, thread: t }),
        }).then((x) => x.json());
        if (!r || !r.job) throw new Error(`spawn failed: ${JSON.stringify(r).slice(0, 300)}`);
        return r.job.id;
      },
      { p: repo, t: thread },
    );
    await reveal();
    const cardAt = Date.now();
    while (Date.now() - cardAt < 20_000) {
      const n = await page.evaluate((t) => document.querySelectorAll(`.job[data-thread="${CSS.escape(t)}"]`).length, thread);
      if (n) break;
      await reveal();
      await sleep(400);
    }
    await page.waitForSelector(`.job[data-thread="${thread}"] pre.job-out`, { timeout: 60_000 });
    const waitFor = async (fn, ms = 25_000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const v = await fn();
        if (v) return v;
        await sleep(80);
      }
      return null;
    };

    // ---- the clamped row, live ---------------------------------------------------------------------------------
    const folded = await waitFor(async () => {
      const r = await page.evaluate(READ, thread);
      return r && !r.open && r.dots && r.live ? r : null;
    });
    out.phases.clamped = folded;
    if (!folded) {
      out.phases.debug = await page.evaluate((t) => {
        const card = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
        const box = card && card.querySelector("pre.job-out");
        return {
          card: Boolean(card),
          out: Boolean(box),
          rows: box ? [...box.querySelectorAll(".jl-think")].map((r) => ({ open: r.classList.contains("is-open"), len: String(r.dataset.ltext || "").length, text: (r.textContent || "").slice(0, 60) })) : null,
          jobs: [...state.jobs.values()].map((j) => ({ id: j.id, thread: j.thread, status: j.status, lines: (j.lines || []).length })),
          html: box ? box.innerHTML.slice(0, 600) : null,
        };
      }, thread);
      throw new Error(`the folded live row never appeared: ${JSON.stringify(out.phases.debug).slice(0, 900)}`);
    }
    check("the four-row lid cuts (a folded row shows four lines)", folded.lines === 4, `lines ${folded.lines}, height ${folded.clientHeight}px, line ${folded.lineHeightPx}px`);
    check("the lid is a bottom clip from the thought's first line", folded.firstLine != null && Math.abs(folded.firstLine) <= 2 && folded.text.endsWith(DOTS), `first char at ${folded.firstLine}px, ends ${JSON.stringify(folded.text.slice(-8))}`);
    check("the live dot is up while the thought streams", folded.live && folded.liveDot, `think-live ${folded.live}, dot ${folded.liveDot}`);
    check("the row is UPRIGHT (no italic)", folded.fontStyle === "normal", `font-style ${folded.fontStyle}`);
    check("the measure is capped at about 68 characters", folded.chars != null && folded.chars <= 68.6 && folded.chars >= 55, `${folded.chars} chars of ${folded.chPx}px, box ${folded.clientWidth}px of console ${folded.consoleWidth}px`);
    check("the colour is the quieter violet (#9c94b4) at the default", folded.color === "rgb(156, 148, 180)", `row colour ${folded.color}`);
    check("the row still reserves its copy affordance (92px)", folded.rowPaddingRight === "92px", `padding-right ${folded.rowPaddingRight}`);

    const shot = async (name) => {
      const loc = page.locator(`.job[data-thread="${thread}"] pre.job-out`);
      await loc.scrollIntoViewIfNeeded();
      await sleep(180);
      const file = path.join(OUT, `${LABEL}-${name}.png`);
      await loc.screenshot({ path: file });
      out.phases[name === "clamped" ? "shotClamped" : "shotOpen"] = file;
      console.log(`SHOT ${file}`);
    };
    await shot("clamped");

    // ---- the hover ----------------------------------------------------------------------------------------------
    const beforeHover = folded.rowHoverBg;
    const rowSel = `.job[data-thread="${thread}"] .jl-think[data-think-row]`;
    await page.hover(rowSel);
    await sleep(120);
    const hoverBg = await page.evaluate((sel) => getComputedStyle(document.querySelector(sel)).backgroundColor, rowSel);
    out.phases.hover = { before: beforeHover, after: hoverBg };
    check("the hover still tints the row", hoverBg !== beforeHover, `${beforeHover} -> ${hoverBg}`);

    // ---- the press opens it -------------------------------------------------------------------------------------
    await page.click(`${rowSel} .think-text`);
    const open = await waitFor(async () => {
      const r = await page.evaluate(READ, thread);
      return r && r.open ? r : null;
    }, 6_000);
    out.phases.open = open;
    check("a press opens the row in place", Boolean(open) && open.open && open.maxHeight === "none", open ? `open ${open.open}, max-height ${open.maxHeight}` : "no open row");
    check("the open row shows the whole thought with no dots", Boolean(open) && !open.dots && open.text === THOUGHT, open ? `len ${open.textLen} of ${THOUGHT.length}, dots ${open.dots}` : "no open row");
    check("the open row keeps the same measure, face and colour", Boolean(open) && open.chars <= 68.6 && open.fontStyle === "normal" && open.color === folded.color, open ? `${open.chars} chars, ${open.fontStyle}, ${open.color}` : "no open row");
    await shot("open");

    await page.click(`${rowSel} .think-text`);
    const refolded = await waitFor(async () => {
      const r = await page.evaluate(READ, thread);
      return r && !r.open && r.lines === 4 ? r : null;
    }, 6_000);
    out.phases.refolded = refolded;
    check("a second press folds it back to four lines", Boolean(refolded) && refolded.lines === 4, refolded ? `lines ${refolded.lines}` : "not folded");

    // ---- a reader-set --think-color still wins ------------------------------------------------------------------
    const viaReader = await page.evaluate(() => {
      if (typeof applyTextStyle !== "function") return { ok: false, why: "applyTextStyle is not a page function" };
      applyTextStyle("think", { save: true, color: "#33cc99" });
      return { ok: true };
    });
    await sleep(150);
    const reader = await page.evaluate(READ, thread);
    out.phases.reader = { viaReader, row: reader };
    check("a reader-set --think-color still applies", viaReader.ok && reader.color === "rgb(51, 204, 153)", reader ? `row colour ${reader.color}, var ${JSON.stringify(reader.rootVar)}` : "no row");
    const reset = await page.evaluate(() => {
      if (typeof resetTextStyle !== "function") return { ok: false };
      resetTextStyle("think");
      return { ok: true, picker: (document.getElementById("think-color") || {}).value || null };
    });
    await sleep(150);
    const back = await page.evaluate(READ, thread);
    out.phases.reset = { reset, row: back };
    check("use defaults removes the property and the row returns to its own colour", reset.ok && back.color === folded.color && back.rootVar === "", back ? `row colour ${back.color}, var ${JSON.stringify(back.rootVar)}` : "no row");
    check("the picker shows the default the row really draws", reset.picker === "#9c94b4", `picker ${reset.picker}`);

    // ---- the settled read: the store's block, same face, live mark gone ----------------------------------------
    const settleAt = Date.now();
    let status = null;
    while (Date.now() - settleAt < 40_000) {
      status = await page.evaluate((id) => {
        const j = state.jobs.get(id);
        return j ? j.status : null;
      }, jobId);
      if (status && !["running", "starting", "waiting", "waiting_for_approval", "queued"].includes(status)) break;
      await sleep(200);
    }
    out.phases.status = status;
    store = { blocks: [{ at: Date.now() - 30_000, text: THOUGHT }] };
    await page.evaluate(async (id) => {
      const turn = state.jobs.get(id);
      if (turn) await loadThinking(turn);
    }, jobId);
    const settled = await waitFor(async () => {
      const r = await page.evaluate(READ, thread);
      return r && !r.live ? r : null;
    }, 20_000);
    out.phases.settled = settled;
    check("after the turn the live dot is gone", Boolean(settled) && !settled.live, settled ? `live ${settled.live}` : "no settled row");
    check("the settled row keeps the same face, measure and colour", Boolean(settled) && settled.fontStyle === "normal" && settled.chars <= 68.6 && settled.color === folded.color && settled.lines === 4, settled ? `${settled.fontStyle}, ${settled.chars} chars, ${settled.color}, ${settled.lines} lines` : "no settled row");
    check("the row is still the same control: role button, tab stop, aria-expanded follows the press", Boolean(settled) && settled.role === "button" && settled.tab === "0" && settled.aria === "false" && folded.aria === "false" && Boolean(open) && open.aria === "true", settled ? `role ${settled.role}, tabindex ${settled.tab}, aria ${folded.aria}->${open ? open.aria : "?"}->${settled.aria}` : "no settled row");

    check("the page threw nothing", out.errors.length === 0, out.errors.join(" | "));
  } catch (e) {
    check(`the run completed: ${String((e && e.message) || e).slice(0, 240)}`, false);
  } finally {
    try { await browser?.close(); } catch { /* ignore */ }
    try { await sandbox?.stop(); } catch { /* ignore */ }
    try { await gw?.close(); } catch { /* ignore */ }
    try { writeFileSync(path.join(OUT, `${LABEL}.json`), JSON.stringify(out, null, 2)); } catch { /* ignore */ }
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`${NL}${results.length - failed}/${results.length} checks passed - ${path.join(OUT, `${LABEL}.json`)}`);
  process.exit(failed ? 1 : 0);
};

main();
