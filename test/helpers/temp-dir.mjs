// THE SUITE'S ONE TEMP-DIRECTORY TEARDOWN.
//
// A test's `t.after` hook is the last code it runs, and on Windows that hook is where a green file turns red: the
// folder the test just used can still hold a handle Windows has not released (EBUSY, EPERM) or a file another part
// of the same process is still writing (ENOTEMPTY, the rmdir finding a child that appeared after the walk).
// Measured on this host on 2026-12-18 (queue row 1249): `test/assistant-system-briefing.test.js` answered ENOTEMPTY
// on a system temp folder whose every assertion had passed, and that is the third separate row to pay the same
// paragraph of explanation. The pattern one worker already used, a plain rmdir retried, is worth having ONCE.
//
// WHAT THIS ADDS OVER `rm(dir, { recursive: true, force: true, maxRetries })`. Node's own rm already retries
// EBUSY/EMFILE/ENFILE/ENOTEMPTY/EPERM with a linear backoff, and every retry it makes is SILENT: the call answers
// ok and nothing says the folder was contended. This wrapper keeps the retry brief and bounded, and it RECORDS the
// shape it met (which code, how many times, how many attempts) so a green file that needed six retries can be read
// as the signal it is instead of as nothing at all. It also applies the same policy to every call site, which a
// per-test `maxRetries` cannot: five tests in this suite retried with five different numbers.
//
// WHAT IT MUST NEVER DO. A directory that cannot be removed is a fact about the test, not a flake to be swallowed.
// Only the three measured codes are retried; any other error is rethrown on the first attempt, and a tolerated code
// that is still failing when the budget runs out is rethrown with every code seen and the attempt count in the
// message. A teardown that silently leaves a folder behind makes the next run's failure the one somebody debugs.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// The three shapes measured on this host. EBUSY and EPERM are a handle the OS has not released yet (an antivirus
// read, a just-closed child process, a file whose close is still on its way); ENOTEMPTY is a child that arrived
// between the rmdir's listing and the rmdir itself, which is what a debounced writer does to its own folder.
export const RETRY_CODES = Object.freeze(["EBUSY", "EPERM", "ENOTEMPTY"]);

// Brief and bounded: 12 retries over roughly 1.2 s of backoff for the worst case. A folder that is still there
// after that is not contended, it is undeletable.
export const DEFAULT_RETRIES = 12;
export const DEFAULT_BASE_DELAY_MS = 15;
export const DEFAULT_MAX_DELAY_MS = 120;

const defaultRemove = (dir, options) => rm(dir, options);
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Every removal that needed more than the first attempt, newest last. Bounded so a long full-suite run cannot grow
// it without limit; a reader who wants the shapes asks for it, and the count is what a report quotes.
const records = [];
const MAX_RECORDS = 50;

/** What this module has recorded about contended removals. A copy, so a caller cannot edit the history. */
export function tempDirRecords() {
  return records.map((record) => ({ ...record, codes: { ...record.codes } }));
}

/** Forget what has been recorded. For a test that asserts on the record itself. */
export function clearTempDirRecords() {
  records.length = 0;
}

/** `EBUSY 2, ENOTEMPTY 1 over 3 attempts` - the reason a removal was not a first-attempt removal. */
export function describeShapes(codes, attempts) {
  const parts = Object.entries(codes)
    .filter(([, count]) => count > 0)
    .map(([code, count]) => `${code} ${count}`);
  const at = attempts === 1 ? "1 attempt" : `${attempts} attempts`;
  return parts.length ? `${parts.join(", ")} over ${at}` : `removed on the first ${at}`;
}

function remember(record) {
  records.push(record);
  if (records.length > MAX_RECORDS) records.shift();
  return record;
}

/** A temp folder under the OS temp root, with no teardown of its own; pair it with `teardownTempDir`. */
export async function makeTempDir(prefix = "wtgui-") {
  return mkdtemp(path.join(os.tmpdir(), prefix));
}

/**
 * Remove one temp folder, retrying the three measured shapes briefly.
 *
 * Answers `{ dir, attempts, codes, reason }` where `codes` counts what was met and `reason` is the sentence a log or
 * a report can carry. Throws on any other error at once, and throws after the budget with the shapes named.
 *
 * `remove` and `sleep` are injectable so a unit test can drive each shape without a real lock or a real wait.
 */
export async function removeTempDir(
  dir,
  {
    retries = DEFAULT_RETRIES,
    baseDelayMs = DEFAULT_BASE_DELAY_MS,
    maxDelayMs = DEFAULT_MAX_DELAY_MS,
    remove = defaultRemove,
    sleep = defaultSleep,
    onRetry = null,
  } = {},
) {
  const codes = {};
  let attempts = 0;
  let lastError = null;
  const budget = Math.max(0, Number(retries) || 0) + 1;

  while (attempts < budget) {
    attempts += 1;
    try {
      await remove(dir, { recursive: true, force: true });
      const reason = describeShapes(codes, attempts);
      const record = { dir, attempts, codes, reason, at: new Date().toISOString() };
      return attempts > 1 ? remember(record) : record;
    } catch (error) {
      const code = String(error?.code || "");
      if (!RETRY_CODES.includes(code)) {
        // Not one of the measured shapes: a refusal is a fact, so it is said on the first attempt and never
        // retried into a longer wait that hides it.
        remember({ dir, attempts, codes: { ...codes, [code || "unknown"]: 1 }, reason: describeShapes({ ...codes, [code || "unknown"]: 1 }, attempts), at: new Date().toISOString() });
        throw error;
      }
      lastError = error;
      codes[code] = (codes[code] || 0) + 1;
      if (attempts >= budget) break;
      onRetry?.({ dir, attempt: attempts, code, error });
      const wait = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempts - 1));
      await sleep(wait);
    }
  }

  const reason = describeShapes(codes, attempts);
  remember({ dir, attempts, codes: { ...codes }, reason, at: new Date().toISOString() });
  const error = new Error(`temp dir could not be removed: ${dir} (${reason}): ${lastError?.message || "no error reported"}`);
  error.code = lastError?.code;
  error.dir = dir;
  error.attempts = attempts;
  error.codes = { ...codes };
  error.cause = lastError;
  throw error;
}

/** Register the retrying removal as a test's `t.after`. Call it AFTER every writer into `dir` is stopped. */
export function teardownTempDir(t, dir, options = {}) {
  t.after(() => removeTempDir(dir, options));
}

/** A fresh temp folder whose removal is already registered. The one call a test that only needs a folder makes. */
export async function tempDir(t, prefix = "wtgui-", options = {}) {
  const dir = await makeTempDir(prefix);
  teardownTempDir(t, dir, options);
  return dir;
}
