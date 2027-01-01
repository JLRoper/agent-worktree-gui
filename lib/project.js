// Main-thread project-level git helpers (few calls per project, unlike the
// per-worktree scans which go through the worker pool).
// The panel's child supervisor: every helper here carries a hard ceiling for its kind and is killed with
// its tree at the deadline, when its scope settles and on shutdown (lib/child-tree.js).
import { childExec } from "./child-tree.js";
import { existsSync } from "node:fs";
import path from "node:path";
import { gitIn } from "./scan.js";
import { gitRead } from "./remote-reads.js";
import { resolveBaseRef } from "./base-ref.js";
import { tagOf } from "./tree-names.js";
import { linkFor, prListing, docOf, hostIdFor } from "./hosts.js";
import { heldBack, failed as hostFailed, answered as hostAnswered, looksLikeHostTrouble } from "./remote-backoff.js";
// THE READS ARE NAMED WHERE THEY RUN (queue row 1283): every remote read records its command, host, timeout and
// outcome in the one book /api/build and the boot report read.
import * as remoteStatus from "./remote-status.js";
// The shared leveled logger (lib/log.js): a failed PR listing is a warn, not an untagged line.
import { logger } from "./log.js";

const pexec = childExec;

// THE TIMEOUTS THE REMOTE READS HONOUR, named once (queue row 1283). The book records the value the read was given,
// so the line in the log and the record on /api/build cannot disagree with what git or fetch actually enforced.
export const LS_REMOTE_TIMEOUT_MS = 45000;
export const PR_REST_TIMEOUT_MS = 20000;
export const PR_GH_TIMEOUT_MS = 60000;

// One line per remote read that did not answer, or that spent half its timeout: the remote phase's own logging. It
// names the project, the command, the host, the timeout it was given and how it ended, because that is what a reader
// looking at a slow boot needs and what the boot report repeats.
function noteRemoteRead(project, wait) {
  if (!wait) return;
  const slow = Number(wait.ms) >= Math.max(1000, Number(wait.timeoutMs) / 2);
  if (wait.state === "answered" && !slow) return;
  const said = `${wait.command} on ${wait.host || "the remote"} for ${project.name}: ${wait.state} after ${wait.ms}ms (timeout ${wait.timeoutMs}ms)`;
  if (wait.state === "answered") logger.info(`remote read ${said}`);
  else logger.warn(`remote read ${said}${wait.reason ? ` - ${wait.reason}` : ""}`);
}

// A caller may hand over the Hosts object (server.js does) or a plain loaded document (a test does); docOf (lib/hosts.js)
// is the one helper for that, so neither has to know about the other.

