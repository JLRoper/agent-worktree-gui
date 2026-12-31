// tools/capture-latency-chip.mjs - the photograph the turn-cadence chip (queue row 1258) is proved by: four cards on
// the real page, drawn from the panel's own job store, one per state the chip can be in.
//
//   node tools/capture-latency-chip.mjs                       # docs/assets/latency-chip/*.png
//   node tools/capture-latency-chip.mjs --out <dir>            # anywhere else
//   node tools/capture-latency-chip.mjs --json <file>          # the chip markup and words, for a report to cite
//
// WHY IT IS A FIXTURE STORE AND NOT A HAND-BUILT PAGE. The claim is that the figures ARE DRAWN FROM THE SERVED PAYLOAD:
// /api/jobs carries `turnLatency` (lib/turn-latency.js, queue row 1256) and the card head draws it. So the four cards are
// written into a sandbox panel's jobs.json BEFORE it boots, and the picture is taken of the page that read them back:
// nothing is drawn client-side, nothing is pasted into the DOM, and the chip in the picture is the one
// public/board/conversation.js `latencyChipHtml` builds from the summary the panel served.
//
// THE FOUR STATES, and each is a fact the payload can prove:
//   park      a person holds the run: status `waiting_for_approval`, an approval record, and the live park on the record.
//             It keeps FOUR measured gaps too, so the picture proves the park WINS the line - there is a median to draw
//             and the chip refuses to draw it while a wait is what the six minutes were.
//   figures   enough gaps: `median 13s · p95 16s (4 gaps, 4m10s)`.
//   thin      two gaps: the payload's own "no median or p95 yet" sentence, and no number at all.
//   none      no gap closed yet: no chip whatsoever, which is the one thing the row asked for in place of a zero.
//
// THE LIVE PARK IS SEEDED ON PURPOSE. `parkOpen` is the live half of the measurement and is deliberately NOT persisted by
// the panel (lib/jobs/persist.js: a clock reading from a dead process would time the panel's downtime as the run's
// silence). A store this harness writes IS the panel's memory while it runs, so the park a real run would hold open is
// written here, exactly as tools/verify-steerable.mjs seeds the approval it drives. The card's status is
// `waiting_for_approval`, which is a LIVE status (public/board-scaffold.js LIVE_STATUS), so the panel draws the head it
// draws for a parked run: the running pill, the approval line, and this chip.
//
// It asserts the shape of what it photographed and exits 2 when there is no Playwright on the machine, so "not
// photographed" can never read as green.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadPlaywright } from "./browser.mjs";
import { startPanel, waitFor } from "./panel-testkit.mjs";
import { captureDir } from "./capture-dir.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const OUT = captureDir("latency-chip", "docs/assets/latency-chip");
const JSON_OUT = opt("--json", "");
mkdirSync(OUT, { recursive: true });

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-NOT-RUN  the turn-cadence chip was not photographed.");
  console.log("  re-run with a Playwright install, e.g. PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/capture-latency-chip.mjs");
  process.exit(2);
}

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const at = (minutesAgo) => iso(now - minutesAgo * 60_000);

// A gap record is exactly what lib/turn-latency.js noteToolCall writes: the result's instant, the next call's, the
// interval, the part of it a park held, and the kind that decides which side it counts on.
const gap = (fromMs, toMs) => ({ from: iso(now + fromMs), at: iso(now + toMs), ms: toMs - fromMs, waitMs: 0, kind: "thinking" });
// Four gaps of 10, 12, 14 and 16 s, spread over a 4m10s stretch because each call between them took time of its own:
// median 13s, p95 16s, over the window from the first gap's start to the last gap's end.
const CADENCE = [gap(-250_000, -240_000), gap(-190_000, -178_000), gap(-130_000, -116_000), gap(-16_000, 0)];
const TWO_GAPS = CADENCE.slice(0, 2);

const card = ({ id, thread, minutesAgo, status, turnLatency, approval = null }) => ({
  id,
  thread,
  turn: 1,
  prompt: `the cadence chip proof: ${id}`,
  displayPrompt: `the cadence chip proof: ${id}`,
  // No cwd and no owner: the card belongs to the unattached list, which draws every card the same way.
  cwd: null,
  worktree: false,
  worktreePath: null,
  projectPath: null,
  ownerPath: null,
  branch: null,
  runId: null,
  status,
  exitCode: null,
  startedAt: at(minutesAgo),
  endedAt: status === "done" ? at(minutesAgo - 1) : null,
  model: "deepseek/deepseek-v4.1-flash-1214",
  lines: [{ kind: "text", lid: 1, at: now - minutesAgo * 60_000 + 900, text: "Read the row, checked the tree, and reported what moved." }],
  artifacts: [],
  attachments: [],
  subagents: [],
  ...(approval ? { approval } : {}),
  ...turnLatency,
});

