// waves-lane.js - the Initiatives tab's wave lane, as pure functions with a test beside them.
//
// WHY THIS IS A MODULE AND NOT A TEMPLATE LITERAL IN THE PAINTER. The lane's three claims are the acceptance for the
// first slice, and each one has a wrong answer that still looks right in a screenshot:
//
//   * THE STATE WORD IS THE READ'S, NOT THE RECORD'S. A wave has no stored state; the lane draws `wave.state`, which
//     lib/waves.js folded on that read. A painter that invented "open" or defaulted a missing state to "ready" would
//     show a wave the server never called ready.
//   * A GATE CHIP NAMES THE CHECK AND WHAT THE LIVE READ SAID. "met", "not met" and "cannot tell" are three answers on
//     purpose: the design keeps "the work is not there" apart from "the panel cannot see it". A chip that drew the
//     check name alone would make an unknown gate look passed.
//   * A MEMBER'S STATE IS THE TASK'S OWN. queued, running, parked and done are the queue's four states; the lane draws
//     them verbatim and never infers one from the wave.
//   * A LANE IS DRAWN ONLY WHEN THE WAVE HOLDS MORE THAN ONE. A wave's lanes are derived on the read
//     (lib/waves.js `waveLanes`); a wave with no lane of its own holds ONE IMPLICIT LANE and is drawn exactly as it
//     was before lanes existed, with no lane block and no new attribute. Two or more lanes are drawn as lanes, because
//     that is the fact the close depends on - and a lane whose read answered cannot tell says so, never "no trees".
//   * THE AUTO SWITCH IS DRAWN AS THE READ ANSWERED IT. `auto` is the wave's own record; `autoOpen` is what the read
//     derived from the wave BEFORE it (lib/waves.js `waveAutoOpens`). A wave whose predecessor has the switch off
//     draws exactly the markup it drew before this row plus, once that predecessor is done, the one sentence a person
//     acts on (`surface`: "W1 done, W2 ready - press to open"): off starts nothing, so the lane owes the reader the
//     press. A wave a switch opened says which wave opened it, and that the panel's settle driver started its first
//     queued card. A switch that is on and did not open says why, with the gate's own word: a cannot-tell predecessor
//     is drawn "cannot tell", never as a wait that looks healthy.
//   * THE CONTROLS AUTHOR A RECORD AND NOTHING ELSE, WITH ONE PRESS THAT OPENS A WAVE. With a writer in the panel the
//     lane gains one "Add a wave" on the section head and Edit / Up / Down / Delete on a station. They post the seven
//     fields a record has (plus the position a move names), and the answer is the server's own fold, so a control can
//     never paint a state, a lane or a member list into the store. The ONE press that changes work rather than a
//     record is the sentence a read owes a person (row 1001): a real button that asks the route to start the wave's
//     first queued card through the settle driver's own cut path. It never folds the card, and it is drawn only when
//     the wave can actually open. The lane still opens nothing by itself, closes nothing and joins nothing: a wave is
//     authored here, and every word about its state is still computed on the read. The controls are drawn only when
//     the caller says a writer exists (`opts.canWrite`), so the default answer is exactly the read this module drew
//     before them.
//
// Published on globalThis as `wtWavesLane`, loaded as a classic script by public/index.html before assistant.js, and
// imported by test/waves-lane.test.js - the same load contract public/core/initiative-fold.js has. Nothing here
// touches the DOM or reads a document: every function takes plain data and an escape function, and answers a string.
(function (root) {
  "use strict";

  const GATE_WORDS = Object.freeze({ met: "met", unmet: "not met", unknown: "cannot tell", none: "no gate", abandoned: "abandoned" });
  const MEMBER_STATES = Object.freeze(["queued", "running", "ready", "parked", "done"]);
  // What a member row may be DRAWN as. The five queue states are lib/assistant/queue.js's; `abandoned` is not a sixth
  // state - it is a person's named decision recorded beside the row (lib/waves.js `waveMember`), and the lane draws it
  // in place of the state word because a row that happens to say `queued` no longer describes work nobody will do.
  const MEMBER_WORDS = Object.freeze([...MEMBER_STATES, "abandoned"]);
  const GATE_TONES = Object.freeze({ met: "is-met", unmet: "is-unmet", unknown: "is-unknown", none: "is-none", abandoned: "is-abandoned" });

  function defaultEsc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  /** The word a gate's live read answered. Unknown states are drawn as themselves, never as a pass. */
  const gateWord = (gate) => GATE_WORDS[gate && gate.state] || GATE_WORDS.none;

  /** One gate chip: what is checked, what the read answered, and the sentence behind the answer. */
  function gateChipHtml(kind, gate, esc = defaultEsc) {
    const state = gate && GATE_TONES[gate.state] ? gate.state : "none";
    const check = gate && gate.check ? String(gate.check) : "no check";
    // A GATE WITH NOTHING TO READ IT AGAINST is not "no gate": a wave authored a moment ago names its checks and has no
    // member yet, and the chip must say that rather than claim the check was never set.
    const tone = state === "none" && gate && gate.check ? "nothing to check" : null;
    const why = gate && gate.why ? String(gate.why) : "";
    const label = `${kind} ${check}`;
    const word = tone || gateWord(gate);
    return `<span class="chip wave-gate ${GATE_TONES[state]}" data-wave-gate="${esc(kind)}" data-gate-state="${esc(state)}"${tone ? ' data-gate-tone="nothing-to-check"' : ""} title="${esc(`${label}: ${word}${why ? ` - ${why}` : ""}`)}">${esc(label)} - ${esc(word)}</span>`;
  }

  /**
   * The tag the worktree column's owner chip draws ("A3", "M1"), from the same rule public/app.js `ownerTagOf`
   * applies: the number is the one the role label ends in, the letters are that label's initials. It is written a
   * second time here because this script loads before public/app.js and cannot reach into it - and the two chips are
   * one fact ("who owns this"), so they must read the same tag. Kept identical to that rule, minus the em dash it
   * also splits on: this file carries plain hyphens only.
   */
  function ownerTagOf(member) {
    const source = String((member && (member.assistantLabel || member.assistantName)) || "").trim();
    const m = /^(.*?)[\s#]*(\d+)\s*$/.exec(source);
    const words = String(m ? m[1] : source)
      .split(/[\s/-]+/)
      .filter(Boolean);
    const initials = words
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
    return `${initials || "A"}${m ? m[2] : ""}`;
  }

  /**
   * One member: its id, its owner CHIP, its task's own state - or its named abandonment - its title, its project when
   * it has one, then the reports chip on the right, with the list behind it when the reader has unfolded it.
   *
   * THE ORDER IS THE READER'S (row 295, ask 1): `#<id> | owner | status | <name ...>`, with the reports chip still at
   * the right edge. The id leads, the two facts about WHO and WHERE it is come straight after it, and the words take
   * the rest of the line; the project tag travels with the title because it names the same thing. Nothing else moved -
   * the bar is still the section's full width and it still gains no scrollbar (row 291).
   *
   * THE BAR IS A PRESS (row 291, ask 2). `data-wave-open` names the owner and the task, so a press anywhere on the row
   * opens that task in the OWNING assistant's queue through the queue's own opener (`window.__assistantTaskRef`, the
   * one the chart's `#405` anchors and the initiative task cards use). The title is a BUTTON for the keyboard, because
   * a row that is one big `role="button"` would contain three more buttons - the two chips and the title - which is a
   * nesting a screen reader narrates wrong.
   *
   * THE OWNER CHIP (ask 3) is `.owner-tag`: the very class the worktree column's owner cell draws, so the two chips
   * are one look and one fact. It is a button with the id and the title already on it, and its press asks that
   * assistant about this task (`window.__assistantQuestionAbout`).
   *
   * A `<div>`, not the `<span>` this row used to be: it holds block content (the button, the reports list).
   */
  function memberHtml(member, esc = defaultEsc, opts = {}) {
    const abandoned = member && member.abandoned && String(member.abandoned.reason || "").trim() ? String(member.abandoned.reason).trim() : "";
    const state = abandoned ? "abandoned" : MEMBER_STATES.includes(member && member.state) ? member.state : "queued";
    const id = member && member.id != null ? `#${member.id}` : "#";
    const taskId = member && member.id != null ? String(member.id) : "";
    const title = member && member.title ? String(member.title) : "";
    const project = member && member.project ? String(member.project) : "";
    const pipeline = member && member.pipeline ? String(member.pipeline) : "";
    // Who owns the row, from the read (lib/waves.js `waveMember`): a row from a read taken before the owner was
    // carried has none, and then the bar keeps its old markup - no press, no chip - rather than naming a guess.
    const own = String((member && member.assistantId) || "").trim();
    const ownName = String((member && (member.assistantName || member.assistantLabel)) || own).trim();
    const canOpen = Boolean(own && taskId);
    const openAttrs = canOpen ? ` data-wave-open="${esc(own)}" data-wave-task="${esc(taskId)}"` : "";
    const ownerChip = canOpen
      ? `<button type="button" class="owner-tag wave-owner" data-wave-owner="${esc(own)}" data-wave-task="${esc(taskId)}" data-wave-title="${esc(title)}" aria-label="${esc(`${ownerTagOf(member)} - ${ownName} owns task #${taskId}`)}" title="${esc(`${ownName} owns #${taskId} - press to ask it about this task: its chat opens with "I have a question about #${taskId}" and this title already typed, the caret after it, and nothing sent`)}">${esc(ownerTagOf(member))}</button>`
      : "";
    const titleEl = canOpen
      ? `<button type="button" class="wave-member-title wave-open"${openAttrs} title="${esc(`open #${taskId} in ${ownName}'s queue`)}">${esc(title)}</button>`
      : `<span class="wave-member-title">${esc(title)}</span>`;
    const why = [title, project ? `project ${project}` : "", ownName ? `owned by ${ownName}` : "", pipeline ? `pipeline ${pipeline}${member.pipelineFrom === "wave" ? " (the wave's template)" : ""}` : "", abandoned ? `abandoned: ${abandoned}` : ""]
      .filter(Boolean)
      .join(" - ");
    // WHICH DRAWING THIS ROW IS PART OF, when it is one of the two lane drawings: `cards` on the two-lane asset, `table`
    // in a three-or-more-lane manifest. It is an attribute rather than a class so a restyle cannot change which drawing
    // a row belongs to, and a row in the flat member list carries none at all - that list is drawn exactly as before.
    const draw = opts.draw === "table" || opts.draw === "card" ? opts.draw : "";
    const drawAttr = draw ? ` data-member-draw="${draw}"` : "";
    // THE LANE CELL LEADS THE MANIFEST ROW (O3 only). The member's own columns are untouched: the lane is a fact ABOUT
    // where the row runs, so it comes before the id, and every other cell keeps the order the reader asked for.
    const laneCell = opts.laneCell ? String(opts.laneCell) : "";
    // THE LINE'S TWO END CHIPS ARE ONE GROUP (row 882). The deliverables button and the reports chip sit side by side
    // at the right edge, and the list they unfold stays OUTSIDE the group so it can be the block under the line. A
    // member with no owner draws no deliverables button; the group still holds the reports chip and still keeps the edge.
    return `<div class="wave-member" data-wave-member="${esc(member && member.id != null ? member.id : "")}" data-member-state="${esc(state)}"${own ? ` data-member-owner="${esc(own)}"` : ""}${abandoned ? ` data-member-abandoned="${esc(abandoned)}"` : ""}${drawAttr}${openAttrs} title="${esc(why)}">${laneCell}<b class="wave-member-id">${esc(id)}</b>${ownerChip}<span class="chip wave-mstate ${MEMBER_WORDS.includes(state) ? `is-${state}` : ""}">${esc(state)}</span>${titleEl}${project ? `<span class="wave-member-project">${esc(project)}</span>` : ""}<span class="wave-member-ends">${deliverChipHtml(member, esc)}${reportsChipHtml(member, esc)}</span>${reportsListHtml(member, esc)}</div>`;
  }

  // ---- the reports chip: a task's .html reports, listed under its member row ----------------------------------------
  // THE LIST IS DRAWN FROM MODULE STATE, NOT FROM THE DOM. The Initiatives tab repaints on every snapshot, so a list kept
  // only in the page would shut under the reader between two reads; `REPORT_OPEN` is whether a task's list is unfolded
  // and `REPORT_STATE` is the session cache the chip was asked for: one fetch per task, and the same rows after a
  // repaint. Both are per-page state (this script is loaded once), never a store, a cookie or a write.
  //
  // EVERY ANSWER IS DRAWN, INCLUDING THE ONE THAT HAS NOTHING TO OPEN. A task with no report, a read that failed and a
  // declared report whose file is gone each say so in words - a control that can be pressed is never a silent no-op, and
  // a row with no file is never handed a link that would land on a 404.
  const REPORT_STATE = new Map();
  const REPORT_OPEN = new Set();
  const REPORT_STYLE_ID = "wt-waves-report-css";
  const REPORT_LABEL = "reports";

  // ---- the wave fold (row 921): the default comes from the read, one press per wave is held for the life of the tab ---
  // THE DEFAULT IS NOT STORED AND NOT REMEMBERED. Which waves start folded is public/core/wave-fold.js's answer, taken
  // from the read on every paint; the only thing this module holds is the press a reader makes while the tab is open,
  // so a repaint every couple of seconds cannot shut a wave he just opened, and a reload starts from the read again,
  // exactly as the row decided. The key names the initiative AND the wave, so two cards author apart.
  const WAVE_FOLD_PRESS = new Map();

  /** The key both the cache and the open set use: the thread plus the task id, which is what the route is keyed by. */
  const reportKey = (member) => {
    const thread = String((member && member.thread) || "").trim();
    const id = member && member.id != null ? String(member.id) : "";
    return thread && id ? `${thread}|${id}` : "";
  };

  /** "2h ago" for a report's own timestamp, and nothing when it carries none. */
  function agoText(iso) {
    const at = Date.parse(String(iso || ""));
    if (!Number.isFinite(at)) return "";
    const sec = Math.max(0, Math.round((Date.now() - at) / 1000));
    if (sec < 60) return "just now";
    if (sec < 3600) return `${Math.round(sec / 60)}m ago`;
    if (sec < 86400) return `${Math.round(sec / 3600)}h ago`;
    return `${Math.round(sec / 86400)}d ago`;
  }

  /** What the chip says for one member: the label, the tone and the sentence, from the cache and the open state. */
  function reportsChipState(member) {
    const key = reportKey(member);
    const thread = member && member.thread ? String(member.thread) : "";
    const state = key ? REPORT_STATE.get(key) : null;
    const open = Boolean(key && REPORT_OPEN.has(key));
    const known = state && state.status === "ok" && Array.isArray(state.reports) ? state.reports : null;
    const label = !key ? REPORT_LABEL : known ? (known.length ? `${REPORT_LABEL} ${known.length}` : "no reports") : REPORT_LABEL;
    const tone = known && !known.length ? " is-none" : "";
    const title = !thread
      ? "this task names no thread, so its reports cannot be located - an id alone is per-assistant and would name the wrong row"
      : open
        ? "fold the list back up - Escape closes it too, and every link in it opened in a new tab"
        : "list this task's .html reports: the ones its thread declared at settle, and the ones its tree added under docs/reports - each opens in a new tab";
    return { key, open, known, label, tone, title };
  }

  /**
   * The chip: one per member row, and its label carries what the read answered rather than a count it made up.
   */
  function reportsChipHtml(member, esc = defaultEsc) {
    const chip = reportsChipState(member);
    const task = member && member.id != null ? String(member.id) : "";
    const thread = member && member.thread ? String(member.thread) : "";
    const project = member && member.project ? String(member.project) : "";
    return `<button type="button" class="chip wave-reports${chip.tone}" data-wave-reports="${esc(chip.key)}" data-task="${esc(task)}" data-thread="${esc(thread)}" data-project="${esc(project)}" aria-expanded="${chip.open ? "true" : "false"}"${chip.key ? "" : " disabled"} title="${esc(chip.title)}">${esc(chip.label)}</button>`;
  }

  // ---- the deliverables chip: one quiet button on every task line, one aggregate at the wave head ------------------
  // The ROWS, the glow and the press are public/core/deliver-scopes.js's: this lane only knows the SCOPE a line names,
  // and deliberately knows nothing about counts, seen marks or the store. A task's scope is ASSISTANT-QUALIFIED
  // (`assistant-3#879`) because row ids repeat across queues, so another assistant's #879 can never be merged into a
  // line; the wave head's scope carries its members' keys, which is what follows a task across re-cuts. A line with no
  // owner or no id names no task, and a button that cannot open anything is worse than none - so nothing is drawn.
  /** The task key a member line names, or "" when the read carried no owner or no id. */
  function memberTaskKey(member) {
    const who = String((member && member.assistantId) || "").trim();
    const id = member && member.id != null ? String(member.id) : "";
    const key = who && /^\d+$/.test(id) ? `${who}#${id}` : "";
    return /^[^\s#]+#\d+$/.test(key) ? key : "";
  }

  /** The quiet button on one task line. It is drawn even when the task has delivered nothing: a control that appears
   *  and disappears as work lands is one the reader cannot aim at. */
  function deliverChipHtml(member, esc = defaultEsc) {
    const key = memberTaskKey(member);
    if (!key) return "";
    const scope = `task:${key}`;
    const scopes = root.wtDeliverScopes;
    if (scopes && typeof scopes.chipHtml === "function") return scopes.chipHtml(scope, esc);
    // The page loads deliver-scopes before this lane paints; a node test that imports the lane alone still gets a
    // button with the right scope on it, quiet, with no count.
    const title = "the deliverables this task handed back - open the list";
    return `<button type="button" class="chip wave-deliver is-none" data-deliver-scope="${esc(scope)}" data-deliver-kind="task" aria-expanded="false" aria-label="deliverables - ${esc(title)}" title="${esc(title)}">deliverables</button>`;
  }

  /** The aggregate at the wave head: the union of its members' task keys, so a re-cut row keeps its deliveries. */
  function waveDeliverChipHtml(wave, esc = defaultEsc) {
    const id = wave && wave.id ? String(wave.id) : "";
    if (!id) return "";
    const tasks = (Array.isArray(wave && wave.members) ? wave.members : []).map(memberTaskKey).filter(Boolean);
    const scope = `wave:${id}`;
    const scopes = root.wtDeliverScopes;
    if (scopes && typeof scopes.chipHtml === "function") return scopes.chipHtml(scope, esc, { tasks: tasks.join(",") });
    const title = "the deliverables this wave's tasks handed back - open the list";
    return `<button type="button" class="chip wave-deliver is-none" data-deliver-scope="${esc(scope)}" data-deliver-kind="wave" data-deliver-tasks="${esc(tasks.join(","))}" aria-expanded="false" aria-label="deliverables - ${esc(title)}" title="${esc(title)}">deliverables</button>`;
  }

  /**
   * The tree a report row names (row 882): the branch when the row carries one, else the tree's own directory, and the
   * source word ONLY as a last resort for a row recorded before the route carried a tree. Never "from tree" and never
   * "from deliverable" while the row knows which tree it came from - a task can own several across re-cuts, and the
   * reader has to be able to tell two rows apart.
   */
  function reportTreeName(row) {
    const branch = row && row.branch ? String(row.branch).trim() : "";
    const tree = row && row.tree ? String(row.tree).trim() : "";
    return branch || tree || "";
  }

  /** One report: the title as a link into the view route, and its age, path and tree as the meta line. */
  function reportRowHtml(row, esc = defaultEsc) {
    const title = row && (row.title || row.name) ? String(row.title || row.name) : "a report";
    const href = row && row.url ? String(row.url) : "";
    // The meta names the file by the path the reader can recognise - the tree-relative one the view route takes - and
    // falls back to the absolute path only when there is no relative one (a delivery from outside the tree). The whole
    // path is on the link's title either way.
    const where = row && row.rel ? String(row.rel) : row && row.path ? String(row.path) : "";
    const tree = reportTreeName(row);
    const from = tree || (row && row.source ? String(row.source) : "");
    const meta = [agoText(row && row.at), where, from ? `from ${from}` : ""].filter(Boolean).join(" - ");
    const link = href
      ? `<a class="wave-report-link" href="${esc(href)}" target="_blank" rel="noopener" title="open ${esc(row.path || title)} in a new tab">${esc(title)}</a>`
      : `<span class="wave-report-link is-dead" title="${esc(row && row.why ? row.why : "this report names no file to open")}">${esc(title)}</span>`;
    const why = !href && row && row.why ? `<div class="as-hint wave-report-why">${esc(row.why)}</div>` : "";
    return `<div class="wave-report-row" data-report-source="${esc(row && row.source ? row.source : "")}"${tree ? ` data-report-tree="${esc(tree)}"` : ""}>${link}<span class="as-hint wave-report-meta">${esc(meta)}</span>${why}</div>`;
  }

  /** The list under the member row: only while it is unfolded, and always an answer - rows, or the sentence for none. */
  function reportsListHtml(member, esc = defaultEsc) {
    const key = reportKey(member);
    if (!key || !REPORT_OPEN.has(key)) return "";
    const box = (inner) => `<div class="wave-reports-list" data-wave-report-list="${esc(key)}" role="group" aria-label="the .html reports this task left">${inner}</div>`;
    const state = REPORT_STATE.get(key);
    if (!state) return box(`<div class="as-hint wave-report-note">reading this task's reports...</div>`);
    if (state.status === "error") {
      return box(`<div class="as-ask is-bad wave-report-bad" role="alert">the reports read failed: ${esc(state.error || "no answer given")}</div>`);
    }
    const rows = Array.isArray(state.reports) ? state.reports : [];
    if (!rows.length) return box(`<div class="as-hint wave-report-none">no .html report recorded for this task</div>`);
    const missing = state.skipped && state.skipped.length
      ? `<div class="as-hint wave-report-skipped">${esc(state.skipped.map((s) => `${s.source}: ${s.why}`).join(" - "))}</div>`
      : "";
    return box(`${rows.map((row) => reportRowHtml(row, esc)).join("")}${missing}`);
  }

  // ---- the session state, as functions (the click handler and the tests both come through here) ----------------------
  /** Record what the route answered for one task. The chip and the list read this; nothing else writes it. */
  function setReports(key, state) {
    const id = String(key || "");
    if (!id) return null;
    const next = state && typeof state === "object" ? state : { status: "ok", reports: [] };
    REPORT_STATE.set(id, next);
    return next;
  }

  /** Unfold or fold one task's list. `open` defaults to flipping the current state, which is what a press means. */
  function openReports(key) {
    const id = String(key || "");
    if (!id) return false;
    REPORT_OPEN.add(id);
    return true;
  }

  function closeReports(key) {
    const id = String(key || "");
    if (!id) return false;
    REPORT_OPEN.delete(id);
    return true;
  }

  function reportsOpenFor(key) {
    return REPORT_OPEN.has(String(key || ""));
  }

  function reportsFor(key) {
    return REPORT_STATE.get(String(key || "")) || null;
  }

  /** Forget everything this page cached: the next press reads the route again. */
  function resetReports() {
    REPORT_STATE.clear();
    REPORT_OPEN.clear();
  }


  /** One lane: the name it runs under, the state its members fold to, and the read saying what it can be pinned to. */
  function laneRowHtml(lane, esc = defaultEsc, opts = {}) {
    const label = String((lane && (lane.name || lane.label)) || "unlaned");
    const state = MEMBER_STATES.includes(lane && lane.state) ? lane.state : "queued";
    const read = lane && lane.read && typeof lane.read === "object" ? lane.read : null;
    const ok = Boolean(read && read.ok);
    const trees = Array.isArray(lane && lane.trees) ? lane.trees.length : 0;
    const why = read && read.why ? String(read.why) : "";
    const say = ok ? `runs in ${trees} tree${trees === 1 ? "" : "s"}` : why;
    const members = Array.isArray(lane && lane.members) ? lane.members : [];
    // The lane's member box is one of the boxes its wave's fold hides (row 921), so it carries the fold's id and state
    // beside the layout class it has always had.
    const folded = Boolean(opts && opts.folded);
    return `<div class="wave-lane" data-wave-lane="${esc(label)}" data-lane-state="${esc(state)}" data-lane-read="${ok ? "ok" : "cannot-tell"}" title="${esc(why)}">
        <span class="chip wave-mstate is-${esc(state)}">lane ${esc(label)} - ${esc(state)}</span>
        <span class="as-hint wave-lane-read">${esc(say)}</span>
        <div ${memberBoxOpen(opts && opts.boxId, folded, esc)}>${members.map((m) => memberHtml(m, esc, { draw: "card" })).join("")}</div>
      </div>`;
  }

  // ---- which drawing a lane count gets ------------------------------------------------------------------------------
  // TWO LANES ARE THE ASSET'S TWO-LINE CARD (O4): the lanes sit side by side and each member's title takes the lane's
  // whole content width, with its id, owner, state, project and reports on the line under it. The 2026-11-28 report's
  // O4 row is the template: 475px titles, two wraps, a 288px box at the real column, and 707px / one wrap / 413px at
  // the 900px panel.
  //
  // THREE OR MORE LANES ARE THE MANIFEST TABLE (O3): the lane stops being a box and becomes a column, one row per
  // member, with each lane's state and read sentence kept in a summary strip above the table. The same report's O3 row
  // is the template: 711px titles and one wrap at every count, a 403px box at four lanes and 493px at six.
  //
  // WHY THE COUNT DECIDES IT, and not a media query: the report's section 5 measured the same wave at 2, 4 and 6 lanes
  // and the ranking flips with the count. Two lanes in the card drawing is the best of the five; at four lanes the card
  // drawing gives 299px titles and three wraps while the table keeps 711px and one line. Nothing here measures the
  // pane - the pane decides whether lanes sit side by side, the COUNT decides which drawing they are.
  const LANE_CARDS = "cards";
  const LANE_TABLE = "table";
  const laneDrawingOf = (count) => (Number(count) >= 3 ? LANE_TABLE : LANE_CARDS);

  /**
   * A lane's SHORT LABEL: the last path segment. A lane is usually a file path ("public/index.html"), and a Java lane
   * is a 55-character path whose last segment still names the file. The table's lane column is a fixed track, so the
   * cell draws the segment and keeps the whole path on its `title` - and the summary strip above the table keeps the
   * whole path in words, so nothing is lost, it is one hover or one line away. See public/initiatives.css for the
   * column's width and why it is not sized to the full path.
   */
  function laneLabel(lane) {
    const full = String((lane && (lane.name || lane.label)) || "unlaned").trim();
    if (!full) return "unlaned";
    const parts = full.split(/[\\/]+/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : full;
  }

  const laneStateOf = (lane) => (MEMBER_STATES.includes(lane && lane.state) ? lane.state : "queued");

  /** One lane's cell in the manifest: a state dot and the short label, the whole path on the hover. */
  function laneCellHtml(lane, esc = defaultEsc) {
    const full = String((lane && (lane.name || lane.label)) || "unlaned");
    const state = laneStateOf(lane);
    return `<span class="wave-lane-cell" data-lane-full="${esc(full)}" title="${esc(`${full} - lane ${state}`)}"><i class="wave-lane-dot is-${esc(state)}" aria-hidden="true"></i><span class="wave-lane-name">${esc(laneLabel(lane))}</span></span>`;
  }

  /** A member that continues its lane: the name is not repeated, and the row keeps the column's rule. */
  function laneRepeatHtml(lane, esc = defaultEsc) {
    return `<span class="wave-lane-cell is-rep" aria-hidden="true"><i class="wave-lane-dot is-rep"></i></span>`;
  }

  /**
   * The manifest table (O3): a summary strip keeping each lane's chip and read sentence, then one row per member,
   * grouped by lane, with the lane as the first column. The member row is the SAME `memberHtml` the other drawings
   * use - same id, owner, state, title, project and reports, in that order - so the words, the presses and the reports
   * chip are one implementation across all three drawings, and only the lane's cell is added in front.
   */
  function laneTableHtml(lanes, esc = defaultEsc, opts = {}) {
    const readOf = (lane) => {
      const read = lane && lane.read && typeof lane.read === "object" ? lane.read : null;
      const trees = Array.isArray(lane && lane.trees) ? lane.trees.length : 0;
      return { ok: Boolean(read && read.ok), say: read && read.ok ? `runs in ${trees} tree${trees === 1 ? "" : "s"}` : String((read && read.why) || "") };
    };
    const sums = lanes
      .map((lane) => {
        const full = String((lane && (lane.name || lane.label)) || "unlaned");
        const state = laneStateOf(lane);
        const read = readOf(lane);
        return `<span class="wave-lane-sum" data-lane-state="${esc(state)}" data-lane-read="${read.ok ? "ok" : "cannot-tell"}"><span class="chip wave-mstate is-${esc(state)}">lane ${esc(full)} - ${esc(state)}</span><span class="as-hint wave-lane-read">${esc(read.say)}</span></span>`;
      })
      .join("");
    const rows = lanes
      .map((lane) =>
        (Array.isArray(lane && lane.members) ? lane.members : [])
          .map((m, i) => memberHtml(m, esc, { draw: "table", laneCell: i === 0 ? laneCellHtml(lane, esc) : laneRepeatHtml(lane, esc) }))
          .join(""),
      )
      .join("");
    // The manifest is this drawing's rows, so it is a box the fold hides - and the summary strip above it goes with it
    // (row 947): the wave's fold hides the whole body, so a folded wave says its lanes nowhere until it is opened. The
    // strip keeps its own box and its own folded state for the in-place press, which is why it is still marked here.
    return `<div class="wave-lane-sums" role="group" aria-label="each lane's state and what its read answered">${sums}</div>
      <div ${memberBoxOpen(opts && opts.waveId ? `wave-manifest-${opts.waveId}` : "", Boolean(opts && opts.folded), esc, "wave-manifest")}>
        <div class="wave-manifest-head" aria-hidden="true"><span>lane</span><span>id</span><span>owner</span><span>state</span><span>title</span><span>project</span><span>reports</span></div>
        ${rows}
      </div>`;
  }

  /**
   * The sentence a refused lane set owes, and the reason it is drawn ABOVE the wave's body: the fold hides the body,
   * and "the lanes cannot be isolated, so this wave cannot close" is a blocking fact a reader must never have to
   * unfold a wave to find. It is drawn only when the read refused the set, so an ordinary wave carries nothing here.
   */
  function laneRefusalHtml(wave, esc = defaultEsc) {
    const refused = wave && wave.laneRefused ? String(wave.laneRefused) : "";
    if (!refused) return "";
    return `<div class="as-ask is-bad wave-lanes-bad" role="alert"><b>The lanes cannot be isolated, so this wave cannot close.</b> ${esc(refused)}</div>`;
  }

  /**
   * WHY A WAVE THAT CANNOT OPEN SAYS WHY, IN THE ROW AND NOT ONLY IN A TOOLTIP.
   *
   * The state chip carries the fold's own sentence in its `title`, which is enough for a reader who hovers and useless
   * for one who does not: a wave reading `unknown` or `blocked` was drawn as two words and its blocking rows - the ids
   * the read named - existed only in the 409 body POST /api/waves/open answers (queue row 1789). The sentence the fold
   * already wrote is drawn here, verbatim, above the body: a blocking fact is never behind a press, which is the same
   * rule `laneRefusalHtml` follows.
   *
   * Only the two states that REFUSE something draw it. A `ready` wave owes a press, a `done` one owes nothing, and a
   * `running` one is not blocked - drawing this for them would be a warning about work going right.
   */
  function waveCannotOpenHtml(wave, esc = defaultEsc) {
    const state = wave && wave.state ? String(wave.state) : "";
    if (state !== "unknown" && state !== "blocked") return "";
    const why = wave && wave.stateWhy ? String(wave.stateWhy) : "";
    if (!why) return "";
    const lead = state === "unknown" ? "This wave cannot open: its state cannot be read." : "This wave cannot open: it is blocked.";
    return `<div class="as-ask is-bad wave-blocked" role="alert" data-wave-blocked="${esc(state)}"><b>${esc(lead)}</b> ${esc(why)}</div>`;
  }

  /**
   * A wave's lanes, and the sentence when two of them hold one tree. Empty for one lane: a wave with no lane of its
   * own holds the one implicit lane and is drawn as it always was.
   *
   * EVERYTHING THIS RETURNS IS BODY, so the wave's own fold hides it whole (row 947): the lane rows of the card
   * drawing, the summary strip and the manifest of the table drawing, and the join note are one press away and none
   * of them survives a folded wave. The refusal sentence is NOT here - `laneRefusalHtml` draws it beside the
   * information line - so a blocked wave still says so while it is folded.
   *
   * `data-lane-drawing` is which drawing the count got: `cards` for two lanes, `table` for three or more. A test reads
   * it, and so does a gate that measures the title width at each count, so the drawing is never inferred from a class
   * name that a restyle could change.
   */
  function lanesHtml(wave, esc = defaultEsc, opts = {}) {
    const lanes = Array.isArray(wave && wave.lanes) ? wave.lanes : [];
    if (lanes.length < 2) return "";
    const isolation = wave && wave.laneIsolation ? ` data-lane-isolation="${esc(wave.laneIsolation)}"` : "";
    const drawing = laneDrawingOf(lanes.length);
    const folded = Boolean(opts && opts.folded);
    const ids = laneBoxIds(opts && opts.waveId, lanes.length);
    const body =
      drawing === LANE_TABLE
        ? laneTableHtml(lanes, esc, { folded, waveId: opts && opts.waveId })
        : lanes.map((lane, i) => laneRowHtml(lane, esc, { folded, boxId: ids[i] })).join("");
    return `<div class="wave-lanes" data-wave-lanes="${lanes.length}" data-lane-drawing="${drawing}"${isolation}>${body}</div>`;
  }

  // ---- the station's controls, drawn as icons (row 923) ------------------------------------------------------------
  // Four words became four pictures, at the reader's ask: a pencil, an up chevron, a down chevron and a trash can, as
  // INLINE SVG so they stay crisp at any zoom and take the button's own ink. Each path is stroked in currentColor and
  // filled nothing, so the disabled and hover colours the mini-button language already sets are the whole palette.
  const WAVE_ICON_PENCIL = `<svg class="wave-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 2.7l3 3"/><path d="M2.8 13.2l.7-3l7.5-7.5a1.5 1.5 0 0 1 2.1 0l.2.2a1.5 1.5 0 0 1 0 2.1l-7.5 7.5l-3 .7z"/></svg>`;
  const WAVE_ICON_UP = `<svg class="wave-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 10.3L8 5.8l4.5 4.5"/></svg>`;
  const WAVE_ICON_DOWN = `<svg class="wave-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 5.7L8 10.2l4.5-4.5"/></svg>`;
  const WAVE_ICON_TRASH = `<svg class="wave-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.8 4.3h10.4"/><path d="M6.4 4.3V2.7h3.2v1.6"/><path d="M4.3 4.3l.55 8.2a1.05 1.05 0 0 0 1.05 1h4.2a1.05 1.05 0 0 0 1.05-1l.55-8.2"/><path d="M6.7 7v4"/><path d="M9.3 7v4"/></svg>`;
  // THE ARCHIVE GLYPH (row 1138): the initiative card's fourth control, drawn here so the card's four symbols and the
  // wave rows' four are one family. A BOX WITH A LID and a slot, not the trash can: the press puts the record away and
  // Restore brings it back, and the two acts must not read as the same icon.
  const WAVE_ICON_ARCHIVE = `<svg class="wave-icon" viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.6 5.4h10.8V3.6a.7.7 0 0 0-.7-.7H3.3a.7.7 0 0 0-.7.7z"/><path d="M3.7 5.4v6.9a.9.9 0 0 0 .9.9h6.8a.9.9 0 0 0 .9-.9V5.4"/><path d="M6.3 7.8h3.4"/></svg>`;

  /**
   * The station's own controls: edit the record, move it one place, delete it. The same mini-button language the
   * tree rows use, drawn inline rather than behind a `<details>` menu because every repaint of the tab rebuilds this
   * markup and a menu would shut under the reader every couple of seconds. `index`/`count` are the station's place in
   * the order this read returned, which is what makes Up and Down disable at the ends instead of posting a no-op.
   *
   * ROW 923: the four presses are ICONS, and they sit at the right end of the wave's own head line, folded or open.
   * The words are gone from the markup and every name survives where a press and a reader need it: the data attribute
   * is the routing key, `aria-label` is the accessible name, and `title` is the tooltip. Delete keeps its place LAST
   * and is set slightly apart from Up and Down, so the one press that removes a record is never the neighbour of the
   * two that move it.
   */
  function waveActionsHtml(wave, initiativeId, index, count, esc = defaultEsc) {
    const key = `${initiativeId}|${wave && wave.id ? wave.id : ""}`;
    const title = wave && wave.title ? String(wave.title) : "this wave";
    const first = index <= 0;
    const last = index >= count - 1;
    return `<div class="wave-actions">
        <button type="button" class="init-mini wave-act" data-wave-edit="${esc(key)}" aria-label="edit ${esc(title)}" title="edit this wave's title, its gates, its template and its switch - the record only, never its state">${WAVE_ICON_PENCIL}</button>
        <button type="button" class="init-mini wave-act" data-wave-up="${esc(key)}"${first ? " disabled" : ""} aria-label="move ${esc(title)} one place earlier" title="${first ? "this is already the first wave" : "move this wave one place earlier - the list is renumbered 1..n in one write"}">${WAVE_ICON_UP}</button>
        <button type="button" class="init-mini wave-act" data-wave-down="${esc(key)}"${last ? " disabled" : ""} aria-label="move ${esc(title)} one place later" title="${last ? "this is already the last wave" : "move this wave one place later - the list is renumbered 1..n in one write"}">${WAVE_ICON_DOWN}</button>
        <button type="button" class="init-mini wave-act wave-del" data-wave-del="${esc(key)}" aria-label="delete ${esc(title)}" title="delete this wave record - its task rows keep their wave id and read as members of no wave, and your tier decides whether this asks">${WAVE_ICON_TRASH}</button>
      </div>`;
  }

  /** One gate's picker: the closed vocabulary's parameter-free names, or a text box when the caller has no list. */
  function gateFieldHtml(kind, value, baseGate, checks, esc = defaultEsc) {
    const current = String(value || "");
    const label = kind === "entry" ? "Entry gate" : "Exit gate";
    if (!Array.isArray(checks)) {
      return `<label class="wave-field"><span>${esc(label)}</span><input type="text" data-wave-field="${esc(kind)}" value="${esc(current)}" spellcheck="false" maxlength="120" placeholder="no gate"></label>`;
    }
    const list = checks.map((check) => String(check));
    const extra = current && !list.includes(current) ? current : "";
    const params = baseGate && typeof baseGate === "object" ? Object.keys(baseGate).some((key) => key !== "check") : false;
    const options = [`<option value="">no gate</option>`]
      .concat(list.map((check) => `<option value="${esc(check)}"${check === current ? " selected" : ""}>${esc(check)}</option>`))
      .concat(extra ? [`<option value="${esc(extra)}" selected>${esc(extra)}${params ? " (keeps its parameters)" : ""}</option>`] : []);
    return `<label class="wave-field"><span>${esc(label)}</span><select data-wave-field="${esc(kind)}">${options.join("")}</select></label>`;
  }

  /**
   * The one-line form the Add control opens (decision 4: a title typed by the reader, never a made-up "Wave 4"), and
   * the same form Edit opens with the record's own words. `form` is `{ mode, id, title, entry, exit, template, auto,
   * base, error }` - the caller's draft, kept in module state so the tab's repaint cannot erase what is being typed.
   */
  function waveFormHtml(initiativeId, form, checks, esc = defaultEsc) {
    const draft = form && typeof form === "object" ? form : {};
    const editing = draft.mode === "edit";
    const base = draft.base && typeof draft.base === "object" ? draft.base : {};
    const error = draft.error ? `<div class="as-ask is-bad wave-form-error" role="alert">${esc(draft.error)}</div>` : "";
    return `<div class="wave-form" data-wave-form="${esc(initiativeId)}" data-wave-form-mode="${editing ? "edit" : "add"}" data-wave-form-id="${esc(draft.id || "")}">
        <label class="wave-field wave-field-title"><span>Title</span><input type="text" data-wave-field="title" value="${esc(draft.title || "")}" spellcheck="false" maxlength="120" placeholder="one line saying what this wave is"></label>
        ${gateFieldHtml("entry", draft.entry, base.entry, checks, esc)}
        ${gateFieldHtml("exit", draft.exit, base.exit, checks, esc)}
        <label class="wave-field wave-field-template"><span>Template</span><input type="text" data-wave-field="template" value="${esc(draft.template || "")}" spellcheck="false" maxlength="120" placeholder="a bundle pipeline id, or none"></label>
        <label class="wave-switch"><input type="checkbox" data-wave-field="auto"${draft.auto ? " checked" : ""}> auto</label>
        <button type="button" class="primary" data-wave-save="${esc(initiativeId)}">${editing ? "Save wave" : "Create wave"}</button>
        <button type="button" class="init-mini" data-wave-cancel="${esc(initiativeId)}">Cancel</button>
        ${error}
      </div>`;
  }

  // ---- the wave's own fold (row 921) -------------------------------------------------------------------------------
  // WHERE THE CONTROL IS. The wave's SUMMARY is the control: the `.wave-head` line (its station marker, its title and
  // its four icon presses) together with the `.wave-info` line under it are one press target, and neither a chevron
  // button nor a caret glyph is drawn any more. A folded wave keeps its number, its name, its state, its gate chips and
  // its member count; the fold hides the BODY under the information line (row 947).
  //
  // THE HEAD IS THE ONE CONTROL A KEYBOARD AND A SCREEN READER NAME. It carries `role="button"`, `tabindex="0"`,
  // `aria-expanded` and an `aria-controls` naming the one hidden box (`memberBoxIds`). Enter and Space toggle it, and
  // the in-place paint moves nothing but attributes and the boxes, so the element the reader is focused on is the same
  // element afterwards.
  //
  // WHAT A PRESS ON THE SUMMARY IS NOT (KEY-741984). The head holds the wave's own pencil, up, down and delete, and the
  // information line holds the deliverables button, so a press that lands on any interactive child keeps its own job
  // and never folds (FOLD_CHILD_SELECTOR, `foldPressWanted`). A drag that selects text on the summary is not a press
  // either: the pointerdown position and the browser's live selection are both consulted before anything folds. The
  // member body below is not a control at all - a press there belongs to the member row it landed on.
  //
  // WHAT THE BODY IS, and why it is the whole answer to "a minimised wave is two lines". For one lane the body is the
  // member strip the wave has always drawn. For two or more it is one wrapper that carries the lane drawings, the
  // three-or-more summary strip and the join note, because those are the wave's rows in another drawing and a folded
  // wave must not be taller for running in more lanes. A folded wave is therefore exactly two blocks, `.wave-head` and
  // `.wave-info`, at every lane count, and the lane set is one press away rather than half of it staying on the line.
  // The ONE exception is the refusal sentence (`laneRefusalHtml`): a wave whose lanes cannot be isolated is drawn with
  // that alert above the body, because a blocking fact is never folded behind a press.
  //
  // The boxes it hides carry `hidden` and `inert`, so a folded wave's members cannot be reached by Tab: the stylesheet
  // turns `hidden` into display:none over the layout rules, and inert keeps the same answer for assistive technology.
  // The body wrapper sets no display rule of its own, so the attribute is the whole answer for it.
  const MEMBER_BOX_ATTR = "data-wave-members-box";

  /**
   * The id one wave's `aria-controls` names: the ONE box the fold hides. For one lane that is the member strip
   * itself; for two or more it is the body wrapper that carries the lane drawings, the summary strip and the join
   * note (row 947). A wave with no id names none, and draws no button.
   */
  function memberBoxIds(waveId, laneCount) {
    const id = String(waveId || "");
    if (!id) return [];
    if (Number(laneCount) >= 2) return [`wave-body-${id}`];
    return [`wave-members-${id}`];
  }

  /**
   * The ids the lane boxes INSIDE a two-lane wave carry, one per lane, in the lane's order. They are no longer what
   * the button names: the fold hides the body that holds them, and naming a box per lane was the shape row 947
   * replaced. They stay on the boxes because a lane's member list is still the lane's own group.
   */
  function laneBoxIds(waveId, laneCount) {
    const id = String(waveId || "");
    const count = Number(laneCount);
    if (!id || !Number.isFinite(count) || count < 2) return [];
    return Array.from({ length: count }, (_, i) => `wave-members-${id}-${i + 1}`);
  }

  /** The opening attributes of one member-carrying box: the id `aria-controls` names, the marker, and the fold state. */
  function memberBoxOpen(id, folded, esc = defaultEsc, className = "wave-members") {
    const boxId = String(id || "");
    return `class="${esc(className)}"${boxId ? ` id="${esc(boxId)}"` : ""} ${MEMBER_BOX_ATTR}${folded ? " hidden inert" : ""}`;
  }

  // WHAT A PRESS ON THE SUMMARY IS NOT: an interactive child of it owns its own press, and a drag is not a press. The
  // selector is the closed set the wave draws today (the four icon presses are `button`s, and so is the deliverables
  // chip on the information line) plus the field and link tags a later summary could carry.
  const FOLD_CHILD_SELECTOR = "button, a, input, select, textarea, label, summary, [contenteditable=\"true\"]";
  // How far a pointer may travel between its press and its release and still count as a press. Four pixels is under a
  // text selection's first character and over a hand's tremor.
  const FOLD_DRAG_SLOP = 4;
  // Where the pointer went down on a fold control: the control the press began on and the point it began at. Read and
  // cleared by the click that follows, so one press can never be blocked by an older one.
  let foldPressFrom = null;

  /** The fold control a target sits in: the head (`data-wave-fold`) or the information line (`data-wave-fold-info`). */
  function foldControlOf(target) {
    if (!target || typeof target.closest !== "function") return null;
    return target.closest("[data-wave-fold], [data-wave-fold-info]");
  }

  /** Whether the nearest interactive thing under a press belongs to that child rather than to the summary. */
  function foldChildPressed(target, control) {
    if (!target || target === control || typeof target.closest !== "function") return false;
    const own = target.closest(FOLD_CHILD_SELECTOR);
    return Boolean(own) && own !== control;
  }

  /** Whether the browser holds a live, non-empty selection inside the control: the end of a drag that selected text. */
  function selectionInside(control, selection) {
    if (!control || !selection) return false;
    if (selection.isCollapsed === true) return false;
    if (typeof selection.toString !== "function") return false;
    if (!String(selection.toString()).trim()) return false;
    const inside = (node) => Boolean(node) && typeof control.contains === "function" && control.contains(node);
    return inside(selection.anchorNode) || inside(selection.focusNode);
  }

  /**
   * Whether a press that landed on `target` inside `control` toggles the wave. It does unless the press belongs to an
   * interactive child, a drag selected text on the summary, or the pointer travelled further than the slop between its
   * press and its release. `from` is the pointerdown point (null when there was no pointer, as on a keyboard press),
   * `at` the release point, and `selection` the browser's live selection.
   */
  function foldPressWanted({ target = null, control = null, from = null, at = null, selection = null } = {}) {
    if (!target || !control) return false;
    if (foldChildPressed(target, control)) return false;
    if (selectionInside(control, selection)) return false;
    if (from && at) {
      const dx = Math.abs(Number(at.x) - Number(from.x));
      const dy = Math.abs(Number(at.y) - Number(from.y));
      if (Number.isFinite(dx) && Number.isFinite(dy) && (dx > FOLD_DRAG_SLOP || dy > FOLD_DRAG_SLOP)) return false;
    }
    return true;
  }

  /** The browser's live selection, from its document or the window. Null where there is no document (a unit test). */
  function liveSelection() {
    const doc = laneDoc || root.document;
    if (doc && typeof doc.getSelection === "function") return doc.getSelection();
    if (typeof root.getSelection === "function") return root.getSelection();
    return null;
  }

  /**
   * The waves this paint draws folded: public/core/wave-fold.js's default for the read, with the reader's own presses
   * winning where he made one. A page that loaded without that module (a bare unit test, a half-served bundle) draws
   * every wave open - exactly the lane this fold replaced - rather than guessing at the rule.
   */
  function foldedWaveIds(waves, currentId, initiativeId = "") {
    const rule = root.wtWaveFold;
    if (!rule || typeof rule.foldedIdsFor !== "function") return new Set();
    try {
      return rule.foldedIdsFor(waves, currentId, WAVE_FOLD_PRESS, initiativeId);
    } catch {
      return new Set();
    }
  }

  /** Put one member box into or out of the fold: the hidden attribute and inert travel together. */
  function setBoxFolded(box, folded) {
    if (!box) return;
    try {
      box.hidden = Boolean(folded);
    } catch {
      /* a stub without the property still gets the attribute */
    }
    if (typeof box.setAttribute === "function") {
      if (folded) box.setAttribute("inert", "");
      else if (typeof box.removeAttribute === "function") box.removeAttribute("inert");
    }
  }

  /**
   * Draw one wave folded or open IN PLACE. The row keeps its element (and the reader's focus with it) and only what
   * belongs to the fold moves: the row's own state, the head's `aria-expanded`, and every member box. A repaint after
   * this reads the press back from WAVE_FOLD_PRESS, so the two agree.
   */
  function paintWaveFold(row, folded) {
    if (!row || typeof row.setAttribute !== "function") return false;
    const want = Boolean(folded);
    row.setAttribute("data-wave-folded", want ? "true" : "false");
    const head = typeof row.querySelector === "function" ? row.querySelector("[data-wave-fold]") : null;
    if (head && typeof head.setAttribute === "function") head.setAttribute("aria-expanded", want ? "false" : "true");
    const boxes = typeof row.querySelectorAll === "function" ? Array.from(row.querySelectorAll(`[${MEMBER_BOX_ATTR}]`)) : [];
    for (const box of boxes) setBoxFolded(box, want);
    return true;
  }

  /**
   * A press on one wave's summary: hold the reader's choice for this page, then draw that one row. The press is keyed
   * by the initiative the section names, so a wave id that repeats across two cards folds only the card pressed, and
   * the sibling rows are not touched - the acceptance says so, and the in-place draw is what keeps it true. Either
   * press surface works: the head (`data-wave-fold`) or the information line (`data-wave-fold-info`); both name the
   * same row and the same wave.
   */
  function pressWaveFold(control) {
    if (!control || typeof control.closest !== "function") return false;
    const row = control.closest(".wave-row");
    if (!row || typeof row.getAttribute !== "function") return false;
    const head = typeof row.querySelector === "function" ? row.querySelector("[data-wave-fold]") : null;
    const waveId = head && typeof head.getAttribute === "function" ? head.getAttribute("data-wave-fold") || "" : "";
    const section = control.closest("[data-init-waves]");
    const initiativeId = section && typeof section.getAttribute === "function" ? section.getAttribute("data-init-waves") || "" : "";
    const folded = row.getAttribute("data-wave-folded") === "true";
    const next = !folded;
    const rule = root.wtWaveFold;
    if (waveId && rule && typeof rule.foldKey === "function") WAVE_FOLD_PRESS.set(rule.foldKey(initiativeId, waveId), next);
    paintWaveFold(row, next);
    return next;
  }

  // ---- the press sentence: the one control that OPENS a wave (row 1001) ---------------------------------------
  // THE ONE PLACE THIS MODULE STARTS ANYTHING, and the reason is the sentence itself: the read owes a person the
  // press, so the press has to exist somewhere. The route it posts is the settle driver's own cut path
  // (routes/waves.js POST /api/waves/open -> Assistant#startSpawn with `memberStartSpec`): the wave's first queued
  // card is started, the wave record is not written, and the answer's lane is the read the tab repaints from.
  //
  // THE CARD IT IS DRAWN IN IS THE FOLD'S PRESS TARGET. That is why the sentence is a `button`: `FOLD_CHILD_SELECTOR`
  // already lists `button`, so a press on it belongs to the sentence and the fold never sees it. The head stays the
  // fold's own control, and Enter and Space on the sentence are the browser's click on a button - the two presses do
  // not fight and no key handler here claims the sentence's keys.
  //
  // NOTHING IS CLAIMED WHEN THE WAVE CANNOT OPEN. `waveHtml` draws the plain span for a wave with no members, a gate
  // that has not opened, a blocked read, or no queued member; this handler is only bound to the button form.
  const WAVE_OPEN_PATH = "/api/waves/open";
  const WAVE_OPEN_EVENT = "wtgui:wave-opened";

  /** The press sentence under a press, when it is the button form. */
  function waveOpenOf(target) {
    if (!target || typeof target.closest !== "function") return null;
    return target.closest("[data-wave-start]");
  }

  /** One POST, through the panel's token wrapper when the page has one. The answer is parsed even when it is a 409. */
  async function sendWaveOpen(body) {
    const transport = root.WMApp && root.WMApp.core ? root.WMApp.core.transport : null;
    const send = transport && typeof transport.apiFetch === "function" ? transport.apiFetch : root.fetch;
    if (typeof send !== "function") throw new Error("this page cannot reach the panel");
    const answer = await send(
      WAVE_OPEN_PATH,
      { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) },
      { timeoutMs: 20000 },
    );
    const parsed = await answer.json().catch(() => null);
    return { ok: answer.ok === true, status: answer.status, body: parsed };
  }

  /**
   * Hand the answer to the tab, which owns the repaint: `public/assistant.js` listens for this event, forces the
   * initiatives read and draws the lane the server just folded. A page without a listener (a unit test, a harness)
   * still gets the answer on the event; the notice never changes the press's result.
   */
  function announceWaveOpen(detail) {
    const doc = laneDoc || root.document;
    try {
      if (doc && typeof doc.dispatchEvent === "function" && typeof root.CustomEvent === "function") {
        doc.dispatchEvent(new root.CustomEvent(WAVE_OPEN_EVENT, { detail }));
      }
    } catch {
      /* the press was sent; a page that cannot take the notice repaints on its own poll */
    }
  }

  /**
   * Press the sentence: open the wave by starting its first queued card, then announce the answer. The button says it
   * is working while the answer is on its way (`aria-busy`) and ignores a second press in the same window, so one
   * press cannot start two cards. It is never `disabled`: a disabled button drops its click to the row underneath and
   * the fold would take it, which is exactly the fight this control exists to end.
   */
  async function pressWaveOpen(control) {
    if (!control || typeof control.getAttribute !== "function") return false;
    const waveId = String(control.getAttribute("data-wave-start") || "");
    const section = typeof control.closest === "function" ? control.closest("[data-init-waves]") : null;
    const initiativeId = section && typeof section.getAttribute === "function" ? String(section.getAttribute("data-init-waves") || "") : "";
    if (!waveId || !initiativeId) return false;
    if (control.getAttribute("aria-busy") === "true") return false;
    control.setAttribute("aria-busy", "true");
    control.setAttribute("data-wave-opening", "true");
    let detail = { initiativeId, waveId, ok: false, asked: false, error: "the panel did not answer" };
    try {
      const answer = await sendWaveOpen({ initiativeId, id: waveId });
      const body = answer.body && typeof answer.body === "object" ? answer.body : {};
      detail = {
        initiativeId,
        waveId,
        ok: answer.ok && body.ok === true,
        asked: body.asked === true,
        status: answer.status,
        opened: body.opened === true,
        taskId: Number(body.taskId) > 0 ? Number(body.taskId) : null,
        job: body.job && typeof body.job === "object" ? body.job : null,
        why: String(body.why || ""),
        error: String(body.error || (answer.ok ? "" : `the panel answered HTTP ${answer.status}`)),
      };
    } catch (err) {
      detail = { initiativeId, waveId, ok: false, asked: false, error: String((err && err.message) || err) };
    }
    if (typeof control.removeAttribute === "function") {
      control.removeAttribute("aria-busy");
      control.removeAttribute("data-wave-opening");
    }
    announceWaveOpen(detail);
    return detail.ok;
  }

  /** One wave: position, title, the derived state word, the current mark, both gates, its template and its members. */
  function waveHtml(wave, currentId = null, esc = defaultEsc, opts = {}) {
    const position = Number(wave && wave.position) > 0 ? Number(wave.position) : null;
    const state = wave && wave.state ? String(wave.state) : "empty";
    const word = wave && wave.stateWord ? String(wave.stateWord) : state;
    const why = wave && wave.stateWhy ? String(wave.stateWhy) : "";
    const members = Array.isArray(wave && wave.members) ? wave.members : [];
    const waveId = wave && wave.id ? String(wave.id) : "";
    // THE FOLD THIS ROW IS DRAWN WITH, and the count its head keeps in both states. A caller that does not pass
    // `folded` (a unit test, a page without the rule) gets the wave open, which is the drawing this lane had before
    // the fold existed. The count is the read's members, counted in public/core/wave-fold.js.
    const folded = Boolean(opts && opts.folded);
    const count = root.wtWaveFold && typeof root.wtWaveFold.memberCount === "function" ? root.wtWaveFold.memberCount(wave) : members.length;
    const gates = (wave && wave.gates) || {};
    // What the switch on the PREVIOUS wave answered for this one (lib/waves.js `waveAutoOpens`). A predecessor with
    // auto off draws nothing extra: the markup stays exactly the one this lane drew before the switch existed, which
    // is the "absent or false means today's behaviour" rule, measured in test/waves-lane.test.js.
    const autoOpen = wave && wave.autoOpen && typeof wave.autoOpen === "object" ? wave.autoOpen : null;
    const autoFrom = autoOpen && autoOpen.from ? String(autoOpen.from) : "";
    const autoOpened = Boolean(autoOpen && autoOpen.open === true && autoFrom);
    const autoWaiting = Boolean(autoOpen && autoOpen.open !== true && autoOpen.switchOn === true && autoFrom);
    const autoOn = Boolean(wave && wave.auto);
    const autoTitle = autoOn
      ? "on: when this wave closes, the next wave opens and its first queued card is started by the settle that closed this one - never in the background"
      : "off: this wave never opens the next one, however its exit gate reads - a person opens it";
    const autoOpenChip = autoOpened
      ? `<span class="chip wave-auto-open is-on" data-wave-auto-open="true" data-auto-from="${esc(autoFrom)}" title="${esc(String(autoOpen.why || ""))}">opened by ${esc(autoFrom)}</span>`
      : autoWaiting
        ? `<span class="chip wave-auto-open is-wait" data-wave-auto-wait="true" data-auto-from="${esc(autoFrom)}" data-auto-gate="${esc((autoOpen.gate && autoOpen.gate.state) || "none")}" title="${esc(String(autoOpen.why || ""))}">auto wait - ${esc(autoOpen.gate && autoOpen.gate.met === true ? "not closed" : gateWord(autoOpen.gate))}</span>`
        : "";
    // WHAT A PERSON IS OWED when no switch will open this wave (lib/waves.js `autoOpen.surface`): "W1 done, W2 ready -
    // press to open", or a next wave with no cards named plainly. The fold owns the sentence and the lane only draws
    // it, so the chip and the state beside it cannot disagree. No surface means no chip, and the markup is exactly the
    // one this lane drew before the switch existed.
    //
    // THE SENTENCE IS A REAL BUTTON ONLY WHEN THE WAVE CAN OPEN (row 1001). A wave the read owes a press for, that
    // reads `ready`, with a queued member to start, is a button: its press posts the wave's id and starts that first
    // queued card (`pressWaveOpen` below), never folds. `FOLD_CHILD_SELECTOR` already lists `button`, so the two
    // presses cannot fight: the sentence answers for itself and the head stays the fold control. A wave that
    // cannot open - no members, an entry gate not met, a blocked or unreadable read - keeps the plain span it always
    // had, because a control that would start nothing must not claim a press.
    const surface = autoOpen && autoOpen.surface ? String(autoOpen.surface) : "";
    const firstQueued = members.find((m) => String(m && m.state) === "queued") || null;
    const canOpen = Boolean(surface) && Boolean(waveId) && state === "ready" && Boolean(firstQueued);
    const surfaceChip = surface
      ? canOpen
        ? `<button type="button" class="chip wave-next is-wait" data-wave-next="${esc(surface)}" data-wave-start="${esc(waveId)}" aria-label="${esc(`${surface} - starts #${firstQueued.id}, the first queued card of this wave`)}" title="${esc(`${String(autoOpen.why || "")}${autoOpen.why ? " - " : ""}pressing this starts #${firstQueued.id}, its first queued card; the card stays open`)}">${esc(surface)}</button>`
        : `<span class="chip wave-next is-wait" data-wave-next="${esc(surface)}" title="${esc(String(autoOpen.why || ""))}">${esc(surface)}</span>`
      : "";
    const current = Boolean(wave && wave.id && currentId && wave.id === currentId);
    const template = wave && wave.template ? String(wave.template) : "";
    const unresolved = Boolean(template) && wave && wave.templateResolved === false;
    const templateLine = template
      ? `<div class="wave-template as-hint" data-wave-template="${esc(template)}" data-template-resolved="${wave.templateResolved === true ? "true" : wave.templateResolved === false ? "false" : "unchecked"}">template <span class="mono">${esc(template)}</span>${unresolved ? " <b class=\"wave-unresolved\">unresolved - the bundle does not hold this id</b>" : wave.templateResolved === true ? " - members that name none inherit it" : ""}</div>`
      : "";
    const laneCount = Array.isArray(wave && wave.lanes) ? wave.lanes.length : 0;
    // THE SUMMARY'S OWN PIECES: the ids its `aria-controls` names, and the attributes the head carries when the wave
    // has an id - a wave with no id has nothing to name and draws no control at all. The count chip is drawn in BOTH
    // states, so folding a wave cannot make its size disappear.
    const foldIds = memberBoxIds(waveId, laneCount);
    const headControls = waveId
      ? ` role="button" tabindex="0" data-wave-fold="${esc(waveId)}" aria-expanded="${folded ? "false" : "true"}"${foldIds.length ? ` aria-controls="${esc(foldIds.join(" "))}"` : ""}`
      : "";
    // The information line is the second press surface. It carries no role and no tab stop: the head is the control a
    // keyboard and a screen reader name, and this line is the same press for a pointer.
    const infoControls = waveId ? ` data-wave-fold-info="${esc(waveId)}"` : "";
    const countChip = `<span class="chip wave-count" data-wave-count="${count}" title="${esc(`${count} task row${count === 1 ? "" : "s"} name this wave - a folded wave keeps this count and hides only the rows`)}">${count} task${count === 1 ? "" : "s"}</span>`;
    // A JOIN SENTENCE IS OWED ONLY WHEN THE SET CAN ACTUALLY CLOSE. With a refused lane set `lanesHtml` has already
    // drawn "The lanes cannot be isolated, so this wave cannot close", and drawing "closing this wave is ONE commit
    // that names them all" beside it would say the opposite. Two sentences, one truth: the join is conditioned on the
    // refusal being absent (round B 4.3).
    const laneRefused = wave && wave.laneRefused;
    // THE CLOSING NOTE IS ONE LINE (row 923). The count leads, a plain hyphen joins it to the rule, and the whole
    // sentence is a single flowing line that wraps only when the card is too narrow to hold it: the count's own
    // `display:block` is what used to break it in two, and it is gone. `data-wave-join` keeps the count a machine can
    // read; the words stay the same sentence a reader has always had. The span is kept so the rule still reads as the
    // quieter half of the line.
    const joined = laneCount >= 2 && wave && wave.laneJoinOwed && !laneRefused ? `<div class="wave-join" data-wave-join="${laneCount}"><b>${laneCount} lanes</b> - <span>closing this wave is ONE commit that names them all</span></div>` : "";
    // THE LANE BLOCK IS NOT A MEMBER. More than one lane draws its members INSIDE their lanes - the lane a member runs
    // in is the fact this read adds, and a flat list beside it would leave the grouping unreadable. The lane set is
    // therefore its OWN row, a sibling of the member row, not a flex item of it (round B 4.3, 6.3): nested, it shrank
    // to its content and two lanes could only stack.
    const lanesRow = laneCount >= 2 ? lanesHtml(wave, esc, { folded, waveId }) : "";
    // THE LANES AND THE NOTE THEY CARRY are one block, and the note is now ONE LINE, so it is drawn UNDER the lanes at
    // every width: a 196px side column (the report's O4) cannot hold a sentence that must read on one line, and the
    // column rule is gone with the two-line note. A wave with lanes but no owed join (a refused set) keeps the lanes
    // alone: the refusal is already a sentence, and the join would contradict it.
    const tableDrawing = laneCount >= 3;
    const closeBlock = lanesRow && joined ? (tableDrawing ? `${lanesRow}${joined}` : `<div class="wave-close">${lanesRow}${joined}</div>`) : `${joined}${lanesRow}`;
    const actions = opts.canWrite ? waveActionsHtml(wave, opts.initiativeId, Number(opts.index) || 0, Number(opts.count) || 0, esc) : "";
    const membersRow =
      laneCount >= 2
        ? ""
        : `<div ${memberBoxOpen(foldIds[0], folded, esc)}>${
            members.length ? members.map((m) => memberHtml(m, esc)).join("") : `<span class="as-hint wave-no-members">no task names this wave yet</span>`
          }</div>`;
    // THE BODY THE FOLD HIDES (row 947), and the reason a folded wave is two blocks at every lane count: for one lane
    // the member strip above is already the whole body, and for two or more the lane drawings, the summary strip and
    // the join note go inside ONE wrapper with the fold's own marker. `memberBoxIds` names that wrapper, so the
    // chevron's `aria-controls` points at exactly what it hides. The refusal sentence is drawn OUTSIDE it.
    const bodyRow = laneCount >= 2 ? `<div ${memberBoxOpen(waveId ? `wave-body-${waveId}` : "", folded, esc, "wave-body")}>${closeBlock}</div>` : membersRow;
    // THE FOUR PRESSES RIDE THE TITLE LINE (row 930), right justified, so they sit in the panel's top right in BOTH
    // states: a folded wave draws the same head, so nothing moves or disappears when it is folded. The head is ONE LINE
    // that never wraps - the title shrinks and ellipsises rather than pushing the group off it - and every chip that is
    // not the title is drawn on the information line under it. That is the reader's shape: a minimised wave is two
    // lines, the top one the number, the name and the four icon presses, and the second one every chip and the count.
    // THE HEAD AND THE INFORMATION LINE ARE THE FOLD'S PRESS TARGET (KEY-741984), and the head is its control.
    return `<div class="wave-row" data-wave-id="${esc(wave && wave.id ? wave.id : "")}" data-wave-state="${esc(state)}" data-wave-folded="${folded ? "true" : "false"}" data-wave-position="${esc(position || "")}"${current ? ' data-wave-current="true"' : ""}>
      <div class="wave-head"${headControls}>
        <span class="wave-pos" title="wave ${esc(position || "?")} of this initiative">${esc(position ? `W${position}` : "W?")}</span>
        <span class="wave-title">${esc(wave && wave.title ? wave.title : "")}</span>
        ${actions}
      </div>
      <div class="wave-info"${infoControls}>
        <span class="chip wave-state is-${esc(state)}" data-wave-state-chip="${esc(state)}" title="${esc(why)}">${esc(word)}</span>
        ${countChip}
        ${waveDeliverChipHtml(wave, esc)}
        ${current ? `<span class="chip wave-current" title="the lowest-position wave the stated order makes current: running first, then ready, then not entered">current</span>` : ""}
        ${gateChipHtml("entry", gates.entry, esc)}
        ${gateChipHtml("exit", gates.exit, esc)}
        <span class="chip wave-auto ${autoOn ? "is-on" : "is-off"}" title="${esc(autoTitle)}">auto ${autoOn ? "on" : "off"}</span>
        ${autoOpenChip}${surfaceChip}
        ${templateLine}
      </div>
      ${laneCount >= 2 ? laneRefusalHtml(wave, esc) : ""}
      ${laneRefused ? "" : waveCannotOpenHtml(wave, esc)}
      ${bodyRow}
    </div>`;
  }

  /**
   * The lane for one initiative, as the card draws it. `waveStatus` is the store's own status (`readable`, `found`,
   * `error`): an unreadable store is SAID rather than drawn as "no waves", because those are different answers.
   *
   * AN INITIATIVE WITH NO WAVES DRAWS NO LANE UNTIL A WRITER EXISTS. The section is the surface for waves, so an
   * initiative that has none leaves the card as it was - "Waves 0 / nothing here yet" on every card would be a box a
   * reader learns to skip. With a writer (`opts.canWrite`) that one case stops being invisible: the section is drawn
   * with its Add control and nothing else, which is the only way to author the first wave. A store that cannot be
   * read, or a record the loader refused, IS drawn, because those are facts a reader has to see.
   *
   * `opts.form` is the open Add/Edit draft for this initiative (`{ mode, id, title, entry, exit, template, auto,
   * base, error }`), `opts.checks` the gate names the server answered, and both are the caller's module state so a
   * repaint cannot erase a half-typed title.
   */
  function laneHtml(init, waveStatus = null, esc = defaultEsc, opts = {}) {
    const waves = Array.isArray(init && init.waves) ? init.waves : [];
    const skipped = Array.isArray(init && init.waveSkipped) ? init.waveSkipped : [];
    const currentId = init && init.waveCurrentId ? String(init.waveCurrentId) : null;
    const unreadable = Boolean(waveStatus && waveStatus.readable === false);
    const canWrite = Boolean(opts && opts.canWrite) && !unreadable;
    const form = canWrite && opts.form && typeof opts.form === "object" ? opts.form : null;
    if (!waves.length && !skipped.length && !unreadable && !canWrite) return "";
    const foldedIds = foldedWaveIds(waves, currentId, init && init.id ? init.id : "");
    const rows = waves.length
      ? waves
          .map((w, index) =>
            waveHtml(w, currentId, esc, {
              canWrite,
              initiativeId: init.id,
              index,
              count: waves.length,
              // The default comes from public/core/wave-fold.js on every paint; the only other input is the reader's
              // press while this page is open, read inside foldedWaveIds.
              folded: foldedIds.has(String(w && w.id ? w.id : "")),
            }),
          )
          .join("")
      : unreadable
        ? `<div class="as-ask is-bad wave-store-bad" role="alert"><b>The wave store cannot be read, so no wave can be drawn.</b> ${esc(waveStatus.error || "")} The file is left exactly as it is: fix or move it, then refresh.</div>`
        : `<div class="as-hint wave-none" data-wave-none>no waves recorded on this initiative yet - ${
            canWrite ? "Add a wave puts the first one here, and a task joins it only by naming its id" : "the store is a list a reader authors, and a task joins a wave only by naming its id"
          }</div>`;
    const skippedHtml = skipped.length
      ? `<div class="wave-skipped as-hint">${skipped
          .map((row) => `<div class="wave-skip-row" data-wave-skip="${esc(row.initiativeId || "")}">${esc(row.id || "a record")}: ${esc(row.error || "")}</div>`)
          .join("")}</div>`
      : "";
    // One Add control on the section head, and only while its own form is shut: two ways to open one form would be a
    // control that appears to do nothing.
    const adding = Boolean(form && form.mode === "add");
    const addButton =
      canWrite && !adding
        ? `<button type="button" class="init-mini wave-add" data-wave-add="${esc(init.id)}" title="author a wave on this initiative - a title, both gates, a template and the switch; nothing is opened, closed or started by this, and your tier decides whether it asks">+ Add a wave</button>`
        : "";
    const formHtml = form ? waveFormHtml(init.id, form, opts.checks, esc) : "";
    return `<div class="init-wavefold" data-init-waves="${esc(init && init.id ? init.id : "")}"${canWrite ? ' data-wave-writable="true"' : ""}>
      <div class="init-sechead">Waves <span class="chip${waves.length ? "" : " is-zero"}">${waves.length}</span>${addButton}<span class="as-hint init-wave-note" title="a wave is a read: its state is folded from its members and its gates on this read. This tab AUTHORS waves - and still opens nothing, closes nothing and starts nothing">read from the wave store</span></div>
      ${formHtml}
      <div class="init-waves">${rows}</div>
      ${skippedHtml}
    </div>`;
  }

  // ---- the page half: the stylesheet the list needs, one fetch per task, and the two keys --------------------------
  // THE ONLY RULES THIS CHANGE ADDS, and why they are here rather than in public/style.css: a second live run holds that
  // sheet, so this row could not touch it. The list is a block under a row that is a four-column grid at a wide pane, so
  // it has to span the grid and the row has to gain a fifth column for the chip - two declarations nothing in the shared
  // sheet could give without a second owner. Everything else is the existing `.chip`, `.as-hint`, `.as-ask` and `.mono`.
  const REPORTS_CSS = [
    "#as-initiatives .wave-reports { cursor: pointer; }",
    "#as-initiatives .wave-reports.is-none { color: var(--tab-ink-3); border-style: dashed; }",
    '#as-initiatives .wave-reports[aria-expanded="true"] { border-color: var(--tab-accent); color: var(--tab-accent); }',
    "#as-initiatives .wave-reports-list { display: block; flex-basis: 100%; width: 100%; min-width: 0; margin-top: 2px; padding-top: 4px; border-top: 1px dashed var(--tab-line); }",
    "#as-initiatives .wave-report-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; min-width: 0; }",
    "#as-initiatives .wave-report-link { font-family: var(--tab-font-ui); overflow-wrap: anywhere; }",
    "#as-initiatives .wave-report-link.is-dead { color: var(--tab-ink-3); text-decoration: line-through; }",
    "#as-initiatives .wave-report-meta, #as-initiatives .wave-report-why, #as-initiatives .wave-report-skipped { overflow-wrap: anywhere; }",
    "@container (min-width: 900px) {",
    // THE COLUMN SET IS public/style.css's (the row is a grid there, one column per fact: id, title, project, owner
    // chip, state, reports). It used to be repeated here because a live run held the shared sheet; it has one owner now.
    "  #as-initiatives .wave-reports-list { grid-row: 2; grid-column: 1 / -1; }",
    "}",
  ].join("\n");

  /** One member's chip as the DOM reads it back: the three fields the route is keyed by. */
  const memberFromChip = (chip) => {
    const read = (name) => (chip && typeof chip.getAttribute === "function" ? chip.getAttribute(name) || "" : "");
    return { id: read("data-task"), thread: read("data-thread"), project: read("data-project") };
  };

  /**
   * One fetch per task, cached for the session. An error is cached too and is RETRIED on the next press: a read that
   * failed once must not leave a chip that refuses to try again, and the unfolded list says what went wrong until it does.
   */
  async function readReports(member) {
    const key = reportKey(member);
    if (!key) return null;
    const current = REPORT_STATE.get(key);
    if (current && current.status !== "error") return current;
    REPORT_STATE.set(key, { status: "loading", reports: [] });
    try {
      const query = new URLSearchParams({ thread: String(member.thread), task: String(member.id) });
      if (member.project) query.set("project", String(member.project));
      const answer = await root.fetch(`/api/reports?${query.toString()}`, { cache: "no-store", headers: { accept: "application/json" } });
      const body = await answer.json().catch(() => null);
      if (!answer.ok) throw new Error((body && body.error) || `the reports read answered HTTP ${answer.status}`);
      const next = {
        status: "ok",
        reports: Array.isArray(body && body.reports) ? body.reports : [],
        skipped: Array.isArray(body && body.skipped) ? body.skipped : [],
        at: body && body.at ? String(body.at) : null,
      };
      REPORT_STATE.set(key, next);
      return next;
    } catch (err) {
      const next = { status: "error", reports: [], error: String((err && err.message) || err) };
      REPORT_STATE.set(key, next);
      return next;
    }
  }

  /**
   * Repaint one chip and its list IN PLACE. The chip element is kept (its text, tone and aria-expanded are updated) so the
   * reader's focus survives the press; only the list under it is replaced. A later lane repaint draws the same state from
   * the same module, which is what keeps an open list from shutting under the reader.
   */
  function paintMember(chip) {
    if (!chip || !chip.parentNode) return;
    const host = chip.closest ? chip.closest(".wave-member") : null;
    if (!host) return;
    const member = memberFromChip(chip);
    const state = reportsChipState(member);
    chip.textContent = state.label;
    chip.classList.toggle("is-none", Boolean(state.known && !state.known.length));
    chip.setAttribute("aria-expanded", state.open ? "true" : "false");
    chip.setAttribute("title", state.title);
    for (const old of host.querySelectorAll("[data-wave-report-list]")) old.remove();
    const html = reportsListHtml(member);
    // The list is the block UNDER the line, so it goes after the END GROUP, never inside it (row 882): the group is
    // inline-flex, and a list inserted after the chip would become a child of that group instead of the row's next line.
    if (html) {
      const anchor = (chip.closest && chip.closest(".wave-member-ends")) || chip;
      anchor.insertAdjacentHTML("afterend", html);
    }
  }

  /** A press: fold an open list back up, or unfold it and read once. */
  async function pressReports(chip) {
    const member = memberFromChip(chip);
    const key = reportKey(member);
    if (!key) return;
    if (REPORT_OPEN.has(key)) {
      REPORT_OPEN.delete(key);
      paintMember(chip);
      return;
    }
    REPORT_OPEN.add(key);
    paintMember(chip); // the unfolded list says "reading..." before the answer lands
    const cached = REPORT_STATE.get(key);
    if (cached && cached.status !== "error") return;
    await readReports(member);
    for (const other of root.document.querySelectorAll("[data-wave-reports]")) {
      if (other.getAttribute("data-wave-reports") === key) paintMember(other);
    }
  }

  function onReportsClick(event) {
    const chip = event.target && event.target.closest ? event.target.closest("[data-wave-reports]") : null;
    if (!chip || chip.disabled) return;
    event.preventDefault();
    void pressReports(chip);
  }

  // ---- the wave's summary as a press (KEY-741984) -----------------------------------------------------------------
  /** Where a press began, so a drag that selects text on the summary is not mistaken for a press. */
  function onFoldPointerDown(event) {
    const control = foldControlOf(event && event.target);
    foldPressFrom = control ? { control, x: Number(event.clientX), y: Number(event.clientY) } : null;
  }

  /**
   * Enter and Space on the head toggle the wave, as a button does. The head is the summary's one focusable part, and a
   * key pressed on one of its child buttons is that button's own press (the browser turns its Enter and Space into a
   * click), never a second fold.
   */
  function onFoldKey(event) {
    if (!event || (event.key !== "Enter" && event.key !== " " && event.key !== "Spacebar")) return;
    const target = event.target;
    if (!target || typeof target.closest !== "function") return;
    const head = target.closest("[data-wave-fold]");
    if (!head || target !== head) return;
    event.preventDefault();
    event.stopPropagation();
    pressWaveFold(head);
  }

  // ---- the bar's two presses (row 291) -----------------------------------------------------------------------------
  // THE OWNER CHIP AND THE BAR ARE TWO PRESSES ON ONE ELEMENT, so the order here is the whole contract: the chip is
  // answered first and STOPS (it opens a chat and types a sentence, and the bar must not also open a queue behind it);
  // the reports chip and any link keep their own presses; everything else on the bar opens the task. Both openers are
  // published by public/assistant.js (`window.__assistantTaskRef`, `window.__assistantQuestionAbout`), the same way the
  // chart's owner chip reaches `window.__assistantRegarding` - this script owns the markup and knows no composer.
  function onLaneClick(event) {
    const target = event.target && event.target.closest ? event.target : null;
    if (!target) return;
    // THE WAVE'S SUMMARY IS THE FOLD CONTROL (KEY-741984): its head and its information line both toggle the wave, and
    // neither is ever inside a member bar. A press that belongs to an interactive child, or the end of a drag that
    // selected text, falls through with nothing prevented so that press does its own job exactly as it always did.
    //
    // THE PRESS SENTENCE IS ANSWERED FIRST (row 1001). It is a button on the information line, so the fold would leave
    // it alone anyway; answering first says so in code and keeps the sentence's own press from depending on the fold's
    // child rule.
    const opener = waveOpenOf(target);
    if (opener) {
      event.preventDefault();
      event.stopPropagation();
      void pressWaveOpen(opener);
      return;
    }
    const fold = foldControlOf(target);
    if (fold) {
      const from = foldPressFrom;
      foldPressFrom = null;
      const wanted = foldPressWanted({
        target,
        control: fold,
        from: from && from.control === fold ? from : null,
        at: { x: event.clientX, y: event.clientY },
        selection: liveSelection(),
      });
      if (!wanted) return;
      event.preventDefault();
      event.stopPropagation();
      pressWaveFold(fold);
      return;
    }
    const owner = target.closest("[data-wave-owner]");
    if (owner) {
      event.preventDefault();
      event.stopPropagation();
      const ask = root.__assistantQuestionAbout;
      if (typeof ask === "function") {
        ask({
          assistantId: owner.getAttribute("data-wave-owner") || "",
          taskId: owner.getAttribute("data-wave-task") || "",
          title: owner.getAttribute("data-wave-title") || "",
        });
      }
      return;
    }
    const bar = target.closest("[data-wave-open]");
    if (!bar) return;
    // A control INSIDE the bar keeps its press: the reports chip unfolds a list, the deliverables chip opens its own
    // panel, and a link opens its own page.
    if (target.closest("[data-wave-reports], [data-deliver-scope], a")) return;
    const own = bar.getAttribute("data-wave-open") || "";
    const task = bar.getAttribute("data-wave-task") || "";
    if (!own || !task) return;
    event.preventDefault();
    const open = root.__assistantTaskRef;
    if (typeof open === "function") void open(own, task);
  }

  /** Escape closes what a press opened and hands focus back to the chip that opened it. */
  function onReportsKey(event) {
    if (!event || event.key !== "Escape") return;
    const doc = root.document;
    if (!doc || !doc.querySelectorAll) return;
    const open = [...doc.querySelectorAll('[data-wave-reports][aria-expanded="true"]')];
    if (!open.length) return;
    const host = event.target && event.target.closest ? event.target.closest(".wave-member") : null;
    const here = host ? host.querySelector("[data-wave-reports]") : null;
    for (const chip of open) {
      const key = reportKey(memberFromChip(chip));
      if (key) REPORT_OPEN.delete(key);
      paintMember(chip);
    }
    if (here && typeof here.focus === "function") here.focus();
    event.preventDefault();
    // THE PRESS IS CONSUMED. The rail's own Escape handler closes the whole assistant panel when the caret is inside it
    // (public/assistant.js, "Esc closes the rail only when the caret is in it"), so without this line folding a list
    // would also shut the panel the list was in - the same reason the pipeline window's Escape stops propagation. This
    // listener is registered at load, before assistant.js's, so stopImmediatePropagation reaches it first.
    event.stopImmediatePropagation?.();
    event.stopPropagation?.();
  }

  let reportsBound = false;
  // The document the listeners were installed on. `liveSelection` reads it, so the fold's selection guard consults the
  // same document the press came from rather than guessing at the window.
  let laneDoc = null;

  /**
   * Install the report stylesheet and the two listeners, once per document, idempotently. This is the only function here
   * that touches the DOM; in node (where test/waves-lane.test.js imports this file) there is no document and it is never
   * called. It installs itself at load: the lane is painted by public/assistant.js, and a chip that waited for that
   * painter to wire it would be a button that does nothing.
   */
  function installReports(options = {}) {
    const doc = options.document || root.document;
    if (!doc || !doc.head || typeof doc.addEventListener !== "function") return false;
    if (!doc.getElementById(REPORT_STYLE_ID)) {
      const style = doc.createElement("style");
      style.id = REPORT_STYLE_ID;
      style.textContent = REPORTS_CSS;
      doc.head.appendChild(style);
    }
    if (reportsBound) return true;
    reportsBound = true;
    laneDoc = doc;
    doc.addEventListener("pointerdown", onFoldPointerDown, true);
    doc.addEventListener("click", onReportsClick);
    doc.addEventListener("click", onLaneClick);
    doc.addEventListener("keydown", onFoldKey);
    doc.addEventListener("keydown", onReportsKey);
    return true;
  }

  try {
    if (root.document) {
      if (root.document.readyState === "loading") root.document.addEventListener("DOMContentLoaded", () => installReports(), { once: true });
      else installReports();
    }
  } catch {
    /* a page that cannot take the installer still gets the markup: the chip is drawn either way */
  }

  root.wtWavesLane = {
    GATE_WORDS,
    GATE_TONES,
    MEMBER_STATES,
    MEMBER_WORDS,
    gateWord,
    gateChipHtml,
    memberHtml,
    // The owner chip's tag, from the worktree column's own rule: a test proves the two chips read the same tag.
    ownerTagOf,
    // The reports chip: its markup, its session state and the installer a page uses. The state functions are public so a
    // test can put a task's answer in the cache and prove what the lane draws from it without a browser or a fetch.
    reportKey,
    agoText,
    reportsChipState,
    reportsChipHtml,
    reportRowHtml,
    reportsListHtml,
    // The deliverables chip a task line and a wave head draw: the scope only, the rows and the glow are
    // public/core/deliver-scopes.js's.
    memberTaskKey,
    deliverChipHtml,
    waveDeliverChipHtml,
    setReports,
    openReports,
    closeReports,
    reportsOpenFor,
    reportsFor,
    resetReports,
    installReports,
    REPORTS_CSS,
    laneRowHtml,
    lanesHtml,
    // Which drawing a lane count gets, and the whole path a table cell keeps under its short label.
    LANE_CARDS,
    LANE_TABLE,
    laneDrawingOf,
    laneLabel,
    laneCellHtml,
    laneTableHtml,
    waveActionsHtml,
    // THE ICON FAMILY, published (row 1138): the initiative card draws its four head controls with the same pencil,
    // chevrons and archive box the wave rows use, so the two surfaces cannot drift into two icon languages.
    WAVE_ICON_PENCIL,
    WAVE_ICON_UP,
    WAVE_ICON_DOWN,
    WAVE_ICON_TRASH,
    WAVE_ICON_ARCHIVE,
    gateFieldHtml,
    waveFormHtml,
    // The wave's own fold (row 921): the boxes its aria-controls names, the press decision its summary makes, the
    // default answer for a read, and the in-place draw a press makes. Exported so a test can prove one press touches
    // one row without a browser.
    memberBoxIds,
    laneBoxIds,
    memberBoxOpen,
    laneRefusalHtml,
    FOLD_CHILD_SELECTOR,
    FOLD_DRAG_SLOP,
    foldControlOf,
    foldChildPressed,
    selectionInside,
    foldPressWanted,
    foldedWaveIds,
    paintWaveFold,
    pressWaveFold,
    // The press sentence (row 1001): the button form's press, its route and the notice the tab repaints from.
    WAVE_OPEN_PATH,
    WAVE_OPEN_EVENT,
    waveOpenOf,
    pressWaveOpen,
    waveHtml,
    laneHtml,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
