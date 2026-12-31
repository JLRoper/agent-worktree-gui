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
//      FOLD header, so a COLLAPSED project still says how many open bugs it holds (queue row 1285): measured folded at
//      1440 and at 390, focused and opened with the keyboard, because a chip a reader cannot see or reach is the defect
//      this check exists for.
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
    await page.waitForFunction(() => {
      const chip = document.querySelector(".btn-bugs[data-bugs-project='alpha-repo']");
      return chip && !/bugs: \?/.test(chip.textContent || "");
    }, { timeout: 30_000 });
    const chip = await page.evaluate(() => {
      const node = document.querySelector(".btn-bugs[data-bugs-project='alpha-repo']");
      return { text: node.textContent.trim(), title: node.title };
    });
    check(chip.text === "bugs: 3", "the project's header carries its open count", chip.text);
    const headerBadge = await page.evaluate(() => {
      const badge = document.getElementById("bugs-badge");
      return { hidden: badge.hidden, text: badge.textContent };
    });
    check(headerBadge.hidden === false && headerBadge.text === "5", "the header's Bugs button counts every project's open entries", JSON.stringify(headerBadge));

    // ROW 1285: THE FOLDED PROJECT STILL SAYS ITS COUNT. The chip rides the fold header now, so it has a box, a name and
    // a place in the tab order while the section is collapsed - the three things the meta-line version lost.
    const folded = await page.evaluate(() => {
      const sec = document.querySelector("section.project[data-project='alpha-repo']");
      const chip = sec ? sec.querySelector(".btn-bugs[data-bugs-project='alpha-repo']") : null;
      const head = chip ? chip.closest(".project-head") : null;
      const box = chip ? chip.getBoundingClientRect() : { width: 0, height: 0 };
      return {
        collapsed: Boolean(sec && sec.classList.contains("collapsed")),
        inFoldHead: Boolean(head && head.hasAttribute("data-toggle-project")),
        w: Math.round(box.width),
        h: Math.round(box.height),
        text: chip ? chip.textContent.trim() : "",
        tabIndex: chip ? chip.tabIndex : -1,
        role: chip ? chip.tagName : "",
      };
    });
    check(folded.collapsed, "the board still opens with alpha-repo folded", JSON.stringify(folded));
    check(folded.inFoldHead && folded.w > 0 && folded.h > 0, "a FOLDED project draws its bug count on the fold header, with a real box", `${folded.w}x${folded.h}`);
    check(folded.text === "bugs: 3", "and the folded count is the open count", folded.text);
    check(folded.role === "BUTTON" && folded.tabIndex >= 0, "the chip is a button in the tab order", `${folded.role} tabIndex ${folded.tabIndex}`);
    // Keyboard, not a synthetic click: focus the chip, press Enter, and the bar is what the press produced.
    await page.focus(".btn-bugs[data-bugs-project='alpha-repo']");
    const focused = await page.evaluate(() => document.activeElement === document.querySelector(".btn-bugs[data-bugs-project='alpha-repo']"));
    check(focused, "the folded header's count can take focus");
    await page.keyboard.press("Enter");
    await page.waitForSelector("[data-bugs-bar='alpha-repo'] [data-bug-id]", { timeout: 20_000 });
    check(true, "and Enter on it opens the project's bar, with the project still folded");
    await page.click("[data-bugs-close='alpha-repo']");
    await page.waitForFunction(() => !document.querySelector("[data-bugs-bar='alpha-repo']"), { timeout: 10_000 });
    mkdirSync(SHOTS, { recursive: true });
    await page.evaluate(() => document.querySelector("section.project[data-project='alpha-repo']")?.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, "bar-1440-folded.png") });

    // The board opens with its projects folded; unfold before pressing the chip in the mouse path below.
    await page.evaluate(() => {
      for (const head of document.querySelectorAll("section.project.collapsed > .project-head[data-toggle-project]")) head.click();
    });
    await page.waitForFunction(() => {
      const chip = document.querySelector(".btn-bugs[data-bugs-project='alpha-repo']");
      return chip && chip.getBoundingClientRect().width > 0;
    }, { timeout: 10_000 });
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

    // ---- ROW 1285 AT 390: the same three facts at the narrow width, with the project folded ----------------------
    await page.click("[data-bugs-close='alpha-repo']");
    await page.waitForFunction(() => !document.querySelector("[data-bugs-bar='alpha-repo']"), { timeout: 10_000 });
    await page.evaluate(() => {
      const sec = document.querySelector("section.project[data-project='alpha-repo']");
      if (sec && !sec.classList.contains("collapsed")) sec.querySelector(".project-head[data-toggle-project]")?.click();
    });
    await page.waitForFunction(() => document.querySelector("section.project[data-project='alpha-repo']")?.classList.contains("collapsed"), { timeout: 10_000 });
    const folded390 = await page.evaluate(() => {
      const sec = document.querySelector("section.project[data-project='alpha-repo']");
      const chip = sec ? sec.querySelector(".btn-bugs[data-bugs-project='alpha-repo']") : null;
      const box = chip ? chip.getBoundingClientRect() : { width: 0, height: 0, right: 0 };
      const doc = document.documentElement;
      return { w: Math.round(box.width), h: Math.round(box.height), right: Math.round(box.right), text: chip ? chip.textContent.trim() : "", docOverflow: doc.scrollWidth - doc.clientWidth };
    });
    // The count it must draw is the store's own open count AT THIS MOMENT: one entry was rechecked to `gone` above.
    const openNow = (await get("/api/bugs?project=alpha-repo")).json.counts?.open;
    check(folded390.w > 0 && folded390.h > 0 && folded390.text === `bugs: ${openNow}`, "at 390 a folded project still draws its open count", `${JSON.stringify(folded390)} vs open ${openNow}`);
    check(folded390.docOverflow <= 1 && folded390.right <= 391, "and the folded count fits the 390 width with no horizontal scroll", JSON.stringify(folded390));
    // 390's chrome is tall and the head is sticky, so `scrollIntoView` can park it under the bar: scroll by arithmetic
    // and leave most of the window below the head.
    await page.evaluate(() => {
      const sec = document.querySelector("section.project[data-project='alpha-repo']");
      if (!sec) return;
      const top = sec.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, Math.max(0, top - window.innerHeight * 0.5));
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(SHOTS, "bar-390-folded.png") });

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
