// The per-repo bug list's page half: the count on a project's header, the Bugs bar under it, the entry that expands
// to its repro and links, the status control, and the one promote action.
//
// WHAT IT IS. An inbox of observations, not work. Any agent files a bug through POST /api/bugs with a title, what it
// saw and how to reproduce it; nothing here turns one into a queue row on its own. Promoting an entry is the reader's
// press: it opens the queue's add form pre-filled from the entry, the reader files it, and the row id the queue answers
// with is recorded back on the entry as `status promoted`. That is the whole reason the entry keeps a row reference:
// the bug and the work it became stay one line apart.
//
// THE ORDER IS THE STORE'S. `bugOrder` here is the same rule as lib/bugs.js: severity rank first, then age (oldest
// first), then id. The route returns the same order; this module re-sorts anyway, because a page that receives a list
// from a stale answer must still draw it the one way the reader learned to read.
//
// THE COUNT IS OPEN ONLY. A project's chip counts the entries still `open`; fixed, wontfix and promoted ones stay in
// the bar with their own status and are never counted as work outstanding.
//
// THE FORM IS THE QUEUE'S OWN DOOR. The promote form posts to POST /api/assistant/queue with the action `add`, the
// same route the assistant pane's + Add task uses, so the panel has one writer for a row: no second queue, no shadow
// store, and the row's own journal records it like any other. The assistant is the bug's finder when that assistant is
// on the roster, else the first one.
//
// THE FORM FOLLOWS THE PRESS (queue row 1319). The same entry is drawn twice - in a project's bar and on the global Bugs
// page - so the promotion's record carries the surface the press was made on, and only that surface draws the form. A
// press on the page used to open the form in the bar underneath the page's overlay, which read as nothing happening.
//
// 390. The bar is a column at any width; at 390 every control wraps onto its own line, the entry's summary keeps the
// severity and the title, and the repro scrolls inside its own box rather than pushing the card wider.
//
// ---- the bugs section
const BUG_SEVERITY_RANK = { blocker: 0, bug: 1, clunky: 2, idea: 3 };
const BUG_SEVERITIES = ["blocker", "bug", "clunky", "idea"];
// The store's five states, mirrored for the markup before the first read lands. `gone` is the re-check's own answer:
// it is in the vocabulary (a status filter and a select may show it) but never a state a caller may set by hand.
const BUG_STATUSES = ["open", "fixed", "wontfix", "promoted", "gone"];
const BUG_SEVERITY_LABEL = { blocker: "blocker", bug: "bug", clunky: "clunky", idea: "idea" };
// The queue's own caps, so a pre-filled form cannot be born refused: TASK_TITLE_MAX and TASK_DETAIL_MAX in
// lib/assistant/queue.js. A change there must change these two lines; the promote test drives both.
const BUG_PROMOTE_TITLE_MAX = 200;
const BUG_PROMOTE_DETAIL_MAX = 4000;

// THE PAGE'S `state`, READ THROUGH ONE DOOR. public/app.js DECLARES `state`, and the shell loads this file BEFORE it
// (public/index.html), so a bare read of `state` here can land before that file has run - and on a page served while
// the panel restarts, app.js can fail to load at all, where it never runs. That read threw `Uncaught ReferenceError:
// state is not defined` from bugState() (client.log 2026-12-31T00:41:42.696Z, bugs.js:44) on a press. This accessor
// answers the page's own state when it exists and this module's hold when it does not, so every read below is one
// object either way and none of them throws.
let bugStateHold = null;
function bugStateHome() {
  if (typeof state !== "undefined" && state && typeof state === "object") return state;
  if (!bugStateHold) bugStateHold = { bugs: null, projects: new Map() };
  return bugStateHold;
}

// The page's one cache of the store's answers. Created lazily, and ADOPTED rather than rebuilt the first time the
// page's state exists: a press that landed before app.js ran wrote into the hold's cache, and that same object
// becomes `state.bugs`, so an early answer is not dropped and there is never a second cache to disagree with it.
function bugCache() {
  return {
    counts: null,
    countsAt: 0,
    countsLoading: false,
    countsError: "",
    views: new Map(),
    promoting: null,
    openEntries: new Set(),
    caps: null,
    assistants: [],
    severities: BUG_SEVERITIES,
    statuses: BUG_STATUSES,
    // A note being typed, per entry, and the refusal the last press of Add note was given. Kept here and not in the
    // DOM because the list is rebuilt on every write, and words typed into a rebuilt box are words thrown away.
    noteDrafts: new Map(),
    noteErrors: new Map(),
    // The last Recheck refusal, per entry: one press is one bounded read, and a search that could not run has to say
    // so beside the entry instead of leaving the old answer standing as if it were new.
    actionErrors: new Map(),
    // The global page's own state (public/board/bugs-page.js): reads, the three filters, and the last text filter.
    page: null,
  };
}

function bugState() {
  const page = bugStateHome();
  if (!page.bugs) page.bugs = bugStateHold && bugStateHold.bugs ? bugStateHold.bugs : bugCache();
  return page.bugs;
}

