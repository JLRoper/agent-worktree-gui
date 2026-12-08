// test/e2e/gateway-profile-chip.spec.mjs - the profile chip on the ROW and on the JOB CARD, driven in a real browser.
//
// WHAT THIS IS. Queue row 1027's second half: every job records the profile and the base that served it, and the two
// surfaces the reader reads a run on - the queue row's agent line (public/board/queue-row.js `queueGatewayChip`) and
// the job card's head plus each turn's head (public/turns.js `gatewayProfileChipHtml`) - name that profile. A run on a
// second Hermes profile is otherwise indistinguishable from a default one: same card, same status, same tree.
//
//   RUN   node --test --test-reporter=spec test/e2e/gateway-profile-chip.spec.mjs
//         npm run test:e2e:gateway-profile-chip
//
//         GATEWAY_PROFILE_SHOTS=<dir>   where the screenshot goes (default: <tmp>/wtgui-gateway-profile-shots)
//
// THE PANEL IS ITS OWN, AND IT IS NOT 7331. A throwaway server.js from THIS checkout (tools/panel-testkit.mjs), a spare
// port, its own job store and its own queue, a dead apiServer and the board assistant off so no gateway is called.
//
// THE FIXTURE is one card with three turns and three queue rows, arranged so every answer has a wrong answer beside it:
//
//   turn 1  refused   gateway {profile: "no-such-profile", base: null, refused: {404 profile_unknown}}  -> chip says
//                     "profile no-such-profile refused", with the gateway's own code on the node, and its title says
//                     the run was NOT sent to the default profile
//   turn 2  default   gateway {profile: "default", base: <listener>}                                    -> NO chip: the
//                     panel default on every card would be the default repeated as if the reader had chosen it
//   turn 3  named     gateway {profile: "intelligent-automation", base: <listener>/p/intelligent-automation} -> chip
//                     names the profile, and the CARD HEAD draws it too because the newest turn is this one
//
//   row #21 (turn 3's thread) named / #22 (turn 1's thread) refused / #23 (a default-profile thread) no chip
//
// THE CLAIMS: the profile is named where the reader looks (the card head and the turn that ran it), the refused run
// reads refused-by-name and never as a default one, a default run draws nothing, and neither surface logs an error.
// A FAILING CASE IS A FAILURE, NOT A TEST TO RE-AIM.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { attachPageCollectors, loadPlaywright } from "../../tools/browser.mjs";
import { freePort, startPanel } from "../../tools/panel-testkit.mjs";

const LIVE_PORT = 7331;
const PW = loadPlaywright();
const SKIP = PW ? null : "BROWSER-HALF-NOT-RUN: no Playwright install found (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)";
const it = (name, fn) => (PW ? test(name, fn) : test(name, { skip: SKIP }, () => {}));

const LISTENER = "http://127.0.0.1:8642";
const PROFILED = "intelligent-automation";
const PROFILE_BASE = `${LISTENER}/p/${PROFILED}`;
const REFUSED_NAME = "no-such-profile";
const THREAD = "panel-assistant";
const NAMED_THREAD = "wtgui-chip-named-aaaaaa";
const REFUSED_THREAD = "wtgui-chip-refused-bbbbbb";
const DEFAULT_THREAD = "wtgui-chip-default-cccccc";
const at = (ms) => new Date(ms).toISOString();

let panel = null;
let browser = null;
let page = null;
let pageErrors = [];
let consoleErrors = [];
let shots = null;
let store = null;

function card() {
  if (!page) return null;
  return page.evaluate((thread) => {
    const job = [...document.querySelectorAll(".job")].find((el) => el.dataset.thread === thread);
    if (!job) return { missing: `no card for ${thread}` };
    const head = job.querySelector(":scope > .job-head");
    const read = (el) =>
      el
        ? {
            text: (el.textContent || "").replace(/\s+/g, " ").trim(),
            profile: el.dataset.gatewayProfile || null,
            base: el.dataset.gatewayBase || null,
            refused: el.dataset.gatewayRefused || null,
            title: el.getAttribute("title") || "",
          }
        : null;
    const turns = [...job.querySelectorAll(".job-body > .turn")].map((t) => ({
      turn: t.dataset.turn || null,
      chip: read(t.querySelector(".turn-head .gateway-chip")),
    }));
    return { headChip: read(head.querySelector(":scope > .gateway-chip")), turns, chips: job.querySelectorAll(".gateway-chip").length };
  }, THREAD);
}

function rows() {
  return page.evaluate(() => {
    const out = {};
    for (const el of document.querySelectorAll("#as-queue .as-task")) {
      const id = el.dataset.asQrow;
      const chip = el.querySelector(".as-task-agent .as-task-profile");
      out[id] = chip
        ? {
            text: (chip.textContent || "").replace(/\s+/g, " ").trim(),
            profile: chip.dataset.asQprofile || null,
            base: chip.dataset.asQprofileBase || null,
            refused: chip.dataset.asQrefused || null,
            title: chip.getAttribute("title") || "",
            colour: getComputedStyle(chip).color,
          }
        : null;
    }
    return out;
  });
}

