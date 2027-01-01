// clarify-history.js - the floating header's Clarify control: every question this panel has asked the reader.
//
// WHAT IT IS. The fourth control in the topbar, after the assistant's entry and the Hot Agent pen and before Human.
// Purple, one glyph, and a popup that lists EVERY clarify question the panel has asked on this board, newest first:
// the ones still unanswered in full colour with their choices, the answered ones greyed with the answer the reader
// actually chose standing out of the row and the question muted behind it, and the ones that went away unanswered
// saying why ("cancelled after 16m"). Each row names the agent, its tree and the assistant that asked.
//
// WHY IT READS A STORE AND NOT THE JOB LIST. `j.question` exists only while a prompt is parked, and `questionDone` is
// one line without the question, its choices or its tree. A popup built from those would forget a question the moment
// it was answered and would be empty after a restart. The list therefore comes from the persisted clarify store
// (lib/clarify-history.js, served by routes/clarify-history.js), which records the ask when it arrives and the answer,
// who and when as it settles. A restart re-reads the file; it never re-derives the history.
//
// WHAT A ROW DOES. One click, two moves plus the landing: the agent that asked is opened (a board row through
// hotOpenPath, an assistant through its own float), the turn that asked is made the current page with
// wtTurnFold.reveal, and the row AND the card take a PURPLE flash (the worktree links' flash row, in the header's
// colour rather than green) while the question box itself is centred and ringed. A question from a previous turn is
// therefore opened as that turn, not merely as that agent.
//
// AN ANSWER IS ONLY WHAT THE STORE RECORDED. A turn on a thread is never evidence about a card, so a later message -
// a queued input delivered after the panel restarted, a re-ask, the reader starting something else - cannot answer one
// and cannot put "answered in a reply" on a row. That sentence is drawn from the record the panel wrote when the
// answer landed as a reply (`via`, and the reply turn it names), and a card that closed unanswered keeps saying so
// however many turns its thread has since grown.
//
// A MISSED ROW ALSO CARRIES THE RE-ASK. A row whose state is `closed` (the card timed out, was cancelled or went away
// with no answer) draws one extra button: one press sends "Can you please re-ask this clarify question if it is still
// valid?" and the question quoted IN FULL - from the STORED record on the server, never from this popup's
// 400-character line - into the SAME thread, and lands the reader on the new turn where the answer will appear. There
// is no second confirm: the press is the decision. The button is not drawn on an answered, replied or still-open row,
// and once the reader has re-asked a question the store's record replaces it with "re-asked 2m ago", so the same item
// cannot be sent twice. The refusals a press can meet (already re-asked, a live run on the thread, a session that is
// gone) come back as the panel's own sentence in the banner.
//
// REACHED BY KEYBOARD, SPACE AND POINTER. The button is a real button; the popup is a listbox whose rows are buttons
// with a roving tabindex, so Up/Down step one row per press, Home/End go to the ends, Enter or Space opens the row
// under the caret, and Escape closes and hands the caret back to the button. A press outside closes it. It scrolls
// inside itself, resizes from its corner handle (and drags by its head), and the size it was left at is remembered in
// localStorage `wtgui.clarify.rect` - the same store and the same shape the deliverables popup uses.
//
// IT CAN ANSWER, NOT ONLY LIST. An open row's choices are buttons, drawn exactly as the turn's card draws them (the
// offered labels, then the no-preference answer last), and a press posts the SAME body through the SAME function the
// turn's own control uses (public/app.js `answerRunQuestion`, built by public/core/clarify-answer-card.js). So a card
// whose turn cannot draw it is still answerable here, and the two surfaces cannot post two different answers for one
// decision. The popup owns the RECEIPT and nothing else: on an answer the row becomes the answered row it will be
// after the next poll, carrying the answer and the time, and the waiting count drops on the same paint; on a refusal
// the panel's own sentence is drawn under the question and the card STAYS answerable, because a refusal is not an
// answer.
//
// THE CAP IS HONEST, AND THE READ IS BOUNDED. 50 rows are drawn, and the footer says "showing 50 of 137" with the
// route's own total; Show all loads the rest. Nothing is ever truncated without the number beside it. The read that
// fills this list asks the route for that same page (`?limit=50`), never for the kept store: the unbounded read was
// 3.5 MB in 2.73 s against 462 KB in 0.44 s for the page, and every open and every 5 s tick paid it before drawing a
// row. Older rows arrive only when the reader presses Show all, the one deliberate load in this popup.
//
// A READ IN FLIGHT IS NOT AN EMPTY STORE. Until a read has COMPLETED and said the store is empty, the popup says it
// is reading and keeps the list it last drew; the empty sentence is never printed over a read that has not landed,
// and a failed read says it failed, keeping the rows it already had, instead of borrowing the empty store's words.
//
// A WARM PAINT THAT IS OLD SAYS SO, AND A COUNTED CARD CAN BE INCLUDED. The open paints from the head the count tick
// already holds (CH_WARM_TTL_MS is how old that paint may be before the list says its age instead of passing it off as
// current), and a card asked while the popup is open is counted in the head as "N new - include": that press inserts
// it where it belongs and holds the reader's scroll position, so seeing one no longer costs a close and a reopen.
//
// THE SEARCH IS THE BOARD'S ONE RULE, NOT A SECOND MATCHER. A box under the head narrows the list through
// public/core/link-search.js (`wtLinkSearch.parseQuery`, the parser the Links and Initiatives popups use): every term
// is a case-insensitive substring, a space means AND, a double quoted phrase stays one term, and an empty query shows
// everything. It reads what the row draws - its question, the thread and turn it came from, its three names, every
// label it offered and the answer chosen (or the reply standing in for one) - and the count beside it is the records
// that MATCHED, never the rows the cap drew. The box is part of the shell that is built once, so the value and the
// caret survive every repaint; only the list under it is rebuilt, and the restore is what a rebuilt popup comes back
// with.
//
// WHAT IT REACHES OUT FOR (by name, at call time): state, conversations, renderConversation, renderJobs,
// assistantSessionFor, hotRowFor, hotOpenPath, keyOf, flashRowMs, esc, apiFetch, showBanner, programmaticScroll and
// wtTurnFold. public/app.js wires the button and calls the functions below; the markup is built here, once.
const clarifyHist = {
  el: null,          // the popup, built once and reused
  open: false,
  loading: false,
  error: "",
  entries: [],       // the store's rows, newest first, untouched by this file
  total: 0,
  kept: 0,
  loaded: false,     // a read has COMPLETED: only this state may print the empty store's sentence
  limit: 0,          // 0 means one page (the render cap); Show all sets it to the store's total and reads the rest
  // THE SEARCH BOX'S WORD. Kept here rather than only in the input so a repaint (a poll, an answer landing, a resize)
  // draws the box back exactly as the reader left it, and so `paintClarifyHistory` can restore the CARET when the node
  // is replaced. The rule itself is public/core/link-search.js: this only holds the text.
  search: "",
  active: 0,         // index into the rows currently drawn
  tick: null,
  seq: 0,            // guards a slow answer landing after a newer one
  pending: 0,        // items still waiting on an answer - the number on the header button
  pendingAt: 0,      // when that number was last read
  pendingTick: null, // the slow count tick, independent of the popup being open
  pendingOnce: null, // the debounced read after a job frame
  // THE CARD LISTS THE CONSOLE DRAWS, from the same derivation the popup lists: `open` is every card the reader
  // can still answer, `unplaced` is a row whose turn is gone, over or asking something else. Both arrive from
  // GET /api/clarify/history (routes/clarify-history.js) and are refreshed on the same tick as the count, so a
  // card the popup lists is a card the console has, keyed by its prompt id. `reasked` is the store's own re-ask
  // records (identity + `reask`), which the console folds a card with: the turn record never learns about a press,
  // so this is the only copy both surfaces can read.
  cards: { open: [], late: [], unplaced: [], reasked: [], at: 0 },
  // THE COUNTED SET, ON SCREEN (queue row 1741). A press on a project header's "N waiting on you" chip opens this
  // popup on EXACTLY the cards that chip counted: `scope` names the project, `scopeRows` is the array the chip read
  // (cards.open, filtered to that project) and `scopeLate` is how many more of that project's cards are no longer
  // waiting (the run ended, or the cap passed). The list draws `scopeRows` and nothing else, so the chip's number and
  // the rows a reader can count in the popup are the same set by construction, not by two servers agreeing.
  scope: "",
  scopeRows: [],
  scopeLate: 0,
  fourDirections: null, // the route's count of cards that offered all four directions in the last week
  folds: new Set(),  // the seqs whose attempts the reader has opened, kept across the 5s repaint
  reasking: new Set(), // the seqs whose re-ask is in flight, so a repaint under the press cannot send twice
  // THE ANSWER'S OWN STATE. `answering` holds the seqs whose answer is on its way from THIS popup, so a repaint
  // cannot put a live button back under a press that already went out; `refusals` holds the panel's sentence per
  // seq, drawn in the row until the reader presses again; `localAnswered` holds the receipt of an answer this popup
  // just landed, keyed by the card's id, so a store read that arrives before the record is written cannot put the
  // live box back in front of the reader.
  answering: new Set(),
  refusals: new Map(),
  localAnswered: new Map(),
  // THE WARM HEAD. The newest page as the LIGHT summary the count tick carries (`/api/clarify/history?cards=1&head=50`,
  // routes/clarify-history.js): one object per question with only the fields a row is drawn from. It is what an open
  // paints from BEFORE any history read, so the popup is never blank while a page is in flight. Refreshed by the same
  // tick that keeps the button's number, whether or not the popup is open.
  warm: { head: [], total: 0, at: 0 },
  // A WARM PAINT THAT IS OLD SAYS SO (queue row 1675). `warm.at` is when the count tick read the head, and the popup
  // opening on it must not pass it off as fresh: past CH_WARM_TTL_MS the paint carries a line naming its age until
  // the page read lands and replaces it. Empty means "painted from a current read", never "we did not look".
  warmNote: "",
  // THE FREEZE. While the popup is open its list accepts no insertion, removal or reordering (public/core/clarify-frozen.js):
  // `frozen` is the held list, `newSince` is how many cards were asked since the open, and a row whose card settled
  // elsewhere wears `sinceOpened`. Closing drops both: the next open re-freezes what the store holds then.
  frozen: null,
  newSince: 0,
};

// The popup's place and size: LAYOUT lengths are written as styles, but every number read back from the page
// (getBoundingClientRect, innerWidth) is a VISUAL length, and Settings > Display's page zoom is the factor between
// them. So the rectangle is kept and clamped in visual px and divided by the zoom only when it is written.
const CH_MIN_W = 380;
const CH_MIN_H = 220;
const CH_MAX_W = 900;
const CH_MAX_H = 820;
const CH_MARGIN = 8;
const CH_GAP = 6;
const CH_SLOP = 3;
const CH_RECT_KEY = "wtgui.clarify.rect";
const CH_POLL_MS = 5000;
// HOW OLD A WARM PAINT MAY BE AND STILL PASS AS CURRENT. The count tick refreshes the warm head every CH_COUNT_MS, so
// a head older than three ticks means the ticks did not happen (a hidden tab, a page whose read kept failing) and the
// popup must say the paint is old instead of letting it read as fresh (queue row 1675).
const CH_WARM_TTL_MS = 12_000;

const chGeo = { rect: null, sized: false, drag: null, resize: null };

const chEsc = (s) =>
  typeof esc === "function"
    ? esc(String(s ?? ""))
    : String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const chCore = () => window.wtClarifyHistory;
// The ONE answer both surfaces share: the body a choice posts, the choices drawn beside it, the verdict a refusal
// is, and the receipt a row shows. public/core/clarify-answer-card.js owns it; this file only draws with it.
const chAnswer = () => window.wtClarifyAnswerCard;
// The freeze arithmetic: a list that accepts no insert, remove or reorder, counts what arrived and tags what
// resolved. public/core/clarify-frozen.js owns it and this file only holds its state.
const chFrozen = () => window.wtClarifyFrozen;
// HOW OLD A WARM PAINT IS, in the popup's own words: seconds under a minute, minutes under an hour, hours past it.
function chAgeText(ms) {
  const sec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  return `${Math.round(min / 60)}h`;
}

// ---- the popup: one panel, built once --------------------------------------------------------------------------
function clarifyHistoryPopEl() {
  if (clarifyHist.el && clarifyHist.el.isConnected) return clarifyHist.el;
  const pop = document.createElement("div");
  pop.id = "clarify-pop";
  pop.className = "ch-pop";
  pop.hidden = true;
  pop.tabIndex = -1;
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "clarify history - every question this panel has asked you, newest first");
  pop.innerHTML = `
    <div class="ch-head" id="ch-head">
      <span class="ch-dot" aria-hidden="true">?</span>
      <span class="ch-title">Clarify</span>
      <span class="ch-count mono" id="ch-count"></span>
      <button type="button" class="ch-more" id="ch-new" data-ch-new hidden title=""></button>
      <button id="ch-close" class="ch-close" type="button" title="close (Esc)" aria-label="close the clarify history">✕</button>
    </div>
    <div class="ch-shapes mono" id="ch-shapes" hidden></div>
    <div class="ch-searchrow" id="ch-searchrow">
      <input type="search" class="ch-search" id="ch-search" data-ch-search value="" spellcheck="false" autocomplete="off" placeholder="search question, thread or row, the choices or the answer" aria-label="search the clarify history - every word has to be there, and double quotes keep a phrase together" title="a case-insensitive search over each row's question, the thread or turn it came from, its choices and the answer chosen: a space means every word has to be there, and double quotes keep a phrase together">
      <button type="button" class="ch-searchclear" data-ch-searchclear disabled title="clear the search - Escape in the box does the same" aria-label="clear the clarify search">✕</button>
      <span class="ch-searchcount mono" data-ch-searchcount></span>
    </div>
    <div class="ch-list" id="ch-list" role="list" aria-label="clarify questions, newest first"></div>
    <div class="ch-foot" id="ch-foot">
      <span class="ch-foot-text mono" id="ch-foot-text"></span>
      <button id="ch-more" class="ch-more" type="button" hidden>show all</button>
    </div>
    <div class="ch-resize" id="ch-resize" title="drag to resize the list" aria-hidden="true"></div>
  `;
  document.body.append(pop);
  clarifyHist.el = pop;

  pop.addEventListener("pointerdown", (e) => {
    if (e.target.closest?.("#ch-resize")) return chGestureStart(e, "resize");
    const head = e.target.closest?.(".ch-head");
    if (!head || e.target.closest?.("button, input, select, textarea, label, a")) return;
    chGestureStart(e, "drag");
  });
  window.addEventListener("pointermove", chGestureMove);
  window.addEventListener("pointerup", chGestureEnd);
  window.addEventListener("pointercancel", chGestureEnd);

  pop.addEventListener("click", (e) => {
    const t = e.target;
    if (t.closest?.("#ch-close")) return clarifyHistoryClose({ focus: true });
    if (t.closest?.("#ch-more")) return clarifyHistoryShowAll();
    // THE INCLUDE PRESS (queue row 1675): the arrived cards join the list where they belong, and the reader's scroll
    // position is held across the repaint. It comes before the row branch for the same reason every other control in
    // the shell does - a press on a control is not a press on the row under it.
    if (t.closest?.("#ch-new")) {
      e.preventDefault();
      return clarifyHistoryIncludeNew();
    }
    // CLEARING THE SEARCH IS A PRESS OF ITS OWN. The x lives in the search row, never inside a row, but it is answered
    // here before the row branch so a press on it can never also open the row under it.
    if (t.closest?.("[data-ch-searchclear]")) {
      e.preventDefault();
      return clarifyHistorySearchClear();
    }
    // THE PROJECT SCOPE'S OWN WAY OUT (queue row 1741). A list opened from a header chip draws exactly the cards that
    // chip counted; this press puts the whole history back, with the same clear the search box's x makes.
    if (t.closest?.("[data-ch-scopeclear]")) {
      e.preventDefault();
      return clarifyHistorySearchClear({ focus: false });
    }
    // A CHOICE IS AN ANSWER. It comes before the row's press: the button sits INSIDE the row, and a press on it must
    // answer the card, not merely open the turn the row is about.
    const pick = t.closest?.(".ch-choice[data-chanswer]");
    if (pick) {
      e.preventDefault();
      if (!pick.disabled) void clarifyHistoryAnswer(Number(pick.dataset.chanswer), pick.dataset.chvalue);
      return;
    }
    // The RE-ASK press is a press of its own, and it comes before the row's: the button sits INSIDE the row, and a
    // press on it must send the message, not merely open the turn the row is about.
    const ra = t.closest?.(".ch-reask");
    if (ra) {
      e.preventDefault();
      if (!ra.disabled) void clarifyHistoryReask(Number(ra.dataset.seq), ra);
      return;
    }
    // The fold inside a row comes first: pressing "2 attempts" must not also open the question's turn.
    const fold = t.closest?.(".ch-attempt-toggle");
    if (fold) {
      const row = fold.closest?.(".ch-row");
      const seq = Number(row?.dataset.seq) || 0;
      const listEl = fold.parentElement?.querySelector?.(".ch-attempt-list");
      if (listEl) {
        const opening = listEl.hidden;
        listEl.hidden = !opening;
        fold.setAttribute("aria-expanded", opening ? "true" : "false");
        fold.classList.toggle("is-open", opening);
        // Recorded in the model so the next repaint draws it open rather than shutting it under the reader.
        if (opening) clarifyHist.folds.add(seq);
        else clarifyHist.folds.delete(seq);
      }
      return;
    }
    // A LINK IN THE ROW IS A PRESS OF ITS OWN, and it comes before the row's press. The question (and the answer
    // under it) are drawn through the board's one linkifier, so a URL is a real anchor and a path is the panel's
    // file door; the page's own document handler answers both (POST /api/open-url, POST /api/open-file). This press
    // is LEFT ALONE here - no preventDefault, no stopPropagation - so it reaches that handler, and it never falls
    // through to the row and opens the turn underneath the link the reader aimed at.
    if (t.closest?.("a[data-open-url], a[data-open-file], .ch-q a, .ch-answer a")) return;
    const row = t.closest?.(".ch-row");
    if (row) return clarifyHistoryOpenItem(Number(row.dataset.seq));
  });

  // THE SEARCH FILTERS AS THE READER TYPES, and the box is NOT rebuilt: it is part of this shell, which is built once,
  // and the paint writes the list under it. So the node holding the caret survives every poll, and the value is written
  // back from `clarifyHist.search` only when the MODEL moved (a clear, or a popup rebuilt from scratch) - never on a
  // keystroke, where the box is already what the reader sees.
  pop.addEventListener("input", (e) => {
    const box = e.target?.closest?.("[data-ch-search]");
    if (!box) return;
    clarifyHist.search = String(box.value ?? "");
    // A QUERY IS ABOUT THE WHOLE HISTORY. The list may be showing one project's counted cards (the header chip's
    // press); the moment the reader types, that scope is dropped and the words search the store, so a narrowed list is
    // never a project's list narrowed twice with nothing saying so.
    clarifyHist.scope = "";
    clarifyHist.scopeRows = [];
    clarifyHist.scopeLate = 0;
    // A new query DRAWS one page again, never the whole list a previous Show all left standing; the rows already read
    // are still held, so pressing the cap again redraws them without a second request.
    clarifyHist.limit = 0;
    paintClarifyHistory();
  });

  pop.addEventListener("keydown", clarifyHistoryKeydown);
  return pop;
}

