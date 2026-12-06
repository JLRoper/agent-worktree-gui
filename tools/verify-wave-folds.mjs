#!/usr/bin/env node
// A WAVE FOLDS TO ITS OWN HEADER LINE, AND THE FOLD IS THE READ'S ANSWER (row 921).
//
//   node tools/verify-wave-folds.mjs [--shots <dir>] [--home <dir>]
//
// HARNESS: LIVE GATE
//
// OVER A SYNTHETIC PANE. tools/initiatives-fixture.mjs writes its own home, three waves on init_sso and two assistants'
// queues, and this gate boots its own server.js against that home - the reader's panel on 7331 and its store are never
// touched. The fixture is the shape this gate needs without a second seed: wave-proof (position 1) holds one DONE task
// and is complete, wave-flip (position 2) holds a RUNNING task and is the current wave, wave-retire (position 3) is the
// highest and holds none.
//
// WHAT THIS GATE PROVES, each half a measurement rather than a look:
//
//   1. THE HEAD IS THE FOLD CONTROL (KEY-741984). It carries role=button, tabindex=0, aria-expanded and an
//      aria-controls naming the one hidden box, its line is the station marker, the title and the presses, and no
//      chevron button and no caret glyph is drawn anywhere.
//   2. THE DEFAULT IS THE READ'S: the complete wave starts folded, the wave in flight stays open, and the highest wave
//      stays open - and the route's own read is quoted beside the DOM so a wrong rule cannot pass as a drawing choice.
//   3. A FOLDED WAVE KEEPS ITS NUMBER, ITS NAME, ITS GATE CHIPS AND ITS MEMBER COUNT, all with a real box.
//   4. A FOLDED WAVE'S MEMBERS ARE NOT REACHABLE BY TAB. Its member box has no rects, a member button inside it cannot
//      take focus, and a Tab walk that starts on the folded wave's head never lands on one of its members.
//   5. A PRESS FOLDS ONE WAVE AND TOUCHES NO SIBLING, a second press unfolds it, a repaint keeps the reader's press,
//      and a reload starts from the read again (the fold is computed on every load, never remembered).
//   6. A FOLDED WAVE IS THE SAME TWO BLOCKS AT ANY LANE COUNT (row 947): the two-lane wave folded draws its head and
//      its information line and nothing else, its lane heads and join note included, and it is as tall as the one-lane
//      wave folded. One press brings the whole lane drawing back as one block of body.
//   7. A CLICK ON THE CENTRE OF THE TITLE TEXT FOLDS ITS WAVE, and Enter and Space on the focused head toggle it with
//      the focus left on the head after the in-place paint.
//   8. A PRESS ON THE WAVE'S OWN PENCIL KEEPS ITS JOB AND DOES NOT FOLD: the edit form opens and the wave stays open.
//   9. A DRAG THAT SELECTS TEXT ON THE HEAD DOES NOT FOLD ON ITS RELEASE.
//
// Exit codes: 0 every check held; 1 one failed; 2 the run could not measure what it claims (no Playwright, no fixture,
// no card). Nothing here needs the reader's panel, a gateway or a network.
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { buildFixture, startFixturePanel, waitForFixtureRows, waitForInitiativesView } from "./initiatives-fixture.mjs";