/** Severity rank, the one number the order sorts on. */
function bugRank(severity) {
  const s = String(severity ?? "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(BUG_SEVERITY_RANK, s) ? BUG_SEVERITY_RANK[s] : 9;
}

/** Severity rank, then age (oldest first), then id: the rule lib/bugs.js applies to the same list. */
function bugOrder(list) {
  return (Array.isArray(list) ? list.slice() : []).sort((a, b) => {
    const ra = bugRank(a?.severity);
    const rb = bugRank(b?.severity);
    if (ra !== rb) return ra - rb;
    const ta = Date.parse(String(a?.createdAt ?? "")) || 0;
    const tb = Date.parse(String(b?.createdAt ?? "")) || 0;
    if (ta !== tb) return ta - tb;
    return Number(a?.id ?? 0) - Number(b?.id ?? 0);
  });
}

/** One project's counts from the last counts read, or null before it lands. */
function bugCountsOf(name) {
  const rec = bugState().counts?.get?.(name);
  return rec || null;
}

/** The number a project's header draws: entries still open. Zero before the first read, never a lie about work. */
function bugOpenCount(name) {
  const rec = bugCountsOf(name);
  return rec ? Number(rec.open) || 0 : 0;
}

/** The chip's change signature: a repaint replaces the node only when this moves. */
function bugChipSig(name) {
  const rec = bugCountsOf(name);
  return rec ? `${rec.open}/${rec.total}` : "none";
}

/** The chip's tooltip: what the count means and what the bar is for. */
function bugChipTitle(name) {
  const rec = bugCountsOf(name);
  if (!rec) return `bugs in ${name}: no count has been read yet - press to open the list`;
  const parts = [`${rec.open} open`, `${rec.total} in the list`];
  if (rec.promoted) parts.push(`${rec.promoted} promoted to rows`);
  if (rec.fixed) parts.push(`${rec.fixed} fixed`);
  if (rec.wontfix) parts.push(`${rec.wontfix} wontfix`);
  if (rec.gone) parts.push(`${rec.gone} gone (the re-check found no code)`);
  return `bugs in ${name}: ${parts.join(", ")} - any agent may file one; promoting to a row is a deliberate press`;
}

function bugsBarOpen(name) {
  return barsOf(name).includes("bugs");
}

function bugChipHtml(name) {
  const open = bugsBarOpen(name);
  const n = bugOpenCount(name);
  const known = Boolean(bugCountsOf(name));
  // The header is the page's first read of the store, and the only hook this feature adds to the boot: a chip that
  // has no count yet asks for one, throttled inside loadBugCounts, so a board of forty projects pays one request.
  if (!known && !bugState().countsLoading && typeof loadBugCounts === "function") void loadBugCounts();
  return `<button type="button" class="btn-bugs${n ? " has-bugs" : ""}${open ? " is-open" : ""}${known ? "" : " no-count"}" data-bugs-project="${esc(name)}" data-bugs-sig="${esc(bugChipSig(name))}" aria-expanded="${open ? "true" : "false"}" aria-label="${esc(`bugs: ${known ? n : "?"} open in ${name}`)}" title="${esc(bugChipTitle(name))}">bugs: ${known ? n : "?"}</button>`;
}

// WHICH CARDS CARRY THE CHIP (queue row 1309). One decision, and it is the page's own fold: `projectDrawsOpen` is what
// the section's `collapsed` class, its chevron and its rows are drawn from, so the chip cannot outlive the card it
// belongs to. A folded card draws NO chip at all - not a hidden one - which is why this is read before any node is
// looked for or repainted. A page that has no such function (a slice driven by a test) answers "not drawn", the
// fail-closed half of the same question.
function bugsChipDrawn(name) {
  return typeof projectDrawsOpen === "function" && Boolean(projectDrawsOpen(name));
}

// The chip's SLOT in the card's chip line: an empty span the template always emits, right after the rules chip - the
// one chip of that group every project draws, since the board chip is emitted only for a record that carries a board
// summary. One position, written by the template when the card is painted open and by this module when a card is
// opened without a row paint, so the chip cannot land beside a different neighbour depending on which path drew it.
function bugsChipSlot(name) {
  if (typeof projectNode !== "function") return null;
  return projectNode("data-bugs-slot", name);
}

/**
 * The chip, on the OPEN card it belongs to. Three answers, and the fold decides which: folded, nothing is drawn and
 * nothing is repainted (there is no node to find and no count to show); open with the chip already there, the node is
 * rebuilt only when its signature or its bar's state moved, exactly as the rules and board chips are; open without
 * one, it is written into the slot - the case an Expand all, a focus mode change or a section rebuilt between two
 * paints leaves behind.
 */
function refreshBugsChip(name) {
  watchBugFolds();
  if (!bugsChipDrawn(name)) return false;
  const el = typeof projectNode === "function" ? projectNode("data-bugs-project", name) : null;
  if (el) {
    if (el.dataset.bugsSig === bugChipSig(name) && el.getAttribute("aria-expanded") === String(bugsBarOpen(name))) return true;
    el.outerHTML = bugChipHtml(name);
    return true;
  }
  const slot = bugsChipSlot(name);
  if (!slot || typeof slot.innerHTML !== "string") return false;
  slot.innerHTML = bugChipHtml(name);
  return true;
}

// ---- the fold the chip follows ----------------------------------------------------------------------------------
// EVERY fold path writes the section's `collapsed` class: the header press (public/app.js toggleProject), the folder's
// Expand all / Collapse all (toggleAllInRoot), focus mode and the collapse tier. Two of those never repaint a row, so a
// chip that only followed the row paint would be left standing on a closed card after Collapse all and missing from
// an open one after Expand all. One observer over the board's own sections is where the chip follows all of them, and
// an idle board pays it nothing: only `section.project`'s class is acted on, and the rows, cards and chips that change
// class on every snapshot are dropped in the callback before any work is done.
let bugsFoldObserver = null;
let bugsFoldFrame = 0;
let bugsFoldQueue = new Set();

/** Start the fold watch, once. Beside the chip's own read path, so a page that never draws a chip never pays for it. */
function watchBugFolds() {
  if (bugsFoldObserver || typeof MutationObserver !== "function" || typeof document === "undefined") return;
  const host = document.getElementById ? document.getElementById("projects") : null;
  if (!host) return;
  bugsFoldObserver = new MutationObserver((records) => {
    for (const rec of records) {
      const el = rec.target;
      if (!el || el.nodeType !== 1 || el.tagName !== "SECTION" || !el.classList?.contains("project")) continue;
      const name = el.dataset?.project;
      if (name) bugsFoldQueue.add(name);
    }
    if (!bugsFoldQueue.size) return;
    // One frame for the whole gesture: Collapse all rewrites every section of a folder in one press.
    const flush = () => {
      bugsFoldFrame = 0;
      const names = bugsFoldQueue;
      bugsFoldQueue = new Set();
      for (const name of names) {
        const sec = document.querySelector(`section.project[data-project="${CSS.escape(name)}"]`);
        paintBugsChipFold(sec);
      }
    };
    if (typeof requestAnimationFrame !== "function") return flush();
    if (!bugsFoldFrame) bugsFoldFrame = requestAnimationFrame(flush);
  });
  bugsFoldObserver.observe(host, { subtree: true, attributes: true, attributeFilter: ["class"] });
}

/**
 * Draw or take away one project's chip after its fold moved. The open direction goes through `refreshBugsChip`, so a
 * card that is opened gets the count the store already holds (or a fresh read, throttled); the folded direction takes
 * the node out of the document, because a folded card carries no bug chip (queue row 1309).
 */
function paintBugsChipFold(sec) {
  const name = String(sec?.dataset?.project || "");
  if (!name) return;
  if (bugsChipDrawn(name)) {
    refreshBugsChip(name);
    return;
  }
  const chip = sec.querySelector ? sec.querySelector("[data-bugs-project]") : null;
  if (chip && typeof chip.remove === "function") chip.remove();
}
// ---- end the fold the chip follows ------------------------------------------------------------------------------

function refreshAllBugChips() {
  for (const name of bugStateHome().projects.keys()) refreshBugsChip(name);
}

/** The severity label, as the chip draws it. */
function bugSeverityLabel(severity) {
  const s = String(severity ?? "").toLowerCase();
  return BUG_SEVERITY_LABEL[s] || s || "bug";
}

/** One link: an anchor for an http(s) url, a plain path for a file the panel does not serve. */
function bugLinkHtml(link) {
  if (!link) return "";
  const label = String(link.label || "").trim();
  if (link.url) {
    const text = label || String(link.url);
    return `<a class="bug-link" href="${esc(link.url)}" target="_blank" rel="noreferrer noopener" title="${esc(link.url)}">${esc(text)}</a>`;
  }
  if (link.path) {
    return `<span class="bug-link bug-path mono" title="${esc(`a path in the finder's tree: ${link.path}`)}">${esc(label ? `${label}: ${link.path}` : link.path)}</span>`;
  }
  return "";
}

/** Who found it, under which row, on which commit and build. Only what the record carries. */
function bugFoundLine(entry) {
  const by = entry?.found_by || {};
  const at = entry?.found_at || {};
  const parts = [];
  if (by.assistant) parts.push(`found by ${by.assistant}`);
  if (by.row) parts.push(`under row ${by.row}`);
  if (at.commit) parts.push(`on ${String(at.commit).slice(0, 12)}`);
  if (at.build) parts.push(`build ${at.build}`);
  return parts.join(" ");
}

/**
 * The status control: the states a caller may set, with the current one selected. `gone` is not one of them - it is the
 * re-check's own answer, and the store refuses it from any other hand - so it is offered only while it is the state the
 * entry already holds. That keeps the control honest instead of offering a write that will be refused.
 */
function bugStatusChoices(entry) {
  const status = String(entry?.status || "open").toLowerCase();
  const choices = BUG_STATUSES.filter((s) => s !== "gone");
  if (status === "gone" || String(entry?.check?.state || "") === "gone") choices.push("gone");
  return choices;
}

function bugStatusOptions(entry) {
  const want = String(entry?.status || "open").toLowerCase();
  return bugStatusChoices(entry)
    .map((s) => `<option value="${esc(s)}"${s === want ? " selected" : ""}>${esc(s)}</option>`)
    .join("");
}

/** The anchor, as the entry carries it: the file, the commit, and the snippet quoted from it. It is EVIDENCE, so the
    snippet is drawn verbatim; and an entry with no anchor says so, because a Recheck that cannot answer is worse than a
    sentence saying why. */
function bugAnchorHtml(entry) {
  const anchor = entry?.anchor;
  if (!anchor) {
    return `<div class="bug-anchor"><span class="bug-label">anchor</span><span class="dimmer">no anchor - this entry was filed without the file and snippet it was seen in, so it cannot be rechecked</span></div>`;
  }
  const commit = anchor.commit ? ` at ${esc(String(anchor.commit).slice(0, 12))}` : "";
  return `<div class="bug-anchor">
          <span class="bug-label">anchor</span>
          <span class="bug-anchor-file mono" title="${esc(`the file and commit the finding was quoted from: ${anchor.file}${anchor.commit ? ` at ${anchor.commit}` : ""}`)}">${esc(anchor.file)}${commit}</span>
          <pre class="mono bug-anchor-snippet" aria-label="the snippet the entry is anchored to">${esc(anchor.snippet)}</pre>
        </div>`;
}

/** The last check, in the re-check's own words. The output IS the evidence: a `gone` entry is greyed because this block
    says, in the check's own text, what it looked for, where, and that the working tree does not carry it. */
function bugCheckHtml(entry) {
  const check = entry?.check;
  if (!check) return "";
  const where = check.file ? `${check.file}${check.line ? `:${check.line}` : ""}` : "no file named";
  return `<div class="bug-check state-${esc(String(check.state || "").toLowerCase())}">
          <div class="bug-check-line">
            <span class="bug-label">last check</span>
            <span class="bug-check-state">${esc(String(check.state || "").toLowerCase())}</span>
            <span class="bug-check-where mono dimmer">${esc(where)} by ${esc(check.by || "reader")}</span>
          </div>
          <pre class="mono bug-check-output">${esc(check.output || "")}</pre>
        </div>`;
}

/** The notes: appended riders, each with the hand that wrote it. The entry's own text above them is untouched, which is
    the whole point of the split - a disagreement is two notes and a status, never a rewrite. */
function bugNotesHtml(entry) {
  const notes = Array.isArray(entry?.notes) ? entry.notes : [];
  if (!notes.length) return "";
  return `<div class="bug-notes">
          <span class="bug-label">notes</span>
          ${notes
            .map(
              (note) =>
                `<div class="bug-note-row"><span class="bug-note-by mono" title="who appended this note">${esc(note.by || "reader")}</span><span class="bug-note-text">${esc(note.text || "")}</span></div>`,
            )
            .join("")}
        </div>`;
}

/** The note composer: one box and one press, open to anybody. The draft lives on the page's state (not the DOM), so a
    repaint - the list is rebuilt on every write - cannot take the words back. */
function bugNoteFormHtml(project, entry, { busy = false } = {}) {
  const id = Number(entry?.id ?? 0);
  const key = `${project}::${id}`;
  const draft = bugState().noteDrafts.get(key) || "";
  const error = bugState().noteErrors.get(key) || "";
  const cap = Number(bugState().caps?.note) || 2000;
  return `<div class="bug-note-form" data-bug-note-form="${esc(project)}" data-bug-id="${id}">
          <label class="bug-grow" title="append a note to this entry - it is kept with your name and never rewrites the entry's own text">
            <span class="bug-label">add a note</span>
            <input class="bug-input" type="text" maxlength="${cap}" spellcheck="false" data-bug-note-text="${esc(project)}" data-bug-id="${id}" value="${esc(draft)}"${busy ? " disabled" : ""} aria-label="a note to append to bug ${id} in ${esc(project)}">
          </label>
          <button type="button" data-bug-note-send="${esc(project)}" data-bug-id="${id}" title="append this note with your name beside it - anybody may; only the finder may rewrite the entry itself"${busy ? " disabled" : ""}>Add note</button>
          <span class="bug-err" data-bug-note-err>${esc(error)}</span>
        </div>`;
}

/** What the entry became, if it became anything: the promoted row and the research row are two different facts, so they
    are two different lines - one is the fix, the other is the check. */
function bugRowsLine(entry) {
  const parts = [];
  if (entry?.rowId) parts.push(`<span class="bug-rowref mono" title="${esc(`promoted to a queue row${entry.rowAssistant ? ` in ${entry.rowAssistant}` : ""}`)}">row ${esc(String(entry.rowId))}${entry.rowAssistant ? ` in ${esc(entry.rowAssistant)}` : ""}</span>`);
  if (entry?.research?.rowId) {
    const where = entry.research.rowAssistant ? ` in ${esc(entry.research.rowAssistant)}` : "";
    parts.push(`<span class="bug-researchref mono" title="${esc("the RESEARCH row one press filed to check this finding")}">research row ${esc(String(entry.research.rowId))}${where}</span>`);
  }
  return parts.join("");
}

/** One entry: a summary that always shows severity, title, status, the last check's answer and what the entry became,
    and a body with the anchor, the repro, the check's evidence, the notes, and the four controls. `<details>` gives the
    expand for free and keeps it in the DOM, so the reader's press never costs a read.

    THERE IS NO AGE BADGE (row 1249, decision 1). The summary used to carry "<relTime> old"; staleness is the anchor's
    answer now, and an age would be a second, weaker claim about the same thing. */
function bugEntryHtml(project, entry, { promoting = null, busy = false, assistants = [] } = {}) {
  const id = Number(entry?.id ?? 0);
  const key = `${project}::${id}`;
  const open = bugState().openEntries.has(key);
  const status = String(entry?.status || "open").toLowerCase();
  const sev = bugSeverityLabel(entry?.severity);
  const found = bugFoundLine(entry);
  const links = (Array.isArray(entry?.links) ? entry.links : []).map(bugLinkHtml).filter(Boolean);
  const repro = String(entry?.repro || "");
  const body = String(entry?.body || "");
  const isPromoting = Boolean(promoting && Number(promoting.id) === id && promoting.project === project);
  const checkState = String(entry?.check?.state || "").toLowerCase();
  const checkedLine = checkState
    ? `<span class="bug-checked mono" title="${esc("the last re-check's own answer - press Recheck to read the working tree again")}">checked: ${esc(checkState)}</span>`
    : `<span class="bug-checked mono dimmer" title="${esc("never rechecked: the anchor is the only claim about this finding's freshness")}">not checked</span>`;
  const recheckError = bugState().actionErrors.get(key) || "";
  const research = entry?.research || null;
  const researchLine = research
    ? `<span class="bug-done mono">research: row ${esc(String(research.rowId))}</span>`
    : status === "open" || status === "promoted"
      ? `<button type="button" class="bug-research" data-bug-research="${esc(project)}" data-bug-id="${id}" title="one press files a RESEARCH row in the finder's queue, against this repo and this anchor, and records its id on the entry"${busy ? " disabled" : ""}>Research it</button>`
      : "";
  return `<details class="bug-entry sev-${esc(sev)} status-${esc(status)}" data-bug-id="${id}" data-bug-project="${esc(project)}"${open ? " open" : ""}>
      <summary title="${esc(`bug #${id}: press to read the anchor, the repro, the check and the controls`)}">
        <span class="bug-sev">${esc(sev)}</span>
        <span class="bug-title">${esc(String(entry?.title || ""))}</span>
        <span class="bug-status">${esc(status)}</span>
        ${checkedLine}
        ${bugRowsLine(entry)}
      </summary>
      <div class="bug-body">
        ${bugAnchorHtml(entry)}
        ${body ? `<p class="bug-said">${esc(body)}</p>` : ""}
        ${repro ? `<div class="bug-repro"><span class="bug-label">repro</span><pre class="mono">${esc(repro)}</pre></div>` : `<div class="bug-repro"><span class="bug-label">repro</span><span class="dimmer">the finder wrote no steps - ask for them before promoting this one</span></div>`}
        ${found ? `<div class="bug-meta mono dimmer">${esc(found)}</div>` : ""}
        ${links.length ? `<div class="bug-links">${links.join("")}</div>` : ""}
        ${bugCheckHtml(entry)}
        ${bugNotesHtml(entry)}
        <div class="bug-actions">
          <label class="bug-status-field" title="open is the only state the project's count draws; gone is the re-check's own answer; promoted is written by the promote action">status
            <select class="bug-select" data-bug-status="${esc(project)}" data-bug-id="${id}"${busy ? " disabled" : ""} aria-label="status of bug ${id} in ${esc(project)}">${bugStatusOptions(entry)}</select>
          </label>
          ${entry?.anchor
            ? `<button type="button" class="bug-recheck" data-bug-recheck="${esc(project)}" data-bug-id="${id}" title="re-read the project's working tree against this entry's anchor: answers still present, moved or gone and keeps the answer as the evidence"${busy ? " disabled" : ""}>Recheck</button>`
            : `<button type="button" class="bug-recheck" disabled title="this entry has no anchor, so there is nothing to re-read">Recheck</button>`}
          ${researchLine}
          ${status === "promoted" && entry?.rowId
            ? `<span class="bug-done mono">promoted: row ${esc(String(entry.rowId))}</span>`
            : `<button type="button" class="bug-promote-open" data-bug-promote="${esc(project)}" data-bug-id="${id}" title="opens the queue's add form pre-filled from this entry - nothing is filed until you press File the row"${busy ? " disabled" : ""}>Promote to a row</button>`}
        </div>
        ${recheckError ? `<span class="bug-err" data-bug-recheck-err>${esc(recheckError)}</span>` : ""}
        ${bugNoteFormHtml(project, entry, { busy })}
        ${isPromoting ? bugPromoteHtml(project, entry, { busy, assistants }) : ""}
      </div>
    </details>`;
}

/**
 * The repro's own steps, one entry per line, in the finder's order and with their own text. A step list IS the value of
 * the field (`lib/bugs.js` `cleanBlock` keeps the repro's lines and indentation), and this is the one place the page
 * reads it as steps - so the promote path, the research path and the detail it hands the queue cannot disagree.
 */
function bugReproSteps(entry) {
  return String(entry?.repro || "")
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/, ""))
    .filter((line) => line.trim());
}

/** One line, for the fields whose control is a single-line input: the title and the body. */
function bugOneLine(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

/**
 * The queue detail one entry becomes. THE STEPS STAY SEPARATE ITEMS (queue row 1286): the repro is written as its own
 * `repro:` block with one step per line, and the promote form's detail control is a textarea, so the press carries
 * those lines through instead of flattening them into one run-on sentence. The queue's detail is a string whose line
 * breaks are kept (`lib/assistant/queue.js` `pickTask` clips it and never collapses it), and the task card draws it
 * with `white-space: pre-line` (public/queue.css), so the row a worker opens lists the steps it will follow.
 */
function bugDetailText(entry, max = BUG_PROMOTE_DETAIL_MAX, extra = []) {
  const steps = bugReproSteps(entry);
  const said = [bugOneLine(entry?.body), steps.length ? `repro:\n${steps.join("\n")}` : "", ...extra].filter(Boolean).join("\n");
  return (said || bugOneLine(entry?.title)).slice(0, max);
}

/**
 * The queue add form's fields, pre-filled from one entry. The title and the detail are the entry's own words, clipped
 * to the queue's caps; the repro is carried in the detail under a REPRO heading, one step per line. The files are NOT
 * guessed: a bug's links are evidence, not the paths a fix will touch.
 */
function bugPrefill(entry) {
  const title = bugOneLine(entry?.title).slice(0, BUG_PROMOTE_TITLE_MAX);
  return { title, detail: bugDetailText(entry), files: "" };
}

/** The queue's add body for one promotion: the door the + Add task form itself posts to. */
function bugPromoteBody(project, entry, fields) {
  const assistantId = String(fields?.assistant || "").trim() || String(bugState().assistants[0]?.id || "");
  return {
    assistantId,
    action: "add",
    by: "the bug list",
    project,
    title: String(fields?.title || "").replace(/\s+/g, " ").trim().slice(0, BUG_PROMOTE_TITLE_MAX),
    detail: String(fields?.detail || "").slice(0, BUG_PROMOTE_DETAIL_MAX),
    files: String(fields?.files || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

/** The write that records a promotion: the state AND the row it became, in one call. */
function bugPromoteRecord(project, entry, task, assistantId) {
  return {
    project,
    id: entry?.id ?? null,
    status: "promoted",
    rowId: task?.id ?? null,
    rowAssistant: assistantId || task?.assistantId || null,
    by: "reader",
  };
}

/**
 * The queue's add body for the one-press RESEARCH row (row 1249, decision 2). It is the same door a promotion uses -
 * the queue's own add route - with three differences that make it a check rather than a fix: the stated tree kind is
 * `research` (the cut then knows the work is a question), the title says what is being checked, and the anchor's file
 * is carried in `files` so the row's own overlap guard reads the file the check will open. A research row's detail
 * names the bug and the anchor, so a worker who opens it has the evidence without a second read.
 */
function bugResearchBody(project, entry, assistantId) {
  const anchor = entry?.anchor || null;
  const title = `research: ${bugOneLine(entry?.title)}`.slice(0, BUG_PROMOTE_TITLE_MAX);
  const anchorLine = anchor
    ? `anchor: ${anchor.file}${anchor.commit ? ` at ${anchor.commit}` : ""} - quoted: ${bugOneLine(anchor.snippet)}`
    : "";
  // The same detail a promotion carries, one step per line, plus the two lines only a check needs.
  const detail = bugDetailText(entry, BUG_PROMOTE_DETAIL_MAX, [anchorLine, `bug #${Number(entry?.id) || 0} in ${project}`]);
  return {
    assistantId: String(assistantId || "").trim(),
    action: "add",
    by: "the bug list",
    project,
    kind: "research",
    title,
    detail,
    files: anchor?.file ? [anchor.file] : [],
  };
}

/** The write that records the research row on the entry: its id, the queue it landed in, and who pressed. */
function bugResearchRecord(project, entry, task, assistantId) {
  return {
    project,
    id: entry?.id ?? null,
    researchRowId: task?.id ?? null,
    researchRowAssistant: assistantId || task?.assistantId || null,
    by: "reader",
  };
}

/** The promote form: the queue's add fields, pre-filled, with the one press that files the row and records it. */
function bugPromoteHtml(project, entry, { busy = false, assistants = [] } = {}) {
  const rec = bugState().promoting || {};
  const fields = rec.project === project && Number(rec.id) === Number(entry.id) ? rec.fields || {} : bugPrefill(entry);
  const cap = bugState().caps || {};
  const titleMax = Number(cap.title) || BUG_PROMOTE_TITLE_MAX;
  const detailMax = Math.min(Number(cap.body) || BUG_PROMOTE_DETAIL_MAX, BUG_PROMOTE_DETAIL_MAX);
  const roster = Array.isArray(assistants) && assistants.length ? assistants : bugState().assistants;
  const want = String(fields.assistant || rec.assistant || entry?.found_by?.assistant || roster?.[0]?.id || "").trim();
  const options = (Array.isArray(roster) ? roster : [])
    .filter((a) => a && a.id)
    .map((a) => `<option value="${esc(a.id)}"${String(a.id) === want ? " selected" : ""}>${esc(a.name || a.id)}</option>`)
    .join("");
  return `<div class="bug-promote" data-bug-promote-form="${esc(project)}" data-bug-id="${Number(entry.id)}">
      <span class="bug-label">promote bug #${Number(entry.id)} to a queue row</span>
      <div class="bug-promote-line">
        <label title="which assistant's queue the row is filed into - a task id is per assistant">assistant
          <select class="bug-select" data-bug-promote-assistant="${esc(project)}"${busy ? " disabled" : ""} aria-label="assistant whose queue the row is filed into">${options || `<option value="">(no assistant on the roster)</option>`}</select>
        </label>
      </div>
      <div class="bug-promote-line">
        <label class="bug-grow" title="the row's title - the entry's own words, editable">title
          <input class="bug-input" type="text" maxlength="${BUG_PROMOTE_TITLE_MAX}" spellcheck="false" data-bug-promote-title="${esc(project)}" value="${esc(String(fields.title ?? ""))}"${busy ? " disabled" : ""} aria-label="the queue row's title">
        </label>
      </div>
      <div class="bug-promote-line is-detail">
        <label class="bug-grow" title="the row's detail - the observation and its repro, one step per line, editable">detail
          <textarea class="bug-input bug-detail-box" rows="4" maxlength="${detailMax}" spellcheck="false" data-bug-promote-detail="${esc(project)}"${busy ? " disabled" : ""} aria-label="the queue row's detail, one repro step per line">${esc(String(fields.detail ?? ""))}</textarea>
        </label>
      </div>
      <div class="bug-promote-line">
        <label class="bug-grow" title="optional: comma-separated paths the fix will touch - the row's own overlap guard reads them">files
          <input class="bug-input mono" type="text" maxlength="300" spellcheck="false" data-bug-promote-files="${esc(project)}" value="${esc(String(fields.files ?? ""))}"${busy ? " disabled" : ""} aria-label="the paths the row will touch, comma separated">
        </label>
      </div>
      <div class="bug-promote-line bug-promote-actions">
        <button type="button" class="primary" data-bug-promote-file="${esc(project)}" data-bug-id="${Number(entry.id)}" title="files this row into the assistant's queue, then records the row id on the entry"${busy ? " disabled" : ""}>File the row</button>
        <button type="button" data-bug-promote-cancel="${esc(project)}" title="close the form - nothing is filed"${busy ? " disabled" : ""}>cancel</button>
        <span class="bug-err" data-bug-promote-err>${esc(String(bugState().promoting?.error || ""))}</span>
      </div>
      <span class="bug-note dimmer">the queue's own add route files it; nothing is written until this press, and the entry records the row id it gets.</span>
    </div>`;
}

/** The whole bar: the line, the tools, the list. */
function bugsBarHtml(name) {
  if (!bugsBarOpen(name)) return "";
  const view = bugState().views.get(name) || { loading: true, entries: [], error: "", at: 0 };
  const counts = bugCountsOf(name);
  const line = view.error
    ? `the list could not be read: ${view.error}`
    : counts
      ? `${counts.open} open, ${counts.total} in the list - severity first, then age`
      : view.loading
        ? "reading this project's bug list..."
        : "no bug has been filed against this project";
  // THE FORM FOLLOWS THE PRESS (queue row 1319). One record names one promotion, and only the surface the press was
  // made on draws it: a form opened from the global Bugs page is drawn ON the page, never in the bar underneath it.
  const promoting = bugState().promoting?.surface === "page" ? null : bugState().promoting;
  return `<div class="host-form bugs-form" data-bugs-bar="${esc(name)}">
      <span class="mono host-line${view.error ? " clone-err" : ""}" data-bugs-status>${esc(line)}</span>
      <span class="bugs-tools">
        ${view.loading ? `<span class="bugs-reading dimmer" data-bugs-reading>refreshing...</span>` : ""}
        <button type="button" data-bugs-reload="${esc(name)}" title="read this project's bug list again">Refresh</button>
        <button type="button" data-bugs-all="1" title="open the global Bugs page: every project's entries, filterable by project, severity and status">all bugs</button>
        <button type="button" data-bugs-close="${esc(name)}" title="close the bugs bar">close</button>
      </span>
      <span class="bugs-hint mono dimmer">any agent may file one: POST /api/bugs {project, title, body, repro, severity, found_by}</span>
      <div class="bugs-list" data-bugs-list="${esc(name)}">
        ${(view.entries || []).map((entry) => bugEntryHtml(name, entry, { promoting, busy: Boolean(view.busy), assistants: bugState().assistants })).join("") || (view.loading ? "" : `<span class="bug-empty dimmer">nothing filed yet - any agent may file the first one</span>`)}
      </div>
    </div>`;
}

/** The bar's node in one project's section. */
function bugsBarNode(name) {
  const sec = document.querySelector(`section.project[data-project="${CSS.escape(name)}"]`);
  return sec ? sec.querySelector(`[data-bugs-bar="${CSS.escape(name)}"]`) : null;
}

/** Repaint one project's bar in place, keeping the section's other nodes alone. */
function repaintBugsBar(name) {
  const node = bugsBarNode(name);
  const html = bugsBarHtml(name);
  if (!node) {
    if (html) repaintBar(name, "bugs");
    return;
  }
  if (!html) {
    repaintBar(name, "bugs");
    return;
  }
  // A form being typed into is not rebuilt under the reader: the fields are the same nodes, and only the list and the
  // line are replaced. The one exception is the promote form itself opening or closing, which is a node change.
  const oldList = node.querySelector("[data-bugs-list]");
  const oldLine = node.querySelector("[data-bugs-status]");
  const oldBar = node;
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const fresh = holder.firstElementChild;
  const freshList = fresh.querySelector("[data-bugs-list]");
  const freshLine = fresh.querySelector("[data-bugs-status]");
  const wantForm = fresh.querySelector("[data-bug-promote-form]");
  const haveForm = oldBar.querySelector("[data-bug-promote-form]");
  const formChanged = Boolean(wantForm) !== Boolean(haveForm) || (wantForm && haveForm && wantForm.dataset.bugId !== haveForm.dataset.bugId);
  if (oldLine && freshLine) oldLine.outerHTML = freshLine.outerHTML;
  if (oldList && freshList && !formChanged) oldList.innerHTML = freshList.innerHTML;
  else oldBar.outerHTML = html;
  const tools = oldBar.querySelector(".bugs-tools");
  const freshTools = fresh.querySelector(".bugs-tools");
  if (tools && freshTools && tools.innerHTML !== freshTools.innerHTML) tools.innerHTML = freshTools.innerHTML;
}
// ---- end the bugs section

// ---- the bugs reads and writes -----------------------------------------------------------------------------------
// Everything below is the network and the DOM: kept out of the slice above so a page test can drive the renderers and
// the pre-fill without a document.

/**
 * ONE PLACE A WRITE ANNOUNCES ITSELF. Every press that changes the store calls this: the project's chip is repainted,
 * the header's global count is repainted, and one event tells the global page (public/board/bugs-page.js) to read again.
 * The event is what keeps the two surfaces - the project's bar and the fleet-wide page - from disagreeing after a
 * status change, a note, a re-check or a research row, without either module calling into the other.
 */
function bugsWritten(name) {
  refreshBugsChip(name);
  if (typeof paintBugsHeaderChip === "function") paintBugsHeaderChip();
  try {
    document.dispatchEvent(new CustomEvent("wag:bugs-changed", { detail: { project: name } }));
  } catch {
    /* a page without CustomEvent (a test harness) keeps the two function calls above */
  }
}

/** The counts read: one request, every project's open count. A refused read leaves the last answer and says so. */
async function loadBugCounts({ force = false } = {}) {
  const bs = bugState();
  if (bs.countsLoading) return bs.counts;
  if (!force && bs.counts && Date.now() - bs.countsAt < 30_000) return bs.counts;
  bs.countsLoading = true;
  try {
    const r = await apiFetch("/api/bugs");
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    const map = new Map();
    for (const rec of Array.isArray(d.projects) ? d.projects : []) {
      if (!rec || !rec.project) continue;
      map.set(String(rec.project), { ...rec.counts, file: rec.file || null });
    }
    bs.counts = map;
    bs.countsAt = Date.now();
    bs.countsError = "";
    bs.assistants = Array.isArray(d.assistants) && d.assistants.length ? d.assistants : bs.assistants;
    bs.caps = d.caps || bs.caps;
    if (Array.isArray(d.severities) && d.severities.length) bs.severities = d.severities;
    if (Array.isArray(d.statuses) && d.statuses.length) bs.statuses = d.statuses;
    refreshAllBugChips();
    if (typeof paintBugsHeaderChip === "function") paintBugsHeaderChip();
  } catch (err) {
    bs.countsError = String((err && err.message) || err);
    bs.countsAt = Date.now();
  } finally {
    bs.countsLoading = false;
  }
  return bs.counts;
}

/** One project's list. A single in-flight read per project, so a press plus a repaint cannot queue two. */
async function loadBugs(name, { force = false } = {}) {
  const bs = bugState();
  const prior = bs.views.get(name);
  if (prior?.inflight && !force) return prior.inflight;
  bs.views.set(name, { ...(prior || {}), loading: true, error: "", entries: prior?.entries || [] });
  repaintBugsBar(name);
  const read = apiFetch(`/api/bugs?project=${encodeURIComponent(name)}`)
    .then(async (r) => {
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      bs.views.set(name, { loading: false, error: "", entries: bugOrder(Array.isArray(d.bugs) ? d.bugs : []), at: Date.now(), inflight: null, counts: d.counts || null });
      if (d.counts) {
        if (!bs.counts) bs.counts = new Map();
        bs.counts.set(name, { ...d.counts, file: d.file || null });
        bs.countsAt = Date.now();
      }
      if (Array.isArray(d.assistants) && d.assistants.length) bs.assistants = d.assistants;
      if (d.caps) bs.caps = d.caps;
      refreshBugsChip(name);
      if (typeof paintBugsHeaderChip === "function") paintBugsHeaderChip();
    })
    .catch((err) => {
      bs.views.set(name, { loading: false, error: String((err && err.message) || err), entries: prior?.entries || [], at: Date.now(), inflight: null });
    })
    .finally(() => {
      repaintBugsBar(name);
    });
  bs.views.set(name, { ...(bs.views.get(name) || {}), inflight: read });
  return read;
}

/** The chip's press and the bar's close control. */
async function toggleBugsBar(name) {
  if (bugsBarOpen(name)) {
    closeBugsBar(name);
    return;
  }
  openBar(name, "bugs");
  repaintBar(name, "bugs");
  refreshBugsChip(name);
  await loadBugs(name);
}

function closeBugsBar(name) {
  closeBar(name, "bugs");
  const bs = bugState();
  if (bs.promoting && bs.promoting.project === name) bs.promoting = null;
  repaintBar(name, "bugs");
  refreshBugsChip(name);
}

/** The one status write. A promoted entry's select offers the other states, and leaving promoted drops the row ref. */
async function setBugStatus(name, id, status) {
  const bs = bugState();
  const view = bs.views.get(name);
  if (view) bs.views.set(name, { ...view, busy: true });
  repaintBugsBar(name);
  try {
    const r = await apiFetch("/api/bugs/update", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ project: name, id: Number(id), status: String(status), by: "reader" }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    showBanner(d.note || `${name}: bug #${id} is ${status}`);
    bs.actionErrors.delete(`${name}::${Number(id)}`);
    if (bs.views.has(name)) bs.views.set(name, { ...bs.views.get(name), busy: false });
    await Promise.all([loadBugs(name, { force: true }), loadBugCounts({ force: true })]);
    bugsWritten(name);
  } catch (err) {
    if (bs.views.has(name)) bs.views.set(name, { ...bs.views.get(name), busy: false, error: String((err && err.message) || err) });
    repaintBugsBar(name);
    showBanner(`${name}: bug #${id} was not changed - ${String((err && err.message) || err)}`);
  }
}

/**
 * ONE PRESS RECHECKS ONE ENTRY (row 1249, decisions 1 and 3). The route reads the project's working tree against the
 * entry's anchor and answers present, moved or gone; the answer is stored with its own output, and a `gone` one moves
 * the status. The entry is never removed: a gone finding stays in the list, greyed, with the check's text as the reason
 * it reads that way. A refused check (no anchor, an unscanned project, a git that could not run) says so beside the
 * entry and leaves the old answer alone, because a stale answer under a failed check would be a lie about freshness.
 */
async function setBugRecheck(name, id) {
  const bs = bugState();
  const key = `${name}::${Number(id)}`;
  const view = bs.views.get(name);
  if (view) bs.views.set(name, { ...view, busy: true });
  bs.actionErrors.delete(key);
  repaintBugsBar(name);
  try {
    const r = await apiFetch("/api/bugs/recheck", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ project: name, id: Number(id), by: "reader" }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    showBanner(d.note || `${name}: bug #${id} rechecked - ${d.state}`);
    if (bs.views.has(name)) bs.views.set(name, { ...bs.views.get(name), busy: false });
    await Promise.all([loadBugs(name, { force: true }), loadBugCounts({ force: true })]);
    bugsWritten(name);
  } catch (err) {
    bs.actionErrors.set(key, `the re-check answered nothing: ${String((err && err.message) || err)}`);
    if (bs.views.has(name)) bs.views.set(name, { ...bs.views.get(name), busy: false });
    await loadBugs(name, { force: true });
    repaintBugsBar(name);
    showBanner(`${name}: bug #${id} was not rechecked - ${String((err && err.message) || err)}`);
  }
}

/**
 * A NOTE IS APPENDED BY ANYBODY (decision 4). The request carries the note and the caller's name and nothing else, so
 * there is no shape in which this press could rewrite the entry: the store's own authorship guard would refuse it, and
 * this path never asks. The draft is cleared only when the write lands.
 */
async function submitBugNote(name, id) {
  const bs = bugState();
  const key = `${name}::${Number(id)}`;
  const view = bs.views.get(name);
  const text = String(bs.noteDrafts.get(key) || "").trim();
  if (!text) {
    bs.noteErrors.set(key, "a note needs text: type the sentence to append");
    repaintBugsBar(name);
    return;
  }
  bs.noteErrors.delete(key);
  if (view) bs.views.set(name, { ...view, busy: true });
  repaintBugsBar(name);
  try {
    const r = await apiFetch("/api/bugs/update", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ project: name, id: Number(id), note: text, by: "reader" }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    bs.noteDrafts.delete(key);
    showBanner(d.note || `${name}: a note was appended to bug #${id}`);
    if (bs.views.has(name)) bs.views.set(name, { ...bs.views.get(name), busy: false });
    await loadBugs(name, { force: true });
    bugsWritten(name);
  } catch (err) {
    bs.noteErrors.set(key, String((err && err.message) || err));
    if (bs.views.has(name)) bs.views.set(name, { ...bs.views.get(name), busy: false });
    repaintBugsBar(name);
    showBanner(`${name}: the note was not appended to bug #${id} - ${String((err && err.message) || err)}`);
  }
}

/**
 * ONE PRESS FILES A RESEARCH ROW (decision 2). This is the promotion's own two-write shape, with the deliberate part
 * removed because the reader asked for a single press: the queue's add route mints a RESEARCH row against this repo,
 * the anchor's file and the entry's own words, and the id it answers with is written back onto the entry. A failed
 * queue write files nothing; a failed second write leaves the row filed and says so, so a row that exists is never
 * silently unrecorded.
 */
async function submitBugResearch(name, id) {
  const bs = bugState();
  const key = `${name}::${Number(id)}`;
  const view = bs.views.get(name);
  const entry = (view?.entries || []).find((e) => Number(e.id) === Number(id));
  if (!entry) return;
  if (entry.research?.rowId) {
    showBanner(`${name}: bug #${id} already names research row ${entry.research.rowId} - one check per entry`);
    return;
  }
  const roster = Array.isArray(bs.assistants) ? bs.assistants : [];
  const want = String(entry?.found_by?.assistant || "").trim();
  const chosen = roster.find((a) => String(a?.id || "") === want) || roster[0] || null;
  if (!chosen) {
    bs.actionErrors.set(key, "no assistant queue is on the roster, so there is nowhere to file the research row");
    repaintBugsBar(name);
    return;
  }
  bs.actionErrors.delete(key);
  if (view) bs.views.set(name, { ...view, busy: true });
  repaintBugsBar(name);
  let task = null;
  try {
    const q = await apiFetch("/api/assistant/queue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bugResearchBody(name, entry, chosen.id)),
    });
    const qd = await q.json().catch(() => ({}));
    if (!q.ok) throw Object.assign(new Error(qd.error || `HTTP ${q.status}`), { at: "queue" });
    task = qd.task || null;
    if (!task || task.id == null) throw Object.assign(new Error("the queue answered without a row id"), { at: "queue" });
  } catch (err) {
    bs.actionErrors.set(key, `the research row was not filed: ${String((err && err.message) || err)}`);
    if (bs.views.has(name)) bs.views.set(name, { ...bs.views.get(name), busy: false });
    repaintBugsBar(name);
    return;
  }
  try {
    const u = await apiFetch("/api/bugs/update", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bugResearchRecord(name, entry, task, chosen.id)),
    });
    const ud = await u.json().catch(() => ({}));
    if (!u.ok) throw new Error(ud.error || `HTTP ${u.status}`);
    showBanner(ud.note || `${name}: bug #${entry.id} now names research row ${task.id}`);
    if (bs.views.has(name)) bs.views.set(name, { ...bs.views.get(name), busy: false });
    await Promise.all([loadBugs(name, { force: true }), loadBugCounts({ force: true })]);
    bugsWritten(name);
  } catch (err) {
    bs.actionErrors.set(key, `research row ${task.id} WAS filed, but the entry could not record it: ${String((err && err.message) || err)}`);
    if (bs.views.has(name)) bs.views.set(name, { ...bs.views.get(name), busy: false });
    await loadBugs(name, { force: true });
    repaintBugsBar(name);
  }
}

