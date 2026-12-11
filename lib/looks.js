// lib/looks.js - the four LOOKS that belong to the whole panel rather than to one browser.
//
// WHY THIS FILE EXISTS. The project theme colours (Ctrl+click a project's title row), the console's text size and
// weight (Settings > Display), and the console's row spacing were each stored in localStorage only. They are
// panel-wide values - the reader set them for THIS board, not for one address bar - and localStorage is per ORIGIN:
// 0.0.0.0, localhost and 127.0.0.1 are three separate stores, and a browser that does not keep site data has none at
// all. So reopening the page on another address, or in another browser, lost every one of them. They now live in
// config.json under `looks`, ride every snapshot as `settings.looks` (server.js `settingsOut`), and are written by
// POST /api/settings/looks (routes/settings.js). localStorage stays, but only as a fast-paint cache: the page paints
// the cache before the socket answers and the server's record overwrites it on the first frame.
//
// THE ONE-TIME ADOPTION, and why absence is a value. A config.json written before this module has NO `looks` key at
// all, and that is a different fact from a record with nothing in it: `looksFrom(undefined)` answers null, an object
// with none of the four keys answers null too, and an object with even one of them answers a complete record. The
// page reads null as "the server has never had these" and posts its own browser's values ONCE with `adopt: true`;
// the route writes them only while the record is still absent, so two browsers opening an empty server at the same
// moment cannot overwrite each other - the loser is answered with the winner's record and paints that instead.
// After the first write the server is the source of truth and a stale cache loses.
//
// WHAT A VALUE MAY BE. The route refuses a value it cannot store, BY NAME, rather than clamping it (the tree-caps
// route states the same rule): the reader's control cannot then show one value while the file holds another. The
// loader below is the forgiving half, for a file edited by hand: a size that is not one the panel offers reads as
// 11.5, a weight that is not one of the five reads as 400, and a row spacing outside 1.2-2.4 is pulled into range.
//
// THE CLIENT'S LISTS ARE THE SAME LISTS. public/app.js owns the two pickers (TERM_SIZES, TERM_WEIGHTS) and this file
// owns what the file may hold. They are compared by test/settings-looks-route.test.js, so a size added to a picker and
// not to the file (or the other way round) is a red test rather than a value the route refuses and the picker offers.

/** The key in config.json. One record, four fields, written whole. */
export const LOOKS_KEY = "looks";

/** The console sizes the Display picker offers, in px. */
export const TERM_SIZES = Object.freeze([10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 15, 16, 18]);

/** The console weights the Display picker offers. Strings, because a select's value is one. */
export const TERM_WEIGHT_IDS = Object.freeze(["300", "400", "500", "600", "700"]);

export const TERM_SIZE_DEFAULT = 11.5;
export const TERM_WEIGHT_DEFAULT = "400";

// The console's line-height multiplier: 1.5 is the number this console has always drawn, 1.2 is tight but legible
// over a long transcript and 2.4 is airy. public/app.js holds the same three numbers for the slider.
export const CON_ROW_SPACE_DEFAULT = 1.5;
export const CON_ROW_SPACE_MIN = 1.2;
export const CON_ROW_SPACE_MAX = 2.4;

/** The four fields, in the order the Settings tab draws them. */
export const LOOKS_FIELDS = Object.freeze(["projectHues", "termSize", "termWeight", "conRowSpace"]);

