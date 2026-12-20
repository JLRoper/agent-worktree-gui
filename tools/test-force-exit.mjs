// WHICH TEST FILES MAY RUN UNDER `--test-force-exit`, AND THE NINE THAT MAY NOT.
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
// WHY THESE NINE ARE REFUSED IT. On Node 26 on Windows the flag races the async close of a file that closes a raw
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
//
// `test/turnover-base.test.js` was REPORTED in this shape (row 1255: one crash at teardown, all 13 tests green,
// under 8-way load) and was NOT measured into it, because it did not reproduce here: 12 runs of the file under
// under 8-way load with the flag (8 of them with the runner's output captured through a file, 4 through a pipe),
// each run 81 to 128 s with 87 passing and 0 failing, and 0 crashes. One run of the file alone with the flag was
// also clean (13 of 13). Its report is docs/reports/turnover-base-teardown-2026-12-18.html and the counts are in it.
// The one live handle the file did leave at teardown was the store's 700 ms debounced write (lib/jobs/persist.js:87),
// which neither test stopped; the file stops it now, in both tests that build a store. That is not the same as naming
// the cause of a libuv assertion nobody has reproduced, so the file stays OUT of this set until a crash is
// measured, and a run of it that crashes is evidence to reopen row 1255 rather than to edit this list.
//
// `test/assistant-role-restart.test.js` was MEASURED into the list (row 1325): its last case boots a real sandbox panel
// (`startPanel({})`, tools/panel-testkit.mjs spawns server.js on three pipes) and the forced exit races those pipes
// exactly as it did for maintenance. The measurement is the shape row 1249 used - the subject FIRST in an argv longer
// than the concurrency, seven panel-booting neighbours around it, `--test-concurrency=8 --test-force-exit`, 20 runs:
// run 3 aborted with `Assertion failed: !(handle->flags & UV_HANDLE_CLOSING), file src\win\async.c, line 94`, exit 1,
// 76 pass and 2 file-level fails with every case green, and run 18 answered 75 pass 1 fail with no abort at all (the
// fixture's teardown, repaired in the same landing: its `rm` was registered BEFORE the hook that clears the timers,
// and the pick arms a 400 ms debounced write). The other 18 runs were clean, and the file ALONE with the flag was
// clean too - the abort needs the load. Without the flag the same file exits on its own in about 2 s (4 of 4), so
// nothing is held; the bank of runs without the flag, and its counts, are in
// docs/reports/flake-diagnosis-3.31.12-2026-12-20.html.
//
// THE THREE PANEL-BOOTING FILES ROW 1341 MEASURED are the last three entries, and they are the same handle as
// role-restart's: each boots a real sandbox panel (`startPanel({})` - tools/panel-testkit.mjs spawns server.js on
// three pipes) - so the forced exit arrives while libuv is still closing those pipes. Two of them were already NAMED
// by the abort in row 1325's own capture: `test/assistant-hard-restart.test.js` was the neighbour that aborted in
// run 10 of that row's 12 (a file-level `test failed` at 4272 ms with the libuv assertion and every case green), and
// `test/panel-liveness-reattach.test.js` was the neighbour that aborted in its group run. THIS ROW'S OWN CAPTURE DID
// NOT REPRODUCE IT and that is recorded rather than smoothed over: three runs of that shape with the three subjects
// FIRST in an argv longer than the concurrency and seven panel-booting neighbours around them
// (`--test-concurrency=8 --test-force-exit`) answered 76 of 76, exit 0, and zero `UV_HANDLE_CLOSING` lines in any log,
// at 78 to 90 s a run - 3 runs, 0 aborts. The entries below therefore rest on the row-1325 captures plus the
// mechanism, not on a fresh abort, and a later reader is not being told a count this row did not measure.
//
// EACH ONE'S OWN COUNT, which is the count written beside its entry: `assistant-hard-restart` 1 file-level abort
// with all cases green (row 1325, the 4272 ms entry) and 0 in this row's 3 runs; `panel-liveness-reattach` 1 abort in
// a forced group run (row 1325) and 0 in this row's 3; `assistant-rename` 1 ENOTEMPTY at its :104 case in the batch
// (row 1325 - every assertion passed; its fixture's removal order was repaired in that landing, and this row repaired
// the same order in assistant-hard-restart) and 0 libuv aborts in this row's 3 runs. Without the flag each of the
// three exits on its own: the safe half of this row's proof answered every case three times per file.
//
// WHAT IS LEFT OUT, and why. `test/turnover-base.test.js` stays out (reported at row 1255, never reproduced, 12 runs
// clean - above). The seven panel-booting neighbours this row ran in the forced half, and every other file that
// imports `startPanel`, stay out because no abort has ever named them: an entry is made by a measured crash, never by
// membership of a category, so a future abort naming one of them is the evidence that adds it - which is exactly how
// maintenance, interactive-traffic and role-restart joined.
export const NO_FORCE_EXIT = new Set([
  "test/prompt-budget.test.js",
  "test/skills.test.js",
  "test/todo-tail.test.js",
  "test/interactive-traffic.test.js",
  "test/maintenance.test.js",
  "test/assistant-role-restart.test.js",
  "test/assistant-hard-restart.test.js", // 1 file-level abort with every case green (row 1325, 4272 ms); 0 in this row's 3 forced runs
  "test/panel-liveness-reattach.test.js", // 1 abort in a forced group run (row 1325); 0 in this row's 3 forced runs
  "test/assistant-rename.test.js", // 1 ENOTEMPTY at its :104 case (row 1325, removal order fixed there); 0 libuv aborts in this row's 3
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
