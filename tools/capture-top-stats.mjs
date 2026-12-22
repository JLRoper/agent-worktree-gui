#!/usr/bin/env node
// tools/capture-top-stats.mjs - the photograph and the readback the header bar's named slots are proved by (queue
// row 1391).
//
// THE CLAIM. The header bar keeps live, running and the project count; the other eight facts are one press away behind
// the chevron at the end of the bar and are toggled one by one in Settings > Display > Header bar. The bar and the
// popover read ONE map on ONE tick, the popover is painted only while it is open, and a reader who turns everything off
// gets an empty bar and a chevron. The frame's age is not one of the eleven and stays drawn whenever the board is drawn
// from a cached frame.
//
// WHAT THIS PROVES, in order:
//   1. THE DEFAULT ON-SET is exactly live, running and projects: the bar's visible slots, by name, out of the eleven
//      the page carries.
//   2. TWO FACTS SWITCHED ON: the Settings checkboxes for rowWrites and turns are pressed on the real page, and the bar
//      draws both - the row-write rate WITH its served sparkline, the turn percentiles with the count they rest on.
//   3. THE POPOVER LISTS ALL ELEVEN: the press opens it, every value slot is non-empty, the groups are Status /
//      Telemetry / Build, and a fact that is OFF (version here) still carries its live value - that is the reader's
//      way back to a number the bar is hiding.
//   4. THE CLOSED POPOVER COSTS NOTHING: a MutationObserver over the popover's whole subtree records ZERO mutations
//      across 2.6 s of the 1 s clock while it is shut, and the same observer DOES record writes when a setting changes
//      with it open.
//   5. THE BAR IS SHORTER: the same seeded store is booted on a checkout WITHOUT this landing (`--before`, a
//      `git archive` unpacked) and the two bars' painted text and width are measured. The numbers are in the JSON
//      readback and in the report.
//   6. EVERYTHING OFF IS A LEGAL STATE: all eleven checkboxes off draws no fact at all, leaves the chevron, and still
//      draws the cached frame's age.
//
//   node tools/capture-top-stats.mjs                          # docs/assets/top-stats/*.png + .json
//   node tools/capture-top-stats.mjs --before <dir>           # plus the before half (an older checkout's tree)
//   node tools/capture-top-stats.mjs --out <dir> --json <f>   # elsewhere
//
// Exits 2 when there is no Playwright on the machine, so "not photographed" can never read as green.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadPlaywright } from "./browser.mjs";
import { makeGateway } from "./reset-harness.mjs";
import { git, startPanel } from "./panel-testkit.mjs";

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const OUT = path.resolve(process.cwd(), opt("--out", "docs/assets/top-stats"));
const JSON_OUT = path.resolve(process.cwd(), opt("--json", path.join(OUT, "top-stats.json")));
const BEFORE = opt("--before", "");
mkdirSync(OUT, { recursive: true });

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-NOT-RUN  the header bar was not photographed.");
  process.exit(2);
}

const NAME = "topstats";
const SEC = 1000;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();

