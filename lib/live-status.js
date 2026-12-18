// THE LIVE-RUN VOCABULARY, DECLARED ONCE: the pair lib/jobs.js kept at its module top.
//
// LIVE_JOB_STATUS and isLiveJobStatus were declared at lib/jobs.js:445-446 and read 23 times in that file plus
// from eight modules that import them through lib/jobs.js. load() reads the predicate, and load() moves into the
// Jobs heritage chain (Jobs -> JobsPostRun -> JobsRestore -> JobsControl -> JobsPersist -> JobsTreeRecord); a
// module in that chain cannot import lib/jobs.js without an eager cycle, so the pair needs an owner outside it.
// A leaf module settles it the way lib/run-words.js settled TERMINAL_RUN, lib/steer-vocabulary.js settled the
// seven steerable names and lib/line-seq.js settled the console counter: every reader imports this, and this
// imports nothing.
//
// Nothing here is per-instance state, which is why it can live at module level: one Set and one predicate for the
// whole process, read by every Jobs instance. The comment and both declarations below are lib/jobs.js's own lines,
// byte for byte.
// A status whose turn the panel is still holding, and the one question every "is this thread / this tree
// busy" check is really asking. Three words qualify:
//   * `running`  — the run is live in the gateway;
//   * `starting` — the panel is still getting to the POST (the worktree is being cut);
//   * `waiting`  — the gateway refused the POST with 429 (at its concurrent-run cap) and the panel is
//                  holding the turn to re-send it. It has no run id yet, but its thread, its turn and its
//                  worktree are taken exactly as a running one's are: that is what stops a retry from
//                  becoming a second run in the same tree.
// Anything OUTSIDE this set is a settled turn, and every rule about settling (one completion, one notice,
// no re-attach) is allowed to act on it - with ONE exception, declared below: `unknown`, a card whose run nobody
// has answered for yet. It is neither live nor settled, and treating it as settled is as wrong as treating it as
// alive.
export const LIVE_JOB_STATUS = new Set(["running", "starting", "waiting"]);
export const isLiveJobStatus = (s) => LIVE_JOB_STATUS.has(String(s || ""));

// THE THIRD WORD: a restored card whose run nobody has answered for yet (queue row 1207).
//
// A panel restart does not end a run, and it does not prove one either: the card's run id lives in the gateway, and
// until this panel asks the runs API about it there is no fact on the board. The old load() resolved that silence
// the wrong way round, by stamping the card `running` - so a restart promoted whatever a stale record said into
// "alive", four killed runs came back running with 182-198 minute ages at the 00:34:14Z restart, and a job reading
// `running` for 49 hours (06d9c105) held its tree and fed the long-run watchdog while nothing was executing it.
//
// `unknown` is that silence, named: the card is NOT live (so it holds no tree, refuses no SPAWN, is not busy on its
// thread and is not counted by anything that counts running), it is NOT settled (no completion, no notice, no
// endedAt - nobody saw the turn end), and it is RETRYABLE (the orphan sweep and the card's own press ask again).
// Three answers resolve it, in lib/jobs.js settleRestoredRun(): alive becomes `running`, the gateway's own unknown
// or gone word becomes `interrupted` with the reason recorded, and a status read that cannot reach the gateway
// leaves the card here, with the question still owed.
export const UNKNOWN_JOB_STATUS = "unknown";
export const isUnknownJobStatus = (s) => String(s || "") === UNKNOWN_JOB_STATUS;
// The predicate every reader of "is this card owed an answer about its run" should use: a restored card in the
// third state, or one whose pending marker still says a read is owed. Deliberately neither live nor settled.
//
// BOTH NAMES FOR THE PENDING MARKER are read here (queue row 1222). The store's own records carry `awaitingGateway`,
// and `lib/jobs.js summary()` hands the same fact to the observer as `restoredPending`; the watch layer only ever
// sees summaries, so a predicate that knew one name would answer "settled" for exactly the card this row is about.
export const owesLivenessAnswer = (j) =>
  Boolean(j) &&
  Boolean(j.runId) &&
  (isUnknownJobStatus(j.status) || j.awaitingGateway === true || j.restoredPending === true);