const cards = [
  card({
    id: "cadence-park-1258",
    thread: "wtgui-latency-chip-park-1258",
    minutesAgo: 8,
    // A LIVE status that load() leaves alone (public/board-scaffold.js LIVE_STATUS), so the picture is of a card the
    // panel reads as running and parked rather than of one it wrote off on the way in.
    status: "waiting_for_approval",
    approval: {
      requestId: "req_latency_chip_park",
      command: "rm -rf build && npm run land:pr",
      choices: ["once", "deny"],
      timeoutSeconds: 600,
      at: at(6),
      deadline: now + 240_000,
    },
    turnLatency: { gapRecords: CADENCE, parkWaits: [], parkOpen: { kind: "approval", from: now - 6 * 60_000 } },
  }),
  card({
    id: "cadence-figures-1258",
    thread: "wtgui-latency-chip-figures-1258",
    minutesAgo: 20,
    status: "done",
    turnLatency: { gapRecords: CADENCE, parkWaits: [] },
  }),
  card({
    id: "cadence-thin-1258",
    thread: "wtgui-latency-chip-thin-1258",
    minutesAgo: 32,
    status: "done",
    turnLatency: { gapRecords: TWO_GAPS, parkWaits: [] },
  }),
  card({
    id: "cadence-none-1258",
    thread: "wtgui-latency-chip-none-1258",
    minutesAgo: 44,
    status: "done",
    turnLatency: { gapRecords: [], parkWaits: [] },
  }),
];

