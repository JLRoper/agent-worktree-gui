#!/usr/bin/env node
// tools/measure-uiux.mjs - the 2.6.3 UI/UX audit's measurement method, runnable.
//
// WHAT THIS IS. docs/reports/uiux-audit-2026-12-05.html froze four sets of numbers at v2.6.3: eight
// contrast pairs, seven truncation cases, a type census and six geometry facts. The comparison audit at
// the end of the remediation initiative has to be measured against those numbers, and a comparison is only
// worth something when both sides were taken the same way. This script is that way, written down.
//
// HOW IT MEASURES, in the audit's own words: "Numbers come from Chromium computed styles on the same
// instance: clientWidth and scrollWidth for truncation, computed colour pairs for contrast, and bounding
// boxes for geometry." So:
//   contrast      the element's computed colour against the nearest opaque background, WCAG 2.1 relative
//                 luminance, two decimals
//   truncation    clientWidth and scrollWidth of the element the audit named, in CSS px
//   type census   every visible text run with its own direct text node, by computed font-size, with the
//                 project-name runs (19px and 20px) excluded, which is the total the audit reports
//   geometry      bounding boxes: table row, queue row, the float and the board main, the settings window,
//                 the header at 1440 / 1100 / 900, and document width against the viewport
//
// HOW IT RUNS. A scratch panel on a free port, never the live one at 7331: a COPY of the live data
// directory under the scratch folder, the same scan roots, the assistant loop switched off (a measurement
// must not start a run), and the measured queue row pinned to the state the audit measured it in. The live
// panel is never opened, restarted or written to.
//
// THE PIN. The audit's headline truncation case is queue row 971, 106 characters, measured while it was
// QUEUED: 120px of 575px. A done row renders its title at weight 400 (public/queue.css:58), 18px narrower
// than the queued row the audit measured, and the live queue has since closed that row. So the state copy
// has row 971 set back to queued, by id, and this script says so in its output. That is the only edit it
// makes to the state, and it is what makes the same case measurable on any build.
//
// WHAT IT IS NOT. It is not a gate. A comparison harness that goes red when the interface improves is not a
// gate: the baseline is a record, not a contract. --assert exists for a parity proof and for a reader who
// wants the strict answer, and it is deliberately not wired into package.json's verify:* scripts.
//
//   node tools/measure-uiux.mjs                       measure and print the tables
//   node tools/measure-uiux.mjs --shots --out <dir>   also save the 1440 / 1100 / 900 reference shots
//   node tools/measure-uiux.mjs --json <file>         write the run record
//   node tools/measure-uiux.mjs --state <dir>         measure a prepared data directory instead of a copy
//   node tools/measure-uiux.mjs --config <file>       take scan roots and projects from this config
//   node tools/measure-uiux.mjs --root <dir>          serve a different checkout (a git archive)
//   node tools/measure-uiux.mjs --assert              exit 1 unless the frozen audit's measurements reproduce
//   node tools/measure-uiux.mjs --keep                keep the scratch state copy for inspection
//
// PINNED and POPULATION are marked in the output. A pinned value is a property of the stylesheet or of the
// named case, so a change in it is a finding. A population value moves with how many projects, worktrees
// and queue rows the board happens to hold, which is why every run also prints the state stamp the audit
// printed: projects, worktrees, unmerged, dirty.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, notRun } from "./browser.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_FILE = path.join(ROOT, "docs", "reports", "uiux-baseline", "measurements.json");
const MEASURED_ROW = {
  id: 971,
  title: "Playwright UI/UX audit of agent-worktree-gui - good, bad, and prioritized improvements with an HTML report",
  thread: "wtgui-read-queue-row-971-in-your-q-927cba",
  budget: 4500,
};
const MEASURED_PROJECT = "agent-worktree-gui";
const VIEWPORTS = [
  { w: 1440, h: 950, label: "1440" },
  { w: 1100, h: 900, label: "1100" },
  { w: 900, h: 800, label: "900" },
];

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const flag = (name) => argv.includes(name);
const LIVE = path.resolve(opt("--live", path.join(os.homedir(), ".wag")));
const ROOT_OVERRIDE = opt("--root", null) ? path.resolve(opt("--root", null)) : null;
const SERVE_ROOT = ROOT_OVERRIDE || ROOT;
const GIVEN_STATE = opt("--state", null) ? path.resolve(opt("--state", null)) : null;
const OUT = opt("--out", null) ? path.resolve(opt("--out", null)) : null;
const JSON_OUT = opt("--json", null) ? path.resolve(opt("--json", null)) : null;
const ASSERT = flag("--assert");
const KEEP = flag("--keep");
const SHOTS = flag("--shots") || Boolean(OUT);

const runDir = path.join(os.tmpdir(), "wag", "uiux-measure", `run-${process.pid}`);
const dataRoot = GIVEN_STATE || runDir;
const statePath = path.join(dataRoot, "state");
const shotsDir = OUT || path.join(runDir, "shots");

const pinned = [];
const population = [];
const failures = [];

const say = (line = "") => console.log(line);
const baseline = existsSync(BASELINE_FILE) ? JSON.parse(readFileSync(BASELINE_FILE, "utf8")) : null;
if (!baseline) {
  say(`not measured: no baseline at ${BASELINE_FILE}`);
  process.exit(ASSERT ? 1 : 0);
}
const baseOf = (section, key) => (baseline[section] || []).find((row) => row.key === key) || null;

// The numbers are only the audit's numbers if the page they were read from is still the page that was
// frozen. A re-rendered or edited audit is a new report with new numbers, and an assert against the old
// ones would be measuring something nobody wrote down.
const AUDIT_FILE = path.join(ROOT, "docs", "reports", "uiux-audit-2026-12-05.html");
function auditIntegrity() {
  const expected = baseline.audit?.reportSha256 || null;
  if (!expected) return { ok: false, why: "measurements.json carries no audit sha256" };
  if (!existsSync(AUDIT_FILE)) return { ok: false, why: `no audit at ${AUDIT_FILE.replace(/\\/g, "/")}` };
  const sha256 = createHash("sha256").update(readFileSync(AUDIT_FILE)).digest("hex");
  return {
    ok: sha256 === expected,
    sha256,
    expected,
    why: sha256 === expected ? null : `bytes changed: ${sha256.slice(0, 16)} is not the frozen ${expected.slice(0, 16)}`,
  };
}

// ---- the scratch state -------------------------------------------------------------------------------
function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

// The live panel's config lives beside the PRIMARY checkout, not beside a worktree: config.json is state
// and is not committed. `git rev-parse --git-common-dir` from either one names the same git directory,
// whose parent is the checkout the reader starts the panel from.
function primaryCheckout() {
  try {
    const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: ROOT, encoding: "utf8" }).trim();
    return path.dirname(path.resolve(ROOT, common));
  } catch {
    return ROOT;
  }
}

function readLiveConfig() {
  const explicit = opt("--config", null);
  const candidates = [
    explicit ? path.resolve(explicit) : null,
    path.join(primaryCheckout(), "config.json"),
    path.join(ROOT, "config.json"),
  ].filter(Boolean);
  for (const file of candidates) {
    if (!existsSync(file)) continue;
    try {
      return { file, config: JSON.parse(readFileSync(file, "utf8")) };
    } catch {
      /* a torn read is not this script's problem; the next candidate is tried */
    }
  }
  return { file: null, config: {} };
}

