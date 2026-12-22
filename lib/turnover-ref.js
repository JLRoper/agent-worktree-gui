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
//                         beside it with their branch, sha, recorded time and the FACTS of why they are gone.
//   turnoverAbsenceLine   one absent entry said as a sentence, COMPOSED from those facts. The facts are the record
//                         (`verdict`, `carrier`, `carriers`); a sentence is one surface's way of spending them, and
//                         the bar spends a column instead (queue row 1383).
//
// WHAT A VERDICT IS. An absent entry carries one of four, and no sentence of its own:
//
//   no-tip    the name does not resolve and the panel never recorded a tip for it
//   dropped   nothing carries its last recorded tip any more
//   carried   exactly one branch carries the tip, and that branch is ALREADY another turnover branch of this
//             project, so it is not this entry's rename
//   shared    several branches carry the tip, so the panel cannot tell which one a rename became
//
// A RELEASED ENTRY IS NOT ABSENT (queue row 1390). Here the turnover branch is what merges into main, and GitHub deletes
// a merged pull request's head. The registry keeps the NAME (it is the parent record that hangs child trees under their
// container) and the entry carries `releasedAt`/`releasedPr` (lib/project-turnover.js). Such an entry gets its own
// answer - `released`, with the pull request - and is never tested for a rename, because a merged branch's recorded tip
// can belong to a fresh sibling and a rename it never had would attach the container's work to the wrong branch.
//
// A stamp written before the verdict existed carries the old `reason` sentence instead; `absenceFacts` reads that
// sentence back into the verdict once, so an upgrade does not have to wait for the next ref check to word a column.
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

import { releasedAtFrom, releasedFields, releasedPrFrom, turnoverBranchesOf } from "./project-turnover.js";

/** The four answers one entry can have. `absent` is never offered; `renamed` is offered under its new name; `released`
 *  landed, and its pull request closed the head branch (queue row 1390). */
export const TURNOVER_REF_STATES = ["live", "renamed", "absent", "released"];

const collapse = (value) => String(value ?? "").trim().toLowerCase();
const cleanSha = (value) => {
  const sha = String(value ?? "").trim().toLowerCase();
  return /^[0-9a-f]{7,64}$/.test(sha) ? sha : "";
};
/** A sha as a sentence says it: the first 12 characters, which is what git's own short form shows for these commits. */
export const shortSha = (sha) => cleanSha(sha).slice(0, 12);

/** The four things an absent entry can be. See the header: the record carries one of these, never a sentence. */
export const ABSENT_VERDICTS = ["no-tip", "dropped", "carried", "shared"];

