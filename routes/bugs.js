// The per-repo bug list's wire half: the counts a project header draws, one project's entries, the create, and the
// update.
//
//   GET  /api/bugs                      every project that has a list, with its counts, plus the roster a promotion
//                                       may file into and the vocabularies and caps the page obeys
//   GET  /api/bugs?project=<name>       one project's entries, in the store's order (severity, then age, then id)
//   POST /api/bugs                      { project, title, body, repro, severity, found_by, found_at, links } - create
//   POST /api/bugs/update               { project, id, status?, title?, body?, repro?, severity?, links?, rowId? } - amend
//
// THE GUARD IS THE PANEL'S OWN. Both writes ask `authorised(req, config.token)`, the same check every other write
// route makes, so a browser on another machine without the token is refused with the same 403 sentence. The two reads
// are open, like the rest of the board's reads.
//
// THE CREATE TAKES A PROJECT THAT HAS NEVER HAD A BUG. There is no registration step and no id to know: the store
// allocates the id from the project's own file, creating the file when it is absent. `projectKnown` says whether the
// board carries the name, which is the one thing a typo cannot otherwise be seen from - the write is NOT refused for
// an unknown project, because a repo the panel does not scan can still be worth an observation.
//
// A PROMOTION IS TWO WRITES, DELIBERATELY. This route never files a queue row: the page fills the queue's own add form
// and posts it to POST /api/assistant/queue (that route owns the row, its id and its journal), then records
// `status promoted` with the row id here. So this module cannot create work by itself, which is the non-goal the reader
// named: no auto-promotion and no second queue.
import { BUGS_PER_PROJECT_CAP, BUG_BODY_MAX, BUG_LINKS_MAX, BUG_LINK_LABEL_MAX, BUG_LINK_URL_MAX, BUG_REPRO_MAX, BUG_SEVERITIES, BUG_STATUSES, BUG_TITLE_MAX } from "../lib/bugs.js";

/** The path the reads and the create share, and the one write that amends an entry. */
export const BUGS_PATH = "/api/bugs";
export const BUGS_UPDATE_PATH = "/api/bugs/update";

/** The caps and vocabularies, sent with every read so the page's markup and this route's 400 are the same numbers. */
export function bugCaps() {
  return {
    title: BUG_TITLE_MAX,
    body: BUG_BODY_MAX,
    repro: BUG_REPRO_MAX,
    linkLabel: BUG_LINK_LABEL_MAX,
    linkUrl: BUG_LINK_URL_MAX,
    links: BUG_LINKS_MAX,
    perProject: BUGS_PER_PROJECT_CAP,
  };
}

export function createBugRoutes({ bugs, assistants = null, projectKnown = null, getConfig, sendJson, readBody, authorised, log = () => {} } = {}) {
  if (!bugs || typeof bugs.list !== "function" || typeof bugs.create !== "function" || typeof bugs.update !== "function") {
    throw new Error("createBugRoutes needs the Bugs store");
  }
  if (typeof getConfig !== "function") throw new Error("createBugRoutes needs getConfig from the composition root");
  if (typeof sendJson !== "function" || typeof readBody !== "function" || typeof authorised !== "function") {
    throw new Error("createBugRoutes needs sendJson, readBody and authorised from the server's transport");
  }

  // The roster a promotion may file into: a task id is per assistant, so the page has to name which queue it means.
  const rosterOf = () => {
    let list = [];
    try {
      list = typeof assistants === "function" ? assistants() || [] : [];
    } catch {
      list = [];
    }
    return list
      .filter((rec) => rec && String(rec.id || "").trim())
      .map((rec) => ({ id: String(rec.id), name: String(rec.name || rec.id) }));
  };

  const knownOf = (name) => {
    if (typeof projectKnown !== "function") return null;
    try {
      return Boolean(projectKnown(name));
    } catch {
      return null;
    }
  };

  return async function bugRoutes(req, res, route, url) {
    if (route !== BUGS_PATH && route !== BUGS_UPDATE_PATH) return false;
    const config = getConfig() || {};
    const params = url?.searchParams || new URL(req.url || "/", "http://127.0.0.1").searchParams;

    // ---- the two reads -----------------------------------------------------------------------------------------
    if (req.method === "GET") {
      if (route === BUGS_UPDATE_PATH) {
        sendJson(res, 405, { error: "GET is not allowed on /api/bugs/update: the read is GET /api/bugs?project=<name>" });
        return true;
      }
      const project = String(params.get("project") || "").trim();
      const store = bugs.status();
      if (!project) {
        const all = bugs.counts();
        sendJson(res, 200, {
          at: new Date().toISOString(),
          store: { dir: store.dir, found: store.found, files: store.files.length },
          projects: all.projects,
          errors: all.errors,
          assistants: rosterOf(),
          severities: BUG_SEVERITIES,
          statuses: BUG_STATUSES,
          caps: bugCaps(),
        });
        return true;
      }
      const read = bugs.list(project);
      if (!read.ok) {
        sendJson(res, read.status || 409, { error: read.error, project, store: { dir: store.dir, found: store.found } });
        return true;
      }
      sendJson(res, 200, {
        at: new Date().toISOString(),
        project: read.project,
        file: read.file,
        found: read.found,
        projectKnown: knownOf(project),
        bugs: read.bugs,
        counts: read.counts,
        assistants: rosterOf(),
        severities: BUG_SEVERITIES,
        statuses: BUG_STATUSES,
        caps: bugCaps(),
        order: "severity, then age (oldest first), then id",
      });
      return true;
    }

    // ---- the two writes ----------------------------------------------------------------------------------------
    if (req.method !== "POST") {
      sendJson(res, 405, { error: `${req.method} is not allowed on ${route}` });
      return true;
    }
    if (!authorised(req, config.token)) {
      sendJson(res, 403, { error: "bad or missing x-panel-token" });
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
    const by = String(payload.by || payload.actor || "").trim() || "reader";

    if (route === BUGS_PATH) {
      const project = String(payload.project || "").trim();
      const out = bugs.create(payload, { by });
      if (!out.ok) {
        sendJson(res, out.status || 400, { error: out.error, project: project || null });
        return true;
      }
      sendJson(res, out.status || 201, {
        ok: true,
        bug: out.bug,
        counts: out.counts,
        file: out.file,
        projectKnown: knownOf(project),
        by: out.by,
        note: `${project}: bug #${out.bug.id} filed - ${out.counts.open} open of ${out.counts.total}`,
      });
      log(`bugs: POST create ${project} #${out.bug.id} by ${out.by}`);
      return true;
    }

    const project = String(payload.project || "").trim();
    const out = bugs.update(payload, { by });
    if (!out.ok) {
      sendJson(res, out.status || 400, { error: out.error, project: project || null, id: payload.id ?? null });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      bug: out.bug,
      changed: Boolean(out.changed),
      counts: out.counts,
      file: out.file,
      by: out.by,
      note: out.changed
        ? `${project}: bug #${out.bug.id} is ${out.bug.status}${out.bug.rowId ? ` (row ${out.bug.rowId})` : ""} - ${out.counts.open} open of ${out.counts.total}`
        : `${project}: bug #${out.bug.id} already reads that way`,
    });
    log(`bugs: POST update ${project} #${out.bug.id} -> ${out.bug.status} by ${by}`);
    return true;
  };
}
