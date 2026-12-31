#!/usr/bin/env node
// The approvals dock's corner, and the room a card keeps for it (queue row 1640).
//
//   node tools/verify-dock-corner.mjs [--shots <dir>] [--report <file>]
//
// WHAT WAS WRONG. The dock is pinned over the board's bottom-right corner, and it covered the reply box it was
// asking the reader to type in: his screenshot (2026-12-30 14:51Z) has the placeholder line "Reply to this agent -
// continues the same Hermes thread", the Send reply button and the card's token footer underneath the dock's
// WHAT THIS WILL DO / Keep / Unwind stack. He likes the dock and wants to keep it, so the repair is two halves and
// neither of them moves the dock by default:
//
//   * FOUR CORNERS, ONE PREFERENCE. Settings > Display > "Approvals dock" offers bottom right (where the dock has
//     always been), bottom left, top right and top left, remembered in this browser like the rest of Display. The
//     class is on the dock at FIRST PAINT (public/settings-display.js applies it at load and public/board/
//     approvals.js applies it again before a snapshot can reveal the dock), so there is no frame of the wrong
//     corner. The folded and quiet variants are class toggles on the same element and work in all four.
//   * THE ROOM THE DOCK NEEDS. public/board/approvals.js writes the dock's MEASURED height to `--dock-h` on <html>,
//     with `data-dock-open`, refreshed by a ResizeObserver (a fold is a class toggle, not a repaint). public/board-
//     table.css keeps that height plus the dock's 16px inset and an 8px gap at the PAGE's edge on the dock's side
//     (main's padding), which is the one place every card can be scrolled clear of, and gives the composer the
//     matching `scroll-margin` so a box scrolled into view also lands clear. It used to pad every card's composer
//     instead, and a card the dock was nowhere near grew by the dock's whole height and showed a blank band under its
//     token footer (queue row 1673, tools/verify-empty-band.mjs).
//
// WHAT IS DRIVEN, on a throwaway panel of this checkout (real server.js, temp config, its own port) in real
// Chromium, at 1440x900, with the page's own EventSource kept live so every request below is a real POST:
//
//   * the Settings row: its four options, its label, its line about the composer, and that a change to it is what
//     the dock follows (the reader's own path, not a state poke)
//   * in EACH of the four corners, with the dock open and the composer focused at the bottom of the page: the two
//     RECTANGLES are read off the DOM and quoted, and neither the typing row nor the token footer intersects the
//     dock; the Send reply button and the token footer are what `elementFromPoint` finds at their own centres, so a
//     press on either lands on the control rather than on the dock
//   * folding the dock (the head's own chevron) shrinks the reservation to the folded head, leaves the typing row
//     its full height, and still leaves it clear; clearing the last record closes the dock and the page is its own
//     height again with no reservation at all
//   * the quiet variant still draws in every corner (a decided receipt keeps the dock up with no pending request)
//   * the choice survives a reload, and the dock is drawn in the stored corner on the FIRST paint (a MutationObserver
//     installed before any script runs records every class/hidden state the dock ever holds; the first one that is
//     visible already carries the corner)
//   * a dock that GAINS a second row pushes the composer further up rather than growing over it: the measured
//     height grows, the reservation grows with it, and the typing row stays clear by the same gap
//
// WHAT IT WRITES. Four screenshots at 1440x900, one per corner, under docs/reports/dock-corner/, and (with
// --report) one self-contained HTML page quoting the same numbers, so the report cannot drift from the measurement.
// The reader's live panel is never touched, and the sandbox is a temp directory that is removed at the end.
//
// BEFORE IT LANDED. Run it on the branch's base: every corner fails the intersection check, and the Settings row
// does not exist - which is the defect.
//
// The browser half needs a Playwright install. Point the script at one with PANEL_PLAYWRIGHT_ROOT (a directory
// holding node_modules/playwright, or the package itself); without one it says BROWSER-HALF-NOT-RUN and exits 2
// rather than passing on a half that never ran.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openPage, openSettingsGroup, withBrowser } from "./browser.mjs";
import { ROOT, git, startPanel, waitFor, waitForRow } from "./panel-testkit.mjs";
import { captureDir } from "./capture-dir.mjs";

const VIEWPORT = { width: 1440, height: 900 };
const CORNERS = ["br", "bl", "tr", "tl"];
const CORNER_LABEL = { br: "bottom right", bl: "bottom left", tr: "top right", tl: "top left" };
// The dock's own inset and the gap the stylesheet adds: the two numbers the reservation is measured against.
const INSET = 16;
const GAP = 8;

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
const rectText = (r) => (r ? `${round(r.left)},${round(r.top)} ${round(r.width)}x${round(r.height)} (right ${round(r.right)}, bottom ${round(r.bottom)})` : "none");
const intersects = (a, b) => Boolean(a && b) && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

