#!/usr/bin/env node
// CAPTURE, not gate: the initiative card's four head controls, photographed and measured at a wide and a medium pane,
// on an open card and a folded one, with the keyboard order and the disabled ends read out of the same paint.
//
//   node tools/capture-initiatives-card-controls.mjs --label after --out docs/reports/initiatives-card-controls/after
//   node tools/capture-initiatives-card-controls.mjs --label before --root <a git archive of the old tree> \
//        --out docs/reports/initiatives-card-controls/before
//
// WHY --root. A before-and-after pair has to photograph the SAME fixture through two trees: `--root` boots `server.js`
// out of another checkout (a `git archive` of the code before the change) while this file, the fixture and the browser
// bootstrap come from the tree under test. That is how the change is measured instead of remembered.
//
// WHAT IT MEASURES, per pane width:
//   * the four buttons' data keys, order, x positions and right edge, so "right-justified, in the order edit, up,
//     down, archive" is a number and not a sentence;
//   * each button's text content (`""` is the ask: symbols only), its aria-label and its title;
//   * the title's box width, height and line count, so a title that wrapped one line earlier at the medium pane is a
//     failing row rather than a reviewer's impression;
//   * the disabled ends (the first card's up, the last card's down) and, after a real Pin press, both arrows on a
//     pinned card;
//   * the keyboard order of the four, reached by Tab from the card's own title button.
//
// Exit: 0 captures and a ledger written; 2 Playwright is not installed; 1 a check failed or something threw.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, notRun, openPage, withBrowser, withPage } from "./browser.mjs";
import { buildFixture, defaultHome, startFixturePanel, waitForFixtureRows, waitForInitiativesView } from "./initiatives-fixture.mjs";
import { captureDir } from "./capture-dir.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const LABEL = String(opt("--label", "after"));
const OUT = captureDir(`initiatives-card-controls/${LABEL}`, `docs/reports/initiatives-card-controls/${LABEL}`);
const HOME = path.resolve(opt("--home", path.join(defaultHome(), `controls-${LABEL}`)));
const ROOT = path.resolve(opt("--root", path.join(HERE, "..")));
// The panes the ask names, plus the two the reader actually meets: WIDE is 1384px (the floating frame at its widest, so
// the card takes its two-column drawing), MEDIUM is 902px (the widest docked rail, single column), 660 is the docked
// rail at a 900px window, and 480 is the rail a reader who never touches the dock reads. A control group that costs the
// title a line anywhere is worth knowing about, even where the ask names only two panes.
const WIDTHS = String(opt("--widths", "480,660,902,1384"))
  .split(",")
  .map((n) => Number(n.trim()))
  .filter((n) => Number.isFinite(n) && n > 0);

