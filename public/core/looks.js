// core/looks.js - the panel's LOOKS, in one place: what the server holds, what this browser cached, and which of
// the two is the truth.
//
// WHY THIS FILE EXISTS. Seven settings are the reader's picture of the WHOLE panel rather than of one tab: the
// project theme colours (Ctrl+click a project's title row), the console's text size and weight (Settings > Display),
// the console's row spacing, the add-agent bar's green and its place, and the command card's seven numbers (its side
// margin, the padding inside it, its blank lines and the console text's own inset). All of them were stored in
// localStorage only, and localStorage is per ORIGIN: 0.0.0.0, localhost and 127.0.0.1 are three separate stores, and
// a browser that keeps no site data has none. So a reader who reopened the board after a restart - from another
// address, or in another browser - found the colours gone, the console back at 11.5px, the add-agent bar back at the
// top of the list and the command card flush again. They live in config.json now (`looks`), ride every snapshot as
// `settings.looks`, and are written by POST /api/settings/looks (routes/settings.js). This file is the page's half
// of that contract:
//
//   1. THE SERVER WINS. An answer that carries a record is painted, and the cache is overwritten with it. A cache is
//      never compared with the server and never merged: two records would be two answers to "what colour is this
//      project", and the one in config.json is the one every browser and the reader's own file agree on.
//   2. THE CACHE IS FOR THE FIRST FRAME ONLY. public/app.js still loads every value out of localStorage while the
//      page is being built, so a reload paints the reader's look before the socket answers. That is the whole of its
//      remaining job; every write below refreshes it so the next first frame is right too. Nothing reads it AGAIN
//      after the first frame, which is what stops a reconnect from putting a stale cache back on the page.
//   3. THE ONE-TIME ADOPTION, PER NAME. `settings.looks === null` means config.json has no record at all (not "no
//      colours" - see lib/looks.js), and a browser that still has the old keys posts them ONCE with `adopt: true`.
//      The same rule holds for a NAME: a record written before the add-agent bar's green and the command card's
//      numbers existed holds the first four only (`settings.looksHeld` names them), so those three names may be
//      adopted from this browser's cache once while the four keep the values the file already has. The route writes
//      an adopted name only while the record still does not hold it, so two browsers opening at once end on one
//      record: the loser is handed the winner's values and paints those.
//   4. A NAME THE FILE DOES NOT HOLD IS NOT PAINTED. The other half of the same rule: the record is always a COMPLETE
//      one (lib/looks.js), so painting it whole would put the compiled defaults over the reader's own saved bar and
//      card on the first frame after the upgrade. Only the names `looksHeld` lists are painted from the server; the
//      rest stay on the cache until the adoption has stored them.
//
// WHAT IT TOUCHES. Nothing at load: this is a classic script loaded before public/settings.js and public/app.js, and
// every name it uses (`state`, the appliers, the storage, apiFetch) is read when a function is CALLED. That is the same
// contract public/board/anchor.js keeps, and it is what lets the shell load this file early without an ordering trap.
//
// Published on globalThis as `wtLooks`. test/looks.test.js drives it over a small page: the paint from a server record
// with an EMPTY cache, and the adoption's one post. test/looks-display-persist.test.js drives the three names this
// row added - the bar's green and place and the command card's numbers - across a REAL node restart.
(function (root) {
  "use strict";

  // The eight values, and the key this browser has cached each under. The hue key is the one public/app.js has always
  // written (`PROJECT_HUE_KEY`), and the rest are the Display tab's own keys.
  const KEYS = Object.freeze({
    projectHues: "wm.projectHues",
    termSize: "wtgui.termSize",
    termWeight: "wtgui.termWeight",
    conRowSpace: "wtgui.conRowSpace",
    addBarBright: "wtgui.addbar",
    addBarTop: "wtgui.addbarTop",
    cmdLook: "wtgui.cmdLook",
    theme: "wtgui.theme",
  });
  const FIELDS = Object.freeze(Object.keys(KEYS));
  const ROUTE = "/api/settings/looks";
  const CMD_LOOK_DEFAULTS = Object.freeze({ rows: 2, side: 0, pad: 8, padTop: 0, padBottom: 0, blank: 0, con: 10 });
  const DEFAULTS = Object.freeze({
    termSize: 11.5,
    termWeight: "400",
    conRowSpace: 1.5,
    addBarBright: 40,
    addBarTop: true,
    cmdLook: CMD_LOOK_DEFAULTS,
    theme: "slate",
  });

  // A storage that refuses to be read is no storage at all (a locked-down browser throws on the property itself).
  function store(wanted) {
    try {
      return wanted || root.localStorage || null;
    } catch {
      return null;
    }
  }

  function readKey(key, storage) {
    try {
      return store(storage).getItem(key);
    } catch {
      return null;
    }
  }

  function writeKey(key, value, storage) {
    try {
      store(storage).setItem(key, String(value));
      return true;
    } catch {
      /* the colour lasts this tab only: the page still paints it, the next reload takes the server's */
      return false;
    }
  }

  // The command card is one object under one key, and the page's readers hand it back as the seven numbers they
  // paint. A cache written by an older page has all seven; one written by hand may not, so a missing row is filled
  // from the compiled default rather than handed to a CSS variable as `undefined`.
  function cmdLookOf(value) {
    const out = { ...CMD_LOOK_DEFAULTS };
    if (!value || typeof value !== "object") return out;
    for (const key of Object.keys(out)) {
      const n = Number(value[key]);
      if (Number.isFinite(n)) out[key] = n;
    }
    return out;
  }

  /** The server's record as the paint needs it, or null when the server has none. */
  function fromServer(looks) {
    if (!looks || typeof looks !== "object" || Array.isArray(looks)) return null;
    return {
      projectHues: wtThemeHue.from(looks.projectHues || {}),
      // The appliers validate each number against the control that shows it (applyTermStyle falls back to 11.5/400,
      // applyConRowSpace clamps, applyCommandCardLook clamps every row), so a hand-edited config cannot put a value on
      // screen the file cannot describe. One reading of a value, in the function that paints it.
      termSize: looks.termSize,
      termWeight: looks.termWeight,
      conRowSpace: looks.conRowSpace,
      addBarBright: looks.addBarBright,
      addBarTop: looks.addBarTop,
      cmdLook: cmdLookOf(looks.cmdLook),
      theme: looks.theme,
    };
  }

  /**
   * What this browser is painting right now: the hue map out of the cache, and the numbers out of the same readers
   * the paint uses (`termSize`, `termWeight`, `conRowSpace`, `addBarBrightnessSetting`, `addBarAtTop`, `cmdLook` and
   * `themeSetting` in public/app.js / public/settings.js). `has` is whether the cache carries ANY of the eight keys - a browser that has never been used
   * must adopt nothing, or a fresh tab would freeze the defaults onto a server another browser's values were about
   * to fill.
   */
  function local(storage) {
    const cached = (field) => readKey(KEYS[field], storage) !== null;
    return {
      has: FIELDS.some(cached),
      held: FIELDS.filter(cached),
      values: {
        projectHues: wtThemeHue.load(KEYS.projectHues, storage),
        termSize: typeof termSize === "function" ? termSize() : DEFAULTS.termSize,
        termWeight: typeof termWeight === "function" ? termWeight() : DEFAULTS.termWeight,
        conRowSpace: typeof conRowSpace === "function" ? conRowSpace() : DEFAULTS.conRowSpace,
        addBarBright: typeof addBarBrightnessSetting === "function" ? addBarBrightnessSetting() : DEFAULTS.addBarBright,
        addBarTop: typeof addBarAtTop === "function" ? addBarAtTop() : DEFAULTS.addBarTop,
        cmdLook: typeof cmdLook === "function" ? cmdLook() : { ...CMD_LOOK_DEFAULTS },
        theme: typeof themeSetting === "function" ? themeSetting() : DEFAULTS.theme,
      },
    };
  }

  /** A value the route can take: the hue map as a plain object, the numbers as they are painted. */
  function serialise(values, names = FIELDS) {
    const out = {};
    for (const field of names) {
      if (field === "projectHues") out.projectHues = Object.fromEntries(values.projectHues);
      else if (field === "termWeight") out.termWeight = String(values.termWeight);
      else if (field === "cmdLook") out.cmdLook = cmdLookOf(values.cmdLook);
      else if (field === "theme") out.theme = String(values.theme || DEFAULTS.theme);
      else out[field] = values[field];
    }
    return out;
  }

  /**
   * A stable line for a record, so a snapshot that says the same thing costs no repaint. It describes ALL eight values
   * whatever names a paint is speaking about: two frames that carry the same eight draw the same screen, so there is
   * nothing to repaint between them.
   */
  function signature(values) {
    if (!values) return "none";
    const hues = [...values.projectHues.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, hue]) => `${name}=${hue}`)
      .join(",");
    const card = cmdLookOf(values.cmdLook);
    const cardLine = Object.keys(card).map((key) => `${key}:${card[key]}`).join(",");
    return `${values.termSize}|${values.termWeight}|${values.conRowSpace}|${values.addBarBright}|${values.addBarTop ? 1 : 0}|${cardLine}|${values.theme || DEFAULTS.theme}|${hues}`;
  }

  // The record this page last painted, and how many saves it has asked for. `seq` is what keeps a slow answer from
  // undoing a newer gesture: only the answer to the LAST save may write the page.
  let painted = "";
  let seq = 0;

  /** Put the browser's cache in step with the record that was just painted, so the next first frame is right. */
  function cacheLocally(values, storage, names = FIELDS) {
    const speaking = new Set(names);
    if (speaking.has("projectHues")) wtThemeHue.save(KEYS.projectHues, values.projectHues, storage);
    if (speaking.has("termSize")) writeKey(KEYS.termSize, values.termSize, storage);
    if (speaking.has("termWeight")) writeKey(KEYS.termWeight, values.termWeight, storage);
    if (speaking.has("conRowSpace")) writeKey(KEYS.conRowSpace, values.conRowSpace, storage);
    if (speaking.has("addBarBright")) writeKey(KEYS.addBarBright, values.addBarBright, storage);
    if (speaking.has("addBarTop")) writeKey(KEYS.addBarTop, values.addBarTop ? "1" : "0", storage);
    if (speaking.has("cmdLook")) writeKey(KEYS.cmdLook, JSON.stringify(cmdLookOf(values.cmdLook)), storage);
    if (speaking.has("theme")) writeKey(KEYS.theme, values.theme || DEFAULTS.theme, storage);
  }

  /**
   * Paint one record through the SAME functions the reader's gestures use: the hue map on every project section, the
   * console's size and weight, the row spacing, the add-agent bar's green and place, the command card's numbers. Both
   * write paths pass `save:false` to the appliers - the cache is written here, once, and an applier that saved would
   * post straight back to the route that just answered. `names` is which of the fields this paint is speaking about:
   * a field the file does not hold is neither painted nor cached, so the reader's own saved value stays on screen.
   */
  function apply(values, { keepCache = true, storage, names = FIELDS } = {}) {
    if (!values) return false;
    const speaking = new Set(names);
    if (speaking.has("projectHues")) {
      const before = state.projectHues instanceof Map ? [...state.projectHues.keys()] : [];
      state.projectHues = new Map(values.projectHues);
      // Every name either side of the change: a colour the server no longer holds has to come OFF its section, and a
      // section is only repainted for the names in this list.
      for (const name of new Set([...before, ...state.projectHues.keys()])) {
        if (typeof applyProjectHue === "function") applyProjectHue(name);
      }
    }
    if ((speaking.has("termSize") || speaking.has("termWeight")) && typeof applyTermStyle === "function") {
      applyTermStyle({ size: values.termSize, weight: values.termWeight, save: false });
    }
    if (speaking.has("conRowSpace") && typeof applyConRowSpace === "function") {
      applyConRowSpace(values.conRowSpace, { save: false });
    }
    if (speaking.has("addBarBright") && typeof applyAddBarBrightness === "function") {
      applyAddBarBrightness(values.addBarBright, { save: false });
    }
    if (speaking.has("addBarTop") && typeof applyAddBarTop === "function") {
      applyAddBarTop(values.addBarTop, { save: false });
    }
    if (speaking.has("cmdLook") && typeof applyCommandCardLook === "function") {
      applyCommandCardLook(cmdLookOf(values.cmdLook), { save: false });
    }
    if (speaking.has("theme") && typeof applyTheme === "function") {
      applyTheme(values.theme, { save: false });
    }
    if (keepCache) cacheLocally(values, storage, names);
    return true;
  }

  // One place that talks to the route: the page's own transport (core/transport.js `apiFetch`, which attaches the
  // panel token and puts a deadline on the call), the answer parsed once, and null for anything that did not land.
  async function send(body) {
    const opts = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    try {
      const res = typeof apiFetch === "function" ? await apiFetch(ROUTE, opts, { timeoutMs: 10000 }) : await root.fetch(ROUTE, opts);
      const answer = await res.json().catch(() => ({}));
      if (!res.ok) {
        // A refusal has a sentence naming the value (lib/looks.js); show it rather than letting the control keep a
        // value the file does not hold.
        if (typeof showBanner === "function" && answer && answer.error) showBanner(`looks not saved: ${answer.error}`);
        return null;
      }
      return answer;
    } catch (e) {
      if (typeof showBanner === "function") showBanner(`looks not saved: ${(e && e.message) || String(e)}`);
      return null;
    }
  }

  /**
   * Save EVERY field this page is painting, not only the one the gesture changed. A partial body is what the route
   * accepts, but a whole one is what makes a save self-contained: whichever gesture wrote it, the record describes
   * the page exactly, so an adoption that failed once cannot leave the console size behind.
   *
   * `overrides` is the value the calling gesture has just PAINTED. It matters where the browser refuses the storage
   * write: the applier's readers would then still answer the previous value, and a save that re-read them would post
   * the old look while the page draws the new one.
   *
   * `names` limits the body to those fields, which is what the one-time adoption of a name this file does not hold
   * yet uses: the four the record already carries must not be resent from a page whose cache for them is stale.
   */
  function save(overrides = {}, { names = FIELDS } = {}) {
    const values = {
      projectHues: overrides.projectHues instanceof Map
        ? overrides.projectHues
        : state.projectHues instanceof Map
          ? state.projectHues
          : new Map(),
      termSize: overrides.termSize !== undefined ? overrides.termSize : typeof termSize === "function" ? termSize() : DEFAULTS.termSize,
      termWeight: overrides.termWeight !== undefined ? String(overrides.termWeight) : typeof termWeight === "function" ? termWeight() : DEFAULTS.termWeight,
      conRowSpace: overrides.conRowSpace !== undefined ? overrides.conRowSpace : typeof conRowSpace === "function" ? conRowSpace() : DEFAULTS.conRowSpace,
      addBarBright: overrides.addBarBright !== undefined
        ? overrides.addBarBright
        : typeof addBarBrightnessSetting === "function" ? addBarBrightnessSetting() : DEFAULTS.addBarBright,
      addBarTop: overrides.addBarTop !== undefined ? Boolean(overrides.addBarTop) : typeof addBarAtTop === "function" ? addBarAtTop() : DEFAULTS.addBarTop,
      cmdLook: overrides.cmdLook !== undefined
        ? overrides.cmdLook
        : typeof cmdLook === "function" ? cmdLook() : { ...CMD_LOOK_DEFAULTS },
      theme: overrides.theme !== undefined
        ? String(overrides.theme)
        : typeof themeSetting === "function" ? themeSetting() : DEFAULTS.theme,
    };
    return post(serialise(values, names), false, names);
  }

  // The one writer of the page's record. `adopt` is the one-time post; both shapes are answered with the server's
  // record, and the LAST save owns the page (an answer to an older post must not undo a newer gesture).
  function post(body, adopt, names = FIELDS) {
    const mine = ++seq;
    void send(adopt ? { ...body, adopt: true } : body).then((answer) => {
      if (!answer || mine !== seq) return;
      const server = fromServer(answer.looks);
      if (!server) return;
      // Only the names this request spoke about, and only those the record now HOLDS: the answer to an adoption of
      // the bar's green must not repaint the colours from it, and must not paint a name it did not get.
      const held = Array.isArray(answer.looksHeld) ? answer.looksHeld : null;
      const speaking = held ? names.filter((name) => held.includes(name)) : names;
      if (!speaking.length) return;
      // The `settings` event every save broadcasts can reach this tab BEFORE its own answer does, and that event has
      // already painted (and cached) the same record: the signature is what tells the two apart from a real change.
      if (signature(server) === painted) return;
      painted = signature(server);
      apply(server, { names: speaking });
    });
    return { adopt, body };
  }

  // The names this page has already asked to adopt, once each. A second snapshot cannot ask again while the first is
  // in flight; a failed post is not retried either (the reader's next gesture writes the whole record anyway).
  const adopted = new Set();

  /**
   * The snapshot's hook: paint what the server holds, and adopt this browser's cache once for each name the record
   * does not hold. Called from public/settings.js with `state.settings` on every board frame and every settings event.
   */
  function applySettings(settings) {
    const server = fromServer(settings && settings.looks);
    if (server) {
      const held = Array.isArray(settings.looksHeld) ? settings.looksHeld : FIELDS;
      const speaking = FIELDS.filter((field) => held.includes(field));
      const sig = signature(server);
      const before = painted;
      if (sig !== painted) {
        painted = sig;
        apply(server, { names: speaking });
      }
      // The names this panel's file does not hold yet: this browser's cache is the only copy of them, so it offers
      // them once. `adopt: true` makes the route a compare-and-set per name, so a second browser cannot overwrite
      // what the first one stored a moment ago.
      const mine = local();
      const missing = FIELDS.filter((field) => !held.includes(field) && mine.held.includes(field) && !adopted.has(field));
      if (missing.length) {
        for (const field of missing) adopted.add(field);
        post(serialise(mine.values, missing), true, missing);
        return "adopting";
      }
      return sig === before ? "same" : "painted";
    }
    if (adopted.has("*")) return "adopted";
    const here = local();
    // Nothing cached is nothing to adopt: a browser that has never set a look must not create the record, because
    // the record it would create is the defaults and the next browser's real colours could never replace them.
    if (!here.has) return "empty";
    adopted.add("*");
    for (const field of here.held) adopted.add(field);
    post(serialise(here.values, here.held), true, here.held);
    return "adopting";
  }

  root.wtLooks = { KEYS, ROUTE, DEFAULTS, FIELDS, fromServer, local, serialise, signature, apply, applySettings, save };
})(globalThis);
