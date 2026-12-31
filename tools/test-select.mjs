// Which test files a changed path touches: the mapping `npm run test:changed` and `npm run test:module` both use.
//
// WHY IT IS ONE MODULE. Two commands answer the same question - "which tests does this file's change reach?" - and a
// second copy of the rule would drift from the first the moment one of them was edited. The selector is the answer;
// the two commands are how a turn asks it about a diff or about one file.
//
// THE THREE RULES, in the order they are applied. One pick per file: the first rule that reaches a test owns it,
// so a changed test that also writes its own name is reported as SELF, deliberately rather than by accident.
//
//   1. SELF. A changed path that is itself a test file is in the set. Neither of the other rules can see it: a test
//      rarely writes its own path, so the text rule finds nothing, and nothing imports a test, so the import rule has
//      nothing to walk. Before this rule existed a diff touching only `test/settle-wake.test.js` selected an empty
//      set, and `npm run test:changed` printed its "no test names or imports any of them" sentence and exited 0: a
//      green gate that never ran the test the diff changed (row 1339). A path the diff deletes is not a test file in
//      the tree any more, so it is not invented here.
//
//   2. TEXT. A test is in the set when its own text names a changed path: the repo-relative path (`lib/jobs.js`) or
//      its bare file name (`jobs.js`), at least six characters so a two-letter stem cannot match half the suite. This
//      is the original rule and it is kept as it was, because it is what every file-reader test already encodes: a
//      test that slices a file by its path, or imports it, names it.
//
//   3. IMPORTS. A test is also in the set when its import chain reaches a changed module, even though the test's own
//      text never names it: a test of a module that imports the changed one. This was added on evidence, not for
//      symmetry. The replay of the last ten merged landings on origin/main (`npm run test:changed --list` against
//      each landing's own tree, docs/reports/focused-testing-replay-2026-11-09.md) found the text rule caught every
//      DIRECT importer already - 0 missed in all ten, because a direct import spells the path out. What it missed was
//      second-order: `test/pipeline-bench.test.js` reaches lib/assistant.js through tools/bench-pipeline.mjs and is
//      named by neither; `test/agent-cleanup.test.js`, `test/verify-landed.test.js` and
//      `test/worktree-release.test.js` reach lib/jobs.js through lib/worktrees.js. Those are tests of the changed
//      module's dependents, and a change to the module can move them.
//
//      The cost is bounded by the import graph AND by two rules added for row 1349, because the graph alone is not
//      a bound: on this tree (731 test files) a leaf module four test files import reached 332 of them, because
//      the walk climbed through the modules above it and those are shared hubs. See THE TWO CUTS below.
//
// THE TWO CUTS (row 1349). A tools change was reported as selecting 318 files. Replayed against that landing's own
// diff (7 files), the set was 321 and only 2 of those picks came from the tools files themselves: 287 came from
// lib/jobs.js alone, whose whole edit was one prompt string, and 46 from the package.json version bump. Two rules
// were making the set larger than what the diff can break, and both are now bounded here:
//
//   A. A NAME ENDS WHERE THE FILE NAME ENDS. The text rule matched a bare name as a raw substring, so a change to
//      `lib/jobs.js` matched every test that writes `"jobs.json"` - 104 of that diff's picks, and none of them can
//      be broken by the module. `namesFile` requires the character on each side of a match to be outside a file
//      name (no letter, digit, `_`, `$`, `.` or `-`), so `jobs.js` no longer matches inside `jobs.json` or
//      `render-jobs.js`, while `"lib/jobs.js"` in a quote or `path.join(dir, "jobs.js")` still matches.
//
//   B. THE WALK DOES NOT CLIMB A SHARED HUB. The import rule followed importers with no bound, so a change to
//      lib/child-tree.js (4 test files import it directly) reached 332 test files: it climbed into lib/assistant.js
//      (130 test files import it) and lib/jobs.js (127) and took every consumer of those. A module that
//      `test-select.mjs`'s HUB_FANOUT or more test files import directly is a shared hub: the walk stops there and
//      `selectTests` reports the hub, by name and by fan-out, so a cut is a printed fact rather than a silence. The
//      bridges the import rule was built on are small and still followed: tools/bench-pipeline.mjs (1 test file
//      imports it) and lib/worktrees.js (6), which is why the second-order tests of
//      docs/reports/focused-testing-replay-2026-11-09.md are still selected. Measured on this tree: 332 -> 55 for
//      lib/child-tree.js, 325 -> 75 for lib/scan.js, 287 -> 184 for lib/jobs.js (its 127 direct importers are the
//      honest part of that set and stay in it). `deep: true` restores the unbounded walk.
//
// NOT A GATE. Neither rule decides whether a change is safe. The full suite is still the last sweep before a pull
// request (lib/jobs.js's TESTING paragraph says so to every worker), and this module's job is to make the set a
// worker runs while it works small enough to be run again and again.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { isOwnScratchName } from "./landing-own-scratch.mjs";
import path from "node:path";

