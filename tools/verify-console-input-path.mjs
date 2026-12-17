#!/usr/bin/env node
// VERIFY: the agent console's input path is lag free, and Shift+Enter lands a newline on the first press.
//
//   node tools/verify-console-input-path.mjs                       # the panel at 127.0.0.1:7331
//   node tools/verify-console-input-path.mjs --serve .             # THIS checkout's public/, live data
//   node tools/verify-console-input-path.mjs --url http://127.0.0.1:7331 --json <file>
//
// WHY. The reader reported that typing in an agent's input box was laggy and that a newline took several presses
// before it landed. The input path used to read layout per keystroke (getComputedStyle + scrollHeight +
// getBoundingClientRect, plus six more boxes from the anchor's touch handler), and the newline gesture has moved
// twice since: row 934 made Ctrl+Enter a newline, and row 1165 (PR #1292) put the steer back on that chord for a
// card that DRAWS the Steer turn button - one press runs the button's own path, steerFromBox -> steerTurn. On a
// card with no Steer offered Ctrl+Enter keeps row 934's newline, and Shift+Enter is always the reader's own line.
// This tool drives the real reply box in the assistant chat pane, traces the renderer, and prints PASS/FAIL for the
// claims:
//
//   (a) 200 keystrokes, p95 keydown-to-paint under 16 ms;
//   (b) Shift+Enter inserts exactly one newline on the FIRST press, 20 times in a row;
//   (c) a 5,000 character paste does not block over 100 ms;
//   (d) every key reaches the box (200 input events), and no main-thread task over 50 ms runs inside the typing;
//   (e) the three states docs/reports/console-input-path-2.0.0.html names - the caret on body, a Queue press holding
//       the thread, and a card rebuilt before the press. The two where the press does NOT reach the box (the caret
//       is on body, or the box is read-only mid-press) are the DOCUMENT-LEVEL NET, which row 934 made and row 1165
//       kept as Ctrl/Cmd+Enter-only: from outside the box the chord is always a line and never a second way to
//       steer, so those two arms press Ctrl+Enter and assert it started nothing. The arm where the box does answer
//       its own keys (the rebuilt card) is the reader's newline and presses Shift+Enter;
//   (f) the reader's own sequence with real key events: type a word, ONE Shift+Enter with no pause, type another -
//       the press leaves a caret LINE below the first, the second word lands on that line, and the caret sits at
//       the end, every round;
//   (g) the chord matrix on the shipped page, on cards the renderer drew: Enter holds the reply while a Queue reply
//       is offered and sends when it is not, Ctrl+Enter steers when the card offers a Steer turn and adds exactly one
//       newline when it does not. Driven in a context of its own (the stream's `jobs` broadcast replaces state.jobs
//       wholesale, so a card fabricated on the live page can be deleted by a broadcast that has nothing to do with
//       this check), with every route that could send, hold or steer held and recorded.
//
// The panel's own background work is paused for the window (Settings > Pause, the page's own control): a board
// reorder or a streaming turn landing inside a burst is a different row's cost. POSTs that would send, queue or
// steer are held by the harness and never reach the server.
//
// "keydown to paint" is the first Paint of the frame that carries the key, minus the keydown's own timestamp,
// rounded to 0.01 ms. The compositor's DrawFrame is reported beside it: it adds the display's cadence (one frame at
// 60 Hz), which is not a cost the page controls. A blank page measures 15.4 to 15.7 ms on this instrument.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { withBrowser, loadPlaywright, notRun } from "./browser.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : d;
};
const BASE = String(opt("url", process.env.PANEL_URL || "http://127.0.0.1:7331")).replace(/\/$/, "");
const SERVE = opt("serve", null) ? path.resolve(opt("serve", null)) : null;
const JSON_OUT = opt("json", null);
const KEYS = Number(opt("keys", "200")) || 200;
const PRESSES = Number(opt("presses", "20")) || 20;
const TYPING_ROUNDS = Number(opt("typing", "5")) || 5;
const PASTE_CHARS = Number(opt("paste", "5000")) || 5000;
const MIME = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};
if (SERVE && !existsSync(path.join(SERVE, "public", "index.html"))) {
  console.error(`--serve ${SERVE} has no public/index.html: refusing to measure the panel's own files instead`);
  process.exit(2);
}

const playwright = loadPlaywright();
if (!playwright) {
  console.log(notRun("the console input path", "no Playwright install found (set PANEL_PLAYWRIGHT_ROOT)"));
  process.exit(2);
}