// A hue is a point on the circle: 370 is 10 and -10 is 350. The same rule public/core/theme-hue.js states for the
// page, so a value that survives the file survives the paint unchanged.
function wrapHue(h) {
  return ((h % 360) + 360) % 360;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * The project name -> hue map, from whatever the file holds. Names are the project names the board draws; a value
 * that is not a finite number is dropped rather than defaulted, because a colour nobody chose is worse than none.
 */
export function huesFrom(raw) {
  const out = {};
  if (!isPlainObject(raw)) return out;
  for (const [name, hue] of Object.entries(raw)) {
    if (!name || name === "__proto__") continue;
    const h = Number(hue);
    if (Number.isFinite(h)) out[name] = wrapHue(h);
  }
  return out;
}

/** One console size from the file: one the picker offers, or the default. */
export function termSizeFrom(value) {
  const n = Number(value);
  return TERM_SIZES.includes(n) ? n : TERM_SIZE_DEFAULT;
}

/** One console weight from the file: one the picker offers, or the default. */
export function termWeightFrom(value) {
  const w = String(value);
  return TERM_WEIGHT_IDS.includes(w) ? w : TERM_WEIGHT_DEFAULT;
}

/** The row spacing, pulled into the range the slider offers and rounded to the hundredth it moves in. */
export function conRowSpaceFrom(value) {
  const n = Number(value);
  const v = Number.isFinite(n) ? Math.round(n * 100) / 100 : CON_ROW_SPACE_DEFAULT;
  return Math.min(CON_ROW_SPACE_MAX, Math.max(CON_ROW_SPACE_MIN, v));
}

/**
 * The `looks` record this file holds, or null when it holds none. Null is the ONE-TIME ADOPTION's trigger: it says
 * "this panel has never stored these", which is not the same as "this panel has stored no colours". A record with
 * only one field is completed with the defaults for the others - the page always paints a whole record.
 */
export function looksFrom(raw) {
  if (!isPlainObject(raw)) return null;
  if (!LOOKS_FIELDS.some((field) => Object.prototype.hasOwnProperty.call(raw, field))) return null;
  return {
    projectHues: huesFrom(raw.projectHues),
    termSize: termSizeFrom(raw.termSize),
    termWeight: termWeightFrom(raw.termWeight),
    conRowSpace: conRowSpaceFrom(raw.conRowSpace),
  };
}

/** A fresh copy, so an answer (or the live config) never hands out the object the next save will rewrite. */
export function looksCopy(looks) {
  if (!looks) return null;
  return {
    projectHues: { ...looks.projectHues },
    termSize: looks.termSize,
    termWeight: looks.termWeight,
    conRowSpace: looks.conRowSpace,
  };
}

/**
 * One field as the route received it, validated by name. The answer is `{ ok, value }` or `{ ok:false, error }` -
 * the sentence the route sends back, naming the control the reader used. Validation is strict here on purpose: the
 * route stores what it was sent, so a value this refuses is a value the file would have held and the picker could
 * not show.
 */
export function looksField(field, value) {
  if (field === "projectHues") {
    if (!isPlainObject(value)) {
      return { ok: false, error: "project hues must be an object of project name -> degrees" };
    }
    for (const [name, hue] of Object.entries(value)) {
      if (!name || !Number.isFinite(Number(hue))) {
        return { ok: false, error: `project hues: "${name}" is not a number of degrees` };
      }
    }
    return { ok: true, value: huesFrom(value) };
  }
  if (field === "termSize") {
    const n = Number(value);
    if (!TERM_SIZES.includes(n)) {
      return { ok: false, error: `the console size must be one of ${TERM_SIZES.join(", ")}` };
    }
    return { ok: true, value: n };
  }
  if (field === "termWeight") {
    const w = String(value);
    if (!TERM_WEIGHT_IDS.includes(w)) {
      return { ok: false, error: `the console weight must be one of ${TERM_WEIGHT_IDS.join(", ")}` };
    }
    return { ok: true, value: w };
  }
  if (field === "conRowSpace") {
    const n = Number(value);
    if (!Number.isFinite(n) || n < CON_ROW_SPACE_MIN || n > CON_ROW_SPACE_MAX) {
      return { ok: false, error: `the console row spacing must be a number from ${CON_ROW_SPACE_MIN} to ${CON_ROW_SPACE_MAX}` };
    }
    return { ok: true, value: Math.round(n * 100) / 100 };
  }
  return { ok: false, error: `unknown looks field "${field}"` };
}

/** The sentence a save writes to the log: what the record now holds, in the reader's own terms. */
export function describeLooks(looks) {
  if (!looks) return "no record";
  const hues = Object.keys(looks.projectHues).length;
  return `${hues} project colour${hues === 1 ? "" : "s"} · console ${looks.termSize}px/${looks.termWeight} · rows ${looks.conRowSpace}`;
}