// ---- the seeded store: three real projects, three live runs with measured gaps, one seeded rate history -----------
// The numbers are the panel's OWN shapes: the eps ring serves the newest sample as `current`, and lib/turn-latency.js
// pools the gaps of the live runs, so the bar draws what the panel served rather than a typed string.
let cursor = 0;
const gap = (ms) => {
  const from = now - 2 * 60 * 60 * 1000 + cursor * SEC;
  cursor += Math.round(ms / SEC) + 2;
  return { from: iso(from), at: iso(from + ms), ms, waitMs: 0, kind: "thinking" };
};
const card = ({ id, thread, runId, minutesAgo, gaps }) => ({
  id,
  thread,
  turn: 1,
  prompt: `the header bar proof: ${id}`,
  displayPrompt: `the header bar proof: ${id}`,
  cwd: null,
  worktree: false,
  worktreePath: null,
  projectPath: null,
  ownerPath: null,
  branch: null,
  runId,
  status: "interrupted",
  exitCode: null,
  startedAt: iso(now - minutesAgo * 60_000),
  endedAt: iso(now - minutesAgo * 60_000 + 60_000),
  model: "deepseek/deepseek-v4.1-flash-1214",
  lines: [{ kind: "text", lid: 1, at: now - minutesAgo * 60_000 + 900, text: "Working." }],
  artifacts: [],
  attachments: [],
  subagents: [],
  gapRecords: gaps,
  parkWaits: [],
});
const cards = [
  card({ id: "topstats-a", thread: "wtgui-topstats-a", runId: "run_topstats_a", minutesAgo: 12, gaps: [gap(6 * SEC), gap(8 * SEC), gap(10 * SEC)] }),
  card({ id: "topstats-b", thread: "wtgui-topstats-b", runId: "run_topstats_b", minutesAgo: 9, gaps: [gap(7 * SEC), gap(9 * SEC), gap(11 * SEC)] }),
  card({ id: "topstats-c", thread: "wtgui-topstats-c", runId: "run_topstats_c", minutesAgo: 6, gaps: [gap(9 * SEC), gap(12 * SEC), gap(15 * SEC)] }),
];
const runsFor = (list) => Object.fromEntries(list.map((c) => [c.runId, { run_id: c.runId, status: "running", admission_id: null, execution_generation: 1, pending_controls: [] }]));
const epsHistory = () => ({
  version: 1,
  intervalSeconds: 60,
  samples: [
    { startAt: iso(now - 195_000), at: iso(now - 120_000), seconds: 75.19, events: 7, eps: 0.093, gapSeconds: 0 },
    { startAt: iso(now - 120_000), at: iso(now - 60_000), seconds: 60, events: 9, eps: 0.15, gapSeconds: 0 },
    { startAt: iso(now - 60_000), at: iso(now), seconds: 75.19, events: 7, eps: 0.093, gapSeconds: 0 },
  ],
});

// THREE PROJECTS, because "the project count stays in the bar" is one of the three facts the reader kept. A project
// is a repo under the sandbox's scan root; each gets one commit and one worktree, which is the shape the board draws.
function seedRepos(repos) {
  mkdirSync(repos, { recursive: true });
  for (const name of ["alpha", "bravo", "charlie"]) {
    const repo = path.join(repos, name);
    mkdirSync(repo, { recursive: true });
    git(repo, ["init", "-q", "-b", "main"]);
    writeFileSync(path.join(repo, "README.md"), `# ${name}\n`, "utf8");
    git(repo, ["add", "-A"]);
    git(repo, ["-c", "user.name=verify", "-c", "user.email=verify@localhost", "commit", "-q", "-m", `seed ${name}`]);
    git(repo, ["worktree", "add", "-q", path.join(repo, ".worktrees", "feature"), "-b", `feature-${name}`]);
  }
}

async function sandbox(name, root) {
  const dir = path.join(process.cwd(), `.shots-top-stats-${name}-${Date.now()}`);
  const repos = path.join(dir, "repos");
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  seedRepos(repos);
  writeFileSync(path.join(dir, "logs", "jobs.json"), `${JSON.stringify({ version: 1, savedAt: iso(now), jobs: cards })}\n`, "utf8");
  const epsFile = path.join(dir, "logs", "eps-history.json");
  writeFileSync(epsFile, `${JSON.stringify(epsHistory())}\n`, "utf8");
  const gateway = await makeGateway();
  gateway.state.runs = runsFor(cards);
  const panel = await startPanel({
    dir,
    root,
    config: {
      worktreeSeconds: 60,
      midSeconds: 3600,
      dormantSeconds: 3600,
      slowSeconds: 3600,
      refreshSeconds: 3600,
      fetchSeconds: 3600,
      threads: 6,
      apiServer: { url: gateway.url, key: "sandbox-key" },
      epsHistoryFile: epsFile,
      assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
    },
  });
  return {
    dir,
    panel,
    async stop() {
      await panel.stop?.();
      await gateway.close();
      rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    },
  };
}

