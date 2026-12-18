#!/usr/bin/env node
// tools/stale-store-scrub.mjs
//
// The pass that clears a state store of entries naming a tree that no longer stands, one shape-aware rule per store
// (lib/stale-store-scrub.js owns the rule; this tool owns the disk, the git facts and the report).
//
//   node tools/stale-store-scrub.mjs                  dry run: per-store before and after counts, nothing written
//   node tools/stale-store-scrub.mjs --apply          back up each file, write the drop, read the counts back
//   node tools/stale-store-scrub.mjs --store collisions     one store only (by its id, see --list)
//   node tools/stale-store-scrub.mjs --why            every kept entry with the reason it was kept
//   node tools/stale-store-scrub.mjs --state-dir <dir>      default: the panel's own state directory
//   node tools/stale-store-scrub.mjs --json           the whole plan as JSON, for a report
//   node tools/stale-store-scrub.mjs --no-backfill    judge only: do not fill a branch from the cut book and rows
//
// THE BRANCH A RECORD DID NOT WRITE (queue row 1247). Before the initiatives store is judged, every tree record
// that names no branch is offered the two sources the panel owns: the cut book (`branch-parents.json`, keyed
// `tree:<path>`) and the board's own rows (a queue task's cut, trees, threadTrees or runAttempts). A record the
// sources answer is written with that branch and then judged by the same rule as every other record; a record no
// source answers stays as it was and is counted as unsourced. When the sources disagree, nothing is filled: that is
// the same refusal to guess that keeps a directory name out of the branch field. `--no-backfill` skips this step.
//
// THE RULE, in one sentence: an entry is dropped only when its TREE PATH IS GONE **AND** ITS BRANCH IS GONE. The tree
// half is a directory that is not on disk; the branch half is a branch that is in neither `refs/heads/<branch>` nor
// `refs/remotes/origin/<branch>` of the repository the path belongs to. A branch that exists only on origin is live
// work and keeps its record. Every kept entry carries the reason it was kept.
//
// A STORE THAT CANNOT JUDGE IS NAMED, NOT EMPTIED. permissions-history.json is kept whole (no record carries a
// branch, and the record is an approval, not an index). initiatives-cache.json is a derived memo and is invalidated
// whole, never edited. Both verdicts are printed by this tool, per store, with the sentence that argues them.
//
// A FAILED GIT READ IS NOT A DELETED BRANCH. A repository this tool cannot read (a missing checkout, a failed
// `git for-each-ref`) answers `null` for every branch in it, and `null` keeps every entry that names one. The counts
// then say how many were not judged and why, so a scrub that refused to guess is visible rather than silent.
//
// WHAT `--apply` DOES, in order, per store: back the file up through lib/state-backup.js
// (`backups/<file>.<YYYYMMDD-HHMM>`), write the reduced document through a temp file and a rename, then RE-READ the
// file from disk and print the counts the file now answers. The read-back is the proof: the "after" line is measured,
// never the number the plan promised.
//
// THE PANEL IS RUNNING. A store whose class holds its records in memory (collisions, releases, permissions-history)
// rewrites the whole document on its next save, so a drop made here can be restored by that save; initiatives.json
// re-reads on a stamp and keeps the drop. The tool says which is which in its closing note, because a scrub that
// looks permanent and is not is the thing this row exists to stop being quiet about.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveLayout } from "../lib/paths.js";
import { backupFile, stampFor } from "../lib/state-backup.js";
import { branchSources, CUT_BOOK_FILE, planBranchBackfill } from "../lib/initiatives-branch-sources.js";
import {
  SCRUB_STORES,
  STORE_VERDICT,
  planStore,
  refsOf,
  repoDirOf,
  storeById,
  treeOnDisk,
} from "../lib/stale-store-scrub.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.dirname(HERE);

const clean = (value) => String(value ?? "").replace(/\r/g, "").trim();
const norm = (value) => String(value ?? "").replace(/\\/g, "/").replace(/\/+$/, "");

/** Store classes that hold their document in memory for the life of the process, so a later save rewrites it. */
export const IN_MEMORY_STORES = new Set(["collisions", "releases", "permissions-history"]);

