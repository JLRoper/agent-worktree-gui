// board/deliver-popovers.js - the card's two deliverable lists: the files popup and the links popup behind
// a card's two buttons, the openers behind each row, and the forget that removes a row without touching the
// file. Cut out of public/app.js.
//
// WHY THIS FILE EXISTS. public/app.js is one lane of 12,445 lines, and
// docs/reports/appjs-seams-2026-12-24.html measures this band as rank 4 of the seams left in it: 403 lines
// and 24 top-level names, which is TWO blocks - the deliverable popovers and the stats row. The blocks
// share no name and neither reads the other, so the larger one moved here (237 lines, 15 names) and the
// stats row stayed in app.js for its own cut. It is a MOVE, not a module conversion - not one body was
// rewritten and not one call site was touched. The shape is cut 1's (public/board/banner.js), cut 3's
// (public/board/question.js), cut 5's (public/board/rate-history.js) and cut 6's
// (public/board/console-buffers.js): a classic script loaded before app.js, whose top-level declarations
// are page-wide, and one window.WMApp door in app.js that re-exports the same names.
//
// WHAT IS HERE
//
//   the split     cardDeliverableSplit narrows the page's ONE deliverables read (deliverFetch,
//                 public/board/deliver-rows.js) to this card's thread and merges it with the recorded
//                 write_file artifacts through public/core/card-deliverables.js, so the popup and the
//                 header list cannot disagree about a target, a title or a url.
//   the fallback  artifactsFor is that recorded-artifact list, deduped across the card's turns, and
//                 baseNameOf is the short name every banner on these paths prints.
//   the popup     artifactsPopHtml and artifactRowsHtml draw the two popovers from the shared row
//                 renderer (window.wtDeliverScopes.rowsHtml), renderArtifactsPop rebuilds one in place
//                 after a forget, and closeArtifactPops shuts every open popover.
//   the openers   openArtifact, openArtifactUrl, openQuestionFile, openDeliveredFile and
//                 openDeliveredLink hand a path, a url or a store seq to the panel's own open routes, and
//                 say a refusal, a focus and a reuse out loud rather than claiming a window nobody saw.
//   the forget    deleteArtifact removes a recorded artifact from the card, forgetDeliverable removes a
//                 DELIVERED row and never the file behind it, and deliverEntryBySeq is the store row a
//                 seq names.
//
// LOAD ORDER. public/index.html loads this file immediately before /app.js, which calls these names by
// bare name and re-exports them on window.WMApp.deliverPopovers. Nothing here runs at load: the 15
// declarations only declare, so the tag position costs nothing and nothing here waits on boot. The names
// it reads elsewhere (`state` from app.js and nine from other scripts: `esc` from /core/dom-format.js,
// `apiFetch` from /core/transport.js, `showBanner` from /board/banner.js, `deliver` from
// /deliverables.js, `deliverFetch` from /board/deliver-rows.js, `conversations` from /turns.js,
// `renderConversation` from /board/conversation.js, and the two globals wtCardDeliverables and
// wtDeliverScopes) are read at CALL time, after every script has loaded.
//
// WHAT MOVED, BYTE FOR BYTE: the 237 lines from the section header below through renderArtifactsPop's
// closing brace, LF sha256 5a855a63231049fe19108fde858e19c6e333669b635dfbfeb04151f4c5408e93 (CRLF in the
// checkout: 08a4eaae7838c80cec02ac5882f8c9c283b7eb88d53211b9dd20ef20adadfd0a). The one long dash in
// those bytes is the source's own, in the popup head's "newest last"; nothing written for this file has
// one.

// ---- the card's two deliverable lists -------------------------------------------------------
// The popup behind a card's files and links buttons answers from ONE conversation. Its primary source is the
// DELIVERABLES store, read once for the page by deliverFetch (public/board/deliver-rows.js) and narrowed here to
// this card's thread; the write_file artifacts the panel recorded live are the FALLBACK for a card old enough to
// have no DELIVER line. The merge itself is public/core/card-deliverables.js, so the rules (one row per target, the
// store winning, a URL only when delivered) are the same for every card and are tested without a browser.
function cardDeliverableSplit(conv) {
  const entries = typeof deliver === "undefined" || !deliver ? [] : deliver.entries || [];
  return window.wtCardDeliverables.merge(conv.thread, artifactsFor(conv), entries);
}

