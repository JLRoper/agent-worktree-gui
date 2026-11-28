// board/chip-paste.js - what a paste does, and the module's own events.
//
// Cut out of board/paste-chips.js at row 518, the last cut of that file. Row 517 moved the atom itself to
// board/chip-edit.js; this one moves the paste policy's acts and the listeners that drive them: pasteInto, the
// composer's own undo stack (recordComposerPasteChip, recordComposerPasteText, recordComposerAttachment,
// composerUndo, composerRedo, clearComposerActions, composerActionDepth) and the six document listeners (paste,
// drop, mousedown, click, keydown, input). board/paste-chips.js is still the entry point public/index.html
// loads and still publishes window.WMApp.board.pasteChips with every name it had; the five names that moved
// are read back off this file at the bottom of the entry point.
//
// WHY IT IS ITS OWN FILE. A row that changes how a paste lands (a threshold, an undo entry, which key takes a
// press) and a row that changes the box's own reader or its draft mirror used to open the same 916 lines, and
// the second is read by every prompt box in the panel while the first is only ever touched through a paste.
// The two are now separate files with one entry point over both.
//
// WHAT DID NOT MOVE. The box model and the chip drafts stay shared bindings in board/paste-chips.js - readBox,
// writeBox, writeBoxModel, boxKeyOf, serializeBox, cleanModel, saveChipDrafts and the caret - because the
// entry point is where a box's text is defined, and this file reads them by name at call time. So does the
// chip's own half in board/chip-edit.js: makeChip, insertNodeAt, insertTextAt, touchBox, removeChipEl,
// toggleChip, foldChip, openChips, chipBesideCaret and the word delete.
//
// LOAD ORDER. A classic script loaded AFTER board/chip-edit.js and BEFORE board/paste-chips.js in
// public/index.html, because the entry point's surface is built at load and reads these five names. Nothing
// here runs at load except the six listener registrations; each reads `state`, the DOM and the helpers left in
// the other two files by name when it is called, exactly as it did inside board/paste-chips.js.
//
// This file publishes exactly the five names board/paste-chips.js re-exports, on window.WMApp.board.chipPaste.
// Nothing else is published: composerPush, composerTake, composerEntryLive, composerKeyOf, composerSameModel,
// composerAttachmentPaths and composerPutAttachments are ordinary classic-script globals, and
// recordComposerAttachment is read by name from board/attachments.js, which was already written that way.

// ---- what a paste does --------------------------------------------------------------------
// A paste of a FILE belongs to board/attachments.js: it registers first, and its handler has already run (and
// prevented the default) by the time this one is reached.

function pasteInto(box, raw) {
  const info = pasteText(raw);
  // The model and the caret as they were BEFORE this write are what the composer's own Ctrl+Z steps back to:
  // every insert in this function is programmatic, so the editing engine's undo stack never saw it and cannot
  // take it. Captured once, here, for both outcomes - a chip above the threshold and plain text below it.
  const beforeModel = serializeBox(box);
  const beforeCaret = caretOffset(box);
  if (pasteShouldChip(info.text)) {
    // Nothing of the paste is lost: the chip carries every character and readBox gives them back in place.
    const chip = makeChip(info.text);
    insertNodeAt(box, chip);
    touchBox(box);
    saveChipDrafts();
    recordComposerPasteChip(box, chip.dataset.pasteChip, beforeModel, beforeCaret);
    return "chip";
  }
  // Below the threshold the paste is plain inline text, as it was before this feature - and it is still a
  // programmatic insert (insertTextAt puts in a node the engine never saw), so it gets the same kind of entry,
  // carrying the string it inserted and the caret after it. Ctrl+Z then takes exactly that text back.
  const text = box.dataset.single ? info.text.replace(/[\r\n]+/g, "") : info.text;
  insertTextAt(box, text);
  touchBox(box);
  recordComposerPasteText(box, text, beforeModel, beforeCaret);
  return "text";
}