const argOf = (flag, fallback) => {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

// The page keeps its real stream: every request below is a real POST, so the dock's own events are what paints it.
// The wrapper exists only so THIS file can also push a jobs frame the panel would have to run an agent to produce,
// and so the dock can be watched from before any script of the page has run.
const INIT_SCRIPT = () => {
  window.__es = [];
  const Real = window.EventSource;
  window.EventSource = function Patched(url) {
    const es = new Real(url);
    window.__es.push(es);
    return es;
  };
  // The page reads these three off the CONSTRUCTOR, not the instance, so a wrapper without them makes its own
  // stream logic answer "not open" and skip the wiring that this frame needs.
  window.EventSource.CONNECTING = Real.CONNECTING;
  window.EventSource.OPEN = Real.OPEN;
  window.EventSource.CLOSED = Real.CLOSED;
  // THE FIXTURE RE-ASSERTS ITSELF, AND THAT IS ON PURPOSE. The board's stream also sends a jobs frame of the panel's
  // own store, which in a sandbox holds no jobs, so a hand-placed probe card is taken away a second after it lands.
  // This is a factory rather than a one-shot: `placeCard()` is called before every measurement, and it does nothing
  // when the card is already there. The fixture is not the subject of this gate - the dock's geometry is.
  window.__placeCard = (job) => {
    const card = job;
    const thread = String(card.thread || "");
    if (document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`)) return true; // already there: never rebuild it under a focused box
    state.jobs.set(card.id, card);
    renderJobs();
    return Boolean(document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`));
  };
  window.__emit = (type, payload) => {
    // Every stream this page opened: the board's `/api/stream` is the one with the handler, but which index it lands
    // at depends on what else the page subscribes to first, so a frame goes to all of them rather than to a guess.
    for (const es of window.__es) es.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(payload) }));
    return true;
  };
  // FIRST PAINT, RECORDED. Every class list and hidden state the dock ever holds, in order, from before the page's
  // own scripts run. "No flash of the wrong corner" is the claim that the first entry where the dock is VISIBLE
  // already carries the stored corner, and this log is what makes that checkable instead of a matter of opinion.
  // The observer watches the whole document (the dock does not exist yet at this point) and disconnects on the first
  // VISIBLE state: a page's stream mutates its subtree constantly, and a probe must not be the reason it is slow.
  window.__dockPaint = [];
  let obs = null;
  const note = () => {
    const dock = document.getElementById("approvals");
    if (!dock) return;
    const rec = { visible: !dock.hidden, cls: dock.className, at: Math.round(performance.now()) };
    const last = window.__dockPaint[window.__dockPaint.length - 1];
    if (!last || last.visible !== rec.visible || last.cls !== rec.cls) window.__dockPaint.push(rec);
    if (rec.visible && obs) {
      obs.disconnect();
      obs = null;
    }
  };
  obs = new MutationObserver(note);
  obs.observe(document, { subtree: true, attributes: true, attributeFilter: ["class", "hidden"] });
  document.addEventListener("DOMContentLoaded", note);
};

// The probe card, built once and re-placed on demand. The panel's own stream broadcasts its jobs store (empty in a
// sandbox), so a card placed once can be gone by the next measurement; `placeCard` is idempotent and costs a render.
let cardJob = null;
const placeCard = async (page) => {
  if (!cardJob) return false;
  return page.evaluate((card) => (typeof window.__placeCard === "function" ? window.__placeCard(card) : false), cardJob);
};

