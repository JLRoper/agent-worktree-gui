// The repository's own landing record: the head ref names of MERGED pull requests, read once per cleanup plan.
//
// WHY THIS MODULE EXISTS. `lib/cleanup-plan.js` used to offer two landedness proofs, ancestry and `git cherry`. This
// repository lands by SQUASH under `required_linear_history`, so GitHub RE-CREATES the commit: a landed branch is
// never an ancestor of main and its patch-ids never equal the squashed commit's, which makes `git cherry` mark every
// landed commit unique. Measured on 2026-12-18: 131 local branches, 25 of them named by a merged pull request's head,
// and the two git proofs answered for almost none of them, so every landed tree read "keep" forever.
//
// The pull request is the only record that says a branch landed, so the planner cites it. This module reads that
// record ONCE for a plan (one `gh api --paginate` command, about ten HTTP requests for 1,300 merged pull requests)
// and hands back a branch -> { number, head } map. A failure is NOT a plan failure: the answer says
// `answered: false` with the reason, the plan runs with the two git proofs it always had, and every row that would
// otherwise have been proved says plainly that the landing record could not be read.
//
// THE HEAD SHA TRAVELS WITH THE NAME, and the planner requires the branch tip to equal it. A name alone is not a
// commit: a turnover branch that merged later landings still carries the name of the pull request that first landed
// it, and 5 of the 26 name matches on 2026-12-18 were exactly that shape. Requiring the tip is what keeps the proof
// about the branch's actual work rather than about a string.
import { childExec } from "./child-tree.js";

/** How long one plan's answer is reused: a second press inside this window costs no second read. */
export const MERGED_PR_TTL_MS = 5 * 60_000;

/** GitHub's page size for the pulls endpoint; `--paginate` follows the Link headers for the rest. */
export const MERGED_PR_PAGE_SIZE = 100;

// The filter is part of the read: the pulls endpoint has no "merged" state, so a closed pull request without
// `merged_at` is a CLOSED one and must never enter the set. `head.ref` is the branch name GitHub recorded,
// `head.sha` the commit it merged.
const MERGED_JQ = '.[] | select(.merged_at != null) | "\\(.number)\\t\\(.head.ref)\\t\\(.head.sha)"';

/** `owner/repo` for a project: its recorded prRepo, else its remote URL when that is a GitHub one; "" otherwise. */
export function repoSlugOf(project = {}) {
  const direct = String(project?.prRepo || "").trim();
  if (/^[^/\s]+\/[^/\s]+$/.test(direct)) return direct;
  const url = String(project?.remoteUrl || "").trim();
  const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(url);
  return m ? `${m[1]}/${m[2]}` : "";
}

/**
 * The lines `gh api --jq` printed, as a map. The NEWEST pull request wins when a branch name was used twice: a
 * branch that landed, was reused for a second landing and merged twice must cite the second number.
 */
export function parseMergedPrs(text = "") {
  const byBranch = new Map();
  let prs = 0;
  for (const raw of String(text).split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const [num, ref, sha] = line.split("\t");
    if (!/^\d+$/.test(String(num || "")) || !String(ref || "").trim()) continue;
    prs += 1;
    const number = Number(num);
    const previous = byBranch.get(ref);
    if (!previous || number > previous.number) byBranch.set(ref, { number, head: String(sha || "").trim() });
  }
  return { byBranch, prs };
}

/**
 * Read every merged pull request of the project's GitHub repository. Never throws: an answer with `ok: false` and
 * `answered: false` is how "there is no landing record to cite" reaches the plan.
 */
export async function readMergedPrs({ project = {}, ghPath = "gh", timeout = 110_000, exec = childExec } = {}) {
  const repo = repoSlugOf(project);
  if (!repo) {
    return {
      ok: false,
      answered: false,
      repo: "",
      byBranch: new Map(),
      prs: 0,
      error: "the project names no GitHub repository, so there is no landing record to read",
    };
  }
  const args = ["api", "--paginate", `repos/${repo}/pulls?state=closed&per_page=${MERGED_PR_PAGE_SIZE}`, "--jq", MERGED_JQ];
  try {
    const { stdout } = await exec(ghPath, args, {
      encoding: "utf8",
      timeout,
      windowsHide: true,
      maxBuffer: 32 * 1024 * 1024,
    });
    const { byBranch, prs } = parseMergedPrs(stdout);
    return { ok: true, answered: true, repo, byBranch, prs, error: "" };
  } catch (e) {
    const code = String(e?.code ?? "");
    const words = String(e?.stderr || e?.message || e)
      .trim()
      .split("\n")[0];
    const error =
      code === "ENOENT"
        ? "the GitHub CLI (gh) is not on PATH, so the merged pull requests could not be read"
        : words || "the GitHub read failed";
    return { ok: false, answered: false, repo, byBranch: new Map(), prs: 0, error };
  }
}

// ONE read per repository per window: a 100-tree plan asks once, and a second press a moment later asks nothing.
// Only a SUCCESSFUL read is remembered - a failed read must be retried by the next plan rather than pinned for the
// length of the window, because the failure is what removes the third proof from every row.
const cache = new Map(); // repo -> { at, value }
const inflight = new Map(); // repo -> promise

/** Drop the cache. For a test that must count its own reads. */
export function clearMergedPrCache() {
  cache.clear();
  inflight.clear();
}

/** The cached read. `read`, `now` and `ttlMs` are the seams a test drives it through. */
export async function mergedPrsFor(project = {}, { ttlMs = MERGED_PR_TTL_MS, now = () => Date.now(), read = readMergedPrs } = {}) {
  const repo = repoSlugOf(project);
  if (!repo) return read({ project });
  const hit = cache.get(repo);
  if (hit && now() - hit.at < ttlMs) return hit.value;
  if (inflight.has(repo)) return inflight.get(repo);
  const pending = Promise.resolve()
    .then(() => read({ project }))
    .then((value) => {
      if (value?.ok) cache.set(repo, { at: now(), value });
      return value;
    })
    .catch((e) => ({
      ok: false,
      answered: false,
      repo,
      byBranch: new Map(),
      prs: 0,
      error: String((e && e.message) || e) || "the GitHub read failed",
    }))
    .finally(() => inflight.delete(repo));
  inflight.set(repo, pending);
  return pending;
}
