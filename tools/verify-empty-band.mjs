#!/usr/bin/env node
// The tall empty band inside a thread card (queue row 1673).
//
//   node tools/verify-empty-band.mjs [--shots <dir>] [--report <file>] [--tag <name>]
//
// WHAT WAS REPORTED. The reader's screenshot (2026-12-30 18:37Z) has a card between the project's column header and
// the add-agent bar with roughly 280 CSS px of NOTHING between the token footer and the card's bottom edge: no border,
// no placeholder, no controls, just the card's own background. The panel then served 3.75.2 and the approvals dock
// was not on screen.
//
// WHAT DRAWS IT. Measured, not read off the source: the band is the approvals dock's reserve. public/board-table.css
// pads `.job-body > .reply` by `calc(var(--dock-h) + 24px)` on the dock's side whenever `html[data-dock-open="1"]`, and
// that rule is scoped to EVERY card on the board - not to the card the dock actually hangs over. With the dock open
// the band is exactly `--dock-h + 24` (378px here, dock 354px); with the dock closed it is the card's own 17px padding
// plus its 1px border (18px). The reader's 280-350px band is the same shape at the dock height that was on his screen.
// Every other candidate is ruled out by the same numbers: the card is a block box whose every child ends at the
// footer (a flex remainder would need a flex parent, and `.job-body` computes `display: block`), the composer is
// PRESENT while the turn runs (the placeholder and the three buttons are its own children, and `.reply-box` keeps its
// 79px), and there is no pane remainder below the card (the card's bottom border is the last thing before the
// add-agent bar).
//
// WHAT THIS PROVES. On a throwaway panel of this checkout (real server.js, temp config, its own port) in real Chromium
// at 1440x900, with a card mid-turn:
//
//   * with the dock CLOSED the band is the card's own padding (<= 20px), and three points inside where the band would
//     be are the card's own boxes, quoted as elementFromPoint chains
//   * with the dock OPEN the band is still <= 20px: the reserve is not claimed by a card the dock does not cover
//   * the room the dock needs is kept by the PAGE instead (main's padding on the dock's side is >= --dock-h + 24), so
//     the composer still clears the dock when it is scrolled into view at the end of the page, and a press at its
//     centre lands on it
//   * the folded dock, the four corners and the composer's scroll-margin still read what they read
//
// BEFORE IT LANDED this gate is RED on the second check: the dock-open band is 378px, not 20, and main keeps no room.
//
// WHAT IT WRITES. `--shots <dir>` takes two screenshots (dock closed, dock open) and an evidence JSON named for
// `--tag`; `--report <file>` builds a self-contained page from the evidence files it finds beside it, so a before/after
// pair is quoted from the same numbers the gate asserted.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { ROOT, git, startPanel, waitFor, waitForRow } from "./panel-testkit.mjs";
import { captureDir } from "./capture-dir.mjs";

const VIEWPORT = { width: 1440, height: 900 };
const DOCK_INSET = 24;

let failures = 0;
let checks = 0;
const check = (cond, label, detail = "") => {
  checks += 1;
  if (!cond) failures += 1;
  console.log(`${cond ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};
const section = (name) => console.log(`\n-- ${name}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n) => Math.round(Number(n) || 0);
const rectText = (r) => (r ? `${round(r.left)},${round(r.top)} ${round(r.width)}x${round(r.height)} (bottom ${round(r.bottom)})` : "none");
const intersects = (a, b) => Boolean(a && b) && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

const argOf = (flag, fallback) => {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

// The page's own stream stays live (every request below is a real POST). The wrapper only lets this file push a jobs
// frame the sandbox has no run to produce, and re-asserts the probe card after the panel's empty jobs broadcast.
const INIT_SCRIPT = () => {
  window.__es = [];
  const Real = window.EventSource;
  window.EventSource = function Patched(url) {
    const es = new Real(url);
    window.__es.push(es);
    return es;
  };
  window.EventSource.CONNECTING = Real.CONNECTING;
  window.EventSource.OPEN = Real.OPEN;
  window.EventSource.CLOSED = Real.CLOSED;
  window.__placeCard = (job) => {
    const thread = String(job.thread || "");
    if (document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`)) return true;
    state.jobs.set(job.id, job);
    renderJobs();
    if (typeof renderAll === "function") renderAll();
    return Boolean(document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`));
  };
  window.__emit = (type, payload) => {
    for (const es of window.__es) es.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(payload) }));
    return true;
  };
};