// Directories that hold no source this repo imports: the panel's own data, its logs, dependencies and worktrees.
const SKIP_DIRS = new Set(["node_modules", ".git", ".worktrees", "data", "logs", "coverage", "tmp"]);
// THE LANDER'S OWN SCRATCH IS NEVER A MODULE OF THIS TREE (queue row 1760). A pre-flight box or a landing clone can sit
// inside a checkout - `makeWorktree(repo, ref, {parent})` puts one wherever a caller names, and the temp root itself is
// configurable - and a walk that read one would select its scratch copies as changed files: the check answering about
// its own instrument. The shapes come from tools/landing-own-scratch.mjs, not a fourth copy of the strings, and a name
// that merely mentions a family (`wag-landing-notes`) is not one of them.
const OWN_SCRATCH_DIR = (name) => isOwnScratchName(name);
const MODULE_FILE = /\.(?:js|mjs|cjs)$/i;
const TEST_FILE = /^test\/(?:.+\.)?test\.js$/;
// An import statement's specifier: `from "..."`, `require("...")`, `import("...")`. Only RELATIVE specifiers are
// followed; a bare specifier is a package, and this repo has no runtime dependencies to follow into.
const SPECIFIER = /(?:from\s+|require\(\s*|import\(\s*)["']([^"']+)["']/g;

export const posix = (p) => String(p).replace(/\\/g, "/");

// The changed paths a diff's own output names, from the three lists `test:changed` reads: `git diff --name-only` is
// one path per line with no status column, and `git status --porcelain` puts one there and writes a rename as
// `old -> new` on a single line. A rename names BOTH sides: the old path is what left the suite and the new one is
// what the diff must run, and carrying "old -> new" as one string matched no test at all - so a worker who renamed a
// test mid-work selected an empty set for a test-only diff. Untracked, added, deleted, renamed, copied, type-changed
// and conflicted statuses all strip the same way.
export function changedPaths(texts) {
  const out = new Set();
  for (const text of texts) {
    for (const line of String(text ?? "").split("\n")) {
      const stripped = line.replace(/^\s*[A-Z?]{1,2}\s+/, "").trim();
      if (!stripped) continue;
      for (const side of stripped.split(" -> ")) {
        const p = side.trim().replace(/^"(.*)"$/, "$1").replace(/\\/g, "/");
        if (p) out.add(p);
      }
    }
  }
  return [...out];
}

// Every module file in the tree, repo-relative and sorted. One walk, so the text and import rules read the same list.
export function moduleFiles(root) {
  const found = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name) && !OWN_SCRATCH_DIR(entry.name)) walk(path.join(dir, entry.name));
      } else if (entry.isFile() && MODULE_FILE.test(entry.name)) {
        found.push(posix(path.relative(root, path.join(dir, entry.name))));
      }
    }
  };
  walk(root);
  return found.sort();
}

// The test files this repo's suite runs: `test/*.test.js`, the same set package.json's `test` script globs.
export function testFiles(root) {
  return moduleFiles(root).filter((f) => TEST_FILE.test(f));
}

