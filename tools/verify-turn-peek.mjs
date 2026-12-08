// A closed turn is the peek, whichever way it was closed: head plus one clamped answer line.
// HARNESS: LIVE GATE — it tracks main, and `npm run verify:turn-peek` is how the repo runs it by name.
//
//   node tools/verify-turn-peek.mjs                        # this checkout
//   node tools/verify-turn-peek.mjs --root <export dir>     # serve a `git archive` of another build
//   node tools/verify-turn-peek.mjs --shots <dir>           # where the screenshots go (default: a temp dir)
//   node tools/verify-turn-peek.mjs --json <file>           # keep the raw ledger
//
// THE CHANGE. The board drew two shapes for one state. A turn the reader had never opened drew its head and ONE
// clamped line of the answer (`.turn-peek`); a turn the reader had opened and collapsed drew a six-line compact
// block instead (`.turn-compact`), with a folded-tool footer and a different type size. Two shapes for one state
// is what this gate kills: a closed turn is the peek, whether or not it was ever opened, and nothing behind it
// survives as a second form.
//
// WHAT IS DRIVEN (nothing synthetic reaches the page): a throwaway panel of its own (tools/panel-testkit.mjs —
// spare port, own PANEL_CONFIG / HERMES_HOME / jobs.json, API_SERVER_KEY empty), a dead apiServer and the board
// assistant OFF, so no gateway is called at all; a job store seeded with FOUR turns of ONE thread — three settled
// ones, each a tool call and the answer it ended on, and a fourth still running, so the running turn's tool peek
// is on the same card as the settled ones; the rail opened the way the panel remembers it (`wm.assistantOpen`),
// which paints that thread's card into `#assistant` through `conversationHtml` — the same renderer the board uses,
// not a lookalike. Every press is a real click on a drawn turn head.
//
// WHAT IT ASSERTS, off the painted card:
//   (1) the newest turn is open (its console is drawn) and every older one is closed;
//   (2) every closed turn holds exactly ONE `.turn-peek` and NO `.turn-compact` — the second form is gone;
//   (3) THE EQUALITY: the markup of a turn that was never opened is byte-for-byte the markup of the same turn
//       after it was opened and collapsed again — for two independent turns of the card;
//   (4) the closed line is the answer's first sentence, drawn on one line (nowrap) and clamped with an ellipsis
//       when it is wider than the card;
//   (5) a closed RUNNING turn still shows what it is doing (`.turn-peek.is-tool` with the tool line), and its
//       console comes back when it is opened again — the running peek and the open console are untouched;
//   (6) no press the browser made raised a page error.
//
// THE FAILING-FIRST PROOF is the `--root` flag, on the rule the other gates use — the same harness, the base's own
// server.js, lib/ and public/:
//   mkdir -p "$SCRATCH/main" && git archive origin/main | tar -x -C "$SCRATCH/main"
//   git -C "$SCRATCH/main" init -q -b main && git -C "$SCRATCH/main" add -A && git -C "$SCRATCH/main" commit -qm export
//   node tools/verify-turn-peek.mjs --root "$SCRATCH/main"
// main draws the compact block for an opened-and-collapsed turn, so (2) and (3) fail there and this checkout
// passes. The export needs its own one-commit repository because server.js reads `git rev-parse` at boot and dies
// on a bare export.
//
// Exit codes: 0 held; 1 a check failed; 2 the run did not measure what it claims (no Playwright, no rail, no card).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-turn-peek-shots")));
const JSON_OUT = opt("--json");
const THREAD = "panel-assistant";
const SETTLED = 3; // turns 1..3: done, each with a tool call and the answer it ended on
const CARD = `#assistant .job[data-thread="${THREAD}"]`;
// The answer's first sentence is what the peek must carry. One long sentence, then a second one the peek must not
// reach: a closed turn is one line, and the rest of the answer lives behind the head. Long enough to overflow the
// rail at 11.5px, so the clamp (and its ellipsis) is measured, not assumed.
const SENTENCE = "The landing came back green on every check, the changelog rendered, the row chips passed, and the release note is ready for the reader to open from the report.";
const ANSWER = `${SENTENCE} The rest of this paragraph is what an open console would show.`;

