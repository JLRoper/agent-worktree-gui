// board/question.js - the agent's own question (the `clarify` tool): the reader's picks and drafts, the box's
// saved look, the card's parts, the page's one question clock, the answer and hand-off paths, and the landing that
// brings a parked card to the reader. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is 13,435 lines in one lane, and docs/reports/app-js-module-map-2026-12-22.html
// ranks this block cut 3 of its six, for queue row 1361: 508 lines for one outbound name. It is a MOVE, not a module
// conversion - not one body was rewritten and not one call site was touched. The shape is cut 1's
// (public/board/banner.js, row 1450): a classic script loaded before app.js, its top-level declarations page-wide,
// and one window.WMApp door in app.js that re-exports the same names.
//
// WHAT IS HERE
//
//   the reader's state   questionPicks, questionDrafts, questionMoreOpen, questionReaskOpen and questionFlights: the
//                        picks and the typed answer survive a repaint, the two view folds survive a poll, and one
//                        answer per question rather than one per click.
//   the box's look       Q_LOOK_KEY, Q_TINTS, Q_SIZE_MIN, Q_SIZE_MAX, Q_SIZE_DEFAULT, Q_WIDTH_MIN, Q_WIDTH_MAX,
//                        qLook, qLookState, paintQLook, paintBrowserName, questionBrowser and browserName: the
//                        Settings > Display row's values, read once at load and painted in place, and the name of the
//                        browser a file link opens in. The row that writes them stays in public/settings-window.js and
//                        public/settings.js.
//   the card's parts     questionFlightKey, questionInFlight, questionHead, questionBase, questionLinks,
//                        questionShape and questionOwner: the chip on the recommended choice, the four-direction
//                        strip, the Links block and the hand-off row. The renderers that draw them are
//                        public/turn-question.js, an earlier cut.
//   the view folds       toggleQuestionBody and toggleQuestionReask: a fold only, nothing sent.
//   the clock            cardWindowOver, clockLabel, fmtLeft and tickQuestionClocks: the page's one question tick,
//                        the deadline it reads off each bar, and the words a countdown uses. The tick is registered on
//                        the page's one clock in app.js.
//   the answer path      questionCardsFor, paintQuestionFlight, forgetQuestionScratch, answerRunQuestion and
//                        askOwnerQuestion: every copy of a card found by its request id, the greyed controls of a
//                        flight, and the one place that posts an answer or a hand-off.
//   the landing          parkLanded, landParkBlock, landClarifyQuestion and landApprovalBlock: a card that has just
//                        parked is brought to the reader once, and an approval lands the same way, because both stop
//                        the agent until the reader answers.
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   $, esc, absoluteFileTarget and fileBaseAttr (public/core/dom-format.js), apiFetch (public/core/transport.js),
//   RECOMMENDED_RE and WINDOW_OVER_NOTE (public/turn-question.js), showBanner (public/board/banner.js),
//   applyQuestionAnswered and applyQuestionClosed (public/settings.js), renderConversation and renderJobs
//   (public/board/conversation.js), placedNodes (public/board/console-rows.js), programmaticScroll
//   (public/board/job-line.js), and the two globals wtTurnFold and wtClarifyAnswerCard. Nothing from app.js: the band
//   reads no `state` and no app.js binding, at load or after, which is what makes it liftable.
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: a top-level `function`
// here is a window property and a top-level `const` or `let` is a binding every other script reads by bare name. The
// page loads this file after /board/banner.js (which defines showBanner) and BEFORE /app.js, which calls these names
// by bare name and re-exports them on window.WMApp.question. It has to sit before app.js: app.js builds that door
// while it loads, so a later tag would leave the door reading names still in their temporal dead zone. It declares
// only: its one load-time read is qLookState's qLook() over localStorage, and it registers no listener and reads no
// app.js binding.
//
// RE-MEASURED ON 6f958778. The card names 2,637-3,144 (508 lines) at 13,552. Measured on this base, the band's own
// span is 2,655-3,161, 507 lines, 40 top-level names: the card's 508 counts the separator blank at 2,637 above the
// section comment, and that blank stays in app.js. The 507 lines here are byte-identical to the base span: LF
// sha256 f1f30a932a2d3369028c3b050536da7d818506d6b85bc8eea34027d12ce65217 (CRLF in the checkout:
// 06103399bf0c53446790a4470149b39870ba6bd6237c008c7823aa6000b5c5a3). Two notes that record earlier moves
// (RECOMMENDED_RE and the card's renderers, both to public/turn-question.js) sit inside the band and travelled with
// it; they are the band's own bytes, not new text.