// The relative specifiers one file's text imports, resolved against the tree and kept only when the target exists.
// A specifier that resolves outside the tree, or to a file this walk does not know, is dropped: the rule is about
// files a change can move, and a path that does not resolve cannot be moved by it.
export function importsOf(root, file, text = null) {
  const abs = path.join(root, file);
  let body = text;
  if (body === null) {
    try {
      body = readFileSync(abs, "utf8");
    } catch {
      return [];
    }
  }
  const out = new Set();
  SPECIFIER.lastIndex = 0;
  let match;
  while ((match = SPECIFIER.exec(body)) !== null) {
    const spec = match[1];
    if (!spec.startsWith(".")) continue;
    const target = path.resolve(path.dirname(abs), spec);
    let isFile = false;
    try {
      isFile = statSync(target).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) continue;
    const rel = posix(path.relative(root, target));
    if (rel.startsWith("..")) continue;
    out.add(rel);
  }
  return [...out];
}

// The import graph, both ways round: `imports` for what a module loads, `importers` for who loads it. Built from one
// read of every module in the tree, which is a few megabytes and well under the cost of starting one test process.
export function importGraph(root, modules = moduleFiles(root)) {
  const imports = new Map();
  const importers = new Map();
  for (const file of modules) {
    const list = importsOf(root, file);
    imports.set(file, list);
    for (const dep of list) {
      if (!importers.has(dep)) importers.set(dep, new Set());
      importers.get(dep).add(file);
    }
  }
  return { modules, imports, importers };
}

// The changed paths as a name set: the path and its bare file name. Six characters is the floor, and it is the
// original rule's, so a change to a file called `a.js` cannot pull in half the suite by its stem.
export function nameSet(changed) {
  const names = new Set();
  for (const p of changed) {
    const rel = posix(p);
    if (!rel) continue;
    names.add(rel);
    const leaf = path.posix.basename(rel);
    if (leaf) names.add(leaf);
  }
  return names;
}

// A character that can be part of a file name. A match whose neighbours are these is a match INSIDE a longer name,
// which is the whole difference between `jobs.js` and `jobs.json` (and `render-jobs.js`). The boundary is on both
// sides; a quote, a space, a slash, a colon or the end of the file all end a name.
const NAME_EDGE = /[A-Za-z0-9_.$-]/;

// Does this text name this file? Every occurrence is checked, because the same page can write `jobs.json` first and
// `lib/jobs.js` later. Exported so the rule is asserted on a string, not only through a fixture tree.
export function namesFile(text, name) {
  if (!name) return false;
  let at = 0;
  while ((at = text.indexOf(name, at)) !== -1) {
    const before = at === 0 ? "" : text[at - 1];
    const after = text[at + name.length] || "";
    if (!NAME_EDGE.test(before) && !NAME_EDGE.test(after)) return true;
    at += 1;
  }
  return false;
}

// How many TEST files import this module directly. A module at or above `HUB_FANOUT` is a shared hub: a change
// beneath it cannot be answered by running every consumer of the hub, so the import walk stops there (row 1349).
// The number is measured on the bridges the import rule was built for: tools/bench-pipeline.mjs is imported by 1
// test file and lib/worktrees.js by 6, so a cap of 10 keeps every case that justified the rule, while the hubs the
// walk used to climb carry 24, 28, 40, 54, 60, 127, 130 and 288.
export const HUB_FANOUT = 10;

