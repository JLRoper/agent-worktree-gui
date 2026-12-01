#!/usr/bin/env node
// tools/pipeline-selfcheck.mjs - run a stage's self-check from the PANEL'S bundle and, with --record, write the result
// on the row's stage run.
//
// WHY. The reader's ruling on definitions is that the panel is the runtime home and the authoring repository is not
// read at run time. A stage's `self_check` is part of the definition, so the command has to come from
// `config.pipelineBundleFile` - the file the panel writes through the import route - and not from
// `docs/pipelines/<name>/pipeline.json` in the repository that authored it. This tool is that read plus the one write:
// it resolves the stage out of the runtime bundle, runs the declared command in the stage's own tree
// (lib/pipeline-selfcheck.js), and stamps the record on the stage run (`pipelineRun.stageRuns[].selfCheck`).
//
//   node tools/pipeline-selfcheck.mjs --pipeline poc-breaking-suite --stage S160 --tree <dir>
//   node tools/pipeline-selfcheck.mjs --pipeline poc-breaking-suite --stage S160 --task 12 --assistant assistant-1 --record
//   node tools/pipeline-selfcheck.mjs --pipeline poc-breaking-suite --stage S162 --task 12 --assistant assistant-1
//
// Options
//   --pipeline <id>    the pipeline id, as the bundle holds it (required)
//   --stage <id>       the stage id (default: the stage the row is in)
//   --tree <dir>       the tree to run in (default: the tree the stage run recorded, else the row's worktree)
//   --task <id>        a queue row, to resolve the tree from and/or to record on
//   --assistant <id>   the assistant whose queue holds the row (default: assistant-1)
//   --record           write the result on the row's stage run (needs --task)
//   --bundle <file>    the runtime bundle (default: lib/paths.js resolves config.pipelineBundleFile)
//   --state-dir <dir>  the panel's state directory (default: lib/paths.js resolves it)
//   --fail-on-check    exit with the check's own code when it is non-zero (default: exit 0 and print the code)
//   --json             print one JSON object (the record, and the row's stage run when --record was used)
//
// Exit: 0 the check ran (or the record was written), 1 a bundle/row/argument problem or a check that could not run,
// 2 a usage error. A check that ran and FAILED is exit 0 unless --fail-on-check: its exit code is the answer, and this
// tool's job is to record it, not to swallow it into its own status.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { queuePathOf, readQueueFile, writeQueueFile } from "../lib/assistant/queue.js";
import { resolveLayout } from "../lib/paths.js";
import { pipelineById, readBundle, stageById } from "../lib/pipeline-bundle.js";
import { runStageSelfCheck, selfCheckOf } from "../lib/pipeline-selfcheck.js";
import { TASK_PIPELINE_FIELD, settleStageRun, stageRunFor } from "../lib/task-pipeline.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const USAGE = `pipeline-selfcheck - run a stage's self-check from the panel's bundle

  node tools/pipeline-selfcheck.mjs --pipeline <id> [--stage <id>] --tree <dir>
  node tools/pipeline-selfcheck.mjs --pipeline <id> --task <id> [--assistant <id>] [--record]

