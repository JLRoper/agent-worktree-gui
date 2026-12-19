#!/usr/bin/env node
// HARNESS: LIVE GATE (the shipped renderer and stylesheets, Playwright at 1160 and 420 px)
// tools/verify-queue-agents.mjs - EVERY AGENT ON ITS OWN LINE inside the queue card's facts block.
//
//   node tools/verify-queue-agents.mjs
//   node tools/verify-queue-agents.mjs --root <export dir>   # measure a `git archive` of another build
//   node tools/verify-queue-agents.mjs --shots <dir>         # the cards as PNGs
//   node tools/verify-queue-agents.mjs --json <file>         # the raw ledger of boxes
//
// THE DEFECT. `div.as-task-facts` is `display: flex; flex-wrap: wrap` with a `2px 8px` gap, and the full card
// joined its agent rows straight into it (`list.map(queueAgentHtml).join("")`). Each `div.as-task-agent` was
// therefore a flex CHILD, so two agents laid out side by side, and the column gap between them read as the
// separator between two agents instead of the line break between them. A reader photographed exactly that on a
// card carrying an EXITED thread and a RUNNING one.
//
// THE FIX THIS GATE PINS. The agent rows sit in one block of their own inside the facts line: a column with no
// horizontal indent (the facts line already carries the 18 px, and `.as-task-agents`' 19 px belongs to the
// Initiatives pane, so that container is not the one to reuse), each agent div full width, and the meta line
// (project, PR) keeping its own inline row after them. One agent is the degenerate case of the same rule and
// must measure the same as it did before: one line, natural width, meta beside it.
//
// WHAT IS MEASURED, off rendered boxes rather than off the source (the renderer is the page's own code, sliced
// out of public/queue-cards.js exactly as test/assistant-queue-ui.test.js slices it, and the stylesheets are the
// ones public/index.html links, read out of that file in its own order, because that one file is now the
// per-surface sheets the split landed):
//
//   two threads    the two .as-task-agent boxes share one left edge and one full width; their top offsets are
//                  a whole line apart; the meta text starts on the line below the second agent.
//   three threads  the third stacks too: three left-equal boxes, three increasing tops, meta under the third.
//   one thread     unchanged: one agent box, natural width (not stretched), on the facts block's own top, with
//                  the meta text still sharing its line.
//   pipeline       the chip rides the meta line's chip group, above the facts block, never inside it (row 1009).
//   provenance     each agent line leads with the project of the tree THAT thread ran in and carries that tree's
//                  landed verdict, read back through the queue's own `threadTrees`/`decorateTasks` path; a thread
//                  with no recorded tree falls back to the task's project for the label and draws no sentence.
//   project line   #410: every agent line's first text is `project:branch` and no `project <name>` fragment is left
//                  on a row; on a card that names a live run the blue chip is the row's LAST element and its left
//                  edge is strictly right of the session status chip's right edge. Both rects are reported.
//   compact card   the Initiatives pane's single-thread line is one line and has no wrapper of its own.
//
// The page is synthetic on purpose (no panel, no queue file, no port): the card markup comes from the shipped
// renderer, the four stylesheets are the ones public/index.html loads in its own order, and the boxes are
// Chromium's, so nothing else can be blamed for a layout answer.
//
// EXIT CODES: 0 every box held; 1 a check failed; 2 the browser half did not run (no Playwright), which is never
// a pass.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { loadPlaywright, notRun, withBrowser } from "./browser.mjs";
import { queueCardsSource, sliceRegions } from "./panel-testkit.mjs";
import { readStyleSheets, styleSheetFiles } from "./style-sheets.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : null);
// `--root <dir>` measures another build (a `git archive` of the base commit, say) with the same fixtures, which is
// how the before and the after of a layout claim are read the same way.
const ROOT = path.resolve(opt("--root") || path.resolve(HERE, ".."));
const SHOTS = opt("--shots");
const JSON_OUT = opt("--json");
// The width the reader photographed: wide enough that two agent rows FIT side by side, which is the state the
// defect needs. A gate run at 360 px would pass on wrapping alone and prove nothing.
const WIDE = 1160;
// The narrow pane a real assistant column gives the card, where the stacking must still hold.
const NARROW = 420;

let checks = 0;
let failures = 0;
const ledger = { cases: {}, notes: [] };
const check = (ok, label, detail = "") => {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  ${detail}` : ""}`);
};
const note = (text) => {
  ledger.notes.push(text);
  console.log(`      ${text}`);
};
const round = (n) => Math.round(n * 100) / 100;

// ---- the renderer, sliced out of the shipped file ------------------------------------------------------------
const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function cardsFromSource() {
  const src = queueCardsSource();
  const region = sliceRegions(src, "the queue sub-tab");
  return new Function(
    "esc",
    "assistantIds",
    "sessionById",
    "assistantThreadName",
    "relTime",
    `${region}\nreturn { taskCardHtml };`,
  )(
    esc,
    () => ["assistant-1", "assistant-2"],
    (id) => ({ id, name: `Assistant ${id}` }),
    (thread) => thread,
    () => "2m",
  );
}

