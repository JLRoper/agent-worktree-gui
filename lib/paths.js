// ---- where the panel keeps things, in one place ------------------------------------------------
// Two directories, and every durable file the panel writes is derived from one of them.
//
//   dataDir     the panel's own user data: the job store, the assistant's scratchpad and charter, the
//               TODOs, the naming ledger, the descriptions, the labels, the model prices, the push
//               guard record, the restart record, stored attachments and the panel's own server log.
//               Defaults to `~/.wag`, so a checkout can be replaced, re-cloned, moved or made
//               read-only without taking the board's history with it.
//   scratchDir  throwaway files: comparisons, exported branches, a probe's output. Defaults to
//               `<os tmpdir>/wag`, so the OS may clean it whenever it likes. Nothing the panel needs
//               to keep is ever put there, and a run's own folder is removed when the run settles
//               (`sweepRunScratch` below).
//   cacheDir    the caches that OUTLIVE a run and are not worth losing: the board and settings
//               snapshots a warm start replays (`snapshot-cache.json`, `tree-cache.json`), plus the
//               three regenerable caches that used to sit in `state/` (`projects.json`, `tiers.json`,
//               `model-prices.json`; queue row 1459). Resolved
//               like the state directory - `cacheDir`, then WAG_CACHE, then `<dataDir>/cache` - so it
//               sits in the durable half of the install and NEVER under the throwaway tmpdir. It is
//               pruned by size, not by age (lib/maintenance.js, CACHE_MAX_BYTES): the entries a
//               warm start reads are the newest ones.
//
// Before this module every one of those paths was built from `path.dirname(CONFIG_PATH)` — i.e. from
// inside the repository — which is why a fresh clone opened on an empty board and a deleted checkout
// took the job store with it. Nothing outside this module derives a data path any more: server.js
// fills `config.dataDir` / `config.scratchDir` / `config.cacheDir` / the state files from here and
// everything else reads those values.
//
// Resolution, in order, for each path:
//   dataDir     config.dataDir, then WAG_HOME, then path.join(os.homedir(), ".wag")
//   scratchDir  config.scratchDir, then WAG_SCRATCH, then path.join(os.tmpdir(), "wag")
//   cacheDir    config.cacheDir, then WAG_CACHE, then path.join(dataDir, "cache")
//
// A SECOND INSTANCE is the one exception, and it is what keeps a sandbox off the reader's board. An instance
// started with PANEL_CONFIG is by definition not the default install, so when its config file names no
// `dataDir` it keeps its state exactly where it always did — in `<dir of that config>/logs`, flat, with its own
// scratch folder inside — and WAG_HOME / WAG_SCRATCH are NOT consulted. Without that rule every verify tool,
// every `startPanel()` test and every `PANEL_CONFIG=... node server.js` that names only its own store would
// resolve to `~/.wag` and read, rewrite and journal the live board's files. Naming `dataDir` in the config opts
// a second instance into the new layout.
//
// This module imports nothing from the panel and has no side effect at import time, so a test (or a
// tool) can resolve the same paths the server will, without booting one.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const DATA_ENV = "WAG_HOME";
export const SCRATCH_ENV = "WAG_SCRATCH";
export const CACHE_ENV = "WAG_CACHE";
export const DATA_DIR_NAME = ".wag";
export const SCRATCH_DIR_NAME = "wag";
// The cache folder's name INSIDE the data directory (the third root's default). It is a folder of its own rather
// than a name inside `state/` so a prune by size can be pointed at it and nothing else: a size-driven sweep that
// could reach `state/` would be a sweep that can delete the job store.
export const CACHE_DIR_NAME = "cache";
// THE THREE CACHES THAT USED TO SIT BESIDE THE JOB STORE (queue row 1459). Each is regenerable and each is rewritten by
// a sweep or a rebuild while it sat in `state/` next to the files a reader must not lose: `projects.json` (what the last
// discovery pass found), `tiers.json` (each repository's tier and the stat baseline its hourly gate compares) and
// `model-prices.json` (the panel's copy of the price table). They resolve into the cache root now, so the size-bounded
// prune can name one folder and the job store is never in its reach - and an install that ran before the move has its
// copies ADOPTED out of `state/` on the first boot (`adoptCacheFiles` below), because a boot that read an empty tier
// book would re-probe the whole fleet instead of resuming the hour.
export const CACHE_FILE_NAMES = ["projects.json", "tiers.json", "model-prices.json"];
// The `statePaths` key each name above resolves to, so the adoption can tell a defaulted path from one a config named:
// a path the config chose is the reader's decision and is never copied over.
export const CACHE_FILE_KEYS = {
  "projects.json": "projectsCacheFile",
  "tiers.json": "tiersFile",
  "model-prices.json": "modelPricingFile",
};
// The `kind` a cache adoption records in `<stateDir>/migrations.json`. Named rather than spelled at both ends, because
// the record is the one thing that stops a stale state copy coming back after the size prune removed the live cache.
export const CACHE_ADOPT_KIND = "cache-files";
// An empty file the panel puts in a scratch folder IT made (or adopted while empty). "Clean scratch" deletes
// everything under a directory, so it refuses a directory that does not carry this: a `scratchDir` typo that points
// at a folder somebody else filled is then a refusal, not a deletion.
export const SCRATCH_MARKER = ".wag-scratch";
// The durable half of "journal it": one entry per migration, in the state folder it migrated into.
export const MIGRATION_JOURNAL = "migrations.json";

