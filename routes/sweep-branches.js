// The sweep's one route: the dry run the board's press draws, and the second press that removes what it named.
//
//   GET  /api/sweep/branches?project=<name>   the plan, with every branch's proof and the lines the CLI prints
//   POST /api/sweep/branches { project, plan } the press: re-measures every row of that plan and removes pile 1
//
// WHY A ROUTE AND NOT A FIELD ON THE SNAPSHOT. A dry run is a read of every local head of one checkout (two to four
// `git` reads per treeless branch), and a press is a WRITE that removes refs. Neither belongs on the board's polling
// path: the header's press asks for one project, once, and the bar draws the answer.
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

/** The one path this module answers, and the row the mount table in server.js matches on. */
export const SWEEP_PATH = "/api/sweep/branches";

/** The base a project's sweep measures "landed" against: its own main on the remote when that ref is here, else the
 *  local one, else origin/main - the command's own default, so a board press and a terminal run on the same checkout
 *  compare against the same line whenever the project names its main. */
async function baseFor(project, git, timeout = 15000) {
  const main = String(project?.mainBranch || "main").trim() || "main";
  for (const candidate of [`origin/${main}`, main, "origin/main"]) {
    const seen = await git(String(project?.path || ""), ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`], timeout);
    if (seen && seen.ok === true && String(seen.out || "").trim()) return candidate;
  }
  return "origin/main";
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
      sendJson(res, 200, {
        ok: true,
        project: project.name,
        repo: read.payload.repo,
        base: read.payload.base,
        baseSha: read.payload.baseSha,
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
      if (!authorised(req, ask())) {
        sendJson(res, 403, { ok: false, error: "bad or missing x-panel-token" });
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
