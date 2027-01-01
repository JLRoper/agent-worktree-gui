// core/update-check.js - the build this tab is running, and the moment it stops being the build
// the panel is serving.
//
// The shell (index.html) carries the version it was served with in a meta tag, and every asset URL
// it loads carries the same version (lib/build-version.js). So the page knows exactly which build
// it is running, and GET /api/build says which build the panel is serving now. When the two part
// company (the panel restarted, or public/ was edited under a running panel), this module decides
// what to do: nothing (mode off), offer a reload (mode prompt, the default) or take it (mode auto).
//
// TWO HARD GUARDS, whatever the mode: a reload is never taken while the reader has text that the
// server does not have (a reply, a question answer, the spawn prompt, a queued reply) and never
// while a turn is still writing into a console. Either one HOLDS the chip: it appears, says why,
// and acts when the page goes idle.
//
// A HELD CHIP IS THE STATE THAT STRANDS A READER, so it is the one state that must be impossible to
// miss. It used to be a quiet sentence at the bottom-left of a 1440px page, and the very bug a reload
// would have fixed (a composer still holding text the server already had) was the reason it was held:
// the reader had no reason to look, and the line he did not read was the one that would have told him.
// A held chip now does three things at once. It NAMES the box that holds the draft, in the reader's
// words ("the unsent draft in the New agent prompt (37 characters)"). It is PINNED to that box,
// directly above it, instead of sitting in the corner (pinPlan, a pure geometry the node test decides),
// and the box carries a ring (`uc-holds-draft`). And it is ANNOUNCED: the status region becomes
// role="alert" / aria-live="assertive" for as long as the hold is on.
//
// THE WAY THROUGH THE HOLD. The hold is a default, not a wall: while it is on, the chip draws ONE
// extra control, Force reload, which reloads anyway after a confirm that names exactly what the press
// costs - the unsent draft text is lost, and a streaming turn keeps running in the gateway (its card
// attaches again on the new page, so the run is not killed). It is a second act on the chip and never
// a fourth mode: when nothing is held it is not on the chip at all.
//
// A PAGE WITH NO META AT ALL. A shell served by a panel older than the build meta carries no
// panel-build, and a hand-made page may carry none either. Such a page cannot know which build it is
// running, so it is never told it is current: it is offered the reload that would put it on a build it
// can name, and it never takes that reload by itself (reason "unknown"), because an auto reload onto a
// baseline the page cannot prove is a loop with no end.
//
// THE CHIP'S SECOND HALF. Hovering it (or focusing its Reload button) opens the build a reload would
// put into service - the release number and the short hash, like "1.76.25 · d25f985c" - and one line
// for every release between the build this tab is running and the build on disk. The line is that
// release's top non-docs CHANGELOG.md bullet; a release whose only bullets are under "Docs & tests"
// says "docs only", because the landing gate asks a version for every push and a docs landing really
// did carry one; and "no changelog line found" is left for the one release nothing describes yet, the
// bump whose section the post-merge render has not written. That answer is only possible because
// GET /api/build flags a docs-only release (`docs: true`): the parse drops the docs bullets
// themselves, so without the flag the page could not tell "docs only" from "nothing". The shell stamps the
// release number this tab was served as (meta panel-version), because the build hash cannot say which
// release those bytes were; GET /api/build answers the range from a changelog parse it holds against
// the file's mtime, so this page's 30 second poll never reads the file. The rows themselves are pure
// data (`buildRows`, exported for test/update-check.test.js) - no document is needed to decide them.
//
// The decision itself is pure (`reloadDecision`, exported on globalThis.wtUpdateCheck) so
// test/update-check.test.js can drive every combination without a browser; everything below the
// export is the page half, and it is skipped when there is no document (the node import).
(function (root) {
  "use strict";

  const MODES = ["off", "prompt", "auto"];
  const DEFAULT_MODE = "prompt";

  function normaliseMode(mode) {
    return MODES.includes(mode) ? mode : DEFAULT_MODE;
  }

  // What to do about a build that is not the one this page loaded. `drafting` and `streaming` win
  // over every mode: a prompt is not shown as actionable and an auto reload waits, so nothing the
  // reader cannot get back is ever thrown away by the panel.
  //
  // `loadedKnown: false` is a shell that named no build (no meta panel-build and no ?v= on an asset).
  // The page cannot compare, so `versionChanged` is not the question: the honest answer is an offer,
  // never an auto reload and never "current". Every existing caller leaves it out and gets exactly the
  // decision it got before.
  function reloadDecision({ versionChanged = false, drafting = false, streaming = false, mode = DEFAULT_MODE, loadedKnown = true } = {}) {
    const m = normaliseMode(mode);
    if (!versionChanged && loadedKnown) return { action: "none", hold: false, reason: "current" };
    if (m === "off") return { action: "none", hold: false, reason: "off" };
    if (streaming) return { action: "hold", hold: true, reason: "streaming" };
    if (drafting) return { action: "hold", hold: true, reason: "drafting" };
    if (!loadedKnown) return { action: "prompt", hold: false, reason: "unknown" };
    if (m === "auto") return { action: "reload", hold: false, reason: "auto" };
    return { action: "prompt", hold: false, reason: "prompt" };
  }

  const NO_LINE = "no changelog line found";
  // What a release whose ONLY bullets are under "Docs & tests" says. It is not an apology for a
  // missing line: the release is real, the landing gate asks a version for every push, and what it
  // carried was documentation. GET /api/build's `docs` flag is what marks it (the parse drops the
  // docs bullets themselves), so this sentence is never said about a release nothing describes yet.
  const DOCS_ONLY = "docs only";
  const FORCE_LABEL = "Force reload";
  // The badge's own text. The stylesheet draws it in capitals (text-transform), so the DOM keeps the
  // reader's words, and the sentence below carries the same two words with a capital for the reader who
  // hears the alert rather than seeing the badge.
  const HELD_TAG = "reload held";
  const HELD_WORDS = "Reload held";

  // What the chip DRAWS for a decision: the Reload button's state, and whether the Force reload control
  // is on the chip at all. Pure, so test/update-check.test.js can prove the control appears ONLY while
  // the hold is on without a document; the page half below only applies these facts to the elements.
  function chipControls(decision) {
    const hold = Boolean(decision && decision.hold);
    return {
      reloadDisabled: hold,
      forceDrawn: hold,
      forceLabel: FORCE_LABEL,
      forceTitle: hold ? "reload this tab now, after a confirm that names what it costs" : "",
    };
  }

  // What the force costs, in the words the reader answers. Built from the guards that are up at PRESS
  // time, not from the decision's reason: a page can hold a turn AND a draft, and the reason names only
  // the first guard. Nothing here changes the hold, and nothing here is a mode.
  function forceConfirm({ drafting = false, streaming = false } = {}) {
    const RUN =
      "The streaming turn keeps running in the gateway, and its card attaches again on the new page, so the run is not killed.";
    if (drafting && streaming) return `Force reload and lose the unsent draft? The unsent draft text is lost. ${RUN}`;
    if (drafting) return "Force reload and lose the unsent draft? The unsent draft text in this page is lost.";
    if (streaming) return `Force reload while a turn streams? ${RUN}`;
    return "Force reload? Nothing is held now, so the page reloads and nothing is lost.";
  }

  // ---- what the chip SAYS -----------------------------------------------------------------------
  // The sentence is the whole point of the held state, so it is data a node test decides rather than a
  // string built inside the page half. `host` is a label the page half reads off the box itself ("the
  // New agent prompt", "the reply to row 1275"), never an element id, and `chars` is the trimmed length
  // of the text that is holding the reload.
  function buildName(hash, semver) {
    const id = hash ? String(hash).slice(0, 8) : "unknown";
    return semver ? `${semver} ${id}` : id;
  }

  function chipSentence({
    hold = false,
    reason = "prompt",
    loaded = "",
    served = "",
    loadedSemver = "",
    servedSemver = "",
    loadedKnown = true,
    host = "",
    chars = 0,
  } = {}) {
    const to = buildName(served, servedSemver);
    if (!loadedKnown) {
      return `this tab did not name the build it loaded; the panel serves ${to}. Press Reload to start from a build this page can see.`;
    }
    const head = `a newer panel build is ready (${buildName(loaded, loadedSemver)} -> ${to})`;
    if (!hold) return head;
    if (reason === "streaming") {
      return `${head}. ${HELD_WORDS} by a turn that is still streaming. Press Reload when the turn finishes.`;
    }
    const size = chars > 0 ? ` (${chars} character${chars === 1 ? "" : "s"})` : "";
    const why = host ? `${HELD_WORDS} by the unsent draft in ${host}${size}` : `${HELD_WORDS} by an unsent draft${size}`;
    return `${head}. ${why}. Send or clear it, then press Reload.`;
  }

  // Where a HELD chip sits, as data, so the pinning is proved without a browser. Directly above the box
  // that holds the draft, left-aligned to it and clamped into the window; below it when there is no room
  // above; and back at its home corner when that box is off screen, because a chip pinned to something
  // the reader cannot see is a chip nobody reads either. `panelDown` is about the hover panel, which
  // opens upward from the chip and would be clipped against the top edge when the chip is high up.
  const PANEL_ROOM = 320;

  function pinPlan({ host = null, chip = { width: 420, height: 44 }, viewport = { width: 1440, height: 900 }, margin = 12 } = {}) {
    const home = { pinned: false, left: null, top: null, panelDown: false };
    if (!host) return home;
    const { top, left, width, height } = host;
    const vw = Number(viewport.width) || 0;
    const vh = Number(viewport.height) || 0;
    // Fully off screen (a box whose edge only touches the window counts as gone): the corner is the
    // honest place for the chip, and the ring on the box is what names the draft until the reader
    // scrolls back to it.
    if (top + height <= 0 || top >= vh || left + width <= 0 || left >= vw) return home;
    const chipW = Number(chip.width) || 0;
    const chipH = Number(chip.height) || 0;
    const maxLeft = Math.max(margin, vw - chipW - margin);
    const x = Math.min(Math.max(margin, left), maxLeft);
    const above = top - chipH - margin;
    if (above >= margin) return { pinned: true, left: x, top: above, panelDown: above < PANEL_ROOM };
    const below = top + height + margin;
    if (below + chipH <= vh - margin) return { pinned: true, left: x, top: below, panelDown: true };
    return { pinned: true, left: x, top: margin, panelDown: true };
  }

  // What the expanded chip says, as data. `head` is the build a reload would put into service - the
  // release number and the short hash - and `rows` is one line per release between this tab's build
  // and that one. A release with no product bullet is still a row and still gets a sentence: "docs
  // only" when the changelog's only bullets for it are housekeeping (the payload's `docs` flag), and
  // NO_LINE for the one release the changelog has no section for yet, which is a different fact and
  // says so. `note` says why there are no rows, which is a different thing from none.
  function buildRows({ served: answer = null, loadedSemver = "" } = {}) {
    const restart = (answer && answer.restart) || {};
    const semver = restart.semver || (answer && answer.semver) || "";
    const hash = shortHash(restart.version || (answer && answer.version));
    const rows = [];
    const releases = answer && Array.isArray(answer.releases) ? answer.releases : [];
    for (const release of releases) {
      if (!release || !release.version) continue;
      const line = release.note ? String(release.note) : release.docs ? DOCS_ONLY : NO_LINE;
      rows.push({ version: String(release.version), line });
    }
    const since = (answer && answer.since) || (loadedSemver ? String(loadedSemver) : "");
    const note = rows.length
      ? ""
      : !since
        ? "this tab did not name the version it is running"
        : "no released version between this build and the one on disk";
    return { head: semver ? `${semver} · ${hash}` : hash, rows, note };
  }

  root.wtUpdateCheck = {
    MODES,
    DEFAULT_MODE,
    normaliseMode,
    reloadDecision,
    buildRows,
    NO_LINE,
    DOCS_ONLY,
    chipControls,
    forceConfirm,
    FORCE_LABEL,
    HELD_TAG,
    buildName,
    chipSentence,
    pinPlan,
  };

  if (typeof document === "undefined") return; // node:test imports the function only

  const MODE_KEY = "wtgui.updateCheck";
  const POLL_MS = 30_000;
  const WATCH_MS = 2_000;
  const DRAFT_SELECTOR = '.reply-box[data-reply], textarea.tq-other, textarea.as-draft, #job-prompt, #as-first-text';

  let loaded = ""; // the version this tab loaded with
  let loadedSemver = ""; // the release this tab was served as (the shell's panel-version meta)
  let served = null; // the last /api/build answer
  let pollTimer = 0;
  let watchTimer = 0;
  let lastCheckAt = 0;
  let checking = false;
  let forced = false; // a manual check offers the update even when the setting is off
  let focusHost = null; // the draft box the reader was last in
  let markedHost = null; // the box carrying the hold ring
  let pinnedHost = null; // the box the chip is pinned to, for the scroll follow
  let followQueued = false;

  function short(v) {
    return v ? String(v).slice(0, 12) : "unknown";
  }

  // The expanded panel names the build the way a reader says it: the release number and the first
  // eight characters of the hash they would be on after a reload.
  function shortHash(v) {
    return v ? String(v).slice(0, 8) : "unknown";
  }

  function readMode() {
    try {
      return normaliseMode(localStorage.getItem(MODE_KEY));
    } catch {
      return DEFAULT_MODE;
    }
  }

  function writeMode(mode) {
    try {
      localStorage.setItem(MODE_KEY, normaliseMode(mode));
    } catch {
      /* private mode: the choice still holds for this page */
    }
  }

  // The build the shell was served with. The meta is authoritative; an asset URL carrying ?v= is
  // the fallback for a shell from a panel that predates the meta.
  function metaVersion() {
    const meta = document.querySelector('meta[name="panel-build"]');
    if (meta && meta.getAttribute("content")) return meta.getAttribute("content");
    const tagged = document.querySelector('script[src*="?v="]');
    const m = tagged && /[?&]v=([^&#]+)/.exec(tagged.getAttribute("src") || "");
    return m ? m[1] : "";
  }

  // The release this tab was served as. A shell from a panel older than this one carries no
  // panel-version meta; the chip then names the disk build alone rather than inventing a range.
  function metaSemver() {
    const meta = document.querySelector('meta[name="panel-version"]');
    return (meta && meta.getAttribute("content")) || "";
  }

  // The release the panel is serving, from the same /api/build answer buildRows reads.
  function servedSemver() {
    const answer = served || {};
    const restart = answer.restart || {};
    return restart.semver || answer.semver || "";
  }

  // ---- what is holding the reload, and WHERE -----------------------------------------------------
  // The guards are deliberately explicit rather than a scan of every input: the assistant's notes and
  // charter boxes, the provider URL and a filter box all hold saved text, and treating those as drafts
  // would hold the chip forever.
  function textOf(el) {
    if (!el) return "";
    if (el.tagName === "TEXTAREA" || el.tagName === "INPUT") return String(el.value || "");
    return String(el.textContent || "");
  }

  function isLiveBox(el) {
    return Boolean(el) && !el.disabled && !el.readOnly;
  }

  // The name a reader would give the card a reply box lives in ("the reply to row 1275"), read off the
  // card's own thread-name, never an id. A card that has not been drawn yet falls back to the box's role.
  function replyLabel(thread) {
    if (thread) {
      for (const card of document.querySelectorAll(".job[data-thread]")) {
        if (card.getAttribute("data-thread") !== thread) continue;
        const name = card.querySelector(".thread-name");
        const text = name ? String(name.textContent || "").trim() : "";
        if (text) return `the reply to ${text}`;
        break;
      }
    }
    return "the reply box";
  }

  function labelOf(el) {
    if (!el) return "";
    if (el.id === "job-prompt") return "the New agent prompt";
    if (el.id === "as-first-text") return "the assistant's first message";
    if (el.classList && el.classList.contains("tq-other")) return "the Other answer";
    if (el.classList && el.classList.contains("as-draft")) return "the assistant draft";
    if (el.classList && el.classList.contains("reply-box")) return replyLabel(el.getAttribute("data-reply"));
    return "";
  }

  // A draft the page holds only in state: a reply queued before its card was drawn, the reply being
  // edited, the spawn prompt's mirror. The chip names it by role and stays at its home corner, because
  // there is no box to pin to.
  function stateDraft() {
    if (typeof state === "undefined" || !state) return null;
    const drafts = state.replyDrafts || {};
    for (const thread of Object.keys(drafts)) {
      const text = String(drafts[thread] == null ? "" : drafts[thread]);
      if (text.trim()) return { held: true, el: null, label: replyLabel(thread), chars: text.trim().length };
    }
    if (state.replyQueue && state.replyQueue.size) return { held: true, el: null, label: "the queued replies", chars: 0 };
    if (state.replyEdit && String(state.replyEdit.text || "").trim()) {
      const text = String(state.replyEdit.text);
      return { held: true, el: null, label: "the reply you are editing", chars: text.trim().length };
    }
    if (state.addAgent && String(state.addAgent.value || "").trim()) {
      const text = String(state.addAgent.value);
      return { held: true, el: null, label: "the New agent prompt", chars: text.trim().length };
    }
    if (typeof questionDrafts !== "undefined" && questionDrafts && questionDrafts.size) {
      for (const value of questionDrafts.values()) {
        const text = String(value || "");
        if (text.trim()) return { held: true, el: null, label: "a question answer", chars: text.trim().length };
      }
    }
    return null;
  }

  // What is holding the reload, where it is, and how much text is in it. `el` is the box the chip pins
  // to; it is null for a state-only draft.
  function draftInfo() {
    try {
      if (isLiveBox(focusHost) && focusHost.isConnected && textOf(focusHost).trim()) {
        return { held: true, el: focusHost, label: labelOf(focusHost), chars: textOf(focusHost).trim().length };
      }
      for (const el of document.querySelectorAll(DRAFT_SELECTOR)) {
        if (!isLiveBox(el) || !textOf(el).trim()) continue;
        return { held: true, el, label: labelOf(el), chars: textOf(el).trim().length };
      }
      const fromState = stateDraft();
      if (fromState) return fromState;
    } catch {
      // Not knowing is not a reason to reload: say nothing and treat it as a draft.
      return { held: true, el: null, label: "", chars: 0 };
    }
    return { held: false, el: null, label: "", chars: 0 };
  }

  // Is there text in this page that a reload would destroy?
  function drafting() {
    return draftInfo().held;
  }

  // Is a turn still writing? A live job is the panel's own record of one - the same predicate the
  // cards use - and it covers the assistant's thread too, which is a job like any other.
  function streaming() {
    try {
      if (typeof state === "undefined" || !state || !state.jobs) return false;
      for (const job of state.jobs.values()) {
        if (typeof turnLive === "function" ? turnLive(job) : job && job.status === "running") return true;
      }
      return false;
    } catch {
      return true;
    }
  }

  function say(msg, bad = false) {
    try {
      if (bad && typeof showBanner === "function") return showBanner(msg);
      if (!bad && typeof showNote === "function") return showNote(msg);
    } catch {
      /* fall through to the settings preview */
    }
    const preview = document.getElementById("update-preview");
    if (preview) preview.textContent = msg;
  }

  function paintVersionRow() {
    const row = document.getElementById("build-version");
    if (row) row.textContent = short(loaded);
    const preview = document.getElementById("update-preview");
    if (!preview) return;
    const bits = [];
    bits.push(loaded ? `this tab is running ${short(loaded)}` : "this tab did not carry a build version");
    if (served) {
      bits.push(served.version === loaded ? "the panel serves the same build" : `the panel now serves ${short(served.version)}`);
      if (served.bootedAt) bits.push(`booted ${new Date(served.bootedAt).toLocaleTimeString()}`);
      bits.push(`${Object.keys(served.files || {}).length} file(s) hashed`);
    }
    preview.textContent = bits.join(" · ");
  }

  function chip() {
    let el = document.getElementById("update-chip");
    if (el) return el;
    el = document.createElement("div");
    el.id = "update-chip";
    el.className = "update-chip hidden";
    // The live region is the chip's SENTENCE, not the chip: the panel is hover-only content and a
    // reader on a screen reader should not be read a release list they did not ask for. The tag is the
    // same sentence's first two words drawn as a badge, so it is hidden from the reader who already
    // hears them: the sentence alone has to make sense.
    // The chip carries TWO acts: Reload, and the Force reload the decision draws only while the hold is
    // on. The markup carries both elements; paint() decides the force control's visibility, face and
    // tooltip, so there is one source for what a held decision looks like.
    el.innerHTML =
      '<span class="uc-text" role="status" aria-live="polite">' +
      '<span class="uc-tag" aria-hidden="true" hidden></span>' +
      '<span class="uc-why"></span>' +
      "</span>" +
      '<button type="button" class="uc-reload">Reload</button>' +
      '<button type="button" class="uc-force" hidden></button>' +
      '<div class="uc-panel">' +
      '<div class="uc-restart"></div>' +
      '<ul class="uc-releases"></ul>' +
      '<div class="uc-empty"></div>' +
      "</div>";
    el.querySelector(".uc-reload").addEventListener("click", () => reloadOnto());
    el.querySelector(".uc-force").addEventListener("click", () => forceReloadOnto());
    document.body.appendChild(el);
    return el;
  }

  // ---- where a held chip sits -------------------------------------------------------------------
  // The position is inline because the box moves with scrolling and resizing, and the chip has to
  // follow it on every repaint. `clearPin` puts the chip back on its own stylesheet corner; `markHost`
  // rings the box that holds the draft, which is what still names it after the chip is scrolled away.
  function clearPin() {
    const el = document.getElementById("update-chip");
    pinnedHost = null;
    if (!el) return;
    el.classList.remove("pinned", "panel-down");
    el.style.left = "";
    el.style.top = "";
    el.style.bottom = "";
  }

  function markHost(el) {
    if (markedHost === el) return;
    if (markedHost && markedHost.classList) markedHost.classList.remove("uc-holds-draft");
    markedHost = el && el.classList ? el : null;
    if (markedHost) markedHost.classList.add("uc-holds-draft");
  }

  function pinTo(hostEl) {
    const el = document.getElementById("update-chip");
    if (!el || !hostEl || !hostEl.isConnected || typeof hostEl.getBoundingClientRect !== "function") {
      markHost(null);
      return clearPin();
    }
    markHost(hostEl);
    // The pinned face is narrower than the corner face, so the class has to be on BEFORE the chip is
    // measured: the sentence wraps to a different number of lines, and a plan measured on the corner's
    // width would leave the chip's bottom edge over the reader's text.
    el.classList.add("pinned");
    const r = hostEl.getBoundingClientRect();
    const plan = pinPlan({
      host: { top: r.top, left: r.left, width: r.width, height: r.height },
      chip: { width: el.offsetWidth || 420, height: el.offsetHeight || 44 },
      viewport: { width: window.innerWidth, height: window.innerHeight },
    });
    if (!plan.pinned) return clearPin();
    pinnedHost = hostEl;
    el.classList.toggle("panel-down", plan.panelDown);
    el.style.left = `${Math.round(plan.left)}px`;
    el.style.top = `${Math.round(plan.top)}px`;
    el.style.bottom = "auto";
  }

  // The box moves when the page scrolls and when the reader's own text wraps it taller, and a chip
  // pinned to where the box used to be is a chip over the reader's text. One frame's work, and it only
  // runs while a box is actually pinned.
  function follow() {
    if (followQueued) return;
    followQueued = true;
    const run = () => {
      followQueued = false;
      if (!pinnedHost || !pinnedHost.isConnected) return;
      const el = document.getElementById("update-chip");
      if (!el || el.classList.contains("hidden")) return clearPin();
      pinTo(pinnedHost);
    };
    if (typeof root.requestAnimationFrame === "function") root.requestAnimationFrame(run);
    else run();
  }

  let painted = "";

  // Repainted only when its content moved: paint() runs every two seconds while the chip is up, and
  // rebuilding the list under a hovering reader would steal the panel's scroll position.
  function paintPanel() {
    const el = document.getElementById("update-chip");
    if (!el) return;
    const rows = buildRows({ served, loadedSemver });
    const key = JSON.stringify(rows);
    if (key === painted) return;
    painted = key;
    const head = el.querySelector(".uc-restart");
    if (head) head.textContent = rows.head;
    const list = el.querySelector(".uc-releases");
    if (list) {
      while (list.firstChild) list.removeChild(list.firstChild);
      for (const row of rows.rows) {
        const item = document.createElement("li");
        const version = document.createElement("span");
        version.className = "uc-ver";
        version.textContent = row.version;
        const line = document.createElement("span");
        line.className = "uc-line";
        line.textContent = row.line;
        item.appendChild(version);
        item.appendChild(line);
        list.appendChild(item);
      }
    }
    const empty = el.querySelector(".uc-empty");
    if (empty) empty.textContent = rows.note;
  }

  function paint(decision, info = null) {
    const el = chip();
    const draft = info || draftInfo();
    const sentence = chipSentence({
      hold: decision.hold,
      reason: decision.reason,
      loaded,
      served: (served && served.version) || "",
      loadedSemver,
      servedSemver: servedSemver(),
      loadedKnown: Boolean(loaded),
      host: decision.reason === "drafting" ? draft.label : "",
      chars: decision.reason === "drafting" ? draft.chars : 0,
    });
    const text = el.querySelector(".uc-text");
    const tag = el.querySelector(".uc-tag");
    const why = el.querySelector(".uc-why");
    // Only when the words move: an assertive live region that is rewritten every two seconds would
    // repeat the alert at the reader, which is the opposite of being heard once.
    if (why && why.textContent !== sentence) why.textContent = sentence;
    // The badge says the state in two words for the reader who is looking, and is hidden from the
    // reader who is listening, because the sentence already carries the same two words.
    if (tag) {
      // The badge exists only while the hold is on, in the DOM as well as on screen: an unheld chip must
      // not carry the words anywhere, because a reader (or a harness) that searches the chip's text for
      // them is asking whether it is held.
      const words = decision.hold ? HELD_TAG : "";
      if (tag.textContent !== words) tag.textContent = words;
      tag.hidden = !decision.hold;
    }
    if (text) {
      text.setAttribute("role", decision.hold ? "alert" : "status");
      text.setAttribute("aria-live", decision.hold ? "assertive" : "polite");
    }
    el.classList.toggle("held", Boolean(decision.hold));
    const controls = chipControls(decision);
    const btn = el.querySelector(".uc-reload");
    btn.disabled = controls.reloadDisabled;
    btn.title = decision.hold ? "reload this tab once the hold is gone" : "reload this tab onto the new build";
    // The force control is ON THE CHIP for exactly the held decisions, and nowhere else. It is hidden
    // rather than removed, so a repaint that lets the hold go puts it away without rebuilding the chip
    // under a reader's pointer (the same reason the release list is repainted only when it moves).
    const force = el.querySelector(".uc-force");
    if (force) {
      force.hidden = !controls.forceDrawn;
      force.textContent = controls.forceLabel;
      force.title = controls.forceTitle;
    }
    paintPanel();
    // Shown BEFORE it is measured: a display:none chip has no width, and the pin needs the real one.
    el.classList.remove("hidden");
    if (decision.hold && decision.reason === "drafting") pinTo(draft.el);
    else {
      markHost(null);
      clearPin();
    }
  }

  function hideChip() {
    const el = document.getElementById("update-chip");
    if (el) el.classList.add("hidden");
    markHost(null);
    clearPin();
    stopWatch();
  }

  // While the chip is up, look again every couple of seconds: a draft can be sent and a turn can
  // end without any poll of /api/build, and in auto mode the reload is owed the moment the page
  // goes idle.
  function startWatch() {
    if (watchTimer) return;
    watchTimer = setInterval(() => {
      if (document.hidden) return;
      evaluate();
    }, WATCH_MS);
  }

  function stopWatch() {
    if (!watchTimer) return;
    clearInterval(watchTimer);
    watchTimer = 0;
  }

  function effectiveMode() {
    const mode = readMode();
    return forced && mode === "off" ? "prompt" : mode;
  }

  // The one place a tick reads the page. `loaded` is the baseline and it is never invented: a page that
  // carried no meta stays unknown and is offered the reload instead of being told it is current.
  function decide(info) {
    return reloadDecision({
      versionChanged: Boolean(loaded) && Boolean(served) && served.version !== loaded,
      drafting: info.held,
      streaming: streaming(),
      mode: effectiveMode(),
      loadedKnown: Boolean(loaded),
    });
  }

  function evaluate() {
    if (!served) return;
    const info = draftInfo();
    const decision = decide(info);
    if (decision.action === "none") return hideChip();
    if (decision.action === "reload") return reloadOnto();
    paint(decision, info);
    startWatch();
  }

  // The one place a reload happens, and it asks again: the button may have been enabled when the
  // page was idle and the reader can type between the paint and the click.
  function reloadOnto() {
    const info = draftInfo();
    const decision = decide(info);
    if (decision.hold) {
      paint(decision, info);
      startWatch();
      return;
    }
    if (decision.action === "none") return hideChip();
    location.reload();
  }

  // The force: the reader's own way past a hold, and the only place it is taken. It asks at PRESS time,
  // not at paint time, because a draft can be sent and a turn can end between the two - so the confirm
  // names exactly what THIS press costs, from the guards that are up now. A dismissed confirm reaches
  // nothing, and a page whose confirm cannot be raised does nothing at all: work is never thrown away
  // on the strength of a question the reader was not shown.
  function forceReloadOnto() {
    const draft = drafting();
    const stream = streaming();
    if (!draft && !stream) return reloadOnto(); // the hold is gone: the ordinary act, which asks again too
    const ask = typeof root.confirm === "function" ? root.confirm.bind(root) : null;
    if (!ask || !ask(forceConfirm({ drafting: draft, streaming: stream }))) return;
    location.reload();
  }

  async function check({ manual = false } = {}) {
    if (checking) return null;
    checking = true;
    try {
      // The page's own transport: the deadline, the token and the 403 sentence are the same facts
      // every other call uses. A read needs no token, so this changes nothing about the guard.
      // The tab names the release it was served as, so the server can list the releases between it
      // and the build on disk. A tab from a shell that carried no number asks without it.
      const query = loadedSemver ? `?since=${encodeURIComponent(loadedSemver)}` : "";
      const r = await apiFetch(`/api/build${query}`, { cache: "no-store" }, { timeoutMs: 8000 });
      if (!r.ok) throw new Error(`the panel answered ${r.status}`);
      const d = await r.json();
      if (!d || !d.version) throw new Error("the answer carried no build version");
      served = d;
      lastCheckAt = Date.now();
      paintVersionRow();
      if (manual) {
        forced = true;
        if (d.version === loaded) say(`up to date - this tab is running ${short(loaded)}, the build the panel is serving`);
      }
      evaluate();
      return d;
    } catch (e) {
      if (manual) say(`could not check for a new build: ${String((e && e.message) || e)}`, true);
      return null;
    } finally {
      checking = false;
    }
  }

  function schedulePoll() {
    clearInterval(pollTimer);
    pollTimer = 0;
    if (readMode() === "off") return;
    pollTimer = setInterval(() => {
      if (document.hidden) return;
      void check();
    }, POLL_MS);
    if (!document.hidden) void check();
  }

  function init() {
    loaded = metaVersion();
    loadedSemver = metaSemver();
    paintVersionRow();
    const select = document.getElementById("update-mode");
    if (select) {
      select.value = readMode();
      select.addEventListener("change", () => {
        writeMode(select.value);
        forced = false;
        paintVersionRow();
        if (select.value === "off") {
          clearInterval(pollTimer);
          pollTimer = 0;
          hideChip();
          return;
        }
        schedulePoll();
      });
    }
    const button = document.getElementById("btn-check-update");
    if (button) {
      button.addEventListener("click", async () => {
        const label = button.textContent;
        button.disabled = true;
        button.textContent = "checking…";
        await check({ manual: true });
        button.textContent = label;
        button.disabled = false;
      });
    }
    // A laptop that was closed, or a tab that was in the background, checks the moment it is looked
    // at again instead of waiting out the rest of the interval.
    document.addEventListener("visibilitychange", () => {
      if (document.hidden || readMode() === "off") return;
      if (Date.now() - lastCheckAt >= POLL_MS) void check();
      if (watchTimer) evaluate();
    });
    window.addEventListener("online", () => {
      if (readMode() !== "off") void check();
    });
    // The box the reader is in is the box a held chip is pinned to, so the last one focused wins over
    // the first one in the document. Capture, because a reply box stops propagation on its own keys.
    document.addEventListener(
      "focusin",
      (event) => {
        const target = event.target;
        const host = target && target.closest ? target.closest(DRAFT_SELECTOR) : null;
        if (host) focusHost = host;
      },
      true
    );
    // Capture, because the board scrolls in panes of its own as well as in the window.
    document.addEventListener("scroll", follow, { capture: true, passive: true });
    window.addEventListener("resize", follow);
    schedulePoll();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(typeof globalThis !== "undefined" ? globalThis : this);
