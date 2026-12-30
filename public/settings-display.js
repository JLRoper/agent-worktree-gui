// settings-display.js - Settings > Display, and the settings window's own boot wiring: the two fonts and the
// console's row spacing, the three console text styles, the panel's contrast ladder, the add-agent bar's green
// and its place, the command card's look and its seven rows, the question box's look, and the calls that wire
// the window, fill its tabs and restore the saved looks. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane, and docs/reports/appjs-seams-2026-12-24.html measures the
// band this block belongs to as rank 15 of the seams left in it: Settings Display, 747 lines, 58 names staying
// and 46 load-time statements at public/app.js:11058-11804 when that map was written. Ten cuts have landed
// since, so the band sits much higher now: it was located by the banner of the fonts it opens with, by the end
// marker that closes it (the one naming agent cleanup) and by the 61 top-level names it declares, never by a
// line number, and then re-measured before a byte was cut: 748 lines from the fonts banner through the end
// marker, 61 declarations and 46 load-time statements.
//
// THE D-TIER READING, AND WHICH ONE THIS CUT SUPPORTS. The map prices this cut at 58 lines staying, because it
// counted the settings window's boot block as one indivisible unit. The route page
// (docs/reports/appjs-5k-route-2026-12-24.html, unit 1.10) re-measured it at 747 lines with THREE statements
// staying, and this cut's own pass supports the route: 43 of the 46 statements travel and three stay in app.js.
// paintGeneralSweep() stays because its callee lives in public/settings-window.js but reads `state`, which is
// public/app.js's own literal and is still being built when that line runs; void loadPromptBudget() and
// initPromptDocToc() stay because both callees are still declared in app.js's Prompt band. Every other
// statement in the band reads only names that live in this file, in public/settings.js, in
// public/settings-window.js, or in another script the shell loads before /app.js, so it can run from this
// file's place in the load order with nothing renamed and nothing re-ordered.
//
// WHAT IS HERE
//
//   the fonts          UI_FONTS, TERM_FONTS, FONT_RETIRED, fontOptionLabel, TERM_SIZES, TERM_WEIGHTS,
//                      EMOJI_FALLBACK, withEmojiFallback, FONT_SETS, currentFontId, termSize, termWeight: the
//                      two lists as the page ships them, the retired ids that point at live ones, and the
//                      readers the pickers and the console use.
//   the row spacing    CON_ROW_KEY, CON_ROW_DEFAULT, CON_ROW_LIMITS, CON_ROW_VAR, conRowSpace, clampConRow,
//                      applyConRowSpace, paintConRowSpace, resetConRowSpace, initConRowSpace: one multiplier
//                      on the console's line height, saved when the slider settles rather than while it drags.
//   the text styles    TEXT_STYLES, TEXT_COLOR_RE, retireTextStyleSize, textStyleColor, textStyleSize,
//                      resetTextStyle: three console kinds, one colour each and one shared size.
//   the contrast       CONTRAST_KEY, CONTRAST_FLAT, CONTRAST_MAX, CONTRAST_PATH_FLOOR, CONTRAST_PATH_INK,
//                      and the ladder from contrastRgb to contrastSetting.
//   the add-agent bar  ADDBAR_KEY, ADDBAR_DEFAULT, addBarColors, addBarBrightnessSetting, ADDBAR_TOP_KEY,
//                      addBarAtTop, greyFlashOn: its green and whether it sits at the top.
//   the command card   CMD_LOOK_KEY, CMD_LOOK_DEFAULTS, CMD_LOOK_UNITS, CMD_LOOK_LIMITS, CMD_LOOK_VARS,
//                      CMD_LOOK_IDS, CMD_LOOK_ROWS, cmdLook, cmdLookState, applyCommandCardLook,
//                      paintCommandCardLook, repaintCommandFolds, resetCommandCardLook, initCommandCardLook.
//   the question box   the tint, size, width, compact and typed listeners, which apply through
//                      public/settings.js's applyQLook.
//   the window's boot  the Settings button and its close, the tabs, the search, the General sweep's wiring,
//                      the Skills bar and its inventory, the permissions list, the pipelines, the bundles,
//                      the changelog, the window's gestures, and the Display rows themselves.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js, which re-exports these names on
// window.WMApp.settingsDisplay and keeps the three statements that could not travel. The 43 registrations and
// calls here run from this file, before /app.js's own load-time statements, which is the same page load in a
// different file: every name they read at load is declared here, in public/core/dom-format.js's `$`, in
// public/settings.js's appliers, or in public/settings-window.js's window functions. The names they read at
// PRESS time are read after every script has loaded: `state` from app.js, apiFetch from /core/transport.js,
// showBanner from /board/banner.js, and the rest listed where each handler sits.
//
// WHAT MOVED, BYTE FOR BYTE: 739 of the 748 lines, in five runs, in the order they had (the fonts banner
// through initSettingsSearch(); initGeneralSweep(); the Skills bar through void loadChangelog(); the window's
// gestures through initSettingsWindow(); and the title press through the end marker). LF sha256
// 912e9a22f9e35b1e0d9bf051b43f8cf724a521aad1ae525c1cba82b709a049fb, CRLF in the checkout
// 716263752d96d73f7c61edd41212eca6ffb3e5390523e12bd1ae20293896e87c. The nine lines that stayed (the sweep
// block's comment, paintGeneralSweep();, the Prompt budget's comment and call, and the Prompt table of
// contents' comment and call) are byte-identical in public/app.js. The 14 long dashes in the moved bytes are
// the source's own, inside console prose and comments; every line written for this file has none.
// ---- fonts: two settings, not one ----------------------------------------------
// Panel font: the page's own labels, headings and buttons (--ui).
// Terminal font: the text inside an agent card — transcript, prompt, reply box, command preview
// (--term). They are separate on purpose: a readable serif UI with a monospace transcript is a
// normal preference, and so is the other way round.
//
// EVERY ENTRY HERE IS A FACE THIS BOX CAN PAINT, and each one names it. The list used to be written from memory of
// what a developer machine might have: of sixteen console entries ten drew Consolas - eight of them under another name
// ("JetBrains Mono", "Fira Code", "IBM Plex Mono" and five more, none of them installed here) and one an entry that
// was already called Consolas - so sixteen console choices came to nine pictures. Two panel entries drew a face
// another entry already offered. tools/verify-console-fonts.mjs now drives every entry in a real browser and asks
// CSS.getPlatformFontsForNode which family painted the glyphs, and these lists are what that readback says: ten console
// entries drawing ten different pictures, fourteen panel entries drawing fourteen, the duplicates gone.
//
// Stacks, not families: the first face the machine actually has wins, so the stack still reads correctly on a Mac
// (where ui-monospace is SF Mono) even though `resolves` names THIS box's face. `resolves` is that readback, and the
// picker prints it after an arrow wherever the label does not already name it - "Default (system UI) -> Segoe UI" -
// so a hopeful name can never sit in the list unmeasured again.
const UI_FONTS = [
  { id: "default", label: "Default (system UI)", stack: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', resolves: "Segoe UI" },
  { id: "calibri", label: "Calibri", stack: 'Calibri, "Segoe UI", sans-serif', resolves: "Calibri" },
  { id: "candara", label: "Candara", stack: 'Candara, "Segoe UI", sans-serif', resolves: "Candara" },
  { id: "tahoma", label: "Tahoma", stack: 'Tahoma, Verdana, sans-serif', resolves: "Tahoma" },
  { id: "verdana", label: "Verdana", stack: 'Verdana, Geneva, sans-serif', resolves: "Verdana" },
  { id: "trebuchet", label: "Trebuchet MS", stack: '"Trebuchet MS", "Segoe UI", sans-serif', resolves: "Trebuchet MS" },
  { id: "arial", label: "Arial", stack: 'Arial, "Segoe UI", sans-serif', resolves: "Arial" },
  { id: "roboto", label: "Roboto", stack: 'Roboto, "Segoe UI", sans-serif', resolves: "Roboto" },
  { id: "bahnschrift", label: "Bahnschrift (condensed)", stack: 'Bahnschrift, "Segoe UI", sans-serif', resolves: "Bahnschrift" },
  { id: "georgia", label: "Georgia (serif)", stack: 'Georgia, "Times New Roman", serif', resolves: "Georgia" },
  { id: "cambria", label: "Cambria (serif)", stack: 'Cambria, Georgia, serif', resolves: "Cambria" },
  { id: "palatino", label: "Palatino Linotype (serif)", stack: '"Palatino Linotype", "Book Antiqua", Georgia, serif', resolves: "Palatino Linotype" },
  { id: "consolas", label: "Consolas (monospace)", stack: 'Consolas, "Cascadia Mono", monospace', resolves: "Consolas" },
  { id: "cascadia", label: "Cascadia Code (monospace)", stack: '"Cascadia Code", Consolas, monospace', resolves: "Cascadia Code" },
];

const TERM_FONTS = [
  { id: "default", label: "Default (system monospace)", stack: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, "Liberation Mono", monospace', resolves: "Consolas" },
  { id: "cascadia", label: "Cascadia Code", stack: '"Cascadia Code", Consolas, monospace', resolves: "Cascadia Code" },
  { id: "cascadia-mono", label: "Cascadia Mono", stack: '"Cascadia Mono", Consolas, monospace', resolves: "Cascadia Mono" },
  { id: "ubuntu-mono", label: "Ubuntu Mono", stack: '"Ubuntu Mono", Consolas, monospace', resolves: "Ubuntu Mono" },
  { id: "lucida", label: "Lucida Console", stack: '"Lucida Console", Consolas, monospace', resolves: "Lucida Console" },
  { id: "lucida-typewriter", label: "Lucida Sans Typewriter", stack: '"Lucida Sans Typewriter", "Lucida Console", monospace', resolves: "Lucida Sans Typewriter" },
  { id: "courier", label: "Courier New", stack: '"Courier New", monospace', resolves: "Courier New" },
  { id: "rocket", label: "Rocket Mono", stack: '"Rocket Mono", Consolas, monospace', resolves: "Rocket Mono" },
  { id: "ms-gothic", label: "MS Gothic", stack: '"MS Gothic", Consolas, monospace', resolves: "MS Gothic" },
  { id: "panel", label: "Same as the panel font", stack: "var(--ui)", resolves: "" },
];

// The ids these lists RETIRED, and the entry that draws what they drew. Every one of them resolved to a face another
// entry still offers - the nine console names were all Consolas - so a reader whose stored choice was one of them keeps
// exactly the picture they had instead of being silently moved to a different typeface.
const FONT_RETIRED = {
  ui: { segoe: "default", jetbrains: "consolas" },
  term: { consolas: "default", jetbrains: "default", fira: "default", "source-code": "default", "ibm-plex": "default", inconsolata: "default", victor: "default", hack: "default", menlo: "default" },
};

// What the picker prints for one entry: its label, and - where the label is a description rather than the family this
// box draws ("Default (system UI)") - the measured face after an arrow. An entry that follows another setting (the
// console's "same as the panel font") names no face of its own and gets no arrow.
function fontOptionLabel(font) {
  const resolves = String(font.resolves || "").trim();
  const head = String(font.label || "").split(" (")[0].trim().toLowerCase();
  if (!resolves || head === resolves.toLowerCase()) return font.label;
  return `${font.label} -> ${resolves}`;
}

// Console text size and weight. Sizes are px at the console's default line-height; weights are the four
// the monospace faces on this box actually resolve to.
const TERM_SIZES = [10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 15, 16, 18];
const TERM_WEIGHTS = [
  { id: "300", label: "Light (300)" },
  { id: "400", label: "Normal (400)" },
  { id: "500", label: "Medium (500)" },
  { id: "600", label: "Semibold (600)" },
  { id: "700", label: "Bold (700)" },
];

// A monospace face has no emoji of its own, and a stack that ends in `monospace` hands the glyph to
// whatever monochrome symbol font the system offers — the console's tool icons then come out as small
// grey marks instead of 📖 💻 🔧. Name the colour emoji fonts just before the generic keyword, so
// ASCII still resolves in the chosen face and only the glyphs fall through.
const EMOJI_FALLBACK = '"Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji"';
function withEmojiFallback(stack) {
  const s = String(stack || "").trim();
  if (!s || s.includes("Emoji")) return s;
  const m = /^(.*?),?\s*(monospace|sans-serif|serif|system-ui)$/.exec(s);
  return m ? `${m[1]}, ${EMOJI_FALLBACK}, ${m[2]}` : `${s}, ${EMOJI_FALLBACK}`;
}

const FONT_SETS = {
  ui: { key: "wtgui.font", varName: "--ui", select: "font-select", preview: "font-preview", list: UI_FONTS },
  term: { key: "wtgui.termFont", varName: "--term", select: "term-select", preview: "term-preview", list: TERM_FONTS },
};

function currentFontId(kind) {
  const set = FONT_SETS[kind] || FONT_SETS.ui;
  let id = "default";
  try {
    id = localStorage.getItem(set.key) || "default";
  } catch {
    /* private mode: the default is fine */
  }
  // A retired id falls FORWARD to the entry that draws what it drew, so a reader who chose "Fira Code" (Consolas on
  // this box) keeps Consolas rather than being moved to the panel's default serif.
  const want = (FONT_RETIRED[kind] || {})[id] || id;
  return set.list.some((f) => f.id === want) ? want : "default";
}

// Console size/weight are not part of the font stacks: they are two vars the console box reads, so the
// panel can resize its own output without touching anything the reader types.
function termSize() {
  let n = 11.5;
  try {
    n = Number(localStorage.getItem("wtgui.termSize")) || 11.5;
  } catch {
    /* private mode */
  }
  return TERM_SIZES.includes(n) ? n : 11.5;
}

function termWeight() {
  let w = "400";
  try {
    w = localStorage.getItem("wtgui.termWeight") || "400";
  } catch {
    /* private mode */
  }
  return TERM_WEIGHTS.some((x) => x.id === w) ? w : "400";
}

// ---- console row spacing: ONE number between two lines of console text ---------------------------------------
// The vertical gap between two lines of a card's console - its own words, a tool's call and the output under it, the
// reasoning lines of the stream and the reasoning block above the console. NOT the prompt box's padding (the command
// card's own rows own that) and not the console's text size: this is the leading, and nothing else.
//
// It is a MULTIPLIER on the console's line-height, written as ONE CSS variable that the stylesheet reads with the
// console's own 1.5 as its fallback, so an unset key draws exactly what this panel drew before the row existed. A
// multiplier rather than a pixel count is what keeps it honest beside the two things that already move this text:
// Console size (--term-size) and a card's Ctrl+wheel zoom, which writes that same variable on the card. A px value
// would have to be recomputed by whichever of the three moved last; a multiplier is simply multiplied by each of them.
const CON_ROW_KEY = "wtgui.conRowSpace";
const CON_ROW_DEFAULT = 1.5;
// 1.2 is tight but legible over a long transcript, 2.4 is airy, and 1.5 is the number the console has always used.
const CON_ROW_LIMITS = Object.freeze([1.2, 2.4]);
const CON_ROW_VAR = "--con-row-space";

// The stored multiplier, clamped to the range this panel offers: a hand-edited key cannot set a line-height of 0.
function conRowSpace() {
  let n = CON_ROW_DEFAULT;
  try {
    const raw = localStorage.getItem(CON_ROW_KEY);
    if (raw !== null && Number.isFinite(Number(raw))) n = Number(raw);
  } catch {
    /* private mode: the default holds */
  }
  return clampConRow(n);
}

function clampConRow(n) {
  const [lo, hi] = CON_ROW_LIMITS;
  const v = Number(n);
  return Math.min(hi, Math.max(lo, Math.round((Number.isFinite(v) ? v : CON_ROW_DEFAULT) * 100) / 100));
}

// Write the variable on :root and repaint the row. `value` left out reads the store; a change is saved only when the
// caller says so, so the drag that previews the gap does not write a key per pixel of travel.
function applyConRowSpace(value = null, { save = false } = {}) {
  const n = value === null ? conRowSpace() : clampConRow(value);
  document.documentElement.style.setProperty(CON_ROW_VAR, String(n));
  paintConRowSpace(n);
  if (save) {
    try {
      localStorage.setItem(CON_ROW_KEY, String(n));
    } catch {
      /* private mode: the spacing applies to this tab only */
    }
    // The key above is this browser's fast first frame; the record in config.json is the panel's and every browser
    // draws it (public/core/looks.js). The number is handed over, not re-read: a browser that refused the write would
    // still answer the previous spacing.
    if (typeof wtLooks === "object" && wtLooks) wtLooks.save({ conRowSpace: n });
  }
  return n;
}

// The row's own readout: the slider, and what that multiplier is worth in pixels at the console's CURRENT size, so
// "1.6" reads as a number a reader can check against the text beside it. Console size repaints it (applyTermStyle).
function paintConRowSpace(n = conRowSpace()) {
  const input = $("con-row-space");
  if (input && document.activeElement !== input && input.value !== String(n)) input.value = String(n);
  const px = $("con-row-space-px");
  if (px) px.textContent = `${(n * termSize()).toFixed(1)}px`;
}

// "use defaults" is the console's own 1.5: the same number an unset key draws, written back so the slider shows it.
function resetConRowSpace() {
  applyConRowSpace(CON_ROW_DEFAULT, { save: true });
}

// Paint the saved row spacing before the first console is drawn.
function initConRowSpace() {
  applyConRowSpace(null, { save: false });
}

// ---- text styles: thinking, skill output, console -------------------------------------------------
// Three kinds of console text (Settings > Display): the agent's REASONING, what a SKILL prints (the result of
// skill_view / skills_list / skill_manage, inside its output box), and the rest of the console's own words and tool
// output. Each has its own COLOUR — reasoning is how the agent got there, a skill is a document the reader reads
// rather than scans — but there is only ONE size: the console's, `--term-size`, which normal output, a tool's output
// and the reasoning all resolve to. Ctrl+wheel writes that same variable on a card, so a zoom moves all three
// together, and there is no second knob here that could drift away from it.
//
// Each colour is a CSS variable on :root that the stylesheet reads WITH a fallback to today's look, so an unset style
// costs nothing and "use defaults" is removing the property, not writing the old value back (reasoning has two defaults
// — dim in the 🧠 block, lavender in the 🌊 stream — and a stored copy of either would flatten the other). The console's
// size is not here either: it is the existing Console size (--term-size, applyTermStyle), which this row now owns.
const TEXT_STYLES = {
  think: { colorKey: "wtgui.thinkColor", colorVar: "--think-color", color: "think-color", state: "think-color-state", fallback: "#9c94b4" },
  skill: { colorKey: "wtgui.skillColor", sizeKey: "wtgui.skillSize", colorVar: "--skill-color", sizeVar: "--skill-font-size", color: "skill-color", state: "skill-color-state", size: "skill-size-select", fallback: "#9aa4b2" },
  console: { colorKey: "wtgui.consoleColor", colorVar: "--con-color", color: "console-color", state: "console-color-state", fallback: "#e6e9ef" },
};
const TEXT_COLOR_RE = /^#[0-9a-f]{6}$/;
// The Thinking text row carried a size of its own until the console's text was unified. Its stored value is retired
// rather than left in the browser pretending to apply: reasoning now reads the console size, and a key nothing reads
// is how "why is my reasoning still 14px?" gets asked six months from now.
function retireTextStyleSize(kind) {
  const set = TEXT_STYLES[kind];
  if (!set || set.sizeKey) return;
  try {
    localStorage.removeItem(`wtgui.${kind}Size`);
  } catch {
    /* private mode: there was nothing to retire */
  }
}

function textStyleColor(kind) {
  const set = TEXT_STYLES[kind];
  try {
    const c = String(localStorage.getItem(set.colorKey) || "").toLowerCase();
    return TEXT_COLOR_RE.test(c) ? c : "";
  } catch {
    return ""; // private mode: the default holds
  }
}

function textStyleSize(kind) {
  const set = TEXT_STYLES[kind];
  if (!set.sizeKey) return 0;
  try {
    const n = Number(localStorage.getItem(set.sizeKey));
    return TERM_SIZES.includes(n) ? n : 0;
  } catch {
    return 0;
  }
}

// "use defaults": the colour goes back to unset, and so does the size — the console's own size has no unset (it is
// the 11.5px the box always had), so for that one the size goes back to that number.
function resetTextStyle(kind) {
  applyTextStyle(kind, { save: true, color: "", size: 0 });
  if (kind === "console") applyTermStyle({ save: true, size: 11.5 });
}
// ---- end text styles

// ---- panel contrast -----------------------------------------------------------------------
// The board is a stack of greys - page, detail row, card, card header, hovered row - and each layer is a CSS
// variable. One slider places the whole stack on a scale: at 0% every layer is the same neutral (a flat board),
// at 100% the page is near black and the raised surfaces are much lighter. Colours are interpolated here rather
// than in CSS because a single scale has to move six independent variables together.
const CONTRAST_KEY = "wtgui.contrast";
// The flat point is today's most common surface, so the slider's resting position is where the board already
// was. Targets are what each layer becomes at 100%.
const CONTRAST_FLAT = [18, 22, 29]; // #12161d
const CONTRAST_MAX = {
  "--console": [0, 0, 0],
  "--bg": [5, 7, 11],
  "--surface": [26, 32, 43],
  "--card": [60, 71, 86],
  "--panel": [52, 62, 76],
  "--band": [64, 76, 92],
  "--hover": [74, 86, 104],
  "--panel-2": [92, 106, 124],
  "--line": [120, 136, 156],
};

function contrastRgb(target, k) {
  return target.map((v, i) => Math.round(CONTRAST_FLAT[i] + (v - CONTRAST_FLAT[i]) * k));
}

function contrastColor(target, k) {
  return `rgb(${contrastRgb(target, k).join(" ")})`;
}

// The project path sits on the head row, the most raised surface (--panel-2), and the slider lightens that surface
// under it. A fixed ink cannot follow it: #8a94a6 reads 5.17:1 on the resting head, 3.43:1 at half the slider and
// 1.80:1 at the top, so the whole range above about a third sits under the 4.5:1 floor. Lowering the top end
// instead would put --panel-2 under --card and invert the layer order the scale exists to draw, and capping the
// slider would delete that range; so the ink climbs with the surface. It keeps the T1.3 ink while that pair clears
// the floor, then takes the dimmest step toward white that clears it. The formula is WCAG 2.1 relative luminance,
// the one the audit and tools/measure-contrast.mjs use, with a little headroom so channel rounding never lands a
// hundredth under the floor.
const CONTRAST_PATH_FLOOR = 4.55;
const CONTRAST_PATH_INK = [138, 148, 166]; // #8a94a6, the T1.3 path and helper ink

function contrastLinear(v) {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function contrastLuminance(rgb) {
  return 0.2126 * contrastLinear(rgb[0]) + 0.7152 * contrastLinear(rgb[1]) + 0.0722 * contrastLinear(rgb[2]);
}

function contrastRatio(a, b) {
  const one = contrastLuminance(a);
  const two = contrastLuminance(b);
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

function contrastPathInk(k) {
  const surface = contrastRgb(CONTRAST_MAX["--panel-2"], k);
  const ink = CONTRAST_PATH_INK.slice();
  if (contrastRatio(ink, surface) >= CONTRAST_PATH_FLOOR) return `rgb(${ink.join(" ")})`;
  // The ratio rises with every channel, so a bisection on the mix toward white finds the dimmest ink that clears
  // the floor; the rounded result is then lifted a channel at a time if rounding left it a hundredth short.
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 16; i += 1) {
    const mid = (lo + hi) / 2;
    const mixed = ink.map((v) => Math.round(v + (255 - v) * mid));
    if (contrastRatio(mixed, surface) >= CONTRAST_PATH_FLOOR) hi = mid;
    else lo = mid;
  }
  let mixed = ink.map((v) => Math.round(v + (255 - v) * hi));
  while (contrastRatio(mixed, surface) < CONTRAST_PATH_FLOOR && mixed.some((v) => v < 255)) {
    mixed = mixed.map((v) => Math.min(255, v + 1));
  }
  return `rgb(${mixed.join(" ")})`;
}

function contrastSetting() {
  try {
    const raw = localStorage.getItem(CONTRAST_KEY);
    if (raw !== null && Number.isFinite(Number(raw))) return Math.max(0, Math.min(100, Number(raw)));
  } catch {
    /* private mode */
  }
  return 15;
}
// ---- end panel contrast

// ---- the add-agent bar's green --------------------------------------------------------------
// The + bar under a worktree's agents is the one thing on the row you click to start an agent, so it is meant to be
// bright and solid. But "bright" is not one number on every screen: the same green reads like a warning label on a
// dark 4K panel. One scale moves lightness and saturation together - 0% a deep, quiet green, 100% the vivid one -
// and the bar's CSS reads the five variables this writes. Saved in this browser, applied at once.
const ADDBAR_KEY = "wtgui.addbar";
const ADDBAR_DEFAULT = 40; // a notch below the old fixed #1e6b38: still solid, less shouty
function addBarColors(pct) {
  const k = Math.max(0, Math.min(100, Number(pct))) / 100;
  const s = 42 + 18 * k; // saturation 42% .. 60%
  const l = 15 + 25 * k; // lightness 15% .. 40%
  const hsl = (l2) => `hsl(140 ${Math.round(s)}% ${Math.round(l2)}%)`;
  return {
    "--addbar": hsl(l),
    "--addbar-edge": hsl(l + 9),
    "--addbar-hover": hsl(l + 5),
    "--addbar-hover-edge": hsl(l + 13),
    "--addbar-active": hsl(l - 4),
  };
}

function addBarBrightnessSetting() {
  try {
    const raw = localStorage.getItem(ADDBAR_KEY);
    if (raw !== null && Number.isFinite(Number(raw))) return Math.max(0, Math.min(100, Number(raw)));
  } catch {
    /* private mode */
  }
  return ADDBAR_DEFAULT;
}

// ---- where the add-agent bar sits -----------------------------------------------------------
// The + bar is the row's "start another agent here" control. Under the cards it closes the list; above them it is the
// first thing in it. Which reads better depends on whether the reader is starting agents or reading them, so it is a
// switch. CSS-only: one class on the body flips the stack, so nothing repaints and the open cards keep their scroll.
const ADDBAR_TOP_KEY = "wtgui.addbarTop";
function addBarAtTop() {
  try {
    const raw = localStorage.getItem(ADDBAR_TOP_KEY);
    if (raw !== null) return raw !== "0";
  } catch {
    /* private mode */
  }
  return true; // above the cards: the reader asked for it there
}

// The grey flash says "re-read, nothing moved". It is useful when watching a row settle and noise when the board
// is busy, so it can be switched off - while the green flash, which means something actually happened, cannot.
// A body class is enough: the row still gets its class for 950ms, the animation just does not run.
function greyFlashOn() {
  try {
    return localStorage.getItem("wtgui.greyFlash") !== "0";
  } catch {
    return true;
  }
}

// ---- the assistant console command card's look (Settings > Display) -----------------------------------------
// Seven numbers, all display only and all saved in this browser like every other Display row: the preview rows a
// folded command card shows, the card's side margin, the padding of the text inside it - its sides, and its top and
// bottom - the blank lines above and below it, and the side margin the rest of the console's text keeps. Each is
// written as a CSS variable the stylesheet reads WITH today's look as its fallback (style.css, `--cmd-*` and
// `--con-side`), so an unset setting draws exactly what this panel drew before the rows existed - and the defaults
// are those fallbacks, not a second set of numbers that could drift away from them.
//
// The inside padding is three numbers, not one, because a box has four sides: `pad` is the sides, `padTop` the air
// between the card's top edge and the prompt's first row, `padBottom` the same at the foot. The blank lines are the
// OUTSIDE spacing - the card's own margin in the console, on top of the 4px frame margin every box carries - and
// they are a different row on purpose, so "more air around the card" and "more air inside it" cannot be confused.
const CMD_LOOK_KEY = "wtgui.cmdLook";
// `rows` and `blank` are counted in the card's own line (18px: a 12px body at 1.5), the rest in px.
// The unit travels WITH the value into the CSS variable - a bare `8` in `padding: var(--cmd-pad-top) var(--cmd-pad)`
// is an invalid declaration, and the whole property would fall back to the initial `0` instead of today's number.
const CMD_LOOK_DEFAULTS = Object.freeze({ rows: 2, side: 0, pad: 8, padTop: 0, padBottom: 0, blank: 0, con: 10 });
const CMD_LOOK_UNITS = Object.freeze({ rows: "", side: "px", pad: "px", padTop: "px", padBottom: "px", blank: "", con: "px" });
const CMD_LOOK_LIMITS = Object.freeze({
  rows: [1, 8],
  side: [0, 60],
  pad: [0, 32],
  padTop: [0, 32],
  padBottom: [0, 32],
  blank: [0, 4],
  con: [0, 60],
});
const CMD_LOOK_VARS = Object.freeze({
  rows: "--cmd-rows",
  side: "--cmd-side",
  pad: "--cmd-pad",
  padTop: "--cmd-pad-top",
  padBottom: "--cmd-pad-bottom",
  blank: "--cmd-blank",
  con: "--con-side",
});
// The input each row is: the name and the element's id are not always the same word (`padTop` is `cmd-pad-top`),
// and one table keeps the variable, the row and the readout from having to guess.
const CMD_LOOK_IDS = Object.freeze({
  rows: "cmd-rows",
  side: "cmd-side",
  pad: "cmd-pad",
  padTop: "cmd-pad-top",
  padBottom: "cmd-pad-bottom",
  blank: "cmd-blank",
  con: "cmd-con",
});

function cmdLook() {
  const out = { ...CMD_LOOK_DEFAULTS };
  let raw = null;
  try {
    raw = JSON.parse(localStorage.getItem(CMD_LOOK_KEY) || "null");
  } catch {
    raw = null;
  }
  if (raw && typeof raw === "object") {
    for (const name of Object.keys(out)) {
      const n = Number(raw[name]);
      if (Number.isFinite(n)) out[name] = n; // clamped in applyCommandCardLook, the one place that decides
    }
  }
  return out;
}

// Read once, so a card drawn before anyone opens Settings already follows the saved look.
let cmdLookState = cmdLook();

// Write the seven variables on :root, hand the row count to the card module (which writes `data-code-clamp`), and
// re-measure the cards already on the page: a fold that got taller or narrower moved the marker's own row with it.
function applyCommandCardLook(patch = null, { save = false } = {}) {
  if (patch && typeof patch === "object") cmdLookState = { ...cmdLookState, ...patch };
  const root = document.documentElement;
  for (const name of Object.keys(CMD_LOOK_VARS)) {
    const [lo, hi] = CMD_LOOK_LIMITS[name];
    const n = Number(cmdLookState[name]);
    const v = Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : CMD_LOOK_DEFAULTS[name];
    cmdLookState[name] = v;
    root.style.setProperty(CMD_LOOK_VARS[name], `${v}${CMD_LOOK_UNITS[name]}`);
  }
  // The card module reads this for `data-code-clamp`: one number, so the attribute and the stylesheet's fold agree.
  globalThis.wtCommandPreviewRows = cmdLookState.rows;
  if (save) {
    try {
      localStorage.setItem(CMD_LOOK_KEY, JSON.stringify(cmdLookState));
    } catch {
      /* private mode: the look applies to this tab only */
    }
    // The key above is this browser's fast first frame; the record in config.json is the panel's (public/core/looks.js).
    // The card's margins are the same console in every browser, so a restart that reopened the board on another origin
    // put them back to the stylesheet's fallbacks.
    if (typeof wtLooks === "object" && wtLooks) wtLooks.save({ cmdLook: { ...cmdLookState } });
  }
  paintCommandCardLook();
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(repaintCommandFolds);
  return cmdLookState;
}

// The rows' own values. Never rewrite the box the reader is typing into: a clamp lands on `change`, not on a
// keystroke.
function paintCommandCardLook(look = cmdLookState) {
  for (const name of Object.keys(CMD_LOOK_VARS)) {
    const el = $(CMD_LOOK_IDS[name]);
    if (!el || document.activeElement === el) continue;
    if (String(el.value) !== String(look[name])) el.value = String(look[name]);
  }
}

// Every folded card on the page: the attribute the card says it is folded to, then its marker. The attribute is
// written here as well as at render time, because a reader who changes the row count is looking at cards that were
// drawn at the old one - the stylesheet's fold moves with the variable, and the card's own number has to agree with
// it or the DOM would read one fold and the page draw another.
function repaintCommandFolds() {
  if (typeof paintCommandFoldMark !== "function") return;
  for (const box of document.querySelectorAll(".code-box.is-cmd")) {
    box.setAttribute("data-code-clamp", String(cmdLookState.rows));
    paintCommandFoldMark(box);
  }
}

// "use defaults" is the seven fallbacks: the same numbers an unset key draws, written back so the inputs can show them.
function resetCommandCardLook() {
  applyCommandCardLook({ ...CMD_LOOK_DEFAULTS }, { save: true });
}

// Paint the command card's look before the first card is drawn.
function initCommandCardLook() {
  applyCommandCardLook(null, { save: false });
}

// public/assistant.js's keydown calls this by name on window.
window.__openSkillsSearch = focusSkillsSearch;

// ---- which corner the approvals dock hangs in (Settings > Display) -------------------------------
// THE REPORT (queue row 1640). The dock is pinned over the board's corner, and it covers the reply box it is
// asking the reader to type in: his screenshot has the placeholder line, the Send reply button and the card's token
// footer underneath it. He likes the dock and wants to keep it, so it does not move by default - what he gets is a
// CHOICE about the corner it hangs in, remembered in this browser like the rest of Display, plus a card that keeps
// out of its way in whichever corner he picks.
//
// THE OTHER HALF IS MEASURED, NOT CHOSEN. public/board/approvals.js writes `--dock-h` (the dock's real height, kept
// current by a ResizeObserver) and `data-dock-open` on <html>, and public/board-table.css reserves that height on
// the dock's side of every card's composer. So this row decides WHERE the room is kept, never WHETHER it is kept:
// the composer, its Send button and the token footer are clear of the dock in all four corners.
//
// WHY THE ROW IS BUILT HERE AND NOT IN index.html. The label, the stored value and the applier are one promise -
// "the composer is always kept clear" - and this row's own files are the three that draw it. A label written in a
// second file is the one that can go stale without anything failing, so the markup travels with the applier.
const DOCK_CORNER_KEY = "wtgui.dockCorner";
const DOCK_CORNER_DEFAULT = "br"; // where the dock has always been: the reader's dock does not move unless he moves it
// The four, in the order the row offers them: today's corner first, then the three he can move it to. `cls` is the
// class public/board-table.css positions the dock with; the id is also the value the row stores and the corner
// named on <html> for the room a card reserves.
const DOCK_CORNERS = Object.freeze([
  { id: "br", label: "bottom right", cls: "dock-br" },
  { id: "bl", label: "bottom left", cls: "dock-bl" },
  { id: "tr", label: "top right", cls: "dock-tr" },
  { id: "tl", label: "top left", cls: "dock-tl" },
]);

// The stored choice, or the default. A value this build does not offer - a key written by a later one, a hand-edited
// localStorage - is not a corner at all, so it reads as the default rather than as a dock with no position class.
function dockCorner() {
  try {
    const raw = localStorage.getItem(DOCK_CORNER_KEY);
    if (DOCK_CORNERS.some((c) => c.id === raw)) return raw;
  } catch {
    /* private mode: the default, which is where the dock already is */
  }
  return DOCK_CORNER_DEFAULT;
}

// ONE applier, called from two places: this file at load (so the very FIRST paint is the stored corner, with no
// frame of the dock in the wrong place) and public/board/approvals.js inside renderApprovals (a dock drawn from a
// snapshot carries it before it is ever un-hidden). It writes the class on the DOCK - the four the CSS positions -
// and the corner on <html>, which is the one hook board-table.css reads for the room a card keeps: the composer's
// padding and its scroll-margin follow that same attribute, so the two halves cannot disagree about which side the
// room belongs on. `save` is set only by the row's own change, so a repaint can never decide for the reader.
function applyDockCorner(corner = dockCorner(), { save = false } = {}) {
  const want = DOCK_CORNERS.some((c) => c.id === corner) ? corner : DOCK_CORNER_DEFAULT;
  const dock = document.getElementById("approvals");
  if (dock) for (const c of DOCK_CORNERS) dock.classList.toggle(c.cls, c.id === want);
  document.documentElement.dataset.dockCorner = want;
  const sel = document.getElementById("dock-corner");
  if (sel && sel.value !== want) sel.value = want;
  if (save) {
    try {
      localStorage.setItem(DOCK_CORNER_KEY, want);
    } catch {
      /* private mode: the corner still applies for this page, it just will not survive a reload */
    }
  }
  return want;
}

// The row: the label (so the whole line is the control), the four corners, and one visible line saying what the
// dock does to the composer - the promise the reader asked for, on the row, not only inside a tooltip.
function dockCornerRowHtml() {
  const options = DOCK_CORNERS.map((c) => `<option value="${c.id}">${c.label}</option>`).join("");
  const title =
    "Which corner of the window the approvals dock hangs in. It stays out of the board's way by cost, not by luck: " +
    "the card whose composer you are typing in reserves the dock's measured height on the side it hangs from, so " +
    "the reply box, its Send and Queue buttons and the token footer are pushed clear of it, never covered - in every " +
    "corner. bottom right is where the dock has always been. Saved in this browser.";
  return (
    `<label class="settings-row settings-gap" for="dock-corner" title="${title.replace(/"/g, "&quot;")}">` +
    `<span>Approvals dock <span class="settings-info">\u24d8</span></span>` +
    `<select id="dock-corner">${options}</select>` +
    `<span class="settings-unit mono">the composer is always kept clear</span>` +
    `</label>`
  );
}

// Built once and wired once, at load: the row is static after this, and the choice is read from storage on every
// open, so the value a reader sees is the value the dock is drawn with.
function initDockCorner() {
  const panel = document.getElementById("settings-panel-display");
  if (panel && !document.getElementById("dock-corner")) {
    const holder = document.createElement("div");
    holder.innerHTML = dockCornerRowHtml();
    const row = holder.firstElementChild;
    if (row) panel.appendChild(row);
  }
  const sel = document.getElementById("dock-corner");
  if (sel) {
    sel.value = applyDockCorner();
    sel.addEventListener("change", () => applyDockCorner(sel.value, { save: true }));
  } else {
    applyDockCorner(); // the panel is not on this page: the dock and <html> still get the stored corner
  }
}

// Wired once, at load: the two controls are static markup (index.html), and the editor they drive is rebuilt under
// them on every read. `pipeline-select`'s `change` is the press; a keyboard user never has to open the dropdown twice.
document.getElementById("pipeline-select")?.addEventListener("change", (e) => selectPipelineTab(e.target.value));
document.getElementById("pipeline-flow-open")?.addEventListener("click", (e) => {
  e.preventDefault();
  openPipelineFlow();
});
// The refused bundle's repair. Offered only while the loader refuses the file (paintPdlPipelines hides it otherwise),
// and the press is the import with this checkout's seed — never a file the page would have to read or name.
document.getElementById("pipeline-pdl-repair")?.addEventListener("click", (e) => {
  e.preventDefault();
  void repairPipelineBundle();
});

$("btn-settings")?.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleSettings();
});
$("btn-settings-close")?.addEventListener("click", () => toggleSettings(false));
// The tab strip is painted at load, not when the panel opens: the panel the reader chose last time must be the one
// in the DOM before anything can flash the wrong tab. The search box is wired here too, on an empty box, so the
// panel is never filtered by a query left in the DOM.
initSettingsTabs();
initSettingsSearch();
initGeneralSweep();
// The Skills tab's own bar: wired here, with the rest of the window, so the caret Ctrl+Shift+S promises can be typed
// into on the very first press - the bar is static markup and its one listener set costs nothing at boot.
initSkillsSearch();
// The skills inventory is filled before the tab is ever opened: the settings search counts the rows on EVERY tab, so
// a Skills tab that only reads when it is selected would answer "no matches" for a skill the reader can plainly see
// after one press. It is a filesystem walk on the server, not a page render.
void loadSkills();
// Same reason for the permissions list: the search counts its rows too, and it must be there before the first press.
void loadPermissions();
// And the pipeline catalogue: its rows are searched and counted on every tab's badge, so it is read before the tab is
// opened rather than when it is selected.
void loadPipelines();
// The Bundles tab's rows are searched and counted too — the bundle's pipelines and the queue tasks — so both reads
// happen at boot. Its task rows open the existing task pipeline window; initBundlesPanel wires that one press.
void loadBundles();
initBundlesPanel();
// And the release notes: CHANGELOG.md at the panel root is the answer to "what changed since my build", and it is
// read before the tab is opened for the same reason the other tabs are — the settings search counts every tab.
void loadChangelog();
// The window's own gestures: the head drags it, the corner grip sizes it, and the rect is remembered in this browser.
initSettingsWindow();
// The dock's corner: the row is built into the Display tab and the stored corner is applied to the dock and to
// <html> HERE, before the first snapshot can reveal the dock - that is what makes the first paint the right corner
// rather than a frame of bottom-right followed by a jump.
initDockCorner();
// A second way in that is always on screen at the top left: the title opens Settings.
$("title-settings")?.addEventListener("click", (e) => {
  e.stopPropagation();
  toggleSettings();
});
$("font-select")?.addEventListener("change", (e) => applyFont("ui", e.target.value));
$("term-select")?.addEventListener("change", (e) => applyFont("term", e.target.value));
$("term-size-select")?.addEventListener("change", (e) => applyTermStyle({ save: true, size: e.target.value }));
// The colour follows the picker while it is dragged and is saved when it settles; a size is saved as it is chosen.
for (const [kind, set] of Object.entries(TEXT_STYLES)) {
  $(set.color)?.addEventListener("input", (e) => applyTextStyle(kind, { color: e.target.value }));
  $(set.color)?.addEventListener("change", (e) => applyTextStyle(kind, { save: true, color: e.target.value }));
  if (set.size) $(set.size)?.addEventListener("change", (e) => applyTextStyle(kind, { save: true, size: e.target.value }));
}
for (const b of document.querySelectorAll("[data-text-reset]")) b.addEventListener("click", () => resetTextStyle(b.dataset.textReset));
// The console's row spacing follows the slider while it is dragged (a live preview) and is saved when it settles, the
// way the contrast slider behaves: one key per gesture, not one per pixel of travel.
$("con-row-space")?.addEventListener("input", (e) => applyConRowSpace(e.target.value));
$("con-row-space")?.addEventListener("change", (e) => applyConRowSpace(e.target.value, { save: true }));
$("con-row-reset")?.addEventListener("click", () => resetConRowSpace());

// ---- the command card's seven rows: each applies at once, saved in this browser like the rest of Display ----
// The input is `CMD_LOOK_IDS[name]`, one per variable, so a row can only ever write the variable that names it.
const CMD_LOOK_ROWS = ["rows", "side", "pad", "padTop", "padBottom", "blank", "con"];
for (const name of CMD_LOOK_ROWS) {
  const el = $(CMD_LOOK_IDS[name]);
  if (!el) continue;
  el.addEventListener("change", () => {
    const n = Number(el.value);
    const look = applyCommandCardLook({ [name]: Number.isFinite(n) ? n : CMD_LOOK_DEFAULTS[name] }, { save: true });
    // The box shows the number that was APPLIED, not the one that was typed: a value over the ceiling lands on the
    // ceiling, and the reader has to see that rather than a box that disagrees with the card.
    el.value = String(look[name]);
  });
}
$("cmd-look-reset")?.addEventListener("click", () => {
  resetCommandCardLook();
  showBanner("command card: back to the defaults - 2 preview rows, no side margin, 8px side padding, no inside padding at the top or bottom, no blank lines, a 10px console text inset");
});

// ---- the question box's look: tint, size, density, and whether the typed answer is offered --------
for (const btn of document.querySelectorAll("[data-q-tint]")) {
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    applyQLook({ tint: btn.dataset.qTint });
  });
}
$("q-size")?.addEventListener("change", (e) => {
  const n = Number(e.target.value);
  const look = applyQLook({ size: Number.isFinite(n) && n > 0 ? n : Q_SIZE_DEFAULT });
  // Show the clamped value: typing 40 lands on 18, and the box must say so rather than silently disagree.
  e.target.value = String(look.size);
});
$("q-width")?.addEventListener("change", (e) => {
  const n = Number(e.target.value);
  const look = applyQLook({ width: Number.isFinite(n) && n > 0 ? n : 0 });
  e.target.value = String(look.width);
});
for (const btn of document.querySelectorAll("[data-q-width-set]")) {
  btn.addEventListener("click", (e) => {
    e.preventDefault();
    applyQLook({ width: Number(btn.dataset.qWidthSet) || 0 });
  });
}
$("q-compact")?.addEventListener("change", (e) => applyQLook({ compact: Boolean(e.target.checked) }));
$("q-typed")?.addEventListener("change", (e) => {
  applyQLook({ typed: Boolean(e.target.checked) });
  // The typed row is markup, not only CSS: an open question has to be redrawn to gain or lose it.
  renderJobs();
});
$("grey-flash")?.addEventListener("change", (e) => applyGreyFlash(Boolean(e.target.checked)));
$("event-flash")?.addEventListener("change", (e) => {
  state.eventFlash = Boolean(e.target.checked);
  saveAnchorFlag(EVENT_FLASH_KEY, state.eventFlash);
});
$("stabilize-reorder")?.addEventListener("change", (e) => applyStabilize(Boolean(e.target.checked)));

