// The boot's "does this project hold any worktree beyond its own checkout?" check, as a filesystem read: the
// admin directory answer is the only one that lets an old repo with no linked worktree skip its boot meta walk.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { hasLinkedWorktrees } from "../lib/linked-worktrees.js";

const root = () => mkdtempSync(path.join(tmpdir(), "wag-linked-wt-"));

test("no .git is unknown, not 'no worktrees'", () => {
  assert.equal(hasLinkedWorktrees(root()), null);
});

test("a plain checkout with no registered worktrees answers false", () => {
  const dir = root();
  mkdirSync(path.join(dir, ".git", "worktrees"), { recursive: true });
  assert.equal(hasLinkedWorktrees(dir), false);
});

test("a directory entry under .git/worktrees is a linked worktree", () => {
  const dir = root();
  mkdirSync(path.join(dir, ".git", "worktrees", "wt-1"), { recursive: true });
  assert.equal(hasLinkedWorktrees(dir), true);
});

test("a plain file in the admin directory is not a worktree", () => {
  const dir = root();
  mkdirSync(path.join(dir, ".git", "worktrees"), { recursive: true });
  writeFileSync(path.join(dir, ".git", "worktrees", "locked"), "gitdir: x\n");
  assert.equal(hasLinkedWorktrees(dir), false);
});

test("a .git file (a linked checkout) is unknown", () => {
  const dir = root();
  writeFileSync(path.join(dir, ".git"), "gitdir: ../main/.git/worktrees/x\n");
  assert.equal(hasLinkedWorktrees(dir), null);
});