export async function worktreeList(projectPath) {
  const r = await gitIn(projectPath, ["worktree", "list", "--porcelain"], 25000);
  if (!r.ok) throw new Error(`git worktree list failed in ${projectPath}: ${r.err || r.out}`);
  const out = [];
  let cur = null;
  for (const line of r.out.split("\n")) {
    if (line.startsWith("worktree ")) {
      cur = { path: line.slice("worktree ".length).trim() };
      out.push(cur);
    } else if (cur && line.startsWith("branch ")) {
      cur.branch = line.slice("branch ".length).trim().replace(/^refs\/heads\//, "");
    }
  }
  return out;
}

// Where a path sits relative to the project, in the spelling every comparison here uses: resolved, backslashes
// to forward slashes, case folded, no trailing separator. Windows prints `C:\…`, the store keeps `C:/…`, and a
// project may be configured with either, so the raw strings must never be compared. Symlinks are NOT resolved:
// git's own worktree list reports the path it registered, and that is the path the row is keyed on.
const pathKey = (p) => {
  const raw = String(p ?? "").trim();
  if (!raw) return "";
  return path.resolve(raw).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
};

// Is `p` the project's own root, or inside it? Equality counts: the primary checkout IS the project, and its row
// is the one that carries `ON MAIN`.
//
// This is the board's membership test, and it is deliberately about the FOLDER, not about the repository. A
// `git worktree list` answer is per REPOSITORY and names every tree of it wherever it sits on disk — a lander's
// comparison trees under `%LOCALAPPDATA%/hermes/cache/scratch/land-check/` are worktrees of this repo just as
// much as `.worktrees/…` is, and boarding them drew nine basenames with no tag, detached HEADs and duplicated
// `land/*` branches as if they were this project's work. A tree the panel did not cut and cannot name is not a
// row: the panel's own tree lives at `<project>/.worktrees/<slug>-<tag>` (renameWorktree), and the trees a
// reader cuts by hand live inside the checkout too. A sibling prefix must not match — `agent-worktree-gui-old`
// is a different project, not a subdirectory of this one.
export function isInsideProject(projectPath, p) {
  const root = pathKey(projectPath);
  const dir = pathKey(p);
  if (!root || !dir) return false;
  return dir === root || dir.startsWith(`${root}/`);
}

// Split a `git worktree list` answer into the trees this project owns and the ones git only mentions because
// they share a repository with it. Exported pure so the split is proved without a repository (test/
// worktree-board.test.js) — the caller supplies whatever the listing said.
export function projectWorktrees(projectPath, entries = []) {
  const kept = [];
  const outside = [];
  for (const entry of entries || []) {
    if (!entry || !entry.path) continue;
    (isInsideProject(projectPath, entry.path) ? kept : outside).push(entry);
  }
  return { kept, outside };
}

export async function projectMeta(project) {
  // A project without a remote is compared against its own main branch, so the panel still
  // says something useful instead of erroring on a missing <remote>/<branch> ref. A project whose CONFIGURED remote
  // is not one this checkout has (config.json is the reader's file) is read against the remote that is there, and
  // named once in the log — lib/base-ref.js owns that rule, and the scheduler's per-row `ctxFor` calls the same
  // helper, so the header and the rows cannot end up naming different refs.
  const { remote, remoteRef } = await resolveBaseRef(project);
  if (!remoteRef) return { error: "no base ref: project has no remote and no main branch" };
  // A repo with no commits yet has nothing to resolve; report it as such, not as an error.
  if (project.empty) return { remoteRef, hasRemote: Boolean(remote), noCommits: true };
  // TWO git processes, not five. `for-each-ref` is the one command that prints several refs' fields at once, so it
  // answers the remote tip's sha, subject and date AND the local main's sha in a single spawn; `rev-list` stays its
  // own process because only it can count a range. On this machine a git spawn blocks its event loop for 0.6-4.7 s
  // under the endpoint filter, so 5 -> 2 is the difference between ~8 s and ~3 s per project per pass.
  const patterns = [`refs/heads/${project.mainBranch}`];
  if (remote) patterns.push(`refs/remotes/${remoteRef}`);
  // ONE git process for the fields AND the count. `%(ahead-behind:<committish>)` (git 2.41+) prints "<ahead>
  // <behind>" for the ref against that committish - the pair `rev-list --left-right --count` gives, in the other
  // order - so the count rides in the answer the refs' fields already need. A boot reads this for every recent
  // project before it reads a single row, so the second process per project was 13 of the boot's spawns.
  // On a git that does not know the placeholder the call fails (a bogus committish fails it too), and the retry
  // below is the previous two-process shape: same answer, one more process, and only on that host.
  const fields = (withCount) =>
    "--format=%(refname:short)%09%(objectname:short)%09%(committerdate:iso-strict)%09%(subject)" +
    (withCount ? `%09%(ahead-behind:${remoteRef})` : "");
  let refs = await gitIn(project.path, ["for-each-ref", fields(true), ...patterns]);
  const counted = refs.ok;
  let lr = null;
  if (!counted) {
    [refs, lr] = await Promise.all([
      gitIn(project.path, ["for-each-ref", fields(false), ...patterns]),
      gitIn(project.path, ["rev-list", "--left-right", "--count", `${remoteRef}...${project.mainBranch}`]),
    ]);
  }
  const byName = new Map();
  let mainCount = null;
  if (refs.ok) {
    for (const line of refs.out.split("\n")) {
      const parts = line.split("\t");
      const short = parts[0];
      const sha = parts[1];
      const date = parts[2];
      // The count is the LAST field only in the one-process shape; a subject may itself carry a tab, so the
      // fields are read from the end rather than sliced from the front.
      const subject = (counted ? parts.slice(3, -1) : parts.slice(3)).join("\t");
      if (!short || !short.trim()) continue;
      byName.set(short.trim(), {
        sha: (sha || "").trim() || null,
        date: (date || "").trim() || null,
        subject: subject.trim() || null,
      });
      if (counted && short.trim() === project.mainBranch) mainCount = String(parts[parts.length - 1] || "").trim();
    }
  }
  const tip = byName.get(remoteRef) || null;
  const local = byName.get(project.mainBranch) || null;
  const meta = { remoteRef, hasRemote: Boolean(remote) };
  if (!tip || !tip.sha) {
    return { ...meta, error: `cannot resolve ${remoteRef}: ${String(refs.err || refs.out || "").trim()}` };
  }
  meta.remoteTip = tip.sha;
  meta.remoteTipSubject = tip.subject;
  meta.remoteTipDate = tip.date;
  meta.localMain = local?.sha || null;
  if (counted) {
    const [ahead, behind] = String(mainCount || "").split(/\s+/).map((n) => Number.parseInt(n, 10));
    meta.mainAhead = Number.isFinite(ahead) ? ahead : null;
    meta.mainBehind = Number.isFinite(behind) ? behind : null;
  } else if (lr.ok) {
    const [behind, ahead] = lr.out.split(/\s+/).map((n) => Number.parseInt(n, 10));
    meta.mainBehind = Number.isFinite(behind) ? behind : null;
    meta.mainAhead = Number.isFinite(ahead) ? ahead : null;
  }
  return meta;
}

const cache = new Map();
function memo(key, ttlMs, factory) {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < ttlMs) return hit.promise;
  const promise = Promise.resolve().then(factory);
  cache.set(key, { at: now, promise });
  promise.catch(() => cache.delete(key));
  return promise;
}

