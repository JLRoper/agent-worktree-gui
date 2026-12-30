// search-reveal.js - where the matched WORD has to sit for the reader to read it, and which fold that word is behind.
//
// WHY THIS EXISTS. The assistant's turn search walks the hits with the arrow keys. It marked the hit inside its row
// and left the transcript exactly where it was (a step moved only the popover's own list), so a match on a row below
// the card's visible area was marked where nobody could see it: the reader got the CARD opened with the golden mark
// off screen and no context around the word. On Enter it centred the TURN, which is the wrong thing to centre when
// the find is one line of a long console. And a match inside a folded tool group was marked inside a `hidden` body,
// which is not marked at all as far as the page is concerned.
//
// TWO RULES, both arithmetic over measured rectangles:
//
//   * THE BAND. The popover is fixed and floats over the top of the card, so the area a mark can be READ in is the
//     card's own scroller minus whatever the popover covers. `band()` names that area; `target()` puts the MARK's
//     own centre at the band's centre, in the scroller's own coordinates, clamped to what the scroller can reach.
//     Centring rather than "nearest edge" is the point: the reader is reading AROUND the word, so the word belongs
//     in the middle of what is visible, not against an edge that may be the popover's shadow.
//   * THE ONE ROW. A hit inside a folded tool group (a call row whose `.tgrp-out` is `hidden`, a stored result under
//     `.call-body`, a file's text under `.code-body`, a long fence under `.md-fence-body`) can only be read once
//     that ONE row is unfolded. `foldsToOpen()` answers the shut folds on the path from the turn to the match and
//     nothing else - never a sibling group, never another turn, never the card's paging.
//
// `enterAction()` is the third rule this walk needed, kept here because it is a decision about the WALK's state and
// not about the DOM: Enter before the walk has moved steps the walk one row DOWN (exactly what ArrowDown does), and
// only a walk that has already moved lands on the word. A reader who typed a filter and pressed Enter without
// looking at the list gets the next match, not the first one already in front of them.
//
// Published on globalThis as `wtSearchReveal`, loaded as a classic script by public/index.html before assistant.js
// and imported by test/assistant-search-reveal.test.js - the load contract public/core/search-scroll.js has.
// `band`, `target`, `foldsToOpen` and `enterAction` are pure over plain numbers and plain objects; `place`,
// `placeWindow` and `shows` read two nodes, and take stubs, which is what keeps the test a unit test.
(function (root) {
  "use strict";

  const num = (value, fallback = 0) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };

  /**
   * One measured rectangle, as `getBoundingClientRect` answers it, reduced to what the rules need. `bottom` may be
   * given directly or as `top + height`; a rectangle without a usable top or bottom is not a measurement.
   */
  function rectOf(rect) {
    if (!rect) return null;
    const top = Number(rect.top);
    if (!Number.isFinite(top)) return null;
    const bottom = Number.isFinite(Number(rect.bottom))
      ? Number(rect.bottom)
      : Number.isFinite(Number(rect.height))
        ? top + Number(rect.height)
        : NaN;
    if (!Number.isFinite(bottom)) return null;
    return {
      top,
      bottom,
      left: Number.isFinite(Number(rect.left)) ? Number(rect.left) : null,
      right: Number.isFinite(Number(rect.right)) ? Number(rect.right) : null,
    };
  }

  /**
   * The part of `scroller` a reader can see the mark in, in viewport coordinates.
   *
   * The whole scroller, unless a fixed popover overlaps it: then the band starts under the popover's bottom edge, so
   * a mark is never placed where the list is drawn over it. A popover that does not overlap the scroller (another
   * pane's bar, a list dragged aside) narrows nothing. A popover that covers the scroller entirely leaves no band
   * below it, and the answer is the whole scroller: the mark is still brought into view, and the reader who put the
   * list there can move it.
   *
   * @returns {{top: number, bottom: number, centre: number, height: number, underPopover: boolean}|null}
   */
  function band({ scroller = null, popover = null } = {}) {
    const s = rectOf(scroller);
    if (!s) return null;
    const p = rectOf(popover);
    const overlaps =
      Boolean(p) && (s.left == null || p.left == null || (p.right > s.left && p.left < s.right));
    if (overlaps && p.bottom > s.top && p.bottom < s.bottom) {
      return { top: p.bottom, bottom: s.bottom, centre: p.bottom + (s.bottom - p.bottom) / 2, height: s.bottom - p.bottom, underPopover: true };
    }
    return { top: s.top, bottom: s.bottom, centre: s.top + (s.bottom - s.top) / 2, height: Math.max(0, s.bottom - s.top), underPopover: false };
  }

  /**
   * The `scrollTop` that puts the MARK's centre at the band's centre.
   *
   * `scrollTop` is where the scroller stands now and `maxScroll` is `scrollHeight - clientHeight`, so the answer can
   * never ask for a position the scroller does not have. The delta is added to the CURRENT offset rather than
   * derived from a content coordinate: the mark's rectangle is on screen, so how far it has to travel is exactly the
   * distance between the two centres, and a scroller at either end clamps instead of jumping.
   */
  function target({ scroller = null, popover = null, mark = null, scrollTop = 0, maxScroll = Infinity } = {}) {
    const b = band({ scroller, popover });
    const m = rectOf(mark);
    if (!b || !m) return null;
    const at = num(scrollTop);
    const markCentre = m.top + (m.bottom - m.top) / 2;
    const max = Math.max(0, Math.floor(num(maxScroll, Number.POSITIVE_INFINITY)));
    const wanted = Math.round(at + (markCentre - b.centre));
    const next = Math.min(max, Math.max(0, wanted));
    return { scrollTop: next, delta: next - at, band: b, markCentre, wanted, clamped: next !== wanted };
  }

  /**
   * Apply `target()` to a scroller, a popover (or null) and a mark. Returns the answer, or null when any of the
   * three cannot be measured. A plain `scrollTop` write: no `scrollIntoView`, no smooth behaviour, so a held arrow
   * does not queue animations and a press is one instantaneous placement.
   */
  function place(scroller, popover, mark) {
    if (!scroller || typeof scroller.getBoundingClientRect !== "function") return null;
    if (!mark || typeof mark.getBoundingClientRect !== "function") return null;
    const pop = popover && !popover.hidden && typeof popover.getBoundingClientRect === "function" ? popover : null;
    const out = target({
      scroller: scroller.getBoundingClientRect(),
      popover: pop ? pop.getBoundingClientRect() : null,
      mark: mark.getBoundingClientRect(),
      scrollTop: num(scroller.scrollTop),
      maxScroll: num(scroller.scrollHeight) - num(scroller.clientHeight),
    });
    if (!out) return null;
    scroller.scrollTop = out.scrollTop;
    return out;
  }

  /**
   * The same placement when the PAGE is the scroller (a card that does not scroll itself): the window's own
   * scroll, measured against the window's viewport. Returns the answer, or null with no mark or no `scrollTo`.
   */
  function placeWindow(popover, mark) {
    if (!mark || typeof mark.getBoundingClientRect !== "function") return null;
    if (typeof root.scrollTo !== "function" || !Number.isFinite(Number(root.innerHeight))) return null;
    const pop = popover && !popover.hidden && typeof popover.getBoundingClientRect === "function" ? popover : null;
    const out = target({
      scroller: { top: 0, bottom: Number(root.innerHeight), left: 0, right: Number(root.innerWidth) || 0 },
      popover: pop ? pop.getBoundingClientRect() : null,
      mark: mark.getBoundingClientRect(),
      scrollTop: num(root.scrollY),
      maxScroll: Number.isFinite(Number(root.document?.documentElement?.scrollHeight))
        ? Number(root.document.documentElement.scrollHeight) - Number(root.innerHeight)
        : Infinity,
    });
    if (!out) return null;
    root.scrollTo({ top: out.scrollTop });
    return out;
  }

  /**
   * Is the mark's centre inside the band right now? The reader's question, and what a verifier can ask a real page
   * without knowing the arithmetic.
   */
  function shows(scroller, popover, mark) {
    if (!mark || typeof mark.getBoundingClientRect !== "function") return false;
    const b = band({ scroller: scroller && typeof scroller.getBoundingClientRect === "function" ? scroller.getBoundingClientRect() : null, popover: popover && !popover.hidden ? popover.getBoundingClientRect() : null });
    const m = rectOf(mark.getBoundingClientRect());
    if (!b || !m) return false;
    const centre = m.top + (m.bottom - m.top) / 2;
    return centre >= b.top - 0.5 && centre <= b.bottom + 0.5;
  }

  /**
   * Which folds on the path from the turn to the match have to open, outermost first.
   *
   * `chain` is the folds the page walked, outermost first, each `{kind, key, open}` - `kind` is the shape the fold
   * draws (`group`, `call`, `fence`, `box`), `key` is the identity the reader's own open state is remembered under,
   * and `open` is whether the body is showing now. The answer holds the SHUT ones and only those: an already open
   * fold is not a press, a sibling fold is not on the path at all, and a chain with nothing shut answers nothing.
   * That is the whole of "unfold only the row holding the match" - the page presses exactly the heads this names.
   */
  function foldsToOpen(chain) {
    const list = Array.isArray(chain) ? chain : [];
    const out = [];
    for (const fold of list) {
      if (!fold || fold.open !== false) continue;
      out.push({ kind: String(fold.kind || ""), key: String(fold.key || "") });
    }
    return out;
  }

  /**
   * What Enter means to the walk. `stepped` is whether the walk has moved since this answer was read - an arrow
   * press, a Shift+Enter, a click on a row. Before it has moved, Enter is the walk's first press and steps one row
   * down; after it has moved, Enter lands on the current row. A new query resets the flag, so Enter steps again.
   */
  function enterAction({ stepped = false } = {}) {
    return stepped === true ? "land" : "step-forward";
  }

  root.wtSearchReveal = { band, target, place, placeWindow, shows, foldsToOpen, enterAction };
})(globalThis);
