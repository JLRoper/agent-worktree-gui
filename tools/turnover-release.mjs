#!/usr/bin/env node
// tools/turnover-release.mjs - the release stamp against a REAL store, with a proof of what the bar prints (row 1390).
//
// WHAT IT DOES, and why it is a tool rather than a test: the rule it applies (lib/turnover-release.js) is exercised by
// test/turnover-release.test.js on a fixture, but the FACT it was written for is a measurement of one project on this
// machine - agent-worktree-gui names 169 turnover branches and 100 of them are branches whose pull request merged and
// whose head was deleted at the merge. A test cannot read the reader's config.json, and a report that only quotes a
// number nobody can re-take is a claim, so this tool re-takes it:
//
//   node tools/turnover-release.mjs                       # a DRY RUN: what would be stamped, and nothing written
//   node tools/turnover-release.mjs --write               # the real run: the stamps go into the store's own file
//   node tools/turnover-release.mjs --measure             # the bar's characters before and after the stamps
//
// THE READ IS THE PANEL'S OWN. `lib/turnover-prune.js` `readTurnoverRefs` answers the refs (heads, remote branches and
// each one's sha) with one `for-each-ref`; `lib/turnover-ref.js` `resolveTurnoverRefs` answers which entries are live,
// absent, renamed or released; `lib/turnover-release.js` answers the stamp each absent entry earns from the merged pull
// request record. Nothing here re-implements a rule - a tool with its own copy of a rule is how the tool and the panel
// start disagreeing.
//
// THE WRITE IS ATOMIC AND TAKES A BACKUP FIRST (docs/state-backups.md): config.json is the reader's file, so a copy goes
// under `backups/config.json.<YYYYMMDD-HHMM>` beside it before anything is replaced, and the replacement is tmp+rename.
// The panel's own route is the ordinary writer (setProjectTurnover, and the check stamps on its own read); this tool
// exists for the store the running panel has already read into memory, which an older build would rewrite from its own
// copy of the row - so a stamp written here is verified by reading the FILE back, not the panel's answer.
//
// WHAT IT NEVER DOES: it never clears a stamp, never drops a name, and never stamps an entry whose branch still
// resolves. A name is the parent record that hangs child trees under their container, so a released entry is kept,
// marked, and left to a human to remove.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { projectTurnoverRow, releasedEntry, turnoverBranchesOf, validateTurnoverBranches } from "../lib/project-turnover.js";
import { readTurnoverRefs } from "../lib/turnover-prune.js";
import { resolveTurnoverRefs } from "../lib/turnover-ref.js";
import { releaseStamps, withReleaseStamps } from "../lib/turnover-release.js";
import { TurnoverTips } from "../lib/turnover-tips.js";
import { sliceRegion } from "./panel-testkit.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const USAGE = `turnover-release - stamp the turnover names whose pull request merged and whose head was deleted

  node tools/turnover-release.mjs [options]

  --project <name>   which project's turnover list (default agent-worktree-gui)
  --config <path>    the store to read (default <this checkout>/config.json, which a worktree does not carry)
  --state <dir>      the panel's state folder, for the recorded tips (default <home>/.wag/state)
  --limit <n>        how many entries to name in the printout (default 8)
  --write            write the stamps into the store (default: a dry run that writes nothing)
  --measure          render the bar and the chip from this store, before and after the stamps, and print characters
  --help             this text`;

function args(argv) {
  const out = { project: "agent-worktree-gui", config: path.join(ROOT, "config.json"), state: path.join(os.homedir(), ".wag", "state"), limit: 8, write: false, measure: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const one = argv[i];
    if (one === "--write") out.write = true;
    else if (one === "--measure") out.measure = true;
    else if (one === "--help" || one === "-h") out.help = true;
    else if (one === "--project") out.project = String(argv[++i] || "").trim();
    else if (one === "--config") out.config = path.resolve(String(argv[++i] || ""));
    else if (one === "--state") out.state = path.resolve(String(argv[++i] || ""));
    else if (one === "--limit") out.limit = Math.max(1, Math.trunc(Number(argv[++i]) || 8));
    else if (one.startsWith("-")) throw new Error(`unknown option ${one}`);
  }
  return out;
}

// ONE git reader in the shape the panel's libs take: `git(path, args, timeout)` -> `{ ok, out, err }`. A tool that
// spawns git for itself keeps the read honest at the boundary, and a failure is a refusal to stamp, never a guess.
function gitReader() {
  return (repo, argv, timeout = 25000) => {
    try {
      const out = execFileSync("git", ["-C", repo, ...argv], { encoding: "utf8", timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
      return { ok: true, out, err: "" };
    } catch (e) {
      return { ok: false, out: String(e?.stdout || ""), err: String(e?.stderr || e?.message || e) };
    }
  };
}

// A SHORT STAMP, never a millisecond epoch (docs/state-backups.md): the provider's own filter redacts long digit runs,
// and a run of eleven or more digits in the state directory is exactly what a later read refuses.
function stampName(file, now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  const day = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const hm = `${pad(now.getHours())}${pad(now.getMinutes())}`;
  const dir = path.join(path.dirname(file), "backups");
  mkdirSync(dir, { recursive: true });
  const base = `${path.basename(file)}.${day}-${hm}`;
  let candidate = path.join(dir, base);
  for (let n = 2; existsSync(candidate) && n < 100; n += 1) candidate = path.join(dir, `${base}-${n}`);
  return candidate;
}

function readConfig(file) {
  const raw = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(raw.projects)) raw.projects = [];
  return raw;
}

function projectIn(raw, name) {
  return raw.projects.find((p) => p && p.name === name) || null;
}

// THE PULL REQUEST RECORD, read the way the PANEL reads it: `gh pr list --state all` with the head ref, the head sha and
// the merge instant, which is the same command and the same fields lib/project.js `prIndex` asks its host for. That
// matters more than it looks: lib/merged-prs.js keeps only the NEWEST pull request per branch name (a cleanup plan wants
// one landing), while a branch can be reused and merged twice - 20261218_1148_ASSISTANT-3_inheritedRedMainTestQueueInitiativeChip
// merged as #1367 (head ebef8dfa) and again as #1368 (head 2091dcac) - and only the full list proves which one carried
// the entry's own tip. The limit is higher than the panel's 400 because this tool is a proof over a whole history, and a
// pull request older than the window is a fact the tool would rather report as unread than mis-read.
const PR_FIELDS = "number,state,mergedAt,headRefName,headRefOid";
async function readPullRequests({ project, limit = 1000 }) {
  const repo = String(project?.prRepo || "").trim();
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) return { ok: false, prs: [], why: "the project names no owner/repo for its pull requests" };
  try {
    const out = execFileSync("gh", ["pr", "list", "--state", "all", "--json", PR_FIELDS, "--limit", String(limit), "--repo", repo], {
      encoding: "utf8",
      timeout: 120000,
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
    });
    const list = JSON.parse(String(out || "[]"));
    return { ok: true, prs: Array.isArray(list) ? list : [], why: "" };
  } catch (e) {
    const said = String((e && (e.stderr || e.message)) || e).trim().split("\n")[0];
    return { ok: false, prs: [], why: `the pull-request list could not be read (${said || "no answer"})` };
  }
}

// EVERY ANSWER THIS STORE GIVES FOR ONE PROJECT, in one place so the dry run, the write and the measurement cannot read
// different things: the refs, the tip book, the resolution, and the merged pull request record.
async function readState({ config, state, project, at }) {
  const entries = turnoverBranchesOf(project);
  const refs = await readTurnoverRefs(project, { git: gitReader() });
  if (refs.ok !== true) return { ok: false, why: `the refs could not be read: ${String(refs.why || "no answer")}` };
  const tips = new TurnoverTips({ file: path.join(state, "turnover-tips.json") }).get(project.name);
  const resolution = resolveTurnoverRefs({ entries, heads: refs.heads, remoteBranches: refs.remoteBranches, shas: refs.shas, tips, at });
  const unreleased = resolution.absent.filter((row) => !row.releasedAt && !row.releasedPr);
  let prs = [];
  let prWhy = "";
  if (unreleased.length) {
    const read = await readPullRequests({ project });
    prs = read.prs;
    prWhy = read.why;
  }
  const answer = unreleased.length && prs.length
    ? releaseStamps({ absent: unreleased, prs, at })
    : { stamps: [], skipped: unreleased.map((row) => ({ branch: row.branch, why: prWhy || "no merged pull request record was read" })) };
  return { ok: true, entries, tips, resolution, stamps: answer.stamps, skipped: answer.skipped, prs: prs.length, prWhy };
}

function main() {
  const opts = args(process.argv.slice(2));
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  if (!existsSync(opts.config)) {
    console.error(`turnover-release: no store at ${opts.config} - a worktree does not carry config.json, so pass --config <path to the panel's config.json>`);
    return 2;
  }
  const raw = readConfig(opts.config);
  const project = projectIn(raw, opts.project);
  if (!project) {
    console.error(`turnover-release: ${opts.project} is not in ${opts.config}`);
    return 2;
  }
  const at = new Date().toISOString();
  return readState({ config: raw, state: opts.state, project, at }).then((answer) => {
    if (answer.ok !== true) {
      console.error(`turnover-release: ${answer.why}`);
      return 1;
    }
    const { entries, resolution, stamps, skipped } = answer;
    const already = resolution.released.length;
    console.log(`turnover-release: ${opts.project} in ${opts.config} at ${at}`);
    console.log(`  names            ${entries.length}`);
    console.log(`  live             ${resolution.offered.length}`);
    console.log(`  absent           ${resolution.absent.length}`);
    console.log(`  released already ${already}`);
    console.log(`  pull requests    ${answer.prs} merged record${answer.prs === 1 ? "" : "s"} read${answer.prWhy ? ` (${answer.prWhy})` : ""}`);
    console.log(`  WOULD STAMP      ${stamps.length}`);
    for (const row of stamps.slice(0, opts.limit)) console.log(`    + ${row.branch} -> #${row.releasedPr} ${row.releasedAt}`);
    if (stamps.length > opts.limit) console.log(`    ... ${stamps.length - opts.limit} more`);
    for (const row of skipped.slice(0, opts.limit)) console.log(`    - ${row.branch}: ${row.why}`);
    if (skipped.length > opts.limit) console.log(`    ... ${skipped.length - opts.limit} more skipped`);
    const marked = withReleaseStamps({ entries, stamps });
    const next = marked.entries;
    const check = validateTurnoverBranches(next);
    if (check.error) {
      console.error(`turnover-release: the stamped list would be refused by the writer: ${check.error}`);
      return 1;
    }
    if (!opts.write) {
      console.log(`  wrote            nothing (a dry run; --write applies it, --measure prints the bar)`);
      return 0;
    }
    if (!marked.applied) {
      console.log("  wrote            nothing: every entry that earns a stamp already carries it");
      return 0;
    }
    const backup = stampName(opts.config);
    copyFileSync(opts.config, backup);
    const index = raw.projects.findIndex((p) => p && p.name === project.name);
    raw.projects[index] = projectTurnoverRow(project, project.name, check.entries, undefined, undefined);
    const tmp = `${opts.config}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(raw, null, 2)}\n`);
    renameSync(tmp, opts.config);
    // READ THE FILE BACK: the answer a stamp is claimed on is the store's, never the write's own echo.
    const after = projectIn(readConfig(opts.config), project.name);
    const stamped = turnoverBranchesOf(after).filter(releasedEntry).length;
    console.log(`  backup           ${backup}`);
    console.log(`  wrote            ${marked.applied} stamp${marked.applied === 1 ? "" : "s"}; the file now carries ${stamped} released entr${stamped === 1 ? "y" : "ies"}`);
    return 0;
  });
}

