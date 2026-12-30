// READING ONE TURN BACK TO AN ASSISTANT, ON DEMAND, FROM A HANDLE (queue row 1621).
//
// THE HANDLE. The reader answers something a few turns back without copying console text by hand: every console turn's
// head carries a small return arrow, and pressing it writes a handle into that turn's own reply box at the caret:
//
//     @turn <jobId>:<lid> - "<the turn's first line, clipped>" ... "<its last line, clipped>"
//
// `<jobId>` is the panel job id `/api/jobs` lists for the turn (eight hex characters in practice, never assumed here),
// and `<lid>` is the console line id the press pinned (lib/line-seq.js mints one per line for the whole process). The
// SCOPE IS NOT DECORATION. A bare lid is an ambiguous key: lids are minted against one process's store, they say nothing
// about which turn the reader meant, and a later run or a second assistant reading the same number would land on a
// different line. `<jobId>:<lid>` names the turn and the position inside it, so the read is the same read tomorrow.
//
// THE READ. `GET /api/turn/<jobId>:<lid>?before=N&after=N` (routes/turn-read.js) answers that turn's console lines as
// JSON. The window is the turn's own projected lines: `before` of them immediately above the pinned lid and `after` of
// them immediately below it, clamped to the turn's edges. With NEITHER parameter given the whole turn is answered from
// its first line, because "what was this turn" is the question a model asks when it has a handle and no window. The
// neighbouring window is what makes `?before=5&after=5` worth writing: a turn's cause is usually in the lines just
// above it and its effect in the lines just below.
//
// THE PROJECTION. The console is what the agent DID, not the run protocol around it (public/board/console.js
// `BOOKKEEPING_LINES`): the POST that opened the run, the run id echoed back and the completion summary are stored but
// never drawn, so they are dropped here too. Every other kind is kept with its own `lid`, `kind`, `text` and `at`, and
// the text is the line's OWN text, byte for byte - the string public/board/console-stream.js carries in the row's
// `data-ltext` attribute and the one a rebuild reads back out of it. A read that paraphrased, re-wrapped or
// re-summarised a line would be a second console, and the reader would have no way to tell which one he is reading.
//
// THE CAPS ARE HARD, AND THE ANSWER SAYS WHAT THEY CUT. A 2,000-line turn must never flood an input: `TURN_READ_LINES`
// and `TURN_READ_BYTES` are ceilings on one answer, bytes over completeness, and `truncated` plus `range` and `omitted`
// say exactly what came back and what did not. The projection's own dropping is reported beside it (`dropped`), so a
// quiet answer cannot be mistaken for a turn that said nothing.
//
// A PASTE IS STILL RIGHT, AND THIS IS NOT ITS REPLACEMENT. A handle asks for the TURN; a paste is what the reader reaches
// for when he is sending his READING of a turn - a sentence he wrote about it, a selection he edited, two turns welded
// together. Nothing here removes the paste, shortens it, or asks the reader to stop using it.
//
// NEVER AN EMPTY SUCCESS. An unknown turn, an unknown line, a malformed handle and a turn with no console lines at all
// are each a 404 whose message names what was looked for. A silent empty read is worse than the paste it replaced: the
// model would answer from nothing and believe it had the turn.

/** The console kinds the console itself refuses to draw (public/board/console.js `BOOKKEEPING_LINES`). */
export const TURN_BOOKKEEPING = Object.freeze(["cmd", "init", "result"]);

/** One answer's line ceiling. */
export const TURN_READ_LINES = 120;
/** One answer's byte ceiling, counted on the lines' own text as UTF-8. */
export const TURN_READ_BYTES = 24000;
/** How much of a line the handle's stub quotes, either end. */
export const TURN_STUB_CHARS = 80;
/** How much of the turn's prompt the answer restates. The prompt is context, not the turn. */
export const TURN_PROMPT_CHARS = 200;

/**
 * The one example the brief and this module share, so the documented route and the served route cannot drift:
 * `GET /api/turn/<jobId>:<lid>?before=5&after=5`.
 */
export const TURN_READ_EXAMPLE = "/api/turn/<jobId>:<lid>?before=5&after=5";

