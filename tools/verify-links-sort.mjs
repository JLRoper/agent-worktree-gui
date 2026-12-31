#!/usr/bin/env node
// THE LINKS TAB'S ORDER CONTROL (row 1610), proved on the real page at panel width.
//
//   node tools/verify-links-sort.mjs [--shots <dir>]
//
// WHAT THIS GATE PROVES, and why each half is a measurement rather than a look. The fixture is three links and two
// tags: HOURS and OPS both start pressed, so the tab opens on all three rows; pressing OPS off is what narrows it to
// the two HOURS rows, and that tagged view is the one a time-logging plan picks its cards from. The two HOURS rows
// carry clocks that disagree:
//
//   link_hours_long   filed 2026-01-05, touched 2026-03-12   (edited first, created last)
//   link_hours_short  filed 2026-02-20, touched 2026-02-21   (edited second, created first)
//   link_other        filed 2026-03-01, touched 2026-03-01   (the unrelated OPS row)
//
//   1. EDITED IS THE DEFAULT AND IT ORDERS BY updatedAt: with no press at all the two HOURS rows draw long then short,
//      newest change first. A read in insertion order would fail this, and so would a created-first list.
//   2. A PAIR WHOSE CLOCKS DISAGREE REORDERS WHEN THE TOGGLE FLIPS: pressing "created" draws short then long - the two
//      answers are opposites - and the pressed state follows the control (aria-pressed, not colour alone).
//   3. THE CHOICE IS THE PANEL'S, SO IT SURVIVES A RELOAD: the page is reloaded with the same browser storage, the
//      control still reads created, and the rows still draw created-first. The mode is read from the snapshot
//      (`settings.linksSort`), which is kept in config.json - this gate also reads that file, so a page-local hack
//      that happened to paint the right order would fail it.
//   4. PRESSING EDITED PUTS IT BACK, without a reload, so the control is two states and neither is a dead end.
//
// The full (untagged) list is deliberately NOT a second control: the same control governs every row the tab draws,
// which is why check 2 is repeated with all three rows after the reload. One order for one list is the reading the
// pane already gives its search, its tag filter and its initiative chip.
//
// The fixture writes its own state and boots its own panel (tools/panel-testkit.mjs), so the reader's live panel is
// never touched. Without Playwright the script says BROWSER-NOT-RUN and exits 2 rather than passing a half that never
// ran.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { boot, waitFor } from "./panel-testkit.mjs";
import { captureDir } from "./capture-dir.mjs";

const WATCHDOG_MS = Number(process.env.PANEL_VERIFY_WATCHDOG_MS || 240_000);
const watchdog = setTimeout(() => {
  try {
    process.stderr.write(`WATCHDOG: ${WATCHDOG_MS}ms elapsed without the run finishing - see the last line printed above.\n`);
  } catch {
    /* nothing left to do */
  }
  process.exit(1);
}, WATCHDOG_MS);
watchdog.unref?.();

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
const SHOTS = path.resolve(shotArg || captureDir(`links-sort-${version}`, `docs/reports/assets/links-sort-${version}`));
mkdirSync(SHOTS, { recursive: true });
let shotNo = 0;
const shotPath = (slug) => path.join(SHOTS, `${String((shotNo += 1)).padStart(2, "0")}-${slug}.png`);

const playwright = loadPlaywright({ root: path.join(import.meta.dirname, "..") });
if (!playwright) {
  console.log(notRun("the links order control", "playwright is not installed for this node (see tools/browser.mjs)"));
  process.exit(2);
}

// ---- the fixture -----------------------------------------------------------------------------------------------
const sandbox = mkdtempSync(path.join(tmpdir(), "wag-links-sort-"));
const linksFile = path.join(sandbox, "logs", "links.json");
const tagsFile = path.join(sandbox, "logs", "tags.json");
const configFile = path.join(sandbox, "config.json");
mkdirSync(path.join(sandbox, "logs"), { recursive: true });

