// THE RELEASE STAMP: a turnover name whose pull request merged and whose head branch the merge deleted (queue row 1390).
//
// THE SHAPE OF THIS REPOSITORY IS WHY THIS FILE EXISTS. Here a turnover branch is what merges into main, and the host
// deletes a merged pull request's head. Measured 2026-12-22 on agent-worktree-gui: of 169 names in the generated
// `turnoverBranches` list, 100 no longer resolved anywhere - and every one of them was a branch whose pull request read
// MERGED with a head sha equal to the tip the panel had recorded for it. The name cannot be dropped: it is the parent
// record that hangs child trees under their container (`parents.json`, `branch-parents.json`), so the panel keeps it and
// marks it. `releasedAt` and `releasedPr` on the entry (lib/project-turnover.js) are that mark.
//
// THE RULE IS TWO FACTS AND ONE REFUSAL:
//
//   1. the pull request is MERGED (a closed one without `merged_at` never stamps anything), and
//   2. its head ref is the entry's branch, and - when the panel recorded a tip for the branch - its head sha IS that
//      tip. A name alone is not a commit: a turnover branch that landed twice carries the name of the first landing,
//      and a reused name is exactly the case where a name-only match would stamp the wrong pull request.
//   3. the entry's branch does not resolve any more. The caller passes the resolver's ABSENT records, which are by
//      construction names that resolve nowhere, so a still-live branch can never be stamped by this module - and a
//      project whose branch was re-cut under a released name reads live, never released.
//
// WHAT IT DOES NOT DO: it never clears a stamp, never drops a name, and never writes. The write belongs to the caller
// (`setProjectTurnover` in the composition root), so the file, the live config, the registry and the store patch move
// together the way every other turnover write does.

const collapse = (value) => String(value ?? "").trim().toLowerCase();
const cleanSha = (value) => {
  const sha = String(value ?? "").trim().toLowerCase();
  return /^[0-9a-f]{7,64}$/.test(sha) ? sha : "";
};
const iso = (value) => {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const ms = Date.parse(text);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : "";
};

/** A pull request record that says a landing happened: MERGED, with a merge instant this record carries. */
export function mergedPr(row) {
  if (!row || typeof row !== "object") return null;
  const number = Number(row.number);
  const ref = String(row.headRefName ?? "").trim();
  if (!Number.isInteger(number) || number <= 0 || !ref) return null;
  const mergedAt = iso(row.mergedAt);
  const state = String(row.state ?? "").trim().toUpperCase();
  if (!mergedAt && state !== "MERGED") return null;
  return { number, headRefName: ref, headRefOid: cleanSha(row.headRefOid), mergedAt };
}

/**
 * THE STAMP ONE ABSENT ENTRY EARNS, or the reason it earns none. `prs` is every pull request the panel's own index holds
 * for the project (lib/project.js `prIndex`, `gh pr list --state all`), in any state - closed ones are filtered here.
 *
 * The NEWEST merged pull request wins when a branch name was used twice: a branch that landed, was reused and landed
 * again must cite the second number, which is the same rule lib/merged-prs.js applies to its own read.
 */
export function releaseStampFor(entry = {}, { prs = [], at = new Date().toISOString() } = {}) {
  const branch = String(entry?.branch ?? "").trim();
  if (!branch) return { ok: false, why: "the entry names no branch" };
  const wanted = collapse(branch);
  const tip = cleanSha(entry?.sha);
  let best = null;
  let byNameOnly = false;
  for (const row of Array.isArray(prs) ? prs : []) {
    const pr = mergedPr(row);
    if (!pr || collapse(pr.headRefName) !== wanted) continue;
    // THE TIP DECIDES. A recorded sha that disagrees with the pull request's head is a DIFFERENT landing under the same
    // name, and stamping this entry with it would claim the entry's work merged when its own commit never did.
    if (tip && pr.headRefOid && pr.headRefOid !== tip) continue;
    if (tip && !pr.headRefOid) continue;
    if (!best || pr.number > best.number) {
      best = pr;
      byNameOnly = !tip;
    }
  }
  if (!best) {
    return {
      ok: false,
      why: tip
        ? `no merged pull request names ${branch} at its recorded tip ${tip.slice(0, 12)}`
        : `no merged pull request names ${branch}`,
    };
  }
  return {
    ok: true,
    branch,
    releasedAt: best.mergedAt || iso(at) || new Date().toISOString(),
    releasedPr: best.number,
    sha: tip || best.headRefOid || "",
    byNameOnly,
    why: byNameOnly
      ? `its recorded tip is unknown, so pull request #${best.number}'s merged head ref is the record`
      : `pull request #${best.number} merged it, and its head branch went with the merge`,
  };
}

/**
 * EVERY STAMP THE PRESENT STATE EARNS. `absent` is `resolveTurnoverRefs().absent` (names that resolve nowhere, each with
 * the tip it used to carry); `prs` is the project's pull request records; `at` is the instant a merge date is missing.
 *
 * @returns {{stamps: Array, skipped: Array}} - `stamps` are ready to be written onto the entries, `skipped` says why each
 *          other absent entry earned none (so a tool or a test can print the whole answer instead of a count).
 */
export function releaseStamps({ absent = [], prs = [], at = new Date().toISOString() } = {}) {
  const stamps = [];
  const skipped = [];
  for (const entry of Array.isArray(absent) ? absent : []) {
    const branch = String(entry?.branch ?? "").trim();
    if (!branch) continue;
    if (entry.releasedAt || entry.releasedPr) {
      skipped.push({ branch, why: "already released" });
      continue;
    }
    const found = releaseStampFor(entry, { prs, at });
    if (!found.ok) {
      skipped.push({ branch, why: found.why });
      continue;
    }
    stamps.push({ branch, releasedAt: found.releasedAt, releasedPr: found.releasedPr, sha: found.sha, byNameOnly: found.byNameOnly, why: found.why });
  }
  return { stamps, skipped };
}

/**
 * THE NEXT LIST: `entries` in their own order with the stamps written on, each entry keeping its key and every other
 * field. A branch the stamps do not name is passed through untouched, which is what makes this safe to run on every
 * ref check - a pass with nothing to say writes the list it was handed.
 */
export function withReleaseStamps({ entries = [], stamps = [] } = {}) {
  const byBranch = new Map();
  for (const stamp of Array.isArray(stamps) ? stamps : []) {
    const branch = collapse(stamp?.branch);
    if (branch) byBranch.set(branch, stamp);
  }
  let applied = 0;
  const next = [];
  for (const entry of Array.isArray(entries) ? entries : []) {
    const branch = String(entry?.branch ?? "").trim();
    if (!branch) continue;
    const stamp = byBranch.get(collapse(branch));
    if (!stamp || entry.releasedAt || entry.releasedPr) {
      next.push(entry);
      continue;
    }
    applied += 1;
    next.push({ ...entry, releasedAt: stamp.releasedAt, ...(stamp.releasedPr ? { releasedPr: stamp.releasedPr } : {}) });
  }
  return { entries: next, applied };
}