let failures = 0;
const ok = (name, cond, extra = "") => {
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const note = (s) => console.log(`      ${s}`);

const openInitiatives = async (page, base) => {
  await openPage(page, base, { selector: "#btn-assistant" });
  await page.waitForSelector("section.project, .topbar", { timeout: 60_000 });
  const open = await page.evaluate(() => {
    const el = document.getElementById("assistant");
    return Boolean(el) && !el.hidden && getComputedStyle(el).display !== "none";
  });
  if (!open) await page.click("#btn-assistant");
  await page.waitForSelector("#assistant:not([hidden])", { timeout: 15_000 });
  const selected = await page.evaluate(() => document.querySelector('#as-tabs [data-as-tab="initiatives"]')?.getAttribute("aria-selected") === "true");
  if (!selected) await page.click('#as-tabs [data-as-tab="initiatives"]');
  await page.waitForSelector("#as-initiatives:not(.hidden)", { timeout: 15_000 });
  await page.waitForFunction(() => document.querySelectorAll("#as-initiatives .init-card").length >= 4, null, { timeout: 30_000 });
};

// One read of the painted card: the head, the group, the title's box, and whether the facts row still carries any of
// the four (it must not).
const readCards = (page) =>
  page.evaluate(() => {
    const round = (n) => Math.round(n * 10) / 10;
    return [...document.querySelectorAll("#as-initiatives .init-card")].map((card) => {
      const head = card.querySelector(".init-head");
      const titleBtn = card.querySelector(".init-head-btn");
      const title = card.querySelector(".init-title");
      const acts = card.querySelector(".init-acts");
      const cs = title ? getComputedStyle(title) : null;
      const lh = cs ? parseFloat(cs.lineHeight) : 0;
      const tb = title ? title.getBoundingClientRect() : null;
      return {
        id: String(card.dataset.initCard || ""),
        folded: card.classList.contains("is-titlecard"),
        cardW: round(card.getBoundingClientRect().width),
        headW: head ? round(head.getBoundingClientRect().width) : null,
        headRight: head ? round(head.getBoundingClientRect().right) : null,
        titleX: tb ? round(tb.x) : null,
        titleW: tb ? round(tb.width) : null,
        titleH: tb ? round(tb.height) : null,
        titleLines: tb && lh ? Math.round(tb.height / lh) : null,
        headBtnW: titleBtn ? round(titleBtn.getBoundingClientRect().width) : null,
        acts: acts
          ? {
              x: round(acts.getBoundingClientRect().x),
              right: round(acts.getBoundingClientRect().right),
              w: round(acts.getBoundingClientRect().width),
              buttons: [...acts.querySelectorAll("button")].map((b) => ({
                key: Object.keys(b.dataset)[0] || "",
                text: String(b.textContent || "").trim(),
                disabled: b.disabled === true,
                label: b.getAttribute("aria-label"),
                title: b.getAttribute("title"),
                svg: Boolean(b.querySelector("svg.wave-icon")),
                x: round(b.getBoundingClientRect().x),
                w: round(b.getBoundingClientRect().width),
              })),
            }
          : null,
        chipsCarryStray: Boolean(
          card.querySelector(".init-chips [data-init-edit], .init-chips [data-init-archive], .init-chips .init-order, .init-chips .init-arrow"),
        ),
      };
    });
  });

const shotCard = async (page, slug, id, { pad = 14 } = {}) => {
  const box = await page.evaluate((cardId) => {
    const card = document.querySelector(`#as-initiatives [data-init-card="${cardId}"]`);
    if (!card) return null;
    card.scrollIntoView({ block: "start" });
    const r = card.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }, id);
  if (!box) throw new Error(`no card ${id} to shoot`);
  await page.waitForTimeout(120);
  const vp = page.viewportSize();
  const x = Math.max(0, Math.floor(box.x - pad));
  const y = Math.max(0, Math.floor(box.y - pad));
  const file = path.join(OUT, `${slug}.png`);
  await page.screenshot({
    path: file,
    clip: {
      x,
      y,
      width: Math.min(vp.width - x, Math.ceil(box.width + pad * 2)),
      height: Math.min(vp.height - y, Math.ceil(box.height + pad * 2)),
    },
  });
  note(`shot ${path.basename(file)} (${id})`);
  // A RELATIVE path in the ledger: a drive letter exists on exactly one machine, and this repo's pre-push hook
  // refuses a committed one (tools/absolute-paths.mjs). The report beside it opens the file by that relative name.
  return `${path.basename(OUT)}/${path.basename(file)}`;
};

// The four controls are read straight from the keyboard: focus the title button, then Tab four times. That loop is
// Playwright's (below), because a synthetic Tab event moves no focus in a real browser.

let panel = null;
try {
  mkdirSync(OUT, { recursive: true });
  console.log(`label:  ${LABEL}`);
  console.log(`root:   ${ROOT.replace(/\\/g, "/")}`);
  console.log(`home:   ${HOME.replace(/\\/g, "/")}`);
  console.log(`out:    ${OUT.replace(/\\/g, "/")}`);

  await buildFixture({ home: HOME, reset: true });
  panel = await startFixturePanel({ home: HOME, root: ROOT });
  console.log(`panel: ${panel.base} (pid ${panel.pid})`);
  await waitForFixtureRows(panel.base);
  const view = await waitForInitiativesView(panel.base);
  const longId = (view.initiatives || []).slice().sort((a, b) => String(b.title || "").length - String(a.title || "").length)[0]?.id || "init_sso";
  note(`four initiatives: ${(view.initiatives || []).map((i) => `${i.id}(${String(i.title || "").length})`).join(", ")}`);

  const playwright = loadPlaywright();
  let ledger = null;
  if (!playwright) {
    console.log(notRun("the card-control captures", "playwright is not installed for this node (see tools/browser.mjs)"));
    process.exitCode = 2;
  } else {
    ledger = await withBrowser(
      async ({ browser }) => {
        // The provenance is named, not typed as a path: an absolute folder is refused by the pre-push hook, and the
        // fixture home is scratch that is gone by the next run anyway.
        const out = { label: LABEL, root: path.resolve(ROOT) === path.resolve(HERE, "..") ? "<the tree under test>" : "<a git archive of main under scratch>", at: new Date().toISOString(), home: "<a scratch home, removed after the run>", widths: {}, shots: [] };
        for (const width of WIDTHS) {
          await withPage(
            browser,
            async ({ page }) => {
              await openInitiatives(page, panel.base);
              const rail = await page.evaluate(() => Math.round(document.getElementById("assistant").getBoundingClientRect().width));
              const cards = await readCards(page);
              const first = cards[0];
              const last = cards[cards.length - 1];
              note(`pane ${width}: rail ${rail}px, ${cards.length} cards`);
              ok(`[${width}] the rail reached the asked pane`, Math.abs(rail - width) <= 24, `asked ${width}, rail ${rail}`);

              // THE GROUP, ON EVERY CARD. Four buttons, in the asked order, no words, right-justified at the head's
              // right edge, every name still in the page.
              const asks = ["initEdit", "initUp", "initDown", "initArchive"];
              for (const card of cards) {
                const buttons = card.acts?.buttons || [];
                ok(
                  `[${width}] ${card.id}${card.folded ? " (folded)" : " (open)"} carries the four controls in order`,
                  buttons.map((b) => b.key).join(",") === asks.join(","),
                  buttons.map((b) => b.key || "?").join(",") || "none",
                );
                ok(
                  `[${width}] ${card.id} draws symbols only`,
                  buttons.length === 4 && buttons.every((b) => b.text === "" && b.svg),
                  buttons.map((b) => JSON.stringify(b.text)).join(" "),
                );
                ok(
                  `[${width}] ${card.id} keeps a sentence on every button`,
                  buttons.every((b) => (b.label || "").length > 20 && (b.title || "").length > 20),
                  buttons.map((b) => (b.label || "").length).join("/"),
                );
                ok(
                  `[${width}] ${card.id}'s group is right-justified at the head's right edge`,
                  Boolean(card.acts) && Math.abs((card.acts.right || 0) - (card.headRight || 0)) <= 1.5,
                  `group right ${card.acts?.right}, head right ${card.headRight}`,
                );
                ok(`[${width}] ${card.id}'s facts row carries none of the four`, card.chipsCarryStray === false);
              }
              // THE ENDS: the first card cannot go up, the last cannot go down, and it is the DISABLED rule doing it.
              ok(`[${width}] the first card's up is disabled`, first?.acts?.buttons[1]?.disabled === true, `card ${first?.id}`);
              ok(`[${width}] the last card's down is disabled`, last?.acts?.buttons[2]?.disabled === true, `card ${last?.id}`);
              ok(
                `[${width}] a card in the middle of the list keeps both arrows live`,
                cards.slice(1, -1).some((c) => c.acts?.buttons[1]?.disabled === false && c.acts?.buttons[2]?.disabled === false),
              );

              // THE KEYBOARD: Tab from the title button stops on edit, up, down, archive, in that order - on a card
              // whose two arrows are live, because a DISABLED button is not in the tab order at all (the second half
              // below proves that on the first card, whose up is disabled at position 1).
              const liveCard = cards.find((c) => c.acts?.buttons[1]?.disabled === false && c.acts?.buttons[2]?.disabled === false)?.id || first?.id;
              await page.evaluate((cardId) => document.querySelector(`#as-initiatives [data-init-card="${cardId}"] .init-head-btn`)?.focus(), liveCard);
              const keys = [];
              keys.push(await page.evaluate(() => Object.keys(document.activeElement?.dataset || {})[0] || ""));
              for (let i = 0; i < 4; i += 1) {
                await page.keyboard.press("Tab");
                keys.push(await page.evaluate(() => Object.keys(document.activeElement?.dataset || {})[0] || ""));
              }
              ok(`[${width}] Tab order is edit, up, down, archive`, keys.slice(1).join(",") === asks.join(","), `${liveCard}: ${keys.join(",")}`);
              const skipped = [];
              await page.evaluate((cardId) => document.querySelector(`#as-initiatives [data-init-card="${cardId}"] .init-head-btn`)?.focus(), last?.id);
              for (let i = 0; i < 3; i += 1) {
                await page.keyboard.press("Tab");
                skipped.push(await page.evaluate(() => Object.keys(document.activeElement?.dataset || {})[0] || ""));
              }
              ok(
                `[${width}] a disabled arrow is skipped by Tab, the other three are not`,
                skipped.join(",") === "initEdit,initUp,initArchive",
                `${last?.id}: ${skipped.join(",")}`,
              );

              out.widths[width] = { rail, cards, keyboard: keys, at: new Date().toISOString() };

              // THE CAPTURES: one folded card and one open card, at every width the ask names.
              const foldedId = first.id;
              const openId = longId;
              if (foldedId) out.shots.push({ slug: `folded-${width}`, file: await shotCard(page, `folded-${width}`, foldedId) });
              // The long card is opened through its own title button, so the open capture is a real press, not a class.
              await page.evaluate((cardId) => {
                const card = document.querySelector(`#as-initiatives [data-init-card="${cardId}"]`);
                if (card && card.classList.contains("is-titlecard")) card.querySelector(".init-head-btn")?.click();
              }, openId);
              await page.waitForSelector(`#as-initiatives [data-init-card="${openId}"]:not(.is-titlecard)`, { timeout: 15_000 });
              const openCards = await readCards(page);
              out.widths[width].open = openCards.find((c) => c.id === openId) || null;
              out.widths[width].folded = openCards.find((c) => c.id === foldedId) || null;
              out.shots.push({ slug: `open-${width}`, file: await shotCard(page, `open-${width}`, openId) });

              // THE PINNED CARD: a real press on Pin, then both arrows must be disabled.
              await page.evaluate((cardId) => {
                const card = document.querySelector(`#as-initiatives [data-init-card="${cardId}"]`);
                card?.querySelector("[data-init-pin]")?.click();
              }, openId);
              await page.waitForFunction(
                (cardId) => document.querySelector(`#as-initiatives [data-init-card="${cardId}"] .init-pin`)?.getAttribute("aria-pressed") === "true",
                openId,
                { timeout: 15_000 },
              );
              const pinned = (await readCards(page)).find((c) => c.id === openId);
              ok(
                `[${width}] a pinned card disables both arrows`,
                pinned?.acts?.buttons[1]?.disabled === true && pinned?.acts?.buttons[2]?.disabled === true,
                `${pinned?.acts?.buttons[1]?.disabled}/${pinned?.acts?.buttons[2]?.disabled}`,
              );
              out.widths[width].pinned = pinned || null;
              out.shots.push({ slug: `pinned-${width}`, file: await shotCard(page, `pinned-${width}`, openId) });
              // Unpin, so the next width starts from the store the fixture made.
              await page.evaluate((cardId) => {
                const card = document.querySelector(`#as-initiatives [data-init-card="${cardId}"]`);
                card?.querySelector("[data-init-pin]")?.click();
              }, openId);
              await page.waitForFunction(
                (cardId) => document.querySelector(`#as-initiatives [data-init-card="${cardId}"] .init-pin`)?.getAttribute("aria-pressed") === "false",
                openId,
                { timeout: 15_000 },
              );
            },
            {
              // THE WINDOW IS SIZED TO THE PANE, because the docked rail is capped at HALF the window it sits in
              // (public/assistant.js `clampDockWidth`): a 1384px pane needs a 2768px window, where a 1400px one would
              // only allow 700. The rail the page actually painted is read back, so a pane that missed the ask shows.
              viewport: { width: Math.max(1200, width * 2 + 80), height: 1000 },
              deviceScaleFactor: 1,
              initScripts: [
                [
                  (w) => {
                    localStorage.setItem("wm.assistantOpen", "1");
                    localStorage.setItem("wm.assistantWidth", String(w));
                  },
                  width,
                ],
              ],
            },
          );
        }
        // THE CTRL GESTURE, PROVED ON A REAL PAGE (row 887, kept by row 1138). One press with Ctrl on the LAST card's
        // up arrow is the top of the active list, not one place: the card lands first in one write. It runs after the
        // measurements of every pane, because it reorders the fixture's store.
        await withPage(
          browser,
          async ({ page }) => {
            await openInitiatives(page, panel.base);
            const ids = await page.evaluate(() => [...document.querySelectorAll("#as-initiatives [data-init-card]")].map((n) => n.getAttribute("data-init-card")));
            const lastId = ids[ids.length - 1];
            const before = await (await fetch(`${panel.base}/api/initiatives`, { signal: AbortSignal.timeout(8000) })).json();
            const beforeOrder = (before.initiatives || []).map((i) => i.id);
            await page.evaluate((cardId) => {
              const card = document.querySelector(`#as-initiatives [data-init-card="${cardId}"]`);
              const up = card?.querySelector("[data-init-up]");
              up?.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true }));
            }, lastId);
            await page.waitForFunction(
              (cardId) => document.querySelector("#as-initiatives [data-init-card]")?.getAttribute("data-init-card") === cardId,
              lastId,
              { timeout: 20_000 },
            );
            const after = await (await fetch(`${panel.base}/api/initiatives`, { signal: AbortSignal.timeout(8000) })).json();
            const afterOrder = (after.initiatives || []).map((i) => i.id);
            ok(
              "[ctrl] Ctrl+press on the last card's up arrow lands it at the top in one write",
              afterOrder[0] === lastId && afterOrder.length === beforeOrder.length,
              `${lastId}: ${beforeOrder.indexOf(lastId) + 1} -> ${afterOrder.indexOf(lastId) + 1}`,
            );
            out.ctrl = { card: lastId, from: beforeOrder.indexOf(lastId) + 1, to: afterOrder.indexOf(lastId) + 1 };
            out.shots.push({ slug: "ctrl-jump", file: await shotCard(page, "ctrl-jump", lastId) });
          },
          {
            viewport: { width: 1884, height: 1000 },
            deviceScaleFactor: 1,
            initScripts: [
              [
                () => {
                  localStorage.setItem("wm.assistantOpen", "1");
                  localStorage.setItem("wm.assistantWidth", "902");
                },
              ],
            ],
          },
        );
        return out;
      },
      { viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 },
    );
  }

  await panel.stop();
  panel = null;
  if (ledger) {
    const file = path.join(OUT, `measurements-${LABEL}.json`);
    writeFileSync(file, `${JSON.stringify(ledger, null, 2)}\n`, "utf8");
    console.log(`ledger: ${file.replace(/\\/g, "/")}`);
    console.log(`shots:  ${ledger.shots.length} in ${OUT.replace(/\\/g, "/")}`);
  }
  process.exitCode = failures ? 1 : process.exitCode || 0;
} catch (err) {
  failures += 1;
  console.error(`CAPTURE FAILED: ${String((err && err.stack) || err)}`);
  process.exitCode = 1;
} finally {
  if (panel) await panel.stop().catch(() => {});
  process.exit(process.exitCode || 0);
}