/**
 * THE FORM FOLLOWS THE PRESS (queue row 1319). A promotion opened from the global Bugs page used to set the record,
 * repaint the PROJECT'S bar and focus the input inside it - a node behind the page's own overlay - so the page drew
 * nothing and the press looked like a no-op. The record now names the surface the press was made on, that surface is
 * the one that draws the form, the repaint is the one that surface owns, and the caret lands in the form the reader
 * can actually see.
 */

/** The entry a press names, from whichever surface drew it: the bar's own read, or the global page's single read. */
function bugEntryOf(name, id) {
  const fromBar = (bugState().views.get(name)?.entries || []).find((rec) => Number(rec.id) === Number(id));
  if (fromBar) return fromBar;
  const page = bugState().page;
  return (page?.entries || []).find((rec) => rec?.project === name && Number(rec.id) === Number(id)) || null;
}

/** The promote form in the document, wherever the press was made. Exactly one surface draws it, so there is one match. */
function bugPromoteFormNode(name) {
  for (const form of document.querySelectorAll("[data-bug-promote-form]")) {
    if (form.dataset.bugPromoteForm === String(name)) return form;
  }
  return null;
}

/** Repaint the surface that holds the form: the bar always (one store, one list), the page when it is open. */
function repaintBugSurface(name) {
  repaintBugsBar(name);
  if (typeof paintBugPageList === "function") paintBugPageList();
}

