// lib/looks.js - the LOOKS that belong to the whole panel rather than to one browser.
//
// WHY THIS FILE EXISTS. The project theme colours (Ctrl+click a project's title row), the console's text size and
// weight (Settings > Display), the console's row spacing, the add-agent bar's green and its place, and the command
// card's seven numbers were each stored in localStorage only. They are panel-wide values - the reader set them for
// THIS board, not for one address bar - and localStorage is per ORIGIN: 0.0.0.0, localhost and 127.0.0.1 are three
// separate stores, and a browser that does not keep site data has none at all. So reopening the page on another
// address, or in another browser, lost every one of them. They now live in config.json under `looks`, ride every
// snapshot as `settings.looks` (server.js `settingsOut`), and are written by POST /api/settings/looks
// (routes/settings.js). localStorage stays, but only as a fast-paint cache: the page paints the cache before the
// socket answers and the server's record overwrites it on the first frame.
//
// THE ONE-TIME ADOPTION, and why absence is a value. A config.json written before this module has NO `looks` key at
// all, and that is a different fact from a record with nothing in it: `looksFrom(undefined)` answers null, an object
// with none of the eight keys answers null too, and an object with even one of them answers a complete record. The
// page reads null as "the server has never had these" and posts its own browser's values ONCE with `adopt: true`.
// The adoption is decided PER NAME, which is what the row that added the last three needed: a config.json written
// before the add-agent bar existed holds the first four, and `looksHeld` names exactly those, so the three may be
// taken from a browser's cache once while the four keep the values the file has. The route writes an adopted name
// only while the record still does not hold it, so two browsers opening an empty server at the same moment cannot
// overwrite each other - the loser is answered with the winner's record and paints that instead. After the first
// write the server is the source of truth and a stale cache loses.
//
// WHAT A VALUE MAY BE. The route refuses a value it cannot store, BY NAME, rather than clamping it (the tree-caps
// route states the same rule): the reader's control cannot then show one value while the file holds another. The
// loader below is the forgiving half, for a file edited by hand: a size that is not one the panel offers reads as
// 11.5, a weight that is not one of the five reads as 400, a row spacing outside 1.2-2.4 is pulled into range, the
// bar's green lands on the nearest five, and a card number outside its row's range is pulled into it.
//
// THE CLIENT'S LISTS ARE THE SAME LISTS. public/app.js owns the pickers and the card's tables (TERM_SIZES,
// TERM_WEIGHTS, CMD_LOOK_DEFAULTS, CMD_LOOK_LIMITS) and this file owns what the file may hold. They are compared by
// test/settings-looks-route.test.js and test/looks-display-persist.test.js, so a range widened in one place and not
// the other is a red test rather than a value the route refuses and the picker offers.

/** The key in config.json. One record, eight fields, written whole. */
export const LOOKS_KEY = "looks";

/** The panel-wide theme ids the theme picker offers. */
export const THEME_IDS = Object.freeze([
  "slate",
  "nordic-frost",
  "espresso-amber",
  "catppuccin-mocha",
  "linear-oled",
  "paper-daylight",
]);
export const THEME_DEFAULT = "slate";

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

// The add-agent bar's green: one scale that moves lightness and saturation together, in steps of five. public/app.js
// owns the slider and the formulas that turn the number into the five CSS variables; this file owns what may be
// stored, and the test compares the two ladders.
export const ADDBAR_BRIGHT_DEFAULT = 40;
export const ADDBAR_BRIGHT_MIN = 0;
export const ADDBAR_BRIGHT_MAX = 100;
export const ADDBAR_BRIGHT_STEP = 5;