// ---- the rows ---------------------------------------------------------------------------------------------------
// One row per QUESTION (not per ask): the server hands the popup items whose attempts are already collapsed, so a
// question asked twice cannot arrive as one ANSWERED row and one "closed unanswered" row that contradict each other.
// The state decides the whole shape: an open row is loud (a purple marker, the question at full weight, its choices as
// chips), an answered row is quiet except for the answer itself (the question greys out behind it), a replied row says
// so in the answer's own place with the way to the turn, and a closed row carries its reason instead of an answer, in
// the warning colour, never the answered grey.
//
// A row is a DIV with role="listitem", not a button: an item with several attempts has a fold inside it, and a button
// inside a button is not HTML. The popup's own keydown opens the row under the caret, so a keyboard reader keeps the
// same Enter and Space that a button gave them.
//
// NOT role="option" ANY MORE (row 1705). An option may not contain buttons, and every open card is a list of them, so
// the list is role="list" and a row is a listitem: the legal structure for what is drawn. The roving focus the old
// option role implied is the popup's own keydown (arrow keys, Home/End), unchanged.
//
// THE CARD THE READER CHOSE (row 1705, docs/reports/clarify-panel/index.html section 2b at 705ebb6f): a state band and
// a heading on top, then the question, the choices and one line of metadata. Design 1's body under design 2's header.
// The band carries the state as a WORD, the queue row and the age; the heading is the record's own `agent` string, the
// question it was asked in; the age is not repeated in the footer, which keeps only the tree and the assistant.
function chRowShell(entry, index, cls, body) {
  const C = chCore();
  const active = index === clarifyHist.active;
  const question = C.questionLine(entry) || "(the question was not recorded)";
  // A ROW THAT SETTLED SOMEWHERE ELSE KEEPS ITS PLACE AND SAYS SO. While the list is frozen nothing moves, so a card
  // answered, cancelled or timed out on its own turn is tagged here instead of leaving the list under the reader. The
  // tag is written onto the row by public/core/clarify-frozen.js, so this only draws it.
  const tag = String(entry?.sinceOpened || "");
  return `
    <div class="ch-row ${cls}${active ? " is-active" : ""} ch-card" data-seq="${Number(entry.seq) || 0}" role="listitem" tabindex="-1" aria-label="${chEsc(question)}" title="${chEsc(question)}">
      ${body}
      ${tag ? `<span class="ch-when mono" data-ch-since>${chEsc(tag)}</span>` : ""}
      ${chAttemptsHtml(entry)}
    </div>`;
}

// THE BAND. The card's first line answers "what state is this, which row, and how old" in that order, in the popup's
// mono face. The state is a WORD here, not only the 3px border colour the row used to carry: an answered row and a
// cancelled one are told apart by reading, not by knowing what amber means. The row number is the queue row the asking
// turn was working on, captured at ask time on the record's own `context.tasks[0].id` (lib/clarify-answer.js
// `resumeContextFor`); a question asked outside a row simply has no number and the segment is absent rather than empty.
function chStateWord(state) {
  if (state === "answered") return { word: "answered", cls: "ch-mark-answered", why: "the reader chose one of this card's choices" };
  if (state === "replied") return { word: "replied", cls: "ch-mark-replied", why: "the answer landed as a reply on the asking thread" };
  if (state === "closed") return { word: "closed", cls: "ch-mark-closed", why: "the question went away with no answer - the reason is under it" };
  if (state === "expired") return { word: "expired", cls: "ch-mark-closed", why: "the card's own cap passed with no answer - the window it stated when it was asked has run out, so it is not waiting on anybody" };
  if (state === "late") return { word: "late", cls: "ch-mark-late", why: "the turn that asked has ended, and an answer still continues it" };
  return { word: "unanswered", cls: "ch-mark-open", why: "the card is still parked on its turn and can be answered from here" };
}

function chBandHtml(entry, state) {
  const C = chCore();
  const age = C.ageText(entry);
  const tasks = entry?.context && Array.isArray(entry.context.tasks) ? entry.context.tasks : [];
  const id = Number(tasks[0]?.id) || 0;
  const said = chStateWord(state);
  // The pill keeps the sheet's own five state faces (`ch-mark-*`), which is why the band adds no colour of its own: the
  // same word, in the same ink, moved to the top of the card where a scanning reader meets it first.
  const bits = [`<span class="ch-mark ${said.cls} ch-state" title="${chEsc(said.why)}">${said.word}</span>`];
  if (id > 0) bits.push(`<span class="ch-rowno" title="the queue row the asking turn was working on">row ${id}</span>`);
  const sep = `<span class="ch-sep" aria-hidden="true"> · </span>`;
  // The age keeps its dot INSIDE its own span: the span is pushed to the right edge by its own margin, and a
  // separator left in the flow behind it would strand a dot in the middle of an empty line.
  const ageBit = age ? `<span class="ch-age" title="how long ago this question was asked">${sep}${chEsc(age)}</span>` : "";
  return `<div class="ch-band mono">${bits.join(sep)}${ageBit}</div>`;
}

// THE HEADING: what is being asked, in the reader's own words - the record's `agent` string, which is the task the
// asking turn was on (and the string the footer used to wrap onto a second line). It is an H3 on purpose: it is this
// card's heading for a screen reader, it can be jumped between by heading, and it is NOT a tab stop - the band and the
// heading add no key to the card, which is why the chosen design still walks six stops.
function chHeadingHtml(entry) {
  const C = chCore();
  const names = C.namesOf(entry);
  return `<h3 class="ch-heading" title="${chEsc(names.agent)}">${chEsc(names.agent)}</h3>`;
}

// ONE LINE OF METADATA. The tree and the assistant, joined by the same separator the band uses; the age is in the
// band, and the agent is the heading, so neither is said twice. The project is printed only when it is not the tree's
// own name - on most rows they are the same string, and printing both would be one fact twice on the line whose whole
// point is that it is one line. The full agent string stays in the tooltip for a heading the card had to clip.
function chMetaHtml(entry) {
  const C = chCore();
  const names = C.namesOf(entry);
  const project = String(entry?.project || "").trim();
  const tree = String(names.tree || "").trim();
  const bits = [];
  if (project && project !== tree) bits.push(`<span class="ch-project" title="the project it asked from">${chEsc(project)}</span>`);
  bits.push(`<span class="ch-tree" title="the tree it asked from">${chEsc(tree)}</span>`);
  bits.push(`<span class="ch-assistant" title="the assistant that asked">${chEsc(names.assistant)}</span>`);
  return `<span class="ch-meta mono ch-one-line" title="${chEsc([names.agent, tree, names.assistant].filter(Boolean).join(" - "))}">${bits.join(`<span class="ch-sep" aria-hidden="true"> · </span>`)}</span>`;
}

// A PATH IN A QUESTION IS A CHIP, NEVER PROSE. The record already carries the file as `links[] = {label, kind,
// target}` - the label the turn's own card draws - and the popup used to re-derive the path out of the sentence and
// linkify it, so a 146-character target was the loudest ink on the card and broke across two lines mid-token. This
// splits the question at that target and draws the LABEL inline as a chip whose tooltip is the target: the sentence
// still reads as written, the path is one short box on one line, and a press still reaches the panel's own file door
// (`data-open-file`, the same anchor public/core/dom-format.js `fileAnchor` makes, so lib/open-url.js resolves it in
// the reader's browser). A record whose question does not contain its link target - or a question with no link at all -
// keeps today's drawing: the linkifier's anchor, which is a link with the target in its tooltip, never dead text.
function chLinkFor(entry, question) {
  const links = Array.isArray(entry?.links) ? entry.links : [];
  for (const link of links) {
    const target = String(link?.target || "");
    // A URL is already a legible link as itself, and the reader may well want to read it: only a FILE is chipped.
    if (!target || String(link?.kind || "") === "url") continue;
    if (question.includes(target)) return link;
  }
  return null;
}

function chFileName(target) {
  const parts = String(target || "").split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(target || "");
}

function chChipHtml(link, base) {
  const target = String(link?.target || "");
  const label = String(link?.label || "").trim() || chFileName(target);
  const absolute = /^[A-Za-z]:\//.test(target) || target.startsWith("/");
  const root = absolute ? "" : String(base || "").trim();
  // The same rule the linkifier keeps: a relative target with no tree is not a link, so the chip carries the label and
  // the target in its tooltip and says why in the tooltip instead of offering a press that answers "no such file".
  if (!absolute && !root) {
    return `<span class="ch-chip is-relative" data-ch-stop="0" title="${chEsc(`${target} - a relative path, and this record carries no tree to resolve it against`)}">${chEsc(label)}</span>`;
  }
  return `<a class="out-file ch-chip" href="#" data-ch-stop="0" data-open-file="${chEsc(target)}"${root ? ` data-open-file-base="${chEsc(root)}"` : ""} title="${chEsc(`open ${target} in your browser`)}">${chEsc(label)}</a>`;
}

function chQuestionHtml(entry, base) {
  const C = chCore();
  const question = C.questionLine(entry) || "(the question was not recorded)";
  const link = chLinkFor(entry, question);
  if (!link) return chLinked(question, base);
  const target = String(link.target);
  const at = question.indexOf(target);
  if (at < 0) return chLinked(question, base);
  // The two halves are linkified separately: no pass ever sees the anchor just written, so a path inside the chip's own
  // attributes can never be linked again.
  const before = question.slice(0, at);
  const after = question.slice(at + target.length);
  return `${chLinked(before, base)}${chChipHtml(link, base)}${chLinked(after, base)}`;
}

// A QUESTION'S LINKS ARE THE PANEL'S LINKS. Every other surface draws agent text through the board's one linkifier
// (public/core/dom-format.js): an https URL becomes an anchor with target=_blank and rel=noopener, and a local path
// becomes the panel's own file door (class out-file, data-open-file, POST /api/open-file). A clarify question is
// exactly that kind of text - a worker parks the reader on a report or a build page - so the popup draws it the same
// way instead of escaping it into dead characters the reader has to copy out by hand.
//
// THE BASE IS THE ASKING TURN'S TREE (Core.baseOf, from the record's own `base` or `treePath`): that is what makes a
// relative path resolve where it was written, and it is the same base the turn's card drew the question with.
//
// `typeof` rather than a direct call: the row builder is cut out of this file and run under node in the unit tests,
// where the linkifier is not in scope, and the popup must still draw its questions there. In the page the linkifier is
// loaded before this file (public/index.html), so it always answers.
function chLinked(text, base) {
  const linkify = typeof linkifyCardParts === "function" ? linkifyCardParts : null;
  return linkify ? linkify(String(text ?? ""), { base }).html : chEsc(text);
}

// The fold: every time this question was asked, with its OWN timestamp and how that ask settled. Collapsed by default,
// because the row already says what the reader needs; a reader who wonders "did it ask me twice?" gets the answer in
// one press without a second row appearing that reads like a question they never saw.
function chAttemptsHtml(entry) {
  const C = chCore();
  const attempts = Array.isArray(entry?.attempts) ? entry.attempts : [];
  if (attempts.length < 2) return "";
  const lines = attempts
    .map((a, i) => `<span class="ch-attempt${i === 0 ? " is-newest" : ""}">${chEsc(C.attemptLine(a))}</span>`)
    .join("");
  // The fold's own state lives in `clarifyHist.folds`, not in the DOM: the list is rebuilt on every poll (5s) and on
  // every frame, and a DOM-only fold would snap shut under the reader's eyes while they were reading it.
  const open = clarifyHist.folds.has(Number(entry.seq) || 0);
  const asked = attempts.length;
  return `
    <span class="ch-attempts">
      <span class="ch-attempt-toggle mono${open ? " is-open" : ""}" role="button" tabindex="-1" aria-expanded="${open ? "true" : "false"}" title="show every time this question was asked">${asked} attempts <span class="ch-attempt-caret" aria-hidden="true">▸</span></span>
      <span class="ch-attempt-list mono"${open ? "" : " hidden"}>${lines}</span>
    </span>`;
}

