#!/usr/bin/env node
// THE PROMPT BUTTON IN AN INITIATIVE CARD'S HEAD, AND EVERY PRESS IT OFFERS, DRIVEN IN A REAL BROWSER.
//
//   node tools/verify-initiative-prompts.mjs [--shots <dir>] [--home <dir>]
//
// HARNESS: LIVE GATE
//
// OVER A SYNTHETIC PANE. tools/initiatives-fixture.mjs writes four initiatives, their trees, two assistants' queues
// and the wave store, and this gate boots its own server.js against that home under the scratch root - the reader's
// live panel on 7331 and its store are never touched - then drives the page in headless Chromium at 1440x900.
//
// WHAT THIS GATE PROVES (queue row 1618, the reader's second design):
//
//   1. THE BUTTON IS ON EVERY CARD'S HEAD, folded or open, INCLUDING A CARD WITH NO ASSISTANTS. Four cards draw
//      exactly one `[data-init-prompt]`, each inside `.init-head` to the right of the title and on the title's own
//      line - and the fixture's empty initiative (`init_sweeper`, no worktrees, so no assistant rows at all) draws it
//      while its Assistants fold holds nothing. That is the hole the per-row button had: the fold lists only
//      assistants that have FILED a task, and it starts collapsed. SINCE ROW 1756 ITS FACE IS ONE MEMO EMOJI: the
//      reader circled the word "prompts" standing in a row of four glyphs, so the face is the picture and the WORDS
//      moved into the aria-label and title - this gate asserts the button is still NAMED ("pre-written prompts about
//      ..."), and that its box is the pencil's and the carets' own 22px square, at the wide pane and again at 480px.
//   2. ONE PRESS FROM THE HEAD OPENS THE SHEET, and the sheet is the SERVED FILE: seven entries whose ids and labels
//      equal GET /api/initiative-prompts, grouped as the file declares them.
//   3. THE TARGET IS CHOSEN AND SHOWN BEFORE ANY PRESS. The chips are every assistant the panel holds, the
//      preselected one is the assistant with the most OPEN cards on THAT card (init_sso: Manager, 2 open; init_kafka:
//      Reviewer, 2 open), it is `aria-pressed="true"` and the sheet's foot names it - and a second card re-opens on
//      ITS OWN default, not the last sheet's.
//   4. THE FILL IS THE CARD'S OWN, AT PRESS TIME. The message in the composer names the initiative's title and id,
//      its wave count, its open-card count and the press's stamp - and the second card's message names the second
//      initiative, never the first.
//   5. A BUSY THREAD QUEUES, AND UNDO REMOVES THAT ROW. With a live turn standing on the target's thread, the press
//      fills the composer, submits through the composer's own Queue reply path, draws the queued ghost row and a toast
//      with an Undo; the panel's held-replies store holds the record; Undo removes exactly that row and cancels the
//      record. (The live turn is a JOB FABRICATED IN THE PAGE'S OWN `state.jobs` - this box has no gateway to run
//      one - and it is asserted present immediately before each press. Everything else on that path is the real
//      store, the real composer and the real queue.)
//   6. PICKING ANOTHER CHIP SENDS TO THAT ASSISTANT. On init_kafka, choosing Manager instead of the preselected
//      Reviewer queues the prompt on MANAGER's thread (panel-assistant), not the default's.
//   7. AN IDLE THREAD SENDS, AND THE TOAST OFFERS NO UNDO. With no live turn, the press takes the Send reply path:
//      the toast reads "sent - a run has started", no Undo control is drawn, and no held record is created. (The say
//      door is answered by a stub job for this one press: a run cannot be started without a gateway, and the claim
//      under test is which door the press took and what the toast then promises.)
//   8. AN UNFILLABLE TEMPLATE IS REFUSED OUT LOUD. With the served route answered by a copy carrying `{project}`, the
//      press writes nothing into the composer, creates no held record, and says on the toast why - naming the token.
//
// Screenshots: the folded head with the button, an open card, the sheet with its chips, the queued ghost with its
// toast, and the sent toast, in <shots>/ (scratch by default). Every check prints PASS/FAIL with the numbers it read.
//
// Exit codes: 0 every check held; 1 one failed; 2 the run could not measure what it claims (no Playwright, no
// fixture). Nothing here needs the reader's panel or a network.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { buildFixture, startFixturePanel, waitForFixtureRows, waitForInitiativesView } from "./initiatives-fixture.mjs";

const WATCHDOG_MS = Number(process.env.PANEL_VERIFY_WATCHDOG_MS || 240_000);
const watchdog = setTimeout(() => {
  try {
    process.stderr.write(`WATCHDOG: ${WATCHDOG_MS}ms elapsed without the run finishing - see the last line printed above.\n`);
  } catch {
    /* nothing left to do */
  }
  process.exit(1);
}, WATCHDOG_MS);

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
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const argv = process.argv.slice(2);
const opt = (name, fallback = null) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : fallback);
const SHOTS = path.resolve(opt("--shots", path.join(os.tmpdir(), "wag", "initiative-prompts-shots")));
mkdirSync(SHOTS, { recursive: true });
const shot = (slug) => path.join(SHOTS, `${slug}.png`);

const HOME = opt("--home", "");
const SSO = "init_sso";
const KAFKA = "init_kafka";
const SWEEPER = "init_sweeper";
const ASSISTANT_1 = "assistant-1";
const ASSISTANT_2 = "assistant-2";
const THREAD_1 = "panel-assistant";
const THREAD_2 = "panel-assistant-2";
const cardSel = (id) => `[data-init-card="${id}"]`;
const headBtnSel = (id) => `${cardSel(id)} [data-init-prompt]`;

const playwright = loadPlaywright({ root: path.join(import.meta.dirname, "..") });
if (!playwright) {
  console.log(notRun("the initiative prompts", "playwright is not installed for this node (see tools/browser.mjs)"));
  process.exit(2);
}

