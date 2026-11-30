#!/usr/bin/env node
// Row #818: a submitted input keeps the newest turn in view.
//
//   node tools/verify-follow-tail.mjs
//   node tools/verify-follow-tail.mjs --root <export dir>    # serve a `git archive` of another build
//   node tools/verify-follow-tail.mjs --json <file>          # keep the raw ledger
//
// THE ASK. The reader types into a session's input, submits, and the answer arrives below the window. This drives the
// docked Chat pane over a real sandbox panel and headless Chromium, in the state the report describes: the reader has
// scrolled up into the transcript, then submits.
//
// WHAT IS DRIVEN, with the pane's own numbers read off the DOM:
//
//   parked      the reader wheels up 320 px: the pane is off its foot and its record says so (`_atBottom === false`)
//   submit      a press of Enter in the composer, with `/api/assistant/say` answered locally by a job record: the
//               press arms the latch and the pane goes to its foot
//   arrival     the new turn (40 lines) is drawn: the pane is still on its foot and the newest line is inside it
//   more        a second arrival through the page's own `updateJob` (the call its stream's landing makes): still on
//               its foot, and the latch is what carried it (the reader never scrolled back down)
//   reading     the reader wheels up again: the pane stays where they left it through the next arrival - no fight
//   jump        the ↓ chip under the newest turn: back on the foot, re-armed, and the next arrival follows
//
// The fixture is a seeded `logs/jobs.json` in the assistant's own thread. Nothing is synthesised in the page: the pane,
// the composer and the chip are the shipped ones, and the only stubbed call is the POST that would start a real turn.
//
// EXIT CODES: 0 every check held; 1 a check failed; 2 the run did not measure what it claims (no Playwright, or a
// fixture that never reached the page) - a green run can never be a pass on an empty page.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-follow-tail-shots")));
const JSON_OUT = opt("--json");
const WIDTH = 1440;
const HEIGHT = 900;
const THREAD = "panel-assistant";
const LINES_PER_TURN = 40;
const PARKED_PX = 320;

let checks = 0;
let failures = 0;
let measured = 0;
const out = { tree: TREE, cases: [], errors: [], notMeasured: [] };

function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);

// ---- the fixture: two long settled turns in the assistant's own thread ------------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-follow-tail-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const now = Date.now();
const fixtureTree = path.join(dir, "fixture-tree");
const line = (turn, n) => ({ kind: "out", text: `turn ${turn} line ${n} - a line of the transcript, long enough to wrap at any pane width`, lid: turn * 1000 + n, at: now + n * 1000 });

function turnJob(turn, { status = "done", lines = LINES_PER_TURN, at = now - 600_000 } = {}) {
  const body = [];
  for (let n = 1; n <= lines; n += 1) body.push(line(turn, n));
  return {
    id: `tkfollow${turn}`,
    thread: THREAD,
    turn,
    prompt: `fixture turn ${turn}`,
    status,
    exitCode: status === "done" ? 0 : undefined,
    startedAt: new Date(at).toISOString(),
    endedAt: status === "done" ? new Date(at + 30_000).toISOString() : undefined,
    durationMs: status === "done" ? 30_000 : undefined,
    finalMessage: status === "done" ? "done" : undefined,
    cwd: fixtureTree,
    ownerPath: fixtureTree,
    worktreePath: fixtureTree,
    worktree: path.basename(fixtureTree),
    tokens: { total: 1_234 },
    lines: body,
  };
}

const jobs = [turnJob(1, { at: now - 1_200_000 }), turnJob(2)];
writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));

