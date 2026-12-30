// THE BRIEF A CONTINUE CARRIES (queue row 1625): the facts of a capped run's tree, and no prose.
//
// A run that stops at its tool-call cap leaves its work where it is - dirty files, a commit if a late steer got one in,
// and a TODO list of the items it never reached. Resuming it used to need a manager to write `SPAWN IN <tree> | ...` by
// hand, which means the continuation was only as good as that manager's memory of the tree, the branch, the SHA and the
// list. This module is what replaces the memory: the panel already knows every one of those facts, so the brief is
// WRITTEN FROM THE RECORD.
//
// Two rules, and they are the whole design:
//
//   1. FACTS ONLY. Every line is `label: value` or a numbered TODO item. No instruction, no sentence about what the
//      worker is for, nobody's recollection of the last run: the standing brief the panel adds to every tree run
//      (working directory, TODO protocol, DELIVER, tests) already carries the instructions, and a second paragraph here
//      is exactly the manager prose this row removes. A test asserts the text against its own expected lines.
//   2. ONE FACT PER LINE, in a stable order, so a diff between two continues of one tree reads as a change in the tree
//      rather than a change in the writer's mood. The order is row, tree, branch, head, dirty, cap, todo.
//
// The function is pure: values in, one string out, no clock and no git. lib/assistant.js reads the git facts and hands
// them over; a test drives the formatting without a repository.
import { todoCounts } from "./todos.js";

/** The press's own word, used by the row, the card and the route so one action has one name. */
export const CONTINUE_LABEL = "Continue in this tree";

const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const DIRTY_SHOWN = 60;

/**
 * The brief for a continue: the row id, the tree, the branch, the last commit SHA on it, the dirty files if any, the
 * cap it spent and the tree's leftover TODO list.
 *
 * @param {object} spec
 * @param {object} spec.row      the queue row (`id`, `title`), or null
 * @param {string} spec.tree     the tree path (forward slashes)
 * @param {string} spec.branch   the branch checked out there, or null
 * @param {string} spec.head     the last commit SHA on the branch, or null
 * @param {string[]} spec.dirty  the paths `git status --porcelain` names, or []
 * @param {object[]} spec.todos  the tree's TODO items, ids and all, or []
 * @param {object} spec.cap      `{calls, cap}` when the run that stopped was capped, or null
 * @returns {string}
 */
export function continueBrief({ row = null, tree = "", branch = null, head = null, dirty = [], todos = [], cap = null } = {}) {
  const at = oneLine(tree).replace(/\\/g, "/").replace(/\/+$/, "");
  const id = Number(row?.id) > 0 ? Number(row.id) : null;
  const lines = [`CONTINUE ${id ? `#${id} ` : ""}in ${at || "(no tree)"}`];
  if (id) lines.push(`row: ${id}`);
  lines.push(`tree: ${at || "(none)"}`);
  lines.push(`branch: ${oneLine(branch) || "(detached)"}`);
  lines.push(`head: ${oneLine(head) || "(no commit)"}`);
  const files = (Array.isArray(dirty) ? dirty : []).map((f) => oneLine(f)).filter(Boolean);
  if (!files.length) lines.push("dirty: none");
  else {
    lines.push(`dirty: ${files.slice(0, DIRTY_SHOWN).join(", ")}${files.length > DIRTY_SHOWN ? `, … and ${files.length - DIRTY_SHOWN} more` : ""}`);
  }
  if (cap && Number.isFinite(Number(cap.calls))) {
    const at2 = Number(cap.cap);
    lines.push(`capped: ${Number(cap.calls)} of ${Number.isFinite(at2) && at2 > 0 ? at2 : "?"} tool calls`);
  }
  // THE LEFT OVER LIST, with its ids: an agent cannot mark an item done without the number it is done by. The counts
  // line says how much of the list the previous run closed, so the continuation can see the shape of what is left
  // without reading every item first.
  const items = Array.isArray(todos) ? todos : [];
  const counts = todoCounts(items);
  if (!items.length) lines.push("todo: (empty)");
  else {
    lines.push(`todo: ${counts.done}/${counts.total} done${counts.dropped ? `, ${counts.dropped} dropped` : ""}, ${counts.open} unfinished`);
    for (const item of items) {
      const status = String(item?.status || "todo");
      const note = item?.note ? ` — ${oneLine(item.note)}` : "";
      lines.push(`  ${String(item?.id)}. [${status}] ${oneLine(item?.text)}${note}`);
    }
  }
  return lines.join("\n");
}

/**
 * What a continued row's reason says: the press, the run it continues and the two counts, so the row's own record tells
 * a reader (and the next turn) why it is running again.
 */
export function continueReason({ row = null, from = null, cap = null, todos = null, at = null } = {}) {
  const id = Number(row?.id) > 0 ? String(row.id) : "(row)";
  const spent = Number(cap?.calls);
  const open = Number(todos?.open);
  const bits = [];
  if (Number.isFinite(spent)) bits.push(`its run ${from ? `${oneLine(from)} ` : ""}ended at its tool-call cap after ${spent} calls`);
  else bits.push(`its run ${from ? `${oneLine(from)} ` : ""}ended`);
  if (Number.isFinite(open)) bits.push(`${open} TODO item${open === 1 ? "" : "s"} unfinished`);
  return `continued in its own tree: #${id} ${bits.join(", ")}${at ? ` (${oneLine(at)})` : ""}`;
}
