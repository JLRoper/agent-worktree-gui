// The sweep's one route: the dry run the board's press draws, and the second press that removes what it named.
//
//   GET  /api/sweep/branches?project=<name>   the plan, with every branch's proof and the lines the CLI prints
//   GET  /api/sweep/branches?project=<name>&stage=heads
//                                             THE CHEAP FIRST ANSWER: how many local heads, worktrees and treeless
//                                             branches the checkout has, in three git reads, before the expensive half
//   POST /api/sweep/branches { project, plan } the press: re-measures every row of that plan and removes pile 1
//
// WHY A ROUTE AND NOT A FIELD ON THE SNAPSHOT. A dry run is a read of every local head of one checkout (two to four
// `git` reads per treeless branch), and a press is a WRITE that removes refs. Neither belongs on the board's polling
// path: the header's press asks for one project, once, and the bar draws the answer.
//
// THE READ ANSWERS TWICE (queue row 1742). On a 120-branch checkout the full plan costs 27 to 50 seconds - measured on
// this project's own checkout - and a reader who pressed the chip had nothing to look at for that whole time: the only
// feedback was a line inside a bar below the strip, so the press read as a dead button. `stage=heads` is the honest
// first half: `rev-parse` the base, one `for-each-ref refs/heads`, one `worktree list --porcelain`, and the counts the
// full read will end on. It decides nothing - no branch is named, no verdict is drawn, and it cannot be pressed - so it
// is not a second opinion about what is deletable, only an answer to "how much is there to measure" inside a second.
// THE ONE PRODUCER IS UNCHANGED: the plan, the counts and the lines are still `readSweepPlan` and `planLines` from
// lib/sweep-landed-branches.js, the same functions `npm run sweep:branches` calls, and a branch the command keeps is
// still one this route cannot remove.
//
// THE TWO DOORS ARE ONE RULE (queue row 1719). This route does not decide which branch is deletable and does not build
// a plan of its own: `readSweepPlan` and `applySweepPlan` are lib/sweep-landed-branches.js, the same functions
// tools/sweep-landed-branches.mjs calls, and the dry run's `lines` are produced by the same `planLines` the command
// prints. A branch the command would keep cannot be removed by a press here, and the sentence the bar shows beside a
// branch is the sentence the terminal shows.
//
// NOTHING IS REMOVED BY THE FIRST PRESS. GET measures and answers; POST applies, and it applies the plan the dry run
// answered with - re-measured, because a branch's tip can move between a look and a press (applySweepPlan refuses a
// moved tip by name). A POST with no plan is a 400, never "apply whatever is pile 1 now": a press must name what the
// reader was shown.
import { applySweepPlan, readSweepPlan, sweepNorm, sweepPressPlan } from "../lib/sweep-landed-branches.js";
import { gitIn } from "../lib/scan.js";
import { noTreeSplit, worktreeBranches } from "../lib/turnover-prune.js";
import { refuseWrite } from "../lib/http/transport.js";

/** The one path this module answers, and the row the mount table in server.js matches on. */
export const SWEEP_PATH = "/api/sweep/branches";

/** The base a project's sweep measures "landed" against: its own main on the remote when that ref is here, else the
 *  local one, else origin/main - the command's own default, so a board press and a terminal run on the same checkout
 *  compare against the same line whenever the project names its main. The SHA comes back with it: the probe that
 *  resolves the candidate already answered the tip, and the cheap stage must not spend a fourth read on it. */
