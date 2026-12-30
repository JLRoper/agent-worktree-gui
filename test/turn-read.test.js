// THE TURN HANDLE (queue row 1621): the chip's handle, the read behind it, and every refusal that keeps a silent empty
// answer from standing in for the turn.
//
// What these pin, in the order the row names them: the SCOPED handle (`@turn <jobId>:<lid>`, and a bare lid refused with
// the form spelled out); the PROJECTION (the run protocol and the reasoning dropped, every drawn line kept with its lid
// and its own text, byte for byte); the WINDOW (`?before=N&after=N` around the pinned lid, clamped to the turn, and the
// whole turn when neither is sent); the CAPS (lines and bytes, with `truncated`, the range actually returned and what was
// left out); the STUB the chip quotes (the turn's own first and last line, clipped); and the brief line an assistant
// reads.
//
// The chip's markup and the handle text are READ OUT of public/turns.js and public/board/conversation.js between their
// own markers, not copied here, so a change to the page's rule changes these answers. The press itself (a caret in a
// contenteditable box, a real click on a real button) is proved in tools/verify-turn-handle.mjs, which drives a live page.
import assert from "node:assert/strict";
import test from "node:test";

import {
  TURN_BOOKKEEPING,
  TURN_READ_BYTES,
  TURN_READ_EXAMPLE,
  TURN_READ_LINES,
  TURN_STUB_CHARS,
  clipStub,
  parseTurnHandle,
  projectLines,
  turnHandleLine,
  turnRead,
  turnStubRead,
} from "../lib/turn-read.js";
import { TURN_READ_PATH, createTurnReadRoutes } from "../routes/turn-read.js";
import { readSource, sliceRegion } from "../tools/panel-testkit.mjs";

// ---- the store's own shape: one job per turn, lines with lids ------------------------------------------------
const at = Date.UTC(2026, 11, 30, 9, 0);
const line = (lid, kind, text, extra = {}) => ({ lid, kind, text, at: at + lid, ...extra });
const job = (over = {}) => ({
  id: "55c62038",
  thread: "panel-assistant",
  turn: 7,
  status: "done",
  prompt: "reply to an older turn by handle",
  startedAt: new Date(at).toISOString(),
  endedAt: new Date(at + 60_000).toISOString(),
  lines: [
    line(81, "cmd", 'POST /v1/runs {"cwd":"…"}'),
    line(82, "init", "run_abc123"),
    line(83, "tool", "\u{1F4BB} terminal · npm run test:changed"),
    line(84, "tool-out", "\u21b3 terminal · 0 exit · 12.4s"),
    line(85, "think", "the gate is green, so the landing can start"),
    line(86, "text", "The gate is green.\nLanding now."),
    line(87, "dim", "wait: the gateway is quiet"),
    line(88, "text", "Landing now. Cleaning up the probe leftovers"),
    line(89, "result", "done · 12s · 186725 tok"),
  ],
  ...over,
});

const read = (over = {}, opts = {}) => turnRead({ raw: "55c62038:88", job: job(over), ...opts });

// ---- the handle's grammar ------------------------------------------------------------------------------------
test("the scoped handle is two keys, and a bare lid is refused by naming the form", () => {
  const ok = parseTurnHandle("55c62038:88");
  assert.equal(ok.ok, true);
  assert.equal(ok.jobId, "55c62038");
  assert.equal(ok.lid, 88);
  assert.equal(ok.handle, "55c62038:88");

  const bare = parseTurnHandle("88");
  assert.equal(bare.ok, false);
  assert.equal(bare.status, 404);
  assert.match(bare.body.message, /bare line id/);
  assert.match(bare.body.message, /<jobId>:<lid>/);
  assert.equal(bare.body.looked.handle, "88");

  for (const bad of ["", ":88", "55c62038:", "55c62038:0", "55c62038:88.2", "55c62038:-1", "55c62038:88x"]) {
    const out = parseTurnHandle(bad);
    assert.equal(out.ok, false, `${JSON.stringify(bad)} must not parse`);
    assert.equal(out.status, 404);
    assert.match(out.body.message, /<jobId>:<lid>/, `${JSON.stringify(bad)} must name the expected form`);
  }
});

