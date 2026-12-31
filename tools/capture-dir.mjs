#!/usr/bin/env node
// tools/capture-dir.mjs - where a capture tool puts its screenshots. ONE authority, so a gate pass cannot dirty a
// tracked tree (queue row 1751).
//
// THE DEFECT THIS REPLACES. A capture tool resolved its output from its own file - the shape was
// `const SHOT_DIR = path.join(TREE, "docs", "reports", "assets", "clarify-reask")` - so running the gate wrote a PNG
// into a TRACKED directory and the checkout read dirty afterwards. No ignore rule can silence that: git ignore rules
// do not apply to tracked files, so a repo .gitignore, a machine-wide ignore and .git/info/exclude all fail on
// exactly that file. Measured before this module existed: a full run of tools/verify-clarify-reask.mjs rewrote
// docs/reports/assets/clarify-reask/popup-with-reask.png, which is tracked, and `git status --short` then named it.
//
// THE RULE, and the two modes:
//
//   node tools/verify-x.mjs               # the SANDBOX: <tree>/.captures/<topic>/, which .gitignore names
//   node tools/verify-x.mjs --shot        # the DELIBERATE PUBLISH: the tracked path the tool used to write
//   node tools/verify-x.mjs --shot <dir>  # the deliberate publish, to a directory the caller names
//   node tools/verify-x.mjs --out <dir>   # the same, under the flag a few tools already documented
//   node tools/verify-x.mjs --shots <dir> # the same, under the flag the initiative gates already documented
//
// A sandbox capture is still produced and still readable - it is evidence for the turn that ran it, and it costs the
// tree nothing. A published capture is a DECISION: the report that cites the image means it to be on main, and the
// diff it makes is the record of that decision rather than a side effect of running a gate.
//
// WHY .captures/ RATHER THAN A MACHINE TEMP DIR. It is per-checkout, so two worktrees never share (or clobber) one
// image, and it survives the run, so a reader can open the capture the gate just quoted on its own last line. The
// machine temp root is shared by every clone on the host and is pruned, which is fine for a throwaway but not for
// evidence a landing doc cites.
//
// WHAT THIS IS NOT. It does not own a REPORT PAGE. A tool that writes an evidence .html under docs/reports is
// publishing a document a run means to keep, and that write stays where it is; this module is about captures.
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** The repo this tool lives in - the tree a sandbox capture belongs to, whatever directory the gate was run from. */
export const TREE = path.resolve(HERE, "..");

/** Where captures land unless somebody asks for them to be published. Named by .gitignore. */
export const SANDBOX = path.join(TREE, ".captures");

const FLAGS = ["--out", "--shots", "--shot"];

/**
 * The first of FLAGS on the command line, with its value.
 * A flag with no value (`--shot` alone) answers value: null - which is the bare publish form, not an error.
 */
function captureFlag(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const name = FLAGS.find((flag) => arg === flag || arg.startsWith(`${flag}=`));
    if (!name) continue;
    if (arg.includes("=")) return { name, value: arg.slice(name.length + 1) || null };
    const next = argv[i + 1];
    return { name, value: next && !next.startsWith("--") ? next : null };
  }
  return null;
}

/**
 * The absolute directory a capture tool should write into.
 *
 * @param {string} topic    the tool's own folder name inside the sandbox (`clarify-reask`)
 * @param {string} publish  the repo-relative directory the tool published to before (`docs/reports/assets/clarify-reask`)
 * @param {object} [options]
 * @param {string[]} [options.argv]  defaults to this process's own arguments
 * @param {string} [options.tree]    for a tool that takes `--root`: the tree it was pointed at
 * @returns {string} an absolute path; the directory is NOT created here, the caller's mkdir does that
 */
export function captureDir(topic, publish, options = {}) {
  const argv = options.argv ?? process.argv.slice(2);
  const tree = options.tree ?? TREE;
  const flag = captureFlag(argv);
  if (flag && flag.value) return path.resolve(flag.value);
  if (flag) return path.resolve(tree, publish);
  return path.join(tree, ".captures", topic);
}

/** True when `dir` is the deliberate publish rather than the sandbox. */
export function isPublished(dir, options = {}) {
  const tree = options.tree ?? TREE;
  const rel = path.relative(tree, dir).replace(/\\/g, "/");
  return rel.startsWith("docs/");
}

/**
 * The one line a capture tool prints on its way out: where the capture is, and whether that cost the tree a diff.
 * A published capture says so plainly, because that diff is now somebody's to commit or discard on purpose.
 */
export function captureLine(dir, publish, options = {}) {
  const tree = options.tree ?? TREE;
  const rel = path.relative(tree, dir).replace(/\\/g, "/") || ".";
  return isPublished(dir, options)
    ? `captures: ${rel}  (published into the tracked tree - this diff is a decision, commit it or discard it)`
    : `captures: ${rel}  (sandbox - pass --shot to publish into ${publish})`;
}
