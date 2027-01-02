// THE READER'S PRESS THAT MINTS A SWEEP'S GRANT (queue row 1729).
//
//   GET  /api/prune/allow    the grant on disk now: whose it is, when it expires, how many paths and ledger records it
//                            names, and whether it has been spent - the line the board's sweep card draws
//   POST /api/prune/allow    mint one: { paths: [...], keys: [...], note } and nothing else is read
//
// WHY A ROUTE. `tools/worktree-prune.mjs --apply` refuses without a grant, and a grant is a document a person writes.
// A person does not hand-write JSON at a terminal to sweep 40 projects, so the press a reader makes on the board is
// the producer: the card sends the paths the dry run printed, this route turns them into the document
// (lib/prune-allow.js `mintAllow`), and the tool reads it. The tool is the only actor: this route mints, it never
// sweeps, and a mint with no paths is refused rather than read as "everything".
//
// WHAT IT WILL NOT MINT. `by` is the grantor, and the ordinary caller sends none - the page never names an actor, so
// the press is the reader's. A caller that NAMES an assistant is refused by name: an assistant may run a sweep a
// reader allowed, and may never be the reason one is allowed. That refusal is the whole gate in one sentence, and it
// is why the route is not just a file write with a nicer body.
//
// THE TOKEN. The POST carries the panel's own x-panel-token, the same one every other write on this board carries, so a
// tab that is not this panel's cannot mint. It is not a second identity check and does not claim to be: what makes the
// grant the reader's is that the press is the reader's, and the document says so.
import path from "node:path";
import { ALLOW_FILE, ALLOW_GRANTOR, mintAllow, readAllow, writeAllow } from "../lib/prune-allow.js";
import { refuseWrite } from "../lib/http/transport.js";

/** The one path this module answers, and the row the mount table in server.js matches on. */
export const PRUNE_ALLOW_PATH = "/api/prune/allow";

export function createPruneAllowRoutes({ sendJson, readBody, authorised, getConfig, stateDir, log = () => {}, now = () => new Date() } = {}) {
  if (typeof sendJson !== "function" || typeof readBody !== "function" || typeof authorised !== "function") {
    throw new Error("createPruneAllowRoutes needs sendJson, readBody and authorised from the server's transport");
  }
  if (typeof stateDir !== "function") throw new Error("createPruneAllowRoutes needs stateDir: the grant lives beside the panel's other state files");
  const ask = () => String((getConfig() || {}).token || "");

  return async function pruneAllowRoutes(req, res, route) {
    if (String(route || "") !== PRUNE_ALLOW_PATH) return false;
    const file = path.join(stateDir(), ALLOW_FILE);

    if (req.method === "GET") {
      const read = readAllow(file);
      if (!read.ok) {
        sendJson(res, 200, { ok: true, file, granted: false, why: read.error });
        return true;
      }
      const doc = read.doc;
      sendJson(res, 200, {
        ok: true,
        file,
        granted: true,
        by: doc.by || null,
        via: doc.via || null,
        at: doc.at || null,
        expiresAt: doc.expiresAt || null,
        usedAt: doc.usedAt || null,
        paths: Array.isArray(doc.paths) ? doc.paths.length : 0,
        keys: Array.isArray(doc.keys) ? doc.keys.length : 0,
      });
      return true;
    }

    if (req.method === "POST") {
      if (refuseWrite(req, res, ask(), authorised, sendJson)) {
        return true;
      }
      let body;
      try {
        body = await readBody(req);
      } catch (err) {
        sendJson(res, 400, { ok: false, error: String((err && err.message) || err) });
        return true;
      }
      const payload = body && typeof body === "object" ? body : {};
      const by = String(payload.by || payload.actor || "").trim();
      if (by && by !== ALLOW_GRANTOR) {
        sendJson(res, 403, {
          ok: false,
          by,
          error: `a grant is the reader's: "${by}" cannot mint one - an assistant may run a sweep the reader allowed and may never be the reason one is allowed`,
        });
        return true;
      }
      const minted = mintAllow({ paths: payload.paths, keys: payload.keys, note: payload.note, now: now(), via: "panel-press" });
      if (!minted.ok) {
        sendJson(res, 400, { ok: false, error: minted.why });
        return true;
      }
      try {
        const written = writeAllow(file, minted.doc);
        log(`prune-allow: the reader's grant minted at ${minted.doc.at}, ${minted.doc.paths.length} paths, ${minted.doc.keys.length} ledger records, expires ${minted.doc.expiresAt}`);
        sendJson(res, 200, {
          ok: true,
          file: written.file,
          by: minted.doc.by,
          at: minted.doc.at,
          expiresAt: minted.doc.expiresAt,
          paths: minted.doc.paths.length,
          keys: minted.doc.keys.length,
          why: minted.why,
        });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: `the grant could not be written (${String((error && error.message) || error)})` });
      }
      return true;
    }

    sendJson(res, 405, { ok: false, error: `${req.method} is not allowed on ${PRUNE_ALLOW_PATH} - use GET for the grant on disk, POST { paths, keys } to mint one` });
    return true;
  };
}
