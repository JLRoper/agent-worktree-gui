#!/usr/bin/env node
// THE NAMED BACKFILL STEP for the branch-kind record: the trees cut before the assistant's SPAWN path wrote one.
//
// Nothing runs this at boot and nothing calls it from the panel. It is a step the reader asks for, by name, and it is a
// DRY RUN until told otherwise:
//
//     node tools/backfill-branch-kinds.mjs                 # what it would write, and why, without writing
//     node tools/backfill-branch-kinds.mjs --apply         # write it, through the panel's own writer
//     node tools/backfill-branch-kinds.mjs --json          # the same read, machine-readable, for a report page
//
// WHAT IT WRITES, and what it refuses to write:
//
//   * only a tree an assistant SPAWN cut (a job whose `origin.kind` is `assistant-spawn`): a hand-cut tree, a turnover
//     container and a record that already says what it is are all left exactly as they are;
//   * a KIND only where a queue row STATES one - the row's own `kind` field (lib/assistant/queue.js). A branch name is
//     never evidence, and nothing is derived: `lib/branch-kind.js inferKindFromBrief` is deliberately not called;
//   * the SPAWN FROM branch as the PARENT, when the job names one;
//   * `kind: null` WITH A REASON beside it everywhere else - a record with no kind and no reason reads as a gap, and the
//     reason names the evidence that was looked for and did not answer.
//
// The decision lives in lib/branch-kind-backfill.js (pure, and pinned by test/backfill-branch-kinds.test.js); this file
// is the reader of the panel's stores and the caller of `lib/jobs.js rememberParent`, the one writer of the book.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Jobs } from "../lib/jobs.js";
import { runBackfill } from "../lib/branch-kind-backfill.js";
import { resolveConfigPath, statePaths } from "../lib/paths.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const argv = process.argv.slice(2);
const apply = argv.includes("--apply");
const asJson = argv.includes("--json");
const force = argv.includes("--force");
const show = Math.max(1, Number((argv.find((a) => a.startsWith("--show=")) || "--show=40").split("=")[1]) || 40);

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

const cfgPath = resolveConfigPath({ here: ROOT }).path;
const config = (cfgPath && existsSync(cfgPath) ? readJson(cfgPath) : null) || {};
const paths = statePaths(config);

const book = readJson(paths.branchParentsFile) || {};
const jobsDoc = readJson(paths.jobsFile);
const jobList = Array.isArray(jobsDoc) ? jobsDoc : (jobsDoc && Array.isArray(jobsDoc.jobs) ? jobsDoc.jobs : []);

// Every assistant's queue, live and archived: a row the 200-row cap dropped is still the row that spawned a tree, and
// the archive is where the panel put it (lib/assistant/queue.js `queueArchivePathOf`). Both are read; the live file
// wins only in the sense that it is read first.
const assistantsDir = path.join(paths.stateDir, "assistants");
const rows = [];
const queueFiles = [];
if (existsSync(assistantsDir)) {
  for (const name of readdirSync(assistantsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)) {
    for (const file of ["queue.json", "queue-archive.json"]) {
      const full = path.join(assistantsDir, name, file);
      if (!existsSync(full)) continue;
      const doc = readJson(full);
      const tasks = Array.isArray(doc) ? doc : (doc && Array.isArray(doc.tasks) ? doc.tasks : []);
      if (!tasks.length) continue;
      queueFiles.push(full);
      for (const task of tasks) rows.push({ assistant: name, file, task });
    }
  }
}

const spawnJobs = jobList.filter((j) => String(j?.origin?.kind || "") === "assistant-spawn");
const startedAt = (j) => String(j?.startedAt || j?.createdAt || j?.at || "");
const stamp = spawnJobs.map(startedAt).filter(Boolean).sort();

// A RUNNING PANEL OWNS THIS BOOK IN MEMORY. `saveParents` writes its whole in-memory map over the file on every cut, so
// a record written here is gone the moment the panel cuts its next tree - measured: three records written at 13:42:50
// were flattened at 13:44:52 by another row's SPAWN. The step therefore refuses to write while a panel answers, unless
// told `--force`, and says which build is listening so a reader can see why the two disagree.
const panelPort = Number(config.port) > 0 ? Number(config.port) : 7331;
const panelUrl = `http://127.0.0.1:${panelPort}`;
async function livePanel() {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 900);
    const res = await fetch(`${panelUrl}/api/state`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const body = await res.json();
    return { version: String(body?.settings?.version || "unknown") };
  } catch {
    return null;
  }
}
const panel = await livePanel();
const thisBuild = (readJson(path.join(ROOT, "package.json")) || {}).version || "unknown";
if (apply && panel && !force) {
  console.error(`refusing to write: a panel is answering on ${panelUrl} (version ${panel.version}); this checkout is ${thisBuild}.`);
  console.error("The panel holds this book IN MEMORY and writes the whole file on its next cut, so a record written here is lost the moment it cuts again.");
  console.error("Stop the panel (or restart it onto this build) and run this again, or pass --force to write a record the running panel may flatten.");
  process.exit(1);
}

