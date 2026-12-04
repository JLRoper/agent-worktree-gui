#!/usr/bin/env node
// The reader's own send, on a real page: four cases, measured.
//
//   node tools/verify-own-send-page.mjs                 # this checkout
//   node tools/verify-own-send-page.mjs --root <export> # serve a `git archive` of another build
//   node tools/verify-own-send-page.mjs --shots <dir>   # where the screenshots go
//   node tools/verify-own-send-page.mjs --json <file>   # keep the raw ledger
//
// WHAT IS DRIVEN. A throwaway panel of its own (tools/panel-testkit.mjs: spare port, own config, own jobs.json), a
// dead apiServer and the board assistant off, so no gateway is called. The store is seeded with 18 settled turns in
// one thread (four pages of five, so the pager is drawn) plus four filler threads so the page is taller than the
// window. Every press is a real click and a real Enter, and the POST /api/agents/reply a press makes is answered by
// this probe with one job record, the shape the route answers with.
//
// THE FOUR CASES the row names, each on a fresh page load:
//   (a) his own send from the OLDEST page lands on the last page, every turn folded, the new turn open, and its
//       console still receiving lines at its foot;
//   (b) a watchdog turn arriving while he is on the second page back with a turn expanded changes neither the page
//       offset, nor the fold book, nor any drawn fold, nor scrollTop by a single pixel;
//   (c) scrolling up inside his own turn stops the tail (the next lines do not chase him), and his next send starts
//       the tail again on the new turn;
//   (d) two automated turns in a row cause no layout shift: the same scrollTop and the same row heights.
//
// Every case prints what it read: the page offset, the pager's own count, the drawn turns and their folds, the fold
// book, scrollTop of the window and of the console, and each drawn row's height. Nothing here asserts that a
// function was called except where the row itself is a wiring claim, and those are named as such.
//
// THE JITTER CONSTRAINT, measured rather than promised. A ledger on the console's own scrollTop records every write
// the page makes with the animation frame it landed in, so "at most one write per console per frame" is counted. A
// stamp taken before an automated arrival holds the turn and row NODES, and the same ids are compared afterwards, so
// "no unchanged row is re-rendered" is node identity rather than a height that happens to match. And the console's
// computed overflow-anchor is read, because a box that opts out cannot be counter-scrolled by the browser.
//
// THE FAILING-FIRST PROOF is --root, on the rule the other gates use:
//   mkdir -p "$SCRATCH/main" && git archive origin/main | tar -x -C "$SCRATCH/main"
//   git -C "$SCRATCH/main" init -q -b main && git -C "$SCRATCH/main" add -A && git -C "$SCRATCH/main" commit -qm export
//   node tools/verify-own-send-page.mjs --root "$SCRATCH/main"
// The base pages to the newest page on a send but does not fold every turn, and it has no tail stop rule for the turn
// he sent, so (a) and (c) fail there while this checkout passes.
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
const SHOTS = path.resolve(opt("--shots", path.join(tmpdir(), "wtgui-own-send-shots")));
const JSON_OUT = opt("--json");
const WIDTH = 1280;
const HEIGHT = 900;
const THREAD = "tkown";
const TURNS = 18;
const CARD = `.job[data-thread="${THREAD}"]`;
const BOX = `.reply-box[data-reply="${THREAD}"]`;

let checks = 0;
let failures = 0;
let measured = 0;
const out = { tree: TREE, cases: [], errors: [], notMeasured: [] };
function check(ok, label, detail = "") {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
}
const note = (text) => console.log(`      ${text}`);

// ---- the fixture -----------------------------------------------------------------------------------------------
const dir = mkdtempSync(path.join(tmpdir(), "wtgui-own-send-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const now = Date.now();
const seedPath = path.join(TREE, ".worktrees", "own-send-fixture-0001").replace(/\\/g, "/");
const line = (turn, n, text = null) => ({
  kind: "out",
  text: text || `turn ${turn} line ${n} of the fixture transcript, long enough to be one row of a console`,
  lid: turn * 100 + n,
  at: now + n * 1000,
});
function turnJob(thread, turn, { status = "done", lines = 2, at = now - 600000, origin = null, id = null } = {}) {
  const body = [];
  for (let n = 1; n <= lines; n += 1) body.push(line(turn, n));
  const job = {
    id: id || `${thread}${turn}`,
    thread,
    turn,
    prompt: `fixture turn ${turn}`,
    status,
    exitCode: status === "done" ? 0 : undefined,
    startedAt: new Date(at).toISOString(),
    endedAt: status === "done" ? new Date(at + 30000).toISOString() : undefined,
    durationMs: status === "done" ? 30000 : undefined,
    finalMessage: status === "done" ? "done" : undefined,
    cwd: seedPath,
    ownerPath: seedPath,
    worktreePath: seedPath,
    worktree: "own-send-fixture-0001",
    lines: body,
  };
  if (origin) job.origin = origin;
  return job;
}

const jobs = [];
for (let i = 1; i <= TURNS; i += 1) jobs.push(turnJob(THREAD, i, { at: now - (TURNS - i + 1) * 600000 }));
for (let f = 1; f <= 4; f += 1) {
  for (let t = 1; t <= 4; t += 1) jobs.push(turnJob(`tkfill${f}`, t, { at: now - 7200000 - f * 600000 - t * 60000, lines: 3 }));
}
writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));