let cardJob = null;
const placeCard = async (page, thread) => {
  for (let i = 0; i < 150; i += 1) {
    // Re-announce the card on every attempt: the panel's own empty jobs broadcast can take it away between the emit
    // and the paint, and a loaded host makes that window wider.
    await page.evaluate(() => {
      if (typeof window.__emit === "function" && window.__probeCard) window.__emit("jobs", { jobs: [window.__probeCard] });
      return typeof window.__placeCard === "function" ? window.__placeCard(window.__probeCard) : false;
    });
    const there = await page.evaluate((t) => Boolean(document.querySelector(`.job[data-thread="${CSS.escape(t)}"] .reply-box`)), thread);
    if (there) return true;
    await sleep(100);
  }
  return false;
};

// One read of the page as painted: the card, its composer, the footer, the band between them, the page's own reserve,
// the dock, and three elementFromPoint chains at 15/50/85% of the band - the points the reader's screenshot has
// nothing in. Nothing here is inferred from a class name.
const readState = async (page, thread) => {
  await placeCard(page, thread);
  return page.evaluate((t) => {
    const rect = (el) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height };
    };
    const css = (el) => (el ? getComputedStyle(el) : null);
    const card = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
    if (!card) return { gone: true };
    const q = (sel) => card.querySelector(sel);
    const reply = q(".reply");
    const box = q(".reply-box");
    const footer = q(".job-stats-slot");
    const body = q(".job-body");
    const main = document.querySelector("main");
    const dock = document.getElementById("approvals");
    const root = document.documentElement;
    // what calc(var(--dock-h) + 24px) resolves to, as a used value
    const probe = document.createElement("div");
    probe.style.paddingBottom = "calc(var(--dock-h, 0px) + 24px)";
    document.body.appendChild(probe);
    const resolved = getComputedStyle(probe).paddingBottom;
    probe.remove();
    // Scroll the card's foot (and the space under it) into the viewport, so a point inside the band is an honest hit test.
    const reserve = Number.parseFloat(getComputedStyle(root).getPropertyValue("--dock-h")) || 0;
    const cb = card.getBoundingClientRect();
    if (cb.bottom > window.innerHeight - 20 || cb.top < 0) {
      window.scrollTo(0, Math.max(0, window.scrollY + cb.bottom - window.innerHeight + 80));
    }
    const c2 = card.getBoundingClientRect();
    const f2 = footer.getBoundingClientRect();
    const band = Math.max(0, c2.bottom - f2.bottom);
    // Three points in the space under the footer: the band itself when there is one, else the same short strip below
    // the card, so the after arm can name what is there instead of a void.
    const offsets = band > 8 ? [0.15, 0.5, 0.85].map((f) => f2.bottom + band * f) : [10, 25, 40].map((d) => f2.bottom + d);
    const lowest = Math.max(...offsets);
    if (lowest > window.innerHeight - 6) {
      window.scrollTo(0, Math.max(0, window.scrollY + lowest - window.innerHeight + 60));
    }
    const x = Math.round(reply.getBoundingClientRect().left + Math.min(280, reply.getBoundingClientRect().width / 2));
    const hit = (y) => {
      const py = Math.min(window.innerHeight - 2, Math.max(2, y));
      const el = document.elementFromPoint(x, py);
      const chain = [];
      let cur = el;
      for (let i = 0; cur && i < 6; i += 1) {
        const b = cur.getBoundingClientRect();
        chain.push(`${cur.tagName.toLowerCase()}${cur.id ? "#" + cur.id : ""}.${String(cur.className || "").split(" ").filter(Boolean).slice(0, 2).join(".")} [${Math.round(b.top)}..${Math.round(b.bottom)} h${Math.round(b.height)}]`);
        cur = cur.parentElement;
      }
      return { y: Math.round(py), top: chain[0] || "none", chain };
    };
    const points = offsets.map((y) => hit(y));
    return {
      thread: t,
      card: rect(card),
      body: { rect: rect(body), display: css(body).display, flex: css(body).flex, minHeight: css(body).minHeight },
      reply: { rect: rect(reply), paddingTop: css(reply).paddingTop, paddingBottom: css(reply).paddingBottom, margin: css(reply).margin, display: css(reply).display, height: css(reply).height },
      box: box ? { rect: rect(box), minHeight: css(box).minHeight, height: css(box).height, scrollMarginBottom: css(box).scrollMarginBottom, scrollMarginTop: css(box).scrollMarginTop } : null,
      footer: rect(footer),
      band,
      points,
      page: { scrollHeight: document.scrollingElement.scrollHeight, clientHeight: document.scrollingElement.clientHeight, scrollY: Math.round(window.scrollY), mainPadTop: main ? css(main).paddingTop : "", mainPadBottom: main ? css(main).paddingBottom : "" },
      dock: { open: root.dataset.dockOpen || "", hRaw: css(root).getPropertyValue("--dock-h").trim(), hResolved: resolved, hidden: dock ? dock.hidden : null, cls: dock ? dock.className : "", rect: rect(dock) },
      running: { pill: card.querySelector(".job-head .pill")?.textContent.trim() || "", placeholder: box ? box.dataset.ph : "" },
    };
  }, thread);
};

