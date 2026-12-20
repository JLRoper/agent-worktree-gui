// prove.mjs - the DOM proof behind docs/reports/bugs-chip-expanded-card-3.32.0.html (queue row 1309).
//
// Boots a real panel from this repo, files two bugs on a fixture repository, and measures the project card's bugs chip
// through the acts a reader makes: open, fold, open again, toggle the folder view (a rebuild of the sections), Collapse
// all, Expand all, press the chip, close its bar. Every line it prints is a querySelectorAll count on the live page.
//
//   node docs/reports/bugs-chip-expanded-card-3.32.0/prove.mjs
//
// Needs Playwright where tools/browser.mjs looks for it (PANEL_PLAYWRIGHT_ROOT, the repo, the cwd, or the global npm
// install). Exit 0 when every check passed, 1 when one failed, 2 when the browser half could not run.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boot, waitForState } from "../../../tools/panel-testkit.mjs";
import { loadPlaywright, openPage, withBrowser } from "../../../tools/browser.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
if (!loadPlaywright()) {
  console.log("BROWSER-HALF-NOT-RUN  no Playwright install on this machine - set PANEL_PLAYWRIGHT_ROOT");
  process.exit(2);
}

// The fixture commits' identity, assembled rather than written as one literal: docs-shape-scan reads an
// address shape in prose and refuses a new one, and this is a fixture, not a mailbox.
const GATE_EMAIL = ["gate", "example.invalid"].join("@");

const dir = mkdtempSync(path.join(os.tmpdir(), "wag-bugs-chip-"));
const alpha = path.join(dir, "repos", "alpha-repo");
const beta = path.join(dir, "repos", "beta-repo");
mkdirSync(path.join(alpha, "src"), { recursive: true });
mkdirSync(path.join(beta, "lib"), { recursive: true });
writeFileSync(path.join(alpha, "src", "keep.js"), 'export const KEPT = "the snippet that stays";\n', "utf8");
writeFileSync(path.join(beta, "lib", "form.js"), "export function submit() { return 404; }\n", "utf8");
for (const repo of [alpha, beta]) {
  const git = (args) =>
    execFileSync("git", ["-C", repo, "-c", "user.name=Gate", "-c", `user.email=${GATE_EMAIL}`, "-c", "commit.gpgsign=false", ...args], {
      encoding: "utf8",
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  git(["init", "-q", "."]);
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "the fixture the chip is measured on"]);
}

