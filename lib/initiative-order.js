// THE READER'S ORDER: where a card sits in the list, and the two archived writes that keep that place.
//
// Cut out of lib/initiatives.js (row 520; the module-separation plan's entry 20) so an order change lands in a
// different file from the store, its writers and the note log. The block is verbatim from lib/initiatives.js at
// f8c0b8f8, lines 987-1084 of a 1,085-line blob (98 lines, sha256
// 702342463eb2342226b917455d8c07fd5bea94c2d26e0b3334c2a63715deb46f), and lib/initiatives.js extends this class, so
// no caller changed and no `this.` was rewritten.
//
// WHY ARCHIVE AND RESTORE MOVE WITH REORDER. The card gives this cut as 1,012-1,109 (98 lines) on the 1,109-line blob
// it was written from, and names it "the reader's order". That range is the order banner through the end of `restore`:
// archive leaves the number alone on purpose - it is "the position the card returns to" - and restore puts the record
// back "at the number it went away with - the place it held in the list the reader had". The three methods write one
// number and read it back, so they are one block; on this base the block is 98 lines too, one line higher than the
// card's numbers after row 519's tag cut.
//
// THE ONE DIRECTION MATTERS: this module imports nothing from lib/initiatives.js. It reads only `this` - the document,
// the save, the refusal and the log the store's constructor owns. It extends InitiativeTagOps because a class has one
// `extends` clause and lib/initiatives.js has to inherit both prototype layers through one parent; no method here
// reads a tag.
//
// `nowIso` MOVES WITH THE BLOCK. It is the one module-level name the three methods read, and defining it here keeps the
// import one-way. lib/initiatives.js imports it back, so the store's own writers still have the one definition.

import { InitiativeTagOps } from "./initiative-tag-ops.js";

export const nowIso = (now = Date.now()) => new Date(now).toISOString();

export class InitiativeOrder extends InitiativeTagOps {
  // ---- the reader's order -----------------------------------------------------------------------------------------

