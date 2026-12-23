// board/banner.js - the banner that floats under the topbar and the green note beside it, cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is 13,552 lines in one lane, and docs/reports/app-js-module-map-2026-12-22.html
// ranks this block first of its six cuts, for queue row 1450: 214 lines for a seam of nothing at all. It is a MOVE,
// not a module conversion - not one body was rewritten and not one call site was touched. The one name the band held
// that belongs to the toolbar, readNow, stayed in app.js, because it is the toolbar's POST helper and the only thing
// in the band that reads apiFetch and resync; what moved is the bar itself, 189 lines.
//
// WHAT IS HERE
//
//   the layer's place     placeBanner: the fixed box under the topbar and the board's own column, both measured at
//                         the page zoom the same way assistant.js's cssPx measures the rail.
//   the setting           BANNER_SECONDS_KEY, BANNER_SECONDS_DEFAULT, BANNER_SECONDS_MAX, BANNER_NOTE_MS and
//                         bannerSeconds: how long a red failure stays (0 to 30 s, 5 by default, 0 = until its close
//                         button), read at arm time so a change applies to the next failure.
//   the red bar's clock   noteTimer, bannerTimer, stopBannerTimer, bannerHeld, armBannerTimer, hideBanner and
//                         showBanner: the clock, its pointer and keyboard holds read from the DOM rather than kept
//                         in a flag, and the message that arms it.
//   the green note        showNote and its own four seconds, which the Board tab's setting never touches.
//   the Settings row      paintBannerSetting and saveBannerSetting: the Board tab's seconds row, its clamp and its
//                         saved confirmation.
//   the wiring            the six listeners (pointerenter, pointerleave, focusin, focusout, the seconds input's
//                         change and keydown, the bar's close button), the first paintBannerSetting() and the
//                         ResizeObserver plus the resize listener that keep the bar placed.
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   $ (public/core/dom-format.js, which index.html loads well before this file), and the browser's own document,
//   window, localStorage, getComputedStyle and ResizeObserver. Nothing else: the block reads no `state`, at load or
//   after, which is what makes it liftable.
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: a top-level `function`
// here is a window property and a top-level `let` (noteTimer, bannerTimer) is a binding every other script reads by
// bare name. index.html loads this file before app.js, which calls these names by bare name and re-exports them on
// window.WMApp.banner. It has to sit BEFORE app.js: app.js builds that door while it loads, so a later tag would
// leave the door reading names still in their temporal dead zone. The load-time work is listener registration, one
// paintBannerSetting() and the two observers, and none of it reads `state`, so the order costs nothing at boot.
//
// RE-MEASURED ON 7532e044. The card names 6,450-6,663 (214 lines), of which it says 195 move. Measured on this base:
// the bar's own span is 6,451-6,639, 189 lines, and readNow keeps both its 19-line function and the four-line
// comment above it (6,641-6,644), because that comment introduces readNow and readNow stays. The card's 195 is 214
// minus readNow's 19, which counts the two separator blanks and readNow's own comment as part of the band; the
// arithmetic does not change what belongs to whom. The 189 lines here are byte-identical to the base span.

// The banner FLOATS under the sticky topbar, so a message that appears moves nothing on the board. The layer is
// the fixed box and its three sides are measured here: the topbar's height (it wraps to a second row on a narrow
// window, so it is never a constant) and the board's own column, which is what keeps the docked rail uncovered.
// A measured client rect is VISUAL px while a length written to `style` is LAYOUT px, so both are divided by the
// page zoom — the same conversion assistant.js's `cssPx` makes for the rail.
function placeBanner() {
  const layer = $("banner-layer");
  const topbar = document.querySelector(".topbar");
  const main = document.querySelector(".shell > main");
  if (!layer || !topbar || !main) return;
  const z = parseFloat(getComputedStyle(document.documentElement).zoom) || 1;
  const vw = document.documentElement.clientWidth || window.innerWidth;
  const bar = topbar.getBoundingClientRect();
  const col = main.getBoundingClientRect();
  layer.style.top = `${Math.max(0, bar.height / z)}px`;
  layer.style.left = `${Math.max(0, col.left / z)}px`;
  layer.style.right = `${Math.max(0, vw - col.right / z)}px`;
}

// ---- how long a red failure stays before it takes itself away -----------------------------------
// A failure used to sit there until its ✕ was pressed, so on a board that polls every few seconds it could outlive
// the condition it described and still be read minutes later. A red message now hides itself after the seconds in
// Settings → Board (0 keeps it until the ✕), the clock pauses while the pointer or the keyboard focus is inside the
// bar, and the ✕ is still an instant dismissal. The green confirmation is not a failure: it keeps its own four
// seconds whatever this is set to.
const BANNER_SECONDS_KEY = "wtgui.bannerSeconds";
const BANNER_SECONDS_DEFAULT = 5;
const BANNER_SECONDS_MAX = 30;
const BANNER_NOTE_MS = 4000;

function bannerSeconds() {
  let raw = null;
  try {
    raw = localStorage.getItem(BANNER_SECONDS_KEY);
  } catch {
    // A browser that refuses storage still gets the panel's default; the setting just will not persist.
    return BANNER_SECONDS_DEFAULT;
  }
  if (raw === null) return BANNER_SECONDS_DEFAULT;
  const text = String(raw).trim();
  if (text === "") return BANNER_SECONDS_DEFAULT;
  const n = Number(text);
  if (!Number.isFinite(n)) return BANNER_SECONDS_DEFAULT;
  return Math.max(0, Math.min(BANNER_SECONDS_MAX, Math.round(n)));
}

let noteTimer = 0;
let bannerTimer = 0;