const checks = [];
function check(ok, label, detail = "") {
  checks.push({ ok: Boolean(ok), label, detail: String(detail) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `: ${detail}` : ""}`);
}
const q = (v, p) => {
  const s = v.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!s.length) return null;
  return +s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))].toFixed(2);
};

function parseFrame(events, sinceTs = null) {
  const kdAll = events.filter((e) => e.name === "EventDispatch" && e.args?.data?.type === "keydown" && e.pid);
  const pid = kdAll[0]?.pid;
  const tid = kdAll[0]?.tid;
  const keydowns = kdAll.filter((k) => sinceTs == null || k.ts >= sinceTs).sort((a, b) => a.ts - b.ts);
  const paints = events.filter((e) => e.name === "Paint" && e.pid === pid && typeof e.ts === "number").sort((a, b) => a.ts - b.ts);
  const draws = events.filter((e) => e.name === "DrawFrame" && e.pid === pid && typeof e.ts === "number").map((e) => e.ts).sort((a, b) => a - b);
  const paintStart = [];
  const paintEnd = [];
  const compositor = [];
  for (const k of keydowns) {
    const p = paints.find((x) => x.ts >= k.ts);
    if (p) {
      paintStart.push((p.ts - k.ts) / 1000);
      paintEnd.push((p.ts + (p.dur || 0) - k.ts) / 1000);
    }
    const d = draws.find((x) => x >= k.ts);
    if (d != null) compositor.push((d - k.ts) / 1000);
  }
  const runs = events.filter((e) => e.name === "RunTask" && e.pid === pid && e.tid === tid && (e.dur || 0) > 16000 && (sinceTs == null || e.ts >= sinceTs));
  const tasks = runs.map((t) => {
    const inside = events.filter((e) => e.pid === pid && e.tid === tid && e.ts >= t.ts && e.ts + (e.dur || 0) <= t.ts + t.dur);
    const call = inside.filter((e) => e.name === "FunctionCall" && e.args?.data?.url).sort((a, b) => (b.dur || 0) - (a.dur || 0))[0];
    const ev = inside.filter((e) => e.name === "EventDispatch").sort((a, b) => (b.dur || 0) - (a.dur || 0))[0];
    return {
      ms: +((t.dur || 0) / 1000).toFixed(2),
      fn: call?.args?.data?.functionName || null,
      url: String(call?.args?.data?.url || "").replace(BASE, ""),
      line: call?.args?.data?.lineNumber ?? null,
      event: ev?.args?.data?.type || null,
    };
  });
  return { keys: keydowns.length, paintStart, paintEnd, compositor, tasks };
}

async function trace(session, fn) {
  const events = [];
  const got = (e) => events.push(...e.value);
  session.on("Tracing.dataCollected", got);
  const done = new Promise((res) => session.once("Tracing.tracingComplete", res));
  await session.send("Tracing.start", {
    categories: "devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame,blink.user_timing,v8.execute",
    transferMode: "ReportEvents",
  });
  try {
    await fn();
  } finally {
    await session.send("Tracing.end");
    await done;
    session.off("Tracing.dataCollected", got);
  }
  return events;
}

const verdict = await withBrowser(async ({ page, context, withPage }) => {
  const posts = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posts.push(r.url().replace(BASE, ""));
  });
  if (SERVE) {
    const root = path.join(SERVE, "public");
    await page.route(`${BASE}/**`, async (route) => {
      const url = new URL(route.request().url());
      const rel = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
      const file = path.resolve(root, rel);
      if (!file.startsWith(path.resolve(root) + path.sep)) return route.continue();
      try {
        return await route.fulfill({ status: 200, contentType: MIME[path.extname(file).toLowerCase()] || "application/octet-stream", body: readFileSync(file) });
      } catch {
        return route.continue();
      }
    });
  }
  // Nothing the harness presses may send, queue or steer: hold every route that could.
  for (const p of ["**/api/agents/reply", "**/api/assistant/say", "**/api/jobs/steer", "**/api/held-replies"]) {
    await page.route(p, async (route) => {
      await new Promise((r) => setTimeout(r, 300));
      return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "held by verify-console-input-path" }) });
    });
  }
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  const result = { base: BASE, serve: SERVE, errors, posts: null };

  const ready = await page
    .goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 45_000 })
    .then(() => page.waitForFunction(() => (typeof state !== "undefined" ? state.projects.size > 0 && state.jobs.size > 0 : false), { timeout: 60_000 }))
    .then(() => true)
    .catch(() => false);
  if (!ready) {
    console.log(notRun("the console input path", "the panel did not reach a loaded board (projects and jobs)"));
    return { ...result, notRun: true };
  }
  if (!(await page.evaluate(() => Boolean(state.assistantOpen)))) await page.click("#btn-assistant");
  await page.waitForFunction(
    () => [...document.querySelectorAll('#assistant [data-subpane="chat"] .reply-box[data-reply]')].some((x) => x.getBoundingClientRect().width > 40 && x.getBoundingClientRect().height > 4),
    { timeout: 30_000 },
  );
  const reply = await page.evaluate(() => {
    const b = [...document.querySelectorAll('#assistant [data-subpane="chat"] .reply-box[data-reply]')].find((x) => x.getBoundingClientRect().width > 40 && x.getBoundingClientRect().height > 4);
    b.focus();
    return b.dataset.reply;
  });
  const paused = await page.evaluate(() => {
    const b = document.getElementById("btn-pause");
    if (!b) return false;
    if (typeof state !== "undefined" && !state.paused) b.click();
    return Boolean(state && state.paused);
  });
  await page.waitForTimeout(1500);
  result.reply = reply;
  result.paused = paused;
  const findBox = () =>
    page.evaluate((r) => {
      const all = [...document.querySelectorAll(".reply-box[data-reply]")].filter((b) => b.dataset.reply === r);
      const b = all.find((x) => x.getBoundingClientRect().width > 40) || all[0] || null;
      if (!b) return null;
      const rc = b.getBoundingClientRect();
      return { x: Math.round(rc.x + 24), y: Math.round(rc.y + 14) };
    }, reply);
  const focus = async () => {
    const at = await findBox();
    if (!at) throw new Error("the reply box left the page");
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(30);
  };
  const text = () =>
    page.evaluate((r) => {
      const all = [...document.querySelectorAll(".reply-box[data-reply]")].filter((b) => b.dataset.reply === r);
      const b = all.find((x) => x.getBoundingClientRect().width > 40) || all[0];
      return b ? b.textContent || "" : "";
    }, reply);
  const clear = async () => {
    await focus();
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Backspace");
    await page.waitForTimeout(100);
  };

  const session = await context.newCDPSession(page);
  await session.send("Performance.enable");

  // (a) and (d): a 200 key burst, traced.
  await clear();
  const letters = "the quick brown fox jumps over the lazy dog 0123456789 ".repeat(8).slice(0, KEYS);
  let inputs = 0;
  const inputCount = () =>
    page.evaluate(() => {
      window.__VIP = { n: 0 };
      document.addEventListener("input", (e) => {
        if (e.target?.closest?.(".reply-box[data-reply]")) window.__VIP.n += 1;
      });
      return 0;
    });
  await inputCount();
  const burstEvents = await trace(session, async () => {
    await page.keyboard.type(letters, { delay: 0 });
    await page.waitForTimeout(120);
  });
  inputs = await page.evaluate(() => window.__VIP.n);
  const burst = parseFrame(burstEvents);
  const row = {
    keys: burst.keys,
    inputs,
    paintStartP95: q(burst.paintStart, 95),
    paintStartP50: q(burst.paintStart, 50),
    paintEndP95: q(burst.paintEnd, 95),
    compositorP95: q(burst.compositor, 95),
    tasks: burst.tasks,
  };
  result.burst = row;
  check(inputs === KEYS, `${KEYS} keystrokes reach the box`, `${inputs} input events`);
  check(row.paintStartP95 != null && row.paintStartP95 < 16, "p95 keydown-to-paint under 16 ms", `p95 ${row.paintStartP95} ms, p50 ${row.paintStartP50} ms (compositor ${row.compositorP95} ms)`);
  const slow = burst.tasks.filter((t) => t.ms > 50);
  check(slow.length === 0, "no long task over 50 ms during typing", slow.length ? slow.map((t) => `${t.ms} ms ${t.event || t.fn || ""} ${t.url}:${t.line}`).join("; ") : "0 tasks over 50 ms");

  // (b): Shift+Enter twenty times, one newline each, nothing sent. Shift+Enter is the reader's own line in every
  // state the card can be in, which is why the newline instrument is this key and never Ctrl+Enter: the chord is
  // the Steer turn button's press on a card that offers one (arm (g) proves that half).
  await clear();
  await page.keyboard.type("line one", { delay: 0 });
  await page.waitForTimeout(100);
  const beforeNl = (await text()).split("\n").length - 1;
  let deltaTotal = 0;
  let pressesOk = 0;
  const shiftPostsBefore = posts.length;
  for (let i = 0; i < PRESSES; i += 1) {
    const at = await findBox();
    if (!at) break;
    await page.mouse.click(at.x, at.y);
    const beforeLen = (await text()).length;
    await page.keyboard.press("Shift+Enter");
    await page.waitForTimeout(60);
    const after = await text();
    const delta = after.length - beforeLen;
    if (delta === 1 && after.split("\n").length - 1 === beforeNl + i + 1) {
      pressesOk += 1;
      deltaTotal += 1;
    }
  }
  const shiftPosts = posts.length - shiftPostsBefore;
  result.shiftEnter = { presses: PRESSES, pressesOk, deltaTotal, newlines: (await text()).split("\n").length - 1 - beforeNl, posts: shiftPosts };
  check(pressesOk === PRESSES, `Shift+Enter inserts exactly one newline on the FIRST press, ${PRESSES} times in a row`, `${pressesOk}/${PRESSES} presses added exactly one newline`);
  check(shiftPosts === 0, "Shift+Enter sends nothing", `${shiftPosts} POSTs started`);

  // (e): the three states the 2.0.0 audit names (docs/reports/console-input-path-2.0.0.html). A press whose target is
  // not the box used to do nothing at all. (a) and (b) are that document-level net - row 1165 keeps it a chord of
  // Ctrl/Cmd+Enter only, so it is the key those two press, and it must add exactly one line and start no POST even
  // when the card offers a Steer. (c) is a box that answers its own keys, so it is the reader's line: Shift+Enter.
  const armPress = async (setup, combo) => {
    await clear();
    await page.keyboard.type("arm", { delay: 0 });
    await page.waitForTimeout(80);
    const before = await text();
    const postsBefore = posts.length;
    const armed = await setup();
    // Whether the card this box belongs to offers a Steer right now: the net's own claim is that the chord is never
    // a second way to steer, so an arm run while one WAS offered is the sharper reading, and the detail says which.
    armed.steerOffered = await page.evaluate((r) => {
      const all = [...document.querySelectorAll(".reply-box[data-reply]")].filter((b) => b.dataset.reply === r);
      const box = all.find((x) => x.getBoundingClientRect().width > 40) || all[0];
      return Boolean(box && box.closest(".reply")?.querySelector("[data-steer]"));
    }, reply);
    await page.keyboard.press(combo);
    await page.waitForTimeout(150);
    const after = await text();
    return {
      ...armed,
      added: after.length - before.length,
      newlines: after.split("\n").length - before.split("\n").length,
      started: posts.length - postsBefore,
      active: await page.evaluate(() => document.activeElement?.tagName || "none"),
    };
  };

  // (e1) the caret on body and the text still in the box: the case a human hits.
  const armCaret = await armPress(
    () =>
      page.evaluate(() => {
        if (document.activeElement?.blur) document.activeElement.blur();
        const at = document.activeElement;
        return { away: !(at && at.closest && at.closest(".reply-box")) };
      }),
    "Control+Enter",
  );
  check(
    armCaret.added === 1 && armCaret.newlines === 1 && armCaret.started === 0 && armCaret.away === true,
    "arm (a): the document-level net - Ctrl+Enter with the caret on body adds exactly one newline and starts no POST",
    `${armCaret.added} chars, ${armCaret.newlines} newlines, ${armCaret.started} POSTs, caret on ${armCaret.active}, steer offered ${armCaret.steerOffered}`,
  );

  // (e2) a Queue press in flight: the box is drawn read-only and the guard used to drop every key.
  const armFlight = await armPress(
    () =>
      page.evaluate((r) => {
        state.replyPress.set(r, true);
        paintQueueWait(r);
        const box = document.querySelector(`.reply-box[data-reply="${CSS.escape(r)}"]`);
        return { readOnly: box?.getAttribute("contenteditable") === "false" };
      }, reply),
    "Control+Enter",
  );
  await page.evaluate((r) => {
    state.replyPress.delete(r);
    paintQueueWait(r);
  }, reply);
  check(
    armFlight.added === 1 && armFlight.newlines === 1 && armFlight.started === 0 && armFlight.readOnly === true,
    "arm (b): the newline half sits ABOVE the press guard - Ctrl+Enter while a Queue press holds the thread adds exactly one newline and starts no POST",
    `${armFlight.added} chars, ${armFlight.newlines} newlines, ${armFlight.started} POSTs, read-only ${armFlight.readOnly}, caret on ${armFlight.active}, steer offered ${armFlight.steerOffered}`,
  );

  // (e3) the card rebuilt between the keystroke and the press: one newline, and the node really was replaced.
  const armRebuild = await armPress(
    () =>
      page.evaluate((r) => {
        const sel = `.reply-box[data-reply="${CSS.escape(r)}"]`;
        // The pane draws one host per session, and only the visible one is the card the reader is in.
        const hosts = [...document.querySelectorAll('#assistant [data-subpane="chat"]')];
        const host =
          hosts.find((h) => {
            const b = h.querySelector(sel);
            return b && b.getBoundingClientRect().width > 40;
          }) || hosts.find((h) => h.querySelector(sel));
        const before = host && host.querySelector(sel);
        const card = before && before.closest(".job");
        if (card) delete card.dataset.sig;
        if (typeof window.__assistantRenderChat === "function") window.__assistantRenderChat(r);
        else renderConversation(r);
        const after = host && host.querySelector(sel);
        return { rebuilt: Boolean(before && after && before !== after) };
      }, reply),
    "Shift+Enter",
  );
  check(
    armRebuild.added === 1 && armRebuild.newlines === 1 && armRebuild.started === 0 && armRebuild.rebuilt === true,
    "arm (c): Shift+Enter after a card rebuild adds exactly one newline and starts no POST",
    `${armRebuild.added} chars, ${armRebuild.newlines} newlines, ${armRebuild.started} POSTs, rebuilt ${armRebuild.rebuilt}, caret on ${armRebuild.active}`,
  );
  result.arms = { caret: armCaret, flight: armFlight, rebuild: armRebuild };

  // (f): THE READER'S OWN SEQUENCE with real keyboard events: type a word, ONE Shift+Enter with NO pause, type
  // another word. The second word belongs on the new line, and the caret belongs at the end. Measured on 2.21.7
  // (served bundle 4bf33c2d0feb) in Assistant #2's reply box: "abc" + one press read "abc\n" with the caret at 4,
  // then "def" made the text "abcdef\n" with the caret reading 6 - the typing landed at offset 3, BEFORE the
  // newline, because Blink moves a caret that sits after a trailing break back onto the line above. Asserted on the
  // text ORDER and on the caret after each step, so a fix that only inserts a character cannot pass, and repeated
  // so a fix that works once and not on the second press is still red.
  const boxState = () =>
    page.evaluate((r) => {
      const all = [...document.querySelectorAll(".reply-box[data-reply]")].filter((b) => b.dataset.reply === r);
      const b = all.find((x) => x.getBoundingClientRect().width > 40) || all[0];
      if (!b) return null;
      // The caret's LINE, not only its offset: the box's line boxes and the first line's bottom. A caret that sits
      // after a trailing break has no rect of its own (the engine anchors it in an empty text node, whose collapsed
      // range reads 0,0), so the proof is that a SECOND line box exists below the first and the caret is at the
      // content end, which is that line. The typed state's caret is a normal one and its top must BE that line.
      const sel = window.getSelection();
      const range = sel && sel.rangeCount ? sel.getRangeAt(0) : null;
      const caret = range && range.collapsed ? range.getBoundingClientRect() : null;
      const whole = document.createRange();
      whole.selectNodeContents(b);
      const tops = [...new Set([...whole.getClientRects()].map((x) => +x.top.toFixed(1)))].sort((a, z) => a - z);
      let firstBottom = null;
      for (const kid of b.childNodes) {
        if (kid.nodeType === 3 && kid.data.trim()) {
          const rg = document.createRange();
          rg.setStart(kid, 0);
          rg.setEnd(kid, Math.min(3, kid.data.length));
          firstBottom = +rg.getBoundingClientRect().bottom.toFixed(1);
          break;
        }
      }
      return {
        text: readBox(b),
        caret: caretOffset(b),
        lines: tops.length,
        lastLineTop: tops.length ? tops[tops.length - 1] : null,
        firstBottom,
        caretTop: caret && caret.height ? +caret.top.toFixed(1) : null,
        pads: [...b.childNodes].filter((n) => n.nodeType === 1 && n.tagName === "BR" && n.dataset && n.dataset.linePad).length,
      };
    }, reply);
  const typing = [];
  const typingPostsBefore = posts.length;
  for (let i = 0; i < TYPING_ROUNDS; i += 1) {
    await clear();
    await page.keyboard.type("abc", { delay: 0 });
    await page.keyboard.press("Shift+Enter"); // no pause between the typing and the press
    const pressed = await boxState();
    await page.keyboard.type("def", { delay: 0 }); // no pause between the press and the next word
    typing.push({ pressed, typed: await boxState() });
  }
  const typingPosts = posts.length - typingPostsBefore;
  // The press must leave a caret LINE below the first one, and the next word must land on that line: the line-box
  // geometry is asserted beside the offset, so a fix that inserts a character but leaves the caret on line 1 is red.
  const onTheLineBelow = (s) =>
    s && s.firstBottom != null && s.lastLineTop != null && s.lastLineTop >= s.firstBottom - 1 && s.caret === String(s.text || "").length;
  const typingOk =
    typing.length === TYPING_ROUNDS &&
    typing.every(
      (r) =>
        r.pressed &&
        r.pressed.text === "abc\n" &&
        r.pressed.caret === 4 &&
        r.pressed.pads === 1 &&
        onTheLineBelow(r.pressed) &&
        r.typed &&
        r.typed.text === "abc\ndef" &&
        r.typed.caret === 7 &&
        r.typed.pads === 0 &&
        r.typed.caretTop != null &&
        r.typed.lastLineTop != null &&
        Math.abs(r.typed.caretTop - r.typed.lastLineTop) <= 1.5,
    );
  result.typing = { rounds: TYPING_ROUNDS, cases: typing, posts: typingPosts };
  check(
    typingOk,
    `type, one Shift+Enter leaves a caret line below, and the next word lands on it (${TYPING_ROUNDS} rounds)`,
    typingOk
      ? `${typing.length}/${TYPING_ROUNDS} rounds read "abc\\ndef" with the caret at 7 on the second line ` +
        `(line box ${typing[0].pressed.lastLineTop} vs first line bottom ${typing[0].pressed.firstBottom}), ${typingPosts} POSTs`
      : typing
          .map((r, i) => `round ${i + 1}: press ${JSON.stringify(r.pressed)} then typed ${JSON.stringify(r.typed)}`)
          .join("; "),
  );
  check(typingPosts === 0, "the typing rounds send nothing", `${typingPosts} POSTs started`);

  // (g): THE CHORD MATRIX on the shipped page. Ctrl/Cmd+Enter is the Steer turn button's press while the card
  // DRAWS that button (row 1165: steerFromBox -> steerTurn, the function the click runs) and exactly one newline
  // when it does not; Enter is the Queue reply button's press while the card offers it and Send when it does not.
  // The cards are fabricated in the page's own state.jobs and drawn by the shipped renderJobs, in a context of
  // their own: the stream's `jobs` broadcast replaces state.jobs wholesale, so a card fabricated on the live page
  // can be deleted by a broadcast that has nothing to do with this check. Nothing here reaches a gateway: every
  // route that could send, hold or steer is held by the harness, and the POSTs are recorded.
  const CHORD_THREAD = "verify-chord-matrix-7c1d2e";
  const chords = await withPage(
    async ({ page: mp }) => {
      const mposts = [];
      mp.on("request", (r) => {
        if (r.method() === "POST") mposts.push(r.url().replace(BASE, ""));
      });
      for (const p of ["**/api/agents/reply", "**/api/assistant/say", "**/api/jobs/steer", "**/api/held-replies"]) {
        await mp.route(p, async (route) => {
          await new Promise((r) => setTimeout(r, 60));
          return route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "held by verify-console-input-path" }) });
        });
      }
      const merrors = [];
      mp.on("pageerror", (e) => merrors.push(String((e && e.message) || e)));
      const opened = await mp
        .goto(BASE + "/", { waitUntil: "domcontentloaded", timeout: 45_000 })
        .then(() => mp.waitForFunction(() => typeof window.renderJobs === "function" && Boolean(state.lastSnapshotAt), null, { timeout: 60_000 }))
        .then(() => true)
        .catch(() => false);
      if (!opened) return { ready: false, errors: merrors };
      // One card at a time, in the page's own model. The node goes with the state: a focused host is restored from
      // its own typing snapshot by the render, which would carry the previous state's text into this one.
      const card = (spec) =>
        mp.evaluate((s) => {
          document.activeElement?.blur?.();
          state.jobs.clear();
          state.replyQueue.delete(s.thread);
          state.replyDrafts[s.thread] = "";
          state.boxModels?.delete?.(`reply:${s.thread}`);
          state.jobs.set(s.id, {
            id: s.id,
            thread: s.thread,
            turn: 1,
            status: s.status,
            prompt: "chord matrix - the state under test",
            displayPrompt: "chord matrix - the state under test",
            cwd: null,
            worktree: false,
            worktreePath: null,
            projectPath: null,
            ownerPath: null,
            branch: null,
            runId: s.status === "running" ? "run_chord_probe" : null,
            startedAt: new Date(Date.now() - 90_000).toISOString(),
            endedAt: s.status === "running" ? null : new Date(Date.now() - 30_000).toISOString(),
            model: "probe/model",
            // The steer verdict the store's summary carries on every turn (lib/jobs.js `summary()`): the renderer
            // asks THIS before it draws a Steer turn button, so a fixture that omits it is a card that draws none.
            steerable: s.steerable ? { ok: true, why: null, text: null } : { ok: false, why: "parked", text: null },
            lines: [],
            artifacts: [],
            attachments: [],
            subagents: s.subagents || [],
          });
          renderJobs();
          const node = document.querySelector(`.job[data-thread="${CSS.escape(s.thread)}"]`);
          // A fresh page starts with the fixed cards FOLDED, and a card inside one is a real card the reader cannot
          // see. Opening the section is placement, not behaviour: every check drives the box and the real handler.
          node?.closest("section.project")?.classList.remove("fixed-collapsed");
          node?.scrollIntoView({ block: "center" });
          const box = document.querySelector(`.reply-box[data-reply="${CSS.escape(s.thread)}"]`);
          box?.focus();
          return { box: Boolean(box), steer: Boolean(node?.querySelector("[data-steer]")), queue: Boolean(node?.querySelector("[data-queue-reply]")) };
        }, spec);
      const type = async (text) => {
        await mp.locator(`.reply-box[data-reply="${CHORD_THREAD}"]`).fill(text);
        await mp.waitForTimeout(60);
      };
      const press = async (combo) => {
        await mp.keyboard.press(combo);
        await mp.waitForTimeout(220);
      };
      const read = () =>
        mp.evaluate((t) => {
          const box = document.querySelector(`.reply-box[data-reply="${CSS.escape(t)}"]`);
          return { text: box ? window.WMApp.board.pasteChips.readBox(box) : null, held: (state.replyQueue.get(t) || []).map((q) => q.text) };
        }, CHORD_THREAD);
      const since = (n, frag) => mposts.slice(n).filter((u) => u.includes(frag)).length;

      // (g1) a live turn the store calls steerable: the card draws the Steer turn button, and the chord is that
      // button's press - one POST /api/jobs/steer, nothing held, and no line added to the box.
      const live = await card({ id: "chord-live", thread: CHORD_THREAD, status: "running", steerable: true });
      await type("arm");
      const liveAt = mposts.length;
      await press("Control+Enter");
      const liveRead = await read();
      const liveSteers = since(liveAt, "/api/jobs/steer");
      const liveHeld = since(liveAt, "/api/held-replies");
      check(live.box === true && live.steer === true, "chord (g1): the live card is drawn with the Steer turn button the chord stands for", JSON.stringify(live));
      check(liveSteers === 1, "chord (g1): Ctrl+Enter steers the live turn - one POST /api/jobs/steer", `${liveSteers} steer POSTs`);
      check(liveHeld === 0 && liveRead.text === "arm" && liveRead.held.length === 0, "chord (g1): the steer adds no line and holds nothing", JSON.stringify({ held: liveHeld, text: liveRead.text, queued: liveRead.held }));

      // (g2) Enter while the card offers Queue reply: the Queue reply button's press - the reply is held on the
      // card, no turn starts and nothing is steered.
      await type("hold this for the next turn");
      const queueAt = mposts.length;
      await press("Enter");
      const queueRead = await read();
      const queueHeld = since(queueAt, "/api/held-replies");
      const queueTurns = since(queueAt, "/api/agents/reply") + since(queueAt, "/api/jobs/steer");
      check(queueHeld === 1 && queueTurns === 0, "chord (g2): Enter holds the reply - one POST to the held-replies store, no turn and no steer", JSON.stringify({ held: queueHeld, turns: queueTurns }));
      check(queueRead.text === "" && queueRead.held.includes("hold this for the next turn"), "chord (g2): ...the box is empty and the entry is on the card", JSON.stringify(queueRead));

      // (g3) a live turn the store refuses a steer for (parked): the card draws NO Steer, so the chord is row
      // 934's newline - exactly one line, and no POST at all.
      const parked = await card({ id: "chord-parked", thread: CHORD_THREAD, status: "running", steerable: false });
      await type("arm");
      const parkedAt = mposts.length;
      await press("Control+Enter");
      const parkedRead = await read();
      const parkedPosts = mposts.length - parkedAt;
      check(parked.box === true && parked.steer === false, "chord (g3): the parked card is drawn with no Steer turn button", JSON.stringify(parked));
      check(parkedPosts === 0 && parkedRead.text === "arm\n", "chord (g3): Ctrl+Enter with no Steer offered adds exactly one newline and starts no POST", JSON.stringify({ posts: parkedPosts, text: parkedRead.text }));

      // (g4) a finished turn with nothing waiting: no Steer and no Queue reply, so Enter is Send - one POST
      // /api/agents/reply.
      const idle = await card({ id: "chord-idle", thread: CHORD_THREAD, status: "done", steerable: false });
      await type("send this now");
      const idleAt = mposts.length;
      await press("Enter");
      const idleRead = await read();
      const idleSends = since(idleAt, "/api/agents/reply");
      check(idle.box === true && idle.steer === false && idle.queue === false, "chord (g4): the idle card is drawn with neither a Steer nor a Queue reply", JSON.stringify(idle));
      check(idleSends === 1, "chord (g4): Enter sends - one POST /api/agents/reply", `${idleSends} reply POSTs`);

      check(merrors.length === 0, "chord (g): the matrix page raised no error", merrors.slice(0, 3).join("; ") || "0 page errors");
      return {
        ready: true,
        live: { fixture: live, steers: liveSteers, held: liveHeld, text: liveRead.text },
        queue: { held: queueHeld, turns: queueTurns, text: queueRead.text, queued: queueRead.held },
        parked: { fixture: parked, posts: parkedPosts, text: parkedRead.text },
        idle: { fixture: idle, sends: idleSends, text: idleRead.text },
        errors: merrors,
      };
    },
    { viewport: { width: 1500, height: 1000 } },
  );
  result.chords = chords;
  // The four branches the acceptance names, read off the matrix's own numbers: Enter holds (g2) and sends (g4),
  // Shift+Enter is the line ((b), (e) and (f)), Ctrl+Enter steers (g1) and is a line with no Steer (g3).
  const c = chords || {};
  check(
    c.live?.steers === 1 && c.queue?.held === 1 && c.parked?.posts === 0 && c.idle?.sends === 1,
    "the four chord branches hold on the shipped page: Enter holds or sends, Shift+Enter is a line, Ctrl+Enter steers or is a line",
    JSON.stringify({ enterHolds: c.queue?.held, enterSends: c.idle?.sends, ctrlSteers: c.live?.steers, ctrlLinePosts: c.parked?.posts }),
  );

  // (c): a 5,000 character paste through the real paste handler.
  await clear();
  const pasteText = "paste ".repeat(Math.ceil(PASTE_CHARS / 6)).slice(0, PASTE_CHARS);
  const pasteMs = [];
  const pasteEvents = await trace(session, async () => {
    pasteMs.push(
      await page.evaluate(
        ({ r, t }) => {
          const all = [...document.querySelectorAll(".reply-box[data-reply]")].filter((b) => b.dataset.reply === r);
          const box = all.find((x) => x.getBoundingClientRect().width > 40) || all[0];
          if (!box) throw new Error("the reply box left the page");
          const dt = new DataTransfer();
          dt.setData("text/plain", t);
          const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
          const t0 = performance.now();
          box.dispatchEvent(ev);
          return +(performance.now() - t0).toFixed(2);
        },
        { r: reply, t: pasteText },
      ),
    );
    await page.waitForTimeout(250);
  });
  const pasteTasks = parseFrame(pasteEvents).tasks;
  const pasteDispatch = pasteMs[0];
  result.paste = { chars: PASTE_CHARS, dispatchMs: pasteDispatch, tasks: pasteTasks };
  check(pasteDispatch != null && pasteDispatch < 100, `a ${PASTE_CHARS} character paste does not block over 100 ms`, `${pasteDispatch} ms to dispatch the paste`);
  const pasteSlow = pasteTasks.filter((t) => t.ms > 100);
  check(pasteSlow.length === 0, "the paste raises no task over 100 ms", pasteSlow.length ? pasteSlow.map((t) => `${t.ms} ms ${t.url}:${t.line}`).join("; ") : "0 tasks over 100 ms");

  check(errors.length === 0, "the page raised no error", errors.slice(0, 3).join("; ") || "0 page errors");
  result.posts = posts;
  result.errors = errors;
  return result;
}, { viewport: { width: 1760, height: 1000 } });

const failures = checks.filter((c) => !c.ok).length;
const payload = { at: new Date().toISOString(), base: BASE, serve: SERVE, version: (() => { try { return JSON.parse(readFileSync(path.join(SERVE || ".", "package.json"), "utf8")).version; } catch { return null; } })(), checks, failures, ...verdict };
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(payload, null, 2));
console.log(`\nCONSOLE-INPUT-PATH ${failures ? `FAIL (${failures})` : "PASS"}  ${checks.length - failures}/${checks.length} checks${SERVE ? `  served from ${SERVE}` : ""}`);
process.exit(verdict.notRun ? 2 : failures ? 1 : 0);
