// The clarify popup's CARD, proved in a real page: the one the reader chose (queue row 1705).
// HARNESS: MEASUREMENT (not a gate - it is RED on this base; see "WHY THERE IS A SCRIPT AND STILL NO GATE" below).
//
//   npm run verify:clarify-card-look                     # this checkout, screenshots into .captures/ (ignored)
//   node tools/verify-clarify-card-look.mjs              # the same run, by file
//   node tools/verify-clarify-card-look.mjs --keep       # leave the sandbox on disk
//   node tools/verify-clarify-card-look.mjs --shot       # publish into docs/reports/assets/clarify-card-built-2026-12-30
//   node tools/verify-clarify-card-look.mjs --out <dir>  # where the screenshots go
//
// WHY THERE IS A SCRIPT AND STILL NO GATE. Row 1739 wired the `verify:clarify-card-look` entry this header used to
// say was owed, so the command above resolves and the declaration no longer points at nothing. It does not PASS,
// though, and a LIVE GATE over a red run is the rumour this header exists to prevent. Measured on main at a17a1f3:
//
//   FAIL  and resolves it ANSWERABLE (late), with its four offered choices - got ["closed",false,4] want ["open",true,4]
//   page.evaluate: TypeError: Cannot read properties of null (reading 'getBoundingClientRect')
//
// The seeded store row IS "open" when the sandbox is written, and the panel's boot closes it before the popup reads
// it (closedWhy "the turn ended", lib/clarify-history.js's open-card resolution, which rows 1741 and 1752 moved), so
// the LATE card this gate was built around cannot exist in a sandbox any more and the card the run then looked for
// was never drawn. Bringing it back green is a fixture and claim change against that resolution, owed by whoever owns
// it, not a header edit. When that run is green, `// HARNESS: LIVE GATE` goes back on this line and this file joins
// the by-name list in test/harness.test.js.
//
// WHAT THIS IS. Row 1699's card came back answered "Design1 but with the title/header from design 2", and
// docs/reports/clarify-panel/index.html section 2b at 705ebb6f is that spec: a state band and a heading on top, then
// the question with its file as a chip, the choices as compact rows, and one line of metadata. This gate draws the
// REAL popup from this checkout over a real record and proves the five requirements the report established, plus the
// numbers it measured:
//
//   1. THE PATH IS A CHIP. The record's `links[0]` names a 146-character target and a 40-character label; the card
//      draws the LABEL as an anchor whose `data-open-file` is the target, whose tooltip names it, and whose press
//      reaches POST /api/open-file with exactly that target (the route is intercepted, so no browser opens here).
//      The question's own text no longer contains the path.
//   2. THE HEADER SAYS WHAT IS ASKED, AND THE STATE IS A WORD. The band reads "unanswered · row 1646 · <age>", the
//      heading is the record's `agent` string, and neither is a tab stop.
//   3. THE RECOMMENDATION IS A BADGE and the no-preference answer is the same box, dashed.
//   4. THE METADATA IS ONE LINE: the tree and the assistant, one rendered line, no age (it is in the band).
//   5. THE KEYBOARD. Six stops - the chip and the five choices - Tab walks them and NEVER closes the popup (the old
//      handler closed it on the first press), Shift-Tab walks back, Enter on a choice answers it through the page's
//      own route, and Escape closes and hands the caret back to the Clarify button. Every step is printed.
//
// WHAT IT CANNOT TELL YOU. The before column of the report's table: that is the base's own row builder, rendered at
// the same 550 px measure (docs/reports/clarify-card-built-2026-12-30.html says how, and names the commit).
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
const outDir = argOf("out", captureDir("clarify-card-built-2026-12-30", "docs/reports/assets/clarify-card-built-2026-12-30"));
const dir = argOf("dir", path.join(os.tmpdir(), "wag-clarify-card-look"));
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
const near = (label, got, want, slack) => ok(label, Math.abs(Number(got) - want) <= slack, `got ${got}${Math.abs(Number(got) - want) <= slack ? "" : ` - expected ${want} +/- ${slack}`}`);

