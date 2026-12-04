#!/usr/bin/env node
// THE WAVE CARD'S HEAD IS ONE LINE, AND IT IS THE TITLE LINE (row 930).
//
//   node tools/verify-wave-head-line.mjs [--shots <dir>] [--json <file>]
//
// HARNESS: LIVE GATE
//
// OVER A SYNTHETIC PANE. tools/initiatives-fixture.mjs writes its own home, its own three projects and queues and the
// three waves on init_sso, and this gate boots its own server.js against that home - the reader's panel on 7331 and
// its store are never touched. Before the boot it makes the card the reader complained about: the current wave's
// title is long enough to fill the line at the real column, and its four task rows are the fixture's two lane rows
// plus two rows added to the fixture's own queue. Everything the gate reads is therefore the real route's fold of a
// real store, not markup injected into the page.
//
// WHAT THIS GATE PROVES, each half a measurement rather than a look:
//
//   1. THE FOUR PRESSES SIT ON THE TITLE LINE, RIGHT JUSTIFIED, at the real column and at the 900px panel, at zoom
//      100 and at zoom 90. Measured: the title, the four press buttons and the head box share one vertical centre;
//      the head is one line tall; the presses are to the RIGHT of the title and their right edge is the rightmost
//      content on the line.
//   2. THE TITLE GIVES, THE PRESSES DO NOT. The title is one line tall and its computed `text-overflow` is
//      `ellipsis`, so a long name is clipped rather than wrapped; the pressed group's width is unchanged by it.
//   3. EVERY CHIP THAT IS NOT THE TITLE IS ON THE INFORMATION LINE. The state word, the task count, the
//      deliverables chip, the current mark, both gate chips and the switch (with whatever it answered) are inside
//      `.wave-info`, on ONE line at the real column, and each one's box lies inside that line's box.
//   4. A MINIMISED WAVE IS EXACTLY TWO LINES. The folded wave's own height is its padding plus the head plus the
//      information line: no third line, and the member row contributes no box.
//   5. THE CARD DID NOT GROW. The same card's height, open and folded, is reported for zoom 100 and 90 so the numbers
//      can be set beside the measurement taken before the move; the gate's own ceiling is the two lines above, which
//      is what the fold is.
//   6. THE FOLD STILL WORKS AND MOVES NOTHING. A press folds the long wave, the head keeps its four presses on the
//      same line, and a second press unfolds it.
//   7. HEALTH: zero page errors and zero console errors.
//
// The PNGs the report embeds are written beside the ledger: the long wave open and folded, each with the four presses
// and every chip type the fixture can draw on one card (state, count, deliverables, current, both gates, the switch,
// the switch's own answer, and the template hint on the wave beside it).
//
// Exit codes: 0 every check held; 1 one failed; 2 the run could not measure what it claims (no Playwright, no
// fixture, no card). Without Playwright the script says BROWSER-NOT-RUN and exits 2 rather than passing on a half that
// never ran.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { loadPlaywright, notRun, openPage, withBrowser, withPage } from "./browser.mjs";
import { buildFixture, startFixturePanel, waitForFixtureRows, waitForInitiativesView } from "./initiatives-fixture.mjs";

const WATCHDOG_MS = Number(process.env.PANEL_VERIFY_WATCHDOG_MS || 300_000);
const watchdog = setTimeout(() => {
  try {
    process.stderr.write(`WATCHDOG: ${WATCHDOG_MS}ms elapsed without the run finishing.\n`);
  } catch {
    /* nothing left to do */
  }
  process.exit(1);
}, WATCHDOG_MS);

let checks = 0;
let failures = 0;
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const near = (a, b, tol) => typeof a === "number" && typeof b === "number" && Math.abs(a - b) <= tol;

const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SHOTS = path.resolve(opt("--shots", path.join(os.tmpdir(), "wag", "wave-head-line-shots")));
mkdirSync(SHOTS, { recursive: true });
const LEDGER = path.resolve(opt("--json", path.join(SHOTS, "wave-head-line.json")));

const SSO = "init_sso";
const PROOF = "wave-proof"; // complete, so it starts folded
const FLIP = "wave-flip"; // current, running, the long title and four task rows

// The reader's W3: a name long enough to fill the card's line at the real column, and four task rows under it.
const LONG_TITLE =
  "W3 Phase 2 writes and hardening: the plan and accounts writes, settings, then auth, with the four cards that carry them into the read model on the dev VIP, and the second pass after review";

