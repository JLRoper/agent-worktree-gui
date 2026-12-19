// BUGS: the per-repo bug list. An inbox of observations, not work.
//
// WHY IT EXISTS. Every audit finding used to become a queue row, which only works where the panel may merge its own PRs.
// For every other project a row per finding is noise, so the findings need somewhere to live that is not the queue. This
// store is that place: any agent writes a bug with its repro, and promoting one to a queue row stays a deliberate act.
//
// THE FILES. One file per project under the panel's state directory - `<stateDir>/bugs/<project>.json` - never inside
// the repository it describes. A project that has never had a bug simply has no file, and the first write creates it.
// Each file is `{version, project, seq, bugs: [...], updatedAt}`; `seq` hands out the ids, so a caller never has to know
// one and a create cannot collide with a page that has a stale list.
//
// THE RECORD, and why each field is here:
//
//   id          a number, unique inside this project's file. The status control and the promote action name it.
//   project     the project's own name, repeated in the file: it is what the filename cannot be trusted to say after a
//               hand edit, and it is how a counts read tells two files apart.
//   title       one line: the symptom, and the file it happens in.
//   body        the observation, in the finder's words. Paragraphs are kept.
//   repro       how to reproduce it, VERBATIM. Steps with their commands, not a summary of them.
//   severity    blocker | bug | clunky | idea. The list is ordered severity first, age second.
//   status      open | fixed | wontfix | promoted. Only `open` counts toward the header's open count.
//   found_by    {assistant, row, thread, jobId}: who found it and under which row, when the finder knew.
//   found_at    {at, commit, build}: when, on which commit, on which build. All three best effort and all three kept:
//               "reproduces on the build the reader is looking at" is the difference between a bug and a guess.
//   links       [{label, url} | {label, path}]: a report page, a capture, a log. A url must be http(s); a path is a
//               string the panel only draws, never fetches.
//   rowId       the queue row a promoted entry became, plus rowAssistant (a task id is per assistant, so the pair is
//               the reference) and promotedAt. Absent on everything not promoted.
//   createdAt   the age the order and the row's "found 3d ago" line count from.
//   updatedAt   the last write, whichever field it touched.
//
// THE ORDER IS THE STORE'S. `bugOrder` sorts severity rank first, then age (oldest first), then id: a blocker found ten
// minutes ago still sits above a clunky thing found last week, and among equals the oldest is the one that has been
// waiting longest. The route and the page both call this one function, so a list cannot read two ways.
//
// THE CAP DROPS THE OLDEST SETTLED RECORD, NEVER AN OPEN ONE. `BUGS_PER_PROJECT_CAP` bounds one file; a file over it
// loses its oldest fixed/wontfix/promoted records first. An open or promoted row is a fact somebody still needs, so it
// is kept however long the list grows.
//
// THE STORE IS REFUSED, NOT REPAIRED. A file that exists and cannot be parsed is reported and every write to that
// project is refused with the same sentence; the bytes are left exactly as they were. Starting from `{}` would delete
// every bug the reader had the first time an agent wrote one.
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export const BUGS_VERSION = 1;
/** The four severities, in the order the list sorts them. */
export const BUG_SEVERITIES = ["blocker", "bug", "clunky", "idea"];
/** The four states an entry can hold. Only `open` is counted on a project's header. */
export const BUG_STATUSES = ["open", "fixed", "wontfix", "promoted"];
/** The one state an open count counts. */
export const BUG_OPEN_STATUS = "open";
/** Severity to its sort rank: lower sorts first. */
export const BUG_SEVERITY_RANK = { blocker: 0, bug: 1, clunky: 2, idea: 3 };
/** What a create takes when the caller names no severity. A finding with no severity is a bug, not an idea. */
export const BUG_DEFAULT_SEVERITY = "bug";
export const BUG_TITLE_MAX = 200;
export const BUG_BODY_MAX = 6000;
export const BUG_REPRO_MAX = 6000;
export const BUG_LINK_LABEL_MAX = 120;
export const BUG_LINK_URL_MAX = 800;
export const BUG_LINKS_MAX = 12;
export const BUG_PROJECT_MAX = 120;
export const BUGS_PER_PROJECT_CAP = 500;
/** The settled states the cap may drop, oldest first. An open or promoted row is never dropped by it. */
export const BUG_SETTLED_STATUSES = ["fixed", "wontfix"];

