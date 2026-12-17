// A queued reply whose message has ALREADY gone out as a turn must leave the card, and its "N queued" with it.
//
//   node tools/verify-queue-held-sent-drop.mjs                     # this checkout, one sandbox panel
//   node tools/verify-queue-held-sent-drop.mjs --root <dir>        # a `git archive` of another build (RED PROOF)
//   node tools/verify-queue-held-sent-drop.mjs --shots <dir>       # where the captures are written
//
// THE DEFECT. The queued list under a thread drew every entry in `state.replyQueue`, and an entry left that list only
// when `applyHeldReplies()` found its record by `heldId` and read it as sent or cancelled. `heldId` is stamped by the
// ANSWER to the add - so a record the panel settled BEFORE that answer landed (its own drain on "a hold arrived", its
// boot repair after a restart, another tab) matched no entry: the chip stayed, the card counted "1 queued", and the
// message had already gone out as a turn. The reader's own card carried two of them (16m26s and 2m18s old, both sent).
//
// THE CLAIM, on one real card at 1440, through the page's own listener:
//   (a) one Enter holds ONE entry, and the card counts "1 queued";
//   (b) the panel's view of that record reading SENT - delivered before the add's answer - takes the chip and the count
//       off the card, with no reload;
//   (c) the same view reading HELD keeps the chip, and the later SENT view takes it: the ordinary drain;
//   (d) a record another sender CANCELLED before the answer lands takes the chip too.
//
// HARNESS: LIVE GATE - `npm run verify:queue-held-sent-drop` is how the repo runs it by name.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright } from "./browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-queue-held-sent-drop")));
const LABEL = String(opt("--label", "run")).replace(/[^\\w.-]+/g, "-");
const VIEWPORT = { width: 1440, height: 1000 };
const THREAD = "wtgui-probe-queue-held-sent-9c4d7e";
const FIRST = "held while the turn runs - and the panel sends it first";
const SECOND = "held again, and settled while the card watches";
const THIRD = "taken back by another tab before the answer lands";

