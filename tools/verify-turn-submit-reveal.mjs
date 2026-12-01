#!/usr/bin/env node
// A submitted turn brings its own page of five into view, on both scrollers.
//
//   node tools/verify-turn-submit-reveal.mjs                    # this checkout
//   node tools/verify-turn-submit-reveal.mjs --root <export>    # serve a `git archive` of another build
//   node tools/verify-turn-submit-reveal.mjs --shots <dir>      # where the screenshots go
//   node tools/verify-turn-submit-reveal.mjs --json <file>      # keep the raw ledger
//
// THE REPORT. A reader types into a card's composer and presses Enter. The console the answer streams into is put on
// its foot by the shipped pin, but the card's PAGE of five turns keeps whatever offset the reader last looked at, and
// the scroller that holds that group of five - the page itself, on a board card - is not touched at all. So the new
// turn lands behind a pager arrow and below the fold, and the reader scrolls to find it.
//
// WHAT IS DRIVEN (nothing synthetic reaches the page): a throwaway panel of its own (tools/panel-testkit.mjs - spare
// port, own PANEL_CONFIG / HERMES_HOME / jobs.json), a dead apiServer and the board assistant OFF, so no gateway is
// called; a job store seeded with TWELVE settled turns in ONE thread (three pages of five, so the pager is drawn) plus
// four filler threads, so the page is longer than the window and the reader can be scrolled away from the card. The
// POST a press makes is answered by this probe with one job record, the shape /api/agents/reply answers with, and the
// page's own updateJob / reveal / renderConversation draw it. Every press is a real click and a real Enter.
//
// WHAT IT ASSERTS, off the painted card, at 1280x900:
//   (1) newest page and console at its foot: submit changes nothing - the page stays, the console stays on its foot,
//       the new turn's head is in view, and nothing yanks the group to the viewport's top;
//   (2) card paged back two pages: submit lands on the newest page, the new turn's head is inside the viewport, and
//       the console is at its foot;
//   (3) the window scrolled away from the card: submit brings the group of five back into view, measured as the
//       turn element's rect fully inside the viewport after the first chunk of its answer;
//   (4) paging back with NO submit leaves the page exactly where the reader put it, and the window where it was;
//   (5) the reader's own wheel after a submit ends the pin (the next chunk does not chase them), and a card the
//       console's corner gesture holds is never written through - while the pin survives the hold and seats the turn
//       again on the first line after the hand lets go.
//
// Every case prints the numbers it read: the console's scrollTop against its max, the outer scroller's scrollTop, and
// the new turn's getBoundingClientRect before and after. Nothing here asserts that a function was called.
//
// THE FAILING-FIRST PROOF is the `--root` flag, on the rule the other gates use - the same harness, the base's own
// server.js, lib/ and public/:
//   mkdir -p "$SCRATCH/main" && git archive origin/main | tar -x -C "$SCRATCH/main"
//   git -C "$SCRATCH/main" init -q -b main && git -C "$SCRATCH/main" add -A && git -C "$SCRATCH/main" commit -qm export
//   node tools/verify-turn-submit-reveal.mjs --root "$SCRATCH/main"
// The base moves neither scroller on submit, so (2) and (3) fail there and this checkout passes. The export needs its
// own one-commit repository because server.js reads `git rev-parse` at boot and dies on a bare export.
//
// Exit codes: 0 held; 1 a check failed; 2 the run did not measure what it claims (no Playwright, no card, no pager).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-turn-submit-shots")));
const JSON_OUT = opt("--json");
const WIDTH = 1280;
const HEIGHT = 900;
const THREAD = "tkview";
const TURNS = 12;
const CARD = `.job[data-thread="${THREAD}"]`;
const BOX = `.reply-box[data-reply="${THREAD}"]`;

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

