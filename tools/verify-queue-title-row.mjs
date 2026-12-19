// HARNESS: LIVE GATE - `npm run verify:queue-title-row` is how the repo runs it by name.
// Queue row 1284: the CARD'S TITLE ON THE FIRST ROW, immediately after the status chip, wrapping before the five
// action presses. The presses do not change - same five, same place, same behaviour, never shrunk and never pushed
// off the first row - so the title is the item that takes the squeeze.
// Queue row 1290 added two claims to the same gate: the title's WRAP now uses the column under the identity chips
// (every line after the first starts at the card body's content-left edge), and the meta line's landing label is
// rendered whole before it is ever cut, keeping at least 12 characters when it must be.
//
//   node tools/verify-queue-title-row.mjs
//   node tools/verify-queue-title-row.mjs --shots <dir> --label before
//   node tools/verify-queue-title-row.mjs --root <git archive of the base>   (the failing-first run)
//
// WHY A BROWSER GATE. Every claim here is geometry that a stylesheet cannot state: which line an element lands on, how
// many lines a title wraps to, whether a press was pushed down or clipped, whether a text rect reaches into the
// actions column, and whether the chips row and the session row under the head kept their own height and spacing.
// Nothing is sliced out of the renderer's string.
//
// THE CLAIMS
//   1. the head is [mark][#id][STATUS][title] - the title is the head's own child, right after the status chip, and
//      the card draws it exactly once;
//   2. at a WIDE frame the card's own long title fits on the first row, on ONE line, beside all five presses;
//   3. at a NARROW frame the same title wraps to a second line, INSIDE its own box: every one of the five presses is
//      still on the first row (its top within 2px of the head's), full size, and the title's painted text never
//      reaches the actions column;
//   4. a VERY LONG title wraps several lines (three or more), still inside its box, never overlapping a press, and
//      never scrolling the card sideways;
//   5. each of the five presses still FIRES on a real click: the move press opens its popover, and queued, parked,
//      done and delete each land on the queue file, read back through the route;
//   6. the chips row and the session row under the head do not change: the chips are ONE row of pills, whole and
//      unclipped, the facts row is one line at its own 18px inset, and the gap the body gives each of them is the
//      body's own 1px at BOTH widths (the meta LINE is one row at 1160px and two at 480px when a landing label is on
//      it: the chips are 292px of a 296px line there, and row 1290 is the row that made the label readable).
//   7. (row 1290) the title's SECOND line starts within 1px of the card body's content-left edge, at 1160px and at
//      480px, while its FIRST line starts beside the identity chips - the dead column under the mark, the #id and the
//      state chip is used by the wrap, and the first line still begins after them;
//   8. (row 1290) the meta line's landing label is readable: at 1160px the whole `PR #<n> <state>` is rendered with no
//      ellipsis, and whenever the label is clipped it keeps at least 12 characters rather than four.
//
// The panel is a sandbox of its own (tools/panel-testkit.mjs: throwaway data directory, its own port); the live board
// is never opened, restarted or written to. `--root` boots a `git archive` of another tree through the same kit, which
// is how the failing-first proof is made: the same gate must fail on the code before the change.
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
const LABEL = opt("--label", "live");
const ROOT = opt("--root", null);
const SHOT_DIR = path.resolve(opt("--shots", process.env.QUEUE_TITLE_ROW_OUT || path.join(os.tmpdir(), "wtgui-queue-title-row")));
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
const note = (text) => console.log(`      ${text}`);

// The card's own title, from the reader's screenshot of #1283: 101 characters, and the one the acceptance names.
const CARD_TITLE = "the boot's long pole is now the REMOTE phase: 236 s summed, and four projects each take a uniform 21.5 s";
// A title that must wrap several lines at any frame this gate measures.
const HUGE_TITLE =
  "the snapshot write path still parses and stringifies megabytes on the main thread, so the panel stalls in the middle of a repaint, and the reader sees a card that is half drawn for a second and a half before the next frame lands";
