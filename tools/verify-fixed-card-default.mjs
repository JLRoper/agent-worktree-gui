// The Unattached agents card ships MINIMIZED, and only a reader's own click on its head opens it (rows 416 and 993).
// HARNESS: LIVE GATE - it tracks main, and `npm run verify:fixed-card-default` is how the repo runs it by name.
//
//   node tools/verify-fixed-card-default.mjs [--sandbox <dir>] [--shots <dir>] [--report <file.html>]
//
// Row 416 was the default: a hard refresh of the tab must not open the "unattached agents" card. Row 993 is the
// reader's newer rule: NO programmatic path opens it at all. A link, a search hit, an open-agent landing and the
// global Expand all keep it folded, bring the collapsed card into the window and flash it green, so the reader sees
// why the page moved and still has to press the card's own head to read inside it. A stored choice never opens it
// either: the click opens it for the visit, and a fresh load is folded.
//
// Everything runs in a sandbox of its own: a throwaway repo, a throwaway state directory, its own PANEL_CONFIG and
// port, and an apiServer pointed at a dead port, so the live panel on 7331 and the live gateway are never touched.
// The sandbox is deleted at the end (KEEP_SANDBOX=1 keeps it).
//
// SIX RENDERED CASES, each read from the DOM and quoted in the report:
//
//   1. a bare load with an empty profile: #agents carries fixed-collapsed, its body is display:none and 0px tall,
//      and #newagent is still open (the other fixed card's default is unchanged);
//   2. a click on the card's own head opens it (the one path that does), and the reload after it is folded;
//   3. the Hot Agent search's row for the unattached agent, pressed from the bottom of the page: the card stays
//      folded, is scrolled into the window and flashes green, and no store is written;
//   4. the open-agent landing (WMApp.spawn.jumpToAgent, the path an assistant message's own link takes): the same
//      three facts;
//   5. the global Expand all: the rest of the board opens, this card stays folded and is pointed at, and five
//      untouched reloads are folded;
//   6. the page's own repaint (a real resync plus renderJobs/renderConversation): the card is still folded.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { ROOT, configureRepo, freePort, git, startPanel, waitFor } from "./panel-testkit.mjs";

const args = process.argv.slice(2);
const argOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const dir = path.resolve(argOf("--sandbox") || path.join(os.tmpdir(), "wtgui-fixed-card-sandbox"));
const shotsDir = path.resolve(argOf("--shots") || path.join(dir, "shots"));
const reportPath = argOf("--report") ? path.resolve(argOf("--report")) : null;
// The report is frozen at the build it measured: a later main is a new report, never an edit to this one.
const measuredVersion = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version;

let failures = 0;
let checks = 0;
const check = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
  return Boolean(cond);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

rmSync(dir, { recursive: true, force: true });
mkdirSync(path.join(dir, "logs"), { recursive: true });
mkdirSync(shotsDir, { recursive: true });

// ---- the sandbox repo -------------------------------------------------------------------------------------------
const repos = path.join(dir, "repos");
const repo = path.join(repos, "sandbox-repo");
mkdirSync(repo, { recursive: true });
git(repo, ["init", "-q", "-b", "main"]);
configureRepo(repo);
writeFileSync(path.join(repo, "README.md"), "# sandbox repo\n", "utf8");
git(repo, ["add", "-A"]);
git(repo, ["commit", "-q", "-m", "seed the sandbox repo"]);

// One settled turn that NO worktree claims: no ownerPath, a prompt the Hot Agent search can match. That is what
// makes it an unattached agent, and the card under test is its home.
const THREAD = "tk-unattached-416";
const now = Date.now();
writeFileSync(
  path.join(dir, "logs", "jobs.json"),
  JSON.stringify(
    {
      savedAt: new Date(now).toISOString(),
      jobs: [
        {
          id: THREAD,
          thread: THREAD,
          turn: 0,
          prompt: "fixture: the unattached agent the card lists",
          status: "done",
          exitCode: 0,
          startedAt: new Date(now - 600_000).toISOString(),
          endedAt: new Date(now - 540_000).toISOString(),
          durationMs: 60_000,
          finalMessage: "done",
          cwd: repo,
          lines: [{ kind: "out", text: "the unattached card is here so the default has something to hide", lid: 1, at: now - 540_000 }],
        },
      ],
    },
    null,
    1,
  ),
  "utf8",
);

