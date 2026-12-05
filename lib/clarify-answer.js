// Where an ANSWERED clarify card's answer lands.
//
// A parked question is asked by a turn that has already read the ticket, drafted the comment and measured the
// tree: the answer is a continuation of THAT work, and the thread that asked already holds the context it
// needs. Measured on this board: a thread did the ticket work in two turns for 597k tokens and produced a
// drafted comment, and the follow-up ran as a FRESH session in the same tree, spending 393k input re-deriving
// a one-line comment the asking thread still had in its transcript.
//
// So the default delivery is the asking thread, in this order:
//
//   resume  the run parked on the prompt takes the answer itself (`POST /v1/runs/<id>/clarify`). No new turn,
//           no new session, and the turn carries on with the context it asked from. This is the normal case and
//           it is why nothing here starts a run for a question that is still waiting.
//   reply   the asking run has ENDED under the card (it was stopped between the paint and the press, its cap
//           fired, the gateway dropped it). The answer is still a continuation, so it becomes a reply turn on
//           the ASKING thread: same thread, same session, and its prompt starts with the digest the card captured
//           at ask time, so the new turn reads the work that asked instead of arriving as a bare question.
//           Before this rule the answer was refused as undelivered and the follow-up went to whoever started a
//           new session in that tree.
//   fresh   the caller says the answer changes gear - a different task, a different tree, a different repo - and
//           a new session is wanted. It is an explicit mode, never the default, and it is what keeps a thread
//           whose context is already large from being re-sent on every continuation.
//   refuse  the answer cannot be delivered AND must not start a turn: a run the reader STOPPED is not resumed by
//           an answer, and a refusal the gateway itself wrote (a malformed body, an answer already in flight) is
//           the gateway's verdict, not something to work around.
//
// Pure on purpose: the decision is a function of the card and of what the gateway said, so a test can pin all
// four modes without a gateway, a job store or a clock. `lib/assistant.js` owns the three deliveries; this module
// owns the choice between them.

/** The four things an answer can become. `resume` is the default, `fresh` is the only one that mints a session. */
export const ANSWER_MODES = ["resume", "reply", "fresh", "refuse"];