// The state files the panel owns. Everything that used to be built as `dirname(CONFIG_PATH)/logs/<name>`
// is on this list; `projects.json` and the two thread files are here for the same reason (they were the
// only ones built against the process cwd, which a sandbox then shared with the live board). The migration
// copies `jobs.json` LAST, because a store in the data directory is what says "already migrated": a copy that
// died half way must be retried at the next boot, not mistaken for a finished one.
// THREE NAMES HERE ARE CACHE_FILE_NAMES (queue row 1459): `projects.json`, `tiers.json` and `model-prices.json` are
// still carried off the checkout by the migration, because an install that ran from a checkout has them, but
// `migrateState` copies those three into the CACHE ROOT when the caller names one - that is where the panel reads them.
export const STATE_FILE_NAMES = [
  "jobs.json",
  // The runs this panel posted, remembered independently of their cards (queue row 1265). It sits beside the job
  // store and is migrated with it: a panel that moved to a new data directory must carry the runs it still holds.
  "run-ledger.json",
  // WHAT EACH SESSION HAS ALREADY SPENT (queue row 1331, lib/session-usage.js): one entry per session id, so a card
  // whose thread is detached, or whose sessions are pruned, still draws the figure that session was charged. Migrated
  // with the job store it sits beside, because for a cleaned-up session this file is the only record of the spend: a
  // panel that moved to a new data directory without it would lose that cost silently.
  "session-spend.json",
  // THE AUTH-HOLD BOOK (queue row 1270): which projects a refused SSH key holds, until when and after how many
  // consecutive refusals. State beside the runs it is measured with, and migrated with them: a panel that moved to a
  // new data directory must not start dialling every held project once more.
  "auth-holds.json",
  "assistant.json",
  // The audited command lines: one entry per action line a turn wrote, reconciled against the store it was meant
  // to change. State beside the assistant store it belongs to, and migrated with it.
  "command-audit.json",
  "assistant-charter.md",
  "todos.json",
  "tree-names.json",
  "descriptions.json",
  "labels.json",
  "model-prices.json",
  "push-guard.json",
  "thread-models.json",
  "thread-context.json",
  "projects.json",
  // Each repo's tier and the stat signature its hourly gate compares (lib/tiers.js).
  "tiers.json",
  "restart.json",
  "gateway-restart.log",
  // Added by the steward / locks / hosts / parent-book work that landed on main after this module was first written.
  "locks.json",
  // The initiatives: a title, a description, and the worktrees behind each one (lib/initiatives.js).
  "initiatives.json",
  // The waves of work: an ordered, gated group of tasks inside one initiative (lib/waves.js). Authored state beside
  // the initiative store it is keyed by, never a field on the initiative document.
  "waves.json",
  "parents.json",
  "branch-parents.json",
  "hosts.json",
  "steward-questions.json",
  // Added with the row's own ⟳: what each row's last reconcile found, one journal line per action.
  "refresh.json",
  // The named (URL, key) pairs the Gateway tab applies (lib/provider-profiles.js). State, and the reason it is
  // state: a key in a committed file is a key in every clone and in the PR that added it.
  "provider-profiles.json",
  // What each TREE is waiting on (docs/pipelines.md §6): the reviewer's re-check or the stage's own run, keyed by
  // the tree's path. State, and outside every checkout for that reason; a tree carries no pipeline of its own.
  "tree-waits.json",
  // Every deliverable an agent handed back (`DELIVER …`), one row per target, capped at 200 (lib/deliverables.js).
  // Beside the release requests it arrives with, and outside every checkout for the same reason: it is state.
  "deliverables.json",
  // Every clarify question the panel has asked the reader, answered or not, and how each settled
  // (lib/clarify-history.js). State, like the deliverables: the job record forgets the question the moment the
  // prompt settles, so the history has to outlive both that record and a restart.
  "clarify-history.json",
  // Every permission request the panel's approval transport has held, and how each one ended: the exact request,
  // the choices, who pressed which, and the reason an unanswered one expired (lib/permissions-history.js). State for
  // the same reason: lib/approvals.js forgets a request the moment it settles, and a restart must not erase a
  // decision somebody made.
  "permissions-history.json",
];
// Folders that sit beside the store and are state, not output: the assistant's own working directory, and the
// steward's plans (`<stewardDir>/steward/<project>.plan.md|json`, which the board reads back after a restart).
export const STATE_DIR_NAMES = ["assistant-cwd", "steward"];

// `~/x` and `~\x` are the two spellings a person types; neither is a legal Windows path and neither is
// what `path.resolve` would do with it, so expand it before resolving.
export function expandHome(value, home = os.homedir()) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (raw === "~") return home;
  if (raw.startsWith("~/") || raw.startsWith("~\\")) return path.join(home, raw.slice(2));
  return raw;
}

const pick = (explicit, envValue, home) => {
  const fromConfig = expandHome(explicit, home);
  if (fromConfig) return { value: path.resolve(fromConfig), source: "config" };
  const fromEnv = expandHome(envValue, home);
  if (fromEnv) return { value: path.resolve(fromEnv), source: "env" };
  return null;
};

// Both paths, and where each came from — `source` is `config`, `env`, `PANEL_CONFIG` or `default`, and the
// Settings row says which, because "why is my board empty" has to be answerable from the page. `dataLayout` is
// `split` (state/, attachments/, logs/ inside the data directory) or `flat` (the second-instance layout: one
// folder holding everything, which is where every sandbox has always kept its files).
export function resolveDirs({
  config = {},
  env = process.env,
  home = os.homedir(),
  tmpdir = os.tmpdir(),
  configSource = null,
  configDir = null,
} = {}) {
  const secondInstance = configSource === "PANEL_CONFIG" && Boolean(configDir);
  // A second instance answers to its own config file only: the environment belongs to the default install.
  const data = pick(config.dataDir, secondInstance ? "" : env[DATA_ENV], home);
  const scratch = pick(config.scratchDir, secondInstance ? "" : env[SCRATCH_ENV], home);
  let dataDir;
  let dataSource;
  let dataLayout = "split";
  if (data) {
    dataDir = data.value;
    dataSource = data.source;
  } else if (secondInstance) {
    dataDir = path.join(path.resolve(String(configDir)), "logs");
    dataSource = "PANEL_CONFIG";
    dataLayout = "flat";
  } else {
    dataDir = path.join(home, DATA_DIR_NAME);
    dataSource = "default";
  }
  let scratchDir;
  let scratchSource;
  if (scratch) {
    scratchDir = scratch.value;
    scratchSource = scratch.source;
  } else if (secondInstance) {
    scratchDir = path.join(dataDir, "scratch");
    scratchSource = "PANEL_CONFIG";
  } else {
    scratchDir = path.join(tmpdir, SCRATCH_DIR_NAME);
    scratchSource = "default";
  }
  // THE THIRD ROOT: the caches that outlive a run. Resolved the same way the data and scratch directories are, and
  // defaulted UNDER the data directory rather than under the tmpdir: a warm-start snapshot in the OS temp folder is
  // the one cache a disk cleaner can erase at any moment, which is what the scratch tree already suffers from.
  // `secondInstance` naming nothing gets `<its own folder>/cache`, so a sandbox never shares the reader's cache.
  let cacheDir;
  let cacheSource;
  const cache = pick(config.cacheDir, secondInstance ? "" : env[CACHE_ENV], home);
  if (cache) {
    cacheDir = cache.value;
    cacheSource = cache.source;
  } else {
    cacheDir = path.join(dataDir, CACHE_DIR_NAME);
    cacheSource = secondInstance ? "PANEL_CONFIG" : "default";
  }
  return { dataDir, dataSource, dataLayout, scratchDir, scratchSource, cacheDir, cacheSource };
}

