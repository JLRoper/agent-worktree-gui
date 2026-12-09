// THE QUESTION BODY, AS THE CARD DRAWS IT: a long wall folded to a readable block, and a run of identical
// lines squeezed to one plus a count. A VIEW ONLY - it never edits the stored question, and the card can always
// show the stored text byte for byte behind its expand control.
//
// WHY THIS EXISTS. A run can raise one sentence a hundred times (a model echoing the gateway's own note is the
// measured case), and the panel stored and drew every copy: the card was a wall with its choices and its answer
// row below the fold. lib/clarify-body.js bounds what is STORED (8000 characters); this bounds what is DRAWN,
// without lying about the text. The count on the fold is a fact about the stored text, not a rewrite of it.
//
// WHAT IT DOES NOT DO. It does not cut the body, reflow it, or drop a line it did not see twice in a row. A
// question with no repeated line and a short body plans to itself: one block, count 1, no control. The expanded
// view is the stored string untouched, so a reader who wants the whole wall (to select, to quote, to copy) gets
// it exactly as the run wrote it.

(function (root) {
  "use strict";

  // The blocks drawn before the expand control. Three paragraphs is a readable question; a fourth is where the
  // card starts pushing its choices off the screen.
  const BLOCKS_SHOWN = 3;

  // The length past which the body is worth a control even with no duplicate: the same 800 public/app.js has
  // bounded since the store bound landed, restated here so this module can plan a card on its own.
  const LONG_CHARS = 800;

  // The shortest repeated sentence worth squeezing. Below this a repeat is a word or a fragment ("yes. yes.")
  // and folding it would read as a typo rather than as a wall.
  const SENTENCE_MIN = 12;

  // A sentence and the runs of itself that follow it: `unit` repeated one or more times after whitespace. The
  // unit is bounded so a "sentence" cannot swallow the whole body, and it cannot cross a newline. The cap is
  // wide enough for a real gateway note (the measured one is 445 characters) and small enough that the scan is
  // linear in practice (measured under 2 ms over a full 8000-character body).
  const SENTENCE_RUN = new RegExp(`([^\\n]{${SENTENCE_MIN},1200}?[.!?])(?:\\s+\\1)+`, "g");

  const countOf = (haystack, needle) => {
    let n = 0;
    let at = haystack.indexOf(needle);
    while (at >= 0) {
      n += 1;
      at = haystack.indexOf(needle, at + needle.length);
    }
    return n;
  };

  // A run of the same sentence, folded to one copy and its count: "x3" is the marker the card styles. Only an
  // unchanged repeat is folded, so anything else in the line is returned verbatim. `folded` is how many copies
  // were taken away, which is the count the card reports (a fact about the stored text).
  function squeezeLine(line) {
    const text = String(line == null ? "" : line);
    let folded = 0;
    if (!text) return { text, folded };
    SENTENCE_RUN.lastIndex = 0;
    const out = text.replace(SENTENCE_RUN, (whole, unit) => {
      const n = countOf(whole, unit);
      if (n <= 1) return whole;
      folded += n - 1;
      return `${unit} x${n}`;
    });
    return { text: out, folded };
  }

  /** The folded text alone, for a caller that only wants the string. */
  function squeezeSentences(line) {
    return squeezeLine(line).text;
  }

  const keyOf = (text) => String(text == null ? "" : text).replace(/\s+/g, " ").trim();

  /**
   * Split a body into blocks and fold each run of identical consecutive blocks into one.
   *
   * A block is one line, which is what a paragraph is in a clarify prompt: the tool's question arrives as text,
   * not as markup, and a paragraph separated by a blank line is still a line with its repeats beside it. Each
   * block is sentence-squeezed first, so a wall that is one sentence repeated on ONE line is folded as well as a
   * wall that is one paragraph repeated on many.
   *
   * @param {string} text the stored question
   * @returns {{text: string, count: number, folded: number}[]} one entry per drawn block, in order; `folded` is
   *   the number of copies the sentence pass removed, `count` the number of whole blocks folded into this one
   */
  function blocks(text) {
    const raw = String(text == null ? "" : text).replace(/\r\n/g, "\n").split("\n");
    const out = [];
    for (const line of raw) {
      if (!line.trim()) continue;
      const one = squeezeLine(line);
      const key = keyOf(one.text);
      const last = out[out.length - 1];
      if (last && keyOf(last.text) === key) {
        last.count += 1;
        last.folded += one.folded;
      } else out.push({ text: one.text, count: 1, folded: one.folded });
    }
    return out;
  }

  /**
   * How the card should draw one body.
   *
   * @param {string} text the stored question, as the panel holds it
   * @param {{limit?: number, longChars?: number}} [opts]
   * @returns {{
   *   blocks: {text: string, count: number}[], kept: number, total: number, hidden: number,
   *   squeezed: number, chars: number, control: boolean, collapsedText: string, fullText: string
   * }}
   *   `blocks` are the ones drawn before the control; `squeezed` counts the copies folded away (so the count is
   *   about the stored text); `fullText` is the stored text exactly as it arrived.
   */
  function plan(text, opts = {}) {
    const full = String(text == null ? "" : text);
    const limit = Math.max(1, Math.trunc(Number(opts.limit)) || BLOCKS_SHOWN);
    const long = Math.max(1, Math.trunc(Number(opts.longChars)) || LONG_CHARS);
    const all = blocks(full);
    const kept = all.slice(0, limit);
    const squeezed = all.reduce((n, b) => n + Math.max(0, b.folded) + (Math.max(1, b.count) - 1), 0);
    const hidden = Math.max(0, all.length - kept.length);
    return {
      blocks: kept,
      kept: kept.length,
      total: all.length,
      hidden,
      squeezed,
      chars: full.length,
      control: squeezed > 0 || hidden > 0 || full.length > long,
      collapsedText: kept.map((b) => b.text).join("\n"),
      fullText: full,
    };
  }

  root.wtClarifyBodyView = { BLOCKS_SHOWN, LONG_CHARS, blocks, plan, squeezeSentences };
})(typeof window !== "undefined" ? window : globalThis);