let checks = 0;
let failures = 0;
const out = { tree: TREE, steps: [], notMeasured: [], errors: [] };
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` — ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);

// ---- the fixture: three settled turns and one still running, in one thread -------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-turn-peek-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const now = Date.now();
// The tree the fixture's card is filed under: derived from the checkout being served, never a path from the machine
// this harness was written on (tools/absolute-paths.mjs refuses one, and a fixture label is not worth an exception).
const seedPath = path.join(TREE, ".worktrees", "turn-peek-fixture-0001").replace(/\\/g, "/");
const jobs = [];
for (let i = 1; i <= SETTLED; i++) {
  const at = now - (SETTLED + 2 - i) * 600_000;
  jobs.push({
    id: `tkpeek${i}`,
    thread: THREAD,
    turn: i,
    prompt: `fixture turn ${i}`,
    status: "done",
    exitCode: 0,
    startedAt: new Date(at).toISOString(),
    endedAt: new Date(at + 30_000).toISOString(),
    durationMs: 30_000,
    finalMessage: ANSWER,
    cwd: seedPath,
    ownerPath: seedPath,
    worktreePath: seedPath,
    worktree: "turn-peek-fixture-0001",
    tokens: { total: 120_000 + i },
    lines: [
      { kind: "tool", text: `\u{1F4BB} terminal \u00b7 npm run test:changed`, lid: 1, at: at + 1000 },
      { kind: "tool-out", text: `\u21b3 terminal \u00b7 0 exit`, lid: 2, at: at + 2000 },
      { kind: "text", text: ANSWER, lid: 3, at: at + 3000 },
    ],
  });
}
// The live turn: a queued run the panel still holds (a `running` record with no run id is written off as
// interrupted at boot, and a turn this panel never started cannot own a real one). It has no answer yet, so its
// peek while closed must be the tool call it is on, which is the running peek this change must leave alone.
const runningAt = now - 60_000;
jobs.push({
  id: "tkpeek4",
  thread: THREAD,
  turn: 4,
  prompt: "fixture turn 4 (live)",
  status: "queued",
  startedAt: new Date(runningAt).toISOString(),
  cwd: seedPath,
  ownerPath: seedPath,
  worktreePath: seedPath,
  worktree: "turn-peek-fixture-0001",
  tokens: { total: 9_000 },
  lines: [
    { kind: "tool", text: `\u{1F4BB} terminal \u00b7 npm run verify:row-chips`, lid: 1, at: runningAt + 1000 },
    { kind: "tool-out", text: `running\u2026`, lid: 2, at: runningAt + 2000 },
  ],
});
writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));

// The kit beside the checkout being SERVED, not beside this file: `--root` has to boot the base's own server.js,
// lib/ and public/ or the comparison would prove nothing.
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
    // No gateway: the URL is a dead port and the assistant's own rules are off, so nothing here can start a run.
    assistant: { enabled: false },
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
  },
});

// What the drawn card says about one turn: its markup (the equality's evidence), the two counts the row names, and
// whether the console is drawn at all. Self-contained, because `page.evaluate` serializes this function alone.
const readAll = () => {
  const card = document.querySelector('#assistant .job[data-thread="panel-assistant"]');
  if (!card) return null;
  const readTurn = (el) => {
    const id = el.dataset.turn;
    const peek = el.querySelector(".turn-peek");
    const style = peek ? getComputedStyle(peek) : null;
    return {
      id,
      open: !el.classList.contains("folded"),
      html: el.outerHTML,
      peeks: el.querySelectorAll(".turn-peek").length,
      compacts: el.querySelectorAll(".turn-compact").length,
      consoles: el.querySelectorAll(".job-out").length,
      peekText: peek ? peek.textContent : null,
      peekHidden: peek ? Boolean(peek.hidden) : null,
      peekIsTool: peek ? peek.classList.contains("is-tool") : null,
      peekWhiteSpace: style ? style.whiteSpace : null,
      peekHeight: peek ? Math.round(peek.getBoundingClientRect().height) : null,
      peekClamped: peek ? peek.scrollWidth > peek.clientWidth : null,
      peekFont: style ? `${style.fontSize}/${style.lineHeight}` : null,
    };
  };
  return [...card.querySelectorAll(".job-body > .turn")].map(readTurn);
};

const playwright = loadPlaywright({ root: TREE });
if (!playwright) {
  console.log(notRun("the closed turn's peek", "Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)"));
  process.exit(2);
}

try {
  console.log(`turn peek gate on ${TREE}`);
  console.log(`  sandbox: ${panel.base} \u00b7 ${SETTLED} settled turns + 1 running in ${THREAD} \u00b7 no gateway \u00b7 shots ${SHOTS}`);
  mkdirSync(SHOTS, { recursive: true });
  await withBrowser(
    async ({ page, pageErrors }) => {
      const waitFor = async (predicate, arg, label) => {
        await page.waitForFunction(predicate, arg, { timeout: 20_000 }).catch(() => {});
        const state = await page.evaluate(readAll);
        if (!state) out.notMeasured.push(`${label}: the rail's card was not on the page`);
        return state;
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

      const railBox = await page.locator("#assistant").boundingBox().catch(() => null);
      const shot = async (name) => {
        const file = path.join(SHOTS, `${name}.png`);
        await page.screenshot(
          railBox
            ? { path: file, clip: { x: railBox.x, y: railBox.y, width: railBox.width, height: Math.min(railBox.height, 900) } }
            : { path: file },
        );
        note(`screenshot ${file}`);
      };
      const head = (id) => page.locator(`${CARD} .job-body > .turn[data-turn="${id}"] .turn-head`).first();
      const byId = (state, id) => (state || []).find((t) => t.id === id) || null;

      // ---- (1) the newest turn is open, and the settled ones are closed -------------------------------------
      let state = await waitFor(() => true, null, "initial");
      if (!state) return;
      out.steps.push({ step: "initial", turns: state.map((t) => ({ id: t.id, open: t.open, peeks: t.peeks, compacts: t.compacts })) });
      check(state.length === SETTLED + 1, "the card draws all four turns", state.map((t) => t.id).join(","));
      check(byId(state, "tkpeek4").open === true, "the newest turn is open", `open: ${byId(state, "tkpeek4").open}`);
      check(byId(state, "tkpeek4").consoles === 1, "and its console is drawn", `consoles: ${byId(state, "tkpeek4").consoles}`);
      for (const id of ["tkpeek1", "tkpeek2", "tkpeek3"]) {
        const t = byId(state, id);
        check(t.open === false, `${id} is closed`, `open: ${t.open}`);
      }
      await shot("01-closed-turns");

      // ---- (2) the compact form is gone: one peek on a closed turn, no compact block ------------------------
      for (const id of ["tkpeek1", "tkpeek2", "tkpeek3"]) {
        const t = byId(state, id);
        check(t.peeks === 1 && t.compacts === 0, `${id} carries exactly one .turn-peek and no .turn-compact`, `peeks ${t.peeks} \u00b7 compacts ${t.compacts}`);
      }
      check(byId(state, "tkpeek4").peeks === 0 && byId(state, "tkpeek4").compacts === 0, "the open turn draws no peek and no compact block", `peeks ${byId(state, "tkpeek4").peeks}`);
      check(byId(state, "tkpeek3").consoles === 0, "a closed turn draws no console", `consoles: ${byId(state, "tkpeek3").consoles}`);

      // ---- (3) THE EQUALITY: never opened, then opened and collapsed, is the same markup ---------------------
      // The reference is read BEFORE any click: after the first press the page has a fold entry for that turn, and
      // only the rendering rule can make the two strings agree. Two turns are compared, and through the two ways a
      // turn is closed: the reader's second click on the head, and the page's own previous-turn rule (what a send
      // does to the turn that was showing - the default answer in this build).
      const neverOpened = {};
      for (const id of ["tkpeek1", "tkpeek2", "tkpeek3"]) neverOpened[id] = byId(state, id).html;

      const equality = async (id, close, closeLabel) => {
        await head(id).click();
        state = await waitFor((want) => {
          const el = document.querySelector(`#assistant .job[data-thread="panel-assistant"] .job-body > .turn[data-turn="${want}"]`);
          return Boolean(el && !el.classList.contains("folded"));
        }, id, `open ${id}`);
        const opened = byId(state, id);
        check(opened.open === true, `a click on ${id}'s head opens it`, `open: ${opened.open}`);
        check(opened.consoles === 1, `and draws its console`, `consoles: ${opened.consoles}`);
        await shot(`02-${id}-opened`);

        await close(id);
        state = await waitFor((want) => {
          const el = document.querySelector(`#assistant .job[data-thread="panel-assistant"] .job-body > .turn[data-turn="${want}"]`);
          return Boolean(el && el.classList.contains("folded"));
        }, id, `collapse ${id}`);
        const again = byId(state, id);
        check(again.open === false, `${closeLabel} closes ${id} again`, `open: ${again.open}`);
        check(
          again.html === neverOpened[id],
          `${id}: opened then collapsed is the SAME markup as never opened`,
          again.html === neverOpened[id] ? `${again.html.length} bytes` : `first difference at ${firstDiff(neverOpened[id], again.html)}`,
        );
        check(again.peeks === 1 && again.compacts === 0, `${id}: the collapsed turn is one peek and no compact block`, `peeks ${again.peeks} \u00b7 compacts ${again.compacts}`);
        await shot(`03-${id}-collapsed-again`);
        return again;
      };

      const clickClose = (id) => head(id).click();
      // The page's own rule for the turn a reader was showing when he sent the next one. It is the same function a
      // send calls (app.js's previousTurnPlan through settings.js's applyPreviousTurnPlan), driven with the page's
      // own stored answer, never with a mode this harness picks.
      const sendRuleClose = async (id) => {
        await page.evaluate(
          ([want, thread]) => {
            const plan = previousTurnPlan(prevTurnMode(), [{ id: want, open: true }]);
            applyPreviousTurnPlan(plan);
            renderConversation(thread);
          },
          [id, THREAD],
        );
      };

      await equality("tkpeek2", clickClose, "a second click on the head");
      const sentClosed = await equality("tkpeek3", sendRuleClose, "the previous-turn rule a send applies");

      // ---- (4) the closed line is the answer's first sentence, on one line, clamped --------------------------
      state = await waitFor(() => true, null, "after collapses");
      for (const id of ["tkpeek1", "tkpeek2", "tkpeek3"]) {
        const t = byId(state, id);
        check(t.peekText === SENTENCE, `${id}: the peek is the answer's first sentence`, JSON.stringify(t.peekText));
        check(t.peekWhiteSpace === "nowrap", `${id}: the line is drawn on one line`, t.peekWhiteSpace);
        check(t.peekHeight <= 20, `${id}: one line tall, not a block`, `${t.peekHeight}px at ${t.peekFont}`);
        check(t.peekClamped === true, `${id}: the line is clamped with an ellipsis where it overflows`, `scrollWidth > clientWidth: ${t.peekClamped}`);
      }
      // The send-closed turn carries the same line as the never-opened ones: one answer, one shape.
      check(sentClosed.peekText === byId(state, "tkpeek1").peekText, "the send-closed turn and a never-opened one say the same line", JSON.stringify(sentClosed.peekText));

      // ---- (5) the running turn keeps its "what it is doing" peek and its console ----------------------------
      await head("tkpeek4").click();
      state = await waitFor(() => {
        const el = document.querySelector('#assistant .job[data-thread="panel-assistant"] .job-body > .turn[data-turn="tkpeek4"]');
        return Boolean(el && el.classList.contains("folded"));
      }, null, "running closed");
      const runningClosed = byId(state, "tkpeek4");
      check(runningClosed.peekIsTool === true, "a closed running turn shows the tool it is on", `is-tool: ${runningClosed.peekIsTool}`);
      check(/verify:row-chips/.test(runningClosed.peekText || ""), "and the line is the tool call itself", JSON.stringify(runningClosed.peekText));
      await shot("04-running-closed");

      await head("tkpeek4").click();
      state = await waitFor(() => {
        const el = document.querySelector('#assistant .job[data-thread="panel-assistant"] .job-body > .turn[data-turn="tkpeek4"]');
        return Boolean(el && !el.classList.contains("folded"));
      }, null, "running open again");
      const runningOpen = byId(state, "tkpeek4");
      check(runningOpen.consoles === 1, "opening the running turn brings its console back", `consoles: ${runningOpen.consoles}`);
      await shot("05-running-open-again");

      // ---- (6) no press raised a page error -----------------------------------------------------------------
      out.errors = (pageErrors || []).slice(0, 3);
      check(out.errors.length === 0, "no page error along the way", out.errors[0] || "clean");
    },
    { viewport: { width: 1600, height: 1000 } },
  );
} finally {
  await panel.stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

// Where two strings first disagree, so a failing equality names the byte instead of the two walls.
function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return `${i} (${JSON.stringify(a.slice(Math.max(0, i - 40), i + 40))} vs ${JSON.stringify(b.slice(Math.max(0, i - 40), i + 40))})`;
  return `${n} (one is a prefix of the other)`;
}

if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(out, null, 1), "utf8");
for (const f of out.notMeasured) console.log(`  ? ${f}`);
if (out.notMeasured.length) {
  console.log(`RESULT: NOT MEASURED (${out.notMeasured.length} reason(s))`);
  process.exit(2);
}
console.log(failures ? `RESULT: ${failures}/${checks} FAILED` : `RESULT: ALL PASS (${checks} checks)`);
process.exit(failures ? 1 : 0);