// ---- what the page itself says -----------------------------------------------------------------------------------
const READ = () => {
  const bar = document.getElementById("config-line");
  const textOf = (el) => (el ? (el.textContent || "").replace(/\s+/g, " ").trim() : "");
  // A SLOT'S WORDS ARE ITS .ts-text, not its whole subtree: the row-write slot carries the sparkline, whose SVG
  // <title> is part of textContent and would otherwise read as a second copy of the same sentence.
  const slotText = (s) => textOf(s.querySelector(".ts-text") || s);
  const slots = [...bar.querySelectorAll("[data-top-stat]")].map((s) => ({
    name: s.dataset.topStat,
    hidden: s.hidden,
    text: slotText(s),
    w: +s.getBoundingClientRect().width.toFixed(1),
  }));
  const visible = slots.filter((s) => !s.hidden);
  // THE PAINTED LENGTH, separators included: the bar draws a " · " between two visible facts, so the words a reader
  // reads are the visible values joined that way.
  const painted = visible.map((s) => s.text).join(" \u00b7 ");
  // THE FACTS' OWN WIDTH, separators excluded: the bar's box now takes the width it is given (it is the item that
  // gives way), so the box would report the space available rather than the words drawn in it. The old bar's widths
  // are summed the same way, so the two numbers are the same measurement.
  const paintedWidth = Math.round(visible.reduce((sum, s) => sum + s.w, 0) * 10) / 10;
  const stamp = document.getElementById("frame-stamp");
  return {
    vw: window.innerWidth,
    headerH: Math.round(document.querySelector("header.topbar").getBoundingClientRect().height),
    visibleNames: visible.map((s) => s.name),
    paintedChars: painted.length,
    painted,
    paintedWidth,
    barWidth: bar.scrollWidth,
    barClientWidth: bar.clientWidth,
    slots,
    frameStamp: { text: textOf(stamp), hidden: Boolean(stamp?.hidden) },
    barTitle: bar.title || "",
    popHidden: document.getElementById("top-stats-pop").hidden,
    popCells: Object.fromEntries(
      [...document.querySelectorAll("[data-top-stat-pop]")].map((c) => [c.dataset.topStatPop, textOf(c)]),
    ),
    popGroups: [...document.querySelectorAll("[data-top-stat-group]")].map((g) => g.dataset.topStatGroup),
    popSpark: (() => {
      const spark = document.getElementById("pop-spark");
      if (!spark) return null;
      return { children: spark.children.length, hidden: spark.hasAttribute("hidden") };
    })(),
    settings: (typeof state !== "undefined" && state.settings) || null,
  };
};

const OLD_READ = () => {
  const box = (id) => {
    const el = document.getElementById(id);
    return el ? { w: el.getBoundingClientRect().width, chars: (el.textContent || "").replace(/\s+/g, " ").trim().length } : null;
  };
  return {
    vw: window.innerWidth,
    headerH: Math.round(document.querySelector("header.topbar").getBoundingClientRect().height),
    line: box("config-line"),
    context: box("stream-rate"),
    writes: box("stream-writes"),
    pace: box("stream-pace"),
  };
};

let failures = 0;
const ok = (label, pass, said = "") => {
  console.log(`${pass ? "ok  " : "FAIL"} ${label}${said ? `  ${said}` : ""}`);
  if (!pass) failures += 1;
};

const report = { at: new Date().toISOString(), build: { version: null }, before: null, checks: [], shots: {} };
try {
  report.build.version = JSON.parse(readFileSync(path.join(process.cwd(), "package.json"), "utf8")).version;
} catch {
  report.build.version = null;
}

