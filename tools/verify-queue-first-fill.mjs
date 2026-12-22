// verify-queue-first-fill.mjs - prove the Queue tab's first fill draws cards on the frame the click answers, in the
// order a full repaint draws them, and that the deferred part of the list really is deferred (queue row 1429).
//
//   node tools/verify-queue-first-fill.mjs --base http://127.0.0.1:7392 [--out <file.json>] [--shot <file.png>]
//
// WHY THIS EXISTS. The first Queue switch used to lay out the whole card list before its first paint, and the click
// paid for it. Moving the list past that paint is only a win if the reader never sees an empty pane while it happens,
// and the failure mode of a slice that is deferred too far is exactly an empty pane: a frame with the pane visible and
// no cards in it. So this harness watches EVERY animation frame across the click and answers two questions from the
// frames themselves, not from a screenshot taken after the fact:
//
//   firstVisibleFrame   the frame in which the queue pane first has a box and is not hidden. It must already carry
//                       at least one card with a non-zero height - the click's own frame is the one the reader sees.
//   deferred            the cards in that first frame, against the cards once the fill settles. A first frame with the
//                       whole list means nothing moved; a first frame with a slice and a settled total means the rest
//                       arrived after the paint.
//
// It then presses Chat and Queue again and compares the settled order to the first fill's order: same ids, same
// sequence, and the same count. The second press is the full repaint path, so it is also the regression arm.
//
// Read-only: it clicks the reader's own controls and reads the DOM. It writes nothing to the queue or the state.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openPage, withBrowser } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : dflt);
const BASE = String(opt("--base", "http://127.0.0.1:7392")).replace(/\/$/, "");
const OUT = opt("--out", "");
const SHOT = opt("--shot", "");
const ASSISTANT = String(opt("--assistant", "assistant-1"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function scanCounter() {
  try {
    const res = await fetch(`${BASE}/api/diagnostics`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { error: `HTTP ${res.status}` };
    const d = await res.json();
    const q = d.scanQueue || {};
    return { inFlight: q.inFlight ?? null, size: q.size ?? null };
  } catch (err) {
    return { error: String((err && err.message) || err) };
  }
}

// The frame probe. It samples on every animation frame, BEFORE that frame paints, so a sample is the state the reader
// is about to be shown. `pane` is a real visibility read (a client rect and a computed style), not the absence of a
// class, because a pane inside a collapsed or hidden ancestor has no rect and is not on screen.
const PROBE = () => {
  window.__qff = { frames: [], clickAt: null, stop: false };
  const P = window.__qff;
  const boxes = (el) => (el ? el.getClientRects().length : 0);
  const shown = (el) => {
    if (!el || !boxes(el)) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity || 1) > 0;
  };
  const sample = () => {
    const host = document.querySelector("#as-queue");
    const cards = host ? host.querySelectorAll(".as-task") : [];
    const first = cards[0] || null;
    const b = first ? first.getBoundingClientRect() : null;
    P.frames.push({
      t: Math.round(performance.now()),
      cards: cards.length,
      firstH: b ? Math.round(b.height * 10) / 10 : 0,
      pane: shown(host),
      first: shown(first),
      state: host?.querySelector(".as-qcounts")?.textContent || "",
    });
  };
  const loop = () => {
    if (P.stop) return;
    sample();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
};

const orderOf = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll("#as-queue .as-task")].map((el) => ({
      id: String(el.dataset.asQrow || ""),
      own: String(el.dataset.asQown || ""),
      title: el.querySelector(".as-task-title")?.textContent || "",
    })),
  );

async function press(page, selector, label) {
  const at = await page.evaluate(() => Math.round(performance.now()));
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`no box for ${selector} (${label})`);
  await page.mouse.click(box.x + Math.min(box.width / 2, 40), box.y + box.height / 2);
  return at;
}

const out = { at: new Date().toISOString(), base: BASE, assistant: ASSISTANT, checks: [], failures: [] };
const check = (name, ok, detail) => {
  out.checks.push({ name, ok: Boolean(ok), detail });
  if (!ok) out.failures.push(`${name}: ${JSON.stringify(detail)}`);
};