Options
  --pipeline <id>    the pipeline id, as the runtime bundle holds it (required)
  --stage <id>       the stage id (default: the stage the row is in)
  --tree <dir>       the tree to run in (default: the tree the stage run recorded, else the row's worktree)
  --task <id>        a queue row, to resolve the tree from and/or to record on
  --assistant <id>   the assistant whose queue holds the row (default: assistant-1)
  --record           write the result on the row's stage run (needs --task)
  --bundle <file>    the runtime bundle (default: lib/paths.js resolves config.pipelineBundleFile)
  --state-dir <dir>  the panel's state directory (default: lib/paths.js resolves it)
  --fail-on-check    exit with the check's own code when it is non-zero
  --json             print one JSON object
  --help             this text

The command comes from the bundle, never from the authoring repository. Exit 0 when the check ran, 1 when it could
not (no stage, no tree, no shell), 2 on a usage error - a check that ran and failed is exit 0 unless --fail-on-check.`;

const text = (value) => (typeof value === "string" ? value.trim() : "");
const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function parseArgs(argv) {
  const out = { pipeline: null, stage: null, tree: null, task: null, assistant: "assistant-1", record: false, bundle: null, stateDir: null, failOnCheck: false, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => text(argv[(i += 1)]);
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--json") out.json = true;
    else if (arg === "--record") out.record = true;
    else if (arg === "--fail-on-check") out.failOnCheck = true;
    else if (arg === "--pipeline") out.pipeline = next() || null;
    else if (arg === "--stage") out.stage = next() || null;
    else if (arg === "--tree") out.tree = next() || null;
    else if (arg === "--task") out.task = /^\d+$/.test(next()) ? Number(argv[i]) : null;
    else if (arg === "--assistant") out.assistant = next() || "assistant-1";
    else if (arg === "--bundle") out.bundle = next() || null;
    else if (arg === "--state-dir") out.stateDir = next() || null;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return out;
}

// The stage run's own tree, then the row's worktree: a stage that ran in its own tree is checked THERE, which is the
// whole point of the claim (a check run in the parent would be judging another directory's file).
function treeForRow(row, stageId) {
  const run = isObject(row && row[TASK_PIPELINE_FIELD]) ? row[TASK_PIPELINE_FIELD] : null;
  if (!run) return text(row && row.worktree) || null;
  const entry = stageRunFor(run, { stage: stageId });
  const fromRun = text(entry && entry.tree && entry.tree.path);
  if (fromRun) return fromRun;
  const fromTrees = text(isObject(run.trees) && isObject(run.trees[stageId]) && run.trees[stageId].path);
  return fromTrees || text(row && row.worktree) || null;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(String((error && error.message) || error));
    console.error(USAGE);
    process.exit(2);
  }
  if (opts.help) {
    console.log(USAGE);
    return 0;
  }
  if (!opts.pipeline) {
    console.error("--pipeline is required: the definition is read from the runtime bundle by id");
    console.error(USAGE);
    return 2;
  }

  const layout = resolveLayout({ here: ROOT });
  const stateDir = opts.stateDir ? path.resolve(opts.stateDir) : layout.paths.stateDir;
  // A --state-dir names a DIFFERENT install's state, so the bundle beside it is that install's; only the resolved
  // layout keeps the config's own file name (the same rule tools/pipeline-state.mjs applies).
  const bundleFile = opts.bundle
    ? path.resolve(opts.bundle)
    : path.resolve(stateDir) !== path.resolve(layout.paths.stateDir)
      ? path.join(stateDir, "pipeline-bundle.json")
      : layout.paths.pipelineBundleFile;
  if (!existsSync(bundleFile)) {
    console.error(`${bundleFile}: there is no runtime bundle there - import a definition first (POST /api/assistant/pipeline-bundle/import)`);
    return 1;
  }
  const source = readBundle(bundleFile);
  if (source.ok !== true) {
    console.error(`${bundleFile}: the bundle is refused (${source.code}) ${source.where ? `at ${source.where}: ` : ""}${source.reason}`);
    return 1;
  }
  const pipeline = pipelineById(source.bundle, opts.pipeline);
  if (!pipeline) {
    console.error(`the runtime bundle holds no pipeline "${opts.pipeline}" - it holds ${source.bundle.pipelines.map((p) => p.id).join(", ")}`);
    return 1;
  }

  // The row, when one was named: its stage is the default stage, and its stage tree the default tree.
  let queue = null;
  let row = null;
  if (opts.task != null) {
    const file = queuePathOf(stateDir, opts.assistant);
    queue = { file, ...readQueueFile(file) };
    if (!queue.found) {
      console.error(`${file}: there is no queue for ${opts.assistant} there`);
      return 1;
    }
    row = queue.tasks.find((task) => Number(task.id) === Number(opts.task)) || null;
    if (!row) {
      console.error(`#${opts.task} is not in ${opts.assistant}'s queue`);
      return 1;
    }
  }
  const stageId = opts.stage || text(isObject(row && row[TASK_PIPELINE_FIELD]) && row[TASK_PIPELINE_FIELD].stage) || null;
  const stage = stageById(pipeline, stageId);
  if (!stage) {
    console.error(`${pipeline.id} holds no stage "${stageId || "(none named)"}" - it holds ${pipeline.stages.map((s) => s.id).join(", ")}`);
    return 1;
  }
  const tree = opts.tree ? path.resolve(opts.tree) : treeForRow(row, stage.id);
  if (!tree) {
    console.error(`no tree to run ${pipeline.id}/${stage.id}'s check in: pass --tree, or --task with a row that has one`);
    return 1;
  }

  const record = await runStageSelfCheck(stage, { tree });
  const out = { ok: record.ran === true, pipeline: pipeline.id, bundle: bundleFile, stage: stage.id, check: selfCheckOf(stage), record, recorded: null };

  if (opts.record) {
    if (!queue || !row) {
      console.error("--record needs --task (there is no row to write the result on)");
      return 1;
    }
    const settled = settleStageRun(row, { stage: stage.id, selfCheck: record });
    const tasks = queue.tasks.map((task) => (Number(task.id) === Number(row.id) ? settled : task));
    try {
      writeQueueFile(queue.file, tasks, queue.nextId);
    } catch (error) {
      console.error(`${queue.file}: the result could not be written (${String((error && error.message) || error)})`);
      return 1;
    }
    const readBack = readQueueFile(queue.file).tasks.find((task) => Number(task.id) === Number(row.id)) || null;
    const entry = readBack ? stageRunFor(readBack[TASK_PIPELINE_FIELD], { stage: stage.id }) : null;
    out.recorded = entry ? { id: entry.id, stage: entry.stage, visit: entry.visit, status: entry.status || null, selfCheck: entry.selfCheck || null } : null;
  }

  if (opts.json) console.log(JSON.stringify(out, null, 2));
  else {
    console.log(`${pipeline.id}/${stage.id}  ${record.command || "(no check declared)"}`);
    console.log(`  tree     ${record.tree}`);
    console.log(`  ran      ${record.ran}${record.ran ? "" : ` (${record.reason})`}`);
    if (record.ran) {
      console.log(`  exit     ${record.exitCode}${record.timedOut ? " (timed out)" : ""}`);
      console.log(`  stdout   ${record.stdoutBytes} byte(s), sha256 ${record.stdoutSha256}`);
      if (record.stdoutLine) console.log(`  answered ${record.stdoutLine}`);
      if (record.stderrLine) console.log(`  stderr   ${record.stderrLine}`);
    }
    if (out.recorded) console.log(`  recorded on ${out.recorded.id} (${out.recorded.status || "open"})`);
  }
  if (!record.ran) return 1;
  if (opts.failOnCheck && Number(record.exitCode) !== 0) return Number(record.exitCode) || 1;
  return 0;
}

main().then(
  (code) => process.exit(code || 0),
  (error) => {
    console.error(String((error && error.stack) || error));
    process.exit(1);
  },
);
