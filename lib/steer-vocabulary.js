// THE STEER VOCABULARY, DECLARED ONCE: the seven names lib/jobs.js destructured from the page's own module.
//
// The seven were a destructure of globalThis.wtSteerable at the top of lib/jobs.js, read by steerable() and by
// steer(). steer() is moving into the Jobs heritage chain (Jobs -> ... -> JobsControl -> JobsPersist), and a
// module in that chain cannot import lib/jobs.js without an eager cycle, so the names need an owner outside it.
// A leaf module is that owner: this imports the page's classic script and nothing else, and every reader imports
// this.
//
// The import of public/core/steerable.js travels with the destructure. That file is the page's own script
// (published on globalThis as `wtSteerable`), so the Steer control the card draws and the steer route that
// refuses cannot disagree - which is the reason the two share one source, and the reason this module exists
// rather than a copy per consumer.
import "../public/core/steerable.js";

const {
  steerable: steerableOf,
  approvalOpen,
  refusalText,
  classifyRefusal,
  CODE: STEER_CODE,
  PAST_BOUNDARY,
  GONE,
} = globalThis.wtSteerable;

export { steerableOf, approvalOpen, refusalText, classifyRefusal, STEER_CODE, PAST_BOUNDARY, GONE };