function stopBannerTimer() {
  clearTimeout(bannerTimer);
  bannerTimer = 0;
}

// Is the bar being held? Asked of the DOM rather than kept in a flag: a flag set on pointerenter survives the bar
// being hidden under the pointer and would silence the next failure's clock.
function bannerHeld() {
  const b = $("banner");
  if (!b) return false;
  return b.matches(":hover") || b.contains(document.activeElement);
}

// (Re)start the red banner's clock. Called when a message goes up and when a hold ends, so a failure gets the full
// delay from the moment the reader stops reading it — not the remainder of the old one.
function armBannerTimer() {
  stopBannerTimer();
  if (bannerHeld()) return;
  const ms = bannerSeconds() * 1000;
  if (ms <= 0) return;
  bannerTimer = setTimeout(() => {
    bannerTimer = 0;
    if (bannerHeld()) return armBannerTimer();
    hideBanner();
  }, ms);
}

function hideBanner() {
  const b = $("banner");
  if (!b) return;
  clearTimeout(noteTimer);
  noteTimer = 0;
  stopBannerTimer();
  b.classList.add("hidden");
  b.classList.remove("ok");
}

function showBanner(msg) {
  const b = $("banner");
  if (!b) return;
  if (!msg) return hideBanner();
  const text = $("banner-text");
  if (text) text.textContent = msg;
  else b.textContent = msg;
  const x = b.querySelector(".banner-x");
  if (x) x.hidden = false;
  // The green note's pending timer must not take a failure away, and a second failure restarts the clock: the
  // message the reader is looking at now is the one that gets the full delay.
  clearTimeout(noteTimer);
  noteTimer = 0;
  b.classList.remove("ok");
  placeBanner();
  b.classList.remove("hidden");
  armBannerTimer();
}

// The Board tab's seconds row: the number the bar's clock reads. A typed value is clamped on change (and Enter),
// like the other numeric rows.
function paintBannerSetting(note = "") {
  const input = $("banner-seconds");
  const seconds = bannerSeconds();
  if (input && document.activeElement !== input) input.value = String(seconds);
  const preview = $("banner-preview");
  if (preview) {
    const what = seconds
      ? `a red failure hides itself after ${seconds} s`
      : "a red failure stays until its ✕ (0 = never hides itself)";
    preview.textContent = note ? `${note} — ${what}` : `${what}, unless you hover or focus it (a green note still goes after 4 s)`;
  }
}

function saveBannerSetting(value) {
  const raw = Number(value);
  if (!Number.isFinite(raw)) {
    paintBannerSetting("NOT SAVED — give a number of seconds, 0 to keep failures until ✕");
    return;
  }
  const clamped = Math.max(0, Math.min(BANNER_SECONDS_MAX, Math.round(raw)));
  try {
    localStorage.setItem(BANNER_SECONDS_KEY, String(clamped));
  } catch {
    paintBannerSetting("NOT SAVED — this browser refused to store the setting");
    return;
  }
  // A failure already on screen follows the new number at once: 0 leaves it alone, a number gives it the full new
  // delay rather than whatever was left of the old one.
  const b = $("banner");
  if (b && !b.classList.contains("hidden") && !b.classList.contains("ok")) armBannerTimer();
  paintBannerSetting(clamped === Math.round(raw) ? "saved" : `saved, clamped to ${BANNER_SECONDS_MAX} s`);
}

// Holding the bar pauses the clock; letting go starts the full delay again. Pointer and keyboard are separate
// entries because the ✕ is a real focus target: tabbing to it and reading is the same pause as pointing at it.
$("banner")?.addEventListener("pointerenter", stopBannerTimer);
$("banner")?.addEventListener("pointerleave", armBannerTimer);
$("banner")?.addEventListener("focusin", stopBannerTimer);
$("banner")?.addEventListener("focusout", (e) => {
  const b = $("banner");
  if (b && e.relatedTarget && b.contains(e.relatedTarget)) return;
  armBannerTimer();
});
$("banner-seconds")?.addEventListener("change", (e) => saveBannerSetting(e.target.value));
$("banner-seconds")?.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    saveBannerSetting(e.target.value);
    e.target.blur();
  }
});
paintBannerSetting();

// A short green confirmation (the red banner is for failures): used when a gesture did what it said
// without opening a dialog, e.g. an agent attaching itself to the worktree it was already sitting in.
// It is not a failure to dismiss, so it carries no ✕ and takes itself away after four seconds — its own
// fixed number, not the Board tab's, which is about failures.
function showNote(msg) {
  const b = $("banner");
  if (!b) return;
  const text = $("banner-text");
  if (text) text.textContent = msg;
  else b.textContent = msg;
  const x = b.querySelector(".banner-x");
  if (x) x.hidden = true;
  b.classList.add("ok");
  placeBanner();
  b.classList.remove("hidden");
  // A note can replace a red bar: the red bar's clock must not take the green one away at its own deadline.
  stopBannerTimer();
  clearTimeout(noteTimer);
  noteTimer = setTimeout(hideBanner, BANNER_NOTE_MS);
}

$("banner")?.querySelector(".banner-x")?.addEventListener("click", () => hideBanner());
// Two things the layer is measured against move without a window resize: the topbar (it wraps) and the board's
// column (the rail opens, closes and is dragged). One observer on both keeps the bar where it belongs.
if (typeof ResizeObserver === "function") {
  const bannerResize = new ResizeObserver(() => placeBanner());
  for (const el of [document.querySelector(".topbar"), document.querySelector(".shell > main")]) if (el) bannerResize.observe(el);
}
window.addEventListener("resize", placeBanner);
