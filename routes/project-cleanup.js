// The cleanup route behind the project card's chip.
//
//   POST /api/projects/:id/cleanup   { dryRun: true }   -> the plan, and the page it wrote
//   POST /api/projects/:id/cleanup   { dryRun: false }  -> the plan applied, what each row did, and the page
//
// WHY A ROUTE and not another field on the snapshot: a plan is a READ of every tree of one project (a `git status`,
// a `rev-list` and a `git cherry` per tree), and an apply is a WRITE that removes worktrees and writes refs. Neither
// belongs on the board's polling path. The chip asks for one project, on a press, and the answer carries everything
// the bar and the page need.
//
// `dryRun` is OPT-IN to the write: anything that is not the literal `false` is a dry run, so a caller that forgets
// the flag cannot delete a tree by accident. `removalsOnly: true` makes an APPLY act only on `remove` rows: every
// merge row becomes a keep whose reason says the run was removals-only. `olderThanHours` overrides the plan's own
// 24 h age floor (a fixture's commits are seconds old; a reader may narrow or open the floor).
//
// The route owns the wire shape and the status codes only. The plan is lib/cleanup-plan.js, the measuring and the
// acts are lib/cleanup-run.js, the remover is lib/worktree-remove.js (injected by the composition root, which owns
// the platform and the panel's own switches), and the page is lib/cleanup-report.js.
import { applyCleanup, readCleanup } from "../lib/cleanup-run.js";
import { renderCleanupReport, reportRelPath, writeCleanupReport } from "../lib/cleanup-report.js";
import { refuseWrite } from "../lib/http/transport.js";

/** The prefix the server's mount table matches on, and the one path this module answers. */
export const CLEANUP_PREFIX = "/api/projects/";
export const CLEANUP_PATH_RE = /^\/api\/projects\/([^/]+)\/cleanup$/;