// THE CHOICES ARE PRESSES, DRAWN AS COMPACT ROWS (row 1705). The turn's card draws each offered label as a button, and
// this draws the same VALUES in the same order, with the no-preference answer LAST - both surfaces read `choices` from
// public/core/clarify-answer-card.js, so a value one offers the other offers too. A card that offers no choices has
// nothing to press: the reader answers that one in words on its turn, and the popup says so rather than drawing an
// empty row.
//
// THREE THINGS CHANGED FROM THE CHIP LIST, and each is one of the faults the reader named:
//   - THE RECOMMENDATION IS A BADGE, not a "(Recommended)" suffix inside the sentence. The label is stripped with the
//     same expression the turn's card uses (public/turn-question.js RECOMMENDED_RE), and the badge leads the row. The
//     suffix stays in `data-chvalue`, because that is the value the run offered and the one the route must record -
//     the drawing changed, never the answer.
//   - EVERY CHOICE IS THE SAME FULL-WIDTH ROW. The old chips wrapped to whatever width their text needed, so four
//     directions read as four different-sized blocks and the eye had no column to scan.
//   - THE NO-PREFERENCE ANSWER SHARES THAT SHAPE (dashed, dimmer). It is a real answer value
//     (public/core/clarify-choice.js), not a lesser one, so it is the same box in the same column - only its border and
//     ink say it is not one of the proposed directions.
function chChoicesHtml(entry) {
  const A = chAnswer();
  const values = A && typeof A.choices === "function" ? A.choices(entry) : [];
  if (!values.length) return `<span class="ch-choices is-open-answer"><span class="ch-choice is-free">a written answer</span></span>`;
  const seq = Number(entry.seq) || 0;
  const busy = clarifyHist.answering.has(seq);
  // The run marks its best choice by suffixing the label; a record may also carry the index the four-direction rule
  // measured (`shape.recommendedIndex`), so either fact earns the badge and the two can never disagree about nothing.
  const recommended = /^(.*?)\s*\(Recommended\)$/;
  const shape = entry && typeof entry.shape === "object" && entry.shape ? entry.shape : null;
  const recAt = Number(shape?.recommendedIndex);
  const one = (v, i) => {
    const any = Boolean(A && typeof A.isNoPreference === "function" && A.isNoPreference(v));
    const marked = recommended.exec(String(v));
    const label = marked ? marked[1] : String(v);
    const rec = Boolean(marked) || (Number.isFinite(recAt) && recAt === i && !any);
    const why = any
      ? "answer without choosing either direction - the run is told the answer carries no preference, and it is not a denial"
      : rec
        ? "send this answer from here - it is the choice this card recommends, and the same route the turn's own card uses"
        : "send this answer from here - the same route the turn's own card uses, so the card is answered even when its turn cannot draw it";
    return `<button type="button" class="ch-choice ch-opt${any ? " is-any" : ""}${rec ? " is-rec" : ""}" data-chanswer="${seq}" data-ch-stop="${i + 1}" data-chvalue="${chEsc(v)}"${busy ? " disabled" : ""} title="${chEsc(why)}">${rec ? `<span class="ch-badge mono" aria-hidden="true">recommended</span>` : ""}${chEsc(label)}</button>`;
  };
  return `<span class="ch-choices is-rows${busy ? " is-sending" : ""}">${values.map(one).join("")}</span>`;
}

// The press's own line, under the choices: what is happening, or why nothing happened. A REFUSAL NEVER TAKES THE
// CARD AWAY - the question is still waiting, so the buttons stay and the panel's sentence sits under them.
function chAnswerNote(entry) {
  const seq = Number(entry.seq) || 0;
  if (clarifyHist.answering.has(seq)) return `<span class="ch-sending mono" role="status">sending your answer, one moment...</span>`;
  const refused = clarifyHist.refusals.get(seq);
  return refused
    ? `<span class="ch-refusal mono" role="alert" title="the panel refused this answer, so the card is still waiting">${chEsc(refused)}</span>`
    : "";
}

// THE RE-ASK CONTROL, on a missed row and on a LATE one. A record of the reader's own re-ask replaces the button, so
// the one-send rule is drawn rather than merely enforced by the route. A QUEUED record (the press was taken while the
// thread was turning) says so and names the run it is waiting behind, because that is the whole question the reader
// has: what is it waiting for, and what will happen when that ends.
function chReaskHtml(entry) {
  const C = chCore();
  const reask = entry.reask && typeof entry.reask === "object" ? entry.reask : null;
  const busy = clarifyHist.reasking.has(Number(entry.seq) || 0);
  if (reask && reask.queued === true) {
    const running = (Array.isArray(reask.running) ? reask.running : []).map((r) => `${r?.id || ""}${r?.status ? ` ${r.status}` : ""}`).filter(Boolean).join(", ");
    const subject = running ? (reask.where === "tree" ? `the worktree's run ${running}` : `turn ${running}`) : "the running turn";
    return `<span class="ch-reask-note mono" title="the re-ask is held in the thread's reply queue: it is sent as the next turn the moment the running one ends, and a second press queues nothing">↻ queued - sends when ${chEsc(subject)} ends</span>`;
  }
  return reask
    ? `<span class="ch-reask-note mono" title="the panel sent one re-ask of this question into the thread that asked it; a second press sends nothing">↻ re-asked${reask.at ? ` ${chEsc(C.ageText({ askedAt: reask.at }))}` : ""}${reask.jobId ? ` · turn ${chEsc(reask.jobId)}` : ""}</span>`
    : `<button type="button" class="ch-reask" data-seq="${Number(entry.seq) || 0}"${busy ? " disabled" : ""} title="ask this question again, in the thread that asked it - one press sends the full question and its choices, no second confirm">${busy ? "sending…" : "↻ Re-ask this question"}</button>`;
}

function clarifyHistoryRowHtml(entry, index) {
  const C = chCore();
  const state = C.stateOf(entry);
  // The asking turn's tree, for every relative path in the record. Read once here and handed to each line that is
  // drawn through the linkifier, so the question, the answer and a reply cannot resolve against two different trees.
  const base = typeof C.baseOf === "function" ? C.baseOf(entry) : "";
  // THE CARD'S FIVE BANDS, in the order the reader asks them: what is this about (the heading), what is being asked
  // (the question, its file a chip), what can I do (the choices), and one line of who asked from where. The band on
  // top says what state the card is in, as a word. A row the read resolved as LATE is state "open" on the record (the
  // card is still answerable) and says so in the band, because "unanswered" alone would hide that the turn has ended.
  const band = entry.late && state === "open" ? "late" : state;
  const capBand =
    state === "closed" && /^(expired|timed out)$/i.test(String(entry.closedWhy || "").trim()) ? "expired" : "";
  const head = `${chBandHtml(entry, capBand || band)}${chHeadingHtml(entry)}`;
  const foot = chMetaHtml(entry);
  if (state === "answered") {
    const answer = C.answerText(entry) || "(no answer recorded)";
    // The record's `by` is an id ("reader") or a name the panel wrote, so the row says it as a sentence: the reader's
    // own answer reads "answered by the reader", never "answered by reader".
    const who = String(entry.answeredBy || "").trim();
    const how = entry.via === "reply" ? "answered in a reply" : `answered by ${chEsc(who && who !== "reader" ? who : "the reader")}`;
    // THE RECEIPT'S TIME. An answered card says WHEN the answer landed, in the reader's own clock, because the
    // press may have been seconds ago (a press from this popup) or hours ago (a row read back from the store).
    const A = chAnswer();
    const clock = entry.answeredAt && A && typeof A.clockText === "function" ? A.clockText(entry.answeredAt) : "";
    const when = clock ? ` · ${chEsc(clock)}` : entry.answeredAt ? ` · ${chEsc(C.ageText({ askedAt: entry.answeredAt }))}` : "";
    return chRowShell(
      entry,
      index,
      "is-answered",
      `
        ${head}
        <span class="ch-answer">${chLinked(answer, base)}</span>
        <span class="ch-q is-muted">${chQuestionHtml(entry, base)}</span>
        <span class="ch-when mono">${how}${when}</span>
        ${foot}`,
    );
  }
  if (state === "replied") {
    // THE STORE RECORDED THE REPLY TURN THE ANSWER LANDED ON (`reply`, written by Assistant.noteAnswerByReply), and the
    // card's own box never saw it. Saying "closed unanswered" here is the lie the whole collapse exists to stop, so the
    // row says what happened and the press lands on that recorded turn. Nothing is inferred: a later turn on the thread
    // that no record names - a queued message delivered after a restart, a new question about another row - is not an
    // answer and never puts this row here.
    const said = C.replyText(entry) || "(the reader's reply is in the turn)";
    const when = entry.reply?.at ? C.ageText({ askedAt: entry.reply.at }) : "";
    return chRowShell(
      entry,
      index,
      "is-replied",
      `
        ${head}
        <span class="ch-answer">${chLinked(said, base)}</span>
        <span class="ch-q is-muted">${chQuestionHtml(entry, base)}</span>
        <span class="ch-when mono">the reader replied${when ? ` ${chEsc(when)}` : ""} · <span class="ch-live">open the turn →</span></span>
        ${foot}`,
    );
  }
  if (state === "closed") {
    // A MISSED question is the one row that may be asked again, and the record decides which half it draws: NO button
    // once the reader has re-asked it (the store's one-send record), so the double press cannot even be offered. The
    // reason and how long it waited are the row's own line under the question - the band says the state in a word, and
    // the sentence says why.
    return chRowShell(
      entry,
      index,
      "is-closed",
      `
        ${head}
        <span class="ch-q">${chQuestionHtml(entry, base)}</span>
        <span class="ch-when mono">${chEsc(C.closedLine(entry))}</span>
        ${chReaskHtml(entry)}
        ${foot}`,
    );
  }
  if (entry.late) {
    // ITS TURN ENDED AND THE CARD IS STILL ANSWERABLE. The answer cannot resume a run that is over, so the panel
    // delivers it as a REPLY on the asking thread, carrying the digest the card captured at ask time. The row says
    // both facts: why the wait stopped (the amber reason, in the row's own line) and that a press continues the
    // thread. The choices are the same presses a live card draws; the re-ask stays beside them for a reader who would
    // rather the agent asked again than carry an answer to work that has moved on.
    const why = C.closedLine(entry);
    // THE REASON IS SAID ONCE. `closedLine` counts the wait from the ask, so an ended turn's own record reads "the
    // turn ended after 3m" - which is the sentence above, said twice. The line appends the reason only when it names
    // something the sentence has not: a timed-out or cancelled card keeps its own words, as it always did.
    const ended = /^the turn ended$/i.test(String(entry.closedWhy || "").trim());
    return chRowShell(
      entry,
      index,
      "is-late",
      `
        ${head}
        <span class="ch-q">${chQuestionHtml(entry, base)}</span>
        <span class="ch-when mono">its turn ended - an answer continues it${why && !ended ? ` · ${chEsc(why)}` : ""}</span>
        ${chChoicesHtml(entry)}
        ${chAnswerNote(entry)}
        ${chReaskHtml(entry)}
        ${foot}`,
    );
  }
  const choices = chChoicesHtml(entry);
  return chRowShell(
    entry,
    index,
    "is-open",
    `
      ${head}
      <span class="ch-q">${chQuestionHtml(entry, base)}</span>
      ${choices}
      ${chAnswerNote(entry)}
      ${foot}`,
  );
}

// Repaint the list from `clarifyHist.entries`, drawing at most the current cap and saying the honest total. Focus is
// put back on the row the reader was standing on (by seq), so a poll landing under their hands never moves the caret.
function paintClarifyHistory() {
  const pop = clarifyHistoryPopEl();
  const C = chCore();
  const list = pop.querySelector("#ch-list");
  const foot = pop.querySelector("#ch-foot-text");
  const more = pop.querySelector("#ch-more");
  const count = pop.querySelector("#ch-count");
  if (!C) return;
  // THE QUERY NARROWS THE SET BEFORE THE CAP. `rows` is every item the route sent, `matching` is what the reader's
  // words keep, and the cap applies to THAT: the footer's "showing N of M" counts the narrowed list, and the number
  // beside the box counts the records that matched rather than the rows the cap chose to draw. The store's own total
  // stays on the head's count, so a query can never pass off the narrowed list as all that exists.
  // THE PROJECT SCOPE DRAWS THE COUNTED ARRAY (queue row 1741). While `scope` holds a project, the list is
  // `scopeRows` - the very cards the header chip counted - and the store's own total is not what this list is: a
  // footer reading "showing 3 of 137" under a chip that said 3 would be the disagreement this exists to end.
  const scope = String(clarifyHist.scope || "").trim();
  const scoped = Boolean(scope);
  const rows = scoped ? clarifyHist.scopeRows : clarifyHist.entries;
  const store = scoped ? clarifyHist.scopeRows.length : clarifyHist.total || rows.length;
  // A READ THAT HAS NOT LANDED IS NOT AN EMPTY STORE. `reading` is true until a read COMPLETES, and only a completed
  // read with nothing in it may print the empty store's sentence: the panel's badge can say one question is waiting
  // while this popup is still reading, and "no question was ever asked" under that badge is a lie.
  const failed = Boolean(clarifyHist.error);
  const reading = !store && (clarifyHist.loading || !clarifyHist.loaded);
  // A WARM PAINT THAT IS OLD SAYS SO (queue row 1675). The open paints from the head the count tick already holds, and
  // that head has an AGE: past CH_WARM_TTL_MS the paint is named as old until the page read lands, so the popup never
  // presents a read from a minute ago as the store's current answer.
  const warmNote = String(clarifyHist.warmNote || "");
  const warmLine = warmNote ? `<div class="ch-none" data-ch-warm>${chEsc(warmNote)}</div>` : "";
  const query = String(clarifyHist.search ?? "");
  const narrowed = Boolean(query.trim());
  const matching = C.filterEntries(rows, query);
  const cap = C.capOf(matching, clarifyHist.limit || C.RENDER_CAP);
  const held = narrowed ? matching.length : store;
  if (clarifyHist.active >= cap.rows.length) clarifyHist.active = Math.max(0, cap.rows.length - 1);
  const focused = document.activeElement?.closest?.(".ch-row");
  const keep = focused ? Number(focused.dataset.seq) : Number(cap.rows[clarifyHist.active]?.seq || 0);
  // WHICH CONTROL THE READER WAS STANDING ON, not merely which row: the card's stops are marked `data-ch-stop`, so a
  // poll that lands under a keyboard reader's hands puts the caret back on the chip or the choice they were on instead
  // of on the row around it. A row focus restores to the row, as before.
  const keepStop = focused ? String(document.activeElement?.dataset?.chStop ?? "") : "";
  const retry = `<button type="button" class="ch-retry" id="ch-retry">try again</button>`;
  // A FAILED READ SAYS SO. When rows were already drawn they stay under the sentence: a read that did not answer is
  // no reason to take the reader's list away, and it is certainly no reason to print the empty store's sentence.
  const failedLine = failed ? `<div class="ch-none is-error">${chEsc(clarifyHist.error)} ${retry}</div>` : "";
  // THE STORE HOLDS ROWS THIS POPUP HAS NOT READ. Said in the footer and in the no-match sentence, so a search that
  // finds nothing in the page cannot pass itself off as a search of everything.
  const unread = store > rows.length;
  // THE SCOPE'S OWN SENTENCES (queue row 1741). A list that was opened to show a project's counted cards says so in one
  // line - the number it prints IS the number the chip printed, and the press on it puts the whole history back. A
  // project with nothing waiting says exactly that, instead of borrowing the empty store's sentence ("no question has
  // ever been asked"), which would be false on a panel with 137 rows behind it.
  const scopeLine = scoped
    ? `<div class="ch-none" data-ch-scope="${chEsc(scope)}">${chEsc(scope)}: ${store} card${store === 1 ? "" : "s"} waiting on you - exactly the set the header's chip counted${clarifyHist.scopeLate ? ` · ${clarifyHist.scopeLate} more for this project ${clarifyHist.scopeLate === 1 ? "is" : "are"} no longer waiting (the run ended or the cap passed)` : ""} <button type="button" class="ch-retry" data-ch-scopeclear>show the whole history</button></div>`
    : "";
  if (!store && failed) {
    list.innerHTML = `${warmLine}<div class="ch-none is-error">${chEsc(clarifyHist.error)} ${retry}</div>`;
  } else if (reading) {
    // The head's count says "reading…" too; this is the line where the empty sentence would have been printed.
    list.innerHTML = `${warmLine}<div class="ch-none is-reading">reading the clarify history…</div>`;
  } else if (!store) {
    list.innerHTML = scoped
      ? `${warmLine}${scopeLine}`
      : `${warmLine}<div class="ch-none">No clarify question has been asked on this panel yet.</div>`;
  } else if (!matching.length) {
    // A NARROWED EMPTY LIST IS NOT AN EMPTY STORE. The questions exist and one query is hiding them, so the sentence
    // names the query and the way back is a press on the block rather than a hint somewhere else. A page that has not
    // read the whole store says which rows it searched, so the press it offers is the one that would search the rest.
    const where = unread ? ` in the newest ${rows.length} of ${store} (Show all reads the rest)` : "";
    list.innerHTML = `${warmLine}${failedLine}<div class="ch-none">no clarify question matches "${chEsc(query.trim())}"${chEsc(where)} <button type="button" class="ch-retry" data-ch-searchclear>Clear the search</button></div>`;
  } else {
    list.innerHTML = `${warmLine}${failedLine}${scopeLine}${cap.rows.map((e, i) => clarifyHistoryRowHtml(e, i)).join("")}`;
  }
  // The total is the STORE's (or the narrowed match count), so a page cap can never make the count smaller than what
  // exists.
  const shown = failed && !store ? 0 : cap.shown;
  // "no questions yet" over a store that holds sixty is the lie a narrowed-empty list must not print, so the footer
  // says what actually happened instead of borrowing the empty store's sentence.
  foot.textContent = scoped
    ? `showing all ${store} waiting in ${scope}`
    : reading
      ? "reading…"
      : failed && !store
        ? ""
        : narrowed && !held
          ? unread
            ? `no match in the newest ${rows.length} of ${store}`
            : `no match for "${clipText(query, 40)}"`
          : C.footText(shown, held);
  // A SCOPED LIST HAS NOTHING MORE TO LOAD: it is the whole counted set, so "show all N" would promise rows from a
  // different question (the store's) than the one the press asked.
  more.hidden = scoped ? true : !(held > shown && !(failed && !store));
  if (!more.hidden) more.textContent = `show all ${held}`;
  count.textContent = scoped
    ? `${store} waiting`
    : clarifyHist.loading
      ? "reading…"
      : store
        ? `${store} question${store === 1 ? "" : "s"}`
        : "";
  // THE HEAD'S SECOND COUNT, AS A CONTROL (queue row 1675). What was asked while this list has been open is not a row
  // and does not become one on its own - the list is frozen - so it is said here, beside the badge that carries the
  // same cards, and the press INSERTS them: `clarifyHistoryIncludeNew` splices the counted rows into their place and
  // holds the reader's scroll position across the repaint. Before this the only way to see one was to close and
  // reopen, which threw away the reader's place, the fold and the search.
  const fresh = pop.querySelector("[data-ch-new]");
  if (fresh) {
    const n = Math.max(0, Number(clarifyHist.newSince) || 0);
    fresh.hidden = !n;
    fresh.textContent = n ? `${n} new - include` : "";
    fresh.title = n
      ? `${n} question${n === 1 ? "" : "s"} arrived while this list has been open: they are counted here and on the header button, and this press inserts ${n === 1 ? "it" : "them"} in ${n === 1 ? "its" : "their"} place without moving your view`
      : "";
  }
  chPaintSearch(pop, matching.length, store);
  // The four-direction count: the denominator the rule needs. It is drawn from the ROUTE's summary (counted over every
  // kept item, not the page this popup chose to draw), and it hides rather than printing a number it does not have.
  const shapes = pop.querySelector("#ch-shapes");
  if (shapes) {
    const summary = clarifyHist.fourDirections;
    shapes.hidden = !summary;
    shapes.textContent = summary ? C.fourDirectionsText(summary) : "";
    if (summary) {
      shapes.title = `${summary.week} of ${summary.weekCards} card${summary.weekCards === 1 ? "" : "s"} asked in the last ${summary.days || 7} days offered Finish:, Deeper:, Route: and Ask: in that order. Every kept card: ${summary.all} of ${summary.allCards}.`;
    }
  }
  if (keep) {
    const again = list.querySelector(`.ch-row[data-seq="${CSS.escape(String(keep))}"]`);
    if (again && focused) {
      const sameStop = keepStop !== "" ? again.querySelector(`[data-ch-stop="${CSS.escape(keepStop)}"]`) : null;
      (sameStop || again).focus({ preventScroll: true });
    }
  }
  list.querySelector("#ch-retry")?.addEventListener("click", () => void clarifyHistoryFetch());
}

