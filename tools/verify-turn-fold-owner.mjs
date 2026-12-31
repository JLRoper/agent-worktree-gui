#!/usr/bin/env node
// The turn fold's two scroll rules and the one origin fact behind them, on a real page.
//
//   node tools/verify-turn-fold-owner.mjs                     # this checkout
//   node tools/verify-turn-fold-owner.mjs --root <export>      # serve a `git archive` of another build
//   node tools/verify-turn-fold-owner.mjs --only 1,5           # run named cases only
//   node tools/verify-turn-fold-owner.mjs --shots <dir>        # where the screenshots go
//   node tools/verify-turn-fold-owner.mjs --json <file>        # keep the raw ledger
//
// WHAT IS DRIVEN. A throwaway panel of its own (tools/panel-testkit.mjs: spare port, own config, own jobs.json), a
// dead apiServer and the board assistant off, so no gateway is called. Seven settled turns in one thread, drawn in
// the assistant rail's Chat pane - the one card body the sheet makes a scroller (public/blocks.css: `.as-subpane
// [data-subpane="chat"] > .job > .job-body` is `overflow: auto`), which is the surface the reader reported the jump
// on. A short window and two starred turns make that body OVERFLOW while every turn is collapsed, so the scroller has
// somewhere to jump to. Every press is a real click, every send a real typed sentence and a real Enter, and the POST
// each press makes is answered by this probe with one job record in the shape the route answers with - CARRYING THE
// ORIGIN THE REQUEST'S OWN BODY NAMED, which is what the real server does (server.js: `const origin = body.origin`),
// so the case proves the page SENT the record rather than that the prober invented one.
//
// EVERY CASE STARTS ON A FRESH PAGE LOAD. The fold book and the pane's follow latch are in memory (public/app.js:
// `state.turnOpen`), so one case's press cannot decide the next one's starting point.
//
// THE TWO RULES this file measures (queue row 1816):
//   manual   a pointer click on a turn head. The head the reader pressed keeps its EXACT pixel y; the turn opens below
//            it (or closes up under it); with no room below it extends past the bottom edge rather than scrolling the
//            head up. Reachable from a pointer press and nothing else.
//   auto     the reader's own typed send. The new turn's bottom edge is anchored just above the composer and the
//            composer does not move: the turn grows upward. Reachable from a typed send and nothing else.
//   neither  a turn an agent, watchdog or watch started (the origin chip in front of the composer names it), and a
//            Continue press - a canned sentence from a pill, not a person typing. It arrives COLLAPSED and moves
//            nothing.
//
// WHAT EACH CASE PRINTS, quoted from the painted page rather than described: the pressed head's
// getBoundingClientRect().top before and after, the card body's scrollTop/scrollHeight/clientHeight, window.scrollY,
// the composer's top, every drawn turn's fold state and origin chip, the turn's own edges against the scroller's, and
// - around one click - a LEDGER of every write to a card body's scrollTop or to the page, with the stack that made it.
//
// Exit codes: 0 held; 1 a check failed; 2 the run did not measure what it claims (no Playwright, no card, no pager).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-turn-fold-owner-shots")));
const JSON_OUT = opt("--json");
const ONLY = String(opt("--only", "1,2,3,4,5,6"))
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const WIDTH = 1280;
const HEIGHT = 620;
const THREAD = "panel-assistant";
const TURNS = 7;
const CARD = `#assistant .job[data-thread="${THREAD}"]`;
const BOX = `${CARD} .reply-box[data-reply="${THREAD}"]`;

let checks = 0;
let failures = 0;
const out = { tree: TREE, viewport: `${WIDTH}x${HEIGHT}`, cases: [], notMeasured: [], errors: [] };
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);
const want = (name) => ONLY.includes(name);

// ---- the fixture: seven settled turns of the rail's own conversation -------------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-turn-fold-owner-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const now = Date.now();
const seedPath = path.join(TREE, ".worktrees", "turn-fold-owner-fixture-0001").replace(/\\/g, "/");
// A prompt long enough to wrap the head in a narrow rail: the point of this fixture is a card body that OVERFLOWS
// while every turn is folded, so the body's own scroll position is a real question.
const prompt = (i) =>
  `fixture turn ${i}: the request that opened this turn, long enough to wrap the head of a collapsed turn in the rail`;