// Which config file the panel reads. `PANEL_CONFIG` still wins outright (a sandbox names its own), then
// a config that has been moved into the data directory, then the one beside the checkout — an existing
// install keeps working exactly as it did, and moving the file is what opts into the new home.
export function resolveConfigPath({ here, env = process.env, home = os.homedir() } = {}) {
  const explicit = String(env.PANEL_CONFIG || "").trim();
  if (explicit) return { path: path.resolve(explicit), source: "PANEL_CONFIG" };
  const moved = path.join(resolveDirs({ env, home }).dataDir, "config.json");
  if (existsSync(moved)) return { path: moved, source: "dataDir" };
  return { path: path.join(here, "config.json"), source: "checkout" };
}

// Every state path, resolved once. A key the config names explicitly wins — that is how a sandbox
// points at its own store — and everything it does not name is derived from this one directory. Note
// that the remaining state files follow an explicit `jobsFile`: a config that names only a store keeps
// its siblings beside it, which is the behaviour PANEL_CONFIG sandboxes have always relied on.
// `config.dataLayout === "flat"` is the second-instance layout: no state/ and no logs/ folder inside, because
// the data directory IS the folder those instances have always kept their files in.
export function statePaths(config = {}) {
  const dataDir = config.dataDir ? String(config.dataDir) : resolveDirs({ config }).dataDir;
  const flat = config.dataLayout === "flat";
  const dir = (name) => path.join(dataDir, name);
  const storeDir = path.dirname(config.jobsFile || (flat ? dir("jobs.json") : path.join(dir("state"), "jobs.json")));
  const file = (name) => path.join(storeDir, name);
  const logsDir = config.logsDir || (flat ? dataDir : dir("logs"));
  // THE CACHE ROOT (queue row 1453). Everything a warm start REPLAYS rather than reads as truth lives here, so a
  // size-bounded prune can name one folder and the job store is never in its reach. Resolved by resolveDirs when the
  // config names nothing, and by `cacheDir` here so a sandbox that sets only `jobsFile` still gets its own.
  const cacheDir = config.cacheDir ? String(config.cacheDir) : path.join(dataDir, CACHE_DIR_NAME);
  const cacheFile = (name) => path.join(cacheDir, name);
  return {
    dataDir,
    stateDir: storeDir,
    cacheDir,
    attachmentsDir: config.attachmentsDir || dir("attachments"),
    logsDir,
    jobsFile: config.jobsFile || file("jobs.json"),
    // THE RUN LEDGER (queue row 1265): the runs this panel POSTED, kept beside the job store it outlives. Its whole
    // job is to survive a store that lost a card, so it follows the same rule as every other sibling: an explicit
    // `jobsFile` keeps it beside that store, and the data directory decides otherwise.
    runLedgerFile: config.runLedgerFile || file("run-ledger.json"),
    // WHAT EACH SESSION HAS ALREADY SPENT (lib/session-usage.js, queue row 1331). The job store writes it as a turn
    // settles and sweeps it on load; the queue read serves it beside the card. Derived here like every other sibling,
    // so the file the sweep writes and the file a reader names are one path: a spend store two modules disagree about
    // is the one file that loses a cleaned-up session's cost without saying so.
    sessionSpendFile: config.sessionSpendFile || file("session-spend.json"),
    // THE AUTH-HOLD BOOK (lib/auth-hold.js, queue row 1270). A refused SSH key holds its project on a doubling
    // cooldown, and the book is a process Map without this file: a node restart dialled every held project once more.
    // Beside the run ledger it is read with, and never inside a checkout.
    authHoldsFile: config.authHoldsFile || file("auth-holds.json"),
    // The Matrix bridge the Gateway tab starts (lib/matrix-bridge.js): the pid of the child this panel spawned, and
    // the stdout+stderr it wrote. Both are runtime state of a process — never a file in the checkout, and the pid
    // must NOT be migrated (it names a process of the machine that wrote it, so a copy elsewhere reads as stale).
    matrixPidFile: config.matrixPidFile || file("matrix-bridge.pid"),
    matrixLogFile: config.matrixLogFile || path.join(logsDir, "matrix-bridge.log"),
    // The Bridge tab's policy: the reader's own words for how the bridge should speak to them, kept as one
    // markdown file beside the other reader-edited state. It is NOT bridge.env and never sits beside the script:
    // the panel owns this file, so a save here cannot rewrite a credential and a commit cannot reach one.
    matrixPolicyFile: config.matrixPolicyFile || file("matrix-policy.md"),
    // The bridge's OWN reminder list (lib/matrix-reminders.js): not an assistant's watches, not the job store.
    // It is a panel file for the same reason the policy is — the bridge reads it over HTTP and the panel owns
    // the writing, so no worktree can carry a copy and no commit can reach one.
    matrixRemindersFile: config.matrixRemindersFile || file("matrix-reminders.json"),
    assistantFile: config.assistantFile || file("assistant.json"),
    // The audited command lines: journalled before the panel acts, reconciled after the harvest. Beside the
    // assistant store whose turns wrote them, and outside every checkout for the same reason.
    commandAuditFile: config.commandAuditFile || file("command-audit.json"),
    charterFile: config.charterFile || file("assistant-charter.md"),
    // The role library and the assistant records. Both sit beside the charter they describe: a role IS a
    // charter with a name and a remit, and an assistant is a thread plus the role it runs.
    rolesFile: config.rolesFile || file("roles.json"),
    assistantsFile: config.assistantsFile || file("assistants.json"),
    todosFile: config.todosFile || file("todos.json"),
    // The release requests a worker's last words produced, and what the panel's executor decided about each one
    // (lib/worktrees.js). State, like the rest: it never lives inside a worktree.
    releasesFile: config.releasesFile || file("releases.json"),
    // The deliverables an agent handed back, read by the board's DELIVERABLES button (lib/deliverables.js). State,
    // like the release requests: a list that lived in a worktree would be git noise and a merge conflict.
    deliverablesFile: config.deliverablesFile || file("deliverables.json"),
    // Every clarify question the panel has asked, and how each settled (lib/clarify-history.js). Read by the header's
    // Clarify popup; state, for the same reason the deliverables are: the job record drops the question when the
    // prompt settles, and a restart must not empty the reader's history.
    clarifyHistoryFile: config.clarifyHistoryFile || file("clarify-history.json"),
    // Every permission request the panel has held, and how each ended (lib/permissions-history.js). Read by the
    // header's Permissions popup; state, for the same reason: lib/approvals.js keeps a pending request only while it
    // is pending, and a restart must not empty the record of what was asked and what was decided.
    permissionsHistoryFile: config.permissionsHistoryFile || file("permissions-history.json"),
    // The REVIEW LANE (lib/review-inbox.js): one delivery per worktree, recorded at the run's close, plus whether
    // the reader has checked it. State, like the rest: a record that lived in a worktree would be git noise and a
    // merge conflict, and this one has to outlive the tree's own branch.
    reviewsFile: config.reviewsFile || file("reviews.json"),
    // The COLLISIONS the panel has seen (lib/collisions.js): one record per pair of overlapping live trees, with the
    // evidence and the reader's ruling. State, like the rest: a ruling that lived in a worktree would be git noise,
    // and it has to outlive both trees' branches or a re-detected pair would ask the same question again.
    collisionsFile: config.collisionsFile || file("collisions.json"),
    treeNamesFile: config.treeNamesFile || file("tree-names.json"),
    // THE TREE LIST THE LAST SUCCESSFUL SCAN READ (lib/tree-cache.js). State, like the rest: one entry per tree with
    // its path, branch, project, parent branch, the sha it was read at and when, so a boot or a hard refresh paints
    // the board it had instead of a wall of unattached agents. Beside the other ledgers, never inside a worktree.
    treeCacheFile: config.treeCacheFile || path.join(cacheDir, "tree-cache.json"),
    // THE BOARD THE LAST BUILD ASSEMBLED (lib/snapshot-cache.js `createSnapshotFile`, queue row 1312): the frame a
    // warm start replays before it can afford to build one. It is the biggest entry in the cache root (up to ~6 MB on
    // the live board) and it is the one the size prune is aimed at, so its path is derived here with the tree cache
    // rather than spelled out beside the server's writer.
    snapshotCacheFile: config.snapshotCacheFile || path.join(cacheDir, "snapshot-cache.json"),
    // THE SHA EACH TURNOVER BRANCH LAST CARRIED (lib/turnover-tips.js, queue row 1217). State, like the tree cache: git
    // keeps no reflog for a deleted ref, and the state read has to name the sha a vanished turnover used to carry and
    // follow one that was renamed. One file per panel, rewritten atomically and only when a tip MOVES.
    turnoverTipsFile: config.turnoverTipsFile || file("turnover-tips.json"),
    // THE EVENTS-PER-SECOND SERIES (lib/eps-ring.js, queue row 1227). One sample a minute, bounded to an hour, so
    // a rate can be compared with the rate an hour ago and a panel bounce serves the history it recorded before it.
    // State, like the rest: a curve kept in memory would be erased by every restart, which is the defect it fixes.
    epsHistoryFile: config.epsHistoryFile || file("eps-history.json"),
    descriptionsFile: config.descriptionsFile || file("descriptions.json"),
    labelsFile: config.labelsFile || file("labels.json"),
    threadModelsFile: config.threadModelsFile || file("thread-models.json"),
    threadContextFile: config.threadContextFile || file("thread-context.json"),
    // The price table the panel caches for its model readouts (queue row 1459 moved it here from `state/`): a copy of
    // what a provider or the shipped catalogue priced, rewritten on every fetch, so a boot without it pays a re-read.
    modelPricingFile: config.modelPricingFile || cacheFile("model-prices.json"),
    pushGuardFile: config.pushGuardFile || file("push-guard.json"),
    // The named (URL, key) pairs the Gateway tab applies. Beside the other reader-edited state, and outside the
    // checkout on purpose: this file holds API keys, so it must never be a path a commit can reach.
    providerProfilesFile: config.providerProfilesFile || file("provider-profiles.json"),
    restartFile: config.restartFile || file("restart.json"),
    gatewayRestartLog: config.gatewayRestartLog || file("gateway-restart.log"),
    // THE DISCOVERY CACHE (queue row 1459): the projects the last successful pass found, in the cache root with the
    // snapshots and never beside the job store - a rebuild rewrites it, and a boot without it re-runs discovery.
    projectsCacheFile: config.projectsCacheFile || cacheFile("projects.json"),
    // Each repository's tier and the signal its hourly gate compares (lib/tiers.js), in the cache root beside the
    // projects cache it classifies (queue row 1459): a restart resumes the hour instead of re-probing the old fleet,
    // and a boot that lost the file re-seeds rather than losing a row.
    tiersFile: config.tiersFile || cacheFile("tiers.json"),
    // The records main grew after this module was first written, each one a file the panel owns and rewrites: which
    // trees the reader locked, where each tree was cut from (two ledgers: the tree's and the branch's), the host
    // mappings the reader edits (lib/hosts.js; its SEED, hosts.seed.json, ships with the code and is not state), and the
    // steward's plans (`stewardDir` holds a `steward/` folder of them) with its questions ledger.
    locksFile: config.locksFile || file("locks.json"),
    // The big pieces of work and which worktrees are behind each one (lib/initiatives.js). State, keyed by tree
    // path, read on every snapshot and written only through the panel's own endpoints - beside the lock because
    // both are the reader's map of the board rather than anything git knows.
    initiativesFile: config.initiativesFile || file("initiatives.json"),
    // THE BOARD'S TAG REGISTRY (lib/initiative-tags.js): the id, ident, name, colour and creation time of every chip a
    // row may carry - an initiative's or a link's, because the registry has been board-wide since 3.54.0. It is
    // `tags.json` (queue row 1584): the old `initiative-tags.json` is read once while this file is absent, and it is
    // left in place as the backup - the store itself derives that old name from this path, so a reader who opens the
    // state directory sees both files and the store's name says what it holds.
    initiativeTagsFile: config.initiativeTagsFile || file("tags.json"),
    // The board-wide links registry (lib/links.js): one record per normalised url, carrying the name, the description,
    // the kind and the initiative memberships with their per-initiative order. A sibling of initiatives.json, because
    // a link may belong to several initiatives or to none and an initiative write must never rewrite it.
    linksFile: config.linksFile || file("links.json"),
    // The waves of work (lib/waves.js): a sibling store keyed by initiative id, so an initiative write never rewrites
    // a wave and a wave write never rewrites the initiative document. The design's reason for a second file is the
    // same one that makes the initiative store a side store at all: authored data lives in a document a reader opens.
    wavesFile: config.wavesFile || file("waves.json"),
    parentsFile: config.parentsFile || file("parents.json"),
    branchParentsFile: config.branchParentsFile || file("branch-parents.json"),
    hostsFile: config.hostsFile || file("hosts.json"),
    stewardDir: config.stewardDir || storeDir,
    stewardQuestionsFile: config.stewardQuestionsFile || file("steward-questions.json"),
    refreshFile: config.refreshFile || file("refresh.json"),
    // What each TREE is waiting on: a review hold or a stage run, keyed by the tree's path, beside hosts.json so a
    // restart, a wake or a second panel reads the same answer. It is a wait book, not a pipeline record: a tree has
    // no pipeline and no rung.
    treeWaitsFile: config.treeWaitsFile || file("tree-waits.json"),
    // The studio bundle a task's pipeline is read from (lib/pipeline-bundle.js): one exported file, not a record the
    // panel rewrites, so it sits beside the catalogue it extends and a re-export is picked up on the next read.
    pipelineBundleFile: config.pipelineBundleFile || file("pipeline-bundle.json"),
  };
}