// ---- the agent's own question (the `clarify` tool) ---------------------------------------
// Same place as an approval — under the console of the turn that is parked on it — but a different
// thing: there is no command to judge, the prompt is a sentence to read, and the answers are full
// sentences. Light purple, not amber, so "answer me" and "allow this" never read as one interruption.
//
// A URL in the question is a LINK, not text: a question that names a report is answered by reading it,
// and a reader who has to copy a path out of a card has already lost the point. `linkifyText` escapes
// first and then wraps the http(s) URLs (public/core/dom-format.js), so the anchor carries the panel's
// one link affordance and `data-open-url`, which the page's own click handler turns into a POST
// /api/open-url - the OS browser opens the page instead of this tab navigating away from the board.
//
// The reader's picks (multi-select) and their typed "Other" answer survive a repaint: the card is
// rebuilt from a poll the moment anything else about the turn changes, and losing a half-made
// selection to that is the same bug as losing a draft.
const questionPicks = new Map(); // `${turnId}${copy}` -> Set(choice index)
const questionDrafts = new Map(); // `${turnId}${copy}` -> typed answer
// Which question bodies the reader has opened with "Show the rest". A long question is drawn in a bounded scroll
// box so the choices below it stay reachable; opening it is a VIEW state, not an answer, and it survives the
// repaint that a board poll would otherwise use to close the text again.
const questionMoreOpen = new Set(); // `${turnId}${copy}`
// Which re-ask lines the reader has opened. A question the store records a re-ask for folds to ONE line (the card's
// own rule, public/turn-question.js); opening it again is a VIEW state, keyed by the question's stored key, so a board
// poll cannot fold a card the reader just opened, and the header popup folding the same card cannot reopen it.
const questionReaskOpen = new Set();
// One answer per QUESTION, not one per click and not one per card. The key is the gateway's request id when
// the prompt names one, so two copies of the same question (the worktree session and the assistant session)
// share a single flight; a prompt with no id falls back to the turn, which is the finest identity it has.
const questionFlights = new Map(); // questionFlightKey() -> { turnId, requestId, at } while a POST is in flight
function questionFlightKey(turnId, requestId) {
  const rid = String(requestId || "").trim();
  return rid ? `request:${rid}` : `turn:${turnId || ""}`;
}
function questionInFlight(turnId, requestId) {
  return questionFlights.get(questionFlightKey(turnId, requestId)) || null;
}
// RECOMMENDED_RE moved to public/turn-question.js, where questionEnded and questionAnswered read it; the
// chip below reads it by bare name from the page's one global scope.

// The tool marks its best choice by suffixing the label; the card draws that as a chip. The chip goes BEFORE
// the label, not after it: on a wide card the text block stops at a readable measure, and a trailing chip
// then floats in the empty right-hand space looking like it belongs to nothing. Leading, it is part of the
// label's first line and stays next to what it marks at any width.
function questionHead(choice) {
  const m = RECOMMENDED_RE.exec(String(choice));
  if (!m) return `<span class="tq-text">${esc(choice)}</span>`;
  return `<span class="tq-rec">recommended</span><span class="tq-text">${esc(m[1])}</span>`;
}

// ---- the question box's look (Settings > Display) ------------------------------------------------
// The box is a signal, so how it reads is the reader's: tint, type size, how tightly the answer rows are
// packed, and whether the typed answer box is offered at all. All of it lives in this browser like every
// other Display row. The tint is a CLASS on :root (one rule set per hue in style.css), the size is one
// variable — so the Settings sample and a live card are literally the same rules, not a drawing of them.
const Q_LOOK_KEY = "wm.qLook";
const Q_TINTS = ["violet", "sky", "mint", "rose", "slate"];
const Q_SIZE_MIN = 11;
const Q_SIZE_MAX = 18;
const Q_SIZE_DEFAULT = 13;
// Question width: 0 means "the console's own box" (the default), any other value is a pixel cap.
const Q_WIDTH_MIN = 0;
const Q_WIDTH_MAX = 2400;

