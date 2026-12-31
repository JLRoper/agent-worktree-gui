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
//
// MERGED IS NOT THE LANDING (queue row 1753), one night later. A worker passed its ROW id where a PR number goes, the
// number resolved to another branch's pull request that was already merged, and both the tool and this route said
// MERGED. So the read-back is no longer enough on its own: the route watches the tool's own output for the two lines
// that make a landing - its merge announcement and the lineage proof behind it (`the merge carries this branch`) - and
// it will not print "landed" for a merge it cannot see carrying the branch. A pull request the tool reports as already
// MERGED before the call is answered as a run that merged nothing, which is what it is.

import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ghRunner, ghView, parseArgs } from "./land-pr.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL = path.join(HERE, "land-pr.mjs");

// THE TWO LINES A LANDING LEAVES, named once here because the tool's output is the only proof this route can carry
// across the process boundary. The merge announcement says this run merged; the lineage proof says the commit that
// landed contains this branch. Neither is inferred from an exit code, and both are printed by tools/land-pr.mjs.
export const MERGED_LINE = "land-pr: merged - PR #";
export const CARRY_LINE = "land-pr: the merge carries this branch - ";

const short = (oid) => String(oid || "").slice(0, 7);

// The verdict, as a decision over facts, so the failure shape is pinned without a repository or a network. `pr` is
// what the read-back returned (see readPullRequest in land-pr.mjs); `readError` is why there was no read at all;
// `merged` and `carry` are whether the tool's own output carried each of the two lines above.
export function npmRouteVerdict({
  toolExit = 0,
  toolSaid = 0,
  judge = false,
  help = false,
  pr = null,
  readError = null,
  merged = false,
  carry = false,
} = {}) {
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
  // A PULL REQUEST MERGED BEFORE THE RUN IS A RE-RUN, NOT A LANDING. The tool says so in its own words and exits 0 when
  // the steps it owed are in place; this route must not turn that into "the npm route landed".
  if (!merged) {
    return {
      code: 0,
      line:
        `land-pr: the npm route merged nothing - PR #${pr.number} was already MERGED${at} before this call; ` +
        "the tool's own lines above say which steps it finished, and no landing is claimed here",
    };
  }
  // MERGED IS NOT THE LANDING: without the tool's lineage proof, a MERGED read on a number is exactly the shape row
  // 1753 was filed for, and it is refused in words rather than echoed as success.
  if (!carry) {
    return {
      code: 1,
      line:
        `land-pr: the tool announced a merge, but its output carries no lineage proof - PR #${pr.number} reads MERGED${at}, ` +
        "and a MERGED state is not a landing; push the branch and open a new PR, or run node tools/land-pr.mjs " +
        `${pr.number} in the tree that owns it to see what it refuses`,
    };
  }
  return { code: 0, line: `land-pr: the npm route landed - PR #${pr.number} is MERGED${at}, and the merge carries this branch (the tool's lineage proof)` };
}

// Run the tool as a child and forward every byte of it. A pipe with a listener on each stream (rather than
// `stdio: "inherit"`) is what lets this command know whether the run said anything at all - the silence above is
// not a guess - and forwarding each chunk as it arrives keeps the output live and in order for the reader.
//
// IT ALSO WATCHES FOR THE TWO LINES THAT MAKE A LANDING (queue row 1753). A line can be split across two chunks, so
// the last few characters of the previous chunk are kept and each chunk is searched with them in front: a matcher
// that read chunks alone would miss the proof it is here to require. The window is bounded and the scan is one
// `includes` per chunk, so a landing that prints a megabyte costs nothing.
const WATCH_TAIL = 120;

// The watcher itself, exported so the split-line case is pinned without a pipe: a proof split across two chunks is the
// one way this reading can silently fail, and a test that has to race a process to prove it proves nothing.
export function lineWatcher() {
  let tail = "";
  const seen = { merged: false, carry: false };
  return {
    watch(chunk) {
      const text = `${tail}${String(chunk)}`;
      if (text.includes(MERGED_LINE)) seen.merged = true;
      if (text.includes(CARRY_LINE)) seen.carry = true;
      tail = text.slice(-WATCH_TAIL);
      return { ...seen };
    },
    seen: () => ({ ...seen }),
  };
}

export function runTool(argv, { onSpawn } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [TOOL, ...argv], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    let said = 0;
    const lines = lineWatcher();
    child.stdout.on("data", (d) => {
      said += d.length;
      lines.watch(d.toString("utf8"));
      process.stdout.write(d);
    });
    child.stderr.on("data", (d) => {
      said += d.length;
      lines.watch(d.toString("utf8"));
      process.stderr.write(d);
    });
    if (onSpawn) onSpawn(child);
    child.on("error", (e) => resolve({ code: 1, said, ...lines.seen(), error: e && e.message ? e.message : String(e) }));
    child.on("close", (code) => resolve({ code: code == null ? 1 : code, said, ...lines.seen() }));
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
  const facts = {
    toolExit: ran.error ? 1 : ran.code,
    toolSaid: ran.said,
    judge: Boolean(opt.check),
    help: Boolean(opt.help),
    // WHAT THE TOOL ITSELF SAID IT DID (queue row 1753): its merge announcement, and the lineage proof behind it. Both
    // are read off the output it just printed, never inferred from an exit code.
    merged: Boolean(ran.merged),
    carry: Boolean(ran.carry),
  };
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
