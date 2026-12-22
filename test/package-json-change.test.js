// A version line is not a change: the rule that keeps a landing's version bump from selecting all 46 readers of
// package.json (row 1377), and the wiring that makes `npm run test:changed` ask it.
//
// WHY THIS IS A TEST. The rule's whole value is its FAILURE direction: when it excuses a change it said was only a
// version, a real change to scripts or dependencies stops selecting the tests that read them, and the gate goes
// green having run nothing that could notice. So every case here is written twice - the movement that must be
// excused, and the movement that must NOT be - and the conservative default is asserted for each way the input can
// fail to be readable. The last block reads tools/test-changed.mjs itself, because the rule is worth nothing if the
// command does not ask it about the merge base.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { changedKeys, onlyTheVersionMoved, PACKAGE_JSON, versionOnlyPackageChange } from "../tools/package-json-change.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The shape this repo's own package.json has, reduced to the keys a test reads: a body whose every key but `version`
// can be moved by one case below.
const body = (over = {}) =>
  JSON.stringify(
    {
      name: "package-json-fixture",
      version: "1.0.0",
      private: true,
      type: "module",
      description: "a fixture",
      main: "server.js",
      scripts: { start: "node server.js", test: "node --test test/*.test.js" },
      engines: { node: ">=22.5" },
      dependencies: {},
      ...over,
    },
    null,
    2,
  );

test("the version line alone is excused, and the sentence says which movement it read", () => {
  const answer = onlyTheVersionMoved(body(), body({ version: "1.0.1" }));
  assert.equal(answer.inert, true, "a bump and nothing else is not a change");
  assert.match(answer.reason, /only "version" moved \(1\.0\.0 -> 1\.0\.1\)/);

  // Whitespace and a reformat are the same body: the comparison is the parsed object, not the bytes.
  const reformatted = JSON.stringify(JSON.parse(body()), null, "\t");
  assert.equal(onlyTheVersionMoved(body(), reformatted).inert, true, "a reformat moves nothing");
  const same = onlyTheVersionMoved(body(), body());
  assert.equal(same.inert, true);
  assert.match(same.reason, /reads "1\.0\.0" on both sides/, "an unchanged version is reported as unchanged");
});

test("every key the brief names is a real change, one case each", () => {
  const cases = [
    ["scripts", body({ scripts: { start: "node server.js", test: "node --test" } })],
    ["dependencies", body({ dependencies: { left: "1.0.0" } })],
    ["devDependencies", body({ devDependencies: { right: "2.0.0" } })],
    ["engines", body({ engines: { node: ">=24" } })],
    ["exports", body({ exports: { ".": "./server.js" } })],
    ["files", body({ files: ["public", "lib"] })],
    ["bin", body({ bin: { wag: "./tools/cli.mjs" } })],
  ];
  for (const [key, moved] of cases) {
    const answer = onlyTheVersionMoved(body(), moved);
    assert.equal(answer.inert, false, `${key} must select its readers`);
    assert.match(answer.reason, new RegExp(`\\b${key}\\b`), `the reason names ${key}`);
  }
});

test("a key nobody has written down yet is a change too, never an excuse", () => {
  const added = onlyTheVersionMoved(body(), body({ packageManager: "npm@11.16.0" }));
  assert.equal(added.inert, false, "an unknown key is a difference the rule did not anticipate");
  assert.deepEqual(changedKeys(JSON.parse(body()), JSON.parse(body({ packageManager: "npm@11.16.0" }))), ["packageManager"]);

  // Removing a key is a change in the same direction: a test that reads it would break.
  const removed = onlyTheVersionMoved(body(), body({ description: undefined }));
  assert.equal(removed.inert, false);

  // A reshuffle inside a nested object is a change: conservative on purpose, because the rule is about what a
  // reader can observe and this fixture cannot know that order never matters.
  const reshuffled = body({ scripts: { test: "node --test test/*.test.js", start: "node server.js" } });
  assert.equal(onlyTheVersionMoved(body(), reshuffled).inert, false);
});

test("anything the rule cannot interpret falls back to today's behaviour", () => {
  const cases = [
    ["an unparseable previous body", "{ not json", body()],
    ["an unparseable body being landed", body(), "{ not json"],
    ["an empty previous body", "", body()],
    ["a JSON array", "[]", body()],
    ["a JSON scalar", "3", body()],
    ["a missing previous body", body(), ""],
  ];
  for (const [why, before, after] of cases) {
    const answer = onlyTheVersionMoved(before, after);
    assert.equal(answer.inert, false, `${why} must select every reader`);
    assert.ok(answer.reason.length > 0, `${why} says why on the printed line`);
  }
});

// THE THREE STATES A DIFF CARRIES. The gate runs before a commit, so the same package.json exists at HEAD, in the
// index and in the working tree; a comparison that read only one of them could excuse a change the other two carry.
const fakeGit = (table) => (...rest) => {
  const key = String(rest[1] ?? "");
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : "";
};
const ask = ({ base = body(), head = base, index = head, worktree = index } = {}) =>
  versionOnlyPackageChange({
    root: "fixture",
    base: "m1",
    git: fakeGit({ "m1:package.json": base, "HEAD:package.json": head, ":package.json": index }),
    read: () => worktree,
  });