// `dialGate` is the scheduler's per-host dial gate (lib/scheduler.js, `dialGate`) handed in by the caller that owns
// one: a remote read that opens an SSH connection has to take the same host's next slot as a fetch, or the two paths
// spend the host's connection budget as if the other did not exist. It is optional and defaults to null so a caller
// with no scheduler (a probe, a test, the memo's own readers) keeps the read it always had.
const missingRepoWarned = new Set();

export function remoteHeads(project, ttlSeconds, hosts = null, dialGate = null, pool = null) {
  if (!project.remote) return Promise.resolve(new Set());
  return memo(`heads:${project.path}:${project.remote}`, ttlSeconds * 1000, async () => {
    const set = new Set();
    if (project.path && !existsSync(project.path)) {
      if (!missingRepoWarned.has(project.path)) {
        if (missingRepoWarned.size >= 200) missingRepoWarned.clear();
        missingRepoWarned.add(project.path);
        logger.warn(`remote read skipped for ${project.name || project.path}: directory does not exist (${project.path})`);
      }
      return set;
    }
    // A host that is not answering is not dialled again (lib/remote-backoff.js): the empty set is the
    // same answer this call leaves when the remote cannot be reached, and the branch cell already reads
    // "unverified" for it — the chip must never turn that into a stronger claim. The id comes from the
    // hosts mapping (2026-11-09): `project.host` is not a field the registry sets, so keying on it left
    // this path outside the hold — and outside the "answered again" recovery — entirely.
    const hostId = hostIdFor(hosts, project);
    if (hostId && heldBack(hostId)) return set;
    // THE DIAL IS PACED BY THE HOST, NOT BY THIS CALLER (queue row 1080). The PR-list refresh asks every project
    // for its heads, so the memo above turns one refresh into 131 `ls-remote` calls - 131 new SSH connections, which
    // is a burst at the host whatever the fetch loop is doing. The slot is claimed AFTER the host hold (a held host
    // is not dialled at all) and BEFORE the spawn, and the key is the one the fetch loop charges
    // (lib/scheduler.js, `dialKey`): the host id, or this project's path when no host resolves. The same key puts
    // the fetch loop and this read on ONE budget per host: the host counts connections, not code paths.
    // THE READ IS NAMED BEFORE IT WAITS FOR THE HOST'S SLOT (queue row 1283). A dial queued behind a busy host is the
    // wait a reader most needs named, so the record starts BEFORE the gate: its duration then includes the wait for the
    // slot - which is git.sefl.com's six seconds per dial when the boot asks eight projects at once - and its timeout is
    // still the ceiling the dial itself is given.
    const command = `git ls-remote --heads ${project.remote || "origin"}`;
    remoteStatus.readStarted(project.path, { project: project.name, kind: "heads", command, host: hostId || "", timeoutMs: LS_REMOTE_TIMEOUT_MS });
    if (typeof dialGate === "function") await dialGate(hostId || `path:${project.path}`);
    // THE SPAWN IS NOT THE LOOP'S (queue row 1590). `gitRead` asks the pool's `gitread` job, so this ssh dial and its
    // `CreateProcess` run on a worker thread; a pool that refuses falls back to this thread inside the seam, and the
    // answer, the parser below, the host backoff and the record above are the ones this read always produced.
    const r = await gitRead(project, ["ls-remote", "--heads", project.remote], { pool, timeoutMs: LS_REMOTE_TIMEOUT_MS, kind: "heads" });
    if (!r.ok) {
      noteRemoteRead(project, remoteStatus.readFinished(project.path, { kind: "heads", ok: false, reason: r.err }));
      if (hostId && looksLikeHostTrouble(r.err)) hostFailed(hostId, r.err);
      return set;
    }
    noteRemoteRead(project, remoteStatus.readFinished(project.path, { kind: "heads", ok: true }));
    if (hostId) hostAnswered(hostId);
    for (const line of r.out.split("\n")) {
      const m = /refs\/heads\/(.+)$/.exec(line);
      if (m) set.add(m[1]);
    }
    return set;
  });
}