/** Put the caret in the form and bring it into view, so a press never opens a form the reader has to hunt for. */
function focusBugPromoteForm() {
  const form = bugPromoteFormNode(bugState().promoting?.project);
  if (!form) return;
  if (typeof form.scrollIntoView === "function") form.scrollIntoView({ block: "nearest" });
  const input = form.querySelector("[data-bug-promote-title]");
  if (input && typeof input.focus === "function") input.focus({ preventScroll: true });
}

/** The promote action: open the form on the surface the press came from, pre-filled, with the entry's own words. */
function openBugPromote(name, id, { from = "bar" } = {}) {
  const entry = bugEntryOf(name, id);
  if (!entry) return;
  const fields = bugPrefill(entry);
  fields.assistant = String(entry?.found_by?.assistant || bugState().assistants[0]?.id || "");
  const surface = from === "page" ? "page" : "bar";
  bugState().promoting = { project: name, id: Number(id), fields, error: "", busy: false, surface };
  bugState().openEntries.add(`${name}::${Number(id)}`);
  repaintBugSurface(name);
  focusBugPromoteForm();
}

function closeBugPromote(name) {
  const rec = bugState().promoting;
  const id = Number(rec?.id ?? 0);
  const surface = rec?.surface === "page" ? "page" : "bar";
  if (rec) bugState().promoting = null;
  repaintBugSurface(name);
  // Hand the caret back to the entry the form belonged to, on the surface that drew it.
  const root = surface === "page" ? document.getElementById("bugs-page") : bugsBarNode(name);
  const summary = root?.querySelector(`details.bug-entry[data-bug-id="${id}"] > summary`);
  if (summary && typeof summary.focus === "function") summary.focus({ preventScroll: true });
}

