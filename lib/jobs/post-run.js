// THE POST, AND THE TWO FAILURES BESIDE IT: postRun(), out of lib/jobs.js.
//
// create() stays the composition root; this phase is the unit that moves. Every read in it is a field or a method
// on `this`, reached through the heritage chain exactly as load() reaches fillStats, so the body moved without a
// rewrite: create() calls it with the locals it cannot compute for itself - j, body, sessionId, cwd, continuing
// and thread - and every this.<field> in the body resolves on the Jobs instance.
//
// The 429 policy is not re-derived here. The knobs, the Retry-After arithmetic and the wait wording live in
// lib/jobs/gateway.js, and the four names this phase spends (retry429Settings, retryAfterMs, retry429DelayMs,
// fmtWait) are imported from it. runRefusal comes from ./console-lines.js. The only other import is randomUUID,
// for the one Idempotency-Key a turn carries.
//
// What the phase decides, and why it is not create()'s call: a 429 from the runs route is the gateway's
// concurrent-run cap, not a verdict on the run, so the SAME request is sent again until the budget is spent;
// the reader's cancel ends the hold at once; and only an exhausted budget is reported as a failure, carrying the
// wait and the tries it cost.
//
// A TRANSPORT FAILURE IS TWO FACTS, AND ONLY ONE OF THEM MAY BE RETRIED (KEY-741984). undici reports a failure
// below HTTP as `fetch failed` and keeps the cause code on `error.cause`; the code is what decides:
//   * NEVER SENT - ECONNREFUSED, or an error raised while this code was still building the request. The connect
//     was refused or nothing was dispatched, so no run can exist and the same request is sent again. A listener
//     that was reopening refuses once and accepts a moment later; that is the blip this retry is for.
//   * POSSIBLY ACCEPTED - ECONNRESET, EPIPE, a socket hang up, our own 20 s abort, and every code this file
//     cannot tell apart from those. The gateway may have admitted the run before the answer was lost, so sending
//     the bytes again could start TWO runs on one thread, which is the defect this board exists to prevent. It is
//     never retried. It is RESOLVED instead: one Idempotency-Key per turn rides every attempt, and the keyed
//     replay asks the gateway's durable admission store whether it already holds this turn. A build that
//     advertises `runs_idempotency` answers a replay with the original run id (202, `replayed: true`) and admits
//     nothing; a build that does not is never replayed, because an unkeyed second POST is the duplicate.
//
// NO CYCLE: this module imports nothing from lib/jobs.js. The heritage clause `class Jobs extends JobsPostRun`
// reads this module's binding while both are evaluated, so an import back would be eager rather than inert.

import { randomUUID } from "node:crypto";
import { runRefusal } from "./console-lines.js";
import { fmtWait, retry429DelayMs, retryAfterMs, retry429Settings } from "./gateway.js";
import { JobsRestore } from "./restore.js";

// Three tries over about a second and a half: long enough for a listener to finish reopening, short enough that a
// dead gateway is reported while the reader is still looking at the card. `delaysMs[i]` is the wait AFTER try i.
export const RETRY_TRANSPORT_DEFAULTS = { attempts: 3, delaysMs: [250, 1250] };

export function retryTransportSettings(config = {}) {
  const raw = config && typeof config.retryTransport === "object" && config.retryTransport ? config.retryTransport : {};
  const attempts = Number(raw.attempts);
  const delays = Array.isArray(raw.delaysMs) ? raw.delaysMs.map((ms) => Math.max(0, Number(ms) || 0)) : null;
  return {
    attempts: Number.isFinite(attempts) && attempts >= 1 ? Math.round(attempts) : RETRY_TRANSPORT_DEFAULTS.attempts,
    delaysMs: delays && delays.length ? delays : RETRY_TRANSPORT_DEFAULTS.delaysMs,
  };
}

// The ONE cause code that proves the request never left this process: the loopback listener refused the connect,
// so nothing was dispatched and no admission can exist. Every other code is treated as possibly accepted.
const NEVER_SENT_CODES = new Set(["ECONNREFUSED"]);
// Codes undici and Node raise while the request is being BUILT, before any socket exists. They are provably
// pre-flight for the same reason, and are retried like ECONNREFUSED.
const PRE_SEND_CODES = new Set([
  "ERR_INVALID_ARG_TYPE",
  "ERR_INVALID_CHAR",
  "ERR_INVALID_HTTP_TOKEN",
  "ERR_INVALID_URL",
  "UND_ERR_INVALID_ARG",
]);

