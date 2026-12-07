#!/usr/bin/env node
// HARNESS: the newer-build chip's Force reload control, driven on a real page at 1440x900.
//
//   node tools/verify-update-chip-force.mjs                       # this checkout
//   node tools/verify-update-chip-force.mjs --root <export>       # serve a `git archive` of another build
//   node tools/verify-update-chip-force.mjs --shots <dir>         # where the screenshots go (default: temp)
//   node tools/verify-update-chip-force.mjs --json <file>         # keep the raw ledger
//
// The committed captures under docs/assets/update-chip-force/ are this gate's own output:
//   node tools/verify-update-chip-force.mjs --shots docs/assets/update-chip-force
// The default is a temp directory, because a gate that writes into the checkout on every run leaves
// untracked files behind that look like somebody's work in progress.
//
// THE ROW (queue 1035). public/core/update-check.js draws the chip a newer panel build raises, with one
// Reload button that the hold DISABLES while a turn streams or the page holds an unsent draft. The reader
// wanted a way through that hold: a Force reload control, drawn ONLY while the reload is held, which
// reloads anyway after a confirm that names exactly what the press costs. The hold and the three modes
// stay as they were: the force control is a second act on the chip, never a fourth mode.
//
// WHAT IS DRIVEN, and why each one matters:
//   1. NO HOLD, NO CONTROL: a fresh page on a moved build shows the chip with one enabled Reload and no
//      force control at all (the element exists, hidden, and measures zero - it is not drawn).
//   2. THE HOLD DRAWS IT: typing a real draft into the New agent prompt holds the reload on the page's own
//      2 second watch, Reload goes disabled, and Force reload is drawn beside it with its own tooltip.
//   3. THE CONFIRM NAMES THE COST: pressing Force raises window.confirm, and the sentence names the unsent
//      draft text and says it is lost. DISMISS reaches nothing: the page is not reloaded and the chip stays.
//   4. ACCEPT RELOADS: the same press, answered OK, reloads the tab (navigation type "reload", the tab's own
//      sessionStorage carried across). The draft is gone, so the hold is gone: the chip comes back with the
//      force control NOT drawn and Reload enabled again. That is the "drawn only while the hold is on" claim
//      measured on the far side of the reload, not only at first paint.
//   5. STREAMING, THE OTHER GUARD: a running job record put on the page's own state holds the reload with a
//      turn instead of a draft, and the confirm then names the run that survives: it keeps running in the
//      gateway and its card attaches again on the new page. (A live gateway run is not something this
//      harness can start, so the one job record is injected and said so; what it proves is the chip's own
//      confirm path for that reason, in a real browser.)
//
// THE BUILD IS MOVED WITHOUT DIRTYING THE TREE. GET /api/build is answered by this harness with a build
// that differs from the tab's own meta, so the chip appears exactly as it does after a restart, and no file
// under the checkout is written (a probe left in public/ would look like a feature commit).
//
// Exit codes: 0 held; 1 a check failed; 2 the run did not measure what it claims (no Playwright, no chip).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-update-chip-force")));
const JSON_OUT = opt("--json");
const WIDTH = 1440;
const HEIGHT = 900;
const MOVED_BUILD = "beefcafe1035";
const DRAFT = "a draft the hold is protecting, typed by the reader";

let checks = 0;
let failures = 0;
let notMeasured = 0;
const ledger = { tree: TREE, movedBuild: MOVED_BUILD, cases: [], errors: [], notMeasured: [] };
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
  ledger.cases.push({ label, ok, detail });
}
const note = (text) => console.log(`      ${text}`);

const { loadPlaywright, notRun, withBrowser } = await import(pathToFileURL(path.join(TREE, "tools", "browser.mjs")).href);
if (!loadPlaywright()) {
  notMeasured += 1;
  console.log(notRun("the Force reload control", "no Playwright install found: set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright"));
  process.exit(2);
}