/** A field the reader typed: kept on the promoting record, so a repaint cannot take it back. */
function bugPromoteField(name, field, value) {
  const rec = bugState().promoting;
  if (!rec || rec.project !== name) return;
  rec.fields = { ...(rec.fields || {}), [field]: value };
}

/**
 * File the row, then record it. TWO WRITES, in this order and not the other: the queue's add route mints the row and
 * its id, and only then can the entry name what it became. A failed queue write leaves the entry open and says why; a
 * failed second write leaves the row filed and says so, so the reader knows a row exists that the entry has not
 * recorded rather than believing nothing happened.
 */
async function submitBugPromote(name, id) {
  const bs = bugState();
  const rec = bs.promoting;
  const entry = bugEntryOf(name, id);
  if (!rec || rec.project !== name || Number(rec.id) !== Number(id) || !entry) return;
  const form = bugPromoteFormNode(name);
  const readField = (sel, fallback) => {
    const node = form?.querySelector(sel);
    return node && typeof node.value === "string" ? node.value : fallback;
  };
  const fields = {
    assistant: readField("[data-bug-promote-assistant]", rec.fields?.assistant || ""),
    title: readField("[data-bug-promote-title]", rec.fields?.title || ""),
    detail: readField("[data-bug-promote-detail]", rec.fields?.detail || ""),
    files: readField("[data-bug-promote-files]", rec.fields?.files || ""),
  };
  rec.fields = fields;
  if (!String(fields.title || "").trim()) {
    rec.error = "the row needs a title: the entry's own title is pre-filled, and an empty one files nothing";
    repaintBugSurface(name);
    return;
  }
  const body = bugPromoteBody(name, entry, fields);
  if (!body.assistantId) {
    rec.error = "no assistant queue is on the roster, so there is nowhere to file the row";
    repaintBugSurface(name);
    return;
  }
  rec.busy = true;
  rec.error = "";
  repaintBugSurface(name);
  let task = null;
  try {
    const q = await apiFetch("/api/assistant/queue", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const qd = await q.json().catch(() => ({}));
    if (!q.ok) throw Object.assign(new Error(qd.error || `HTTP ${q.status}`), { at: "queue" });
    task = qd.task || null;
    if (!task || task.id == null) throw Object.assign(new Error("the queue answered without a row id"), { at: "queue" });
  } catch (err) {
    rec.busy = false;
    rec.error = `the row was not filed: ${String((err && err.message) || err)}`;
    repaintBugSurface(name);
    return;
  }
  try {
    const u = await apiFetch("/api/bugs/update", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(bugPromoteRecord(name, entry, task, body.assistantId)),
    });
    const ud = await u.json().catch(() => ({}));
    if (!u.ok) throw new Error(ud.error || `HTTP ${u.status}`);
    // Where the press was made is where the caret goes back to: a page repaint replaces the list the form lived in, so
    // the page is TOLD which entry to focus once its own read lands (queue row 1319, the keyboard half).
    const wasPage = rec.surface === "page";
    bs.promoting = null;
    showBanner(ud.note || `${name}: bug #${entry.id} promoted to row ${task.id}`);
    await Promise.all([loadBugs(name, { force: true }), loadBugCounts({ force: true })]);
    bugsWritten(name);
    if (wasPage && typeof focusBugPageEntry === "function") focusBugPageEntry(name, Number(entry.id));
  } catch (err) {
    rec.busy = false;
    rec.error = `row ${task.id} WAS filed, but the entry could not record it: ${String((err && err.message) || err)}`;
    repaintBugSurface(name);
    await Promise.all([loadBugs(name, { force: true }), loadBugCounts({ force: true })]);
  }
}