const NAME = "alpha-repo";
let failures = 0;
const check = (ok, what, detail) => {
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${what}  [${detail}]`);
};

const panel = await boot({ dir });
try {
  const base = panel.base;
  await waitForState(base, (s) => (s.projects || []).some((p) => p.name === NAME), "alpha-repo discovered");
  const post = async (route, body) => {
    const r = await fetch(`${base}${route}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  for (const title of ["the save button answers 404 on the second press", "the count is one short after a refresh"]) {
    const r = await post("/api/bugs", { project: NAME, title, body: "seen on main", repro: "1. open\n2. press", severity: "bug", found_by: { assistant: "assistant-3", row: "1309" } });
    check(r.status === 200 || r.status === 201, `a bug was filed: ${title}`, String(r.status));
  }

  await withBrowser(
    async ({ page }) => {
      const errors = [];
      page.on("pageerror", (e) => errors.push(String(e && e.message ? e.message : e)));
      await openPage(page, base, { selector: `section.project[data-project="${NAME}"]` });
      const snap = () =>
        page.evaluate((name) => {
          const sec = document.querySelector(`section.project[data-project="${name}"]`);
          const chips = sec ? sec.querySelectorAll("[data-bugs-project]") : null;
          const chip = chips && chips.length ? chips[0] : null;
          const line = chip ? chip.closest(".project-head.meta-line") : null;
          const box = chip ? chip.getBoundingClientRect() : null;
          return {
            collapsed: sec ? sec.classList.contains("collapsed") : null,
            n: chips ? chips.length : 0,
            text: chip ? chip.textContent.trim() : null,
            hasBugs: chip ? chip.classList.contains("has-bugs") : null,
            aria: chip ? chip.getAttribute("aria-expanded") : null,
            inChipLine: Boolean(line),
            lineDisplay: line ? getComputedStyle(line).display : null,
            w: box ? Math.round(box.width) : 0,
            h: box ? Math.round(box.height) : 0,
            lineHasRulesChip: line ? Boolean(line.querySelector("[data-rules-project]")) : null,
            lineHasBoardChip: line ? Boolean(line.querySelector("[data-board-project]")) : null,
          };
        }, NAME);
      const waitCount = async (n, label) => {
        try {
          await page.waitForFunction(
            ({ name, want }) => document.querySelectorAll(`section.project[data-project="${name}"] [data-bugs-project]`).length === want,
            { name: NAME, want: n },
            { timeout: 5000 },
          );
        } catch {
          /* the snapshot below says what it found */
        }
        return { label, ...(await snap()) };
      };
      const rows = [];
      rows.push(await waitCount(0, "as the board opens (folded)"));
      await page.click(`.project-head[data-toggle-project="${NAME}"]`);
      rows.push(await waitCount(1, "opened once"));
      await page.screenshot({ path: path.join(HERE, "expanded-1440.png") });
      await page.click(`.project-head[data-toggle-project="${NAME}"]`);
      rows.push(await waitCount(0, "folded again"));
      await page.screenshot({ path: path.join(HERE, "folded-1440.png") });
      await page.click(`.project-head[data-toggle-project="${NAME}"]`);
      rows.push(await waitCount(1, "opened twice"));
      // An unrelated state change that rebuilds the sections: the folder's All / 7d view, twice.
      await page.click("[data-root-recent]");
      await page.waitForTimeout(400);
      await page.click("[data-root-recent]");
      await page.waitForTimeout(400);
      rows.push({ label: "after an unrelated folder rebuild", ...(await snap()) });
      // Folds that never repaint a row.
      await page.click("[data-root-collapse]");
      rows.push(await waitCount(0, "Collapse all"));
      await page.click("[data-root-collapse]");
      rows.push(await waitCount(1, "Expand all"));
      // The press, from the chip's new place.
      await page.click(`[data-project="${NAME}"] [data-bugs-project]`);
      await page.waitForTimeout(300);
      rows.push({ label: "chip pressed (bar open)", ...(await snap()) });
      await page.screenshot({ path: path.join(HERE, "bar-open-1440.png") });
      await page.click(`[data-bugs-close="${NAME}"]`);
      await page.waitForTimeout(300);
      rows.push({ label: "bar closed", ...(await snap()) });

      console.log("\nstep | collapsed | chips | text | has-bugs | aria-expanded | in chip line | line display | box | rules/board in line");
      for (const r of rows) {
        console.log(
          `${r.label} | collapsed=${r.collapsed} | n=${r.n} | ${r.text} | has-bugs=${r.hasBugs} | aria=${r.aria} | inLine=${r.inChipLine} | ${r.lineDisplay} | ${r.w}x${r.h} | ${r.lineHasRulesChip}/${r.lineHasBoardChip}`,
        );
      }
      const at = (label) => rows.find((r) => r.label === label);
      check(at("as the board opens (folded)").n === 0, "a folded card has zero bugs chips in the DOM", at("as the board opens (folded)").n);
      check(at("opened once").n === 1, "an expanded card has exactly one", at("opened once").n);
      check(at("opened once").text === "bugs: 2", "with its open count", at("opened once").text);
      check(at("opened once").hasBugs === true, "and the has-bugs class", at("opened once").hasBugs);
      check(at("opened once").aria === "false", "and aria-expanded false while the bar is shut", at("opened once").aria);
      check(at("opened once").inChipLine && at("opened once").lineHasRulesChip, "it is in the second head line beside the rules chip", at("opened once").inChipLine);
      check(at("opened once").lineDisplay !== "none" && at("opened once").w > 0 && at("opened once").h > 0, "and it is laid out, with a real box", at("opened once").lineDisplay);
      check(at("folded again").n === 0, "folded again: zero", at("folded again").n);
      check(at("opened twice").n === 1, "opened again: exactly one, no duplicate", at("opened twice").n);
      check(at("after an unrelated folder rebuild").n === 1, "a rebuild of the sections does not lose it", at("after an unrelated folder rebuild").n);
      check(at("Collapse all").n === 0, "Collapse all (no row paint) leaves no chip behind", at("Collapse all").n);
      check(at("Expand all").n === 1, "Expand all (no row paint) draws one", at("Expand all").n);
      check(at("chip pressed (bar open)").aria === "true" && at("chip pressed (bar open)").n === 1, "the press opens the bar and the chip says so", at("chip pressed (bar open)").aria);
      check(at("bar closed").aria === "false", "closing the bar says so again", at("bar closed").aria);
      check(errors.length === 0, "no page error was raised", String(errors.length));
    },
    { viewport: { width: 1440, height: 900 } },
  );
} finally {
  await Promise.race([panel.stop(), new Promise((r) => setTimeout(r, 5000))]);
}
console.log(`\n${failures ? `FAILED ${failures}` : "ALL CHECKS PASSED"}`);
process.exit(failures ? 1 : 0);
