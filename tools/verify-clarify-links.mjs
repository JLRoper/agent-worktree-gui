// The header's Clarify popup draws the links in a question as LINKS, proved in a real page.
// HARNESS: LIVE GATE. `node tools/verify-clarify-links.mjs`.
//
//   node tools/verify-clarify-links.mjs              # this checkout, the screenshot goes into .captures/ (ignored)
//   node tools/verify-clarify-links.mjs --keep       # leave the sandbox on disk
//   node tools/verify-clarify-links.mjs --shot       # publish into docs/reports/assets/clarify-popup-links-2026-12-08
//   node tools/verify-clarify-links.mjs --out <dir>  # where the screenshot goes
//
// WHAT THIS IS. A clarify question parks the reader on something to LOOK at - a build page, a report a worker wrote -
// and the popup used to draw the whole record through esc(): every URL and every path in it was dead text, while the
// same question on its own turn's card was clickable. The popup now draws the question (and the answer) through the
// board's ONE linkifier (public/core/dom-format.js `linkifyCardParts`), with the asking turn's tree as the base for a
// relative path (public/core/clarify-history.js `baseOf`).
//
// THE FOUR PROPERTIES THIS PINS, end to end:
//   1. BOTH LINKS ARE REAL, found by their ROLE: one https anchor with href, target=_blank and rel=noopener, and one
//      file anchor carrying `data-open-file` and the asking turn's tree as `data-open-file-base`.
//   2. THE URL'S PRESS REACHES THE DOOR: the page's own document handler POSTs /api/open-url with exactly that url.
//      The route is intercepted, so the gate never starts a browser on this machine.
//   3. THE PATH'S PRESS REACHES THE DOOR: POST /api/open-file with exactly { path, base } - the relative path the
//      record wrote and the tree it was asked from. The route is intercepted for the same reason.
//   4. THE ROW'S OWN ACTION STILL WORKS, AND DOES NOT SWALLOW A LINK: neither press closed the popup or opened the
//      row's turn (the popup is still up afterwards), and a press on the question's own text still opens the row.
//
// WHY A REAL PANEL. The server is this checkout's server.js on a free port and its own state folder, the page is the
// one it serves, and the record is written into the same `clarify-history.json` the panel writes in life and read back
// through GET /api/clarify/history. Nothing hand-builds the popup: the click, the anchors and the requests are the
// page's own.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ROOT, startPanel, waitForState } from "./panel-testkit.mjs";
import { loadPlaywright, withBrowser } from "./browser.mjs";
import { captureDir } from "./capture-dir.mjs";

const argv = process.argv.slice(2);
const argOf = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};
const keep = argv.includes("--keep");
const outDir = argOf("out", captureDir("clarify-popup-links-2026-12-08", "docs/reports/assets/clarify-popup-links-2026-12-08"));
const dir = argOf("dir", path.join(os.tmpdir(), "wag-clarify-links-sandbox"));
mkdirSync(outDir, { recursive: true });
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