// The answer that is not a direction. The card and the assistant's Alerts popup draw it last
// (public/core/clarify-choice.js carries the browser's copy; a test asserts the two spellings agree), it is posted
// as its own literal value, and it is never a denial: `deny` belongs to a permission and keeps meaning deny there.
export const NO_PREFERENCE = "Doesn't matter";
const NO_PREFERENCE_RE = /^doesn['\u2019]?t matter$/i;

/** Whether a value is the no-preference answer. Exported so a server-side answer path can refuse it by name. */
export function isNoPreference(value) {
  return NO_PREFERENCE_RE.test(String(value ?? "").trim());
}

// The run statuses that were the READER's own act. A stopped run is not resumed by an answer: the stop is the
// decision, and starting a turn on that thread would take it back without saying so.
const STOPPED_STATUS = new Set(["cancelled", "canceled", "stopped", "killed"]);

/**
 * What to do with an answer.
 *
 * `job`     the card that asked (the panel's own job record: `thread`, `status`, `runId`, `question`).
 * `fresh`   the caller asked for a NEW session on purpose.
 * `resumed` the panel's attempt to hand the answer to the parked run, or null before it is made. Its shape is
 *           `Jobs.answerQuestion`'s: `{ok, undelivered?, code?, runStatus?, error?}`.
 *
 * @returns {{mode: "resume"|"reply"|"fresh"|"refuse", why: string}}
 */
export function answerDelivery({ job = {}, fresh = false, resumed = null } = {}) {
  if (fresh === true) {
    return { mode: "fresh", why: "the caller asked for a new session, so the answer starts one instead of continuing the asking thread" };
  }
  if (!resumed) {
    return { mode: "resume", why: "the run parked on the question takes the answer on the thread that asked" };
  }
  if (resumed.ok === true) {
    return { mode: "resume", why: "the parked run took the answer and carries on with the context it asked from" };
  }
  if (resumed.undelivered !== true) {
    // Not a delivery failure: the gateway refused the answer (a body it will not read, an answer already in
    // flight, an empty one). Re-sending it as a turn would report a decision the gateway never took.
    return { mode: "refuse", why: String(resumed.error || resumed.code || "the gateway refused the answer") };
  }
  // A STOP OUTRANKS THE WORD THE ATTEMPT CAME BACK WITH. A late answer's attempt reports the run as `gone` or
  // `ended`; a run the READER stopped must still refuse, or "gone" would quietly turn a stop into a continuation.
  const words = [resumed.runStatus, job.status].map((v) => String(v ?? "").trim().toLowerCase()).filter(Boolean);
  const stopped = words.find((w) => STOPPED_STATUS.has(w)) || "";
  if (stopped || job.stoppedBy) {
    return {
      mode: "refuse",
      why: `the reader stopped that run (${stopped || "stopped"}), and an answer does not restart it - a fresh session is the explicit way back`,
    };
  }
  return {
    mode: "reply",
    why: `the asking run had already ended (${String(resumed.runStatus || job.status || "ended").trim().toLowerCase() || "ended"}), so the answer continues the thread that asked instead of starting a new session in the same tree`,
  };
}

// The turn text for a delivery that is NOT the parked run's own resume: the answer alone ("yes") is not a
// prompt. It names the question, the answer, and the one fact a new turn cannot otherwise know - that this
// thread is the one that asked, so the work above it in the transcript is the work to carry on. No dash of any
// kind: this text rides in a prompt that is read back by other agents.
export function answerTurnText(job = {}, answer = "") {
  const q = String(job?.question?.question || "").trim();
  const said = Array.isArray(answer) ? answer.map((a) => String(a)).filter(Boolean).join(" · ") : String(answer ?? "").trim();
  const lines = [
    `[answer] the reader has answered the question this thread asked: ${q ? `"${q}"` : "(the question is no longer on the card)"}`,
    `answer: ${said}`,
  ];
  // The no-preference answer still names itself verbatim above; this line is what stops a run reading it as a
  // refusal or as a direction it must guess at. It only applies to a delivery that becomes a new turn - the parked
  // run's own resume carries the literal answer and reads it in the transcript.
  if (NO_PREFERENCE_RE.test(said)) {
    lines.push("The reader has no preference between the offered choices: pick whichever one you judge best and carry on.");
  }
  lines.push(
    "Carry on from where this thread stopped: this is the same session that asked, so the work above is yours and",
    "this answer is what it was waiting for. Do not re-derive what the thread already holds.",
  );
  return lines.join("\n");
}

// ---- what a LATE answer carries ---------------------------------------------------------------
//
// A card answered after the five minute wait, when its run has ended, still opens a new turn. Before this, that
// turn carried the question and the answer and nothing else: the context the asking run worked from was gone with
// it, so the new turn read as a bare question. The reader decided to keep the short wait and make the late answer
// a resume in substance: the card records what the asking turn was doing, and the new turn's prompt starts with
// that digest.
//
// CAPTURED AT ASK TIME, on the card record, because `j.question` is nulled the moment the prompt settles and the
// run's own state goes with it. `questionDone` carries the digest past the turn's end, and lib/jobs/persist.js
// already persists `questionDone` across a restart. `queueRow` and `title` do NOT survive a restart on the job, so
// storing the task rows here is what keeps them.
//
// The digest is CAPPED. A trimmed digest says what it dropped, by name and size; a card whose context could not be
// captured at all says so in the new turn instead of implying a resume. The whole transcript is never re-sent.

/** The ceiling for the whole digest, in characters. A fair ceiling the reader named; never a silent cut. */
export const RESUME_DIGEST_CAP = 2000;

// Per-field ceilings before the digest cap is applied. They keep one runaway field (a final message pasted whole,
// a brief with a stack trace in it) from crowding out every other fact the new turn needs.
export const RESUME_FIELD_CAPS = { thread: 160, turnId: 80, title: 160, brief: 300, intent: 400, finalMessage: 800, error: 300 };

const oneLineClip = (value, cap) => {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) return "";
  const limit = Math.max(1, Number(cap) || 0);
  return text.length > limit ? `${text.slice(0, Math.max(0, limit - 1))}…` : text;
};

const isoOrNull = (value) => {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const at = Date.parse(text);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
};

/**
 * The digest's stored shape, bounded. Every source is either the job record at ask time or a `questionDone` read
 * back from disk, so unknown fields are dropped and every string is a single clipped line.
 */
