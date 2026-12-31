#!/usr/bin/env node
// HARNESS: LIVE GATE
//
// THE COMPOSER GATE: typing in a composer must not move the page, in any of the four shapes a composer is drawn in.
//
//   node tools/verify-composer-page-scroll.mjs                     # this checkout
//   node tools/verify-composer-page-scroll.mjs --root <export>     # serve a `git archive` of another build
//   node tools/verify-composer-page-scroll.mjs --shots <dir>       # where the screenshots go
//   node tools/verify-composer-page-scroll.mjs --json <file>       # keep the raw ledger
//   node tools/verify-composer-page-scroll.mjs --width 1920 --height 1080
//   node tools/verify-composer-page-scroll.mjs --only page-flow    # one shape, for a quick read
//
// THE BUG THIS PINS (rows 1732, 1736 and 1752). A reader with the assistant panel docked right and a thread open typed a
// reply and the BOARD moved under him - the repo list crept one step per key, while the docked panel stood still.
// Row 1732 found `growReplyBox` writing a PAGE scroll on every keystroke (`window.scrollBy(0, r.bottom - room)`) and
// capped the box at the room under its own top; row 1736 proved the docked rail was not the writer, but its proof was
// empty (the guard it read was `box.closest("#assistant")`, and the rail IS #assistant), so the reader's own shape was
// never explained. Row 1752 measured the three candidates that were left - a per-keystroke state write that repaints the
// board, the anchor's "keep the reader's place" pass landing on a stale baseline, and a scroll-into-view - and none of
// them fires: with the rail docked, ten keys write nothing, move nothing, repaint nothing (0 childList records on the
// board's lists) and resize nothing the anchor observes (0 entries on all six ids it watches). The one typing-path page
// write the code still had was that same `growReplyBox` line, and it fires only for a composer the PAGE carries - which
// is why the docked rail read 0 on every build, and why the row's report survived a fix aimed at the rail.
//
// SO THE PAGE WRITE IS GONE, not guarded: `growReplyBox` no longer calls window.scrollBy at all. A box the page carries
// is capped at the room under its own top and may SHRINK to it, so its foot is inside `innerHeight - 14` at every key
// and neither the app nor the browser has a reason to scroll the page for the caret. What is left of the draft scrolls
// inside the box. This gate therefore holds ONE standard for every shape: ten real keys, ZERO page writes, a scrollTop
// that is the same number either side of every key, no element moved - and the docked shape's series is quoted against
// the float's, which is the same composer in the same sandbox with the panel NOT docked, as the control.
//
// WHAT IS MEASURED, per shape, from the painted page: ten real keys typed into the composer, and for each key the
// `document.scrollingElement.scrollTop` BEFORE and AFTER, every page-level write in between (window.scrollTo,
// window.scrollBy, Element.prototype.scrollIntoView and an assignment to scrollTop, each with the stack that made
// it), and every element that actually moved. The composer is a contenteditable, not a textarea, so the keys are
// page.keyboard's own input - nothing synthetic reaches the page.
//
// THE FOUR SHAPES. One sandbox panel of this build (tools/panel-testkit.mjs: spare port, own PANEL_CONFIG, its own
// job store, the reader's panel on 7331 is never started, read or written), one fixture repo whose board is taller
// than the window, and twelve settled turns in each thread so every card has a console to carry:
//
//   1. docked rail     the assistant's Chat pane, the composer pinned at the card body's foot (`.reply` is sticky
//                      there: public/pipeline.css)
//   2. float           the same card in the floating frame (`dockMode: floating` in the sandbox's config)
//   3. card in a pane  a board card pulled out to fill the window (`.job.maximized`), its `.job-body` the scroller
//   4. page flow       a board card's composer riding the page, which is the one shape the page really carries
//
// WHAT EACH SHAPE MUST ANSWER. ALL FOUR: ZERO page writes while typing, a scrollTop trace that is the same number on
// both sides of every key, and no element moved - the page does not move, at all, in any shape. Shape 4 also proves the
// box GREW inside the trace and that its foot never passes the room: a composer the page carries stops at the room
// under its own top instead of asking the page to follow it. Shape 4b is the reader's own case (the box starting BELOW
// the room): the box comes back inside the room on the first key and the page still does not move.
//
// THE FAILING-FIRST PROOF is `--root`, the rule the other page gates use: the same harness against a `git archive`
// of another build, served with that build's own server.js, lib/ and public/. On the build before row 1732's fix
// (c3a1e8cc^, v3.85.1) the page-flow shape moves the page on every key that grows the box, and the three other
// shapes answer zero - which is why the row that fixed this could not see the reader's docked shape and the gate
// measures all four:
//
//   SCRATCH=$(mktemp -d) && git archive c3a1e8cc^ | tar -x -C "$SCRATCH"
//   node tools/verify-composer-page-scroll.mjs --root "$SCRATCH"
//
// Exit codes: 0 every shape held; 1 a shape failed; 2 the run did not measure what it claims (no Playwright, no
// composer, no console to carry a shape).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const TREE = path.resolve(opt("--root", path.resolve(HERE, "..")));
const SHOTS = path.resolve(opt("--shots", path.join(os.tmpdir(), "wtgui-composer-page-scroll")));
const JSON_OUT = opt("--json");
const ONLY = opt("--only");
const WIDTH = Number(opt("--width", 1536));
const HEIGHT = Number(opt("--height", 864));
const A = "panel-assistant";
const W = "tkcomposer-work";
const TURNS = 12;
const PER_PAGE = 5;

