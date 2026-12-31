// tools/capture-turn-pool.mjs - the photograph the header's TWO figures (queue row 1286) are proved by, on the real
// page, at the panel's own width.
//
// THE CLAIM. The bar printed one rate and a reader read it as model speed; it is the PANEL writing its own rows
// (store.stats.rowEvents, lib/eps-ring.js). This landing names it in the chip ("row writes 0.1/s over 75s") and puts
// the provider's own figure beside it: median and p95 of the completed turn gaps, pooled over the LIVE runs by
// lib/turn-latency.js and served beside the jobs (turnLatencyPool).
//
// WHY IT IS THE REAL PAGE AND A SEEDED STORE. The two figures are only worth anything if the panel DRAWS them from
// what it served, so the proof boots a sandbox panel on a job store written before it starts, with a stub gateway
// (tools/reset-harness.mjs) answering `running` for three seeded runs. `load()` rewrites a live card to `unknown`, so
// the cards are seeded `interrupted` with a run id - the same shape tools/reset-harness.mjs seeds - and the boot
// reconcile turns them live when the stub answers. Nothing is pasted into the DOM.
//
// WHAT IT PROVES, in order:
//   0. THE BAR IS THE ONE QUEUE ROW 1391 LANDED, said out loud before anything is photographed: eleven NAMED slots,
//      with rowWrites in #stream-writes and turns in #stream-pace, and a chevron whose popover projects the same
//      nodes. That bar draws three of the eleven by default (live, running, the project count), so BOTH of this
//      capture's figures are off it - the run reads them in the popover first, then switches them on through the
//      reader's own setting (Settings > Display > Header bar) before it measures or photographs a single box.
//   1. BOTH FIGURES ARE DRAWN while several runs are live, each said in its own words, and the turn figure carries
//      the median, the p95 and the count of turns it rests on ("turns median 9s · p95 8m20s (9 gaps, 3 turns)").
//   2. THE FIGURE MOVES WHEN A SLOW TURN COMPLETES: one run is stopped through POST /api/jobs/stop, and the header
//      is read again - it must carry the NEW pooled figures, which are computed here from the served pool, not typed
//      into the harness.
//   3. NEITHER FIGURE IS CLIPPED at the widths the panel is read at: #stream-writes and #stream-pace are the fixed
//      boxes they always were, the context line beside them is the one that ellipsizes, and the header stays one row.
//   4. WITH NOTHING MEASURABLE the header prints "turns: no completed turns in the window yet", never a blank and
//      never a zero. A second sandbox has live runs that have closed no gap.
//
// A RUN THAT CANNOT SEE THAT BAR REFUSES BY NAME. Every wait here is bounded and says what it waited for, and the
// page's shape is read before anything is measured: a checkout that predates row 1391, or a page that stopped
// painting a slot, answers "this is not the bar this capture is of" on the run's own clock instead of timing out
// twice with no sentence (queue row 1405).
//
//   node tools/capture-turn-pool.mjs                          # docs/assets/turn-pool/*.png
//   node tools/capture-turn-pool.mjs --out <dir> --json <f>   # elsewhere, and the readback for a report to cite
//   node tools/capture-turn-pool.mjs --root <dir>             # boot ANOTHER checkout (the AFTER half of a pair)
//   node tools/capture-turn-pool.mjs --before <dir>           # and the BEFORE half: the same fixture on a checkout
//                                                             # that does not carry the change (git archive origin/main)
//
// THE BEFORE HALF IS PART OF THIS PROOF, not a picture taken by hand: the two figures are worth nothing without the bar
// they replaced, so `--before` boots the same seeded store on an older checkout, asserts that bar carried ONE unnamed
// rate ("0.1/s over 75s", no turn figure at all), and photographs it at the widths the after half is measured at. It is
// skipped, and said to be skipped, when no --before is given - a pair of pictures with only an after in it is not a
// comparison. The checkout is checked before it is photographed: a tree that already carries row 1391's named slots is
// REFUSED by name, because a picture of the new bar labelled as the old one is worse than no picture.
//
// Exits 2 when there is no Playwright on the machine, so "not photographed" can never read as green.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadPlaywright } from "./browser.mjs";
import { makeGateway } from "./reset-harness.mjs";
import { startPanel, waitFor } from "./panel-testkit.mjs";
import { captureDir } from "./capture-dir.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const OUT = captureDir("turn-pool", "docs/assets/turn-pool");
const JSON_OUT = opt("--json", "");
const ROOT = opt("--root", process.cwd());
// THE CHECKOUT THE BAR USED TO BE (git archive origin/main, unpacked): when given, the run photographs the pair and
// asserts the old bar's own shape as well. Never required: the after half is the proof, the before half is the control.
const BEFORE = opt("--before", "");
mkdirSync(OUT, { recursive: true });

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-NOT-RUN  the header's two figures were not photographed.");
  console.log("  re-run with a Playwright install, e.g. PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/capture-turn-pool.mjs");
  process.exit(2);
}

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const SEC = 1000;