/**
 * The line an assistant reads about all of this (lib/assistant/briefing.js carries it in the standing half of its
 * brief, and every WORKER's brief carries it too - lib/jobs.js, through `turnHandleBrief` below, which is the half that
 * was owed: the handle text and the route shipped first, and a line nothing wrote into a worker's brief was a chip
 * nobody read.
 *
 * It names the panel's OWN port, because the model that receives a handle runs in a shell and needs a URL it can call,
 * not a path that only means something inside a browser tab. It is one sentence on purpose: a brief that explains a
 * feature at length teaches a model to call it for everything, and this read is for the turns the reader pointed at.
 */
export function turnHandleLine(port = 7331) {
  const n = Number(port);
  const base = `http://127.0.0.1:${Number.isFinite(n) && n > 0 ? n : 7331}`;
  return (
    `A message may carry a turn handle, \`@turn <jobId>:<lid>\` - the reader pressed the reply arrow on one of this thread's turns - ` +
    `and \`GET ${base}${TURN_READ_EXAMPLE}\` answers that turn's own console lines: their text, kind and lid, the run-protocol lines dropped, ` +
    `capped in lines and bytes with \`truncated\` and the range it actually returned. A bare lid is refused, so always the scoped <jobId>:<lid>.`
  );
}

/**
 * The worker brief's copy of the line, rendered ONLY where the panel actually serves the route it names.
 *
 * `mounted` is the path the panel's own server recorded when it built routes/turn-read.js (server.js
 * `jobs.turnReadPath = TURN_READ_PATH`, beside the row that mounts it). Absent, this panel serves no turn read, and the
 * brief carries nothing: a line teaching a model to call a route that answers 404 spends a call to learn what the panel
 * already knew. The gate is the mount itself rather than a setting, so a build that carries no turn-read row carries no
 * line, and the two cannot drift into disagreeing about whether the read exists.
 */
export function turnHandleBrief({ mounted = "", port = 0 } = {}) {
  return String(mounted || "").trim() ? turnHandleLine(port) : "";
}

/** A job id as a path segment: an id, never a sentence, and never empty. */
const JOB_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** A line id: the decimal integer lib/line-seq.js mints. No sign, no fraction, no `88.2` physical segment. */
const LID = /^[1-9][0-9]{0,12}$/;

const byteLen = (s) => Buffer.byteLength(String(s ?? ""), "utf8");

/** A message that names what was looked for, because a refusal nobody can act on is a second failure. */
function refusal(error, message, looked, status = 404) {
  return { ok: false, status, body: { ok: false, error, message, looked } };
}

/**
 * Split a handle into its two keys.
 *
 * `<handle>` is `jobId:lid`. A bare lid is REFUSED rather than guessed at: the message names the form that is expected
 * and what arrived, and nothing downstream is allowed to look the lid up in another turn.
 */
export function parseTurnHandle(raw) {
  const text = String(raw ?? "").trim();
  if (!text) {
    return refusal("handle", `a turn handle is required: <jobId>:<lid> (for example 55c62038:88) - this read looked for an empty handle`, { handle: text });
  }
  const cut = text.indexOf(":");
  if (cut < 0) {
    return refusal(
      "handle",
      `"${text}" is a bare line id, and a bare lid cannot say which turn it belongs to - the handle is <jobId>:<lid> (for example ${"55c62038"}:${text})`,
      { handle: text },
    );
  }
  const jobId = text.slice(0, cut).trim();
  const lidText = text.slice(cut + 1).trim();
  if (!jobId || !JOB_ID.test(jobId)) {
    return refusal("handle", `"${text}" names no job id before the colon - the handle is <jobId>:<lid>, and this read looked for the job id "${jobId}"`, {
      handle: text,
      jobId,
    });
  }
  if (!LID.test(lidText)) {
    return refusal("handle", `"${text}" names no line id after the colon - the handle is <jobId>:<lid>, and this read looked for the lid "${lidText}"`, {
      handle: text,
      jobId,
      lid: lidText,
    });
  }
  return { ok: true, handle: `${jobId}:${lidText}`, jobId, lid: Number(lidText) };
}

