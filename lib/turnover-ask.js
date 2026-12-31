// THE ASK AT THE CUT: what the panel does when a project's turnover policy puts the feature's new branch on the
// permission card.
//
// MEASURED (job 2dc01973): `lib/jobs.js makeWorktree` raised the card and threw, `create()` recorded the throw as a
// FAILED RUN, and the queue row was linked to that run and requeued 0.5 s later reading "the run ended failed with no
// final message". Nothing was cut, no tree and no commits existed, the card the message named was already gone from
// `/api/approvals`, and the row sat queued with nothing left to resume.
//
// The ask is not a failure, so this module carries the three halves that make the card the row's continuation:
//
//   permissionStateOf   the ONE read of a permission record's state, for the queue's `permission` hold;
//   resumeRowAfterAsk   an ALLOWED record restarts the SAME row as a fresh cut, through the ordinary spawner;
//   allowTurnoverAsk    the container is cut, joined to the project's list, and that row restarted under it.
//
// A deny and an expiry need no code on the answer path: the record stops being pending, the row's hold reads false and
// `settleTasks` (lib/assistant/queue.js) returns it to `queued` with the record's own reason. That is why no answer -
// yes, no or silence - can turn into a failed run.
//
// The module owns no HTTP and no git of its own: `jobs.cutTurnoverTreeFor` cuts, `assistant.startSpawn` starts, and the
// composition root hands both in. A test drives the real function over a fabricated project and a real queue file.
import { readQueueFile } from "./assistant/queue.js";
// THE ROW CHECK BEFORE THE TREE (queue row 1799). The container this answer cuts is a worktree, and a worktree cut for
// a line that cannot start is a tree nobody owns - so the row is asked first, with the ONE sentence the cut throws
// (lib/spawn-check.js), and the sentence a refusal is read as is that module's own.
import { liveRunsOfRow, rowRefusal, sentenceOf } from "./spawn-check.js";
// What holds a tree is a RUN, and a run's own directory is the store's answer (lib/job-trees.js), not `cwd` guessed
// from a record. Both are leaves: this module still holds no process, no git and no store of its own.
import { jobTreePath } from "./job-trees.js";
import { isLiveJobStatus } from "./live-status.js";

/** The code `makeWorktree` throws an ask with, and the one `create()` turns into `{ asked: true }` instead of a failure. */
export const TURNOVER_ASK_CODE = "turnover-ask";

/** The answer sentence a row's reason gets when an allowed record restarts it. */
export const ASK_ALLOWED_REASON = "the turnover branch was allowed - the cut starts again on this row";

/**
 * THE FRESH-BASE CARD'S OWN HEADLINE (queue row 1684). A fresh-base ask is a question about a BASE: the checkout and
 * its upstream disagree, so the panel asks which commit the new tree should start from. It grants nothing
 * (`grants: false`) and writes nothing to a remote, yet the dock drew every ask it did not recognise with the push
 * guard's sentence - "a push from this worktree: <project> is local-only" - so a card that stashes nothing and pushes
 * nothing was read as a stash about to happen in the reader's own checkout, and the reader said so.
 *
 * The sentence is one dock head (11px, one line), so it names the question and the project and stops there: the
 * comparison's own finding (behind / ahead / uncommitted files) is the card's BODY, carried on the record's
 * `description`, so a long finding never crowds the head.
 */
export function freshBaseAskTitle({ project = "" } = {}) {
  const name = String(project || "").trim() || "this project";
  return `${name}: main is not fresh - choose the base the new tree starts from`;
}


/**
 * One permission record's state, in the four facts a hold and a reason need.
 *
 *   { pending: true }                                  the question is still on the panel: the row waits
 *   { pending: false, expired, choice, by, why }       it was answered, denied or swept: the row is released
 *
 * Three shapes of `status` are read, because they are three different facts: `pending` (still open), `answered` (a
 * decision, `by: "timeout"` when nobody answered inside the window) and `unknown` (the record is gone - the panel was
 * restarted, or it was swept before this row was read). The last one is an EXPIRY, not a hold: a record nothing can
 * answer must never keep a row parked for ever.
 */