// A gap exactly as lib/turn-latency.js writes one: the result's instant, the next call's, the interval, the part a
// person held, and the kind that decides which side it counts on.
let cursor = 0;
const gap = (ms) => {
  const from = now - 2 * 60 * 60 * 1000 + cursor * SEC;
  cursor += Math.round(ms / SEC) + 2;
  return { from: iso(from), at: iso(from + ms), ms, waitMs: 0, kind: "thinking" };
};

// THREE LIVE RUNS, AND ONE THAT HAS CLOSED NO GAP YET.
//   fast  : 5, 6, 7 s       (6, 12, 18 s of its own)
//   steady: 8, 9, 10 s
//   slow  : 300, 400, 500 s  <- the run the movement half completes
// pooled with all three: median of 9 gaps = 9 s, nearest-rank p95 = 500 s.
// pooled after the slow one is stopped: median of 6 = 7.5 s (drawn 8s), p95 = 10 s.
const RAPID = [gap(5 * SEC), gap(6 * SEC), gap(7 * SEC)];
const STEADY = [gap(8 * SEC), gap(9 * SEC), gap(10 * SEC)];
const SLOW = [gap(300 * SEC), gap(400 * SEC), gap(500 * SEC)];

const card = ({ id, thread, minutesAgo, runId, gaps }) => ({
  id,
  thread,
  turn: 1,
  prompt: `the header turn-pool proof: ${id}`,
  displayPrompt: `the header turn-pool proof: ${id}`,
  // No cwd and no owner: the card belongs to the unattached list, which draws every card the same way.
  cwd: null,
  worktree: false,
  worktreePath: null,
  projectPath: null,
  ownerPath: null,
  branch: null,
  runId,
  // NOT `running`: load() rewrites a live card with a run id to `unknown`, and the boot reconcile is what asks the
  // stub gateway for the truth. `interrupted` with a run id is the shape that gets asked (tools/reset-harness.mjs).
  status: "interrupted",
  exitCode: null,
  startedAt: iso(now - minutesAgo * 60_000),
  endedAt: iso(now - minutesAgo * 60_000 + 60_000),
  model: "deepseek/deepseek-v4.1-flash-1214",
  lines: [{ kind: "text", lid: 1, at: now - minutesAgo * 60_000 + 900, text: "Working." }],
  artifacts: [],
  attachments: [],
  subagents: [],
  gapRecords: gaps,
  parkWaits: [],
});

const seed = (extra = []) => [
  card({ id: "pool-rapid-1286", thread: "wtgui-turn-pool-rapid-1286", minutesAgo: 12, runId: "run_pool_rapid", gaps: RAPID }),
  card({ id: "pool-steady-1286", thread: "wtgui-turn-pool-steady-1286", minutesAgo: 9, runId: "run_pool_steady", gaps: STEADY }),
  card({ id: "pool-slow-1286", thread: "wtgui-turn-pool-slow-1286", minutesAgo: 6, runId: "run_pool_slow", gaps: SLOW }),
  card({ id: "pool-quiet-1286", thread: "wtgui-turn-pool-quiet-1286", minutesAgo: 3, runId: "run_pool_quiet", gaps: [] }),
  ...extra,
];

const runsFor = (cards) => Object.fromEntries(cards.map((c) => [c.runId, { run_id: c.runId, status: "running", admission_id: null, execution_generation: 1, pending_controls: [] }]));

// A SEEDED ROW-WRITE HISTORY, so the panel's own chip has a sample on the first paint: the ring (lib/eps-ring.js)
// loads what the last process recorded and serves the newest sample as `current`, which is exactly what the reader's
// live panel does. The numbers are the row's own measurement - 7 row writes in 75.19 s, 0.093/s - so the picture shows
// the figure that was misread as provider speed.
const epsHistory = () => {
  const at = now;
  return {
    version: 1,
    intervalSeconds: 60,
    samples: [
      { startAt: iso(at - 195_190), at: iso(at - 120_000), seconds: 75.19, events: 7, eps: 0.093, gapSeconds: 0 },
      { startAt: iso(at - 120_000), at: iso(at - 60_000), seconds: 60, events: 9, eps: 0.15, gapSeconds: 0 },
      { startAt: iso(at - 60_000), at: iso(at), seconds: 75.19, events: 7, eps: 0.093, gapSeconds: 0 },
    ],
  };
};

let failures = 0;
const ok = (label, pass, said = "") => {
  console.log(`${pass ? "ok  " : "FAIL"} ${label}${said ? `  ${said}` : ""}`);
  if (!pass) failures += 1;
};