// The whole resolution a booted server performs, without booting one: the config file, both directories, every
// state path. start-background.cmd asks it where the log folder is (tools/where.mjs), so a launcher script and
// the server cannot answer that question differently — a `dataDir` written in config.json, a PANEL_CONFIG
// instance and a moved config all included.
export function resolveLayout({ here, env = process.env, home = os.homedir(), tmpdir = os.tmpdir() } = {}) {
  const file = resolveConfigPath({ here, env, home });
  let raw = {};
  try {
    raw = JSON.parse(readFileSync(file.path, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    /* a missing or unreadable config resolves like an empty one: the defaults */
  }
  const dirs = resolveDirs({ config: raw, env, home, tmpdir, configSource: file.source, configDir: path.dirname(file.path) });
  const config = { ...raw, dataDir: dirs.dataDir, dataLayout: dirs.dataLayout, scratchDir: dirs.scratchDir };
  return { configFile: file, dirs, config, paths: statePaths(config) };
}

// Both directories exist before anything writes into them (`mkdir -p`, so a race is a no-op). The state,
// attachments and log directories are created too: a boot that dies between "config loaded" and "store
// written" otherwise leaves a data directory with nothing in it and a second boot that cannot tell
// "fresh install" from "half-created".
export function ensureDirs(config = {}, { onLog = () => {} } = {}) {
  const own = statePaths(config);
  const scratchDir = config.scratchDir || resolveDirs({ config }).scratchDir;
  const made = [];
  const seen = new Set();
  // The cache root is on this list for the same reason the state folder is: a boot that dies between "config loaded"
  // and "cache written" would otherwise leave a writer with nowhere to put its file, and the first warm start would
  // log a write failure instead of the board. It gets NO marker - it is not a folder anything empties by target.
  for (const target of [own.dataDir, own.stateDir, own.cacheDir, own.attachmentsDir, own.logsDir, scratchDir]) {
    const key = pathKey(target);
    if (!target || seen.has(key)) continue;
    seen.add(key);
    if (!existsSync(target)) {
      mkdirSync(target, { recursive: true });
      made.push(target);
    }
  }
  const marked = markScratch(scratchDir);
  // THE FIRST BOOT AFTER ROW 1459 ADOPTS THE THREE CACHES IT MOVED, here rather than at the reader: the registry and the
  // tier book are constructed further down the same boot, and one that opened an empty cache root would re-probe the
  // fleet (or re-run discovery) with the old copy sitting two directories away. A copy, never a move - see the function.
  const adopted = adoptCacheFiles(own, { onLog });
  return { dataDir: own.dataDir, scratchDir, made, marked, adopted };
}

// The marker goes into a scratch folder the panel made, or one that was empty when it first looked — never into
// a folder that already holds somebody's files, which is exactly the folder "Clean scratch" must not empty.
export function markScratch(dir) {
  if (!dir) return false;
  const marker = path.join(dir, SCRATCH_MARKER);
  if (existsSync(marker)) return true;
  try {
    if (readdirSync(dir).length) return false;
    writeFileSync(marker, "This folder is the panel's scratch directory: Settings > Data > Clean scratch may empty it.\n", "utf8");
    return true;
  } catch {
    return false;
  }
}

// ---- how big is a directory ----------------------------------------------------------------
// A stat-only walk: no file is opened, so a 200 MB attachment costs the same as an empty folder.
// Symlinks are counted and not followed — a link back up the tree would otherwise walk forever. The marker is
// not the reader's data and is not counted: an empty scratch folder reads 0 B, 0 files.
export function dirSize(target) {
  const out = { bytes: 0, files: 0, dirs: 0 };
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (dir === target && entry.name === SCRATCH_MARKER) continue;
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        out.files += 1;
        continue;
      }
      if (entry.isDirectory()) {
        out.dirs += 1;
        walk(full);
        continue;
      }
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      out.files += 1;
      out.bytes += Number(st.size) || 0;
    }
  };
  walk(target);
  return out;
}