function seedReaderCard(home) {
  const wavesFile = path.join(home, "state", "waves.json");
  const waves = JSON.parse(readFileSync(wavesFile, "utf8"));
  const flip = waves.byInitiative[SSO].find((w) => w.id === FLIP);
  flip.title = LONG_TITLE;
  writeFileSync(wavesFile, `${JSON.stringify(waves, null, 2)}\n`, "utf8");
  const queueFile = path.join(home, "state", "assistants", "assistant-1", "queue.json");
  const queue = JSON.parse(readFileSync(queueFile, "utf8"));
  const base = queue.tasks.find((t) => t.id === 12);
  const extra = (id, title, state) => ({
    ...base,
    id,
    title,
    state,
    startedAt: state === "running" ? new Date().toISOString() : null,
    doneAt: state === "done" ? new Date().toISOString() : null,
    doneBy: state === "done" ? "assistant-1" : null,
    waveId: FLIP,
  });
  queue.tasks.push(extra(31, "Prove the fallback flag reads off on the dev VIP", "queued"), extra(32, "Record the rollback rehearsal in the run log", "done"));
  writeFileSync(queueFile, `${JSON.stringify(queue, null, 1)}\n`, "utf8");
}

// One wave as the browser draws it: every box in CSS px, every chip named, and the line structure read from those
// boxes rather than from the class names. `rows` groups boxes by vertical centre so a 16px title and a 20px chip on
// the same line are one row, not two.
function measureWave(waveId) {
  const row = document.querySelector(`[data-wave-id="${waveId}"]`);
  if (!row) return { missing: true };
  const box = (el) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: Math.round(b.left * 10) / 10, y: Math.round(b.top * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10, right: Math.round(b.right * 10) / 10, bottom: Math.round(b.bottom * 10) / 10 };
  };
  const vis = (el) => Boolean(el) && el.getClientRects().length > 0 && getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden";
  const rows = (boxes) => {
    const mids = boxes.map((b) => b.y + b.h / 2).sort((a, b) => a - b);
    const out = [];
    for (const mid of mids) if (!out.length || mid - out[out.length - 1] > 10) out.push(mid);
    return out.length;
  };
  const head = row.querySelector(".wave-head");
  const title = row.querySelector(".wave-title");
  const actions = row.querySelector(".wave-actions");
  const info = row.querySelector(".wave-info");
  const icons = actions ? [...actions.querySelectorAll("button")].filter(vis) : [];
  const headBox = box(head);
  const titleBox = box(title);
  const actionsBox = box(actions);
  const infoBox = box(info);
  const chipEls = info ? [...info.querySelectorAll(".chip")].filter(vis) : [];
  const chips = chipEls.map((el) => ({ cls: String(el.className), text: el.textContent.replace(/\s+/g, " ").trim().slice(0, 40), box: box(el), inInfo: info.contains(el) }));
  const style = title ? getComputedStyle(title) : null;
  const pad = (el) => {
    const s = getComputedStyle(el);
    return { top: parseFloat(s.paddingTop) || 0, bottom: parseFloat(s.paddingBottom) || 0 };
  };
  const rowPad = pad(row);
  const memberBox = row.querySelector("[data-wave-members-box]");
  return {
    missing: false,
    folded: row.getAttribute("data-wave-folded"),
    zoom: getComputedStyle(document.documentElement).zoom || "1",
    row: box(row),
    rowPadding: rowPad,
    head: headBox,
    headLines: head ? rows([...head.children].filter((el) => vis(el) && !el.classList.contains("wave-pos")).map((el) => box(el))) : null,
    title: titleBox,
    titleLines: title && titleBox && style ? Math.round(titleBox.h / (parseFloat(style.lineHeight) || 1)) : null,
    titleEllipsis: style ? style.textOverflow : null,
    titleClipped: title ? title.scrollWidth > title.clientWidth + 1 : null,
    titleWhiteSpace: style ? style.whiteSpace : null,
    actions: actionsBox,
    icons: icons.map((el) => ({ label: el.getAttribute("aria-label"), box: box(el), right: Math.round(el.getBoundingClientRect().right * 10) / 10 })),
    iconsRightOfTitle: titleBox && icons.length ? icons.every((el) => el.getBoundingClientRect().left >= titleBox.right - 1) : null,
    iconsRightmost: headBox && icons.length ? Math.round((Math.max(...icons.map((el) => el.getBoundingClientRect().right)) - (headBox.right - (parseFloat(getComputedStyle(head).paddingRight) || 0))) * 10) / 10 : null,
    iconsShareTitleLine: titleBox && icons.length ? icons.every((el) => Math.abs(el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2 - (titleBox.y + titleBox.h / 2)) < 10) : null,
    actionsShareTitleLine: titleBox && actionsBox ? Math.abs(actionsBox.y + actionsBox.h / 2 - (titleBox.y + titleBox.h / 2)) < 10 : null,
    info: infoBox,
    infoLines: chipEls.length ? rows(chipEls.map((el) => box(el))) : 0,
    chips,
    gatesInInfo: [...row.querySelectorAll("[data-wave-gate]")].filter(vis).every((el) => info && info.contains(el)),
    chipsOutsideInfo: [...row.querySelectorAll(".chip")]
      .filter(vis)
      .filter((el) => !el.closest("[data-wave-members-box]") && !el.closest(".wave-lanes") && !el.closest(".wave-lane"))
      .filter((el) => !info || !info.contains(el))
      .map((el) => String(el.className)),
    templateInInfo: (() => {
      const t = row.querySelector(".wave-template");
      return t ? Boolean(info && info.contains(t)) : null;
    })(),
    blockOrder: [...row.children].filter(vis).map((el) => String(el.className)),
    membersBoxRects: memberBox ? memberBox.getClientRects().length : 0,
    visibleMemberRows: [...row.querySelectorAll("[data-wave-member]")].filter(vis).length,
    lineState: { head: headBox, info: infoBox },
  };
}