// A branch's page on the remote's web UI, or null.
//
// The SHAPE of that URL is not decided here any more: it is the `links.branch` template of the project's host record
// (lib/hosts.js, the panel's hosts.json), so github and git.sefl.com — and a host nobody has seen yet — differ by data and
// not by a code path. `linkFor()` is the one place that turns a template plus coordinates into a URL, and it refuses
// to build one when the project has no host mapping or the host's record does not carry that link. A project whose
// mapping is missing therefore gets NO link and a sentence, rather than a guessed URL that would 404.
//
// The branch is encoded per path segment by the template renderer: `wtgui/foo-1a2b3c` is addressed as
// `tree/wtgui/foo-1a2b3c` (the shape GitHub documents), while a token inside a query string is encoded whole, which
// is what Bitbucket's `browse?at=refs%2Fheads%2F...` needs.
// One place that answers "does the remote have this branch, and where is its page": the row's own scan answer
// (`remoteBranch`, from `ls-remote` — per project and cached, never per row) with the local refs as the offline
// fallback, and the project's `fetchNote` for why the remote could not be asked. Every caller gets the same words,
// so the cell, the detail strip and any test cannot disagree — including the one word the cell draws (`chip`).
export function branchLink({ project = {}, row = {}, offline = null, hosts = null, fetchNote = "" } = {}) {
  const branch = String(row.branch || "").trim();
  const remote = project.remote || null;
  if (!branch || branch === "HEAD") return { url: null, why: "no branch was read for this worktree", onRemote: null, chip: null };
  if (!remote) return { url: null, why: "no remote configured", onRemote: null, chip: null };
  const seen = String(row.remoteBranch || "");
  const known = offline instanceof Set ? offline.has(branch) : typeof offline === "boolean" ? offline : null;
  let onRemote = null;
  let how = "";
  if (seen === "exists") {
    onRemote = true;
    how = `the remote ${remote} lists it`;
  } else if (seen === "gone") {
    onRemote = false;
    how = `the remote ${remote} does not list it`;
  } else if (known !== null) {
    // The remote itself could not be reached (or has not been read yet): the last fetch's refs are the offline
    // answer, and the title says which of the two it came from.
    onRemote = known;
    how = known
      ? `refs/remotes/${remote}/${branch} is here from the last fetch (the remote itself was not asked)`
      : `there is no refs/remotes/${remote}/${branch} either (the remote itself was not asked)`;
  }
  if (onRemote !== true) {
    // "local only" is a claim about the REMOTE, so it is only said when the remote itself answered (`gone`). The
    // stale-refs answer says what it is — the branch is not in the last fetch's refs and the remote was not asked —
    // because a branch pushed from another box after that fetch is exactly the branch the stronger sentence would
    // lie about, and the cell's tooltip is where a reader goes to find out how sure the panel is.
    //
    // A row the panel could not answer for is only as useful as the reason it could not, and the panel already holds
    // that reason: `maybeFetch` records a failed fetch on the project as `fetchNote`. Without it the reader saw
    // "the remote could not be reached" and had to go to the project's own header — or nowhere — to learn why, so a
    // row that is probably on the remote read as one that was never pushed. The note is quoted, not summarised:
    // it is git's own sentence, and it is the one thing that tells "no credentials" from "wrong host".
    const note = String(fetchNote || "").trim();
    const said = seen === "gone" || !note ? "" : ` — the project's last fetch said: ${note}`;
    const why =
      seen === "gone"
        ? `local only — this branch has no copy on the remote (${how})`
        : onRemote === false
          ? `not on the remote as of the last fetch — ${how}${said}`
          : `cannot tell whether the remote has this branch yet (${seen === "unknown" ? "the remote could not be reached" : "the scan has not read it"})${said}`;
    // The chip is the whole at-a-glance answer, and there are two of them because there are two claims: `local` is
    // the remote's own denial, `unverified` is the panel saying it could not tell. The second is drawn only when
    // there is no link to read instead — a row the last fetch's refs did resolve to a page already looks linked, and
    // a word beside it would say nothing a reader needs. A project with no remote claims neither (see above).
    const chip = seen === "gone" ? "local" : "unverified";
    return { url: null, why, onRemote, remote, chip };
  }
  const link = linkFor(docOf(hosts), project, "branch", { branch, sha: row.head, main: project.mainBranch });
  if (!link.url) {
    return { url: null, why: `${remote} has this branch, but its page cannot be built: ${link.why}`, onRemote: true, remote, chip: null };
  }
  return { url: link.url, why: "", onRemote: true, remote, how, chip: null };
}