// ---- the fixtures: one queue row per thread count, all on the reader's own project ---------------------------
const PROJECT = "agent-worktree-gui";
const THREAD = (n) => `wtgui-queue-card-agent-${n}-7b3e42`;
const TWO = [THREAD("one"), THREAD("two")];
const THREE = [THREAD("one"), THREAD("two"), THREAD("three")];
const ONE = [THREAD("one")];
const PROV_A = THREAD("prov-a");
const PROV_B = THREAD("prov-b");
const PROV_NONE = THREAD("prov-none");
const TREE_A = `${PROJECT}/.worktrees/queue-card-agents-371`;
const TREE_B = `poc-guidelines/.worktrees/poc-guidelines-cut-4f11aa`;
// #410's photographed card: a failed first agent, a live second one that names its run, and a landing sentence. The
// run chip only draws on a row that NAMES a run, so this fixture carries `runId`/`runBy` the way the live board does.
// THE RUN STORE IS PART OF THE FIXTURE. The chip's id is read from the store the row's run id resolves against, and
// `decorateTasks` marks a row whose run it cannot place as `guessed` - which is the honest word for a guess, and not
// the state this card is photographed in. The store below is the one a board would hold while that run is going.
const LIVE_A = THREAD("live-a");
const LIVE_B = THREAD("live-b");
const LIVE_TREE = `${PROJECT}/.worktrees/queue-card-agents-376`;
const LIVE_RUN = { id: "f38c67e93fa4433d8c3", runId: "f38c67e93fa4433d8c3", thread: LIVE_B, status: "running" };

const task = (id, threads, extra = {}) => ({
  id,
  title: "the agent rows stack one per line inside the facts block",
  state: "running",
  thread: threads[0],
  threads,
  project: PROJECT,
  worktree: `${PROJECT}/.worktrees/queue-card-agents-${id}`,
  files: ["public/queue-cards.js", "public/queue.css"],
  attempts: 2,
  ...extra,
});

// The board rows the queue's read decorates against. The four plain cards each point at their own tree; the
// provenance card's two recorded agents ran in DIFFERENT projects, which is the whole reason the fact belongs on the
// agent's line rather than on the task's meta line. `prov-none` has no recorded tree, so its line must stay bare.
const ROWS = [
  ...[371, 372, 373, 374].map((id) => ({ path: `${PROJECT}/.worktrees/queue-card-agents-${id}`, project: PROJECT, verdict: "NO COMMITS" })),
  { path: TREE_A, project: PROJECT, verdict: "UNMERGED (2 commits)", branchKind: "research", branchKindLabel: "research tree" },
  { path: TREE_B, project: "poc-guidelines", verdict: "MERGED (3 commits)", pr: { number: 373, state: "OPEN" }, branchKind: "turnover", branchKindLabel: "turnover branch" },
  { path: LIVE_TREE, project: PROJECT, verdict: "UNMERGED (4 commits)", branchKind: "implementation", branchKindLabel: "implementation tree" },
];

const jobsFor = (threads, statuses) => new Map(threads.map((th, i) => [th, { status: statuses[i] || "running" }]));

// Two threads is the photographed case: the first run failed (EXITED, with its re-attach press) and the second
// is going (RUNNING). Three threads adds one more to prove the rule is a column and not a pair. `provenance` is the
// per-agent case: two recorded trees in two projects, and one thread nobody recorded a tree for.
const FIXTURES = {
  two: { task: task(371, TWO), jobs: jobsFor(TWO, ["failed", "running"]) },
  three: { task: task(372, THREE), jobs: jobsFor(THREE, ["failed", "running", "done"]) },
  one: { task: task(373, ONE), jobs: jobsFor(ONE, ["running"]) },
  compact: { task: task(374, ONE), jobs: jobsFor(ONE, ["running"]) },
  provenance: {
    task: task(375, [PROV_A, PROV_B, PROV_NONE], {
      project: PROJECT,
      worktree: TREE_A,
      threadTrees: { [PROV_A]: { path: TREE_A, project: PROJECT }, [PROV_B]: { path: TREE_B, project: "poc-guidelines" } },
    }),
    jobs: jobsFor([PROV_A, PROV_B, PROV_NONE], ["done", "running", "failed"]),
  },
  // #410's card: the second thread is the current one and the row names its live run, so the blue chip draws there,
  // after the RUNNING pill. The first thread failed on its own thread and carries no run chip at all.
  live: {
    task: task(376, [LIVE_A, LIVE_B], {
      runId: "f38c67e93fa4433d8c3",
      runBy: "run",
      runStatus: "running",
      threadTrees: { [LIVE_B]: { path: LIVE_TREE, project: PROJECT } },
    }),
    jobs: jobsFor([LIVE_A, LIVE_B], ["failed", "running"]),
    // The store the READ decorates against, so the row's named run is evidence and its chip carries the id.
    store: [LIVE_RUN],
  },
};