  // MOVE ONE ACTIVE INITIATIVE to a 1-based position. `to` is the index in the ACTIVE list the tab draws - the same
  // contract the waves route answers with (POST /api/waves/move) - and the numbers are seeded from the list as it
  // stands on the first move, so the ten cards do not rearrange themselves when one of them is moved.
  reorder({ id = "", to = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.initiatives.find((i) => i.id === String(id || "")) || null;
    if (!rec) return { ok: false, notFound: true, error: `no such initiative: ${id || "(none)"}` };
    if (rec.archivedAt) return { ok: false, error: `"${rec.title}" is archived - restore it before moving it in the list` };
    const active = this.initiativeList();
    const index = active.findIndex((i) => i.id === rec.id);
    if (index < 0) return { ok: false, error: `"${rec.title}" is not in the active list` };
    const wanted = Number(to);
    if (!Number.isInteger(wanted)) return { ok: false, error: "a move needs `to`, the 1-based position the initiative should end at" };
    const target = Math.min(Math.max(wanted, 1), active.length);
    const numbered = (list) => list.map((i, at) => ({ id: i.id, position: at + 1 }));
    if (index === target - 1) {
      return { ok: true, changed: false, to: target, order: numbered(active), file: this.file };
    }
    // THE SEQUENCE. The full list is the new active order with every archived record back at the slot it holds, so a
    // record's number is still the place Restore returns it to. Everything is renumbered 1..n in ONE write, exactly
    // the way the wave lane renumbers its records: no duplicate numbers, no holes, and one atomic document.
    const full = this.sortedInitiatives(this.doc.initiatives);
    const slots = full.map((i, at) => ({ i, at })).filter((x) => Boolean(x.i.archivedAt));
    const next = active.slice();
    const [moved] = next.splice(index, 1);
    next.splice(target - 1, 0, moved);
    const merged = next.slice();
    for (const { i, at } of slots) merged.splice(Math.min(at, merged.length), 0, i);
    const numbers = new Map(merged.map((i, at) => [i.id, at + 1]));
    const at = nowIso(this.now());
    const actor = String(by || "reader");
    this.doc.initiatives = this.doc.initiatives.map((i) => {
      const order = numbers.get(i.id);
      if (order == null) return i;
      // The moved record carries who moved it and when. The rest only take their new number: those fields describe a
      // press the reader did not make, and a stamp copied onto ten records would make the history unreadable.
      if (i.id === moved.id) return { ...i, order, orderAt: at, orderBy: actor };
      return i.order === order ? i : { ...i, order };
    });
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the move was not saved: ${wrote.error}` };
    }
    this.log(`initiatives: moved "${rec.title}" (${rec.id}) to position ${target} of ${active.length} by ${actor}`);
    return { ok: true, changed: true, to: target, order: numbered(this.initiativeList()), file: this.file };
  }

  // ---- the pinned block ----------------------------------------------------------------------------------------

  // PIN ONE INITIATIVE, OR TAKE THE PIN OFF. A pin is a FLAG with its own place in the pinned block, never a move to
  // the top of the stored order - and it deliberately writes neither of the two fields that decide where the card
  // sits in the list:
  //
  //   * `order` is untouched, so unpinning returns the card to the place it held in the positional list (the tab's
  //     own entry sequence still names it, and the position mode never stopped holding the number);
  //   * `lastChangedAt` is untouched, so a pin does not make an old card "new" and an unpinned card returns to its
  //     place in the recency order too. A pin is the reader's bookmark, not a modification of the work.
  //
  // THE PLACE IS THE END OF THE BLOCK: one past the highest number in use. That is what makes the pinned block keep
  // its own order - the order the reader pinned them in - and a second pin can never swap two cards that are already
  // pinned. Unpinning clears the number rather than renumbering, so a later pin takes the end of the block again.
  pin({ id = "", pinned = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.initiatives.find((i) => i.id === String(id || "")) || null;
    if (!rec) return { ok: false, notFound: true, error: `no such initiative: ${id || "(none)"}` };
    // An archived record is drawn by the Archived view, which has no list to pin above; restoring it first is the
    // reader's one path back and keeps the put-away card exactly as it went away.
    if (rec.archivedAt) return { ok: false, error: `"${rec.title}" is archived - restore it before pinning it` };
    const want = pinned === undefined ? rec.pinned !== true : pinned === true;
    if (want === (rec.pinned === true)) {
      return { ok: true, changed: false, initiative: rec, file: this.file };
    }
    let pinOrder = null;
    if (want) {
      const highest = this.doc.initiatives.reduce(
        (max, i) => (i.pinned === true && Number.isInteger(i.pinOrder) && i.pinOrder > max ? i.pinOrder : max),
        0,
      );
      pinOrder = highest + 1;
    }
    const next = { ...rec, pinned: want, pinOrder };
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? next : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the pin was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    const actor = String(by || "reader");
    this.log(`initiatives: ${want ? `pinned "${rec.title}" (${rec.id}) at place ${pinOrder} of the pinned block` : `unpinned "${rec.title}" (${rec.id})`} by ${actor}`);
    return { ok: true, changed: true, initiative: next, file: this.file };
  }

  // ---- archived: put away, not deleted ----------------------------------------------------------------------------

  // PUT AN INITIATIVE AWAY. The liveness check is the caller's (routes/initiatives.js `archiveBlockers`, which reads
  // the wave fold's own rule), because only the route holds the waves and the queues; this write touches exactly two
  // fields and leaves every tree record, every wave and every task link exactly where it is, so Restore has nothing to
  // rebuild. The number is untouched on purpose: it is the position the card returns to.
  archive({ id = "", by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.initiatives.find((i) => i.id === String(id || "")) || null;
    if (!rec) return { ok: false, notFound: true, error: `no such initiative: ${id || "(none)"}` };
    if (rec.archivedAt) return { ok: true, changed: false, initiative: rec, file: this.file };
    const at = nowIso(this.now());
    const actor = String(by || "reader");
    const next = { ...rec, archivedAt: at, archivedBy: actor };
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? next : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the archive was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(`initiatives: archived "${rec.title}" (${rec.id}) by ${actor}`);
    return { ok: true, changed: true, initiative: next, file: this.file };
  }

  // PUT IT BACK, at the number it went away with - the place it held in the list the reader had.
  restore({ id = "", by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.initiatives.find((i) => i.id === String(id || "")) || null;
    if (!rec) return { ok: false, notFound: true, error: `no such initiative: ${id || "(none)"}` };
    if (!rec.archivedAt) return { ok: true, changed: false, initiative: rec, file: this.file };
    const next = { ...rec, archivedAt: null, archivedBy: null };
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? next : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the restore was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(`initiatives: restored "${rec.title}" (${rec.id}) by ${String(by || "reader")}`);
    return { ok: true, changed: true, initiative: next, file: this.file };
  }
}