export function createProjectCleanupRoutes({
  getConfig = () => ({}),
  registry,
  jobs = null,
  locks = null,
  removeTree,
  sendJson,
  readBody,
  authorised,
  log = () => {},
  ownPath = () => process.cwd(),
  platform = process.platform,
  onApplied = () => {},
  // The assistant queues, flattened to `{ id, state, worktree }` rows: a task that is still open (queued, running,
  // ready or parked) holds its tree against cleanup. A function is asked per request; an array is read directly;
  // a null answer means "queues were not read", and the planner then keeps its pre-queue rules.
  queueTasks = null,
} = {}) {
  if (!registry) throw new Error("createProjectCleanupRoutes needs registry from the composition root");
  if (typeof sendJson !== "function" || typeof readBody !== "function" || typeof authorised !== "function") {
    throw new Error("createProjectCleanupRoutes needs sendJson, readBody and authorised from the server's transport");
  }

  return async function projectCleanupRoutes(req, res, route, url) {
    const match = CLEANUP_PATH_RE.exec(String(route || ""));
    if (!match) return false;
    if (req.method !== "POST") {
      sendJson(res, 405, { error: `${req.method} is not allowed on ${route} - use POST with { dryRun }` });
      return true;
    }
    const name = decodeURIComponent(match[1]);
    // The live config, asked for per request: POST /api/reload replaces the object and the token lives on it.
    if (refuseWrite(req, res, (getConfig() || {}).token, authorised, sendJson)) {
      return true;
    }
    const body = await readBody(req).catch(() => ({}));
    const dryRun = body?.dryRun !== false;
    const removalsOnly = body?.removalsOnly === true;
    // Absent, or not a number, keeps the plan's own default: this route never invents a floor of its own.
    const olderThanHours = Number.isFinite(Number(body?.olderThanHours)) ? Math.max(0, Number(body.olderThanHours)) : undefined;
    const project = (registry.projects || []).find((p) => p.name === name) || null;
    if (!project) {
      sendJson(res, 404, { error: `unknown project: ${name}` });
      return true;
    }

    let tasks = null;
    try {
      tasks = typeof queueTasks === "function" ? queueTasks() : queueTasks;
    } catch (e) {
      tasks = null;
      log(`cleanup: the task queues could not be read for ${project.name} (${String((e && e.message) || e)}) - open queue rows are not named`);
    }
    const read = await readCleanup({ project, jobs, locks, ownPath: ownPath(), olderThanHours, queueTasks: tasks });
    if (!read.ok) {
      log(`cleanup: could not read ${project.name}: ${read.error}`);
      sendJson(res, 502, { project: project.name, dryRun, error: read.error });
      return true;
    }

    const at = new Date();
    if (dryRun) {
      // A dry run still leaves the page behind: the first press has to produce something the reader can open, and
      // the plan is written by the same renderer the apply uses.
      const reportPath = reportRelPath(at);
      const html = renderCleanupReport({ project, plan: read.plan, run: null, at, reportPath });
      const written = await writeCleanupReport({ repo: project.path, html, at });
      sendJson(res, 200, {
        ok: true,
        project: project.name,
        dryRun: true,
        removalsOnly,
        plan: read.plan,
        report: written.ok ? { path: written.path, absPath: written.absPath, bytes: written.bytes, error: null } : { path: null, absPath: null, bytes: 0, error: written.error },
      });
      return true;
    }

    // THE PAGE IS WRITTEN WHATEVER THE ACT RETURNED. An apply that stops - a throw inside one tree's act, a plan the
    // run refuses - used to answer 500 and write nothing, which left the reader with a pressed button, no page and
    // no sentence. The run cannot answer for rows it never reached, so the page says that in the row's own words and
    // the answer carries the same sentence. `applyCleanup` already catches a row's own throw; this is the last net
    // for anything the loop itself could raise.
    let run;
    try {
      run = await applyCleanup({
        project,
        plan: read.plan,
        jobs,
        locks,
        removeTree,
        platform,
        onLog: log,
        now: at,
        removalsOnly,
      });
    } catch (e) {
      const msg = String((e && e.message) || e);
      log(`cleanup: ${project.name}: the apply stopped before it could answer: ${msg}`);
      // Only the rows the plan would have ACTED on are unrecorded; a keep or a skip is still the plan's own answer, and
      // saying it failed would be a second false sentence in the page written to stop false sentences.
      const acted = { remove: 0, merge: 0, keep: 0, skip: 0, failed: 0 };
      const rows = (read.plan.rows || []).map((row) => {
        acted[row.verdict] = (acted[row.verdict] || 0) + 1;
        if (row.verdict === "remove" || row.verdict === "merge") {
          acted.failed += 1;
          return { ...row, result: { acted: false, ok: false, step: "the apply", git: msg, why: `the run stopped before this row was recorded: ${msg}` } };
        }
        return { ...row, result: { acted: false, ok: true, why: row.reason } };
      });
      run = { ok: false, error: `the apply stopped before it could answer: ${msg}`, main: read.plan.main, rows, counts: acted };
    }
    const reportPath = reportRelPath(at);
    const html = renderCleanupReport({ project, plan: read.plan, run, at, reportPath });
    const written = await writeCleanupReport({ repo: project.path, html, at });
    const report = written.ok
      ? { path: written.path, absPath: written.absPath, bytes: written.bytes, error: null }
      : { path: null, absPath: null, bytes: 0, error: written.error };
    if (!run.ok) {
      log(`cleanup: ${project.name}: ${run.error}`);
      sendJson(res, 500, { project: project.name, dryRun: false, error: run.error, plan: read.plan, report });
      return true;
    }
    // The board only repaints rows it is told about: a removed tree needs the same `drop` event the row's x sends,
    // and a merge writes a ref no row carries yet. The composition root owns both, so it is told here.
    try {
      onApplied({ project: project.name, rows: run.rows });
    } catch (e) {
      log(`cleanup: the board could not be told about ${project.name}'s run (${String((e && e.message) || e)})`);
    }
    sendJson(res, 200, {
      ok: true,
      project: project.name,
      dryRun: false,
      removalsOnly,
      plan: read.plan,
      run: { rows: run.rows, counts: run.counts, main: run.main },
      report,
    });
    return true;
  };
}
