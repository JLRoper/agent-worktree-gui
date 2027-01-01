#!/usr/bin/env node
// tools/sync-panel-watchdog.mjs - deploy the panel watchdog, and prove what was deployed.
//
// WHY THIS FILE EXISTS (row 1572). The scheduled task AgentWorktreeGui_PanelWatchdog runs
// %USERPROFILE%\.wag\panel-watchdog-launch.py, which starts pwsh 7 against
// %USERPROFILE%\.wag\panel-watchdog.ps1. Those two deployed files are what the machine actually
// runs, and until now they were a HAND COPY: PR #1648 landed a tick check in tools/panel-watchdog.ps1
// and the host went on running a Nov 28 socket check (1445 bytes, no TickWindowSeconds) for three
// versions, exiting 0 every five minutes and logging nothing. A landing that never reaches the
// deployed copy is a fix that reads as landed and changes nothing.
//
// So the deployment is a command, not a memory: this tool copies the files the repo owns to the
// folder the task reads, and it hashes the bytes BEFORE the write and the bytes it reads BACK after
// it. --check is the same comparison with nothing written, so "is the host current?" is one command
// with an exit code rather than a diff a reader has to eyeball.
//
// It is not a second copy: the repo files are the source, %USERPROFILE%\.wag is the installed
// location, and there is no other place any of them lives.
//
// THE SET SPEAKS ONE PROTOCOL (row 1801, extended by row 1809). The launcher reads the check's
// PANEL-WATCHDOG-FIRST-GET marker to say whether a killed pass hung in pwsh's startup or in a request,
// and reads its own exit code 3 as "the check did not run". A deployed set split across versions would
// answer the wrong question - an old check prints no marker, so every kill would read as a startup
// hang - so this tool verifies the set AFTER writing it, not only the files one at a time. The check is
// also required never to exit 3 itself: 3 means the check did not run, and a check that returned it
// would be answering for a launcher. And the launcher is required to name the notifier and to run its
// `pass` verb, with the notifier carrying the staleness rule: a host running an older launcher would
// record nothing while this check read green, which is the silent board row 1809 was filed about.
//
//   node tools/sync-panel-watchdog.mjs                 deploy every file and verify the hashes and the set
//   node tools/sync-panel-watchdog.mjs --check         say whether the deployed set is current (exit 1 if not)
//   node tools/sync-panel-watchdog.mjs --dry-run       say what a deploy would do, write nothing
//   node tools/sync-panel-watchdog.mjs --dest <dir>    deploy to another folder (the deploy test)
//
// Exit: 0 the deployed set matches the repo (or was made to) and speaks one protocol, 1 a file is
// stale, missing, or did not read back as the bytes that were written, or the set disagrees, 2 a
// usage error.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The files the task's action reaches: the launcher is what the task starts, the script is what
// the launcher runs, and the notifier is what the launcher runs AFTER the check (row 1809) to record
// the pass and judge the record. None of them is a third copy of another: each is named by the one
// above it, and a file here that nothing runs would be a copy nobody runs - so the list stays exact.
export const DEPLOYED = ["panel-watchdog-launch.py", "panel-watchdog.ps1", "panel-watchdog-notify.mjs"];

const USAGE = `sync-panel-watchdog - deploy the panel watchdog the scheduled task runs

  node tools/sync-panel-watchdog.mjs                 deploy both files and verify the hashes
  node tools/sync-panel-watchdog.mjs --check         say whether the deployed pair is current
  node tools/sync-panel-watchdog.mjs --dry-run       say what a deploy would do, write nothing
  node tools/sync-panel-watchdog.mjs --dest <dir>    deploy to another folder

Default target: %USERPROFILE%\\.wag (agent-worktree-gui / panel-watchdog-launch.py and
panel-watchdog.ps1). Exit 0 current, 1 stale or failed, 2 a usage error.`;

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

// "a18d2491" is enough to tell two files apart in a line a reader scans; the full hash is printed
// on the failure lines, which are the ones a reader may have to paste somewhere.
const short = (hash) => hash.slice(0, 8);

export function parseArgs(argv) {
  const options = { check: false, dryRun: false, dest: path.join(os.homedir(), ".wag"), help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--check") options.check = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--dest") {
      const value = argv[index + 1];
      if (!value) return { error: "--dest needs a folder" };
      options.dest = path.resolve(value);
      index += 1;
    } else if (arg === "--help" || arg === "-h") options.help = true;
    else return { error: `unknown argument ${arg}` };
  }
  return { options };
}

// One file's verdict, as data, so the deploy test pins the decision rather than the prose.
export function judge(source, deployed) {
  if (deployed === null) return { state: "missing" };
  if (deployed.equals(source)) return { state: "current" };
  return { state: "stale" };
}