// The same walk, off the event loop: every directory read and every stat is awaited, so the board keeps
// answering while a scratch folder holding a copied `node_modules` is measured. This is the one the server uses;
// `dirSize` stays for the places that want an exact number now (a test, the line after a clean).
export async function walkSize(target) {
  const out = { bytes: 0, files: 0, dirs: 0 };
  const queue = [target];
  while (queue.length) {
    const batch = queue.splice(0, 8);
    await Promise.all(
      batch.map(async (dir) => {
        let entries;
        try {
          entries = await readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }
        await Promise.all(
          entries.map(async (entry) => {
            if (dir === target && entry.name === SCRATCH_MARKER) return;
            const full = path.join(dir, entry.name);
            if (entry.isSymbolicLink()) {
              out.files += 1;
              return;
            }
            if (entry.isDirectory()) {
              out.dirs += 1;
              queue.push(full);
              return;
            }
            try {
              const st = await stat(full);
              out.files += 1;
              out.bytes += Number(st.size) || 0;
            } catch {
              /* gone between the listing and the stat */
            }
          }),
        );
      }),
    );
  }
  return out;
}

// /api/state is polled every few seconds by every open board, so a size is READ from a cache and REFRESHED in the
// background — a request never waits on a walk, and two requests never start two. The first read of a directory
// answers `at: 0` (nothing measured yet) and the page says "measuring…" rather than "0 B"; `ttlMs` is how stale a
// number may get before the next read starts a new walk.
const sizeCache = new Map();
const walking = new Map();

export function measureSize(dir) {
  if (!dir) return Promise.resolve({ bytes: 0, files: 0, dirs: 0, at: 0 });
  const running = walking.get(dir);
  if (running) return running;
  const job = walkSize(dir)
    .then((found) => {
      const rec = { ...found, at: Date.now() };
      sizeCache.set(dir, rec);
      return rec;
    })
    .finally(() => walking.delete(dir));
  walking.set(dir, job);
  return job;
}