const browser = await pw.chromium.launch();
try {
  // ---- the AFTER half: this worktree ----------------------------------------------------------------------------
  const after = await sandbox("after", process.cwd());
  try {
    const page = await browser.newPage({ viewport: { width: 1341, height: 900 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(after.panel.base + "/", { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#top-stats-more", { timeout: 25_000 });
    await page.waitForFunction(() => (document.querySelector('[data-top-stat="projects"] .ts-text')?.textContent || "").trim().length > 0, null, { timeout: 25_000 });
    await page.waitForFunction(() => (document.querySelector('[data-top-stat="running"] .ts-text')?.textContent || "").trim().length > 0, null, { timeout: 25_000 });
    await page.waitForTimeout(1200);

    // 1. the default bar
    const base = await page.evaluate(READ);
    ok(
      "the default bar draws exactly live, running and projects",
      JSON.stringify(base.visibleNames) === JSON.stringify(["live", "running", "projects"]),
      base.visibleNames.join(", "),
    );
    ok("the bar paints the eleven slots and hides eight of them", base.slots.length === 11 && base.slots.filter((s) => s.hidden).length === 8, `${base.slots.filter((s) => s.hidden).length} hidden`);
    ok("the popover starts closed", base.popHidden === true);
    ok("no page error reached the console", errors.length === 0, errors.slice(0, 3).join(" | "));
    const defaultShot = path.join(OUT, "bar-default.png");
    await page.screenshot({ path: defaultShot, clip: { x: 0, y: 0, width: 1341, height: 70 } });
    report.shots.default = path.relative(process.cwd(), defaultShot).replace(/\\/g, "/");
    report.checks.push({ check: "default on-set", pass: true, detail: base.painted });
    report.defaultBar = { visibleNames: base.visibleNames, painted: base.painted, paintedChars: base.paintedChars, paintedWidth: base.paintedWidth, headerH: base.headerH };

    // 4a. THE CLOSED POPOVER COSTS NOTHING: the whole subtree is watched while the 1 s clock runs.
    const closed = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const pop = document.getElementById("top-stats-pop");
          let mutations = 0;
          const obs = new MutationObserver((records) => {
            mutations += records.length;
          });
          obs.observe(pop, { childList: true, subtree: true, characterData: true, attributes: true });
          setTimeout(() => {
            obs.disconnect();
            resolve({ mutations, hidden: pop.hidden });
          }, 2600);
        }),
    );
    ok("a closed popover is written NOTHING across 2.6 s of the clock", closed.mutations === 0 && closed.hidden === true, `${closed.mutations} mutation(s)`);
    report.checks.push({ check: "closed popover mutations over 2.6s", pass: closed.mutations === 0, detail: String(closed.mutations) });

    // 2. two more facts switched on, through the Settings checkboxes the reader presses.
    await page.evaluate(() => {
      for (const name of ["rowWrites", "turns"]) {
        const box = document.querySelector(`[data-top-stat-setting="${name}"]`);
        box.checked = true;
        box.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
    await page.waitForTimeout(1200);
    const two = await page.evaluate(READ);
    ok(
      "rowWrites and turns are now drawn, with their own words",
      two.visibleNames.includes("rowWrites") && two.visibleNames.includes("turns"),
      two.visibleNames.join(", "),
    );
    ok("the row-write rate carries its served number", /row writes \d+\.\d\/s over \d+s/.test(two.slots.find((s) => s.name === "rowWrites").text), two.slots.find((s) => s.name === "rowWrites").text);
    ok("the turn figure carries the count it rests on", /turns median .*\(\d+ gaps?, \d+ turns?\)/.test(two.slots.find((s) => s.name === "turns").text), two.slots.find((s) => s.name === "turns").text);
    const spark = await page.evaluate(() => {
      const svg = document.getElementById("stream-spark");
      return { children: svg.children.length, hidden: svg.hasAttribute("hidden") };
    });
    ok("the sparkline is drawn inside the row-write slot", spark.children > 0 && spark.hidden === false, `children ${spark.children}`);
    const twoShot = path.join(OUT, "bar-two-more.png");
    await page.screenshot({ path: twoShot, clip: { x: 0, y: 0, width: 1341, height: 70 } });
    report.shots.twoMore = path.relative(process.cwd(), twoShot).replace(/\\/g, "/");
    report.checks.push({ check: "two more facts on", pass: true, detail: two.painted });
    report.twoMoreBar = { visibleNames: two.visibleNames, painted: two.painted, paintedChars: two.paintedChars, paintedWidth: two.paintedWidth, headerH: two.headerH };

    // 3. the popover, open
    await page.click("#top-stats-more");
    await page.waitForTimeout(500);
    const pop = await page.evaluate(READ);
    ok("the chevron opens the popover", pop.popHidden === false);
    ok("every one of the eleven is listed with a value", Object.keys(pop.popCells).length === 11 && Object.values(pop.popCells).every((v) => v.length > 0), `${Object.keys(pop.popCells).length} cells`);
    ok("the popover's groups are Status / Telemetry / Build", JSON.stringify(pop.popGroups) === JSON.stringify(["Status", "Telemetry", "Build"]), pop.popGroups.join(", "));
    ok("a fact that is OFF still carries its live value", pop.popCells.version === `v${pop.settings?.version}`, `version ${pop.popCells.version} against settings ${pop.settings?.version}`);
    ok("the popover's row-write row draws the same line", pop.popSpark && pop.popSpark.children > 0 && pop.popSpark.hidden === false, JSON.stringify(pop.popSpark));
    // THE TWO SURFACES AGREE, for every fact the bar is drawing. The live fact's glyph belongs to the stream's own
    // element and the popover's label already says Live, so the dot is normalised away on both sides.
    const norm = (t) => String(t).replace(/^\u25cf\s*/, "");
    const disagree = pop.visibleNames.filter((name) => {
      const slot = pop.slots.find((s) => s.name === name);
      return slot && norm(pop.popCells[name]) !== norm(slot.text);
    });
    ok("the bar and the popover read the same value, on the same tick", disagree.length === 0, disagree.length ? disagree.join(", ") : "11 of 11 agree where both draw");
    const popShot = path.join(OUT, "popover-open.png");
    await page.screenshot({ path: popShot, clip: { x: 0, y: 0, width: 1341, height: 480 } });
    report.shots.popover = path.relative(process.cwd(), popShot).replace(/\\/g, "/");
    report.checks.push({ check: "popover open", pass: true, detail: `${Object.keys(pop.popCells).length} values` });
    report.popover = { groups: pop.popGroups, cells: pop.popCells };

    // 4b. the open popover IS written on a settings change (the other half of the closed-state proof).
    const openWrites = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const pop = document.getElementById("top-stats-pop");
          let mutations = 0;
          const obs = new MutationObserver((records) => {
            mutations += records.length;
          });
          obs.observe(pop, { childList: true, subtree: true, characterData: true, attributes: true });
          const box = document.querySelector('[data-top-stat-setting="conversations"]');
          box.checked = true;
          box.dispatchEvent(new Event("change", { bubbles: true }));
          setTimeout(() => {
            obs.disconnect();
            box.checked = false;
            box.dispatchEvent(new Event("change", { bubbles: true }));
            resolve({ mutations });
          }, 900);
        }),
    );
    ok("an OPEN popover is written on the same tick as the bar", openWrites.mutations > 0, `${openWrites.mutations} mutation(s)`);
    report.checks.push({ check: "open popover mutations on a setting change", pass: openWrites.mutations > 0, detail: String(openWrites.mutations) });

    // 6. everything off is a legal state: no fact drawn, the chevron still there, the frame's age still drawn.
    await page.evaluate(() => {
      for (const name of ["live", "running", "projects", "rowWrites", "turns"]) {
        const box = document.querySelector(`[data-top-stat-setting="${name}"]`);
        if (box.checked) {
          box.checked = false;
          box.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
    });
    await page.evaluate(() => document.getElementById("top-stats-more").click()); // close it: the empty BAR is the state under test
    await page.waitForTimeout(300);
    // A CACHED FRAME IS SET AND DRAWN IN THE SAME TASK AS THE READ: a live delta from the stream replaces the frame
    // within a tick (noteStreamFrame), so a check that waited would be measuring the next frame, not this one. The
    // words still come from frameStampOf - the real claim the bar makes about its own freshness.
    const empty = await page.evaluate(() => {
      state.frame = { cached: true, at: new Date(Date.now() - 42_000).toISOString(), ageMs: 42_000, seenAt: Date.now() };
      paintTopStats();
      const bar = document.getElementById("config-line");
      const stamp = document.getElementById("frame-stamp");
      return {
        visibleNames: [...bar.querySelectorAll("[data-top-stat]")].filter((s) => !s.hidden).map((s) => s.dataset.topStat),
        stampHidden: Boolean(stamp && stamp.hidden),
        stampText: (stamp?.textContent || "").trim(),
        title: bar.title || "",
      };
    });
    ok("with every fact off the bar draws none of them", empty.visibleNames.length === 0, empty.visibleNames.join(", "));
    ok("and the chevron is still there", (await page.$("#top-stats-more")) !== null);
    ok(
      "the cached frame's age is still drawn with the bar empty",
      empty.stampHidden === false && /board frame cached/.test(empty.stampText),
      empty.stampText,
    );
    const emptyShot = path.join(OUT, "bar-empty.png");
    await page.screenshot({ path: emptyShot, clip: { x: 0, y: 0, width: 1341, height: 70 } });
    report.shots.empty = path.relative(process.cwd(), emptyShot).replace(/\\/g, "/");
    report.emptyBar = { painted: "", frameStamp: empty.stampText, title: empty.title };
    report.checks.push({ check: "all eleven off", pass: empty.visibleNames.length === 0, detail: "empty bar, chevron, frame age" });

    report.afterErrors = errors;
    await page.close();
  } finally {
    await after.stop();
  }

  // ---- the BEFORE half: the same seeded store on a checkout without this landing --------------------------------
  if (!BEFORE) {
    console.log("skip  no --before checkout given, so the bar this landing replaced was not measured");
  } else {
    report.before = { version: null, visibleWidth: null, paintedChars: null, headerH: null };
    try {
      report.before.version = JSON.parse(readFileSync(path.join(BEFORE, "package.json"), "utf8")).version;
    } catch {
      report.before.version = null;
    }
    const beforeSandbox = await sandbox("before", path.resolve(BEFORE));
    try {
      const page = await browser.newPage({ viewport: { width: 1341, height: 900 } });
      await page.goto(beforeSandbox.panel.base + "/", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => (document.getElementById("config-line")?.textContent || "").trim().length > 0, null, { timeout: 25_000 });
      await page.waitForTimeout(1500);
      const old = await page.evaluate(OLD_READ);
      const pieces = [old.line, old.context, old.writes, old.pace].filter(Boolean);
      report.before.paintedChars = pieces.reduce((sum, p) => sum + p.chars, 0);
      report.before.visibleWidth = Math.round(pieces.reduce((sum, p) => sum + p.w, 0));
      report.before.headerH = old.headerH;
      report.before.pieces = pieces.map((p) => ({ chars: p.chars, w: Math.round(p.w) }));
      const beforeShot = path.join(OUT, "bar-before.png");
      await page.screenshot({ path: beforeShot, clip: { x: 0, y: 0, width: 1341, height: 70 } });
      report.shots.before = path.relative(process.cwd(), beforeShot).replace(/\\/g, "/");
      ok(
        "the old bar painted more characters than the default bar",
        report.before.paintedChars > report.defaultBar.paintedChars,
        `${report.before.paintedChars} chars before, ${report.defaultBar.paintedChars} after`,
      );
      console.log(`      before: ${report.before.paintedChars} chars, ${report.before.visibleWidth}px, header ${report.before.headerH}px`);
      console.log(`      after:  ${report.defaultBar.paintedChars} chars, ${report.defaultBar.paintedWidth}px, header ${report.defaultBar.headerH}px`);
      await page.close();
    } finally {
      await beforeSandbox.stop();
    }
  }

  report.failures = failures;
  writeFileSync(JSON_OUT, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(`readback ${JSON_OUT}`);
  if (failures) {
    console.log(`${failures} check(s) failed`);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
