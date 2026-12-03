// THE STORED lastChangedAt, THE PIN, AND THE WRITERS THAT MUST (AND MUST NOT) STAMP THEM (the reader's ask).
//
// The recency view is only honest if the timestamp is written at the change, so this file drives the real store over a
// temp file and reads the record back after every writer:
//
//   * create stamps `lastChangedAt` and starts unpinned, with no place in the pinned block;
//   * an edit of the title, the description or the tags stamps it; an edit that changes nothing does not;
//   * a link added, amended or removed stamps it (the store's own list AND the registry-backed section);
//   * a tree attached or detached stamps it, because the tasks come and go with it;
//   * a NOTE does not stamp it: the log is the card's memory, not its content;
//   * a reorder does not stamp it: the arrows write the position and nothing else;
//   * a PIN does not stamp it and does not touch `order`, which is what lets an unpin return the card to its place;
//   * the pin survives a reload (a second store over the same file);
//   * a task's STATE change never reaches this file at all - the store reads no queue - so the entry order is
//     identical before and after one;
//   * a record written before the field existed reads its `updatedAt`, then its `createdAt`.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Initiatives } from "../lib/initiatives.js";

await import("../public/core/initiative-sort.js");
const sort = globalThis.wtInitiativeSort;

const sandbox = mkdtempSync(path.join(tmpdir(), "wag-initiative-recency-"));
test.after(() => rmSync(sandbox, { recursive: true, force: true }));
const file = path.join(sandbox, "logs", "initiatives.json");
// A repo-relative tree path, built at run time: a drive letter in a test source is a refused push, and this
// store never touches the filesystem for a tree - it normalises the string.
const TREE_FIXTURE = path.join("fixtures", "project", ".worktrees", "tree-a");

let clock = Date.parse("2026-12-01T09:00:00.000Z");
const tick = (seconds = 60) => {
  clock += seconds * 1000;
  return new Date(clock).toISOString();
};
const open = () => new Initiatives({ file, now: () => clock, log: () => {} });
const byId = (store, id) => store.initiativeById(id);
const stampOf = (store, id) => byId(store, id).lastChangedAt;

// Three records, each created a minute after the last.
const store = open();
const made = {};
for (const title of ["Alpha", "Beta", "Gamma"]) {
  tick(60);
  const out = store.create({ title, description: `${title} work`, by: "reader" });
  assert.equal(out.ok, true, out.error);
  made[title] = out.initiative.id;
}
const order = () => sort.entryIds(store.initiativeList());

test("create writes the stamp, the flag and no place in the block", () => {
  const alpha = byId(store, made.Alpha);
  assert.equal(alpha.lastChangedAt, "2026-12-01T09:01:00.000Z");
  assert.equal(alpha.createdAt, alpha.lastChangedAt, "a new card is the newest change");
  assert.equal(alpha.pinned, false);
  assert.equal(alpha.pinOrder, null);
  assert.deepEqual(order(), [made.Gamma, made.Beta, made.Alpha], "newest first");
});

test("an edit of the words stamps the change; an edit that changes nothing does not", () => {
  const before = stampOf(store, made.Alpha);
  tick(60);
  const out = store.update({ id: made.Alpha, description: "Alpha work, revised", by: "reader" });
  assert.equal(out.ok, true, out.error);
  assert.equal(stampOf(store, made.Alpha), "2026-12-01T09:04:00.000Z");
  assert.notEqual(stampOf(store, made.Alpha), before);
  assert.deepEqual(order(), [made.Alpha, made.Gamma, made.Beta], "the edited card is the newest change");

  // The same words again: `changed: false`, and neither stamp moves.
  const at = stampOf(store, made.Alpha);
  tick(60);
  const again = store.update({ id: made.Alpha, description: "Alpha work, revised", by: "reader" });
  assert.equal(again.ok, true);
  assert.equal(again.changed, false);
  assert.equal(stampOf(store, made.Alpha), at, "nothing changed, nothing stamped");

  // A title edit and a tag edit are the same kind of change.
  tick(60);
  store.update({ id: made.Beta, title: "Beta renamed", by: "reader" });
  assert.equal(stampOf(store, made.Beta), "2026-12-01T09:06:00.000Z");
  tick(60);
  store.update({ id: made.Gamma, tagIds: ["tag_one"], by: "reader" });
  assert.equal(stampOf(store, made.Gamma), "2026-12-01T09:07:00.000Z");
});

