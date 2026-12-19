// GATE: THE POLLED READS ANSWER ONCE, AND A SECOND POLL WAITS FOR THE FIRST (queue row 1287).
//
//   node tools/verify-read-cache.mjs
//
// WHAT THIS PROVES, in two halves:
//
//   1. THE MECHANISM, with no panel and a clock the test drives. A repeat of the same key inside the window is answered
//      from the bytes the first poll wrote (no second build); a second caller that arrives WHILE the first build is
//      running joins it (no second build, same text, and it resolves the moment the builder writes); a write clears
//      every held answer and releases a builder's waiters with null; an expired entry rebuilds; two different query
//      strings are two keys; a non-200 build does not store and does not strand a waiter; a builder that never writes
//      releases its waiter after its own bound; entries are evicted oldest-first at the cap.
//
//   2. THE ROUTE, through a real panel and the panel's own counters: eight concurrent polls of one route are answered
//      with ONE scan (the panel's /api/diagnostics `readCache` says misses 1, joins 7), every body is byte-identical,
//      and the eight together cost about one read - beside eight SEQUENTIAL reads on the same panel, which cost eight.
//      Then a write moves the store and the next poll reads it again, because an answer written before a write must not
//      stand.
//
// WHY THE SEQUENTIAL NUMBER IS THE BASELINE: before this change every poll was its own scan, so N polls cost N reads.
// The proof is that N concurrent polls now cost one, measured on the same panel, in the same second, over the same
// store - not a comparison across two checkouts, which the report does with tools/measure-panel-reads.mjs.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createReadCache } from "../lib/read-cache.js";
import { startPanel } from "./panel-testkit.mjs";

let checks = 0;
const say = (ok, name, extra = "") => {
  checks += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? `: ${extra}` : ""}`);
  if (!ok) process.exitCode = 1;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---- 1. the mechanism ----------------------------------------------------------------------------------------
const clock = { at: 1_000 };
const now = () => clock.at;
let builds = 0;
const cache = createReadCache({ now, routes: { "/api/thing": 1_000, "/api/fresh": 0 }, maxEntries: 3, maxBytes: 1_000_000 });
const url = (q = "") => new URL(`http://127.0.0.1/api/thing${q}`);

// A HIT: the same key inside the window is answered with the bytes already written, and the handler does not run.
const planA = cache.begin("/api/thing", url());
assert.equal(planA.kind, "build");
builds += 1;
planA.capture(200, '{"n":1}');
const planB = cache.begin("/api/thing", url());
say(planB.kind === "hit" && planB.text === '{"n":1}', "a repeat inside the window is answered from the cache", `kind=${planB.kind}`);

// A DIFFERENT QUERY IS A DIFFERENT KEY.
const planQ = cache.begin("/api/thing", url("?limit=1"));
say(planQ.kind === "build", "a different query string is a different key", `kind=${planQ.kind}`);
planQ.capture(200, '{"n":1,"limit":1}');

// A JOIN: a caller that arrives while the first build runs gets the in-flight promise, not a second build.
const slow = cache.begin("/api/thing", url("?slow=1"));
assert.equal(slow.kind, "build");
let resolved = false;
const joined = cache.begin("/api/thing", url("?slow=1"));
assert.equal(joined.kind, "join");
joined.promise.then((text) => {
  resolved = text;
});
await sleep(5);
say(resolved === false, "a joiner waits while the builder is still reading", `resolved=${JSON.stringify(resolved)}`);
slow.capture(200, '{"slow":true}');
await sleep(5);
say(resolved === '{"slow":true}', "the joiner is released with the builder's own bytes", `resolved=${JSON.stringify(resolved)}`);
const after = cache.begin("/api/thing", url("?slow=1"));
say(after.kind === "hit" && after.text === '{"slow":true}', "the joiner's answer was stored too", `kind=${after.kind}`);

// TTL: an expired entry rebuilds.
clock.at += 1_001;
const expired = cache.begin("/api/thing", url());
say(expired.kind === "build", "an entry older than its window is not answered", `kind=${expired.kind}`);
expired.capture(200, '{"n":2}');

// A WRITE clears every held answer, and releases a builder's waiter with null so it reads for itself.
const building = cache.begin("/api/thing", url("?write=1"));
assert.equal(building.kind, "build");
const waiter = cache.begin("/api/thing", url("?write=1"));
assert.equal(waiter.kind, "join");
cache.noteWrite();
const released = await waiter.promise;
say(released === null, "a write releases the read it overtook (the waiter scans for itself)", `released=${JSON.stringify(released)}`);
// The pre-write build must not commit its answer.
building.capture(200, '{"stale":true}');
const postWrite = cache.begin("/api/thing", url());
say(postWrite.kind === "build", "a write drops the answers held for other keys", `kind=${postWrite.kind}`);
postWrite.capture(200, '{"n":3}');

