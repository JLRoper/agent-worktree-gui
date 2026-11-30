#!/usr/bin/env node
// THE INITIATIVES TAB'S LINKS SECTION, ON THE REAL PAGE, AT PANEL WIDTH - folded and unfolded.
//
//   node tools/verify-initiative-links.mjs [--shots <dir>]
//
// WHAT THIS GATE PROVES, and why each half is a measurement rather than a look:
//
//   1. THE SECTION IS UNDER THE NOTES AND FOLDED BY DEFAULT. The card draws the note log, then the Links fold, in that
//      document order; the fold's aria-expanded is false and its body carries `hidden` until the reader presses the
//      head - a folded section is a count and a line, not half a list.
//   2. THE HEAD KEEPS THE COUNT AND THE KIND LINE. Folded, it still reads "3" and names what the three rows are
//      ("1 ticket, 1 pull request, 1 documentation"), so a folded section is not a blank.
//   3. UNFOLDED, EVERY ROW IS THE PROMISED SHAPE: a drag handle, a kind chip in the reader's vocabulary, the title as
//      a real anchor that opens in a new tab with rel=noopener, the description, and Edit/Delete.
//   4. THE ADD FORM IS A DISCLOSURE (row 831). Unfolded, the section draws NO form: one press on Add draws it, puts the
//      caret in the title and flips the button to Close; a second press takes the form out again.
//   5. THE ARROWS ARE DISABLED AT THE TWO ENDS, and pressing one writes the order: the first row's up arrow and the
//      last row's down arrow are disabled, a middle press moves the row AND the store's `order` follows.
//   6. THE FOUR KIND CHIPS PRE-FILL FROM THE URL and never save by themselves: typing a Jira url checks Ticket, and
//      nothing is added to the store until Add link is pressed.
//   7. A SAVE CLOSES THE FORM AND MOVES THE COUNT. The saved row lands in the list, the head's count follows, and the
//      MINIMIZED card's counts row carries "4 links" - the count a reader sees with the card folded.
//   8. NO SIDEWAYS OVERFLOW at panel width, and zero page errors.
//
// Captures are taken of the folded section, the unfolded list, the Add form open, and the minimized card, so the states
// can be read beside each other. The fixture writes its own WAG_HOME and boots its own server, so the reader's live
// panel is never touched. Without Playwright the script says BROWSER-NOT-RUN and exits 2 rather than passing a half that
// never ran.
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { buildFixture, startFixturePanel, waitForFixtureRows, waitForInitiativesView } from "./initiatives-fixture.mjs";

const WATCHDOG_MS = Number(process.env.PANEL_VERIFY_WATCHDOG_MS || 300_000);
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
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), got === want ? String(JSON.stringify(got)) : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const args = process.argv.slice(2);
const shotArg = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const SHOTS = path.resolve(shotArg || path.join(process.cwd(), "docs", "reports", "assets", `initiative-links-${version}`));
mkdirSync(SHOTS, { recursive: true });
let shotNo = 0;
const shotPath = (slug) => path.join(SHOTS, `${String((shotNo += 1)).padStart(2, "0")}-${slug}.png`);

const CARD = '[data-init-card="init_sso"]';
const SECTION = `${CARD} [data-init-links="init_sso"]`;
const HEAD = `${CARD} [data-init-links-fold="init_sso"]`;
const BODY = "#init-links-body-init_sso";
const ROW = `${CARD} [data-init-links-list="init_sso"] [data-init-link]`;

const playwright = loadPlaywright({ root: path.join(import.meta.dirname, "..") });
if (!playwright) {
  console.log(notRun("the initiative links section", "playwright is not installed for this node (see tools/browser.mjs)"));
  process.exit(2);
}

const built = await buildFixture({});
const panel = await startFixturePanel({ home: built.home });
const storeFile = built.files.initiatives;
const readStore = () => JSON.parse(readFileSync(storeFile, "utf8"));
const linksInStore = (id) => {
  const rec = (readStore().initiatives || []).find((i) => i.id === id);
  return Array.isArray(rec?.links) ? rec.links : [];
};

