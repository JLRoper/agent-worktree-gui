// public/initiative-prompts.js - THE PROMPT BUTTON IN AN INITIATIVE CARD'S HEAD, AND THE SHEET IT OPENS.
//
// WHAT IT IS FOR. An initiative is one piece of work with a handful of sentences a reader sends its assistants over
// and over: pick up where we left off, sweep the cards that lie, say what the rest costs. The card's head carries ONE
// `prompts` button beside the title and its four actions; one press opens the sheet of pre-written prompts the panel
// serves, and a press on one stokes the CHOSEN assistant's own composer and submits it down the path a typed message
// takes.
//
// WHY THE BUTTON IS ON THE CARD AND NOT ON A ROW (the reader's second design, row 1618). The Assistants fold lists
// only the assistants that have FILED a task on this initiative's trees, and it starts collapsed - so a per-row button
// was missing on a fresh initiative, which is exactly the card a reader wants to prompt first. The card's head is
// drawn open or folded, with or without assistants, so the button is always there; and WHO the prompt goes to is
// decided INSIDE the sheet, by a row of assistant chips above the list.
//
// THE TARGET IS CHOSEN BEFORE THE PRESS, AND SHOWN. The chips default to the assistant with the most OPEN cards on
// this initiative; when none of them has an open card, to the assistant that filed the most recent one; and to the
// first assistant in the roster when neither applies. The selected chip is `aria-pressed`, carries a visible mark and
// names itself in the sheet's own foot line, so the reader can see who a press would send to before pressing it - and
// picking another chip moves the target without closing the sheet.
//
// WHERE THE WORDS COME FROM. The prompts are data: docs/initiative-prompts.json, read through
// GET /api/initiative-prompts (routes/initiative-prompts.js) once per page, so a prompt is edited without a rebuild
// and the list grows without touching the card. Each entry is `{id, label, group, template}` and a template may use
// exactly five placeholders: {initiative} (the card's title), {initiativeId}, {waves} (its wave count), {openCards}
// (how many of its cards are still open) and {stamp} (the moment of the press, ISO 8601 UTC). No template carries a
// wave title, a project name or a row id: a prompt is filled from the LIVE record at press time, so a literal in the
// file would be stale the moment it was written.
//
// THE FILL IS THE CARD'S OWN, AT PRESS TIME. Every value comes from the initiative record the pressed button sat
// under, read again when the prompt is pressed (`init` is handed in as a getter), so two cards produce two different
// messages, a prompt can only ever name the initiative whose button was pressed, and a number that moved since the
// sheet opened is the number the assistant is told.
//
// THE PRESS TAKES THE COMPOSER'S OWN DECISION (the reader's correction on row 1618). A message typed into a busy
// thread is QUEUED behind the live turn; typed into an idle one it starts a run. This press asks the same question the
// card's own reply block answers - is a Queue reply button drawn beside that box - and branches on it:
//
//   queued  -> the toast offers Undo, and Undo takes that ONE entry out of the queue with the queue's own removal
//              (cancelQueuedReply). There is no second queue and no second removal here.
//   sent    -> a run has started and nothing can unsend it, so the toast says exactly that and draws NO Undo.
//
// A MALFORMED OR UNFILLABLE TEMPLATE IS REFUSED OUT LOUD, NEVER HALF-FILLED. An unknown placeholder, an unclosed
// brace, a template with no placeholder at all, or a card with no value for a placeholder it names, throws with the
// sentence that names it; the toast carries that sentence and nothing is written into a box. The served file has an
// `ok`/`problems` reading per entry for the same reason (routes/initiative-prompts.js), and this module re-checks at
// fill time, because the gate that matters is the one between a press and a composer.
//
// IT IS A CLASSIC PAGE SCRIPT, published as globalThis.wtInitiativePrompts and loaded before public/assistant.js,
// which draws the button and hands this module the panel's own box lookup and send path. It writes ONE thing at load -
// its own <style> element, because the card head's button is drawn before any press and must wear its 22px box from
// the first paint - and no other DOM until a sheet or a toast is asked for, so test/initiative-prompts.test.js can
// import it under node and drive every rule without a page.
(function (root) {
  "use strict";

  /** Exactly the names a template may use; the route serves the same list. */
  const PLACEHOLDERS = ["initiative", "initiativeId", "waves", "openCards", "stamp"];
  /** The served door, and the same bytes under the static docs root (a panel whose route is not mounted yet). */
  const ROUTE = "/api/initiative-prompts";
  const DATA_URL = "/docs/initiative-prompts.json";
  /** The five states a card can be in, and the four that are still open. */
  const OPEN_STATES = ["queued", "running", "ready", "parked"];
  const STATE_KEYS = ["queued", "running", "ready", "parked", "done"];
  /** How long a toast stays: longer when it carries an Undo the reader may still want. */
  const TOAST_MS = 12_000;
  const TOAST_UNDO_MS = 20_000;

  function fail(message) {
    const err = new Error(message);
    err.code = "initiative-prompts";
    return err;
  }

  const str = (v) => String(v == null ? "" : v).trim();

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  // ---- what the card says ---------------------------------------------------------------------------------------
  // {initiative} is the title the card draws, {initiativeId} is its id, {waves} is how many waves the read carries,
  // {openCards} is how many of its cards are in a state that is not done, and {stamp} is the press's own moment.
  // `counts` is the same arithmetic the card's four chips are drawn from, summed across its assistants, so the number
  // in a message is the number on the card the button sat under. A card that carries no wave list is honestly NaN:
  // the fill refuses rather than inventing a zero.
  function initiativeValues(init, { at = new Date() } = {}) {
    const waves = Array.isArray(init?.waves) ? init.waves.length : init?.waveCount == null ? NaN : Number(init.waveCount);
    const counts = { queued: 0, running: 0, ready: 0, parked: 0, done: 0 };
    for (const a of Array.isArray(init?.assistants) ? init.assistants : []) {
      const c = a && a.counts && typeof a.counts === "object" ? a.counts : {};
      for (const k of STATE_KEYS) counts[k] += Math.max(0, Math.floor(Number(c[k]) || 0));
    }
    const openCards = OPEN_STATES.reduce((n, k) => n + counts[k], 0);
    const when = at instanceof Date && Number.isFinite(at.getTime()) ? at : new Date(at);
    const stamp = Number.isFinite(when.getTime()) ? when.toISOString() : "";
    return { initiative: str(init?.title), initiativeId: str(init?.id), waves, openCards, stamp, counts };
  }

  // ---- the fill -------------------------------------------------------------------------------------------------
  /** What is wrong with one template AS DATA: an unknown token, an unclosed brace, or no token at all. */
  function templateProblems(template) {
    const raw = typeof template === "string" ? template : "";
    if (!raw.trim()) return ["no template"];
    const out = [];
    const used = [];
    raw.replace(/\{([^{}]*)\}/g, (_whole, nameRaw) => {
      used.push(str(nameRaw));
      return "";
    });
    for (const name of used) {
      if (!PLACEHOLDERS.includes(name)) out.push(`names {${name}}, which is not a placeholder this panel fills`);
    }
    const rest = raw.replace(/\{([^{}]*)\}/g, "");
    if (rest.includes("{") || rest.includes("}")) out.push("carries a brace that does not close a placeholder");
    if (!used.length) out.push("carries no placeholder, so the message could name no initiative");
    return out;
  }

  /**
   * The one place a template becomes a message. Three refusals, all loud, all before anything reaches a box: a token
   * that is not one of the five, a token this card has no value for, and a template that names none at all (a message
   * that could not name the initiative it was pressed on). A brace that survives the replacements is the same refusal
   * as an unknown token, so a half-typed placeholder cannot slip through as text.
   */
  function fillTemplate(template, values) {
    const raw = typeof template === "string" ? template : "";
    if (!raw.trim()) throw fail("the template is empty");
    const used = new Set();
    const out = raw.replace(/\{([^{}]*)\}/g, (_whole, nameRaw) => {
      const name = str(nameRaw);
      if (!PLACEHOLDERS.includes(name)) {
        throw fail(`the template names {${name}}, which is not a placeholder this panel fills (${PLACEHOLDERS.map((p) => `{${p}}`).join(", ")})`);
      }
      used.add(name);
      const value = values ? values[name] : undefined;
      const missing =
        value === undefined ||
        value === null ||
        (typeof value === "string" && !value.trim()) ||
        (typeof value === "number" && !Number.isFinite(value));
      if (missing) throw fail(`the template needs {${name}} and this card has no value for it`);
      return String(value);
    });
    if (out.includes("{") || out.includes("}")) {
      throw fail(`the template carries a brace this panel cannot fill - a template may use only ${PLACEHOLDERS.map((p) => `{${p}}`).join(", ")}`);
    }
    if (!used.size) throw fail("the template carries no placeholder, so the message could name no initiative");
    return out;
  }

  /** The message one prompt becomes for one card, at the moment of the press. Throws, never half-filled. */
  function textFor(init, entry, options = {}) {
    return fillTemplate(entry ? entry.template : "", initiativeValues(init, options));
  }

  // ---- who a press goes to --------------------------------------------------------------------------------------
  /** How many of one assistant's cards on this initiative are still open. */
  function openCardsOf(assistantRow) {
    const c = assistantRow && assistantRow.counts && typeof assistantRow.counts === "object" ? assistantRow.counts : {};
    return OPEN_STATES.reduce((n, k) => n + Math.max(0, Math.floor(Number(c[k]) || 0)), 0);
  }

  /**
   * The chip a sheet opens on: the assistant with the most open cards on this initiative; when none has an open card,
   * the one that filed the most recent card; when neither applies (a fresh initiative), the first assistant in the
   * roster. That is the reader's own order, and it is why a fresh card - no assistants, no fold to open - still has a
   * target the moment the sheet is drawn.
   */
  function defaultTarget(init, roster) {
    const list = (Array.isArray(roster) ? roster : []).filter((a) => a && str(a.id));
    const mine = (Array.isArray(init?.assistants) ? init.assistants : []).filter((a) => a && str(a.id));
    if (!mine.length) return str(list[0]?.id || "");
    let most = null;
    for (const a of mine) {
      const open = openCardsOf(a);
      if (!most || open > most.open) most = { id: str(a.id), open };
    }
    if (most && most.open > 0) return most.id;
    let recent = null;
    for (const a of mine) {
      const at = Date.parse(str(a.lastAt));
      if (Number.isFinite(at) && (!recent || at > recent.at)) recent = { id: str(a.id), at };
    }
    if (recent) return recent.id;
    return str(list[0]?.id || mine[0].id);
  }

  /** The roster row a target id names, or a stand-in built from the initiative's own assistant entry. */
  function targetRow(target, init, roster) {
    const id = str(target);
    const found = (Array.isArray(roster) ? roster : []).find((a) => a && str(a.id) === id) || null;
    if (found) return found;
    const row = (Array.isArray(init?.assistants) ? init.assistants : []).find((a) => a && str(a.id) === id) || null;
    return row;
  }

  // ---- the served list ------------------------------------------------------------------------------------------
  let loaded = null;

  /** Forget the read (the next sheet asks again), used after a panel restart and by the tests. */
  function reset() {
    loaded = null;
  }

  function transport(overrides = {}) {
    if (typeof overrides.fetch === "function") return overrides.fetch;
    if (typeof root.apiFetch === "function") return root.apiFetch;
    if (typeof root.fetch === "function") return root.fetch;
    return null;
  }

  async function readJson(fetchImpl, url) {
    const r = await fetchImpl(url);
    const body = r && typeof r.json === "function" ? await r.json().catch(() => ({})) : {};
    if (!r || !r.ok) {
      const why = body && body.error ? ` - ${body.error}` : "";
      throw fail(`${url} answered HTTP ${r ? r.status : "nothing"}${why}`);
    }
    return body;
  }

  // One answer, whatever door it came through: the entries as the sheet draws them, the file's own problems, and the
  // door's name. An entry the route flagged keeps its sentence, and an entry this module can see is unfillable is
  // flagged here too - the static docs door answers the raw file with no per-entry reading at all, and a sheet that
  // lost the marks on that door would press a broken prompt.
  function normalise(doc) {
    const list = Array.isArray(doc) ? doc : Array.isArray(doc?.prompts) ? doc.prompts : [];
    const problems = Array.isArray(doc?.problems) ? doc.problems.map(String) : [];
    const prompts = list.map((raw) => {
      const own = [];
      if (!str(raw?.id)) own.push("no id");
      if (!str(raw?.label)) own.push("no label");
      if (!str(raw?.group)) own.push("no group");
      for (const why of templateProblems(raw?.template)) if (!own.includes(why)) own.push(why);
      const served = Array.isArray(raw?.problems) ? raw.problems.map(String) : [];
      for (const why of served) if (!own.includes(why)) own.push(why);
      return {
        id: str(raw?.id),
        label: str(raw?.label),
        group: str(raw?.group),
        template: typeof raw?.template === "string" ? raw.template : "",
        ok: raw?.ok !== false && own.length === 0,
        problems: own,
      };
    });
    return { ok: true, file: str(doc?.file), mtime: str(doc?.mtime), about: str(doc?.about), prompts, problems, count: prompts.length };
  }

  /**
   * The prompts, read ONCE per page: the route first, then the served data file (the same bytes under docs/) if the
   * route is not there. A failure clears the memo so the next press asks again rather than caching a dead read.
   */
  function loadPrompts(overrides = {}) {
    if (loaded) return loaded;
    const fetchImpl = transport(overrides);
    loaded = (async () => {
      if (!fetchImpl) throw fail("this page has no fetch to read the prompts with");
      try {
        return normalise(await readJson(fetchImpl, ROUTE));
      } catch (routeErr) {
        try {
          const d = normalise(await readJson(fetchImpl, DATA_URL));
          return { ...d, via: DATA_URL, routeError: String((routeErr && routeErr.message) || routeErr) };
        } catch (fileErr) {
          throw fail(`the prompts could not be read: ${(routeErr && routeErr.message) || routeErr}; and ${DATA_URL} answered ${(fileErr && fileErr.message) || fileErr}`);
        }
      }
    })();
    loaded = loaded.catch((err) => {
      loaded = null;
      throw err;
    });
    return loaded;
  }

  /** Entries grouped for the sheet, groups in first-seen order and entries in file order. */
  function groupPrompts(prompts) {
    const groups = [];
    for (const p of Array.isArray(prompts) ? prompts : []) {
      const name = str(p && p.group) || "Prompts";
      let group = groups.find((g) => g.name === name);
      if (!group) groups.push((group = { name, prompts: [] }));
      group.prompts.push(p);
    }
    return groups;
  }

  // ---- the press ------------------------------------------------------------------------------------------------
  // `io` is the panel's own send path for ONE assistant, handed in by public/assistant.js so this module never guesses
  // at a box or a route: box() -> the composer to fill, fill(text, box), offersQueue(box) -> is a Queue reply button
  // drawn beside it, queued() -> the thread's held entries, queue(box) -> the Queue reply press, send(box) -> the Send
  // reply press, undo(at) -> the queue's own removal. The result's `mode` is what the toast says:
  //
  //   queued   the message is held behind the live turn; `at` names the entry Undo would remove
  //   sent     a run has started and cannot be unsent
  //   refused  nothing was written or sent, and `why` says why
  async function press({ init, entry, io, at } = {}) {
    const who = str(io && io.who) || "the assistant";
    let text = "";
    try {
      text = textFor(init, entry, at == null ? {} : { at });
    } catch (err) {
      return { mode: "refused", why: String((err && err.message) || err), text: "" };
    }
    let box = null;
    try {
      box = io && typeof io.box === "function" ? io.box() : null;
    } catch {
      box = null;
    }
    if (!box) return { mode: "refused", why: `${who} has no composer on screen, so nothing was queued or sent`, text };
    try {
      if (typeof io.fill === "function") io.fill(text, box);
    } catch (err) {
      return { mode: "refused", why: `the composer refused the words: ${(err && err.message) || err}`, text };
    }
    let holds = false;
    try {
      holds = Boolean(io && typeof io.offersQueue === "function" && io.offersQueue(box));
    } catch {
      holds = false;
    }
    if (holds) {
      const before = new Set((typeof io.queued === "function" ? io.queued() || [] : []).map((e) => e && e.at));
      let ok = false;
      try {
        ok = Boolean(await io.queue(box));
      } catch (err) {
        return { mode: "refused", why: `the queue refused it: ${(err && err.message) || err}`, text };
      }
      if (!ok) return { mode: "refused", why: "the queue did not take the message, so nothing was queued", text };
      const added = (typeof io.queued === "function" ? io.queued() || [] : []).find((e) => e && !before.has(e.at) && String(e.text) === text);
      if (!added || added.at == null) {
        return { mode: "refused", why: "the queue answered without an entry, so Undo could not name what it would remove", text };
      }
      return { mode: "queued", text, at: added.at };
    }
    let sent = false;
    try {
      sent = Boolean(await io.send(box));
    } catch (err) {
      return { mode: "refused", why: `${who} did not take the message: ${(err && err.message) || err}`, text };
    }
    if (!sent) return { mode: "refused", why: `${who} did not take the message, so nothing was sent`, text };
    return { mode: "sent", text };
  }

  async function runUndo(io, at) {
    if (!io || typeof io.undo !== "function" || at == null) return "";
    try {
      return str(await io.undo(at));
    } catch {
      return "";
    }
  }

  /** What the toast says for one press's result, and whether it may offer Undo. */
  function toastFor(result) {
    if (!result) return { text: "the prompt did nothing - nothing was queued or sent", undo: false, tone: "bad" };
    if (result.mode === "queued") return { text: "queued behind the live turn - Undo takes it out of the queue", undo: true, tone: "queued" };
    if (result.mode === "sent") return { text: "sent - a run has started", undo: false, tone: "sent" };
    return { text: `not sent: ${str(result.why) || "no reason was given"}`, undo: false, tone: "bad" };
  }

  const UNDONE = {
    cancelled: "the queued prompt is taken back - it will not be sent",
    sent: "that one had already gone - a run has started, so it cannot be unsent",
    gone: "that prompt was no longer on the queue",
  };

  // ---- the sheet, the sheet's chips and the toast ---------------------------------------------------------------
  // Every rule below is scoped to the two ids this module owns, and the sheet is injected once: this row's file list
  // holds no stylesheet, and a popup is the one surface whose look cannot live in a tag index.html already carries.
  // The colours are the panel's own variables, so Settings > Panel contrast moves this surface with the rest.
  const STYLE_ID = "wt-initiative-prompts-style";
  const CSS = `
/* THE BUTTON ITSELF. It lives in the card head's own action group (#as-initiatives .init-acts), beside the four
   symbols the wave rows lend that group - and it is the FIFTH OF THEM, not a word-shaped stranger in the row: one memo
   emoji on the wave row's own 22px box, the same width, the same height and the same centred picture as the pencil, the
   two carets and the archive glyph, with the same hover and active colours (queue row 1756). A word face made it the
   widest control in a row of pictures and it took the title's width to say what the aria-label already says. The 22px
   is written here rather than borrowed from .init-mini because this button is NOT an .init-mini: it opens a dialog and
   writes nothing, so it carries no disabled face and none of the form-button rules.
   THE EMOJI FONTS COME FIRST for the reason public/base.css names: an interface stack has no emoji of its own, and
   Chromium's fallback otherwise draws a small grey monochrome mark instead of the coloured memo. The row family's
   tokens are the pane's own (--tab-* on #as-initiatives), so Settings > Panel contrast and the pane's density move
   this button with every other control on the card. */
#as-initiatives .init-acts .init-prompt {
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;
  width: 22px; min-width: 22px; height: 22px; min-height: var(--tab-control, 30px); padding: 0; margin: 0;
  border: 1px solid var(--tab-line, #232a36); border-radius: var(--tab-r2, 8px);
  background: transparent; color: var(--tab-ink-2, #aeb8c6);
  font-family: "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", var(--tab-font-ui, var(--ui, system-ui, sans-serif));
  font-size: 13px; line-height: 1; white-space: nowrap; cursor: pointer;
}
#as-initiatives .init-acts .init-prompt:hover { background: var(--tab-raised, #1c2330); border-color: var(--tab-line-strong, #35404f); color: var(--tab-ink, #e9edf4); }
#as-initiatives .init-acts .init-prompt:active { transform: none; background: var(--tab-sunken, #10151c); color: var(--tab-ink, #e9edf4); }
#wt-ip-pop {
  position: fixed; z-index: 80; width: min(460px, calc(100vw - 16px)); max-height: min(74vh, 660px);
  display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid var(--line, #262c37); border-radius: 8px;
  background: var(--panel-2, #1b2029); color: var(--text, #e6e9ef);
  box-shadow: 0 18px 40px rgba(0, 0, 0, .55);
  font: 12.5px/1.4 var(--ui, system-ui, sans-serif);
}
#wt-ip-pop .ip-head { display: flex; align-items: baseline; gap: 8px; padding: 9px 10px 7px; border-bottom: 1px solid var(--line, #262c37); }
#wt-ip-pop .ip-head b { font-size: 12.5px; font-weight: 600; }
#wt-ip-pop .ip-head .ip-sub { flex: 1 1 auto; min-width: 0; color: var(--dimmer, #8a94a6); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#wt-ip-pop .ip-x { flex: 0 0 auto; border: 0; background: transparent; color: var(--dim, #9aa4b2); font-size: 15px; line-height: 1; cursor: pointer; padding: 2px 4px; border-radius: 4px; }
#wt-ip-pop .ip-x:hover { background: var(--hover, #1a2029); color: var(--text, #e6e9ef); }
#wt-ip-pop .ip-targets { display: flex; flex-wrap: wrap; gap: 5px; padding: 7px 10px; border-bottom: 1px solid var(--line, #262c37); }
#wt-ip-pop .ip-targets-label { flex: 0 0 100%; color: var(--dimmer, #8a94a6); font-size: 10.5px; letter-spacing: .04em; text-transform: uppercase; }
#wt-ip-pop .ip-chip {
  border: 1px solid var(--line, #262c37); border-radius: 999px; background: transparent;
  color: var(--dim, #9aa4b2); font: inherit; font-size: 11.5px; padding: 2px 9px; cursor: pointer;
}
#wt-ip-pop .ip-chip:hover { background: var(--hover, #1a2029); color: var(--text, #e6e9ef); }
#wt-ip-pop .ip-chip[aria-pressed="true"] { border-color: var(--blue, #4a90d9); background: var(--blue-bg, #141f2c); color: var(--text, #e6e9ef); font-weight: 600; }
#wt-ip-pop .ip-chip[aria-pressed="true"]::before { content: "\\2713\\00a0"; color: var(--blue, #4a90d9); }
#wt-ip-pop .ip-body { overflow-y: auto; padding: 6px 6px 8px; }
#wt-ip-pop .ip-group-name { display: block; padding: 6px 6px 2px; color: var(--dimmer, #8a94a6); font-size: 10.5px; letter-spacing: .04em; text-transform: uppercase; }
#wt-ip-pop .ip-pick {
  display: block; width: 100%; text-align: left; padding: 6px 8px; margin: 1px 0;
  border: 1px solid transparent; border-radius: 6px; background: transparent;
  color: var(--text, #e6e9ef); font: inherit; cursor: pointer;
}
#wt-ip-pop .ip-pick:hover, #wt-ip-pop .ip-pick:focus-visible { background: var(--hover, #1a2029); border-color: var(--line, #262c37); outline: none; }
#wt-ip-pop .ip-pick[disabled] { opacity: .6; cursor: progress; }
#wt-ip-pop .ip-label { display: block; font-weight: 600; }
#wt-ip-pop .ip-line { display: block; color: var(--dim, #9aa4b2); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#wt-ip-pop .ip-pick.is-broken .ip-label { color: var(--red, #e5534b); }
#wt-ip-pop .ip-bad { display: block; color: var(--red, #e5534b); font-size: 11px; white-space: normal; }
#wt-ip-pop .ip-foot { padding: 7px 10px 9px; border-top: 1px solid var(--line, #262c37); color: var(--dimmer, #8a94a6); font-size: 11px; }
#wt-ip-toast {
  position: fixed; z-index: 81; left: 50%; bottom: 22px; transform: translateX(-50%);
  display: flex; align-items: center; gap: 10px; max-width: min(640px, calc(100vw - 24px));
  padding: 8px 10px 8px 12px; border: 1px solid var(--line, #262c37); border-radius: 8px;
  background: var(--panel-2, #1b2029); color: var(--text, #e6e9ef);
  box-shadow: 0 14px 32px rgba(0, 0, 0, .5); font: 12.5px/1.4 var(--ui, system-ui, sans-serif);
}
#wt-ip-toast.queued { border-color: var(--amber, #d29922); }
#wt-ip-toast.sent { border-color: var(--green, #2ea043); }
#wt-ip-toast.bad { border-color: var(--red, #e5534b); }
#wt-ip-toast .ip-toast-text { min-width: 0; }
#wt-ip-toast .ip-undo { border: 1px solid var(--line, #262c37); border-radius: 5px; background: var(--hover, #1a2029); color: var(--text, #e6e9ef); font: inherit; padding: 2px 9px; cursor: pointer; }
#wt-ip-toast .ip-undo:hover { border-color: var(--amber, #d29922); }
#wt-ip-toast .ip-toast-x { border: 0; background: transparent; color: var(--dim, #9aa4b2); cursor: pointer; font-size: 14px; line-height: 1; padding: 2px 4px; }
`;

  function ensureStyle(doc) {
    if (!doc || !doc.head || doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    doc.head.appendChild(style);
  }

  function oneLine(value, max = 150) {
    const text = String(value == null ? "" : value).replace(/\s+/g, " ").trim();
    return text.length > max ? `${text.slice(0, max - 3)}...` : text;
  }

  /**
   * The chips: every assistant the panel holds, in the roster's order, with the target marked by `aria-pressed`, a
   * leading check AND the foot line - the reader can see who a press would send to before pressing anything. The count
   * beside a name is that assistant's OPEN cards on THIS initiative, which is also why the default is the one it is.
   */
  function targetChipsHtml({ roster = [], init = null, selected = "" } = {}) {
    const list = (Array.isArray(roster) ? roster : []).filter((a) => a && str(a.id));
    if (!list.length) return `<div class="ip-targets"><span class="ip-targets-label">send to</span><span class="ip-bad">no assistant is on this panel yet, so there is no one to send to</span></div>`;
    const rows = Array.isArray(init?.assistants) ? init.assistants : [];
    const chips = list.map((a) => {
      const id = str(a.id);
      const mine = rows.find((r) => r && str(r.id) === id) || null;
      const open = openCardsOf(mine);
      const on = id === str(selected);
      const name = str(a.name || id);
      const title = on
        ? `${name} is the target - a press sends this prompt to its own thread`
        : `send this prompt to ${name}${open ? ` - ${open} open card${open === 1 ? "" : "s"} on this initiative` : ""}`;
      return `<button type="button" class="ip-chip" data-ip-target="${escapeHtml(id)}" aria-pressed="${on ? "true" : "false"}" title="${escapeHtml(title)}">${escapeHtml(name)}${open ? ` <span class="ip-open">${open} open</span>` : ""}</button>`;
    });
    return `<div class="ip-targets" role="group" aria-label="which assistant this prompt is sent to"><span class="ip-targets-label">send to</span>${chips.join("")}</div>`;
  }

  /**
   * The sheet's markup. `broken` entries are drawn with their sentence rather than dropped, so a typo in the file is
   * visible in the list the reader is pressing at - and the press refuses them with the same words.
   */
  function popupHtml(doc, { initiative = "", roster = [], selected = "", init = null } = {}) {
    const prompts = Array.isArray(doc && doc.prompts) ? doc.prompts : [];
    const groups = groupPrompts(prompts);
    const name = str(initiative) || "this initiative";
    const target = targetRow(selected, init, roster);
    const who = str(target && (target.name || target.id));
    const head =
      `<div class="ip-head"><b>prompts</b>` +
      `<span class="ip-sub" title="${escapeHtml(name)}">${prompts.length} on ${escapeHtml(name)}</span>` +
      `<button type="button" class="ip-x" data-ip-close aria-label="close the prompts">x</button></div>`;
    const chips = targetChipsHtml({ roster, init, selected });
    const body = groups.length
      ? groups
          .map(
            (group) =>
              `<div class="ip-group" role="group" aria-label="${escapeHtml(group.name)}"><span class="ip-group-name">${escapeHtml(group.name)}</span>${group.prompts
                .map((p) => {
                  const bad = p.ok === false || (Array.isArray(p.problems) && p.problems.length);
                  const why = Array.isArray(p.problems) && p.problems.length ? p.problems.join("; ") : "";
                  return (
                    `<button type="button" class="ip-pick${bad ? " is-broken" : ""}" data-ip-pick="${escapeHtml(p.id)}"` +
                    ` title="${escapeHtml(bad ? `refused: ${why}` : oneLine(p.template, 600))}">` +
                    `<span class="ip-label">${escapeHtml(p.label || p.id || "an entry with no label")}</span>` +
                    `<span class="ip-line">${escapeHtml(bad ? `refused: ${why}` : oneLine(p.template))}</span></button>`
                  );
                })
                .join("")}</div>`,
          )
          .join("")
      : `<div class="ip-bad">this file carries no prompts - ${escapeHtml(str(doc && doc.error) || `add one to ${DATA_URL}`)}</div>`;
    const problems = Array.isArray(doc && doc.problems) ? doc.problems : [];
    const foot = problems.length
      ? `<div class="ip-foot">the file has ${problems.length} problem${problems.length === 1 ? "" : "s"}, and a prompt it breaks is refused on the press: ${escapeHtml(oneLine(problems.join(" | "), 400))}</div>`
      : who
        ? `<div class="ip-foot" data-ip-target-note>A press fills <b>${escapeHtml(who)}</b>'s own box and submits it as a typed message - it queues behind a live turn, and starts one when that thread is idle.</div>`
        : `<div class="ip-foot" data-ip-target-note>A prompt needs an assistant to send to, and this panel holds none yet.</div>`;
    return `<section id="wt-ip-pop" role="dialog" aria-label="${escapeHtml(`pre-written prompts for ${name}`)}" data-ip-selected="${escapeHtml(str(selected))}">${head}${chips}<div class="ip-body">${body}</div>${foot}</section>`;
  }

  function place(anchorEl, pop, win) {
    if (!anchorEl || !pop || !win) return;
    const r = anchorEl.getBoundingClientRect();
    const box = pop.getBoundingClientRect();
    const gap = 6;
    const margin = 8;
    const maxLeft = Math.max(margin, win.innerWidth - box.width - margin);
    const left = Math.min(Math.max(margin, r.left), maxLeft);
    let top = r.bottom + gap;
    if (top + box.height > win.innerHeight - margin) {
      const above = r.top - gap - box.height;
      top = above >= margin ? above : Math.max(margin, win.innerHeight - box.height - margin);
    }
    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
  }

  let activeAnchor = null;

  function outsideHandler(event) {
    const doc = root.document;
    const pop = doc && doc.getElementById ? doc.getElementById("wt-ip-pop") : null;
    if (!pop) return;
    const target = event && event.target;
    if (pop.contains(target)) return;
    if (activeAnchor && activeAnchor.contains && activeAnchor.contains(target)) return;
    closePopup();
  }

  function escapeHandler(event) {
    if (!event || event.key !== "Escape") return;
    const anchor = activeAnchor;
    closePopup();
    if (anchor && typeof anchor.focus === "function") anchor.focus({ preventScroll: true });
  }

  function closePopup() {
    const doc = root.document;
    const pop = doc && doc.getElementById ? doc.getElementById("wt-ip-pop") : null;
    if (pop && pop.parentNode) pop.parentNode.removeChild(pop);
    if (doc && doc.removeEventListener) {
      doc.removeEventListener("pointerdown", outsideHandler, true);
      doc.removeEventListener("keydown", escapeHandler, true);
    }
  }

  /**
   * Open the sheet beside `anchor` and press one of its prompts. `init` is a FUNCTION (or a record) so the fill reads
   * the card as it stands at the press, not as it stood when the sheet opened; `ioFor(assistantId)` builds the panel's
   * send path for the chip that is selected; `roster` is every assistant the panel holds. Returns a handle with
   * `close`, `sheet` (the read) and `selected` (a getter for the current target).
   */
  function openPromptPopup({ anchor = null, init = null, roster = [], ioFor = null, fetchImpl = null, onRefused = null } = {}) {
    const doc = root.document;
    if (!doc || !doc.body) return { close: closePopup, sheet: Promise.reject(fail("this page has no document")), selected: () => "" };
    closePopup();
    ensureStyle(doc);
    activeAnchor = anchor;
    const cardOf = () => (typeof init === "function" ? init() : init);
    const list = (Array.isArray(roster) ? roster : []).filter((a) => a && str(a.id));
    let selected = defaultTarget(cardOf(), list);

    const shell = doc.createElement("div");
    shell.innerHTML = `<section id="wt-ip-pop" role="dialog" aria-label="pre-written prompts"><div class="ip-head"><b>prompts</b><span class="ip-sub">reading the served prompts...</span><button type="button" class="ip-x" data-ip-close aria-label="close the prompts">x</button></div></section>`;
    doc.body.appendChild(shell.firstElementChild);
    place(anchor, doc.getElementById("wt-ip-pop"), root);

    let sheetError = "";

    function draw(loadedDoc) {
      const live = doc.getElementById("wt-ip-pop");
      if (!live) return null;
      const next = doc.createElement("div");
      next.innerHTML = popupHtml(loadedDoc || { prompts: [], problems: [] }, {
        initiative: str(cardOf()?.title),
        roster: list,
        selected,
        init: cardOf(),
      });
      live.replaceWith(next.firstElementChild);
      const placed = doc.getElementById("wt-ip-pop");
      place(anchor, placed, root);
      bind(placed);
      return placed;
    }

    const sheet = loadPrompts(fetchImpl ? { fetch: fetchImpl } : {})
      .then((loadedDoc) => {
        draw(loadedDoc);
        return loadedDoc;
      })
      .catch((err) => {
        const why = String((err && err.message) || err);
        sheetError = why;
        const live = doc.getElementById("wt-ip-pop");
        if (live) {
          live.outerHTML = `<section id="wt-ip-pop" role="dialog" aria-label="pre-written prompts"><div class="ip-head"><b>prompts</b><span class="ip-sub">nothing could be read</span><button type="button" class="ip-x" data-ip-close aria-label="close the prompts">x</button></div><div class="ip-body"><div class="ip-bad">${escapeHtml(why)}</div></div></section>`;
          place(anchor, doc.getElementById("wt-ip-pop"), root);
          bind(doc.getElementById("wt-ip-pop"));
        }
        if (typeof onRefused === "function") onRefused(why);
        return null;
      });

    function bind(host) {
      if (!host) return;
      for (const el of host.querySelectorAll("[data-ip-close]")) el.addEventListener("click", () => closePopup());
      for (const el of host.querySelectorAll("[data-ip-target]")) {
        el.addEventListener("click", () => {
          const id = str(el.dataset.ipTarget);
          if (!id || id === selected) return;
          selected = id;
          // Redrawn from the part already held: no second read, and the list keeps its scroll position because only
          // the chips and the foot change their words.
          for (const chip of host.querySelectorAll("[data-ip-target]")) {
            const on = str(chip.dataset.ipTarget) === selected;
            chip.setAttribute("aria-pressed", on ? "true" : "false");
            chip.title = on ? `${str(chip.textContent || "").trim()} is the target - a press sends this prompt to its own thread` : "send this prompt to this assistant";
          }
          host.dataset.ipSelected = selected;
          const note = host.querySelector("[data-ip-target-note]");
          const row = targetRow(selected, cardOf(), list);
          if (note && row) {
            note.innerHTML = `A press fills <b>${escapeHtml(str(row.name || row.id))}</b>'s own box and submits it as a typed message - it queues behind a live turn, and starts one when that thread is idle.`;
          }
        });
      }
      for (const el of host.querySelectorAll("[data-ip-pick]")) {
        el.addEventListener("click", () => {
          if (el.disabled) return;
          el.disabled = true;
          void pressPicked(el.dataset.ipPick || "");
        });
      }
    }

    async function pressPicked(id) {
      let entry = null;
      try {
        const loadedDoc = await sheet;
        entry = loadedDoc ? (loadedDoc.prompts || []).find((p) => p.id === id) || null : null;
      } catch {
        entry = null;
      }
      if (!entry) {
        announce({ mode: "refused", why: sheetError ? `the prompts could not be read: ${sheetError}` : `no prompt in the served file answers "${id}" any more` });
        closePopup();
        return;
      }
      if (entry.ok === false) {
        const why = Array.isArray(entry.problems) && entry.problems.length ? entry.problems.join("; ") : "the entry is malformed";
        announce({ mode: "refused", why: `${entry.id || "that prompt"} was refused: ${why}` });
        if (typeof onRefused === "function") onRefused(`${entry.id || "that prompt"} was refused: ${why}`);
        closePopup();
        return;
      }
      const target = str(selected);
      const io = typeof ioFor === "function" ? ioFor(target, targetRow(target, cardOf(), list)) : null;
      if (!io) {
        announce({ mode: "refused", why: `there is no assistant to send that prompt to${target ? ` (${target})` : ""}`, text: "" });
        if (typeof onRefused === "function") onRefused(`no send path for ${target || "this initiative"}`);
        closePopup();
        return;
      }
      const result = await press({ init: cardOf(), entry, io });
      if (result.mode === "refused" && typeof onRefused === "function") onRefused(result.why);
      announce(result, io);
      closePopup();
    }

    doc.addEventListener("pointerdown", outsideHandler, true);
    doc.addEventListener("keydown", escapeHandler, true);
    return { close: closePopup, sheet, selected: () => selected, targetRow: () => targetRow(selected, cardOf(), list) };
  }

  // ---- the toast ------------------------------------------------------------------------------------------------
  let toastTimer = 0;

  function hideToast() {
    const doc = root.document;
    const el = doc && doc.getElementById ? doc.getElementById("wt-ip-toast") : null;
    if (el && el.parentNode) el.parentNode.removeChild(el);
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = 0;
    }
  }

  /**
   * One toast at a time, replaced by the next press's answer. `undo` is a function (the press's entry removal); a
   * toast with no undo draws NO undo control at all, which is the honest face of a message a run already carries.
   */
  function toast(message, { undo = null, tone = "" } = {}) {
    const doc = root.document;
    if (!doc || !doc.body) return null;
    ensureStyle(doc);
    hideToast();
    const el = doc.createElement("div");
    el.id = "wt-ip-toast";
    el.className = `ip-toast${tone ? ` ${tone}` : ""}`;
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    const text = doc.createElement("span");
    text.className = "ip-toast-text";
    text.textContent = String(message == null ? "" : message);
    el.appendChild(text);
    if (typeof undo === "function") {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "ip-undo";
      btn.dataset.ipUndo = "1";
      btn.textContent = "Undo";
      btn.title = "take that queued message out of the queue - it will not be sent";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        const kind = await undo();
        const said = UNDONE[kind] || "the queue did not answer - check the row before assuming it went";
        toast(said, { tone: kind === "cancelled" ? "queued" : kind === "sent" ? "sent" : "bad" });
      });
      el.appendChild(btn);
    }
    const x = doc.createElement("button");
    x.type = "button";
    x.className = "ip-toast-x";
    x.dataset.ipToastClose = "1";
    x.setAttribute("aria-label", "dismiss this note");
    x.textContent = "x";
    x.addEventListener("click", () => hideToast());
    el.appendChild(x);
    doc.body.appendChild(el);
    toastTimer = setTimeout(hideToast, typeof undo === "function" ? TOAST_UNDO_MS : TOAST_MS);
    return el;
  }

  /** Say what one press did: queued with an Undo, sent with none, or refused with the reason that stopped it. */
  function announce(result, io) {
    const said = toastFor(result);
    const undo = said.undo && result && result.at != null ? () => runUndo(io, result.at) : null;
    return toast(said.text, { undo, tone: said.tone });
  }

  // THE BUTTON'S OWN RULE LANDS WITH THE PAGE, NOT WITH THE FIRST PRESS (row 1756). ensureStyle below used to run only
  // when a sheet or a toast was drawn, so a card head drawn before any press wore the page's GENERIC button rule -
  // 5px 10px of padding, a 12px face, the panel's chip background - and the .init-prompt box never applied at all. That
  // is the defect the reader circled: a word-shaped chip standing in a row of four glyphs. Injected at load (the head
  // is parsed by the time this script runs; DOMContentLoaded is the fallback), the 22px box is what the first paint
  // draws, and ensureStyle stays idempotent for the sheet and the toast.
  if (root.document) {
    if (root.document.head) ensureStyle(root.document);
    else root.document.addEventListener("DOMContentLoaded", () => ensureStyle(root.document), { once: true });
  }

  root.wtInitiativePrompts = {
    PLACEHOLDERS,
    ROUTE,
    DATA_URL,
    OPEN_STATES,
    initiativeValues,
    templateProblems,
    fillTemplate,
    textFor,
    openCardsOf,
    defaultTarget,
    targetRow,
    loadPrompts,
    reset,
    normalise,
    groupPrompts,
    press,
    toastFor,
    toast,
    announce,
    targetChipsHtml,
    popupHtml,
    openPromptPopup,
    closePopup,
    hideToast,
    place,
    escapeHtml,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