test("only the version moved in all three states is the one answer that selects nothing", () => {
  const bumped = body({ version: "1.0.1" });
  const answer = ask({ base: body(), head: bumped, index: bumped, worktree: bumped });
  assert.equal(answer.inert, true);
  assert.match(answer.reason, /1\.0\.0 -> 1\.0\.1/);
  // Nothing staged or dirty yet: base and HEAD and the file are the same body, and that is the common case at the
  // start of a landing, before the bump is made.
  assert.equal(ask({ base: body(), head: body(), index: body(), worktree: body() }).inert, true);
});

test("a committed, staged or working change is never excused by what another state says", () => {
  const bumped = body({ version: "1.0.1" });
  const scriptsHead = body({ version: "1.0.1", scripts: { start: "node other.js" } });
  const scriptsWorktree = body({ version: "1.0.1", scripts: { test: "node --test" } });

  const committed = ask({ base: body(), head: scriptsHead, index: bumped, worktree: bumped });
  assert.equal(committed.inert, false, "a committed scripts change still selects its readers");
  assert.match(committed.reason, /committed package\.json/);
  assert.match(committed.reason, /scripts/);

  const staged = ask({ base: body(), head: bumped, index: scriptsWorktree, worktree: bumped });
  assert.equal(staged.inert, false, "a staged change the working tree does not show is still a change");

  const dirty = ask({ base: body(), head: bumped, index: bumped, worktree: scriptsWorktree });
  assert.equal(dirty.inert, false, "a working-tree change selects its readers");
  assert.match(dirty.reason, /working-tree package\.json/);
});

test("a state that cannot be read is a fallback, not an excuse", () => {
  const bumped = body({ version: "1.0.1" });
  // No base package.json at all: a new file, a shallow clone, an export with no history.
  assert.equal(ask({ base: "", head: bumped, index: bumped, worktree: bumped }).inert, false);
  assert.equal(ask({ base: body(), head: "", index: bumped, worktree: bumped }).inert, false, "an unreadable HEAD");
  assert.equal(ask({ base: body(), head: bumped, index: "", worktree: bumped }).inert, false, "an unreadable index");
  assert.equal(ask({ base: body(), head: bumped, index: bumped, worktree: "" }).inert, false, "an unreadable working tree");
  // No base ref named at all.
  assert.equal(versionOnlyPackageChange({ root: "fixture", base: "", git: fakeGit({}), read: () => body() }).inert, false);
});

// THE REAL GIT PATH, because the fake above cannot prove that `git show <rev>:package.json` and `git show
// :package.json` are the two spellings the module uses. A throwaway repository makes that a fact.
test("against a real repository: a version commit is excused and a scripts commit is not", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-pkgjson-"));
  const run = (...args) => execFileSync("git", ["-c", "user.name=fixture", "-c", "user.email=fixture@example.test", ...args], { cwd: dir, encoding: "utf8" });
  try {
    run("init", "-q");
    writeFileSync(path.join(dir, PACKAGE_JSON), body());
    run("add", PACKAGE_JSON);
    run("commit", "-q", "-m", "the body");
    writeFileSync(path.join(dir, PACKAGE_JSON), body({ version: "1.0.1" }));
    run("add", PACKAGE_JSON);
    run("commit", "-q", "-m", "the bump");

    const git = (...rest) => {
      try {
        return execFileSync("git", rest, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      } catch {
        return "";
      }
    };
    const bumped = versionOnlyPackageChange({ root: dir, base: "HEAD~1", git });
    assert.equal(bumped.inert, true, "the bump commit moved the version line and nothing else");
    assert.match(bumped.reason, /1\.0\.0 -> 1\.0\.1/);

    // The same bump plus one script line: still a real change, and the file is read from disk, not from HEAD.
    writeFileSync(path.join(dir, PACKAGE_JSON), body({ version: "1.0.1", scripts: { start: "node server.js", test: "node --test test/*.test.js", land: "node tools/land.mjs" } }));
    const scripts = versionOnlyPackageChange({ root: dir, base: "HEAD~1", git });
    assert.equal(scripts.inert, false);
    assert.match(scripts.reason, /scripts/);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    } catch {
      /* a handle on Windows; the OS temp dir is throwaway */
    }
  }
});

// THE WIRING. The rule is only worth its lines if the gate asks it about the base it diffs against and hands the
// narrowed list to the selector - and prints the sentence on both answers.
test("test-changed asks the rule about the merge base and narrows only the selection", () => {
  const source = readFileSync(path.join(ROOT, "tools", "test-changed.mjs"), "utf8");
  assert.match(source, /import \{ PACKAGE_JSON, versionOnlyPackageChange \} from "\.\/package-json-change\.mjs"/, "one rule, imported");
  assert.match(source, /versionOnlyPackageChange\(\{ root, base: mergeBase, git \}\)/, "the base is the one the diff was read against");
  assert.match(source, /changed\.has\(PACKAGE_JSON\)/, "only a diff that carries package.json asks");
  assert.match(source, /const forSelection = \[\.\.\.changed\]/, "the printed diff is not narrowed");
  assert.match(source, /changed: forSelection,/, "the selection is");
  assert.match(source, /forSelection\.splice\(at, 1\)/, "the inert path is removed from the selection and nowhere else");
  assert.match(source, /so it selects nothing by itself/, "an excused bump says so");
  assert.match(source, /every test that names it is selected/, "and a real change says so");
});