let verdict = null;
try {
  await waitForFixtureRows(panel.base);
  await waitForInitiativesView(panel.base);
  const view = await fetch(`${panel.base}/api/initiatives`).then((r) => r.json());
  const card = (view.initiatives || []).find((i) => i.id === "init_sso");
  ok("the fixture card carries its three links on the read", Boolean(card) && card.linkCount === 3 && (card.links || []).length === 3, `${card?.linkCount} links`);
  ok("the read carries the links caps and the kind vocabulary", view.caps?.linkTitle === 120 && view.caps?.links === 100 && JSON.stringify(view.caps?.linkKinds) === JSON.stringify(["ticket", "documentation", "pull request", "unknown"]), JSON.stringify(view.caps?.linkKinds));

  verdict = await withBrowser(
    async ({ page }) => {
      const errors = [];
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() === "error") errors.push(`console: ${m.text()}`);
      });

      await openPage(page, panel.base, { selector: "#projects" });
      const floatOpen = await page.evaluate(() => {
        const el = document.getElementById("assistant");
        return Boolean(el) && !el.hidden && getComputedStyle(el).display !== "none";
      });
      if (!floatOpen) await page.click("#btn-assistant");
      await page.waitForSelector("#assistant:not([hidden])", { timeout: 20_000 });
      await page.click('#as-tabs [data-as-tab="initiatives"]');
      await page.waitForSelector("#as-initiatives .init-card", { timeout: 40_000 });
      if ((await page.locator(`${CARD} [data-init-card-toggle]`).getAttribute("aria-expanded")) !== "true") {
        await page.locator(`${CARD} [data-init-card-toggle]`).click();
      }
      await page.waitForSelector(SECTION, { timeout: 20_000 });

      // ---- 1. FOLDED BY DEFAULT, UNDER THE NOTES ---------------------------------------------------------------
      const folded = await page.evaluate(() => {
        const card = document.querySelector('[data-init-card="init_sso"]');
        const notes = card.querySelector('[data-init-notes]');
        const links = card.querySelector('[data-init-links]');
        const head = card.querySelector('[data-init-links-fold]');
        const body = document.getElementById("init-links-body-init_sso");
        const noteHead = card.querySelector('[data-init-notes-fold]');
        return {
          underNotes: Boolean(notes && links) && Boolean(notes.compareDocumentPosition(links) & Node.DOCUMENT_POSITION_FOLLOWING),
          opensNotesOnly: Boolean(links && noteHead) && !(notes.compareDocumentPosition(links) & Node.DOCUMENT_POSITION_PRECEDING),
          expanded: head?.getAttribute("aria-expanded"),
          hidden: body?.hasAttribute("hidden"),
          visibleRows: [...card.querySelectorAll("[data-init-links-list] [data-init-link]")].filter((r) => r.offsetParent !== null).length,
          count: card.querySelector("[data-init-links-count]")?.textContent.trim(),
          note: card.querySelector(".init-links-note")?.textContent.replace(/\s+/g, " ").trim(),
        };
      });
      ok("the Links section is drawn UNDER the note log", folded.underNotes);
      eq("the fold starts closed", folded.expanded, "false");
      eq("its body is hidden, so no half-drawn list", folded.hidden, true);
      eq("folded, no row is painted", folded.visibleRows, 0);
      eq("the head keeps the count", folded.count, "3");
      ok("the folded head names the kinds it holds", /1 ticket/.test(folded.note) && /1 pull request/.test(folded.note) && /1 documentation/.test(folded.note), folded.note);
      await page.evaluate(() => document.querySelector('[data-init-card="init_sso"] [data-init-links]').scrollIntoView({ block: "start" }));
      await page.waitForTimeout(200);
      const shotFolded = shotPath("links-folded-1440");
      await page.screenshot({ path: shotFolded });

      // ---- 2. UNFOLDED: THE ROWS, THE CHIPS, THE ANCHORS, THE HANDLES, THE ARROWS -------------------------------
      await page.click(HEAD);
      await page.waitForSelector(`${CARD} [data-init-links-list="init_sso"] [data-init-link]`, { timeout: 15_000 });
      const open = await page.evaluate(() => {
        const card = document.querySelector('[data-init-card="init_sso"]');
        const head = card.querySelector('[data-init-links-fold]');
        const body = document.getElementById("init-links-body-init_sso");
        const rows = [...card.querySelectorAll("[data-init-links-list] [data-init-link]")];
        return {
          expanded: head?.getAttribute("aria-expanded"),
          hidden: body?.hasAttribute("hidden"),
          rows: rows.map((r) => ({
            order: r.querySelector(".init-link-pos")?.textContent.trim(),
            kind: r.dataset.initLinkKind,
            chip: r.querySelector(".init-link-chip")?.textContent.trim(),
            chipClass: r.querySelector(".init-link-chip")?.className,
            title: r.querySelector(".init-link-title")?.textContent.trim(),
            href: r.querySelector(".init-link-title")?.getAttribute("href"),
            target: r.querySelector(".init-link-title")?.getAttribute("target"),
            rel: r.querySelector(".init-link-title")?.getAttribute("rel"),
            grip: Boolean(r.querySelector("[data-init-link-grip][draggable='true']")),
            up: r.querySelector(".init-link-up")?.disabled,
            down: r.querySelector(".init-link-down")?.disabled,
            desc: r.querySelector(".init-link-desc")?.textContent.trim() || "",
            edit: Boolean(r.querySelector("[data-init-linkedit]")),
            del: Boolean(r.querySelector("[data-init-linkdel]")),
          })),
          kindChips: card.querySelectorAll("[data-init-linkform='init_sso'] [data-init-linkkind]").length,
          forms: card.querySelectorAll("[data-init-linkform]").length,
          addExpanded: card.querySelector("[data-init-linkaddpress]")?.getAttribute("aria-expanded"),
        };
      });
      eq("a press on the head unfolds it", [open.expanded, open.hidden], ["true", false]);
      eq("all three rows are drawn", open.rows.length, 3);
      eq("the rows are in the store's order", open.rows.map((r) => r.order), ["1", "2", "3"]);
      eq("each row carries its kind", open.rows.map((r) => r.kind), ["ticket", "pull request", "documentation"]);
      eq("each kind is drawn in the reader's words", open.rows.map((r) => r.chip), ["Ticket", "Pull request", "Documentation"]);
      ok("the kind chips are colour-classed, not a fifth kind", open.rows.every((r) => /is-(ticket|pull-request|documentation|unknown)/.test(r.chipClass)), open.rows.map((r) => r.chipClass).join(" | "));
      ok("the title is a real anchor to the url", open.rows.every((r) => /^https:\/\//.test(r.href || "")), open.rows.map((r) => r.href).join(" "));
      ok("every anchor opens in a new tab without handing over the panel", open.rows.every((r) => r.target === "_blank" && String(r.rel).includes("noopener")), open.rows.map((r) => `${r.target}/${r.rel}`).join(" "));
      ok("every row has a drag handle", open.rows.every((r) => r.grip));
      eq("the first row's up arrow is disabled", open.rows[0].up, true);
      eq("the last row's down arrow is disabled", open.rows[2].down, true);
      eq("the middle row can go either way", [open.rows[1].up, open.rows[1].down], [false, false]);
      ok("every row carries its description and its two controls", open.rows.every((r) => r.edit && r.del && r.desc.length > 10), open.rows.map((r) => r.desc.length).join(","));

      // ---- 3. THE ADD FORM IS A DISCLOSURE (row 831) ------------------------------------------------------------
      eq("unfolded, the section draws no Add form", [open.forms, open.kindChips], [0, 0]);
      eq("the Add button starts closed", open.addExpanded, "false");

      await page.click(`${CARD} [data-init-linkaddpress="init_sso"]`);
      await page.waitForSelector(`${CARD} [data-init-linkform="init_sso"]`, { timeout: 15_000 });
      const addOpen = await page.evaluate(() => {
        const card = document.querySelector('[data-init-card="init_sso"]');
        const btn = card.querySelector("[data-init-linkaddpress]");
        const field = card.querySelector('[data-init-linkform="init_sso"] [data-init-linkfield="addTitle"]');
        return {
          expanded: btn?.getAttribute("aria-expanded"),
          label: btn?.textContent.trim(),
          kindChips: card.querySelectorAll("[data-init-linkform='init_sso'] [data-init-linkkind]").length,
          inBody: Boolean(card.querySelector("#init-links-body-init_sso [data-init-linkform='init_sso']")),
          focused: document.activeElement === field,
        };
      });
      eq("one Add press draws the form under the list", [addOpen.expanded, addOpen.inBody], ["true", true]);
      eq("the form offers the four kinds as one choice", addOpen.kindChips, 4);
      eq("the form opens with the caret in its title", addOpen.focused, true);
      eq("the button now says Close", addOpen.label, "Close");
      await page.evaluate(() => document.querySelector('[data-init-card="init_sso"] [data-init-links]').scrollIntoView({ block: "start" }));
      await page.waitForTimeout(150);
      const shotAdd = shotPath("links-add-form-open-1440");
      await page.screenshot({ path: shotAdd });

      await page.click(`${CARD} [data-init-linkaddpress="init_sso"]`);
      await page.waitForFunction(() => !document.querySelector('[data-init-card="init_sso"] [data-init-linkform="init_sso"]'), null, { timeout: 15_000 });
      const addClosed = await page.evaluate(() => {
        const card = document.querySelector('[data-init-card="init_sso"]');
        return { forms: card.querySelectorAll("[data-init-linkform]").length, expanded: card.querySelector("[data-init-linkaddpress]")?.getAttribute("aria-expanded") };
      });
      eq("a second press takes the form out again", [addClosed.forms, addClosed.expanded], [0, "false"]);

      // Re-opened for the pre-fill half below: the store must still hold its three rows.
      await page.click(`${CARD} [data-init-linkaddpress="init_sso"]`);
      await page.waitForSelector(`${CARD} [data-init-linkform="init_sso"]`, { timeout: 15_000 });

      // ---- 4. THE URL PRE-FILLS THE CHIP, AND NOTHING SAVES BY ITSELF -----------------------------------------
      const before = linksInStore("init_sso").length;
      await page.fill(`${CARD} [data-init-linkform="init_sso"] [data-init-linkfield="addTitle"]`, "a new ticket");
      await page.fill(`${CARD} [data-init-linkform="init_sso"] [data-init-linkfield="addUrl"]`, "https://jira.prog.sefl.com/browse/MENU-77");
      await page.waitForTimeout(150);
      const prefilled = await page.evaluate(() => document.querySelector('[data-init-card="init_sso"] [data-init-linkform="init_sso"] [data-init-linkkind]:checked')?.value || "");
      eq("typing a jira url pre-fills Ticket", prefilled, "ticket");
      eq("the pre-fill writes nothing to the store", linksInStore("init_sso").length, before);
      await page.fill(`${CARD} [data-init-linkform="init_sso"] [data-init-linkfield="addUrl"]`, "");
      await page.fill(`${CARD} [data-init-linkform="init_sso"] [data-init-linkfield="addTitle"]`, "");
      await page.waitForTimeout(100);

      // ---- 5. THE ARROW WRITES THE ORDER ----------------------------------------------------------------------
      await page.evaluate(() => document.querySelector('[data-init-card="init_sso"] [data-init-links]').scrollIntoView({ block: "start" }));
      await page.waitForTimeout(150);
      const shotOpen = shotPath("links-unfolded-1440");
      await page.screenshot({ path: shotOpen });
      const firstId = await page.evaluate(() => document.querySelector('[data-init-card="init_sso"] [data-init-links-list] [data-init-link]')?.dataset.initLink || "");
      await page.click(`${CARD} [data-init-linkdown="init_sso|${firstId}"]`);
      await page.waitForFunction(
        (id) => document.querySelector('[data-init-card="init_sso"] [data-init-links-list] [data-init-link]')?.dataset.initLink !== id,
        firstId,
        { timeout: 20_000 },
      );
      const after = await page.evaluate(() => [...document.querySelectorAll('[data-init-card="init_sso"] [data-init-links-list] [data-init-link]')].map((r) => `${r.dataset.initLink}:${r.querySelector(".init-link-pos")?.textContent.trim()}`));
      ok("the down arrow moves the first row, and the positions follow", after[1] === `${firstId}:2` && after[0].endsWith(":1"), after.join(" "));
      const storedOrder = linksInStore("init_sso").map((l) => `${l.id}:${l.order}`);
      eq("the store's order is the one the arrow wrote", storedOrder, after);

      // ---- 6. NO SIDEWAYS OVERFLOW AT PANEL WIDTH, AND HEALTH --------------------------------------------------
      const overflow = await page.evaluate(() => {
        const pane = document.getElementById("as-initiatives");
        const section = document.querySelector('[data-init-card="init_sso"] [data-init-links]');
        return { pane: [pane.scrollWidth, pane.clientWidth], section: [section.scrollWidth, section.clientWidth], doc: [document.documentElement.scrollWidth, document.documentElement.clientWidth] };
      });
      ok("the links section adds no sideways overflow at panel width", overflow.section[0] <= overflow.section[1] + 1, JSON.stringify(overflow.section));
      ok("the pane adds none", overflow.pane[0] <= overflow.pane[1] + 1, JSON.stringify(overflow.pane));
      ok("the document adds none", overflow.doc[0] <= overflow.doc[1] + 1, JSON.stringify(overflow.doc));

      // The unfolded section again, after the reorder, so the capture shows the arrows and chips with the new order.
      await page.evaluate(() => document.querySelector('[data-init-card="init_sso"] [data-init-links]').scrollIntoView({ block: "start" }));
      await page.waitForTimeout(150);
      const shotAfter = shotPath("links-unfolded-reordered-1440");
      await page.screenshot({ path: shotAfter });

      // ---- 7. A SAVE CLOSES THE FORM, AND THE MINIMIZED CARD COUNTS THE LINKS (row 831) -----------------------
      // The form is still open from section 4. Fill it with a Confluence url so the kind pre-fill is Documentation,
      // save, and read the three answers a save owes: the row, the section's count, and the form's own exit.
      await page.fill(`${CARD} [data-init-linkform="init_sso"] [data-init-linkfield="addTitle"]`, "the Okta runbook");
      await page.fill(`${CARD} [data-init-linkform="init_sso"] [data-init-linkfield="addUrl"]`, "https://confluence.prog.sefl.com/display/MENU/runbook");
      await page.fill(`${CARD} [data-init-linkform="init_sso"] [data-init-linkfield="addDescription"]`, "the page a two-factor check follows");
      await page.waitForTimeout(200);
      const kindBeforeSave = await page.evaluate(() => document.querySelector('[data-init-card="init_sso"] [data-init-linkform="init_sso"] [data-init-linkkind]:checked')?.value || "");
      eq("the confluence url pre-fills Documentation", kindBeforeSave, "documentation");
      await page.click(`${CARD} [data-init-linksave="init_sso"]`);
      await page.waitForFunction(
        () => document.querySelectorAll('[data-init-card="init_sso"] [data-init-links-list] [data-init-link]').length === 4,
        null,
        { timeout: 20_000 },
      );
      const saved = await page.evaluate(() => {
        const card = document.querySelector('[data-init-card="init_sso"]');
        return {
          forms: card.querySelectorAll("[data-init-linkform]").length,
          expanded: card.querySelector("[data-init-linkaddpress]")?.getAttribute("aria-expanded"),
          count: card.querySelector("[data-init-links-count]")?.textContent.trim(),
          status: card.querySelector(".init-link-status")?.textContent.replace(/\s+/g, " ").trim() || "",
        };
      });
      eq("a save takes the Add form out of the section", [saved.forms, saved.expanded], [0, "false"]);
      eq("the head's count follows the save", saved.count, "4");
      ok("the save says what it filed", /filed "the Okta runbook"/.test(saved.status), saved.status);
      eq("the store holds the new row", linksInStore("init_sso").length, 4);

      // THE MINIMIZED CARD: fold it and read the counts row it keeps. The link count travels there, beside the
      // projects, the worktrees and the assistants, because the Links section is not drawn at all on a title card.
      await page.click(`${CARD} [data-init-card-toggle="init_sso"]`);
      await page.waitForFunction(() => document.querySelector('[data-init-card="init_sso"]')?.classList.contains("is-titlecard"), null, { timeout: 15_000 });
      const minimized = await page.evaluate(() => {
        const card = document.querySelector('[data-init-card="init_sso"]');
        const chip = card.querySelector("[data-init-linkcount]");
        return {
          folded: card.classList.contains("is-titlecard"),
          sectionDrawn: Boolean(card.querySelector("[data-init-links]")),
          text: chip?.textContent.trim() || "",
          title: chip?.getAttribute("title") || "",
          chips: [...card.querySelectorAll(".init-chips .chip")].map((c) => c.textContent.trim()),
        };
      });
      eq("the card folds to its title card", minimized.folded, true);
      eq("a title card draws no Links section", minimized.sectionDrawn, false);
      eq("the minimized card counts the links", minimized.text, "4 links");
      ok("the count sits in the counts row, beside the other three", minimized.chips.includes("4 links"), minimized.chips.join(" | "));
      ok("the count says how to get to them", /unfold the card/.test(minimized.title), minimized.title);
      await page.evaluate(() => document.querySelector('[data-init-card="init_sso"]').scrollIntoView({ block: "center" }));
      await page.waitForTimeout(150);
      const shotMin = shotPath("links-minimized-count-1440");
      await page.screenshot({ path: shotMin });

      ok("zero page errors and zero console errors", errors.length === 0, errors.slice(0, 3).join(" | "));
      return { folded: shotFolded, unfolded: shotOpen, addForm: shotAdd, reordered: shotAfter, minimized: shotMin, rows: open.rows.length, storedOrder };
    },
    { viewport: { width: 1440, height: 900 } },
  );
} finally {
  await panel.stop();
}

clearTimeout(watchdog);
console.log(`\n${failures === 0 ? "OK" : "FAILED"}  ${checks - failures}/${checks} checks passed; shots in ${SHOTS}`);
if (verdict) console.log(`SHOTS ${JSON.stringify(verdict)}`);
process.exit(failures === 0 ? 0 : 1);
