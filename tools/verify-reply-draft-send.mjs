// HARNESS: LIVE GATE
// THE SENT DRAFT STAYS SENT: a reply the reader has sent leaves NOTHING behind for a repaint to hand back.
//
// Row 301, "the composer keeps the sent text after the turn lands ... sometimes": the draft has two stores in
// this page - `state.replyDrafts` (public/app.js) and the paste-chip mirror (public/board/paste-chips.js,
// `state.boxModels` + sessionStorage) - and the send used to clear the mirror only THROUGH a box node it could
// still see. A landing repaint is exactly when the box is rebuilt, so a send whose card was rebuilt, moved or
// folded away for the length of the POST left the mirror behind and the repaint drew the sent words, chip and
// all, back under the answer. A preset send (the queue's drain, Retry turn, Continue) failed the other way: it
// wiped the draft map of a box it had NOT cleared, so a plain unsent draft typed since died on the next repaint
// while a chipped one survived on the mirror alone.
//
// WHAT IS PROVED, IN A REAL CHROMIUM, AGAINST A SANDBOX PANEL OF THIS CHECKOUT
//
//   (1) a plain typed draft, sent from the card's own Send reply button: EMPTY after the send, EMPTY after a
//       forced repaint, EMPTY after a reload - and nothing left in the map, the mirror or sessionStorage;
//   (2) a chip-bearing (pasted) draft, the same three reads, plus the chip's own text dropped from
//       `state.pasteChips` (a sent paste has no claim on a megabyte for the life of the page);
//   (3) the owner chip's prefill, both shapes public/app.js and public/assistant.js write ('Regarding ...' with
//       no input event, and the task question with one): it LANDS in the box with the caret at the end, a repaint
//       keeps it while it is unsent, and after a send it is gone from the box, the map and the mirror;
//   (4) an UNSENT chip draft in another composer: the same repaint brings it back with its chips;
//   (5) a preset send with the reader's newer, blurred draft in the box: the draft and its repaint survive (the
//       old order wiped the map and the following repaint emptied the box - the loss that made a chipped draft
//       look lucky);
//   (6) a send whose card is OUT OF THE DOCUMENT when the response lands: the mirror is cleared by thread
//       (public/board/paste-chips.js `forgetReplyDraft`), so the rebuild cannot replay the sent words;
//   (7) the source contract: ONE operation (`clearSentDraft`) covers all three stores, the send calls it once
//       after the post is accepted and BEFORE the response's repaint, and every send path (reply, queue, steer)
//       goes through it.
//   (8) a REFUSED press in the same real box: the press clears it, the route's 500 puts the words back into the box
//       the press came from, with `reply failed: ...` on the card's own [data-reply-warn] line and the same words in
//       the draft map, and ONE more press resends exactly them.
//
//   node tools/verify-reply-draft-send.mjs
//
// THE COMPOSER MUST BE ON SCREEN FOR ANY OF THIS TO BE TYPED INTO (queue row 1274). These probe threads are unattached
// (`cwd: null`, `worktree: false`), so the page files their cards inside the Unattached agents card, which STARTS
// MINIMIZED (`FIXED_DEFAULT_COLLAPSED` in public/app.js; `section.project.fixed-collapsed > *:not(.project-head)` is
// `display: none` in public/board-table.css) and is minimized again by every reload (`defaultFixedCollapse` saves the
// default). A box in that card is in the DOM at 0x0, `focus()` cannot take the caret and `keyboard.type` types into
// the page body, which is why this verifier used to stop in section (1) with an empty box and a Send button that never
// became visible. The harness now presses the card's own head, like a reader, and re-opens it after every reload.
// A check that still cannot run is printed as SKIP with its reason and counted apart from a pass (exit 2), never a
// silent stop that reads green.
//
// The browser half needs a Playwright install (tools/browser.mjs finds one; BROWSER-HALF-NOT-RUN + exit 2 when
// it cannot). Every POST is stubbed and recorded: no gateway is reached, no run is started.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installFakeEventSource, loadPlaywright } from "./browser.mjs";
import { readRepliesModule, readSource, waitFor } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, "..");
const THREAD_A = "wtgui-probe-draft-a-4110aa";
const THREAD_B = "wtgui-probe-draft-b-4110bb";

