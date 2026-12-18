// The ONE temp-dir teardown, proved shape by shape (queue row 1249).
//
// Each tolerated code is driven through an injected `remove`: a real lock is not something a test can ask for on
// demand, and the point here is the helper's decision (retry this, do not retry that, record why) rather than the
// kernel's. Two tests go to the real disk: a first-attempt removal of a folder with a nested file, and a folder a
// live process is working in, which Windows answers EBUSY to and the helper must refuse to swallow.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import {
  RETRY_CODES,
  clearTempDirRecords,
  makeTempDir,
  removeTempDir,
  tempDir,
  tempDirRecords,
} from "./helpers/temp-dir.mjs";

const noSleep = async () => {};

// A coded error is what the helper's retry decision reads, so the message carries the folder's name the way the
// fs error does; it is a made-up name, never a path on this machine, because a drive-letter literal in this repo is
// refused by the absolute-paths gate.
function coded(code, dir = "tmp/whatever") {
  return Object.assign(new Error(`${code}: a shape the teardown met, ${dir}`), { code });
}

// An injected removal that answers `code` for the first `times` calls and then removes. `calls` is how many times
// the helper asked, which is the assertion about the retry budget rather than about the error.
function flaky(times, code) {
  let left = times;
  const calls = [];
  return {
    calls,
    async remove(dir, options) {
      calls.push({ dir, options });
      if (left > 0) {
        left -= 1;
        throw coded(code, dir);
      }
    },
  };
}

test("a folder removed on the first attempt answers one attempt and records nothing", async () => {
  const dir = await makeTempDir("wtgui-tempdir-plain-");
  await writeFile(path.join(dir, "a.txt"), "x", "utf8");
  await mkdir(path.join(dir, "nested", "deeper"), { recursive: true });
  await writeFile(path.join(dir, "nested", "deeper", "b.txt"), "y", "utf8");

  const record = await removeTempDir(dir, { sleep: noSleep });
  assert.equal(record.attempts, 1);
  assert.deepEqual(record.codes, {});
  assert.equal(record.reason, "removed on the first 1 attempt");
  await assert.rejects(readdir(dir), { code: "ENOENT" }, "the folder is gone");
});

for (const code of RETRY_CODES) {
  test(`${code} is retried briefly and recorded with the reason`, async () => {
    clearTempDirRecords();
    const dir = await makeTempDir("wtgui-tempdir-shape-");
    const remove = flaky(2, code);

    const record = await removeTempDir(dir, { remove: remove.remove, sleep: noSleep });
    assert.equal(remove.calls.length, 3, `${code} twice then the removal itself`);
    assert.equal(record.attempts, 3);
    assert.deepEqual(record.codes, { [code]: 2 });
    assert.equal(record.reason, `${code} 2 over 3 attempts`);

    // The reason is kept where a reader can find it, not only in the returned copy.
    const logged = tempDirRecords().filter((entry) => entry.dir === dir);
    assert.equal(logged.length, 1, "a contended removal is in the record");
    assert.deepEqual(logged[0].codes, { [code]: 2 });
    assert.match(logged[0].reason, new RegExp(`${code} 2`));
  });
}

test("a code that is not one of the measured shapes fails on the first attempt, never retried", async () => {
  clearTempDirRecords();
  const dir = await makeTempDir("wtgui-tempdir-other-");
  const remove = flaky(9, "EACCES");

  await assert.rejects(removeTempDir(dir, { remove: remove.remove, sleep: noSleep }), { code: "EACCES" });
  assert.equal(remove.calls.length, 1, "a refusal is a fact, so it is said at once");
  assert.equal(tempDirRecords().filter((entry) => entry.dir === dir).length, 1);
});

test("a folder that is never released fails loudly, with the shapes and the budget in the sentence", async () => {
  clearTempDirRecords();
  const dir = await makeTempDir("wtgui-tempdir-stuck-");
  const remove = flaky(Number.POSITIVE_INFINITY, "EBUSY");

  await assert.rejects(removeTempDir(dir, { remove: remove.remove, sleep: noSleep, retries: 3 }), (error) => {
    assert.equal(error.code, "EBUSY");
    assert.equal(error.attempts, 4, "the first attempt plus three retries");
    assert.deepEqual(error.codes, { EBUSY: 4 });
    assert.equal(error.dir, dir);
    assert.match(error.message, /could not be removed/);
    assert.match(error.message, /EBUSY 4 over 4 attempts/);
    return true;
  });
  assert.equal(remove.calls.length, 4, "and it stopped at the budget instead of retrying forever");
});

// The real thing: Windows refuses to rmdir a folder a live process is working in, so this is the undeletable
// directory the acceptance asks for, not a simulated one. POSIX removes it happily, so the test is this platform's.
test(
  "a real folder a live process is working in is retried, then refused out loud and left in place",
  { skip: process.platform !== "win32" ? "only Windows holds a directory a child process has as its cwd" : false },
  async () => {
    const dir = await makeTempDir("wtgui-tempdir-held-");
    const marker = path.join(dir, "held.marker");
    // The child writes a marker into the folder once it has chdir'd there, so the lock is known to be held rather
    // than hoped for; then it sits still while the teardown tries.
    const script = `process.chdir(${JSON.stringify(dir)}); require("node:fs").writeFileSync(${JSON.stringify(marker)}, "1"); setTimeout(() => {}, 20000);`;
    const child = spawn(process.execPath, ["-e", script], { stdio: "ignore", windowsHide: true });
    try {
      const until = Date.now() + 10_000;
      while (!existsSync(marker)) {
        if (Date.now() > until) throw new Error(`the held child never entered ${dir}`);
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      await assert.rejects(removeTempDir(dir, { retries: 2, baseDelayMs: 5, maxDelayMs: 10 }), (error) => {
        assert.equal(error.code, "EBUSY", `a live cwd answers EBUSY here, got ${error.code}`);
        assert.equal(error.attempts, 3);
        assert.deepEqual(error.codes, { EBUSY: 3 });
        return true;
      });
      const left = (await readdir(dir)).filter((name) => name !== "held.marker");
      assert.deepEqual(left, [], "and the folder is still there, not pretended away");
    } finally {
      child.kill();
    }
  },
);

test("tempDir registers its own removal, and a later hook sees the folder gone", async (t) => {
  const dir = await tempDir(t, "wtgui-tempdir-hook-");
  await writeFile(path.join(dir, "a.txt"), "x", "utf8");
  // Registered after tempDir's hook, and node:test runs after hooks in registration order, so this one looks at the
  // folder after the teardown has removed it.
  t.after(async () => {
    await assert.rejects(readdir(dir), { code: "ENOENT" });
  });
});
