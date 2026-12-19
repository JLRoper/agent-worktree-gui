// HARNESS: LIVE GATE - `npm run verify:queue-title` runs it by name. Its sibling tools/verify-queue-title-row.mjs
// pins the head's own geometry at several frames; this one pins the card's rows, its chips, its fold and its presses.
//
// QUEUE ROW 1292: WHAT CHANGED HERE, AND WHY. This file measured T1.1 (queue row 978), when the title sat on its own
// 13px line under the head. Queue row 1284 moved the title BACK onto the head's first row, immediately after the
// status chip, wrapping before the five presses - so the arrangement this file asserted stopped existing on every
// tree, and the checks that pinned it read red on an untouched main. They are rewritten against the shape main has
// now (the title IS the head's own child, unclamped, drawn whole, in its own column between the chip and the
// presses), and every check that never depended on the title's place is kept exactly as it was: the meta line's
// chips and their order, the budget below the title, the fold's reason and summary, the presses, the drag, the
// opener and the title's own press.
//
// T1.1 (queue row 978) and what still reads here of it: the title is 13px and carries its whole text and its hover,
// a meta line carries the state detail, the tree status and the budget, and the row's other rows do not compete with
// the title for width.
//
//   node tools/verify-queue-title.mjs
//   node tools/verify-queue-title.mjs --root <export dir>   # measure a `git archive` of another build
//   node tools/verify-queue-title.mjs --shots <dir>
//
// WHY A BROWSER GATE. Every claim in this row is geometry or computed style - a clientWidth, a wrap, a row height,
// which element sits on which line - so it is measured in Chromium over the real page, never sliced out of the
// renderer's string:
//
//   1. the title is the head's own child, immediately AFTER the status chip, and the head carries nothing else: the
//      mark, the number, one state chip and the title, with the five presses in the card's own actions column;
//   2. the title is 13px and unclamped: no line clamp, no ellipsis, the whole text drawn in a box as many lines tall
//      as the text needs, and nothing clipped;
//   3. at a 480px float the title keeps a column of at least 180px between the chip and the presses, and the budget
//      chip does not overlap it - the budget sits on the meta line, below the title's last line;
//   4. the meta line carries what left the head: this row's ready chip, waiting-on chip and budget, plus the tree's
//      landing (its PR) as one labelled fact, and the task's initiative and pipeline chips after the budget in that
//      order (queue row 1009). The PROJECT WORD is NOT on it any more (queue row 1016): the fold's tree sub-row names
//      the project, and budget, the wave chip, initiative and pipeline share ONE line;
//   5. the audit shape's row height is guarded band by band, not by one frozen total: the head is as tall as the
//      title's own wrapped lines at the 480px float, and under it sit the 14px meta line, the 16px facts row and the
//      14px fold, their gaps and the card's padding, which come to 58px and do not move when the title does. The
//      plain row reads 89px and the finished row is no taller than the audit row;
//   6. the queued row's own reason is not a line of its own: it is the fold's first line, the fold summary is the
//      card's LAST row and says `reason`, and a real press on that summary opens the fold instead of the console - the
//      press the disclosure's move inside the opener had to keep;
//   7. every other press is still its own job: the glyph presses (a real click on Done flips the row's state), the
//      whole-card opener on the title's own line (a plain press opens the agent's card), the pipeline chip's window,
//      the initiative chip's tab, a real pointer drag on a queued card, and the queued row's drag class;
//   8. screenshots at 480px: the measured row, and the pane.
//
// The panel is a sandbox of its own (tools/panel-testkit.mjs: throwaway data directory, its own port); the live board
// on 7331 is never opened, restarted or written to. `--root` boots a `git archive` of another tree through the same
// kit, which is how the "green on an untouched main" half of this repair is proved.
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startPanel, waitFor } from "./panel-testkit.mjs";
import { openPage, withBrowser } from "./browser.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const SHOT_DIR = path.resolve(opt("--shots", process.env.QUEUE_TITLE_OUT || path.join(os.tmpdir(), "wtgui-queue-title")));
// `--root <dir>` boots another build (a `git archive` of the base commit, say) through the same kit, which is how the
// before and the after of a layout claim are read the same way.
const ROOT = opt("--root", null);
mkdirSync(SHOT_DIR, { recursive: true });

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
const eq = (name, got, want) => {
  checks += 1;
  const pass = JSON.stringify(got) === JSON.stringify(want);
  if (pass) console.log(`PASS  ${name}: ${JSON.stringify(got)}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`);
  }
};
const note = (text) => console.log(`      ${text}`);

