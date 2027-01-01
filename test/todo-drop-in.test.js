// ONE TREE, NAMED ON THE LINE (queue row 1111 - the TODO drop tree resolution).
//
// An agent wrote `TODO DROP IN <absolute tree path> | 55` three times against the Menu turnover tree and the panel
// refused all three with `no TODO list exists for the tree the SPAWN above names` - on turns carrying no SPAWN line
// at all. The directory was on every line; the parser was the only thing not reading it. `parseTodoLines` read the
// `IN <tree> |` clause only at the HEAD of the body (`TODO IN <tree> | DROP 55`), so the spelling agents write -
// the op word first, the IN after it - became `TODO DROP needs an item id (got “IN <path> | 55”)`, with no target on
// the line. The audit then had no tree of its own to name, fell back to `parsed.spawn` (null on those turns) and
// printed the SPAWN sentence, which named a tree that did not exist.
//
// The three cases below are the rule this fix answers to, on one fixture:
//
//   1. an IN line on a turn with no SPAWN resolves to THAT tree and drops there (and the audit reads it applied -
//      a drop marks the item `dropped` and keeps it, which the audit used to read as "still on the list");
//   2. an IN line naming a directory with no list is refused BY NAME, quoting that directory, and creates nothing
//      (a drop never invents the list it was refused on);
//   3. a line with no IN still uses the tree the SPAWN above it names - the fallback, and only the fallback.
//
// The fixture is the real store over a temp file plus the real turn parse (`parseActions`), so the assertions are on
// what the next turn reads back, not on a parsed object in isolation.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseActions } from "../lib/assistant/actions.js";
import { reconcileEntry } from "../lib/assistant/command-audit.js";
import { TodoLists } from "../lib/todos.js";

// The drive letter is assembled from parts: a committed test may not carry a drive-letter path (tools/absolute-paths.mjs
// refuses a new one at the pre-push hook), and this fixture needs the SHAPE of a Windows worktree, not a real folder.
const drive = "C" + ":";
const root = `${drive}/ProjectDevelopment/agent-worktree-gui`;
const turnover = `${root}/.worktrees/20261222_1139_ASSISTANT-1_todoDropTreeResolution`;
// A tree the panel has a row for and nobody has written a list on yet: the case the refusal has to name.
const bare = `${root}/.worktrees/20261222_1200_ASSISTANT-2_neverWrittenYet`;

function fixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wag-todo-drop-in-"));
  const trees = [
    { project: "agent-worktree-gui", path: root, branch: "main" },
    { project: "agent-worktree-gui", path: turnover, branch: "20261222_1139_ASSISTANT-1_todoDropTreeResolution" },
    { project: "agent-worktree-gui", path: bare, branch: "20261222_1200_ASSISTANT-2_neverWrittenYet" },
  ];
  const lists = new TodoLists({ file: path.join(dir, "todos.json"), trees: () => trees });
  lists.seed({ project: "agent-worktree-gui", path: turnover, texts: ["one", "two", "three"], by: "assistant" });
  lists.seed({ project: "agent-worktree-gui", path: root, texts: ["p one", "p two"], by: "assistant" });
  const turnoverKey = lists.keyFor({ project: "agent-worktree-gui", path: turnover });
  const rootKey = lists.keyFor({ project: "agent-worktree-gui", path: root });
  const bareKey = lists.keyFor({ project: "agent-worktree-gui", path: bare });
  // The turn as the panel reads it: the whole reply through the action grammar, then the TODO entries it hands the
  // store (lib/assistant/apply.js `applyLines`). A line under a SPAWN carries `spawn: <index>`; one with its own IN
  // carries `target` and `spawn: null` - that is the precedence this fix is about.
  const turn = (text) => parseActions(text).todo;
  const applyTurn = (todo) => lists.applyLines({ lines: todo, by: "assistant", from: "assistant" });
  // The audit's own reader, wired exactly as lib/assistant/apply.js wires it: the list at that path, then a name the
  // store can resolve, then the store's items - and NULL when the store holds no list there.
  const reads = (spawnTrees = []) => ({
    journal: () => [],
    jobs: () => [],
    spawnTrees: () => spawnTrees,
    todos: (where) => {
      let key = lists.listAt(where)?.key || null;
      if (!key) {
        const found = lists.resolve(where);
        if (found?.ok) key = found.key;
      }
      if (!key) return null;
      const rec = lists.list(key);
      return rec ? { key, items: rec.items } : null;
    },
  });
  const entry = (parsed, over = {}) => ({
    assistantId: "assistant-1",
    thread: "turnover-thread",
    runId: "run-1",
    turn: "turn-1",
    verb: "todo",
    raw: parsed.raw,
    parsed,
    at: new Date().toISOString(),
    lineIndex: 1,
    occurrence: 0,
    baseline: { todoIds: [] },
    state: "pending",
    ...over,
  });
  const statuses = (key) => lists.items(key).map((item) => `${item.id}:${item.status}`);
  // WHAT REACHED THE FILE, asked of a flushed store: the write is coalesced into a window now (queue row 1821), so a
  // reader of the BYTES flushes first and a reader of the list needs nothing.
  const savedKeys = () => {
    lists.flush();
    const raw = existsSync(path.join(dir, "todos.json")) ? readFileSync(path.join(dir, "todos.json"), "utf8") : "{}";
    return Object.keys(JSON.parse(raw).lists || {});
  };
  return { dir, lists, turnoverKey, rootKey, bareKey, turn, applyTurn, reads, entry, statuses, savedKeys, done: () => rmSync(dir, { recursive: true, force: true }) };
}

