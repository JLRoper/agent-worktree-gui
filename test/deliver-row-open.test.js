// THE ROW A DELIVERY DRAWS, and the three narrowings between it and the reader - as pure answers, no browser.
//
// The defect this file pins, in the order the row names it: a delivered report (a `file` whose target sits in a
// worktree or under a project root) is IN the store and IS answered by GET /api/deliverables, and the reader still
// could not get at it. Two things had to be true for that, and both are measured here rather than assumed:
//
//   1. THE ROW MUST BE OPENABLE WITH NO URL. server.js `deliverableHref` answers a URL only for a target under the
//      panel's own PUBLIC_DIR, so every file in a worktree or under a project root comes back with `href: null`
//      (measured on the live panel 2026-12-15: 163 of 200 rows). The row therefore opens through the store's own
//      route, POST /api/deliverables/open {seq} - never through an href the page would have to invent, and never by
//      sending a path back.
//   2. EVERY NARROWING MUST KEEP IT. The header popover narrows by kind chip and by the text box; a scope narrows by
//      task, thread or the board. Each is driven here against the same fresh file row, so a later change that makes
//      one of them drop a file row is a failing test rather than a list the reader cannot find a report in.
//
// The row shape is also asserted here: title, project, task, thread and size. Those are the facts a reader finds a
// delivery BY, and three of them (task, thread, size) were recorded at harvest and never drawn.
import assert from "node:assert/strict";
import test from "node:test";

await import("../public/core/deliver-scopes.js");
await import("../public/core/deliver-kinds.js");
const scopes = globalThis.wtDeliverScopes;
const kinds = globalThis.wtDeliverKinds;

const esc = (value) =>
  String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// The row the defect was reported with: a delivered HTML report in a worktree, seq 41 so a failure names a number a
// human can look for. `href: null` is not a fixture convenience - it is what the route answers for this target. The
// path is a POSIX one on purpose: no folder on this machine is named in a committed file, and the row code only ever
// reads the tail of it.
const FILE_ROW = {
  seq: 41,
  kind: "file",
  target: "/srv/projects/ai-development-factory/docs/reports/java-pack-real-run-2026-12-15.html",
  title: "The run report: S400 writes the .profile block, G80 accepts, S401 refuses",
  at: "2026-12-15T23:06:02.889Z",
  project: "ai-development-factory",
  treePath: "/srv/projects/ai-development-factory",
  branch: "20261215_1739_ASSISTANT-2_adfJavaRunReal",
  jobId: "46941a0f",
  task: "assistant-2#1110",
  thread: "wtgui-read-row-1110-in-assistant-2-113ee5",
  turn: 1,
  agent: "Read row 1110 and pipeline S400/S401",
  bytes: 27106,
  mtimeMs: 1797375392145,
  missingAt: null,
  href: null,
};

// A stub pair for the two doors the open uses: the room's own route (apiFetch) and the tab (window.open).
function stubbedOpen(t) {
  const calls = { posts: [], tabs: [] };
  const hadFetch = Object.prototype.hasOwnProperty.call(globalThis, "apiFetch");
  const hadOpen = Object.prototype.hasOwnProperty.call(globalThis, "open");
  const beforeFetch = globalThis.apiFetch;
  const beforeOpen = globalThis.open;
  globalThis.apiFetch = async (url, options = {}) => {
    calls.posts.push({ url, method: options.method, body: options.body ? JSON.parse(options.body) : null });
    return {
      ok: true,
      status: 200,
      json: async () => ({ ok: true, kind: "file", open: "handler", opener: "msedge.exe", via: "default browser", fallback: 0 }),
    };
  };
  globalThis.open = (url, target) => {
    calls.tabs.push({ url, target });
    return { opener: null };
  };
  t.after(() => {
    if (hadFetch) globalThis.apiFetch = beforeFetch;
    else delete globalThis.apiFetch;
    if (hadOpen) globalThis.open = beforeOpen;
    else delete globalThis.open;
  });
  return calls;
}

// 1. A file row with no href still hands the reader a control that opens it - and the control names the SEQ, the one
//    thing the page is allowed to send back.
test("a file row with a null href is openable, and its control names the row's seq", () => {
  assert.equal(FILE_ROW.href, null, "the fixture is the measured case: an unserved file has no URL");
  const card = scopes.rowHtml(FILE_ROW, esc, "card");
  assert.match(card, /data-open-deliverable="41"/, "a card's row opens by seq");
  assert.doesNotMatch(card, /href=/, "no URL is invented for a file the panel does not serve");
  assert.match(card, /class="ap-name ds-title"/, "the title is the one Open control");

  const panel = scopes.rowHtml(FILE_ROW, esc, "panel");
  assert.match(panel, /data-scope-open="41"/, "the floating list opens by seq too");
  assert.doesNotMatch(panel, /href=/, "and it invents no URL either");
  assert.match(panel, /The run report: S400 writes the \.profile block, G80 accepts, S401 refuses/, "the title is the row's name");
});