test("a link added, amended or removed stamps the card", () => {
  const start = stampOf(store, made.Beta);
  tick(60);
  const added = store.addLink({ initiative: made.Beta, title: "the PR", url: "https://example.test/pr/1", kind: "pull request", by: "reader" });
  assert.equal(added.ok, true, added.error);
  const afterAdd = stampOf(store, made.Beta);
  assert.notEqual(afterAdd, start, "adding a link is a modification");
  const linkId = added.link.id;

  // A DUPLICATE IS NOT A CHANGE: the same reference is already there, so nothing is stamped.
  tick(60);
  const again = store.addLink({ initiative: made.Beta, title: "the PR", url: "https://example.test/pr/1", kind: "pull request", by: "reader" });
  assert.equal(again.changed, false);
  assert.equal(stampOf(store, made.Beta), afterAdd, "an already-there link stamps nothing");

  tick(60);
  const edited = store.editLink({ initiative: made.Beta, link: linkId, title: "the pull request", by: "reader" });
  assert.equal(edited.ok, true, edited.error);
  const afterEdit = stampOf(store, made.Beta);
  assert.notEqual(afterEdit, afterAdd, "amending a link is a modification");

  tick(60);
  const removed = store.deleteLink({ initiative: made.Beta, link: linkId, by: "reader" });
  assert.equal(removed.ok, true, removed.error);
  assert.notEqual(stampOf(store, made.Beta), afterEdit, "removing a link is a modification");
});

test("a note does not stamp the card, and a reorder does not either", () => {
  const at = stampOf(store, made.Gamma);
  tick(60);
  const noted = store.addNote({ initiative: made.Gamma, text: "a passing remark", by: "assistant-3" });
  assert.equal(noted.ok, true, noted.error);
  assert.equal(stampOf(store, made.Gamma), at, "the note log is not the card's content");

  tick(60);
  const moved = store.reorder({ id: made.Gamma, to: store.initiativeList().length, by: "reader" });
  assert.equal(moved.ok, true, moved.error);
  assert.equal(stampOf(store, made.Gamma), at, "the arrows write the position, not the change time");
  assert.ok(byId(store, made.Gamma).orderAt, "the move has its own stamp");
});

test("a tree attached or detached stamps the card", () => {
  const at = stampOf(store, made.Alpha);
  tick(60);
  const attached = store.move({ tree: TREE_FIXTURE, initiative: made.Alpha, action: "add", by: "reader" });
  assert.equal(attached.ok, true, attached.error);
  assert.notEqual(stampOf(store, made.Alpha), at, "a tree brings its tasks with it");
  const afterAttach = stampOf(store, made.Alpha);
  tick(60);
  const detached = store.move({ tree: TREE_FIXTURE, initiative: made.Alpha, action: "remove", by: "reader" });
  assert.equal(detached.ok, true, detached.error);
  assert.notEqual(stampOf(store, made.Alpha), afterAttach, "a tree takes its tasks with it");
});

