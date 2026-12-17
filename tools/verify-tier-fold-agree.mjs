// The Ctrl+[ turns tier and the turn card agree about the SAME turn, driven in a real browser.
// HARNESS: LIVE GATE - it tracks main, and `npm run verify:tier-fold` is how the repo runs it by name.
//
//   node tools/verify-tier-fold-agree.mjs                     # this checkout
//   node tools/verify-tier-fold-agree.mjs --root <export dir>  # serve a `git archive` of another build
//   node tools/verify-tier-fold-agree.mjs --shots <dir>        # where the screenshots go (default: a temp dir)
//   node tools/verify-tier-fold-agree.mjs --json <file>        # keep the raw ledger
//
// THE CHANGE. The fold book's default (public/core/turn-fold.js `ownTurn` + `isOpen`) opens a card's newest turn only
// when the reader's own send started it; every automated kind - a wake included - arrives folded with its one-line
// peek. app.js's `tierHasOpen` answered the Ctrl+[ turns tier with the OLD default ("the newest turn has no entry,
// so it is painted open"), so a board whose only body was a woken newest turn read as a tier still open: the press
// wrote a fold over turns that were already shut and left the cards open, while the card under it drew the peek.
//
// WHAT IS DRIVEN (nothing synthetic reaches the page): a throwaway panel of its own (tools/panel-testkit.mjs - spare
// port, own PANEL_CONFIG / HERMES_HOME / jobs.json, API_SERVER_KEY empty), a dead apiServer and the board assistant
// OFF, so no gateway is called at all; a job store seeded with ONE board thread - an older turn the reader sent, and
// a NEWEST turn the panel woke (origin `assistant-wake`, the record lib/assistant/wakes.js writes) - drawn in the
// unattached list, which is the reader's own fold on a fresh page. Every press is a real Ctrl+[ on the page.
//
// WHAT IT ASSERTS:
//   (1) the seeded wake's newest turn is FOLDED on the card, with its one-line peek, and the older turn with it;
//   (2) the tier reads the same turn the same way: `nextCollapseTier` is the CARDS tier, not the turns tier;
//   (3) a real Ctrl+[ then folds the cards tier - the card is written into `collapsedJobs` and NOT ONE turn fold is
//       written, because the press found nothing open in that tier to fold;
//   (4) the reader's own send (origin null, the record the reply routes answer with) lands a second card whose newest
//       turn is OPEN - the one default that opens a card - and the tier now reads the TURNS tier;
//   (5) a real Ctrl+[ then folds the turns tier: every turn of every conversation gets an explicit fold and no card
//       that was open is minimized by it.
//
// THE FAILING-FIRST PROOF is the `--root` flag, on the rule the other gates use - the same harness, the base's own
// server.js, lib/ and public/:
//   mkdir -p "$SCRATCH/main" && git archive origin/main | tar -x -C "$SCRATCH/main"
//   git -C "$SCRATCH/main" init -q -b main && git -C "$SCRATCH/main" add -A && git -C "$SCRATCH/main" commit -qm export
//   node tools/verify-tier-fold-agree.mjs --root "$SCRATCH/main"
// main answers (2) with the turns tier and (3) with a fold written over an already shut tier, so (2) and (3) fail
// there and this checkout passes. The export needs its own one-commit repository because server.js reads
// `git rev-parse` at boot and dies on a bare export.
//
// Exit codes: 0 held; 1 a check failed; 2 the run did not measure what it claims (no Playwright, no card, no tier).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-tier-fold-shots")));
const JSON_OUT = opt("--json");
// The seeded thread - a board card, never the assistant's own conversation (the turns tier leaves that one out).
const THREAD = "tierfold-fixture";
const WOKE = "tkfold-woke";
const OLD = "tkfold-old";
const OWN_THREAD = "tierfold-own";
const OWN = "tkfold-own";
const CARD = `#jobs .job[data-thread="${THREAD}"]`;