/** The console's projection: the drawn line, as the console holds it, and nothing of the run protocol. */
export function projectLines(lines) {
  const out = [];
  const dropped = {};
  const drop = (kind) => {
    dropped[kind] = (dropped[kind] || 0) + 1;
  };
  for (const line of Array.isArray(lines) ? lines : []) {
    if (!line || line.lid === undefined || line.lid === null || line.lid === "") continue;
    const kind = String(line.kind || "raw");
    // The run protocol around the console (public/board/console.js `BOOKKEEPING_LINES`), and the turn's reasoning: a
    // thought is drawn behind its own fold and is not part of what the turn SAID. Both are dropped, and both are
    // counted, so the answer's `dropped` names them rather than losing them silently.
    if (TURN_BOOKKEEPING.includes(kind) || kind === "think") {
      drop(kind);
      continue;
    }
    out.push({ lid: Number(line.lid), kind, text: String(line.text ?? ""), at: line.at ?? null });
  }
  return { lines: out, dropped };
}

/** One line's text, clipped for the handle's stub: whitespace collapsed, an ellipsis when it was cut. */
export function clipStub(text, chars = TURN_STUB_CHARS) {
  const one = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const limit = Math.max(8, Number(chars) || TURN_STUB_CHARS);
  return one.length > limit ? `${one.slice(0, limit - 3).trimEnd()}...` : one;
}

/** The turn's own first and last drawn lines, clipped - the hint the handle carries so a model that does not fetch
 *  still knows what the handle points at. A turn with no drawn line has no stub (and no read: see `turnRead`). */
export function turnStub(projected) {
  const lines = Array.isArray(projected) ? projected : [];
  if (!lines.length) return null;
  return {
    first: { lid: lines[0].lid, text: clipStub(lines[0].text) },
    last: { lid: lines[lines.length - 1].lid, text: clipStub(lines[lines.length - 1].text) },
    lines: lines.length,
  };
}

/** The turn's own description: enough to name it, never the whole record. */
function turnOf(job) {
  const prompt = String(job.prompt ?? "").replace(/\s+/g, " ").trim();
  return {
    id: String(job.id ?? ""),
    thread: job.thread || null,
    turn: Number.isInteger(job.turn) ? job.turn : null,
    status: job.status || null,
    startedAt: job.startedAt || null,
    endedAt: job.endedAt || null,
    prompt: prompt.length > TURN_PROMPT_CHARS ? `${prompt.slice(0, TURN_PROMPT_CHARS - 1)}...` : prompt,
  };
}

const count = (raw) => {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), TURN_READ_LINES) : 0;
};

/**
 * One handle, read.
 *
 * `raw` is the handle as it arrived. `job` is what `jobs.get(jobId)` answered (null when the store has no such turn),
 * resolved by the caller so this module never imports the store. `before`/`after` are the query's raw strings, or
 * `undefined` when the parameter was not sent at all - the difference decides between "the whole turn" and "a window".
 * `caps` is only for a test; the ceilings above are the answer's own.
 */
