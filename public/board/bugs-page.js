// THE GLOBAL BUGS PAGE: every project's list in one place, filtered by project, severity and status.
//
// WHY IT EXISTS. The project chip and its bar answer "what is wrong with THIS repo"; the reader's fifth decision (row
// 1249) is that the list also has to be workable ACROSS repos, because a finding he never passes by is a finding he
// never fixes. So one page lists every entry the store holds, each row naming its project, with three filters that are
// the three things an inbox is narrowed by: which project, how bad, and where it stands.
//
// TWO SURFACES, ONE RENDERER. The rows are drawn by public/board/bugs.js `bugEntryHtml` - the same entry, the same
// controls, the same anchor/check/notes rendering - so the page and the bar cannot disagree about what an entry is.
// Every press (status, note, recheck, research, promote) is handled by that module's document-level listeners; this file
// adds only the frame, the filters and the read, and it listens for `wag:bugs-changed` to read again after one of those
// presses lands.
//
// THE PROMOTE FORM IS THE PRESS'S OWN (queue row 1319). A press on Promote inside this page used to open the form in the
// PROJECT's bar, which sits behind this page's overlay: the reader saw nothing happen. The promotion's record now names
// the surface it was opened on, this file draws the form on the row the press came from, and the caret goes into the
// form's title box. The row is rebuilt by a filter change or a read, so the caret is asked for rather than grabbed:
// `focusBugPageEntry` names the node the next paint puts it back on.
//
// THE READ IS ONE REQUEST. GET /api/bugs?all=1 returns every project's entries (already in the store's order) plus the
// per-project counts and the vocabularies, so opening the page is one read and a filter change is no read at all.
//
// GROUPED BY PROJECT (queue row 1763). The reader saw the light-blue project name repeated above every bullet: a
// project with seven bugs said its own name seven times, and the eye had no way to see where one project ended. The
// heading is that SAME blue span, promoted - no new colour, no new font - one per project, in the order the store names
// the projects, with that project's entries beneath it and the count in the head. The row keeps its
// `data-bugs-page-row`, so every press and every selector still finds its row.
//
// THE TEXT BOX ORs ON SPACES (row 1763). A space separates words and ANY word is enough, where every other box in the
// panel requires all of them; the words are still public/core/link-search.js's own (see bugPageQueryHit). It filters on
// every keystroke - the `input` listener below, no submit - because the entries are already in hand: no read, no pause.
//
// CTRL+B IS THIS PAGE'S DOOR (row 1763). The chord is registered with the panel's others in public/assistant.js and
// calls `openBugPageToSearch`, which opens the page with the caret in the text box; Escape still closes it.
//
// 390. The filters are a wrapping row at every width; at 390 each one takes its own line, the list scrolls inside the
// page, and the entry keeps the layout public/board/bugs.js already draws at that width.
//
// ---- the bugs page section
const BUG_PAGE_FILTER_ANY = "";

/** The page's state, kept on the same `state.bugs` record the bar uses, so a write's repaint and the page's read see one
 *  store. Created lazily for the same reason the bar's is: this script loads before public/app.js declares `state`. */
function bugPage() {
  const bs = bugState();
  if (!bs.page) {
    bs.page = {
      open: false,
      loading: false,
      loaded: false,
      error: "",
      entries: [],
      projects: [],
      countsAt: 0,
      // The three axes the reader named, plus a text filter that narrows the same rows. "" is "any".
      project: BUG_PAGE_FILTER_ANY,
      severity: BUG_PAGE_FILTER_ANY,
      status: BUG_PAGE_FILTER_ANY,
      q: "",
      total: 0,
      // A selector the NEXT paint focuses, set by a press whose own repaint replaces the node the caret was in (row 1319).
      focusAfterPaint: "",
    };
  }
  return bs.page;
}

/** The number the header's Bugs button carries: every project's open entries, summed. A count that has not been read is
 *  not zero - it is unknown, and the button says nothing rather than claiming a clean fleet. */