const playwright = loadPlaywright({ root: path.join(import.meta.dirname, "..") });
if (!playwright) {
  console.log(notRun("the wave card's head line", "playwright is not installed for this node (see tools/browser.mjs)"));
  process.exit(2);
}

const built = await buildFixture({});
seedReaderCard(built.home);
const panel = await startFixturePanel({ home: built.home });
const ledger = { gate: "the wave card's head line (row 930)", at: new Date().toISOString(), title: LONG_TITLE, panels: {} };
let verdict = null;

const openInitiatives = async (page, base) => {
  await openPage(page, base, { selector: "#btn-assistant" });
  await page.waitForSelector("section.project, .topbar", { timeout: 60_000 });
  const open = await page.evaluate(() => {
    const el = document.getElementById("assistant");
    return Boolean(el) && !el.hidden && getComputedStyle(el).display !== "none";
  });
  if (!open) await page.click("#btn-assistant");
  await page.waitForSelector("#assistant:not([hidden])", { timeout: 20_000 });
  await page.click('#as-tabs [data-as-tab="initiatives"]');
  await page.waitForSelector("#as-initiatives .init-card", { timeout: 40_000 });
  const toggles = await page.$$eval("#as-initiatives .init-card [data-init-card-toggle]", (nodes) => nodes.map((n) => n.getAttribute("data-init-card-toggle")));
  for (const id of toggles) {
    const sel = `[data-init-card="${id}"] [data-init-card-toggle]`;
    if ((await page.locator(sel).getAttribute("aria-expanded")) !== "true") await page.locator(sel).click();
  }
  await page.waitForSelector(`[data-wave-id="${FLIP}"] [data-wave-fold]`, { timeout: 30_000 });
};

const columnOf = (page) =>
  page.evaluate(() => {
    const waves = document.querySelector("#as-initiatives .init-waves");
    const pane = document.querySelector("#as-initiatives");
    return { waveColumnW: waves ? waves.clientWidth : null, paneW: pane ? pane.clientWidth : null, zoom: getComputedStyle(document.documentElement).zoom || "1" };
  });

