// A TURNOVER BRANCH IS A FACT THE PANEL CHECKS, NOT A NAME IT REMEMBERS (queue row 1217).
//
// `turnoverBranches` on a project's config row is a list of NAMES the reader typed. A name is not a branch: git can
// delete the branch under it (this repo deletes a pull request's head branch on merge, and a cleanup pass removes a
// landed container) and the config keeps the name. Measured 2026-12-18: GET /api/state reported
// `20261203_2250_KEY-741984_cleanupTurnoverDrop` as agent-worktree-gui's turnoverBranch while `git branch --list`
// answered nothing for it, so the board offered a turnover a SPAWN could not cut from. The earlier repair
// (lib/turnover-prune.js) DROPPED a dead name from the registry after its ref read, which stopped the offer but threw
// away the fact: no reason, no sha, and a branch that was RENAMED was lost along with it.
//
// THIS MODULE IS THE CHECK, in three layers:
//
//   resolveTurnoverRefs   the PURE rule. The entries the project names, the refs a read just returned (heads, remote
//                         branches, each one's sha) and the TIPS the panel recorded on earlier reads. An entry whose
//                         name resolves is LIVE. An entry whose name does not resolve, but whose last recorded tip sha
//                         is the tip of exactly one current branch, was RENAMED and is followed to that branch. Anything
//                         else is ABSENT, with the reason and the sha it used to carry. No git, no clock of its own.
//   turnoverView          the presentation a reader sees: only resolvable branches are OFFERED (so the chip, the
//                         chart's container rows and a SPAWN FROM line cannot name a branch that cannot be cut), the
//                         first offered branch is the project's `turnoverBranch`, and the absent entries are carried
//                         beside it with their branch, sha, recorded time and reason.
//   turnoverAbsenceLine   the one sentence every surface says about one absent entry, so the state read, the chip and
//                         the bar cannot word the same fact three ways.
//
// WHAT A TIP IS. `tips` is the book lib/turnover-tips.js persists (`{ [lowername]: { branch, sha, at } }`): the sha
// each name resolved to the last time a read saw it. It is the ONLY thing that can answer "what did this branch carry"
// after git has forgotten the ref, and it is what makes a rename followable - `git branch -m` keeps the commit, so the
// new name's tip is the old name's recorded sha.
//
// CONSERVATIVE ON PURPOSE. A rename is followed only when EXACTLY ONE current branch carries the recorded tip. Two
// branches at the same commit (a copy, a sibling cut from the same base) make the answer ambiguous, and an ambiguous
// answer is reported ABSENT with the candidates named rather than guessed: attaching a feature to the wrong branch is
// worse than saying the panel cannot tell.

import { turnoverBranchesOf } from "./project-turnover.js";

/** The three answers one entry can have. `absent` is never offered; `renamed` is offered under its new name. */
export const TURNOVER_REF_STATES = ["live", "renamed", "absent"];

const collapse = (value) => String(value ?? "").trim().toLowerCase();
const cleanSha = (value) => {
  const sha = String(value ?? "").trim().toLowerCase();
  return /^[0-9a-f]{7,64}$/.test(sha) ? sha : "";
};
/** A sha as a sentence says it: the first 12 characters, which is what git's own short form shows for these commits. */
export const shortSha = (sha) => cleanSha(sha).slice(0, 12);

/** The reason an absent entry carries when the panel never recorded a tip for it. */
export function missingTipReason(branch) {
  return `\`${branch}\` no longer resolves under refs/heads or the remote, and the panel has no recorded tip for it`;
}

/**
 * THE PURE RULE. `entries` are the project's normalised turnover entries (`{ branch, key }`, lib/project-turnover.js
 * `turnoverBranchesOf`). `heads` are the local branch names a read returned, `remoteBranches` the branch names under
 * the project's remote with the remote prefix taken off, and `shas` maps a lower-cased branch name to the commit it
 * resolves to (a local head wins over the remote spelling of the same name).
 *
 * `tips` is the recorded-tip book for this project. `at` is the instant a live answer is recorded at; the caller passes
 * it (a test can then pin the stamp), and a tip whose sha did not move keeps the `at` it was first recorded with, so
 * the book is not rewritten every pass for the same answer.
 *
 * @returns {{byBranch: object, offered: Array, absent: Array, renamed: Array, tips: {set: object, drop: string[]}}}
 */