const WATCHDOG_MS = Number(process.env.PANEL_VERIFY_WATCHDOG_MS || 240_000);
const watchdog = setTimeout(() => {
  try {
    process.stderr.write(`WATCHDOG: ${WATCHDOG_MS}ms elapsed without the run finishing - see the last line printed above.\n`);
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
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SHOTS = path.resolve(opt("--shots", path.join(os.tmpdir(), "wag", "wave-folds-shots")));
mkdirSync(SHOTS, { recursive: true });
const shot = (slug) => path.join(SHOTS, `${slug}.png`);
const HOME = opt("--home", "");

// The synthetic pane's own facts: this initiative, and the three waves tools/initiatives-fixture.mjs writes.
const SSO = "init_sso";
const PROOF = "wave-proof";
const FLIP = "wave-flip";
const RETIRE = "wave-retire";

const playwright = loadPlaywright({ root: path.join(import.meta.dirname, "..") });
if (!playwright) {
  console.log(notRun("the wave fold", "playwright is not installed for this node (see tools/browser.mjs)"));
  process.exit(2);
}

const built = await buildFixture(HOME ? { home: path.resolve(HOME) } : {});
const panel = await startFixturePanel({ home: built.home });
let verdict = null;
try {
  await waitForFixtureRows(panel.base);
  const view = await waitForInitiativesView(panel.base);
  const read = await fetch(`${panel.base}/api/initiatives`, { headers: { accept: "application/json" } }).then((r) => r.json());
  const sso = (read.initiatives || []).find((i) => i.id === SSO);
  const waves = Array.isArray(sso && sso.waves) ? sso.waves : [];
  const byId = (id) => waves.find((w) => w.id === id) || null;
  const members = (id) => (byId(id)?.members || []).map((m) => m.state);
  ok("the route draws the three waves this gate measures", [PROOF, FLIP, RETIRE].every((id) => byId(id)), waves.map((w) => `${w.id}:${w.position}`).join(", "));
  eq("wave-proof's members are all DONE, so the read calls it complete", members(PROOF), ["done"]);
  ok("wave-flip holds a task in flight", members(FLIP).some((s) => s === "running"), members(FLIP).join(", "));
  eq("wave-flip is the store's current wave, and wave-retire is the highest position", [sso.waveCurrentId, byId(RETIRE)?.position], [FLIP, 3]);

  verdict = await withBrowser(
    async ({ page, pageErrors, consoleErrors }) => {
      const openTab = async () => {
        const floatOpen = await page.evaluate(() => {
          const el = document.getElementById("assistant");
          return Boolean(el) && !el.hidden && getComputedStyle(el).display !== "none";
        });
        if (!floatOpen) await page.click("#btn-assistant");
        await page.waitForSelector("#assistant:not([hidden])", { timeout: 20_000 });
        await page.click('#as-tabs [data-as-tab="initiatives"]');
        await page.waitForSelector("#as-initiatives .init-card", { timeout: 40_000 });
      };
      // Every card opened, so the wave lane of init_sso is on the page. A card's own fold is not this gate's subject.
      const openEveryCard = async () => {
        const toggles = await page.$$eval("#as-initiatives .init-card [data-init-card-toggle]", (nodes) => nodes.map((n) => n.getAttribute("data-init-card-toggle")));
        for (const id of toggles) {
          const sel = `[data-init-card="${id}"] [data-init-card-toggle]`;
          if ((await page.locator(sel).getAttribute("aria-expanded")) !== "true") await page.locator(sel).click();
        }
        await page.waitForFunction(
          () => [...document.querySelectorAll("#as-initiatives .init-card [data-init-card-toggle]")].every((n) => n.getAttribute("aria-expanded") === "true"),
          undefined,
          { timeout: 20_000 },
        );
        return toggles;
      };
      // One wave as the DOM draws it: the head's own words, the head's control state, and whether its member box has a box.
      const readWave = (id) =>
        page.evaluate((waveId) => {
          const row = document.querySelector(`[data-wave-id="${waveId}"]`);
          if (!row) return { missing: true };
          const head = row.querySelector("[data-wave-fold]");
          const box = row.querySelector("[data-wave-members-box]");
          const visible = (el) => Boolean(el) && el.getClientRects().length > 0 && getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden";
          const text = (el) => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");
          return {
            missing: false,
            folded: row.getAttribute("data-wave-folded"),
            expanded: head ? head.getAttribute("aria-expanded") : null,
            controls: head ? head.getAttribute("aria-controls") : "",
            role: head ? head.getAttribute("role") : null,
            tabindex: head ? head.getAttribute("tabindex") : null,
            headActs: row.querySelectorAll(".wave-fold, .wave-caret").length,
            pos: text(row.querySelector(".wave-pos")),
            posVisible: visible(row.querySelector(".wave-pos")),
            title: text(row.querySelector(".wave-title")),
            titleVisible: visible(row.querySelector(".wave-title")),
            gates: [...row.querySelectorAll("[data-wave-gate]")].filter(visible).length,
            count: text(row.querySelector("[data-wave-count]")),
            countVisible: visible(row.querySelector("[data-wave-count]")),
            boxHidden: Boolean(box && box.hasAttribute("hidden")),
            boxInert: Boolean(box && box.hasAttribute("inert")),
            boxRects: box ? box.getClientRects().length : 0,
            memberRects: [...row.querySelectorAll("[data-wave-member]")].filter(visible).length,
          };
        }, id);

      await openPage(page, panel.base, { selector: "#projects" });
      await openTab();
      const cards = await openEveryCard();
      ok("the fixture's cards are drawn and opened", cards.length >= 1, cards.join(", "));
      await page.waitForSelector(`[data-wave-id="${PROOF}"] [data-wave-fold]`, { timeout: 20_000 });

      // ---- 1. THE HEAD IS THE FOLD CONTROL, AND NO CHEVRON IS DRAWN ------------------------------------------------
      const shape = await page.evaluate((waveId) => {
        const row = document.querySelector(`[data-wave-id="${waveId}"]`);
        const head = row?.querySelector(".wave-head");
        if (!head) return null;
        const order = [...head.children].map((n) => n.className || n.tagName.toLowerCase());
        const title = head.querySelector(".wave-title");
        return {
          order,
          folded: row.getAttribute("data-wave-folded"),
          role: head.getAttribute("role"),
          tabindex: head.getAttribute("tabindex"),
          expanded: head.getAttribute("aria-expanded"),
          controls: head.getAttribute("aria-controls"),
          title: title ? title.textContent.replace(/\s+/g, " ").trim() : "",
        };
      }, PROOF);
      eq("the wave head is the marker, the title and the presses, in that order", shape ? shape.order : null, ["wave-pos", "wave-title", "wave-actions"]);
      ok(
        "the head is the fold control: role=button, a tab stop, its state, and the one box it hides",
        Boolean(shape) && shape.role === "button" && shape.tabindex === "0" && shape.expanded === (shape.folded === "true" ? "false" : "true") && shape.controls === `wave-members-${PROOF}` && shape.title.length > 0,
        JSON.stringify(shape),
      );
      const chevrons = await page.$$eval("#as-initiatives [data-init-waves] .wave-fold, #as-initiatives [data-init-waves] .wave-caret", (nodes) => nodes.length);
      eq("no chevron button and no caret glyph is drawn anywhere on the lane", chevrons, 0);

      // ---- 2. THE DEFAULT IS THE READ'S -----------------------------------------------------------------------------
      const fresh = { proof: await readWave(PROOF), flip: await readWave(FLIP), retire: await readWave(RETIRE) };
      ok("wave-proof is complete, so it starts folded", fresh.proof.folded === "true" && fresh.proof.expanded === "false" && fresh.proof.boxHidden && fresh.proof.boxRects === 0, JSON.stringify(fresh.proof));
      ok("wave-flip is in flight, so it starts open", fresh.flip.folded === "false" && fresh.flip.expanded === "true" && fresh.flip.boxRects > 0, JSON.stringify({ folded: fresh.flip.folded, rects: fresh.flip.boxRects }));
      ok("wave-retire is the highest position, so it starts open however its members read", fresh.retire.folded === "false" && fresh.retire.expanded === "true", JSON.stringify({ folded: fresh.retire.folded }));
      await page.screenshot({ path: shot("01-fresh-defaults") });
      // The lane's own box, so the summary's two lines can be looked at rather than only measured.
      await page.locator('[data-init-waves="init_sso"]').screenshot({ path: shot("01b-wave-lane") });

      // ---- 3. THE FOLDED LINE KEEPS EVERYTHING BUT THE ROWS ---------------------------------------------------------
      eq(
        "a folded wave keeps its number, its name, both gate chips and its member count",
        [fresh.proof.pos, fresh.proof.title.length > 0, fresh.proof.gates, fresh.proof.count],
        ["W1", true, 2, "1 task"],
      );
      ok(
        "all four of those are drawn, not merely present in the markup",
        fresh.proof.posVisible && fresh.proof.titleVisible && fresh.proof.countVisible,
        JSON.stringify({ pos: fresh.proof.posVisible, title: fresh.proof.titleVisible, count: fresh.proof.countVisible }),
      );
      eq("and it hides only the member rows", [fresh.proof.memberRects, fresh.proof.boxRects], [0, 0]);

      // ---- 4. A FOLDED WAVE'S MEMBERS ARE NOT REACHABLE BY TAB ------------------------------------------------------
      const focusTry = await page.evaluate((waveId) => {
        const row = document.querySelector(`[data-wave-id="${waveId}"]`);
        const box = row?.querySelector("[data-wave-members-box]");
        const target = row?.querySelector("[data-wave-member] .wave-member-title, [data-wave-member] button, [data-wave-member] a");
        if (!box || !target) return { found: false };
        target.focus();
        return {
          found: true,
          took: document.activeElement === target,
          inside: Boolean(document.activeElement && box.contains(document.activeElement)),
          inert: box.hasAttribute("inert"),
          rects: box.getClientRects().length,
        };
      }, PROOF);
      ok("a member button inside a folded wave cannot take focus", focusTry.found && !focusTry.took && !focusTry.inside, JSON.stringify(focusTry));
      ok("its box is inert as well as hidden", focusTry.inert === true && focusTry.rects === 0, JSON.stringify({ inert: focusTry.inert, rects: focusTry.rects }));

      await page.locator(`[data-wave-id="${PROOF}"] [data-wave-fold]`).focus();
      const walk = [];
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press("Tab");
        walk.push(
          await page.evaluate((waveId) => {
            const active = document.activeElement;
            const row = document.querySelector(`[data-wave-id="${waveId}"]`);
            const box = row?.querySelector("[data-wave-members-box]");
            // The claim is about the MEMBER rows, not the wave's own controls: the head, the deliverables chip and
            // Edit/Up/Down/Delete are the row's head line and keep their place in the tab order on a folded wave.
            return { inMembers: Boolean(active && box && box.contains(active)), tag: active ? active.tagName.toLowerCase() : "", cls: active ? String(active.className || "").slice(0, 40) : "" };
          }, PROOF),
        );
      }
      ok("six Tab presses from the folded wave's head never land in its member rows", walk.every((step) => !step.inMembers), walk.map((s) => `${s.tag}.${s.cls}`).join(" > "));

      // ---- 5. ONE PRESS FOLDS ONE WAVE ------------------------------------------------------------------------------
      await page.locator(`[data-wave-id="${FLIP}"] .wave-title`).click();
      await page.waitForFunction((id) => document.querySelector(`[data-wave-id="${id}"]`)?.getAttribute("data-wave-folded") === "true", FLIP, { timeout: 15_000 });
      const pressed = { proof: await readWave(PROOF), flip: await readWave(FLIP), retire: await readWave(RETIRE) };
      ok("a press folds the wave it is on", pressed.flip.folded === "true" && pressed.flip.expanded === "false" && pressed.flip.boxRects === 0 && pressed.flip.memberRects === 0, JSON.stringify({ folded: pressed.flip.folded, rects: pressed.flip.boxRects }));
      eq("and leaves its siblings exactly as they were", [pressed.proof.folded, pressed.retire.folded], ["true", "false"]);
      await page.screenshot({ path: shot("02-pressed-wave-flip") });

      await page.locator("#as-initiatives [data-init-refresh]").click();
      await page.waitForFunction((id) => document.querySelector(`[data-wave-id="${id}"]`)?.getAttribute("data-wave-folded") === "true", FLIP, { timeout: 25_000 });
      const afterPaint = { proof: await readWave(PROOF), flip: await readWave(FLIP) };
      eq("a repaint keeps the reader's press", [afterPaint.proof.folded, afterPaint.flip.folded], ["true", "true"]);

      // ---- 6. A FOLDED WAVE IS THE SAME TWO BLOCKS AT ANY LANE COUNT -------------------------------------------------
      // ROW 947. Row 921 promised two lines and row 930's head made that literal for the head; the lane drawing still
      // put a summary strip (three or more lanes) or the lane heads (two lanes) above the hidden rows. The rule is now
      // the literal one: the fold hides the wave's whole body, so a two-lane wave and a one-lane wave folded are the
      // same two blocks and the same height. wave-flip carries the fixture's two named lanes; wave-proof carries one.
      const blocksOf = (id) =>
        page.evaluate((waveId) => {
          const row = document.querySelector(`[data-wave-id="${waveId}"]`);
          if (!row) return { missing: true };
          const visible = (el) => Boolean(el) && el.getClientRects().length > 0 && getComputedStyle(el).display !== "none" && getComputedStyle(el).visibility !== "hidden";
          const blocks = [...row.children].filter(visible);
          return {
            missing: false,
            folded: row.getAttribute("data-wave-folded"),
            blocks: blocks.length,
            classes: blocks.map((n) => String(n.className || n.tagName.toLowerCase())),
            height: Math.round(row.getBoundingClientRect().height),
            laneSummaries: [...row.querySelectorAll(".wave-lane-sum")].filter(visible).length,
            laneHeads: [...row.querySelectorAll(".wave-lane")].filter(visible).length,
            laneMembers: [...row.querySelectorAll("[data-wave-member]")].filter(visible).length,
            join: [...row.querySelectorAll("[data-wave-join]")].filter(visible).length,
            controls: row.querySelector("[data-wave-fold]")?.getAttribute("aria-controls") || "",
            bodyRects: [...row.querySelectorAll(".wave-body")].reduce((n, el) => n + el.getClientRects().length, 0),
            bodyHeight: Math.round(row.querySelector(".wave-body")?.getBoundingClientRect().height || 0),
          };
        }, id);

      const twoFolded = await blocksOf(FLIP);
      const oneFolded = await blocksOf(PROOF);
      eq("a folded two-lane wave is exactly its head and its information line", [twoFolded.blocks, twoFolded.classes], [2, ["wave-head", "wave-info"]]);
      eq("and none of its lane drawing survives the fold", [twoFolded.laneSummaries, twoFolded.laneHeads, twoFolded.laneMembers, twoFolded.join, twoFolded.bodyRects], [0, 0, 0, 0, 0]);
      ok("the head names the one body it hides", twoFolded.controls === `wave-body-${FLIP}`, twoFolded.controls);
      eq("a folded single-lane wave draws the same two blocks", [oneFolded.blocks, oneFolded.classes], [2, ["wave-head", "wave-info"]]);

      await page.locator(`[data-wave-id="${FLIP}"] .wave-info .wave-state`).click();
      await page.waitForFunction((id) => document.querySelector(`[data-wave-id="${id}"]`)?.getAttribute("data-wave-folded") === "false", FLIP, { timeout: 15_000 });
      const twoOpen = await blocksOf(FLIP);
      ok(
        "one press brings the whole lane drawing back, one block of body",
        twoOpen.blocks === 3 && twoOpen.laneHeads > 0 && twoOpen.laneMembers > 0 && twoOpen.join > 0 && twoOpen.bodyRects > 0,
        JSON.stringify({ blocks: twoOpen.blocks, heads: twoOpen.laneHeads, members: twoOpen.laneMembers, join: twoOpen.join }),
      );
      // The height arithmetic is the proof that the fold hides the lane drawing and NOTHING ELSE: what the press
      // removes is the body block plus the margin above it, and a lane summary or a lane head left behind would make
      // the removed height smaller than the body it is measured against.
      const removed = twoOpen.height - twoFolded.height;
      ok(
        "folding a two-lane wave removes exactly its body, so no lane line is left above the fold",
        Math.abs(removed - twoOpen.bodyHeight) <= 14,
        `${removed}px removed, body ${twoOpen.bodyHeight}px, ${twoFolded.height}px folded and ${twoOpen.height}px open`,
      );

      // ---- 7. THE TITLE'S CENTRE FOLDS, AND THE KEYBOARD TOGGLES WITH FOCUS KEPT ------------------------------------
      // KEY-741984. wave-retire is the highest wave, open by the read, and none of the presses above touched it.
      const retireTitle = page.locator(`[data-wave-id="${RETIRE}"] .wave-title`);
      const titleBox = await retireTitle.boundingBox();
      ok("the title text has a box to aim at", Boolean(titleBox) && titleBox.width > 20 && titleBox.height > 8, JSON.stringify(titleBox));
      await retireTitle.click({ position: { x: Math.round(titleBox.width / 2), y: Math.round(titleBox.height / 2) } });
      await page.waitForFunction((id) => document.querySelector(`[data-wave-id="${id}"]`)?.getAttribute("data-wave-folded") === "true", RETIRE, { timeout: 15_000 });
      const byTitle = await readWave(RETIRE);
      ok(
        "a click on the centre of the title text folds its wave in place",
        byTitle.folded === "true" && byTitle.expanded === "false" && byTitle.boxRects === 0 && byTitle.memberRects === 0,
        JSON.stringify({ folded: byTitle.folded, expanded: byTitle.expanded, rects: byTitle.boxRects }),
      );
      // FOCUS STAYS ON THE HEAD: the in-place paint moves attributes and the member boxes, never the head element.
      const headFocused = () => page.evaluate((id) => document.activeElement === document.querySelector(`[data-wave-id="${id}"] .wave-head`), RETIRE);
      await page.locator(`[data-wave-id="${RETIRE}"] .wave-head`).focus();
      ok("the head takes focus, so the summary is one Tab stop", (await headFocused()) && (await readWave(RETIRE)).tabindex === "0");
      await page.keyboard.press("Enter");
      await page.waitForFunction((id) => document.querySelector(`[data-wave-id="${id}"]`)?.getAttribute("data-wave-folded") === "false", RETIRE, { timeout: 15_000 });
      ok("Enter on the focused head unfolds it, and the focus is still on the head after the paint", await headFocused());
      await page.keyboard.press("Space");
      await page.waitForFunction((id) => document.querySelector(`[data-wave-id="${id}"]`)?.getAttribute("data-wave-folded") === "true", RETIRE, { timeout: 15_000 });
      ok("Space folds it again, and the focus is still on the head", await headFocused());
      await page.keyboard.press("Enter");
      await page.waitForFunction((id) => document.querySelector(`[data-wave-id="${id}"]`)?.getAttribute("data-wave-folded") === "false", RETIRE, { timeout: 15_000 });
      await page.screenshot({ path: shot("04-title-click-and-keyboard") });

      // ---- 8. A PRESS ON THE WAVE'S OWN PENCIL KEEPS ITS JOB AND DOES NOT FOLD --------------------------------------
      await page.locator(`[data-wave-id="${RETIRE}"] [data-wave-edit]`).click();
      await page.waitForSelector(`[data-wave-form="${SSO}"]`, { timeout: 10_000 });
      const byPencil = await readWave(RETIRE);
      ok("the pencil opens its edit form and the wave stays open", byPencil.folded === "false" && byPencil.expanded === "true", JSON.stringify({ folded: byPencil.folded }));
      await page.locator(`[data-wave-form="${SSO}"] [data-wave-cancel]`).click();
      await page.waitForFunction((sel) => !document.querySelector(sel), `[data-wave-form="${SSO}"]`, { timeout: 10_000 });

      // ---- 9. A DRAG THAT SELECTS TEXT ON THE HEAD DOES NOT FOLD ON ITS RELEASE ------------------------------------
      await retireTitle.scrollIntoViewIfNeeded();
      const dragBox = await retireTitle.boundingBox();
      await page.mouse.move(dragBox.x + 3, dragBox.y + dragBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(dragBox.x + dragBox.width - 3, dragBox.y + dragBox.height / 2, { steps: 12 });
      await page.mouse.up();
      const byDrag = await readWave(RETIRE);
      ok("a drag across the title's text does not fold on its release", byDrag.folded === "false" && byDrag.expanded === "true", JSON.stringify({ folded: byDrag.folded }));
      // THE SELECTION GUARD IS PROVED IN THE BROWSER TOO. The Initiatives pane carries `user-select: none`
      // (public/initiatives.css), so no drag there selects text; the harness lifts that rule on this one head, makes a
      // selection a reader's browser could hold, and presses the title with it standing.
      const selectedText = await page.evaluate((id) => {
        const head = document.querySelector(`[data-wave-id="${id}"] .wave-head`);
        const title = head.querySelector(".wave-title");
        head.style.userSelect = "text";
        const range = document.createRange();
        range.selectNodeContents(title);
        const selection = document.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        return selection.toString();
      }, RETIRE);
      // A press that started elsewhere must not keep a stale pointerdown alive: the guard under test is the selection.
      await page.evaluate(() => document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
      await page.evaluate((id) => document.querySelector(`[data-wave-id="${id}"] .wave-title`).click(), RETIRE);
      const bySelection = await readWave(RETIRE);
      ok(
        "a live selection on the head blocks the press, so a selecting drag can never fold",
        selectedText.trim().length > 0 && bySelection.folded === "false" && bySelection.expanded === "true",
        JSON.stringify({ selected: selectedText.slice(0, 32), folded: bySelection.folded }),
      );
      await page.evaluate((id) => {
        document.getSelection()?.removeAllRanges();
        const head = document.querySelector(`[data-wave-id="${id}"] .wave-head`);
        if (head) head.style.userSelect = "";
      }, RETIRE);
      // THE CONTROL: with no selection, the same dispatched press folds, so the block above is the selection itself.
      await page.evaluate((id) => document.querySelector(`[data-wave-id="${id}"] .wave-title`).click(), RETIRE);
      await page.waitForFunction((id) => document.querySelector(`[data-wave-id="${id}"]`)?.getAttribute("data-wave-folded") === "true", RETIRE, { timeout: 15_000 });
      ok("with no selection the same pressed title folds, so the guard is the selection and not a dead press", (await readWave(RETIRE)).folded === "true");

      await page.reload({ waitUntil: "domcontentloaded" });
      await page.waitForSelector("#projects", { timeout: 40_000 });
      await openTab();
      await openEveryCard();
      await page.waitForSelector(`[data-wave-id="${PROOF}"] [data-wave-fold]`, { timeout: 20_000 });
      const reloaded = { proof: await readWave(PROOF), flip: await readWave(FLIP) };
      eq("a reload starts from the read again: the default is computed, never remembered", [reloaded.proof.folded, reloaded.flip.folded], ["true", "false"]);
      await page.screenshot({ path: shot("03-reload-defaults") });

      // ---- health --------------------------------------------------------------------------------------------------
      ok("zero page errors and zero console errors", pageErrors.length === 0 && consoleErrors.length === 0, [...pageErrors, ...consoleErrors].slice(0, 3).join(" | "));
      return { waves: waves.length, cards: cards.length, walk };
    },
    { viewport: { width: 1440, height: 900 } },
  );
} finally {
  await panel.stop();
}

clearTimeout(watchdog);
console.log(`\n${failures === 0 ? "OK" : "FAILED"}  ${checks - failures}/${checks} checks passed; shots in ${SHOTS}`);
if (verdict) console.log(`measured: ${JSON.stringify(verdict)}`);
process.exit(failures === 0 ? 0 : 1);