// The PR index, keyed by the two names a row can be looked up by. A branch name is NOT stable in this panel:
// it renames a finished worktree's BRANCH after the thread slug and keeps only the six-hex tag (lib/tree-names.js),
// so a PR opened under the old name is invisible to an exact-name lookup. Measured on this repo: a branch the panel
// renamed mid-run read "no PR" on the board while its PR was MERGED, and the same blindness made
// `tools/merged-branches.mjs` print "nothing shows it landed" for it.
// The index a list of PRs makes. Its own function because the GROUPING is what decides which lookups can find
// anything at all, and that part deserves to be exercised without shelling out to `gh`.
export function buildPrIndex(prs = []) {
  const byRef = new Map();
  const byTag = new Map();
  for (const pr of prs) {
    if (!pr || !pr.headRefName) continue;
    const arr = byRef.get(pr.headRefName) || [];
    arr.push(pr);
    byRef.set(pr.headRefName, arr);
    // The tag is the tree's identity across a rename, but only that: see prFor for why a tag alone is never
    // enough to hand a row someone's PR.
    const tag = tagOf(pr.headRefName);
    if (tag) {
      const t = byTag.get(tag) || [];
      t.push(pr);
      byTag.set(tag, t);
    }
  }
  return { byRef, byTag };
}

// The PRs a project's host can list, in the one shape the board reads. Two transports, both named by the host record
// (`api.transport`) rather than chosen by a branch in the code: `gh` for a GitHub checkout with the CLI installed
// (which is what this box uses — `--state all` comes back in one call), and `rest` for a JSON API reached with a
// bearer token from `api.tokenEnv` (Bitbucket Server's `/pull-requests?state=ALL`, paged on `nextPageStart`).
//
// A record may name both `listOpenPrs` (the endpoint the reader is handed) and `listPullRequests` (all states, which
// is what the board needs — an OPEN-only list reads a merged branch as "none" forever). The all-states one is used
// when it exists; lib/hosts.js decides that, not this function.
function normalisePr(v, kind) {
  if (kind === "bitbucket-server") {
    return {
      number: v.id,
      state: v.state || null,
      mergedAt: v.state === "MERGED" ? v.closedDate || null : null,
      headRefName: v.fromRef?.displayId || null,
      headRefOid: v.fromRef?.latestCommit || null,
      title: v.title || null,
      // Bitbucket's list does not carry GitHub's mergeability words: null is "the host did not answer", never "clean".
      mergeable: null,
      mergeStateStatus: null,
      baseRefName: v.toRef?.displayId || null,
    };
  }
  // A github record that asked for `rest` rather than `gh`: same shape, different names.
  const state = String(v.state || "").toUpperCase() === "OPEN" ? "OPEN" : v.merged_at ? "MERGED" : "CLOSED";
  return {
    number: v.number,
    state,
    mergedAt: v.merged_at || null,
    headRefName: v.head?.ref || null,
    headRefOid: v.head?.sha || null,
    title: v.title || null,
    mergeable: v.mergeable ? String(v.mergeable).toUpperCase() : null,
    mergeStateStatus: v.merge_state_status ? String(v.merge_state_status).toUpperCase() : null,
    baseRefName: v.base?.ref || null,
  };
}

