#!/usr/bin/env node
// HARNESS: the reader's own submit must not move the document.
//
//   node tools/verify-turn-input-scroll.mjs                    # this checkout
//   node tools/verify-turn-input-scroll.mjs --root <export>    # serve a `git archive` of another build
//   node tools/verify-turn-input-scroll.mjs --shots <dir>      # where the screenshots go
//   node tools/verify-turn-input-scroll.mjs --json <file>      # keep the raw ledger
//
// THE REPORT (queue row 968). A reader types a turn into an assistant and presses Enter; the whole panel scrolls
// down through the board's projects and worktree folders instead of the assistant's own console coming to the
// reader. The landing itself (last page, every other turn folded, the new turn open, its console on its foot) was
// already right; what moved the DOCUMENT was public/app.js's submit path: `focusNewTurn`'s composer correction was
// `window.scrollBy(0, delta)` and `revealTurnInView` / `armTurnView` target the page scroller for a board card.
//
// THE RULE THIS GATE HOLDS. On a HUMAN submit (the console's own box, Enter or Send, no origin on the answered turn):
//   (1) the card goes to its last page of five turns and every other turn folds, both copies of a pinned one;
//   (2) the newest console comes to its own bottom, and in the assistant's Chat pane the pane's body comes to ITS
//       foot, so the last output line sits directly above the turn input box;
//   (3) window.scrollY does not move, and no page-level write on the press asks for any offset but the one the
//       reader was already at. The scrollport that moves is the card's own pane body (or the console itself), never
//       the document.
//
// WHAT IS DRIVEN (nothing synthetic reaches the page). A throwaway panel of its own (tools/panel-testkit.mjs: spare
// port, own PANEL_CONFIG / HERMES_HOME / jobs.json, the reader's panel on 7331 is never started, read or written), a
// dead apiServer, and this probe answering the two POSTs the two boxes make with one job record each - the shape
// /api/assistant/say and /api/agents/reply answer with - so every press is a real click, a real keyboard type and a
// real Enter, and the page's own updateJob / focusNewTurn / renderConversation draw and land the turn. The board is
// made taller than the window by the fixture repo's own worktree rows, so the reader can be scrolled away from the
// card: a document with nowhere to scroll would pass this gate without measuring anything.
//
// THE MOVER LOG. Just before each press the page's `window.scrollTo`, `window.scrollBy` and
// `Element.prototype.scrollIntoView` are wrapped: each call records the offset it asked for and the stack that asked.
// The checks read that ledger, so "the document did not move" is a statement about who wrote, not only about the
// number afterwards. The page's own restore after a card rebuild (public/board/conversation.js, `window.scrollTo`
// back to the reader's `pageY`) is allowed and is named in the ledger as a restore.
//
// THE FAILING-FIRST PROOF is `--root`, on the rule the other gates use: the same harness against a `git archive` of
// another build, with that build's own server.js, lib/ and public/:
//   mkdir -p "$SCRATCH/main" && git archive origin/main | tar -x -C "$SCRATCH/main"
//   git -C "$SCRATCH/main" init -q -b main && git -C "$SCRATCH/main" add -A && git -C "$SCRATCH/main" commit -qm export
//   node tools/verify-turn-input-scroll.mjs --root "$SCRATCH/main"
// On the base, the assistant press scrolls the document by the composer correction and the worker press scrolls it
// again through revealTurnInView; both (3) checks fail there while this checkout holds them.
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
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-turn-input-scroll")));
const JSON_OUT = opt("--json");
const WIDTH = 1440;
const HEIGHT = 900;
const A = "panel-assistant";
const W = "tkinputscroll-work";
const TURNS = 12;
const PER_PAGE = 5;
const PAGE_TOL = 2;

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

