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
// no re-attach) is allowed to act on it.
export const LIVE_JOB_STATUS = new Set(["running", "starting", "waiting"]);
export const isLiveJobStatus = (s) => LIVE_JOB_STATUS.has(String(s || ""));
