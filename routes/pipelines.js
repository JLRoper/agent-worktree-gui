// The pipelines prefix: the PDL bundle a TASK is carried through, lifted out of server.js's if-chain.
//
// This was two blocks - the ladder catalogue read and the one save that replaced it. The tree's rung was removed, so
// a tree carries no pipeline and the catalogue it was edited into is gone. What remains is the ONE list this panel
// still holds: the PDL documents in `config.pipelineBundleFile`, read through lib/pipeline-source.js, the same answer
// the queue's assignment control offers. The Pipeline tab draws it and the flow dialog opens one document.
//
//   GET  /api/pipelines   { pdl } - the bundle's pipelines, their stages, gates and handoffs, or the loader's own
//                         refusal in `pdl.code` / `pdl.reason`. READ-ONLY, not token-gated.
//
// The seam is the config and the transport: `config` names the bundle file and `sendJson` writes the wire bytes, so a
// test can drive this route with a recorder. Every path is an exact compare - a method this file does not answer
// falls through (`return false`) to the rest of server.js's chain, which is where the unmatched method answered
// before the cut.
//
// No dash of any kind is used in this file's prose.

import { pipelineSourceCatalogue } from "../lib/pipeline-source.js";

/** The prefix the block below sits under, and the row the mount table in server.js matches on. */
export const PIPELINES_PATH = "/api/pipelines";

export function createPipelinesRoutes({ config = {}, sendJson } = {}) {
  if (typeof sendJson !== "function") throw new Error("createPipelinesRoutes needs sendJson from the server's transport");

  return async function pipelinesRoutes(req, res, route) {
    // The whole answer: the PDL bundle a task is put on, with its stages, gates and handoffs, and the loader's own
    // sentence when the file cannot be read. No definition, kind or save is left to serve: the ladder is gone.
    if (route === "/api/pipelines" && req.method === "GET") {
      sendJson(res, 200, { pdl: pipelineSourceCatalogue(config) });
      return true;
    }

    return false;
  };
}
