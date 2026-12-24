// board/header-badges.js - the header's counting controls and the Review lane's filter: the Review count
// and the table it narrows, the one press that clears a reviewed row, the collision ruling press and the
// record it writes back onto every row that carries the pair, the painter every counting button shares,
// and the Clarify, Collisions and Permissions buttons with their three signature lets. Cut out of
// public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane, and docs/reports/appjs-seams-2026-12-24.html measures
// the band this block belongs to as rank 12 of the seams left in it: the header badges, 297 lines and 16
// names, at public/app.js:10277-10573 when the map was written. Several cuts have landed since, so it
// sits higher now; it was located by the banner of the Review control it opens with, by the banners of
// the Clarify, Collisions and Permissions blocks inside it, and by the 16 names it declares, never by a
// line number, and then re-measured before a byte was cut: 297 lines and 16 declarations
// (paintReviewChip, paintReviewTable, toggleReviewFilter, reviewPress, collisionPress,
// applyCollisionRecord, paintCountBadge, clarifyBadgeSig, paintClarifyButton, collisionsBadgeSig,
// paintCollisionsButton, permissionsBadgeSig, paintPermissionsButton, CLARIFY_PROSE, COLLISIONS_PROSE,
// PERMISSIONS_PROSE). Both figures match the map.
//
// IT IS A C-TIER CUT, NOT AN A-TIER ONE. Seven of those 16 lines are load-time work and stayed behind in
// app.js: the four listener registrations (the Review press, the Mark all press, the result chip's
// document-level press and the collision ruling press) and the three *_PROSE constants, which read the
// buttons' own titles out of the markup when the last script runs. Everything that only declares moved
// here, and the module reads those seven by bare name at call time, so nothing runs earlier or later
// than it did.
//
// It is a MOVE, not a module conversion - not one body was rewritten and not one call site was touched.
// The shape is cut 1's (public/board/banner.js), cut 3's (public/board/question.js), cut 5's
// (public/board/rate-history.js), cut 6's (public/board/console-buffers.js), cut 7's
// (public/board/deliver-popovers.js), cut 8's (public/board/live-pulse.js) and cut 9's
// (public/board/stats-row.js): a classic script loaded before app.js, whose top-level declarations are
// page-wide, and one window.WMApp door in app.js that re-exports the names.
//
// WHAT IS HERE
//
//   the review lane  paintReviewChip counts the rows awaiting a check and paints the badge, the label, the
//                    pressed state and the two titles; paintReviewTable rebuilds the sections after the
//                    filter changes; toggleReviewFilter turns the filter on and off and says so in the
//                    banner; reviewPress is the one press that clears a row or the whole batch, and it
//                    paints the row it changed from the answer as well as from the snapshot.
//   the rulings      collisionPress is the ruling press behind a collision card (a, b, or cleared), and
//                    applyCollisionRecord writes the pair's new state onto every row that carries it, so
//                    the second row's card agrees in the same frame.
//   the badges       paintCountBadge is the one painter the counting buttons share: it hides the badge at
//                    zero, sets the class from the count, and writes the accessible name and the title;
//                    paintClarifyButton, paintCollisionsButton and paintPermissionsButton read their lanes
//                    and hand it the number, keeping the markup's own sentence and prefixing the count.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js, which calls these names by
// bare name and re-exports them on window.WMApp.headerBadges. Nothing here runs at load: the ten
// functions and the three lets only declare and initialise, so the tag position costs nothing. The names
// it reads elsewhere are read at CALL time, after every script has loaded: `state`, `renderAll` and
// `reviewModeOn` from app.js; CLARIFY_PROSE, COLLISIONS_PROSE and PERMISSIONS_PROSE, which stayed in
// app.js above the press that first calls one of these painters; and `$` from /core/dom-format.js,
// `apiFetch` from /core/transport.js, `headerButtonOn` from /core/header-buttons.js, `wtReviewLane` from
// /core/review-lane.js, `placeRow` from /board/row-order.js, `renderJobs` from /board/conversation.js,
// `reorderProjects` from /board/project-order.js, `showBanner` from /board/banner.js,
// `clarifyPendingCount` from /clarify-history.js, `collisionPendingCount` from /collision-history.js and
// `permissionsPendingCount` from /permissions-history.js.
//
// WHAT MOVED, BYTE FOR BYTE: the 238 lines these pieces of the block carry, in the order they had, LF
// sha256 aa54b4cf0ad04d1d802ea12c44ee36cecc3c318bdaf76b44f71c60388f7b71ca (CRLF in the checkout:
// b034f5e6672c94eec7d183f3ceeefe482b47203e6357d46fd72a63ef7edbe3c7). The seven pieces are what is left
// of the 297-line span once the four listener registrations and the three prose constants are taken out;
// each of those seven stayed in app.js with its bytes unchanged, and the decomposition is exact. The 8
// long dashes in those bytes are the source's own, inside two tooltips and one banner line of the Review
// control; every line written for this file has none.

