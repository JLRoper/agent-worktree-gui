#!/usr/bin/env node
// HARNESS: LIVE GATE — the deliverables popup's AGE and its PURPLE CLARIFY MARKER, proved in a real browser against a
// real panel.
//
//   node tools/verify-deliver-clarify-marker.mjs
//   npm run verify:deliver-clarify-marker
//
// WHAT THIS IS. Row 1218 asked for two things on the floating header's Deliverables popup: a short age on every row
// (aged without a reload, the absolute time on its tooltip), and a small purple marker on every row a CLARIFY CARD
// presented - because a report shown only on a question never passed through a DELIVER line and was not in the list at
// all. This gate boots a throwaway panel (tools/panel-testkit.mjs, the real server.js and the real public/ scripts) and
// seeds the store through the SHIPPED seams, then reads the popup the way the reader does.
//
// NO `page.route` ANYWHERE. The rows come from the panel's own GET /api/deliverables, the marker's press runs the
// page's own handler, and the card it opens is the panel's own clarify store. The only thing observed is the network:
// the gate records every POST, so "the marker opens the CARD and never the file" is a fact about what the page sent.
//
// WHAT IS SEEDED, and through which seam:
//   * one report through `Jobs.harvestDeliverables` (a real DELIVER line, two hours ago) - a row with NO card;
//   * two more through `Deliverables.record` (three and five days ago) - rows with no card either;
//   * one file through `Deliverables.adoptClarify` with a card from `ClarifyHistory.ask` (asked 26 hours ago) - the
//     reader's real gap: a report that only ever existed on a question, so `adoptClarify` is what puts it in the list.
//
// WHAT IS DRIVEN
//   1. the routes, before the browser: the list carries the card's row with its `clarify` reference, and the clarify
//      history carries the card by the same key;
//   2. the popup: 4 rows, each with an age in `fmtAgo`'s words, and each age's tooltip carrying the absolute ISO time;
//   3. exactly ONE row draws the purple marker, its tooltip names the card's question and its ask time;
//   4. pressing the marker posts NO `/api/deliverables/open` (the file is not opened) and lands the reader on the card
//      (the panel's banner names that question, because this fixture holds no turn for the agent to open);
//   5. a screenshot of the open popup, with the ages and the marker visible, written to the committed proof folder.
//
// The browser half needs a Playwright install; without one this exits 2 (BROWSER-HALF-NOT-RUN), like the other
// verify-*.mjs harnesses.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { withBrowser, loadPlaywright, openPage, attachPageCollectors } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";
import { Deliverables } from "../lib/deliverables.js";
import { ClarifyHistory } from "../lib/clarify-history.js";
import { Jobs } from "../lib/jobs.js";
import { captureDir } from "./capture-dir.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOT_DIR = process.env.PANEL_SHOT_DIR || captureDir("deliver-clarify-marker", "ledger/verify/deliver-clarify-marker");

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
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), got === want ? String(got) : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const playwright = loadPlaywright({ root: path.join(HERE, "..") });
if (!playwright) {
  console.log("BROWSER-HALF-NOT-RUN  no Playwright install found - set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright");
  process.exit(2);
}

// ---- the panel sandbox, seeded through the real seams BEFORE it boots -----------------------------------------------
const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-deliver-clarify-gate-"));
const tree = path.join(dir, "fixtures", "the-row-1218-tree");
const branch = "20261217_2158_KEY-741984_deliverAgeClarify";
mkdirSync(path.join(tree, "docs", "reports"), { recursive: true });
writeFileSync(path.join(tree, "docs", "reports", "fold-in.html"), "<!doctype html><title>The review fold-in</title>\n<h1>the review fold-in</h1>\n");
writeFileSync(path.join(tree, "docs", "reports", "handback.html"), "<!doctype html><title>The hand-back report</title>\n<h1>the hand-back report</h1>\n");
writeFileSync(path.join(tree, "docs", "notes.md"), "# working notes\n");
writeFileSync(path.join(tree, "docs", "older.md"), "# an older note\n");

