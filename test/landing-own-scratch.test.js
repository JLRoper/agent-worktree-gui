// test/landing-own-scratch.test.js - THE LANDER'S OWN INSTRUMENT, NAMED SO A CHECK CAN SKIP IT (queue row 1760).
//
// The row: a landing can be refused for its own temp path, because the check that decides whether a landing is safe was
// reading the output of the thing doing the checking. The fix is not a wider ignore; it is an inventory. These cases
// pin both directions - the three shapes the lander writes are own scratch, and a path that merely LOOKS temp-ish or
// merely carries the family word is not, because the row's own sentence is that the fix must not become a blanket
// ignore of anything temp-named.
//
// They also pin the two places the inventory is used: the walker that selects changed tests (a box inside a tree is
// never a module of that tree) and the pre-flight's child environment (a touched test is told, exactly, which tree is
// the instrument). A real defect is still refused, in a fixture landing whose test genuinely fails.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import test, { after } from "node:test";

import {
  BOX_FAMILIES,
  VERIFY_BOX_FAMILY,
  boxRoots,
  inInventory,
  isOwnScratch,
  ownScratch,
  ownScratchLine,
  readScratchInventory,
  scratchInventory,
  shortRoot,
} from "../tools/landing-own-scratch.mjs";
import { makeWorktree, dropWorktree, ownScratchNote, runTestFile } from "../tools/verify-landing.mjs";
import { moduleFiles } from "../tools/test-select.mjs";

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const boxes = [];
const dirs = [];
const scratch = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-own-scratch-test-"));
  dirs.push(dir);
  return dir;
};
after(() => {
  for (const box of boxes) {
    try {
      rmSync(box, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* a box the OS still holds is reported by the sweep, not by a failing suite */
    }
  }
  for (const dir of dirs) {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* same */
    }
  }
});

test("the two temp trees, the proving boxes, the receipts and the sidecars are own scratch - and each says its phase", () => {
  const tmp = scratch();
  const stateDir = path.join(tmp, "state");
  const cases = [
    [path.join(shortRoot({ tmp }), `${VERIFY_BOX_FAMILY}AbCdEf`, "content", "test", "x.test.js"), "pre-flight"],
    [path.join(shortRoot({ tmp }), `${VERIFY_BOX_FAMILY}AbCdEf`, "content"), "pre-flight"],
    // THE LEGACY SHAPE: a box an earlier run cut directly under the temp root is still the same instrument.
    [path.join(tmp, `${VERIFY_BOX_FAMILY}AbCdEf`, "content"), "pre-flight"],
    [path.join(shortRoot({ tmp }), "wag-landing-pr1788-AbCdEf"), "post-merge"],
    [path.join(tmp, "wag-landing-pr1788-AbCdEf", "content"), "post-merge"],
    [path.join(tmp, "wag-landing-cut-FgHiJk", "work"), "proving-box"],
    [path.join(tmp, "wtgui-land-pr-99-AbCdEf", "origin.git"), "proving-box"],
    [path.join(tmp, `${VERIFY_BOX_FAMILY}AbCdEf.wag-landing.json`), "record"],
    [path.join(tmp, "somewhere", ".git", "wag-landing-record.json"), "record"],
    [path.join(stateDir, "landing-receipts", "pr-1788-jlroper-agent-worktree-gui.json"), "receipt"],
  ];
  for (const [candidate, phase] of cases) {
    const got = ownScratch(candidate, { tmp, stateDir });
    assert.equal(got.own, true, `${candidate} is the lander's own scratch`);
    assert.equal(got.phase, phase, `${candidate} names its phase`);
    assert.ok(ownScratchLine(candidate, { tmp, stateDir }).includes(`phase: ${phase}`), "the sentence a receipt prints carries the phase");
  }
  // THE OTHER DIRECTION, which is the half a lazy fix gets wrong: nothing here is own scratch.
  const foreign = [
    path.join(HERE, "tools", "verify-landing.mjs"),
    path.join(HERE, "test", "initiative-prompts.test.js"),
    path.join(HERE, "docs", "reports", "landing-scratch-before-after-2026-12-31.html"),
    path.join(tmp, "wag-landing-notes", "readme.md"),
    path.join(tmp, "wl", "notes.txt"),
    path.join(tmp, "my-receipt.json"),
    path.join(stateDir, "assistant-3", "queue.json"),
  ];
  for (const candidate of foreign) {
    assert.equal(isOwnScratch(candidate, { tmp, stateDir }), false, `${candidate} is NOT the lander's own scratch`);
  }
  // A path that carries the family token as a LATER segment, not the leaf under a box root, is not a box.
  assert.equal(isOwnScratch(path.join(HERE, "docs", `${VERIFY_BOX_FAMILY}notes.md`), { tmp }), false, "the family word is not the whole rule");
  assert.deepEqual(BOX_FAMILIES.includes("wag-landing-"), true, "the post-merge family is in the one list");
});

