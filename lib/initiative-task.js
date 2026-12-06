// A TASK'S INITIATIVES, resolved from the store that holds the map.
//
// The queue tab draws a TASK and the initiative store keeps the map by TREE PATH, so the chip that links a task to its
// initiative needs the one fact nobody had joined yet: which initiatives the trees a task names belong to. The board
// already makes that hop for a tree row (server.js `withInitiatives` overlays `row.initiatives`); the queue read makes
// it here, once, so every pane that draws a task card reads the answer off the task instead of guessing it.
//
// WHY IT RESOLVES THROUGH THE TREES. Membership lives in initiatives.json keyed by tree path, because a board row is
// rebuilt from git on every scan and cannot carry a title somebody typed (lib/initiatives.js opens with that rule). A
// task's `worktree` is the tree its newest run was cut into, and `threadTrees` keeps one entry per agent that carried
// it, so a task whose worktree moved still resolves to the initiative of the tree an earlier agent worked in. A task
// that has never been cut names no tree at all, which is an honest empty answer, not a failure.
//
// THE THREE ANSWERS, and why the page needs all three:
//   { ok: true,  initiatives: [] }          the store was read and nothing holds this task (or it names no tree)
//   { ok: true,  initiatives: [...] }        the store was read and these hold it, in position order
//   { ok: false, initiatives: [], error }    the store exists and cannot be read
// The chip is the same muted "no initiative" for the first and the third, and only the title says which one it is:
// a silent absence would read as "no initiative" when it may be "cannot tell", and the reader acts differently on
// those two facts.
//
// POSITION ORDER IS THE READER'S. An initiative's `order` field when it carries one, else its place in the store's own
// list (a store nothing has been reordered in yet). That is the order the Initiatives tab draws its cards in, which
// is the place a press on the chip goes, so the chips on a row read in the same sequence as the cards behind them.
//
// THE WAVE'S INITIATIVE IS THE SECOND SOURCE (queue row 992). A task that names a `waveId` names the initiative its
// wave belongs to, whether or not a tree is attached yet: a card filed into a wave before its worktree exists is a
// normal member, and the chip is how the row shows the piece of work it belongs to. So the answer is the union of the
// trees a task names and the initiative its wave (or its stored `initiativeId`) resolves to, resolved against the same
// store and de-duplicated by id. A wave the store does not hold, or one whose initiative the map does not hold, adds
// nothing - the chip list is never allowed to name a piece of work nobody can open.
import { normTreePath } from "./initiatives.js";
import { taskInitiativeId } from "./wave-initiative.js";

// Why an empty list is empty. Kept here so the page's title, a reviewer and a test name the same three cases.
export const NO_TREE_REASON = "this task names no worktree yet, so there is no tree to file under an initiative";
export const NO_STORE_REASON = "this panel has no initiative store wired in, so a task's initiative cannot be read";
export const NO_MATCH_REASON = "no initiative holds this task's worktree";
export const UNREADABLE_PREFIX = "the initiatives store could not be read";
// A task that names a wave and no tree of its own: the wave is the only source, and it answered nothing this read
// can draw. A stored initiative id the map no longer holds reads the same way, and the sentence names the id.
export const NO_WAVE_INITIATIVE_REASON = "this task names a wave, and no initiative could be read from it";
export const unknownInitiativeReason = (id) => `the wave names initiative ${String(id || "").trim() || "(none)"}, and this panel's map does not hold it`;

// Every tree a task names, the CURRENT one first: `worktree` is the newest run's tree, `threadTrees` is one entry per
// thread and survives a move. Normalised the same way the store keys its records, deduped, order kept.
export function taskTreePaths(task) {
  const out = [];
  const push = (raw) => {
    const key = normTreePath(raw);
    if (key && !out.includes(key)) out.push(key);
  };
  push(task?.worktree);
  const trees = task?.threadTrees && typeof task.threadTrees === "object" && !Array.isArray(task.threadTrees) ? task.threadTrees : {};
  for (const rec of Object.values(trees)) push(rec && typeof rec === "object" ? rec.path : rec);
  return out;
}

