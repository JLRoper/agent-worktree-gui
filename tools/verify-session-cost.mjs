#!/usr/bin/env node
// HARNESS: LIVE GATE (the shipped renderer and stylesheets, Playwright at 480 and 1160 px)
// tools/verify-session-cost.mjs - WHAT A SESSION COST AND TOOK, AND WHAT A TASK'S SESSIONS COME TO (queue row 1285).
//
//   node tools/verify-session-cost.mjs                       # the measured records built in below
//   node tools/verify-session-cost.mjs --live <panel base>   # the panel's OWN job records, right now
//   node tools/verify-session-cost.mjs --jobs <file>         # a saved GET /api/jobs body
//   node tools/verify-session-cost.mjs --root <dir>          # measure a `git archive` of another build
//   node tools/verify-session-cost.mjs --shots <dir>         # the cards as PNGs
//   node tools/verify-session-cost.mjs --json <file>         # the raw ledger of boxes and texts
//
// WHAT IT PINS, all four answers the reader gave on 2026-12-19T06:12Z:
//
//   1. a session row reads `cost · duration`, compact, with the TOKEN count in its hover title and NOT on the row;
//   2. a task's tally is the LIVE SUM of its sessions, marked "so far" while the row is open, and frozen to a plain
//      total once it is done;
//   3. an estimated figure carries the tilde, and its hover says "gateway estimate" in those words;
//   4. scope: the session rows and the tally, nothing else. The compact card (the Initiatives fold) draws neither.
//
// THE FIGURES ARE THE RECORD'S OWN, and this gate computes none of them: every job record already carries
// `stats.cost_usd` (with `cost_estimated` and `cost_note`), `durationMs` and `tokens`. What is measured is what the
// page DRAWS from those records, so a second price table anywhere in the panel would show up here as a figure that
// disagrees with its own record. `--live` reads the panel's records, which is how the figures in the report were
// taken; the built-in set is three of those same records, kept verbatim in every field the renderer reads, so the
// gate runs with no panel and no network.
//
// THE PAGE is synthetic on purpose (no panel, no port, no queue file): the card markup comes from the shipped
// renderer, the stylesheets are the ones public/index.html links in its own order, and the boxes are Chromium's.
//
// EXIT CODES: 0 every check held; 1 a check failed; 2 the harness could not run (no Playwright, or the synthetic page
// could not be drawn), which is never a pass.
//
// THE PAGE'S OWN GLOBALS ARE ARGUMENTS HERE (queue row 1502). The card is rebuilt from the shipped bodies inside a
// `new Function`, so every name those bodies read from the page has to be handed in: `esc`, `fmtUsd`, `state` and the
// four helpers below. `state` was missing, and queue row 1322 (the price limit became the panel setting
// `state.settings.taskPriceLimitUsd`) made the shipped card read it, so this gate threw `ReferenceError: state is not
// defined` at the first card and never ran a check. A page global added to public/board/queue-row.js is a page global
// this harness must pass, and the build is guarded below so the next one exits 2 naming the name instead of dying
// mid-render.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";
import { sliceBetween, sliceRegions } from "./panel-testkit.mjs";
import { readStyleSheets } from "./style-sheets.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
const ROOT = path.resolve(opt("--root") || path.resolve(HERE, ".."));
const SHOTS = opt("--shots");
const JSON_OUT = opt("--json");
const LIVE = opt("--live");
const JOBS_FILE = opt("--jobs");
// The float width the reader's cards are read at, and a wide pane where every row has room to spare.
const NARROW = 480;
const WIDE = 1160;

let checks = 0;
let failures = 0;
const ledger = { source: null, cards: {}, expected: {}, notes: [] };
const check = (ok, label, detail = "") => {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};
const note = (text) => {
  ledger.notes.push(text);
  console.log(`      ${text}`);
};
const round = (n) => Math.round(n * 100) / 100;

