import test from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { gunzipSync } from "node:zlib";

import { TYPES } from "../lib/http/respond.js";
import { GZIP_CACHE_MAX_ENTRIES, gzipCacheStats, resetGzipCache, serveStatic, PUBLIC_DIR } from "../lib/http/static.js";
import { Pool } from "../lib/pool.js";
import { ElementChannel, createBridgeChannel } from "../lib/assistant/element.js";
import { filesUnder, filesUnderAsync } from "../lib/collision-detect.js";
import { probeVersionOnly, probeVersionOnlyAsync, registeredWorktrees, registeredWorktreesAsync } from "../lib/collision-merge.js";

function mockRes() {
  return {
    code: null,
    headers: {},
    body: null,
    writeHead(code, headers) {
      this.code = code;
      this.headers = headers || {};
      return this;
    },
    end(body) {
      this.body = body ?? null;
    },
  };
}

test("TYPES includes .mjs, .woff2, .webp, .txt, .md, and .map", () => {
  assert.equal(TYPES[".mjs"], "text/javascript; charset=utf-8");
  assert.equal(TYPES[".woff2"], "font/woff2");
  assert.equal(TYPES[".webp"], "image/webp");
  assert.equal(TYPES[".txt"], "text/plain; charset=utf-8");
  assert.equal(TYPES[".md"], "text/markdown; charset=utf-8");
  assert.equal(TYPES[".map"], "application/json; charset=utf-8");
});

test("serveStatic caches gzipped assets by mtime/size, serves 304 for matching ETag, and keeps index.html no-store", async () => {
  resetGzipCache();
  const appPath = path.join(PUBLIC_DIR, "app.js");
  const appStat = await stat(appPath);
  const version = "b".repeat(12);
  const build = {
    current: async () => ({
      version,
      files: { "app.js": "hash-app" },
      stamps: { "app.js": { mtimeMs: appStat.mtimeMs, size: appStat.size } },
    }),
  };

  // First gzip request populates cache.
  const first = mockRes();
  await serveStatic({ url: `/app.js?v=${version}`, headers: { "accept-encoding": "gzip" } }, first, "/app.js", build);
  assert.equal(first.code, 200);
  assert.equal(first.headers["Content-Encoding"], "gzip");
  assert.equal(first.headers["Cache-Control"], "public, max-age=31536000, immutable");
  assert.ok(first.headers.ETag);
  const stats1 = gzipCacheStats();
  assert.equal(stats1.entries, 1);
  assert.equal(stats1.bytes, first.body.length);
  assert.equal(stats1.maxEntries, GZIP_CACHE_MAX_ENTRIES);

  // Second request hits cache and returns identical bytes.
  const second = mockRes();
  await serveStatic({ url: `/app.js?v=${version}`, headers: { "accept-encoding": "gzip" } }, second, "/app.js", build);
  assert.equal(second.code, 200);
  assert.equal(second.headers["Content-Encoding"], "gzip");
  assert.ok(second.body.equals(first.body));
  assert.equal(gzipCacheStats().entries, 1);
  assert.ok(gunzipSync(second.body).equals(readFileSync(appPath)));

  // Matching If-None-Match (exact and list) returns 304 with empty body.
  const notMod = mockRes();
  await serveStatic(
    { url: `/app.js?v=${version}`, headers: { "if-none-match": `"other", ${first.headers.ETag}` } },
    notMod,
    "/app.js",
    build,
  );
  assert.equal(notMod.code, 304);
  assert.equal(notMod.body, null);
  assert.equal(notMod.headers.ETag, first.headers.ETag);
  assert.equal(notMod.headers["Cache-Control"], "public, max-age=31536000, immutable");

  // Non-matching If-None-Match returns 200.
  const mismatch = mockRes();
  await serveStatic({ url: `/app.js?v=${version}`, headers: { "if-none-match": '"stale-etag"' } }, mismatch, "/app.js", build);
  assert.equal(mismatch.code, 200);

  // Shell keeps no-store, must-revalidate and never emits ETag or 304.
  const shell = mockRes();
  await serveStatic({ url: "/", headers: { "accept-encoding": "gzip", "if-none-match": "*" } }, shell, "/", build);
  assert.equal(shell.code, 200);
  assert.equal(shell.headers["Cache-Control"], "no-store, must-revalidate");
  assert.equal(shell.headers.ETag, undefined);
  assert.equal(shell.headers["Content-Encoding"], "gzip");
  assert.ok(gunzipSync(shell.body).toString("utf8").includes("<!"));

  // Cache invalidates when file mtime/size changes.
  const tmpFile = path.join(PUBLIC_DIR, "__perf_phase2_tmp__.txt");
  try {
    await writeFile(tmpFile, "alpha ".repeat(600), "utf8");
    const r1 = mockRes();
    await serveStatic({ url: "/__perf_phase2_tmp__.txt", headers: { "accept-encoding": "gzip" } }, r1, "/__perf_phase2_tmp__.txt", null);
    assert.equal(r1.code, 200);
    assert.equal(r1.headers["Content-Type"], "text/plain; charset=utf-8");

    const future = new Date(Date.now() + 5000);
    await writeFile(tmpFile, "bravo ".repeat(650), "utf8");
    await utimes(tmpFile, future, future);
    const r2 = mockRes();
    await serveStatic(
      { url: "/__perf_phase2_tmp__.txt", headers: { "accept-encoding": "gzip", "if-none-match": r1.headers.ETag } },
      r2,
      "/__perf_phase2_tmp__.txt",
      null,
    );
    assert.equal(r2.code, 200);
    assert.notEqual(r2.headers.ETag, r1.headers.ETag);
    assert.ok(gunzipSync(r2.body).toString("utf8").startsWith("bravo "));
  } finally {
    await rm(tmpFile, { force: true });
    resetGzipCache();
  }
});

