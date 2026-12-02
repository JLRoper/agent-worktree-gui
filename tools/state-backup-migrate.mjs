#!/usr/bin/env node
// tools/state-backup-migrate.mjs - rename the epoch-millisecond state backups to the safe shape.
//
// WHAT IT MATCHES: exactly `*.bak-<13 digits>`, anywhere under the state directory (default `~/.wag/state`, or the
// directory `WAG_HOME` / config.json resolve). Nothing else. The live `queue.json`, `charter.md` and `notes.md` are
// not candidates, and a human-named backup such as `queue.json.bak-rung4` is left alone.
//
// WHAT IT WRITES: a rename into `backups/` beside the source, named `<file>.<YYYYMMDD-HHMM>` with the stamp taken
// from the epoch the old name carried. The destination's sha256 is compared with the source's before the move is
// counted; a mismatch puts the file back. No byte is read, rewritten or deleted.
//
// THE LISTING IS PART OF THE PROOF: after an apply, every touched directory is printed with the platform's own
// plain `ls`, so the reader sees the live files and one `backups` directory and can count the long digit runs at
// zero. A dry run prints the listing the directory would show, labelled as projected.
//
//   node tools/state-backup-migrate.mjs                    dry run: the plan, nothing written
//   node tools/state-backup-migrate.mjs --apply            perform the renames
//   node tools/state-backup-migrate.mjs --state-dir <dir>  another directory (a sandbox or a test)
//   node tools/state-backup-migrate.mjs --json             one JSON object
//
// A second apply after a successful one finds nothing and changes nothing: the names it looks for are gone. Exit 0
// on success (including nothing to do), 1 when a rename failed its check, 2 on a usage error.
import path from "node:path";
import { fileURLToPath } from "node:url";

import { resolveLayout } from "../lib/paths.js";
import {
  displayPath,
  LONG_DIGIT_RUN,
  maskDigits,
  migrateEpochBackups,
  planEpochMigration,
  projectedListing,
} from "../lib/state-backup.js";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fail(message, code = 2) {
  process.stderr.write(`state-backup-migrate: ${maskDigits(message)}\n`);
  process.exit(code);
}

function usage() {
  process.stdout.write(`state-backup-migrate - rename epoch-millisecond backups under the panel state directory

  node tools/state-backup-migrate.mjs [options]

  --state-dir <dir>  the directory to scan (default: the panel's state directory, ~/.wag/state)
  --apply            perform the renames; without it this is a dry run
  --json             print one JSON object
  -h, --help         this text

Matches exactly *.bak-<13 digits>. Each one becomes backups/<file>.<YYYYMMDD-HHMM>, the stamp taken from the
epoch it carried. The live queue.json, charter.md and notes.md are never candidates, and no file is deleted.
`);
}

const argv = process.argv.slice(2);
const opts = { stateDir: null, apply: false, json: false };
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
  } else if (arg === "--state-dir") opts.stateDir = value();
  else if (arg === "--apply") opts.apply = true;
  else if (arg === "--json") opts.json = true;
  else fail(`unknown option ${arg}`);
}

const stateDir = opts.stateDir || resolveLayout({ here }).paths.stateDir;
let result;
try {
  result = opts.apply ? migrateEpochBackups({ stateDir, apply: true }) : { ...planEpochMigration({ stateDir }), apply: false };
} catch (error) {
  fail(error && error.message ? error.message : String(error), 1);
}

if (!opts.apply) {
  const dirs = [...new Set(result.moves.map((move) => move.dir))];
  result.projected = [];
  for (const dir of dirs) {
    result.projected.push({ dir, names: projectedListing(dir, result.moves) });
    const backupDir = result.moves.find((move) => move.dir === dir)?.backupDir;
    if (backupDir) result.projected.push({ dir: backupDir, names: projectedListing(backupDir, result.moves) });
  }
}

if (opts.json) {
  process.stdout.write(`${JSON.stringify({ ...result, stateDir }, null, 2)}\n`);
} else if (opts.apply) {
  process.stdout.write(
    `state-backup-migrate: apply on ${displayPath(result.stateDir)} - ` +
      `${result.done.length} file(s) moved into backups/, ${result.failed.length} failed, ` +
      `${result.bytes} byte(s) carried, 0 deleted\n`,
  );
  for (const move of result.done) {
    process.stdout.write(
      `moved ${maskDigits(path.basename(move.source))} -> backups/${move.name} ` +
        `(${move.bytes} bytes, sha256 ${move.sha256.slice(0, 8)})\n`,
    );
  }
  for (const row of result.failed) {
    process.stderr.write(`state-backup-migrate: ${maskDigits(row.source)}: ${maskDigits(row.reason)}\n`);
  }
  for (const listing of result.listings) {
    process.stdout.write(`ls ${displayPath(listing.dir)}:\n${listing.text}\n`);
  }
  process.stdout.write(
    "the live queue.json, charter.md and notes.md were not candidates; a rename deletes no byte.\n",
  );
} else {
  process.stdout.write(
    `state-backup-migrate: dry run on ${displayPath(result.stateDir)} - ` +
      `${result.moves.length} file(s) would move into backups/, nothing written\n`,
  );
  for (const move of result.moves) {
    process.stdout.write(
      `would move ${maskDigits(path.basename(move.source))} -> backups/${move.name} (${move.bytes} bytes)\n`,
    );
  }
  for (const row of result.skipped) {
    process.stderr.write(`state-backup-migrate: ${maskDigits(row.path)}: ${maskDigits(row.reason)}\n`);
  }
  for (const row of result.projected) {
    const names = row.names;
    const unsafe = names.filter((name) => LONG_DIGIT_RUN.test(name));
    process.stdout.write(
      `ls ${displayPath(row.dir)} (projected):\n${names.join("\n")}\n`,
    );
    if (unsafe.length) {
      process.stderr.write(`state-backup-migrate: ${row.dir} would still hold ${unsafe.length} long digit run(s)\n`);
    }
  }
  process.stdout.write(
    result.moves.length
      ? "nothing was moved. Run the same command with --apply to rename these files.\n"
      : "nothing to migrate: no *.bak-<13 digits> file exists here.\n",
  );
}

process.exit(result.failed && result.failed.length ? 1 : 0);