test("the scoped form is what the handle carries, never a guessed job for a bare lid", () => {
  // A lid that exists in ANOTHER turn is still refused when the job is unknown: there is no fallback that looks the lid
  // up across the store (the steer's rule, and the reason the scope exists).
  const out = turnRead({ raw: "aaaaaaaa:88", job: null });
  assert.equal(out.ok, false);
  assert.equal(out.body.error, "unknown-turn");
  assert.match(out.body.message, /aaaaaaaa/);
  assert.match(out.body.message, /88/);
  assert.match(out.body.message, /never resolved against another turn/);
});

test("an unknown line answers 404 and names the lid and the turn's own range", () => {
  const out = turnRead({ raw: "55c62038:999999", job: job() });
  assert.equal(out.ok, false);
  assert.equal(out.body.error, "unknown-line");
  assert.match(out.body.message, /55c62038/);
  assert.match(out.body.message, /999999/);
  assert.match(out.body.message, /81\.\.89/);
});

test("a turn whose stored lines are all run protocol is a 404, never an empty success", () => {
  const out = turnRead({
    raw: "55c62038:81",
    job: job({ lines: [line(81, "cmd", "POST /v1/runs"), line(82, "init", "run_x"), line(83, "result", "done")] }),
  });
  assert.equal(out.ok, false);
  assert.equal(out.body.error, "no-lines");
  assert.match(out.body.message, /run protocol/);
});

// ---- the projection -----------------------------------------------------------------------------------------
test("the projection drops the run protocol and the reasoning, and keeps every drawn line byte for byte", () => {
  const { lines, dropped } = projectLines(job().lines);
  assert.deepEqual(
    lines.map((l) => l.lid),
    [83, 84, 86, 87, 88],
  );
  assert.deepEqual(dropped, { cmd: 1, init: 1, think: 1, result: 1 });
  assert.deepEqual(TURN_BOOKKEEPING, ["cmd", "init", "result"]);
  // The text is the line's OWN text: a multi-line answer keeps its newline, and nothing is re-wrapped or summarised.
  assert.equal(lines.find((l) => l.lid === 86).text, "The gate is green.\nLanding now.");
  assert.equal(lines.find((l) => l.lid === 83).text, "\u{1F4BB} terminal · npm run test:changed");
});

test("the read keeps the text and tool lines with their lids, and says what the projection dropped", () => {
  const out = read();
  assert.equal(out.ok, true);
  assert.deepEqual(out.body.lines.map((l) => l.lid), [83, 84, 86, 87, 88]);
  assert.deepEqual(droppedKinds(out.body), { cmd: 1, init: 1, think: 1, result: 1 });
  assert.equal(out.body.dropped.lines, 4);
  assert.equal(out.body.dropped.kinds.think, 1);
  // The 8-hex job id is what the handle names, and every line carries it, so a window can never be read as another turn.
  assert.equal(out.body.jobId, "55c62038");
  assert.ok(out.body.lines.every((l) => l.turn === "55c62038"));
});

const droppedKinds = (body) => body.dropped.kinds;

// ---- the archive does not reach the read (queue row 1627) ---------------------------------------------------
// The unattached card archives a released agent once its last turn ended more than two days ago (lib/jobs.js
// sweepUnattachedArchive). Archiving is a STAMP on the summary, not a delete: the record keeps its lines, and the card
// is off the list until the reader presses "show archived" - so the turn an assistant is asked about by handle is
// exactly the archived one. A stamped record therefore has to read like any other, and the answer must not start
// describing the archive either.
test("an ARCHIVED agent's turn still reads back line for line, and the answer says nothing about the archive", () => {
  const archived = job({
    id: "unatt-archived",
    thread: "unatt-archived",
    releasedAt: new Date(at - 3 * 86_400_000).toISOString(),
    archivedAt: new Date(at - 2 * 86_400_000).toISOString(),
  });
  const out = turnRead({ raw: "unatt-archived:88", job: archived });
  assert.equal(out.ok, true, "the read is a GET over the record; an archive is not a refusal");
  assert.equal(out.body.jobId, "unatt-archived");
  assert.equal(out.body.lid, 88);
  assert.deepEqual(out.body.lines.map((l) => l.lid), [83, 84, 86, 87, 88]);
  assert.equal(out.body.lines.find((l) => l.lid === 88).text, "Landing now. Cleaning up the probe leftovers");
  assert.equal(out.body.turn.status, "done");
  assert.equal(out.body.turn.endedAt, archived.endedAt, "the turn is described as the store holds it");
  // The stamps belong to the summary: nothing in the answer reports an archive, and the read writes neither field.
  assert.equal("archivedAt" in out.body.turn, false);
  assert.equal("releasedAt" in out.body.turn, false);
  assert.ok(archived.archivedAt, "the fixture really is an archived record");
  // The stub the chip quotes is the same read over the same handle, so a chip copied off an archived card still
  // resolves to that turn's own first and last drawn line.
  const stub = turnStubRead({ raw: "unatt-archived:88", job: archived });
  assert.equal(stub.ok, true);
  assert.equal(stub.body.stub.first.lid, 83, "the first drawn line, projected as on any other card");
  assert.equal(stub.body.stub.last.lid, 88);
});

