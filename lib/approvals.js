// Pending human-approval requests from a Hermes approval transport (see ~/.hermes/plugins/
// worktree-panel). The host owns the policy: it hands over a redacted request, waits for a
// correlated decision, and fails closed on timeout. This module is only the human side —
// it never decides anything on its own, and a request it never hears back about is denied.
//
// The contract deliberately mirrors hermes_cli/approval_transport.py: request_id + digest bind
// an answer to one exact request, so a late click cannot authorise a different command.
// THE TWO WAYS A REQUEST GETS HERE, and why the second one exists. A request is either PRESENTED by a
// long-polling plugin (`/api/approvals`), which is the transport's own handshake, or REGISTERED from a run's own
// `pending_controls` (`lib/jobs.js adoptParkedApproval`, called by `registerApproval` in server.js). The second
// path is what a panel restart leaves: the gateway is still holding the control and its plugin is still polling
// `GET /api/approvals/<prompt id>` for the answer, but this process never saw the POST that created the record.
// Without the registration that poll answered `unknown`, the request was drawn as an ORPHAN (no poller could be
// proven) so the only affordance was Dismiss, and the answer the reader pressed never reached the run. A
// registered request is LIVE with its poll stamp: the asker's re-ask answers `pending`, its real choices answer
// through `jobs.approve`, and the run's own reconcile is what withdraws it when the gateway lets the control go.
//
// A request's liveness is its asker's: a transport record lives while the plugin polls it (ASKER_SILENCE_MS), a
// registered run record lives while the RUN still lists its control (lib/jobs.js reconcileApprovals). The `asker`
// field is that difference, and it is the only one.
import { approvalWindowSeconds } from "./hermes-config.js";

const DECISIONS = new Set(["once", "session", "always", "deny"]);

// The fallback window for a request that names none is not a number of this module's own: it is the
// same `approvals.timeout` the gateway reads (lib/hermes-config.js, the value the Settings row writes),
// resolved once when the panel constructs this object, so a card tracks the knob the reader can turn.
// No file or no readable value means HOST_APPROVAL_HOLD_SECONDS — the gateway's own hold, 600 s on this
// board. A copied-in 300 s is what used to sweep the card at 4m55s while the gateway still held the
// request for another five minutes, so the waiting worker read the swept `deny` as its answer and the
// command had to be asked for again. A host that knows its own window sends `timeout_seconds` per
// request, and that always wins.
const HOST_APPROVAL_HOLD_SECONDS = 600;

// The answer has to reach the host before it stops waiting, so the panel's deadline sits this far
// INSIDE the request's own window. Subtracted with a floor of zero, never a minimum of one second: a 0 s
// window means "deny at once" (lib/hermes-config.js), and a card that outlives it would offer a decision
// the gateway no longer honours.
const ANSWER_GRACE_SECONDS = 5;

// HOW LONG THE ASKER'S SILENCE MEANS IT IS GONE. A transport request exists only while the process behind
// the transport is long-polling GET /api/approvals/<id>: that poll is the asker's whole sign of life, and
// it is what collects the answer after a press. A request nobody has polled for this long is ORPHANED -
// the asker died, was killed or never reached the panel - and Allow once / Deny on it could only record a
// choice no process will ever collect. 20 s is generous against a poll every second or two and short
// enough that a reader is not left pressing a button that does nothing.
export const ASKER_SILENCE_MS = 20_000;

export class Approvals {
  constructor({ onEvent = () => {}, home, now = () => Date.now() } = {}) {
    this.onEvent = onEvent;
    // The clock is injectable for the tests: an orphan is the passage of time, and a test must be able to
    // spend 20 s without sleeping.
    this.now = now;
    // Resolved here, once: `home` is the Hermes home the config is read from (absent = the live one).
    // A config that names a window is the host's own hold and wins; no file, or no readable value,
    // means the host's documented hold.
    const configured = approvalWindowSeconds({ home });
    this.windowSeconds = configured.fromFile ? configured.seconds : HOST_APPROVAL_HOLD_SECONDS;
    this.pending = new Map(); // id -> request (+ local: receivedAt, deadline)
    this.decisions = new Map(); // id -> { choice, at, by }
    this.timer = setInterval(() => this.sweep(), 5000);
    if (this.timer.unref) this.timer.unref();
  }

