// header-buttons.js - whether the floating header draws each of its buttons.
//
// WHY THIS IS A MODULE. One switch per topbar control has two readers that have to agree: the page's paint
// (public/app.js, which decides whether a control is drawn) and the Settings > General row that writes it
// (public/index.html + public/app.js). The keys, the defaults and the read live here once, the way
// public/core/active-button.js owns the Active agents switch, so a row cannot save a value a paint then reads
// differently - and test/header-buttons-toggle.test.js drives this same file, so a default and a stored choice
// are asked by name rather than inferred from the page.
//
// SETTINGS IS NOT IN THE LIST. Every OTHER button in the topbar is: Assistant, the Hot Agent search, Clarify,
// Collisions, Permissions, Deliverables, Bugs, Review, Mark all reviewed and Collapse all. The Active agents button is
// also a header control with a switch, but its switch already exists and owns its own stored key
// (public/core/active-button.js, `wtgui.activeButton`), so it is deliberately not duplicated here. The two
// modules are read together by the page and a reader finds both rows on Settings > General.
//
// ON IS THE DEFAULT, except REVIEW: the reader asked for the review lane's button to ship OFF for a fresh
// profile, and a stored choice still wins. `read` returns the default only when the key is absent, blank,
// unreadable or a word this build does not understand; "1"/"true"/"on" is on and "0"/"false"/"off" is off.
//
// HIDDEN MEANS ABSENT, never a grey placeholder and never a reserved slot: the paint sets the element's `hidden`
// attribute, public/chrome.css removes it from the flex row (so the bar leaves no gap), and the button's own
// keyboard chord asks this module before it does anything. A hidden control whose chord still fired would be a
// control the reader cannot see but can still trip.
(function (root) {
  "use strict";

  const KEY_PREFIX = "wtgui.header.";

  // ORDER IS THE BAR'S ORDER, apart from the Active agents button (between Assistant and the search), which has
  // its own module as the header comment explains. `managed` buttons are drawn by a painter that also has a
  // non-setting reason to hide them, so the generic apply() leaves them to that painter.
  const BUTTONS = [
    { id: "btn-assistant", key: "assistant", label: "Assistant", def: true },
    { id: "ha-search-open", key: "search", label: "Hot Agent search", def: true },
    { id: "btn-clarify", key: "clarify", label: "Clarify", def: true },
    { id: "btn-collisions", key: "collisions", label: "Collisions", def: true },
    { id: "btn-permissions", key: "permissions", label: "Permissions", def: true },
    { id: "btn-deliver", key: "deliverables", label: "Deliverables", def: true },
    { id: "btn-bugs", key: "bugs", label: "Bugs", def: true },
    { id: "btn-review", key: "review", label: "Review", def: false },
    // Drawn only while the Review filter is on and the lane has rows (public/app.js paintReviewChip), so this
    // switch can only hide it further. `managed` keeps the first paint from briefly revealing it on a fresh page.
    { id: "btn-review-all", key: "review-all", label: "Mark all reviewed", def: true, managed: true },
    { id: "btn-collapse-all", key: "collapse-all", label: "Collapse all", def: true },
  ];

  const BY_ID = new Map(BUTTONS.map((b) => [b.id, b]));
  const BY_KEY = new Map(BUTTONS.map((b) => [b.key, b]));

  /** The record for one button id or key, or null. */
  function spec(idOrKey) {
    return BY_ID.get(String(idOrKey || "")) || BY_KEY.get(String(idOrKey || "")) || null;
  }

  /** The storage key one button's switch is written under. */
  function keyOf(idOrKey) {
    const s = spec(idOrKey);
    return s ? `${KEY_PREFIX}${s.key}` : "";
  }

  // The stored value as a switch. A stored "1"/"true"/"on" is on, "0"/"false"/"off" is off, and anything else
  // (absent, blank, unreadable, a word another build wrote) is the button's DEFAULT. The default is never guessed
  // from the string's truthiness: "off" is truthy and must mean off.
  function norm(value, def = true) {
    if (value == null) return Boolean(def);
    const text = String(value).trim().toLowerCase();
    if (!text) return Boolean(def);
    if (text === "1" || text === "true" || text === "on") return true;
    if (text === "0" || text === "false" || text === "off") return false;
    return Boolean(def);
  }

  /**
   * One button's switch as this browser holds it. `storage` is passed in (window.localStorage, or a test stub)
   * rather than read off a global, which is what keeps the module importable by a server test with no DOM.
   */
  function read(storage, idOrKey) {
    const s = spec(idOrKey);
    if (!s) return true;
    if (!storage || typeof storage.getItem !== "function") return s.def;
    let raw = null;
    try {
      raw = storage.getItem(`${KEY_PREFIX}${s.key}`);
    } catch {
      return s.def; // a browser that refuses storage answers the default, not an error the page has to catch
    }
    return norm(raw, s.def);
  }

  /** Write one value; returns what was stored. A refusing browser answers the value it would have held. */
  function write(storage, idOrKey, on) {
    const s = spec(idOrKey);
    if (!s) return false;
    const value = Boolean(on);
    try {
      storage?.setItem?.(`${KEY_PREFIX}${s.key}`, value ? "1" : "0");
    } catch {
      /* the value still applies for this page, and the row's own note says where it is saved */
    }
    return value;
  }

  function store() {
    try {
      return root.localStorage || null;
    } catch {
      return null;
    }
  }

  /** The live answer for one button, read from this browser's storage on every call. */
  function on(idOrKey, storage) {
    return read(storage === undefined ? store() : storage, idOrKey);
  }

  /** Whether the control is ABSENT (the inverse the paint and a test both read). */
  function hidden(idOrKey, storage) {
    return !on(idOrKey, storage);
  }

  /**
   * Apply every non-managed switch to the document: one `hidden` attribute per control, so the flex row drops the
   * element and its gap with it. Returns the readings it wrote, for a test or a diagnostics line. A missing element
   * is skipped rather than invented.
   */
  function apply(storage, doc) {
    const s = storage === undefined ? store() : storage;
    const d = doc || root.document;
    const out = [];
    if (!d || typeof d.getElementById !== "function") return out;
    for (const b of BUTTONS) {
      if (b.managed) continue;
      const el = d.getElementById(b.id);
      if (!el) continue;
      el.hidden = hidden(b.id, s);
      out.push({ id: b.id, hidden: el.hidden });
    }
    return out;
  }

  root.wtHeaderButtons = { KEY_PREFIX, BUTTONS, spec, keyOf, norm, read, write, on, hidden, apply };

  // One global helper for the keyboard handlers, so a chord asks the same module the paint does. A page whose
  // module failed to load answers "on", which is the old behaviour rather than a dead shortcut.
  root.headerButtonOn = (idOrKey) => (root.wtHeaderButtons ? on(idOrKey) : true);
})(globalThis);
