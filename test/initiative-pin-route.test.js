// THE PIN AND THE ORDER, ON THE WIRE (the reader's ask): two writes over a real server and a real store.
//
//   * POST /api/initiatives/pin writes the flag and its place and answers the WHOLE document the next GET would draw,
//     so the tab can paint the block from the answer (the reorder's own contract);
//   * a pin never touches `order` or `lastChangedAt` - that is what lets an unpin return the card to its place;
//   * the block is the order the pins were made in, and the answer carries it plainly (`pinnedBlock`);
//   * an unknown id is a 404, a non-boolean `pinned` is a 400, and an archived record is a refusal with a sentence;
//   * the order in force rides the READ (`orderMode`), the default is recency, and POST /api/settings/initiative-order
//     writes it to config.json - a save is visible on the NEXT read (the memo keys on the mode), and a value outside
//     the two is refused by name rather than stored.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { boot, post, stopBootedPanels } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const sandbox = mkdtempSync(path.join(tmpdir(), "wag-initiative-pin-route-"));
after(() => rmSync(sandbox, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }));
const initiativesFile = path.join(sandbox, "logs", "initiatives.json");
const configFile = path.join(sandbox, "config.json");

const panel = await boot({ dir: sandbox, config: { initiativesFile } });
after(() => panel.stop());
const base = panel.base;
const get = async (route) => {
  const r = await fetch(`${base}${route}`);
  return { status: r.status, json: await r.json() };
};
const view = async () => (await get("/api/initiatives")).json;
const cardOf = (doc, id) => (doc.initiatives || []).find((i) => i.id === id);
const ids = (list) => (Array.isArray(list) ? list.map((i) => i.id) : []);

// The map is the test's subject, not the permission box: `none` makes a create immediate.
const tier = await post(base, "/api/settings/initiative-tier", { body: { tier: "none" } });
assert.equal(tier.status, 200, tier.text);

const made = [];
for (const title of ["Alpha", "Beta", "Gamma"]) {
  const out = await post(base, "/api/initiatives", { body: { title, description: `${title} work` } });
  assert.equal(out.status, 201, out.text);
  made.push(out.json.initiative.id);
}

test("the read carries the order in force and each card's stamp and pin", async () => {
  const doc = await view();
  assert.equal(doc.orderMode.id, "recency", "an install that has never been told enters on last change");
  assert.deepEqual(
    doc.orderMode.modes.map((m) => m.id),
    ["recency", "position"],
    "the header switch's vocabulary is the two the setting validates",
  );
  const alpha = cardOf(doc, made[0]);
  assert.ok(alpha.lastChangedAt, "the stored modification time rides the card");
  assert.equal(alpha.pinned, false);
  assert.equal(alpha.pinOrder, null);
});

test("a pin answers the whole document, in the order the pins were made", async () => {
  const before = cardOf(await view(), made[1]);
  const first = await post(base, "/api/initiatives/pin", { body: { id: made[1], pinned: true } });
  assert.equal(first.status, 200, first.text);
  assert.equal(first.json.changed, true);
  assert.equal(first.json.pinned, true);
  assert.equal(first.json.pinOrder, 1);
  assert.deepEqual(ids(first.json.pinnedBlock), [made[1]], "the block, plainly");
  const afterPin = cardOf(first.json, made[1]);
  assert.equal(afterPin.order, before.order, "a pin is not a move in the stored order");
  assert.equal(afterPin.lastChangedAt, before.lastChangedAt, "a pin is not a modification");

  const second = await post(base, "/api/initiatives/pin", { body: { id: made[2], pinned: true } });
  assert.equal(second.status, 200, second.text);
  assert.equal(second.json.pinOrder, 2, "the second pin takes the end of the block");
  assert.deepEqual(ids(second.json.pinnedBlock), [made[1], made[2]], "the block keeps its own order");

  // The next GET draws the same block (a pin is not answered from a memo built before it). The document is in the
  // STORE's order - the block's own order is the page's composition, from `pinOrder` - so the read names both.
  const doc = await view();
  assert.deepEqual(
    doc.initiatives.filter((i) => i.pinned === true).map((i) => [i.id, i.pinOrder]).sort((a, b) => a[1] - b[1]),
    [
      [made[1], 1],
      [made[2], 2],
    ],
  );

  // The same state again is a no-op.
  const same = await post(base, "/api/initiatives/pin", { body: { id: made[1], pinned: true } });
  assert.equal(same.status, 200, same.text);
  assert.equal(same.json.changed, false);
});

test("an unpin clears the place and leaves the other pins alone", async () => {
  const out = await post(base, "/api/initiatives/pin", { body: { id: made[1], pinned: false } });
  assert.equal(out.status, 200, out.text);
  const card = cardOf(out.json, made[1]);
  assert.equal(card.pinned, false);
  assert.equal(card.pinOrder, null);
  assert.deepEqual(ids(out.json.pinnedBlock), [made[2]], "the other pin keeps the block");
  assert.equal(cardOf(out.json, made[2]).pinOrder, 2, "its own place is untouched");
});

test("a bad pin is refused by name, and an archived record is refused with a sentence", async () => {
  const unknown = await post(base, "/api/initiatives/pin", { body: { id: "init_nope", pinned: true } });
  assert.equal(unknown.status, 404, unknown.text);

  const noId = await post(base, "/api/initiatives/pin", { body: { pinned: true } });
  assert.equal(noId.status, 400, noId.text);

  const wrongType = await post(base, "/api/initiatives/pin", { body: { id: made[0], pinned: "yes" } });
  assert.equal(wrongType.status, 400, wrongType.text);
  assert.match(wrongType.json.error, /pinned is true/);

  const archived = await post(base, "/api/initiatives/archive", { body: { id: made[0] } });
  assert.equal(archived.status, 200, archived.text);
  const pinnedArchived = await post(base, "/api/initiatives/pin", { body: { id: made[0], pinned: true } });
  assert.equal(pinnedArchived.status, 400, pinnedArchived.text);
  assert.match(pinnedArchived.json.error, /archived - restore it before pinning it/);
});

test("the order in force is saved in config and the next read says so", async () => {
  const saved = await post(base, "/api/settings/initiative-order", { body: { mode: "position" } });
  assert.equal(saved.status, 200, saved.text);
  assert.equal(saved.json.mode, "position");
  assert.equal(saved.json.orderMode.label, "by position");
  // The document the tab draws answers the new mode on its next read, not four seconds later or after a restart.
  const doc = await view();
  assert.equal(doc.orderMode.id, "position", "the memo is not answered across a mode change");
  assert.equal(doc.orderMode.label, "by position");
  // The file is where rule 6 keeps it.
  assert.equal(existsSync(configFile), true);
  assert.equal(JSON.parse(readFileSync(configFile, "utf8")).initiativeOrder, "position");

  const bad = await post(base, "/api/settings/initiative-order", { body: { mode: "alphabetical" } });
  assert.equal(bad.status, 400, bad.text);
  assert.match(bad.json.error, /recency, position/);
  assert.equal(JSON.parse(readFileSync(configFile, "utf8")).initiativeOrder, "position", "a refused mode writes nothing");
  assert.equal((await view()).orderMode.id, "position", "and leaves the order in force alone");

  // Back to the entry order, so the read and the file agree at the end of the run.
  const back = await post(base, "/api/settings/initiative-order", { body: { mode: "recency" } });
  assert.equal(back.status, 200, back.text);
  assert.equal((await view()).orderMode.id, "recency");
});
