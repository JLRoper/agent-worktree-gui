// core/update-check.js — the build this tab is running, and the moment it stops being the build
// the panel is serving.
//
// The shell (index.html) carries the version it was served with in a meta tag, and every asset URL
// it loads carries the same version (lib/build-version.js). So the page knows exactly which build
// it is running, and GET /api/build says which build the panel is serving now. When the two part
// company — the panel restarted, or public/ was edited under a running panel — this module decides
// what to do: nothing (mode off), offer a reload (mode prompt, the default) or take it (mode auto).
//
// TWO HARD GUARDS, whatever the mode: a reload is never taken while the reader has text that the
// server does not have (a reply, a question answer, the spawn prompt, a queued reply) and never
// while a turn is still writing into a console. Either one HOLDS the chip - it appears, says why,
// and acts when the page goes idle.
//
// THE WAY THROUGH THE HOLD. The hold is a default, not a wall: while it is on, the chip draws ONE
// extra control, Force reload, which reloads anyway after a confirm that names exactly what the press
// costs - the unsent draft text is lost, and a streaming turn keeps running in the gateway (its card
// attaches again on the new page, so the run is not killed). It is a second act on the chip and never
// a fourth mode: when nothing is held it is not on the chip at all.
//
// THE CHIP'S SECOND HALF. Hovering it (or focusing its Reload button) opens the build a reload would
// put into service - the release number and the short hash, like "1.76.25 · d25f985c" - and one line
// for every release between the build this tab is running and the build on disk: that release's top
// non-docs CHANGELOG.md bullet, or "no changelog line found" when it has none. The shell stamps the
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
  function reloadDecision({ versionChanged = false, drafting = false, streaming = false, mode = DEFAULT_MODE } = {}) {
    const m = normaliseMode(mode);
    if (!versionChanged) return { action: "none", hold: false, reason: "current" };
    if (m === "off") return { action: "none", hold: false, reason: "off" };
    if (streaming) return { action: "hold", hold: true, reason: "streaming" };
    if (drafting) return { action: "hold", hold: true, reason: "drafting" };
    if (m === "auto") return { action: "reload", hold: false, reason: "auto" };
    return { action: "prompt", hold: false, reason: "prompt" };
  }

  const NO_LINE = "no changelog line found";
  const FORCE_LABEL = "Force reload";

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

  // What the expanded chip says, as data. `head` is the build a reload would put into service - the
  // release number and the short hash - and `rows` is one line per release between this tab's build
  // and that one. A release with no non-docs bullet is still a row: the sentence is the answer, a
  // blank line is not. `note` says why there are no rows, which is a different thing from none.
  function buildRows({ served: answer = null, loadedSemver = "" } = {}) {
    const restart = (answer && answer.restart) || {};
    const semver = restart.semver || (answer && answer.semver) || "";
    const hash = shortHash(restart.version || (answer && answer.version));
    const rows = [];
    const releases = answer && Array.isArray(answer.releases) ? answer.releases : [];
    for (const release of releases) {
      if (!release || !release.version) continue;
      rows.push({ version: String(release.version), line: release.note ? String(release.note) : NO_LINE });
    }
    const since = (answer && answer.since) || (loadedSemver ? String(loadedSemver) : "");
    const note = rows.length
      ? ""
      : !since
        ? "this tab did not name the version it is running"
        : "no released version between this build and the one on disk";
    return { head: semver ? `${semver} · ${hash}` : hash, rows, note };
  }

  root.wtUpdateCheck = { MODES, DEFAULT_MODE, normaliseMode, reloadDecision, buildRows, NO_LINE, chipControls, forceConfirm, FORCE_LABEL };

  if (typeof document === "undefined") return; // node:test imports the function only

  const MODE_KEY = "wtgui.updateCheck";
  const POLL_MS = 30_000;
  const WATCH_MS = 2_000;

  let loaded = ""; // the version this tab loaded with
  let loadedSemver = ""; // the release this tab was served as (the shell's panel-version meta)
  let served = null; // the last /api/build answer
  let pollTimer = 0;
  let watchTimer = 0;
  let checking = false;
  let forced = false; // a manual check offers the update even when the setting is off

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

  // Is there text in this page that a reload would destroy? Deliberately explicit rather than a
  // scan of every input: the assistant's notes and charter boxes, the provider URL and a filter
  // box all hold saved text, and treating those as drafts would hold the chip forever.
  function drafting() {
    try {
      if (typeof state !== "undefined" && state) {
        for (const v of Object.values(state.replyDrafts || {})) if (String(v || "").trim()) return true;
        if (state.replyQueue && state.replyQueue.size) return true; // replies waiting for their turn
        if (state.replyEdit && String(state.replyEdit.text || "").trim()) return true;
        if (state.addAgent && String(state.addAgent.value || "").trim()) return true;
      }
      if (typeof questionDrafts !== "undefined" && questionDrafts && questionDrafts.size) {
        for (const v of questionDrafts.values()) if (String(v || "").trim()) return true;
      }
      const hosts = document.querySelectorAll(
        '.reply-box[data-reply], textarea.tq-other, textarea.as-draft, #job-prompt, #as-first-text'
      );
      for (const el of hosts) {
        if (el.disabled || el.readOnly) continue;
        const text = el.tagName === "TEXTAREA" ? el.value : el.textContent;
        if (String(text || "").trim()) return true;
      }
    } catch {
      // Not knowing is not a reason to reload: say nothing and treat it as a draft.
      return true;
    }
    return false;
  }

  // Is a turn still writing? A live job is the panel's own record of one — the same predicate the
  // cards use — and it covers the assistant's thread too, which is a job like any other.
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
    // reader on a screen reader should not be read a release list they did not ask for.
    // The chip carries TWO acts: Reload, and the Force reload the decision draws only while the hold is
    // on. The markup carries both elements; paint() decides the force control's visibility, face and
    // tooltip, so there is one source for what a held decision looks like.
    el.innerHTML =
      '<span class="uc-text" role="status" aria-live="polite"></span>' +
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

  function paint(decision) {
    const el = chip();
    const why = decision.reason === "streaming" ? "a turn is still streaming" : "you have an unsent draft";
    el.querySelector(".uc-text").textContent = decision.hold
      ? `a newer panel build is ready (${short(loaded)} → ${short(served && served.version)}) — reload held: ${why}`
      : `a newer panel build is ready (${short(loaded)} → ${short(served && served.version)})`;
    const controls = chipControls(decision);
    const btn = el.querySelector(".uc-reload");
    btn.disabled = controls.reloadDisabled;
    btn.title = decision.hold ? `reload this tab once ${why} is gone` : "reload this tab onto the new build";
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
    el.classList.remove("hidden");
  }

  function hideChip() {
    const el = document.getElementById("update-chip");
    if (el) el.classList.add("hidden");
    stopWatch();
  }

  // While the chip is up, look again every couple of seconds: a draft can be sent and a turn can
  // end without any poll of /api/build, and in auto mode the reload is owed the moment the page
  // goes idle.
  function startWatch() {
    if (watchTimer) return;
    watchTimer = setInterval(evaluate, WATCH_MS);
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

  function evaluate() {
    if (!served) return;
    const changed = Boolean(loaded) && served.version !== loaded;
    const decision = reloadDecision({
      versionChanged: changed,
      drafting: drafting(),
      streaming: streaming(),
      mode: effectiveMode(),
    });
    if (decision.action === "none") return hideChip();
    if (decision.action === "reload") return reloadOnto();
    paint(decision);
    startWatch();
  }

  // The one place a reload happens, and it asks again: the button may have been enabled when the
  // page was idle and the reader can type between the paint and the click.
  function reloadOnto() {
    const decision = reloadDecision({
      versionChanged: Boolean(served) && served.version !== loaded,
      drafting: drafting(),
      streaming: streaming(),
      mode: effectiveMode(),
    });
    if (decision.hold) {
      paint(decision);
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
      if (!loaded) loaded = metaVersion() || d.version;
      paintVersionRow();
      if (manual) {
        forced = true;
        if (d.version === loaded) say(`up to date — this tab is running ${short(loaded)}, the build the panel is serving`);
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
    pollTimer = setInterval(() => void check(), POLL_MS);
    void check();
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
      if (!document.hidden && readMode() !== "off") void check();
    });
    window.addEventListener("online", () => {
      if (readMode() !== "off") void check();
    });
    schedulePoll();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})(typeof globalThis !== "undefined" ? globalThis : this);