// TEN SECONDS WAS A GUESS MADE WHEN THESE FOLDERS WERE SMALL. The walk is off the loop but its callbacks are not:
// measured 2026-11-25 on the real store, walking the 39 MB data directory and the scratch tree cost ~2s of main-thread
// time per walk, and a 10s ttl meant one every ten seconds - ~20% of the panel's idle CPU spent re-measuring folders
// whose size nobody is watching change. A minute is plenty for a number the page labels with its own age.
export function sizeOf(dir, { ttlMs = 60_000, now = Date.now(), fresh = false } = {}) {
  if (!dir) return { bytes: 0, files: 0, dirs: 0, at: 0 };
  if (fresh) {
    const rec = { ...dirSize(dir), at: now };
    sizeCache.set(dir, rec);
    return rec;
  }
  const hit = sizeCache.get(dir);
  if (!hit || now - hit.at >= ttlMs) void measureSize(dir).catch(() => {});
  return hit || { bytes: 0, files: 0, dirs: 0, at: 0 };
}

export function forgetSizes() {
  sizeCache.clear();
}

// ---- one-time migration off the checkout -----------------------------------------------------
// An install that has been running from a checkout has its state in `<repo>/logs`. The first boot with a
// data directory that holds no store copies it across: COPY, never move, and never delete — a downgrade,
// a second build or a reader who deliberately runs `PANEL_CONFIG` at the old file must all still find
// what was there. `state-migrated` is journaled with the count and where it came from, because a board
// that suddenly shows last week's cards has to be explainable from the log — to the console as a line, and
// durably as an entry in `<stateDir>/migrations.json`, which is what the Settings row reads on every later boot.
export function migrateState({
  dataDir,
  stateFile = null,
  legacyDir,
  onLog = () => {},
  files = STATE_FILE_NAMES,
  dirs = STATE_DIR_NAMES,
  layout = "split",
  cacheDir = null,
  now = Date.now(),
} = {}) {
  const stateDir = path.join(String(dataDir || ""), "state");
  const target = path.join(stateDir, "jobs.json");
  const key = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const result = { migrated: false, copied: [], failed: [], from: legacyDir || null, to: stateDir, reason: null };
  // A second instance keeps its files where its config is; there is nothing to move and nowhere to move it.
  if (layout === "flat") return { ...result, reason: "this instance keeps its state beside its own config file" };
  // A store the config points somewhere else is not this migration's business: copying into a directory
  // the panel will not read would leave two stores and no way to tell which one is live.
  if (stateFile && key(stateFile) !== key(target)) {
    return { ...result, reason: "the job store is configured outside the data directory" };
  }
  if (existsSync(target)) return { ...result, reason: "the data directory already holds a job store" };
  if (!legacyDir || !existsSync(path.join(legacyDir, "jobs.json"))) return { ...result, reason: "no job store beside the checkout" };
  mkdirSync(stateDir, { recursive: true });
  const copy = (src, dst, label, recursive = false) => {
    if (!existsSync(src)) return;
    try {
      mkdirSync(path.dirname(dst), { recursive: true });
      cpSync(src, dst, { recursive });
      result.copied.push(label);
    } catch (e) {
      result.failed.push(label);
      onLog(`state-migrated: could not copy ${label} from ${legacyDir}: ${String((e && e.message) || e)}`);
    }
  };
  // The store goes last: it is the file whose presence stops the migration running again.
  // THE THREE CACHES ROW 1459 MOVED GO STRAIGHT TO THE CACHE ROOT when the caller names one: the panel opens them there
  // now, so a copy into `state/` would be a file nothing reads and the first boot after a checkout upgrade would re-probe
  // the fleet anyway. Every other name follows the job store into `state/`.
  const cacheTarget = cacheDir ? String(cacheDir) : null;
  const destOf = (name) => (cacheTarget && CACHE_FILE_NAMES.includes(name) ? path.join(cacheTarget, name) : path.join(stateDir, name));
  for (const name of files.filter((n) => n !== "jobs.json")) copy(path.join(legacyDir, name), destOf(name), name);
  for (const name of dirs) {
    if (!existsSync(path.join(stateDir, name))) copy(path.join(legacyDir, name), path.join(stateDir, name), `${name}/`, true);
  }
  // Attachments are state too, and their paths are recorded in the job store that is about to move. An EMPTY
  // attachments folder counts as absent: ensureDirs made it a moment ago, and skipping it would leave every pasted
  // file behind in the checkout.
  const attDst = path.join(String(dataDir), "attachments");
  if (!existsSync(attDst) || !readdirSync(attDst).length) copy(path.join(legacyDir, "attachments"), attDst, "attachments/", true);
  copy(path.join(legacyDir, "jobs.json"), target, "jobs.json");
  if (!result.copied.includes("jobs.json")) return { ...result, reason: "the job store could not be copied" };
  result.migrated = true;
  const entry = { at: new Date(now).toISOString(), from: legacyDir, to: stateDir, copied: result.copied, failed: result.failed };
  result.journal = appendMigrationJournal(stateDir, entry);
  onLog(`state-migrated: copied ${result.copied.length} file(s) from ${legacyDir} to ${stateDir} — the originals were left untouched`);
  return result;
}

export function readMigrationJournal(stateDir) {
  try {
    const doc = JSON.parse(readFileSync(path.join(String(stateDir || ""), MIGRATION_JOURNAL), "utf8"));
    return Array.isArray(doc && doc.entries) ? doc.entries : [];
  } catch {
    return [];
  }
}

// A journal that cannot be written must not fail the boot: the copy already happened and the console line says so.
export function appendMigrationJournal(stateDir, entry) {
  try {
    const entries = [...readMigrationJournal(stateDir), entry];
    writeFileSync(path.join(stateDir, MIGRATION_JOURNAL), `${JSON.stringify({ version: 1, entries }, null, 2)}\n`, "utf8");
    return entry;
  } catch {
    return null;
  }
}

