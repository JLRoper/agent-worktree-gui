// THE ORDER ON THE WIRE, against the real server (queue row 1354).
//
// The board frame is what paints a page before its panes exist, so it is the first frame a page that has never drawn a
// board must receive. A tab that ALREADY holds a frame - one that was open across a panel restart, or one whose stream
// dropped and reconnected - needs only what moved while it was away. Plan item 6 measured the old order on the audit's
// store: the 4.06 MB board frame and then a 1.6 MB snapshot delta on every attach, 5.96 MB where about 1.7 MB does the
// same work for a tab that already has the board.
//
// test/stream-delta.test.js pins the order at the transport, with fake bodies. This file pins it against the real
// composition root - a real panel, a real board, a real write - because the number a tab names has to mean something
// there, and the failure the row was warned about (an empty board) is a failure of the two halves agreeing:
//
//   1. a first load names no state and is answered board first, then the delta against those bytes;
//   2. a tab that names the state it holds is answered with the DIFFERENCE alone: one frame, no board frame;
//   3. that difference is real - a row written between the two attaches is in it;
//   4. a number this process never issued (one from before a restart, and every number a process that booted earlier
//      used) is refused, and the tab is answered board first instead of with a difference measured from a state it
//      does not hold.
//
//   node --test test/stream-resume-seq.test.js
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { configureRepo, git, post, startPanel, waitForRow } from "../tools/panel-testkit.mjs";

const dir = mkdtempSync(path.join(tmpdir(), "wtgui-resume-"));
const repos = path.join(dir, "repos");
const repo = path.join(repos, "demo");
const tree = path.join(repo, ".worktrees", "t1");

// ONE SSE READER, FRAMES AS THEY ARRIVE. The stream never ends, so a reader that waits for the end waits forever: this
// stops when the caller's own rule says it has what it came for, and gives up on its own clock rather than hanging the
// suite. The panel pushes `project` and `row` frames of its own while a scan or a write runs, so a reader that counted
// frames instead of naming them read the wrong pair: every caller below says which frame completes its question.
async function readFrames(url, { stop, max = 40, timeoutMs = 30_000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const frames = [];
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "text/event-stream" } });
    assert.equal(res.status, 200, `${url} answers 200`);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (frames.length < max) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let cut;
      while ((cut = buf.indexOf("\n\n")) !== -1) {
        const block = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        const name = (/^event:\s*(.+)$/m.exec(block) || [])[1] || "message";
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        frames.push({ name, data, bytes: Buffer.byteLength(`${block}\n\n`, "utf8") });
      }
      if (stop(frames)) break;
    }
    ctrl.abort();
  } catch (e) {
    if (!frames.length) throw e;
  } finally {
    clearTimeout(timer);
  }
  return frames;
}

const seqOf = (frame) => {
  const outer = JSON.parse(frame.data);
  const body = outer && outer.data ? outer.data : outer;
  return Number(body.seq);
};

// A FIRST LOAD, IN THE STEADY STATE. A tab that attaches while the boot pass still holds the loop is marked for the
// full frame and handed it by the boot's own broadcast (lib/http/transport.js, the deferral) - that is the deferral's
// contract, not this row's subject. So the test attaches again until the panel answers the lean way, which is what a
// tab's next reconnect does anyway.
async function coldAttach(base, { tries = 40 } = {}) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    const frames = await readFrames(`${base}/api/stream?shape=delta`, { stop: (f) => f.some((x) => x.name === "snapshot") });
    const at = frames.findIndex((f) => f.name === "snapshot");
    const body = at >= 0 ? JSON.parse(frames[at].data) : null;
    if (body && body.delta === true) return { frames, at };
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("the panel never answered an attach with the lean difference");
}

test("a returning tab gets the difference first and a first load still gets the board first", async (t) => {
  mkdirSync(repo, { recursive: true });
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  git(repo, "init", "-b", "main");
  configureRepo(repo);
  writeFileSync(path.join(repo, "a.txt"), "one\n", "utf8");
  git(repo, "add", "-A");
  git(repo, "commit", "-m", "first");
  git(repo, "worktree", "add", "-b", "feature/x", tree);

  const panel = await startPanel({
    dir,
    config: { scanRoots: [repos], worktreeSeconds: 1, midSeconds: 1, dormantSeconds: 1, slowSeconds: 2 },
  });
  t.after(async () => {
    await panel.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  });
  await waitForRow(panel.base, "demo", tree, { what: "the fixture row on the board", timeout: 40_000 });

  // 1. A FIRST LOAD. No number: the board frame, then the difference against those exact bytes.
  const { frames: cold, at: coldSnapshot } = await coldAttach(panel.base);
  assert.equal(cold[0].name, "board", `a first load is board first: ${cold.map((f) => f.name).join(", ")}`);
  const held = seqOf(cold[coldSnapshot]);
  assert.ok(Number.isInteger(held) && held > 0, "the attach frame carries the sequence the tab is now in");
  assert.equal(JSON.parse(cold[coldSnapshot].data).delta, true, "and it is the difference, not the whole frame again");

  // 2. A WRITE, so the state the returning tab holds is genuinely behind the server's.
  const write = await post(panel.base, "/api/todos", {
    body: { op: "add", project: "demo", path: tree, text: "measured by the returning tab" },
  });
  assert.equal(write.status, 200, `the write landed: ${write.text.slice(0, 200)}`);

  // 3. THE RETURNING TAB. It names the state it holds and is answered with the difference ALONE.
  const back = await readFrames(`${panel.base}/api/stream?shape=delta&seq=${held}`, {
    stop: (f) => f.some((x) => x.name === "snapshot"),
    max: 6,
    timeoutMs: 20_000,
  });
  assert.equal(back[0].name, "snapshot", "the first thing on the socket is the difference: no board frame in front of it");
  const delta = JSON.parse(back[0].data).data;
  assert.equal(delta.delta, true, "it is a difference, not a full frame");
  assert.equal(delta.since, held, "measured from the state the tab named");
  const slash = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();
  const named = (delta.rows || []).some((entry) => entry.project === "demo" && slash(entry.row && entry.row.path) === slash(tree));
  assert.ok(named, `the row written between the two attaches is in the difference: ${(delta.rows || []).map((e) => e.row && e.row.path).join(", ")}`);

  // 4. A NUMBER THIS PROCESS NEVER ISSUED. The numbering starts at this process's boot (server.js STATE_SEQ_BASE), so
  // a tab holding a frame from an earlier process names a number below the floor. It is refused, and the board is the
  // answer - never a difference measured from a state the tab does not hold.
  const stale = await readFrames(`${panel.base}/api/stream?shape=delta&seq=1`, { stop: (f) => f.some((x) => x.name === "snapshot") });
  assert.equal(stale[0].name, "board", "a number from another process falls back to the board");
  assert.equal(JSON.parse(stale[0].data).projects?.length >= 1, true, "and the board it gets is the real one");
});