  // Plugin -> panel. `request_id` is the host's, and `allowed_choices` is the host's policy:
  // anything outside it is refused, so the UI can never offer a scope the host would reject.
  //
  // `opts` is the REGISTRATION half (see the header): `asker` names who is waiting for the answer, `pulledAt`
  // stamps the sign of life the orphan test reads, and `receivedAt`/`deadline` carry the window the RUN is
  // already counting down. A plain `present(input)` is byte for byte the transport handshake it always was.
  present(input = {}, opts = {}) {
    const id = String(input.request_id || "").trim();
    if (!id) throw new Error("request_id is required");
    const allowed = (Array.isArray(input.allowed_choices) ? input.allowed_choices : ["once", "deny"])
      .map((c) => String(c).toLowerCase())
      .filter((c) => DECISIONS.has(c));
    const asked = typeof input.timeout_seconds === "string" ? input.timeout_seconds.trim() : input.timeout_seconds;
    const askedSeconds = asked == null || asked === "" ? NaN : Number(asked);
    // The window is the request's own when it names one — the host's `approvals.timeout`, carried through
    // the transport — and the host's held window when it does not. 0 is a real window ("deny at once"),
    // so only a value that cannot be read as a number falls back.
    const timeoutSeconds = Number.isFinite(askedSeconds) && askedSeconds >= 0 ? askedSeconds : this.windowSeconds;
    const now = this.now();
    // A registered request carries the run's own clock: the park started when the gateway opened the control, not
    // when this process happened to rebuild it, and the deadline is the one the run's card is counting down.
    const asker = String(opts.asker || "transport");
    const receivedAt = Number(opts.receivedAt) > 0 ? Number(opts.receivedAt) : now;
    const carried = Number(opts.deadline);
    const request = {
      id,
      // The id the ANSWER route addresses. A record from another feed can name a different record id for
      // the same request (a run's mirrored approval is keyed `run:<id>:<at>`, this one by the host's
      // request id); `requestId` is what the dock merges on, so one request is one card.
      requestId: id,
      // Who is waiting for the answer. The transport's asker is a separate process, so its liveness is the
      // polls it makes; that is the whole basis for calling a request orphaned. A run's asker is the RUN,
      // and its liveness is the control the gateway still lists (`lib/jobs.js reconcileApprovals`).
      asker,
      pulledAt: Number(opts.pulledAt) || 0, // the last time the asker asked for this request's state
      digest: String(input.digest || ""),
      command: String(input.command || ""),
      description: String(input.description || ""),
      patternKey: input.pattern_key || null,
      surface: String(input.surface || ""),
      // The panel sets WTGUI_THREAD for every child it spawns; the transport plugin echoes it back so
      // an approval can be tied to the agent that is blocked on it.
      thread: String(input.thread || ""),
      allowed: allowed.length ? allowed : ["once", "deny"],
      timeoutSeconds,
      receivedAt: new Date(receivedAt).toISOString(),
      // Answer before the host gives up, and never earlier than the request's own window minus the grace.
      // A 0 s window lands here as a deadline of now: denied at the next sweep, never pushed into the future.
      deadline: Number.isFinite(carried) && carried > 0 ? carried : receivedAt + Math.max(0, timeoutSeconds - ANSWER_GRACE_SECONDS) * 1000,
    };
    this.pending.set(id, request);
    this.decisions.delete(id);
    this.onEvent({ type: "approval", request: this.publicRequest(request) });
    return request;
  }

  // The record as the page and the snapshot read it: the request plus the ONE live fact that changes while
  // it waits - whether its asker is still polling. `orphaned` is computed on every read so a card cannot be
  // drawn with buttons for a handshake that is already impossible.
  publicRequest(request) {
    return { ...request, orphaned: this.orphaned(request) };
  }

  /**
   * Is the asker gone? A transport request is alive only while the plugin polls for its answer, and
   * `status()` is that poll. No poll for ASKER_SILENCE_MS since it was presented (or since the last poll)
   * means nobody is collecting an answer, so Allow once / Deny would press and do nothing.
   */
  orphaned(request, now = this.now()) {
    if (!request || request.asker !== "transport") return false;
    const polled = Number(request.pulledAt) || 0;
    const presented = Date.parse(String(request.receivedAt || "")) || now;
    return now - Math.max(polled, presented) > ASKER_SILENCE_MS;
  }

  /** The request id a press on this request would address, when it is still pending; else "". */
  askerGone(id) {
    const req = this.pending.get(String(id));
    return Boolean(req) && this.orphaned(req);
  }

