// board/paste-chips.js - a big paste collapses, in place at the caret, into one inline chip.
//
// WHY THIS FILE EXISTS. A <textarea> cannot hold an inline widget: its text is either text or it is not
// editable, so "one chip you can type quotes around" is a contenteditable box with the pasted block as a
// NON-EDITABLE INLINE ATOM inside it. This module is the paste policy for that atom, for every box the reader
// writes a prompt in, and there is one implementation of it - no per-box copy.
//
// THE VALUE CONTRACT (the reason the box could stop being a textarea). Exactly one place reads a box's text:
//
//     readBox(box)  ->  the same string `box.value` used to give, with every chip serialized back to the
//                       text it swallowed, in position.
//
// Every reader of a prompt box (send, steer, queue, draft save, history recall, the Clear button) goes
// through it, and every writer goes through writeBox/writeBoxModel. A chip therefore never changes what a
// caller sees; it only changes what the reader sees.
//
// WHERE THE CHIP'S TEXT LIVES. In the panel's state, keyed by an id - `state.pasteChips` (id -> {text, lines})
// - never only in the DOM. The card on this board is rebuilt on every scan, so a chip that lived only in the
// markup would come back as a stranger (or not at all); `state.boxModels` (box key -> chip/text segments) is
// what a rebuild and a reload replay, and the same pair is mirrored into sessionStorage so a reload brings a
// pasted block back with its text instead of losing a 400-line paste to one accidental F5.
//
// BELOW THE THRESHOLD a short paste is plain inline text rather than a chip, and an image or file paste is still
// the attachment chip board/attachments.js owns (the paste side steps aside for it - see its paste listener).
// The short paste is still written by the paste side, so it is recorded for Ctrl+Z exactly as a chip is.
//
// THE MODULE IS THREE CLASSIC SCRIPTS SINCE ROWS 517 AND 518, all cut out of this one. board/chip-edit.js is the
// atom's construction and every way the reader edits one; board/chip-paste.js is what a paste does and this
// module's own events (pasteInto, the composer's undo stack, the six document listeners). What is left here is
// the entry point, and it is the half every reader of a prompt box goes through: the thresholds, the model, the
// one reader and its writers, the box model, the chip drafts and the caret. It still publishes
// window.WMApp.board.pasteChips with every name it had - the nine chip names are read back off
// window.WMApp.board.chipEdit and the five paste names off window.WMApp.board.chipPaste, at the bottom of this
// file.
//
// Loaded as a classic script AFTER board/chip-edit.js and board/chip-paste.js and BEFORE app.js (see
// index.html), so the two modules it re-exports from exist when this file's surface is built, and its globals
// exist by the time app.js builds its state and wires its own handlers. It reaches out for `state` by name at
// call time, exactly as board/attachments.js does.


// ---- the thresholds, and what a chip says ------------------------------------------------
// A paste collapses when it is long enough to be worth collapsing: 300 characters or 5 lines, whichever it
// hits first. The label shows the line count and the first characters, and the preview is display only.
const PASTE_CHIP_MIN_CHARS = 300;
const PASTE_CHIP_MIN_LINES = 5;
const PASTE_CHIP_PREVIEW = 40;

// The chip-bearing drafts, mirrored per browser tab. Only drafts that CARRY a chip are mirrored: a plain
// draft is plain text and behaves exactly as it did before this feature (nothing here is remembered for it),
// while a pasted block is the one thing nobody wants to lose to a reload.
const CHIP_DRAFT_KEY = "wtgui.chipDrafts";
const CHIP_DRAFT_MAX = 8;
const CHIP_DRAFT_BYTES = 3 * 1024 * 1024;

// ---- the model ---------------------------------------------------------------------------

// The lines a paste counts as. A trailing newline is not a line of its own (a copied block almost always
// ends with one), so "4 lines plus a final newline" stays below the 5-line threshold and pastes as text.
// CRLF is normalised to LF, which is what a textarea's own value does with a pasted block today.
function pasteText(raw) {
  const text = String(raw == null ? "" : raw).replace(/\r\n?/g, "\n");
  const parts = text.split("\n");
  if (parts.length > 1 && parts[parts.length - 1] === "") parts.pop();
  return { text, lines: Math.max(1, parts.length) };
}

