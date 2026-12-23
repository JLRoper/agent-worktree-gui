// The panel's two directories, and everything derived from them.
//
// This is the proof for the half of the change a diff cannot carry: which path WINS when a config, an environment
// and a default all say something different; that every state file the panel owns lands under the data directory
// and none of them lands in the checkout; that an existing install's `logs/` is COPIED once and never moved; and
// that emptying the scratch directory refuses while a live run is standing in it.
//
// The spawn prompt is here too, because the promise "every spawn states the scratch path" is only worth anything if
// it is read off the request the gateway actually receives — so the last case runs one against a stub Runs API and
// reads the body's `input`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  adoptCacheFiles,
  CACHE_ADOPT_KIND,
  CACHE_FILE_KEYS,
  CACHE_FILE_NAMES,
  cleanScratch,
  dirSize,
  ensureDirs,
  expandHome,
  humanBytes,
  insideDir,
  LIVE_STATUSES,
  markScratch,
  measureSize,
  migrateState,
  MIGRATION_JOURNAL,
  readMigrationJournal,
  resolveConfigPath,
  resolveDirs,
  resolveLayout,
  SCRATCH_MARKER,
  scratchLine,
  scratchProblem,
  scratchRunDir,
  sizeOf,
  statePaths,
  sweepRunScratch,
  STATE_DIR_NAMES,
  STATE_FILE_NAMES,
  walkSize,
} from "../lib/paths.js";
import { Jobs, LIVE_JOB_STATUS } from "../lib/jobs.js";
import { SESSION_SPEND_FILE, SessionSpendStore } from "../lib/session-usage.js";
import { configureRepo } from "../tools/panel-testkit.mjs";

const tmp = () => mkdtempSync(path.join(os.tmpdir(), "wtgui-paths-"));

// ---- resolution ---------------------------------------------------------------------------------
test("both paths fall back to the OS defaults", () => {
  const home = path.join("C:", "Users", "someone");
  const scratchRoot = path.join("C:", "Users", "someone", "AppData", "Local", "Temp");
  const got = resolveDirs({ config: {}, env: {}, home, tmpdir: scratchRoot });
  assert.equal(got.dataDir, path.join(home, ".wag"));
  assert.equal(got.dataSource, "default");
  assert.equal(got.scratchDir, path.join(scratchRoot, "wag"));
  assert.equal(got.scratchSource, "default");
});

test("the environment overrides the default, and the config overrides the environment", () => {
  const home = path.join("C:", "Users", "someone");
  const scratchRoot = path.join(home, "Temp");
  const env = { WAG_HOME: "D:/panel-data", WAG_SCRATCH: "D:/panel-scratch" };

  const fromEnv = resolveDirs({ config: {}, env, home, tmpdir: scratchRoot });
  assert.deepEqual([fromEnv.dataDir, fromEnv.dataSource], [path.resolve("D:/panel-data"), "env"]);
  assert.deepEqual([fromEnv.scratchDir, fromEnv.scratchSource], [path.resolve("D:/panel-scratch"), "env"]);

  const fromConfig = resolveDirs({
    config: { dataDir: "E:/explicit-data", scratchDir: "E:/explicit-scratch" },
    env,
    home,
    tmpdir: scratchRoot,
  });
  assert.deepEqual([fromConfig.dataDir, fromConfig.dataSource], [path.resolve("E:/explicit-data"), "config"]);
  assert.deepEqual([fromConfig.scratchDir, fromConfig.scratchSource], [path.resolve("E:/explicit-scratch"), "config"]);
});

test("each path resolves on its own — a config naming one does not move the other", () => {
  const home = path.join("C:", "Users", "someone");
  const got = resolveDirs({ config: { dataDir: "D:/only-data" }, env: { WAG_SCRATCH: "D:/only-scratch" }, home, tmpdir: home });
  assert.deepEqual([got.dataDir, got.dataSource], [path.resolve("D:/only-data"), "config"]);
  assert.deepEqual([got.scratchDir, got.scratchSource], [path.resolve("D:/only-scratch"), "env"]);
});

test("a ~ path in the config or the environment is expanded, not resolved into a folder called ~", () => {
  const home = path.join(os.tmpdir(), "wtgui-fake-home");
  assert.equal(expandHome("~/wag", home), path.join(home, "wag"));
  assert.equal(expandHome("~", home), home);
  const got = resolveDirs({ config: {}, env: { WAG_HOME: "~/mine" }, home, tmpdir: home });
  assert.equal(got.dataDir, path.join(home, "mine"));
});

// ---- the cache root, and the per-run folder's lifetime (queue row 1453) ------------------------------------------
// Two lifetimes, and each one is a different question about a path: where does a cache that must SURVIVE live, and when
// does a run's own folder STOP existing. Both are answered by lib/paths.js so nothing else has to guess.
test("the cache root resolves like the state directory and never under the throwaway tmpdir", () => {
  const home = path.join("C:", "Users", "someone");
  const scratchRoot = path.join(home, "AppData", "Local", "Temp");
  const envCache = path.join(home, "cache-from-env");
  const configCache = path.join(home, "cache-from-config");

  const plain = resolveDirs({ config: {}, env: {}, home, tmpdir: scratchRoot });
  assert.equal(plain.cacheDir, path.join(home, ".wag", "cache"), "under the data directory, not under the OS temp dir");
  assert.equal(plain.cacheSource, "default");
  assert.equal(plain.cacheDir.startsWith(scratchRoot), false, "a disk cleaner can empty the temp folder; a warm start must survive it");

  const fromEnv = resolveDirs({ config: {}, env: { WAG_CACHE: envCache }, home, tmpdir: scratchRoot });
  assert.deepEqual([fromEnv.cacheDir, fromEnv.cacheSource], [path.resolve(envCache), "env"]);

  const fromConfig = resolveDirs({ config: { cacheDir: configCache }, env: { WAG_CACHE: envCache }, home, tmpdir: scratchRoot });
  assert.deepEqual([fromConfig.cacheDir, fromConfig.cacheSource], [path.resolve(configCache), "config"], "the config wins over the environment, as it does for dataDir");
});

test("a second instance keeps its cache inside its own folder, and statePaths derives the two warm-start files from it", () => {
  const cfgDir = path.join(os.tmpdir(), "wtgui-sandbox-config");
  const readersCache = path.join(cfgDir, "the-readers-cache");
  const got = resolveDirs({ config: {}, env: { WAG_CACHE: readersCache }, home: cfgDir, tmpdir: cfgDir, configSource: "PANEL_CONFIG", configDir: cfgDir });
  assert.equal(got.cacheDir, path.join(cfgDir, "logs", "cache"));
  assert.equal(got.cacheSource, "PANEL_CONFIG");

  const p = statePaths({ dataDir: got.dataDir, dataLayout: got.dataLayout, cacheDir: got.cacheDir });
  assert.equal(p.treeCacheFile, path.join(got.cacheDir, "tree-cache.json"));
  assert.equal(p.snapshotCacheFile, path.join(got.cacheDir, "snapshot-cache.json"));
  assert.notEqual(path.dirname(p.snapshotCacheFile), p.stateDir, "the snapshot is a cache, so it is NOT written beside the job store");
});