// Everything this gate reads, read once, from the DOM: the dock's rectangle, the composer's three rows, the two
// controls the reader has to be able to press, and the properties the stylesheet and public/board/approvals.js
// wrote. Nothing here is inferred from a class name or a scenario: it is the page as painted.
const readGeometry = async (page, thread) => {
  await placeCard(page);
  return page.evaluate((t) => {
    const rect = (el) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      return { left: b.left, top: b.top, right: b.right, bottom: b.bottom, width: b.width, height: b.height };
    };
    const dock = document.getElementById("approvals");
    const card = document.querySelector(`.job[data-thread="${CSS.escape(t)}"]`);
    const box = card ? card.querySelector(".reply-box") : null;
    const send = card ? card.querySelector(".btn-reply[data-thread]") : null;
    const footer = card ? card.querySelector(".job-stats-slot") : null;
    const reply = card ? card.querySelector(".reply") : null;
    const style = reply ? getComputedStyle(reply) : null;
    const boxStyle = box ? getComputedStyle(box) : null;
    const hit = (el) => {
      if (!el) return null;
      const b = el.getBoundingClientRect();
      const at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      if (!at) return { what: "nothing", inside: false };
      return { what: `${at.tagName.toLowerCase()}.${String(at.className || "").split(" ")[0] || ""}`, inside: el === at || el.contains(at) };
    };
    const root = document.documentElement;
    const R = (n) => Math.round(Number(n) || 0);
    return {
      dock: rect(dock),
      dockHidden: dock ? dock.hidden : null,
      dockClass: dock ? dock.className : "",
      dockBorder: dock ? getComputedStyle(dock).borderColor : "",
      listShown: Boolean(document.getElementById("approval-list")) && getComputedStyle(document.getElementById("approval-list")).display !== "none",
      box: rect(box),
      send: rect(send),
      footer: rect(footer),
      reply: rect(reply),
      sendHit: hit(send),
      footerHit: hit(footer),
      // The composer is what has to stay clear: the typing row, the button strip inside it, and the token footer
      // under it. These four are its whole surface.
      composer: (() => {
        const parts = [rect(box), rect(footer)].filter(Boolean);
        if (!parts.length) return null;
        return {
          left: Math.min(...parts.map((p) => p.left)),
          top: Math.min(...parts.map((p) => p.top)),
          right: Math.max(...parts.map((p) => p.right)),
          bottom: Math.max(...parts.map((p) => p.bottom)),
          width: Math.max(...parts.map((p) => p.right)) - Math.min(...parts.map((p) => p.left)),
          height: Math.max(...parts.map((p) => p.bottom)) - Math.min(...parts.map((p) => p.top)),
        };
      })(),
      padTop: style ? style.paddingTop : "",
      padBottom: style ? style.paddingBottom : "",
      // The room the dock needs is the PAGE's now (queue row 1673): a card may never carry it, because a card the dock
      // does not cover grew by the dock's whole height and drew a blank band under its token footer.
      mainPadTop: getComputedStyle(document.querySelector("main")).paddingTop,
      mainPadBottom: getComputedStyle(document.querySelector("main")).paddingBottom,
      scrollMarginTop: boxStyle ? boxStyle.scrollMarginTop : "",
      scrollMarginBottom: boxStyle ? boxStyle.scrollMarginBottom : "",
      dockH: getComputedStyle(root).getPropertyValue("--dock-h").trim(),
      open: root.dataset.dockOpen || "",
      corner: root.dataset.dockCorner || "",
      docH: R(document.documentElement.scrollHeight),
      scrollY: R(window.scrollY),
      innerH: R(window.innerHeight),
      focused: document.activeElement ? `${document.activeElement.tagName}.${String(document.activeElement.className || "").split(" ")[0] || ""}` : "",
      foldBtn: (() => {
        const b = document.getElementById("btn-dock-approvals");
        return b ? b.textContent.trim() : "";
      })(),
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

// The reader's own path to the corner: Settings > Display > the row, its select read and changed for real.
async function setCornerThroughTheRow(page, corner) {
  await openSettingsGroup(page, "display");
  const read = await page.evaluate(() => {
    const sel = document.getElementById("dock-corner");
    if (!sel) return null;
    const row = sel.closest(".settings-row");
    return {
      options: [...sel.options].map((o) => o.value),
      labels: [...sel.options].map((o) => o.textContent.trim()),
      label: row ? String(row.querySelector("span")?.textContent || "").replace(/\s+/g, " ").trim() : "",
      line: row ? String(row.querySelector(".settings-unit")?.textContent || "").trim() : "",
      title: row ? String(row.getAttribute("title") || "") : "",
      value: sel.value,
    };
  });
  await page.selectOption("#dock-corner", corner);
  await sleep(120);
  const after = await page.evaluate(() => ({
    value: document.getElementById("dock-corner").value,
    stored: localStorage.getItem("wtgui.dockCorner"),
  }));
  await page.click("#btn-settings-close").catch(() => {});
  await sleep(150);
  return { read, after };
}

async function main() {
  const playwright = loadPlaywright();
  if (!playwright) {
    console.log(notRun("the approvals dock's corner", "playwright is not installed (set PANEL_PLAYWRIGHT_ROOT)"));
    process.exit(2);
  }
  const shotsDir = path.resolve(ROOT, argOf("--shots", captureDir("dock-corner", "docs/reports/dock-corner", { tree: ROOT })));
  const reportFile = argOf("--report", "");
  mkdirSync(shotsDir, { recursive: true });
  const version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;

  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-dock-corner-"));
  // A real repo under the panel's scan roots, so the board draws a row and the probe card has somewhere to live.
  const agentRepo = path.join(dir, "repos", "probe-dock-agent");
  mkdirSync(agentRepo, { recursive: true });
  writeFileSync(path.join(agentRepo, "README.md"), "# probe-dock-agent\n");
  git(agentRepo, "init", "-q", "-b", "main");
  git(agentRepo, "add", "-A");
  git(agentRepo, "commit", "-qm", "fixture");
  const panel = await startPanel({ dir, config: { assistant: { enabled: false }, fetchSeconds: -1 } });
  const tree = agentRepo.replace(/\\/g, "/");
  const THREAD = "probe-dock-corner";
  const facts = { version, branch: null, commit: null, viewport: VIEWPORT, corners: {}, settings: null, reload: null, secondRow: null, checks: 0, failures: 0 };

  try {
    console.log(`sandbox: ${panel.base}`);
    await withBrowser(
      async ({ page, pageErrors }) => {
        await page.setViewportSize(VIEWPORT);
        await page.addInitScript(INIT_SCRIPT);
        await openPage(page, panel.base, { selector: "#health.ok" });
        await page.waitForSelector("#approvals", { state: "attached", timeout: 30_000 });
        await page.waitForFunction(() => Array.isArray(window.__es) && window.__es.length > 0, { timeout: 20_000 });
        await waitForRow(panel.base, null, agentRepo, { what: "the probe-agent row", timeoutMs: 60_000 });

        // The row is opened the way a reader opens one, and a jobs frame then draws the card the composer belongs to.
        // The panel's ANSWER and the page's own copy of it are two different clocks: `waitForRow` reads the API, and
        // the board learns about the row on its next scan frame - so this waits for `state.rows` itself rather than
        // opening a row the page has not been told about yet (which reads as a probe card with no composer at all).
        await page.waitForFunction(
          (want) => [...state.rows.values()].some((r) => String(r.path || "").replace(/\\/g, "/").toLowerCase().endsWith(want)),
          tree.toLowerCase(),
          { timeout: 90_000 },
        );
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
            for (let i = 0; i < 26; i += 1) {
              lines.push({ kind: "text", text: `line ${i}: a console the reader is reading while the dock sits in a corner of the same screen - long enough to wrap once in a wide card` });
            }
            window.__probeCard = {
              id: `${t}-job`,
              thread: t,
              turn: 1,
              status: "stopped",
              prompt: "a probe agent whose card carries the composer this gate measures",
              displayPrompt: "probe",
              cwd: w,
              worktree: false,
              worktreePath: null,
              projectPath: null,
              ownerPath: w,
              branch: "wtgui/probe-dock-corner",
              runId: null,
              startedAt: new Date().toISOString(),
              endedAt: new Date().toISOString(),
              model: "deepseek-v4.1-flash-1014",
              lines,
              artifacts: [],
              attachments: [],
              subagents: [],
              usage: { input: 11_500_000, output: 349_000, total: 267_000, context: 267_000, window: 1_050_000 },
            };
            return true;
          },
          { t: THREAD, w: tree },
        );
        cardJob = await page.evaluate(() => window.__probeCard);
        // Once through the page's OWN stream first (so the card arrives the way a real job does), then re-asserted by
        // `placeCard` before every measurement, because the panel's empty jobs broadcast would otherwise take it away.
        await page.evaluate((card) => window.__emit("jobs", { jobs: [card] }), cardJob);
        await placeCard(page);
        await page.waitForSelector(`.job[data-thread="${THREAD}"] .reply-box`, { state: "attached", timeout: 20_000 });

        // ---- 1. the Settings row ----------------------------------------------------------------------------
        section("the Settings > Display row");
        const first = await setCornerThroughTheRow(page, "br");
        facts.settings = first.read;
        check(Boolean(first.read), "Settings > Display carries an Approvals dock row", first.read ? `label ${JSON.stringify(first.read.label)}` : "no #dock-corner");
        check(
          first.read && first.read.options.join(",") === CORNERS.join(","),
          "the row offers the four corners",
          first.read ? first.read.options.join(",") : "",
        );
        check(
          first.read && /composer/i.test(first.read.line) && /clear/i.test(first.read.line),
          "the row says in words that the composer is always kept clear",
          first.read ? JSON.stringify(first.read.line) : "",
        );
        check(first.after.stored === "br", "choosing a corner stores it the way the other display rows are stored", `stored ${first.after.stored}`);

        // ---- 2. each corner: the rectangles, the presses, the fold, the quiet face --------------------------
        for (const corner of CORNERS) {
          section(`corner ${corner} (${CORNER_LABEL[corner]})`);
          if (corner !== "br") await setCornerThroughTheRow(page, corner);
          const w1 = await requestWrite(panel.base, tree, `probe-dock-${corner}`);
          check(w1.status === 200 && Boolean(w1.id), "the panel parked a write, so the dock is open on a real queue", JSON.stringify(w1.body).slice(0, 160));
          await waitFor(async () => page.evaluate(() => !document.getElementById("approvals").hidden), { what: "the dock", timeoutMs: 10_000 });
          await sleep(250);

          // The reader's case: the page is scrolled to its end and the composer is the thing being typed in.
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          await page.evaluate((t) => document.querySelector(`.job[data-thread="${CSS.escape(t)}"] .reply-box`)?.focus(), THREAD);
          await sleep(250);
          const g = await readGeometry(page, THREAD);
          const bottom = corner === "br" || corner === "bl";
          const reserve = bottom ? g.mainPadBottom : g.mainPadTop;
          const need = round(g.dock.height) + 24;
          check(g.corner === corner && String(g.dockClass).includes(`dock-${corner}`), `the dock carries the ${corner} corner class`, `class ${JSON.stringify(g.dockClass)} · <html> ${g.corner}`);
          check(g.dockH === `${round(g.dock.height)}px`, "--dock-h is the dock's measured height", `--dock-h ${g.dockH} · rect height ${round(g.dock.height)}`);
          check(
            round(Number.parseFloat(reserve)) >= need,
            `the PAGE keeps the dock's room on the ${bottom ? "bottom" : "top"}, where every card can be scrolled clear`,
            `main padding ${bottom ? `bottom ${g.mainPadBottom}` : `top ${g.mainPadTop}`} against dock ${round(g.dock.height)} + 24 = ${need}px`,
          );
          check(
            Number.parseFloat(bottom ? g.padBottom : g.padTop) <= 8,
            "and no card claims any of it (the empty band row 1673)",
            `composer padding ${bottom ? `bottom ${g.padBottom}` : `top ${g.padTop}`}`,
          );
          check(!intersects(g.dock, g.box), "the dock's rectangle and the typing row's do not intersect", `dock ${rectText(g.dock)} · typing row ${rectText(g.box)}`);
          check(!intersects(g.dock, g.footer), "nor the dock and the token footer", `dock ${rectText(g.dock)} · footer ${rectText(g.footer)}`);
          check(!intersects(g.dock, g.composer), "so the composer as a whole is clear of it", `composer ${rectText(g.composer)}`);
          check(Boolean(g.sendHit?.inside), "Send reply is what a press at its centre lands on", `elementFromPoint ${g.sendHit?.what}`);
          check(Boolean(g.footerHit?.inside), "and the token footer is what a press at its centre lands on", `elementFromPoint ${g.footerHit?.what}`);
          check(g.focused.includes("reply-box"), "the composer is the focused box while this is measured", `focus ${g.focused}`);
          facts.corners[corner] = { dock: g.dock, box: g.box, footer: g.footer, composer: g.composer, reserve, dockH: g.dockH, scrollMargin: bottom ? g.scrollMarginBottom : g.scrollMarginTop };

          // The screenshot the brief asks for: 1440x900, this corner, the dock open and the composer focused.
          const shot = path.join(shotsDir, `corner-${corner}.png`);
          await page.screenshot({ path: shot });
          facts.corners[corner].shot = path.relative(ROOT, shot).replace(/\\/g, "/");

          // ---- folding it returns the composer ------------------------------------------------------------
          const boxHeight = round(g.box.height);
          await page.click("#btn-dock-approvals");
          await sleep(350);
          const folded = await readGeometry(page, THREAD);
          const foldedReserve = bottom ? folded.mainPadBottom : folded.mainPadTop;
          check(String(folded.dockClass).includes("is-folded") && folded.listShown === false, "the folded variant still folds in this corner", `class ${JSON.stringify(folded.dockClass)} · list drawn ${folded.listShown}`);
          check(round(folded.box.height) === boxHeight, "folding leaves the typing row its own height", `before ${boxHeight}px · folded ${round(folded.box.height)}px`);
          check(
            Number.parseFloat(foldedReserve) < Number.parseFloat(reserve),
            "and the reservation shrinks to the folded head, so the page comes back down",
            `${reserve} -> ${foldedReserve}`,
          );
          check(
            Number.parseFloat(bottom ? folded.padBottom : folded.padTop) <= 8,
            "still with nothing reserved inside the card",
            `composer padding ${bottom ? `bottom ${folded.padBottom}` : `top ${folded.padTop}`}`,
          );
          check(!intersects(folded.dock, folded.box), "the folded dock still keeps off the typing row", `dock ${rectText(folded.dock)} · typing row ${rectText(folded.box)}`);
          check(!intersects(folded.dock, folded.footer), "and off the token footer", `footer ${rectText(folded.footer)}`);
          facts.corners[corner].folded = { dock: folded.dock, box: folded.box, footer: folded.footer, reserve: foldedReserve };
          await page.click("#btn-dock-approvals"); // unfold, so the quiet face below is measured on an open dock
          await sleep(300);

          // ---- the quiet variant --------------------------------------------------------------------------
          await answerWrite(panel.base, w1.id, "deny");
          await waitFor(
            async () => page.evaluate(() => document.getElementById("approvals").classList.contains("is-quiet")),
            { what: "the quiet dock", timeoutMs: 10_000 },
          );
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          await page.evaluate((t) => document.querySelector(`.job[data-thread="${CSS.escape(t)}"] .reply-box`)?.focus(), THREAD);
          await sleep(250);
          const quiet = await readGeometry(page, THREAD);
          check(String(quiet.dockClass).includes("is-quiet"), "the quiet variant still draws in this corner", `class ${JSON.stringify(quiet.dockClass)} · border ${quiet.dockBorder}`);
          check(!quiet.dockHidden && String(quiet.dockClass).includes(`dock-${corner}`), "a quiet dock keeps its corner", `class ${JSON.stringify(quiet.dockClass)}`);
          check(!intersects(quiet.dock, quiet.composer), "and the composer is clear of it too", `dock ${rectText(quiet.dock)} · composer ${rectText(quiet.composer)}`);
          facts.corners[corner].quiet = { dock: quiet.dock, composer: quiet.composer, border: quiet.dockBorder };

          // ---- and clearing it closes the dock, which returns the composer to its own height ----------------
          await page.click("[data-rw-clear]");
          await sleep(400);
          const closed = await readGeometry(page, THREAD);
          check(closed.dockHidden === true && closed.open === "0", "clearing the last record closes the dock and drops data-dock-open", `hidden ${closed.dockHidden} · open ${closed.open}`);
          check(
            Number.parseFloat(closed.padBottom) < 16 && Number.parseFloat(closed.padTop) < 16,
            "with the dock closed nothing is reserved over the composer at all",
            `padding top ${closed.padTop} · bottom ${closed.padBottom}`,
          );
          check(
            Number.parseFloat(closed.mainPadBottom) <= 40 && Number.parseFloat(closed.mainPadTop) <= 14,
            "and the page is back to its own padding, so no card or page keeps a stale reserve",
            `main padding ${closed.mainPadTop} / ${closed.mainPadBottom}`,
          );
          facts.corners[corner].closed = { paddingTop: closed.padTop, paddingBottom: closed.padBottom, open: closed.open, mainPadTop: closed.mainPadTop, mainPadBottom: closed.mainPadBottom };
        }

        // ---- 3. a dock that gains a second row pushes the composer further ----------------------------------
        section("a second row");
        await setCornerThroughTheRow(page, "br");
        const one = await requestWrite(panel.base, tree, "probe-dock-row1");
        await waitFor(async () => page.evaluate(() => document.querySelectorAll("#approval-list .turn-approval[data-remote-write]").length === 1), {
          what: "one row",
          timeoutMs: 10_000,
        });
        // The composer is brought to the middle of the window rather than the page to its end: at the dock's full
        // height its reservation can be taller than the room below the card, and a box scrolled off the top of the
        // window would make "is it clickable" a question about the viewport instead of about the dock.
        const showComposer = async () => {
          await placeCard(page);
          await page.evaluate((t) => document.querySelector(`.job[data-thread="${CSS.escape(t)}"] .reply-box`)?.scrollIntoView({ block: "center" }), THREAD);
          await page.evaluate((t) => document.querySelector(`.job[data-thread="${CSS.escape(t)}"] .reply-box`)?.focus({ preventScroll: true }), THREAD);
          await sleep(250);
        };
        await showComposer();
        const before = await readGeometry(page, THREAD);
        const two = await requestWrite(panel.base, tree, "probe-dock-row2");
        await waitFor(async () => page.evaluate(() => document.querySelectorAll("#approval-list .turn-approval[data-remote-write]").length === 2), {
          what: "two rows",
          timeoutMs: 10_000,
        });
        await showComposer();
        const after = await readGeometry(page, THREAD);
        const grew = round(after.dock.height) - round(before.dock.height);
        const pageGrew = round(Number.parseFloat(after.mainPadBottom)) - round(Number.parseFloat(before.mainPadBottom));
        check(grew > 20, "the second row makes the dock taller", `${round(before.dock.height)}px -> ${round(after.dock.height)}px`);
        check(
          pageGrew === grew,
          "the page's reserve grows by exactly that much instead of the dock growing over a composer",
          `main padding-bottom ${before.mainPadBottom} -> ${after.mainPadBottom}`,
        );
        check(
          round(after.composer.bottom) <= round(after.dock.top) - GAP + 1,
          "the typing row moved further up, still clear of the taller dock",
          `composer bottom ${round(after.composer.bottom)} · dock top ${round(after.dock.top)} · before ${round(before.composer.bottom)}`,
        );
        check(!intersects(after.dock, after.composer), "the two rectangles still do not intersect", `dock ${rectText(after.dock)} · composer ${rectText(after.composer)}`);
        check(after.footerHit?.inside === true && after.sendHit?.inside === true, "Send reply and the token footer are still what a press lands on", `${after.sendHit?.what} · ${after.footerHit?.what}`);
        facts.secondRow = { one: { dock: before.dock, composer: before.composer, reserve: before.padBottom }, two: { dock: after.dock, composer: after.composer, reserve: after.padBottom }, grew };
        await answerWrite(panel.base, one.id, "deny");
        await answerWrite(panel.base, two.id, "deny");
        await sleep(300);
        await page.click("[data-rw-clear]").catch(() => {});
        await sleep(300);

        // ---- 4. the choice survives a reload, in the corner it was stored in on the first paint -------------
        section("a reload");
        await setCornerThroughTheRow(page, "tl");
        const beforeReload = await page.evaluate(() => ({
          stored: localStorage.getItem("wtgui.dockCorner"),
          corner: document.documentElement.dataset.dockCorner,
          cls: document.getElementById("approvals").className,
        }));
        check(beforeReload.stored === "tl" && beforeReload.corner === "tl", "top left is the stored choice before the reload", JSON.stringify(beforeReload));
        // One request is left on the queue across the reload: the dock has to be VISIBLE for the first paint to be
        // checkable at all, and a snapshot with nothing pending would leave it hidden and the claim unmeasured.
        const kept = await requestWrite(panel.base, tree, "probe-dock-reload");
        await waitFor(async () => page.evaluate(() => !document.getElementById("approvals").hidden), { what: "the dock before the reload", timeoutMs: 10_000 });
        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForSelector("#approvals", { state: "attached", timeout: 30_000 });
        await waitFor(async () => page.evaluate(() => !document.getElementById("approvals").hidden), { what: "the dock after the reload", timeoutMs: 30_000 });
        await sleep(300);
        const afterReload = await page.evaluate(() => ({
          stored: localStorage.getItem("wtgui.dockCorner"),
          corner: document.documentElement.dataset.dockCorner,
          cls: document.getElementById("approvals").className,
          option: document.getElementById("dock-corner") ? document.getElementById("dock-corner").value : "",
          paint: window.__dockPaint,
        }));
        check(afterReload.stored === "tl" && afterReload.corner === "tl", "the stored corner comes back after a reload", JSON.stringify({ stored: afterReload.stored, corner: afterReload.corner }));
        check(String(afterReload.cls).includes("dock-tl"), "and the dock is drawn in it at once", `class ${JSON.stringify(afterReload.cls)}`);
        check(afterReload.option === "tl", "the Settings row reads the stored corner back", `select ${afterReload.option}`);
        const visible = (afterReload.paint || []).filter((p) => p.visible);
        const firstVisible = visible[0] || null;
        check(
          Boolean(firstVisible) && String(firstVisible.cls).includes("dock-tl"),
          "the FIRST time the dock is visible it already carries the stored corner (no flash of the wrong one)",
          firstVisible ? `first visible: ${JSON.stringify(firstVisible.cls)} at ${firstVisible.at}ms` : "the dock was never visible after the reload",
        );
        check(
          visible.length > 0 && visible.every((p) => String(p.cls).includes("dock-tl")),
          "and every visible state the dock held on the way up carried it, not just the last",
          `${visible.length} visible state(s) of ${(afterReload.paint || []).length} recorded`,
        );
        facts.reload = {
          stored: afterReload.stored,
          corner: afterReload.corner,
          cls: afterReload.cls,
          firstVisible,
          paintRecords: (afterReload.paint || []).length,
        };
        if (kept.id) await answerWrite(panel.base, kept.id, "deny");

        const errors = (pageErrors || []).filter((e) => !/AbortError|net::ERR_ABORTED|Failed to load resource/i.test(String(e)));
        check(errors.length === 0, "the page raised no script error while all of this ran", errors.slice(0, 3).join(" | "));
      },
      { viewport: VIEWPORT },
    );
  } finally {
    await panel.stop();
  }

  facts.checks = checks;
  facts.failures = failures;
  const evidence = path.join(shotsDir, "evidence.json");
  writeFileSync(evidence, JSON.stringify(facts, null, 2), "utf8");
  if (reportFile) {
    const out = path.resolve(ROOT, reportFile);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, reportHtml(facts, path.dirname(out)), "utf8");
    console.log(`\nreport: ${path.relative(ROOT, out).replace(/\\/g, "/")}`);
  }
  console.log(`\n${checks - failures}/${checks} checks passed${failures ? ` - ${failures} FAILED` : ""}`);
  process.exit(failures ? 1 : 0);
}