// THE COUNT BESIDE THE BOX: the records that MATCHED, never the rows the cap drew. "12 of 137 questions" while the
// query is on, the store's plain total when it is not - the same sentence shape the Initiatives tab's box uses. A page
// that has read only part of the store says so rather than counting against questions it never looked at: the store's
// total is still the head's count, and the footer names the page.
function chSearchCountText(matched, total, query, loaded = null) {
  const n = Math.max(0, Number(matched) || 0);
  const all = Math.max(0, Number(total) || 0);
  const read = Math.max(0, Number(loaded) || 0);
  const noun = `question${all === 1 ? "" : "s"}`;
  if (!String(query || "").trim()) return all ? `${all} ${noun}` : "";
  if (read && read < all) return `${n} of ${read} read`;
  return `${n} of ${all} ${noun}`;
}

// THE BOX IS RESTORED, NEVER REBUILT. It is part of the popup's shell (built once), so the node holding the caret
// survives every poll; this writes the MODEL back into it only when they differ - after a clear, or after the popup
// itself was rebuilt - and puts the caret back where it was, clamped to the new length. Writing the same value on
// every paint would be a no-op for the caret in Chromium and a caret jump in browsers that re-seat it, so it does not
// happen: a keystroke is never re-entered.
function chPaintSearch(pop, matched, total) {
  const box = pop.querySelector("[data-ch-search]");
  const clear = pop.querySelector("[data-ch-searchclear]");
  const count = pop.querySelector("[data-ch-searchcount]");
  const query = String(clarifyHist.search ?? "");
  if (box && box.value !== query) {
    const at = Number.isFinite(box.selectionStart) ? Math.min(Number(box.selectionStart), query.length) : query.length;
    box.value = query;
    try {
      box.setSelectionRange(at, at);
    } catch {
      /* a browser that refuses the range leaves the caret where it is */
    }
  }
  // A SCOPED LIST'S x IS ENABLED WITH AN EMPTY BOX: the press clears the project scope (the list goes back to the
  // store), which is the one way out of a list the reader did not type their way into (queue row 1741).
  if (clear) clear.disabled = !query.trim() && !String(clarifyHist.scope || "").trim();
  if (count) count.textContent = chSearchCountText(matched, total, query, Array.isArray(clarifyHist.entries) ? clarifyHist.entries.length : 0);
}

// Clearing is one move from two presses - the x, and Escape in the box - so both go through here. The caret stays in
// the box: the reader clears a query to type the next one, not to leave the search.
function clarifyHistorySearchClear({ focus = true } = {}) {
  clarifyHist.search = "";
  clarifyHist.limit = 0;
  // A SEARCH IS THE WHOLE HISTORY'S, not the counted set's: clearing the box clears the project scope with it, so the
  // list under a cleared box is the store again rather than a project's cards with no word saying why (row 1741).
  clarifyHist.scope = "";
  clarifyHist.scopeRows = [];
  clarifyHist.scopeLate = 0;
  paintClarifyHistory();
  if (focus) clarifyHistoryPopEl().querySelector("[data-ch-search]")?.focus({ preventScroll: true });
}

// ---- the read ---------------------------------------------------------------------------------------------------
// THE PAGE ONE READ ASKS FOR: the render cap, never the kept store. `Show all` raises `clarifyHist.limit` to the store's
// total, and that is the only read here that asks for more than a page.
function chPageSize() {
  const C = chCore();
  const n = Number(C && C.RENDER_CAP);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 50;
}

// THE OLDER ROWS A POLL MUST NOT DROP. The popup draws the newest page plus whatever the reader deliberately loaded
// beyond it. A row OLDER than this page's oldest seq could not have been in this read, so keeping it is not stale data;
// a row INSIDE the page's range that the read did not carry is gone from the store (pruned, or collapsed into another
// item), so it goes. This is what lets the 5 s tick stay a 50-row read after Show all loaded the whole history.
function chMergeOlder(page, held) {
  const kept = Array.isArray(held) ? held : [];
  if (!page.length || !kept.length) return page;
  const oldest = Number(page[page.length - 1]?.seq);
  if (!Number.isFinite(oldest)) return page;
  const have = new Set(page.map((r) => Number(r.seq)));
  // A ROW THAT REAPPEARS IN THE HEAD IS THE HEAD'S COPY (queue row 1675). A question edited or reopened elsewhere
  // comes back with a new seq at the top of the read while the copy this list loaded under it still says the old
  // words; keeping that copy drew the same question twice, once stale. The held row whose group (the question and
  // the agent) or stored key the page now carries is dropped, because the page is the fresher read of it.
  const groups = new Set(page.map((r) => String(r?.group || "")).filter(Boolean));
  const keys = new Set(page.map((r) => String(r?.key || "")).filter(Boolean));
  const older = kept.filter((r) => {
    if (!(Number(r?.seq) < oldest) || have.has(Number(r?.seq))) return false;
    const group = String(r?.group || "");
    const key = String(r?.key || "");
    if (group && groups.has(group)) return false;
    if (key && keys.has(key)) return false;
    return true;
  });
  return older.length ? [...page, ...older] : page;
}

// ---- the freeze, applied -----------------------------------------------------------------------------------------
// EVERY READ LANDS HERE. While the popup is open the rows it drew are held by public/core/clarify-frozen.js: a read
// updates a row in place, tags the one that settled elsewhere, re-baselines a row that was ASKED BEFORE the open (a
// warm head that is a few seconds stale, or the older rows Show all asks for) - and counts, but never inserts, a card
// asked since. `except` names the rows the reader answered from this popup, which are theirs and are never tagged.
function chLocallyAnsweredKeys() {
  const out = new Set();
  const receipts = clarifyHist.localAnswered;
  const F = chFrozen();
  if (!F || typeof F.keyOf !== "function" || !receipts || !receipts.size) return out;
  const ids = new Set([...receipts.keys()].map((id) => String(id || "").trim()).filter(Boolean));
  if (!ids.size) return out;
  for (const row of Array.isArray(clarifyHist.entries) ? clarifyHist.entries : []) {
    const rid = String(row?.requestId || "").trim();
    const key = String(row?.key || "").trim();
    if ((rid && ids.has(rid)) || (key && ids.has(key))) out.add(F.keyOf(row));
  }
  return out;
}

function chApplyRows(rows) {
  const F = chFrozen();
  if (!clarifyHist.frozen || !F || typeof F.reconcile !== "function") {
    clarifyHist.entries = rows;
    return { changed: true };
  }
  const out = F.reconcile(clarifyHist.frozen, rows, { now: Date.now(), except: chLocallyAnsweredKeys() });
  clarifyHist.frozen = out.state;
  clarifyHist.entries = out.state.rows;
  clarifyHist.newSince = F.arrivals(out.state);
  return out;
}

// `recent` is the poll's read: the newest page, merged into the rows the reader already has. Everything else asks for
// the page the popup is drawing (`clarifyHist.limit`, or one page).
async function clarifyHistoryFetch({ recent = false } = {}) {
  const pop = clarifyHistoryPopEl();
  const want = recent ? chPageSize() : clarifyHist.limit || chPageSize();
  clarifyHist.loading = true;
  clarifyHist.error = "";
  const mine = ++clarifyHist.seq;
  paintClarifyHistory();
  try {
    // THE BOUNDED READ. The route's `limit` is a render cap and its `total` counts the whole store, so a page can
    // never become a silent truncation: the footer says "showing 50 of 137" and Show all reads the rest on a press.
    const res = await apiFetch(`/api/clarify/history?limit=${encodeURIComponent(want)}`, { headers: { accept: "application/json" } });
    const body = await res.json().catch(() => ({}));
    if (mine !== clarifyHist.seq) return; // a newer read already landed
    if (!res.ok) throw new Error(body?.error || `the panel answered HTTP ${res.status}`);
    // `items` is one row per QUESTION, with the attempts already collapsed and a reply standing in for an answer the
    // card never saw. The route still sends `entries` (one per ask) for anything that wants the raw store, but the
    // popup draws items - drawing entries is what put an ANSWERED row and a "closed unanswered" row for the same
    // question side by side.
    const page = Array.isArray(body.items) ? body.items : Array.isArray(body.entries) ? body.entries : [];
    // WHILE THE LIST IS FROZEN THE READ RECONCILES, IT DOES NOT REBUILD: a row it carries is updated in place and one
    // whose card settled is tagged, but nothing is inserted, removed or reordered (public/core/clarify-frozen.js).
    // Outside the freeze the poll keeps the older rows a previous Show all loaded, exactly as before.
    const rows = recent && !clarifyHist.frozen ? chMergeOlder(page, clarifyHist.entries) : page;
    // An answer this popup just landed stays a RECEIPT until the store's own record says the card is settled: a read
    // that reaches the panel between the route's ok and the store's write must not put a live box back in front of
    // the reader (public/core/clarify-answer-card.js `withReceipts`).
    const A = chAnswer();
    chApplyRows(A && typeof A.withReceipts === "function" ? A.withReceipts(rows, clarifyHist.localAnswered) : rows);
    clarifyHist.total = Number(body.total) || clarifyHist.entries.length;
    clarifyHist.kept = Number(body.kept) || rows.length;
    clarifyHist.loaded = true;
    // A PAGE READ LANDED, so whatever the open painted from is no longer the only thing on screen: the warm-age line
    // goes with the paint it described (queue row 1675).
    clarifyHist.warmNote = "";
    clarifyHist.asked = want;
    clarifyHist.fourDirections = body.fourDirections && typeof body.fourDirections === "object" ? body.fourDirections : null;
    // The same read feeds the console's card lists: a row this popup draws and a card that console draws come from
    // one answer, so the two cannot disagree about which cards exist and which are still waiting.
    if (body.open || body.unplaced || body.reasked) clarifyCardsApply(body);
    if (Number.isFinite(Number(body.outstanding))) setClarifyPending(Number(body.outstanding));
  } catch (e) {
    if (mine !== clarifyHist.seq) return;
    clarifyHist.error = `the panel could not answer: ${String((e && e.message) || e)}`;
    // A FAILED READ KEEPS WHAT WAS DRAWN. The list the reader was reading stays under the failure's sentence, and the
    // empty store's line is not printed for a read that never landed.
  } finally {
    if (mine === clarifyHist.seq) {
      clarifyHist.loading = false;
      paintClarifyHistory();
    }
  }
}

// ---- the count the header button carries -----------------------------------------------------------------------
// The button says how many questions are WAITING, the way the Human button says how many questions are waiting, and it
// is painted by the same code (app.js `paintCountBadge`). The number is `outstanding` from this same route - items
// whose state is still "open", never attempts, never a question that was answered in a reply - so collapsing three
// asks into one item counts ONE, and the row's own answer clears it.
//
// WHY A COUNT READ RATHER THAN THE SNAPSHOT. The history is not in the board snapshot (the popup fetches it when it
// opens), so the button's number is read on a slow tick and again shortly after any job frame: a card being answered,
// cancelled or timed out changes a job, and the frame is the moment to look. The tick also keeps a page that has been
// open for hours honest without opening the popup.
const CH_COUNT_MS = 30_000;
const CH_COUNT_AFTER_FRAME_MS = 1200;