function pasteShouldChip(text) {
  return text.length >= PASTE_CHIP_MIN_CHARS || pasteText(text).lines >= PASTE_CHIP_MIN_LINES;
}

function chipText(id) {
  const c = state.pasteChips && state.pasteChips.get(id);
  return c && typeof c.text === "string" ? c.text : "";
}

function chipLabel(lines, text) {
  const flat = String(text).replace(/\s+/g, " ").trim();
  const preview = flat.length > PASTE_CHIP_PREVIEW ? `${flat.slice(0, PASTE_CHIP_PREVIEW)}\u2026` : flat;
  return `[Pasted ${lines} line${lines === 1 ? "" : "s"}: ${preview}]`;
}

function loadPasteChipState() {
  const out = { chips: new Map(), drafts: new Map(), seq: 0 };
  let raw = null;
  try {
    raw = JSON.parse(sessionStorage.getItem(CHIP_DRAFT_KEY) || "null");
  } catch {
    raw = null; // no storage (private mode, a blocked tab): chips live for this page's life, which is enough
  }
  const chips = raw && raw.chips && typeof raw.chips === "object" ? raw.chips : {};
  for (const [id, c] of Object.entries(chips)) {
    if (!c || typeof c.text !== "string") continue;
    const text = c.text;
    out.chips.set(id, { text, lines: Number(c.lines) || pasteText(text).lines });
    const n = Number(String(id).replace(/^pc/, ""));
    if (Number.isFinite(n) && n > out.seq) out.seq = n;
  }
  const drafts = raw && raw.drafts && typeof raw.drafts === "object" ? raw.drafts : {};
  for (const [key, model] of Object.entries(drafts)) {
    const clean = cleanModel(model).filter((s) => s.t !== "chip" || out.chips.has(s.id));
    if (clean.length) out.drafts.set(key, clean);
  }
  return out;
}

// Text segments merge, empty ones vanish, a chip that no longer has its text does not survive: the model is
// the box's own content read back, so it has to serialize to exactly the string the draft holds.
function cleanModel(model) {
  const out = [];
  if (!Array.isArray(model)) return out;
  for (const seg of model) {
    if (!seg || typeof seg !== "object") continue;
    if (seg.t === "chip" && typeof seg.id === "string") out.push({ t: "chip", id: seg.id });
    else if (seg.t === "text" && typeof seg.v === "string" && seg.v) {
      const last = out[out.length - 1];
      if (last && last.t === "text") last.v += seg.v;
      else out.push({ t: "text", v: seg.v });
    }
  }
  return out;
}

function modelText(model) {
  return cleanModel(model)
    .map((s) => (s.t === "chip" ? chipText(s.id) : s.v))
    .join("");
}

