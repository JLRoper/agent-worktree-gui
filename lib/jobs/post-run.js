// THE POST, AND THE GATEWAY'S BACKPRESSURE ABSORBED: postRun(), out of lib/jobs.js.
//
// create() stays the composition root; this phase is the unit that moves. Every read in it is a field or a method
// on `this`, reached through the heritage chain exactly as load() reaches fillStats, so the body moved without a
// rewrite: create() calls it with the locals it cannot compute for itself - j, body, sessionId, cwd, continuing
// and thread - and every this.<field> in the body resolves on the Jobs instance.
//
// The 429 policy is not re-derived here. The knobs, the Retry-After arithmetic and the wait wording live in
// lib/jobs/gateway.js, and the four names this phase spends (retry429Settings, retryAfterMs, retry429DelayMs,
// fmtWait) are imported from it. runRefusal comes from ./console-lines.js. Nothing else is imported.
//
// What the phase decides, and why it is not create()'s call: a 429 from the runs route is the gateway's
// concurrent-run cap, not a verdict on the run, so the SAME request is sent again until the budget is spent;
// the reader's cancel ends the hold at once; and only an exhausted budget is reported as a failure, carrying the
// wait and the tries it cost. Nothing else is retried.
//
// NO CYCLE: this module imports nothing from lib/jobs.js. The heritage clause `class Jobs extends JobsPostRun`
// reads this module's binding while both are evaluated, so an import back would be eager rather than inert.

import { runRefusal } from "./console-lines.js";
import { fmtWait, retry429DelayMs, retryAfterMs, retry429Settings } from "./gateway.js";
import { JobsRestore } from "./restore.js";

