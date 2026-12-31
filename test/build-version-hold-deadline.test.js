// A DEADLINE THE LOOP CANNOT REACH IS NOT A SLOW SCAN (queue row 1758). The live panel logged three
// `the static bundle scan did not answer within 1200 ms - serving the last good bundle` lines in 23 seconds, each under
// a hold of 700 to 1000 ms, and the scan answered a moment later. So the deadline asks the loop sampler how long the
// loop had been held, and when that explains the miss it waits once more instead of serving the stale bundle - said
// out loud, bounded, and never for a scan that is merely slow. These cases hold the three shapes apart.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createBuild, readBundle } from "../lib/build-version.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (read, timeoutMs = 3000) => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (Date.now() > deadline) throw new Error("the log line never arrived");
    await sleep(10);
  }
};

async function fixture(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-build-hold-"));
  await mkdir(path.join(dir, "core"), { recursive: true });
  await writeFile(path.join(dir, "index.html"), '<html><head><link rel="stylesheet" href="/style.css" /></head><body><script src="/app.js"></script></body></html>\n');
  await writeFile(path.join(dir, "app.js"), "console.log('app');\n");
  await writeFile(path.join(dir, "style.css"), "body { margin: 0; }\n");
  await writeFile(path.join(dir, "core", "util.js"), "export const one = 1;\n");
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("a scan that was due while the loop was held is waited for once, not called slow", async (t) => {
  const dir = await fixture(t);
  const said = [];
  // The scan is fine; it finishes 260 ms after the 120 ms deadline. That is the shape a held loop leaves: the read is
  // ready, the timer under it was late. The sampler reports a 700 ms hold in its last ten seconds.
  const build = createBuild({
    publicDir: dir,
    log: (line) => said.push(line),
    scanTimeoutMs: 120,
    holdExtensionMs: 600,
    loopHeldMs: () => 700,
    bundleReader: async (publicDir) => {
      await sleep(260);
      return readBundle(publicDir);
    },
  });
  t.after(() => build.close());

  const answer = await build.current();
  assert.match(answer.version, /^[0-9a-f]{12}$/, "the scan's own answer is what the page gets");
  const text = said.join("\n");
  assert.match(text, /was due at 120 ms while the panel's loop was held 700 ms - waiting 600 ms more/, "the extension is said out loud");
  assert.doesNotMatch(text, /did not answer within 120 ms/, "and the stale-bundle line is not written for it");
});

test("the extension is bounded: a scan that never answers still ends in the same line", async (t) => {
  const dir = await fixture(t);
  const said = [];
  const build = createBuild({
    publicDir: dir,
    log: (line) => said.push(line),
    scanTimeoutMs: 120,
    holdExtensionMs: 150,
    retryAfterMs: 60_000,
    loopHeldMs: () => 900,
    bundleReader: () => new Promise(() => {}),
  });
  t.after(() => build.close());

  const answer = await build.current();
  assert.equal(answer.version, "", "no bundle was ever read, so the shell is unversioned");
  const text = said.join("\n");
  assert.match(text, /waiting 150 ms more/, "the wait is bounded by holdExtensionMs, not by the hold");
  assert.match(text, /did not answer within 120 ms - serving the last good bundle/, "and the real failure is still said plainly");
});

test("a hold shorter than half the deadline does not credit the scan with it", async (t) => {
  const dir = await fixture(t);
  const said = [];
  const build = createBuild({
    publicDir: dir,
    log: (line) => said.push(line),
    scanTimeoutMs: 120,
    holdExtensionMs: 600,
    // 40 ms is a third of the deadline: it cannot explain a miss, and crediting it would hide a slow scan.
    loopHeldMs: () => 40,
    bundleReader: () => new Promise(() => {}),
  });
  t.after(() => build.close());

  await build.current();
  const text = said.join("\n");
  assert.doesNotMatch(text, /waiting/, "no extension for a hold that does not explain the miss");
  assert.match(text, /did not answer within 120 ms - serving the last good bundle/, "the scan is judged on its own");
});

test("without a sampler reading the deadline behaves exactly as it always did", async (t) => {
  const dir = await fixture(t);
  const said = [];
  const build = createBuild({
    publicDir: dir,
    log: (line) => said.push(line),
    scanTimeoutMs: 120,
    bundleReader: async (publicDir) => {
      await sleep(260);
      return readBundle(publicDir);
    },
  });
  t.after(() => build.close());

  await build.current();
  await until(async () => said.some((line) => /did not answer within 120 ms/.test(line)), 2000);
  assert.match(said.join("\n"), /did not answer within 120 ms/, "a panel with no sampler keeps the old line and the old wait");
});
