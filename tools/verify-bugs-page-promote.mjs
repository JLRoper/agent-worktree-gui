// tools/verify-bugs-page-promote.mjs - the promote form is IN FRONT of the reader, on the surface the press came from.
// HARNESS: LIVE GATE
//
// WHAT THIS IS (queue row 1319). On the global Bugs page a press on "Promote to a row" used to set the promotion's
// record and then repaint the PROJECT's bar, which sits behind the page's own overlay: the page drew nothing, the
// caret went into an input nobody could see, and the press read as a no-op. The fix is that the record names the
// surface the press was made on and that surface draws the form. This harness proves the page half by ACTING on it:
//
//   1. THE PRESS ON THE PAGE DRAWS THE FORM ON THE PAGE. The entry's own Promote is focused and pressed with Enter, and
//      the form that appears is inside #bugs-page, inside the row the press came from, and the ONLY promote form in the
//      document - the bar behind the page holds none.
//   2. THE FORM IS IN FRONT OF THE READER. It has a real box, it sits inside the page's scroll area, and the point at
//      the centre of its title input resolves to that input - a form under an overlay or clipped out of the scroller
//      fails here even though its markup is present.
//   3. THE CARET IS IN IT. document.activeElement is the form's title input, and Tab walks the form's own controls in
//      document order to "File the row", which is pressed with Enter. Keyboard, not a synthetic click.
//   4. THE ROW IT WROTE IS READ BACK. The queue's own read answers with the row (title, project, the repro's steps on
//      their own lines) and the assistant's queue.json on disk carries the same row with the same detail bytes.
//   5. THE PAGE SURVIVES ITS OWN WRITE. After the repaint the entry reads `promoted: row N`, offers no second promotion,
//      and the caret is on that entry rather than on <body>.
//   6. 390. The same press is made at 390 with no horizontal scroll anywhere, the form inside the page, the caret in
//      it - and then CANCELLED, which files nothing: the queue's row count is unchanged.
//
// WHAT THIS DOES NOT PROVE: the bar's own promote path (tools/verify-bugs-slice.mjs presses that one), or that a
// promotion is a good idea (it files a row only because this fixture panel's queue is its own).
//
//   node tools/verify-bugs-page-promote.mjs
//   node tools/verify-bugs-page-promote.mjs --shots docs/reports/bugs-page-promote-2026-12-19
//
// Exit 0 when every check passed, 1 when any failed, 2 when the browser half could not run (no Playwright).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
const SHOTS = at >= 0 ? path.resolve(REPO, argv[at + 1] || "docs/reports/bugs-page-promote-2026-12-19") : captureDir("bugs-page-promote-2026-12-19", "docs/reports/bugs-page-promote-2026-12-19");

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
const brief = (s, n = 150) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);

