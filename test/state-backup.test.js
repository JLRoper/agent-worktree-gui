// The backup name and the migration that repairs the old ones.
//
// Two claims, both measured from the filesystem rather than from a constant:
//
//   1. after a backup, a plain listing of the state directory holds no run of thirteen digits: the backup sits in
//      `backups/` under a short sortable stamp, and the live file is where it was;
//   2. the migration renames every `*.bak-<13 digits>` file to that shape, keeps every byte, never touches the live
//      `queue.json`, `charter.md` or `notes.md`, prints the new listing, and a second apply changes nothing.
//
// The old names are BUILT from two pieces (`${1794347796}${453}`) instead of written as one numeral, so this file
// never carries the shape it exists to remove. An assertion message names a count, never a source path.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  BACKUP_DIR_NAME,
  backupFile,
  migrateEpochBackups,
  planEpochMigration,
  plainListing,
  stampFor,
} from "../lib/state-backup.js";

const BACKUP_TOOL = fileURLToPath(new URL("../tools/state-backup.mjs", import.meta.url));
const MIGRATE_TOOL = fileURLToPath(new URL("../tools/state-backup-migrate.mjs", import.meta.url));
const THIRTEEN = /[0-9]{13}/;
const ELEVEN = /[0-9]{11,}/;

// Thirteen digits, in two pieces: the file this test writes has the measured shape, the source does not.
const EPOCH_A = `${1794347796}${453}`;
const EPOCH_B = `${1794347864}${491}`;

const sandbox = (prefix) => mkdtempSync(path.join(os.tmpdir(), `wtgui-${prefix}-`));

const sweep = (dir) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* a Windows handle from the ls spawn; the OS temp is throwaway */
  }
};

// Every path and every byte under a root, so "a second apply changed nothing" is a comparison of content.
function snapshot(root) {
  const out = {};
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        out[`${rel}/`] = "dir";
        walk(full);
      } else {
        out[rel] = readFileSync(full).toString("base64");
      }
    }
  };
  walk(root);
  return out;
}

test("a backup lands under backups/ with a short stamp and the directory listing has no long digit run", () => {
  const dir = sandbox("state-backup");
  try {
    const live = path.join(dir, "queue.json");
    writeFileSync(live, '{"rows":["one","two"]}\n');

    const first = backupFile({ file: live, stamp: "20261202-0815" });
    assert.equal(first.destination, path.join(dir, BACKUP_DIR_NAME, "queue.json.20261202-0815"));
    assert.equal(readFileSync(first.destination, "utf8"), readFileSync(live, "utf8"), "the copy is the live bytes");
    assert.equal(readFileSync(live, "utf8"), '{"rows":["one","two"]}\n', "the live file was not moved");
    assert.deepEqual(plainListing(dir), [BACKUP_DIR_NAME, "queue.json"], "a plain listing shows the live file and backups");
    assert.equal(THIRTEEN.test(plainListing(dir).join(" ")), false, "no thirteen digit run in the state directory");

    const second = backupFile({ file: live, stamp: "20261202-0815" });
    assert.equal(path.basename(second.destination), "queue.json.20261202-0815-2", "a second backup in the minute takes -2");
    assert.deepEqual(plainListing(path.join(dir, BACKUP_DIR_NAME)), [
      "queue.json.20261202-0815",
      "queue.json.20261202-0815-2",
    ]);
    for (const name of plainListing(path.join(dir, BACKUP_DIR_NAME))) assert.equal(ELEVEN.test(name), false, name);
  } finally {
    sweep(dir);
  }
});

test("the backup tool's own output carries no long digit run", () => {
  const dir = sandbox("state-backup-cli");
  try {
    const live = path.join(dir, "notes.md");
    writeFileSync(live, "# notes\n");
    const run = spawnSync(process.execPath, [BACKUP_TOOL, live, "--stamp", "20261202-0815"], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /wrote .*backups\/notes\.md\.20261202-0815/);
    assert.match(run.stdout, /ls /, "the tool prints the directory listing as its proof");
    assert.equal(ELEVEN.test(run.stdout + run.stderr), false, "the tool's output never prints a long digit run");
    assert.ok(existsSync(path.join(dir, BACKUP_DIR_NAME, "notes.md.20261202-0815")));
  } finally {
    sweep(dir);
  }
});

test("a source whose own name carries a long digit run is refused, and nothing is written", () => {
  const dir = sandbox("state-backup-refuse");
  try {
    const dirty = path.join(dir, `queue.json.bak-${EPOCH_A}`);
    writeFileSync(dirty, "{}");
    assert.throws(() => backupFile({ file: dirty, stamp: "20261202-0815" }), /eleven or more digits/);
    assert.equal(existsSync(path.join(dir, BACKUP_DIR_NAME)), false, "the refusal wrote no backups directory");
    assert.ok(existsSync(dirty), "the source is still there");
  } finally {
    sweep(dir);
  }
});