function bugOpenTotal() {
  const map = bugState().counts;
  if (!map || typeof map.forEach !== "function") return null;
  let n = 0;
  for (const rec of map.values()) n += Number(rec?.open) || 0;
  return n;
}

/** The header button's badge and title: the fleet-wide open count, and what the press does. */
function paintBugsHeaderChip() {
  const btn = document.getElementById("btn-bugs");
  if (!btn) return;
  const badge = document.getElementById("bugs-badge");
  const total = bugOpenTotal();
  if (badge) {
    badge.textContent = total == null ? "" : String(total);
    badge.hidden = !total;
  }
  btn.classList.toggle("has-bugs", Boolean(total));
  btn.setAttribute("aria-expanded", String(Boolean(bugPage().open)));
  btn.title =
    total == null
      ? "Bugs - every project's bug list on one page, filterable by project, severity and status. No count has been read yet."
      : `Bugs - ${total} open across every project. One press opens the page: every entry, filterable by project, severity and status.`;
}

/** Whether one entry answers the three filters and the text box. All four are narrowing: "" matches everything. */
function bugPageMatches(entry) {
  const page = bugPage();
  if (page.project && String(entry?.project || "") !== page.project) return false;
  if (page.severity && String(entry?.severity || "") !== page.severity) return false;
  if (page.status && String(entry?.status || "") !== page.status) return false;
  const q = String(page.q || "").trim();
  if (!q) return true;
  return bugPageQueryHit(bugPageHay(entry), q);
}

/** One entry's whole searchable text, folded once: the title, the body, the repro, the anchor and its notes, in the
 *  order a reader would say them. Built once per entry per query rather than once per word. */
function bugPageHay(entry) {
  return [
    entry?.title,
    entry?.body,
    entry?.repro,
    entry?.anchor?.file,
    entry?.anchor?.snippet,
    ...(Array.isArray(entry?.notes) ? entry.notes.map((n) => `${n.by} ${n.text}`) : []),
  ]
    .filter(Boolean)
    .join("\n")
    .toLowerCase();
}

/** Whether ANY word of the query is in the entry (queue row 1763). A SPACE IS AN OR HERE, and that is the one
 *  deliberate difference from the panel's other boxes: those hand their query to `wtLinkSearch.rowMatches`, which
 *  requires EVERY term (public/core/link-search.js states the rule: "a space means AND"), so "scan cache" finds nothing
 *  unless one entry holds both words. The WORDS are still that module's, not a split invented here: `parseQuery` folds
 *  the case once, collapses doubled spaces, keeps a double quoted phrase together and lets `*` span any run. The OR is
 *  that same module's own any-term pattern too - `parsed.re` is what `parseQuery` builds to answer "matches ANY one
 *  term" (the highlight and excerpt half of the same file), which is exactly the question this box asks - so this box
 *  reads the panel's parser and asks it the other question rather than carrying a second matcher.
 *  A page that did not load the module (a unit test, a broken script tag) falls back to the same words from a
 *  whitespace split and the same OR, so the box cannot go dead on a missing global. */
