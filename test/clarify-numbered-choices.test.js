// A prompt that ENDED in a numbered list, read back as the options it always was (lib/clarify-numbered-choices.js),
// and the one consumer that letters it for the room (lib/jobs.js `waitsOf`).
//
// The module is a pure read and the rule it must never break is "no guess": a list that starts at 2, stops counting,
// runs past ten options, or carries a step longer than a button may show is NOT lifted. A lift that invented an option
// would offer a press the run never posed, which is exactly what the panel's one-letter-per-option rule forbids.
import assert from "node:assert/strict";
import test from "node:test";
import { LIFTED_CHOICE_CAP, numberedChoices } from "../lib/clarify-numbered-choices.js";
import { waitsOf } from "../lib/jobs.js";

const THREE = "Which next step do you want? 1. Land the fix 2. Add the ignore rule 3. Delete the branch";

test("a prompt that ends in a numbered run becomes the question and its options", () => {
  const out = numberedChoices(THREE);
  assert.deepEqual(out, {
    head: "Which next step do you want?",
    options: ["Land the fix", "Add the ignore rule", "Delete the branch"],
  });
});

test("one marker is not a list, a run that does not start at 1 is prose, and a marker after the run refuses the lift", () => {
  assert.equal(numberedChoices("Which one? 1. only this"), null, "one numbered step is a sentence, not an option set");
  assert.equal(numberedChoices("Pick: 2. second 3. third"), null, "a list that opens on 2 is prose that happens to be numbered");
  assert.equal(numberedChoices("Pick: 1. one 2. two 4. four"), null, "a run that stops counting is not an option set");
  assert.equal(numberedChoices("Pick: 1. one 2. two, then 1. again"), null, "a numbering that restarts after the run is prose, not an option set");
  assert.equal(numberedChoices(""), null);
  assert.equal(numberedChoices(null), null);
  assert.equal(numberedChoices("1. one 2. two"), null, "a prompt that is ONLY a list has no question to head it");
});

test("an option longer than a button, or an eleventh step, is left as prose", () => {
  const long = `Which one? 1. ${"x".repeat(241)} 2. the other`;
  assert.equal(numberedChoices(long), null, "a numbered paragraph is not a button");
  const eleven = `Which one? ${Array.from({ length: 11 }, (_, i) => `${i + 1}. option ${i + 1}`).join(" ")}`;
  assert.equal(numberedChoices(eleven), null, `the cap is ${LIFTED_CHOICE_CAP} options`);
  const ten = `Which one? ${Array.from({ length: 10 }, (_, i) => `${i + 1}. option ${i + 1}`).join(" ")}`;
  assert.equal(numberedChoices(ten)?.options.length, 10, "ten still fits");
});

test("a parenthesised number is a marker, and the text in front keeps its own punctuation", () => {
  const out = numberedChoices("Pick a side - 1) keep it 2) move it");
  assert.equal(out.head, "Pick a side", "the trailing separator belongs to the list, not to the question");
  assert.deepEqual(out.options, ["keep it", "move it"]);
});

// Wait 1612's own words: four next steps, every marker bracketed. This is the screen that had no letters to
// press, so the reader answered "option 1" in prose and the next message was nearly filed as an answer instead.
const WAIT_1612 =
  "The report at C:/ProjectDevelopment/sales-territory-poc/.worktrees/salesReplitMapsKey-9db7af/docs/reports/sales-territory-replit-routes-proof-2026-12-09.html shows Routes working on DEV - one computeRoutes for the day road line, 15 matrix elements and a 56m Google-drive-time day after Optimize - so what do you want next? (1) optimize the other planned days so the whole week shows Google times (one matrix and up to one route per day); (2) wait for your separate keys, then I replace both in Settings and re-probe the map and a day; (3) fix the two small defects - the build script's Postgres precheck and the Settings server-key sentence; (4) stop here and leave the planned week on DEV for you to click through.";