const HOURS = "tag_hours";
const OPS = "tag_ops";
writeFileSync(
  tagsFile,
  JSON.stringify(
    {
      version: 1,
      savedAt: "2026-03-10T00:00:00.000Z",
      tags: [
        { id: HOURS, ident: "HOURS", name: "time logging", description: "the cards a time-logging plan picks", color: "green", createdAt: "2026-01-01T00:00:00.000Z" },
        { id: OPS, ident: "OPS", name: "operations", description: "the unrelated rows", color: "sky", createdAt: "2026-01-01T00:00:00.000Z" },
      ],
    },
    null,
    2,
  ),
  "utf8",
);
const rec = (id, name, tagIds, createdAt, updatedAt) => ({
  id,
  url: `https://example.invalid/${id}`,
  name,
  description: "",
  kind: "documentation",
  task: null,
  initiatives: [],
  tagIds,
  createdAt,
  updatedAt,
  addedBy: "reader",
});
writeFileSync(
  linksFile,
  JSON.stringify(
    {
      version: 1,
      savedAt: "2026-03-10T00:00:00.000Z",
      links: [
        rec("link_hours_long", "time sheet - the long running check", [HOURS], "2026-01-05T00:00:00.000Z", "2026-03-12T00:00:00.000Z"),
        rec("link_hours_short", "time sheet - the short call", [HOURS], "2026-02-20T00:00:00.000Z", "2026-02-21T00:00:00.000Z"),
        rec("link_other", "an unrelated reference", [OPS], "2026-03-01T00:00:00.000Z", "2026-03-01T00:00:00.000Z"),
      ],
    },
    null,
    2,
  ),
  "utf8",
);