function qLook() {
  const out = { tint: "violet", size: Q_SIZE_DEFAULT, width: 0, compact: false, typed: true };
  let raw = null;
  try {
    raw = JSON.parse(localStorage.getItem(Q_LOOK_KEY) || "null");
  } catch {
    raw = null;
  }
  if (raw && typeof raw === "object") {
    if (Q_TINTS.includes(raw.tint)) out.tint = raw.tint;
    const size = Number(raw.size);
    if (Number.isFinite(size)) out.size = Math.min(Q_SIZE_MAX, Math.max(Q_SIZE_MIN, size));
    const width = Number(raw.width);
    if (Number.isFinite(width)) out.width = Math.min(Q_WIDTH_MAX, Math.max(Q_WIDTH_MIN, width));
    if (typeof raw.compact === "boolean") out.compact = raw.compact;
    if (typeof raw.typed === "boolean") out.typed = raw.typed;
  }
  return out;
}

// Read once, so a card rendered before anyone opens Settings still uses the saved look.
let qLookState = qLook();

// The browser a FILE link opens in: the machine's registered default, behind lib/open-url.js's ladder, asked once per
// page load (GET /api/open-file) and named on the card. `null` until the answer lands, and "your browser" is what the
// card says then - the honest label for a fact the page has not been told yet, and the same label on a machine whose
// registry names no browser at all (the ladder then falls through rundll32 and explorer.exe).
let questionBrowser = null;

const browserName = () => questionBrowser || "your browser";

// The tree a question's relative file targets belong to. lib/jobs.js writes the asking turn's own cwd/worktree onto
// the question record as `base` when the prompt arrives; this is the only place the page reads it, and the click sends
// it back so the route resolves against that tree rather than guessing a project root. It sits beside `browserName`
// because both are the two facts a file anchor needs, and both live outside the card's own repaint.
function questionBase(q) {
  const base = String(q?.base || "").trim();
  return base ? base.replace(/\\/g, "/").replace(/\/+$/, "") : "";
}

// The browser's own name, written into every card already on the page when the answer arrives. In place, like
// paintQLook: the card is not rebuilt for a label, and a reader typing into one keeps the caret.
function paintBrowserName() {
  for (const el of document.querySelectorAll("[data-browser-name]")) el.textContent = browserName();
}

function paintQLook(look = qLookState) {
  const size = $("q-size");
  // Never rewrite the box the reader is typing into: a clamp lands on `change`, not on every keystroke.
  if (size && document.activeElement !== size) size.value = String(look.size);
  const width = $("q-width");
  if (width && document.activeElement !== width) width.value = String(look.width);
  for (const btn of document.querySelectorAll("[data-q-width-set]")) {
    btn.classList.toggle("on", (Number(btn.dataset.qWidthSet) || 0) === look.width);
  }
  const compact = $("q-compact");
  if (compact) compact.checked = look.compact;
  const typed = $("q-typed");
  if (typed) typed.checked = look.typed;
  for (const btn of document.querySelectorAll("[data-q-tint]")) {
    btn.classList.toggle("on", btn.dataset.qTint === look.tint);
    btn.setAttribute("aria-pressed", btn.dataset.qTint === look.tint ? "true" : "false");
  }
}