let failures = 0;
let checks = 0;
let skips = 0;
const brief = (v) => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  if (s == null) return String(s);
  return s.length <= 90 ? s : `${s.slice(0, 60)}...(${s.length} chars)`;
};
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${brief(extra)}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? `: ${brief(extra)}` : ""}`);
  }
};
// A CHECK THAT COULD NOT RUN IS SAID OUT LOUD (queue row 1274). Before this, a stop here printed the three checks it
// had reached and nothing else, so a run that never typed into a box counted as a pass by the number at the bottom.
// A skip names the check and the reason, is counted apart from a pass, and makes the exit code 2 (the same "a half
// that never ran" the missing-Playwright path uses), so no reader or gate can read it as green.
const reportSkip = (name, why) => {
  skips += 1;
  console.log(`SKIP  ${name}: ${why}`);
};
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `got ${brief(got)} want ${brief(want)}`);
const note = (text) => console.log(`      ${text}`);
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

const PASTE = Array.from({ length: 40 }, (_, i) => `pasted line ${i + 1} of the block the reader pasted`).join("\n");
const REGARDING = "Regarding agent-worktree-gui read-queue-row-301-first wtgui/read-queue-row-301-first-123014: ";
const QUESTION = "I have a question about #301 the composer keeps the sent text... ";

let dir = null;

async function startSandbox() {
  dir = mkdtempSync(path.join(tmpdir(), "wtgui-reply-draft-"));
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
        // Nothing this script drives may reach a gateway: every POST the page makes is stubbed below, and this is
        // the belt to that brace.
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
  const base = `http://127.0.0.1:${port}`;
  // The panel is the repo's own server.js, run from this checkout, so the page under test is this tree's code.
  const { spawn } = await import("node:child_process");
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PANEL_CONFIG: configPath, HERMES_HOME: home, PANEL_TOKEN: "" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const log = [];
  child.stdout.on("data", (d) => log.push(...String(d).split(/\r?\n/).filter(Boolean)));
  child.stderr.on("data", (d) => log.push(...String(d).split(/\r?\n/).filter(Boolean)));
  const up = await waitFor(async () => (await fetch(`${base}/api/health`)).ok, { timeoutMs: 40_000, what: "the sandbox panel to answer /api/health" });
  if (!up) {
    child.kill();
    throw new Error(`the sandbox panel never came up on ${base}\n${log.slice(-15).join("\n")}`);
  }
  return { base, child };
}

async function stopSandbox(child) {
  if (!child) return;
  const done = new Promise((resolve) => {
    child.once("exit", resolve);
    child.kill();
    setTimeout(resolve, 8000).unref?.();
  });
  await done;
}