// ---- the fixture: two real repositories, so the board has something to draw ---------------------------------------
const dir = mkdtempSync(path.join(os.tmpdir(), "wag-bugs-page-promote-"));
const alpha = path.join(dir, "repos", "alpha-repo");
const beta = path.join(dir, "repos", "beta-repo");
mkdirSync(path.join(alpha, "src"), { recursive: true });
mkdirSync(path.join(beta, "lib"), { recursive: true });
writeFileSync(path.join(alpha, "src", "form.js"), 'export function save() { return 200; }\n', "utf8");
writeFileSync(path.join(beta, "lib", "form.js"), "export function submit() { return 404; }\n", "utf8");
for (const repo of [alpha, beta]) {
  const git = (args) =>
    execFileSync("git", ["-C", repo, "-c", "user.name=Gate", "-c", "user.email=gate@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  git(["init", "-q", "."]);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "the fixture a promotion names"]);
}

/** The assistant's queue file on disk: `<somewhere>/assistants/<id>/queue.json`, found rather than guessed. */
function queueFileOnDisk(root, assistantId) {
  const want = path.join("assistants", String(assistantId), "queue.json");
  const walk = (at) => {
    let entries = [];
    try {
      entries = readdirSync(at, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const entry of entries) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) {
        const hit = walk(full);
        if (hit) return hit;
      } else if (full.endsWith(want)) return full;
    }
    return null;
  };
  return walk(root);
}

let panel = null;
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

  const first = await post("/api/bugs", {
    project: "alpha-repo",
    title: "the save button answers 404 on the second press",
    body: "first press saves; the second answers 404",
    repro: "1. open /settings\n2. press save\n3. press save again",
    severity: "blocker",
    anchor: { file: "src/form.js", snippet: "export function save() { return 200; }" },
    found_by: { assistant: "assistant-1", row: "1319" },
  });
  const second = await post("/api/bugs", {
    project: "alpha-repo",
    title: "the cancel button is a link, not a button",
    body: "pressing it navigates away",
    repro: "1. open the dialog\n2. press cancel",
    severity: "clunky",
    found_by: { assistant: "assistant-1" },
  });
  const third = await post("/api/bugs", { project: "beta-repo", title: "beta's form submits a 404", severity: "bug", found_by: { assistant: "assistant-1" } });
  check([first, second, third].every((r) => r.status === 201), "three entries filed across two projects", `ids ${[first, second, third].map((r) => r.json.bug?.id).join(",")}`);
  const FIRST = Number(first.json.bug.id);
  const SECOND = Number(second.json.bug.id);

  const roster = (await get("/api/bugs?all=1")).json.assistants || [];
  const ASSISTANT = String(roster[0]?.id || "assistant-1");
  const queueOf = async () => (await get(`/api/assistant/queue?assistantId=${encodeURIComponent(ASSISTANT)}`)).json?.queue?.tasks || [];

  await withBrowser(
    async ({ page, pageErrors }) => {
      const rowSel = (project, id) => `[data-bugs-page-row='${project}'] details.bug-entry[data-bug-id='${id}']`;
      const openRow = async (project, id) => {
        const sel = rowSel(project, id);
        const isOpen = await page.evaluate((s) => document.querySelector(s)?.hasAttribute("open"), sel);
        if (!isOpen) await page.click(`${sel} > summary`);
        await page.waitForFunction((s) => document.querySelector(s)?.hasAttribute("open"), sel, { timeout: 8_000 });
        return sel;
      };
      // Everything the "in front of the reader" claim means, measured in one read: the form's box, the scroller's box,
      // which element owns the point at the centre of the title input, and where the caret is.
      const formFacts = () =>
        page.evaluate(() => {
          const pageEl = document.getElementById("bugs-page");
          const form = document.querySelector("[data-bug-promote-form]");
          const list = document.querySelector("[data-bugs-page-list]");
          if (!pageEl || !form || !list) return { form: Boolean(form), page: Boolean(pageEl) };
          const input = form.querySelector("[data-bug-promote-title]");
          const box = (n) => (n ? n.getBoundingClientRect() : { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 });
          const fb = box(form);
          const lb = box(list);
          const ib = box(input);
          const cx = Math.round((Math.max(ib.left, lb.left) + Math.min(ib.right, lb.right)) / 2);
          const cy = Math.round((Math.max(ib.top, lb.top) + Math.min(ib.bottom, lb.bottom)) / 2);
          const owner = cx > 0 && cy > 0 ? document.elementFromPoint(cx, cy) : null;
          return {
            form: true,
            inPage: Boolean(form.closest("#bugs-page")),
            row: form.closest("[data-bugs-page-row]")?.getAttribute("data-bugs-page-row") || "",
            formsInDoc: document.querySelectorAll("[data-bug-promote-form]").length,
            formsInBar: document.querySelectorAll("[data-bugs-bar] [data-bug-promote-form]").length,
            title: Boolean(input),
            active: input && document.activeElement === input ? "title" : document.activeElement?.tagName?.toLowerCase() || "none",
            focused: Boolean(input) && document.activeElement === input,
            focusVisible: Boolean(input) && document.activeElement === input ? getComputedStyle(input).borderColor : "",
            box: { w: Math.round(fb.width), h: Math.round(fb.height), top: Math.round(fb.top), bottom: Math.round(fb.bottom) },
            inScroller: fb.top >= lb.top - 1 && fb.bottom <= lb.bottom + 1 && fb.left >= lb.left - 1 && fb.right <= lb.right + 1,
            boxReal: fb.width > 40 && fb.height > 40,
            pointIsInput: Boolean(input) && owner === input,
            owner: owner ? `${owner.tagName.toLowerCase()}${owner.getAttribute?.("data-bug-promote-title") != null ? "[title]" : ""}` : "none",
            docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            pageOverflow: pageEl.scrollWidth - pageEl.clientWidth,
          };
        });

      // The form's own controls in document order, which is the order Tab must walk them in.
      const controls = () =>
        page.evaluate(() => {
          const form = document.querySelector("[data-bug-promote-form]");
          if (!form) return [];
          return [...form.querySelectorAll("select, input, textarea, button")].map((n) => {
            if (n.hasAttribute("data-bug-promote-assistant")) return "assistant";
            if (n.hasAttribute("data-bug-promote-title")) return "title";
            if (n.hasAttribute("data-bug-promote-detail")) return "detail";
            if (n.hasAttribute("data-bug-promote-files")) return "files";
            if (n.hasAttribute("data-bug-promote-file")) return "file";
            if (n.hasAttribute("data-bug-promote-cancel")) return "cancel";
            return n.tagName.toLowerCase();
          });
        });

      // ---- STEP 1: open the global page, and open one entry on it ------------------------------------------------
      await page.goto(`${base}/`, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".btn-bugs[data-bugs-project='alpha-repo']", { timeout: 30_000 });
      await page.click("#btn-bugs");
      await page.waitForSelector("#bugs-page:not([hidden])", { timeout: 20_000 });
      await page.waitForFunction(() => {
        const line = document.querySelector("[data-bugs-page-line]")?.textContent || "";
        return !/reading every project/.test(line) && document.querySelectorAll("[data-bugs-page-row]").length === 3;
      }, { timeout: 20_000 });
      check(true, "the global page lists all three entries, one read landed");

      const sel1440 = await openRow("alpha-repo", FIRST);
      // THE PRESS: focus the entry's own Promote and press Enter. Enter on a button is the keyboard's press, which is
      // what a reader with no mouse has.
      await page.focus(`${sel1440} [data-bug-promote]`);
      const pressFocused = await page.evaluate((s) => document.activeElement === document.querySelector(`${s} [data-bug-promote]`), sel1440);
      check(pressFocused, "the entry's Promote takes focus on the page");
      await page.keyboard.press("Enter");
      await page.waitForSelector("#bugs-page [data-bug-promote-form]", { timeout: 10_000 });

      // ---- STEP 2: the form is on the page, in front of the reader, and it is the only one ----------------------
      const f1440 = await formFacts();
      check(f1440.inPage && f1440.row === "alpha-repo", "the press opens the form ON the page, in the row it came from", `${f1440.row}`);
      check(f1440.formsInDoc === 1, "exactly one promote form in the document", `${f1440.formsInDoc}`);
      check(f1440.formsInBar === 0, "the project's bar behind the overlay holds no copy of it", `${f1440.formsInBar}`);
      check(f1440.boxReal, "the form has a real box", `${f1440.box.w}x${f1440.box.h}`);
      check(f1440.inScroller, "and it sits inside the page's own scroll area", JSON.stringify(f1440.box));
      check(f1440.pointIsInput, "the point at the centre of its title box is the title box - nothing covers it", f1440.owner);
      check(f1440.focused, "the caret is in the form's title box", f1440.active);

      mkdirSync(SHOTS, { recursive: true });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SHOTS, "promote-page-1440.png") });
      console.log(`      capture  ${path.join(SHOTS, "promote-page-1440.png")}   focused border ${f1440.focusVisible}`);

      // ---- STEP 3: the form is keyboard reachable, in document order -------------------------------------------
      // The caret is on the title box; every Tab must land on the form's NEXT control, in the order the markup draws
      // them, down to the last one (cancel). That is what "keyboard reachable" means for this form.
      const order = await controls();
      const walked = [];
      for (let i = 2; i < order.length; i += 1) {
        await page.keyboard.press("Tab");
        walked.push(
          await page.evaluate(() => {
            const n = document.activeElement;
            if (!n) return "none";
            for (const [attr, name] of [
              ["data-bug-promote-assistant", "assistant"],
              ["data-bug-promote-title", "title"],
              ["data-bug-promote-detail", "detail"],
              ["data-bug-promote-files", "files"],
              ["data-bug-promote-file", "file"],
              ["data-bug-promote-cancel", "cancel"],
            ]) {
              if (n.hasAttribute(attr)) return name;
            }
            return n.tagName.toLowerCase();
          }),
        );
      }
      check(JSON.stringify(walked) === JSON.stringify(order.slice(2)), "Tab walks the form's own controls in document order", `${["title", ...walked].join(" -> ")}`);

      // ---- STEP 4: Enter on File the row, and the row it wrote is read back ------------------------------------
      const before = await queueOf();
      const idsBefore = new Set(before.map((t) => Number(t.id)));
      await page.focus("#bugs-page [data-bug-promote-file]");
      await page.keyboard.press("Enter");
      let filed = null;
      for (let i = 0; i < 40 && !filed; i += 1) {
        filed = (await queueOf()).find((t) => !idsBefore.has(Number(t.id))) || null;
        if (!filed) await page.waitForTimeout(250);
      }
      check(Boolean(filed), "File the row, pressed with Enter, files one row into the assistant's queue", filed ? `row ${filed.id}` : "none");
      check(String(filed?.project || "") === "alpha-repo", "the row names the bug's own project", String(filed?.project));
      check(String(filed?.title || "") === "the save button answers 404 on the second press", "and the entry's own title", brief(filed?.title));
      const lines = String(filed?.detail || "").split("\n");
      check(lines.includes("repro:") && lines.includes("1. open /settings") && lines.includes("3. press save again"), "its detail carries the repro as separate lines", JSON.stringify(lines));

      const diskFile = queueFileOnDisk(panel.dir, ASSISTANT);
      const onDisk = diskFile && existsSync(diskFile) ? JSON.parse(readFileSync(diskFile, "utf8")) : null;
      const diskRow = (onDisk?.tasks || []).find((t) => Number(t.id) === Number(filed?.id)) || null;
      check(Boolean(diskRow), "the assistant's queue.json on disk carries the same row", diskFile ? brief(path.relative(panel.dir, diskFile), 60) : "no file found");
      check(String(diskRow?.detail || "") === String(filed?.detail || ""), "byte for byte, the same detail the read answered with");

      // ---- STEP 5: the page survived the write: the entry says what it became, and the caret came back ----------
      await page.waitForFunction(
        ({ project, id }) => {
          const node = document.querySelector(`[data-bugs-page-row='${project}'] details.bug-entry[data-bug-id='${id}']`);
          return node && /promoted: row \d+/.test(node.textContent || "");
        },
        { project: "alpha-repo", id: FIRST },
        { timeout: 20_000 },
      );
      const after = await page.evaluate(({ id, sel }) => {
        const node = document.querySelector(sel);
        return {
          line: node.querySelector(".bug-done")?.textContent?.trim() || "",
          offersPromote: Boolean(node.querySelector("[data-bug-promote]")),
          formsLeft: document.querySelectorAll("[data-bug-promote-form]").length,
          caret: document.activeElement?.tagName?.toLowerCase() === "summary" ? "summary" : document.activeElement?.tagName?.toLowerCase() || "none",
          rowStillThere: Boolean(node),
          id,
        };
      }, { id: FIRST, sel: rowSel("alpha-repo", FIRST) });
      check(/^promoted: row \d+$/.test(after.line), "the entry now reads the row it became", after.line);
      check(after.line.includes(String(filed?.id ?? "")), "and that row is the id the queue answered with", `${after.line} vs ${filed?.id}`);
      check(!after.offersPromote, "and it offers no second promotion");
      check(after.formsLeft === 0, "the form is gone once the row is filed", `${after.formsLeft}`);
      check(after.caret === "summary", "the caret is back on the entry, not dropped on <body>", after.caret);
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SHOTS, "promoted-page-1440.png") });

      // ---- STEP 6: 390 - the same press, the same three facts, and a cancel that files nothing ----------------
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForFunction(() => document.querySelectorAll("[data-bugs-page-row]").length === 3, { timeout: 10_000 });
      const count390 = (await queueOf()).length;
      const sel390 = await openRow("alpha-repo", SECOND);
      await page.focus(`${sel390} [data-bug-promote]`);
      await page.keyboard.press("Enter");
      await page.waitForSelector("#bugs-page [data-bug-promote-form]", { timeout: 10_000 });
      const f390 = await formFacts();
      check(f390.inPage && f390.row === "alpha-repo" && f390.formsInDoc === 1, "at 390 the press opens the form on the page too", `${f390.row} / ${f390.formsInDoc}`);
      check(f390.boxReal && f390.inScroller, "at 390 the form has a box inside the page's scroller", JSON.stringify(f390.box));
      check(f390.pointIsInput && f390.focused, "at 390 the title box is uncovered and carries the caret", `${f390.owner} / ${f390.active}`);
      check(f390.pageOverflow <= 1 && f390.docOverflow <= 1, "at 390 nothing scrolls sideways", JSON.stringify({ page: f390.pageOverflow, doc: f390.docOverflow }));
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(SHOTS, "promote-page-390.png") });
      console.log(`      capture  ${path.join(SHOTS, "promote-page-390.png")}`);

      await page.focus("#bugs-page [data-bug-promote-cancel]");
      await page.keyboard.press("Enter");
      await page.waitForFunction(() => !document.querySelector("[data-bug-promote-form]"), { timeout: 10_000 });
      check(true, "cancel closes the form at 390");
      const countAfterCancel = (await queueOf()).length;
      check(countAfterCancel === count390, "and files nothing: the queue's row count is unchanged", `${count390} -> ${countAfterCancel}`);
      const caret390 = await page.evaluate(() => document.activeElement?.tagName?.toLowerCase() || "none");
      check(caret390 === "summary", "cancel hands the caret back to the entry it belonged to", caret390);

      // A page that threw while doing all this is not a page that worked.
      check(pageErrors.length === 0, "the page threw nothing while it was driven", pageErrors.slice(0, 2).join(" | "));
    },
    { viewport: { width: 1440, height: 900 } },
  );
} finally {
  // NOT AWAITED: the sandbox's child is unref'd by the kit (a gate must never be parked by the panel it booted), so
  // awaiting its exit can leave this file on an unsettled promise and swallow the verdict below.
  if (panel) panel.stop().catch(() => {});
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch {
    /* a held file on Windows is not the gate's finding */
  }
}

console.log(`\n${checks} checks, ${failures.length} failed`);
if (failures.length) {
  for (const what of failures) console.log(`  FAILED  ${what}`);
  process.exit(1);
}
console.log("the promote form is drawn where the press was made: the global page, in front of the reader, caret in it, and the row it filed is read back from the queue");