let checks = 0;
let failures = 0;
const ok = (label, cond, detail = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${label}${detail ? `: ${detail}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${label}${detail ? ` - ${detail}` : ""}`);
  }
};
const is = (label, got, want) => ok(label, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}${JSON.stringify(got) === JSON.stringify(want) ? "" : ` want ${JSON.stringify(want)}`}`);
const note = (t) => console.log(`      ${t}`);
const section = (t) => console.log(`\n-- ${t}`);
// A bounded wait on a NODE-side condition (a request the page sent): 50ms steps, 4s ceiling. It is not a sleep-poll
// of a remote build; it is the same "wait until the thing you pressed has landed" a browser gate always needs.
const until = async (fn, ms = 4000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};

// ---- the fixture: one project, one worktree, one report, one turn ----------------------------------------------
const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=Gate", "-c", "user.email=gate@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
  });
const repos = path.join(dir, "repos");
const project = path.join(repos, "demo");
const worktree = path.join(project, ".worktrees", "wt-clarify");
mkdirSync(repos, { recursive: true });
mkdirSync(project, { recursive: true });
git(project, "init", "-q", "-b", "main");
writeFileSync(path.join(project, "README.md"), "the gate's project\n", "utf8");
git(project, "add", "-A");
git(project, "commit", "-q", "-m", "fixture: one commit");
git(project, "worktree", "add", "-q", "-b", "wt/clarify", worktree);
// A REAL report at the path the record names: the press resolves it, and the intercept reads the same body the route
// would have resolved. The gate never opens it.
const REPORT = "docs/reports/clarify-popup-links-2026-12-08.html";
mkdirSync(path.join(worktree, "docs", "reports"), { recursive: true });
writeFileSync(path.join(worktree, REPORT), "<!doctype html><title>the report the question points at</title>\n", "utf8");
mkdirSync(path.join(dir, "logs"), { recursive: true });
writeFileSync(path.join(dir, "logs", "assistants.json"), JSON.stringify({ version: 1, assistants: [{ id: "assistant-1", name: "Assistant #1", threadId: "panel-assistant", rules: [] }] }, null, 1), "utf8");

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const URL_ONE = "https://example.test/run/7";
const QUESTION = `The report at ${REPORT} is rendered - and the build page ${URL_ONE} is live. Should it land?`;
const THREAD = "wt-links-thread";
// ONE turn that asked, already over, still carrying its settled question: the popup lists the record as a LATE but
// answerable card, which is the shape a question missed by a few minutes has - a row with its choices and its links.
const turn = {
  id: "t1",
  thread: THREAD,
  turn: 1,
  origin: "worker",
  status: "done",
  startedAt: iso(now - 40 * 60_000),
  endedAt: iso(now - 30 * 60_000),
  lastActiveAt: iso(now - 30 * 60_000),
  prompt: "write the report and ask whether it lands",
  finalMessage: "asked and parked",
  cwd: worktree,
  ownerPath: worktree,
  worktreePath: worktree,
  worktree: "wt-clarify",
  branch: "wt/clarify",
  title: "the links gate's agent",
  lines: [],
  questionDone: { key: "clarify:t1:p1", requestId: "p1", question: QUESTION, why: "the turn ended", at: iso(now - 30 * 60_000) },
};
writeFileSync(path.join(dir, "logs", "jobs.json"), JSON.stringify({ version: 3, savedAt: iso(now), jobs: [turn] }, null, 1), "utf8");

const history = {
  version: 1,
  seq: 1,
  entries: [
    {
      seq: 1,
      key: "clarify:t1:p1",
      requestId: "p1",
      jobId: "t1",
      thread: THREAD,
      agent: "the links gate's agent",
      tree: "wt-clarify",
      // THE ASKING TURN'S TREE, and `base` is empty on purpose: the record was written by a build whose question had
      // no base, so the popup has to fall back to treePath. A record that lost the fallback leaves the path dead.
      treePath: worktree.replace(/\\/g, "/"),
      project: "demo",
      assistantId: "assistant-1",
      assistantName: "Assistant #1",
      question: QUESTION,
      choices: ["land it", "hold it"],
      multiSelect: false,
      links: [],
      base: "",
      askedAt: iso(now - 35 * 60_000),
      deadline: null,
      timeoutSeconds: null,
      reasks: 0,
      status: "open",
      answer: "",
      answeredBy: "",
      answeredAt: null,
      closedWhy: "",
      closedAt: null,
    },
  ],
};
writeFileSync(path.join(dir, "logs", "clarify-history.json"), JSON.stringify(history, null, 1), "utf8");
note(`fixture: ${path.basename(worktree)} on demo, one late record naming ${REPORT} and ${URL_ONE}`);

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-HALF-NOT-RUN: no playwright on this machine, so nothing was checked in a page");
  process.exit(2);
}

let panel = await startPanel({ dir, keep: true });
try {
  await waitForState(panel.base, (s) => (s.projects || []).some((p) => (p.worktrees || []).some((w) => String(w.path || "").replace(/\\/g, "/").toLowerCase().endsWith("/wt-clarify"))), "the fixture worktree row", { timeout: 40_000 });
  const read = await (await fetch(`${panel.base}/api/clarify/history`)).json();
  is("the route answers the seeded record", (read.items || []).map((e) => e.requestId), ["p1"]);
  ok("the record still carries the asking turn's tree", String((read.items?.[0] || {}).treePath || "").endsWith("/wt-clarify"), String(read.items?.[0]?.treePath || ""));

  await withBrowser(async ({ page }) => {
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e?.message || e)));
    // A linkist press must never leave for the network: the URL is opened by the panel, not by this page navigating.
    const popups = [];
    page.on("popup", (p) => popups.push(p.url()));
    // THE TWO DOORS, INTERCEPTED. The request's body is the proof, and the real opener never runs on this machine.
    const doors = [];
    await page.route("**/api/open-url", async (route) => {
      doors.push({ door: "open-url", method: route.request().method(), body: route.request().postDataJSON() });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, opener: "the gate" }) });
    });
    await page.route("**/api/open-file", async (route) => {
      doors.push({ door: "open-file", method: route.request().method(), body: route.request().postDataJSON() });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, opener: "the gate" }) });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(panel.base, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#btn-clarify", { timeout: 45_000 });
    await page.click("#btn-clarify");
    await page.waitForSelector("#clarify-pop:not([hidden]) .ch-row .ch-q a", { timeout: 15_000 });

    section("1. the two links are real, found by role");
    const urlLink = page.getByRole("link", { name: URL_ONE, exact: true });
    const fileLink = page.getByRole("link", { name: REPORT, exact: true });
    is("one anchor per link, by role", [await urlLink.count(), await fileLink.count()], [1, 1]);
    const urlFacts = await urlLink.evaluate((a) => ({ href: a.getAttribute("href"), target: a.getAttribute("target"), rel: a.getAttribute("rel"), inRow: Boolean(a.closest(".ch-row")), visible: a.getClientRects().length > 0 }));
    is("the URL anchor: href, target=_blank, rel=noopener, inside the row", [urlFacts.href, urlFacts.target, urlFacts.rel, urlFacts.inRow, urlFacts.visible], [URL_ONE, "_blank", "noreferrer noopener", true, true]);
    const fileFacts = await fileLink.evaluate((a) => ({ open: a.getAttribute("data-open-file"), base: a.getAttribute("data-open-file-base"), href: a.getAttribute("href"), visible: a.getClientRects().length > 0 }));
    is("the path anchor: data-open-file and the asking turn's tree as its base", [fileFacts.open, fileFacts.base], [REPORT, worktree.replace(/\\/g, "/")]);
    ok("the path anchor is drawn and visible", fileFacts.visible && fileFacts.href === "#", JSON.stringify(fileFacts));
    const ink = await urlLink.evaluate((a) => getComputedStyle(a).color);
    ok("a link wears the popup's violet, not the browser's default link ink", ink === "rgb(183, 155, 255)", ink);

    section("2. the URL's press reaches the door");
    await urlLink.click();
    await until(() => doors.some((d) => d.door === "open-url"));
    is("POST /api/open-url with exactly the question's url", doors.filter((d) => d.door === "open-url").map((d) => [d.method, d.body]), [["POST", { url: URL_ONE }]]);
    ok("the press did not open a browser window from the page", popups.length === 0, JSON.stringify(popups));
    is("the popup is still open - the row's own action did not fire", await page.evaluate(() => !document.getElementById("clarify-pop").hidden), true);

    section("3. the path's press reaches the door");
    await fileLink.click();
    await until(() => doors.some((d) => d.door === "open-file" && d.method === "POST"));
    is("POST /api/open-file with the relative path and the asking turn's tree", doors.filter((d) => d.door === "open-file" && d.method === "POST").map((d) => [d.method, d.body]), [["POST", { path: REPORT, base: worktree.replace(/\\/g, "/") }]]);
    is("the popup is still open after the second press", await page.evaluate(() => !document.getElementById("clarify-pop").hidden), true);

    section("4. both links live, in one capture");
    const both = await page.evaluate(() => {
      const row = document.querySelector("#clarify-pop .ch-row");
      const links = row ? [...row.querySelectorAll(".ch-q a, .ch-answer a")] : [];
      return { links: links.length, visible: links.filter((a) => a.getClientRects().length > 0).length, opened: !document.getElementById("clarify-pop").hidden };
    });
    is("both anchors are drawn and visible in the open popup", [both.links, both.visible, both.opened], [2, 2, true]);
    const shot = path.join(outDir, "popup.png");
    await page.locator("#clarify-pop").screenshot({ path: shot });
    note(`capture: ${path.relative(ROOT, shot).replace(/\\/g, "/")}`);

    section("5. a press on the row's own text still opens the row");
    await page.click("#clarify-pop .ch-row .ch-q", { position: { x: 4, y: 4 } });
    await until(() => page.evaluate(() => document.getElementById("clarify-pop").hidden));
    is("the row's own action runs when the press is not on an anchor", await page.evaluate(() => document.getElementById("clarify-pop").hidden), true);

    ok("no page errors", pageErrors.length === 0, pageErrors.slice(0, 3).join(" | "));
  });
} finally {
  await panel.stop();
  if (!keep) rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ""}`);
process.exit(failures ? 1 : 0);