// What is in the box right now, as segments. The DOM is the working copy while the reader types; this is what
// the panel remembers, and what a rebuild replays.
function serializeBox(box) {
  const out = [];
  const push = (v) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last && last.t === "text") last.v += v;
    else out.push({ t: "text", v });
  };
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === 3) {
        // A typing engine writes a NON-BREAKING space where its own text goes (a space at the end of a line, or
        // next to a chip) so the space stays visible. A textarea never did that, and the reader typed a space,
        // so it is read back as the space it was typed as. A chip's own text is untouched: that is the paste.
        push(child.data.replace(/\u00a0/g, " "));
        continue;
      }
      if (child.nodeType !== 1) continue;
      if (child.dataset && child.dataset.pasteChip) {
        out.push({ t: "chip", id: child.dataset.pasteChip });
        continue;
      }
      const tag = child.tagName;
      if (tag === "BR") {
        // The line pad is OURS, never the reader's text: one <br> written after a trailing newline so the caret
        // has a position the engine will insert at (settleLinePad). Skipped here and in nodeLength, so no draft,
        // no caret offset and no POST ever sees it - and it draws no line of its own.
        if (isLinePad(child)) continue;
        push("\n");
        continue;
      }
      // A block wrapper is an editing engine's own doing (a line break it inserted itself) and means the same
      // thing here as in a textarea: one more line.
      if (tag === "DIV" || tag === "P" || tag === "LI") {
        if (out.length) push("\n");
        walk(child);
        push("\n");
        continue;
      }
      walk(child);
    }
  };
  walk(box);
  // A trailing block newline is the WRAPPER's, not the reader's — and only a block wrapper can explain one, so
  // this is the only case it is dropped: a real newline at the very end of the box (Shift+Enter, or a pasted
  // block's own last line) is the reader's text and stays.
  const tail = box.lastChild;
  const wrapperTail = Boolean(tail && tail.nodeType === 1 && (tail.tagName === "DIV" || tail.tagName === "P" || tail.tagName === "LI"));
  const last = out[out.length - 1];
  if (last && last.t === "text") {
    if (wrapperTail && last.v.endsWith("\n")) last.v = last.v.slice(0, -1);
    if (!last.v) out.pop();
  }
  return out;
}

// ---- the one reader, and its writers ------------------------------------------------------
// The read side takes the engine's NON-BREAKING space back to the space the reader typed (see serializeBox);
// the write side has to hand it back the same way, or the reader loses a space they typed. A browser stores a
// typed space as U+00A0 exactly where a plain space is COLLAPSING whitespace — the end of the box's content,
// and a run touching a chip (an inline-block) — and it drops a plain space written there on the next
// keystroke: type "two words", let a repaint rewrite the box, and the next letter eats the space, so the agent
// receives "twowords". Only those runs are written non-breaking, so ordinary spaces still wrap and break.
const NBSP = "\u00a0";
const holdSpaces = (text, { end = false, chipBefore = false, chipAfter = false } = {}) => {
  const s = String(text == null ? "" : text);
  let out = s;
  if (chipBefore) out = out.replace(/^ +/, (m) => NBSP.repeat(m.length));
  if (end || chipAfter) out = out.replace(/ +$/, (m) => NBSP.repeat(m.length));
  return out;
};

function chipBoxOf(node) {
  const el = node && node.nodeType === 1 ? node : node && node.parentElement;
  return el && el.closest ? el.closest("[data-chipbox]") : null;
}

function readBox(box) {
  if (!box) return "";
  // Anything still a real field form reads itself, so a box this feature never touched cannot change meaning.
  if (box.tagName === "TEXTAREA" || box.tagName === "INPUT") return String(box.value == null ? "" : box.value);
  return serializeBox(box)
    .map((s) => (s.t === "chip" ? chipText(s.id) : s.v))
    .join("");
}

// ---- the line pad: the caret position AFTER a trailing line break --------------------------------------------
// A caret that sits after a trailing line break has no position a browser will keep. Blink canonicalizes "the end
// of a block whose content ends with a break" back onto the line above, so the next typed character lands BEFORE
// the break: measured on 2.21.7 (served bundle 4bf33c2d0feb), "abc" + one Ctrl+Enter + "def" gave "abcdef\n" with
// the caret reading 6, and the reader saw the line not move. One <br> written after the break makes that position
// real - the engine inserts there and consumes the <br> on the next edit - it draws no line of its own, and it is
// OURS, not the reader's text: serializeBox and nodeLength skip it, so no draft, no caret offset, no chip count
// and no POST ever sees it. Written and withdrawn by settleLinePad, which is the only path that decides.
const LINE_PAD_DATA = "linePad";
function isLinePad(node) {
  return Boolean(node && node.nodeType === 1 && node.tagName === "BR" && node.dataset && node.dataset[LINE_PAD_DATA]);
}
function linePadEl() {
  const br = document.createElement("br");
  br.dataset[LINE_PAD_DATA] = "1";
  br.setAttribute("aria-hidden", "true");
  return br;
}
// Keep the pad exactly while the box's text ends with a newline, and remove it the moment it does not, so it can
// never draw a break of its own or hold the box open. `text` is the caller's own read of the box when it has one.
function settleLinePad(box, text = null) {
  if (!box || box.tagName === "TEXTAREA" || box.tagName === "INPUT" || !box.childNodes) return;
  const kids = box.childNodes;
  // A pad that is no longer the LAST child is a leftover: real text lives after it now, so it would draw a break.
  for (let i = kids.length - 2; i >= 0; i -= 1) {
    if (isLinePad(kids[i])) kids[i].remove();
  }
  const last = kids.length ? kids[kids.length - 1] : null;
  const pad = isLinePad(last) ? last : null;
  const endsOnBreak = String(text == null ? readBox(box) : text).endsWith("\n");
  if (endsOnBreak && !pad) box.appendChild(linePadEl());
  else if (!endsOnBreak && pad) pad.remove();
}