export function permissionStateOf(status) {
  const s = status && typeof status === "object" ? status : {};
  const state = String(s.status || "").trim().toLowerCase();
  if (state === "pending") return { pending: true, choice: null, expired: false, by: null, why: "waiting for your answer" };
  if (state === "answered") {
    const by = String(s.by || "").trim() || null;
    const why = String(s.why || "").trim();
    const expired = by === "timeout" || /no answer inside the window/i.test(why);
    return { pending: false, choice: String(s.choice || "").trim() || null, expired, by, why };
  }
  return {
    pending: false,
    choice: null,
    expired: true,
    by: null,
    why: "the permission record is gone - the panel was restarted, or the question was swept",
  };
}

// HOW A ROW ID IS SCOPED: an id is a number in ONE assistant's queue, never a key over every queue. Measured 2026-12-02:
// Assistant #3's row 872 and Assistant #2's row 872 are two different tasks, and the card that asked for #872 picked
// the first queue the walk reached - #2's - released that row and restarted it, so #3's cut ran in #2's feature
// container (`20261201_0429_integrationAgent`) and the ROW rule then refused a second tree four times over #3's 860.
// The asking assistant is carried on the record's closure and read here; an id that cannot be scoped chooses nothing.

const treeOf = (row) => String(row?.worktree || "").trim() || "(no tree)";

/** One line per queue that holds the id: the row and the tree that row names, so a refusal can show both. */
const holderLines = (holders) =>
  holders.map((h) => `#${h.task.id} in ${h.name}'s queue (tree ${treeOf(h.task)})`).join(" and ");

/** Every queue that holds one row id, with the row each queue names. Empty when none does. Read only. */
export function rowHolders(assistant, rowId) {
  const id = Number(rowId);
  if (!Number.isFinite(id) || id <= 0) return [];
  const records = Array.isArray(assistant?.assistants) ? assistant.assistants : [];
  const out = [];
  for (const rec of records) {
    if (!rec) continue;
    let task = null;
    try {
      task = (readQueueFile(assistant.queuePathOf(rec)).tasks || []).find((t) => Number(t?.id) === id) || null;
    } catch {
      task = null;
    }
    if (task) out.push({ id: String(rec.id), name: String(rec.name || rec.id), task });
  }
  return out;
}

/**
 * The row an answered cut restarts, read against the ASKING assistant's queue and no other.
 *
 * `assistantId` is the assistant whose turn wrote the SPAWN that asked (carried on the permission record's resume
 * closure, like every other field of the cut). Three answers:
 *
 *   { owner, refusal: "" }       the asking assistant's queue holds the id: this is the row to restart
 *   { owner: null, refusal }     the id is in another queue, or in more than one and the record names none: refuse,
 *                                naming the row AND the tree of every queue that holds it
 *   { owner: null, refusal: "" } there is no row id to resolve (an invalid id), which the caller words itself
 *
 * A missing or unknown asking assistant is a REFUSAL, never a fallback to Assistant #1: an id that cannot be scoped
 * must never choose a tree, because the tree it chooses belongs to somebody else's work.
 *
 * @returns {{owner: {id:string, name:string, task:object}|null, refusal: string}}
 */
