// focus-history.js - the ledger Ctrl+P and Ctrl+Shift+P walk.
//
// WHY THIS IS A MODULE. The walk's arithmetic has to be exactly one thing, and every one of its rules can be broken
// by a small rewrite. The reader's decisions are:
//
//   * repeated Ctrl+P goes one stop FURTHER BACK through a most-recently-focused ledger - so a walk stop must NOT
//     reorder the ledger. (A page that recorded its own landing would move the box to the front and three boxes
//     would toggle between two of them forever, never reaching the third.)
//   * the box the walk stops on becomes the head - so two boxes toggle on one press each way, and the next press
//     still continues from where the walk stands.
//   * Ctrl+Shift+P walks forward toward the head, and both ends wrap.
//   * a stop is every text box that took focus (input, textarea, contenteditable), most recent first, deduped, and
//     the ledger is capped at 100 and kept per browser.
//
// The order and the cursor are therefore two different things here: `record` writes the order and only a real
// focus calls it; `next`/`prev`/`walk` read it and move a cursor. A test pins each rule without a DOM.
//
// NO DOM IN THIS FILE. It never reads `document`, never looks at a rect and never resolves a key to a box: the page
// (public/assistant.js) owns that, and hands this module a plain entry. `storage` is passed in rather than reached
// for, the way public/core/hot-agent-list.js takes it, so this file imports into a node test with no browser.
//
// THE ENTRY. `{key, thread, assistant, role, origin}`. `key` is the box's stable address: its id when the page gave
// it one (every id the panel writes for a text box is unique in the document), else its card's `data-thread` plus its
// role in that card (`reply`, `draft`, `qtext`, `pad`, ...). The stable key is what makes a stop one stop - a card
// that repaints and a float that is closed and reopened still hold the same key, so the ledger can outlive the nodes.
//
// `origin` is WHOSE BOX IT IS, and it is the one field the walk is allowed to filter on (queue row 1624). A text box
// drawn inside a turn carries that turn's own origin - the word on the purple chip its head draws (public/turns.js
// `turnSource`): "assistant-spawn", "assistant-wake", "watchdog", "assistant-to", "subagent-delivery", ... A box
// outside every turn - a card's composer, the board's prompt field - carries "" (and a reader's own turn, if a page
// ever names it, "reader"). THE WALK IS THE READER'S RECENT INPUTS, so a box the reader did not type in is never a
// stop: a non-human origin is refused at RECORD time (so it never enters the ledger, and the 100-stop cap is spent
// on the reader's own boxes) and dropped by `clean` (so a ledger written before that rule heals the first time this
// browser reads it). `isHumanOrigin` is that one predicate, and it is deliberately the only DOM-free half: what a
// turn's origin IS comes from the page, which owns the DOM.
//
// Published on globalThis as `wtFocusHistory`, loaded as a classic script by public/index.html before assistant.js,
// and imported by test/focus-history.test.js.
(function (root) {
  "use strict";

  // The reader's own key and cap: this browser's walk, and the hundred newest stops.
  const KEY = "wtgui.focusWalk";
  const CAP = 100;

  // WHOSE BOXES THE WALK VISITS. "" is every box outside a turn (a card's composer, the board's prompt, the assistant's
  // own panels) and "reader" is a turn the reader's own hand started, if a page ever records one; every OTHER origin is
  // a turn the assistant, a wake, a question, a watch or another seat started, and that box is not the reader's.
  const HUMAN_ORIGINS = new Set(["", "reader", "human"]);

  /** Is this box the reader's own - the one question the ledger asks of an entry before it becomes, or stays, a stop? */
  function isHumanOrigin(origin) {
    return HUMAN_ORIGINS.has(String(origin || "").trim().toLowerCase());
  }

  // The two shapes a key can have. An id is unique across the document, so it needs no owner; a thread key carries
  // its card's thread and the box's role in that card, split on the LAST colon so a thread with a colon in it (a
  // subagent's id does) still answers the right role.
  const ID_PREFIX = "id:";
  const THREAD_PREFIX = "thread:";

  /** The stable address of a text box: its id, else its card's thread plus its role. Null when it has neither. */
  function stopKey({ id = "", thread = "", role = "" } = {}) {
    const own = String(id || "").trim();
    if (own) return ID_PREFIX + own;
    const t = String(thread || "").trim();
    const r = String(role || "").trim();
    if (t && r) return `${THREAD_PREFIX}${t}:${r}`;
    return null;
  }

  /** A key taken apart again, for the page that has to find the box. An unreadable key answers three blanks. */
  function keyParts(key) {
    const text = String(key || "");
    const none = { id: "", thread: "", role: "" };
    if (text.startsWith(ID_PREFIX)) return { id: text.slice(ID_PREFIX.length), thread: "", role: "" };
    if (!text.startsWith(THREAD_PREFIX)) return none;
    const rest = text.slice(THREAD_PREFIX.length);
    const cut = rest.lastIndexOf(":");
    if (cut < 0) return none;
    const thread = rest.slice(0, cut);
    const role = rest.slice(cut + 1);
    return thread && role ? { id: "", thread, role } : none;
  }

  /** One entry, normalised: a plain record the ledger can be written back as JSON, or null when it names no box. */
  function cleanEntry(entry) {
    if (!entry || typeof entry !== "object") return null;
    const key = String(entry.key || "").trim();
    if (!key) return null;
    return {
      key,
      thread: String(entry.thread || ""),
      assistant: String(entry.assistant || ""),
      role: String(entry.role || ""),
      origin: String(entry.origin || ""),
    };
  }

  /**
   * A whole ledger, normalised: entries with no key dropped, a non-human box dropped (see `isHumanOrigin` - this is
   * where a ledger written before queue row 1624 heals itself, on the first read), a repeated key kept once (the
   * FIRST, because the ledger is most-recent-first and a repeat can only ever be a stale copy behind its head), and
   * the list capped.
   */
  function clean(list) {
    const out = [];
    const seen = new Set();
    for (const raw of Array.isArray(list) ? list : []) {
      const entry = cleanEntry(raw);
      if (!entry || !isHumanOrigin(entry.origin) || seen.has(entry.key)) continue;
      seen.add(entry.key);
      out.push(entry);
      if (out.length >= CAP) break;
    }
    return out;
  }

  /**
   * A box took focus: it becomes the head of the ledger, in front of everything else, without doubling. A box that
   * was already in the ledger is MOVED here, and everything else keeps its relative order. Returns a new list - the
   * caller decides when to write it, which is what keeps the writing in one place on the page.
   *
   * A BOX THE READER DID NOT TYPE IN IS NOT A STOP (queue row 1624): an entry whose origin is a turn's own - the
   * assistant, a wake, a watch, a question, another seat - leaves the ledger exactly as it was, so the turn can never
   * spend one of the hundred stops and the page's own refusal at the DOM is not the only line of defence.
   */
  function record(list, entry) {
    const one = cleanEntry(entry);
    if (one && !isHumanOrigin(one.origin)) return clean(list);
    const rest = clean(list).filter((x) => !one || x.key !== one.key);
    return clean(one ? [one, ...rest] : rest);
  }

  /** Where a key stands in the ledger, or -1. */
  function indexOf(list, key) {
    const want = String(key || "");
    return clean(list).findIndex((entry) => entry.key === want);
  }

  /** One index wrapped into 0..length-1 - the arithmetic BOTH ends use. An empty ledger answers -1. */
  function wrap(at, length) {
    const n = Math.trunc(Number(length) || 0);
    if (n <= 0) return -1;
    const i = Math.trunc(Number(at) || 0);
    return ((i % n) + n) % n;
  }

  /**
   * One step through the ledger, from the cursor `at` the walk is standing on. `dir` +1 is Ctrl+P (back, toward the
   * OLDER stops) and -1 is Ctrl+Shift+P (forward, toward the head). The step is taken from `at` and the WRAP is the
   * only thing that makes either end special - so a press never stays where it was unless the ledger holds one entry.
   */
  function step(list, at, dir) {
    const items = clean(list);
    if (!items.length) return { at: -1, entry: null };
    const n = items.length;
    const from = wrap(at, n);
    const to = wrap(from + (Number(dir) < 0 ? -1 : 1), n);
    return { at: to, entry: items[to] };
  }

  /** Ctrl+P: one stop FURTHER BACK. */
  const next = (list, at) => step(list, at, 1);

  /** Ctrl+Shift+P: one stop forward, toward the head. */
  const prev = (list, at) => step(list, at, -1);

  /**
   * The same walk, but a stop that does not resolve is STEPPED OVER rather than landed on: `resolves(entry, at)` is
   * the page's one question ("is there a box for this key, and can it be opened?"), and the first stop that answers
   * yes is the one a press takes. A ledger where nothing resolves answers {at: -1, entry: null} - a press that lands
   * nowhere says so instead of focusing a dead box - and the keys it passed are listed in `skipped`.
   */
  function walk(list, at, dir, resolves) {
    const items = clean(list);
    if (!items.length) return { at: -1, entry: null, skipped: [] };
    const can = typeof resolves === "function" ? resolves : () => true;
    const n = items.length;
    const start = wrap(at, n);
    const skipped = [];
    let i = start;
    for (let tries = 0; tries < n; tries += 1) {
      i = wrap(i + (Number(dir) < 0 ? -1 : 1), n);
      const entry = items[i];
      if (can(entry, i)) return { at: i, entry, skipped };
      skipped.push(entry.key);
    }
    return { at: -1, entry: null, skipped };
  }

  /** The ledger as this browser holds it. Unreadable storage, or unreadable JSON, is an empty ledger - never a throw. */
  function read(storage) {
    let raw = null;
    try {
      raw = storage && typeof storage.getItem === "function" ? storage.getItem(KEY) : null;
    } catch {
      return [];
    }
    if (!raw) return [];
    try {
      return clean(JSON.parse(raw));
    } catch {
      return [];
    }
  }

  /** Write the ledger; returns what the page still holds. A refusing browser answers the list it was handed. */
  function write(storage, list) {
    const items = clean(list);
    try {
      if (storage && typeof storage.setItem === "function") storage.setItem(KEY, JSON.stringify(items));
    } catch {
      /* the in-memory list is the walk's own; a browser that refuses storage only loses it on reload */
    }
    return items;
  }

  root.wtFocusHistory = {
    KEY,
    CAP,
    isHumanOrigin,
    stopKey,
    keyParts,
    cleanEntry,
    clean,
    record,
    indexOf,
    wrap,
    step,
    next,
    prev,
    walk,
    read,
    write,
  };
})(globalThis);