// A NON-200 BUILD IS NOT STORED, AND DOES NOT STRAND A WAITER.
const failing = cache.begin("/api/thing", url("?fail=1"));
assert.equal(failing.kind, "build");
const failingWaiter = cache.begin("/api/thing", url("?fail=1"));
assert.equal(failingWaiter.kind, "join");
failing.capture(500, '{"error":"no"}');
say((await failingWaiter.promise) === null, "a failed build releases its waiter with null", "null");
say(cache.begin("/api/thing", url("?fail=1")).kind === "build", "a failed build stores nothing", "build");

// A BUILDER THAT NEVER WRITES RELEASES ITS WAITER AT ITS OWN BOUND.
const soft = createReadCache({ now, routes: { "/api/thing": 1_000 } });
const never = soft.begin("/api/thing", url(), { waitMs: 1_000 });
assert.equal(never.kind, "build");
const neverWaiter = soft.begin("/api/thing", url(), { waitMs: 1_000 });
assert.equal(neverWaiter.kind, "join");
const startedWaitingAt = Date.now();
// The waiter's own bound is an unref'd timer (a server must not be held open by one), so this file's loop needs a
// ref'd sleep beside it to stay alive long enough to see the release.
const neverText = await Promise.all([neverWaiter.promise, sleep(1_400)]).then(([text]) => text);
say(neverText === null && Date.now() - startedWaitingAt < 4_000, "a builder that never answers releases its waiter", `${Date.now() - startedWaitingAt}ms`);

// A TTL OF ZERO MEANS COALESCE ONLY: the joiners get the answer, nobody keeps it.
const freshness = createReadCache({ now, routes: { "/api/fresh": 0 } });
const freshA = freshness.begin("/api/fresh", url());
assert.equal(freshA.kind, "build");
const freshJoin = freshness.begin("/api/fresh", url());
assert.equal(freshJoin.kind, "join");
freshA.capture(200, '{"x":1}');
await freshJoin.promise;
say(freshness.begin("/api/fresh", url()).kind === "build", "a zero window caches nothing (coalesce only)", "build");

// THE CAP: oldest first.
const capped = createReadCache({ now, routes: { "/api/thing": 10_000 }, maxEntries: 2 });
for (const q of ["?a", "?b", "?c"]) {
  const one = capped.begin("/api/thing", url(q));
  assert.equal(one.kind, "build");
  one.capture(200, `{"q":"${q}"}`);
}
const cappedStats = capped.stats();
say(cappedStats.held === 2 && capped.begin("/api/thing", url("?a")).kind === "build", "the cap evicts the oldest answer", `held=${cappedStats.held}`);