// ---- one sandbox: a seeded store, a stub gateway, the panel, the page ------------------------------------------
async function sandbox({ name, cards, runs, root = ROOT }) {
  const dir = path.join(process.cwd(), `.shots-turn-pool-${name}-${Date.now()}`);
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  writeFileSync(path.join(dir, "logs", "jobs.json"), `${JSON.stringify({ version: 1, savedAt: new Date().toISOString(), jobs: cards })}\n`, "utf8");
  const epsFile = path.join(dir, "logs", "eps-history.json");
  writeFileSync(epsFile, `${JSON.stringify(epsHistory())}\n`, "utf8");
  const gateway = await makeGateway();
  gateway.state.runs = runs;
  const panel = await startPanel({
    dir,
    root,
    config: {
      worktreeSeconds: 3600,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      refreshSeconds: 3600,
      fetchSeconds: 3600,
      threads: 2,
      apiServer: { url: gateway.url, key: "sandbox-key" },
      epsHistoryFile: epsFile,
      assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
    },
  });
  return {
    dir,
    panel,
    async stop() {
      await panel.stop?.();
      await gateway.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    },
  };
}

// The header as the page draws it: the two figures, their hovers, the context line, and whether anything is cut.
const READ_HEADER = () => {
  const el = (id) => document.getElementById(id);
  const box = (node) => {
    if (!node) return null;
    const r = node.getBoundingClientRect();
    return {
      text: (node.textContent || "").trim(),
      title: (node.getAttribute("title") || "").trim(),
      w: +r.width.toFixed(1),
      x: +r.x.toFixed(1),
      y: +r.y.toFixed(1),
      scrollW: node.scrollWidth,
      clientW: node.clientWidth,
      clipped: node.scrollWidth > node.clientWidth + 1,
      // An SVG element has no `hidden` property, so the ATTRIBUTE is what decides whether the stylesheet shows it.
      hidden: (typeof node.hasAttribute === "function" ? node.hasAttribute("hidden") : Boolean(node.hidden)) || r.width === 0,
    };
  };
  const controls = document.querySelector(".controls");
  const bar = document.querySelector("header.topbar");
  // ROWS IN THE CHIP LINE, not "distinct y": a 12px meta and a 30px button inside one centred flex row sit a few
  // pixels apart, so the question is how many 12px bands the visible children occupy.
  const kids = controls ? [...controls.children].filter((c) => c.getBoundingClientRect().width > 0) : [];
  let tallest = 0;
  for (const c of kids) tallest = Math.max(tallest, c.getBoundingClientRect().height);
  const controlsH = controls ? controls.getBoundingClientRect().height : 0;
  return {
    vw: window.innerWidth,
    writes: box(el("stream-writes")),
    pace: box(el("stream-pace")),
    context: box(el("stream-rate")),
    state: (el("stream-state") || {}).textContent || "",
    spark: box(el("stream-spark")),
    // ONE ROW OR TWO, measured on the container: `align-items: center` gives a 12px meta and a 28px button different
    // `y`, so counting distinct y values reports two rows for a row that is plainly one.
    controlsRows: tallest ? Math.max(1, Math.round(controlsH / tallest)) : 0,
    controlsWrapped: controlsH > tallest + 4,
    controlsH: +controlsH.toFixed(1),
    barH: bar ? +bar.getBoundingClientRect().height.toFixed(1) : 0,
    pool: typeof state !== "undefined" ? state.turnLatencyPool : null,
  };
};

// ---- the bar's own shape (queue row 1405) ----------------------------------------------------------------------
// THE TWO FIGURES ARE BEHIND THE CHEVRON ON THE BAR QUEUE ROW 1391 LANDED. rowWrites and turns are two of eleven NAMED
// facts - the slot is chosen by `data-top-stat` - and the bar draws only live, running and the project count by
// default, so a capture that just loads the page reads two painted-but-hidden slots (0x0 wide) and photographs a bar
// carrying neither figure. The setting is the reader's own: Settings > Display > Header bar is one checkbox per fact,
// so this drives the CHECKBOXES - the page's public door - and never a slot's text or the stored key.
const BAR_FACTS = ["live", "running", "projects", "rowWrites", "turns"];
const BAR_READS = ["rowWrites", "turns"];

const READ_BAR_SHAPE = () => ({
  named: [...document.querySelectorAll("[data-top-stat]")].map((el) => el.getAttribute("data-top-stat")).filter(Boolean),
  boxes: [...document.querySelectorAll("[data-header-stat]")].map((el) => el.getAttribute("data-header-stat")).filter(Boolean),
  chevron: Boolean(document.getElementById("btn-top-stats")),
  popover: Boolean(document.getElementById("topstats-pop")),
  writes: Boolean(document.getElementById("stream-writes")),
  pace: Boolean(document.getElementById("stream-pace")),
  context: Boolean(document.getElementById("stream-rate")),
});

// One press per fact, exactly as a reader makes it: the page listens for `change` on each checkbox and writes the
// hidden attribute from the OFF set, so this is the setting itself and not a paint.
const PUT_FACTS_ON_BAR = (want) => {
  const moved = [];
  for (const box of document.querySelectorAll("[data-header-stat]")) {
    const name = box.getAttribute("data-header-stat");
    const on = want.includes(name);
    if (box.checked !== on) {
      box.checked = on;
      box.dispatchEvent(new Event("change", { bubbles: true }));
      moved.push(`${name} ${on ? "on" : "off"}`);
    }
  }
  return moved;
};