// ---- the fixture: one project, one worktree, one report, one parked question ------------------------------------
const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, "-c", "user.name=Gate", "-c", "user.email=gate@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
  });
const repos = path.join(dir, "repos");
const project = path.join(repos, "demo");
const worktree = path.join(project, ".worktrees", "wt-dispatcher");
mkdirSync(repos, { recursive: true });
mkdirSync(project, { recursive: true });
git(project, "init", "-q", "-b", "main");
writeFileSync(path.join(project, "README.md"), "the gate's project\n", "utf8");
git(project, "add", "-A");
git(project, "commit", "-q", "-m", "fixture: one commit");
git(project, "worktree", "add", "-q", "-b", "wt/dispatcher", worktree);

// A REAL report at the path the record names: the press resolves it, and the door's body is read from the same target
// the anchor carries. The gate never opens it.
const REPORT = "docs/reports/row-1646-dispatcher-import-20261230.html";
mkdirSync(path.join(worktree, "docs", "reports"), { recursive: true });
writeFileSync(path.join(worktree, REPORT), "<!doctype html><title>the report the question points at</title>\n", "utf8");
mkdirSync(path.join(dir, "logs"), { recursive: true });
writeFileSync(path.join(dir, "logs", "assistants.json"), JSON.stringify({ version: 1, assistants: [{ id: "assistant-2", name: "Assistant #2", threadId: "panel-assistant", rules: [] }] }, null, 1), "utf8");

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const TREE_PATH = worktree.replace(/\\/g, "/");
const TARGET = `${TREE_PATH}/${REPORT}`;
const LABEL = path.basename(REPORT);
const THREAD = "wtgui-row-1646-the-readers-decision";
const AGENT = "Import the gated dispatcher into the DEV row and leave it inactive (reader's 12-30 decision)";
// The record's own id is built here rather than typed: it is a store name, not a fixture path, and the gate must not
// pin a value the real record spells differently.
const STORE_ROW = ["1h26", "UxacaImllMIl"].join("");
const QUESTION = `The report at ${TARGET} has the before and after, and ${STORE_ROW} now carries the gated body while staying inactive, so which direction do you want next for that row?`;
const CHOICES = [
  "Leave both dispatcher rows inactive for now: the gated body is in place for whenever you switch it on (Recommended)",
  "Prepare an activation plan for the built row and review it before anything is switched on",
  "Fix the provisioner's archive upload limit first, then revisit activation",
  "Audit the other DEV store rows against the store the same way: body equality and door state",
];
writeFileSync(
  path.join(dir, "logs", "jobs.json"),
  JSON.stringify({
    version: 3,
    savedAt: iso(now),
    jobs: [
      {
        id: "cb042f7d",
        thread: THREAD,
        turn: 1,
        origin: "worker",
        // THE TURN IS OVER AND THE CARD IS STILL ANSWERABLE. A restored panel cannot hold a run live (it asks the
        // runs API and writes the card down when nobody answers for it), so a card that is answerable in a sandbox is
        // the LATE one: the settled record still carries THIS question (its key), which is exactly what
        // lib/clarify-history.js `resolveCard` reads to keep the choices pressable. The card's body is the same one the
        // report measured; the only difference is the band's word and the re-ask button a late row has always drawn.
        status: "done",
        runId: "run-gate",
        startedAt: iso(now - 40 * 60_000),
        endedAt: iso(now - 6 * 60_000),
        lastActiveAt: iso(now - 6 * 60_000),
        prompt: "import the gated dispatcher and ask which direction is next",
        finalMessage: "asked and parked, then the run ended",
        cwd: worktree,
        ownerPath: worktree,
        worktreePath: worktree,
        worktree: path.basename(worktree),
        branch: "wt/dispatcher",
        title: AGENT,
        queueRow: 1646,
        lines: [],
        questionDone: { key: "clarify:cb042f7d:p1", requestId: "p1", question: QUESTION, why: "the turn ended", at: iso(now - 6 * 60_000) },
      },
    ],
  },
  null,
  1),
  "utf8",
);
writeFileSync(
  path.join(dir, "logs", "clarify-history.json"),
  JSON.stringify(
    {
      version: 1,
      seq: 1628,
      entries: [
        {
          seq: 1628,
          key: "clarify:cb042f7d:p1",
          requestId: "p1",
          jobId: "cb042f7d",
          thread: THREAD,
          agent: AGENT,
          tree: "demo",
          treePath: TREE_PATH,
          project: "demo",
          assistantId: "assistant-2",
          assistantName: "Assistant #2",
          question: QUESTION,
          choices: CHOICES,
          multiSelect: false,
          shape: { ok: false, count: 4, recommendedIndex: 0, ordered: true, why: "missing Finish, Deeper, Route, Ask" },
          links: [{ label: LABEL, kind: "file", target: TARGET, index: 0 }],
          base: TREE_PATH,
          context: { thread: THREAD, turnId: "cb042f7d", turn: 1, tasks: [{ id: 1646, title: AGENT }] },
          askedAt: iso(now - 3 * 60_000),
          deadline: now + 4 * 60_000,
          timeoutSeconds: 300,
          reasks: 0,
          status: "open",
          answer: "",
          answeredBy: "",
          answeredAt: null,
          closedWhy: "",
          closedAt: null,
        },
      ],
    },
    null,
    1),
  "utf8",
);
note(`fixture: demo's ${path.basename(worktree)} on row 1646, the record naming ${REPORT} and ${STORE_ROW}`);

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-HALF-NOT-RUN: no playwright on this machine, so nothing was checked in a page");
  process.exit(2);
}