export class JobsPostRun extends JobsRestore {
  // The spec is the six locals create() holds above the phase: the job, the POST body, the session it posts to,
  // the cwd it states, whether it continues that session, and the thread a refusal is worded against.
  async postRun(j, body, { sessionId, cwd, continuing, thread }) {
    // ---- the POST, with the gateway's own backpressure absorbed ------------------------------
    // A 429 from this route is the gateway's concurrent-run cap, not a verdict on the run: it means "no
    // slot right now" (see RETRY_429_DEFAULTS). Marking the turn failed on it threw away a run the gateway
    // would have accepted a second later, so the SAME request is sent again, the turn is held as `waiting`
    // while it waits, and only an exhausted budget is reported as a failure — with the wait and the tries it
    // cost. Nothing else is retried, nothing is re-sent after the reader cancels, and this is never a second
    // turn: one job, one thread, one turn, one worktree and one POST in flight at a time.
    const retry = retry429Settings(this.config);
    const held = { attempts: 0, since: Date.now() };
    const readDetail = async (response) => {
      try {
        const err = await response.json();
        return err?.error?.message || err?.message || JSON.stringify(err).slice(0, 300);
      } catch {
        return await response.text().catch(() => "");
      }
    };
    // The reader's cancel wins over the retry, always: a turn they stopped is never sent again, and it stops
    // being held the moment they say so. (No `error` is set — a cancelled turn is a decision, not a fault,
    // and an error here would put the card's retry button on it and read as a failure.)
    const giveUpHeld = () => {
      j.waiting = null;
      j.status = "cancelled";
      this.terminate(j, "reader");
      j.endedAt = new Date().toISOString();
      this.push(j, { kind: "raw", text: `cancelled while waiting for a run slot — the gateway was at its concurrent-run cap (HTTP 429)${held.attempts > 1 ? ` and this turn was held through ${held.attempts} tries` : ""}; it was not sent again` });
      this.finalise(j);
      this.emit(j);
      return this.summary(j);
    };

    let res = null;
    let refused = null;
    // THE DOOR THIS RUN GOES TO (queue row 1027): the profile base it was accepted on, and that profile's key read
    // now. Read once per POST attempt below, never cached on the job.
    for (;;) {
      held.attempts += 1;
      refused = null;
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 20_000);
        const door = this.doorFor(j);
        res = await fetch(`${door.url}/v1/runs`, { method: "POST", headers: this.headersFor(j), body: JSON.stringify(body), signal: ctrl.signal });
        clearTimeout(t);
      } catch (e) {
        const why = e?.name === "AbortError" ? "the gateway did not answer within 20s" : String((e && e.message) || e);
        res = null;
        refused = { transport: `cannot reach the Hermes gateway at ${this.doorFor(j).url}: ${why}` };
        break;
      }
      if (res.status !== 429) break;
      // The 429's own words, read now: the response body is consumed here either way, and the failure that
      // reports an exhausted hold has to carry what the gateway actually said.
      const detail = await readDetail(res);
      refused = { detail, afterMs: retryAfterMs(res.headers) };
      if (held.attempts >= retry.attempts) break;
      if (j.cancelRequested) return giveUpHeld();
      const delay = retry429DelayMs(held.attempts, retry, refused.afterMs);
      j.status = "waiting";
      j.waiting = {
        attempt: held.attempts,
        attempts: retry.attempts,
        waitMs: delay,
        since: new Date(held.since).toISOString(),
        until: new Date(Date.now() + delay).toISOString(),
        retryAfterMs: refused.afterMs,
        reason: refused.detail ? String(refused.detail).slice(0, 200) : "",
      };
      this.push(j, {
        kind: "dim",
        text: `⇢ the gateway is at its concurrent-run cap (HTTP 429${refused.detail ? `: ${String(refused.detail).slice(0, 160)}` : ""}) — holding this turn, try ${held.attempts + 1} of ${retry.attempts} in ${fmtWait(delay)}`,
      });
      this.onLog(`run ${j.id}: gateway at capacity (429) — holding ${fmtWait(delay)} before try ${held.attempts + 1}/${retry.attempts}`);
      this.emit(j);
      await new Promise((r) => setTimeout(r, delay));
      if (j.cancelRequested) return giveUpHeld();
    }
    // Past the hold: either an accepted run, or a refusal to report.
    j.waiting = null;

    if (!res) {
      j.status = "failed";
      j.error = refused.transport;
      j.endedAt = new Date().toISOString();
      this.push(j, { kind: "raw", text: j.error });
      this.finalise(j);
      this.emit(j);
      return this.summary(j);
    }

    if (!res.ok) {
      // A 429 that survived the whole hold is STILL backpressure — the gateway was busy the entire time, not
      // broken — so the failure says how long it waited and how many tries it cost. Everything else keeps the
      // sentence it had, verbatim: one POST, one verdict, no retry.
      const detail = res.status === 429
        ? String(refused?.detail || "")
        : await readDetail(res);
      j.status = "failed";
      j.error = res.status === 429
        ? `the gateway was still at its concurrent-run cap (HTTP 429) after ${held.attempts} ${held.attempts === 1 ? "try" : "tries"} over ${fmtWait(Date.now() - held.since)} of holding${detail ? `: ${String(detail).slice(0, 300)}` : ""}`
        // 409 + permission_denied is the gateway's surface rule, not a fault: session_api_turn.py refuses an API
        // turn in any session whose source is not api_server/bot_room, and a revived session came from the CLI.
        // Say what to do about it instead of repeating the code.
        : (runRefusal(res.status, detail, { thread, revived: Boolean(j.revived) }) ||
          `gateway refused the run (HTTP ${res.status})${detail ? `: ${String(detail).slice(0, 300)}` : ""}`);
      j.endedAt = new Date().toISOString();
      this.push(j, { kind: "raw", text: j.error });
      this.finalise(j);
      this.emit(j);
      return this.summary(j);
    }

    const accepted = await res.json().catch(() => ({}));
    if (!(await this.armAcceptedRun(j, accepted, { sessionId, cwd, continuing }))) return this.summary(j);
    return this.summary(j);
  }
}
