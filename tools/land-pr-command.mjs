#!/usr/bin/env node
// tools/land-pr-command.mjs - the npm route to a landing, with a verdict of its own.
//
// WHY THIS FILE EXISTS (row 1082). `npm run land:pr` used to be nothing but `node tools/land-pr.mjs`, so the npm
// route's answer was the tool's answer and nothing more. A run whose work was lost BEFORE the tool's own main() -
// an entry guard that did not match the path it was started by, a module that exited without a word - printed
// nothing, merged nothing and exited 0, and both the reader and the worker read that as a successful no-op. That is
// the shape row 1080 hit: `npm run land:pr -- 1374` said nothing and landed nothing, and the same PR landed at
// once when the tool was run by hand. The argument was never the problem: `npm run land:pr -- 1374` hands `1374`
// to node intact on npm 11.16.0 and npm 12.2.2, with or without the `--`, and an earlier `npm run land:pr` landed
// PR 1372 normally. What the npm route lacked was a way to be WRONG OUT LOUD.
//
// So this command runs the tool with its output FORWARDED line by line (npm cannot buffer it into nothing, and the
// reader sees it live), then READS THE PULL REQUEST BACK with gh and decides on the STATE, never on the child's
// exit code alone:
//
//   - the PR reads MERGED and the tool exited 0    -> exit 0, saying what landed and at which commit
//   - the tool exited non-zero                     -> exit its code; its own line named the reason, and when it
//                                                     said nothing at all this route says THAT, by name
//   - the tool exited 0 and the PR is not MERGED   -> exit 1, naming the PR, the state it reads, and the fact
//                                                     that nothing was landed
//   - `--check` (a judge-only route)               -> the tool's own code, saying in words that nothing merged
//   - `--help`                                     -> the tool's own code, nothing read back
//
// The third rule is the one this row is about: a route that exits 0 after a landing command must be a route that
// landed the PR, or it is a route that says why it did not.

import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ghRunner, ghView, parseArgs } from "./land-pr.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "land-pr.mjs");

const short = (oid) => String(oid || "").slice(0, 7);

// The verdict, as a decision over facts, so the failure shape is pinned without a repository or a network. `pr` is
// what the read-back returned (see readPullRequest in land-pr.mjs); `readError` is why there was no read at all.
export function npmRouteVerdict({ toolExit = 0, toolSaid = 0, judge = false, help = false, pr = null, readError = null } = {}) {
  if (help) return { code: toolExit, line: null };
  if (readError) {
    // A tool that already named its own refusal does not need this route to repeat it; a tool that exited 0 has
    // said nothing that forbids success, which is exactly the reading this command must not allow.
    if (toolExit !== 0 && toolSaid > 0) return { code: toolExit, line: null };
    return {
      code: 1,
      line:
        `land-pr: the pull request could not be read back - ${readError}; ` +
        "nothing is known about what this run landed, so the npm route will not report success",
    };
  }
  if (judge) {
    const state = pr ? `PR #${pr.number} reads ${pr.state || "unknown"}` : "no pull request was read";
    return { code: toolExit, line: `land-pr: --check judges only - ${state}, and this route merged nothing` };
  }
  if (toolExit !== 0) {
    // The tool already said why on its own line. Silence is the one answer that cannot be left to the exit code.
    return {
      code: toolExit,
      line:
        toolSaid === 0
          ? `land-pr: the landing exited ${toolExit} and printed nothing - nothing was landed, and there is no reason in the output to act on`
          : null,
    };
  }
  if (!pr) {
    return { code: 1, line: "land-pr: the landing exited 0 but no pull request could be read back - refusing to report a landing" };
  }
  if (!pr.merged) {
    return {
      code: 1,
      line:
        `land-pr: the landing exited 0, but PR #${pr.number} reads ${pr.state || "unknown"}, not MERGED - ` +
        `nothing was landed, so this route refuses to report success; run node tools/land-pr.mjs ${pr.number} to see what it refused`,
    };
  }
  const at = pr.mergeCommit ? ` at ${short(pr.mergeCommit)}` : "";
  return { code: 0, line: `land-pr: the npm route landed - PR #${pr.number} is MERGED${at}` };
}

// Run the tool as a child and forward every byte of it. A pipe with a listener on each stream (rather than
// `stdio: "inherit"`) is what lets this command know whether the run said anything at all - the silence above is
// not a guess - and forwarding each chunk as it arrives keeps the output live and in order for the reader.
export function runTool(argv, { onSpawn } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TOOL, ...argv], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    let said = 0;
    child.stdout.on("data", (d) => {
      said += d.length;
      process.stdout.write(d);
    });
    child.stderr.on("data", (d) => {
      said += d.length;
      process.stderr.write(d);
    });
    if (onSpawn) onSpawn(child);
    child.on("error", (e) => resolve({ code: 1, said, error: e && e.message ? e.message : String(e) }));
    child.on("close", (code) => resolve({ code: code == null ? 1 : code, said }));
  });
}

async function runCli(argv) {
  let opt;
  try {
    opt = parseArgs(argv);
  } catch (e) {
    console.error(`land-pr: ${e.message}`);
    process.exitCode = 2;
    return;
  }
  const ran = await runTool(argv);
  const facts = { toolExit: ran.error ? 1 : ran.code, toolSaid: ran.said, judge: Boolean(opt.check), help: Boolean(opt.help) };
  if (ran.error) {
    console.error(`land-pr: the landing could not be started - ${ran.error}; nothing was landed`);
  }
  if (!facts.help) {
    try {
      facts.pr = ghView(ghRunner(opt), opt.pr);
    } catch (e) {
      facts.readError = String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error");
    }
  }
  const verdict = npmRouteVerdict(facts);
  if (verdict.line) {
    if (verdict.code === 0) console.log(verdict.line);
    else console.error(verdict.line);
  }
  process.exitCode = verdict.code;
}

// The same entry-point test every tool here uses, made honest on Windows: the path this run was started by and the
// path of this file are compared as REAL paths, case-insensitively where the filesystem is. A string compare
// (path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) is what let a landing start, match nothing,
// print nothing and exit 0 - the silent no-op this command exists to make impossible.
export function invokedAsScript(argv1 = process.argv[1]) {
  if (!argv1) return false;
  const real = (p) => {
    let at = p;
    try {
      at = realpathSync.native(p);
    } catch {
      // A path that is not on disk cannot be this file, and falling back to the path as given keeps the answer
      // about identity rather than about existence.
    }
    return process.platform === "win32" ? at.toLowerCase() : at;
  };
  return real(path.resolve(argv1)) === real(fileURLToPath(import.meta.url));
}

if (invokedAsScript()) {
  runCli(process.argv.slice(2));
}
