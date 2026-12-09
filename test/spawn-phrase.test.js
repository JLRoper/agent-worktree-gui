// THE PHRASE A TREE IS NAMED WITH (row 796): the `AS <phrase>` marker on a SPAWN line, and the fallback that names a
// tree when no phrase was written.
//
// A tree cut today is named from the brief's first line, so every tree cut for a row whose brief opens "Row #785 -
// read its full detail" reads `row-785-read-its-full-detail`. The reader's decision of 2026-11-30: the assistant
// writes `SPAWN AS <phrase>`, one camelCase token, and the cut names the directory, the branch and the turnover
// container with it.
//
// What is pinned here, each one a way this can look right and be wrong:
//
//   1. the LINE: `AS <phrase>` parses with and without a task id, with EPHEMERAL, and with FROM - and the phrase is
//      never left glued to the project name, which would cut a tree in a directory nobody can spell;
//   2. a MALFORMED phrase refuses the line by name, with the reason - never silently dropped, because a dropped
//      phrase is a tree named after a brief again;
//   3. the PROMPT offers the marker on every SPAWN shape, because a grammar the model is not told is a line the
//      panel never sees;
//   4. the FALLBACK (lib/tree-slug.js `camelPhrase`): a queue row's title folded to one token and capped, so a SPAWN
//      with no `AS` still reads as the work rather than as the template its brief opens with;
//   5. the INHERITANCE (`phraseOfBranch`): a tree cut from a turnover branch takes that branch's phrase, so a
//      container and its children read as one family - and a legacy branch answers "", so nothing is renamed.
import assert from "node:assert/strict";
import test from "node:test";

import { actionGrammar, parseActions } from "../lib/assistant/actions.js";
import { PHRASE_MAX, camelPhrase, isPhrase, phraseOfBranch, phraseRefusal } from "../lib/tree-slug.js";

// ---- 1: the line -------------------------------------------------------------------------------------------------
test("`AS <phrase>` parses with and without an id, with EPHEMERAL, and with FROM", () => {
  const plain = parseActions("SPAWN AS menuSsoToggle agent-worktree-gui | do the work").spawn[0];
  assert.equal(plain.target, "agent-worktree-gui", "the phrase is not part of the project name");
  assert.equal(plain.phrase, "menuSsoToggle");
  assert.equal(plain.taskId, null);
  assert.equal(plain.existing, false);

  // The id may lead the line or follow the marker: both say "this line is the row", and the phrase is read either way.
  const withId = parseActions("SPAWN AS menuSsoToggle #12 agent-worktree-gui | do the work").spawn[0];
  assert.equal(withId.taskId, 12);
  assert.equal(withId.phrase, "menuSsoToggle");
  assert.equal(withId.target, "agent-worktree-gui");
  const idThenPhrase = parseActions("SPAWN #12 AS menuSsoToggle agent-worktree-gui | do the work").spawn[0];
  assert.equal(idThenPhrase.taskId, 12);
  assert.equal(idThenPhrase.phrase, "menuSsoToggle");
  assert.equal(idThenPhrase.target, "agent-worktree-gui", "the id does not leave a second token in the target");

  // EPHEMERAL and FROM keep their places around it.
  const ephemeral = parseActions("SPAWN EPHEMERAL AS menuSsoToggle agent-worktree-gui | do the work").spawn[0];
  assert.equal(ephemeral.ephemeral, true);
  assert.equal(ephemeral.phrase, "menuSsoToggle");
  const from = parseActions("SPAWN EPHEMERAL AS menuSsoToggle FROM 20261129_1430_DMR-39015_menuSsoToggle #12 agent-worktree-gui | do the work").spawn[0];
  assert.equal(from.from, "20261129_1430_DMR-39015_menuSsoToggle");
  assert.equal(from.taskId, 12);
  assert.equal(from.phrase, "menuSsoToggle");
  assert.equal(from.target, "agent-worktree-gui");
  assert.equal(from.ephemeral, true);

  // A line with no `AS` names no phrase: the fallback names the tree, and only the cut knows which source it had.
  assert.equal(parseActions("SPAWN #12 agent-worktree-gui | x").spawn[0].phrase, null);
  assert.equal(parseActions("SPAWN IN agent-worktree-gui/.worktrees/one | x").spawn[0].phrase, null);
  // A target that merely begins with the letters "AS" is not a marker: the line still parses as a cut, with no phrase
  // (and the target keeps the whole pre-pipe text, as every SPAWN's target does).
  const ascheduler = parseActions("SPAWN AScheduler agent-worktree-gui | x");
  assert.equal(ascheduler.spawn.length, 1, "no refusal: AScheduler is not an AS marker");
  assert.equal(ascheduler.spawn[0].phrase, null);
  assert.equal(ascheduler.spawn[0].target, "AScheduler agent-worktree-gui");
});

