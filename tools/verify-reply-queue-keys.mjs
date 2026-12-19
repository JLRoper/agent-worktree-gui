// The reply box's two chords — Enter holds the reply, Ctrl/Cmd+Enter steers the live turn — proved by driving a
// panel of its own, and a real browser over it, with real keydown events.
//
//   node tools/verify-reply-queue-keys.mjs                       boot a sandbox panel from THIS checkout
//   PANEL_URL=http://127.0.0.1:7331 node tools/verify-reply-queue-keys.mjs    drive a panel already running
//
// A card offers at most one of the two reply buttons: **Steer turn** while a turn is live and the gateway will take a
// steer, **Queue reply** while there is something to wait for (a turn running, or a finished turn whose subagents are
// still out), and **Send reply** when there is neither. Ctrl/Cmd+Enter is the Steer turn button's press ONLY while
// that button is offered (row 1165 put it back, on the button's own path); with no Steer offered it is the newline row
// 934 gave it. Each keystroke is the button it stands for, and nothing else:
//
//   (1) Enter is the Queue reply button's press: no request, the box empties, the queued entry is on the card with
//       its "sends when the current turn finishes" line, and the button is still the only other control that does it
//   (2) Ctrl/Cmd+Enter with a Steer offered is that button's press: one POST /api/jobs/steer naming the live turn,
//       nothing held, the queued list unchanged, and the pair greyed BEFORE the gateway answers (the POST is held
//       open on purpose for that reading - the press has to land on the first press, which is why it was demoted)
//   (3) a card that offers no Steer button - a finished turn whose subagents are out, or nothing running at all -
//       keeps Ctrl/Cmd+Enter as a newline: nothing held, nothing posted, and Enter is the gesture that holds or sends
//   (4) with no turn running and no subagent out there is nothing to hold and nothing to steer: Enter sends, and
//       Ctrl+Enter is a newline (a turn that is live but NOT steerable - parked, past its boundary - draws no Steer
//       button either, and that state is driven by tools/verify-steerable.mjs)
//   (5) Shift+Enter is always a newline, Ctrl+Shift+Enter is a newline and never a gesture, an empty box with the
//       steer offered is the steer's own refusal (never a line), and the add-agent field, the model picker and the
//       settings boxes are untouched
//   (6) the placeholder and both buttons' titles name the gesture each of them owns, in each state
//
// WHAT IS DRIVEN, AND WHAT IS ONLY INSPECTED
//
//   driven     a panel of its own (or PANEL_URL) plus headless Chromium over it, with real key presses
//              (page.keyboard.press -> CDP Input.dispatchKeyEvent), and the page's own fetch stubbed so a
//              "send" or a "steer" is recorded instead of reaching a gateway
//   driven     the three card states, fabricated in the PAGE's own state (state.jobs + renderJobs) so a running
//              turn, a finished turn with subagents out and an idle thread are real renders of the shipped code
//   inspected  that each branch sits behind the `.reply-box` guard, that the chord's newline half is above the
//              press-in-flight guard and its steer half below it, and that each button's click path and its
//              keystroke call the SAME function — read off public/app.js and public/board/replies.js
//
// The browser half needs a Playwright install. Point the script at one with PANEL_PLAYWRIGHT_ROOT (a directory
// holding node_modules/playwright, or the package itself); without one the script says BROWSER-HALF-NOT-RUN and
// exits 2 rather than passing on a half that never ran.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installFakeEventSource, loadPlaywright } from "./browser.mjs";
import { readRepliesModule } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");
const LIVE = String(process.env.PANEL_URL || "").replace(/\/+$/, "");

let failures = 0;
let browserRef = null;
let checks = 0;
const check = (name, got, want) => {
  checks += 1;
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? `: ${JSON.stringify(got)}` : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` — ${extra}` : ""}`);
  }
};
const note = (text) => console.log(`      ${text}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, { timeoutMs = 30_000, stepMs = 300, what = "condition" } = {}) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    let got = false;
    try {
      got = await fn();
    } catch {
      got = false;
    }
    if (got) return true;
    if (Date.now() > until) {
      console.log(`      (timed out after ${timeoutMs}ms waiting for ${what})`);
      return false;
    }
    await sleep(stepMs);
  }
}
const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

// ---- the sandbox panel (skipped entirely when PANEL_URL names a running one) ----------------------
const THREAD = "wtgui-probe-reply-keys-4e71aa";
let dir = null;
let panel = null;
let base = LIVE;
const panelLog = [];