const backticked = (text) => [...String(text ?? "").matchAll(/`([^`]+)`/g)].map((m) => m[1].trim()).filter(Boolean);

/**
 * THE FACTS OF ONE ABSENT ENTRY: its verdict, the carrier branch when exactly one branch still holds the tip, and the
 * candidate branches when several do. Nothing here is worded for a surface; the bar spends a column, the log spends a
 * clause, and both read this.
 *
 * `record` is one entry of a stamp's `byBranch` (or of `turnoverAbsent`, which is the same shape). A stamp written
 * before the verdict existed carries only `reason`; that sentence is read back into a verdict HERE, once, so the
 * upgrade does not depend on the next ref check having run.
 */
export function absenceFacts(record = {}) {
  const stated = String(record?.verdict ?? "").trim();
  const reason = String(record?.reason ?? "").trim();
  const sha = cleanSha(record?.sha);
  let verdict = ABSENT_VERDICTS.includes(stated) ? stated : "";
  if (!verdict) {
    if (/no recorded tip/.test(reason)) verdict = "no-tip";
    else if (/no current branch carries its last recorded tip/.test(reason)) verdict = "dropped";
    else if (/already another turnover branch/.test(reason)) verdict = "carried";
    else if (/\d+ branches carry its last recorded tip/.test(reason)) verdict = "shared";
    else verdict = sha ? "dropped" : "no-tip";
  }
  let carrier = String(record?.carrier ?? "").trim();
  let carriers = Array.isArray(record?.carriers) ? record.carriers.map((name) => String(name ?? "").trim()).filter(Boolean) : [];
  const names = backticked(reason);
  if (verdict === "carried" && !carrier) carrier = names[1] || "";
  if (verdict === "shared" && !carriers.length) carriers = names.slice(1);
  if (verdict === "carried" && carrier) carriers = [carrier];
  return { verdict, carrier, carriers };
}

/**
 * ONE ABSENT ENTRY AS A CLAUSE, for a surface that has room for words (the log line, a tooltip). The bar does NOT use
 * this: it prints a column (queue row 1383), because 100 of these sentences is 29KB of text the reader already has in
 * the rows underneath.
 */
export function absenceVerdictLine(entry = {}) {
  const facts = absenceFacts(entry);
  const sha = shortSha(entry?.sha);
  const where = "no longer resolves under refs/heads or the remote";
  if (facts.verdict === "no-tip") return `${where}, and the panel has no recorded tip for it`;
  if (facts.verdict === "dropped") return `${where}, and no current branch carries its last recorded tip ${sha}`;
  if (facts.verdict === "carried") {
    return `${where}, and its last recorded tip ${sha} now names \`${facts.carrier || "(no branch)"}\`, which is already another turnover branch of this project`;
  }
  return `${where}, and ${facts.carriers.length} branches carry its last recorded tip ${sha} (${facts.carriers
    .map((name) => `\`${name}\``)
    .join(", ")}), so the panel cannot tell which one is the renamed turnover`;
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
 * @returns {{byBranch: object, offered: Array, absent: Array, released: Array, renamed: Array, tips: {set: object, drop: string[]}}}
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
  const released = [];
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
    // THE NAME IS GONE, BUT IT MAY HAVE LANDED (queue row 1390). A released entry is answered as released with the pull
    // request that merged it and is NOT offered, and it is answered BEFORE the rename test: a merged branch's recorded
    // tip is a commit some sibling can share, and following that would hang the container's children under a branch the
    // landing never touched. The tip it carried is still reported, because it is what the deleted ref pointed at.
    const releasedAt = releasedAtFrom(entry?.releasedAt);
    const releasedPr = releasedPrFrom(entry?.releasedPr);
    if (releasedAt || releasedPr) {
      const tip = book[name] || null;
      const record = { branch, key, state: "released", sha: cleanSha(tip?.sha) || null, at: tip?.at || null, ...releasedFields({ releasedAt, releasedPr }) };
      byBranch[name] = record;
      released.push(record);
      continue;
    }
    // THE NAME IS GONE. What did it carry the last time a read saw it?
    const prior = book[name] || null;
    const tipSha = cleanSha(prior?.sha);
    if (!tipSha) {
      const record = { branch, key, state: "absent", sha: null, at: prior?.at || null, verdict: "no-tip" };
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
        ? { verdict: "dropped" }
        : carriers.length > 1
          ? { verdict: "shared", carriers: carriers.map((n) => String(n).trim()) }
          : { verdict: "carried", carrier: carriers[0] };
    const record = { branch, key, state: "absent", sha: tipSha, at: prior?.at || null, ...why };
    byBranch[name] = record;
    absent.push(record);
  }
  return { byBranch, offered, absent, released, renamed, tips: { set, drop } };
}

/**
 * WHAT THE BOARD PRESENTS. `project` is a board record carrying the RAW `turnoverBranches` list (lib/projects.js) and
 * the `turnoverRef` stamp a check left on it. An entry with no stamp record is UNCHECKED and still offered: a name the
 * reader typed a second ago is not evidence of death, and the cut's own git step refuses it with a sentence when it is
 * wrong. An entry the stamp calls absent is NOT offered; it rides in `turnoverAbsent` with its sha and reason.
 *
 * A RELEASED ENTRY IS CARRIED BESIDE BOTH (queue row 1390), in `turnoverReleased`: it is not offered (its head branch
 * was deleted at merge, so a cut from it fails) and it is not absent (it landed, and the bar says so in one grey row).
 * The entry's own stamp is enough to read it that way - `releasedAt`/`releasedPr` are the record - so a project whose
 * check has not run since the stamp was written still draws it as released instead of as a lost tip. A check that finds
 * the branch RESOLVING wins over the stamp: a human re-cut under a released name is a branch, and only a human clears
 * the stamp (nothing here does).
 */
export function turnoverView(project = {}) {
  const entries = turnoverBranchesOf(project);
  const stamp = project && typeof project.turnoverRef === "object" && project.turnoverRef ? project.turnoverRef : null;
  const byBranch = stamp && stamp.byBranch && typeof stamp.byBranch === "object" ? stamp.byBranch : {};
  const offered = [];
  const absent = [];
  const released = [];
  const renamed = [];
  for (const entry of entries) {
    const branch = String(entry?.branch ?? "").trim();
    if (!branch) continue;
    const key = entry?.key || null;
    const record = byBranch[collapse(branch)] || null;
    const live = Boolean(record && (record.state === "live" || record.state === "renamed"));
    if (!live) {
      // A RECORD THAT SAYS RELEASED IS ENOUGH on its own: the fields were checked when it was written, and a record
      // whose stamp was lost must still not be drawn as an offered branch.
      const fromRecord = record?.state === "released";
      const stampAt = releasedAtFrom(entry.releasedAt) || (fromRecord ? releasedAtFrom(record.releasedAt) : "");
      const stampPr = releasedPrFrom(entry.releasedPr) || (fromRecord ? releasedPrFrom(record.releasedPr) : 0);
      if (fromRecord || stampAt || stampPr) {
        released.push({
          branch,
          key,
          sha: cleanSha(record?.sha) || null,
          at: record?.at || null,
          ...releasedFields({ releasedAt: stampAt, releasedPr: stampPr }),
        });
        continue;
      }
    }
    if (record && record.state === "absent") {
      // THE FACTS, not a sentence: the bar prints a column per row and the log composes its own clause, so the state
      // read does not carry 100 copies of the same 250-character explanation (queue row 1383).
      const facts = absenceFacts(record);
      absent.push({
        branch,
        key,
        sha: cleanSha(record.sha) || null,
        at: record.at || null,
        verdict: facts.verdict,
        ...(facts.carrier ? { carrier: facts.carrier } : {}),
        ...(facts.carriers.length ? { carriers: facts.carriers } : {}),
      });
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
    turnoverReleased: released,
    // A rename the CHECK followed is reported from its stamp even after the registry was rewritten to the new name:
    // the raw list no longer carries the old spelling, and the reader still wants to know the panel followed it.
    turnoverRenamed: Array.isArray(stamp?.renamed) && stamp.renamed.length
      ? stamp.renamed.filter((row) => row && row.from && row.to)
      : renamed,
  };
}

/** One absent entry, said in the one sentence every surface uses when it has room for words. */
export function turnoverAbsenceLine(entry = {}) {
  const branch = String(entry?.branch ?? "").trim() || "(no branch)";
  const sha = shortSha(entry?.sha);
  const when = String(entry?.at ?? "").trim();
  const carried = sha ? `; its last recorded tip was ${sha}${when ? ` at ${when}` : ""}` : "";
  // A stamp from before the verdict carries a written `reason`; that sentence is used as it stands, so an old record
  // still reads the way it was recorded. A record of facts has its clause composed here.
  const said = String(entry?.reason ?? "").trim() || absenceVerdictLine(entry);
  return `${branch} is absent${carried}${said ? ` - ${said}` : ""}`;
}

/**
 * ONE RELEASED ENTRY, for the log and for a tool's line - never for the bar, which prints a grey row of three facts
 * instead (queue row 1390). It says what happened in the words the record supports: the pull request that merged it,
 * and that its head branch went with the merge rather than vanishing.
 */
export function turnoverReleaseLine(entry = {}) {
  const branch = String(entry?.branch ?? "").trim() || "(no branch)";
  const pr = releasedPrFrom(entry?.releasedPr);
  const when = String(entry?.releasedAt ?? "").trim();
  const merged = pr ? `merged as pull request #${pr}${when ? ` at ${when}` : ""}` : when ? `merged at ${when}` : "merged";
  return `${branch} was released - ${merged} and its head branch was deleted; the name is kept for the trees hung under it`;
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