function writeBox(box, text) {
  if (!box) return;
  const s = String(text == null ? "" : text);
  if (box.tagName === "TEXTAREA" || box.tagName === "INPUT") {
    // A write that would put back the value already there is not made: it costs the caret and the engine's own
    // spacing, and a repaint that has nothing to restore must not touch the box the reader is typing in.
    if (String(box.value == null ? "" : box.value) === s) return;
    box.value = s;
    return;
  }
  // The same rule for a contenteditable, read through the one reader so a chip and a NBSP compare as the text
  // they mean.
  if (readBox(box) === s) return;
  // A box with content is always ending its content here, so its last spaces go back non-breaking.
  if (!s) box.replaceChildren(); // empty, not a lone empty text node: the placeholder is drawn on :empty
  else {
    box.replaceChildren(document.createTextNode(holdSpaces(s, { end: true })));
    // A draft that ENDS on a newline is written with its pad: without it the caret after that break has no position
    // the engine keeps, so the reader's next key would land on the line above (settleLinePad).
    if (s.endsWith("\n")) box.appendChild(linePadEl());
  }
}

function writeBoxModel(box, model) {
  const segs = cleanModel(model);
  const frag = document.createDocumentFragment();
  segs.forEach((seg, i) => {
    if (seg.t === "text") {
      // Same rule per segment: the last one ends the content, and a run touching a chip is collapsing too.
      frag.appendChild(
        document.createTextNode(
          holdSpaces(seg.v, {
            end: i === segs.length - 1,
            chipBefore: i > 0 && segs[i - 1].t === "chip",
            chipAfter: i + 1 < segs.length && segs[i + 1].t === "chip",
          }),
        ),
      );
      return;
    }
    const c = state.pasteChips.get(seg.id);
    if (!c) return; // a chip whose text is gone is not drawn at all: never a half-chip
    frag.appendChild(chipEl(seg.id, c.lines, c.text));
  });
  box.replaceChildren(frag);
  // Same rule as writeBox: a model that ends on a newline is drawn with its pad, or the caret after that break has
  // no position the engine keeps (settleLinePad).
  const tail = segs[segs.length - 1];
  if (tail && tail.t === "text" && tail.v.endsWith("\n")) box.appendChild(linePadEl());
}

function boxKeyOf(box) {
  return (box && box.dataset && box.dataset.chipbox) || "";
}

// The model the panel holds for this box, if it is the model OF this draft. Keyed on the text as well as the
// key, so a model can never outlive the draft it was made from (a history recall, a pending steer coming
// back, a cleared box): if the two disagree, the draft wins and the model is dropped.
function modelForDraft(box, text) {
  const key = boxKeyOf(box);
  const model = key ? state.boxModels.get(key) : null;
  if (!model || !model.some((s) => s.t === "chip")) return null;
  if (text != null && modelText(model) !== String(text)) return null;
  return model;
}

function restoreBoxDraft(box, text) {
  const model = modelForDraft(box, text);
  if (!model) return false;
  writeBoxModel(box, model);
  return true;
}