// ---- the composer's own undo stack --------------------------------------------------------
// WHY THIS IS HERE. A chip is written by this module, not by the editing engine: insertNodeAt puts a node
// into the box that the engine never saw, so its undo stack cannot step back over it, and Ctrl+Z after a
// paste did nothing at all. A paste BELOW the threshold is just as programmatic - insertTextAt writes its text
// node the same way - so it gets the same entry. The same is true of the file chip board/attachments.js draws
// above the box: a programmatic write the engine's history has no record of. This is the record of the writes
// made on the reader's behalf - one entry per insert, carrying the model and the caret the composer held
// BEFORE it and the ones it held after - so the press puts the composer back exactly as it was.
//
// WHAT IT DOES NOT DO. Ordinary typing is the engine's and stays the engine's: an entry is honoured only
// while the composer still reads exactly what its insert left (composerEntryLive), so once the reader has
// typed in that box the entry is stale, it is dropped, and Ctrl+Z falls through to the browser untouched.
// Nothing here re-writes a composer the reader has moved on from.
//
// BOUNDED, and cleared with the draft. A long session can paste a hundred times; the stack keeps the last
// COMPOSER_ACTION_MAX inserts and forgets the oldest, because an entry carries a whole draft's model and an
// unbounded one is a leak. clearBoxDraft empties it: a composer that has been sent has no history.
const COMPOSER_ACTION_MAX = 24;
let composerPast = [];
let composerFuture = [];

// A composer is named the way its box is (data-chipbox): "spawn", "reply:<thread>", "add:<key>". An
// attachment set is keyed by its context instead - the thread id, or "spawn" - so it is mapped onto the box
// name of the composer it belongs to: one name for one composer, whichever half wrote to it.
function composerKeyOf(ctx) {
  return ctx === "spawn" ? "spawn" : `reply:${ctx}`;
}

// Two states of a box, compared as the segments the box holds. Never through state.pasteChips: a chip whose
// text has already gone still compares as the chip it is.
function composerSameModel(a, b) {
  return JSON.stringify(cleanModel(a)) === JSON.stringify(cleanModel(b));
}

function composerPush(entry) {
  composerPast.push(entry);
  if (composerPast.length > COMPOSER_ACTION_MAX) composerPast.splice(0, composerPast.length - COMPOSER_ACTION_MAX);
  composerFuture = []; // a write after an undo starts a new history: the redo branch is gone
}

// The attachment set as the reader sees it, for an entry's own guard. Empty when the module that owns those
// chips is not on this page, which makes an attachment entry stale rather than wrongly live.
function composerAttachmentPaths(ctx) {
  if (typeof attachmentsFor !== "function") return [];
  return attachmentsFor(ctx).map((a) => a && a.path);
}

// Ctrl+Z for a pasted block: pasteInto calls this with the model and the caret the box held before the chip
// went in. The chip's own text is kept on the entry, because a redo has to put the chip's state back.
function recordComposerPasteChip(box, chipId, beforeModel, beforeCaret) {
  if (!box || !chipId) return;
  const c = state.pasteChips.get(chipId);
  if (!c) return;
  composerPush({
    kind: "paste-chip",
    key: boxKeyOf(box),
    box,
    chipId,
    text: c.text,
    lines: c.lines,
    beforeModel: cleanModel(beforeModel),
    beforeCaret: Number(beforeCaret) || 0,
    afterModel: serializeBox(box),
    afterCaret: caretOffset(box),
  });
}

// Ctrl+Z for a paste that landed as plain text: a short paste is written by insertTextAt, which is as
// programmatic as a chip - the engine never saw the node go in - so it needs the same record. `text` is the
// string the paste actually inserted (the single-line box's stripped copy included), and afterCaret is where
// the caret came to rest after it, which is what a redo puts back.
function recordComposerPasteText(box, text, beforeModel, beforeCaret) {
  if (!box) return;
  const inserted = String(text == null ? "" : text);
  if (!inserted) return;
  composerPush({
    kind: "paste-text",
    key: boxKeyOf(box),
    box,
    text: inserted,
    beforeModel: cleanModel(beforeModel),
    beforeCaret: Number(beforeCaret) || 0,
    afterModel: serializeBox(box),
    afterCaret: caretOffset(box),
  });
}

// Ctrl+Z for a pasted or dropped file: board/attachments.js calls this once the upload has landed and the
// chip is drawn, with the set before the file joined it and the set after.
function recordComposerAttachment(ctx, before, after, attachment) {
  if (!ctx || !attachment || !attachment.path) return;
  composerPush({
    kind: "attachment",
    key: composerKeyOf(ctx),
    ctx,
    attachment,
    beforeList: (before || []).slice(),
    afterList: (after || []).slice(),
    beforePaths: (before || []).map((a) => a && a.path),
    afterPaths: (after || []).map((a) => a && a.path),
  });
}

// Has the composer moved since this entry's write? Only a composer that still reads exactly what the write
// left may be stepped back - that guard is what leaves a typed character to the engine's own undo.
function composerEntryLive(entry) {
  if (!entry) return false;
  if (entry.kind === "paste-chip" || entry.kind === "paste-text") {
    if (!entry.box || !entry.box.parentNode) return false; // the card was rebuilt: that box is gone
    return composerSameModel(serializeBox(entry.box), entry.afterModel);
  }
  if (entry.kind === "attachment") {
    return JSON.stringify(composerAttachmentPaths(entry.ctx)) === JSON.stringify(entry.afterPaths);
  }
  return false;
}

