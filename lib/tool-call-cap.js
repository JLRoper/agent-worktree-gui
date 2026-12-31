// THE TOOL-CALL CAP: the number itself, in a module of its own so nothing that measures a turn has to import the
// jobs store to learn it (queue row 1625).
//
// The cap is the reader's number and it is NOT moved by this row: 200 calls is right, and the defect was what the
// panel did after the 200th. Two different numbers in this repo sit at 200 and they are not the same thing:
//
//   TOOL_CALL_CAP            (this file) how many calls a TURN may make. The gateway ends the run when it is spent.
//   TOOL_TIMING_CAP          (lib/jobs.js) how many per-call timings the record KEEPS. It is a list length, and a
//                            turn past it keeps counting on `toolCallCount` while the list stops growing.
//
// A reader that used the second as the first would call every 200-call turn capped, and would read a 400-call turn as
// exactly 200. So both are named, and `capHit` in ./run-cap.js reads the counter.
export const TOOL_CALL_CAP = 200;

// THE RESERVE (queue row 1711): the part of the budget a turn keeps back for its CLOSE.
//
// MEASURED, and it is the worst shape a landing takes: a run reached 201 of its 200 calls and the cut fell on the turn
// that would have written its final message. The work had landed - a merged PR and a merged repair - and the record of
// it did not exist: no final message, no TODO reconciliation, no DELIVER lines, so the board read the run as having
// said nothing and the next wake had to rebuild the landing out of git.
//
// The cap is a CUT and not a warning: the gateway ends the turn when the next tool call would be the 201st, and a turn
// that ends there has no text left to write. `clarify` answered earlier cannot rescue it either. So the number that
// matters to a run is not the cap but the WORK LIMIT - the cap less this reserve - and the reserve is spent on the
// close: one or two reads (a `git log` to reconcile the TODO list, the PR's merge SHA) and then the final message,
// which costs no tool call at all.
//
// TWENTY and not four: the panel steers a run when its own count reaches the work limit (`capSteerFor` in
// ./run-budget-steer.js), and that pass runs about every 15 s while a working run can spend a call every few seconds.
// A reserve sized to the close alone would let a fast run spend the steer before the panel could send it; a tenth of
// the budget absorbs a missed pass or three and still leaves the close unspent. The cap itself is NOT moved by this:
// a bigger number moves the same cliff further out, and the cliff is what cut the close.
export const TOOL_CALL_RESERVE = 20;

/** The calls a turn may spend on WORK: the cap less the reserve its close is owed (`capReserve`, ./run-cap.js). */
export const TOOL_CALL_WORK_LIMIT = TOOL_CALL_CAP - TOOL_CALL_RESERVE;