// A draft this page did not live long enough to type: the chip-bearing ones are mirrored in sessionStorage
// and come back here, on the first render of the box they belong to.
function restorePersistedBox(box) {
  const key = boxKeyOf(box);
  if (!key || readBox(box)) return false;
  const model = state.boxModels.get(key);
  if (!model || !model.some((s) => s.t === "chip")) return false;
  writeBoxModel(box, model);
  return true;
}

function restoreChipBoxes(root) {
  const boxes = (root || document).querySelectorAll("[data-chipbox]");
  let restored = 0;
  for (const box of boxes) if (restorePersistedBox(box)) restored += 1;
  return restored;
}

// Move what one box holds into another box, chips included. The inline add-agent field hands its prompt to the
// New agent card, and a pasted block must not be flattened into text on the way: the model travels, so the chip
// is on the card and the run still receives every character of it.
function transferBoxModel(fromKey, toBox, text) {
  const model = fromKey ? state.boxModels.get(fromKey) : null;
  // Trimmed on both sides: the caller hands over its own trimmed copy of the text, and a send trims anyway —
  // what matters is that the model is the model OF this prompt, not that the whitespace matches.
  const mine =
    model && model.some((s) => s.t === "chip") && modelText(model).trim() === String(text).trim() ? model : null;
  if (!mine) {
    writeBox(toBox, text);
    return false;
  }
  writeBoxModel(toBox, mine);
  const key = boxKeyOf(toBox);
  if (key) state.boxModels.set(key, cleanModel(mine));
  saveChipDrafts();
  return true;
}

function clearBoxDraft(boxOrKey) {
  const key = typeof boxOrKey === "string" ? boxOrKey : boxKeyOf(boxOrKey);
  if (!key) return;
  // A composer the panel cleared holds no history: the draft the entries belonged to is gone (see the
  // action stack below).
  clearComposerActions(key);
  // The chips go with the draft they were part of: a box that has been sent, steered or cleared has no claim on
  // a pasted block any more, and holding its text would keep a megabyte alive for the life of the page.
  const model = state.boxModels.get(key);
  if (model) for (const seg of model) if (seg.t === "chip") state.pasteChips.delete(seg.id);
  state.boxModels.delete(key);
  saveChipDrafts();
}

// A SEND's half of this module: the mirror for the thread the reply went to, cleared by KEY. A reply box is
// keyed `reply:<thread>` (public/render-jobs.js), and the send path used to reach the mirror only THROUGH a
// live box node - so a card that was rebuilt, moved or folded away for the length of the POST left this
// store behind, and the landing repaint replayed the sent words (with their chips) under the answer. Clearing
// by key means the store a repaint reads is empty whether or not a box is still on the page.
//
// `text` is the reply that went out, and the model is only dropped while it IS that text: one thread can be
// drawn by two boxes (the Assistant float and the board's console card), the mirror holds one model for the
// thread, and a model that is the reader's newer draft keeps its chips. No text keeps the old blanket clear.
function forgetReplyDraft(thread, text = null) {
  const t = String(thread || "");
  if (!t) return false;
  const key = `reply:${t}`;
  const model = state.boxModels.get(key);
  if (!model) return false;
  if (text != null && modelText(model).trim() !== String(text).trim()) return false;
  clearBoxDraft(key);
  return true;
}

// Remember what this box holds. Only a draft that carries a chip needs a model: a plain draft is text, and the
// panel already keeps its text.
function rememberBoxModel(box) {
  const key = boxKeyOf(box);
  if (!key) return;
  const model = serializeBox(box);
  if (!model.some((s) => s.t === "chip")) {
    state.boxModels.delete(key);
    return;
  }
  state.boxModels.set(key, model);
}

let chipSaveTimer = null;
function saveChipDraftsSoon() {
  if (chipSaveTimer) return;
  chipSaveTimer = setTimeout(() => {
    chipSaveTimer = null;
    saveChipDrafts();
  }, 250);
}