// ---- the fixture: twelve settled turns in one thread, and four threads behind it --------------------------------
// The card's own tree: derived from the checkout being served, never a path from the machine this harness was written
// on (tools/absolute-paths.mjs refuses one, and a fixture label is not worth an exception). No row owns it, so the
// card is drawn in the unattached strip (#jobs), which is where a board card's scroller is the page.
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-turn-submit-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const now = Date.now();
const seedPath = path.join(TREE, ".worktrees", "submit-view-fixture-0001").replace(/\\/g, "/");
const line = (turn, n) => ({
  kind: "out",
  text: `turn ${turn} line ${n} - output long enough to be a line of a transcript in a card`,
  lid: turn * 1000 + n,
  at: now + n * 1000,
});
function turnJob(thread, turn, { status = "done", lines = 2, at = now - 600_000, id = null } = {}) {
  const body = [];
  for (let n = 1; n <= lines; n += 1) body.push(line(turn, n));
  return {
    id: id || `${thread}${turn}`,
    thread,
    turn,
    prompt: `fixture turn ${turn}`,
    status,
    exitCode: status === "done" ? 0 : undefined,
    startedAt: new Date(at).toISOString(),
    endedAt: status === "done" ? new Date(at + 30_000).toISOString() : undefined,
    durationMs: status === "done" ? 30_000 : undefined,
    finalMessage: status === "done" ? "done" : undefined,
    cwd: seedPath,
    ownerPath: seedPath,
    worktreePath: seedPath,
    worktree: "submit-view-fixture-0001",
    lines: body,
  };
}

const jobs = [];
for (let i = 1; i <= TURNS; i += 1) jobs.push(turnJob(THREAD, i, { at: now - (TURNS - i + 1) * 600_000 }));
// Filler: four older threads, so the page is taller than the window and the target card can be scrolled away from.
for (let f = 1; f <= 4; f += 1) {
  for (let t = 1; t <= 4; t += 1) jobs.push(turnJob(`tkfill${f}`, t, { at: now - 7_200_000 - f * 600_000 - t * 60_000, lines: 3 }));
}
writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));

// The kit beside the checkout being SERVED, not beside this file: `--root` has to boot the base's own server.js,
// lib/ and public/ or the comparison would prove nothing.
const { freePort, startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const { loadPlaywright, notRun, withBrowser } = await import(pathToFileURL(path.join(TREE, "tools", "browser.mjs")).href);

const playwright = loadPlaywright({ root: TREE });
if (!playwright) {
  console.log(
    notRun(
      "a submitted turn brings its own page into view",
      "Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)",
    ),
  );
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
    assistant: { enabled: false },
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
  },
});

// The answer a press is allowed to receive: one job record, the shape /api/agents/reply answers with, so the page's
// own updateJob draws the turn and focusNewTurn lands it. Twelve lines, so the console that carries them is a real
// scroll box: "scrollTop against its max" is a measurement then, not a 0 against a 0.
const answer = (turn) => ({ job: turnJob(THREAD, turn, { status: "running", lines: 12, at: Date.now() }) });