test("the bracketed run wait 1612 asked becomes A B C D, so a phone can answer 1612A", () => {
  const out = numberedChoices(WAIT_1612);
  assert.ok(out, "the (1) ... (4) run is read");
  assert.match(out.head, /so what do you want next\?$/, "the question is the sentence before the run");
  assert.doesNotMatch(out.head, /\(1\)/, "no option text survives in the question");
  assert.equal(out.options.length, 4);
  assert.match(out.options[0], /^optimize the other planned days/);
  assert.match(out.options[3], /^stop here and leave the planned week on DEV/);

  const [wait] = waitsOf({ id: "job-1612", thread: "t-1612", question: { question: WAIT_1612, choices: [] } });
  assert.equal(wait.prompt, out.head, "the card shows the question, not the wall");
  assert.deepEqual(wait.choices.map((c) => c.letter), ["A", "B", "C", "D"]);
  assert.equal(wait.choices[0].value, wait.choices[0].label, "a press posts the option the question wrote");
});

test("a four-digit year and a phrase whose digit does not close the bracket are not markers", () => {
  assert.equal(
    numberedChoices("Pick a plan: 2026. is the current year and 2027. is the next"),
    null,
    "four digits are never a marker, so there is no run to lift",
  );
  assert.deepEqual(
    numberedChoices("Which one? 1. the 2026. plan 2. skip it")?.options,
    ["the 2026. plan", "skip it"],
    "a year inside an option is text, not a marker",
  );
  assert.equal(
    numberedChoices("What next? Pick a (2 branches) path - one merge into main"),
    null,
    "a (2 branches) phrase does not close its bracket, so it is not a marker",
  );
});

test("the room message letters the lifted options, and the list is not printed again as a paragraph", () => {
  const [wait] = waitsOf({ id: "job-1", thread: "t-1", worktree: "/tree", question: { question: THREE, choices: [] } });
  assert.equal(wait.prompt, "Which next step do you want?", "the prompt is the text in front of the list");
  assert.deepEqual(wait.choices.map((c) => c.letter), ["A", "B", "C"]);
  assert.deepEqual(wait.choices.map((c) => c.value), ["Land the fix", "Add the ignore rule", "Delete the branch"]);
  assert.equal(wait.choices[2].destructive, true, "the room still warns about the destructive one");
  assert.equal(wait.multiSelect, false, "a lifted list is a single choice, whatever the run said about free text");
  assert.doesNotMatch(wait.prompt, /1\. Land/, "the numbered steps are the buttons, not a second copy of them");
});

test("a card that passed its own choices is never second-guessed, and a prompt with no list lifts nothing", () => {
  const [given] = waitsOf({
    id: "job-2",
    question: { question: THREE, choices: ["Finish: land it (Recommended)", "Ask: park it"] },
  });
  assert.equal(given.prompt, THREE, "the run's own text is untouched");
  assert.deepEqual(given.choices.map((c) => c.value), ["Finish: land it (Recommended)", "Ask: park it"]);
  assert.match(given.choices[0].label, /recommended/, "the marker still reads as a word in the room");

  const [free] = waitsOf({ id: "job-3", question: { question: "What should I do next?", choices: [] } });
  assert.equal(free.prompt, "What should I do next?");
  assert.deepEqual(free.choices, [], "no choices and no liftable list is the free-text shape");

  const [multi] = waitsOf({ id: "job-4", question: { question: THREE, choices: [], multiSelect: true } });
  assert.deepEqual(multi.choices, [], "a multi-select question keeps its own shape");
  assert.equal(multi.multiSelect, true);
});

test("a stored lift is what the room reads, so both surfaces offer one option set", () => {
  const stored = { head: "Which next step?", options: ["Land the fix", "Add the rule"], letters: ["A", "B"] };
  const [wait] = waitsOf({ id: "job-5", question: { question: "raw text nobody reads", choices: [], lifted: stored } });
  assert.equal(wait.prompt, "Which next step?");
  assert.deepEqual(wait.choices.map((c) => c.letter), ["A", "B"]);
  assert.deepEqual(wait.choices.map((c) => c.value), ["Land the fix", "Add the rule"]);
});
