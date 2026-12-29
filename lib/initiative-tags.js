// THE BOARD'S TAGS: one small vocabulary for every row the panel tags - an initiative AND a link - in a state file of
// its own, `tags.json`, beside `initiatives.json`.
//
// THE NAME ON DISK IS PART OF THE CONTRACT (queue row 1584). The registry was born `initiative-tags.json`, when only an
// initiative could carry a tag. 3.54.0 made it board-wide - one store behind /api/initiatives/tags and
// /api/links/tags - and the old name then told the next reader that the links' tags lived somewhere they do not. It is
// `tags.json` now, and the old file is READ as a migration rather than renamed: while `tags.json` is absent the old one
// is loaded, the first write lands in `tags.json` carrying every tag the old file held, and the old file is left
// untouched as the backup. `readFileOf` is the read rule; `save` is the one path a write ever takes.
//
// THE MODULE KEEPS ITS HISTORICAL FILE NAME, and that is a deliberate second-best. `lib/initiative-tags.js` is imported
// by the composition root (server.js) and by two route prefixes, so renaming the module is a repo-wide sweep with its
// own blast radius (five modules, four test files, a verify tool and package.json) rather than a side effect of
// renaming a store. The header above is what a reader sees first; the class keeps its exported name for the same
// reason. A module rename is its own row, and it was not this one.
//
// WHY A REGISTRY AND NOT TEXT ON THE CARD. A tagged row's tags have to survive a rename of the tag itself: the reader
// types "SSO" on twelve cards and then decides the chip should read "sso" or the name should be "Okta sign-in", and
// every card and every saved filter has to follow in one write. That is only possible if a card stores an ID and the
// words live in one place, which is what this file is: `tags.json`, beside `initiatives.json`, holding
//
//   { id, ident, name, description, color, createdAt }
//
// `id` is the panel's to hand out and never the caller's (two readers cannot collide, and a reload does not depend on
// remembering one). `ident` is the short text the chip draws - 2 to 6 letters or digits, UNIQUE CASE-INSENSITIVELY, so
// "SSO" and "sso" cannot both exist and a filter cannot silently mean two different tags. `name` is the full word the
// ident stands for (cap 40), `description` what the tag means when the reader needs reminding (cap 200), `color` one
// of a FIXED palette of ten dark-theme names (TAG_PALETTE) - a name, not a hex, so the sheet owns the actual colour
// and a palette change is one CSS block rather than a migration. `createdAt` is the SERVER's clock: a caller that
// posts one is ignored, the same way an initiative's stamps are.
//
// THE CAPS REFUSE RATHER THAN TRUNCATE, in the manner lib/initiatives.js already uses for titles and descriptions:
// an ident that breaks the rule, a name past its cap, a description past its cap and a colour outside the palette all
// answer `{ ok: false, error }` naming the rule and the size given. A chip that silently lost the tail of its name is
// a tag the reader cannot find again.
//
// THE STORE IS REFUSED, NOT REPAIRED. A file that exists and cannot be read is reported (`readable: false` with the
// sentence and the path), every write is refused with that same sentence, and the bytes stay exactly as they are -
// starting from `{ tags: [] }` would delete every tag on the board the first time an assistant wrote one.
//
// DELETING IS THE CALLER'S TWO-STEP, because only the caller can see the initiatives. `remove` takes the initiatives
// that carry the tag (`carried`) and refuses while that list is non-empty unless `confirm` is set; the count in its
// refusal is what the reader's confirm names. Taking the id off every initiative is `Initiatives.dropTag` - one save
// over the initiative document - and the route composes the two, exactly as the archive route composes the wave fold
// with the initiative store.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const INITIATIVE_TAGS_VERSION = 1;
// THE STORE'S NAME, and the name it was born with. The old file is NEVER deleted: it is the backup a read migration
// leaves behind, and it is also what a second panel that has not restarted yet is still reading.
export const TAGS_FILENAME = "tags.json";
export const LEGACY_TAGS_FILENAME = "initiative-tags.json";
export const TAG_IDENT_MIN = 2;
export const TAG_IDENT_MAX = 6;
export const TAG_NAME_MAX = 40;
export const TAG_DESCRIPTION_MAX = 200;
// The rule as a string as well as a RegExp: the pane's create form prints it beside the field, and the route's refusal
// quotes it, so the door and the label cannot say two different things.
export const TAG_IDENT_RULE = "^[A-Za-z0-9]{2,6}$";
const IDENT_RE = new RegExp(TAG_IDENT_RULE);

