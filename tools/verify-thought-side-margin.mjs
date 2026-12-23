#!/usr/bin/env node
// HARNESS: LIVE GATE
//
// The reasoning rows' side margin, measured on the page: floored at the console's text column, capped at the room the
// row has, and centred in the room that is left (queue rows 1461 and 1466).
//
//   node tools/verify-thought-side-margin.mjs                              # this checkout, label "run"
//   node tools/verify-thought-side-margin.mjs --tree <dir> --label before --out <dir>
//   node tools/verify-thought-side-margin.mjs --tree <dir> --label after  --out <dir>
//
// WHAT THIS PINS. Settings > Display > "Thought side margin" is an ABSOLUTE inset counted from the console's box edge.
// The console's box spends --con-side as its padding, so the row's own margin is the difference between the two, and
// row 1308 wrote that difference straight into margin-left/margin-right with NO FLOOR: every setting under the
// console's own margin computed a NEGATIVE margin, and the reasoning slid out over the console's left padding. The
// rule is clamped now, at both ends:
//
//   (1) FLOOR - the computed margin is never below 0, so the row's box can never sit left of the console's text
//       column, whatever the setting holds and whatever the console's own margin is at the time;
//   (2) CEILING - the margin is never more than the room the row has: its own 92px copy reservation and 24 characters
//       of reasoning stay, so a large number on a narrow console cannot squeeze the thought to nothing;
//   (3) the DEFAULT is still the property-less follow-the-console state that draws the 0px the row has always had,
//       and the 68ch measure and upright face of row 1389 are untouched by any of it.
//
// ROW 1466 ADDS THE CENTRING, and this gate measures the two things it added. The 68ch block is a READING COLUMN
// centred in the room the row has, so on a console wide enough for the measure the two gutters either side of it are
// equal - it used to hug the left edge with the whole leftover on the right - and on a console too narrow for the
// measure the block still fills the row: the cap must never bite, clip or scroll. The row's 92px live-mark
// reservation fades to nothing once the ROW has room for the measure plus that clearance at both sides, which is
// what makes the wide gutters equal; a row the ceiling has squeezed keeps the reservation in full, and every reading
// prints the reservation it computed, so the fade is measured and not assumed.
//
// A BASE BUILD IS EXPECTED TO FAIL THE FLOOR CHECKS. Point --tree at a `git archive` of a3893cc4 (row 1308's rule) and
// the minimum state reads margin -10px with the row's left edge 10px LEFT of the console's text column - the reader's
// screenshot - while the default and the large state pass. Point it at 6c0faf0e (row 1461's landing, the build this
// row inherited) and the floor, the ceiling, the measure and the narrow console all pass while the four WIDE gutter
// checks fail: that build hugs the left edge. The pair of ledgers and the captures are the evidence the report quotes.
//
// ROW 1475 ADDS THE WIDTH, and this gate measures it as a THIRD axis beside the two above. The block's measure is
// Settings > Display > "Thought width" (40..140 ch, default 68), drawn through --con-thought-measure, which replaced
// BOTH of the sheet's hard-coded 68ch uses: the block's max-width and the row's 92px live-mark reservation/ceiling
// arithmetic. So every MEASURE state is read on every console width and prints the computed max-width, the block's
// pixel width, both gutters and the block's scrollWidth against its clientWidth, and the checks are the ones the dial
// promises:
//
//   (a) the computed measure IS the number set (within one character of the row's own face), and the block is
//       min(measure, the row's room) - a cap that never overflows and never lies about the number;
//   (b) where the measure FITS, the block is centred with equal gutters; where it does not, it FILLS the row's room,
//       and neither the block nor the console scrolls sideways (the 140ch capture on the 378px console is that pair
//       of claims at the far end of the dial);
//   (c) the DEFAULT is the property-less state and it draws exactly what an explicit 68ch draws - which is the proof
//       that nobody's current view moves until they touch the dial;
//   (d) the reservation/ceiling math FOLLOWS the measure: on the 900px console 40ch leaves the row room and the
//       reservation fades to 0, while 140ch no longer fits and the reservation stands at its 92px - the same numbers a
//       hard-coded 68ch would have got wrong in both directions.
//
// WHAT IS DRIVEN. A sandbox panel of its own (tools/panel-testkit.mjs: own PANEL_CONFIG / HERMES_HOME / jobs.json, so
// the reader's store is never touched), a stub Runs API playing one turn over real SSE, and /api/thinking answered by
// this gate with the store's block at settle. The row is read out of the shipped page's DOM: its computed margins, its
// box, the console's own padding edge, and the first character of a line of the console's text beside it.
//
// Exit codes: 0 every check held; 1 one failed; 2 the run could not measure what it claims (no Playwright).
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
const OUT = path.resolve(opt("--out", path.join(os.tmpdir(), "wag", "thought-side-margin")));

