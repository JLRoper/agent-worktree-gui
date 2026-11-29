// THE WORDS A RUN ENDS WITH: the runs API's terminal states, and the one predicate over them.
//
// TERMINAL_RUN and endedRunWord were module-level declarations at the top of lib/jobs.js, read by steer() and
// answerQuestion(). They could not travel with those methods: a module in the Jobs heritage chain
// (Jobs -> JobsPostRun -> JobsRestore -> JobsControl -> JobsPersist -> JobsTreeRecord) cannot import lib/jobs.js,
// because the heritage clause reads the class while both modules evaluate, so the cycle would be eager rather
// than inert. A leaf module settles it: this imports nothing, and every reader imports this.
//
// The declarations below are lib/jobs.js's own lines, verbatim. lib/jobs.js imports both back and re-exports
// them, so its surface is unchanged and the modules that read jobs.js keep their import line.
//
// A SECOND copy of the terminal set exists at lib/restart-checks.js:29, exported and read by
// lib/restart-controller.js:28. That file is a different owner's (the restart lane's) and this cut does not
// touch it: pointing it here is a one-line change someone can make deliberately, not a side effect of this move.
const TERMINAL_RUN = new Set(["completed", "failed", "cancelled", "interrupted"]);

// The word a control call cannot survive. A run that has already ended has no waiter left to resume it, so an
// answer accepted against it was delivered to nobody — some gateway builds still resolve the prompt and answer
// `200 {status:"resolved"}`, so the route's own verdict is not this question's. `ctx.status` is the run's own
// status, from the read that fills the prompt id or from the control route's response; `resolved` (the clarify
// route's word for the PROMPT) is deliberately not terminal, and neither is an empty status.
const endedRunWord = (ctx = {}) => {
  const s = String((ctx && ctx.status) || "").trim();
  return TERMINAL_RUN.has(s) ? s : "";
};

export { TERMINAL_RUN, endedRunWord };