// A WAIT IS BOUNDED AND IT SAYS WHAT IT WAITED FOR. A bare waitForFunction on a slot the page does not paint ends as a
// protocol timeout with no sentence naming the slot - the shape row 1405 was filed about - so every wait in this file
// runs through here: it fails on this run's own clock, in this run's own words, and the case says which wait it lost.
async function settle(page, what, fn, { timeoutMs = 25_000 } = {}) {
  try {
    await page.waitForFunction(fn, null, { timeout: timeoutMs });
    return true;
  } catch (e) {
    ok(`waited ${timeoutMs} ms for ${what} and it never arrived`, false, String((e && e.message) || e).split("\n")[0]);
    return false;
  }
}

// THE BAR THIS RUN IS OF, printed before anything is measured, and REFUSED BY NAME when the page is not it: a capture
// that photographs the wrong bar and then waits out a timeout teaches nothing. The shape is read only - which facts
// are on the bar is the reader's setting, and `putFiguresOn` is what turns this capture's two on.
async function readBarShape(page, { label, version }) {
  const shape = await page.evaluate(READ_BAR_SHAPE);
  if (!shape.named.length || !shape.writes || !shape.pace || !shape.context) {
    ok(
      `the ${label} is the bar this capture measures`,
      false,
      `no [data-top-stat] slots on the page (${shape.named.length} found), so this checkout's bar predates queue row 1391 - photograph it as the pair's --before control, not as the landed bar`,
    );
    return null;
  }
  console.log(`photograph  the ${label} on ${version || "this checkout"}: ${shape.named.length} named fact slots, rowWrites in #stream-writes, turns in #stream-pace, and the chevron's popover projecting the same nodes`);
  ok(`the ${label} has the chevron and the popover that project its slots`, shape.chevron && shape.popover, `chevron ${shape.chevron ? "present" : "missing"}, popover ${shape.popover ? "present" : "missing"}`);
  return shape;
}

// The reader's own two presses, announced in the run's output: rowWrites and turns ON the bar, every other fact left as
// the reader keeps it (off). Nothing is pasted into a slot - the page's checkbox listener is what writes `hidden`.
async function putFiguresOn(page, shape) {
  const off = shape.named.filter((n) => !BAR_FACTS.includes(n));
  const moved = await page.evaluate(PUT_FACTS_ON_BAR, BAR_FACTS);
  console.log(`facts       ${BAR_READS.join(" and ")} put ON the bar through Settings > Display > Header bar${off.length ? `; ${off.length} other fact${off.length === 1 ? "" : "s"} left off (${off.join(", ")})` : ""}${moved.length ? ` - ${moved.join(", ")}` : " - already as this capture needs them"}`);
  return moved;
}

// WHAT THE READBACK MAY SAY ABOUT A TREE. The version a checkout carries is a label a reader can compare with the one
// printed in each picture's own title line; the FOLDER on this machine is not a thing a reader can open, and
// tools/absolute-paths.mjs refuses a drive-letter path in a new landing (an allow entry is for frozen records, never the
// route a new one takes). A commit sha would be a moving label here - the readback is committed after the tree it
// measured - so the version is the whole label, and the pictures carry the same one.
const describeTree = (dir) => {
  try {
    return { version: JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).version || null };
  } catch {
    return { version: null };
  }
};

