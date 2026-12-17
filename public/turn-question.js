// turn-question.js - the turn's question card: the renderers a clarify question is drawn with, and the one line
// a settled question leaves behind. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js held this cluster in one file with everything else, so a clarify fix and a
// settings change could not be worked at the same time without colliding; two queue rows did. This is the cut
// that took public/settings.js out of app.js, done the same way: the declarations the card owns, moved line for
// line. Not one function body was rewritten and not one call site was touched, and tools/split-proof.mjs reads
// the five bodies from the app.js they were cut from and from this file and compares them as one byte-identical
// stream, so a rewrite cannot pass as a move.
//
// WHAT IS HERE
//
//   the live card          questionPrompt  the question, its shape line, its choices, its answer row and its
//                          clock, on every surface that draws it
//   the ended card         questionEnded   what a turn that ended with its question still open leaves behind:
//                          the ask and its choices, dead, with the one control a missed question has (re-ask)
//   the answered trace     questionAnswered  the one line, or the closed record's dead card, that a finished
//                          question leaves, with the same re-ask the ended card offers
//   the re-ask line        questionReaskStrip / questionReaskPress / questionReaskWord: a question the reader asked
//                          again folds to ONE line (the store's own record decides it), and the line opens it back
//   the cut sentence       questionCutNote and fmtCount  what the card says when the panel kept only part of the
//                          question it was handed, and the digit grouping that sentence and the count use
//   their constants        RECOMMENDED_RE  the tool's "(Recommended)" suffix, drawn as a leading chip
//                          QUESTION_LONG_CHARS when a body is drawn bounded, with a count and a control
//                          QUESTION_REASK_CHARS how much of the ask the folded one-line strip keeps
//                          WINDOW_OVER_NOTE   the one sentence a spent window says, on both surfaces
//   their clock            fmtClock        "21:03", local time, the two stamps a closed question is read against
//
// WHAT IT REACHES OUT FOR (by name, at call time, exactly as before the move)
//
//   the card's own parts   questionHead, questionShape, questionLinks, questionOwner and the questionMoreOpen
//                          fold: still declared in public/app.js, read here by bare name
//   this browser's state   qLookState, questionPicks, questionDrafts, questionInFlight, questionBase and
//                          paintQuestionFlight, the same readers and painters each body called before, and
//                          questionReaskOpen (app.js), the folded strips the reader has opened, read defensively
//   the page's helpers     esc (public/core/dom-format.js), turnLive (public/board-scaffold.js), clockLabel, which is
//                          still beside the page's one countdown tick in app.js, and clarifyReaskFor
//                          (public/clarify-history.js), the store's own re-ask record for a card
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: a top-level
// `function` here is a window property and a top-level `const` is a binding every other script reads by bare
// name. This file DECLARES ONLY: it has no top-level statement, no listener and no read of an app.js binding
// while it loads, so being loaded before app.js costs nothing. It MUST be loaded before /board/conversation.js,
// which calls questionPrompt and questionEnded by bare name, and test/turn-question-module.test.js pins that
// order: the module's line comes first in public/index.html.
//

const RECOMMENDED_RE = /^(.*?)\s*\(Recommended\)$/;

// HOW LONG IS TOO LONG FOR ONE CARD BODY. A question under this many characters is drawn exactly as it always was:
// no bar, no count, no scroll. Over it (or when the panel's store bound cut the text), the body is drawn in a
// bounded scroll box with a count and a control for the rest, so the choices and the answer row below it are still
// on the card. The bound itself is CSS (public/console-turns.css `.tq-question.is-bounded`); this number only decides
// when the reader is TOLD about it.
const QUESTION_LONG_CHARS = 800;

// HOW MUCH OF A RE-ASKED QUESTION THE ONE LINE KEEPS. A folded card is a strip, not a second copy of the question: the
// ask is clipped to this many characters (CSS ellipsis does the rest at a narrow width) and the full text stays one
// press away.
const QUESTION_REASK_CHARS = 90;

// THE RE-ASK'S ONE LINE. A question the reader asked again is a settled trace with a record, so the whole card folds to
// one strip: "re-asked 22:58 - <the question, clipped> - closed 22:46", or "queued - sends when the turn ends" while the
// press waits behind a running turn. THE RECORD IS THE STORE'S, never a mark set here: `clarifyReaskFor` reads the
// route's own `reasked` rows (public/clarify-history.js), joined by the stored key or the prompt id, so a press in the
// header popup folds this card too and a repaint cannot leave the two surfaces disagreeing about the same question.
function questionReaskKey(record) {
  return String(record?.key || record?.requestId || "").trim();
}