// ---- the window ---------------------------------------------------------------------------------------------
test("with no window the whole turned turn is answered from its first drawn line, capped and honest", () => {
  const out = read();
  assert.equal(out.body.window.before, null);
  assert.equal(out.body.window.after, null);
  assert.equal(out.body.range.from, 83);
  assert.equal(out.body.range.to, 88);
  assert.equal(out.body.range.count, 5);
  assert.equal(out.body.range.turnLines, 5);
  assert.equal(out.body.truncated, false);
});

test("?before=1&after=1 answers the pinned lid and one line either side of it", () => {
  const out = read({}, { before: "1", after: "1" });
  assert.equal(out.body.window.before, 1);
  assert.equal(out.body.window.after, 1);
  assert.equal(out.body.window.anchorLid, 88);
  assert.deepEqual(out.body.lines.map((l) => l.lid), [87, 88]);
  // 88 is the last drawn line, so `after` is clamped at the turn's edge rather than reaching into the next turn.
  assert.equal(out.body.range.to, 88);
  assert.equal(out.body.truncated, false);
});

test("the window is clamped to the turn and the anchor is a lid, not an index", () => {
  const out = read({}, { before: "99", after: "99" });
  assert.equal(out.body.range.from, 83);
  assert.equal(out.body.range.to, 88);
  assert.equal(out.body.range.count, 5);
  // A lid that only exists as run protocol in the store still anchors, on the next drawn line, so a handle written
  // before a projection change answers instead of failing.
  const onDropped = turnRead({ raw: "55c62038:85", job: job(), before: "1", after: "1" });
  assert.equal(onDropped.ok, true);
  assert.equal(onDropped.body.window.anchorLid, 86);
  assert.deepEqual(onDropped.body.lines.map((l) => l.lid), [84, 86, 87]);
});

// ---- the caps -----------------------------------------------------------------------------------------------
const bigTurn = (n, size = 20) =>
  job({
    id: "bigturn1",
    lines: Array.from({ length: n }, (_, i) => line(1000 + i, "text", `line ${i} ${"x".repeat(size)}`)),
  });

test("a 2,000-line turn is capped in lines, and the answer says the range it returned and what it left out", () => {
  const out = turnRead({ raw: "bigturn1:1000", job: bigTurn(2000) });
  assert.equal(out.ok, true);
  assert.equal(out.body.lines.length, TURN_READ_LINES);
  assert.equal(out.body.truncated, true);
  assert.equal(out.body.range.from, 1000);
  assert.equal(out.body.range.to, 1000 + TURN_READ_LINES - 1);
  assert.equal(out.body.range.turnLines, 2000);
  assert.equal(out.body.omitted.lines, 2000 - TURN_READ_LINES);
  assert.equal(out.body.omitted.by, "lines");
  assert.equal(out.body.omitted.firstLid, 1000 + TURN_READ_LINES);
  assert.equal(out.body.omitted.lastLid, 2999);
  assert.equal(out.body.caps.lines, TURN_READ_LINES);
  assert.equal(out.body.caps.bytes, TURN_READ_BYTES);
});

test("bytes beat completeness: a turn of long lines stops on the byte ceiling, not the line ceiling", () => {
  const out = turnRead({ raw: "bigturn1:1000", job: bigTurn(300, 2000) });
  assert.equal(out.body.omitted.by, "bytes");
  assert.ok(out.body.lines.length < TURN_READ_LINES, `expected fewer than ${TURN_READ_LINES} lines, got ${out.body.lines.length}`);
  assert.ok(out.body.range.bytes <= TURN_READ_BYTES);
  assert.equal(out.body.truncated, true);
  assert.equal(out.body.omitted.bytes > 0, true);
});

