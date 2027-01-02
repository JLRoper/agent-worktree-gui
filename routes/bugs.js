// The per-repo bug list's wire half: the counts a project header draws, one project's entries, the create, the
// update, the one-press re-check, and the fleet-wide read the global page works from.
//
//   GET  /api/bugs                      every project that has a list, with its counts, plus the roster a promotion
//                                       may file into and the vocabularies and caps the page obeys
//   GET  /api/bugs?project=<name>       one project's entries, in the store's order (severity, then age, then id)
//   GET  /api/bugs?all=1                every project's entries in one list, each carrying its own project - the
//                                       global page's read
//   POST /api/bugs                      { project, title, body, repro, severity, anchor, found_by, found_at, links }
//   POST /api/bugs/update               { project, id, status?, title?, body?, repro?, severity?, links?, anchor?,
//                                         rowId?, researchRowId?, note? } - amend, append a note, record a row
//   POST /api/bugs/recheck              { project, id } - re-read the entry's anchor against the project's working tree
//                                       and answer present, moved or gone with the check's own output as its evidence
//
// THE GUARD IS THE PANEL'S OWN. Both writes ask `authorised(req, config.token)`, the same check every other write
// route makes, so a browser on another machine without the token is refused with the same 403 sentence. The three
// reads are open, like the rest of the board's reads.
//
// THE CREATE TAKES A PROJECT THAT HAS NEVER HAD A BUG. There is no registration step and no id to know: the store
// allocates the id from the project's own file, creating the file when it is absent. `projectKnown` says whether the
// board carries the name, which is the one thing a typo cannot otherwise be seen from - the write is NOT refused for
// an unknown project, because a repo the panel does not scan can still be worth an observation.
//
// A PROMOTION IS TWO WRITES, DELIBERATELY. This route never files a queue row: the page fills the queue's own add form
// and posts it to POST /api/assistant/queue (that route owns the row, its id and its journal), then records
// `status promoted` with the row id here. So this module cannot create work by itself, which is the non-goal the reader
// named: no auto-promotion and no second queue. The one-press research action follows the same rule: the page files a
// RESEARCH row through the queue's own route, then writes the id back with `researchRowId`.
//
// THE RE-CHECK IS THE ONE THING THIS ROUTE READS FROM A WORKING TREE. It is not a second scanner: it reads the one
// file the anchor names, and when the snippet is not there it asks git for it in the project's checkout (lib/
// bug-anchor.js owns both). A project the panel does not scan has no path here, so the answer is a refusal naming
// that, never a guess.
import { BUGS_PER_PROJECT_CAP, BUG_BODY_MAX, BUG_LINKS_MAX, BUG_LINK_LABEL_MAX, BUG_LINK_URL_MAX, BUG_NOTE_MAX, BUG_NOTES_MAX, BUG_REPRO_MAX, BUG_SEVERITIES, BUG_STATUSES, BUG_TITLE_MAX, BUG_AUTHOR_ONLY_FIELDS, bugCountsOf } from "../lib/bugs.js";
import { BUG_ANCHOR_FILE_MAX, BUG_ANCHOR_SNIPPET_MAX, BUG_CHECK_STATES, recheckAnchor } from "../lib/bug-anchor.js";
import { refuseWrite } from "../lib/http/transport.js";

/** The path the reads and the create share, and the two writes that amend an entry or re-check it. */
export const BUGS_PATH = "/api/bugs";
export const BUGS_UPDATE_PATH = "/api/bugs/update";
export const BUGS_RECHECK_PATH = "/api/bugs/recheck";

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
    anchorFile: BUG_ANCHOR_FILE_MAX,
    anchorSnippet: BUG_ANCHOR_SNIPPET_MAX,
    note: BUG_NOTE_MAX,
    notes: BUG_NOTES_MAX,
  };
}

