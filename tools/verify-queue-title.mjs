// T1.1 (queue row 978): the queue row's title on its own 13px line, clamped to two lines, and a meta line that
// carries the state detail, the tree status and the budget - so the title stops competing with the chips for width.
//
//   node tools/verify-queue-title.mjs
//   node tools/verify-queue-title.mjs --shots <dir>
//
// WHY A BROWSER GATE. Every claim in this row is geometry or computed style - a clientWidth, a clamp, a row height,
// which element sits on which line - so it is measured in Chromium over the real page, never sliced out of the
// renderer's string:
//
//   1. the title is its own line: `.as-task-title` is NOT a child of `.as-task-head`, the head carries the row number
//      and exactly ONE primary state chip, and nothing else;
//   2. the title is 13px with a two-line clamp: computed font-size 13px, line-clamp 2, and its box is two lines tall
//      with the text overflowing it (a short title that happens to fit is not the claim);
//   3. at a 480px float the title's clientWidth is at least 240px, and the budget chip does not overlap it - the
//      budget sits on the meta line, below the title's last line;
//   4. the meta line carries what left the head: this row's ready chip, waiting-on chip and budget, plus the tree
//      status (the project and the PR verdict) as one labelled fact;
//   5. the row stays within 110px tall at 480px, on the AUDIT'S OWN SHAPE - the same 106-character title the 2.6.3
//      audit measured, with the run-ended note and the tree, the files and the detail folded - because that is the
//      shape the audit measured and the shape the acceptance names (queue row 1002). The plain row and the finished
//      row are asserted too, so no shape drifts over the cap on its own;
//   6. the queued row's own reason is not a line of its own: it is the fold's first line, the fold summary rides the
//      meta line and says `reason`, and a real press on that summary opens the fold instead of the console - the
//      press the disclosure's move inside the opener had to keep;
//   7. every other control the row had still works: the glyph presses (a real click on Done flips the row's state),
//      the whole-card opener on the title's own line (a plain press opens the agent's card), and the queued row keeps
//      its drag class;
//   8. screenshots at 480px: the measured row, and the pane.
//
// The panel is a sandbox of its own (tools/panel-testkit.mjs: throwaway data directory, its own port); the live board
// on 7331 is never opened, restarted or written to.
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
            metaText: (meta?.textContent || "").replace(/\s+/g, " ").trim(),
            metaHasBudget: Boolean(meta && meta.querySelector(".as-task-budget")),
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
            foldReason: (fold?.querySelector(".as-task-more-body .as-task-reason")?.textContent || "").trim(),
            note: (el.querySelector(".as-task-note")?.textContent || "").replace(/\s+/g, " ").trim(),
            glyphs: [...el.querySelectorAll(".as-task-actions [data-as-qact]")].map((b) => b.dataset.asQact),
            owner: el.getAttribute("data-as-qown") || "",
            agents: [...el.querySelectorAll(".as-task-agent[data-as-qopen]")].map((a) => a.getAttribute("data-as-qopen")),
            breakdown: [body, ...(body ? [...body.children] : [])]
              .filter(Boolean)
              .map((n) => [n.className, Math.round(n.getBoundingClientRect().height)]),
            bodyGap: body ? getComputedStyle(body).gap : "",
          };
        });

      const wide = await row();
      note(JSON.stringify(wide));
      ok("the row is drawn", Boolean(wide));
      if (!wide) return failures;
      eq("the head carries exactly one primary state chip", wide.headStates, ["queued"]);
      ok("the head keeps the row number", wide.headId === "#1", wide.headId);
      ok("the title is NOT on the head line any more", wide.titleInHead === false);
      ok("the head carries nothing but the mark, the number and that chip", wide.headChips.length === 1 && /as-task-state/.test(wide.headChips[0]), JSON.stringify(wide.headChips));
      eq("the title is 13px", wide.titleSize, "13px");
      eq("the title is clamped to two lines", String(wide.titleLineClamp), "2");
      ok("the title wraps rather than ellipsizing on one line", wide.titleWhiteSpace !== "nowrap" && wide.titleOverflow === "hidden", `${wide.titleWhiteSpace} / ${wide.titleOverflow}`);
      eq("the rendered title is the whole title, not a truncated string", wide.titleText, LONG_TITLE);
      eq("the hover text is the whole title", wide.titleAttr, LONG_TITLE);
      ok("two lines are visible", wide.titleLines === 2, `box ${wide.titleClientH}px / line ${wide.titleLineH}px = ${wide.titleLines}`);
      ok("the text really overflows the clamp, so the two lines are doing work", wide.titleScrollH > wide.titleClientH + 1, `${wide.titleScrollH} > ${wide.titleClientH}`);
      ok("at the 480px float the title gets at least 240px", wide.titleClient >= 240, `${wide.titleClient}px`);
      ok("the budget does not compete with the title: it sits below the title's last line", wide.budgetTop !== null && wide.titleBottom !== null && wide.budgetTop >= wide.titleBottom - 0.5, `budget top ${wide.budgetTop} vs title bottom ${wide.titleBottom}`);
      ok("the budget has left the head", wide.budgetInHead === false && wide.metaHasBudget === true, `parent ${wide.budgetParent}`);
      ok("the meta line carries the tree status: the project and its PR", wide.metaHasTree && /project agent-worktree-gui/.test(wide.metaTreeText), wide.metaTreeText);
      // THE AUDIT'S SHAPE, ASSERTED (queue row 1002). This row IS the 2.6.3 audit's row: the 106-character title, the
      // run-ended note, the budget, the PR and the folded tree, files and detail. Line 288 used to only PRINT its
      // height and assert the plain row instead, which is how 140px passed a gate about 110px. The note is not a line
      // of its own any more: it is the fold's first line, and the summary says `reason`, so the reader still knows it
      // is there without spending 16px on every queued row.
      ok("the audit-shaped row (title, note, budget, PR, tree, files, detail) stays within 110px tall", wide.rowH <= 110, `${wide.rowH}px`);
      eq("the queued reason is not a line of its own", wide.note, "");
      ok(
        "…it is the fold's first line, word for word",
        wide.foldReason.includes("the run ended interrupted with no final message"),
        wide.foldReason,
      );
      ok("the fold summary rides the meta line and says the reason is inside", wide.fold?.parent === "as-task-meta-line" && /(^|· )reason( ·|$)/.test(wide.fold?.summary || ""), `${wide.fold?.parent} / ${wide.fold?.summary}`);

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
      ok("a second queued row keeps its budget and its tree status on the meta line", chips.two?.budget === "budget 3600s" && /project agent-worktree-gui/.test(chips.two?.meta || ""), JSON.stringify(chips.two));
      ok("a parked row keeps its hold chip and its tree status on the meta line", chips.three?.hold === "held by #1" && /project agent-worktree-gui/.test(chips.three?.meta || ""), JSON.stringify(chips.three));
      ok("a parked row keeps its explanatory note on the row: only the plain queued reason moved", /^parked /.test(chips.three?.note || "") && /waiting on the DBA's verify/.test(chips.three?.note || ""), chips.three?.note);
      ok("the plain row stays within 110px tall", chips.five?.rowH <= 110, `${chips.five?.rowH}px`);
      ok("…and the finished row stays within it too", chips.four?.rowH <= 110, `${chips.four?.rowH}px`);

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

      // The controls: the opener, the presses and the drag class are untouched by the new lines.
      ok("the whole card is still the opener, and the title sits inside it", wide.bodyOpen === "wtgui-read-queue-row-971-in-your-q-927cba" && Number.isFinite(wide.bodyOpen ? 1 : NaN), wide.bodyOpen);
      ok("a queued row still carries its drag class", wide.draggable === true);
      ok("the row keeps its owner attribution (data-as-qown and the agent's own opener)", wide.owner === "assistant-1" && wide.agents.length === 1, `${wide.owner} / ${JSON.stringify(wide.agents)}`);
      ok("the fold is still there and still closed", wide.fold?.open === false && /tree/.test(wide.fold?.summary || ""), JSON.stringify(wide.fold));
      ok("every glyph press is still on the row", ["running", "parked", "done", "delete"].every((a) => wide.glyphs.includes(a)), JSON.stringify(wide.glyphs));

      // A real press: Done on row 1 flips its state through the route.
      await page.click('#as-queue .as-task[data-as-qrow="1"] [data-as-qact="done"]');
      const flipped = await waitFor(async () => {
        const q = await GET("/api/assistant/queue?assistantId=assistant-1");
        const t = (q.body?.queue?.tasks || []).find((x) => Number(x.id) === 1);
        return t && t.state === "done" ? t.state : null;
      }, { timeoutMs: 10_000, stepMs: 200, what: "row 1 to read done" });
      ok("a real press on Done still writes", flipped === "done", String(flipped));

      // Screenshots first, while the queue is on screen: the pane at the measured width, and the measured row.
      try {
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
      const titleBox = await page.locator('#as-queue .as-task[data-as-qrow="2"] .as-task-title').boundingBox();
      if (titleBox) await page.mouse.click(Math.round(titleBox.x + titleBox.width / 2), Math.round(titleBox.y + titleBox.height / 2));
      const left = await waitFor(async () => !(await page.locator("#as-queue").isVisible()), {
        timeoutMs: 8_000,
        stepMs: 150,
        what: "the title press to leave the queue pane",
      });
      const pressed = await page.evaluate(() => window.__titlePress);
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
