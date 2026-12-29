// LINKS: ONE board-wide registry of the references a reader keeps, with the initiatives each link belongs to.
//
// WHY IT IS NOT A FIELD ON AN INITIATIVE ANY MORE. A reference is one fact about one URL: the same Jira ticket is often
// the ticket of two initiatives, and a per-initiative list stores it twice, edits it twice and drifts. The registry
// makes the URL the key: one record carries the name, the description, the kind and the initiative memberships, so the
// same reference reads the same way from every surface that draws it. The initiative pane still shows its own subset,
// in its own order, but it reads that subset FROM this store (lib/initiatives.js `linksFor` delegates here), so the two
// surfaces cannot disagree.
//
// THE RECORD: { id, url, name, description, kind, task, initiatives: [{ id, order }], tagIds, createdAt, updatedAt,
// addedBy }. `tagIds` is the link's OWN tags, as registry ids (`lib/initiative-tags.js`): a link may carry a tag no
// initiative carries, because the registry is board-wide. THE TAGS A LINK INHERITS FROM AN INITIATIVE IT IS FILED
// UNDER ARE NEVER STORED HERE - `inheritedTagSources` computes them at read time from the attachment, so adding or
// removing a tag on the initiative moves the link's inherited set with no migration and no drift, and a detach takes
// the inherited tags away while the link's own list is untouched. `task` is the LINK'S OWN TASK KEY, when its words
// name one: `{ assistant, id, derived }`. The id ALONE would be
// ambiguous (each assistant's queue numbers its own rows from 1), so the assistant's id is stored with it; the owner's
// NAME and the row's state are never stored, because a rename or a finished row would leave a copy stale - the route
// reads them from that assistant's queue on every GET (lib/link-task.js has the parser and the derivation rule).
// `url` is NORMALISED (`noteUrlKey`: scheme and host lower-cased by `URL`, the fragment dropped, a trailing slash
// removed, the query kept) and that normalised spelling is the uniqueness key. `order` lives on the MEMBERSHIP, not the
// record, because the same link sits at a different place in each initiative's own list and keeping the order is what
// makes a migrated pane list exactly as it did before.
//
// THE MISSING INITIATIVE IS A STATE, NOT A DELETION. A record may carry no initiative at all (a board-wide reference
// the reader has not filed yet), and a membership whose initiative record is gone is dropped by the VIEW, not by the
// store: the link then draws as a row with a "no initiative" chip. Nothing here deletes a link because an initiative
// was archived or removed.
//
// PUT AWAY IS SOFT (`archivedAt`/`archivedBy`), like the initiatives' own. A put-away link leaves the active list and
// the initiative panes' subsets; its memberships, its order and its wording are untouched, and Restore brings it back
// exactly where it was.
//
// THE CAPS AND KINDS ARE THE INITIATIVES TAB'S OWN, imported rather than re-invented: `LINK_KINDS`, `LINK_TITLE_MAX`
// (the name's cap), `LINK_DESCRIPTION_MAX`, `LINK_URL_MAX` and `LINKS_MAX` (one initiative's chips list). Every over-cap
// write REFUSES with the store's sentence rather than clipping, the same way the section always has.
//
// THE STORE IS REFUSED, NOT REPAIRED. A file that exists and cannot be read is reported to the reader and every write
// is refused with the same sentence; the bytes are left exactly as they were. Starting from `{}` would delete every
// link the reader has the first time an agent wrote one.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { LINK_DESCRIPTION_MAX, LINK_KINDS, LINK_TITLE_MAX, LINK_URL_MAX, LINKS_MAX, noteUrlKey, noteUrlOf } from "./initiatives.js";
import { normaliseTaskRef } from "./link-task.js";

export const LINKS_VERSION = 1;
// The name is the legacy title under the column the tab draws it in. One cap, one rule: the brief names LINK_TITLE_MAX
// and this is that number, exported under the name the registry reads it by.
export const LINK_NAME_MAX = LINK_TITLE_MAX;

const clipLine = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) : t;
};
// The description keeps its paragraphs (a reader writes one), so only spaces and tabs collapse.
const cleanDescription = (s) => {
  const t = String(s ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  return t.length > LINK_DESCRIPTION_MAX ? t.slice(0, LINK_DESCRIPTION_MAX) : t;
};
const normaliseKind = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
export const normaliseLinkUrl = (url) => noteUrlKey(url);

export function newLinkId(now = Date.now(), rand = Math.random) {
  return `link_${now.toString(36)}_${rand().toString(36).slice(2, 8)}`;
}

export const nowIso = (now = Date.now()) => new Date(now).toISOString();

// A stored membership: an initiative id and the reader's 1-based position in that initiative's list. A record read
// from a hand-edited file can carry a gap, a duplicate or no number at all; the ORDER READ renumbers what it finds,
// so the store never has to invent a place for a row the reader put somewhere.
function pickMembership(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  if (!id) return null;
  const order = Number(raw.order);
  return { id, order: Number.isInteger(order) && order > 0 ? order : null };
}

// One stored link. A record with no id, no name or a URL nobody can open is DROPPED: the registry exists to be read
// and clicked, and a row that cannot open is not a row. A kind the vocabulary does not know reads `unknown`, which the
// tab can still draw and the reader can still fix; every WRITE refuses that same input by name.
function pickRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  const url = normaliseLinkUrl(raw.url);
  const name = clipLine(raw.name ?? raw.title, LINK_NAME_MAX);
  if (!id || !noteUrlOf(url) || !name) return null;
  const seen = new Set();
  const initiatives = [];
  for (const item of Array.isArray(raw.initiatives) ? raw.initiatives : []) {
    const m = pickMembership(item);
    if (!m || seen.has(m.id)) continue;
    seen.add(m.id);
    initiatives.push(m);
  }
  const kind = normaliseKind(raw.kind);
  const tagIds = [];
  for (const item of Array.isArray(raw.tagIds) ? raw.tagIds : []) {
    const one = String(item ?? "").trim();
    if (one && !tagIds.includes(one)) tagIds.push(one);
  }
  return {
    id,
    url,
    name,
    description: cleanDescription(raw.description),
    kind: LINK_KINDS.includes(kind) ? kind : "unknown",
    task: normaliseTaskRef(raw.task),
    initiatives,
    tagIds,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : null,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    addedBy: raw.addedBy ? String(raw.addedBy) : null,
    archivedAt: typeof raw.archivedAt === "string" ? raw.archivedAt : null,
    archivedBy: raw.archivedBy ? String(raw.archivedBy) : null,
  };
}

