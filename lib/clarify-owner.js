// The OWNER a parked clarify card can be handed to, and the window it waits there.
//
// WHY THIS EXISTS. A reader who cannot decide between a card's four directions needs a fourth thing to do: ask the
// assistant that owns the asking run to decide. The card is already parked, the run is already waiting, and the
// assistant is the one actor with the context to answer. This module is the whole decision, kept pure on purpose so
// a test can pin every branch without a gateway, a job store or a clock:
//
//   ownerRoute        who the card goes to: the run's assistant, or the director for an assistant's own card
//   ownerWindow       how long the owner gets inside the gateway's own window, and whether it is worth offering
//   ownerAskOpen      the record a card is raised with, so the control is permanent from the first paint
//   ownerAskMessage   the message the owner reads, question verbatim, choices verbatim, thread and tree named
//   ownerAskLine      the one sentence the card draws for a state
//   ownerAskSettle    the cap fallback: does the card go back to the reader now, and why
//
// WHAT IT MUST NEVER DO. It never invents an owner, never offers a hand-off that can only end in a timeout, and
// never answers a card. The panel's own default-answer paths are gated in lib/assistant.js, not here; this module
// only says what the record means.
//
// NO DASH of any kind in the strings below: they ride in prompts other agents read back.

import { groupDigits } from "./clarify-body.js";

/** How long an owner gets to read the card and decide. A turn, not a heartbeat. */
export const OWNER_CAP_MS = 5 * 60_000;

/** The reader's minute after a hand-off ends inside a bounded window, so a failed ask still leaves time to answer. */
export const READER_RESERVE_MS = 60_000;

/** Below this there is no point offering the control: nobody can read a card and decide in less. */
export const OWNER_MIN_MS = 60_000;

/** The four states of a hand-off. `ready` is the state every card is raised with, which is what makes it permanent. */
export const OWNER_STATES = ["ready", "asked", "returned", "answered"];

const nameOf = (ownerAsk) => String(ownerAsk?.name || ownerAsk?.ownerName || "the owner").trim() || "the owner";

// Local wall clock, HH:MM, because the reader and the owner are in the same room. A test passes its own to pin a
// sentence exactly.
const localClock = (ms) => {
  const d = new Date(Number(ms));
  if (!Number.isFinite(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
};

const secondsLeft = (ms) => {
  const s = Math.max(0, Math.round(Number(ms) / 1000));
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m`;
};

/**
 * The window an owner gets, inside the gateway's own.
 *
 * `deadline` is the gateway's, written on the card at the raise (lib/jobs.js). A reserve is kept for the reader so a
 * hand-off that ends still leaves time to answer. `offered` is false below the floor, and the card draws the control
 * disabled with `why` in its title: a hand-off that can only end in a timeout is not offered.
 *
 * @returns {{until: number, leftMs: number, offered: boolean, why: string}}
 */
export function ownerWindow({ now = Date.now(), deadline = null, cap = OWNER_CAP_MS, reserve = READER_RESERVE_MS, min = OWNER_MIN_MS } = {}) {
  const at = Number(now) || 0;
  const capped = at + Math.max(0, Number(cap) || 0);
  const gate = Number(deadline);
  const bounded = Number.isFinite(gate) && gate > 0 ? Math.min(capped, gate - Math.max(0, Number(reserve) || 0)) : capped;
  const leftMs = bounded - at;
  const floor = Math.max(0, Number(min) || 0);
  if (leftMs >= floor) {
    return {
      until: bounded,
      leftMs,
      offered: true,
      why: `the owner gets ${Math.floor(leftMs / 60_000)}m of the gateway's window, and the reader keeps the rest`,
    };
  }
  const why =
    leftMs <= 0
      ? "the gateway's window has already run out, so there is nothing to hand on"
      : `only ${secondsLeft(leftMs)} of the gateway's window is left - too little to hand this on`;
  return { until: bounded, leftMs, offered: false, why };
}