// ---- the renderer and its money formatter, sliced out of the shipped files ---------------------------------
const read = (rel) => readFileSync(path.resolve(ROOT, rel), "utf8");
// THE CARDS AS THE PAGE LOADS THEM, read out of ROOT rather than out of this checkout: `--root` is what makes the
// before and the after of a drawing claim readable the same way, and a slice taken from the module's own directory
// would measure THIS build's renderer against the other build's stylesheets. `public/board/queue-row.js` and
// `queue-cards.js` are the pieces this row draws in; a file that is not there is an empty string, so an export of an
// older build still loads.
const CARD_FILES = ["board/queue-row.js", "board/queue-drag.js", "board/queue-detail.js", "queue-cards.js"];
const cardSource = CARD_FILES.map((rel) => {
  try {
    return read(`public/${rel}`);
  } catch {
    return "";
  }
}).join("\n");
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
const fmtUsd = new Function(`${sliceBetween(read("public/board/stats-row.js"), "function fmtUsd(usd) {", "// What this session has spent", "public/board/stats-row.js")}; return fmtUsd;`)();

// THE SETTINGS PAYLOAD THIS SYNTHETIC PAGE HAS NOT RECEIVED (queue row 1502). `state` is the page global public/app.js
// declares at `const state = {` and publishes GET /api/state into; a card drawn here has no app.js and no port, so the
// object is handed in empty and the shipped `taskPriceLimitUsd()` takes its own documented fallback (the panel's
// default limit). No number is restated here on purpose: the band the chip draws is test/queue-session-cost.test.js's
// subject, where four limits are pinned, and this gate reads text, hover and geometry rather than colour.
const pageState = { settings: {} };

const renderer = new Function(
  "esc",
  "fmtUsd",
  "assistantIds",
  "sessionById",
  "assistantThreadName",
  "relTime",
  "state",
  `${sliceRegions(cardSource, "the queue sub-tab")}
// A build BEFORE this row has neither helper, and that is the point of --root: the old card renders, and every
// check below that names a figure fails against it instead of throwing before the screenshot is taken.
return {
  taskCardHtml,
  queueSessionCostHtml: typeof queueSessionCostHtml === "function" ? queueSessionCostHtml : null,
  queueTaskTally: typeof queueTaskTally === "function" ? queueTaskTally : null,
};`,
)(esc, fmtUsd, () => ["assistant-3"], (id) => ({ id, name: `Assistant ${id}` }), (thread) => thread, () => "2m", pageState);

// ---- the records ------------------------------------------------------------------------------------------
// Three records measured off the live store on 2026-12-19T06:17Z, verbatim in every field the renderer reads:
// the gateway's own recorded cost, the turn's start to end, and the gateway's token count. The two live ones have
// no `durationMs`, no `endedAt` and no `tokens` in the store, which is the state a running turn is in.
const min = (n) => new Date(Date.now() - n * 60_000).toISOString();
const BUILT_IN = [
  {
    id: "e3c3be4c",
    thread: "panel-assistant-3",
    status: "done",
    startedAt: "2026-12-19T05:52:31.000Z",
    endedAt: "2026-12-19T05:54:12.107Z",
    durationMs: 101107,
    tokens: { total: 1458793, input: 1448734, output: 10059 },
    stats: {
      input_tokens: 96529147,
      output_tokens: 1135038,
      cache_read_tokens: 256527616,
      cache_hit_pct: 72.7,
      cost_usd: 9.197469,
      cost_estimated: true,
      cost_basis: "record",
      cost_note: "the gateway's own recorded estimate (provider_models_api)",
    },
  },
  {
    id: "41da7878",
    thread: "wtgui-read-queue-row-1284-in-full-d09479",
    status: "running",
    startedAt: min(37),
    endedAt: null,
    durationMs: null,
    tokens: null,
    stats: {
      input_tokens: 331206,
      output_tokens: 21004,
      cache_read_tokens: 7104554,
      cache_hit_pct: 95.5,
      cost_usd: 0.031845,
      cost_estimated: true,
      cost_basis: "record",
      cost_note: "the gateway's own recorded estimate (provider_models_api)",
    },
  },
  {
    id: "00504536",
    thread: "wtgui-close-the-auth-build-s-own-s-ec7dea",
    status: "running",
    startedAt: min(65),
    endedAt: null,
    durationMs: null,
    tokens: null,
    stats: {
      input_tokens: 517903,
      output_tokens: 38841,
      cache_read_tokens: 12751871,
      cache_hit_pct: 96.1,
      cost_usd: 0.070659,
      cost_estimated: true,
      cost_basis: "record",
      cost_note: "the gateway's own recorded estimate (provider_models_api)",
    },
  },
  {
    id: "94e41494",
    thread: "wtgui-read-queue-row-1285-in-full-632c99",
    status: "running",
    startedAt: min(12),
    endedAt: null,
    durationMs: null,
    tokens: null,
    stats: {
      input_tokens: 7376,
      output_tokens: 1030,
      cache_read_tokens: 107648,
      cache_hit_pct: 93.6,
      cost_usd: 0.001365,
      cost_estimated: true,
      cost_basis: "record",
      cost_note: "the gateway's own recorded estimate (provider_models_api)",
    },
  },
];