const port = await freePort();
const panel = await startPanel({
  dir,
  port,
  keep: Boolean(process.env.KEEP_SANDBOX),
  config: {
    scanRoots: [repos],
    refreshSeconds: 3,
    worktreeSeconds: 3,
    midSeconds: 8,
    dormantSeconds: 15,
    slowSeconds: 20,
    fetchSeconds: 3600,
    liveMinutes: 5,
    defaultCwd: repo,
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
    assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
  },
});
const base = panel.base;

// Every fact the report quotes is read from the rendered page, in one shape, so the cases are comparable.
const readCard = (page) =>
  page.evaluate((thread) => {
    const sec = document.getElementById("agents");
    const head = sec?.querySelector(".project-head[data-toggle-fixed]");
    const body = document.getElementById("jobs");
    const card = document.querySelector(`.job[data-thread="${thread}"]`);
    const newest = document.getElementById("newagent");
    return {
      at: new Date().toISOString(),
      agents: {
        cls: sec ? sec.className : null,
        collapsed: Boolean(sec && sec.classList.contains("fixed-collapsed")),
        headTitle: head ? head.getAttribute("title") : null,
        chev: head?.querySelector(".chev")?.textContent || null,
        height: sec ? Math.round(sec.getBoundingClientRect().height) : null,
        flash: Boolean(sec && sec.classList.contains("flash")),
        headAnimation: head ? getComputedStyle(head).animationName : null,
      },
      body: {
        display: body ? getComputedStyle(body).display : null,
        height: body ? Math.round(body.getBoundingClientRect().height) : null,
        cards: document.querySelectorAll("#jobs .job[data-thread]").length,
        cardShown: Boolean(card && card.offsetParent),
        cardHeight: card ? Math.round(card.getBoundingClientRect().height) : null,
      },
      newagent: {
        cls: newest ? newest.className : null,
        collapsed: Boolean(newest && newest.classList.contains("fixed-collapsed")),
        height: newest ? Math.round(newest.getBoundingClientRect().height) : null,
      },
      stored: {
        collapsedFixed: localStorage.getItem("wm.collapsedFixed"),
        fixedChosen: localStorage.getItem("wm.fixedChosen"),
      },
      snapshotAt: typeof state !== "undefined" ? state.lastSnapshotAt : null,
    };
  }, THREAD);

// The point's own facts: is the collapsed card inside the window (under the sticky bar), and is the green pulse
// running on it right now? Read after the flash class is seen, so a read can never be the thing that missed it.
const readPoint = (page) =>
  page.evaluate(() => {
    const sec = document.getElementById("agents");
    const head = sec?.querySelector(".project-head[data-toggle-fixed]");
    const bar = document.querySelector(".topbar");
    const r = sec.getBoundingClientRect();
    const barH = bar ? bar.getBoundingClientRect().height : 0;
    return {
      at: new Date().toISOString(),
      collapsed: sec.classList.contains("fixed-collapsed"),
      cls: sec.className,
      flash: sec.classList.contains("flash"),
      headAnimation: head ? getComputedStyle(head).animationName : null,
      boxAnimation: getComputedStyle(sec).animationName,
      inView: r.top >= barH - 1 && r.bottom <= (window.innerHeight || 0) + 1,
      top: Math.round(r.top),
      bottom: Math.round(r.bottom),
      barH: Math.round(barH),
      vh: window.innerHeight,
      scrollY: Math.round(window.scrollY),
      stored: {
        collapsedFixed: localStorage.getItem("wm.collapsedFixed"),
        fixedChosen: localStorage.getItem("wm.fixedChosen"),
      },
    };
  });