async function fetchRestPrs(listing) {
  const token = listing.tokenEnv ? process.env[listing.tokenEnv] : null;
  if (!token) throw new Error(`no token in ${listing.tokenEnv || "(api.tokenEnv is not set)"}`);
  const out = [];
  let url = listing.url;
  for (let page = 0; page < 5 && url; page += 1) {
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(PR_REST_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    const body = await res.json();
    const values = Array.isArray(body) ? body : Array.isArray(body?.values) ? body.values : [];
    for (const v of values) out.push(normalisePr(v, listing.kind));
    url = body && body.isLastPage === false && body.nextPageStart != null ? `${listing.url}${listing.url.includes("?") ? "&" : "?"}start=${body.nextPageStart}` : null;
  }
  return out;
}

export function prIndex(project, ttlSeconds, hosts = null) {
  const listing = prListing(docOf(hosts), project);
  // No mapping, or a mapping whose coordinates cannot build the endpoint: no PRs are claimed, and the board reads
  // "none" exactly as it does for a `gh` that is missing. The cell's title carries the reason (mappingView).
  if (!listing.url) return Promise.resolve(buildPrIndex([]));
  const coords = listing.coordinates || {};
  return memo(`pr:${project.name}:${listing.id || ""}:${coords.owner || ""}/${coords.repo || ""}${coords.projectKey || ""}/${coords.repoSlug || ""}`, ttlSeconds * 1000, async () => {
    // A host that is not answering is not asked (lib/remote-backoff.js): the empty index is the same
    // answer a failed read leaves the board, and the hold's own line was written when it began — a held
    // host does not repeat the failure line on every TTL.
    const hostId = listing.id || null;
    if (hostId && heldBack(hostId)) return buildPrIndex([]);
    // THE READ IS NAMED BEFORE IT RUNS (queue row 1283): the command and the endpoint, the host, and the timeout the
    // transport honours. This is the read the 05:11 boot logged as "aborted due to timeout" with no project and no
    // ceiling beside it; the record now carries all three.
    const prCommand = listing.transport === "gh" ? `gh pr list --repo ${coords.owner}/${coords.repo}` : `GET ${listing.url}`;
    const prTimeoutMs = listing.transport === "gh" ? PR_GH_TIMEOUT_MS : PR_REST_TIMEOUT_MS;
    remoteStatus.readStarted(project.path, { project: project.name, kind: "pr", command: prCommand, host: hostId || "", url: listing.url || "", timeoutMs: prTimeoutMs });
    try {
      let prs = [];
      if (listing.transport === "gh") {
        if (!coords.owner || !coords.repo) throw new Error(`gh needs owner and repo coordinates, the host record supplies ${JSON.stringify(coords)}`);
        const { stdout } = await pexec(
          "gh",
          ["pr", "list", "--state", "all", "--json", "number,state,mergedAt,headRefName,headRefOid,title,mergeable,mergeStateStatus,baseRefName", "--limit", "400", "--repo", `${coords.owner}/${coords.repo}`],
          { cwd: project.path, timeout: 60000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 },
        );
        prs = JSON.parse(stdout || "[]");
      } else {
        prs = await fetchRestPrs(listing);
      }
      if (hostId) hostAnswered(hostId);
      noteRemoteRead(project, remoteStatus.readFinished(project.path, { kind: "pr", ok: true }));
      return buildPrIndex(prs);
    } catch (e) {
      const why = String((e && e.message) || e);
      noteRemoteRead(project, remoteStatus.readFinished(project.path, { kind: "pr", ok: false, reason: why }));
      // Only the shapes a DOWN host produces hold the host: a repository that was renamed or never
      // existed must not mute every other repo on it (lib/remote-backoff.js).
      if (hostId && looksLikeHostTrouble(why)) hostFailed(hostId, why);
      // Swallowed for the board (a PR column reading "none" is survivable), but never silently: a missing token, a
      // host that refuses the request and a `gh` that is logged out all look identical from the cell, and this line is
      // the only place that difference is written down.
      logger.warn(`PR list for ${project.name} (${listing.id || "unmapped"}) failed: ${why}`);
    }
    return buildPrIndex([]);
  });
}

// Which local branch tracks which remote ref, in ONE git call for the whole project. A renamed local branch keeps
// its upstream, and the upstream names the ref the PR was opened from — the second place a PR can be found after
// the branch's own name. `ref` is that name with its remote prefix taken off, because a PR's headRefName never
// carries one.
//
// The same question as `remoteHeads`, asked of the LOCAL repository instead of the network: which remote branches
// does the last fetch know about? `refs/remotes/<remote>/<branch>` is the offline form of that answer, and it is
// what the branch cell falls back to when the remote itself could not be reached (a laptop offline, a key that
// needs a passphrase, a mirror that is down).
//
// ONE spawn answers both halves. The two reads were two `for-each-ref` calls per project per answers pass, and the
// boot runs that pass for every recent project — measured 2026-11-27 on the live fleet, the second process was 42
// of the boot pool's children. The fields are read by full refname and split by namespace, so each half is parsed
// exactly as the single-namespace call parsed it: heads become the upstream map, refs/remotes/<remote> the
// tracked-branch set (with `<remote>/HEAD` refused — it is the remote's default-branch symbolic ref, not a branch
// of its own). `remoteRefs` is null for a remote project whose read failed, so a caller can tell "nothing there"
// from "could not look"; a project with no remote answers with the empty set it always did.
export async function branchLocals(project) {
  const patterns = ["refs/heads"];
  if (project.remote) patterns.push(`refs/remotes/${project.remote}`);
  const r = await gitIn(project.path, ["for-each-ref", "--format=%(refname)\t%(refname:short)\t%(upstream:remotename)\t%(upstream:short)", ...patterns], 25000);
  if (!r.ok) return { upstreams: new Map(), remoteRefs: project.remote ? null : new Set() };
  const upstreams = new Map();
  const remoteRefs = new Set();
  for (const line of r.out.split("\n")) {
    const [full, short, remoteName, upstream] = String(line).split("\t");
    if (!full) continue;
    if (full.startsWith("refs/heads/")) {
      if (!short || !upstream) continue;
      upstreams.set(short, {
        upstream,
        ref: remoteName && upstream.startsWith(`${remoteName}/`) ? upstream.slice(remoteName.length + 1) : upstream,
      });
    } else if (full.startsWith("refs/remotes/")) {
      const m = /^refs\/remotes\/[^/]+\/(.+)$/.exec(full.trim());
      if (m && m[1] !== "HEAD") remoteRefs.add(m[1]);
    }
  }
  return { upstreams, remoteRefs };
}

// The PR that owns a row's branch, or null. Three names are tried, cheapest-to-be-wrong first: the branch as it is
// now, the remote ref its upstream names, and the six-hex tag — the one part of the name the panel's own rename
// keeps.
//
// THE TAG IS NOT AN IDENTITY FOR THE WORK, ONLY FOR THE TREE, so a tag match is allowed only while the tree still
// carries that PR's own commit (`tip` is the branch tip the scan just read; a PR's `headRefOid` is the commit its
// head ref was left on). Without that check an agent that changes branch INSIDE one worktree — a follow-up cut off
// main in the same tree, which the panel's own rename cannot tell apart from a rename — would have the tree's old,
// already-merged PR attributed to a branch that has not landed at all. With it, the switch reads as what it is: no
// PR for that branch, rather than somebody else's. A tip the scan did not read is not a licence to guess, and a PR
// whose head ref left the branch (more commits on top after the merge) is not attributed either.
//
// The newest PR wins when one tree appeared in more than one (a land, then a re-land): the row is about where the
// tree stands now, and the older PR is history.
export function prFor(index, branch, { upstream = null, tip = null, base = null } = {}) {
  // Tolerate the older index shape (a bare Map of headRefName -> PRs): a caller mid-upgrade must not crash.
  const byRef = index instanceof Map ? index : index?.byRef || new Map();
  const byTag = index instanceof Map ? new Map() : index?.byTag || new Map();
  const newest = (list) => (list && list.length ? list.slice().sort((a, b) => b.number - a.number)[0] : null);
  // THE BRIEF CARRIES THE PR'S MERGE FACTS AS WELL AS ITS STATE. `headRefOid` is what tells a cached MERGED verdict
  // from a branch that has moved past it; `mergeable` and `mergeStateStatus` are GitHub's own answer to "can this
  // merge", which is the other half of the READY rule (a PR that is open but CONFLICTING is not ready). Both are null
  // on a host whose list does not carry them, and null is never read as "mergeable".
  const brief = (pr, matched) => ({
    number: pr.number,
    state: pr.state,
    mergedAt: pr.mergedAt || null,
    title: pr.title,
    matched,
    headRefOid: pr.headRefOid || null,
    baseRefName: pr.baseRefName || null,
    mergeable: pr.mergeable ? String(pr.mergeable).toUpperCase() : null,
    mergeStateStatus: pr.mergeStateStatus ? String(pr.mergeStateStatus).toUpperCase() : null,
  });
  // The two states a row may name. OPEN is the work in flight; MERGED is the work that landed. CLOSED and
  // SUPERSEDED are somebody's decision ABOUT this branch, not a PR the row can open or stand behind, and a
  // row that names one reads a PR that does not exist. Measured on this board: a tree cut onto a closed PR's
  // head read "PR MERGED (3 commits) #607" for a CLOSED PR whose mergedAt was null.
  const claimable = (pr) => {
    const state = String(pr?.state || "").toUpperCase();
    if (state === "OPEN") return true;
    if (state !== "MERGED") return false;
    // A MERGED claim is the merge commit's, and the merge commit carries the row's work only while the row
    // still stands at the commit the PR was opened on: a merge's second parent is that commit. A row that has
    // moved past it carries work the merge does not, so the PR is history rather than this row's landing
    // (measured: a branch that kept committing after a merge was handed its old PR). The check is skipped when
    // no tip was read, because the caller then verifies the PR itself (lib/worktrees.js reads `gh pr view`).
    const head = String(tip || "").toLowerCase();
    if (!head) return true;
    return String(pr.headRefOid || "").toLowerCase().startsWith(head);
  };

  const names = [];
  if (branch) names.push({ name: String(branch), matched: "ref" });
  const baseName = String(base || "").trim();
  const addUpstream = (u) => {
    if (!u) return;
    // A PR's headRefName never carries a remote prefix, so an upstream handed over as one raw string (rather
    // than the {upstream, ref} pair branchLocals builds) is also tried with its first segment taken off.
    const bare = String(u).replace(/^[^/]+\//, "");
    // Tracking the BASE branch is not evidence of anything: `git worktree add` sets that up by itself, and a
    // PR's head ref can legitimately be named `main` (a fork's), so without this a brand-new branch that merely
    // tracks main is handed somebody else's PR. Measured: a fresh worktree of this repo, upstream `github/main`,
    // was given an OPEN fork PR whose head ref was `main`.
    if (baseName && (String(u) === baseName || bare === baseName)) return;
    if (!names.some((n) => n.name === String(u))) names.push({ name: String(u), matched: "upstream" });
    if (bare !== u && !names.some((n) => n.name === bare)) names.push({ name: bare, matched: "upstream" });
  };
  addUpstream(upstream?.ref);
  addUpstream(upstream?.upstream);
  if (typeof upstream === "string") addUpstream(upstream);

  for (const n of names) {
    const pr = newest((byRef.get(n.name) || []).filter(claimable));
    if (pr) return brief(pr, n.matched);
  }

  const head = String(tip || "").toLowerCase();
  if (head.length < 7) return null; // nothing was read to check the tag against: claim nothing
  for (const n of names) {
    const tag = tagOf(n.name);
    if (!tag) continue;
    const pr = newest((byTag.get(tag) || []).filter((p) => claimable(p) && String(p.headRefOid || "").toLowerCase().startsWith(head)));
    if (pr) return brief(pr, "tag");
  }
  return null;
}
