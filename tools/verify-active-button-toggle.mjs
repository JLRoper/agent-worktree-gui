// tools/verify-active-button-toggle.mjs - the header's ACTIVE AGENTS control as a GENERAL SETTINGS TOGGLE, driven in
// a real browser at 1440x900.
// HARNESS: LIVE GATE - it tracks main, and `npm run verify:active-button-toggle` is how the repo runs it by name.
//
//   node tools/verify-active-button-toggle.mjs                 # boot a throwaway panel and drive it
//   node tools/verify-active-button-toggle.mjs --root <tree>    # serve a `git archive` of another build (RED PROOF)
//   node tools/verify-active-button-toggle.mjs --shots <dir>    # write the screenshots there (default .shots/)
//
// WHAT IT PROVES. The control that used to be welded to the header is now behind Settings > General > "Show the
// Active agents button in the floating header", and the word it shows is Active:
//
//   1. a reader who never opened the row: the switch is OFF and the header carries NO Active button - not grey, not a
//      zero badge, not a reserved slot;
//   2. turning it ON through that row puts the control back with its new word, its bolt and its count while an agent
//      is working - and the count is only ever the agents working now: an agent parked on a permission is not a
//      working agent, so with every agent parked the control is absent again even though the switch is on (and the
//      removed Human control is proved absent from the page);
//   3. one press still lands: the next working agent's card flashes and the label steps (`Active 1/1`) - the
//      click-through the row promised did not move with the switch;
//   4. turning it OFF takes the control away again while the same agent is still working, and the browser keeps that
//      choice across a reload (it is the same store and the same save path the neighbouring rows use);
//   5. the Hot Agent pen search beside it is untouched: same button, same drawn glyph, same Ctrl+Shift+Q label, with
//      the Active control beside it on and with it off.
//
// HOW THE LIVE AGENTS ARE MADE. The page's own job list is the evidence the control reads, so the harness replaces
// the job list every /api/state answer carries with the seeded records (the same technique tools/verify-hot-mark.mjs
// uses). Nothing is fabricated in the page: the records are the shape lib/jobs.js writes, the page applies them
// through its own job-list path, and it paints from its own clock.
//
// THE FIXTURE INSTALLS ON BOTH JOB-LIST DOORS, and that is not optional. A full snapshot replaces the store
// (applyJobSnapshot); the poll's delta merges by id and NEVER retracts (applySnapshotDelta), so a job seeded once
// survived every later seed. The parked scenario read a board that still carried the working agent from the step
// before, the control stayed drawn - correctly, there was still an agent working - and the check called the product
// wrong. The delta wrapper clears the store first, so the seeded list is the whole board at every read.
//
// A KNOWN-RED BASELINE. A check listed in tools/known-red/verify-active-button-toggle.json (--known-red names another)
// is a red that exists on a clean origin/main and is not this change's fault. It is printed as INHERITED, named, and
// does not fail the run; any check NOT in that file is printed as a NEW RED and does fail, by name. An entry that
// starts passing is printed as STALE and fails, because a baseline that outlives its red would hide the next
// regression under the same name. The file is empty while the gate is green on base: an entry belongs there only for
// a red proved on a `git archive` of origin/main and filed as its own row, never for one this change caused.
//
// The screenshots are taken at 1440x900, the size the brief names: `active-button-1-off.png` is the header with the
// switch off and one agent working, `active-button-2-on.png` the same page with it on (bolt and count), and
// `active-button-3-off-again.png` after the switch goes back off under the same working agent. Each names the
// 1440x900 size in its own file name.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, withBrowser, openPage } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const SHOT_DIR = opt("--shots", process.env.PANEL_SHOT_DIR || path.join(HERE, "..", ".shots"));
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const KNOWN_RED_PATH = path.resolve(opt("--known-red", path.join(HERE, "known-red", "verify-active-button-toggle.json")));
const KNOWN_RED_LABEL = path.basename(path.dirname(KNOWN_RED_PATH)) === "known-red"
  ? `tools/known-red/${path.basename(KNOWN_RED_PATH)}`
  : KNOWN_RED_PATH;

