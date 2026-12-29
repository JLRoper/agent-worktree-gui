// THE PROCESS TABLE, READ OFF THE PANEL'S OWN THREAD (queue row 1589).
//
// `tasklist` is ONE CreateProcess, and on this host a CreateProcess is the cost: measured at 21-1252 ms of the
// CALLING thread's time, and a synchronous prefix cannot be split by a yield. The boot's liveness read and the
// board pass both want the same pid set (lib/activity.js `runningPids`, memoised), so while that read ran on the
// panel's loop every request waited behind it - and because the boot pass was the activity in flight, the panel's
// own sampler wrote `event loop stalled ... activity: full pass (boot)` and blamed the pass.
//
// This worker is one read: the pid column of `tasklist /FO CSV /NH`, numbers only, the same answer the in-process
// call gave. The reply is posted in the activity host's `rows` field (lib/activity.js `slotRead`) so the one reply
// path serves both kinds, and it carries the worker's own threadId so a reader can see WHICH thread paid for the
// spawn. The child is started through lib/child-tree.js and its pid reported up: terminating a worker does not touch
// the processes it started, so the panel's registry is what can still kill it.
import { parentPort, threadId } from "node:worker_threads";
import { ChildTree } from "./child-tree.js";

const scope = "pids";
const children = new ChildTree({
  onTrack: ({ pid, label, kind, limit }) => parentPort.postMessage({ type: "child", pid, label, kind, limit }),
  onDone: ({ pid }) => parentPort.postMessage({ type: "child-done", pid }),
});

parentPort.on("message", (message) => {
  const id = message?.id ?? null;
  const timeout = Math.max(1000, Number(message?.timeoutMs) || 15_000);
  void (async () => {
    try {
      const { stdout } = await children.exec(scope, "tasklist", ["/FO", "CSV", "/NH"], {
        timeout,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
      });
      const pids = [];
      for (const m of String(stdout || "").matchAll(/","(\d+)","/g)) pids.push(Number(m[1]));
      parentPort.postMessage({ id, rows: { pids, threadId } });
    } catch (error) {
      parentPort.postMessage({ id, rows: { pids: null, threadId }, error: String((error && error.message) || error), phase: "read" });
    }
  })();
});