// THE PROTOCOL THE DEPLOYED FILES HAVE TO AGREE ON (row 1801, extended by row 1809). Facts read out of
// the bytes the task will actually run:
//   · the check prints the first-GET marker the launcher parses (no marker: every kill reads as a
//     startup hang, which is a wrong sentence rather than a missing one);
//   · the launcher's did-not-run code is 3 (the number lib/watchdog-result.js reads as its own
//     outcome, and the number the alert quotes);
//   · the check never returns 3 itself (3 means the check did not run, so it cannot be the check's);
//   · the launcher runs the notifier with the `pass` verb (no notifier: no record, so the out-of-band
//     surface row 1809 asked for is not installed however green this check reads);
//   · the notifier names the record it writes and carries the staleness rule (a notifier without the
//     rule is a file that only ever writes, which is the log this row exists to replace).
// Answers null when the trio agrees, else the sentence naming what does not.
export function protocolProblem(files) {
  const launcher = String(files?.["panel-watchdog-launch.py"] || "");
  const check = String(files?.["panel-watchdog.ps1"] || "");
  const notifier = String(files?.["panel-watchdog-notify.mjs"] || "");
  if (!launcher.includes("PANEL-WATCHDOG-FIRST-GET")) {
    return "the deployed launcher does not parse the PANEL-WATCHDOG-FIRST-GET marker";
  }
  if (!check.includes("PANEL-WATCHDOG-FIRST-GET at=")) {
    return "the deployed check does not print the PANEL-WATCHDOG-FIRST-GET marker the launcher reads";
  }
  if (!/^DID_NOT_RUN = 3$/m.test(launcher)) {
    return "the deployed launcher does not use 3 as its did-not-run code";
  }
  if (/\bexit\s+3\b/i.test(check)) {
    return "the deployed check exits 3, which is the launcher's did-not-run code and not the check's to return";
  }
  if (!notifier) {
    return "panel-watchdog-notify.mjs is not deployed, so no pass is ever recorded and no alarm can be raised";
  }
  if (!launcher.includes("panel-watchdog-notify.mjs")) {
    return "the deployed launcher does not name the notifier, so the record is never written";
  }
  if (!launcher.includes('"pass"')) {
    return "the deployed launcher does not run the notifier's pass verb, so no pass is recorded";
  }
  if (!notifier.includes("STATUS_FILE_NAME")) {
    return "the deployed notifier does not name the status record it writes";
  }
  if (!notifier.includes("function staleAfterMs")) {
    return "the deployed notifier carries no staleness rule, so a record that stops being written would never raise";
  }
  return null;
}

function readOrNull(file) {
  return existsSync(file) ? readFileSync(file) : null;
}

export function run(argv) {
  const parsed = parseArgs(argv);
  if (parsed.error) {
    process.stderr.write(`sync-panel-watchdog: ${parsed.error}\n${USAGE}\n`);
    return 2;
  }
  const { options } = parsed;
  if (options.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }

  let version = "";
  try {
    version = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")).version || "";
  } catch {
    // A version is for the reader's context, never for the decision.
  }

  process.stdout.write(
    `sync-panel-watchdog ${version ? `${version} ` : ""}${options.check ? "check" : options.dryRun ? "dry run" : "deploy"}` +
      ` -> ${options.dest}\n`,
  );

  let failures = 0;
  for (const name of DEPLOYED) {
    const sourcePath = path.join(ROOT, "tools", name);
    const targetPath = path.join(options.dest, name);
    const source = readFileSync(sourcePath);
    const sourceHash = sha256(source);
    const deployed = readOrNull(targetPath);
    const verdict = judge(source, deployed);
    const head = `${name.padEnd(28)} sha256 ${short(sourceHash)} ${String(source.length).padStart(6)} bytes`;

    if (verdict.state === "current") {
      process.stdout.write(`current  ${head}  ${targetPath}\n`);
      continue;
    }

    if (verdict.state === "stale") {
      const deployedHash = sha256(deployed);
      process.stdout.write(
        `STALE    ${name}  deployed sha256 ${short(deployedHash)} ${String(deployed.length).padStart(6)} bytes,` +
          ` repo sha256 ${short(sourceHash)} ${String(source.length).padStart(6)} bytes  ${targetPath}\n`,
      );
    } else {
      process.stdout.write(`MISSING  ${name}  ${targetPath}\n`);
    }

    if (options.check) {
      failures += 1;
      continue;
    }
    if (options.dryRun) {
      process.stdout.write(`         would write ${source.length} bytes to ${targetPath}\n`);
      continue;
    }

    mkdirSync(options.dest, { recursive: true });
    writeFileSync(targetPath, source);
    const written = readFileSync(targetPath);
    if (sha256(written) !== sourceHash) {
      process.stdout.write(
        `FAIL     ${name}  wrote sha256 ${short(sourceHash)} but read back ${short(sha256(written))};` +
          " the deployed copy is not the repo's\n",
      );
      failures += 1;
      continue;
    }
    process.stdout.write(`written  ${head}  ${targetPath}  read back, hash matches\n`);
  }

  // THE PAIR, AFTER THE FILES (row 1801): see protocolProblem above. Read from what is deployed, and
  // only when both files are there, so a dry run against an empty folder says nothing it cannot know.
  const installed = {};
  for (const name of DEPLOYED) {
    const targetPath = path.join(options.dest, name);
    if (existsSync(targetPath)) installed[name] = readFileSync(targetPath, "utf8");
  }
  if (DEPLOYED.every((name) => typeof installed[name] === "string") && !options.dryRun) {
    const problem = protocolProblem(installed);
    if (problem) {
      process.stdout.write(`FAIL     the deployed set disagrees: ${problem}; deploy all three files from one commit\n`);
      failures += 1;
    } else {
      process.stdout.write(
        "pair     one protocol: the check prints the first-GET marker, the launcher parses it, 3 is the launcher's did-not-run code, and the notifier records and judges every pass\n",
      );
    }
  }

  if (failures > 0) {
    process.stdout.write(
      options.check
        ? `watchdog: ${failures} of ${DEPLOYED.length} deployed files are not the repo's; run node tools/sync-panel-watchdog.mjs\n`
        : `watchdog: ${failures} of ${DEPLOYED.length} files did not deploy cleanly\n`,
    );
    return 1;
  }
  process.stdout.write(
    `watchdog: ${DEPLOYED.length} of ${DEPLOYED.length} deployed files are the repo's; the task runs ${path.join(options.dest, "panel-watchdog-launch.py")}\n`,
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
