// Project discovery: every git repo under the configured `scanRoots` becomes a monitored
// project, so the panel is not heroes-js-only. Explicit entries in config.json win over
// what discovery finds (heroes-js carries a prRepo, for instance), and non-git directories
// are reported in `skipped` rather than silently vanishing.
//
// Each project also carries `activityAt` — the newest of its last commit, its git index and
// its .git directory — which is what the UI orders the project list by ("most recently
// worked on first"). The client further folds in per-worktree file activity.
import { readdir, stat, mkdir, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import path from "node:path";
import { gitIn } from "./scan.js";
import { TierBook, statSignal, tierOf, nextCheckAt } from "./tiers.js";
import { auditRepo, hermesAvailable } from "./hermes-worktrees.js";
import { rulesFrom } from "./project-rules.js";
import { baseRefKindOf, turnoverBranchesOf, turnoverPolicyOf } from "./project-turnover.js";
import { baseBranchesFrom } from "./base-branches.js";
import { gateFrom } from "./project-gate.js";
import { landingFrom, resolveLanding } from "./landing-policy.js";

const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "");
const toMs = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const t = Date.parse(v || "");
  return Number.isFinite(t) ? t : 0;
};

// ---------- THE SANDBOX SEED'S ONE KEY ----------
// A sandbox that wants its whole board read now says so in its own config: `"tierSeed": "recent"` (or `true`, which
// is the same thing). This is the ONE spelling, and it is deliberately narrow: any other value is no seed at all, so
// a typo in a real config seeds nothing and the gate paces the fleet exactly as it always has. The rule itself
// lives in lib/tiers.js (`seedRecent`), which reads no config; this function is the only place the key is read.
//
// WHY A CONFIG KEY AND NOT A ROUTE. A sandbox is a config file (tools/panel-testkit.mjs writes one; the click
// measurement's was a `PANEL_CONFIG`), so a harness that already boots a sandbox can seed it by putting one key in
// that file and re-reading it (`POST /api/reload`), and a panel that is not a sandbox has no way to say it. Nothing
// in a reader's board, a route or a page ever sets it.
export const TIER_SEED = "recent";
export function tierSeedOf(config) {
  const asked = config?.tierSeed;
  if (asked === true) return TIER_SEED;
  return String(asked || "").trim().toLowerCase() === TIER_SEED ? TIER_SEED : null;
}

async function mtimeMs(p) {
  try {
    return (await stat(p)).mtimeMs;
  } catch {
    return 0;
  }
}

// ONE PROCESS SPAWN PER TURN (queue row 1767).
//
// `execFile` runs CreateProcess on the calling thread BEFORE it answers its promise, so four `git(...)` calls in one
// `Promise.all` is a synchronous hold of four process creations in a single turn. Measured on this host 2026-12-31
// (node 26.3.0, a loaded panel): the synchronous part of one `execFile` was 40 to 121 ms, and the whole call 323 to
// 939 ms while git itself ran - so the four-spawn probe below could hold the loop for 160 to 480 ms, and the time is
// spent inside the kernel, not in JS, which is why row 1758's stack sampler read the 570 ms `discover` hold as 348 of
// 349 idle samples. There is no asynchronous CreateProcess in node, so the fix is to BOUND it: each spawn gets its own
// turn, the loop serves a timer, a route or a click between two of them, and the four children still run concurrently
// (the wall time is unchanged - they were already started one after another in the same turn).
//
// The consequence, stated: a hold is bounded to ONE process creation (40 to 121 ms measured) instead of four, and the
// probe's own wall time is the same. Four turns of `setImmediate` per new repository is the whole cost.
const oneTurn = () => new Promise((resolve) => setImmediate(resolve));

/** Start each call on its own turn, then await them together: one spawn's blocking cost per turn, children concurrent. */
export async function spreadSpawns(starters) {
  const started = [];
  for (const start of Array.isArray(starters) ? starters : []) {
    const promise = start();
    // A rejection that lands before `Promise.all` attaches must not surface as an unhandled rejection; the same promise
    // still rejects for the `all` below, because a promise can carry more than one handler.
    if (promise && typeof promise.catch === "function") promise.catch(() => {});
    started.push(promise);
    await oneTurn();
  }
  return Promise.all(started);
}