test("the boxes are cut in a short fixed-shape root, and the sweep looks in both roots", () => {
  const tmp = scratch();
  const root = shortRoot({ tmp });
  assert.equal(path.basename(root), "wl", "the short root is two letters");
  const roots = boxRoots({ tmp });
  assert.deepEqual(roots.map((r) => path.basename(r)), ["wl", path.basename(tmp)], "the short root first, then the bare temp root for older boxes");
  // The box a real cut makes: family leaf, short parent - the shape every child the pre-flight starts inherits.
  const repo = scratch();
  fixtureRepo(repo);
  const made = makeWorktree(repo, "HEAD");
  assert.equal(made.ok, true, `the box was cut (${made.error || "ok"})`);
  boxes.push(made.box);
  assert.equal(path.dirname(made.box).toLowerCase(), shortRoot().toLowerCase(), `the box lives in ${shortRoot()}`);
  assert.equal(path.basename(made.box).startsWith(VERIFY_BOX_FAMILY), true, "the leaf keeps the family token the sweep reads");
  assert.equal(isOwnScratch(made.dir), true, "the box the pre-flight cut is own scratch by construction");
  // THE REPO, NOT THE TREE THIS TEST IS RUNNING IN. This file is itself run inside a pre-flight box whenever the lander
  // proves a landing, and there the box's own content IS the lander's scratch: `HERE` would be the instrument, and this
  // assertion would be red for the instrument rather than for the work - which is exactly how the first landing of this
  // change was refused (`the repo it checks is not / true !== false`, receipt pr-1830). The fixture repo is a repo the
  // lander checks and never writes, so it is the honest subject for the negative half.
  assert.equal(isOwnScratch(path.join(repo, "server.js")), false, "the repo it checks is not own scratch");
  dropWorktree(repo, made);
});

test("the walker that selects changed tests never reads a box as a module of the tree", () => {
  const root = scratch();
  mkdirSync(path.join(root, "test"), { recursive: true });
  writeFileSync(path.join(root, "test", "real.test.js"), "// a test of the tree\n", "utf8");
  writeFileSync(path.join(root, "lib.js"), "// a module of the tree\n", "utf8");
  // A pre-flight box inside the tree - what `makeWorktree(repo, ref, {parent})` does when a caller names a parent
  // inside a checkout, and the only way a walk can ever reach one.
  const inside = path.join(root, `${VERIFY_BOX_FAMILY}AbCdEf`, "content");
  mkdirSync(path.join(inside, "test"), { recursive: true });
  writeFileSync(path.join(inside, "test", "scratch.test.js"), "// the instrument's copy, not the work\n", "utf8");
  writeFileSync(path.join(inside, "lib.js"), "// the instrument's copy, not the work\n", "utf8");
  const found = moduleFiles(root);
  assert.deepEqual(found, ["lib.js", "test/real.test.js"], "the box's copies are not modules of this tree");
});

