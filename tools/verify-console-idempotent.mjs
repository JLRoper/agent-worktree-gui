// THE TURN CONSOLE STREAM IS KEYED, PROVED IN A REAL BROWSER AGAINST THIS CHECKOUT'S public/**.
//
// Queue row 1208: an assistant turn's body printed TWICE inside one card, about one turn in ten, with the panel's own
// `Prompt:` card repeated under it. The console was APPEND-ONLY (three `insertAdjacentHTML("beforeend", ...)` sites),
// so any second delivery of the same lines - a replay after a reconnect, a boot that adopted a run it lost the stream
// to, a gateway that resends everything so far - drew a second copy. The store holds the same shape: job efc02de0's
// 1,907-character answer is recorded twice (lids 2487919 and 2487921), the second copy pushed by `adoptRun` after the
// panel restarted mid-run.
//
// WHAT IS DRIVEN. A sandbox panel of its own on a spare port (never 7331, apiServer pinned at a dead port so nothing
// here can buy a worker) with one finished turn seeded before it boots. The page is the shipped one; the assertions
// feed the SHIPPED `appendJobLine` the deliveries the panel really produces and read the console back:
//
//   (1) the same line twice          -> ONE row, its words once, its key `turn#lid`, the record's buffer holding it once;
//   (2) a replay that restarts at 0  -> the console is EMPTIED, then the replayed lines are the only copy (and a
//                                       replayed line delivered twice is still one row);
//   (3) every row the console holds   -> carries a key, so a delivery that arrives after a repaint finds its row.
//
// THE SALVAGE HALF (the record, not the page) is `test/console-stream-idempotent.test.js`: a server-side test is the
// honest place for it, and the browser cannot reach `adoptRun` without a gateway.
//
//   node tools/verify-console-idempotent.mjs
//   PANEL_ROOT=<an extracted git archive> node tools/verify-console-idempotent.mjs   # the failing-first proof
//
// Without a Playwright install this prints BROWSER-HALF-NOT-RUN, counts a failure and exits non-zero rather than
// passing a half that never ran.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openPage, withBrowser } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.PANEL_ROOT ? path.resolve(process.env.PANEL_ROOT) : path.join(HERE, "..");
const JOB_ID = "j-console-keyed";
const THREAD = "wtgui-probe-console-keyed-5d2a71";