// 2. The open itself, in both directions: a row the panel SERVES opens a tab in the click and asks the route for
//    nothing; a row it does not serve posts its seq and opens no tab of its own.
test("Open posts the seq for a null-href row and opens a tab only when the store has a URL", async (t) => {
  const calls = stubbedOpen(t);
  scopes.setList({ entries: [FILE_ROW], seenSeq: 41, scopes: {} });

  assert.equal(await scopes.openRow(41), true, "the press reports what happened");
  assert.equal(calls.posts.length, 1, "one request, to one route");
  assert.equal(calls.posts[0].url, "/api/deliverables/open");
  assert.equal(calls.posts[0].method, "POST");
  assert.deepEqual(calls.posts[0].body, { seq: 41 }, "the page sends the seq and nothing else");
  assert.equal(calls.tabs.length, 0, "the route names the browser; the page does not open a blank tab first");

  // The served-file half, unchanged: a target under the panel's public/ has an href and opens as a tab, with no
  // request at all (an await before window.open is a popup the browser blocks).
  const served = { ...FILE_ROW, seq: 42, target: "/srv/panel/public/report.html", href: "/report.html" };
  scopes.setList({ entries: [served], seenSeq: 42, scopes: {} });
  assert.equal(await scopes.openRow(42), true);
  assert.deepEqual(calls.tabs, [{ url: "/report.html", target: "_blank" }], "the store's URL, in the click");
  assert.equal(calls.posts.length, 1, "no second request for a row that has a URL");

  // A LINK row is the third kind, and it keeps working exactly as it did: its href is the URL the store recorded.
  const link = { ...FILE_ROW, seq: 43, kind: "link", target: "https://example.test/run/7", href: "https://example.test/run/7" };
  scopes.setList({ entries: [link], seenSeq: 43, scopes: {} });
  assert.equal(await scopes.openRow(43), true);
  assert.deepEqual(calls.tabs[1], { url: "https://example.test/run/7", target: "_blank" });
  assert.equal(calls.posts.length, 1, "a link never reaches the route");
});

// 3. The row's meta line: the facts a reader finds a delivery by. Every field is optional, so a row that has none of
//    them (a card's recorded write_file artifact) prints what it always printed rather than a run of separators.
test("a row carries its title, project, task, thread and size - and prints nothing for a field it does not have", () => {
  assert.equal(scopes.metaText(FILE_ROW), "Read row 1110 and pipeline S400/S401 \u00b7 ai-development-factory \u00b7 assistant-2#1110 \u00b7 wtgui-read-row-1110-in-assist\u2026 \u00b7 26 KB");
  assert.equal(scopes.sizeText(27106), "26 KB");
  assert.equal(scopes.sizeText(8942), "9 KB");
  assert.equal(scopes.sizeText(700), "700 B");
  assert.equal(scopes.sizeText(2 * 1024 * 1024), "2.0 MB");
  assert.equal(scopes.sizeText(null), "", "an artifact row has no size and prints none");
  assert.equal(scopes.sizeText(undefined), "");
  assert.equal(scopes.threadText("t-1110"), "t-1110", "a short thread is kept whole");
  assert.equal(scopes.threadText(FILE_ROW.thread).length, 30, "a long one keeps its head, which is the part that identifies it");
  assert.equal(scopes.metaText({ kind: "file", target: "x.md" }), "", "nothing recorded, nothing claimed");

  const html = scopes.rowHtml(FILE_ROW, esc, "panel");
  assert.match(html, /class="ds-target mono" title="[^"]*java-pack-real-run-2026-12-15\.html"/, "the path rides on the target line");
  assert.match(html, /class="ds-meta" title="thread wtgui-read-row-1110-in-assistant-2-113ee5 \u00b7 task assistant-2#1110"/, "the whole thread and task ride on the meta line's title");
});