// ---- the page: the shipped stylesheets, the shipped markup, nothing else --------------------------------------
// THE SHEETS THE PAGE LINKS, in the order public/index.html links them: a rule's cascade position is half of what
// this gate measures, so the list is parsed from the page (tools/style-sheets.mjs), never written here. A sheet
// deleted from the disk fails there loudly instead of being measured as the sheet before it.
const SHEETS = styleSheetFiles({ root: ROOT });

function pageHtml(renderer, decorated) {
  const css = readStyleSheets({ root: ROOT });
  const card = (mode) => renderer.taskCardHtml(decorated[mode], mode === "compact" ? "compact" : "full", {
    own: "assistant-1",
    jobs: FIXTURES[mode].jobs,
    byId: new Map(),
    alerts: [],
  });
  return `<!doctype html>
<html><head><meta charset="utf-8"><style>${css}</style>
<style>
  /* The two panes the cards really live in, at a known width so every number below is comparable run to run.
     The Initiatives pane is wide enough for the compact card's own single line, which is the state this gate
     pins: at 520 px the WHOLE line already wraps in the shipped build, and a wrap is not what "unchanged" is
     about. */
  #qpane { width: ${WIDE}px; }
  #qpane-narrow { width: ${NARROW}px; }
  #inits { width: 760px; }
</style></head>
<body>
  <div id="qpane" class="as-group as-qpane">${card("two")}${card("three")}${card("one")}${card("provenance")}${card("live")}</div>
  <div id="qpane-narrow" class="as-group as-qpane">${card("two")}${card("live")}</div>
  <div id="as-initiatives"><div class="init-tasks" id="inits">${card("compact")}</div></div>
</body></html>`;
}

// ---- the measurement, in the page ---------------------------------------------------------------------------
function measureInPage() {
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height };
  };
  const read = (paneSel, cardSel) => {
    const pane = document.querySelector(paneSel);
    const card = pane.querySelector(cardSel);
    if (!card) return null;
    const facts = card.querySelector(".as-task-facts");
    const agents = [...facts.querySelectorAll(".as-task-agent")];
    // A row forced to the full width still has a CONTENT width: its children's own widths plus the row's gaps,
    // taken without the auto margins that push a pill to the right edge. That is what says the two rows would
    // have fitted side by side and the stack is a rule rather than a wrap.
    const agentBox = (el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      const kids = [...el.children];
      const gap = parseFloat(style.columnGap) || 0;
      const contentWidth = kids.reduce((sum, ch) => sum + ch.getBoundingClientRect().width, 0) + gap * Math.max(0, kids.length - 1);
      // How far the state pill sits from the row it belongs to: the row is full width now, and a pill pushed to the
      // far edge of a wide card would describe a thread hundreds of pixels away from it.
      const pill = el.querySelector(".pill");
      const pillAt = pill ? kids.indexOf(pill) : -1;
      const prev = pillAt > 0 ? kids[pillAt - 1] : null;
      const pillGap = pill && prev ? pill.getBoundingClientRect().left - prev.getBoundingClientRect().right : null;
      // The per-agent provenance sentence, if this line carries one, and the band it draws in.
      const whereEl = el.querySelector(".as-task-agent-where");
      const whereRect = whereEl ? whereEl.getBoundingClientRect() : null;
      // THE LINE'S FIRST TEXT, and what the whole row reads. The branch is now labelled `project:branch`, so the
      // thread element is what says the line starts with the project; `rowText` is what proves the late
      // `project <name>` fragment is gone from the row a reader scans.
      const threadEl = el.querySelector(".as-task-agent-thread");
      const runEl = el.querySelector(".as-task-agent-run");
      const runRect = runEl ? runEl.getBoundingClientRect() : null;
      const pillRect = pill ? pill.getBoundingClientRect() : null;
      return {
        ...rect(el),
        contentWidth,
        pillGap,
        pillText: pill ? pill.textContent.trim() : "",
        pillLeft: pillRect ? pillRect.left : null,
        pillRight: pillRect ? pillRect.right : null,
        thread: threadEl ? threadEl.textContent.trim() : null,
        rowText: el.textContent.replace(/\s+/g, " ").trim(),
        run: runEl
          ? {
              text: runEl.textContent.trim(),
              ...rect(runEl),
              // The gap the ask is about: the run chip's left edge against the session chip's right edge. Positive
              // means the run chip sits to the RIGHT of the chip, which is the whole claim.
              gapAfterPill: pillRect ? runRect.left - pillRect.right : null,
              isLastChild: el.lastElementChild === runEl,
            }
          : null,
        where: whereEl ? whereEl.textContent.trim() : null,
        whereTop: whereRect ? whereRect.top : null,
        whereBottom: whereRect ? whereRect.bottom : null,
      };
    };
    // T1.1 (queue row 978): the meta is its own line under the title, not a span on the facts line any more.
    // QUEUE ROW 1016: the `.as-task-meta` SPAN is the tree's landing (a PR) only - the project word left it - so the
    // LINE is measured separately: a card whose threads carry no PR draws the chips and no span at all.
    const meta = card.querySelector(".as-task-meta");
    const metaLine = card.querySelector(".as-task-meta-line");
    // QUEUE ROW 1284 moved the title onto the head's first row, after the status chip, so the title's left edge is no
    // longer the card's content edge. The head is: it starts the card's first row, and the meta line still has to line
    // up with it.
    const head = card.querySelector(".as-task-head");
    const title = card.querySelector(".as-task-title");
    // The pipeline chip: it rides the meta line's chip group now (queue row 1009), above the facts line.
    const pipeline = card.querySelector(".as-task-pipeline");
    const pipelineInFacts = facts.querySelector(".as-task-pipeline");
    const when = facts.querySelector(".as-task-when");
    const parent = agents[0] ? agents[0].parentElement : null;
    const style = parent ? getComputedStyle(parent) : null;
    return {
      card: rect(card),
      facts: rect(facts),
      agents: agents.map(agentBox),
      meta: meta ? rect(meta) : null,
      metaLine: metaLine ? rect(metaLine) : null,
      head: head ? rect(head) : null,
      title: title ? rect(title) : null,
      pipeline: pipeline ? { ...rect(pipeline), parentIsChips: Boolean(pipeline.parentElement?.classList.contains("as-task-chips")), inMeta: Boolean(pipeline.closest(".as-task-meta-line")), aboveFacts: pipeline.getBoundingClientRect().top <= facts.getBoundingClientRect().top + 0.5, kids: [...pipeline.children].map((ch) => ({ cls: String(ch.className), h: ch.getBoundingClientRect().height, w: ch.getBoundingClientRect().width })) } : null,
      pipelineInFacts: Boolean(pipelineInFacts),
      pipelineText: pipeline ? pipeline.textContent.trim() : "",
      when: when ? rect(when) : null,
      metaText: meta ? meta.textContent.trim() : "",
      // The block the agents share: who it is, and the computed properties the ask names.
      block: parent
        ? {
            shell: parent.classList.contains("as-task-facts"),
            parentIsFacts: parent !== facts && parent.parentElement === facts,
            isFacts: parent === facts,
            display: style.display,
            direction: style.flexDirection,
            marginLeft: style.marginLeft,
            marginTop: style.marginTop,
            gap: style.gap,
            count: agents.length,
          }
        : null,
    };
  };
  return {
    two: read("#qpane", '[data-as-qrow="371"]'),
    three: read("#qpane", '[data-as-qrow="372"]'),
    one: read("#qpane", '[data-as-qrow="373"]'),
    provenance: read("#qpane", '[data-as-qrow="375"]'),
    live: read("#qpane", '[data-as-qrow="376"]'),
    narrow: read("#qpane-narrow", '[data-as-qrow="371"]'),
    narrowLive: read("#qpane-narrow", '[data-as-qrow="376"]'),
    compact: read("#as-initiatives", '[data-as-qrow="374"]'),
  };
}