let checks = 0;
let failures = 0;
let measured = 0;
const out = { tree: TREE, viewport: { width: WIDTH, height: HEIGHT }, shapes: [], errors: [], notMeasured: [] };
const check = (ok, label, detail = "") => {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};
const note = (text) => console.log(`      ${text}`);

// ---- the fixture: twelve settled turns in each thread, and a board taller than the window ----------------------
// The fixture repo and the job store are built under the sandbox, so nothing here names a path from the machine
// this file was written on. Sixteen worktrees make the board tall enough that a page-level write has somewhere to
// go: a document with nowhere to scroll would pass this gate without measuring anything.
const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-composer-page-scroll-"));
mkdirSync(path.join(dir, "logs"), { recursive: true });
const { freePort, git, startPanel } = await import(pathToFileURL(path.join(TREE, "tools", "panel-testkit.mjs")).href);
const { loadPlaywright, withBrowser, withPage } = await import(pathToFileURL(path.join(TREE, "tools", "browser.mjs")).href);

const repo = path.join(dir, "repos", "composer-repo");
mkdirSync(path.join(repo, ".worktrees"), { recursive: true });
git(repo, "init", "-q", "-b", "main");
writeFileSync(path.join(repo, "README.md"), "# the composer gate's board\n", "utf8");
git(repo, "add", ".");
git(repo, "commit", "-q", "-m", "first");
for (let i = 1; i <= 16; i += 1) {
  git(repo, "worktree", "add", "-q", "-b", `wtgui/composer-row-${i}-a1b2c${i}`, path.join(repo, ".worktrees", `composer-row-${i}-a1b2c${i}`), "main");
}

const now = Date.now();
const seedLines = (turn, n) => [
  { kind: "text", text: `turn ${turn}: what the assistant did about the plumbing`, lid: turn * 100 + 1, at: now + 1 },
  ...Array.from({ length: n }, (_, k) => ({ kind: "tool", text: `terminal . step ${k + 1} of turn ${turn}`, lid: turn * 100 + k + 2, at: now + k + 2 })),
];
function turnJob(thread, turn, { status = "done", lines = 14, at = now, id = null } = {}) {
  return {
    id: id || `${thread === A ? "tkc" : "tkw"}${String(turn).padStart(2, "0")}`,
    thread,
    turn,
    reply: turn > 1,
    assistant: thread === A,
    prompt: `turn ${turn}: the reader's ask`,
    status,
    exitCode: status === "done" ? 0 : undefined,
    startedAt: new Date(at).toISOString(),
    endedAt: status === "done" ? new Date(at + 30_000).toISOString() : undefined,
    cwd: path.join(dir, "assistant-cwd"),
    lines: seedLines(turn, lines),
  };
}
const jobs = [];
for (let i = 1; i <= TURNS; i += 1) {
  jobs.push(turnJob(A, i, { at: now - (TURNS - i + 1) * 600_000 }));
  jobs.push(turnJob(W, i, { at: now - (TURNS - i + 1) * 600_000 }));
}
writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ savedAt: new Date(now).toISOString(), jobs }, null, 1));
const assistants = { version: 2, assistants: [{ id: "assistant-1", name: "Assistant #1", threadId: A }] };
writeFileSync(path.join(dir, "logs", "assistants.json"), JSON.stringify(assistants, null, 1));

const PW = loadPlaywright({ root: TREE });
if (!PW) {
  console.log(`BROWSER-HALF-NOT-RUN  the composer's page scroll, in four shapes - Playwright is not installed here (set PANEL_PLAYWRIGHT_ROOT)`);
  process.exit(2);
}

