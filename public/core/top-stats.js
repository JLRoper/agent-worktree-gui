// top-stats.js - the header bar's eleven facts: their names, their groups, their defaults and the one key that
// remembers which of them a reader turned off.
//
// WHY THIS IS A MODULE. Two surfaces draw the same eleven facts - the bar at the top of the board and the popover
// behind its chevron - and one settings group writes their switches. If the catalog lived in public/app.js, the
// popover would be a second list of names and the settings rows a third, and the three would drift. So the names,
// the labels, the group each one belongs to, the default and the stored choice live here once; public/app.js paints
// the values into slots found by `data-top-stat`, and this file never touches the DOM.
//
// THE ELEVEN, and the reader's own defaults: live, running and the project count stay in the bar; version, both
// scan cadences, the scan thread count, the host, the run pool, the conversation count, the row-write rate (with
// its sparkline) and the turn percentiles are one press away behind the chevron. Every one of them is toggleable,
// and a reader who turns all of them off gets a bar with nothing but the chevron - a legal state, drawn as itself.
//
// THE STORED SET IS THE OFF SET, AND IT CARRIES THE CATALOG IT WAS WRITTEN AGAINST. Storing the ON set would make a
// stat added in a later build invisible to every reader who had ever saved a choice - they would have an ON set
// without the new name in it. Storing the OFF set fixes that only half way: a stat added later with a default of OFF
// is not in an old OFF set either, so it would read as on. `known` is the catalog at the moment of the write, so a
// name the record has never seen takes its DEFAULT, and a name it knows takes the reader's answer. That is what
// "a stat added later appears only if it is in the defaults list" means in one record.
//
// Published on globalThis as `wtTopStats`, loaded as a classic script by public/index.html before app.js, and
// imported by test/top-stats.test.js.
(function (root) {
  "use strict";

  const KEY = "wtgui.topStats";

  // The order here is the order of the bar and of every list built from it: the facts a reader watches, then the
  // telemetry, then what build is running. Every `title` is the sentence the bar's hover and the Settings row both
  // carry - one wording, so the switch and the number cannot describe different facts.
  const STATS = [
    {
      name: "live",
      label: "Live",
      group: "Status",
      on: true,
      title: "Whether this page's own stream to the panel is live, reconnecting or offline.",
    },
    {
      name: "running",
      label: "Running",
      group: "Status",
      on: true,
      title: "How many agent conversations are running right now, on the board this page is drawing.",
    },
    {
      name: "projects",
      label: "Projects",
      group: "Status",
      on: true,
      title: "The live count of projects on this board - what the table is actually showing - never the configured fallback list the server reports before discovery has run.",
    },
    {
      name: "pool",
      label: "Run pool",
      group: "Telemetry",
      on: false,
      title: "Run slots in use out of the scan threads the panel will start: pool 2/6 means two runs going and six places for them.",
    },
    {
      name: "conversations",
      label: "Conversations",
      group: "Telemetry",
      on: false,
      title: "How many agent conversations this board holds, running or settled. The panel's own assistant seat is not counted as a board agent.",
    },
    {
      name: "rowWrites",
      label: "Row writes",
      group: "Telemetry",
      on: false,
      title: "The panel writing its own rows, per second, over its last one-minute sample - not the provider's pace. A sample older than its window says when it was taken, and the line beside it is the served history.",
    },
    {
      name: "turns",
      label: "Turn pace",
      group: "Telemetry",
      on: false,
      title: "The provider's own pace, not the panel's activity: median and p95 of the gap from a tool result to the next tool call, pooled over the live runs and served with the jobs.",
    },
    {
      name: "version",
      label: "Version",
      group: "Build",
      on: false,
      title: "The panel build this page was served by, read from its version.",
    },
    {
      name: "cadence",
      label: "Scan cadence",
      group: "Build",
      on: false,
      title: "How often the panel re-reads the cheap fields, how often it re-reads verdicts and pull requests, and whether it refreshes only what is on screen.",
    },
    {
      name: "threads",
      label: "Scan threads",
      group: "Build",
      on: false,
      title: "The number of scan threads the panel runs - the same setting the run pool is measured against.",
    },
    {
      name: "host",
      label: "Host",
      group: "Build",
      on: false,
      title: "The host the panel is running on, as its config names it.",
    },
  ];

  const NAMES = STATS.map((s) => s.name);
  const BY_NAME = new Map(STATS.map((s) => [s.name, s]));
  const GROUPS = ["Status", "Telemetry", "Build"];
  // The names that are on for a reader who has never opened Display. Spelled out rather than derived, because this
  // list is the reader's decision (queue row 1391) and a later default change should be a visible edit to it.
  const DEFAULTS = ["live", "running", "projects"];

  const known = new Set(NAMES);

  // What one stat's default is, for a name this module knows. An unknown name is not a stat at all.
  function defaultOn(name) {
    return DEFAULTS.includes(name);
  }

  /**
   * The record a browser holds, normalised: `off` is a Set of names this reader turned off and `known` is the
   * catalog the record was written against. Anything unreadable, absent or written by a build this one does not
   * recognise answers the empty record - which reads as the defaults, never as an error the page has to catch.
   * `storage` is passed in rather than read off a global, which is what keeps this file importable by a server test
   * with no DOM.
   */
  function read(storage) {
    // NO RECORD IS NOT "NOTHING IS OFF": it is "this browser has answered nothing yet", so no name is known and
    // every one of them takes its DEFAULT. That distinction is the whole reason `known` exists.
    const empty = { off: new Set(), known: new Set() };
    let raw;
    try {
      raw = storage && typeof storage.getItem === "function" ? storage.getItem(KEY) : null;
    } catch {
      return empty;
    }
    if (raw == null || raw === "") return empty;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return empty;
    }
    // An ARRAY is the shape a hand-edit or a future paste might use: it can only be the off list, and a name it does
    // not mention keeps its default rather than being guessed on.
    if (Array.isArray(parsed)) parsed = { off: parsed, known: parsed };
    if (!parsed || typeof parsed !== "object") return empty;
    const offList = Array.isArray(parsed.off) ? parsed.off : [];
    // A record with no `known` list is read as "the names it mentions, plus the defaults it implies": the names in
    // its off list are off, the default-on names are on unless listed, and everything else keeps its default.
    const knownList = Array.isArray(parsed.known) ? parsed.known : [...offList, ...DEFAULTS];
    return {
      off: new Set(offList.filter((n) => known.has(n))),
      known: new Set(knownList.filter((n) => known.has(n))),
    };
  }

  /**
   * One stat's state, as this browser holds it. A name the stored record has never seen takes its DEFAULT: that is
   * the sentence the row is about, and it is why the record carries `known`.
   */
  function on(name, record) {
    if (!known.has(name)) return false;
    const off = record && record.off instanceof Set ? record.off : new Set();
    const seen = record && record.known instanceof Set ? record.known : new Set(known);
    if (!seen.has(name)) return defaultOn(name);
    return !off.has(name);
  }

  /** The names that are ON, in catalog order - the bar's own list. */
  function onNames(record) {
    return NAMES.filter((name) => on(name, record));
  }

  /** The names that are OFF, in catalog order - the popover's "hidden here" half is not needed, but the test is. */
  function offNames(record) {
    return NAMES.filter((name) => !on(name, record));
  }

  /**
   * Store the reader's choice: `names` are the ones ON. The OFF set is derived, and the catalog at this moment is
   * written beside it so a name no record has seen reads its default. A browser that refuses the write still
   * answers the record it would have stored - the press is honoured for this page either way.
   */
  function write(storage, names) {
    const onSet = new Set(Array.isArray(names) ? names.filter((n) => known.has(n)) : []);
    const record = { off: new Set(NAMES.filter((n) => !onSet.has(n))), known: new Set(known) };
    const payload = JSON.stringify({ off: offNames(record), known: NAMES });
    try {
      if (storage && typeof storage.setItem === "function") storage.setItem(KEY, payload);
    } catch {
      /* the page keeps the record it just built */
    }
    return record;
  }

  /** A fresh record with nothing off and every name known: the defaults, without touching storage. */
  function defaults() {
    return { off: new Set(NAMES.filter((n) => !defaultOn(n))), known: new Set(known) };
  }

  function label(name) {
    return BY_NAME.has(name) ? BY_NAME.get(name).label : name;
  }

  function group(name) {
    return BY_NAME.has(name) ? BY_NAME.get(name).group : "";
  }

  function title(name) {
    return BY_NAME.has(name) ? BY_NAME.get(name).title : "";
  }

  const esc = (text) =>
    String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  /**
   * One Settings > Display row per stat. The checkbox carries the name in `data-top-stat-setting`, and its id is
   * derived from it, so the wiring in app.js reads the name off the node without a second list. `checked` is not in
   * the markup: app.js paints it from the stored record, so a saved choice is the only thing that draws a tick.
   */
  function settingsRowsHtml() {
    return STATS.map(
      (s) =>
        `<label class="settings-row settings-check" for="top-stat-${s.name}" data-top-stat-row="${s.name}" title="${esc(`${s.title} Shown on the header bar when this is on; every stat is always listed in the bar's chevron. Saved in this browser.`)}">` +
        `<span>${esc(s.label)} <span class="settings-info">\u24d8</span></span>` +
        `<input id="top-stat-${s.name}" type="checkbox" data-top-stat-setting="${s.name}">` +
        `</label>`,
    ).join("");
  }

  /**
   * The popover's body: the three groups in order, one row per stat with its label and an empty value slot. Every
   * one of the eleven is in here whichever ones the bar is drawing - that is the point of the popover, and a stat
   * that is off is still a number the reader can read. The row-write row carries the same sparkline the bar's slot
   * does (`#pop-spark`), drawn only while the popover is open.
   */
  function popoverHtml() {
    return GROUPS.map((g) => {
      const rows = STATS.filter((s) => s.group === g)
        .map((s) => {
          const spark =
            s.name === "rowWrites"
              ? `<svg id="pop-spark" class="stream-spark" viewBox="0 0 96 14" width="96" height="14" aria-hidden="true" focusable="false" hidden></svg>`
              : "";
          return (
            `<div class="ts-row" data-top-stat-pop-row="${s.name}" title="${esc(s.title)}">` +
            `<span class="ts-label">${esc(s.label)}</span>` +
            `<span class="ts-value mono" data-top-stat-pop="${s.name}"></span>${spark}` +
            `</div>`
          );
        })
        .join("");
      return `<div class="ts-group" data-top-stat-group="${esc(g)}"><div class="ts-group-head">${esc(g)}</div>${rows}</div>`;
    }).join("");
  }

  const api = {
    KEY,
    STATS,
    NAMES,
    GROUPS,
    DEFAULTS,
    defaultOn,
    read,
    on,
    onNames,
    offNames,
    write,
    defaults,
    label,
    group,
    title,
    settingsRowsHtml,
    popoverHtml,
  };

  root.wtTopStats = api;
  if (typeof module === "object" && module && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
