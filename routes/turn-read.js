// THE TURN HANDLE'S ONE READ (queue row 1621): GET /api/turn/<jobId>:<lid>[?before=N&after=N] and ?stub=1.
//
// WHAT IT IS FOR. The console's reply arrow writes `@turn <jobId>:<lid>` into the turn's own reply box, so a message
// can point back at a turn the reader answered a few turns later without copying its text by hand. The assistant that
// receives the handle resolves it HERE, on demand: nothing is expanded at send time, the read costs nothing until the
// model asks for it, and the handle keeps its identity, so a later turn - or another assistant - re-reads the same
// turn. lib/turn-read.js owns the handle's grammar, the projection, the window and the caps; this module owns the
// transport and nothing else.
//
//   GET /api/turn/55c62038:88                 the turn's drawn lines, from its first line, capped
//   GET /api/turn/55c62038:88?before=5&after=5 five lines above the pinned lid, the lid, five below it
//   GET /api/turn/55c62038:88?stub=1          the two boundary lines the reply arrow quotes, and no lines array
//
// A REFUSAL IS A 404 THAT NAMES WHAT WAS LOOKED FOR, never an empty success and never a guess: a bare lid, an unknown
// turn, a line the turn does not carry and a turn whose lines are all run protocol each say so in a sentence naming the
// handle, the job and the lid. The model that reads a 404 knows the handle did not resolve; a model that read an empty
// 200 would answer from nothing.
import { turnRead, turnStubRead } from "../lib/turn-read.js";
import { refuseWrite } from "../lib/http/transport.js";

/** The prefix this module answers. Everything after it is the handle. */
export const TURN_READ_PATH = "/api/turn";

/** The handle as the path carries it. A percent escape that will not decode is refused by the grammar below, never by a
 *  throw: a 500 from a malformed URL would say nothing about what was looked for. */
function handleFromRoute(route) {
  const raw = route.slice(TURN_READ_PATH.length).replace(/^\/+/, "");
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function createTurnReadRoutes({ jobs, config = {}, sendJson, authorised } = {}) {
  if (!jobs || typeof jobs.get !== "function") throw new Error("createTurnReadRoutes needs the Jobs instance");
  if (typeof sendJson !== "function" || typeof authorised !== "function") {
    throw new Error("createTurnReadRoutes needs sendJson and authorised from the server's transport");
  }
  return async function turnReadRoutes(req, res, route, url) {
    if (route !== TURN_READ_PATH && !route.startsWith(`${TURN_READ_PATH}/`)) return false;
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "method", message: `${req.method} is not allowed on ${TURN_READ_PATH} - a turn read is a GET` });
      return true;
    }
    if (refuseWrite(req, res, config.token, authorised, sendJson)) {
      return true;
    }
    // The turn is resolved here and handed to the reader, so lib/turn-read.js stays a leaf that never imports the store.
    // A handle that names no job is answered by the reader itself, with the same sentence an unknown job gets.
    const raw = handleFromRoute(route).trim();
    const cut = raw.indexOf(":");
    const id = cut < 0 ? "" : raw.slice(0, cut).trim();
    const params = (url && url.searchParams) || new URLSearchParams();
    const stub = params.get("stub") === "1" || params.get("stub") === "true";
    const out = stub
      ? turnStubRead({ raw, job: id ? jobs.get(id) : null })
      : turnRead({
          raw,
          job: id ? jobs.get(id) : null,
          // `undefined` is "the parameter was not sent" - the difference between the whole turn and a window.
          before: params.has("before") ? params.get("before") : undefined,
          after: params.has("after") ? params.get("after") : undefined,
        });
    sendJson(res, out.ok ? 200 : out.status || 404, out.body);
    return true;
  };
}