const assertCard = (where, flip, proof, expectColumn) => {
  // ---- 1. the presses on the title line, rightmost ------------------------------------------------------------
  ok(`${where}: the current wave's head is ONE line`, flip.headLines === 1, `head ${flip.head.h}px, lines ${flip.headLines}`);
  ok(`${where}: the title and the four presses share that line`, flip.iconsShareTitleLine === true && flip.actionsShareTitleLine === true, JSON.stringify({ icons: flip.iconsShareTitleLine, actions: flip.actionsShareTitleLine }));
  ok(`${where}: the four presses are drawn`, flip.icons.length === 4, flip.icons.map((i) => i.label.split(" - ")[0]).join(", "));
  ok(`${where}: the presses are to the right of the title`, flip.iconsRightOfTitle === true, `title right ${flip.title.right}, first press ${flip.icons[0] && flip.icons[0].box.x}`);
  ok(`${where}: the four presses are the rightmost content on the line`, near(flip.iconsRightmost, 0, 1), `${flip.iconsRightmost}px from the head's right edge`);
  ok(`${where}: the head is no taller than one chip row`, flip.head.h <= 32, `${flip.head.h}px`);
  // ---- 2. the title gives ----------------------------------------------------------------------------------------
  ok(`${where}: the title is one line, ellipsised rather than wrapped`, flip.titleLines === 1 && flip.titleEllipsis === "ellipsis" && flip.titleWhiteSpace === "nowrap", JSON.stringify({ lines: flip.titleLines, ellipsis: flip.titleEllipsis, white: flip.titleWhiteSpace, clipped: flip.titleClipped }));
  const z = Number(flip.zoom) || 1;
  ok(`${where}: the four presses keep their full width`, flip.icons.every((i) => near(i.box.w, 22 * z, 0.8)), `${flip.icons.map((i) => i.box.w).join(", ")} at zoom ${flip.zoom}`);
  // ---- 3. every chip on the information line --------------------------------------------------------------------
  const want = ["wave-state", "wave-count", "wave-deliver", "wave-current", "wave-gate", "wave-auto", "wave-auto-open"];
  const missing = want.filter((k) => !flip.chips.some((c) => c.cls.includes(k)));
  ok(`${where}: every chip type the card draws is on the information line`, missing.length === 0, missing.length ? `missing ${missing.join(", ")}` : flip.chips.map((c) => c.cls.split(" ").find((x) => /^wave-/.test(x))).join(", "));
  ok(`${where}: both gate chips are on the information line too`, flip.gatesInInfo === true, `gates in info ${flip.gatesInInfo}`);
  ok(`${where}: no chip is drawn outside the information line`, flip.chipsOutsideInfo.length === 0, flip.chipsOutsideInfo.join(", "));
  ok(`${where}: the information line is ONE row at this column`, flip.infoLines === 1, `chips ${flip.chips.length}, rows ${flip.infoLines}`);
  const inside = flip.chips.every((c) => c.box.y >= flip.info.y - 1 && c.box.bottom <= flip.info.bottom + 1);
  ok(`${where}: each chip's box lies inside the information line`, inside, flip.chips.map((c) => `${c.text}:${c.box.y}-${c.box.bottom}`).join(" "));
  const startsLeft = flip.chips.length && near(flip.chips[0].box.x, flip.info.x, 1);
  ok(`${where}: the chips keep their own alignment, starting at the line's left edge`, Boolean(startsLeft), flip.chips[0] ? `${flip.chips[0].text} at ${flip.chips[0].box.x}, line at ${flip.info.x}` : "no chip");
  // ---- 4. a minimised wave is exactly two lines -----------------------------------------------------------------
  const wantH = proof.head.h + proof.info.h + (proof.info.y - (proof.head.y + proof.head.h)) + proof.rowPadding.top + proof.rowPadding.bottom;
  ok(`${where}: a folded wave is exactly TWO lines tall`, near(proof.row.h, wantH, 2.5), `row ${proof.row.h}px = padding ${proof.rowPadding.top}+${proof.rowPadding.bottom} + head ${proof.head.h} + gap ${Math.round(proof.info.y - (proof.head.y + proof.head.h))} + info ${proof.info.h}`);
  ok(`${where}: those two lines are the folded wave's only blocks`, JSON.stringify(proof.blockOrder) === JSON.stringify(["wave-head", "wave-info"]), proof.blockOrder.join(", "));
  ok(`${where}: and its head still carries the four presses on one line`, proof.headLines === 1 && proof.icons.length === 4 && proof.iconsShareTitleLine === true, JSON.stringify({ lines: proof.headLines, icons: proof.icons.length }));
  ok(`${where}: a folded wave draws no member row`, proof.membersBoxRects === 0 && proof.visibleMemberRows === 0, JSON.stringify({ box: proof.membersBoxRects, rows: proof.visibleMemberRows }));
  if (where === "zoom 100") ok(`${where}: the column the card is measured in is the reader's 1304px`, near(expectColumn, 1304, 40), `${expectColumn}px`);
};

