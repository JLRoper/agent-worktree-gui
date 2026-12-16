// The pre-flight a SPAWN gets BEFORE its line is written: would the cut refuse it, and what would fix it.
//
//   GET /api/assistant/spawn-check?task=<id>&project=<name>&tree=<path>&assistantId=<id>
//     -> { ok, reason, remedy, checks: [{check, code, reason, remedy}], task, project, tree, resolved, treeState }
//
//   GET  /api/assistant/spawn-check?line=<a raw SPAWN line>&assistantId=<id>
//   POST /api/assistant/spawn-check   { line, assistantId? }
//     -> { ok, reason, remedy, code, checks, line, spec, treeState }
//
// THE LINE FORM IS THE ONE A WRITER USES. `Assistant#spawnLineCheck` parses the raw line with the harvest's own
// `parseActions`, builds the cut's own spec (`spawnSpecFromAction`), asks the cut's own gates (`spawnSpecPrep`), and
// runs the cut's own row/lane/project/caps checks (`cutForRow` with `dryRun: true`), the reuse rule
// (`reuseDecision`) and the IN-tree checks (`resolveExistingTarget` + `spawnCheck`). Nothing is cut, journalled or
// carded: `ok` is exactly "the cut would take this line", and a refusal is the sentence the cut would give, with the
// remedy the cut would print.
//
// `treeState` is the NAMED TREE measured by `Assistant#spawnCheck`: `{path, branch, ahead, dirty, files, behind,
// mainRef, read, source, baseCheckout, holder}`. `ahead` is the commits the tree holds that the project's main does
// not, `dirty` the uncommitted files and `files` their paths, `holder` the live run standing in it (null when free),
// and `source` which read produced them ("git", "board row", or "unmeasured"). A dirty tree with no live run answers
// `ok: true` with a `tree_dirty` warning naming those files (queue row 989); the counts are quoted in `reason`/`checks`
// as well, and the object is there so a caller never has to parse a sentence to get a number.
//
// Why the route exists: on 2026-11-21 a SPAWN naming parked row 184 was refused with "task #184 is parked" AFTER the
// manager had already told the reader the run had started, and the same evening two SPAWNs were cut inside worktrees
// that still held unlanded commits. Every one of those answers was knowable before the line. The panel answered
// only at the cut, so the assistant wrote a line it could not check and the reader was told a thing that was not
// true.
//
// THE TASK FORM ASKS THE CUT'S FILE-OVERLAP TEST TOO (queue row 1143). A row asked with no tree is a FRESH cut, and
// the answer runs `cutLaneCheck` - the method `cutObstacleCheck` runs at the cut - over the row's own `files` and the
// live trees, so `ok`, `reason` and `remedy` are the cut's own words and a recorded `laneAllow` stays a note. A tree
// named on the query is the SPAWN IN shape, where the cut applies no lane to a tree that already stands.
//
// READ ONLY, by construction and on purpose: this module reads the queue file, the job store and the scanned rows,
// and nothing else. It starts nothing, writes nothing, cuts nothing and touches no state - the same restriction the
// digest's read route lives under. `ok` is exactly "the cut would accept this", and the checks it reports are
// the cut's own functions (lib/spawn-check.js), not a second opinion that could drift: the row check is
// `Assistant#spawnTaskRefusal`'s body, the held-tree check is the lookup `jobs.create` refuses on, the unlanded-work
// note reads the row through `unfinishedTree`, the function the reuse recommendation decides with, and the LANE
// check is `laneRefusal` over `taskLaneHolders` - the same sentence the digest prints as `SKIP:` and the cut throws.
// A lane a person explicitly allowed is a NOTE (`ok: true`, `code: "lane_allowed"`), naming who allowed it and which
// file, because that is what the recorded exception is for.
//
// A tree is resolved by the cut's own resolver (`lib/spawn-target.js`), so a path, a worktree directory name and a
// branch all mean here what they mean in a `SPAWN IN` line. A tree the resolver cannot find is answered as a
// refusal, because that is what the cut would do.
import { resolveExistingTarget, TREE_RESOLVE_REMEDY } from "../lib/spawn-target.js";
import { SPAWN_LINE_SHAPE } from "../lib/spawn-line.js";

export const SPAWN_CHECK_PATH = "/api/assistant/spawn-check";

// The remedy for a tree the cut cannot resolve is the RESOLVER's own sentence (lib/spawn-target.js), so the route and
// the line's dry run print one fix rather than two paraphrases of it.
const RESOLVE_REMEDY = TREE_RESOLVE_REMEDY;

