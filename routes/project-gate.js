// A project's own gate: the read the header's chip and the bar draw, and the one save that replaces the three fields.
//
//   GET  /api/project-gate                     every project's block, and the policy words
//   GET  /api/project-gate?project=<name>      one project's block, its detected candidates, and the caps
//   POST /api/project-gate                     { project, gate: { fast, verify, full, fullPolicy } }
//
// WHY A ROUTE AND NOT ONLY THE SNAPSHOT. The snapshot already carries `gate` on each project record, because
// lib/projects.js normalizes the config entry discovery merged (that is what the chip draws without a round trip).
// This route is the other half: the WRITE, which is a read-modify-write of one project's entry in the reader's own
// config.json, and a READ that answers the candidates the editor offers. The candidates are detected from the
// checkout's build file on every read rather than stored on the record: a script added to package.json must show up
// the next time the editor opens, without a discovery pass or a restart.
//
// THE THREE FIELDS ARE REPLACED AS ONE BLOCK. `fast`, `verify`, `full` and `fullPolicy` are one answer about one
// project, and a patch protocol would let a stale tab write a half-block. The writer is `setProjectGate` in the
// composition root, because it owns the atomic config writer; this module owns the status codes and the wire shape.
import {
  GATE_DEFAULT_FULL_POLICY,
  GATE_FULL_POLICIES,
  GATE_FULL_POLICY_INFO,
  GATE_MAX_CHARS,
  GATE_VERIFY_MAX,
  gateChipLabel,
  gateFrom,
  validateGate,
} from "../lib/project-gate.js";
import { refuseWrite } from "../lib/http/transport.js";

/** The one path this prefix answers, and the row the mount table in server.js matches on. */
export const GATE_PATH = "/api/project-gate";

/** The words for the policy select: the ids and labels come from the one constants table, never a page copy. */
export const GATE_POLICY_LABELS = Object.fromEntries(GATE_FULL_POLICIES.map((id) => [id, GATE_FULL_POLICY_INFO[id].label]));

/** The shape every answer carries: the caps, and the decoded policies. */
export function gateBase() {
  return {
    maxChars: GATE_MAX_CHARS,
    verifyMax: GATE_VERIFY_MAX,
    policies: GATE_FULL_POLICIES.slice(),
    policyLabels: { ...GATE_POLICY_LABELS },
    defaultPolicy: GATE_DEFAULT_FULL_POLICY,
  };
}

/** The read's answer for one project (or for every project when `project` is null). */
export async function gateOut(registry, project = null, detect = null) {
  const projects = registry?.projects || [];
  const base = gateBase();
  if (!project) {
    return { ...base, projects: Object.fromEntries(projects.map((p) => [p.name, gateFrom(p)])) };
  }
  const found = projects.find((p) => p.name === project) || null;
  if (!found) return { ...base, project, gate: null, error: `unknown project: ${project} - the gate belongs to a project on this board` };
  const gate = gateFrom(found);
  const detection = typeof detect === "function" ? await detect(found.path) : null;
  return { ...base, project, gate, gateLabel: gateChipLabel(found), detection };
}

export function createProjectGateRoutes({ getConfig, registry, setProjectGate, sendJson, readBody, authorised, detectGate } = {}) {
  // Every seam is named on the way in: a missing one is a boot-time error rather than a 500 on the first press, and
  // the message names the half the composition root forgot.
  if (typeof getConfig !== "function") throw new Error("createProjectGateRoutes needs getConfig from the composition root");
  if (!registry) throw new Error("createProjectGateRoutes needs registry from the composition root");
  if (typeof setProjectGate !== "function") throw new Error("createProjectGateRoutes needs setProjectGate from the composition root");
  if (typeof sendJson !== "function" || typeof readBody !== "function" || typeof authorised !== "function") {
    throw new Error("createProjectGateRoutes needs sendJson, readBody and authorised from the server's transport");
  }
  if (typeof detectGate !== "function") throw new Error("createProjectGateRoutes needs detectGate from lib/project-gate.js");

  return async function projectGateRoutes(req, res, route, url) {
    if (route !== GATE_PATH) return false;
    // The live config, asked for per request: POST /api/reload replaces the object, and the token lives on it.
    const config = getConfig() || {};
    const params = url?.searchParams || new URL(req.url || "/", "http://127.0.0.1").searchParams;

    if (req.method === "GET") {
      const project = String(params.get("project") || "").trim();
      const out = await gateOut(registry, project || null, detectGate);
      // A named project the board does not carry is a 404, not an empty block: "this project records no gate" and
      // "there is no such project" are different answers, and a caller that saves against the second has a typo.
      sendJson(res, out.error ? 404 : 200, out);
      return true;
    }

    if (req.method === "POST") {
      if (refuseWrite(req, res, config.token, authorised, sendJson)) {
        return true;
      }
      let body;
      try {
        body = await readBody(req);
      } catch (err) {
        sendJson(res, 400, { error: String((err && err.message) || err) });
        return true;
      }
      const payload = body && typeof body === "object" ? body : {};
      const project = String(payload.project || "").trim();
      if (!project) {
        sendJson(res, 400, { ...gateBase(), error: "project is required" });
        return true;
      }
      if (payload.gate === undefined) {
        sendJson(res, 400, { ...gateBase(), project, error: "gate is required - send fast, verify, full and fullPolicy" });
        return true;
      }
      const checked = validateGate(payload.gate);
      if (checked.error) {
        const found = (registry.projects || []).find((p) => p.name === project) || null;
        sendJson(res, 400, { ...gateBase(), project, error: checked.error, gate: found ? gateFrom(found) : null });
        return true;
      }
      const saved = await setProjectGate(project, checked.gate);
      if (saved.error) {
        const found = (registry.projects || []).find((p) => p.name === project) || null;
        sendJson(res, saved.status || 400, { ...gateBase(), project, error: saved.error, gate: found ? gateFrom(found) : null });
        return true;
      }
      sendJson(res, 200, { ...gateBase(), project, gate: saved.gate, gateLabel: gateChipLabel({ name: project, gate: saved.gate }) });
      return true;
    }

    sendJson(res, 405, { ...gateBase(), error: `${req.method} is not allowed on ${GATE_PATH}` });
    return true;
  };
}