// What the row's ⟳ does with a mismatch: never / ask (one card) / start it. Per browser, because the click is this
// reader's, and read again on every click rather than cached, so flipping it needs no reload.
$("refresh-agent")?.addEventListener("change", (e) => {
  const mode = saveRefreshAgent(e.target.value);
  showBanner(
    mode === "off"
      ? "row refresh: never starts an agent — the cheap pass and its journal are all"
      : mode === "auto"
        ? "row refresh: starts the double-check agent itself when the cheap pass finds a mismatch"
        : "row refresh: offers the double-check agent on one card when the cheap pass finds a mismatch",
  );
});

// Refresh everything, or only what is on screen. The scans happen in the server, so this is a server setting: it is
// written to the panel's config.json and applies to whichever browser is open.
$("scan-mode")?.addEventListener("change", async (e) => {
  const before = state.settings?.scanMode === "visible" ? "visible" : "all";
  const mode = e.target.value === "visible" ? "visible" : "all";
  try {
    const r = await apiFetch("/api/settings/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode }) }, { timeoutMs: 10000 });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    state.settings.scanMode = d.mode || mode;
    paintConfigLine();
    showBanner(mode === "visible" ? "refresh: only the projects on screen" : "refresh: every project");
    reportVisibility({ force: true });
  } catch (err) {
    e.target.value = before;
    showBanner(`could not change the refresh mode: ${err.message}`);
  }
});

$("btn-scan-root-add")?.addEventListener("click", () => void addScanRootFromInput());
$("scan-root-input")?.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  e.preventDefault();
  void addScanRootFromInput();
});
$("scan-roots")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-scan-root-remove]");
  if (!btn) return;
  const gone = String(btn.dataset.scanRootRemove || "").toLowerCase();
  void saveScanRoots(scanRootsConfigured().filter((p) => p.toLowerCase() !== gone));
});

$("agent-cleanup")?.addEventListener("change", async (e) => {
  const want = Boolean(e.target.checked);
  const before = agentCleanupStored();
  const preview = $("agent-cleanup-preview");
  if (preview) {
    preview.textContent = "saving…";
    preview.classList.remove("bad");
  }
  try {
    const r = await apiFetch(
      "/api/settings/cleanup",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ agentCleanup: want }) },
      { timeoutMs: 10000 },
    );
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    state.settings = { ...(state.settings || {}), ...(d.settings || {}) };
    paintAgentCleanup();
    showBanner(
      want
        ? "agent cleanup: on — a tree goes only when its project's own grant allows it, its PR reads MERGED and it is clean"
        : "agent cleanup: off — nothing an agent says removes a worktree; you remove them from the row's ✕",
    );
  } catch (err) {
    e.target.checked = before;
    paintAgentCleanup(`could not change it: ${err.message}`, true);
    showBanner(`could not change agent cleanup: ${err.message}`);
  }
});

// ---- end agent cleanup (the row's readers and painters live in public/settings-window.js)