test("a single line past the byte ceiling is left out and named, never half-written into the answer", () => {
  const out = turnRead({ raw: "bigturn1:1000", job: bigTurn(3, 30_000), caps: { bytes: 1000 } });
  assert.equal(out.body.lines.length, 0);
  assert.equal(out.body.truncated, true);
  assert.equal(out.body.omitted.lines, 3);
  assert.equal(out.body.omitted.by, "bytes");
});

// ---- the stub the chip quotes -------------------------------------------------------------------------------
test("the stub is the turn's own first and last drawn line, clipped", () => {
  const out = turnStubRead({ raw: "55c62038:88", job: job() });
  assert.equal(out.ok, true);
  assert.equal(out.body.stub.first.lid, 83);
  assert.equal(out.body.stub.last.lid, 88);
  assert.equal(out.body.stub.first.text, "\u{1F4BB} terminal · npm run test:changed");
  assert.equal(out.body.stub.last.text, "Landing now. Cleaning up the probe leftovers");
  assert.equal(out.body.stub.lines, 5);

  const long = clipStub(`${"word ".repeat(40)}end`);
  assert.equal(long.length, TURN_STUB_CHARS);
  assert.match(long, /\.\.\.$/);
  assert.equal(clipStub("  a\n\nb  "), "a b");
  // A quote inside the line cannot break the handle's own quoting: the page swaps it, and the stub itself is text.
  assert.equal(clipStub('he said "go"'), 'he said "go"');
});

// ---- the line an assistant reads ----------------------------------------------------------------------------
test("the brief line names the scoped handle and the panel's own read, on its own port", () => {
  assert.equal(TURN_READ_PATH, "/api/turn");
  assert.equal(TURN_READ_EXAMPLE, "/api/turn/<jobId>:<lid>?before=5&after=5");
  const line = turnHandleLine(8123);
  assert.match(line, /@turn <jobId>:<lid>/);
  assert.match(line, /GET http:\/\/127\.0\.0\.1:8123\/api\/turn\/<jobId>:<lid>\?before=5&after=5/);
  assert.match(line, /bare lid is refused/);
  assert.doesNotMatch(line, /[\u2014\u2013]/);
  // No port known is the panel's own default, never a URL with "undefined" in it.
  assert.match(turnHandleLine(0), /127\.0\.0\.1:7331/);
});

// ---- the route ----------------------------------------------------------------------------------------------
function routeHarness(jobs, config = {}) {
  const sent = [];
  const handlers = createTurnReadRoutes({
    jobs,
    config,
    sendJson: (res, status, body) => sent.push({ status, body }),
    authorised: () => true,
  });
  return {
    sent,
    async call(method, route, query = "") {
      const url = new URL(`${route}${query}`, "http://127.0.0.1:7331");
      const handled = await handlers({ method }, {}, route, url);
      return { handled, last: sent[sent.length - 1] || null };
    },
  };
}

test("the route answers a known handle, its window and its stub", async () => {
  const h = routeHarness({ get: (id) => (id === "55c62038" ? job() : null) });
  const plain = await h.call("GET", "/api/turn/55c62038:88");
  assert.equal(plain.handled, true);
  assert.equal(plain.last.status, 200);
  assert.equal(plain.last.body.handle, "55c62038:88");
  assert.deepEqual(plain.last.body.lines.map((l) => l.lid), [83, 84, 86, 87, 88]);

  const windowed = await h.call("GET", "/api/turn/55c62038:88", "?before=1&after=1");
  assert.equal(windowed.last.status, 200);
  assert.deepEqual(windowed.last.body.lines.map((l) => l.lid), [87, 88]);

  const stub = await h.call("GET", "/api/turn/55c62038:88", "?stub=1");
  assert.equal(stub.last.status, 200);
  assert.equal(stub.last.body.lines, undefined);
  assert.equal(stub.last.body.stub.last.lid, 88);
});

test("the route refuses a bare lid and an unknown turn with a 404 that names what it looked for", async () => {
  const h = routeHarness({ get: () => null });
  const bare = await h.call("GET", "/api/turn/88");
  assert.equal(bare.last.status, 404);
  assert.match(bare.last.body.message, /<jobId>:<lid>/);
  assert.equal(bare.last.body.looked.handle, "88");

  const unknown = await h.call("GET", "/api/turn/deadbeef:88");
  assert.equal(unknown.last.status, 404);
  assert.equal(unknown.last.body.error, "unknown-turn");
  assert.match(unknown.last.body.message, /deadbeef/);

  const empty = await h.call("GET", "/api/turn/");
  assert.equal(empty.last.status, 404);
  assert.match(empty.last.body.message, /<jobId>:<lid>/);
});