// The measured title is the audit's own case: queue row 971, 106 characters, measured at a 480px float.
const LONG_TITLE = "Playwright UI/UX audit of agent-worktree-gui - good, bad, and prioritized improvements with an HTML report";
const at = (min) => new Date(Date.now() - min * 60_000).toISOString();
const SEED = [
  {
    id: 1,
    title: LONG_TITLE,
    state: "queued",
    project: "agent-worktree-gui",
    worktree: "worktrees/agent-worktree-gui/.worktrees/queue-title-seed",
    thread: "wtgui-read-queue-row-971-in-your-q-927cba",
    threads: ["wtgui-read-queue-row-971-in-your-q-927cba"],
    files: ["public/queue.css", "public/board/queue-detail.js"],
    budget: 4500,
    reason: "the run ended interrupted with no final message",
    row: { pr: { number: 1158, state: "MERGED" } },
    createdAt: at(200),
  },
  {
    id: 2,
    title: "Wait for the reviewer, then land the wave one fixes on the turnover tree",
    state: "queued",
    project: "agent-worktree-gui",
    thread: "wtgui-read-queue-row-972-in-your-q-11aa20",
    threads: ["wtgui-read-queue-row-972-in-your-q-11aa20"],
    budget: 3600,
    row: { pr: { number: 1159, state: "OPEN" } },
    createdAt: at(120),
  },
  {
    id: 3,
    title: "Park until the DBA's verify lands, then requeue the store split",
    state: "parked",
    project: "agent-worktree-gui",
    thread: "wtgui-read-queue-row-973-in-your-q-b8c4d1",
    threads: ["wtgui-read-queue-row-973-in-your-q-b8c4d1"],
    hold: { kind: "task", value: "#1", since: at(90) },
    waitingOn: { id: 1, file: "public/queue.css" },
    reason: "waiting on the DBA's verify",
    createdAt: at(90),
  },
  {
    id: 5,
    title: "Keep the meta line out of the title's way on a narrow float, and prove it in a browser",
    state: "queued",
    project: "agent-worktree-gui",
    thread: "wtgui-read-queue-row-975-in-your-q-d9e6f3",
    threads: ["wtgui-read-queue-row-975-in-your-q-d9e6f3"],
    budget: 2700,
    createdAt: at(60),
  },
  {
    id: 4,
    title: "A finished row stays in place, dimmed, and can be re-queued",
    state: "done",
    project: "agent-worktree-gui",
    thread: "wtgui-read-queue-row-974-in-your-q-c7d5e2",
    threads: ["wtgui-read-queue-row-974-in-your-q-c7d5e2"],
    doneAt: at(30),
    doneBy: "panel",
    createdAt: at(300),
  },
];