// The page-side probe: two cards in the page's own state, rendered by the shipped renderJobs; every box read
// through readBox; every POST stubbed and recorded. Registered before the page navigates.
const probeScript = ({ threadA, threadB }) => {
  const realFetch = window.fetch.bind(window);
  const probe = { posts: [], confirm: false, done: null, refuse: null };
  window.__probe = probe;
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  const chips = () => window.WMApp.board.pasteChips;
  const boxOf = (thread) => document.querySelector(`.reply-box[data-reply="${thread}"]`);
  probe.read = (thread) => chips().readBox(boxOf(thread));
  probe.chips = (thread) => document.querySelectorAll(`.reply-box[data-reply="${thread}"] .paste-chip`).length;
  probe.stores = (thread) => ({
    draft: state.replyDrafts[thread] || "",
    box: chips().readBox(boxOf(thread)),
    modelKeys: [...state.boxModels.keys()],
    chipsInState: [...state.pasteChips.keys()],
    persisted: sessionStorage.getItem("wtgui.chipDrafts") || "",
  });
  probe.focus = (thread) => {
    const box = boxOf(thread);
    if (!box) return false;
    box.focus();
    return true;
  };
  probe.blur = () => document.activeElement?.blur?.();
  probe.caretAtEnd = (thread) => {
    const box = boxOf(thread);
    if (!box) return false;
    return chips().caretOffset(box) === chips().readBox(box).length;
  };
  probe.paste = (thread, payload) => {
    const box = boxOf(thread);
    if (!box) return false;
    box.focus();
    const dt = new DataTransfer();
    dt.setData("text/plain", payload);
    let ev = null;
    try {
      ev = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
    } catch {
      ev = null;
    }
    if (!ev || ev.clipboardData !== dt) {
      ev = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(ev, "clipboardData", { value: dt });
    }
    box.dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  // The two prefill shapes the owner chip writes, with the writer each one uses:
  //   public/app.js        `openRegarding`      -> writeBox(text) + focus + caret at the end (no input event)
  //   public/assistant.js  `openQuestionAbout`  -> writeBox(text) + an `input` event (so it becomes a draft)
  probe.prefill = (thread, text, asDraft) => {
    const box = boxOf(thread);
    if (!box) return false;
    chips().writeBox(box, text);
    if (asDraft) box.dispatchEvent(new Event("input", { bubbles: true }));
    box.focus({ preventScroll: true });
    chips().setCaretOffset(box, chips().readBox(box).length);
    return chips().readBox(box);
  };
  // Fire and DO NOT await: a send is a POST the page is holding open, and what a repaint does while that is in
  // flight is half of what this script measures.
  probe.sendPreset = (thread, text) => {
    probe.done = null;
    window.sendReply(thread, text).then((ok) => {
      probe.done = ok;
    });
  };
  probe.detach = (thread) => {
    document.querySelector(`.job[data-thread="${thread}"]`)?.remove();
    return !boxOf(thread);
  };
  const job = (thread, id) => ({
    id,
    thread,
    turn: 1,
    status: "done",
    prompt: "the turn before the send",
    displayPrompt: "the turn before the send",
    cwd: null,
    worktree: false,
    runId: null,
    startedAt: new Date(Date.now() - 90_000).toISOString(),
    endedAt: new Date(Date.now() - 30_000).toISOString(),
    model: "probe/model",
    lines: [],
    artifacts: [],
    attachments: [],
    subagents: [],
  });
  // `keep` draws a card WITHOUT resetting the draft stores: that is the reload's own path (sessionStorage and
  // state survive, the card is drawn fresh and restoreReplyDraft/restorePersistedBox decide what comes back).
  probe.card = (thread, keep = false) => {
    document.activeElement?.blur?.();
    // One done turn for this thread and NOTHING else: a stubbed send leaves a "running" turn behind, and that
    // turn would replace the card's Send reply button with Steer turn for every later case.
    for (const [id, j] of [...state.jobs]) if ((j.thread || j.id) === thread) state.jobs.delete(id);
    if (!keep) {
      state.replyDrafts[thread] = "";
      state.boxModels.delete(`reply:${thread}`);
    }
    document.querySelector(`.job[data-thread="${thread}"]`)?.remove();
    state.jobs.set(`probe-${thread}`, job(thread, `probe-${thread}`));
    renderJobs();
    return Boolean(boxOf(thread));
  };
  probe.repaint = () => {
    renderJobs();
    return true;
  };
  probe.cards = () => [threadA, threadB].map((t) => probe.card(t, true));
  const replyJob = (thread, text, n) => ({
    id: `probe-reply-${n}`,
    thread,
    turn: 9,
    prompt: text,
    displayPrompt: text,
    status: "running",
    startedAt: new Date().toISOString(),
    cwd: null,
    worktree: false,
    lines: [],
    artifacts: [],
    attachments: [],
    subagents: [],
  });
  window.fetch = async (url, opts = {}) => {
    const u = String(url);
    const method = String((opts && opts.method) || "GET").toUpperCase();
    if (method !== "POST") {
      if (u.includes("/api/state")) return json({ ...(await realFetch(url, opts).then((r) => r.json())), jobs: [...state.jobs.values()] });
      return realFetch(url, opts);
    }
    let body = null;
    try {
      body = opts && opts.body ? JSON.parse(String(opts.body)) : null;
    } catch {
      body = null;
    }
    probe.posts.push({ url: u, body });
    if (probe.confirm) await new Promise((r) => setTimeout(r, probe.confirm));
    // A REFUSAL THE ROUTE WOULD GIVE (queue row 1274): the one answer that makes the page put the words back. Set by
    // the refusal section below; null everywhere else, so every other check posts the accepted turn it always did.
    if (probe.refuse && u.includes(probe.refuse.path)) {
      return new Response(JSON.stringify({ error: probe.refuse.error }), {
        status: probe.refuse.status || 500,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (u.includes("/api/agents/reply")) return json({ job: replyJob((body && body.thread) || threadA, (body && body.text) || "", probe.posts.length) });
    return json({ ok: true });
  };
};

async function browserPhase(pw, base) {
  const pageErrors = [];
  const browser = await pw.chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    await installFakeEventSource(context);
    await context.addInitScript(probeScript, { threadA: THREAD_A, threadB: THREAD_B });
    const page = await context.newPage();
    page.on("pageerror", (e) => pageErrors.push(`pageerror: ${String((e && e.message) || e)}`));
    page.on("console", (m) => {
      if (m.type() === "error") pageErrors.push(`console.error: ${m.text()}`);
    });
    await page.goto(base, { waitUntil: "domcontentloaded" });
    const ready = await page
      .waitForFunction(
        () => typeof window.renderJobs === "function" && typeof window.__probe === "object" && typeof window.WMApp?.board?.pasteChips?.readBox === "function",
        null,
        { timeout: 30_000 },
      )
      .then(() => true)
      .catch(() => false);
    ok("browser: the page is loaded, with the draft contract installed", ready);
    if (!ready) return;
    // The two names the fix is: measured separately from the page being up, so a run against a tree that does not
    // carry them still drives every behaviour below and FAILS there instead of skipping.
    ok("browser: ONE clear is installed for the send", await page.evaluate(() => typeof window.clearSentDraft === "function"));
    ok("browser: the paste-chip module publishes the send's own mirror clear", await page.evaluate(() => typeof window.WMApp.board.pasteChips.forgetReplyDraft === "function"));

    // ---- THE COMPOSER HAS TO BE ON SCREEN BEFORE ANYTHING CAN TYPE INTO IT (queue row 1274) -------------------
    // These probe threads have `cwd: null` and `worktree: false`, so the page files their cards in `#jobs`, inside the
    // Unattached agents card. That card STARTS MINIMIZED (public/app.js `FIXED_DEFAULT_COLLAPSED`, and `section.project.
    // fixed-collapsed > *:not(.project-head) { display: none }` in public/board-table.css), so every box in it was
    // present in the DOM, zero by zero in layout, and unfocusable: `focus()` left the caret on the page body,
    // `keyboard.type` typed into nothing, and the old script then waited 30s for a Send reply button that has no box to
    // sit in. That is the "sandbox box takes no typing" this run reported, and it is the page being faithful: a reader
    // opens the card too. So the harness presses the card's own head, exactly as a reader does, and measures the box.
    const agentsOpen = await page.evaluate(() => {
      const sec = document.getElementById("agents");
      return Boolean(sec) && !sec.classList.contains("fixed-collapsed");
    });
    if (!agentsOpen) await page.click('[data-toggle-fixed="agents"]');
    await page.waitForTimeout(250);
    ok(
      "browser: the Unattached agents card is open, so its composer has layout",
      await page.evaluate(() => {
        const sec = document.getElementById("agents");
        return Boolean(sec) && !sec.classList.contains("fixed-collapsed");
      }),
    );

    const selA = `.job[data-thread="${THREAD_A}"] .reply-box`;
    const readA = () => page.evaluate((t) => window.__probe.read(t), THREAD_A);
    const readB = () => page.evaluate((t) => window.__probe.read(t), THREAD_B);
    const storeA = () => page.evaluate((t) => window.__probe.stores(t), THREAD_A);
    const storeB = () => page.evaluate((t) => window.__probe.stores(t), THREAD_B);
    // THE CARD IS RE-MINIMIZED BY EVERY RELOAD. `defaultFixedCollapse` (public/app.js) writes the shipped default into
    // `wm.collapsedFixed` and SAVES it, so the two reloads below (and any later one) come back with the Unattached
    // agents card folded again. Every card draw goes through here, so the section is opened the same way the first
    // time was: the card's own head press, never a class written from the harness.
    const ensureAgentsOpen = async () => {
      const open = await page.evaluate(() => {
        const sec = document.getElementById("agents");
        return Boolean(sec) && !sec.classList.contains("fixed-collapsed");
      });
      if (open) return true;
      await page.click('[data-toggle-fixed="agents"]');
      await page.waitForTimeout(200);
      return page.evaluate(() => {
        const sec = document.getElementById("agents");
        return Boolean(sec) && !sec.classList.contains("fixed-collapsed");
      });
    };
    const card = async (thread, keep = false) => {
      await ensureAgentsOpen();
      const made = await page.evaluate(([t, k]) => window.__probe.card(t, k), [thread, keep]);
      await page.waitForTimeout(200);
      return made;
    };
    const repaint = async () => {
      await page.evaluate(() => window.__probe.repaint());
      await page.waitForTimeout(220);
    };
    const typeIn = async (thread, text) => {
      await page.evaluate((t) => window.__probe.focus(t), thread);
      await page.keyboard.type(text);
      await page.waitForTimeout(150);
    };
    const paste = async (thread, text) => {
      await page.evaluate(([t, p]) => window.__probe.paste(t, p), [thread, text]);
      await page.waitForTimeout(220);
    };
    const blur = () => page.evaluate(() => window.__probe.blur());
    const clickSend = async (thread) => {
      await page.click(`.btn-reply[data-thread="${thread}"]`);
      await page.waitForTimeout(450);
    };
    const pasti = async () => page.evaluate(() => window.__probe.posts.map((p) => p.body && p.body.text));
    const resetPosts = () => page.evaluate(() => {
      window.__probe.posts.length = 0;
    });

    // ============ (1) a plain typed draft, sent from the card's own Send reply button ============
    console.log("\n== (1) a plain typed draft, real Send reply press ==");
    ok("the card renders with its reply box", await card(THREAD_A));
    // THE ONE STOP THAT USED TO BE SILENT. If the composer has no layout, `focus()` cannot take the caret and
    // `keyboard.type` types into the page body: every check below would read an empty box, and the old script went on
    // to wait 30s for a button that has no box to sit in. Measured here so the reason is printed as a SKIP (counted
    // apart from a pass, exit 2) instead of a run that stops with three lines and no verdict.
    const firstBox = await page.evaluate((t) => {
      const box = document.querySelector(`.reply-box[data-reply="${t}"]`);
      if (!box) return null;
      const r = box.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    }, THREAD_A);
    if (!firstBox || !firstBox.w || !firstBox.h) {
      const where = await page.evaluate(() => {
        const job = document.querySelector("#jobs .job");
        const sec = document.getElementById("agents");
        return { sectionClass: sec?.className || null, jobsDisplay: job ? getComputedStyle(job.closest("#jobs") || job).display : null };
      });
      reportSkip(
        "sections (1) to (8): typing, pasting and the two send presses",
        `the composer is in the DOM but has no layout (${firstBox ? `${firstBox.w}x${firstBox.h}` : "no box"}), so nothing can be typed into it: ${JSON.stringify(where)}`,
      );
      return;
    }
    await typeIn(THREAD_A, "plain typed draft, please run the thing");
    eq("(1) the box holds the draft before the press", await readA(), "plain typed draft, please run the thing");
    await clickSend(THREAD_A);
    eq("(1) what was POSTed is the draft", (await pasti()).slice(-1)[0], "plain typed draft, please run the thing");
    eq("(1) the box is EMPTY after the send", await readA(), "");
    await repaint();
    eq("(1) and EMPTY after a forced repaint", await readA(), "");
    let s = await storeA();
    eq("(1) no draft in the map", s.draft, "");
    eq("(1) nothing in the paste-chip mirror", s.modelKeys, []);
    eq("(1) nothing in sessionStorage", s.persisted, "");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof window.renderJobs === "function" && window.__probe, null, { timeout: 30_000 });
    await page.waitForTimeout(500);
    await card(THREAD_A, true);
    eq("(1) and EMPTY after the page reloads", await readA(), "");

    // ============ (2) a chip-bearing (pasted) draft ============
    console.log("\n== (2) a 40-line paste collapsed into a chip, then sent ==");
    ok("the card is back", await card(THREAD_A));
    await paste(THREAD_A, PASTE);
    await typeIn(THREAD_A, " and the prose around the chip");
    eq("(2) one chip in the box", await page.evaluate((t) => window.__probe.chips(t), THREAD_A), 1);
    const chipIdsBefore = (await storeA()).chipsInState;
    ok("(2) the chip's text is held in state before the send", chipIdsBefore.length === 1, chipIdsBefore);
    await clickSend(THREAD_A);
    eq("(2) what was POSTed carries the pasted block in place", (await pasti()).slice(-1)[0], `${PASTE} and the prose around the chip`);
    eq("(2) the box is EMPTY after the send", await readA(), "");
    await repaint();
    eq("(2) and EMPTY after a forced repaint", await readA(), "");
    eq("(2) and the chip is gone from the box", await page.evaluate((t) => window.__probe.chips(t), THREAD_A), 0);
    s = await storeA();
    eq("(2) no draft in the map", s.draft, "");
    eq("(2) no model for the thread", s.modelKeys, []);
    eq("(2) the sent paste is no longer held in state", s.chipsInState, []);
    eq("(2) nothing in sessionStorage", s.persisted, "");
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForFunction(() => typeof window.renderJobs === "function" && window.__probe, null, { timeout: 30_000 });
    await page.waitForTimeout(500);
    await card(THREAD_A, true);
    eq("(2) and EMPTY after the page reloads", await readA(), "");
    eq("(2) the reload brought back no chip", await page.evaluate((t) => window.__probe.chips(t), THREAD_A), 0);

    // ============ (3) the owner chip's prefill, both shapes ============
    console.log("\n== (3) the owner chip's prefill lands, survives unsent, and is gone after a send ==");
    ok("the card is back", await card(THREAD_A));
    await resetPosts();
    eq("(3) 'Regarding ...' lands in the box", await page.evaluate(([t, x]) => window.__probe.prefill(t, x, false), [THREAD_A, REGARDING]), REGARDING);
    ok("(3) with the caret at the end of it", await page.evaluate((t) => window.__probe.caretAtEnd(t), THREAD_A));
    await clickSend(THREAD_A);
    eq("(3) the prefill is what was POSTed", (await pasti()).slice(-1)[0], REGARDING.trim());
    await repaint();
    eq("(3) the box is EMPTY after the send and a repaint", await readA(), "");
    eq("(3) nothing left in the mirror", (await storeA()).modelKeys, []);
    ok("the card is back", await card(THREAD_A));
    await resetPosts();
    eq("(3) the task question lands in the box", await page.evaluate(([t, x]) => window.__probe.prefill(t, x, true), [THREAD_A, QUESTION]), QUESTION);
    await repaint();
    eq("(3) an UNSENT prefill still comes back after a repaint", await readA(), QUESTION);
    await clickSend(THREAD_A);
    eq("(3) the task question is what was POSTed", (await pasti()).slice(-1)[0], QUESTION.trim());
    await repaint();
    eq("(3) and it is EMPTY after the send and a repaint", await readA(), "");
    eq("(3) nothing left in the map", (await storeA()).draft, "");

    // ============ (4) an unsent chip draft in ANOTHER composer ============
    console.log("\n== (4) an unsent draft in a different composer survives the same repaint ==");
    ok("thread A's card is back", await card(THREAD_A));
    ok("thread B's card is up too", await card(THREAD_B));
    await paste(THREAD_B, PASTE);
    await typeIn(THREAD_B, " and B's own prose");
    eq("(4) B's box holds the draft with its chip", await readB(), `${PASTE} and B's own prose`);
    await typeIn(THREAD_A, "a reply from A");
    await clickSend(THREAD_A);
    await repaint();
    eq("(4) A is empty", await readA(), "");
    eq("(4) B still holds its unsent draft after the same repaint", await readB(), `${PASTE} and B's own prose`);
    eq("(4) and B still has its chip", await page.evaluate((t) => window.__probe.chips(t), THREAD_B), 1);
    ok("(4) B's draft is still the panel's draft", (await storeB()).draft === `${PASTE} and B's own prose`);
    ok("(4) B's mirror entry is untouched", (await storeB()).modelKeys.includes(`reply:${THREAD_B}`), (await storeB()).modelKeys);

    // ============ (5) a preset send must not wipe the reader's newer draft ============
    console.log("\n== (5) a preset send (the queue's drain / Retry / Continue) with a newer draft in the box ==");
    ok("thread A's card is back", await card(THREAD_A));
    await typeIn(THREAD_A, "the NEXT message, typed while the held reply goes out");
    await blur();
    const newer = "the NEXT message, typed while the held reply goes out";
    eq("(5) the newer draft is in the box", await readA(), newer);
    await page.evaluate((t) => window.__probe.sendPreset(t, "the held reply that was queued"), THREAD_A);
    await page.waitForTimeout(500);
    await repaint();
    eq("(5) the newer, unsent draft survives the repaint", await readA(), newer);
    eq("(5) and it is still the panel's draft", (await storeA()).draft, newer);
    eq("(5) the held reply was the one sent", (await pasti()).slice(-1)[0], "the held reply that was queued");
    // the same shape with a chip in the newer draft
    ok("thread A's card is back", await card(THREAD_A));
    await paste(THREAD_A, PASTE);
    await typeIn(THREAD_A, " B's style: a chip in the newer draft");
    await blur();
    await page.evaluate((t) => window.__probe.sendPreset(t, "another held reply"), THREAD_A);
    await page.waitForTimeout(500);
    await repaint();
    eq("(5) a chipped newer draft survives too", await readA(), `${PASTE} B's style: a chip in the newer draft`);
    eq("(5) with its chip", await page.evaluate((t) => window.__probe.chips(t), THREAD_A), 1);

    // ============ (6) a send whose card is NOT in the document when the response lands ============
    console.log("\n== (6) the send's card is out of the document while the POST is open ==");
    ok("thread A's card is back", await card(THREAD_A));
    await paste(THREAD_A, PASTE);
    await typeIn(THREAD_A, " and the reader's own prose");
    await blur();
    const sentWithChip = `${PASTE} and the reader's own prose`;
    eq("(6) the box holds the text that will go out, with its chip", await readA(), sentWithChip);
    await page.evaluate(() => {
      window.__probe.confirm = 700;
    });
    await page.evaluate(([t, text]) => window.__probe.sendPreset(t, text), [THREAD_A, sentWithChip]);
    await page.waitForTimeout(150);
    ok("(6) the card is detached for the length of the POST", await page.evaluate((t) => window.__probe.detach(t), THREAD_A));
    await page.waitForTimeout(1200);
    await page.evaluate(() => {
      window.__probe.confirm = false;
    });
    // THE MOMENT THE READER SEES: the response has landed and the box has been rebuilt from the mirror. This is
    // the row's screenshot - the answer on screen above a composer holding the words that were just sent.
    const landed = await storeA();
    eq("(6) the sent text is not in the rebuilt box when the response lands", landed.box, "");
    eq("(6) and no model is left for the thread at that moment", landed.modelKeys.includes(`reply:${THREAD_A}`), false);
    ok("(6) and none for it in sessionStorage at that moment", !landed.persisted.includes(`reply:${THREAD_A}`), landed.persisted.length);
    await repaint();
    eq("(6) the sent text is not back in the box after the rebuild", await readA(), "");
    s = await storeA();
    eq("(6) no model left for the thread", s.modelKeys.includes(`reply:${THREAD_A}`), false);
    ok("(6) and none for it in sessionStorage", !s.persisted.includes(`reply:${THREAD_A}`), s.persisted.length);
    ok("(6) the send itself was accepted", (await page.evaluate(() => window.__probe.done)) === true);

    // ============ (7) the source contract ============
    console.log("\n== (7) cleared on the PRESS, given back only on a refusal ==");
    // sendReply, steerTurn and the one clear were cut out of app.js into public/board/replies.js (cut 2 of the eight
    // in docs/reports/module-separation-2026-11-28.html), and row 1271 split that file into the pieces the shell loads
    // before its barrel, so the source contract is read from the whole module: barrel and pieces, in page order.
    const repliesSrc = readRepliesModule();
    const chipsSrc = readSource("public/board/paste-chips.js");
    const appSrc = readSource("public/app.js");
    const sendBody = repliesSrc.slice(repliesSrc.indexOf("async function sendReply("), repliesSrc.indexOf("async function steerTurn("));
    const steerBody = repliesSrc.slice(repliesSrc.indexOf("async function steerTurn("));
    const clearBody = repliesSrc.slice(repliesSrc.indexOf("function clearSentDraft("), repliesSrc.indexOf("function restoreBoxDraftFor("));
    eq("(7) one definition of the clear", (repliesSrc.match(/function clearSentDraft\(/g) || []).length, 1);
    ok("(7) it clears the map, the mirror and the DOM", /state\.replyDrafts\[bound\] = ""/.test(repliesSrc) && /forgetReplyDraft\(bound, text\)/.test(repliesSrc) && /writeBox\(el, ""\)/.test(repliesSrc));
    ok("(7) the clear is per box, never all-or-nothing", !/boxes\.some\(/.test(clearBody) && /if \(held && held !== text\) continue;/.test(clearBody));
    ok("(7) the restore asks the same predicate the clear just wrote", /function restoreBoxDraftFor\(box\)/.test(repliesSrc) && /restoreBoxDraftFor\(box\)/.test(appSrc));
    // THE ORDER ROW 1271 ASKED FOR: the press clears the box, the map and the mirror BEFORE the request, and the turn
    // still carries the words that were typed, which is why `text` is built first.
    ok("(7) the turn's text is built before the clear", sendBody.indexOf("const text = typed + attached;") > 0 && sendBody.indexOf("const text = typed + attached;") < sendBody.indexOf("if (pressSend) clearSentDraft("));
    ok("(7) a press clears before any request is made", sendBody.indexOf("if (pressSend) clearSentDraft(") > 0 && sendBody.indexOf("if (pressSend) clearSentDraft(") < sendBody.indexOf("await apiFetch("));
    ok("(7) a preset keeps its clear on the panel's acceptance", sendBody.indexOf("if (!pressSend) clearSentDraft(") > sendBody.indexOf("throw new Error("));
    ok("(7) a refusal gives the draft back into the box the press came from", (sendBody.match(/restoreSentDraft\(bound, typed, target\)/g) || []).length >= 2);
    ok("(7) the steer clears on its press and restores on a refusal too", /clearSentDraft\(replyBoundTo\(target, thread\), typed, target\);/.test(steerBody) && /restoreSentDraft\(replyBoundTo\(target, thread\), typed, target\);/.test(steerBody));
    ok("(7) the queue press and both steer paths use the same one", (repliesSrc.match(/clearSentDraft\(/g) || []).length >= 4, (repliesSrc.match(/clearSentDraft\(/g) || []).length);
    ok("(7) one thread's two boxes resolve through the one press resolver", /function pressBoxFor\(thread, node = null\)/.test(repliesSrc) && /const target = pressedBox \|\| document\.querySelector/.test(sendBody));
    ok("(7) the mirror clear is keyed on the thread, not a node", /function forgetReplyDraft\(thread, text = null\)/.test(chipsSrc) && /const key = `reply:\$\{t\}`/.test(chipsSrc));

    // ============ (8) a REFUSED press: the words come back with the warning, one press resends ============
    // Row 1271's fix has two halves and the second one is the half a reader only ever sees on a bad day: the press
    // clears the box at once, and a route that REFUSES the turn puts the same words back into the same box, beside
    // the card's own [data-reply-warn] line, so one press resends them and nothing went out twice. The source contract
    // in (7) says the call is there; this section is the page actually doing it, which is what the split into
    // public/board/replies/{drafts,queue,render,send}.js could have broken without any unit test noticing.
    console.log("\n== (8) a refused press gives the draft back, with the warning ==");
    ok("thread A's card is back", await card(THREAD_A));
    const REFUSED = "the reply that the gateway refuses";
    await typeIn(THREAD_A, REFUSED);
    eq("(8) the box holds it before the press", await readA(), REFUSED);
    await page.evaluate(() => {
      window.__probe.done = null;
      window.__probe.refuse = { path: "/api/agents/reply", error: "the gateway is unreachable", status: 500 };
    });
    await clickSend(THREAD_A);
    eq("(8) the refused press reached the route with those words", (await pasti()).slice(-1)[0], REFUSED);
    eq("(8) the box CLEARED on the press and was given the words back", await readA(), REFUSED);
    eq(
      "(8) the warning beside it names the refusal",
      await page.evaluate((t) => document.querySelector(`[data-reply-warn="${CSS.escape(t)}"]`)?.textContent || "", THREAD_A),
      "reply failed: the gateway is unreachable",
    );
    eq("(8) the draft map holds the words again, so a repaint cannot lose them", (await storeA()).draft, REFUSED);
    await repaint();
    eq("(8) a repaint keeps them in the box", await readA(), REFUSED);
    // ...and ONE press resends exactly those words: the refusal left nothing to retype and nothing was sent twice.
    await page.evaluate(() => {
      window.__probe.refuse = null;
    });
    await resetPosts();
    await clickSend(THREAD_A);
    eq("(8) the second press posts the same words", (await pasti()).slice(-1)[0], REFUSED);
    eq("(8) and the box is empty because it was accepted this time", await readA(), "");
    eq("(8) the map is empty too", (await storeA()).draft, "");

    // ============ page health ============
    console.log("\n== (9) the page's own console stayed quiet ==");
    eq("(9) no page errors", pageErrors, []);
  } finally {
    await browser.close().catch(() => {});
  }
}

// ---- boot ----------------------------------------------------------------------------------------------
console.log("THE SENT DRAFT STAYS SENT - row 301's composer draft, sent and re-read");
const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-HALF-NOT-RUN: no Playwright install found (see tools/browser.mjs)");
  process.exitCode = 2;
} else {
  let child = null;
  try {
    const sandbox = await startSandbox();
    child = sandbox.child;
    note(`sandbox panel on ${sandbox.base}`);
    await browserPhase(pw, sandbox.base);
  } catch (e) {
    failures += 1;
    console.log(`THREW  ${String(e && e.stack ? e.stack : e)}`);
  } finally {
    await stopSandbox(child);
    await sleep(200);
    // A SKIP IS NEVER COUNTED AS A PASS (queue row 1274). The line says how many checks ran and answered, how many
    // failed, and how many could not run at all; a run carrying a skip exits 2, the missing-Playwright path's own
    // "a half that never ran" code, so a gate or a reader cannot read it green.
    console.log(`\n${checks - failures}/${checks} checks passed${skips ? `, ${skips} SKIPPED - not proven` : ""}`);
    process.exitCode = failures ? 1 : skips ? 2 : 0;
  }
}