// One task's position order: id -> place. `order` is the reader's number; a record that has never been numbered keeps
// its place in the list, which is the same fallback lib/initiatives.js `sortedInitiatives` uses.
function positionMap(store) {
  const out = new Map();
  const list = typeof store.initiativeList === "function" ? store.initiativeList() : [];
  list.forEach((rec, at) => {
    const id = String(rec?.id ?? "");
    if (!id) return;
    const order = Number(rec?.order);
    out.set(id, Number.isInteger(order) && order > 0 ? order : at + 1);
  });
  return out;
}

// What one task resolves to. Never throws and never writes: a store that cannot be read is an answer with a reason,
// and the bytes on disk are left exactly as they were. `waves` is optional: without it a row that carries only a
// `waveId` answers with the reason, and a row whose write door stored its `initiativeId` still resolves.
export function initiativesForTask(task, store, waves = null) {
  const paths = taskTreePaths(task);
  const fromWave = taskInitiativeId(task, waves);
  const waveId = String(task?.waveId ?? "").trim();
  if (!paths.length && !fromWave) {
    return { ok: true, initiatives: [], error: null, why: waveId ? NO_WAVE_INITIATIVE_REASON : NO_TREE_REASON };
  }
  if (!store || typeof store.forTree !== "function") {
    return { ok: false, initiatives: [], error: NO_STORE_REASON, why: NO_STORE_REASON };
  }
  const status = typeof store.statusOf === "function" ? store.statusOf() : null;
  if (status && status.readable === false) {
    const detail = String(status.error || "").trim();
    const error = detail ? `${UNREADABLE_PREFIX} (${detail})` : UNREADABLE_PREFIX;
    return { ok: false, initiatives: [], error, why: error };
  }
  const list = typeof store.initiativeList === "function" ? store.initiativeList() : [];
  const position = positionMap(store);
  const found = new Map();
  const add = (rec) => {
    const id = String(rec?.id ?? "").trim();
    const title = String(rec?.title ?? "").trim();
    // An id with no title is a record nobody can read a chip for: the press would open a card with no name on it.
    if (!id || !title || found.has(id)) return;
    found.set(id, { id, title, position: position.get(id) || position.size + 1 });
  };
  // THE WAVE'S INITIATIVE FIRST, so a row filed under a wave has its chip even before its tree exists. The record
  // comes from the store's own list, which is the same list the position and the title are read from.
  let unknownInitiative = false;
  if (fromWave) {
    const rec = list.find((row) => String(row?.id ?? "").trim() === fromWave) || null;
    if (rec) add(rec);
    else unknownInitiative = true;
  }
  for (const key of paths) {
    const held = typeof store.forTree === "function" ? store.forTree(key) : [];
    for (const rec of Array.isArray(held) ? held : []) add(rec);
  }
  const initiatives = [...found.values()].sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
  let why = null;
  if (!initiatives.length) {
    why = unknownInitiative ? unknownInitiativeReason(fromWave) : waveId ? NO_WAVE_INITIATIVE_REASON : NO_MATCH_REASON;
  }
  return {
    ok: true,
    initiatives,
    error: null,
    why,
  };
}

// The same answer written onto every task of one already decorated queue read, the way server.js `withInitiatives`
// writes it onto every tree row. Two fields and never a third: `initiatives` is the list (an empty list is the normal
// case) and `initiativesWhy` is the sentence that says why it is empty, the store's own error included - so a task
// record can say which absence it is instead of leaving the page to invent one. The input records are not mutated:
// `decorateTasks` hands back fresh copies and a second reader of the same array must not see this pass's fields
// appear under it.
export function withTaskInitiatives(tasks, store, waves = null) {
  const list = Array.isArray(tasks) ? tasks : [];
  return list.map((task) => {
    const answer = initiativesForTask(task, store, waves);
    const out = { ...task, initiatives: answer.initiatives };
    if (!answer.initiatives.length && answer.why) out.initiativesWhy = answer.why;
    else delete out.initiativesWhy;
    return out;
  });
}
