// tools/capture-permissions-reask.mjs - the rendered proof for the permissions popup's expired row and its landing.
//
//   node tools/capture-permissions-reask.mjs
//   node tools/capture-permissions-reask.mjs --out <dir>      (a directory, absolute or relative to the cwd)
//
// WHAT IT PHOTOGRAPHS, on a seeded SANDBOX panel (never the live board):
//   expired-row-reask.png  the popup with two EXPIRED requests: the first names a thread this board no longer holds,
//                          the second names none. Both carry the Re-ask button; the row says why it expired and never
//                          draws a choice.
//   landing-banner.png     the same page after a press on the first row's body: the popup has closed and the banner
//                          names the request and says its turn is no longer on the board. That is the landing a press
//                          on an expired row now always reaches - the bug was a press that did nothing at all.
//
// The records are seeded into the panel's own store file (permissions-history.json beside jobs.json) BEFORE boot, so
// the popup draws what the route answers rather than a fixture invented in the page. The run asserts what it shot:
// the button's text, the absence of a second one after a re-ask record, the banner's own sentence, no page errors.
// It writes no state back: nothing is pressed that answers or re-asks anything.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadPlaywright, notRun, openPage, withBrowser } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
// The PRIMARY clone's .shots, not this worktree's: the tree is removed once its PR reads MERGED and a deliverable
// inside it would die with the directory. The clone is derived from the shared git dir, so the source names no
// machine path and the tool works from any worktree of this repo.
const primary = (() => {
  try {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { encoding: "utf8" }).trim();
    return path.dirname(path.resolve(process.cwd(), common));
  } catch {
    return process.cwd();
  }
})();
const OUT = path.resolve(opt("--out", path.join(primary, ".shots", "permissions-reask")));
const KEEP = argv.includes("--keep");