  answer(id, choice, by = "panel") {
    const req = this.pending.get(String(id));
    if (!req) return { ok: false, error: "unknown or already-resolved request" };
    // A REGISTERED request belongs to a run: its answer is `jobs.approve`, which posts to the gateway with the
    // run's generation and prompt id. Recording a choice here would tell the asker a decision was taken while the
    // run that has to resume was never told, so the record refuses and names the door that answers it.
    if (req.asker !== "transport") {
      return { ok: false, code: "run_approval", error: "this request belongs to a run - answer it through the run's own approval route" };
    }
    // A press on an orphan: recording it would tell the reader a decision was taken while the asker that
    // was supposed to collect it no longer exists. The honest answer is that the asker is gone and the card
    // offers a dismiss instead.
    if (this.orphaned(req)) {
      return { ok: false, askerGone: true, error: "the asker is gone - nobody is collecting answers for this request; dismiss the card" };
    }
    const clean = String(choice || "").toLowerCase();
    if (!req.allowed.includes(clean)) {
      return { ok: false, error: `${clean} is not one of the allowed choices: ${req.allowed.join(", ")}` };
    }
    this.pending.delete(id);
    this.decisions.set(id, { choice: clean, at: this.now(), by });
    this.onEvent({ type: "approval-answered", id, choice: clean });
    return { ok: true, choice: clean };
  }

  /**
   * Dismiss an ORPHANED ask: its asker is gone, so the card is a question nobody can answer. The record
   * settles as denied by dismissal - not by the reader - and the card leaves every page. A live request is
   * refused by name: dismissing it would deny a writer that is still waiting without telling it why.
   */
  dismiss(id, by = "reader") {
    const key = String(id);
    const req = this.pending.get(key);
    if (!req) return { ok: false, error: "unknown or already-resolved request" };
    if (!this.orphaned(req)) {
      return { ok: false, error: "the asker is still waiting for this one - answer it, or let its window close" };
    }
    this.pending.delete(key);
    const at = this.now();
    this.decisions.set(key, { choice: "deny", at, by: "dismissed" });
    this.onEvent({ type: "approval-answered", id: key, choice: "deny", dismissed: true, by: String(by || "reader") });
    return { ok: true, dismissed: true, id: key };
  }

  // A REGISTERED request is retired by the RUN that owns it, not by a press here: `lib/jobs.js` calls this from the
  // one place an approval box leaves the board (answered, expired, withdrawn with the turn). The decision is
  // recorded so a plugin still polling `GET /api/approvals/<id>` collects a verdict instead of being told the
  // request never existed - `choice` is the reader's when there was one, else `deny`, which is the gateway's own
  // fail-closed answer to a request nobody answered.
  retire(id, { choice = "deny", by = "run" } = {}) {
    const key = String(id || "");
    const req = this.pending.get(key);
    if (!req) return { ok: false, error: "unknown or already-resolved request" };
    this.pending.delete(key);
    this.decisions.set(key, { choice: String(choice || "deny"), at: this.now(), by: String(by || "run") });
    this.onEvent({ type: "approval-answered", id: key, choice: String(choice || "deny"), retired: true, by: String(by || "run") });
    return { ok: true, retired: true, id: key };
  }

  // What the plugin long-polls for. A request that timed out reads as "deny". `status` is PURE; the asker's
  // poll goes through `poll`, which stamps the sign of life that makes an orphan detectable.
  status(id) {
    const key = String(id);
    if (this.pending.has(key)) return { status: "pending", choice: null };
    const d = this.decisions.get(key);
    if (d) return { status: "answered", choice: d.choice, at: new Date(d.at).toISOString() };
    return { status: "unknown", choice: null };
  }

  // The asker's own poll: the one call that proves somebody is still waiting to collect an answer.
  poll(id) {
    const key = String(id);
    const req = this.pending.get(key);
    if (req) req.pulledAt = this.now();
    return this.status(key);
  }

  list() {
    return [...this.pending.values()].map((req) => this.publicRequest(req));
  }

  // Nothing answered by the deadline is a denial, not a wait: the host would deny anyway, and
  // the card must not sit on screen looking actionable after it expired. The deadline sits
  // ANSWER_GRACE_SECONDS inside the request's window, so the answer still reaches the host before it
  // stops waiting, and a zero window is denied at once rather than granted a card of its own.
  //
  // The sweep also ANNOUNCES an orphan the moment it becomes one, so the page flips the card to its own
  // state (a dismiss, no choices) on the same 5 s clock instead of waiting for the next snapshot.
  sweep() {
    const now = this.now();
    for (const [id, req] of this.pending) {
      if (now < req.deadline) continue;
      this.pending.delete(id);
      this.decisions.set(id, { choice: "deny", at: now, by: "timeout" });
      this.onEvent({ type: "approval-answered", id, choice: "deny", timeout: true });
    }
    for (const [id, req] of this.pending) {
      if (req.orphanSaid === true) continue;
      if (!this.orphaned(req, now)) continue;
      req.orphanSaid = true;
      this.onEvent({ type: "approval-orphaned", id, requestId: req.requestId || id, reason: "the asker stopped polling" });
    }
  }
}