const lineOf = (i, n) => ({
  kind: n === 12 ? "text" : "out",
  text:
    n === 12
      ? `the answer turn ${i} ended on: nothing here needs a reader.`
      : `turn ${i} line ${n} of the fixture transcript, one row of a console wide enough to be a real box`,
  lid: i * 100 + n,
  at: now - 600000 + n * 1000,
});
function turnJob(i, { status = "done", lines = 12, origin = null, thread = THREAD } = {}) {
  const at = now - (TURNS - i + 1) * 600000;
  const body = [];
  for (let n = 1; n <= lines; n += 1) body.push(lineOf(i, n));
  const job = {
    id: thread === THREAD ? `tkown${i}` : `${thread}${i}`,
    thread,
    turn: i,
    prompt: prompt(i),
    status,
    exitCode: status === "done" ? 0 : undefined,
    startedAt: new Date(at).toISOString(),
    endedAt: new Date(at + 30000).toISOString(),
    durationMs: 30000,
    finalMessage: status === "done" ? "done" : undefined,
    cwd: seedPath,
    ownerPath: seedPath,
    worktreePath: seedPath,
    worktree: "turn-fold-owner-fixture-0001",
    lines: body,
  };
  if (origin) job.origin = origin;
  return job;
}
const jobs = [];
for (let i = 1; i <= TURNS; i += 1) jobs.push(turnJob(i, { status: i === TURNS ? "cancelled" : "done" }));
// Two filler threads, so the board behind the rail is taller than the window and the page itself can be scrolled.
for (let f = 1; f <= 2; f += 1) {
  for (let t = 1; t <= 4; t += 1) jobs.push(turnJob(t, { lines: 3, thread: `tkfill${f}` }));
}
writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));

// The kit beside the checkout being SERVED, not beside this file: `--root` has to boot the base's own server.js,
// lib/ and public/ or a comparison would prove nothing.
const { freePort, startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const { loadPlaywright, notRun, withBrowser } = await import(pathToFileURL(path.join(TREE, "tools", "browser.mjs")).href);

const playwright = loadPlaywright({ root: TREE });
if (!playwright) {
  console.log(
    notRun(
      "the turn fold's two scroll rules",
      "Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright)",
    ),
  );
  process.exit(2);
}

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
    assistant: { enabled: false },
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
  },
});

// ---- what the page says ---------------------------------------------------------------------------------------
// Every read is off the painted card and the page's own boxes. `heads` is keyed by the fold key the head carries
// (`<id>` in its page, `pin:<id>` for the starred copy), which is the identity the click itself works on.
const read = ({ thread }) => {
  const card = document.querySelector(`#assistant .job[data-thread="${thread}"]`);
  if (!card) return { missing: `no card for ${thread}` };
  const body = card.querySelector(":scope > .job-body");
  if (!body) return { missing: "the card has no .job-body" };
  const round = (n) => Math.round(n * 10) / 10;
  const scroller = body.closest('[data-subpane="chat"]') || body.closest(".job.maximized") ? body : null;
  const rows = (root) =>
    [...root.querySelectorAll(":scope > .turn[data-turn]")].map((el) => {
      const r = el.getBoundingClientRect();
      const head = el.querySelector(".turn-head");
      const hr = head ? head.getBoundingClientRect() : null;
      return {
        id: el.dataset.turn,
        key: head ? head.dataset.toggleTurn : "",
        open: !el.classList.contains("folded"),
        y: round(r.top),
        bottom: round(r.bottom),
        h: round(r.height),
        headY: hr ? round(hr.top) : null,
        chip: (el.querySelector(".turn-origin")?.textContent || "").trim(),
        peek: (el.querySelector(".turn-peek")?.textContent || "").trim().slice(0, 40),
      };
    });
  const pinned = body.querySelector(":scope > .pinned-turns");
  const reply = card.querySelector(".reply");
  const head = card.querySelector(":scope > .job-head");
  const count = card.querySelector(".pager-n");
  const rr = reply ? reply.getBoundingClientRect() : null;
  return {
    cards: document.querySelectorAll(`#assistant .job[data-thread="${thread}"]`).length,
    host: card.closest("#jobs") ? "board" : card.closest("#assistant") ? "rail" : "elsewhere",
    pageScrollY: Math.round(window.scrollY),
    bodyScrollTop: scroller ? round(scroller.scrollTop) : null,
    bodyScrollHeight: scroller ? body.scrollHeight : null,
    bodyClientHeight: scroller ? body.clientHeight : null,
    bodyOverflow: scroller ? body.scrollHeight - body.clientHeight : null,
    bodyBox: scroller
      ? (() => {
          const b = scroller.getBoundingClientRect();
          return { top: round(b.top), bottom: round(b.bottom) };
        })()
      : null,
    cardTop: round(card.getBoundingClientRect().top),
    headTop: head ? round(head.getBoundingClientRect().top) : null,
    page: rows(body),
    pins: pinned ? rows(pinned) : [],
    count: count ? count.textContent.trim() : null,
    composerTop: rr ? round(rr.top) : null,
  };
};

const keyOf = (state, key) => [...(state.page || []), ...(state.pins || [])].find((t) => t.key === key) || null;
const idOf = (state, id) => (state.page || []).find((t) => t.id === id) || null;
const openIds = (list) => (list || []).filter((t) => t.open).map((t) => t.id).join(",") || "(none)";
// DID THE PANE KEEP THE READER'S PLACE? Two answers are honest and one is not. Unchanged is the promise. On the box's own
// maximum is the same promise when the transcript got SHORTER than the offset - and it does: a machine turn arrives
// collapsed, the turn that was open (the reader's own newest) auto-collapses with it, and its console leaves the body
// (measured here: scrollHeight 995 -> 360, a 635 px loss). No offset above that maximum exists to keep, so the box sits
// on the foot it now has. What must never happen - and what this rejects - is the box moving DOWN toward the new turn,
// or landing anywhere but its maximum when it had to move up.
// The other half of "moves nothing": the box is never carried DOWN toward the turn that just arrived. A collapsed turn
// that lands under a pane sitting on its own foot is visible without a scroll, and that is not the pane following it.
const movedDown = (before, after) =>
  before.bodyScrollTop != null && after.bodyScrollTop != null && after.bodyScrollTop > before.bodyScrollTop + 1;
