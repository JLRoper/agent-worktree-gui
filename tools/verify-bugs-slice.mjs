// tools/verify-bugs-slice.mjs - the bug list's five reader decisions, proved by real acts against a real panel.
// HARNESS: LIVE GATE
//
// WHAT THIS IS. Row 1249 carries five decisions the reader made about the landed bug list (row 1248). A claim that the
// store "supports" them is worth nothing, so this harness performs each one and reads back what happened:
//
//   1. ANCHORS AND THE RECHECK. Three entries are anchored to a real fixture repo and pressed once each: one whose
//      snippet is still in its file (present), one whose file is gone but whose snippet lives in another file (moved),
//      one whose snippet the working tree does not carry at all (gone). Each press is read back from the store and the
//      page, and the entry carries the check's own output as its evidence. No entry carries an age badge.
//   2. ONE PRESS FILES A RESEARCH ROW. A press on an entry files a row into the assistant's queue with `kind: research`,
//      against the bug's project and the anchor's file, and the id the queue answers with is written back onto the entry
//      and drawn on it.
//   3. GONE IS A STATUS, NOT A DELETION. The gone entry stays in the list, greyed (opacity measured), with the check's
//      output as its evidence, and the store's total is unchanged.
//   4. AUTHORSHIP SPLITS EDIT FROM STATUS. A note is appended by the page's own caller ("reader", not the finder) and
//      the entry's title and body are byte-identical afterwards; a foreign rewrite is refused by the route, which the
//      route test proves in test/bugs-route.test.js.
//   5. TWO PLACES. The project's header carries its open count, and the global page lists every project's entries and is
//      filtered by project, by severity and by status - each filter pressed and read back as rows. The count rides the
//      OPEN card's own header (queue row 1309: a folded card draws no chip at all, and that absence is asserted first),
//      and it is a button with a box in the tab order, opened with the keyboard because a count a reader cannot reach is
//      the defect this check exists for.
//
// WHAT THIS PROVES ABOUT THE GROUPS (queue row 1771). The tracker opens COLD with one head per project and ZERO drawn
// entries; a press on a head (the whole line, a real button) opens that group's rows and a second press folds it, with
// aria-expanded quoted both ways; the keyboard reaches a head with Tab and opens and closes it with Enter and Space; a
// filter that matches only inside a folded group leaves it folded and says so in the head; the page's own read repaints
// the list and the fold survives; the head of a project with three different statuses names every count and draws the
// repo card's ratio bar with its segments' widths and its text alternative; and a press at 390 keeps the pressed head
// where it was on screen. The rows the rest of this harness counts are the ones those groups draw: it opens them first.
//
// WHAT IT DOES NOT DO: press Promote to a row (that path lands a row only when the reader files the queue's form, and
// pressing it here would file work nobody asked for), or launch a browser window for the reader.
//
//   node tools/verify-bugs-slice.mjs
//   node tools/verify-bugs-slice.mjs --shots docs/reports/bug-list-slice-two
//
// Exit 0 when every check passed, 1 when any failed, 2 when the browser half could not run (no Playwright).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boot, waitForState } from "./panel-testkit.mjs";
import { loadPlaywright, withBrowser } from "./browser.mjs";
import { captureDir } from "./capture-dir.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const at = argv.indexOf("--shots");
const SHOTS = at >= 0 ? path.resolve(REPO, argv[at + 1] || "docs/reports/bug-list-slice-two") : captureDir("bug-list-slice-two", "docs/reports/bug-list-slice-two");

// A GATE THAT CANNOT LAUNCH A BROWSER PROVES NOTHING, and a half-run must not read as a pass.
if (!loadPlaywright()) {
  console.log("BROWSER-HALF-NOT-RUN  no Playwright install on this machine - set PANEL_PLAYWRIGHT_ROOT to a folder holding node_modules/playwright");
  process.exit(2);
}