// ---- the run -----------------------------------------------------------------------------------------------
const playwright = loadPlaywright();
if (!playwright) {
  console.log(notRun("the queue card's agent rows", "no Playwright install found (set PANEL_PLAYWRIGHT_ROOT)"));
  process.exit(2);
}

const renderer = cardsFromSource();
// THE READ'S OWN DECORATION, not a hand-built `row`: the queue pane renders whatever `decorateTasks` attached to
// the task (lib/assistant/queue.js), so the fixtures go through it too. `isLive` is true here because this gate is
// about layout - a fixture that reads STALE would be making the liveness gate's claim, not this one. `jobs` is the
// fixture's own run store, handed over exactly as the board hands the live one: with no store a row that names a run
// cannot place it, and the card says `guessing` where this gate expects the id.
const { decorateTasks } = await import(pathToFileURL(path.join(ROOT, "lib", "assistant", "queue.js")).href);
const normPath = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const rowsByPath = new Map(ROWS.map((r) => [normPath(r.path), r]));
const rowFor = (t) => rowsByPath.get(normPath(t?.worktree)) || null;
const decorated = Object.fromEntries(
  Object.entries(FIXTURES).map(([mode, f]) => [
    mode,
    decorateTasks([f.task], { rowFor, isLive: () => true, jobs: f.store || null })[0],
  ]),
);
const html = pageHtml(renderer, decorated);