/**
 * WHO the card goes to.
 *
 * The rule is the reader's: a worker's card goes to the assistant that owns the asking run, and an assistant's own
 * card goes UP to the director. An assistant's own thread is parked on the very question, and a wake to it is held
 * while that thread is live, so handing it sideways would wait for the answer it exists to produce.
 *
 * Inputs are already resolved by the caller (lib/assistant.js `clarifyOwnerFor`), so this function is a total pure
 * classifier: no roster, no store, no roles.
 *
 * @returns {{offered: boolean, ownerId: string|null, ownerName: string, kind: "assistant"|"director"|"", why: string}}
 */
export function ownerRoute({ own = false, ownerId = "", ownerName = "", directorId = "", directorName = "" } = {}) {
  if (own === true) {
    const id = String(directorId || "").trim();
    if (id) {
      return {
        offered: true,
        ownerId: id,
        ownerName: String(directorName || id),
        kind: "director",
        why: "an assistant's own card goes up to the director, never back to the thread parked on it",
      };
    }
    return {
      offered: false,
      ownerId: null,
      ownerName: "",
      kind: "director",
      why: "an assistant's own card goes up to the director, and this board has no director",
    };
  }
  const id = String(ownerId || "").trim();
  if (id) {
    return {
      offered: true,
      ownerId: id,
      ownerName: String(ownerName || id),
      kind: "assistant",
      why: "the assistant that owns the asking run decides",
    };
  }
  return {
    offered: false,
    ownerId: null,
    ownerName: "",
    kind: "",
    why: "no assistant owns this run, so there is nobody to ask",
  };
}

/**
 * The record a card is raised with. `offered` combines the routing answer with the window, so the card knows on its
 * first paint whether the control can be pressed and, when it cannot, the one reason to show in its title.
 */
export function ownerAskOpen({ route = {}, window = null, why = "" } = {}) {
  const routed = route && typeof route === "object" ? route : {};
  const offered = Boolean(routed.offered && window?.offered !== false);
  const reason = why || (!routed.offered ? routed.why : window && window.offered === false ? window.why : routed.why);
  return {
    state: "ready",
    offered,
    assistantId: routed.ownerId || null,
    name: String(routed.ownerName || ""),
    kind: String(routed.kind || ""),
    why: String(reason || ""),
    at: null,
    until: null,
    decidedBy: "",
    decidedWhy: "",
  };
}

/**
 * The message the owner wakes to. Every part is load bearing:
 *
 *   - `The user asked you to make this decision.` is the reader's press, not a standing rule;
 *   - the question is VERBATIM, because a paraphrase is a different question; when the panel's own store bound cut
 *     it (lib/clarify-body.js, the same 8000 ASK_TEXT_CAP guards the assistant's ask with) the label says the cut
 *     by name, so "verbatim" is never claimed over a body that is not whole;
 *   - the choices are verbatim and in the card's own order, suffix included, because that is what the gateway decodes;
 *   - the asking thread and tree say whose work is parked;
 *   - the cap and the fallback are stated before the owner starts, so silence is never mistaken for a decision;
 *   - the exact ANSWER line is given, so the owner does not have to guess the grammar.
 */