export function parseArgs(argv = []) {
  const out = { apply: false, json: false, why: false, list: false, help: false, store: null, stateDir: null, backfill: true };
  const args = [...argv];
  while (args.length) {
    const arg = args.shift();
    if (arg === "--apply") out.apply = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--why") out.why = true;
    else if (arg === "--list") out.list = true;
    else if (arg === "--no-backfill") out.backfill = false;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--store") out.store = args.shift() || null;
    else if (arg.startsWith("--store=")) out.store = arg.slice("--store=".length);
    else if (arg === "--state-dir") out.stateDir = args.shift() || null;
    else if (arg.startsWith("--state-dir=")) out.stateDir = arg.slice("--state-dir=".length);
    else throw new Error(`stale-store-scrub: unknown argument ${arg}`);
  }
  return out;
}

/** The state directory the panel itself reads, or the one the caller names. */
export function defaultStateDir() {
  try {
    const layout = resolveLayout({ here: ROOT });
    const dir = (layout && layout.paths && layout.paths.stateDir) || (layout && layout.dirs && layout.dirs.dataDir) || null;
    if (dir) return path.resolve(String(dir));
  } catch {
    /* fall through to the documented default */
  }
  return path.join(os.homedir(), ".wag", "state");
}

export function readJson(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    return { found: existsSync(file), ok: false, error: clean(err && err.message), doc: null, text: "" };
  }
  try {
    return { found: true, ok: true, error: null, doc: JSON.parse(text.replace(/^\uFEFF/, "")), text };
  } catch (err) {
    return { found: true, ok: false, error: clean(err && err.message), doc: null, text };
  }
}

/**
 * The panel's own branch sources, read once from a state directory: the cut book and every assistant's queue.
 *
 * A missing file is no source, not an error. The rule then says no source names a branch for the record, the
 * caller counts it as unsourced, and the record is kept when the question cannot be answered. The cut book is the
 * panel's own `branch-parents.json`; the queues are the directories the panel keeps under `assistants/`.
 */
export function readBranchSources(stateDir) {
  const cut = readJson(path.join(stateDir, CUT_BOOK_FILE));
  const queues = [];
  const dir = path.join(stateDir, "assistants");
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    entries = [];
  }
  for (const entry of entries.slice().sort((a, b) => String(a.name).localeCompare(String(b.name)))) {
    if (!entry.isDirectory()) continue;
    const read = readJson(path.join(dir, entry.name, "queue.json"));
    if (read.ok) queues.push({ assistantId: entry.name, doc: read.doc });
  }
  return { cutBook: cut.ok ? cut.doc : null, cutFound: cut.found, cutError: cut.ok ? null : cut.error, queues };
}

/** One git call, with its exit code kept and no shell. */
function git(repoDir, args, timeout = 25_000) {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", repoDir, ...args],
      {
        encoding: "utf8",
        timeout,
        windowsHide: true,
        maxBuffer: 32 * 1024 * 1024,
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
      },
      (error, stdout, stderr) => {
        if (error) resolve({ ok: false, error: clean(stderr || error.message), out: "" });
        else resolve({ ok: true, error: "", out: String(stdout || "") });
      },
    );
  });
}

/**
 * The liveness facts for every repository the documents name.
 *
 * @param refs every `{path, branch}` the stores hold
 * @param run  `(repoDir, args) => Promise<{ok, out, error}>`, injected by the test
 * @returns `{facts, repos, unreadable}`: `facts.branchLive(path, branch)` answers true, false or null (null when the
 *          repository could not be read). `repos` is the per-repository record the report prints.
 */
export async function makeFacts(refs = [], { run = git, onDisk = treeOnDisk } = {}) {
  const repos = new Map();
  for (const ref of refs) {
    const repo = repoDirOf(ref && ref.path);
    if (!repo) continue;
    const key = repo.toLowerCase();
    if (!repos.has(key)) repos.set(key, { dir: repo, branches: null, error: null, read: false });
  }
  for (const record of repos.values()) {
    if (!existsSync(record.dir)) {
      record.error = "the repository is not on disk";
      record.read = true;
      continue;
    }
    const out = await run(record.dir, ["for-each-ref", "--format=%(refname)", "refs/heads", "refs/remotes/origin"]);
    record.read = true;
    if (!out.ok) {
      record.error = out.error || "git for-each-ref did not answer";
      continue;
    }
    const names = new Set();
    for (const line of String(out.out || "").split("\n")) {
      const ref = line.trim();
      if (!ref) continue;
      if (ref.startsWith("refs/heads/")) names.add(ref.slice("refs/heads/".length));
      else if (ref.startsWith("refs/remotes/origin/")) {
        const branch = ref.slice("refs/remotes/origin/".length);
        if (branch && branch !== "HEAD") names.add(branch);
      }
    }
    record.branches = names;
  }
  const branchLive = (treePath, branch) => {
    const repo = repoDirOf(treePath);
    if (!repo) return null;
    const record = repos.get(repo.toLowerCase());
    if (!record || !record.read) return null;
    if (!record.branches) return null;
    return record.branches.has(String(branch ?? "").trim());
  };
  const unreadable = [...repos.values()].filter((record) => !record.branches);
  return {
    facts: { treeOnDisk: onDisk, branchLive },
    repos: [...repos.values()].map((record) => ({
      dir: record.dir,
      branches: record.branches ? record.branches.size : null,
      error: record.error,
    })),
    unreadable: unreadable.map((record) => ({ dir: record.dir, error: record.error })),
  };
}

