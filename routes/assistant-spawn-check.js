// The pre-flight a SPAWN gets BEFORE its line is written: would the cut refuse it, and what would fix it.
//
//   GET /api/assistant/spawn-check?task=<id>&project=<name>&tree=<path>&branch=<head branch>&assistantId=<id>&kind=<word>
//     -> { ok, reason, remedy, checks: [{check, code, reason, remedy}], task, project, tree, resolved, treeState, headTree }
//
//   GET  /api/assistant/spawn-check?line=<a raw SPAWN line>&assistantId=<id>
//   POST /api/assistant/spawn-check   { line, assistantId? }
//     -> { ok, reason, remedy, code, checks, line, spec, treeState }
//
// `kind` is the WORD the line would state (`research`, `implementation` or `turnover`). It is optional, and a query
// that leaves it out is answered for the kind the ROW itself records - which is the word the cut holds a line to
// (`kind-mismatch`), so a row filed as `turnover` is checked for the container cut and no other. It changes no field
// a caller must read: the answer is still `ok`, `reason` and `remedy`, and `kind` only decides which cuts are asked.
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
//
// THE HEAD TREE IS ASKED HERE, NOT FIFTEEN MINUTES LATER (queue row 1738). When a landing is started, the question
// that decides whether it can finish cheaply is "who holds the branch it is going to land, and is that tree free".
// The lander answers it after its pre-flight, which is ten to fifteen minutes in and reads as a stuck run. This route
// answers it first: `headTreeStep` below finds the tree that holds the head branch (through `treeOnBranch`, the same
// resolver the lander uses) and judges it with `headTreeBusy`. The board's own per-tree record of a run is a HINT
// there, never the decision: the job store is re-read and the tree's lock is read at the moment of the answer, and a
// record that the store has outlived becomes a NOTE carrying its age. A record that CANNOT be re-checked keeps its
// refusal and prints its age, because that is the sentence a reader can act on. The re-check costs one fs read and
// one pass over the job store the panel already holds - no git child, no remote call, no runs-API round trip.
import { liveJobsInTree } from "../lib/jobs.js";
import {
  headTreeBusy,
  recordedBusyOf,
  resolveExistingTarget,
  treeLockOf,
  treeOnBranch,
  treeRowFor,
  TREE_RESOLVE_REMEDY,
  worktreeRowsOf,
} from "../lib/spawn-target.js";
import { SPAWN_LINE_SHAPE } from "../lib/spawn-line.js";

export const SPAWN_CHECK_PATH = "/api/assistant/spawn-check";

// The remedy for a tree the cut cannot resolve is the RESOLVER's own sentence (lib/spawn-target.js), so the route and
// the line's dry run print one fix rather than two paraphrases of it.
const RESOLVE_REMEDY = TREE_RESOLVE_REMEDY;

const sameKey = (a) => String(a ?? "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const ownsPath = (project, at) => {
  const root = sameKey(project?.path);
  const key = sameKey(at);
  return Boolean(root && key && (key === root || key.startsWith(`${root}/`)));
};

/**
 * THE HEAD TREE, JUDGED AT THE CUT (queue row 1738).
 *
 * One project's worktree list names every checkout and its branch, so `treeOnBranch` answers "which OTHER tree is on
 * the branch this cut is about" without a git child (the resolver already pays for that read) and without asking the
 * remote. The tree it names is then judged by `headTreeBusy`: the job store at this moment, the tree's own lock file,
 * and the board's per-tree record as a hint whose age travels with it.
 *
 * `reads` is the test seam and nothing else - the route uses the panel's own reads (`worktreeRowsOf`, `treeLockOf`,
 * `assistant.jobs.list()`, `assistant.getRows()`), so the pre-flight and the panel cannot answer from two sources.
 * @returns {Promise<{branch:string, tree:object, check:object|null, answer:object}|null>} null when no tree holds it
 */
async function headTreeStep({ assistant, project = null, tree = null, branch = null, reads = null, now = Date.now() } = {}) {
  const asked = String(tree || "").trim();
  if (!asked || !project?.path) return null;
  const listRows = typeof reads?.worktreeRows === "function" ? reads.worktreeRows : worktreeRowsOf;
  // A read that throws is "nobody could tell", never an empty list: the two answers a refusal must not merge.
  const rows = await Promise.resolve()
    .then(() => listRows(project))
    .catch(() => null);
  if (!Array.isArray(rows) || !rows.length) return null;
  const mine = treeRowFor(rows, asked);
  const want = String(branch || mine?.branch || "").trim();
  if (!want) return null;
  const head = treeOnBranch({ rows, branch: want, exclude: asked });
  if (!head) return null;
  let live = [];
  let liveRead = "ok";
  try {
    const list = typeof reads?.liveJobs === "function" ? reads.liveJobs() : assistant.jobs.list();
    live = liveJobsInTree(list || [], head.path);
  } catch {
    liveRead = "unreadable";
  }
  let lock = null;
  try {
    const lockOf = typeof reads?.lock === "function" ? reads.lock : treeLockOf;
    lock = await Promise.resolve(lockOf(head.path));
  } catch {
    lock = null;
  }
  let recorded = null;
  try {
    const boardRows = typeof reads?.rows === "function" ? reads.rows() : assistant.getRows();
    recorded = recordedBusyOf(treeRowFor(boardRows || [], head.path));
  } catch {
    recorded = null;
  }
  const check = headTreeBusy({ branch: want, tree: head, live, lock, recorded, liveRead, now });
  const one = Array.isArray(live) ? live[0] : null;
  return {
    branch: want,
    tree: head,
    check,
    answer: {
      branch: want,
      path: head.path,
      code: check?.code || null,
      judgedBy: check?.judgedBy || null,
      locked: Boolean(lock?.locked),
      live: one ? { id: one.id || null, runId: one.runId || null, thread: one.thread || null, status: one.status || null } : null,
      recorded: recorded
        ? { at: recorded.at || null, minutes: ageOf(recorded.at, now), why: recorded.why || null }
        : null,
    },
  };
}