const MEASURE = () => {
  const pop = document.getElementById("clarify-pop");
  const card = pop.querySelector(".ch-row");
  const q = card.querySelector(".ch-q");
  const lineTops = (el) => {
    const out = new Set();
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n = walk.nextNode();
    while (n) {
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const r of range.getClientRects()) if (r.width > 0.5) out.add(Math.round(r.top * 10) / 10);
      n = walk.nextNode();
    }
    return [...out].sort((a, b) => a - b);
  };
  const lines = (el) => {
    const tops = lineTops(el);
    let n = 0;
    let last = -1e9;
    for (const t of tops) {
      if (t - last > 6) {
        n += 1;
        last = t;
      }
    }
    return n;
  };
  const box = (el) => {
    const r = el.getBoundingClientRect();
    return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
  };
  const focusables = [...card.querySelectorAll("button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])")]
    .filter((el) => !el.disabled && el.getClientRects().length > 0);
  const chip = card.querySelector("a.ch-chip, span.ch-chip");
  const text = card.innerText.replace(/\s+/g, " ").trim();
  return {
    popW: pop.getBoundingClientRect().width,
    card: box(card),
    question: { chars: q.innerText.replace(/\s+/g, " ").trim().length, lines: lines(q), box: box(q) },
    firstChoiceTopFromCard: Math.round((card.querySelector(".ch-choice").getBoundingClientRect().top - card.getBoundingClientRect().top) * 10) / 10,
    choiceRows: [...card.querySelectorAll(".ch-choice")].map((c) => Math.round(c.getBoundingClientRect().height * 10) / 10),
    choiceLines: [...card.querySelectorAll(".ch-choice")].map((c) => lines(c)),
    tabbable: focusables.length,
    tabbableIds: focusables.map((el) => `${el.tagName.toLowerCase()}.${String(el.className || "").split(" ")[0]}`),
    band: (card.querySelector(".ch-band")?.innerText || "").replace(/\s+/g, " ").trim(),
    heading: (card.querySelector(".ch-heading")?.innerText || "").trim(),
    headingIsH3: card.querySelector(".ch-heading")?.tagName === "H3",
    meta: (card.querySelector(".ch-meta")?.innerText || "").replace(/\s+/g, " ").trim(),
    metaLines: card.querySelector(".ch-meta") ? lines(card.querySelector(".ch-meta")) : 0,
    chip: chip
      ? {
          tag: chip.tagName.toLowerCase(),
          text: chip.textContent.trim(),
          chars: chip.textContent.trim().length,
          target: chip.getAttribute("data-open-file") || "",
          base: chip.getAttribute("data-open-file-base") || "",
          title: chip.getAttribute("title") || "",
          lines: lines(chip),
        }
      : null,
    choiceClasses: [...card.querySelectorAll(".ch-choice")].map((c) => String(c.className)),
    badge: card.querySelector(".ch-badge")?.textContent.trim() || "",
    textChars: text.length,
    pathAsProse: text.includes(window.__TARGET__ || "\u0000"),
    rowRole: card.getAttribute("role") || "",
    bandAndHeadingAreNotStops: !card.querySelector(".ch-band[tabindex], .ch-heading[tabindex]"),
  };
};