export function createBugRoutes({ bugs, assistants = null, projectKnown = null, projectPath = null, getConfig, sendJson, readBody, authorised, log = () => {} } = {}) {
  if (!bugs || typeof bugs.list !== "function" || typeof bugs.create !== "function" || typeof bugs.update !== "function" || typeof bugs.all !== "function" || typeof bugs.setCheck !== "function") {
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

  // The checkout a re-check reads: the project's own path, from the registry the board is built from. Null means this
  // panel does not scan that name, and the route says so rather than looking somewhere else.
  const pathOf = (name) => {
    if (typeof projectPath !== "function") return null;
    try {
      const found = projectPath(name);
      return found ? String(found) : null;
    } catch {
      return null;
    }
  };

  return async function bugRoutes(req, res, route, url) {
    if (route !== BUGS_PATH && route !== BUGS_UPDATE_PATH && route !== BUGS_RECHECK_PATH) return false;
    const config = getConfig() || {};
    const params = url?.searchParams || new URL(req.url || "/", "http://127.0.0.1").searchParams;

    // ---- the three reads ---------------------------------------------------------------------------------------
    if (req.method === "GET") {
      if (route !== BUGS_PATH) {
        sendJson(res, 405, { error: `GET is not allowed on ${route}: the reads are GET /api/bugs, /api/bugs?project=<name> and /api/bugs?all=1` });
        return true;
      }
      const project = String(params.get("project") || "").trim();
      const all = String(params.get("all") || "") === "1";
      const store = bugs.status();
      if (all) {
        const every = bugs.all();
        const counted = bugs.counts();
        sendJson(res, 200, {
          at: new Date().toISOString(),
          store: { dir: store.dir, found: store.found, files: store.files.length },
          projects: counted.projects,
          entries: every.entries,
          totals: bugCountsOf(every.entries),
          errors: [...every.errors, ...counted.errors],
          assistants: rosterOf(),
          severities: BUG_SEVERITIES,
          statuses: BUG_STATUSES,
          caps: bugCaps(),
          order: "severity, then age (oldest first), then id",
        });
        return true;
      }
      if (!project) {
        const counted = bugs.counts();
        sendJson(res, 200, {
          at: new Date().toISOString(),
          store: { dir: store.dir, found: store.found, files: store.files.length },
          projects: counted.projects,
          errors: counted.errors,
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

    // ---- the one-press re-check ---------------------------------------------------------------------------------
    if (route === BUGS_RECHECK_PATH) {
      const project = String(payload.project || "").trim();
      const id = Number(payload.id);
      if (!project) {
        sendJson(res, 400, { error: "project is required: POST /api/bugs/recheck {project, id}" });
        return true;
      }
      if (!Number.isInteger(id) || id <= 0) {
        sendJson(res, 400, { error: "id is required: the number POST /api/bugs answered with" });
        return true;
      }
      const read = bugs.read(project);
      if (!read.ok) {
        sendJson(res, read.status || 409, { error: read.error, project, id });
        return true;
      }
      const entry = read.bugs.find((rec) => rec.id === id);
      if (!entry) {
        sendJson(res, 404, { error: `no bug #${id} in ${project}`, project, id });
        return true;
      }
      if (!entry.anchor) {
        sendJson(res, 409, {
          error: `bug #${id} carries no anchor: a re-check needs the file and the snippet the entry was found on, which an entry filed before anchors existed has not got`,
          project,
          id,
        });
        return true;
      }
      const repo = pathOf(project);
      if (!repo) {
        sendJson(res, 409, {
          error: `${project} is not a project this panel scans, so there is no working tree to re-read - the anchor was not checked`,
          project,
          id,
        });
        return true;
      }
      const checked = await recheckAnchor({ repo, anchor: entry.anchor, project, by });
      if (!checked.ok) {
        sendJson(res, checked.status || 409, { error: checked.error, project, id, output: checked.output || null });
        log(`bugs: recheck ${project} #${id} unanswered by ${by} - ${checked.error}`);
        return true;
      }
      const where = checked.state === "moved" && checked.foundIn?.length ? checked.foundIn[0] : { file: checked.file, line: checked.line };
      const saved = bugs.setCheck(
        { project, id, state: checked.state, file: where.file, line: where.line, head: checked.head, output: checked.output },
        { by },
      );
      if (!saved.ok) {
        sendJson(res, saved.status || 400, { error: saved.error, project, id });
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        project,
        id,
        state: checked.state,
        output: checked.output,
        check: saved.bug.check,
        bug: saved.bug,
        changed: Boolean(saved.changed),
        statusMoved: Boolean(saved.statusMoved),
        counts: saved.counts,
        file: saved.file,
        by,
        note: `${project}: bug #${id} rechecked - ${checked.state}${saved.statusMoved ? `, now ${saved.bug.status}` : ""} (${saved.counts.open} open of ${saved.counts.total})`,
      });
      log(`bugs: POST recheck ${project} #${id} -> ${checked.state} by ${by}`);
      return true;
    }

    const project = String(payload.project || "").trim();
    const out = bugs.update(payload, { by });
    if (!out.ok) {
      sendJson(res, out.status || 400, { error: out.error, project: project || null, id: payload.id ?? null });
      return true;
    }
    const researched = String(payload.researchRowId ?? "").trim();
    sendJson(res, 200, {
      ok: true,
      bug: out.bug,
      changed: Boolean(out.changed),
      counts: out.counts,
      file: out.file,
      by: out.by,
      note: out.changed
        ? researched
          ? `${project}: bug #${out.bug.id} now names research row ${out.bug.research?.rowId ?? researched}${out.bug.research?.rowAssistant ? ` in ${out.bug.research.rowAssistant}` : ""} - ${out.counts.open} open of ${out.counts.total}`
          : `${project}: bug #${out.bug.id} is ${out.bug.status}${out.bug.rowId ? ` (row ${out.bug.rowId})` : ""}${out.bug.notes?.length ? `, ${out.bug.notes.length} note${out.bug.notes.length === 1 ? "" : "s"}` : ""} - ${out.counts.open} open of ${out.counts.total}`
        : `${project}: bug #${out.bug.id} already reads that way`,
    });
    log(`bugs: POST update ${project} #${out.bug.id} -> ${out.bug.status} by ${by}`);
    return true;
  };
}