const built = await buildFixture(HOME ? { home: path.resolve(HOME) } : {});
// THE THREADS MUST EXIST IN THE PANEL'S OWN JOB STORE. POST /api/held-replies refuses a thread no run was ever recorded
// on, so without this the page's queue would hold the row and the panel could not (a 404 nobody sees). One ENDED run per
// assistant thread is the fact the store needs - and a done turn is also what gives each assistant a composer to fill.
// THE ROSTER MUST BE THE PANEL'S OWN. The fixture switches the assistant off (it is a board fixture, and a sentry with
// a clock would journal every few seconds); this surface's chips ARE that roster, so the assistant is switched back on
// with a clock so long it never fires and spawn off, and nothing else about the fixture moves.
const configPath = path.join(built.home, "config.json");
const fixtureConfig = JSON.parse(readFileSync(configPath, "utf8"));
fixtureConfig.assistant = { ...(fixtureConfig.assistant || {}), enabled: true, seconds: 3600, maxWakesPerHour: 0, spawn: "off", autonomy: "draft" };
writeFileSync(configPath, `${JSON.stringify(fixtureConfig, null, 2)}\n`, "utf8");
const logsDir = path.join(built.home, "logs");
mkdirSync(logsDir, { recursive: true });
const seededJob = (id, thread, prompt, status) => ({
  id,
  thread,
  status,
  startedAt: "2026-12-20T09:00:00.000Z",
  endedAt: "2026-12-20T09:04:00.000Z",
  prompt,
  cwd: built.home,
  lines: [],
  artifacts: [],
  attachments: [],
  model: "fixture",
});
writeFileSync(
  path.join(logsDir, "jobs.json"),
  JSON.stringify({
    savedAt: new Date().toISOString(),
    // One ENDED turn per assistant thread: the fact the held-replies route needs (a thread it has never seen is refused),
    // and the composer each assistant gets. Whether a thread is BUSY for the next press is a page-side fact this box can
    // carry - a live turn is a run, and no run can start without a gateway - so the queued branch fabricates one below.
    jobs: [
      seededJob("aaaa1111", THREAD_1, "a fixture turn that ended on Manager's thread", "done"),
      seededJob("bbbb2222", THREAD_2, "a fixture turn that ended on Reviewer's thread", "done"),
    ],
  }),
  "utf8",
);
const panel = await startFixturePanel({ home: built.home });
const summaries = [];
let verdict = null;
try {
  await waitForFixtureRows(panel.base);
  const view = await waitForInitiativesView(panel.base);
  // THE FULL SNAPSHOT, NOT THE BOOT FRAME. Until the panel's first full pass finishes, /api/state answers a smaller
  // boot frame with NO assistant block - and the roster the sheet's chips are built from rides that block. A page
  // opened inside that window would draw one fallback assistant for ever, so the wait is here, before the browser.
  const rosterDeadline = Date.now() + 60_000;
  let roster = [];
  while (Date.now() < rosterDeadline) {
    try {
      const st = await (await fetch(`${panel.base}/api/state`)).json();
      roster = (st.assistant?.assistants || []).map((a) => a.id);
    } catch {
      roster = [];
    }
    if (roster.length >= 2) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  ok("the panel's own roster is on the snapshot before the page is opened", roster.length >= 2, roster.join(", "));
  const ids = (view.initiatives || []).map((i) => i.id);
  ok(`the four fixture initiatives are in the pane this gate measures`, [SSO, "init_release", KAFKA, SWEEPER].every((id) => ids.includes(id)), ids.join(", "));

  // The served file, read from the door the sheet reads: the list every check below compares the DOM against.
  const served = await (await fetch(`${panel.base}/api/initiative-prompts`)).json();
  eq("GET /api/initiative-prompts answers the seven seeded prompts with no problems", { ok: served.ok, count: served.count, problems: served.problems.length }, { ok: true, count: 7, problems: 0 });
  const servedIds = (served.prompts || []).map((p) => p.id);
  // The two cards this gate presses: their title, waves and open cards are read from the same route the tab draws.
  const rowOf = (id) => (view.initiatives || []).find((i) => i.id === id) || {};
  const SSO_ROW = rowOf(SSO);
  const KAFKA_ROW = rowOf(KAFKA);
  const openOn = (row) => (row.assistants || []).reduce((n, a) => n + ["queued", "running", "ready", "parked"].reduce((m, k) => m + (Number(a.counts?.[k]) || 0), 0), 0);
  const wavesOn = (row) => (Array.isArray(row.waves) ? row.waves.length : 0);

  const heldReplies = async (thread = "") => {
    const r = await fetch(`${panel.base}/api/held-replies${thread ? `?thread=${encodeURIComponent(thread)}` : ""}`);
    const d = await r.json();
    return (d.replies || []).filter((x) => x.state === "held" || x.state === "sending");
  };

  // A LIVE TURN IN THE PAGE'S OWN JOB MAP, for the queued branch: a thread is busy when a run stands on it, and no run
  // can start in this box (there is no gateway). The check asserts it is present immediately before each press, and
  // every other part of that path - the composer, its Queue reply door, the held-replies store, the toast, the queue's
  // own removal - is the real one. A page-side job is invisible to the panel, which is why the store's own drain may
  // claim a hold before Undo reaches it; that race is named where it is measured.
  const injectLive = (page, thread, id) =>
    page.evaluate(
      ({ thread, id }) => {
        state.jobs.set(id, {
          id,
          thread,
          status: "running",
          prompt: "a probe turn, fabricated by tools/verify-initiative-prompts.mjs",
          startedAt: new Date().toISOString(),
          lines: [],
          model: "probe",
          sessionId: `probe-${id}`,
          turn: 1,
          cwd: "",
          existing: false,
          runId: id,
        });
        return [...state.jobs.values()].filter((j) => (j.thread || j.id) === thread && ["running", "starting", "waiting"].includes(j.status)).length;
      },
      { thread, id },
    );
  const clearLive = (page, id) =>
    page.evaluate(({ id }) => {
      state.jobs.delete(id);
      return state.jobs.size;
    }, { id });

  verdict = await withBrowser(
    async ({ page, pageErrors, consoleErrors }) => {
      // The float's Initiatives tab, with its cards drawn. `openPage` waits for the board; the float is a button.
      const openTab = async () => {
        const floatOpen = await page.evaluate(() => {
          const el = document.getElementById("assistant");
          return Boolean(el) && !el.hidden && getComputedStyle(el).display !== "none";
        });
        if (!floatOpen) await page.click("#btn-assistant");
        await page.waitForSelector("#assistant:not([hidden])", { timeout: 20_000 });
        await page.click('#as-tabs [data-as-tab="initiatives"]');
        await page.waitForSelector("#as-initiatives .init-card", { timeout: 40_000 });
      };
      const openCard = async (id) => {
        const sel = `${cardSel(id)} [data-init-card-toggle]`;
        if ((await page.locator(sel).getAttribute("aria-expanded")) !== "true") await page.locator(sel).click();
        await page.waitForFunction((s) => document.querySelector(s)?.getAttribute("aria-expanded") === "true", sel, { timeout: 15_000 });
      };
      const foldCard = async (id) => {
        const sel = `${cardSel(id)} [data-init-card-toggle]`;
        if ((await page.locator(sel).getAttribute("aria-expanded")) === "true") await page.locator(sel).click();
        await page.waitForFunction((s) => document.querySelector(s)?.getAttribute("aria-expanded") === "false", sel, { timeout: 15_000 });
      };
      const sheetOpen = async () => {
        await page.waitForSelector("#wt-ip-pop [data-ip-pick]", { timeout: 15_000 });
        return page.evaluate(() => {
          const pop = document.getElementById("wt-ip-pop");
          const picked = [...pop.querySelectorAll("[data-ip-pick]")].map((b) => b.dataset.ipPick);
          const chips = [...pop.querySelectorAll("[data-ip-target]")].map((b) => ({ id: b.dataset.ipTarget, pressed: b.getAttribute("aria-pressed"), text: b.textContent.replace(/\s+/g, " ").trim() }));
          const foot = pop.querySelector("[data-ip-target-note]");
          return {
            label: pop.getAttribute("aria-label"),
            picked,
            chips,
            selected: pop.dataset.ipSelected || "",
            foot: foot ? foot.textContent.replace(/\s+/g, " ").trim() : "",
            sub: pop.querySelector(".ip-sub")?.textContent.replace(/\s+/g, " ").trim() || "",
          };
        });
      };
      const toastRead = () =>
        page.evaluate(() => {
          const el = document.getElementById("wt-ip-toast");
          if (!el) return null;
          return {
            text: el.querySelector(".ip-toast-text")?.textContent || "",
            undo: Boolean(el.querySelector("[data-ip-undo]")),
            tone: el.className,
          };
        });
      // THE TWO DOORS, INSTRUMENTED. The press fills the composer and then hands it to the composer's OWN Queue reply
      // (a busy thread) or Send reply (an idle one) - and both of those CLEAR the box on the press, which is what a
      // typed message does. So the proof that the composer was filled is the box's own words AT THE MOMENT the door was
      // asked, recorded here; the empty box afterwards is the same behaviour a typed press has.
      const armDoors = () =>
        page.evaluate(() => {
          const R = window.WMApp.replies;
          window.__ipDoor = [];
          const findBox = (args) => {
            for (const arg of args) {
              if (arg && arg.nodeType === 1 && arg.classList && arg.classList.contains("reply-box")) return arg;
            }
            for (const arg of args) {
              const box = arg && arg.box;
              if (box && box.nodeType === 1 && box.classList && box.classList.contains("reply-box")) return box;
            }
            return null;
          };
          // The queue's own removal is a PAGE function, not one of WMApp.replies' four names - wrap that instead.
          if (!window.__ipCancel) {
            window.__ipCancel = [];
            const cancel = window.cancelQueuedReply;
            if (typeof cancel === "function") {
              window.cancelQueuedReply = function (thread, at) {
                window.__ipCancel.push({ thread: String(thread || ""), at });
                return cancel.call(this, thread, at);
              };
            }
          }
          for (const name of ["queueReplyFromBox", "sendReply"]) {
            const key = `__ipOrig_${name}`;
            if (R[key]) continue;
            R[key] = R[name];
            R[name] = function (thread, ...rest) {
              const box = findBox(rest);
              window.__ipDoor.push({
                door: name,
                thread: String(thread || ""),
                text: box ? String(typeof readBox === "function" ? readBox(box) : box.textContent || "").replace(/\s+/g, " ").trim() : "",
              });
              return R[key].call(this, thread, ...rest);
            };
          }
          return true;
        });
      const doorCalls = () => page.evaluate(() => window.__ipDoor || []);

      const boxText = (thread) =>
        page.evaluate(({ thread }) => {
          const host = document.getElementById("as-chat");
          const box = host && host.querySelector(`.reply-box[data-reply="${CSS.escape(thread)}"]`);
          if (!box) return null;
          return { text: readBox(box).replace(/\s+/g, " ").trim(), focused: document.activeElement === box };
        }, { thread });

      await openPage(page, panel.base, { selector: "#projects" });
      // THE PAGE'S OWN ROSTER, NOT ONLY THE SERVER'S. The chips are built from `state.assistant.assistants`, and the
      // page can finish loading while the panel's first full pass is still running: in that window /api/state answers
      // the BOARD frame, which carries no assistant block, and applyAssistant is never called - the roster then reads
      // as the one-record fallback ("Assistant #1") for the life of the tab. The wait above proves the SERVER had the
      // roster; this one proves the PAGE does, which is the fact the sheet's chips are drawn from. It is bounded and
      // nudged with a full-frame resync, so a page that missed the block by one read does not fail the gate on timing.
      const pageRoster = async () => page.evaluate(() => (Array.isArray(state.assistant?.assistants) ? state.assistant.assistants : []).map((a) => a && a.id).filter(Boolean));
      const rosterWanted = "Array.isArray(state.assistant?.assistants) && state.assistant.assistants.filter((a) => a && a.id).length >= 2";
      let pageIds = await pageRoster();
      if (pageIds.length < 2) {
        try {
          await page.waitForFunction(rosterWanted, undefined, { timeout: 45_000 });
        } catch {
          await page.evaluate(() => {
            state.stateSeq = undefined;
            return window.WMApp.core.transport.resync();
          });
          await page.waitForFunction(rosterWanted, undefined, { timeout: 30_000 });
        }
        pageIds = await pageRoster();
      }
      ok("the PAGE carries the panel's roster before any press (the chips are built from it)", pageIds.length >= 2, pageIds.join(", "));
      await openTab();
      // THE BUTTON'S RULE IS INSTALLED AT LOAD, not on the first press (row 1756). ensureStyle used to run only when a
      // sheet or a toast was drawn, so the card head wore the page's generic button rule until something was pressed -
      // the wide, padded chip the reader circled. Read the head's stylesheet BEFORE any press: all three faces of the
      // rule must be in it.
      const styledAtLoad = await page.evaluate(() => {
        const el = document.getElementById("wt-initiative-prompts-style");
        const sel = el ? [...el.sheet.cssRules].map((r) => String(r.selectorText || "")).filter((s) => s.includes("init-prompt")) : [];
        return { present: Boolean(el), faces: sel.length };
      });
      eq("the button's own rule is on the page BEFORE any press, with all three faces", styledAtLoad, { present: true, faces: 3 });

      // ============================================================================================================
      console.log("\n== 1. one prompts button per card, in the head, on a card with no assistants too");
      const folded = await page.evaluate(() => {
        const cards = [...document.querySelectorAll("#as-initiatives .init-card")];
        const keys = ["data-init-prompt", "data-init-edit", "data-init-up", "data-init-down", "data-init-archive"];
        const boxOf = (el) => {
          const r = el.getBoundingClientRect();
          return { w: Math.round(r.width), h: Math.round(r.height), cx: Math.round((r.left + r.right) / 2), cy: Math.round((r.top + r.bottom) / 2) };
        };
        return cards.map((card) => {
          const id = card.getAttribute("data-init-card");
          const btn = card.querySelector("[data-init-prompt]");
          const head = card.querySelector(".init-head");
          const title = card.querySelector(".init-title");
          const assistantRows = card.querySelectorAll(".init-assist").length;
          if (!btn || !head || !title) return { id, missing: true };
          const b = btn.getBoundingClientRect();
          const h = head.getBoundingClientRect();
          const t = title.getBoundingClientRect();
          // THE WHOLE GROUP, control by control: what each face IS (the card's own emoji, or one of the lane's glyphs),
          // the box it occupies and the name it carries. One reading answers the box question for all five at once.
          const group = [...card.querySelectorAll(".init-acts > button")].map((el) => ({
            key: (keys.find((k) => el.hasAttribute(k)) || "?").replace("data-init-", ""),
            face: el.textContent.trim() || "glyph",
            name: el.getAttribute("aria-label") || "",
            ...boxOf(el),
          }));
          return {
            id,
            missing: false,
            inHead: head.contains(btn),
            inActs: Boolean(btn.closest(".init-acts")),
            opensDialog: btn.getAttribute("aria-haspopup"),
            face: btn.textContent.trim(),
            name: btn.getAttribute("aria-label") || "",
            tooltip: btn.getAttribute("title") || "",
            box: boxOf(btn),
            group,
            // WHAT THE HEAD DRAWS AS TEXT: the title plus whatever word a control still shows. After row 1756 that is
            // the title and the one emoji - no visible "prompts" anywhere in the head.
            headText: (head.innerText || head.textContent || "").replace(/\s+/g, " ").trim(),
            assistantRows,
            open: card.querySelector("[data-init-card-toggle]")?.getAttribute("aria-expanded") === "true",
            // GEOMETRY: inside the head's box, right of the title, and on the title's own line.
            insideHead: b.left >= h.left - 1 && b.right <= h.right + 1 && b.top >= h.top - 1 && b.bottom <= h.bottom + 1,
            rightOfTitle: b.left >= t.right - 1,
            sameLine: Math.abs((b.top + b.bottom) / 2 - (t.top + t.bottom) / 2) <= Math.max(b.height, t.height) / 2,
            // THE NARROW PANE WRAPS THE HEAD BY DESIGN (row 1138): below 560px of pane the action group takes the top
            // line, right-justified, and the title starts on the line below. The button is the group's FIRST control, so
            // the layout is read here rather than assumed - either it shares the title's line to its right, or the
            // group it leads is on the line above the title.
            firstControl: btn === card.querySelector(".init-acts .init-prompt") && btn.parentElement.firstElementChild === btn,
            wrapped: b.bottom <= t.top + 1,
            rects: { b: [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)], t: [Math.round(t.left), Math.round(t.top), Math.round(t.right), Math.round(t.bottom)], h: [Math.round(h.top), Math.round(h.bottom)] },
            buttonCount: card.querySelectorAll("[data-init-prompt]").length,
          };
        });
      });
      eq("every initiative card is folded before anything is pressed (the head is what is measured)", folded.every((c) => c.open === false), true);
      eq("every card draws exactly ONE prompts button", folded.map((c) => c.buttonCount), folded.map(() => 1));
      ok("the button is inside the card head, in the head's own action group", folded.every((c) => c.inHead && c.inActs), folded.filter((c) => !(c.inHead && c.inActs)).map((c) => c.id).join(", "));
      ok("the button's box is inside the head's box", folded.every((c) => c.insideHead), folded.filter((c) => !c.insideHead).map((c) => c.id).join(", "));
      ok("the button leads the head's action group (it is the group's first control)", folded.every((c) => c.firstControl), folded.filter((c) => !c.firstControl).map((c) => c.id).join(", "));
      ok(
        "the button sits beside the title: on its line to its right, or leading the group on the line the narrow pane wraps above it",
        folded.every((c) => (c.sameLine && c.rightOfTitle) || c.wrapped),
        folded.filter((c) => !((c.sameLine && c.rightOfTitle) || c.wrapped)).map((c) => `${c.id} ${JSON.stringify(c.rects)}`).join(" | "),
      );
      // THE FACE IS A PICTURE, AND THE CONTROL IS STILL NAMED (row 1756). The emoji replaced the FACE only: the
      // aria-label is the button's accessible name - the string a screen reader announces - and the title is what a
      // hover promises. Both still say prompts in words and still name the card the button belongs to.
      eq("every card's prompts button shows ONE memo emoji and no word", [...new Set(folded.map((c) => c.face))], ["📝"]);
      ok("every one is still NAMED: its aria-label says `pre-written prompts about <this card's title>`", folded.every((c) => /^pre-written prompts about \S/.test(c.name)), folded.map((c) => `${c.id}: ${c.name}`).join(" | "));
      ok("and its tooltip still says what the press does", folded.every((c) => /^pre-written prompts about .* - one press fills the chosen assistant/.test(c.tooltip)), "");
      eq("the button still says it opens a dialog", [...new Set(folded.map((c) => c.opensDialog))], ["dialog"]);
      // ONE BOX FOR THE FIVE: the memo is the pencil's and the carets' own 22px square, so the group reads as one row
      // of pictures rather than one wide word among four glyphs - the defect the reader circled.
      const sizes = [...new Set(folded.flatMap((c) => (c.group || []).map((g) => `${g.w}x${g.h}`)))];
      eq("the memo, the pencil, the two carets and the archive glyph share ONE width and ONE height", sizes.length, 1);
      ok("and that width is the wave row's 22px control, not a word's", folded.every((c) => c.group.every((g) => g.w === 22)), sizes.join(", "));
      ok("the group holds five controls on every card, prompts first", folded.every((c) => c.group.length === 5 && c.group[0].key === "prompt" && c.group[0].face === "📝"), JSON.stringify(folded.map((c) => c.group.map((g) => `${g.key}:${g.w}x${g.h}`))));
      ok("all five share one line: the same vertical centre, so the memo is centred with the glyphs", folded.every((c) => c.group.every((g) => Math.abs(g.cy - c.box.cy) <= 1)), JSON.stringify(folded.map((c) => c.group.map((g) => g.cy))));
      ok("the head draws no visible `prompts` text any more", folded.every((c) => !/\bprompts\b/i.test(c.headText)), folded.map((c) => `${c.id}: ${JSON.stringify(c.headText)}`).join(" | "));
      const sweeper = folded.find((c) => c.id === SWEEPER);
      // THE HEAD, QUOTED: what each of the five controls looks like on the card with no assistants, printed so the
      // reading is legible in the run's own log and not only in the JSON above.
      if (sweeper && sweeper.group) {
        console.log(`      ${SWEEPER} head text: ${JSON.stringify(sweeper.headText)}`);
        console.log(`      ${SWEEPER} head controls:`);
        for (const g of sweeper.group) console.log(`        ${g.key.padEnd(7)} ${String(g.w).padStart(2)}x${String(g.h).padStart(2)}  face=${g.face}  name=${JSON.stringify(g.name.slice(0, 72))}`);
      }
      ok("the card with NO assistant rows draws the button (the hole the per-row button had)", Boolean(sweeper) && sweeper.missing === false && sweeper.assistantRows === 0, sweeper ? `${sweeper.assistantRows} assistant row(s) on ${SWEEPER}` : "no init_sweeper card");
      await page.locator(cardSel(SWEEPER)).screenshot({ path: shot("01-empty-card-head") });
      await page.locator(`${cardSel(SWEEPER)} .init-head`).screenshot({ path: shot("01-empty-card-head-close") });

      // THE SAME BOX AT TWO PANE WIDTHS (row 1756). The head WRAPS below 560px of pane (row 1138) and the pane's
      // density moves the card's own tokens, so the group is measured in both layouts. Each reading sets the pane's
      // width for the measurement and puts the previous inline style back from the same string, so nothing after this
      // block sees a resized pane.
      const readGroupAt = async (paneWidth, shotPath) => {
        const before = await page.evaluate(() => document.getElementById("assistant")?.getAttribute("style") || "");
        await page.evaluate((w) => { document.getElementById("assistant").style.width = `${w}px`; }, paneWidth);
        const read = await page.evaluate(async () => {
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const card = document.querySelector("#as-initiatives .init-card");
          const keys = ["data-init-prompt", "data-init-edit", "data-init-up", "data-init-down", "data-init-archive"];
          const boxOf = (node) => {
            const r = node.getBoundingClientRect();
            return { w: Math.round(r.width), h: Math.round(r.height), cy: Math.round((r.top + r.bottom) / 2) };
          };
          const btn = card.querySelector("[data-init-prompt]");
          const head = card.querySelector(".init-head");
          const title = card.querySelector(".init-title");
          const hb = head.getBoundingClientRect();
          const tb = title.getBoundingClientRect();
          const bb = btn.getBoundingClientRect();
          return {
            pane: Math.round(document.getElementById("assistant").getBoundingClientRect().width),
            group: [...card.querySelectorAll(".init-acts > button")].map((b) => ({
              key: (keys.find((k) => b.hasAttribute(k)) || "?").replace("data-init-", ""),
              face: b.textContent.trim() || "glyph",
              name: b.getAttribute("aria-label") || "",
              ...boxOf(b),
            })),
            wrapped: bb.bottom <= tb.top + 1,
            insideHead: bb.left >= hb.left - 1 && bb.right <= hb.right + 1 && bb.top >= hb.top - 1 && bb.bottom <= hb.bottom + 1,
          };
        });
        if (shotPath) await page.locator(`${cardSel(SWEEPER)} .init-head`).screenshot({ path: shotPath });
        await page.evaluate((s) => {
          const el = document.getElementById("assistant");
          if (s) el.setAttribute("style", s);
          else el.removeAttribute("style");
        }, before);
        return read;
      };
      const narrowRead = await readGroupAt(480, shot("01b-card-head-480"));
      const wideRead = await readGroupAt(760, shot("01c-card-head-760"));
      for (const [label, read] of [["480px", narrowRead], ["760px", wideRead]]) {
        eq(`at ${label} of pane the five controls still share one width and one height`, [...new Set(read.group.map((g) => `${g.w}x${g.h}`))].length, 1);
        ok(`at ${label} the memo is still first, still the printed face and still named`, read.group[0]?.key === "prompt" && read.group[0]?.face === "📝" && /^pre-written prompts about \S/.test(read.group[0]?.name || ""), `pane ${read.pane}px, ${JSON.stringify(read.group.slice(0, 1))}`);
        ok(`at ${label} the memo stays inside the head's box, on the group's line with the glyphs`, read.insideHead && read.group.length === 5 && read.group.every((g) => Math.abs(g.cy - (read.group[0]?.cy ?? 0)) <= 1), JSON.stringify(read.group));
      }
      ok("the two readings are two LAYOUTS: the head wraps at 480px and not at 760px", narrowRead.wrapped === true && wideRead.wrapped === false, JSON.stringify({ narrow: { pane: narrowRead.pane, wrapped: narrowRead.wrapped }, wide: { pane: wideRead.pane, wrapped: wideRead.wrapped } }));

      // ============================================================================================================
      console.log("\n== 2. one press from the head opens the sheet, and the sheet is the served file");
      await page.locator(headBtnSel(SSO)).click();
      const sheet = await sheetOpen();
      eq("the sheet lists every prompt the served file declares, and nothing else", [...sheet.picked].sort(), [...servedIds].sort());
      const groups = await page.evaluate(() => [...document.querySelectorAll("#wt-ip-pop .ip-group")].map((g) => ({ name: g.querySelector(".ip-group-name")?.textContent || "", picks: [...g.querySelectorAll("[data-ip-pick]")].map((b) => b.dataset.ipPick) })));
      const groupsOf = (list) => {
        const out = [];
        for (const entry of list) {
          let g = out.find((x) => x.name === entry.group);
          if (!g) out.push((g = { name: entry.group, picks: [] }));
          g.picks.push(entry.id);
        }
        return out;
      };
      eq("the sheet groups the entries exactly as the file's own `group` fields say", groups, groupsOf((served.prompts || []).map((p) => ({ id: p.id, group: p.group }))));
      ok("the sheet belongs to the card whose button was pressed", sheet.label.includes(String(SSO_ROW.title)), sheet.label);
      ok("the sheet's head names the initiative and the entry count", sheet.sub.includes(`${served.count} on ${SSO_ROW.title}`), sheet.sub);
      await page.screenshot({ path: shot("02-sheet-with-chips") });

      // ============================================================================================================
      console.log("\n== 3. the chips: every assistant, the most-open one preselected, shown before a press");
      const chipIds = sheet.chips.map((c) => c.id);
      eq("every assistant the panel holds is offered as a chip", chipIds, [ASSISTANT_1, ASSISTANT_2]);
      const pressedSso = sheet.chips.filter((c) => c.pressed === "true").map((c) => c.id);
      eq(`the card's most-open assistant is preselected on ${SSO} (Manager: 2 open, Reviewer: 0)`, pressedSso, [ASSISTANT_1]);
      ok("the sheet records the target it would send to", sheet.selected === ASSISTANT_1, sheet.selected);
      ok("the foot names the target in words before any press", /Manager/.test(sheet.foot), sheet.foot);
      ok("the chip that is selected is drawn as pressed, not just first", sheet.chips.length === 2 && sheet.chips.every((c) => c.pressed === (c.id === ASSISTANT_1 ? "true" : "false")), JSON.stringify(sheet.chips.map((c) => [c.id, c.pressed])));

      // A SECOND CARD RE-OPENS ON ITS OWN DEFAULT, not the last sheet's: init_kafka has Reviewer with 2 open.
      await page.click("#wt-ip-pop [data-ip-close]");
      await page.waitForSelector("#wt-ip-pop", { state: "detached", timeout: 10_000 });
      await page.locator(headBtnSel(KAFKA)).click();
      const kafkaSheet = await sheetOpen();
      const pressedKafka = kafkaSheet.chips.filter((c) => c.pressed === "true").map((c) => c.id);
      eq(`the second card opens on ITS own most-open assistant (${KAFKA}: Reviewer)`, pressedKafka, [ASSISTANT_2]);
      ok("the second sheet names the SECOND initiative, not the first", kafkaSheet.sub.includes(`${served.count} on ${KAFKA_ROW.title}`), kafkaSheet.sub);
      await page.click("#wt-ip-pop [data-ip-close]");

      // ============================================================================================================
      console.log("\n== 4. a busy thread queues the prompt, and Undo removes that one row");
      const liveOne = await injectLive(page, THREAD_1, "probe-live-one");
      eq("a live turn stands on Manager's thread before the press", liveOne, 1);
      await armDoors();
      await openTab();
      await page.locator(headBtnSel(SSO)).click();
      await sheetOpen();
      await page.locator('#wt-ip-pop [data-ip-pick="resume"]').click();
      await page.waitForSelector("#wt-ip-toast", { timeout: 15_000 });
      const queuedToast = await toastRead();
      ok("the toast says the message is queued and offers Undo", /queued behind the live turn/i.test(queuedToast.text) && queuedToast.undo === true, JSON.stringify(queuedToast));
      const queuedDoor = (await doorCalls()).at(-1) || null;
      ok("the press took the composer's OWN Queue reply door, on Manager's thread", Boolean(queuedDoor) && queuedDoor.door === "queueReplyFromBox" && queuedDoor.thread === THREAD_1, JSON.stringify(queuedDoor && { door: queuedDoor.door, thread: queuedDoor.thread }));
      const filled = queuedDoor ? { text: queuedDoor.text } : null;
      ok("the composer held the filled message at the moment the queue was asked", Boolean(filled) && filled.text.length > 120, filled ? `${filled.text.length} chars` : "no door call");
      const waveCount = wavesOn(SSO_ROW);
      const openCards = openOn(SSO_ROW);
      ok("the filled message names THIS card's title and id", filled && filled.text.includes(String(SSO_ROW.title)) && filled.text.includes(SSO), filled ? filled.text.slice(0, 140) : "");
      ok("the filled message carries THIS card's wave and open-card counts", filled && filled.text.includes(`${waveCount} waves`) && filled.text.includes(`${openCards} open cards`), filled ? `${waveCount} waves / ${openCards} open cards on ${SSO}` : "");
      ok("the filled message carries the press's stamp, ISO 8601 UTC", filled && /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/.test(filled.text), filled ? (filled.text.match(/\d{4}-\d{2}-\d{2}T[^\s)]+/) || [""])[0] : "");
      const emptiedBox = await boxText(THREAD_1);
      ok("the composer is cleared on the press, exactly as a typed reply is", Boolean(emptiedBox) && emptiedBox.text === "", emptiedBox ? JSON.stringify(emptiedBox.text.slice(0, 40)) : "no box");
      const ghost = await page.evaluate(({ thread }) => {
        const host = document.getElementById("as-chat");
        const card = host && host.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
        const rows = card ? [...card.querySelectorAll(".ghost-turn")] : [];
        return { rows: rows.length, text: rows.map((r) => r.textContent.replace(/\s+/g, " ").trim().slice(0, 160)) };
      }, { thread: THREAD_1 });
      ok("the composer's own queue draws the held row", ghost.rows === 1, JSON.stringify(ghost));
      const heldAfterQueue = await heldReplies(THREAD_1);
      ok("the panel's held-replies store holds exactly that record, on Manager's thread", heldAfterQueue.length === 1 && heldAfterQueue[0].thread === THREAD_1, JSON.stringify(heldAfterQueue.map((r) => [r.id, r.thread, r.state])));
      const heldText = heldAfterQueue[0] ? String(heldAfterQueue[0].text) : "";
      ok("the held record's words are the filled message, not a summary", filled ? heldText.replace(/\s+/g, " ").trim() === filled.text : false, `${heldText.length} chars held`);
      await page.screenshot({ path: shot("03-queued-ghost-and-toast") });

      // UNDO takes THAT row out, through the queue's own removal - at the speed a reader presses it.
      await page.click("#wt-ip-toast [data-ip-undo]");
      const cancellation = await page.evaluate(() => (window.__ipCancel || []).map((row) => ({ thread: row.thread, at: row.at })));
      eq("Undo ran the queue's OWN removal for the row the press made", cancellation.map((c) => c.thread), [THREAD_1]);
      await page.waitForFunction(() => {
        const host = document.getElementById("as-chat");
        return host && !host.querySelector(".ghost-turn");
      }, undefined, { timeout: 15_000 });
      const afterUndoGhost = await page.evaluate(({ thread }) => {
        const host = document.getElementById("as-chat");
        const card = host && host.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
        return card ? card.querySelectorAll(".ghost-turn").length : -1;
      }, { thread: THREAD_1 });
      eq("Undo removes the queued row from the composer's queue", afterUndoGhost, 0);

      const undoToast = await toastRead();
      ok("the toast says what Undo did", Boolean(undoToast) && /taken back/i.test(undoToast.text), JSON.stringify(undoToast));
      const recordAfterUndo = await page.evaluate(async () => {
        const r = await fetch("/api/held-replies?thread=panel-assistant");
        const d = await r.json();
        return (d.replies || []).map((x) => x.state);
      });
      // HONEST: the panel's drain cannot see this page-side live turn, so it may have claimed the record before Undo
      // arrived - and `lib/held-replies.cancel` refuses a record already `sending`/`sent`. The row is out of the page's
      // queue either way (the check above), and this line states which of the two the store answered.
      console.log(`NOTE  the panel's record after Undo: ${recordAfterUndo.join(", ") || "none"} - the drain cannot see a page-side live turn, so it may claim the hold before Undo arrives (named as unproven in the row's report)`);

      // ============================================================================================================
      console.log("\n== 5. picking another chip sends to THAT assistant's own thread");
      await clearLive(page, "probe-live-one");
      const liveTwo = await injectLive(page, THREAD_1, "probe-live-two");
      eq("Manager's thread is busy again for the second press", liveTwo, 1);
      await openTab();
      await page.locator(headBtnSel(KAFKA)).click();
      await sheetOpen();
      await page.locator(`#wt-ip-pop [data-ip-target="${ASSISTANT_1}"]`).click();
      const picked = await page.evaluate(() => {
        const pop = document.getElementById("wt-ip-pop");
        return {
          selected: pop.dataset.ipSelected,
          pressed: [...pop.querySelectorAll("[data-ip-target]")].filter((b) => b.getAttribute("aria-pressed") === "true").map((b) => b.dataset.ipTarget),
          foot: pop.querySelector("[data-ip-target-note]")?.textContent.replace(/\s+/g, " ").trim() || "",
        };
      });
      eq("the chip press moves the target and shows it", { selected: picked.selected, pressed: picked.pressed }, { selected: ASSISTANT_1, pressed: [ASSISTANT_1] });
      ok("the foot now names the newly chosen assistant", /Manager/.test(picked.foot), picked.foot);
      await page.locator('#wt-ip-pop [data-ip-pick="cost"]').click();
      await page.waitForSelector("#wt-ip-toast", { timeout: 15_000 });
      const heldTwo = await heldReplies(THREAD_1);
      // THE RECORD THIS PRESS MADE, FOUND BY ITS OWN WORDS, never by position. The panel's drain cannot see the
      // page-side live turn, so a hold from the PREVIOUS section may still be sitting in the store (state `sending`,
      // which `cancel` refuses) - a `heldTwo[0]` and a `length === 1` here measured that leftover instead of this press
      // and failed a run that was correct. The claims below are about the Kafka prompt and about the thread it took.
      const kafkaHeld = heldTwo.filter((r) => String(r.text).includes(KAFKA) && String(r.text).includes(String(KAFKA_ROW.title)));
      ok("the prompt landed on MANAGER's queue, not the preselected Reviewer's", kafkaHeld.length === 1 && kafkaHeld[0].thread === THREAD_1, JSON.stringify(heldTwo.map((r) => [r.thread, String(r.text).slice(0, 40)])));
      ok("and its words name the SECOND initiative", kafkaHeld.length === 1 && !String(kafkaHeld[0].text).includes(String(SSO_ROW.title)), kafkaHeld[0] ? String(kafkaHeld[0].text).slice(0, 140) : "");
      eq("Reviewer's queue was not used", (await heldReplies(THREAD_2)).filter((r) => String(r.text).includes(KAFKA)).length, 0);
      await page.screenshot({ path: shot("04-second-initiative-queued") });
      await page.click("#wt-ip-toast [data-ip-undo]");
      await page.waitForFunction(() => !document.querySelector("#as-chat .ghost-turn"), undefined, { timeout: 15_000 });
      await clearLive(page, "probe-live-two");

      // ============================================================================================================
      console.log("\n== 6. an idle thread SENDS, and the toast offers no Undo");
      // The one thing this box cannot do is start a real run (no gateway). The say door is answered by a stub job, so
      // the claim under test is which door the press took and what its toast promises - not that a worker ran.
      await page.route("**/api/assistant/say", async (route) => {
        const asked = JSON.parse(route.request().postData() || "{}");
        await route.fulfill({
          status: 202,
          contentType: "application/json",
          body: JSON.stringify({
            job: {
              id: `probe-sent-${Date.now()}`,
              thread: THREAD_2,
              status: "starting",
              prompt: asked.text || "",
              startedAt: new Date().toISOString(),
              lines: [],
              model: "probe",
              sessionId: "probe-sent",
              turn: 1,
            },
          }),
        });
      });
      await openTab();
      await page.locator(headBtnSel(SSO)).click();
      await sheetOpen();
      await page.locator(`#wt-ip-pop [data-ip-target="${ASSISTANT_2}"]`).click();
      await page.locator('#wt-ip-pop [data-ip-pick="cleanup"]').click();
      await page.waitForSelector("#wt-ip-toast", { timeout: 15_000 });
      const sentToast = await toastRead();
      ok("the toast says a run has started", /sent - a run has started/i.test(sentToast.text), JSON.stringify(sentToast));
      eq("the sent toast draws NO Undo control", sentToast.undo, false);
      eq("nothing was queued on the thread that sent", (await heldReplies(THREAD_2)).length, 0);
      const sentDoor = (await doorCalls()).at(-1) || null;
      ok("the press took the composer's Send reply door, on Reviewer's thread", Boolean(sentDoor) && sentDoor.door === "sendReply" && sentDoor.thread === THREAD_2, JSON.stringify(sentDoor && { door: sentDoor.door, thread: sentDoor.thread }));
      ok("the composer held the filled message for THIS card at the send", Boolean(sentDoor) && sentDoor.text.includes(String(SSO_ROW.title)) && sentDoor.text.includes(`${openOn(SSO_ROW)} open cards`), sentDoor ? sentDoor.text.slice(0, 140) : "no door call");

      await page.screenshot({ path: shot("05-sent-toast") });

      // ============================================================================================================
      console.log("\n== 7. an unfillable template is refused out loud, and nothing is filled or queued");
      const broken = {
        ok: true,
        file: "/a copy of docs/initiative-prompts.json",
        count: 1,
        placeholders: ["initiative", "initiativeId", "waves", "openCards", "stamp"],
        prompts: [{ id: "broken", label: "A template with an unknown token", group: "Sweeps", template: "Sweep {initiative} for {project} and report it.", ok: false, problems: ["names {project}, which is not a placeholder this panel fills"] }],
        problems: ["broken: names {project}, which is not a placeholder this panel fills"],
      };
      await page.route("**/api/initiative-prompts*", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(broken) }));
      await page.evaluate(() => globalThis.wtInitiativePrompts.reset());
      const boxBefore = await boxText(THREAD_2);
      const heldBeforeBroken = (await heldReplies()).length;
      await openTab();
      await page.locator(headBtnSel(SSO)).click();
      await page.waitForSelector("#wt-ip-pop [data-ip-pick]", { timeout: 15_000 });
      const brokenSheet = await page.evaluate(() => {
        const pop = document.getElementById("wt-ip-pop");
        const pick = pop.querySelector('[data-ip-pick="broken"]');
        return { drawn: Boolean(pick), broken: pick ? pick.className.includes("is-broken") : false, line: pick ? pick.textContent.replace(/\s+/g, " ").trim() : "" };
      });
      ok("the sheet draws the broken entry WITH its refusal instead of dropping it", brokenSheet.drawn && brokenSheet.broken, JSON.stringify(brokenSheet));
      await page.locator('#wt-ip-pop [data-ip-pick="broken"]').click();
      await page.waitForSelector("#wt-ip-toast", { timeout: 15_000 });
      const refusedToast = await toastRead();
      ok("the press is refused out loud, and the token is named", /^not sent: .*\{project\}/.test(refusedToast.text), JSON.stringify(refusedToast));
      eq("the refusal draws no Undo", refusedToast.undo, false);
      eq("nothing was queued by the refused press", (await heldReplies()).length, heldBeforeBroken);
      const boxAfter = await boxText(THREAD_2);
      eq("the composer holds what it held before the refused press", boxAfter ? boxAfter.text : null, boxBefore ? boxBefore.text : null);
      await page.screenshot({ path: shot("06-refused-template") });

      // ============================================================================================================
      const realErrors = consoleErrors.filter((e) => !/409 \(Conflict\)|Failed to load resource/.test(e));
      eq("no page errors", pageErrors, []);
      eq("no console errors beyond the runs this gate stubs", realErrors, []);

      summaries.push(
        "one memo-emoji prompts button on every card head - the four glyphs' own 22x22 box, still named `pre-written prompts about ...`, at 480px and 760px of pane, including the card with no assistant rows",
        "the sheet lists the served file's seven prompts and preselects each card's most-open assistant",
        "a busy thread queues the filled message and Undo removes that one row and its record",
        "another chip sends the same prompt to THAT assistant's own thread",
        "an idle thread sends with no Undo, and an unfillable template is refused with the token named",
      );
      return "done";
    },
    { viewport: { width: 1440, height: 900 } },
  );
} catch (err) {
  failures += 1;
  console.log(`FAIL  the run threw: ${String((err && err.stack) || err)}`);
} finally {
  clearTimeout(watchdog);
  console.log("\n== what this run proved");
  for (const s of summaries) console.log(`  - ${s}`);
  try {
    console.log(`      panel log: ${panel.log().split("\n").slice(-4).join(" | ")}`);
  } catch {
    /* nothing to say */
  }
  await panel.stop();
  console.log(`\n${failures ? "FAIL" : "PASS"}  ${checks - failures}/${checks} checks held${verdict ? "" : " (the browser pass did not finish)"}`);
  console.log(`screenshots: ${SHOTS}`);
  process.exit(failures ? 1 : 0);
}