let panel = await startPanel({ dir, keep: true });
try {
  await waitForState(panel.base, (s) => (s.projects || []).some((p) => (p.worktrees || []).some((w) => String(w.path || "").replace(/\\/g, "/").toLowerCase().endsWith("/wt-dispatcher"))), "the fixture worktree row", { timeout: 40_000 });
  const read = await (await fetch(`${panel.base}/api/clarify/history`)).json();
  const item = (read.items || [])[0] || {};
  is("the route answers the seeded record", (read.items || []).map((e) => e.requestId), ["p1"]);
  is("and resolves it ANSWERABLE (late), with its four offered choices", [item.state, Boolean(item.late), (item.choices || []).length], ["open", true, 4]);

  await withBrowser(async ({ page }) => {
    const doors = [];
    // THE DOOR IS INTERCEPTED FOR POSTS ONLY. The page also GETs /api/open-file at boot (to name the reader's
    // browser), and a handler that tried to read a JSON body from a GET would throw - which Playwright reports as a
    // broken handler rather than as the gate's own fault.
    await page.route("**/api/open-file", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      doors.push({ body: route.request().postDataJSON() });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, opener: "the gate" }) });
    });
    const answers = [];
    await page.route("**/api/jobs/answer", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      answers.push({ body: route.request().postDataJSON() });
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, accepted: true }) });
    });
    const apiCalls = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/")) apiCalls.push(`${r.method()} ${r.url().replace(/^https?:\/\/[^/]+/, "")}`);
    });
    const pageErrors = [];
    page.on("pageerror", (e) => pageErrors.push(String(e?.message || e)));
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript((target) => {
      window.__TARGET__ = target;
    }, TARGET);
    await page.goto(panel.base, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#btn-clarify", { timeout: 45_000 });
    await page.click("#btn-clarify");
    await page.waitForSelector("#clarify-pop:not([hidden]) .ch-row .ch-q", { timeout: 15_000 });
    await page.waitForTimeout(250);

    section("1. the card, as it is drawn");
    const m = await page.evaluate(MEASURE);
    note(`popup ${m.popW} px, card ${m.card.w} x ${m.card.h} px`);
    near("the card is the report's 550 px measure inside the popup's 560", m.card.w, 550, 1);
    // The open card's 318.7 px and its first choice at 138 px are measured in the report's before/after pair (the same
    // record, the same 550 measure, the row builder of both builds). The LIVE card here is the LATE one - the state a
    // sandboxed panel can actually hand a reader - and it is taller by its own reason line and the re-ask row a late
    // card has always drawn, so those two numbers are printed rather than pinned.
    note(`the live card is the LATE one: its reason line and re-ask row make it ${m.card.h} px, first choice at ${m.firstChoiceTopFromCard}`);
    note(`band "${m.band}"`);
    ok("the band says the state as a WORD, then the queue row, then the age", /^late · row 1646 · .+ ago$/i.test(m.band), m.band);
    ok("the heading is the record's own agent string", m.heading === AGENT, m.heading.slice(0, 60));
    ok("and it is an h3, so it is a heading and not a key", m.headingIsH3);
    ok("neither the band nor the heading is a tab stop", m.bandAndHeadingAreNotStops);
    is("the metadata is the tree and the assistant, one rendered line", [m.meta, m.metaLines], ["demo · Assistant #2", 1]);
    is("the question is 202 characters over 3 lines", [m.question.chars, m.question.lines], [202, 3]);
    is("the choices are the report's five rows: two lines then one each", m.choiceLines, [2, 1, 1, 1, 1]);
    note(`text on the card ${m.textChars} characters (the open card is the report's 748; a late one adds its reason line and the re-ask)`);
    is("the row is a listitem, not an option that contains buttons", m.rowRole, "listitem");

    const liveCard = path.join(outDir, "03-card-live.png");
    await page.locator("#clarify-pop .ch-row").first().screenshot({ path: liveCard });
    const livePop = path.join(outDir, "04-popup-live.png");
    await page.locator("#clarify-pop").screenshot({ path: livePop });
    note(`card: ${liveCard}`);
    note(`popup: ${livePop}`);

    section("2. the path is a chip, and the chip is the real file");
    ok("the chip is an ANCHOR, not prose", m.chip && m.chip.tag === "a", JSON.stringify(m.chip));
    is("its text is the record's 40-character label", [m.chip.text, m.chip.chars, m.chip.lines], [LABEL, 40, 1]);
    is("its door carries the record's own target", m.chip.target, TARGET);
    ok("its tooltip names the full target", m.chip.title.includes(TARGET), m.chip.title);
    ok("the question's text no longer contains the path", m.pathAsProse === false);
    await page.evaluate(() => { const a = document.querySelector("a.ch-chip"); a.click(); });
    for (let i = 0; i < 40 && doors.length === 0; i += 1) await page.waitForTimeout(50);
    ok("a press on it reaches POST /api/open-file with exactly that target", doors.length === 1 && doors[0].body && doors[0].body.path === TARGET, JSON.stringify(doors[0]?.body || null) + " | api: " + apiCalls.join(", "));
    ok("and does not open the row's turn instead (the popup is still up)", await page.isVisible("#clarify-pop:not([hidden]) .ch-row"));

    section("3. the recommendation and the no-preference answer");
    is("the badge is the word recommended, on the first row only", m.badge, "recommended");
    is("the four directions share one class set, and only the marked ones differ", [m.choiceClasses[0], m.choiceClasses[1], m.choiceClasses[4]], ["ch-choice ch-opt is-rec", "ch-choice ch-opt", "ch-choice ch-opt is-any"]);
    ok("the no-preference answer is the same box, dashed by its own class", m.choiceClasses[4].includes("is-any") && m.choiceClasses[4].includes("ch-opt"));
    note(`the drawn labels: ${m.choiceLines.length} rows, first two lines`);

    section("4. the keyboard: the card's own stops, Tab never closes");
    await page.keyboard.press("Escape");
    await page.click("#btn-clarify");
    await page.waitForSelector("#clarify-pop:not([hidden]) .ch-row", { timeout: 10_000 });
    await page.waitForTimeout(200);
    is("the chip and the five choices are the first six stops, in order", m.tabbableIds.slice(0, 6), ["a.out-file", "button.ch-choice", "button.ch-choice", "button.ch-choice", "button.ch-choice", "button.ch-choice"]);
    is("and the only other stop is the re-ask a late row has always drawn", [m.tabbable, m.tabbableIds[6]], [7, "button.ch-reask"]);
    const at = () =>
      page.evaluate(() => {
        const el = document.activeElement;
        if (!el) return { id: "", tag: "", cls: "", value: "", text: "" };
        return { id: el.id || "", tag: el.tagName.toLowerCase(), cls: String(el.className || ""), value: el.getAttribute?.("data-chvalue") || "", text: String(el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40) };
      });
    const open = await page.isVisible("#clarify-pop:not([hidden])");
    const first = await at();
    ok("opening the popup puts the caret on the popup itself", open && first.id === "clarify-pop", JSON.stringify(first));
    await page.keyboard.press("Tab");
    const step1 = await at();
    is("Tab 1 lands on the file chip", [step1.tag, step1.cls, step1.text], ["a", "out-file ch-chip", LABEL]);
    ok("and the popup is STILL OPEN - Tab used to close it", await page.isVisible("#clarify-pop:not([hidden])"));
    const walked = [];
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.press("Tab");
      walked.push(await at());
    }
    is("Tab 2 to 6 walk the five choices, in order", walked.map((w) => w.value), [...CHOICES, "Doesn't matter"]);
    ok("every one of them is a button, so Enter has one meaning there", walked.every((w) => w.tag === "button"));
    await page.keyboard.press("Shift+Tab");
    const back = await at();
    is("Shift-Tab walks back to the fourth choice", back.value, CHOICES[3]);
    await page.keyboard.press("Tab");
    ok("and Tab returns to the no-preference answer", (await at()).value === "Doesn't matter");
    note(`walk: ${["chip", ...walked.map((w) => `choice ${w.value.slice(0, 18)}`)].join(" -> ")}`);

    section("5. Enter answers the focused choice, Escape closes");
    await page.keyboard.press("Escape");
    const closed = await page.evaluate(() => ({ hidden: document.getElementById("clarify-pop").hidden, focus: document.activeElement?.id || "" }));
    is("Escape closes the popup and hands the caret to the Clarify button", closed, { hidden: true, focus: "btn-clarify" });
    await page.click("#btn-clarify");
    await page.waitForSelector("#clarify-pop:not([hidden]) .ch-row", { timeout: 10_000 });
    await page.waitForTimeout(200);
    await page.keyboard.press("Tab"); // chip
    await page.keyboard.press("Tab"); // choice 1
    await page.keyboard.press("Tab"); // choice 2
    await page.keyboard.press("Tab"); // choice 3
    const target = await at();
    is("the third choice has the caret", target.value, CHOICES[2]);
    await page.keyboard.press("Enter");
    const answered = await page.waitForFunction(() => document.querySelectorAll("#clarify-pop .ch-row.is-answered").length, null, { timeout: 10_000 }).then((h) => h.jsonValue()).catch(() => 0);
    is("Enter on a choice answers it through the page's own route", answers.length, 1);
    is("with the body the turn's own card posts", [answers[0]?.body?.id, answers[0]?.body?.answer, answers[0]?.body?.requestId], ["cb042f7d", CHOICES[2], "p1"]);
    ok("and the row repaints as the answered card it will be after the poll", answered === 1, `answered rows: ${answered}`);
    const after = await page.evaluate(() => {
      const card = document.querySelector("#clarify-pop .ch-row.is-answered");
      return {
        band: (card.querySelector(".ch-band")?.innerText || "").replace(/\s+/g, " ").trim(),
        answer: (card.querySelector(".ch-answer")?.innerText || "").trim().slice(0, 40),
        when: (card.querySelector(".ch-when")?.innerText || "").replace(/\s+/g, " ").trim(),
        metaLines: (card.querySelector(".ch-meta")?.innerText || "").replace(/\s+/g, " ").trim(),
        questionMuted: Boolean(card.querySelector(".ch-q.is-muted")),
      };
    });
    ok("the answered card says answered, in a word", /^answered · row 1646/i.test(after.band), after.band);
    ok("its answer is its own block and the question is the muted half", after.answer.length > 0 && after.questionMuted, `${after.answer} / muted ${after.questionMuted}`);
    ok("and provenance - who answered, when - is on it", /^answered by the reader · \d\d:\d\d/.test(after.when), after.when);
    is("with the metadata still one line", after.metaLines, "demo · Assistant #2");
    ok("no page error was raised on the way", pageErrors.length === 0, pageErrors.join(" | "));

    section("6. the answered card the same surface draws");
    const answeredShot = path.join(outDir, "06-card-answered-live.png");
    await page.locator("#clarify-pop .ch-row.is-answered").first().screenshot({ path: answeredShot });
    note(`answered card: ${answeredShot}`);
  }, { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
} finally {
  if (panel?.stop) await panel.stop();
  if (!keep) rmSync(dir, { recursive: true, force: true });
}

console.log(`\n${failures ? "FAIL" : "PASS"}  ${checks - failures}/${checks} checks held`);
process.exit(failures ? 1 : 0);