export function normalizeResumeContext(input = null) {
  if (!input || typeof input !== "object") return null;
  const c = input;
  const tasks = (Array.isArray(c.tasks) ? c.tasks : [])
    .map((t) => ({
      id: Number(t?.id) > 0 ? Number(t.id) : null,
      title: oneLineClip(t?.title, RESUME_FIELD_CAPS.title),
    }))
    .filter((t) => t.id || t.title)
    .slice(0, 5);
  const ended = c.ended && typeof c.ended === "object" ? c.ended : null;
  return {
    thread: oneLineClip(c.thread, RESUME_FIELD_CAPS.thread) || null,
    turnId: oneLineClip(c.turnId, RESUME_FIELD_CAPS.turnId) || null,
    turn: Number(c.turn) > 0 ? Number(c.turn) : null,
    tasks,
    brief: oneLineClip(c.brief, RESUME_FIELD_CAPS.brief) || null,
    intent: oneLineClip(c.intent, RESUME_FIELD_CAPS.intent) || null,
    askedAt: isoOrNull(c.askedAt),
    ended: ended
      ? {
          at: isoOrNull(ended.at),
          status: oneLineClip(ended.status, 80) || null,
          why: oneLineClip(ended.why, 160) || null,
          finalMessage: oneLineClip(ended.finalMessage, RESUME_FIELD_CAPS.finalMessage) || null,
          error: oneLineClip(ended.error, RESUME_FIELD_CAPS.error) || null,
        }
      : null,
  };
}

/**
 * What the asking turn was working on, read from the live job at the moment the prompt arrives. `null` when the
 * record carries no turn id, which is the one fact a resume cannot be written without.
 */
export function resumeContextFor(job = {}, { at = null } = {}) {
  const j = job || {};
  const turnId = String(j.id || "").trim();
  if (!turnId) return null;
  const tasks = [];
  if (Number(j.queueRow) > 0) tasks.push({ id: Number(j.queueRow), title: j.title || "" });
  const promptLine = String(j.prompt || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean) || "";
  const lastText = [...(Array.isArray(j.lines) ? j.lines : [])]
    .reverse()
    .find((l) => l && l.kind === "text" && String(l.text || "").trim());
  return normalizeResumeContext({
    thread: j.thread,
    turnId,
    turn: j.turn,
    tasks,
    brief: promptLine,
    intent: lastText?.text || "",
    askedAt: at || j.question?.at || null,
  });
}

/** How the asking run ended, as the card keeps it: the status and close reason, plus its last message. */
export function resumeEndingFor(job = {}, { why = "", at = null } = {}) {
  const j = job || {};
  return {
    at: at || j.endedAt || new Date().toISOString(),
    status: oneLineClip(j.status, 80) || null,
    why: oneLineClip(why, 160) || null,
    finalMessage: oneLineClip(j.finalMessage, RESUME_FIELD_CAPS.finalMessage) || null,
    error: oneLineClip(j.error, RESUME_FIELD_CAPS.error) || null,
  };
}

/**
 * The digest, capped. `{text, chars, empty, dropped}`: `dropped` names every section the cap removed and its size,
 * and the tail of `text` says the same thing to the turn that reads it. An absent context answers `empty: true`,
 * which is the one case the turn text must own up to.
 */