// ---- the three caches row 1459 moved out of state/ -------------------------------------------
// `projects.json`, `tiers.json` and `model-prices.json` are regenerable caches that sat in `state/` beside the job store,
// the queues and the ledgers - files a sweep, a rebuild or a reader's clean could take, and files the cache root's size
// prune could not name because they were not in it. They resolve into the cache root now (`statePaths` above). An
// install that ran before the move still has its copies in `state/`, so the first boot ADOPTS them: COPY, never move and
// never delete, for the same three reasons the checkout migration copies (`migrateState` above) - a downgrade, a second
// build and a tool that still reads the old path must all find the file they always read, and a reader must not lose its
// tiers on the first boot after the change and pay a re-probe of the whole fleet instead.
//
// The adoption is recorded ONCE per state directory in that directory's `migrations.json` (`kind: "cache-files"`). Without
// the record a cache file the size prune later removed would be resurrected from a stale state copy on the next boot;
// with it, a pruned cache is a cache the panel REBUILDS from a fresh read, which is what a cache is for.
//
// A path the config named is the reader's decision and is never copied over: `statePaths` still honours `projectsCacheFile`,
// `tiersFile` and `modelPricingFile`, so the comparison below is between the resolved path and the cache root's own.
export function adoptCacheFiles(paths = {}, { now = Date.now(), onLog = () => {}, journal = true } = {}) {
  const stateDir = String((paths && paths.stateDir) || "");
  const cacheDir = String((paths && paths.cacheDir) || "");
  const result = { adopted: [], failed: [], from: stateDir, to: cacheDir, reason: null };
  if (!stateDir || !cacheDir) return { ...result, reason: "this panel has no state directory or no cache root" };
  if (pathKey(stateDir) === pathKey(cacheDir)) return { ...result, reason: "the cache root is the state directory" };
  if (journal && readMigrationJournal(stateDir).some((entry) => entry && entry.kind === CACHE_ADOPT_KIND)) {
    return { ...result, reason: "this state directory has already adopted its cache files" };
  }
  for (const name of CACHE_FILE_NAMES) {
    const key = CACHE_FILE_KEYS[name];
    const target = path.join(cacheDir, name);
    if (paths[key] && pathKey(paths[key]) !== pathKey(target)) continue;
    if (existsSync(target)) continue;
    const legacy = path.join(stateDir, name);
    if (!existsSync(legacy)) continue;
    try {
      mkdirSync(cacheDir, { recursive: true });
      cpSync(legacy, target);
      result.adopted.push(name);
    } catch (e) {
      result.failed.push(name);
      onLog(`cache-adopted: could not copy ${name} from ${stateDir}: ${String((e && e.message) || e)}`);
    }
  }
  if (!result.adopted.length) {
    return { ...result, reason: result.failed.length ? "no cache file the state directory holds could be copied" : "the state directory holds no cache file to adopt" };
  }
  const entry = { at: new Date(now).toISOString(), kind: CACHE_ADOPT_KIND, from: stateDir, to: cacheDir, copied: result.adopted, failed: result.failed };
  result.journal = appendMigrationJournal(stateDir, entry);
  onLog(`cache-adopted: ${result.adopted.join(", ")} copied from ${stateDir} into ${cacheDir} - the originals were left where they were`);
  return result;
}

// ---- the scratch directory ------------------------------------------------------------------
// Is `child` inside `dir` (or the directory itself)? Both are reduced to the panel's one path key
// first: separators to `/`, no trailing slash, lower case, because Windows compares paths that way.
export const pathKey = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

export function insideDir(child, dir) {
  const c = pathKey(child);
  const d = pathKey(dir);
  if (!c || !d) return false;
  return c === d || c.startsWith(`${d}/`);
}

// The line every spawn prompt carries. It is deliberately two facts and no lecture: where throwaway
// files go, and the one habit it replaces — cutting a worktree to look at another branch, which leaves
// a branch, a directory and a row on the board behind every comparison.
export function scratchLine(scratchDir, tag = null) {
  const base = String(scratchDir || "").replace(/\\/g, "/").replace(/\/+$/, "");
  if (!base) return "";
  const where = tag ? `${base}/${String(tag).replace(/^\/+|\/+$/g, "")}` : base;
  return `SCRATCH: put any throwaway or comparison files under ${where} — never create a git worktree to compare or export a branch, use \`git archive\` or \`git show\` instead. The panel removes this folder when the run settles, so nothing you mean to keep belongs in it, and never write a key, a token or a password to a file there: pass a credential from the environment (\`-H "Authorization: Bearer $KEY"\`) or on stdin (\`curl --config -\`), never in a file a later run inherits.`;
}

// A superset of every status a card can be live in: the job store's own (`running`, `starting`, `waiting` — the
// last is a run parked on an approval or a question) and the gateway's spellings the page also treats as live.
// test/paths.test.js pins it against lib/jobs.js's LIVE_JOB_STATUS so a status added there cannot slip past a clean.
export const LIVE_STATUSES = new Set(["running", "starting", "waiting", "waiting_for_approval", "queued"]);

// Why this directory must not be emptied, or null when it may. A clean deletes everything under it and cannot be
// undone, so the checks are about what the path IS, not about whether the reader meant it: a drive root, the home
// folder or any folder above it, and anything that holds the panel's own state, its checkout, a project or a scan
// root. `keep` is that second list, passed by the caller because only the server knows the projects.
export function scratchProblem({ scratchDir, home = os.homedir(), dataDir = null, keep = [] } = {}) {
  if (!scratchDir) return "this panel has no scratch directory configured";
  const dir = path.resolve(String(scratchDir));
  if (path.parse(dir).root === dir) return `${dir} is a drive root`;
  if (insideDir(home, dir)) return `${dir} is, or contains, your home folder`;
  if (dataDir && insideDir(dataDir, dir)) return `${dir} is, or contains, the panel's data directory (${dataDir})`;
  for (const held of keep) {
    if (held && insideDir(path.resolve(String(held)), dir)) return `${dir} is, or contains, ${path.resolve(String(held))}`;
  }
  return null;
}

// The live runs that hold a scratch folder: its cwd is under scratch (its files are open, and on Windows the delete
// would half-fail and leave a folder neither the reader nor the run can use) OR the folder the spawn prompt named for
// it — `<scratch>/<job id>` — exists, because that is where it was told to write and a clean would delete files from
// under it. Exported so the Settings maintenance surface's BOUNDED cleaner can ask the same question without going
// through `cleanScratch`, which empties everything and has no per-call cap.
export function scratchHolders({ scratchDir, jobs = [] } = {}) {
  const dir = String(scratchDir || "");
  return (Array.isArray(jobs) ? jobs : []).filter((j) => {
    if (!j || !LIVE_STATUSES.has(String(j.status || ""))) return false;
    if ([j.cwd, j.ownerPath, j.worktreePath].some((p) => insideDir(p, dir))) return true;
    return Boolean(j.id) && existsSync(path.join(dir, String(j.id)));
  });
}