// The panel's own config: a dead apiServer, no discovery sweep, no gateway. `dockMode` is the panel's one frame
// setting (public/assistant.js `dockModeOf`), so the float shape is the SAME card in the same sandbox with one
// config value changed - not a second layout invented here.
async function bootFrame(dockMode) {
  const frameDir = path.join(dir, dockMode === "floating" ? "sandbox-float" : "sandbox-docked");
  mkdirSync(path.join(frameDir, "logs"), { recursive: true });
  const { copyFileSync, existsSync } = await import("node:fs");
  for (const name of ["jobs.json", "assistants.json"]) {
    const from = path.join(dir, "logs", name);
    if (existsSync(from)) copyFileSync(from, path.join(frameDir, "logs", name));
  }
  const port = await freePort();
  const panel = await startPanel({
    dir: frameDir,
    root: TREE,
    port,
    config: {
      refreshSeconds: 3600,
      worktreeSeconds: 3600,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      fetchSeconds: -1,
      discoverSeconds: 3600,
      threads: 1,
      defaultCwd: repo,
      scanRoots: [path.join(dir, "repos")],
      apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
      assistant: { enabled: true, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
      ...(dockMode === "floating" ? { dockMode: "floating" } : {}),
    },
  });
  return panel;
}

// ---- the page side ------------------------------------------------------------------------------------------
// Every page-level write, with the stack that made it, and every element that actually moved. Installed AFTER the
// shape is laid out and BEFORE the first measured key, so the ledger holds the typing and nothing else.
function installMovers() {
  const root = document.scrollingElement || document.documentElement;
  const stack = () => String(new Error().stack || "").split("\n").slice(2, 6).map((s) => s.trim()).join(" <- ");
  window.__writes = [];
  window.__moves = [];
  window.__last = new Map();
  const push = (what, detail) => window.__writes.push({ what, detail, top: Math.round(root.scrollTop), stack: stack() });
  const st = window.scrollTo.bind(window);
  window.scrollTo = (...a) => {
    const arg = a[0];
    push("window.scrollTo", arg && typeof arg === "object" ? Number(arg.top) : Number(a[1]));
    return st(...a);
  };
  const sb = window.scrollBy.bind(window);
  window.scrollBy = (...a) => {
    const arg = a[0];
    const dy = arg && typeof arg === "object" ? Number(arg.top) : Number(a[1]);
    push("window.scrollBy", Math.round(root.scrollTop + dy));
    return sb(...a);
  };
  const siv = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (...a) {
    push("scrollIntoView", `${this.tagName}.${String(this.className || "").split(" ")[0]}`);
    return siv.apply(this, a);
  };
  const d = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");
  Object.defineProperty(Element.prototype, "scrollTop", {
    configurable: true,
    enumerable: d.enumerable,
    get: d.get,
    set(v) {
      push("scrollTop=", `${this.tagName}.${String(this.className || "").split(" ")[0]} -> ${v}`);
      return d.set.call(this, v);
    },
  });
  // What MOVED, whatever wrote it: a wheel, the browser's own caret scroll, a class change. `scroll` does not
  // bubble, so it is caught in the capture phase on the document.
  document.addEventListener(
    "scroll",
    (e) => {
      const t = e.target === document ? root : e.target;
      const label = t === root ? "document.scrollingElement" : `${t.tagName}.${String(t.className || "").split(" ")[0]}`;
      const now = Math.round(t.scrollTop);
      const was = window.__last.get(label) ?? now;
      window.__last.set(label, now);
      if (now !== was) window.__moves.push({ el: label, from: was, to: now });
    },
    true,
  );
  // A REPAINT OF THE BOARD IS A MUTATION, and row 1752's first candidate was "the draft save repaints the board, and
  // the repaint's keep-the-reader's-place pass moves the list". Child records only, and NOT the ones the reader's own
  // keystroke makes: a contenteditable inserts a text node per character, and that node is the draft, not a repaint.
  // Counted per key, on the two lists a repaint would rebuild plus the three fixed blocks above them.
  window.__mut = 0;
  window.__mutWhere = {};
  try {
    window.__mo = new MutationObserver((recs) => {
      const box = window.__box || null;
      for (const r of recs) {
        if (r.type !== "childList") continue;
        if (box && (r.target === box || box.contains(r.target))) continue; // the draft's own text node
        window.__mut += 1;
        const host = r.target && r.target.closest ? r.target.closest("[id]") : null;
        const where = `${r.target && r.target.nodeName ? r.target.nodeName.toLowerCase() : "?"}${host && host.id ? " in #" + host.id : ""}`;
        window.__mutWhere[where] = (window.__mutWhere[where] || 0) + 1;
      }
    });
    for (const id of ["projects", "jobs", "agents", "newagent", "approvals"]) {
      const el = document.getElementById(id);
      if (el) window.__mo.observe(el, { childList: true, subtree: true });
    }
  } catch {
    /* no MutationObserver: the count stays 0 and the shape says so */
  }
  // CANDIDATE 2: THE ANCHOR'S OWN TRIGGER. `public/board/anchor.js` compensates the page only from a ResizeObserver on
  // these six ids, so an observer on the same six answers "can the keep-the-reader's-place pass run at all while the
  // reader types". Zero entries per key is the proof that it cannot; a count above zero with the page still constant is
  // the paint being absorbed where it belongs.
  window.__ro = 0;
  try {
    window.__roObs = new ResizeObserver(() => {
      window.__ro += 1;
    });
    for (const id of ["main", "projects", "jobs", "newagent", "agents", "approvals"]) {
      const el = document.getElementById(id);
      if (el) window.__roObs.observe(el);
    }
  } catch {
    /* no ResizeObserver: the count stays 0 and the shape says so */
  }
}
const frame = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
const readBox = (page, sel) =>
  page.evaluate((s) => {
    const box = [...document.querySelectorAll(s)].find((b) => b.getBoundingClientRect().width > 80);
    if (!box) return null;
    const r = box.getBoundingClientRect();
    const text = box.value != null ? box.value : box.textContent || "";
    return {
      rect: { top: Math.round(r.top), bottom: Math.round(r.bottom), h: Math.round(r.height) },
      room: innerHeight - 14,
      len: text.length,
      overflowY: getComputedStyle(box).overflowY,
    };
  }, sel);

// WHICH SCROLLER OWNS THE BOX, restated from the page's own rule so the gate can print the shape it measured: a
// fixed or sticky ancestor, or a scroller with content past its box, means the page cannot reveal the composer.
function scrollerOf(sel) {
  const box = [...document.querySelectorAll(sel)].find((b) => b.getBoundingClientRect().width > 80);
  if (!box) return null;
  const root = document.scrollingElement || document.documentElement;
  for (let n = box.parentElement; n && n !== root && n !== document.documentElement; n = n.parentElement) {
    const cs = getComputedStyle(n);
    const name = `${n.tagName}.${String(n.className || "").split(" ")[0]}`;
    if (cs.position === "fixed" || cs.position === "sticky") return { scroller: name, why: `${cs.position}` };
    if (/(^|\s)(auto|scroll|overlay)(\s|$)/.test(cs.overflowY) && n.scrollHeight > n.clientHeight + 1) {
      return { scroller: name, why: `scroller ${n.scrollTop}/${n.scrollHeight - n.clientHeight}` };
    }
  }
  return { scroller: "the page", why: "no fixed/sticky ancestor and no scroller with content past its box" };
}

// THE TEN KEYS CROSS A WRAP, so the box really grows inside the trace: ten plain letters into a line that has room
// left would measure nothing at all. The wrap distance is FOUND by typing real keys until the box ticks up; the shape
// is then rebuilt (a reload, so the box is the page's own again - a backspace does not shrink a box whose overflow is
// hidden, so the draft cannot be walked back) and the same draft is typed one key short of the wrap. The ten measured
// keys are then the ones that grow the box.
const PHRASE = "the reader types into a composer and the board must not move - ";
async function wrapScan(page, sel) {
  const heightOf = async () => {
    await frame(page);
    return page.evaluate((s) => {
      const b = [...document.querySelectorAll(s)].find((x) => x.getBoundingClientRect().width > 80);
      return b ? Math.round(b.getBoundingClientRect().height) : 0;
    }, sel);
  };
  const h0 = await heightOf();
  let typed = 0;
  // A board card's composer is as wide as its card (about 230 characters a line at this window), so the probe is
  // allowed twelve hundred keys: the wrap is real typing, not a shortcut, and a shorter probe would measure a box
  // that never had to grow.
  for (let i = 0; i < 1200; i += 1) {
    await page.keyboard.type(PHRASE[i % PHRASE.length]);
    typed += 1;
    const h = await heightOf();
    if (h > h0) return { keys: typed, startHeight: h0, wrappedTo: h };
  }
  return { keys: 0, startHeight: h0, wrappedTo: h0 };
}

// The ten measured keys, with the page's own number before and after each one.
async function tenKeys(page, sel) {
  const keys = "the reader".split(""); // ten keys, and every one of them a real press
  const trace = [];
  for (let i = 0; i < keys.length; i += 1) {
    const before = await page.evaluate(() => {
      window.__writes = [];
      window.__moves = [];
      window.__mut = 0;
      window.__ro = 0;
      const root = document.scrollingElement || document.documentElement;
      const b = [...document.querySelectorAll(window.__sel)].find((x) => x.getBoundingClientRect().width > 80);
      const r = b.getBoundingClientRect();
      return { top: Math.round(root.scrollTop), bottom: Math.round(r.bottom), h: Math.round(r.height), len: (b.value != null ? b.value : b.textContent || "").length };
    });
    await page.keyboard.type(keys[i]);
    await frame(page);
    const after = await page.evaluate(() => {
      const root = document.scrollingElement || document.documentElement;
      const b = [...document.querySelectorAll(window.__sel)].find((x) => x.getBoundingClientRect().width > 80);
      const r = b.getBoundingClientRect();
      return { top: Math.round(root.scrollTop), bottom: Math.round(r.bottom), h: Math.round(r.height), writes: window.__writes, moves: window.__moves, repaints: window.__mut, resizes: window.__ro };
    });
    trace.push({ key: keys[i], before, after });
    console.log(
      `      key ${i + 1} ${JSON.stringify(keys[i])}  scrollTop ${before.top} -> ${after.top}  writes ${after.writes.length}` +
        `  moved ${JSON.stringify(after.moves)}  repaints ${after.repaints}  anchor resizes ${after.resizes}  box ${before.h} -> ${after.h}px  bottom ${before.bottom} -> ${after.bottom}`,
    );
    for (const w of after.writes) console.log(`        WRITE ${w.what} ${w.detail} @top=${w.top}  ${w.stack}`);
  }
  return trace;
}

const shapeNames = [
  // The reader's own geometry is the dock at HALF the window (row 1752's words: "docked to the right half"), and the
  // rail's width is `assistant.js`'s clamp of `wm.assistantWidth` - so the shape is drawn by handing the page the number
  // the reader's own drag would leave, not by writing a width here.
  { id: "docked-rail", label: "1. docked rail - the assistant's Chat pane, composer pinned at the card body's foot", dockWidth: "half" },
  { id: "float", label: "2. float - the same card in the floating frame (the UNDOCKED CONTROL for shape 1)", dockWidth: "half" },
  { id: "pane", label: "3. card in a pane - a board card maximized, its .job-body the scroller" },
  { id: "page-flow", label: "4. page flow - a board card's composer riding the page" },
];
const wanted = shapeNames.filter((s) => !ONLY || s.id === ONLY || s.id.startsWith(ONLY));
if (!wanted.length) {
  console.log(`nothing selected: --only ${ONLY} matches no shape (${shapeNames.map((s) => s.id).join(", ")})`);
  process.exit(2);
}

const panels = [];
try {
  mkdirSync(SHOTS, { recursive: true });
  // One frame per dock mode, started only if a selected shape needs it.
  const needDocked = wanted.some((s) => s.id !== "float");
  const needFloat = wanted.some((s) => s.id === "float");
  const docked = needDocked ? await bootFrame("docked") : null;
  const floating = needFloat ? await bootFrame("floating") : null;
  for (const p of [docked, floating]) if (p) panels.push(p);
  console.log(`composer page scroll gate on ${TREE}`);
  console.log(`  sandbox: ${docked ? docked.base : floating.base} - ${TURNS} settled turns in ${A} and ${W} - 17 rows - no gateway`);
  console.log(`  viewport ${WIDTH}x${HEIGHT}`);

  await withBrowser(
    async ({ browser }) => {
      // One isolated context per shape: localStorage, scroll and any draft are that shape's own.
      const runShape = async (shape) => {
        const panel = shape.id === "float" ? floating : docked;
        const result = { shape: shape.id, label: shape.label };
        await withPage(
          browser,
          async ({ page, pageErrors }) => {
            page.on("pageerror", (e) => out.errors.push(`${shape.id}: ${String(e && e.message)}`));
            await page.addInitScript((width) => {
              try {
                localStorage.setItem("wm.assistantOpen", "1");
                localStorage.setItem("wm.assistantWidth", String(width === "half" ? Math.round(innerWidth / 2) : 480));
                localStorage.setItem("wtgui.streamWords", "0");
              } catch {
                /* a browser with storage off runs the page's own defaults */
              }
            }, shape.dockWidth || 480);
            // THE SHAPE, drawn twice: once to find where the draft wraps, once (after a reload, a fresh page) to type
            // the measured keys. Everything the shape needs - the frame, the thread open, the card at its foot, the
            // page's offset - is written here and nowhere else, so the two drawings cannot differ.
            const prelude = async () => {
              await page.goto(panel.base, { waitUntil: "domcontentloaded" });
              await page.waitForSelector("#agents .project-head, #jobs .project-head", { timeout: 45_000 });
              // The unattached strip is remembered FOLDED; a reader opens it with a press on its head.
              await page.evaluate(() => {
                const head = document.querySelector('#agents > .project-head[data-toggle-fixed="agents"]');
                if (document.querySelector("#agents")?.classList.contains("fixed-collapsed") && head) head.click();
              });
              await page.waitForSelector(`.job[data-thread="${W}"]`, { timeout: 45_000 });
              // A settled worker card is drawn COLLAPSED on the board: its console, pager and composer come back when
              // the reader opens it, which is the shape both board shapes need.
              await page.evaluate((t) => {
                const card = [...document.querySelectorAll(`.job[data-thread="${t}"]`)].find((c) => c.getBoundingClientRect().width > 80);
                if (card && !card.querySelector(".reply-box[data-reply]")) card.querySelector(":scope > .job-head")?.click();
              }, W);
              await page.waitForSelector(`.job[data-thread="${W}"] .reply-box[data-reply]`, { timeout: 30_000 });
              await page.waitForTimeout(500);
            };

            const setup = async () => {
              let sel = null;
              if (shape.id === "docked-rail" || shape.id === "float") {
                const open = await page.evaluate(() => !document.getElementById("assistant")?.hidden);
                if (!open) await page.click("#btn-assistant");
                await page.waitForSelector("#assistant:not([hidden]) #as-chat", { timeout: 20_000 });
                await page.click('#as-subtabs [data-as-subtab="chat"]');
                await page.waitForSelector(`#as-chat .job[data-thread="${A}"] .turn-pager`, { timeout: 30_000 });
                if (shape.id === "float") {
                  const floatingNow = await page.evaluate(() => document.getElementById("assistant")?.classList.contains("is-floating"));
                  check(floatingNow === true, "2. the frame is the float (dockMode floating reached the page)", `is-floating ${floatingNow}`);
                  result.frame = { floating: floatingNow };
                }
                sel = "#as-chat .reply-box[data-reply]";
                // A thread OPEN: the newest turn's console showing, the body on its foot so the pinned composer is
                // where the reader's caret goes. And THE BOARD PARKED MID-LIST, which is where the reader was when he
                // reported this ("the normal scroll bar up and down through the different repos"): at the page's own
                // top a page write has somewhere to go but nothing to prove, and the docked rail is pinned over a
                // board that is scrolled under it.
                await page.evaluate(() => {
                  const card = document.querySelector("#as-chat .job");
                  const body = card?.querySelector(":scope > .job-body");
                  const turns = body ? [...body.querySelectorAll(":scope > .turn")] : [];
                  const last = turns[turns.length - 1];
                  if (last && last.classList.contains("folded")) last.click();
                  if (body) body.scrollTop = body.scrollHeight;
                });
                await page.evaluate(() => {
                  const el = document.scrollingElement || document.documentElement;
                  el.scrollTop = Math.round((el.scrollHeight - el.clientHeight) * 0.45);
                });
                await page.waitForTimeout(400);
              } else if (shape.id === "pane") {
                // A board card pulled out to fill the window: the card's own control, not a class written here.
                const card = page.locator(`.job[data-thread="${W}"]`).first();
                if (!(await page.evaluate(() => Boolean(document.querySelector(".job.maximized"))))) {
                  await card.locator(".btn-max").first().click();
                  await page.waitForSelector(`.job.maximized[data-thread="${W}"]`, { timeout: 10_000 });
                }
                await page.evaluate(() => {
                  const card = document.querySelector(".job.maximized");
                  const body = card?.querySelector(":scope > .job-body");
                  const turns = body ? [...body.querySelectorAll(":scope > .turn")] : [];
                  const last = turns[turns.length - 1];
                  if (last && last.classList.contains("folded")) last.click();
                  if (body) body.scrollTop = body.scrollHeight;
                });
                await page.waitForTimeout(400);
                sel = `.job.maximized .reply-box[data-reply="${W}"]`;
              } else {
                // The page-flow shape: the composer is placed low on the page and INSIDE the room, so the growth the
                // ten keys cause has room to happen and the page never has to be asked to move for it.
                sel = `.job[data-thread="${W}"] .reply-box[data-reply="${W}"]`;
                await page.evaluate((s) => {
                  const box = [...document.querySelectorAll(s)].find((b) => b.getBoundingClientRect().width > 80);
                  if (!box) return;
                  const el = document.scrollingElement || document.documentElement;
                  const r = box.getBoundingClientRect();
                  // Bottom 40 px inside the room: the box can grow two lines before it reaches the bottom.
                  el.scrollTop = Math.max(0, el.scrollTop + r.bottom - (window.innerHeight - 14 - 40));
                }, sel);
                await page.waitForTimeout(300);
              }
              // The caret at the end of the box, as a click at its foot leaves it: the typing goes in at the caret.
              await page.locator(sel).first().click();
              await page.evaluate((s) => {
                const b = [...document.querySelectorAll(s)].find((x) => x.getBoundingClientRect().width > 80);
                b.focus();
                const range = document.createRange();
                range.selectNodeContents(b);
                range.collapse(false);
                const set = getSelection();
                set.removeAllRanges();
                set.addRange(range);
              }, sel);
              return sel;
            };

            await prelude();
            let sel = await setup();
            const found = await readBox(page, sel);
            if (!found) {
              out.notMeasured.push(`${shape.id}: no visible composer matched ${sel}`);
              check(false, `${shape.label}: a composer was found and typed in`, `nothing matched ${sel}`);
              return;
            }
            const owner = await page.evaluate(scrollerOf, sel);
            result.owner = owner;
            result.start = found;
            note(`${shape.id}: composer ${JSON.stringify(found.rect)} room ${found.room} - the scroller that owns it is ${owner.scroller} (${owner.why})`);

            // A composer the page carries must have room to grow into, or the ten keys measure a box that cannot
            // move and the shape proves nothing. The three other shapes are pinned at a foot and grow upward.
            if (shape.id === "page-flow") {
              check(found.rect.bottom <= found.room, "4. the composer starts inside the room (the growth has room to happen)", `bottom ${found.rect.bottom} of room ${found.room}`);
              check(owner.scroller === "the page", "4. the page is the scroller that owns this composer", owner.scroller);
            } else {
              check(owner.scroller !== "the page", `${shape.label}: the composer is NOT the page's to reveal`, `${owner.scroller} (${owner.why})`);
            }

            // WHERE THE DRAFT WRAPS, found on this drawing and then used on the next one.
            const scan = await wrapScan(page, sel);
            result.wrap = scan;
            if (!scan.keys) {
              out.notMeasured.push(`${shape.id}: the draft never wrapped in 1200 keys, so nothing could be grown`);
              check(false, `${shape.label}: the draft wraps, so the ten keys can grow the box`, "no wrap in 1200 keys");
              return;
            }
            note(`${shape.id}: the draft wraps at key ${scan.keys} (box ${scan.startHeight} -> ${scan.wrappedTo}px) - the shape is rebuilt and typed ${scan.keys - 1} keys in`);

            // THE SAME SHAPE, DRAWN AGAIN: a reload puts the box back where the page draws it, and the same draft is
            // typed one key short of the wrap.
            await page.reload({ waitUntil: "domcontentloaded" });
            await prelude();
            sel = await setup();
            for (let i = 0; i < scan.keys - 1; i += 1) await page.keyboard.type(PHRASE[i % PHRASE.length]);
            await frame(page);
            const placed = await readBox(page, sel);
            check(
              placed && placed.rect.h === scan.startHeight,
              `${shape.label}: the rebuilt draft sits one key short of the wrap`,
              `box ${placed ? placed.rect.h : "missing"}px against ${scan.startHeight}px`,
            );

            await page.evaluate(installMovers);
            await page.evaluate((s) => {
              window.__sel = s;
              window.__box = [...document.querySelectorAll(s)].find((b) => b.getBoundingClientRect().width > 80) || null;
            }, sel);
            measured += 1;
            const trace = await tenKeys(page, sel);
            const pageWrites = trace.reduce((n, t) => n + t.after.writes.filter((w) => /^window\.|^scrollIntoView$/.test(w.what)).length, 0);
            const moved = trace.flatMap((t) => t.after.moves.filter((m) => m.el === "document.scrollingElement"));
            const grewOn = trace.filter((t) => t.after.h > t.before.h).length;
            const tops = trace.map((t) => [t.before.top, t.after.top]);
            result.trace = trace;
            result.pageWrites = pageWrites;
            result.grewOn = grewOn;
            result.pageMoved = moved.length;

            const shot = path.join(SHOTS, `${shape.id}.png`);
            await page.screenshot({ path: shot });
            result.shot = shot;
            note(`${shape.id}: page writes ${pageWrites}, page moves ${moved.length}, the box grew on ${grewOn} of 10 keys, scrollTop trace ${JSON.stringify(tops)}`);
            void pageErrors;

            if (shape.id === "page-flow") {
              // THE PAGE DOES NOT MOVE WHILE THE BOX GROWS - not once, not at all. The box stops at the room under its
              // own top instead, and what is left of the draft scrolls inside it.
              check(pageWrites === 0, "4. ZERO page writes while the box grows, in any key", `${pageWrites} writes`);
              check(trace.every((t) => t.before.top === t.after.top), "4. scrollTop is the same number either side of every key", `tops ${JSON.stringify(tops)}`);
              const overRoom = trace.filter((t) => t.after.bottom > found.room + 1);
              check(overRoom.length === 0, "4. the box's foot never passes the room", JSON.stringify(trace.map((t) => t.after.bottom)));
              check(grewOn > 0, "4. the box GREW inside the trace, so the shape measured a growth", `${grewOn} of 10 keys`);

              // THE SECOND LEG: the composer already BELOW the room, which is the reader's own report on the base
              // build - there every key wrote a page scroll and the board crept by the growth. The box comes back
              // inside the room on the first key and the page is not asked to move for it at any key.
              const shifted = await page.evaluate((s) => {
                const box = [...document.querySelectorAll(s)].find((b) => b.getBoundingClientRect().width > 80);
                const el = document.scrollingElement || document.documentElement;
                const r = box.getBoundingClientRect();
                const room = window.innerHeight - 14;
                // Down is up: scrolling the page back by d moves the box down by d, so its bottom lands 60 px BELOW
                // the room - the shape the base build wrote a scroll for on every key.
                const d = room + 60 - r.bottom;
                el.scrollTop = Math.max(0, el.scrollTop - d);
                return { moved: Math.round(d), top: Math.round(el.scrollTop) };
              }, sel);
              await page.waitForTimeout(300);
              const below = await readBox(page, sel);
              check(below && below.rect.bottom > below.room, "4b. the composer starts BELOW the room, the shape the reader reported", `${below ? below.rect.bottom : "?"} of room ${below ? below.room : "?"}`);
              await page.evaluate(installMovers);
              await page.evaluate((s) => {
                window.__sel = s;
                window.__box = [...document.querySelectorAll(s)].find((b) => b.getBoundingClientRect().width > 80) || null;
              }, sel);
              note(`4b. the page moved back ${shifted.moved}px so the composer sits 60px below the room - ten keys again`);
              const trace2 = await tenKeys(page, sel);
              const writes2 = trace2.reduce((n, t) => n + t.after.writes.filter((w) => /^window\.|^scrollIntoView$/.test(w.what)).length, 0);
              const tops2 = trace2.map((t) => [t.before.top, t.after.top]);
              result.traceBelow = trace2;
              result.pageWritesBelow = writes2;
              note(`4b. page writes ${writes2}, scrollTop trace ${JSON.stringify(tops2)}, box bottoms ${JSON.stringify(trace2.map((t) => t.after.bottom))} of room ${below ? below.room : "?"}`);
              check(writes2 === 0, "4b. ZERO page writes - the box comes to the room instead of the page coming to the box", `${writes2} writes`);
              check(trace2.every((t) => t.before.top === t.after.top), "4b. scrollTop is the same number either side of every key", `tops ${JSON.stringify(tops2)}`);
              const backInRoom = trace2.filter((t) => t.after.bottom > (below ? below.room + 14 : 0));
              check(backInRoom.length === 0, "4b. the box's foot is inside the WINDOW (the room plus its 14px margin) on every key - the caret never needs a page scroll", JSON.stringify(trace2.map((t) => t.after.bottom)));
            } else {
              check(pageWrites === 0, `${shape.label}: ZERO page writes while typing`, `${pageWrites} writes`);
              check(moved.length === 0, `${shape.label}: the page never moved`, JSON.stringify(moved.slice(0, 3)));
              check(tops.every(([a, b]) => a === b), `${shape.label}: scrollTop is the same number either side of every key`, JSON.stringify(tops));
              check(grewOn > 0, `${shape.label}: the box GREW inside the trace, so the shape measured a growth`, `${grewOn} of 10 keys`);
            }
            // ROW 1752'S SERIES, for every shape: the page's own number on both sides of each key, the repaint count per
            // key (childList records on the board's lists - the draft save that was candidate 1 would show here), and
            // every element that moved (candidate 3's scroll-into-view would show here).
            result.repaints = trace.map((t) => t.after.repaints);
            result.series = [tops[0][0], ...tops.map((x) => x[1])];
            const repaintKeys = trace.filter((t) => t.after.repaints > 0).length;
            check(
              repaintKeys <= 1,
              `${shape.label}: no keystroke repaints the board (a background tick may land once in ten keys, never one per key)`,
              `childList records per key ${JSON.stringify(result.repaints)}`,
            );
            result.resizes = trace.map((t) => t.after.resizes);
            const resizeKeys = trace.filter((t) => t.after.resizes > 0).length;
            check(
              resizeKeys <= 1,
              `${shape.label}: the anchor's own six containers do not resize under a keystroke (so its keep-the-reader's-place pass cannot run)`,
              `resize entries per key ${JSON.stringify(result.resizes)}`,
            );
            check(
              trace.every((t) => t.after.moves.length === 0),
              `${shape.label}: no element on the page moved during the ten keys`,
              JSON.stringify(trace.flatMap((t) => t.after.moves).slice(0, 3)),
            );
            out.shapes.push(result);
          },
          { viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 },
        );
        if (!out.shapes.some((s) => s.shape === shape.id)) {
          out.shapes.push({ shape: shape.id, label: shape.label, failedToMeasure: true });
        }
      };

      for (const shape of wanted) {
        console.log(`\n-- ${shape.label}`);
        await runShape(shape);
      }
    },
    { viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 },
  );
} finally {
  for (const p of panels) await p.stop().catch(() => {});
  if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(out, null, 1), "utf8");
  rmSync(dir, { recursive: true, force: true });
}