function setClarifyPending(n) {
  const next = Math.max(0, Math.floor(Number(n) || 0));
  const changed = next !== clarifyHist.pending;
  clarifyHist.pending = next;
  clarifyHist.pendingAt = Date.now();
  if (changed && typeof paintClarifyButton === "function") paintClarifyButton();
  // The project headers count these questions too (public/board-scaffold.js `clarifyWaitingFor`): a question arriving
  // or being answered moves the attention chip on the header it belongs to, on this read, without a board repaint.
  if (changed && typeof repaintProjectChips === "function") repaintProjectChips();
}

/** How many clarify items are waiting. Read by the header button's painting code. */
function clarifyPendingCount() {
  return Math.max(0, Number(clarifyHist.pending) || 0);
}

// ---- the card lists the console draws ---------------------------------------------------------------------------
// ONE DERIVATION, TWO SURFACES. The route hands back the cards it considers answerable (`open`) and the rows it
// cannot place on a turn (`unplaced`), both from the same read of the store and the job list. The popup draws its
// rows from that read; the console draws these. A card the popup lists as unanswered is therefore always in
// `open`, and the console has it even when the turn's own record lost it.
const clarifyCardId = (c) => (window.wtClarifyCards ? window.wtClarifyCards.idOf(c) : String(c?.requestId || c?.key || ""));
const clarifyCardList = (v) =>
  (Array.isArray(v) ? v : []).filter((c) => c && typeof c === "object" && clarifyCardId(c));

/** The stable shape of the card lists: ids and their reason, so a repaint happens when a CARD changes - including a
 *  card that moves from "the turn ended" to "the turn is gone" after a clear - and never on an unchanged poll. A
 *  re-ask moves its own line too: the record is what folds a card to one line, so its arrival is a repaint. */
function clarifyCardSig() {
  const one = (c) => `${clarifyCardId(c)}:${c.state || c.status || ""}:${c.cardWhy || c.closedWhy || ""}`;
  const ids = (v) => clarifyCardList(v).map(one).sort().join(",");
  const reask = (v) =>
    clarifyCardList(v)
      .map((c) => {
        const r = c.reask && typeof c.reask === "object" ? c.reask : {};
        return `${clarifyCardId(c)}:${r.queued === true ? "queued" : "sent"}:${r.at || ""}:${r.jobId || ""}`;
      })
      .sort()
      .join(",");
  return `${ids(clarifyHist.cards.open)}|${ids(clarifyHist.cards.late)}|${ids(clarifyHist.cards.unplaced)}|${reask(clarifyHist.cards.reasked)}`;
}

function clarifyCardsApply(body) {
  if (!body || typeof body !== "object") return false;
  const before = clarifyCardSig();
  clarifyHist.cards = {
    open: clarifyCardList(body.open),
    // THE CARDS A RUN LEFT BEHIND (queue row 1741). `open` is the cards WAITING on the reader - the project header's
    // chip counts exactly this list - and `late` is the ones whose asking run has ended: still answerable as a reply,
    // never a wait. An absent list keeps the one already held, the same rule `unplaced` follows below.
    late: Array.isArray(body.late) ? clarifyCardList(body.late) : clarifyHist.cards.late,
    // A PAGED READ OMITS THE LEFTOVERS ON PURPOSE (routes/clarify-history.js): they are one object per old row, and a
    // page that shipped every one of them would be the whole store by the back door. Their feed is the console's own
    // `?cards=1` read, so an absent list keeps the one already held instead of clearing the console's cards for a tick.
    unplaced: Array.isArray(body.unplaced) ? clarifyCardList(body.unplaced) : clarifyHist.cards.unplaced,
    // The store's re-ask records. A row with no id is dropped by clarifyCardList, so a record that names neither
    // the prompt id nor the key cannot fold a card it cannot identify.
    reasked: clarifyCardList(body.reasked),
    at: Date.now(),
  };
  // A POPUP OPENED FROM A PROJECT CHIP DRAWS THE ARRAY THE CHIP COUNTED. That array just moved - a card answered, a
  // run ended, a cap passed - so the list is recomputed from it rather than left as the copy the press read.
  if (typeof chScopeSync === "function") chScopeSync();
  // A RECEIPT THE STORE HAS NOT WRITTEN YET IS STILL AN ANSWER. An open card this popup has already answered is not
  // waiting on anybody: it leaves the answerable list here too (so the console drops its box on the same paint), and
  // the count follows the list rather than the store's stale number. Once the route stops listing that card as open,
  // the store has caught up and the local receipt is dropped.
  const receipts = clarifyHist.localAnswered;
  if (receipts && receipts.size) {
    clarifyHist.cards = {
      ...clarifyHist.cards,
      open: clarifyHist.cards.open.filter((c) => !receipts.has(clarifyCardId(c))),
      // A late card this popup has answered is not answerable any more either: the box goes on the same paint.
      late: clarifyCardList(clarifyHist.cards.late).filter((c) => !receipts.has(clarifyCardId(c))),
    };
    if (Array.isArray(body.open)) {
      const listed = new Set(clarifyCardList(body.open).map(clarifyCardId));
      for (const id of [...receipts.keys()]) if (!listed.has(id)) receipts.delete(id);
    }
  }
  const waiting = receipts && receipts.size && Array.isArray(body.open) ? clarifyHist.cards.open.length : Number(body.outstanding);
  if (Number.isFinite(waiting)) setClarifyPending(waiting);
  if (before === clarifyCardSig()) return false;
  // Only the threads whose card list moved are drawn again: a board-wide rebuild for one answered question is
  // what the panel's repaint rule exists to avoid.
  const threads = new Set();
  for (const c of [...clarifyHist.cards.open, ...clarifyHist.cards.unplaced, ...clarifyHist.cards.reasked]) {
    const t = String(c.thread || "").trim();
    if (t) threads.add(t);
  }
  for (const c of [...clarifyHist.cards.open, ...clarifyHist.cards.unplaced, ...clarifyHist.cards.reasked]) {
    if (String(c.thread || "").trim()) continue;
    const t = String(c.jobId || "").trim();
    if (t) threads.add(t);
  }
  for (const thread of threads) {
    try {
      if (typeof renderConversation === "function") renderConversation(thread);
      if (typeof assistantSessionFor === "function" && assistantSessionFor(thread) && typeof window.__assistantRenderChat === "function") {
        window.__assistantRenderChat(thread);
      }
    } catch {
      /* a card that cannot repaint right now is repainted by the next poll */
    }
  }
  return true;
}

/** The answerable cards for one thread: what the console draws when a turn has no place for them. A card whose run
 *  ended is ANSWERABLE and not WAITING, so it is drawn here too - the console's own box is the late-answer door - which
 *  is why this reads both lists. The project chip and the header count read `cards.open` alone (row 1741). */
function clarifyOpenCards(thread) {
  const t = String(thread || "").trim();
  return [...clarifyCardList(clarifyHist.cards.open), ...clarifyCardList(clarifyHist.cards.late)].filter(
    (c) => String(c.thread || "").trim() === t,
  );
}

/**
 * THE STORE'S OWN RE-ASK RECORD FOR A CARD, by the stored key or the gateway's prompt id: the one join the console's
 * card is allowed to make. A turn card is drawn from the job record, which never learns that a press happened, so the
 * fold is decided from the store's record here - the same `reask` the popup's row draws (chReaskHtml), read from the
 * same route body. Null for every ordinary card, which is every card nobody asked again.
 */
function clarifyReaskFor(card) {
  const C = window.wtClarifyCards;
  const id = C && typeof C.idOf === "function" ? C.idOf(card) : String(card?.requestId || card?.key || "").trim();
  const key = String(card?.key || "").trim();
  const rows = Array.isArray(clarifyHist.cards.reasked) ? clarifyHist.cards.reasked : [];
  for (const row of rows) {
    if (key && String(row.key || "").trim() === key) return row.reask && typeof row.reask === "object" ? row.reask : null;
    if (id && String(row.requestId || "").trim() === id) return row.reask && typeof row.reask === "object" ? row.reask : null;
    if (id && C && typeof C.idOf === "function" && C.idOf(row) === id) return row.reask && typeof row.reask === "object" ? row.reask : null;
  }
  return null;
}

/** The rows whose turn cannot carry them: drawn dead, with the turn they belong to named. */
function clarifyUnplacedCards(thread) {
  const t = String(thread || "").trim();
  return clarifyCardList(clarifyHist.cards.unplaced).filter((c) => String(c.thread || "").trim() === t);
}

/**
 * The reader answered a card: drop it from the answerable list HERE, on both surfaces, instead of leaving a live
 * box on the console until the next poll. The one answer route is the authority; this only makes the paint
 * follow it.
 */
function clarifyCardsAnswered(requestId) {
  const rid = String(requestId || "").trim();
  if (!rid) return false;
  const before = clarifyCardList(clarifyHist.cards.open).length + clarifyCardList(clarifyHist.cards.late).length;
  const open = clarifyHist.cards.open.filter((c) => clarifyCardId(c) !== rid);
  // A late card answered from the console leaves that list on the same paint, so the popup's late section cannot
  // offer a press the console already took.
  const lateHeld = clarifyCardList(clarifyHist.cards.late);
  const dropped = lateHeld.some((c) => clarifyCardId(c) === rid);
  const late = lateHeld.filter((c) => clarifyCardId(c) !== rid);
  if (!dropped && open.length === clarifyHist.cards.open.length) return false;
  clarifyHist.cards = { ...clarifyHist.cards, open, late };
  if (typeof chScopeSync === "function") chScopeSync();
  setClarifyPending(open.length);
  return before !== open.length + late.length;
}

async function clarifyHistoryRefreshCount() {
  try {
    // `cards=1` is the console's read as well as the button's count: the open cards and the leftovers, from the
    // same derivation the popup lists. `head=<page>` rides the SAME request and carries the newest page as the light
    // summary an open paints from, so warming it costs no second request (routes/clarify-history.js `?head=`).
    const res = await apiFetch(`/api/clarify/history?cards=1&head=${encodeURIComponent(chPageSize())}`, { headers: { accept: "application/json" } }, { timeoutMs: 8000 });
    if (!res.ok) return;
    const body = await res.json().catch(() => ({}));
    clarifyCardsApply(body);
    if (Array.isArray(body.head)) {
      clarifyHist.warm = { head: body.head, total: Number(body.total) || body.head.length, at: Date.now() };
      // WHILE THE POPUP IS OPEN THIS IS A RECONCILE, NEVER A LIST. The freeze holds the rows and decides: a card that
      // arrived is counted (here and on the badge), one that settled is tagged, and only a row that existed before the
      // reader opened - or one Show all asks for - joins the list.
      if (clarifyHist.open && clarifyHist.frozen) {
        const out = chApplyRows(body.head);
        if (Number.isFinite(Number(body.total)) && Number(body.total) >= 0) clarifyHist.total = Number(body.total);
        // THE TICK'S OWN HEAD IS A READ TOO: its rows are reconciled into the frozen list, so a warm paint it has just
        // refreshed stops saying it is old (queue row 1675).
        if (clarifyHist.warmNote) clarifyHist.warmNote = "";
        if (out && out.changed) paintClarifyHistory();
      }
    }
    if (Number.isFinite(Number(body.outstanding))) setClarifyPending(Number(body.outstanding));
  } catch {
    // A count is not worth a banner: the next tick asks again, and the last number stays on the button.
  }
}

// A job frame is the moment a question is asked, answered or settled. Debounced so a burst costs one request.
function clarifyHistoryHookStream() {
  const es = typeof state !== "undefined" ? state?.es : null;
  if (!es || typeof es.addEventListener !== "function" || es.__clarifyCount) return Boolean(es && es.__clarifyCount);
  es.__clarifyCount = true;
  es.addEventListener("jobs", () => {
    if (document.hidden) return;
    clearTimeout(clarifyHist.pendingOnce);
    clarifyHist.pendingOnce = setTimeout(() => { if (!document.hidden) void clarifyHistoryRefreshCount(); }, CH_COUNT_AFTER_FRAME_MS);
  });
  return true;
}
function clarifyHistoryCountStart() {
  if (!clarifyHistoryHookStream()) {
    const wait = setInterval(() => { if (clarifyHistoryHookStream()) clearInterval(wait); }, 1000);
  }
  if (!document.hidden) void clarifyHistoryRefreshCount();
  const run = () => { clarifyHistoryHookStream(); if (!document.hidden) void clarifyHistoryRefreshCount(); };
  clearInterval(clarifyHist.pendingTick);
  if (typeof wtClock !== "undefined" && typeof wtClock.add === "function") { clarifyHist.pendingTick = null; wtClock.add("clarify-count", CH_COUNT_MS, run); }
  else clarifyHist.pendingTick = setInterval(run, CH_COUNT_MS);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) { if (clarifyHist.open) void clarifyHistoryFetch({ recent: true }); void clarifyHistoryRefreshCount(); }
});

// ---- open, close, and the shared press ------------------------------------------------------------------------
function clarifyHistoryIsOpen() {
  return clarifyHist.open;
}

function clarifyHistoryOpen({ focus = true } = {}) {
  const pop = clarifyHistoryPopEl();
  const btn = document.getElementById("btn-clarify");
  clarifyHist.open = true;
  // A refusal is about the press that met it; a fresh look starts from the store, not from a sentence about a press
  // the reader has already moved past.
  clarifyHist.refusals.clear();
  // A FRESH LOOK STARTS AT THE BOUNDED PAGE. The popup may still hold the whole store from an earlier Show all, and the
  // property this read exists for is that OPENING it is cheap: the first request asks for one page, and the rows beyond
  // it are the press they were before.
  clarifyHist.limit = 0;
  clarifyHist.newSince = 0;
  // A PLAIN OPEN IS THE WHOLE HISTORY. The project chip's press sets its own scope AFTER this call, so clearing here
  // can never wipe the press's own filter (queue row 1741).
  clarifyHist.scope = "";
  clarifyHist.scopeRows = [];
  clarifyHist.scopeLate = 0;
  // THE OPEN PAINTS FROM MEMORY, BEFORE ANY HISTORY READ. The count tick already holds the newest page as the light
  // summary (`clarifyHist.warm`), so the list is drawn from THAT on this same call; the page read that follows
  // reconciles those rows in place. A cold panel - no tick has landed yet - keeps the old behaviour and says it is
  // reading instead of inventing a list.
  const F = chFrozen();
  const warm = clarifyHist.warm.at && Array.isArray(clarifyHist.warm.head) ? clarifyHist.warm.head : [];
  const A = chAnswer();
  const base = warm.length ? (A && typeof A.withReceipts === "function" ? A.withReceipts(warm, clarifyHist.localAnswered) : warm) : clarifyHist.entries;
  // A WARM PAINT THAT IS OLD SAYS SO (queue row 1675). The head the tick holds was read at `warm.at`, and opening on
  // it must not present it as the store's current answer: past CH_WARM_TTL_MS the list carries a line with its age
  // until a read lands (the page read below, or the count tick's own head while it is open).
  const warmAge = warm.length && clarifyHist.warm.at ? Date.now() - Number(clarifyHist.warm.at) : 0;
  clarifyHist.warmNote =
    warm.length && warmAge > CH_WARM_TTL_MS
      ? `painted from a warm read ${chAgeText(warmAge)} old - refreshing`
      : "";
  if (warm.length) {
    clarifyHist.entries = base;
    clarifyHist.total = Math.max(Number(clarifyHist.warm.total) || 0, base.length);
    clarifyHist.loaded = true;
  }
  // AND FROM THIS MOMENT THE LIST IS FROZEN: no insertion, no removal, no reordering until it is closed
  // (public/core/clarify-frozen.js). Every later read lands in `chApplyRows`, which reconciles against this.
  clarifyHist.frozen = F && typeof F.freeze === "function" ? F.freeze(base, { openedAt: Date.now() }) : null;
  if (clarifyHist.frozen) clarifyHist.entries = clarifyHist.frozen.rows;
  pop.hidden = false;
  btn?.setAttribute("aria-expanded", "true");
  btn?.classList.add("is-open");
  clarifyHistPlace();
  paintClarifyHistory();
  void clarifyHistoryFetch();
  clearInterval(clarifyHist.tick);
  clarifyHist.tick = setInterval(() => {
    if (!clarifyHist.open) return;
    if (document.hidden) return; // a hidden page has nobody reading it, and the poll resumes on the next open
    // THE TICK IS ALWAYS ONE PAGE, even after Show all loaded the whole history: it refreshes the newest rows and keeps
    // the older ones the reader loaded, so a popup left open never pays the store's bytes every five seconds.
    void clarifyHistoryFetch({ recent: true });
  }, CH_POLL_MS);
  if (focus) {
    // The POPUP takes the caret, not the first row: ArrowDown inside it lands on row one, so opening by keyboard and
    // opening by pointer behave the same and neither steals a row's focus before the reader has read anything.
    try {
      pop.focus({ preventScroll: true });
    } catch {
      pop.focus();
    }
  }
  return pop;
}

