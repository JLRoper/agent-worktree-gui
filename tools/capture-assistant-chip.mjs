// tools/capture-assistant-chip.mjs - the photograph the assistant-chip row (1171) is proved by: one card on the real
// page, drawn from the panel's own job store, with a sweep chip, a watch chip, the seat chip a TO delivery now
// records, and a turn the reader typed beside them.
//
//   node tools/capture-assistant-chip.mjs                       # docs/assets/assistant-chip/*.png
//   node tools/capture-assistant-chip.mjs --out <dir>           # anywhere else
//   node tools/capture-assistant-chip.mjs --json <file>         # the chip markup and words, for a report to cite
//
// WHY IT IS A FIXTURE STORE AND NOT A LIVE CARD. The claim is that the chip is DRAWN FROM THE STORE - a reload must not
// take it away, because it was never a page mark. So the four turns are written into a sandbox panel's jobs.json BEFORE
// it boots, and the picture is taken of the page that read them back: nothing is drawn client-side, nothing is pasted
// into the DOM, and the chip in the picture is the one public/turns.js `turnHead` builds from `turn.origin`.
//
// The four turns are the four origins the row names. The delivered turn carries the old "From Assistant #2," opener
// in its STORED prompt on purpose: the store keeps every word, and the HEAD retires the one leading preamble in the
// renderer (queue row 1204), so the picture shows the chip alone where the prose used to repeat it.
//
//   turn 1  a queue sweep   `assistant-wake` with the "[queuesweep]" bracket   -> "sweep", the purple box
//   turn 2  a watch         `assistant-wake` with the "[watch]" bracket        -> "watch", the same box
//   turn 3  a DELIVERY      `assistant-to` from assistant-2                    -> "assistant #2", the same box
//   turn 4  a reader turn   `assistant-reply` by "reader"                      -> no chip at all
//
// It asserts the shape of what it photographed (one chip per delivered turn, the seat's word, the base box and no
// watchdog grey) and exits 2 when there is no Playwright on the machine, so "not photographed" can never read as green.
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
const OUT = captureDir("assistant-chip", "docs/assets/assistant-chip");
const JSON_OUT = opt("--json", "");
mkdirSync(OUT, { recursive: true });

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-NOT-RUN  the assistant chip was not photographed.");
  console.log("  re-run with a Playwright install, e.g. PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/capture-assistant-chip.mjs");
  process.exit(2);
}

const THREAD = "wtgui-assistant-chip-proof-3f9a";
const now = Date.now();
const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();

// The store's own record shape, read off ~/.wag/state/jobs.json: a turn is a job, the origin record is what the head
// draws from, and `lines` is the prose the card's console shows.
const job = (turn, minutesAgo, prompt, origin) => ({
  id: `chip${turn}0a1b`,
  thread: THREAD,
  turn,
  reply: turn > 1,
  existing: false,
  assistant: false,
  prompt,
  status: "done",
  exitCode: 0,
  model: "deepseek/deepseek-v4.1-flash-1214",
  budget: 900,
  startedAt: at(minutesAgo + 1),
  endedAt: at(minutesAgo),
  origin,
  lines: [
    { kind: "text", text: "Read the row, checked the tree, and reported what moved.", at: now - minutesAgo * 60_000 + 1000 },
  ],
});

const jobs = [
  job(1, 30, "[queuesweep] #1163 to #1168 read for the wave rule", {
    kind: "assistant-wake",
    event: false,
    reason: "[queuesweep] #1163 to #1168 read for the wave rule",
    alerts: [],
  }),
  job(2, 20, "[watch] watch finished: spawned: Read the reports", {
    kind: "assistant-wake",
    event: true,
    reason: "[watch] watch finished: spawned: Read the reports",
    alerts: [],
  }),
  // THE TURN THE ROW IS ABOUT: delivered by another seat. Its prompt carries the sender's own opener, word for word
  // (the measured live body, job c5ec000a): the STORE keeps it, and the HEAD draws it without the preamble because the
  // chip already names the seat (queue row 1204).
  job(
    3,
    10,
    "From Assistant #2, on the reader's ask: the waveId rule for new queue items. Every new queue row an assistant files names its waveId at filing time.",
    { kind: "assistant-to", from: "assistant-2", name: "Assistant #2", id: "assistant-2", thread: "panel-assistant-2-r3" },
  ),
  job(4, 2, "agent-worktree-gui agent thread turn display update. this \"From Assistant #2\" should be just a purple chip", {
    kind: "assistant-reply",
    by: "reader",
    autonomy: "auto-safe",
  }),
];