// ---- the header's REVIEW control ----------------------------------------------------------------------------
// One count of the rows awaiting review, and the filter that shows exactly those rows. The count is read from
// state.rows through public/core/review-lane.js, the same list the table draws, so the number and the rows it filters
// to are the same number by construction: a delivery whose tree was archived or deleted is not a row, and is not
// counted here whatever the store still holds.
//
// ZERO IS QUIET, the same rule every header count follows: no badge, no amber, and a button that says the lane is
// empty
// rather than one that looks broken.
function paintReviewChip() {
  const btn = $("btn-review");
  if (!btn) return;
  const n = wtReviewLane.count(state.rows.values());
  const badge = $("review-badge");
  const label = $("review-label");
  const all = $("btn-review-all");
  const on = reviewModeOn();
  // The General switch decides whether the lane's controls exist at all; the count and the filter decide the rest.
  // Off is absent (no button, no gap), and the companion "Mark all" goes with it: a control that clears a lane the
  // reader has switched out of the header is a control with nothing to act on.
  btn.hidden = !headerButtonOn("btn-review");
  if (badge) {
    badge.hidden = n === 0;
    badge.textContent = String(n);
  }
  if (label) label.textContent = on ? `▣ Review ${n}` : "▣ Review";
  btn.classList.toggle("has-review", n > 0);
  btn.classList.toggle("is-on", on);
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.title = n
    ? `Review — ${n} finished row${n === 1 ? "" : "s"} whose result you have not checked yet. This is the header's one count of results to read. ${on ? "The table is filtered to them now: click to show everything again." : "Click to filter the table to exactly these rows."} Each row carries an amber ▣ — not the yellow lock and not the blue turnover mark — with ✓ Reviewed beside it, and a one-line result chip: the first clause of the run's summary, its age and whether it has been checked. The chip opens the card behind it — the whole summary, the report as a real link, and its next steps as chips — without adding a line to the row. Mark all reviewed clears the batch in one press.`
    : `Review — nothing is waiting for a check: no finished row on this board has a result you have not seen. This is the header's one count of results to read${on ? "; the filter is on, so the table is showing nothing - click to show every row again" : ""}. A row lands here when a run ends with something to read, and leaves when you press ✓ Reviewed.`;
  if (all) {
    all.hidden = !headerButtonOn("btn-review-all") || !(on && n > 0);
    all.textContent = `Mark all ${n} reviewed`;
  }
}

// The filter's own repaint: a STRUCTURAL rebuild, because the narrowing is a property of each section too - a project
// that holds none of the lane's rows goes quiet, and one the lane forces open has to be drawn open (its class comes
// from projectDrawsOpen). An incremental row paint cannot change a fold, so this is the one path that rebuilds the
// sections.
function paintReviewTable() {
  paintReviewChip();
  renderAll();
  reorderProjects();
  renderJobs();
}

function toggleReviewFilter() {
  state.reviewMode = !state.reviewMode;
  // The two narrowings are exclusive (see setUnfiledFilter): choosing the review lane takes the table back from the
  // Initiatives tab's unfiled filter rather than stacking two rules a reader cannot see together.
  if (state.reviewMode) state.unfiledMode = false;
  paintReviewTable();
  const n = wtReviewLane.count(state.rows.values());
  showBanner(
    state.reviewMode
      ? n
        ? `Review: showing the ${n} row${n === 1 ? "" : "s"} awaiting a check — press H to step into one, or ✓ Reviewed to clear it`
        : "Review: nothing is awaiting a check — the table is empty while the filter is on; click Review again for every row"
      : "Review: every row is shown again",
  );
}