function clarifyHistoryClose({ focus = false } = {}) {
  const pop = clarifyHistoryPopEl();
  clarifyHist.open = false;
  // CLOSING ENDS THE FREEZE. The next open freezes what the store holds then, which is how a card counted in the head
  // line joins the list: close and open again, and it is a row.
  clarifyHist.frozen = null;
  clarifyHist.newSince = 0;
  // A CLOSED POPUP HOLDS NO SCOPE: the next open is the whole history unless a chip's press sets one.
  clarifyHist.scope = "";
  clarifyHist.scopeRows = [];
  clarifyHist.scopeLate = 0;
  pop.hidden = true;
  // Release rendered row DOM nodes while closed; cached JS data stays intact so reopening repaints immediately.
  const list = pop.querySelector?.("#ch-list");
  if (list) list.innerHTML = "";
  document.getElementById("btn-clarify")?.setAttribute("aria-expanded", "false");
  document.getElementById("btn-clarify")?.classList.remove("is-open");
  clearInterval(clarifyHist.tick);
  clarifyHist.tick = null;
  if (focus) document.getElementById("btn-clarify")?.focus({ preventScroll: true });
}

function clarifyHistoryToggle() {
  if (clarifyHist.open) clarifyHistoryClose({ focus: true });
  else clarifyHistoryOpen();
}

// THE CHORD'S LANDING. The popup has one opener, the toggle above, and this is the press that lands on top of it:
// Ctrl+Y (public/app.js) raises the popup through that same call and then puts the caret at the END of the search
// box, so a filter already there is kept and the next word types on where the reader left off. An OPEN popup is
// never reopened and its filter is never cleared: the press only moves the caret into the box, so the chord cannot
// shut what the reader is reading the way a second toggle would. A box that has not drawn yet is a no-op, not a
// throw: the popup is built by clarifyHistoryPopEl and its shell carries the box from the first paint.
function clarifyHistoryOpenSearch() {
  if (!clarifyHist.open) clarifyHistoryToggle();
  const box = clarifyHistoryPopEl().querySelector("[data-ch-search]");
  if (!box) return;
  try {
    box.focus({ preventScroll: true });
  } catch {
    box.focus();
  }
  const end = String(box.value ?? clarifyHist.search ?? "").length;
  try {
    box.setSelectionRange(end, end);
  } catch {
    /* a browser that refuses the range leaves the caret where it is */
  }
}

function clarifyHistoryShowAll() {
  // SHOW ALL IS THE ONE DELIBERATE LOAD. The list holds one page, so the cap's press asks the route for the store's
  // own total (the number the footer already prints) and reads the rest: the older rows are a press the reader made,
  // never a silent truncation and never a page nobody asked for. A list that already holds them redraws without a
  // request.
  clarifyHist.limit = clarifyHist.total || clarifyHist.kept || 0;
  paintClarifyHistory();
  if (clarifyHist.total > clarifyHist.entries.length) void clarifyHistoryFetch();
}

// ---- the reader's own INCLUDE, and holding their place across it ------------------------------------------------
// The freeze counts a card that arrives while the list is open and keeps it out of the list, so the row under the
// reader's eyes never moves. This is the press that puts those cards IN - and because inserting rows above the
// reader's position would scroll what they are reading out from under them, the press holds the view: the first row
// in sight is remembered with its offset, and the scroll is moved by exactly the height the insert added above it.
var chAnchorSeq = 0;
function chScrollAnchorTake(list) {
  if (!list || !list.querySelectorAll) return null;
  const scroll = Number(list.scrollTop) || 0;
  const rows = [...list.querySelectorAll(".ch-row")];
  if (!rows.length) return { seq: 0, offset: 0, scroll };
  for (const node of rows) {
    const offset = Number(node.offsetTop);
    if (!Number.isFinite(offset)) return null; // a stub page has no geometry to anchor on
    const height = Number(node.offsetHeight) || 0;
    if (offset + height > scroll) {
      return { seq: Number(node.dataset?.seq) || 0, offset, scroll };
    }
  }
  const last = rows[rows.length - 1];
  return { seq: Number(last.dataset?.seq) || 0, offset: Number(last.offsetTop) || 0, scroll };
}
function chScrollAnchorRestore(list, anchor) {
  if (!list || !anchor || !list.querySelector) return;
  const node = anchor.seq ? list.querySelector(`.ch-row[data-seq="${anchor.seq}"]`) : null;
  const offset = node ? Number(node.offsetTop) : NaN;
  list.scrollTop = Number.isFinite(offset) ? Math.max(0, anchor.scroll + (offset - anchor.offset)) : anchor.scroll;
}

/**
 * THE INCLUDE PRESS. Every card the freeze counted since the open joins the list in its place; nothing else is
 * inserted, removed or reordered, and the reader's scroll position is held so the row they were reading stays where
 * they were reading it. The count on the head clears on the same paint because the cards are rows now.
 */
function clarifyHistoryIncludeNew() {
  const F = chFrozen();
  if (!clarifyHist.frozen || !F || typeof F.includeArrivals !== "function") return false;
  const list = clarifyHistoryPopEl().querySelector("#ch-list");
  const anchor = chScrollAnchorTake(list);
  const out = F.includeArrivals(clarifyHist.frozen);
  clarifyHist.frozen = out.state;
  clarifyHist.entries = out.state.rows;
  clarifyHist.newSince = F.arrivals(out.state);
  paintClarifyHistory();
  chScrollAnchorRestore(list, anchor);
  return true;
}

// THE ATTENTION CHIP'S LANDING, AND THE ONE ARRAY BEHIND BOTH NUMBERS (queue row 1741). The project header's
// "N waiting on you" chip counts the clarify cards this project is WAITING on (public/board-scaffold.js
// `clarifyWaitingFor`, over `cards.open`), so its press has to raise this popup ON THOSE CARDS - the same array, filtered
// to the same project - rather than on a text search that happens to match some rows. The search box is left EMPTY and
// the list is drawn from `scopeRows`: a row on screen is a card the chip counted, so the number on the chip and the rows
// a reader can count here cannot disagree. The box's x, Escape, a typed query or the scope line's own press puts the
// whole history back, and the line says how many more of the project's cards are no longer waiting (their run ended, or
// their cap passed) so a card that stopped being counted is still reachable.
function clarifyScopeRowsFor(project) {
  const name = String(project || "").trim();
  if (!name) return [];
  return clarifyCardList(clarifyHist.cards.open).filter((c) => String(c.project || "") === name);
}

function clarifyScopeLateFor(project) {
  const name = String(project || "").trim();
  if (!name) return 0;
  return clarifyCardList(clarifyHist.cards.late).filter((c) => String(c.project || "") === name).length;
}

/** Recompute the scoped list from the cards just read. The count moved under the popup, so the list does too. */
function chScopeSync() {
  if (!String(clarifyHist.scope || "").trim()) return false;
  clarifyHist.scopeRows = clarifyScopeRowsFor(clarifyHist.scope);
  clarifyHist.scopeLate = clarifyScopeLateFor(clarifyHist.scope);
  if (clarifyHist.open) paintClarifyHistory();
  return true;
}

function clarifyHistoryOpenProject(project) {
  const name = String(project || "").trim();
  if (!clarifyHist.open) clarifyHistoryOpen({ focus: false });
  clarifyHist.scope = name;
  clarifyHist.scopeRows = clarifyScopeRowsFor(name);
  clarifyHist.scopeLate = clarifyScopeLateFor(name);
  // The count tick's own read is what the scope is computed from, and it runs on the same 4 s clock the chip does: a
  // press that lands before the first tick has landed asks for one now rather than drawing an empty list as a fact.
  if (!clarifyHist.cards.at) void clarifyHistoryRefreshCount();
  clarifyHist.search = "";
  clarifyHist.limit = 0;
  paintClarifyHistory();
  clarifyHistoryOpenSearch();
}

// ---- keyboard --------------------------------------------------------------------------------------------------
// Up/Down step one row, Home/End go to the ends, Enter/Space open the row under the caret (or the active one when the
// caret is on the popup itself), Escape closes and hands the caret back to the header button.
//
// TAB NEVER CLOSES THE POPUP (row 1705). It used to: a press of Tab on the popup closed it and dropped the caret on the
// header's stats button, which is how a keyboard reader lost the list they were reading. Tab now steps into the active
// card's first stop (the file chip) and the browser's own order walks the rest of that card - chip, four choices, the
// no-preference answer - and Shift-Tab steps to the card's last stop. Leaving the last stop is the browser's: Tab moves
// on to the next card's controls and finally out of the popup. THE COUNT IS UNCHANGED at six stops, because the state
// band and the heading are text (a div and an h3), not controls.
//
// THE STOPS ARE MARKED, NOT INFERRED. Every control a card draws carries `data-ch-stop` (0 for the chip, 1..n for the
// choices), so this walk and the repaint's focus restore read the list the markup itself wrote, and a row with no
// controls (an answered card whose question names no file) leaves the browser's own order alone.
function chTabStops(row) {
  if (!row) return [];
  return [...row.querySelectorAll("[data-ch-stop]")].filter((el) => !el.disabled && el.getClientRects().length > 0);
}

function clarifyHistoryKeydown(e) {
  const pop = clarifyHist.el;
  if (!pop) return;
  // TYPING BELONGS TO THE SEARCH BOX. Space and Enter are characters there, and Up/Down move the caret rather than the
  // row selection, so those keys are not the popup's while the box has it. Escape is answered by clearing the query -
  // and stopped here so the panel's own document handler does not close the popup under a reader who only meant to
  // clear a search; with the box already empty the press is the popup's own and closes it.
  if (e.target?.closest?.("[data-ch-search]")) {
    if (e.key === "Escape" && String(clarifyHist.search ?? "").trim()) {
      e.preventDefault();
      e.stopPropagation();
      clarifyHistorySearchClear();
    }
    return;
  }
  const rows = [...pop.querySelectorAll(".ch-row")];
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    return clarifyHistoryClose({ focus: true });
  }
  if (!rows.length) return;
  // A press on the row's own Re-ask button, on an answer choice, or on a LINK inside the row belongs to that
  // control: the browser turns Enter/Space into a click, and the row handling below would swallow it - which is how
  // a keyboard reader could never re-ask, answer, or open the report the question points at. Escape and the
  // arrow/Home/End keys still reach the popup above this line.
  if (e.target?.closest?.(".ch-reask, .ch-choice[data-chanswer], a[data-open-url], a[data-open-file], a[href]")) return;
  const on = rows.indexOf(document.activeElement);
  let next = null;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (on < 0) next = e.key === "ArrowDown" ? 0 : rows.length - 1;
    else next = Math.min(rows.length - 1, Math.max(0, on + (e.key === "ArrowDown" ? 1 : -1)));
  } else if (e.key === "Home" || e.key === "End") {
    e.preventDefault();
    next = e.key === "Home" ? 0 : rows.length - 1;
  } else if (e.key === "Enter" || e.key === " ") {
    // The row under the caret opens; with the caret on the popup itself (a fresh open) the newest row does - which is
    // where a reader starts. Rows are divs (a fold inside a button is not HTML), so the press is handled here rather
    // than by a native button.
    e.preventDefault();
    const target = on >= 0 ? rows[on] : rows[clarifyHist.active] || rows[0];
    return clarifyHistoryOpenItem(Number(target.dataset.seq));
  } else if (e.key === "Tab") {
    // The card's own stops, walked from the row (or from the popup, where a fresh open puts the caret).
    const row = (on >= 0 ? rows[on] : rows[clarifyHist.active]) || rows[0];
    const stops = chTabStops(row);
    if (!stops.length) return;
    if (e.shiftKey) {
      if (on < 0) {
        e.preventDefault();
        stops[stops.length - 1].focus({ preventScroll: true });
      }
      return;
    }
    if (on < 0) {
      e.preventDefault();
      stops[0].focus({ preventScroll: true });
    }
    return;
  }
  if (next == null) return;
  clarifyHist.active = next;
  rows.forEach((r, i) => r.setAttribute("aria-selected", i === next ? "true" : "false"));
  rows.forEach((r, i) => r.classList.toggle("is-active", i === next));
  rows[next].focus({ preventScroll: true });
  rows[next].scrollIntoView({ block: "nearest" });
}