const dir = mkdtempSync(path.join(process.cwd(), ".shots-assistant-chip-"));
writeFileSync(path.join(dir, "logs-jobs.json"), `${JSON.stringify({ version: 1, savedAt: new Date().toISOString(), jobs })}\n`, "utf8");
mkdirSync(path.join(dir, "logs"), { recursive: true });
writeFileSync(path.join(dir, "logs", "jobs.json"), `${JSON.stringify({ version: 1, savedAt: new Date().toISOString(), jobs })}\n`, "utf8");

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
  // The Agents pane ships collapsed; the reader opens it with its own head. Clicking is what a reader does, and the
  // screenshot is then of the pane in its ordinary state rather than of one this script restyled.
  await page.waitForSelector("#agents .project-head", { timeout: 30_000 });
  // The Agents pane collapses itself again on every load (its state is the reader's, kept in storage), so it is opened
  // the way the reader opens it both times: a press on its own head.
  const openAgents = async () => {
    if (await page.locator("#agents").evaluate((el) => el.classList.contains("fixed-collapsed"))) {
      await page.click("#agents .project-head");
      await page.waitForTimeout(150);
    }
  };
  const card = `.job[data-thread="${THREAD}"]`;
  await openAgents();
  await page.waitForSelector(card, { timeout: 30_000 });
  await waitFor(async () => (await page.locator(`${card} .turn-head`).count()) === 4, { what: "four turn heads", timeoutMs: 30_000 });
  await page.waitForTimeout(400);

  // Read the four heads back off the page: the markup, the words, and the box each chip wears.
  const heads = await page.$$eval(`${card} .turn-head`, (els) =>
    els.map((el) => {
      const chip = el.querySelector(".turn-origin");
      return {
        text: el.querySelector(".turn-text")?.textContent?.trim() || "",
        chipWord: chip?.textContent?.trim() || "",
        chipClass: chip?.className || "",
        chipKind: chip?.getAttribute("data-origin-kind") || "",
        chipTitle: chip?.getAttribute("title") || "",
        chipCount: el.querySelectorAll(".turn-origin").length,
        promptInline: el.querySelector(".turn-prompt-inline")?.textContent?.trim() || "",
      };
    }),
  );
  console.log(JSON.stringify(heads, null, 2));

  ok("the page drew the card from the store", heads.length === 4, `${heads.length} turn heads`);
  ok("the sweep turn wears its chip", heads[0]?.chipWord === "sweep" && heads[0]?.chipKind === "assistant-wake");
  ok("the watch turn wears its chip", heads[1]?.chipWord === "watch" && heads[1]?.chipKind === "assistant-wake");
  ok("the delivered turn wears the seat", heads[2]?.chipWord === "assistant #2", heads[2]?.chipWord || "no chip");
  ok("...in the base purple box, not the watchdog's grey", heads[2]?.chipClass === "turn-origin mono" && !/is-watchdog/.test(heads[2]?.chipClass || ""), heads[2]?.chipClass || "");
  ok("...recorded as the assistant-to kind", heads[2]?.chipKind === "assistant-to");
  ok("...exactly one chip", heads[2]?.chipCount === 1);
  ok("the reader's turn stays bare", heads[3]?.chipWord === "" && heads[3]?.chipCount === 0);
  // ROW 1204: the chip names the seat, so the head's line loses ONE leading preamble - and a reader's own words that
  // mention the phrase later keep every one of them.
  ok(
    "the delivered turn's head retires the leading preamble",
    heads[2]?.promptInline === "on the reader's ask: the waveId rule for new queue items. Every new queue row an assistant files names its waveId at filing time.",
    heads[2]?.promptInline || "no prompt line",
  );
  ok("a reader's mention later in the body is never stripped", /From Assistant #2/.test(heads[3]?.promptInline || ""), heads[3]?.promptInline || "no prompt line");
  ok("the sweep chip and the seat chip are the same row", /^turn-origin mono$/.test(heads[0]?.chipClass || "") && heads[0]?.chipClass === heads[2]?.chipClass);

  // THE CARD, then each head on its own at 2x, so the report can show the chip beside a sweep chip at a readable size.
  const cardBox = page.locator(card);
  await cardBox.screenshot({ path: path.join(OUT, "card.png") });
  await page.locator(card).screenshot({ path: path.join(OUT, "four-turns.png") });
  const headsLoc = page.locator(`${card} .turn-head`);
  for (const [i, name] of [[0, "turn-sweep"], [1, "turn-watch"], [2, "turn-delivery"], [3, "turn-reader"]]) {
    await headsLoc.nth(i).screenshot({ path: path.join(OUT, `${name}.png`) });
  }
  // A RELOAD IS THE CLAIM: the chip is in the store, so the second page paints it too. Nothing else changes.
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector("#agents .project-head", { timeout: 30_000 });
  await openAgents();
  await page.waitForSelector(card, { timeout: 30_000 });
  await waitFor(async () => (await page.locator(`${card} .turn-head`).count()) === 4, { what: "four turn heads after a reload", timeoutMs: 30_000 });
  const reloaded = await page.$$eval(`${card} .turn-origin`, (els) => els.map((el) => `${el.textContent.trim()}|${el.className}`));
  console.log(JSON.stringify(reloaded));
  ok("the chip survives a reload", reloaded.length === 3 && reloaded[2] === "assistant #2|turn-origin mono", reloaded.join(" , "));
  await page.locator(`${card} .turn-head`).nth(2).screenshot({ path: path.join(OUT, "turn-delivery-after-reload.png") });
  ok("no page errors", pageErrors.length === 0, pageErrors.join(" | "));

  if (JSON_OUT) {
    mkdirSync(path.dirname(path.resolve(JSON_OUT)), { recursive: true });
    writeFileSync(
      path.resolve(JSON_OUT),
      `${JSON.stringify({ thread: THREAD, panel: panel.base, heads, reloaded, pageErrors }, null, 2)}\n`,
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
