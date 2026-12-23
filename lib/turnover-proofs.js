// THE TWO LANDING PROOFS GIT CAN ANSWER: `tip-on-main` and `content-on-main` (queue row 1465, tiers two and three).
//
// WHY THEY ARE NOT IN lib/turnover-retire.js. That module is the RULE and it is pure: it takes facts and answers a plan,
// so a test can hand it a fixture and a dry run can hand it a measurement. These functions are READS - git processes, a
// cache, a timeout - and the rule must not grow a subprocess to be provable. So the reading lives here, both callers
// (the ref check in server.js and tools/turnover-retire.mjs) use this one copy, and the proof KIND each reading earns is
// the string lib/turnover-retire.js accepts.
//
//   tip-on-main      the recorded tip is in main's history. ONE `rev-list <main>` answers every candidate at once - a set
//                    of ancestors, read once and cached by main's sha - instead of one `merge-base --is-ancestor` spawn
//                    per name, which on this host is 0.6-4.7 s of main-thread block each (lib/project.js:89).
//   content-on-main  every file the tip touched is byte-identical between tip and main. Two spawns per candidate
//                    (`diff --name-only <tip>^ <tip>`, then `diff --quiet <tip> <main> -- <files>`), so the caller caps
//                    how many it asks per pass: a name the cap leaves unproved is asked again on the next pass, still
//                    absent, and nothing was retired on a guess.
//
// THE READ IS ASKED FOR ONLY WHEN IT CAN CHANGE THE ANSWER. A candidate is an absent entry with no release stamp whose
// own clock has closed (release instant, or the tips book's `absentSince`, plus the window). In the steady state that
// set is empty and a project pass pays no git read at all.
//
// A FAILED READ PROVES NOTHING. Every path answers "no proof" rather than a guess - the same fail-closed direction the
// prune obeys (lib/turnover-prune.js:105-112) - so a broken repository can keep a name but never retire one.
import { releasedAtFrom } from "./project-turnover.js";

/** How long the ancestor set for one project's main is reused. Ten minutes: main moves on a merge, and the sha is the key. */
export const TURNOVER_MAIN_CACHE_MS = 10 * 60 * 1000;
/** How many content proofs one call may spend. Two git spawns each, so a pass caps it and the rest wait for the next one. */
export const TURNOVER_CONTENT_PROOF_MAX = 8;

const cleanSha = (value) => {
  const sha = String(value ?? "").trim().toLowerCase();
  return /^[0-9a-f]{7,64}$/.test(sha) ? sha : "";
};
const cache = new Map(); // project name -> { at, sha, shas: Set }