// ---- the wiring -------------------------------------------------------------------------------------------------
// One listener per gesture, delegated: the chip, the reload and close controls, the expand record, the status select
// and the promote action. The chip's press stops here, like every other chip in the head, so the project does not fold
// under the press.
document.addEventListener(
  "toggle",
  (e) => {
    const entry = e.target && e.target.closest && e.target.closest("details.bug-entry");
    if (!entry) return;
    // The entry carries its own project now, so the same record serves the project's bar AND the global page: an
    // expanded entry stays expanded through a write whichever surface drew it.
    const key = `${entry.dataset.bugProject}::${entry.dataset.bugId}`;
    if (entry.open) bugState().openEntries.add(key);
    else bugState().openEntries.delete(key);
  },
  true,
);

document.addEventListener("click", (e) => {
  const reload = e.target.closest && e.target.closest("[data-bugs-reload]");
  if (reload) {
    e.preventDefault();
    e.stopPropagation();
    void loadBugs(reload.dataset.bugsReload, { force: true });
    return;
  }
  const all = e.target.closest && e.target.closest("[data-bugs-all]");
  if (all) {
    e.preventDefault();
    e.stopPropagation();
    if (typeof openBugPage === "function") openBugPage();
    return;
  }
  const recheck = e.target.closest && e.target.closest("[data-bug-recheck]");
  if (recheck) {
    e.preventDefault();
    e.stopPropagation();
    void setBugRecheck(recheck.dataset.bugRecheck, recheck.dataset.bugId);
    return;
  }
  const research = e.target.closest && e.target.closest("[data-bug-research]");
  if (research) {
    e.preventDefault();
    e.stopPropagation();
    void submitBugResearch(research.dataset.bugResearch, research.dataset.bugId);
    return;
  }
  const note = e.target.closest && e.target.closest("[data-bug-note-send]");
  if (note) {
    e.preventDefault();
    e.stopPropagation();
    void submitBugNote(note.dataset.bugNoteSend, note.dataset.bugId);
    return;
  }
  const close = e.target.closest && e.target.closest("[data-bugs-close]");
  if (close) {
    e.preventDefault();
    e.stopPropagation();
    closeBugsBar(close.dataset.bugsClose);
    return;
  }
  const open = e.target.closest && e.target.closest("[data-bug-promote]");
  if (open) {
    e.preventDefault();
    e.stopPropagation();
    // The press knows its own surface: a Promote inside the global page opens the form there, in front of the reader.
    openBugPromote(open.dataset.bugPromote, open.dataset.bugId, { from: open.closest("#bugs-page") ? "page" : "bar" });
    return;
  }
  const cancel = e.target.closest && e.target.closest("[data-bug-promote-cancel]");
  if (cancel) {
    e.preventDefault();
    e.stopPropagation();
    closeBugPromote(cancel.dataset.bugPromoteCancel);
    return;
  }
  const file = e.target.closest && e.target.closest("[data-bug-promote-file]");
  if (file) {
    e.preventDefault();
    e.stopPropagation();
    void submitBugPromote(file.dataset.bugPromoteFile, file.dataset.bugId);
    return;
  }
});

document.addEventListener("change", (e) => {
  const select = e.target.closest && e.target.closest("[data-bug-status]");
  if (select) {
    void setBugStatus(select.dataset.bugStatus, select.dataset.bugId, select.value);
    return;
  }
  const assistant = e.target.closest && e.target.closest("[data-bug-promote-assistant]");
  if (assistant) bugPromoteField(assistant.dataset.bugPromoteAssistant, "assistant", assistant.value);
});

document.addEventListener("input", (e) => {
  // The note being typed is kept on the page's state, per entry: the list is rebuilt after every write, and words typed
  // into a box that is about to be replaced are words thrown away.
  const note = e.target.closest && e.target.closest("[data-bug-note-text]");
  if (note) {
    bugState().noteDrafts.set(`${note.dataset.bugNoteText}::${Number(note.dataset.bugId)}`, note.value);
    return;
  }
  const map = [
    ["data-bug-promote-title", "title"],
    ["data-bug-promote-detail", "detail"],
    ["data-bug-promote-files", "files"],
  ];
  for (const [attr, field] of map) {
    const node = e.target.closest && e.target.closest(`[${attr}]`);
    if (!node) continue;
    bugPromoteField(node.getAttribute(attr), field, node.value);
    return;
  }
});