const { freePort, startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const { loadPlaywright, notRun, withBrowser } = await import(pathToFileURL(path.join(TREE, "tools", "browser.mjs")).href);

// ---- the reading ----------------------------------------------------------------------------------------------
// Everything below is read off the painted pane: the body's own scroll numbers, whether its record says it is
// following, and whether the newest turn's last line is inside the scrollport.
function measure(thread) {
  const job = document.querySelector(`#assistant .job[data-thread="${thread}"]`);
  if (!job) return { missing: "the assistant's card is not on the page" };
  const body = job.querySelector(":scope > .job-body");
  if (!body) return { missing: "the card has no scroll body" };
  const turns = [...body.querySelectorAll(":scope > .turn")];
  const newest = turns[turns.length - 1] || null;
  const box = newest ? newest.getBoundingClientRect() : null;
  const pane = body.getBoundingClientRect();
  const round = (n) => Math.round(n * 100) / 100;
  return {
    turns: turns.length,
    turnIds: turns.map((t) => t.dataset.turn || null),
    cards: document.querySelectorAll(`#assistant .job[data-thread="${thread}"]`).length,
    jobs: state.jobs.size,
    scrollTop: round(body.scrollTop),
    max: round(body.scrollHeight - body.clientHeight),
    gap: round(body.scrollHeight - body.scrollTop - body.clientHeight),
    overflowing: body.scrollHeight > body.clientHeight + 1,
    atBottom: body._atBottom,
    latched: body._followLatch === true,
    latch: { ...(state.followTail || {}) },
    newestInView: Boolean(box && box.bottom <= pane.bottom + 1 && box.bottom >= pane.top),
    newestBottom: box ? round(box.bottom) : null,
    paneBottom: round(pane.bottom),
  };
}

const playwright = loadPlaywright({ root: TREE });
if (!playwright) {
  console.log(notRun("a submitted input keeps the newest turn in view", "Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)"));
  process.exit(2);
}

const port = await freePort();
const panel = await startPanel({
  dir,
  port,
  root: TREE,
  config: {
    refreshSeconds: 3600,
    worktreeSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    fetchSeconds: -1,
    discoverSeconds: 3600,
    // No gateway: the URL is a dead port, so nothing here can start a real run. The POST a press makes is answered by
    // this probe instead.
    assistant: { enabled: false },
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
  },
});

// The answer the press is allowed to receive. One job record, the shape `/api/assistant/say` answers with
// (`{ job, assistant }`), so the page's own updateJob draws the turn.
const answer = (turn) => ({ job: turnJob(turn, { status: "running", at: Date.now() }), assistant: null });

try {
  console.log(`follow-tail gate on ${TREE}`);
  console.log(`  sandbox: ${panel.base} · 2 seeded turns × ${LINES_PER_TURN} lines in ${THREAD} · no gateway · shots ${SHOTS}`);
  mkdirSync(SHOTS, { recursive: true });

  await withBrowser(
    async ({ page, pageErrors }) => {
      await page.addInitScript(() => {
        try {
          localStorage.setItem("wm.assistantOpen", "1");
          localStorage.removeItem("wtgui.zoom");
        } catch {
          /* a browser with storage off still draws the rail on its own default */
        }
      });
      await page.goto(panel.base, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(`#assistant .job[data-thread="${THREAD}"]`, { timeout: 45_000 });
      await page.setViewportSize({ width: WIDTH, height: HEIGHT });
      await page.waitForTimeout(900);

      const read = async (label) => {
        const m = await page.evaluate(measure, THREAD);
        out.cases.push({ label, ...m });
        return m;
      };

      // ---- parked: the reader has scrolled up into the transcript -------------------------------------------------
      const start = await read("opened");
      if (start.missing) {
        out.notMeasured.push(`opened: ${start.missing}`);
        check(false, "the fixture reached the page", start.missing);
        return;
      }
      measured += 1;
      note(`opened: ${start.turns} turns · scroll ${start.scrollTop} of ${start.max} · gap ${start.gap}px · atBottom ${start.atBottom}`);
      check(start.overflowing, "the transcript is longer than the pane (there is something to follow)", `${start.max}px of scroll`);

      const pane = await page.evaluate((thread) => {
        const r = document.querySelector(`#assistant .job[data-thread="${thread}"] .job-body`).getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }, THREAD);
      await page.mouse.move(pane.x, pane.y);
      await page.mouse.wheel(0, -PARKED_PX);
      await page.waitForTimeout(450);
      const parked = await read("parked");
      note(`parked: scroll ${parked.scrollTop} of ${parked.max} · gap ${parked.gap}px · atBottom ${parked.atBottom}`);
      check(parked.gap > 200, "a real wheel left the pane well above its foot", `${parked.gap}px above it`);
      check(parked.atBottom === false, "and the pane's own record says the reader is not following", `_atBottom ${parked.atBottom}`);

      // ---- submit: Enter in the composer, the answer drawn by the stubbed route ------------------------------------
      await page.route("**/api/assistant/say", async (route) => {
        await route.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify(answer(3)) });
      });
      const box = page.locator(`#assistant .reply-box[data-reply="${THREAD}"]`);
      await box.click();
      await page.keyboard.type("one more thing to do");
      await page.keyboard.press("Enter");
      await page.waitForFunction(([thread, n]) => document.querySelectorAll(`#assistant .job[data-thread="${thread}"] .job-body > .turn`).length === n, [THREAD, 3], { timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(600);
      const submitted = await read("submitted");
      note(`submitted: ${submitted.turns} turns · scroll ${submitted.scrollTop} of ${submitted.max} · gap ${submitted.gap}px · latch ${JSON.stringify(submitted.latch)}`);
      check(submitted.latch.on === true, "the press armed the follow latch", JSON.stringify(submitted.latch));
      check(submitted.latch.thread === THREAD, "on the session the box is bound to", String(submitted.latch.thread));
      check(submitted.turnIds.at(-1) === "tkfollow3", "the answer's turn is in the pane, as the newest", `newest ${submitted.turnIds.at(-1)}`);
      check(submitted.gap <= 1, "and the pane is on its foot", `${submitted.gap}px above it`);
      check(submitted.newestInView, "the newest turn's last line is inside the scrollport", `bottom ${submitted.newestBottom} vs pane ${submitted.paneBottom}`);
      await page.screenshot({ path: path.join(SHOTS, "follow-tail-submitted.png") });

      // ---- more: a second arrival through the page's own landing call -----------------------------------------------
      await page.evaluate((job) => updateJob(job, { scroll: false }), turnJob(4, { status: "running", at: Date.now() }));
      await page.waitForTimeout(700);
      const arrived = await read("arrived");
      note(`arrived: ${arrived.turns} turns · scroll ${arrived.scrollTop} of ${arrived.max} · gap ${arrived.gap}px`);
      check(arrived.turnIds.at(-1) === "tkfollow4", "the next turn arrived, as the newest", `newest ${arrived.turnIds.at(-1)}`);
      check(arrived.gap <= 1, "the latched pane re-pinned to it without the reader touching the bar", `${arrived.gap}px above the foot`);

      // ---- reading: the reader takes the pane over, and the arrival stops moving it ---------------------------------
      await page.mouse.move(pane.x, pane.y);
      await page.mouse.wheel(0, -PARKED_PX);
      await page.waitForTimeout(450);
      const reading = await read("reading");
      note(`reading: scroll ${reading.scrollTop} of ${reading.max} · gap ${reading.gap}px · latch ${JSON.stringify(reading.latch)}`);
      check(reading.gap > 200, "the reader is back up the transcript", `${reading.gap}px above the foot`);
      check(reading.latch.on === false, "and the latch let go rather than fighting them", JSON.stringify(reading.latch));

      const before = reading.scrollTop;
      await page.evaluate((job) => updateJob(job, { scroll: false }), turnJob(5, { status: "running", at: Date.now() }));
      await page.waitForTimeout(700);
      const unfought = await read("unfought");
      note(`unfought: ${unfought.turns} turns · scroll ${unfought.scrollTop} (was ${before}) · gap ${unfought.gap}px`);
      check(unfought.turnIds.at(-1) === "tkfollow5", "the turn arrived while the reader was reading", `newest ${unfought.turnIds.at(-1)}`);
      check(Math.abs(unfought.scrollTop - before) <= 1, "and the view did not chase it", `${before} → ${unfought.scrollTop}`);

      // ---- jump: the ↓ chip under the newest turn re-arms and lands on the foot --------------------------------------
      await page.locator(`#assistant .job[data-thread="${THREAD}"] .to-bottom`).last().click();
      await page.waitForTimeout(450);
      const jumped = await read("jumped");
      note(`jumped: scroll ${jumped.scrollTop} of ${jumped.max} · gap ${jumped.gap}px · latch ${JSON.stringify(jumped.latch)}`);
      check(jumped.gap <= 1, "the jump landed on the newest turn", `${jumped.gap}px above the foot`);
      check(jumped.latch.on === true, "and it re-armed the latch", JSON.stringify(jumped.latch));

      await page.evaluate((job) => updateJob(job, { scroll: false }), turnJob(6, { status: "running", at: Date.now() }));
      await page.waitForTimeout(700);
      const followed = await read("followed");
      note(`followed: ${followed.turns} turns [${followed.turnIds.join(",")}] · ${followed.cards} card(s) · ${followed.jobs} job(s) in state · scroll ${followed.scrollTop} of ${followed.max} · gap ${followed.gap}px`);
      if (pageErrors.length) note(`page errors: ${pageErrors.slice(0, 3).join(" · ")}`);
      check(followed.turnIds.at(-1) === "tkfollow6", "a turn after the jump arrived, and it is the newest drawn", `newest ${followed.turnIds.at(-1)}`);
      check(followed.gap <= 1, "the pane the reader re-armed followed it", `${followed.gap}px above the foot`);
      await page.screenshot({ path: path.join(SHOTS, "follow-tail-followed.png") });

      if (pageErrors.length) {
        out.errors.push(...pageErrors);
        check(false, "the page raised no error while the latch was driven", pageErrors.slice(0, 3).join(" · "));
      }
    },
    { root: TREE },
  );
} finally {
  console.log(`\n${checks - failures}/${checks} checks held${measured ? "" : " · nothing was measured"}`);
  if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(out, null, 1));
  await panel.stop?.();
}

process.exit(failures ? 1 : measured ? 0 : 2);