// The one parser in this codebase that reads the forms a real remote uses:
//   git@github.com:owner/repo.git · ssh://git@github.com/owner/repo.git · https://github.com/owner/repo(.git)
// Exported because a branch's page on the remote is built from its answer (lib/project.js `branchPageUrl`), and a
// second URL parser is exactly the thing that drifts.
export function githubRepo(url) {
  if (!url) return null;
  const m = /github\.com[:/]+([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(String(url).trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

async function probe(dir, name, git = gitIn) {
  const p = norm(dir);
  // FOUR GIT PROCESSES, ONE PER TURN (queue row 1767): see `spreadSpawns` above - the spawn, not the git run, is what
  // the loop pays for, and four spawns in one turn was the shape of the 570 ms discovery hold row 1758 measured.
  const [branchOut, remoteOut, headOut, verify] = await spreadSpawns([
    () => git(p, ["for-each-ref", "--format=%(refname:short)", "refs/heads"]),
    () => git(p, ["remote"]),
    () => git(p, ["symbolic-ref", "--short", "HEAD"]),
    () => git(p, ["rev-parse", "--verify", "--quiet", "HEAD"]),
  ]);
  const branches = branchOut.ok ? branchOut.out.split("\n").filter(Boolean) : [];
  const remotes = remoteOut.ok ? remoteOut.out.split("\n").filter(Boolean) : [];
  const out = {
    name,
    path: p,
    head: headOut.ok ? headOut.out : branches[0] || null,
    empty: !verify.ok, // repo exists but has no commits yet
    remote: null,
    remoteUrl: null,
    mainBranch: null,
    prRepo: null,
    activityAt: null,
  };

  // Prefer a remote literally named github (this box's convention), then origin, then any.
  out.remote = ["github", "origin"].find((r) => remotes.includes(r)) || remotes[0] || null;

  // Main branch: a real local main/master, else the remote's default, else the current branch.
  let mb = ["main", "master"].find((b) => branches.includes(b));
  if (!mb && out.remote) {
    const sym = await git(p, ["symbolic-ref", "--short", `refs/remotes/${out.remote}/HEAD`]);
    if (sym.ok && sym.out.startsWith(`${out.remote}/`)) mb = sym.out.slice(out.remote.length + 1);
  }
  out.mainBranch = mb || out.head || null;

  if (out.remote) {
    const url = await git(p, ["remote", "get-url", out.remote]);
    out.prRepo = url.ok ? githubRepo(url.out) : null;
    // The URL itself, not only a GitHub repo: the push controls group projects by REMOTE REPOSITORY
    // (git.sefl.com/IT, git.sefl.com/SA, github/JLRoper, anything else), and a host name plus the first path
    // segment is what tells them apart. `prRepo` is null for every non-GitHub remote, so it cannot answer this.
    out.remoteUrl = url.ok ? String(url.out).trim() : null;
  }

  const lastCommit = await git(p, ["log", "-1", "--format=%cI"]);
  out.lastCommit = lastCommit.ok ? lastCommit.out : null;
  // Recency is the last COMMIT, and only the last commit. The index and .git mtimes are deliberately not
  // used: `git fetch`, `git status` and every other read the panel itself performs rewrite them, so a
  // repo the panel merely looked at would report as freshly worked on. When the commit cannot be read
  // the date is UNKNOWN (null) and lib/tiers.js treats that as old, which is the safe direction: an
  // unknown repo is gated and one probe decides, instead of the whole fleet being read in full.
  out.activityAt = lastCommit.ok ? out.lastCommit : null;
  return out;
}

// The same project record, but assembled from `hermes worktree list --json` (trees, external
// trees, per-branch cleanup verdicts) instead of the panel's own branch enumeration. Four cheap
// git calls remain for the fields the audit does not carry: remote names + URL, the current
// HEAD, whether HEAD exists at all, and the last commit date the UI orders by.
//
// Cost, measured: 5.5-7.2s per repo versus ~0.8s for the probes above. Discovery sweeps every
// repo under `scanRoots` on the slow cadence, so this engine is opt-in
// (`discovery.worktreeSource: "hermes"`), not the default — see lib/hermes-worktrees.js.
async function probeViaHermes(dir, name, config, git = gitIn) {
  const p = norm(dir);
  const audit = await auditRepo(p, { config });
  // ONE SPAWN PER TURN here too (queue row 1767): the audit above is a `hermes` run and these four are git, so the same
  // four-in-one-turn shape would come back the moment `discovery.worktreeSource` is set to "hermes".
  const [remoteOut, headOut, verify, lastCommit] = await spreadSpawns([
    () => git(p, ["remote", "-v"]),
    () => git(p, ["symbolic-ref", "--short", "HEAD"]),
    () => git(p, ["rev-parse", "--verify", "--quiet", "HEAD"]),
    () => git(p, ["log", "-1", "--format=%cI"]),
  ]);

  // `remote -v` gives every name and its URL in one call, which is why it beats asking
  // `remote` then `remote get-url` per remote.
  const urls = new Map();
  if (remoteOut.ok) {
    for (const line of remoteOut.out.split("\n")) {
      const m = /^(\S+)\s+(\S+)\s+\((?:fetch|push)\)$/.exec(line.trim());
      if (m && !urls.has(m[1])) urls.set(m[1], m[2]);
    }
  }
  const remotes = [...urls.keys()];
  const branches = audit.branches.map((b) => b.name).filter(Boolean);

  const out = {
    name,
    path: p,
    head: headOut.ok ? headOut.out : branches[0] || null,
    empty: !verify.ok, // repo exists but has no commits yet
    remote: ["github", "origin"].find((r) => remotes.includes(r)) || remotes[0] || null,
    remoteUrl: null,
    mainBranch: null,
    prRepo: null,
    activityAt: null,
  };

  let mb = ["main", "master"].find((b) => branches.includes(b));
  if (!mb && out.remote) {
    const sym = await git(p, ["symbolic-ref", "--short", `refs/remotes/${out.remote}/HEAD`]);
    if (sym.ok && sym.out.startsWith(`${out.remote}/`)) mb = sym.out.slice(out.remote.length + 1);
  }
  out.mainBranch = mb || out.head || null;
  if (out.remote) {
    out.prRepo = githubRepo(urls.get(out.remote) || "");
    out.remoteUrl = String(urls.get(out.remote) || "").trim() || null;
  }

  out.lastCommit = lastCommit.ok ? lastCommit.out : null;
  // Commit date only, never an mtime: see the note on the first occurrence of this line.
  out.activityAt = lastCommit.ok ? out.lastCommit : null;

  // Counts only. The per-branch reasons live behind /api/cleanup so /api/state does not carry
  // a verdict list per branch for 94 projects.
  out.cleanup = {
    trees: audit.trees.length,
    externalTrees: audit.externalTrees.length,
    reapableTrees: audit.trees.filter((t) => String(t.verdict || "").startsWith("reap")).length,
    deletableBranches: audit.branches.filter((b) => b.verdict === "delete").length,
    auditedAt: audit.at,
  };
  return out;
}

// The project list, as every reader of the registry gets it, in ONE place.
//
// `ProjectRegistry#projects` is a GETTER: the discovered list, or config.projects before the first sweep lands. The
// registry's `list` is not a method at all - it is the ARRAY `loadCache()` returned, assigned in the constructor - so
// `registry.list()` throws "registry.list is not a function". That spelling reached the spawn-check route's wiring
// (server.js) and the transport answered the reader with "the panel could not answer that: registry.list is not a
// function" on every pre-flight call. Every consumer now asks for the list through this function, so a caller cannot
// spell the registry differently from another.
export const projectsOf = (registry) => (Array.isArray(registry?.projects) ? registry.projects : []);

export class ProjectRegistry {
  constructor({ getConfig, store, onLog = () => {}, cacheFile = null, tierFile = null, git = gitIn }) {
    this.getConfig = getConfig;
    this.store = store;
    this.log = onLog;
    // The last successful discovery is cached: a restart then starts from the board it had, instead
    // of from nothing while the first sweep runs (which showed up as "no git repos found" for the
    // first ~30 seconds after every restart).
    this.cacheFile = cacheFile;
    // The seam the tier tests count: a pass that reuses every record must start NO git process, and
    // "probed 0" is a log line while this is a number. Production passes `gitIn` and never notices.
    this.git = git;
    this.list = this.loadCache();
    // WHAT `this.list` IS, and whether this process has answered for itself yet. `list` starts as the file a
    // PREVIOUS process wrote; `discoveredAt` stays 0 until a pass of THIS process returns. The two are not the
    // same answer, which is what `answer()` below exists to say.
    this.listSource = this.list.length ? "cache" : "none";
    this.discoveredAt = 0;
    // How many reads the boot window answered from the store. Counted so the discovery log line can report the
    // cache was bypassed rather than leaving it to be inferred from the code.
    this.bootReads = 0;
    // Which tier each repo is read in, and what its signal looked like. Persisted on its own so a
    // restart resumes the hour: re-seeding a baseline is harmless, but promoting the fleet would be the
    // burst the tier exists to prevent. The knobs are the scheduler's own config keys.
    const cfg = this.getConfig() || {};
    this.tiers = new TierBook({
      file: tierFile,
      buckets: cfg.tierBuckets,
      checkSeconds: cfg.tierCheckSeconds,
      days: cfg.tierDays,
    });
    if (this.list.length) this.log(`discovery cache: ${this.list.length} project(s) from ${cacheFile}`);
    this.skipped = [];
    this.at = 0;
    // What the last sandbox seed did (lib/projects.js `seedBoard`), or null. A record, never a switch: the config
    // key is what decides whether a seed is asked for, and this only says what the last call answered.
    this.lastSeed = null;
    this.refreshing = null;
  }

  loadCache() {
    if (!this.cacheFile) return [];
    try {
      const saved = JSON.parse(readFileSync(this.cacheFile, "utf8"));
      const list = Array.isArray(saved.projects) ? saved.projects : [];
      return list.filter((p) => p && p.name && p.path);
    } catch {
      return [];
    }
  }

  // THE CACHE IS WRITTEN OFF THE LOOP (queue row 1767). This was `mkdirSync` + `writeFileSync` - the one synchronous
  // call discovery made itself - and a synchronous 331 KB write is a wait the loop cannot leave: the stack sampler reads
  // it as idle samples (the thread is inside the write, not in JS), which is exactly the shape row 1758 measured and
  // could not name. Measured on this host 2026-12-31: 2.6 to 3 ms for the live 133-project cache, and the whole point is
  // that the panel serves a click during it instead of behind it. `await`ed at both call sites (`discover`,
  // `refreshProject`), so the write has landed before the pass reports - a reader that reads the file after the log line
  // still reads this pass.
  async saveCache() {
    if (!this.cacheFile || !this.list.length) return;
    try {
      const body = JSON.stringify({ savedAt: new Date().toISOString(), projects: this.list }, null, 0);
      await mkdir(path.dirname(this.cacheFile), { recursive: true });
      await writeFile(this.cacheFile, body);
    } catch {
      /* a cache we cannot write is not a failure: the next discovery repopulates it */
    }
  }

  // WHICH LIST A READ GETS, and why. There are three answers to "what projects exist" and they are not
  // interchangeable:
  //   store     - the panel's OWN record: one entry per project its rows are keyed under. Boot seeds it from the
  //               tree cache (lib/tree-cache.js) and every discovery pass keeps it (ensureProject / dropProject).
  //               This is the answer a read taken during the boot window must get.
  //   discovery - the last pass THIS process completed. Authoritative from the moment it lands.
  //   cache     - the projects.json a PREVIOUS process wrote, loaded in the constructor. It is a file, not a fact:
  //               it can name a project the store no longer has and miss one the store carries, because the store is
  //               also fed by the tree cache and the two files are written on different cadences.
  //
  // THE BOOT WINDOW is construction until this process's first discovery pass returns. In it `this.list` is the
  // cache, so answering it is answering the previous process - exactly the read the board got "just after boot".
  // So the window answers the STORE whenever the store has anything to say; the cache is answered only when the
  // store is empty (a cold first boot, or a registry built without one), and in that case the boot path WAITS for
  // discovery instead of scanning from the file (server.js `bootHadProjects`).
  //
  // The projects getter and `projectsSource` both read this one method, so what a caller is told and what it was
  // given cannot disagree. `bootReads` counts the reads the store answered in the window; the discovery log line
  // reports it, which is how a run proves the cache was bypassed rather than inferring it from this comment.
  answer() {
    const cfg = this.getConfig() || {};
    const configured = Array.isArray(cfg.projects) ? cfg.projects : [];
    if (!this.discoveredAt) {
      const live = this.store && this.store.projects;
      if (live && typeof live.values === "function" && live.size) {
        this.bootReads += 1;
        return { list: [...live.values()], source: "store" };
      }
      if (this.list.length) return { list: this.list, source: this.listSource };
      return { list: configured, source: configured.length ? "config" : "none" };
    }
    if (this.list.length) return { list: this.list, source: this.listSource };
    return { list: configured, source: configured.length ? "config" : "none" };
  }

  get projects() {
    return this.answer().list;
  }

  // Which answer a read is drawn from: "store", "discovery", "cache", "config" or "none". For a log line, a route
  // or a test that has to prove the cached file was not consulted - never for a caller to branch on.
  get projectsSource() {
    return this.answer().source;
  }

  // True until this process has completed a discovery pass: the window in which `projects` answers the store.
  get bootWindow() {
    return !this.discoveredAt;
  }

  // A re-discovery request. While one is in flight, callers share it — EXCEPT a caller that has just changed what
  // discovery walks (the scan-roots route writes `scanRoots` and must be answered by a pass that began AFTER the
  // write): that one passes `{ after: true }`, waits for the in-flight pass to finish and starts a fresh one, because
  // the pass it would otherwise join read the old list and would answer with the board the reader just changed.
  async refresh({ after = false } = {}) {
    if (this.refreshing) {
      if (!after) return this.refreshing;
      await this.refreshing.catch(() => {});
    }
    this.refreshing = this
      .discover()
      .finally(() => {
        this.refreshing = null;
      });
    return this.refreshing;
  }

  // Which source answers "what repos, trees and branches exist here".
  //   git    (default) - 6-7 cheap git calls per repo, ~0.8s
  //   hermes           - `hermes worktree list --json`, 5.5-7.2s per repo, and the only
  //                      source that carries per-tree locked/missing and per-branch
  //                      keep/reap verdicts. Opt-in because discovery sweeps every repo.
  async engine() {
    const want = String(this.getConfig()?.discovery?.worktreeSource || "git").toLowerCase();
    if (want !== "hermes") return "git";
    if (await hermesAvailable(this.getConfig())) return "hermes";
    this.log("discovery: worktreeSource is 'hermes' but the hermes CLI is not runnable — using git");
    return "git";
  }

  async discover() {
    const cfg = this.getConfig();
    const engine = await this.engine();
    if (engine === "hermes") this.log("discovery engine: hermes worktree audit (expect ~6s per repo)");
    const startedAt = Date.now();
    // Where a slow pass spent its wall clock. Every part below is a chain of awaits on the panel's OWN event loop,
    // so a walk that costs tens of milliseconds at idle reads in seconds while the scan pool is spawning git. This
    // breakdown, carried on the pass and printed with the count, is what says which part paid for the lag instead of
    // leaving "discovery 5791ms" to be guessed at.
    const spent = { readdir: 0, stat: 0, rows: 0, ensure: 0, save: 0 };
    const at = () => performance.now();
    const roots = (cfg.scanRoots || []).map(norm);
    const explicit = new Map((cfg.projects || []).map((p) => [p.name, p]));
    const found = new Map();
    const skipped = [];
    // What discovery actually answers is "which repositories exist under the roots". Every repo's STATE - branches,
    // worktrees, verdicts - is read by the scan pool, worktree by worktree, on the panel's own cadence. Probing all
    // of them again here cost ~10 git calls per repo, ~96 repos deep, once per discovery pass: a burst of a minute
    // or more of process spawning that made the whole board lag. Known repos are reused as they are; only a repo
    // that is new to this machine is probed.
    const known = new Map();
    for (const prev of this.list || []) {
      const key = norm(prev.path || (prev.root ? path.join(prev.root, prev.name) : ""));
      if (key) known.set(key, prev);
    }
    let probed = 0;
    let backfilled = 0;

    // The one field discovery must keep fresh for known repos is `activityAt` (the board sorts projects by it).
    // The store already has every row's last commit and last sign of life, so this costs no git at all.
    const activityFromRows = (name) => {
      let newest = 0;
      for (const row of this.store.rowsFor(name) || []) {
        for (const stamp of [row.lastCommit, row.lastAliveAt]) {
          const ms = Date.parse(stamp || "");
          if (Number.isFinite(ms) && ms > newest) newest = ms;
        }
      }
      return newest || 0;
    };

    for (const root of roots) {
      let entries = [];
      const readAt = at();
      try {
        entries = await readdir(root, { withFileTypes: true });
      } catch (e) {
        skipped.push({ dir: root, why: `cannot read: ${String((e && e.message) || e)}` });
        continue;
      } finally {
        spent.readdir += at() - readAt;
      }
      // One batch of stats, not one await per folder. Every await here re-enters the panel's own loop, and while
      // the scan pool is spawning git a folder costs ~10 ms of waiting rather than the ~30 us the stat itself
      // takes: 369 folders in series measured 3699 ms of a 3719 ms pass under two concurrent git readers, while the
      // same 369 stats cost 12 ms idle (tools/measure-slow-panel.mjs). The batch pays the same stats and waits for
      // the loop once.
      const folders = entries.filter((e) => e.isDirectory() && !e.name.startsWith("."));
      const statAt = at();
      const gitEntries = await Promise.allSettled(folders.map((e) => stat(path.join(root, e.name, ".git"))));
      spent.stat += at() - statAt;
      for (let i = 0; i < folders.length; i += 1) {
        const e = folders[i];
        const full = path.join(root, e.name);
        if (gitEntries[i].status !== "fulfilled") {
          skipped.push({ dir: norm(full), why: "not a git repo" });
          continue;
        }
        const gitEntry = gitEntries[i].value;
        // A `.git` FILE is a linked worktree (or a submodule), not a repo of its own: its rows
        // belong to the project that owns it. Only a `.git` DIRECTORY is a project.
        if (!gitEntry.isDirectory()) {
          skipped.push({ dir: norm(full), why: "linked worktree - rows come from its own project" });
          continue;
        }
        // The board draws one card per root and files each project under the root it was FOUND under, so the root
        // travels with the record instead of being re-derived from the path: two roots can nest, a root's own path
        // can be a prefix of another's, and a project named directly in config.json lives under no root at all. The
        // page used to guess this with a longest-prefix match; a record that carries its own answer cannot disagree
        // with the folder discovery actually walked.
        //
        // A project's NAME is the board's key (rows are `name::path`, the store keys projects by name), so two roots
        // holding a repo of the same name cannot both be shown: the second is reported in `skipped` rather than
        // silently replacing the first, which would file a root's card under the wrong project.
        const clash = found.get(e.name);
        if (clash && norm(clash.root) !== norm(root)) {
          skipped.push({ dir: norm(full), why: `another project is already called '${e.name}' (under ${norm(clash.root)}) — a project's name is the board's key` });
          continue;
        }
        const prev = known.get(norm(full));
        if (prev) {
          const rowsAt = at();
          const activity = activityFromRows(e.name);
          spent.rows += at() - rowsAt;
          let rec = activity && activity > (Date.parse(prev.activityAt || "") || 0) ? { ...prev, activityAt: new Date(activity).toISOString() } : prev;
          // A reused record is kept as the cache has it, and the push controls pick a project's repo section -
          // git.sefl.com/IT, git.sefl.com/SA, github/JLRoper - by its `remoteUrl` (lib/push-permissions.js
          // repoKeyForProject). A record that carries `remote` but no `remoteUrl` therefore sits in "any other
          // remote" for good, however plainly its origin names git.sefl.com, and the section's pair never reaches
          // it. One `remote get-url`, and only for a record the cache cannot answer for: the backfilled URL is
          // saved with the list, so every later pass reuses it and this costs nothing again.
          if (rec.remote && !rec.remoteUrl) {
            const url = await this.git(norm(full), ["remote", "get-url", rec.remote]);
            const remoteUrl = url.ok ? String(url.out).trim() || null : null;
            if (remoteUrl) {
              rec = { ...rec, remoteUrl };
              backfilled += 1;
            }
          }
          found.set(e.name, { ...rec, root: norm(root) });
          continue;
        }
        probed += 1;
        try {
          found.set(e.name, { ...(engine === "hermes" ? await probeViaHermes(full, e.name, cfg, this.git) : await probe(full, e.name, this.git)), root: norm(root) });
          continue;
        } catch (err) {
          // One repo's audit failing must not lose the repo: read that one with git and say so.
          if (engine !== "hermes") {
            skipped.push({ dir: norm(full), why: `probe failed: ${String((err && err.message) || err)}` });
            continue;
          }
          try {
            found.set(e.name, { ...(await probe(full, e.name, this.git)), root: norm(root) });
            skipped.push({ dir: norm(full), why: `hermes audit failed (${String((err && err.message) || err).slice(0, 110)}) — read with git instead` });
          } catch (err2) {
            skipped.push({ dir: norm(full), why: `probe failed: ${String((err2 && err2.message) || err2)}` });
          }
        }
      }
    }

    const merged = [];
    for (const [name, p] of found) merged.push({ ...p, ...(explicit.get(name) || {}) });
    // Explicit projects outside the roots still belong here — but only if they exist on THIS
    // machine, so a config committed on one box cannot conjure a phantom project on another.
    for (const [name, p] of explicit) {
      if (found.has(name)) continue;
      try {
        await stat(path.join(p.path, ".git"));
        // A configured project outside every root is never PROBED, so its `remoteUrl` can only come from the file
        // or from a previous pass. Consult the record before asking git: without this, a discovery pass spends one
        // git process per pass, forever, on a project whose answer it already had (and never keeps, because `p` is
        // read from config.json every time). Only a project with no answer anywhere is asked once.
        const previousUrl = known.get(norm(p.path))?.remoteUrl || null;
        let remoteUrl = p.remoteUrl || previousUrl || null;
        if (!remoteUrl && p.remote) {
          const url = await this.git(norm(p.path), ["remote", "get-url", p.remote]);
          remoteUrl = url.ok ? String(url.out).trim() || null : null;
        }
        merged.push({ ...p, remoteUrl });
      } catch {
        skipped.push({ dir: norm(p.path), why: `configured project '${name}' is not on this machine` });
      }
    }
    // A project's own rules, normalised HERE, once, so every reader downstream (the snapshot's project record, the
    // header's chip, the route) sees the same list: a hand-edited `"rules": "ask about the migration"` is not a list
    // of characters, and an absent key is zero rules rather than an unknown.
    for (const p of merged) {
      p.rules = rulesFrom(p.rules);
      // The reader's turnover facts are read from the LIVE config row, not from the copy this pass started with: a save
      // that lands while a discovery pass is walking the fleet would otherwise be written back to the store as the OLD
      // branch by the pass's own `ensureProject`, and the chip would lie until the next pass. The live row is the same
      // object the save mutates, so reading it here makes the pass answer what the reader set, whenever it lands.
      const liveRow = explicit.get(p.name);
      if (liveRow && liveRow !== p) {
        if ("turnoverBranches" in liveRow) {
          p.turnoverBranches = liveRow.turnoverBranches;
          // THE LIST IS THE RECORD. A singular left on this pass's own copy came from the config snapshot the pass
          // started with; keeping it beside the live list would read as a SECOND entry (turnoverBranchesOf appends a
          // singular that is not in the list), so the save that just wrote the list wins and the old key goes.
          delete p.turnoverBranch;
        } else {
          delete p.turnoverBranches;
          // The one legacy case left: a hand-edited row (or a save by a build older than the list) carries only the
          // singular. Read it here so the live row wins over the snapshot; the normalization below turns it into the
          // list and the singular is never written back.
          if ("turnoverBranch" in liveRow) p.turnoverBranch = liveRow.turnoverBranch;
          else delete p.turnoverBranch;
        }
        if ("turnoverPolicy" in liveRow) p.turnoverPolicy = liveRow.turnoverPolicy;
        else delete p.turnoverPolicy;
        // …and the GATE block, for the same reason: a save that lands mid-pass mutates the live config row, and the
        // chip must draw the gate the reader just recorded rather than the snapshot this pass started with.
        if ("gate" in liveRow) p.gate = liveRow.gate;
        else delete p.gate;
        // …and the LANDING policy, written by the same kind of save from the same bar row: the chip and the composer
        // must read what the reader just set, not the copy this pass began with.
        if ("landing" in liveRow) p.landing = liveRow.landing;
        else delete p.landing;
        // …and the KIND the same save may have changed, for the same reason: the select is written by the same request.
        if ("baseRefKind" in liveRow) p.baseRefKind = liveRow.baseRefKind;
        else delete p.baseRefKind;
      }
      // The turnover branches are normalised HERE, once, for the same reason the rules are: the cut, the landing
      // paragraph, the settings bar and the snapshot all read one answer. `turnoverBranches` is the list and
      // `turnoverBranch` its first entry (the old single key is read as one entry, so every config written before the
      // list existed keeps working); absence is an empty list. The POLICY is read beside it, defaulting to `ask`.
      const branches = turnoverBranchesOf(p);
      p.turnoverBranches = branches;
      p.turnoverBranch = branches[0]?.branch || "";
      p.turnoverPolicy = turnoverPolicyOf(p);
      // …and the base branches, normalised HERE for the same reason: the scan, the row's chart chip and the project's
      // header must read one list. Absence is an empty list (the project keeps its single base), and a hand-edited
      // entry is read forgivingly instead of dropping the whole project record.
      p.baseBranches = baseBranchesFrom(p.baseBranches);
      // …and the base-ref KIND beside it, derived when the file does not state one so a project that names a
      // turnover branch keeps cutting from it. The snapshot carries the answer the cut will use, not the raw key.
      p.baseRefKind = baseRefKindOf(p);
      // …and the GATE block, normalized HERE for the same reason: `null` means the reader never recorded one (the
      // panel's default testing paragraph stands), while a block with three empty fields is the explicit `none`.
      // The chip, the route and the prompt composer all read this one answer.
      p.gate = gateFrom(p);
      // …and the LANDING policy, normalized and RESOLVED here: the project's own block (or null), and the mode the walk
      // answers for its turnover containers - project value, then its remote repository's, then the shipped pr-only.
      // The chip draws the resolved mode, and lib/jobs.js resolves the same way from the config row before it
      // composes the LANDING paragraph, so the two cannot disagree about one project.
      p.landing = landingFrom(p);
      {
        const resolved = resolveLanding({ project: p, gate: cfg });
        p.landingMode = resolved.mode;
        p.landingSource = resolved.source;
        p.landingRepo = resolved.repoLabel;
        p.landingRepoDefault = resolved.repoDefault === true;
      }
    }
    merged.sort((a, b) => toMs(b.activityAt) - toMs(a.activityAt) || a.name.localeCompare(b.name));

    // A sweep that found nothing is not evidence that the repos are gone: `readdir` can fail for a
    // moment (drive busy, antivirus, a network root), and treating that as "no projects" wiped the
    // whole board until the next pass. Keep the previous list unless this pass actually saw something.
    if (!merged.length && this.list.length) {
      this.log(`discovery found nothing (${skipped.length} skipped) - keeping ${this.list.length} known project(s)`);
      this.skipped = skipped;
      // The window closes here too: a pass RAN and answered "keep what we had", which is a decision of this
      // process. `listSource` stays "cache" because the kept list IS the file, and the getter says so.
      this.discoveredAt = Date.now();
      return this.list;
    }
    // Which tier each repository is read in (lib/tiers.js). The rule is the last COMMIT: a repo that has not
    // committed in `tierDays` (7) drops to the hourly stat gate, and one inside that window keeps today's
    // treatment. Classification costs no git and no stats - the record already carries `activityAt`, and the
    // gate's baseline is taken by its first hourly CHECK rather than by a discovery pass. It runs AFTER the
    // found-nothing guard: a pass that saw nothing must not prune the tier book it is meant to keep.
    //
    // THE SANDBOX SEED, decided BEFORE the tier pass that would otherwise park the fixture (lib/tiers.js
    // `seedRecent`). `tierSeed` is the one key that asks for it, and a config WITHOUT the key clears any seed a
    // copied tiers.json carried: discovery is what decides on every pass, so a real board - whose config never
    // carries the key - is paced by the gate exactly as before, whatever file it was started from.
    const seed = tierSeedOf(cfg);
    if (seed) this.tiers.seedRecent(merged, Date.now());
    else this.tiers.clearSeed();
    const before = new Map((this.list || []).map((p) => [p.name, p.tier || null]));
    const tiers = this.tiers.sync(merged, Date.now());
    for (const p of merged) p.tier = tiers.get(p.name) || tierOf(p, Date.now(), this.tiers.days);

    this.list = merged;
    this.listSource = "discovery";
    this.skipped = skipped;
    this.at = Date.now();
    // The boot window is over: from here a read answers this pass, not the store and never the cached file.
    this.discoveredAt = Date.now();
    const ensureAt = at();
    for (const p of merged) this.store.ensureProject(p);
    spent.ensure = at() - ensureAt;
    // The rows that already exist on a seeded sandbox are re-rung here, once per pass: a store copied from a real
    // board carries rows parked at the gate's hour, and "every row is due now" is the other half of the seed (the
    // tier decides whether a row is read, the ring is what the page counts down). Silent when no seed is asked for.
    if (seed) this.seedBoard({ now: Date.now(), why: "discovery" });
    // A repo that has just DEMOTED keeps its rows, but they are no longer read on the scan cadence: their ring
    // is re-aimed at the repo's hourly stat check and the live chips are cleared, because nothing will refresh
    // them until movement promotes the repo (or the reader opens it). A repo that just promoted is left to the
    // full pass its promotion runs. The parking pass is idempotent, so it also catches the rows boot creates
    // AFTER the first discovery (there are none at this point: the full pass has not run yet).
    for (const p of merged) {
      const was = before.get(p.name);
      if (was === undefined || was === p.tier) continue;
      this.log(`tier: ${p.name} ${p.tier} (${p.activityAt || "no commit date"})`);
    }
    this.parkOldRows();
    const saveAt = at();
    await this.saveCache();
    spent.save += at() - saveAt;
    // A project that vanished from the roots stops being monitored (rows and all).
    const names = new Set(merged.map((p) => p.name));
    for (const name of [...this.store.projects.keys()]) {
      if (!names.has(name)) this.store.dropProject(name);
    }
    // The pass's own record, for the log line below and for a measurement that reads it rather than re-deriving it.
    // `walk` is whatever is left of the total: the git probes on a pass that found new repos, and the sort.
    const round = (n) => Math.round(n * 10) / 10;
    this.lastPass = {
      at: new Date().toISOString(),
      totalMs: round(Date.now() - startedAt),
      readdirMs: round(spent.readdir),
      statMs: round(spent.stat),
      rowsMs: round(spent.rows),
      ensureMs: round(spent.ensure),
      saveMs: round(spent.save),
      projects: merged.length,
      skipped: skipped.length,
      probed,
      backfilled,
    };
    this.log(
      `projects: ${merged.length} (probed ${probed} new, reused ${merged.length - probed}) | skipped ${skipped.length} non-repo dir(s) | ` +
        `recent ${merged.filter((p) => p.tier !== "old").length} / old ${merged.filter((p) => p.tier === "old").length} | ` +
        `discovery ${Date.now() - startedAt}ms (readdir ${round(spent.readdir)}, stat ${round(spent.stat)}, rows ${round(spent.rows)}, ` +
        `ensure ${round(spent.ensure)}, save ${round(spent.save)})` +
        // The cache bypass, in the pass's own line: how many reads the boot window answered from the store instead
        // of from the file this process loaded at construction.
        (this.bootReads ? ` | boot window: ${this.bootReads} read(s) answered from the store, not the cache` : "") +
        (backfilled ? ` | backfilled ${backfilled} remote URL(s) onto cached record(s)` : ""),
    );
    return merged;
  }

  // "THIS SANDBOX HAS EVERY ROW NOW."
  //
  // The one call a harness makes when it needs a FULL board rather than the board the tier gate would pace out to
  // it. It answers with what it did, so a harness can assert the whole fleet rather than infer it: `{ ok, tier,
  // projects, rows, why }`. Two halves, and neither of them invents a row:
  //
  //   the tier   every project in the roster is recorded recent on the book (lib/tiers.js `seedRecent`), so the
  //              scheduler's `projectTier` reads recent and its recent path - the ordinary read cadence - is what
  //              reads the rows. The gate's rule is not edited; it is not reached for these repos.
  //   the ring   every row that already exists is re-ringed to due now. A sandbox booted on a copied store carries
  //              rows parked at the gate's hour (`parkRows` below), and a tier alone would leave those rings
  //              counting to a gate that will never run for them. Rows that do not exist yet (a cold store) are
  //              written by the map pass and read because their project is now recent.
  //
  // SCOPED BY CONSTRUCTION. Without `tierSeed` in this panel's own config it refuses and changes nothing, so a real
  // board cannot be seeded by a stray call, a route, or an agent's mistake: the config file is the only way to ask.
  // Discovery calls it on every pass where the key is present (see `discover`), which is what makes a seeded
  // sandbox stay seeded across a reload without a second call.
  seedBoard({ now = Date.now(), why = "seed" } = {}) {
    const tier = tierSeedOf(this.getConfig());
    if (!tier) {
      return { ok: false, tier: null, projects: 0, rows: 0, why: "this panel's config carries no tierSeed: the tier gate paces its rows on purpose" };
    }
    const list = Array.isArray(this.list) ? this.list : [];
    if (!list.length) {
      return { ok: false, tier, projects: 0, rows: 0, why: "discovery has found no projects yet, so there is no board to seed" };
    }
    const projects = this.tiers.seedRecent(list, now);
    const pollSeconds = Math.max(1, Number(this.getConfig()?.worktreeSeconds) || 5);
    const nextReadAt = new Date(now).toISOString();
    let rows = 0;
    for (const project of list) {
      project.tier = tier;
      this.store.ensureProject(project);
      for (const row of this.store.rowsFor(project.name) || []) {
        const touched = this.store.touch(project.name, row.path, {
          pollSeconds,
          nextReadAt,
          liveWhy: "sandbox seed: every row is due now",
        });
        if (touched) rows += 1;
      }
    }
    this.lastSeed = { at: nextReadAt, tier, projects, rows, why };
    this.log(`tier: sandbox seed (${why}) - ${projects} project(s) on the ${tier} tier, ${rows} row(s) due now; no real board carries tierSeed`);
    return { ok: true, tier, projects, rows, why: "every row is due now" };
  }

  // Re-aim every old-tier repo's rows at the gate instead of the scan cadence: the ring counts to the repo's next
  // hourly stat check, and the live chips are cleared because no scan will refresh them. Idempotent: a row already
  // carrying the parked shape is left alone, so this can run on every discovery pass and once after boot.
  parkRows(project) {
    const span = this.tiers.buckets * this.tiers.checkSeconds;
    const now = Date.now();
    const next = new Date(nextCheckAt(project.path, now, this.tiers.buckets, this.tiers.checkSeconds)).toISOString();
    for (const row of this.store.rowsFor(project.name) || []) {
      // A row already parked with a ring still in the future is left alone: re-stamping it on every discovery
      // pass would repaint the whole old fleet every 15 minutes for no new answer.
      const due = Date.parse(row.nextReadAt || "");
      if (Number(row.pollSeconds) === span && !row.live && !row.idle && Number.isFinite(due) && due > now) continue;
      this.store.touch(project.name, row.path, {
        pollSeconds: span,
        nextReadAt: next,
        live: false,
        idle: false,
        signals: {},
        liveWhy: "old tier: stat-gated until something moves",
      });
    }
  }

  parkOldRows() {
    for (const p of this.list || []) if (p.tier === "old") this.parkRows(p);
  }

  // One repo, re-read by the full discovery probe - the promotion path when a stat gate sees movement or the
  // reader opens an old project. This is the ONLY place a known record is probed again, and it is called once
  // per promotion rather than on a sweep. Returns the fresh record (tier already re-derived), or null when the
  // probe could not answer (the project keeps its old record and the gate retries on its next slice).
  async refreshProject(name) {
    const cfg = this.getConfig();
    const prev = (this.list || []).find((p) => p.name === name);
    if (!prev || !prev.path) return null;
    const engine = await this.engine();
    let fresh = null;
    let why = "";
    try {
      fresh = engine === "hermes" ? await probeViaHermes(prev.path, prev.name, cfg, this.git) : await probe(prev.path, prev.name, this.git);
    } catch (e) {
      why = String((e && e.message) || e);
      if (engine === "hermes") {
        try {
          fresh = await probe(prev.path, prev.name, this.git);
          why = "";
        } catch (e2) {
          why = String((e2 && e2.message) || e2);
        }
      }
    }
    if (!fresh) {
      this.log(`tier: ${name} could not be re-probed (${why || "no answer"}) - it stays on the gate and retries`);
      return null;
    }
    const rec = { ...prev, ...fresh, name: prev.name, path: prev.path, root: prev.root };
    // The probe does not carry the reader's own facts; the previous record does, and the turnover branches are one of
    // them. The LIST is read here, not the first-entry mirror: every registry record is normalized by the discovery
    // pass above, so the plural is what the record holds, and feeding the mirror as well would ask
    // turnoverBranchesOf to dedupe a copy of its own first entry.
    const keptBranches = turnoverBranchesOf({
      turnoverBranches: rec.turnoverBranches ?? prev.turnoverBranches,
    });
    rec.turnoverBranches = keptBranches;
    rec.turnoverBranch = keptBranches[0]?.branch || "";
    rec.turnoverPolicy = turnoverPolicyOf({ turnoverPolicy: rec.turnoverPolicy ?? prev.turnoverPolicy });
    // The probe does not carry the reader's base-branch list either: a re-probed record keeps the one the config
    // gave it, in the normalised shape the scan reads.
    rec.baseBranches = baseBranchesFrom(rec.baseBranches ?? prev.baseBranches);
    // The probe carries no gate either: the reader's block is kept and normalized, so a re-probe cannot drop it.
    rec.gate = gateFrom(rec);
    // The probe carries no landing policy either, for the same reason: the record keeps the reader's block and the
    // resolved mode the chip and the composer read.
    rec.landing = landingFrom(rec);
    {
      const resolved = resolveLanding({ project: rec, gate: cfg });
      rec.landingMode = resolved.mode;
      rec.landingSource = resolved.source;
      rec.landingRepo = resolved.repoLabel;
      rec.landingRepoDefault = resolved.repoDefault === true;
    }
    rec.tier = this.tiers.stamp(rec, Date.now());
    this.list = (this.list || []).map((p) => (p.name === name ? rec : p));
    // The gate starts again from what the probe just saw: the movement that promoted the repo is recorded as
    // handled, so a repo whose commit is still older than the window does not promote again on the next slice.
    if (rec.tier === "old") {
      try {
        this.tiers.seed(rec.path, await statSignal(rec.path), "old");
      } catch {
        /* the next slice seeds it instead */
      }
    }
    await this.saveCache();
    this.store.ensureProject(rec);
    this.store.patchProject(name, rec);
    this.log(`tier: ${name} re-probed -> ${rec.tier} (last commit ${rec.activityAt || "unknown"})`);
    return rec;
  }
}