let checks = 0;
let failures = 0;
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const check = (name, got, want) => {
  checks += 1;
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (!pass) failures += 1;
  console.log(
    `${pass ? "PASS" : "FAIL"}  ${name}${pass ? `: ${JSON.stringify(got)}` : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`,
  );
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
async function waitFor(fn, { timeoutMs = 40_000, stepMs = 250, what = "condition" } = {}) {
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

// ---- the sandbox panel -----------------------------------------------------------------------------
let dir = null;
let panel = null;
let base = "";
const panelLog = [];

async function startSandbox() {
  dir = mkdtempSync(path.join(tmpdir(), "wtgui-queue-held-sent-"));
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
        // Nothing here may reach a gateway: the page's writes are stubbed, and a probe that resolved a name would buy a
        // real worker for a check about a card's own list.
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
    cwd: TREE,
    env: { ...process.env, PANEL_CONFIG: configPath, HERMES_HOME: home, PANEL_TOKEN: "" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  panel.stdout.on("data", (d) => panelLog.push(...String(d).split(/\r?\n/).filter(Boolean)));
  panel.stderr.on("data", (d) => panelLog.push(...String(d).split(/\r?\n/).filter(Boolean)));
  const up = await waitFor(async () => (await fetch(`${base}/api/state`)).ok, { what: "the sandbox panel to answer /api/state" });
  if (!up) throw new Error(`the sandbox panel never came up on ${base}\n${panelLog.slice(-15).join("\n")}`);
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
  if (dir) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows may hold a folder; the scratch sweep takes it later */
    }
  }
}

const cardSel = `.job[data-thread="${THREAD}"]`;
const boxSel = `${cardSel} .reply-box`;

async function browserPhase(pw) {
  const pageErrors = [];
  const browser = await pw.chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: VIEWPORT });
  const realSnapshot = await fetch(`${base}/api/state`).then((r) => r.json());
  await context.addInitScript(
    ({ snapshot, thread }) => {
      const realFetch = window.fetch.bind(window);
      const probe = { adds: [], cancelPosts: [], answers: [], streams: [], snapshot };
      window.__probe = probe;
      const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      // A stream that records its listeners, so the probe can deliver the panel's OWN `held-replies` event into the
      // page's own handler. Nothing else about the page's SSE use changes: no event is invented but this one.
      window.EventSource = function FakeStream() {
        this.url = arguments[0];
        this.readyState = 1;
        this._handlers = new Map();
        this.addEventListener = (type, fn) => {
          if (!this._handlers.has(type)) this._handlers.set(type, []);
          this._handlers.get(type).push(fn);
        };
        this.removeEventListener = () => {};
        this.close = () => {
          this.readyState = 2;
        };
        probe.streams.push(this);
      };
      window.fetch = async (url, opts = {}) => {
        const u = String(url);
        const method = String((opts && opts.method) || "GET").toUpperCase();
        if (method !== "POST") return u.includes("/api/state") ? json({ ...probe.snapshot, jobs: [...state.jobs.values()] }) : realFetch(url, opts);
        const body = opts && opts.body ? JSON.parse(String(opts.body)) : {};
        if (u.includes("/api/held-replies")) {
          if (body.action === "cancel") {
            probe.cancelPosts.push(body);
            return json({ ok: true, changed: true, reply: { id: body.id, state: "cancelled" } });
          }
          // The add. Its id is the page's OWN name when the build sends one (the fix), else the store's generated one
          // (the base) - and its ANSWER is held open on purpose: that is the window the defect lives in.
          const id = body.id || `probe-held-${probe.adds.length + 1}`;
          probe.adds.push({ id, body });
          return new Promise((resolve) => {
            probe.answers.push(() =>
              resolve(json({ ok: true, added: true, reply: { id, thread: body.thread, text: body.text, at: body.at, state: "held" } })),
            );
          });
        }
        // The drain's own send (`action: send`) and every other write: accepted, and nothing else happens.
        return json({ ok: true, job: { id: "probe-job", thread } });
      };
      // The shipped card: a real conversation object in state.jobs, painted by the page's own renderJobs.
      const job = (o) => ({
        id: o.id,
        thread,
        turn: 1,
        status: o.status,
        prompt: "probe brief - the state under test",
        displayPrompt: "probe brief - the state under test",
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
        lines: [],
        artifacts: [],
        attachments: [],
        subagents: [],
      });
      probe.card = (turns) => {
        document.activeElement?.blur?.();
        state.jobs.clear();
        state.replyQueue.delete(thread);
        if (state.replyPress) state.replyPress.delete(thread);
        state.replyDrafts[thread] = "";
        state.boxModels.delete(`reply:${thread}`);
        document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`)?.remove();
        for (const t of turns) state.jobs.set(t.id, job(t));
        renderJobs();
        // THE UNATTACHED-AGENTS CARD IS DRAWN MINIMIZED when no project is open under it (`section.project.fixed-collapsed`,
        // public/settings.js applyFixedCollapse), and a minimized section hides `.jobs` - so the reply box exists with a
        // 0x0 box and no keystroke can reach it. Open it through the page's own control, the one the head's click calls,
        // so the check types into the card a reader would see.
        const section = document.querySelector("section.project.fixed-collapsed");
        if (section && section.id && typeof applyFixedCollapse === "function") {
          if (state.collapsedFixed && state.collapsedFixed.delete) state.collapsedFixed.delete(section.id);
          applyFixedCollapse(section.id);
        }
        const box = document.querySelector(`.reply-box[data-reply="${CSS.escape(thread)}"]`);
        if (box) box.focus();
        return Boolean(box);
      };
      // Everything the assertions read is off the LIVE DOM, never a fixture of the markup.
      probe.read = () => {
        const card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
        const note = card?.querySelector("[data-queue-wait]");
        return {
          queue: [...(state.replyQueue.get(thread) || [])].map((q) => ({ text: q.text, at: q.at, heldId: q.heldId || null, recordId: q.recordId || null })),
          ghosts: [...(card?.querySelectorAll(".ghost-turn") || [])].map((g) => g.innerText.replace(/\s+/g, " ").trim()),
          note: note ? { text: note.textContent.trim(), hidden: Boolean(note.hidden) } : null,
        };
      };
      // The panel's view of the Nth add, as the store keeps it: the id the add carried (or the one the store made), the
      // words, the page's own `at`, and the state the panel has settled it to.
      probe.record = (n, st, extra = {}) => {
        const one = probe.adds[n];
        if (!one) return null;
        return { id: one.id, thread, text: one.body.text, at: one.body.at, state: st, attachments: [], ...extra };
      };
      // The whole view, delivered through the page's own `held-replies` listener - what the panel broadcasts.
      probe.emit = (records) => {
        const data = JSON.stringify({ type: "held-replies", held: { replies: records || [], counts: {} } });
        let delivered = 0;
        for (const s of probe.streams) {
          for (const fn of s._handlers.get("held-replies") || []) {
            fn({ data });
            delivered += 1;
          }
        }
        return delivered;
      };
      probe.answer = () => {
        const pending = probe.answers.splice(0);
        for (const f of pending) f();
        return pending.length;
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
  if (!ready) return;

  const read = () => page.evaluate(() => window.__probe.read());
  const card = async (turns) => {
    const made = await page.evaluate((t) => window.__probe.card(t), turns);
    await page.waitForTimeout(150);
    return made;
  };
  const shot = async (name) => {
    const target = path.join(SHOTS, `${LABEL}-${name}.png`);
    await page.locator(cardSel).screenshot({ path: target }).catch(async () => {
      await page.screenshot({ path: target });
    });
    return target;
  };
  const typeAndEnter = async (text) => {
    await page.locator(boxSel).click({ force: true }).catch(() => {});
    await page.locator(boxSel).fill(text);
    await page.waitForTimeout(80);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(250);
  };
  const emit = async (records) => {
    const delivered = await page.evaluate((r) => window.__probe.emit(r), records);
    await page.waitForTimeout(250);
    return delivered;
  };
  const answer = async () => {
    const n = await page.evaluate(() => window.__probe.answer());
    await page.waitForTimeout(200);
    return n;
  };
  const rec = (n, state, extra) => page.evaluate(([i, s, e]) => window.__probe.record(i, s, e), [n, state, extra || {}]);

  mkdirSync(SHOTS, { recursive: true });
  console.log(`\nviewport ${VIEWPORT.width}x${VIEWPORT.height}, build ${TREE}`);

  // ================= (a) one Enter holds one entry ==================================================
  console.log("\n== one Enter, while the turn is running ==");
  ok("the card renders with its Queue reply button", (await card([{ id: "probe-run", status: "running" }])) && (await page.locator(`${cardSel} [data-queue-reply]`).count()) === 1);
  await typeAndEnter(FIRST);
  const pressed = await read();
  check("(a) one Enter holds one entry", pressed.queue.map((q) => q.text), [FIRST]);
  check("(a) drawn as one chip", pressed.ghosts.length, 1);
  check("(a) and counted once", pressed.note ? pressed.note.text : null, "1 queued");

  // ================= (b) the panel's view of it is already SENT, before this add is answered ==========
  console.log("\n== the panel settled that record before the add's answer lands ==");
  const first = await rec(0, "sent", { jobId: "probe-job-25" });
  ok("(b) the panel has a record to name", Boolean(first && first.id), first ? first.id : "none");
  const delivered = await emit([first]);
  ok("(b) the page's own held-replies listener received it", delivered >= 1, `${delivered} listener(s)`);
  const settled = await read();
  const afterShot = await shot("sent-before-the-answer");
  check("(b) the chip is off the card", settled.ghosts.length, 0);
  check("(b) the queue is empty", settled.queue, []);
  check("(b) and the count is gone", settled.note ? { text: settled.note.text, hidden: settled.note.hidden } : null, null);
  // The answer landing afterwards must not bring it back.
  const answeredFirst = await answer();
  ok("(b) the add's answer lands afterwards", answeredFirst === 1, `${answeredFirst} answer(s)`);
  const afterAnswer = await read();
  check("(b) still off the card", afterAnswer.ghosts.length, 0);

  // ================= (c) the ordinary drain: held first, then sent ====================================
  console.log("\n== a held view keeps the chip; the sent view takes it ==");
  await typeAndEnter(SECOND);
  const second = await rec(1, "held");
  await emit([second]);
  const waiting = await read();
  check("(c) the held view keeps one chip", waiting.ghosts.length, 1);
  check("(c) counted once", waiting.note ? waiting.note.text : null, "1 queued");
  await emit([{ ...second, state: "sent", jobId: "probe-job-26" }]);
  const drained = await read();
  const drainedShot = await shot("sent-after-the-held-view");
  check("(c) the sent view takes it, with no reload", drained.ghosts.length, 0);
  check("(c) and nothing is counted", drained.note ? drained.note.text : null, null);
  await answer();

  // ================= (d) another tab took it back before the answer landed ============================
  console.log("\n== a record another sender CANCELLED ==");
  await typeAndEnter(THIRD);
  const third = await rec(2, "cancelled");
  await emit([third]);
  const cancelled = await read();
  check("(d) a cancelled record is off the card too", cancelled.ghosts.length, 0);
  check("(d) and out of the queue", cancelled.queue, []);
  await answer();

  check("no page errors", pageErrors, []);
  for (const [name, file] of Object.entries({ afterSent: afterShot, afterDrain: drainedShot })) {
    console.log(`      shot ${name}: ${file}`);
  }
  await browser.close();
}

try {
  await startSandbox();
  const pw = loadPlaywright({ root: TREE });
  if (!pw) {
    console.log("BROWSER-HALF-NOT-RUN - no Playwright install found; set PANEL_PLAYWRIGHT_ROOT");
    process.exit(2);
  }
  await browserPhase(pw);
} catch (err) {
  failures += 1;
  console.log(`FAIL  the run itself: ${String((err && err.message) || err)}`);
} finally {
  await stopSandbox();
}

console.log(`\n${failures ? "FAILED" : "OK"}  ${checks - failures}/${checks} checks passed${failures ? `, ${failures} failed` : ""}`);
process.exit(failures ? 1 : 0);