// The reader's order for one initiative's subset: `order` first, a null last, the store's insertion order as the
// tiebreak, then renumber 1..n so the page's arrows always have a first and a last row to disable.
function orderedFor(list, initiativeId) {
  return list
    .map((link, index) => ({ link, index, member: link.initiatives.find((m) => m.id === initiativeId) }))
    .filter((entry) => entry.member)
    .sort((a, b) => {
      const oa = a.member.order == null ? Number.MAX_SAFE_INTEGER : a.member.order;
      const ob = b.member.order == null ? Number.MAX_SAFE_INTEGER : b.member.order;
      return oa - ob || a.index - b.index;
    });
}

// The legacy read's own rule, before the fold: the stored `order` first, a record with none last, the array's order as
// the tiebreak. A legacy link is consumed from a 1-based position after this, exactly as the pane draws it today.
function legacyOrder(list) {
  return list
    .map((link, index) => ({ link, index }))
    .sort((a, b) => {
      const oa = a.link.order == null ? Number.MAX_SAFE_INTEGER : a.link.order;
      const ob = b.link.order == null ? Number.MAX_SAFE_INTEGER : b.link.order;
      return oa - ob || a.index - b.index;
    })
    .map(({ link }, index) => ({ ...link, order: index + 1 }));
}

// A legacy link from initiatives.json, read through the same rules the registry applies: a missing id or an unopenable
// url is skipped, a foreign kind reads `unknown`, and the name is the legacy `title`.
function pickLegacyLink(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  const url = String(raw.url ?? "").trim();
  const title = clipLine(raw.title ?? raw.name, LINK_NAME_MAX);
  if (!id || !noteUrlOf(url) || !title) return null;
  const order = Number(raw.order);
  const kind = normaliseKind(raw.kind);
  return {
    id,
    title,
    description: cleanDescription(raw.description),
    url,
    kind: LINK_KINDS.includes(kind) ? kind : "unknown",
    order: Number.isInteger(order) && order > 0 ? order : null,
    // A ROW WRITTEN AFTER THE ADDED STAMP EXISTED KEEPS ITS OWN INSTANT through the fold (row 1181): re-migrating a
    // store whose registry was lost must not date a link the day the migration ran. A row that predates the field
    // answers null here, and the fold dates it from the initiative it came from.
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : null,
  };
}

// THE TAGS A LINK INHERITS FROM THE INITIATIVES IT IS FILED UNDER, computed and never copied. `initiativeOf(id)` is
// the caller's lookup over the initiative store and answers `{ id, title, tagIds }` (or null for a membership whose
// initiative is gone). Every inherited tag keeps its SOURCES, because a chip's tooltip has to say which initiative it
// came from - and a tag two initiatives carry names both.
//
// The answer is ADDITIVE to the link's own `tagIds` and never a precondition for them: a link with no initiative may
// hold tags of its own, and this function then answers nothing at all.
export function inheritedTagSources(link, initiativeOf) {
  const out = [];
  for (const member of Array.isArray(link?.initiatives) ? link.initiatives : []) {
    const id = String(member?.id ?? "").trim();
    if (!id) continue;
    let init = null;
    try {
      init = typeof initiativeOf === "function" ? initiativeOf(id) : null;
    } catch {
      init = null; // a lookup that throws contributes nothing; the caller's own read reports its own error
    }
    if (!init) continue;
    for (const raw of Array.isArray(init.tagIds) ? init.tagIds : []) {
      const tagId = String(raw ?? "").trim();
      if (!tagId) continue;
      let one = out.find((x) => x.id === tagId);
      if (!one) {
        one = { id: tagId, from: [] };
        out.push(one);
      }
      if (!one.from.some((f) => f.id === String(init.id))) one.from.push({ id: String(init.id), title: String(init.title || "") });
    }
  }
  return out;
}

/** The inherited tag ids alone, in the order the initiatives are filed. */
export function inheritedTagIds(link, initiativeOf) {
  return inheritedTagSources(link, initiativeOf).map((one) => one.id);
}

