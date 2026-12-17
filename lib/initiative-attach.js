// ONE MOVE OF A TREE ON AND OFF AN INITIATIVE, DECIDED BY THE READER'S TIER (queue row 1198).
//
// The initiative permission tier (lib/initiative-permissions.js) decides whether an attach is a fact or a question.
// That decision used to live only in the HTTP route (routes/initiatives-write.js POST /api/initiatives/move), so the
// panel's own filing at a cut - lib/assistant.js `fileCutOnWaveInitiative` - called `initiatives.move` directly and
// attached SILENTLY even at the `all` tier, where the reader has said every attach must wait. Measured on the tree at
// 2026-12-17: a wave row cut at tier `all` filed its tree with no card, no journal line and nothing on the row.
//
// This module is that decision once, for both callers. The route and the cut cannot disagree about whether to ask,
// because they ask the same function; and the question, its once/deny answer and the resume that writes the membership
// are the route's own card shape, so a cut's ask is answered and recorded exactly like a reader's press.
//
// THE THREE OUTCOMES, and what the caller does with each:
//   { ok: true, asked: false, changed: true }   the membership was written (or was already what was asked for, false)
//   { ok: true, asked: true, request }          the tier asks: NOTHING is written; the card is in the dock, and the
//                                               caller says so on the row and answers it with `request.resume`
//   { ok: false, error }                        the store refused, or the tier asks and this panel has no dock to ask
//                                               in - the tree stays unfiled, and the caller journals the sentence
//
// A NO-TREE FILING NEVER ASKS. `assistants` with no `tree` is the assistant-only half of a filing (a row put into a
// wave before its tree exists, queue row 994): it records an owner, not a membership, and the tier has no verb for it.
import { initiativeAsks } from "./initiative-permissions.js";

// The tree's display name: the same last-path-segment rule routes/initiatives-read.js `nameOf` applies, kept here so a
// lib module does not import a route for one string.
const treeName = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").split("/").filter(Boolean).pop() || String(p || "");

/**
 * Add or remove one tree on one initiative, asking first when the tier says this action is a question.
 *
 * @param {object} input
 * @param {object} input.initiatives the initiative store (lib/initiatives.js)
 * @param {object|null} input.remoteWrites the permission dock (lib/remote-writes.js); null means "cannot ask"
 * @param {string} input.tier the reader's setting, one of INITIATIVE_TIERS
 * @param {string} input.tree the worktree path the move is about
 * @param {object|string} input.initiative the initiative record, or its id
 * @param {"add"|"remove"} input.action the move
 * @param {string} input.by the actor recorded on the attachment and its history
 * @param {string[]} input.assistants the owner ids the add records with the tree
 * @param {string} input.branch the branch stored with a first attach
 * @param {string} input.project the project name the card's meta line draws
 * @param {(tree: string) => string} input.nameOf how the card names the tree
 * @param {(out: object) => void} input.onChange called after a write that moved the membership
 * @param {(out: object) => void} input.onResumed called after a CARD's answer moved it (never for the direct path)
 * @param {(line: string) => void} input.log the store's own log line
 * @returns {{ok: boolean, asked?: boolean, changed?: boolean, request?: object, initiative?: object, tree?: string, action?: string, tier?: string, note?: string, error?: string}}
 */