export function resolveTurnoverRefs({ entries = [], heads = [], remoteBranches = [], shas = null, tips = null, confirmed = null, at = new Date().toISOString() } = {}) {
  const local = new Map();
  for (const name of Array.isArray(heads) ? heads : []) {
    const text = String(name ?? "").trim();
    if (text) local.set(collapse(text), text);
  }
  const remote = new Map();
  for (const name of Array.isArray(remoteBranches) ? remoteBranches : []) {
    const text = String(name ?? "").trim();
    const lower = collapse(text);
    if (text && !local.has(lower) && !remote.has(lower)) remote.set(lower, text);
  }
  // The sha of EVERY current branch, by lower name: a local head first, then a remote-only branch. A branch present in
  // both keeps the local head's sha, which is the one this checkout can cut from.
  const currentShas = new Map();
  if (shas && typeof shas === "object") {
    for (const [name, value] of Object.entries(shas)) {
      const lower = collapse(name);
      const sha = cleanSha(value);
      if (lower && sha && !currentShas.has(lower)) currentShas.set(lower, sha);
    }
  }
  const book = tips && typeof tips === "object" ? tips : {};
  const wanted = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const name = collapse(entry?.branch);
    if (name) wanted.add(name);
  }
  const byBranch = {};
  const offered = [];
  const absent = [];
  const renamed = [];
  const set = {};
  const drop = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const branch = String(entry?.branch ?? "").trim();
    if (!branch) continue;
    const name = collapse(branch);
    const key = entry?.key || null;
    const localName = local.get(name);
    const remoteName = remote.get(name);
    if (localName || remoteName) {
      const sha = currentShas.get(name) || "";
      const record = { branch, key, state: "live", sha: sha || null, remote: !localName, at: null };
      const prior = book[name];
      const priorSha = cleanSha(prior?.sha);
      record.at = priorSha && priorSha === sha ? prior.at || at : at;
      byBranch[name] = record;
      offered.push(record);
      if (sha) set[name] = { branch, sha, at: record.at };
      continue;
    }
    // THE NAME IS GONE. What did it carry the last time a read saw it?
    const prior = book[name] || null;
    const tipSha = cleanSha(prior?.sha);
    if (!tipSha) {
      const record = { branch, key, state: "absent", sha: null, at: prior?.at || null, reason: missingTipReason(branch) };
      byBranch[name] = record;
      absent.push(record);
      continue;
    }
    // A RENAME KEEPS THE COMMIT: the new name's tip is exactly the old name's recorded sha. Follow it only when one
    // current branch carries that sha and it is not already another entry of this project's own list. When the sha is
    // shared (several branches at one commit, which is the normal shape of a fresh repository), the caller's REFLOG
    // CONFIRMATION is what names the branch git itself recorded the rename onto; `confirmed` is that answer, keyed by
    // the old name, and it wins over the sha guess.
    const confirmedTo = confirmed && typeof confirmed === "object" ? String(confirmed[name] || "").trim() : "";
    const confirmedLower = collapse(confirmedTo);
    if (confirmedTo && confirmedLower !== name && (local.has(confirmedLower) || remote.has(confirmedLower))) {
      const record = { branch: confirmedTo, key, state: "renamed", sha: tipSha, from: branch, remote: !local.has(confirmedLower), at };
      byBranch[name] = record;
      byBranch[confirmedLower] = record;
      offered.push(record);
      renamed.push({ from: branch, to: confirmedTo, key, sha: tipSha });
      set[confirmedLower] = { branch: confirmedTo, sha: tipSha, at };
      drop.push(name);
      continue;
    }
    const carriers = [];
    const seen = new Set();
    for (const [lower, sha] of currentShas) {
      if (lower === name || sha !== tipSha || seen.has(lower)) continue;
      seen.add(lower);
      carriers.push(local.get(lower) || remote.get(lower) || lower);
    }
    if (carriers.length === 1 && !wanted.has(collapse(carriers[0]))) {
      const to = carriers[0];
      const record = { branch: to, key, state: "renamed", sha: tipSha, from: branch, remote: !local.has(collapse(to)), at: at };
      byBranch[name] = record;
      byBranch[collapse(to)] = record;
      offered.push(record);
      renamed.push({ from: branch, to, key, sha: tipSha });
      set[collapse(to)] = { branch: to, sha: tipSha, at };
      drop.push(name);
      continue;
    }
    const why =
      carriers.length === 0
        ? `\`${branch}\` no longer resolves under refs/heads or the remote, and no current branch carries its last recorded tip ${shortSha(tipSha)}`
        : carriers.length > 1
          ? `\`${branch}\` no longer resolves under refs/heads or the remote, and ${carriers.length} branches carry its last recorded tip ${shortSha(tipSha)} (${carriers.map((n) => `\`${n}\``).join(", ")}), so the panel cannot tell which one is the renamed turnover`
          : `\`${branch}\` no longer resolves under refs/heads or the remote, and its last recorded tip ${shortSha(tipSha)} now names \`${carriers[0]}\`, which is already another turnover branch of this project`;
    const record = { branch, key, state: "absent", sha: tipSha, at: prior?.at || null, reason: why };
    byBranch[name] = record;
    absent.push(record);
  }
  return { byBranch, offered, absent, renamed, tips: { set, drop } };
}

