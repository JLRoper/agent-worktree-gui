// Row 1340: a projects read taken just after boot answered the `projects.json` a PREVIOUS process wrote, so it could
// name a project the store no longer had and miss one the store carried. lib/projects.js `answer()` now makes the
// boot window answer the STORE, and the first discovery pass of this process closes the window.
//
// The cache file here is written BY HAND. That is the point: it is the file an earlier process leaves behind, and
// each test decides what it claims. The store and the registry are real, and the repos are real git repositories in a
// throwaway scan root, so a discovery pass is a real pass over real folders.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ProjectRegistry, projectsOf } from "../lib/projects.js";
import { Store } from "../lib/store.js";
import { git, readSource, slash } from "../tools/panel-testkit.mjs";

const root = mkdtempSync(path.join(os.tmpdir(), "wag-projects-boot-"));
const scanRoot = slash(path.join(root, "repos"));
const stateDir = path.join(root, "state");
mkdirSync(scanRoot, { recursive: true });
mkdirSync(stateDir, { recursive: true });
const cacheFile = path.join(stateDir, "projects.json");

after(() => rmSync(root, { recursive: true, force: true }));

function makeRepo(name) {
  const dir = path.join(scanRoot, name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(path.join(dir, "README.md"), `# ${name}\n`, "utf8");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "first");
  return slash(dir);
}

const alpha = makeRepo("alpha");

// What a previous process left in projects.json: a project called "ghost" that is not on disk any more. Nothing
// creates it, and every test below asserts it is NOT what a read answers.
const ghost = { name: "ghost", path: slash(path.join(scanRoot, "ghost")), mainBranch: "main", activityAt: null };
const writeCache = (projects) =>
  writeFileSync(cacheFile, JSON.stringify({ savedAt: new Date().toISOString(), projects }, null, 0), "utf8");

const config = () => ({ scanRoots: [scanRoot], projects: [] });
const names = (registry) => projectsOf(registry).map((p) => p.name).sort();

test("a read in the boot window answers the store, never the cached file", () => {
  writeCache([ghost]);
  const store = new Store();
  // What boot seeds from the tree cache: the panel's own record, and NOT the project the file names.
  store.ensureProject({ name: "alpha", path: alpha, mainBranch: "main" });
  const registry = new ProjectRegistry({ getConfig: config, store, cacheFile, onLog: () => {} });

  assert.deepEqual(registry.list.map((p) => p.name), ["ghost"], "the file WAS loaded - the bypass is a choice, not an empty cache");
  assert.equal(registry.bootWindow, true, "the window is open: this process has discovered nothing yet");
  assert.deepEqual(names(registry), ["alpha"], "the answer is the store's own list");
  assert.equal(registry.projectsSource, "store", "and it says so, so a later reader is not guessing");
  assert.equal(registry.projects[0], store.projects.get("alpha"), "the record handed out is the store's own object");
  assert.deepEqual(names(registry), ["alpha"], "a second read does not drift back to the file");
  assert.ok(registry.bootReads >= 2, "the window counts the reads it answered from the store");
});

test("an empty store falls back to the cache, and the answer says cache", () => {
  writeCache([ghost]);
  const registry = new ProjectRegistry({ getConfig: config, store: new Store(), cacheFile, onLog: () => {} });
  assert.deepEqual(names(registry), ["ghost"], "nothing else can answer on a cold first boot");
  assert.equal(registry.projectsSource, "cache", "named as the cache rather than passed off as discovered");
  assert.equal(registry.bootWindow, true);
});

test("the first discovery pass closes the window, and the cache file follows it", async () => {
  writeCache([ghost]);
  const store = new Store();
  store.ensureProject({ name: "ghost", path: ghost.path, mainBranch: "main" });
  const registry = new ProjectRegistry({ getConfig: config, store, cacheFile, onLog: () => {} });
  assert.deepEqual(names(registry), ["ghost"], "the store agrees with the file before any pass runs");

  await registry.refresh();

  assert.equal(registry.bootWindow, false, "a pass of THIS process has answered");
  assert.equal(registry.projectsSource, "discovery");
  assert.deepEqual(names(registry), ["alpha"], "the project only the file named is gone from the answer");
  assert.equal(store.projects.has("ghost"), false, "and from the store the board draws");
  const saved = JSON.parse(readFileSync(cacheFile, "utf8"));
  assert.deepEqual(saved.projects.map((p) => p.name), ["alpha"], "the cache was refilled with the pass's answer");
});

test("a project added while the panel is up appears on the next discovery, with no restart", async () => {
  writeCache([ghost]);
  const store = new Store();
  const registry = new ProjectRegistry({ getConfig: config, store, cacheFile, onLog: () => {} });
  await registry.refresh();
  assert.deepEqual(names(registry), ["alpha"]);

  const beta = makeRepo("beta");
  assert.equal(git(beta, "rev-parse", "--abbrev-ref", "HEAD"), "main");
  assert.deepEqual(names(registry), ["alpha"], "a read never invents a project it has not seen");

  // This is what POST /api/project/new and /api/clone run: a pass started AFTER the repo exists.
  await registry.refresh({ after: true });
  assert.deepEqual(names(registry), ["alpha", "beta"], "the new project is on the board without a restart");
  assert.equal(registry.projectsSource, "discovery");
  const saved = JSON.parse(readFileSync(cacheFile, "utf8"));
  assert.deepEqual(saved.projects.map((p) => p.name).sort(), ["alpha", "beta"]);
});

test("both add-project routes ask for a pass that began AFTER the project existed", () => {
  // The registry can only answer a repo that exists if the pass WALKED after the repo did. A route that calls
  // `refresh()` joins whatever pass is in flight (lib/projects.js `refresh`), and during boot the first pass is
  // exactly such a pass: the repo being created is younger than it, so joining it is how a project added while the
  // panel is up waits for a restart that never comes. Both routes therefore take the same wait the reload and
  // scan-roots routes take, and this pins it where a later edit would otherwise drop it.
  const source = readSource("server.js");
  for (const route of ["/api/clone", "/api/project/new"]) {
    const start = source.indexOf(`route === "${route}"`);
    assert.ok(start > 0, `${route} is a route in server.js`);
    const next = source.indexOf("if (route ===", start + 10);
    const block = source.slice(start, next > 0 ? next : undefined);
    assert.match(block, /refresh\(\{ after: true \}\)/, `${route} must not join a discovery pass that began before its repo`);
  }
});