export function turnRead({ raw, job = null, before, after, caps = {} } = {}) {
  const parsed = parseTurnHandle(raw);
  if (!parsed.ok) return parsed;
  const { handle, jobId, lid } = parsed;
  const seen = { handle, jobId, lid };
  if (!job) {
    return refusal("unknown-turn", `no turn "${jobId}" is in this panel's job store - this read looked for job ${jobId} and line ${lid}, and a lid is never resolved against another turn`, seen);
  }
  const rawLines = Array.isArray(job.lines) ? job.lines : [];
  const anchorLine = rawLines.find((l) => Number(l?.lid) === lid);
  if (!anchorLine) {
    const lids = rawLines.map((l) => Number(l?.lid)).filter((n) => Number.isFinite(n));
    const range = lids.length ? `its lines run ${Math.min(...lids)}..${Math.max(...lids)} (${rawLines.length} line${rawLines.length === 1 ? "" : "s"})` : "it has no lines at all";
    return refusal("unknown-line", `turn ${jobId} has no console line ${lid} - ${range}`, seen);
  }
  const { lines, dropped } = projectLines(rawLines);
  if (!lines.length) {
    return refusal(
      "no-lines",
      `turn ${jobId} has no console lines to read - its ${rawLines.length} stored line${rawLines.length === 1 ? " is" : "s are"} all run protocol (${TURN_BOOKKEEPING.join(", ")}) or reasoning, which the console never draws`,
      seen,
    );
  }
  const capLines = Math.max(1, Number(caps.lines) || TURN_READ_LINES);
  const capBytes = Math.max(1, Number(caps.bytes) || TURN_READ_BYTES);
  // Where the pinned lid sits in the projected turn. A lid on a dropped line belongs to the next drawn line (or the
  // last one when nothing is drawn below it), so a handle written before a projection change still answers.
  let anchor = lines.findIndex((l) => l.lid >= lid);
  if (anchor < 0) anchor = lines.length - 1;
  const windowed = before !== undefined || after !== undefined;
  const start = windowed ? Math.max(0, anchor - count(before)) : 0;
  const end = windowed ? Math.min(lines.length - 1, anchor + count(after)) : lines.length - 1;
  const candidates = lines.slice(start, end + 1);

  const kept = [];
  let bytes = 0;
  let stoppedBy = null;
  for (const line of candidates) {
    const size = byteLen(line.text);
    if (kept.length >= capLines) {
      stoppedBy = "lines";
      break;
    }
    if (bytes + size > capBytes) {
      stoppedBy = "bytes";
      break;
    }
    kept.push({ ...line, turn: String(job.id ?? "") });
    bytes += size;
  }
  const omitted = candidates.slice(kept.length);
  const first = kept[0];
  const last = kept[kept.length - 1];
  return {
    ok: true,
    status: 200,
    body: {
      ok: true,
      handle,
      jobId,
      lid,
      turn: turnOf(job),
      window: { before: windowed ? count(before) : null, after: windowed ? count(after) : null, anchor, anchorLid: lines[anchor].lid, candidates: candidates.length },
      lines: kept,
      range: { from: first ? first.lid : null, to: last ? last.lid : null, count: kept.length, turnLines: lines.length, bytes },
      truncated: kept.length < candidates.length,
      omitted: {
        lines: omitted.length,
        bytes: omitted.reduce((n, l) => n + byteLen(l.text), 0),
        by: stoppedBy,
        firstLid: omitted.length ? omitted[0].lid : null,
        lastLid: omitted.length ? omitted[omitted.length - 1].lid : null,
      },
      dropped: { lines: Object.values(dropped).reduce((n, k) => n + k, 0), kinds: dropped },
      caps: { lines: capLines, bytes: capBytes },
    },
  };
}

/**
 * The chip's own read: the turn's two boundary lines and nothing else (`?stub=1`).
 *
 * It exists so the handle's hint is the TURN's first and last line even when the page has only a tail of a long turn
 * (the board snapshot sends the newest 40 lines, server.js `BOARD_JOB_LINES`). The stub is decoration; the handle it
 * decorates is the handle whether this read answers or not.
 */
export function turnStubRead({ raw, job = null } = {}) {
  const parsed = parseTurnHandle(raw);
  if (!parsed.ok) return parsed;
  const { handle, jobId, lid } = parsed;
  const seen = { handle, jobId, lid };
  if (!job) {
    return refusal("unknown-turn", `no turn "${jobId}" is in this panel's job store - this read looked for job ${jobId} and line ${lid}, and a lid is never resolved against another turn`, seen);
  }
  const rawLines = Array.isArray(job.lines) ? job.lines : [];
  if (!rawLines.some((l) => Number(l?.lid) === lid)) {
    const lids = rawLines.map((l) => Number(l?.lid)).filter((n) => Number.isFinite(n));
    const range = lids.length ? `its lines run ${Math.min(...lids)}..${Math.max(...lids)} (${rawLines.length} line${rawLines.length === 1 ? "" : "s"})` : "it has no lines at all";
    return refusal("unknown-line", `turn ${jobId} has no console line ${lid} - ${range}`, seen);
  }
  const { lines } = projectLines(rawLines);
  const stub = turnStub(lines);
  if (!stub) {
    return refusal("no-lines", `turn ${jobId} has no console lines to read - the console draws nothing for it`, seen);
  }
  return { ok: true, status: 200, body: { ok: true, handle, jobId, lid, turn: turnOf(job), stub, caps: { lines: TURN_READ_LINES, bytes: TURN_READ_BYTES } } };
}