// The Links section: a RESERVED block on every question card that came with links, one anchor per link, between the
// question and its choices. Reserved means the same place on every card and the same head, so a reader learns where to
// look - and nothing at all when a question carries none, which is why the plain-text card reads exactly as before.
//
// A URL is opened by the panel (data-open-url, POST /api/open-url) and a file by the panel's own ladder
// (data-open-file, POST /api/open-file, lib/open-url.js), never by this page navigating: the panel is what knows the
// reader's registered browser, and a `file:` navigation inside the page would be blocked by the browser anyway.
function questionLinks(q) {
  const links = (Array.isArray(q?.links) ? q.links : []).filter((l) => l && l.target);
  if (!links.length) return "";
  const base = questionBase(q);
  const rows = links
    .map((l) => {
      if (l.kind === "url") {
        return `<a class="tq-link" href="${esc(l.target)}" target="_blank" rel="noreferrer noopener" data-open-url="${esc(l.target)}" title="open ${esc(l.target)} in your browser">${esc(l.label || l.target)}<span class="tq-link-where mono">${esc(l.target)}</span></a>`;
      }
      // Same rule as the question row (public/core/dom-format.js `fileAnchor`): a relative target with no base is not
      // an anchor. The row keeps the label and says why, instead of offering a click that answers "no such file".
      if (!absoluteFileTarget(l.target) && !base) {
        return `<div class="tq-link is-relative"><span class="tq-link-relative">${esc(l.label || l.target)}</span><span class="tq-link-where mono">${esc(l.target)} · relative path, not a link</span></div>`;
      }
      return `<a class="tq-link" href="#" data-open-file="${esc(l.target)}"${fileBaseAttr(l.target, base)} title="open ${esc(l.target)} in ${esc(browserName())}">${esc(l.label || l.target)}<span class="tq-link-where mono">${esc(l.target)}</span></a>`;
    })
    .join("");
  // The browser is named once, in the head: every file anchor in this section goes to the same one, and repeating it
  // on four rows would be four times the noise for one fact.
  return `<div class="tq-links">
    <div class="tq-links-head mono">Links <span class="tq-links-browser">· file links open in <span data-browser-name>${esc(browserName())}</span></span></div>
    ${rows}
  </div>`;
}

// The four-direction strip: ONE line under the question, on every card that offers choices, saying what shape the
// card has. It is a MEASUREMENT, never a gate: a card whose choices are missing a direction (or whose recommended
// choice is not first) still raises, answers and settles exactly as before. The sentence is built server-side by
// lib/clarify-shape.js and travels on `question.shape.line`, so the card, the history and a test read one wording;
// this function only draws it. A card with no choices draws nothing: it offers no directions to be short of.
function questionShape(q) {
  const shape = q && typeof q.shape === "object" ? q.shape : null;
  const line = String(shape?.line || "").trim();
  const warning = String(shape?.warning || "").trim();
  if (!warning && (!line || !(Number(shape?.count) > 0))) return "";
  const why = String(shape?.why || "").trim();
  const strip = line && Number(shape?.count) > 0
    ? `<div class="tq-shape${shape.ok ? " is-complete" : ""}" data-q-shape title="${esc(why || line)}">${esc(line)}</div>`
    : "";
  // A SECOND bad ask is raised rather than bounced, so the card says why it is ugly: the warning is the gate's own
  // sentence (lib/clarify-shape.js `checkAsk`), drawn on its own row and never hidden behind the shape tooltip.
  const warn = warning
    ? `<div class="tq-shape is-warning" data-q-warning title="${esc(why || warning)}">${esc(warning)}</div>`
    : "";
  return `${strip}${warn}`;
}

// THE PERMANENT HAND-OFF, drawn as one row beside the four directions and never counted as one. It is outside
// `.tq-choices` on purpose: it carries no `data-qvalue`, the shape strip never sees it, and a press of it can never be
// recorded as the reader's answer. It is drawn on EVERY live card, including a free-text one, and when the card cannot
// be handed on it is drawn disabled with the reason in its title rather than vanishing.
//
// The whole row is a read of `q.ownerAsk`, which the server writes at the raise and updates in place, so this function
// needs no state of its own and the two copies of the card cannot disagree about who is deciding.
function questionOwner(q, turn, copy = "") {
  const owner = q && typeof q.ownerAsk === "object" && q.ownerAsk ? q.ownerAsk : null;
  if (!owner) return "";
  const state = String(owner.state || "ready");
  const name = String(owner.name || "the owner");
  const asked = state === "asked";
  const offered = asked || owner.offered !== false;
  const line = String(owner.line || (owner.offered === false ? owner.why : "") || "").trim();
  const label = asked ? "Take it back" : `Ask ${name} to decide`;
  const why = asked
    ? `the card is with ${name}; press this to take it back and answer it yourself`
    : offered
      ? `hand this card to ${name}, which decides and answers it - your own answers stay live while it decides`
      : String(owner.why || "this card cannot be handed on");
  const action = asked ? "back" : "ask";
  return `<div class="tq-owner-row${asked ? " is-deciding" : ""}">
    <button type="button" class="tq-owner${asked ? " is-deciding" : ""}" data-qowner="${esc(turn.id)}" data-qcopy="${esc(copy)}" data-qrequest="${esc(q.requestId || "")}" data-qowner-action="${action}"${offered ? "" : " disabled"} title="${esc(why)}">${esc(label)}</button>
    ${line ? `<span class="tq-owner-line" data-qowner-line>${esc(line)}</span>` : ""}
  </div>`;
}