// THE MEASUREMENT (row 1390): what the bar and the chip print for this store, with the shipped rule reading the 100
// absent names as absent, and with the release stamp reading them as released. The page's OWN functions do the drawing -
// public/board-scaffold.js is cut by its own section marker and executed against stubs, the way test/turnover-bar-text
// does it - so the characters measured are the characters a reader's browser builds, not a second implementation's idea
// of them. `before` is taken from the same entries with the stamps taken back off, which is exactly the list the shipped
// release of this file would have read.
const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function harness() {
  const scaffold = readFileSync(path.join(ROOT, "public", "board-scaffold.js"), "utf8");
  const code = sliceRegion(scaffold, "a project's turnover branch");
  const state = { projects: new Map(), turnoverBar: null, turnoverCaps: null, bars: new Map() };
  const factory = new Function(
    "state",
    "esc",
    "document",
    "CSS",
    "apiFetch",
    "barsOf",
    "openBar",
    "closeBar",
    "repaintBars",
    "repaintBar",
    "projectNode",
    "showBanner",
    code + "\nreturn { turnoverBarHtml, turnoverLine, turnoverChipHtml, turnoverListing, turnoverAbsentList, turnoverReleasedList, turnoverGoneProjects, turnoverEntries };",
  );
  return {
    state,
    ...factory(
      state,
      esc,
      { querySelector: () => null, querySelectorAll: () => [] },
      { escape: (s) => String(s ?? "") },
      async () => ({ ok: true, status: 200, json: async () => ({}) }),
      (name) => state.bars.get(name) || [],
      (name, kind) => {
        const list = state.bars.get(name) || [];
        state.bars.set(name, [...list.filter((k) => k !== kind), kind]);
      },
      () => {},
      () => {},
      () => {},
      () => null,
      () => {},
    ),
  };
}