function saveChipDrafts() {
  if (chipSaveTimer) {
    clearTimeout(chipSaveTimer);
    chipSaveTimer = null;
  }
  const drafts = {};
  const chips = {};
  for (const [key, model] of state.boxModels) {
    if (!Array.isArray(model) || !model.some((s) => s.t === "chip")) continue;
    drafts[key] = cleanModel(model);
    for (const seg of model) {
      if (seg.t !== "chip") continue;
      const c = state.pasteChips.get(seg.id);
      if (c) chips[seg.id] = { text: c.text, lines: c.lines };
    }
  }
  try {
    const order = Object.keys(drafts);
    if (!order.length) {
      sessionStorage.removeItem(CHIP_DRAFT_KEY);
      return;
    }
    // A handful of boxes at a time, oldest dropped: a tab remembers pastes, not a history of them.
    while (order.length > CHIP_DRAFT_MAX) delete drafts[order.shift()];
    let payload = JSON.stringify({ chips, drafts });
    while (payload.length > CHIP_DRAFT_BYTES && order.length > 1) {
      delete drafts[order.shift()];
      payload = JSON.stringify({ chips, drafts });
    }
    sessionStorage.setItem(CHIP_DRAFT_KEY, payload);
  } catch {
    /* quota or a blocked store: the chip is still in the box, and the model still in memory */
  }
}

// ---- the caret ---------------------------------------------------------------------------
// A chip has a length in the serialized string (the text it swallowed) but a caret can never be inside it, so
// the caret is measured and placed in serialized units and clamped to a chip's own edge. That is what keeps
// ↑/↓ recall, the caret restore after a rebuild and Shift+Enter honest.

function nodeLength(node) {
  if (!node) return 0;
  if (node.nodeType === 3) return node.data.length;
  if (node.nodeType !== 1) return 0;
  if (node.dataset && node.dataset.pasteChip) return chipText(node.dataset.pasteChip).length;
  if (node.tagName === "BR") return isLinePad(node) ? 0 : 1;
  let n = 0;
  for (const child of node.childNodes) n += nodeLength(child);
  return n;
}

// How many serialized characters sit before (node, offset) inside `parent`. NOT app.js's `offsetIn`, which
// measures a card selection in visible text: this one counts a chip as the text it swallowed, which is the
// unit every caret here is placed in.
function serialOffsetIn(parent, node, offset) {
  // A caret sitting IN an element is at a CHILD boundary, not a character offset: that is the position Chrome
  // leaves right after a chip, and the one the whole caret model has to agree with.
  if (node === parent) {
    let m = 0;
    const kids = parent.childNodes;
    for (let i = 0; i < offset && i < kids.length; i += 1) m += nodeLength(kids[i]);
    return m;
  }
  let n = 0;
  for (const child of parent.childNodes) {
    if (child === node) {
      if (child.nodeType === 3) return n + Math.min(offset, child.data.length);
      const kids = child.childNodes;
      let m = 0;
      for (let i = 0; i < offset && i < kids.length; i += 1) m += nodeLength(kids[i]);
      return n + m;
    }
    if (child.nodeType === 1 && child.contains(node)) return n + serialOffsetIn(child, node, offset);
    n += nodeLength(child);
  }
  return n;
}

function caretOffset(box) {
  if (!box) return 0;
  if (box.tagName === "TEXTAREA" || box.tagName === "INPUT") return Number(box.selectionStart) || 0;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return readBox(box).length;
  const range = sel.getRangeAt(0);
  const at = range.startContainer;
  if (!box.contains(at)) return readBox(box).length;
  return serialOffsetIn(box, at, range.startOffset);
}