function bugPageQueryHit(hay, q) {
  const api = globalThis.wtLinkSearch;
  if (api && typeof api.parseQuery === "function") {
    const parsed = api.parseQuery(q);
    if (!parsed.terms.length) return true;
    return parsed.re.test(hay);
  }
  const words = String(q || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return true;
  return words.some((word) => hay.includes(word));
}

/** The entries the list currently draws, in the store's order (severity, then age, then id). */
function bugPageFiltered() {
  return (bugPage().entries || []).filter(bugPageMatches);
}

/** The project names the project filter offers: every project with a list, plus any project an entry names. */
function bugPageProjects() {
  const page = bugPage();
  const names = new Set();
  for (const rec of page.projects || []) if (rec?.project) names.add(String(rec.project));
  for (const entry of page.entries || []) if (entry?.project) names.add(String(entry.project));
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** One `<option>` per value, with the current choice selected. */
function bugPageOptions(values, current, anyLabel) {
  const options = [`<option value=""${current === "" ? " selected" : ""}>${esc(anyLabel)}</option>`];
  for (const value of values) {
    options.push(`<option value="${esc(value)}"${String(current) === String(value) ? " selected" : ""}>${esc(value)}</option>`);
  }
  return options.join("");
}

/** One project's heading: the SAME blue span the row used to carry, promoted to a group head (queue row 1763). No new
 *  colour, no new font, no new class - the light-blue `bugs-page-project` line the reader saw repeated is the heading
 *  now. The count rides it because the data is already in hand: the entries DRAWN under it, and the store's own total
 *  for that project when the read answered with one, so a narrowed group says "3 of 7 entries" instead of hiding it. */
function bugPageGroupHeadHtml(project, drawn, held) {
  const n = Math.max(0, Number(drawn) || 0);
  const all = Math.max(0, Number(held) || 0);
  const count = all > n ? `${n} of ${all} entries` : `${n} ${n === 1 ? "entry" : "entries"}`;
  return `<div class="bugs-page-row-head"><span class="bugs-page-project mono" data-bugs-page-head="${esc(project)}" title="the project these entries belong to, and how many of its entries sit under this heading">${esc(project)} - ${esc(count)}</span></div>`;
}

/** One row: the entry itself - the bar's renderer, unchanged. `head` is the group heading this row carries
 *  (`{drawn, held}`) or null for a row that sits under the heading already drawn, so one project draws ONE heading
 *  rather than one label per entry. The row still carries its project as `data-bugs-page-row`, which is what every
 *  press and every read finds the row by, so dropping the repeated label takes nothing away from the markup. */
function bugPageRowHtml(entry, { assistants = [], head = null } = {}) {
  const project = String(entry?.project || "");
  // THE PAGE DRAWS THE FORM THE PRESS OPENED HERE (queue row 1319). The record names the surface it was opened on, and
  // only that surface draws it, so the page and the bar never hold two copies of one form - the bar's copy is the one
  // the page's overlay would hide.
  const rec = bugState().promoting;
  const promoting = rec && rec.surface === "page" && rec.project === project && Number(rec.id) === Number(entry.id) ? rec : null;
  const heading = head ? bugPageGroupHeadHtml(project, head.drawn, head.held) : "";
  return `<div class="bugs-page-row" data-bugs-page-row="${esc(project)}">
      ${heading}
      ${bugEntryHtml(project, entry, { assistants, promoting, busy: Boolean(promoting?.busy) })}
    </div>`;
}

/** The line above the list: how much of the store the filters leave, and why nothing is drawn when it is empty. */
function bugPageLineText() {
  const page = bugPage();
  const shown = bugPageFiltered();
  if (page.error) return `the lists could not be read: ${page.error}`;
  if (page.loading) return "reading every project's bug list...";
  return `${shown.length} of ${page.entries.length} entries shown - ${page.entries.filter((e) => e.status === "open").length} open in the store, severity first then age`;
}

/** The list alone, as the rows' own markup: shared by the full paint and the filter paint, so the two cannot differ.
 *  ONE HEADING PER PROJECT, IN THE STORE'S ORDER (queue row 1763). The store's order is severity first, then age, so
 *  two projects interleave: grouping is by FIRST APPEARANCE (the order the store names the projects in), and each
 *  project's own entries keep the store's order under its heading - which is what makes the heading appear exactly
 *  once per project and never once per entry. A project whose entries the filters all removed is not in `shown` at
 *  all, so it is never reached: no heading is drawn over nothing, and no empty heading can be left standing. The line
 *  above still counts ENTRIES (bugPageLineText), not headings, so the two numbers cannot disagree about what a filter
 *  did. */
function bugPageListHtml() {
  const page = bugPage();
  const shown = bugPageFiltered();
  const assistants = Array.isArray(bugState().assistants) ? bugState().assistants : [];
  if (!shown.length) {
    if (page.loading) return "";
    return `<span class="bug-empty dimmer">no entry answers these filters - clear one to see more, or file a finding with POST /api/bugs</span>`;
  }
  const groups = new Map();
  for (const entry of shown) {
    const name = String(entry?.project || "");
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(entry);
  }
  // The store's own per-project total, for a heading that has to say how much of the project a filter is hiding.
  const held = new Map();
  for (const rec of page.projects || []) if (rec?.project) held.set(String(rec.project), Number(rec?.counts?.total) || 0);
  const out = [];
  for (const [name, list] of groups) {
    list.forEach((entry, i) => {
      const head = i === 0 ? { drawn: list.length, held: held.get(name) || 0 } : null;
      out.push(bugPageRowHtml(entry, { assistants, head }));
    });
  }
  return out.join("");
}

/** The whole surface: the head, the three filters, the line, the list. */
function bugPageHtml() {
  const page = bugPage();
  const line = bugPageLineText();
  const list = bugPageListHtml();
  // The read's own vocabulary wins once it has landed (bugState().statuses is what /api/bugs answered); the local
  // constant is the fallback for the frame before it. Either way the filter offers every state the store can hold.
  const statuses = Array.isArray(bugState().statuses) && bugState().statuses.length ? bugState().statuses.slice() : BUG_STATUSES.slice();
  return `<div class="bugs-page-head">
      <h2 id="bugs-page-title">Bugs</h2>
      <span class="bugs-page-count mono" data-bugs-page-count title="every project's open entries - the same number the project chips add up to">${page.entries.filter((e) => e.status === "open").length} open / ${page.entries.length} in every list</span>
      <span class="spacer"></span>
      <button type="button" id="bugs-page-close" title="close the page (Escape)">&#10005;</button>
    </div>
    <div class="bugs-page-filters" role="group" aria-label="narrow the list by project, severity and status">
      <label title="which project's entries to show">project
        <select class="bug-select" data-bugs-page-filter="project" aria-label="filter by project">${bugPageOptions(bugPageProjects(), page.project, "any project")}</select>
      </label>
      <label title="how bad the finding is">severity
        <select class="bug-select" data-bugs-page-filter="severity" aria-label="filter by severity">${bugPageOptions(BUG_SEVERITIES, page.severity, "any severity")}</select>
      </label>
      <label title="where the entry stands: gone is the re-check's own answer">status
        <select class="bug-select" data-bugs-page-filter="status" aria-label="filter by status">${bugPageOptions(statuses, page.status, "any status")}</select>
      </label>
      <label class="bugs-page-q" title="a case-insensitive filter over the title, the body, the repro, the anchor and the notes: ANY word is enough, and a space separates words, so 'scan cache' finds an entry that says only one of them">filter
        <input class="bug-input" type="search" autocomplete="off" spellcheck="false" data-bugs-page-filter="q" value="${esc(page.q)}" aria-label="filter the entries by text" placeholder="title, body, anchor...">
      </label>
    </div>
    <div class="bugs-page-line mono${page.error ? " clone-err" : ""}" data-bugs-page-line>${esc(line)}</div>
    <div class="bugs-page-list" data-bugs-page-list>
      ${list}
    </div>`;
}

/** The page's node, built once and reused. A fixed overlay, the panel's idiom for a surface that is entered and left. */
function bugPageEl() {
  if (bugPage().el && bugPage().el.isConnected) return bugPage().el;
  const node = document.createElement("div");
  node.id = "bugs-page";
  node.className = "bugs-page";
  node.hidden = true;
  node.setAttribute("role", "dialog");
  node.setAttribute("aria-modal", "true");
  node.setAttribute("aria-labelledby", "bugs-page-title");
  document.body.append(node);
  bugPage().el = node;
  return node;
}

/** Repaint the page's whole surface in place. The filter controls are rebuilt with it, and their values are the
 *  page's own state - so a repaint cannot reset a filter the reader chose. */
function paintBugPage() {
  const page = bugPage();
  if (!page.open) return;
  const node = bugPageEl();
  node.hidden = false;
  node.innerHTML = bugPageHtml();
  paintBugsHeaderChip();
  // A repaint REPLACES the list the caret was in, so a press that asks for a caret says which node it wants back. Only
  // a press sets this; opening the page still focuses the first filter (openBugPage below).
  const want = String(page.focusAfterPaint || "");
  page.focusAfterPaint = "";
  if (!want) return;
  const target = node.querySelector(want);
  if (target && typeof target.focus === "function") target.focus({ preventScroll: false });
}

/** Ask for the caret to land on a node the NEXT paint draws. */
function focusBugPageAfterPaint(selector) {
  bugPage().focusAfterPaint = String(selector || "");
}

/** Hand the caret to one entry after the page repaints: the row a promotion became is still there, now `promoted`. */
function focusBugPageEntry(project, id) {
  const name = String(project || "");
  const sel = `[data-bugs-page-row="${CSS.escape(name)}"] details.bug-entry[data-bug-id="${Number(id)}"] > summary`;
  focusBugPageAfterPaint(sel);
}

/** Repaint the line, the list and the count WITHOUT rebuilding the filter controls: a filter press must not take the
 *  focus (or the caret, in the text box) out from under the reader. */
function paintBugPageList() {
  const page = bugPage();
  if (!page.open) return;
  const node = bugPage().el;
  if (!node) return;
  const line = node.querySelector("[data-bugs-page-line]");
  if (line) {
    line.className = `bugs-page-line mono${page.error ? " clone-err" : ""}`;
    line.textContent = bugPageLineText();
  }
  const list = node.querySelector("[data-bugs-page-list]");
  if (list) list.innerHTML = bugPageListHtml();
  const count = node.querySelector("[data-bugs-page-count]");
  if (count) count.textContent = `${page.entries.filter((e) => e.status === "open").length} open / ${page.entries.length} in every list`;
}

/** The read: one request for every project's list. A refused read leaves the last answer and says why. */
async function loadAllBugs({ force = false } = {}) {
  const page = bugPage();
  if (page.loading) return page.entries;
  if (!force && page.loaded && Date.now() - page.countsAt < 15_000) return page.entries;
  page.loading = true;
  page.error = "";
  paintBugPage();
  try {
    const r = await apiFetch("/api/bugs?all=1");
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    page.entries = bugOrder(Array.isArray(d.entries) ? d.entries : []);
    page.projects = Array.isArray(d.projects) ? d.projects : [];
    page.total = Number(d.totals?.total) || page.entries.length;
    page.loaded = true;
    page.countsAt = Date.now();
    page.error = "";
    // The page's read is also a fresh counts read: the chips and the button draw the same numbers the page just saw.
    const bs = bugState();
    const map = new Map();
    for (const rec of page.projects) {
      if (!rec || !rec.project) continue;
      map.set(String(rec.project), { ...rec.counts, file: rec.file || null });
    }
    bs.counts = map;
    bs.countsAt = Date.now();
    if (Array.isArray(d.assistants) && d.assistants.length) bs.assistants = d.assistants;
    if (d.caps) bs.caps = d.caps;
    refreshAllBugChips();
    paintBugsHeaderChip();
  } catch (err) {
    page.error = String((err && err.message) || err);
  } finally {
    page.loading = false;
    paintBugPage();
  }
  return page.entries;
}

/** The control a filter kind answers to, or the first control when the kind is unknown or "". The kind is a NAME, not a
 *  selector, so a caller cannot hand this file a selector of its own. */
function bugPageFilterSelector(kind) {
  const name = String(kind || "");
  return /^(q|project|severity|status)$/.test(name) ? `[data-bugs-page-filter='${name}']` : "[data-bugs-page-filter]";
}

/** Open the page: paint, then read. A second press leaves it open rather than toggling it shut under a mis-click.
 *  `filter` names the control the caret lands in - "q" for the text box, "" for the first control there is (queue row
 *  1763). THE CARET IS PLACED TWICE ON PURPOSE: once on the frame, so typing works while the read is in flight, and
 *  once after it, because the read REPAINTS the controls and a caret placed only before it is thrown away - which is
 *  what a cold press used to do. The second placement only happens when the caret is not already inside the page, so a
 *  reader who clicked another control during the read keeps it. */
async function openBugPage({ focus = true, filter = "" } = {}) {
  const page = bugPage();
  page.open = true;
  paintBugPage();
  const node = bugPageEl();
  node.hidden = false;
  const sel = bugPageFilterSelector(filter);
  const land = () => {
    const target = node.querySelector(sel);
    if (target && typeof target.focus === "function" && document.activeElement !== target) target.focus({ preventScroll: true });
  };
  if (focus) land();
  await loadAllBugs({ force: !page.loaded });
  if (!focus) return;
  const careted = document.activeElement && document.activeElement !== document.body && node.contains(document.activeElement);
  if (!careted) land();
}

/** Ctrl+B's door (queue row 1763): the page opens with the caret IN its text box, ready to type. A press on a page
 *  that is ALREADY open only moves the caret back into the box - it does not repaint, so nothing the reader has typed
 *  can be cleared and a second press is not a reset. */
function openBugPageToSearch() {
  const page = bugPage();
  if (page.open) {
    const node = bugPage().el;
    const box = node ? node.querySelector("[data-bugs-page-filter='q']") : null;
    if (box) {
      if (document.activeElement !== box && typeof box.focus === "function") box.focus({ preventScroll: true });
      return true;
    }
  }
  void openBugPage({ filter: "q" });
  return true;
}

/** Close the page and hand the caret back to the header button that opened it. */
function closeBugPage({ focus = true } = {}) {
  const page = bugPage();
  if (!page.open) return;
  page.open = false;
  const node = bugPage().el;
  if (node) {
    node.hidden = true;
    node.innerHTML = "";
  }
  const btn = document.getElementById("btn-bugs");
  if (focus && btn && typeof btn.focus === "function") btn.focus({ preventScroll: true });
}

/** A filter press: the value is the page's state, then a repaint. No read - the entries are already in hand. */
function setBugPageFilter(kind, value) {
  const page = bugPage();
  const key = String(kind || "");
  if (key === "q") page.q = String(value ?? "");
  else if (key === "project") page.project = String(value ?? "");
  else if (key === "severity") page.severity = String(value ?? "");
  else if (key === "status") page.status = String(value ?? "");
  else return;
  paintBugPageList();
}

/** Read again after a write. The page is the second surface for the same store, so it must not keep an old answer. */
function refreshBugsPage() {
  if (bugPage().open) void loadAllBugs({ force: true });
}
// ---- end the bugs page section

// ---- the page's wiring ------------------------------------------------------------------------------------------
// One listener per gesture, delegated on the page's own node. The entry controls inside a row are NOT wired here: they
// are public/board/bugs.js's, exactly as they are in the project's bar.
document.addEventListener("click", (e) => {
  const page = bugPage();
  if (!page.open) return;
  const node = bugPage().el;
  if (!node || !node.contains(e.target)) return;
  if (e.target.closest && e.target.closest("#bugs-page-close")) {
    e.preventDefault();
    closeBugPage();
    return;
  }
});

document.addEventListener("change", (e) => {
  const control = e.target.closest && e.target.closest("[data-bugs-page-filter]");
  if (!control) return;
  setBugPageFilter(control.dataset.bugsPageFilter, control.value);
});

document.addEventListener("input", (e) => {
  const control = e.target.closest && e.target.closest("[data-bugs-page-filter='q']");
  if (!control) return;
  setBugPageFilter("q", control.value);
});

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!bugPage().open) return;
  e.preventDefault();
  e.stopPropagation();
  closeBugPage();
});

document.addEventListener("wag:bugs-changed", () => {
  refreshBugsPage();
});

// The header button: one press opens the page. Bound here rather than in public/app.js's click chain because the button
// is this surface's door, and the page's own module is the one that knows whether it is open.
document.addEventListener("click", (e) => {
  const btn = e.target.closest && e.target.closest("#btn-bugs");
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  void openBugPage();
});