test("a settled run's folder is removed WITH whatever token file a worker left in it", async () => {
  const root = tmp();
  try {
    const scratch = path.join(root, "wag");
    mkdirSync(scratch, { recursive: true });
    writeFileSync(path.join(scratch, ".wag-scratch"), "", "utf8");
    const run = path.join(scratch, "ab12cd34");
    mkdirSync(path.join(run, "shots"), { recursive: true });
    // The finding this row was filed for, in the shape it was measured in: one line, a bearer header, no other content.
    writeFileSync(path.join(run, "curlrc.txt"), 'header = "Authorization: Bearer not-a-real-key"\n', "utf8");
    writeFileSync(path.join(run, "shots", "top.png"), "png", "utf8");

    const out = await sweepRunScratch({ scratchDir: scratch, id: "ab12cd34", jobs: [], tmpdir: root });
    assert.equal(out.ok, true);
    assert.equal(out.removed, true);
    assert.equal(existsSync(run), false, "the run's folder went with the run");
    assert.equal(existsSync(path.join(scratch, ".wag-scratch")), true, "the marker is the panel's, not the run's");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a folder a live run still holds, and a folder that is not the panel's own, are both left alone", async () => {
  const root = tmp();
  try {
    const scratch = path.join(root, "wag");
    mkdirSync(path.join(scratch, "b2"), { recursive: true });
    writeFileSync(path.join(scratch, ".wag-scratch"), "", "utf8");
    const held = await sweepRunScratch({
      scratchDir: scratch,
      id: "ab12cd34",
      jobs: [{ id: "ab12cd34", status: "running", cwd: path.join(scratch, "ab12cd34") }],
      tmpdir: root,
    });
    assert.equal(held.removed, false, "a live run's folder is never swept");

    // No marker and not the default folder: a run id is not a licence to delete somebody's directory.
    const elsewhere = path.join(root, "somebody-elses-folder");
    mkdirSync(path.join(elsewhere, "ab12cd34"), { recursive: true });
    const refused = await sweepRunScratch({ scratchDir: elsewhere, id: "ab12cd34", jobs: [], tmpdir: root });
    assert.equal(refused.removed, false);
    assert.match(refused.reason, /not the panel's own scratch folder/);
    assert.equal(existsSync(path.join(elsewhere, "ab12cd34")), true);

    // A name that would climb out of the scratch folder is not a run folder at all.
    assert.equal(scratchRunDir(scratch, ".."), null);
    assert.equal(scratchRunDir(scratch, ""), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the REAL settle removes the run's folder, so no run's files outlive it without a press", async () => {
  const root = tmp();
  try {
    const scratchDir = path.join(root, "wag");
    mkdirSync(scratchDir, { recursive: true });
    writeFileSync(path.join(scratchDir, ".wag-scratch"), "", "utf8");
    const run = path.join(scratchDir, "ab12cd34");
    mkdirSync(run, { recursive: true });
    writeFileSync(path.join(run, "curlrc.txt"), 'header = "Authorization: Bearer not-a-real-key"\n', "utf8");

    const lines = [];
    const jobs = new Jobs({
      config: { jobsFile: path.join(root, "state", "jobs.json"), scratchDir },
      onEvent: () => {},
      onLog: (line) => lines.push(String(line)),
    });
    // The card's own rendering and the tree measurement are other modules' business, and a bare card has none of the
    // fields they read. What this test is about is the SETTLE BODY: the sweep line sits inside it, on the real path.
    jobs.emit = () => {};
    jobs.finalise = () => {};
    jobs.sweepArtifacts = () => {};
    jobs.measureTree = () => {};
    const card = { id: "ab12cd34", status: "running", thread: "probe-thread", eventCount: 1, cwd: root };
    jobs.jobs.set(card.id, card);
    jobs.settle(card, "completed", {});
    await new Promise((resolve) => setTimeout(resolve, 800));

    assert.equal(card.status, "done", "the card settled");
    assert.equal(existsSync(run), false, "and the run's folder went with it, with no press");
    assert.ok(
      lines.some((line) => /scratch: run ab12cd34 settled - its folder .* removed/.test(line)),
      `the settle said what it removed: ${lines.filter((l) => l.startsWith("scratch:")).join(" | ")}`,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- a second instance must never resolve to the reader's board -----------------------------------
// This is the regression the first version of this change carried: 31 verify tools and every startPanel() test run a
// PANEL_CONFIG instance that names only its own store, and with the plain precedence they all resolved to ~/.wag —
// the live job store, the live naming ledger, the live log folder.
test("a PANEL_CONFIG instance with no dataDir keeps its own folder, flat, and ignores WAG_HOME and WAG_SCRATCH", () => {
  const home = path.join(os.tmpdir(), "wtgui-fake-home");
  const cfgDir = path.join(os.tmpdir(), "wtgui-sandbox-config");
  const env = { WAG_HOME: "D:/the-readers-board", WAG_SCRATCH: "D:/the-readers-scratch" };
  const got = resolveDirs({ config: {}, env, home, tmpdir: home, configSource: "PANEL_CONFIG", configDir: cfgDir });
  assert.equal(got.dataDir, path.join(cfgDir, "logs"), "where every sandbox has always kept its files");
  assert.equal(got.dataSource, "PANEL_CONFIG");
  assert.equal(got.dataLayout, "flat");
  assert.equal(got.scratchDir, path.join(cfgDir, "logs", "scratch"), "and its throwaway folder is its own, not <tmp>/wag shared with the live panel");
  assert.equal(got.scratchSource, "PANEL_CONFIG");

  const p = statePaths({ dataDir: got.dataDir, dataLayout: got.dataLayout });
  assert.equal(p.jobsFile, path.join(cfgDir, "logs", "jobs.json"), "no state/ folder inside the flat layout");
  assert.equal(p.todosFile, path.join(cfgDir, "logs", "todos.json"));
  assert.equal(p.logsDir, path.join(cfgDir, "logs"));
  assert.equal(p.attachmentsDir, path.join(cfgDir, "logs", "attachments"), "the same place the old code put pasted files");
});

test("naming dataDir in the config is how a second instance opts into the new layout", () => {
  const cfgDir = path.join(os.tmpdir(), "wtgui-sandbox-config");
  const got = resolveDirs({ config: { dataDir: "E:/own-data" }, env: { WAG_HOME: "D:/ignored" }, home: cfgDir, tmpdir: cfgDir, configSource: "PANEL_CONFIG", configDir: cfgDir });
  assert.deepEqual([got.dataDir, got.dataSource, got.dataLayout], [path.resolve("E:/own-data"), "config", "split"]);
  // Its scratch folder is still its own: a second instance never shares <tmp>/wag with the one the reader is using.
  assert.equal(got.scratchDir, path.join(path.resolve("E:/own-data"), "scratch"));
});

test("the default install is unchanged by all of that: no PANEL_CONFIG, the environment and then the defaults apply", () => {
  const home = path.join(os.tmpdir(), "wtgui-fake-home");
  const checkout = resolveDirs({ config: {}, env: { WAG_HOME: "D:/data" }, home, tmpdir: home, configSource: "checkout", configDir: path.join(home, "repo") });
  assert.deepEqual([checkout.dataDir, checkout.dataSource, checkout.dataLayout], [path.resolve("D:/data"), "env", "split"]);
  const plain = resolveDirs({ config: {}, env: {}, home, tmpdir: home, configSource: "checkout", configDir: path.join(home, "repo") });
  assert.deepEqual([plain.dataDir, plain.dataSource], [path.join(home, ".wag"), "default"]);
});

test("resolveLayout answers what a booted server will, from the config file alone (this is what the .cmd scripts ask)", () => {
  const root = tmp();
  try {
    const checkout = path.join(root, "checkout");
    const home = path.join(root, "home");
    mkdirSync(checkout, { recursive: true });
    mkdirSync(home, { recursive: true });
    // No config at all: the defaults.
    const bare = resolveLayout({ here: checkout, env: {}, home, tmpdir: root });
    assert.equal(bare.paths.logsDir, path.join(home, ".wag", "logs"));
    assert.equal(bare.configFile.source, "checkout");
    // A dataDir written in config.json wins over the environment — the case a launcher script cannot see from %WAG_HOME%.
    writeFileSync(path.join(checkout, "config.json"), JSON.stringify({ dataDir: path.join(root, "elsewhere") }));
    const named = resolveLayout({ here: checkout, env: { WAG_HOME: path.join(root, "ignored") }, home, tmpdir: root });
    assert.equal(named.paths.logsDir, path.join(root, "elsewhere", "logs"));
    assert.equal(named.dirs.dataSource, "config");
    // A BOM and a PANEL_CONFIG instance both resolve the way the server does.
    const sandbox = path.join(root, "sandbox");
    mkdirSync(sandbox, { recursive: true });
    writeFileSync(path.join(sandbox, "config.json"), `\uFEFF${JSON.stringify({ port: 1 })}`);
    const second = resolveLayout({ here: checkout, env: { PANEL_CONFIG: path.join(sandbox, "config.json"), WAG_HOME: path.join(root, "ignored") }, home, tmpdir: root });
    assert.equal(second.paths.logsDir, path.join(sandbox, "logs"));
    assert.equal(second.dirs.dataLayout, "flat");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- derivation ---------------------------------------------------------------------------------
test("every state file lands under the data directory", () => {
  const dataDir = path.join(os.tmpdir(), "wtgui-data-derivation");
  const p = statePaths({ dataDir });
  const stateDir = path.join(dataDir, "state");
  const expected = {
    jobsFile: "jobs.json",
    // The auth-hold book: a refused SSH key's per-project hold, its end and its failure count (queue row 1270).
    authHoldsFile: "auth-holds.json",
    assistantFile: "assistant.json",
    charterFile: "assistant-charter.md",
    todosFile: "todos.json",
    treeNamesFile: "tree-names.json",
    descriptionsFile: "descriptions.json",
    labelsFile: "labels.json",
    // The spend of every session on a card, kept per session id so a cleaned-up one still carries its figure
    // (queue row 1337: lib/jobs.js writes it, so lib/paths.js has to name it).
    sessionSpendFile: "session-spend.json",
    pushGuardFile: "push-guard.json",
    restartFile: "restart.json",
    gatewayRestartLog: "gateway-restart.log",
    threadModelsFile: "thread-models.json",
    threadContextFile: "thread-context.json",
    // The records main added while this module was waiting to land.
    locksFile: "locks.json",
    parentsFile: "parents.json",
    branchParentsFile: "branch-parents.json",
    hostsFile: "hosts.json",
    stewardQuestionsFile: "steward-questions.json",
  };
  for (const [key, name] of Object.entries(expected)) {
    assert.equal(p[key], path.join(stateDir, name), `${key} belongs in <dataDir>/state`);
  }
  // THE THREE CACHES ROW 1459 MOVED: projects.json, tiers.json and model-prices.json are regenerable, so they resolve
  // into the cache root rather than beside the job store, and the size prune can name one folder and reach them.
  const cacheDir = path.join(dataDir, "cache");
  const cached = { projectsCacheFile: "projects.json", tiersFile: "tiers.json", modelPricingFile: "model-prices.json" };
  for (const [key, name] of Object.entries(cached)) {
    assert.equal(p[key], path.join(cacheDir, name), `${key} is a cache and belongs in <dataDir>/cache`);
    assert.ok(CACHE_FILE_NAMES.includes(name), `${name} is on the list the adoption walks`);
    assert.equal(CACHE_FILE_KEYS[name], key, `${name} resolves through ${key}`);
    // Still on the migration list: an install that ran from a checkout has the file, and migrateState carries it to
    // the cache root when the caller names one.
    assert.ok(STATE_FILE_NAMES.includes(name), `${name} is still carried off the checkout by the migration`);
  }
  // A config that names one of them still wins, exactly as it does for every other path here.
  const named = statePaths({ dataDir, projectsCacheFile: "/elsewhere/projects.json" });
  assert.equal(named.projectsCacheFile, "/elsewhere/projects.json");
  assert.equal(named.tiersFile, path.join(cacheDir, "tiers.json"), "naming one cache file does not move the others");
  assert.equal(p.stewardDir, stateDir, "the steward's plans/ folder sits beside the store, as it did beside logs/jobs.json");
  assert.equal(p.attachmentsDir, path.join(dataDir, "attachments"));
  assert.equal(p.logsDir, path.join(dataDir, "logs"));
  // The list the migration copies and the files the panel resolves have to be the same list, or a state file is
  // silently left behind in the checkout by every install that upgrades.
  for (const name of Object.values(expected)) assert.ok(STATE_FILE_NAMES.includes(name), `${name} is on the migration list`);
  for (const name of ["assistant-cwd", "steward"]) assert.ok(STATE_DIR_NAMES.includes(name), `${name}/ is on the migration list`);
});

// ---- the three caches row 1459 moved: adopted once, copied and never moved -----------------------------------------
// `projects.json`, `tiers.json` and `model-prices.json` used to sit in `state/` beside the job store. They resolve into the
// cache root now, and an install that ran before the move still has them where they were: the first boot COPIES each into
// the cache root and leaves the original alone, so a downgrade, a second build or a tool reading the old path still finds
// its file and no reader loses its tiers on the first boot after the change.
test("an old cache file in state/ is adopted into the cache root on the first boot, and the original stays where it was", () => {
  const dataDir = tmp();
  try {
    const stateDir = path.join(dataDir, "state");
    mkdirSync(stateDir, { recursive: true });
    const written = {
      "projects.json": JSON.stringify({ savedAt: "2026-12-01T00:00:00.000Z", projects: [{ name: "old", path: path.join(dataDir, "old") }] }),
      "tiers.json": JSON.stringify({ version: 1, repos: { [path.join(dataDir, "old")]: { tier: "old", at: 1 } } }),
      "model-prices.json": JSON.stringify({ fetchedAt: "2026-12-01T00:00:00.000Z", models: { "a/b": { input: 1, output: 2 } } }),
    };
    for (const [name, text] of Object.entries(written)) writeFileSync(path.join(stateDir, name), text);
    const cacheDir = path.join(dataDir, "cache");

    const made = ensureDirs({ dataDir });

    assert.deepEqual(made.adopted.adopted.slice().sort(), CACHE_FILE_NAMES.slice().sort(), "all three were adopted");
    for (const name of CACHE_FILE_NAMES) {
      assert.equal(readFileSync(path.join(cacheDir, name), "utf8"), written[name], `${name} reached the cache root byte for byte`);
      assert.equal(readFileSync(path.join(stateDir, name), "utf8"), written[name], `${name} was copied, never moved`);
    }
    // One record per state directory: a cache file the size prune later removes is REBUILT on the next write, never
    // resurrected from a stale copy the state directory still holds.
    const entry = readMigrationJournal(stateDir).find((e) => e.kind === CACHE_ADOPT_KIND);
    assert.ok(entry, "the adoption is in the state directory's own journal");
    assert.equal(entry.to, cacheDir);
    rmSync(path.join(cacheDir, "tiers.json"), { force: true });
    const again = ensureDirs({ dataDir });
    assert.deepEqual(again.adopted.adopted, [], "the second boot adopts nothing");
    assert.equal(existsSync(path.join(cacheDir, "tiers.json")), false, "a pruned cache stays gone until something rebuilds it");
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("a fresh install adopts nothing, and a cache path the config names is never copied over", () => {
  const dataDir = tmp();
  try {
    const fresh = ensureDirs({ dataDir });
    assert.deepEqual([fresh.adopted.adopted.length, fresh.adopted.failed.length], [0, 0]);
    assert.equal(readMigrationJournal(path.join(dataDir, "state")).length, 0, "nothing was adopted, so nothing is journaled");

    // A config that names its own projects cache is the reader's decision: the state copy is not copied over it.
    const stateDir = path.join(dataDir, "state");
    writeFileSync(path.join(stateDir, "projects.json"), JSON.stringify({ projects: [] }));
    const named = path.join(dataDir, "mine", "projects.json");
    const got = ensureDirs({ dataDir, projectsCacheFile: named });
    assert.deepEqual(got.adopted.adopted, [], "a path the config names is not adopted");
    assert.equal(existsSync(named), false);
    // And the file the reader named is still what statePaths answers, while the other two keep the cache root.
    const p = statePaths({ dataDir, projectsCacheFile: named });
    assert.equal(p.projectsCacheFile, named);
    assert.equal(p.tiersFile, path.join(dataDir, "cache", "tiers.json"));
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

// ---- drift guards: how this change broke the first time main moved under it ----------------------------------------
// While this work waited to land, main grew six more `if (!cfg.xFile) cfg.xFile = path.join(path.dirname(cfg.jobsFile), ...)`
// defaults. Nothing noticed, because nothing looked: a panel that merged the two would have kept those six files in the
// checkout and reported a data directory that did not hold them. These two tests are the thing that looks.
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
function sourceFiles() {
  const out = [path.join(REPO, "server.js")];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(c|m)?js$/.test(entry) && !/\.test\.js$/.test(entry)) out.push(full);
    }
  };
  walk(path.join(REPO, "lib"));
  return out.filter((f) => path.basename(f) !== "paths.js");
}
const codeLines = (file) =>
  readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((text, i) => ({ text, n: i + 1 }))
    .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l.text));

test("every *File / *Dir / *Log config key the panel reads is derived by lib/paths.js, or is source rather than state", () => {
  const derived = new Set(Object.keys(statePaths({ dataDir: "X" })));
  // Read from config but not a state file: the scratch directory is resolved beside the data directory (resolveDirs), and
  // the two SEEDS ship with the code, next to server.js, by design (hosts.seed.json, pipeline-bundle.seed.json).
  const notState = new Set(["scratchDir", "hostsSeedFile", "pipelineBundleSeedFile", "dataDirSource", "scratchDirSource"]);
  const missing = new Map();
  for (const file of sourceFiles()) {
    for (const { text, n } of codeLines(file)) {
      for (const m of text.matchAll(/\b(?:config|cfg)\.(\w+(?:File|Dir|Log))\b/g)) {
        const key = m[1];
        if (derived.has(key) || notState.has(key)) continue;
        missing.set(key, `${path.relative(REPO, file)}:${n}`);
      }
    }
  }
  assert.deepEqual([...missing], [], "a config path nothing derives: add it to statePaths() and, if it is a file the panel writes, to STATE_FILE_NAMES");
});

// ---- what counts as a state path spelled the old way ---------------------------------------------------------------
// The only places the old spelling is allowed: the legacy folder the migration reads FROM, and the documented fallback
// of a lib that the server always overrides.
const STATE_PATH_ALLOWED = [
  /legacyDir:\s*path\.join\(CONFIG_DIR,\s*"logs"\)/,
  /const CONFIG_DIR\s*=\s*path\.dirname\(CONFIG_PATH\)/,
  /DEFAULT_HOSTS_FILE\s*=\s*"logs\/hosts\.json"/,
];
// git keeps its reflog INSIDE the repository metadata, at `<gitdir>/logs/refs/heads/<branch>`, and that file is git's
// own bookkeeping rather than a panel state path: nothing about it belongs to lib/paths.js. The scan reads that layout
// for what it is - `logs`, then `refs`, then one of git's ref namespaces - so a reflog read stops being reported as a
// state path. The exemption is the layout, not the variable in front of it, and it is deliberately narrow: a join to
// any other `logs` segment, or to `logs/refs` followed by a name git keeps no reflog for, is still an offender.
const GIT_REFLOG_JOIN = /path\.join\((?:[^()]|\([^()]*\))*["']logs["']\s*,\s*["']refs["']\s*,\s*["'](?:heads|remotes|tags)["']/;
// Why a line builds a state path from the checkout or from a literal logs/ folder, or null when it does not.
function statePathProblem(text) {
  if (STATE_PATH_ALLOWED.some((re) => re.test(text))) return null;
  if (GIT_REFLOG_JOIN.test(text)) return null;
  // `dirname(CONFIG_PATH)` and `"logs"` / `logs/` as a path segment are how a state file ended up in the repository.
  if (/path\.dirname\(CONFIG_PATH\)/.test(text) && !/legacyDir|configDir/.test(text)) return "dirname(CONFIG_PATH) names the checkout";
  if (/path\.join\([^)]*["']logs["']/.test(text)) return "a literal logs/ segment inside path.join";
  if (/["'`]logs[\\/]\w/.test(text) && !/^\s*(\/\/)/.test(text) && !/why:|\$\{/.test(text)) return "a literal logs/ path";
  return null;
}

test("no code builds a state path from the checkout or from a literal logs/ folder", () => {
  const offenders = [];
  for (const file of sourceFiles()) {
    for (const { text, n } of codeLines(file)) {
      if (statePathProblem(text)) offenders.push(`${path.relative(REPO, file)}:${n}  ${text.trim()}`);
    }
  }
  assert.deepEqual(offenders, [], "state paths are lib/paths.js's job");
});

test("the state-path scan reads git's reflog for what it is, and still fails a state path spelled with logs/", () => {
  // The case this row was red on: lib/worktrees.js stats the reflog mtime to notice a commit that moved the tree
  // without touching the index, and that file is git's, inside the repository metadata.
  assert.equal(
    statePathProblem('const logStat = branch ? statOrNull(path.join(commonDir, "logs", "refs", "heads", ...branch.split("/")), stat) : null;'),
    null,
    "git's reflog is not a panel state path",
  );
  assert.equal(statePathProblem('const remoteLog = path.join(gitdir, "logs", "refs", "remotes", "origin", "main");'), null, "nor is a remote's reflog");
  assert.equal(statePathProblem('const tagLog = path.join(dotGit, "logs", "refs", "tags", "v1.0.0");'), null, "nor a tag's reflog");
  // The rule the scan exists to enforce: a state path spelled from a literal logs/ folder, from the checkout, or from a
  // git directory it has no business naming, still fails. `logs/refs` is not a shield on its own.
  const offenders = {
    'const jobsFile = path.join(cfgDir, "logs", "jobs.json");': "a state file in a literal logs/ folder",
    'const dataFile = path.join(dataDir, "logs");': "the logs folder itself",
    'const hosts = "logs/hosts.json";': "a bare logs/ literal",
    'const store = path.join(commonDir, "logs", "refs", "jobs.json");': "logs/refs followed by a name git keeps no reflog for",
    'cfg.jobsFile = path.join(path.dirname(CONFIG_PATH), "jobs.json");': "the checkout itself",
  };
  for (const [text, why] of Object.entries(offenders)) assert.ok(statePathProblem(text), why);
  // ...and the whole-file guard cannot pass by reading nothing.
  assert.ok(sourceFiles().length > 0, "the scan has source files to read");
});

// ---- the spend store, named where it is written -------------------------------------------------
// Queue row 1337: lib/jobs.js built `session-spend.json` beside the job store while lib/paths.js derived no such key,
// so the file the retention sweep rewrote was a file the paths module could not name. The drift guard above is what
// found it; these two are what proves the two halves agree on ONE path, and that a reader holding only lib/paths.js
// still opens the file the sweep wrote. The store keeps the only record of a cleaned-up session's spend, so a
// disagreement between the two is not a wrong total: it is a total that silently empties.
test("the spend store the retention sweep writes is the file lib/paths.js derives", () => {
  const root = tmp();
  try {
    const jobsFile = path.join(root, "state", "jobs.json");
    const derived = statePaths({ jobsFile });
    assert.equal(derived.sessionSpendFile, path.join(root, "state", "session-spend.json"));
    assert.equal(path.basename(derived.sessionSpendFile), SESSION_SPEND_FILE, "the name the store itself carries");
    const jobs = new Jobs({ config: { jobsFile }, onEvent: () => {}, onLog: () => {} });
    assert.equal(jobs.sessionSpendFile, derived.sessionSpendFile, "the job store holds the derived path rather than a second spelling of it");
    // The sweep answers the file it worked on; that answer is the path the paths module names.
    assert.equal(jobs.sweepSessionSpend({ now: Date.now() }).file, derived.sessionSpendFile);
    // ...and the file a settled turn actually creates is that one, not a sibling nobody derives.
    jobs.sessionSpend.record({ assistant: "assistant-3", cardId: 1337, thread: "wtgui-row-1337", sessionId: "sess-1", usd: 0.25 });
    jobs.sessionSpend.flush();
    assert.ok(existsSync(derived.sessionSpendFile), `the store wrote ${derived.sessionSpendFile}`);
    // Two rules the derivation must not cost: a bare Jobs (a test, a tool) still names no file, so nothing there writes
    // the panel's own state folder; and an explicit key still wins, which is how a sandbox points at its own store.
    assert.equal(new Jobs({ config: {}, onEvent: () => {}, onLog: () => {} }).sessionSpendFile, null);
    assert.equal(statePaths({ jobsFile, sessionSpendFile: path.join(root, "elsewhere", "spend.json") }).sessionSpendFile, path.join(root, "elsewhere", "spend.json"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a store loaded through the derived path reads what the sweep wrote", () => {
  const root = tmp();
  try {
    const jobsFile = path.join(root, "state", "jobs.json");
    const jobs = new Jobs({ config: { jobsFile }, onEvent: () => {}, onLog: () => {} });
    jobs.sessionSpend.record({ assistant: "assistant-3", cardId: 1337, thread: "wtgui-row-1337", sessionId: "sess-1", usd: 0.25 });
    jobs.sessionSpend.flush();
    // The sweep is the thing that rewrites the file, so it runs between the write and the read. A recent entry whose
    // card is closed is kept, so this pass changes nothing and the read below is of what the writer left.
    const swept = jobs.sweepSessionSpend({ now: Date.now() });
    assert.deepEqual([swept.in, swept.dropped], [1, 0]);
    // A reader that knows only lib/paths.js: no Jobs, no config, no second spelling of the file name.
    const reader = new SessionSpendStore({ file: statePaths({ jobsFile }).sessionSpendFile, flushMs: 0 });
    const got = [...reader.snapshot().values()];
    assert.equal(got.length, 1, "the sweep's file is the file the paths module named");
    assert.equal(got[0].sessionId, "sess-1");
    assert.equal(got[0].cardId, "assistant-3:1337");
    assert.equal(got[0].usd, 0.25);
    reader.dispose();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("no derived path is inside the checkout it was resolved from", () => {
  const dataDir = path.join(os.tmpdir(), "wtgui-not-in-checkout");
  const p = statePaths({ dataDir });
  for (const [key, value] of Object.entries(p)) {
    assert.ok(String(value).startsWith(dataDir), `${key} (${value}) starts with the data directory`);
  }
});

test("an explicit dataDir moves everything with it, and an explicit jobsFile keeps its siblings beside it", () => {
  const dataDir = path.join(os.tmpdir(), "wtgui-explicit-data");
  const p = statePaths({ dataDir, jobsFile: path.join(dataDir, "elsewhere", "store.json") });
  assert.equal(p.jobsFile, path.join(dataDir, "elsewhere", "store.json"));
  // The documented sandbox behaviour: a config that names one store keeps the rest of its state beside it.
  assert.equal(p.assistantFile, path.join(dataDir, "elsewhere", "assistant.json"));
  assert.equal(p.restartFile, path.join(dataDir, "elsewhere", "restart.json"));
  assert.equal(p.attachmentsDir, path.join(dataDir, "attachments"));
});

test("ensureDirs creates both directories and the folders inside the data one, and marks the scratch folder it made", () => {
  const root = tmp();
  try {
    const dataDir = path.join(root, "data");
    const scratchDir = path.join(root, "scratch");
    const out = ensureDirs({ dataDir, scratchDir });
    assert.deepEqual([out.dataDir, out.scratchDir], [dataDir, scratchDir]);
    for (const dir of [dataDir, scratchDir, path.join(dataDir, "state"), path.join(dataDir, "attachments"), path.join(dataDir, "logs")]) {
      assert.ok(existsSync(dir), `${dir} exists`);
    }
    assert.ok(existsSync(path.join(scratchDir, SCRATCH_MARKER)), "a scratch folder the panel made carries the marker Clean scratch looks for");
    assert.equal(out.marked, true);
    // Idempotent: a second boot (or a second panel on one data directory) is a no-op, not an error.
    assert.deepEqual(ensureDirs({ dataDir, scratchDir }).made, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a scratch folder that already holds somebody's files is never marked, so it can never be cleaned", () => {
  const root = tmp();
  try {
    const theirs = path.join(root, "documents");
    mkdirSync(theirs, { recursive: true });
    writeFileSync(path.join(theirs, "thesis.docx"), "precious");
    assert.equal(markScratch(theirs), false);
    assert.equal(existsSync(path.join(theirs, SCRATCH_MARKER)), false);
    // An empty folder the reader made for the purpose is adopted.
    const mine = path.join(root, "mine");
    mkdirSync(mine, { recursive: true });
    assert.equal(markScratch(mine), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("sizes: a read never waits on a walk, the walk is async and de-duplicated, and the marker is not counted", async () => {
  const root = tmp();
  try {
    mkdirSync(path.join(root, "nested"), { recursive: true });
    writeFileSync(path.join(root, "a.txt"), "12345");
    writeFileSync(path.join(root, "nested", "b.txt"), "123");
    writeFileSync(path.join(root, SCRATCH_MARKER), "marker");
    assert.deepEqual(dirSize(root), { bytes: 8, files: 2, dirs: 1 }, "the sync walk and ...");
    assert.deepEqual(await walkSize(root), { bytes: 8, files: 2, dirs: 1 }, "... the async walk agree, and neither counts the marker");

    // The first read of a directory nobody has measured answers at once with `at: 0` — it does not block on the walk.
    const cold = sizeOf(root, { ttlMs: 60_000 });
    assert.equal(cold.at, 0, "nothing measured yet, and the caller is told so");
    // Two concurrent measurements are one walk.
    const [one, two] = await Promise.all([measureSize(root), measureSize(root)]);
    assert.equal(one, two, "the second call joined the walk already running");
    assert.equal(one.bytes, 8);

    writeFileSync(path.join(root, "c.txt"), "1234567");
    assert.equal(sizeOf(root, { ttlMs: 60_000 }).bytes, 8, "inside the window the cached reading stands");
    assert.equal(sizeOf(root, { ttlMs: 60_000, fresh: true }).bytes, 15, "and `fresh` re-measures, exactly, now");
    assert.deepEqual([humanBytes(0), humanBytes(999), humanBytes(1024), humanBytes(1536), humanBytes(5 * 1024 * 1024)], ["0 B", "999 B", "1 KB", "1.5 KB", "5 MB"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- the config file's own two homes ------------------------------------------------------------
test("config.json is read from PANEL_CONFIG, else a moved copy in the data directory, else the checkout", () => {
  const root = tmp();
  try {
    const checkout = path.join(root, "checkout");
    const home = path.join(root, "home");
    mkdirSync(checkout, { recursive: true });
    mkdirSync(home, { recursive: true });

    const plain = resolveConfigPath({ here: checkout, env: {}, home });
    assert.deepEqual([plain.path, plain.source], [path.join(checkout, "config.json"), "checkout"]);

    // An install that moved its file: the copy in <dataDir> is the one that boots.
    mkdirSync(path.join(home, ".wag"), { recursive: true });
    writeFileSync(path.join(home, ".wag", "config.json"), "{}");
    const moved = resolveConfigPath({ here: checkout, env: {}, home });
    assert.deepEqual([moved.path, moved.source], [path.join(home, ".wag", "config.json"), "dataDir"]);

    const pinned = resolveConfigPath({ here: checkout, env: { PANEL_CONFIG: path.join(root, "sandbox.json") }, home });
    assert.deepEqual([pinned.path, pinned.source], [path.join(root, "sandbox.json"), "PANEL_CONFIG"]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- the one-time migration ---------------------------------------------------------------------
test("an existing install's logs/ is COPIED into the data directory, journaled, and left where it was", () => {
  const root = tmp();
  try {
    const checkout = path.join(root, "checkout");
    const dataDir = path.join(root, "data");
    const legacy = path.join(checkout, "logs");
    mkdirSync(path.join(legacy, "attachments"), { recursive: true });
    writeFileSync(path.join(legacy, "jobs.json"), JSON.stringify({ jobs: [{ id: "old-1" }] }));
    writeFileSync(path.join(legacy, "todos.json"), JSON.stringify({ lists: {} }));
    writeFileSync(path.join(legacy, "tree-names.json"), "{}");
    writeFileSync(path.join(legacy, "attachments", "shot.png"), "PNG");

    const journal = [];
    const out = migrateState({ dataDir, legacyDir: legacy, onLog: (line) => journal.push(line) });

    assert.equal(out.migrated, true);
    assert.deepEqual(out.copied.sort(), ["attachments/", "jobs.json", "todos.json", "tree-names.json"]);
    assert.equal(readFileSync(path.join(dataDir, "state", "jobs.json"), "utf8"), JSON.stringify({ jobs: [{ id: "old-1" }] }));
    assert.equal(readFileSync(path.join(dataDir, "attachments", "shot.png"), "utf8"), "PNG");
    // Never moved, never deleted: the originals are all still there.
    for (const name of ["jobs.json", "todos.json", "tree-names.json", path.join("attachments", "shot.png")]) {
      assert.ok(existsSync(path.join(legacy, name)), `${name} is still in the checkout`);
    }
    // The journal line names the count and where it came from — that is what explains a board that comes up full.
    const line = journal.join("\n");
    assert.match(line, /state-migrated/);
    assert.match(line, /copied 4 file\(s\)/);
    assert.ok(line.includes(legacy) && line.includes(path.join(dataDir, "state")), line);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the checkout migration puts the three cache files in the cache root, and every other name in state/", () => {
  const root = tmp();
  try {
    const legacy = path.join(root, "checkout", "logs");
    const dataDir = path.join(root, "data");
    const cacheDir = path.join(dataDir, "cache");
    mkdirSync(legacy, { recursive: true });
    writeFileSync(path.join(legacy, "jobs.json"), JSON.stringify({ jobs: [] }));
    writeFileSync(path.join(legacy, "todos.json"), "{}");
    writeFileSync(path.join(legacy, "tiers.json"), JSON.stringify({ version: 1, repos: {} }));
    writeFileSync(path.join(legacy, "projects.json"), JSON.stringify({ projects: [] }));
    writeFileSync(path.join(legacy, "model-prices.json"), JSON.stringify({ models: {} }));

    const out = migrateState({ dataDir, legacyDir: legacy, cacheDir });

    assert.equal(out.migrated, true);
    for (const name of CACHE_FILE_NAMES) {
      assert.ok(existsSync(path.join(cacheDir, name)), `${name} landed in the cache root, where the panel reads it`);
      assert.equal(existsSync(path.join(dataDir, "state", name)), false, `${name} is not left in state/ where nothing reads it`);
      assert.ok(existsSync(path.join(legacy, name)), `${name} is still in the checkout: copied, never moved`);
    }
    assert.ok(existsSync(path.join(dataDir, "state", "todos.json")), "everything else follows the job store into state/");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the migration runs once: a data directory that already holds a store is never overwritten", () => {
  const root = tmp();
  try {
    const legacy = path.join(root, "checkout", "logs");
    const dataDir = path.join(root, "data");
    mkdirSync(legacy, { recursive: true });
    writeFileSync(path.join(legacy, "jobs.json"), "first");
    const first = migrateState({ dataDir, legacyDir: legacy });
    assert.equal(first.migrated, true);

    // Something wrote since (the panel itself, all day). A second boot must not put the old file back.
    writeFileSync(path.join(dataDir, "state", "jobs.json"), "second");
    writeFileSync(path.join(legacy, "jobs.json"), "changed in the checkout");
    const again = migrateState({ dataDir, legacyDir: legacy });
    assert.equal(again.migrated, false);
    assert.match(again.reason, /already holds a job store/);
    assert.equal(readFileSync(path.join(dataDir, "state", "jobs.json"), "utf8"), "second");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a fresh install has nothing to migrate, and a store configured elsewhere is left alone", () => {
  const root = tmp();
  try {
    const empty = migrateState({ dataDir: path.join(root, "data"), legacyDir: path.join(root, "nothing-here") });
    assert.deepEqual([empty.migrated, empty.reason], [false, "no job store beside the checkout"]);

    const legacy = path.join(root, "checkout", "logs");
    mkdirSync(legacy, { recursive: true });
    writeFileSync(path.join(legacy, "jobs.json"), "{}");
    const elsewhere = migrateState({
      dataDir: path.join(root, "data"),
      stateFile: path.join(root, "sandbox", "jobs.json"),
      legacyDir: legacy,
    });
    assert.equal(elsewhere.migrated, false);
    assert.match(elsewhere.reason, /outside the data directory/);
    assert.equal(existsSync(path.join(root, "data", "state", "jobs.json")), false, "nothing was copied into a store this panel will not read");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the migration also lands the attachments when ensureDirs has already made an empty folder for them", () => {
  // The real boot order: server.js calls ensureDirs() BEFORE migrateState(), so `attachments/` exists and is empty by the
  // time the copy looks at it. The first version skipped any destination that existed, which left every pasted file —
  // whose absolute path is written into the job store that did move — behind in the checkout.
  const root = tmp();
  try {
    const legacy = path.join(root, "checkout", "logs");
    const dataDir = path.join(root, "data");
    mkdirSync(path.join(legacy, "attachments"), { recursive: true });
    mkdirSync(path.join(legacy, "assistant-cwd"), { recursive: true });
    writeFileSync(path.join(legacy, "jobs.json"), "{}");
    writeFileSync(path.join(legacy, "attachments", "shot.png"), "PNG");
    writeFileSync(path.join(legacy, "assistant-cwd", "AGENTS.md"), "notes");
    ensureDirs({ dataDir, scratchDir: path.join(root, "scratch") });
    assert.ok(existsSync(path.join(dataDir, "attachments")), "the precondition: the folder is already there");
    const out = migrateState({ dataDir, legacyDir: legacy });
    assert.equal(out.migrated, true);
    assert.equal(readFileSync(path.join(dataDir, "attachments", "shot.png"), "utf8"), "PNG");
    assert.equal(readFileSync(path.join(dataDir, "state", "assistant-cwd", "AGENTS.md"), "utf8"), "notes", "the assistant's own working folder moves with its scratchpad");
    assert.ok(out.copied.includes("attachments/") && out.copied.includes("assistant-cwd/"), out.copied.join(","));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the migration is journaled durably, and the journal survives a second boot that copies nothing", () => {
  const root = tmp();
  try {
    const legacy = path.join(root, "checkout", "logs");
    const dataDir = path.join(root, "data");
    mkdirSync(legacy, { recursive: true });
    writeFileSync(path.join(legacy, "jobs.json"), "{}");
    writeFileSync(path.join(legacy, "todos.json"), "{}");
    const at = Date.UTC(2026, 9, 27, 12, 0, 0);
    const first = migrateState({ dataDir, legacyDir: legacy, now: at });
    assert.equal(first.migrated, true);
    const entries = readMigrationJournal(path.join(dataDir, "state"));
    assert.equal(entries.length, 1);
    assert.deepEqual([entries[0].at, entries[0].from, entries[0].to], ["2026-10-27T12:00:00.000Z", legacy, path.join(dataDir, "state")]);
    assert.deepEqual(entries[0].copied.sort(), ["jobs.json", "todos.json"]);
    assert.ok(existsSync(path.join(dataDir, "state", MIGRATION_JOURNAL)));
    // The second boot copies nothing — and the answer to "where did this board come from" is still there.
    assert.equal(migrateState({ dataDir, legacyDir: legacy }).migrated, false);
    assert.equal(readMigrationJournal(path.join(dataDir, "state")).length, 1, "not a second entry for a boot that moved nothing");
    assert.deepEqual(readMigrationJournal(path.join(root, "never-migrated")), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the job store is copied last, so a migration that died half way is retried instead of mistaken for finished", () => {
  const root = tmp();
  try {
    const legacy = path.join(root, "checkout", "logs");
    const dataDir = path.join(root, "data");
    mkdirSync(path.join(legacy, "jobs.json"), { recursive: true });
    writeFileSync(path.join(legacy, "todos.json"), "{}");
    // jobs.json is a DIRECTORY here, which cpSync (non-recursive) refuses: the other files copy, the store does not.
    const lines = [];
    const broken = migrateState({ dataDir, legacyDir: legacy, onLog: (l) => lines.push(l) });
    assert.equal(broken.migrated, false);
    assert.match(broken.reason, /job store could not be copied/);
    assert.equal(existsSync(path.join(dataDir, "state", "jobs.json")), false, "no store in the data directory, so nothing says `done`");
    assert.ok(lines.some((l) => /could not copy jobs\.json/.test(l)), lines.join("\n"));
    // The next boot, with the store readable again, finishes the job.
    rmSync(path.join(legacy, "jobs.json"), { recursive: true });
    writeFileSync(path.join(legacy, "jobs.json"), "{}");
    const retried = migrateState({ dataDir, legacyDir: legacy });
    assert.equal(retried.migrated, true);
    assert.ok(existsSync(path.join(dataDir, "state", "jobs.json")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a second instance's flat layout has nothing to migrate, whatever sits in its logs folder", () => {
  const root = tmp();
  try {
    const own = path.join(root, "sandbox", "logs");
    mkdirSync(own, { recursive: true });
    writeFileSync(path.join(own, "jobs.json"), "{}");
    const out = migrateState({ dataDir: own, legacyDir: own, layout: "flat" });
    assert.equal(out.migrated, false);
    assert.match(out.reason, /beside its own config file/);
    assert.equal(existsSync(path.join(own, "state")), false, "no state/ folder was invented inside the sandbox's own folder");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- the scratch directory ----------------------------------------------------------------------
test("insideDir compares the way Windows does: separators, case and a trailing slash are not a difference", () => {
  const base = path.join("C:", "Temp", "wag");
  assert.equal(insideDir(path.join(base, "job-1", "a.txt"), base), true);
  assert.equal(insideDir(base, base), true);
  assert.equal(insideDir(`${base}${path.sep}`, base), true);
  assert.equal(insideDir(base.toUpperCase(), base), true);
  assert.equal(insideDir(path.join("C:", "Temp", "wag-other"), base), false, "a sibling whose name starts the same is not inside it");
  assert.equal(insideDir("", base), false);
});

test("cleaning the scratch directory frees the bytes, reports them, and leaves the folder and its marker", async () => {
  const root = tmp();
  try {
    const scratch = path.join(root, "wag");
    ensureDirs({ dataDir: path.join(root, "data"), scratchDir: scratch });
    mkdirSync(path.join(scratch, "job-1"), { recursive: true });
    writeFileSync(path.join(scratch, "job-1", "compare.diff"), "x".repeat(2048));
    writeFileSync(path.join(scratch, "notes.txt"), "1234");
    const out = await cleanScratch({ scratchDir: scratch, jobs: [], home: path.join(root, "home") });
    assert.equal(out.ok, true, out.error);
    assert.equal(out.freedBytes, 2052);
    assert.equal(out.removedFiles, 2);
    assert.equal(out.leftBehind, 0);
    assert.ok(existsSync(scratch), "the directory itself stays");
    assert.ok(existsSync(path.join(scratch, SCRATCH_MARKER)), "and so does its marker, or the next clean would refuse");
    assert.deepEqual(dirSize(scratch), { bytes: 0, files: 0, dirs: 0 });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a live run standing in the scratch directory refuses the whole clean, and names the run", async () => {
  const root = tmp();
  try {
    const scratch = path.join(root, "wag");
    ensureDirs({ dataDir: path.join(root, "data"), scratchDir: scratch });
    mkdirSync(path.join(scratch, "job-7"), { recursive: true });
    writeFileSync(path.join(scratch, "job-7", "busy.diff"), "x".repeat(64));
    const jobs = [
      { id: "job-7", status: "running", cwd: path.join(scratch, "job-7") },
      { id: "job-6", status: "done", cwd: path.join(scratch, "job-6") },
      { id: "job-5", status: "running", cwd: path.join(root, "elsewhere") },
    ];
    const out = await cleanScratch({ scratchDir: scratch, jobs, home: path.join(root, "home") });
    assert.equal(out.ok, false);
    assert.equal(out.refused, true);
    assert.match(out.error, /scratch is in use/);
    assert.match(out.error, /job-7/);
    assert.equal(out.holders.length, 1);
    assert.ok(existsSync(path.join(scratch, "job-7", "busy.diff")), "nothing was deleted");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a run parked on an approval holds the scratch directory too: `waiting` is a live status", async () => {
  const root = tmp();
  try {
    const scratch = path.join(root, "wag");
    ensureDirs({ dataDir: path.join(root, "data"), scratchDir: scratch });
    writeFileSync(path.join(scratch, "keep.txt"), "x");
    const out = await cleanScratch({
      scratchDir: scratch,
      jobs: [{ id: "job-w", status: "waiting", cwd: path.join(scratch, "job-w") }],
      home: path.join(root, "home"),
    });
    assert.equal(out.refused, true, "the first version of this check listed `waiting_for_approval` and `queued` and missed the status the store actually writes");
    assert.ok(existsSync(path.join(scratch, "keep.txt")));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("every status the job store treats as live is one a clean refuses over", () => {
  for (const status of LIVE_JOB_STATUS) assert.ok(LIVE_STATUSES.has(status), `${status} is live in lib/jobs.js and must hold the scratch directory`);
});

test("a live run whose cwd is elsewhere still holds the scratch folder it was told to write in", async () => {
  const root = tmp();
  try {
    const scratch = path.join(root, "wag");
    ensureDirs({ dataDir: path.join(root, "data"), scratchDir: scratch });
    // The spawn prompt names `<scratch>/<job id>`; the run works in its worktree, and writes its throwaway files there.
    mkdirSync(path.join(scratch, "job-9"), { recursive: true });
    writeFileSync(path.join(scratch, "job-9", "export.tar"), "x".repeat(32));
    const live = [{ id: "job-9", status: "running", cwd: path.join(root, "worktree") }];
    const refused = await cleanScratch({ scratchDir: scratch, jobs: live, home: path.join(root, "home") });
    assert.equal(refused.refused, true);
    assert.match(refused.error, /job-9/);
    assert.ok(existsSync(path.join(scratch, "job-9", "export.tar")));
    // The same run, finished: nothing holds the folder any more.
    const done = await cleanScratch({ scratchDir: scratch, jobs: [{ ...live[0], status: "done" }], home: path.join(root, "home") });
    assert.equal(done.ok, true);
    assert.equal(existsSync(path.join(scratch, "job-9")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a finished run in the scratch directory does not hold it", async () => {
  const root = tmp();
  try {
    const scratch = path.join(root, "wag");
    ensureDirs({ dataDir: path.join(root, "data"), scratchDir: scratch });
    writeFileSync(path.join(scratch, "old.txt"), "1234");
    const out = await cleanScratch({
      scratchDir: scratch,
      jobs: [{ id: "job-1", status: "done", cwd: path.join(scratch, "job-1") }],
      home: path.join(root, "home"),
    });
    assert.equal(out.ok, true);
    assert.equal(out.freedBytes, 4);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- Clean scratch is a recursive delete of a configured path: what it must refuse ---------------------------
test("a folder the panel did not make is refused: no marker, no delete", async () => {
  const root = tmp();
  try {
    const theirs = path.join(root, "documents");
    mkdirSync(theirs, { recursive: true });
    writeFileSync(path.join(theirs, "thesis.docx"), "precious");
    const out = await cleanScratch({ scratchDir: theirs, jobs: [], home: path.join(root, "home") });
    assert.equal(out.refused, true);
    assert.match(out.error, /was not made by the panel/);
    assert.match(out.error, new RegExp(SCRATCH_MARKER.replace(".", "\\.")));
    assert.equal(readFileSync(path.join(theirs, "thesis.docx"), "utf8"), "precious", "nothing was deleted");
    // The reader's own opt-in is one empty file.
    writeFileSync(path.join(theirs, SCRATCH_MARKER), "");
    const allowed = await cleanScratch({ scratchDir: theirs, jobs: [], home: path.join(root, "home") });
    assert.equal(allowed.ok, true);
    assert.equal(existsSync(path.join(theirs, "thesis.docx")), false, "once they have said so");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("scratchProblem refuses a drive root, the home folder and anything above it, and the panel's own state", () => {
  const root = tmp();
  try {
    const home = path.join(root, "users", "me");
    const dataDir = path.join(home, ".wag");
    const checkout = path.join(root, "projects", "agent-worktree-gui");
    const keep = [checkout, path.join(root, "projects")];
    mkdirSync(home, { recursive: true });
    // Each of these is a typo away from a scratchDir, and each would be a recursive delete of something that matters.
    assert.match(scratchProblem({ scratchDir: path.parse(root).root, home, dataDir, keep }), /drive root/);
    assert.match(scratchProblem({ scratchDir: home, home, dataDir, keep }), /home folder/);
    assert.match(scratchProblem({ scratchDir: path.join(root, "users"), home, dataDir, keep }), /home folder/, "an ancestor of home contains it");
    assert.match(scratchProblem({ scratchDir: dataDir, home: path.join(root, "elsewhere"), dataDir, keep }), /data directory/);
    assert.match(scratchProblem({ scratchDir: checkout, home, dataDir, keep }), /agent-worktree-gui/);
    assert.match(scratchProblem({ scratchDir: path.join(root, "projects"), home, dataDir, keep }), /projects/);
    assert.match(scratchProblem({ scratchDir: "", home, dataDir, keep }), /no scratch directory/);
    // ...and still allows the folders it exists for: the default under tmp, and a folder INSIDE the data directory
    // (the second-instance layout keeps its scratch there).
    assert.equal(scratchProblem({ scratchDir: path.join(root, "tmp", "wag"), home, dataDir, keep }), null);
    assert.equal(scratchProblem({ scratchDir: path.join(dataDir, "scratch"), home, dataDir, keep }), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("cleanScratch honours scratchProblem before it looks at a single file", async () => {
  const root = tmp();
  try {
    const home = path.join(root, "home");
    mkdirSync(home, { recursive: true });
    writeFileSync(path.join(home, "keep.txt"), "mine");
    writeFileSync(path.join(home, SCRATCH_MARKER), "");
    const out = await cleanScratch({ scratchDir: home, jobs: [], home });
    assert.equal(out.refused, true);
    assert.match(out.error, /home folder/, "even a marked folder is refused when it is the home folder");
    assert.equal(readFileSync(path.join(home, "keep.txt"), "utf8"), "mine");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the scratch line names the tag folder and forbids the comparison worktree", () => {
  const line = scratchLine("C:\\Users\\x\\AppData\\Local\\Temp\\wag", "ab12cd34");
  assert.ok(line.includes("C:/Users/x/AppData/Local/Temp/wag/ab12cd34"), line);
  assert.match(line, /never create a git worktree to compare or export a branch/);
  assert.match(line, /git archive/);
  assert.match(line, /git show/);
  // No tag is still a usable line, and no scratch directory is no line at all (a panel that has none says nothing
  // rather than telling an agent to write to "undefined").
  assert.ok(scratchLine("D:/scratch", null).includes("D:/scratch —"));
  assert.equal(scratchLine(""), "");
});

// ---- the prompt the gateway actually receives ---------------------------------------------------
test("every spawn prompt states the scratch path, and the card still shows only what the reader wrote", async () => {
  const bodies = [];
  const stub = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = String(req.url || "");
      if (url === "/v1/runs" && req.method === "POST") {
        bodies.push(JSON.parse(raw || "{}"));
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ run_id: `stub-${bodies.length}`, status: "running" }));
        return;
      }
      // The run ends at once: a live card keeps a hard-cap timer of up to an hour and a 15 s poller, and a test
      // that leaves them armed makes the runner wait for timers nobody is watching. Settling it is also the honest
      // thing to assert — the prompt was read off a real run through the real lifecycle.
      if (/^\/v1\/runs\/[^/]+\/events$/.test(url)) {
        res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "close" });
        res.write(`event: run.completed\ndata: ${JSON.stringify({ event: "run.completed", output: "compared", exit_code: 0 })}\n\n`);
        res.end();
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" }).end("{}");
    });
  });
  await new Promise((r) => stub.listen(0, "127.0.0.1", r));
  const root = tmp();
  try {
    const scratchDir = path.join(root, "wag");
    const work = path.join(root, "tree");
    mkdirSync(work, { recursive: true });
    // A run works in a git tree; `existing: true` is the spawn-in-a-tree path, so no worktree is cut for this one.
    execFileSync("git", ["-C", work, "init", "-q", "-b", "main"], { windowsHide: true });
    configureRepo(work);
    writeFileSync(path.join(work, "README.md"), "# probe\n");
    // A tree a worker may be spawned INTO has to be clean (lib/jobs.js treeFitnessRefusal): commit the one file this
    // fixture writes, or the guard refuses the spawn before any prompt exists and this test stops measuring prompts.
    execFileSync("git", ["-C", work, "add", "."], { windowsHide: true });
    execFileSync("git", ["-C", work, "commit", "-q", "-m", "the probe tree"], { windowsHide: true });
    const jobs = new Jobs({
      config: {
        jobsFile: path.join(root, "state", "jobs.json"),
        scratchDir,
        apiServer: { url: `http://127.0.0.1:${stub.address().port}` },
      },
      onEvent: () => {},
      onLog: () => {},
    });
    const summary = await jobs.create({ prompt: "compare the two branches", cwd: work, existing: true, ownerPath: work });
    assert.equal(bodies.length, 1);
    const input = String(bodies[0].input || "");
    assert.ok(input.includes("compare the two branches"), `the reader's own words are in the input: ${input.slice(0, 200)}`);
    assert.ok(input.includes(`SCRATCH: put any throwaway or comparison files under ${scratchDir.replace(/\\/g, "/")}/${summary.id} —`), input);
    assert.match(input, /never create a git worktree to compare or export a branch/);
    // The card keeps the reader's brief: the scratch line and the cwd sentence ride in the input only.
    assert.equal(summary.prompt, "compare the two branches");
    // …and the run settles, which is what clears the card's own timers.
    for (let i = 0; i < 80 && ["running", "starting"].includes(String(jobs.jobs.get(summary.id)?.status)); i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(jobs.jobs.get(summary.id)?.status, "done");
  } finally {
    // The POST keeps a pooled connection open, and a keep-alive socket outlives `close()` — the runner would then
    // wait for a test that has already finished.
    await new Promise((r) => {
      stub.closeAllConnections?.();
      stub.close(r);
    });
    rmSync(root, { recursive: true, force: true });
  }
});
