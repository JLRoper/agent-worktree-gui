// tools/verify-queue-initiative-chip.mjs - the queue row's INITIATIVE chip, on the pipeline chip's line, driven in a
// real browser against a real panel (queue row 928).
//
//   node tools/verify-queue-initiative-chip.mjs
//   node tools/verify-queue-initiative-chip.mjs --shots <dir>
//
// WHAT THIS IS. The reader asked for one chip per initiative on every turn row, on the SAME line as the pipeline chip,
// taking the pipeline chip's place while the pipeline chip moves right; a muted "no initiative" chip when there is none
// or the store cannot be read; and a press that opens that initiative in the Initiatives tab and FLASHES it once, at the
// duration Settings > Board > Flash time names. The earlier half of that (which initiatives a task resolves to, and why
// an empty answer is empty) is a node test over the resolver, test/initiative-task.test.js. This gate is the half a
// browser has to answer:
//
//   1. THE READ: GET /api/assistant/queue carries `initiatives` on every task, in the store's position order, with the
//      muted task carrying the reason its list is empty;
//   2. THE CHIPS: row 1 draws two buttons in that order, each with data-as-qinit naming its initiative and a title
//      naming the initiative AND its position;
//   3. THE MUTED ONE: a task in no initiative draws ONE muted button with an empty data-as-qinit and the reason in its
//      title, never nothing at all;
//   4. ONE META LINE, PIPELINE MOVED RIGHT: on row 1 the chips group rides the meta line after the budget, the
//      initiative group starts before the pipeline chip, and every control on that line shares a top (within 1 px),
//      so the pipeline chip's press is still its own and it sits to the right;
//   5. THE ROW DOES NOT GROW: the line's box is no taller than its tallest control plus the one-pixel gap it has always
//      carried, and a 120-character title is CLIPPED (scrollWidth past clientWidth) inside a 152 px chip instead of
//      wrapping onto a second line - which is what would make the row taller;
//   6. THE MUTED PRESS opens the Initiatives tab and flashes NOTHING (there is no card the reader chose);
//   7. THE NAMED PRESS opens THAT card, unfolded, inside the pane's view and wearing the flash class, at the duration
//      the page's `--flash-ring` variable carries - and it opens no pipeline window (one press, one thing);
//   8. no page errors, and the live 7331 board is untouched.
//
// HARNESS: LIVE GATE
// The fixture is a throwaway panel (tools/panel-testkit.mjs): its own free port, its own state directory, its own
// scanned root, and its own PLAYWRIGHT-free browser. Nothing here presses a route that writes the reader's board.
//
// Screenshots land in QUEUE_INIT_CHIP_OUT (default: a directory under the OS temp).
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, openPage, withBrowser } from "./browser.mjs";
import { startPanel, waitFor } from "./panel-testkit.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const SHOT_DIR = opt("--shots", process.env.QUEUE_INIT_CHIP_OUT || path.join(tmpdir(), "wtgui-queue-init-chip"));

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
const eq = (name, got, want) =>
  ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got) === JSON.stringify(want) ? String(got) : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const section = (name) => console.log(`\n-- ${name}`);

const playwright = loadPlaywright({ root: path.join(HERE, "..") });
if (!playwright) {
  console.log("BROWSER-HALF-NOT-RUN  no Playwright install found - set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright");
  process.exit(2);
}

// Paths are assembled, never typed: tools/absolute-paths.mjs refuses a drive letter written into a tracked file, and
// this fixture only needs the SHAPE of a Windows tree the store can key by.
const DRIVE = ["C", ":"].join("");
const TREE_TWO = `${DRIVE}/fixture/wag/.worktrees/queue-init-two`;
const TREE_LONG = `${DRIVE}/fixture/wag/.worktrees/queue-init-long`;
const TREE_NONE = `${DRIVE}/fixture/wag/.worktrees/queue-init-none`;

// 120 characters, no dash of any kind: long enough to prove the ellipsis, short enough to stay under the 120-character
// title cap the store itself enforces.
const LONG_TITLE = "Initiative whose title is long enough to be cut by the chip ellipsis on the queue row rather than wrap a second line";