// THE QUESTION RENDERERS MOVED OUT OF THIS FILE. fmtCount, questionCutNote, questionEnded, questionPrompt and
// questionAnswered are public/turn-question.js now, with the constants and the clock they own
// (QUESTION_LONG_CHARS and WINDOW_OVER_NOTE and fmtClock, each cut where it stood), loaded by
// public/index.html BEFORE this file and before /board/conversation.js, which calls questionPrompt and
// questionEnded by bare name. WHY: a settings row and a clarify fix could not be worked without colliding in
// this file, and two rows did. It was a move, not a rewrite: not one body changed and no call site changed,
// and tools/split-proof.mjs compares the five bodies against the app.js they were cut from, byte for byte.

// Open or fold one question's body, on every copy of its card. A view toggle only: it sends nothing, changes no
// pick and greys no control. The state lives in `questionMoreOpen` so the next repaint draws the card the way the
// reader left it, rather than folding a question they had just opened.
function toggleQuestionBody(turnId, copy = "") {
  const key = `${turnId}${copy}`;
  const open = !questionMoreOpen.has(key);
  if (open) questionMoreOpen.add(key);
  else questionMoreOpen.delete(key);
  for (const btn of document.querySelectorAll("[data-qmore]")) {
    if (String(btn.dataset.qmore || "") !== String(turnId) || String(btn.dataset.qcopy || "") !== String(copy)) continue;
    const body = btn.closest(".turn-question")?.querySelector("[data-qbody]");
    if (body) {
      body.classList.toggle("is-bounded", !open);
      // A FOLDED BODY HAS TWO HALVES in the DOM: the squeezed view and the stored text. Both are already drawn,
      // so the press only moves `hidden` and no text is re-linked or re-escaped on the way.
      const collapsed = body.querySelector("[data-qcollapsed]");
      const full = body.querySelector("[data-qfull]");
      if (collapsed) collapsed.hidden = open;
      if (full) full.hidden = !open;
    }
    btn.textContent = open ? "Show less" : "Show the rest";
    btn.setAttribute("aria-expanded", String(open));
  }
}

// OPEN OR FOLD ONE CARD'S RE-ASK LINE, on the card that holds it. A view toggle only: it sends nothing and changes no
// record - the STORE decided the card is folded, and `questionReaskOpen` only decides whether the reader is looking at
// the full trace. The card is redrawn from the state (renderConversation) rather than patched in place, because the
// folded line and the full card are two different sentences and a repaint has to draw whichever the state names.
function toggleQuestionReask(key) {
  const wanted = String(key || "").trim();
  if (!wanted) return;
  const open = !questionReaskOpen.has(wanted);
  if (open) questionReaskOpen.add(wanted);
  else questionReaskOpen.delete(wanted);
  const node = document.querySelector(`[data-qreaskline="${CSS.escape(wanted)}"]`);
  const thread = String(node?.closest?.("[data-thread]")?.dataset?.thread || "").trim();
  if (thread && typeof renderConversation === "function") renderConversation(thread);
  else if (typeof renderJobs === "function") renderJobs();
}

// WINDOW_OVER_NOTE moved to public/turn-question.js, with the card that says it. The tick below reads it by
// bare name, exactly as before the move.

