// The control-context read out of lib/jobs.js: row 644, the one pure seam inside J4 (steering and stopping).
//
// controlContext asks a run for its pending_controls and matches the one this card may answer. Every input is a
// field on `this` (api, headers) or on the job record handed in (runId, executionGeneration, approval, question),
// so the block moved verbatim. It reads none of the seven bindings destructured from globalThis.wtSteerable at
// lib/jobs.js, and none of TERMINAL_RUN, waitsOf or endedRunWord: those are why steer(), approve() and
// answerQuestion() stay behind until one module owns that vocabulary.
//
// The method is reached through the heritage chain, exactly as the two earlier cuts are:
// Jobs (lib/jobs.js) extends JobsControl (here) extends JobsPersist (lib/jobs/persist.js) extends
// JobsTreeRecord (lib/jobs/tree-record.js). This module imports nothing from lib/jobs.js, so there is no cycle:
// the heritage clause reads JobsControl while both modules are being evaluated.

import { JobsPersist } from "./persist.js";

export class JobsControl extends JobsPersist {
  // What a control call has to carry to be read at all. The session-authority gateway answers `invalid_params`
  // for a body that is not exactly {request_id, execution_generation, choice}, and this gateway's approval.request
  // event names neither the prompt nor the generation - so both come from the run's pending_controls, matched to
  // the card by its command when the run has more than one control parked.
  async controlContext(j, kind = "approval") {
    const out = { promptId: null, generation: Number(j?.executionGeneration) || 0, status: "", pending: false, read: false, gone: false };
    if (!j?.runId) return out;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(`${this.api.url}/v1/runs/${j.runId}`, { headers: this.headers(), signal: ctrl.signal });
      clearTimeout(timer);
      // 404 is the gateway's own verdict that the run is gone, which is a different answer from a read that
      // failed: the card has nothing left to post to, and the reconcile drops it rather than keeping a box over
      // a run that no longer exists.
      if (res.status === 404) {
        out.gone = true;
        return out;
      }
      if (!res.ok) return out;
      const run = await res.json();
      // The run's own status, read on the same call the prompt id comes from: a control call to a run that has
      // already ENDED can still be accepted (`200 {status:"resolved"}` on a build that resolves the prompt with
      // no live turn behind it), so the caller needs this answer before it writes delivery down.
      out.status = String(run.status || "");
      out.read = true;
      const gen = Number(run.execution_generation);
      if (Number.isFinite(gen) && gen > 0) {
        out.generation = gen;
        j.executionGeneration = gen;
      }
      const pending = Array.isArray(run.pending_controls) ? run.pending_controls : [];
      // A parked run can hold both kinds at once (a clarify from an older tool call, an approval for the
      // next command), so the control a call is about has to be picked by its own kind — an approval body
      // sent with a clarify's prompt id is `invalid_params`, not a helpful error.
      const mine = pending.filter((c) => (c.kind || "approval") === kind);
      const want = kind === "clarify" ? String(j.question?.question || "") : String(j.approval?.command || "");
      // The request id is the gateway's own identity for THIS prompt, so it outranks the text match when both
      // sides carry one: a different approval parked on the same run must not keep this card looking answerable.
      const wantId = kind === "clarify" ? String(j.question?.requestId || "") : String(j.approval?.requestId || "");
      const pick =
        (wantId && mine.find((c) => String(c.prompt_id || "") === wantId)) ||
        mine.find((c) => want && String((kind === "clarify" ? c.question : c.command) || "") === want) ||
        (wantId ? null : mine[0]);
      if (pick) {
        out.pending = true;
        if (typeof pick.prompt_id === "string" && pick.prompt_id) out.promptId = pick.prompt_id;
        const pg = Number(pick.execution_generation);
        if (Number.isFinite(pg) && pg > 0) {
          out.generation = pg;
          j.executionGeneration = pg;
        }
      }
    } catch {
      /* the control call will report what is wrong with it */
    }
    return out;
  }
  // ---- the stopping pair ------------------------------------------------------------------
  // stop() and cancel(), lifted out of lib/jobs.js and moved verbatim. Neither reads a module-level name:
  // every input is a field or a method on `this` (jobs, api, terminate, headers, push, emit) or a global
  // (fetch, AbortController, setTimeout, clearTimeout), so the pair carries no import.
  // cancel() calls this.stop(), which resolves through the heritage chain on a Jobs instance.

  async stop(id) {
    const j = this.jobs.get(String(id || ""));
    if (!j || !j.runId || j.status !== "running") return false;
    // Who ended it, recorded before the request goes out: the run settles as `cancelled`, and the notice has
    // to be able to say that the panel asked for this rather than the turn having failed on its own.
    this.terminate(j, "reader");
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10_000);
      await fetch(`${this.api.url}/v1/runs/${j.runId}/stop`, { method: "POST", headers: this.headers(), signal: ctrl.signal });
      clearTimeout(t);
      this.push(j, { kind: "raw", text: "stop requested — the turn ends at its next safe point" });
      return true;
    } catch {
      return false;
    }
  }

  cancel(id) {
    const j = this.jobs.get(String(id || ""));
    if (!j) return false;
    // A turn held on the gateway's 429 cap has no run to stop: the flag is what ends it, read by the hold
    // loop before every further attempt (a cancelled turn is never re-sent) and again after each wait.
    if (j.status === "waiting") {
      j.cancelRequested = true;
      this.emit(j);
      return true;
    }
    if (j.status !== "running") return false;
    void this.stop(j.id);
    return true;
  }
}