let panel = null;
try {
  panel = await startPanel({
    ...(ROOT ? { root: path.resolve(ROOT) } : {}),
    config: {
      apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
      assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
    },
  });
  const base = panel.base;
  const GET = async (p) => {
    const r = await fetch(`${base}${p}`);
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const POST = async (p, body) => {
    const r = await fetch(`${base}${p}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  const first = await GET("/api/assistant/queue?assistantId=assistant-1");
  const file = first.body?.queue?.file;
  ok("the sandbox names the queue file it will read", Boolean(file), String(file || ""));
  // A SECOND ASSISTANT, so the title press has a real session to open: the row that proves the opener carries that
  // assistant's own thread, which is the thread a row in this queue normally carries.
  const made = await POST("/api/assistant/assistants", {});
  ok("a second assistant exists, so a press has a chat to open", made.status === 201, `HTTP ${made.status}`);
  const assistantState = await GET("/api/assistant");
  const second = (assistantState.body?.assistant?.assistants || assistantState.body?.assistants || []).find((a) => a.id !== "assistant-1") || null;
  const clickThread = String(second?.threadId || "panel-assistant-2");
  SEED[1].thread = clickThread;
  SEED[1].threads = [clickThread];
  note(`the press card carries ${clickThread}`);
  writeFileSync(file, `${JSON.stringify({ version: 1, nextId: 6, tasks: SEED }, null, 1)}\n`, "utf8");
  const seeded = await GET("/api/assistant/queue?assistantId=assistant-1");
  eq("the seed is read back with one row per state", seeded.body?.queue?.counts, { total: 5, queued: 3, running: 0, ready: 0, parked: 1, done: 1, stale: 0, conflict: 0 });

  const dock = await POST("/api/settings/general", { dockMode: "floating" });
  ok("the float is the frame this gate drives", dock.status === 200 && dock.body?.settings?.dockMode === "floating", JSON.stringify(dock.body?.settings?.dockMode || dock.body?.error));

  const verdict = await withBrowser(
    async ({ page }) => {
      const pageErrors = [];
      page.setDefaultTimeout(20_000);
      page.on("pageerror", (e) => pageErrors.push(`pageerror: ${String((e && e.message) || e)}`));
      // The float's own remembered rect, set the way the reader's drag writes it, so the measured frame is the
      // audit's 480px and not a width the harness hopes for (the floating default is 42% of the window).
      await page.addInitScript(() =>
        localStorage.setItem("wm.assistantFloat", JSON.stringify({ w: 480, h: 760, x: 900, y: 80 })),
      );
      await openPage(page, base, { selector: "#btn-assistant" });
      await page.click("#btn-assistant");
      await page.waitForSelector("#assistant", { state: "visible" });
      await page.click('#as-subtabs [data-as-subtab="queue"]');
      await page.waitForSelector("#as-queue:not(.hidden)");
      const painted = await waitFor(() => page.locator('#as-queue .as-task[data-as-qrow="1"]').count().then((n) => n > 0), {
        timeoutMs: 25_000,
        stepMs: 150,
        what: "the seeded queue rows to paint",
      });
      ok("the pane paints the seeded rows", painted === true);

      const frame = await page.evaluate(() => {
        const float = document.querySelector("#assistant");
        const pane = document.querySelector("#as-queue .as-qpane");
        return {
          float: float ? Math.round(float.getBoundingClientRect().width) : null,
          pane: pane ? Math.round(pane.getBoundingClientRect().width) : null,
          dock: float?.className || "",
        };
      });
      note(`float ${frame.float}px, pane ${frame.pane}px (${frame.dock})`);
      ok("the float is the 480px frame the acceptance names", frame.float === 480, `${frame.float}px`);

      const row = () =>
        page.evaluate(() => {
          const el = document.querySelector('#as-queue .as-task[data-as-qrow="1"]');
          if (!el) return null;
          const head = el.querySelector(".as-task-head");
          const title = el.querySelector(".as-task-title");
          const meta = el.querySelector(".as-task-meta-line");
          const budget = el.querySelector(".as-task-budget");
          const state = el.querySelector(".as-task-state");
          const ready = el.querySelector(".as-task-ready");
          const wait = el.querySelector(".as-task-wait");
          const hold = el.querySelector(".as-task-hold");
          const body = el.querySelector(".as-task-body");
          const fold = el.querySelector("details.as-task-more");
          // ROW 1284: the presses live in the card's own actions column beside the body, and the title is the head's
          // own child. Both are read here so the checks can say where the title sits and where the presses do not.
          const actions = el.querySelector(".as-task-actions");
          const cs = (n) => (n ? getComputedStyle(n) : null);
          const box = (n) => (n ? n.getBoundingClientRect() : null);
          const r = (n) => (n === null || n === undefined ? null : Math.round(n * 10) / 10);
          const titleBox = box(title);
          const budgetBox = box(budget);
          const titleCs = cs(title);
          const lineH = title ? Number.parseFloat(titleCs.lineHeight) : null;
          return {
            rowH: Math.round(el.getBoundingClientRect().height),
            headH: head ? Math.round(head.getBoundingClientRect().height) : null,
            headText: (head?.textContent || "").replace(/\s+/g, " ").trim(),
            headId: head?.querySelector("b.mono")?.textContent.trim() || "",
            headStates: head ? [...head.querySelectorAll(".as-task-state")].map((n) => n.textContent.trim()) : [],
            headChips: head
              ? [...head.children].filter((n) => n !== head.querySelector(".as-task-mark") && n.tagName !== "B").map((n) => n.className || n.tagName)
              : [],
            titleInHead: Boolean(head && head.querySelector(".as-task-title")),
            // The head's children IN ORDER: the mark, the number, the state chip, then the title (row 1284).
            headOrder: head ? [...head.children].map((n) => String(n.className || n.tagName)) : [],
            titleText: (title?.textContent || "").trim(),
            titleAttr: title?.getAttribute("title") || "",
            titleSize: titleCs?.fontSize || "",
            titleLineClamp: titleCs?.webkitLineClamp || titleCs?.lineClamp || "",
            titleWhiteSpace: titleCs?.whiteSpace || "",
            titleOverflow: titleCs?.overflow || "",
            titleClient: title?.clientWidth ?? null,
            titleScroll: title?.scrollWidth ?? null,
            titleClientH: title?.clientHeight ?? null,
            titleScrollH: title?.scrollHeight ?? null,
            titleLineH: lineH,
            titleLines: title && lineH ? Math.round(title.getBoundingClientRect().height / lineH) : null,
            titleBottom: r(titleBox?.bottom),
            budgetTop: r(budgetBox?.top),
            budgetText: (budget?.textContent || "").trim(),
            budgetInHead: Boolean(head && head.querySelector(".as-task-budget")),
            budgetParent: budget?.parentElement?.className || "",
            budgetInChips: Boolean(budget && budget.closest(".as-task-chips")),
            metaText: (meta?.textContent || "").replace(/\s+/g, " ").trim(),
            metaH: meta ? Math.round(meta.getBoundingClientRect().height) : null,
            metaHasProject: /(^|\s)project\s/i.test((meta?.textContent || "").replace(/\s+/g, " ")),
            metaHasBudget: Boolean(meta && meta.querySelector(".as-task-budget")),
            metaHasInit: Boolean(meta && meta.querySelector(".as-task-inits .as-task-init")),
            metaHasPipe: Boolean(meta && meta.querySelector(".as-task-pipeline .as-task-pipe")),
            metaOrder: (() => {
              const at = (n) => {
                const b = n ? n.getBoundingClientRect() : null;
                return b ? { x: Math.round(b.left), y: Math.round(b.top), h: Math.round(b.height) } : null;
              };
              return {
                budget: at(budget),
                init: at(meta?.querySelector(".as-task-inits .as-task-init")),
                pipe: at(meta?.querySelector(".as-task-pipeline .as-task-pipe")),
              };
            })(),
            oldPipelineRow: el.querySelectorAll(".as-task-pipeline-row").length,
            metaHasReady: Boolean(meta && meta.querySelector(".as-task-ready")),
            metaHasWait: Boolean(meta && meta.querySelector(".as-task-wait")),
            metaHasHold: Boolean(meta && meta.querySelector(".as-task-hold")),
            metaHasTree: Boolean(meta && meta.querySelector("[data-as-qtree]")),
            metaTreeText: (meta?.querySelector("[data-as-qtree]")?.textContent || "").replace(/\s+/g, " ").trim(),
            readyText: (ready?.textContent || "").trim(),
            waitText: (wait?.textContent || "").trim(),
            holdText: (hold?.textContent || "").trim(),
            bodyOpen: body?.getAttribute("data-as-qopen") || "",
            draggable: el.classList.contains("is-draggable"),
            fold: fold ? { summary: (fold.querySelector("summary")?.textContent || "").trim(), open: fold.hasAttribute("open"), parent: fold.parentElement?.className || "" } : null,
            foldLast: Boolean(fold && body && body.lastElementChild === fold),
            foldTree: (fold?.querySelector(".as-task-more-body")?.textContent || "").replace(/\s+/g, " ").trim(),
            foldReason: (fold?.querySelector(".as-task-more-body .as-task-reason")?.textContent || "").trim(),
            note: (el.querySelector(".as-task-note")?.textContent || "").replace(/\s+/g, " ").trim(),
            glyphs: [...el.querySelectorAll(".as-task-actions [data-as-qact]")].map((b) => b.dataset.asQact),
            owner: el.getAttribute("data-as-qown") || "",
            agents: [...el.querySelectorAll(".as-task-agent[data-as-qopen]")].map((a) => a.getAttribute("data-as-qopen")),
            breakdown: [body, ...(body ? [...body.children] : [])]
              .filter(Boolean)
              .map((n) => [n.className, Math.round(n.getBoundingClientRect().height)]),
            bodyGap: body ? getComputedStyle(body).gap : "",
            // ROW 1284: where the title's box ends, where the presses begin, and how many bands the card draws. The
            // title may not reach into the actions column, and a band drawn twice is a second row nobody asked for.
            titleRight: r(titleBox?.right),
            titleTextOverflow: titleCs?.textOverflow || "",
            titleDisplay: titleCs?.display || "",
            actionsCount: actions ? [...actions.children].filter((n) => n.tagName === "BUTTON" || n.querySelector("button")).length : 0,
            actionsInHead: head ? head.querySelectorAll(".as-task-actions").length : 0,
            actionsLeft: r(actions ? actions.getBoundingClientRect().left : null),
            bands: {
              heads: el.querySelectorAll(".as-task-head").length,
              metas: el.querySelectorAll(".as-task-meta-line").length,
              facts: el.querySelectorAll(".as-task-facts").length,
              folds: el.querySelectorAll("details.as-task-more").length,
            },
          };
        });

      const wide = await row();
      note(JSON.stringify(wide));
      ok("the row is drawn", Boolean(wide));
      if (!wide) return failures;
      eq("the head carries exactly one primary state chip", wide.headStates, ["queued"]);
      ok("the head keeps the row number", wide.headId === "#1", wide.headId);
      // ROW 1284's SHAPE, in place of the checks that pinned row 978's title-own-line: the title is the head's own
      // child, it comes immediately after the status chip, and the head carries nothing else - the presses are the
      // card's own actions column. The order is read off the head's children, not off a selector.
      ok(
        "the title is on the head's first row, immediately after the status chip",
        wide.titleInHead === true &&
          wide.headOrder.length === 4 &&
          /as-task-state/.test(wide.headOrder[2] || "") &&
          /as-task-title/.test(wide.headOrder[3] || ""),
        JSON.stringify(wide.headOrder),
      );
      ok(
        "the head carries nothing else: the five presses are the card's actions column, not the head",
        wide.headChips.length === 2 &&
          /as-task-state/.test(wide.headChips[0]) &&
          /as-task-title/.test(wide.headChips[1]) &&
          wide.actionsInHead === 0 &&
          wide.actionsCount === 5,
        JSON.stringify({ headChips: wide.headChips, actionsInHead: wide.actionsInHead, actions: wide.actionsCount }),
      );
      eq("the title is 13px", wide.titleSize, "13px");
      // ROW 1284 dropped the clamp: the title is drawn whole, in as many lines as its box needs.
      ok(
        "the title is not clamped any more: no line clamp, no box ellipsis",
        (wide.titleLineClamp === "none" || wide.titleLineClamp === "") && wide.titleDisplay !== "-webkit-box",
        `${wide.titleLineClamp} / ${wide.titleDisplay}`,
      );
      ok(
        "the title wraps rather than ellipsizing on one line",
        wide.titleWhiteSpace !== "nowrap" && wide.titleTextOverflow !== "ellipsis" && wide.titleOverflow !== "hidden",
        `${wide.titleWhiteSpace} / overflow ${wide.titleOverflow} / text-overflow ${wide.titleTextOverflow}`,
      );
      eq("the rendered title is the whole title, not a truncated string", wide.titleText, LONG_TITLE);
      eq("the hover text is the whole title", wide.titleAttr, LONG_TITLE);
      ok(
        "the title wraps past one line at the 480px float, and its box holds every line",
        wide.titleLines >= 2 && wide.titleLines === Math.round(wide.titleClientH / wide.titleLineH),
        `box ${wide.titleClientH}px / line ${wide.titleLineH}px = ${wide.titleLines}`,
      );
      ok(
        "the title's text is not clipped: its scroll height fits its client height",
        wide.titleScrollH <= wide.titleClientH + 1,
        `${wide.titleScrollH} <= ${wide.titleClientH}`,
      );
      // ROW 1284: the title shares the first row with the chip and the presses instead of owning a line, so the 240px
      // reading was a different shape. What still has to hold is that the title keeps a readable column and never
      // reaches into the actions column.
      ok(
        "at the 480px float the title keeps a column of at least 180px, ending left of the presses",
        wide.titleClient >= 180 &&
          wide.titleRight !== null &&
          wide.actionsLeft !== null &&
          wide.titleRight <= wide.actionsLeft + 0.5,
        `${wide.titleClient}px client, title right ${wide.titleRight} vs actions left ${wide.actionsLeft}`,
      );
      ok("the budget does not compete with the title: it sits below the title's last line", wide.budgetTop !== null && wide.titleBottom !== null && wide.budgetTop >= wide.titleBottom - 0.5, `budget top ${wide.budgetTop} vs title bottom ${wide.titleBottom}`);
      ok("the budget has left the head and rides the meta line's chip group", wide.budgetInHead === false && wide.metaHasBudget === true && wide.budgetInChips === true, `parent ${wide.budgetParent}`);
      // QUEUE ROW 1016: the project word is off the meta row. The tree sub-row in the fold names the project, and the
      // span keeps only the landing, so the three chips share one line instead of being pushed onto a second one.
      ok("the meta line no longer says `project <name>`", wide.metaHasProject === false, wide.metaText);
      ok("the fold's tree sub-row still names the project", /tree .*agent-worktree-gui/.test(wide.foldTree), wide.foldTree);
      // QUEUE ROW 1009: the initiative and pipeline chips joined the budget on the meta row, in that order.
      ok("the meta line carries the initiative and the pipeline chip", wide.metaHasInit === true && wide.metaHasPipe === true, JSON.stringify({ init: wide.metaHasInit, pipe: wide.metaHasPipe }));
      ok(
        "…in the order budget, initiative, pipeline: left to right, top to bottom",
        Boolean(wide.metaOrder?.budget && wide.metaOrder?.init && wide.metaOrder?.pipe) &&
          wide.metaOrder.budget.x < wide.metaOrder.init.x &&
          wide.metaOrder.init.x < wide.metaOrder.pipe.x &&
          wide.metaOrder.budget.y <= wide.metaOrder.init.y + 1 &&
          wide.metaOrder.init.y <= wide.metaOrder.pipe.y + 1,
        JSON.stringify(wide.metaOrder),
      );
      ok(
        "…all THREE on ONE line: budget, initiative and pipeline share a top edge",
        Boolean(wide.metaOrder?.budget && wide.metaOrder?.init && wide.metaOrder?.pipe) &&
          Math.max(wide.metaOrder.budget.y, wide.metaOrder.init.y, wide.metaOrder.pipe.y) -
            Math.min(wide.metaOrder.budget.y, wide.metaOrder.init.y, wide.metaOrder.pipe.y) <= 1,
        JSON.stringify(wide.metaOrder),
      );
      ok(
        "…and each of the three is the same 14px pill, so the line is one 14px line",
        Boolean(wide.metaOrder?.budget && wide.metaOrder?.init && wide.metaOrder?.pipe) &&
          [wide.metaOrder.budget.h, wide.metaOrder.init.h, wide.metaOrder.pipe.h].every((h) => h === 14),
        JSON.stringify([wide.metaOrder?.budget?.h, wide.metaOrder?.init?.h, wide.metaOrder?.pipe?.h]),
      );
      ok("…and the meta row itself is that one 14px line", wide.metaH === 14, `${wide.metaH}px`);
      ok("…and the old pipeline-only row is not drawn any more", wide.oldPipelineRow === 0, `${wide.oldPipelineRow} row(s)`);
      // THE AUDIT'S SHAPE (queue rows 1002, 1016 and 1284), RE-MEASURED. Row 1290 then made the head a block whose
      // identity pieces float left, so the title's later lines use the column under them: at the 480px float the
      // audit title is 3 lines of 15.6px and the head is 47px, where row 1284's shape gave it 4 lines and 62px. What
      // does NOT move with the title is everything under the head: the 14px meta line, the 16px facts row, the 14px
      // fold, their 1px gaps and the card's padding come to 58px. So the row is its head plus 58, and each of the
      // four bands is drawn exactly once.
      ok(
        "the audit-shaped row is its head plus the 58px under it, and each of the four bands is drawn once",
        wide.rowH === Math.round(wide.headH + 58) &&
          wide.bands.heads === 1 &&
          wide.bands.metas === 1 &&
          wide.bands.facts === 1 &&
          wide.bands.folds === 1,
        `${wide.rowH}px = head ${wide.headH} + 58, bands ${JSON.stringify(wide.bands)}`,
      );
      eq("the queued reason is not a line of its own", wide.note, "");
      ok(
        "…it is the fold's first line, word for word",
        wide.foldReason.includes("the run ended interrupted with no final message"),
        wide.foldReason,
      );
      ok(
        "the fold summary is the card's LAST row and says the reason is inside",
        wide.fold?.parent === "as-task-body" && wide.foldLast === true && /(^|· )reason( ·|$)/.test(wide.fold?.summary || ""),
        `${wide.fold?.parent} / last ${wide.foldLast} / ${wide.fold?.summary}`,
      );

      // The other states keep their own chips, now on the meta line. The plain row and the finished row are the two
      // shapes the cap is known to hold for, so they stay asserted as guards: the audit-shaped row above is the one
      // the acceptance is about, and a plain row drifting over 110 would be a second, quieter regression.
      const chips = await page.evaluate(() => {
        const of = (id) => document.querySelector(`#as-queue .as-task[data-as-qrow="${id}"]`);
        const read = (el) =>
          el
            ? {
                rowH: Math.round(el.getBoundingClientRect().height),
                meta: (el.querySelector(".as-task-meta-line")?.textContent || "").replace(/\s+/g, " ").trim(),
                ready: (el.querySelector(".as-task-ready")?.textContent || "").trim(),
                budget: (el.querySelector(".as-task-budget")?.textContent || "").trim(),
                wait: (el.querySelector(".as-task-wait")?.textContent || "").trim(),
                hold: (el.querySelector(".as-task-hold")?.textContent || "").trim(),
                state: (el.querySelector(".as-task-state")?.textContent || "").trim(),
                note: (el.querySelector(".as-task-note")?.textContent || "").replace(/\s+/g, " ").trim(),
              }
            : null;
        return { two: read(of(2)), three: read(of(3)), four: read(of(4)), five: read(of(5)) };
      });
      note(JSON.stringify(chips));
      ok("a second queued row keeps its budget on the meta line and says no project word", chips.two?.budget === "budget 3600s" && !/\bproject\s/i.test(chips.two?.meta || ""), JSON.stringify(chips.two));
      ok(
        "…and its meta row reads budget, the wave chip, initiative, pipeline, in that order",
        (() => {
          // ROW 1243 put `no wave` between the budget and the initiative chip on this line, so the concatenation this
          // check used to match no longer exists. The claim is the ORDER, read by position, so the next chip to join
          // the line does not rewrite it.
          const text = (chips.two?.meta || "").replace(/\s+/g, " ");
          const at = (needle) => text.indexOf(needle);
          return (
            at("budget 3600s") >= 0 &&
            at("no wave") > at("budget 3600s") &&
            at("no initiative") > at("no wave") &&
            at("assistant decides") > at("no initiative")
          );
        })(),
        chips.two?.meta,
      );
      ok("a parked row keeps its hold chip on the meta line", chips.three?.hold === "held by #1" && !/\bproject\s/i.test(chips.three?.meta || ""), JSON.stringify(chips.three));
      ok("a parked row keeps its explanatory note on the row: only the plain queued reason moved", /^parked /.test(chips.three?.note || "") && /waiting on the DBA's verify/.test(chips.three?.note || ""), chips.three?.note);
      // ROW 1284 RE-MEASURED THE PLAIN ROW TOO. It was 90px when this shape carried a project word line; the head now
      // holds the title on one row, so the plain row is that head plus the meta line, with no fold: 89px.
      ok(
        "the plain row reads 89px: the head's own title row, then the meta line, with no fold",
        chips.five?.rowH === 89,
        `${chips.five?.rowH}px`,
      );
      ok(
        "…and the finished row is no taller than the audit-shaped row",
        Number.isFinite(chips.four?.rowH) && chips.four.rowH <= wide.rowH,
        `${chips.four?.rowH}px vs the audit row's ${wide.rowH}px`,
      );

      // THE FOLD'S OWN PRESS (queue row 1002). The disclosure now lives inside `.as-task-body`, which is the console
      // opener, so the opener has to let a summary press through: a real click opens the fold, the queue stays on
      // screen, and a second click closes it again. Without the exclusion in public/assistant.js this press would
      // leave the queue for the agent's chat and the fold would never open.
      const summary = '#as-queue .as-task[data-as-qrow="1"] details.as-task-more > summary';
      const foldOpen = () =>
        page.evaluate(() => document.querySelector('#as-queue .as-task[data-as-qrow="1"] details.as-task-more')?.hasAttribute("open") === true);
      await page.click(summary);
      const opened = await waitFor(foldOpen, { timeoutMs: 8_000, stepMs: 100, what: "the fold to open on a summary press" });
      const stayed = await page.locator("#as-queue").isVisible();
      await page.click(summary);
      const closed = await waitFor(async () => (await foldOpen()) === false, { timeoutMs: 8_000, stepMs: 100, what: "the fold to close again" });
      ok("a press on the fold summary opens the fold and keeps the queue on screen", opened === true && stayed === true, JSON.stringify({ opened, stayed }));
      ok("…and a second press closes it again", closed === true);

      // EVERY PRESS IS STILL ITS OWN JOB (queue row 1009). The two chips moved onto the meta line; the capture listeners
      // in public/assistant.js are what keep them from also firing the row body's console opener, so each is pressed
      // for real here: the pipeline chip opens its window, the initiative chip opens its tab, and neither does both.
      const pipeSel = '#as-queue .as-task[data-as-qrow="1"] [data-as-qpipe="1"]';
      await page.click(pipeSel);
      const pipeOpen = await waitFor(async () => (await page.locator("#pipew").isVisible()), {
        timeoutMs: 8_000,
        stepMs: 100,
        what: "the pipeline chip to open its window",
      });
      const queueUnderPipe = await page.locator("#as-queue").isVisible();
      ok("the pipeline chip still opens its window, and the queue stays where it was", pipeOpen === true && queueUnderPipe === true, JSON.stringify({ pipeOpen, queueUnderPipe }));
      await page.keyboard.press("Escape");
      const pipeShut = await waitFor(async () => !(await page.locator("#pipew").isVisible()), {
        timeoutMs: 8_000,
        stepMs: 100,
        what: "the pipeline window to close",
      });
      ok("…and its own Escape press shuts it again", pipeShut === true);

      // ROW 1243 put the `no wave` chip on this line ahead of the initiative chip, and that chip carries
      // `.as-task-init` too: a bare `.as-task-init` selector now presses `no wave` and the tab never opens. The press
      // is the same press - it just has to name the initiative GROUP.
      await page.click('#as-queue .as-task[data-as-qrow="1"] .as-task-inits .as-task-init');
      const initOpen = await waitFor(async () => (await page.locator("#as-initiatives").isVisible()), {
        timeoutMs: 8_000,
        stepMs: 100,
        what: "the initiative chip to open the Initiatives tab",
      });
      const queueAfterInit = await page.locator("#as-queue").isVisible();
      const pipeAfterInit = await page.locator("#pipew").isVisible();
      ok(
        "the initiative chip still opens its tab, and opens no pipeline window",
        initOpen === true && queueAfterInit === false && pipeAfterInit === false,
        JSON.stringify({ initOpen, queueAfterInit, pipeAfterInit }),
      );
      // Back to the queue for the rest of the row's presses.
      await page.click('#as-tabs [data-as-tab="assistant-1"]');
      await page.click('#as-subtabs [data-as-subtab="queue"]');
      await page.waitForSelector("#as-queue:not(.hidden)");
      await page.waitForSelector('#as-queue .as-task[data-as-qrow="2"] .as-task-title');

      // THE DRAG: a real pointer gesture on a queued card still lifts it and releases it, so the move did not put a
      // control over the gesture's start.
      const dragBox = await page.locator('#as-queue .as-task[data-as-qrow="2"] .as-task-title').boundingBox();
      await page.mouse.move(Math.round(dragBox.x + 20), Math.round(dragBox.y + 5));
      await page.mouse.down();
      await page.mouse.move(Math.round(dragBox.x + 20), Math.round(dragBox.y + 30), { steps: 5 });
      const dragging = await waitFor(
        () => page.evaluate(() => document.querySelector('#as-queue .as-task[data-as-qrow="2"]')?.classList.contains("is-dragging") === true),
        { timeoutMs: 8_000, stepMs: 100, what: "the card to enter its drag state" },
      );
      await page.mouse.up();
      const dragEnded = await waitFor(
        () => page.evaluate(() => document.querySelector('#as-queue .as-task[data-as-qrow="2"]')?.classList.contains("is-dragging") === false),
        { timeoutMs: 8_000, stepMs: 100, what: "the card to leave its drag state" },
      );
      ok("a pointer gesture on a queued card still starts the drag and releases cleanly", dragging === true && dragEnded === true, JSON.stringify({ dragging, dragEnded }));

      // The controls: the opener, the presses and the drag class are untouched by the new lines.
      ok("the whole card is still the opener, and the title sits inside it", wide.bodyOpen === "wtgui-read-queue-row-971-in-your-q-927cba" && Number.isFinite(wide.bodyOpen ? 1 : NaN), wide.bodyOpen);
      ok("a queued row still carries its drag class", wide.draggable === true);
      ok("the row keeps its owner attribution (data-as-qown and the agent's own opener)", wide.owner === "assistant-1" && wide.agents.length === 1, `${wide.owner} / ${JSON.stringify(wide.agents)}`);
      ok("the fold is still there and still closed", wide.fold?.open === false && /tree/.test(wide.fold?.summary || ""), JSON.stringify(wide.fold));
      ok("every glyph press is still on the row", ["running", "parked", "done", "delete"].every((a) => wide.glyphs.includes(a)), JSON.stringify(wide.glyphs));

      // The measured row at 480px: the audit shape, with its disclosure as the card's last row, and the plain row.
      try {
        await page.locator('#as-queue .as-task[data-as-qrow="1"]').scrollIntoViewIfNeeded();
        const auditShot = await page.locator('#as-queue .as-task[data-as-qrow="1"]').boundingBox();
        if (auditShot) {
          await page.screenshot({
            path: path.join(SHOT_DIR, "queue-title-audit-row-480.png"),
            clip: { x: auditShot.x, y: auditShot.y, width: auditShot.width, height: auditShot.height },
            timeout: 20_000,
          });
        }
        await page.screenshot({ path: path.join(SHOT_DIR, "queue-title-480.png"), timeout: 20_000 });
        const shot = await page.locator('#as-queue .as-task[data-as-qrow="5"]').boundingBox();
        if (shot) {
          await page.screenshot({
            path: path.join(SHOT_DIR, "queue-title-row-480.png"),
            clip: { x: shot.x, y: shot.y, width: shot.width, height: shot.height },
            timeout: 20_000,
          });
        }
        note(`screenshots in ${SHOT_DIR}`);
      } catch (e) {
        note(`screenshots failed: ${String((e && e.message) || e)}`);
      }

      // A real press: Done on row 1 flips its state through the route. Last, because the screenshots above want the
      // audit-shaped row still queued.
      await page.click('#as-queue .as-task[data-as-qrow="1"] [data-as-qact="done"]');
      const flipped = await waitFor(async () => {
        const q = await GET("/api/assistant/queue?assistantId=assistant-1");
        const t = (q.body?.queue?.tasks || []).find((x) => Number(x.id) === 1);
        return t && t.state === "done" ? t.state : null;
      }, { timeoutMs: 10_000, stepMs: 200, what: "row 1 to read done" });
      ok("a real press on Done still writes", flipped === "done", String(flipped));

      // A REAL PRESS ON THE TITLE, last because it leaves the queue: a pointer down and up at the title's own box,
      // and the pane must leave for the agent's chat exactly as a press on the body does. A capture listener records
      // what the press reached, so a failure says whether the title swallowed it or the opener did nothing.
      await page.evaluate(() => {
        window.__titlePress = null;
        document.getElementById("assistant").addEventListener(
          "click",
          (e) => {
            const opener = e.target.closest?.("[data-as-qopen]");
            if (opener) window.__titlePress = { thread: opener.dataset.asQopen, fromTitle: Boolean(e.target.closest(".as-task-title")) };
          },
          true,
        );
      });
      // THE PRESS IS THE LOCATOR'S, NOT A SAVED COORDINATE. The pane repaints on its own poll and again on the Done
      // write, and a repaint can move a row between the moment its box was read and the moment the mouse lands: this
      // check once pressed row 5's agent line where row 2's title had been, and reported a thread that is not the one
      // it meant to press. A Locator re-resolves by selector and scrolls at press time, the listener below says what
      // the press actually reached, and a press that reached something else is tried again on the fresh page.
      const titleSel = '#as-queue .as-task[data-as-qrow="2"] .as-task-title';
      await page.waitForSelector(titleSel);
      let pressed = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await page.evaluate(() => {
          window.__titlePress = null;
        });
        await page.locator(titleSel).click({ timeout: 10_000 }).catch(() => null);
        await page.waitForTimeout(300);
        pressed = await page.evaluate(() => window.__titlePress);
        if (pressed?.fromTitle === true && pressed?.thread === clickThread) break;
        if (!(await page.locator("#as-queue").isVisible())) break;
      }
      const left = await waitFor(async () => !(await page.locator("#as-queue").isVisible()), {
        timeoutMs: 8_000,
        stepMs: 150,
        what: "the title press to leave the queue pane",
      });
      note(`the title press reached: ${JSON.stringify(pressed)}`);
      ok("a press on the title still opens the agent: the title is the pressed element and the row's opener runs", left === true && pressed?.fromTitle === true && pressed?.thread === clickThread, JSON.stringify({ left, pressed }));

      ok("no page errors", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
      return failures;
    },
    { viewport: { width: 1440, height: 950 } },
  );
  process.exitCode = verdict ? 1 : 0;
} finally {
  if (panel) await panel.stop();
}