/** The document's own formatting, so a rewrite does not reformat a 14 MB store. */
function writeJsonLike(file, doc, before) {
  const pretty = /\n\s{2}"/.test(String(before || "").slice(0, 400));
  const body = pretty ? `${JSON.stringify(doc, null, 2)}\n` : `${JSON.stringify(doc)}\n`;
  const tmp = `${file}.${process.pid}.scrub.tmp`;
  writeFileSync(tmp, body, "utf8");
  renameSync(tmp, file);
  return { bytes: Buffer.byteLength(body, "utf8") };
}

/**
 * Read every store, judge it, and answer the plan. Nothing is written here.
 *
 * @returns `{ stateDir, stores, repos, unreadable, totals }` where each store row is the module's plan plus `found`,
 *          `ok`, `error` and the `file` path. A file that cannot be read is reported, never rewritten.
 */
export async function planScrub({ stateDir, only = null, run = git, onDisk = treeOnDisk, backfill = true } = {}) {
  const dir = path.resolve(String(stateDir));
  const wanted = only ? SCRUB_STORES.filter((store) => store.id === String(only).toLowerCase()) : SCRUB_STORES;
  if (only && !wanted.length) throw new Error(`stale-store-scrub: no store has the id ${only}`);
  const docs = new Map();
  const refs = [];
  for (const store of wanted) {
    const file = path.join(dir, store.file);
    const read = readJson(file);
    docs.set(store.id, { store, file, read });
    if (read.ok) refs.push(...refsOf(store.id, read.doc));
  }
  const { facts, repos, unreadable } = await makeFacts(refs, { run, onDisk });
  // THE BRANCHES THE RECORDS DID NOT WRITE (queue row 1247): the cut book and the board's rows, read once for the
  // initiatives store. When the caller says `backfill: false` there is no source, the store keeps every record whose
  // branch nobody can answer, and the plan says so by counting them as unsourced.
  const sources = backfill && wanted.some((store) => store.id === "initiatives") ? branchSources(readBranchSources(dir)) : null;
  const stores = [];
  for (const store of wanted) {
    const { file, read } = docs.get(store.id);
    if (!read.ok) {
      stores.push({
        id: store.id,
        file,
        found: read.found,
        ok: false,
        error: read.found ? `unreadable: ${read.error}` : "the file is not there",
        verdict: store.verdict,
        unit: store.unit,
        before: null,
        after: null,
        dropped: [],
        kept: [],
        byWhy: {},
        next: null,
        sentence: store.sentence || null,
        text: "",
        backfill: null,
      });
      continue;
    }
    let doc = read.doc;
    let filled = null;
    let storeFacts = facts;
    if (store.id === "initiatives" && sources) {
      filled = planBranchBackfill(read.doc, sources);
      doc = filled.next;
      const unsourced = new Set(filled.unsourced.map((row) => String(row.path ?? "").trim().toLowerCase()));
      // The explicit false is the fact that lets the initiatives store drop a no-branch record whose tree is gone.
      // A path the sources answered has a branch now, so the rule asks the ordinary branch half of it.
      storeFacts = { ...facts, branchSourced: (treePath) => !unsourced.has(String(treePath ?? "").trim().toLowerCase()) };
    }
    const plan = planStore(store.id, doc, storeFacts);
    const backfillCounts = filled
      ? {
          filled: filled.filled,
          unsourced: filled.unsourced,
          filledGone: filled.filled.filter((row) => facts.treeOnDisk(row.path) === false).length,
          unsourcedGone: filled.unsourced.filter((row) => facts.treeOnDisk(row.path) === false).length,
        }
      : null;
    stores.push({ ...plan, file, found: true, ok: true, error: null, text: read.text, backfill: backfillCounts });
  }
  const totals = stores.reduce(
    (out, row) => {
      out.stores += 1;
      out.before += row.before || 0;
      out.after += row.after || 0;
      // A memo is counted apart from the records: "3 entries dropped" and "one memo invalidated" are different
      // claims, and adding them would make the total a number no store answers.
      if (row.verdict === STORE_VERDICT.INVALIDATE) out.invalidated += row.dropped.length;
      else out.dropped += row.dropped.length;
      out.kept += row.kept.length;
      return out;
    },
    { stores: 0, before: 0, after: 0, dropped: 0, invalidated: 0, kept: 0 },
  );
  return { stateDir: dir, stores, repos, unreadable, totals, backfill };
}