// ---- 2: a phrase that is not one --------------------------------------------------------------------------------
test("a malformed phrase refuses the line by name, with the reason, and cuts nothing", () => {
  const cases = [
    ["SPAWN AS menu-sso agent-worktree-gui | x", /carries `-`/, "a separator is not a phrase"],
    ["SPAWN AS MenuSso agent-worktree-gui | x", /lower-case first letter/, "a capital first letter is not a phrase"],
    ["SPAWN AS 9lives agent-worktree-gui | x", /lower-case first letter/, "a leading digit is not a phrase"],
    [`SPAWN AS ${"a".repeat(PHRASE_MAX + 1)} agent-worktree-gui | x`, /is 41 characters/, "41 characters is over the cap"],
  ];
  for (const [line, why, label] of cases) {
    const out = parseActions(line);
    assert.equal(out.spawn.length, 0, `${label}: no spawn is cut`);
    assert.equal(out.unparsed.length, 1, `${label}: the line is reported, never dropped in silence`);
    assert.equal(out.unparsed[0].kind, "spawn");
    assert.match(out.unparsed[0].reason, /the phrase after AS is refused/);
    assert.match(out.unparsed[0].reason, why);
    assert.equal(out.unparsed[0].line, line.trim(), "the record carries the line the assistant wrote");
  }
  // The cap is exactly 40: 40 characters parse, 41 are refused.
  assert.equal(parseActions(`SPAWN AS ${"a".repeat(PHRASE_MAX)} agent-worktree-gui | x`).spawn[0].phrase, "a".repeat(PHRASE_MAX));
});

// ---- 3: the prompt's own statement of the shape ------------------------------------------------------------------
// THE SHAPE IS ONE LINE (queue rows 933 and 1051). It is built from `SPAWN_TOKEN_ORDER`, so the slots and their order
// are the parser's own table rather than a second hand-written copy - and the FROM and IN forms are described on that
// same line, because they go where the project name goes. This assertion was written against the three hand-written
// lines the preamble used to print, and had been red on main since the shape became one line: it expected a `[KIND]`
// with no `[BUDGET]` between it and `[<task id>]`, which is a sentence the panel has not printed since BUDGET joined
// the token table (queue row 915). Fixed here to assert what is printed, so the phrase is still checked.
test("the prompt offers `AS <phrase>` on every SPAWN shape it lists", () => {
  const listed = actionGrammar({ spawn: "auto" }).filter((line) => /^SPAWN\s/.test(line.trim()));
  assert.equal(listed.length, 1, "ONE line states the shape, so there is one place `AS` could be left out of");
  const shape = listed[0];
  assert.match(shape, /^SPAWN \[EPHEMERAL\] \[AS <phrase>\] \[KIND <kind>\] \[BUDGET <seconds>\] \[<task id>\] \[ROW <row id>\] <project name>/);
  assert.match(shape, /FROM <parent ref> goes where the project name goes/, "the FROM form is named on the same line");
  assert.match(shape, /IN <tree> goes there to start in a tree that already stands/, "and so is the IN form");
  const grammar = actionGrammar({ spawn: "auto" }).join("\n");
  assert.match(grammar, /one camelCase token, a lower-case first letter, then letters and digits only, at most 40 characters/);
  assert.match(grammar, /A phrase that is not one refuses the line by name and cuts nothing/);
});

// ---- 4: the fallback ---------------------------------------------------------------------------------------------
test("a queue row's title folds to one camelCase token, capped, and refuses to be prose", () => {
  assert.equal(camelPhrase("Name every tree and branch after what it does: SPAWN AS <phrase>, camelCase turnover branches"), "nameEveryTreeBranchAfterWhatDoesSpawn");
  assert.equal(camelPhrase("Row #796 - read its full detail in ~/.wag/"), "row796ReadFullDetailWag");
  assert.ok(camelPhrase("Name every tree and branch after what it does").length <= PHRASE_MAX, "the cap holds");
  assert.equal(camelPhrase("menuOAuth2Gateway"), "menuOAuth2Gateway", "a name already in camelCase keeps its capitals");
  assert.equal(camelPhrase(""), "", "no words, no phrase: the caller falls through to the next source");
  assert.equal(camelPhrase("the and of"), "", "stop-words alone are not a name");
  assert.equal(isPhrase(camelPhrase("Fix the seam")), true, "what it makes is what the cut accepts");
  assert.equal(camelPhrase("Fix the seam"), "fixSeam");
});

// ---- 5: the inheritance ------------------------------------------------------------------------------------------
test("a turnover branch's phrase is its tail, and a legacy name answers nothing", () => {
  assert.equal(phraseOfBranch("20261129_1430_DMR-39015_menuSsoToggle"), "menuSsoToggle", "the ticket half is stripped");
  assert.equal(phraseOfBranch("20261129_1430_menuSsoToggle"), "menuSsoToggle", "a row key has no ticket to strip");
  assert.equal(phraseOfBranch("refs/heads/20261129_1430_menuSsoToggle"), "menuSsoToggle", "a full ref is the same branch");
  assert.equal(phraseOfBranch("20261102_1431_ABC-1234_fix_login_redirect"), "", "a legacy hyphenated tail is not a phrase");
  assert.equal(phraseOfBranch("wtgui/menuSsoToggle-a1b2c3"), "", "a child branch is not a turnover");
  assert.equal(phraseOfBranch("main"), "");
  assert.equal(phraseOfBranch(""), "");
});

// ---- the refusal sentence itself ---------------------------------------------------------------------------------
test("`phraseRefusal` names the rule and the thing that broke it", () => {
  assert.equal(phraseRefusal("menuSsoToggle"), "", "a good phrase has nothing to say");
  assert.match(phraseRefusal(""), /empty/);
  assert.match(phraseRefusal("menu sso"), /carries ` `/, "the space is quoted back");
  assert.match(phraseRefusal("a".repeat(41)), /41 characters/);
});