export function rowScope(assistant, rowId, { assistantId = null } = {}) {
  const id = Number(rowId);
  if (!Number.isFinite(id) || id <= 0) return { owner: null, refusal: "" };
  const records = Array.isArray(assistant?.assistants) ? assistant.assistants : [];
  const wanted = String(assistantId || "").trim();
  const holders = rowHolders(assistant, id);
  if (wanted) {
    const rec = records.find((a) => a && String(a.id) === wanted) || null;
    if (!rec) {
      return {
        owner: null,
        refusal: holders.length
          ? `the cut names ${wanted}, which this panel has no assistant for, so row #${id} cannot be scoped to a queue: ${holderLines(holders)} - a row id is read against the asking assistant's queue, and an id that cannot be scoped never chooses a tree`
          : `the cut names ${wanted}, which this panel has no assistant for, so row #${id} has no queue to be read against - nothing was restarted`,
      };
    }
    const held = holders.find((h) => h.id === String(rec.id)) || null;
    if (held) return { owner: { id: held.id, name: held.name, task: held.task }, refusal: "" };
    return {
      owner: null,
      refusal: holders.length
        ? `row #${id} is not in ${rec.name || rec.id}'s queue, the queue that asked: ${holderLines(holders)} - ids are per assistant, so the cut's row is read against its own queue and no other`
        : `row #${id} is not in ${rec.name || rec.id}'s queue, and no queue holds it - it was moved or deleted while the card waited`,
    };
  }
  return {
    owner: null,
    refusal: holders.length
      ? `the cut names no assistant, so row #${id} cannot be scoped to a queue: ${holderLines(holders)} - a row id that cannot be scoped never chooses a tree`
      : `the cut names no assistant and no queue holds row #${id} - nothing was restarted`,
  };
}

/**
 * Which assistant's queue holds one row id, asked of the queue the cut names and no other.
 *
 * @returns {{id: string, name: string, task: object}|null}
 */
export function queueOwnerOf(assistant, rowId, options = {}) {
  return rowScope(assistant, rowId, options).owner;
}

/**
 * An allowed card restarts the SAME row as a fresh cut.
 *
 * The park is a hold, and a SPAWN is not what releases a hold (lib/spawn-check.js refuses a parked row by name), so the
 * row is moved back to `queued` first - with the answer as its reason - and only then handed to the ordinary spawner.
 * That order matters: `startSpawn` refuses a parked row before anything is cut, so a resume that skipped the release
 * would do nothing at all and the card would close on an empty board.
 *
 * `prompt` is the text the first cut was asked with. It travels with the permission record for the life of the record,
 * which is the life of this process; a record that outlived it cannot be answered either. The row's own detail is the
 * fallback only for a caller that could not hand the text over.
 *
 * @returns {{ok: boolean, row: number|null, job?: string|null, thread?: string|null, skipped?: boolean, error?: string}}
 */