let checks = 0;
let failures = 0;
const out = { tree: TREE, steps: [], notMeasured: [], errors: [] };
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? ` - ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);

// ---- the fixture: two turns of one board thread, the newest one the panel woke ---------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-tier-fold-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const now = Date.now();
const seedPath = path.join(TREE, ".worktrees", "tier-fold-fixture-0001").replace(/\\/g, "/");
const job = (id, turn, at, extra) => ({
  id,
  thread: THREAD,
  turn,
  status: "done",
  exitCode: 0,
  startedAt: new Date(at).toISOString(),
  endedAt: new Date(at + 30_000).toISOString(),
  durationMs: 30_000,
  cwd: seedPath,
  // No owner path and no worktree path: the board draws this conversation in its unattached list.
  ownerPath: null,
  worktreePath: null,
  lines: [{ kind: "text", turn: 0, text: `${id} said something`, lid: turn * 100, at: at + 1000 }],
  ...extra,
});
const jobs = [
  job(OLD, 1, now - 1_200_000, { prompt: "fixture: what the reader asked for", finalMessage: "the older answer" }),
  job(WOKE, 2, now - 600_000, {
    prompt: "Watchdog: the run in tier-fold-fixture-0001 finished",
    finalMessage: "the run finished and nothing needs a reader",
    origin: { kind: "assistant-wake", reason: "[watch] the run in tier-fold-fixture-0001 finished" },
  }),
];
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

// What the page says: the tier the next Ctrl+[ would take, the two fold books the tiers write, and the drawn turns of
// every card on the board. `open` is the absence of `.folded` on the turn's own row.
const read = () => {
  const cardOf = (thread) => document.querySelector(`#jobs .job[data-thread="${thread}"]`);
  const turnsOf = (card) =>
    [...card.querySelectorAll(".job-body .turn")].map((el) => ({
      id: el.dataset.turn,
      open: !el.classList.contains("folded"),
      peek: (el.querySelector(".turn-peek")?.textContent || "").trim(),
    }));
  const card = cardOf("tierfold-fixture");
  const own = cardOf("tierfold-own");
  return {
    tier: typeof nextCollapseTier === "function" ? nextCollapseTier(state) : "(no selector)",
    turnOpen: [...state.turnOpen].map(([k, v]) => `${k}:${v ? "open" : "closed"}`).sort(),
    cardsClosed: [...state.collapsedJobs].sort(),
    card: card ? turnsOf(card) : null,
    own: own ? turnsOf(own) : null,
  };
};

const playwright = loadPlaywright({ root: TREE });
if (!playwright) {
  console.log(
    notRun(
      "the Ctrl+[ turns tier",
      "Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)",
    ),
  );
  process.exit(2);
}

const turnOf = (list, id) => (list || []).find((t) => t.id === id) || null;

