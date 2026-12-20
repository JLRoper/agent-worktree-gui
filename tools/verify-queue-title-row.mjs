// HARNESS: LIVE GATE - `npm run verify:queue-title-row` is how the repo runs it by name.
// Queue row 1284 put the card's TITLE ON THE FIRST ROW, immediately after the status chip: the five action presses do
// not change - same five, same place, same behaviour, never shrunk and never pushed off the first row - so the title is
// the item that takes the squeeze.
// Queue row 1290 made the title WRAP into the column under the identity chips (the head became a block whose identity
// pieces floated left) and made the meta line's landing label readable. QUEUE ROW 1302 REPLACED THAT WRAP BY NAME: the
// reader's ask is that the title must NOT run onto a second line. It ends on the FIRST line with an ellipsis, the whole
// title is on hover, and the amount shown before the ellipsis grows and shrinks with the card's width.
//
//   node tools/verify-queue-title-row.mjs
//   node tools/verify-queue-title-row.mjs --shots <dir> --label before
//   node tools/verify-queue-title-row.mjs --root <git archive of the base>   (the failing-first run)
//
// WHY A BROWSER GATE. Every claim here is geometry that a stylesheet cannot state: which line an element lands on, how
// many lines a title paints, whether a press was pushed down or clipped, whether a text rect reaches into the actions
// column, how many characters a clipped title actually draws before its ellipsis, and whether the chips row and the
// session row under the head kept their own height and spacing. Nothing is sliced out of the renderer's string.
//
// THE CLAIMS
//   1. the head is [mark][#id][STATUS][title] - the title is the head's own child, right after the status chip, and the
//      card draws it exactly once; the whole title is on the element's own `title=` AND on `aria-label=`, the same text
//      both times, so hover and a screen reader both get it whole;
//   2. the title occupies exactly ONE line at every frame this gate paints (1160px, 760px and 480px), and it is not
//      line-clamped: the one line is cut by `text-overflow: ellipsis`, never by a clamp hiding later lines;
//   3. where the title does not fit, the ellipsis is really drawn: its text is wider than its box, `white-space` is
//      `nowrap`, `overflow` is `hidden` and `text-overflow` is `ellipsis`;
//   4. the same card shows MORE characters before the ellipsis as the frame widens - the count is measured by fitting
//      the title's own text into its own box with the element's own font, at three widths, and must strictly grow;
//   5. a SHORT title that fits draws NO ellipsis and no clipping: its text is no wider than its box;
//   6. the five action presses never move and never shrink: each sits on the head's own row (0px from its top), keeps
//      at least its own 21px minimum width at 480px, is never clipped by the card, and no painted title text overlaps
//      one. The title's box takes the head's remaining width, up to the actions column, at every frame;
//   7. the chips row and the session row under the head do not change: the chips are ONE row of pills, whole and
//      unclipped, the facts row is one line at its own 18px inset, and the gap the body gives each of them is the
//      body's own 1px at BOTH widths (the meta LINE is one row at 1160px and two at 480px when a landing label is on
//      it: the chips are 292px of a 296px line there, and row 1290 is the row that made the label readable);
//   8. the meta line's landing label is readable: at 1160px the whole `PR #<n> <state>` is rendered with no ellipsis,
//      and whenever the label is clipped it keeps at least 12 characters rather than four;
//   9. each of the five presses still FIRES on a real click: the move press opens its popover, and queued, parked, done
//      and delete each land on the queue file, read back through the route.
//   10. (ROW 1301, ADDED) the task's PRICE TOTAL is the meta line's FIRST chip, at 1160px and at 480px, on the same row
//      as the run budget and left of it, and it is NOT drawn in the facts block under the session rows any more. Its
//      COLOUR carries the price warning: green under half the card's limit, amber from half up to it, red at or over
//      it, read off the computed style of a chip the renderer drew for a task whose sessions really are priced (a stubbed
//      GET /api/jobs, because the sandbox's own store holds no runs). A card with nothing priced still draws NO chip.
//
//   11. (ROW 1322, ADDED) the price limit is a SETTING: the sandbox serves the default ten dollars and the Cards tab has the
//      control; SAVING five dollars turns the $4.20 chip AMBER and the $7.50 chip RED (a renderer reading a constant cannot
//      do that, so this claim fails BY NAME on it); ZERO and an EMPTY value are NO limit, and every priced card is then
//      drawn NEUTRAL - neither the red of a breach nor the green of a safe one - with a hover that says nothing is
//      limited, while a card with nothing priced still draws nothing at all; and ten restored gives row 1301's four bands
//      back. The default half is measured BEFORE anything is saved, so "behaviour is unchanged until someone sets it" is a
//      reading of the same cards, not a promise.
//   12. (ROW 1322, ADDED) the setting moves a COLOUR, never a box: the card's height at 1160px and at 480px is the height
//      row 1301 measured (92.1 and 156.3 priced; 92.4 and 156.6 with nothing priced), and the neutral chip is the same
//      pill as the graded ones.
//
// ROW 1301 ADDED CLAIM 10 AND CHANGED NOTHING ELSE. Every check above it is kept as row 1302 left it, measured on the
// same three cards, which carry no priced session - so the chip row they describe is the row they described before.
//
// WHICH CHECKS ROW 1302 REWROTE, and which it kept. REWRITTEN: claim 3 ("narrow: the same title wraps to a second
// line" and "the head grew by the wrap it took"), claim 4 ("a very long title wraps three lines or more") and claim 7
// (the title's second line starts at the body's content-left, at 1160px and at 480px) - the wrap is gone, so each of
// those became the one-line, ellipsis and visible-run claims above rather than being left in place or silently
// dropped. KEPT unchanged in subject: claim 1 (the head's four children, one title, the whole title in title=), claim
// 2 (the title fits on one line at the wide frame), claim 6 (the presses' place and size), claim 7's chips and session
// rows (the meta line and the 18px inset), claim 8 (the landing label) and claim 9 (each press fires).
//
// The panel is a sandbox of its own (tools/panel-testkit.mjs: throwaway data directory, its own port); the live board
// is never opened, restarted or written to. `--root` boots a `git archive` of another tree through the same kit, which
// is how the failing-first proof is made: this gate, as row 1302 rewrote it, must FAIL BY NAME on the code that still
// wraps the title onto a second line.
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

// The card's own title, from the reader's screenshot of #1283: 104 characters, and the one the acceptance names. It
// FITS on one line at 1160px and is cut at 480px, which is the pair the reader asked to see photographed.
const CARD_TITLE = "the boot's long pole is now the REMOTE phase: 236 s summed, and four projects each take a uniform 21.5 s";
// A title that cannot fit on one line at ANY frame this gate measures, so the ellipsis and the count of characters it
// leaves are measurable at all three widths on the same card.
const HUGE_TITLE =
  "the snapshot write path still parses and stringifies megabytes on the main thread, so the panel stalls in the middle of a repaint, and the reader sees a card that is half drawn for a second and a half before the next frame lands";