/**
 * Apply a plan: back each touched file up, write the reduced document (or remove an invalidated memo), then re-read
 * every store and answer the counts the disk now holds. Nothing is written without `apply: true`, and a store whose
 * plan drops nothing is not touched.
 */
export async function applyScrub(plan, { apply = false, now = new Date(), run = git, onDisk = treeOnDisk } = {}) {
  const audit = { at: now.toISOString(), stateDir: plan.stateDir, apply, stores: [] };
  for (const row of plan.stores) {
    const record = {
      id: row.id,
      file: row.file,
      verdict: row.verdict,
      before: row.before,
      after: row.after,
      dropped: row.dropped,
      keptByWhy: row.byWhy,
      backfill: row.backfill
        ? { filled: row.backfill.filled.length, unsourced: row.backfill.unsourced.length, filledGone: row.backfill.filledGone, unsourcedGone: row.backfill.unsourcedGone }
        : null,
      wrote: null,
      backup: null,
      error: null,
    };
    audit.stores.push(record);
    if (!row.ok || !row.dropped.length) {
      record.wrote = row.ok ? "nothing to drop" : "not read, nothing written";
      continue;
    }
    if (!apply) {
      record.wrote = "dry run: nothing written";
      continue;
    }
    try {
      const backup = backupFile({ file: row.file, now });
      record.backup = backup.destination;
      if (row.next == null) {
        unlinkSync(row.file);
        record.wrote = "removed (invalidated memo)";
      } else {
        const out = writeJsonLike(row.file, row.next, row.text);
        record.wrote = `${row.before} -> ${row.after} ${row.unit} (${out.bytes} bytes)`;
      }
    } catch (err) {
      record.error = clean(err && err.message);
    }
  }
  if (!apply) return { apply: false, audit, auditFile: null, readBack: null };
  // THE READ-BACK: every store planned again from what the disk holds now. This is the number the report may print.
  const after = await planScrub({ stateDir: plan.stateDir, run, onDisk, backfill: plan.backfill !== false });
  const readBack = new Map(after.stores.map((row) => [row.id, row]));
  for (const record of audit.stores) {
    const row = readBack.get(record.id);
    if (!row) continue;
    record.readBack = { found: row.found, ok: row.ok, before: row.before, after: row.after, error: row.error };
  }
  const auditFile = path.join(plan.stateDir, "backups", `stale-store-scrub.${stampFor(now)}.json`);
  try {
    mkdirSync(path.dirname(auditFile), { recursive: true });
    writeFileSync(auditFile, `${JSON.stringify(audit, null, 2)}\n`, "utf8");
  } catch {
    /* the audit is a convenience; the files were still written */
  }
  return { apply: true, audit, auditFile, readBack: after };
}

// ---- the printed report --------------------------------------------------------------------------------------------

const pad = (text, width) => String(text ?? "").padEnd(width);
const lpad = (text, width) => String(text ?? "").padStart(width);

