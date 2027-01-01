// lib/sweep-landed-branches.js - THE SWEEP'S PLAN AND ITS PRESS, in ONE place, for both readers.
//
// WHY THIS FILE EXISTS (queue row 1719). Row 1710 built the sweep as tools/sweep-landed-branches.mjs: a dry run that
// prints every treeless local branch with the proof beside it, and an `--apply --plan` that re-measures each row before
// it removes it. That tool was the ONLY door: a reader who did not remember the command could not use the rule at all,
// which left the chip reading "N turnover branches with no tree" with nothing behind it. The board now has a press for
// it, and the press must not be a second opinion - so the plan, the printed lines and the apply loop moved HERE, out of
// the tool, and both the CLI and the route call these functions. A copy would have been the defect: two readers of one
// rule disagreeing about a branch is how a sweep removes work somebody wanted.
//
// WHAT MOVED, AND WHAT DID NOT. The rule is still `sweepFate` and the fleet read is still `readSweepFacts`, both in
// lib/turnover-prune.js; nothing about which branch is deletable changed. What moved is the mechanical half the tool
// owned: the live-run read, the plan rows, the EXACT text a dry run prints (planLines), the read that assembles a plan
// (readSweepPlan), and the apply loop that re-measures each row and removes it (applySweepPlan). The tool is now arg
// parsing, its usage text and three `line(...)` calls; routes/sweep-branches.js is the HTTP shape.
//
// WHY THE TEXT LIVES HERE AND NOT IN THE TOOL. The board shows the plan "exactly as the CLI prints it", so the lines a
// reader reads on the surface and the lines a reader reads in a terminal have to be produced once. `planLines` is that
// one producer: a test compares the tool's stdout with planLines for the same checkout, so a change to either that the
// other did not get is a red test rather than a quiet disagreement.
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import {
  SWEEP_AWAITING,
  SWEEP_KEPT,
  SWEEP_PILE_1,
  SWEEP_PILE_2,
  readBranchContent,
  readSweepFacts,
  sweepCounts,
  sweepFate,
} from "./turnover-prune.js";

/** The name a plan file carries, and the name every line this module prints is prefixed with. */
export const SWEEP_TOOL = "sweep-landed-branches";

/** The panel's reader shape: `(dir, args, timeout)` -> `{ ok, out, err }`. Async on purpose: the fleet read batches
 *  eight branches at a time, and a synchronous spawn would make that batching a lie. Never throws on a git exit: a
 *  refusal is an answer, and the rule reads it as an unread field rather than as a zero. */
export function sweepGit(dir, args, timeout = 20000) {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", dir, ...args],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) resolve({ ok: false, out: String(stdout || ""), err: String(stderr || err.message || "git did not answer") });
        else resolve({ ok: true, out: String(stdout || ""), err: "" });
      },
    );
  });
}

/** One bounded read where the caller needs the answer before it can go on (the base's sha, the repo check). */
export function sweepGitNow(dir, args, timeout = 20000) {
  try {
    const out = execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    return { ok: true, out: String(out || ""), err: "" };
  } catch (err) {
    return { ok: false, out: String((err && err.stdout) || ""), err: String((err && (err.stderr || err.message)) || "git did not answer") };
  }
}

export const sweepNorm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
export const sweepShort = (sha) => String(sha || "").trim().slice(0, 12);
export const sweepPlural = (n, one, many) => `${n} ${Number(n) === 1 ? one : many}`;

/** The live trees the panel's own run cards hold, read with one bounded request. Anything it cannot read answers none,
 *  and the dry run says so: a TREELESS branch has no tree for a run to hold, so this can only ADD keeps. */