export function ownerAskMessage({ jobId = "", question = "", questionChars = 0, questionCut = 0, choices = [], thread = "", tree = "", branch = "", ownerName = "", until = null, clock = localClock } = {}) {
  const list = (Array.isArray(choices) ? choices : []).map((c) => String(c ?? "")).filter((c) => c.trim());
  const at = Number(until) > 0 ? clock(Number(until)) : "";
  // The question is the string the card carries, which is the bounded one when the panel cut it. The label says so
  // rather than promising a verbatim quote of text the panel never kept.
  const shown = String(question || "").trim();
  const raised = Math.max(0, Math.trunc(Number(questionChars) || 0)) || shown.length;
  const dropped = Math.max(0, Math.trunc(Number(questionCut) || 0));
  const cutLabel = dropped > 0
    ? `Question, as the card carries it (cut at ${groupDigits(raised - dropped)} characters: ${groupDigits(dropped)} of ${groupDigits(raised)} are not shown)`
    : "Question, verbatim";
  const lines = [
    "The user asked you to make this decision.",
    "",
    `${cutLabel}: ${shown ? `"${shown}"` : "(the card carries no question text)"}`,
  ];
  if (list.length) {
    lines.push("", "Choices, in the order the card offers them, verbatim:");
    list.forEach((label, i) => lines.push(`${i + 1}. ${label}`));
  } else {
    lines.push("", "The card offers no choices: the answer is your own words.");
  }
  lines.push(
    "",
    `Asking thread: ${String(thread || "").trim() || "not recorded"}`,
    `Tree: ${String(tree || "").trim() || "not recorded"}${String(branch || "").trim() ? ` (branch ${String(branch).trim()})` : ""}`,
    `Card: ${String(jobId || "").trim() || "not recorded"}`,
    "",
    at ? `Answer it before ${at}.` : "Answer it as soon as you can.",
    "If you do not, the card goes back to the reader and nothing is decided for them.",
    "",
    `Write exactly one line in your reply: ANSWER ${String(jobId || "").trim() || "<card id>"} | <one offered label as written, or your own words>`,
  );
  return lines.join("\n");
}

/** The one sentence the card draws for a hand-off's state, so the card, the journal and a test agree. */
export function ownerAskLine(ownerAsk = {}, { clock = localClock } = {}) {
  const state = String(ownerAsk?.state || "");
  const name = nameOf(ownerAsk);
  if (state === "asked") {
    const at = Number(ownerAsk?.until) > 0 ? clock(Number(ownerAsk.until)) : "";
    return at ? `${name} is deciding - back to you at ${at}` : `${name} is deciding`;
  }
  if (state === "returned") return `no answer from ${name} - the card is yours again`;
  if (state === "answered") return ownerAsk?.decidedBy ? `answered by ${name} at your request` : "";
  // A card that is merely ready says nothing under its button; only a card that CANNOT be handed on shows the reason.
  if (state === "ready") return ownerAsk?.offered === false ? String(ownerAsk?.why || "") : "";
  return String(ownerAsk?.why || "");
}

/**
 * THE CAP FALLBACK, and the whole of it.
 *
 * Given the record, the time, the gateway's deadline and whether an answer is already in flight, this says whether
 * the card goes back to the reader now and why. Pure: the sweep in lib/jobs.js writes what this returns and nothing
 * else decides it.
 *
 * A card that is not `asked` is left alone. An answer in flight holds the cap, because the reader's press already
 * owns the question and taking it back under the POST would report a race as a timeout. Past the gateway's own
 * deadline the card is over whatever the owner did, and the line says so instead of claiming a decision.
 *
 * @returns {{state: string, changed: boolean, why: string, line: string}}
 */
export function ownerAskSettle({ ownerAsk = null, now = Date.now(), deadline = null, answerInFlight = false, clock = localClock } = {}) {
  if (!ownerAsk || typeof ownerAsk !== "object") return { state: "", changed: false, why: "", line: "" };
  const state = String(ownerAsk.state || "");
  if (state !== "asked") return { state, changed: false, why: "", line: ownerAskLine(ownerAsk, { clock }) };
  const name = nameOf(ownerAsk);
  if (answerInFlight === true) {
    return {
      state,
      changed: false,
      why: "an answer for this card is in flight, so the cap does not take it back",
      line: ownerAskLine(ownerAsk, { clock }),
    };
  }
  const at = Number(now) || 0;
  const gate = Number(deadline);
  if (Number.isFinite(gate) && gate > 0 && at >= gate) {
    return {
      state: "returned",
      changed: true,
      why: `the gateway's window ran out while ${name} was deciding, so nothing was sent`,
      line: `the gateway's window ran out while ${name} was deciding - nothing was sent`,
    };
  }
  const until = Number(ownerAsk.until);
  if (!Number.isFinite(until) || at < until) return { state, changed: false, why: "", line: ownerAskLine(ownerAsk, { clock }) };
  return {
    state: "returned",
    changed: true,
    why: `no answer from ${name} before ${clock(until)}, so the card is the reader's again`,
    line: `no answer from ${name} - the card is yours again`,
  };
}
