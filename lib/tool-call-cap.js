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
