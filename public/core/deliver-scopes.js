// core/deliver-scopes.js - ONE deliverables list, narrowed to a SCOPE: the board, a session, a task, a wave.
//
// WHY THIS FILE EXISTS. The header's DELIVERABLES list answers "everything this panel was handed". A card's files
// and links popups answer "what THIS conversation was handed" (public/core/card-deliverables.js), and a wave's task
// line needs a third narrowing: "what THIS task was handed", with a wave head aggregating its tasks. Three readers of
// one store must not grow three lists, three openers and three removers, so the narrowing, the rows, the open, the
// remove and the seen marks live here once and every surface draws them.
//
// THE SCOPE IS A STRING, and it is the only thing a button carries:
//
//   board                  every row (the header list's own scope)
//   session:<thread>       the rows a conversation handed back
//   task:<assistant>#<row> the rows one queue row handed back. ASSISTANT-QUALIFIED on purpose: two assistants both
//                          own an #879, and a bare number would merge two pieces of work.
//   wave:<id>              the union of its members' task keys, carried beside the button as data-deliver-tasks. The
//                          union of KEYS, not threads, is what makes the aggregate follow a task across re-cuts.
//
// WHAT EVERY CONTROL IS AND IS NOT. The button is one quiet word, "deliverables", drawn on every task line of a wave
// and once at the wave head. It carries NO COUNT: a number on a row that appears and disappears as work lands is a
// number the reader learns to ignore, and a wave head that counted its tasks would be a second ledger beside the
// list. It is present when the task has nothing yet (dashed, dimmed), so it never blinks in and out, and it GLOWS
// when a row arrived after the reader last opened that scope. Every scope keeps its own seen mark in the store
// (lib/deliverables.js `markSeen(seq, {scope})`), so opening a task cannot clear the wave head, and opening the board
// cannot clear either.
//
// THE ROW IS THE HEADER LIST'S ROW. A delivered row draws the same pieces the header's list draws - kind glyph, the
// title as the one Open control, the last path segments or the url's host+path, and the agent plus the age - and adds
// the two controls that belong to a narrowed list: copy the target, and remove the row (the list forgets it; the file
// stays on disk). A card's popup uses this renderer for its delivered rows so the popup is a MINI COPY of the list,
// with the recorded write_file artifacts kept only as the old fallback for a conversation with no DELIVER line.
//
// PUBLISHED AS `globalThis.wtDeliverScopes`, loaded by public/index.html after the list's own scripts and before
// public/app.js. Nothing here runs at load: the installer is called by the page's own wiring, and the pure half
// (`scopeOf`, `rowsFor`, `unseenFor`, `chipHtml`, `rowHtml`, `panelHtml`) is what the node tests drive.
(function (root) {
  "use strict";

  const BOARD = "board";
  const CHIP_LABEL = "deliverables";
  const PANEL_ID = "ds-pop";
  const STYLE_ID = "wt-deliver-scopes-css";
  const TASK_KEY_RE = /^[^\s#]+#\d+$/;
  const LINK = "link";
  const GLYPH = { link: "\u{1F517}", image: "\u{1F5BC}", file: "\u{1F4C4}" };

  // The last read the page made, and the seen marks that read carried. One copy for every surface: a chip drawn from
  // this state and a panel drawn from it cannot disagree, and a delivery repaints all of them from one publish.
  const LIST = { entries: [], marks: {} };
  // The scope whose panel is open (an object from `scopeOf`), and the seq whose row is asking "remove this?".
  let OPEN = null;
  let PENDING = null;
  let BOUND = false;

  function defaultEsc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  const clean = (value) => String(value ?? "").trim();
  const slash = (value) => clean(value).replace(/\\/g, "/");
  const kindOf = (kind) => (kind === LINK ? LINK : kind === "image" ? "image" : "file");
  const labelOf = (row) => {
    // A card's merged row carries the delivered title as `label` (the merge's own field); a store row carries it as
    // `title`. Either is the row's name, and a row with neither falls back to its target.
    const title = clean(row && (row.label || row.title));
    if (title) return title;
    const target = String((row && row.target) || "");
    if (row && row.kind === LINK) return target.replace(/^https?:\/\//i, "");
    return tailOf(target, 1);
  };
  // The last `n` path segments, which is what a row can afford to show beside its title; a url is drawn by host and
  // path instead (`linkLabel`). The whole target stays on the row's title.
  function tailOf(target, n = 3) {
    const parts = slash(target).split("/").filter(Boolean);
    if (!parts.length) return String(target || "");
    return parts.slice(-n).join("/");
  }
  function linkLabel(target) {
    try {
      const u = new URL(String(target));
      return `${u.host}${u.pathname === "/" ? "" : u.pathname}${u.search}${u.hash}`;
    } catch {
      return String(target || "");
    }
  }
  const millisAt = (at) => {
    if (typeof at === "number" && Number.isFinite(at)) return at;
    const parsed = Date.parse(String(at || ""));
    return Number.isFinite(parsed) ? parsed : 0;
  };
  // "3m ago" - the same unit and wording the header list's rows carry (`fmtAgo` there, written here so the pure half
  // has no page dependency and the node tests can read it).
  function agoText(at, now = Date.now()) {
    const ms = millisAt(at);
    if (!ms) return "";
    const sec = Math.max(0, Math.round((now - ms) / 1000));
    if (sec < 45) return "just now";
    if (sec < 3600) return `${Math.max(1, Math.round(sec / 60))}m ago`;
    if (sec < 86400) return `${Math.round(sec / 3600)}h ago`;
    if (sec < 86400 * 30) return `${Math.round(sec / 86400)}d ago`;
    return new Date(ms).toLocaleDateString();
  }

  // ---- the scopes -----------------------------------------------------------------------------------------------------
  function taskKey(assistantId, rowId) {
    const who = clean(assistantId);
    const id = Number(rowId);
    if (!who || !Number.isInteger(id) || id <= 0) return null;
    const key = `${who}#${id}`;
    return TASK_KEY_RE.test(key) ? key : null;
  }

  function sessionScope(thread) {
    const id = clean(thread);
    return id ? `session:${id}` : null;
  }
  function taskScope(key) {
    const id = clean(key);
    return TASK_KEY_RE.test(id) ? `task:${id}` : null;
  }
  function waveScope(waveId) {
    const id = clean(waveId);
    return id ? `wave:${id}` : null;
  }

  /**
   * A scope string (plus the wave's task keys, which ride beside the button) as the object the filters take. `board`
   * is its own kind; an unknown or empty string is null, and a caller that gets null draws nothing rather than a
   * control that cannot answer.
   */
  function scopeOf(text, tasksCsv = "") {
    const raw = clean(text);
    if (!raw) return null;
    if (raw === BOARD) return { kind: BOARD, key: BOARD, id: "" };
    const at = raw.indexOf(":");
    if (at < 0) return null;
    const kind = raw.slice(0, at);
    const id = clean(raw.slice(at + 1));
    if (!id) return null;
    if (kind === "session") return { kind, key: raw, id };
    if (kind === "task") return TASK_KEY_RE.test(id) ? { kind, key: raw, id } : null;
    if (kind === "wave") {
      const tasks = clean(tasksCsv)
        .split(",")
        .map((t) => clean(t))
        .filter((t) => TASK_KEY_RE.test(t));
      return { kind, key: raw, id, tasks };
    }
    return null;
  }

  /** Is this row in the scope? A task matches its EXACT key, so another assistant's row with the same number never. */
  function inScope(row, scope) {
    if (!row || !scope) return false;
    if (scope.kind === BOARD) return true;
    if (scope.kind === "session") return clean(row.thread) === scope.id;
    if (scope.kind === "task") return clean(row.task) === scope.id;
    if (scope.kind === "wave") {
      const task = clean(row.task);
      return Boolean(task) && scope.tasks.includes(task);
    }
    return false;
  }

  /** The rows a scope draws, newest first - the store's own order, so a narrowed list reads like the header's. */
  function rowsFor(entries, scope) {
    if (!scope) return [];
    return (entries || [])
      .filter((row) => row && row.target && inScope(row, scope))
      .slice()
      .sort((a, b) => millisAt(b.at) - millisAt(a.at) || Number(b.seq) - Number(a.seq));
  }

  /** The mark a scope has been seen up to. The board's mark is published from the store's own `seenSeq`. */
  function seenSeqFor(scope, marks) {
    if (!scope) return 0;
    const mark = (marks || {})[scope.key];
    return Number.isInteger(Number(mark && mark.seq)) && Number(mark.seq) > 0 ? Number(mark.seq) : 0;
  }

  /** How many rows in the scope arrived after its mark. A boolean would do; a number lets a test read the rule. */
  function unseenFor(entries, scope, marks) {
    const floor = seenSeqFor(scope, marks);
    return rowsFor(entries, scope).reduce((n, row) => n + (Number(row.seq) > floor ? 1 : 0), 0);
  }

  // ---- the chip -------------------------------------------------------------------------------------------------------
  function chipTitle(scope, empty, unseen) {
    const where =
      scope.kind === "wave"
        ? "this wave"
        : scope.kind === "task"
          ? "this task"
          : scope.kind === "session"
            ? "this conversation"
            : "this panel";
    if (empty) return `nothing delivered for ${where} yet - the button stays here, quiet, so it does not appear and disappear as work lands`;
    if (unseen > 0) return `something was delivered for ${where} since you last opened this - open the list`;
    return `the deliverables ${where} handed back - open the list`;
  }

  /**
   * ONE button, no count. `scopeText` is the scope string the drawer already has (a task line knows its owner and id,
   * the wave head knows its id and its members' keys); the rows and the glow come from the published state unless a
   * caller passes its own (`{entries, marks, tasks}`), which is how the tests drive it.
   */
  function chipHtml(scopeText, esc = defaultEsc, state = null) {
    const scope = scopeOf(scopeText, state && state.tasks ? String(state.tasks) : "");
    if (!scope) return "";
    const entries = state && Array.isArray(state.entries) ? state.entries : LIST.entries;
    const marks = state && state.marks ? state.marks : LIST.marks;
    const rows = rowsFor(entries, scope);
    const unseen = unseenFor(entries, scope, marks);
    const classes = ["chip", "wave-deliver"];
    if (!rows.length) classes.push("is-none");
    if (unseen > 0) classes.push("is-new");
    const title = chipTitle(scope, !rows.length, unseen);
    const tasks = scope.kind === "wave" ? ` data-deliver-tasks="${esc(scope.tasks.join(","))}"` : "";
    return `<button type="button" class="${classes.join(" ")}" data-deliver-scope="${esc(scope.key)}" data-deliver-kind="${esc(scope.kind)}"${tasks} aria-expanded="false" aria-label="${esc(`${CHIP_LABEL} - ${title}`)}" title="${esc(title)}">${esc(CHIP_LABEL)}</button>`;
  }

  /** Is there something new in a scope? The card's two buttons read this to glow without drawing a list. */
  function hasNew(scopeText, tasksCsv = "", state = null) {
    const scope = scopeOf(scopeText, tasksCsv);
    if (!scope) return false;
    const entries = state && Array.isArray(state.entries) ? state.entries : LIST.entries;
    const marks = state && state.marks ? state.marks : LIST.marks;
    return unseenFor(entries, scope, marks) > 0;
  }

  // ---- the rows -------------------------------------------------------------------------------------------------------
  /**
   * One delivered row: the header list's pieces plus copy and remove. `host` picks the hook names, and only the hooks:
   * a card's popup keeps `data-open-deliverable` / `data-deliver-forget` (public/app.js already owns those two
   * presses, including its confirm) and the floating panel uses `data-scope-open` / `data-scope-forget`, so the two
   * surfaces share one look without one stealing the other's events.
   */
  function rowHtml(row, esc = defaultEsc, host = "card") {
    const seq = Number(row && row.seq);
    const kind = kindOf(row && row.kind);
    const target = String((row && row.target) || "");
    const label = labelOf(row);
    const shown = kind === LINK ? linkLabel(target) : tailOf(target, 3);
    const meta = [clean(row && row.agent), clean(row && row.project)].filter(Boolean).join(" \u00b7 ");
    const age = agoText(row && row.at);
    const gone = row && row.missingAt ? `<span class="dl-gone" title="the file was not there at ${esc(row.missingAt)}">gone</span>` : "";
    const openAttr =
      host === "panel"
        ? `data-scope-open="${esc(seq)}"`
        : kind === LINK
          ? `data-open-deliverable-link="${esc(target)}"`
          : `data-open-deliverable="${esc(seq)}"`;
    const openTitle =
      kind === LINK
        ? `Open - ${target} in a new browser tab`
        : `Open - ${target} in the browser this machine uses for this file`;
    const forgetAttr = host === "panel" ? `data-scope-forget="${esc(seq)}"` : `data-deliver-forget="${esc(seq)}"`;
    return `<div class="ap-row ds-row" data-artifact-key="${esc(target)}" data-scope-seq="${esc(seq)}" data-scope-kind="${esc(kind)}" title="${esc(target)}">
        <span class="ap-kind" title="${esc(kind)}" aria-hidden="true">${GLYPH[kind]}</span>
        <span class="ds-main">
          <button type="button" class="ap-name ds-title${kind === LINK ? " is-url" : ""}" ${openAttr} title="${esc(openTitle)}">${esc(label)}</button>
          <span class="ds-target mono" title="${esc(target)}">${esc(shown)}</span>
          <span class="ds-meta">${esc(meta)}${meta && age ? " \u00b7 " : ""}<span class="ds-age" data-at="${esc((row && row.at) || "")}">${esc(age)}</span></span>
        </span>
        ${gone}
        <button type="button" class="ap-copy mono" data-copy-path="${esc(target)}" title="copy the full ${kind === LINK ? "URL" : "path"}">copy</button>
        <button type="button" class="ap-del" ${forgetAttr} title="remove this from the list - the file stays on disk">\u2715</button>
      </div>`;
  }

  /** The old fallback: a recorded write_file artifact, which has a path but no delivery to forget. */
  function artifactRowHtml(row, esc = defaultEsc) {
    const target = String((row && row.target) || "");
    if (!target) return "";
    const label = clean(row && row.label) || tailOf(target, 1);
    const isUrl = (row && row.kind) === LINK;
    return `<div class="ap-row" data-artifact-key="${esc(target)}">
        <span class="ap-kind" title="${isUrl ? "link" : clean(row && row.kind) === "image" ? "image" : "file"}">${GLYPH[kindOf(row && row.kind)]}</span>
        <button type="button" class="ap-name${isUrl ? " is-url" : ""}" data-open-path="${esc(target)}" title="${esc(target)}">${esc(label)}</button>
        <button type="button" class="ap-copy mono" data-copy-path="${esc(target)}" title="copy the full ${isUrl ? "URL" : "path"}">copy</button>
        <button type="button" class="ap-del" data-del-artifact="${esc(target)}" title="${isUrl ? "remove from this list" : "delete this file from disk"}">\u2715</button>
      </div>`;
  }

  /**
   * The card's popup body: a delivered row is the shared mini row, an artifact row is the old fallback. One row per
   * target, in the order the caller hands them (the card's merge is oldest first, and its head says so).
   */
  function rowsHtml(list, esc = defaultEsc) {
    return (list || [])
      .map((row) => (row && row.source === "deliver" ? rowHtml(row, esc, "card") : artifactRowHtml(row, esc)))
      .join("");
  }

  // ---- the panel ------------------------------------------------------------------------------------------------------
  function panelHead(scope) {
    if (scope.kind === BOARD) return "deliverables - newest first";
    if (scope.kind === "wave") return "this wave's deliverables - newest first";
    if (scope.kind === "task") return `the deliverables of ${scope.id} - newest first`.replace("#", " #");
    return "this conversation's deliverables - newest first";
  }

  /** The rows under a scope, or the one sentence that says there are none. No count is written anywhere. */
  function panelHtml(scope, esc = defaultEsc, state = null) {
    if (!scope) return "";
    const entries = state && Array.isArray(state.entries) ? state.entries : LIST.entries;
    const rows = rowsFor(entries, scope);
    const body = rows.length
      ? rows
          .map((row) => {
            if (Number(row.seq) !== Number(PENDING)) return rowHtml(row, esc, "panel");
            const name = labelOf(row);
            return `<div class="ap-row ds-row ds-confirm" data-scope-seq="${esc(row.seq)}">
        <span class="ap-confirm mono" title="${esc(row.target)}">Remove ${esc(name)} from this list? The file stays on disk.</span>
        <button type="button" class="ap-del-no" data-scope-forget-no="${esc(row.seq)}">cancel</button>
        <button type="button" class="ap-del-yes" data-scope-forget-yes="${esc(row.seq)}">yes, remove</button>
      </div>`;
          })
          .join("")
      : `<div class="ds-empty">nothing delivered here yet. A run hands something back with one line in its final message: <code>DELIVER file docs/reports/report.html | The report</code></div>`;
    return `<div class="ds-head"><span class="ds-label">${esc(panelHead(scope))}</span><button type="button" class="ds-close" data-scope-close="1" title="close (Esc)">\u2715</button></div>
      <div class="ds-body" data-deliver-scope-body="${esc(scope.key)}" role="listbox" aria-label="${esc(CHIP_LABEL)}">${body}</div>`;
  }

  /** The scope an open button or a row belongs to: the panel's own open scope. */
  function panelScope() {
    return OPEN;
  }

  // ---- the page half --------------------------------------------------------------------------------------------------
  function setList(payload = {}) {
    LIST.entries = Array.isArray(payload.entries) ? payload.entries : [];
    LIST.marks = { ...(payload.scopes || {}) };
    const seen = Number(payload.seenSeq);
    if (Number.isFinite(seen) && seen >= 0) LIST.marks[BOARD] = { seq: seen, at: payload.seenAt || null };
    paintAll();
    paintPanel();
    return LIST;
  }

  function setMarks(scopes, seenSeq = null, seenAt = null) {
    LIST.marks = { ...(scopes || LIST.marks) };
    const seen = Number(seenSeq);
    if (Number.isFinite(seen) && seen >= 0) LIST.marks[BOARD] = { seq: seen, at: seenAt || null };
    paintAll();
    return LIST.marks;
  }

  function mergeMarks(scopes) {
    if (!scopes || typeof scopes !== "object") return;
    for (const [key, value] of Object.entries(scopes)) {
      const seq = Number(value && value.seq);
      if (!Number.isInteger(seq) || seq <= 0) continue;
      const current = Number((LIST.marks[key] || {}).seq) || 0;
      if (seq > current) LIST.marks[key] = { seq, at: (value && value.at) || null };
    }
    paintAll();
  }

  /** Repaint every chip on the page from the one state. The tab repaints rebuild the chips; this keeps them honest. */
  function paintAll(doc = root.document) {
    if (!doc || typeof doc.querySelectorAll !== "function") return 0;
    let n = 0;
    for (const el of doc.querySelectorAll("[data-deliver-scope]")) {
      const scope = scopeOf(el.getAttribute("data-deliver-scope"), el.getAttribute("data-deliver-tasks") || "");
      if (!scope) continue;
      const rows = rowsFor(LIST.entries, scope);
      const unseen = unseenFor(LIST.entries, scope, LIST.marks);
      el.classList.toggle("is-none", !rows.length);
      el.classList.toggle("is-new", unseen > 0);
      el.setAttribute("aria-expanded", OPEN && OPEN.key === scope.key ? "true" : "false");
      const title = chipTitle(scope, !rows.length, unseen);
      el.setAttribute("title", title);
      el.setAttribute("aria-label", `${CHIP_LABEL} - ${title}`);
      n += 1;
    }
    return n;
  }

  function panelEl(doc = root.document) {
    if (!doc) return null;
    let el = doc.getElementById(PANEL_ID);
    if (el) return el;
    el = doc.createElement("div");
    el.id = PANEL_ID;
    el.className = "ds-pop";
    el.hidden = true;
    el.setAttribute("role", "dialog");
    el.setAttribute("aria-label", "the deliverables of one task, conversation or wave");
    doc.body.append(el);
    return el;
  }

  function paintPanel(doc = root.document) {
    const el = panelEl(doc);
    if (!el || !OPEN) return false;
    el.hidden = false;
    el.innerHTML = panelHtml(OPEN, defaultEsc);
    return true;
  }

  function placePanel(chip, doc = root.document) {
    const el = panelEl(doc);
    if (!el || !chip || !doc) return;
    const r = chip.getBoundingClientRect();
    el.style.left = "8px";
    el.style.top = "8px";
    const w = el.offsetWidth || 360;
    const h = el.offsetHeight || 240;
    const vw = root.innerWidth || 1200;
    const vh = root.innerHeight || 800;
    const left = Math.max(8, Math.min(r.left, vw - w - 8));
    const below = r.bottom + 6;
    const top = below + h <= vh - 8 ? below : Math.max(8, r.top - 6 - h);
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }

  function openScope(chip, doc = root.document) {
    const scope = scopeOf(chip.getAttribute("data-deliver-scope"), chip.getAttribute("data-deliver-tasks") || "");
    if (!scope) return null;
    OPEN = scope;
    PENDING = null;
    paintPanel(doc);
    placePanel(chip, doc);
    paintAll(doc);
    void markScopeSeen(scope);
    return scope;
  }

  function closeScope(doc = root.document) {
    OPEN = null;
    PENDING = null;
    const el = doc && doc.getElementById(PANEL_ID);
    if (el) el.hidden = true;
    paintAll(doc);
  }

  function toggleScope(chip, doc = root.document) {
    const scope = scopeOf(chip.getAttribute("data-deliver-scope"), chip.getAttribute("data-deliver-tasks") || "");
    if (!scope) return null;
    if (OPEN && OPEN.key === scope.key) {
      closeScope(doc);
      return null;
    }
    return openScope(chip, doc);
  }

  // A refusal or an answer belongs to the reader. The page's own banner is the board's one voice; a harness without it
  // (a node test) leaves the sentence in the console rather than throwing inside a settle path.
  function say(text) {
    const line = String(text || "");
    if (!line) return;
    if (typeof root.showBanner === "function") return root.showBanner(line);
    try {
      console.warn(`[panel] ${line}`);
    } catch {
      /* a console that cannot take it is not worth a throw */
    }
  }

  const post = (url, body) => {
    const opts = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) };
    return typeof root.apiFetch === "function" ? root.apiFetch(url, opts) : root.fetch(url, opts);
  };

  /** The same door, for a caller that holds the scope as the string a button carries. */
  function markScopeSeenText(text, tasksCsv = "") {
    const scope = scopeOf(text, tasksCsv);
    return scope ? markScopeSeen(scope) : Promise.resolve(false);
  }

  // Opening a narrowed list IS seeing it, for THAT scope only. The store clamps the seq and only moves the mark
  // forward; a failed POST puts the mark back to the store's own answer on the next read, never a lie on the chip.
  async function markScopeSeen(scope) {
    const rows = rowsFor(LIST.entries, scope);
    const newest = rows.reduce((n, row) => Math.max(n, Number(row.seq) || 0), 0);
    if (!newest || newest <= seenSeqFor(scope, LIST.marks)) return false;
    LIST.marks[scope.key] = { seq: newest, at: new Date().toISOString() };
    paintAll();
    try {
      const answer = await post("/api/deliverables/seen", scope.kind === BOARD ? { seq: newest } : { seq: newest, scope: scope.key });
      const body = await answer.json().catch(() => ({}));
      if (!answer.ok) throw new Error(String(body.error || `HTTP ${answer.status}`));
      if (body.scopes) mergeMarks(body.scopes);
      return true;
    } catch (e) {
      delete LIST.marks[scope.key];
      paintAll();
      say(`could not mark these seen: ${String((e && e.message) || e)}`);
      return false;
    }
  }

  function rowOf(seq) {
    return LIST.entries.find((row) => Number(row.seq) === Number(seq)) || null;
  }

  // The panel's Open: a row the store gave a URL opens a tab in the click (an await before window.open is a popup the
  // browser blocks); everything else is a file the browser cannot render and goes through the store's own route.
  async function openRow(seq) {
    const row = rowOf(seq);
    if (!row) return false;
    if (row.href) {
      const tab = root.open ? root.open(String(row.href), "_blank") : null;
      if (tab) {
        try {
          tab.opener = null;
        } catch {
          /* a cross-origin tab is already its own */
        }
        return true;
      }
    }
    try {
      const answer = await post("/api/deliverables/open", { seq: Number(seq) });
      const body = await answer.json().catch(() => ({}));
      if (!answer.ok) {
        say(`open deliverable ${seq}: ${body.error || `HTTP ${answer.status}`}`);
        return false;
      }
      if (body.url && root.open) root.open(String(body.url), "_blank");
      else if (body.open === "reused") {
        say(`already open ${Math.max(1, Math.round((Number(body.ageMs) || 0) / 1000))}s ago - not opened again, this click started nothing`);
      }
      return true;
    } catch (e) {
      say(`open deliverable ${seq}: ${String((e && e.message) || e)}`);
      return false;
    }
  }

  async function forgetRow(seq) {
    try {
      const answer = await post("/api/deliverables/forget", { seq: Number(seq) });
      const body = await answer.json().catch(() => ({}));
      if (!answer.ok) {
        say(`remove deliverable ${seq}: ${body.error || `HTTP ${answer.status}`}`);
        return false;
      }
      LIST.entries = LIST.entries.filter((row) => Number(row.seq) !== Number(seq));
      PENDING = null;
      // The header list and the card popups read the store, so this page's one read is what repaints them; the
      // panel repaints from the list above whether or not that read lands.
      if (typeof root.deliverFetch === "function") await root.deliverFetch({ quiet: true });
      paintAll();
      paintPanel();
      return true;
    } catch (e) {
      say(`remove deliverable ${seq}: ${String((e && e.message) || e)}`);
      return false;
    }
  }

  function onClick(event) {
    const target = event.target && event.target.closest ? event.target : null;
    if (!target) return;
    const chip = target.closest("[data-deliver-scope]");
    if (chip && !chip.disabled) {
      event.preventDefault();
      event.stopPropagation();
      toggleScope(chip);
      return;
    }
    if (!OPEN) return;
    const el = root.document && root.document.getElementById(PANEL_ID);
    if (!el || !el.contains(target)) return;
    if (target.closest("[data-scope-close]")) {
      event.preventDefault();
      closeScope();
      return;
    }
    const open = target.closest("[data-scope-open]");
    if (open) {
      event.preventDefault();
      void openRow(open.getAttribute("data-scope-open"));
      return;
    }
    const no = target.closest("[data-scope-forget-no]");
    if (no) {
      event.preventDefault();
      PENDING = null;
      paintPanel();
      return;
    }
    const yes = target.closest("[data-scope-forget-yes]");
    if (yes) {
      event.preventDefault();
      void forgetRow(yes.getAttribute("data-scope-forget-yes"));
      return;
    }
    const forget = target.closest("[data-scope-forget]");
    if (forget) {
      event.preventDefault();
      PENDING = Number(forget.getAttribute("data-scope-forget"));
      paintPanel();
    }
  }

  function onOutside(event) {
    if (!OPEN) return;
    const el = root.document && root.document.getElementById(PANEL_ID);
    const target = event.target;
    if (el && el.contains(target)) return;
    if (target && target.closest && target.closest("[data-deliver-scope]")) return; // the chip's own click toggles
    closeScope();
  }

  function onKey(event) {
    if (!event) return;
    if (event.key !== "Escape" || !OPEN) return;
    closeScope();
    // The rail's own Escape handler closes the whole assistant panel when the caret is inside it, so a press that
    // folded the list must not also shut the panel the list was in (the same rule waves-lane's reports list follows).
    event.stopImmediatePropagation?.();
    event.stopPropagation?.();
  }

  const CSS = [
    "#as-initiatives .wave-deliver { cursor: pointer; }",
    "#as-initiatives .wave-deliver.is-none { color: var(--tab-ink-3); border-style: dashed; }",
    "#as-initiatives .wave-deliver.is-new { border-color: var(--tab-accent); color: var(--tab-accent); box-shadow: 0 0 0 1px var(--tab-accent), 0 0 10px -2px var(--tab-accent); }",
    "#as-initiatives .wave-deliver[aria-expanded=\"true\"] { border-color: var(--tab-accent); }",
    ".btn-artifacts.has-new { box-shadow: 0 0 0 1px var(--tab-accent, #6aa6ff), 0 0 10px -2px var(--tab-accent, #6aa6ff); }",
    ".ds-pop { position: fixed; z-index: 90; width: 380px; max-width: calc(100vw - 16px); max-height: 60vh; display: flex; flex-direction: column; background: var(--tab-bg, #14161c); border: 1px solid var(--tab-line, #2b2f3a); border-radius: 8px; padding: 6px; box-shadow: 0 14px 40px rgba(0,0,0,0.45); }",
    ".ds-pop[hidden] { display: none; }",
    ".ds-head { display: flex; align-items: center; gap: 8px; padding: 2px 4px 6px; border-bottom: 1px solid var(--tab-line, #2b2f3a); }",
    ".ds-label { flex: 1 1 auto; min-width: 0; font-family: var(--tab-font-mono, monospace); font-size: 11px; color: var(--tab-ink-3, #98a0b3); overflow-wrap: anywhere; }",
    ".ds-close { flex: 0 0 auto; background: none; border: 0; color: var(--tab-ink-3, #98a0b3); cursor: pointer; font-size: 12px; }",
    ".ds-body { overflow: auto; padding: 4px 2px 2px; }",
    ".ds-pop .ap-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; padding: 4px; border-radius: 6px; }",
    ".ds-pop .ap-row:hover { background: var(--tab-raised, #1c1f27); }",
    ".ds-pop .ap-kind { flex: 0 0 auto; }",
    ".ds-pop .ds-main { flex: 1 1 16ch; min-width: 0; display: flex; flex-direction: column; gap: 1px; }",
    ".ds-pop .ds-title { text-align: left; background: none; border: 0; padding: 0; color: var(--tab-ink, #e6e9f2); cursor: pointer; font: inherit; overflow-wrap: anywhere; }",
    ".ds-pop .ds-title:hover { text-decoration: underline; }",
    ".ds-pop .ds-target { font-size: 10px; color: var(--tab-ink-3, #98a0b3); overflow-wrap: anywhere; }",
    ".ds-pop .ds-meta { font-size: 10px; color: var(--tab-ink-3, #98a0b3); }",
    ".ds-pop .ap-copy, .ds-pop .ap-del, .ds-pop .ap-del-no, .ds-pop .ap-del-yes { flex: 0 0 auto; font-size: 10px; cursor: pointer; }",
    ".ds-pop .ds-empty { padding: 8px 4px; font-size: 11px; color: var(--tab-ink-3, #98a0b3); overflow-wrap: anywhere; }",
    ".ds-pop .ds-empty code { font-family: var(--tab-font-mono, monospace); }",
    ".ds-pop .ds-confirm { gap: 6px; }",
    ".ds-pop .ap-confirm { flex: 1 1 100%; font-size: 11px; overflow-wrap: anywhere; }",
  ].join("\n");

  function install(options = {}) {
    const doc = options.document || root.document;
    if (!doc || !doc.body || typeof doc.addEventListener !== "function") return false;
    if (!doc.getElementById(STYLE_ID)) {
      const style = doc.createElement("style");
      style.id = STYLE_ID;
      style.textContent = CSS;
      doc.head.appendChild(style);
    }
    panelEl(doc);
    if (BOUND) return true;
    BOUND = true;
    doc.addEventListener("click", onClick);
    doc.addEventListener("mousedown", onOutside);
    doc.addEventListener("keydown", onKey);
    return true;
  }

  root.wtDeliverScopes = {
    BOARD,
    CHIP_LABEL,
    TASK_KEY_RE,
    taskKey,
    sessionScope,
    taskScope,
    waveScope,
    scopeOf,
    inScope,
    rowsFor,
    seenSeqFor,
    unseenFor,
    hasNew,
    chipTitle,
    chipHtml,
    rowHtml,
    rowsHtml,
    panelHead,
    panelHtml,
    setList,
    setMarks,
    mergeMarks,
    paintAll,
    paintPanel,
    openScope,
    closeScope,
    toggleScope,
    openRow,
    forgetRow,
    markScopeSeen,
    markScopeSeenText,
    panelScope,
    install,
    CSS,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
