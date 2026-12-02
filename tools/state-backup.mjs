#!/usr/bin/env node
// tools/state-backup.mjs - back a panel state file up without putting a long digit run in its name.
//
// The convention this tool exists for: a backup goes into a `backups/` subdirectory of the directory the live file
// belongs to, named `<file>.<YYYYMMDD-HHMM>`. The stamp is UTC to the minute, so it sorts as text, and a second
// backup in the same minute takes `-2`. A plain `ls` of the state directory then shows the live files and one
// `backups` directory, never a wall of thirteen digit numerals.
//
// WHY A TOOL AND NOT A HABIT: `cp queue.json queue.json.bak-<epoch milliseconds>` is what a worker writes by hand,
// and a directory full of those names is what the provider's PII filter redacted, which refused the next request
// with a content-filter 403. A name is a convention, so the tool is the convention: it refuses a source name that
// already carries eleven or more digits in a row, never overwrites an existing backup, and verifies the copy's
// sha256 before it says the backup happened.
//
//   node tools/state-backup.mjs <file> [<file>...]                 back up now, under backups/ beside each file
//   node tools/state-backup.mjs <file> --stamp 20261202-0815       a named stamp (tests, a replayed backup)
//   node tools/state-backup.mjs <file> --dry-run                   print the destination, copy nothing
//   node tools/state-backup.mjs <file> --json                      one JSON object, for a script
//
// The source is never modified. The destination is exclusive (`COPYFILE_EXCL`), the bytes are compared with the
// source's before the call succeeds, and the source's mtime is carried over. Exit 0 when every file was backed up,
// 1 when one failed, 2 on a usage error.
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  backupFile,
  displayPath,
  lsOutput,
  maskDigits,
  STAMP_PATTERN,
  stampFor,
} from "../lib/state-backup.js";

const here = path.dirname(fileURLToPath(import.meta.url));

function fail(message, code = 2) {
  process.stderr.write(`state-backup: ${maskDigits(message)}\n`);
  process.exit(code);
}

function usage() {
  process.stdout.write(`state-backup - copy a state file into backups/ beside it, with a short sortable stamp

  node tools/state-backup.mjs <file> [<file>...] [options]

  --stamp <YYYYMMDD-HHMM>  write this stamp instead of the current UTC minute
  --dry-run                print the destination and copy nothing
  --json                   print one JSON object
  -h, --help               this text

A backup is <file>.<YYYYMMDD-HHMM> under a backups/ directory beside the live file, so a plain ls of the state
directory never shows a run of eleven or more digits.
`);
}

const argv = process.argv.slice(2);
const opts = { files: [], stamp: null, dryRun: false, json: false };
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  const value = () => {
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) fail(`${arg} needs a value`);
    i += 1;
    return next;
  };
  if (arg === "-h" || arg === "--help") {
    usage();
    process.exit(0);
  } else if (arg === "--stamp") opts.stamp = value();
  else if (arg === "--dry-run") opts.dryRun = true;
  else if (arg === "--json") opts.json = true;
  else if (arg.startsWith("--")) fail(`unknown option ${arg}`);
  else opts.files.push(arg);
}

if (!opts.files.length) {
  usage();
  fail("nothing to back up");
}
if (opts.stamp != null && !STAMP_PATTERN.test(opts.stamp)) {
  fail(`--stamp reads YYYYMMDD-HHMM, not "${opts.stamp}"`);
}
if (existsSync(here) === false) fail("this tool cannot find its own checkout");

const stamp = opts.stamp || stampFor(new Date());
const results = [];
const failures = [];
for (const file of opts.files) {
  try {
    results.push(backupFile({ file, stamp, dryRun: opts.dryRun }));
  } catch (error) {
    failures.push({ file, reason: maskDigits(error && error.message ? error.message : String(error)) });
  }
}

if (opts.json) {
  process.stdout.write(
    `${JSON.stringify(
      {
        stamp,
        dryRun: opts.dryRun,
        backups: results.map((row) => ({
          source: row.source,
          destination: row.destination,
          name: row.name,
          bytes: row.bytes,
          sha256: row.sha256,
        })),
        failures,
      },
      null,
      2,
    )}\n`,
  );
} else {
  for (const row of results) {
    process.stdout.write(
      `state-backup: ${opts.dryRun ? "would write" : "wrote"} ${displayPath(row.destination)} ` +
        `(${row.bytes} bytes, sha256 ${row.sha256.slice(0, 8)})\n`,
    );
  }
  const dirs = [...new Set(results.map((row) => path.dirname(row.destination)))];
  for (const dir of dirs) {
    process.stdout.write(`ls ${displayPath(dir)}:\n${lsOutput(dir)}\n`);
  }
  for (const row of failures) process.stderr.write(`state-backup: ${row.reason}\n`);
}

process.exit(failures.length ? 1 : 0);