test("the pre-flight tells its children, exactly, which tree is the instrument, and a real defect is still refused", () => {
  const repo = scratch();
  fixtureRepo(repo, {
    "test/env.test.js": [
      'import assert from "node:assert/strict";',
      'import test from "node:test";',
      'import { readScratchInventory, inInventory } from "./own-scratch-probe.mjs";',
      'test("the pre-flight named its own scratch to this child", () => {',
      "  const doc = readScratchInventory(process.env.WAG_LANDING_SCRATCH);",
      '  assert.ok(doc, "WAG_LANDING_SCRATCH was handed over");',
      '  assert.ok(doc.roots.length >= 1, "the roots are in it");',
      '  assert.equal(inInventory(process.cwd(), doc), true, "the tree this child runs in is named as the instrument");',
      "});",
      "",
    ].join("\n"),
    "test/broken.test.js": [
      'import assert from "node:assert/strict";',
      'import test from "node:test";',
      'test("a genuine defect in the work", () => {',
      '  assert.equal(1, 2, "the work really is wrong here");',
      "});",
      "",
    ].join("\n"),
    // The child has no dependencies of its own, so the inventory module is committed with the fixture under the
    // path its own test imports.
    "test/own-scratch-probe.mjs": readFileSync(path.join(HERE, "tools", "landing-own-scratch.mjs"), "utf8"),
  });
  // The fixture's probe imports the inventory module by a relative path that exists in the box.
  const made = makeWorktree(repo, "HEAD");
  assert.equal(made.ok, true, `the fixture's box was cut (${made.error || "ok"})`);
  boxes.push(made.box);
  try {
    const env = runTestFile(made.dir, "test/env.test.js", { timeoutS: 120 });
    assert.equal(env.ok, true, `the child was handed the inventory (${env.why || ""} ${env.failure || ""})`);
    const broken = runTestFile(made.dir, "test/broken.test.js", { timeoutS: 120 });
    assert.equal(broken.ok, false, "a genuine defect inside the work is still refused");
    assert.match(String(broken.failure || broken.why || ""), /the work really is wrong here|1 !== 2|a genuine defect/, "the refusal names the failing assertion");
  } finally {
    dropWorktree(repo, made);
  }
});

test("a red that names the instrument says so, and a red that names the work is left alone", () => {
  const tmp = scratch();
  const stateDir = path.join(tmp, "state");
  const box = path.join(shortRoot({ tmp }), `${VERIFY_BOX_FAMILY}AbCdEf`, "content");
  const line = ownScratchNote(`AssertionError: the shell loads the module with the bundle's version as ${box} carries it`, { tmp, stateDir });
  assert.match(line, /the pre-flight's throwaway worktree/);
  assert.match(line, /phase: pre-flight/);
  assert.equal(ownScratchNote("AssertionError: test/initiative-prompts.test.js expected 22 passes and got 21", { tmp, stateDir }), "", "a message about the work gets no note");
  assert.equal(ownScratchNote("", { tmp, stateDir }), "", "an empty message gets nothing");
});

test("the inventory is exact rather than a family guess", () => {
  const tmp = scratch();
  const doc = scratchInventory({ tmp, stateDir: path.join(tmp, "state"), boxes: [path.join(shortRoot({ tmp }), "wag-landing-pr7-AbCdEf")] });
  assert.equal(readScratchInventory(JSON.stringify(doc)).roots[0].endsWith("/wl"), true, "the roots survive the round trip");
  assert.equal(inInventory(path.join(shortRoot({ tmp }), "wag-landing-pr7-AbCdEf", "content"), doc), true, "a named box is in it");
  assert.equal(inInventory(path.join(tmp, "wag-landing-notes", "a.js"), doc), false, "a lookalike is not");
  assert.equal(readScratchInventory("not json"), null, "a child handed nothing reads as nothing");
});

// ---------- the fixture ----------

function fixtureRepo(dir, files = {}) {
  const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(path.join(dir, "test"), { recursive: true });
  writeFileSync(path.join(dir, "test", "base.test.js"), 'import test from "node:test";\ntest("base", () => {});\n', "utf8");
  for (const [rel, body] of Object.entries(files)) {
    const at = path.join(dir, ...rel.split("/"));
    mkdirSync(path.dirname(at), { recursive: true });
    writeFileSync(at, body, "utf8");
  }
  git("init", "--quiet");
  git("add", "-A");
  git("-c", "user.name=own scratch fixture", "-c", "user.email=fixture@invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "the fixture");
  assert.equal(existsSync(path.join(dir, ".git")), true, "the fixture is a repository");
}
