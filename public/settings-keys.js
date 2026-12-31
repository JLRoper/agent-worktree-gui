// settings-keys.js - every hotkey this panel binds, as DATA, and the table that draws it.
//
// WHY THIS FILE EXISTS (queue row 1607). The panel answers a keyboard shortcut in about seventy keydown handlers,
// spread over public/app.js, public/assistant.js, public/board/**, public/core/** and the window modules.
// Nothing listed them: a reader who wanted to know what Ctrl+Shift+Q does had to find the chord in the handler that
// answers it, and a chord that landed in a new handler was invisible until somebody happened to press it. This is
// the Settings > Keys tab: one row per chord the code accepts, grouped by the surface it answers on, each row
// naming the chord, what it does and where it applies.
//
// THE TABLE IS READ FROM THE CODE, NEVER INVENTED. Every row carries `sources`: the `file:line` of the keydown
// handler (or of the pure key rule a handler delegates to) that accepts it, and `keys`: the literal key tokens that
// handler tests. test/settings-keys.test.js re-reads those handlers out of public/** and refuses a row whose source
// no longer carries its keys, a row whose modifiers its handler does not test, and - the other direction - a key a
// handler tests that no row names. So a chord cannot land undocumented and a row cannot drift off its handler;
// TEST_ONLY_CHORDS below is the explicit allowlist for the two keydown handlers that bind no chord at all.
//
// A ROW IS ONLY AS TRUE AS ITS LINE, SO EVERY LINE IS PINNED AND EVERY ROW SAYS WHICH IT IS. A source was written as
// a path plus a line, and the number rots the first time a handler above it moves. Row 1797 resolved every ref against
// the tree it landed on by the EXPRESSION it tested - not by the number, which is what had rotted - and re-pointed 79
// of them; the table's 132 refs read from their handlers now. The pin is the other half: test/settings-keys.test.js
// re-reads every handler out of public/** and asserts the FULL count per script file, so a partial table is a red and
// a landing that moves a handler is caught at that landing rather than dozens of refs later. A row whose handler
// cannot be found carries `uncertified` and UNCERTIFIED_NOTE below, and the tab draws that mark ON THE ROW (a chip
// beside the chord's line, `data-keys-uncertified="1"`), never as a sentence in a heading: the row that cannot be
// certified is the row that must look like it. No row carries the mark today - every one of the 132 refs resolves -
// and the pin refuses a table that gains one without losing the source that made it uncertified.
//
// TWO CHORDS ARRIVED WITH THIS RELEASE. Ctrl+P (walk one step back through the recent input boxes) and Ctrl+Shift+P
// (walk forward) landed from the focus-walk worker (queue row 1606) in the same build this tab ships in, so they are
// documented from their handler like every other row. The `pending` flag and PENDING_NOTE below exist for the other
// order - a chord documented before its handler is in the tree, which is what these two were on the day the tab was
// written; the pin refuses the mark once the handler appears, and no row carries it today.
//
// LOADED AS A CLASSIC SCRIPT by public/index.html, after /settings-window.js, and published on globalThis as
// `wtSettingsKeys`. It declares nothing the page needs before boot and touches the document only from
// initSettingsKeys(), which fills the panel's own host element with the table. Importable by node: the data and the
// row helpers answer with no DOM, which is how the test reads the table without a browser.
(function (root) {
  "use strict";

  const HOST_ID = "settings-keys-host";

  // The areas the brief names, in the order the tab draws them. `note` is the one line under a group's heading that
  // says which part of the panel the rows answer for.
  const GROUPS = [
    {
      key: "assistant",
      label: "The assistant float",
      note: "the rail on the right, its tabs and the windows a task opens",
    },
    {
      key: "board",
      label: "The board",
      note: "the page itself: the header, the projects, the cards and their chips",
    },
    {
      key: "search",
      label: "Search",
      note: "every search box in the panel, and the list of hits under it",
    },
    {
      key: "settings",
      label: "Settings",
      note: "this window: its tab strip, its search and its rows",
    },
    {
      key: "console",
      label: "The console",
      note: "a turn's stream and the boxes the reader types into",
    },
  ];

  const PENDING_NOTE = "landing in this release from the focus-walk worker (row 1606)";

  // A row whose handler is not in the tree says so ON THE ROW. `pending` is the other state (a chord documented before
  // its handler lands); this one is the older chord whose `file:line` stopped resolving and whose behaviour could not
  // be found again by the expression it tested. The tab draws it as a chip on the row, never as a heading sentence, so
  // a reader scanning the table sees which lines are described rather than certified.
  const UNCERTIFIED_NOTE = "handler not found - the behaviour is described, not certified";

  // ---- the table ----------------------------------------------------------------------------------------
  // `keys` are the literal tokens the handler compares (the pin test matches them against the handler's own
  // source). `mods` are the modifier flags it tests. `sources` are the handlers that accept the chord: a handler
  // listed under two rows is named by both, which is how Ctrl+[ and Ctrl+] share one listener. A row whose handler
  // could not be found carries `uncertified: UNCERTIFIED_NOTE` INSTEAD of sources, and the pin counts it as
  // uncertified rather than letting it pass as a row without a handler.
  const TABLE = [
    // ---- the assistant float -------------------------------------------------------------------------------
    {
      group: "assistant",
      chord: "Ctrl+Q",
      keys: ["q", "Q"],
      mods: ["ctrlKey"],
      does: "Put the caret in the float's search box with the filter it holds selected, so the next word typed replaces it",
      where: "anywhere in the open float, a field included",
      sources: ["public/assistant.js:12488"],
    },
    {
      group: "assistant",
      chord: "Ctrl+Shift+Q",
      keys: ["q", "Q"],
      mods: ["ctrlKey", "shiftKey"],
      does: "Open the Hot Agent search: the newest turns you wrote to worker agents. Opens the float first when it is shut",
      where: "anywhere in the panel, a composer included",
      sources: ["public/assistant.js:12488"],
    },
    {
      group: "assistant",
      chord: "Ctrl+Shift+S",
      keys: ["s", "S"],
      mods: ["ctrlKey", "shiftKey"],
      does: "Open Settings on its Skills tab and put the caret in that tab's search bar",
      where: "anywhere in the panel except inside a text field, where a capital S belongs to what you are writing",
      sources: ["public/assistant.js:12488"],
    },
    {
      group: "assistant",
      chord: "Ctrl+Shift+A",
      keys: ["A", "a"],
      mods: ["ctrlKey", "shiftKey"],
      does: "Open or close this float",
      where: "anywhere in the panel",
      sources: ["public/assistant.js:12488"],
    },
    {
      group: "assistant",
      chord: "Alt+Shift+A",
      keys: ["A", "a"],
      mods: ["altKey", "shiftKey"],
      does: "Throw the aggressive switch: the fast settings the panel holds while it is on",
      where: "anywhere in the panel",
      sources: ["public/assistant.js:12488"],
    },
    {
      group: "assistant",
      chord: "A",
      keys: ["a", "A"],
      mods: [],
      does: "Open or close this float with one bare letter",
      where: "the board and the float, with no modifier held and the caret outside every field",
      sources: ["public/assistant.js:12488"],
    },
    {
      group: "assistant",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the float, the same press its own close control makes",
      where: "the float, with the caret inside it - a press on the board that happens to hit Esc leaves it open",
      sources: ["public/assistant.js:12488"],
    },
    {
      group: "assistant",
      chord: "Enter / Space",
      keys: ["Enter", "Space"],
      mods: [],
      does: "Open the agent turn of the queue sub-row under the caret",
      where: "the float's Queue tab",
      sources: ["public/assistant.js:10641"],
    },
    {
      group: "assistant",
      chord: "Enter / Space",
      keys: ["Enter", "Space"],
      mods: [],
      does: "Fold or unfold the worktrees group card under the caret",
      where: "the float's Worktrees tab",
      sources: ["public/assistant.js:10654"],
    },
    {
      group: "assistant",
      chord: "Enter / Space",
      keys: ["Enter", "Space"],
      mods: [],
      does: "Open the initiative task card under the caret",
      where: "the float's Initiatives tab",
      sources: ["public/assistant.js:8105"],
    },
    {
      group: "assistant",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Clear the Initiatives search box, and stop there so the float stays open behind it",
      where: "the Initiatives tab's own search box",
      sources: ["public/assistant.js:8117"],
    },
    {
      group: "assistant",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the Links tab's add or edit form and drop its draft",
      where: "the float's Links tab",
      sources: ["public/assistant.js:9472"],
    },
    {
      group: "assistant",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the queue-move picker",
      where: "the float's Queue tab, while a picker is open",
      sources: ["public/assistant.js:10629"],
    },
    {
      group: "assistant",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the wave reports list and hand the caret back to its chip, keeping the float open",
      where: "the Initiatives tab's waves lane",
      sources: ["public/core/waves-lane.js:1263"],
    },
    {
      group: "assistant",
      chord: "Enter / Space",
      keys: ["Enter", "Space"],
      mods: [],
      does: "Fold or unfold the wave under the caret",
      where: "the Initiatives tab's waves lane",
      sources: ["public/core/waves-lane.js:1184"],
    },
    {
      group: "assistant",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the deliverable-scope list, keeping the float open",
      where: "the Initiatives tab's deliver chip",
      sources: ["public/core/deliver-scopes.js:1185"],
    },
    {
      group: "assistant",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the pre-written prompts sheet and hand the caret back to the chip that opened it",
      where: "the Initiatives tab, while a prompts sheet is open",
      sources: ["public/initiative-prompts.js:563"],
    },
    {
      group: "assistant",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the task pipeline window",
      where: "the pipeline window a queue task opens",
      sources: ["public/assistant/task-pipeline-window.js:356"],
    },
    {
      group: "assistant",
      chord: "Tab / Shift+Tab",
      keys: ["Tab"],
      mods: ["shiftKey"],
      does: "Keep the focus inside the task pipeline window: Tab wraps from the last control to the first, Shift+Tab back",
      where: "the pipeline window a queue task opens",
      sources: ["public/assistant/task-pipeline-window.js:356"],
    },
    {
      group: "assistant",
      chord: "Ctrl+P",
      keys: ["p", "P"],
      mods: ["ctrlKey"],
      does: "Walk one step back through the recent input boxes: the box you last typed in, then the one before it, wrapping at the end",
      where: "the whole panel - it puts the caret in the box and selects what it holds",
      sources: ["public/assistant.js:12488"],
    },
    {
      group: "assistant",
      chord: "Ctrl+Shift+P",
      keys: ["p", "P"],
      mods: ["ctrlKey", "shiftKey"],
      does: "Walk one step forward again, toward the box the walk started from",
      where: "the whole panel, once a walk of Ctrl+P has begun",
      sources: ["public/assistant.js:12488"],
    },

    // ---- the board -----------------------------------------------------------------------------------------
    {
      group: "board",
      chord: "Ctrl+[",
      keys: ["[", "BracketLeft"],
      mods: ["ctrlKey"],
      does: "Peel one tier off the board: turn bodies, then cards, then rows, then projects",
      where: "the board, with the caret outside a field",
      sources: ["public/app.js:5535"],
    },
    {
      group: "board",
      chord: "Ctrl+]",
      keys: ["]", "BracketRight"],
      mods: ["ctrlKey"],
      does: "Open everything on the board",
      where: "the board, with the caret outside a field",
      sources: ["public/app.js:5535"],
    },
    {
      group: "board",
      chord: "Ctrl+Y",
      keys: ["y", "Y"],
      mods: ["ctrlKey"],
      does: "Open the Clarify history, the caret at the end of its search box",
      where: "the page, a text field included",
      sources: ["public/app.js:5554"],
    },
    {
      group: "board",
      chord: "Ctrl+U",
      keys: ["u", "U"],
      mods: ["ctrlKey"],
      does: "Put the caret in the Initiatives search box, with the last search selected so the next word replaces it",
      where:
        "the page - a single-line field (text, search, number, password, url or email), a select, the float's own search box and a cold press; refused in a textarea or a contenteditable, where the words are the reader's draft",
      sources: ["public/assistant.js:12488"],
    },
    {
      group: "board",
      chord: "Ctrl+B",
      keys: ["b", "B"],
      mods: ["ctrlKey"],
      does: "Open the Bugs page with the caret in its filter box, so one word narrows every project's list",
      where:
        "the page - a single-line field, a select and a cold press; refused in a textarea or a contenteditable, where the words are the reader's draft",
      sources: ["public/assistant.js:12488"],
    },
    {
      group: "board",
      chord: "Ctrl+,",
      keys: [",", "<"],
      mods: ["ctrlKey"],
      does: "Open or close Settings",
      where: "the page",
      sources: ["public/app.js:7493"],
    },
    {
      group: "board",
      chord: "Ctrl+=",
      keys: ["=", "+"],
      mods: ["ctrlKey"],
      does: "Zoom the panel in one step",
      where: "the page",
      sources: ["public/app.js:7493"],
    },
    {
      group: "board",
      chord: "Ctrl+-",
      keys: ["-", "_"],
      mods: ["ctrlKey"],
      does: "Zoom the panel out one step",
      where: "the page",
      sources: ["public/app.js:7493"],
    },
    {
      group: "board",
      chord: "Ctrl+0",
      keys: ["0"],
      mods: ["ctrlKey"],
      does: "Put the zoom back to 100%",
      where: "the page",
      sources: ["public/app.js:7493"],
    },
    {
      group: "board",
      chord: "D",
      keys: ["d", "D"],
      mods: [],
      does: "Open or close the Deliverables list",
      where: "the board, with the caret outside every field and the Deliverables button switched on",
      sources: ["public/app.js:7622"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the header's stats popover and hand the caret back to its button",
      where: "the top bar",
      sources: ["public/app.js:5216"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Walk the board's own stack: the produced-files list, then Settings, then a maximized card, then a cleanup confirm",
      where: "the board",
      sources: ["public/app.js:6400"],
    },
    {
      group: "board",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Clone the repository into the folder's clone row",
      where: "a folder's clone input",
      sources: ["public/app.js:6400"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Clear a folder's search box and give the keyboard back to the page",
      where: "a project folder's filter box",
      sources: ["public/app.js:6298"],
    },
    {
      group: "board",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Leave the folder's search box with its filter kept",
      where: "a project folder's filter box",
      sources: ["public/app.js:6298"],
    },
    {
      group: "board",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Spawn the agent the prompt describes",
      where: "the New agent prompt",
      sources: ["public/app.js:5736"],
    },
    {
      group: "board",
      chord: "Shift+Enter",
      keys: ["Enter"],
      mods: ["shiftKey"],
      does: "A newline in the prompt rather than a spawn",
      where: "the New agent prompt",
      sources: ["public/app.js:5736"],
    },
    {
      group: "board",
      chord: "Up",
      keys: ["ArrowUp"],
      mods: [],
      does: "Walk back through the prompts you have spawned, shell style, keeping what you were typing as the draft",
      where: "the New agent prompt, caret at its start in a multi-line prompt",
      sources: ["public/app.js:5736"],
    },
    {
      group: "board",
      chord: "Down",
      keys: ["ArrowDown"],
      mods: [],
      does: "Walk forward through them, back to your draft",
      where: "the New agent prompt, caret at its end",
      sources: ["public/app.js:5736"],
    },
    {
      group: "board",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Save the label typed on a card's head",
      where: "a card's label editor",
      sources: ["public/app.js:3486"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Leave the label as it was",
      where: "a card's label editor",
      sources: ["public/app.js:3486"],
    },
    {
      group: "board",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Save a held turn's edit",
      where: "a held turn's editor",
      sources: ["public/app.js:3842"],
    },
    {
      group: "board",
      chord: "Shift+Enter",
      keys: ["Enter"],
      mods: ["shiftKey"],
      does: "A newline in the edit rather than a save",
      where: "a held turn's editor",
      sources: ["public/app.js:3842"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Discard the edit and keep the entry as it was",
      where: "a held turn's editor",
      sources: ["public/app.js:3842"],
    },
    {
      group: "board",
      chord: "Enter / Space",
      keys: ["Enter", "Space"],
      mods: [],
      does: "Open the editor on a held reply from its own line",
      where: "a card's held-reply line",
      sources: ["public/app.js:3842"],
    },
    {
      group: "board",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Submit the inline add-agent field",
      where: "the inline add-agent field",
      sources: ["public/app.js:3897"],
    },
    {
      group: "board",
      chord: "Shift+Enter",
      keys: ["Enter"],
      mods: ["shiftKey"],
      does: "Swallowed: this box is one line, so Shift+Enter adds no line to it",
      where: "the inline add-agent field",
      sources: ["public/app.js:3897"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the add-agent field without adding anything",
      where: "the inline add-agent field",
      sources: ["public/app.js:3897"],
    },
    {
      group: "board",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Send the answer typed in the question's other box",
      where: "a question card's other box",
      sources: ["public/app.js:6791"],
    },
    {
      group: "board",
      chord: "Shift+Enter",
      keys: ["Enter"],
      mods: ["shiftKey"],
      does: "A newline in that answer rather than a send",
      where: "a question card's other box",
      sources: ["public/app.js:6791"],
    },
    {
      group: "board",
      chord: "Enter / Space",
      keys: ["Enter", "Space"],
      mods: [],
      does: "Press the initiative chip under the caret",
      where: "a project head's initiative chip",
      sources: ["public/app.js:7008"],
    },
    {
      group: "board",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Add the rule typed in the new-rule box",
      where: "a project card's Rules chip",
      sources: ["public/app.js:8781"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close a row chip's card, and hand the caret back to the chip",
      where: "the row chips under a project's name and on a worktree row",
      sources: ["public/board-scaffold.js:4692"],
    },
    {
      group: "board",
      chord: "Up / Down",
      keys: ["ArrowUp", "ArrowDown"],
      mods: [],
      does: "Step one row inside a row chip's card",
      where: "a row chip's card",
      sources: ["public/board-scaffold.js:4692"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the legend popover and hand the caret back to its control",
      where: "a chart's legend control",
      sources: ["public/board/project-order.js:456"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the chart help popover",
      where: "the ? on a chart's first column label",
      sources: ["public/board/project-order.js:593"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the bugs page and drop back to the board",
      where: "the Bugs page",
      sources: ["public/board/bugs-page.js:713"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Answer the kind-lift question with no: the row keeps its kind and the caret goes back to the control",
      where: "a worktree row's kind confirmation",
      sources: ["public/board/worktrees.js:811"],
    },
    {
      group: "board",
      chord: "Down / Up",
      keys: ["ArrowDown", "ArrowUp"],
      mods: [],
      does: "Open the model list from its trigger, the way a native select does",
      where: "a model trigger button",
      sources: ["public/core/model-menu.js:364"],
    },
    {
      group: "board",
      chord: "Up / Down / Enter",
      keys: ["ArrowUp", "ArrowDown", "Enter"],
      mods: [],
      does: "Walk the model list's hits and pick the one under the highlight",
      where: "the model list's own search box",
      sources: ["public/core/model-menu.js:278"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the model list from anywhere and hand the caret back to the control it came from",
      where: "the page, while a model list is open",
      sources: ["public/core/model-menu.js:386", "public/core/model-menu.js:278"],
    },
    {
      group: "board",
      chord: "Enter / Space",
      keys: ["Enter", "Space"],
      mods: [],
      does: "Open the stage's inspector from a node of a pipeline drawing",
      where: "a pipeline drawing on the map page or in a dialog's preview",
      sources: ["public/core/pipeline-mermaid.js:468"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the pipeline map's inspector",
      where: "the pipeline map page",
      sources: ["public/pipeline-map.js:164"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the pipeline dialog",
      where: "the pipeline editor a stage or a definition opens",
      sources: ["public/pipeline-modal.js:108"],
    },
    {
      group: "board",
      chord: "Tab / Shift+Tab",
      keys: ["Tab"],
      mods: ["shiftKey"],
      does: "Keep the focus inside the pipeline dialog, wrapping at either end",
      where: "the pipeline editor a stage or a definition opens",
      sources: ["public/pipeline-modal.js:108"],
    },
    {
      group: "board",
      chord: "Up / Down / Home / End / PageUp / PageDown",
      keys: ["ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"],
      mods: [],
      does: "Step the Deliverables list: one row, the ends, or ten rows. It stops at the ends rather than wrapping",
      where: "the Deliverables list",
      sources: ["public/board/deliver-rows.js:498"],
    },
    {
      group: "board",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Open the selected deliverable: a URL in a tab, a file in the browser this machine is registered to use",
      where: "the Deliverables list",
      sources: ["public/board/deliver-rows.js:498"],
    },
    {
      group: "board",
      chord: "Alt+Enter",
      keys: ["Enter"],
      mods: ["altKey"],
      does: "Open the agent that produced the selected deliverable",
      where: "the Deliverables list",
      sources: ["public/board/deliver-rows.js:498"],
    },
    {
      group: "board",
      chord: "Tab / Shift+Tab",
      keys: ["Tab"],
      mods: ["shiftKey"],
      does: "Walk the list's header controls, and close the list when the press would leave from either edge",
      where: "the Deliverables list",
      sources: ["public/deliverables.js:189"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Clear the Deliverables filter first, then close the list and hand the caret back to its button",
      where: "the Deliverables list",
      sources: ["public/app.js:7595"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the Clarify history",
      where: "the Clarify history popup",
      sources: ["public/app.js:7672"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the collisions history",
      where: "the collisions history popup",
      sources: ["public/app.js:7717"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the permissions list",
      where: "the permissions history popup",
      sources: ["public/app.js:7761"],
    },
    {
      group: "board",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Apply the context size typed in the popover",
      where: "the context readout's popover",
      sources: ["public/app.js:2671"],
    },
    {
      group: "board",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Close the context readout's popover",
      where: "the context readout's popover",
      sources: ["public/app.js:2671"],
    },

    // ---- search --------------------------------------------------------------------------------------------
    {
      group: "search",
      chord: "Down",
      keys: ["ArrowDown"],
      mods: [],
      does: "Step one hit forward through the list under the box",
      where: "every search box in the panel: the float's, the Hot Agent bar, the Initiatives find, a turn's search",
      sources: ["public/core/search-popover.js:136"],
    },
    {
      group: "search",
      chord: "Up",
      keys: ["ArrowUp"],
      mods: [],
      does: "Step one hit back through the list under the box",
      where: "every search box in the panel",
      sources: ["public/core/search-popover.js:136"],
    },
    {
      group: "search",
      chord: "Shift+Down",
      keys: ["ArrowDown"],
      mods: ["shiftKey"],
      does: "Step one hit back, the same as Up",
      where: "every search box in the panel",
      sources: ["public/core/search-popover.js:136"],
    },
    {
      group: "search",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Open the hit under the highlight",
      where: "every search box in the panel",
      sources: ["public/core/search-popover.js:136"],
    },
    {
      group: "search",
      chord: "Shift+Enter",
      keys: ["Enter"],
      mods: ["shiftKey"],
      does: "Step one hit back instead of opening it",
      where: "every search box in the panel",
      sources: ["public/core/search-popover.js:136"],
    },
    {
      group: "search",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Clear the filter, and close the list with it",
      where: "every search box in the panel, and the list itself",
      sources: ["public/core/search-popover.js:136", "public/core/search-popover.js:569"],
    },
    {
      group: "search",
      chord: "Up / Down",
      keys: ["ArrowUp", "ArrowDown"],
      mods: [],
      does: "Step one row through the Clarify, collisions and permissions lists",
      where: "the three history popups",
      sources: ["public/clarify-history.js:1473", "public/collision-history.js:481", "public/permissions-history.js:614"],
    },
    {
      group: "search",
      chord: "Home / End",
      keys: ["Home", "End"],
      mods: [],
      does: "Jump to the first or the last row of those lists",
      where: "the three history popups",
      sources: ["public/clarify-history.js:1473", "public/collision-history.js:481", "public/permissions-history.js:614"],
    },
    {
      group: "search",
      chord: "Enter / Space",
      keys: ["Enter", "Space"],
      mods: [],
      does: "Open the row under the caret (the newest row when the caret is still on the popup)",
      where: "the three history popups",
      sources: ["public/clarify-history.js:1473", "public/collision-history.js:481", "public/permissions-history.js:614"],
    },
    {
      group: "search",
      chord: "Tab",
      keys: ["Tab"],
      mods: [],
      does: "Leave the list - it closes behind the caret rather than walking fifty rows",
      where: "the three history popups, with no row focused",
      sources: ["public/clarify-history.js:1473", "public/collision-history.js:481", "public/permissions-history.js:614"],
    },
    {
      group: "search",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Clear the popup's own filter first, then close the popup",
      where: "the three history popups",
      sources: [
        "public/clarify-history.js:1473",
        "public/collision-history.js:481",
        "public/collision-history.js:167",
        "public/permissions-history.js:614",
      ],
    },

    // ---- settings ------------------------------------------------------------------------------------------
    {
      group: "settings",
      chord: "Right / Left",
      keys: ["ArrowRight", "ArrowLeft"],
      mods: [],
      does: "Move to the next or previous tab, selecting it as it moves",
      where: "this window's tab strip",
      sources: ["public/settings-window.js:222"],
    },
    {
      group: "settings",
      chord: "Home / End",
      keys: ["Home", "End"],
      mods: [],
      does: "The first and the last tab",
      where: "this window's tab strip",
      sources: ["public/settings-window.js:222"],
    },
    {
      group: "settings",
      chord: "Enter / Space",
      keys: ["Enter", "Space"],
      mods: [],
      does: "Select the tab that already has the focus",
      where: "this window's tab strip",
      sources: ["public/settings-window.js:222"],
    },
    {
      group: "settings",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Clear this window's search box. From an empty box the press closes Settings instead",
      where: "the search box in this window's head",
      sources: ["public/settings-window.js:670"],
    },
    {
      group: "settings",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Clear the Skills tab's own search bar",
      where: "the Skills tab's bar, with a query in it",
      sources: ["public/settings-window.js:1038"],
    },
    {
      group: "settings",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Save the number, text or path row under the caret and leave the field",
      where: "every typed row in this window: banner seconds, stream words and lines, reorder, rank window, hot agent list, chart top, tree caps, matrix paths and room, provider profile name, session limit, approval window, scan roots",
      sources: [
        "public/board/banner.js:196",
        "public/charts.js:638",
        "public/settings-display.js:864",
        "public/app.js:8481",
        "public/app.js:8488",
        "public/app.js:9011",
        "public/app.js:9018",
        "public/app.js:9082",
        "public/app.js:9100",
        "public/app.js:9120",
        "public/app.js:9129",
        "public/app.js:9183",
        "public/app.js:9221",
        "public/app.js:9230",
      ],
    },

    // ---- the console ---------------------------------------------------------------------------------------
    {
      group: "console",
      chord: "Enter",
      keys: ["Enter"],
      mods: [],
      does: "Send the reply, or hold it for the next turn while the card offers Queue",
      where: "a card's reply box and the float's own composer",
      sources: ["public/app.js:6534"],
    },
    {
      group: "console",
      chord: "Shift+Enter",
      keys: ["Enter"],
      mods: ["shiftKey"],
      does: "One newline in the reply. It posts nothing, so it lands on the first press",
      where: "a card's reply box and the float's own composer",
      sources: ["public/app.js:6534"],
    },
    {
      group: "console",
      chord: "Ctrl+Enter",
      keys: ["Enter"],
      mods: ["ctrlKey"],
      does: "Steer the live turn, the same press the Steer button makes. One newline instead where the card offers no Steer",
      where: "a card's reply box, while its turn is live",
      sources: ["public/app.js:6534"],
    },
    {
      group: "console",
      chord: "Ctrl+Enter",
      keys: ["Enter"],
      mods: ["ctrlKey"],
      does: "One newline in the box you last typed in, for a caret that a repaint took out of it",
      where: "the page, with the caret outside every box",
      sources: ["public/app.js:6506"],
    },
    {
      group: "console",
      chord: "Up",
      keys: ["ArrowUp"],
      mods: [],
      does: "Walk back through the thread's previous prompts, shell style",
      where: "a reply box, caret at the start of a multi-line reply",
      sources: ["public/app.js:6534"],
    },
    {
      group: "console",
      chord: "Down",
      keys: ["ArrowDown"],
      mods: [],
      does: "Walk forward through them, back to the draft",
      where: "a reply box, caret at its end",
      sources: ["public/app.js:6534"],
    },
    {
      group: "console",
      chord: "Enter / Space",
      keys: ["Enter", "Space"],
      mods: [],
      does: "Fold or unfold a reasoning row",
      where: "the reasoning inside a turn's console",
      sources: ["public/app.js:3143"],
    },
    {
      group: "console",
      chord: "Enter / Space",
      keys: ["Enter", "Space"],
      mods: [],
      does: "Open the tool-usage group, the subagent head, the batch key or a subagent's console row",
      where: "a turn's stream",
      sources: ["public/app.js:6350"],
    },
    {
      group: "console",
      chord: "Ctrl+Z",
      keys: ["z", "Z"],
      mods: ["ctrlKey"],
      does: "Undo a chip write the browser's own undo never saw: a pasted block removed, an attachment dropped",
      where: "a composer that holds a chip",
      sources: ["public/board/chip-paste.js:316"],
    },
    {
      group: "console",
      chord: "Ctrl+Shift+Z / Ctrl+Y",
      keys: ["Z", "y", "Y"],
      mods: ["ctrlKey", "shiftKey"],
      does: "Redo the chip write Ctrl+Z stepped back over",
      where: "a composer that holds a chip",
      sources: ["public/board/chip-paste.js:316"],
    },
    {
      group: "console",
      chord: "Backspace / Delete",
      keys: ["Backspace", "Delete"],
      mods: [],
      does: "Remove the pasted block beside the caret whole - the caret never enters a chip and a chip is never split",
      where: "a composer that holds a chip",
      sources: ["public/board/chip-paste.js:316"],
    },
    {
      group: "console",
      chord: "Ctrl+Backspace / Ctrl+Delete",
      keys: ["Backspace", "Delete"],
      mods: ["ctrlKey"],
      does: "Remove the word the block stands for, when no chip is beside the caret",
      where: "a composer that holds a chip",
      sources: ["public/board/chip-paste.js:316"],
    },
    {
      group: "console",
      chord: "Escape",
      keys: ["Escape"],
      mods: [],
      does: "Fold the pasted blocks a composer holds open",
      where: "a composer that holds a chip",
      sources: ["public/board/chip-paste.js:316"],
    },
  ];

  // The two keydown handlers that bind NO chord: they read the press and write nothing the reader asked for, so a
  // row about them would be a row about an implementation detail. Named here with the reason, which is what makes
  // the pin's reverse direction exact - every other key a handler tests must appear in the table.
  const TEST_ONLY_CHORDS = [
    {
      source: "public/assistant.js:6341",
      tokens: ["Tab", "Enter", "Space"],
      why: "the keyboard-modality probe: it records that the last press came from the keyboard so a repaint keeps the focus ring on the control the caret was in. It binds no chord of its own",
    },
  ];

  // ---- the data, answered ----------------------------------------------------------------------------------
  const rowsOf = (group) => TABLE.filter((row) => row.group === group);
  const chordCount = () => TABLE.length;

  function rowKey(row) {
    return `${row.group}|${row.chord}|${row.where}`;
  }

  // ---- the table, drawn ------------------------------------------------------------------------------------
  // Built with createElement rather than an HTML string: the rows carry the reader's own words (a key name, a
  // sentence) and a string splice is where a stray angle bracket becomes markup. `doc` is passed in so a node test
  // can hand over a stub and answer without a browser.
  function renderSettingsKeys(host, doc = root.document, table = TABLE) {
    if (!host || !doc) return 0;
    while (host.firstChild) host.removeChild(host.firstChild);
    let drawn = 0;
    let uncertified = 0;
    for (const group of GROUPS) {
      const rows = table.filter((row) => row.group === group.key);
      if (!rows.length) continue;
      const section = doc.createElement("section");
      section.className = "keys-group";
      section.setAttribute("data-keys-group", group.key);
      section.setAttribute("aria-labelledby", `keys-group-${group.key}`);
      const head = doc.createElement("div");
      head.className = "keys-group-head";
      const title = doc.createElement("h3");
      title.className = "keys-group-title";
      title.id = `keys-group-${group.key}`;
      title.textContent = group.label;
      const count = doc.createElement("span");
      count.className = "keys-group-count mono";
      count.textContent = `${rows.length} key${rows.length === 1 ? "" : "s"}`;
      head.appendChild(title);
      head.appendChild(count);
      section.appendChild(head);
      const note = doc.createElement("p");
      note.className = "keys-group-note";
      note.textContent = group.note;
      section.appendChild(note);
      for (const row of rows) {
        const line = doc.createElement("div");
        line.className = "settings-row keys-row";
        line.setAttribute("data-keys-row", rowKey(row));
        line.setAttribute("data-chord", row.chord);
        if (row.pending) line.setAttribute("data-keys-pending", "1");
        const chord = doc.createElement("span");
        chord.className = "keys-chord mono";
        chord.textContent = row.chord;
        const says = doc.createElement("span");
        says.className = "keys-says";
        const does = doc.createElement("span");
        does.className = "keys-does";
        does.textContent = row.does;
        const where = doc.createElement("span");
        where.className = "keys-where";
        where.textContent = row.where;
        says.appendChild(does);
        says.appendChild(where);
        line.appendChild(chord);
        line.appendChild(says);
        if (row.pending) {
          const mark = doc.createElement("span");
          mark.className = "keys-pending";
          mark.textContent = PENDING_NOTE;
          says.appendChild(mark);
        }
        // The row that cannot certify says so HERE, on its own line: a reader who trusts one chord trusts it because
        // this chip is absent, never because a heading promised the whole table was fine. It wears the sheet's one
        // chip class for its shape (the tab's read-only sheet belongs to another row, and a mark a reader cannot see
        // is the defect this chip replaces) and carries its own class for a reader or a test that looks for it.
        if (row.uncertified) {
          line.setAttribute("data-keys-uncertified", "1");
          const mark = doc.createElement("span");
          mark.className = "keys-pending keys-uncertified";
          mark.textContent = String(row.uncertified || UNCERTIFIED_NOTE);
          says.appendChild(mark);
          uncertified += 1;
        }
        section.appendChild(line);
        drawn += 1;
      }
      host.appendChild(section);
    }
    host.setAttribute("data-keys-rows", String(drawn));
    // The tally a reader can check against the rows below it: how many lines this table draws, and how many of them
    // could not be certified. It is read off the rows, not restated as a promise.
    host.setAttribute("data-keys-uncertified", String(uncertified));
    host.setAttribute("data-keys-certified", String(drawn - uncertified));
    const count = typeof doc.getElementById === "function" ? doc.getElementById("keys-count") : null;
    if (count) {
      count.textContent =
        `${drawn} chords in ${GROUPS.length} areas` +
        (uncertified ? ` - ${uncertified} described, not certified` : " - every one read from its handler");
    }
    return drawn;
  }

  // ---- the table, searched ---------------------------------------------------------------------------------
  // The window's search walks a panel's DIRECT children (settings-window.js paintSettingsRows), and this tab's rows
  // sit inside a group section: without this painter a query would hide the tab whole, which is the opposite of what
  // a global search promises. The Skills, Permissions and Bundles tabs answer the same problem the same way, each
  // with its own painter; this is the fourth. A row answers on its own words, `where` included; a group whose rows
  // all miss takes its heading and its note with it, so a filtered tab reads as the groups that answered.
  function paintSettingsKeysSearch(query, matched = []) {
    const doc = root.document;
    if (!doc || typeof doc.getElementById !== "function") return 0;
    const host = doc.getElementById(HOST_ID);
    if (!host) return 0;
    const text = String(query || "").trim().toLowerCase();
    let hits = 0;
    // The tab's own chrome - the head row and the line under it - is not an answer to the query: with a filter on it
    // goes with the rows that did not match, the same way another tab's head row hides when its words miss.
    const panel = host.closest(".settings-group") || host.parentElement;
    if (panel && panel.children) {
      for (const child of panel.children) {
        if (child === host || !child.classList) continue;
        child.classList.toggle("search-hidden", Boolean(text));
      }
    }
    for (const section of host.querySelectorAll(".keys-group")) {
      let here = 0;
      for (const row of section.querySelectorAll(".keys-row")) {
        const hit = !text || String(row.textContent || "").toLowerCase().includes(text);
        row.classList.toggle("search-hidden", !hit);
        if (hit) {
          here += 1;
          if (text) matched.push(row);
        }
      }
      for (const head of section.querySelectorAll(".keys-group-head, .keys-group-note")) {
        head.classList.toggle("search-hidden", Boolean(text) && here === 0);
      }
      section.classList.toggle("search-hidden", Boolean(text) && here === 0);
      hits += here;
    }
    return hits;
  }

  // The panel's own boot: fill the host once. Called at load when the page is already parsed, and by the settings
  // window's own init when it finds an empty host (a repaint replaces the panel's body, never this host).
  function initSettingsKeys(doc = root.document) {
    if (!doc || typeof doc.getElementById !== "function") return 0;
    const host = doc.getElementById(HOST_ID);
    if (!host || host.getAttribute("data-keys-rows")) return 0;
    return renderSettingsKeys(host, doc);
  }

  root.wtSettingsKeys = {
    HOST_ID,
    GROUPS,
    TABLE,
    PENDING_NOTE,
    UNCERTIFIED_NOTE,
    TEST_ONLY_CHORDS,
    rowsOf,
    chordCount,
    rowKey,
    renderSettingsKeys,
    paintSettingsKeysSearch,
    initSettingsKeys,
  };

  // The page's own boot: index.html loads this file at the end of the body, so the panel is there. A node import
  // has no document and stops here, which is what lets the test read the table.
  if (root.document && root.document.readyState !== "loading") initSettingsKeys(root.document);
  else if (root.document && typeof root.document.addEventListener === "function") {
    root.document.addEventListener("DOMContentLoaded", () => initSettingsKeys(root.document), { once: true });
  }
})(globalThis);