// ---- the sandbox panel: a spare port, its own stores, the reader's 7331 never touched -----------------
const { startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-update-chip-force-"));
mkdirSync(SHOTS, { recursive: true });
const panel = await startPanel({ root: TREE, dir });

// ---- the reading ---------------------------------------------------------------------------------------
// One read of the chip, as a reader sees it: what is on screen, what is disabled, and what the two
// controls say. A control counts as drawn only when it has a box AND the stylesheet is displaying it.
function chipState() {
  const chip = document.getElementById("update-chip");
  if (!chip) return { missing: "no #update-chip" };
  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
  };
  const reload = chip.querySelector(".uc-reload");
  const force = chip.querySelector(".uc-force");
  return {
    shown: !chip.classList.contains("hidden") && visible(chip),
    text: (chip.querySelector(".uc-text") || {}).textContent || "",
    reload: { present: Boolean(reload), drawn: visible(reload), disabled: reload ? reload.disabled : null, title: reload ? reload.title : "" },
    force: {
      present: Boolean(force),
      hidden: force ? force.hasAttribute("hidden") : null,
      drawn: visible(force),
      label: force ? force.textContent : "",
      title: force ? force.title : "",
    },
    rect: (() => {
      const r = chip.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    })(),
    navType: (performance.getEntriesByType("navigation")[0] || {}).type || "",
  };
}

const readChipOn = async (page) => page.evaluate(chipState);
const waitForChip = (page) => page.waitForSelector("#update-chip:not(.hidden)", { timeout: 20_000 });

let dialogMode = "dismiss";
const dialogs = [];
function attachDialogs(page) {
  page.on("dialog", async (d) => {
    dialogs.push({ type: d.type(), message: d.message() });
    try {
      if (dialogMode === "accept") await d.accept();
      else await d.dismiss();
    } catch {
      /* the page went away mid-answer; the navigation check owns that verdict */
    }
  });
}

// The dialog event is asynchronous: the page is blocked until this harness answers it, so a short bounded
// wait for the count to grow is what tells "no confirm was raised" from "the answer is still in flight".
async function dialogSince(page, n, timeout = 5_000) {
  const end = Date.now() + timeout;
  while (dialogs.length <= n && Date.now() < end) await page.waitForTimeout(100);
  return dialogs.length > n ? dialogs[dialogs.length - 1] : null;
}