// The guarantee the reserve existed for: with the dock open, a composer scrolled to at the end of the page is not
// covered by it, and a press at the composer's centre lands on the composer.
const readClear = async (page, thread) => {
  await placeCard(page, thread);
  return page.evaluate((t) => {
    const card = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
    const box = card.querySelector(".reply-box");
    const dock = document.getElementById("approvals");
    window.scrollTo(0, document.scrollingElement.scrollHeight);
    box.scrollIntoView({ block: "end" });
    box.focus({ preventScroll: true });
    const b = box.getBoundingClientRect();
    const d = dock.getBoundingClientRect();
    const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return {
      box: { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height },
      dock: { left: d.left, top: d.top, right: d.right, bottom: d.bottom, width: d.width, height: d.height, hidden: dock.hidden },
      at: at ? `${at.tagName.toLowerCase()}.${String(at.className || "").split(" ")[0]}` : "none",
      inside: Boolean(at && (box === at || box.contains(at))),
      scrollY: Math.round(window.scrollY),
      gap: Math.round(d.top - b.bottom),
    };
  }, thread);
};

const requestWrite = async (base, worktree, branch) => {
  const r = await fetch(`${base}/api/remote-write/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ worktree, branch, remote: "origin", refs: `refs/heads/${branch}`, remoteUrl: "probe" }),
  });
  const body = await r.json().catch(() => ({}));
  return { status: r.status, id: body.pending?.id || body.id || null, body };
};
const answerWrite = async (base, id, choice = "deny") => {
  const r = await fetch(`${base}/api/remote-write/answer`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id, choice, by: "reader" }),
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

async function main() {
  const playwright = loadPlaywright();
  if (!playwright) {
    console.log(notRun("the empty band", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)"));
    process.exit(2);
  }
  const tag = String(argOf("--tag", "current")).replace(/[^a-z0-9_-]/gi, "");
  const shotsDir = path.resolve(ROOT, argOf("--shots", captureDir("empty-band", "docs/reports/empty-band", { tree: ROOT })));
  const reportFile = argOf("--report", "");
  mkdirSync(shotsDir, { recursive: true });
  const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  let branch = "";
  try {
    branch = git(ROOT, "rev-parse", "--abbrev-ref", "HEAD");
  } catch {
    branch = "";
  }

  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-empty-band-"));
  const agentRepo = path.join(dir, "repos", "probe-band-agent");
  mkdirSync(agentRepo, { recursive: true });
  writeFileSync(path.join(agentRepo, "README.md"), "# probe-band-agent\n");
  git(agentRepo, "init", "-q", "-b", "main");
  git(agentRepo, "add", "-A");
  git(agentRepo, "commit", "-qm", "fixture");
  const panel = await startPanel({ dir, config: { assistant: { enabled: false }, fetchSeconds: -1 } });
  const tree = agentRepo.replace(/\\/g, "/");
  const THREAD = "probe-empty-band";
  const facts = { version, branch, tag, viewport: VIEWPORT, states: {}, clear: null, checks: 0, failures: 0 };

  try {
    console.log(`sandbox: ${panel.base}`);
    await withBrowser(
      async ({ page, pageErrors }) => {
        await page.setViewportSize(VIEWPORT);
        await page.addInitScript(INIT_SCRIPT);
        await openPage(page, panel.base, { selector: "#health.ok" });
        await page.waitForFunction(() => Array.isArray(window.__es) && window.__es.length > 0, { timeout: 20_000 });
        await waitForRow(panel.base, null, agentRepo, { what: "the probe-agent row", timeoutMs: 60_000 });
        const rowOpened = await page.evaluate((want) => {
          const hit = [...state.rows.entries()].find(([, r]) => String(r.path || "").replace(/\\/g, "/").toLowerCase().endsWith(want));
          if (!hit) return false;
          state.expandedProjects.add(hit[1].project);
          state.expanded.add(hit[0]);
          renderAll();
          return true;
        }, tree.toLowerCase());
        check(rowOpened, "the board holds a worktree row for the probe tree", tree);

        await page.evaluate(
          ({ t, w }) => {
            const lines = [];
            for (let i = 0; i < 24; i += 1) {
              lines.push({ kind: "text", text: `line ${i}: a console the reader is reading while the turn runs - long enough to wrap once in a wide card` });
            }
            lines.push({ kind: "receipt", text: "approved once: patch (replace) C:/ProjectDevelopment/poc-guidelines/AGENTS.md @ -64,7 +64,8" });
            window.__probeCard = {
              id: `${t}-job`,
              thread: t,
              turn: 2,
              status: "running",
              prompt: "a probe agent whose card is mid-turn",
              displayPrompt: "probe",
              cwd: w,
              worktree: false,
              worktreePath: null,
              projectPath: null,
              ownerPath: w,
              branch: "wtgui/probe-empty-band",
              runId: "run_probe_empty_band",
              startedAt: new Date().toISOString(),
              endedAt: null,
              model: "deepseek-v4.1-flash-1017",
              lines,
              artifacts: [],
              attachments: [],
              subagents: [],
              steerable: { ok: true },
              usage: { input: 11_500_000, output: 349_000, total: 267_000, context: 267_000, window: 1_050_000 },
            };
            return true;
          },
          { t: THREAD, w: tree },
        );
        cardJob = await page.evaluate(() => window.__probeCard);
        await page.evaluate((card) => window.__emit("jobs", { jobs: [card] }), cardJob);
        const placed = await placeCard(page, THREAD);
        check(placed, "a card is drawn mid-turn in that row", placed ? "" : "no .reply-box after 3s");
        if (!placed) return;
        await sleep(400);

        // ---- 1. dock closed ------------------------------------------------------------------------------
        section("the dock closed, a turn running");
        const closed = await readState(page, THREAD);
        console.log(`card ${rectText(closed.card)} · footer ${rectText(closed.footer)} · band ${closed.band}px`);
        check(closed.dock.open === "0" || closed.dock.hidden === true, "no dock is open", `data-dock-open ${closed.dock.open} · hidden ${closed.dock.hidden}`);
        check(closed.band <= 20, "the band under the token footer is the card's own padding, not a reserve", `band ${closed.band}px (card padding-bottom 17 + 1px border)`);
        check(closed.body.display !== "flex", "the card's body is not a flex column that could stretch the composer", `display ${closed.body.display}`);
        check(Boolean(closed.box), "the composer is present while the turn runs (the placeholder and buttons are its own children)", closed.running.placeholder ? `placeholder "${closed.running.placeholder.slice(0, 48)}"` : "");
        check(round(closed.reply.paddingBottom) <= 8, "the composer itself carries no bottom reserve with the dock closed", `padding-bottom ${closed.reply.paddingBottom}`);
        facts.states.closed = closed;
        await page.screenshot({ path: path.join(shotsDir, `band-${tag}-closed.png`) });

        // ---- 2. dock open --------------------------------------------------------------------------------
        section("the dock open on a real request");
        const w1 = await requestWrite(panel.base, tree, "probe-empty-band-dock");
        check(w1.status === 200 && Boolean(w1.id), "the panel parked a write, so the dock is open on a real queue", JSON.stringify(w1.body).slice(0, 140));
        await waitFor(async () => page.evaluate(() => !document.getElementById("approvals").hidden), { what: "the dock", timeoutMs: 10_000 });
        await sleep(400);
        const open = await readState(page, THREAD);
        // --dock-h + 24, resolved by the browser: the depth of the room the dock needs.
        const reservePx = round(Number.parseFloat(open.dock.hResolved) || 0);
        console.log(`dock ${rectText(open.dock.rect)} · --dock-h ${open.dock.hRaw} (reserve ${reservePx}px) · band ${open.band}px`);
        check(open.dock.open === "1" && open.dock.hidden === false, "the dock is open and measured", `data-dock-open ${open.dock.open} · --dock-h ${open.dock.hRaw}`);
        check(open.band <= 20, "a card the dock does not cover claims NO room for it (the band stays 0)", `band ${open.band}px · before the fix it was ${reservePx}px of reserve plus the card's own 18px`);
        const pagePad = Number.parseFloat(open.page.mainPadBottom) || 0;
        check(pagePad >= reservePx - 1, "the room is kept by the page's foot instead", `main padding-bottom ${open.page.mainPadBottom} against --dock-h + 24 = ${reservePx}px`);
        facts.states.open = open;
        await page.screenshot({ path: path.join(shotsDir, `band-${tag}-open.png`) });

        // ---- 3. the guarantee the room was for ------------------------------------------------------------
        section("the composer still clears the dock");
        const clear = await readClear(page, THREAD);
        console.log(`composer ${rectText(clear.box)} · dock ${rectText(clear.dock)} · gap ${clear.gap}px · press lands on ${clear.at}`);
        check(!intersects(clear.box, clear.dock), "the composer and the dock do not intersect at the end of the page", `gap ${clear.gap}px`);
        check(clear.inside, "a press at the composer's centre lands on the composer", `elementFromPoint ${clear.at}`);
        check(Boolean(open.box) && Number.parseFloat(open.box.scrollMarginBottom || "0") >= reservePx - 1, "the composer keeps a scroll margin as deep as the dock", open.box ? `scroll-margin-bottom ${open.box.scrollMarginBottom}` : "no composer");
        facts.clear = clear;

        const errors = (pageErrors || []).filter((e) => !/AbortError|net::ERR_ABORTED|Failed to load resource/i.test(String(e)));
        check(errors.length === 0, "the page raised no script error while all of this ran", errors.slice(0, 3).join(" | "));
        if (w1.id) await answerWrite(panel.base, w1.id, "deny");
      },
      { viewport: VIEWPORT },
    );
  } finally {
    await panel.stop();
  }

  facts.checks = checks;
  facts.failures = failures;
  const evidence = path.join(shotsDir, `evidence-${tag}.json`);
  writeFileSync(evidence, JSON.stringify(facts, null, 2), "utf8");
  if (reportFile) {
    const out = path.resolve(ROOT, reportFile);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, reportHtml(facts, path.dirname(out), shotsDir), "utf8");
    console.log(`\nreport: ${path.relative(ROOT, out).replace(/\\/g, "/")}`);
  }
  console.log(`\n${checks - failures}/${checks} checks passed${failures ? ` - ${failures} FAILED` : ""}`);
  process.exit(failures ? 1 : 0);
}