// ---- the fixture: twelve settled turns in each thread, and a board taller than the window ------------------------
// The fixture repo is built under the sandbox, so nothing here names a path from the machine this file was written
// on. Nine worktrees make the board tall enough that a page-level write has somewhere to go.
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-turn-input-scroll-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const { freePort, git, startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const { loadPlaywright, notRun, withBrowser } = await import(pathToFileURL(path.join(TREE, "tools", "browser.mjs")).href);

const repo = path.join(dir, "repos", "input-scroll-repo");
mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
git(repo, "init", "-q", "-b", "main");
writeFileSync(path.join(repo, "README.md"), "# the input scroll fixture\n", "utf8");
git(repo, "add", ".");
git(repo, "commit", "-q", "-m", "first");
for (let i = 1; i <= 20; i += 1) {
  git(repo, "worktree", "add", "-q", "-b", `wtgui/input-row-${i}-a1b2c${i}`, path.join(repo, ".worktrees", `input-row-${i}-a1b2c${i}`), "main");
}

const now = Date.now();
const seedLines = (turn, n) => [
  { kind: "text", text: `turn ${turn}: what the assistant did about the plumbing`, lid: turn * 100 + 1, at: now + 1 },
  ...Array.from({ length: n }, (_, k) => ({ kind: "tool", text: `terminal . step ${k + 1} of turn ${turn}`, lid: turn * 100 + k + 2, at: now + k + 2 })),
];
function turnJob(thread, turn, { status = "done", lines = 14, at = now, id = null } = {}) {
  return {
    id: id || `${thread === A ? "tkas" : "tkin"}${String(turn).padStart(2, "0")}`,
    thread,
    turn,
    reply: turn > 1,
    assistant: thread === A,
    prompt: `turn ${turn}: the reader's ask`,
    status,
    exitCode: status === "done" ? 0 : undefined,
    startedAt: new Date(at).toISOString(),
    endedAt: status === "done" ? new Date(at + 30_000).toISOString() : undefined,
    cwd: path.join(dir, "assistant-cwd"),
    lines: seedLines(turn, lines),
  };
}
const jobs = [];
for (let i = 1; i <= TURNS; i += 1) {
  jobs.push(turnJob(A, i, { at: now - (TURNS - i + 1) * 600_000 }));
  jobs.push(turnJob(W, i, { at: now - (TURNS - i + 1) * 600_000 }));
}
// Filler cards under the unattached strip, so the document is far taller than any offset the reader is parked at:
// a page that cannot scroll would pass the whole gate without measuring anything.
for (let f = 1; f <= 6; f += 1) {
  for (let t = 1; t <= 3; t += 1) jobs.push(turnJob(`tkfill${f}`, t, { at: now - 7_200_000 - f * 600_000 - t * 60_000, lines: 3, id: `tkfill${f}-${t}` }));
}
writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));

const PW = loadPlaywright({ root: TREE });
if (!PW) {
  console.log(notRun("the reader's own submit does not move the document", "Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT)"));
  process.exit(2);
}