const { freePort, startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const { loadPlaywright, notRun, withBrowser } = await import(pathToFileURL(path.join(TREE, "tools", "browser.mjs")).href);

const playwright = loadPlaywright({ root: TREE });
if (!playwright) {
  console.log(
    notRun(
      "the reader's own send moves the page and an automated turn does not",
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

// The answer a press is allowed to receive: one job record, the shape /api/agents/reply answers with. Twelve lines,
// so the console that carries them is a real scroll box.
const answer = (turn, lines = 12) => ({ job: turnJob(THREAD, turn, { status: "running", lines, at: Date.now() }) });

// ---- the reading ----------------------------------------------------------------------------------------------
// Everything below is read off the painted card and the page's own books, never from a call count.
function measure({ thread, turnId }) {
  const esc = (v) => String(v).replace(/["\\]/g, "\\$&");
  const card = document.querySelector(`.job[data-thread="${esc(thread)}"]`);
  if (!card) return { missing: `no card for ${thread}` };
  const body = card.querySelector(":scope > .job-body");
  if (!body) return { missing: "the card has no .job-body" };
  const turnEls = [...body.querySelectorAll(":scope > .turn")];
  const round = (n) => Math.round(n * 100) / 100;
  const boxOf = (id) => card.querySelector(`pre.job-out[data-out="${esc(id)}"]`);
  const target = boxOf(turnId) || [...card.querySelectorAll("pre.job-out")].pop() || null;
  const rows = turnEls.map((t) => {
    const r = t.getBoundingClientRect();
    return { id: t.dataset.turn || null, folded: t.classList.contains("folded"), h: round(r.height), top: round(r.top) };
  });
  return {
    thread,
    turnId,
    offset: state.turnPage.get(thread) || 0,
    pager: card.querySelector(".pager-n")?.textContent?.trim() || null,
    pageIds: rows.map((r) => r.id),
    openIds: rows.filter((r) => !r.folded).map((r) => r.id),
    rows,
    foldBook: [...state.turnOpen].map(([k, v]) => `${k}:${v ? "open" : "closed"}`).sort(),
    pinnedOut: Object.entries(state.outPinned || {})
      .filter(([, v]) => v === false)
      .map(([k]) => k)
      .sort(),
    ownTail: [...(state.ownTail || [])].sort(),
    windowY: round(window.scrollY),
    docMax: round((document.scrollingElement || document.documentElement).scrollHeight - window.innerHeight),
    cardTop: round(card.getBoundingClientRect().top),
    cardDocTop: round(card.getBoundingClientRect().top + window.scrollY),
    cardH: round(card.getBoundingClientRect().height),
    above: (() => {
      // What sits above the card, so a repaint that moves the card can name the sibling that moved. Two levels: the
      // card's own previous siblings, then the siblings of the container it was drawn in.
      const rows = [];
      for (let el = card, level = 0; el && el !== document.body && level < 2; el = el.parentElement, level += 1) {
        const parts = [];
        for (let sib = el.previousElementSibling; sib && parts.length < 4; sib = sib.previousElementSibling) {
          parts.push(`${String(sib.className || sib.tagName).slice(0, 28)}:${Math.round(sib.getBoundingClientRect().height)}`);
        }
        rows.push(`${String(el.className || el.tagName).slice(0, 28)}=${Math.round(el.getBoundingClientRect().height)} after ${parts.join(" | ")}`);
      }
      return rows;
    })(),
    console: target
      ? {
          id: target.dataset.out,
          top: round(target.scrollTop),
          max: round(target.scrollHeight - target.clientHeight),
          gap: round(target.scrollHeight - target.scrollTop - target.clientHeight),
          rows: target.querySelectorAll("[data-lid]").length,
          // The mechanism, not a promise: a console opts out of the browser's scroll anchoring, so an arriving row
          // can never make the browser counter-scroll the box the reader is in.
          anchor: getComputedStyle(target).overflowAnchor,
        }
      : null,
    // Every console the drawn page carries, so a case can say each one is exactly where the reader left it rather
    // than only the one it named.
    consoles: turnEls
      .map((t) => {
        const box = t.querySelector("pre.job-out");
        if (!box) return null;
        return {
          id: box.dataset.out,
          top: round(box.scrollTop),
          gap: round(box.scrollHeight - box.scrollTop - box.clientHeight),
          h: round(box.getBoundingClientRect().height),
        };
      })
      .filter(Boolean),
    viewport: { width: window.innerWidth, height: window.innerHeight },
  };
}

const hsum = (m) => Math.round((m.rows || []).reduce((a, r) => a + r.h, 0) * 100) / 100;
const sameSet = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

try {
  console.log(`own send page gate on ${TREE}`);
  console.log(`  sandbox: ${panel.base} - ${TURNS} seeded turns in ${THREAD} + 4 filler threads - no gateway - shots ${SHOTS}`);
  mkdirSync(SHOTS, { recursive: true });

  await withBrowser(
    async ({ page, pageErrors }) => {
      await page.addInitScript(() => {
        try {
          localStorage.removeItem("wtgui.zoom");
          localStorage.setItem("wtgui.streamWords", "0");
          localStorage.setItem("wtgui.prevTurn", "snippet");
        } catch {
          /* a browser with storage off runs on the page's own defaults */
        }
        // THE WRITE LEDGER. Every scrollTop the page sets on a console is recorded with the animation frame it was
        // written in, so "one write per animation frame" is counted rather than believed. A write the browser makes
        // by itself (a clamp, a native wheel) never passes this setter, so what is held here is exactly the follow
        // path's own work and nothing else.
        try {
          const proto = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop") ? Element.prototype : HTMLElement.prototype;
          const desc = Object.getOwnPropertyDescriptor(proto, "scrollTop");
          window.__writes = [];
          window.__frame = 0;
          window.__nodeSeq = 0;
          window.__nodeIds = new WeakMap();
          const tick = () => {
            window.__frame += 1;
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
          Object.defineProperty(proto, "scrollTop", {
            configurable: true,
            get() {
              return desc.get.call(this);
            },
            set(v) {
              try {
                if (this.dataset && this.dataset.out != null) {
                  if (!window.__nodeIds.has(this)) window.__nodeIds.set(this, ++window.__nodeSeq);
                  window.__writes.push({
                    id: String(this.dataset.out),
                    el: this,
                    node: window.__nodeIds.get(this),
                    frame: window.__frame,
                    top: Math.round(Number(v) || 0),
                    before: this.scrollTop,
                    max: this.scrollHeight - this.clientHeight,
                    connected: this.isConnected,
                    at: String(new Error().stack || "").split("\n").slice(1, 4).join(" <- "),
                  });
                }
              } catch {
                /* an element with no dataset is not a console */
              }
              desc.set.call(this, v);
            },
          });
        } catch {
          /* a browser that will not let the console be counted still runs every case below */
          window.__writes = null;
        }
      });

      // A fresh page load with the fixture card drawn and its pager on the newest page. Every case starts here, so
      // one case can never leave a fold or a page behind for the next.
      const open = async () => {
        await page.goto(panel.base, { waitUntil: "domcontentloaded" });
        await page.waitForSelector("#agents .project-head", { timeout: 45000 });
        // The unattached strip is remembered folded or open across loads: press its head only when it is folded, or a
        // second load would toggle it shut.
        const folded = await page.evaluate(() => Boolean(document.querySelector("#agents")?.classList.contains("fixed-collapsed")));
        if (folded) await page.locator('#agents .project-head[data-toggle-fixed="agents"]').click();
        await page.waitForSelector(CARD, { timeout: 45000, state: "attached" });
        await page.setViewportSize({ width: WIDTH, height: HEIGHT });
        // The card at the top of the window, under the sticky bar, so a wheel over its head goes to the page.
        await page.evaluate(
          ([thread]) => {
            const card = document.querySelector(`.job[data-thread="${thread}"]`);
            const top = card.getBoundingClientRect().top + window.scrollY;
            window.scrollTo(0, Math.max(0, top - 150));
          },
          [THREAD],
        );
        await page.waitForFunction(
          ([thread]) => {
            const card = document.querySelector(`.job[data-thread="${thread}"]`);
            const n = card && card.querySelector(".pager-n");
            return Boolean(n && n.textContent.trim().startsWith("14"));
          },
          [THREAD],
          { timeout: 45000 },
        );
      };
      const read = async (label, turnId) => {
        const m = await page.evaluate(measure, { thread: THREAD, turnId });
        out.cases.push({ label, ...m });
        if (m.missing) out.notMeasured.push(`${label}: ${m.missing}`);
        return m;
      };
      const shot = async (name) => {
        const file = path.join(SHOTS, `${name}.png`);
        await page.screenshot({ path: file });
        note(`screenshot ${file}`);
      };
      // Wait for a drawn fact, never for a duration. A condition the page never reaches is reported, not waited out.
      const until = async (label, fn, arg) => {
        try {
          await page.waitForFunction(fn, arg, { timeout: 20000 });
          return true;
        } catch {
          out.notMeasured.push(`${label}: the page never reached it`);
          note(`not reached: ${label}`);
          return false;
        }
      };
      const pressPager = async (dir) => {
        await page.locator(`${CARD} button[data-turn-page="${dir}"]`).click();
      };
      // The board's reading anchor re-measures its baseline 160 ms after the reader's own page scroll. A press that
      // moved the page (Playwright scrolls a control into view, and the card keeps its bar still) leaves that baseline
      // stale for a moment, and an arrival measured inside it would be blamed for the correction the stale baseline
      // causes. This waits for the page's own book to agree with the page it is on, so every "before" below is a
      // settled reading. A condition, never a duration.
      const settled = async () => {
        try {
          await page.waitForFunction(
            () => {
              try {
                if (typeof anchorState === "undefined" || !anchorState || !anchorState.el) return true;
                if (!anchorState.el.isConnected) return true;
                return Math.abs(anchorState.el.getBoundingClientRect().top - anchorState.top) <= 1;
              } catch {
                return true;
              }
            },
            null,
            { timeout: 4000 },
          );
        } catch {
          note("the reading anchor's baseline did not settle (the page's own book still differs from its layout)");
        }
      };
      // The reader's press: a real click in the box, a typed sentence, a real Enter. The POST is answered here.
      const submit = async (turn, lines = 12) => {
        await page.unroute("**/api/agents/reply").catch(() => {});
        await page.route("**/api/agents/reply", async (route) => {
          await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(answer(turn, lines)) });
        });
        await page.locator(`${CARD} ${BOX}`).first().click();
        await page.keyboard.type("one more thing to do");
        await page.keyboard.press("Enter");
      };
      // An automated turn, through the page's own updateJob (the path an SSE frame uses), with no scroll flag and the
      // origin kind the writer records.
      const automated = async (turn, kind) => {
        await page.evaluate(
          ([job]) => updateJob(job, { scroll: false }),
          [turnJob(THREAD, turn, { status: "done", at: Date.now() - 1000, origin: { kind }, lines: 3 })],
        );
      };
      const settle = async (turn) => {
        await page.evaluate((job) => updateJob(job, { scroll: false }), turnJob(THREAD, turn, { status: "done", at: Date.now() - 1000 }));
      };
      // The answer's first chunk, through the page's own append path (the one an SSE jobline frame calls).
      const chunk = async (turn, from, count) => {
        await page.evaluate(
          ([thread, id, first, n]) => {
            for (let i = 0; i < n; i += 1) {
              appendJobLine({ id, line: { kind: "out", text: `answer line ${first + i} the reader came to watch`, lid: 900000 + first + i, at: Date.now() + i } });
            }
          },
          [THREAD, `${THREAD}${turn}`, from, count],
        );
      };
      const drawn = (turn) => `.job[data-thread="${THREAD}"] .job-body > .turn[data-turn="${THREAD}${turn}"]`;

      // ---- the jitter probe ---------------------------------------------------------------------------------------
      // The ledger's reads: what was written since the mark, and the most any one console was written in a single
      // animation frame. A console written twice in one frame is the "one write per frame" promise broken.
      const markWrites = async () => {
        const live = await page.evaluate(() => Boolean(window.__writes));
        if (live) await page.evaluate(() => { window.__writes.length = 0; });
        return live;
      };
      const writes = async (only = null) =>
        page.evaluate(([ids]) => {
          const all = window.__writes || [];
          const byIds = ids ? all.filter((w) => ids.includes(w.id)) : all;
          // A box that was replaced before the count is read is not a console the reader is looking at: its write was
          // spent on a node the next rebuild threw away. The ledger keeps the element, so the answer is its own.
          const rows = byIds.filter((w) => !w.el || w.el.isConnected);
          const per = new Map();
          for (const w of rows) {
            if (!per.has(w.id)) per.set(w.id, new Map());
            const frames = per.get(w.id);
            frames.set(w.frame, (frames.get(w.frame) || 0) + 1);
          }
          const perConsole = {};
          for (const [id, frames] of per) perConsole[id] = Math.max(...frames.values());
          return {
            total: rows.length,
            dropped: byIds.length - rows.length,
            maxPerFrame: Object.keys(perConsole).length ? Math.max(...Object.values(perConsole)) : 0,
            perConsole,
            ids: [...per.keys()].sort(),
            frames: new Set(rows.map((w) => w.frame)).size,
            detail: rows.map((w) => `${w.id}#${w.node || "?"}@f${w.frame} ${w.before}->${w.top} max${w.max} ${w.connected ? "in" : "OUT"}${w.at ? ` [${w.at}]` : ""}`),
          };
        }, [only]);
      // Which drawn nodes are the SAME nodes as before an arrival. A card that repaints an unchanged turn hands back a
      // different element, and its console a different row; both are counted here, so "no re-render of unchanged
      // rows" is a node identity and not a height that happens to match.
      const stampCard = async () =>
        page.evaluate(
          ([thread]) => {
            const card = document.querySelector(`.job[data-thread="${thread}"]`);
            const body = card && card.querySelector(":scope > .job-body");
            if (!body) return { missing: "no card body to stamp" };
            const held = new Map();
            for (const turn of body.querySelectorAll(":scope > .turn")) {
              const consoleBox = turn.querySelector("pre.job-out");
              held.set(turn.dataset.turn || "", {
                turn,
                console: consoleBox,
                rows: consoleBox ? [...consoleBox.querySelectorAll("[data-lid]")] : [],
              });
            }
            window.__held = held;
            window.__stampCard = card;
            return { turns: [...held.keys()] };
          },
          [THREAD],
        );
      const sameNodes = async () =>
        page.evaluate(
          ([thread]) => {
            const held = window.__held;
            if (!held) return { missing: "nothing was stamped" };
            const card = document.querySelector(`.job[data-thread="${thread}"]`);
            const out = { turns: 0, turnsSame: 0, rows: 0, rowsSame: 0, replaced: [], rowLoss: [], cardSame: card === window.__stampCard };
            for (const [id, was] of held) {
              const el = card && card.querySelector(`.job-body > .turn[data-turn="${id}"]`);
              if (!el) continue; // paged away: not a claim about a turn that is no longer drawn
              out.turns += 1;
              if (el === was.turn) out.turnsSame += 1;
              else out.replaced.push(id);
              const box = el.querySelector("pre.job-out");
              if (box !== was.console) {
                out.rowLoss.push(`${id}:console`);
                continue;
              }
              for (const row of was.rows) {
                out.rows += 1;
                if (row.isConnected) out.rowsSame += 1;
                else out.rowLoss.push(`${id}:${row.dataset.lid || "?"}`);
              }
            }
            return out;
          },
          [THREAD],
        );

      // ---- (a) his own send from the oldest page ---------------------------------------------------------------
      await open();
      await pressPager("older");
      await pressPager("older");
      await pressPager("older");
      await until("case a: the oldest page is drawn", ([thread]) => {
        const n = document.querySelector(`.job[data-thread="${thread}"] .pager-n`);
        return Boolean(n && n.textContent.trim().startsWith("1"));
      }, [THREAD]);
      await settled();
      const aBefore = await read("a-before", `${THREAD}${TURNS}`);
      note(`a before: pager ${aBefore.pager} - offset ${aBefore.offset} - page [${aBefore.pageIds.join(",")}] - folds ${aBefore.foldBook.filter((k) => k.endsWith(":open")).join(",") || "none"}`);
      measured += 1;
      const aLedger = await markWrites();
      await submit(19);
      await until("case a: the new turn is drawn", ([sel]) => Boolean(document.querySelector(sel)), [drawn(19)]);
      await chunk(19, 1, 4);
      await until("case a: the chunk is in the console", ([id]) => {
        const box = document.querySelector(`pre.job-out[data-out="${id}"]`);
        return Boolean(box && box.querySelectorAll("[data-lid]").length >= 16);
      }, [`${THREAD}19`]);
      const aWrites = aLedger ? await writes([`${THREAD}19`]) : null;
      const aAfter = await read("a-after", `${THREAD}19`);
      note(`a after : pager ${aAfter.pager} - offset ${aAfter.offset} - page [${aAfter.pageIds.join(",")}] - open [${aAfter.openIds.join(",")}] - console ${aAfter.console?.top}/${aAfter.console?.max} (gap ${aAfter.console?.gap}, ${aAfter.console?.rows} rows) - window ${aAfter.windowY}`);
      note(`a writes: ${aWrites ? `${aWrites.total} on the new console in ${aWrites.frames} frame(s), at most ${aWrites.maxPerFrame} in one` : "no ledger"}${aWrites && aWrites.maxPerFrame > 1 ? ` :: ${aWrites.detail.join(" ")}` : ""}`);
      const aBoxes = await page.evaluate(
        ([id]) => [...document.querySelectorAll(`pre.job-out[data-out="${id}"]`)].map((b) => ({
          top: Math.round(b.scrollTop),
          inJobs: Boolean(b.closest("#jobs")),
          host: String(b.closest(".job[data-thread]")?.parentElement?.className || "").slice(0, 40),
        })),
        [`${THREAD}19`],
      );
      note(`a boxes : ${JSON.stringify(aBoxes)}`);
      check(aBoxes.length === 1, "one console carries the turn he sent, not a copy left behind by a rebuild", `${aBoxes.length} box(es)`);
      check(aBefore.pageIds.length > 0 && aBefore.offset === 3, "the fixture put the reader on the oldest of four pages", `offset ${aBefore.offset} - ${aBefore.pager}`);
      check(aAfter.offset === 0, "his own send lands the card on its last page", `offset ${aBefore.offset} -> ${aAfter.offset}`);
      check(aAfter.pageIds.includes(`${THREAD}19`), "the new turn is on the page the card landed on", aAfter.pageIds.join(","));
      check(sameSet(aAfter.openIds, [`${THREAD}19`]), "every turn is folded and the one he typed is the only open turn", `open [${aAfter.openIds.join(",")}]`);
      const closedBook = aAfter.foldBook.filter((k) => k.endsWith(":closed") && !k.startsWith("pin:")).length;
      check(closedBook === TURNS, "the fold book holds every earlier turn closed", `${closedBook} of ${TURNS}`);
      check((aAfter.console?.gap ?? 99) <= 1, "the new turn's console is at its foot and received the lines", `gap ${aAfter.console?.gap}px - ${aAfter.console?.rows} rows`);
      check(aAfter.ownTail.includes(`${THREAD}19`), "the tail is armed for the turn he sent", `ownTail [${aAfter.ownTail.join(",")}]`);
      check(Boolean(aWrites && aWrites.total > 0), "the follow wrote the new console's own scroll", aWrites ? `${aWrites.total} write(s)` : "no ledger");
      check(!aWrites || aWrites.maxPerFrame <= 1, "and wrote each console at most once per animation frame", aWrites ? `at most ${aWrites.maxPerFrame} in one frame` : "no ledger");
      await shot("01-own-send-from-oldest-page");
      await settle(19);

      // ---- (c) scrolling up inside his own turn stops the tail; the next send starts it again ------------------
      await open();
      await submit(20);
      await until("case c: the new turn is drawn", ([sel]) => Boolean(document.querySelector(sel)), [drawn(20)]);
      await chunk(20, 1, 10);
      await until("case c: the console is a scroll box", ([id]) => {
        const box = document.querySelector(`pre.job-out[data-out="${id}"]`);
        return Boolean(box && box.scrollHeight - box.clientHeight > 40 && box.scrollHeight - box.scrollTop - box.clientHeight <= 1);
      }, [`${THREAD}20`]);
      await settled();
      const cOnTail = await read("c-on-tail", `${THREAD}20`);
      // The reader's wheel up, inside the turn he sent: the box is where he is reading now.
      const boxPoint = await page.evaluate(([id]) => {
        const box = document.querySelector(`pre.job-out[data-out="${id}"]`);
        const r = box.getBoundingClientRect();
        return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
      }, [`${THREAD}20`]);
      await page.mouse.move(boxPoint.x, boxPoint.y);
      await page.mouse.wheel(0, -160);
      await until("case c: the reader's wheel moved the console", ([id]) => {
        const box = document.querySelector(`pre.job-out[data-out="${id}"]`);
        return Boolean(box && box.scrollHeight - box.scrollTop - box.clientHeight > 20);
      }, [`${THREAD}20`]);
      const cParked = await read("c-parked", `${THREAD}20`);
      await chunk(20, 11, 4);
      await page.waitForFunction(([id]) => {
        const box = document.querySelector(`pre.job-out[data-out="${id}"]`);
        return Boolean(box && box.querySelector('[data-lid="900014"]'));
      }, [`${THREAD}20`], { timeout: 20000 }).catch(() => {});
      const cAfterChunk = await read("c-after-chunk", `${THREAD}20`);
      note(`c on tail: console ${cOnTail.console?.top}/${cOnTail.console?.max} - ownTail [${cOnTail.ownTail.join(",")}]`);
      note(`c parked : console ${cParked.console?.top}/${cParked.console?.max} (gap ${cParked.console?.gap}) - window ${cParked.windowY}`);
      note(`c chunk  : console ${cAfterChunk.console?.top}/${cAfterChunk.console?.max} (gap ${cAfterChunk.console?.gap}) - window ${cAfterChunk.windowY}`);
      measured += 1;
      check((cOnTail.console?.gap ?? 99) <= 1, "before the wheel the answer is being watched at the tail", `gap ${cOnTail.console?.gap}px`);
      check(cOnTail.console?.anchor === "none", "the console opts out of the browser's scroll anchoring", `overflow-anchor ${cOnTail.console?.anchor}`);
      check((cParked.console?.gap ?? 0) > 20, "the wheel up moved the console off its newest line", `gap ${cParked.console?.gap}px`);
      check(!cParked.ownTail.includes(`${THREAD}20`), "the tail is off for the turn he scrolled up inside", `ownTail [${cParked.ownTail.join(",")}]`);
      check(
        Math.abs((cAfterChunk.console?.top ?? -1) - (cParked.console?.top ?? -2)) <= 1,
        "the next lines do not chase him",
        `console top ${cParked.console?.top} -> ${cAfterChunk.console?.top}`,
      );
      check((cAfterChunk.console?.gap ?? 0) > (cParked.console?.gap ?? 0) + 20, "the console grew below him instead", `gap ${cParked.console?.gap} -> ${cAfterChunk.console?.gap}`);
      await shot("02-tail-stopped-by-his-scroll");
      await settle(20);
      // His next send starts the tail again, on the new turn.
      await submit(21);
      await until("case c: the next turn is drawn", ([sel]) => Boolean(document.querySelector(sel)), [drawn(21)]);
      await chunk(21, 1, 8);
      await until("case c: the next turn's console is a scroll box at its foot", ([id]) => {
        const box = document.querySelector(`pre.job-out[data-out="${id}"]`);
        return Boolean(box && box.scrollHeight - box.clientHeight > 20 && box.scrollHeight - box.scrollTop - box.clientHeight <= 1);
      }, [`${THREAD}21`]);
      const cAgain = await read("c-next-send", `${THREAD}21`);
      note(`c again  : console ${cAgain.console?.top}/${cAgain.console?.max} (gap ${cAgain.console?.gap}) - ownTail [${cAgain.ownTail.join(",")}]`);
      check((cAgain.console?.gap ?? 99) <= 1, "his next send starts the tail again on the new turn", `gap ${cAgain.console?.gap}px`);
      check(cAgain.ownTail.includes(`${THREAD}21`), "and the new turn is the one armed", `ownTail [${cAgain.ownTail.join(",")}]`);
      await shot("03-next-send-rearms");
      await settle(21);

      // ---- (b) a watchdog turn while he reads an older page with a turn expanded ------------------------------
      await open();
      await pressPager("older");
      await until("case b: the second page is drawn", ([thread]) => {
        const n = document.querySelector(`.job[data-thread="${thread}"] .pager-n`);
        return Boolean(n && state.turnPage.get(thread) === 1 && n.textContent.includes("/ 18"));
      }, [THREAD]);
      // The reader opens one turn on that page by hand: its head is the toggle.
      const expandId = `${THREAD}12`;
      await page.locator(`${CARD} .turn[data-turn="${expandId}"] [data-toggle-turn="${expandId}"]`).click();
      await until("case b: the expanded turn is drawn open", ([sel]) => {
        const el = document.querySelector(sel);
        return Boolean(el && !el.classList.contains("folded"));
      }, [`${CARD} .turn[data-turn="${expandId}"]`]);
      await settled();
      const bBefore = await read("b-before", `${THREAD}${TURNS}`);
      // Every page scroll write between the reader's settled page and the arrival is recorded here, with the stack that
      // made it. The arrival must not write one, and this is the check that says so rather than inferring it from the
      // two readings.
      await page.evaluate(() => {
        window.__scrolls = [];
        const sb = window.scrollBy.bind(window);
        const st = window.scrollTo.bind(window);
        window.scrollBy = (...a) => {
          window.__scrolls.push(["by", a[0], a[1], Math.round(window.scrollY), new Error().stack]);
          return sb(...a);
        };
        window.scrollTo = (...a) => {
          window.__scrolls.push(["to", typeof a[0] === "object" ? JSON.stringify(a[0]) : a[0], a[1], Math.round(window.scrollY), new Error().stack]);
          return st(...a);
        };
      });
      note(`b before: pager ${bBefore.pager} - offset ${bBefore.offset} - page [${bBefore.pageIds.join(",")}] - open [${bBefore.openIds.join(",")}] - window ${bBefore.windowY} - rows ${hsum(bBefore)}`);
      const bStamp = await stampCard();
      const bLedger = await markWrites();
      await page.evaluate(() => { window.__carryDebug = true; window.__carryDiff = []; });
      await automated(19, "watchdog");
      await until("case b: the watchdog turn is drawn on the board", ([thread]) => {
        const n = document.querySelector(`.job[data-thread="${thread}"] .pager-n`);
        return Boolean(n && n.textContent.includes(`/ 19`));
      }, [THREAD]);
      const bAfter = await read("b-after", `${THREAD}${TURNS}`);
      const bWrites = bLedger ? await writes(bBefore.rows.map((r) => r.id)) : null;
      const bSame = bStamp.missing ? bStamp : await sameNodes();
      note(`b nodes : ${bSame.turnsSame}/${bSame.turns} turns the same node, ${bSame.rowsSame}/${bSame.rows} rows still connected${bSame.replaced?.length ? ` - replaced [${bSame.replaced.join(",")}]` : ""}${bSame.rowLoss?.length ? ` - lost [${bSame.rowLoss.join(",")}]` : ""}`);
      note(`b writes: ${bWrites ? `${bWrites.total} write(s) to the consoles he was reading${bWrites.maxPerFrame > 1 ? ` :: ${bWrites.detail.join(" ")}` : ""}` : "no ledger"}`);
      note(`b after : pager ${bAfter.pager} - offset ${bAfter.offset} - page [${bAfter.pageIds.join(",")}] - open [${bAfter.openIds.join(",")}] - window ${bAfter.windowY} - rows ${hsum(bAfter)} - cardDocTop ${bBefore.cardDocTop} -> ${bAfter.cardDocTop}`);
      note(`b above before: ${bBefore.above.join(" || ")}`);
      note(`b above after : ${bAfter.above.join(" || ")}`);
      const scrolls = await page.evaluate(() => (window.__scrolls || []).map(([kind, a, b, y, stack]) => `${kind} ${a}${b == null ? "" : `,${b}`} at y=${y} :: ${String(stack || "").split("\n").slice(1, 4).join(" | ")}`));
      note(`b scroll writes: ${scrolls.length ? `\n        ${scrolls.join("\n        ")}` : "none"}`);
      measured += 1;
      check(scrolls.length === 0, "the watchdog turn writes no page scroll at all", `${scrolls.length} write(s)`);
      check(bBefore.offset === 1, "the reader is on the second page back", `offset ${bBefore.offset} - ${bBefore.pager}`);
      check(bAfter.offset === bBefore.offset, "the watchdog turn does not move the page offset", `${bBefore.offset} -> ${bAfter.offset}`);
      check(sameSet(bAfter.foldBook, bBefore.foldBook), "it writes nothing in the fold book", `${bAfter.foldBook.length} entries, ${sameSet(bAfter.foldBook, bBefore.foldBook) ? "identical" : "changed"}`);
      check(sameSet(bAfter.openIds, bBefore.openIds), "and every fold on the drawn page is as he left it", `open [${bAfter.openIds.join(",")}]`);
      check(bAfter.windowY === bBefore.windowY, "scrollTop does not move by a single pixel", `${bBefore.windowY} -> ${bAfter.windowY}`);
      check(bAfter.pinnedOut.join(",") === bBefore.pinnedOut.join(","), "no console is pinned or unpinned by it", `[${bBefore.pinnedOut.join(",")}] -> [${bAfter.pinnedOut.join(",")}]`);
      check(Boolean(bSame && bSame.turns >= 3), "the watchdog turn still meets the page it landed on", bSame?.missing || `${bSame?.turns} unchanged turns left to compare`);
      check(Boolean(bSame && bSame.turnsSame === bSame.turns), "no unchanged turn is re-rendered, the same node is handed back", bSame?.missing || `${bSame?.turnsSame}/${bSame?.turns} same node${bSame?.replaced?.length ? ` - ${bSame.replaced.join(",")}` : ""}`);
      check(Boolean(bSame && bSame.rowsSame === bSame.rows), "and no row inside an unchanged console is replaced", bSame?.missing || `${bSame?.rowsSame}/${bSame?.rows} rows connected${bSame?.rowLoss?.length ? ` - ${bSame.rowLoss.join(",")}` : ""}`);
      check(!bWrites || bWrites.maxPerFrame <= 1, "no console he was reading is written twice in one frame", bWrites ? `at most ${bWrites.maxPerFrame} in one frame, ${bWrites.total} write(s)` : "no ledger");
      const bTopsAfter = new Map((bAfter.consoles || []).map((c) => [c.id, c.top]));
      const bTopsSame = (bBefore.consoles || []).every((c) => !bTopsAfter.has(c.id) || bTopsAfter.get(c.id) === c.top);
      note(`b tops  : ${(bBefore.consoles || []).map((c) => `${c.id}:${c.top}${bTopsAfter.has(c.id) ? `->${bTopsAfter.get(c.id)}` : " (paged away)"}`).join(" ")}`);
      check(bTopsSame, "every console he was reading is exactly where he left it", (bBefore.consoles || []).map((c) => `${c.id}:${c.top}`).join(" "));
      await shot("04-watchdog-while-reading");
      await settle(19);

      // ---- (d) two automated turns in a row: no layout shift --------------------------------------------------
      await open();
      await pressPager("older");
      await until("case d: the second page is drawn", ([thread]) => {
        const n = document.querySelector(`.job[data-thread="${thread}"] .pager-n`);
        return Boolean(n && state.turnPage.get(thread) === 1 && n.textContent.includes("/ 18"));
      }, [THREAD]);
      await settled();
      const dBefore = await read("d-before", `${THREAD}${TURNS}`);
      const dStamp = await stampCard();
      const dLedger = await markWrites();
      await automated(19, "assistant-wake");
      await until("case d: the first automated turn is drawn", ([thread]) => {
        const n = document.querySelector(`.job[data-thread="${thread}"] .pager-n`);
        return Boolean(n && n.textContent.includes(`/ 19`));
      }, [THREAD]);
      const dOne = await read("d-one", `${THREAD}${TURNS}`);
      await automated(20, "assistant-message");
      await until("case d: the second automated turn is drawn", ([thread]) => {
        const n = document.querySelector(`.job[data-thread="${thread}"] .pager-n`);
        return Boolean(n && n.textContent.includes(`/ 20`));
      }, [THREAD]);
      const dTwo = await read("d-two", `${THREAD}${TURNS}`);
      const dWrites = dLedger ? await writes(dBefore.rows.map((r) => r.id)) : null;
      const dSame = dStamp.missing ? dStamp : await sameNodes();
      note(`d nodes : ${dSame.turnsSame}/${dSame.turns} turns the same node, ${dSame.rowsSame}/${dSame.rows} rows still connected${dSame.replaced?.length ? ` - replaced [${dSame.replaced.join(",")}]` : ""}`);
      note(`d writes: ${dWrites ? `${dWrites.total} write(s) to the consoles he was reading` : "no ledger"}`);
      note(`d before: pager ${dBefore.pager} - window ${dBefore.windowY} - rows ${hsum(dBefore)} - heights [${dBefore.rows.map((r) => r.h).join(",")}]`);
      note(`d one   : pager ${dOne.pager} - window ${dOne.windowY} - rows ${hsum(dOne)} - heights [${dOne.rows.map((r) => r.h).join(",")}]`);
      note(`d two   : pager ${dTwo.pager} - window ${dTwo.windowY} - rows ${hsum(dTwo)} - heights [${dTwo.rows.map((r) => r.h).join(",")}]`);
      measured += 1;
      check(dOne.offset === dBefore.offset && dTwo.offset === dBefore.offset, "the page offset holds across both", `${dBefore.offset} -> ${dOne.offset} -> ${dTwo.offset}`);
      check(sameSet(dTwo.foldBook, dBefore.foldBook), "neither writes the fold book", `${sameSet(dTwo.foldBook, dBefore.foldBook) ? "identical" : "changed"}`);
      check(dOne.windowY === dBefore.windowY && dTwo.windowY === dBefore.windowY, "scrollTop holds across both", `${dBefore.windowY} -> ${dOne.windowY} -> ${dTwo.windowY}`);
      check(
        Math.abs(hsum(dOne) - hsum(dBefore)) <= 1 && Math.abs(hsum(dTwo) - hsum(dBefore)) <= 1,
        "the drawn rows keep their heights",
        `${hsum(dBefore)} -> ${hsum(dOne)} -> ${hsum(dTwo)}`,
      );
      check(dOne.cardH === dBefore.cardH && dTwo.cardH === dBefore.cardH, "so the card is exactly as tall", `${dBefore.cardH} -> ${dOne.cardH} -> ${dTwo.cardH}`);
      check(Boolean(dSame && dSame.turnsSame === dSame.turns), "two automated turns in a row re-render no unchanged turn", dSame?.missing || `${dSame?.turnsSame}/${dSame?.turns} same node${dSame?.replaced?.length ? ` - ${dSame.replaced.join(",")}` : ""}`);
      check(Boolean(dSame && dSame.rowsSame === dSame.rows), "and replace no row inside an unchanged console", dSame?.missing || `${dSame?.rowsSame}/${dSame?.rows} rows connected`);
      check(!dWrites || dWrites.maxPerFrame <= 1, "and neither writes a console he was reading twice in one frame", dWrites ? `at most ${dWrites.maxPerFrame} in one frame, ${dWrites.total} write(s)` : "no ledger");
      await shot("05-two-automated-turns");

      out.jitter = {
        ownSendWrites: aWrites,
        readingWrites: bWrites,
        twoTurnWrites: dWrites,
        nodes: { watchdog: bSame, twice: dSame },
      };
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
console.log(`\n${checks - failures}/${checks} checks held${measured ? "" : " - nothing was measured"}`);
console.log(failures ? `RESULT: ${failures}/${checks} FAILED` : `RESULT: ALL PASS (${checks} checks)`);
process.exit(failures ? 1 : 0);
