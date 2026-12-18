// A question that ENDED in a numbered list, read back as the options it always was.
//
// WHY THIS EXISTS. The clarify tool takes `choices`; a run that passes none is asking for free text. The room
// then says "reply with your answer", and lib/assistant/element.js `hear` files the room's NEXT message as that
// answer - any next message, including one the reader meant for Hermes. What arrives instead of choices, often,
// is a question whose next steps were written straight into the prose: "... which next step do you want?
// 1. Land the fix. 2. Add the ignore rule. 3. ...". On a phone that is a wall of text with nothing to press,
// and the free-text wait is what swallows the reply that follows it.
//
// WHAT THIS IS. One pure read: does the prompt END in a numbered run that starts at 1 and counts up? If so, the
// run IS the option list and the text in front of it is the question. Three marker styles are recognised - `1.`,
// `1)` and `(1)` - because a run writes whichever one it habitually uses, and a bracketed list is no less a
// choice set for it (wait 1612 wrote "(1) ... (4) ..." and arrived with no letters, so the reader answered in
// words). If anything is off - the numbers do not
// start at 1, they stop counting, a marker follows the run, an option runs long - the answer is null and the
// prompt is left exactly as the run wrote it. A lift that guessed would offer an option the run never posed,
// and the panel's whole choice rule is one letter per option it really offered.
//
// IT NEVER DECIDES. lib/jobs.js asks it only about a clarify that carries no choices of its own, so a run that
// passed real options is never second-guessed.

// The ten letters a room reply is read from (lib/jobs.js WAIT_LETTERS). Ten is the most this module will lift:
// an eleventh numbered step is a list to read, not a set of buttons.
export const LIFTED_CHOICE_CAP = 10;

// The longest one option may read. A numbered step longer than this is prose that happens to start with a
// digit - a paragraph quoting a list, a log tail, a brief - and lifting it would put a wall behind a button.
const OPTION_TEXT_CAP = 240;

// The shortest question this will accept in front of a list. A prompt that is ONLY a list has no question in
// it, and the options would have to be labelled by a sentence nobody wrote.
const HEAD_MIN = 3;

// `1.` / `1)` / `(1)` at the start of the text or after whitespace, one or two digits. Four digits (a date, a
// year, a version) are never a marker, and a number glued to a word (`file1.`) never is either. `(2 branches)`
// is not a marker because the digit does not close the bracket.
const MARKER = /(?:^|\s)(?:\((\d{1,2})\)|(\d{1,2})[.)])\s+/g;

// The characters that belong to the list rather than to the question when they trail the introducer:
// whitespace, the hyphen family (written as escapes so this file carries no long dash), colon, equals, comma.
const TRAILING_SEPARATOR = /[\s\u002d\u2013\u2014:=,]+$/;

const oneLine = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();

/**
 * Read a prompt as (the question it asks, the options it lists) - or null when it does not end in one.
 *
 * @param {string} prompt the clarify question exactly as the run raised it
 * @returns {{head: string, options: string[]}|null} the text before the list, and one string per option
 */
export function numberedChoices(prompt) {
  const text = String(prompt == null ? "" : prompt);
  if (!text.trim()) return null;
  const marks = [];
  MARKER.lastIndex = 0;
  for (let m = MARKER.exec(text); m; m = MARKER.exec(text)) {
    const lead = /^\s*/.exec(m[0])[0].length;
    // Group 1 is the `(n)` form, group 2 the `n.` / `n)` form - the regex alternates between them.
    marks.push({ n: Number(m[1] ?? m[2]), start: m.index + lead, after: m.index + m[0].length });
  }
  // One marker is not a list, and a list that does not open on 1 is prose that happens to be numbered.
  if (marks.length < 2 || marks[0].n !== 1) return null;
  // The run is the maximal prefix that counts 1, 2, 3 ... A question does not restart its own numbering, and
  // a marker AFTER the run means the numbering belongs to the prose rather than to an option set.
  let run = 1;
  while (run < marks.length && marks[run].n === marks[run - 1].n + 1) run += 1;
  if (run < 2 || run > LIFTED_CHOICE_CAP || run !== marks.length) return null;
  // The introducer: what is left once the list is taken out. A trailing dash, colon or comma belongs to the
  // list ("pick one - 1. ..."), a question mark does not.
  const head = text.slice(0, marks[0].start).replace(TRAILING_SEPARATOR, "").trim();
  if (head.length < HEAD_MIN) return null;
  const options = marks.map((m, i) => oneLine(text.slice(m.after, i + 1 < marks.length ? marks[i + 1].start : text.length)));
  // Every option must be a line a person could press: present, and short enough to read as one.
  if (options.some((o) => !o || o.length > OPTION_TEXT_CAP)) return null;
  return { head, options };
}
