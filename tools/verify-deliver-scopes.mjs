#!/usr/bin/env node
// THE DELIVERABLES BUTTON, ON THE REAL PAGE, IN A REAL WAVE.
//
// HARNESS: LIVE GATE
//
//   node tools/verify-deliver-scopes.mjs [--shots <dir>]
//
// WHAT THIS GATE PROVES, and why each half is a measurement rather than a look:
//
//   1. THE BUTTON IS ON EVERY TASK LINE, QUIET, AND COUNTS NOTHING. A task with a delivery and a task with none both
//      draw `deliverables`; the empty one is dashed (`is-none`), the one with a new row glows (`is-new`), and neither
//      label carries a digit. The wave head draws the aggregate, with its members' task keys on it.
//   2. THE PRESS OPENS THE MINI LIST, and it holds the delivered row with its title and its target - the header
//      list's own row shape, not a second list.
//   3. OPENING IS SEEING, FOR THAT SCOPE ONLY. The task's mark moves in the store, the board's watermark does NOT, and
//      the wave head still glows. Then the wave's open moves the wave's mark and leaves the task's where it was.
//   4. THE FRAME IS THE READER'S. The head drags the list by the hand's travel and stops on the screen on every edge;
//      the corner resizes it to the 280x160 floor and to the viewport ceiling, and the release keeps exactly what the
//      move drew; a store repaint (deliverFetch, the page's own read) leaves the place and the size alone.
//   5. THE SEARCH NARROWS ON WHAT THE ROW SAYS. A query the title answers draws the row, a query nothing answers draws
//      the no-match sentence (never the empty-list one), the count is a result count, and the clear-x restores the list.
//   6. THE x REMOVES THE ROW AND LEAVES THE FILE. The store's list loses the row; the report on disk survives.
//   7. HEALTH: zero page errors and zero console errors on the panel page.
//
// Sandbox only: its own config, port and state directory, one throwaway git repo it makes and removes, and an apiServer
// pointed at a dead port. The live panel on 7331 and ~/.wag are never touched. Without Playwright the script says
// BROWSER-NOT-RUN and exits 2 rather than passing on a half that never ran.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { git, post, startPanel, waitForState } from "./panel-testkit.mjs";
import { readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";

const WATCHDOG_MS = Number(process.env.PANEL_VERIFY_WATCHDOG_MS || 300_000);
const watchdog = setTimeout(() => {
  try {
    process.stderr.write(`WATCHDOG: ${WATCHDOG_MS}ms elapsed without the run finishing.\n`);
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
const note = (s) => console.log(`      ${s}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const args = process.argv.slice(2);
const shotDirArg = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
const shotsDir = shotDirArg ? path.resolve(shotDirArg) : null;
if (shotsDir) mkdirSync(shotsDir, { recursive: true });

// ---- the sandbox: one project, one tree, one wave with two tasks, one delivery ----------------------------------
const sandbox = mkdtempSync(path.join(tmpdir(), "wag-deliver-scopes-"));
const repos = path.join(sandbox, "repos");
mkdirSync(repos, { recursive: true });
const repo = path.join(repos, "scopes-gate");
mkdirSync(path.join(repo, "docs", "reports"), { recursive: true });
git(repo, ["init", "-q", "-b", "main"]);
writeFileSync(path.join(repo, "README.md"), "# scopes-gate\n");
git(repo, ["add", "-A"]);
git(repo, ["commit", "-q", "-m", "main: the base"]);
const tree = path.join(repo, ".worktrees", "scopes-tree");
git(repo, ["worktree", "add", "-q", "-b", "feat/scopes-tree", tree]);
const report = path.join(tree, "docs", "reports", "the-delivered-report.html");
mkdirSync(path.dirname(report), { recursive: true });
writeFileSync(report, '<!doctype html><title>The delivered report</title><h1>delivered by a run</h1>\n');
const wavesFile = path.join(sandbox, "logs", "waves.json");
const deliverablesFile = path.join(sandbox, "logs", "deliverables.json");

const panel = await startPanel({
  dir: sandbox,
  config: {
    refreshSeconds: 3600,
    worktreeSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    fetchSeconds: 3600,
    scanMode: "all",
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
    wavesFile,
    deliverablesFile,
  },
});
const base = panel.base;
const GET = async (p) => {
  const r = await fetch(`${base}${p}`);
  return { status: r.status, headers: r.headers, json: await r.json().catch(() => ({})) };
};

let shotNo = 0;
const shotName = (slug) => path.join(shotsDir, `${String((shotNo += 1)).padStart(2, "0")}-${slug}.png`);
const shotOf = async (page, slug, selector = null) => {
  if (!shotsDir) return null;
  const file = shotName(slug);
  const target = selector ? page.locator(selector).first() : null;
  if (target && (await target.count()) > 0) await target.screenshot({ path: file });
  else await page.screenshot({ path: file });
  note(`shot ${path.basename(file)}`);
  return file;
};

try {
  console.log(`sandbox: ${base}`);
  console.log(`panel pid: ${panel.pid}`);

  await waitForState(
    base,
    (s) => s.projects.flatMap((p) => (p.worktrees || []).map((w) => w.path)).some((p) => p.replace(/\\/g, "/").toLowerCase() === tree.replace(/\\/g, "/").toLowerCase()),
    "the task's worktree is on the board",
    { timeout: 120_000 },
  );

  // ---- the fixture: one initiative, one wave, two member tasks, one delivery on the first ------------------------
  console.log("\n== seed ==");
  check("the initiative tier leaves create free", (await post(base, "/api/settings/initiative-tier", { body: { tier: "remove" } })).status, 200);
  const made = await post(base, "/api/initiatives", { body: { title: "Deliverables on task lines", description: "One wave, two tasks, one delivery." } });
  check("the initiative is created", made.status, 201);
  const initiativeId = made.json?.initiative?.id;
  ok("the initiative has an id", Boolean(initiativeId), String(initiativeId || ""));

  // The roster is seeded at boot, but a read that lands while the boot pass is still finishing can answer without
  // it; poll the two doors that carry it rather than reading one empty answer as "no assistant exists".
  let assistant = null;
  for (let i = 0; i < 60 && !assistant; i += 1) {
    const state = (await GET("/api/state")).json || {};
    const viaState = state.assistant?.assistants?.[0];
    const viaOwn = viaState ? null : (await GET("/api/assistant")).json?.assistant?.assistants?.[0];
    assistant = viaState || viaOwn || null;
    if (!assistant) await sleep(500);
  }
  ok("the panel seeded an assistant", Boolean(assistant?.id), String(assistant?.id || ""));
  const withDelivery = await post(base, "/api/assistant/queue", { body: { assistantId: assistant.id, action: "add", title: "the task with a delivery", worktree: tree, project: "scopes-gate" } });
  check("the first task is filed", withDelivery.status, 200);
  const emptyTask = await post(base, "/api/assistant/queue", { body: { assistantId: assistant.id, action: "add", title: "the task with nothing yet", worktree: tree, project: "scopes-gate" } });
  check("the second task is filed", emptyTask.status, 200);
  const queue = (await GET(`/api/assistant/queue?assistantId=${assistant.id}`)).json?.queue?.tasks || [];
  const filled = queue.find((t) => t.title === "the task with a delivery");
  const quiet = queue.find((t) => t.title === "the task with nothing yet");
  ok("both filed tasks are in the queue", Boolean(filled?.id && quiet?.id), `${filled?.id} / ${quiet?.id}`);
  const thread = "scopes-gate-thread";

  const queueFile = path.join(sandbox, "logs", "assistants", assistant.id, "queue.json");
  const queued = readQueueFile(queueFile);
  if (queued.error) throw new Error(`the queue cannot be read: ${queued.error}`);
  writeQueueFile(
    queueFile,
    queued.tasks.map((t) => (t.id === filled.id || t.id === quiet.id ? { ...t, thread, waveId: "wave_01" } : t)),
    queued.nextId,
  );
  writeFileSync(
    wavesFile,
    `${JSON.stringify(
      {
        version: 1,
        byInitiative: {
          [initiativeId]: [{ id: "wave_01", initiativeId, position: 1, title: "Deliverables on a row", entryGate: { check: "clean" }, exitGate: null, template: null, auto: false }],
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  // The delivery the run recorded: one row, already carrying the task key the harvest writes.
  const key = `${assistant.id}#${filled.id}`;
  writeFileSync(
    deliverablesFile,
    `${JSON.stringify(
      {
        version: 1,
        nextSeq: 4,
        seenSeq: 0,
        scopes: {},
        entries: [
          {
            seq: 3,
            kind: "file",
            target: report.replace(/\\/g, "/"),
            title: "The delivered report",
            at: new Date().toISOString(),
            project: "scopes-gate",
            treePath: tree.replace(/\\/g, "/"),
            thread,
            jobId: "run-scopes-gate",
            task: key,
            agent: "the gate",
            // The size the row's meta line prints. The store records it at harvest from the stat it already makes, so a
            // seeded row carries it the same way a harvested one does.
            bytes: 2048,
          },
        ],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  const seeded = await GET("/api/deliverables");
  check("the store answers the seeded row", seeded.json?.entries?.length, 1);
  check("the row carries its assistant-qualified task", seeded.json?.entries?.[0]?.task, key);

  const playwright = loadPlaywright();
  if (!playwright) {
    console.log(notRun("the deliverables button on a wave's task lines", "playwright is not installed for this node (see tools/browser.mjs)"));
    failures += 1;
  } else {
    await withBrowser(
      async ({ context, page, pageErrors, consoleErrors }) => {
        await openPage(page, base, { selector: "#projects" });
        // EVERY GET OF THE STORE THIS PAGE MAKES, so "the list re-reads the store" is a number and not a claim. The
        // reader's defect was a list painted from a read that never happened: the card's files popup opened with no
        // GET at all, and coming back to the tab issued none either, so a delivery that landed while the tab was in
        // the background was in the store and in no list.
        const storeReads = [];
        page.on("request", (req) => {
          try {
            const url = new URL(req.url());
            if (req.method() === "GET" && url.pathname === "/api/deliverables") storeReads.push(Date.now());
          } catch {
            /* a request with no readable URL is not the store's */
          }
        });
        const open = await page.evaluate(() => {
          const el = document.getElementById("assistant");
          return Boolean(el) && !el.hidden && getComputedStyle(el).display !== "none";
        });
        if (!open) await page.click("#btn-assistant");
        await page.waitForSelector("#assistant:not([hidden])", { timeout: 20_000 });
        await page.click('#as-tabs [data-as-tab="initiatives"]');
        await page.waitForSelector("#as-initiatives:not(.hidden)", { timeout: 20_000 });
        await page.waitForSelector("#as-initiatives .init-card", { timeout: 30_000 });
        await page.click("#as-initiatives .init-card .init-head-btn");
        await page.waitForSelector("#as-initiatives .init-card .init-wavefold", { timeout: 20_000 });

        const filledChip = `#as-initiatives [data-wave-member="${filled.id}"] [data-deliver-scope="task:${key}"]`;
        const quietChip = `#as-initiatives [data-wave-member="${quiet.id}"] [data-deliver-scope="task:${assistant.id}#${quiet.id}"]`;
        // WHERE THE AGGREGATE IS, read from the panel rather than assumed. A wave draws TWO lines: `.wave-head` (the
        // station marker, the title and the four icon presses) and `.wave-info` under it, and every chip that is not the
        // title is drawn on the information line - the two lines together are ONE press target (public/core/waves-lane.js
        // 563-583, and the aggregate is emitted into `.wave-info` at :957-960). So the selector names the wave's own
        // information line, and the assertions below check WHICH wave row it is on and that it is not a member's line.
        // This check used to read `closest(".wave-head")`, which the chip cannot satisfy by design: it was pinning a
        // placement rows 930 and 947 moved.
        const headChip = `#as-initiatives .wave-row[data-wave-id="wave_01"] .wave-info [data-deliver-scope="wave:wave_01"]`;
        console.log("\n== the buttons ==");
        await page.waitForSelector(filledChip, { timeout: 20_000 });
        await page.waitForSelector(quietChip, { timeout: 20_000 });
        await page.waitForSelector(headChip, { timeout: 20_000 });
        const chips = await page.evaluate(
          ({ filledChip, quietChip, headChip }) => {
            const read = (selector) => {
              const el = document.querySelector(selector);
              if (!el) return null;
              return {
                text: el.textContent.trim(),
                classes: el.className,
                label: el.getAttribute("aria-label"),
                tasks: el.getAttribute("data-deliver-tasks"),
                onMember: Boolean(el.closest(".wave-member")),
                onHead: Boolean(el.closest(".wave-head")),
                onInfo: Boolean(el.closest(".wave-info")),
                waveRow: el.closest(".wave-row")?.getAttribute("data-wave-id") || "",
              };
            };
            return { filled: read(filledChip), quiet: read(quietChip), head: read(headChip) };
          },
          { filledChip, quietChip, headChip },
        );
        ok("the task with a delivery draws its button", Boolean(chips.filled), JSON.stringify(chips.filled));
        ok("the button sits on its task line", chips.filled?.onMember === true, String(chips.filled?.onMember));
        check("it glows: a row arrived after the mark", /is-new/.test(chips.filled?.classes || ""), true);
        check("its label is one word", chips.filled?.text, "deliverables");
        ok("and the label carries no count", !/\d/.test(chips.filled?.text || ""), chips.filled?.text || "");
        ok("the task with nothing still draws its button", Boolean(chips.quiet), JSON.stringify(chips.quiet));
        check("quiet: dashed, not glowing", /is-none/.test(chips.quiet?.classes || ""), true);
        check("the quiet label is the same word", chips.quiet?.text, "deliverables");
        ok("the quiet label carries no count", !/\d/.test(chips.quiet?.text || ""), chips.quiet?.text || "");
        ok(
          "the aggregate is on the wave's own head, on the information line under it",
          chips.head?.onInfo === true && chips.head?.waveRow === "wave_01" && chips.head?.onMember === false,
          JSON.stringify({ onInfo: chips.head?.onInfo, waveRow: chips.head?.waveRow, onMember: chips.head?.onMember }),
        );
        ok("the aggregate names its members' task keys", String(chips.head?.tasks || "").includes(key), String(chips.head?.tasks || ""));
        check("the aggregate carries no count either", chips.head?.text, "deliverables");
        await shotOf(page, "the-buttons-on-the-wave", "#as-initiatives .init-wavefold");

        console.log("\n== the task's list ==");
        await page.click(filledChip);
        await page.waitForSelector("#ds-pop:not([hidden])", { timeout: 10_000 });
        await page.waitForSelector(`#ds-pop [data-scope-seq="3"]`, { timeout: 10_000 });
        const panel = await page.evaluate(() => {
          const pop = document.getElementById("ds-pop");
          const row = pop.querySelector('[data-scope-seq="3"]');
          return {
            head: pop.querySelector(".ds-head")?.textContent.trim() || "",
            title: row?.querySelector(".ds-title")?.textContent.trim() || "",
            target: row?.querySelector(".ds-target")?.textContent.trim() || "",
            openAttr: row?.querySelector(".ds-title")?.getAttribute("data-scope-open") || "",
            forgetAttr: row?.querySelector(".ds-forget, [data-scope-forget]")?.getAttribute("data-scope-forget") || "",
            rows: pop.querySelectorAll("[data-scope-seq]").length,
          };
        });
        check("the list holds the one delivered row", panel.rows, 1);
        check("the row is the header list's row: the delivered title", panel.title, "The delivered report");
        check("it names the target", panel.target, "docs/reports/the-delivered-report.html");
        check("its open control names the row", panel.openAttr, "3");
        check("its remove control names the row", panel.forgetAttr, "3");
        await shotOf(page, "the-task-list", "#ds-pop");

        await sleep(400);
        const afterTask = await GET("/api/deliverables");
        check("opening the task moved the task's mark", afterTask.json?.scopes?.[`task:${key}`]?.seq, 3);
        check("and did NOT move the board's watermark", afterTask.json?.seenSeq, 0);
        ok("the wave's mark is still absent", !afterTask.json?.scopes?.["wave:wave_01"], JSON.stringify(afterTask.json?.scopes || {}));
        const stillGlows = await page.evaluate((sel) => document.querySelector(sel)?.className || "", filledChip);
        ok("the task's own glow cleared", !/is-new/.test(stillGlows), stillGlows);
        const headStillGlows = await page.evaluate((sel) => document.querySelector(sel)?.className || "", headChip);
        ok("the wave head still glows", /is-new/.test(headStillGlows), headStillGlows);

        console.log("\n== the wave's list ==");
        await page.click(headChip);
        await page.waitForSelector("#ds-pop:not([hidden])", { timeout: 10_000 });
        await page.waitForSelector(`#ds-pop [data-scope-seq="3"]`, { timeout: 10_000 });
        await sleep(400);
        const afterWave = await GET("/api/deliverables");
        check("opening the wave moved the wave's mark", afterWave.json?.scopes?.["wave:wave_01"]?.seq, 3);
        check("the task's mark is where it was", afterWave.json?.scopes?.[`task:${key}`]?.seq, 3);
        check("the board's watermark is where it was", afterWave.json?.seenSeq, 0);

        // ---- the header list, at board scope: the delivered file row paints, with the facts a reader finds it by ----
        // A file in a worktree has NO URL on the panel (server.js deliverableHref answers one only under public/), so
        // this is the row shape and the list the reader could not find the report in. Opening the list is also the
        // board's own mark moving - which is why this section comes after the two scope sections above.
        console.log("\n== the header list, at board scope ==");
        const readsBeforeBoard = storeReads.length;
        await page.click("#btn-deliver");
        await page.waitForSelector("#deliver-pop:not([hidden])", { timeout: 10_000 });
        await page.waitForSelector('#deliver-pop .dl-row[data-seq="3"]', { timeout: 20_000 });
        const boardRow = await page.evaluate(() => {
          const row = document.querySelector('#deliver-pop .dl-row[data-seq="3"]');
          const meta = row?.querySelector(".dl-meta");
          return {
            rows: document.querySelectorAll("#deliver-pop .dl-row").length,
            title: row?.querySelector(".dl-title")?.textContent.trim() || "",
            target: row?.querySelector(".dl-target")?.textContent.trim() || "",
            meta: meta?.textContent.trim() || "",
            metaTitle: meta?.getAttribute("title") || "",
            head: document.getElementById("dl-count")?.textContent.trim() || "",
            kindsOff: window.wtDeliverKinds.isOff("file", window.deliver?.kindsOff || []),
          };
        });
        check("the board list holds the one delivered file row", boardRow.rows, 1);
        check("its name is the delivered title", boardRow.title, "The delivered report");
        ok("it names the file", boardRow.target.endsWith("docs/reports/the-delivered-report.html"), boardRow.target);
        ok("the file kind is switched on, so the row is not hidden by a chip", boardRow.kindsOff === false, String(boardRow.kindsOff));
        ok(
          "the meta line says the project, the task, the thread and the size",
          /scopes-gate/.test(boardRow.meta) && boardRow.meta.includes(key) && /2 KB/.test(boardRow.meta),
          boardRow.meta,
        );
        ok("and the whole thread rides on that line's title", boardRow.metaTitle.includes(thread), boardRow.metaTitle);
        ok("opening the list read the store", storeReads.length > readsBeforeBoard, `${readsBeforeBoard} -> ${storeReads.length}`);
        await shotOf(page, "the-header-list-at-board-scope", "#deliver-pop");
        await page.click("#deliver-pop #dl-close");
        await page.waitForFunction(() => document.getElementById("deliver-pop")?.hidden === true, { timeout: 10_000 });

        // ---- and the door that makes an ALREADY-OPEN list honest when the reader comes back ----
        console.log("\n== the reader comes back to the tab ==");
        const readsBeforeVisible = storeReads.length;
        await page.evaluate(() => {
          Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await sleep(800);
        ok(
          "a page that becomes visible re-reads the store",
          storeReads.length > readsBeforeVisible,
          `${readsBeforeVisible} -> ${storeReads.length}`,
        );

        // The narrowed list the frame section measures was closed by the press outside it above; open it again, so the
        // two halves of this gate stay one run rather than two pages.
        await page.click(headChip);
        await page.waitForSelector("#ds-pop:not([hidden])", { timeout: 10_000 });
        await page.waitForSelector(`#ds-pop [data-scope-seq="3"]`, { timeout: 10_000 });

        console.log("\n== the frame: the head drags, the corner resizes ==");
        // Read the popup's drawn rectangle and the two style lengths the module writes. The page zoom is 1 here, so a
        // style length and a rect length are the same number; a gate that ran zoomed would have to divide.
        const frameOf = () =>
          page.evaluate(() => {
            const pop = document.getElementById("ds-pop");
            if (!pop || pop.hidden) return null;
            const r = pop.getBoundingClientRect();
            return {
              left: r.left,
              top: r.top,
              right: r.right,
              bottom: r.bottom,
              width: r.width,
              height: r.height,
              style: { left: pop.style.left, top: pop.style.top, width: pop.style.width, height: pop.style.height },
              view: { w: window.innerWidth, h: window.innerHeight },
              head: Boolean(pop.querySelector("[data-scope-drag]")),
              grip: Boolean(pop.querySelector("[data-scope-grip]")),
              search: Boolean(pop.querySelector("[data-scope-search]")),
            };
          });
        const inside = (f) =>
          f.left >= 8 - 0.5 && f.top >= 8 - 0.5 && f.right <= f.view.w - 8 + 0.5 && f.bottom <= f.view.h - 8 + 0.5;
        const before = await frameOf();
        ok("the panel draws a draggable head and a corner grip", Boolean(before?.head && before?.grip), JSON.stringify({ head: before?.head, grip: before?.grip }));
        // One drag by the hand's own travel. The stop is the screen, so the expectation is the clamp's answer, not a
        // fixed number: a list already near the right edge lands on it.
        const headBox = await page.locator("#ds-pop [data-scope-drag]").boundingBox();
        await page.mouse.move(headBox.x + 24, headBox.y + headBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(headBox.x + 24 + 140, headBox.y + headBox.height / 2 + 90, { steps: 12 });
        await page.mouse.up();
        const dragged = await frameOf();
        const wantLeft = Math.max(8, Math.min(before.left + 140, before.view.w - before.width - 8));
        const wantTop = Math.max(8, Math.min(before.top + 90, before.view.h - before.height - 8));
        ok(
          "the head drags the list by the hand's travel, stopped by the screen",
          Math.abs(dragged.left - wantLeft) <= 2 && Math.abs(dragged.top - wantTop) <= 2,
          `${before.left.toFixed(1)},${before.top.toFixed(1)} -> ${dragged.left.toFixed(1)},${dragged.top.toFixed(1)} (want ${wantLeft.toFixed(1)},${wantTop.toFixed(1)})`,
        );
        ok("and the whole box is still on the screen", inside(dragged), JSON.stringify({ left: dragged.left, top: dragged.top, right: dragged.right, bottom: dragged.bottom }));
        // A hand that keeps going to the bottom right corner: the box stops with its 8px margin, no part past the edge.
        const head2 = await page.locator("#ds-pop [data-scope-drag]").boundingBox();
        await page.mouse.move(head2.x + 24, head2.y + head2.height / 2);
        await page.mouse.down();
        await page.mouse.move(dragged.view.w - 2, dragged.view.h - 2, { steps: 12 });
        await page.mouse.up();
        const atEdge = await frameOf();
        ok("a drag to the screen's corner keeps every edge on it", inside(atEdge), JSON.stringify({ left: atEdge.left, top: atEdge.top, right: atEdge.right, bottom: atEdge.bottom, view: atEdge.view }));
        ok(
          "and it actually reached the right and bottom margins",
          Math.abs(atEdge.right - (atEdge.view.w - 8)) <= 2 && Math.abs(atEdge.bottom - (atEdge.view.h - 8)) <= 2,
          `right ${atEdge.right.toFixed(1)} of ${atEdge.view.w - 8}, bottom ${atEdge.bottom.toFixed(1)} of ${atEdge.view.h - 8}`,
        );
        await shotOf(page, "the-list-dragged-to-the-corner", "#ds-pop");
        // And back to the top left, which is where the corner has room for its floor.
        const head3 = await page.locator("#ds-pop [data-scope-drag]").boundingBox();
        await page.mouse.move(head3.x + 24, head3.y + head3.height / 2);
        await page.mouse.down();
        await page.mouse.move(2, 2, { steps: 12 });
        await page.mouse.up();
        const atHome = await frameOf();
        ok(
          "a drag to the top left lands on the 8px margin",
          Math.abs(atHome.left - 8) <= 2 && Math.abs(atHome.top - 8) <= 2 && inside(atHome),
          JSON.stringify({ left: atHome.left, top: atHome.top }),
        );

        // THE CORNER, ONE GESTURE: hard into the floor, read while the pointer is still down, then released. From the
        // top left the room is larger than the floor, so the floor is the number that stops the hand.
        const gripBox = await page.locator("#ds-pop [data-scope-grip]").boundingBox();
        await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
        await page.mouse.down();
        await page.mouse.move(2, 2, { steps: 12 });
        const floorDown = await frameOf();
        check("the corner stops on the 280x160 floor while the pointer is still down", [Math.round(floorDown.width), Math.round(floorDown.height)], [280, 160]);
        await page.mouse.up();
        const floorUp = await frameOf();
        check("and the release keeps exactly what the move drew", [Math.round(floorUp.width), Math.round(floorUp.height)], [280, 160]);
        ok(
          "and the floor left the top-left edge where the press froze it",
          Math.abs(floorUp.left - atHome.left) <= 1 && Math.abs(floorUp.top - atHome.top) <= 1,
          `${floorUp.left},${floorUp.top} from ${atHome.left},${atHome.top}`,
        );

        // Hard the other way: the ceiling is the room under the frozen top-left edge, not a constant.
        const grip2 = await page.locator("#ds-pop [data-scope-grip]").boundingBox();
        await page.mouse.move(grip2.x + grip2.width / 2, grip2.y + grip2.height / 2);
        await page.mouse.down();
        await page.mouse.move(floorUp.view.w - 2, floorUp.view.h - 2, { steps: 12 });
        const ceilDown = await frameOf();
        const wantW = floorUp.view.w - floorUp.left - 8;
        const wantH = floorUp.view.h - floorUp.top - 8;
        ok(
          "the corner stops at the viewport ceiling while the pointer is still down",
          Math.abs(ceilDown.width - wantW) <= 2 && Math.abs(ceilDown.height - wantH) <= 2,
          `${ceilDown.width.toFixed(1)}x${ceilDown.height.toFixed(1)} (want ${wantW.toFixed(1)}x${wantH.toFixed(1)})`,
        );
        await page.mouse.up();
        const ceilUp = await frameOf();
        ok("and the release keeps the ceiling, with the box still on the screen", inside(ceilUp), JSON.stringify({ right: ceilUp.right, bottom: ceilUp.bottom }));
        await shotOf(page, "the-list-resized-to-the-screen", "#ds-pop");

        console.log("\n== the search ==");
        const search = page.locator("#ds-pop [data-scope-search]");
        ok("the box is drawn with a count and a clear-x", (await page.locator("#ds-pop [data-scope-count]").count()) === 1 && (await page.locator("#ds-pop [data-scope-search-clear]").count()) === 1, "");
        const readSearch = () =>
          page.evaluate(() => {
            const pop = document.getElementById("ds-pop");
            const clear = pop.querySelector("[data-scope-search-clear]");
            return {
              rows: pop.querySelectorAll("[data-scope-seq]").length,
              count: pop.querySelector("[data-scope-count]")?.textContent || "",
              value: pop.querySelector("[data-scope-search]")?.value || "",
              empty: pop.querySelector(".ds-no-match")?.textContent?.trim() || "",
              clearable: clear ? !clear.disabled : false,
            };
          });
        await search.fill("delivered");
        const narrowed = await readSearch();
        check("a query the title answers draws the one row", narrowed.rows, 1);
        check("and the count is the result count", narrowed.count, "1 of 1 row");
        ok("with the clear-x awake", narrowed.clearable);
        await search.fill("zzz-no-such-row");
        const missed = await readSearch();
        check("a query nothing answers draws no row", missed.rows, 0);
        check("the count says zero of the list", missed.count, "0 of 1 row");
        ok("and the body says the query missed, not that the list is empty", /no row matches/.test(missed.empty) && !/nothing delivered here yet/.test(missed.empty), missed.empty);
        await shotOf(page, "the-search-that-missed", "#ds-pop");
        await page.click("#ds-pop [data-scope-search-clear]");
        const cleared = await readSearch();
        check("the clear-x puts every row back", cleared.rows, 1);
        check("and the count returns to the list's own number", cleared.count, "1 row");
        check("and the box is empty", cleared.value, "");
        ok("and the clear-x sleeps again", !cleared.clearable);

        // THE REPAINT THE PAGE ITSELF RUNS: deliverFetch is the one store read, and setList repaints the panel from it.
        const beforeRepaint = await frameOf();
        await page.evaluate(() => window.deliverFetch?.({ quiet: true }));
        await sleep(600);
        const afterRepaint = await frameOf();
        check(
          "a store repaint does not move or resize the reader's frame",
          [afterRepaint.style.left, afterRepaint.style.top, afterRepaint.style.width, afterRepaint.style.height],
          [beforeRepaint.style.left, beforeRepaint.style.top, beforeRepaint.style.width, beforeRepaint.style.height],
        );
        ok("and the row is still drawn after it", (await readSearch()).rows, 1);

        console.log("\n== the remove ==");
        await page.click(`#ds-pop [data-scope-forget="3"]`);
        await page.waitForSelector(`#ds-pop [data-scope-forget-yes="3"]`, { timeout: 10_000 });
        await page.click(`#ds-pop [data-scope-forget-yes="3"]`);
        await page.waitForFunction(() => !document.querySelector('#ds-pop [data-scope-seq="3"]'), { timeout: 10_000 });
        const after = await GET("/api/deliverables");
        check("the store no longer carries the row", after.json?.entries?.length, 0);
        ok("the report on disk survived the press", existsSync(report), report);

        console.log("\n== health ==");
        check("no page error was raised", pageErrors.length, 0);
        check("no console error was raised", consoleErrors.length, 0);
      },
    ).catch((err) => {
      failures += 1;
      console.log(`FAIL  the browser half could not run: ${String((err && err.message) || err)}`);
    });
  }
} finally {
  await panel.stop();
  if (!shotsDir) {
    try {
      rmSync(sandbox, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* a held git handle on Windows; the OS temp is throwaway */
    }
  } else {
    note(`sandbox kept for the screenshots: ${sandbox}`);
  }
  clearTimeout(watchdog);
}

console.log(`\n-- ${checks} checks, ${failures} failed`);
process.exit(failures ? 1 : 0);
