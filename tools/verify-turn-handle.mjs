// The reply handle: a chip on every console turn, a scoped handle written into that turn's input at the caret, and a
// read that answers the turn it names.
// HARNESS: LIVE GATE - it tracks main, and `npm run verify:turn-handle` is how the repo runs it by name.
//
//   node tools/verify-turn-handle.mjs                        # this checkout
//   node tools/verify-turn-handle.mjs --root <export dir>     # serve a `git archive` of another build
//   node tools/verify-turn-handle.mjs --shots <dir>           # where the screenshots go (default: a temp dir)
//
// WHAT IS DRIVEN (nothing synthetic reaches the page): a throwaway panel of its own (tools/panel-testkit.mjs - spare
// port, own PANEL_CONFIG / HERMES_HOME / jobs.json, API_SERVER_KEY empty), a dead apiServer and the board assistant OFF,
// so no gateway is called at all; a job store seeded with FIVE turns of ONE thread - a small settled turn, a turn whose
// lines are half run protocol, a 300-line turn, a running turn, and a turn that has said nothing - and the rail opened
// the way the panel remembers it (`wm.assistantOpen`), which paints that thread's card into `#assistant` through
// `conversationHtml`, the same renderer the board uses. Every press is a real Playwright click on a drawn control.
//
// WHAT IT ASSERTS, in the row's own order:
//   (1) THE CHIP DRAWS ON EVERY CONSOLE TURN: one `[data-reply-turn]` inside each turn's own `.turn-head`, the return
//       arrow the Clarify history uses, tooltip exactly "Reply to this turn", no text beside the glyph, small (measured),
//       the head's LAST child, and none at all on a turn with no console line to pin;
//   (2) NO LAYOUT SHIFT: the head's height and every item before the chip keep their exact pixels when the chip is taken
//       out of the DOM, and the chip's own box is smaller than the line it sits on;
//   (3) THE PRESS INSERTS AT THE CARET: a draft with the caret in its middle gets `@turn <jobId>:<lid> - "<first>" ...
//       "<last>"` exactly there, focus and caret stay in the box, and the turn does not fold (the head's own click is
//       the fold, and the chip must not reach it);
//   (4) THE STUB IS THE TURN'S REAL FIRST AND LAST LINE, clipped - proved on the 300-line turn, whose true first line is
//       NOT in the page at all (the board sends a turn's newest 40 lines, server.js BOARD_JOB_LINES), so a stub scraped
//       from the DOM would fail;
//   (5) THE ROUTE ANSWERS A KNOWN HANDLE with its lines, and `?before=N&after=N` with the window around the pinned lid;
//   (6) A BARE LID IS A 404 THAT NAMES THE EXPECTED FORM, an unknown lid and an unknown turn are 404s that name what they
//       looked for, and none of them is an empty success;
//   (7) A BIG TURN TRUNCATES: `truncated`, the range actually returned and what was left out, on the row's own caps;
//   (8) BYTE-IDENTICAL: every line the route returns that the console also draws is the SAME string the console carries
//       in its row's own text (`data-ltext`), character for character.
//
// THE FAILING-FIRST PROOF is the `--root` flag on the rule the other gates use - the same harness against the base's own
// server.js, lib/ and public/:
//   mkdir -p "$SCRATCH/main" && git archive origin/main | tar -x -C "$SCRATCH/main"
//   git -C "$SCRATCH/main" init -q -b main && git -C "$SCRATCH/main" add -A && git -C "$SCRATCH/main" commit -qm export
//   node tools/verify-turn-handle.mjs --root "$SCRATCH/main"
// The base draws no chip and serves no /api/turn, so (1), (3) and (5) fail there and this checkout passes.
//
// Exit codes: 0 held; 1 a check failed; 2 the run did not measure what it claims (no Playwright, no rail, no card).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-turn-handle-shots")));
const THREAD = "panel-assistant";
const CARD = `#assistant .job[data-thread="${THREAD}"]`;
const BOX = `${CARD} .reply-box[data-reply="${THREAD}"]`;
const JOB_SMALL = "aa110001";
const JOB_PROTOCOL = "aa110002";
const JOB_BIG = "aa110003";
const JOB_RUNNING = "aa110004";
const JOB_EMPTY = "aa110005";
// Clause (2) rides on a draft with a space either side of the caret, so the handle's own padding rule is visible.
const DRAFT = "look at this please";
const DRAFT_CARET = "look at this".length;
// The line texts the small turn carries, and the strings the handle must quote for it.
const SMALL_FIRST = "Opening the row and reading the console it points at";
const SMALL_LAST = "Closing the row: the chip is drawn and the handle resolves";