let failures = 0;
let checks = 0;
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? `: ${extra}` : ""}`);
  }
  return Boolean(cond);
};

const pw = loadPlaywright();
if (!pw) {
  console.log(notRun("the permissions row and its landing were not photographed.", "no Playwright install found"));
  console.log("  re-run with PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/capture-permissions-reask.mjs");
  process.exit(2);
}

mkdirSync(OUT, { recursive: true });
const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-permissions-shots-"));
const storeFile = path.join(dir, "logs", "permissions-history.json");
mkdirSync(path.dirname(storeFile), { recursive: true });

// Two records the reader would actually see: one expired request whose thread the board no longer holds (the case the
// bug report names), and one that never recorded a thread at all (its own sentence).
const asked = new Date(Date.now() - 4 * 60_000).toISOString();
const closed = new Date(Date.now() - 60_000).toISOString();
const entries = [
  {
    seq: 2,
    key: "req-expired-no-thread",
    requestId: "req-expired-no-thread",
    jobId: null,
    runId: "run-a1",
    thread: null,
    agent: "the spawn agent",
    tree: "demo-branch",
    treePath: "",
    project: "demo",
    assistantId: "assistant-1",
    assistantName: "Assistant #1",
    surface: "run",
    patternKey: "git-push",
    command: "git push origin demo-branch",
    policy: "writes outside the worktree",
    choices: ["once", "deny"],
    timeoutSeconds: 600,
    askedAt: asked,
    deadline: Date.parse(asked) + 595_000,
    status: "expired",
    choice: "",
    answeredBy: "",
    answeredAt: null,
    closedWhy: "timed out",
    closedAt: closed,
    reask: null,
  },
  {
    seq: 1,
    key: "req-expired-gone-thread",
    requestId: "req-expired-gone-thread",
    jobId: "job-gone",
    runId: "run-b2",
    thread: "thread-gone",
    agent: "the branch agent",
    tree: "demo-branch",
    treePath: "",
    project: "demo",
    assistantId: "assistant-1",
    assistantName: "Assistant #1",
    surface: "run",
    patternKey: "git-push",
    command: "git push origin demo-branch --force",
    policy: "force push to a shared branch",
    choices: ["once", "deny"],
    timeoutSeconds: 600,
    askedAt: asked,
    deadline: Date.parse(asked) + 595_000,
    status: "expired",
    choice: "",
    answeredBy: "",
    answeredAt: null,
    closedWhy: "timed out",
    closedAt: closed,
    reask: null,
  },
];
writeFileSync(storeFile, `${JSON.stringify({ version: 1, seq: 2, entries })}\n`, "utf8");

const panel = await startPanel({
  dir,
  config: {
    scanRoots: [path.join(dir, "repos")],
    worktreeSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    refreshSeconds: 3600,
    fetchSeconds: 3600,
    threads: 1,
    assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
  },
});
console.log(`panel on ${panel.base} (screenshots to ${OUT})`);

let shots = 0;
try {
  await withBrowser(
    async ({ page, pageErrors, consoleErrors }) => {
      await openPage(page, panel.base, { selector: "#btn-permissions", timeout: 30_000 });
      await page.waitForTimeout(500);
      await page.click("#btn-permissions");
      await page.waitForSelector("#permissions-pop:not([hidden])", { timeout: 10_000 });
      await page.waitForSelector("#permissions-pop .ph-row.is-expired", { timeout: 10_000 });
      // The popup fetches on open; wait for the store's own two rows rather than the first paint.
      await page.waitForFunction(() => document.querySelectorAll("#permissions-pop .ph-row.is-expired").length === 2, null, { timeout: 10_000 });

      const rows = await page.evaluate(() =>
        [...document.querySelectorAll("#permissions-pop .ph-row.is-expired")].map((row) => ({
          seq: Number(row.dataset.seq) || 0,
          text: row.innerText.replace(/\s+/g, " ").trim(),
          buttons: [...row.querySelectorAll("[data-ph-reask]")].map((b) => ({ text: b.textContent.trim(), disabled: b.disabled })),
          choices: row.querySelectorAll("[data-ph-choice]").length,
          note: row.querySelectorAll(".ph-reask-note").length,
        })),
      );
      ok("two expired rows are drawn", rows.length === 2, `got ${rows.length}`);
      ok("each expired row carries exactly one Re-ask button", rows.every((r) => r.buttons.length === 1), JSON.stringify(rows.map((r) => r.buttons)));
      ok("no row has been re-asked yet, so no row says so", rows.every((r) => r.note === 0));
      ok("an expired row offers no choice button", rows.every((r) => r.choices === 0));
      ok("the button reads Re-ask this request", rows.every((r) => /Re-ask this request/.test(r.buttons[0]?.text || "")));
      ok("the row says why it expired", rows.every((r) => /timed out/.test(r.text)));

      const rowShot = path.join(OUT, "expired-row-reask.png");
      await page.locator("#permissions-pop").screenshot({ path: rowShot });
      shots += 1;
      console.log(`shot ${rowShot}`);

      // The press: the row BODY, not the Re-ask button. The thread it names is gone, so the landing is the banner.
      const target = rows.find((r) => r.seq === 1) || rows[0];
      await page.click(`#permissions-pop .ph-row[data-seq="${target.seq}"] .ph-cmd`);
      await page.waitForSelector("#banner:not(.hidden)", { timeout: 10_000 });
      const banner = await page.evaluate(() => String(document.querySelector("#banner-text")?.textContent || "").trim());
      const popupOpen = await page.evaluate(() => !document.querySelector("#permissions-pop")?.hidden);
      ok("the press closed the popup", popupOpen === false);
      ok("the press reached a visible landing: the banner is up", banner.length > 0, banner);
      ok("the banner names the request", /git push origin demo-branch --force/.test(banner), banner);
      ok("the banner says the turn is no longer on this board", /no longer holds/.test(banner), banner);
      ok("…and that the agent row is gone too, rather than pretending it opened", /agent row is gone too/.test(banner), banner);

      const landShot = path.join(OUT, "landing-banner.png");
      await page.screenshot({ path: landShot });
      shots += 1;
      console.log(`shot ${landShot}`);

      ok("no page error was raised while driving the popup", pageErrors.length === 0, pageErrors.join(" | "));
      ok("no console error was logged while driving the popup", consoleErrors.length === 0, consoleErrors.join(" | "));
    },
    { playwright: pw, viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  );
} catch (e) {
  ok("the capture run completed", false, String((e && e.message) || e));
} finally {
  await panel.stop().catch(() => {});
  if (!KEEP) rmSync(dir, { recursive: true, force: true });
  console.log(`\n-- ${checks} checks, ${failures} failed, ${shots} screenshots in ${OUT}`);
  if (KEEP) console.log(`sandbox kept at ${dir}`);
  process.exitCode = failures ? 1 : 0;
}