const dir = mkdtempSync(path.join(process.cwd(), ".shots-latency-chip-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
writeFileSync(path.join(dir, "logs", "jobs.json"), `${JSON.stringify({ version: 1, savedAt: new Date().toISOString(), jobs: cards })}\n`, "utf8");

const panel = await startPanel({
  dir,
  config: {
    worktreeSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    refreshSeconds: 3600,
    fetchSeconds: 3600,
    threads: 1,
    assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
  },
});
console.log(`panel on ${panel.base}`);

let failures = 0;
const ok = (label, pass, said = "") => {
  console.log(`${pass ? "ok  " : "FAIL"} ${label}${said ? `  ${said}` : ""}`);
  if (!pass) failures += 1;
};

const browser = await pw.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));
  await page.goto(panel.base, { waitUntil: "domcontentloaded" });
  await page.waitForSelector("#agents .project-head", { timeout: 30_000 });
  const openAgents = async () => {
    if (await page.locator("#agents").evaluate((el) => el.classList.contains("fixed-collapsed"))) {
      await page.click("#agents .project-head");
      await page.waitForTimeout(150);
    }
  };
  await openAgents();
  for (const c of cards) await page.waitForSelector(`.job[data-thread="${c.thread}"]`, { timeout: 30_000 });
  // The chips are drawn at paint time, so one settle after the cards appear is enough; the poll then repaints the
  // park's minutes in place, which is the second half of this landing's claim.
  await page.waitForTimeout(600);

  // Read every card's chip off the page: its words, its state field, its class and its hover.
  const read = () =>
    page.$$eval("#agents .job", (els) =>
      els
        .map((el) => {
          const chip = el.querySelector(".job-head [data-latency]");
          return {
            thread: el.getAttribute("data-thread") || "",
            pill: el.querySelector(".job-head .pill")?.textContent?.trim() || "",
            chipText: chip?.textContent?.trim() || "",
            chipState: chip?.getAttribute("data-latency") || "",
            chipKind: chip?.getAttribute("data-latency-kind") || "",
            chipClass: chip?.className || "",
            chipTitle: chip?.getAttribute("title") || "",
          };
        })
        .filter((c) => c.thread.startsWith("wtgui-latency-chip-")),
    );
  const chips = await read();
  console.log(JSON.stringify(chips, null, 2));

  const byThread = (t) => chips.find((c) => c.thread === t) || {};
  const park = byThread("wtgui-latency-chip-park-1258");
  const figures = byThread("wtgui-latency-chip-figures-1258");
  const thin = byThread("wtgui-latency-chip-thin-1258");
  const none = byThread("wtgui-latency-chip-none-1258");

  ok("the page drew all four cards from the store", chips.length === 4, `${chips.length} cards`);
  // 1. THE PARK, IN WORDS, AND NO FIGURE BESIDE IT.
  ok("a parked card says the wait in words", park.chipText === "waiting 6 min on an approval", park.chipText || "no chip");
  ok("...in the park state, for an approval", park.chipState === "park" && park.chipKind === "approval", `${park.chipState}/${park.chipKind}`);
  ok("...and the card reads as running, so this is a live park", park.pill === "running", park.pill || "no pill");
  ok(
    "...and draws no median or p95 beside it, though it has four gaps measured",
    !/median|p95/.test(park.chipText || "") && /kept out of the median and the p95/.test(park.chipTitle || ""),
    park.chipTitle.slice(0, 90),
  );
  // ONE CHIP NAMES THE PARK, not two: the head's older plain "waiting on approval" word is left off while this chip
  // carries the same fact with the duration (see parkedNow in public/board/conversation.js).
  const parkSigs = await page.locator(`.job[data-thread="wtgui-latency-chip-park-1258"] .job-head .sig-approval`).count();
  ok("...and no second amber word repeats the same park beside it", parkSigs === 0, `${parkSigs} sig-approval`);
  // 2. ENOUGH SAMPLES: the two percentiles, the count they rest on and the window they cover.
  ok("a card with enough gaps draws the median and the p95", figures.chipText === "median 13s · p95 16s (4 gaps, 4m10s)", figures.chipText || "no chip");
  ok("...in the figures state", figures.chipState === "figures" && figures.chipClass.includes("is-figures"), figures.chipClass);
  ok(
    "...and its hover names the window, the count and the nearest-rank rule",
    /The window is the 4m10s those gaps cover/.test(figures.chipTitle || "") && /nearest rank over the 4 gaps/.test(figures.chipTitle || ""),
  );
  // 3. UNDER THREE SAMPLES: the payload's own sentence, and never a number.
  ok("a card under three samples draws the no-median sentence", thin.chipText === "2 of 3 samples - no median or p95 yet", thin.chipText || "no chip");
  ok("...in the thin state, and never a zero", thin.chipState === "thin" && !/\d+ms\b|^median|^p95/.test(thin.chipText || ""), thin.chipClass);
  // 4. NO CADENCE AT ALL: nothing at all.
  ok("a card with no gap at all draws no chip", none.chipText === "" && none.chipState === "", none.chipText || "no chip");
  ok("no page errors", pageErrors.length === 0, pageErrors.join(" | "));

  // THE PICTURES: each card on its own at 2x, so the chip is readable beside the pill it sits next to.
  for (const [slug, thread] of [
    ["01-park", "wtgui-latency-chip-park-1258"],
    ["02-figures", "wtgui-latency-chip-figures-1258"],
    ["03-thin", "wtgui-latency-chip-thin-1258"],
    ["04-none", "wtgui-latency-chip-none-1258"],
  ]) {
    const loc = page.locator(`.job[data-thread="${thread}"]`);
    await loc.screenshot({ path: path.join(OUT, `${slug}-card.png`) });
    await loc.locator(".job-head").screenshot({ path: path.join(OUT, `${slug}-head.png`) });
  }
  await page.locator("#agents").screenshot({ path: path.join(OUT, "05-all-four.png") });

  // A RELOAD IS THE CLAIM: the chip is in the served payload, so a second page paints it too. Nothing else changes.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#agents .project-head", { timeout: 30_000 });
  await openAgents();
  await page.waitForSelector(".job[data-thread='wtgui-latency-chip-figures-1258']", { timeout: 30_000 });
  await page.waitForTimeout(400);
  const reloaded = await read();
  const reloadedFigures = reloaded.find((c) => c.thread === "wtgui-latency-chip-figures-1258") || {};
  ok("the figures survive a reload, so they came from the payload and not from a page mark", reloadedFigures.chipText === "median 13s · p95 16s (4 gaps, 4m10s)", reloadedFigures.chipText || "no chip");

  if (JSON_OUT) {
    mkdirSync(path.dirname(path.resolve(JSON_OUT)), { recursive: true });
    writeFileSync(
      path.resolve(JSON_OUT),
      `${JSON.stringify({ panel: panel.base, chips, reloaded, pageErrors, at: new Date().toISOString() }, null, 2)}\n`,
      "utf8",
    );
    console.log(`wrote ${path.resolve(JSON_OUT)}`);
  }
} finally {
  await browser.close();
  await panel.stop?.();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

console.log(failures ? `${failures} FAILED` : "0 failed");
process.exit(failures ? 1 : 0);
