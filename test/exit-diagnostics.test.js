import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { formatExitDiagnostics } from "../lib/exit-diagnostics.js";

const moduleUrl = new URL("../lib/exit-diagnostics.js", import.meta.url).href;

test("format names the code, the heap, the rss, the uptime and the activity", () => {
  const line = formatExitDiagnostics({
    code: -1,
    memoryUsage: { heapUsed: 2 * 1024 ** 3, heapTotal: 3 * 1024 ** 3, rss: 4 * 1024 ** 3 },
    uptimeMs: 90_000,
    activity: "full scan: agent-worktree-gui",
  });
  assert.match(line, /^panel exit diagnostics: code=-1 /);
  assert.match(line, /heapUsed=2048MB heapTotal=3072MB rss=4096MB/);
  assert.match(line, /uptime=90s activity=full scan: agent-worktree-gui\n$/);
});

test("the installed exit hook writes one synchronous line the parent can capture", async (t) => {
  const child = spawn(process.execPath, ["--input-type=module", "-e",
    `import { installExitDiagnostics } from ${JSON.stringify(moduleUrl)};
     installExitDiagnostics({ activity: () => "test-activity" });
     process.exit(3);`], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { err += d; });
  const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("exit", resolve); });
  t.after(() => { try { child.kill(); } catch {} });
  assert.equal(code, 3);
  assert.equal(err, "");
  assert.match(out, /panel exit diagnostics: code=3 /);
  assert.match(out, /heapUsed=\d+MB heapTotal=\d+MB rss=\d+MB uptime=\d+s activity=test-activity\n$/);
});

test("an uncaught exception gets a marker on stderr before the exit line", async (t) => {
  const child = spawn(process.execPath, ["--input-type=module", "-e",
    `import { installExitDiagnostics } from ${JSON.stringify(moduleUrl)};
     installExitDiagnostics();
     setTimeout(() => { throw new Error("boom-marker"); }, 10);`], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  let err = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { err += d; });
  const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("exit", resolve); });
  t.after(() => { try { child.kill(); } catch {} });
  assert.equal(code, 1);
  assert.match(err, /panel uncaught exception: Error: boom-marker/);
  assert.match(out, /panel exit diagnostics: code=1 /);
});