// ---- the landing: the agent, its turn, the purple flash, the question ------------------------------------------
function clipText(s, n = 60) {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

// The purple flash: the same animation the worktree links use on a row (`flash`, the `flashrow` keyframes), in the
// header's violet. Applied to the agent's BOARD row and to its card, because an assistant's agent has no board row.
//
// WHY THIS WATCHES INSTEAD OF TOUCHING THE NODE ONCE. Opening the agent repaints its row (and, for an assistant, its
// card) within a frame or two of the press, and a repaint builds NEW nodes: a class put on the old one is gone before
// the reader's eye gets there - measured at 40 to 90ms, well inside the 900ms animation. So the flash is a short
// watchdog: it paints whatever stands in that row NOW, leaves a live element alone, and re-paints a replaced one until
// the window closes. The animation itself stays the worktree link's own length (`flashRowMs`).
function flashClarifyAgent(thread) {
  const ms = typeof flashRowMs === "function" ? flashRowMs() : 900;
  const hit = (el) => {
    if (!el || el.classList.contains("flash-clarify")) return; // a live element keeps its own animation running
    void el.offsetWidth; // a node that just arrived has no animation to restart, but the reflow makes it deterministic
    el.classList.add("flash-clarify");
    clearTimeout(el._clarifyT);
    el._clarifyT = setTimeout(() => el.classList.remove("flash-clarify"), ms + 40);
  };
  const paint = () => {
    if (typeof hotRowFor === "function" && typeof keyOf === "function") {
      const row = hotRowFor(thread);
      if (row) hit(document.querySelector(`tr.row[data-key="${CSS.escape(String(keyOf(row.project, row.path)))}"]`));
    }
    hit(document.querySelector(`.job[data-thread="${CSS.escape(String(thread))}"]`));
  };
  paint();
  clearInterval(clarifyHist.flashTick);
  const until = Date.now() + Math.max(400, ms + 300);
  clarifyHist.flashTick = setInterval(() => {
    paint();
    if (Date.now() >= until) {
      clearInterval(clarifyHist.flashTick);
      clarifyHist.flashTick = null;
    }
  }, 120);
}

// THE STORE ROW A CLICK NAMES, by the card's own key first and by its `seq` second. The popup draws ITEMS (one per
// question, with every attempt folded behind it), so the `seq` a stored row carries can belong to an attempt rather
// than to the item on top - and a deliverable's clarify reference names the attempt that presented the file. Both are
// searched, the key first because it is the identity that survives a re-ask.
function clarifyHistoryEntryFor(seq, key = "") {
  const wantSeq = Number(seq) || 0;
  const wantKey = String(key || "");
  const attemptsOf = (item) => (Array.isArray(item?.attempts) ? item.attempts.filter((a) => a && typeof a === "object") : []);
  if (wantKey) {
    for (const item of clarifyHist.entries) {
      const hit = [...attemptsOf(item), item].find((e) => String(e?.key || "") === wantKey);
      if (hit) return hit;
    }
  }
  if (wantSeq) {
    for (const item of clarifyHist.entries) {
      const hit = attemptsOf(item).find((e) => Number(e.seq) === wantSeq);
      if (hit) return hit;
      if (Number(item.seq) === wantSeq) return item;
    }
  }
  return null;
}

/**
 * A DELIVERABLE'S PURPLE MARKER, one card: open the question that presented the file. The reference is the store's own
 * (`{ key, seq, askedAt, question }`), written when the card asked, so this never searches by a title or a path - the
 * row already knows which card it came from. The popup's rows are read on its first open, so a page that has not opened
 * it yet fetches once; a card the store has pruned says so rather than doing nothing.
 */
async function clarifyHistoryOpenCard(ref = {}) {
  const find = () => clarifyHistoryEntryFor(ref?.seq, ref?.key);
  let hit = find();
  if (!hit) {
    try {
      await clarifyHistoryFetch();
    } catch {
      /* the fetch already answered with its own error; the row missing below says the rest */
    }
    hit = find();
  }
  if (!hit) {
    if (typeof showBanner === "function") {
      showBanner("that clarify card is no longer in the history - the panel keeps the newest ones, and this row is older");
    }
    return false;
  }
  return clarifyHistoryOpenItem(hit.seq);
}

/**
 * A row press: open the agent that asked, make the turn it asked in the CURRENT page (not just the agent), ring that
 * agent's row purple, and put the question in front of the reader. Returns false only when the row is gone.
 *
 * The order matters: the trace is closed FIRST, so a click that fails to reach the agent still leaves the reader on the
 * board rather than behind a panel saying nothing; then the agent's card is opened and the turn is paged in; then the
 * landing and the flash follow whatever the panel actually painted (which can be a frame later).
 *
 * A TURN THIS BOARD NO LONGER HOLDS IS NOT A DEAD END. The console draws the store's own card for it at the top of
 * the thread (public/board/conversation.js, `unplacedHtml`), and the landing finds it by the gateway's prompt id
 * rather than by a turn element that does not exist.
 */
function clarifyHistoryOpenItem(seq) {
  const entry = clarifyHistoryEntryFor(seq);
  if (!entry) return false;
  clarifyHistoryClose();
  const C = chCore();
  const thread = String(entry.thread || "");
  const conv = conversations().find((c) => c.thread === thread);
  const turns = conv ? conv.turns : [];
  const turn = turns.find((t) => t.id === entry.jobId) || null;
  const assistant = typeof assistantSessionFor === "function" ? assistantSessionFor(thread) : null;
  let opened = false;
  if (assistant) {
    // An assistant's agent has no board row: its own float is the card, so the thread is shown there and the turn is
    // opened inside it.
    if (typeof window.__assistantShowThread === "function" && window.__assistantShowThread(thread)) {
      if (turn && typeof wtTurnFold !== "undefined") wtTurnFold.reveal(state, thread, turns, turn.id);
      renderConversation(thread);
      opened = true;
    }
  } else {
    if (typeof hotRowFor === "function" && typeof hotOpenPath === "function") {
      const row = hotRowFor(thread);
      if (row) hotOpenPath(row);
    }
    if (state.collapsedJobs?.has(thread)) state.collapsedJobs.delete(thread);
    if (turn && typeof wtTurnFold !== "undefined") wtTurnFold.reveal(state, thread, turns, turn.id);
    if (typeof renderConversation === "function") renderConversation(thread);
    if (typeof renderJobs === "function" && !document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`)) renderJobs();
    opened = Boolean(document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`));
  }
  flashClarifyAgent(thread);
  // The question itself may be drawn by the store's block rather than by a turn: name that, and never send the
  // reader looking for a turn that is gone.
  const drawnId = window.wtClarifyCards ? window.wtClarifyCards.idOf(entry) : String(entry.requestId || entry.key || "");
  const card = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"]`);
  const drawnHere = Boolean(drawnId && card && (card.querySelector(`[data-qrequest="${CSS.escape(drawnId)}"]`) || card.querySelector(`[data-question-unplaced="${CSS.escape(drawnId)}"]`)));
  if (!turn && !drawnHere && typeof showBanner === "function") {
    showBanner(`“${clipText(C.questionLine(entry), 70)}” was asked in a turn this board no longer holds - the agent it was asked in is opened.`);
  }
  clarifyHistoryLandSoon(entry, thread);
  return opened || Boolean(turn) || drawnHere;
}

// The purple ring on a question box or a turn, once per node: a landing that runs a few times while the card settles
// must not restart the animation under the reader's eyes. `_clarifyRung` holds the timer that takes it off.
function clarifyRung(el) {
  if (!el || el._clarifyRung) return;
  el.classList.remove("clarify-flash");
  void el.offsetWidth;
  el.classList.add("clarify-flash");
  el._clarifyRung = setTimeout(() => {
    el.classList.remove("clarify-flash");
    el._clarifyRung = null;
  }, 1900);
}

// THE FLOAT IS A PANE, NOT A DOOR TO THE PAGE. An assistant's clarify card is drawn INSIDE the rail, and the rail is
// `position: sticky` in the document, so `scrollIntoView` on a turn in the float scrolls the PAGE as well: the board
// behind the float travels, and the re-ask landing's 150ms watchdog re-issues the call from wherever the page just
// landed, so ONE press walks the reader down the board (measured on row 1245: 13 calls, 4582 -> 7104px, the doc never
// shrinking - the prime suspect's clamp to the new maximum never fired). Land inside the float instead: `followTailBodyFor`
// hands back the card's own scrollport when the thread lives in a pane and null on the board, so a board landing keeps
// the one behaviour it had. A pane that already shows the target is left alone, and a float with no scroller is left
// alone too - the page is never the answer for a target in the rail.
function clarifyLandInto(target, thread) {
  const rail = target && typeof target.closest === "function" ? target.closest("#assistant") : null;
  if (!rail) {
    target.scrollIntoView({ block: "center", behavior: "smooth" });
    return false;
  }
  let pane = typeof followTailBodyFor === "function" ? followTailBodyFor(thread) : null;
  for (let el = pane ? null : target.parentElement; !pane && el && el !== rail; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight + 1) pane = el;
  }
  if (!pane) return true;
  const r = target.getBoundingClientRect();
  const pr = pane.getBoundingClientRect();
  const dy = Math.round(r.top + r.height / 2 - (pr.top + pr.height / 2));
  if (Math.abs(dy) < 2) return true;
  const max = Math.max(0, pane.scrollHeight - pane.clientHeight);
  const next = Math.max(0, Math.min(max, Math.round(pane.scrollTop + dy)));
  if (Math.abs(next - Math.round(pane.scrollTop)) < 2) return true;
  if (typeof setScroll === "function") setScroll(pane, next);
  else pane.scrollTop = next;
  return true;
}

// Where the question itself lives now. An unanswered row is landed on its BOX: centred, ringed purple, with the first
// answer control under the caret, because answering it is what the reader came for. A settled row is landed on the turn
// that asked, so the answered (or closed) line is read in the place it was written. The CARD is rung when the turn is
// not painted yet, so the press always has an answer on screen.
//
// Every step is idempotent and checks the page before acting (is the box already centred? does it already hold the
// caret?), because this runs a few times while the row's detail is fetched and painted.
function clarifyHistoryLand(entry, thread) {
  const card = document.querySelector(`.job[data-thread="${CSS.escape(String(thread))}"]`);
  const turnEl = entry.jobId && card ? card.querySelector(`.turn[data-turn="${CSS.escape(String(entry.jobId))}"]`) : null;
  // THE STORE'S OWN COPY, when the turn cannot carry it. The console draws it at the top of the thread, keyed by the
  // gateway's prompt id, and that is the box the reader came to answer. A dead leftover is landed on its re-ask.
  const cardId = window.wtClarifyCards ? window.wtClarifyCards.idOf(entry) : String(entry.requestId || entry.key || "");
  const unplaced = card && cardId ? card.querySelector(`[data-question-unplaced="${CSS.escape(cardId)}"]`) : null;
  const storeBox = unplaced
    ? unplaced.querySelector(".turn-question") || unplaced.querySelector(".turn-question-done") || null
    : card && cardId
      ? card.querySelector(`.turn-question [data-qrequest="${CSS.escape(cardId)}"]`)?.closest(".turn-question") || null
      : null;
  const target = turnEl || unplaced || card;
  if (!target) return false;
  const open = chCore().stateOf(entry) === "open";
  const box = turnEl?.querySelector(".turn-question") || (storeBox?.classList?.contains("turn-question") ? storeBox : null);
  const live = box && !box.classList.contains("is-expired");
  if (!live) {
    // Not the box's moment: the turn is not painted yet, or the question has settled. Ring what is there once.
    if (!target._clarifyRung) {
      const r = target.getBoundingClientRect();
      if (Math.abs(r.top + r.height / 2 - window.innerHeight / 2) > 120) clarifyLandInto(target, thread);
      clarifyRung(target);
    }
    if (storeBox && open === false) clarifyRung(storeBox);
    return !open;
  }
  const rect = box.getBoundingClientRect();
  if (Math.abs(rect.top + rect.height / 2 - window.innerHeight / 2) > 120) {
    if (typeof programmaticScroll === "function") programmaticScroll();
    clarifyLandInto(box, thread);
  }
  clarifyRung(box);
  const control = box.querySelector("input[data-qpick], button.tq-choice, textarea.tq-other, button.tq-send");
  if (control && !box.contains(document.activeElement)) {
    try {
      control.focus({ preventScroll: true });
    } catch {
      control.focus();
    }
  }
  return true;
}

// The card is painted by the panel a frame or two after the row is opened (hotOpenPath rebuilds the row's detail, and
// the turns in it are drawn from the jobs read that follows), and that paint REPLACES the nodes a first landing had
// already scrolled, rung and focused. So the landing is a watchdog over the settling itself: it runs now, then every
// 150ms until the window closes, and each pass acts only on what is missing. Three seconds is long enough for the
// detail fetch on a big board and short enough that it is over before the reader's next thought.
function clarifyHistoryLandSoon(entry, thread) {
  const tick = () => {
    clarifyHistoryLand(entry, thread);
  };
  tick();
  clearInterval(clarifyHist.landTick);
  const until = Date.now() + 3000;
  clarifyHist.landTick = setInterval(() => {
    tick();
    if (Date.now() >= until) {
      clearInterval(clarifyHist.landTick);
      clarifyHist.landTick = null;
    }
  }, 150);
}

// ---- answering: one press, one answer, and the receipt in its place --------------------------------------------
/**
 * The press on a choice in an OPEN row.
 *
 * ONE ANSWER, TWO SURFACES. This posts nothing itself: it calls the page's own `answerRunQuestion`, the exact function
 * a choice on a turn's card calls, with the body this card's record spells (public/core/clarify-answer-card.js
 * `payload`). The route, the single-flight fence, the refusal sentences and the repaint of the turn's own card are
 * therefore the same code on both surfaces, and the popup holds no copy of any of them. It is what makes a card
 * answerable here when its turn cannot draw it, and what stops the two surfaces from posting two different answers.
 *
 * What is the popup's own: the RECEIPT, and only that. On an answer the row becomes the answered row it will be after
 * the next poll, carrying the answer and the time, and the waiting count drops on the same paint; the next store read
 * confirms it (and `localAnswered` keeps the receipt in front of the reader until it does). On a refusal the panel's
 * sentence is drawn in the row and the card stays answerable - a refusal is not an answer, and it never removes a card.
 */
async function clarifyHistoryAnswer(seq, value) {
  const A = chAnswer();
  const at = Number(seq) || 0;
  const entry = clarifyHist.entries.find((e) => Number(e.seq) === at) || null;
  if (!A || !entry || chCore().stateOf(entry) !== "open") return false;
  if (clarifyHist.answering.has(at)) return false;
  const said = String(value ?? "");
  // A MULTI-SELECT CARD ANSWERS AS AN ARRAY. The clarify tool decodes a JSON array for one, and a single press here is
  // the one-item array a single tick and Send posts on the turn - so the run is never handed a bare string it has to
  // guess at.
  const sent = entry.multiSelect ? [said] : said;
  const body = A.payload(entry, sent);
  const refuse = (text) => {
    clarifyHist.refusals.set(at, String(text || "the panel refused the answer, so the card is still waiting"));
    clarifyHist.answering.delete(at);
    paintClarifyHistory();
    return false;
  };
  if (!body.id) return refuse("this card names no turn to answer, so nothing was sent");
  if (typeof answerRunQuestion !== "function") return refuse("this page cannot answer from here - open the turn and answer it on the card");
  clarifyHist.refusals.delete(at);
  clarifyHist.answering.add(at);
  paintClarifyHistory();
  try {
    // The same call the turn's control makes, with `null` for the box: there is no card element to grey here, and
    // `paintQuestionFlight` already greys every copy the console is drawing.
    const out = await answerRunQuestion(body.id, body.answer, body.requestId, null);
    const verdict = A.verdict(out);
    if (!verdict.ok) {
      // THE WAIT IS OVER, NOT THE PRESS. An expired card is closed here in the same paint the turn's copy is closed
      // by: a refusal sentence under live buttons would be the second answerable copy this row exists to stop. Every
      // other refusal keeps its card, exactly as before.
      if (verdict.expired) {
        const i = clarifyHist.entries.findIndex((e) => Number(e.seq) === at);
        if (i >= 0) {
          clarifyHist.entries[i] = {
            ...clarifyHist.entries[i],
            state: "closed",
            status: "closed",
            closedWhy: "timed out",
            closedAt: new Date().toISOString(),
          };
        }
        if (A.idOf(entry)) {
          try {
            clarifyCardsAnswered(A.idOf(entry));
          } catch {
            /* the next poll moves the count */
          }
        }
        return false;
      }
      return refuse(verdict.text);
    }
    // A route that says ok without echoing the answer (an older build) still gets a receipt: the value that was sent,
    // joined the way the store joins a multi-select answer.
    if (!verdict.answer) verdict.answer = Array.isArray(sent) ? sent.join(" · ") : String(sent);
    const id = A.idOf(entry);
    if (id) clarifyHist.localAnswered.set(id, verdict);
    const done = A.answered(entry, verdict);
    const i = clarifyHist.entries.findIndex((e) => Number(e.seq) === at);
    if (i >= 0) clarifyHist.entries[i] = done;
    // The waiting count is the panel's own list, and the answer route has already dropped this card from it
    // (public/settings.js `applyQuestionAnswered`). This second call is the same function, and it is what moves the
    // count on THIS paint for a card whose record kept no prompt id (the id falls back to the record's key). A paint
    // that fails here is not the answer's problem: the record is taken, and the next poll moves the count.
    try {
      if (id) clarifyCardsAnswered(id);
    } catch {
      /* the next poll moves the count */
    }
    return true;
  } catch (e) {
    return refuse(`the answer did not reach the panel: ${String((e && e.message) || e)}`);
  } finally {
    clarifyHist.answering.delete(at);
    paintClarifyHistory();
  }
}

// ---- the re-ask: one press, one message, and the reader lands where the answer will appear -------------------------
/**
 * THE QUEUED RE-ASK GOES OUT THE WAY A TYPED NEXT INPUT DOES. The route has already recorded the press as queued, so
 * this only has to put its text where the reply queue lives: `queueReply(thread, text, [])` is the SAME function the
 * reply box uses (public/board/replies.js), so the hold is written through to the panel and the existing drain starts
 * the turn when the running one ends. Resolved at press time because public/board/replies.js is a later script than
 * this one; app.js re-exports it as window.WMApp.replies.queueReply.
 */