async function startSandbox() {
  dir = mkdtempSync(path.join(tmpdir(), "wtgui-reply-keys-"));
  const scanRoot = path.join(dir, "scan-root");
  const home = path.join(dir, "hermes-home");
  const configDir = path.join(dir, "panel");
  const cwdDir = path.join(dir, "panel-cwd");
  for (const d of [scanRoot, home, configDir, cwdDir, path.join(configDir, "logs")]) mkdirSync(d, { recursive: true });
  const port = await freePort();
  const configPath = path.join(configDir, "config.json");
  writeFileSync(
    configPath,
    `${JSON.stringify(
      {
        port,
        host: "127.0.0.1",
        scanRoots: [scanRoot],
        defaultCwd: cwdDir,
        jobsFile: path.join(configDir, "logs", "jobs.json"),
        assistantFile: path.join(configDir, "logs", "assistant.json"),
        projectsCacheFile: path.join(configDir, "logs", "projects.json"),
        treeNamesFile: path.join(configDir, "logs", "tree-names.json"),
        // Nothing this script drives may reach a gateway: the page's own fetch is stubbed for the writes, and
        // this is the belt to that brace — a probe that resolved a name would buy a real worker.
        apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
        assistant: { enabled: false, seconds: 3600, maxWakesPerHour: 0 },
        refreshSeconds: 3600,
        worktreeSeconds: 3600,
        midSeconds: 3600,
        dormantSeconds: 3600,
        slowSeconds: 3600,
        fetchSeconds: 3600,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  base = `http://127.0.0.1:${port}`;
  panel = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PANEL_CONFIG: configPath, HERMES_HOME: home, PANEL_TOKEN: "" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  panel.stdout.on("data", (d) => panelLog.push(...String(d).split(/\r?\n/).filter(Boolean)));
  panel.stderr.on("data", (d) => panelLog.push(...String(d).split(/\r?\n/).filter(Boolean)));
  const up = await waitFor(async () => (await fetch(`${base}/api/state`)).ok, { timeoutMs: 40_000, what: "the sandbox panel to answer /api/state" });
  if (!up) throw new Error(`the sandbox panel never came up on ${base}\n${panelLog.slice(-15).join("\n")}`);
  return port;
}
async function stopSandbox() {
  if (!panel) return;
  const p = panel;
  panel = null;
  p.kill();
  await waitFor(() => p.exitCode !== null || p.signalCode !== null, { timeoutMs: 10_000, what: "the panel to exit" });
  if (p.exitCode === null && p.signalCode === null && p.pid) {
    try {
      execFileSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } catch {
      /* already gone */
    }
  }
  await sleep(300);
}

// ---- the browser half ----------------------------------------------------------------------------
const cardSel = `.job[data-thread="${THREAD}"]`;
const boxSel = `${cardSel} .reply-box`;
const queueBtnSel = `${cardSel} [data-queue-reply]`;
const steerBtnSel = `${cardSel} [data-steer]`;

async function browserPhase(pw) {
  const pageErrors = [];
  const browser = await pw.chromium.launch({ headless: true });
  browserRef = browser;
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });

  // ---- the page-side probe: a recorded fetch, the three card states, and the box's own readings ----
  // Registered BEFORE the page navigates, and it also replaces EventSource. The page's live stream broadcasts
  // `jobs`, which CLEARS state.jobs — so a card fabricated here could be wiped mid-check by a broadcast that has
  // nothing to do with this test. With no stream and a stubbed fetch, this probe's state.jobs is the only source
  // of cards on the page, and every request the page would otherwise make is recorded instead of sent.
  const realSnapshot = await fetch(`${base}/api/state`).then((r) => r.json());
  await installFakeEventSource(context);
  await context.addInitScript(
    ({ snapshot, thread }) => {
      const realFetch = window.fetch.bind(window);
      const probe = { posts: [], keys: [], snapshot };
      window.__probe = probe;
      // Every keydown the page sees, with its modifiers: what proves a branch was reached by a REAL Ctrl+Enter
      // rather than by a handler that ignores the modifiers.
      document.addEventListener(
        "keydown",
        (e) => {
          probe.keys.push({ key: e.key, ctrl: e.ctrlKey, meta: e.metaKey, shift: e.shiftKey, alt: e.altKey, at: (e.target && e.target.className) || "" });
        },
        true,
      );
      const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      window.fetch = async (url, opts = {}) => {
        const u = String(url);
        const method = String((opts && opts.method) || "GET").toUpperCase();
        if (method !== "POST") {
          // Reads go to the panel, except the snapshot: it carries whatever this probe fabricated, so the page's
          // own safety-net resync cannot drop a card in the middle of a check.
          if (u.includes("/api/state")) return json({ ...probe.snapshot, jobs: [...state.jobs.values()] });
          return realFetch(url, opts);
        }
        const body = opts && opts.body ? JSON.parse(String(opts.body)) : null;
        probe.posts.push({ url: u, body });
        // A steer POST held open on request: the reader's instant is the frame between the keypress and the
        // answer, and the only way to read it is to keep the answer from coming. One hold at a time.
        if (u.includes("/api/jobs/steer") && probe.holdSteerOnce) {
          probe.holdSteerOnce = false;
          probe.holdOpen = true;
          await new Promise((resolve) => {
            probe.releaseSteer = () => {
              probe.holdOpen = false;
              resolve();
            };
          });
        }
        if (u.includes("/api/agents/reply")) {
          return json({
            job: {
              id: `probe-reply-${probe.posts.length}`,
              thread: (body && body.thread) || thread,
              turn: 2,
              prompt: (body && body.text) || "",
              displayPrompt: (body && body.text) || "",
              status: "running",
              startedAt: new Date().toISOString(),
              cwd: null,
              worktree: false,
              lines: [],
              artifacts: [],
              attachments: [],
              subagents: [],
            },
          });
        }
        return json({ ok: true });
      };

      // The three states the brief names. They are the page's own conversation objects, rendered by the shipped
      // renderJobs/conversationHtml — the card is the real thing, not a fixture of the markup.
      const job = (o) => ({
        id: o.id,
        thread,
        turn: o.turn || 1,
        status: o.status,
        prompt: "probe brief — the state under test",
        displayPrompt: "probe brief — the state under test",
        cwd: null,
        worktree: false,
        worktreePath: null,
        projectPath: null,
        ownerPath: null,
        branch: null,
        runId: o.status === "running" ? "run_probe" : null,
        startedAt: new Date(Date.now() - 90_000).toISOString(),
        endedAt: o.status === "running" ? null : new Date(Date.now() - 30_000).toISOString(),
        model: "probe/model",
        // The steer verdict the store's summary carries on every turn (lib/jobs.js `summary()`): the card asks THIS,
        // not the status word, before it draws a Steer turn button. A fabricated summary that omits it is a card
        // that draws no button - which is exactly the "this turn cannot take a steer right now" state.
        steerable: o.status === "running" ? { ok: true, why: null, text: null } : { ok: false, why: "not_running", text: null },
        lines: [],
        artifacts: [],
        attachments: [],
        subagents: o.subagents || [],
      });
      probe.card = (turns) => {
        // A fabricated state starts EMPTY, and the card node goes with it: the box is contenteditable now, and a
        // focused host is restored from its own typing snapshot by the render — faithfully, which would carry the
        // previous state's text into this one.
        document.activeElement?.blur?.();
        state.jobs.clear();
        state.replyQueue.delete(thread);
        state.replyDrafts[thread] = "";
        state.boxModels.delete(`reply:${thread}`);
        document.querySelector(`.job[data-thread="${thread}"]`)?.remove();
        for (const t of turns) state.jobs.set(t.id, job(t));
        renderJobs();
        // A fresh page starts with its project sections FOLDED, and a fabricated card inside a folded section is a
        // real card the reader cannot see: Playwright calls its box "not visible" and no check ever reaches it.
        // `section.project.fixed-collapsed > *:not(.project-head)` is the fold (public/board-table.css), so the
        // fixture opens the section the card landed in before the box is looked up. This is placement, not
        // behaviour: every check below drives the box, its buttons and the real keydown handler.
        document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`)?.closest("section.project")?.classList.remove("fixed-collapsed");
        const box = document.querySelector(`.reply-box[data-reply="${CSS.escape(thread)}"]`);
        if (box) box.focus();
        return Boolean(box);
      };
      probe.queue = () => [...(state.replyQueue.get(thread) || [])].map((q) => q.text);
      probe.boxValue = () => {
        // The panel's own reader, so a chip in the box is the text it swallowed here too — and never `box.value`,
        // which a contenteditable host does not have.
        const box = document.querySelector(`.reply-box[data-reply="${thread}"]`);
        return box ? window.WMApp.board.pasteChips.readBox(box) : null;
      };
      probe.placeholder = () => document.querySelector(`.reply-box[data-reply="${thread}"]`)?.dataset.ph ?? null;
      probe.titles = () => {
        const card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
        const q = card?.querySelector("[data-queue-reply]");
        const s = card?.querySelector("[data-steer]");
        const p = s || card?.querySelector(".btn-reply[data-thread]");
        return { queue: q ? q.title : null, steer: s ? s.title : null, primary: p ? p.title : null, primaryLabel: p ? p.textContent : null };
      };
      probe.ghosts = () => {
        const card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
        return [...(card?.querySelectorAll(".ghost-turn") || [])].map((g) => g.innerText.replace(/\s+/g, " ").trim());
      };
      probe.cardCount = () => document.querySelectorAll(`.job[data-thread="${CSS.escape(thread)}"]`).length;
      // The press-in-flight frame: what the reader sees between the keypress and the gateway's answer.
      probe.setHold = () => {
        probe.holdSteerOnce = true;
      };
      probe.release = () => {
        const r = probe.releaseSteer;
        probe.releaseSteer = null;
        if (r) r();
      };
      probe.steerFrame = () => {
        const card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
        const btn = card?.querySelector("[data-steer]");
        const box = document.querySelector(`.reply-box[data-reply="${CSS.escape(thread)}"]`);
        return {
          held: Boolean(probe.holdOpen),
          disabled: btn ? btn.disabled : null,
          pending: box ? box.classList.contains("steer-pending") : null,
          text: box ? window.WMApp.board.pasteChips.readBox(box) : null,
          steers: probe.posts.filter((p) => String(p.url).includes("/api/jobs/steer")).length,
        };
      };
      probe.warn = () => {
        const w = document.querySelector(`[data-reply-warn="${thread}"]`);
        return w ? w.textContent : null;
      };
    },
    { snapshot: realSnapshot, thread: THREAD },
  );
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(`pageerror: ${String((e && e.message) || e)}`));
  page.on("console", (m) => {
    if (m.type() === "error") pageErrors.push(`console.error: ${m.text()}`);
  });
  await page.goto(base, { waitUntil: "domcontentloaded" });
  const ready = await page
    .waitForFunction(() => typeof window.renderJobs === "function" && typeof window.__probe === "object", null, { timeout: 30_000 })
    .then(() => true)
    .catch(() => false);
  ok("browser: the page is loaded with the probe installed", ready);

  const press = async (combo, { focus = boxSel } = {}) => {
    await page.locator(focus).focus();
    await page.keyboard.press(combo);
    await page.waitForTimeout(200);
  };
  const posts = () => page.evaluate(() => window.__probe.posts.map((p) => ({ url: p.url, body: p.body })));
  const lastKey = () => page.evaluate(() => window.__probe.keys[window.__probe.keys.length - 1] || null);
  const replyPosts = async () => (await posts()).filter((p) => p.url.includes("/api/agents/reply"));
  const steerPosts = async () => (await posts()).filter((p) => p.url.includes("/api/jobs/steer"));
  const clearPosts = () => page.evaluate(() => { window.__probe.posts.length = 0; });
  const queueOf = () => page.evaluate(() => window.__probe.queue());
  const ghosts = () => page.evaluate(() => window.__probe.ghosts());
  const titles = () => page.evaluate(() => window.__probe.titles());
  const placeholder = () => page.evaluate(() => window.__probe.placeholder());
  const boxValue = () => page.evaluate(() => window.__probe.boxValue());
  const warn = () => page.evaluate(() => window.__probe.warn());
  const card = async (turns) => {
    const made = await page.evaluate((t) => window.__probe.card(t), turns);
    await page.waitForTimeout(120);
    return made;
  };
  const type = async (text) => {
    await page.locator(boxSel).fill(text);
    await page.waitForTimeout(80);
  };

  // ================= state A: a turn is running =====================================================
  console.log("\n== state A: a turn is running on this thread ==");
  ok("the card renders with its reply box", await card([{ id: "probe-a", status: "running" }]));
  check("the Steer turn button is offered (this is the state it exists for)", await page.locator(steerBtnSel).count(), 1);
  check("the Queue reply button is offered beside it", await page.locator(queueBtnSel).count(), 1);
  check("the primary button is Steer turn", (await titles()).primaryLabel, "Steer turn");
  const titlesA = await titles();
  const placeholderA = await placeholder();
  ok("(6) the placeholder names both gestures in this state", /Ctrl\+Enter steers it/.test(placeholderA) && /Enter holds yours/.test(placeholderA), placeholderA);
  ok("(6) the Steer turn button's title names its gesture", /\(Ctrl\+Enter\)/.test(titlesA.steer), titlesA.steer);
  ok("(6) the Queue reply button's title names its gesture", /\(Enter\)/.test(titlesA.queue), titlesA.queue);

  // (1) Enter holds the reply — it starts no turn and steers nothing, the box empties, the ghost entry is on the card.
  // The held reply itself is written to the panel's held-replies store (POST /api/held-replies), which is how a hold
  // survives a restart: what Enter must never do is send the thread or steer the live run.
  const startsTurn = (list) => list.filter((p) => p.url.includes("/api/agents/reply") || p.url.includes("/api/jobs/steer"));
  await clearPosts();
  await type("hold this for the next turn");
  await press("Enter");
  const keyEnter = await lastKey();
  ok("(1) the key the page saw was a real Enter with no modifiers", keyEnter && keyEnter.key === "Enter" && !keyEnter.ctrl && !keyEnter.meta && !keyEnter.shift, JSON.stringify(keyEnter));
  check("(1) Enter sent no turn and steered nothing", startsTurn(await posts()), []);
  check("(1) the reply is held", await queueOf(), ["hold this for the next turn"]);
  check("(1) the box is empty", await boxValue(), "");
  const ghostsA = await ghosts();
  ok("(1) the queued entry is on the card, with its own line", ghostsA.length === 1 && /sends when the current turn finishes/.test(ghostsA[0]) && /hold this for the next turn/.test(ghostsA[0]), JSON.stringify(ghostsA));
  check("(1) the queue count is on the card too", await page.locator(`${cardSel} .queue-note`).textContent(), "1 queued");
  check("(1) the only control carrying the queue action is the Queue reply button", await page.locator(`${cardSel} [data-queue-reply]`).count(), 1);
  check("(1) and it is a button, so the press is still there for the reader", await page.locator(queueBtnSel).evaluate((el) => el.tagName), "BUTTON");
  // the button and the keystroke are one action: the button holds the next one.
  await type("and this one from the button");
  await page.locator(queueBtnSel).click();
  await page.waitForTimeout(200);
  check("(1) the Queue reply button holds it the same way", await queueOf(), ["hold this for the next turn", "and this one from the button"]);
  check("(1) still no turn started or steered by either press", startsTurn(await posts()), []);

  // (2) Ctrl+Enter steers the live turn — one POST, nothing held.
  await page.evaluate(() => { state.replyQueue.delete("wtgui-probe-reply-keys-4e71aa"); renderConversation("wtgui-probe-reply-keys-4e71aa"); });
  await clearPosts();
  await type("steer this into the live turn");
  await press("Control+Enter");
  const keyCtrl = await lastKey();
  ok("(2) the key the page saw was a real Ctrl+Enter", keyCtrl && keyCtrl.key === "Enter" && keyCtrl.ctrl === true && keyCtrl.shift === false, JSON.stringify(keyCtrl));
  const steered = await steerPosts();
  check("(2) Ctrl+Enter posts one steer, and nothing else", (await posts()).length, 1);
  check("(2) the steer names the running turn (the job the card shows as live)", steered[0]?.body?.id, "probe-a");
  check("(2) and carries the typed text", steered[0]?.body?.text, "steer this into the live turn");
  check("(2) Ctrl+Enter held nothing", await queueOf(), []);
  check("(2) the box is empty after the steer", await boxValue(), "");
  // the Steer turn button and the keystroke are one action. A real card repaints from the gateway's answer; this
  // stub has no frame to send, so the card is drawn again first - the button stays greyed until a repaint, which is
  // the shipped behaviour an accepted steer has.
  await card([{ id: "probe-a", status: "running" }]);
  await clearPosts();
  await type("and this one from the button");
  await page.locator(steerBtnSel).click();
  await page.waitForTimeout(250);
  const steeredByButton = await steerPosts();
  check("(2) the Steer turn button steers the same way", steeredByButton[0]?.body?.text, "and this one from the button");
  check("(2) and holds nothing either", await queueOf(), []);

  // (2) THE INSTANT: the press lands on screen BEFORE the gateway answers. The steer POST is held open, so this is
  // the frame the reader sees at the keypress - one request asked, nothing answered, the pair already grey, the
  // queues untouched. The demotion this row undoes was a chord that did nothing until the round trip came back.
  await card([{ id: "probe-a", status: "running" }]);
  await clearPosts();
  check("(2) the Steer button is live before the press", await page.locator(steerBtnSel).isDisabled(), false);
  await page.evaluate(() => window.__probe.setHold());
  await type("steer on the very first press");
  await page.locator(boxSel).focus();
  await page.keyboard.press("Control+Enter");
  const frame = await page.evaluate(() => window.__probe.steerFrame());
  check("(2) the press reached the route", frame.steers, 1);
  ok("(2) the steer POST is still open, so this is the before-the-answer frame", frame.held === true, JSON.stringify(frame));
  check("(2) the Steer button is greyed before the answer", frame.disabled, true);
  check("(2) the box is greyed with it, before the answer", frame.pending, true);
  // Row 1271 moved the clear to the PRESS: the steer carries the words, and the box has already let them go in the
  // same tick, so the frame the reader sees mid-round-trip is an empty box rather than a second press waiting to happen.
  check("(2) and the words have already left it for the steer", frame.text, "");
  check("(2) the queued list did not grow", await queueOf(), []);
  await page.evaluate(() => window.__probe.release());
  await page.waitForTimeout(250);
  check("(2) once accepted, the box is empty", await boxValue(), "");
  check("(2) and the queued list is still empty", await queueOf(), []);

  // (5) Shift+Enter is still a newline, Ctrl+Shift+Enter is still a newline and never a gesture.
  await clearPosts();
  await type("line one");
  await press("Shift+Enter");
  const afterShift = await boxValue();
  ok("(5) Shift+Enter inserts a newline instead of acting", /line one\n$/.test(afterShift), JSON.stringify(afterShift));
  check("(5) Shift+Enter held nothing and sent nothing", { q: await queueOf(), posts: await posts() }, { q: [], posts: [] });
  await press("Control+Shift+Enter");
  const keyCtrlShift = await lastKey();
  check("(5) Ctrl+Shift+Enter held nothing", await queueOf(), []);
  check("(5) and steered nothing", await posts(), []);
  ok("(5) the page saw Ctrl+Shift+Enter with shift down", keyCtrlShift && keyCtrlShift.shift === true && keyCtrlShift.ctrl === true, JSON.stringify(keyCtrlShift));
  ok("(5) it is the newline branch that ran, so the box grew a line", String(await boxValue()).split("\n").length >= 3, JSON.stringify(await boxValue()));

  // (5) an empty box is still ignored, without an error — for either gesture.
  await page.evaluate(() => {
    const box = document.querySelector('.reply-box[data-reply="wtgui-probe-reply-keys-4e71aa"]');
    window.WMApp.board.pasteChips.writeBox(box, "");
    state.replyDrafts["wtgui-probe-reply-keys-4e71aa"] = "";
  });
  await clearPosts();
  await press("Enter");
  check("(5) an empty box with Enter holds nothing", await queueOf(), []);
  check("(5) and sends nothing", await posts(), []);
  await press("Control+Enter");
  check("(5) an empty box with Ctrl+Enter steers nothing", await queueOf(), []);
  check("(5) and posts nothing", await posts(), []);
  // The chord is the button's press here, so an empty box is answered by the steer's own sentence - and NOT by a
  // newline: the reader asked for a steer, and the one thing the chord must never do is fall through to a line.
  const emptyWarn = await warn();
  ok("(5) the card says what the steer wanted instead", /type what the agent should do instead/.test(String(emptyWarn || "")), String(emptyWarn));
  check("(5) and the box is still empty: no newline was added", await boxValue(), "");

  // ⌘+Enter: the Mac spelling of the steer gesture.
  await clearPosts();
  await type("steered from the command key");
  await press("Meta+Enter");
  const keyMeta = await lastKey();
  if (keyMeta && keyMeta.meta === true) {
    ok("(2) the key the page saw was a real ⌘+Enter", keyMeta.key === "Enter" && keyMeta.meta === true, JSON.stringify(keyMeta));
  } else {
    note(`Playwright's Meta+Enter reached the page as ${JSON.stringify(keyMeta)} — dispatching the same event with metaKey instead`);
    await page.evaluate(() => {
      const box = document.querySelector('.reply-box[data-reply="wtgui-probe-reply-keys-4e71aa"]');
      box.focus();
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(200);
    const dispatched = await lastKey();
    ok("(2) a ⌘+Enter keydown (metaKey, dispatched on the box) steers", dispatched && dispatched.meta === true, JSON.stringify(dispatched));
  }
  const metaSteer = await steerPosts();
  check("(2) ⌘+Enter steered the live turn", metaSteer[0]?.body?.text, "steered from the command key");
  check("(2) ⌘+Enter held nothing", await queueOf(), []);

  // ================= state B: finished turn, subagents still out =====================================
  console.log("\n== state B: the turn is over, its subagents are still out ==");
  ok("the card renders with its reply box", await card([{ id: "probe-b", status: "done", subagents: [{ id: "sub-1", running: true, name: "worker" }] }]));
  check("the Queue reply button is offered for the second reason", await page.locator(queueBtnSel).count(), 1);
  check("no turn is live, so no Steer turn button is offered", await page.locator(steerBtnSel).count(), 0);
  check("the primary button is Send reply", (await titles()).primaryLabel, "Send reply");
  const titlesB = await titles();
  const placeholderB = await placeholder();
  ok("(6) the placeholder names the gesture in this state", /Enter holds yours until they finish/.test(placeholderB), placeholderB);
  ok("(6) the Queue reply button's title names its gesture", /\(Enter\)/.test(titlesB.queue), titlesB.queue);
  ok("(6) the Send reply button's title names no key, because no key sends here", /subagents this thread started are still out/.test(titlesB.primary) && !/\(Enter/.test(titlesB.primary), titlesB.primary);
  await clearPosts();
  await type("wait for the children, then this");
  await press("Enter");
  check("(3) Enter holds the reply while the subagents are out", await queueOf(), ["wait for the children, then this"]);
  check("(3) with no turn started and nothing steered", startsTurn(await posts()), []);
  const ghostsB = await ghosts();
  ok("(3) and the queued entry is on the card", ghostsB.length === 1 && /wait for the children, then this/.test(ghostsB[0]), JSON.stringify(ghostsB));
  // No Steer button on this card (no turn is live), so Ctrl+Enter keeps row 934's newline: it holds nothing and
  // posts nothing. Enter is the gesture that holds.
  await page.evaluate(() => { state.replyQueue.delete("wtgui-probe-reply-keys-4e71aa"); renderConversation("wtgui-probe-reply-keys-4e71aa"); });
  await clearPosts();
  await type("ctrl+enter with nothing to steer");
  await press("Control+Enter");
  check("(3) Ctrl+Enter with no Steer offered holds nothing", await queueOf(), []);
  check("(3) and still makes no request", await posts(), []);
  ok("(3) it added one line instead", /\n$/.test(String(await boxValue())), JSON.stringify(await boxValue()));

  // ================= state C: nothing running, no subagent out =======================================
  console.log("\n== state C: nothing is running and no subagent is out — nothing to hold, nothing to steer ==");
  ok("the card renders with its reply box", await card([{ id: "probe-c", status: "done" }]));
  check("no Queue reply button is offered", await page.locator(queueBtnSel).count(), 0);
  check("no Steer turn button is offered", await page.locator(steerBtnSel).count(), 0);
  check("the primary button is Send reply", (await titles()).primaryLabel, "Send reply");
  const placeholderC = await placeholder();
  const titlesC = await titles();
  ok("(6) the placeholder says what this state does, and promises no hold", /Enter sends, Ctrl\+Enter adds a line/.test(placeholderC), placeholderC);
  ok("(6) and the Send reply button's title names Enter only, because no key steers here", /\(Enter\)/.test(titlesC.primary) && !/Ctrl\+Enter/.test(titlesC.primary), titlesC.primary);
  await clearPosts();
  await type("this is the next turn");
  await press("Enter");
  const replyPostsEnter = await replyPosts();
  check("(4) Enter sends exactly one reply", replyPostsEnter.length, 1);
  check("(4) to this thread", replyPostsEnter[0]?.body?.thread, THREAD);
  check("(4) with the typed text", replyPostsEnter[0]?.body?.text, "this is the next turn");
  check("(4) and held nothing", await queueOf(), []);
  check("(4) the box is empty after the send", await boxValue(), "");
  const afterEnter = await posts();
  await card([{ id: "probe-c", status: "done" }]);
  await clearPosts();
  await type("this is the next turn");
  await press("Control+Enter");
  check("(4) Ctrl+Enter with nothing to steer sends nothing", await posts(), []);
  check("(4) and holds nothing", await queueOf(), []);
  ok("(4) it adds one newline instead: the card offers no Steer, so the chord is the line", /\n$/.test(String(await boxValue())), JSON.stringify(await boxValue()));
  check("(4) so Enter is the only key that sends where there is nothing to steer", replyPostsEnter.length, 1);

  // ================= (5) the other boxes on the page are untouched ===================================
  console.log("\n== the gestures are scoped to the reply box ==");
  await card([{ id: "probe-a2", status: "running" }]);
  await type("still the reply box's own text");
  // The settings dialog is closed on a fresh page, so open it the way the reader does before touching its
  // boxes — a field focused while hidden would prove nothing about the page as it is used.
  await page.evaluate(() => toggleSettings(true));
  await page.waitForTimeout(150);
  const foreign = [
    [null, "#job-prompt", "the add-agent field"],
    ["gateway", "#provider-key", "a settings text box"],
    ["display", "#q-width", "a settings preset row's own box"],
  ];
  for (const [tab, sel, what] of foreign) {
    // Settings is a tab strip: a box is only on screen on its own tab, so the reader's press is made first.
    if (tab) {
      const pick = page.locator(`[data-settings-tab="${tab}"]`);
      if ((await pick.count()) === 1) {
        await pick.click();
        await page.waitForTimeout(120);
      }
    }
    if ((await page.locator(sel).count()) !== 1 || !(await page.locator(sel).isVisible())) {
      note(`(${sel} — ${what} — is not on this page, skipped)`);
      continue;
    }
    await clearPosts();
    await page.locator(sel).focus();
    await page.keyboard.press("Control+Enter");
    await page.waitForTimeout(150);
    check(`(5) Ctrl+Enter in ${what} holds nothing`, await queueOf(), []);
    check(`(5) Ctrl+Enter in ${what} steers nothing`, (await steerPosts()).length, 0);
    check(`(5) Ctrl+Enter in ${what} does nothing at all`, await posts(), []);
    check(`(5) the reply box still holds its own draft`, await boxValue(), "still the reply box's own text");
  }
  await page.evaluate(() => toggleSettings(false));
  // The model picker: open it from the card's model readout and type in its search box.
  const opened = await page.evaluate(() => {
    const stat = document.querySelector('.job[data-thread="wtgui-probe-reply-keys-4e71aa"] [data-model-pick]');
    if (!stat) return false;
    stat.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true }));
    return Boolean(document.querySelector(".model-pop .model-search"));
  });
  if (!opened) {
    note("(the model picker could not be opened on this card — skipped)");
  } else {
    await page.locator(".model-pop .model-search").focus();
    await page.keyboard.type("gpt");
    await page.keyboard.press("Control+Enter");
    await page.waitForTimeout(150);
    check("(5) Ctrl+Enter in the model picker's search holds nothing", await queueOf(), []);
    check("(5) Ctrl+Enter in the model picker's search steers nothing", (await steerPosts()).length, 0);
    check("(5) the reply box still holds its own draft", await boxValue(), "still the reply box's own text");
    note("(the picker's own Enter picks the highlighted model — unchanged, and its Ctrl+Enter was never the reply box's)");
    await page.keyboard.press("Escape");
  }
  check("(5) no page errors anywhere in this run", pageErrors, []);
  await browser.close();
  browserRef = null;
}

// ---- what can only be read off the source --------------------------------------------------------
function sourceChecks() {
  const lines = (rel) => readFileSync(path.join(ROOT, ...rel), "utf8").split(String.fromCharCode(10));
  const appLines = lines(["public", "app.js"]);
  // The replies module is read as the page loads it: public/board/replies.js is the barrel, and row 1271's split put
  // its functions in the pieces the shell loads before it (drafts, queue, render, send).
  const replyLines = readRepliesModule().split(String.fromCharCode(10));
  const at = (src, needle) => src.findIndex((l) => l.includes(needle));
  // The branch ordering is only meaningful INSIDE the keystroke handler: Shift+Enter and plain Enter are handled
  // by other boxes on the page too, and a whole-file search for them finds the spawn prompt's copy.
  const handlerStart = at(appLines, "async function onReplyBoxKey(");
  const handlerEnd = appLines.findIndex((l, i) => i > handlerStart && handlerStart > 0 && l.startsWith("}"));
  const body = handlerStart > 0 && handlerEnd > handlerStart ? appLines.slice(handlerStart, handlerEnd + 1) : [];
  ok("inspected: the keystroke handler is one top-level function", body.length > 0, `lines ${handlerStart + 1}..${handlerEnd + 1}`);
  // A branch that is missing must fail the ordering checks rather than sort as line -1.
  const need = (needle, what) => {
    const i = at(body, needle);
    ok(`inspected: ${what}`, i > 0, i > 0 ? `handler line ${i + 1}` : "not found");
    return i > 0 ? i : Number.MAX_SAFE_INTEGER;
  };
  const shiftBranch = need('if (e.key === "Enter" && e.shiftKey) {', "Shift+Enter is decided first, as its own branch");
  const newlineBranch = need("if (chord && !steerOfferedFor(box)) {", "the chord's newline half is the card's own predicate");
  const flightGuard = need("if (queuePressInFlight(box.dataset.reply)) return;", "the press-in-flight guard is one line, unchanged");
  const steerBranch = need("void steerFromBox(box.dataset.reply, null, box);", "the chord's steer half is that same call, from the box");
  const plainBranch = need('if (e.key !== "Enter") return;', "the plain-Enter path is still below all of it");
  ok("inspected: the chord's NEWLINE half is above the press-in-flight guard", shiftBranch < newlineBranch && newlineBranch < flightGuard, `newline ${newlineBranch + 1}, guard ${flightGuard + 1}`);
  ok("inspected: the chord's STEER half is below it, before the plain-Enter path", flightGuard < steerBranch && steerBranch < plainBranch, `guard ${flightGuard + 1}, steer ${steerBranch + 1}, Enter ${plainBranch + 1}`);
  ok("inspected: and a bound box is still reached through the `.reply-box` guard", at(appLines, 'const box = e.target.closest && e.target.closest(".reply-box");') > 0, "the document handler's fallback");
  const count = (src, re, skip) => src.filter((l) => re.test(l) && !l.includes(skip)).length;
  check("inspected: queueReplyFromBox is defined once", replyLines.filter((l) => l.includes("function queueReplyFromBox(")).length, 1);
  check("inspected: and called from exactly two places — the button and the Enter branch", count(appLines, /queueReplyFromBox\(/, "function queueReplyFromBox("), 2);
  check("inspected: steerFromBox is defined once", replyLines.filter((l) => l.includes("function steerFromBox(")).length, 1);
  check("inspected: and called from exactly two places — the button and the Ctrl/Cmd branch", count(appLines, /steerFromBox\(/, "function steerFromBox("), 2);
  check("inspected: one steer route, in steerTurn, so the chord adds no request of its own", [...appLines, ...replyLines].join("\n").match(/\/api\/jobs\/steer/g)?.length || 0, 1);
  const clickAt = appLines.findIndex((l) => l.includes('const queueBtn = e.target.closest("[data-queue-reply]");'));
  // The press hands the function the box it came from as well (row 1271), so the needle stops at the thread argument.
  const clickCall = appLines.findIndex((l, i) => i > clickAt && clickAt > 0 && l.includes("queueReplyFromBox(queueBtn.dataset.queueReply,"));
  ok("inspected: the Queue reply button's click path is that same call, with no body of its own", clickAt > 0 && clickCall > clickAt, `click path line ${clickAt + 1}, the call at ${clickCall + 1}`);
  const steerClickAt = appLines.findIndex((l) => l.includes('const steerBtn = e.target.closest("[data-steer]");'));
  const steerClickCall = appLines.findIndex((l, i) => i > steerClickAt && steerClickAt > 0 && l.includes("await steerFromBox("));
  ok("inspected: the Steer turn button's click path is that same call too", steerClickAt > 0 && steerClickCall > steerClickAt, `click path line ${steerClickAt + 1}, the call at ${steerClickCall + 1}`);
  const oldQueueBody = appLines.some((l) => l.includes("// Clear the draft first: queueReply rebuilds the card"));
  check("inspected: the Queue reply button's old inline body is gone", oldQueueBody, false);
  const oldSteerBody = appLines.some((l) => l.includes("await steerTurn(thread, steerBtn.dataset.steer"));
  check("inspected: the Steer turn button's old inline body is gone", oldSteerBody, false);
  // The net for a chord pressed with the caret off the box stays a newline: it is never a second way to steer.
  const net = appLines.slice(at(appLines, "function acceptRememberedReplyNewline("), at(appLines, "// A keystroke in a composer."));
  ok("inspected: the lost-caret net inserts the line and never steers", net.some((l) => l.includes("acceptReplyNewline(box);")) && !net.some((l) => l.includes("steerFromBox(")), `${net.length} lines`);
  // Row 1271's other half: a steer that is REFUSED gives the draft back into the box it was typed in. The frame above
  // measured the accepted path; this is the sentence that makes "the text is back" a contract rather than luck.
  const steerSrc = readRepliesModule();
  ok(
    "inspected: a refused steer restores the draft into the pressed box",
    /restoreSentDraft\(replyBoundTo\(target, thread\), typed, target\);/.test(steerSrc) && /if \(reason === "past_boundary"\)/.test(steerSrc),
    "steerTurn restores on every refusal but past_boundary, which queues the words instead",
  );
}

// ---- run -----------------------------------------------------------------------------------------
try {
  if (LIVE) {
    console.log("== driving the panel already running ==");
    note(`target ${LIVE} (nothing was booted; PANEL_URL was set)`);
    const up = await waitFor(async () => (await fetch(`${LIVE}/api/state`)).ok, { timeoutMs: 10_000, what: `${LIVE} to answer /api/state` });
    if (!up) throw new Error(`${LIVE} is not answering /api/state`);
  } else {
    console.log("== the sandbox ==");
    const port = await startSandbox();
    note(`temp root ${dir}`);
    note(`panel ${base} (this checkout's own server.js and public/)`);
    note(`nothing here reaches a gateway: apiServer is pinned at http://127.0.0.1:9 and the page's writes are stubbed`);
    check("the sandbox panel is the one that answered", (await fetch(`${base}/api/state`)).ok, true);
    note(`port ${port} — the live board on 7331 is not touched`);
  }

  console.log("\n== what can only be read off public/app.js ==");
  sourceChecks();

  console.log("\n== the browser: real keydown events over a real card ==");
  const pw = loadPlaywright();
  if (!pw) {
    console.log("BROWSER-HALF-NOT-RUN  the client half of this change was not exercised in a browser.");
    note("re-run with a Playwright install, e.g. PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/verify-reply-queue-keys.mjs");
    failures += 1;
  } else {
    await browserPhase(pw);
  }

  console.log("\n== summary ==");
  console.log(`${checks} checks, ${failures} failed`);
  console.log("WHAT WAS DRIVEN: a panel of this checkout (or PANEL_URL) plus headless Chromium over it, with real");
  console.log("key presses through CDP; the three card states built in the page's own state.jobs and rendered by the");
  console.log("shipped renderJobs/conversationHtml; every request the page would have made recorded by a stubbed fetch");
  console.log("(so no worker, no run and no steer ever left the page), the steer POST held open for one reading so the");
  console.log("before-the-answer frame is measured rather than assumed, and the keydowns read back with their modifiers");
  console.log("to prove each branch was reached by a real Ctrl+Enter, Shift+Enter or Enter.");
  console.log("WHAT WAS INSPECTED, NOT DRIVEN: that both halves of the chord sit inside the .reply-box handler with the");
  console.log("newline above the press-in-flight guard and the steer below it, that steerFromBox is called from exactly");
  console.log("the button and the chord (one route, one body), and that the lost-caret net never steers - read off");
  console.log("public/app.js and the replies module (public/board/replies.js and its pieces).");
  if (!failures) console.log("REPLY-QUEUE-KEYS-OK");
} catch (err) {
  failures += 1;
  console.log(`\nFAIL  the run threw: ${String((err && err.stack) || err)}`);
  if (panelLog.length) console.log(`--- panel log (tail)\n${panelLog.slice(-25).join("\n")}`);
} finally {
  if (process.env.VERIFY_KEEP === "1" && dir) {
    console.log(`VERIFY_KEEP=1 — leaving ${dir} in place`);
  } else {
    // The browser first: a leaked Chromium holds this script's event loop open, so the checks would print and
    // the run would never end — and the panel below would never be killed.
    if (browserRef) {
      try {
        await browserRef.close();
      } catch {
        /* already gone */
      }
      browserRef = null;
    }
    await stopSandbox();
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
      } catch (e) {
        console.log(`      (could not remove ${dir}: ${String((e && e.message) || e)})`);
      }
    }
  }
}
process.exitCode = failures ? 1 : 0;