// The recorded artifacts this conversation produced - the write_file paths the panel saw live. Since the deliverable
// store landed this is the FALLBACK for a card with no DELIVER line; cardDeliverableSplit is what the popup reads.
function artifactsFor(conv) {
  const seen = new Map();
  for (const t of conv.turns) {
    for (const a of t.artifacts || []) {
      const key = String(a.path || a.url || "").toLowerCase();
      if (key && !seen.has(key)) seen.set(key, a);
    }
  }
  return [...seen.values()].sort((a, b) => (a.at || 0) - (b.at || 0));
}

function baseNameOf(p) {
  return String(p || "").split(/[\\/]/).pop();
}

function closeArtifactPops() {
  state.openArtifacts.clear();
  for (const pop of document.querySelectorAll("[data-artifacts-pop]")) pop.hidden = true;
}

async function openArtifact(path) {
  try {
    const r = await apiFetch("/api/open-path", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) showBanner(`open ${baseNameOf(path)}: ${d.error || `HTTP ${r.status}`}`);
  } catch (e) {
    showBanner(`open ${baseNameOf(path)}: ${e.message}`);
  }
}

async function openArtifactUrl(url) {
  try {
    const r = await apiFetch("/api/open-url", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) showBanner(`open ${url}: ${d.error || `HTTP ${r.status}`}`);
  } catch (e) {
    showBanner(`open ${url}: ${e.message}`);
  }
}

async function openQuestionFile(target, base = "") {
  try {
    const r = await apiFetch("/api/open-file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The base rides WITH the path: a relative target is resolved against the asking turn's tree and never against
      // the panel's own cwd, and the route refuses to guess when the base is missing.
      body: JSON.stringify(base ? { path: target, base } : { path: target }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      showBanner(`open ${target}: ${d.error || `HTTP ${r.status}`}`);
      return;
    }
    // A CLICK ON A FILE THAT IS ALREADY UP IS A REQUEST TO READ IT, and the route now does one of three things: bring
    // the window that already has it to the front (`focus`), launch the URL again when no window can be raised
    // (`reopen`, a new tab), or - on a server from before this - answer `reused`, which is said as it always was.
    // Everything else stays silent: the tab that appears IS the answer, and a banner for every link is noise.
    if (d.open === "focus") {
      showBanner("brought the open tab to the front");
    } else if (d.open === "reopen") {
      showBanner("opened again in a new tab");
    } else if (d.reused) {
      const s = Math.max(1, Math.round((Number(d.ageMs) || 0) / 1000));
      const age = s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
      showBanner(`already open in ${d.opener || "your browser"} ${age} ago - not opened again, this click started nothing`);
    }
  } catch (e) {
    showBanner(`open ${target}: ${e.message}`);
  }
}

async function deleteArtifact(thread, key) {
  try {
    const r = await apiFetch("/api/jobs/artifact/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) showBanner(`delete: ${d.error || `HTTP ${r.status}`}`);
    renderArtifactsPop(thread);
  } catch (e) {
    showBanner(`delete: ${e.message}`);
  }
}

// The store's row for a seq, as the page last read it. The open and the forget both act on the seq and nothing else:
// the route reads the target out of the store, so the page never sends a path back.
function deliverEntryBySeq(seq) {
  const want = Number(seq);
  const entries = typeof deliver === "undefined" || !deliver ? [] : deliver.entries || [];
  return entries.find((e) => Number(e.seq) === want) || null;
}

// A delivered link: a tab in the reader's own browser, opened inside the click. There is no request between the
// press and window.open, because an await before it is a tab the browser blocks. A blocked tab falls back to the
// panel's own launcher, the same last door /api/deliverables/open uses for a link.
function openDeliveredLink(url) {
  const tab = window.open(String(url), "_blank");
  if (tab) {
    try {
      tab.opener = null;
    } catch {
      /* a cross-origin tab is already its own */
    }
    return;
  }
  void openArtifactUrl(String(url));
}

// A delivered file: the store's own open path, by seq. A file the panel itself serves (one under public/) has a URL
// and opens as a tab; anything else goes to POST /api/deliverables/open, which hands it to the OS. The route's
// refusal is said in a banner, and a REUSE says so instead of claiming a second window.
async function openDeliveredFile(seq) {
  const entry = deliverEntryBySeq(seq);
  if (entry && entry.href) {
    openDeliveredLink(entry.href);
    return;
  }
  try {
    const r = await apiFetch("/api/deliverables/open", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seq: Number(seq) }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      showBanner(`open deliverable ${seq}: ${d.error || `HTTP ${r.status}`}`);
      if (r.status === 404) void deliverFetch({ quiet: true });
      return;
    }
    if (d.url) {
      openDeliveredLink(d.url);
      return;
    }
    // The same three answers the card's other opener reads: a focus raised the window that already had the file, a
    // reopen launched the URL again because no window could be raised, and `reused` is a server from before this.
    if (d.open === "focus") {
      showBanner("brought the open tab to the front");
    } else if (d.open === "reopen") {
      showBanner("opened again in a new tab");
    } else if (d.open === "reused" || d.reused) {
      const s = Math.max(1, Math.round((Number(d.ageMs) || 0) / 1000));
      const age = s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
      showBanner(`already open in ${d.opener || "your browser"} ${age} ago - not opened again, this click started nothing`);
    }
  } catch (e) {
    showBanner(`open deliverable ${seq}: ${e.message}`);
  }
}

// The x on a DELIVERED row: forget the row, never the file. The store is what changes; the report on disk is the
// reader's and survives this press. deliverFetch is the page's ONE store read, so both popups and the card's count
// repaint from what the store now answers.
async function forgetDeliverable(thread, seq) {
  try {
    const r = await apiFetch("/api/deliverables/forget", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seq: Number(seq) }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      showBanner(`remove deliverable ${seq}: ${d.error || `HTTP ${r.status}`}`);
      return;
    }
    await deliverFetch({ quiet: true });
    renderArtifactsPop(thread);
  } catch (e) {
    showBanner(`remove deliverable ${seq}: ${e.message}`);
  }
}