const NOW = Date.now();
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const AT_TWO_HOURS = new Date(NOW - 2 * HOUR).toISOString();
const AT_ASKED = new Date(NOW - 26 * HOUR).toISOString();
const AT_THREE_DAYS = new Date(NOW - 3 * DAY).toISOString();
const AT_FIVE_DAYS = new Date(NOW - 5 * DAY).toISOString();

const STORE = path.join(dir, "logs", "deliverables.json");
const CARDS = path.join(dir, "logs", "clarify-history.json");
// The store's clock is the harness's for the harvest below: `Jobs.harvestDeliverables` records with the STORE's `now`
// (a settled run does not pass one), so setting it is how a row lands two hours back through the real seam.
const store = new Deliverables({ file: STORE, log: (m) => console.log(`      store: ${m}`), now: () => Date.parse(AT_TWO_HOURS) });

// (1) A real DELIVER harvest, two hours ago.
const harvestJob = {
  id: "c12118a1",
  thread: "wtgui-row-1218-handback",
  turn: 1,
  project: "agent-worktree-gui",
  worktreePath: tree,
  branch,
  finalMessage: "The report is written.\n\nDELIVER file docs/reports/handback.html | The hand-back report\n",
  lines: [],
};
const harness = Object.create(Jobs.prototype);
harness.deliverables = store;
harness.push = (job, line) => job.lines.push(line);
harness.labels = new Map();
harness.onLog = (m) => console.log(`      seam: ${m}`);
const harvested = harness.harvestDeliverables(harvestJob, { path: tree, branch });
console.log(`      harvest added ${harvested?.added} (the DELIVER line) at ${harvested?.saved === false ? "an unsaved store" : AT_TWO_HOURS}`);
store.now = () => Date.now();

// (2) Two more rows through the same store, with fixed ages (the 3d and 5d cases).
store.record({
  job: { id: "c12118b2", thread: "wtgui-row-1218-notes", turn: 2, project: "agent-worktree-gui", worktreePath: tree, branch },
  tree: { path: tree, branch },
  finalText: "DELIVER file docs/notes.md | The working notes\n",
  agent: "row-1218-notes",
  now: Date.parse(AT_THREE_DAYS),
});
store.record({
  job: { id: "c12118c3", thread: "wtgui-row-1218-older", turn: 1, project: "agent-worktree-gui", worktreePath: tree, branch },
  tree: { path: tree, branch },
  finalText: "DELIVER file docs/older.md | An older note\n",
  agent: "row-1218-older",
  now: Date.parse(AT_FIVE_DAYS),
});

// (3) THE READER'S GAP: a report that only ever existed on a question. The clarify store owns the card's identity;
// the deliverables store records the file it presented, through the same call the ask seam makes.
const history = new ClarifyHistory({ file: CARDS, log: (m) => console.log(`      cards: ${m}`) });
const QUESTION = "Which of the two reports should I fold into the review?";
const card = history.ask({
  key: "clarify:c12118d4:prompt-1",
  requestId: "prompt-1",
  jobId: "c12118d4",
  thread: "wtgui-row-1218-the-card",
  agent: "Read row 1218",
  tree: "the-row-1218-tree",
  treePath: tree,
  project: "agent-worktree-gui",
  question: QUESTION,
  choices: ["Finish: the new one", "Deeper: the old one", "Route: neither", "Ask: you pick"],
  links: [{ label: "the review fold-in", kind: "file", target: "docs/reports/fold-in.html", index: 0 }],
  base: tree,
  askedAt: AT_ASKED,
});
const adopted = store.adoptClarify({
  key: card.key,
  seq: card.seq,
  askedAt: card.askedAt,
  question: card.question,
  links: card.links,
  base: tree,
  project: "agent-worktree-gui",
  treePath: tree,
  agent: "Read row 1218",
  thread: card.thread,
  jobId: card.jobId,
});
console.log(`      adopted ${adopted.added} row(s) for card ${card.key} (seq ${card.seq}), asked ${card.askedAt}`);
ok("the seeded store holds the four rows the popup will draw", store.list().entries.length === 4, `kept ${store.list().entries.length}`);