test("the migration renames every epoch name, keeps every byte, and a second apply changes nothing", () => {
  const root = sandbox("state-migrate");
  const seat = path.join(root, "assistants", "assistant-2");
  const other = path.join(root, "assistants", "assistant-1");
  try {
    mkdirSync(seat, { recursive: true });
    mkdirSync(other, { recursive: true });
    const live = {
      "queue.json": '{"live":true}\n',
      "charter.md": "# charter\n",
      "notes.md": "# notes\n",
    };
    for (const [name, body] of Object.entries(live)) writeFileSync(path.join(seat, name), body);
    writeFileSync(path.join(root, "projects.json"), '{"projects":[]}\n');
    const bodies = ["the first backup body\n", "the second backup body\n"];
    writeFileSync(path.join(seat, `queue.json.bak-${EPOCH_A}`), bodies[0]);
    writeFileSync(path.join(seat, `queue.json.bak-${EPOCH_B}`), bodies[1]);
    // A human-named backup is not the defect and must survive as it is.
    writeFileSync(path.join(other, "queue.json.bak-rung4"), "rung four\n");

    const plan = planEpochMigration({ stateDir: root });
    assert.equal(plan.moves.length, 2, "two epoch names are planned");
    assert.equal(plan.skipped.length, 0);
    for (const move of plan.moves) {
      assert.match(move.name, /^queue\.json\.[0-9]{8}-[0-9]{4}$/);
      assert.equal(ELEVEN.test(move.name), false, move.name);
    }

    const dry = migrateEpochBackups({ stateDir: root });
    assert.equal(dry.done.length, 0, "a dry run writes no rename");
    assert.equal(existsSync(path.join(seat, BACKUP_DIR_NAME)), false, "a dry run does not create backups/");
    assert.ok(existsSync(path.join(seat, `queue.json.bak-${EPOCH_A}`)), "the source is still there after a dry run");

    const applied = migrateEpochBackups({ stateDir: root, apply: true });
    assert.equal(applied.done.length, 2);
    assert.equal(applied.failed.length, 0, applied.failed.map((row) => row.reason).join("; "));
    assert.equal(applied.listings.length, 1, "one directory was touched");
    assert.deepEqual(applied.listings[0].names, [BACKUP_DIR_NAME, "charter.md", "notes.md", "queue.json"]);
    assert.equal(THIRTEEN.test(applied.listings[0].text), false, "the printed listing has no thirteen digit run");

    const backupDir = path.join(seat, BACKUP_DIR_NAME);
    const kept = readdirSync(backupDir).sort();
    assert.equal(kept.length, 2);
    assert.deepEqual(kept.map((name) => readFileSync(path.join(backupDir, name), "utf8")).sort(), [...bodies].sort());
    for (const name of kept) assert.equal(ELEVEN.test(name), false, name);

    for (const [name, body] of Object.entries(live)) {
      assert.equal(readFileSync(path.join(seat, name), "utf8"), body, `${name} was not touched`);
    }
    assert.ok(existsSync(path.join(other, "queue.json.bak-rung4")), "a human-named backup is left alone");
    assert.equal(existsSync(path.join(seat, `queue.json.bak-${EPOCH_A}`)), false, "the old name is gone");

    for (const name of Object.keys(snapshot(root))) assert.equal(THIRTEEN.test(path.basename(name)), false, name);

    const before = snapshot(root);
    const again = migrateEpochBackups({ stateDir: root, apply: true });
    assert.equal(again.moves.length, 0, "no epoch name is left to plan");
    assert.equal(again.done.length, 0);
    assert.deepEqual(snapshot(root), before, "the second apply changed nothing");
  } finally {
    sweep(root);
  }
});

test("the migration's CLI prints a masked plan, then the plain listing after an apply", () => {
  const root = sandbox("state-migrate-cli");
  const seat = path.join(root, "assistants", "assistant-2");
  try {
    mkdirSync(seat, { recursive: true });
    writeFileSync(path.join(seat, "queue.json"), '{"live":true}\n');
    writeFileSync(path.join(seat, `queue.json.bak-${EPOCH_A}`), "backup body\n");

    const dry = spawnSync(process.execPath, [MIGRATE_TOOL, "--state-dir", root], { encoding: "utf8" });
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /dry run/);
    assert.match(dry.stdout, /<digits>/, "the old name is masked in the report");
    assert.equal(ELEVEN.test(dry.stdout + dry.stderr), false, "a dry run's report never reprints the long run");
    assert.equal(existsSync(path.join(seat, BACKUP_DIR_NAME)), false);

    const applied = spawnSync(process.execPath, [MIGRATE_TOOL, "--state-dir", root, "--apply"], { encoding: "utf8" });
    assert.equal(applied.status, 0, applied.stderr);
    assert.match(applied.stdout, /1 file\(s\) moved/);
    assert.match(applied.stdout, new RegExp(`ls .*\n${BACKUP_DIR_NAME}\n`), "the new listing is printed after the apply");
    assert.equal(ELEVEN.test(applied.stdout + applied.stderr), false, "an apply's report never reprints the long run");

    const again = spawnSync(process.execPath, [MIGRATE_TOOL, "--state-dir", root, "--apply"], { encoding: "utf8" });
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /0 file\(s\) moved/, "a second apply is a no-op");
  } finally {
    sweep(root);
  }
});

test("the stamp is UTC to the minute and refuses anything else", () => {
  assert.equal(stampFor(new Date(Date.UTC(2026, 11, 2, 8, 15))), "20261202-0815");
  const dir = sandbox("state-backup-stamp");
  try {
    const live = path.join(dir, "queue.json");
    writeFileSync(live, "{}");
    assert.throws(() => backupFile({ file: live, stamp: "20261202-08150" }), /YYYYMMDD-HHMM/);
    assert.throws(() => backupFile({ file: live, stamp: "0815-20261202" }), /YYYYMMDD-HHMM/);
    assert.equal(existsSync(path.join(dir, BACKUP_DIR_NAME)), false);
  } finally {
    sweep(dir);
  }
});

test("a backup's mtime is the live file's, not the copy's", () => {
  const dir = sandbox("state-backup-mtime");
  try {
    const live = path.join(dir, "charter.md");
    writeFileSync(live, "# charter\n");
    const before = statSync(live).mtimeMs;
    const done = backupFile({ file: live, stamp: "20261202-0815" });
    const copied = statSync(done.destination).mtimeMs;
    assert.ok(Math.abs(copied - before) < 2000, "the copy keeps the live file's mtime");
  } finally {
    sweep(dir);
  }
});