export async function resumeRowAfterAsk({ assistant, rowId, assistantId = null, project = "", prompt = "", todos = [], extra = {} } = {}) {
  const id = Number(rowId);
  if (!Number.isFinite(id) || id <= 0) {
    return { ok: false, skipped: true, row: null, error: "the cut named no queue row, so there is nothing to restart" };
  }
  if (!assistant || typeof assistant.startSpawn !== "function") {
    return { ok: false, row: id, error: "this panel cannot start agents, so the answered row cannot be restarted here" };
  }
  // THE ASKING ASSISTANT'S QUEUE AND NO OTHER. The record's resume closure carries the assistant whose turn wrote the
  // cut; without it the id cannot be scoped, and an unscoped id must not release or restart anybody's row. A refusal
  // here names the queues that DO hold the number, with the tree each of their rows names.
  const scope = rowScope(assistant, id, { assistantId });
  if (!scope.owner) return { ok: false, row: id, error: scope.refusal || `row #${id} is not in any queue - it was moved or deleted while the card waited` };
  const owner = scope.owner;
  const text = String(prompt || "").trim() || String(owner.task.detail || "").trim() || String(owner.task.title || "").trim();
  if (!text) return { ok: false, row: id, error: `row #${id} carries no text to cut a tree from` };
  let freed = null;
  try {
    freed = assistant.queueMutate(owner.id, "state", { id, state: "queued", reason: ASK_ALLOWED_REASON }, { by: "panel" });
  } catch (e) {
    return { ok: false, row: id, error: `#${id} could not be released from its park: ${String((e && e.message) || e)}` };
  }
  if (!freed || freed.ok === false) return { ok: false, row: id, error: (freed && freed.error) || `#${id} could not be released from its park` };
  // THE SHAPE OF LINE THAT ASKED, NOT ONE THAT LOOKS LIKE IT. A `ROW <id>` cut links its row and files under NO
  // campaign key (queue row 891), so its resume names the token it used; a leading-id cut keeps its campaign key.
  // Restarting a ROW cut as `task <id>` would file it under the very key the token exists to leave alone.
  const rowOnly = extra && typeof extra === "object" && extra.rowOnly === true;
  const spec = {
    target: String(project || "").trim(),
    project: String(project || "").trim() || null,
    existing: false,
    ...(rowOnly ? { rowId: id } : { taskId: id }),
    assistantId: owner.id,
    prompt: text,
  };
  // THE ASK'S OWN CUT, carried back to the restart: the KIND the line stated, the parent it named, the phrase and the
  // landing key. The row's file does not hold them (they were written on the SPAWN line), so an answered card that
  // restarted without them would cut a different tree - or, now that the kind is required, refuse the row outright.
  for (const [key, value] of Object.entries(extra && typeof extra === "object" ? extra : {})) {
    if (value === null || value === undefined || value === "") continue;
    spec[key] = value;
  }
  if (Array.isArray(todos) && todos.length) spec.todos = todos.map(String);
  try {
    const job = await assistant.startSpawn(spec, { source: "turnover-allow", assistantId: owner.id });
    if (!job?.id) return { ok: false, row: id, error: `#${id} was released, but the cut started nothing` };
    return { ok: true, row: id, job: job.id, thread: job.thread || null };
  } catch (e) {
    // A refused start leaves the row QUEUED with the refusal as its reason, not failed: the release already happened and
    // the work is still there to start by hand.
    //
    // THE REASON HAS TO LAND, OR THE ROW READS AS A CUT THAT STARTED. A `state` write to the state the row already has
    // is a no-op for every state but `parked` (lib/assistant/queue.js `setTaskState`), so a row the release just put
    // back in `queued` kept the release's own sentence - "the turnover branch was allowed - the cut starts again on this
    // row" - while no worker existed. That is the record a reader trusts instead of the tree, so the failure is also
    // written through the one door that rewrites prose with no state move (`note`).
    const said = `the allowed cut could not start: ${String((e && e.message) || e)}`;
    try {
      const moved = assistant.queueMutate(owner.id, "state", { id, state: "queued", reason: said }, { by: "panel" });
      if (!moved || moved.ok === false || String(moved.task?.reason || "") !== said) {
        assistant.queueMutate(owner.id, "note", { id, reason: said }, { by: "panel" });
      }
    } catch {
      /* the row keeps the release reason it already carries */
    }
    return { ok: false, row: id, error: String((e && e.message) || e) };
  }
}

/**
 * THE LINE THAT NAMED NO ROW. A `SPAWN FROM <ref>` line carries no queue row, so `resumeRowAfterAsk` has nothing to
 * restart - and before this the allowed answer cut the container and started nothing: the tree stood, the debt stayed
 * parked for ever, and the card read as though the work had begun. The container the answer just cut IS the tree the
 * line asked for (a `KIND turnover` line's worker works ON it), so the worker is started there through the same
 * `startSpawn` the row path ends in, with the tree the question named.
 *
 * No `from` rides the spec: a tree that already stands keeps the parent it was cut with, and `SPAWN IN` refuses one.
 * The kind is stated only when the line stated turnover, because the tree's own record has the last word.
 */
async function startOnContainer({ assistant, tree, branch = "", project = "", prompt = "", todos = [], assistantId = null, kind = null } = {}) {
  const where = String(tree || "").trim();
  const onBranch = String(branch || "").trim();
  const text = String(prompt || "").trim();
  if (!assistant || typeof assistant.startSpawn !== "function") return { ok: false, row: null, error: "this panel cannot start agents, so the answered cut started nothing" };
  if (!where) return { ok: false, row: null, error: "the question named no tree, so there is nowhere to start the worker" };
  if (!text) return { ok: false, row: null, error: "the cut named no brief, so there is nothing to start on the container" };
  const spec = {
    target: where,
    project: String(project || "").trim() || null,
    existing: true,
    prompt: text,
    // The branch the container stands on, when the question named it: an existing tree is not cut here, so the run
    // record would otherwise carry none.
    ...(onBranch ? { branch: onBranch } : {}),
    ...(String(assistantId || "").trim() ? { assistantId: String(assistantId).trim() } : {}),
    ...(String(kind || "").trim().toLowerCase() === "turnover" ? { kind: "turnover" } : {}),
    ...(Array.isArray(todos) && todos.length ? { todos: todos.map(String) } : {}),
  };
  try {
    const job = await assistant.startSpawn(spec, { source: "turnover-allow", assistantId });
    if (!job?.id) return { ok: false, row: null, error: "the answered cut started nothing: the spawner returned no run" };
    return { ok: true, row: null, job: job.id, thread: job.thread || null, tree: String(job.cwd || where) };
  } catch (e) {
    return { ok: false, row: null, error: String((e && e.message) || e) };
  }
}