const NL = String.fromCharCode(10);
const NL2 = NL + NL;
// About 400 characters, so the row wraps at the 68ch measure and the first line is short enough to see its own edge.
const THOUGHT = Array.from({ length: 6 }, (_, i) => `the thought keeps going so the margin has something to hold (${i + 1})`).join(", ") + ".";
const ANSWER = "The fixture read the file and this line is the console's own text, in the same column.";

// THE CONSOLE'S OWN MARGIN is PINNED to the default 10px for every state, so the two widths are compared against the
// same console margin and the arithmetic the copy states is the arithmetic measured.
const CON_SIDE = 10;
// The three settings the row's proof names, plus a number far above the store's own ceiling (60) as the CEILING probe:
// it is not storable through the route, and the sheet still has to cap it at the room the row has.
const STATES = [
  { name: "min", thought: 0, why: "the floor: a stored 0 from row 1308's range, and the state the reader photographed" },
  { name: "default", thought: null, why: "the property-less default: the row follows the console's text margin" },
  { name: "large", thought: 60, why: "the store's ceiling: 60px, drawn as its difference against the console's 10px" },
  { name: "over", thought: 600, why: "far above the store's ceiling: the room cap has to hold it" },
];
// A NARROW CONSOLE IS THE CONSOLE'S OWN BOX, NARROWED: the board's layout keeps a minimum width, so a viewport resize
// left the console at 1440px (measured, not assumed), and what a narrow pane really narrows is this box. The default
// series leaves the box as the layout draws it. The narrow series pins the box to 380px so the console's own client
// box reads the 378px the row's brief names (the console carries a 1px border on each side), and the reading below
// prints the client width it measured, not the number this file asked for.
// Each series carries what row 1466 makes it PROVE: on a console wide enough for the measure the block is CENTRED
// (equal gutters, and not pinned to the row's left edge), and on a console too narrow for it the block FILLS the row
// (the cap does not bite, nothing clips, nothing scrolls). Row 1475 adds the two CONSOLE WIDTHS its brief names - 1440
// and 900 - as their own pinned boxes beside the layout's own width, so the same measure is read on three widths.
// A pinned box is set to client + 2 (the console carries a 1px border on each side); every reading prints the client
// width it MEASURED, not the number this file asked for.
const WIDTHS = [
  { name: "wide", viewport: { width: 1600, height: 1000 }, box: 1442, centre: true, why: "a 1440px console, pinned" },
  { name: "default", viewport: { width: 1400, height: 1000 }, box: null, centre: true, why: "a default console, as the layout draws it" },
  { name: "mid", viewport: { width: 1400, height: 1000 }, box: 902, centre: true, why: "a 900px console, pinned" },
  { name: "narrow", viewport: { width: 1400, height: 1000 }, box: 380, centre: false, why: "a narrow console: a 378px client box, where the measure cannot fit and the cap must not bite" },
];
// ROW 1475's dial: the three numbers the brief names. 68 is the DEFAULT and is drawn PROPERTY-LESS - that is the state
// everyone is in today - and 40 and 140 are the ends of the range the route stores.
const MEASURES = [
  { ch: 40, value: "40ch", why: "the floor of the setting: a narrow reading column" },
  { ch: 68, value: null, why: "the property-less default: the 68ch the sheet hard-coded" },
  { ch: 140, value: "140ch", why: "the ceiling of the setting: the widest column the dial offers" },
];