// THE MIGRATION PLAN, pure: fold every initiative's stored links into a registry document. The oldest initiative is
// folded first (createdAt, then its place in the input), so the first occurrence creates the record and a NEWER
// initiative's wording replaces it; a later occurrence always adds its membership at the position it held. Running it
// again against its own output changes nothing: records exist, memberships exist, and the wording compares equal.
export function foldInitiativeLinks({ doc = null, initiatives = [] } = {}) {
  const base = doc && typeof doc === "object" ? doc : {};
  const records = (Array.isArray(base.links) ? base.links : []).map((r) => ({
    ...r,
    initiatives: (Array.isArray(r.initiatives) ? r.initiatives : []).map((m) => ({ ...m })),
  }));
  const byUrl = new Map(records.map((r) => [r.url, r]));
  const counts = { initiatives: 0, linksRead: 0, created: 0, updated: 0, memberships: 0, duplicates: 0, skipped: 0 };
  const changes = [];
  const ordered = [...initiatives]
    .filter((i) => i && i.id)
    .map((i, at) => ({ i, at }))
    .sort((a, b) => String(a.i.createdAt || "").localeCompare(String(b.i.createdAt || "")) || a.at - b.at)
    .map((x) => x.i);

  for (const init of ordered) {
    counts.initiatives += 1;
    const when = String(init.updatedAt || init.createdAt || "");
    for (const link of legacyOrder(Array.isArray(init.links) ? init.links : [])) {
      const legacy = pickLegacyLink(link);
      if (!legacy) {
        counts.skipped += 1;
        continue;
      }
      counts.linksRead += 1;
      const url = normaliseLinkUrl(legacy.url);
      let rec = byUrl.get(url);
      let created = false;
      if (!rec) {
        rec = {
          id: legacy.id,
          url,
          name: legacy.title,
          description: legacy.description,
          kind: legacy.kind,
          initiatives: [],
          // THE ADDED STAMP a fold can honestly give: the row's own instant when it already carries one (a store
          // written after row 1181 whose registry was lost), else the initiative's creation - the oldest instant the
          // two records agree the link could have existed. Never `now`: a migration is not an add.
          createdAt: legacy.createdAt || init.createdAt || null,
          updatedAt: when || null,
          addedBy: "reader",
          archivedAt: null,
          archivedBy: null,
        };
        records.push(rec);
        byUrl.set(url, rec);
        counts.created += 1;
        created = true;
        changes.push({ action: "create", id: rec.id, url, name: rec.name, initiatives: [init.id] });
      } else {
        counts.duplicates += 1;
        let touched = false;
        const newer = when >= String(rec.updatedAt || "");
        if (newer && legacy.title && legacy.title !== rec.name) {
          rec.name = legacy.title;
          touched = true;
        }
        if (newer && legacy.description && legacy.description !== rec.description) {
          rec.description = legacy.description;
          touched = true;
        }
        if (rec.kind === "unknown" && legacy.kind !== "unknown") rec.kind = legacy.kind;
        // A record that lost its stamp takes the row's own instant - the only case a fold repairs a date, and it
        // repairs it to a REAL time rather than to the migration's clock.
        if (!rec.createdAt && legacy.createdAt) rec.createdAt = legacy.createdAt;
        if (newer && touched) {
          rec.updatedAt = when || rec.updatedAt;
          counts.updated += 1;
        }
        if (touched) changes.push({ action: "update", id: rec.id, url, name: rec.name, initiatives: [init.id] });
      }
      const member = rec.initiatives.find((m) => m.id === init.id);
      if (!member) {
        rec.initiatives.push({ id: init.id, order: legacy.order });
        counts.memberships += 1;
        if (!created) changes.push({ action: "member", id: rec.id, url, name: rec.name, initiatives: [init.id] });
      } else if (!member.order && legacy.order) {
        member.order = legacy.order;
      }
    }
  }
  return { doc: { ...base, links: records }, counts, changes };
}

export class Links {
  constructor({ file = null, log = () => {}, now = () => Date.now() } = {}) {
    this.file = file ? String(file) : null;
    this.log = log;
    this.now = now;
    this.doc = { links: [], migratedFrom: null };
    this.status = { found: false, readable: true, error: null, at: null };
    this.stamp = null;
  }

  stampOf() {
    if (!this.file) return "no-file";
    try {
      const st = statSync(this.file);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return null;
    }
  }

  load({ fresh = false } = {}) {
    if (!this.file) {
      this.status = { found: false, readable: true, error: null, at: null };
      this.doc = { links: [], migratedFrom: null };
      return this;
    }
    const stamp = this.stampOf();
    if (!fresh && stamp && stamp === this.stamp) return this;
    this.stamp = stamp;
    if (!existsSync(this.file)) {
      this.status = { found: false, readable: true, error: null, at: null };
      this.doc = { links: [], migratedFrom: null };
      return this;
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8"));
    } catch (err) {
      const error = String((err && err.message) || err);
      this.status = { found: true, readable: false, error, at: null };
      this.doc = { links: [], migratedFrom: null };
      return this;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      this.status = { found: true, readable: false, error: "the file does not hold an object", at: null };
      this.doc = { links: [], migratedFrom: null };
      return this;
    }
    const links = [];
    const seen = new Map();
    for (const item of Array.isArray(raw.links) ? raw.links : []) {
      const picked = pickRecord(item);
      if (!picked) continue;
      const twin = seen.get(picked.url);
      if (twin) {
        // A hand-edited file can carry one url twice. The first record keeps the row; the second's memberships join
        // it, so a duplicate spelling cannot hide an initiative's link from its own pane.
        for (const m of picked.initiatives) if (!twin.initiatives.some((x) => x.id === m.id)) twin.initiatives.push(m);
        continue;
      }
      seen.set(picked.url, picked);
      links.push(picked);
    }
    this.status = {
      found: true,
      readable: true,
      error: null,
      at: typeof raw.savedAt === "string" ? raw.savedAt : null,
    };
    this.doc = {
      links,
      migratedFrom: raw.migratedFrom && typeof raw.migratedFrom === "object" ? raw.migratedFrom : null,
    };
    return this;
  }

  statusOf() {
    this.load();
    return {
      file: this.file,
      found: this.status.found,
      readable: this.status.readable,
      error: this.status.error,
      at: this.status.at,
      migratedFrom: this.doc.migratedFrom || null,
    };
  }

  refuse() {
    const status = this.statusOf();
    if (!status.readable) {
      return {
        ok: false,
        refused: "unreadable",
        file: status.file,
        error: `${status.file || "the links store"} could not be read (${status.error || "unknown error"}) - it was NOT overwritten. Fix or move that file, then try again: every link on the board lives in it.`,
      };
    }
    return null;
  }