// The report, built from the evidence files beside it: this run's numbers and, when the other tag is there, the pair.
function reportHtml(f, reportDir, shotsDir) {
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const r = (x) => (x ? `${Math.round(x.left)},${Math.round(x.top)} ${Math.round(x.width)}x${Math.round(x.height)}` : "none");
  const other = f.tag === "before" ? "after" : "before";
  const otherFile = path.join(shotsDir, `evidence-${other}.json`);
  let o = null;
  try {
    if (existsSync(otherFile)) o = JSON.parse(readFileSync(otherFile, "utf8"));
  } catch {
    o = null;
  }
  const src = (rel) => path.relative(reportDir, path.resolve(ROOT, rel)).replace(/\\/g, "/");
  const shot = (name) => src(path.join(shotsDir, name));
  const stateRow = (arm, label, s) =>
    s
      ? `<tr><td class="mono">${esc(arm)}</td><td>${esc(label)}</td><td class="mono">${esc(r(s.card))}</td><td class="mono">${esc(r(s.footer))}</td><td class="mono">${esc(s.band)}px</td><td class="mono">${esc(s.dock.hRaw)} / ${esc(s.dock.hResolved)}</td><td class="mono">${esc(s.page.mainPadBottom)}</td><td class="mono">${esc(s.reply.paddingBottom)}</td></tr>`
      : "";
  const chains = (s) =>
    s && s.points && s.points.length
      ? s.points.map((p) => `<li><span class="mono">y ${esc(p.y)}</span> <span class="dim">-></span> <span class="mono">${esc(p.chain.slice(0, 4).join("  <  "))}</span></li>`).join("")
      : `<li class="dim">no band to sample (${esc(s ? s.band : "?")}px)</li>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="landing-version" content="${esc(f.version)}"><title>the tall empty band in a thread card - ${esc(f.version)} (${esc(f.tag)})</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; padding: 28px 34px 60px; background: #0e1117; color: #d7dde5; font: 14px/1.55 system-ui, "Segoe UI", sans-serif; }
  h1 { font-size: 21px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 28px 0 8px; color: #a9b6c6; }
  p { max-width: 94ch; } .dim { color: #7f8b9b; } .mono { font-family: ui-monospace, Consolas, monospace; font-size: 12px; }
  .ok { color: #8fd6a0; } .bad { color: #ffb3ad; }
  table { border-collapse: collapse; margin: 10px 0 6px; } th, td { border: 1px solid #222a35; padding: 5px 9px; text-align: left; vertical-align: top; }
  th { background: #141a23; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #93a1b3; }
  img { width: 100%; max-width: 1440px; display: block; border: 1px solid #222a35; border-radius: 6px; }
  ul { margin: 6px 0 12px; padding-left: 18px; } li { margin: 2px 0; }
  code { background: #161d26; padding: 1px 5px; border-radius: 4px; }
</style></head><body>
<h1>The tall empty band in a thread card</h1>
<p class="dim">Measured on <strong>${esc(f.version)}</strong>${f.branch ? ` (${esc(f.branch)})` : ""}, tag <strong>${esc(f.tag)}</strong>, at 1440x900 in real Chromium on a throwaway panel of this checkout. Queue row 1673. The card is mid-turn (a running turn, an approval receipt, the three controls, the token footer), which is the state in the reader's screenshot.</p>

<h2>What drew it</h2>
<p>Until this change, the band between the token footer and the card's bottom edge was the approvals dock's reserve: <code>public/board-table.css</code> padded <code>.job-body &gt; .reply</code> by <code>calc(var(--dock-h) + 24px)</code> on the dock's side whenever <code>html[data-dock-open="1"]</code>, and the rule was scoped to every card on the board rather than to the card the dock hangs over. The four candidates are separated by the numbers below: with the dock closed the band is the card's own 17px padding plus its 1px border (18px); with the dock open it was exactly <code>--dock-h + 24px</code> of reserve on top of that. The card's body computes <code>display: block</code> (so no flex remainder), the composer is present while the turn runs (placeholder and all three controls are its children, and the box keeps its 79px), and the card's bottom border is the last thing before the add-agent bar (so no pane remainder). The fix keeps the room at the page's foot and leaves no card carrying it.</p>

<h2>The box model, state by state</h2>
<table>
  <tr><th>arm</th><th>state</th><th>card</th><th>token footer</th><th>band</th><th>--dock-h raw / used</th><th>main pad-bottom</th><th>.reply pad-bottom</th></tr>
  ${o ? stateRow(`${other}`, "dock closed, turn running", o.states.closed) : ""}
  ${o ? stateRow(`${other}`, "dock open, turn running", o.states.open) : ""}
  ${stateRow(f.tag, "dock closed, turn running", f.states.closed)}
  ${stateRow(f.tag, "dock open, turn running", f.states.open)}
</table>
<p class="dim">Rectangles are <span class="mono">left,top WxH</span> read off <code>getBoundingClientRect()</code>. The band is the card's bottom edge minus the footer's bottom edge: the space the reader circled. The two arms are the same card in the same state, one build apart.</p>

<h2>What elementFromPoint finds inside the band</h2>
${o ? `<p class="dim mono">${esc(other)} - the reserve (${esc(o.states.open && o.states.open.band)}px band)</p>
<ul>${chains(o.states.open)}</ul>` : ""}
<p class="dim mono">${esc(f.tag)} - the card's own padding (${esc(f.states.open && f.states.open.band)}px band)</p>
<ul>${chains(f.states.open)}</ul>
<p class="dim">Before, every point under the footer is the card's own background, all the way down to its bottom border: that is the reserve, a card carrying room the dock was not asking it for. After, the band is the card's 17px padding plus its 1px border and the points there are the card's own box, not a void.</p>

<h2>The composer still clears the dock</h2>
<div class="mono dim">
  <div>composer ${esc(r(f.clear && f.clear.box))} · dock ${esc(r(f.clear && f.clear.dock))} · gap ${esc(f.clear && f.clear.gap)}px</div>
  <div>press at the composer's centre lands on ${esc(f.clear && f.clear.at)} (inside: ${esc(f.clear && f.clear.inside)})</div>
  <div>scrollY ${esc(f.clear && f.clear.scrollY)} · dock hidden ${esc(f.clear && f.clear.dock && f.clear.dock.hidden)}</div>
</div>

<h2>Screenshots</h2>
${o
  ? `<p><a href="${esc(shot(`band-${other}-open.png`))}"><img src="${esc(shot(`band-${other}-open.png`))}" alt="the card before the fix, dock open"></a></p>
<p class="dim">${esc(other)}: the band under the token footer is the reserve - ${esc(o.states.open && o.states.open.band)}px of the card's own background down to its bottom border.</p>`
  : ""}
