// THE ORDER THE LINKS TAB DRAWS IN: `edited` (newest change first, the registry's own answer) or `created` (newest
// filed first, whatever has been amended since).
//
// The mode lives in this panel's config.json, beside `initiativeOrder`, for the reason that setting does: it outlives
// a tab and a restart, it applies to every browser, and it is read on every request so a save takes effect on the next
// read rather than at the next boot. The store does not hold it - the stamps are on the records and the mode is the
// panel's preference - and the page never invents a third value: every snapshot carries one of these two ids.
//
// ONE DEFINITION, THREE READERS. routes/settings.js validates a posted mode against it, server.js normalises the config
// key at boot and puts it on every snapshot (`settings.linksSort` plus the two rows), and the page's own copy is
// public/core/links-tab.js, which carries the sort itself and cannot import this file (it is a classic script).
export const LINK_SORT_MODES = Object.freeze(["edited", "created"]);

// A panel that has never been told draws the order the registry has always answered in: newest change first.
export const LINK_SORT_DEFAULT = "edited";

export const LINK_SORT_INFO = Object.freeze([
  {
    id: "edited",
    label: "edited",
    hint: "newest change first - the reference the reader touched last is at the top, which is the order the registry answers in",
  },
  {
    id: "created",
    label: "created",
    hint: "newest filed first - the order the references were added, whatever has been amended since",
  },
]);

/** A stored or posted value as one of the two orders. Anything else is the default, never a thrown error. */
export function linkSortModeFrom(value) {
  const id = String(value ?? "")
    .trim()
    .toLowerCase();
  return LINK_SORT_MODES.includes(id) ? id : LINK_SORT_DEFAULT;
}

/** The row the control and the settings line read, always one of the two. */
export function linkSortModeInfo(mode) {
  const id = linkSortModeFrom(mode);
  return LINK_SORT_INFO.find((row) => row.id === id) || LINK_SORT_INFO[0];
}