// One press, one route. `reviewed` clears the row it names; `review-all` clears the batch. Both answer with the new
// count and the row itself, so a page whose socket is asleep still paints the truth from the answer.
async function reviewPress({ op, path = null, project = null, key = null }) {
  const body = { op };
  if (path) body.path = path;
  if (project) body.project = project;
  try {
    const r = await apiFetch("/api/review", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.ok === false) {
      showBanner(`${op === "review-all" ? "Mark all reviewed" : "Reviewed"}: ${d.error || `HTTP ${r.status}`}`);
      return false;
    }
    // THE ANSWER IS PAINTED AS WELL AS THE SNAPSHOT. The route sends the full snapshot to every page and this one
    // also holds the row it just changed; painting both means a reader never sees the amber mark a second after
    // pressing it, however the socket is behaving.
    if (d.row && key) placeRow(project, { ...d.row, project, path: d.row.path || path });
    else if (key) {
      const row = state.rows.get(key);
      if (row) {
        // The row's own record is the delivery's home: stamp it here so the marker, the card and the count agree even
        // before the snapshot arrives.
        row.review = d.row || (row.review ? { ...row.review, reviewedAt: new Date().toISOString(), awaiting: false } : row.review);
        placeRow(row.project, row);
      }
    }
    paintReviewTable();
    showBanner(d.message || (op === "review-all" ? "Marked reviewed" : "Reviewed"));
    return true;
  } catch (err) {
    showBanner(`${op === "review-all" ? "Mark all reviewed" : "Reviewed"}: ${err.message || err}`);
    return false;
  }
}

// THE RULING PRESSES. A collision card carries its own controls (`data-collision-rule` with a pick of a/b/clear, and
// `data-collision-ask`), drawn under BOTH rows. One route, `/api/collisions`, answers with the pair's new state; the
// page paints it onto every row that carries the pair and repaints the board and the button, so a reader who presses
// "coll-two goes first" sees the second row's card say the same thing in the same frame, without waiting for a socket.
async function collisionPress({ op, key, pick = null }) {
  if (!key) return false;
  try {
    const r = await apiFetch("/api/collisions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, key, pick }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.ok === false) {
      showBanner(`Collision: ${d.error || `HTTP ${r.status}`}`);
      return false;
    }
    if (d.record) applyCollisionRecord(d.record);
    renderAll();
    showBanner(d.say || (pick === "clear" ? "Ruling withdrawn - the pair goes back to the assistants" : "Ruled"));
    return true;
  } catch (err) {
    showBanner(`Collision: ${err.message || err}`);
    return false;
  }
}

// One record, every row that carries it. The route answers with the pair as the store now holds it; each row's copy
// also knows which side it is (`other`, `role`), so only the fields the ruling owns are overwritten - a row is never
// handed the other row's counterpart.
function applyCollisionRecord(rec) {
  if (!rec || !rec.key) return;
  for (const row of state.rows.values()) {
    const list = Array.isArray(row.collisions) ? row.collisions : [];
    const i = list.findIndex((c) => c && c.key === rec.key);
    if (i < 0) continue;
    list[i] = {
      ...list[i],
      state: rec.state,
      ruling: rec.ruling || null,
      canAsk: !!rec.canAsk,
      // git's own answer travels with the press too: the card says WHY this one is the reader's.
      merge: rec.merge || list[i].merge || null,
      // Both sides travel with the answer, so the card on this row can still name the counterpart (and its task)
      // after a press: a pair is ONE record and both rows draw it.
      a: rec.a || list[i].a || null,
      b: rec.b || list[i].b || null,
      files: Array.isArray(rec.files) ? rec.files : list[i].files,
      relations: Array.isArray(rec.relations) ? rec.relations : list[i].relations,
      stoodDown: Array.isArray(rec.stoodDown) ? rec.stoodDown : list[i].stoodDown,
      readerAt: rec.readerAt || list[i].readerAt,
    };
  }
}