try {
  console.log(`tier fold gate on ${TREE}`);
  console.log(`  sandbox: ${panel.base} - one seeded board thread, newest turn a wake - no gateway - shots ${SHOTS}`);
  mkdirSync(SHOTS, { recursive: true });
  await withBrowser(
    async ({ page, pageErrors }) => {
      const waitFor = async (predicate, arg, label) => {
        await page.waitForFunction(predicate, arg, { timeout: 20_000 }).catch(() => {});
        const state = await page.evaluate(read);
        if (!state) out.notMeasured.push(`${label}: the board card was not on the page`);
        return state;
      };
      const waitTurn = (id, open, label) =>
        waitFor(
          ([turn, want]) => {
            for (const el of document.querySelectorAll(`#jobs .job .job-body .turn[data-turn="${turn}"]`)) {
              return el.classList.contains("folded") !== want;
            }
            return false;
          },
          [id, open],
          label,
        );

      await page.goto(panel.base, { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => typeof state !== "undefined" && state.jobs, null, { timeout: 45_000 });
      // The unattached list is folded on a fresh page (`section#agents.fixed-collapsed`), and a card inside a folded
      // section has no box to press. The reader opens it; the gate does the same, through the section's own head.
      await page
        .evaluate(() => {
          const head = document.querySelector('[data-toggle-fixed="agents"]');
          if (head && document.getElementById("agents")?.classList.contains("fixed-collapsed")) head.click();
        })
        .catch(() => {});
      await page.waitForSelector(`${CARD} .job-body .turn`, { timeout: 45_000 });
      await page.waitForTimeout(600);

      const shot = async (name, selector) => {
        const box = await page.locator(selector).boundingBox().catch(() => null);
        const file = path.join(SHOTS, `${name}.png`);
        await page.screenshot(
          box
            ? { path: file, clip: { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, 900) } }
            : { path: file },
        );
        note(`screenshot ${file}`);
      };

      // ---- (1) the seeded wake's newest turn is folded, with its peek, on the card ---------------------------------
      let state = await waitTurn(WOKE, false, "seeded wake");
      out.steps.push({ step: "seeded-wake", ...state });
      if (!state || !state.card) {
        out.notMeasured.push("seeded-wake: the fixture's card is not on the board");
        return;
      }
      const woke = turnOf(state.card, WOKE);
      check(Boolean(woke) && woke.open === false, "the seeded wake's newest turn is FOLDED on the card", `card: ${JSON.stringify(state.card)}`);
      check(Boolean(woke) && woke.peek.length > 0, "and it says what it did on its one-line peek", JSON.stringify(woke ? woke.peek.slice(0, 60) : ""));
      check(Boolean(turnOf(state.card, OLD)) && turnOf(state.card, OLD).open === false, "the older turn is folded beside it");
      await shot("01-seeded-wake-folded", CARD);

      // ---- (2) the tier reads the same turn the same way -----------------------------------------------------------
      check(state.tier === "cards", "the turns tier is SHUT for a woken newest turn: the next press is the cards tier", `tier: ${JSON.stringify(state.tier)}`);
      check(state.turnOpen.length === 0, "and no fold entry exists for it: the default is a rule, not a book", JSON.stringify(state.turnOpen));

      // ---- (3) a real Ctrl+[ folds the cards tier, and writes no turn fold -----------------------------------------
      await page.locator("body").click({ position: { x: 4, y: 4 } });
      await page.keyboard.press("Control+BracketLeft");
      state = await waitFor(() => true, null, "press one");
      out.steps.push({ step: "press-one", ...state });
      check(state.cardsClosed.includes(THREAD), "the press folded the CARDS tier", JSON.stringify(state.cardsClosed));
      check(state.turnOpen.length === 0, "…and wrote not one turn fold: it never spent a press on a tier already shut", JSON.stringify(state.turnOpen));
      check(turnOf(state.card, WOKE)?.open === false, "the card under the wake is still the folded turn the tier read", JSON.stringify(state.card));
      await shot("02-press-took-the-cards-tier", CARD);

      // ---- (4) the reader's own send lands OPEN, and the tier follows it -------------------------------------------
      // The shape the panel's own reply routes answer with when the reader's click sent the words
      // (lib/assistant/messages.js: a reply the reader's own click sent has `origin: null`), landed through the page's
      // own updateJob - the function every `job` frame calls.
      const ownJob = {
        id: OWN,
        thread: OWN_THREAD,
        turn: 1,
        prompt: "one more thing to do",
        status: "done",
        exitCode: 0,
        startedAt: new Date(Date.now() - 30_000).toISOString(),
        endedAt: new Date().toISOString(),
        durationMs: 30_000,
        finalMessage: "working on it",
        cwd: seedPath,
        ownerPath: null,
        worktreePath: null,
        origin: null,
        lines: [{ kind: "text", text: "working on it", lid: 9001, at: Date.now() - 1000 }],
      };
      await page.evaluate((j) => updateJob(j, { scroll: false }), ownJob);
      state = await waitTurn(OWN, true, "own send");
      out.steps.push({ step: "own-send", ...state });
      const sent = turnOf(state.own, OWN);
      check(Boolean(sent) && sent.open === true, "the reader's own send lands OPEN - the one default that opens a card", `own: ${JSON.stringify(state.own)}`);
      check(state.tier === "turns", "so the tier now reads the turns tier", `tier: ${JSON.stringify(state.tier)}`);
      await shot("03-own-send-open", `#jobs .job[data-thread="${OWN_THREAD}"]`);

      // ---- (5) a real Ctrl+[ then folds the turns tier, and no open card is minimized by it -----------------------
      const cardsBefore = state.cardsClosed.slice();
      await page.locator("body").click({ position: { x: 4, y: 4 } });
      await page.keyboard.press("Control+BracketLeft");
      state = await waitFor(() => true, null, "press two");
      out.steps.push({ step: "press-two", ...state });
      check(state.turnOpen.length >= 3, "the press folded the TURNS tier: every turn of both conversations has an entry", JSON.stringify(state.turnOpen));
      check(state.turnOpen.every((entry) => entry.endsWith(":closed")), "…every one of them shut, both cards' turns");
      check(turnOf(state.own, OWN)?.open === false, "the reader's own turn is folded by the gesture that asked for the turns", JSON.stringify(state.own));
      check(
        JSON.stringify(state.cardsClosed) === JSON.stringify(cardsBefore),
        "…and no card moved: the turns tier writes no card's fold",
        `before ${JSON.stringify(cardsBefore)} - after ${JSON.stringify(state.cardsClosed)}`,
      );
      check(turnOf(state.card, WOKE)?.open === false, "the woken turn is folded on both surfaces after the gesture", JSON.stringify(state.card));
      await shot("04-press-took-the-turns-tier", "#jobs");

      out.errors = (pageErrors || []).slice(0, 3);
      check(out.errors.length === 0, "no page error along the way", out.errors[0] || "clean");
    },
    { viewport: { width: 1500, height: 950 } },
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
console.log(failures ? `RESULT: ${failures}/${checks} FAILED` : `RESULT: ALL PASS (${checks} checks)`);
process.exit(failures ? 1 : 0);