await withBrowser(async ({ page, pageErrors, consoleErrors }) => {
  await page.setContent(html, { waitUntil: "load" });
  const measured = await page.evaluate(measureInPage);
  ledger.cases = measured;

  for (const name of Object.keys(measured)) {
    const c = measured[name];
    if (!c) {
      check(false, `${name}: the card rendered`, "no .as-task in the pane");
      return;
    }
    note(
      `${name}: ${c.agents.length} agent row(s), facts ${round(c.facts.width)} px wide, ` +
        `tops ${c.agents.map((a) => round(a.top - c.card.top)).join(" / ")} px from the card top, ` +
        `lefts ${c.agents.map((a) => round(a.left)).join(" / ")}`,
    );
  }

  const two = measured.two;
  const three = measured.three;
  const one = measured.one;
  const narrow = measured.narrow;
  const compact = measured.compact;

  // ---- the two-thread card: stacked, left-equal, full width, meta after them --------------------------------
  check(two.agents.length === 2, "two threads draw two agent rows", `${two.agents.length}`);
  if (two.agents.length === 2) {
    const [a, b] = two.agents;
    check(Math.abs(a.left - b.left) <= 0.5, "two agents share one left edge", `${round(a.left)} vs ${round(b.left)}`);
    check(
      b.top - a.top >= a.height - 0.5,
      "two agents are a whole line apart",
      `tops ${round(a.top)} / ${round(b.top)}, row ${round(a.height)} px`,
    );
    check(
      Math.abs(a.width - two.facts.width) <= 0.5 && Math.abs(b.width - two.facts.width) <= 0.5,
      "each agent div is the full width of the facts block",
      `${round(a.width)} / ${round(b.width)} vs facts ${round(two.facts.width)}`,
    );
    check(Math.abs(a.left - two.facts.left) <= 0.5, "no horizontal indent on the agent block", `${round(a.left)} vs ${round(two.facts.left)}`);
    // QUEUE ROW 1016: the meta SPAN carries only the tree's landing, never the project word. This card's row records
    // a verdict, so the span draws `PR UNMERGED (2 commits)`; the project leads each agent line as `project:branch`.
    // The LINE is measured for the placement claims, because it still draws the chips on every card.
    check(
      two.meta !== null && /^PR\b/.test(two.metaText) && !/\bproject\s/i.test(two.metaText),
      "the meta span carries the landing and no project word on the two-thread card",
      two.meta ? JSON.stringify(two.metaText) : "absent",
    );
    check(
      two.agents.length === 2 && two.agents.every((a) => /^agent-worktree-gui:/.test(a.thread || "")),
      "…and the project is named on each agent line instead",
      JSON.stringify(two.agents.map((a) => a.thread)),
    );
    if (two.metaLine) {
      check(two.metaLine.bottom <= two.facts.top + 0.5, "the meta line draws above the agents", `meta bottom ${round(two.metaLine.bottom)}, facts top ${round(two.facts.top)}`);
      check(two.metaLine.bottom <= b.top + 0.5, "the meta line is not on the agents' line", `${round(two.metaLine.bottom)} <= ${round(b.top)}`);
      // ROW 1284: the title left this line for the head's first row, so the TITLE is no longer the card's content edge
      // and this pair measured 20 vs 128.95. The invariant the old check was reaching for still holds, one element up:
      // the meta line starts on the card's own left edge, the one the head starts on.
      check(
        Boolean(two.head) && Math.abs(two.metaLine.left - two.head.left) <= 0.5,
        "the meta keeps the card's own left edge, the one the head starts on",
        `${round(two.metaLine.left)} vs head ${two.head ? round(two.head.left) : "none"}`,
      );
    }
    check(
      Boolean(two.block) && two.block.parentIsFacts && !two.block.isFacts,
      "the two agents share one block of their own, a child of the facts line",
      JSON.stringify(two.block),
    );
    check(two.block?.display === "flex" && two.block?.direction === "column", "that block is a column", JSON.stringify(two.block));
    check(two.block?.marginLeft === "0px", "that block carries no horizontal indent of its own", two.block?.marginLeft);
    // Each pill names its own thread's run. A full-width row with the pill's own `margin-left: auto` would put the
    // EXITED chip at the card's far edge, far from the thread it describes, so the row must stay a packed line.
    check(
      two.agents.every((a) => a.pillGap != null && a.pillGap <= 12),
      "each state pill stays beside its own thread",
      two.agents.map((a) => `${a.pillText} ${round(a.pillGap)} px from the row before it`).join(" | "),
    );
    // 265 + 262 + an 8 px gap is nowhere near 976: the two rows WOULD sit side by side as flex siblings, so a
    // stack here is the rule working, not the pane being too narrow.
    check(
      two.agents[0].contentWidth + two.agents[1].contentWidth + 8 <= two.facts.width,
      "the two rows would still fit side by side, so the stack is deliberate and not a wrap",
      `contents ~${round(two.agents[0].contentWidth)} + ${round(two.agents[1].contentWidth)} px in a ${round(two.facts.width)} px line`,
    );
  }

  // ---- the pipeline chip rides the meta line, above the facts ------------------------------------------------
  const pipelineChecks = (name, c) => {
    check(Boolean(c.pipeline) && c.pipeline.inMeta === true && c.pipeline.parentIsChips === true, `${name}: the pipeline chip rides the meta line's chip group`, JSON.stringify(c.pipeline));
    check(c.pipelineInFacts === false, `${name}: the facts block does not hold the pipeline chip`, `${c.pipelineInFacts}`);
    check(
      Boolean(c.pipeline) && c.pipeline.aboveFacts === true,
      `${name}: the pipeline chip draws above the agents, on the meta line`,
      c.pipeline ? `pipeline top ${round(c.pipeline.top)}, facts top ${round(c.facts.top)}` : "no pipeline",
    );
  };
  pipelineChecks("two threads", two);
  pipelineChecks("three threads", three);
  check(Boolean(one.pipeline) && one.pipeline.aboveFacts === true, "one thread: the pipeline chip draws above the facts block", one.pipeline ? `pipeline top ${round(one.pipeline.top)}, facts top ${round(one.facts.top)}` : "no pipeline");
  check(/assistant decides/.test(two.pipelineText || ""), "the pipeline chip carries the task's own answer", JSON.stringify(two.pipelineText || ""));

  // ---- whose project, whose landing: the per-agent line ------------------------------------------------------
  const prov = measured.provenance;
  check(prov.agents.length === 3, "the provenance card draws three agent rows", `${prov.agents.length}`);
  if (prov.agents.length === 3) {
    const [a, b, c] = prov.agents;
    check(
      /^agent-worktree-gui:/.test(a.thread || "") && /UNMERGED \(2 commits\)/.test(a.where || "") && !/project /i.test(a.where || ""),
      "the first agent's line leads with its own project and keeps only the landing in the sentence",
      JSON.stringify({ thread: a.thread, where: a.where }),
    );
    check(
      /^poc-guidelines:/.test(b.thread || "") && /MERGED \(3 commits\)/.test(b.where || "") && /PR #373 open/.test(b.where || ""),
      "the second agent's line leads with ITS project, and the sentence keeps its landing and its PR",
      JSON.stringify({ thread: b.thread, where: b.where }),
    );
    check(
      /^agent-worktree-gui:/.test(c.thread || ""),
      "an agent whose tree was never recorded still leads with the task's own project",
      JSON.stringify(c.thread),
    );
    check(Boolean(a.where) && a.where !== b.where, "the two agent lines do not repeat one project");
    check(c.where === null, "an agent whose tree was never recorded draws nothing extra", JSON.stringify(c.where));
    check(prov.meta === null, "the task-level meta line steps aside when the agent lines carry it", prov.meta ? "meta still drawn" : "absent");
    check(Math.abs(a.left - b.left) <= 0.5 && Math.abs(a.left - c.left) <= 0.5, "the provenance lines share one left edge", `${round(a.left)} / ${round(b.left)} / ${round(c.left)}`);
    check(b.top - a.top >= a.height - 0.5 && c.top - b.top >= b.height - 0.5, "and still stack one per line", `tops ${round(a.top)} / ${round(b.top)} / ${round(c.top)}`);
    check(a.whereTop !== null && a.whereTop >= a.top - 0.5 && a.whereTop < a.bottom, "the sentence draws on the agent's own line", a.whereTop === null ? "no sentence" : `${round(a.whereTop)} in ${round(a.top)}-${round(a.bottom)}`);
    check(Boolean(prov.pipeline) && prov.pipeline.aboveFacts === true, "the pipeline chip stays above the facts block", prov.pipeline ? `pipeline top ${round(prov.pipeline.top)}, facts top ${round(prov.facts.top)}` : "no pipeline");
  }

  // ---- #410: the line leads with `<project>:<branch>`, and the run chip trails the session chip -----------------
  //
  // TWO CLAIMS, BOTH OFF RENDERED BOXES AND TEXT:
  //   1. the agent line's first text is `agent-worktree-gui:<branch>` - the thread code now carries the project and a
  //      colon, not a bare slug - and no `project <name>` fragment survives anywhere on the row;
  //   2. the blue run chip is the row's LAST element, its left edge strictly right of the session status chip's right
  //      edge, on a card that names a live run (the chip only draws where a run does).
  const live = measured.live;
  // THE LIVE ATTEMPT DRAWS FIRST: with the fixture's run store in hand, the read presents the thread the row's run is
  // on at the head of the list (lib/assistant/queue-read.js), which is the shipped order. So the two lines are found
  // by the thread each one names, never by index.
  const liveLine = (c) => (c ? c.agents.find((x) => x.thread === `${PROJECT}:${LIVE_B}`) || null : null);
  const deadLine = (c) => (c ? c.agents.find((x) => x.thread === `${PROJECT}:${LIVE_A}`) || null : null);
  check(live.agents.length === 2, "#410 card: two agents, the second on a live run", `${live.agents.length}`);
  if (live.agents.length === 2) {
    const a = deadLine(live);
    const b = liveLine(live);
    check(
      Boolean(a && b) && new Set(live.agents.map((x) => x.thread)).size === 2,
      "#410: each agent line's first text is project:branch, one line per thread",
      JSON.stringify(live.agents.map((x) => x.thread)),
    );
    check(/^agent-worktree-gui:/.test(a?.thread || "") && /^agent-worktree-gui:/.test(b?.thread || ""), "#410: both lines match ^agent-worktree-gui:", JSON.stringify([a?.thread, b?.thread]));
    check(!/\bproject\s/i.test(`${a?.rowText || ""} ${b?.rowText || ""}`), "#410: no `project ` fragment is left on an agent row", JSON.stringify([a?.rowText, b?.rowText]));
    check(b?.where === "UNMERGED (4 commits)", "#410: the landing sentence keeps the verdict and loses the project", JSON.stringify(b?.where));
    check(Boolean(b?.pillRight), "#410: the live row carries a session status chip", JSON.stringify(b?.pillText));
    check(Boolean(b?.run), "#410: the live row draws its run chip");
    if (b?.run && b.pillRight != null) {
      check(b.run.text === LIVE_RUN.id, "#410: the chip carries the run id", JSON.stringify(b.run.text));
      check(b.run.left > b.pillRight, "#410: the run chip's left edge is past the session chip's right edge", `run left ${round(b.run.left)} > chip right ${round(b.pillRight)}`);
      check(b.run.isLastChild, "#410: the run chip is the row's last element", b.run.isLastChild ? "last" : "not last");
      check(b.run.top >= b.top - 0.5 && b.run.bottom <= b.bottom + 0.5, "#410: the chip stays on the agent's line", `chip ${round(b.run.top)}-${round(b.run.bottom)} in row ${round(b.top)}-${round(b.bottom)}`);
      note(
        `#410 rects (${WIDE} px): session chip ${round(b.pillLeft)}-${round(b.pillRight)}, run chip ${round(b.run.left)}-${round(b.run.right)}, ` +
          `gap ${round(b.run.gapAfterPill)} px, both on top ${round(b.top)}; row text ${JSON.stringify(b.rowText)}`,
      );
    }
    check(a?.run == null || a?.run === undefined, "#410: an agent on another thread draws no run chip", a?.run ? "a chip drew" : "none");
    const nb = liveLine(measured.narrowLive);
    if (nb?.run && nb.pillRight != null) {
      check(
        nb.run.left > nb.pillRight && nb.run.isLastChild,
        "#410: the order holds in the narrow pane too",
        `run left ${round(nb.run.left)} vs chip right ${round(nb.pillRight)}, ${round(nb.run.gapAfterPill)} px apart`,
      );
      note(`#410 rects (${NARROW} px): session chip ${round(nb.pillLeft)}-${round(nb.pillRight)}, run chip ${round(nb.run.left)}-${round(nb.run.right)}, gap ${round(nb.run.gapAfterPill)} px`);
    } else {
      check(false, "#410: the narrow pane draws the live card's chip", "no run chip at narrow width");
    }
  }

  // Every agent row on every FULL card, not only the photographed one: the project leads and is never repeated as a
  // `project ` fragment. The project NAME differs per row (the provenance card carries two), so this sweep only
  // holds the shape `<name>:<branch>`; the exact names are pinned above. The compact card is deliberately out: it
  // draws its own single inline `<span class="as-task-agent">` in the Initiatives pane, with no landing sentence and
  // no run chip, and that line is unchanged by this ask.
  const allAgentRows = Object.entries(measured)
    .filter(([name]) => name !== "compact")
    .flatMap(([name, c]) => (c ? c.agents.map((a) => ({ name, a })) : []));
  check(allAgentRows.length > 0, "#410: the sweep has agent rows to read", `${allAgentRows.length}`);
  check(
    allAgentRows.every(({ a }) => /^[A-Za-z0-9._-]+:/.test(a.thread || "")),
    "#410: every agent line in every fixture leads with `<project>:`",
    allAgentRows.map(({ name, a }) => `${name}=${JSON.stringify(a.thread)}`).join(" "),
  );
  check(
    allAgentRows.every(({ a }) => !/\bproject\s/i.test(a.rowText || "")),
    "#410: no agent row in any fixture carries a `project ` fragment",
    allAgentRows.filter(({ a }) => /\bproject\s/i.test(a.rowText || "")).map(({ name }) => name).join(" ") || "clean",
  );

  // ---- a third agent stacks too -----------------------------------------------------------------------------
  check(three.agents.length === 3, "three threads draw three agent rows", `${three.agents.length}`);
  if (three.agents.length === 3) {
    const [a, b, c] = three.agents;
    check(Math.abs(a.left - b.left) <= 0.5 && Math.abs(a.left - c.left) <= 0.5, "three agents share one left edge", `${round(a.left)} / ${round(b.left)} / ${round(c.left)}`);
    check(b.top - a.top >= a.height - 0.5 && c.top - b.top >= b.height - 0.5, "the third agent stacks under the second", `tops ${round(a.top)} / ${round(b.top)} / ${round(c.top)}`);
    check(Boolean(three.metaLine) && three.metaLine.bottom <= three.facts.top + 0.5, "the meta line draws above the three agents", three.metaLine ? `meta bottom ${round(three.metaLine.bottom)}, facts top ${round(three.facts.top)}` : "no meta line");
    check(
      Math.abs(three.agents[0].top - three.card.top - (two.agents[0].top - two.card.top)) <= 0.5,
      "the first agent starts on the card's own line in both cards",
      `${round(three.agents[0].top - three.card.top)} vs ${round(two.agents[0].top - two.card.top)} px below the card top`,
    );
  }

  // ---- one agent is unchanged --------------------------------------------------------------------------------
  check(one.agents.length === 1, "one thread draws one agent row", `${one.agents.length}`);
  if (one.agents.length === 1 && two.agents.length === 2) {
    const a = one.agents[0];
    check(Math.abs(a.left - one.facts.left) <= 0.5, "the single agent sits on the facts block's left edge", `${round(a.left)} vs ${round(one.facts.left)}`);
    check(Math.abs(a.top - one.facts.top) <= 0.5, "the single agent starts on the facts block's own top", `${round(a.top)} vs ${round(one.facts.top)}`);
    check(Math.abs(a.height - two.agents[0].height) <= 0.5, "the single agent's row is the same height as before (one line)", `${round(a.height)} vs ${round(two.agents[0].height)}`);
    check(a.width < one.facts.width - 10, "the single agent keeps its natural width, not a stretched one", `${round(a.width)} of ${round(one.facts.width)}`);
    // Since T1.1 the meta is its own line ABOVE the facts block, on every card: the single agent's meta does not
    // share its line any more (that shared line was the width the title lost). Measured on the LINE, not the span:
    // since queue row 1016 the span is only the landing and this card's threads record no PR.
    check(
      Boolean(one.metaLine) && one.metaLine.bottom <= one.facts.top + 0.5,
      "the single agent's meta line draws above the facts block",
      one.metaLine ? `meta bottom ${round(one.metaLine.bottom)}, facts top ${round(one.facts.top)}` : "no meta line",
    );
  }

  // ---- the narrow pane: the stack does not depend on width ---------------------------------------------------
  check(narrow.agents.length === 2, "the narrow pane draws both agents", `${narrow.agents?.length}`);
  if (narrow.agents.length === 2) {
    check(Math.abs(narrow.agents[0].left - narrow.agents[1].left) <= 0.5, "the narrow pane keeps one left edge", `${round(narrow.agents[0].left)} / ${round(narrow.agents[1].left)}`);
    check(narrow.agents[1].top - narrow.agents[0].top >= narrow.agents[0].height - 0.5, "the narrow pane still stacks the agents", `tops ${round(narrow.agents[0].top)} / ${round(narrow.agents[1].top)}`);
  }

  // ---- the compact card's single-thread line is untouched -----------------------------------------------------
  check(compact.agents.length === 1, "the compact card draws its one thread", `${compact.agents.length}`);
  if (compact.agents.length === 1) {
    const a = compact.agents[0];
    check(compact.block?.isFacts === true, "the compact card has no wrapper of its own", JSON.stringify(compact.block));
    check(compact.facts.height <= a.height + 1, "the compact card's facts line is still one line", `facts ${round(compact.facts.height)} px, agent ${round(a.height)} px`);
    check(Math.abs(a.left - compact.facts.left) <= 0.5, "the compact agent sits on the facts block's left edge", `${round(a.left)}`);
    check(
      Boolean(compact.when) && compact.when.top < a.bottom && compact.when.bottom > a.top,
      "the compact card's time stays on the agent's line",
      compact.when ? `when ${round(compact.when.top)}-${round(compact.when.bottom)}, agent ${round(a.top)}-${round(a.bottom)}` : "no when",
    );
  }

  check(pageErrors.length === 0, "no page errors", pageErrors.join(" | "));
  check(consoleErrors.length === 0, "no console errors", consoleErrors.join(" | "));

  if (SHOTS) {
    mkdirSync(SHOTS, { recursive: true });
    for (const [name, sel] of [
      ["two-agents", "#qpane .as-task:nth-child(1)"],
      ["three-agents", "#qpane .as-task:nth-child(2)"],
      ["one-agent", "#qpane .as-task:nth-child(3)"],
      ["provenance", "#qpane .as-task:nth-child(4)"],
      ["live", "#qpane .as-task:nth-child(5)"],
      ["compact", "#inits .as-task"],
    ]) {
      const el = await page.$(sel);
      if (el) await el.screenshot({ path: path.join(SHOTS, `${name}.png`) });
    }
    console.log(`      shots: ${SHOTS}`);
  }
});

if (JSON_OUT) {
  mkdirSync(path.dirname(JSON_OUT), { recursive: true });
  writeFileSync(JSON_OUT, JSON.stringify(ledger, null, 2));
  console.log(`      ledger: ${JSON_OUT}`);
}

console.log(`\n${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