function copyState(from, to) {
  mkdirSync(to, { recursive: true });
  const skip = (name) => name.includes(".tmp") || name === "gateway-restart.log" || name.endsWith(".log");
  for (const part of ["state", "logs"]) {
    const source = path.join(from, part);
    if (!existsSync(source)) continue;
    cpSync(source, path.join(to, part), { recursive: true, filter: (p) => !skip(path.basename(p)) });
  }
  // Attachments are named by messages and never measured; the directory exists so the panel does not have
  // to invent it under a path it thinks is missing.
  mkdirSync(path.join(to, "attachments"), { recursive: true });
}

// The one edit to the state copy: the measured row goes back to the state the audit measured it in.
function pinMeasuredRow() {
  const queueFile = path.join(statePath, "assistants", "assistant-3", "queue.json");
  if (!existsSync(queueFile)) return { pinned: false, why: `no queue at ${queueFile}` };
  const queue = JSON.parse(readFileSync(queueFile, "utf8"));
  const rows = Array.isArray(queue.tasks) ? queue.tasks : [];
  let row = rows.find((task) => String(task.id) === String(MEASURED_ROW.id));
  let inserted = false;
  if (!row) {
    row = {
      id: MEASURED_ROW.id,
      title: MEASURED_ROW.title,
      detail: "The measurement harness's pinned row: the case the 2.6.3 audit measured.",
      state: "queued",
      owner: null,
      createdBy: "assistant-3",
      createdAt: new Date().toISOString(),
      carriedKey: null,
      startedAt: null,
      doneAt: null,
      doneBy: null,
      readyAt: null,
      thread: MEASURED_ROW.thread,
      threads: [MEASURED_ROW.thread],
      threadTrees: {},
      runId: null,
      worktree: null,
      trees: [],
      project: MEASURED_PROJECT,
      files: [],
      lane: null,
      kind: "research",
      budget: MEASURED_ROW.budget,
      reviewPr: null,
      waveId: null,
      order: null,
      attempts: 0,
      reason: "",
      hold: null,
      movedFrom: [],
      abandoned: null,
      waveAdvance: null,
      pipelineRun: null,
      laneAllow: [],
    };
    rows.push(row);
    inserted = true;
  }
  const before = { state: row.state, doneAt: row.doneAt || null };
  row.state = "queued";
  row.doneAt = null;
  row.doneBy = null;
  if (!row.title) row.title = MEASURED_ROW.title;
  if (!row.thread) {
    row.thread = MEASURED_ROW.thread;
    row.threads = Array.isArray(row.threads) && row.threads.length ? row.threads : [MEASURED_ROW.thread];
  }
  if (!row.budget) row.budget = MEASURED_ROW.budget;
  queue.tasks = rows;
  writeFileSync(queueFile, `${JSON.stringify(queue, null, 2)}\n`, "utf8");
  return {
    pinned: true,
    inserted,
    before,
    after: { state: row.state, thread: row.thread || null, titleLength: String(row.title || "").length },
  };
}

// ---- the panel ---------------------------------------------------------------------------------------
async function startPanel({ root, configPath, port }) {
  const out = [];
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: {
      ...process.env,
      PANEL_CONFIG: configPath,
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "never",
      GIT_ASKPASS: "echo",
      PANEL_PARENT_WATCH_STDIN: "0",
      API_SERVER_KEY: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => out.push(chunk));
  child.stderr.on("data", (chunk) => out.push(chunk));
  let exited = null;
  child.on("exit", (code, signal) => {
    exited = { code, signal };
  });
  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 120_000;
  for (;;) {
    if (exited) throw new Error(`panel exited before it was ready (${JSON.stringify(exited)}):\n${out.join("")}`);
    try {
      const response = await fetch(`${base}/api/health`);
      if (response.ok) break;
    } catch {
      /* not listening yet */
    }
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`panel did not answer /api/health within 120s:\n${out.join("")}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  return {
    base,
    port,
    pid: child.pid,
    log: () => out.join(""),
    async stop() {
      if (!exited) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 8_000);
          timer.unref?.();
          child.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
          child.kill();
        });
        if (!exited) child.kill("SIGKILL");
      }
      child.stdin?.destroy();
      child.stdout?.destroy();
      child.stderr?.destroy();
    },
  };
}

// The board renders its cards as the scan finishes; a census taken halfway through is a census of a
// different board. Wait for the project count AND the table row count to hold still while the scan pool is
// idle. The folder headers carry an "N scanning" chip that is a TIER count (how many projects are read on
// the frequent scan), not progress: it never clears, so a test for the word "scanning" waited out the whole
// deadline on every run and then measured a board that was still filling. state.pool.inFlight is the page's
// own answer, and a stable row count covers a build that does not expose it.
async function settle(page, { deadlineMs = 240_000 } = {}) {
  const deadline = Date.now() + deadlineMs;
  let last = -1;
  let lastRows = -1;
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    const snapshot = await page.evaluate(() => {
      let inFlight = 0;
      try {
        inFlight = Number(state?.pool?.inFlight || 0);
      } catch {
        inFlight = 0;
      }
      return {
        projects: document.querySelectorAll("section.project[data-project]").length,
        rows: document.querySelectorAll("section.project[data-project] tr.row[data-key]").length,
        inFlight,
      };
    });
    if (snapshot.projects === last && snapshot.rows === lastRows && snapshot.inFlight === 0) {
      if (Date.now() - stableSince > 5_000) return snapshot.projects;
    } else {
      last = snapshot.projects;
      lastRows = snapshot.rows;
      stableSince = Date.now();
    }
    await page.waitForTimeout(300);
  }
  return last;
}

// ---- the page side -----------------------------------------------------------------------------------
// One library installed on the page once, so every probe reads the same numbers the same way.
const PAGE_LIB = () => {
  const parse = (colour) => {
    const match = String(colour || "").match(/rgba?\(([^)]+)\)/);
    if (!match) return null;
    const parts = match[1].split(",").map((value) => parseFloat(value));
    return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
  };
  const channel = (value) => {
    const s = value / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  const luminance = (colour) => 0.2126 * channel(colour.r) + 0.7152 * channel(colour.g) + 0.0722 * channel(colour.b);
  const hex = (colour) => {
    const two = (value) => Math.round(value).toString(16).padStart(2, "0");
    return `#${two(colour.r)}${two(colour.g)}${two(colour.b)}`;
  };
  window.__mui = {
    parse,
    hex,
    ratio(one, two) {
      const a = luminance(one);
      const b = luminance(two);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    },
    bgOf(el) {
      let node = el;
      while (node && node !== document.documentElement) {
        const colour = parse(getComputedStyle(node).backgroundColor);
        if (colour && colour.a > 0.999) return colour;
        node = node.parentElement;
      }
      return parse(getComputedStyle(document.body).backgroundColor) || { r: 0, g: 0, b: 0, a: 1 };
    },
    visible(el) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    },
    direct(el) {
      let text = "";
      for (const node of el.childNodes) if (node.nodeType === 3) text += node.nodeValue;
      return text.replace(/\s+/g, " ").trim();
    },
    find(probe) {
      if (probe.selector) {
        for (const el of document.querySelectorAll(probe.selector)) if (window.__mui.visible(el)) return el;
        return null;
      }
      if (probe.text) {
        for (const el of document.querySelectorAll("span, code, b, div, label, td, p, em, strong, a")) {
          if (!window.__mui.visible(el)) continue;
          if (window.__mui.direct(el).startsWith(probe.text)) return el;
        }
      }
      return null;
    },
  };
};