// A title that fits at both widths: it must draw no ellipsis and no clipping.
const SHORT_TITLE = "a short title that never wraps";
const at = (min) => new Date(Date.now() - min * 60_000).toISOString();
// THE PRICE CARDS' NUMBERS (queue row 1301). The limit the gate measures against is the card's own
// TASK_PRICE_LIMIT_USD (public/board/queue-row.js, $10), and the four sums below sit in the four places the chip's
// colour is decided: under half (green), over half and under the limit (amber), EXACTLY the limit (red, never amber),
// and over it (red). Each sum is one priced session on the row's own thread, so the card computes nothing.
const PRICED_LIMIT_USD = 10;
const PRICED_USD = { 4: 4.2, 5: 7.5, 6: 10, 7: 12.5 };
const PRICED_BAND = { 4: "under", 5: "close", 6: "over", 7: "over" };
const PRICED_THREAD = (id) => `wtgui-read-queue-row-1301-priced-${id}`;
// The three faces, read off public/queue.css and the palette it borrows (public/blocks.css): ink, fill, border.
const BAND_INK = {
  under: { color: "rgb(126, 231, 135)", background: "rgb(18, 38, 26)", border: "rgb(31, 74, 42)" },
  close: { color: "rgb(240, 198, 116)", background: "rgb(42, 35, 18)", border: "rgb(77, 61, 18)" },
  over: { color: "rgb(255, 156, 148)", background: "rgb(42, 22, 24)", border: "rgb(87, 38, 42)" },
};
// THE FOURTH FACE (queue row 1322): NO limit is a STATE, not a missing colour. A limit of 0 or empty means nothing is
// limited, and the chip is drawn in the panel's own neutral tokens - `--dim` ink on `--panel-2`, a `--line` border - so
// it can be neither the red of a breach nor the green (or amber) of a graded one. The computed values are the palette's,
// read through the browser rather than restated from the sheet.
// The three values below are `--dim`, `--panel-2` and `--line` AS THIS PAGE RESOLVES THEM: the contrast control rewrites
// `--panel-2` and `--line` at boot (public/app.js CONTRAST_*), so the tokens are read through the browser here rather
// than restated from public/base.css, and the sandbox's default contrast is the one these were measured at.
const UNLIMITED_INK = { color: "rgb(154, 164, 178)", background: "rgb(29, 35, 43)", border: "rgb(33, 39, 48)" };
// THE CARD'S HEIGHT, AS ROW 1301 MEASURED IT (docs/reports/queue-price-total-first-chip.html): the same seed, the same
// two frames, before and after the tally moved onto the meta line. A SETTING THAT CHANGES A COLOUR MUST NOT MOVE A BOX,
// so these are pinned here: a card that changes size is then a red check rather than a drift nobody sees.
const ROW_1301_HEIGHTS = { pricedWide: 92.1, pricedNarrow: 156.3, plainWide: 92.4, plainNarrow: 156.6 };
const HEIGHT_TOL = 0.6;
// THE RECORDS THE STUB SERVES: GET /api/jobs' own shape, one done turn per priced thread.
const PRICED_JOBS = Object.entries(PRICED_USD).map(([id, usd]) => ({
  id: `priced-${id}`,
  thread: PRICED_THREAD(id),
  status: "done",
  startedAt: at(40),
  endedAt: at(12),
  durationMs: 28 * 60_000,
  stats: { cost_usd: usd, cost_estimated: false, cost_note: "priced from the record", input_tokens: 1200, output_tokens: 140, cache_read_tokens: 0 },
}));
const row = (id, title, extra = {}) => ({
  id,
  title,
  state: "running",
  project: "agent-worktree-gui",
  thread: `wtgui-read-queue-row-1302-${id}`,
  threads: [`wtgui-read-queue-row-1302-${id}`],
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
  // gate has to prove it keeps a readable run rather than four characters. Its TITLE is the very long one, so the
  // same card can be read at three widths for the ellipsis and the characters it leaves.
  row(2, HUGE_TITLE, { row: { pr: { number: 412, state: "MERGED_AFTER_REVIEW_AND_TWO_REBASE_CYCLES" } } }),
  row(3, SHORT_TITLE),
  // THE PRICE CARDS (queue row 1301). Four tasks whose ONE session is priced, one per band the chip's colour is judged
  // into, so the position and the colour are read off a card the renderer really drew rather than off a string. Their
  // threads are the keys of the /api/jobs stub below: the total is the SUM OF THE RECORDS, never a rate computed here.
  // `budget: 4500` rides on every row, so the total has the run budget beside it to be FIRST of.
  row(4, "the sales territory plan drag is wired", { threads: [PRICED_THREAD(4)], thread: PRICED_THREAD(4) }),
  row(5, "the territory planner reads its lanes", { threads: [PRICED_THREAD(5)], thread: PRICED_THREAD(5) }),
  row(6, "the lane strip stripes a bare note", { threads: [PRICED_THREAD(6)], thread: PRICED_THREAD(6) }),
  row(7, "the panel boot names its build", { threads: [PRICED_THREAD(7)], thread: PRICED_THREAD(7) }),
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
  ok("the seed is read back with its seven running rows", seeded.body?.queue?.counts?.total === 7 && seeded.body?.queue?.counts?.running === 7, JSON.stringify(seeded.body?.queue?.counts));

  const dock = await POST("/api/settings/general", { dockMode: "floating" });
  ok("the float is the frame this gate drives", dock.status === 200 && dock.body?.settings?.dockMode === "floating", String(dock.body?.settings?.dockMode || dock.body?.error));

  const ledger = await withBrowser(
    async ({ page }) => {
      const pageErrors = [];
      page.setDefaultTimeout(20_000);
      page.on("pageerror", (e) => pageErrors.push(`pageerror: ${String((e && e.message) || e)}`));
      // THE PRICED RECORDS (queue row 1301). The sandbox's own job store holds no runs, so a tally - which is the sum
      // of its sessions' own records and never a price computed on the page - would draw NOTHING on every card and the
      // position and colour claims would have nothing to measure. The stub answers GET /api/jobs with the four records
      // above, shaped exactly as the route serves them; every other request falls through to the panel. A card whose
      // thread is not in the stub (rows 1 to 3) still draws no total, which is the "nothing priced draws nothing" case.
      await page.route("**/api/jobs", (route) => route.fulfill({ json: { jobs: PRICED_JOBS } }));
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
      // what PAINTS, so the one-line claim is read off the paint, not off the box's style.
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
          // THE TASK'S PRICE TOTAL (queue row 1301), and the run budget it is read before: the two chips the position claim
          // is about, plus the whole chip row in painted order, which is what the ledger quotes before and after.
          const tally = card.querySelector(".as-task-tally");
          const budget = meta ? meta.querySelector(".as-task-budget") : null;
          const chipOrder = meta
            ? [...meta.querySelectorAll(".as-task-tally, .as-task-budget, .as-task-wait, .as-task-ready, .as-task-init, .as-task-pipe")]
                .sort((a, b) => box(a).left - box(b).left || box(a).top - box(b).top)
                .map((n) => ({ t: (n.textContent || "").trim(), l: r(box(n).left), top: r(box(n).top) }))
            : [];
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
          // A LINE IS A DISTINCT TOP EDGE, not a rect. Range rects ignore `text-overflow: ellipsis`, so a clipped title
          // reports its untruncated geometry as one or two rects on the SAME line (the visible run plus the cut
          // remainder). Counting distinct tops is what counts painted lines, and the box's own height is the second
          // reading of the same claim.
          const tops = [...new Set(lines.map((x) => Math.round(x.t)))];
          // HOW MANY CHARACTERS THE TITLE ACTUALLY DRAWS before its ellipsis (queue row 1302). A clipped title's
          // visible run is measured by fitting its OWN text into its OWN box with its OWN font: the longest prefix that
          // still leaves room for the ellipsis glyph. A title that fits returns the whole string. That is a count of the
          // characters painted, not a ratio of widths, which is what the acceptance asks for at three widths.
          const visibleChars = () => {
            if (!title) return 0;
            const text = title.textContent || "";
            if (title.scrollWidth <= title.clientWidth + 1) return text.length;
            const ctx = document.createElement("canvas").getContext("2d");
            if (!ctx) return 0;
            const tcs = cs(title);
            ctx.font = `${tcs.fontStyle} ${tcs.fontWeight} ${tcs.fontSize} ${tcs.fontFamily}`;
            const avail = title.clientWidth;
            const ell = "\u2026";
            let n = 0;
            for (let i = 1; i <= text.length; i += 1) {
              if (ctx.measureText(text.slice(0, i) + ell).width <= avail) n = i;
              else break;
            }
            return n;
          };
          const kind = (b) => b.dataset.asQact || (b.dataset.asQmoveOpen ? "move" : "?");
          // THE BODY'S CONTENT-LEFT is the edge row 1290's wrap used to reach (row 1302 keeps the reading for the
          // record). It is the body's own border box plus its padding-left: the card's padding and its state rail are
          // outside it, and the facts row's 18px inset is that row's own, not the body's.
          const bb = box(body);
          const bodyLeft = r(bb.left + parseFloat(cs(body).paddingLeft || 0));
          const mb2 = metaSpan ? box(metaSpan) : null;
          const mbCs = metaSpan ? cs(metaSpan) : null;
          const titleCs = title ? cs(title) : null;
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
            ariaLabel: title?.getAttribute("aria-label") || "",
            titleFont: title ? cs(title).fontSize : "",
            titleClamp: title ? cs(title).webkitLineClamp || cs(title).lineClamp || "none" : "",
            titleLineH: title ? parseFloat(cs(title).lineHeight) : null,
            titleWrap: titleCs ? titleCs.whiteSpace : "",
            titleOverflow: titleCs ? titleCs.overflow : "",
            titleTextOverflow: titleCs ? titleCs.textOverflow : "",
            titleFlex: titleCs ? `${titleCs.flexGrow} ${titleCs.flexShrink} ${titleCs.flexBasis}` : "",
            titleMinW: titleCs ? titleCs.minWidth : "",
            titleTop: r(tb.top),
            titleBottom: r(tb.bottom),
            titleLeft: r(tb.left),
            titleRight: r(tb.right),
            titleH: r(tb.height),
            titleScrollW: title ? title.scrollWidth : null,
            titleClientW: title ? title.clientWidth : null,
            titleVisibleChars: visibleChars(),
            titleLen: (title?.textContent || "").trim().length,
            titleLines: tops.length,
            titleLineTops: tops,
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
            chipOrder,
            tallyText: (tally?.textContent || "").trim(),
            tallyClass: tally ? String(tally.className || "") : "",
            tallyState: tally ? tally.getAttribute("data-as-qtally-state") || "" : "",
            tallyMoney: tally ? tally.getAttribute("data-as-qtally") || "" : "",
            tallyTitle: tally ? tally.getAttribute("title") || "" : "",
            tallyColor: tally ? cs(tally).color : "",
            tallyBg: tally ? cs(tally).backgroundColor : "",
            tallyBorder: tally ? cs(tally).borderTopColor : "",
            tallyRadius: tally ? cs(tally).borderTopLeftRadius : "",
            tallyH: tally ? r(box(tally).height) : null,
            tallyW: tally ? r(box(tally).width) : null,
            tallyLeft: tally ? r(box(tally).left) : null,
            tallyTop: tally ? r(box(tally).top) : null,
            tallyBottom: tally ? r(box(tally).bottom) : null,
            tallyOnMeta: Boolean(tally && meta && meta.contains(tally)),
            tallyInFacts: Boolean(tally && facts && facts.contains(tally)),
            tallyFirst: Boolean(tally && meta && [...meta.querySelectorAll(".as-task-tally, .as-task-budget, .as-task-wait, .as-task-ready, .as-task-init, .as-task-pipe")][0] === tally),
            metaContentLeft: meta ? r(box(meta).left + parseFloat(cs(meta).paddingLeft || 0)) : null,
            tallyCount: card.querySelectorAll(".as-task-tally").length,
            budgetText: budget ? (budget.textContent || "").trim() : "",
            budgetLeft: budget ? r(box(budget).left) : null,
            budgetTop: budget ? r(box(budget).top) : null,
            budgetH: budget ? r(box(budget).height) : null,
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
      // THE SAME CARD'S NEIGHBOUR, read at the wide frame too: its title is the very long one, so the ellipsis and the
      // characters it leaves are measurable here as well as at the narrower frames.
      const wideLong = await readCard(2);
      const wideShort = await readCard(3);
      const wideShot = await shot(1, `${LABEL}-row1-wide.png`);
      const wideLongShot = await shot(2, `${LABEL}-long-wide.png`);
      const wideShortShot = await shot(3, `${LABEL}-short-wide.png`);
      // THE PRICE CARDS AT 1160px (queue row 1301): one per band, read off the painted chip.
      const priceWide = { 4: await readCard(4), 5: await readCard(5), 6: await readCard(6), 7: await readCard(7) };
      const priceShots = {};
      for (const id of [4, 5, 6, 7]) priceShots[id] = await shot(id, `${LABEL}-price-${PRICED_BAND[id]}-wide.png`);
      note(JSON.stringify({ priceShots }));
      note(JSON.stringify({ wideShot, wideLongShot, wideShortShot }));

      // ---- the MIDDLE frame: the same card, more characters than at 480px and fewer than at 1160px ----------
      const midFrame = await setFrame(760);
      await labelBoth("middle");
      const midLong = await readCard(2);
      const midLongShot = await shot(2, `${LABEL}-long-mid.png`);

      // ---- the NARROW frame: the same title is cut, the presses stay on row 1 -------------------------------
      const narrowFrame = await setFrame(480);
      ok("the narrow frame is the 480px float", narrowFrame.float === 480, JSON.stringify(narrowFrame));
      await labelBoth("narrow");
      const narrow = await readCard(1);
      const narrowShot = await shot(1, `${LABEL}-row1-narrow.png`);
      const longShot = await shot(2, `${LABEL}-long-narrow.png`);
      const narrowShortShot = await shot(3, `${LABEL}-short-narrow.png`);
      // THE SAME PRICE CARD AT 480px: the total is still the line's first chip, and the chip row is not clipped.
      const priceNarrow = await readCard(4);
      const priceNarrowOver = await readCard(7);
      const priceNarrowShot = await shot(4, `${LABEL}-price-first-chip-narrow.png`);
      note(JSON.stringify({ midLongShot, narrowShot, longShot, narrowShortShot }));
      const long = await readCard(2);
      const narrowShort = await readCard(3);

      // THE LEDGER is printed BEFORE any assertion, so a run against the base still records its numbers.
      console.log(`LEDGER ${JSON.stringify({ label: LABEL, wideFrame, midFrame, narrowFrame, wide, midLong, narrow, long, wideLong, narrowShort, wideShort })}`);
      // The card's own height at every width, on one line, so the before and after runs are read side by side. `wide` and
      // `narrow` are ROW 1 (the card the acceptance photographs at the two widths the row names); `long*` is ROW 2, the
      // same card at all three widths, whose visible run is quoted below.
      console.log(
        `CARD-HEIGHT label=${LABEL} row1Wide1160=${wide?.cardH} row1Narrow480=${narrow?.cardH} longWide1160=${wideLong?.cardH} longMid760=${midLong?.cardH} longNarrow480=${long?.cardH} pricedWide1160=${priceWide[4]?.cardH} pricedNarrow480=${priceNarrow?.cardH} headWide=${wide?.headH} headNarrow=${narrow?.headH}`,
      );
      // THE SAME CARD'S VISIBLE RUN AT THREE WIDTHS (queue row 1302): characters drawn before the ellipsis, and the
      // whole string where it fits. Printed before any assertion so the number is on the record either way.
      console.log(
        `VISIBLE-CHARS label=${LABEL} title=${long?.titleLen} chars narrow480=${long?.titleVisibleChars} middle760=${midLong?.titleVisibleChars} wide1160=${wideLong?.titleVisibleChars}`,
      );
      // THE META LINE'S CHIPS, LEFT TO RIGHT, on the card whose sessions are priced (queue row 1301): the line the reader
      // asked to lead with the total, quoted at both widths so the before and after runs read side by side.
      console.log(`META-CHIPS label=${LABEL} wide=[${(priceWide[4]?.chipOrder || []).map((c) => c.t).join(" | ")}] narrow=[${(priceNarrow?.chipOrder || []).map((c) => c.t).join(" | ")}]`);
      // THE TOTAL'S OWN FIGURES, ONE PER BAND: the money the chip prints, the class the band gave it, and the colour the
      // browser painted it. Printed before any assertion so a run against the base records its numbers too.
      console.log(
        `PRICE-CHIPS label=${LABEL} limit=$${PRICED_LIMIT_USD} ` +
          [4, 5, 6, 7]
            .map((id) => {
              const c = priceWide[id];
              return `${id}="${c?.tallyText || "none"}" class=${JSON.stringify(c?.tallyClass || "")} ink=${c?.tallyColor || "none"}/fill=${c?.tallyBg || "none"}`;
            })
            .join(" "),
      );

      // ---- claim 1: the head carries the title, right after the status chip ---------------------------------
      for (const [name, m] of [["wide", wide], ["narrow", narrow], ["very long", long], ["short", narrowShort]]) {
        ok(`${name}: the title is on the head's first row`, m?.titleInHead === true, JSON.stringify(m?.headKids));
        ok(`${name}: the head reads mark, id, status, TITLE`, JSON.stringify(m?.headKids) === JSON.stringify(["as-task-mark", "mono", "as-task-state", "as-task-title"]), JSON.stringify(m?.headKids));
        ok(`${name}: the card draws exactly one title`, m?.titleCount === 1, String(m?.titleCount));
        ok(`${name}: the title's first line starts to the right of the status chip`, m?.titleLeft >= m?.stateRight - 0.5, `box left ${m?.titleLeft} vs state right ${m?.stateRight}`);
        ok(`${name}: the title is not line-clamped`, String(m?.titleClamp) === "none", String(m?.titleClamp));
        ok(`${name}: the whole title is still in title=`, m?.titleAttr === m?.titleText, `${(m?.titleAttr || "").length} chars`);
        ok(`${name}: aria-label= carries the same whole title`, Boolean(m?.ariaLabel) && m?.ariaLabel === m?.titleAttr && m?.ariaLabel === m?.titleText, `${(m?.ariaLabel || "").length} chars`);
        ok(`${name}: five presses, the same five`, JSON.stringify(m?.pressKinds) === JSON.stringify(["queued", "parked", "done", "move", "delete"]), JSON.stringify(m?.pressKinds));
      }
      ok("wide: the hover and the screen reader both carry the card's own full title", wide?.titleAttr === CARD_TITLE && wide?.ariaLabel === CARD_TITLE, `${wide?.titleAttr?.length} / ${wide?.ariaLabel?.length} chars`);

      // ---- claim 2: the title occupies exactly ONE line at every frame --------------------------------------
      // ROW 1302 REWROTE ROW 1290's WRAP CLAIMS IN THIS BLOCK. Row 1290 asserted that the title's second line started
      // at the body's content-left edge and that a very long title took three lines or more; the reader's ask removed
      // the second line, so the claim that replaces both is this one-line claim, read off the painted text rects.
      for (const [name, m] of [["wide 1160", wideLong], ["middle 760", midLong], ["narrow 480", long], ["wide row 1", wide], ["narrow row 1", narrow], ["short wide", wideShort], ["short narrow", narrowShort]]) {
        ok(
          `${name}: the title paints ONE line`,
          m?.titleLines === 1 && Math.abs(Number(m?.titleH) - Number(m?.titleLineH)) <= 1,
          `${m?.titleLines} line top(s) ${JSON.stringify(m?.titleLineTops)}, box ${m?.titleH}px of a ${m?.titleLineH}px line`,
        );
      }
      ok("wide: the head is that one line tall", wide?.headH !== null && wide?.headH <= wide?.titleLineH + 8, `head ${wide?.headH}px, line ${wide?.titleLineH}px`);
      // ROW 1302 REWROTE ROW 1290's "the head grew by the wrap it took": with one line there is no wrap to grow by, so
      // the head must be the SAME height at 480px and at 1160px.
      ok("narrow: the head did not grow, because the title did not wrap", Math.abs(Number(narrow?.headH) - Number(wide?.headH)) <= 0.5, `head ${wide?.headH} -> ${narrow?.headH}px`);
      ok("narrow: the title took the squeeze, not the presses", narrow?.presses?.every((p) => Math.abs(p.w - (wide?.presses || []).find((q) => q.k === p.k)?.w) <= 0.5), JSON.stringify(narrow?.presses?.map((p) => [p.k, p.w])));

      // ---- claim 3 (row 1302): where the title does not fit, the ellipsis is really drawn -------------------
      // Four things read off the element: no wrap, hidden overflow, an ellipsis, and a text wider than its box. A title
      // that fits fails the last one by design, so that half is asked only of the clipped cards.
      const clipped = (m) => Boolean(m) && m.titleScrollW > m.titleClientW + 1;
      for (const [name, m] of [["narrow row 1", narrow], ["wide very long", wideLong], ["middle very long", midLong], ["narrow very long", long]]) {
        ok(
          `${name}: the title is cut by an ellipsis where the width runs out`,
          clipped(m) && String(m?.titleWrap) === "nowrap" && String(m?.titleOverflow) === "hidden" && String(m?.titleTextOverflow) === "ellipsis",
          `text ${m?.titleScrollW}px in box ${m?.titleClientW}px, white-space ${m?.titleWrap}, overflow ${m?.titleOverflow}, text-overflow ${m?.titleTextOverflow}`,
        );
      }
      const titleBox = (m) => Boolean(m?.titleFlex?.startsWith("1 1")) && String(m?.titleMinW) === "0px";
      ok("the title is the head's one flexible item, and it may go under its content width", titleBox(wide) && titleBox(narrow), JSON.stringify({ wide: [wide?.titleFlex, wide?.titleMinW], narrow: [narrow?.titleFlex, narrow?.titleMinW] }));
      // ROW 1302 REPLACED ROW 1290's second-line edge with this: the title's box runs from beside the state chip to the
      // actions column at every frame, taking the head's remaining width rather than collapsing to a stub.
      for (const [name, m] of [["wide", wide], ["narrow", narrow], ["wide very long", wideLong], ["narrow very long", long]]) {
        ok(
          `${name}: the title's box takes the head's remaining width, up to the actions column`,
          m?.titleLeft >= m?.stateRight - 0.5 && m?.titleRight <= m?.actionsLeft + 0.5 && m?.actionsLeft - m?.titleRight <= 12,
          `box ${m?.titleLeft} to ${m?.titleRight}, actions at ${m?.actionsLeft}`,
        );
      }

      // ---- claim 4 (row 1302): the same card shows MORE characters as the frame widens ---------------------
      // The count is the characters the browser actually draws before the ellipsis, measured by fitting the title's
      // own text into its own box with its own font. The three widths are quoted on the VISIBLE-CHARS line above.
      const counts = [long?.titleVisibleChars, midLong?.titleVisibleChars, wideLong?.titleVisibleChars].map((n) => Number(n || 0));
      ok(
        "the visible run grows with the width: 480px < 760px < 1160px",
        counts[0] > 0 && counts[0] < counts[1] && counts[1] < counts[2] && counts[2] <= Number(long?.titleLen || 0),
        `${counts[0]} < ${counts[1]} < ${counts[2]} of ${long?.titleLen} chars`,
      );
      ok("the same card is read at all three widths", long?.titleLen > 0 && long?.titleLen === midLong?.titleLen && midLong?.titleLen === wideLong?.titleLen, `${long?.titleLen} / ${midLong?.titleLen} / ${wideLong?.titleLen} chars`);

      // ---- claim 5 (row 1302): a short title that fits draws NO ellipsis and no clipping --------------------
      for (const [name, m] of [["wide", wideShort], ["narrow", narrowShort]]) {
        ok(
          `${name}: a short title that fits is not cut at all`,
          Boolean(m) && m.titleScrollW <= m.titleClientW + 1 && m.titleVisibleChars === m.titleLen && m.titleLen === SHORT_TITLE.length,
          `text ${m?.titleScrollW}px in box ${m?.titleClientW}px, ${m?.titleVisibleChars} of ${m?.titleLen} chars`,
        );
      }

      // ---- the presses never leave row 1, are never clipped, and no title text reaches them -------------------
      for (const [name, m] of [["wide", wide], ["narrow", narrow], ["very long", long], ["short", narrowShort]]) {
        const rowOne = m?.presses?.every((p) => p.t - m.headTop <= 2 && p.t - m.headTop >= -2);
        ok(`${name}: every press keeps the first row`, rowOne === true, JSON.stringify((m?.presses || []).map((p) => [p.k, Math.round((p.t - m.headTop) * 10) / 10])));
        const inside = m?.presses?.every((p) => p.r <= m.contentRight + 0.5 && p.l >= 0);
        ok(`${name}: no press is clipped by the card`, inside === true, JSON.stringify({ contentRight: m?.contentRight, right: (m?.presses || []).map((p) => p.r) }));
        // THE PAINT IS THE BOX HERE, not the text rects: with `text-overflow: ellipsis` the range still reports the
        // untruncated text, so a rect would "reach" the actions column while the paint is clipped at the box edge. What
        // must not touch a press is the title's own border box, and the clip is what guarantees the paint stays in it.
        const titleBoxRect = { l: m?.titleLeft, t: m?.titleTop, r: m?.titleRight, b: m?.titleBottom };
        const hits = [];
        for (const p of m?.presses || []) if (overlap(titleBoxRect, p)) hits.push([p.k, overlap(titleBoxRect, p)]);
        ok(`${name}: the title's box never overlaps a press`, hits.length === 0, JSON.stringify(hits));
        const clears = (m?.titleRight ?? 0) <= (m?.actionsLeft ?? 0) + 0.5;
        ok(`${name}: the title's box never reaches the actions column`, clears === true, JSON.stringify({ actionsLeft: m?.actionsLeft, titleRight: m?.titleRight }));
        ok(`${name}: the card does not scroll sideways`, m?.scrollW <= m?.clientW + 1, `${m?.scrollW} of ${m?.clientW}`);
      }

      // THE PRESSES ARE UNMOVED AND UNSHRUNK AT 480px (row 1302): 0px from the head's top and at least their own 21px
      // minimum width, which is the pair row 1290's gate proved and this one must keep proving.
      ok(
        "narrow: every press sits 0px from the head's top",
        narrow?.presses?.every((p) => Math.abs(p.t - narrow.headTop) <= 0.5),
        JSON.stringify((narrow?.presses || []).map((p) => [p.k, Math.round((p.t - narrow.headTop) * 10) / 10])),
      );
      ok(
        "narrow: every press is still at least 21px wide",
        narrow?.presses?.length === 5 && narrow.presses.every((p) => p.w >= 20.5),
        JSON.stringify((narrow?.presses || []).map((p) => [p.k, p.w])),
      );

      // ROW 1302 DELETED ROW 1290's CLAIM 4 ("a very long title wraps three lines or more") AND CLAIM 7 ("the title's
      // second line starts at the body's content-left, at 1160px and at 480px"): a one-line title has no second line
      // and no third, so both are replaced by the ONE-line and ellipsis claims above. The wrapSides list stays because
      // claim 8 below still reads the four cards it names.
      const wrapSides = [["wide row 1", wide], ["wide very long", wideLong], ["narrow row 1", narrow], ["narrow very long", long]];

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

      // ---- claim 10 (row 1301): the price total is the meta line's FIRST chip, and its colour carries the warning ------
      // FIRST IN READING ORDER. The total is drawn ONCE, it is a child of the meta line, it is NOT a child of the facts
      // block any more (the three that say it MOVED rather than being copied), and it is the FIRST chip the line holds in
      // document order - which is what "first" means at a width where the line has to wrap. That reading holds at every
      // width; WHERE it lands on the line is measured separately, below.
      for (const [name, m] of [["wide", priceWide[4]], ["narrow", priceNarrow], ["over the limit", priceWide[7]], ["at the limit", priceWide[6]]]) {
        const order = (m?.chipOrder || []).map((c) => c.t);
        ok(`${name}: the card draws the price total once, on the meta line`, m?.tallyCount === 1 && m?.tallyOnMeta === true, JSON.stringify({ count: m?.tallyCount, onMeta: m?.tallyOnMeta }));
        ok(`${name}: the price total is NOT drawn in the facts block under the agents`, m?.tallyInFacts === false, String(m?.tallyInFacts));
        ok(`${name}: the price total is the meta line's FIRST chip`, m?.tallyFirst === true, JSON.stringify(order));
        ok(`${name}: the total sits ABOVE the session row it sums`, Number(m?.tallyBottom) <= Number(m?.factsTop) + 0.5, `${m?.tallyBottom} vs facts top ${m?.factsTop}`);
        ok(`${name}: the total wears the budget chip's own pill`, Math.abs(Number(m?.tallyH) - Number(m?.budgetH)) <= 0.5 && parseFloat(String(m?.tallyRadius)) >= 6, `total ${m?.tallyH}px r${m?.tallyRadius} vs budget ${m?.budgetH}px`);
      }
      // AT 1160px it is also the LEFTMOST chip, on the run budget's own row: the chips are shifted right and none of them
      // wrapped, which is the wide half of the acceptance.
      for (const [name, m] of [["wide", priceWide[4]], ["over the limit", priceWide[7]], ["at the limit", priceWide[6]]]) {
        const order = (m?.chipOrder || []).map((c) => c.t);
        ok(`${name}: the price total is the leftmost chip, left of the run budget`, Boolean(m?.tallyLeft) && Boolean(m?.budgetLeft) && Number(m.tallyLeft) < Number(m.budgetLeft), `total at ${m?.tallyLeft}, budget at ${m?.budgetLeft}`);
        ok(`${name}: the chips read total, then budget, left to right`, order.length >= 2 && /^\$/.test(order[0]) && /^budget /.test(order[1]), JSON.stringify(order));
        ok(`${name}: the total and the budget share the meta line's first row`, Math.abs(Number(m?.tallyTop) - Number(m?.budgetTop)) <= 2, `total top ${m?.tallyTop}, budget top ${m?.budgetTop}`);
      }
      // AT 480px the chips CANNOT share the line with it - the chip group is 292px of a 296px line before the total is
      // added - so the total opens the line and the chip group takes the next row, the row it already needed. The claim is
      // that measured reason plus the reading order: the total depends on nothing else fit, not on the chips moving.
      {
        const m = priceNarrow;
        const chipGroup = Number(m?.chipsW);
        const room = Number(m?.metaLineW);
        const totalW = Number(m?.tallyW);
        ok(
          "narrow: the price total opens the meta line, and the chip group could not have shared the row",
          Number(m?.tallyTop) < Number(m?.budgetTop) && Math.abs(Number(m?.tallyLeft) - Number(m?.metaContentLeft)) <= 1 && chipGroup + totalW > room,
          JSON.stringify({ totalTop: m?.tallyTop, budgetTop: m?.budgetTop, tallyLeft: m?.tallyLeft, lineLeft: m?.metaContentLeft, chipGroup, totalW, room }),
        );
        ok("narrow: the total is still the line's first chip, above the budget and the chips", m?.tallyFirst === true, JSON.stringify((m?.chipOrder || []).map((c) => c.t)));
      }
      ok("narrow: the priced card's chip row is whole, nothing clipped off it", Number(priceNarrow?.chipsScrollW) <= Number(priceNarrow?.chipsW) + 1, JSON.stringify({ chipsW: priceNarrow?.chipsW, scroll: priceNarrow?.chipsScrollW }));
      ok("narrow: the over-limit total is still the line's first chip", priceNarrowOver?.tallyFirst === true && Number(priceNarrowOver?.tallyTop) < Number(priceNarrowOver?.budgetTop), `total top ${priceNarrowOver?.tallyTop}, budget top ${priceNarrowOver?.budgetTop}`);

      // THE FIGURE IS THE RECORDS', AND SO IS THE BAND. Each card's chip prints the sum of its own record's `cost_usd`,
      // and the class and the painted colour are the band that sum falls into: under half the limit, over half, at the
      // limit (RED, never amber) and over it. The colours are the panel's own palette, not a new one.
      for (const id of [4, 5, 6, 7]) {
        const m = priceWide[id];
        const band = PRICED_BAND[id];
        const ink = BAND_INK[band];
        const money = `$${PRICED_USD[id].toFixed(2)}`;
        ok(`${money}: the chip prints the sum of the record, marked so far`, m?.tallyMoney === money && m?.tallyText === `${money} so far`, JSON.stringify(m?.tallyText));
        ok(`${money}: the total wears the ${band} band`, m?.tallyState === band && String(m?.tallyClass || "").includes(`is-${band}`), JSON.stringify({ state: m?.tallyState, cls: m?.tallyClass }));
        ok(`${money}: the ${band} chip is painted ${ink.color} on ${ink.background}`, m?.tallyColor === ink.color && m?.tallyBg === ink.background && m?.tallyBorder === ink.border, JSON.stringify({ ink: m?.tallyColor, fill: m?.tallyBg, border: m?.tallyBorder }));
      }
      ok("exactly the limit is RED, never amber", priceWide[6]?.tallyState === "over" && priceWide[6]?.tallyColor === BAND_INK.over.color, JSON.stringify({ state: priceWide[6]?.tallyState, ink: priceWide[6]?.tallyColor }));
      ok("under half is GREEN, over half is AMBER: the two bands differ on the same card set", priceWide[4]?.tallyColor === BAND_INK.under.color && priceWide[5]?.tallyColor === BAND_INK.close.color && priceWide[4]?.tallyColor !== priceWide[5]?.tallyColor, JSON.stringify({ under: priceWide[4]?.tallyColor, close: priceWide[5]?.tallyColor }));

      // THE HOVER SAYS WHY THE COLOUR IS WHAT IT IS, without losing the sentence row 1285 wrote.
      for (const id of [4, 5, 6, 7]) {
        const m = priceWide[id];
        ok(`$${PRICED_USD[id].toFixed(2)}: the hover keeps its own sentence and names the limit`, /summed from their own records/.test(m?.tallyTitle || "") && /price limit/.test(m?.tallyTitle || "") && m?.tallyTitle?.includes(`$${PRICED_LIMIT_USD.toFixed(2)}`), JSON.stringify((m?.tallyTitle || "").slice(-120)));
      }

      // NOTHING PRICED DRAWS NOTHING: the three cards with no priced session (rows 1 to 3) carry no total at all - a zero
      // would claim the task cost nothing.
      for (const [name, m] of [["wide row 1", wide], ["narrow row 1", narrow], ["wide very long", wideLong], ["narrow very long", long], ["wide short", wideShort]]) {
        ok(`${name}: a card with nothing priced draws no price total`, m?.tallyCount === 0, String(m?.tallyCount));
      }

      // ---- claim 11 (QUEUE ROW 1322): the limit is a SETTING, and zero or empty is NO limit --------------------
      // Everything above this line was measured against the DEFAULT, on a sandbox that has never saved the setting: that is
      // what proves the default keeps today's behaviour. From here the setting is driven through its own route, and the
      // colours are read off the cards again after a reload, so what is quoted is PAINTED, never computed here.
      //
      // THE FAILURE THIS CLAIM EXISTS FOR: a renderer that reads a constant again goes on painting $4.20 green at a $5.00
      // limit and can never paint a neutral chip at all, so the two claims below fail BY NAME on it.

      // The published default and the control. `state.settings` is the page's own copy of what /api/state served, which is
      // the value the renderer reads; the input is the control the reader moves.
      const servedDefault = await page.evaluate(() => state.settings?.taskPriceLimitUsd);
      ok("a panel that has never saved the setting serves the default ten dollars", Number(servedDefault) === 10, JSON.stringify(servedDefault));
      const control = await page.evaluate(() => {
        const input = document.querySelector("#task-price-limit");
        const panel = document.querySelector("#settings-panel-cards");
        const preview = document.querySelector("#task-price-limit-preview");
        return {
          there: Boolean(input),
          onCards: Boolean(input && panel && panel.contains(input)),
          value: input ? input.value : null,
          step: input ? input.getAttribute("step") : null,
          preview: preview ? (preview.textContent || "").trim() : "",
        };
      });
      ok("the price limit is a control on the Cards tab, showing the served ten dollars", control.there && control.onCards && control.value === "10", JSON.stringify(control));
      ok("it is a money box: a hundredth of a dollar is the smallest step it takes", control.step === "0.01", String(control.step));
      ok(
        "the sentence under it names the three bands at the served limit",
        /green under \$5\.00, amber from there to \$10\.00, red at or over it/.test(control.preview),
        control.preview,
      );

      // (a) A SAVED LIMIT MOVES THE COLOURS. Five dollars puts $4.20 over half of it (amber) and $7.50 over it (red), and
      // the $10.00 card stays red. Under a hard-coded ten the first two are the wrong colours by construction.
      const savedFive = await POST("/api/settings/task-price-limit", { usd: 5 });
      ok("the limit saves through its own route and answers the number it stored", savedFive.status === 200 && Number(savedFive.body?.usd) === 5, `HTTP ${savedFive.status} ${JSON.stringify(savedFive.body?.error ?? savedFive.body?.usd)}`);
      await setFrame(1160);
      const atFiveShot = await shot(4, `${LABEL}-price-limit-five-wide.png`);
      const atFive = { 4: await readCard(4), 5: await readCard(5), 6: await readCard(6) };
      ok(
        "the chip's band follows the SAVED limit, never a constant: at $5.00 the $4.20 card is AMBER, not the green a hard-coded ten gives it",
        atFive[4]?.tallyState === "close" && atFive[4]?.tallyColor === BAND_INK.close.color && atFive[4]?.tallyColor !== BAND_INK.under.color,
        JSON.stringify({ state: atFive[4]?.tallyState, ink: atFive[4]?.tallyColor }),
      );
      ok(
        "at $5.00 the $7.50 card is over the limit and red",
        atFive[5]?.tallyState === "over" && atFive[5]?.tallyColor === BAND_INK.over.color,
        JSON.stringify({ state: atFive[5]?.tallyState, ink: atFive[5]?.tallyColor }),
      );
      ok("at $5.00 the $10.00 card is still red", atFive[6]?.tallyState === "over" && atFive[6]?.tallyColor === BAND_INK.over.color, JSON.stringify({ state: atFive[6]?.tallyState }));
      ok(
        "the hover names the SAVED limit, and no longer says ten",
        /price limit/.test(atFive[4]?.tallyTitle || "") && String(atFive[4]?.tallyTitle || "").includes("$5.00") && !String(atFive[4]?.tallyTitle || "").includes("$10.00"),
        JSON.stringify((atFive[4]?.tallyTitle || "").slice(-110)),
      );

      // (b) NO LIMIT. Zero and an empty value are the same answer and both are stored as 0; every priced card is then
      // drawn NEUTRAL, its hover says plainly that nothing is limited, and a card with nothing priced still draws nothing.
      let neutralSeen = null;
      for (const cleared of [0, ""]) {
        const noLimit = await POST("/api/settings/task-price-limit", { usd: cleared });
        ok(`a limit of ${JSON.stringify(cleared)} saves as no limit`, noLimit.status === 200 && Number(noLimit.body?.usd) === 0, `HTTP ${noLimit.status} ${JSON.stringify(noLimit.body?.error ?? noLimit.body?.usd)}`);
        await setFrame(1160);
        const none = { 4: await readCard(4), 5: await readCard(5), 6: await readCard(6), 7: await readCard(7), 1: await readCard(1) };
        const m = none[4];
        neutralSeen = m;
        if (cleared === 0) await shot(4, `${LABEL}-price-no-limit-wide.png`);
        ok(
          `no limit (${JSON.stringify(cleared)}): the chip is drawn NEUTRAL, not red and not green`,
          m?.tallyState === "unlimited" && String(m?.tallyClass || "").includes("is-unlimited") && m?.tallyColor !== BAND_INK.over.color && m?.tallyColor !== BAND_INK.under.color && m?.tallyColor !== BAND_INK.close.color,
          JSON.stringify({ state: m?.tallyState, cls: m?.tallyClass, ink: m?.tallyColor }),
        );
        ok(
          `no limit (${JSON.stringify(cleared)}): the neutral face is ${UNLIMITED_INK.color} on ${UNLIMITED_INK.background}, the panel's own grey`,
          m?.tallyColor === UNLIMITED_INK.color && m?.tallyBg === UNLIMITED_INK.background && m?.tallyBorder === UNLIMITED_INK.border,
          JSON.stringify({ ink: m?.tallyColor, fill: m?.tallyBg, border: m?.tallyBorder }),
        );
        ok(
          `no limit (${JSON.stringify(cleared)}): the hover says plainly that nothing is limited`,
          /no price limit is set/.test(m?.tallyTitle || "") && /nothing is limited/.test(m?.tallyTitle || "") && !/price limit of|under half|over half/.test(m?.tallyTitle || ""),
          JSON.stringify((m?.tallyTitle || "").slice(-130)),
        );
        ok(
          `no limit (${JSON.stringify(cleared)}): every priced card is neutral, and the total is still drawn`,
          [5, 6, 7].every((id) => none[id]?.tallyState === "unlimited" && /^\$/.test(none[id]?.tallyText || "")),
          JSON.stringify([5, 6, 7].map((id) => `${id}:${none[id]?.tallyState}/${none[id]?.tallyText}`)),
        );
        ok(`no limit (${JSON.stringify(cleared)}): a card with nothing priced still draws nothing at all`, none[1]?.tallyCount === 0, String(none[1]?.tallyCount));
        const saidPreview = await page.evaluate(() => (document.querySelector("#task-price-limit-preview")?.textContent || "").trim());
        ok(
          `no limit (${JSON.stringify(cleared)}): the Settings sentence says the total is drawn NEUTRAL`,
          /no limit/.test(saidPreview) && /NEUTRAL/.test(saidPreview),
          saidPreview,
        );
      }

      // (c) BACK TO THE DEFAULT. The four cards are the four bands row 1301 proved, on the same seed, at the same frame.
      note(`the four states' screenshots are in ${SHOT_DIR}`);
      const restored = await POST("/api/settings/task-price-limit", { usd: 10 });
      ok("the limit goes back to ten dollars through the same route", restored.status === 200 && Number(restored.body?.usd) === 10, `HTTP ${restored.status}`);
      await setFrame(1160);
      // The landing label is a DOM fixture this gate inserts (the sandbox has no authenticated `gh` for a real PR), and a
      // reload removes it. It is put back before any HEIGHT is measured, because row 1301's numbers were measured with it
      // on the card: at 480px the label is what makes the meta line the second row.
      await labelBoth("restored");
      const back = { 4: await readCard(4), 5: await readCard(5), 6: await readCard(6), 7: await readCard(7) };
      // The four states the reader asked to see, each photographed on its own card: 4.20 and 7.50 were taken at the top of
      // the run, the no-limit card below, and this is the card AT the limit - its own file name, rather than the one two
      // over-limit cards write to.
      const atLimitShot = await shot(6, `${LABEL}-price-at-limit-wide.png`);
      note(JSON.stringify({ atLimitShot }));
      ok(
        "$4.20 is GREEN, $7.50 AMBER, $10.00 and $12.50 RED at the default ten: row 1301's four bands, unchanged",
        back[4]?.tallyState === "under" && back[5]?.tallyState === "close" && back[6]?.tallyState === "over" && back[7]?.tallyState === "over" &&
          back[4]?.tallyColor === BAND_INK.under.color && back[5]?.tallyColor === BAND_INK.close.color && back[6]?.tallyColor === BAND_INK.over.color,
        JSON.stringify([4, 5, 6, 7].map((id) => `${id}:${back[id]?.tallyState}/${back[id]?.tallyColor}`)),
      );
      console.log(
        `PRICE-SETTING label=${LABEL} default=${JSON.stringify(servedDefault)} at5=${JSON.stringify([4, 5, 6].map((id) => `${id}:${atFive[id]?.tallyState}`))} ` +
          `neutral=${UNLIMITED_INK.color}/$${UNLIMITED_INK.background} restored=${JSON.stringify([4, 5, 6, 7].map((id) => `${id}:${back[id]?.tallyState}`))} ` +
          `neutralTitle=${JSON.stringify((neutralSeen?.tallyTitle || "").slice(-120))} control=${JSON.stringify(control.value)}`,
      );

      // ---- claim 12 (QUEUE ROW 1322): the setting moves a COLOUR, never a box -----------------------------------
      // Row 1301 measured this card at these two frames and these heights. The neutral chip is the same pill as the three
      // graded ones, so a card is the same size with a limit, without one, and with the limit back: the setting cannot
      // quietly change the roster's geometry.
      ok(
        `the priced card is still ${ROW_1301_HEIGHTS.pricedWide}px tall at 1160px, as row 1301 measured it`,
        Math.abs(Number(back[4]?.cardH) - ROW_1301_HEIGHTS.pricedWide) <= HEIGHT_TOL,
        `${back[4]?.cardH}px`,
      );
      ok(
        `a card with nothing priced is still ${ROW_1301_HEIGHTS.plainWide}px tall at 1160px`,
        Math.abs(Number(wide?.cardH) - ROW_1301_HEIGHTS.plainWide) <= HEIGHT_TOL,
        `${wide?.cardH}px`,
      );
      await setFrame(480);
      await labelBoth("restored narrow");
      const narrowBack = { 1: await readCard(1), 4: await readCard(4), 6: await readCard(6) };
      ok(
        `the priced card is still ${ROW_1301_HEIGHTS.pricedNarrow}px tall at 480px`,
        Math.abs(Number(narrowBack[4]?.cardH) - ROW_1301_HEIGHTS.pricedNarrow) <= HEIGHT_TOL,
        `${narrowBack[4]?.cardH}px`,
      );
      ok(
        `a card with nothing priced is still ${ROW_1301_HEIGHTS.plainNarrow}px tall at 480px`,
        Math.abs(Number(narrowBack[1]?.cardH) - ROW_1301_HEIGHTS.plainNarrow) <= HEIGHT_TOL,
        `${narrowBack[1]?.cardH}px`,
      );
      ok(
        "the neutral chip is the same pill as the graded ones: no state is a different size",
        Math.abs(Number(narrowBack[6]?.tallyH) - Number(narrowBack[6]?.budgetH)) <= 0.5 && Number(narrowBack[6]?.tallyH) > 0,
        `total ${narrowBack[6]?.tallyH}px vs budget ${narrowBack[6]?.budgetH}px`,
      );
      console.log(`CARD-HEIGHT-SETTING label=${LABEL} served=${JSON.stringify(servedDefault)} priced1160=${back[4]?.cardH} plain1160=${wide?.cardH} priced480=${narrowBack[4]?.cardH} plain480=${narrowBack[1]?.cardH} (row 1301: ${JSON.stringify(ROW_1301_HEIGHTS)})`);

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
      return { wideShot, wideLongShot, wideShortShot, midLongShot, narrowShot, longShot, narrowShortShot, priceShots, priceNarrowShot, counts };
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