// The newest entry this composer made, taken off the stack. A stale top entry is dropped and answers null,
// so the press goes to the engine rather than rewriting a draft the reader has typed into.
function composerTake(stack, key, live) {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const entry = stack[i];
    if (entry.key !== key) continue;
    stack.splice(i, 1);
    return live(entry) ? entry : null;
  }
  return null;
}

function composerPutAttachments(entry, list) {
  if (typeof setAttachments !== "function" || typeof renderChips !== "function") return;
  setAttachments(entry.ctx, list.slice());
  renderChips(entry.ctx);
}

function composerUndo(box) {
  const key = boxKeyOf(box);
  if (!key) return false;
  const entry = composerTake(composerPast, key, composerEntryLive);
  if (!entry) return false;
  if (entry.kind === "paste-chip" || entry.kind === "paste-text") {
    // A chip's text goes with it; a text entry has nothing in state.pasteChips to take out. Either way the box
    // is written back to the model it held BEFORE the insert, which removes exactly what the paste put in and
    // leaves every character around it where it was.
    if (entry.kind === "paste-chip") state.pasteChips.delete(entry.chipId);
    writeBoxModel(box, entry.beforeModel);
    setCaretOffset(box, entry.beforeCaret);
    touchBox(box);
  } else {
    composerPutAttachments(entry, entry.beforeList);
  }
  composerFuture.push(entry);
  if (composerFuture.length > COMPOSER_ACTION_MAX) composerFuture.splice(0, composerFuture.length - COMPOSER_ACTION_MAX);
  return true;
}

function composerRedo(box) {
  const key = boxKeyOf(box);
  if (!key) return false;
  const entry = composerTake(composerFuture, key, (e) =>
    e.kind === "paste-chip" || e.kind === "paste-text"
      ? Boolean(e.box && e.box.parentNode) && composerSameModel(serializeBox(box), e.beforeModel)
      : JSON.stringify(composerAttachmentPaths(e.ctx)) === JSON.stringify(e.beforePaths),
  );
  if (!entry) return false;
  if (entry.kind === "paste-chip" || entry.kind === "paste-text") {
    if (entry.kind === "paste-chip") state.pasteChips.set(entry.chipId, { text: entry.text, lines: entry.lines });
    writeBoxModel(box, entry.afterModel);
    setCaretOffset(box, entry.afterCaret);
    touchBox(box);
  } else {
    composerPutAttachments(entry, entry.afterList);
  }
  composerPast.push(entry);
  if (composerPast.length > COMPOSER_ACTION_MAX) composerPast.splice(0, composerPast.length - COMPOSER_ACTION_MAX);
  return true;
}

// A composer the panel cleared has no history: the draft it belonged to is gone, so nothing on the stack
// could put it back, and the entry would keep a whole pasted block alive for the life of the page.
function clearComposerActions(keyOrBox) {
  const key = typeof keyOrBox === "string" ? keyOrBox : boxKeyOf(keyOrBox);
  if (!key) return 0;
  const had = composerPast.length + composerFuture.length;
  composerPast = composerPast.filter((e) => e.key !== key);
  composerFuture = composerFuture.filter((e) => e.key !== key);
  return had - (composerPast.length + composerFuture.length);
}

// What a test and a probe read: how many actions this composer could still undo.
function composerActionDepth(keyOrBox) {
  const key = typeof keyOrBox === "string" ? keyOrBox : boxKeyOf(keyOrBox);
  if (!key) return 0;
  return composerPast.filter((e) => e.key === key).length;
}

// ---- the module's own events ---------------------------------------------------------------

document.addEventListener("paste", (e) => {
  const box = chipBoxOf(e.target);
  if (!box || e.defaultPrevented) return; // no prompt box, or an attachment already took this paste
  const cd = e.clipboardData;
  if (!cd) return;
  if ([...(cd.files || [])].length) return; // files are the attachment chip's business
  const text = cd.getData("text/plain");
  if (!text) return;
  e.preventDefault();
  pasteInto(box, text);
});