function cardWindowOver(card) {
  const clock = card && card.querySelector("[data-q-clock]");
  const deadline = Number(clock && clock.dataset.qDeadline) || 0;
  return Boolean(deadline) && deadline - Date.now() <= 0;
}

// What a countdown says at a given moment. ONE function, read by the card's first paint and by the page's tick
// below, so the two cannot word the same instant differently ("~0s left" against "time is up" was the drift that
// makes a reader stop believing the number). It lives beside the card that reads it, and the card's own tests slice
// from `questionPrompt` to the comment below, so both halves run the shipped helper rather than a copy.
function clockLabel(leftMs) {
  return leftMs <= 0 ? "time is up" : `~${fmtLeft(leftMs)} left`;
}

// "~49m left", "~90s left": the countdown is an estimate, so it carries the panel's tilde.
function fmtLeft(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// One clock for the page, not one interval per card: every countdown already carries its deadline, so the
// tick only repaints the bars that are on screen and a repaint or a board poll never has to drive it.
//
// When a clock reaches zero the card STOPS OFFERING AN ANSWER, here and not only at the next repaint: the
// gateway has given up on that wait by then, so a press could only come back refused. The controls are the ones
// `questionPrompt` greys while an answer is in flight, so the two states cannot look different to a reader.
function tickQuestionClocks() {
  const now = Date.now();
  for (const el of placedNodes("[data-q-clock]")) {
    const deadline = Number(el.dataset.qDeadline) || 0;
    const windowMs = Number(el.dataset.qWindow) || 0;
    if (!deadline || !windowMs) continue;
    const left = deadline - now;
    const pct = Math.max(0, Math.min(100, (left / windowMs) * 100));
    const fill = el.querySelector(".tq-timer > span");
    if (fill) fill.style.width = `${pct.toFixed(2)}%`;
    const label = el.querySelector(".tq-left");
    if (label) label.textContent = clockLabel(left);
    el.classList.toggle("is-low", pct <= 12);
    el.classList.toggle("is-over", left <= 0);
    if (left <= 0) {
      const card = el.closest(".turn-question");
      if (!card) continue;
      for (const ctl of card.querySelectorAll("input[data-qpick], button.tq-choice, textarea.tq-other, button.tq-send")) {
        ctl.disabled = true;
      }
      const note = card.querySelector("[data-qnote]");
      if (note && !note.dataset.qnoteOver) {
        note.dataset.qnoteOver = "1";
        note.textContent = WINDOW_OVER_NOTE;
      }
    }
  }
}

// questionAnswered moved to public/turn-question.js with the rest of the card: the answered line and the
// closed record's dead card are drawn from there now.


// Every card that draws this question, on every surface. The gateway's request id is the identity that
// both the worktree session and the assistant session carry, so a match there is the same question even
// when the two cards are drawn from different turns; a prompt with no id is matched on its turn instead.
function questionCardsFor(turnId, requestId) {
  const rid = String(requestId || "").trim();
  const cards = new Set();
  if (rid) {
    for (const el of document.querySelectorAll("[data-qrequest]")) {
      if (String(el.dataset.qrequest || "") !== rid) continue;
      const card = el.closest(".turn-question");
      if (card) cards.add(card);
    }
  }
  const turn = String(turnId || "");
  if (turn) {
    for (const el of document.querySelectorAll("[data-question-for]")) {
      if (!String(el.dataset.questionFor || "").startsWith(turn)) continue;
      cards.add(el);
    }
  }
  return cards;
}

// Grey (or un-grey) every control on every copy of one question, and say what is happening. `disabled`
// is set on the element itself as well as through the class, so a repaint that has not run yet and a
// pointerup that lands on a stale button both see a control that cannot send.
function paintQuestionFlight(turnId, requestId, mode, text = "") {
  const sending = mode === "sending";
  for (const card of questionCardsFor(turnId, requestId)) {
    card.classList.toggle("is-sending", sending);
    if (sending) card.setAttribute("aria-busy", "true");
    else card.removeAttribute("aria-busy");
    // A card whose window is spent stays shut: re-enabling it here would put a live button back on a wait the
    // gateway has already given up on, which is exactly what the countdown exists to prevent.
    const over = cardWindowOver(card);
    for (const el of card.querySelectorAll("button, textarea, input")) el.disabled = sending || over;
    // The note is where "sending" is SAID, and it is set here as well as at render time: a press repaints nothing,
    // so a card waiting for the next snapshot would otherwise show dead controls with no reason for them.
    const note = card.querySelector("[data-qnote]");
    if (note) note.textContent = sending ? "sending your answer, one moment..." : over ? WINDOW_OVER_NOTE : note.dataset.qnote || "";
    const warn = card.querySelector("[data-qwarn]");
    if (warn) warn.textContent = sending ? "" : mode === "error" ? text : "";
  }
}

function forgetQuestionScratch(turnId) {
  for (const k of [...questionPicks.keys()]) if (k.startsWith(turnId)) questionPicks.delete(k);
  for (const k of [...questionDrafts.keys()]) if (k.startsWith(turnId)) questionDrafts.delete(k);
}

// Answer a question a run is parked on. One path for a clicked choice, a typed answer and a multi-select
// batch, so there is exactly one place that posts and one place that reports a refusal. The Clarify popup
// answers through this same function (public/clarify-history.js `clarifyHistoryAnswer`), which is what makes
// a card answerable from the header even when its turn cannot draw it - and what keeps the two surfaces from
// posting two different answers for one decision. It therefore RETURNS the outcome: {ok, answer, mode} on an
// answer, and {ok:false, code, error} on a refusal, so a caller that is not the card can draw its own receipt.
async function answerRunQuestion(turnId, answer, requestId, box) {
  const key = questionFlightKey(turnId, requestId);
  // One answer per question, not one per click: the first press owns the flight, and the click that often
  // follows a pointerup - or a second choice on either surface - is refused until the POST settles. A
  // refusal clears it, so the reader can answer again.
  if (questionFlights.has(key)) return { ok: false, code: "answer_in_flight", error: "an answer for this question is already on its way to the gateway" };
  questionFlights.set(key, { turnId, requestId: String(requestId || ""), at: Date.now() });
  paintQuestionFlight(turnId, requestId, "sending");
  try {
    const card = box?.closest(".job");
    // THE BODY IS THE SHARED MODULE'S, not this function's: public/core/clarify-answer-card.js spells the
    // {id, answer, requestId} a choice posts, and the popup builds the same body through it. The fallback is
    // the same shape, for a tab running a page older than that module.
    const one =
      typeof wtClarifyAnswerCard !== "undefined" && wtClarifyAnswerCard && typeof wtClarifyAnswerCard.payload === "function"
        ? wtClarifyAnswerCard.payload({ jobId: turnId, requestId }, answer)
        : { id: turnId, answer, requestId: requestId || null };
    const res = await apiFetch("/api/jobs/answer", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(one),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.ok) {
      // WHAT THE REFUSAL MEANS, not what the gateway called it. public/core/clarify-answer-card.js `verdict` turns the
      // route's reply into words and knows the one refusal that ends the wait (`expired`); the popup reads the same
      // function, so the two surfaces cannot disagree about the same body.
      const V = typeof wtClarifyAnswerCard !== "undefined" && wtClarifyAnswerCard ? wtClarifyAnswerCard : null;
      const v = V && typeof V.verdict === "function" ? V.verdict(out) : null;
      const text = v ? v.text : out.error || `could not answer (HTTP ${res.status})`;
      if (v && v.expired) {
        // THE WAIT IS OVER: close every copy of the card here and now, as an answer does. Leaving it drawn with the
        // sentence under it is the second press the reader was able to make on a question nobody is waiting for.
        forgetQuestionScratch(turnId);
        applyQuestionClosed(turnId, requestId, "timed out");
        return { ...out, ok: false, expired: true, code: v.code, error: text };
      }
      paintQuestionFlight(turnId, requestId, "error", text);
      if (!questionCardsFor(turnId, requestId).size && card) showBanner(`answer: ${text}`);
      return { ...out, ok: false, error: text };
    }
    // The route said ok, so the question is settled server side: clear the box here and now, on every
    // surface, instead of leaving a dead card until the next snapshot or job event arrives.
    forgetQuestionScratch(turnId);
    applyQuestionAnswered(turnId, requestId, out.answer ?? answer);
    return { ok: true, answer: out.answer ?? answer, mode: out.mode || "", by: out.by || "reader" };
  } catch (err) {
    paintQuestionFlight(turnId, requestId, "error", `could not answer: ${err.message}`);
    return { ok: false, error: `could not answer: ${err.message}` };
  } finally {
    questionFlights.delete(key);
  }
}

// Hand a parked card to its owner, or take it back. NOT an answer: it posts to the hand-off route, which writes the
// record and wakes the owner, and it never posts a choice. Its own flight key (`owner:`) keeps it out of the answer
// flight, because the two are different acts and a press of one must not disable the other.
async function askOwnerQuestion(turnId, requestId, action) {
  const key = `owner:${questionFlightKey(turnId, requestId)}`;
  if (questionFlights.has(key)) return;
  questionFlights.set(key, { turnId, requestId: String(requestId || ""), at: Date.now(), owner: true });
  try {
    const res = await apiFetch("/api/jobs/ask-owner", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: turnId, requestId: requestId || null, action: action === "back" ? "back" : "ask" }),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.ok) {
      showBanner(`owner: ${out.error || `could not hand this card on (HTTP ${res.status})`}`);
      return;
    }
    // The server emitted the job, so the next snapshot repaints every copy with the new state. Nothing is cleared here:
    // the card is NOT answered, and the reader's own controls stay live for the whole wait.
  } catch (err) {
    showBanner(`owner: could not hand this card on: ${err.message}`);
  } finally {
    questionFlights.delete(key);
  }
}