const SCRIPT = [
  { event: "reasoning.delta", delta: THOUGHT },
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
      return json(200, { version: "thought-side-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_approval_response: true, run_cwd: true } });
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      req.resume();
      req.on("end", () => {
        posts += 1;
        const id = `run_side_${posts}`;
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
      const PLAN = [{ at: 1200, evt: SCRIPT[0] }, { at: 500, evt: SCRIPT[1] }, { at: 400, evt: SCRIPT[2] }, { at: 400, evt: SCRIPT[3] }, { at: 400, evt: SCRIPT[4] }];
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

// Every reading a state quotes, in ONE evaluate so no repaint can move one of them: the console's box and its padding
// edge (where the console's own text starts), the row's box, its computed margins and its live-mark reservation, the
// TEXT BLOCK's own box and the two gutters that centring is judged on, the first character of the row's text, and the
// first character of a line of the console's own text beside it.
const READ = (thread) => {
  const card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
  const out = card && card.querySelector("pre.job-out");
  const row = out && out.querySelector(".jl-think[data-think-row]");
  if (!row) return null;
  const box = row.querySelector(":scope > .think-text") || row;
  const rs = getComputedStyle(row);
  const os_ = getComputedStyle(out);
  const bs = getComputedStyle(box);
  const outRect = out.getBoundingClientRect();
  const rowRect = row.getBoundingClientRect();
  const boxRect = box.getBoundingClientRect();
  const borderLeft = parseFloat(os_.borderLeftWidth) || 0;
  const borderRight = parseFloat(os_.borderRightWidth) || 0;
  const padLeft = parseFloat(os_.paddingLeft) || 0;
  const padRight = parseFloat(os_.paddingRight) || 0;
  const textEdge = outRect.left + borderLeft + padLeft;
  const rightEdge = outRect.right - borderRight - padRight;
  const padRightRow = parseFloat(rs.paddingRight) || 0;
  const r2 = (n) => Math.round(n * 100) / 100;
  const firstChar = (el) => {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n = walk.nextNode();
    while (n && !n.length) n = walk.nextNode();
    if (!n) return null;
    const r = document.createRange();
    r.setStart(n, 0);
    r.setEnd(n, 1);
    const a = r.getClientRects()[0];
    return a ? Math.round(a.left * 100) / 100 : null;
  };
  // A line of the console's OWN text: the first row that is not the thought, so the two left edges can be compared.
  const other = [...out.querySelectorAll(".jl")].find((el) => el !== row && !el.classList.contains("jl-think") && el.textContent.trim().length);
  return {
    width: out.clientWidth,
    consoleLeft: r2(outRect.left),
    consoleRight: r2(outRect.right),
    textEdge: r2(textEdge),
    rightEdge: r2(rightEdge),
    padLeft,
    padRight,
    rowLeft: r2(rowRect.left),
    rowRight: r2(rowRect.right),
    rowWidth: r2(rowRect.width),
    rowContentWidth: r2(rowRect.width - (parseFloat(rs.paddingLeft) || 0) - padRightRow),
    marginLeft: rs.marginLeft,
    marginRight: rs.marginRight,
    padRightRow: rs.paddingRight,
    inset: rs.getPropertyValue("--con-thought-inset").trim(),
    thoughtVar: rs.getPropertyValue("--con-thought-side").trim(),
    measureVar: rs.getPropertyValue("--con-thought-measure").trim(),
    sideVar: rs.getPropertyValue("--con-side").trim(),
    // ROW 1466's reading: the block's own box, the two gutters it is centred by, and whether it fills the row.
    boxLeft: r2(boxRect.left),
    boxRight: r2(boxRect.right),
    boxWidth: r2(boxRect.width),
    boxGutLeft: r2(boxRect.left - textEdge),
    boxGutRight: r2(rightEdge - boxRect.right),
    boxGutLeftOfRow: r2(boxRect.left - rowRect.left),
    boxGutRightOfRow: r2(rowRect.right - boxRect.right),
    boxScrollWidth: box.scrollWidth,
    boxClientWidth: box.clientWidth,
    rowTextLeft: firstChar(box),
    refTextLeft: other ? firstChar(other) : null,
    refClass: other ? other.className : null,
    parent: row.parentElement ? `${row.parentElement.tagName.toLowerCase()}.${String(row.parentElement.className || "").split(" ").filter(Boolean).join(".")}` : null,
    overflowX: out.scrollWidth > out.clientWidth,
    scrollWidth: out.scrollWidth,
    clientWidth: out.clientWidth,
    measure: bs.maxWidth,
    marginAuto: `${bs.marginLeft}|${bs.marginRight}`,
    chPx: (() => {
      const c = document.createElement("canvas").getContext("2d");
      c.font = `${bs.fontStyle} ${bs.fontWeight} ${bs.fontSize} ${bs.fontFamily}`;
      return Math.round(c.measureText("0").width * 1000) / 1000;
    })(),
    fontStyle: bs.fontStyle,
    consoleText: (out.textContent || "").slice(0, 80),
  };
};

const main = async () => {
  const pw = loadPlaywright();
  if (!pw) {
    console.log("BROWSER-HALF-NOT-RUN: no playwright on this box (set PANEL_PLAYWRIGHT_ROOT)");
    process.exit(2);
  }
  mkdirSync(OUT, { recursive: true });
  const work = mkdtempSync(path.join(os.tmpdir(), "wag-thought-side-"));
  const rootDir = path.join(work, "rootA");
  const repo = path.join(rootDir, "proj");
  let sandbox = null;
  let gw = null;
  let browser = null;
  const out = {
    tree: TREE,
    label: LABEL,
    head: null,
    conSide: CON_SIDE,
    states: STATES.map((s) => s.name),
    widths: WIDTHS.map((w) => w.name),
    measures: MEASURES.map((m) => m.ch),
    checks: results,
    readings: {},
    shots: [],
    errors: [],
  };
  try {
    try {
      out.head = git(["rev-parse", "--short", "HEAD"], TREE).trim();
    } catch {
      out.head = null;
    }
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
    console.log(`panel ${sandbox.base} (${TREE} at ${out.head || "?"})`);

    const thread = "thought-side-proof";
    let store = { blocks: [] };
    browser = await pw.chromium.launch({ headless: true });
    const ctx = await browser.newContext({ viewport: WIDTHS[0].viewport, deviceScaleFactor: 1 });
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
          body: JSON.stringify({ prompt: "probe: the reasoning row's side margin", cwd: p, existing: true, thread: t }),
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

    // Wait for the turn to settle, then draw the thought row from the store: the row the reader photographs is the
    // settled one, and a store-drawn row is stable to the pixel.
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
    store = { blocks: [{ at: Date.now() - 30_000, text: THOUGHT }] };
    await page.evaluate(async (id) => {
      const turn = state.jobs.get(id);
      if (turn) await loadThinking(turn);
    }, jobId);
    const drew = await page.evaluate(
      (t) => Boolean(document.querySelector(`.job[data-thread="${CSS.escape(t)}"] pre.job-out .jl-think[data-think-row]`)),
      thread,
    );
    check("a thought row is drawn in the console, with a line of the console's own text beside it", drew, `run status ${status}`);

    // No capture carries a folder on this machine: the console's first row is the panel's own "workspace <path>" line.
    const redact = () =>
      page.evaluate((t2) => {
        const card = document.querySelector(`.job[data-thread="${CSS.escape(t2)}"]`);
        const box = card && card.querySelector("pre.job-out");
        if (!box) return 0;
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        let n = walker.nextNode();
        let hits = 0;
        const re = /[A-Za-z]:[\\/][^\s]*/g;
        while (n) {
          if (re.test(n.nodeValue)) {
            n.nodeValue = n.nodeValue.replace(re, "<path>");
            hits += 1;
          }
          re.lastIndex = 0;
          n = walker.nextNode();
        }
        for (const el of box.querySelectorAll("[data-ltext]")) {
          const v = el.getAttribute("data-ltext");
          if (v && /[A-Za-z]:[\\/]/.test(v)) {
            el.setAttribute("data-ltext", v.replace(re, "<path>"));
            hits += 1;
          }
        }
        return hits;
      }, thread);

    const setVars = (thought) =>
      page.evaluate(
        ({ side, value }) => {
          const root = document.documentElement;
          root.style.setProperty("--con-side", `${side}px`);
          if (value === null) root.style.removeProperty("--con-thought-side");
          else root.style.setProperty("--con-thought-side", `${value}px`);
          // The WIDTH axis is reset on every side-margin state: the two series are read one after the other and the
          // side-margin checks are about today's 68ch column, not about a number a previous measure state left behind.
          root.style.removeProperty("--con-thought-measure");
        },
        { side: CON_SIDE, value: thought },
      );

    // ROW 1475's one writer: a measure in ch, or `null` for the property-less 68ch default everyone is in today.
    const setMeasure = (value) =>
      page.evaluate((v) => {
        const root = document.documentElement;
        if (v === null) root.style.removeProperty("--con-thought-measure");
        else root.style.setProperty("--con-thought-measure", v);
      }, value);

    const setBox = (px) =>
      page.evaluate(
        ({ thread, width }) => {
          const out = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"] pre.job-out`);
          if (!out) return null;
          out.style.width = width ? `${width}px` : "";
          out.style.maxWidth = width ? `${width}px` : "";
          return out.clientWidth;
        },
        { thread, width: px },
      );

    // Every capture is redacted once, before the first one: see `redact` above.
    out.redacted = await redact();
    console.log(`redacted ${out.redacted} text node(s) carrying a folder on this machine`);

    for (const w of WIDTHS) {
      await page.setViewportSize(w.viewport);
      const boxWidth = await setBox(w.box);
      await sleep(400);
      await reveal();
      await sleep(150);
      for (const s of STATES) {
        await setVars(s.thought);
        await sleep(220);
        const r = await page.evaluate(READ, thread);
        const key = `${w.name}/${s.name}`;
        out.readings[key] = { state: s, width: { ...w, boxWidth }, ...(r || {}) };
        if (!r) {
          check(`${key}: the row and the console were read`, false, "no reading");
          continue;
        }
        // THE CAPTURE IS THE CONSOLE'S OWN BOX, and the panel's "workspace <path>" line is REDACTED first: a committed
        // image must carry no folder on this machine, and the claim is about the row and the console's text column,
        // which the line above them does not help with. (tools/absolute-paths.mjs reads text, not pixels, so this is
        // the harness doing the same scrubbing its own report does.)
        const file = path.join(OUT, `${LABEL}-${w.name}-${s.name}.png`);
        const loc = page.locator(`.job[data-thread="${thread}"] pre.job-out`);
        await loc.scrollIntoViewIfNeeded();
        await sleep(120);
        await redact();
        await loc.screenshot({ path: file });
        out.shots.push({ key, file });
        console.log(`SHOT ${file}`);
        const ml = parseFloat(r.marginLeft);
        const mr = parseFloat(r.marginRight);
        const detail =
          `console ${r.width}px, margin-left ${r.marginLeft}, margin-right ${r.marginRight}, inset ${r.inset}, ` +
          `row ${r.rowLeft}..${r.rowRight} (reservation ${r.padRightRow}), block ${r.boxLeft}..${r.boxRight} = ${r.boxWidth}px, ` +
          `gutters ${r.boxGutLeft} / ${r.boxGutRight}, text edge ${r.textEdge}..${r.rightEdge}`;
        check(`${key}: the computed margin is never negative`, ml >= 0 && mr >= 0, detail);
        check(`${key}: the row's box stays inside the console's text column`, r.rowLeft >= r.textEdge - 0.5 && r.rowRight <= r.rightEdge + 0.5, detail);
        check(`${key}: the row's first character is inside its own box`, r.rowTextLeft != null && r.rowTextLeft >= r.rowLeft - 0.5 && r.rowTextLeft >= r.textEdge - 0.5, detail);
        check(`${key}: the console does not scroll sideways`, !r.overflowX, `scrollWidth ${r.scrollWidth} of clientWidth ${r.clientWidth}`);
        // ROW 1466: the block is a reading column, not a left-aligned run of text. It draws inside the row (no clip,
        // no overflow of its own) and its first character is at the block's own left edge on a console wide enough
        // for the column, whatever the setting is.
        check(
          `${key}: the thought block draws inside the row's box`,
          r.boxLeft >= r.rowLeft - 0.5 && r.boxRight <= r.rowRight - parseFloat(r.padRightRow) + 0.5,
          `block ${r.boxLeft}..${r.boxRight}, row ${r.rowLeft}..${r.rowRight} less its ${r.padRightRow} reservation`,
        );
        check(
          `${key}: the thought block does not clip its own text sideways`,
          r.boxScrollWidth <= r.boxClientWidth + 1,
          `block scrollWidth ${r.boxScrollWidth} of clientWidth ${r.boxClientWidth}`,
        );
        // THE WIDE CONSOLE: equal gutters either side of the column, and the block is nowhere near the row's left
        // edge - the two things the reader asked for. A row squeezed by the ceiling (the 600 probe) has no leftover
        // to centre, so there the check is row 1461's own: the 92px live-mark reservation stands and the column
        // clears it.
        if (w.centre) {
          const reserve = parseFloat(r.padRightRow) || 0;
          if (reserve < 0.5) {
            check(
              `${key}: the block is centred - its left and right gutters are equal`,
              Math.abs(r.boxGutLeft - r.boxGutRight) <= 1.5,
              `gutters ${r.boxGutLeft} / ${r.boxGutRight}px around a ${r.boxWidth}px block`,
            );
          } else {
            check(
              `${key}: a row with no leftover keeps row 1461's reservation, and the column clears it`,
              reserve >= 91.5 && r.boxGutRight >= 91.5 && r.boxGutLeftOfRow <= 0.5,
              `reservation ${r.padRightRow}, clearance ${r.boxGutRight}px, block ${r.boxWidth}px filling the row's content box`,
            );
          }
          const capsAt68 = r.chPx > 0 && Math.abs(r.boxWidth / r.chPx - 68) < 1;
          if (capsAt68) {
            check(
              `${key}: the block is not pinned to the row's left edge`,
              r.boxGutLeftOfRow > 1 && Math.abs(r.boxGutLeftOfRow - r.boxGutRightOfRow) <= 1.5,
              `inside the row: ${r.boxGutLeftOfRow} left, ${r.boxGutRightOfRow} right, block ${r.boxWidth}px`,
            );
          }
        }
        // THE NARROW CONSOLE: the measure cannot fit, so the cap must not bite - the block fills the row's room and
        // reaches both of its edges, which is the full width the reader asked to keep.
        if (!w.centre) {
          check(
            `${key}: the block fills the narrow row - the measure cap does not bite`,
            r.boxWidth >= r.rowContentWidth - 1.5 && r.boxGutLeftOfRow <= 0.5 && r.boxGutRightOfRow - parseFloat(r.padRightRow) <= 0.5,
            `block ${r.boxWidth}px of the row's ${r.rowContentWidth}px of room, ${r.boxGutLeftOfRow} left and ${r.boxGutRightOfRow} right inside the row`,
          );
        }
        if (s.name === "min" || s.name === "default") {
          check(`${key}: the default and the floor both draw ON the console's text column`, Math.abs(ml) < 0.5 && Math.abs(r.rowLeft - r.textEdge) < 0.6, detail);
        }
        if (s.name === "large") {
          check(`${key}: 60px is drawn as its difference against the console's 10px margin, within the room`, ml > 0 && ml <= 50, detail);
        }
        if (s.name === "over") {
          // The room cap: the row keeps its 92px copy reservation and 24 characters, and NOTHING of the 590px it asks
          // for survives past that. The cap is (width - 92 - 24ch) / 2; 24ch is read off the row's own face.
          const chPx = await page.evaluate((t) => {
            const card = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
            const row = card.querySelector("pre.job-out .jl-think[data-think-row]");
            const cs = getComputedStyle(row);
            const c = document.createElement("canvas").getContext("2d");
            c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
            return c.measureText("0").width;
          }, thread);
          const cap = (r.width - 92 - 24 * chPx) / 2;
          check(`${key}: a number far above the store's ceiling is capped at the room the row has`, ml <= Math.max(0, cap) + 1.5, `margin ${r.marginLeft}, cap ${Math.round(cap * 100) / 100}px, 1ch ${Math.round(chPx * 100) / 100}px`);
        }
      }

      // ---- ROW 1475: the WIDTH dial, on this same console, at the three numbers the brief names ------------------
      // The side margin is put back to its property-less default first, so the only thing that moves between these
      // readings is the measure, and every reading prints the four numbers the claim is made of.
      for (const m of MEASURES) {
        await setVars(null);
        await setMeasure(m.value);
        await sleep(220);
        const r = await page.evaluate(READ, thread);
        const key = `${w.name}/w${m.ch}`;
        if (!r) {
          check(`${key}: the row and the console were read`, false, "no reading");
          continue;
        }
        const measurePx = (r.chPx || 0) * m.ch;
        const detail =
          `console ${r.width}px, max-width ${r.measure} (${m.ch}ch of ${r.chPx}px = ${Math.round(measurePx * 100) / 100}px), ` +
          `block ${r.boxWidth}px, gutters ${r.boxGutLeft} / ${r.boxGutRight}, reservation ${r.padRightRow}, ` +
          `block scrollWidth ${r.boxScrollWidth} of clientWidth ${r.boxClientWidth}, console scrollWidth ${r.scrollWidth} of clientWidth ${r.clientWidth}`;
        out.readings[key] = { measure: m, width: { ...w, boxWidth }, ...r };
        // (a) the computed measure IS the number the dial holds, and the block is min(measure, the row's room).
        check(
          `${key}: the computed measure is ${m.ch}ch`,
          r.chPx > 0 && Math.abs(parseFloat(r.measure) - measurePx) <= Math.max(1.5, r.chPx * 0.5),
          detail,
        );
        check(`${key}: the block is min(measure, the row's room)`, Math.abs(r.boxWidth - Math.min(measurePx, r.rowContentWidth)) <= 1.5, detail);
        // (b) nothing clips and nothing scrolls - the far end of the dial on the narrow console is the capture the
        // brief asks for.
        check(`${key}: the block does not clip its own text sideways`, r.boxScrollWidth <= r.boxClientWidth + 1, `block scrollWidth ${r.boxScrollWidth} of clientWidth ${r.boxClientWidth}`);
        check(`${key}: the console does not scroll sideways`, !r.overflowX, `scrollWidth ${r.scrollWidth} of clientWidth ${r.clientWidth}`);
        if (measurePx <= r.rowContentWidth - 1.5) {
          check(
            `${key}: the column fits, so it is centred - equal gutters either side of it`,
            Math.abs(r.boxGutLeft - r.boxGutRight) <= 1.5,
            `gutters ${r.boxGutLeft} / ${r.boxGutRight}px around a ${r.boxWidth}px block`,
          );
        } else {
          check(
            `${key}: the column is wider than the row, so it FILLS the row - nothing clips, nothing scrolls`,
            r.boxWidth >= r.rowContentWidth - 1.5 && r.boxGutLeftOfRow <= 0.5,
            `block ${r.boxWidth}px of the row's ${r.rowContentWidth}px of room`,
          );
        }
        if (m.value === null) {
          check(`${key}: the default writes no property at all`, r.measureVar === "", `--con-thought-measure reads ${JSON.stringify(r.measureVar)}`);
          // ...and (c) the property-less default draws EXACTLY what an explicit 68ch draws. That is the proof that
          // nobody's current view moves until they touch the dial: the sheet's fallback and the reader's 68 are one
          // number. The explicit value is read, compared, and taken back off.
          await setMeasure("68ch");
          await sleep(160);
          const explicit = await page.evaluate(READ, thread);
          await setMeasure(null);
          await sleep(120);
          if (explicit) {
            check(
              `${key}: the default is exactly an explicit 68ch - nobody's view moves`,
              explicit.measure === r.measure && Math.abs(explicit.boxWidth - r.boxWidth) <= 0.5 && Math.abs(explicit.boxGutLeft - r.boxGutLeft) <= 0.5 && Math.abs(explicit.boxGutRight - r.boxGutRight) <= 0.5,
              `default block ${r.boxWidth}px at gutters ${r.boxGutLeft} / ${r.boxGutRight} against explicit 68ch block ${explicit.boxWidth}px at ${explicit.boxGutLeft} / ${explicit.boxGutRight}`,
            );
          } else {
            check(`${key}: the explicit 68ch reading was taken`, false, "no reading");
          }
        } else {
          check(`${key}: the variable reads the number the dial holds`, r.measureVar === m.value, `--con-thought-measure reads ${JSON.stringify(r.measureVar)}`);
        }
        const file = path.join(OUT, `${LABEL}-${w.name}-w${m.ch}.png`);
        const loc = page.locator(`.job[data-thread="${thread}"] pre.job-out`);
        await loc.scrollIntoViewIfNeeded();
        await sleep(120);
        await redact();
        await loc.screenshot({ path: file });
        out.shots.push({ key, file });
        console.log(`SHOT ${file}`);
        console.log(`READ ${key}  ${detail}`);
      }
      await setMeasure(null);
    }

    // (d) THE 92px RESERVATION AND THE CEILING MATH READ THE MEASURE. On the 900px console a 40ch column leaves the
    // row room and the reservation fades to nothing; a 140ch column no longer fits, so it stands at its full 92px -
    // the pair a hard-coded 68ch would have got wrong in both directions.
    const mid40 = out.readings["mid/w40"];
    const mid140 = out.readings["mid/w140"];
    check(
      "the live-mark reservation follows the measure: 0 at 40ch where the row has room, 92 at 140ch where it does not",
      Boolean(mid40 && mid140) && parseFloat(mid40.padRightRow) < 0.5 && parseFloat(mid140.padRightRow) >= 91.5,
      mid40 && mid140
        ? `900px console: reservation ${mid40.padRightRow} at 40ch and ${mid140.padRightRow} at 140ch`
        : "the mid series was not read",
    );

    // Row 1389's two deliberate properties are NOT this row's business and must be exactly what they were: the default
    // measure is still 68 characters, and the row is still upright. Row 1475 only puts the number behind a variable.
    const last = out.readings[`${WIDTHS[0].name}/default`];
    const chars = last.chPx ? parseFloat(last.measure) / last.chPx : null;
    check(
      "the default measure is still 68 characters",
      chars != null && Math.abs(chars - 68) < 1,
      `max-width ${last.measure} of ${last.chPx}px per character = ${chars == null ? "?" : Math.round(chars * 10) / 10} characters`,
    );
    check("the default leaves the width variable unset", last.measureVar === "", `--con-thought-measure reads ${JSON.stringify(last.measureVar)}`);
    check("row 1389's upright face is untouched", last.fontStyle === "normal", `font-style ${last.fontStyle}`);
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