let failures = 0;
let checks = 0;
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ""}`);
  }
  return Boolean(cond);
};

// The turn the sandbox boots with: what a run really leaves, and enough of it that a repaint has something to keep.
function seedJob() {
  const at = Date.now();
  const lines = [
    { kind: "cmd", text: "POST http://127.0.0.1:9/v1/runs · session probe" },
    { kind: "dim", text: "an event from the gateway arrived after 26s" },
    { kind: "tool", text: "💻 terminal · git status --short" },
    { kind: "tool-out", text: "  ↳ terminal" },
    { kind: "text", text: "TL;DR\n- **the first thing** the answer said", lid: 1 },
    { kind: "text", text: "- the second thing, with `code`", lid: 2 },
    { kind: "result", text: "run completed · tokens 10 (in 8 / out 2)" },
  ];
  return {
    id: JOB_ID,
    thread: THREAD,
    turn: 1,
    prompt: "console keyed probe",
    displayPrompt: "console keyed probe",
    cwd: null,
    ownerPath: null,
    projectPath: null,
    sessionId: THREAD,
    status: "done",
    exitCode: 0,
    runId: "run_probe_console_keyed",
    worktree: false,
    worktreePath: null,
    branch: null,
    model: "probe/model",
    startedAt: new Date(at - 120_000).toISOString(),
    endedAt: new Date(at - 80_000).toISOString(),
    finalMessage: "TL;DR\n- **the first thing** the answer said",
    lines: lines.map((l, i) => ({ ...l, lid: l.lid ?? i + 100, at: at - 120_000 + i * 100 })),
    artifacts: [],
    attachments: [],
    subagents: [],
  };
}

let panel = null;

async function main() {
  const dir = mkdtempSync(path.join(tmpdir(), "wtgui-console-keyed-"));
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ version: 1, savedAt: new Date().toISOString(), jobs: [seedJob()] }), "utf8");
  console.log(`\n== the sandbox: its own panel on its own port, serving ${ROOT}`);
  panel = await startPanel({
    dir,
    root: ROOT,
    config: {
      apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
      assistant: { enabled: false, seconds: 3600, maxWakesPerHour: 0 },
      refreshSeconds: 3600,
      worktreeSeconds: 3600,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      fetchSeconds: 3600,
    },
  });
  ok("the sandbox answers on its own port", Boolean(panel.port) && panel.port !== 7331, `port ${panel.port}`);
  console.log(`      base: ${panel.base}`);

  await withBrowser(
    async ({ page, pageErrors }) => {
      await openPage(page, panel.base, { selector: "section.project, .job" });
      // ATTACHED, not visible: the turn's card can be drawn folded or in a zero-height dock, and the assertions below
      // read the DOM the console holds rather than the pixels it occupies (the rendered look is verify-console-render's
      // subject, not this gate's).
      const found = await page
        .waitForSelector(`pre.job-out[data-out="${JOB_ID}"]`, { state: "attached", timeout: 30_000 })
        .then(() => true)
        .catch(() => false);
      if (!ok("the seeded turn's console is on the page", found)) return;
      await page.waitForTimeout(400);

      // The deliveries, then a wait, then the reading: the word pacer types a fresh line in row by row, so a line's
      // words are on screen a moment after it lands (public/board/console.js drawRowText / public/core/type-stream.js).
      const first = await page.evaluate(({ id }) => {
        const boxOf = () => document.querySelector(`pre.job-out[data-out="${id}"]`);
        const line = { kind: "text", lid: 9101, at: Date.now(), text: "the same words, delivered twice" };
        appendJobLine({ id, line: { ...line, mode: "new" } });
        appendJobLine({ id, line: { ...line, mode: "new" } });
        const row = boxOf().querySelector('[data-lid="9101"]');
        return {
          rows: boxOf().querySelectorAll('[data-lid="9101"]').length,
          key: row ? row.dataset.lkey || "" : "",
          buffer: (jobLines(id) || []).filter((l) => String(l.lid) === "9101").length,
        };
      }, { id: JOB_ID });
      await page.waitForTimeout(2000);
      const second = await page.evaluate(({ id }) => {
        const boxOf = () => document.querySelector(`pre.job-out[data-out="${id}"]`);
        const words = (needle) => (boxOf().textContent.match(new RegExp(needle, "g")) || []).length;
        const twice = { words: words("delivered twice") };
        // A replay that restarts at line 0: the frame says `restart: true`, the console is emptied, and the replayed
        // lines are drawn into it. Delivered twice each, so one copy means both the key and the reset hold.
        appendJobLine({ id, restart: true });
        const emptied = { rows: boxOf().querySelectorAll(".jl").length, text: (boxOf().textContent || "").trim() };
        const replayed = [
          { kind: "text", lid: 9201, at: Date.now(), text: "replayed opening line" },
          { kind: "text", lid: 9202, at: Date.now(), text: "replayed closing line" },
        ];
        for (let round = 0; round < 2; round += 1) for (const l of replayed) appendJobLine({ id, line: { ...l, mode: "new" } });
        return { twice, emptied };
      }, { id: JOB_ID });
      await page.waitForTimeout(2000);
      const third = await page.evaluate(({ id }) => {
        const boxOf = () => document.querySelector(`pre.job-out[data-out="${id}"]`);
        const words = (needle) => (boxOf().textContent.match(new RegExp(needle, "g")) || []).length;
        const all = [...boxOf().querySelectorAll(".jl")];
        return {
          replay: {
            rows: [9201, 9202].map((lid) => boxOf().querySelectorAll(`[data-lid="${lid}"]`).length),
            opening: words("replayed opening line"),
            closing: words("replayed closing line"),
            buffer: (jobLines(id) || []).filter((l) => String(l.lid).startsWith("920")).length,
          },
          unkeyed: all.filter((el) => !el.dataset.lkey).length,
          total: all.length,
        };
      }, { id: JOB_ID });
      const verdict = {
        twice: { ...first, ...second.twice },
        emptied: second.emptied,
        replay: third.replay,
        unkeyed: third.unkeyed,
        total: third.total,
      };
      ok("a line delivered twice is ONE row", verdict.twice.rows === 1, `${verdict.twice.rows} rows`);
      ok("and its words are drawn once, not twice with one hidden", verdict.twice.words === 1, `${verdict.twice.words} copies`);
      ok("the row carries its key: the turn plus the line's id", verdict.twice.key === `${JOB_ID}#9101`, verdict.twice.key);
      ok("the page's own record holds the line once too", verdict.twice.buffer === 1, `${verdict.twice.buffer} buffered`);
      ok("a restart at line 0 empties the turn before the replay", verdict.emptied.rows === 0, `${verdict.emptied.rows} rows left, ${JSON.stringify(verdict.emptied.text.slice(0, 40))}`);
      ok("a replayed line delivered twice is ONE row", verdict.replay.rows[0] === 1 && verdict.replay.rows[1] === 1, JSON.stringify(verdict.replay.rows));
      ok("and each replayed line reads once", verdict.replay.opening === 1 && verdict.replay.closing === 1, JSON.stringify([verdict.replay.opening, verdict.replay.closing]));
      ok("the record the replay built holds two lines, not four", verdict.replay.buffer === 2, `${verdict.replay.buffer} buffered`);
      ok("every row this console holds carries a key", verdict.total > 0 && verdict.unkeyed === 0, `${verdict.unkeyed} of ${verdict.total} unkeyed`);
      if (pageErrors.length) {
        ok("the page raised no script error while the deliveries were drawn", false, pageErrors.slice(0, 2).map((e) => e.message || String(e)).join(" | "));
      }
    },
    { viewport: { width: 1360, height: 980 } },
  );
}

try {
  await main();
} catch (e) {
  const why = String((e && e.message) || e);
  if (/playwright/i.test(why)) {
    ok("the browser half ran", false, "BROWSER-HALF-NOT-RUN — no Playwright install found (set PANEL_PLAYWRIGHT_ROOT)");
  } else {
    ok("the gate ran to the end", false, why.split("\n")[0]);
    if (panel) console.log(`      panel log tail:\n${panel.log().split("\n").slice(-12).join("\n")}`);
  }
} finally {
  if (panel) await panel.stop();
}

console.log(`\n${failures ? "FAIL" : "PASS"} — ${checks - failures}/${checks} checks`);
process.exit(failures ? 1 : 0);