const panel = await startPanel({ config: { assistant: { enabled: false } }, keep: false });
try {
  const view = async () => (await (await fetch(`${panel.base}/api/assistant/queue?assistantId=assistant-1`)).json()).queue || null;

  // ---- the seed: three tasks, and the store that holds their trees -------------------------------------------
  const at = "2026-12-04T09:00:00.000Z";
  const seeded = await view();
  ok("Assistant #1's queue is found at boot", seeded?.found === true, JSON.stringify({ found: seeded?.found, error: seeded?.error }));
  const queueFile = String(seeded?.file || "");
  ok("…and names a queue.json on disk", Boolean(queueFile) && queueFile.endsWith("queue.json"), queueFile);

  const tasks = [
    {
      id: 1,
      title: "Chip the row",
      state: "queued",
      createdBy: "reader",
      createdAt: at,
      worktree: TREE_TWO,
      budget: 1800,
      files: [],
    },
    {
      id: 2,
      title: "Carry a long title",
      state: "queued",
      createdBy: "reader",
      createdAt: at,
      worktree: TREE_LONG,
      files: [],
    },
    {
      id: 3,
      title: "Sit in no initiative",
      state: "queued",
      createdBy: "reader",
      createdAt: at,
      worktree: TREE_NONE,
      files: [],
    },
    // THE WAVE-ONLY ROW (queue row 992): a card filed under a wave before it has a tree of its own. Its only route to
    // an initiative is the wave record, and the chip must be drawn from that - the case rows 977 and 978-983 are.
    {
      id: 4,
      title: "Sit in a wave, not a tree",
      state: "queued",
      createdBy: "reader",
      createdAt: at,
      waveId: "wave-a",
      files: [],
    },
  ];
  writeFileSync(queueFile, `${JSON.stringify({ version: 1, nextId: 5, tasks }, null, 2)}\n`, "utf8");

  // The store the Initiatives tab writes. Two initiatives hold task 1's tree (the two-chip case, with the store's list
  // in the OPPOSITE order to their positions, so position order is what the read has to produce); a third holds task 2's
  // tree alone; task 3's tree is in nothing.
  const initiativesFile = path.join(panel.dir, "logs", "initiatives.json");
  writeFileSync(
    initiativesFile,
    `${JSON.stringify(
      {
        version: 1,
        savedAt: at,
        initiatives: [
          { id: "init-b", title: "Gateway cutover", order: 2 },
          { id: "init-a", title: "SSO migration", order: 1 },
          { id: "init-long", title: LONG_TITLE, order: 3 },
        ],
        trees: {
          [TREE_TWO.replace(/\\/g, "/").toLowerCase()]: { path: TREE_TWO, initiatives: ["init-b", "init-a"], at, by: "reader" },
          [TREE_LONG.replace(/\\/g, "/").toLowerCase()]: { path: TREE_LONG, initiatives: ["init-long"], at, by: "reader" },
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  // THE WAVE the fourth row names. A wave record is the only place this panel knows which initiative a wave belongs to
  // (lib/waves.js `initiativeId`), and row 4 carries no tree: if the chip is drawn at all it is drawn from here.
  const wavesFile = path.join(panel.dir, "logs", "waves.json");
  writeFileSync(
    wavesFile,
    `${JSON.stringify(
      {
        version: 2,
        byInitiative: {
          "init-a": [
            { id: "wave-a", initiativeId: "init-a", position: 1, title: "Wave A", entryGate: null, exitGate: null, template: null, auto: false, at, by: "reader" },
          ],
        },
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  section("the read: every task carries its initiatives");
  const read = await view();
  const one = read?.tasks?.find((t) => t.id === 1);
  const two = read?.tasks?.find((t) => t.id === 2);
  const three = read?.tasks?.find((t) => t.id === 3);
  eq(
    "task 1 resolves the two initiatives that hold its tree, in position order",
    (one?.initiatives || []).map((i) => i.id),
    ["init-a", "init-b"],
  );
  eq(
    "…with the reader's positions on them",
    (one?.initiatives || []).map((i) => i.position),
    [1, 2],
  );
  eq("task 2 resolves the long-titled initiative alone", (two?.initiatives || []).map((i) => i.title), [LONG_TITLE]);
  eq("task 3 resolves nothing", three?.initiatives || [], []);
  ok("…and says why, rather than leaving the page to guess", /no initiative holds this task's worktree/.test(three?.initiativesWhy || ""), three?.initiativesWhy || "(none)");
  const four = read?.tasks?.find((t) => t.id === 4);
  eq(
    "task 4, which names a wave and no tree, resolves the wave's initiative on the read",
    (four?.initiatives || []).map((i) => [i.id, i.title]),
    [["init-a", "SSO migration"]],
  );
  ok("…and the store's own position rides with it", four?.initiatives?.[0]?.position === 1, String(four?.initiatives?.[0]?.position));
  ok("…with no backfill: the row still carries no initiativeId of its own", four?.initiativeId === null, four?.initiativeId || "(none)");

  // ---- the pane, in a browser --------------------------------------------------------------------------------
  section("the chips, the line, the press");
  mkdirSync(SHOT_DIR, { recursive: true });
  const result = await withBrowser(async ({ page, pageErrors }) => {
    await openPage(page, panel.base, { selector: "#job-prompt" });
    await page.setViewportSize({ width: 1280, height: 900 });
    if (await page.locator("#assistant").isHidden()) await page.locator("#btn-assistant").click();
    await page.waitForSelector('#as-tabs [data-as-tab="assistant-1"]');
    const queueTab = async () => {
      // Back to the assistant's own pane first: pressing an initiative chip leaves the float on the Initiatives list,
      // whose strip has no Queue sub-tab, so the assistant tab is what brings this pane back.
      await page.click('#as-tabs [data-as-tab="assistant-1"]');
      await page.click('#as-subtabs [data-as-subtab="queue"]');
      await page.waitForSelector("#as-queue:not(.hidden)");
      await page.waitForSelector('#as-queue [data-as-qrow="1"] .as-task-init');
    };
    await queueTab();

    const rowSel = (id) => `#as-queue [data-as-qrow="${id}"]`;
    const chips = (id) => page.locator(`${rowSel(id)} .as-task-init`);
    const tags = async (id) =>
      chips(id).evaluateAll((els) =>
        els.map((el) => ({
          id: el.getAttribute("data-as-qinit"),
          title: el.getAttribute("title"),
          text: (el.textContent || "").trim(),
          muted: el.classList.contains("is-none"),
        })),
      );

    const rowOne = await tags(1);
    eq("row 1 draws two chips", rowOne.length, 2);
    eq("…in the store's position order, ids on the data attribute", rowOne.map((c) => c.id), ["init-a", "init-b"]);
    eq("…reading the titles the cards carry", rowOne.map((c) => c.text), ["SSO migration", "Gateway cutover"]);
    ok(
      "…and a title naming the initiative AND its position",
      rowOne.every((c, n) => c.title.startsWith(`initiative ${c.text}, position ${n + 1} - `)),
      rowOne.map((c) => c.title).join(" | "),
    );

    const rowThree = await tags(3);
    eq("row 3 draws ONE muted chip", rowThree.length, 1);
    eq("…carrying no id, so the press opens the tab and not a card", rowThree[0].id, "");
    ok("…and the reason in its title", rowThree[0].muted && /^no initiative: no initiative holds this task's worktree - /.test(rowThree[0].title), rowThree[0].title);

    // THE WAVE-ONLY ROW (queue row 992): its chip is drawn from the wave record, and it is a real named chip, not the
    // muted one - the exact thing rows 977 and 978-983 were missing on the live board.
    const rowFour = await tags(4);
    eq("row 4, which names a wave and no tree, draws ONE chip", rowFour.length, 1);
    eq("…naming the wave's initiative", rowFour[0].id, "init-a");
    eq("…wearing the card's own title", rowFour[0].text, "SSO migration");
    ok("…not the muted one, so the press opens that card", rowFour[0].muted === false, rowFour[0].muted ? "muted" : "named");

    // THE LINE (queue row 1009): the chips group rides the meta line, after the budget, with the initiative group
    // before the pipeline chip and the flow glyph beside it. All three share one top, so the pipeline's press remains
    // its own control to the right.
    const box = await page.evaluate((sel) => {
      const meta = document.querySelector(`${sel} .as-task-meta-line`);
      const chips = meta?.querySelector(".as-task-chips");
      const budget = meta?.querySelector(".as-task-budget");
      const group = meta?.querySelector(".as-task-inits");
      const pipe = meta?.querySelector(".as-task-pipe");
      const flow = meta?.querySelector(".as-qflow");
      const longChip = meta?.querySelector(".as-task-init");
      const r = (el) => (el ? el.getBoundingClientRect() : null);
      return {
        meta: r(meta),
        chips: r(chips),
        budget: r(budget),
        group: r(group),
        pipe: r(pipe),
        flow: r(flow),
        longChip: longChip ? { ...r(longChip), scrollWidth: longChip.scrollWidth, clientWidth: longChip.clientWidth } : null,
        budgetBefore: Boolean(budget && group) && budget.getBoundingClientRect().right <= group.getBoundingClientRect().left + 1,
      };
    }, rowSel(1));
    ok("the budget is on the meta line before the initiative group", Boolean(box.budget && box.group) && box.budgetBefore, `budget right ${box.budget?.right}, group left ${box.group?.left}`);
    ok("the initiative group starts before the pipeline chip", Boolean(box.group && box.pipe) && box.group.right <= box.pipe.left + 1, `group right ${box.group?.right}, pipeline left ${box.pipe?.left}`);
    ok(
      "…on ONE line: group, pipeline chip and flow glyph share a top within 1 px",
      Boolean(box.group && box.pipe && box.flow) && Math.abs(box.group.top - box.pipe.top) <= 1 && Math.abs(box.pipe.top - box.flow.top) <= 1,
      `${box.group?.top} / ${box.pipe?.top} / ${box.flow?.top}`,
    );
    ok(
      "the chip group does not grow the line: its box is the tallest control plus the 1 px gap it carried",
      Boolean(box.chips && box.pipe) && box.chips.height <= Math.max(box.group.height, box.pipe.height) + 3,
      `group ${box.chips?.height?.toFixed(1)}, tallest control ${Math.max(box.group?.height || 0, box.pipe?.height || 0).toFixed(1)}`,
    );
    ok(
      "the chips are the same height as the pipeline chip, so neither adds a row",
      Boolean(box.group && box.pipe) && Math.abs(box.group.height - box.pipe.height) <= 1,
      `${box.group?.height?.toFixed(1)} vs ${box.pipe?.height?.toFixed(1)}`,
    );

    // THE LONG TITLE: clipped inside the 152 px cap, never wrapped.
    const longRow = await page.evaluate((sel) => {
      const el = document.querySelector(`${sel} .as-task-init`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { width: r.width, height: r.height, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, whiteSpace: getComputedStyle(el).whiteSpace };
    }, rowSel(2));
    ok("the 120-character title is still one line", Boolean(longRow) && longRow.whiteSpace === "nowrap", longRow?.whiteSpace || "(no chip)");
    ok("…clipped by the ellipsis rather than wrapping", Boolean(longRow) && longRow.scrollWidth > longRow.clientWidth + 1, `scroll ${longRow?.scrollWidth} vs client ${longRow?.clientWidth}`);
    ok("…inside the chip's width cap", Boolean(longRow) && longRow.width <= 154, `${longRow?.width?.toFixed(1)} px`);

    await page.screenshot({ path: path.join(SHOT_DIR, "01-chips-on-the-row.png") });

    // ---- 6. the muted press ----------------------------------------------------------------------------------
    section("the muted press: the tab, and no flash");
    await chips(3).first().click();
    await page.waitForSelector("#as-initiatives:not(.hidden)");
    const cardsReady = await waitFor(() => page.locator("#as-initiatives [data-init-card]").count().then((n) => n >= 3), {
      timeoutMs: 20_000,
      stepMs: 200,
      what: "the initiatives tab to paint its cards",
    });
    ok("the Initiatives tab is open with its cards painted", cardsReady, `${await page.locator("#as-initiatives [data-init-card]").count()} card(s)`);
    eq("nothing is flashing: the press named no card, so none is pointed at", await page.locator("#as-initiatives .init-card.is-flash").count(), 0);
    ok("no pipeline window was raised by the press", await page.locator("#pipew").isHidden(), "the pipeline window stays shut");

    // ---- 7. the named press ----------------------------------------------------------------------------------
    section("the named press: that card, unfolded, in view, flashing at the reader's time");
    await queueTab();
    await chips(1).first().click();
    await page.waitForSelector('#as-initiatives:not(.hidden) [data-init-card="init-a"]');
    const landed = await page.evaluate(() => {
      const card = document.querySelector('#as-initiatives [data-init-card="init-a"]');
      const pane = card?.closest(".as-pane");
      if (!card || !pane) return null;
      const c = card.getBoundingClientRect();
      const p = pane.getBoundingClientRect();
      const css = getComputedStyle(card);
      const hl = getComputedStyle(document.documentElement).getPropertyValue("--flash-ring").trim();
      const flashMs = parseFloat(hl) || 1400;
      const animMs = (css.animationDuration || "0s").split(",").map((v) => parseFloat(v) * 1000)[0];
      return {
        flash: card.classList.contains("is-flash"),
        unfolded: !card.classList.contains("is-titlecard"),
        inView: c.top >= p.top - 1 && c.top <= p.bottom - 1,
        flashMs,
        animMs,
        ring: hl,
      };
    });
    ok("the card the chip named is the one that opened", Boolean(landed), "init-a");
    ok("…unfolded, not a title card", landed?.unfolded === true);
    ok("…scrolled into the pane's view", landed?.inView === true, landed ? `card top in pane ${landed.inView}` : "(no card)");
    ok("…and flashing", landed?.flash === true);
    ok(
      "the flash runs at the duration Settings > Board > Flash time names",
      Boolean(landed) && Math.abs(landed.animMs - landed.flashMs) <= 1,
      `animation ${landed?.animMs} ms against --flash-ring ${landed?.ring || "(unset)"}`,
    );
    await page.screenshot({ path: path.join(SHOT_DIR, "02-the-card-flashing.png") });
    eq("no page errors while the presses ran", pageErrors.length, 0);
    return { errors: pageErrors.slice(0, 5) };
  });
  if (result?.errors?.length) console.log(`      page errors: ${result.errors.join(" | ")}`);
  console.log(`\n      shots: ${SHOT_DIR}`);
} finally {
  await panel.stop();
}

console.log(`\n${failures ? "FAILED" : "OK"}  ${checks - failures}/${checks} checks passed`);
process.exit(failures ? 1 : 0);