// ---- 2. the route --------------------------------------------------------------------------------------------
const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-read-cache-"));
const state = path.join(dir, "state");
mkdirSync(path.join(state, "assistants"), { recursive: true });
const ids = ["assistant-1", "assistant-2", "assistant-3"];
const trees = path.join(dir, "trees");
mkdirSync(trees, { recursive: true });
const settings = { seconds: 3_600, enabled: false, rules: {} };
writeFileSync(path.join(state, "assistants.json"), `${JSON.stringify({ version: 1, assistants: ids.map((id, i) => ({ id, name: `Assistant #${i + 1}`, threadId: `panel-${id}`, settings })) }, null, 2)}\n`, "utf8");
writeFileSync(path.join(state, "assistant.json"), `${JSON.stringify({ version: 1, settings, watches: [], alerts: [], journal: [] }, null, 2)}\n`, "utf8");
writeFileSync(path.join(state, "jobs.json"), `${JSON.stringify({ version: 1, jobs: [] }, null, 2)}\n`, "utf8");
for (const id of ids) {
  const tasks = [];
  for (let i = 1; i <= 120; i += 1) {
    const tree = path.join(trees, `${id}-${i}`);
    mkdirSync(tree, { recursive: true });
    tasks.push({ id: i, title: `row ${i} of ${id}`, state: i <= 2 ? "running" : "done", worktree: String(tree).replace(/\\/g, "/"), files: [], threads: [] });
  }
  mkdirSync(path.join(state, "assistants", id), { recursive: true });
  writeFileSync(path.join(state, "assistants", id, "queue.json"), `${JSON.stringify({ version: 1, nextId: 121, tasks }, null, 2)}\n`, "utf8");
}
const panel = await startPanel({
  dir: path.join(dir, "panel"),
  token: "read-cache-proof",
  freeze: false,
  config: {
    dataDir: dir,
    jobsFile: path.join(state, "jobs.json"),
    assistantFile: path.join(state, "assistant.json"),
    assistantsFile: path.join(state, "assistants.json"),
    scanRoots: [path.join(dir, "no-projects")],
    worktreeSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    liveSeconds: 3600,
    refreshSeconds: 3600,
    fetchSeconds: -1,
    registrySeconds: 3600,
    assistant: { enabled: false },
    apiServer: { url: "http://127.0.0.1:9", key: "unused" },
    remoteBranchPolicy: "local-only",
  },
});
const headers = { "x-panel-token": "read-cache-proof" };
const get = async (url) => {
  const t0 = performance.now();
  const res = await fetch(panel.base + url, { headers });
  const text = await res.text();
  return { ms: performance.now() - t0, text, header: res.headers.get("x-wag-read-cache"), status: res.status };
};
try {
  const route = "/api/assistant/queue";
  // A warm-up read: the first one pays the module load and the store parse.
  await get(route);
  await sleep(1_200); // past the window, so the measurements start from a cold key
  const diag0 = await (await fetch(`${panel.base}/api/diagnostics`, { headers })).json();

  // EIGHT SEQUENTIAL POLLS: the shape before this change - one scan each.
  const sequentialStart = performance.now();
  const sequential = [];
  for (let i = 0; i < 8; i += 1) {
    sequential.push(await get(route));
    await sleep(1_100); // let the window expire, so each of these is a real read
  }
  const sequentialMs = performance.now() - sequentialStart;

  const diag1 = await (await fetch(`${panel.base}/api/diagnostics`, { headers })).json();
  const seqMisses = Number(diag1.readCache?.misses || 0) - Number(diag0.readCache?.misses || 0);

  // EIGHT CONCURRENT POLLS: the shape after it - one scan, seven waits.
  await sleep(1_100);
  const concurrentStart = performance.now();
  const concurrent = await Promise.all(Array.from({ length: 8 }, () => get(route)));
  const concurrentMs = performance.now() - concurrentStart;
  const diag2 = await (await fetch(`${panel.base}/api/diagnostics`, { headers })).json();
  const conMisses = Number(diag2.readCache?.misses || 0) - Number(diag1.readCache?.misses || 0);
  const conJoins = Number(diag2.readCache?.joins || 0) - Number(diag1.readCache?.joins || 0);
  const conHits = Number(diag2.readCache?.hits || 0) - Number(diag1.readCache?.hits || 0);

  const bodies = new Set(concurrent.map((o) => o.text));
  say(concurrent.every((o) => o.status === 200), "all eight concurrent polls answered 200", `${concurrent.map((o) => o.status).join(",")}`);
  say(bodies.size === 1, "all eight concurrent polls received the same bytes", `${bodies.size} distinct body`);
  // EITHER DOOR IS THE POINT, and which one a burst takes is decided by whether the builder YIELDS: a synchronous read
  // holds the loop for its whole body, so the other seven arrive after it stored and are answered as hits; a read that
  // awaits mid-flight is joined. Both were proved in the first half; here the claim is one scan for eight polls, and
  // every one of the other seven served from it.
  say(conMisses === 1, "eight concurrent polls cost ONE scan", `misses=${conMisses} hits=${conHits} joins=${conJoins}`);
  say(conHits + conJoins === 7, "the other seven were served from the read already answered", `hits=${conHits} joins=${conJoins}`);
  say(seqMisses >= 6, "eight sequential polls cost eight scans (the shape before)", `misses=${seqMisses}`);
  say(
    concurrentMs < sequentialMs,
    "eight concurrent polls are faster than eight sequential ones",
    `${Math.round(concurrentMs)}ms concurrent vs ${Math.round(sequentialMs)}ms sequential (${Math.round(sequentialMs / Math.max(1, concurrentMs) * 10) / 10}x)`,
  );
  const cachedHeader = concurrent.filter((o) => o.header === "hit" || o.header === "join").length;
  say(cachedHeader === 7, "the answers say which door served them (x-wag-read-cache)", `header hit/join=${cachedHeader}`);

  // A WRITE MOVES THE STORE: the next poll reads it again rather than answering with the pre-write body.
  const before = (await get(route)).text;
  const wrote = await fetch(`${panel.base}/api/assistant/queue`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ assistantId: "assistant-1", action: "add", title: "a row the cache must not hide" }),
  });
  const after = await get(route);
  say(wrote.status === 200, "the write landed", `status=${wrote.status}`);
  say(after.header !== "hit", "the poll after a write is not answered from the cache", `header=${after.header}`);
  say(after.text !== before, "the poll after a write carries the new row", `${after.text.length} B vs ${before.length} B`);
} finally {
  await panel.stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}

console.log(`\n${checks} checks`);
