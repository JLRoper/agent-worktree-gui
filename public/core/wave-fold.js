// wave-fold.js - which waves the Initiatives tab starts folded, as pure functions with a test beside them.
//
// WHY THIS IS A MODULE OF ITS OWN. Three decisions decide whether a wave's task rows are drawn on a fresh load, and
// each one has a second answer that still looks reasonable on a screen:
//
//   * LATEST MEANS THE HIGHEST POSITION NUMBER. A card's waves are authored in an order the store renumbers 1..n, and
//     the reader's "latest" is the last wave in that order, not necessarily the one the panel marks current. The
//     current mark answers a different question ("where is the work now"), so a card whose current wave is an older
//     one opens BOTH: the highest position and the current one. Folding either away would be the panel choosing one
//     reading of one word, and the reader would have to press to find the wave he meant.
//   * COMPLETE MEANS EVERY TASK IS DONE. Not closed, not quiet, not gated shut: each member row's own state must read
//     `done`. A wave holding a queued, running, parked or ready task has work in it a reader may need, so it stays
//     open. An abandoned task does NOT count as finished: a person's named abandonment is a decision about the work,
//     not the work being done, and a wave whose remaining row was abandoned still owes the reader that row (and says
//     so in place of a state word).
//   * THE FOLD IS COMPUTED ON EVERY LOAD AND NOT REMEMBERED. Nothing here writes a store, a cookie or a claim: the
//     answer is a function of the read in front of it, so the wave that finishes its last task is folded on the next
//     paint without anyone pressing anything. The only memory is the press a reader makes while the tab is open, and
//     that lives in the caller's own page state (public/core/waves-lane.js), never here - a reload starts from the
//     read again.
//
// Published on globalThis as `wtWaveFold`, loaded as a classic script by public/index.html before waves-lane.js, and
// imported by test/wave-fold.test.js - the same load contract public/core/waves-lane.js has. Nothing here touches the
// DOM and nothing here reads a document: every function takes the read and answers plain values.
(function (root) {
  "use strict";

  // The one member state that counts as finished. `abandoned` is not a state a task sits in - it is a named decision
  // recorded beside the row (lib/waves.js) - so it is answered by the member's own field, never by a sixth state word.
  const DONE = "done";

  /** The task rows this wave draws. A read that carried no `members` array holds none, and none is not a guess. */
  function membersOf(wave) {
    return Array.isArray(wave && wave.members) ? wave.members.filter(Boolean) : [];
  }

  /** How many task rows name this wave. The folded line draws this number, so it is counted in one place. */
  function memberCount(wave) {
    return membersOf(wave).length;
  }

  /**
   * Whether a member is finished: its own state reads `done` AND no abandonment is recorded beside it. An abandoned
   * row keeps its old state word in the task record, which is exactly why the flag is read first and the word second.
   */
  function memberIsDone(member) {
    if (!member) return false;
    if (member.abandoned) return false;
    return String(member.state == null ? "" : member.state) === DONE;
  }

  /**
   * Whether every task on this wave is DONE, per the decision above. A wave with no members is NOT complete: nothing
   * on it was done, and its one sentence ("no task names this wave yet") is the only thing it has to say.
   */
  function waveIsComplete(wave) {
    const members = membersOf(wave);
    if (!members.length) return false;
    return members.every(memberIsDone);
  }

  /**
   * The wave with the highest position number, or null when no wave carries a usable position. A tie takes the LATER
   * wave in the card, which is the one the reader's eye calls the last; the store renumbers 1..n on every write, so a
   * tie is a hand-edited file rather than a state the panel creates.
   */
  function latestWaveId(waves) {
    const list = Array.isArray(waves) ? waves : [];
    let best = null;
    let bestPos = -Infinity;
    for (const wave of list) {
      if (!wave || !wave.id) continue;
      const pos = Number(wave.position);
      if (!Number.isFinite(pos) || pos <= 0) continue;
      if (pos >= bestPos) {
        best = String(wave.id);
        bestPos = pos;
      }
    }
    return best;
  }

  /**
   * The default state of one card: the ids of the waves that start folded, in the card's own order. A complete wave
   * folds, EXCEPT the latest (the highest position) and the store's current wave, which open whatever their members
   * say - the first because it is the newest work, the second because the read says it is where the work is.
   */
  function defaultFoldIds(waves, currentId = null) {
    const list = Array.isArray(waves) ? waves : [];
    const latest = latestWaveId(list);
    const current = String(currentId == null ? "" : currentId).trim();
    const out = [];
    for (const wave of list) {
      const id = wave && wave.id ? String(wave.id) : "";
      if (!id || !waveIsComplete(wave)) continue;
      if (latest && id === latest) continue;
      if (current && id === current) continue;
      out.push(id);
    }
    return out;
  }

  /**
   * The key one wave's press is kept under: the initiative AND the wave, because two cards author their own waves and
   * an id that repeats across cards must not fold one card's wave when the reader pressed the other's.
   */
  function foldKey(initiativeId, waveId) {
    return `${initiativeId == null ? "" : String(initiativeId)}::${waveId == null ? "" : String(waveId)}`;
  }

  /** What the reader's press said for one key, or null when he has not pressed this wave. A Map or a plain object. */
  function pressedFold(overrides, key) {
    if (!overrides || !key) return null;
    if (typeof overrides.get === "function") return overrides.has(key) ? Boolean(overrides.get(key)) : null;
    return Object.prototype.hasOwnProperty.call(overrides, key) ? Boolean(overrides[key]) : null;
  }

  /**
   * The ids that draw folded: the default above, with the reader's own press winning where he made one. `overrides`
   * is the caller's page state (a Map of `foldKey` to true = folded), and it is read, never written here - so the
   * default is still computed from the read on every paint, and a wave whose state changed while the tab was open
   * moves to the new default the moment the reader reloads.
   */
  function foldedIdsFor(waves, currentId = null, overrides = null, initiativeId = null) {
    const list = Array.isArray(waves) ? waves : [];
    const defaults = new Set(defaultFoldIds(list, currentId));
    const out = new Set();
    for (const wave of list) {
      const id = wave && wave.id ? String(wave.id) : "";
      if (!id) continue;
      const pressed = pressedFold(overrides, foldKey(initiativeId, id));
      if (pressed === null ? defaults.has(id) : pressed) out.add(id);
    }
    return out;
  }

  root.wtWaveFold = {
    DONE,
    membersOf,
    memberCount,
    memberIsDone,
    waveIsComplete,
    latestWaveId,
    defaultFoldIds,
    foldKey,
    foldedIdsFor,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