// The command card's seven numbers (Settings > Display, the "Command card" group): the preview rows a folded card
// shows, the card's own side margin, the padding inside it (sides, top, bottom), the blank lines above and below it,
// and the side margin the rest of the console's text keeps. Every one is a display value of the WHOLE panel - the
// console is the same console in every browser - so it belongs here beside the four rather than in one browser's
// localStorage. The units: `rows` and `blank` are counted in the card's own 18px line, the rest are px.
// The numbers are public/app.js's CMD_LOOK_DEFAULTS and CMD_LOOK_LIMITS; test/looks-display-persist.test.js compares
// the two tables, so a range widened in one place and not the other is a red test rather than a refusal.
export const CMD_LOOK_KEYS = Object.freeze(["rows", "side", "pad", "padTop", "padBottom", "blank", "con"]);
export const CMD_LOOK_DEFAULTS = Object.freeze({ rows: 2, side: 0, pad: 8, padTop: 0, padBottom: 0, blank: 0, con: 10 });
export const CMD_LOOK_LIMITS = Object.freeze({
  rows: Object.freeze([1, 8]),
  side: Object.freeze([0, 60]),
  pad: Object.freeze([0, 32]),
  padTop: Object.freeze([0, 32]),
  padBottom: Object.freeze([0, 32]),
  blank: Object.freeze([0, 4]),
  con: Object.freeze([0, 60]),
});
// The names the refusal uses for each row: the reader's own words off the Settings tab, so a 400 names the box they
// moved rather than a camelCase key.
export const CMD_LOOK_LABELS = Object.freeze({
  rows: "preview rows",
  side: "box side margin",
  pad: "box padding",
  padTop: "box top padding",
  padBottom: "box bottom padding",
  blank: "blank lines",
  con: "console text side margin",
});

/**
 * The eight fields, in the order the Settings tab draws them. The first four are the LOOKS this file shipped with
 * (the project theme colours, the console's size and weight and its row spacing); the next three are the Display
 * tab's panel-wide values that were still localStorage-only - the add-agent bar's green and its place, and the
 * command card's seven numbers - so a restart that landed the reader on another origin (0.0.0.0, localhost,
 * 127.0.0.1) painted the defaults over values they had set; the eighth is the panel-wide colour theme.
 */
export const LOOKS_FIELDS = Object.freeze([
  "projectHues",
  "termSize",
  "termWeight",
  "conRowSpace",
  "addBarBright",
  "addBarTop",
  "cmdLook",
  "theme",
]);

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

/** The add-agent bar's green from the file: the nearest stop on the five-point ladder, inside the range. */
export function addBarBrightFrom(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return ADDBAR_BRIGHT_DEFAULT;
  const clamped = Math.min(ADDBAR_BRIGHT_MAX, Math.max(ADDBAR_BRIGHT_MIN, n));
  return Math.round(clamped / ADDBAR_BRIGHT_STEP) * ADDBAR_BRIGHT_STEP;
}

/** Where the add-agent bar sits: above the cards (true) or below them. Only a literal no reads as false. */
export function addBarTopFrom(value) {
  if (value === false || value === 0) return false;
  if (typeof value === "string" && (value === "0" || value.toLowerCase() === "false" || value.toLowerCase() === "no")) return false;
  return true;
}

/**
 * The command card's seven numbers from the file: a whole number inside each row's range, and the compiled default
 * for a field that is missing or junk. Rounding (not clamping only) is what makes a hand-edited 2.6 a fold of 3
 * rather than a card drawn at a number the picker cannot show.
 */
export function cmdLookFrom(raw) {
  const out = { ...CMD_LOOK_DEFAULTS };
  if (!isPlainObject(raw)) return out;
  for (const key of CMD_LOOK_KEYS) {
    const n = Number(raw[key]);
    if (!Number.isFinite(n)) continue;
    const [lo, hi] = CMD_LOOK_LIMITS[key];
    out[key] = Math.min(hi, Math.max(lo, Math.round(n)));
  }
  return out;
}

/** One panel theme id from the file: one the theme picker offers, or the default. */
export function themeFrom(value) {
  const id = String(value);
  return THEME_IDS.includes(id) ? id : THEME_DEFAULT;
}