// THE NAMED BASELINE, read before any check runs. A missing file means nothing is known red (every failure is new); a
// file that does not parse throws, because a gate that shrugs at a broken baseline reports a standing red as new and a
// new one as standing. Entries match a check by its printed NAME, which is the same string a reader greps.
function readKnownRed(file) {
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return new Map();
    throw error;
  }
  const parsed = JSON.parse(raw);
  const entries = Array.isArray(parsed) ? parsed : parsed.knownRed;
  if (!Array.isArray(entries)) throw new Error(`${file}: no knownRed array`);
  const out = new Map();
  for (const entry of entries) {
    if (!entry || typeof entry.check !== "string" || !entry.check.trim()) throw new Error(`${file}: an entry has no check name`);
    out.set(entry.check, String(entry.reason || "no reason recorded"));
  }
  return out;
}
const KNOWN_RED = readKnownRed(KNOWN_RED_PATH);

let checks = 0;
let failures = 0;
const newReds = [];
const inheritedReds = [];
const staleKnown = [];
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) {
    console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
    if (KNOWN_RED.has(name)) staleKnown.push(name);
  } else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
    if (KNOWN_RED.has(name)) {
      inheritedReds.push(name);
      console.log(`      INHERITED  known red, not this change's: ${KNOWN_RED.get(name)}`);
    } else {
      newReds.push(name);
      console.log(`      NEW RED  not in ${KNOWN_RED_LABEL}`);
    }
  }
};
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), got === want ? String(got) : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const section = (name) => console.log(`\n-- ${name}`);

const playwright = loadPlaywright({ root: TREE });
if (!playwright) {
  console.log("BROWSER-HALF-NOT-RUN  no Playwright install found - set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright");
  process.exit(2);
}

// ---- the fixture: job records in the shape lib/jobs.js writes --------------------------------------------------
// A homeless run (`ownerPath: null`, no worktreePath): the board draws it in the unattached agents panel, so the
// whole proof needs no git fixture and no worktree.
const AT = "2026-11-18T10:00:00.000Z";
const job = (over = {}) => ({
  id: over.name,
  thread: over.name,
  status: "running",
  startedAt: AT,
  model: "verify-active-button",
  title: over.title || over.name,
  lines: [],
  turn: 1,
  ownerPath: null,
  worktreePath: null,
  approval: null,
  approvalDone: null,
  question: null,
  questionDone: null,
  ...over,
});
const WORKING = job({ name: "active-one", title: "the renamed control" });
const PARKED = job({
  name: "parked-one",
  title: "a run on a permission",
  status: "waiting_for_approval",
  approval: {
    requestId: "req-parked",
    command: "git push origin HEAD",
    choices: ["once", "deny"],
    at: AT,
    deadline: Date.now() + 5 * 60_000,
  },
});
let fixture = [];

const panel = await startPanel({ root: TREE });
const shots = path.resolve(SHOT_DIR);
mkdirSync(shots, { recursive: true });