const CONTRAST_PROBES = [
  { key: "path", label: "Project path and secondary lines", selector: ".project-head .path" },
  { key: "badge", label: "Deliverables count badge", selector: "#deliver-badge" },
  { key: "live", label: "Live-over-SSE helper line", text: "Live over SSE" },
  { key: "muted", label: "Muted meta text", selector: ".project-head .chip" },
  { key: "unmerged", label: "Unmerged chip", selector: ".chip.bad" },
  { key: "dirty", label: "Dirty chip", selector: ".chip.warn" },
  // The board carries a green merged chip only when some project has a merged tree, which is content, not
  // style. When none is on the board the pair is still a property of the stylesheet, so it is measured on a
  // probe element the page's own class paints, and the run says "rendered probe".
  { key: "merged", label: "Merged chip", palette: { className: "chip good", text: "1 merged", host: ".project-head" } },
  // 12px text on the #1d232b panel surface: in this build the runs at that pair are the panel's own 12px
  // controls, so the body pair is measured on one of them (the Assistant button) rather than on a table cell.
  { key: "body", label: "Body text", selector: "#btn-assistant" },
];

const measureContrast = (page, probes) =>
  page.evaluate(
    (probes) =>
      probes.map((probe) => {
        let el = window.__mui.find(probe);
        let rendered = false;
        if (probe.palette) {
          const host = document.querySelector(probe.palette.host);
          if (!host) return { key: probe.key, found: false };
          el = document.createElement("span");
          el.className = probe.palette.className;
          el.textContent = probe.palette.text;
          host.appendChild(el);
          rendered = true;
        }
        if (!el) return { key: probe.key, found: false };
        const style = getComputedStyle(el);
        const fg = window.__mui.parse(style.color) || { r: 0, g: 0, b: 0, a: 1 };
        const bg = window.__mui.bgOf(el);
        const result = {
          key: probe.key,
          found: true,
          size: style.fontSize,
          fg: window.__mui.hex(fg),
          bg: window.__mui.hex(bg),
          ratio: Math.round(window.__mui.ratio(fg, bg) * 100) / 100,
          rendered,
        };
        if (rendered) el.remove();
        return result;
      }),
    probes,
  );

// The type census: every element that renders its own text, grouped by computed size. `max` drops the
// project-name runs, which the audit's total of 556 excludes.
const measureCensus = (page, max) =>
  page.evaluate((max) => {
    const all = new Map();
    const capped = new Map();
    let total = 0;
    let cappedTotal = 0;
    for (const el of document.body.querySelectorAll("*")) {
      if (!window.__mui.visible(el)) continue;
      if (!window.__mui.direct(el)) continue;
      const size = getComputedStyle(el).fontSize;
      const px = parseFloat(size);
      total += 1;
      all.set(size, (all.get(size) || 0) + 1);
      if (!max || px <= max) {
        cappedTotal += 1;
        capped.set(size, (capped.get(size) || 0) + 1);
      }
    }
    const by = (map) => Object.fromEntries([...map.entries()].sort((a, b) => parseFloat(b[0]) - parseFloat(a[0])));
    return { total, bySize: by(all), cappedTotal, cappedBySize: by(capped) };
  }, max);

const measureQueueRow = (page) =>
  page.evaluate((rowId) => {
    const row = document.querySelector(`#as-assistant-3 [data-as-qrow="${rowId}"]`);
    const heights = [...document.querySelectorAll("#as-assistant-3 .as-task")].map((el) =>
      Math.round(el.getBoundingClientRect().height),
    );
    const float = document.querySelector("#assistant");
    const main = document.querySelector("main");
    if (!row) return { found: false, rows: heights.length, heights };
    const read = (el) =>
      el
        ? {
            client: el.clientWidth,
            scroll: el.scrollWidth,
            size: getComputedStyle(el).fontSize,
            weight: getComputedStyle(el).fontWeight,
            text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60),
          }
        : null;
    return {
      found: true,
      rows: heights.length,
      heights,
      height: Math.round(row.getBoundingClientRect().height),
      state: row.querySelector(".as-task-state")?.textContent.trim() || "",
      title: read(row.querySelector(".as-task-title")),
      thread: read(row.querySelector(".as-task-agent-thread")),
      float: float ? Math.round(float.getBoundingClientRect().width) : null,
      main: main ? Math.round(main.getBoundingClientRect().width) : null,
    };
  }, MEASURED_ROW.id);

const measureTable = (page, project) =>
  page.evaluate((project) => {
    const sections = [...document.querySelectorAll("section.project[data-project]")];
    const section =
      sections.find((node) => (node.querySelector(".project-head .path")?.textContent || "").includes(project)) || sections[0];
    if (!section) return { found: false };
    const table = section.querySelector("table");
    if (!table) return { found: false, why: "no table" };
    const head = [...table.querySelectorAll("thead th")].map((th) => ({
      label: th.textContent.replace(/\s+/g, " ").trim().slice(0, 24),
      width: Math.round(th.getBoundingClientRect().width),
      client: th.clientWidth,
      scroll: th.scrollWidth,
    }));
    const rows = [...table.querySelectorAll("tbody tr")];
    const branchCells = [];
    const verdictBadges = [];
    for (const row of rows) {
      const branch = row.querySelector("td.branch, td.mono.branch");
      if (branch) {
        branchCells.push({
          client: branch.clientWidth,
          scroll: branch.scrollWidth,
          text: (branch.textContent || "").trim().slice(0, 50),
        });
      }
      for (const badge of row.querySelectorAll("td.verdict *, .verdict span, .verdict b")) {
        if (!window.__mui.visible(badge)) continue;
        const text = (badge.textContent || "").replace(/\s+/g, " ").trim();
        if (text.length < 4) continue;
        verdictBadges.push({ client: badge.clientWidth, scroll: badge.scrollWidth, text: text.slice(0, 40) });
      }
    }
    const clipped = branchCells.filter((cell) => cell.scroll > cell.client + 1);
    return {
      found: true,
      name: section.dataset.project,
      rows: rows.length,
      rowHeight: rows.length ? Math.round(rows[0].getBoundingClientRect().height) : null,
      head,
      branch: {
        cells: branchCells.length,
        clipped: clipped.length,
        widest: branchCells.slice().sort((a, b) => b.scroll - a.scroll)[0] || null,
      },
      verdict: {
        badges: verdictBadges.length,
        unmerged:
          verdictBadges.filter((cell) => cell.text.startsWith("UNMERGED")).sort((a, b) => b.scroll - a.scroll)[0] || null,
      },
    };
  }, project);