// Classify one thrown request failure. `sent` is false only while this module is still building the request, so an
// error before the await is provably pre-flight; once the fetch is awaited, only a named cause code proves it.
// The returned `text` keeps the cause code visible, so the next transcript says ECONNREFUSED instead of only
// "fetch failed": that sentence is the whole reason the four turns of 2026-12-24 could not be diagnosed from the
// card.
export function transportFailureOf(error, { sent = true } = {}) {
  const aborted = error?.name === "AbortError";
  const cause = String(error?.cause?.code || error?.code || "").trim();
  const message = aborted
    ? "the gateway did not answer within 20s"
    : String((error && error.message) || error || "the request failed");
  const code = aborted ? "ABORTED" : cause || (sent ? "" : "PRE_SEND");
  const text = cause && !message.includes(cause) ? `${message} (${cause})` : message;
  return { neverSent: !sent || NEVER_SENT_CODES.has(cause) || PRE_SEND_CODES.has(code), code, text };
}

export class JobsPostRun extends JobsRestore {
  // The spec is the six locals create() holds above the phase: the job, the POST body, the session it posts to,
  // the cwd it states, whether it continues that session, and the thread a refusal is worded against.
  async postRun(j, body, { sessionId, cwd, continuing, thread }) {
    // ---- the POST, with the gateway's own backpressure absorbed ------------------------------
    // A 429 from this route is the gateway's concurrent-run cap, not a verdict on the run: it means "no
    // slot right now" (see RETRY_429_DEFAULTS). Marking the turn failed on it threw away a run the gateway
    // would have accepted a second later, so the SAME request is sent again, the turn is held as `waiting`
    // while it waits, and only an exhausted budget is reported as a failure — with the wait and the tries it
    // cost. Nothing else is retried here; the transport retry below is bounded and classified, and this is
    // never a second turn: one job, one thread, one turn, one worktree and one POST in flight at a time.
    const retry = retry429Settings(this.config);
    const transport = retryTransportSettings(this.config);
    const held = { attempts: 0, since: Date.now() };
    // ONE KEY FOR THIS TURN, ON EVERY ATTEMPT. The gateway's durable run admission dedupes on it (session
    // authority, `ApiTargetClaim(client_key)`), so a keyed replay after a lost answer is answered with the
    // original run id instead of admitting a second run. It is minted here, never persisted: a later sweep that
    // re-posts `j.requestBody` is a NEW turn and mints its own.
    const idempotencyKey = `panel-${j.id}-${randomUUID()}`;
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
      res = null;
      let sent = false;
      let lost = null;
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 20_000);
        const door = this.doorFor(j);
        // Built BEFORE `sent` is set: a throw from here is provably pre-flight, and is retried as such.
        const url = `${door.url}/v1/runs`;
        const headers = this.headersFor(j, { "Idempotency-Key": idempotencyKey });
        const payload = JSON.stringify(body);
        sent = true;
        try {
          res = await fetch(url, { method: "POST", headers, body: payload, signal: ctrl.signal });
        } finally {
          clearTimeout(t);
        }
      } catch (e) {
        lost = transportFailureOf(e, { sent });
        const tries = held.attempts;
        if (lost.neverSent && tries < transport.attempts) {
          const delay = transport.delaysMs[Math.min(tries - 1, transport.delaysMs.length - 1)];
          j.waiting = null;
          this.push(j, {
            kind: "dim",
            text: `⇢ the runs POST never reached the gateway (${lost.code || "no cause code"}): nothing was sent, so no run exists and the same request is sent again, try ${tries + 1} of ${transport.attempts} in ${fmtWait(delay)}`,
          });
          this.onLog(`run ${j.id}: runs POST not sent (${lost.code || "no cause code"}) - retrying, try ${tries + 1}/${transport.attempts} in ${fmtWait(delay)}`);
          this.emit(j);
          await new Promise((r) => setTimeout(r, delay));
          if (j.cancelRequested) {
            refused = { transport: `${this.transportSentence(j, lost, tries)}; the reader cancelled during the wait, so it was not sent again` };
            break;
          }
          continue;
        }
        if (lost.neverSent) {
          refused = { transport: this.transportSentence(j, lost, tries) };
          break;
        }
        // POSSIBLY ACCEPTED. Not re-sent: resolved, and the resolution says on the card what it resolved.
        const resolution = await this.resolveLostPost(j, { body, idempotencyKey, failure: lost, tries, readDetail });
        if (resolution.response) {
          res = resolution.response;
          break;
        }
        refused = { transport: resolution.error };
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

  // A refused connect, said as itself: the cause code, how many tries it cost, and the fact that no run exists.
  transportSentence(j, failure, tries) {
    const said = `${tries} ${tries === 1 ? "try" : "tries"}`;
    const why = failure.code === "ECONNREFUSED"
      ? "the listener refused the connection on every try, so no run was started"
      : "the request failed before it left this panel, so no run was started";
    return `cannot reach the Hermes gateway at ${this.doorFor(j).url}: ${failure.text}, after ${said}; ${why}`;
  }

  /**
   * THE ANSWER WAS LOST, AND THE RUN MAY EXIST (KEY-741984). This is the one place a possibly-accepted POST is
   * followed up, and it never sends the body blind: it asks the gateway whether its admission store already holds
   * this turn by replaying the SAME request under the SAME Idempotency-Key.
   *
   * A build that advertises `runs_idempotency` answers the replay from that store - 202 with the ORIGINAL run id
   * and `replayed: true` - and admits nothing, so exactly one run exists whether or not the first POST was
   * admitted. A build that does not advertise it is never replayed: the turn is reported as possibly accepted and
   * left alone, because an unkeyed second POST is how two agents end up on one thread.
   *
   * Returns `{ response }` when the run is resolved (the caller adopts it through armAcceptedRun like any other
   * accepted POST) or `{ error }` with the sentence the card carries.
   */
  async resolveLostPost(j, { body, idempotencyKey, failure, tries, readDetail }) {
    const said = `${tries} ${tries === 1 ? "try" : "tries"}`;
    const code = failure.code || "no cause code";
    const head = `the runs POST may have been accepted, but its answer was lost after ${said} (${code}): ${failure.text}`;
    const supported = await this.runsIdempotencySupported(j);
    if (supported !== true) {
      const why = supported === false
        ? "this gateway does not advertise runs_idempotency, so the runs API cannot be asked which run it holds - read the thread before re-running this turn"
        : "the gateway could not be asked whether it holds that run (its /v1/capabilities did not answer), so nothing was resolved";
      return { error: `${head} - it was NOT sent again, so no second run was started; ${why}` };
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 20_000);
    try {
      const door = this.doorFor(j);
      const res = await fetch(`${door.url}/v1/runs`, {
        method: "POST",
        headers: this.headersFor(j, { "Idempotency-Key": idempotencyKey }),
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const detail = await readDetail(res);
        return {
          error:
            `${head} - the keyed replay was refused (HTTP ${res.status}${detail ? `: ${String(detail).slice(0, 200)}` : ""}), so the run could not be resolved; ` +
            "it was NOT sent blind, so no second run was started - read the thread before re-running this turn",
        };
      }
      // The answer is read from a clone so the accepted path below can still read the response itself.
      const accepted = await res.clone().json().catch(() => ({}));
      const runId = String(accepted?.run_id || "").trim();
      if (!runId) {
        return { error: `${head} - the keyed replay was accepted but named no run id, so the run could not be resolved; it was NOT sent blind, so no second run was started` };
      }
      const how = accepted.replayed === true
        ? `the runs API already had it - replayed run ${runId} from its admission store, so no second run was started`
        : `the runs API had not seen it - the keyed replay admitted run ${runId}, and no other run was started`;
      this.push(j, { kind: "dim", text: `⇢ the runs POST lost its answer after ${said} (${code}): ${failure.text} - ${how}` });
      this.onLog(`run ${j.id}: runs POST answer lost (${code}) - resolved ${accepted.replayed === true ? "as a replay of" : "as"} run ${runId}`);
      this.emit(j);
      return { response: res };
    } catch (e) {
      const again = transportFailureOf(e);
      return {
        error:
          `${head} - the keyed replay could not reach the gateway either (${again.code || "no cause code"}: ${again.text}), so the run could not be resolved; ` +
          "it was NOT sent blind, so no second run was started - read the thread before re-running this turn",
      };
    } finally {
      clearTimeout(t);
    }
  }

  // Does THIS door's gateway dedupe a POST on an Idempotency-Key? Read from /v1/capabilities, which advertises
  // `features.runs_idempotency`. A `true` answer is cached per door for the life of the panel (a build does not
  // lose the feature); a `false` or an unreadable answer is not cached, so a gateway upgrade is re-learned.
  async runsIdempotencySupported(j) {
    const at = String(this.doorFor(j)?.url || "");
    const cache = (this.runsIdempotency ||= new Map());
    if (cache.get(at) === true) return true;
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2_000);
    try {
      const res = await fetch(`${at}/v1/capabilities`, { headers: this.headersFor(j), signal: ctrl.signal });
      if (!res.ok) return null;
      const caps = await res.json().catch(() => null);
      const flag = caps?.features?.runs_idempotency;
      const supported = flag === true || flag?.supported === true;
      if (supported) cache.set(at, true);
      return supported;
    } catch {
      return null;
    } finally {
      clearTimeout(t);
    }
  }
}
