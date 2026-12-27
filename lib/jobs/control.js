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
import { endedRunWord, TERMINAL_RUN } from "../run-words.js";
import { classifyRefusal, GONE, PAST_BOUNDARY, refusalText, STEER_CODE } from "../steer-vocabulary.js";
import { APPROVAL_TIMEOUT_DEFAULT as APPROVAL_WINDOW_DEFAULT } from "../hermes-config.js";

// THE ONE SENTENCE A DEAD WINDOW SAYS, and the reason it is a sentence. The gateway answers a clarify POST it no
// longer holds with `approval_not_pending`, and its OpenAI envelope puts that machine word in `message` as well as
// in `code` (api_server_authority_runs.store_error_response). Forwarded verbatim it reached the card's red line as
// `approval_not_pending` - row 1124's screenshot. Every surface that says this over a closed card says it in these
// words: the closed trace (public/turn-question.js `questionAnswered`, which picks the same words for a record that
// closed as `timed out`), the answer route's own refusal, and public/core/clarify-answer-card.js `verdict`, which is
// where the page maps a code to words for a card it has already drawn.
export const CLARIFY_WINDOW_SPENT = "the gateway's window ran out before this was answered - nothing was sent";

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
      const res = await fetch(`${this.doorFor(j).url}/v1/runs/${j.runId}`, { headers: this.headersFor(j), signal: ctrl.signal });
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
    // THE RECORD THE QUEUE READS (queue row 1546). `terminate` says who ended it, but the card summary the queue's
    // settle reads carries `stopped`, not `termination`, so a stop through this button (the board's Stop, via
    // /api/jobs/cancel) used to leave a `cancelled` card indistinguishable from one a gateway restart handed back -
    // and a settle that requeues those would have re-queued a row the reader had just stopped. The record is the same
    // one the /api/jobs/stop verb writes (lib/jobs.js `endRun`), so the two reader paths cannot disagree.
    // ONLY WHEN THIS CALL NAMED THE ENDER: a run the wall-clock cap or the reaper already terminated keeps `cap` or
    // `reaper`, and its row is allowed back into the queue - that is the panel's budget ending an attempt, not a
    // person ending one.
    if (String(j.termination?.by || "") === "reader") {
      j.stopped = { at: new Date().toISOString(), by: "reader", why: "", order: null, already: false, salvage: null };
    }
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10_000);
      await fetch(`${this.doorFor(j).url}/v1/runs/${j.runId}/stop`, { method: "POST", headers: this.headersFor(j), signal: ctrl.signal });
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
  // ---- the answer pair --------------------------------------------------------------------
  // approve() and answerQuestion(), 195 lines of code between them, lifted out of lib/jobs.js and moved
  // verbatim with the comment above each. They sit together because they share the single-flight ledger and
  // the same stale-generation retry: one answer per request, fenced by this.approvalAnswers and
  // this.questionAnswers (the maps the Jobs constructor fills, read by approvalAnswerInFlight() and
  // questionAnswerInFlight(), which stay in lib/jobs.js because reaskQuestion() reads one of them), and a
  // POST refused with invalid_params or stale_generation re-reads the run and retries once.
  // answerQuestion() reads endedRunWord from lib/run-words.js; approve() reads APPROVAL_WINDOW_DEFAULT
  // from lib/hermes-config.js.

  // Answer the approval a parked run is waiting on. The choice must be one the host offered: the
  // panel mirrors `choices` rather than inventing its own, and the gateway re-validates it anyway.
  async approve(id, choice, requestId) {
    const j = this.jobs.get(String(id || ""));
    if (!j || !j.runId) return { ok: false, error: "unknown job" };
    const pick = String(choice || "").trim().toLowerCase();
    const offered = j.approval?.choices || [];
    // Nothing parked on this turn at all: it was answered, it expired, or the turn moved on. A stale page or a
    // second client pressing a button the panel has already taken away deserves the honest answer, not a lecture
    // about choice names.
    if (!offered.length) {
      return {
        ok: false,
        gone: true,
        code: "approval_expired",
        error: "that approval is already settled — there is nothing left to answer here",
      };
    }
    if (!offered.includes(pick)) return { ok: false, error: `choice must be one of: ${offered.join(", ")}` };
    // The window may have closed since the box was drawn — the sweep runs on its own clock and the page can be a
    // repaint behind. Answering now would spend a round trip to be told the request is gone, and the reader would
    // still be looking at a dead prompt, so the panel says it here and takes the box away.
    const deadline = Number(j.approval?.deadline);
    if (Number.isFinite(deadline) && Date.now() >= deadline) {
      const seconds = j.approval?.timeoutSeconds || APPROVAL_WINDOW_DEFAULT;
      this.expireApproval(j, Date.now(), "expired");
      return {
        ok: false,
        gone: true,
        code: "approval_expired",
        error: `the gateway's ${seconds}s window for this approval had already closed — it denied the command and the agent carried on without it`,
      };
    }
    // ONE answer per request, server side. The box can be open on two surfaces (the board card and the pinned
    // copy) and the same press can arrive twice: the first POST is answered 200 and the second 409, and that
    // second verdict used to overwrite the decision the first one recorded. The entry is written before the
    // first await and removed in `finally`, so a refusal that leaves the box up can still be answered again.
    const heldKey = String(j.id || id || "");
    const heldRequest = requestId || j.approval?.requestId || null;
    if (this.approvalAnswerInFlight(heldKey, heldRequest)) {
      return { ok: false, code: "answer_in_flight", error: "an answer for this approval is already on its way to the gateway" };
    }
    const flight = { requestId: heldRequest, choice: pick, at: Date.now() };
    this.approvalAnswers.set(heldKey, flight);
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10_000);
      let ctx = await this.controlContext(j);
      let rid = requestId || j.approval?.requestId || ctx.promptId;
      let gen = ctx.generation;
      if (rid && !j.approval?.requestId) j.approval.requestId = rid;
      const body = { choice: pick };
      if (rid) body.request_id = String(rid);
      if (gen) body.execution_generation = gen;
      const res = await fetch(`${this.doorFor(j).url}/v1/runs/${j.runId}/approval`, {
        method: "POST",
        headers: this.headersFor(j),
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = out?.error?.code || out?.code || null;
        // The gateway does not hold this request any more: its window closed, another surface answered it, or a
        // stop withdrew it. That is a verdict, not a retryable failure — the box goes and the reader is told, or
        // they are left clicking a prompt that can never be answered (measured: four clicks at 12:08:46, 12:08:49,
        // 12:08:56 and 12:09:36, every one answered "Run has no pending approval").
        if (code === "approval_not_pending" || code === "approval_not_active") return this.approvalGone(j, code);
        // `invalid_params` (a body the authority will not read without a generation) or `stale_generation` (the
        // run moved on since the value we had): ask the run for its current generation and retry once. A card
        // left open across a generation change heals itself instead of showing a code.
        if (code === "invalid_params" || code === "stale_generation") {
          j.executionGeneration = 0;
          ctx = await this.controlContext(j);
          const later = ctx.generation;
          const laterRid = ctx.promptId || rid;
          const moved = (later && later !== gen) || (laterRid && laterRid !== rid);
          if (moved) {
            if (later) body.execution_generation = later;
            if (laterRid) {
              body.request_id = String(laterRid);
              if (j.approval) j.approval.requestId = laterRid;
            }
            const retry = await fetch(`${this.doorFor(j).url}/v1/runs/${j.runId}/approval`, {
              method: "POST",
              headers: this.headersFor(j),
              body: JSON.stringify(body),
            });
            const out2 = await retry.json().catch(() => ({}));
            if (retry.ok) {
              this.push(j, { kind: "dim", text: `⇢ approval answered from the panel: ${pick}` });
              this.noteApprovalAnswered(j, pick, laterRid || rid);
              return { ok: true, choice: pick, resolved: out2.resolved ?? null };
            }
            // The row is gone as well as the generation: same verdict, same handling.
            const late = out2?.error?.code || out2?.code || null;
            if (late === "approval_not_pending" || late === "approval_not_active") return this.approvalGone(j, late);
            return { ok: false, error: out2?.error?.message || out2?.message || `HTTP ${retry.status}`, code: late };
          }
        }
        return { ok: false, error: out?.error?.message || out?.message || `HTTP ${res.status}`, code };
      }
      this.push(j, { kind: "dim", text: `⇢ approval answered from the panel: ${pick}` });
      // Optimistic: the stream's approval.responded confirms it a moment later.
      this.noteApprovalAnswered(j, pick, rid);
      return { ok: true, choice: pick, resolved: out.resolved ?? null };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    } finally {
      // Only the flight this call owns is removed: a second press that arrived while this one was open was
      // refused above, so a `delete` here can never clear somebody else's answer.
      if (this.approvalAnswers.get(heldKey) === flight) this.approvalAnswers.delete(heldKey);
    }
  }

  // Answer a question the agent's `clarify` tool is blocked on. The gateway's body is exactly
  // {request_id, execution_generation, answer} on `/v1/runs/{id}/clarify`; `answer` is a string even for a
  // multi-select question (the tool decodes a JSON array), and the gateway refuses anything over 16 KB.
  // Same fence and same self-heal as an approval: a card left open across a generation change re-reads and
  // retries once instead of showing the reader a protocol code.
  async answerQuestion(id, answer, requestId, ctx = {}) {
    const j = this.jobs.get(String(id || ""));
    if (!j || !j.runId) return { ok: false, error: "unknown job" };
    const multi = Array.isArray(answer);
    const text = (multi ? JSON.stringify(answer.map((a) => String(a))) : String(answer ?? "")).trim();
    if (!text) return { ok: false, error: "an answer is required" };
    if (text.length > 16384) return { ok: false, error: "that answer is longer than the gateway accepts (16384 characters)" };
    const shown = multi ? JSON.parse(text).join(" · ") : text;
    // Single flight: the question is still on the record while the gateway is being asked, so a second press
    // (the other copy of the box, or a click that follows the pointerup) must be refused rather than spend a
    // second POST the gateway would answer 409. Written before the first await; removed in `finally` so a
    // refusal (which leaves the question open) can be answered again.
    const heldId = String(j.id || id || "");
    if (this.questionAnswerInFlight(heldId, requestId || j.question?.requestId || null)) {
      return { ok: false, code: "answer_in_flight", error: "an answer for this question is already on its way to the gateway" };
    }
    // THE PROMPT THIS ANSWER BELONGS TO, read BEFORE the POST. The gateway publishes `clarify.settled` as it takes
    // the answer, and that event closes the prompt on this record; a key read after the await can be a key that is
    // already gone, which is how a question the reader answered got filed as "closed unanswered".
    const askedKey = this.clarifyKeyFor(j);
    // The answered question's own digest, read before the POST for the same reason as its key: while the POST is in
    // flight the gateway can publish the NEXT question of the same call onto `j.question`, and an answer written
    // with that one's context would tell a later reader the decision was about work it never saw.
    const askedContext = j.question && typeof j.question === "object" ? j.question.context || null : null;
    const askedRequest = requestId || j.question?.requestId || null;
    // Only the card this answer belongs to is touched below: a later question parked on the same job is a
    // different prompt, and writing this answer's request id onto it would answer the wrong question.
    const sameCard = () => !askedKey || (j.question && String(j.question.key || "") === String(askedKey));
    this.questionAnswers.set(heldId, { requestId: askedRequest, at: Date.now() });
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10_000);
      let ctx = await this.controlContext(j, "clarify");
      let rid = askedRequest || ctx.promptId;
      let gen = ctx.generation;
      // The run's own status decides whether an answer can land AT ALL. A cancelled/failed/completed run has no
      // waiter left to resume it, and a gateway build can still resolve the prompt on that run and answer 200 —
      // so the POST's success is not delivery. Read before writing anything down, and after every re-read.
      const ended = endedRunWord(ctx);
      if (ended) {
        clearTimeout(t);
        return this.noteUndelivered(j, ended, { answer: shown });
      }
      // A RUN THE GATEWAY NO LONGER HAS IS A RUN THAT ENDED. A 404 read is the gateway's own verdict (`ctx.gone`),
      // and a run reaped after its turn closed is exactly the card a reader answers late: the delivering half is the
      // reply on the asking thread (lib/clarify-answer.js mode "reply"), not a refusal. Without this the answer was
      // refused as "the gateway refused it", which is how a settled card stayed unanswerable even when pressed.
      if (ctx.gone) {
        clearTimeout(t);
        return this.noteUndelivered(j, "gone", { answer: shown });
      }
      if (rid && j.question && !j.question.requestId && sameCard()) j.question.requestId = rid;
      const body = { answer: text };
      if (rid) body.request_id = String(rid);
      if (gen) body.execution_generation = gen;
      const post = () =>
        fetch(`${this.doorFor(j).url}/v1/runs/${j.runId}/clarify`, {
          method: "POST",
          headers: this.headersFor(j),
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
      const res = await post();
      clearTimeout(t);
      let out = await res.json().catch(() => ({}));
      if (!res.ok) {
        const code = out?.error?.code || out?.code || null;
        // The run vanished between the read and the POST: the same fact a 404 read carries. `run_not_found` is the
        // gateway's word for an id it no longer has (its clarify route's own envelope), never for a missing prompt on
        // a live run, so it is safe to read as "the run ended" and hand the answer to the reply path.
        if (res.status === 404 || code === "run_not_found") {
          return this.noteUndelivered(j, "gone", { answer: shown });
        }
        // THE GATEWAY NO LONGER HOLDS THE PROMPT. Read before `invalid_params`, because the two are different facts:
        // this one says the wait is over, and the card has to stop asking.
        if (code === "approval_not_pending" || code === "approval_not_active") {
          return this.clarifyGone(j, code, { sameCard });
        }
        if (code === "invalid_params" || code === "stale_generation") {
          j.executionGeneration = 0;
          ctx = await this.controlContext(j, "clarify");
          const movedEnded = endedRunWord(ctx);
          if (movedEnded) return this.noteUndelivered(j, movedEnded, { answer: shown });
          if (ctx.gone) return this.noteUndelivered(j, "gone", { answer: shown });
          const later = ctx.generation;
          const laterRid = ctx.promptId || rid;
          const moved = (later && later !== gen) || (laterRid && laterRid !== rid);
          if (moved) {
            if (later) body.execution_generation = later;
            if (laterRid) {
              body.request_id = String(laterRid);
              if (j.question && sameCard()) j.question.requestId = laterRid;
            }
            const retry = await post();
            out = await retry.json().catch(() => ({}));
            if (!retry.ok) {
              const rcode = out?.error?.code || out?.code || null;
              if (retry.status === 404 || rcode === "run_not_found") {
                return this.noteUndelivered(j, "gone", { answer: shown });
              }
              if (rcode === "approval_not_pending" || rcode === "approval_not_active") {
                return this.clarifyGone(j, rcode, { sameCard });
              }
              return { ok: false, error: out?.error?.message || out?.message || `HTTP ${retry.status}`, code: rcode };
            }
            return this.noteAnswered(j, shown, { status: String(out?.status || ""), by: ctx.by, via: ctx.via, key: askedKey, context: askedContext });
          }
        }
        return { ok: false, error: out?.error?.message || out?.message || `HTTP ${res.status}`, code };
      }
      return this.noteAnswered(j, shown, { status: String(out?.status || ""), by: ctx.by, via: ctx.via, key: askedKey, context: askedContext });
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    } finally {
      this.questionAnswers.delete(heldId);
    }
  }

  // THE GATEWAY HAS LET THIS PROMPT GO. `approval_not_pending` (and `approval_not_active`, the approval session's
  // word for the same fact) on /clarify is the gateway saying no waiter holds this request any more: its window
  // closed, or another surface answered it first. It is NOT an answer and NOT a refusal to be drawn as a code - the
  // question on this record is over, so it closes here, which is what drops the card from every surface on the next
  // paint, and the caller is handed the panel's one sentence instead of the machine word the gateway's envelope put
  // in `message`. `sameCard` guards the record: a later question parked on the same job is a different prompt.
  clarifyGone(j, code, { sameCard = () => true } = {}) {
    if (j && j.question && sameCard()) {
      // `timed out` is the honest reason even for the answered-on-another-surface case: from THIS card's side the
      // wait is gone with nothing sent, and it is the reason the closed trace and the history already know how to
      // word ("the gateway's window ran out before this was answered - nothing was sent").
      this.closeQuestion(j, { why: "timed out" });
    }
    return { ok: false, expired: true, gone: true, code, error: CLARIFY_WINDOW_SPENT };
  }

  // THE SHAPE BOUNCE. Not an answer: no `questionDone`, no history row, no note that the reader decided anything.
  // The text is the one line the gate built (lib/clarify-shape.js `checkAsk`), posted to the same endpoint an answer
  // takes, because that is the only door the gateway holds open for a parked clarify. The agent reads it as the
  // tool's result and writes a new ask; the card appears on the second one, with the warning when it is still bad.
  //
  // Deliberately NOT through `answerQuestion`: that method records an answer and closes the question, and a bounce is
  // neither. It is also not single-flight: a bounce happens once per ask, from one seam, and a second POST would be
  // answering a prompt the gateway has already resumed.
  async bounceClarify(id, text, requestId) {
    const j = typeof id === "object" && id ? id : this.jobs.get(String(id || ""));
    const line = String(text || "").trim();
    if (!j || !j.runId) return { ok: false, error: "unknown job" };
    if (!line) return { ok: false, error: "a bounce needs its one-line reason" };
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10_000);
      const ctx = await this.controlContext(j, "clarify");
      const rid = requestId || ctx.promptId;
      const body = { answer: line };
      if (rid) body.request_id = String(rid);
      if (ctx.generation) body.execution_generation = ctx.generation;
      const res = await fetch(`${this.doorFor(j).url}/v1/runs/${j.runId}/clarify`, {
        method: "POST",
        headers: this.headersFor(j),
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      const out = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: out?.error?.message || out?.message || `HTTP ${res.status}`, code: out?.error?.code || out?.code || null };
      }
      return { ok: true, runId: j.runId, bounce: line };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }

  // ---- the last control verb ----------------------------------------------------------------
  // steer(), 84 lines lifted out of lib/jobs.js and moved verbatim. It reads five names from
  // lib/steer-vocabulary.js and TERMINAL_RUN from lib/run-words.js, which is why it could not move before
  // those two had owners. steerable() stays in lib/jobs.js and is reached through the heritage chain, as are
  // this.summary and this.push.

  async steer(id, text) {
    const j = this.jobs.get(String(id || ""));
    const clean = String(text ?? "").trim();
    if (!j) return { ok: false, error: "unknown job" };
    if (!clean) return { ok: false, error: "steer text is required" };
    if (j.status !== "running" || !j.runId) return { ok: false, error: `run is not running (${j.status})` };
    // The card's own predicate, asked before any round trip: a run parked on an approval, a run past its last tool
    // boundary or one the gateway has already proved gone answers with the same reason the page draws its control
    // from, so the button and the route cannot disagree. The text is NOT held here — a parked run is still live and
    // the same text steers fine once the approval is answered.
    const verdict = this.steerable(j);
    if (!verdict.ok) {
      return {
        ok: false,
        reason: verdict.why,
        code: STEER_CODE[verdict.why] || "steer_refused",
        error: verdict.text,
        ...(verdict.why === GONE ? { runId: j.runId, runGone: true, card: this.summary(j) } : {}),
      };
    }
    // The list rides WITH the steer: a worker told to change course is handed its tree's TODO list as it stands now,
    // and the same standing instruction (keep it current, reconcile against your own commits before you finish).
    const carried = `${clean}${this.todoTailFor(j)}`;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10_000);
      const res = await fetch(`${this.doorFor(j).url}/v1/runs/${j.runId}/steer`, {
        method: "POST",
        headers: this.headersFor(j),
        body: JSON.stringify({ input: carried }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Which of the three refusals this is. The STATUS alone cannot tell them apart — `run_not_accepting_steer`
        // is a 409 for BOTH a parked run and a run with no steerable agent, and `steer_not_accepted` is a 409 for a
        // turn that crossed its last tool boundary (docs/steer-refusal.md §2.1) — so the run's own status word,
        // read once, decides. A gateway that cannot be asked leaves the refusal unclassified rather than guessed.
        const probe = await this.runProbe(j);
        const said = String(probe?.run?.status || "");
        const why = classifyRefusal({
          status: res.status,
          code: body?.error?.code || body?.code || null,
          runStatus: said,
          known: probe?.known,
          terminal: TERMINAL_RUN.has(said),
        });
        if (why === GONE) {
          // The row was steering a run the gateway does not have: settle it in the same answer, through the one
          // helper the orphan sweep uses, so the card stops offering a control nothing can answer.
          this.settleGoneRun(j, { detail: "the gateway no longer has this run" });
          return {
            ok: false,
            reason: GONE,
            code: "run_gone",
            error: refusalText(GONE),
            gatewayStatus: res.status,
            runStatus: said || null,
            runId: j.runId,
            card: this.summary(j),
          };
        }
        // The gateway said the text crossed the turn's last tool boundary: no later press can land either, so the
        // card stops drawing the control until the turn settles.
        if (why === PAST_BOUNDARY) j.steerRefused = PAST_BOUNDARY;
        // The STATUS rides back too, because a gateway may refuse without naming a code and the caller still has to
        // tell a refusal from a malformed request (`server.js` uses it for the 409/404/400 split).
        return {
          ok: false,
          reason: why || "refused",
          error: body?.error?.message || body?.message || `HTTP ${res.status}`,
          code: body?.error?.code || body?.code || null,
          gatewayStatus: res.status,
          runStatus: said || null,
          ...(why ? { card: this.summary(j) } : {}),
        };
      }
      this.push(j, { kind: "dim", text: `⇢ steer sent: ${clean.slice(0, 200)}` });
      return { ok: true, accepted: Boolean(body.accepted), runId: j.runId };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  }
}