// fmtClock moved to public/turn-question.js, where the two closed-question cards read it. board/approvals.js
// calls it by bare name too, as its own header has always said.


// A question that has just parked is brought to the reader: the card may be pages down a long board, the reader may
// be reading another row, and a badge changing in the header is not the question arriving. ONE landing per prompt
// (by the gateway's own request id), and only when the box is not already on screen - a landing that re-fires on every
// frame would fight the reader's scroll for as long as the question stays open.
//
// BOTH PARKS LAND THE SAME WAY. An approval is the same interruption as a question - the agent is stopped until the
// reader answers - and it used to arrive below the fold with only the dock (a corner of the screen) showing it: row
// #286's second finding. So the one-shot record, the on-screen test and the scroll live here, and each park supplies
// the boxes it draws.
const parkLanded = new Set();
function landParkBlock(key, cards) {
  if (parkLanded.has(key)) return false;
  parkLanded.add(key);
  const boxes = [...(cards || [])].filter((el) => el && el.isConnected);
  if (!boxes.length) return false;
  const onScreen = boxes.some((el) => {
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.top >= 0 && r.bottom <= window.innerHeight;
  });
  if (onScreen) return false; // already where the reader is looking
  const box = boxes[0];
  if (typeof programmaticScroll === "function") programmaticScroll();
  box.scrollIntoView({ block: "center", behavior: "smooth" });
  box.classList.add("jump");
  setTimeout(() => box.classList.remove("jump"), 1600);
  return true;
}
function landClarifyQuestion(turnId, requestId) {
  return landParkBlock(`question:${questionFlightKey(turnId, requestId)}`, questionCardsFor(turnId, requestId));
}
// The approval's boxes carry the turn they belong to, not just the run: `data-approval-for` is `<turn id>` on the
// page copy and `<turn id>@pin` on the pinned one, so both are found here and the one that is off screen is the one
// scrolled to. A box with no buttons at all (an unanswerable request) is still landed on - it is a record the reader
// must see, which is why this does not go through approvalCardsFor (that walks `[data-approve]`).
function landApprovalBlock(turnId, requestId) {
  const id = String(turnId || "");
  if (!id) return false;
  const key = `approval:${String(requestId || "").trim() || id}`;
  const cards = document.querySelectorAll(
    `.turn-approval[data-approval-for="${CSS.escape(id)}"], .turn-approval[data-approval-for="${CSS.escape(`${id}${wtTurnFold.PIN}`)}"]`,
  );
  return landParkBlock(key, cards);
}
