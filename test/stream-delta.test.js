// The stream's two shapes (lib/http/transport.js): a reader that asks for the lean shape gets the board and then
// only what the board did not carry; a reader that asks for nothing is answered exactly as before. The frame bodies
// are the composition root's, so a fake one here proves the transport's own rule and nothing about the store.
import assert from "node:assert/strict";
import test from "node:test";

import { handleStream } from "../lib/http/transport.js";

function streamFake(url = "/api/stream") {
  const chunks = [];
  const socket = { remoteAddress: "127.0.0.1" };
  const res = {
    destroyed: false,
    writableEnded: false,
    socket,
    writeHead() {},
    write(chunk) {
      chunks.push(String(chunk));
    },
    on() {},
  };
  const req = { url, socket, on() {} };
  return { chunks, req, res };
}

const settle = () => new Promise((r) => setImmediate(r));

const boardText = () => '{"projects":[{"name":"a"}]}';

test("a reader that asks for the lean shape is handed the board text it received and gets the delta frame", async () => {
  const lean = streamFake("/api/stream?shape=delta");
  const seen = [];
  handleStream(lean.req, lean.res, {
    clients: new Set(),
    boardText,
    snapshotText: () => "full-body",
    snapshotFrame: ({ boardBody }) => {
      seen.push(boardBody);
      return "event: snapshot\ndata: {\"type\":\"snapshot\",\"delta\":true}\n\n";
    },
    fullReady: () => true,
  });
  await settle();
  await settle();
  assert.equal(lean.res.wagShape, "delta", "the client is remembered as a lean one for every later push");
  assert.equal(seen.length, 1);
  assert.equal(seen[0], boardText(), "the delta is computed against the exact bytes this client was sent");
  assert.match(lean.chunks[0], /^event: board\ndata: /);
  assert.match(lean.chunks[1], /"delta":true/);
  assert.ok(!lean.chunks.some((c) => c.includes("full-body")), "a lean reader never pays for the full frame");
});

test("a reader that asks for nothing gets the full snapshot, byte for byte as before", async () => {
  const classic = streamFake("/api/stream");
  let deltaCalls = 0;
  handleStream(classic.req, classic.res, {
    clients: new Set(),
    boardText,
    snapshotText: () => "full-body",
    snapshotFrame: () => {
      deltaCalls += 1;
      return "event: snapshot\ndata: {\"delta\":true}\n\n";
    },
    fullReady: () => true,
  });
  await settle();
  await settle();
  assert.equal(classic.res.wagShape, undefined);
  assert.equal(deltaCalls, 0, "the lean builder is not consulted for a classic reader");
  assert.equal(classic.chunks[1], "event: snapshot\ndata: full-body\n\n");
});

test("an unknown shape is the classic one - a typo must not silently change the protocol", async () => {
  const odd = streamFake("/api/stream?shape=lean");
  let deltaCalls = 0;
  handleStream(odd.req, odd.res, {
    clients: new Set(),
    boardText,
    snapshotText: () => "full-body",
    snapshotFrame: () => {
      deltaCalls += 1;
      return "x";
    },
    fullReady: () => true,
  });
  await settle();
  await settle();
  assert.equal(deltaCalls, 0);
  assert.equal(odd.chunks[1], "event: snapshot\ndata: full-body\n\n");
});

test("a lean reader that attaches mid-boot is marked for a full frame, because it never got the delta's baseline", async () => {
  const mid = streamFake("/api/stream?shape=delta");
  handleStream(mid.req, mid.res, {
    clients: new Set(),
    boardText,
    snapshotText: () => "full-body",
    snapshotFrame: () => "event: snapshot\ndata: {\"delta\":true}\n\n",
    fullReady: () => false,
  });
  await settle();
  await settle();
  assert.equal(mid.res.wagNeedsFull, true);
  assert.equal(mid.chunks.filter((c) => c.startsWith("event: snapshot")).length, 0);
});