// The set itself. `changed` is the diff's file list (committed, staged or dirty - the caller decides). Answers
// `{ picked, bySelf, byText, byImport, cut }`: each pick is `{ file, how, because }`, where `how` is "self", "text"
// or "import" and `because` is the file the diff changes, the name the text matched, or the changed module the
// import chain reaches. The three counts add up to `picked.length`, so a caller can say what the set is made of.
// `cut` is the shared hubs the import walk refused to climb, each `{ module, tests }`, in the order the walk met
// them: a cut that is not reported is indistinguishable from a diff that did not reach them.
export function selectTests({ root, changed = [], graph = null, hubLimit = HUB_FANOUT }) {
  const files = testFiles(root);
  const present = new Set(files);
  const names = nameSet(changed);
  const picked = [];
  const seen = new Set();

  // 1. SELF. The diff's own test files, in the order the diff names them. A deleted test is absent from `files` and
  // is skipped: there is nothing left to run.
  let bySelf = 0;
  for (const p of changed.map(posix)) {
    if (!TEST_FILE.test(p) || !present.has(p) || seen.has(p)) continue;
    picked.push({ file: p, how: "self", because: "the file the diff changes" });
    seen.add(p);
    bySelf += 1;
  }

  // 2. TEXT. A name must END where the file name ends: `jobs.js` inside `jobs.json` is a different file, and 104 of
  // one landing's picks were that mistake (row 1349).
  let byText = 0;
  for (const file of files) {
    if (seen.has(file)) continue;
    let text;
    try {
      text = readFileSync(path.join(root, file), "utf8");
    } catch {
      continue;
    }
    for (const name of names) {
      if (name.length < 6) continue;
      if (namesFile(text, name)) {
        picked.push({ file, how: "text", because: name });
        seen.add(file);
        byText += 1;
        break;
      }
    }
  }

  // The changed files that are modules in this tree. A changed test file is already in the set by the SELF rule; it
  // is followed here too, which costs one lookup and cannot change the answer, because nothing imports a test.
  const changedModules = changed.map(posix).filter((p) => MODULE_FILE.test(p) && !p.startsWith(".."));
  let byImport = 0;
  const cut = [];
  const cutSeen = new Set();
  if (changedModules.length) {
    const g = graph || importGraph(root);
    const known = new Set(g.modules);
    // How many test files import this module directly, counted once per module for the whole walk.
    const fanout = new Map();
    const fan = (module) => {
      if (!fanout.has(module)) {
        let n = 0;
        for (const up of g.importers.get(module) || []) if (present.has(up)) n += 1;
        fanout.set(module, n);
      }
      return fanout.get(module);
    };
    for (const module of changedModules) {
      if (!known.has(module)) continue;
      const parent = new Map([[module, null]]);
      const queue = [module];
      while (queue.length) {
        const current = queue.shift();
        for (const up of g.importers.get(current) || []) {
          if (parent.has(up)) continue;
          parent.set(up, current);
          if (TEST_FILE.test(up)) {
            if (!seen.has(up)) {
              const chain = [up];
              for (let at = parent.get(up); at; at = parent.get(at)) chain.push(at);
              picked.push({ file: up, how: "import", because: chain.length > 2 ? `${module} via ${chain[1]}` : module });
              seen.add(up);
              byImport += 1;
            }
            continue; // a test is a leaf: nothing imports a test, so there is nothing above it to walk
          }
          // THE HUB GUARD (row 1349). This module imports the changed file, and many test files import THIS module:
          // climbing it would take every one of its consumers for a change none of them names. Stop here and record
          // it, so the tool can print the hub it did not climb.
          if (fan(up) >= hubLimit) {
            if (!cutSeen.has(up)) {
              cutSeen.add(up);
              cut.push({ module: up, tests: fan(up) });
            }
            continue;
          }
          queue.push(up);
        }
      }
    }
  }
  return { picked, bySelf, byText, byImport, cut };
}

// One path a reader named, resolved to the file in this tree. An exact repo-relative path wins; failing that, a unique
// suffix (`lib/jobs.js`, `jobs.js`) is accepted, and more than one match is an answer this cannot give rather than a
// guess between two modules. Answers `{ file }` or `{ error, candidates }`.
export function resolveTarget(root, arg) {
  const raw = String(arg ?? "").trim().replace(/^\.\//, "");
  if (!raw) return { error: "no path given", candidates: [] };
  const wanted = posix(path.isAbsolute(raw) ? path.relative(root, raw) : raw);
  const modules = moduleFiles(root);
  if (modules.includes(wanted)) return { file: wanted };
  const suffix = modules.filter((f) => f === wanted || f.endsWith(`/${wanted}`) || path.posix.basename(f) === wanted);
  if (suffix.length === 1) return { file: suffix[0] };
  if (suffix.length > 1) return { error: `${wanted} names more than one file`, candidates: suffix };
  return { error: `${wanted} is not a file in this tree`, candidates: [] };
}