function questionReaskState(record) {
  if (!questionReaskKey(record)) return null;
  if (typeof clarifyReaskFor !== "function") return null;
  const reask = clarifyReaskFor(record);
  return reask && typeof reask === "object" ? reask : null;
}

// What the record says, in the card's own words: a queued press names what it waits for, and a sent one names the clock
// it went out at. The popup draws the same two states (public/clarify-history.js `chReaskHtml`).
function questionReaskWord(reask) {
  if (!reask) return "";
  if (reask.queued === true) return "queued - sends when the turn ends";
  const at = reask.at ? fmtClock(reask.at) : "";
  return at ? `re-asked ${at}` : "re-asked";
}

function questionReaskStrip(record, copy = "", closedAt = "") {
  const key = questionReaskKey(record);
  const reask = questionReaskState(record);
  if (!key || !reask) return "";
  // THE READER'S OWN VIEW. Once the strip has been pressed open the full card is drawn; the strip only stands for a
  // card the reader has not opened since the press. A board repaint keeps that choice (`questionReaskOpen`, app.js),
  // exactly as it keeps a question body opened with "Show the rest".
  if (typeof questionReaskOpen !== "undefined" && questionReaskOpen.has(key)) return "";
  const word = questionReaskWord(reask);
  const text = String(record?.question || "").replace(/\s+/g, " ").trim();
  const clipped = text.length > QUESTION_REASK_CHARS ? `${text.slice(0, QUESTION_REASK_CHARS).trimEnd()}…` : text;
  const closed = closedAt ? `closed ${fmtClock(closedAt)}` : "";
  const title = `${word}${clipped ? ` - ${clipped}` : ""}${closed ? ` - ${closed}` : ""} - press to open the full question and its choices`;
  return `<button type="button" class="turn-question-done is-closed is-reaskline" data-qreaskline="${esc(key)}" data-qreaskcopy="${esc(copy)}" aria-expanded="false" title="${esc(title)}">
    <span class="tqr-mark mono">↻ ${esc(word)}${clipped ? " - " : ""}</span>
    ${clipped ? `<span class="tqr-q">${esc(clipped)}</span>` : ""}
    ${closed ? `<span class="tqr-when mono">${clipped ? " - " : ""}${esc(closed)}</span>` : ""}
  </button>`;
}

// THE RE-ASK CONTROL, or the record that replaced it. Once the store holds a re-ask the button is gone - a second press
// sends nothing - and the note is the way back to the folded line, so both states are one control in one place.
function questionReaskPress(record, copy = "") {
  const key = questionReaskKey(record);
  if (!key) return "";
  const word = questionReaskWord(questionReaskState(record));
  if (word) {
    return `<div class="tq-owner-row is-reask"><button type="button" class="tq-owner tqd-reask is-sent" data-qreaskline="${esc(key)}" data-qreaskcopy="${esc(copy)}" aria-expanded="true" title="this question was asked again, from this card or the Clarify list - press to fold the trace back to its one line">↻ ${esc(word)}</button><span class="tq-owner-line" data-qreask-note>the full question is open</span></div>`;
  }
  return `<div class="tq-owner-row is-reask"><button type="button" class="tq-owner tqd-reask" data-qreask="${esc(key)}" title="ask this question again, in the thread that asked it - one press sends the full stored question and its choices, no second confirm">↻ Re-ask this question</button><span class="tq-owner-line" data-qreask-note>a re-ask starts a new turn in the thread that asked it</span></div>`;
}