test("a snapshot that cannot be built is counted and logged, never written half-way", async () => {
  const broken = streamFake("/api/stream?shape=delta");
  const metrics = { writeErrors: 0 };
  handleStream(broken.req, broken.res, {
    clients: new Set(),
    boardText,
    snapshotText: () => "full-body",
    snapshotFrame: () => {
      throw new Error("store refused");
    },
    metrics,
    fullReady: () => true,
  });
  await settle();
  await settle();
  assert.equal(metrics.writeErrors, 1);
  assert.equal(broken.chunks.filter((c) => c.startsWith("event: snapshot")).length, 0);
});

// Row 1273: the board bytes a lean reader is answered against are parsed ONCE, by the cache that built them, and the
// transport hands that object through (`boardBaseline`). A caller holding only the bytes is still answered exactly
// as before - the frame builder's own parse is the fallback - so nothing that worked stops working.
test("the parsed board the server already had is handed to the frame builder, not just the bytes", async () => {
  const lean = streamFake("/api/stream?shape=delta");
  const parsed = { projects: [{ name: "a" }] };
  const asked = [];
  let seen = null;
  handleStream(lean.req, lean.res, {
    clients: new Set(),
    boardText,
    boardBaseline: (text) => {
      asked.push(text);
      return parsed;
    },
    snapshotText: () => "full-body",
    snapshotFrame: ({ boardBody, board }) => {
      seen = { boardBody, board };
      return `event: snapshot\ndata: ${JSON.stringify({ boardBody, hasBoard: board === parsed })}\n\n`;
    },
    fullReady: () => true,
  });
  await settle();
  await settle();
  assert.deepEqual(asked, [boardText()], "the cache is asked about the exact bytes this client was sent");
  assert.equal(seen.boardBody, boardText());
  assert.strictEqual(seen.board, parsed, "the frame builder is handed that object, not the bytes again");
  assert.match(lean.chunks[1], /"hasBoard":true/);
});

test("a reader with no parsed board keeps the byte-for-byte contract", async () => {
  const lean = streamFake("/api/stream?shape=delta");
  const seen = [];
  handleStream(lean.req, lean.res, {
    clients: new Set(),
    boardText,
    snapshotText: () => "full-body",
    snapshotFrame: ({ boardBody, board }) => {
      seen.push({ boardBody, board });
      return "frame";
    },
    fullReady: () => true,
  });
  await settle();
  await settle();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].boardBody, boardText(), "the bytes are still handed over");
  assert.equal(seen[0].board, null, "and there is no parsed twin for a caller that keeps none");
  assert.equal(lean.chunks[1], "frame");
});

// ---- THE ORDER: A TAB THAT ALREADY HOLDS THE FRAME GETS THE DIFFERENCE FIRST (queue row 1354) ----------------
//
// The board frame is what paints a page before its panes exist, so it is the FIRST frame a page that has never drawn
// a board must receive. A tab that already holds a frame needs neither the board nor a second frame: it needs the
// difference, alone. Plan item 6 measured the cost of the old order from the audit - the 4.06 MB board frame and then
// a 1.6 MB snapshot delta on every attach, 5.96 MB where about 1.7 MB does. These tests pin BOTH orders, because the
// failure this row was warned about is the order, not the bytes: get it wrong and the page paints an empty board.

test("a reader that names the state it holds is handed the delta first, and no board frame at all", async () => {
  const back = streamFake("/api/stream?shape=delta&seq=42");
  const asked = [];
  let boardCalls = 0;
  handleStream(back.req, back.res, {
    clients: new Set(),
    boardText: () => {
      boardCalls += 1;
      return '{"projects":[]}';
    },
    snapshotText: () => "full-body",
    snapshotSince: (seq) => {
      asked.push(seq);
      return 'event: snapshot\ndata: {"type":"snapshot","delta":true,"data":{"delta":true,"seq":43}}\n\n';
    },
    fullReady: () => true,
  });
  await settle();
  await settle();
  assert.deepEqual(asked, [42], "the number the tab named is the number the frame is measured from");
  assert.equal(back.chunks.length, 1, "one frame: the difference, and nothing in front of it");
  assert.match(back.chunks[0], /^event: snapshot\ndata: /, "the difference rides the frame type the page already applies");
  assert.equal(boardCalls, 0, "the board frame is not even built for a reader that already has it");
  assert.equal(back.res.wagShape, "delta", "the tab stays a lean reader for every later push");
  assert.equal(back.res.wagNeedsFull, undefined, "it holds a full state, so no full frame is owed");
});

