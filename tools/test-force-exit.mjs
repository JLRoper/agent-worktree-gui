// WHICH TEST FILES MAY RUN UNDER `--test-force-exit`, AND THE FIVE THAT MAY NOT.
//
// WHY IT IS A SEPARATE MODULE. Two runners ask this question - `tools/test-batches.mjs` (the landing gate) and
// `tools/test-changed.mjs` (the focused gate a worker runs while it works) - and a second copy of the exception list
// would drift the moment one of them was edited. The list is a property of the files and this Node/Windows pair, not
// of one command.
//
// WHY THE FLAG. A test file whose tests have all answered can still hold a handle open (a server that was not
// closed, a timer, a socket), and `node --test` waits for the file's process instead of reporting the file. Row 787
// measured one such file at 99,975 ms - five green tests and then 90 seconds of nothing, killed at its own bound
// (docs/reports/row-787-spawn-test-linger-2026-11-29.html) - and row 569's stall at 91 results with a frozen log was
// the same shape (docs/reports/npm-test-stall-2026-11-28.html). `--test-force-exit` makes the runner stop when the
// tests are done rather than when the handles are.
//
// WHY THESE FIVE ARE REFUSED IT. On Node 26 on Windows the flag races the async close of a file that closes a raw
// HTTP server or the panel: libuv asserts `!(handle->flags & UV_HANDLE_CLOSING)` and a file whose tests all passed is
// reported failed (2026-11-30). Those files close their own handles and exit normally, so they run in the same gate
// WITHOUT the flag; every other file takes it. The set is by path because that is what the flag is decided on, before
// any file starts. `test/interactive-traffic.test.js` was measured into the list on row 1000: with the flag it fails
// as a file-level `test failed` with all five of its tests green, three runs in a row, and without it 5 of 5 pass.
//
// `test/maintenance.test.js` was measured into the list on row 1249, and the measurement names the handle rather than
// the file: its panel test alone (everything else skipped by name pattern) crashed 1 run in 8 under four-way parallel
// load with the flag, the other 26 tests together crashed 0 in 8, the whole file crashed 3 in 8, and the whole file
// without the flag crashed 0 in 8 and still ended on its own in about five seconds. The handle is the sandbox
// panel's three pipes, closed asynchronously, and the forced exit arrives mid-close. It is the same shape as the
// four above and it was simply missed when the list was written.
export const NO_FORCE_EXIT = new Set([
  "test/prompt-budget.test.js",
  "test/skills.test.js",
  "test/todo-tail.test.js",
  "test/interactive-traffic.test.js",
  "test/maintenance.test.js",
]);

// The split, in the selector's order so a run's files stay where the plan put them. A path outside `test/` cannot be
// one of the three exceptions (they are named by their repo-relative path) and is therefore always forced.
export function splitForceExit(files) {
  const forced = [];
  const safe = [];
  for (const file of Array.isArray(files) ? files : []) {
    const key = String(file).replace(/\\/g, "/");
    const at = key.lastIndexOf("test/");
    const named = at >= 0 ? key.slice(at) : key;
    (NO_FORCE_EXIT.has(named) ? safe : forced).push(file);
  }
  return { forced, safe };
}
