// THE KIT A JOBS-MOVE PROOF NEEDS, AND NOTHING ELSE (queue row 1367).
//
// Two things stand between "a job status move" and a measurement, and both live here so the instrument
// (tools/measure-jobs-move.mjs) and the test that pins the same case (test/jobs-part-commit.test.js) share one copy:
//
//   bootPanel()     a sandbox panel with a READINESS DEADLINE THAT CAN BE MET ON A BUSY HOST. tools/panel-testkit.mjs
//                   gives a child 25 s to answer /api/health, measured when the host was idle; on a loaded box the
//                   spawn alone is slower than that and every boot fails with "the panel never came up" rather than
//                   with the behaviour under test. The deadline here is a parameter with a generous default.
//   makeRunsStub()  a stub Runs API. A fixture card can only be LIVE if something answers for its run: the store is
//                   read at boot, a live card with a run id is asked about, and a stub that says "still running" makes
//                   the panel re-attach it as `running` (lib/jobs/restore.js loadCards, lib/jobs.js
//                   decideRestoredRun). Without that, a card seeded as running is settled at boot and no live status
//                   move can cross the write path at all - which is the case row 1365 left open.
//
// The raw-frame helpers are here for the same reason: "the text the drop took away is what the next read answers" is
// a claim about bytes, and both files assert it the same way.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A stub Runs API: an id in `answers` is a run the gateway still holds, and a status other than `running` is an answer
// that ends it (the events stream says so on its next tick). Everything the panel asks about a run is answered here.
export function makeRunsStub() {
  const answers = new Map();
  const timers = [];
  const json = (code, body, res) => res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  const readBody = (req) =>
    new Promise((resolve) => {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        try {
          resolve(JSON.parse(raw || "{}"));
        } catch {
          resolve({});
        }
      });
    });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      return json(200, { version: "jobs-move-stub", features: { run_submission: true, run_events_sse: true, run_steer: true, run_stop: true, run_cwd: true } }, res);
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      await readBody(req);
      return json(200, { run_id: "stub-run-submitted", status: "running" }, res);
    }
    const m = /^\/v1\/runs\/([^/]+)(\/[a-z]+)?$/.exec(url.pathname);
    if (!m) return json(404, { error: { message: "not found" } }, res);
    const id = decodeURIComponent(m[1]);
    const sub = m[2] || "";
    const a = answers.get(id);
    if (sub === "/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      res.write(": attached\n\n");
      const timer = setInterval(() => {
        const cur = answers.get(id);
        if (!cur || cur.status === "running") {
          res.write(": hold\n\n");
          return;
        }
        clearInterval(timer);
        if (cur.output) res.write(`event: message.delta\ndata: ${JSON.stringify({ event: "message.delta", delta: `\n\n${cur.output}` })}\n\n`);
        res.write(`event: run.${cur.status}\ndata: ${JSON.stringify({ event: `run.${cur.status}`, output: cur.output, usage: cur.usage, exit_code: cur.exit_code })}\n\n`);
        res.end();
      }, 150);
      timers.push(timer);
      req.on("close", () => clearInterval(timer));
      return;
    }
    if (sub === "/stop") return json(200, { run_id: id, status: "cancelled", ok: true }, res);
    if (!a) return json(404, { error: { message: "Run not found", code: "run_not_found" } }, res);
    return json(200, { run_id: id, ...a }, res);
  });
  return {
    answers,
    server,
    set: (id, body) => answers.set(id, body),
    close: () =>
      new Promise((r) => {
        for (const t of timers) clearInterval(t);
        server.closeAllConnections?.();
        server.close(() => r());
      }),
    listen: () =>
      new Promise((r) => {
        server.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${server.address().port}`));
      }),
  };
}

// Boot server.js against a throwaway config, and wait for it to answer. `readyMs` is the deadline this host can meet.
export async function bootPanel({ dir, config = {}, env = {}, readyMs = 180_000, token = "" } = {}) {
  const port = await freePort();
  const cfgPath = path.join(dir, "config.json");
  const cfg = {
    port,
    host: "127.0.0.1",
    scanRoots: [path.join(dir, "repos")],
    threads: 1,
    worktreeSeconds: 60,
    midSeconds: 60,
    dormantSeconds: 60,
    slowSeconds: 60,
    refreshSeconds: 60,
    fetchSeconds: 60,
    projects: [],
    jobsFile: path.join(dir, "logs", "jobs.json"),
    assistantFile: path.join(dir, "logs", "assistant.json"),
    projectsCacheFile: path.join(dir, "logs", "projects.json"),
    assistant: { enabled: false },
    ...config,
  };
  mkdirSync(path.join(dir, "logs"), { recursive: true });
  mkdirSync(path.join(dir, "repos"), { recursive: true });
  writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), "utf8");

  const out = [];
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: {
      ...process.env,
      PANEL_CONFIG: cfgPath,
      HERMES_HOME: path.join(dir, "hermes"),
      PANEL_PARENT_WATCH_STDIN: "1",
      PANEL_TOKEN: token,
      GIT_TERMINAL_PROMPT: "0",
      GCM_INTERACTIVE: "never",
      GIT_ASKPASS: "echo",
      ...env,
    },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdin.on("error", () => {});
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (d) => out.push(d));
  child.stderr.on("data", (d) => out.push(d));
  let exited = null;
  child.on("exit", (code, signal) => {
    exited = { code, signal };
  });

  const base = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + readyMs;
  for (;;) {
    if (exited) throw new Error(`the sandbox panel exited before it was ready (${JSON.stringify(exited)}):\n${out.join("")}`);
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) break;
    } catch {
      /* not listening yet */
    }
    if (Date.now() > deadline) {
      child.kill();
      throw new Error(`the sandbox panel never answered /api/health within ${Math.round(readyMs / 1000)} s:\n${out.join("")}`);
    }
    await sleep(200);
  }

  return {
    base,
    port,
    dir,
    configPath: cfgPath,
    log: () => out.join(""),
    pid: child.pid,
    async stop() {
      if (!exited) {
        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 8_000);
          timer.unref?.();
          child.once("exit", () => {
            clearTimeout(timer);
            resolve();
          });
          child.kill();
        });
        if (!exited) child.kill("SIGKILL");
      }
      child.stdin?.destroy();
      child.stdout?.destroy();
      child.stderr?.destroy();
    },
  };
}

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// ---- the raw frame: where the top-level `jobs` value starts and ends ----------------------------------------------
// The frame is assembled per top-level key, so `jobs`'s value is one contiguous run of bytes. Counting braces outside
// strings finds its end without parsing - and parsing is what this proof must not do, because a re-serialisation
// would hide a moved key order.
//
// THE END IS ONE PAST THE VALUE'S OWN CLOSING BRACKET, which is the difference between a proof and a ritual (queue row
// 1367). The first version decremented `inner` on the value's opening bracket and returned only on a closing bracket
// found at depth zero, so the first matching close brought the counter to zero instead of ending the span: the span ran
// on to the frame's final `}`, every key after `jobs` was counted as part of "the jobs value", and the tail comparison
// was one byte of `}` against one byte of `}`. A `jobs` value that is a scalar (not on this board, but not refused by
// the shape either) ends at the first comma or closing brace at this level.
export function jobsValueSpan(text) {
  const key = '"jobs":';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (depth === 1 && c === '"' && text.startsWith(key, i)) {
      const start = i + key.length;
      const first = text[start];
      let inner = 0;
      let str = false;
      let e = false;
      for (let j = start; j < text.length; j += 1) {
        const d = text[j];
        if (str) {
          if (e) e = false;
          else if (d === "\\") e = true;
          else if (d === '"') str = false;
          continue;
        }
        if (d === '"') str = true;
        else if (d === "[" || d === "{") inner += 1;
        else if (d === "]" || d === "}") {
          inner -= 1;
          if (inner === 0) return { start, end: j + 1 };
        } else if ((d === "," || d === "}") && inner === 0 && first !== "[" && first !== "{") {
          // A scalar value: it ends at the separator that follows it.
          return { start, end: j };
        }
      }
      throw new Error("the jobs value never ended");
    }
    if (c === '"') inStr = true;
    else if (c === "{" || c === "[") depth += 1;
    else if (c === "}" || c === "]") depth -= 1;
  }
  throw new Error("the frame carries no top-level jobs key");
}

// A full read stamps a `seq` at the head only while the cache holds the CURRENT generation's text, and a spliced text
// is served stale-while on purpose, so the stamp is stripped before two heads are compared.
export const unseq = (text) => text.replace(/^\{"seq":\d+,/, "{");

// How many bytes of the frame OUTSIDE the jobs value differ from the frame before the write. Zero is the claim: the
// answer is the text the drop took away with one value replaced, not a new build that happens to look the same.
//
// `valueClosed` is the guard on the measurement itself: the span must end on the jobs value's own closing bracket, so
// the tail is the keys that follow `jobs` (turnLatencyPool, treeList, approvals and the rest) and not a stray `}` that
// made the comparison vacuous.
export function outsideDiff(before, after) {
  const a = unseq(before);
  const b = unseq(after);
  const sa = jobsValueSpan(a);
  const sb = jobsValueSpan(b);
  const closes = (text, span) => text[span.end - 1] === "]" || text[span.end - 1] === "}";
  return {
    headSame: a.slice(0, sa.start) === b.slice(0, sb.start),
    tailSame: a.slice(sa.end) === b.slice(sb.end),
    headBytes: sb.start,
    tailBytes: b.length - sb.end,
    jobsBefore: sa.end - sa.start,
    jobsAfter: sb.end - sb.start,
    valueClosed: closes(a, sa) && closes(b, sb),
  };
}
