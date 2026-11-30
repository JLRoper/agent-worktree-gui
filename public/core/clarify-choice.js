// clarify-choice.js - the one answer that is not a direction.
//
// A clarify card offers the choices its asking run proposed. The reader sometimes has no preference between them
// ("either one is fine"), and until now that reader had to type it or pick a direction they did not mean. The
// panel therefore draws one extra answer LAST on every clarify card that offers choices:
//
//   Doesn't matter
//
// It is its own choice VALUE, not a shorthand for any of the offered labels and never a denial: pressing it posts
// that exact string through the same answer route a chosen label takes, and the clarify store records it verbatim.
// The run reads it as an answer that carries no preference, so it may pick whichever direction it judges best and
// carry on - the work is not stopped the way a `deny` stops an approval.
//
// WHY A SHARED MODULE. The card's box (public/app.js questionPrompt), the assistant's Alerts popup
// (public/assistant.js alertHtml) and the delivery text a server-side answer becomes (lib/clarify-answer.js) have
// to spell the same answer. The browser half lives here, as a classic script loaded before both files, and the
// server's copy is exported from lib/clarify-answer.js; test/clarify-no-preference.test.js asserts the two agree
// so a later edit cannot make the page post a value the server does not recognise.
(function (root) {
  "use strict";

  // Straight ASCII apostrophe on purpose: a curly one is a different byte and would not match the server's copy.
  const NO_PREFERENCE = "Doesn't matter";

  /** Whether a value (or a one-item multi-select answer) is the no-preference answer. */
  function isNoPreference(value) {
    const picks = Array.isArray(value) ? value.map((v) => String(v ?? "")).filter((v) => v.trim()) : [String(value ?? "")];
    return picks.length === 1 && picks[0].trim().toLowerCase() === NO_PREFERENCE.toLowerCase();
  }

  /**
   * The offered labels with the no-preference answer last. A card that already offers it (a hand-built prompt, a
   * later build of the tool) keeps its own copy where it stands and gains no duplicate.
   */
  function withNoPreference(choices) {
    const list = (Array.isArray(choices) ? choices : []).map((c) => String(c ?? "")).filter((c) => c.trim());
    if (list.some((c) => c.trim().toLowerCase() === NO_PREFERENCE.toLowerCase())) return list;
    return [...list, NO_PREFERENCE];
  }

  root.wtClarifyChoice = { NO_PREFERENCE, isNoPreference, withNoPreference };
})(globalThis);