// The panel's own writer, and the book it reads: the same Jobs the panel boots with, pointed at the same files.
const jobs = new Jobs({
  config: { ...config, jobsFile: paths.jobsFile, branchParentsFile: paths.branchParentsFile },
  onEvent: () => {},
  onLog: () => {},
});
if (jobs.titleSweep) clearInterval(jobs.titleSweep);

// The plan was computed from the read above; `rememberParent` writes the WHOLE in-memory map, so a record another
// writer added between that read and this write would be dropped. Re-read the file immediately before writing: the
// window is milliseconds instead of the whole run.
if (apply) jobs.treeParents = jobs.loadParents();

const treeExists = (p) => {
  try {
    return Boolean(p) && existsSync(p);
  } catch {
    return false;
  }
};

const out = await runBackfill({
  book,
  rows,
  jobs: jobList,
  treeExists,
  apply,
  // `rememberParent` is the one writer of the book: this file is a caller, not a second author.
  write: (rec) => jobs.rememberParent(rec.tree, rec.branch, rec.parent, rec),
});
if (jobs.titleSweep) clearInterval(jobs.titleSweep);

const entries = out.entries.map((e) => ({ ...e, verified: e.exists ? "panel API" : "tree is gone, not read" }));
const counts = { ...out.counts, withRow: entries.filter((e) => e.rowIds.length).length, withoutRow: entries.filter((e) => !e.rowIds.length).length };

const bookNoKind = Object.values(book).filter((r) => r && typeof r === "object" && !String(r.kind || "").trim()).length;

if (asJson) {
  process.stdout.write(
    `${JSON.stringify(
      {
        book: paths.branchParentsFile,
        jobsFile: paths.jobsFile,
        queueFiles,
        store: {
          jobs: jobList.length,
          assistantSpawn: spawnJobs.length,
          oldestJobAt: stamp[0] || null,
          newestJobAt: stamp[stamp.length - 1] || null,
          bookRecords: Object.keys(book).length,
          bookNoKind: Object.values(book).filter((r) => r && typeof r === "object" && !String(r.kind || "").trim()).length,
        },
        applied: apply,
        panel,
        thisBuild,
        counts,
        entries,
      },
      null,
      2,
    )}\n`,
  );
  process.exit(0);
}

console.log(`branch-parents book: ${paths.branchParentsFile}`);
console.log(`book: ${Object.keys(book).length} records, ${bookNoKind} with no kind`);
console.log(`job store: ${jobList.length} jobs, ${spawnJobs.length} assistant spawns (oldest ${stamp[0] || "none"}, newest ${stamp[stamp.length - 1] || "none"})`);
console.log(`queues read: ${queueFiles.length} files, ${rows.length} rows`);
console.log("");
console.log(`assistant-spawned trees with no kind: ${counts.candidates} (${counts.stated} stated, ${counts.unstated} unstated; ${counts.withRow} paired with a row, ${counts.withoutRow} without one; ${counts.writeable} live, ${counts.gone} gone)`);
for (const e of entries.slice(0, show)) {
  const row = e.rowIds.length ? `row ${e.rowIds.join(", ")}` : "no row";
  const kind = !e.exists ? "SKIP " : e.kind ? `WRITE ${e.kind}` : "NULL ";
  console.log(`  ${kind}  ${e.branch}  <- ${row}${e.exists ? "" : "  (tree is gone, not written)"}`);
  if (!e.kind) console.log(`          ${e.kindReason}`);
  if (e.kind) console.log(`          statedKind ${e.statedKind}, localOnly ${e.localOnly}, by ${e.by}`);
}
if (entries.length > show) console.log(`  ... (${entries.length - show} more; --show=${entries.length} to list them all)`);

if (!counts.candidates) {
  console.log("nothing to backfill: every assistant-spawned tree in this book already says what it is, or says why not");
  process.exit(0);
}
if (!apply) {
  console.log("");
  console.log(`this was a DRY RUN - nothing was written. Re-run with --apply to record these through lib/jobs.js rememberParent.`);
  process.exit(0);
}
console.log("");
console.log(`wrote ${counts.wrote} record${counts.wrote === 1 ? "" : "s"}${counts.failed.length ? `, ${counts.failed.length} failed: ${JSON.stringify(counts.failed)}` : ""}`);