const nowIso = (now = Date.now()) => new Date(now).toISOString();
const oneLine = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) : t;
};
// A body and a repro keep their lines and their indentation: a step list is the value of the field.
const cleanBlock = (s, n) => {
  const t = String(s ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "").replace(/[ \t]+$/gm, "").trim();
  return t.length > n ? t.slice(0, n) : t;
};
const isoOrNull = (v) => {
  const t = String(v ?? "").trim();
  if (!t) return null;
  const at = Date.parse(t);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
};

/**
 * The filename a project's list lives in. A name is reduced to the characters a file may carry; the project's own
 * spelling is stored INSIDE the file, so a slug is a location and never an identity.
 */
export function bugSlug(project) {
  const raw = String(project ?? "").trim();
  const slug = raw
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[._-]+|[._-]+$/g, "")
    .slice(0, 80);
  return slug || "project";
}

/** Whether a severity is one the vocabulary knows. The route refuses the others by name. */
export const isBugSeverity = (value) => BUG_SEVERITIES.includes(String(value ?? "").trim().toLowerCase());
/** Whether a status is one the vocabulary knows. */
export const isBugStatus = (value) => BUG_STATUSES.includes(String(value ?? "").trim().toLowerCase());

/**
 * The order: severity rank, then age (oldest first), then id. One function for the route and the page, so a list
 * cannot read two ways. A record with an unknown severity sorts after the known ones rather than above a blocker.
 */
export function bugOrder(list) {
  return (Array.isArray(list) ? list.slice() : []).sort((a, b) => {
    const ra = Object.prototype.hasOwnProperty.call(BUG_SEVERITY_RANK, a?.severity) ? BUG_SEVERITY_RANK[a.severity] : 9;
    const rb = Object.prototype.hasOwnProperty.call(BUG_SEVERITY_RANK, b?.severity) ? BUG_SEVERITY_RANK[b.severity] : 9;
    if (ra !== rb) return ra - rb;
    const ta = Date.parse(String(a?.createdAt ?? "")) || 0;
    const tb = Date.parse(String(b?.createdAt ?? "")) || 0;
    if (ta !== tb) return ta - tb;
    return Number(a?.id ?? 0) - Number(b?.id ?? 0);
  });
}