// ---- the reading ----------------------------------------------------------------------------------------------
// Everything is read off the painted card: the pager, the turns of the page, both scrollers, and the rect of the turn
// the submit is about. `isCardScrollport` is the sheet's own question about a `.job-body`, asked rather than guessed.
function measure({ thread, turnId }) {
  const esc = (v) => String(v).replace(/["\\]/g, "\\$&");
  const card = document.querySelector(`.job[data-thread="${esc(thread)}"]`);
  if (!card) return { missing: `no card for ${thread}` };
  const body = card.querySelector(":scope > .job-body");
  if (!body) return { missing: "the card has no .job-body" };
  const scroller =
    typeof isCardScrollport === "function" && isCardScrollport(body)
      ? body
      : document.scrollingElement || document.documentElement;
  const onWindow = scroller === document.scrollingElement || scroller === document.documentElement;
  const scRect = onWindow ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
  const turns = [...body.querySelectorAll(":scope > .turn")];
  const target = body.querySelector(`:scope > .turn[data-turn="${esc(turnId)}"]`);
  const tr = target ? target.getBoundingClientRect() : null;
  const consoleOf = (id) => card.querySelector(`pre.job-out[data-out="${esc(id)}"]`);
  const newest = consoleOf(turnId) || [...card.querySelectorAll("pre.job-out")].pop() || null;
  const box = card.querySelector(`.reply-box[data-reply="${esc(thread)}"]`);
  const br = box ? box.getBoundingClientRect() : null;
  // The sticky top bar's own band: a head under it is on the page and not in front of the reader.
  const barEl = document.querySelector(".topbar");
  const bar = barEl ? Math.min(barEl.getBoundingClientRect().bottom, window.innerHeight * 0.4) : 0;
  const round = (n) => Math.round(n * 100) / 100;
  return {
    thread,
    turnId,
    inJobs: Boolean(card.closest("#jobs")),
    pager: card.querySelector(".pager-n")?.textContent?.trim() || null,
    pageIds: turns.map((t) => t.dataset.turn || null),
    openIds: turns.filter((t) => !t.classList.contains("folded")).map((t) => t.dataset.turn || null),
    bar: round(bar),
    turn: tr
      ? {
          top: round(tr.top),
          bottom: round(tr.bottom),
          height: round(tr.height),
          inside: tr.top >= scRect.top - 0.5 && tr.bottom <= scRect.bottom + 0.5,
          fullyInWindow: tr.top >= -0.5 && tr.bottom <= window.innerHeight + 0.5,
          belowBar: tr.top >= bar - 0.5,
        }
      : null,
    console: newest
      ? {
          id: newest.dataset.out,
          top: round(newest.scrollTop),
          max: round(newest.scrollHeight - newest.clientHeight),
          gap: round(newest.scrollHeight - newest.scrollTop - newest.clientHeight),
        }
      : null,
    outer: {
      kind: onWindow ? "window" : "job-body",
      top: round(onWindow ? scroller.scrollTop : scroller.scrollTop),
      max: round(scroller.scrollHeight - scroller.clientHeight),
      rectTop: round(scRect.top),
      rectBottom: round(scRect.bottom),
    },
    windowY: round(window.scrollY),
    docMax: round((document.scrollingElement || document.documentElement).scrollHeight - window.innerHeight),
    box: br ? { top: round(br.top), bottom: round(br.bottom) } : null,
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
}

const linesOf = (ids) => (ids || []).join(",");
const idsOf = (list) => list.map((t) => t.id).join(",");

try {
  console.log(`turn submit reveal gate on ${TREE}`);
  console.log(`  sandbox: ${panel.base} - ${TURNS} seeded turns in ${THREAD} + 4 filler threads - no gateway - shots ${SHOTS}`);
  mkdirSync(SHOTS, { recursive: true });

  await withBrowser(
    async ({ page, pageErrors }) => {
      await page.addInitScript(() => {
        try {
          localStorage.removeItem("wtgui.zoom");
          localStorage.removeItem("wtgui.streamWords");
          localStorage.removeItem("wtgui.streamLines");
          localStorage.setItem("wtgui.streamWords", "0");
        } catch {
          /* a browser with storage off runs on the page's own defaults */
        }
      });
      await page.goto(panel.base, { waitUntil: "domcontentloaded" });
      // The unattached strip is a fixed card the panel remembers FOLDED (`fixed-collapsed`); a reader opens it with a
      // press on its head, and a card inside a folded section is not on the page at all.
      await page.waitForSelector("#agents .project-head", { timeout: 45_000 });
      await page.locator('#agents .project-head[data-toggle-fixed="agents"]').click();
      await page.waitForSelector(`${CARD} .turn-pager`, { timeout: 45_000 });
      await page.setViewportSize({ width: WIDTH, height: HEIGHT });
      await page.waitForTimeout(900);

      const read = async (label, turnId) => {
        const m = await page.evaluate(measure, { thread: THREAD, turnId });
        out.cases.push({ label, ...m });
        if (m.missing) out.notMeasured.push(`${label}: ${m.missing}`);
        return m;
      };
      const shot = async (name) => {
        const file = path.join(SHOTS, `${name}.png`);
        const at = await page.evaluate(([thread]) => {
          const card = document.querySelector(`.job[data-thread="${thread}"]`);
          const turn = card && card.querySelector(':scope > .job-body > .turn[data-turn="' + thread + '15"]');
          const r = turn ? turn.getBoundingClientRect() : null;
          return {
            y: window.scrollY,
            vh: window.innerHeight,
            turn: r ? { top: Math.round(r.top), bottom: Math.round(r.bottom) } : null,
            cardTop: card ? Math.round(card.getBoundingClientRect().top) : null,
            firstTurn: turn ? (turn.querySelector(".turn-head")?.textContent || "").trim().slice(0, 40) : null,
          };
        }, [THREAD]);
        note(`shot ${name}: ${JSON.stringify(at)}`);
        await page.screenshot({ path: file });
        note(`screenshot ${file}`);
      };
      // A repaint is the page's own: wait until the drawn page holds the turn, then let the frames settle.
      const waitPage = async (turnId, label) => {
        await page
          .waitForFunction(
            ([thread, id]) => Boolean(document.querySelector(`.job[data-thread="${thread}"] .job-body > .turn[data-turn="${id}"]`)),
            [THREAD, turnId],
            { timeout: 20_000 },
          )
          .catch(() => {});
        await page.waitForTimeout(450);
        return read(label, turnId);
      };
      const waitCount = async (want, turnId, label) => {
        await page
          .waitForFunction(
            ([thread, text]) => document.querySelector(`.job[data-thread="${thread}"] .pager-n`)?.textContent?.trim() === text,
            [THREAD, want],
            { timeout: 20_000 },
          )
          .catch(() => {});
        await page.waitForTimeout(400);
        return read(label, turnId);
      };
      // The reader's press: a real click in the box, a typed sentence, a real Enter. The POST is answered here.
      // `press` false leaves the caret in the box without pressing Enter - the reader who then scrolls away and
      // presses Enter from the keyboard, which is the state case (3) is about.
      const submit = async (turn, { press = true } = {}) => {
        await page.unroute("**/api/agents/reply").catch(() => {});
        await page.route("**/api/agents/reply", async (route) => {
          await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer(turn)) });
        });
        await page.locator(`${CARD} ${BOX}`).first().click();
        await page.keyboard.type("one more thing to do");
        if (press) await page.keyboard.press("Enter");
      };
      // A turn that has finished, through the page's own updateJob: the next Enter SENDS rather than holding the reply
      // for a thread whose newest turn is still running.
      const settle = async (turn) => {
        await page.evaluate((job) => updateJob(job, { scroll: false }), turnJob(THREAD, turn, { status: "done", at: Date.now() - 1000 }));
        await page.waitForTimeout(350);
      };
      const clearRoute = () => page.unroute("**/api/agents/reply").catch(() => {});
      const pressPager = async (dir) => {
        await page.locator(`${CARD} button[data-turn-page="${dir}"]`).click();
      };
      // Put the card's head under the sticky top bar's own band: a head at y=12 is COVERED by it, and Playwright's
      // click then scrolls the page to 0 to reach the arrow - a harness move, not the page's.
      const scrollCardTop = async () => {
        await page.evaluate(
          ([thread]) => {
            const card = document.querySelector(`.job[data-thread="${thread}"]`);
            const top = card.getBoundingClientRect().top + window.scrollY;
            window.scrollTo(0, Math.max(0, top - 150));
          },
          [THREAD],
        );
        await page.waitForTimeout(300);
      };

      // ---- (0) the fixture reached the page, on its newest page ------------------------------------------------
      const start = await read("initial", `${THREAD}${TURNS}`);
      if (start.missing) {
        check(false, "the fixture card is on the page", start.missing);
        return;
      }
      measured += 1;
      note(
        `initial: pager ${start.pager} - page [${linesOf(start.pageIds)}] - console ${start.console?.top}/${start.console?.max} - outer ${start.outer.kind} ${start.outer.top}/${start.outer.max} - window ${start.windowY}`,
      );
      check(start.inJobs, "the card is drawn in the unattached strip (a board card, so the page scrolls)", `inJobs ${start.inJobs}`);
      check(start.pager === "8–12 / 12", "the card opens on its newest page of twelve turns", JSON.stringify(start.pager));
      check(start.outer.kind === "window", "its group of five lives in the page scroller", start.outer.kind);

      // ---- (1) newest page, console at its foot: submit changes nothing --------------------------------------
      await scrollCardTop();
      const before1 = await read("1-before", `${THREAD}13`);
      await submit(13);
      const after1 = await waitPage(`${THREAD}13`, "1-after");
      note(
        `1 before: page ${before1.pager} - console ${before1.console?.top}/${before1.console?.max} (gap ${before1.console?.gap}) - window ${before1.windowY} - box top ${before1.box?.top}`,
      );
      note(
        `1 after : page ${after1.pager} - console ${after1.console?.top}/${after1.console?.max} (gap ${after1.console?.gap}) - turn ${JSON.stringify(after1.turn)} - window ${after1.windowY} - box top ${after1.box?.top}`,
      );
      check(after1.pageIds.includes(`${THREAD}13`), "the new turn is drawn on the card", linesOf(after1.pageIds));
      check(after1.pager === "9–13 / 13", "the card is still on its newest page", JSON.stringify(after1.pager));
      check((after1.console?.gap ?? 99) <= 1, "the console is at its foot", `gap ${after1.console?.gap}px`);
      check(Boolean(after1.turn?.fullyInWindow && after1.turn?.belowBar), "the new turn's head is in view, under the top bar", JSON.stringify(after1.turn));
      // The group was already in front of the reader, so nothing may have YANKED it: the reveal's own anchor is the
      // viewport's top edge (8 px), and a turn sitting at 211 px was not written to.
      check(
        (after1.turn?.top ?? -1) > (after1.bar || 0) + 40,
        "nothing scrolled the group to the viewport's top: the reader was already looking at it",
        `turn top ${after1.turn?.top}px`,
      );
      check(
        Boolean(after1.box && after1.box.top >= 0 && after1.box.bottom <= after1.viewport.height),
        "the composer is still on screen",
        JSON.stringify(after1.box),
      );
      await shot("01-newest-page-submit");
      await settle(13);

      // ---- (2) card paged back two pages: submit lands on the newest page, in view ---------------------------
      await scrollCardTop();
      await pressPager("older");
      await waitCount("6–10 / 13", `${THREAD}13`, "2-first-older");
      await pressPager("older");
      const paged = await waitCount("1–3 / 13", `${THREAD}13`, "2-paged-back");
      note(`2 paged back: pager ${paged.pager} - page [${linesOf(paged.pageIds)}] - window ${paged.windowY}`);
      check(paged.pager === "1–3 / 13", "the reader is two pages back from the newest", JSON.stringify(paged.pager));
      const before2 = await read("2-before", `${THREAD}14`);
      await submit(14);
      const after2 = await waitPage(`${THREAD}14`, "2-after");
      note(
        `2 before: pager ${before2.pager} - new turn ${JSON.stringify(before2.turn)} - window ${before2.windowY} - outer ${before2.outer.top}/${before2.outer.max}`,
      );
      note(
        `2 after : pager ${after2.pager} - new turn ${JSON.stringify(after2.turn)} - console ${after2.console?.top}/${after2.console?.max} (gap ${after2.console?.gap}) - window ${after2.windowY} - outer ${after2.outer.top}/${after2.outer.max}`,
      );
      check(after2.pager === "10–14 / 14", "submit lands the card back on its newest page", JSON.stringify(after2.pager));
      check(after2.pageIds.includes(`${THREAD}14`), "the new turn is on that page", linesOf(after2.pageIds));
      check(Boolean(after2.turn?.fullyInWindow && after2.turn?.belowBar), "the new turn's head is inside the viewport, under the top bar", JSON.stringify(after2.turn));
      check((after2.console?.gap ?? 99) <= 1, "the console is at its foot", `gap ${after2.console?.gap}px`);
      await shot("02-paged-back-submit");

      // ---- (3) the window scrolled away from the card: the group of five comes back ---------------------------
      // The reader types in the composer, then wheels down the board with the caret still in the box (focus does not
      // follow a wheel), and presses Enter from the keyboard. The card and its newest page are above the fold when the
      // press lands, which is the state the report describes: the answer starts somewhere the reader is not looking.
      await settle(14);
      await scrollCardTop();
      await submit(15, { press: false });
      // The wheel over the card's HEAD, which has nothing of its own to scroll: it goes to the page, like the reader's.
      await page.mouse.move(WIDTH / 2, 170);
      await page.mouse.wheel(0, 900);
      await page.waitForTimeout(400);
      const before3 = await read("3-before", `${THREAD}15`);
      const cardAway = await page.evaluate(([thread]) => {
        const card = document.querySelector(`.job[data-thread="${thread}"]`).getBoundingClientRect();
        return { top: Math.round(card.top * 100) / 100, bottom: Math.round(card.bottom * 100) / 100, vh: window.innerHeight, y: window.scrollY };
      }, [THREAD]);
      note(`3 window away: card ${JSON.stringify(cardAway)} - window ${before3.windowY} - turn ${JSON.stringify(before3.turn)}`);
      if (!(cardAway.bottom < 0)) {
        out.notMeasured.push(`3: the wheel could not put the card above the fold (card bottom ${cardAway.bottom}, window ${cardAway.y})`);
      }
      await page.keyboard.press("Enter");
      const landed3 = await waitPage(`${THREAD}15`, "3-landed");
      // The first chunk of the answer, through the page's own append path (the one an SSE jobline frame calls).
      await page.evaluate(
        ([thread]) => {
          const id = `${thread}15`;
          for (let n = 0; n < 4; n += 1) {
            appendJobLine({ id, line: { kind: "out", text: `first chunk of the answer - line ${n + 1} the reader came to see`, lid: 100 + n, at: Date.now() + n } });
          }
        },
        [THREAD],
      );
      await page.waitForTimeout(500);
      const after3 = await read("3-after", `${THREAD}15`);
      note(
        `3 landed: turn ${JSON.stringify(landed3.turn)} - console ${landed3.console?.top}/${landed3.console?.max} (gap ${landed3.console?.gap}) - window ${landed3.windowY}`,
      );
      note(
        `3 after chunk: turn ${JSON.stringify(after3.turn)} - console ${after3.console?.top}/${after3.console?.max} (gap ${after3.console?.gap}) - window ${after3.windowY} - outer ${after3.outer.top}/${after3.outer.max}`,
      );
      check(after3.pageIds.includes(`${THREAD}15`), "the new turn is drawn, on the newest page", linesOf(after3.pageIds));
      check(Boolean(after3.turn?.fullyInWindow && after3.turn?.belowBar), "the turn's rect is fully inside the viewport after the first chunk, under the top bar", JSON.stringify(after3.turn));
      check((after3.console?.gap ?? 99) <= 1, "the console is at its foot", `gap ${after3.console?.gap}px`);
      check(after3.windowY < before3.windowY, "the page came back down to the card the reader left", `${before3.windowY} -> ${after3.windowY}`);
      await page.waitForTimeout(1500);
      const settled3 = await read("3-settled", `${THREAD}15`);
      note(`3 settled: turn ${JSON.stringify(settled3.turn)} - window ${settled3.windowY}`);
      check(Boolean(settled3.turn?.fullyInWindow && settled3.turn?.belowBar), "and it is still there a second and a half later", JSON.stringify(settled3.turn));
      await shot("03-window-away-submit");

      // ---- (4) paging back with NO submit leaves the page where the reader put it -----------------------------
      await settle(15);
      await scrollCardTop();
      const before4 = await read("4-before", `${THREAD}15`);
      await pressPager("older");
      const older4 = await waitCount("6–10 / 15", `${THREAD}15`, "4-older");
      note(
        `4 older: pager ${older4.pager} - page [${linesOf(older4.pageIds)}] - window ${older4.windowY} (was ${before4.windowY}) - outer ${older4.outer.top} (was ${before4.outer.top})`,
      );
      check(older4.pager === "6–10 / 15", "the arrow moved the card one page back", JSON.stringify(older4.pager));
      check(
        Math.abs(older4.windowY - before4.windowY) <= 1 && Math.abs(older4.outer.top - before4.outer.top) <= 1,
        "paging with no submit leaves both scrollers where the reader put them",
        `window ${before4.windowY} -> ${older4.windowY} - outer ${before4.outer.top} -> ${older4.outer.top}`,
      );
      check(!older4.pageIds.includes(`${THREAD}15`), "and it is not chased back to the newest page", linesOf(older4.pageIds));
      await pressPager("older");
      const older4b = await waitCount("1–5 / 15", `${THREAD}15`, "4-older-again");
      note(`4 older again: pager ${older4b.pager} - window ${older4b.windowY} - outer ${older4b.outer.top}`);
      check(older4b.pager === "1–5 / 15", "a second arrow press goes one more page back", JSON.stringify(older4b.pager));
      check(
        Math.abs(older4b.windowY - before4.windowY) <= 1 && Math.abs(older4b.outer.top - before4.outer.top) <= 1,
        "and still nothing follows the pager on its own",
        `window ${older4b.windowY} vs ${before4.windowY} - outer ${older4b.outer.top} vs ${before4.outer.top}`,
      );
      await shot("04-paged-back-no-submit");

      // ---- (5) the pin is the reader's to end, and a held card is never written through ------------------------
      // Two rules that no rect can show on its own: the reader's own wheel ends the pin (so the next line of the answer
      // does not fight their reading), and a card the console's corner gesture is holding is not scrolled at all (the
      // hand owns that geometry). Both are measured as "the window did not move".
      await settle(15);
      await scrollCardTop();
      await submit(16);
      const landed5 = await waitPage(`${THREAD}16`, "5-after-submit");
      note(`5 submit: turn ${JSON.stringify(landed5.turn)} - window ${landed5.windowY}`);
      check(Boolean(landed5.turn?.fullyInWindow && landed5.turn?.belowBar), "the submit's turn is in view before the reader takes over", JSON.stringify(landed5.turn));
      // The wheel goes to the card's HEAD, which has nothing of its own to scroll: a wheel over the turn lands in the
      // console's own box and scrolls that instead of the page, which is a different gesture.
      await scrollCardTop();
      const headPoint = await page.evaluate(([thread]) => {
        const head = document.querySelector(`.job[data-thread="${thread}"] .job-head`);
        const r = head.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      }, [THREAD]);
      await page.mouse.move(headPoint.x, headPoint.y);
      await page.mouse.wheel(0, 900);
      await page.waitForTimeout(350);
      const reading5 = await read("5-reader-wheeled", `${THREAD}16`);
      await page.evaluate(
        ([thread]) => appendJobLine({ id: `${thread}16`, line: { kind: "out", text: "a line after the reader took the page over", lid: 1, at: Date.now() } }),
        [THREAD],
      );
      await page.waitForTimeout(450);
      const unfought5 = await read("5-chunk-after-wheel", `${THREAD}16`);
      note(`5 reader wheeled: window ${reading5.windowY} - turn ${JSON.stringify(reading5.turn)} - window after the chunk ${unfought5.windowY}`);
      // A couple of px of scroll anchoring as the console grows is the browser holding the reader's line, not the pin:
      // the turn this would chase is 85 px tall, and it is still above the fold.
      check(Math.abs(unfought5.windowY - reading5.windowY) <= 4, "the wheel ended the pin: the next chunk does not chase the reader", `${reading5.windowY} -> ${unfought5.windowY}`);
      check(!unfought5.turn?.fullyInWindow, "the reader is still looking where they left the page", JSON.stringify(unfought5.turn));

      // The card is held by the corner gesture: force its own hold predicate true (the gesture's answer, without a
      // hand), put the page away from the card with the panel's own scroll (no wheel, so the pin stays armed), and ask
      // for a line. Nothing may move.
      await settle(16);
      await scrollCardTop();
      await submit(17);
      const landedHeld = await waitPage(`${THREAD}17`, "5-held-submit");
      note(`5 held: submit landed at ${JSON.stringify(landedHeld.turn)} - window ${landedHeld.windowY}`);
      await page.evaluate(
        ([thread]) => {
          const card = document.querySelector(`.job[data-thread="${thread}"]`);
          window.scrollTo(0, window.scrollY + 900);
          window.__holds = 0;
          window.__origHolds = globalThis.outGripHoldsCard;
          globalThis.outGripHoldsCard = () => {
            window.__holds += 1;
            return true;
          };
        },
        [THREAD],
      );
      await page.waitForTimeout(350);
      const heldBefore = await read("5-held-before", `${THREAD}17`);
      await page.evaluate(
        ([thread]) => appendJobLine({ id: `${thread}17`, line: { kind: "out", text: "a line while the corner is held", lid: 2, at: Date.now() } }),
        [THREAD],
      );
      await page.waitForTimeout(450);
      const heldAfter = await read("5-held-after", `${THREAD}17`);
      const holds = await page.evaluate(() => window.__holds);
      note(`5 held: window ${heldBefore.windowY} -> ${heldAfter.windowY} - turn ${JSON.stringify(heldAfter.turn)} - the predicate was asked ${holds} time(s)`);
      check(holds > 0, "the corner gesture's hold predicate is what the pin asks", `${holds} ask(s)`);
      check(Math.abs(heldAfter.windowY - heldBefore.windowY) <= 1, "a card the corner gesture holds is never written through", `${heldBefore.windowY} -> ${heldAfter.windowY}`);
      check(!heldAfter.turn?.fullyInWindow, "and the held card is left exactly as the hand had it", JSON.stringify(heldAfter.turn));

      // The hand lets go: the pin was not lost, and the next line seats the turn again.
      await page.evaluate(() => {
        globalThis.outGripHoldsCard = window.__origHolds;
      });
      await page.evaluate(
        ([thread]) => appendJobLine({ id: `${thread}17`, line: { kind: "out", text: "a line after the hand let go", lid: 3, at: Date.now() } }),
        [THREAD],
      );
      await page.waitForTimeout(500);
      const released5 = await read("5-released", `${THREAD}17`);
      note(`5 released: window ${released5.windowY} - turn ${JSON.stringify(released5.turn)}`);
      check(Boolean(released5.turn?.fullyInWindow && released5.turn?.belowBar), "the next line after the hand lets go seats the turn in view", JSON.stringify(released5.turn));
      await shot("05-standdown-and-hold");
      await clearRoute();

      out.errors = (pageErrors || []).slice(0, 3);
      check(out.errors.length === 0, "no page error along the way", out.errors[0] || "clean");
    },
    { viewport: { width: WIDTH, height: HEIGHT } },
  );
} finally {
  await panel.stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(out, null, 1), "utf8");
for (const f of out.notMeasured) console.log(`  ? ${f}`);
if (out.notMeasured.length) {
  console.log(`RESULT: NOT MEASURED (${out.notMeasured.length} reason(s))`);
  process.exit(2);
}
console.log(`\n${checks - failures}/${checks} checks held${measured ? "" : " - nothing was measured"}`);
console.log(failures ? `RESULT: ${failures}/${checks} FAILED` : `RESULT: ALL PASS (${checks} checks)`);
process.exit(failures ? 1 : 0);