async function baseRead(project, git, timeout = 15000) {
  const main = String(project?.mainBranch || "main").trim() || "main";
  for (const candidate of [`origin/${main}`, main, "origin/main"]) {
    const seen = await git(String(project?.path || ""), ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`], timeout);
    const sha = seen && seen.ok === true ? String(seen.out || "").trim() : "";
    if (sha) return { base: candidate, sha };
  }
  return { base: "origin/main", sha: "" };
}

async function baseFor(project, git, timeout = 15000) {
  return (await baseRead(project, git, timeout)).base;
}

/**
 * THE CHEAP FIRST ANSWER (queue row 1742). Three git reads and no content comparison: the base's tip, every local head,
 * and the worktree list - the same three facts the full read opens with, so the numbers agree with what the plan will
 * end on instead of estimating. `treeless` is a COUNT of heads no worktree stands on (`worktreeBranches`, the parser
 * the fleet read uses), not a verdict about any of them: nothing here decides that a branch is deletable, and no
 * branch is named. The two list reads are issued TOGETHER (the route fires the base probe beside them): they do not
 * depend on each other, and on this host a sequential pair of them is 300 to 900 ms of nothing.
 * Answers `{ ok, heads, trees, treeless, ms }`; a read that refused says why and the client simply goes on to the full
 * answer.
 */
async function readSweepHeads({ project, git, timeout = 20000 } = {}) {
  const dir = String(project?.path || "").trim();
  const started = Date.now();
  const [heads, listed] = await Promise.all([
    git(dir, ["for-each-ref", "--format=%(refname:short)", "refs/heads"], timeout),
    git(dir, ["worktree", "list", "--porcelain"], timeout),
  ]);
  if (!heads || heads.ok !== true) return { ok: false, why: "git could not list the local heads", ms: Date.now() - started };
  if (!listed || listed.ok !== true) return { ok: false, why: "git could not list the worktrees", ms: Date.now() - started };
  const names = String(heads.out || "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const trees = worktreeBranches(String(listed.out || ""));
  // THE CHEAP STAGE COUNTS WHAT THE PLAN COUNTS, BY THE SAME FUNCTION (queue row 1783). This line used to be its own
  // Set subtraction, a third spelling of "treeless" beside the card's chip and the plan's COUNTS block. It is
  // public/core/no-tree-count.js `splitOf` now - the function the card's chip is fed by - so the number this stage
  // shows while the slow half runs is the number the plan will end on.
  const split = noTreeSplit({ heads: names, trees: trees.map((tree) => tree.branch), at: new Date().toISOString() });
  return { ok: true, why: "", heads: split.heads, trees: trees.length, treeless: split.treeless, ms: Date.now() - started };
}

export function createSweepBranchRoutes({ registry, sendJson, readBody, authorised, getConfig, log = () => {}, liveTrees = null, git = null } = {}) {
  if (!registry) throw new Error("createSweepBranchRoutes needs registry from the composition root");
  if (typeof sendJson !== "function" || typeof readBody !== "function" || typeof authorised !== "function") {
    throw new Error("createSweepBranchRoutes needs sendJson, readBody and authorised from the server's transport");
  }
  const readGit = typeof git === "function" ? git : gitIn;
  const running = typeof liveTrees === "function" ? liveTrees : () => [];

  return async function sweepBranchRoutes(req, res, route, url) {
    if (String(route || "") !== SWEEP_PATH) return false;
    const params = url?.searchParams || new URL(req.url || "/", "http://127.0.0.1").searchParams;
    const name = String((req.method === "GET" ? params.get("project") : "") || "").trim();
    const ask = () => String((getConfig() || {}).token || "");

    if (req.method === "GET") {
      if (!name) {
        sendJson(res, 400, { ok: false, error: "project is required: a sweep measures one project's checkout" });
        return true;
      }
      const project = (registry.projects || []).find((p) => p && p.name === name) || null;
      if (!project) {
        sendJson(res, 404, { ok: false, project: name, error: `unknown project: ${name}` });
        return true;
      }
      if (!String(project.path || "").trim()) {
        sendJson(res, 409, { ok: false, project: name, error: `${name} has no path on this machine, so there is no checkout to sweep` });
        return true;
      }
      // THE CHEAP FIRST ANSWER: three reads, no content comparison, no verdict. Anything else in `stage` (or none at
      // all) is the full dry run below, so an old client and a new one ask the same route.
      if (String(params.get("stage") || "").trim().toLowerCase() === "heads") {
        // THREE READS, ALL OUT AT ONCE: the base probe and the two lists do not depend on each other.
        const [at, heads] = await Promise.all([baseRead(project, readGit), readSweepHeads({ project, git: readGit })]);
        if (!heads.ok) {
          log(`sweep: ${project.name} heads stage refused: ${heads.why}`);
          sendJson(res, 502, { ok: false, stage: "heads", project: project.name, repo: project.path, base: at.base, error: heads.why });
          return true;
        }
        log(`sweep: ${project.name} heads stage in ${heads.ms} ms - ${heads.heads} heads, ${heads.trees} worktrees, ${heads.treeless} treeless`);
        sendJson(res, 200, {
          ok: true,
          stage: "heads",
          project: project.name,
          repo: project.path,
          base: at.base,
          baseSha: at.sha,
          heads: heads.heads,
          trees: heads.trees,
          treeless: heads.treeless,
          ms: heads.ms,
        });
        return true;
      }
      const base = await baseFor(project, readGit);
      const live = running().map((t) => String(t || "").trim()).filter(Boolean);
      const read = await readSweepPlan({
        repo: project.path,
        project: project.name,
        base,
        liveTrees: live,
        liveRunNote: live.length ? `${live.length} tree${live.length === 1 ? "" : "s"} a live run holds, read from this panel's own run cards` : "no live run holds a tree right now, read from this panel's own run cards",
        git: readGit,
      });
      if (!read.ok) {
        log(`sweep: could not read ${project.name}: ${read.why}`);
        sendJson(res, 502, { ok: false, project: project.name, repo: project.path, base, error: read.why, lines: read.lines });
        return true;
      }
      // WHICH ANSWER THIS WAS, in the log and never in the payload (queue row 1849): the plan a reader is shown is
      // identical cold and warm, so the cache's own count belongs where the route's other measurements are said.
      log(`sweep: ${project.name} plan read - ${read.cache.hit} treeless branch${read.cache.hit === 1 ? "" : "es"} served from the fact cache, ${read.cache.miss} measured`);
      sendJson(res, 200, {
        ok: true,
        project: project.name,
        repo: read.payload.repo,
        base: read.payload.base,
        baseSha: read.payload.baseSha,
        // THE INSTANT THE PLAN MEASURED, carried so the card's chip can say how old its own number is: the chip reads
        // this same counts object once a dry run has answered (queue row 1783).
        at: read.payload.at,
        counts: read.payload.counts,
        rows: read.payload.rows,
        lines: read.lines,
        liveRunNote: read.payload.liveRunNote,
        // THE PLAN A PRESS MUST NAME BACK: the rows this dry run measured, tips included. The whole payload is here, so
        // a second press can post it verbatim and the apply loop re-measures every row against the checkout as it is now.
        plan: sweepPressPlan(read.payload),
      });
      return true;
    }

    if (req.method === "POST") {
      if (refuseWrite(req, res, ask(), authorised, sendJson)) {
        return true;
      }
      let body;
      try {
        body = await readBody(req);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String((err && err.message) || err) });
        return true;
      }
      const payload = body && typeof body === "object" ? body : {};
      const project = String(payload.project || "").trim();
      if (!project) {
        sendJson(res, 400, { ok: false, error: "project is required: a sweep removes branches of one project's checkout" });
        return true;
      }
      const found = (registry.projects || []).find((p) => p && p.name === project) || null;
      if (!found) {
        sendJson(res, 404, { ok: false, project, error: `unknown project: ${project}` });
        return true;
      }
      const plan = payload.plan && typeof payload.plan === "object" ? payload.plan : null;
      if (!plan || !Array.isArray(plan.rows)) {
        sendJson(res, 400, {
          ok: false,
          project,
          error: "plan is required: post the plan the dry run answered with, so the press names what the reader was shown - nothing is swept from the current state alone",
        });
        return true;
      }
      // THE PLAN MUST BE THIS PROJECT'S. A plan measured on another checkout (or naming another repo) is refused before
      // a single ref is read: applySweepPlan checks it again, and this is the sentence the bar prints.
      if (String(plan.repo || "").trim() && sweepNorm(plan.repo) !== sweepNorm(found.path)) {
        sendJson(res, 409, { ok: false, project, error: `the plan was measured on ${plan.repo}, not ${found.path} - nothing was removed` });
        return true;
      }
      const base = String(plan.base || "").trim() || (await baseFor(found, readGit));
      const pressed = await applySweepPlan({ repo: found.path, base, plan, include: payload.include, git: readGit });
      const ok = pressed.code === 0;
      log(`sweep: ${project} removed ${pressed.removed}, refused ${pressed.refused}, held ${pressed.held}`);
      sendJson(res, ok ? 200 : 409, {
        ok,
        project,
        repo: found.path,
        base,
        baseSha: pressed.baseSha,
        removed: pressed.removed,
        refused: pressed.refused,
        held: pressed.held,
        lines: pressed.lines,
      });
      return true;
    }

    sendJson(res, 405, { ok: false, error: `${req.method} is not allowed on ${SWEEP_PATH} - use GET ?project=<name> for the plan, POST { project, plan } for the press` });
    return true;
  };
}