// Drag-and-drop of text is a paste in every editor, so it takes the same path. A drop of FILES is still the
// attachment chip's (its own handler has already run by the time this one sees the event).
document.addEventListener("drop", (e) => {
  const box = chipBoxOf(e.target);
  if (!box || e.defaultPrevented) return;
  const dt = e.dataTransfer;
  if (!dt || [...(dt.files || [])].length) return;
  const text = dt.getData("text/plain");
  if (!text) return;
  e.preventDefault();
  const at = document.caretRangeFromPoint ? document.caretRangeFromPoint(e.clientX, e.clientY) : null;
  if (at && box.contains(at.startContainer)) {
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(at);
  }
  pasteInto(box, text);
});

// The decorations inside a chip are not editable, so a press on one must not move the caret: a press to READ a
// pasted block is not a press to edit the prompt around it.
document.addEventListener(
  "mousedown",
  (e) => {
    const el = e.target.closest && e.target.closest(".paste-chip");
    if (el) e.preventDefault();
  },
  true,
);

document.addEventListener(
  "click",
  (e) => {
    const el = e.target.closest && e.target.closest(".paste-chip");
    if (!el) return;
    const x = e.target.closest("[data-paste-remove]");
    e.preventDefault();
    e.stopPropagation();
    if (x) removeChipEl(el, { focus: true });
    else toggleChip(el);
  },
  true,
);

document.addEventListener(
  "keydown",
  (e) => {
    const box = chipBoxOf(e.target);
    if (e.key === "Escape") {
      // Escape folds a block that is open — first the ones in the box the reader is in, otherwise the one
      // unfolded over the board. Nothing else holds that key while a pasted block is open.
      const open = openChips(box || document);
      if (open.length) {
        e.preventDefault();
        e.stopPropagation();
        for (const el of open) foldChip(el);
      }
      return;
    }
    if (!box) return;
    // Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y: the writes this module and board/attachments.js made on the reader's
    // behalf, which the engine's own undo stack never saw. A press this composer has nothing to step back
    // over is NOT taken - it falls through to the browser exactly as before, so ordinary typing keeps the
    // engine's native undo. Ctrl+Backspace and Ctrl+Delete are untouched: they are the branch after this one.
    if (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === "z" || e.key === "Z" || e.key === "y" || e.key === "Y")) {
      const redo = e.key === "y" || e.key === "Y" || e.shiftKey;
      const took = redo ? composerRedo(box) : composerUndo(box);
      if (took) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
    if (e.key !== "Backspace" && e.key !== "Delete") return;
    // Alt is the one modifier this handler still stands aside for: Alt+Backspace is undo-word in the editors a
    // reader may have in their fingers, and the panel has no business taking it.
    if (e.altKey || e.metaKey) return;
    const dir = e.key === "Backspace" ? -1 : 1;
    const chip = chipBesideCaret(box, dir);
    if (chip) {
      // One press, one chip, whole: the caret never enters a chip, and a chip is never split or half-deleted.
      // With Ctrl held as much as without it, and with the chip's text going out of the panel's state too.
      e.preventDefault();
      e.stopPropagation();
      removeChipEl(chip);
      return;
    }
    // Nothing beside the caret: a plain key is the engine's, characterwise, selection and undo and all.
    if (!e.ctrlKey || e.shiftKey) return;
    const chars = chipBoxChars(box);
    const point = chipCaretPoint(box, chars);
    if (point < 0) return;
    const span = chipWordSpan(chars, point, dir);
    if (!span) return;
    e.preventDefault();
    e.stopPropagation();
    chipDeleteChars(box, chars, chipWidenSpan(chars, span));
  },
  true,
);

// What the reader has written is remembered as a model only when it carries a chip; the text of the draft
// itself keeps travelling the way it always did.
document.addEventListener("input", (e) => {
  const box = chipBoxOf(e.target);
  if (!box) return;
  // A contenteditable that has been emptied is left holding a <br> by every engine that edits one: clear it,
  // so the placeholder's :empty rule and readBox both see a genuinely empty box.
  if (!readBox(box).trim() && !box.querySelector("[data-paste-chip]")) {
    const onlyBreaks = [...box.childNodes].every((n) => n.nodeType === 1 && n.tagName === "BR");
    if (onlyBreaks && box.childNodes.length) box.replaceChildren();
  }
  rememberBoxModel(box);
  saveChipDraftsSoon();
});

// ---- what this file publishes ----------------------------------------------------------------
// The five names board/paste-chips.js re-exports off this module, so its window.WMApp.board.pasteChips is the
// surface it always was.
window.WMApp = window.WMApp || {};
window.WMApp.board = window.WMApp.board || {};
window.WMApp.board.chipPaste = {
  pasteInto,
  composerUndo,
  composerRedo,
  composerActionDepth,
  clearComposerActions,
};