// One row per deliverable, from either source, drawn by ONE component. A delivered row is the mini copy of the header
// list's row (public/core/deliver-scopes.js rowHtml): the kind glyph, the title as its one Open control, the path or
// url under it, the agent and the age, then copy and the x that forgets the ROW. The rendered markup is the shared
// module's, so the popup and the header list cannot drift apart; the recorded write_file artifact keeps the old row
// it always had, because an artifact has a path to open and a file to delete and no delivery to forget.
function artifactRowsHtml(list) {
  return window.wtDeliverScopes.rowsHtml(list);
}

function artifactsPopHtml(thread, list, openAt, kind) {
  const position = openAt ? ` style="left:${openAt.left}px; top:${openAt.top}px"` : "";
  const hidden = openAt ? "" : " hidden";
  const what = kind === "url" ? "link" : "file";
  // NO COUNT IN THE HEAD. The list is a narrowed view of the one deliverables list, and a number here would be a
  // second ledger beside the rows themselves; the head says what the list is and which way it runs.
  return `<div class="artifacts-pop" data-artifacts-pop="${esc(thread)}" data-artifacts-kind="${esc(kind)}"${hidden}${position}>
      <div class="ap-head mono dimmer">${what}s - newest last</div>
      ${artifactRowsHtml(list)}
    </div>`;
}

// Rebuild one popup in place (after a forget, or a confirmation was cancelled) without touching the card.
function renderArtifactsPop(thread) {
  const conv = conversations().find((c) => c.thread === thread);
  if (!conv) return;
  const { files, urls } = cardDeliverableSplit(conv);
  for (const [kind, list] of [["file", files], ["url", urls]]) {
    const pop = document.querySelector(
      `[data-artifacts-pop="${CSS.escape(thread)}"][data-artifacts-kind="${kind}"]`,
    );
    if (!pop) continue;
    if (!list.length) {
      pop.hidden = true;
      pop.innerHTML = "";
      continue;
    }
    const what = kind === "url" ? "link" : "file";
    pop.innerHTML = `<div class="ap-head mono dimmer">${list.length} ${what}${list.length === 1 ? "" : "s"} — newest last</div>${artifactRowsHtml(list)}`;
  }
  // The buttons carry the counts, so the card itself has to be redrawn for them to move down.
  renderConversation(thread);
}