// 4. THE NARROWINGS. One fresh file row, driven through each control the reader can leave in a narrowing state: the
//    kind chips, the text box, and each scope. Every one of them keeps the row; the two that do not are the reader
//    switching the file kind OFF and a query that answers nothing, and both say so on the list.
test("each narrowing keeps a fresh file row at board scope", () => {
  const rows = [FILE_ROW];

  // the chips: nothing off is every row; the file chip off is the only narrowing that hides this row, and it says so
  assert.deepEqual(kinds.visible(rows, { query: "", off: [] }).map((r) => r.seq), [41], "no chip pressed: the row is in the list");
  assert.deepEqual(kinds.visible(rows, { query: "", off: ["link", "image"] }).map((r) => r.seq), [41], "link and image off leave the file row");
  assert.deepEqual(kinds.visible(rows, { query: "", off: ["file"] }), [], "the file chip off hides it - the one state that does");
  assert.equal(kinds.emptyText({ query: "", off: ["link", "image", "file"] }), "every kind is switched off — press a chip to see those rows again.");
  assert.equal(kinds.chipTitle("file", ["file"]), "show files — they are hidden now", "and the chip says how to get it back");

  // the text box: a query the title answers, a query the target answers, and the row's own name
  assert.deepEqual(kinds.visible(rows, { query: "run report" }).map((r) => r.seq), [41], "the title matches");
  assert.deepEqual(kinds.visible(rows, { query: "JAVA-PACK-REAL-RUN" }).map((r) => r.seq), [41], "the target matches, case-insensitively, without pressing a chip");
  assert.deepEqual(kinds.visible(rows, { query: "ai-development-factory" }).map((r) => r.seq), [41], "the project matches");
  assert.deepEqual(kinds.visible(rows, { query: "zzz-nothing" }), [], "a query nothing answers hides it, and the body says which");

  // the scopes: the board, the task it was delivered for, and the conversation that delivered it
  const board = scopes.scopeOf("board");
  assert.deepEqual(scopes.rowsFor(rows, board).map((r) => r.seq), [41], "board scope holds it");
  assert.deepEqual(scopes.rowsFor(rows, scopes.scopeOf("task:assistant-2#1110")).map((r) => r.seq), [41], "its own task holds it");
  assert.deepEqual(scopes.rowsFor(rows, scopes.scopeOf("session:wtgui-read-row-1110-in-assistant-2-113ee5")).map((r) => r.seq), [41], "its own conversation holds it");
  assert.deepEqual(scopes.rowsFor(rows, scopes.scopeOf("task:assistant-3#1110")), [], "another assistant's same number never does");
  assert.deepEqual(scopes.rowsFor([{ ...FILE_ROW, task: null }], scopes.scopeOf("task:assistant-2#1110")), [], "an unfiled row lives in the board list only");

  // and the count the panel prints is a count of what it is drawing
  assert.equal(scopes.countLine(scopes.searchRows(scopes.rowsFor(rows, board), "").length, scopes.rowsFor(rows, board).length, false), "1 row");
  assert.equal(scopes.countFor(board, { entries: rows }, ""), "1 row");
  assert.equal(scopes.countFor(board, { entries: rows }, "java-pack"), "1 of 1 row");

  // the row still paints with every narrowing at its default - the whole panel body, not just the row
  const body = scopes.panelBodyHtml(board, esc, { entries: rows }, "");
  assert.match(body, /data-scope-seq="41"/, "the board's body draws it");
  assert.doesNotMatch(body, /ds-empty/, "and it is not the empty sentence");
});

// 5. THE CLICK ON A FILE THAT IS ALREADY UP. It used to answer "already open, this click started nothing" - true, and
//    useless to a reader who wanted to READ the page. The route now decides one of three things and says which: a first
//    open is `launch`, a click whose window was raised is `focus` (nothing launched), and a click where no window could
//    be raised is `reopen` (the URL goes to the browser again, on a new tab). The page's own word for the first two is
//    the banner below, and lib/open-url.js is driven here with an injected raise so both halves are measured.
test("Open says which happened: the tab came to the front, or it opened again in a new tab", async (t) => {
  const said = [];
  const hadBanner = Object.prototype.hasOwnProperty.call(globalThis, "showBanner");
  const beforeBanner = globalThis.showBanner;
  const hadFetch = Object.prototype.hasOwnProperty.call(globalThis, "apiFetch");
  const beforeFetch = globalThis.apiFetch;
  globalThis.showBanner = (line) => said.push(String(line));
  t.after(() => {
    if (hadBanner) globalThis.showBanner = beforeBanner;
    else delete globalThis.showBanner;
    if (hadFetch) globalThis.apiFetch = beforeFetch;
    else delete globalThis.apiFetch;
  });
  const answer = (body) => {
    globalThis.apiFetch = async () => ({ ok: true, status: 200, json: async () => body });
  };

  scopes.setList({ entries: [{ ...FILE_ROW, href: null }], seenSeq: 41, scopes: {} });
  answer({ ok: true, kind: "file", open: "focus", opener: "msedge.exe", via: "default browser", ageMs: 166_000 });
  assert.equal(await scopes.openRow(41), true);
  assert.deepEqual(said, ["brought the open tab to the front"], "a raise is said as a raise");

  said.length = 0;
  answer({ ok: true, kind: "file", open: "reopen", opener: "msedge.exe", via: "default browser", ageMs: 166_000, focusWhy: "no browser window carried that title" });
  assert.equal(await scopes.openRow(41), true);
  assert.deepEqual(said, ["opened again in a new tab"], "and a relaunch says it opened another tab");

  said.length = 0;
  answer({ ok: true, kind: "file", open: "launch", opener: "msedge.exe", via: "default browser" });
  assert.equal(await scopes.openRow(41), true);
  assert.deepEqual(said, [], "a first open is silent - the window that appears is the answer");
});

