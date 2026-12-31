#!/usr/bin/env node
// THE INITIATIVES TAB'S SEARCH BAR, ON A REAL PAGE (row 890): one field over title, description and tag words,
// drawn by the Links tab's own matcher.
//
// HARNESS: LIVE GATE (real panel, real git repositories, Playwright at 1440x900)
//
//   node tools/verify-initiatives-search.mjs [--shots <dir>]
//
// Every claim is read off the running page, never out of public/assistant.js:
//
//   1. THE BOX IS ABOVE THE TAG ROW AND ABOVE THE FIRST CARD, with the live count at rest and a disabled clear-x.
//   2. IT FILTERS BY EACH OF THE THREE FIELDS: a title word, a description word, and a tag word that appears in
//      neither the title nor the description (so the tag field is proved, not assumed).
//   3. `*` IS A WILDCARD, as it is on the Links tab.
//   4. A QUERY THAT MATCHES NOTHING draws the filtered-empty block, names the query, counts the cards that exist and
//      carries Clear the search; the press restores the whole list and the caret.
//   5. ESCAPE CLEARS from inside the box, keeps the caret there and leaves the float open. A key typed in ANOTHER
//      field of the pane does not touch the query.
//   6. THE SEARCH COMPOSES WITH THE TAG FILTER: the same query over two cards narrows to one when a tag is pressed
//      off, and to none when the pressed tag is the other card's - so neither filter silently replaces the other.
//   7. A CTRL MOVE STILL MOVES THE REAL LIST under a filter: the visible card's up arrow sends `to: 1` and the API
//      order starts with it, while the filtered view and the query stay exactly as they were. The arrow's disabled
//      ends follow the real position, not the visible one.
//   8. THE CARD'S FOLD STILL WORKS with a query applied, and the query survives the press.
//
// Sandbox only: tools/initiatives-fixture.mjs writes its own WAG_HOME under the scratch root and boots server.js on a
// port of its own, so the reader's live panel and its state are never touched. Without Playwright the script says
// BROWSER-NOT-RUN and exits 2 rather than passing on a half that never ran.
import { mkdirSync } from "node:fs";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { buildFixture, startFixturePanel, waitForFixtureRows, waitForInitiativesView } from "./initiatives-fixture.mjs";
import { captureDir } from "./capture-dir.mjs";

const WATCHDOG_MS = Number(process.env.PANEL_VERIFY_WATCHDOG_MS || 300_000);
const watchdog = setTimeout(() => {
  try {
    process.stderr.write(`WATCHDOG: ${WATCHDOG_MS}ms elapsed without the run finishing - see the last line printed above.\n`);
  } catch {
    /* nothing left to do */
  }
  process.exit(1);
}, WATCHDOG_MS);

let failures = 0;
let checks = 0;
const check = (name, got, want) => {
  checks += 1;
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (!pass) failures += 1;
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}${pass ? `: ${JSON.stringify(got)}` : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};

const args = process.argv.slice(2);
const shotArg = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const SHOTS = path.resolve(shotArg || captureDir("initiatives-search-1.221.0", "docs/reports/assets/initiatives-search-1.221.0"));
mkdirSync(SHOTS, { recursive: true });
let shotNo = 0;
const shotPath = (slug) => path.join(SHOTS, `${String((shotNo += 1)).padStart(2, "0")}-${slug}.png`);

const playwright = loadPlaywright({ root: path.join(import.meta.dirname, "..") });
if (!playwright) {
  console.log(notRun("the initiatives search bar", "playwright is not installed for this node (see tools/browser.mjs)"));
  process.exit(2);
}

