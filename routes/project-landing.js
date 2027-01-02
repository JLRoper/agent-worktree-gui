// A project's LANDING POLICY: the read the header's chip and the bar draw, and the one save that writes it.
//
//   GET  /api/project-landing                    every project's resolved mode and where it came from
//   GET  /api/project-landing?project=<name>     one project's block, its resolved mode and the vocabulary
//   POST /api/project-landing                    { project, landing: "self-merge" | { mode } | "" }
//
// WHY A ROUTE AND NOT ONLY THE SNAPSHOT. The snapshot already carries the resolved mode on each project record,
// because lib/projects.js normalises the config entry and stamps the walk's answer (that is what the chip draws
// without a round trip). This route is the other half: the WRITE, a read-modify-write of one project's entry in the
// reader's own config.json, and the READ that answers the two modes and their sentences so the bar offers the same
// words lib/branch-policy.js composes with.
//
// THE SAVE REPLACES THE PROJECT'S OWN VALUE, and an empty one is a real answer: it clears the key, so the remote
// repository's default decides again. That is why the writer is `setProjectLanding` in the composition root - it
// owns the atomic config writer - and this module owns the status codes and the wire shape.
import { DEFAULT_LANDING_MODE, LANDING_MODES, LANDING_MODE_INFO, LANDING_REPO_DEFAULTS, landingChipLabel, resolveLanding, validateLanding } from "../lib/landing-policy.js";
import { refuseWrite } from "../lib/http/transport.js";

/** The one path this prefix answers, and the row the mount table in server.js matches on. */
export const LANDING_PATH = "/api/project-landing";

/** The words for the bar's select: the ids and labels come from the one constants table, never a page copy. */
export const LANDING_MODE_LABELS = Object.fromEntries(LANDING_MODES.map((id) => [id, LANDING_MODE_INFO[id].label]));

/** The shape every answer carries: the two modes, their labels and sentences, and the shipped repo table. */
export function landingBase() {
  return {
    modes: LANDING_MODES.slice(),
    modeLabels: { ...LANDING_MODE_LABELS },
    modeSentences: Object.fromEntries(LANDING_MODES.map((id) => [id, LANDING_MODE_INFO[id].sentence])),
    defaultMode: DEFAULT_LANDING_MODE,
    repoDefaults: { ...LANDING_REPO_DEFAULTS },
  };
}

/** The read's answer for one project (or for every project when `project` is null). */
export function landingOut(registry, gate, project = null) {
  const projects = registry?.projects || [];
  const base = landingBase();
  if (!project) {
    return {
      ...base,
      projects: Object.fromEntries(
        projects.map((p) => {
          const r = resolveLanding({ project: p, gate });
          return [p.name, { mode: r.mode, source: r.source, repo: r.repo }];
        }),
      ),
    };
  }
  const found = projects.find((p) => p.name === project) || null;
  if (!found) return { ...base, project, landing: null, error: `unknown project: ${project} - the landing policy belongs to a project on this board` };
  const resolved = resolveLanding({ project: found, gate });
  return {
    ...base,
    project,
    landing: resolved.source === "project" ? { mode: resolved.mode } : null,
    mode: resolved.mode,
    source: resolved.source,
    repo: resolved.repo,
    repoLabel: resolved.repoLabel,
    repoDefault: resolved.repoDefault === true,
    label: landingChipLabel(resolved.mode),
  };
}

export function createProjectLandingRoutes({ getConfig, registry, setProjectLanding, sendJson, readBody, authorised } = {}) {
  // Every seam is named on the way in: a missing one is a boot-time error rather than a 500 on the first press, and
  // the message names the half the composition root forgot.
  if (typeof getConfig !== "function") throw new Error("createProjectLandingRoutes needs getConfig from the composition root");
  if (!registry) throw new Error("createProjectLandingRoutes needs registry from the composition root");
  if (typeof setProjectLanding !== "function") throw new Error("createProjectLandingRoutes needs setProjectLanding from the composition root");
  if (typeof sendJson !== "function" || typeof readBody !== "function" || typeof authorised !== "function") {
    throw new Error("createProjectLandingRoutes needs sendJson, readBody and authorised from the server's transport");
  }

  return async function projectLandingRoutes(req, res, route, url) {
    if (route !== LANDING_PATH) return false;
    // The live config, asked for per request: POST /api/reload replaces the object, and the token lives on it.
    const config = getConfig() || {};
    const params = url?.searchParams || new URL(req.url || "/", "http://127.0.0.1").searchParams;

    if (req.method === "GET") {
      const project = String(params.get("project") || "").trim();
      const out = landingOut(registry, config, project || null);
      // A named project the board does not carry is a 404, not an empty block: "this project states no mode" and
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
        sendJson(res, 400, { ...landingBase(), error: "project is required" });
        return true;
      }
      if (payload.landing === undefined) {
        // A save that names no value is a refusal, not a clear: clearing is `""`, which the reader has to mean.
        sendJson(res, 400, { ...landingBase(), project, error: `landing is required - send one of ${LANDING_MODES.join(", ")}, or "" to clear the project's own value` });
        return true;
      }
      const checked = validateLanding(payload.landing);
      if (checked.error) {
        const found = (registry.projects || []).find((p) => p.name === project) || null;
        const held = found ? resolveLanding({ project: found, gate: config }) : null;
        sendJson(res, 400, { ...landingBase(), project, error: checked.error, mode: held ? held.mode : null });
        return true;
      }
      const saved = await setProjectLanding(project, checked.mode);
      if (saved.error) {
        const found = (registry.projects || []).find((p) => p.name === project) || null;
        const held = found ? resolveLanding({ project: found, gate: config }) : null;
        sendJson(res, saved.status || 400, { ...landingBase(), project, error: saved.error, mode: held ? held.mode : null });
        return true;
      }
      sendJson(res, 200, {
        ...landingBase(),
        project,
        landing: saved.landing || null,
        mode: saved.mode,
        source: saved.source,
        label: landingChipLabel(saved.mode),
      });
      return true;
    }

    sendJson(res, 405, { ...landingBase(), error: `${req.method} is not allowed on ${LANDING_PATH}` });
    return true;
  };
}