export async function liveTreesFromPanel(url) {
  const base = String(url || "").trim().replace(/\/+$/, "");
  if (!base) return { trees: [], why: "no panel was named" };
  try {
    const res = await fetch(`${base}/api/jobs`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { trees: [], why: `the panel answered HTTP ${res.status}` };
    const body = await res.json();
    const jobs = Array.isArray(body?.jobs) ? body.jobs : [];
    const trees = [];
    for (const job of jobs) {
      const status = String(job?.status || "").trim().toLowerCase();
      if (status === "done" || status === "failed" || status === "cancelled" || status === "canceled") continue;
      // THE TREE A RUN HOLDS IS ITS `cwd` on this panel's cards; `worktree` is the WORKSPACE's label, not a path.
      const tree = String(job?.cwd || job?.dir || job?.tree?.path || "").trim();
      if (tree) trees.push(tree);
    }
    return { trees, why: `${sweepPlural(trees.length, "live run", "live runs")} read from ${base}` };
  } catch (err) {
    return { trees: [], why: `the panel could not be read (${String((err && err.message) || err).slice(0, 120)})` };
  }
}

/** The plan's rows, one fate each: deletable first, then the reader's keeps, then the awaiting line. */
export function planRows(facts = []) {
  return (Array.isArray(facts) ? facts : [])
    .filter((f) => f && f.branch)
    .map((f) => {
      const fate = f.fate && f.fate.pile ? f.fate : sweepFate(f);
      return {
        branch: f.branch,
        tip: f.tip || "",
        pile: fate.pile,
        reason: fate.reason,
        deletable: fate.deletable || null,
        why: fate.why,
        ahead: f.ahead,
        identical: f.identical,
        equivalent: f.equivalent === true,
        files: f.files,
        differing: f.differing,
        lastSubject: f.lastSubject || "",
        lastDate: f.lastDate || "",
        tree: Boolean(f.tree),
        run: Boolean(f.run),
        dirty: Boolean(f.dirty),
        target: f.target || "",
        targetCarries: f.targetCarries === true,
      };
    });
}

/** The counts a dry run has to make add up, as the CLI prints them. */
export function countsLines(counts = {}) {
  // THE ARITHMETIC IS PRINTED, LINE BY LINE (queue row 1783). The card's chip read "41 turnover branches with no tree"
  // and this block read "treeless 63" on the same checkout: both were right, they counted different sets, and nothing
  // on either surface said so. The block now states what treeless means, how the treeless total splits into the three
  // piles that may hold it, and how the whole fleet splits into treeless plus the three keep facts - so a reader can
  // add the numbers up instead of reconciling two of them by hand. The numbers are `sweepCounts`, which is the ONE
  // counting function public/core/no-tree-count.js gives the card's chip as well.
  const pileSum = counts.pile1 + counts.pile2 + counts.kept + counts.awaiting;
  const out = [
    `  total ${counts.total}: pile 1 ${counts.pile1} + pile 2 ${counts.pile2} + kept ${counts.kept} + awaiting ${counts.awaiting}` +
      ` = ${pileSum}`,
    `  treeless ${counts.treeless} (every local head no worktree, live run or uncommitted change stands on, so cleanup/,` +
      ` backup/, keep/, salvage/, fix/ and stranded/ names are counted and not only the turnover branches the card draws),` +
      ` of which deletable now ${counts.deletable}`,
    `  the treeless split: pile 1 ${counts.pile1} + pile 2 ${counts.pile2} + awaiting ${counts.awaiting}` +
      ` = ${counts.pile1 + counts.pile2 + counts.awaiting}, which is the treeless total`,
  ];
  // THE WHOLE FLEET, from the same read: a number a reader can check against `git for-each-ref refs/heads | wc -l`.
  if (Number.isFinite(Number(counts.heads))) {
    out.push(
      `  heads ${counts.heads}: treeless ${counts.treeless} + tree ${counts.tree} + dirty ${counts.dirty} + run ${counts.run}` +
        ` = ${counts.treeless + counts.tree + counts.dirty + counts.run}, which is every local head read`,
    );
  }
  if (counts.cleanupProved) out.push(`  cleanup rows whose carriage is proved: ${counts.cleanupProved} (a press that names them removes them)`);
  const reasons = Object.entries(counts.byReason || {}).sort((a, b) => b[1] - a[1]);
  out.push(`  by reason: ${reasons.map(([reason, n]) => `${reason} ${n}`).join(", ")}`);
  return out;
}

/**
 * THE DRY RUN'S TEXT, exactly as the CLI prints it. One producer for the terminal and for the board, so the press
 * cannot describe the plan in words the command never used. `quiet` prints the count line for the tree-held keeps
 * instead of one row each, which is the CLI's `--quiet`; the plan's own `--json` file always holds every row.
 */
export function planLines(payload = {}, { quiet = false } = {}) {
  const rows = Array.isArray(payload.rows) ? payload.rows : [];
  const counts = payload.counts || {};
  const base = String(payload.base || "origin/main").trim() || "origin/main";
  const out = [];
  const line = (text = "") => out.push(text);
  const byPile = (pile) => rows.filter((r) => r.pile === pile);
  const section = (title, list) => {
    if (!list.length) return;
    line("");
    line(`${title} (${list.length})`);
    for (const row of list) line(`  ${row.branch}: ${row.why}`);
  };
  line("");
  line(`PILE 1 - landed, safe to delete (${byPile(SWEEP_PILE_1).length})`);
  for (const row of byPile(SWEEP_PILE_1)) line(`  ${row.branch}: ${row.why}`);
  const pile2 = byPile(SWEEP_PILE_2);
  line("");
  line(`PILE 2 - work the base does not have, NOT this sweep's to delete (${pile2.length})`);
  for (const group of ["reader-keep", "only-copy", "unread", "cleanup-proved", "cleanup-unproved"]) {
    const list = pile2.filter((r) => r.reason === group);
    if (!list.length) continue;
    const head =
      group === "reader-keep"
        ? "  salvage/ and keep/ - KEPT, the only copy of that work"
        : group === "only-copy"
          ? "  the only copy of their work - kept"
          : group === "unread"
            ? "  not measured - kept, because an unread branch is not a dead one"
            : group === "cleanup-proved"
              ? "  cleanup/ whose merge target carries its work - deletable on a press that names them"
              : "  cleanup/ whose merge target does NOT carry its work - kept";
    line(head);
    for (const row of list) line(`    ${row.branch}: ${row.why}`);
  }
  section("AWAITING DECISION - backup/, named in neither half of the reader's ruling - kept", byPile(SWEEP_AWAITING));
  const keptRows = byPile(SWEEP_KEPT);
  for (const group of ["run", "dirty", "tree"]) {
    const list = keptRows.filter((r) => r.reason === group);
    if (!list.length) continue;
    const phrase =
      group === "run" ? "a live run holds the tree" : group === "dirty" ? "its tree has uncommitted changes" : "a worktree stands on it";
    line("");
    line(`KEPT BY A FACT - ${phrase} (${list.length})`);
    if (!quiet || group !== "tree") for (const row of list) line(`  ${row.branch}: ${row.why}`);
    else line(`  ${list.length} branches, each named in the --json audit`);
  }
  line("");
  line("COUNTS");
  for (const one of countsLines(counts)) line(one);
  line("");
  line(`nothing was removed. To remove pile 1, name this plan: --apply --plan <the .json a dry run wrote> against ${base}.`);
  return out;
}

/** The dry run's audit. Written only when a path names a file: a sweep that litters the tree it just measured is the
 *  next run's dirty branch. */
export function writePlanFile(file, payload) {
  const target = path.resolve(file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  return target;
}

/**
 * THE DRY RUN, for one checkout. Answers `{ ok, why, payload, lines }`: `payload` is the plan (the same object the CLI
 * writes with `--json`, and the same shape the board hands back to a press), and `lines` is the whole printed answer -
 * the header, the plan and, when an audit was written, the line naming it.
 *
 * `liveTrees` is what the caller already knows about live runs (`--live`, or the panel's own job cards), `panel` is a
 * URL the CLI can ask, and `liveRunNote` is the caller's sentence for where the live-run evidence came from - a panel
 * reading its own store should say so rather than claim no panel was named.
 */
export async function readSweepPlan({
  repo = "",
  project = "",
  base = "origin/main",
  dirty = true,
  liveTrees = [],
  panel = "",
  liveRunNote = "",
  limit = 400,
  timeout = 20000,
  git = sweepGit,
  auditFile = "",
  quiet = false,
} = {}) {
  const dir = path.resolve(String(repo || "").trim() || ".");
  const named = (Array.isArray(liveTrees) ? liveTrees : []).map((t) => String(t || "").trim()).filter(Boolean);
  const fromPanel = panel ? await liveTreesFromPanel(panel) : null;
  const note = fromPanel ? fromPanel.why : String(liveRunNote || "").trim() || "no panel was named";
  const everything = [...((fromPanel && fromPanel.trees) || []), ...named];
  const name = String(project || "").trim() || path.basename(dir);
  const record = { name, path: dir, remote: "origin" };
  const read = await readSweepFacts({ project: record, git, base, dirty, liveTrees: everything, limit, timeout });
  if (read.ok !== true) {
    return {
      ok: false,
      why: String(read.why || "the fleet was not read"),
      payload: null,
      lines: [`${SWEEP_TOOL}: the fleet was not read - ${read.why}`, "  an unread checkout is not an empty one, so nothing was measured and nothing can be pressed."],
    };
  }
  const rows = planRows(read.facts);
  const counts = sweepCounts(read.facts);
  const baseRead = await git(dir, ["rev-parse", "--verify", "--quiet", `${read.base}^{commit}`], timeout);
  const baseSha = baseRead && baseRead.ok ? String(baseRead.out || "").trim() : "";
  const payload = {
    tool: SWEEP_TOOL,
    at: new Date().toISOString(),
    repo: dir,
    project: name,
    base: read.base,
    baseSha,
    liveRunTrees: everything,
    liveRunNote: note,
    counts,
    rows,
  };
  const lines = [
    `${SWEEP_TOOL}: ${dir}`,
    `  base ${read.base} at ${sweepShort(baseSha)}; ${sweepPlural(read.heads.length, "local head", "local heads")} read, ${sweepPlural(read.trees.length, "worktree", "worktrees")} listed`,
    `  live runs: ${note}${(fromPanel && fromPanel.trees.length) || named.length ? ` (+ ${named.length} named by hand)` : ""}`,
    ...planLines(payload, { quiet }),
  ];
  if (auditFile) lines.push(`  audit written: ${writePlanFile(auditFile, payload)}`);
  return { ok: true, why: "", payload, lines, cache: read.cache || { hit: 0, miss: 0 } };
}

/** One removal, re-measured first. Answers `{ removed, why }`; a refusal never deletes and always says what it read. */
export async function removeSweepRow({ repo, base, row, timeout = 30000, git = sweepGit } = {}) {
  const name = String(row?.branch || "").trim();
  if (!name) return { removed: false, why: "the plan row names no branch" };
  const again = await readBranchContent({ dir: repo, git, base, branch: name, timeout });
  if (!again.tip) return { removed: false, why: `${name} does not resolve as a local head now` };
  if (row.tip && again.tip !== row.tip) {
    return { removed: false, why: `${name} moved since the dry run (${sweepShort(row.tip)} -> ${sweepShort(again.tip)}), so it is a different branch - refused` };
  }
  const fate = sweepFate({ ...again, base });
  const wanted = row.deletable === "cleanup" ? "cleanup" : "sweep";
  if (fate.deletable !== wanted) {
    return { removed: false, why: `${name} is no longer ${wanted === "cleanup" ? "a proved cleanup row" : "pile 1"}: ${fate.why}` };
  }
  const del = await git(repo, ["branch", "-D", "--", name], timeout);
  if (!del.ok) {
    return { removed: false, why: `${name} could not be deleted: ${String(del.err || "").trim().split(/\r?\n/)[0] || "git branch -D did not answer ok"}` };
  }
  // READ IT BACK: the delete's own exit code is not the proof that the ref is gone.
  const still = await git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`], timeout);
  if (still.ok && String(still.out || "").trim()) {
    return { removed: false, why: `${name} still resolves after git branch -D - the ref was not removed` };
  }
  return { removed: true, why: `${name}: removed - ${fate.why}` };
}

/**
 * THE PRESS. Removes exactly the rows the plan marks deletable (pile 1, plus `cleanup` rows only when `include` names
 * that class), re-measuring every one first. Answers `{ code, lines, removed, refused, held, baseSha }`: `code` is the
 * CLI's exit code (1 when any row was refused), `lines` is the printed answer, and the three counts are what the board
 * draws.
 *
 * The plan is the OBJECT, not a file: the CLI reads its file first (applySweepPlanFile) and hands the parsed body here,
 * which is what makes one apply loop serve both the command and the board's second press.
 */
export async function applySweepPlan({ repo = "", base = "origin/main", plan = null, include = [], quiet = false, timeout = 30000, git = sweepGit } = {}) {
  const dir = path.resolve(String(repo || "").trim() || ".");
  const body = plan && typeof plan === "object" ? plan : {};
  const lines = [];
  const line = (text = "") => lines.push(text);
  const problems = [];
  if (sweepNorm(body.repo) !== sweepNorm(dir)) problems.push(`the plan was measured on ${body.repo}, not ${dir}`);
  if (String(body.base || "").trim() !== String(base).trim()) problems.push(`the plan was measured against ${body.base}, not ${base}`);
  if (problems.length) {
    line(`${SWEEP_TOOL}: refusing the plan - ${problems.join("; ")}`);
    return { code: 1, lines, removed: 0, refused: 0, held: 0, baseSha: "" };
  }
  const rows = (Array.isArray(body.rows) ? body.rows : []).filter((r) => r && r.branch);
  const classes = (Array.isArray(include) ? include : [include]).map((c) => String(c || "").trim().toLowerCase()).filter(Boolean);
  const pressed = rows.filter((r) => r.deletable === "sweep" || (r.deletable === "cleanup" && classes.includes("cleanup")));
  const held = rows.filter((r) => !pressed.includes(r));
  const baseRead = await git(dir, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`], 20000);
  const nowBase = String(baseRead.out || "").trim();
  if (!baseRead.ok || !nowBase) {
    line(`${SWEEP_TOOL}: refusing the plan - the base ${base} does not resolve in ${dir}, so no row can be re-measured`);
    return { code: 1, lines, removed: 0, refused: 0, held: held.length, baseSha: "" };
  }
  line(`${SWEEP_TOOL}: applying ${pressed.length} of ${rows.length} rows from ${body.project ? `${body.project}'s dry run` : "the dry run"}`);
  line(`  repo ${dir}`);
  line(`  base ${base} at ${sweepShort(nowBase)}${body.baseSha && body.baseSha !== nowBase ? ` (the dry run measured ${sweepShort(body.baseSha)}; every row is re-measured now)` : ""}`);
  if (held.length) line(`  held: ${held.length} rows the press does not name (pile 2, kept, awaiting, and cleanup rows without --include cleanup)`);
  let removed = 0;
  let refused = 0;
  for (const row of pressed) {
    const answer = await removeSweepRow({ repo: dir, base, row, timeout, git });
    line(`  ${answer.removed ? "removed" : "REFUSED"} ${answer.why}`);
    if (answer.removed) removed += 1;
    else refused += 1;
  }
  line("");
  line(`${SWEEP_TOOL}: removed ${removed}, refused ${refused}, held ${held.length}.`);
  if (!quiet && held.length) {
    line("  held branches were not touched; the dry run's lines are the proof they stay:");
    for (const row of held) line(`    ${row.branch}: ${row.why}`);
  }
  return { code: refused ? 1 : 0, lines, removed, refused, held: held.length, baseSha: nowBase };
}

/**
 * THE PRESS, FROM A PLAN FILE - the CLI's `--apply --plan <file>`. Reads the audit a dry run wrote, then hands the
 * parsed body to applySweepPlan, so the file door and the board's door are the same loop and the same refusals.
 */
export async function applySweepPlanFile({ repo = "", base = "origin/main", planFile = "", include = [], quiet = false, timeout = 30000, git = sweepGit } = {}) {
  let plan;
  try {
    plan = JSON.parse(readFileSync(path.resolve(String(planFile || "")), "utf8"));
  } catch (err) {
    return {
      code: 2,
      lines: [`${SWEEP_TOOL}: the plan ${planFile} could not be read (${String((err && err.message) || err).slice(0, 160)}); nothing was removed`],
      removed: 0,
      refused: 0,
      held: 0,
      baseSha: "",
    };
  }
  return applySweepPlan({ repo, base, plan, include, quiet, timeout, git });
}

/** The plan a board press must name back: the rows that a press would act on, with their tips, and nothing else. */
export function sweepPressPlan(payload = {}) {
  const rows = (Array.isArray(payload?.rows) ? payload.rows : []).filter((r) => r && r.branch);
  return {
    tool: SWEEP_TOOL,
    repo: String(payload?.repo || ""),
    project: String(payload?.project || ""),
    base: String(payload?.base || ""),
    baseSha: String(payload?.baseSha || ""),
    rows,
  };
}