/**
 * WHAT THE BOARD PRESENTS. `project` is a board record carrying the RAW `turnoverBranches` list (lib/projects.js) and
 * the `turnoverRef` stamp a check left on it. An entry with no stamp record is UNCHECKED and still offered: a name the
 * reader typed a second ago is not evidence of death, and the cut's own git step refuses it with a sentence when it is
 * wrong. An entry the stamp calls absent is NOT offered; it rides in `turnoverAbsent` with its sha and reason.
 */
export function turnoverView(project = {}) {
  const entries = turnoverBranchesOf(project);
  const stamp = project && typeof project.turnoverRef === "object" && project.turnoverRef ? project.turnoverRef : null;
  const byBranch = stamp && stamp.byBranch && typeof stamp.byBranch === "object" ? stamp.byBranch : {};
  const offered = [];
  const absent = [];
  const renamed = [];
  for (const entry of entries) {
    const branch = String(entry?.branch ?? "").trim();
    if (!branch) continue;
    const key = entry?.key || null;
    const record = byBranch[collapse(branch)] || null;
    if (record && record.state === "absent") {
      absent.push({ branch, key, sha: cleanSha(record.sha) || null, at: record.at || null, reason: String(record.reason || "").trim() || missingTipReason(branch) });
      continue;
    }
    const to = record && record.state === "renamed" && record.branch ? String(record.branch).trim() : branch;
    const moved = collapse(to) !== collapse(branch);
    offered.push({
      branch: to,
      key,
      state: record ? (record.state === "renamed" ? "renamed" : "live") : "unchecked",
      sha: cleanSha(record?.sha) || null,
      ...(moved ? { renamedFrom: branch } : {}),
    });
    if (moved) renamed.push({ from: branch, to, key, sha: cleanSha(record?.sha) || null });
  }
  return {
    turnoverBranches: offered,
    turnoverBranch: offered[0]?.branch || "",
    turnoverAbsent: absent,
    // A rename the CHECK followed is reported from its stamp even after the registry was rewritten to the new name:
    // the raw list no longer carries the old spelling, and the reader still wants to know the panel followed it.
    turnoverRenamed: Array.isArray(stamp?.renamed) && stamp.renamed.length
      ? stamp.renamed.filter((row) => row && row.from && row.to)
      : renamed,
  };
}

/** One absent entry, said in the one sentence every surface uses. */
export function turnoverAbsenceLine(entry = {}) {
  const branch = String(entry?.branch ?? "").trim() || "(no branch)";
  const sha = shortSha(entry?.sha);
  const when = String(entry?.at ?? "").trim();
  const carried = sha ? `; its last recorded tip was ${sha}${when ? ` at ${when}` : ""}` : "";
  const reason = String(entry?.reason ?? "").trim();
  return `${branch} is absent${carried}${reason ? ` - ${reason}` : ""}`;
}

// THE REFLOG'S OWN WORD, for the rename the sha cannot name. `git branch -m old new` writes
// `Branch: renamed refs/heads/old to refs/heads/new` into the MOVED branch's reflog, so when several branches share the
// recorded tip (every branch of a fresh repository starts at one commit), this is git's own record of which one the old
// name became. It is read for the CANDIDATES only - the branches whose tip is the recorded sha - so an ambiguous answer
// costs a handful of reflog reads, not one per branch in the repository. A deleted ref loses its reflog, so this can
// never turn a deletion into a rename.
export async function reflogRename({ git, repo, from = "", branches = [] } = {}) {
  const wanted = collapse(from);
  const path = String(repo ?? "").trim();
  if (!wanted || !path || typeof git !== "function") return "";
  for (const branch of Array.isArray(branches) ? branches : []) {
    const name = String(branch ?? "").trim();
    if (!name) continue;
    const out = await git(path, ["reflog", "show", "--format=%gs", name], 15000);
    if (!out || out.ok !== true) continue;
    for (const line of String(out.out || "").split("\n")) {
      const m = /^Branch: renamed refs\/heads\/(.+?) to refs\/heads\/(.+)$/.exec(line.trim());
      if (m && collapse(m[1]) === wanted && collapse(m[2]) === collapse(name)) return name;
    }
  }
  return "";
}
