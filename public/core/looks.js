// core/looks.js - the panel's four LOOKS, in one place: what the server holds, what this browser cached, and which
// of the two is the truth.
//
// WHY THIS FILE EXISTS. Four settings are the reader's picture of the WHOLE panel rather than of one tab: the project
// theme colours (Ctrl+click a project's title row), the console's text size and weight (Settings > Display) and the
// console's row spacing. All four were stored in localStorage only, and localStorage is per ORIGIN: 0.0.0.0,
// localhost and 127.0.0.1 are three separate stores, and a browser that keeps no site data has none. So a reader who
// opened the board from another address, or from another browser, found the colours gone and the console back at
// 11.5px. They live in config.json now (`looks`), ride every snapshot as `settings.looks`, and are written by
// POST /api/settings/looks (routes/settings.js). This file is the page's half of that contract:
//
//   1. THE SERVER WINS. An answer that carries a record is painted, and the cache is overwritten with it. A cache is
//      never compared with the server and never merged: two records would be two answers to "what colour is this
//      project", and the one in config.json is the one every browser and the reader's own file agree on.
//   2. THE CACHE IS FOR THE FIRST FRAME ONLY. public/app.js still loads the hues, the size and the spacing out of
//      localStorage while the page is being built, so a reload paints the reader's look before the socket answers.
//      That is the whole of its remaining job; every write below refreshes it so the next first frame is right too.
//   3. THE ONE-TIME ADOPTION. `settings.looks === null` means config.json has no record at all (not "no colours" -
//      see lib/looks.js). A browser that still has the old keys then posts them ONCE with `adopt: true`, and the route
//      stores them only while the record is still absent. The reader's colours survive the upgrade without a migration
//      pass, and two browsers opening an empty server at once still end on one record: the loser is handed the
//      winner's values and paints those.
//
// WHAT IT TOUCHES. Nothing at load: this is a classic script loaded before public/settings.js and public/app.js, and
// every name it uses (`state`, the appliers, the storage, apiFetch) is read when a function is CALLED. That is the same
// contract public/board/anchor.js keeps, and it is what lets the shell load this file early without an ordering trap.
//
// Published on globalThis as `wtLooks`. test/looks.test.js drives it over a small page: the paint from a server record
// with an EMPTY cache, and the adoption's one post.
(function (root) {
  "use strict";

  // The four values, and the key this browser has cached each under. The hue key is the one public/app.js has always
  // written (`PROJECT_HUE_KEY`), and the other three are the Display tab's.
  const KEYS = Object.freeze({
    projectHues: "wm.projectHues",
    termSize: "wtgui.termSize",
    termWeight: "wtgui.termWeight",
    conRowSpace: "wtgui.conRowSpace",
  });
  const FIELDS = Object.freeze(Object.keys(KEYS));
  const ROUTE = "/api/settings/looks";
  const DEFAULTS = Object.freeze({ termSize: 11.5, termWeight: "400", conRowSpace: 1.5 });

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

  /** The server's record as the paint needs it, or null when the server has none. */
  function fromServer(looks) {
    if (!looks || typeof looks !== "object" || Array.isArray(looks)) return null;
    return {
      projectHues: wtThemeHue.from(looks.projectHues || {}),
      // The appliers validate the two console numbers against the picker's own lists (applyTermStyle falls back to
      // 11.5/400, applyConRowSpace clamps), so a hand-edited config cannot put a value on screen the file cannot
      // describe. One reading of a value, in the function that paints it.
      termSize: looks.termSize,
      termWeight: looks.termWeight,
      conRowSpace: looks.conRowSpace,
    };
  }

  /**
   * What this browser is painting right now: the hue map out of the cache, and the three console numbers out of the
   * same readers the paint uses (`termSize`, `termWeight`, `conRowSpace` in public/app.js). `has` is whether the cache
   * carries ANY of the four keys - a browser that has never been used must adopt nothing, or a fresh tab would freeze
   * the defaults onto a server another browser's values were about to fill.
   */
  function local(storage) {
    return {
      has: FIELDS.some((field) => readKey(KEYS[field], storage) !== null),
      values: {
        projectHues: wtThemeHue.load(KEYS.projectHues, storage),
        termSize: typeof termSize === "function" ? termSize() : DEFAULTS.termSize,
        termWeight: typeof termWeight === "function" ? termWeight() : DEFAULTS.termWeight,
        conRowSpace: typeof conRowSpace === "function" ? conRowSpace() : DEFAULTS.conRowSpace,
      },
    };
  }

  /** A value the route can take: the hue map as a plain object, the three numbers as they are painted. */
  function serialise(values) {
    return {
      projectHues: Object.fromEntries(values.projectHues),
      termSize: values.termSize,
      termWeight: String(values.termWeight),
      conRowSpace: values.conRowSpace,
    };
  }

  /** A stable line for a record, so a snapshot that says the same thing costs no repaint. */
  function signature(values) {
    if (!values) return "none";
    const hues = [...values.projectHues.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([name, hue]) => `${name}=${hue}`)
      .join(",");
    return `${values.termSize}|${values.termWeight}|${values.conRowSpace}|${hues}`;
  }

  // The record this page last painted, and how many saves it has asked for. `seq` is what keeps a slow answer from
  // undoing a newer gesture: only the answer to the LAST save may write the page.
  let painted = "";
  let seq = 0;

  /** Put the browser's cache in step with the record that was just painted, so the next first frame is right. */
  function cacheLocally(values, storage) {
    wtThemeHue.save(KEYS.projectHues, values.projectHues, storage);
    writeKey(KEYS.termSize, values.termSize, storage);
    writeKey(KEYS.termWeight, values.termWeight, storage);
    writeKey(KEYS.conRowSpace, values.conRowSpace, storage);
  }

  /**
   * Paint one record through the SAME functions the reader's gestures use: the hue map on every project section, the
   * console's size and weight, the row spacing. Both write paths pass `save:false` to the appliers - the cache is
   * written here, once, and an applier that saved would post straight back to the route that just answered.
   */
  function apply(values, { keepCache = true, storage } = {}) {
    if (!values) return false;
    const before = state.projectHues instanceof Map ? [...state.projectHues.keys()] : [];
    state.projectHues = new Map(values.projectHues);
    // Every name either side of the change: a colour the server no longer holds has to come OFF its section, and a
    // section is only repainted for the names in this list.
    for (const name of new Set([...before, ...state.projectHues.keys()])) {
      if (typeof applyProjectHue === "function") applyProjectHue(name);
    }
    if (typeof applyTermStyle === "function") applyTermStyle({ size: values.termSize, weight: values.termWeight, save: false });
    if (typeof applyConRowSpace === "function") applyConRowSpace(values.conRowSpace, { save: false });
    if (keepCache) cacheLocally(values, storage);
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
   */
  function save(overrides = {}) {
    const values = {
      projectHues: overrides.projectHues instanceof Map
        ? overrides.projectHues
        : state.projectHues instanceof Map
          ? state.projectHues
          : new Map(),
      termSize: overrides.termSize !== undefined ? overrides.termSize : typeof termSize === "function" ? termSize() : DEFAULTS.termSize,
      termWeight: overrides.termWeight !== undefined ? String(overrides.termWeight) : typeof termWeight === "function" ? termWeight() : DEFAULTS.termWeight,
      conRowSpace: overrides.conRowSpace !== undefined ? overrides.conRowSpace : typeof conRowSpace === "function" ? conRowSpace() : DEFAULTS.conRowSpace,
    };
    return post(serialise(values), false);
  }

  // The one writer of the page's record. `adopt` is the one-time post; both shapes are answered with the server's
  // record, and the LAST save owns the page (an answer to an older post must not undo a newer gesture).
  function post(body, adopt) {
    const mine = ++seq;
    void send(adopt ? { ...body, adopt: true } : body).then((answer) => {
      if (!answer || mine !== seq) return;
      const server = fromServer(answer.looks);
      if (!server) return;
      // The `settings` event every save broadcasts can reach this tab BEFORE its own answer does, and that event has
      // already painted (and cached) the same record: the signature is what tells the two apart from a real change.
      if (signature(server) === painted) return;
      painted = signature(server);
      apply(server);
    });
    return { adopt, body };
  }

  // The adoption has been asked for by this page, once. A second snapshot cannot ask again while the first is in
  // flight; a failed post is not retried either (the reader's next gesture writes the whole record anyway).
  let adopted = false;

  /**
   * The snapshot's hook: paint what the server holds, or adopt this browser's cache once when the server holds
   * nothing. Called from public/settings.js with `state.settings` on every board frame and every settings event.
   */
  function applySettings(settings) {
    const server = fromServer(settings && settings.looks);
    if (server) {
      const sig = signature(server);
      if (sig === painted) return "same";
      painted = sig;
      apply(server);
      return "painted";
    }
    if (adopted) return "adopted";
    const here = local();
    // Nothing cached is nothing to adopt: a browser that has never set a look must not create the record, because
    // the record it would create is the defaults and the next browser's real colours could never replace them.
    if (!here.has) return "empty";
    adopted = true;
    post(serialise(here.values), true);
    return "adopting";
  }

  root.wtLooks = { KEYS, ROUTE, DEFAULTS, FIELDS, fromServer, local, serialise, signature, apply, applySettings, save };
})(globalThis);