export function moveTreeWithTier({
  initiatives,
  remoteWrites = null,
  tier = "all",
  tree = "",
  initiative = "",
  action = "add",
  by = "reader",
  assistants = [],
  branch = "",
  project = "",
  nameOf = treeName,
  onChange = null,
  onResumed = null,
  log = null,
} = {}) {
  if (!initiatives || typeof initiatives.move !== "function") {
    return { ok: false, error: "this panel has no initiative store, so the tree cannot be filed" };
  }
  const verb = String(action || "add").trim().toLowerCase();
  if (verb !== "add" && verb !== "remove") return { ok: false, error: `a move is add or remove, not ${action || "(none)"}` };
  const rec = initiative && typeof initiative === "object" ? initiative : initiatives.initiativeById(String(initiative || "").trim());
  if (!rec) return { ok: false, error: `no such initiative: ${String(initiative || "(none)")}` };
  const path = String(tree || "").trim();
  const owner = String(by || "reader").trim() || "reader";
  const wanted = [];
  for (const item of Array.isArray(assistants) ? assistants : [assistants]) {
    const id = String(item ?? "").trim();
    if (id && !wanted.includes(id)) wanted.push(id);
  }
  // WHAT IS ALREADY THERE, read the same way the store's `move` reads it. A pair already recorded answers
  // `changed: false` and asks nothing: there is no change to put to the reader.
  let has = false;
  try {
    has = path ? initiatives.forTree(path).some((i) => String(i?.id || "") === String(rec.id)) : false;
  } catch {
    has = false;
  }
  const recorded = typeof initiatives.assistantsFor === "function" ? (initiatives.assistantsFor(rec.id) || []).map((a) => String(a?.id || "")) : [];
  const fresh = verb === "add" ? wanted.filter((id) => !recorded.includes(id)) : [];
  if (!path) {
    if (verb === "add" && !fresh.length) return { ok: true, asked: false, changed: false, initiative: rec, tree: "", action: verb, tier, note: "that assistant is already on this initiative" };
    if (verb === "remove") return { ok: false, error: "a move needs a worktree path" };
  }
  if (path && ((verb === "add" && has && !fresh.length) || (verb === "remove" && !has))) {
    return {
      ok: true,
      asked: false,
      changed: false,
      initiative: rec,
      tree: path,
      action: verb,
      tier,
      note: verb === "add" ? "that worktree is already in this initiative" : "that worktree is not in this initiative",
    };
  }
  // WHO PUT THE TREE THERE decides the `own` level for a removal. An attach has no earlier attachment to judge.
  let attachedBy = null;
  if (verb === "remove" && typeof initiatives.attachmentInfo === "function") {
    try {
      attachedBy = initiatives.attachmentInfo(path, rec.id)?.by || null;
    } catch {
      attachedBy = null;
    }
  }
  const asks = path ? initiativeAsks(tier, verb === "add" ? "attach" : "detach", { actor: owner, attachedBy }) : false;
  const write = () => {
    const out = initiatives.move({ tree: path, initiative: rec.id, action: verb, by: owner, assistants: wanted, branch });
    if (out && out.ok && out.changed && typeof onChange === "function") onChange(out);
    return out;
  };
  if (!asks) {
    let out = null;
    try {
      out = write();
    } catch (err) {
      return { ok: false, asked: false, error: String((err && err.message) || err) };
    }
    if (!out || out.ok !== true) return { ...(out || {}), ok: false, asked: false, error: out?.error || "the store refused without a sentence" };
    return { ...out, asked: false, changed: out.changed !== false, initiative: { id: rec.id, title: rec.title }, tree: path, action: verb, tier };
  }
  // THE TIER SAYS THIS IS A QUESTION. Nothing is written until the reader answers, and a panel with no dock must say
  // so rather than write the attach the tier just refused: the row's word is never a claim it cannot keep.
  if (!remoteWrites || typeof remoteWrites.request !== "function") {
    return {
      ok: false,
      asked: false,
      error: `the initiative tier asks before this attach, and this panel has no permission dock to ask in - the tree stays unfiled`,
    };
  }
  const label = nameOf(path) || path;
  const title = `${verb === "add" ? "Add" : "Remove"} ${label} ${verb === "add" ? "to" : "from"} "${rec.title}"`;
  const request = remoteWrites.request({
    kind: "initiative",
    worktree: path,
    project,
    branch,
    title,
    command: `${verb} ${path.replace(/\\/g, "/")} ${verb === "add" ? "to" : "from"} initiative "${rec.title}"`,
    description:
      "an initiative is your map of the work an assistant's task is only a proposal about: nothing changes until you answer. Deny leaves the map exactly as it is.",
    allowed: ["once", "deny"],
    // The answer is permission for THIS change, not a remote write: no push grant may be left behind by it.
    grants: false,
    dedupeKey: `initiative-move:${rec.id}:${verb}:${path.replace(/\\/g, "/").toLowerCase()}`,
    resume: () => {
      const out = write();
      if (out && out.ok && out.changed && typeof onResumed === "function") onResumed(out);
      return out;
    },
  });
  if (typeof log === "function") log(`initiatives: asked (${request.id}) to ${verb} ${path.replace(/\\/g, "/")} ${verb === "add" ? "to" : "from"} "${rec.title}" as ${owner}`);
  return {
    ok: true,
    asked: true,
    changed: false,
    // The card's own three facts, so a caller can name the question on the row without reading the dock.
    request: { id: request.id, deadline: request.deadline, timeoutSeconds: request.timeoutSeconds },
    initiative: { id: rec.id, title: rec.title },
    tree: path,
    action: verb,
    tier,
  };
}