const measureHeader = (page) =>
  page.evaluate(() => {
    const header = document.querySelector("header.topbar") || document.querySelector("header");
    return {
      header: header ? Math.round(header.getBoundingClientRect().height) : null,
      docScroll: document.documentElement.scrollWidth,
      docClient: document.documentElement.clientWidth,
    };
  });

const measureSettings = (page) =>
  page.evaluate(() => {
    const window_ = document.querySelector("#settings");
    if (!window_ || window_.classList.contains("hidden")) return { found: false };
    const rect = window_.getBoundingClientRect();
    const body = window_.querySelector(".settings-body");
    return {
      found: true,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      overflow: getComputedStyle(window_).overflow,
      bodyClient: body ? body.clientHeight : null,
      bodyScroll: body ? body.scrollHeight : null,
    };
  });

// The state stamp the audit printed in its Method section: 124 projects, 432 worktrees, 290 unmerged, 60
// dirty. The board draws one header per scan-root folder, each with its own counts, so the stamp is the SUM
// of the folder headers - reading the first one names one folder (12 projects) and calls it the board.
// A build without folder headers (v2.6.3, and any --root archive of it) prints one total line; that line is
// read as it was.
const measureStamp = (page) =>
  page.evaluate(() => {
    const number = (text, re) => {
      const match = text.match(re);
      return match ? Number(match[1]) : 0;
    };
    const tally = (text) => ({
      projects: number(text, /(\d+) projects?/),
      scanning: number(text, /(\d+) scanning/),
      worktrees: number(text, /(\d+) worktrees?/),
      unmerged: number(text, /(\d+) unmerged/),
      dirty: number(text, /(\d+) dirty/),
    });
    const heads = [...document.querySelectorAll("section.root-group .root-head")];
    const folders = heads
      .map((head) => (head.textContent || "").replace(/\s+/g, " "))
      .filter((text) => /\d+ projects?/.test(text) && /\d+ worktrees?/.test(text));
    if (folders.length) {
      const total = folders.reduce(
        (sum, text) => {
          const counts = tally(text);
          return {
            projects: sum.projects + counts.projects,
            scanning: sum.scanning + counts.scanning,
            worktrees: sum.worktrees + counts.worktrees,
            unmerged: sum.unmerged + counts.unmerged,
            dirty: sum.dirty + counts.dirty,
          };
        },
        { projects: 0, scanning: 0, worktrees: 0, unmerged: 0, dirty: 0 },
      );
      return { folders: folders.length, ...total };
    }
    for (const el of document.querySelectorAll("div, span, section")) {
      const text = (el.textContent || "").replace(/\s+/g, " ");
      if (text.length > 200) continue;
      if (!/\d+ projects?/.test(text) || !/\d+ worktrees?/.test(text)) continue;
      return { folders: 1, ...tally(text) };
    }
    return null;
  });

// ---- the tables --------------------------------------------------------------------------------------
const column = (text, width) => String(text ?? "").padEnd(width);
const number = (value) => (Number.isFinite(Number(value)) ? String(Math.round(Number(value) * 100) / 100) : "-");
const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

function contrastVerdict(measured) {
  const base = baseOf("contrast", measured.key);
  if (!base) return { verdict: "no baseline", base: null };
  const same =
    measured.found &&
    measured.fg.toLowerCase() === base.fg.toLowerCase() &&
    measured.bg.toLowerCase() === base.bg.toLowerCase() &&
    measured.size === base.size &&
    Math.abs(measured.ratio - base.ratio) <= 0.01;
  return { verdict: same ? "same" : "differs", base };
}

function widthVerdict(key, measured, { contentOnly = false } = {}) {
  const base = baseOf("truncation", key);
  if (!base || !measured) return { verdict: "no baseline", base };
  const contentSame = Number(measured.scroll) === Number(base.content);
  const visibleSame = contentOnly || Number(measured.client) === Number(base.visible);
  return { verdict: contentSame && visibleSame ? "same" : "differs", base, contentOnly };
}