const panel = await startPanel({ dir, keep: true, config: { assistant: { enabled: false } } });
console.log(`      panel   ${panel.base}  (throwaway: ${panel.dir})`);

try {
  // ---- 1. the routes, before a browser touches the page -----------------------------------------------------------
  const listRes = await fetch(`${panel.base}/api/deliverables`);
  const list = await listRes.json();
  eq("GET /api/deliverables answers 200", listRes.status, 200);
  eq("…with the four rows", list.kept, 4);
  const cardRow = list.entries.find((e) => e.clarify && e.clarify.key === card.key) || null;
  ok("the row the CARD presented is in the list", Boolean(cardRow), cardRow ? `seq ${cardRow.seq}` : "none carries the card");
  eq("…with the card's own reference", cardRow && { seq: cardRow.clarify.seq, key: cardRow.clarify.key, askedAt: cardRow.clarify.askedAt }, card
    ? { seq: card.seq, key: card.key, askedAt: card.askedAt }
    : null);
  ok("…and its age is the card's ask, not this boot", cardRow && cardRow.at === card.askedAt, cardRow?.at);
  const rowsWithout = list.entries.filter((e) => !e.clarify).length;
  eq("the other three rows carry no card", rowsWithout, 3);

  const histRes = await fetch(`${panel.base}/api/clarify/history`);
  const hist = await histRes.json();
  const histRow = (hist.entries || []).find((e) => e.key === card.key) || null;
  ok("the clarify store serves the card by the same key", Boolean(histRow), histRow ? `seq ${histRow.seq}` : "not in the history");
  eq("…with its question", histRow?.question, QUESTION);

  // ---- 2. the popup, as the reader sees it ------------------------------------------------------------------------
  const result = await withBrowser(async ({ page }) => {
    const { pageErrors, consoleErrors } = attachPageCollectors(page);
    const posts = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(r.url());
    });
    await openPage(page, panel.base, { selector: "#btn-deliver" });
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press("d");
    await page.waitForSelector("#deliver-pop:not([hidden])", { timeout: 10_000 });
    await page.waitForFunction(() => document.querySelectorAll(".dl-row").length === 4, null, { timeout: 15_000 });

    const rows = await page.evaluate(() =>
      [...document.querySelectorAll(".dl-row")].map((r) => {
        const age = r.querySelector(".dl-age");
        const mark = r.querySelector(".dl-clarify");
        return {
          seq: Number(r.dataset.seq),
          title: r.querySelector(".dl-name")?.textContent.trim(),
          target: r.querySelector(".dl-target")?.textContent.trim(),
          meta: r.querySelector(".dl-meta")?.textContent.trim(),
          age: (age?.textContent || "").trim(),
          at: age?.getAttribute("data-at") || "",
          ageTitle: age?.getAttribute("title") || "",
          marker: Boolean(mark),
          markerTitle: mark?.getAttribute("title") || "",
          markerSeq: mark?.getAttribute("data-dl-clarify") || "",
        };
      }),
    );
    eq("the popup draws every row", rows.length, 4);
    ok("every row carries an age", rows.every((r) => /(just now|\d+m ago|\d+h ago|\d+d ago)/.test(r.age)), rows.map((r) => r.age).join(" / "));
    ok(
      "the two-hour row reads 2h ago and the three-day row reads 3d ago",
      rows.some((r) => r.age === "2h ago") && rows.some((r) => r.age === "3d ago"),
      rows.map((r) => `${r.title}=${r.age}`).join(" / "),
    );
    ok("every age's tooltip carries the absolute ISO time", rows.every((r) => r.ageTitle.includes("(") && r.ageTitle.includes(r.at)), rows.map((r) => r.ageTitle).join(" | "));
    eq("exactly ONE row draws the purple marker", rows.filter((r) => r.marker).length, 1);
    const marked = rows.find((r) => r.marker) || null;
    ok("…and it is the row the card presented", Boolean(marked) && marked.title === "the review fold-in", marked ? `seq ${marked.seq} ${marked.title}` : "no marked row");
    ok("its tooltip names the card's question", Boolean(marked) && marked.markerTitle.includes(QUESTION), marked?.markerTitle);
    ok("…and when it asked, absolute", Boolean(marked) && marked.markerTitle.includes(card.askedAt), marked?.markerTitle);
    ok("…and says the press opens the card, not the file", Boolean(marked) && /open that card, not the file/.test(marked.markerTitle), marked?.markerTitle);

    // The marker is drawn in the panel's purple, not a grey chip: the reader asked for a COLOUR, so read the colour.
    const painted = await page.evaluate(() => {
      const el = document.querySelector(".dl-clarify");
      if (!el) return null;
      const cs = getComputedStyle(el);
      return { color: cs.color, border: cs.borderTopColor, bg: cs.backgroundColor };
    });
    ok("the marker is PURPLE (the panel's violet, not the row's grey)", Boolean(painted) && /(163, 113, 247|167, 139, 250)/.test(painted.border), JSON.stringify(painted));

    // ---- 3. the screenshot, with the ages and the marker visible ---------------------------------------------------
    mkdirSync(SHOT_DIR, { recursive: true });
    const shot = path.join(SHOT_DIR, "deliverables-age-clarify.png");
    const box = await page.evaluate(() => {
      const r = document.getElementById("deliver-pop").getBoundingClientRect();
      return { x: Math.max(0, Math.floor(r.left) - 8), y: Math.max(0, Math.floor(r.top) - 8), width: Math.ceil(r.width) + 16, height: Math.ceil(r.height) + 16 };
    });
    await page.screenshot({ path: shot, clip: box });
    ok("the popup screenshot was written", statSync(shot).size > 4000, `${shot} (${statSync(shot).size} bytes)`);
    console.log(`SHOT  ${shot}`);

    // ---- 4. the press: the CARD, not the file ----------------------------------------------------------------------
    posts.length = 0;
    await page.click(".dl-clarify");
    // The card's own read starts on this press (the popup had never opened its list), so the landing is awaited by its
    // OUTCOME rather than by a fixed sleep: a busy first scan must not turn a working press into a red check.
    await page
      .waitForFunction(() => /Which of the two reports/.test(document.getElementById("banner-text")?.textContent || ""), null, { timeout: 15_000 })
      .catch(() => {});
    ok("the marker's press opens NO deliverable", !posts.some((u) => u.includes("/api/deliverables/open")), posts.join(" ") || "(no POST)");
    const banner = await page.evaluate(() => (document.getElementById("banner-text")?.textContent || "").trim());
    const state = await page.evaluate(() => ({
      cardRows: (() => {
        try {
          return typeof clarifyHist === "undefined" ? "no clarifyHist" : (clarifyHist.entries || []).length;
        } catch (e) {
          return `clarifyHist threw: ${String(e && e.message)}`;
        }
      })(),
      bannerHidden: document.getElementById("banner")?.classList.contains("hidden") ?? null,
      popOpen: !document.getElementById("deliver-pop")?.hidden,
    }));
    ok("…it lands on the card, and the panel says which question that was", banner.includes("Which of the two reports"), `${banner || "(no banner)"} ${JSON.stringify(state)}`);
    ok("no page error was thrown by the press", pageErrors.length === 0 && consoleErrors.length === 0, [...pageErrors, ...consoleErrors].join(" | "));
    ok("…and the popover is closed behind it", await page.evaluate(() => Boolean(document.getElementById("deliver-pop")?.hidden)));

    return { rows, banner };
  });

  console.log(`      row ages: ${result.rows.map((r) => `${r.age} ${r.marker ? "[card]" : ""}`).join(", ")}`);
} finally {
  await panel.stop();
}

// The sandbox is removed only after the shot is copied: the committed PNG is the proof, the panel is throwaway.
try {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
} catch {
  /* a Windows handle on a fixture file; the OS temp is throwaway */
}

console.log(`\n${checks} checks, ${failures} failed`);
process.exitCode = failures ? 1 : 0;