// 200000 -> "200,000". Same grouping the panel's store-side cut sentence uses (lib/clarify-body.js `groupDigits`),
// written here because the page is a classic script and cannot import it.
function fmtCount(n) {
  return String(Math.max(0, Math.trunc(Number(n) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// What the card says when the panel kept only part of the question the run raised. Empty for an ordinary question.
// The count it quotes is the stored text's own length, so the sentence cannot disagree with what is on the card.
function questionCutNote(cut, kept) {
  const dropped = Math.max(0, Math.trunc(Number(cut) || 0));
  const shown = Math.max(0, Math.trunc(Number(kept) || 0));
  if (!dropped) return "";
  return `cut at ${fmtCount(shown)} characters: ${fmtCount(dropped)} are not shown`;
}

// THE CARD A TURN THAT ENDED LEAVES BEHIND. A question record can outlive the run that raised it: the terminal
// status is the truth (see `turnLive`), so the card stops offering an answer, but the record still holds the
// question the reader was asked. Hiding it made the ask vanish from the card while the header's Clarify list
// still showed it. This card draws what the record holds, dead and unanswerable, with the one control a missed
// question still has: the history's own re-ask, sent by the question's stored key. The press path is the same
// one the popup uses (public/clarify-history.js `clarifyHistoryReask` and POST /api/clarify/reask); this
// function only draws the button, it never builds a second body.
function questionEnded(turn, copy = "") {
  const q = turn.question || {};
  const key = String(q.key || "").trim();
  // A RE-ASKED QUESTION KEEPS ONE LINE, NOT THE WHOLE TRACE. The store's record is the truth, so the card folds as soon
  // as it exists - a press from this card, or from the header popup, which draws the same record.
  const folded = questionReaskStrip(q, copy, turn.endedAt);
  if (folded) return folded;
  const status = String(turn.status || "").trim();
  const head = `✕ the turn ended${status ? ` (${status})` : ""} while this question was open - nothing was sent`;
  const body = String(q.question || "");
  const cut = Math.max(0, Number(q.questionCut) || 0);
  const choices = (Array.isArray(q.choices) ? q.choices : []).map(String).filter((c) => c.trim());
  const asked = q.at ? `asked ${fmtClock(q.at)}` : "";
  const ended = turn.endedAt ? `ended ${fmtClock(turn.endedAt)}` : "";
  const when = [asked, ended].filter(Boolean).join(" · ");
  return `<div class="turn-question-done is-closed is-ended" data-question-closed="${esc(turn.id)}${esc(copy)}" title="${esc(head)}">
    <div class="tqd-head mono">${esc(head)}</div>
    <div class="tqd-question">${esc(body || "(no question text)")}</div>
    ${cut > 0 ? `<div class="tqd-cut mono">${esc(questionCutNote(cut, body.length))}</div>` : ""}
    ${choices.length ? `<div class="tqd-choices">${choices.map((c) => `<span class="tqd-choice" title="this choice was offered and is no longer open">${esc(c.replace(RECOMMENDED_RE, "$1"))}</span>`).join("")}</div>` : ""}
    ${when ? `<div class="tqd-when mono">${esc(when)}</div>` : ""}
    ${key ? questionReaskPress(q, copy) : ""}
  </div>`;
}

function questionPrompt(turn, copy = "") {
  const q = turn.question;
  if (!q) return "";
  // A question that has settled draws nothing here; `questionAnswered` owns its one line. A turn that is
  // not live can still carry an open record: the wait is over, so the card is a closed trace, not a box.
  if (turn.questionDone) return "";
  if (!turnLive(turn)) return questionEnded(turn, copy);
  const key = `${turn.id}${copy}`;
  const offered = Array.isArray(q.choices) ? q.choices : [];
  // A LIFT: the run passed no choices and its prompt ended in a numbered list, so the seam read the list as the
  // options it always was (lib/clarify-numbered-choices.js) and the card draws them as buttons. A card with real
  // choices is never second-guessed, and the room's letter rides on each option so "B" means the same here.
  const lifted = !offered.length && q.lifted && Array.isArray(q.lifted.options) ? q.lifted : null;
  const liftedOptions = lifted ? lifted.options.map(String).filter((c) => c.trim()) : [];
  const choices = offered.length ? offered : liftedOptions;
  const isLifted = liftedOptions.length > 0;
  const multi = Boolean(q.multiSelect) && choices.length > 0 && !isLifted;
  const picks = questionPicks.get(key) || new Set();
  const draft = questionDrafts.get(key) || "";
  // An answer for THIS question is already on its way: every copy of the box greys every control, so a
  // second click on either surface cannot send a second answer for the same request id.
  const sending = Boolean(questionInFlight(turn.id, q.requestId));
  // WHEN THIS CARD DIES, from the window the gateway is enforcing (lib/jobs.js writes both numbers from the
  // gateway's own timeout_s or the one resolution of its config; no constant lives here). The deadline is counted
  // from arrival, which is a second or two after the gateway began waiting, so the clock runs that much late and is
  // drawn with a tilde; past it the card stops offering an answer rather than letting a press land on a wait that is
  // already gone.
  const deadline = Number(q.deadline) || 0;
  const windowMs = (Number(q.timeoutSeconds) || 0) * 1000;
  const leftMs = deadline - Date.now();
  const spent = Boolean(deadline) && leftMs <= 0;
  const shut = sending || spent;
  const rows = choices
    .map((c, i) =>
      multi
        ? `<label class="tq-choice is-multi${picks.has(i) ? " on" : ""}" data-qvalue="${esc(c)}" title="tick the answers you want, then send them">
      <input type="checkbox" data-qpick="1" data-qturn="${esc(turn.id)}" data-qcopy="${esc(copy)}" data-qindex="${i}"${picks.has(i) ? " checked" : ""}${shut ? " disabled" : ""}>
      <span class="tq-box" aria-hidden="true"></span>${questionHead(c)}</label>`
        : `<button type="button" class="tq-choice${isLifted ? " is-lifted" : ""}" data-qanswer="${esc(turn.id)}" data-qcopy="${esc(copy)}" data-qrequest="${esc(q.requestId || "")}" data-qvalue="${esc(c)}" data-qletter="${isLifted ? esc((lifted.letters || [])[i] || "") : ""}"${shut ? " disabled" : ""} title="send this answer — the agent carries on with it">
      <span class="tq-box" aria-hidden="true"></span>${isLifted && (lifted.letters || [])[i] ? `<span class="tq-letter mono" aria-hidden="true">${esc(lifted.letters[i])}</span>` : ""}${questionHead(c)}</button>`,
    )
    .join("");
  // THE ONE ANSWER THAT IS NOT A DIRECTION. A reader who has no preference between the offered labels gets their
  // own option, drawn LAST and in its own dashed shape so it cannot be read as one of the proposed directions or
  // as a denial: its value is the literal label, posted to the same answer route a choice takes, and the clarify
  // store records that value verbatim. Free-text questions offer no choices to prefer, so they draw nothing extra.
  const noPrefLabel = (typeof wtClarifyChoice !== "undefined" && wtClarifyChoice && wtClarifyChoice.NO_PREFERENCE) || "Doesn't matter";
  const noPrefRow = choices.length
    ? `<button type="button" class="tq-choice is-any" data-qanswer="${esc(turn.id)}" data-qcopy="${esc(copy)}" data-qrequest="${esc(q.requestId || "")}" data-qvalue="${esc(noPrefLabel)}"${shut ? " disabled" : ""} title="answer without choosing either direction - the run is told that the answer carries no preference, and it is not a denial">
      <span class="tq-box" aria-hidden="true"></span>${esc(noPrefLabel)}</button>`
    : "";
  // A question with no choices has nothing to answer with except words, so the typed box always stays for
  // it; with choices, Settings can take the box away, and a multi-select question then keeps a bare Send
  // button (it would otherwise be unanswerable).
  const freeOnly = choices.length === 0;
  const showTyped = qLookState.typed || freeOnly;
  const note = spent
    ? WINDOW_OVER_NOTE
    : !showTyped
      ? multi
        ? "tick any that apply, then Send answer"
        : "click a choice above"
      : multi
        ? "tick any that apply, then Send answer · a typed answer replaces the ticks"
        : choices.length
          ? "click a choice above, or type your own answer · Enter sends"
          : "type your answer · Enter sends, Shift+Enter adds a line";
  // THE BOX IS THE ANSWER, AND IT SAYS SO. A card with no choices used to open with a box whose only label was the
  // placeholder "or type your own answer", which reads as the alternative to buttons that never arrived. The label is
  // visible, above the box, so a reader who sees no buttons knows typing is the whole answer.
  const freeLabel = freeOnly
    ? `<div class="tq-free" data-qfree title="this card offered no choices and no numbered list to lift, so a written answer is the only answer">no choices were offered on this card: type your answer below, then press Send answer</div>`
    : "";
  const sendBtn = `<button type="button" class="tq-send" data-qsend="${esc(turn.id)}" data-qcopy="${esc(copy)}" data-qrequest="${esc(q.requestId || "")}"${shut ? " disabled" : ""}>Send answer</button>`;
  const answerRow = showTyped
    ? `<div class="tq-other-row">
      <textarea class="tq-other${freeOnly ? " is-free" : ""}" data-qother="${esc(turn.id)}" data-qcopy="${esc(copy)}" rows="${freeOnly ? 3 : 2}" placeholder="${freeOnly ? "type your answer" : "or type your own answer"}" aria-label="${freeOnly ? "type your answer, then press Send answer" : "or type your own answer"}" title="anything you type here is sent as your answer, in your own words"${shut ? " disabled" : ""}>${esc(draft)}</textarea>
      ${sendBtn}
    </div>`
    : multi
      ? `<div class="tq-other-row is-send-only">${sendBtn}</div>`
      : "";
  // The countdown: the gateway stops waiting for this answer when the window it is enforcing runs out.
  // Rendered with its current width so the first paint is right, then driven by the page's one clock tick - and
  // both read `clockLabel`, so the first paint and the tick can never describe the same moment differently.
  const pct = deadline && windowMs ? Math.max(0, Math.min(100, (leftMs / windowMs) * 100)).toFixed(2) : null;
  const clock = pct === null
    ? ""
    : `<div class="tq-foot${leftMs <= 0 ? " is-over" : pct <= 12 ? " is-low" : ""}" data-q-clock data-q-deadline="${deadline}" data-q-window="${windowMs}" title="time left before the gateway stops waiting for this answer - measured from when the question reached the panel, so it is a second or two optimistic">
      <div class="tq-timer"><span style="width:${pct}%"></span></div>
      <span class="tq-left mono">${clockLabel(leftMs)}</span>
    </div>`;
  // How many times the panel has asked the reader again about this same question (lib/assistant.js
  // re-asks an hour after it parked, then hourly). It is a count on THIS box, not a second box: the
  // question never changed, only the number of times nobody answered it.
  const reasks = Math.max(0, Number(q.reasks) || 0);
  const again = reasks
    ? `<span class="tq-again" title="the panel asks again once an hour while this stays unanswered — nothing else about the question has changed">↻ asked again ${reasks}× · still unanswered</span>`
    : "";
  // THE REST OF THE CALL'S QUESTIONS, NAMED ON THE CARD. The clarify tool asks one question of a call at a time on
  // this gateway (gateway/run_turn_runner.py `_clarify_callback_sync`), so the card holds one and the panel holds the
  // others on `questionsPending` (lib/jobs.js `promotePendingQuestion`). Drawing nothing for them is what let a
  // two-question call read as a one-question call: the reader answered what he saw, the run moved on, and the second
  // question closed as though he had ignored it. Each waiting question keeps the deadline it arrived with, and the
  // card says how many there are and what the next one is about.
  const waiting = Array.isArray(turn.questionsPending) ? turn.questionsPending.filter(Boolean) : [];
  const waitingHead = waiting.length ? String(waiting[0].question || "").replace(/\s+/g, " ").slice(0, 120) : "";
  const waitingLine = waiting.length
    ? `<div class="tq-pending mono" data-qpending="${waiting.length}" title="these were asked in the same call as the question above; each is drawn here as soon as the one before it is answered, and each keeps its own deadline">${waiting.length} more question${waiting.length === 1 ? "" : "s"} in this turn waiting${waitingHead ? ` · next: ${esc(waitingHead)}` : ""}</div>`
    : "";
  // The question's own text, with its links. `linkifyCardParts` also hands back the relative targets it refused to
  // anchor, so the sentence below the text can say why they are not clickable - a path a reader cannot open is still
  // a path they need to know about, and the reason belongs on the card rather than in a 404 banner after the click.
  //
  // THE VIEW IS FOLDED, THE RECORD IS NOT. A wall of one sentence repeated is drawn once with its count
  // (public/core/clarify-body-view.js); the stored text is untouched, and the control shows it byte for byte. A lift
  // draws the text in front of the numbered list, because the list itself is now the buttons below it.
  const base = questionBase(q);
  const bodyText = String(q.question || "");
  const bodySource = lifted ? String(lifted.head || bodyText) : bodyText;
  const View = typeof wtClarifyBodyView !== "undefined" ? wtClarifyBodyView : null;
  const view = View && typeof View.plan === "function" ? View.plan(bodySource) : null;
  const squeezed = view ? Math.max(0, Number(view.squeezed) || 0) : 0;
  const folded = Boolean(view && (squeezed > 0 || Number(view.hidden) > 0));
  const parts = linkifyCardParts(bodySource || "(no question text)", { base });
  const blockParts = folded ? view.blocks.map((b) => ({ ...linkifyCardParts(b.text, { base }), count: b.count })) : [];
  const relative = folded ? blockParts.reduce((all, b) => all.concat(b.relative || []), []) : parts.relative;
  const relativeNote = relative.length
    ? `<div class="tq-relnote mono" title="a relative path is resolved against the asking turn's tree, and this question carries none">relative path, not a link: ${esc(relative.join(", "))} - the card has no tree to resolve it against</div>`
    : "";
  // THE BODY IS BOUNDED. A WORKER's question is whatever its run raised, and one looping question repeated until it
  // filled the card used to leave the choices and the answer row past a wall of text. The stored text is already cut
  // at the panel's 8000 (lib/clarify-body.js); over QUESTION_LONG_CHARS the card draws it in a scroll box with a count
  // and a control for the rest, and when the panel's bound cut it, the card says so by name. Under both it is drawn
  // exactly as it always was, with no bar at all.
  const qBody = bodyText;
  const qChars = Math.max(0, Number(q.questionChars) || qBody.length);
  const qCut = Math.max(0, Number(q.questionCut) || 0);
  const longBody = qCut > 0 || qChars > QUESTION_LONG_CHARS;
  const needBar = longBody || folded;
  const bodyOpen = Boolean(needBar) && typeof questionMoreOpen !== "undefined" && questionMoreOpen.has(key);
  // A folded body is short by construction, so the scroll box is only for the unfolded long one; the control is
  // what carries the count in both cases.
  const bodyBounded = longBody && !folded && !bodyOpen;
  const countLine = `${fmtCount(qChars)} characters${squeezed ? ` · ${fmtCount(squeezed)} repeat${squeezed === 1 ? "" : "s"} collapsed` : ""}`;
  const collapsedHtml = blockParts
    .map((b) => {
      // A sentence pass marks its own count at the end of the block (public/core/clarify-body-view.js writes " xN"),
      // and a run of identical LINES carries `count`. Both are drawn as the same badge, so a reader sees one shape
      // for "this text is here N times" whichever pass folded it.
      const marked = String(b.html).replace(/ x(\d+)$/, (_, n) => ` <span class="tq-dup mono" title="the same sentence appears ${n} times in a row in the stored question; it is stored that way and drawn once">x ${n}</span>`);
      const badge = Number(b.count) > 1
        ? `<span class="tq-dup mono" title="the same text appears ${Number(b.count)} times in a row in the stored question; it is stored that way and drawn once">x ${Number(b.count)}</span>`
        : "";
      return `<div class="tq-block">${marked}${badge}</div>`;
    })
    .join("");
  const bodyHtml = folded
    ? `<div data-qcollapsed${bodyOpen ? " hidden" : ""}>${collapsedHtml}</div><div data-qfull${bodyOpen ? "" : " hidden"}>${parts.html}</div>`
    : parts.html;
  const bodyBar = needBar
    ? `<div class="tq-qbar mono">
      <span class="tq-qcount" data-qcount>${esc(countLine)}</span>
      <button type="button" class="tq-more" data-qmore="${esc(turn.id)}" data-qcopy="${esc(copy)}" aria-expanded="${bodyOpen}" title="open the whole question text in place, or fold it back to the card's height">${bodyOpen ? "Show less" : "Show the rest"}</button>
    </div>${qCut > 0 ? `<div class="tq-cut mono" data-qcut>${esc(questionCutNote(qCut, qBody.length))}</div>` : ""}`
    : "";
  return `<div class="turn-question${sending ? " is-sending" : ""}" data-question-for="${esc(turn.id)}${esc(copy)}"${sending ? ' aria-busy="true"' : ""}>
    <div class="tq-head mono">${sending ? "⏳ sending your answer — the agent is being released" : "❓ waiting on you — the agent is parked until you answer"}</div>
    ${again}
    ${waitingLine}
    <div class="tq-question${bodyBounded ? " is-bounded" : ""}"${needBar ? " data-qbody" : ""}>${bodyHtml}</div>
    ${bodyBar}
    ${questionShape(q)}
    ${relativeNote}
    ${questionLinks(q)}
    ${rows ? `<div class="tq-choices${multi ? " is-multi" : ""}">${rows}${noPrefRow}</div>` : ""}
    ${questionOwner(q, turn, copy)}
    <div class="tq-note mono${sending ? " is-sending" : ""}" data-qnote="${esc(note)}">${esc(sending ? "sending your answer, one moment..." : note)}</div>
    ${freeLabel}
    ${answerRow}
    ${clock}
    <div class="tq-warn mono" data-qwarn="${esc(turn.id)}${esc(copy)}"></div>
  </div>`;
}

// The one sentence a spent window says, and the two things every surface has to agree on: when the card is over
// (its own record's deadline, never a clock of its own) and what it says so. `questionPrompt` draws it dead, the
// page's tick kills it at the second, and `paintQuestionFlight` must not bring it back to life when an in-flight
// answer ends badly - a live button on a dead wait is the whole defect this card exists to stop.
const WINDOW_OVER_NOTE = "the gateway's window has run out - this answer can no longer be delivered";

// Once answered the box becomes one line: what the reader said. A question that closed WITHOUT this panel answering
// it used to become one dim line - "question closed without an answer here" - with no question, no choices and no
// reason: a vanish with a shrug, which is what a reader who never saw the card (queue rows #267 and #254 timed out
// that way) found in its place. A closed record that still carries what was asked (lib/jobs.js `closeQuestion`) keeps
// the question and its choices on the card, dead, with the reason and the clock: a trace the reader can act on later.
function questionAnswered(turn) {
  const done = turn.questionDone;
  if (!done || turn.question) return "";
  const text = String(done.answer || "").trim();
  if (!text && done.closed && String(done.question || "").trim()) {
    // THE CLOSED RECORD CARRIES THE RE-ASK TOO. closeQuestion stores the question's key, so this card holds everything
    // the button needs - and the same store record folds it to one line once the question has been asked again.
    const folded = questionReaskStrip(done, "", done.at);
    if (folded) return folded;
    const choices = Array.isArray(done.choices) ? done.choices.map(String).filter((c) => c.trim()) : [];
    const why = String(done.why || "").trim();
    const head = why === "timed out"
      ? "✕ the gateway's window ran out before this was answered - nothing was sent"
      : why && why !== "closed unanswered"
        ? `✕ closed unanswered - ${why}`
        : "✕ closed unanswered - nothing was sent";
    const asked = done.askedAt ? ` · asked ${fmtClock(done.askedAt)}` : "";
    const closed = done.at ? ` · closed ${fmtClock(done.at)}` : "";
    // The dead card draws the same bounded text the live one did, so when the panel's bound cut it, the trace says
    // so by name too. Guarded for the card renderer's own test slices, which hand this function nothing but `esc`.
    const cut = Number(done.questionCut) > 0 && typeof questionCutNote === "function"
      ? `<div class="tqd-cut mono">${esc(questionCutNote(done.questionCut, String(done.question || "").length))}</div>`
      : "";
    return `<div class="turn-question-done is-closed" title="${esc(`${why || "closed unanswered"}${asked}${closed}`)}">
    <div class="tqd-head mono">${esc(head)}</div>
    <div class="tqd-question">${esc(String(done.question))}</div>
    ${cut}
    ${choices.length ? `<div class="tqd-choices">${choices.map((c) => `<span class="tqd-choice" title="this choice was offered and is no longer open">${esc(c.replace(RECOMMENDED_RE, "$1"))}</span>`).join("")}</div>` : ""}
    <div class="tqd-when mono">${esc(`${asked}${closed}`.replace(/^ · /, ""))}</div>
    ${String(done.key || "").trim() ? questionReaskPress(done) : ""}
  </div>`;
  }
  if (!text) return `<div class="turn-question-done mono is-quiet" title="the question was withdrawn with the turn, answered on another surface, or timed out">· question closed without an answer here</div>`;
  return `<div class="turn-question-done mono" title="${esc(text)}">✓ answered: ${esc(text.length > 220 ? `${text.slice(0, 220)}…` : text)}</div>`;
}

// "21:03" - the clock a closed question's two stamps are read against. Local time, because the reader was there.
function fmtClock(iso) {
  const ms = Date.parse(String(iso || ""));
  if (!Number.isFinite(ms)) return "";
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}