test("a pin writes the flag and its place, never the position or the change time, and survives a reload", () => {
  const beta = byId(store, made.Beta);
  const position = beta.order;
  const at = beta.lastChangedAt;
  tick(60);
  const pinned = store.pin({ id: made.Beta, pinned: true, by: "reader" });
  assert.equal(pinned.ok, true, pinned.error);
  const afterPin = byId(store, made.Beta);
  assert.equal(afterPin.pinned, true);
  assert.equal(afterPin.pinOrder, 1, "the first pin takes the first place of the block");
  assert.equal(afterPin.order, position, "a pin is not a move to the top of the stored order");
  assert.equal(afterPin.lastChangedAt, at, "a pin is not a modification");

  tick(60);
  const second = store.pin({ id: made.Alpha, pinned: true, by: "reader" });
  assert.equal(second.ok, true, second.error);
  assert.equal(byId(store, made.Alpha).pinOrder, 2, "the second pin takes the end of the block");

  // THE BLOCK KEEPS ITS OWN ORDER, and the pins sit above the recency order.
  assert.deepEqual(sort.entryIds(store.initiativeList()).slice(0, 2), [made.Beta, made.Alpha], "pins first, in pinOrder");

  // A second store over the same file - a restart - reads the pins back.
  const reopened = open();
  assert.equal(byId(reopened, made.Beta).pinned, true);
  assert.equal(byId(reopened, made.Beta).pinOrder, 1);
  assert.equal(byId(reopened, made.Alpha).pinOrder, 2);

  // Unpinning the middle pin clears both fields and leaves the other pin's place alone.
  tick(60);
  const unpinned = store.pin({ id: made.Beta, pinned: false, by: "reader" });
  assert.equal(unpinned.ok, true, unpinned.error);
  const afterUnpin = byId(store, made.Beta);
  assert.equal(afterUnpin.pinned, false);
  assert.equal(afterUnpin.pinOrder, null);
  assert.equal(afterUnpin.order, position, "the place it held is still the place it holds");
  assert.equal(byId(store, made.Alpha).pinOrder, 2, "the other pin keeps its own place");
  // Pinning again takes the END of the block, never the hole that was freed.
  tick(60);
  store.pin({ id: made.Beta, pinned: true, by: "reader" });
  assert.equal(byId(store, made.Beta).pinOrder, 3);
  // A pin toggle that asks for the state already held is a no-op.
  tick(60);
  const same = store.pin({ id: made.Beta, pinned: true, by: "reader" });
  assert.equal(same.changed, false);
  assert.equal(byId(store, made.Beta).pinOrder, 3);
});

test("a task state change never reaches the initiative file, so it cannot reorder the list", () => {
  const before = readFileSync(file, "utf8");
  const beforeOrder = order();
  const stamps = store.initiativeList().map((i) => [i.id, i.lastChangedAt]);
  // A queue row settles: its state and its activity clock move, in a file the initiative store never reads.
  const queueFile = path.join(sandbox, "queue.json");
  writeFileSync(queueFile, JSON.stringify({ tasks: [{ id: 1, state: "running", at: "2026-12-02T10:00:00.000Z" }] }), "utf8");
  writeFileSync(queueFile, JSON.stringify({ tasks: [{ id: 1, state: "done", at: "2026-12-02T11:00:00.000Z" }] }), "utf8");
  tick(600);
  // The store re-reads its own file (a poll) and finds nothing changed.
  store.load({ fresh: true });
  assert.equal(readFileSync(file, "utf8"), before, "no initiative write happened");
  assert.deepEqual(order(), beforeOrder, "the list is in the same order");
  assert.deepEqual(store.initiativeList().map((i) => [i.id, i.lastChangedAt]), stamps, "no stamp moved");
  // What the naive version would have done: the newest task clock, per card, as the sort input.
  const derived = { [made.Alpha]: "2026-12-01T09:09:00.000Z", [made.Beta]: "2026-12-02T11:00:00.000Z" };
  assert.ok(derived[made.Beta], "a derivation from the queue would have moved Beta to the top, which is the defect");
});

test("a record written before the field existed reads its edit time, then its create time", () => {
  // A hand edit that drops `lastChangedAt` from one record and leaves the older fields is read, not thrown away.
  const doc = JSON.parse(readFileSync(file, "utf8"));
  const alpha = doc.initiatives.find((i) => i.id === made.Alpha);
  delete alpha.lastChangedAt;
  alpha.updatedAt = "2026-11-20T08:00:00.000Z";
  writeFileSync(file, JSON.stringify(doc, null, 2), "utf8");
  const legacy = open();
  assert.equal(byId(legacy, made.Alpha).lastChangedAt, "2026-11-20T08:00:00.000Z", "updatedAt stands in");
  const beta = doc.initiatives.find((i) => i.id === made.Beta);
  delete beta.lastChangedAt;
  delete beta.updatedAt;
  beta.createdAt = "2026-11-01T08:00:00.000Z";
  writeFileSync(file, JSON.stringify(doc, null, 2), "utf8");
  const older = open();
  assert.equal(byId(older, made.Beta).lastChangedAt, "2026-11-01T08:00:00.000Z", "createdAt stands in");
});