// ONE RUN'S OWN FOLDER, AND THE MOMENT IT ENDS (queue row 1453). The spawn prompt tells every run to keep its
// throwaway files in `<scratchDir>/<job id>`; nothing told anyone when that folder goes away, so 1,277 of them had
// accumulated here (89 GB, 1.5 million files) and 49 held a credit-card-shaped leftover in a file whose whole content
// was an `Authorization: Bearer` header. The split this module now makes is by LIFETIME: a run's folder lives exactly
// as long as the run, and the caches that must outlive it live in the cache root (CACHE_DIR_NAME above).
//
// The guards are the ones a deletion needs, and they are the same ones a press uses:
//   - the scratch directory must be the panel's OWN folder: it carries SCRATCH_MARKER, or it IS `<tmpdir>/wag`. A
//     reader's `scratchDir` pointing at some other folder is not swept by the settle at all, because a folder named
//     after a job id there could be somebody's real directory;
//   - the target must be strictly inside it and named after THIS run's id;
//   - no live run may still hold the folder (a resumed thread under the same id); the caller passes the store's jobs.
// A refused or failed removal is reported, never retried in a loop here: the bounded press in lib/maintenance.js is
// what carries on, and it names what it could not remove.
export function scratchRunDir(scratchDir, id = null) {
  const dir = String(scratchDir || "");
  const name = String(id || "").trim();
  if (!dir || !name) return null;
  const target = path.join(dir, name);
  if (pathKey(target) === pathKey(dir) || !insideDir(target, dir)) return null;
  return target;
}

/** Is this folder the panel's own scratch directory (so a run folder inside it may be swept)? */
export function isOwnScratchFolder(dir, { tmpdir = os.tmpdir() } = {}) {
  if (!dir) return false;
  try {
    if (existsSync(path.join(dir, SCRATCH_MARKER))) return true;
  } catch {
    /* unreadable is not own */
  }
  return tmpdir ? pathKey(dir) === pathKey(path.join(tmpdir, SCRATCH_DIR_NAME)) : false;
}

export async function sweepRunScratch({ scratchDir, id = null, jobs = [], tmpdir = os.tmpdir(), log = () => {} } = {}) {
  const dir = String(scratchDir || "");
  const target = scratchRunDir(dir, id);
  if (!target) return { ok: false, removed: false, reason: "no scratch folder or run id to sweep" };
  if (!isOwnScratchFolder(dir, { tmpdir })) {
    return { ok: false, removed: false, reason: `${dir} is not the panel's own scratch folder` };
  }
  let st;
  try {
    st = await stat(target);
  } catch {
    return { ok: true, removed: false, reason: "the run left no folder" };
  }
  if (!st.isDirectory()) return { ok: true, removed: false, reason: "the run's name is a file, not a folder" };
  const holders = scratchHolders({ scratchDir: dir, jobs });
  if (holders.length) {
    return { ok: false, removed: false, reason: `a live run still holds it (${holders.map((j) => j.id || j.thread || "?").join(", ")})` };
  }
  try {
    await rm(target, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 });
  } catch (e) {
    const reason = `the folder could not be removed: ${String((e && e.message) || e)}`;
    log(`scratch: run ${id}: ${reason}`);
    return { ok: false, removed: false, reason };
  }
  log(`scratch: run ${id} settled - its folder ${target.replace(/\\/g, "/")} removed`);
  return { ok: true, removed: true };
}

// Empty the scratch directory, unless it is not safe to or a live run is using it. A run holds it when its cwd is
// under scratch (its files are open, and on Windows the delete would half-fail and leave a folder neither the reader
// nor the run can use) OR when the folder the spawn prompt named for it — `<scratch>/<job id>` — exists, because that
// is where it was told to write and a clean would delete files from under it. The refusal comes first and it names
// the runs. Async on purpose: this runs inside the server's one event loop, and a scratch folder holding a copied
// checkout is thousands of files to remove.
export async function cleanScratch({
  scratchDir,
  jobs = [],
  now = Date.now(),
  dataDir = null,
  keep = [],
  home = os.homedir(),
  requireMarker = true,
} = {}) {
  const dir = String(scratchDir || "");
  const refuse = (error, extra = {}) => ({ ok: false, refused: true, error, ...extra });
  if (!dir) return refuse("this panel has no scratch directory configured");
  const problem = scratchProblem({ scratchDir: dir, home, dataDir, keep });
  if (problem) return refuse(`scratch will not be cleaned: ${problem}`);
  if (!existsSync(dir)) return { ok: true, refused: false, freedBytes: 0, removedFiles: 0, removedDirs: 0, leftBehind: 0, at: new Date(now).toISOString() };
  if (requireMarker && !existsSync(path.join(dir, SCRATCH_MARKER))) {
    return refuse(
      `scratch will not be cleaned: ${dir} was not made by the panel (no ${SCRATCH_MARKER} file inside it), and the panel does not delete in a folder it did not make — add an empty file named ${SCRATCH_MARKER} to it if it really is yours to empty`,
    );
  }
  const holders = scratchHolders({ scratchDir: dir, jobs });
  if (holders.length) {
    const named = holders.map((j) => `${j.id || j.thread || "?"}${j.cwd ? ` in ${String(j.cwd).replace(/\\/g, "/")}` : ""}`);
    return refuse(
      `scratch is in use: ${holders.length === 1 ? "a live run is working" : `${holders.length} live runs are working`} in or writing to it (${named.join(" · ")}) — stop ${holders.length === 1 ? "it" : "them"} first, or clean it by hand`,
      { holders: holders.map((j) => ({ id: j.id || null, thread: j.thread || null, cwd: j.cwd || j.ownerPath || j.worktreePath || null })) },
    );
  }
  const before = await walkSize(dir);
  const failed = [];
  let entries = [];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (e) {
    return { ok: false, refused: false, error: `could not read ${dir}: ${String((e && e.message) || e)}` };
  }
  for (const entry of entries) {
    if (entry.name === SCRATCH_MARKER) continue;
    try {
      await rm(path.join(dir, entry.name), { recursive: true, force: true, maxRetries: 2, retryDelay: 50 });
    } catch {
      failed.push(entry.name);
    }
  }
  const after = await walkSize(dir);
  return {
    ok: true,
    refused: false,
    freedBytes: Math.max(0, before.bytes - after.bytes),
    removedFiles: Math.max(0, before.files - after.files),
    removedDirs: Math.max(0, before.dirs - after.dirs),
    leftBehind: failed.length,
    failed,
    at: new Date(now).toISOString(),
  };
}

// A short human size for the page and the log line: 0 B, 964 B, 12.4 KB, 3.1 MB, 1.2 GB.
export function humanBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  const shown = i === 0 ? Math.round(v) : Math.round(v * 10) / 10;
  return `${shown} ${units[i]}`;
}