// THE TEN. A fixed list, in the order the picker draws them: a dark-theme palette where every entry is legible on the
// panel's #0d1117 surface and distinguishable from the count chips beside it. One of these names is what a tag stores;
// public/style.css owns the colour each name paints.
export const TAG_PALETTE = Object.freeze([
  { id: "slate", label: "slate" },
  { id: "red", label: "red" },
  { id: "amber", label: "amber" },
  { id: "olive", label: "olive" },
  { id: "green", label: "green" },
  { id: "teal", label: "teal" },
  { id: "sky", label: "sky" },
  { id: "blue", label: "blue" },
  { id: "violet", label: "violet" },
  { id: "pink", label: "pink" },
]);
export const TAG_COLOR_IDS = Object.freeze(TAG_PALETTE.map((c) => c.id));
export const DEFAULT_TAG_COLOR = TAG_PALETTE[0].id;

const nowIso = (now = Date.now()) => new Date(now).toISOString();
const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) : t;
};
// A name and an ident are one line; the description keeps its paragraphs like an initiative's, so only runs of spaces
// are collapsed.
const cleanLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const cleanDescription = (s) => String(s ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();

export function newTagId(now = Date.now(), rand = Math.random) {
  return `tag_${now.toString(36)}_${rand().toString(36).slice(2, 8)}`;
}

// WHAT A CALLER MAY POST, CHECKED. One function for create and rename so the two doors cannot disagree about the
// caps, and it is pure so the store's tests can ask it without a file. Absent fields are not checked here - rename
// validates only the halves it was given - and `null` is how this returns a refusal.
export function validateTag({ ident, name, description, color } = {}) {
  const id = cleanLine(ident);
  if (!id) {
    return { ok: false, field: "ident", error: `a tag needs an ident - ${TAG_IDENT_MIN} to ${TAG_IDENT_MAX} letters or digits, the short text its chips draw` };
  }
  if (!IDENT_RE.test(id)) {
    const why =
      id.length < TAG_IDENT_MIN || id.length > TAG_IDENT_MAX
        ? `is ${id.length} character${id.length === 1 ? "" : "s"}`
        : "holds a character other than A-Z, a-z or 0-9";
    return { ok: false, field: "ident", error: `a tag ident is ${TAG_IDENT_MIN} to ${TAG_IDENT_MAX} letters or digits - "${clip(id, 40)}" ${why}` };
  }
  const full = cleanLine(name);
  if (!full) return { ok: false, field: "name", error: "a tag needs a name - the full word its ident stands for, so a chip reads as shorthand rather than as a code" };
  if (full.length > TAG_NAME_MAX) {
    return { ok: false, field: "name", error: `a tag name is at most ${TAG_NAME_MAX} characters - this one is ${full.length}; shorten it, because the ident is what the chip draws` };
  }
  const desc = cleanDescription(description);
  if (desc.length > TAG_DESCRIPTION_MAX) {
    return { ok: false, field: "description", error: `a tag description is at most ${TAG_DESCRIPTION_MAX} characters - this one is ${desc.length}; trim it or leave it empty` };
  }
  const paint = String(color ?? "").trim().toLowerCase() || DEFAULT_TAG_COLOR;
  if (!TAG_COLOR_IDS.includes(paint)) {
    return { ok: false, field: "color", error: `a tag colour is one of ${TAG_COLOR_IDS.join(", ")} - "${clip(color, 20)}" is not one of them` };
  }
  return { ok: true, tag: { ident: id, name: full, description: desc, color: paint } };
}

// The one shape a stored tag has, read through this so a hand edit cannot put an object where the page expects a
// string. A record with no id, no ident or no name is dropped - those three are what a chip draws - and an unknown
// colour falls back to the palette's first name rather than painting nothing (the palette is a rule for WRITES).
function pickTag(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  const ident = clip(raw.ident, TAG_IDENT_MAX);
  const name = clip(raw.name, TAG_NAME_MAX);
  if (!id || !ident || !name) return null;
  const color = String(raw.color ?? "").trim().toLowerCase();
  return {
    id,
    ident,
    name,
    description: clip(raw.description, TAG_DESCRIPTION_MAX),
    color: TAG_COLOR_IDS.includes(color) ? color : DEFAULT_TAG_COLOR,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : null,
  };
}

// WHAT THE PANE DRAWS AND THE ROUTE ANSWERS: the tags oldest first (a new tag lands at the end of the row), the
// palette, and the caps the form prints. The store's own status travels with it so a tab can say the file cannot be
// read without a second request.
export function tagsView(tags) {
  const status = tags.statusOf();
  return {
    // WHERE THE REGISTRY LIVES, which is the new name even while a migration is pending: `source` says which file this
    // read came from, and `pendingMigration` says the new file is not created yet. A reader who opens `file` and finds
    // nothing has one sentence of state to explain it rather than a mystery.
    file: status.file,
    source: status.source,
    pendingMigration: status.pendingMigration,
    found: status.found,
    readable: status.readable,
    error: status.error,
    at: status.at,
    tags: tags.list(),
    palette: TAG_PALETTE.map((c) => ({ id: c.id, label: c.label })),
    caps: { identMin: TAG_IDENT_MIN, identMax: TAG_IDENT_MAX, name: TAG_NAME_MAX, description: TAG_DESCRIPTION_MAX, colors: TAG_COLOR_IDS.slice() },
    identRule: TAG_IDENT_RULE,
  };
}

export class InitiativeTags {
  constructor({ file = null, legacyFile = null, log = () => {}, now = () => Date.now() } = {}) {
    this.file = file ? String(file) : null;
    // THE OLD NAME, DERIVED FROM THE NEW ONE. `file` is where the registry lives and where every write lands; the legacy
    // name is its sibling, read only while `file` does not exist yet (readFileOf). Deriving it here keeps the
    // composition root unchanged - server.js still hands over one path - and an explicit `legacyFile` is there for a
    // test or a caller that configures both halves itself. A caller whose PRIMARY file is already the old name gets no
    // fallback: it would be the same path twice.
    this.legacyFile = legacyFile
      ? String(legacyFile)
      : this.file && path.basename(this.file) !== LEGACY_TAGS_FILENAME
        ? path.join(path.dirname(this.file), LEGACY_TAGS_FILENAME)
        : null;
    this.log = log;
    this.now = now;
    this.doc = { tags: [] };
    this.status = { found: false, readable: true, error: null, at: null, source: null, pendingMigration: false };
    this.stamp = null;
  }

  // One status shape everywhere: `file` is where the registry lives (and where a write would land), `source` is the file
  // this read came from - the old name while a migration is pending - and `pendingMigration` says the new file does not
  // exist yet, so the next write is the one that creates it.
  setStatus({ found, readable, error = null, at = null, source = null, pendingMigration = false }) {
    this.status = { found, readable, error, at, source, pendingMigration };
    return this.status;
  }

  // The stamp of ONE file, or `absent` when it is not there. A read has to notice both names: the new file written by
  // another process, and the old one appearing or changing while a migration is still pending.
  stampOfOne(file) {
    if (!file) return "absent";
    try {
      const st = statSync(file);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return "absent";
    }
  }

  stampOf() {
    if (!this.file) return "no-file";
    return `${this.stampOfOne(this.file)}|${this.stampOfOne(this.legacyFile)}`;
  }

  // WHICH FILE A READ OPENS, in the order the migration needs. The new file wins the moment it exists: after the first
  // write it is the store and the old file is a backup nobody reads again. Only while `tags.json` is ABSENT does the old
  // name get read, and then its tags are in memory and the next `save` writes them into `tags.json` - the migration IS
  // the write, so there is no half-migrated file on disk and no window where a reader sees the vocabulary empty.
  // A file that exists and cannot be read is never skipped in favour of the other one: the store's refusal rule wins.
  readFileOf() {
    if (this.file && existsSync(this.file)) return { path: this.file, pendingMigration: false };
    if (this.legacyFile && existsSync(this.legacyFile)) return { path: this.legacyFile, pendingMigration: true };
    return null;
  }

  // A missing file is the normal first-run answer (no tags, nothing to repair). A file that exists and cannot be read
  // is the one answer that is NOT "empty": every write is refused until the reader fixes it.
  load({ fresh = false } = {}) {
    if (!this.file) {
      this.setStatus({ found: false, readable: true });
      this.doc = { tags: [] };
      return this;
    }
    const stamp = this.stampOf();
    if (!fresh && stamp && stamp === this.stamp) return this;
    this.stamp = stamp;
    const read = this.readFileOf();
    if (!read) {
      this.setStatus({ found: false, readable: true });
      this.doc = { tags: [] };
      return this;
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(read.path, "utf8"));
    } catch (err) {
      this.setStatus({ found: true, readable: false, error: String((err && err.message) || err), source: read.path, pendingMigration: read.pendingMigration });
      this.doc = { tags: [] };
      return this;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      this.setStatus({ found: true, readable: false, error: "the file does not hold an object", source: read.path, pendingMigration: read.pendingMigration });
      this.doc = { tags: [] };
      return this;
    }
    const tags = [];
    const seen = new Set();
    for (const rec of Array.isArray(raw.tags) ? raw.tags : []) {
      const picked = pickTag(rec);
      if (!picked || seen.has(picked.id)) continue;
      seen.add(picked.id);
      tags.push(picked);
    }
    // Oldest first, and a record with no clock keeps the place the file gave it - a hand-edited file is not reordered
    // under the reader for a stamp it never had.
    tags.sort((a, b) => {
      if (a.createdAt && b.createdAt) return String(a.createdAt).localeCompare(String(b.createdAt));
      if (a.createdAt) return -1;
      if (b.createdAt) return 1;
      return 0;
    });
    this.setStatus({
      found: true,
      readable: true,
      at: typeof raw.savedAt === "string" ? raw.savedAt : null,
      source: read.path,
      pendingMigration: read.pendingMigration,
    });
    this.doc = { tags };
    return this;
  }

  statusOf() {
    this.load();
    const { found, readable, error, at, source, pendingMigration } = this.status;
    return { file: this.file, found, readable, error, at, source: source || null, pendingMigration: Boolean(pendingMigration) };
  }

  list() {
    this.load();
    return this.doc.tags.slice();
  }

  byId(id) {
    this.load();
    const want = String(id ?? "");
    return this.doc.tags.find((t) => t.id === want) || null;
  }

  // The ident is unique whatever the case, so the LOOKUP is too: "sso" and "SSO" are one tag.
  byIdent(ident) {
    this.load();
    const want = String(ident ?? "").trim().toLowerCase();
    if (!want) return null;
    return this.doc.tags.find((t) => t.ident.toLowerCase() === want) || null;
  }

  // The one gate every write goes through: an unreadable store is a refusal with the file and the reason, and the
  // bytes stay where they are.
  refuse() {
    const status = this.statusOf();
    if (!status.readable) {
      // THE FILE NAMED IS THE ONE THAT COULD NOT BE READ, which during a pending migration is the OLD one: a reader who
      // is told `tags.json` is unreadable when it does not even exist would go looking in the wrong place.
      const where = status.source || status.file;
      return {
        ok: false,
        refused: "unreadable",
        file: status.file,
        source: status.source,
        pendingMigration: status.pendingMigration,
        error: `${where || "the tag registry"} could not be read (${status.error || "unknown error"}) - it was NOT overwritten. Fix or move that file, then try again: every tag on the board lives in it.`,
      };
    }
    return null;
  }

  // THE ONE PATH A WRITE TAKES: `this.file`, always, and nothing else. The old name is never written and never
  // renamed - a write while a migration is pending is itself the migration, because `doc.tags` already holds what the
  // old file answered (`load` read it) and the new body carries those tags plus whatever this write changed. The old
  // file stays byte-identical, which is what makes it a backup rather than a second copy that drifts.
  save() {
    if (!this.file) return { ok: false, error: "no tag registry file is configured" };
    const seededFrom = this.status.pendingMigration ? this.status.source : null;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const body = { version: INITIATIVE_TAGS_VERSION, savedAt: nowIso(this.now()), tags: this.doc.tags };
      const tmp = `${this.file}.tmp-${process.pid}`;
      writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, "utf8");
      renameSync(tmp, this.file);
      this.stamp = this.stampOf();
      this.setStatus({ found: true, readable: true, at: body.savedAt, source: this.file, pendingMigration: false });
      if (seededFrom && seededFrom !== this.file) {
        this.log(`initiative-tags: migrated ${seededFrom} into ${this.file} (${this.doc.tags.length} tag${this.doc.tags.length === 1 ? "" : "s"} in the new file, the old file left in place)`);
      }
      return { ok: true, file: this.file, migratedFrom: seededFrom };
    } catch (err) {
      const error = String((err && err.message) || err);
      this.log(`initiative-tags: could not write ${this.file} (${error})`);
      return { ok: false, error };
    }
  }

  create({ ident = "", name = "", description = "", color = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const checked = validateTag({ ident, name, description, color });
    if (!checked.ok) return checked;
    const clash = this.byIdent(checked.tag.ident);
    if (clash) {
      return { ok: false, duplicate: true, field: "ident", error: `a tag already uses the ident "${clash.ident}" (${clash.name}) - idents are unique whatever the case` };
    }
    const tag = { id: newTagId(this.now()), ...checked.tag, createdAt: nowIso(this.now()) };
    this.doc.tags = [...this.doc.tags, tag];
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the tag was not saved: ${wrote.error}` };
    }
    this.log(`initiative-tags: created "${tag.ident}" (${tag.name}) as ${String(by || "reader")}`);
    return { ok: true, changed: true, tag, file: this.file };
  }

  // ONE ENTRY EDITED, so every card and every saved filter follows without touching one of them: the cards store ids.
  rename({ id = "", ident = undefined, name = undefined, description = undefined, color = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const cur = this.byId(id);
    if (!cur) return { ok: false, notFound: true, error: `no such tag: ${String(id || "(none)")}` };
    if (ident === undefined && name === undefined && description === undefined && color === undefined) {
      return { ok: false, error: "nothing to change: send an ident, a name, a description, a colour, or several" };
    }
    const checked = validateTag({
      ident: ident === undefined ? cur.ident : ident,
      name: name === undefined ? cur.name : name,
      description: description === undefined ? cur.description : description,
      color: color === undefined ? cur.color : color,
    });
    if (!checked.ok) return checked;
    const clash = this.byIdent(checked.tag.ident);
    if (clash && clash.id !== cur.id) {
      return { ok: false, duplicate: true, field: "ident", error: `a tag already uses the ident "${clash.ident}" (${clash.name}) - idents are unique whatever the case` };
    }
    const fields = ["ident", "name", "description", "color"].filter((f) => checked.tag[f] !== cur[f]);
    if (!fields.length) return { ok: true, changed: false, tag: cur, file: this.file };
    const next = { ...cur, ...checked.tag };
    this.doc.tags = this.doc.tags.map((t) => (t.id === cur.id ? next : t));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the change was not saved: ${wrote.error}` };
    }
    this.log(`initiative-tags: renamed "${cur.ident}" to "${next.ident}" (${fields.join(" and ")}) as ${String(by || "reader")}`);
    return { ok: true, changed: true, tag: next, fields, file: this.file };
  }

  // DELETE, WITH THE INITIATIVES IN VIEW. `carried` is every initiative that still carries this id, as `{ id, title }`
  // (the route reads it from the initiative store). A carried tag refuses unless `confirm` is set, and the refusal's
  // sentence NAMES THE COUNT - that is the sentence the reader's confirm repeats. Confirmed, the entry goes; the ids
  // leave the initiatives through `Initiatives.dropTag`, which the route calls right after.
  //
  // `carriedLinks` IS THE LINK SIDE OF THE SAME QUESTION (queue row 1580). A link may carry a tag NO initiative carries
  // - the registry is board-wide - so a delete refused by initiatives alone would drop a tag the Links tab is using.
  // The two lists are counted and named separately, because "taken off 3 links" and "taken off 2 initiatives" are
  // different writes and the reader needs to know which rows will change.
  remove({ id = "", confirm = false, carried = [], carriedLinks = [], by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const cur = this.byId(id);
    if (!cur) return { ok: false, notFound: true, error: `no such tag: ${String(id || "(none)")}` };
    const users = Array.isArray(carried) ? carried.filter(Boolean) : [];
    const linkUsers = Array.isArray(carriedLinks) ? carriedLinks.filter(Boolean) : [];
    if ((users.length || linkUsers.length) && !confirm) {
      const names = users.slice(0, 3).map((i) => `"${String(i.title || i.id || "")}"`);
      const list = names.join(", ") + (users.length > 3 ? ` and ${users.length - 3} more` : "");
      const linkNames = linkUsers.slice(0, 3).map((l) => `"${String(l.title || l.url || l.id || "")}"`);
      const linkList = linkNames.join(", ") + (linkUsers.length > 3 ? ` and ${linkUsers.length - 3} more` : "");
      const where = [
        users.length ? `${users.length} initiative${users.length === 1 ? "" : "s"} (${list})` : "",
        linkUsers.length ? `${linkUsers.length} link${linkUsers.length === 1 ? "" : "s"} (${linkList})` : "",
      ].filter(Boolean);
      return {
        ok: false,
        refused: "carried",
        carried: users.length,
        carriedLinks: linkUsers.length,
        initiatives: users.map((i) => ({ id: String(i.id || ""), title: String(i.title || "") })),
        links: linkUsers.map((l) => ({ id: String(l.id || ""), title: String(l.title || ""), url: String(l.url || "") })),
        error: `the tag "${cur.ident}" is on ${where.join(" and ")} - deleting it takes it off every one of them; confirm to delete it`,
      };
    }
    this.doc.tags = this.doc.tags.filter((t) => t.id !== cur.id);
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the delete was not saved: ${wrote.error}` };
    }
    const units = [
      users.length ? `${users.length} initiative${users.length === 1 ? "" : "s"}` : "",
      linkUsers.length ? `${linkUsers.length} link${linkUsers.length === 1 ? "" : "s"}` : "",
    ].filter(Boolean);
    this.log(`initiative-tags: deleted "${cur.ident}" (${cur.name})${units.length ? ` from ${units.join(" and ")}` : ""} as ${String(by || "reader")}`);
    return { ok: true, changed: true, deleted: cur, carried: users.length, carriedLinks: linkUsers.length, file: this.file };
  }
}