/**
 * THE ROW, ASKED BEFORE THE CONTAINER IS CUT (queue row 1799).
 *
 * MEASURED 2026-12-31, project ai-provider-control: two ALLOW answers to one row's turnover question, a minute apart,
 * cut TWO containers (`20261231_1113_KEY-741984_...` and `20261231_1114_KEY-741984_...`), and the first answer's
 * restart was then refused - "ROW #1722 already has a live run (job 1a8b07db ...), a second dispatch would put two
 * workers on the same files" - because the row had become live while the card waited. The container the answer had
 * already cut was left with no run in it: a tree nobody owns, indistinguishable from work quietly in progress, holding
 * its files against the next cut.
 *
 * So the restart's own first gate is asked here, BEFORE `cutTurnoverTreeFor`, and an obstacle answers the card instead
 * of cutting. The one code that is NOT an obstacle is `task-parked`: THE PARK IS THIS QUESTION - `startSpawn` parks the
 * row on this very card, so a check that refused the park would refuse every allow. Everything else (a live run, a
 * finished row, a row that moved to another queue, an id no queue holds) refuses with the cut's own sentence.
 *
 * Pure: the assistant's own read in, one check out, or null.
 */
export async function rowObstacleBeforeCut({ assistant = null, assistantId = null, rowId = null } = {}) {
  const id = Number(rowId);
  if (!Number.isFinite(id) || id <= 0) return null;
  if (!assistant || typeof assistant.spawnTaskCheck !== "function") return null;
  // THE ROW'S OWN ASSISTANT, the one the restart is scoped to: an id is a number in ONE queue, so an unscoped read would
  // report another assistant's row 1799 as this one's obstacle. `rowScope` is the restart's own lookup; when it cannot
  // name an owner the pre-check simply does not answer, and the rollback after the cut is what still holds.
  let owner = String(assistantId || "").trim() || null;
  if (!owner && typeof rowScope === "function") {
    try {
      owner = rowScope(assistant, id, { assistantId: null })?.owner?.id || null;
    } catch {
      owner = null;
    }
  }
  if (!owner) return null;
  // A RUN THE GATEWAY HAS ENDED IS NOT A LIVE RUN (queue row 1052): the row check is asked with the same dead verdict
  // `cutForRow` asks, or an allow would be refused by a card whose run is already over.
  let deadRunIds = null;
  if (typeof assistant.deadRunIdsFor === "function") {
    try {
      const rec = typeof assistant.assistantRef === "function" ? assistant.assistantRef(owner) : null;
      deadRunIds = await assistant.deadRunIdsFor(rec, id);
    } catch {
      deadRunIds = null;
    }
  }
  let check = null;
  try {
    check = assistant.spawnTaskCheck(owner, id, { deadRunIds });
  } catch {
    return null; // a check that cannot answer is not a refusal; the rollback below is what still holds
  }
  if (!check || check.allowed === true) return null;
  if (String(check.code || "") !== "task-parked") return check;
  // A PARKED ROW CAN ALSO BE A LIVE ONE, and `rowRefusal` answers the park FIRST - the park is a hold a person put
  // there, and it is answered before the run. For THIS question the run is what matters: a card answered after the row
  // became live must not cut a container, and the row's park (which this very question put there) would hide the run
  // behind it. So the live question is asked directly, with the same two functions `taskRowCheck` asks it with
  // (`liveRunsOfRow` over the store, then `rowRefusal` for the sentence) and the same dead verdict. When it fires, it
  // is the refusal; when it does not, the park is this question's own state and no obstacle.
  return parkedLiveRefusal({ assistant, owner, id, deadRunIds });
}