async function recordsFromSource() {
  if (JOBS_FILE) {
    const body = JSON.parse(readFileSync(path.resolve(JOBS_FILE), "utf8"));
    return { jobs: Array.isArray(body) ? body : body.jobs || [], source: `the saved read in ${path.basename(JOBS_FILE)}` };
  }
  if (LIVE) {
    const base = String(LIVE).replace(/\/+$/, "");
    const r = await fetch(`${base}/api/jobs`, { signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`GET ${base}/api/jobs answered HTTP ${r.status}`);
    const body = await r.json();
    return { jobs: Array.isArray(body.jobs) ? body.jobs : [], source: `the panel at ${base}, read at ${new Date().toISOString()}` };
  }
  return { jobs: BUILT_IN, source: "the three measured records built into this gate" };
}

// THE SESSION RECORDS, by thread, newest first per thread: the same rule the queue pane's own read uses
// (public/board/queue-detail.js `loadQueueJobs`), so a thread with two jobs answers with the one the card draws.
function latestByThread(jobs) {
  const out = new Map();
  for (const j of jobs) {
    const thread = String(j.thread || "");
    if (!thread) continue;
    const prev = out.get(thread);
    if (!prev || String(j.startedAt || "") >= String(prev.startedAt || "")) out.set(thread, j);
  }
  return out;
}

let SOURCE = null;
let JOBS = new Map();

// ---- the cards ----------------------------------------------------------------------------------------------
// One task record per case, in the queue's own shape. THREE REAL SESSIONS ARE ONE CARD because the store keeps only
// its newest jobs: a row on the live board rarely still has every thread it ever carried priced, and the sum is
// what this gate is about. `own` is the real row 1285 and its real thread; `unpriced` is a row whose thread has no
// job record at all, which is the "no priced session yet" case.
const SUMMED = () =>
  [JOBS.get("panel-assistant-3"), JOBS.get("wtgui-read-queue-row-1284-in-full-d09479"), JOBS.get("wtgui-close-the-auth-build-s-own-s-ec7dea")].filter(Boolean);
const task = (id, threads, extra = {}) => ({
  id,
  title: extra.title || "time and $ per agent session on every task card, and a task total when it is done",
  state: "running",
  thread: threads[0] || null,
  threads,
  project: "agent-worktree-gui",
  files: ["public/board/queue-row.js", "public/queue.css"],
  ...extra,
});

function buildCases() {
  const summed = SUMMED().map((j) => j.thread);
  const own = JOBS.get("wtgui-read-queue-row-1285-in-full-632c99") ? ["wtgui-read-queue-row-1285-in-full-632c99"] : [];
  return {
    // THE SUM: three sessions, two of them live, on a row that is still going. The ROW is composed (a live row
    // rarely still has every thread it carried priced, and the sum is the subject); the three SESSIONS are records.
    sum: task(1288, summed, { state: "running" }),
    // THE SAME THREE, on a row marked done: the tally must freeze to a plain total. 1122 is a real row that carried
    // three threads.
    settled: task(1122, summed, { state: "done" }),
    // THIS ROW'S OWN CARD: its own id, its own thread, its own job record.
    own: task(1285, own, { state: "running" }),
    // NO PRICED SESSION YET: a thread the job store holds no record for.
    unpriced: task(1287, ["wtgui-a-row-nothing-has-run-yet-000000"], { state: "running" }),
  };
}

const jobsFor = (threads) => new Map(threads.map((th) => [th, JOBS.get(th)]).filter(([, j]) => Boolean(j)));

// ---- the page: the shipped stylesheets, the shipped markup, nothing else ------------------------------------
function pageHtml(cases) {
  const css = readStyleSheets({ root: ROOT });
  const card = (name, mode = "full") => renderer.taskCardHtml(cases[name], mode, { own: "assistant-3", jobs: jobsFor(cases[name].threads || []), byId: new Map(), alerts: [] });
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>${css}</style>
<style>
  /* The float the reader photographs a card in, and a wide pane where nothing has to give. A known width on both
     so every number below is comparable run to run. */
  #narrow, #own { width: ${NARROW}px; }
  #wide { width: ${WIDE}px; }
  body { margin: 0; padding: 8px; background: #0e1319; }
  .pane { margin: 0 0 14px; }
</style></head>
<body>
  <div id="narrow" class="as-group as-qpane pane">${card("sum")}${card("settled")}${card("unpriced")}</div>
  <div id="own" class="as-group as-qpane pane">${card("own")}</div>
  <div id="wide" class="as-group as-qpane pane">${card("sum")}${card("settled")}</div>
  <div id="initiatives"><div class="init-tasks">${card("sum", "compact")}</div></div>
</body></html>`;
}

// ---- the measurement, in the page ---------------------------------------------------------------------------
function measureInPage() {
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  };
  const readCard = (paneSel, id) => {
    const pane = document.querySelector(paneSel);
    const card = pane.querySelector(`[data-as-qrow="${id}"]`);
    if (!card) return null;
    const facts = card.querySelector(".as-task-facts");
    const metaLine = card.querySelector(".as-task-meta-line");
    const agents = [...card.querySelectorAll(".as-task-agent")];
    const tally = card.querySelector(".as-task-tally");
    const rows = agents.map((el) => {
      const cost = el.querySelector(".as-task-agent-cost");
      const run = el.querySelector(".as-task-agent-run");
      const pill = el.querySelector(".pill");
      const thread = el.querySelector(".as-task-agent-thread");
      return {
        ...rect(el),
        text: el.textContent.replace(/\s+/g, " ").trim(),
        cost: cost
          ? {
              text: cost.textContent.trim(),
              title: cost.getAttribute("title") || "",
              estimated: cost.getAttribute("data-as-qcost") === "estimate",
              ...rect(cost),
            }
          : null,
        run: run ? { text: run.textContent.trim(), isLast: el.lastElementChild === run, ...rect(run) } : null,
        thread: thread ? { text: thread.textContent.trim(), ...rect(thread) } : null,
        pill: pill ? { text: pill.textContent.trim(), ...rect(pill) } : null,
        overflow: el.scrollWidth > el.clientWidth + 1 ? el.scrollWidth - el.clientWidth : 0,
        costAfterPill: Boolean(cost && pill) ? cost.getBoundingClientRect().left - pill.getBoundingClientRect().right : null,
        costBeforeRun: Boolean(cost && run) ? run.getBoundingClientRect().left - cost.getBoundingClientRect().right : null,
      };
    });
    return {
      ...rect(card),
      text: card.textContent.replace(/\s+/g, " ").trim(),
      facts: facts ? rect(facts) : null,
      meta: metaLine ? rect(metaLine) : null,
      rows,
      tally: tally
        ? {
            text: tally.textContent.trim(),
            title: tally.getAttribute("title") || "",
            money: tally.getAttribute("data-as-qtally") || "",
            sessions: Number(tally.getAttribute("data-as-qtally-sessions") || 0),
            fixed: tally.hasAttribute("data-as-qtally-fixed"),
            ...rect(tally),
          }
        : null,
      costSpans: card.querySelectorAll(".as-task-agent-cost").length,
      tallies: card.querySelectorAll(".as-task-tally").length,
    };
  };
  return {
    sum: readCard("#narrow", 1288),
    settled: readCard("#narrow", 1122),
    own: readCard("#own", 1285),
    unpriced: readCard("#narrow", 1287),
    wideSum: readCard("#wide", 1288),
    compact: readCard("#initiatives", 1288),
  };
}

// What the records say the row MUST read, computed here from the same fields the renderer reads, so a drawing that
// invents or drops a figure fails against the record rather than against an earlier drawing of it.
function expectedFrom(records) {
  const took = (j) => {
    if (Number.isFinite(j.durationMs)) return j.durationMs;
    const started = Date.parse(String(j.startedAt || ""));
    return Number.isFinite(started) ? Math.max(0, Date.now() - started) : null;
  };
  const tookText = (ms) => {
    const s = Math.max(0, Math.round(Number(ms) / 1000));
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m`;
    if (s < 86400) return `${Math.floor(s / 3600)}h`;
    return `${Math.floor(s / 86400)}d`;
  };
  const tokensOf = (j) => {
    const total = Number(j.tokens && j.tokens.total);
    if (Number.isFinite(total) && total > 0) return total;
    const s = j.stats || {};
    const n = (Number(s.input_tokens) || 0) + (Number(s.output_tokens) || 0);
    return n > 0 ? n : null;
  };
  const rows = records.map((j) => {
    const usd = Number(j.stats && j.stats.cost_usd);
    const money = Number.isFinite(usd) ? `${j.stats.cost_estimated ? "~" : ""}${fmtUsd(usd)}` : "";
    return {
      thread: j.thread,
      job: j.id,
      usd,
      tokens: tokensOf(j),
      money,
      text: [money, tookText(took(j))].filter(Boolean).join(" · "),
    };
  });
  const priced = rows.filter((r) => Number.isFinite(r.usd));
  const sum = priced.reduce((n, r) => n + r.usd, 0);
  const estimated = priced.some((r) => records.find((j) => j.thread === r.thread)?.stats?.cost_estimated);
  return { rows, priced: priced.length, sum, estimated, money: priced.length ? `${estimated ? "~" : ""}${fmtUsd(sum)}` : "" };
}

// ---- the run ------------------------------------------------------------------------------------------------
const playwright = loadPlaywright();
if (!playwright) {
  console.log(notRun("the session row's cost and the task's tally", "no Playwright install found (set PANEL_PLAYWRIGHT_ROOT)"));
  process.exit(2);
}

const source = await recordsFromSource();
SOURCE = source.source;
JOBS = latestByThread(source.jobs);
ledger.source = SOURCE;
const cases = buildCases();
const expected = {
  sum: expectedFrom(SUMMED()),
  own: expectedFrom([JOBS.get("wtgui-read-queue-row-1285-in-full-632c99")].filter(Boolean)),
};
ledger.expected = expected;
note(`records: ${SOURCE} (${source.jobs.length} job records, ${JOBS.size} threads)`);
note(`the sum's sessions: ${expected.sum.rows.map((r) => `${r.job} ${r.money} ${r.text}`).join(" | ")}`);
note(`the sum reads ${expected.sum.money} over ${expected.sum.priced} priced session(s)`);
note("the card's page carries no settings payload (state.settings is empty), so its price-limit band takes the panel's own default: this gate reads text, hover and geometry, and the band is test/queue-session-cost.test.js's subject");

// THE BUILD IS GUARDED SO A MISSING PAGE NAME IS A NAMED HARNESS EXIT, NOT A CRASH (queue row 1502). A ReferenceError
// out of these shipped bodies means this harness is short of a name the page supplies, which says nothing about the
// product: nothing was measured, so the run exits 2 (never a pass) with the name it needs on its own line. Any other
// error keeps its stack, because that one is a defect in the check and should be read as one.
let html = "";
try {
  html = pageHtml(cases);
} catch (error) {
  if (error && error.name === "ReferenceError") {
    console.log(`HARNESS-NOT-RUN  the session-cost cards could not be drawn - ${error.message}`);
    console.log(
      "      this gate rebuilds the shipped card in a `new Function` and hands the page's own globals in as arguments " +
        "(esc, fmtUsd, state, assistantIds, sessionById, assistantThreadName, relTime). A name the shipped card reads from " +
        "public/app.js and this harness does not pass is a HARNESS gap, not a product failure: no check ran and nothing passed.",
    );
    process.exit(2);
  }
  throw error;
}
await withBrowser(async ({ page }) => {
  await page.setContent(html, { waitUntil: "load" });
  const measured = await page.evaluate(measureInPage);
  ledger.cards = measured;

  for (const name of ["sum", "settled", "own", "unpriced", "wideSum", "compact"]) {
    const c = measured[name];
    if (!c) {
      check(false, `${name}: the card rendered`, "no .as-task in the pane");
      return;
    }
    note(
      `${name}: ${c.rows.length} session row(s), ${c.costSpans} cost span(s), tally ${c.tally ? JSON.stringify(c.tally.text) : "none"}, ` +
        `card ${round(c.width)} x ${round(c.height)} px`,
    );
  }

  // ---- 1. the session rows ---------------------------------------------------------------------------------
  const sum = measured.sum;
  const want = expected.sum;
  check(sum.costSpans === want.priced, "the sum card draws one cost span per priced session", `${sum.costSpans} span(s) for ${want.priced} priced record(s)`);
  want.rows.forEach((wantRow, i) => {
    const got = sum.rows[i];
    if (!got) {
      check(false, `session ${i + 1} drew a row`, "missing");
      return;
    }
    check(got.cost && got.cost.text === wantRow.text, `session ${i + 1} (${wantRow.job}) reads "${wantRow.text}"`, got.cost ? JSON.stringify(got.cost.text) : "no cost span");
    if (!got.cost) return;
    check(/gateway estimate/.test(got.cost.title), `session ${i + 1}: the hover says "gateway estimate"`, JSON.stringify(got.cost.title.slice(0, 120)));
    const tokenText = wantRow.tokens ? String(wantRow.tokens).replace(/\B(?=(\d{3})+(?!\d))/g, ",") : null;
    if (tokenText) check(got.cost.title.includes(`${tokenText} tokens`), `session ${i + 1}: the hover carries ${tokenText} tokens`, JSON.stringify(got.cost.title));
    check(!/token/i.test(got.cost.text), `session ${i + 1}: the row itself carries no token count`, JSON.stringify(got.cost.text));
    check(got.cost.estimated === wantRow.text.startsWith("~"), `session ${i + 1}: the estimate's mark matches the record`, `${got.cost.estimated}`);
    check(got.overflow === 0, `session ${i + 1}: the row does not overflow the card`, `${got.overflow} px over`);
    if (got.run) check(got.costBeforeRun !== null && got.costBeforeRun >= -0.5, `session ${i + 1}: the figures sit left of the run chip`, `${round(got.costBeforeRun)} px`);
    if (got.costAfterPill !== null) check(got.costAfterPill >= -0.5, `session ${i + 1}: the figures follow the status chip`, `${round(got.costAfterPill)} px`);
    if (got.thread) {
      // THE FIGURES MUST NOT EAT THE AGENT'S NAME. The session row is one line of packed items in a ~320 px body at the
      // 480 px float, so the two new figures take their room from BOTH flexible items: the thread keeps enough of the
      // project and the slug to tell two sessions apart, and the run chip gives way with it (its whole id is in its
      // own title=). Either item collapsing alone is what this check is here to catch.
      check(got.thread.width >= 80, `session ${i + 1}: the session's own name survives the two figures`, `${round(got.thread.width)} px of thread`);
      if (got.run) check(got.run.width <= 180 && got.run.width >= 70, `session ${i + 1}: the run chip shares the squeeze instead of the name taking it all`, `${round(got.run.width)} px of run chip`);
    }
    if (got.run) check(got.run.isLast === true, `session ${i + 1}: the run chip is still the row's last element`, `${got.run.isLast}`);
  });

  // ---- 2. the tally -----------------------------------------------------------------------------------------
  const plan = sum.tally;
  check(Boolean(plan), "the running task draws a tally");
  if (plan) {
    check(plan.text === `${want.money} so far`, `the running tally reads "${want.money} so far"`, JSON.stringify(plan.text));
    check(plan.money === want.money, "the tally's own figure is the sum of the records", `${plan.money} vs ${want.money}`);
    check(plan.sessions === want.priced, "the tally counts the sessions it summed", `${plan.sessions}`);
    check(plan.fixed === false, "a running task's tally is not frozen");
    check(/gateway estimate/.test(plan.title), "the tally's hover says gateway estimate too", JSON.stringify(plan.title.slice(0, 140)));
    // QUEUE ROW 1301 MOVED THIS CLAIM BY NAME. Row 1285's check was "the tally sits on its own line under the session
    // rows"; the reader asked for the total to LEAD the meta line instead, so the subject it keeps is WHERE the chip is
    // read from - above the session rows it sums, on the meta line - and the place it now holds on that line is the card
    // gate's claim (tools/verify-queue-title-row.mjs), which measures the chip order against the budget chip.
    const last = sum.rows[sum.rows.length - 1];
    check(Boolean(sum.meta) && plan.top >= sum.meta.top - 0.5 && plan.bottom <= sum.meta.bottom + 0.5, "the tally is a chip ON the meta line", `${round(plan.top)} to ${round(plan.bottom)} in a meta line ${sum.meta ? `${round(sum.meta.top)} to ${round(sum.meta.bottom)}` : "that is not there"}`);
    check(Boolean(sum.facts) && plan.bottom <= sum.facts.top + 0.5, "the tally is above the session rows it sums, not under them", `${round(plan.bottom)} vs facts top ${sum.facts ? round(sum.facts.top) : "none"}`);
    check(Math.abs(plan.height - last.height) <= 8, "the tally is one line, not a wrapped block", `${round(plan.height)} px against a ${round(last.height)} px session row`);
  }
  const frozen = measured.settled.tally;
  check(Boolean(frozen), "the done task draws a tally");
  if (frozen) {
    check(frozen.text === want.money, `the done tally is a plain total: "${want.money}"`, JSON.stringify(frozen.text));
    check(frozen.fixed === true, "the done tally is marked final");
    check(!/so far/i.test(frozen.text) && !/so far/i.test(frozen.title), "nothing on the done tally says so far", JSON.stringify(frozen.text));
  }

  // ---- 3. this row's own card, from its own record ----------------------------------------------------------
  const own = measured.own;
  const ownWant = expected.own.rows[0];
  check(own.costSpans === 1 && own.rows[0]?.cost?.text === ownWant.text, `row 1285's own card reads "${ownWant.text}"`, own.rows[0]?.cost ? JSON.stringify(own.rows[0].cost.text) : "no cost span");
  check(/so far - its turn is still running/.test(own.rows[0]?.cost?.title || ""), "a live session's hover says so far", JSON.stringify((own.rows[0]?.cost?.title || "").slice(-80)));
  check(own.tally?.text === `${ownWant.money} so far`, `its tally reads "${ownWant.money} so far"`, own.tally ? JSON.stringify(own.tally.text) : "none");

  // ---- 4. no priced session: no tally, and never a zero -----------------------------------------------------
  const unpriced = measured.unpriced;
  check(unpriced.costSpans === 0, "a task with no priced session draws no cost span", `${unpriced.costSpans}`);
  check(unpriced.tallies === 0, "and no tally at all", `${unpriced.tallies}`);
  check(!/\$0\.00/.test(unpriced.text), "and never $0.00", JSON.stringify(unpriced.text.slice(0, 120)));

  // ---- 5. scope: the compact card (the Initiatives fold) is unchanged ---------------------------------------
  check(measured.compact.costSpans === 0 && measured.compact.tallies === 0, "the compact card draws neither figure", `${measured.compact.costSpans} / ${measured.compact.tallies}`);

  // ---- 6. the wide pane: the same figures, nothing pushed off ------------------------------------------------
  const wide = measured.wideSum;
  check(wide.costSpans === want.priced, "the wide pane draws the same number of figures", `${wide.costSpans}`);
  check(wide.rows.every((r) => r.overflow === 0), "no session row overflows a wide card", `${wide.rows.map((r) => r.overflow).join("/")}`);

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    await page.locator("#narrow").screenshot({ path: path.join(SHOTS, "session-cost-480.png") });
    await page.locator("#wide").screenshot({ path: path.join(SHOTS, "session-cost-1160.png") });
    await page.locator("#narrow [data-as-qrow=\"1288\"]").screenshot({ path: path.join(SHOTS, "session-cost-sum-card.png") });
    await page.locator("#own").screenshot({ path: path.join(SHOTS, "session-cost-own-card.png") });
    await page.locator("#narrow [data-as-qrow=\"1122\"]").screenshot({ path: path.join(SHOTS, "session-cost-settled-card.png") });
    note(`screenshots written under ${SHOTS}`);
  }
});

if (JSON_OUT) {
  writeFileSync(JSON_OUT, `${JSON.stringify(ledger, null, 2)}\n`, "utf8");
  note(`ledger written to ${path.basename(JSON_OUT)}`);
}
console.log(`\n${checks - failures}/${checks} checks held${failures ? `, ${failures} FAILED` : ""} - records: ${SOURCE}`);
process.exit(failures ? 1 : 0);
