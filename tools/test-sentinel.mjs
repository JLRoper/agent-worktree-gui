// THE WATCHER A KILLED TEST RUN LEAVES BEHIND ON PURPOSE, SO ITS CHILDREN DO NOT OUTLIVE IT.
//
// WHY A SEPARATE, DETACHED PROCESS. A runner cannot clean up after its own death: the kill that removes it removes
// anything it would have run. Windows has no process group, so `taskkill /PID <runner> /T` is the only thing that
// takes a test tree down, and only something OUTSIDE that tree can still be alive to issue it. This file is that
// something: `tools/test-changed.mjs` starts it detached (its own process, no console, no pipes), hands it the
// runner's pid and the pid of the `node --test` child it is about to wait on, and unrefs it.
//
// WHAT IT DOES, every half second, and nothing else:
//   target gone          -> nothing left to guard: exit 0.
//   parent AND its own parent alive -> keep waiting (the run is still going).
//   either of them gone, target proven a test runner of this tree -> kill the target's tree, exit 0.
//   either gone, target NOT proven                       -> exit 0 without killing: a pid is not an identity, and
//                                                           Windows reuses them.
//
// WHY TWO ANCESTORS AND NOT ONE. The kill that leaves children behind here does not hit the runner: it hits the SHELL
// that started it (a terminal call's timeout takes the wrapper, and the `node` it started is reparented and keeps
// going - measured on this host as three live processes six seconds after the wrapper's pid was killed). So the
// watcher is told both pids: the runner's (a kill that reaches it) and the shell's (a kill that stops above it).
// Either one going is the run's death, and the tree goes with it either way.
//
// WHY "PARENT GONE" IS THE SIGNAL. The parent is the runner whose pid the kernel will not hand to anybody else while
// this process holds a reference to it in its own table. Once it is gone, `process.kill(pid, 0)` answers ESRCH, and
// a recycled pid is not a concern because nothing is spawning between the check and the kill at that moment. The
// target's command line is re-proved immediately before the kill for the same reason.
//
// IT NEVER OUTLIVES ITS REASON. It exits when either side of the pair dies, and a three hour ceiling bounds a
// pid that somehow stays alive: the longest measured run in this repo is the full suite at about 40 minutes.
import { isAlive, isTestProcess, killTree, probeNodeProcesses } from "./test-processes.mjs";

export const POLL_MS = 500;
export const MAX_LIFETIME_MS = 3 * 60 * 60 * 1000;

// The decision, pure so the rule is testable without spawning anything: what the watcher does on one tick.
export function sentence({ parentAlive, targetAlive, targetProven, upAlive = true }) {
  if (!targetAlive) return "done";
  if (parentAlive && upAlive) return "keep";
  return targetProven ? "reap" : "done";
}

export function parseArgs(argv) {
  const out = { parent: null, target: null, up: null, root: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--parent") out.parent = Number(argv[i + 1]);
    else if (arg === "--target") out.target = Number(argv[i + 1]);
    else if (arg === "--up") out.up = Number(argv[i + 1]);
    else if (arg === "--root") out.root = argv[i + 1] || null;
  }
  return out;
}

// The proof that the pid still belongs to the test runner this watcher was started for: the same rule the reaper
// uses, read from the live process table rather than remembered.
export function targetProven(pid, root, probe = probeNodeProcesses) {
  const rows = probe();
  const row = rows.find((r) => Number(r && r.pid) === Number(pid));
  return isTestProcess(row, root);
}

export function main(argv = process.argv.slice(2), { probe = probeNodeProcesses, alive = isAlive, kill = killTree } = {}) {
  const { parent, target, up, root } = parseArgs(argv);
  if (!Number.isInteger(parent) || parent <= 0 || !Number.isInteger(target) || target <= 0 || !root) {
    console.log("test-sentinel - needs --parent <pid> --target <pid> --root <dir>; guarding nothing.");
    return "done";
  }
  const started = Date.now();
  // The shell above the runner, when the runner has one: 0 or a missing flag means "no second ancestor to watch".
  const upPid = Number.isInteger(up) && up > 0 ? up : 0;
  const tick = () => {
    const parentAlive = alive(parent);
    const targetAlive = alive(target);
    const upAlive = upPid ? alive(upPid) : true;
    let proven = false;
    if (!targetAlive || !parentAlive || !upAlive) proven = targetProven(target, root, probe);
    const verdict = sentence({ parentAlive, targetAlive, targetProven: proven, upAlive });
    if (verdict === "keep" && Date.now() - started < MAX_LIFETIME_MS) {
      setTimeout(tick, POLL_MS);
      return "keep";
    }
    if (verdict === "reap") kill(target);
    return "done";
  };
  return tick();
}

// An import (the tools) must not start a watcher; only the command line does. No process.exit here on purpose: a
// "keep" verdict leaves a timer pending, and that pending timer is the whole reason this process stays alive to guard
// the run. Exiting on the first tick would make every watcher a no-op that looks like a guard.
if (process.argv[1] && process.argv[1].replace(/\\/g, "/").endsWith("tools/test-sentinel.mjs")) {
  main();
}