const browser = await pw.chromium.launch();
const report = { at: new Date().toISOString(), root: describeTree(ROOT), before: BEFORE ? describeTree(BEFORE) : null, cases: {} };
try {
  // ---- CASE 0: THE BAR THIS LANDING REPLACED (only when --before names an older checkout) ------------------------
  if (!BEFORE) {
    console.log("skip  no --before checkout given, so the pair's before half was not photographed");
  } else {
    const cards0 = seed();
    const box0 = await sandbox({ name: "before", cards: cards0, runs: runsFor(cards0), root: BEFORE });
    try {
      const context = await browser.newContext({ viewport: { width: 1920, height: 1000 }, deviceScaleFactor: 2 });
      await context.addInitScript(() => {
        try {
          if (localStorage.getItem("wtgui.header.review") === null) localStorage.setItem("wtgui.header.review", "1");
        } catch {
          /* storage refused: the page runs the module's own default */
        }
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", (e) => pageErrors.push(String(e)));
      await page.goto(box0.panel.base, { waitUntil: "domcontentloaded", timeout: 60_000 });
      // WHAT THIS HALF PHOTOGRAPHS, AND A REFUSAL WHEN IT IS NOT THAT BAR (queue row 1405). The three bars are told
      // apart by what they carry, and the run says which one it is looking at rather than photographing it and
      // calling it the control:
      //   no #stream-writes and no #stream-pace  ->  the bar this half is of (before the two figures were added)
      //   those ids, no named slots              ->  it already carries this capture's two figures
      //   named fact slots                       ->  the bar queue row 1391 landed
      const shape0 = await page.evaluate(READ_BAR_SHAPE);
      const isOldBar = shape0.named.length === 0 && !shape0.writes && !shape0.pace;
      const whichBar = shape0.named.length
        ? `it carries ${shape0.named.length} named fact slot${shape0.named.length === 1 ? "" : "s"}, so it is the bar queue row 1391 landed`
        : shape0.writes || shape0.pace
          ? `it already carries ${[shape0.writes ? "#stream-writes" : "", shape0.pace ? "#stream-pace" : ""].filter(Boolean).join(" and ")}, so it is the bar the two figures landed on - this half would be a second after`
          : "no named fact slots and neither figure: the bar before the two figures were added";
      console.log(`photograph  the pair's BEFORE half on ${report.before?.version || "the --before checkout"}: the bar before the two figures - one unnamed rate in #stream-rate and no #stream-writes or #stream-pace`);
      ok("the --before checkout is the bar this half photographs", isOldBar, whichBar);
      if (!isOldBar) {
        console.log("skip  the before half was NOT photographed: that checkout is not the old bar, so its picture would be the after half twice");
        report.cases.before = { skipped: "the --before checkout is not the bar this half photographs", shape: { named: shape0.named, writes: shape0.writes, pace: shape0.pace } };
        await page.close();
      } else {
        // The old page has no pool and no #stream-writes, so the thing to wait for is its one served rate.
        await settle(page, "the old bar's served rate", () => typeof state !== "undefined" && Boolean(state.stats && state.stats.eps && state.stats.eps.current), { timeoutMs: 45_000 });
        await page.waitForTimeout(700);
        const before0 = await page.evaluate(READ_HEADER);
        report.cases.before = { vw: before0.vw, context: before0.context, state: before0.state, spark: before0.spark, controlsRows: before0.controlsRows, controlsH: before0.controlsH, barH: before0.barH, version: await page.evaluate(() => (document.getElementById("config-line")?.textContent || "").trim()) };
        console.log(JSON.stringify({ version: report.cases.before.version, context: before0.context?.text }, null, 2));
        // 1. ONE RATE, UNNAMED: the number a reader took for model speed, with nothing in the bar saying what it counts.
        ok("the old bar printed one rate and never said what it counts", /\/s over \d+s/.test(before0.context?.text || "") && !/row writes/i.test(before0.context?.text || ""), before0.context?.text || "no line");
        // 2. NO PROVIDER FIGURE AT ALL: the element this landing adds did not exist on that page.
        ok("...and the old bar carried no turn figure", before0.pace === null && before0.writes === null, before0.pace ? before0.pace.text : "neither element exists");
        // 3. THE PICTURES THE PAIR IS READ FROM, at the width the after half is measured at, and at the narrow one.
        await page.locator(".controls").screenshot({ path: path.join(OUT, "00-before-controls-1920.png") });
        for (const w of [1760, 1600, 1440]) {
          await page.setViewportSize({ width: w, height: 1000 });
          await page.waitForTimeout(400);
          const h = await page.evaluate(READ_HEADER);
          report.cases.before[`w${w}`] = { context: h.context, controlsRows: h.controlsRows, controlsWrapped: h.controlsWrapped, barH: h.barH, vw: h.vw };
          ok(`at ${w}px the old line says what it said at 1920`, /\/s over \d+s/.test(h.context?.text || ""), h.context?.text || "no line");
          if (w === 1440) await page.locator(".controls").screenshot({ path: path.join(OUT, "00-before-controls-1440.png") });
        }
        ok("no page errors on the old bar", pageErrors.length === 0, pageErrors.join(" | "));
        report.cases.before.pageErrors = pageErrors;
        await page.close();
      }
    } finally {
      await box0.stop();
    }
  }

  // ---- CASE A: several live runs, then a slow one settles -----------------------------------------------------
  const cardsA = seed();
  const boxA = await sandbox({ name: "moves", cards: cardsA, runs: runsFor(cardsA) });
  try {
    const liveA = await (async () => {
      for (let i = 0; i < 120; i += 1) {
        const body = await (await fetch(`${boxA.panel.base}/api/jobs`)).json();
        const live = (body.jobs || []).filter((j) => ["running", "starting", "waiting"].includes(j.status));
        if (live.length >= 3) return live;
        await new Promise((r) => setTimeout(r, 250));
      }
      return [];
    })();
    ok("the seeded runs are live on the board", liveA.length >= 3, `${liveA.length} live`);

    // THE SAME STORED HEADER CHOICE tools/browser.mjs seeds, so a before/after pair draws the same controls: the
    // panel's Reviews button ships OFF for a fresh profile and a harness that leaves it off photographs a bar with one
    // button fewer than the other half of the pair.
    const context = await browser.newContext({ viewport: { width: 1920, height: 1000 }, deviceScaleFactor: 2 });
    await context.addInitScript(() => {
      try {
        if (localStorage.getItem("wtgui.header.review") === null) localStorage.setItem("wtgui.header.review", "1");
      } catch {
        /* storage refused: the page runs the module's own default */
      }
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    await page.goto(boxA.panel.base, { waitUntil: "domcontentloaded", timeout: 60_000 });
    // WHAT THIS HALF IS OF, printed in the run's own output, and refused by name when the page is not that bar.
    const barA = await readBarShape(page, { label: "bar the landing left (queue row 1391)", version: report.root.version });
    if (!barA) throw new Error("SKIP-CASE");
    // THE HEADER IS READY WHEN THE PANEL HAS SENT ITS FIRST SNAPSHOT, not when the one-second clock has written
    // something: the first tick paints before any snapshot can arrive, so "the box has words" proves nothing (it was
    // "waiting for the panel's pool" and "no changes yet" the first time this harness ran). Both figures are PAINTED
    // into their slots while they are off the bar (the landed bar writes every fact on every tick), so this waits on
    // their words and not on their boxes.
    const readyA = await settle(page, "the panel's first snapshot, with both figures painted into their slots", () => {
      if (typeof state === "undefined") return false;
      const eps = state.stats && state.stats.eps ? state.stats.eps.current : null;
      const writes = (document.getElementById("stream-writes")?.textContent || "").trim();
      const pace = (document.getElementById("stream-pace")?.textContent || "").trim();
      return Boolean(state.turnLatencyPool) && Boolean(eps) && writes.startsWith("row writes ") && pace.length > 0;
    }, { timeoutMs: 45_000 });
    if (!readyA) throw new Error("SKIP-CASE");
    await page.waitForTimeout(700);

    // 0. THE DEFAULT BAR FIRST (queue row 1391): the two figures are OFF it, and the chevron's popover carries the
    // same numbers, because the popover is a projection of the same slots. This is the bar a reader meets, and a
    // capture that skipped it would be photographing a bar nobody is shown.
    const offBar = await page.evaluate(READ_HEADER);
    report.cases.barDefault = { offBar };
    ok("by default neither figure is drawn on the bar", offBar.writes?.hidden === true && offBar.pace?.hidden === true, `rowWrites ${offBar.writes?.hidden ? "off" : "on"} (${offBar.writes?.w}px), turns ${offBar.pace?.hidden ? "off" : "on"} (${offBar.pace?.w}px)`);
    ok("...though both slots are painted while they are off it, so switching one on shows a number", /^row writes \d/.test(offBar.writes?.text || "") && (offBar.pace?.text || "").length > 0, `${offBar.writes?.text} | ${offBar.pace?.text}`);
    const pop = await page.evaluate(() => {
      document.getElementById("btn-top-stats").click();
      const value = (name) => (document.querySelector(`[data-pop-value="${name}"]`)?.textContent || "").trim();
      return { hidden: document.getElementById("topstats-pop").hidden, rowWrites: value("rowWrites"), turns: value("turns"), rows: document.querySelectorAll("[data-pop-stat]").length };
    });
    ok("the chevron's popover prints both figures while they are off the bar", pop.hidden === false && pop.rowWrites === (offBar.writes?.text || "") && pop.turns === (offBar.pace?.text || ""), `${pop.rows} rows; rowWrites “${pop.rowWrites}”, turns “${pop.turns}”`);
    report.cases.barDefault.pop = pop;
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);

    // 1. AND NOW BOTH FIGURES ON THE BAR, through the reader's own setting - the bar this capture is of, measured and
    // photographed at the widths the panel is read at.
    await putFiguresOn(page, barA);
    const drawnA = await settle(page, "both figures drawn on the bar after the two presses", () => {
      const box = (id) => {
        const el = document.getElementById(id);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { w: r.width, hidden: el.hasAttribute("hidden") };
      };
      const w = box("stream-writes");
      const p = box("stream-pace");
      return Boolean(w && p) && !w.hidden && !p.hidden && w.w > 0 && p.w > 0;
    }, { timeoutMs: 15_000 });
    if (!drawnA) throw new Error("SKIP-CASE");

    const before = await page.evaluate(READ_HEADER);
    report.cases.moves = { before };
    console.log(JSON.stringify({ writes: before.writes?.text, pace: before.pace?.text, pool: before.pool }, null, 2));

    // 1. THE PANEL'S OWN NUMBER, SAID IN THOSE WORDS, WITH ITS WINDOW.
    ok("the panel's chip names row writes in the chip itself", /^row writes \d+(\.\d)?\/s over \d+s$/.test(before.writes?.text || ""), before.writes?.text || "no chip");
    ok("...and its hover says the counter is the panel's own store writes", /THIS PANEL's own store writes/.test(before.writes?.title || ""));
    // 2. THE PROVIDER'S NUMBER, WITH THE COUNT IT RESTS ON. The DOM is compared with the page's OWN rendering of the
    // pool the panel served - no formatter is re-implemented here, so this half proves the drawing and the unit test
    // (test/eps-spark.test.js) proves the words.
    const readDrawn = () =>
      page.evaluate(() => ({
        dom: (document.getElementById("stream-pace")?.textContent || "").trim(),
        fromPool: typeof turnPoolText === "function" && typeof state !== "undefined" ? turnPoolText(state.turnLatencyPool) : "",
        pool: typeof state !== "undefined" ? state.turnLatencyPool : null,
      }));
    const drawnBefore = await readDrawn();
    const served = before.pool || {};
    ok("the turn figure is drawn from the served pool", drawnBefore.dom === drawnBefore.fromPool && drawnBefore.dom.length > 0, drawnBefore.dom || "no figure");
    ok("...and names the turns it rests on", /\(\d+ gaps, \d+ turns\)$/.test(before.pace?.text || ""), before.pace?.text || "");
    ok("...with a hover that says which figure it is", /the provider's own pace, not the panel's activity/.test(before.pace?.title || ""));
    // ...and the panel's own line is actually SHOWN beside its number (an SVG element has no `hidden` property, and
    // the painter's assignment to one kept this drawing off the page until this row's screenshot caught it).
    ok("the row-write line is shown beside its number", before.spark?.hidden === false, before.spark ? `${before.spark.w}x${before.spark.clientW}` : "no svg");
    // 3. NEITHER FIGURE IS CUT, AND BOTH STAY ON THE CHIP ROW.
    // What "wrapping" means here: the two numbers must stay on the line the other chips are on. The BUTTONS spilling to
    // a second line below 1500px is the header's own long-standing behaviour with ten controls in it, and it is reported
    // (not failed) so the record says where the bar is tight rather than pretending it is not.
    for (const w of [1920, 1760, 1600, 1440]) {
      await page.setViewportSize({ width: w, height: 1000 });
      await page.waitForTimeout(400);
      const h = await page.evaluate(READ_HEADER);
      ok(`at ${w}px the row-write chip is not clipped`, h.writes && !h.writes.clipped, `${h.writes?.scrollW}/${h.writes?.clientW}`);
      ok(`at ${w}px the turn figure is not clipped`, h.pace && !h.pace.clipped, `${h.pace?.scrollW}/${h.pace?.clientW}`);
      const sameRow = h.writes && h.pace && h.context && Math.abs(h.writes.y - h.context.y) <= 6 && Math.abs(h.pace.y - h.context.y) <= 6;
      ok(`at ${w}px both figures stay on the chip row`, sameRow, `writes y${h.writes?.y}, turns y${h.pace?.y}, context y${h.context?.y}${h.controlsWrapped ? ` (buttons spill: controls ${h.controlsH}px, bar ${h.barH}px)` : ""}`);
      report.cases.moves[`w${w}`] = { writes: h.writes, pace: h.pace, context: h.context, controlsRows: h.controlsRows, controlsWrapped: h.controlsWrapped, barH: h.barH, vw: h.vw };
    }
    await page.setViewportSize({ width: 1920, height: 1000 });
    await page.waitForTimeout(400);
    await page.locator("header.topbar").screenshot({ path: path.join(OUT, "01-header-both-figures-1920.png") });
    await page.locator(".controls").screenshot({ path: path.join(OUT, "02-controls-both-figures-1920.png") });

    // 4. A SLOW TURN COMPLETES: the run is stopped through the panel's own route, and the header must move.
    const stop = await (await fetch(`${boxA.panel.base}/api/jobs/stop`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "pool-slow-1286" }),
    })).text();
    console.log("stop answered", stop.slice(0, 160));
    const moved = await waitFor(async () => {
      const h = await page.evaluate(READ_HEADER);
      return h.pace?.text && h.pace.text !== before.pace.text ? h : null;
    }, { timeoutMs: 30_000, stepMs: 250, what: "the header's turn figure to move" }).catch(() => null);
    const after = moved || (await page.evaluate(READ_HEADER));
    report.cases.moves.after = after;
    console.log(JSON.stringify({ writes: after.writes?.text, pace: after.pace?.text, pool: after.pool }, null, 2));
    ok("the turn figure moved when the slow turn completed", after.pace?.text !== before.pace?.text, `${before.pace?.text} -> ${after.pace?.text}`);
    const drawnAfter = await readDrawn();
    ok("...and the new figure is the pool the panel now serves", drawnAfter.dom === drawnAfter.fromPool && drawnAfter.dom.length > 0, drawnAfter.dom || "");
    ok("...and its count followed the run out of the live set", (after.pool?.turns || 0) === (served.turns || 0) - 1, `${served.turns} -> ${after.pool?.turns}`);
    ok("...while the panel's own chip is still named for row writes", /^row writes /.test(after.writes?.text || ""), after.writes?.text || "");
    await page.waitForTimeout(300);
    await page.locator("header.topbar").screenshot({ path: path.join(OUT, "03-header-after-slow-turn-1920.png") });

    // A RELOAD IS THE CLAIM: both figures come from the payload, so a second page paints them too - and the reader's
    // two presses are kept in this browser, so the bar comes back with both figures still on it.
    await page.reload({ waitUntil: "domcontentloaded" });
    const reloadedReady = await settle(page, "the turn figure painted again after a reload", () => (document.getElementById("stream-pace")?.textContent || "").trim().length > 0, { timeoutMs: 30_000 });
    if (!reloadedReady) throw new Error("SKIP-CASE");
    await page.waitForTimeout(500);
    const reloaded = await page.evaluate(READ_HEADER);
    ok("both figures survive a reload, so they came from the payload", reloaded.pace?.text === after.pace?.text && /^row writes /.test(reloaded.writes?.text || ""), reloaded.pace?.text || "no figure");
    ok("…and the reader's setting survives it, so both are still drawn on the bar", reloaded.writes?.hidden === false && reloaded.pace?.hidden === false, `rowWrites ${reloaded.writes?.hidden ? "off" : "on"}, turns ${reloaded.pace?.hidden ? "off" : "on"}`);
    ok("no page errors", pageErrors.length === 0, pageErrors.join(" | "));
    report.cases.moves.reloaded = reloaded;
    report.cases.moves.pageErrors = pageErrors;
    await page.close();
  } catch (e) {
    // A SKIP-CASE is thrown only AFTER settle() has already printed the FAIL and the sentence naming what it waited
    // for, so the run is red either way; this is what keeps one unmeasurable case from taking the other case with it.
    if (!/SKIP-CASE/.test(String((e && e.message) || e))) throw e;
    console.log("skip  the rest of the landed-bar case was not measured");
  } finally {
    await boxA.stop();
  }

  // ---- CASE B: live runs, and not one gap closed yet -----------------------------------------------------------
  const cardsB = [card({ id: "pool-empty-1286", thread: "wtgui-turn-pool-empty-1286", minutesAgo: 4, runId: "run_pool_empty", gaps: [] })];
  const boxB = await sandbox({ name: "none", cards: cardsB, runs: runsFor(cardsB) });
  try {
    await (async () => {
      for (let i = 0; i < 120; i += 1) {
        const body = await (await fetch(`${boxB.panel.base}/api/jobs`)).json();
        if ((body.jobs || []).some((j) => ["running", "starting", "waiting"].includes(j.status))) return;
        await new Promise((r) => setTimeout(r, 250));
      }
    })();
    const context = await browser.newContext({ viewport: { width: 1920, height: 1000 }, deviceScaleFactor: 2 });
    await context.addInitScript(() => {
      try {
        if (localStorage.getItem("wtgui.header.review") === null) localStorage.setItem("wtgui.header.review", "1");
      } catch {
        /* storage refused */
      }
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));
    await page.goto(boxB.panel.base, { waitUntil: "domcontentloaded", timeout: 60_000 });
    // WHAT THIS HALF IS OF, printed and checked, then the two figures on the bar as the reader would have them.
    const barB = await readBarShape(page, { label: "bar the landing left (queue row 1391), nothing measurable", version: report.root.version });
    if (!barB) throw new Error("SKIP-CASE");
    await putFiguresOn(page, barB);
    // WAIT FOR THE WORDS THE BAR DRAWS FROM THE POOL, NOT FOR ANY TEXT IN THE SLOT: before the first snapshot the slot
    // says "turns: waiting for the panel's pool", which is a non-empty string and satisfies a length check - this case
    // read exactly that cold-boot line and then failed its own assertion by one word. The wait is the page's own
    // rendering of the pool it was served, compared with turnPoolText, the function the tick paints from.
    const readyB = await settle(page, "the bar to print the pool the panel served, once a snapshot had arrived", () => {
      if (typeof state === "undefined" || typeof turnPoolText !== "function" || !state.turnLatencyPool) return false;
      const drawn = (document.getElementById("stream-pace")?.textContent || "").trim();
      return drawn.length > 0 && drawn === String(turnPoolText(state.turnLatencyPool)).trim();
    }, { timeoutMs: 30_000 });
    if (!readyB) throw new Error("SKIP-CASE");
    await page.waitForTimeout(300);
    const none = await page.evaluate(READ_HEADER);
    report.cases.none = none;
    console.log(JSON.stringify({ writes: none.writes?.text, pace: none.pace?.text, pool: none.pool }, null, 2));
    ok("with nothing measurable the header says so in words", none.pace?.text === "turns: no completed turns in the window yet", none.pace?.text || "no text");
    ok("...and prints no zero that reads as fast", !/\b0m?s\b|\b0\.0\b/.test(none.pace?.text || ""), none.pace?.text || "");
    ok("...and is still not clipped", none.pace && !none.pace.clipped, `${none.pace?.scrollW}/${none.pace?.clientW}`);
    await page.locator("header.topbar").screenshot({ path: path.join(OUT, "04-header-no-turns-1920.png") });
    ok("no page errors in the empty case", pageErrors.length === 0, pageErrors.join(" | "));
    report.cases.none.pageErrors = pageErrors;
    await page.close();
  } catch (e) {
    if (!/SKIP-CASE/.test(String((e && e.message) || e))) throw e;
    console.log("skip  the rest of the no-turns case was not measured");
  } finally {
    await boxB.stop();
  }
} finally {
  await browser.close();
}

if (JSON_OUT) {
  mkdirSync(path.dirname(path.resolve(JSON_OUT)), { recursive: true });
  writeFileSync(path.resolve(JSON_OUT), `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`wrote ${path.resolve(JSON_OUT)}`);
}
console.log(failures ? `${failures} FAILED` : "0 failed");
process.exit(failures ? 1 : 0);