function chQueueReask(thread, text, record = null) {
  const replies = typeof window !== "undefined" && window.WMApp ? window.WMApp.replies : null;
  const queue = replies && typeof replies.queueReply === "function" ? replies.queueReply : typeof queueReply === "function" ? queueReply : null;
  if (!queue) return false;
  // THE RECORD TRAVELS WITH THE TEXT, so the turn this re-ask starts names the clarify record it is about (this tab,
  // another one, and the panel's replay of the held record all send the same origin). That origin keeps the turn
  // attributable in the journal and on the board; it is NOT what stops the card being read as answered - the popup does
  // not pair any turn with a card, so the re-ask turn could never answer the question even without it.
  const origin = {
    kind: "clarify-reask",
    by: "reader",
    clarifyKey: String(record?.key || "") || null,
    seq: Number(record?.seq) || null,
  };
  queue(String(thread || ""), String(text || ""), [], { origin });
  return true;
}

/**
 * The press on a CLOSED row's Re-ask button, and on the closed card a turn that ended leaves behind.
 *
 * ONE press, no second confirm: the message is posted as it is, and the server's own thread-send path starts the turn.
 * The body is the reader's line plus the question quoted from the STORED record (the server builds it from
 * `entry.question` and `entry.choices`), never from this popup's 400-character line - the trap this feature is judged
 * on. Refusals come back as sentences rather than silence: an item already re-asked or already queued, a session that
 * is gone, and a body the store could not quote.
 *
 * A thread with a LIVE run is not a refusal any more: the route answers a QUEUE receipt carrying the text and the
 * thread, this page pushes that text into the thread's reply queue through `chQueueReask` (the same `queueReply` a
 * typed next input uses), and the existing drain sends it when the run ends. The popup stays open on the queued row,
 * which names the running turn.
 *
 * The popup hands a seq; the card on a turn hands the question's stored KEY, because that card was drawn from the job
 * record and never saw the store's row. Either names the same record and the route accepts both, so the two surfaces
 * share this one function, one request shape and one landing.
 *
 * The page guards the double press twice: `clarifyHist.reasking` makes a second press a no-op before a round trip is
 * started, and the durable record in the store answers the press that a repaint put back.
 */
async function clarifyHistoryReask(target, btn = null) {
  const askedKey = typeof target === "string" ? target.trim() : "";
  const seq = Number(target) || 0;
  if (!askedKey && !seq) return false;
  const entry = askedKey
    ? clarifyHist.entries.find((e) => String(e.key || "") === askedKey) || null
    : clarifyHist.entries.find((e) => Number(e.seq) === seq) || null;
  // The record's own seq when it is known, so a press on the popup and a press on the card are one guard; a key
  // names the guard when the popup has never been opened and the store's rows are not in memory.
  const guard = Number(entry?.seq) || seq || askedKey;
  if (clarifyHist.reasking.has(guard)) return false;
  clarifyHist.reasking.add(guard);
  if (btn) {
    btn.disabled = true;
    btn.textContent = "sending…";
  }
  // The request names the record and nothing else: the server builds the quote from the store, so a body built from
  // this page's display line can never be what gets sent.
  const request = Number(entry?.seq) ? { seq: Number(entry.seq) } : askedKey ? { key: askedKey } : { seq };
  try {
    const res = await apiFetch("/api/clarify/reask", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body?.ok !== true) {
      // The refusal IS the answer: the panel's own sentence, where the reader is looking, and the row repainted from
      // the store when the refusal names a record (so the button cannot stand there offering the same send again).
      if (typeof showBanner === "function") showBanner(String(body?.error || `the re-ask was refused (HTTP ${res.status})`));
      if (body?.already || body?.code === "already_reasked" || body?.code === "already_queued") void clarifyHistoryFetch();
      return false;
    }
    const thread = String(body.thread || entry?.thread || "");
    const job = body.job && typeof body.job === "object" ? body.job : null;
    if (body.queued === true) {
      // The thread is turning, so the route kept the press as a queue entry instead of refusing it. The text it built
      // from the stored record goes into the thread's reply queue through the SAME path a typed next input takes, and
      // the reader is told which turn it waits behind. The popup stays open: its row now draws the queued record.
      const text = String(body.text || "");
      const running = (Array.isArray(body.running) ? body.running : [])
        .map((r) => `${r?.id || ""}${r?.status ? ` ${r.status}` : ""}`)
        .filter(Boolean)
        .join(", ");
      if (!text || !chQueueReask(thread, text, entry || (askedKey ? { key: askedKey } : null))) {
        if (typeof showBanner === "function") showBanner(`the panel queued that re-ask but this page has no reply queue to hold it, so nothing is waiting to be sent to ${thread}`);
        void clarifyHistoryFetch();
        return false;
      }
      if (typeof showNote === "function") {
        showNote(`queued in ${thread}${running ? ` - it sends when turn ${running} ends` : " - it sends when the running turn ends"}: the answer will appear in that turn.`);
      }
      void clarifyHistoryFetch();
      return true;
    }
    if (clarifyHist.open) clarifyHistoryClose();
    clarifyHistoryReaskLand(thread, job);
    if (typeof showNote === "function") {
      showNote(`re-asked in ${thread}${job?.id ? ` - turn ${job.id}` : ""}: the answer will appear in that turn.`);
    }
    void clarifyHistoryFetch();
    return true;
  } catch (e) {
    if (typeof showBanner === "function") showBanner(`the re-ask did not reach the panel: ${String((e && e.message) || e)}`);
    return false;
  } finally {
    clarifyHist.reasking.delete(guard);
    if (btn && btn.isConnected) {
      btn.disabled = false;
      btn.textContent = "↻ Re-ask this question";
    }
  }
}

/**
 * Land the reader where the answer will appear: the agent that asked is opened, the NEW turn is made the current page,
 * and the turn is scrolled to and ringed. The card itself is not drawn here - the run's own `clarify.request` reaches
 * `updateJob` and paints the question box through the panel's ONE pending path, which is the point of sending into the
 * asking thread rather than starting a new session.
 *
 * The card mounts a frame or two after the press (the row's detail is fetched, the turns are drawn), so this is a short
 * watchdog over the settling: it acts only on what is missing, focuses once (a second focus would fold the turn under
 * the reader) and rings once per node.
 */
function clarifyHistoryReaskLand(thread, job = null) {
  const on = String(thread || "");
  const turnId = job?.id ? String(job.id) : null;
  if (!on) return false;
  const assistant = typeof assistantSessionFor === "function" ? assistantSessionFor(on) : null;
  if (assistant) {
    if (typeof window.__assistantShowThread === "function") window.__assistantShowThread(on);
  } else if (typeof hotRowFor === "function" && typeof hotOpenPath === "function") {
    const row = hotRowFor(on);
    if (row) hotOpenPath(row);
  }
  if (state.collapsedJobs?.has(on)) state.collapsedJobs.delete(on);
  if (job && typeof updateJob === "function") updateJob(job, { scroll: false });
  if (typeof renderConversation === "function") renderConversation(on);
  let focused = false;
  const tick = () => {
    const card = document.querySelector(`.job[data-thread="${CSS.escape(on)}"]`);
    if (!card) {
      if (typeof renderJobs === "function" && !document.querySelector(`.job[data-thread="${CSS.escape(on)}"]`)) renderJobs();
      return false;
    }
    const turn = turnId ? card.querySelector(`.turn[data-turn="${CSS.escape(turnId)}"]`) : null;
    if (!turn) return false;
    if (!focused) {
      focused = true;
      // The page's own "the turn you are now in" move: it reveals the turn, folds what came before it and puts the
      // thread's end on screen. The node it drew replaces the one just measured, so the scroll waits for the next pass.
      if (turnId && typeof focusNewTurn === "function" && conversations().some((c) => c.thread === on)) {
        focusNewTurn(on, turnId);
        return true;
      }
    }
    const r = turn.getBoundingClientRect();
    if (Math.abs(r.top + r.height / 2 - window.innerHeight / 2) > 120) {
      if (typeof programmaticScroll === "function") programmaticScroll();
      clarifyLandInto(turn, on);
    }
    clarifyRung(turn);
    return true;
  };
  tick();
  clearInterval(clarifyHist.landTick);
  const until = Date.now() + 3000;
  clarifyHist.landTick = setInterval(() => {
    tick();
    if (Date.now() >= until) {
      clearInterval(clarifyHist.landTick);
      clarifyHist.landTick = null;
    }
  }, 150);
  return true;
}

// ---- place and size, remembered ---------------------------------------------------------------------------------
function chZoom() {
  const z = parseFloat(getComputedStyle(document.documentElement).zoom);
  return Number.isFinite(z) && z > 0 ? z : 1;
}

function chSpace() {
  const vw = Math.max(1, Math.round(window.innerWidth));
  const vh = Math.max(1, Math.round(window.innerHeight));
  return { z: chZoom(), vw, vh, roomW: Math.max(1, vw - CH_MARGIN * 2), roomH: Math.max(1, vh - CH_MARGIN * 2) };
}

function clampClarifyRect(g, { max = true } = {}) {
  const { vw, vh, roomW, roomH } = chSpace();
  const w = max
    ? Math.min(Math.max(Math.round(g.w), CH_MIN_W), CH_MAX_W, roomW)
    : Math.min(Math.max(Math.round(g.w), CH_MIN_W), roomW);
  const h = max
    ? Math.min(Math.max(Math.round(g.h), CH_MIN_H), CH_MAX_H, roomH)
    : Math.min(Math.max(Math.round(g.h), CH_MIN_H), roomH);
  const x = Math.min(Math.max(Math.round(g.x), CH_MARGIN), Math.max(CH_MARGIN, vw - w - CH_MARGIN));
  const y = Math.min(Math.max(Math.round(g.y), CH_MARGIN), Math.max(CH_MARGIN, vh - h - CH_MARGIN));
  return { x, y, w, h };
}

function paintClarifyRect(g) {
  const pop = clarifyHist.el;
  if (!pop) return;
  const { z } = chSpace();
  pop.style.left = `${Math.round(g.x / z)}px`;
  pop.style.top = `${Math.round(g.y / z)}px`;
  pop.style.right = "auto";
  if (!chGeo.sized) return;
  pop.style.width = `${Math.round(g.w / z)}px`;
  pop.style.height = `${Math.round(g.h / z)}px`;
  pop.style.maxHeight = "none";
}

function clearClarifyRect() {
  const pop = clarifyHist.el;
  if (!pop) return;
  chGeo.rect = null;
  chGeo.sized = false;
  pop.style.width = "";
  pop.style.height = "";
  pop.style.maxHeight = "";
}

function clarifyHistoryStoredRect() {
  try {
    const raw = JSON.parse(localStorage.getItem(CH_RECT_KEY) || "null");
    if (!raw || typeof raw !== "object") return null;
    const r = { x: Number(raw.x), y: Number(raw.y), w: Number(raw.w), h: Number(raw.h) };
    return ["x", "y", "w", "h"].every((k) => Number.isFinite(r[k])) ? r : null;
  } catch {
    return null;
  }
}

function clarifyHistoryForgetRect() {
  try {
    localStorage.removeItem(CH_RECT_KEY);
  } catch {
    /* a private window may refuse the write; the popup still works, it just will not remember */
  }
}

function clarifyHistoryRememberRect(g) {
  try {
    localStorage.setItem(CH_RECT_KEY, JSON.stringify(g));
  } catch {
    /* see above */
  }
}

// Does the remembered rectangle still fit THIS window (after a resize or a raised zoom)? A panel restored off the edge
// is worse than no memory, so a stored rect that no longer fits is dropped rather than quietly clamped.
function clarifyHistoryStoredFits(r) {
  if (!r) return false;
  const { vw, vh } = chSpace();
  return r.w >= CH_MIN_W && r.h >= CH_MIN_H && r.x >= 0 && r.y >= 0 && r.x + r.w <= vw && r.y + r.h <= vh;
}

// Place it: the reader's remembered rectangle when it still fits, otherwise under the button at a width that fits a
// 768-wide window (the brief's narrow case) without touching either edge.
function clarifyHistPlace() {
  const pop = clarifyHistoryPopEl();
  const stored = clarifyHistoryStoredRect();
  const { vw, vh } = chSpace();
  if (clarifyHistoryStoredFits(stored)) {
    chGeo.rect = stored;
    chGeo.sized = true;
    const g = clampClarifyRect(stored);
    chGeo.rect = g;
    paintClarifyRect(g);
    return;
  }
  chGeo.sized = false;
  chGeo.rect = null;
  clearClarifyRect();
  pop.style.width = `${Math.min(560, Math.max(CH_MIN_W, vw - CH_MARGIN * 2))}px`;
  const btn = document.getElementById("btn-clarify");
  const r = btn?.getBoundingClientRect?.();
  const h = pop.offsetHeight || 380;
  let x = r ? Math.round(r.right - pop.offsetWidth) : CH_MARGIN;
  let y = r ? Math.round(r.bottom + CH_GAP) : CH_MARGIN;
  x = Math.min(Math.max(x, CH_MARGIN), Math.max(CH_MARGIN, vw - pop.offsetWidth - CH_MARGIN));
  y = Math.min(Math.max(y, CH_MARGIN), Math.max(CH_MARGIN, vh - h - CH_MARGIN));
  const { z } = chSpace();
  pop.style.left = `${Math.round(x / z)}px`;
  pop.style.top = `${Math.round(y / z)}px`;
  pop.style.right = "auto";
}

function chGestureStart(e, kind) {
  if (e.button != null && e.button !== 0) return;
  const pop = clarifyHistoryPopEl();
  const r = pop.getBoundingClientRect();
  const start = { x: e.clientX, y: e.clientY, w: r.width, h: r.height, left: r.left, top: r.top };
  chGeo[kind] = { start, moved: false, pointer: e.pointerId };
  chGeo.rect = { x: r.left, y: r.top, w: r.width, h: r.height };
  chGeo.sized = true;
  pop.classList.add(kind === "resize" ? "is-resizing" : "is-dragging");
  try {
    pop.setPointerCapture?.(e.pointerId);
  } catch {
    /* a pointer that cannot be captured still tracks on the window */
  }
  e.preventDefault();
}

function chGestureMove(e) {
  const kind = chGeo.drag ? "drag" : chGeo.resize ? "resize" : null;
  if (!kind) return;
  const g = chGeo[kind];
  if (!g) return;
  const dx = e.clientX - g.start.x;
  const dy = e.clientY - g.start.y;
  if (!g.moved && Math.abs(dx) < CH_SLOP && Math.abs(dy) < CH_SLOP) return;
  g.moved = true;
  const base = chGeo.rect || { x: g.start.left, y: g.start.top, w: g.start.w, h: g.start.h };
  const next =
    kind === "resize"
      ? clampClarifyRect({ x: base.x, y: base.y, w: g.start.w + dx, h: g.start.h + dy })
      : clampClarifyRect({ x: g.start.left + dx, y: g.start.top + dy, w: base.w, h: base.h }, { max: false });
  chGeo.rect = next;
  paintClarifyRect(next);
}

function chGestureEnd() {
  const kind = chGeo.drag ? "drag" : chGeo.resize ? "resize" : null;
  if (!kind) return;
  const g = chGeo[kind];
  chGeo[kind] = null;
  const pop = clarifyHist.el;
  pop?.classList.remove("is-dragging", "is-resizing");
  if (!g?.moved) return;
  if (chGeo.rect) clarifyHistoryRememberRect(chGeo.rect);
}

// A window that changed size can leave a remembered panel off the edge: re-place it when it still fits, otherwise drop
// back to the default under the button. Only while the popup is open and only if the reader moved or sized it.
function clarifyHistoryReposition() {
  if (!clarifyHist.open) return;
  const stored = clarifyHistoryStoredRect();
  if (!clarifyHistoryStoredFits(stored)) {
    clarifyHistoryForgetRect();
    clarifyHistPlace();
    return;
  }
  const g = clampClarifyRect(stored);
  chGeo.rect = g;
  chGeo.sized = true;
  paintClarifyRect(g);
}