const built = await buildFixture({});
const panel = await startFixturePanel({ home: built.home });
const base = panel.base;
const send = async (method, route, body) => {
  const r = await fetch(`${base}${route}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  const text = await r.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* the caller asserts on the status when the body is not JSON */
  }
  return { status: r.status, json, text };
};

let verdict = null;
try {
  await waitForFixtureRows(base);
  await waitForInitiativesView(base);
  // `none` makes the seeding writes land at once; the tag routes never consult the tier.
  const tier = await send("POST", "/api/settings/initiative-tier", { tier: "none" });
  ok("the fixture panel answers, and its tier is set for a seeding write", tier.status === 200, `HTTP ${tier.status}`);

  // ---- the tag words: one tag whose ident and name appear NOWHERE on any card ------------------------------------
  const okta = await send("POST", "/api/initiatives/tags", { ident: "OKTA", name: "okta sign-in", description: "the identity provider", color: "violet" });
  const ztag = await send("POST", "/api/initiatives/tags", { ident: "ZTAG", name: "quiet marker", description: "a word no card says", color: "teal" });
  ok("the reader created the OKTA tag", okta.status === 201, okta.status === 201 ? okta.json?.tag?.id : okta.text);
  ok("the reader created the ZTAG tag", ztag.status === 201, ztag.status === 201 ? ztag.json?.tag?.id : ztag.text);
  const oktaId = okta.json?.tag?.id || "";
  const ztagId = ztag.json?.tag?.id || "";
  const applyOkta = await send("POST", "/api/initiatives/update", { id: "init_sso", tagIds: [oktaId] });
  const applyZtag = await send("POST", "/api/initiatives/update", { id: "init_kafka", tagIds: [ztagId] });
  ok("OKTA is applied to the SSO card", applyOkta.status === 200 && (applyOkta.json?.initiative?.tagIds || []).length === 1, `${applyOkta.status}`);
  ok("ZTAG is applied to the Kafka card", applyZtag.status === 200 && (applyZtag.json?.initiative?.tagIds || []).length === 1, `${applyZtag.status}`);

  verdict = await withBrowser(
    async ({ page }) => {
      const errors = [];
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
      page.on("console", (m) => {
        if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`);
      });

      await openPage(page, base, { selector: "#projects" });
      const floatOpen = await page.evaluate(() => {
        const el = document.getElementById("assistant");
        return Boolean(el) && !el.hidden && getComputedStyle(el).display !== "none";
      });
      if (!floatOpen) await page.click("#btn-assistant");
      await page.waitForSelector("#assistant:not([hidden])", { timeout: 20_000 });
      await page.click('#as-tabs [data-as-tab="initiatives"]');
      await page.waitForSelector('[data-init-card="init_sso"] .init-chips', { timeout: 40_000 });
      await page.waitForSelector("#as-initiatives [data-init-find]", { timeout: 20_000 });

      const snap = () =>
        page.evaluate(() => {
          const host = document.getElementById("as-initiatives");
          const box = host.querySelector("[data-init-find]");
          const count = host.querySelector("[data-init-findcount]");
          const empty = host.querySelector("[data-init-findempty]");
          const float = document.getElementById("assistant");
          return {
            ids: [...host.querySelectorAll("[data-init-card]")].map((c) => c.dataset.initCard),
            value: box ? box.value : null,
            count: count ? count.textContent.trim() : null,
            countTitle: count ? count.getAttribute("title") : null,
            clearDisabled: host.querySelector("[data-init-findclear]")?.disabled ?? null,
            empty: empty ? empty.textContent.replace(/\s+/g, " ").trim() : null,
            focused: document.activeElement === box,
            floatOpen: Boolean(float) && !float.hidden && getComputedStyle(float).display !== "none",
          };
        });
      const settled = async (n) => {
        await page.waitForFunction((want) => document.querySelectorAll("#as-initiatives [data-init-card]").length === want, n, { timeout: 20_000 });
        return snap();
      };
      const waitCards = async (ids) => {
        await page.waitForFunction((want) => {
          const got = [...document.querySelectorAll("#as-initiatives [data-init-card]")].map((c) => c.dataset.initCard).sort();
          return JSON.stringify(got) === JSON.stringify(want);
        }, [...ids].sort(), { timeout: 20_000 });
        return snap();
      };

      // ---- 1. THE BOX AT REST ---------------------------------------------------------------------------------
      const rest = await snap();
      const geometry = await page.evaluate(() => {
        const host = document.getElementById("as-initiatives");
        const row = host.querySelector("[data-init-findrow]");
        const bar = host.querySelector(".init-tagbar");
        const card = host.querySelector("[data-init-card]");
        return {
          aboveTags: Boolean(row && bar) && row.getBoundingClientRect().bottom <= bar.getBoundingClientRect().top + 1,
          aboveCard: Boolean(row && card) && row.getBoundingClientRect().bottom <= card.getBoundingClientRect().top + 1,
          scrolls: row ? row.scrollWidth > row.clientWidth + 1 : null,
          width: row ? Math.round(row.getBoundingClientRect().width) : 0,
          pane: host.clientWidth,
        };
      });
      ok("the search row is drawn ABOVE the tag row and ABOVE the first card", geometry.aboveTags && geometry.aboveCard, JSON.stringify(geometry));
      ok("the row fits the pane without scrolling sideways", geometry.scrolls === false, `${geometry.width}px of row in a ${geometry.pane}px pane`);
      check("at rest the count is the whole active list", rest.count, "4 initiatives");
      check("at rest the list draws every card", rest.ids.sort(), ["init_kafka", "init_release", "init_sso", "init_sweeper"]);
      check("at rest the clear-x is disabled", rest.clearDisabled, true);
      await page.screenshot({ path: shotPath("the-search-bar-at-rest") });

      // ---- 2. EACH OF THE THREE FIELDS -------------------------------------------------------------------------
      await page.fill("[data-init-find]", "sweeper");
      let now = await waitCards(["init_sweeper"]);
      check("a TITLE word finds its card", now.ids, ["init_sweeper"]);
      check("the count is a result count while the query is on", now.count, "1 of 4 initiatives");
      check("the clear-x is enabled with a query", now.clearDisabled, false);
      check("a title match keeps the caret in the box", now.focused, true);
      await page.screenshot({ path: shotPath("a-title-match") });

      await page.fill("[data-init-find]", "rollback");
      now = await waitCards(["init_release"]);
      check("a DESCRIPTION word finds its card", now.ids, ["init_release"]);

      await page.fill("[data-init-find]", "ztag");
      now = await waitCards(["init_kafka"]);
      check("a TAG's ident finds a card that never says it", now.ids, ["init_kafka"]);
      await page.fill("[data-init-find]", "quiet marker");
      now = await waitCards(["init_kafka"]);
      check("a TAG's name finds the same card", now.ids, ["init_kafka"]);
      await page.screenshot({ path: shotPath("a-tag-word-match") });

      // ---- 3. THE STAR WILDCARD --------------------------------------------------------------------------------
      await page.fill("[data-init-find]", "sweep*budget");
      now = await waitCards(["init_sweeper"]);
      check("* matches the run between two words, as it does on the Links tab", now.ids, ["init_sweeper"]);

      // ---- 4. THE FILTERED-EMPTY LIST --------------------------------------------------------------------------
      await page.fill("[data-init-find]", "zzzznothing");
      await settled(0);
      now = await snap();
      check("a query in none of the fields draws no card", now.ids, []);
      ok("the empty block names the query", Boolean(now.empty) && now.empty.includes('matches "zzzznothing"'), now.empty || "(no block)");
      ok("the empty block names the three fields", Boolean(now.empty) && now.empty.includes("titles, descriptions and tags"), now.empty || "(no block)");
      ok("the empty block counts the cards that exist", Boolean(now.empty) && now.empty.includes("4 active initiatives exist"), now.empty || "(no block)");
      ok("the empty block carries Clear the search", Boolean(now.empty) && now.empty.includes("Clear the search"), now.empty || "(no block)");
      check("the count reads 0 of 4", now.count, "0 of 4 initiatives");
      await page.screenshot({ path: shotPath("nothing-matches") });
      await page.click("[data-init-findclear]");
      now = await settled(4);
      check("Clear the search brings the whole board back", now.ids.sort(), ["init_kafka", "init_release", "init_sso", "init_sweeper"]);
      check("and empties the box", now.value, "");
      check("and puts the caret back in it", now.focused, true);

      // ---- 5. ESCAPE, AND THE OTHER FIELDS ---------------------------------------------------------------------
      await page.fill("[data-init-find]", "sweeper");
      await waitCards(["init_sweeper"]);
      await page.press("[data-init-find]", "Escape");
      now = await settled(4);
      check("Escape clears the query and the list", now.value, "");
      check("Escape leaves the caret in the box", now.focused, true);
      check("Escape does not close the float it is in", now.floatOpen, true);

      // A key typed in ANOTHER field of the pane is that field's: the query and the filtered list must not move.
      await page.fill("[data-init-find]", "sweeper");
      await waitCards(["init_sweeper"]);
      await page.click("[data-init-tagmgr]");
      await page.waitForSelector('[data-init-tagformbody="new"] [data-init-tagfield="ident"]', { timeout: 10_000 });
      await page.fill('[data-init-tagformbody="new"] [data-init-tagfield="ident"]', "QQQ");
      now = await snap();
      check("a keystroke in the tag form does not touch the query", now.value, "sweeper");
      check("nor the filtered list", now.ids, ["init_sweeper"]);
      await page.click("[data-init-tagmgr]");

      // ---- 6. THE SEARCH AND THE TAG FILTER COMPOSE ------------------------------------------------------------
      await page.fill("[data-init-find]", "rating");
      now = await waitCards(["init_kafka", "init_release"]);
      check("the query alone matches two cards", now.ids.sort(), ["init_kafka", "init_release"]);
      await page.click(`[data-init-tagtoggle="${oktaId}"]`);
      now = await waitCards(["init_kafka"]);
      check("pressing OKTA off keeps only the card that also carries the other pressed tag", now.ids, ["init_kafka"]);
      check("the count is the composed result", now.count, "1 of 4 initiatives");
      const composedLine = await page.evaluate(() => document.querySelector("#as-initiatives [data-init-tagcount]")?.textContent.trim() || "");
      ok("the meta line names BOTH narrowings", composedLine.includes("the search") && composedLine.includes("tag filter"), composedLine || "(none)");

      await page.click(`[data-init-tagtoggle="${oktaId}"]`); // OKTA back on
      await page.click(`[data-init-tagtoggle="${ztagId}"]`); // ZTAG off: only OKTA pressed
      await settled(0);
      now = await snap();
      ok("the composed empty block names the query and the tag", Boolean(now.empty) && now.empty.includes('matches "rating"') && now.empty.includes("any of OKTA"), now.empty || "(no block)");
      ok("and carries both ways back", Boolean(now.empty) && now.empty.includes("Clear the search") && now.empty.includes("Clear the tag filter"), now.empty || "(no block)");
      await page.screenshot({ path: shotPath("search-and-tag-compose-to-nothing") });
      await page.click("[data-init-tagclear]");
      now = await waitCards(["init_kafka", "init_release"]);
      check("Clear the tag filter leaves the search narrowing alone", now.ids.sort(), ["init_kafka", "init_release"]);
      check("the query is still in the box", now.value, "rating");
      await page.click("[data-init-findclear]");
      await settled(4);

      // ---- 7. A CTRL MOVE STILL MOVES THE REAL LIST ------------------------------------------------------------
      await page.fill("[data-init-find]", "sweeper");
      await waitCards(["init_sweeper"]);
      const upBefore = await page.evaluate(() => document.querySelector('[data-init-card="init_sweeper"] [data-init-up]')?.disabled);
      check("the visible card's up arrow is enabled while it sits at the real position 4", upBefore, false);
      const arrow = '[data-init-card="init_sweeper"] [data-init-up]';
      const [reordered] = await Promise.all([
        page.waitForResponse((r) => r.request().method() === "POST" && /\/api\/initiatives\/reorder$/.test(new URL(r.url()).pathname), { timeout: 20_000 }),
        page.click(arrow, { modifiers: ["Control"] }),
      ]);
      const order = await (await fetch(`${base}/api/initiatives`)).json();
      const sent = reordered.request().postDataJSON();
      check("the ctrl press sends to: 1 with the reader as the actor", { to: sent.to, by: sent.by }, { to: 1, by: "reader" });
      check("the API order starts with the visible card", (order.initiatives || []).map((i) => i.id)[0], "init_sweeper");
      await page.waitForFunction(() => document.querySelector('[data-init-card="init_sweeper"] [data-init-up]')?.disabled === true, undefined, { timeout: 20_000 });
      now = await snap();
      check("the filtered view still draws only that card", now.ids, ["init_sweeper"]);
      check("and the query survives the move", now.value, "sweeper");
      const upAfter = await page.evaluate(() => document.querySelector('[data-init-card="init_sweeper"] [data-init-up]')?.disabled);
      check("its up arrow now reads the REAL top, not the visible one", upAfter, true);
      await page.screenshot({ path: shotPath("a-ctrl-move-under-a-filter") });

      // ---- 8. THE FOLD STILL WORKS UNDER A QUERY ---------------------------------------------------------------
      await page.click('[data-init-card="init_sweeper"] [data-init-card-toggle]');
      await page.waitForSelector('[data-init-card="init_sweeper"][data-init-card] .init-desc', { timeout: 10_000 });
      const folded = await page.evaluate(() => ({
        open: document.querySelector('[data-init-card="init_sweeper"] [data-init-card-toggle]')?.getAttribute("aria-expanded"),
        body: Boolean(document.querySelector('[data-init-card="init_sweeper"] .init-side')),
      }));
      check("the card unfolds under the query", folded.open, "true");
      ok("and draws its open body", folded.body);
      now = await snap();
      check("the query survives the fold press", now.value, "sweeper");
      check("and the list is still filtered", now.ids, ["init_sweeper"]);

      // ---- 9. HEALTH -------------------------------------------------------------------------------------------
      check("no page error was raised while driving the pane", errors, []);
      return { checks, failures };
    },
    { playwright },
  );
} catch (err) {
  failures += 1;
  console.log(`FAIL  the run threw: ${String((err && err.message) || err)}`);
} finally {
  clearTimeout(watchdog);
  await panel.stop().catch(() => {});
}

if (failures) {
  console.log(`\nFAIL  the initiatives search bar: ${checks - failures}/${checks} checks passed`);
  console.log(`SHOTS ${SHOTS}`);
  process.exit(1);
}
console.log(`\nPASS  the initiatives search bar: ${checks}/${checks} checks passed`);
console.log(`SHOTS ${SHOTS}`);
process.exit(0);
