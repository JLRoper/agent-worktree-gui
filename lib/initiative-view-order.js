// THE ORDER THE INITIATIVES TAB DRAWS IN: `recency` (newest modification first, sorted when the tab is entered) or
// `position` (the reader's own arrangement, the 1..n order the arrows write).
//
// The mode lives in this panel's config.json, beside `initiativePermissions`, for the reason that setting does: it
// outlives a tab and a restart, it applies to every browser, and it is read on every request so a save takes effect on
// the next read rather than at the next boot. The store does not hold it - the pins are on the records, the mode is
// the panel's preference - and the page never invents a third value: the read carries these two ids.
//
// ONE DEFINITION, TWO READERS. routes/settings.js validates a posted mode against it, routes/initiatives-read.js puts
// the label and the hint on the wire for the header switch, and server.js normalises the config key at boot. The
// page's own copy is public/core/initiative-sort.js, which also carries the sort itself and cannot import this file
// (it is a classic script).
export const INITIATIVE_ORDER_MODES = Object.freeze(["recency", "position"]);

// The tab's entry behaviour is the reader's ask: sort the unpinned cards by last modification when the tab is
// entered. An install that has never been told reads as `recency`, and the header says so.
export const INITIATIVE_ORDER_DEFAULT = "recency";

export const INITIATIVE_ORDER_INFO = Object.freeze([
  {
    id: "recency",
    label: "by last change",
    hint: "cards sort when the tab is entered, newest modification first - a card on screen never reorders, and an arrow press switches the list to by position",
  },
  {
    id: "position",
    label: "by position",
    hint: "the order the arrows set, drawn as stored - nothing sorts on entry, and a card changed elsewhere keeps its place",
  },
]);

/** A stored or posted value as one of the two modes. Anything else is the default, never a thrown error. */
export function initiativeOrderModeFrom(value) {
  const id = String(value ?? "")
    .trim()
    .toLowerCase();
  return INITIATIVE_ORDER_MODES.includes(id) ? id : INITIATIVE_ORDER_DEFAULT;
}

/** The row the header switch and the mode line read, always one of the two. */
export function initiativeOrderModeInfo(mode) {
  const id = initiativeOrderModeFrom(mode);
  return INITIATIVE_ORDER_INFO.find((row) => row.id === id) || INITIATIVE_ORDER_INFO[0];
}
