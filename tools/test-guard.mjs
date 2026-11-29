#!/usr/bin/env node
// npm test - the gate that REFUSES the full suite unless the row asked for it.
//
// WHY A REFUSAL, NOT A WARNING. Every test file is one `node` process (497 of them on this checkout) and the suite
// is minutes of a turn's clock; tools/test-batches.mjs records a run that stalled at 91 results with its log frozen
// for 17 minutes and a turn that lost 103 minutes to the wait. The gate a worker actually needs is the tests its
// diff reaches (`npm run test:changed`) plus the row's own `verify:<surface>`, and the whole suite is a landing's
// business, not a habit. An exit code is what makes that a gate instead of a suggestion.
//
// THE SHAPE:
//
//   npm test                        refused: names the five gates a turn may run, exits 1
//   WTGUI_FULL_SUITE=1 npm test     runs `npm run test:full`, the real suite, once
//   npm run test:full               the same thing, for a row that asks for the full suite by name
//
// The suite itself lives once, in package.json's test:full, and the reaper is its first step: this file delegates
// to that script rather than repeating the runner command, so the two cannot drift. The refusal names every gate
// because a command nobody is told about is a command nobody runs, and it prints no version, no git read and no
// process probe: the refusal path is the message and the exit code, nothing else.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const FULL_ENV = "WTGUI_FULL_SUITE";

// The paragraph a refused `npm test` prints. One line per gate, so a reader can scroll it and a shell can grep it.
export const REFUSAL = [
  "npm test refused: the full suite is not a turn's gate here.",
  "",
  "  npm run test:changed     the tests whose text or imports reach this tree's diff",
  "  npm run test:fast        the same set under its short name",
  "  npm run test:batch1      one quarter of the suite, bounded (batches 1 to 4)",
  "  npm run test:batch2",
  "  npm run test:batch3",
  "  npm run test:batch4      npm run test:batches runs all four in order",
  "",
  "Plus the row's own `verify:<surface>` gate. The whole suite is `npm run test:full`, and it runs only when the",
  "row asks for it: `WTGUI_FULL_SUITE=1 npm test` is the same run for a shell that only knows npm test.",
].join("\n");

// `1` is the one value that opts in: an empty string, `0` and `true` all refuse, because a variable somebody
// exported to mean "yes, but not like that" is not an instruction to spend a turn's clock.
export function shouldRunFull(env = process.env) {
  return String(env[FULL_ENV] ?? "").trim() === "1";
}

// The command that runs the suite, taken from package.json's test:full rather than restated here. Under npm the
// CLI's own entry point is in npm_execpath (spawning `npm` from node needs a shell on Windows, which is how a
// quoted path mangles); outside npm the fallback is the platform's npm command.
export function fullStep(env = process.env, platform = process.platform) {
  const cli = String(env.npm_execpath || "").trim();
  if (cli) return { cmd: process.execPath, args: [cli, "run", "test:full"], shell: false };
  if (platform === "win32") return { cmd: "npm run test:full", args: [], shell: true };
  return { cmd: "npm", args: ["run", "test:full"], shell: false };
}

export function main(env = process.env, platform = process.platform) {
  if (!shouldRunFull(env)) {
    console.error(REFUSAL);
    return 1;
  }
  const step = fullStep(env, platform);
  const res = spawnSync(step.cmd, step.args, { cwd: ROOT, stdio: "inherit", shell: step.shell });
  return res.status ?? 1;
}

// An import (a test) must not run the gate; only the command line does.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exit(main());
}