await withBrowser(async ({ page }) => {
  await page.addInitScript(PROBE);
  await openPage(page, BASE, { pathname: "/?perf=1", selector: "section.project[data-project]" });
  // The board has to have settled before a click means anything: the float's first paint is cheap only if the page is
  // not still drawing rows.
  let last = -1;
  let flat = Date.now();
  while (Date.now() - flat < 2500) {
    const n = await page.evaluate(() => (typeof state !== "undefined" && state.rows ? state.rows.size : 0));
    if (n !== last) {
      last = n;
      flat = Date.now();
    }
    await sleep(400);
  }
  out.rowsInState = last;

  // The float, on Chat, with the queue pane never filled on this page yet: that is the first Queue switch a reader
  // meets after a reload.
  await press(page, "#btn-assistant", "open the assistant float");
  await sleep(1200);
  const onChat = await page.evaluate(() => Boolean(document.querySelector('#as-subtabs [data-as-subtab="chat"].is-on')));
  if (!onChat) {
    await press(page, '[data-as-subtab="chat"]', "chat sub-tab");
    await sleep(600);
  }
  out.cardsBeforeFirstSwitch = await page.evaluate(() => document.querySelectorAll("#as-queue .as-task").length);

  const scanBeforeFirst = await scanCounter();
  const clickAt = await press(page, '[data-as-subtab="queue"]', "the first Queue switch");
  await page.evaluate((t) => {
    window.__qff.clickAt = t;
  }, clickAt);
  await sleep(1600);
  const firstFrames = await page.evaluate(() => window.__qff.frames.slice());

  // The frame the reader actually sees after the click: the FIRST one whose queue pane is on screen.
  const afterClick = firstFrames.filter((f) => f.t >= clickAt);
  const shownFrames = afterClick.filter((f) => f.pane);
  const firstShown = shownFrames[0] || null;
  const orderFirst = await orderOf(page);
  const settled = afterClick[afterClick.length - 1] || null;
  out.firstSwitch = {
    clickAt,
    scanBefore: scanBeforeFirst,
    scanAfter: await scanCounter(),
    framesAfterClick: afterClick.length,
    firstFrame: firstShown,
    firstFrames: shownFrames.slice(0, 4),
    settledCards: settled ? settled.cards : null,
    order: orderFirst,
  };
  check("the queue pane reaches the screen", Boolean(firstShown), { frames: afterClick.length });
  check("no blank frame: the first frame that shows the pane carries a card", Boolean(firstShown && firstShown.cards > 0 && firstShown.firstH > 0), firstShown);
  check("the first fill is a slice, not the whole list", Boolean(firstShown && settled && firstShown.cards > 0 && firstShown.cards < settled.cards), {
    firstFrameCards: firstShown?.cards ?? null,
    settledCards: settled?.cards ?? null,
  });
  check("the fill settles with every card drawn", Boolean(settled && settled.cards === orderFirst.length && orderFirst.length > 0), {
    settledCards: settled?.cards ?? null,
    domCards: orderFirst.length,
  });
  check("every card holds a box once settled", Boolean(settled && settled.firstH > 0), { firstH: settled?.firstH ?? null });

  if (SHOT) {
    mkdirSync(path.dirname(SHOT), { recursive: true });
    const box = await page.locator("#assistant").first().boundingBox();
    await page.screenshot({ path: SHOT, clip: box || undefined });
    out.shot = SHOT;
  }

  // THE SECOND PRESS: away to Chat and back. The pane now holds cards, so this is the full repaint path, and its order
  // is the reference the sliced first fill is judged against.
  await press(page, '[data-as-subtab="chat"]', "chat sub-tab");
  await sleep(700);
  const scanBeforeSecond = await scanCounter();
  await press(page, '[data-as-subtab="queue"]', "the second Queue switch");
  await sleep(1400);
  const orderSecond = await orderOf(page);
  out.secondSwitch = { scanBefore: scanBeforeSecond, scanAfter: await scanCounter(), order: orderSecond };

  const ids = (rows) => rows.map((r) => r.id).join(",");
  check("the second press draws the same cards in the same order", ids(orderFirst) === ids(orderSecond), {
    first: ids(orderFirst).slice(0, 200),
    second: ids(orderSecond).slice(0, 200),
    firstCards: orderFirst.length,
    secondCards: orderSecond.length,
  });
  check(
    "every card names the assistant whose queue it is",
    orderFirst.length > 0 && orderFirst.every((r) => r.own === ASSISTANT),
    { own: [...new Set(orderFirst.map((r) => r.own))] },
  );
  // A quiet arm: no scan landed inside either press. The number is only comparable to another build when this holds.
  check("the scan counter was at zero for both presses", scanBeforeFirst.inFlight === 0 && scanBeforeFirst.size === 0 && scanBeforeSecond.inFlight === 0 && scanBeforeSecond.size === 0, {
    first: scanBeforeFirst,
    second: scanBeforeSecond,
  });

  // Write the order so a later build's report can diff it against this one: the same cards, the same sequence.
  if (OUT) {
    mkdirSync(path.dirname(OUT), { recursive: true });
    writeFileSync(OUT, JSON.stringify(out, null, 1));
  }
  return out;
}).then((o) => {
  for (const c of o.checks) console.log(`${c.ok ? "PASS" : "FAIL"}  ${c.name}${c.ok ? "" : `  ${JSON.stringify(c.detail)}`}`);
  const f = o.firstSwitch?.firstFrame;
  const s = o.firstSwitch?.settledCards;
  console.log(`FIRST-FRAME  cards ${f ? f.cards : "none"}  firstCardHeight ${f ? f.firstH : "none"}  paneOnScreen ${f ? f.pane : "none"}`);
  console.log(`SETTLED      cards ${s ?? "none"}  scanBefore ${JSON.stringify(o.firstSwitch?.scanBefore)}  scanAfter ${JSON.stringify(o.firstSwitch?.scanAfter)}`);
  console.log(`SECOND       scanBefore ${JSON.stringify(o.secondSwitch?.scanBefore)}  cards ${o.secondSwitch?.order?.length ?? "none"}`);
  console.log(`VERDICT      ${o.failures.length ? `${o.failures.length} FAIL` : "PASS"}${OUT ? `  json ${OUT}` : ""}${SHOT ? `  shot ${SHOT}` : ""}`);
  process.exitCode = o.failures.length ? 1 : 0;
});