export function resumeDigest(context = null, { cap = RESUME_DIGEST_CAP } = {}) {
  const limit = Math.max(200, Number(cap) || RESUME_DIGEST_CAP);
  const c = context && typeof context === "object" ? context : null;
  if (!c) return { text: "", chars: 0, empty: true, dropped: [] };
  const items = [];
  if (c.thread) items.push({ what: "the thread", text: `thread: ${c.thread}` });
  if (c.turnId) {
    items.push({
      what: "the asking turn",
      text: `asking turn: ${c.turnId}${c.turn ? ` (turn ${c.turn} of that thread)` : ""}`,
    });
  }
  const tasks = Array.isArray(c.tasks) ? c.tasks.filter((t) => t && (t.id || t.title)) : [];
  if (tasks.length) {
    items.push({
      what: "the task rows",
      text: `task: ${tasks.map((t) => `#${t.id ?? "?"}${t.title ? ` ${t.title}` : ""}`).join("; ")}`,
    });
  }
  if (c.brief) items.push({ what: "the row's brief line", text: `brief: ${c.brief}` });
  if (c.intent) items.push({ what: "what the run was about to do", text: `it was about to: ${c.intent}` });
  const ended = c.ended && typeof c.ended === "object" ? c.ended : null;
  if (ended && (ended.status || ended.why)) {
    items.push({ what: "how the run ended", text: `it ended: ${[ended.status, ended.why].filter(Boolean).join(", ")}` });
  }
  if (ended?.finalMessage) items.push({ what: "the run's final message", text: `final message: ${ended.finalMessage}` });
  if (!items.length) return { text: "", chars: 0, empty: true, dropped: [] };

  const joined = (list) => list.map((item) => item.text).join("\n");
  const kept = items.slice();
  const dropped = [];
  const note = () =>
    dropped.length
      ? `digest trimmed to ${limit} characters: dropped ${dropped.map((d) => `${d.what} (${d.chars} chars)`).join(", ")}.`
      : "";
  const fits = () => joined(kept).length + (dropped.length ? note().length + 1 : 0) <= limit;
  // Long explanatory sections go first; the identity of the work (thread, turn, task) is what a resume must keep
  // longest. `dropped` is ordered by what went, so the note can name it.
  for (const what of [
    "the run's final message",
    "what the run was about to do",
    "the row's brief line",
    "how the run ended",
    "the task rows",
    "the asking turn",
    "the thread",
  ]) {
    if (fits()) break;
    const i = kept.findIndex((item) => item.what === what);
    if (i < 0) continue;
    dropped.push({ what, chars: kept[i].text.length });
    kept.splice(i, 1);
  }
  let text = joined(kept);
  const tail = note();
  if (tail) text = text ? `${text}\n${tail}` : tail;
  if (text.length > limit) {
    // A caller passed one section longer than the whole cap. Cut the text and say so; no promise of completeness.
    const room = Math.max(0, limit - (tail ? tail.length + 1 : 0));
    const cutNote = tail || `digest trimmed to ${limit} characters: the end of the captured context was cut.`;
    text = `${String(text).slice(0, Math.max(0, limit - cutNote.length - 1))}\n${cutNote}`.slice(0, limit);
  }
  return { text, chars: text.length, empty: false, dropped };
}

/**
 * The prompt for a LATE answer: the digest, then the card's question, then the reader's answer. It says plainly in
 * the first line that it resumes work an earlier run started, and when no context was captured it says that
 * instead of implying a full resume. No dash of any kind: this text is read back by other agents.
 */
export function lateAnswerTurnText(job = {}, answer = "", context = null) {
  const q = String(job?.question?.question || job?.questionDone?.question || "").trim();
  const said = Array.isArray(answer) ? answer.map((a) => String(a)).filter(Boolean).join(" · ") : String(answer ?? "").trim();
  const digest = resumeDigest(context);
  const lines = [];
  if (digest.empty) {
    lines.push(
      "[resume] this turn resumes work an earlier run started, but the panel could not capture what that run was",
      "working on. Only the question and the answer are below: treat them as the card's own text, not as a full",
      "resume of the earlier work.",
    );
  } else {
    lines.push(
      "[resume] this turn resumes work an earlier run started. The panel captured this when the question was asked,",
      "so it does not have to be re-derived:",
      digest.text,
    );
  }
  lines.push("", `question: ${q || "(the question is no longer on the card)"}`, `answer: ${said}`);
  // The no-preference answer still names itself verbatim above; this line is what stops a run reading it as a
  // refusal or as a direction it must guess at.
  if (NO_PREFERENCE_RE.test(said)) {
    lines.push("The reader has no preference between the offered choices: pick whichever one you judge best and carry on.");
  }
  lines.push(
    "Carry on from where that run stopped: the work in the digest is what this answer is for.",
    "Do not re-derive what it already holds.",
  );
  return lines.join("\n");
}

// One line for the card and the journal: the mode, in words a reader can act on. Never claims a run started
// when the parked run took the answer itself.
export function deliveryLine({ mode, thread = "", runId = "" } = {}) {
  const where = thread ? ` on ${thread}` : "";
  if (mode === "resume") return `continued${where}: the parked run took the answer`;
  if (mode === "reply") return `continued${where}: the asking run had ended, so the answer is a reply on its own thread`;
  if (mode === "fresh") return `started a fresh session${where} by request - the answer changed gear`;
  return "not delivered";
}