let checks = 0;
let failures = 0;
const out = { tree: TREE, steps: [], notMeasured: [], errors: [] };
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` - ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);
const show = (v) => JSON.stringify(v);

// ---- the fixture: five turns of one thread --------------------------------------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-turn-handle-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const now = Date.now();
// The tree the fixture's card is filed under: derived from the checkout being served, never a path from the machine
// this harness was written on (tools/absolute-paths.mjs refuses one, and a fixture label is not worth an exception).
const seedPath = path.join(TREE, ".worktrees", "turn-handle-fixture-0001").replace(/\\/g, "/");
const base = { thread: THREAD, cwd: seedPath, ownerPath: seedPath, worktreePath: seedPath, worktree: "turn-handle-fixture-0001" };
const line = (lid, kind, text, at) => ({ lid, kind, text, at });
const jobs = [];

// (turn 1) a small settled turn: five DRAWN lines, no protocol, so every one of them is a row in the console and the
// byte-identical check has all of them to compare.
jobs.push({
  ...base,
  id: JOB_SMALL,
  turn: 1,
  prompt: "fixture turn 1: the small turn",
  status: "done",
  exitCode: 0,
  startedAt: new Date(now - 6 * 600_000).toISOString(),
  endedAt: new Date(now - 5 * 600_000).toISOString(),
  durationMs: 60_000,
  finalMessage: SMALL_LAST,
  tokens: { total: 120_000 },
  lines: [
    line(11, "text", SMALL_FIRST, now - 6 * 600_000 + 1000),
    line(12, "text", "The console shows the tool burst and the answer it ended on - 0 exit, 12.4s", now - 6 * 600_000 + 2000),
    line(13, "dim", "wait: the gateway is quiet", now - 6 * 600_000 + 3000),
    line(14, "text", 'he said "go" and the row moved', now - 6 * 600_000 + 4000),
    line(15, "text", SMALL_LAST, now - 6 * 600_000 + 5000),
  ],
});

// (turn 2) a turn whose stored lines are half run protocol: the projection must drop cmd/init/result/think, keep the
// tool call and its output, and say so.
jobs.push({
  ...base,
  id: JOB_PROTOCOL,
  turn: 2,
  prompt: "fixture turn 2: the protocol turn",
  status: "done",
  exitCode: 0,
  startedAt: new Date(now - 4 * 600_000).toISOString(),
  endedAt: new Date(now - 3 * 600_000).toISOString(),
  durationMs: 60_000,
  finalMessage: "The protocol lines were dropped and the tool lines kept.",
  tokens: { total: 140_000 },
  lines: [
    line(21, "cmd", 'POST /v1/runs {"cwd":"fixture"}', now - 4 * 600_000 + 1000),
    line(22, "init", "run_0000000000000000000000000000", now - 4 * 600_000 + 2000),
    line(23, "tool", "\u{1F4BB} terminal \u00b7 npm run test:changed", now - 4 * 600_000 + 3000),
    line(24, "tool-out", "\u21b3 terminal \u00b7 0 exit \u00b7 12.4s", now - 4 * 600_000 + 4000),
    line(25, "think", "the gate is green, so the landing can start", now - 4 * 600_000 + 5000),
    line(26, "text", "The protocol lines were dropped and the tool lines kept.", now - 4 * 600_000 + 6000),
    line(27, "result", "done \u00b7 12s \u00b7 186725 tok", now - 4 * 600_000 + 7000),
  ],
});

// (turn 3) the turn the caps exist for: 300 drawn lines, lids 1000..1299. Its FIRST line is outside what the board
// sends a page (server.js `boardJob` slices the newest `BOARD_JOB_LINES` = 40), which is what makes the stub's
// provenance provable.
const bigLines = Array.from({ length: 300 }, (_, i) =>
  line(1000 + i, "text", `line ${i} of the long turn: ${i === 0 ? "the row opens here" : i === 299 ? "and it ends here" : "work in progress"}`, now - 2 * 600_000 + i * 1000),
);
jobs.push({
  ...base,
  id: JOB_BIG,
  turn: 3,
  prompt: "fixture turn 3: the 300-line turn",
  status: "done",
  exitCode: 0,
  startedAt: new Date(now - 2 * 600_000).toISOString(),
  endedAt: new Date(now - 600_000).toISOString(),
  durationMs: 600_000,
  finalMessage: "and it ends here",
  tokens: { total: 900_000 },
  lines: bigLines,
});

// (turn 4) a running turn: `queued` is how this build holds a live run (a `running` record with no run id is written off
// as interrupted at boot), and the chip must draw on it too - its console has lines.
jobs.push({
  ...base,
  id: JOB_RUNNING,
  turn: 4,
  prompt: "fixture turn 4: the live turn",
  status: "queued",
  startedAt: new Date(now - 60_000).toISOString(),
  tokens: { total: 9_000 },
  lines: [line(41, "tool", "\u{1F4BB} terminal \u00b7 npm run verify:turn-handle", now - 59_000), line(42, "text", "The gate is running.", now - 58_000)],
});

// (turn 5) a turn that has said nothing yet: no console line to pin, so no chip, and the card is drawn without one.
jobs.push({
  ...base,
  id: JOB_EMPTY,
  turn: 5,
  prompt: "fixture turn 5: nothing said yet",
  status: "queued",
  startedAt: new Date(now - 30_000).toISOString(),
  tokens: { total: 0 },
  lines: [],
});
writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));

// The kit beside the checkout being SERVED, not beside this file: `--root` has to boot the base's own server.js, lib/
// and public/ or the comparison would prove nothing.
const { freePort, startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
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

// One turn, as the page drew it: its head, the chip inside it, the geometry, and the lines the console actually shows.
// Self-contained, because `page.evaluate` serializes this function alone.
const readTurns = () => {
  const card = document.querySelector('#assistant .job[data-thread="panel-assistant"]');
  if (!card) return null;
  return [...card.querySelectorAll(".job-body > .turn")].map((el) => {
    const head = el.querySelector(":scope > .turn-head");
    const chip = head ? head.querySelector("[data-reply-turn]") : null;
    const rect = (node) => {
      if (!node) return null;
      const r = node.getBoundingClientRect();
      return { x: Math.round(r.x * 100) / 100, y: Math.round(r.y * 100) / 100, w: Math.round(r.width * 100) / 100, h: Math.round(r.height * 100) / 100 };
    };
    const drawn = [...el.querySelectorAll(".job-out [data-lid]")].map((row) => ({ lid: row.dataset.lid, text: row.dataset.ltext }));
    return {
      id: el.dataset.turn,
      folded: el.classList.contains("folded"),
      head: rect(head),
      headText: rect(head ? head.querySelector(".turn-text") : null),
      chip: chip ? { handle: chip.dataset.replyTurn, title: chip.title, rect: rect(chip), glyph: chip.textContent, last: head.lastElementChild === chip, inHead: Boolean(chip.closest(".turn-head")) } : null,
      chips: head ? head.querySelectorAll("[data-reply-turn]").length : 0,
      drawn,
    };
  });
};

const playwright = loadPlaywright({ root: TREE });
if (!playwright) {
  console.log(notRun("the reply handle's chip and read", "Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)"));
  process.exit(2);
}

const api = (p, init) => fetch(`${panel.base}${p}`, init);

try {
  console.log(`turn handle gate on ${TREE}`);
  console.log(`  sandbox: ${panel.base} \u00b7 5 turns in ${THREAD} \u00b7 no gateway \u00b7 shots ${SHOTS}`);
  mkdirSync(SHOTS, { recursive: true });
  await withBrowser(async ({ page, pageErrors }) => {
    const stateOf = async (label) => {
      const turns = await page.evaluate(readTurns);
      if (!turns) out.notMeasured.push(`${label}: the rail's card was not on the page`);
      return turns || [];
    };
    const byId = (turns, id) => turns.find((t) => t.id === id) || null;
    const shot = async (name) => {
      const file = path.join(SHOTS, `${name}.png`);
      await page.screenshot({ path: file });
      note(`screenshot ${file}`);
    };

    // The rail is the panel's remembered state, not a press: after a reload it is already open.
    await page.addInitScript(() => {
      try {
        localStorage.setItem("wm.assistantOpen", "1");
      } catch {
        /* a browser with storage off still draws the rail on its own default */
      }
    });
    await page.goto(panel.base, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(`${CARD} .job-body > .turn`, { timeout: 45_000 });
    await page.waitForTimeout(900);

    // ---- (1) the chip draws on every console turn ---------------------------------------------------------------
    let turns = await stateOf("initial");
    if (!turns.length) return;
    out.steps.push({ step: "initial", turns: turns.map((t) => ({ id: t.id, chips: t.chips, chip: t.chip && t.chip.handle, folded: t.folded, drawn: t.drawn.length })) });
    check(turns.length === 5, "the card draws all five turns", turns.map((t) => t.id).join(","));
    for (const id of [JOB_SMALL, JOB_PROTOCOL, JOB_BIG, JOB_RUNNING]) {
      const t = byId(turns, id);
      check(t.chips === 1, `${id} draws exactly one chip in its head`, `chips: ${t.chips}`);
      check(t.chip && t.chip.inHead, `${id}: the chip sits in the turn's own head`, show(t.chip && t.chip.inHead));
      check(t.chip && t.chip.title === "Reply to this turn", `${id}: its tooltip is "Reply to this turn"`, show(t.chip && t.chip.title));
      check(t.chip && t.chip.glyph === "\u21a9\ufe0e", `${id}: it is the return arrow the Clarify history uses, TEXT presentation, and nothing else`, show(t.chip && t.chip.glyph));
      check(t.chip && t.chip.last, `${id}: it is the head's last item, so nothing on the line moves for it`, show(t.chip && t.chip.last));
      check(Boolean(t.chip && /^[a-z0-9]+:\d+$/.test(t.chip.handle || "")), `${id}: its handle is scoped <jobId>:<lid>`, show(t.chip && t.chip.handle));
      check(t.chip && t.chip.handle.startsWith(`${id}:`), `${id}: the job id in the handle is the turn's own`, show(t.chip && t.chip.handle));
    }
    const empty = byId(turns, JOB_EMPTY);
    check(empty.chips === 0, "a turn that has said nothing draws no chip (there is no line to pin)", `chips: ${empty.chips}`);

    // ---- (2) no layout shift -----------------------------------------------------------------------------------
    // Measured on the big turn, whose head carries a long request: take the chip out of the DOM and compare the head's
    // own box and every item before it. Nothing may move and the head may not change height.
    const headSel = `${CARD} .turn[data-turn="${JOB_BIG}"] > .turn-head`;
    const geometry = await page.evaluate((sel) => {
      const head = document.querySelector(sel);
      const chip = head && head.querySelector("[data-reply-turn]");
      if (!head || !chip) return null;
      const rect = (node) => {
        if (!node) return null;
        const r = node.getBoundingClientRect();
        return { h: Math.round(r.height * 100) / 100, w: Math.round(r.width * 100) / 100 };
      };
      const textAt = head.querySelector(".turn-text");
      const promptAt = head.querySelector(".turn-prompt-inline");
      const star = head.querySelector(".btn-star");
      const x = (node) => (node ? Math.round(node.getBoundingClientRect().x * 100) / 100 : null);
      const withChip = { head: rect(head), textX: x(textAt), promptX: x(promptAt), chip: rect(chip), star: rect(star), chipFont: getComputedStyle(chip).fontSize };
      chip.remove();
      const without = { head: rect(head), textX: x(textAt), promptX: x(promptAt) };
      return { withChip, without };
    }, headSel);
    if (!geometry) out.notMeasured.push("layout: the big turn's head or chip was not on the page");
    else {
      out.steps.push({ step: "layout", ...geometry });
      check(geometry.withChip.head.h === geometry.without.head.h, "the head is the same height with the chip and without it", `${geometry.withChip.head.h}px vs ${geometry.without.head.h}px`);
      check(geometry.withChip.textX === geometry.without.textX, "the turn's label does not move", `${geometry.withChip.textX} vs ${geometry.without.textX}`);
      check(geometry.withChip.promptX === geometry.without.promptX, "the request on the head does not move", `${geometry.withChip.promptX} vs ${geometry.without.promptX}`);
      check(
        geometry.withChip.chip.w <= 24 && geometry.withChip.chip.h <= 18,
        "the chip is a glyph-sized control, one line tall",
        `${geometry.withChip.chip.w}x${geometry.withChip.chip.h}px at ${geometry.withChip.chipFont} (the pin beside it is ${geometry.withChip.star.w}x${geometry.withChip.star.h}px)`,
      );
      note("the chip was removed for this measurement and the card is reloaded below");
    }
    // The measurement took the chip out of the DOM; a reload puts the card back exactly as the page draws it.
    await page.goto(panel.base, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(`${CARD} .job-body > .turn`, { timeout: 45_000 });
    await page.waitForTimeout(600);
    turns = await stateOf("after layout");

    // ---- (3) the press writes the handle at the caret ----------------------------------------------------------
    const seeded = await page.evaluate(
      ([boxSel, draft, caret]) => {
        const box = document.querySelector(boxSel);
        if (!box) return null;
        box.focus();
        box.textContent = draft;
        const node = box.firstChild;
        const range = document.createRange();
        range.setStart(node, caret);
        range.collapse(true);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        box.dispatchEvent(new Event("input", { bubbles: true }));
        return { text: box.textContent, caret: sel.anchorOffset, focused: document.activeElement === box };
      },
      [BOX, DRAFT, DRAFT_CARET],
    );
    if (!seeded) out.notMeasured.push("press: the reply box was not on the page");
    else {
      const beforeFold = byId(turns, JOB_SMALL).folded;
      await page.locator(`${CARD} .turn[data-turn="${JOB_SMALL}"] .turn-head [data-reply-turn]`).click();
      await page.waitForFunction(
        ([sel]) => {
          const box = document.querySelector(sel);
          return Boolean(box && /@turn /.test(box.textContent || ""));
        },
        [BOX],
        { timeout: 10_000 },
      ).catch(() => {});
      const pressed = await page.evaluate(
        ([boxSel]) => {
          const box = document.querySelector(boxSel);
          const sel = getSelection();
          const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
          const turn = document.querySelector('#assistant .job[data-thread="panel-assistant"] .turn[data-turn="aa110001"]');
          return {
            text: box ? box.textContent : null,
            focused: document.activeElement === box,
            caretInside: Boolean(range && box && box.contains(range.startContainer)),
            folded: turn ? turn.classList.contains("folded") : null,
            chip: document.querySelector('#assistant .job[data-thread="panel-assistant"] .turn[data-turn="aa110001"] [data-reply-turn]')?.dataset.replyTurn || null,
          };
        },
        [BOX],
      );
      out.steps.push({ step: "press", seeded, pressed });
      const handle = pressed.chip;
      const wanted = `${DRAFT.slice(0, DRAFT_CARET)} @turn ${handle} - "${SMALL_FIRST}" ... "${SMALL_LAST}"${DRAFT.slice(DRAFT_CARET)}`;
      check(pressed.text === wanted, "the handle and its stub land AT THE CARET, in the draft's own words", `${show(pressed.text)} vs ${show(wanted)}`);
      check(/@turn [a-z0-9]+:\d+ - "[^"]*" \.\.\. "[^"]*"/.test(pressed.text || ""), "the handle is scoped and carries both stub lines", show(pressed.text));
      check(pressed.focused, "focus stays in the reply box the wing writes to", show(pressed.focused));
      check(pressed.caretInside, "the caret is still inside the box", show(pressed.caretInside));
      check(pressed.folded === beforeFold, "the press does not fold the turn (the head's own click is the fold)", `before ${beforeFold} / after ${pressed.folded}`);
      await shot("01-handle-inserted");
    }

    // ---- (4) the stub is the turn's REAL first and last line ---------------------------------------------------
    // The page holds only a turn's newest 40 lines, so the big turn's true first line is not in the browser at all:
    // a stub scraped from the DOM would quote line 240. Set the draft to nothing, press, and read the handle.
    const pageTail = await page.evaluate(() => {
      const job = state.jobs.get("aa110003");
      return job ? { held: job.lines.length, first: job.lines[0].text, last: job.lines[job.lines.length - 1].text } : null;
    });
    await page.evaluate(
      ([boxSel]) => {
        const box = document.querySelector(boxSel);
        if (!box) return;
        box.focus();
        box.textContent = "";
        const range = document.createRange();
        range.selectNodeContents(box);
        range.collapse(false);
        const sel = getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        box.dispatchEvent(new Event("input", { bubbles: true }));
      },
      [BOX],
    );
    await page.locator(`${CARD} .turn[data-turn="${JOB_BIG}"] .turn-head [data-reply-turn]`).click();
    await page.waitForFunction(([sel]) => Boolean(document.querySelector(sel) && /@turn /.test(document.querySelector(sel).textContent || "")), [BOX], { timeout: 10_000 }).catch(() => {});
    const bigPress = await page.evaluate(([boxSel]) => document.querySelector(boxSel)?.textContent || null, [BOX]);
    out.steps.push({ step: "big-press", pageTail, bigPress });
    const bigFirst = `line 0 of the long turn: the row opens here`;
    const bigLast = `line 299 of the long turn: and it ends here`;
    check(Boolean(pageTail) && pageTail.held >= 1 && pageTail.held < 300, "the page holds only a tail of the big turn (the board's own 40-line slice)", pageTail ? `held ${pageTail.held}, first ${show(pageTail.first)}` : "no job on the page");
    check(Boolean(pageTail) && pageTail.first !== bigFirst, "the big turn's true first line is NOT in the page", pageTail ? show(pageTail.first) : "no job");
    check(bigPress === `@turn ${JOB_BIG}:1299 - "${bigFirst}" ... "${bigLast}"`, "the stub quotes the turn's REAL first and last line, from the route", show(bigPress));

    // ---- (5) the route answers a known handle ------------------------------------------------------------------
    const smallHandle = `${JOB_SMALL}:15`;
    let res = await api(`/api/turn/${smallHandle}`);
    let body = await res.json().catch(() => null);
    out.steps.push({ step: "read", status: res.status, range: body && body.range, caps: body && body.caps });
    check(res.status === 200 && body && body.ok === true, "a known handle answers 200", `status ${res.status}`);
    check(body && body.jobId === JOB_SMALL && body.lid === 15, "the answer names the job and the lid it read", body ? `${body.jobId}:${body.lid}` : "no body");
    check(body && body.lines.length === 5 && body.lines[0].lid === 11 && body.lines[4].lid === 15, "it answers the turn's drawn lines with their lids", body ? body.lines.map((l) => l.lid).join(",") : "no body");
    check(body && body.truncated === false, "and it says it is not truncated", show(body && body.truncated));

    res = await api(`/api/turn/${smallHandle}?before=1&after=1`);
    body = await res.json().catch(() => null);
    out.steps.push({ step: "window", status: res.status, window: body && body.window, range: body && body.range });
    check(res.status === 200 && body && body.window.anchorLid === 15, "?before=1&after=1 anchors on the pinned lid", body ? show(body.window) : "no body");
    check(body && body.lines.map((l) => l.lid).join(",") === "14,15", "and answers the pinned lid with one line above it", body ? body.lines.map((l) => l.lid).join(",") : "no body");

    // The projection: the protocol turn keeps its tool lines and drops the protocol, and says how many.
    res = await api(`/api/turn/${JOB_PROTOCOL}:26`);
    body = await res.json().catch(() => null);
    out.steps.push({ step: "projection", status: res.status, lines: body && body.lines.map((l) => `${l.lid}:${l.kind}`), dropped: body && body.dropped });
    check(res.status === 200 && body && body.lines.map((l) => l.kind).join(",") === "tool,tool-out,text", "the projection keeps the text and tool lines and drops the run protocol", body ? body.lines.map((l) => `${l.lid}:${l.kind}`).join(",") : "no body");
    check(body && body.dropped.lines === 4 && body.dropped.kinds.cmd === 1 && body.dropped.kinds.result === 1 && body.dropped.kinds.think === 1, "and says what it left out", body ? show(body.dropped) : "no body");

    // ---- (6) the refusals name what was looked for -------------------------------------------------------------
    res = await api(`/api/turn/15`);
    body = await res.json().catch(() => null);
    out.steps.push({ step: "bare", status: res.status, body });
    check(res.status === 404, "a bare lid is a 404", `status ${res.status}`);
    check(Boolean(body && /<jobId>:<lid>/.test(body.message || "")), "and its message names the scoped form", body ? show(body.message) : "no body");

    res = await api(`/api/turn/${JOB_SMALL}:999999`);
    body = await res.json().catch(() => null);
    out.steps.push({ step: "unknown-lid", status: res.status, body });
    check(res.status === 404, "an unknown lid is a 404", `status ${res.status}`);
    check(Boolean(body && (body.message || "").includes("999999") && (body.message || "").includes(JOB_SMALL)), "and its message names the lid and the turn", body ? show(body.message) : "no body");

    res = await api(`/api/turn/deadbeef:15`);
    body = await res.json().catch(() => null);
    out.steps.push({ step: "unknown-turn", status: res.status, body });
    check(res.status === 404 && body && body.error === "unknown-turn", "an unknown turn is a 404 that says so", `status ${res.status} ${body ? body.error : ""}`);
    check(Boolean(body && (body.message || "").includes("deadbeef")), "and its message names the job it looked for", body ? show(body.message) : "no body");

    res = await api(`/api/turn/${JOB_EMPTY}:1`);
    body = await res.json().catch(() => null);
    out.steps.push({ step: "empty-turn", status: res.status, body });
    check(res.status === 404, "a turn with no console line is a 404, never an empty success", `status ${res.status}`);

    // ---- (7) a big turn truncates, with the range it returned and what it left out -----------------------------
    res = await api(`/api/turn/${JOB_BIG}:1299`);
    body = await res.json().catch(() => null);
    out.steps.push({ step: "big", status: res.status, range: body && body.range, omitted: body && body.omitted, caps: body && body.caps });
    check(res.status === 200 && body && body.truncated === true, "the 300-line turn comes back truncated", body ? `truncated ${body.truncated}` : "no body");
    check(body && body.lines.length === body.caps.lines, "capped at the row's line ceiling", body ? `${body.lines.length} of ${body.caps.lines}` : "no body");
    check(body && body.range.from === 1000 && body.range.to === 1000 + body.caps.lines - 1, "the range it returned is the real lids", body ? `${body.range.from}..${body.range.to}` : "no body");
    check(body && body.range.turnLines === 300 && body.omitted.lines === 300 - body.caps.lines, "and it says how many lines it left out of how many", body ? `${body.omitted.lines} of ${body.range.turnLines}` : "no body");

    // ---- (8) byte-identical to what the console shows ----------------------------------------------------------
    // Open the small turn (its console is the five lines the route answers). The head is pressed at its label so the
    // click is the fold's, never the chip's.
    await page.locator(`${CARD} .turn[data-turn="${JOB_SMALL}"] .turn-text`).click();
    await page.waitForFunction(
      ([sel]) => {
        const turn = document.querySelector(sel);
        return Boolean(turn && !turn.classList.contains("folded") && turn.querySelector(".job-out [data-lid]"));
      },
      [`${CARD} .turn[data-turn="${JOB_SMALL}"]`],
      { timeout: 10_000 },
    ).catch(() => {});
    turns = await stateOf("console open");
    const openSmall = byId(turns, JOB_SMALL);
    res = await api(`/api/turn/${smallHandle}`);
    body = await res.json().catch(() => null);
    const drawn = new Map((openSmall.drawn || []).map((row) => [String(row.lid), row.text]));
    const compared = (body ? body.lines : []).filter((l) => drawn.has(String(l.lid)));
    const mismatched = compared.filter((l) => drawn.get(String(l.lid)) !== l.text);
    out.steps.push({ step: "identity", drawn: drawn.size, compared: compared.map((l) => l.lid), mismatched: mismatched.map((l) => l.lid) });
    check(drawn.size >= 4, "the open console draws the turn's rows with their lids", `rows: ${drawn.size}`);
    check(compared.length >= 4, "every returned line whose lid the console draws was compared", `compared: ${compared.length}`);
    check(mismatched.length === 0, "the route's text is byte-identical to what the console shows, lid for lid", mismatched.length ? `mismatched: ${mismatched.map((l) => l.lid).join(",")}` : `${compared.length} lines identical`);
    await shot("02-console-open");

    // ---- nothing threw ----------------------------------------------------------------------------------------
    const real = (pageErrors || []).filter((line) => !/favicon|ResizeObserver/.test(line));
    check(real.length === 0, "no press the browser made raised a page error", real.slice(0, 3).join(" | "));
    },
    { viewport: { width: 1600, height: 1000 } },
  );
  console.log(`\n${checks - failures}/${checks} checks held${out.notMeasured.length ? ` \u00b7 not measured: ${out.notMeasured.join("; ")}` : ""}`);
  if (failures) {
    console.log(`FAILED - ${failures} check(s) did not hold`);
    process.exitCode = 1;
  }
} catch (err) {
  out.errors.push(String((err && err.stack) || err));
  console.log(`\nTHE RUN DID NOT FINISH: ${(err && err.message) || err}`);
  process.exitCode = 2;
} finally {
  await panel.stop?.();
}
if (out.notMeasured.length && !failures) process.exitCode = 2;