// 6. THE LIBRARY'S THREE ANSWERS, with a raise injected: a raise launches NOTHING (one spawn, the first open), and a
//    raise that cannot find its window launches the remembered URL again - one argv element, no shell - and keeps the
//    first open's age, because that is when the file went on screen.
test("a raise launches nothing, and a failed raise opens the URL again", async () => {
  const { openFileWith, forgetOpenedFiles } = await import("../lib/open-url.js");
  forgetOpenedFiles();
  const spawned = [];
  const launch = (bin, args) => {
    spawned.push({ bin, args });
    return {
      once(event, fn) {
        if (event === "spawn") fn();
      },
      unref() {},
    };
  };
  const file = "/srv/t/docs/reports/report.html";
  const opts = { spawn: launch, platform: "linux", reuseMs: 60_000, log: () => {} };

  const first = await openFileWith(file, { ...opts, raise: async () => ({ focus: "raised", window: "Edge" }) });
  assert.equal(first.open, "launch", "a first open is a launch");
  assert.equal(first.reused, false);
  assert.equal(spawned.length, 1);

  const focused = await openFileWith(file, { ...opts, raise: async () => ({ focus: "raised", window: "The report - Edge", selected: true }) });
  assert.equal(focused.open, "focus", "the click that could raise the window is a focus");
  assert.equal(focused.opened, false, "and it started nothing");
  assert.equal(focused.reused, true, "the book mark still says when the file went up");
  assert.equal(spawned.length, 1, "a raise must not spawn a second window");
  assert.ok(focused.ageMs >= 0);

  const reopened = await openFileWith(file, { ...opts, raise: async () => ({ focus: "none", why: "no browser window carried that title" }) });
  assert.equal(reopened.open, "reopen", "no window to raise is a reopen");
  assert.equal(reopened.opened, true);
  assert.equal(reopened.reused, true);
  assert.equal(spawned.length, 2, "exactly one relaunch");
  assert.equal(spawned[1].bin, first.bin, "the launcher remembered from the first open");
  assert.match(String(spawned[1].args[0]), /^file:\/\//, "the file URL again, as one argv element");
  assert.equal(reopened.focusWhy, "no browser window carried that title", "the reason rides back to the row");
});

// 7. THE ROUTE HANDS BACK THE WORD THE OPEN DECIDED, and the three words exist in one place. A route that mapped a focus
//    to "handler" would leave the row saying "opened with msedge.exe" over a window it merely raised.
test("the route answers launch, focus or reopen - never a second vocabulary", async () => {
  const { readFileSync } = await import("node:fs");
  const server = readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const at = server.indexOf('route === "/api/deliverables/open"');
  assert.ok(at > 0, "POST /api/deliverables/open is wired");
  const block = server.slice(at, server.indexOf('route === "/api/worktree/delete"', at));
  assert.match(block, /open: opened\.open/, "the answer is the open's own word");
  assert.match(block, /openFileWith\(entry\.target/, "and it comes from the file ladder");
  const lib = readFileSync(new URL("../lib/open-url.js", import.meta.url), "utf8");
  for (const word of ['open: "launch"', 'open: "focus"', 'open: "reopen"']) {
    assert.ok(lib.includes(word), `${word} is one of the three answers`);
  }
  const focus = readFileSync(new URL("../lib/focus-window.js", import.meta.url), "utf8");
  assert.match(focus, /AppActivate/, "the window is raised through the shell's own activation");
  assert.match(focus, /TabItem/, "and the tab is found by its UI Automation name");
  assert.match(focus, /titleFromHtml/, "the needle is the document's own title");
});