const waitExpanded = (page) => page.waitForFunction(() => !document.getElementById("agents").classList.contains("fixed-collapsed"), null, { timeout: 10_000 });
const waitCollapsed = (page) => page.waitForFunction(() => document.getElementById("agents").classList.contains("fixed-collapsed"), null, { timeout: 10_000 });
const waitFlash = (page) => page.waitForFunction(() => document.getElementById("agents").classList.contains("flash"), null, { timeout: 5_000 });

// A stored `wm.fixedChosen` may be absent, "[]" or a list: what matters is whether it still names the card.
const chosenAgents = (raw) => JSON.parse(raw || "[]").includes("agents");

// Put the page at the bottom first, so "scrolled into view" is a move the check can see. The sandbox board is
// shorter than the viewport, so the harness gives the page empty height below its content: that moves nothing in
// the card and makes the scroll a real one.
const scrollAway = async (page) => {
  await page.evaluate(() => {
    document.body.style.minHeight = "2600px";
    window.scrollTo(0, document.body.scrollHeight);
  });
  await sleep(200);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await sleep(100);
  return page.evaluate(() => {
    const r = document.getElementById("agents").getBoundingClientRect();
    return { inView: r.top >= 0 && r.bottom <= (window.innerHeight || 0) + 1, top: Math.round(r.top) };
  });
};

// One entry point: press it, then read the card once the green pulse is running. Returns the point's facts.
const driveEntry = async (page, label, press) => {
  const away = await scrollAway(page);
  check(`${label}: the card is out of the window before the press`, away.inView === false, `top ${away.top}`);
  await press();
  await waitFlash(page);
  await sleep(180);
  return readPoint(page);
};

const cases = [];