/** One stored link: a label with either an http(s) url or a path. Anything else is dropped, never repaired. */
function pickLink(raw) {
  if (typeof raw === "string") {
    const url = raw.trim();
    if (/^https?:\/\//i.test(url)) return { label: "", url: url.slice(0, BUG_LINK_URL_MAX), path: null };
    if (url) return { label: "", url: null, path: url.slice(0, BUG_LINK_URL_MAX) };
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const label = oneLine(raw.label ?? raw.title ?? raw.name, BUG_LINK_LABEL_MAX);
  const url = String(raw.url ?? "").trim();
  const file = String(raw.path ?? "").trim();
  if (url && /^https?:\/\//i.test(url)) return { label, url: url.slice(0, BUG_LINK_URL_MAX), path: null };
  if (file) return { label, url: null, path: file.slice(0, BUG_LINK_URL_MAX) };
  return null;
}

function pickLinks(raw) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    const link = pickLink(item);
    if (!link) continue;
    const key = `${link.url || ""}|${link.path || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(link);
    if (out.length >= BUG_LINKS_MAX) break;
  }
  return out;
}

/** `found_by`: who found it, under which row. Every field is optional, and an id is a string so a stray number is safe. */
function pickFoundBy(raw) {
  if (raw == null) return { assistant: null, row: null, thread: null, jobId: null };
  if (typeof raw === "string") return { assistant: oneLine(raw, 80) || null, row: null, thread: null, jobId: null };
  if (typeof raw !== "object") return { assistant: null, row: null, thread: null, jobId: null };
  const str = (v, n = 120) => {
    const t = String(v ?? "").trim();
    return t ? t.slice(0, n) : null;
  };
  return {
    assistant: str(raw.assistant ?? raw.by, 80),
    row: str(raw.row ?? raw.task, 40),
    thread: str(raw.thread, 160),
    jobId: str(raw.jobId ?? raw.job, 120),
  };
}

/** `found_at`: when, on which commit, on which build. A missing time reads the create's own clock. */
function pickFoundAt(raw, fallbackAt) {
  if (raw == null) return { at: fallbackAt, commit: null, build: null };
  if (typeof raw === "string") return { at: isoOrNull(raw) || fallbackAt, commit: null, build: null };
  if (typeof raw !== "object") return { at: fallbackAt, commit: null, build: null };
  const str = (v, n = 120) => {
    const t = String(v ?? "").trim();
    return t ? t.slice(0, n) : null;
  };
  return { at: isoOrNull(raw.at) || fallbackAt, commit: str(raw.commit, 80), build: str(raw.build, 120) };
}

/**
 * One stored record, read through the rules every write applies. A record with no id, no title or a severity nobody
 * knows is DROPPED from a read: the route would refuse that input, so a hand-edited file cannot smuggle it back in. A
 * status nobody knows reads `open`, because an unreadable state must not hide a finding.
 */
function pickRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = Number(raw.id);
  const title = oneLine(raw.title, BUG_TITLE_MAX);
  if (!Number.isInteger(id) || id <= 0 || !title) return null;
  const severity = String(raw.severity ?? "").trim().toLowerCase();
  const status = String(raw.status ?? "").trim().toLowerCase();
  const createdAt = isoOrNull(raw.createdAt) || nowIso(0);
  return {
    id,
    project: oneLine(raw.project, BUG_PROJECT_MAX),
    title,
    body: cleanBlock(raw.body, BUG_BODY_MAX),
    repro: cleanBlock(raw.repro, BUG_REPRO_MAX),
    severity: isBugSeverity(severity) ? severity : BUG_DEFAULT_SEVERITY,
    status: isBugStatus(status) ? status : BUG_OPEN_STATUS,
    found_by: pickFoundBy(raw.found_by),
    found_at: pickFoundAt(raw.found_at, createdAt),
    links: pickLinks(raw.links),
    rowId: raw.rowId == null || String(raw.rowId).trim() === "" ? null : String(raw.rowId).trim().slice(0, 40),
    rowAssistant: raw.rowAssistant ? String(raw.rowAssistant).trim().slice(0, 80) : null,
    promotedAt: isoOrNull(raw.promotedAt),
    createdAt,
    updatedAt: isoOrNull(raw.updatedAt) || createdAt,
  };
}

/** The file over its cap: drop the oldest settled records until it fits, and never an open or promoted one. */
function capRecords(list) {
  if (list.length <= BUGS_PER_PROJECT_CAP) return list;
  const settled = list
    .filter((rec) => BUG_SETTLED_STATUSES.includes(rec.status))
    .sort((a, b) => (Date.parse(a.updatedAt) || 0) - (Date.parse(b.updatedAt) || 0));
  const drop = new Set();
  for (const rec of settled) {
    if (list.length - drop.size <= BUGS_PER_PROJECT_CAP) break;
    drop.add(rec.id);
  }
  return list.filter((rec) => !drop.has(rec.id));
}

/** The counts one project's records answer with. `open` is the number the header draws. */
export function bugCountsOf(list) {
  const out = { total: 0, open: 0, fixed: 0, wontfix: 0, promoted: 0 };
  for (const rec of Array.isArray(list) ? list : []) {
    out.total += 1;
    if (rec.status === BUG_OPEN_STATUS) out.open += 1;
    else if (rec.status === "fixed") out.fixed += 1;
    else if (rec.status === "wontfix") out.wontfix += 1;
    else if (rec.status === "promoted") out.promoted += 1;
  }
  return out;
}

/**
 * The store. `dir` is `<stateDir>/bugs`; one file per project inside it. One Node process writes it, so the store is
 * its own lock, and every write goes through a temp file + rename so a reader never sees half a list.
 */
export class Bugs {
  constructor({ dir, log = () => {} } = {}) {
    if (!dir) throw new Error("Bugs needs the directory its per-project files live in");
    this.dir = String(dir);
    this.log = log;
    // The last refusal, by project, so a pane can draw the sentence and the next write does not have to re-read.
    this.refusals = new Map();
  }

  fileFor(project) {
    return path.join(this.dir, `${bugSlug(project)}.json`);
  }

  /** The store's own state, for a read that must say where the list lives. */
  status() {
    return { dir: this.dir, found: existsSync(this.dir), files: this.files() };
  }

  /** Every file the store holds, by absolute path. A directory that cannot be read answers an empty list. */
  files() {
    try {
      return readdirSync(this.dir)
        .filter((name) => name.toLowerCase().endsWith(".json"))
        .map((name) => path.join(this.dir, name));
    } catch {
      return [];
    }
  }

  /**
   * One project's file, read. An absent file is an empty list with `found: false`, which is a legal answer. A file that
   * exists and cannot be parsed is `error` with the bytes left alone; the caller decides whether that is a 409 or a
   * sentence on a list that is otherwise empty.
   */
  read(project) {
    const name = String(project ?? "").trim();
    if (!name) return { ok: false, status: 400, error: "project is required: the bug list is one project's" };
    if (!this.dir || !existsSync(this.dir)) return { ok: true, project: name, file: this.fileFor(name), found: false, seq: 0, bugs: [] };
    const file = this.fileFor(name);
    if (!existsSync(file)) return { ok: true, project: name, file, found: false, seq: 0, bugs: [] };
    let doc;
    try {
      doc = JSON.parse(readFileSync(file, "utf8"));
    } catch (err) {
      const said = `the bug list for ${name} cannot be read: ${String((err && err.message) || err)} - the file is left untouched and no write will overwrite it`;
      this.refusals.set(name, said);
      return { ok: false, status: 409, error: said, project: name, file };
    }
    // A file whose `project` names ANOTHER project is a slug collision, not this project's list.
    const stored = String(doc?.project ?? "").trim();
    if (stored && stored.toLowerCase() !== name.toLowerCase()) {
      const said = `${file} belongs to ${stored}, not ${name} - two project names reduce to one filename, so nothing was read or written`;
      this.refusals.set(name, said);
      return { ok: false, status: 409, error: said, project: name, file };
    }
    this.refusals.delete(name);
    const seq = Number(doc?.seq);
    const bugs = (Array.isArray(doc?.bugs) ? doc.bugs : []).map((raw) => pickRecord({ ...raw, project: name })).filter(Boolean);
    return {
      ok: true,
      project: name,
      file,
      found: true,
      seq: Number.isInteger(seq) && seq >= 0 ? seq : bugs.reduce((n, rec) => Math.max(n, rec.id), 0),
      bugs,
    };
  }

  /** The write every mutation goes through: the whole document, temp file then rename. */
  write(project, { seq, bugs }, at = nowIso()) {
    const file = this.fileFor(project);
    mkdirSync(this.dir, { recursive: true });
    const doc = { version: BUGS_VERSION, project, seq, bugs, updatedAt: at };
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
    renameSync(tmp, file);
    return { file, doc };
  }

  /** One project's list, in the store's order, with its counts. */
  list(project) {
    const read = this.read(project);
    if (!read.ok) return read;
    const bugs = bugOrder(read.bugs);
    return { ok: true, project: read.project, file: read.file, found: read.found, bugs, counts: bugCountsOf(bugs) };
  }

  /**
   * Every project that has a file, with its counts, newest write first. This is the header's read: one request, every
   * count, no list. A file that cannot be read is NAMED with its reason and counted as nothing, so the header cannot
   * claim a project is clean when its list is unreadable.
   */
  counts() {
    const projects = [];
    const errors = [];
    for (const file of this.files()) {
      let doc;
      try {
        doc = JSON.parse(readFileSync(file, "utf8"));
      } catch (err) {
        errors.push({ file, error: String((err && err.message) || err) });
        continue;
      }
      const project = String(doc?.project ?? "").trim() || path.basename(file).replace(/\.json$/i, "");
      const bugs = (Array.isArray(doc?.bugs) ? doc.bugs : []).map((raw) => pickRecord({ ...raw, project })).filter(Boolean);
      projects.push({ project, file, counts: bugCountsOf(bugs), updatedAt: isoOrNull(doc?.updatedAt) });
    }
    projects.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    return { projects, errors };
  }

  /** One entry by id, or null. */
  find(project, id) {
    const read = this.read(project);
    if (!read.ok) return null;
    return read.bugs.find((rec) => rec.id === Number(id)) || null;
  }

  /**
   * Create one entry. `id` is allocated HERE, from the file's own seq, so a caller never has to know one and two agents
   * creating at once cannot collide. Every field is validated with a sentence a worker can act on.
   */
  create(payload = {}, { by = null } = {}) {
    const name = String(payload.project ?? "").trim();
    if (!name) return { ok: false, status: 400, error: "project is required: POST /api/bugs {project, title, body, repro, severity, found_by}" };
    if (name.length > BUG_PROJECT_MAX) return { ok: false, status: 400, error: `project is longer than ${BUG_PROJECT_MAX} characters` };
    const title = oneLine(payload.title, BUG_TITLE_MAX + 1);
    if (!title) return { ok: false, status: 400, error: "title is required: one line naming the symptom and the file it happens in" };
    if (title.length > BUG_TITLE_MAX) return { ok: false, status: 400, error: `title is longer than ${BUG_TITLE_MAX} characters` };
    const severityRaw = String(payload.severity ?? "").trim().toLowerCase();
    if (severityRaw && !isBugSeverity(severityRaw)) {
      return { ok: false, status: 400, error: `severity must be one of ${BUG_SEVERITIES.join(", ")} (got "${severityRaw}")` };
    }
    const read = this.read(name);
    if (!read.ok) return { ok: false, status: read.status || 409, error: read.error };
    const at = nowIso();
    const id = Math.max(read.seq || 0, read.bugs.reduce((n, rec) => Math.max(n, rec.id), 0)) + 1;
    const rec = pickRecord({
      id,
      project: name,
      title,
      body: payload.body,
      repro: payload.repro,
      severity: severityRaw || BUG_DEFAULT_SEVERITY,
      status: BUG_OPEN_STATUS,
      found_by: pickFoundBy(payload.found_by ?? payload.foundBy),
      found_at: pickFoundAt(payload.found_at ?? payload.foundAt, at),
      links: payload.links,
      createdAt: at,
      updatedAt: at,
    });
    if (!rec) return { ok: false, status: 400, error: "the entry could not be read back: title and id are the two fields every entry needs" };
    const bugs = capRecords([...read.bugs, rec]);
    const written = this.write(name, { seq: id, bugs }, at);
    this.log(`bugs: ${name} #${id} filed by ${rec.found_by.assistant || by || "an agent"} - ${oneLine(rec.title, 90)}`);
    return { ok: true, status: 201, bug: rec, file: written.file, counts: bugCountsOf(bugs), by: rec.found_by.assistant || by || null };
  }

  /**
   * Change one entry: its status, its words, its severity, its links, or the row it was promoted to. `promoted` is the
   * one status that must NAME what it became, so a promotion that does not carry a row id is refused rather than
   * recorded as a vague "promoted".
   */
  update(payload = {}, { by = null } = {}) {
    const name = String(payload.project ?? "").trim();
    if (!name) return { ok: false, status: 400, error: "project is required: POST /api/bugs/update {project, id, status, rowId}" };
    const id = Number(payload.id);
    if (!Number.isInteger(id) || id <= 0) return { ok: false, status: 400, error: "id is required: the number POST /api/bugs answered with" };
    const read = this.read(name);
    if (!read.ok) return { ok: false, status: read.status || 409, error: read.error };
    const index = read.bugs.findIndex((rec) => rec.id === id);
    if (index < 0) return { ok: false, status: 404, error: `no bug #${id} in ${name}` };
    const before = read.bugs[index];
    const next = { ...before };

    if (payload.status !== undefined && String(payload.status).trim() !== "") {
      const status = String(payload.status).trim().toLowerCase();
      if (!isBugStatus(status)) return { ok: false, status: 400, error: `status must be one of ${BUG_STATUSES.join(", ")} (got "${status}")` };
      next.status = status;
    }
    if (payload.title !== undefined) {
      const title = oneLine(payload.title, BUG_TITLE_MAX + 1);
      if (!title) return { ok: false, status: 400, error: "title cannot be empty" };
      if (title.length > BUG_TITLE_MAX) return { ok: false, status: 400, error: `title is longer than ${BUG_TITLE_MAX} characters` };
      next.title = title;
    }
    if (payload.body !== undefined) next.body = cleanBlock(payload.body, BUG_BODY_MAX);
    if (payload.repro !== undefined) next.repro = cleanBlock(payload.repro, BUG_REPRO_MAX);
    if (payload.severity !== undefined) {
      const severity = String(payload.severity).trim().toLowerCase();
      if (!isBugSeverity(severity)) return { ok: false, status: 400, error: `severity must be one of ${BUG_SEVERITIES.join(", ")} (got "${severity}")` };
      next.severity = severity;
    }
    if (payload.links !== undefined) next.links = pickLinks(payload.links);
    if (payload.found_by !== undefined) next.found_by = pickFoundBy(payload.found_by);
    if (payload.found_at !== undefined) next.found_at = pickFoundAt(payload.found_at, next.createdAt);

    const rowId = payload.rowId == null ? "" : String(payload.rowId).trim();
    if (next.status === "promoted") {
      if (!rowId && !before.rowId) {
        return { ok: false, status: 400, error: "a promoted entry must name the row it became: send rowId (the id POST /api/assistant/queue answered with) beside status promoted" };
      }
      next.rowId = rowId || before.rowId;
      next.rowAssistant = String(payload.rowAssistant ?? "").trim() || before.rowAssistant || null;
      next.promotedAt = before.promotedAt || nowIso();
    } else if (rowId) {
      // A row id on a status that is not promoted is refused by name: the row reference is what "promoted" means, and
      // storing one without the state would make the entry read as work in two places.
      return { ok: false, status: 400, error: "rowId belongs with status promoted: send both, or neither" };
    } else if (before.status === "promoted" && next.status !== "promoted") {
      // Un-promoting drops the reference: the row still exists, but this entry no longer claims it.
      next.rowId = null;
      next.rowAssistant = null;
      next.promotedAt = null;
    }

    if (JSON.stringify(next) === JSON.stringify(before)) {
      return { ok: true, status: 200, bug: before, changed: false, file: read.file, counts: bugCountsOf(read.bugs) };
    }
    next.updatedAt = nowIso();
    const bugs = capRecords(read.bugs.map((rec, i) => (i === index ? next : rec)));
    const written = this.write(name, { seq: read.seq, bugs }, next.updatedAt);
    this.log(`bugs: ${name} #${id} ${before.status} -> ${next.status}${next.rowId ? ` (row ${next.rowId})` : ""} by ${by || "an agent"}`);
    return { ok: true, status: 200, bug: next, changed: true, file: written.file, counts: bugCountsOf(bugs), by: by || null };
  }
}