test("a number this process cannot name falls back to the board frame first, then the delta against it", async () => {
  const stale = streamFake("/api/stream?shape=delta&seq=999");
  const seen = [];
  let asked = 0;
  handleStream(stale.req, stale.res, {
    clients: new Set(),
    boardText,
    snapshotText: () => "full-body",
    snapshotFrame: ({ boardBody }) => {
      seen.push(boardBody);
      return 'event: snapshot\ndata: {"delta":true}\n\n';
    },
    snapshotSince: () => {
      asked += 1;
      return null; // a number from another process, or one the tombstone ring has forgotten
    },
    fullReady: () => true,
  });
  await settle();
  await settle();
  assert.equal(asked, 1, "the reader's number is offered, not assumed");
  assert.match(stale.chunks[0], /^event: board\ndata: /, "the board is still the first paint when the number means nothing");
  assert.match(stale.chunks[1], /"delta":true/);
  assert.deepEqual(seen, [boardText()], "and the difference is measured against the exact bytes it was sent");
});

test("a reader with no number is a first load: board first, exactly as before", async () => {
  const cold = streamFake("/api/stream?shape=delta");
  let asked = 0;
  let seen = null;
  handleStream(cold.req, cold.res, {
    clients: new Set(),
    boardText,
    snapshotText: () => "full-body",
    snapshotFrame: ({ boardBody }) => {
      seen = boardBody;
      return 'event: snapshot\ndata: {"delta":true}\n\n';
    },
    snapshotSince: () => {
      asked += 1;
      return "never-called";
    },
    fullReady: () => true,
  });
  await settle();
  await settle();
  assert.equal(asked, 0, "a page with no state to measure a difference from is never offered one");
  assert.match(cold.chunks[0], /^event: board\ndata: /, "the board frame is the first paint");
  assert.equal(seen, boardText());
});

test("a classic reader's number changes nothing: the full snapshot, as it always was", async () => {
  const classic = streamFake("/api/stream?seq=42");
  let asked = 0;
  handleStream(classic.req, classic.res, {
    clients: new Set(),
    boardText,
    snapshotText: () => "full-body",
    snapshotFrame: () => "lean-frame",
    snapshotSince: () => {
      asked += 1;
      return "never-called";
    },
    fullReady: () => true,
  });
  await settle();
  await settle();
  assert.equal(asked, 0, "the difference is only for a reader that asked for the lean shape");
  assert.match(classic.chunks[0], /^event: board\ndata: /);
  assert.equal(classic.chunks[1], "event: snapshot\ndata: full-body\n\n", "an old tab is answered byte for byte as before");
});

test("a reader that names a state while the boot pass holds the loop gets the board, and is marked for the full frame", async () => {
  const booting = streamFake("/api/stream?shape=delta&seq=42");
  let asked = 0;
  handleStream(booting.req, booting.res, {
    clients: new Set(),
    boardText,
    snapshotText: () => "full-body",
    snapshotFrame: () => 'event: snapshot\ndata: {"delta":true}\n\n',
    snapshotSince: () => {
      asked += 1;
      return "never-called";
    },
    fullReady: () => false,
  });
  await settle();
  await settle();
  assert.equal(asked, 0, "the difference is a full build, and building it during the boot pass is what the deferral exists to avoid");
  assert.match(booting.chunks[0], /^event: board\ndata: /, "the board is served from the cache, so the returning tab still paints");
  assert.equal(booting.res.wagNeedsFull, true, "and it is owed the full frame the boot's own broadcast sends");
});