function setCaretOffset(box, offset) {
  if (!box) return;
  if (box.tagName === "TEXTAREA" || box.tagName === "INPUT") {
    const at = Math.max(0, Math.min(offset, String(box.value || "").length));
    try {
      box.setSelectionRange(at, at);
    } catch {
      /* nothing to place a caret in */
    }
    return;
  }
  const range = document.createRange();
  let left = Math.max(0, offset);
  let placed = false;
  const walk = (parent) => {
    for (const child of parent.childNodes) {
      if (placed) return;
      if (child.nodeType === 3) {
        if (left <= child.data.length) {
          range.setStart(child, left);
          placed = true;
          return;
        }
        left -= child.data.length;
        continue;
      }
      if (child.nodeType !== 1) continue;
      const len = nodeLength(child);
      if (left <= 0) {
        range.setStartBefore(child);
        placed = true;
        return;
      }
      if (left >= len) {
        left -= len;
        continue;
      }
      // Strictly inside it: a chip (or a <br>) has no inside for a caret, so the caret lands on its far edge.
      if ((child.dataset && child.dataset.pasteChip) || child.tagName === "BR") {
        range.setStartAfter(child);
        placed = true;
        return;
      }
      walk(child);
      if (!placed) {
        range.setStartAfter(child);
        placed = true;
      }
      return;
    }
  };
  walk(box);
  if (!placed) {
    range.selectNodeContents(box);
    range.collapse(false);
  }
  range.collapse(true);
  const sel = window.getSelection();
  if (!sel) return;
  sel.removeAllRanges();
  sel.addRange(range);
}

function caretAtEnd(box) {
  return caretOffset(box) >= readBox(box).length;
}

// ---- the chip itself ------------------------------------------------------------------------
// The atom's construction and every way the reader edits one live in board/chip-edit.js since row 517:
// chipEl, makeChip, insertNodeAt, insertTextAt, touchBox, insertNewlineAt, removeChipEl, openChips,
// regrowBox, foldChip, toggleChip, chipBesideCaret and the word-delete helpers. They are classic-script
// globals, so the listeners in board/chip-paste.js call them by name, and the export at the bottom of this
// file reads the nine public ones off window.WMApp.board.chipEdit. Nothing here re-implements them.

window.WMApp = window.WMApp || {};
window.WMApp.board = window.WMApp.board || {};
// Published for the later steps of the split, and for the verify scripts that drive these boxes in a browser.
// The nine names that moved to board/chip-edit.js at row 517 are re-exported from it, and the five that
// moved to board/chip-paste.js at row 518 from there, so the surface is the one it always was.
window.WMApp.board.pasteChips = {
  readBox,
  writeBox,
  writeBoxModel,
  serializeBox,
  settleLinePad,
  isLinePad,
  restoreBoxDraft,
  restorePersistedBox,
  restoreChipBoxes,
  transferBoxModel,
  rememberBoxModel,
  clearBoxDraft,
  forgetReplyDraft,
  chipBoxOf,
  boxKeyOf,
  caretOffset,
  setCaretOffset,
  caretAtEnd,
  insertTextAt: window.WMApp.board.chipEdit.insertTextAt,
  insertNewlineAt: window.WMApp.board.chipEdit.insertNewlineAt,
  pasteInto: window.WMApp.board.chipPaste.pasteInto,
  makeChip: window.WMApp.board.chipEdit.makeChip,
  chipEl: window.WMApp.board.chipEdit.chipEl,
  removeChipEl: window.WMApp.board.chipEdit.removeChipEl,
  toggleChip: window.WMApp.board.chipEdit.toggleChip,
  foldChip: window.WMApp.board.chipEdit.foldChip,
  openChips: window.WMApp.board.chipEdit.openChips,
  chipBesideCaret: window.WMApp.board.chipEdit.chipBesideCaret,
  loadPasteChipState,
  modelText,
  chipText,
  shouldChip: pasteShouldChip,
  pasteText,
  saveChipDrafts,
  composerUndo: window.WMApp.board.chipPaste.composerUndo,
  composerRedo: window.WMApp.board.chipPaste.composerRedo,
  composerActionDepth: window.WMApp.board.chipPaste.composerActionDepth,
  clearComposerActions: window.WMApp.board.chipPaste.clearComposerActions,
};