/**
 * The names the raw record ACTUALLY holds. This is the other half of the one-time adoption: a config.json written
 * before a field existed holds the four and not the add-agent bar's green, and that is not the same fact as "the bar
 * is at the default" - the first means this browser's saved green may be taken once, the second means the reader has
 * chosen the default and a stale cache must lose. `looksFrom` answers a COMPLETE record (the page always paints
 * one); this answers which of its fields the file is speaking about.
 */
export function looksHeld(raw) {
  if (!isPlainObject(raw)) return [];
  return LOOKS_FIELDS.filter((field) => Object.prototype.hasOwnProperty.call(raw, field));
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
    addBarBright: addBarBrightFrom(raw.addBarBright),
    addBarTop: addBarTopFrom(raw.addBarTop),
    cmdLook: cmdLookFrom(raw.cmdLook),
    theme: themeFrom(raw.theme),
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
    addBarBright: looks.addBarBright,
    addBarTop: looks.addBarTop,
    cmdLook: { ...looks.cmdLook },
    theme: looks.theme,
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
  if (field === "addBarBright") {
    const n = Number(value);
    const onLadder = Number.isInteger(n) && n >= ADDBAR_BRIGHT_MIN && n <= ADDBAR_BRIGHT_MAX && n % ADDBAR_BRIGHT_STEP === 0;
    if (!onLadder) {
      return {
        ok: false,
        error: `the add-agent bar's green must be a whole number from ${ADDBAR_BRIGHT_MIN} to ${ADDBAR_BRIGHT_MAX} in steps of ${ADDBAR_BRIGHT_STEP} - got ${JSON.stringify(value)}`,
      };
    }
    return { ok: true, value: n };
  }
  if (field === "addBarTop") {
    if (typeof value !== "boolean") {
      return { ok: false, error: `the add-agent bar's place must be true (above the cards) or false (below them) - got ${JSON.stringify(value)}` };
    }
    return { ok: true, value };
  }
  if (field === "cmdLook") {
    if (!isPlainObject(value)) {
      return { ok: false, error: `the command card's look must be an object of ${CMD_LOOK_KEYS.join(", ")}` };
    }
    for (const key of Object.keys(value)) {
      if (!CMD_LOOK_KEYS.includes(key)) {
        return { ok: false, error: `the command card's look has no field "${key}" - it holds ${CMD_LOOK_KEYS.join(", ")}` };
      }
    }
    // Every number is checked before any of them is stored, so a card the reader was editing cannot end up half
    // saved: the first refusal names the row and stops the write.
    for (const key of CMD_LOOK_KEYS) {
      if (value[key] === undefined) continue;
      const n = Number(value[key]);
      const [lo, hi] = CMD_LOOK_LIMITS[key];
      if (!Number.isInteger(n) || n < lo || n > hi) {
        return {
          ok: false,
          error: `the command card's ${CMD_LOOK_LABELS[key]} must be a whole number from ${lo} to ${hi} - got ${JSON.stringify(value[key])}`,
        };
      }
    }
    // The named rows only: the route completes them from the record it already holds, so a save that names one row
    // cannot reset the six it did not name.
    return { ok: true, value: { ...value } };
  }
  if (field === "theme") {
    const id = typeof value === "string" ? value : null;
    if (id === null || !THEME_IDS.includes(id)) {
      return {
        ok: false,
        error: `the panel theme must be one of ${THEME_IDS.join(", ")} - got ${JSON.stringify(value)}`,
      };
    }
    return { ok: true, value: id };
  }
  return { ok: false, error: `unknown looks field "${field}"` };
}

/** The sentence a save writes to the log: what the record now holds, in the reader's own terms. */
export function describeLooks(looks) {
  if (!looks) return "no record";
  const hues = Object.keys(looks.projectHues).length;
  const card = looks.cmdLook;
  return `${hues} project colour${hues === 1 ? "" : "s"} · console ${looks.termSize}px/${looks.termWeight} · rows ${looks.conRowSpace} · add bar ${looks.addBarBright}% ${looks.addBarTop ? "above" : "below"} · card ${card.rows} rows, side ${card.side}px, console ${card.con}px · theme ${looks.theme}`;
}