/**
 * The row's live run, asked of a PARKED row - the one place `rowRefusal` cannot answer first. `liveRunsOfRow` scopes
 * its two id-based places to this assistant's queue (`sameQueue`), exactly as `taskRowCheck` does, and the dead-run set
 * is the caller's: a run the runs API has ended is not a live worker.
 * @returns {{check:string,code:string,reason:string,remedy:string}|null}
 */
function parkedLiveRefusal({ assistant = null, owner = "", id = 0, deadRunIds = null } = {}) {
  let rec = null;
  let row = null;
  try {
    rec = typeof assistant?.assistantRef === "function" ? assistant.assistantRef(owner) : null;
    row = readQueueFile(assistant.queuePathOf(rec)).tasks.find((t) => Number(t.id) === Number(id)) || null;
  } catch {
    return null;
  }
  if (!row) return null;
  const jobs = typeof assistant?.jobs?.list === "function" ? assistant.jobs.list() : [];
  const dead = deadRunIds instanceof Set ? deadRunIds : new Set();
  const found =
    liveRunsOfRow({
      task: row,
      jobs,
      sameQueue: (job) => String(job?.assistantId || "").trim() === String(owner),
    }).find((c) => !(c.runId && dead.has(String(c.runId)))) || null;
  if (!found) return null;
  // THE PARK IS TAKEN OFF THE ROW FOR THIS ONE SENTENCE, deliberately: `rowRefusal` answers a park before a run, and the
  // park here is the hold THIS question wrote. The copy is what lets the refusal be the one a live row earns - the run,
  // its thread and its status - instead of the question refusing itself.
  const asked = { ...row, state: "queued" };
  return rowRefusal({
    tasks: [asked],
    taskId: Number(id),
    assistantName: String(rec?.name || owner),
    thread: found.thread,
    live: found.job,
    via: found.via || null,
    rowToken: true,
  });
}

/**
 * A LIVE RUN IN THE CONTAINER IS NOT THIS ANSWER'S TO REMOVE (queue row 1799). The rollback below removes a tree NOBODY
 * holds; a container a run already stands in is somebody's work, whatever this answer failed to do with it.
 * @returns {Promise<object|null>} the live job (or the ledger's live entry), when one names this tree
 */