const textOf = (html) =>
  String(html)
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

const decode = (s) =>
  String(s).replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'");

// One render, over the project record the board would carry: `turnoverView` of the entries under a stamp, plus the stored
// list the bar edits (`state.turnoverBar.entries`).
function measure(project, entries, resolution) {
  const host = {
    name: project.name,
    baseRefKind: project.baseRefKind || "turnover",
    turnoverPolicy: project.turnoverPolicy || "free",
    turnoverBranches: resolution.offered.map((row) => ({ branch: row.branch, key: row.key, state: row.state, sha: row.sha })),
    turnoverAbsent: resolution.absent.map((row) => ({ branch: row.branch, key: row.key, sha: row.sha, at: row.at, verdict: row.verdict || "dropped" })),
    turnoverReleased: resolution.released.map((row) => ({ branch: row.branch, key: row.key, sha: row.sha, releasedAt: row.releasedAt, releasedPr: row.releasedPr, prUrl: row.releasedPr ? `https://example.invalid/pull/${row.releasedPr}` : "" })),
  };
  const typed = entries.map((entry) => ({ branch: entry.branch, key: entry.key || "" }));
  const draw = (goneOpen) => {
    const h = harness();
    h.state.projects.set(project.name, host);
    h.state.bars.set(project.name, ["turnover"]);
    h.turnoverGoneProjects.clear();
    if (goneOpen) h.turnoverGoneProjects.add(project.name);
    h.state.turnoverBar = { project: project.name, busy: false, error: false, line: h.turnoverLine(project.name), entries: typed };
    const html = h.turnoverBarHtml(project.name);
    const chip = h.turnoverChipHtml(project.name);
    return { html, text: textOf(html), chip, chipTitle: decode(/title="([^"]*)"/.exec(chip)?.[1] || "") };
  };
  const folded = draw(false);
  const open = draw(true);
  return {
    offered: host.turnoverBranches.length,
    absent: host.turnoverAbsent.length,
    released: host.turnoverReleased.length,
    line: folded.text.slice(0, folded.text.indexOf("base ")),
    barText: folded.text.length,
    barHtml: folded.html.length,
    openText: open.text.length,
    openHtml: open.html.length,
    chipTitle: folded.chipTitle.length,
    chipHtml: folded.chip.length,
  };
}

