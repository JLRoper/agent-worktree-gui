#!/usr/bin/env node
// tools/sweep-landing-scratch.mjs - the reader's one command over the scratch trees a landing leaves when it is KILLED.
//
// The sweep itself is exported by `tools/verify-landing.mjs` (queue row 1643), and this file is only the command: it
// parses the flags, prints what it would remove BEFORE it removes it, and exits. It cannot be a module the lander
// imports, because a test fixture copies `tools/` by an explicit list and a module that is not on it makes every
// fixture landing die at import - the reason the sweep lives where the lander already reaches it.
//
// THE TWO FAMILIES IT KNOWS, and what releases each of them:
//
//   wag-landing-<pr>-XXXXXX   a landing's own `git clone --shared`. It carries a RECORD (the pid that cut it, the host,
//                             the PR, the phase), and a record whose process is gone is a finished or killed landing:
//                             that tree is taken. One whose process is alive is never touched.
//   wag-landing-cut-*,        a test kit's proving sandbox (`wtgui-land-pr-`, `wag-landing-cut-`, and the older
//   wtgui-land-pr-*           `wag-landing-no-ask-`). A kit that stamps its box (`tools/landing-scratch-owner.mjs`,
//                             `openProvingBox`) names the pid, host, kit and run that cut it, and that stamp is judged
//                             exactly like a landing's record: dead owner, taken; live owner, kept. A box with NO stamp
//                             is unknown rather than garbage - it is reported and left standing unless `--legacy-age` is
//                             given, which is the deliberate widening that takes what nothing has written to inside the
//                             bound. That pile is the row-1698 debt the kits have not yet paid where they were cut.
//
// AND A THIRD SHAPE, which is taken by default because it holds nothing: a directory with no record and no entries is
// the leftover of a `mkdtemp` whose landing died before the clone wrote a byte, and there is no work in it to lose.
//
// THE ONE THING THIS COMMAND WILL NOT DO: take a box it cannot attribute. `--live-runs-from` is the second proof for
// the boxes that DO carry a run id - the panel's job store, read as the set of runs still working - and without it a
// stamp is judged by its pid and host alone, which is what the landing tree's record is judged by too.

import os from "node:os";
import path from "node:path";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { formatSweepReport, mb, sweepLandingScratch } from "./verify-landing.mjs";

export const SWEEP_USAGE = [
  "usage: node tools/sweep-landing-scratch.mjs [--apply] [--legacy-age <hours>] [--sizes] [--json] [--root <dir>]",
  "                                              [--live-runs-from <jobs.json>]",
  "",
  "  (no flags)            a DRY RUN: every candidate is printed with its verdict and the size it would free",
  "  --apply               remove what the dry run printed, naming each entry before it goes",
  "  --legacy-age <hours>  the row-1643 widening: also take a directory that carries NO owner stamp when nothing",
  "                        has written to it inside <hours> and no live process names it. Off by default, because a",
  "                        scratch tree with no stamp is unknown rather than garbage",
  "  --live-runs-from <f>  the panel's job store (`~/.wag/state/jobs.json`): a stamped box whose run is still",
  "                        running in it is kept whatever its pid says. Read from disk, never over the network",
  "  --sizes               measure the entries that are KEPT as well (the dry run always measures what it would take)",
  "  --json                the report as one JSON object, for a machine",
  "  --root <dir>          sweep this directory instead of the OS temp root (a fixture's own root)",
];

/**
 * The panel's running job ids. The job store is `{jobs: [...]}` with each entry's `status`, and a file that is not
 * there or cannot be read is an EMPTY set with the reason kept - never a refusal, because a sweep that cannot read
 * the store still has the pid and the host, and a sweep that refuses to run is a pile nobody looks at.
 */
export function readLiveRuns(file) {
  const out = { file: file ? path.resolve(String(file)) : null, ids: new Set(), error: null };
  if (!out.file) return out;
  try {
    const doc = JSON.parse(readFileSync(out.file, "utf8"));
    const list = Array.isArray(doc) ? doc : Array.isArray(doc.jobs) ? doc.jobs : Object.values(doc.jobs || {});
    for (const job of list) {
      if (!job || !job.id) continue;
      if (String(job.status || job.state || "").toLowerCase() === "running") out.ids.add(String(job.id));
    }
  } catch (e) {
    out.error = (e && e.message) || String(e);
  }
  return out;
}

export function parseSweepArgs(argv) {
  const opt = { apply: false, legacyAge: null, sizes: false, json: false, root: os.tmpdir(), liveRunsFrom: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--apply") opt.apply = true;
    else if (a === "--sizes") opt.sizes = true;
    else if (a === "--json") opt.json = true;
    else if (a === "--root") opt.root = String(argv[(i += 1)] || "");
    else if (a === "--live-runs-from") opt.liveRunsFrom = String(argv[(i += 1)] || "");
    else if (a === "--legacy-age") {
      const raw = argv[(i += 1)];
      const hours = Number(raw);
      if (!Number.isFinite(hours) || hours <= 0) throw new Error(`--legacy-age needs a number of hours, and ${JSON.stringify(raw || "")} is not one`);
      opt.legacyAge = hours;
    } else if (a === "--help" || a === "-h") opt.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opt;
}

export function invokedAsScript(argv1 = process.argv[1]) {
  if (!argv1) return false;
  const real = (p) => {
    let at = path.resolve(p);
    try {
      at = realpathSync.native ? realpathSync.native(p) : realpathSync(p);
    } catch {
      /* a path that is not on disk cannot be this file; the spelling keeps the answer about identity */
    }
    return process.platform === "win32" ? at.toLowerCase() : at;
  };
  return real(argv1) === real(fileURLToPath(import.meta.url));
}

if (invokedAsScript()) {
  let opt = null;
  try {
    opt = parseSweepArgs(process.argv.slice(2));
  } catch (e) {
    console.error(`sweep-landing-scratch: ${e.message}`);
    process.exitCode = 2;
  }
  if (opt) {
    if (opt.help) {
      for (const line of SWEEP_USAGE) console.log(line);
      process.exitCode = 0;
    } else {
      const live = opt.liveRunsFrom ? readLiveRuns(opt.liveRunsFrom) : null;
      if (live && !opt.json) {
        console.log(
          live.error
            ? `sweep-landing-scratch: the job store ${live.file} could not be read (${live.error}), so a stamped box was judged by its pid and host alone`
            : `sweep-landing-scratch: the job store ${live.file} reads ${live.ids.size} running run(s): ${[...live.ids].join(", ") || "none"}`,
        );
      }
      const report = sweepLandingScratch({
        root: opt.root,
        apply: opt.apply,
        legacyAge: opt.legacyAge,
        sizes: opt.sizes,
        liveRuns: live && !live.error ? live.ids : null,
        // Each entry is named BEFORE it is removed, so the run says what it is doing while it does it.
        onTake: opt.json ? null : (hit) => console.log(`removing: ${hit.path} (${mb(hit.bytes)}) - ${hit.why}`),
      });
      if (opt.json) console.log(JSON.stringify(report, null, 2));
      else for (const line of formatSweepReport(report)) console.log(line);
      process.exitCode = report.ok ? 0 : 2;
    }
  }
}