  save() {
    if (!this.file) return { ok: false, error: "no links file is configured" };
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const body = {
        version: LINKS_VERSION,
        savedAt: nowIso(this.now()),
        migratedFrom: this.doc.migratedFrom || null,
        links: this.doc.links,
      };
      const tmp = `${this.file}.tmp-${process.pid}`;
      writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, "utf8");
      renameSync(tmp, this.file);
      this.stamp = this.stampOf();
      this.status = { found: true, readable: true, error: null, at: body.savedAt };
      return { ok: true, file: this.file };
    } catch (err) {
      const error = String((err && err.message) || err);
      this.log(`links: could not write ${this.file} (${error})`);
      return { ok: false, error };
    }
  }

  // NEWEST CHANGE FIRST, the tab's own order: a reference the reader just amended or filed is the one they are looking
  // for. Ties fall to the name, so a reload cannot shuffle two rows stamped in the same millisecond.
  sorted(list) {
    return list
      .slice()
      .sort(
        (a, b) =>
          String(b.updatedAt || b.createdAt || "").localeCompare(String(a.updatedAt || a.createdAt || "")) ||
          String(a.name || "").localeCompare(String(b.name || "")),
      );
  }

  all() {
    this.load();
    return this.sorted(this.doc.links.filter((l) => !l.archivedAt));
  }

  archived() {
    this.load();
    return this.sorted(this.doc.links.filter((l) => Boolean(l.archivedAt)));
  }

  byId(id) {
    this.load();
    return this.doc.links.find((l) => l.id === String(id || "")) || null;
  }

  byUrl(url) {
    this.load();
    const key = normaliseLinkUrl(url);
    return this.doc.links.find((l) => l.url === key) || null;
  }

  // One initiative's subset, in ITS order, projected to the shape the Initiatives tab has always drawn: `title` is the
  // registry's `name`, and `order` is renumbered 1..n on the way out.
  listForInitiative(initiativeId) {
    const id = String(initiativeId || "");
    if (!id) return [];
    this.load();
    return orderedFor(
      this.doc.links.filter((l) => !l.archivedAt),
      id,
    ).map(({ link }, index) => ({
      id: link.id,
      title: link.name,
      name: link.name,
      description: link.description,
      url: link.url,
      kind: link.kind,
      order: index + 1,
      // WHEN THE LINK WAS ADDED, carried on the row every initiative view reads (row 1181). The registry stamps it on
      // `add` for every kind; a record that joined through the fold carries the instant the fold could honestly say the
      // link already existed, never a later one.
      createdAt: link.createdAt || null,
    }));
  }

  countForInitiative(initiativeId) {
    const id = String(initiativeId || "");
    if (!id) return 0;
    this.load();
    return this.doc.links.filter((l) => !l.archivedAt && l.initiatives.some((m) => m.id === id)).length;
  }

  nextOrderFor(initiativeId) {
    const id = String(initiativeId || "");
    let top = 0;
    for (const link of this.doc.links) {
      const m = link.initiatives.find((x) => x.id === id);
      if (m && Number.isInteger(m.order) && m.order > top) top = m.order;
    }
    return top + 1;
  }

  // Renumber one initiative's memberships 1..n after a detach or a reorder, so no hole survives to the next arrow.
  renumber(initiativeId) {
    const id = String(initiativeId || "");
    if (!id) return;
    const entries = this.doc.links
      .map((link, index) => ({ link, index, member: link.initiatives.find((m) => m.id === id) }))
      .filter((entry) => entry.member)
      .sort((a, b) => {
        const oa = a.member.order == null ? Number.MAX_SAFE_INTEGER : a.member.order;
        const ob = b.member.order == null ? Number.MAX_SAFE_INTEGER : b.member.order;
        return oa - ob || a.index - b.index;
      });
    entries.forEach((entry, at) => {
      entry.member.order = at + 1;
    });
  }

  // A refusal shared by add and amend. `undefined` means the caller said nothing about a field (an amend keeps it);
  // every field that IS sent is checked by the same four rules the legacy section used.
  checkFields({ name = undefined, description = undefined, url = undefined, kind = undefined } = {}) {
    const out = {};
    if (name !== undefined) {
      const clean = clipLine(name, LINK_NAME_MAX);
      if (!clean) return { ok: false, cap: "link-title", error: "a link needs a name - one line saying what it points at" };
      if (String(name ?? "").replace(/\s+/g, " ").trim().length > LINK_NAME_MAX) {
        return { ok: false, cap: "link-title", error: `a link name is at most ${LINK_NAME_MAX} characters - this one is ${String(name).replace(/\s+/g, " ").trim().length}` };
      }
      out.name = clean;
    }
    if (url !== undefined) {
      const cleanUrl = String(url ?? "").trim();
      if (!noteUrlOf(cleanUrl)) {
        return { ok: false, cap: "link-url", error: `a link has to be an http(s) url - "${clipLine(cleanUrl, 80) || "(none)"}" is not one` };
      }
      if (cleanUrl.length > LINK_URL_MAX) {
        return { ok: false, cap: "link-url", error: `a link is at most ${LINK_URL_MAX} characters - this one is ${cleanUrl.length}` };
      }
      out.url = normaliseLinkUrl(cleanUrl);
    }
    if (description !== undefined) {
      const prose = String(description ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
      if (prose.length > LINK_DESCRIPTION_MAX) {
        return { ok: false, cap: "link-description", error: `a link description is at most ${LINK_DESCRIPTION_MAX} characters - this one is ${prose.length}` };
      }
      out.description = cleanDescription(prose);
    }
    if (kind !== undefined) {
      const given = String(kind ?? "").trim();
      if (!given) {
        return { ok: false, cap: "link-kind", error: `the kind is required - a link is one of ${LINK_KINDS.join(", ")}; the form detects one from the url as a convenience, and this check is the guard` };
      }
      const clean = normaliseKind(given);
      if (!LINK_KINDS.includes(clean)) {
        return { ok: false, cap: "link-kind", error: `the kind is required and "${clipLine(given, 40)}" is not one of them - a link is one of ${LINK_KINDS.join(", ")}; a missing or foreign kind is refused, never guessed` };
      }
      out.kind = clean;
    }
    return { ok: true, fields: out };
  }

  view(rec) {
    return {
      id: rec.id,
      url: rec.url,
      name: rec.name,
      title: rec.name,
      description: rec.description,
      kind: rec.kind,
      task: rec.task ? { assistant: rec.task.assistant, id: rec.task.id, derived: rec.task.derived === true } : null,
      initiatives: rec.initiatives.map((m) => ({ id: m.id, order: m.order })),
      // THE LINK'S OWN TAGS, as ids. The words and colours are the registry's and are resolved by the route that has
      // it; inherited tags are not here at all, because they are computed from the initiatives on every read.
      tagIds: Array.isArray(rec.tagIds) ? rec.tagIds.slice() : [],
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      addedBy: rec.addedBy,
      archivedAt: rec.archivedAt,
      archivedBy: rec.archivedBy,
    };
  }

  // A LINK'S OWN TAGS, CHECKED FOR SHAPE. The registry is a second store, so whether an id names a tag is the route's
  // question; this is the half the store can answer - a list of non-empty strings, once each - and it is the same in
  // `add` and `amend` so the two doors cannot disagree.
  checkTagIds(raw) {
    if (raw === undefined) return { ok: true, ids: undefined };
    if (!Array.isArray(raw)) return { ok: false, cap: "link-tags", error: "tagIds is a list of tag ids" };
    const ids = [];
    for (const one of raw) {
      const id = String(one ?? "").trim();
      if (!id || ids.includes(id)) continue;
      ids.push(id);
    }
    return { ok: true, ids };
  }

  // EVERY LINK THAT CARRIES THIS TAG AS ITS OWN, active or put away - the list a tag delete's refusal counts and the
  // rows a confirmed delete clears. A tag a link merely INHERITS is deliberately not here: that tag belongs to an
  // initiative, and the initiative's carrier list is what the route composes first. Saved as `{ id, title, url }` so
  // the refusal can name the row the reader has to look at.
  carriersOfTag(id) {
    this.load();
    const want = String(id ?? "");
    if (!want) return [];
    return this.doc.links
      .filter((l) => Array.isArray(l.tagIds) && l.tagIds.includes(want))
      .map((l) => ({ id: l.id, title: l.name, url: l.url, archivedAt: l.archivedAt || null }));
  }

  // THE SECOND HALF OF A CONFIRMED TAG DELETE, beside `Initiatives.dropTag`: one save takes the id off every link's
  // own list. Inherited tags need nothing here - they are computed from the initiatives, so the initiative half of
  // the delete already moved them.
  dropTag({ id = "", by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const want = String(id ?? "").trim();
    if (!want) return { ok: false, error: "dropping a tag needs the tag id" };
    let removed = 0;
    this.doc.links = this.doc.links.map((l) => {
      if (!Array.isArray(l.tagIds) || !l.tagIds.includes(want)) return l;
      removed += 1;
      return { ...l, tagIds: l.tagIds.filter((tid) => tid !== want) };
    });
    if (!removed) return { ok: true, changed: false, removed: 0, file: this.file };
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the tag was not taken off the links: ${wrote.error}` };
    }
    this.log(`links: dropped tag ${want} from ${removed} link${removed === 1 ? "" : "s"} as ${String(by || "reader")}`);
    return { ok: true, changed: true, removed, file: this.file };
  }

  attach(rec, initiativeId, order = null) {
    const id = String(initiativeId || "");
    if (!id) return { ok: true, changed: false };
    if (rec.initiatives.some((m) => m.id === id)) return { ok: true, changed: false };
    if (this.countForInitiative(id) >= LINKS_MAX) {
      return {
        ok: false,
        cap: "links",
        error: `this initiative already holds ${LINKS_MAX} links - detach one before adding another`,
      };
    }
    rec.initiatives.push({ id, order: order || this.nextOrderFor(id) });
    return { ok: true, changed: true };
  }

  // ADD one link. A URL already in the registry is not a second row: its memberships grow and its wording moves to the
  // newest name (and to a non-empty description), which is the reader's rule for one reference held by two pieces of
  // work. `initiative` may be blank, and the record then exists with no chip at all. A url that is put away is
  // RESTORED by an add: the reader asked for it to be in the list again, and a hidden row with no way back would be a
  // refusal nobody asked for.
  add({ name = undefined, title = undefined, description = undefined, url = "", kind = undefined, task = undefined, tagIds = undefined, initiative = "", by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const givenName = name !== undefined ? name : title;
    if (givenName === undefined) {
      return { ok: false, cap: "link-title", error: "a link needs a name - one line saying what it points at" };
    }
    const checked = this.checkFields({ name: givenName, description: description === undefined ? "" : description, url, kind: kind === undefined ? "" : kind });
    if (!checked.ok) return checked;
    const tagCheck = this.checkTagIds(tagIds);
    if (!tagCheck.ok) return tagCheck;
    const fields = checked.fields;
    const key = fields.url;
    const existing = this.doc.links.find((l) => l.url === key);
    const when = nowIso(this.now());
    const actor = String(by || "reader");
    if (existing) {
      let changed = false;
      if (fields.name && fields.name !== existing.name) {
        existing.name = fields.name;
        changed = true;
      }
      if (fields.description && fields.description !== existing.description) {
        existing.description = fields.description;
        changed = true;
      }
      if (existing.kind === "unknown" && fields.kind && fields.kind !== "unknown") {
        existing.kind = fields.kind;
        changed = true;
      }
      // A LINK FILED AGAIN MAY BE THE FIRST TIME ITS TASK KEY IS KNOWN. The caller's key is honoured only when the
      // record carries none: a key already stored is the record's own reading (a derived one the reader may have
      // corrected by hand), and a second add must not overwrite it with a fresh parse.
      const keyTask = normaliseTaskRef(task);
      if (keyTask && !existing.task) {
        existing.task = keyTask;
        changed = true;
      }
      // A TAG SENT WITH AN ADD IS A UNION, never a replacement: the same reference filed under a second initiative
      // keeps the tags the reader already put on it, because one add names one fact, not the link's whole list.
      if (tagCheck.ids && tagCheck.ids.length) {
        for (const one of tagCheck.ids) {
          if (existing.tagIds.includes(one)) continue;
          existing.tagIds.push(one);
          changed = true;
        }
      }
      if (existing.archivedAt) {
        existing.archivedAt = null;
        existing.archivedBy = null;
        changed = true;
      }
      if (changed) existing.updatedAt = when;
      const joined = this.attach(existing, initiative);
      if (!joined.ok) return joined;
      if (joined.changed) changed = true;
      if (changed) {
        const wrote = this.save();
        if (!wrote.ok) {
          this.load({ fresh: true });
          return { ok: false, error: `the link was not saved: ${wrote.error}` };
        }
      }
      this.log(`links: added "${clipLine(existing.name, 80)}" (${existing.kind})${initiative ? ` to ${initiative}` : ""} by ${actor}${changed ? "" : " - nothing changed"}`);
      return { ok: true, changed, duplicate: true, link: this.view(existing), file: this.file };
    }
    const rec = {
      id: newLinkId(this.now()),
      url: key,
      name: fields.name,
      description: fields.description,
      kind: fields.kind,
      task: normaliseTaskRef(task),
      initiatives: [],
      tagIds: tagCheck.ids || [],
      createdAt: when,
      updatedAt: when,
      addedBy: actor,
      archivedAt: null,
      archivedBy: null,
    };
    if (initiative) {
      const attached = this.attach(rec, initiative);
      if (!attached.ok) return attached;
    }
    this.doc.links.push(rec);
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the link was not saved: ${wrote.error}` };
    }
    this.log(`links: created "${clipLine(rec.name, 80)}" (${rec.kind})${initiative ? ` on ${initiative}` : " with no initiative"} by ${actor}`);
    return { ok: true, changed: true, duplicate: false, link: this.view(rec), file: this.file };
  }

  // AMEND one record's fields, and optionally its membership list. Every field that is sent is checked by the same
  // rules add uses; the id never moves. A url that collides with another record is refused, because one url is one row.
  amend({ id = "", name = undefined, title = undefined, description = undefined, url = undefined, kind = undefined, initiatives = undefined, tagIds = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.links.find((l) => l.id === String(id || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such link: ${id || "(none)"}` };
    const checked = this.checkFields({
      name: name !== undefined ? name : title,
      description,
      url,
      kind,
    });
    if (!checked.ok) return checked;
    const fields = checked.fields;
    if (name === undefined && title === undefined && description === undefined && url === undefined && kind === undefined && initiatives === undefined && tagIds === undefined) {
      return { ok: false, error: "nothing to change: send a name, a description, a url, a kind, an initiative list, a tag list, or several" };
    }
    if (fields.url && fields.url !== rec.url) {
      const clash = this.doc.links.find((l) => l.id !== rec.id && l.url === fields.url);
      if (clash) return { ok: false, duplicate: true, error: "that url is already another row - one row per reference" };
    }
    const changedFields = [];
    for (const field of ["name", "description", "url", "kind"]) {
      if (fields[field] !== undefined && fields[field] !== rec[field]) {
        rec[field] = fields[field];
        changedFields.push(field);
      }
    }
    let membershipChanged = false;
    if (initiatives !== undefined) {
      if (!Array.isArray(initiatives)) return { ok: false, error: "initiatives is a list of initiative ids" };
      const wanted = [];
      for (const raw of initiatives) {
        const one = String(raw ?? "").trim();
        if (!one || wanted.includes(one)) continue;
        wanted.push(one);
      }
      const current = rec.initiatives.slice();
      const added = wanted.filter((one) => !current.some((m) => m.id === one));
      for (const one of added) {
        if (this.countForInitiative(one) >= LINKS_MAX) {
          return { ok: false, cap: "links", error: `initiative ${one} already holds ${LINKS_MAX} links - detach one before adding another` };
        }
      }
      const next = wanted.map((one) => {
        const existing = current.find((m) => m.id === one);
        return existing ? { ...existing } : { id: one, order: this.nextOrderFor(one) };
      });
      const dropped = current.filter((m) => !wanted.includes(m.id)).map((m) => m.id);
      membershipChanged = next.length !== current.length || dropped.length > 0 || next.some((m, at) => current[at]?.id !== m.id);
      rec.initiatives = next;
      for (const one of new Set([...dropped, ...added, ...wanted])) this.renumber(one);
    }
    // THE LINK'S OWN TAGS, REPLACED by the list the caller sent - the amend form sends the whole set, so an unticked
    // chip is a removal. An id the registry does not hold is the route's refusal, before this runs.
    let tagsChanged = false;
    if (tagIds !== undefined) {
      const tagCheck = this.checkTagIds(tagIds);
      if (!tagCheck.ok) return tagCheck;
      const next = tagCheck.ids || [];
      tagsChanged = next.length !== rec.tagIds.length || next.some((one, at) => rec.tagIds[at] !== one);
      if (tagsChanged) {
        rec.tagIds = next;
        changedFields.push("tags");
      }
    }
    if (!changedFields.length && !membershipChanged) {
      return { ok: true, changed: false, link: this.view(rec), fields: [], file: this.file };
    }
    rec.updatedAt = nowIso(this.now());
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the change was not saved: ${wrote.error}` };
    }
    this.log(`links: amended "${clipLine(rec.name, 80)}" (${changedFields.join(" and ") || "initiatives"}) by ${String(by || "reader")}`);
    return { ok: true, changed: true, link: this.view(rec), fields: changedFields, file: this.file };
  }

  // RECORD ONE LINK'S TASK KEY, or clear it, WITHOUT TOUCHING THE READER'S STAMP. A derivation is the panel's own
  // reading of the row's text, not an edit the reader made: `updatedAt` is the row's "edited ... ago" line, and moving
  // it here would tell the reader they had changed a link they had not opened. The key is the whole write, the file is
  // saved once, and a key already equal to the wanted one answers `changed: false` rather than rewriting the bytes.
  recordTask({ id = "", task = null, by = "panel" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.links.find((l) => l.id === String(id || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such link: ${id || "(none)"}` };
    const ref = normaliseTaskRef(task);
    const same = (!rec.task && !ref) || (rec.task && ref && rec.task.assistant === ref.assistant && rec.task.id === ref.id && rec.task.derived === ref.derived);
    if (same) return { ok: true, changed: false, link: this.view(rec), file: this.file };
    rec.task = ref;
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the task key was not saved: ${wrote.error}` };
    }
    this.log(
      ref
        ? `links: recorded task #${ref.id} for "${clipLine(rec.name, 80)}" on ${ref.assistant}${ref.derived ? " (derived from its own text)" : ""} by ${String(by || "panel")}`
        : `links: cleared the task key on "${clipLine(rec.name, 80)}" by ${String(by || "panel")}`,
    );
    return { ok: true, changed: true, link: this.view(rec), file: this.file };
  }

  // DETACH one initiative from one link. The link itself stays: with its last chip gone it is a no-initiative row,
  // which is a state the tab draws and the reader can fix by filing it again. A link is only removed by archive.
  detach({ initiative = "", link = "", by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.links.find((l) => l.id === String(link || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such link: ${link || "(none)"}` };
    const initiativeId = String(initiative || "");
    const at = rec.initiatives.findIndex((m) => m.id === initiativeId);
    if (at < 0) {
      return { ok: false, notFound: true, error: `that link is not filed under initiative ${initiativeId || "(none)"}` };
    }
    rec.initiatives.splice(at, 1);
    rec.updatedAt = nowIso(this.now());
    this.renumber(initiativeId);
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the change was not saved: ${wrote.error}` };
    }
    this.log(`links: detached "${clipLine(rec.name, 80)}" from ${initiativeId} by ${String(by || "reader")}`);
    return {
      ok: true,
      changed: true,
      deleted: { id: rec.id, title: rec.name, name: rec.name, url: rec.url, kind: rec.kind },
      link: this.view(rec),
      links: this.listForInitiative(initiativeId),
      file: this.file,
    };
  }

  // SET ONE INITIATIVE'S ORDER. `ids` is the whole visible subset, once each: a list that drops, repeats or invents
  // an id is refused rather than half-applied, because a silent drop would move a reference nobody asked to move.
  reorderForInitiative({ initiative = "", ids = [], by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const initiativeId = String(initiative || "");
    if (!initiativeId) return { ok: false, error: "a reorder needs an initiative" };
    const current = this.listForInitiative(initiativeId);
    const wanted = (Array.isArray(ids) ? ids : []).map((one) => String(one ?? "").trim());
    if (wanted.length !== current.length) {
      return {
        ok: false,
        cap: "links",
        error: `a reorder needs every link id, once - this initiative holds ${current.length} link${current.length === 1 ? "" : "s"} and the request named ${wanted.length}`,
      };
    }
    if (new Set(wanted).size !== wanted.length) return { ok: false, cap: "links", error: "a reorder names an id twice - every link appears exactly once" };
    const known = new Set(current.map((l) => l.id));
    const stranger = wanted.find((one) => !known.has(one));
    if (stranger !== undefined) {
      return { ok: false, notFound: true, error: `no such link on this initiative: ${stranger || "(none)"} - the reorder names the whole section` };
    }
    const same = current.every((l, at) => l.id === wanted[at]);
    if (same) return { ok: true, changed: false, links: current, file: this.file };
    wanted.forEach((one, at) => {
      const rec = this.doc.links.find((l) => l.id === one);
      const member = rec?.initiatives.find((m) => m.id === initiativeId);
      if (member) member.order = at + 1;
    });
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the order was not saved: ${wrote.error}` };
    }
    this.log(`links: reordered the ${wanted.length} links on ${initiativeId} by ${String(by || "reader")}`);
    return { ok: true, changed: true, links: this.listForInitiative(initiativeId), file: this.file };
  }

  // PUT AWAY, soft. Memberships and order stay exactly as they are; Restore is the inverse and needs no other write.
  archive({ id = "", by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.links.find((l) => l.id === String(id || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such link: ${id || "(none)"}` };
    if (rec.archivedAt) return { ok: true, changed: false, link: this.view(rec), file: this.file };
    rec.archivedAt = nowIso(this.now());
    rec.archivedBy = String(by || "reader");
    rec.updatedAt = rec.archivedAt;
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the link was not put away: ${wrote.error}` };
    }
    this.log(`links: put away "${clipLine(rec.name, 80)}" by ${rec.archivedBy}`);
    return { ok: true, changed: true, link: this.view(rec), file: this.file };
  }

  restore({ id = "", by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.links.find((l) => l.id === String(id || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such link: ${id || "(none)"}` };
    if (!rec.archivedAt) return { ok: true, changed: false, link: this.view(rec), file: this.file };
    rec.archivedAt = null;
    rec.archivedBy = null;
    rec.updatedAt = nowIso(this.now());
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the link was not restored: ${wrote.error}` };
    }
    this.log(`links: restored "${clipLine(rec.name, 80)}" by ${String(by || "reader")}`);
    return { ok: true, changed: true, link: this.view(rec), file: this.file };
  }

  // THE ONE-TIME FOLD from initiatives.json. A plan first (dry run), then the apply; `migratedFrom` is the marker that
  // makes the second boot a no-op even when the file cannot be written yet (a fresh install with no legacy links).
  migrationPlan(initiatives) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    if (this.doc.migratedFrom) return { ok: true, already: true, changed: false, counts: null, changes: [] };
    const all = [];
    if (initiatives && typeof initiatives.initiativeList === "function") all.push(...initiatives.initiativeList());
    if (initiatives && typeof initiatives.archivedList === "function") all.push(...initiatives.archivedList());
    const { doc, counts, changes } = foldInitiativeLinks({ doc: this.doc, initiatives: all });
    return { ok: true, already: false, changed: false, doc, counts, changes };
  }

  applyMigration(initiatives) {
    const plan = this.migrationPlan(initiatives);
    if (!plan.ok || plan.already) return plan;
    const at = nowIso(this.now());
    if (!plan.counts.linksRead) {
      this.doc = { ...plan.doc, migratedFrom: { at, initiatives: plan.counts.initiatives, links: 0 } };
      return { ...plan, changed: false };
    }
    this.doc = { ...plan.doc, migratedFrom: { at, initiatives: plan.counts.initiatives, links: plan.counts.linksRead } };
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the links migration was not saved: ${wrote.error}` };
    }
    this.log(
      `links: migrated ${plan.counts.linksRead} link${plan.counts.linksRead === 1 ? "" : "s"} from ${plan.counts.initiatives} initiative${plan.counts.initiatives === 1 ? "" : "s"} - ${plan.counts.created} created, ${plan.counts.updated} updated, ${plan.counts.memberships} membership${plan.counts.memberships === 1 ? "" : "s"} added`,
    );
    return { ...plan, changed: true, file: this.file };
  }

  // THE INITIATIVES TAB'S OWN FOUR WRITES, in its vocabulary (`title`, not `name`), so its routes and pane did not
  // have to learn a second shape. They delegate here when the panel wires the registry; a fixture without one keeps
  // the legacy per-record list (see lib/initiatives.js).
  //
  // THE PANE'S OWN SHAPE CARRIES `order`. The section is an ordered list and its arrows read a row's position, so the
  // answers to its add and its edit name the position the membership has in that initiative - read back from the
  // record, never invented by the caller.
  withOrder(view, initiativeId) {
    const id = String(initiativeId || "");
    const member = id ? (view.initiatives || []).find((m) => m.id === id) : null;
    return { ...view, order: member && member.order != null ? member.order : null };
  }

  addToInitiative(args = {}) {
    const out = this.add({ ...args, name: args.name !== undefined ? args.name : args.title });
    if (out.ok && out.link) return { ...out, link: this.withOrder(out.link, args.initiative) };
    return out;
  }

  editForInitiative({ initiative = "", link = "", title = undefined, name = undefined, description = undefined, url = undefined, kind = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const rec = this.doc.links.find((l) => l.id === String(link || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such link: ${link || "(none)"}` };
    if (!rec.initiatives.some((m) => m.id === String(initiative || ""))) {
      return { ok: false, notFound: true, error: `that link is not filed under initiative ${initiative || "(none)"}` };
    }
    const out = this.amend({ id: rec.id, name: name !== undefined ? name : title, description, url, kind, by });
    if (out.ok && out.link) {
      // THE PANE'S FIELD IS CALLED `title`. The registry's is `name` (the board-wide row's word); this translation is
      // the whole point of this delegate, so the pane's own status line and the route's `fields` keep the vocabulary
      // their callers already read.
      return { ...out, fields: (out.fields || []).map((f) => (f === "name" ? "title" : f)), link: this.withOrder(out.link, initiative) };
    }
    return out;
  }

  // Remove one initiative's chip. The record stays, because a reference may belong to another initiative or to none;
  // only `archive` takes a link out of the board.
  deleteForInitiative({ initiative = "", link = "", by = "reader" } = {}) {
    return this.detach({ initiative, link, by });
  }
}

// THE BOOT-TIME MIGRATION, in the order the reader asked for: a DRY RUN that logs the counts and every row it would
// change, then the apply. It is safe on every boot - `migratedFrom` makes the second pass a no-op, and a file that
// cannot be read is reported and left alone rather than replaced.
export function migrateLinksOnBoot({ links = null, initiatives = null, log = () => {} } = {}) {
  if (!links || typeof links.migrationPlan !== "function" || !initiatives) {
    return { ok: false, refused: "no-store", error: "no links store is configured" };
  }
  let plan;
  try {
    plan = links.migrationPlan(initiatives);
  } catch (err) {
    const error = String((err && err.message) || err);
    log(`links: migration not run - the plan threw (${error})`);
    return { ok: false, error };
  }
  if (!plan.ok) {
    log(`links: migration not run - ${plan.error || "the links store could not be read"}`);
    return plan;
  }
  if (plan.already) return { ok: true, already: true, changed: false, counts: null };
  const c = plan.counts;
  log(
    `links: migration dry run - ${c.initiatives} initiative${c.initiatives === 1 ? "" : "s"}, ${c.linksRead} link${c.linksRead === 1 ? "" : "s"} read: ${c.created} to create, ${c.updated} to take newer wording, ${c.memberships} membership${c.memberships === 1 ? "" : "s"} to add, ${c.duplicates} duplicate${c.duplicates === 1 ? "" : "s"}, ${c.skipped} skipped`,
  );
  for (const change of plan.changes) {
    log(`links: would ${change.action} "${change.name}" ${change.url} for ${(change.initiatives || []).join(", ")}`);
  }
  const out = links.applyMigration(initiatives);
  if (out && out.ok && out.changed) return { ...out, plan };
  if (out && out.ok) return { ...out, plan };
  log(`links: migration did not complete - ${out?.error || "the store refused the write"}`);
  return out || { ok: false, error: "the migration answered nothing" };
}