let panel = null;
let verdict = null;
try {
  panel = await boot({ dir: sandbox, config: { linksFile, initiativeTagsFile: tagsFile } });
  const base = panel.base;

  verdict = await withBrowser(
    async ({ page }) => {
      const pageErrors = [];
      page.on("pageerror", (e) => pageErrors.push(String(e && e.message ? e.message : e)));
      const fail = [];
      const check = (name, cond, extra = "") => {
        ok(name, cond, extra);
        if (!cond) fail.push(name);
      };
      const eqv = (name, got, want) => {
        const cond = JSON.stringify(got) === JSON.stringify(want);
        eq(name, got, want);
        if (!cond) fail.push(name);
      };

      const rowNames = () => page.$$eval("[data-links-row] .links-name", (nodes) => nodes.map((n) => String(n.textContent || "").trim()));
      const sortPressed = () => page.$$eval("[data-links-sort]", (nodes) => nodes.filter((n) => n.getAttribute("aria-pressed") === "true").map((n) => n.getAttribute("data-links-sort")));
      const openLinks = async () => {
        // THE RAIL IS A TAB OF THE HEADER, closed on a fresh page: the reader's own path in is one press, and the
        // pane is what the checks measure, so the harness presses rather than pokes a class.
        const open = await page.evaluate(() => {
          const rail = document.getElementById("assistant");
          return Boolean(rail) && !rail.hasAttribute("hidden") && getComputedStyle(rail).display !== "none";
        });
        if (!open) {
          await page.click("#btn-assistant");
          await page.waitForSelector("#assistant:not([hidden])", { timeout: 15_000 });
        }
        const tab = await page.$('#as-tabs [data-as-tab="links"]');
        if (!tab) throw new Error("the assistant rail carries no Links tab");
        await page.click('#as-tabs [data-as-tab="links"]');
        const drawn = await waitFor(async () => ((await page.$$("[data-links-row]")).length ? true : false), { timeoutMs: 20_000, stepMs: 100, what: "the links rows to draw" });
        if (!drawn) throw new Error("the Links tab drew no rows");
      };
      const pressOpsOff = async () => {
        const ops = await page.$(`[data-links-tagtoggle="${OPS}"]`);
        if (!ops) throw new Error("the tag bar draws no OPS toggle");
        await page.click(`[data-links-tagtoggle="${OPS}"]`);
        await waitFor(async () => (await rowNames()).length === 2, { timeoutMs: 10_000, stepMs: 100, what: "the HOURS rows only" });
      };

      await openPage(page, base, { selector: "#btn-assistant" });
      await openLinks();

      // ---- 1. EDITED IS THE DEFAULT -------------------------------------------------------------------------
      eqv("all three rows draw at rest (both tags pressed)", (await rowNames()).length, 3);
      await pressOpsOff();
      eqv("pressing OPS off narrows the tab to the two HOURS rows", await rowNames(), ["time sheet - the long running check", "time sheet - the short call"]);
      eqv("edited is the default and orders by updatedAt, newest change first", await sortPressed(), ["edited"]);
      const editedTagged = await rowNames();
      eqv("the HOURS view draws the row touched last at the top", editedTagged, ["time sheet - the long running check", "time sheet - the short call"]);
      await page.screenshot({ path: shotPath("links-edited-tagged") });

      // ---- 2. THE TOGGLE REORDERS THE PAIR WHOSE CLOCKS DISAGREE --------------------------------------------
      await page.click('[data-links-sort="created"]');
      await waitFor(async () => (await sortPressed())[0] === "created", { timeoutMs: 10_000, stepMs: 100, what: "the control to read created" });
      await waitFor(async () => (await rowNames())[0] === "time sheet - the short call", { timeoutMs: 10_000, stepMs: 100, what: "the created order" });
      eqv("pressing created reorders the pair the clocks disagree on", await rowNames(), ["time sheet - the short call", "time sheet - the long running check"]);
      eqv("and the control's pressed state follows", await sortPressed(), ["created"]);
      await page.screenshot({ path: shotPath("links-created-tagged") });

      // The save is the panel's: config.json is the file the next reload reads.
      const saved = JSON.parse(readFileSync(configFile, "utf8"));
      eqv("the press wrote the panel's config.json", saved.linksSort, "created");

      // ---- 3. THE CHOICE SURVIVES A RELOAD -------------------------------------------------------------------
      await page.reload({ waitUntil: "domcontentloaded" });
      await openLinks();
      await waitFor(async () => (await sortPressed())[0] === "created", { timeoutMs: 20_000, stepMs: 150, what: "the control to come back created after a reload" });
      eqv("after a reload the control still reads created", await sortPressed(), ["created"]);
      eqv(
        "and the untagged list draws created-first: newest filed at the top",
        await rowNames(),
        ["an unrelated reference", "time sheet - the short call", "time sheet - the long running check"],
      );
      await pressOpsOff();
      eqv("the tagged view comes back created-first too", await rowNames(), ["time sheet - the short call", "time sheet - the long running check"]);
      await page.screenshot({ path: shotPath("links-created-after-reload") });

      // ---- 4. AND BACK, WITHOUT A RELOAD ---------------------------------------------------------------------
      await page.click('[data-links-sort="edited"]');
      await waitFor(async () => (await sortPressed())[0] === "edited", { timeoutMs: 10_000, stepMs: 100, what: "the control to read edited again" });
      await waitFor(async () => (await rowNames())[0] === "time sheet - the long running check", { timeoutMs: 10_000, stepMs: 100, what: "the edited order to return" });
      eqv("pressing edited puts the newest change back on top", await rowNames(), ["time sheet - the long running check", "time sheet - the short call"]);
      eqv("and the file follows the press back", JSON.parse(readFileSync(configFile, "utf8")).linksSort, "edited");
      await page.screenshot({ path: shotPath("links-edited-again") });

      check("no page errors on the way through", pageErrors.length === 0, pageErrors.join(" | "));
      return fail;
    },
    { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 },
  );
} catch (err) {
  failures += 1;
  console.log(`FAIL  the gate ran to its end - ${String((err && err.message) || err)}`);
  verdict = [];
} finally {
  clearTimeout(watchdog);
  // A bounded stop: the kit's own stop() removes the sandbox, and the process exits below, so a slow process scan on
  // this host cannot park the gate after its verdict is printed.
  try {
    await Promise.race([panel ? panel.stop() : Promise.resolve(), new Promise((resolve) => setTimeout(resolve, 12_000))]);
  } catch {
    /* the sandbox is throwaway either way */
  }
}

const failed = Array.isArray(verdict) ? verdict.length : 0;
console.log(`\n${checks - failures} of ${checks} checks passed${failed ? ` (${failed} named in the browser half)` : ""}${failures ? `, ${failures} failed` : ""} - ${SHOTS}`);
process.exit(failures ? 1 : 0);