export function createSpawnCheckRoutes({ assistant, getProjects = null, config = {}, sendJson, readBody = null, authorised } = {}) {
  if (!assistant) throw new Error("createSpawnCheckRoutes needs the Assistant instance");
  if (typeof sendJson !== "function" || typeof authorised !== "function") {
    throw new Error("createSpawnCheckRoutes needs sendJson and authorised from the server's transport");
  }
  const projectsOf = () => {
    if (typeof getProjects === "function") return getProjects() || [];
    if (typeof assistant.getProjects === "function") return assistant.getProjects() || [];
    return [];
  };
  return async function spawnCheckRoutes(req, res, route, url) {
    if (route !== SPAWN_CHECK_PATH) return false;
    if (req.method !== "GET" && req.method !== "POST") {
      sendJson(res, 405, { error: `${req.method} is not allowed on ${route}` });
      return true;
    }
    if (!authorised(req, config.token)) {
      sendJson(res, 403, { error: "bad or missing x-panel-token" });
      return true;
    }
    // ---- the LINE form: one raw SPAWN line, read exactly as the harvest reads it --------------------------------
    let payload = {};
    if (req.method === "POST") {
      if (typeof readBody !== "function") {
        sendJson(res, 500, { ok: false, error: "this panel's transport cannot read a body, so the line form is unavailable" });
        return true;
      }
      try {
        const body = await readBody(req);
        payload = body && typeof body === "object" ? body : {};
      } catch (e) {
        sendJson(res, 400, { ok: false, error: `the body could not be read: ${String(e?.message || e)}` });
        return true;
      }
    }
    const rawLine = req.method === "POST" ? payload.line : url.searchParams.get("line");
    const askingId = String((req.method === "POST" ? payload.assistantId : url.searchParams.get("assistantId")) || "").trim();
    if (rawLine !== undefined && rawLine !== null && String(rawLine).trim()) {
      const out = await assistant.spawnLineCheck({ line: String(rawLine), assistantId: askingId || null });
      sendJson(res, 200, { ...out, assistantId: askingId || null });
      return true;
    }
    if (req.method === "POST") {
      // A POST is the line form and nothing else: a body with no line is the request's mistake, not a task query.
      sendJson(res, 400, {
        ok: false,
        error: "pass { line: \"SPAWN ...\" }: the POST form dry-runs one raw SPAWN line",
        remedy: `write the line in the grammar's order: ${SPAWN_LINE_SHAPE}`,
      });
      return true;
    }
    const task = String(url.searchParams.get("task") || "")
      .replace(/^#/, "")
      .trim();
    const tree = String(url.searchParams.get("tree") || "").trim();
    const project = String(url.searchParams.get("project") || "").trim();
    const assistantId = askingId;
    if (!task && !tree) {
      sendJson(res, 400, {
        ok: false,
        error: "pass line=<a raw SPAWN line>, task=<id>, tree=<path>, or both: a SPAWN with no row and no tree is checked by neither",
      });
      return true;
    }
    if (task && !/^\d+$/.test(task)) {
      sendJson(res, 400, {
        ok: false,
        error: `task is a queue row id (a whole number, with or without #) - got ${JSON.stringify(task)}`,
      });
      return true;
    }
    const projects = projectsOf();
    const named = project ? projects.find((p) => String(p.name).toLowerCase() === project.toLowerCase()) || null : null;
    if (project && !named) {
      const reason = `unknown project: ${project}`;
      sendJson(res, 200, {
        ok: false,
        reason,
        remedy: "name a project the panel has (GET /api/state lists them), or leave the project out and pass the tree's own path",
        checks: [{ check: "tree", code: "project-unknown", reason, remedy: RESOLVE_REMEDY }],
        task: task || null,
        project,
        tree: tree || null,
        resolved: null,
      });
      return true;
    }
    let resolved = null;
    if (tree) {
      resolved = await resolveExistingTarget({ target: tree, project: named, projects });
      if (!resolved.ok) {
        sendJson(res, 200, {
          ok: false,
          reason: resolved.error,
          remedy: RESOLVE_REMEDY,
          checks: [{ check: "tree", code: resolved.reason || "tree-unresolved", reason: resolved.error, remedy: RESOLVE_REMEDY }],
          task: task || null,
          project: project || null,
          tree,
          resolved: null,
        });
        return true;
      }
    }
    // The checks themselves: the cut's own functions, on the resolved tree. `spawnCheck` is ASYNC because the
    // disruption re-issue is allowed only on the runs API's own DEAD verdict (queue row 323), and the route awaits
    // that read rather than answering from the card's stale word.
    const out = await assistant.spawnCheck({
      assistantId: assistantId || null,
      taskId: task || null,
      project: project || resolved?.project || null,
      tree: resolved?.path || null,
    });
    sendJson(res, 200, {
      ...out,
      task: task || null,
      project: project || resolved?.project || null,
      tree: resolved?.path || null,
      resolved: resolved ? { asked: resolved.asked || tree, path: resolved.path, branch: resolved.branch || null, project: resolved.project || null } : null,
    });
    return true;
  };
}