const heldOffset = (before, after) => {
  if (before.bodyScrollTop == null || after.bodyScrollTop == null) return false;
  if (Math.abs(after.bodyScrollTop - before.bodyScrollTop) <= 1) return true;
  const max = Math.max(0, (after.bodyScrollHeight || 0) - (after.bodyClientHeight || 0));
  return after.bodyScrollTop < before.bodyScrollTop && Math.abs(after.bodyScrollTop - max) <= 1;
};
// The first turn whose HEAD is on screen inside the pane - the one a reader can actually press. At the pane's foot the
// first row of the page is clipped above it, so "the first head in the page" is not the same question.
const visibleHead = (s) => {
  const box = s.bodyBox || { top: 0, bottom: 1e9 };
  return [...(s.page || []), ...(s.pins || [])].find((t) => t.headY != null && t.headY >= box.top + 8 && t.headY <= box.bottom - 110) || null;
};

// The ledger around one gesture: every write to a card body's scrollTop, and every write to the page, with the stack
// that made it. `Element.prototype.scrollTop` is wrapped rather than the node, because a repaint replaces the node the
// gesture started on - which is the reason the writers below are hard to tell apart in the first place.
const ledgerStart = () => {
  const desc = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
  window.__w = [];
  const rec = (what, value) => {
    const stack = String(new Error().stack || "")
      .split("\n")
      .slice(2, 6)
      .map((s) => s.trim().replace(/^at /, "").replace(/\(.*\/(public)\//, "($1/"))
      .join(" <- ");
    window.__w.push({ what, value: Math.round(Number(value) || 0), stack });
  };
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    get() {
      return desc.get.call(this);
    },
    set(v) {
      if (this.classList && this.classList.contains("job-body")) rec("body.scrollTop", v);
      desc.set.call(this, v);
    },
  });
  window.__ledgerRestore = () => Object.defineProperty(Element.prototype, "scrollTop", desc);
  for (const fn of ["scrollBy", "scrollTo"]) {
    const orig = window[fn].bind(window);
    window[`__orig_${fn}`] = orig;
    window[fn] = (...a) => {
      const y = a[0] && typeof a[0] === "object" ? a[0].top ?? 0 : a[1] ?? 0;
      rec(`window.${fn}`, y);
      return orig(...a);
    };
  }
};
const ledgerStop = () => {
  window.__ledgerRestore?.();
  for (const fn of ["scrollBy", "scrollTo"]) if (window[`__orig_${fn}`]) window[fn] = window[`__orig_${fn}`];
  return window.__w || [];
};

// One landed job, in the shape the routes answer with.
const landed = (id, turn, { origin = null, status = "running", lines = 12, text = null } = {}) => {
  const at = Date.now();
  const body = [];
  for (let n = 1; n <= lines; n += 1) {
    body.push({
      kind: "out",
      text: `turn ${turn} line ${n} of the fixture transcript, one row of a console wide enough to be a real box`,
      lid: turn * 100 + n,
      at: at - (lines - n) * 100,
    });
  }
  const job = {
    id,
    thread: THREAD,
    turn,
    prompt: text || prompt(turn),
    status,
    startedAt: new Date(at).toISOString(),
    durationMs: 1000,
    cwd: seedPath,
    ownerPath: seedPath,
    worktreePath: seedPath,
    worktree: "turn-fold-owner-fixture-0001",
    lines: body,
  };
  if (origin) job.origin = origin;
  return job;
};

try {
  console.log(`turn fold owner gate on ${TREE}`);
  console.log(`  sandbox: ${panel.base} · ${TURNS} seeded turns in ${THREAD} · no gateway · ${WIDTH}x${HEIGHT} · shots ${SHOTS}`);
  mkdirSync(SHOTS, { recursive: true });
  await withBrowser(
    async ({ page, pageErrors }) => {
      const state = async (label) => {
        const s = await page.evaluate(read, { thread: THREAD });
        if (!s || s.missing) out.notMeasured.push(`${label}: ${s?.missing || "no card"}`);
        return s;
      };
      const settle = (ms = 700) => page.waitForTimeout(ms);
      const shot = async (name) => {
        const file = path.join(SHOTS, `${name}.png`);
        await page.screenshot({ path: file });
        note(`screenshot ${file}`);
      };
      // A REAL pointer press at the head's own coordinates. NOT `locator.click()`: Playwright scrolls the element into
      // view first, and that scroll is the harness moving the box before the page ever sees the click - it moved the
      // card body 216 px -> 0 in the first draft of this file. `page.mouse.click` at the painted rectangle is the
      // press a person makes, with nothing scrolled for them.
      // ARM THE PRESS PROBE. The row asks for "the header's getBoundingClientRect y recorded AT THE CLICK", so the
      // y is recorded by the page itself, in a capture-phase pointerdown listener, before any handler runs. A read
      // taken by this harness a moment earlier is not the same number: the rail repaints on its own clock, and one
      // of those repaints moves the pane between a read and a press (measured: the body at its foot, 216, dropped to
      // 0 with no press at all).
      const armPressProbe = () =>
        page.evaluate(() => {
          window.__press = null;
          if (window.__pressHook) document.removeEventListener("pointerdown", window.__pressHook, true);
          window.__pressHook = (e) => {
            if (window.__press) return;
            const head = e.target && e.target.closest ? e.target.closest("[data-toggle-turn]") : null;
            if (!head) return;
            const r = head.getBoundingClientRect();
            const body = head.closest(".job-body");
            window.__press = {
              key: head.dataset.toggleTurn,
              y: Math.round(r.top * 10) / 10,
              bodyTop: body ? Math.round(body.scrollTop) : null,
              at: Math.round(performance.now()),
            };
          };
          document.addEventListener("pointerdown", window.__pressHook, true);
        });
      // A REAL pointer press at a point that BELONGS to the head right now. `elementFromPoint` is asked before the
      // press, because a row can sit under the sticky composer or be scrolled out of the pane, and a click there would
      // land on whatever is - which is how the first draft of this file pressed a pager arrow.
      const pressKey = async (key) => {
        let last = null;
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const p = await page.evaluate(
            ({ thread, k }) => {
              const card = document.querySelector(`#assistant .job[data-thread="${thread}"]`);
              if (!card) return { err: "no card" };
              const body = card.querySelector(":scope > .job-body");
              const head = card.querySelector(`[data-toggle-turn="${k}"]`);
              if (!head || !body) return { err: "no head" };
              const b = body.getBoundingClientRect();
              const h = head.getBoundingClientRect();
              const x = h.left + Math.min(70, Math.max(20, h.width / 4));
              const y = h.top + h.height / 2;
              const at = document.elementFromPoint(x, y);
              const owner = at && at.closest ? at.closest("[data-toggle-turn]") : null;
              return {
                x,
                y,
                ok: Boolean(owner && owner.dataset.toggleTurn === k),
                at: at ? `${at.tagName}.${String(at.className || "").slice(0, 40)}` : null,
                headTop: Math.round(h.top),
                pane: { top: Math.round(b.top), bottom: Math.round(b.bottom) },
              };
            },
            { thread: THREAD, k: key },
          );
          last = p;
          if (p && p.ok) {
            await armPressProbe();
            await page.mouse.click(p.x, p.y);
            const press = await page.evaluate(() => window.__press);
            out.presses = out.presses || [];
            out.presses.push({ key, at: p.at, click: { x: Math.round(p.x), y: Math.round(p.y) }, press });
            if (!press || press.key !== key) throw new Error(`the press was not recorded on ${key}: ${JSON.stringify(press)}`);
            return press;
          }
          // Not pressable where it is: the reader scrolls it into the pane first.
          await scrollHeadTo(key, "middle");
          await settle(250);
        }
        throw new Error(`could not press ${key}: ${JSON.stringify(last)}`);
      };
      const load = async (label) => {
        await page.goto(panel.base, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(`${CARD} .turn-pager`, { timeout: 45000 });
        await settle(900);
        return state(label);
      };
      const star = async (id) => {
        await scrollHeadTo(id, "middle");
        await settle(250);
        const b = await page.locator(`${CARD} .job-body > .turn[data-turn="${id}"] [data-star-turn="${id}"]`).first().boundingBox();
        if (!b) throw new Error(`no star for ${id}`);
        await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
        await settle(500);
      };
      // Fold every drawn copy by pressing each open head - the reader's own manual collapse, not a book write. Each
      // head is scrolled into the pane first, which is what a reader does to a row that is under the sticky composer.
      const foldEverything = async () => {
        for (let pass = 0; pass < 4; pass += 1) {
          const s = await state("folding");
          const open = [...s.page, ...s.pins].filter((t) => t.open);
          if (!open.length) break;
          for (const t of open) {
            await scrollHeadTo(t.key, "middle");
            await settle(250);
            await pressKey(t.key);
            await settle(350);
          }
        }
        return state("folded");
      };
      const scrollBody = (value) =>
        page.evaluate(
          ({ thread, v }) => {
            const card = document.querySelector(`#assistant .job[data-thread="${thread}"]`);
            const body = card.querySelector(":scope > .job-body");
            if (!body) return null;
            body.scrollTop = v;
            return Math.round(body.scrollTop);
          },
          { thread: THREAD, v: value },
        );
      const scrollHeadTo = (key, where) =>
        page.evaluate(
          ({ thread, k, w }) => {
            const card = document.querySelector(`#assistant .job[data-thread="${thread}"]`);
            const body = card.querySelector(":scope > .job-body");
            const head = card.querySelector(`[data-toggle-turn="${k}"]`);
            if (!body || !head) return null;
            const b = body.getBoundingClientRect();
            const want_ = w === "top" ? b.top + 30 : w === "middle" ? b.top + (b.bottom - b.top) / 2 : b.bottom - 130;
            body.scrollTop += head.getBoundingClientRect().top - want_;
            return Math.round(body.scrollTop);
          },
          { thread: THREAD, k: key, w: where },
        );

      // The rail is the panel's remembered state, not a press: after a reload it is already open.
      await page.addInitScript(() => {
        try {
          localStorage.setItem("wm.assistantOpen", "1");
        } catch {
          /* a browser with storage off still draws the rail on its own default */
        }
      });
      // The answer a press gets: one job record carrying the origin the request's own body named.
      const seen = [];
      const answerEcho = (jobOf) => async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        let body = {};
        try {
          body = JSON.parse(route.request().postData() || "{}");
        } catch {
          body = {};
        }
        seen.push({ url: route.request().url(), origin: body.origin ?? null, text: String(body.text || "").slice(0, 70) });
        return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ job: jobOf(body) }) });
      };

      if (want("1") || want("2")) {
        let s = await load("case 1: initial");
        check(s.bodyOverflow != null, "the card is drawn in a scroller body (the rail's Chat pane)", `overflow ${s.bodyOverflow}`);
        await star("tkown5");
        await star("tkown6");
        s = await foldEverything();
        // The state the reader reported from: everything folded AND the pane at its foot (where the panel leaves it
        // after paging, and where it follows a line). An expand with the body at its foot is the case that moved the
        // header 215 px.
        await scrollBody(99999);
        await settle(400);
        s = await state("all folded, at the foot");
        out.cases.push({ case: "all-folded", ...s });
        check(openIds([...s.page, ...s.pins]) === "(none)", "every turn of both copies is folded", openIds([...s.page, ...s.pins]));
        check(s.bodyOverflow > 0, "the card body overflows with every turn folded, so its scroll place is a real question", `overflow ${s.bodyOverflow}px`);
        note(`all folded: card drawn ${s.cards}x in ${s.host} · body ${s.bodyScrollTop}/${s.bodyScrollHeight}/${s.bodyClientHeight} · page ${s.pageScrollY} · composer ${s.composerTop}`);
        await shot("00-all-folded");

        const before = await state("expand: before");
        const target = visibleHead(before);
        if (!target) {
          out.notMeasured.push("manual expand: no head was inside the pane at its foot");
          return;
        }
        // The pane is at its foot AT THE CLICK, which is the state the reader reported from. It is re-asserted here
        // because the rail repaints on its own clock and one of those repaints drops the pane's place with no press
        // at all (measured: 216 -> 0); a press that then landed on a pane at 0 would be a different case.
        await scrollBody(99999);
        await page.evaluate(ledgerStart);
        const press = await pressKey(target.key);
        const y0 = press.y;
        await settle(900);
        const writes = await page.evaluate(ledgerStop);
        const after = await state("expand: after");
        const opened = keyOf(after, target.key);
        out.cases.push({ case: "manual-expand", key: target.key, yBefore: y0, yAfter: opened?.headY, writes, ...after });
        note(`writes on the expand click: ${writes.map((w) => `${w.what}=${w.value}`).join(", ") || "(none)"}`);
        for (const w of writes.slice(0, 6)) note(`  ${w.what}=${w.value}  ${w.stack}`);
        check(Boolean(opened) && opened.open, "the pressed turn opened", `${target.key} open=${opened?.open}`);
        check(
          Boolean(opened) && Math.abs(opened.headY - y0) <= 1,
          "(1) with every turn collapsed, the expanded header keeps its exact y",
          `y ${y0} (at the click, body ${press.bodyTop}) -> ${opened?.headY} (after 900 ms; delta ${opened ? (opened.headY - y0).toFixed(1) : "?"}) · body ${press.bodyTop} -> ${after.bodyScrollTop} · page ${before.pageScrollY} -> ${after.pageScrollY}`,
        );
        await shot("01-manual-expand");

        const press2 = await pressKey(target.key);
        await settle(900);
        const closed = await state("collapse: after");
        const gone = keyOf(closed, target.key);
        out.cases.push({ case: "manual-collapse", key: target.key, yBefore: press2.y, yAfter: gone?.headY, ...closed });
        check(Boolean(gone) && gone.open === false, "the pressed turn closed", `${target.key} open=${gone?.open}`);
        check(
          Boolean(gone) && Math.abs(gone.headY - press2.y) <= 1,
          "(2) the collapsed header keeps its exact y under the pointer",
          `y ${press2.y} (at the click) -> ${gone?.headY} (after 900 ms; delta ${gone ? (gone.headY - press2.y).toFixed(1) : "?"}) · body ${after.bodyScrollTop} -> ${closed.bodyScrollTop} · page ${after.pageScrollY} -> ${closed.pageScrollY}`,
        );
        await shot("02-manual-collapse");
      }

      // ---- (3) a turn near the bottom of the scroller keeps its y and extends below the fold -------------------
      if (want("3")) {
        let s = await load("case 3: initial");
        await star("tkown5");
        s = await foldEverything();
        const last = s.page[s.page.length - 1];
        await scrollHeadTo(last.key, "bottom");
        await settle(400);
        const before = await state("near-bottom: before");
        const target = before.page[before.page.length - 1];
        const bodyBottom = before.bodyBox.bottom;
        const press = await pressKey(target.key);
        const y0 = press.y;
        await settle(900);
        const after = await state("near-bottom: after");
        const opened = keyOf(after, target.key);
        out.cases.push({ case: "near-bottom", key: target.key, yBefore: y0, yAfter: opened?.headY, bodyBottom, ...after });
        check(Boolean(opened) && opened.open, "the turn near the bottom opened", `${target.key} open=${opened?.open}`);
        check(
          Boolean(opened) && Math.abs(opened.headY - y0) <= 1,
          "(3) no room below: the header keeps its y and is never scrolled up to the top",
          `head y ${y0} (at the click, body ${press.bodyTop}) -> ${opened?.headY} (delta ${opened ? (opened.headY - y0).toFixed(1) : "?"}) · body ${press.bodyTop} -> ${after.bodyScrollTop}`,
        );
        check(
          Boolean(opened) && opened.bottom > bodyBottom - 1,
          "and the turn extends below the scroller's bottom edge, which is the room the reader scrolls into",
          `turn bottom ${opened?.bottom} vs body bottom ${bodyBottom}`,
        );
        await shot("03-near-bottom");
      }

      // ---- (4) a human typed send: the new turn's bottom anchored, the composer still --------------------------
      if (want("4")) {
        await load("case 4: initial");
        await page.route("**/api/assistant/say", answerEcho((body) => landed("tkown8", 8, { origin: body.origin ?? null })));
        await page.route("**/api/agents/reply", answerEcho((body) => landed("tkown8", 8, { origin: body.origin ?? null })));
        const before = await state("send: before");
        const boxRect = await page.locator(BOX).first().boundingBox();
        if (!boxRect) {
          out.notMeasured.push("own send: the composer was not on the page");
          return;
        }
        await page.mouse.click(boxRect.x + 12, boxRect.y + boxRect.height / 2);
        await page.keyboard.type("one more thing to do");
        await page.evaluate(ledgerStart);
        await page.keyboard.press("Enter");
        await settle(1300);
        const writes = await page.evaluate(ledgerStop);
        const after = await state("send: after");
        note(`writes on the typed send: ${writes.map((w) => `${w.what}=${w.value}`).join(", ") || "(none)"}`);
        for (const w of writes.slice(0, 8)) note(`  ${w.what}=${w.value}  ${w.stack}`);
        const fresh = idOf(after, "tkown8");
        out.cases.push({ case: "own-send", posted: seen[seen.length - 1] || null, composerBefore: before.composerTop, composerAfter: after.composerTop, ...after });
        note(`the typed send posted: ${JSON.stringify(seen[seen.length - 1] || null)}`);
        check(Boolean(fresh), "the typed send landed a new turn", fresh ? "tkown8" : "missing");
        check(Boolean(fresh) && fresh.open === true, "the reader's own turn opens", openIds(after.page));
        check(openIds(after.page) === "tkown8", "and every older turn is folded to its peek", openIds(after.page));
        check(
          Math.abs(after.composerTop - before.composerTop) <= 1,
          "(4) the composer does not move on the reader's own typed send",
          `composer y ${before.composerTop} -> ${after.composerTop} (delta ${(after.composerTop - before.composerTop).toFixed(1)})`,
        );
        check(
          Boolean(fresh) && Math.abs(fresh.bottom - after.composerTop) <= 24,
          "(4) the new turn's bottom edge is anchored just above the composer, so it grows upward",
          `turn bottom ${fresh?.bottom} · composer ${after.composerTop} · body ${before.bodyScrollTop} -> ${after.bodyScrollTop} · page ${before.pageScrollY} -> ${after.pageScrollY}`,
        );
        await shot("04-own-send");
        await page.unroute("**/api/assistant/say").catch(() => {});
        await page.unroute("**/api/agents/reply").catch(() => {});
      }

      // ---- (5a) a Continue press: a canned sentence, not a person typing --------------------------------------
      if (want("5")) {
        let s = await load("case 5a: initial");
        const hadPill = (await page.locator(`${CARD} [data-continue-thread]`).count()) > 0;
        check(hadPill, "the not-running pill is drawn on the settled card", hadPill ? "data-continue-thread present" : "no pill");
        out.cases.push({ case: "continue: initial", hadPill, open: openIds(s.page), body: s.bodyScrollTop });
        if (hadPill) {
          await page.route("**/api/assistant/say", answerEcho((body) => landed("tkown8", 8, { origin: body.origin ?? null })));
          await page.route("**/api/agents/reply", answerEcho((body) => landed("tkown8", 8, { origin: body.origin ?? null })));
          const before = await state("continue: before");
          await page.evaluate(ledgerStart);
          await page.locator(`${CARD} [data-continue-thread]`).first().click();
          await settle(1500);
          const writes = await page.evaluate(ledgerStop);
          const after = await state("continue: after");
          note(`writes on the Continue press: ${writes.map((w) => `${w.what}=${w.value}`).join(", ") || "(none)"}`);
          note(`body before ${before.bodyScrollTop}/${before.bodyScrollHeight}/${before.bodyClientHeight} open ${openIds(before.page)} -> after ${after.bodyScrollTop}/${after.bodyScrollHeight}/${after.bodyClientHeight} open ${openIds(after.page)}`);
          for (const w of writes.slice(0, 6)) note(`  ${w.what}=${w.value}  ${w.stack}`);
          const fresh = idOf(after, "tkown8");
          const posted = seen[seen.length - 1] || null;
          out.cases.push({ case: "continue-press", posted, ...after });
          note(`the Continue press posted: ${JSON.stringify(posted)}`);
          check(
            Boolean(posted && posted.origin && String(posted.origin.kind || "")),
            "(5) the Continue press sends an origin naming its initiator",
            JSON.stringify(posted?.origin ?? null),
          );
          check(Boolean(fresh) && fresh.open === false, "(5) the Continue press's turn arrives COLLAPSED", `${fresh?.id || "missing"} open=${fresh?.open}`);
          check(Boolean(fresh) && fresh.chip.length > 0, "(5) and the chip in front of the composer names the initiator", JSON.stringify(fresh?.chip || ""));
          check(
            heldOffset(before, after),
            "(5) the Continue press's arrival leaves the pane's offset where the reader had it - unchanged, or on the box's own maximum when the older turn's console left the transcript",
            `body scrollTop ${before.bodyScrollTop} -> ${after.bodyScrollTop} (delta ${before.bodyScrollTop != null && after.bodyScrollTop != null ? (after.bodyScrollTop - before.bodyScrollTop).toFixed(1) : "?"}) · content ${before.bodyScrollHeight}/${before.bodyClientHeight} -> ${after.bodyScrollHeight}/${after.bodyClientHeight} · open ${openIds(before.page)} -> ${openIds(after.page)}`,
          );
          check(
            after.pageScrollY === before.pageScrollY && !movedDown(before, after),
            "(5) the view did not follow it: the pane never scrolls toward the new turn, and the page does not move",
            `body scrollTop ${before.bodyScrollTop} -> ${after.bodyScrollTop} · page y ${before.pageScrollY} -> ${after.pageScrollY} · new turn head ${fresh?.headY} in pane ${after.bodyBox?.top}..${after.bodyBox?.bottom}`,
          );
          await shot("05-continue-press");
          await page.unroute("**/api/assistant/say").catch(() => {});
          await page.unroute("**/api/agents/reply").catch(() => {});
        }
      }

      // ---- (5b) a watch start, landing while the reader is parked off the foot --------------------------------
      if (want("5")) {
        await load("case 5b: initial");
        await scrollBody(120); // the reader is reading, not at the foot
        await settle(500);
        const before = await state("watch: before");
        const watch = landed("tkown9", 9, {
          origin: { kind: "assistant-wake", reason: "[watch] the run in turn-fold-owner-fixture-0001 finished" },
          status: "done",
          text: "Watchdog: the run in turn-fold-owner-fixture-0001 finished",
        });
        watch.lines = [{ kind: "text", text: "the run finished and nothing needs a reader", lid: 10001, at: Date.now() - 1000 }];
        await page.evaluate((job) => updateJob(job, { scroll: false }), watch);
        await settle(1200);
        const after = await state("watch: after");
        const woke = idOf(after, "tkown9");
        note(`watch body before ${before.bodyScrollTop}/${before.bodyScrollHeight}/${before.bodyClientHeight} open ${openIds(before.page)} -> after ${after.bodyScrollTop}/${after.bodyScrollHeight}/${after.bodyClientHeight} open ${openIds(after.page)}`);
        out.cases.push({ case: "watch-start", ...after });
        check(Boolean(woke) && woke.open === false, "(5) a watch's turn arrives COLLAPSED", `${woke?.id || "missing"} open=${woke?.open}`);
        check(Boolean(woke) && /watch/i.test(woke.chip), "(5) and its chip names the watch", JSON.stringify(woke?.chip || ""));
        check(
          heldOffset(before, after),
          "(5) the watch's arrival leaves the pane's offset where the reader had it - unchanged, or on the box's own maximum when the older turn's console left the transcript",
          `body scrollTop ${before.bodyScrollTop} -> ${after.bodyScrollTop} (delta ${before.bodyScrollTop != null && after.bodyScrollTop != null ? (after.bodyScrollTop - before.bodyScrollTop).toFixed(1) : "?"}) · content ${before.bodyScrollHeight}/${before.bodyClientHeight} -> ${after.bodyScrollHeight}/${after.bodyClientHeight} · open ${openIds(before.page)} -> ${openIds(after.page)}`,
        );
        check(
          after.pageScrollY === before.pageScrollY && !movedDown(before, after),
          "(5) the view did not follow the watch's turn either: no downward move, and the page does not move",
          `body scrollTop ${before.bodyScrollTop} -> ${after.bodyScrollTop} · page y ${before.pageScrollY} -> ${after.pageScrollY} · new turn head ${woke?.headY} in pane ${after.bodyBox?.top}..${after.bodyBox?.bottom}`,
        );
        await shot("06-watch-start");
      }

      // ---- (5c) a starred copy's header click keeps its exact y ------------------------------------------------
      if (want("5")) {
        await load("case 5c: initial");
        await star("tkown5");
        const pre = await state("pin: setup");
        const target = pre.pins[0];
        if (!target) {
          out.notMeasured.push("starred click: no pinned copy was drawn");
        } else {
          await scrollHeadTo(target.key, "top");
          await settle(500);
          const before = await state("pin: before");
          const t = before.pins.find((p) => p.key === target.key) || before.pins[0];
          await page.evaluate(ledgerStart);
          const press = await pressKey(t.key);
          const y0 = press.y;
          await settle(900);
          const writes = await page.evaluate(ledgerStop);
          const after = await state("pin: after");
          const opened = keyOf(after, t.key);
          out.cases.push({ case: "starred-click", key: t.key, yBefore: y0, yAfter: opened?.headY, writes, ...after });
          note(`writes on the starred click: ${writes.map((w) => `${w.what}=${w.value}`).join(", ") || "(none)"}`);
          check(Boolean(opened) && opened.open === true, "the starred copy opened on its own head's click", `${t.key} open=${opened?.open}`);
          check(
            Boolean(opened) && Math.abs(opened.headY - y0) <= 1,
            "(5) the starred copy's header keeps its exact y",
            `y ${y0} -> ${opened?.headY} (delta ${opened ? (opened.headY - y0).toFixed(1) : "?"}) · body ${before.bodyScrollTop} -> ${after.bodyScrollTop} · page ${before.pageScrollY} -> ${after.pageScrollY}`,
          );
          await shot("07-starred-click");
        }
      }

      // ---- (6a) page navigation still collapses every turn ----------------------------------------------------
      if (want("6")) {
        await load("case 6a: initial");
        await page.locator(`${CARD} [data-toggle-turn="tkown7"]`).first().click(); // open the newest, so the gesture has work
        await settle(600);
        let s = await state("pager: before");
        note(`before paging: open ${openIds(s.page)} · count ${s.count}`);
        await page.locator(`${CARD} button[data-turn-page="older"]`).click();
        await settle(700);
        s = await state("pager: older");
        out.cases.push({ case: "pager-older", ...s });
        check(s.count === "1–2 / 7", "(6) the older arrow lands on the oldest page", JSON.stringify(s.count));
        check(openIds(s.page) === "(none)", "(6) every turn on the page just left is folded", openIds(s.page));
        await page.locator(`${CARD} button[data-turn-page="newer"]`).click();
        await settle(700);
        s = await state("pager: newer");
        out.cases.push({ case: "pager-newer", ...s });
        check(s.count === "3–7 / 7", "(6) the newer arrow lands back on the newest page", JSON.stringify(s.count));
        check(openIds(s.page) === "(none)", "(6) and every turn is still folded: up and back down is the collapse gesture", openIds(s.page));
      }

      // ---- (6b) a newer turn auto-collapses the older, which is the default and not a writer -------------------
      if (want("6")) {
        const s0 = await load("case 6b: initial");
        const newest = s0.page[s0.page.length - 1];
        check(Boolean(newest) && newest.open === true, "(6) the newest turn is drawn open by the default", `${newest?.id} open=${newest?.open}`);
        const newer = landed("tkown8", 8, { origin: { kind: "watchdog", reason: "the sentry found a run worth reporting" }, status: "done" });
        newer.lines = [{ kind: "text", text: "the watchdog's own sentence", lid: 8001, at: Date.now() - 1000 }];
        await page.evaluate((job) => updateJob(job, { scroll: false }), newer);
        await settle(1100);
        const after = await state("newer-arrives: after");
        const older = idOf(after, newest.id);
        const fresh = idOf(after, "tkown8");
        out.cases.push({ case: "newer-collapses-older", ...after });
        check(Boolean(fresh) && fresh.open === false, "(6) the newer agent turn arrives folded", `${fresh?.id} open=${fresh?.open}`);
        check(Boolean(older) && older.open === false, "(6) the older turn it pushed down the list auto-collapsed", `${newest?.id} open ${newest?.open} -> ${older?.open}`);
      }

      out.errors = (pageErrors || []).slice(0, 3);
      check(out.errors.length === 0, "no page error along the way", out.errors[0] || "clean");
    },
    { viewport: { width: WIDTH, height: HEIGHT } },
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