try {
  await waitForFixtureRows(panel.base);
  await waitForInitiativesView(panel.base);
  // The floating frame is the reader's geometry: a 1384px float in a 1400px window puts the wave column at 1304px.
  await fetch(`${panel.base}/api/settings/general`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ dockMode: "floating" }),
    signal: AbortSignal.timeout(8000),
  });

  verdict = await withBrowser(
    async ({ browser }) => {
      const atZoom = async (zoom) => {
        return withPage(
          browser,
          async ({ page, pageErrors, consoleErrors }) => {
            await openInitiatives(page, panel.base);
            if (zoom !== 100) await page.evaluate((z) => window.applyZoom(z, { save: false }), zoom);
            const col = await columnOf(page);
            const flip = await page.evaluate(measureWave, FLIP);
            const proof = await page.evaluate(measureWave, PROOF);
            const retire = await page.evaluate(measureWave, "wave-retire");
            const slug = `wave-card-z${zoom}`;
            await page.locator(`[data-wave-id="${FLIP}"]`).screenshot({ path: path.join(SHOTS, `${slug}-open.png`) });
            await page.locator(`[data-wave-id="${PROOF}"]`).screenshot({ path: path.join(SHOTS, `${slug}-folded.png`) });
            await page.locator('[data-init-waves="init_sso"]').screenshot({ path: path.join(SHOTS, `${slug}-lane.png`) });
            // The ledger names the shots RELATIVELY: it is committed beside them, and a drive-letter path is a folder
            // on one machine that no reader can open.
            return { col, flip, proof, retire, health: { pageErrors: [...pageErrors], consoleErrors: [...consoleErrors] }, shots: { open: `${slug}-open.png`, folded: `${slug}-folded.png`, lane: `${slug}-lane.png` } };
          },
          {
            viewport: { width: 1400, height: 1000 },
            deviceScaleFactor: 1,
            initScripts: [
              () => {
                localStorage.setItem("wm.assistantOpen", "1");
                localStorage.setItem("wm.assistantFloat", JSON.stringify({ x: 8, y: 80, w: 1384, h: 900 }));
              },
            ],
          },
        );
      };

      const wide100 = await atZoom(100);
      assertCard("zoom 100", wide100.flip, wide100.proof, wide100.col.waveColumnW);
      ok("zoom 100: the template hint is on the information line, never a line of its own", wide100.retire.templateInInfo === true, JSON.stringify({ inInfo: wide100.retire.templateInInfo, rows: wide100.retire.infoLines }));
      ledger.panels.wide100 = wide100;

      const wide90 = await atZoom(90);
      assertCard("zoom 90", wide90.flip, wide90.proof, wide90.col.waveColumnW);
      ledger.panels.wide90 = wide90;

      // ---- 5. the narrow panel: the presses stay on the line and the title gives -------------------------------
      const narrow = await withPage(
        browser,
        async ({ page, pageErrors, consoleErrors }) => {
          await openInitiatives(page, panel.base);
          const col = await columnOf(page);
          const flip = await page.evaluate(measureWave, FLIP);
          const proof = await page.evaluate(measureWave, PROOF);
          await page.locator(`[data-wave-id="${FLIP}"]`).screenshot({ path: path.join(SHOTS, "wave-card-narrow-open.png") });
          return { col, flip, proof, health: { pageErrors: [...pageErrors], consoleErrors: [...consoleErrors] } };
        },
        {
          viewport: { width: 900, height: 900 },
          deviceScaleFactor: 1,
          initScripts: [
            () => {
              localStorage.setItem("wm.assistantOpen", "1");
              localStorage.setItem("wm.assistantFloat", JSON.stringify({ x: 8, y: 80, w: 900, h: 820 }));
            },
          ],
        },
      );
      ok("narrow: the head is still ONE line, with the four presses on it", narrow.flip.headLines === 1 && narrow.flip.iconsShareTitleLine === true && narrow.flip.icons.length === 4, JSON.stringify({ lines: narrow.flip.headLines, icons: narrow.flip.icons.length, column: narrow.col.waveColumnW }));
      ok("narrow: the presses are still rightmost", near(narrow.flip.iconsRightmost, 0, 1), `${narrow.flip.iconsRightmost}px from the head's right edge`);
      ok("narrow: the title gives rather than pushing the presses off", narrow.flip.titleLines === 1 && narrow.flip.titleEllipsis === "ellipsis", JSON.stringify({ lines: narrow.flip.titleLines, ellipsis: narrow.flip.titleEllipsis }));
      ok("narrow: the information line holds every chip, wrapping only if the column cannot fit it", narrow.flip.chipsOutsideInfo.length === 0 && narrow.flip.gatesInInfo === true && narrow.flip.infoLines >= 1, `rows ${narrow.flip.infoLines}`);
      ledger.panels.narrow = narrow;

      // ---- 6. the fold still works and moves nothing ---------------------------------------------------------
      const folded = await withPage(
        browser,
        async ({ page }) => {
          await openInitiatives(page, panel.base);
          const before = await page.evaluate(measureWave, FLIP);
          await page.locator(`[data-wave-id="${FLIP}"] [data-wave-fold]`).click();
          await page.waitForFunction((id) => document.querySelector(`[data-wave-id="${id}"]`)?.getAttribute("data-wave-folded") === "true", FLIP, { timeout: 15_000 });
          const press = await page.evaluate(measureWave, FLIP);
          await page.locator(`[data-wave-id="${FLIP}"]`).screenshot({ path: path.join(SHOTS, "wave-card-pressed-folded.png") });
          await page.locator(`[data-wave-id="${FLIP}"] [data-wave-fold]`).click();
          await page.waitForFunction((id) => document.querySelector(`[data-wave-id="${id}"]`)?.getAttribute("data-wave-folded") === "false", FLIP, { timeout: 15_000 });
          const again = await page.evaluate(measureWave, FLIP);
          return { before, press, again };
        },
        {
          viewport: { width: 1400, height: 1000 },
          deviceScaleFactor: 1,
          initScripts: [
            () => {
              localStorage.setItem("wm.assistantOpen", "1");
              localStorage.setItem("wm.assistantFloat", JSON.stringify({ x: 8, y: 80, w: 1384, h: 900 }));
            },
          ],
        },
      );
      ok(
        "a press folds the long wave and its own header is the same two lines",
        folded.press.folded === "true" &&
          folded.press.headLines === 1 &&
          folded.press.infoLines === 1 &&
          near(folded.press.info.y - folded.press.head.y, folded.press.head.h + (folded.press.info.y - (folded.press.head.y + folded.press.head.h)), 2.5),
        `head ${folded.press.head.h}px, info ${folded.press.info.h}px, row ${folded.press.row.h}px (its two lanes keep their summaries under the header)`,
      );
      ok("folding moves nothing off the title line", folded.press.icons.length === 4 && folded.press.iconsShareTitleLine === true && near(folded.press.iconsRightmost, 0, 1), `icons ${folded.press.icons.length}`);
      ok("a second press unfolds it and the head is unchanged", folded.again.folded === "false" && near(folded.again.head.h, folded.before.head.h, 0.5) && folded.again.icons.length === 4, `head ${folded.again.head.h}px vs ${folded.before.head.h}px`);
      ledger.panels.pressed = folded;

      // ---- 7. health ---------------------------------------------------------------------------------------
      ok("zero page errors at zoom 100", wide100.health.pageErrors.length === 0, wide100.health.pageErrors.slice(0, 3).join(" | "));
      ok("zero console errors at zoom 100", wide100.health.consoleErrors.length === 0, wide100.health.consoleErrors.slice(0, 3).join(" | "));
      ok("zero page errors in the narrow panel", narrow.health.pageErrors.length === 0, narrow.health.pageErrors.slice(0, 3).join(" | "));
      ok("zero console errors in the narrow panel", narrow.health.consoleErrors.length === 0, narrow.health.consoleErrors.slice(0, 3).join(" | "));

      return {
        column: wide100.col.waveColumnW,
        openHeight: wide100.flip.row.h,
        foldedHeight: wide100.proof.row.h,
        openHeight90: wide90.flip.row.h,
        foldedHeight90: wide90.proof.row.h,
        titleRight: wide100.flip.title.right,
        presses: wide100.flip.icons.map((i) => `${i.label.split(" - ")[0]}@${i.box.x},${i.box.y}`),
      };
    },
    { viewport: { width: 1400, height: 1000 }, deviceScaleFactor: 1 },
  );
} finally {
  await panel.stop();
}

writeFileSync(LEDGER, `${JSON.stringify(ledger, null, 1)}\n`, "utf8");
clearTimeout(watchdog);
console.log(`\n${failures === 0 ? "OK" : "FAILED"}  ${checks - failures}/${checks} checks passed; shots and ledger in ${SHOTS}`);
if (verdict) console.log(`measured: ${JSON.stringify(verdict)}`);
process.exit(failures === 0 ? 0 : 1);