try {
  const engine = loadPlaywright();
  if (!engine) {
    console.log(notRun("the fixed card's default", "no Playwright on this machine - set PANEL_PLAYWRIGHT_ROOT"));
    failures += 1;
  } else {
    await withBrowser(
      async ({ page }) => {
        await openPage(page, base, { selector: "#agents" });
        await page.waitForSelector("#jobs .job[data-thread]", { state: "attached", timeout: 30_000 });

        // ---- case 1: a bare load, empty profile -----------------------------------------------------------------
        console.log("\n== 1. a bare load with no profile: the card is minimized ==");
        const bare = await readCard(page);
        check("#agents carries fixed-collapsed", bare.agents.collapsed === true, bare.agents.cls);
        check("…its body is not painted", bare.body.display === "none" && bare.body.height === 0, `display ${bare.body.display}, ${bare.body.height}px`);
        check("…the card is only its head tall", bare.agents.height > 0 && bare.agents.height < 120, `${bare.agents.height}px`);
        check("…the card inside it is not on screen", bare.body.cardShown === false, `cardShown ${bare.body.cardShown}`);
        check("#newagent keeps its shipped open default", bare.newagent.collapsed === false && bare.newagent.height > bare.agents.height, `${bare.newagent.cls}, ${bare.newagent.height}px`);
        check("the default is the page's state", String(bare.stored.collapsedFixed) === '["agents"]', bare.stored.collapsedFixed);
        check("…with no reader choice recorded", bare.stored.fixedChosen === null, String(bare.stored.fixedChosen));
        await page.screenshot({ path: path.join(shotsDir, "1-bare-load.png") });

        // ---- case 2: the reader's own click opens it, and the reload is folded ----------------------------------
        console.log("\n== 2. a click on the card's own head opens it, and the reload is folded ==");
        await page.click("#agents h2");
        await waitExpanded(page);
        const opened = await readCard(page);
        check("the head click removes fixed-collapsed", opened.agents.collapsed === false, opened.agents.cls);
        check("…the body is painted", opened.body.display !== "none" && opened.body.height > 0, `display ${opened.body.display}, ${opened.body.height}px`);
        check("…the unattached card is on screen", opened.body.cardShown === true && opened.body.cardHeight > 0, `card ${opened.body.cardHeight}px`);
        check("…and no chosen open is written (a visit is not a fold decision)", chosenAgents(opened.stored.fixedChosen) === false, String(opened.stored.fixedChosen));
        await page.screenshot({ path: path.join(shotsDir, "2-head-click.png") });

        await page.reload({ waitUntil: "domcontentloaded" });
        await page.waitForSelector("#jobs .job[data-thread]", { state: "attached", timeout: 30_000 });
        await waitCollapsed(page);
        const reloaded = await readCard(page);
        check("a reload after the click comes back folded", reloaded.agents.collapsed === true && reloaded.body.height === 0, `${reloaded.agents.cls}, ${reloaded.body.height}px`);
        check("…the store records the fold, not a chosen open", String(reloaded.stored.collapsedFixed) === '["agents"]' && chosenAgents(reloaded.stored.fixedChosen) === false, `${reloaded.stored.collapsedFixed} / ${reloaded.stored.fixedChosen}`);
        cases.push({ name: "2. Head click", shot: "2-head-click.png", fact: opened, extra: "reload", after: reloaded });

        // ---- case 3: entry point one, the Hot Agent search's row ------------------------------------------------
        console.log("\n== 3. the search hit for the unattached agent: folded, in the window, flashed ==");
        const searched = await driveEntry(page, "the search row", async () => {
          await page.click("#ha-search-open");
          const row = page.locator(`.ha-search-row[data-thread="${THREAD}"]`);
          await row.waitFor({ timeout: 20_000 });
          await row.click();
        });
        check("the search hit leaves the card folded", searched.collapsed === true, searched.cls);
        check("…the collapsed card is in the window", searched.inView === true, `top ${searched.top}, bottom ${searched.bottom}, bar ${searched.barH}, vh ${searched.vh}`);
        check("…and it flashed green", searched.flash === true && searched.headAnimation === "flashhead", `class ${searched.cls}, head animation ${searched.headAnimation}`);
        check("…no fold and no chosen open were written", String(searched.stored.collapsedFixed) === '["agents"]' && chosenAgents(searched.stored.fixedChosen) === false, `${searched.stored.collapsedFixed} / ${searched.stored.fixedChosen}`);
        await page.screenshot({ path: path.join(shotsDir, "3-agent-link.png") });
        cases.push({ name: "3. Search hit", shot: "3-agent-link.png", fact: searched });

        // ---- case 4: entry point two, the open-agent landing (jumpToAgent) --------------------------------------
        console.log("\n== 4. the open-agent landing on an unattached thread: folded, in the window, flashed ==");
        const jumped = await driveEntry(page, "the open-agent landing", async () => {
          await page.evaluate((thread) => window.WMApp.spawn.jumpToAgent(thread), THREAD);
        });
        check("the open-agent landing leaves the card folded", jumped.collapsed === true, jumped.cls);
        check("…the collapsed card is in the window", jumped.inView === true, `top ${jumped.top}, bottom ${jumped.bottom}, bar ${jumped.barH}, vh ${jumped.vh}`);
        check("…and it flashed green", jumped.flash === true && jumped.headAnimation === "flashhead", `class ${jumped.cls}, head animation ${jumped.headAnimation}`);
        await page.screenshot({ path: path.join(shotsDir, "4-open-agent.png") });
        cases.push({ name: "4. Open-agent landing", shot: "4-open-agent.png", fact: jumped });

        // ---- case 5: entry point three, the global Expand all, then five untouched reloads ----------------------
        console.log("\n== 5. the global Expand all, then five untouched reloads: the card stays minimized ==");
        // The header button toggles one word, so press it in the direction each press names.
        const buttonLabel = () => page.evaluate(() => document.getElementById("btn-collapse-all").textContent.trim());
        const collapseLabel = await buttonLabel();
        check("the header button reads Collapse all before the first press", /collapse/i.test(collapseLabel), collapseLabel);
        await page.click("#btn-collapse-all");
        await page.waitForTimeout(300);
        check("Collapse all folds the New agent card too", await page.evaluate(() => document.getElementById("newagent").classList.contains("fixed-collapsed")));
        const expandedAll = await driveEntry(page, "the Expand all button", async () => {
          const label = await buttonLabel();
          check("the header button reads Expand all before the second press", /expand/i.test(label), label);
          await page.click("#btn-collapse-all");
        });
        check("Expand all leaves this card folded", expandedAll.collapsed === true, expandedAll.cls);
        check("…the collapsed card is in the window", expandedAll.inView === true, `top ${expandedAll.top}, bottom ${expandedAll.bottom}, bar ${expandedAll.barH}, vh ${expandedAll.vh}`);
        check("…and it flashed green", expandedAll.flash === true && expandedAll.headAnimation === "flashhead", `class ${expandedAll.cls}, head animation ${expandedAll.headAnimation}`);
        check("…the store still holds the fold", String(expandedAll.stored.collapsedFixed) === '["agents"]', String(expandedAll.stored.collapsedFixed));
        check("…and the rest of the board did open (the New agent card)", await page.evaluate(() => !document.getElementById("newagent").classList.contains("fixed-collapsed")));
        check("…and a project section is open, which the gesture is for", await page.evaluate(() => document.querySelectorAll("section.project:not(.fixed-collapsed):not(.collapsed)").length >= 1));
        await page.screenshot({ path: path.join(shotsDir, "5-after-expand-all.png") });

        const reloads = [];
        for (let i = 1; i <= 5; i++) {
          await page.reload({ waitUntil: "domcontentloaded" });
          await page.waitForSelector("#jobs .job[data-thread]", { state: "attached", timeout: 30_000 });
          await waitCollapsed(page);
          const after = await readCard(page);
          reloads.push(after);
          check(`untouched reload ${i} comes back minimized`, after.agents.collapsed === true && after.body.height === 0, `class ${after.agents.cls}, ${after.body.height}px, chosen ${after.stored.fixedChosen}`);
        }
        await page.screenshot({ path: path.join(shotsDir, "5-five-reloads.png") });
        cases.push({ name: "5. Five untouched reloads", shot: "5-five-reloads.png", fact: expandedAll, extra: "loads 1-5", after: { reloads: reloads.map((r) => ({ cls: r.agents.cls, bodyHeight: r.body.height, chosen: r.stored.fixedChosen })) } });

        // ---- case 6: the page's own repaint ---------------------------------------------------------------------
        console.log("\n== 6. the page repaints itself: the card stays folded ==");
        const snap = (await readCard(page)).snapshotAt;
        await page.evaluate(() => resync({ automatic: true }));
        await waitFor(async () => (await page.evaluate(() => state.lastSnapshotAt)) !== snap, {
          timeoutMs: 20_000,
          what: "the page's own resync to repaint the board",
        });
        await page.evaluate(() => {
          window.WMApp.jobs.renderJobs();
          window.WMApp.jobs.renderConversation("tk-unattached-416");
        });
        await sleep(400);
        const repainted = await readCard(page);
        check("a repaint of the folded card leaves it minimized", repainted.agents.collapsed === true && repainted.body.height === 0, `class ${repainted.agents.cls}, ${repainted.body.height}px`);
        check("…the card inside it is still hidden", repainted.body.cardShown === false, `cardShown ${repainted.body.cardShown}`);
        await page.screenshot({ path: path.join(shotsDir, "6-after-repaint.png") });
        cases.push({ name: "6. After repaint", shot: "6-after-repaint.png", fact: repainted });

        cases.unshift({ name: "1. Bare load", shot: "1-bare-load.png", fact: bare });
      },
      { viewport: { width: 1440, height: 900 } },
    );
  }
} catch (e) {
  failures += 1;
  console.log(`FAIL  the harness threw - ${String((e && e.message) || e)}`);
} finally {
  await panel.stop();
}