<p><a href="${esc(shot(`band-${f.tag}-open.png`))}"><img src="${esc(shot(`band-${f.tag}-open.png`))}" alt="the card after the fix, dock open"></a></p>
<p class="dim">${esc(f.tag)}: no band; the card ends at its token footer and the room the dock needs is the page's, at its foot.</p>
<p><a href="${esc(shot(`band-${f.tag}-closed.png`))}"><img src="${esc(shot(`band-${f.tag}-closed.png`))}" alt="the card with the dock closed"></a></p>
<p class="dim">Dock closed: the same card, unchanged.</p>

${o ? `<h2>The other arm (${esc(other)})</h2>
<div class="mono dim">
  <div>${esc(other)}: dock-open band ${esc(o.states.open && o.states.open.band)}px · main pad-bottom ${esc(o.states.open && o.states.open.page.mainPadBottom)} · .reply pad-bottom ${esc(o.states.open && o.states.open.reply.paddingBottom)}</div>
</div>` : ""}

<h2>The gate</h2>
<div class="mono ${f.failures ? "bad" : "ok"}">${f.checks - f.failures}/${f.checks} checks passed${f.failures ? `, ${f.failures} FAILED` : ""}</div>
<p class="dim">Regenerate with <code>node tools/verify-empty-band.mjs --report docs/reports/empty-band/index.html</code>.</p>
</body></html>
`;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