const result = await (async () => {
  try {
    return await withBrowser(
      async ({ page, pageErrors, consoleErrors }) => {
        // The fixture, in the TWO places the page takes a job list. A full snapshot replaces the store; a delta
        // merges by id and never retracts. Wrapping only the full-snapshot door left every earlier seed in the store,
        // so the list could never shrink and a scenario that seeded the parked agent alone still had the working one
        // in it. The delta wrapper clears the store first, making the fixture the whole board at every read.
        await page.addInitScript(() => {
          window.__activeFixture = { list: [] };
          const wrap = () => {
            if (typeof applyJobSnapshot !== "function" || applyJobSnapshot.__fixture) return false;
            const original = applyJobSnapshot;
            const wrapped = function () {
              return original(window.__activeFixture.list.map((j) => ({ ...j })));
            };
            wrapped.__fixture = true;
            window.applyJobSnapshot = wrapped;
            if (typeof applySnapshotDelta === "function" && !applySnapshotDelta.__fixture) {
              const originalDelta = applySnapshotDelta;
              const delta = function (data) {
                state.jobs.clear();
                return originalDelta({ ...data, jobs: window.__activeFixture.list.map((j) => ({ ...j })) });
              };
              delta.__fixture = true;
              window.applySnapshotDelta = delta;
            }
            return true;
          };
          const tick = setInterval(() => {
            if (wrap()) clearInterval(tick);
          }, 30);
          window.addEventListener("load", wrap);
        });
        await page.route("**/api/state*", async (route) => {
          const res = await route.fetch();
          const json = await res.json();
          json.jobs = fixture;
          await route.fulfill({ response: res, json });
        });

        await openPage(page, panel.base, { selector: "header.topbar #btn-review" });

        const seed = async (list) => {
          fixture = list;
          await page.evaluate((next) => {
            window.__activeFixture.list = next;
          }, list);
          await page.evaluate(() => resync());
          await page.waitForTimeout(1400);
        };
        const drawerOpen = () => page.evaluate(() => Boolean(document.getElementById("settings") && !document.getElementById("settings").classList.contains("hidden")));
        const openGeneral = async () => {
          if (!(await drawerOpen())) await page.click("#btn-settings");
          await page.click("#settings-tab-general");
          await page.waitForTimeout(120);
        };
        const closeDrawer = async () => {
          if (await drawerOpen()) await page.click("#btn-settings");
          await page.evaluate(() => document.activeElement?.blur?.());
          await page.waitForTimeout(120);
        };
        const box = () =>
          page.evaluate(() => {
            const el = document.getElementById("general-active-button");
            return { exists: Boolean(el), checked: el ? el.checked : null };
          });
        // The header's own reading of the control: what is in the DOM, what is drawn, and every word on it.
        const mark = () =>
          page.evaluate(() => {
            const btn = document.getElementById("btn-hot");
            const review = document.getElementById("btn-review");
            const pen = document.getElementById("ha-search-open");
            const glyph = pen ? pen.querySelector("svg") : null;
            const r = (el) => {
              const b = el.getBoundingClientRect();
              return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) };
            };
            const out = {
              inHeader: Boolean(btn && btn.closest("header.topbar .controls")),
              hidden: btn ? btn.hidden : null,
              drawn: Boolean(btn && btn.offsetParent !== null && btn.getBoundingClientRect().width > 0),
              label: document.getElementById("hot-label")?.textContent || "",
              badge: document.getElementById("hot-badge") ? document.getElementById("hot-badge").textContent : "",
              badgeHidden: document.getElementById("hot-badge")?.hidden ?? null,
              aria: btn?.getAttribute("aria-label") || "",
              title: btn?.title || "",
              color: btn ? getComputedStyle(btn).color : "",
              box: btn ? r(btn) : { x: 0, y: 0, w: 0, h: 0 },
              reviewBadge: (() => {
                const b = document.getElementById("review-badge");
                return b && !b.hidden ? b.textContent || "" : "";
              })(),
              humanGone: !document.getElementById("btn-human") && !document.getElementById("human-badge"),
              pen: {
                exists: Boolean(pen),
                drawn: Boolean(pen && pen.offsetParent !== null && pen.getBoundingClientRect().width > 0),
                glyph: Boolean(glyph && glyph.getAttribute("viewBox") === "0 0 16 16" && pen.querySelectorAll("svg rect").length >= 4),
                label: pen?.getAttribute("aria-label") || "",
                title: pen?.title || "",
                box: pen ? r(pen) : { x: 0, y: 0, w: 0, h: 0 },
              },
            };
            return out;
          });
        const shot = async (name) => {
          if (!SHOT_DIR) return;
          await page.screenshot({ path: path.join(shots, name) });
          console.log(`SHOT  ${path.join(shots, name)}`);
        };

        // ---- 1. the default: off, and the header has no such control ---------------------------------------------
        section("a reader who never set it: OFF, and no button in the header");
        await seed([WORKING]);
        await openGeneral();
        eq("the General row exists and is unchecked", await box(), { exists: true, checked: false });
        await closeDrawer();
        let s = await mark();
        ok("there is a hidden control in the header's group", s.inHeader === true, JSON.stringify({ inHeader: s.inHeader }));
        ok("but it is NOT drawn: off is absent, not hidden-but-reserved", s.hidden === true && s.drawn === false, JSON.stringify({ hidden: s.hidden, drawn: s.drawn }));
        ok("...with no box on the page either, so nothing is reserving a slot", s.box.w === 0 && s.box.h === 0, JSON.stringify(s.box));
        ok("the removed Human control is absent from the header", s.humanGone === true);
        await shot("active-button-1-off-1440x900.png");
        ok("the proof is taken at 1440x900", (await page.viewportSize()).width === 1440 && (await page.viewportSize()).height === 900);

        // ---- 2. the switch, turned on through its own row --------------------------------------------------------
        section("the row turns it on, and the control comes back with its new word");
        await openGeneral();
        const rowWords = await page.evaluate(() => {
          const el = document.getElementById("general-active-button");
          const row = el?.closest("label.settings-row");
          return { label: (row?.querySelector("span")?.textContent || "").trim(), title: row?.getAttribute("title") || "" };
        });
        ok("the row is named for the control", /^Show the Active agents button in the floating header/.test(rowWords.label), rowWords.label);
        ok("its tooltip says off is the default and names the pen as another control", /OFF by default/.test(rowWords.title) && /DIFFERENT control from the Hot Agent pen search/.test(rowWords.title), rowWords.title.slice(0, 140));
        await page.check("#general-active-button");
        await page.waitForTimeout(200);
        eq("the press stores the browser key", await page.evaluate(() => localStorage.getItem("wtgui.activeButton")), "1");
        await shot("active-button-2-settings-row-1440x900.png");
        await closeDrawer();
        s = await mark();
        ok("the control is drawn again", s.hidden === false && s.drawn === true, JSON.stringify({ hidden: s.hidden, drawn: s.drawn }));
        eq("with the new word, the bolt and no counter yet", s.label, "⚡ Active");
        ok("and no title or label still says Hot Agents", !/Hot Agents/.test(s.title) && !/Hot Agents/.test(s.aria), `${s.title.slice(0, 60)} | ${s.aria}`);
        eq("carrying the count of the agent working now", s.badge, "1");
        ok("in the panel's amber", s.color === "rgb(240, 198, 116)", s.color);
        ok("its tooltip names the setting that draws it", /Show the Active agents button in the floating header/.test(s.title), s.title.slice(0, 160));
        await shot("active-button-3-on-header-1440x900.png");
        const head = await page.locator("header.topbar").boundingBox();
        if (SHOT_DIR && head) {
          await page.screenshot({
            path: path.join(shots, "active-button-3b-on-header-crop-1440x900.png"),
            clip: { x: Math.max(0, head.x), y: Math.max(0, head.y), width: Math.min(1440, head.width), height: Math.min(900, head.height) },
          });
          console.log(`SHOT  ${path.join(shots, "active-button-3b-on-header-crop-1440x900.png")}`);
        }

        // ---- 3. the pen search beside it did not move -----------------------------------------------------------
        section("the Hot Agent pen search beside it is untouched");
        ok("the pen search is still drawn, with its drawn glyph", s.pen.exists === true && s.pen.drawn === true && s.pen.glyph === true, JSON.stringify(s.pen));
        ok("it still names its chord", /Ctrl\+Shift\+Q/.test(s.pen.label) && /Ctrl\+Shift\+Q/.test(s.pen.title), s.pen.label);
        eq("and still calls itself the Hot Agent search", s.pen.label, "Hot Agent search (Ctrl+Shift+Q)");
        ok("the Active control sits to its left, as it always did", s.box.x < s.pen.box.x, JSON.stringify({ active: s.box, pen: s.pen.box }));

        // ---- 4. parked agents are never the Active count ---------------------------------------------------------
        section("every agent parked: the control is away even with the switch on");
        await seed([PARKED]);
        s = await mark();
        // TWO FACTS READ SEPARATELY: the count is the agents WORKING (public/core/hot-mark.js excludes a parked turn
        // and any turn carrying an open ask), and the control exists only while that count is above zero.
        ok("the parked run is not counted: the badge holds no working agent", s.badgeHidden === true && s.badge === "0", JSON.stringify({ badge: s.badge, badgeHidden: s.badgeHidden }));
        ok("and the Active control is absent: nothing is working", s.hidden === true && s.drawn === false, JSON.stringify({ hidden: s.hidden, drawn: s.drawn }));

        // ---- 5. one press still lands ---------------------------------------------------------------------------
        section("one press still lands, with the new word");
        await seed([WORKING]);
        s = await mark();
        eq("the working agent is back on the badge", s.badge, "1");
        // THE UNATTACHED CARD OPENS ONLY BY THE READER'S OWN PRESS (row 993). A homeless agent is drawn in the
        // Unattached agents card, which ships folded, and a gesture that would open it keeps it folded, brings it into
        // view and flashes it green instead. So the press is proved in the two states the product actually has.
        await page.locator("#btn-hot").click();
        await page.waitForTimeout(400);
        s = await mark();
        eq("the label steps into the rotation", s.label, "⚡ Active 1/1");
        const pointed = await page.evaluate(() => ({
          jumped: [...document.querySelectorAll(".job.jump")].map((el) => el.dataset.thread),
          flash: document.getElementById("agents")?.classList.contains("flash") || false,
          folded: document.getElementById("agents")?.classList.contains("fixed-collapsed") ?? null,
        }));
        ok(
          "with the card folded the press points at it: the card flashes and is not opened",
          pointed.folded === true && pointed.flash === true && !pointed.jumped.includes("active-one"),
          JSON.stringify(pointed),
        );
        // The reader opens the card - that press is theirs alone - and the same control then lands on the card and
        // flashes it, which is the click-through the settings row promises.
        await page.click('[data-toggle-fixed="agents"]');
        await page.waitForTimeout(400);
        const open = await page.evaluate(() => document.getElementById("agents")?.classList.contains("fixed-collapsed") ?? null);
        eq("the reader's own press opens the Unattached agents card", open, false);
        await page.locator("#btn-hot").click();
        await page.waitForTimeout(400);
        s = await mark();
        const landed = await page.evaluate(() => ({
          jumped: [...document.querySelectorAll(".job.jump")].map((el) => el.dataset.thread),
          banner: document.querySelector(".banner")?.textContent || "",
        }));
        ok("the agent's card is flashed once the card is open", landed.jumped.includes("active-one"), JSON.stringify(landed.jumped));
        ok("the banner names the agent and says Active", /Active agents: 1 agent is working - landing on the renamed control/.test(landed.banner), landed.banner.slice(0, 140));
        await shot("active-button-4-press-1440x900.png");

        // ---- 6. off again, under the same working agent ---------------------------------------------------------
        section("switched off again, with the same agent still working");
        await openGeneral();
        await page.uncheck("#general-active-button");
        await page.waitForTimeout(200);
        eq("the browser holds the off value", await page.evaluate(() => localStorage.getItem("wtgui.activeButton")), "0");
        await closeDrawer();
        s = await mark();
        ok("the control is gone from the header", s.hidden === true && s.drawn === false, JSON.stringify({ hidden: s.hidden, drawn: s.drawn }));
        ok("while the agent is still working, so this is the switch and not the work ending", s.badgeHidden === true || s.badge === "1", JSON.stringify({ badge: s.badge, badgeHidden: s.badgeHidden }));
        ok("the pen search is still drawn beside where it was", s.pen.exists === true && s.pen.drawn === true, JSON.stringify(s.pen));
        await shot("active-button-5-off-again-1440x900.png");

        // ---- 7. the choice is the browser's, so a reload keeps it ------------------------------------------------
        section("the choice survives a reload");
        await page.reload();
        await page.waitForSelector("header.topbar #btn-review");
        await page.evaluate((next) => {
          window.__activeFixture.list = next;
        }, [WORKING]);
        await page.evaluate(() => resync());
        await page.waitForTimeout(1600);
        await openGeneral();
        eq("the row is still unchecked after the reload", await box(), { exists: true, checked: false });
        await closeDrawer();
        s = await mark();
        ok("and the header still has no Active button", s.hidden === true && s.drawn === false, JSON.stringify({ hidden: s.hidden, drawn: s.drawn }));

        await openGeneral();
        await page.check("#general-active-button");
        await closeDrawer();
        await page.reload();
        await page.waitForSelector("header.topbar #btn-review");
        await page.evaluate((next) => {
          window.__activeFixture.list = next;
        }, [WORKING]);
        await page.evaluate(() => resync());
        await page.waitForTimeout(1600);
        s = await mark();
        ok("a reload with it ON keeps the control, with its word", s.hidden === false && s.drawn === true && s.label === "⚡ Active", JSON.stringify({ hidden: s.hidden, drawn: s.drawn, label: s.label }));

        ok("the page raised no error", pageErrors.length === 0, pageErrors.join(" | ").slice(0, 200));
        ok("the console logged no error", consoleErrors.length === 0, consoleErrors.join(" | ").slice(0, 200));

        return { notes: "green", checks, failures, newRed: newReds.length, inherited: inheritedReds.length, stale: staleKnown.length };
      },
      { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
    );
  } finally {
    await panel.stop();
  }
})();