// ---- main --------------------------------------------------------------------------------------------
async function main() {
  const buildVersion = (() => {
    try {
      return JSON.parse(readFileSync(path.join(SERVE_ROOT, "package.json"), "utf8")).version;
    } catch {
      return null;
    }
  })();
  const buildCommit = (() => {
    try {
      return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: SERVE_ROOT, encoding: "utf8" }).trim();
    } catch {
      return null;
    }
  })();

  say(
    `UI/UX measurement, ${buildVersion ? `v${buildVersion}` : "unknown version"}${buildCommit ? ` on ${buildCommit}` : ""}`,
  );
  say(
    `baseline: ${path.relative(ROOT, BASELINE_FILE).replace(/\\/g, "/")} (audit v${baseline.audit.build}, ${baseline.audit.commit})`,
  );
  const audit = auditIntegrity();
  say(
    `audit: ${audit.ok ? `the frozen bytes match (sha256 ${audit.sha256.slice(0, 16)})` : `NOT the frozen audit - ${audit.why}`}`,
  );
  if (ASSERT && !audit.ok) failures.push("audit:frozenBytes");

  if (!GIVEN_STATE) {
    if (!existsSync(LIVE)) {
      say(`not measured: no live data directory at ${LIVE}`);
      say("  pass --state <a prepared data directory> or --live <the panel's data directory>");
      return ASSERT ? 1 : 0;
    }
    copyState(LIVE, runDir);
    say(`state: a copy of ${LIVE.replace(/\\/g, "/")} under ${runDir.replace(/\\/g, "/")}`);
  } else {
    say(`state: ${GIVEN_STATE.replace(/\\/g, "/")} (not copied)`);
  }
  if (!existsSync(statePath)) {
    say(`not measured: ${statePath} does not exist (a data directory carries state/ and logs/)`);
    return ASSERT ? 1 : 0;
  }

  const pin = pinMeasuredRow();
  if (pin.pinned) {
    say(
      `pin: queue row ${MEASURED_ROW.id} set to queued (was ${pin.before.state}${pin.inserted ? ", inserted" : ""}); ` +
        `thread ${pin.after.thread}; title ${pin.after.titleLength} characters`,
    );
  } else {
    say(`pin: not applied - ${pin.why}`);
  }

  const live = readLiveConfig();
  if (live.file) say(`config: ${live.file.replace(/\\/g, "/")}`);
  const port = await freePort();
  if (port === 7331) throw new Error("the OS handed out the live panel's port; re-run");
  const config = {
    // The reader's own panel configuration, because it is part of what was measured: the hidden columns,
    // the dock mode, the chip set and the scan cadence all change the layout. Only the paths, the port and
    // the loops that must not run are overridden.
    ...live.config,
    port,
    host: "127.0.0.1",
    dataDir: dataRoot.replace(/\\/g, "/"),
    scratchDir: path.join(runDir, "scratch").replace(/\\/g, "/"),
    // A measurement must not start a turn, a fetch or a cleanup: the board is read, never driven.
    assistant: { enabled: false, autonomy: "draft", seconds: 3600, maxWakesPerHour: 0 },
    apiServer: { url: "http://127.0.0.1:9", key: "" },
    matrix: { autoStart: false },
    autoCleanup: false,
    refreshSeconds: 3600,
    fetchSeconds: 3600,
    prCacheSeconds: 3600,
    remoteCacheSeconds: 3600,
    threads: 4,
  };
  mkdirSync(runDir, { recursive: true });
  const configPath = path.join(runDir, "config.json");
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");

  const panel = await startPanel({ root: SERVE_ROOT, configPath, port });
  // The reaper reads this to tell a stranded measurement panel from the live board.
  writeFileSync(
    path.join(runDir, "sandbox.json"),
    `${JSON.stringify({ pid: panel.pid, port, dir: runDir, root: SERVE_ROOT, startedAt: new Date().toISOString() }, null, 2)}\n`,
    "utf8",
  );
  say(`panel: ${panel.base} from ${SERVE_ROOT.replace(/\\/g, "/")}`);

  const pw = loadPlaywright();
  if (!pw) {
    say(notRun("the UI surfaces were not measured.", "no Playwright install found"));
    say("  re-run with PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/measure-uiux.mjs");
    await panel.stop();
    return ASSERT ? 1 : 2;
  }

  const rel = (file) => {
    const fromRoot = path.relative(ROOT, file);
    return fromRoot && !fromRoot.startsWith("..") ? fromRoot.replace(/\\/g, "/") : path.basename(file);
  };
  const record = {
    tool: "tools/measure-uiux.mjs",
    generatedAt: new Date().toISOString(),
    // A record that leaves this tree must not carry a drive-letter path: it names one machine, a reader
    // cannot open it, and the scratch copy is gone by the next run. The repository-relative path is what a
    // reader can follow.
    build: { version: buildVersion, commit: buildCommit, root: SERVE_ROOT === ROOT ? "." : "an external checkout (--root)" },
    baseline: { build: baseline.audit.build, commit: baseline.audit.commit },
    audit: { file: "docs/reports/uiux-audit-2026-12-05.html", sha256: audit.sha256 || null, frozen: audit.ok, why: audit.why },
    panel: { port, url: panel.base },
    state: {
      source: GIVEN_STATE ? "a prepared data directory (--state)" : "the live data directory (--live)",
      copy: GIVEN_STATE ? null : "a scratch copy",
      pin,
      stamp: null,
    },
    shots: [],
    contrast: [],
    truncation: [],
    census: {},
    geometry: {},
    parity: { pinned: [], population: [], failures: [] },
  };

  const browser = await pw.chromium.launch({ headless: true }).catch(async (error) => {
    if (!/Executable doesn't exist|headless[_-]shell/i.test(String(error && error.message))) throw error;
    return pw.chromium.launch({ headless: true, channel: "chromium" });
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(String(error && error.message ? error.message : error)));

  try {
    await page.goto(panel.base, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("section.project[data-project]", { timeout: 180_000 });
    const projectCount = await settle(page);
    await page.evaluate(PAGE_LIB);
    say(`board: ${projectCount} project cards after the scan settled`);

    record.state.stamp = await measureStamp(page);
    const stamp = record.state.stamp;
    if (stamp) {
      const auditState = baseline.audit.state || {};
      say(
        `stamp: ${stamp.projects} projects in ${stamp.folders} folder${stamp.folders === 1 ? "" : "s"}, ` +
          `${stamp.worktrees} worktrees, ${stamp.unmerged} unmerged, ${stamp.dirty} dirty` +
          ` (audit: ${auditState.projects}, ${auditState.worktrees}, ${auditState.unmerged}, ${auditState.dirty})`,
      );
    }

    // ---- shots + census, float closed, projects collapsed
    if (SHOTS) {
      mkdirSync(shotsDir, { recursive: true });
      const shot = async (name) => {
        const file = path.join(shotsDir, name);
        await page.screenshot({ path: file });
        record.shots.push(rel(file));
        say(`shot: ${file.replace(/\\/g, "/")}`);
      };
      await shot("reference-1440.png");
      for (const viewport of VIEWPORTS.slice(1)) {
        await page.setViewportSize({ width: viewport.w, height: viewport.h });
        await page.waitForTimeout(900);
        await shot(`reference-${viewport.label}.png`);
      }
      await page.setViewportSize({ width: 1440, height: 950 });
      await page.waitForTimeout(600);
    }

    record.census = await measureCensus(page, 15);

    // ---- header heights and document width at the three reference widths
    const headerRows = [];
    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.w, height: viewport.h });
      await page.waitForTimeout(900);
      headerRows.push({ at: viewport.label, viewport: viewport.w, ...(await measureHeader(page)) });
    }
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.waitForTimeout(700);

    // ---- the assistant float and queue row 971
    await page.click("#btn-assistant");
    await page.waitForTimeout(1200);
    await page.click('#as-tabs [data-as-tab="assistant-3"]').catch(() => null);
    await page.waitForTimeout(700);
    await page.click('#as-subtabs [data-as-subtab="queue"]').catch(() => null);
    await page.waitForTimeout(1600);
    const queue = await measureQueueRow(page);
    record.truncation.push({
      key: "queueTitle",
      label: "Queue row title, 480px float",
      found: Boolean(queue.found),
      client: queue.title?.client ?? null,
      scroll: queue.title?.scroll ?? null,
      size: queue.title?.size ?? null,
      weight: queue.title?.weight ?? null,
      text: queue.title?.text ?? null,
    });
    record.truncation.push({
      key: "queueThread",
      label: "Queue thread id",
      found: Boolean(queue.thread),
      client: queue.thread?.client ?? null,
      scroll: queue.thread?.scroll ?? null,
      size: queue.thread?.size ?? null,
      text: queue.thread?.text ?? null,
    });
    record.geometry.float = { width: queue.float, main: queue.main, viewport: 1440 };
    record.geometry.queueRow = {
      height: queue.height ?? null,
      median: median(queue.heights || []),
      rows: queue.rows ?? 0,
      state: queue.state || null,
      verdict: "population",
    };

    if (SHOTS) {
      const floatShot = path.join(shotsDir, "reference-1440-float.png");
      await page.screenshot({ path: floatShot });
      record.shots.push(rel(floatShot));
      say(`shot: ${floatShot.replace(/\\/g, "/")}`);
      await page.setViewportSize({ width: 900, height: 800 });
      await page.waitForTimeout(900);
      const narrowShot = path.join(shotsDir, "reference-900-float.png");
      await page.screenshot({ path: narrowShot });
      record.shots.push(rel(narrowShot));
      say(`shot: ${narrowShot.replace(/\\/g, "/")}`);
      await page.setViewportSize({ width: 1440, height: 950 });
      await page.waitForTimeout(700);
    }
    await page.click("#btn-assistant").catch(() => null);
    await page.waitForTimeout(700);

    // ---- a SECOND page at 1440 for the board table. The first page has been resized to 1100 and 900 and
    // back, and the board fits its column widths to the viewport it is drawn in, so the pristine viewport is
    // the only one that measures the layout the audit measured.
    const boardPage = await browser.newPage({ viewport: { width: 1440, height: 950 } });
    boardPage.on("pageerror", (error) => pageErrors.push(String(error && error.message ? error.message : error)));
    await boardPage.goto(panel.base, { waitUntil: "domcontentloaded" });
    await boardPage.waitForSelector("section.project[data-project]", { timeout: 180_000 });
    await settle(boardPage);
    await boardPage.evaluate(PAGE_LIB);
    await boardPage.evaluate((project) => {
      const sections = [...document.querySelectorAll("section.project[data-project]")];
      const section =
        sections.find((node) => (node.querySelector(".project-head .path")?.textContent || "").includes(project)) || sections[0];
      section?.querySelector(".project-head")?.click();
    }, MEASURED_PROJECT);
    await boardPage.waitForTimeout(2500);
    const table = await measureTable(boardPage, MEASURED_PROJECT);
    record.geometry.boardRow = { height: table.rowHeight, rows: table.rows, project: table.name || null };

    // ---- contrast, all eight pairs, on the page whose layout is the audit's
    const contrastRows = await measureContrast(boardPage, CONTRAST_PROBES);
    say("");
    say("CONTRAST");
    say("  WCAG 2.1 relative luminance against the nearest opaque background");
    say(
      `  ${column("text", 36)}${column("size", 9)}${column("colours", 22)}${column("ratio", 8)}${column("baseline", 10)}verdict`,
    );
    for (const probe of CONTRAST_PROBES) {
      const measured = contrastRows.find((row) => row.key === probe.key);
      if (!measured || !measured.found) {
        say(`  ${column(probe.label, 36)}${column("-", 9)}${column("not found in this state", 22)}`);
        record.contrast.push({ key: probe.key, label: probe.label, found: false });
        pinned.push(`contrast:${probe.key}`);
        failures.push(`contrast:${probe.key}`);
        continue;
      }
      const { verdict, base } = contrastVerdict(measured);
      pinned.push(`contrast:${probe.key}`);
      if (verdict !== "same") failures.push(`contrast:${probe.key}`);
      record.contrast.push({ key: probe.key, label: probe.label, ...measured, verdict, baseline: base });
      say(
        `  ${column(probe.label, 36)}${column(measured.size, 9)}${column(`${measured.fg} on ${measured.bg}`, 22)}` +
          `${column(`${number(measured.ratio)}:1`, 8)}${column(base ? `${number(base.ratio)}:1` : "-", 10)}${verdict}` +
          `${measured.rendered ? " (rendered probe)" : ""}`,
      );
    }

    // ---- the settings window, on the same pristine page
    await boardPage.click("#btn-settings").catch(() => null);
    await boardPage.waitForTimeout(1400);
    const settings = await measureSettings(boardPage);
    await boardPage.click("#btn-settings").catch(() => null);
    await boardPage.waitForTimeout(400);
    record.geometry.settingsWindow = settings;
    await boardPage.close().catch(() => {});

    // ---- truncation on the board
    const headerOf = (label) => table.head?.find((cell) => cell.label === label) || null;
    const headerCase = (key, label, auditLabel) => {
      const cell = headerOf(label);
      const measured = cell ? { client: cell.client, scroll: cell.scroll } : null;
      const { verdict, base } = widthVerdict(key, measured);
      if (verdict !== "same") failures.push(`truncation:${key}`);
      pinned.push(`truncation:${key}`);
      record.truncation.push({
        key,
        label: auditLabel || label,
        found: Boolean(cell),
        ...(measured || {}),
        baseline: base,
        verdict,
      });
      say(
        `  ${column(auditLabel || label, 38)}` +
          `${column(measured ? `${measured.client}px / ${measured.scroll}px` : "not found", 22)}` +
          `${column(base ? `${base.visible}px / ${base.content}px` : "-", 22)}${verdict}`,
      );
      return cell;
    };

    say("");
    say("TRUNCATION");
    say(`  ${column("element", 38)}${column("measured client / scroll", 22)}${column("baseline", 22)}verdict`);
    const queueTitle = record.truncation.find((row) => row.key === "queueTitle");
    if (queueTitle && queueTitle.found) {
      const { verdict, base } = widthVerdict("queueTitle", queueTitle);
      pinned.push("truncation:queueTitle");
      if (verdict !== "same") failures.push("truncation:queueTitle");
      queueTitle.verdict = verdict;
      queueTitle.baseline = base;
      say(
        `  ${column("Queue row title, 480px float", 38)}` +
          `${column(`${queueTitle.client}px / ${queueTitle.scroll}px`, 22)}` +
          `${column(base ? `${base.visible}px / ${base.content}px` : "-", 22)}${verdict}`,
      );
    } else {
      say(`  ${column("Queue row title, 480px float", 38)}${column("not found", 22)}`);
    }
    const queueThread = record.truncation.find((row) => row.key === "queueThread");
    if (queueThread && queueThread.found) {
      const { verdict, base } = widthVerdict("queueThread", queueThread, { contentOnly: true });
      pinned.push("truncation:queueThread");
      if (verdict !== "same") failures.push("truncation:queueThread");
      queueThread.verdict = verdict;
      queueThread.baseline = base;
      say(
        `  ${column("Queue thread id", 38)}` +
          `${column(`${queueThread.client}px / ${queueThread.scroll}px`, 22)}` +
          `${column(base ? `${base.visible}px / ${base.content}px` : "-", 22)}${verdict} (content)`,
      );
    } else {
      say(`  ${column("Queue thread id", 38)}${column("not found", 22)}`);
    }
    headerCase("headerOwner", "Owner", 'Header "Owner"');
    // The header was renamed REMOTE (queue row 1206): the lookup follows the live label, while the audit's case name
    // stays as the frozen baseline records it, so the row still lines up with docs/reports/uiux-baseline.
    headerCase("headerAhead", "Remote", 'Header "Ahead / Behind"');
    headerCase("headerNextRead", "Next read", 'Header "Next read"');
    // The Kind header clips by a pixel in this state (46 of 47) but the audit's Measurements table carries
    // no case for it, so it is reported beside the three it does carry and never asserted.
    const kindCell = headerOf("Kind");
    if (kindCell) {
      population.push("truncation:headerKind");
      record.truncation.push({
        key: "headerKind",
        label: 'Header "Kind"',
        client: kindCell.client,
        scroll: kindCell.scroll,
        verdict: "population",
      });
      say(
        `  ${column('Header "Kind"', 38)}${column(`${kindCell.client}px / ${kindCell.scroll}px`, 22)}` +
          `${column("46px (finding only)", 22)}population`,
      );
    }
    // The two cases the audit drew from the board's content, not from the stylesheet: they move with what
    // the branch column and the verdict badges happen to hold, so they are reported, never asserted.
    const branchWidest = table.branch?.widest;
    const branchBase = baseOf("truncation", "branchCell");
    if (branchWidest) {
      const cell = table.head?.find((head) => head.label === "Branch");
      record.truncation.push({
        key: "branchCell",
        label: "Board branch cell",
        client: cell ? cell.client : null,
        scroll: branchWidest.scroll,
        cells: table.branch.cells,
        clipped: table.branch.clipped,
        baseline: branchBase,
        verdict: "population",
      });
      population.push("truncation:branchCell");
      say(
        `  ${column("Board branch cell", 38)}` +
          `${column(`${cell ? cell.client : "?"}px / ${branchWidest.scroll}px (${table.branch.clipped}/${table.branch.cells} clip)`, 22)}` +
          `${column(branchBase ? `${branchBase.visible}px / ${branchBase.content}px` : "-", 22)}population`,
      );
    } else {
      // A population value this state carries no content for: the table has no branch cells, so the case is
      // absent rather than skipped, and the audit summary says which.
      record.truncation.push({
        key: "branchCell",
        label: "Board branch cell",
        found: false,
        absent: "the measured table has no branch cells",
        baseline: branchBase,
        verdict: "absent",
      });
      population.push("truncation:branchCell");
      say(`  ${column("Board branch cell", 38)}${column("absent: no branch cells in this table", 22)}`);
    }
    const verdictBase = baseOf("truncation", "verdictBadge");
    const badge = table.verdict?.unmerged;
    if (badge) {
      record.truncation.push({
        key: "verdictBadge",
        label: "Board verdict badge",
        client: badge.client,
        scroll: badge.scroll,
        text: badge.text,
        baseline: verdictBase,
        verdict: "population",
      });
      population.push("truncation:verdictBadge");
      say(
        `  ${column("Board verdict badge", 38)}${column(`${badge.client}px / ${badge.scroll}px`, 22)}` +
          `${column(verdictBase ? `${verdictBase.visible}px / ${verdictBase.content}px` : "-", 22)}population`,
      );
    } else {
      // The badge's text is content, not style: a board with no UNMERGED row in the measured table carries no
      // badge to measure. That is an absent population case, named, never a silent skip.
      record.truncation.push({
        key: "verdictBadge",
        label: "Board verdict badge",
        found: false,
        absent: "no UNMERGED badge in the measured table",
        baseline: verdictBase,
        verdict: "absent",
      });
      population.push("truncation:verdictBadge");
      say(`  ${column("Board verdict badge", 38)}${column("absent: no UNMERGED badge in this table", 22)}`);
    }

    // ---- geometry is printed after the census, in the audit's order; the values are already measured.

    // ---- the type census, printed against the audit's rows
    const census = record.census;
    const auditCensus = baseline.typeScale || [];
    const auditRows = auditCensus.reduce((sum, entry) => sum + Number(entry.runs), 0);
    // The audit's own total is 556: its five table rows sum to 553 and the finding's evidence adds the
    // 10px, 10.5px and 13px singletons. Printing the table sum as "the audit's total" would be off by
    // exactly those three, so the frozen total is what the line carries.
    const auditTotal = Number(baseline.typeScaleTotal) || auditRows;
    say("");
    say("TYPE SCALE ON THE BOARD");
    say(`  ${column("size", 8)}${column("runs", 8)}${column("share", 9)}${column("baseline runs", 14)}baseline share`);
    record.census.comparison = [];
    for (const entry of auditCensus) {
      const runs = census.cappedBySize?.[entry.size] ?? 0;
      const share = census.cappedTotal ? Math.round((runs / census.cappedTotal) * 100) : 0;
      population.push(`census:${entry.size}`);
      record.census.comparison.push({ size: entry.size, runs, share, baselineRuns: entry.runs, baselineShare: entry.share });
      say(`  ${column(entry.size, 8)}${column(runs, 8)}${column(`${share}%`, 9)}${column(entry.runs, 14)}${entry.share}`);
    }
    say(
      `  ${column("total", 8)}${column(census.cappedTotal, 8)}${column("", 9)}${column(auditTotal, 14)}` +
        `(${census.total} runs at every size; the audit counts ${auditTotal} - its five table rows ${auditRows} plus the 10px, 10.5px and 13px singletons - and excludes the 19px and 20px project names)`,
    );

    // ---- geometry, in the audit's order and with its own vocabulary
    say("");
    say("GEOMETRY");
    say(`  ${column("surface", 38)}${column("measured", 22)}${column("baseline", 22)}verdict`);
    const row = (label, measured, baseValue, verdict) => {
      say(`  ${column(label, 38)}${column(measured, 22)}${column(baseValue ?? "-", 22)}${verdict}`);
    };
    for (const measured of headerRows) {
      const base = baseOf("geometry", `header${measured.at}`);
      const baseValue = base ? base.value : null;
      const docSame = measured.docScroll === measured.docClient && measured.docClient === measured.viewport;
      const same = baseValue !== null && measured.header === Number(baseValue) && docSame;
      population.push(`geometry:header${measured.at}`);
      record.geometry[`header${measured.at}`] = {
        ...measured,
        verdict: same ? "same" : "differs",
        baseline: baseValue,
      };
      row(
        `header height at ${measured.at}`,
        `${measured.header}px, doc ${measured.docScroll}/${measured.docClient}`,
        baseValue !== null ? `${baseValue}px` : "-",
        same ? "same" : "differs (population)",
      );
    }
    const boardRowBase = baseOf("geometry", "boardRow");
    const boardRowSame = boardRowBase && table.rowHeight === Number(boardRowBase.value);
    record.geometry.boardRow.verdict = boardRowSame ? "same" : "differs";
    pinned.push("geometry:boardRow");
    if (!boardRowSame) failures.push("geometry:boardRow");
    row(
      "Board table row",
      `${table.rowHeight}px`,
      boardRowBase ? `${boardRowBase.value}px` : "-",
      boardRowSame ? "same" : "differs",
    );
    const queueRowBase = baseOf("geometry", "queueRow");
    population.push("geometry:queueRow");
    row(
      "Queue row",
      `${queue.height ?? "-"}px (median ${record.geometry.queueRow.median ?? "-"})`,
      queueRowBase ? `${queueRowBase.value}px` : "-",
      "population",
    );
    const floatBase = baseOf("geometry", "float");
    const floatSame = floatBase && queue.float === Number(floatBase.value.width) && queue.main === Number(floatBase.value.boardMain);
    record.geometry.float.verdict = floatSame ? "same" : "differs";
    pinned.push("geometry:float");
    if (!floatSame) failures.push("geometry:float");
    row(
      "Assistant float, board main",
      `${queue.float}px, ${queue.main}px`,
      floatBase ? `${floatBase.value.width}px, ${floatBase.value.boardMain}px` : "-",
      floatSame ? "same" : "differs",
    );
    const settingsBase = baseOf("geometry", "settingsWindow");
    const settingsSame =
      settingsBase &&
      settings.found &&
      settings.width === Number(settingsBase.value.width) &&
      settings.height === Number(settingsBase.value.height) &&
      settings.overflow === settingsBase.value.overflow;
    if (settings.found) record.geometry.settingsWindow.verdict = settingsSame ? "same" : "differs";
    pinned.push("geometry:settingsWindow");
    if (!settingsSame) failures.push("geometry:settingsWindow");
    row(
      "Settings window",
      settings.found ? `${settings.width} x ${settings.height}, overflow ${settings.overflow}` : "not found",
      settingsBase
        ? `${settingsBase.value.width} x ${settingsBase.value.height}, overflow ${settingsBase.value.overflow}`
        : "-",
      settingsSame ? "same" : "differs",
    );
    const widestDoc = headerRows.find((entry) => entry.docScroll !== entry.docClient);
    // The audit's document-width value is a stylesheet property: at all three reference widths the page
    // fits its viewport with no horizontal scroll. Nothing in the state changes it, so it is pinned.
    record.geometry.documentWidth = {
      verdict: widestDoc ? "differs" : "same",
      at: widestDoc?.at || null,
      scroll: widestDoc?.docScroll ?? null,
      client: widestDoc?.docClient ?? null,
      baseline: baseOf("geometry", "documentWidth")?.value || null,
    };
    pinned.push("geometry:documentWidth");
    if (widestDoc) failures.push("geometry:documentWidth");
    row(
      "Document width",
      widestDoc ? `${widestDoc.at}: ${widestDoc.docScroll} scroll vs ${widestDoc.docClient} client` : "equals the viewport at 1440, 1100 and 900",
      baseOf("geometry", "documentWidth")?.value || "-",
      widestDoc ? "differs" : "same",
    );

    // ---- the audit's Measurements, section by section. Every row was printed above in the audit's own
    // vocabulary; this block is the count that says whether the harness reproduced all 28 of them or
    // quietly skipped a case. Asserted rows are the pinned ones; the rest move with the board's content and
    // are compared in the tables above, never failed on.
    const contrastVerdictOf = (key) => record.contrast.find((entry) => entry.key === key)?.verdict || "missing";
    const truncationVerdictOf = (key) => record.truncation.find((entry) => entry.key === key)?.verdict || "missing";
    const geometryVerdictOf = (key) => record.geometry[key]?.verdict || "missing";
    const censusVerdictOf = () => (record.census.cappedTotal ? "population" : "missing");
    const pinnedSet = new Set(pinned);
    const auditSections = [
      { name: "contrast", rows: baseline.contrast || [], key: (entry) => entry.key, pinnedKey: (entry) => `contrast:${entry.key}`, verdictOf: contrastVerdictOf },
      { name: "truncation", rows: baseline.truncation || [], key: (entry) => entry.key, pinnedKey: (entry) => `truncation:${entry.key}`, verdictOf: truncationVerdictOf },
      { name: "type scale", rows: baseline.typeScale || [], key: (entry) => entry.size, pinnedKey: (entry) => `census:${entry.size}`, verdictOf: censusVerdictOf },
      { name: "geometry", rows: baseline.geometry || [], key: (entry) => entry.key, pinnedKey: (entry) => `geometry:${entry.key}`, verdictOf: geometryVerdictOf },
    ].map((section) => {
      const seen = section.rows.map((entry) => {
        const key = section.key(entry);
        return { key, asserted: pinnedSet.has(section.pinnedKey(entry)), verdict: section.verdictOf(key) };
      });
      return {
        name: section.name,
        rows: seen.length,
        asserted: seen.filter((entry) => entry.asserted).length,
        same: seen.filter((entry) => entry.asserted && entry.verdict === "same").length,
        population: seen.filter((entry) => !entry.asserted).length,
        absent: seen.filter((entry) => entry.verdict === "absent").map((entry) => `${section.name}:${entry.key}`),
        missing: seen.filter((entry) => entry.verdict === "missing").map((entry) => `${section.name}:${entry.key}`),
      };
    });
    const auditTotals = auditSections.reduce(
      (sum, section) => ({
        rows: sum.rows + section.rows,
        asserted: sum.asserted + section.asserted,
        same: sum.same + section.same,
        population: sum.population + section.population,
        absent: sum.absent.concat(section.absent),
        missing: sum.missing.concat(section.missing),
      }),
      { rows: 0, asserted: 0, same: 0, population: 0, absent: [], missing: [] },
    );
    say("");
    say(`AUDIT MEASUREMENTS (v${baseline.audit.build}, docs/reports/uiux-audit-2026-12-05.html)`);
    say(
      `  ${column("section", 14)}${column("rows", 6)}${column("asserted", 10)}${column("same", 6)}` +
        `${column("population", 12)}${column("absent", 8)}missing`,
    );
    for (const section of auditSections) {
      say(
        `  ${column(section.name, 14)}${column(section.rows, 6)}${column(section.asserted, 10)}${column(section.same, 6)}` +
          `${column(section.population, 12)}${column(section.absent.length, 8)}${section.missing.length}`,
      );
    }
    say(
      `  ${column("total", 14)}${column(auditTotals.rows, 6)}${column(auditTotals.asserted, 10)}${column(auditTotals.same, 6)}` +
        `${column(auditTotals.population, 12)}${column(auditTotals.absent.length, 8)}${auditTotals.missing.length}`,
    );
    say("  population is reported, never asserted; absent means this state carried no content for the case; missing means no row at all");
    if (auditTotals.absent.length) say(`  absent: ${auditTotals.absent.join(", ")}`);
    if (auditTotals.missing.length) say(`  not measured: ${auditTotals.missing.join(", ")}`);

    // ---- the verdict
    say("");
    if (ASSERT && pageErrors.length) failures.push("page:error");
    const moved = [...new Set(failures)];
    const pinnedKeys = [...new Set(pinned)];
    const sameCount = pinnedKeys.filter((key) => !moved.includes(key)).length;
    say(
      `PARITY: ${sameCount} of ${pinnedKeys.length} pinned values match the ${baseline.audit.build} audit, ${moved.length} moved`,
    );
    if (moved.length) say(`  moved: ${moved.join(", ")}`);
    say(`POPULATION: ${population.length} values move with the board's content and are reported, never asserted`);
    if (pageErrors.length) say(`page errors: ${pageErrors.length} (${pageErrors[0].slice(0, 100)})`);
    if (ASSERT) {
      say(
        moved.length
          ? `ASSERT: FAILED - ${moved.length} pinned value(s) moved or the run could not reproduce the audit`
          : `ASSERT: PASS - the audit's ${pinnedKeys.length} pinned measurements reproduced on this scratch panel`,
      );
    }

    record.parity = {
      pinned: pinnedKeys.length,
      same: sameCount,
      failures: moved,
      population: population.length,
      pageErrors,
      audit: {
        sections: auditSections.map(({ name, rows, asserted, same, population: grew, absent, missing }) => ({
          section: name,
          rows,
          asserted,
          same,
          population: grew,
          absent,
          missing,
        })),
        ...auditTotals,
      },
    };
    if (JSON_OUT) {
      mkdirSync(path.dirname(JSON_OUT), { recursive: true });
      writeFileSync(JSON_OUT, `${JSON.stringify(record, null, 2)}\n`, "utf8");
      say(`record: ${JSON_OUT.replace(/\\/g, "/")}`);
    }
    if (ASSERT && moved.length) return 1;
    return 0;
  } finally {
    await browser.close().catch(() => {});
    await panel.stop().catch(() => {});
  }
}

let exitCode = 0;
try {
  exitCode = await main();
} catch (error) {
  console.error(error && error.stack ? error.stack : String(error));
  exitCode = 1;
} finally {
  if (!KEEP && !GIVEN_STATE) {
    try {
      rmSync(runDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      /* a locked file in a scratch folder is not a reason to fail a measurement */
    }
  }
}
process.exit(exitCode);