export async function liveRunInTree({ jobs = null, tree = "" } = {}) {
  const raw = String(tree || "").trim();
  const at = raw.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  if (!at) return null;
  let list = [];
  try {
    list = typeof jobs?.list === "function" ? jobs.list() || [] : [];
  } catch {
    return null;
  }
  const inTree = list.filter((j) => j && String(jobTreePath(j) || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === at);
  const named = inTree.find((j) => isLiveJobStatus(j.status)) || null;
  if (named) return named;
  // The ledger's hold on the tree is the second source `jobs.create` reads, and a card can be gone while its run is
  // not. Asked only when the store says free, exactly as the cut asks it.
  try {
    if (typeof jobs?.heldRunState === "function") {
      const states = await jobs.heldRunState(raw);
      const live = (Array.isArray(states) ? states : []).find((s) => s && s.ended !== true) || null;
      if (live) return { id: live.entry?.jobId || null, status: live.status || "running", ledger: true };
    }
  } catch {
    /* a ledger that will not answer is not evidence of a live run */
  }
  return null;
}

/**
 * THE TREE AN ANSWER CUT AND COULD NOT FILL IS REMOVED (queue row 1799): a failed SPAWN must leave nothing behind.
 *
 * Only a container THIS answer cut counts (`made.reused` false and not the project's own checkout): a reused container
 * stood before the answer and holds whatever it held. Nothing is removed when a run stands in the tree, and the
 * removal itself is `assistant.rollbackCutFor`, which refuses any path that is not a `.worktrees/` tree of the project
 * and proves both removals against git's own lists.
 * @returns {Promise<{ok:boolean, skipped?:boolean, why?:string, treeGone?:boolean, branchGone?:boolean, refused?:string}>}
 */
export async function rollBackAnsweredContainer({ assistant = null, jobs = null, repoDir = "", project = "", made = null } = {}) {
  const tree = String(made?.path || "").trim();
  const branch = String(made?.branch || "").trim();
  if (!tree) return { ok: false, skipped: true, why: "the answer made no tree" };
  if (made?.reused === true) return { ok: false, skipped: true, why: `${tree} stood before this answer, so it is not this answer's to remove` };
  if (made?.checkout === true) return { ok: false, skipped: true, why: `${tree} is the project's own checkout, which is never removed` };
  const holder = liveRunInTree({ jobs, tree });
  if (holder) {
    return { ok: false, skipped: true, why: `a live run stands in ${tree} (job ${holder.id || "unknown"}, ${holder.status || "running"}), so it was left alone` };
  }
  if (!assistant || typeof assistant.rollbackCutFor !== "function") {
    return { ok: false, skipped: true, why: "this panel cannot remove a worktree, so the container was left standing" };
  }
  let out = null;
  try {
    out = await assistant.rollbackCutFor({ project: String(project || "").trim() || null }, { projectPath: String(repoDir || "").trim() || null }, { tree, branch });
  } catch (e) {
    return { ok: false, refused: String((e && e.message) || e) };
  }
  return out || { ok: false, refused: "the rollback answered nothing" };
}

/**
 * The ALLOW half of a turnover ask: cut the feature's container, join it to the project's list, then resume the row as
 * the fresh implementation cut the card was asked about. A line that named NO row is started on the container itself -
 * the cut succeeded, so something has to run on it.
 *
 * `remember` is the composition root's writer (`rememberTurnoverBranch` in server.js): the branch has to be on the
 * project's record BEFORE the row is restarted, because the restart's own cut reads that record to answer `reuse` and
 * cut the child from the container. `repoDir`/`mainBranch` come from the project record for the same reason - this
 * module never reads the registry.
 *
 * `tree` is the directory the question named (lib/project-turnover.js `turnoverTreePath`): the same path the cut makes,
 * passed back so the debt the line wrote is settled against the run that answers it.
 */
export async function allowTurnoverAsk({
  assistant,
  jobs,
  repoDir = "",
  project = "",
  mainBranch = null,
  key = "",
  branch = "",
  rowId = null,
  assistantId = null,
  prompt = "",
  todos = [],
  tree = null,
  extra = {},
  remember = null,
} = {}) {
  if (!jobs || typeof jobs.cutTurnoverTreeFor !== "function") {
    return { ok: false, error: "this panel cannot cut a turnover tree" };
  }
  // (1) THE ROW FIRST, THE TREE SECOND (queue row 1799). The restart below is a SPAWN, and a SPAWN's first gate is the
  // row it carries. Asked here, before a tree exists, an obstacle answers the card and cuts nothing - the measured
  // defect was a container cut for a row that had become live while the card waited, and the restart refused after the
  // tree stood. `task-parked` is not an obstacle: the park IS this question (see `rowObstacleBeforeCut`).
  const blocked = await rowObstacleBeforeCut({ assistant, assistantId, rowId });
  if (blocked) {
    const sentence = sentenceOf(blocked);
    return {
      ok: false,
      made: null,
      blocked: true,
      row: Number(rowId) > 0 ? Number(rowId) : null,
      code: blocked.code || null,
      error: `${sentence} - so the answer cut NOTHING: no container, no tree, and nothing is left behind`,
    };
  }
  const made = await jobs.cutTurnoverTreeFor({
    repoDir,
    project,
    branch,
    base: String(mainBranch || "main").trim() || "main",
    mainBranch: mainBranch || null,
    key,
  });
  if (!made?.ok) return { ok: false, made, error: String(made?.error || `the feature's turnover tree could not be cut`) };
  if (typeof remember === "function") {
    try {
      await remember(made.branch || branch, key);
    } catch (e) {
      // A list that could not be written must not stop the child: the container stands, and the next cut for the key
      // asks again rather than the card doing nothing.
      return { ok: false, made, error: `the container ${made.branch || branch} was cut, but the project's list did not take it: ${String((e && e.message) || e)}` };
    }
  }
  // THE CUT MADE A TREE, SO SOMETHING STARTS ON IT. A row restarts the same cut it always did; a line with no row is
  // started ON the container, because the answer has already done the thing the line asked for and leaving it parked
  // is the tree-with-no-job this pass exists to end.
  //
  // THE BRANCH THIS ANSWER MADE IS THE CONTAINER THE RESTART STANDS ON (`turnoverBranch` on the restarted spec). Without
  // it a `ROW <id>` cut - which files under NO campaign key by design - could not find the branch it had just been
  // allowed: the restart's own plan found no key, answered `ask` again, and the panel wrote a SECOND record for the same
  // feature while no worker was started on either tree (measured 2026-12-23, three retries, three trees, no card). A
  // named container is the answer lib/jobs.js obeys, so one allowance is one cut and one agent card.
  const answeredBranch = String(made.branch || branch || "").trim();
  const restartExtra = { ...(extra && typeof extra === "object" ? extra : {}) };
  if (answeredBranch) restartExtra.turnoverBranch = answeredBranch;
  let started = await resumeRowAfterAsk({ assistant, rowId, assistantId, project, prompt, todos, extra: restartExtra });
  if (!started.ok && started.skipped) {
    started = await startOnContainer({ assistant, tree: String(made.path || tree || "").trim(), branch: answeredBranch, project, prompt, todos, assistantId, kind: extra && typeof extra === "object" ? extra.kind : null });
  }
  // (2) A TREE THE ANSWER CUT AND COULD NOT FILL IS REMOVED IN THE SAME BREATH (queue row 1799). The container exists
  // from the cut above until a run stands in it; if the restart refused (a live row, a lane, a refused job) nothing will
  // ever run there, and a leftover tree is indistinguishable from work quietly in progress - and holds its files against
  // the next cut. `rollBackAnsweredContainer` removes only the tree THIS answer cut, never a reused container, never the
  // project's checkout, and never a tree a run holds, and it proves both removals against git's own lists.
  let rolledBack = null;
  let error = started.ok ? "" : started.error || "";
  if (!started.ok) {
    rolledBack = await rollBackAnsweredContainer({ assistant, jobs, repoDir, project, made });
    // A TREE ALREADY GONE IS REMOVED (queue row 1799): the restart's own rollback (`lib/cut-refusal.js` /
    // `rollbackCutFor`) may have taken the container with it when the restarted cut reused it and its job could not be
    // made, so `ok` here is "the tree is gone and so is its branch" and `treeGone` is the answer for a branch that
    // outlived it.
    const gone = rolledBack.ok === true || rolledBack.treeGone === true;
    const tail = gone
      ? `the feature container this answer cut (${made.path}${made.branch ? `, branch ${made.branch}` : ""}) is gone again, so nothing is left behind`
      : rolledBack.skipped
        ? `nothing was removed: ${rolledBack.why}`
        : `the feature container ${made.path} could NOT be removed again (${rolledBack.refused || "git did not confirm the removal"}) - it stands with no run in it`;
    error = error ? `${error} - ${tail}` : tail;
  }
  // THE DEBT the cut answered. A parked `SPAWN FROM` debt names this tree (the question carried it and the harvest
  // wrote it), so the run that answers the question settles that debt - whichever half started it. A no-op for a cut
  // no SPAWN line wrote.
  const job = started.ok && started.job && typeof jobs.get === "function" ? jobs.get(started.job) : null;
  if (job) {
    try {
      assistant?.settleSpawnIntentForTree?.(made.path, job, { branch: made.branch || branch || null });
    } catch {
      /* the debt is bookkeeping; the run is real and the card is already answered */
    }
  }
  return { ok: Boolean(started.ok), made, started, rolledBack, error };
}