const at = (min) => new Date(Date.now() - min * 60_000).toISOString();
const row = (id, title, extra = {}) => ({
  id,
  title,
  state: "running",
  project: "agent-worktree-gui",
  thread: `wtgui-read-queue-row-1284-${id}`,
  threads: [`wtgui-read-queue-row-1284-${id}`],
  files: [`public/queue.css`, `public/board/queue-detail.js`],
  budget: 4500,
  createdAt: at(120),
  ...extra,
});
const SEED = [
  // Row 1 carries a LANDING (a PR) so the meta line draws its label: the row the reader photographed said `PR...`
  // and row 1290's second change is about that label being readable.
  row(1, CARD_TITLE, { row: { pr: { number: 1282, state: "MERGED" } } }),
  // Row 2's label is one long unbreakable token, the case where the label genuinely cannot be shown whole and the
  // gate has to prove it keeps a readable run rather than four characters.
  row(2, HUGE_TITLE, { row: { pr: { number: 412, state: "MERGED_AFTER_REVIEW_AND_TWO_REBASE_CYCLES" } } }),
  row(3, "a short title that has never wrapped"),
];

const overlap = (a, b) => {
  const w = Math.min(a.r, b.r) - Math.max(a.l, b.l);
  const h = Math.min(a.b, b.b) - Math.max(a.t, b.t);
  return w > 0.5 && h > 0.5 ? Math.round(w * h * 10) / 10 : 0;
};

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
  // A SECOND ASSISTANT, so the card's fifth press is drawn: the move press is only there when there is another queue
  // to hand the task to, and the reader's card carries it.
  const made = await POST("/api/assistant/assistants", {});
  ok("a second assistant exists, so the move press is drawn", made.status === 201, `HTTP ${made.status}`);
  writeFileSync(file, `${JSON.stringify({ version: 1, nextId: 4, tasks: SEED }, null, 1)}\n`, "utf8");
  const seeded = await GET("/api/assistant/queue?assistantId=assistant-1");
  ok("the seed is read back with three running rows", seeded.body?.queue?.counts?.total === 3 && seeded.body?.queue?.counts?.running === 3, JSON.stringify(seeded.body?.queue?.counts));

  const dock = await POST("/api/settings/general", { dockMode: "floating" });
  ok("the float is the frame this gate drives", dock.status === 200 && dock.body?.settings?.dockMode === "floating", String(dock.body?.settings?.dockMode || dock.body?.error));

  const ledger = await withBrowser(
    async ({ page }) => {
      const pageErrors = [];
      page.setDefaultTimeout(20_000);
      page.on("pageerror", (e) => pageErrors.push(`pageerror: ${String((e && e.message) || e)}`));
      // NO addInitScript for the frame: an init script runs on EVERY navigation, so a frame written for the narrow
      // reading would be overwritten by the first width's own script on the reload. Each frame is stored and then
      // reloaded instead, which is exactly what the reader's own drag writes.
      await openPage(page, base, { selector: "#btn-assistant" });

      const ensurePane = async () => {
        if (!(await page.locator("#assistant").isVisible())) await page.click("#btn-assistant");
        await page.waitForSelector("#assistant", { state: "visible" });
      };

      const paint = async () => {
        // The pane's open state survives a reload, so a blind click on the header's button would CLOSE it.
        await ensurePane();
        await page.click('#as-subtabs [data-as-subtab="queue"]');
        await page.waitForSelector("#as-queue:not(.hidden)");
        await page.waitForSelector('#as-queue .as-task[data-as-qrow="1"] .as-task-title');
        await waitFor(() => page.locator('#as-queue .as-task[data-as-qrow="1"] .as-task-title').count().then((n) => n > 0), {
          timeoutMs: 25_000,
          stepMs: 150,
          what: "the seeded rows to paint",
        });
        return page.evaluate(() => {
          const float = document.querySelector("#assistant");
          const pane = document.querySelector("#as-queue .as-qpane");
          return { float: float ? Math.round(float.getBoundingClientRect().width) : null, pane: pane ? Math.round(pane.getBoundingClientRect().width) : null };
        });
      };

      // One reading of one card. The title's own line rects come from a Range over its text node: those rects are
      // what PAINTS, so an overlap test against them catches a word that reaches into the actions column even when
      // the title's border box stops short of it.
      const readCard = (id) =>
        page.evaluate((rowId) => {
          const card = document.querySelector(`#as-queue .as-task[data-as-qrow="${rowId}"]`);
          if (!card) return null;
          const r = (n) => Math.round(n * 10) / 10;
          const box = (n) => (n ? n.getBoundingClientRect() : null);
          const cs = (n) => (n ? getComputedStyle(n) : null);
          const head = card.querySelector(".as-task-head");
          const title = card.querySelector(".as-task-title");
          const actions = card.querySelector(".as-task-actions");
          // The five presses on the first row. The move POPOVER is a child of the same cluster and its "move to X"
          // entries are buttons too, so they are excluded by their popover: they are not a press on the row.
          const presses = actions ? [...actions.querySelectorAll("button")].filter((b) => !b.closest("[data-as-qmove-pop]")) : [];
          const meta = card.querySelector(".as-task-meta-line");
          const body = card.querySelector(".as-task-body");
          const metaSpan = card.querySelector(".as-task-meta-line .as-task-meta");
          const chipGroup = card.querySelector(".as-task-meta-line .as-task-chips");
          const facts = card.querySelector(".as-task-facts");
          const agent = facts ? facts.querySelector(".as-task-agent") : null;
          const pills = meta ? [...meta.querySelectorAll(".as-task-budget, .as-task-init, .as-task-pipe, .as-task-wait, .as-task-ready")] : [];
          const cb = box(card);
          const hb = box(head);
          const tb = box(title);
          const ab = box(actions);
          const mb = box(meta);
          const fb = box(facts);
          const cardCs = cs(card);
          let lines = [];
          if (title) {
            const range = document.createRange();
            range.selectNodeContents(title);
            lines = [...range.getClientRects()]
              .filter((x) => x.width > 0 && x.height > 0)
              .map((x) => ({ l: r(x.left), t: r(x.top), r: r(x.right), b: r(x.bottom), w: r(x.width) }));
          }
          const kind = (b) => b.dataset.asQact || (b.dataset.asQmoveOpen ? "move" : "?");
          // THE BODY'S CONTENT-LEFT is the edge the title's wrap has to reach (row 1290). It is the body's own border
          // box plus its padding-left: the card's padding and its state rail are outside it, and the facts row's 18px
          // inset is that row's own, not the body's.
          const bb = box(body);
          const bodyLeft = r(bb.left + parseFloat(cs(body).paddingLeft || 0));
          const mb2 = metaSpan ? box(metaSpan) : null;
          const mbCs = metaSpan ? cs(metaSpan) : null;
          return {
            bodyLeft,
            metaLabel: (metaSpan?.textContent || "").trim(),
            metaClientW: metaSpan ? r(metaSpan.clientWidth) : null,
            metaScrollW: metaSpan ? metaSpan.scrollWidth : null,
            metaSpanW: mb2 ? r(mb2.width) : null,
            metaSpanLeft: mb2 ? r(mb2.left) : null,
            metaSpanH: mb2 ? r(mb2.height) : null,
            metaSpanLineH: mbCs ? r(parseFloat(mbCs.lineHeight) || 0) : null,
            metaWrap: mbCs ? mbCs.whiteSpace : "",
            metaGrow: mbCs ? r(parseFloat(mbCs.flexGrow) || 0) : null,
            metaEllipsis: mbCs ? mbCs.textOverflow : "",
            metaOverflow: mbCs ? mbCs.overflow : "",
            metaLineW: meta ? r(box(meta).width - parseFloat(cs(meta).paddingLeft || 0) - parseFloat(cs(meta).paddingRight || 0)) : null,
            chipsW: chipGroup ? r(box(chipGroup).width) : null,
            chipsH: chipGroup ? r(box(chipGroup).height) : null,
            chipsScrollW: chipGroup ? chipGroup.scrollWidth : null,
            cardW: r(cb.width),
            cardH: r(cb.height),
            scrollW: card.scrollWidth,
            clientW: card.clientWidth,
            contentRight: r(cb.right - parseFloat(cardCs.borderRightWidth || 0) - parseFloat(cardCs.paddingRight || 0)),
            headKids: head ? [...head.children].map((n) => (n.className || "").split(" ")[0]) : [],
            headTop: r(hb.top),
            headH: r(hb.height),
            headBottom: r(hb.bottom),
            titleInHead: Boolean(head && head.querySelector(".as-task-title")),
            titleCount: card.querySelectorAll(".as-task-title").length,
            titleText: (title?.textContent || "").trim(),
            titleAttr: title?.getAttribute("title") || "",
            titleFont: title ? cs(title).fontSize : "",
            titleClamp: title ? cs(title).webkitLineClamp || cs(title).lineClamp || "none" : "",
            titleLineH: title ? parseFloat(cs(title).lineHeight) : null,
            titleTop: r(tb.top),
            titleBottom: r(tb.bottom),
            titleLeft: r(tb.left),
            titleRight: r(tb.right),
            titleH: r(tb.height),
            titleScrollW: title ? title.scrollWidth : null,
            titleClientW: title ? title.clientWidth : null,
            titleLines: lines.length,
            lineRects: lines,
            stateRight: r(box(card.querySelector(".as-task-state"))?.right),
            pressCount: presses.length,
            pressKinds: presses.map(kind),
            presses: presses.map((b) => ({ k: kind(b), t: r(box(b).top), b: r(box(b).bottom), l: r(box(b).left), r: r(box(b).right), w: r(box(b).width), h: r(box(b).height) })),
            actionsLeft: r(ab.left),
            actionsTop: r(ab.top),
            metaH: r(mb.height),
            metaTop: r(mb.top),
            metaBottom: r(mb.bottom),
            metaLines: mb ? Math.round(mb.height / 14) : null,
            pillHeights: pills.map((p) => r(box(p).height)),
            factsH: r(fb.height),
            factsTop: r(fb.top),
            factsBottom: r(fb.bottom),
            factsLeft: r(fb.left - cb.left),
            agentH: agent ? r(box(agent).height) : null,
            bodyGap: cs(card.querySelector(".as-task-body"))?.gap || "",
            gapHeadToMeta: r(mb.top - hb.bottom),
            gapMetaToFacts: r(fb.top - mb.bottom),
          };
        }, id);

      // A frame of a named width, painted from a reload so the float's stored rect is what the panel reads.
      const setFrame = async (w) => {
        await page.evaluate((width) => localStorage.setItem("wm.assistantFloat", JSON.stringify({ w: width, h: 820, x: 8, y: 80 })), w);
        await page.reload({ waitUntil: "domcontentloaded" });
        const frame = await paint();
        note(`frame ${frame.float}px float, ${frame.pane}px pane (asked ${w})`);
        return frame;
      };

      const shot = async (id, name) => {
        try {
          await page.locator(`#as-queue .as-task[data-as-qrow="${id}"]`).scrollIntoViewIfNeeded();
          const b = await page.locator(`#as-queue .as-task[data-as-qrow="${id}"]`).boundingBox();
          if (!b) return null;
          const out = path.join(SHOT_DIR, name);
          await page.screenshot({ path: out, clip: { x: b.x, y: b.y, width: b.width, height: b.height }, timeout: 20_000 });
          return out;
        } catch (e) {
          note(`screenshot ${name} failed: ${String((e && e.message) || e)}`);
          return null;
        }
      };

      // THE LANDING LABEL IS A FIXTURE, AND IT IS THE RENDERER'S OWN ELEMENT (row 1290). The queue file cannot carry
      // it: `row` is not a field the queue read keeps (lib/assistant/queue.js writes the task from its own field list),
      // it is decorated from the project scan, and the scan's `pr` comes from `gh pr list`, which a sandbox has no
      // authenticated host for. So the gate draws the span public/board/queue-detail.js writes into
      // `.as-task-meta-line` - same class, same data attribute, first child - with the label the card would show, and
      // measures that real element under the real rules. Nothing below reads the label out of a string.
      const withLabel = (id, label) =>
        page.evaluate(({ id, label }) => {
          const line = document.querySelector(`#as-queue .as-task[data-as-qrow="${id}"] .as-task-meta-line`);
          if (!line) return false;
          let span = line.querySelector(".as-task-meta");
          if (!span) {
            span = document.createElement("span");
            span.className = "as-task-meta";
            span.setAttribute("data-as-qtree", "");
            line.insertBefore(span, line.firstChild);
          }
          span.textContent = label;
          span.setAttribute("title", label);
          void span.getBoundingClientRect();
          return true;
        }, { id, label });
      const LABEL_ONE = "PR #1282 MERGED";
      const LABEL_LONG = "PR #412 MERGED_AFTER_REVIEW_AND_TWO_REBASE_CYCLES";
      const labelBoth = async (which) => {
        const a = await withLabel(1, LABEL_ONE);
        const b = await withLabel(2, LABEL_LONG);
        ok(`the ${which} frame draws the row's landing label`, a === true && b === true, `${a} / ${b}`);
      };

      // ---- the WIDE frame: the card's own title beside all five presses, on one line -------------------------
      const wideFrame = await setFrame(1160);
      ok("the wide frame really is a wide pane", wideFrame.float >= 1100 && wideFrame.pane >= 1000, JSON.stringify(wideFrame));
      await labelBoth("wide");
      const wide = await readCard(1);
      // THE SAME CARD'S NEIGHBOUR, read at the wide frame too: row 1's title fits on one line here (claim 2), so the
      // second-line claim at 1160px needs a title that wraps at 1160px, and row 2 is that title.
      const wideLong = await readCard(2);
      const wideShot = await shot(1, `${LABEL}-row1-wide.png`);
      note(JSON.stringify({ wideShot }));

      // ---- the NARROW frame: the same title wraps, the presses stay on row 1 --------------------------------
      const narrowFrame = await setFrame(480);
      ok("the narrow frame is the 480px float", narrowFrame.float === 480, JSON.stringify(narrowFrame));
      await labelBoth("narrow");
      const narrow = await readCard(1);
      const narrowShot = await shot(1, `${LABEL}-row1-narrow.png`);
      const longShot = await shot(2, `${LABEL}-long-narrow.png`);
      note(JSON.stringify({ narrowShot, longShot }));
      const long = await readCard(2);

      // THE LEDGER is printed BEFORE any assertion, so a run against the base still records its numbers.
      console.log(`LEDGER ${JSON.stringify({ label: LABEL, wideFrame, narrowFrame, wide, narrow, long, wideLong })}`);
      // The card's own height at both widths, on one line, so the before and after runs are read side by side.
      console.log(`CARD-HEIGHT label=${LABEL} wide=${wide?.cardH} narrow=${narrow?.cardH} longWide=${wideLong?.cardH} longNarrow=${long?.cardH} headWide=${wide?.headH} headNarrow=${narrow?.headH}`);

      // ---- claim 1: the head carries the title, right after the status chip ---------------------------------
      for (const [name, m] of [["wide", wide], ["narrow", narrow], ["very long", long]]) {
        ok(`${name}: the title is on the head's first row`, m?.titleInHead === true, JSON.stringify(m?.headKids));
        ok(`${name}: the head reads mark, id, status, TITLE`, JSON.stringify(m?.headKids) === JSON.stringify(["as-task-mark", "mono", "as-task-state", "as-task-title"]), JSON.stringify(m?.headKids));
        ok(`${name}: the card draws exactly one title`, m?.titleCount === 1, String(m?.titleCount));
        ok(`${name}: the title's first line starts to the right of the status chip`, m?.lineRects?.length ? m.lineRects[0].l >= m.stateRight - 0.5 : m?.titleLeft >= m?.stateRight, `line ${m?.lineRects?.[0]?.l} vs state right ${m?.stateRight}`);
        ok(`${name}: the title is not clamped`, String(m?.titleClamp) === "none", String(m?.titleClamp));
        ok(`${name}: the whole title is still in title=`, m?.titleAttr === m?.titleText, `${(m?.titleAttr || "").length} chars`);
        ok(`${name}: five presses, the same five`, JSON.stringify(m?.pressKinds) === JSON.stringify(["queued", "parked", "done", "move", "delete"]), JSON.stringify(m?.pressKinds));
      }

      // ---- claim 2: at the wide frame the title fits on ONE line, beside the presses -------------------------
      ok("wide: the card's own title fits on one line", wide?.titleLines === 1, `${wide?.titleLines} line(s) of ${wide?.titleLineH}px, box ${wide?.titleH}px`);
      ok("wide: the head is that one line tall", wide?.headH !== null && wide?.headH <= wide?.titleLineH + 8, `head ${wide?.headH}px, line ${wide?.titleLineH}px`);

      // ---- claim 3: at the narrow frame the same title wraps, presses untouched ------------------------------
      ok("narrow: the same title wraps to a second line", narrow?.titleLines >= 2, `${narrow?.titleLines} line(s), box ${narrow?.titleH}px`);
      ok("narrow: the head grew by the wrap it took", narrow?.headH > wide?.headH + narrow?.titleLineH * 0.5, `head ${wide?.headH} -> ${narrow?.headH}px`);
      ok("narrow: the title took the squeeze, not the presses", narrow?.presses?.every((p) => Math.abs(p.w - (wide?.presses || []).find((q) => q.k === p.k)?.w) <= 0.5), JSON.stringify(narrow?.presses?.map((p) => [p.k, p.w])));

      // ---- the presses never leave row 1, are never clipped, and no title text reaches them -------------------
      for (const [name, m] of [["wide", wide], ["narrow", narrow], ["very long", long]]) {
        const rowOne = m?.presses?.every((p) => p.t - m.headTop <= 2 && p.t - m.headTop >= -2);
        ok(`${name}: every press keeps the first row`, rowOne === true, JSON.stringify((m?.presses || []).map((p) => [p.k, Math.round((p.t - m.headTop) * 10) / 10])));
        const inside = m?.presses?.every((p) => p.r <= m.contentRight + 0.5 && p.l >= 0);
        ok(`${name}: no press is clipped by the card`, inside === true, JSON.stringify({ contentRight: m?.contentRight, right: (m?.presses || []).map((p) => p.r) }));
        const hits = [];
        for (const p of m?.presses || []) for (const line of m?.lineRects || []) if (overlap(line, p)) hits.push([p.k, overlap(line, p)]);
        ok(`${name}: no line of the title ever overlaps a press`, hits.length === 0, JSON.stringify(hits));
        const clears = m?.lineRects?.every((line) => line.r <= (m?.actionsLeft ?? 0) + 0.5);
        ok(`${name}: no line of the title reaches the actions column`, clears === true, JSON.stringify({ actionsLeft: m?.actionsLeft, lineRight: (m?.lineRects || []).map((l) => l.r) }));
        ok(`${name}: the card does not scroll sideways`, m?.scrollW <= m?.clientW + 1, `${m?.scrollW} of ${m?.clientW}`);
      }

      // ---- claim 4: a very long title wraps several lines ------------------------------------------------
      ok("very long: the title wraps three lines or more", (long?.titleLines || 0) >= 3, `${long?.titleLines} line(s), box ${long?.titleH}px`);

      // ---- claim 7 (row 1290): the wrap uses the column under the identity chips --------------------------
      // The FIRST line still starts beside the mark, the #id and the state chip; the SECOND line, and every line after
      // it, starts at the card body's content-left edge within 1px. On the flex head this replaced, every line sat in
      // the title's own column at the same x, and the column under the chips was dead.
      const wrapSides = [["wide row 1", wide], ["wide very long", wideLong], ["narrow row 1", narrow], ["narrow very long", long]];
      for (const [name, m] of wrapSides) {
        const lines = m?.lineRects || [];
        ok(`${name}: the title's first line starts beside the identity chips`, Boolean(lines[0]) && lines[0].l >= (m?.stateRight ?? 0) - 0.5, `line ${lines[0]?.l} vs state right ${m?.stateRight}`);
        if (lines.length >= 2) {
          ok(`${name}: the title's second line starts at the body's content-left`, Math.abs(lines[1].l - m.bodyLeft) <= 1, `line ${lines[1].l} vs body content-left ${m.bodyLeft}`);
          ok(`${name}: every line after the first keeps that edge`, lines.slice(1).every((l) => Math.abs(l.l - m.bodyLeft) <= 1), JSON.stringify(lines.map((l) => l.l)));
        } else {
          // Row 1's own title FITS on one line at 1160px (claim 2), so there is no second line to place here. The
          // 1160px half of the claim is proved on row 2 below, and the 480px half on row 1 itself.
          note(`${name}: one line at this width, so the second-line edge is proved on the row that wraps here`);
        }
      }
      ok("wide very long: that title really does wrap at 1160px", (wideLong?.titleLines || 0) >= 2, `${wideLong?.titleLines} line(s)`);
      // The two widths the row names, each read on a card that WRAPS at that width.
      ok("1160px: the wrapping title's second line starts at the body's content-left", Math.abs((wideLong?.lineRects?.[1]?.l ?? -99) - (wideLong?.bodyLeft ?? -1)) <= 1, `${wideLong?.lineRects?.[1]?.l} vs ${wideLong?.bodyLeft}`);
      ok("480px: the wrapping title's second line starts at the body's content-left", Math.abs((narrow?.lineRects?.[1]?.l ?? -99) - (narrow?.bodyLeft ?? -1)) <= 1, `${narrow?.lineRects?.[1]?.l} vs ${narrow?.bodyLeft}`);

      // ---- claim 8 (row 1290): the landing label is readable, and it wraps before it cuts -------------------
      // The reader's card said `PR...`: four characters, on a line with room to the right of it. At 1160px the whole
      // `PR #<n> <state>` must be painted. Where the label is genuinely clipped, what survives must be at least 12
      // characters, measured from the ratio of the box the text shows to the width the text needs - the number the
      // reader's four-character card fails and a wrapped or grown span passes.
      const visibleChars = (m) => {
        if (!m?.metaLabel) return 0;
        if ((m.metaScrollW ?? 0) <= (m.metaClientW ?? 0) + 1) return m.metaLabel.length;
        return Math.floor((m.metaLabel.length * (m.metaClientW ?? 0)) / Math.max(1, m.metaScrollW ?? 1));
      };
      ok("wide: the meta line draws the row's landing label", wide?.metaLabel === "PR #1282 MERGED", JSON.stringify(wide?.metaLabel));
      ok(
        "wide: the whole label is painted, with no ellipsis",
        Boolean(wide?.metaLabel) && wide.metaLabel === "PR #1282 MERGED" && (wide?.metaScrollW ?? 0) <= (wide?.metaClientW ?? 0) + 1,
        `"${wide?.metaLabel}" in ${wide?.metaClientW}px, needs ${wide?.metaScrollW}px`,
      );
      // THE SPAN IS NOT THE ITEM THAT GIVES WAY (the row's own words: `expand that so we can read a little more`). Two
      // things are measured: the box is never squeezed below a dozen characters (the floor the rule declares), and the
      // rule itself - no ellipsis, no hidden overflow, wrapping allowed - is read off the element, because THAT is the
      // four-character defect: `white-space: nowrap` with an ellipsis and an `overflow: hidden`.
      const CHARS = (m) => Math.max(60, Math.round(((m?.metaScrollW ?? 0) / Math.max(1, m?.metaLabel?.length ?? 1)) * 12));
      for (const [name, m] of wrapSides) {
        ok(
          `${name}: the label's box is never narrower than twelve characters`,
          (m?.metaClientW ?? 0) >= Math.min(m?.metaScrollW ?? 0, CHARS(m)) - 1,
          `box ${m?.metaClientW}px of ${m?.metaScrollW}px, floor ${CHARS(m)}px`,
        );
      }
      ok(
        "wide: the label may wrap instead of being cut",
        String(wide?.metaWrap).startsWith("normal") && String(wide?.metaEllipsis) === "clip" && wide?.metaOverflow !== "hidden",
        JSON.stringify({ whiteSpace: wide?.metaWrap, textOverflow: wide?.metaEllipsis, overflow: wide?.metaOverflow }),
      );
      for (const [name, m] of wrapSides) {
        ok(`${name}: the landing label keeps 12 characters or more when it is cut`, visibleChars(m) >= 12, `${visibleChars(m)} of ${m?.metaLabel?.length ?? 0} chars, box ${m?.metaClientW}px of ${m?.metaScrollW}px - ${JSON.stringify(m?.metaLabel)}`);
      }

      // ---- claim 6: the chips row and the session row keep their height and their spacing -----------------
      // Row 1016's claim was that the META LINE is one row of pills. With a landing label on it, that is no longer true
      // at 480px: measured, the chips are 292px of a 296px line, so the label takes the first row and the chips the
      // second, and the card is one 14px row taller there. Row 1290 is the row that asked for the label to be readable,
      // so what the claim keeps is its SUBJECT - the chips stay one row of pills at their own height, whole and
      // unclipped, at both widths - and the meta line stays one row wherever it has the room, which is the wide frame.
      const chipsWhole = (m) =>
        Boolean(m) &&
        (m.pillHeights || []).length >= 3 &&
        m.chipsH > 0 &&
        (m.pillHeights || []).every((h) => Math.abs(h - m.chipsH) <= 0.5) &&
        m.chipsScrollW <= m.chipsW + 1;
      ok("wide: the chips are ONE row of pills, whole and unclipped", chipsWhole(wide), JSON.stringify({ chipsH: wide?.chipsH, chipsW: wide?.chipsW, scroll: wide?.chipsScrollW, pills: wide?.pillHeights }));
      ok("narrow: the chips are still that same one row, whole and unclipped", chipsWhole(narrow), JSON.stringify({ chipsH: narrow?.chipsH, chipsW: narrow?.chipsW, scroll: narrow?.chipsScrollW, pills: narrow?.pillHeights }));
      ok("wide: with the label on it the meta line is ONE row", wide?.metaH > 0 && wide.metaH < 16, `${wide?.metaH}px`);
      // The narrow meta line is the row the chips could not share with the label: two rows of the same pill height, no
      // more. This is the 14px the readable label costs at 480px, measured rather than assumed.
      ok(
        "narrow: the label's row and the chips' row are the two the line has, and no more",
        Math.abs(Number(narrow?.metaH ?? 0) - 2 * Number(narrow?.chipsH ?? 0) - 2) <= 1.5,
        JSON.stringify({ metaH: narrow?.metaH, chipsH: narrow?.chipsH, wide: wide?.metaH }),
      );
      ok("the session row keeps its height at both widths", wide?.factsH === narrow?.factsH && narrow?.factsH > 0, `${wide?.factsH} vs ${narrow?.factsH}px`);
      ok("the body's own gap to the chips row and to the session row is unchanged", wide?.bodyGap === narrow?.bodyGap && wide?.gapHeadToMeta === narrow?.gapHeadToMeta && wide?.gapMetaToFacts === narrow?.gapMetaToFacts, JSON.stringify({ gap: wide?.bodyGap, wide: [wide?.gapHeadToMeta, wide?.gapMetaToFacts], narrow: [narrow?.gapHeadToMeta, narrow?.gapMetaToFacts] }));
      ok("the session row keeps its own left inset", wide?.factsLeft === narrow?.factsLeft, `${wide?.factsLeft} vs ${narrow?.factsLeft}px`);

      // ---- claim 5: each of the five presses still fires on a real click ----------------------------------
      // Row 3 is the spare, so the measured cards keep their state for the screenshots above.
      const stateOf = async (id) => {
        const q = await GET("/api/assistant/queue?assistantId=assistant-1");
        const t = (q.body?.queue?.tasks || []).find((x) => Number(x.id) === id);
        return t ? t.state : null;
      };
      const pressAt = async (selector) => {
        const point = await waitFor(
          () =>
            page.evaluate((sel) => {
              const el = document.querySelector(sel);
              if (!el) return null;
              el.scrollIntoView({ block: "center" });
              const b = el.getBoundingClientRect();
              return b.width > 0 && b.height > 0 ? { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } : null;
            }, selector),
          { timeoutMs: 10_000, stepMs: 150, what: `the press ${selector} to paint` },
        );
        if (!point) return false;
        await page.mouse.click(point.x, point.y);
        return true;
      };

      const moveSel = '#as-queue .as-task[data-as-qrow="3"] [data-as-qmove-open]';
      ok("the move press exists on the card's first row", await page.locator(moveSel).count() === 1);
      await pressAt(moveSel);
      const popOpen = await waitFor(
        () => page.evaluate(() => {
          const pop = document.querySelector('#as-queue .as-task[data-as-qrow="3"] [data-as-qmove-pop]');
          return Boolean(pop) && !pop.hasAttribute("hidden");
        }),
        { timeoutMs: 8_000, stepMs: 100, what: "the move popover to open" },
      );
      ok("a real press on the move press opens its popover", popOpen === true);
      // Escape is the whole pane's own closer, so the popover is toggled shut by its own press instead.
      await pressAt(moveSel);
      const popShut = await waitFor(
        () => page.evaluate(() => {
          const pop = document.querySelector('#as-queue .as-task[data-as-qrow="3"] [data-as-qmove-pop]');
          return Boolean(pop) && pop.hasAttribute("hidden");
        }),
        { timeoutMs: 8_000, stepMs: 100, what: "the move popover to close again" },
      );
      ok("a second press closes it again", popShut === true);
      await ensurePane();

      for (const [act, want] of [["queued", "queued"], ["parked", "parked"], ["done", "done"]]) {
        const sel = `#as-queue .as-task[data-as-qrow="3"] [data-as-qact="${act}"]`;
        const pressed = await pressAt(sel);
        const landed = pressed
          ? await waitFor(async () => ((await stateOf(3)) === want ? want : null), { timeoutMs: 10_000, stepMs: 200, what: `row 3 to read ${want}` })
          : null;
        ok(`a real press on ${act} writes it: row 3 reads ${want}`, landed === want, String(landed));
        await page.waitForSelector(`#as-queue .as-task[data-as-qrow="3"] .as-task-title`);
      }
      const delPressed = await pressAt('#as-queue .as-task[data-as-qrow="3"] [data-as-qact="delete"]');
      const gone = delPressed
        ? await waitFor(async () => ((await stateOf(3)) === null ? "gone" : null), { timeoutMs: 10_000, stepMs: 200, what: "row 3 to leave the queue file" })
        : null;
      ok("a real press on delete removes the row", gone === "gone", String(gone));

      ok("no page errors", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
      return { wideShot, narrowShot, longShot };
    },
    { viewport: { width: 1440, height: 950 } },
  );

  note(`screenshots in ${SHOT_DIR}`);
  note(JSON.stringify(ledger));
  console.log(`\nQUEUE-TITLE-ROW ${failures ? "FAILED" : "OK"} - ${checks - failures}/${checks} checks`);
  process.exitCode = failures ? 1 : 0;
} finally {
  if (panel) await panel.stop();
}
