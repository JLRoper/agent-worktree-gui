// WHAT THE PAGE SAID — AND WHAT IT KEPT AFTER THE TAB WAS GONE.
//
// Two jobs, one recorder, because a second recorder would wrap the console twice:
//
//   1. CAPTURE. Console warnings/errors and uncaught errors are kept in a sessionStorage ring (so a reload in the
//      same tab keeps them) and POSTed to the panel as they happen, where lib/client-log.js keeps a bounded ring
//      that GET /api/diagnostics serves. That is the half that survives the tab: the tab that felt a freeze is
//      usually the tab that was reloaded before anyone could open devtools. The recorder's own `[wag perf]` detail
//      lines stay in this tab: they are a diagnostic of the detail mode, not an app warning, and shipping them
//      filled the server ring with them.
//   2. PERF, OPT-IN. With `?perf=1` the recorder also watches navigation timing, long tasks, /api/* fetches and the
//      event stream, and prints one `[wag perf]` line per breach. This half is a debug switch, not a feature: a
//      normal tab does not pay the observers' costs.
//
// Read it from the page's console:
//
//   __wagPerf.summary()   the shape below: errors, console, navigations, long tasks, slow APIs, streams
//   __wagPerf.logs()      the console warnings/errors this tab recorded
//   __wagPerf.dump()      the whole record, JSON-clean
//   __wagPerf.ship()      post anything still waiting now (normally automatic: 1.5 s after an entry, and on pagehide)
//   __wagPerf.clear()     start over
//
// Nothing here changes behaviour and nothing here talks to the server except the recorder's own POST. The POST itself
// never logs: a recorder that breaks the page is worse than no recorder.
(function () {
  // A shell that names the recorder twice (an old cached tag plus the current one) must not wrap console twice.
  if (window.__wagPerf) return;

  const KEY = "wag.perf.v1";
  const LONG_TASK_MS = 250;
  const SLOW_API_MS = 1000;
  const KEEP_NAVIGATIONS = 4;
  const KEEP_CONSOLE = 60;
  const SHIP_PATH = "/api/client-log";
  const SHIP_BATCH = 20;
  const SHIP_DELAY_MS = 1500;
  const SHIP_PENDING_MAX = 200;
  const TEXT_MAX = 300;
  const DETAIL = new URLSearchParams(location.search).get("perf") === "1";

  function empty() {
    return { startedAt: Date.now(), navs: [], long: [], api: [], streams: [], errors: [], console: [] };
  }
  function load() {
    try {
      const raw = sessionStorage.getItem(KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && Array.isArray(parsed.navs)) {
        if (!Array.isArray(parsed.console)) parsed.console = [];
        return parsed;
      }
    } catch {
      /* a corrupt record is no record */
    }
    return empty();
  }

  const rec = load();
  let saveTimer = null;
  function save(now = false) {
    if (!now && saveTimer) return;
    if (!now) {
      saveTimer = setTimeout(() => {
        saveTimer = null;
        save(true);
      }, 1000);
      return;
    }
    try {
      sessionStorage.setItem(KEY, JSON.stringify(rec));
    } catch {
      /* a full or blocked sessionStorage costs the record, never the page */
    }
  }

  const round = (n) => Math.round(Number(n) || 0);

  // ---- shipping: the entries the tab would otherwise lose ------------------------------------------------
  let pending = [];
  let shipTimer = null;
  let shipping = false;
  let shipped = 0;
  let shipDropped = 0;

  function bodyOf(list) {
    // The query is dropped: `?perf=1` is a flag, and a token could ride the same string in another deployment.
    return JSON.stringify({ page: location.pathname, entries: list });
  }

  function sendNow(list, useBeacon) {
    if (!list.length) return Promise.resolve(true);
    const body = bodyOf(list);
    if (useBeacon && typeof navigator.sendBeacon === "function") {
      try {
        if (navigator.sendBeacon(SHIP_PATH, new Blob([body], { type: "application/json" }))) {
          shipped += list.length;
          return Promise.resolve(true);
        }
      } catch {
        /* fall through to fetch */
      }
    }
    if (typeof fetch !== "function") return Promise.resolve(false);
    return fetch(SHIP_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    })
      .then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        shipped += list.length;
        return true;
      })
      .catch(() => false);
  }

  function flush(useBeacon = false) {
    if (shipping || !pending.length) return Promise.resolve(!pending.length);
    const batch = pending.slice(0, SHIP_BATCH);
    pending = pending.slice(batch.length);
    shipping = true;
    return sendNow(batch, useBeacon).then(
      (ok) => {
        shipping = false;
        if (!ok) {
          pending = batch.concat(pending).slice(0, SHIP_PENDING_MAX);
        } else if (pending.length) {
          queueShip();
        }
        return ok;
      },
      () => {
        shipping = false;
        pending = batch.concat(pending).slice(0, SHIP_PENDING_MAX);
        return false;
      },
    );
  }

  function queueShip() {
    if (shipTimer) return;
    shipTimer = setTimeout(() => {
      shipTimer = null;
      flush(false);
    }, SHIP_DELAY_MS);
  }

  function safeText(value) {
    if (typeof value === "string") return value;
    if (value instanceof Error) return `${value.name}: ${value.message}`;
    try {
      return JSON.stringify(value);
    } catch {
      try {
        return String(value);
      } catch {
        return "(unprintable)";
      }
    }
  }

  function capture(kind, level, parts) {
    const text = parts.map(safeText).join(" ").replace(/\s+/g, " ").trim().slice(0, TEXT_MAX);
    if (!text) return;
    const at = Date.now();
    if (kind === "console") {
      rec.console.push({ at, level, text });
      while (rec.console.length > KEEP_CONSOLE) rec.console.shift();
    } else {
      rec.errors.push({ at, text: kind === "rejection" ? `rejection: ${text}` : text });
      while (rec.errors.length > KEEP_CONSOLE) rec.errors.shift();
    }
    // The perf half's own one-line warnings are the tab's diagnostic, not the panel's record: they are already in
    // rec.long/rec.api and in rec.console, and shipping them filled the 200-entry server ring with 100% detail
    // chatter (200/200 on 2026-11-29). They stay in this tab; only app warnings and errors are shipped.
    const detail = kind === "console" && text.startsWith("[wag perf]");
    if (!detail) {
      pending.push({ kind, level, text });
      while (pending.length > SHIP_PENDING_MAX) {
        pending.shift();
        shipDropped += 1;
      }
    }
    save();
    if (!detail) queueShip();
  }

  // The console is wrapped before any app script runs (the tag is the shell's first script), so an app warning is
  // captured even when it fires during boot.
  for (const level of ["warn", "error"]) {
    const original = console[level];
    console[level] = function (...args) {
      try {
        capture("console", level, args);
      } catch {
        /* the page keeps working even if the recorder does not */
      }
      return original.apply(console, args);
    };
  }

  // ---- detail mode: what the page waited for ------------------------------------------------------------
  function firstPaint() {
    try {
      const paints = performance.getEntriesByType("paint") || [];
      const fcp = paints.find((p) => p.name === "first-contentful-paint") || paints[0];
      return fcp ? round(fcp.startTime) : "n/a";
    } catch {
      return "n/a";
    }
  }

  function recordNavigation() {
    const nav = (performance.getEntriesByType && performance.getEntriesByType("navigation")[0]) || null;
    const entry = {
      at: Date.now(),
      url: location.href,
      ttfb: nav ? round(nav.responseStart) : null,
      domReady: nav ? round(nav.domContentLoadedEventEnd) : null,
      load: nav ? round(nav.loadEventEnd) : null,
      previous: rec.navs.length ? rec.navs[rec.navs.length - 1] : null,
    };
    rec.navs.push(entry);
    while (rec.navs.length > KEEP_NAVIGATIONS) rec.navs.shift();
    const prev = entry.previous;
    if (prev) {
      const between = round(entry.at - prev.at);
      // The line a reader needs after a restart: how long the tab was away, and how long this load took to be usable.
      console.log(
        `[wag perf] reload after ${(between / 1000).toFixed(1)}s away - ttfb ${entry.ttfb}ms, first paint ${firstPaint()}ms, domReady ${entry.domReady}ms, load ${entry.load}ms`,
      );
      if (between >= 60000) console.warn(`[wag perf] the page was away for ${(between / 1000).toFixed(0)}s - that is the restart, not a slow render`);
    }
    save();
  }

  if (DETAIL) {
    recordNavigation();

    // ---- long tasks: the browser saying it could not respond ------------------------------------------------
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          const ms = round(e.duration);
          rec.long.push({ at: Date.now(), ms });
          while (rec.long.length > 200) rec.long.shift();
          if (ms >= LONG_TASK_MS) console.warn(`[wag perf] long task ${ms}ms - the tab was not answering`);
        }
        save();
      }).observe({ type: "longtask" });
    } catch {
      /* Safari and older Edge have no longtask observer; everything else here still records */
    }

    // ---- the reads the page waited on -----------------------------------------------------------------------
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          const name = String(e.name || "");
          if (!name.includes("/api/")) continue;
          const path = name.replace(location.origin, "").split("?")[0];
          const ms = round(e.duration);
          rec.api.push({ at: Date.now(), path, ms });
          while (rec.api.length > 300) rec.api.shift();
          if (ms >= SLOW_API_MS) console.warn(`[wag perf] ${path} took ${ms}ms`);
        }
        save();
      }).observe({ type: "resource" });
    } catch {
      /* no resource timing: the rest still records */
    }

    // ---- the stream: what a restart looks like from here -----------------------------------------------------
    const NativeEventSource = window.EventSource;
    if (typeof NativeEventSource === "function") {
      function WrappedEventSource(url, config) {
        const es = new NativeEventSource(url, config);
        const row = { url: String(url || ""), at: Date.now(), opened: false, errored: false, messages: 0, lastMessageAt: 0, worstGapMs: 0 };
        rec.streams.push(row);
        while (rec.streams.length > 20) rec.streams.shift();
        es.addEventListener("open", () => {
          row.opened = true;
          save();
        });
        es.addEventListener("error", () => {
          row.errored = true;
          console.warn("[wag perf] the stream dropped - the page will reconnect");
          save();
        });
        es.addEventListener("message", () => {
          const now = Date.now();
          if (row.lastMessageAt) row.worstGapMs = Math.max(row.worstGapMs, now - row.lastMessageAt);
          row.lastMessageAt = now;
          row.messages += 1;
        });
        return es;
      }
      WrappedEventSource.prototype = NativeEventSource.prototype;
      window.EventSource = WrappedEventSource;
    }
  }

  // ---- page errors, because a slow boot often has one behind it ------------------------------------------------
  window.addEventListener("error", (e) => {
    try {
      const where = e && e.filename ? ` (${String(e.filename).split("/").pop()}:${e.lineno || 0})` : "";
      const text = String((e && (e.message || (e.error && e.error.message))) || "error") + where;
      capture("error", "error", [text]);
    } catch {
      /* a malformed event is not a reason to break the page */
    }
  });
  window.addEventListener("unhandledrejection", (e) => {
    try {
      capture("rejection", "error", [e && e.reason]);
    } catch {
      /* see above */
    }
  });
  window.addEventListener("pagehide", () => {
    save(true);
    flush(true);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush(true);
  });

  // ---- what the reader (or an agent) reads ---------------------------------------------------------------------
  function summary() {
    const navs = rec.navs.slice(-2);
    const longTotal = rec.long.reduce((n, x) => n + x.ms, 0);
    const worstLong = rec.long.reduce((n, x) => Math.max(n, x.ms), 0);
    const slow = rec.api.filter((x) => x.ms >= SLOW_API_MS).sort((a, b) => b.ms - a.ms).slice(0, 5);
    const streams = rec.streams.slice(-2).map((s) => ({ opened: s.opened, errored: s.errored, messages: s.messages, worstGapMs: s.worstGapMs }));
    return {
      detail: DETAIL,
      navigations: navs,
      longTasks: rec.long.length,
      longTaskTotalMs: longTotal,
      worstLongTaskMs: worstLong,
      apiCalls: rec.api.length,
      slowestApis: slow,
      streams,
      errors: rec.errors.slice(-5),
      console: rec.console.slice(-5),
      shipped,
      pending: pending.length,
      shipDropped,
    };
  }

  window.__wagPerf = {
    summary,
    logs: () => rec.console.slice(),
    ship: () => flush(false),
    dump: () => JSON.parse(JSON.stringify(rec)),
    clear() {
      const fresh = empty();
      Object.keys(rec).forEach((k) => delete rec[k]);
      Object.assign(rec, fresh);
      pending = [];
      shipped = 0;
      shipDropped = 0;
      save(true);
    },
  };
})();