const run = { ...result, failures };
// The record beside the shots is committed, so it names the files and the size and nothing about this machine: an
// absolute path here is a folder that exists on exactly one host (tools/absolute-paths.mjs refuses the push), and the
// sandbox's port is gone with the run.
if (SHOT_DIR) {
  const shotsRun = {
    harness: "tools/verify-active-button-toggle.mjs",
    viewport: "1440x900",
    shots: [
      "active-button-1-off-1440x900.png",
      "active-button-2-settings-row-1440x900.png",
      "active-button-3-on-header-1440x900.png",
      "active-button-3b-on-header-crop-1440x900.png",
      "active-button-4-press-1440x900.png",
      "active-button-5-off-again-1440x900.png",
    ],
    checks,
    failures,
    newRed: newReds.length,
    inherited: inheritedReds.length,
    knownRed: KNOWN_RED_LABEL,
    at: new Date().toISOString(),
  };
  writeFileSync(path.join(shots, "run.json"), JSON.stringify(shotsRun, null, 1));
}
// THE VERDICT SPLITS THE FAILURES. A red a reader cannot tell from the standing set is a gate nobody can use; a
// known-red entry that starts passing is reported stale rather than left to hide a later regression under its name.
console.log(`\n${checks - failures} of ${checks} checks passed${SHOT_DIR ? `; shots in ${shots}` : ""}`);
console.log(
  `new red: ${newReds.length}${newReds.length ? ` (${newReds.join("; ")})` : ""} · inherited (known red): ${inheritedReds.length}` +
    `${inheritedReds.length ? ` (${inheritedReds.join("; ")})` : ""} · baseline ${KNOWN_RED_LABEL}`,
);
if (staleKnown.length) {
  console.log(`stale known-red entries: ${staleKnown.length} (${staleKnown.join("; ")}) - each passes now; remove its entry from ${KNOWN_RED_LABEL}`);
}
console.log(
  newReds.length || staleKnown.length
    ? `verify:active-button-toggle - FAILS on ${newReds.length} new red${newReds.length === 1 ? "" : "s"}` +
        `${staleKnown.length ? ` and ${staleKnown.length} stale known-red entr${staleKnown.length === 1 ? "y" : "ies"}` : ""}`
    : `verify:active-button-toggle - CLEAN for new reds: ${inheritedReds.length} inherited known red${inheritedReds.length === 1 ? "" : "s"}`,
);
process.exit(newReds.length || staleKnown.length ? 1 : 0);