async function measureStore(opts) {
  const raw = readConfig(opts.config);
  const project = projectIn(raw, opts.project);
  if (!project) throw new Error(`${opts.project} is not in ${opts.config}`);
  const at = new Date().toISOString();
  const answer = await readState({ config: raw, state: opts.state, project, at });
  if (answer.ok !== true) throw new Error(answer.why);
  // THE TWO LISTS ARE THE SAME NAMES. `before` is the store's own list with every release stamp taken back off, which is
  // exactly the list the release of the panel that had no stamp would have read; `stripped` is what makes this
  // measurement re-takeable AFTER the write, when the store already carries the stamps and the tool would stamp nothing.
  const stripped = answer.entries.map(({ releasedAt, releasedPr, ...rest }) => rest);
  const heads = answer.resolution.offered.map((row) => row.branch);
  const shas = Object.fromEntries(answer.resolution.offered.filter((row) => row.sha).map((row) => [row.branch.toLowerCase(), row.sha]));
  // `tips` is the panel's own recorded-tip book, so the absent names are drawn from their real shas and verdicts - the
  // sentences measured here are the ones the released panel was printing, not a tip-less stand-in for them.
  const marked = withReleaseStamps({ entries: answer.entries, stamps: answer.stamps });
  const beforeResolution = resolveTurnoverRefs({ entries: stripped, heads, remoteBranches: [], shas, tips: answer.tips, at });
  const afterResolution = resolveTurnoverRefs({ entries: marked.entries, heads, remoteBranches: [], shas, tips: answer.tips, at });
  const lines = [
    [`before (${beforeResolution.absent.length} absent, ${beforeResolution.released.length} released)`, measure(project, stripped, beforeResolution)],
    [`after  (${afterResolution.absent.length} absent, ${afterResolution.released.length} released)`, measure(project, marked.entries, afterResolution)],
  ];
  console.log(`turnover-release: the bar for ${opts.project}, measured from ${opts.config} at ${at}`);
  for (const [label, m] of lines) {
    console.log(`  ${label}`);
    console.log(`    offered ${m.offered}  absent ${m.absent}  released ${m.released}`);
    console.log(`    line      "${m.line.trim()}"`);
    console.log(`    bar text  ${m.barText} chars (folded)   bar html ${m.barHtml}`);
    console.log(`    bar text  ${m.openText} chars (gone table open)   bar html ${m.openHtml}`);
    console.log(`    chip      title ${m.chipTitle} chars   chip html ${m.chipHtml}`);
  }
  const [b, a] = lines.map(([, m]) => m);
  console.log(`  the sentences about the ${b.absent} absent names cost ${b.chipTitle - a.chipTitle} characters of the chip's title`);
  console.log(`  the bar's own text ${b.barText} -> ${a.barText}; with the gone table open ${b.openText} -> ${a.openText}`);
  console.log(`  the turnover text a reader pays for (bar folded + chip title) ${b.barText + b.chipTitle} -> ${a.barText + a.chipTitle}`);
  console.log(`  stamps this store would still take: ${answer.stamps.length}; already released in the store: ${answer.resolution.released.length}`);
}

const opts = args(process.argv.slice(2));
if (opts.measure) {
  measureStore(opts).then(
    () => process.exit(0),
    (e) => {
      console.error(`turnover-release: ${String((e && e.message) || e)}`);
      process.exit(1);
    },
  );
} else {
  Promise.resolve(main()).then((code) => process.exit(code));
}
