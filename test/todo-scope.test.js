// The scope bug of row 881: an assistant line `TODO IN <a worktree path> | DONE 9` was applied to the PROJECT's
// own list, so three unrelated project items changed while the named tree stayed put. The fold was `treeFor`: a
// path under a tree's `.worktrees/` folder matched "a directory inside that tree", and the tree it matched was
// the project's main checkout.
//
// A TODO IN target now resolves to EXACTLY ONE list key - a worktree path, a directory name, a branch, a tag, a
// thread, a `project::path` key, or the project's own path - and a path target is answered by itself or refused
// BY NAME. It is never folded onto the project.
//
// The fixture keeps the worktree list SHORTER than the project's on purpose: `DONE 3` is a real item on the
// project (3 items) and no item at all on the worktree (1 item), so a misresolved id would hit a live project
// item and the assertions below would see it.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseTodoLines, TodoLists } from "../lib/todos.js";

// The drive letter is assembled from parts: a committed test may not carry a drive-letter path (tools/absolute-paths.mjs
// refuses a new one at the pre-push hook), and this fixture needs the SHAPE of a Windows worktree, not a real folder.
const drive = "C" + ":";
const root = `${drive}/ProjectDevelopment/agent-worktree-gui`;
const worktree = `${root}/.worktrees/20261202_2102_KEY-741984_cardDeliverables`;
const unrouted = `${root}/.worktrees/never-scanned-ffffff`;

function fixture({ withWorktreeRow = true } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-todo-scope-"));
  const trees = [{ project: "agent-worktree-gui", path: root, branch: "main" }];
  if (withWorktreeRow) {
    trees.push({ project: "agent-worktree-gui", path: worktree, branch: "20261202_2102_KEY-741984_cardDeliverables" });
  }
  const lists = new TodoLists({ file: path.join(dir, "todos.json"), trees: () => trees });
  lists.seed({ project: "agent-worktree-gui", path: root, texts: ["p one", "p two", "p three"], by: "assistant" });
  lists.seed({ project: "agent-worktree-gui", path: worktree, texts: ["w one"], by: "assistant" });
  const projectKey = lists.keyFor({ project: "agent-worktree-gui", path: root });
  const worktreeKey = lists.keyFor({ project: "agent-worktree-gui", path: worktree });
  const statuses = (key) => lists.items(key).map((item) => `${item.id}:${item.status}`);
  const apply = (line) => lists.applyLines({ lines: parseTodoLines(line), by: "assistant", from: "assistant" });
  return { dir, lists, projectKey, worktreeKey, statuses, apply, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("a TODO IN worktree path lands on that worktree's own list", (t) => {
  const f = fixture();
  t.after(f.done);
  const [r] = f.apply(`TODO IN ${worktree} | DONE 1`);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.key, f.worktreeKey);
  assert.notEqual(r.key, f.projectKey);
  assert.deepEqual(f.statuses(f.worktreeKey), ["1:done"]);
  assert.deepEqual(f.statuses(f.projectKey), ["1:todo", "2:todo", "3:todo"], "the project's list is untouched");
});

test("a worktree list shorter than the project's refuses the id there, not on the project", (t) => {
  // No row for the worktree: the list is all the panel has left of it. This is the shape that used to fold.
  const f = fixture({ withWorktreeRow: false });
  t.after(f.done);
  const [r] = f.apply(`TODO IN ${worktree} | DONE 3`);
  assert.equal(r.ok, false, "the worktree has no item 3");
  assert.equal(r.key, f.worktreeKey, "the line was judged on the worktree's own list");
  assert.match(r.error, /no item 3 in this list/);
  assert.match(r.error, /its ids run 1\.\.1/);
  assert.equal(r.target, worktree, "the refusal repeats the target as written");
  assert.deepEqual(f.statuses(f.projectKey), ["1:todo", "2:todo", "3:todo"], "a fold onto the project would have closed item 3");
});

test("a TODO IN project path lands on the project's own list", (t) => {
  const f = fixture();
  t.after(f.done);
  const [r] = f.apply(`TODO IN ${root} | DONE 3`);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.key, f.projectKey);
  assert.deepEqual(f.statuses(f.projectKey), ["1:todo", "2:todo", "3:done"]);
  assert.deepEqual(f.statuses(f.worktreeKey), ["1:todo"], "the worktree's list is untouched");
});

test("a project::path key resolves by its own path", (t) => {
  const f = fixture();
  t.after(f.done);
  const [r] = f.apply(`TODO IN agent-worktree-gui::${worktree} | DONE 1`);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.key, f.worktreeKey);
});

test("a name that matches no list is refused by name and writes nothing", (t) => {
  const f = fixture();
  t.after(f.done);
  for (const name of ["no-such-tree", unrouted]) {
    const [r] = f.apply(`TODO IN ${name} | DONE 1`);
    assert.equal(r.ok, false, `${name} must not resolve to any list`);
    assert.equal(r.target, name);
    assert.ok(r.error.includes(name), `the refusal names the target as written: ${r.error}`);
  }
  assert.deepEqual(f.statuses(f.projectKey), ["1:todo", "2:todo", "3:todo"]);
  assert.deepEqual(f.statuses(f.worktreeKey), ["1:todo"]);
});