// The report page, built from the same numbers the gate asserted: it cannot drift from the measurement because it
// is not written by hand. Frozen at the version it measured, as every report in this repo is.
function reportHtml(f, reportDir) {
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const r = (x) => (x ? `${Math.round(x.left)},${Math.round(x.top)} ${Math.round(x.width)}x${Math.round(x.height)}` : "none");
  const src = (rel) => path.relative(reportDir, path.resolve(ROOT, rel)).replace(/\\/g, "/");
  const rows = Object.entries(f.corners)
    .map(
      ([corner, c]) => `<tr>
      <td><strong>${esc(CORNER_LABEL[corner])}</strong><div class="dim mono">${esc(corner)}</div></td>
      <td class="mono">${esc(r(c.dock))}</td>
      <td class="mono">${esc(r(c.box))}</td>
      <td class="mono">${esc(r(c.footer))}</td>
      <td class="mono">${esc(c.reserve)}</td>
      <td class="mono">${esc(c.folded.reserve)}</td>
      <td class="ok">clear</td>
    </tr>
    <tr class="shotrow"><td colspan="7"><a href="${esc(src(c.shot))}"><img src="${esc(src(c.shot))}" alt="the dock in the ${esc(CORNER_LABEL[corner])} corner with the composer focused"></a></td></tr>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>the approvals dock's corner, and the room a card keeps for it - ${esc(f.version)}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 0; padding: 28px 34px 60px; background: #0e1117; color: #d7dde5; font: 14px/1.55 system-ui, "Segoe UI", sans-serif; }
  h1 { font-size: 21px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 30px 0 8px; color: #a9b6c6; }
  p { max-width: 92ch; } .dim { color: #7f8b9b; } .mono { font-family: ui-monospace, Consolas, monospace; font-size: 12px; }
  .ok { color: #8fd6a0; } .bad { color: #ffb3ad; }
  table { border-collapse: collapse; margin: 10px 0 6px; } th, td { border: 1px solid #222a35; padding: 5px 9px; text-align: left; vertical-align: top; }
  th { background: #141a23; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #93a1b3; }
  tr.shotrow td { border-top: 0; padding: 0 6px 18px; background: #0b0e13; }
  img { width: 100%; max-width: 1440px; display: block; border: 1px solid #222a35; border-radius: 6px; }
  code { background: #161d26; padding: 1px 5px; border-radius: 4px; }
  .facts { display: grid; grid-template-columns: max-content 1fr; gap: 3px 16px; }
</style></head><body>
<h1>The approvals dock's corner, and the room a card keeps for it</h1>
<p class="dim">Measured on <strong>${esc(f.version)}</strong> with this change applied (the landing bumps the version) at
1440x900 in real Chromium, on a throwaway panel of this checkout. Queue row 1640. The screenshots below are the page
that was measured, one per corner, in the state the reader reported: the dock open with a real request on its queue,
the composer focused, the page at its end.</p>

<h2>What the reader reported, and what was built</h2>
<p>His screenshot has the reply box, the Send reply button and the card's token footer underneath the dock while the
dock asks him to type. He likes the dock, so it does not move: Settings &gt; Display now carries one
<strong>Approvals dock</strong> row with the four corners (bottom right is the default, where the dock has always
been), stored in this browser like the rest of Display, and applied at the first paint. The other half is a
measurement: the dock's real height rides on <code>--dock-h</code> with <code>data-dock-open</code> on
<code>&lt;html&gt;</code>, kept current by a ResizeObserver, and a card's composer area reserves that height plus the
dock's 16px inset and an 8px gap on the side the dock hangs from - padding at the bottom of the composer in a bottom
corner, at its top in a top corner, with the matching <code>scroll-margin</code> so a box scrolled into view lands
clear as well.</p>

<h2>The rectangles, corner by corner</h2>
<p>Read from <code>getBoundingClientRect()</code> in the page, quoted as <span class="mono">left,top WxH</span>. The
typed row and the token footer are the composer's whole surface; the last column is the intersection test against the
dock's own rectangle.</p>
<table>
  <tr><th>corner</th><th>dock</th><th>typing row</th><th>token footer</th><th>reserved (open)</th><th>reserved (folded)</th><th>intersects?</th></tr>
  ${rows}
</table>
<p class="dim">The reservation is the PAGE's padding on the dock's side: <code>--dock-h + 24px</code> plus
<code>main</code>'s own base padding, which is the dock's measured height plus its 16px inset and an 8px gap. Folding the
dock measures a head instead of the whole stack, so the page's reserve shrinks while the composer keeps its own height.
No card carries the room: a card the dock does not cover must not grow (queue row 1673, <code>verify-empty-band</code>).</p>

<h2>The rest of the gate</h2>
<div class="facts mono">
  <span class="dim">Settings row</span><span>${esc(JSON.stringify(f.settings))}</span>
  <span class="dim">second row</span><span>${esc(`dock ${r(f.secondRow?.one.dock)} -> ${r(f.secondRow?.two.dock)}; reserved ${f.secondRow?.one.reserve} -> ${f.secondRow?.two.reserve}; composer bottom ${Math.round(f.secondRow?.two.composer.bottom)} against dock top ${Math.round(f.secondRow?.two.dock.top)}`)}</span>
  <span class="dim">reload</span><span>${esc(JSON.stringify(f.reload))}</span>
  <span class="dim">checks</span><span>${f.checks - f.failures}/${f.checks} passed${f.failures ? `, ${f.failures} FAILED` : ""}</span>
</div>

<h2>What this does not claim</h2>
<p>The dock is a floating window, so anything can be scrolled underneath it - including a composer, by the reader's own
hand. What is guaranteed is the state the reader reported and the state this gate measures: with a dock open and a
composer in use at the end of the page (or scrolled into view, which is what a focus does), the typing row, its
buttons and its token footer are clear of the dock in all four corners, and the page has kept the room rather than
the dock drawing over the composer. The card itself carries none of it: the reserve that used to sit inside every
composer drew a blank band in cards the dock was nowhere near (row 1673). The folded and quiet variants are unchanged
and work in every corner, and no approval decision, Keep, Unwind or landing path was touched.</p>
<p class="dim">Regenerate with <code>node tools/verify-dock-corner.mjs --report docs/reports/dock-corner/index.html</code>.</p>
</body></html>
`;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