/** The commit the project's main resolves to in this checkout: `origin/<main>` first, then main, master. */
export async function turnoverMainRefFor(project, { git } = {}) {
  if (typeof git !== "function") return { ref: "", sha: "" };
  const named = String(project?.mainBranch || "main").trim() || "main";
  for (const candidate of [`origin/${named}`, named, "main", "master"]) {
    const seen = await git(project.path, ["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`], 10000);
    if (seen && seen.ok === true && String(seen.out || "").trim()) {
      return { ref: candidate, sha: String(seen.out).trim().toLowerCase() };
    }
  }
  return { ref: "", sha: "" };
}

/** Every commit main carries, as a Set, cached by main's sha so a second pass in the same minutes pays nothing. */
export async function turnoverMainShasFor(project, { git, maxAgeMs = TURNOVER_MAIN_CACHE_MS, now = Date.now() } = {}) {
  const main = await turnoverMainRefFor(project, { git });
  if (!main.sha) return { ok: false, why: "the project has no main ref this checkout can see", main, shas: new Set() };
  const cached = cache.get(project.name);
  if (cached && cached.sha === main.sha && now - cached.at < maxAgeMs) return { ok: true, main, shas: cached.shas, cached: true };
  const listed = await git(project.path, ["rev-list", main.sha], 30000);
  if (!listed || listed.ok !== true) {
    return {
      ok: false,
      why: `git could not list main's history (${String((listed && (listed.err || listed.out)) || "no answer").slice(0, 140)})`,
      main,
      shas: new Set(),
    };
  }
  const shas = new Set(String(listed.out || "").split("\n").map((line) => line.trim().toLowerCase()).filter(Boolean));
  cache.set(project.name, { at: now, sha: main.sha, shas });
  return { ok: true, main, shas, cached: false };
}

/** The files a commit touched, and whether every one of them is byte-identical between the commit and main. */
export async function tipContentOnMain(project, tip, mainSha, { git } = {}) {
  if (typeof git !== "function") return false;
  const named = await git(project.path, ["diff", "--name-only", `${tip}^`, tip], 15000);
  if (!named || named.ok !== true) return false;
  const files = String(named.out || "").split("\n").map((line) => line.trim()).filter(Boolean);
  if (!files.length) return false;
  const same = await git(project.path, ["diff", "--quiet", tip, mainSha, "--", ...files], 15000);
  return Boolean(same && same.ok === true);
}

/**
 * THE PROOFS THE PLAN COULD USE THIS CALL, keyed by the lower-cased branch name.
 *
 * @param {object} input
 * @param {object} input.project    `{ name, path, mainBranch }`
 * @param {Array}  input.absent     the resolver's absent AND released records (a stamped one is skipped here)
 * @param {object} input.tips       the project's row of the tips book
 * @param {Date|string|number} input.now
 * @param {number} input.windowDays the retirement window, so a name still inside it costs no read
 * @param {Function} input.git      `(cwd, argv, timeoutMs) => { ok, out, err }`, the panel's own reader
 * @param {number} input.maxContent how many content proofs to spend (default TURNOVER_CONTENT_PROOF_MAX)
 *
 * @returns `{ proofs: { <lower>: "tip-on-main"|"content-on-main" }, checked, content, capped, main, why }`
 */
export async function turnoverLandingProofs({
  project = null,
  absent = [],
  tips = {},
  now = new Date(),
  windowDays = 30,
  git = null,
  maxContent = TURNOVER_CONTENT_PROOF_MAX,
  // A DRY RUN WANTS EVERY PROVABLE NAME, not only the ones whose clock has closed: it prints what the proof would retire
  // and what only lacks a clock. The check keeps the gate (a name inside its window cannot retire, so the read would be
  // spent for nothing), and the tool turns it off to report the whole picture.
  requireClock = true,
} = {}) {
  const atMs = typeof now === "number" ? now : Date.parse(String(now)) || Date.now();
  const windowMs = (Number(windowDays) > 0 ? Number(windowDays) : 30) * 24 * 60 * 60 * 1000;
  const candidates = [];
  for (const row of Array.isArray(absent) ? absent : []) {
    const branch = String(row?.branch || "").trim();
    if (!branch) continue;
    if (releasedAtFrom(row?.releasedAt)) continue;
    const lower = branch.toLowerCase();
    const tip = cleanSha(row?.sha) || cleanSha(tips?.[lower]?.sha);
    if (!tip) continue;
    const since = Date.parse(String(tips?.[lower]?.absentSince || ""));
    if (requireClock && (!Number.isFinite(since) || atMs < since + windowMs)) continue;
    candidates.push({ branch, lower, tip });
  }
  if (!candidates.length) return { proofs: {}, checked: 0, content: 0, capped: 0, main: null, why: "" };
  const ancestry = await turnoverMainShasFor(project, { git });
  if (ancestry.ok !== true) {
    return { proofs: {}, checked: candidates.length, content: 0, capped: 0, main: ancestry.main || null, why: ancestry.why };
  }
  const proofs = {};
  let content = 0;
  let capped = 0;
  for (const row of candidates) {
    if (ancestry.shas.has(row.tip)) {
      proofs[row.lower] = "tip-on-main";
      continue;
    }
    if (content >= Math.max(0, Number(maxContent) || 0)) {
      capped += 1;
      continue;
    }
    content += 1;
    if (await tipContentOnMain(project, row.tip, ancestry.main.sha, { git })) proofs[row.lower] = "content-on-main";
  }
  return { proofs, checked: candidates.length, content, capped, main: ancestry.main || null, why: "" };
}

/** Drop the ancestor cache. A tool that reads one project twice with a moved main wants the second read to be fresh. */
export function forgetTurnoverMainShas(project = null) {
  const name = String(project || "").trim();
  if (name) cache.delete(name);
  else cache.clear();
}