const port = await freePort();
const panel = await startPanel({
  dir,
  root: TREE,
  port,
  config: {
    refreshSeconds: 3600,
    worktreeSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    fetchSeconds: -1,
    discoverSeconds: 3600,
    threads: 1,
    defaultCwd: repo,
    scanRoots: [path.join(dir, "repos")],
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
    assistant: { enabled: true, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
  },
});

// ---- the reading ----------------------------------------------------------------------------------------------
// Read off the painted card. `pane` is the card's `.job-body`: a scrollport only in the assistant's Chat pane or a
// maximized card (public/board/job-line.js `isCardScrollport`), which is asked here rather than assumed.
function measure({ thread, turnId }) {
  const esc = (v) => String(v).replace(/["\\]/g, "\\$&");
  const cards = [...document.querySelectorAll(`.job[data-thread="${esc(thread)}"]`)].filter((c) => c.getBoundingClientRect().width > 80);
  const card = cards[0] || null;
  if (!card) return { missing: `no visible card for ${thread}` };
  const body = card.querySelector(":scope > .job-body");
  const inPane = Boolean(body && body.closest('[data-subpane="chat"]'));
  const onWindow = !(body && (inPane || body.closest(".job.maximized")));
  const scroller = onWindow ? document.scrollingElement || document.documentElement : body;
  const turns = [...card.querySelectorAll(":scope > .job-body > .turn")];
  const target = card.querySelector(`:scope > .job-body > .turn[data-turn="${esc(turnId)}"]`);
  const outEl = target ? target.querySelector("pre.job-out") : null;
  const lastRow = outEl ? [...outEl.querySelectorAll(".jl")].filter((r) => r.getBoundingClientRect().height > 0).pop() : null;
  const box = card.querySelector(`.reply-box[data-reply="${esc(thread)}"]`);
  const rect = (el) => (el ? el.getBoundingClientRect() : null);
  const round = (n) => Math.round(n * 100) / 100;
  const r = (x) => (x ? { top: round(x.top), bottom: round(x.bottom), left: round(x.left), right: round(x.right), height: round(x.height) } : null);
  const or = r(rect(outEl));
  const lr = r(rect(lastRow));
  const br = r(rect(box));
  const pager = card.querySelector(".pager-n")?.textContent?.trim() || null;
  return {
    thread,
    turnId,
    inPane,
    inJobs: Boolean(card.closest("#jobs")),
    scroller: onWindow ? "window" : "job-body",
    pager,
    pageIds: turns.map((t) => t.dataset.turn || null),
    folded: turns.filter((t) => t.classList.contains("folded")).length,
    openIds: turns.filter((t) => !t.classList.contains("folded")).map((t) => t.dataset.turn || null),
    pageTurns: turns.length,
    newerDisabled: card.querySelector('[data-turn-page="newer"]')?.disabled ?? null,
    olderDisabled: card.querySelector('[data-turn-page="older"]')?.disabled ?? null,
    pane: body ? { top: round(body.scrollTop), max: round(body.scrollHeight - body.clientHeight), gap: round(body.scrollHeight - body.scrollTop - body.clientHeight) } : null,
    console: outEl ? { top: round(outEl.scrollTop), max: round(outEl.scrollHeight - outEl.clientHeight), gap: round(outEl.scrollHeight - outEl.scrollTop - outEl.clientHeight), rect: or } : null,
    lastLine: lastRow ? { rect: lr, text: String(lastRow.textContent || "").slice(-48) } : null,
    box: br,
    windowY: round(window.scrollY),
    windowMax: round((document.scrollingElement || document.documentElement).scrollHeight - window.innerHeight),
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
}

// Every page-level write the press makes, with the stack that made it. `target` is what the call asked for; a
// restore asks for the offset the reader is already at, which is the one admissible page write (the card rebuild
// puts the reader back where they were).
function installMovers() {
  const rec = (what, target, el) => {
    const at = window.scrollY;
    window.__movers = window.__movers || [];
    window.__movers.push({
      what,
      target: Number.isFinite(target) ? target : null,
      at: Math.round(at),
      el: el || null,
      stack: String(new Error().stack || "").split("\n").slice(1, 7).map((s) => s.trim()).join(" <- "),
    });
  };
  if (window.__moversInstalled) {
    window.__movers = [];
    return;
  }
  window.__moversInstalled = true;
  const st = window.scrollTo.bind(window);
  window.scrollTo = (...a) => {
    const arg = a[0];
    rec("scrollTo", arg && typeof arg === "object" ? Number(arg.top) : Number(a[1]), null);
    return st(...a);
  };
  const sb = window.scrollBy.bind(window);
  window.scrollBy = (...a) => {
    const arg = a[0];
    const dy = arg && typeof arg === "object" ? Number(arg.top) : Number(a[1]);
    rec("scrollBy", window.scrollY + dy, null);
    return sb(...a);
  };
  const siv = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (...a) {
    rec("scrollIntoView", null, `${this.tagName}.${String(this.className || "").split(" ")[0]}`);
    return siv.apply(this, a);
  };
}

const linesOf = (ids) => (ids || []).join(",");
const pageOf = (pager) => {
  // "9-13 / 13" as the page draws it (its own en dash): the numbers are what is read, never the separator.
  const m = /(\d+)\D+(\d+)\s*\/\s*(\d+)/.exec(String(pager || ""));
  return m ? { start: Number(m[1]), end: Number(m[2]), total: Number(m[3]) } : null;
};

try {
  console.log(`turn input scroll gate on ${TREE}`);
  console.log(`  sandbox: ${panel.base} - ${TURNS} settled turns in ${A} and ${W} - 9 rows - no gateway`);
  mkdirSync(SHOTS, { recursive: true });
  await withBrowser(
    async ({ page, pageErrors, consoleErrors }) => {
      // The two POSTs the two boxes make. One job record each, in the shape the routes answer with; no origin, so the
      // page's own predicate sees the reader's press (public/core/turn-own-send.js).
      let seq = 0;
      const accepted = (thread) => {
        seq += 1;
        return turnJob(thread, TURNS + seq, { status: "running", lines: 4, at: Date.now(), id: `tklive${String(seq).padStart(2, "0")}` });
      };
      await page.route("**/api/assistant/say", (r) =>
        r.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ job: accepted(A), assistant: { id: "assistant-1", name: "Assistant #1", threadId: A } }) }),
      );
      await page.route("**/api/agents/reply", (r) => r.fulfill({ status: 202, contentType: "application/json", body: JSON.stringify({ job: accepted(W) }) }));
      await page.addInitScript(() => {
        try {
          localStorage.setItem("wm.assistantOpen", "true");
          localStorage.setItem("wtgui.streamWords", "0");
        } catch {
          /* a browser with storage off runs on the page's own defaults */
        }
      });
      await page.goto(panel.base, { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#agents .project-head", { timeout: 45_000 });
      await page.setViewportSize({ width: WIDTH, height: HEIGHT });
      // The unattached strip is remembered FOLDED; a reader opens it with a press on its head.
      await page.evaluate(() => {
        const head = document.querySelector('#agents > .project-head[data-toggle-fixed="agents"]');
        if (document.querySelector("#agents")?.classList.contains("fixed-collapsed") && head) head.click();
      });
      await page.waitForSelector(`.job[data-thread="${W}"] .turn-pager`, { timeout: 45_000 });
      await page.click("#btn-assistant");
      await page.waitForSelector("#assistant:not([hidden])", { timeout: 15_000 });
      await page.waitForSelector(`.as-subpane[data-subpane="chat"]:not(.hidden) .job[data-thread="${A}"] .turn-pager`, { timeout: 30_000 });
      await page.waitForTimeout(900);

      const read = async (label, thread, turnId) => {
        const m = await page.evaluate(measure, { thread, turnId });
        out.cases.push({ label, ...m });
        if (m.missing) out.notMeasured.push(`${label}: ${m.missing}`);
        return m;
      };
      const pagerTo = async (thread, offset) => {
        await page.evaluate(({ thread, offset }) => {
          if (!wtTurnFold || typeof wtTurnFold.setOffset !== "function") return;
          wtTurnFold.setOffset(state, thread, offset);
          renderConversation(thread);
        }, { thread, offset });
        await page.waitForTimeout(500);
      };
      const scrollDoc = async (top) => {
        await page.evaluate((t) => {
          (document.scrollingElement || document.documentElement).scrollTop = t;
        }, top);
        await page.waitForTimeout(250);
      };
      // Put the card's composer where the reader's hands would be: its top at ~62% of the window, fully inside.
      const placeBox = async (thread) => {
        const at = await page.evaluate(({ thread }) => {
          const box = [...document.querySelectorAll(`.job[data-thread="${thread}"] .reply-box[data-reply]`)].find((b) => b.getBoundingClientRect().width > 80);
          if (!box) return null;
          const r = box.getBoundingClientRect();
          const el = document.scrollingElement || document.documentElement;
          const want = Math.max(0, el.scrollTop + r.top - window.innerHeight * 0.62);
          el.scrollTop = want;
          return { y: Math.round(window.scrollY), box: { top: Math.round(r.top), bottom: Math.round(r.bottom) } };
        }, { thread });
        await page.waitForTimeout(300);
        return at;
      };
      // The press: a real pointer into the box, a real typed sentence, a real Enter. `installMovers` runs just
      // before the key so the ledger holds only what the press writes.
      const press = async (thread, { shift = 0 } = {}) => {
        const at = await page.evaluate(({ thread, shift }) => {
          const el = document.scrollingElement || document.documentElement;
          if (shift) el.scrollTop = Math.max(0, el.scrollTop + shift);
          const box = [...document.querySelectorAll(`.job[data-thread="${thread}"] .reply-box[data-reply]`)].find((b) => b.getBoundingClientRect().width > 80);
          if (!box) return null;
          box.focus({ preventScroll: true });
          const r = box.getBoundingClientRect();
          return { x: Math.round(r.left + 24), y: Math.round(r.top + 14), y0: Math.round(window.scrollY) };
        }, { thread, shift });
        if (!at) return null;
        await page.waitForTimeout(250);
        await page.mouse.click(at.x, at.y);
        await page.keyboard.type("what moves when I press enter here");
        await page.waitForTimeout(200);
        await page.evaluate(installMovers);
        const before = await page.evaluate(() => ({ y: Math.round(window.scrollY) }));
        await page.keyboard.press("Enter");
        return { ...at, yBefore: before.y };
      };
      const waitNewTurn = async (thread) => {
        await page
          .waitForFunction(
            ({ thread }) => {
              const card = [...document.querySelectorAll(`.job[data-thread="${CSS.escape(thread)}"]`)].find((c) => c.getBoundingClientRect().width > 80);
              return Boolean(card && [...card.querySelectorAll(".turn[data-turn]")].some((t) => /^tklive/.test(t.dataset.turn)));
            },
            { thread },
            { timeout: 20_000 },
          )
          .catch(() => {});
        await page.waitForTimeout(500);
        return newTurnId(thread);
      };
      const waitLanded = async (thread, turnId) => {
        await page
          .waitForFunction(
            ({ thread, turnId }) => {
              const card = [...document.querySelectorAll(`.job[data-thread="${CSS.escape(thread)}"]`)].find((c) => c.getBoundingClientRect().width > 80);
              return Boolean(card && card.querySelector(`:scope > .job-body > .turn[data-turn="${CSS.escape(turnId)}"]:not(.folded)`));
            },
            { thread, turnId },
            { timeout: 20_000 },
          )
          .catch(() => {});
        await page.waitForTimeout(600);
      };
      const newTurnId = (thread) =>
        page.evaluate(({ thread }) => {
          const card = [...document.querySelectorAll(`.job[data-thread="${CSS.escape(thread)}"]`)].find((c) => c.getBoundingClientRect().width > 80);
          const ids = [...(card ? card.querySelectorAll(".turn[data-turn]") : [])].map((t) => t.dataset.turn);
          return ids.find((id) => /^tklive/.test(id)) || null;
        }, { thread });
      // The answer arriving: the page's own append path, the one an SSE jobline frame calls.
      const appendAnswer = async (turnId, count = 12) => {
        await page.evaluate(({ turnId, count }) => {
          for (let n = 0; n < count; n += 1) {
            appendJobLine({ id: turnId, line: { kind: "out", text: `answer line ${n + 1} of the turn the reader just sent, long enough to be a console row`, lid: 5000 + n, at: Date.now() + n } });
          }
        }, { turnId, count });
        await page.waitForTimeout(600);
      };
      const movers = () => page.evaluate(() => window.__movers || []);
      const admissible = (log, y) => log.filter((m) => m.target === null || Math.abs(m.target - y) > 1);

      // ---- A. the assistant's own box, the surface the reader reported ---------------------------------------
      await pagerTo(A, 2); // two pages back from the newest: the landing has somewhere to go
      const asstPaged = await read("A-paged-back", A, `${A}`);
      note(`A paged back: pager ${asstPaged.pager} - page [${linesOf(asstPaged.pageIds)}] - pane ${asstPaged.scroller}`);
      check(asstPaged.inPane === true, "the assistant's card is drawn in the Chat pane, whose body is its scrollport", `inPane ${asstPaged.inPane}`);
      check(asstPaged.pager && pageOf(asstPaged.pager)?.end !== pageOf(asstPaged.pager)?.total, "the card starts away from its newest page", JSON.stringify(asstPaged.pager));
      // The reader was reading older turns in the pane: its body is scrolled up, not at its foot.
      await page.evaluate(() => {
        const body = document.querySelector('.as-subpane[data-subpane="chat"]:not(.hidden) .job-body');
        if (body) body.scrollTop = 0;
      });
      await scrollDoc(240);
      const asstPressed = await press(A);
      if (!asstPressed) {
        check(false, "A: the assistant's turn input box was found and pressed", "no visible .reply-box for the assistant");
      } else {
        const asstTurn = (await waitNewTurn(A)) || `${A}-missing`;
        await waitLanded(A, asstTurn);
        const m = await read("A-after-submit", A, asstTurn);
        const log = await movers();
        const bad = admissible(log, asstPressed.yBefore);
        note(`A press: window ${asstPressed.yBefore} -> ${m.windowY} (max ${m.windowMax}) - pager ${m.pager} - page [${linesOf(m.pageIds)}] - open ${linesOf(m.openIds)} - pane ${JSON.stringify(m.pane)} - console ${JSON.stringify(m.console && { gap: m.console.gap, max: m.console.max })}`);
        note(`A last line ${JSON.stringify(m.lastLine?.rect)} - box ${JSON.stringify(m.box)} - viewport ${m.viewport.height}`);
        note(`A page writes: ${JSON.stringify(log.map((x) => ({ what: x.what, target: x.target, at: x.at, by: x.stack.split(" <- ")[1] || "" })))}`);
        check(m.windowY === asstPressed.yBefore, "A: the document did not move on the assistant's submit", `${asstPressed.yBefore} -> ${m.windowY}`);
        check(bad.length === 0, "A: no page-level write asked for any offset but the reader's", JSON.stringify(bad.slice(0, 2)));
        check(pageOf(m.pager)?.end === pageOf(m.pager)?.total && m.newerDisabled === true, "A: the card is on its last page", JSON.stringify(m.pager));
        check(pageOf(m.pager)?.start === TURNS + 1 - PER_PAGE + 1, "A: the last page holds the newest five turns", JSON.stringify(m.pager));
        check(m.folded === m.pageTurns - 1, "A: every other turn on the page is collapsed", `${m.folded} folded of ${m.pageTurns}`);
        check(m.openIds.length === 1 && m.openIds[0] === asstTurn, "A: the only open turn is the one the reader sent", linesOf(m.openIds));
        check(m.pane && m.pane.gap <= PAGE_TOL, "A: the Chat pane's body is on its foot", JSON.stringify(m.pane));
        check(m.console && m.console.gap <= PAGE_TOL, "A: the newest console is on its own bottom", JSON.stringify(m.console && { gap: m.console.gap, max: m.console.max }));
        check(
          Boolean(m.lastLine && m.box && m.lastLine.rect.bottom <= m.box.top + 2 && m.lastLine.rect.bottom >= m.viewport.height * 0.5),
          "A: the last output line sits above the turn input box, in the lower half of the window",
          `line ${m.lastLine?.rect.bottom} vs box ${m.box?.top} of ${m.viewport.height}`,
        );
        check(
          Boolean(m.console?.rect && m.console.rect.top >= 0 && m.console.rect.bottom <= m.viewport.height + 1),
          "A: the console it landed on is fully inside the window",
          JSON.stringify(m.console?.rect),
        );
        await page.screenshot({ path: path.join(SHOTS, "A-assistant-submit.png") });

        // The answer arrives: the console keeps its bottom and the document still does not move.
        await page.evaluate(() => {
          window.__movers = [];
        });
        await appendAnswer(asstTurn, 12);
        const m2 = await read("A-while-answering", A, asstTurn);
        const log2 = await movers();
        const bad2 = admissible(log2, asstPressed.yBefore);
        note(`A answer: window ${m2.windowY} - pane ${JSON.stringify(m2.pane)} - console ${JSON.stringify(m2.console && { gap: m2.console.gap, max: m2.console.max })} - writes ${log2.length}`);
        check(m2.windowY === asstPressed.yBefore, "A: the document still did not move while the answer arrived", `${asstPressed.yBefore} -> ${m2.windowY}`);
        check(bad2.length === 0, "A: and no page-level write ran while the answer arrived", JSON.stringify(bad2.slice(0, 2)));
        check(m2.pane && m2.pane.gap <= PAGE_TOL, "A: the pane is still on its foot", JSON.stringify(m2.pane));
        // In the Chat pane the console is drawn at its content height (`max-height: none`), so the box that grows is
        // the pane's body - it is the scroller the reader's eyes are on, and it is the one that must hold the tail.
        check(Boolean(m2.pane && m2.pane.max > 40 && m2.pane.gap <= PAGE_TOL), "A: the pane followed the answer's tail as it grew", JSON.stringify(m2.pane));
        check(Boolean(m2.console && m2.console.max <= 1), "A: the console inside the pane is drawn whole, as the sheet says", JSON.stringify(m2.console && { max: m2.console.max }));
      }

      // ---- B. a worker's own box: last page, one open turn, console on its bottom ---------------------------
      await pagerTo(W, 2);
      const workerPaged = await read("B-paged-back", W, `${W}`);
      note(`B paged back: pager ${workerPaged.pager} - page [${linesOf(workerPaged.pageIds)}] - scroller ${workerPaged.scroller}`);
      check(workerPaged.scroller === "window" && workerPaged.inJobs, "the worker's card is a board card, so its group of five lives on the page", `${workerPaged.scroller} inJobs ${workerPaged.inJobs}`);
      await placeBox(W);
      const workerBefore = await read("B-before", W, `${W}`);
      const workerPressed = await press(W);
      if (!workerPressed) {
        check(false, "B: the worker's turn input box was found and pressed", "no visible .reply-box for the worker");
      } else {
        const workerTurn = (await waitNewTurn(W)) || `${W}-missing`;
        await waitLanded(W, workerTurn);
        const m = await read("B-after-submit", W, workerTurn);
        const log = await movers();
        const bad = admissible(log, workerPressed.yBefore);
        note(`B press: window ${workerPressed.yBefore} -> ${m.windowY} (max ${m.windowMax}) - pager ${m.pager} - open ${linesOf(m.openIds)} - console ${JSON.stringify(m.console && { gap: m.console.gap, max: m.console.max })}`);
        note(`B page writes: ${JSON.stringify(log.map((x) => ({ what: x.what, target: x.target, at: x.at, by: x.stack.split(" <- ")[1] || "" })))}`);
        check(m.windowY === workerPressed.yBefore, "B: the document did not move on the worker's submit", `${workerPressed.yBefore} -> ${m.windowY}`);
        check(bad.length === 0, "B: no page-level write asked for any offset but the reader's", JSON.stringify(bad.slice(0, 2)));
        check(pageOf(m.pager)?.end === pageOf(m.pager)?.total && m.newerDisabled === true, "B: the card went to its last page", JSON.stringify(m.pager));
        check(m.folded === m.pageTurns - 1, "B: every other turn is collapsed", `${m.folded} folded of ${m.pageTurns}`);
        check(m.openIds.length === 1 && m.openIds[0] === workerTurn, "B: the only open turn is the one the reader sent", linesOf(m.openIds));
        check(m.console && m.console.gap <= PAGE_TOL, "B: the newest console is on its own bottom", JSON.stringify(m.console && { gap: m.console.gap, max: m.console.max }));
        await page.screenshot({ path: path.join(SHOTS, "B-worker-submit.png") });

        await page.evaluate(() => {
          window.__movers = [];
        });
        await appendAnswer(workerTurn, 12);
        const m2 = await read("B-while-answering", W, workerTurn);
        const log2 = await movers();
        const bad2 = admissible(log2, workerPressed.yBefore);
        note(`B answer: window ${m2.windowY} - console ${JSON.stringify(m2.console && { gap: m2.console.gap, max: m2.console.max })} - last ${JSON.stringify(m2.lastLine?.rect)} - writes ${log2.length}`);
        check(m2.windowY === workerPressed.yBefore, "B: the document still did not move while the answer arrived", `${workerPressed.yBefore} -> ${m2.windowY}`);
        check(bad2.length === 0, "B: and no page-level write ran while the answer arrived", JSON.stringify(bad2.slice(0, 2)));
        check(Boolean(m2.console && m2.console.max > 40 && m2.console.gap <= PAGE_TOL), "B: the console followed its own tail as the answer grew", JSON.stringify(m2.console && { gap: m2.console.gap, max: m2.console.max }));
        const lr = m2.lastLine?.rect;
        check(Boolean(lr && m2.console?.rect && lr.bottom <= m2.console.rect.bottom + 1 && lr.bottom > m2.console.rect.top), "B: the newest line is inside the console's own visible box", JSON.stringify({ line: lr, console: m2.console?.rect }));
      }

      // ---- C. the reader's wheel inside the newest console ends its tail -------------------------------------
      // The console's own pin is the one that has to stand down now, because the page pin no longer runs on a
      // submit. A real wheel up over the console's text, then another chunk arrives: the console must keep the
      // reader's place, and the document must not move either.
      const wheelTurn = (await newTurnId(W)) || `${W}-missing`;
      const consoleAt = await page.evaluate(({ thread, turnId }) => {
        const card = [...document.querySelectorAll(`.job[data-thread="${CSS.escape(thread)}"]`)].find((c) => c.getBoundingClientRect().width > 80);
        const out = card?.querySelector(`pre.job-out[data-out="${CSS.escape(turnId)}"]`);
        if (!out) return null;
        const r = out.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + Math.min(24, r.height / 2)), max: Math.round(out.scrollHeight - out.clientHeight), top: Math.round(out.scrollTop) };
      }, { thread: W, turnId: wheelTurn });
      if (consoleAt && consoleAt.max > 40) {
        await page.mouse.move(consoleAt.x, consoleAt.y);
        await page.mouse.wheel(0, -140);
        await page.waitForTimeout(400);
        const wheeled = await read("C-wheeled", W, wheelTurn);
        await appendAnswer(wheelTurn, 4);
        const still = await read("C-after-chunk", W, wheelTurn);
        note(`C wheel over console ${consoleAt.top}/${consoleAt.max}: console ${wheeled.console?.top} (gap ${wheeled.console?.gap}) -> after a chunk ${still.console?.top} (gap ${still.console?.gap}) - window ${wheeled.windowY} -> ${still.windowY}`);
        check((wheeled.console?.gap ?? 0) > 20, "C: the wheel took the console off its foot", `gap ${wheeled.console?.gap}`);
        check(Math.abs((still.console?.top ?? -1) - (wheeled.console?.top ?? -2)) <= 1, "C: a reader who scrolled inside the console is not chased by the next line", `${wheeled.console?.top} -> ${still.console?.top}`);
        check(still.windowY === wheeled.windowY, "C: and the document is still where the reader left it", `${wheeled.windowY} -> ${still.windowY}`);
      } else {
        out.notMeasured.push(`C: the newest console had no slack to wheel in (max ${consoleAt?.max ?? "no console"})`);
      }

      out.errors = (pageErrors || []).slice(0, 3);
      check(out.errors.length === 0, "no page error along the way", out.errors[0] || "clean");
      check(consoleErrors.filter((e) => !/favicon/i.test(e)).length === 0, "no console error", consoleErrors.filter((e) => !/favicon/i.test(e))[0] || "clean");
    },
    { viewport: { width: WIDTH, height: HEIGHT } },
  );
} catch (err) {
  out.errors.push(String((err && err.stack) || err));
  console.log(`FAIL  the run threw: ${String((err && err.message) || err)}`);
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
console.log(`\n${checks - failures}/${checks} checks held`);
console.log(failures ? `RESULT: ${failures}/${checks} FAILED` : `RESULT: ALL PASS (${checks} checks)`);
process.exit(failures ? 1 : 0);