// The age of a record in whole minutes, for the machine-readable answer (the sentence uses lib/spawn-target.js's own).
const ageOf = (at, now) => {
  const then = Date.parse(String(at ?? ""));
  return Number.isFinite(then) ? Math.max(0, Math.round((Number(now) - then) / 60_000)) : null;
};

/**
 * The cut's answer with the head-tree check folded in. A refusal from the head tree stops the line the same way the
 * row, lane and tree checks do; a NOTE (a record the job store has outlived) leaves `ok` alone and rides in
 * reason/remedy, exactly as every other `allowed: true` check in this panel does.
 */
function withHeadTree(out, head) {
  if (!out || !head?.check) return head ? { ...out, headTree: head.answer } : out;
  const checks = [...(Array.isArray(out.checks) ? out.checks : []), head.check];
  if (head.check.allowed === true) {
    return {
      ...out,
      checks,
      reason: out.reason || head.check.reason,
      remedy: out.remedy || head.check.remedy,
      headTree: head.answer,
    };
  }
  const first = out.ok === false && out.reason ? { reason: out.reason, remedy: out.remedy } : { reason: head.check.reason, remedy: head.check.remedy };
  return { ...out, ok: false, reason: first.reason, remedy: first.remedy, checks, headTree: head.answer };
}


export function createSpawnCheckRoutes({ assistant, getProjects = null, config = {}, sendJson, readBody = null, authorised, headTreeReads = null } = {}) {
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
      // THE HEAD TREE, for a line that names one: `spawnLineCheck` measured the tree it resolved, so the branch and
      // the path are already on the answer and nothing here re-resolves them.
      const at = String(out?.treeState?.path || "").trim();
      const head = at
        ? await headTreeStep({
            assistant,
            project: projectsOf().find((p) => ownsPath(p, at)) || null,
            tree: at,
            branch: String(out?.treeState?.branch || "").trim() || null,
            reads: headTreeReads,
          })
        : null;
      sendJson(res, 200, { ...withHeadTree(out, head), assistantId: askingId || null });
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
      // THE WORD THE LINE WOULD STATE (queue row 1764). It decides which cut is answered: a `turnover` word (or a
      // row that records one) is the container cut, whose branch may already have landed; a standing tree's recorded
      // kind is compared to it. Absent, the row's own kind answers, and a SPAWN with neither is checked as before.
      kind: String(url.searchParams.get("kind") || "").trim() || null,
      // THE ROW FORM THE LINE WOULD USE (queue row 1794). A `ROW <id>` line links the row and files under NO campaign
      // key, so the container it would stand on is the project's own branch for an UNKEYED cut - and a check that
      // asked for `task <assistant>#<id>` planned a different container and answered ok (measured 2027-01-01 11:41Z).
      // `rowToken=1` says the line carries `ROW`, exactly as the line form reads it out of the parsed line.
      rowToken: String(url.searchParams.get("rowToken") || "").trim() === "1",
    });
    // THE HEAD TREE: which OTHER tree is on the branch this cut is about, and is it busy at this moment. `branch=`
    // names the head branch when it is not the named tree's own (a landing started here for a PR whose head a
    // different tree holds); with no branch named, the tree's own branch is the question, and a tree that owns the
    // branch it is on has no other holder, so the answer is "nobody" and the line is unchanged.
    const headAt = resolved?.path || tree || null;
    const head = await headTreeStep({
      assistant,
      project: named || projects.find((p) => ownsPath(p, headAt)) || null,
      tree: headAt,
      branch: String(url.searchParams.get("branch") || "").trim() || null,
      reads: headTreeReads,
    });
    const answered = withHeadTree(out, head);
    sendJson(res, 200, {
      ...answered,
      task: task || null,
      project: project || resolved?.project || null,
      tree: resolved?.path || null,
      resolved: resolved ? { asked: resolved.asked || tree, path: resolved.path, branch: resolved.branch || null, project: resolved.project || null } : null,
    });
    return true;
  };
}