/**
 * ONE PAINTING CODE for the header's counting buttons. Every one of them says the same thing the same way: the badge
 * carries the number and is hidden at ZERO (a quiet button, never a broken-looking one), and a class is the highlight
 * that says something is waiting. Only the colour is the caller's - purple for Clarify, red for Collisions, amber
 * for Permissions - because the
 * colour is the meaning and the shape is not. Returns the number painted, so a caller can word its title from the same
 * count it just drew.
 */
function paintCountBadge(btn, badge, count, cls = "has-waiting") {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (badge) {
    badge.hidden = n === 0;
    badge.textContent = String(n);
  }
  if (btn && cls) btn.classList.toggle(cls, n > 0);
  return n;
}

// The header button's count: how many CLARIFY ITEMS are still waiting on an answer. The number comes from
// public/clarify-history.js (`clarifyPendingCount`), which reads `outstanding` off the history route - items whose
// state is "open", so three asks of one question count one and an answered, cancelled or timed-out item counts
// nothing. Painted by `paintCountBadge`, in the button's own purple.
let clarifyBadgeSig = "";
function paintClarifyButton() {
  const btn = $("btn-clarify");
  if (!btn) return;
  const n = typeof clarifyPendingCount === "function" ? clarifyPendingCount() : 0;
  paintCountBadge(btn, $("clarify-badge"), n, "has-unanswered");
  // The count is the only thing in this button that changes, so the same count must not rewrite the title every tick.
  const sig = String(n);
  if (sig === clarifyBadgeSig) return;
  clarifyBadgeSig = sig;
  btn.setAttribute(
    "aria-label",
    n
      ? `Clarify - ${n} question${n === 1 ? "" : "s"} waiting on you. ${CLARIFY_PROSE}`.trim()
      : `Clarify - nothing is waiting on you: every question this panel asked has an answer, a reason or a reply. ${CLARIFY_PROSE}`.trim(),
  );
  // WHAT A PRESS DOES, with the count in front of it so a reader who hovers the button can tell "nothing waiting" from
  // "I have not looked yet" without opening it.
  btn.title = n
    ? `Clarify - ${n} question${n === 1 ? "" : "s"} waiting on you. ${CLARIFY_PROSE}`.trim()
    : `Clarify - nothing is waiting on you. ${CLARIFY_PROSE}`.trim();
}

let collisionsBadgeSig = "";
function paintCollisionsButton() {
  const btn = $("btn-collisions");
  if (!btn) return;
  const n = typeof collisionPendingCount === "function" ? collisionPendingCount() : 0;
  paintCountBadge(btn, $("collisions-badge"), n, "has-waiting");
  // The count is the only thing in this button that changes, so the same count must not rewrite the title every tick.
  const sig = String(n);
  if (sig === collisionsBadgeSig) return;
  collisionsBadgeSig = sig;
  const line = n
    ? `Collisions - ${n} pair${n === 1 ? "" : "s"} waiting on you: two live trees touching the same work, which nothing has stopped yet but which will cost one of them its edits if nobody rules.`
    : `Collisions - nothing is waiting on you: every pair this panel has seen is settled by a rule, a landing or a verdict. Auto-ruled pairs are in the history, never in this count.`;
  btn.setAttribute("aria-label", `${line} ${COLLISIONS_PROSE}`.trim());
  btn.title = `${line} ${COLLISIONS_PROSE}`.trim();
}

let permissionsBadgeSig = "";
function paintPermissionsButton() {
  const btn = $("btn-permissions");
  if (!btn) return;
  const n = typeof permissionsPendingCount === "function" ? permissionsPendingCount() : 0;
  paintCountBadge(btn, $("permissions-badge"), n, "has-waiting");
  // The count is the only thing in this button that changes, so the same count must not rewrite the title every tick.
  const sig = String(n);
  if (sig === permissionsBadgeSig) return;
  permissionsBadgeSig = sig;
  const line = n
    ? `Permissions - ${n} request${n === 1 ? "" : "s"} waiting on you.`
    : `Permissions - nothing is waiting on you: every request this panel held has an answer or a reason.`;
  btn.setAttribute("aria-label", `${line} ${PERMISSIONS_PROSE}`.trim());
  btn.title = `${line} ${PERMISSIONS_PROSE}`.trim();
}