const failures = [];
let checks = 0;
const check = (ok, what, detail = "") => {
  checks += 1;
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${detail ? `  [${detail}]` : ""}`);
  if (!ok) failures.push(what);
};
const says = (text, want) => String(text || "").includes(want);
const brief = (s, n = 140) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// ---- the fixture: two real repositories, one of them carrying the three anchors -----------------------------------
const dir = mkdtempSync(path.join(os.tmpdir(), "wag-bugs-slice-"));
const alpha = path.join(dir, "repos", "alpha-repo");
const beta = path.join(dir, "repos", "beta-repo");
mkdirSync(path.join(alpha, "src"), { recursive: true });
mkdirSync(path.join(beta, "lib"), { recursive: true });
writeFileSync(path.join(alpha, "src", "keep.js"), 'export const KEPT = "the snippet that stays";\nexport const OTHER = 1;\n', "utf8");
writeFileSync(path.join(alpha, "src", "new.js"), 'export const MOVED_LINE = "this moved to src/new.js";\n', "utf8");
writeFileSync(path.join(alpha, "src", "gone.js"), "export const LAST_LINE = 1;\n", "utf8");
writeFileSync(path.join(beta, "lib", "form.js"), "export function submit() { return 404; }\n", "utf8");
for (const repo of [alpha, beta]) {
  const git = (args) => execFileSync("git", ["-C", repo, "-c", "user.name=Gate", "-c", "user.email=gate@example.invalid", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8", windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  git(["init", "-q", "."]);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "the fixture a re-check reads"]);
}

let panel = null;
let browserRun = null;
try {
  panel = await boot({ dir });
  const base = panel.base;
  await waitForState(base, (s) => (s.projects || []).some((p) => p.name === "alpha-repo") && (s.projects || []).some((p) => p.name === "beta-repo"), "both fixture projects discovered");

  const post = async (route, body) => {
    const r = await fetch(`${base}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  const get = async (route) => {
    const r = await fetch(`${base}${route}`);
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };

  // ---- the entries the page will work ---------------------------------------------------------------------------
  const present = await post("/api/bugs", {
    project: "alpha-repo",
    title: "the save button answers 404 on the second press",
    body: "first press saves; the second answers 404",
    repro: "1. open /settings\n2. press save\n3. press save again",
    severity: "blocker",
    anchor: { file: "src/keep.js", snippet: 'export const KEPT = "the snippet that stays";' },
    found_by: { assistant: "assistant-1", row: "1249" },
  });
  const moved = await post("/api/bugs", {
    project: "alpha-repo",
    title: "the moved line: the reader's own second finding",
    body: "the quoted line lives in another file now",
    severity: "bug",
    anchor: { file: "src/old.js", snippet: 'export const MOVED_LINE = "this moved to src/new.js";' },
    found_by: { assistant: "assistant-1" },
  });
  const gone = await post("/api/bugs", {
    project: "alpha-repo",
    title: "the line the working tree no longer carries",
    body: "this snippet is nowhere in the checkout",
    severity: "clunky",
    anchor: { file: "src/gone.js", snippet: 'const VANISHED = "nowhere";' },
    found_by: { assistant: "assistant-1" },
  });
  const other = await post("/api/bugs", {
    project: "beta-repo",
    title: "the form submits a 404 in beta",
    severity: "blocker",
    anchor: { file: "lib/form.js", snippet: "export function submit() { return 404; }" },
    found_by: { assistant: "assistant-1" },
  });
  const idea = await post("/api/bugs", { project: "beta-repo", title: "an idea for beta's form", severity: "idea" });
  check(present.status === 201 && moved.status === 201 && gone.status === 201 && other.status === 201 && idea.status === 201, "five entries filed, two projects", `ids ${[present, moved, gone, other, idea].map((r) => r.json.bug?.id).join(",")}`);

  const P = present.json.bug.id;
  const M = moved.json.bug.id;
  const G = gone.json.bug.id;

  browserRun = await withBrowser(async ({ page, pageErrors, consoleErrors }) => {
    // ---- STEP 1: the board's own count, and the bar under it -------------------------------------------------
    await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector(".project[data-project='alpha-repo']", { timeout: 30_000 });
    // ROW 1309: THE CHIP RIDES THE OPEN CARD, AND A FOLDED CARD DRAWS NO CHIP AT ALL. The absence is asserted first,
    // because a chip left standing on a folded card is the defect that row exists for; the count is then read on the
    // unfolded card, which is where the chip lives now.
    const foldedChip = await page.evaluate(() => {
      const sec = document.querySelector("section.project[data-project='alpha-repo']");
      return {
        collapsed: Boolean(sec && sec.classList.contains("collapsed")),
        chip: Boolean(sec && sec.querySelector(".btn-bugs[data-bugs-project='alpha-repo']")),
      };
    });
    check(foldedChip.collapsed, "the board still opens with alpha-repo folded", JSON.stringify(foldedChip));
    check(foldedChip.chip === false, "a FOLDED project draws no bugs chip at all", JSON.stringify(foldedChip));
    await page.click("section.project[data-project='alpha-repo'] > .project-head[data-toggle-project]");
    await page.waitForFunction(() => {
      const chip = document.querySelector(".btn-bugs[data-bugs-project='alpha-repo']");
      return chip && !/bugs: \?/.test(chip.textContent || "");
    }, { timeout: 30_000 });
    const chip = await page.evaluate(() => {
      const node = document.querySelector(".btn-bugs[data-bugs-project='alpha-repo']");
      const head = node.closest(".project-head");
      return {
        text: node.textContent.trim(),
        title: node.title,
        tag: node.tagName,
        tabIndex: node.tabIndex,
        w: Math.round(node.getBoundingClientRect().width),
        inSlot: Boolean(node.closest("[data-bugs-slot]")),
        inHead: Boolean(head),
      };
    });
    check(chip.text === "bugs: 3", "the open project's header carries its open count", chip.text);
    check(chip.tag === "BUTTON" && chip.tabIndex >= 0 && chip.w > 0, "the chip is a button with a real box, in the tab order", `${chip.tag} ${chip.w}px tabIndex ${chip.tabIndex}`);
    check(chip.inSlot, "and it is drawn into the card's own chip slot, so its place on the line is one fact");
    const headerBadge = await page.evaluate(() => {
      const badge = document.getElementById("bugs-badge");
      return { hidden: badge.hidden, text: badge.textContent };
    });
    check(headerBadge.hidden === false && headerBadge.text === "5", "the header's Bugs button counts every project's open entries", JSON.stringify(headerBadge));

    // Keyboard, not a synthetic click: focus the chip, press Enter, and the bar is what the press produced.
    await page.focus(".btn-bugs[data-bugs-project='alpha-repo']");
    const focused = await page.evaluate(() => document.activeElement === document.querySelector(".btn-bugs[data-bugs-project='alpha-repo']"));
    check(focused, "the header's count can take focus");
    await page.keyboard.press("Enter");
    await page.waitForSelector("[data-bugs-bar='alpha-repo'] [data-bug-id]", { timeout: 20_000 });
    check(true, "and Enter on it opens the project's bar");
    await page.click("[data-bugs-close='alpha-repo']");
    await page.waitForFunction(() => !document.querySelector("[data-bugs-bar='alpha-repo']"), { timeout: 10_000 });
    mkdirSync(SHOTS, { recursive: true });
    await page.evaluate(() => document.querySelector("section.project[data-project='alpha-repo']")?.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, "bar-1440-open.png") });

    // The card is open already; the mouse path presses the same chip.
    await page.click(".btn-bugs[data-bugs-project='alpha-repo']");
    await page.waitForSelector("[data-bugs-bar='alpha-repo'] [data-bug-id]", { timeout: 20_000 });
    const bar = await page.evaluate(() => {
      const node = document.querySelector("[data-bugs-bar='alpha-repo']");
      return {
        entries: node.querySelectorAll("details.bug-entry").length,
        allBugs: Boolean(node.querySelector("[data-bugs-all]")),
        ages: node.querySelectorAll(".bug-age").length,
        ageText: /\b\d+[smhd] old\b/.test(node.textContent),
      };
    });
    check(bar.entries === 3, "the project's bar lists its three entries", String(bar.entries));
    check(bar.allBugs, "the bar carries the one door to the global page");
    check(bar.ages === 0 && bar.ageText === false, "no age badge is drawn on any entry", `nodes ${bar.ages}`);
    mkdirSync(SHOTS, { recursive: true });
    // Bring the project to the top of the viewport first, so the capture shows the bar and its entries rather than the
    // board's header above them.
    await page.evaluate(() => document.querySelector("section.project[data-project='alpha-repo']")?.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, "bar-1440.png") });

    // ---- STEP 2: the global page, and each filter axis -------------------------------------------------------
    await page.click("[data-bugs-all]");
    await page.waitForSelector("#bugs-page:not([hidden])", { timeout: 20_000 });
    await page.waitForFunction(() => {
      const line = document.querySelector("[data-bugs-page-line]")?.textContent || "";
      return !/reading every project/.test(line);
    }, { timeout: 20_000 });

    // ---- STEP 2A (ROW 1771): THE TRACKER OPENS ON NOTHING, AND A PRESS IS THE WHOLE HEAD ----------------------
    // The reader's ask: each project's group expands or minimises, DEFAULTS TO MINIMISED, the whole head is the press
    // target, aria-expanded and the caret tell the truth, a filter that matches inside a folded group says so rather
    // than opening it, a read that repaints the list keeps the folds, and the keyboard walks the head.
    const headInfo = (project) =>
      page.evaluate((p) => {
        const h = document.querySelector(`[data-bugs-page-head='${p}']`);
        if (!h) return null;
        const body = document.querySelector(`[data-bugs-page-group-body='${p}']`);
        const rect = h.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        return {
          tag: h.tagName,
          expanded: h.getAttribute("aria-expanded"),
          chev: (h.querySelector(".chev")?.textContent || "").trim(),
          controls: h.getAttribute("aria-controls") || "",
          label: h.getAttribute("aria-label") || "",
          body: Boolean(body),
          bodyRows: body ? body.querySelectorAll("[data-bugs-page-row]").length : 0,
          w: Math.round(rect.width),
          hh: Math.round(rect.height),
          hitIsHead: Boolean(hit && hit.closest("[data-bugs-page-head]") === h),
          tabIndex: h.tabIndex,
        };
      }, project);
    const drawnRows = () => page.evaluate(() => document.querySelectorAll("[data-bugs-page-row]").length);
    const headsNow = () => page.evaluate(() => [...document.querySelectorAll("[data-bugs-page-head]")].map((n) => n.getAttribute("data-bugs-page-head")));

    const coldAlpha = await headInfo("alpha-repo");
    const coldBeta = await headInfo("beta-repo");
    const coldHeads = await headsNow();
    const coldRows = await drawnRows();
    check(coldRows === 0, "the tracker opens COLD with ZERO entries drawn: every group starts folded", `${coldRows} rows`);
    check(coldHeads.join(",") === "alpha-repo,beta-repo", "and one head per project, in the store's order", coldHeads.join(","));
    check(coldAlpha?.expanded === "false" && coldBeta?.expanded === "false", "both heads say aria-expanded=false", `${coldAlpha?.expanded}/${coldBeta?.expanded}`);
    check(coldAlpha?.chev === "\u25b8" && coldBeta?.chev === "\u25b8", "and both carets point right", `[${coldAlpha?.chev}][${coldBeta?.chev}]`);
    check(coldAlpha?.body === false && coldAlpha?.bodyRows === 0, "a folded group has NO body in the DOM: its entries are not drawn, not merely hidden");
    check(coldAlpha?.tag === "BUTTON" && coldAlpha?.tabIndex === 0, "a head is a real button in the tab order", `${coldAlpha?.tag} tabIndex ${coldAlpha?.tabIndex}`);
    check(coldAlpha?.hitIsHead && coldAlpha.w > 80, "the WHOLE head is the press target: a point at its centre is the head, not a chevron", `${coldAlpha?.w}x${coldAlpha?.hh}, hit ${coldAlpha?.hitIsHead}`);
    check(says(coldAlpha?.label, "alpha-repo: 3 entries") && says(coldAlpha?.label, "Press to open its entries"), "the head's accessible name says what it holds and what a press does", brief(coldAlpha?.label, 90));

    // THE KEYBOARD WALK, from the caret the page opens on: Tab to the head, Enter to open, Space to close.
    let tabs = 0;
    let onBeta = false;
    for (; tabs < 10 && !onBeta; tabs += 1) {
      await page.keyboard.press("Tab");
      onBeta = await page.evaluate(() => document.activeElement?.getAttribute?.("data-bugs-page-head") === "beta-repo");
    }
    check(onBeta, "Tab reaches a group head from the page's own opening caret", `${tabs} tab(s)`);
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 2, { timeout: 5_000 });
    const keyOpen = await headInfo("beta-repo");
    check(keyOpen.expanded === "true" && keyOpen.chev === "\u25be" && keyOpen.bodyRows === 2, "Enter on the focused head opens that group: aria-expanded true, the caret turned, two rows", `${keyOpen.expanded} ${keyOpen.chev} ${keyOpen.bodyRows} rows`);
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 0, { timeout: 5_000 });
    const keyShut = await headInfo("beta-repo");
    check(keyShut.expanded === "false" && keyShut.chev === "\u25b8" && keyShut.bodyRows === 0, "Space folds it again: aria-expanded false, the caret back to the right", `${keyShut.expanded} ${keyShut.chev}`);
    check(await page.evaluate(() => document.activeElement?.getAttribute?.("data-bugs-page-head") === "beta-repo"), "and the caret stayed on the head both times");

    // A PRESS WITH THE MOUSE, on the same whole line.
    await page.click("[data-bugs-page-head='alpha-repo']");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 3, { timeout: 5_000 });
    const mouseOpen = await headInfo("alpha-repo");
    const otherFolded = await headInfo("beta-repo");
    check(mouseOpen.expanded === "true" && mouseOpen.bodyRows === 3 && mouseOpen.controls === "bugs-page-group-alpha-repo", "a press opens THAT group: aria-expanded true, its body under the id its head controls", `${mouseOpen.expanded}, ${mouseOpen.bodyRows} rows, ${mouseOpen.controls}`);
    check((await drawnRows()) === 3, "the drawn row count is that group's three entries and no other project's", String(await drawnRows()));
    check(otherFolded.expanded === "false" && otherFolded.bodyRows === 0, "every other group stays folded");
    check(await page.evaluate(() => document.activeElement?.getAttribute?.("data-bugs-page-head") === "alpha-repo"), "the press leaves the caret on the head it pressed");
    await page.click("[data-bugs-page-head='alpha-repo']");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 0, { timeout: 5_000 });
    const mouseShut = await headInfo("alpha-repo");
    check(mouseShut.expanded === "false" && mouseShut.chev === "\u25b8", "a SECOND press folds it: aria-expanded false, the caret back to the right", `${mouseShut.expanded} ${mouseShut.chev}`);

    // A FILTER THAT MATCHES INSIDE A FOLDED GROUP: the head says so, and the group stays as the reader left it.
    await page.fill("[data-bugs-page-filter='q']", "moved");
    await page.waitForFunction(() => /match, folded/.test(document.querySelector("[data-bugs-page-head='alpha-repo']")?.textContent || ""), { timeout: 5_000 });
    const filteredInFold = await page.evaluate(() => ({
      heads: [...document.querySelectorAll("[data-bugs-page-head]")].map((n) => n.getAttribute("data-bugs-page-head")),
      rows: document.querySelectorAll("[data-bugs-page-row]").length,
      head: (document.querySelector("[data-bugs-page-head='alpha-repo']")?.textContent || "").replace(/\s+/g, " ").trim(),
      match: document.querySelector("[data-bugs-page-head='alpha-repo']")?.getAttribute("data-bugs-page-match") || "",
      line: document.querySelector("[data-bugs-page-line]")?.textContent.trim() || "",
    }));
    check(filteredInFold.heads.join(",") === "alpha-repo" && filteredInFold.rows === 0, "a filter matching only inside a folded group draws the head and NO row", `${filteredInFold.heads.join(",")} / ${filteredInFold.rows} rows`);
    check(says(filteredInFold.head, "alpha-repo - 1 of 3 entries match, folded"), "and the head SAYS the match is inside it, without opening it", brief(filteredInFold.head, 80));
    check(filteredInFold.match === "1" && says(filteredInFold.line, "1 of 5 entries shown"), "the head is marked narrowed and the line counts the matching ENTRIES", `${filteredInFold.match} / ${filteredInFold.line}`);
    await page.fill("[data-bugs-page-filter='q']", "");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-head]").length === 2, { timeout: 5_000 });

    // A READ THAT REPAINTS THE LIST, the way the page's own read does after a write and on `wag:bugs-changed`: the fold
    // is the PAGE's state, so the new markup is drawn with the group still open.
    await page.click("[data-bugs-page-head='alpha-repo']");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 3, { timeout: 5_000 });
    await page.evaluate(() => {
      document.querySelector("[data-bugs-page-head='alpha-repo']").dataset.beforeRead = "1";
      window.refreshBugsPage();
    });
    await page.waitForFunction(() => {
      const head = document.querySelector("[data-bugs-page-head='alpha-repo']");
      return head && head.dataset.beforeRead !== "1";
    }, { timeout: 20_000 });
    const afterRead = await headInfo("alpha-repo");
    check(afterRead.expanded === "true" && afterRead.bodyRows === 3 && (await drawnRows()) === 3, "after the page's own read repaints every head, the open group is STILL open", `${afterRead.expanded}, ${afterRead.bodyRows} rows`);

    // Both groups open, so the rest of this harness reads rows the way it always has.
    await page.click("[data-bugs-page-head='beta-repo']");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 5, { timeout: 5_000 });
    check(true, "both groups opened: five entries on the page for the filter and re-check steps below");

    const allRows = () => page.evaluate(() => [...document.querySelectorAll("[data-bugs-page-row]")].map((n) => n.dataset.bugsPageRow));
    const total = await page.evaluate(() => document.querySelectorAll("[data-bugs-page-row]").length);
    check(total === 5, "the page lists every project's entries", String(total));

    await page.selectOption("[data-bugs-page-filter='project']", "alpha-repo");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 3, { timeout: 10_000 });
    const byProject = await allRows();
    check(byProject.every((p) => p === "alpha-repo") && byProject.length === 3, "filtered by project: only alpha-repo's three", byProject.join(","));

    await page.selectOption("[data-bugs-page-filter='project']", "");
    await page.selectOption("[data-bugs-page-filter='severity']", "blocker");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 2, { timeout: 10_000 });
    const bySeverity = await page.evaluate(() => [...document.querySelectorAll("[data-bugs-page-row] details.bug-entry")].map((n) => n.className));
    check(bySeverity.length === 2 && bySeverity.every((c) => c.includes("sev-blocker")), "filtered by severity: the two blockers", bySeverity.join(" | "));

    await page.selectOption("[data-bugs-page-filter='severity']", "");
    await page.selectOption("[data-bugs-page-filter='status']", "open");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 5, { timeout: 10_000 });
    const allOpen = await page.evaluate(() => [...document.querySelectorAll("[data-bugs-page-row] details.bug-entry")].map((n) => n.className));
    check(allOpen.every((c) => c.includes("status-open")), "filtered by status open: every entry before the checks", String(allOpen.length));
    await page.selectOption("[data-bugs-page-filter='status']", "");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 5, { timeout: 10_000 });
    await page.screenshot({ path: path.join(SHOTS, "page-1440.png") });

    // ---- STEP 3: the re-check answers present, moved and gone ------------------------------------------------
    const openEntry = async (project, id) => {
      const sel = `[data-bugs-page-row='${project}'] details.bug-entry[data-bug-id='${id}']`;
      const isOpen = await page.evaluate((s) => document.querySelector(s)?.hasAttribute("open"), sel);
      if (!isOpen) await page.click(`${sel} > summary`);
      await page.waitForFunction((s) => document.querySelector(s)?.hasAttribute("open"), sel, { timeout: 5_000 });
      return sel;
    };
    const pressRecheck = async (project, id) => {
      const sel = await openEntry(project, id);
      await page.click(`${sel} [data-bug-recheck]`);
      await page.waitForFunction((s) => Boolean(document.querySelector(`${s} .bug-check-output`)), sel, { timeout: 20_000 });
      return page.evaluate((s) => {
        const node = document.querySelector(s);
        return {
          status: node.querySelector(".bug-status")?.textContent.trim(),
          checked: node.querySelector(".bug-checked")?.textContent.trim(),
          output: node.querySelector(".bug-check-output")?.textContent || "",
          entryClass: node.className,
          opacity: getComputedStyle(node).opacity,
        };
      }, sel);
    };

    const p1 = await pressRecheck("alpha-repo", P);
    check(p1.checked === "checked: present" && says(p1.output, "answer: present"), "one press on the present entry answers present, with its own output", p1.checked);
    const p2 = await pressRecheck("alpha-repo", M);
    check(p2.checked === "checked: moved" && says(p2.output, "answer: moved") && says(p2.output, "src/new.js"), "one press on the moved entry answers moved, naming the file it is in now", p2.checked);
    const p3 = await pressRecheck("alpha-repo", G);
    check(p3.status === "gone" && p3.checked === "checked: gone", "the gone entry becomes status gone", `${p3.status} / ${p3.checked}`);
    check(says(p3.output, "answer: gone") && says(p3.output, "search: no match"), "gone carries the check's own output as its evidence");
    check(p3.entryClass.includes("status-gone") && Number(p3.opacity) < 1, "the gone entry is drawn greyed, not removed", `opacity ${p3.opacity}`);
    const goneStillListed = await page.evaluate((id) => Boolean(document.querySelector(`details.bug-entry[data-bug-id='${id}']`)), G);
    check(goneStillListed, "the gone entry is still in the list");

    // ---- STEP 4: one press files a RESEARCH row, and its id lands on the entry --------------------------------
    const sel = await openEntry("alpha-repo", P);
    await page.click(`${sel} [data-bug-research]`);
    await page.waitForFunction((s) => /research row \d+/.test(document.querySelector(s)?.textContent || ""), sel, { timeout: 20_000 });
    const researchLine = await page.evaluate((s) => document.querySelector(`${s} .bug-researchref`)?.textContent.trim(), sel);
    check(/^research row \d+( in assistant-1)?$/.test(researchLine || ""), "the entry shows the research row it became", researchLine);
    const queue = await get("/api/assistant/queue?assistantId=assistant-1");
    const rows = (queue.json.queue?.tasks || []).filter((t) => String(t.kind || "") === "research");
    const filed = rows.find((t) => String(t.title || "").startsWith("research: the save button answers 404"));
    check(Boolean(filed), "the queue holds a RESEARCH row for that entry", `${rows.length} research row(s)`);
    check(String(filed?.kind) === "research" && !String(filed?.kind || "").startsWith("implementation"), "the row's stated kind is research, not implementation", String(filed?.kind));
    check(String(filed?.project || "") === "alpha-repo", "the row is filed against the bug's own project", String(filed?.project));
    check(JSON.stringify(filed?.files || []) === JSON.stringify(["src/keep.js"]), "the row names the anchor's file", JSON.stringify(filed?.files || []));
    const researchId = String(filed?.id ?? "");
    check(researchLine.includes(researchId), "the id drawn on the entry is the id the queue answered with", `${researchLine} vs ${researchId}`);

    // ---- STEP 5: a note by a non-author, with the entry's text unchanged -------------------------------------
    const before = (await get(`/api/bugs?project=alpha-repo`)).json.bugs.find((b) => b.id === M);
    const movedSel = await openEntry("alpha-repo", M);
    await page.fill(`${movedSel} [data-bug-note-text]`, "I disagree: the line moved for a reason, see the commit");
    await page.click(`${movedSel} [data-bug-note-send]`);
    await page.waitForFunction((s) => /I disagree: the line moved for a reason/.test(document.querySelector(s)?.textContent || ""), movedSel, { timeout: 20_000 });
    const note = await page.evaluate((s) => {
      const row = document.querySelector(`${s} .bug-note-row`);
      return { by: row?.querySelector(".bug-note-by")?.textContent.trim(), text: row?.querySelector(".bug-note-text")?.textContent.trim() };
    }, movedSel);
    check(note.by === "reader" && note.text.startsWith("I disagree:"), "a note appended by a non-author carries its author and its text", `${note.by}: ${brief(note.text, 50)}`);
    const after = (await get("/api/bugs?project=alpha-repo")).json.bugs.find((b) => b.id === M);
    check(after.title === before.title && after.body === before.body && after.repro === before.repro, "the entry's own text is unchanged by the note");
    check(Array.isArray(after.notes) && after.notes.length === 1, "the note is on the entry, not written over it", `${after.notes?.length} note(s)`);

    // ---- STEP 6: the filter by status now finds the gone entry, and the page never shows an age --------------
    await page.selectOption("[data-bugs-page-filter='status']", "gone");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 1, { timeout: 10_000 });
    const goneOnly = await page.evaluate(() => [...document.querySelectorAll("[data-bugs-page-row] details.bug-entry")].map((n) => n.className));
    check(goneOnly.length === 1 && goneOnly[0].includes("status-gone"), "filtered by status gone: exactly the greyed entry", goneOnly.join("|"));
    await page.screenshot({ path: path.join(SHOTS, "page-gone-1440.png") });
    const ages = await page.evaluate(() => ({
      nodes: document.querySelectorAll(".bug-age").length,
      text: /\b\d+[smhd] old\b/.test(document.getElementById("bugs-page").textContent || ""),
    }));
    check(ages.nodes === 0 && ages.text === false, "no age badge anywhere on the page");

    // ---- STEP 6A (ROW 1771): THE HEAD'S COUNTS BY STATUS AND THE RATIO BAR, ON A MIXED PROJECT -----------------
    // alpha-repo now holds a gone entry, an open one, and a third this gate sets to fixed with the entry's own status
    // control: three different statuses, so the head cannot be reading an assumed pair.
    await page.selectOption("[data-bugs-page-filter='status']", "");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 5, { timeout: 10_000 });
    const fixedSel = `[data-bugs-page-row='alpha-repo'] details.bug-entry[data-bug-id='${M}']`;
    await page.evaluate((s) => {
      const node = document.querySelector(s);
      if (node && !node.open) node.open = true;
    }, fixedSel);
    await page.selectOption(`${fixedSel} [data-bug-status='alpha-repo']`, "fixed");
    await page.waitForFunction((s) => String(document.querySelector(s)?.className || "").includes("status-fixed"), fixedSel, { timeout: 20_000 });
    const mixed = await page.evaluate(() => {
      const head = document.querySelector("[data-bugs-page-head='alpha-repo']");
      const bar = head.querySelector("[data-bugs-page-bar]");
      const track = bar.querySelector(".tally-track");
      return {
        head: (head.textContent || "").replace(/\s+/g, " ").trim(),
        statuses: head.querySelector("[data-bugs-page-statuses]")?.textContent.trim() || "",
        label: head.getAttribute("aria-label") || "",
        expanded: head.getAttribute("aria-expanded"),
        barLabel: bar.getAttribute("aria-label") || "",
        barTitle: bar.getAttribute("title") || "",
        track: Math.round(track.getBoundingClientRect().width * 10) / 10,
        segs: [...bar.querySelectorAll(".tally-seg")].map((n) => ({
          cls: String(n.className).replace("tally-seg ", ""),
          grow: n.style.flexGrow,
          w: Math.round(n.getBoundingClientRect().width * 10) / 10,
        })),
      };
    });
    check(says(mixed.statuses, "1 open") && says(mixed.statuses, "1 fixed") && says(mixed.statuses, "1 gone"), "the folded head names the count in EVERY status the store carries for this project", mixed.statuses);
    check(says(mixed.head, "alpha-repo - 3 entries"), "and keeps the project's total", brief(mixed.head, 80));
    check(says(mixed.label, "1 open") && says(mixed.label, "1 fixed") && says(mixed.label, "1 gone"), "the head's accessible name carries the same counts", brief(mixed.label, 110));
    check(
      mixed.segs.map((s) => s.cls).join(",") === "tal-merged,tal-unmerged,tal-dirty",
      "the bar draws one segment per non-zero status, in the repo card's slot order (settled, outstanding, attention)",
      mixed.segs.map((s) => `${s.cls}@${s.w}px`).join(" "),
    );
    check(mixed.segs.every((s) => s.grow === "1") && mixed.track > 50, "equal counts get equal widths in the repo card's 64px track", `track ${mixed.track}px, segments ${mixed.segs.map((s) => s.w).join("/")}px`);
    check(says(mixed.barLabel, "the status split of alpha-repo's 3 entries, left to right: 1 fixed, 1 open, 1 gone"), "the bar's TEXT ALTERNATIVE names every count, in the order it draws them", mixed.barLabel);
    check(mixed.barTitle === mixed.barLabel, "and the same words ride its title, so a hover and a screen reader agree");
    await page.screenshot({ path: path.join(SHOTS, "page-heads-1771.png") });

    // ---- STEP 7: 390, and the bar at 390 -------------------------------------------------------------------
    await page.selectOption("[data-bugs-page-filter='status']", "");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 5, { timeout: 10_000 });
    const overflow = await page.evaluate(() => {
      const node = document.getElementById("bugs-page");
      const doc = document.documentElement;
      return { page: node.scrollWidth - node.clientWidth, doc: doc.scrollWidth - doc.clientWidth, filters: [...document.querySelectorAll("[data-bugs-page-filter]")].map((n) => Math.round(n.getBoundingClientRect().width)) };
    });
    check(overflow.page <= 1 && overflow.doc <= 1, "the global page fits 390 with no horizontal scroll", JSON.stringify(overflow));

    // ROW 1771 AT 390: A PRESS DOES NOT LOSE THE READER'S PLACE. The list scrolls at this width, so a head is pressed
    // from the bottom of it. Nothing above a pressed head is redrawn, so the head's offset IN THE LIST must not move; the
    // scroller keeps the reader's scroll and gives back only the room its own shorter content no longer has; and the head
    // stays on screen with the caret on it.
    const place = await page.evaluate(() => {
      const list = document.querySelector("[data-bugs-page-list]");
      list.scrollTop = list.scrollHeight;
      const head = document.querySelector("[data-bugs-page-head='beta-repo']");
      const listBox = list.getBoundingClientRect();
      const box = head.getBoundingClientRect();
      return { offset: box.top - listBox.top + list.scrollTop, scroll: list.scrollTop, room: list.scrollHeight - list.clientHeight };
    });
    await page.click("[data-bugs-page-head='beta-repo']");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 3, { timeout: 5_000 });
    const kept = await page.evaluate(() => {
      const list = document.querySelector("[data-bugs-page-list]");
      const head = document.querySelector("[data-bugs-page-head='beta-repo']");
      const listBox = list.getBoundingClientRect();
      const box = head.getBoundingClientRect();
      return {
        offset: box.top - listBox.top + list.scrollTop,
        scroll: list.scrollTop,
        max: list.scrollHeight - list.clientHeight,
        visible: box.top >= listBox.top - 1 && box.bottom <= listBox.bottom + 1,
        focused: document.activeElement === head,
        expanded: head.getAttribute("aria-expanded"),
      };
    });
    check(place.room > 0, "the list really scrolls at 390, so the place below is a real test", `scrollable by ${Math.round(place.room)}px`);
    check(Math.abs(kept.offset - place.offset) <= 1, "a press at 390 moves NOTHING above the head: the reader's place in the list is kept", `head at ${Math.round(place.offset)}px in the list -> ${Math.round(kept.offset)}px`);
    check(kept.scroll === Math.min(place.scroll, kept.max), "the scroller keeps the reader's scroll, giving back only the room its shorter content no longer has", `scroll ${Math.round(place.scroll)} -> ${Math.round(kept.scroll)} of ${Math.round(kept.max)}`);
    check(kept.visible && kept.focused, "the pressed head is still on screen, with the caret on it", `visible ${kept.visible}, focused ${kept.focused}`);
    check(kept.expanded === "false" && (await drawnRows()) === 3, "the group folded, and only its own rows left the page", `${kept.expanded} / ${await drawnRows()} rows`);
    await page.click("[data-bugs-page-head='beta-repo']");
    await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 5, { timeout: 5_000 });

    await page.screenshot({ path: path.join(SHOTS, "page-390.png") });
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.getElementById("bugs-page")?.hidden === true, { timeout: 5_000 });
    check(true, "Escape closes the page");
    await page.waitForSelector("[data-bugs-bar='alpha-repo']", { timeout: 10_000 });
    const bar390 = await page.evaluate(() => {
      const node = document.querySelector("[data-bugs-bar='alpha-repo']");
      return { overflow: node.scrollWidth - node.clientWidth, width: Math.round(node.getBoundingClientRect().width) };
    });
    check(bar390.overflow <= 1, "the project's bar fits 390 with no horizontal scroll", JSON.stringify(bar390));
    // ---- STEP 8: a promotion keeps the repro's steps as separate items (queue row 1286) ----------------------
    // The gate's panel is disposable, so pressing the one action the reader normally presses by hand is safe HERE.
    // What it proves is that the pre-filled textarea's lines reach the queue file unchanged, at 390, from the bar.
    const barSel = `[data-bugs-bar='alpha-repo'] details.bug-entry[data-bug-id='${P}']`;
    await page.waitForSelector(`${barSel} [data-bug-promote]`, { state: "attached", timeout: 10_000 });
    await page.evaluate((s) => {
      const node = document.querySelector(s);
      if (node && !node.open) node.open = true;
    }, barSel);
    const idsBefore = new Set(((await get("/api/assistant/queue?assistantId=assistant-1")).json.queue?.tasks || []).map((t) => Number(t.id)));
    await page.click(`${barSel} [data-bug-promote]`);
    // The form's arrival replaces the bar, and a replaced `<details>` fires a toggle that closes the entry: reopen it.
    await page.waitForSelector(`${barSel} [data-bug-promote-detail]`, { state: "attached", timeout: 10_000 });
    await page.evaluate((s) => {
      const node = document.querySelector(s);
      if (node && !node.open) node.open = true;
    }, barSel);
    const box = await page.evaluate((s) => {
      const node = document.querySelector(`${s} [data-bug-promote-detail]`);
      return { tag: node?.tagName || "", rows: Number(node?.rows) || 0, lines: String(node?.value || "").split("\n") };
    }, barSel);
    check(box.tag === "TEXTAREA", "the promote form's detail is a textarea, so a line break survives the control", box.tag);
    check(box.lines.length === 5 && box.lines[1] === "repro:" && box.lines[2] === "1. open /settings", "pre-filled with the body, a repro heading and the first step on its own line", JSON.stringify(box.lines));
    await page.evaluate(() => document.querySelector(`[data-bugs-bar='alpha-repo'] [data-bug-promote-form]`)?.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(200);
    await page.screenshot({ path: path.join(SHOTS, "promote-form-390.png") });
    await page.click(`${barSel} [data-bug-promote-file]`);
    let promoted = null;
    for (let i = 0; i < 40 && !promoted; i += 1) {
      const now = (await get("/api/assistant/queue?assistantId=assistant-1")).json.queue?.tasks || [];
      promoted = now.find((t) => !idsBefore.has(Number(t.id)) && String(t.title || "") === "the save button answers 404 on the second press") || null;
      if (!promoted) await page.waitForTimeout(250);
    }
    check(Boolean(promoted), "File the row files one row");
    const promotedLines = String(promoted?.detail || "").split("\n");
    check(promotedLines.length === box.lines.length && promotedLines[2] === "1. open /settings" && promotedLines[3] === "2. press save", "the row the queue wrote carries the steps as separate lines, not one flattened sentence", JSON.stringify(promotedLines));
    check(!String(promoted?.detail || "").includes(" ; "), "and no step is joined to the next with a separator");


    await page.evaluate(() => document.querySelector("section.project[data-project='alpha-repo']")?.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, "bar-390.png") });

    // ---- ROW 1309 AT 390: a folded project draws no chip, and the open card's chip draws the count it holds ---------
    await page.click("[data-bugs-close='alpha-repo']");
    await page.waitForFunction(() => !document.querySelector("[data-bugs-bar='alpha-repo']"), { timeout: 10_000 });
    await page.evaluate(() => {
      const sec = document.querySelector("section.project[data-project='alpha-repo']");
      if (sec && !sec.classList.contains("collapsed")) sec.querySelector(".project-head[data-toggle-project]")?.click();
    });
    await page.waitForFunction(() => document.querySelector("section.project[data-project='alpha-repo']")?.classList.contains("collapsed"), { timeout: 10_000 });
    const foldedNoChip = await page.evaluate(() => Boolean(document.querySelector("section.project[data-project='alpha-repo'] .btn-bugs[data-bugs-project='alpha-repo']")));
    check(foldedNoChip === false, "at 390 a folded project draws no bug chip at all", String(foldedNoChip));
    await page.click("section.project[data-project='alpha-repo'] > .project-head[data-toggle-project]");
    await page.waitForFunction(() => {
      const chip = document.querySelector(".btn-bugs[data-bugs-project='alpha-repo']");
      return chip && !/bugs: \?/.test(chip.textContent || "");
    }, { timeout: 20_000 });
    // The count it must draw is the store's own open count AT THIS MOMENT: one entry was rechecked to `gone` and another
    // set to `fixed` above, so the chip's number is read from the store rather than assumed.
    const openNow = (await get("/api/bugs?project=alpha-repo")).json.counts?.open;
    const chip390 = await page.evaluate(() => {
      const chip = document.querySelector(".btn-bugs[data-bugs-project='alpha-repo']");
      const box = chip.getBoundingClientRect();
      const doc = document.documentElement;
      return { w: Math.round(box.width), h: Math.round(box.height), right: Math.round(box.right), text: chip.textContent.trim(), slot: Boolean(chip.closest("[data-bugs-slot]")), docOverflow: doc.scrollWidth - doc.clientWidth };
    });
    check(chip390.w > 0 && chip390.h > 0 && chip390.text === `bugs: ${openNow}`, "at 390 the open card draws its open count in the chip slot", `${JSON.stringify(chip390)} vs open ${openNow}`);
    check(chip390.docOverflow <= 1 && chip390.right <= 391, "and the chip fits the 390 width with no horizontal scroll", JSON.stringify(chip390));
    // 390's chrome is tall and the head is sticky, so `scrollIntoView` can park it under the bar: scroll by arithmetic
    // and leave most of the window below the head.
    await page.evaluate(() => {
      const sec = document.querySelector("section.project[data-project='alpha-repo']");
      if (!sec) return;
      const top = sec.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, Math.max(0, top - window.innerHeight * 0.5));
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, "bar-390-open.png") });

    return { pageErrors, consoleErrors };
  }, { viewport: { width: 1440, height: 900 } });

  const { pageErrors, consoleErrors } = browserRun || {};
  check((pageErrors || []).length === 0, "the page raised no uncaught error", JSON.stringify(pageErrors || []).slice(0, 400));
  check((consoleErrors || []).length === 0, "the page logged no console error", JSON.stringify(consoleErrors || []).slice(0, 400));
} catch (err) {
  check(false, "the harness itself ran to the end", String((err && err.stack) || err).slice(0, 600));
} finally {
  // NOT AWAITED: the sandbox's child is unref'd by the kit (a gate must never be parked by the panel it booted), so
  // awaiting its exit can leave this file on an unsettled promise. It is told to stop and the process exits below.
  if (panel) panel.stop().catch(() => {});
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    /* a held file on Windows is not the gate's finding */
  }
}

console.log(`
-- ${checks} checks, ${failures.length} failed`);
if (failures.length) {
  console.log(`FAIL  ${failures.length} check${failures.length === 1 ? "" : "s"} failed:`);
  for (const one of failures) console.log(`      - ${one}`);
  console.log(`THE BUG LIST'S FIVE DECISIONS ARE NOT PROVED. Captures, if any were taken: ${SHOTS}`);
  process.exit(1);
}
console.log(`PASS  the five decisions, by real acts. Captures: ${SHOTS}`);
process.exit(0);