test("the route is a GET and nothing else, and only on its own prefix", async () => {
  const h = routeHarness({ get: () => job() });
  const post = await h.call("POST", "/api/turn/55c62038:88");
  assert.equal(post.last.status, 405);
  assert.match(post.last.body.message, /a turn read is a GET/);

  const elsewhere = await h.call("GET", "/api/state");
  assert.equal(elsewhere.handled, false);
  const other = await h.call("GET", "/api/turnstile");
  assert.equal(other.handled, false);
});

test("a token-protected panel refuses the read without the token", async () => {
  const sent = [];
  const handlers = createTurnReadRoutes({
    jobs: { get: () => job() },
    config: { token: "secret" },
    sendJson: (res, status, body) => sent.push({ status, body }),
    authorised: (req, token) => token !== "secret",
  });
  const handled = await handlers({ method: "GET" }, {}, "/api/turn/55c62038:88", new URL("http://127.0.0.1:7331/api/turn/55c62038:88"));
  assert.equal(handled, true);
  assert.equal(sent[0].status, 403);
});

// ---- the chip the page draws (read out of the shipped file) -------------------------------------------------
const turnsSrc = readSource("public/turns.js");
const chipRegion = sliceRegion(turnsSrc, "the reply handle's chip");
const chip = new Function(
  "esc",
  "isBookkeeping",
  `${chipRegion}\nreturn { replyPinOf, replyTurnChipHtml };`,
)((s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]), (l) => ["cmd", "init", "result"].includes(String(l.kind)));

test("every console turn draws one small return-arrow chip carrying its SCOPED handle", () => {
  const html = chip.replyTurnChipHtml(job());
  assert.equal(
    html,
    '<button type="button" class="turn-reply" data-reply-turn="55c62038:88" title="Reply to this turn" aria-label="Reply to this turn">\u21a9\ufe0e</button>',
  );
  // The glyph is the one the Clarify history uses for "answered in a reply", and there is no label beside it.
  assert.match(html, /\u21a9\ufe0e<\/button>$/);
  assert.doesNotMatch(html, /Reply to this turn</);
  // It pins the last DRAWN line: the trailing `result` line is run protocol and is skipped.
  assert.equal(chip.replyPinOf(job()).lid, "88");
  // A think-only or empty turn has no position to pin and draws nothing at all.
  assert.equal(chip.replyTurnChipHtml(job({ lines: [line(1, "think", "hmm"), line(2, "init", "run_x")] })), "");
  assert.equal(chip.replyTurnChipHtml(job({ lines: [] })), "");
  // A hostile id is escaped, and a newline in a lid cannot break out of the attribute.
  assert.match(chip.replyTurnChipHtml(job({ id: 'a"b' })), /data-reply-turn="a&quot;b:88"/);
});

test("the chip's handle text is the handle plus both clipped stub lines, and the bare handle when the stub is lost", () => {
  const pressRegion = sliceRegion(readSource("public/board/conversation.js"), "the reply handle's press");
  // The region ends with the two delegated listeners, and the page binds them at load; the fake document here only has
  // to accept them, so the slice is evaluated as the browser evaluates it rather than trimmed to what this test calls.
  const stubDocument = { addEventListener: () => {}, querySelectorAll: () => [], getSelection: () => null, createRange: () => ({}) };
  const fn = new Function("document", `${pressRegion}\nreturn { replyHandleText };`)(stubDocument);
  const stub = { first: { lid: 83, text: "feat: the task queue opens warm..." }, last: { lid: 88, text: "Landing now. Cleaning up the probe leftovers" } };
  assert.equal(
    fn.replyHandleText("55c62038:88", stub),
    '@turn 55c62038:88 - "feat: the task queue opens warm..." ... "Landing now. Cleaning up the probe leftovers"',
  );
  assert.equal(fn.replyHandleText("55c62038:88", null), "@turn 55c62038:88");
  // A quote inside a line is swapped, so the handle's own quoting stays readable and balanced.
  assert.equal(fn.replyHandleText("55c62038:88", { first: { text: 'he said "go"' }, last: { text: "done" } }), '@turn 55c62038:88 - "he said \'go\'" ... "done"');
  assert.doesNotMatch(fn.replyHandleText("55c62038:88", stub), /[\u2014\u2013]/);
});