if (reportPath) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const shot = (name) => {
    const file = path.join(shotsDir, name);
    try {
      return `data:image/png;base64,${readFileSync(file).toString("base64")}`;
    } catch {
      return "";
    }
  };
  const card = (c) => `
    <section class="case">
      <h2>${esc(c.name)}</h2>
      <div class="shots"><img src="${shot(c.shot)}" alt="${esc(c.name)} rendered"></div>
      <h3>DOM at the case</h3>
      <pre>${esc(JSON.stringify(c.fact, null, 2))}</pre>
      ${c.extra ? `<h3>${esc(c.extra)}</h3><pre>${esc(JSON.stringify(c.after || c.before || {}, null, 2))}</pre>` : ""}
    </section>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Unattached agents card - folded until the reader clicks it (rows 416 and 993)</title>
<style>
  :root { color-scheme: dark; --bg:#14171c; --panel:#1b1f26; --line:#2b313c; --ink:#e6e9ef; --dim:#9aa4b2; --green:#5fd18b; --amber:#e0b25c; }
  * { box-sizing: border-box; }
  body { margin:0; padding:28px; background:var(--bg); color:var(--ink); font:14px/1.5 "Segoe UI",system-ui,sans-serif; }
  h1 { font-size:20px; margin:0 0 4px; } h2 { font-size:16px; margin:0 0 10px; } h3 { font-size:12px; color:var(--dim); text-transform:uppercase; letter-spacing:.06em; margin:14px 0 6px; }
  .sub { color:var(--dim); margin:0 0 22px; }
  .verdict { display:inline-block; padding:2px 9px; border-radius:999px; background:${failures ? "#5a2a2a" : "#20402e"}; color:${failures ? "#f0a0a0" : "var(--green)"}; font-weight:600; }
  .case { background:var(--panel); border:1px solid var(--line); border-radius:10px; padding:16px 18px; margin:0 0 18px; }
  .shots img { width:100%; height:auto; border:1px solid var(--line); border-radius:6px; background:#0f1115; }
  pre { margin:0; padding:12px 14px; background:#101318; border:1px solid var(--line); border-radius:6px; overflow:auto; font:12px/1.5 Consolas,"Cascadia Mono",monospace; color:#cfe3d6; }
  .note { color:var(--dim); font-size:12px; margin-top:10px; }
  code { color:var(--amber); }
</style></head><body>
<h1>Unattached agents card - folded until the reader clicks it</h1>
<p class="sub">agent-worktree-gui ${esc(measuredVersion)} - row 416 (the shipped default) and row 993 (no programmatic path opens it; a press points at the folded card and flashes it green), measured ${esc(new Date().toISOString())} in headless Chromium at 1440x900 against a sandbox panel. <span class="verdict">${failures ? `${failures} failed of ${checks}` : `all ${checks} checks passed`}</span></p>
<p class="sub">The six cases are the reader's own: a bare load, a click of the card's own head and the reload after it, the search hit, the open-agent landing and the global Expand all (each from the bottom of the page, read folded, in the window and flashing), the page's own repaint, and five untouched reloads after Expand all. Each block quotes the DOM state read at that moment.</p>
${cases.map(card).join("")}
<p class="note">Method: a throwaway repo and panel config, one settled turn with no ownerPath (an unattached agent), the page's own anti-entropy resync plus the shipped renderJobs()/renderConversation() as the repaint, and Playwright for every read. The sandbox and its port are gone when the run ends.</p>
</body></html>`;
  mkdirSync(path.dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, html, "utf8");
  console.log(`REPORT  ${reportPath}`);
}

console.log(`\n${failures ? "FAIL" : "PASS"}  ${checks - failures}/${checks} checks`);
if (!checks) {
  console.log("nothing ran");
  process.exit(2);
}
if (failures) process.exit(1);