test("createBridgeChannel reads log incrementally and handles truncation and partial lines", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-el-tail-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const log = path.join(dir, "matrix-bridge.log");
  writeFileSync(log, "[10:00:00] <- Alice: first\n", "utf8");
  const bridge = createBridgeChannel({ logPath: log, outboxPath: path.join(dir, "outbox.txt") });

  const r1 = await bridge.readAsync(0);
  assert.equal(r1.entries.length, 1);
  assert.equal(r1.entries[0].text, "first");
  assert.equal(r1.offset, statSync(log).size);

  // Unchanged size returns empty immediately without advancing.
  const r2 = await bridge.readAsync(r1.offset);
  assert.deepEqual(r2, { offset: r1.offset, entries: [] });

  // Sync twin matches.
  assert.deepEqual(bridge.read(r1.offset), { offset: r1.offset, entries: [] });

  // Partial line (no trailing newline) holds offset until completed.
  appendFileSync(log, "[10:00:01] <- Alice: half", "utf8");
  const r3 = await bridge.readAsync(r1.offset);
  assert.deepEqual(r3, { offset: r1.offset, entries: [] });

  appendFileSync(log, " done\n", "utf8");
  const r4 = await bridge.readAsync(r3.offset);
  assert.equal(r4.entries.length, 1);
  assert.equal(r4.entries[0].text, "half done");
  assert.equal(r4.offset, statSync(log).size);

  // Truncation/rotation resets offset to 0.
  truncateSync(log, 0);
  appendFileSync(log, "[10:01:00] <- Bob: rotated\n", "utf8");
  const r5 = await bridge.readAsync(r4.offset);
  assert.equal(r5.entries.length, 1);
  assert.equal(r5.entries[0].text, "rotated");
  assert.equal(r5.offset, statSync(log).size);
});

test("ElementChannel.save coalesces async writes and supports sync flush", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-el-save-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const stateFile = path.join(dir, "element.json");
  const el = new ElementChannel({
    config: { jobsFile: path.join(dir, "jobs.json"), assistantFile: path.join(dir, "assistant.json") },
    stateFile,
    onLog: () => {},
  });
  el.seq = 1;
  const p1 = el.save();
  el.seq = 2;
  const p2 = el.save();
  el.seq = 3;
  const p3 = el.save();
  await Promise.all([p1, p2, p3]);
  assert.equal(JSON.parse(readFileSync(stateFile, "utf8")).seq, 3);

  el.seq = 4;
  el.save({ sync: true });
  assert.equal(JSON.parse(readFileSync(stateFile, "utf8")).seq, 4);
});

test("Pool.chains cleans up settled paths while keeping per-path serialization", async (t) => {
  const pool = new Pool(1);
  t.after(() => pool.close());

  const pathA = "pool-chain-leak-fixture/a";
  const pathB = "pool-chain-leak-fixture/b";
  const p1 = pool.run({ wtPath: pathA, depth: "fast" });
  const p2 = pool.run({ wtPath: pathB, depth: "fast" });
  assert.ok(pool.chains.size >= 1, "active paths occupy chains while pending");
  await Promise.allSettled([p1, p2]);
  // Allow the microtask `.finally()` cleanup on `next` to run.
  await new Promise((r) => setImmediate(r));
  assert.equal(pool.chains.size, 0, "settled chains are removed from Pool.chains");
  assert.equal(pool.active.size, 0, "active map is empty after settlement");
});

test("registeredWorktreesAsync, probeVersionOnlyAsync, and filesUnderAsync match sync twins", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "wtgui-collision-async-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = path.join(root, "repo").replace(/\\/g, "/");
  mkdirSync(repo, { recursive: true });
  const run = (args) =>
    execFileSync("git", ["-C", repo, ...args], {
      encoding: "utf8",
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
    }).trim();

  execFileSync("git", ["init", "-q", "-b", "main", repo], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  run(["config", "user.email", "panel@example.test"]);
  run(["config", "user.name", "panel"]);
  writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }, null, 2));
  run(["add", "."]);
  run(["commit", "-qm", "v1"]);
  const tipA = run(["rev-parse", "HEAD"]);
  writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name: "x", version: "1.0.1" }, null, 2));
  run(["add", "."]);
  run(["commit", "-qm", "v2"]);
  const tipB = run(["rev-parse", "HEAD"]);
  rmSync(path.join(repo, "package.json"));

  const syncList = registeredWorktrees(repo);
  const asyncList = await registeredWorktreesAsync(repo);
  assert.deepEqual(asyncList, syncList);

  const pair = { files: ["package.json"], a: { path: repo, name: "a", head: tipA }, b: { path: repo, name: "b", head: tipB } };
  const fixedNow = () => new Date("2026-12-31T00:00:00.000Z");
  const syncVer = probeVersionOnly(pair, { now: fixedNow });
  const asyncVer = await probeVersionOnlyAsync(pair, { now: fixedNow });
  assert.deepEqual(asyncVer, syncVer);
  assert.equal(asyncVer.versionOnly, true);

  mkdirSync(path.join(repo, "untracked", "nested"), { recursive: true });
  writeFileSync(path.join(repo, "untracked", "a.txt"), "1");
  writeFileSync(path.join(repo, "untracked", "nested", "b.txt"), "2");
  const syncFiles = filesUnder(repo, "untracked/").sort();
  const asyncFiles = (await filesUnderAsync(repo, "untracked/")).sort();
  assert.deepEqual(asyncFiles, syncFiles);
});