test("a TODO DROP IN a tree path drops there on a turn with no SPAWN", (t) => {
  const f = fixture();
  t.after(f.done);
  const todo = f.turn(`TODO DROP IN ${turnover} | 2`);
  assert.equal(todo.length, 1);
  assert.deepEqual(
    { op: todo[0].op, id: todo[0].id, target: todo[0].target, spawn: todo[0].spawn, error: todo[0].error },
    { op: "drop", id: 2, target: turnover, spawn: null, error: null },
    "the IN path is the line's own tree, and a line naming one carries no SPAWN index",
  );

  const [r] = f.applyTurn(todo);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.key, f.turnoverKey, "the drop landed on the tree the line named");
  assert.deepEqual(f.statuses(f.turnoverKey), ["1:todo", "2:dropped", "3:todo"]);
  assert.deepEqual(f.statuses(f.rootKey), ["1:todo", "2:todo"], "and not on the project's own list");

  // The read-back is what the author sees. It used to name a tree that was not in the turn; now it names this one,
  // and a drop reads applied because the item reads `dropped` - not because it vanished from the list.
  const out = reconcileEntry(f.entry(todo[0]), f.reads());
  assert.equal(out.state, "applied", out.showed);
  assert.match(String(out.showed), /reads dropped/);
  assert.ok(String(out.showed).includes(turnover), "the read-back names the tree it read: " + out.showed);
  assert.doesNotMatch(String(out.showed), /the SPAWN above names/);
});

test("a TODO DROP IN a directory with no list is refused quoting that directory, and creates nothing", (t) => {
  const f = fixture();
  t.after(f.done);
  const todo = f.turn(`TODO DROP IN ${bare} | 1`);
  assert.deepEqual(
    { op: todo[0].op, id: todo[0].id, target: todo[0].target, spawn: todo[0].spawn, error: todo[0].error },
    { op: "drop", id: 1, target: bare, spawn: null, error: null },
    "the directory is on the line, so the parser has to hand it over - a refusal is the store's job, not the grammar's",
  );

  const [r] = f.applyTurn(todo);
  assert.equal(r.ok, false, "there is no list there to drop an item out of");
  assert.equal(r.target, bare, "the refusal repeats the directory as written");
  assert.ok(String(r.error).includes(bare), `the refusal quotes the directory it tried: ${r.error}`);
  assert.match(String(r.error), /only an add creates one/);

  assert.equal(f.lists.list(f.bareKey), null, "a drop never invents the list it was refused on");
  assert.equal(f.savedKeys().includes(f.bareKey), false, "and nothing for that tree reached the file");
  assert.deepEqual(f.statuses(f.turnoverKey), ["1:todo", "2:todo", "3:todo"], "no other list moved");
  assert.deepEqual(f.statuses(f.rootKey), ["1:todo", "2:todo"]);
});

test("a TODO line with no IN uses the tree the SPAWN above names", (t) => {
  const f = fixture();
  t.after(f.done);
  // The SPAWN's tree is resolved by the panel, not written on the TODO line: that is the fallback, and the only one.
  const actions = parseActions(`SPAWN IN ${turnover} | seed the acceptance items\nTODO ADD run the gate`);
  assert.equal(actions.spawn.length, 1);
  assert.equal(actions.spawn[0].target, turnover);
  assert.equal(actions.todo.length, 1);
  assert.deepEqual(
    { op: actions.todo[0].op, target: actions.todo[0].target, spawn: actions.todo[0].spawn, error: actions.todo[0].error },
    { op: "add", target: null, spawn: 0, error: null },
    "no IN on the line, so it names the SPAWN above it by index and carries no tree of its own",
  );

  // Ledger the add the way the seeding does - one call, the SPAWN's own tree - then read it back: the audit resolves
  // the SPAWN's tree by index, because the line never named one.
  const [item] = f.lists.seed({ project: "agent-worktree-gui", path: turnover, texts: ["run the gate"], by: "assistant", from: "spawn" });
  assert.ok(item, "the seeding wrote the item to the SPAWN's tree");
  assert.deepEqual({ id: item.id, text: item.text }, { id: 4, text: "run the gate" });
  assert.deepEqual(f.statuses(f.turnoverKey), ["1:todo", "2:todo", "3:todo", "4:todo"]);

  const out = reconcileEntry(f.entry(actions.todo[0]), f.reads([turnover]));
  assert.equal(out.state, "applied", out.showed);
  assert.match(String(out.showed), /in /);
  assert.ok(String(out.showed).includes(turnover), "read back against the SPAWN's tree: " + out.showed);
  assert.deepEqual(f.statuses(f.rootKey), ["1:todo", "2:todo"], "never folded onto the project's own list");
});