const verdict = await withBrowser(
  async ({ page }) => {
    attachDialogs(page);
    // The moved build. Installed BEFORE the first navigation, so the page's own first poll already sees a
    // panel that restarted onto a newer build. Nothing under the checkout is touched.
    const answer = {
      version: MOVED_BUILD,
      semver: "99.0.0",
      bootedAt: new Date().toISOString(),
      restart: { semver: "99.0.0", version: MOVED_BUILD },
      since: null,
      releases: [{ version: "99.0.0", note: "feat: the chip's Force reload (queue row 1035)" }],
    };
    await page.route("**/api/build**", async (route) => {
      const url = new URL(route.request().url());
      const since = url.searchParams.get("since");
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...answer, since }) });
    });

    await page.goto(`${panel.base}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await waitForChip(page);
    await page.waitForFunction(() => document.querySelectorAll(".uc-force").length === 1, null, { timeout: 10_000 });
    note(`the chip is up on a build the tab is not running (moved build ${MOVED_BUILD})`);

    // ---- 1: nothing held, no force control -----------------------------------------------------------------
    let s = await readChipOn(page);
    check(s.shown, "the chip is drawn on a moved build");
    check(s.reload.present && s.reload.drawn, "the Reload button is drawn");
    check(s.reload.disabled === false, "with nothing held, Reload is enabled");
    check(s.force.present, "the force element is on the chip's markup");
    check(s.force.hidden === true && s.force.drawn === false, "with nothing held it is NOT drawn (hidden, zero box)");
    check(!/reload held/.test(s.text), "the chip's sentence does not claim a hold", s.text);

    // ---- 2: a real draft holds the reload, and the hold draws the control ------------------------------------
    // The New agent prompt is one of the hosts the hold watches (a real box the reader types into, the
    // spawn prompt), so the draft below is the reader's own text, not a state poke.
    const promptVisible = await page.evaluate(() => {
      const box = document.getElementById("job-prompt");
      if (!box) return false;
      const r = box.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return true;
      const head = document.querySelector("#newagent .project-head");
      if (head) head.click(); // the card was collapsed: open it the way the reader would
      return false;
    });
    if (!promptVisible) await page.waitForSelector("#job-prompt", { state: "visible", timeout: 10_000 });
    await page.evaluate(() => document.getElementById("job-prompt").focus());
    await page.keyboard.type(DRAFT);
    const typed = await page.evaluate(() => (document.getElementById("job-prompt").textContent || "").trim());
    check(typed === DRAFT, "the draft is really in the page", `${typed.length} characters`);

    await page.waitForFunction(() => !document.querySelector(".uc-force").hasAttribute("hidden"), null, { timeout: 10_000 });
    s = await readChipOn(page);
    check(s.reload.disabled === true, "the draft holds the reload: Reload is disabled");
    check(s.force.drawn === true && s.force.hidden === false, "the hold DRAWS Force reload beside it");
    check(s.force.label === "Force reload", "the control's face is the words the reader asked for", s.force.label);
    check(/confirm/.test(s.force.title), "its tooltip says a confirm stands between it and the reload", s.force.title);
    check(/reload held/.test(s.text) && /unsent draft/.test(s.text), "the chip still says why it is held", s.text);

    // ---- the screenshot: the chip held, with BOTH controls ------------------------------------------------
    const clip = { x: Math.max(0, s.rect.x - 14), y: Math.max(0, s.rect.y - 14), width: Math.ceil(s.rect.width + 28), height: Math.ceil(s.rect.height + 28) };
    const chipPng = path.join(SHOTS, "chip-held-with-both-controls.png");
    const pagePng = path.join(SHOTS, "chip-held-1440x900.png");
    await page.screenshot({ path: chipPng, clip });
    await page.screenshot({ path: pagePng, fullPage: false });
    note(`screenshots: ${chipPng} and ${pagePng}`);

    // ---- 3: the confirm names the cost, and a dismiss reloads nothing --------------------------------------
    const before = dialogs.length;
    dialogMode = "dismiss";
    await page.click(".uc-force");
    const dismissed = await dialogSince(page, before);
    check(Boolean(dismissed), "pressing Force raises a confirm");
    check(Boolean(dismissed) && dismissed.type === "confirm", "the dialog is a confirm (two answers)", dismissed ? dismissed.type : "none");
    check(Boolean(dismissed) && /unsent draft text/.test(dismissed.message) && /lost/.test(dismissed.message), "the confirm names the draft loss", dismissed ? dismissed.message : "no message");
    let after = await readChipOn(page);
    check(after.navType === "navigate", "a dismissed confirm does not reload the page", `navigation type ${after.navType}`);
    check(after.shown && after.force.drawn, "and the chip is still up, the force control still drawn");

    // ---- 4: the same press answered OK reloads, and the far side draws no force control --------------------
    await page.evaluate(() => sessionStorage.setItem("wtgui.forceProof", "survived"));
    const loaded = page.waitForEvent("load", { timeout: 20_000 }).then(() => true, () => false);
    dialogMode = "accept";
    const acceptedAt = dialogs.length;
    await page.click(".uc-force");
    const reloaded = await loaded;
    check(reloaded, "an accepted confirm reloads the tab");
    check(dialogs.length > acceptedAt, "the accepted press also raised the confirm first");
    await waitForChip(page);
    const kept = await page.evaluate(() => sessionStorage.getItem("wtgui.forceProof"));
    check(kept === "survived", "the reload is the same tab: its own sessionStorage came across", `marker ${kept}`);
    after = await readChipOn(page);
    check(after.navType === "reload", "the navigation is a reload, not a fresh open", after.navType);
    const draftGone = await page.evaluate(() => (document.getElementById("job-prompt").textContent || "").trim());
    check(draftGone === "", "the unsent draft really is gone, which is what the confirm said", `${draftGone.length} characters`);
    check(after.force.drawn === false && after.force.hidden === true, "with the hold gone the force control is NOT drawn");
    check(after.reload.disabled === false, "and Reload is enabled again");

    // ---- 5: the OTHER guard's confirm, through the same chip ------------------------------------------------
    // A running job record on the page's own state is what streaming() reads; nothing here starts a gateway
    // run. It is put on and taken off within seconds, and the shape is the one the page's own cards carry.
    const injected = await page.evaluate(() => {
      try {
        if (typeof state === "undefined" || !state || !state.jobs) return "the page exposes no state.jobs";
        state.jobs.set("row-1035-proof-running", {
          id: "row-1035-proof-running",
          thread: "row-1035-proof",
          turn: 1,
          reply: false,
          assistant: false,
          prompt: "a turn this harness put on the page to hold the chip",
          status: "running",
          startedAt: new Date().toISOString(),
          cwd: "",
          lines: [],
        });
        return "injected";
      } catch (e) {
        return String((e && e.message) || e);
      }
    });
    if (injected !== "injected") {
      notMeasured += 1;
      ledger.notMeasured.push({ case: "streaming confirm", why: injected });
      console.log(`NOTE  the streaming reason was not measured: ${injected}`);
    } else {
      await page.waitForFunction(
        () => {
          const chip = document.getElementById("update-chip");
          const force = chip && chip.querySelector(".uc-force");
          return Boolean(force) && !force.hasAttribute("hidden") && /streaming/.test(chip.querySelector(".uc-text").textContent);
        },
        null,
        { timeout: 10_000 }
      );
      s = await readChipOn(page);
      check(s.force.drawn === true, "a streaming turn holds the reload and draws the force control");
      check(/reload held/.test(s.text) && /still streaming/.test(s.text), "the chip names the streaming turn as the reason", s.text);
      const beforeStream = dialogs.length;
      dialogMode = "dismiss";
      await page.click(".uc-force");
      const streamDialog = await dialogSince(page, beforeStream);
      check(Boolean(streamDialog), "the force press while streaming raises a confirm");
      check(Boolean(streamDialog) && /keeps running in the gateway/.test(streamDialog.message), "the confirm says the turn keeps running in the gateway", streamDialog ? streamDialog.message : "no message");
      check(Boolean(streamDialog) && /not killed/.test(streamDialog.message), "and that the run is not killed");
      check(Boolean(streamDialog) && /attaches again on the new page/.test(streamDialog.message), "and that its card attaches again on the new page");
      await page.evaluate(() => state.jobs.delete("row-1035-proof-running"));
      await page.waitForFunction(() => document.querySelector(".uc-force").hasAttribute("hidden"), null, { timeout: 10_000 });
      check(true, "taking the run off the page puts the force control away again");
    }

    return failures;
  },
  { viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 2 }
).catch(async (err) => {
  notMeasured += 1;
  ledger.notMeasured.push({ case: "the run", why: String((err && err.message) || err) });
  console.log(`BROWSER-HALF-NOT-RUN  the chip was not driven: ${String((err && err.message) || err)}`);
  return undefined;
});

await panel.stop();

ledger.dialogs = dialogs;
ledger.shots = SHOTS;
ledger.checks = { checks, failures, notMeasured };
if (JSON_OUT) writeFileSync(path.resolve(JSON_OUT), JSON.stringify(ledger, null, 2), "utf8");

console.log(`\n${checks} checks, ${failures} failed, ${notMeasured} not measured.`);
console.log(`RESULT: ${failures ? `${failures} FAILED` : verdict === undefined ? "NOT MEASURED" : "ALL PASS"}`);
if (failures) process.exit(1);
process.exit(verdict === undefined ? 2 : 0);