console.log(`\ncomposer page scroll: ${checks} checks, ${failures} failed, ${measured} of ${wanted.length} shapes measured`);
for (const s of out.shapes) {
  if (s.pageWrites === undefined) continue;
  console.log(`  ${s.shape.padEnd(12)} page writes ${String(s.pageWrites).padStart(2)}  page moves ${s.pageMoved}  grew on ${s.grewOn}/10 keys  scroller ${s.owner.scroller}`);
  if (s.series) console.log(`               scrollTop series ${JSON.stringify(s.series)}`);
  if (s.repaints) console.log(`               board repaints per key ${JSON.stringify(s.repaints)}`);
}
// THE ROW'S OWN COMPARISON, printed as one pair: the docked shape against the same composer NOT docked.
const dockedOut = out.shapes.find((s) => s.shape === "docked-rail");
const control = out.shapes.find((s) => s.shape === "float");
if (dockedOut?.series && control?.series) {
  const deltas = (series) => series.slice(1).map((v, i) => v - series[i]);
  console.log(`\nDOCKED   ${dockedOut.owner.scroller}  ten keys  scrollTop ${JSON.stringify(dockedOut.series)}  deltas ${JSON.stringify(deltas(dockedOut.series))}`);
  console.log(`CONTROL  ${control.owner.scroller}  ten keys  scrollTop ${JSON.stringify(control.series)}  deltas ${JSON.stringify(deltas(control.series))}`);
}
if (out.errors.length) console.log(`page errors: ${JSON.stringify(out.errors.slice(0, 4))}`);
if (measured < wanted.length) {
  console.log(`NOT MEASURED: ${out.notMeasured.join("; ") || "a shape did not reach its composer"}`);
  process.exit(2);
}
process.exit(failures ? 1 : 0);