async function openQueue() {
  const open = await page.evaluate(() => {
    const queue = document.getElementById("as-queue");
    return Boolean(queue) && !queue.classList.contains("hidden");
  });
  if (!open) {
    await page.waitForSelector('#as-subtabs [data-as-subtab="queue"]', { state: "visible", timeout: 15_000 });
    await page.click('#as-subtabs [data-as-subtab="queue"]');
  }
  await page.waitForFunction(() => document.querySelectorAll("#as-queue .as-task").length >= 3, null, { timeout: 20_000, polling: 100 });
}

before(async () => {
  if (!PW) return;
  store = mkdtempSync(path.join(os.tmpdir(), "wtgui-gateway-profile-"));
  mkdirSync(path.join(store, "logs", "assistants", "assistant-1"), { recursive: true });
  const now = Date.now();
  const turn = (n, gateway, first) => ({
    id: `gwchip00${n}`,
    thread: THREAD,
    turn: n,
    prompt: `fixture turn ${n}`,
    status: "done",
    exitCode: 0,
    startedAt: at(now - (4 - n) * 300_000),
    endedAt: at(now - (4 - n) * 300_000 + 20_000),
    durationMs: 20_000,
    model: "test-model",
    finalMessage: `turn ${n} finished`,
    cwd: store,
    ownerPath: store,
    gateway,
    lines: [{ kind: "out", text: `turn ${n} said its piece`, lid: n, at: now - (4 - n) * 300_000 + 5_000 }],
  });
  const jobs = [
    turn(1, { profile: REFUSED_NAME, base: null, refused: { status: 404, code: "profile_unknown", message: `gateway profile "${REFUSED_NAME}" is not served by the gateway` } }, true),
    turn(2, { profile: "default", base: LISTENER, refused: null }),
    turn(3, { profile: PROFILED, base: PROFILE_BASE, refused: null }),
    // A plain default run whose thread a queue row points at, so the row proves the absence a default run draws.
    { id: "gwchip009", thread: DEFAULT_THREAD, turn: 1, prompt: "default run", status: "done", exitCode: 0, startedAt: at(now - 60_000), endedAt: at(now), finalMessage: "done", cwd: store, ownerPath: store, lines: [], gateway: { profile: "default", base: LISTENER, refused: null } },
    { id: "gwchip00a", thread: NAMED_THREAD, turn: 1, prompt: "named run", status: "done", exitCode: 0, startedAt: at(now - 50_000), endedAt: at(now), finalMessage: "done", cwd: store, ownerPath: store, lines: [], gateway: { profile: PROFILED, base: PROFILE_BASE, refused: null } },
    { id: "gwchip00b", thread: REFUSED_THREAD, turn: 1, prompt: "refused run", status: "failed", exitCode: null, errorKind: "refused", errorCode: "profile_refused", error: `gateway profile "${REFUSED_NAME}" is not served by the gateway`, startedAt: at(now - 40_000), endedAt: at(now - 39_000), cwd: store, ownerPath: store, lines: [], gateway: { profile: REFUSED_NAME, base: null, refused: { status: 404, code: "profile_unknown", message: `gateway profile "${REFUSED_NAME}" is not served by the gateway` } } },
  ];
  writeFileSync(path.join(store, "logs", "jobs.json"), JSON.stringify({ savedAt: at(now), jobs }, null, 1), "utf8");
  const queue = {
    version: 3,
    nextId: 24,
    tasks: [
      { id: 21, title: "served by a named profile", state: "done", thread: NAMED_THREAD, threads: [NAMED_THREAD], files: [] },
      { id: 22, title: "refused by name", state: "done", thread: REFUSED_THREAD, threads: [REFUSED_THREAD], files: [] },
      { id: 23, title: "served by the default profile", state: "done", thread: DEFAULT_THREAD, threads: [DEFAULT_THREAD], files: [] },
    ],
  };
  writeFileSync(path.join(store, "logs", "assistants", "assistant-1", "queue.json"), JSON.stringify(queue, null, 1), "utf8");

  shots = path.resolve(process.env.GATEWAY_PROFILE_SHOTS || path.join(os.tmpdir(), "wtgui-gateway-profile-shots"));
  mkdirSync(shots, { recursive: true });

  const port = await freePort();
  assert.notEqual(port, LIVE_PORT, "the OS handed out the reader's own port - refusing to boot over a live panel");
  panel = await startPanel({
    dir: store,
    port,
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
  console.log(`      gateway-profile spec: panel ${panel.base} (store ${store}), shots ${shots}`);

  browser = await PW.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(() => {
    try {
      localStorage.setItem("wm.assistantOpen", "1");
      localStorage.removeItem("wtgui.zoom");
    } catch {
      /* a browser with storage off still draws the rail on its own default */
    }
  });
  page = await context.newPage();
  page.setDefaultTimeout(20_000);
  ({ pageErrors, consoleErrors } = attachPageCollectors(page));
  await page.goto(panel.base, { waitUntil: "domcontentloaded" });
  await page.waitForFunction((t) => [...document.querySelectorAll(".job")].some((el) => el.dataset.thread === t), THREAD, { timeout: 45_000 });
});

after(async () => {
  if (browser) await browser.close().catch(() => {});
  if (panel) await panel.stop().catch(() => {});
});

it("the card head names the profile that served its newest turn", async () => {
  const seen = await card();
  assert.ok(!seen.missing, seen.missing);
  assert.ok(seen.headChip, "the head carries the chip the newest turn's run is served by");
  assert.equal(seen.headChip.text, `profile ${PROFILED}`);
  assert.equal(seen.headChip.profile, PROFILED);
  assert.equal(seen.headChip.base, PROFILE_BASE);
  assert.equal(seen.headChip.refused, null);
  assert.match(seen.headChip.title, new RegExp(PROFILE_BASE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), "the title names the base the run was posted to");
});

it("each turn's own head names the profile that served THAT turn, and a refusal says refused", async () => {
  const seen = await card();
  assert.equal(seen.turns.length, 3, `three turns drawn (saw ${seen.turns.length})`);
  // The rows carry the TURN RECORD'S id (data-turn), not its ordinal, so the fixture's ids are the keys here.
  const byTurn = new Map(seen.turns.map((t) => [String(t.turn), t.chip]));
  const refused = byTurn.get("gwchip001");
  assert.ok(refused, "turn 1 wears the refused chip");
  assert.equal(refused.text, `refused ${REFUSED_NAME}`);
  assert.equal(refused.profile, REFUSED_NAME, "the profile it was refused FOR is named, not the default");
  assert.equal(refused.refused, "profile_unknown", "the gateway's own code is on the node");
  assert.match(refused.title, /NOT sent to the default profile/, "the title says the run was never moved to the default");
  assert.equal(byTurn.get("gwchip002"), null, "a default-profile turn draws no chip - the default is not repeated as a choice");
  const named = byTurn.get("gwchip003");
  assert.ok(named, "turn 3 wears the named chip");
  assert.equal(named.text, `profile ${PROFILED}`);
  assert.equal(named.base, PROFILE_BASE);
});

it("the queue row's agent line names its own run's profile, and the refused row reads refused by name", async () => {
  await openQueue();
  const seen = await rows();
  assert.ok(seen["21"], "row #21 carries a chip");
  assert.equal(seen["21"].text, `profile ${PROFILED}`);
  assert.equal(seen["21"].profile, PROFILED);
  assert.equal(seen["21"].base, PROFILE_BASE);
  assert.ok(seen["22"], "row #22 carries a chip");
  assert.equal(seen["22"].text, `refused ${REFUSED_NAME}`);
  assert.equal(seen["22"].refused, "profile_unknown");
  assert.match(seen["22"].title, /NOT sent to the default profile/);
  assert.equal(seen["23"], null, "a default-profile run's row draws no chip");
  // The refused chip is the one red state on the line; the served one is the run id's blue.
  const parse = (c) => (String(c).match(/\d+/g) || []).slice(0, 3).map(Number);
  const [r1, g1, b1] = parse(seen["22"].colour);
  const [r3, g3, b3] = parse(seen["21"].colour);
  assert.ok(r1 > g1 && r1 > b1, `the refused chip is red (${seen["22"].colour})`);
  assert.ok(b3 >= r3 && b3 >= g3, `the served chip is the cool blue (${seen["21"].colour})`);
});

it("the run left no page or console error behind", async () => {
  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(" | ")}`);
  assert.deepEqual(consoleErrors, [], `console errors: ${consoleErrors.join(" | ")}`);
});

it("screenshots of the card head, the turn heads and the queue rows", async () => {
  const { statSync } = await import("node:fs");
  // The card's own surface first: the head chip and the three turn heads (one refused, one bare, one named).
  await page.click('#as-subtabs [data-as-subtab="chat"]');
  await page.waitForSelector(".job[data-thread=\"panel-assistant\"] .turn-head .gateway-chip", { timeout: 15_000 });
  const cardShot = path.join(shots, "gateway-profile-card.png");
  await page.screenshot({ path: cardShot, fullPage: false });
  assert.ok(statSync(cardShot).size > 5000, `the card screenshot has pixels (${cardShot})`);
  // …then the queue's, where the agent line carries the same words.
  await openQueue();
  const rowShot = path.join(shots, "gateway-profile-rows.png");
  await page.screenshot({ path: rowShot, fullPage: false });
  assert.ok(statSync(rowShot).size > 5000, `the row screenshot has pixels (${rowShot})`);
  console.log(`      shots: ${cardShot} | ${rowShot}`);
});