export function formatPlan(plan, { why = false } = {}) {
  const lines = [];
  lines.push(`stale-store-scrub: ${plan.stateDir}`);
  lines.push("");
  lines.push(`${pad("store", 26)}${pad("verdict", 12)}${lpad("before", 8)}${lpad("after", 8)}${lpad("drop", 7)}  unit`);
  for (const row of plan.stores) {
    const verdict = row.ok ? row.verdict : "unreadable";
    const before = row.ok ? row.before : "-";
    const after = row.ok ? row.after : "-";
    const drop = row.ok ? row.dropped.length : "-";
    lines.push(`${pad(row.id + ".json", 26)}${pad(verdict, 12)}${lpad(before, 8)}${lpad(after, 8)}${lpad(drop, 7)}  ${row.unit}`);
  }
  lines.push("");
  for (const row of plan.stores) {
    if (!row.ok) {
      lines.push(`${row.id}.json: ${row.error} - nothing written`);
      continue;
    }
    const kept = Object.entries(row.byWhy || {})
      .sort((a, b) => b[1] - a[1])
      .map(([kind, count]) => `${count} ${kind}`)
      .join(", ");
    lines.push(`${row.id}.json: ${row.before} ${row.unit} before, ${row.after} after, ${row.dropped.length} dropped, ${row.kept.length} kept${kept ? ` (${kept})` : ""}`);
    if (row.backfill) {
      lines.push(
        `  branch backfill: ${row.backfill.filled.length} filled from the cut book or a board row (${row.backfill.filledGone} on a path that is gone), ` +
          `${row.backfill.unsourced.length} unsourced (${row.backfill.unsourcedGone} on a path that is gone)`,
      );
    }
    if (row.sentence) lines.push(`  ${row.sentence}`);
    if (why) for (const keep of row.kept) lines.push(`  kept ${keep.key}: ${keep.why}`);
  }
  if (plan.unreadable.length) {
    lines.push("");
    lines.push("repositories git could not read (their entries were NOT judged):");
    for (const repo of plan.unreadable) lines.push(`  ${repo.dir}: ${repo.error || "no branch list"}`);
  }
  lines.push("");
  lines.push(
    `totals: ${plan.totals.dropped} dropped, ${plan.totals.kept} kept across ${plan.totals.stores} store(s)` +
      (plan.totals.invalidated ? `; ${plan.totals.invalidated} derived memo invalidated` : ""),
  );
  return lines.join("\n");
}

export function formatApply(result) {
  if (!result.apply) {
    return "dry run: nothing written. Re-run with --apply to back each file up and write the drop.";
  }
  const lines = ["applied; counts read back from disk:"];
  for (const record of result.audit.stores) {
    const row = record.readBack;
    const state = record.error ? `FAILED: ${record.error}` : record.wrote || "untouched";
    let now = "";
    if (row && row.ok) now = ` | disk now: ${row.after}${row.found ? "" : " (file removed)"}`;
    else if (row) now = ` | disk now: ${row.error}`;
    lines.push(`  ${record.id}.json: ${state}${now}`);
    if (record.backfill) {
      lines.push(`    branch backfill: ${record.backfill.filled} filled (${record.backfill.filledGone} on a gone path), ${record.backfill.unsourced} unsourced (${record.backfill.unsourcedGone} on a gone path)`);
    }
    if (record.backup) lines.push(`    backup: ${record.backup}`);
  }
  if (result.auditFile) lines.push(`audit: ${result.auditFile}`);
  return lines.join("\n");
}

export function persistenceNote(ids = []) {
  const held = ids.filter((id) => IN_MEMORY_STORES.has(id));
  if (!held.length) return "";
  return (
    "NOTE: the running panel holds collisions, releases and permissions-history in memory and rewrites the whole " +
    "document on its next save, so a drop in those can be restored by that save; initiatives.json re-reads on a " +
    "stamp and keeps it. A scrub that must be permanent is run with the panel stopped."
  );
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.help) {
    console.log(readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").slice(1, 32).join("\n").replace(/^\/\/ ?/gm, ""));
    return 0;
  }
  if (args.list) {
    for (const store of SCRUB_STORES) console.log(`${store.id}.json\t${store.verdict}\t${store.unit}`);
    return 0;
  }
  const stateDir = args.stateDir || defaultStateDir();
  if (args.store && !storeById(args.store)) throw new Error(`stale-store-scrub: no store has the id ${args.store}`);
  const plan = await planScrub({ stateDir, only: args.store, backfill: args.backfill });
  if (args.json) {
    const out = await applyScrub(plan, { apply: args.apply });
    console.log(JSON.stringify({ plan: { ...plan, stores: plan.stores.map(({ text, ...row }) => row) }, applied: out }, null, 2));
    return 0;
  }
  console.log(formatPlan(plan, { why: args.why }));
  console.log("");
  const out = await applyScrub(plan, { apply: args.apply });
  console.log(formatApply(out));
  const written = out.audit.stores.filter((record) => record.backup).map((record) => record.id);
  const note = persistenceNote(written);
  if (note) console.log(`\n${note}`);
  return out.audit.stores.some((record) => record.error) ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main()
    .then((code) => process.exit(code || 0))
    .catch((err) => {
      console.error(`stale-store-scrub: ${clean(err && err.message)}`);
      process.exit(2);
    });
}

export { main };
