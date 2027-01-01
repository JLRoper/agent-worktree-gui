// INITIATIVES: the big pieces of work, and which worktrees are behind each one.
//
// An initiative is a title, a description, and the worktrees that belong to it. Nothing about it is enforced: a tree
// with no initiative is the normal case, one initiative may span several projects and several assistants, and the
// board still does exactly what it did before for a fleet with no initiatives at all.
//
// WHY A SIDE STORE, KEYED BY TREE PATH. The board's rows are rebuilt from git on every scan: `store.putRow` replaces
// a row wholesale, and a scan knows nothing about a title somebody typed into the panel. A fact written onto a row
// therefore survives until the next scan and no longer. So the membership lives here, in one JSON document beside the
// panel's other state (lib/paths.js `initiativesFile`), keyed by the tree's path - the one spelling a scan and the
// reader both have - and is OVERLAID onto the rows on every read (server.js `withInitiatives`, `rowExtras`), exactly
// the way the lock and the assistant owner are.
//
// A TREE MAY BE IN MORE THAN ONE INITIATIVE. The chart column says "a row's initiatives", and there is no rule in the
// brief that would make the second one wrong: an SSO migration and a release-readiness push can share a tree. The
// record for a tree is therefore a LIST of initiative ids, and moving a tree asks about one (tree, initiative) pair.
//
// THE WRITE RULE, and the reason this module is not a two-line read-modify-write: a store that cannot be read is
// NEVER overwritten. A corrupt or unreadable file is reported to the reader (`readable: false`, with the sentence and
// the path), every write is refused with that same sentence, and the bytes on disk are left exactly as they were so
// the reader can fix or salvage them. Silently starting from `{}` would delete every initiative on the board the
// first time an agent wrote one, and the reader would have no way to tell that from "the feature did nothing".
//
// A REFUSED WRITE IS A STATUS, NOT AN EXCEPTION, for every caller: the route answers 409 with the sentence, the
// page draws it beside the form, and a test asserts the file did not move. The mutators below also never throw on a
// validation failure (an empty title, an unknown id) - they return `{ ok: false, error }` - so one shape covers every
// refusal and no caller has to guess which half of the API throws.
//
// ORDER IS A FIELD ON THE RECORD (`order`, 1-based). The tab draws the reader's order and moves one card a place at a
// time; the numbers are seeded from the list AS IT STANDS the first time anything moves, so a store written before the
// field existed lists exactly as it did and only the moved card changes place. A record that carries no order is
// placed by its createdAt - after the ordered ones, newest first, and the whole list falls back to that older rule
// when nothing is numbered yet. Archived records keep their number, because the number is what Restore returns them to.
//
// ARCHIVED IS A STATE, NOT A DELETE (`archivedAt`/`archivedBy`). Every tree record, every wave and every task link is
// left exactly as it was: what changes is that `initiativeList`, `index` and the tab stop drawing it, so no chart chip,
// count or lane names an initiative the reader has put away. The liveness rule that decides whether it may be put away
// is NOT here - it is the wave fold's own (lib/waves.js `waveMemberOpen`/`waveIsOpen`), applied by the route that
// holds the waves and the queues, so the archive refusal and the wave drive cannot disagree about what "open" means.
// THE NOTES ARE AN APPEND-ONLY LOG, and the one place an initiative remembers anything. A title and a description
// are the reader's summary of the work; they cannot hold what the work LEARNS - the ticket that started it, the pull
// request that shipped a slice, the version it first went out in, the decision that closed a fork. Those facts
// outlive the worktree that produced them, so they are written on the initiative itself, in order, and never
// overwritten. Each entry carries `at` and `by` because two kinds of writer share this log: the reader types a note,
// and an assistant logs one from a turn - an entry with no author is a note nobody can trust six weeks later.
//
// LINKS ARE THE POINT. The reader keeps Jira, Bitbucket and GitHub references per initiative, so a note whose whole
// text is one http(s) URL is stored as `kind: "link"` with its `host` (jira / bitbucket / github / other) recorded at
// write time. The host is read from the URL's HOSTNAME, never from its path: a wiki page that happens to mention
// "jira" is not a Jira reference, and a hand-edited file cannot claim one either (the picker recomputes it). A link
// also carries a `label` the reader may set, and the log DEDUPES BY URL: the same ticket pasted five times is one
// row, because five copies of one ticket is noise rather than memory. The dedupe key is the URL with the fragment
// dropped and a trailing slash removed, so the two spellings a browser copies are one key.
//
// AN EDIT DOES NOT REWRITE THE AUTHOR. `addNote`/`editNote`/`deleteNote` are the three writes the routes expose; an
// edit stamps `editedAt`/`editedBy` beside the original `at`/`by` instead of replacing them, and a delete removes
// the row outright (the panel's own log keeps who did what, at the route's log line). Adding or editing a note
// deliberately does NOT touch `updatedAt`, `order` or the initiative's history: the notes are a log BESIDE the
// record, not an edit of the words, and an assistant logging a ticket id must not make a card jump to the top of the
// reader's ordered list or write a history event about a change nobody made to the map.
//
// THE CAPS REFUSE RATHER THAN TRUNCATE. The title and the description clip at their caps because they are summaries
// the reader can see being cut; a note is memory, and silently dropping the tail of a remembered decision is worse
// than saying no. `NOTE_TEXT_MAX` characters, `NOTE_LABEL_MAX` for a label, `NOTE_URL_MAX` for a link, and
// `NOTES_MAX` entries per initiative - every over-cap write answers `{ ok: false, error }` naming the cap and the
// size it was given. The oldest note is never trimmed to make room for a new one.
//
// TAGS ARE IDS, NEVER TEXT (`tagIds`). An initiative carries the ids of the tags in the board's registry
// (lib/initiative-tags.js, `initiative-tags.json`), and nothing else: that is what makes renaming a tag follow every
// card and every saved filter in one write, and what stops two cards saying "SSO" and "sso" about the same tag. An
// initiative may carry as many as the reader wants - there is no cap, because a tag is a word about the work rather
// than a field with a budget. A write that names an id the registry does not hold is refused BY NAME (`no such tag:
// tag_…`), never silently dropped; `undefined` leaves the list alone and `[]` clears it. A record with no `tagIds`
// reads as none, which is the whole representation of an untagged initiative. The ids leave a deleted tag's
// initiatives through `dropTag` below - one save over this document, so the registry's two-step delete cannot leave
// half the cards saying a tag that no longer exists.
//
// THE TAG HALF IS ITS OWN FILE SINCE ROW 519. lib/initiative-tag-ops.js holds the two operations a tag delete needs -
// carriersOfTag, the list a refusal counts, and dropTag, the one save that takes a deleted id off every card (the
// module-separation plan's entry 20). They are methods of Initiatives, so the cut is a prototype layer: the base
// class InitiativeTagOps carries them verbatim and this class extends it. Every name this module published before
// the cut is still published here, and `this.carriersOfTag` / `this.dropTag` resolve through the chain, so no caller
// changed. The card measures 765-1,011 for the cut; the section measured on this base is 765-805, because its own
// "what moves" sentence names only those two methods. The write-side tag check (tagIdsRefusal) stays with create and
// update, the writers that call it.
//
// THE ORDER HALF IS ITS OWN FILE SINCE ROW 520. lib/initiative-order.js holds the reader's order and the two archived
// writes that keep a card's number - reorder, archive and restore (the module-separation plan's entry 20). They are
// methods of Initiatives, so the cut is a second prototype layer: the base class InitiativeOrder carries them
// verbatim and this class extends it. Every name this module published before the cut is still published here, and
// `this.reorder` / `this.archive` / `this.restore` resolve through the chain, so no caller changed. `nowIso` moved
// with the block and is imported back, so the store's other writers read the one definition from its new home.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

// The order methods are imported back as a base class: this module composes them onto Initiatives.prototype by
// extending it, and does NOT re-export the class, which was never on this module's surface. `nowIso` moved with
// the order block and is imported back, so the store's own writers keep the one definition.
import { InitiativeOrder, nowIso } from "./initiative-order.js";
// THE DEAD-TREE RULE (queue row 1236): one liveness test and one plan for this shape, shared with the panel's slow
// pass and `tools/stale-store-scrub.mjs`.
import { planStore } from "./stale-store-scrub.js";

export const INITIATIVES_VERSION = 1;
export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 2000;
// The note log's caps: a note is memory rather than a summary, so these REFUSE (see the header) where the title and
// the description clip. NOTES_MAX bounds one document the reader can still open and read; when it is full the write
// names the cap and says to delete one, because dropping the oldest entry would drop the oldest memory.
export const NOTE_TEXT_MAX = 1000;
export const NOTE_LABEL_MAX = 80;
export const NOTE_URL_MAX = 2048;
export const NOTES_MAX = 200;
// The four host names a link can carry. `other` is the honest answer for anything that is not one of the three the
// reader keeps references in, not a guess at what the URL meant.
export const NOTE_HOSTS = ["jira", "bitbucket", "github", "other"];

// THE LINKS SECTION'S CAPS (the Initiatives tab's Links fold). A link is a reference the whole initiative keeps, so
// these REFUSE like the note log's: an over-cap write answers `{ ok: false, error }` naming the cap, and the page prints
// the store's sentence instead of trimming the row. `LINKS_MAX` bounds one document a reader can still open and read.
export const LINK_TITLE_MAX = 120;
export const LINK_DESCRIPTION_MAX = 500;
export const LINK_URL_MAX = 2048;
export const LINKS_MAX = 100;
// THE FOUR KINDS, in the order the pane draws its chips. `unknown` is a real answer - an http(s) URL the classifier
// could not place - and it is a prompt to fix the URL rather than a resting place. Every write requires one of these
// four by name: a missing kind and a foreign kind are both refused, because the client's pre-fill is a convenience
// and this list is the guard.
export const LINK_KINDS = ["ticket", "documentation", "pull request", "unknown"];
// A fleet is bounded by its worktrees; this only stops a runaway file. Initiatives themselves are never capped (the
// reader can create as many as the work has pieces), so only the tree index has a number.
export const TREES_MAX = 4000;
// How many events one initiative keeps. A history is a memory of who changed the map, not an audit trail that has to
// hold everything: the oldest events fall off, and the store stays a document a reader can open and read.
export const HISTORY_MAX = 80;


// The key a tree is stored under: forward slashes, no trailing slash, lower case. This is the same normalisation
// lib/locks.js, lib/todos.js and lib/review-inbox.js use, and it is what makes a scan's path and a reader's path one
// key on Windows. The ORIGINAL spelling is kept on the record for display, never used for matching.
export const normTreePath = (p) =>
  String(p ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();

// What the panel writes as the display path: forward slashes, the caller's case kept, no trailing slash.
export const displayTreePath = (p) => String(p ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "");

const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) : t;
};
// The description keeps its paragraphs (a reader writes one), so only runs of spaces are collapsed.
const cleanDescription = (s) => {
  const t = String(s ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
  return t.length > DESCRIPTION_MAX ? t.slice(0, DESCRIPTION_MAX) : t;
};

// The id is the panel's to hand out and never the caller's: an assistant creating an initiative posts a title, not a
// number, so two callers cannot collide and a reload does not depend on remembering one.
export function newInitiativeId(now = Date.now(), rand = Math.random) {
  return `init_${now.toString(36)}_${rand().toString(36).slice(2, 8)}`;
}

// A note's id is the panel's to hand out for the same reason an initiative's is: the reader and the assistant both
// post a sentence, and neither should have to invent a key. `at` is minted with it, so the log's order is the panel's
// clock rather than whatever a caller says the time is.
export function newNoteId(now = Date.now(), rand = Math.random) {
  return `note_${now.toString(36)}_${rand().toString(36).slice(2, 8)}`;
}

// A link's id, for the same reason: the page posts four fields, never a key. An id has to survive a reorder (the
// reorder names ids), so it is minted once and carried through every edit.
export function newLinkId(now = Date.now(), rand = Math.random) {
  return `link_${now.toString(36)}_${rand().toString(36).slice(2, 8)}`;
}

// A note keeps its paragraphs (a decision is often three lines) and loses only runs of spaces: the description's own
// cleaner, with the note cap. Reading a hand-edited file goes through the clipping form below, so a bad file cannot
// break the tab; the WRITES check the length and refuse before this is ever asked to cut.
const normaliseNoteText = (s) => String(s ?? "").split(String.fromCharCode(13, 10)).join(String.fromCharCode(10)).split(String.fromCharCode(9)).join(" ").replace(/ {2,}/g, " ").trim();
const cleanNoteText = (s) => {
  const t = normaliseNoteText(s);
  return t.length > NOTE_TEXT_MAX ? t.slice(0, NOTE_TEXT_MAX) : t;
};
// A label is one line, so runs of whitespace collapse (the title's own rule): a pasted tab must not make a table row
// jump. Like the text, it is checked against its cap by the writes and clipped only when a file is read.
const normaliseLabel = (s) => String(s ?? "").split(String.fromCharCode(9)).join(" ").replace(/ {2,}/g, " ").trim();

// A link is a note whose WHOLE text is one http(s) URL. Anything with words around it stays prose: a pasted URL is a
// reference, and a sentence that happens to contain one is a sentence - guessing between the two is how a note ends up
// filed as a link nobody can click.
export function noteUrlOf(text) {
  const t = String(text ?? "").trim();
  if (!/^https?:\/\/\S+$/i.test(t)) return null;
  try {
    const u = new URL(t);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname) return null;
    return t;
  } catch {
    return null;
  }
}

// Which reference system a link belongs to, read from its HOSTNAME. A self-hosted Jira is `jira.prog.sefl.com`, a
// self-hosted Bitbucket is `bitbucket.prog.sefl.com`, and GitHub is `github.com`: the substring is what covers all
// three without a list of every host the fleet uses. The path is deliberately not consulted - a wiki page at
// `/jira-notes` is not a Jira reference.
export function noteHostOf(url) {
  let host = "";
  try {
    host = new URL(String(url ?? "")).hostname.toLowerCase();
  } catch {
    return "other";
  }
  if (!host) return "other";
  if (host.includes("jira")) return "jira";
  if (host.includes("bitbucket")) return "bitbucket";
  if (host.includes("github")) return "github";
  return "other";
}

// The dedupe key: the URL a browser copies twice is one key. The scheme and host are already lower-cased by `URL`,
// the fragment is dropped (it names a heading, not a page) and a trailing slash is removed; the query is KEPT,
// because `?filter=10000` is a different view of a Jira board rather than the same ticket.
export function noteUrlKey(url) {
  try {
    const u = new URL(String(url ?? "").trim());
    u.hash = "";
    const pathname = u.pathname.replace(/\/+$/, "");
    return `${u.protocol}//${u.host}${pathname}${u.search}`;
  } catch {
    return String(url ?? "").trim();
  }
}

// The one shape a stored note has, read through this like every other field so a hand edit cannot put an object where
// the page expects a string. A note with no id, no time or no words is dropped: the log is read for those three facts.
function pickNote(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  const at = typeof raw.at === "string" ? raw.at : null;
  const text = cleanNoteText(raw.text);
  if (!id || !at || !text) return null;
  const by = String(raw.by || "reader");
  const kind = raw.kind === "link" ? "link" : "note";
  // An edit's stamps are the one optional pair, and they are kept only when both are strings: a half-stamp reads as
  // "somebody changed this and we do not know who", which is worse than the original author alone.
  const edited = typeof raw.editedAt === "string" && raw.editedBy ? { editedAt: raw.editedAt, editedBy: String(raw.editedBy) } : null;
  if (kind === "link") {
    // The url falls back to the text: a link is a reference, and a hand edit that dropped `url` is repaired rather
    // than turned into prose. The host is RECOMPUTED here, so the stored field can never disagree with the URL.
    const url = clip(raw.url || text, NOTE_URL_MAX);
    const note = { id, at, by, kind, text, url, host: noteHostOf(url), label: clip(raw.label, NOTE_LABEL_MAX) };
    return edited ? { ...note, ...edited } : note;
  }
  return edited ? { id, at, by, kind, text, ...edited } : { id, at, by, kind, text };
}

// One stored link, read through this like a note so a hand edit cannot put an object where the page expects a string.
// A link with no id or with a URL nobody can open is DROPPED - the section exists to be clicked, and a row that cannot
// open is not a row. A kind the vocabulary does not know reads as `unknown`, which the pane can still draw and the
// reader can still fix; every WRITE refuses that same input by name (see addLink).
const cleanLinkDescription = (s) => {
  const t = normaliseNoteText(s);
  return t.length > LINK_DESCRIPTION_MAX ? t.slice(0, LINK_DESCRIPTION_MAX) : t;
};
const normaliseKind = (s) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
function pickLink(raw, addedAt = null) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  const url = clip(raw.url, LINK_URL_MAX);
  if (!id || !noteUrlOf(url)) return null;
  const order = Number(raw.order);
  const kind = normaliseKind(raw.kind);
  return {
    id,
    title: clip(raw.title, LINK_TITLE_MAX),
    description: cleanLinkDescription(raw.description),
    url,
    kind: LINK_KINDS.includes(kind) ? kind : "unknown",
    order: Number.isInteger(order) && order > 0 ? order : null,
    // WHEN THE LINK WAS ADDED (row 1181). A row written by this store carries its own `createdAt`; a row written
    // before the field existed reads the CARD's own last change, passed in by `pickInitiative` - the closest honest
    // instant the file holds, never a made-up now. The value is stored on the row by the next save of this document,
    // so the backfill is written once and does not keep following the card afterwards.
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : addedAt,
  };
}

// THE ORDER IS THE LIST ITSELF. A record read from a hand-edited file can carry gaps, duplicates or no order at all,
// so the read sorts by `order` (a null last, insertion order as the tiebreak) and renumbers 1..n: the page draws the
// list it has, and each arrow's disabled end is the first and last row the reader can actually see.
function orderLinks(list) {
  return list
    .map((link, index) => ({ link, index }))
    .sort((a, b) => {
      const oa = a.link.order == null ? Number.MAX_SAFE_INTEGER : a.link.order;
      const ob = b.link.order == null ? Number.MAX_SAFE_INTEGER : b.link.order;
      return oa - ob || a.index - b.index;
    })
    .map((entry, index) => ({ ...entry.link, order: index + 1 }));
}

// One history event: who changed the initiative, what they did, and when. The action vocabulary is closed (the four
// changes the tier governs) so the page can draw a sentence without guessing at an unknown verb, and a hand-edited
// entry that does not fit is dropped rather than rendered as "undefined did something".
const HISTORY_ACTIONS = ["create", "edit", "attach", "detach"];
function pickHistoryEntry(raw) {
  if (!raw || typeof raw !== "object") return null;
  const action = String(raw.action ?? "").trim().toLowerCase();
  if (!HISTORY_ACTIONS.includes(action)) return null;
  const at = typeof raw.at === "string" ? raw.at : null;
  if (!at) return null;
  return {
    at,
    by: String(raw.by || "reader"),
    action,
    tree: raw.tree ? displayTreePath(raw.tree) : null,
    // The assistant an assistant-only filing recorded. Not part of the four actions: it is the subject of an attach
    // that has no tree, and the history line reads it there instead of claiming a worktree moved.
    assistant: raw.assistant ? String(raw.assistant) : null,
    detail: clip(raw.detail, TITLE_MAX),
  };
}

// The one shape a stored initiative has. Every field is read through this, so a hand-edited file cannot put an object
// where the page expects a string (a title rendered as "[object Object]" is the sort of thing a reader blames the
// feature for).
// The reader's position: a positive integer, or null for a record that carries none. A zero, a negative, a fraction
// and a string are all "no order" rather than a number that would sort the card somewhere arbitrary.
const orderOf = (raw) => {
  const n = Number(raw?.order);
  return Number.isInteger(n) && n > 0 ? n : null;
};

// The tags an initiative carries: ids, in the order they were applied, deduped, no empty strings. An absent field is
// none - the whole representation of an untagged initiative - and a hand edit that wrote text where ids belong (a tag
// NAME, say) keeps the strings it produced rather than dropping them: the registry decides what is a tag, and the read
// must not silently delete a card's membership because this module could not check it.
const tagIdsOf = (raw) => {
  const out = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const id = String(item ?? "").trim();
    if (!id || out.includes(id)) continue;
    out.push(id);
  }
  return out;
};

// THE ASSISTANTS A CARD RECORDS: one entry per queue row owner filed into this initiative, with who recorded it and
// when. This is the durable half of the card's Assistants section - a task with no worktree of its own has no tree to
// derive an assistant from, so the filing writes the assistant here instead. A hand edit that wrote something else is
// read as no record rather than as a made-up actor, and a repeated id keeps the first entry: the store is the
// idempotent half, so no caller has to remember whether the pair was already there.
const ASSISTANTS_MAX = 50;
function assistantRecords(raw) {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(raw) ? raw : []) {
    const rec = item && typeof item === "object" ? item : null;
    const id = String(rec?.id ?? (typeof item === "string" ? item : "")).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      at: typeof rec?.at === "string" ? rec.at : null,
      by: rec?.by ? String(rec.by) : null,
    });
  }
  return out.slice(-ASSISTANTS_MAX);
}

function pickInitiative(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id ?? "").trim();
  const title = clip(raw.title, TITLE_MAX);
  if (!id || !title) return null;
  const history = [];
  for (const ev of Array.isArray(raw.history) ? raw.history : []) {
    const picked = pickHistoryEntry(ev);
    if (picked) history.push(picked);
  }
  // The note log, oldest first, read through `pickNote` and capped at NOTES_MAX on the way in: a hand-edited file
  // that appended for a year still lists as one the tab can draw, and the newest NOTES_MAX are the ones kept.
  const notes = [];
  for (const item of Array.isArray(raw.notes) ? raw.notes : []) {
    const picked = pickNote(item);
    if (picked) notes.push(picked);
  }
  // THE LINKS SECTION, in its own order rather than the file's, capped on the way in for the note log's reason: a
  // hand-edited file that appended for a year still lists as a section the tab can draw.
  //
  // WHEN THE CARD LAST CHANGED comes first, because a legacy link with no stamp of its own is dated from it: the
  // backfill is the closest honest instant this file holds, and reading it off the same expression `lastChangedAt`
  // answers keeps the two from drifting.
  const changedAt =
    typeof raw.lastChangedAt === "string"
      ? raw.lastChangedAt
      : typeof raw.updatedAt === "string"
        ? raw.updatedAt
        : typeof raw.createdAt === "string"
          ? raw.createdAt
          : null;
  const links = [];
  for (const item of Array.isArray(raw.links) ? raw.links : []) {
    const picked = pickLink(item, changedAt);
    if (picked) links.push(picked);
  }
  return {
    id,
    title,
    description: cleanDescription(raw.description),
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : null,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    createdBy: raw.createdBy ? String(raw.createdBy) : null,
    updatedBy: raw.updatedBy ? String(raw.updatedBy) : null,
    // The reader's order, and who moved it last. A reorder is bookkeeping rather than an edit of the words, so it
    // carries its own stamps and leaves `updatedAt` (the "edited ... ago" line) alone.
    order: orderOf(raw),
    orderAt: typeof raw.orderAt === "string" ? raw.orderAt : null,
    orderBy: raw.orderBy ? String(raw.orderBy) : null,
    // WHEN THE WORK LAST CHANGED, which is the field the recency view sorts by. It is WRITTEN by every writer that
    // modifies the card (lib/initiatives.js `stampChanged`, and lib/initiative-order.js `move`), never derived at
    // paint from the queue or the links store: a derivation would make two panes disagree and would move a card every
    // time a task settled. `updatedAt` then `createdAt` are the fallback for a record written before the field
    // existed, so an older store keeps an honest order instead of landing every card on the epoch; the next write
    // stamps the real field. A hand edit to a non-string is `null`, never a made-up time.
    lastChangedAt: changedAt,
    // A PIN IS A FLAG WITH ITS OWN PLACE (the reader's ask): the card draws above the unpinned list and keeps the
    // order the pins were made in. It is never a move to the top of `order`, so unpinning can return the card to
    // the place it held. A non-boolean, a zero and a negative are all "not pinned" / "no place" rather than values
    // that would sort a card somewhere arbitrary.
    pinned: raw.pinned === true,
    pinOrder: Number.isInteger(raw.pinOrder) && raw.pinOrder > 0 ? raw.pinOrder : null,
    // Put away, not deleted: the trees, the waves and the task links stay exactly where they are.
    archivedAt: typeof raw.archivedAt === "string" ? raw.archivedAt : null,
    archivedBy: raw.archivedBy ? String(raw.archivedBy) : null,
    // THE BOARD'S TAGS, as ids (lib/initiative-tags.js). Absent is none; the registry is what gives an id its words.
    tagIds: tagIdsOf(raw.tagIds),
    // THE ASSISTANTS RECORDED BY A FILING (see assistantRecords above): the owners of the queue rows filed into this
    // initiative, whether or not their rows carry a worktree here.
    assistants: assistantRecords(raw.assistants),
    // Newest last on disk, oldest dropped past HISTORY_MAX. The page reads it newest first (`historyFor`).
    history: history.slice(-HISTORY_MAX),
    // The append-only note log, oldest first. `notesFor` reverses it for the page, the same way `historyFor` does.
    notes: notes.slice(-NOTES_MAX),
    // The links section, first to last. `linksFor` answers it as stored; the read has already ordered and renumbered.
    links: orderLinks(links).slice(0, LINKS_MAX),
  };
}

// A tree's record: the ids it belongs to, in the order they were added, and - for each one - who attached it and when.
// `members` is the record a removal is judged against (lib/initiative-permissions.js `own`); `at`/`by` beside it are
// the LAST change to the record, kept because a tree may be in several initiatives and the row's hint is about the
// move that happened last. An entry from a store written before `members` reads `at`/`by` as its attachment, so an
// older file is interpreted rather than thrown away. An unknown id is dropped on the way in (the initiative it named
// is not in this file any more, and a row must not draw a chip for a title nobody can read).
function pickTreeRecord(raw, knownIds) {
  if (!raw || typeof raw !== "object") return null;
  const list = Array.isArray(raw.initiatives) ? raw.initiatives : raw.initiative ? [raw.initiative] : [];
  const out = [];
  for (const idRaw of list) {
    const id = String(idRaw ?? "").trim();
    if (!id || out.includes(id) || !knownIds.has(id)) continue;
    out.push(id);
  }
  const rawMembers = raw.members && typeof raw.members === "object" && !Array.isArray(raw.members) ? raw.members : {};
  const members = {};
  for (const id of out) {
    const m = rawMembers[id] && typeof rawMembers[id] === "object" ? rawMembers[id] : null;
    members[id] = {
      at: typeof m?.at === "string" ? m.at : typeof raw.at === "string" ? raw.at : null,
      by: m?.by ? String(m.by) : raw.by ? String(raw.by) : null,
    };
  }
  return {
    path: displayTreePath(raw.path),
    initiatives: out,
    at: typeof raw.at === "string" ? raw.at : null,
    by: raw.by ? String(raw.by) : null,
    // The branch the tree was filed on, when the writer knew it. Absent on every record written before this field and
    // on a filing made without a board row, which the read draws from the live row instead.
    branch: raw.branch ? String(raw.branch) : null,
    members,
  };
}


// Append one event, oldest dropped past HISTORY_MAX. Kept newest-LAST on disk so a reader opening initiatives.json
// reads the story forwards; `historyFor` reverses it for the page.
function withHistory(initiative, event) {
  const history = [...(Array.isArray(initiative.history) ? initiative.history : []), event].slice(-HISTORY_MAX);
  return { ...initiative, history };
}

// THE TAG AND ORDER METHODS LIVE IN THEIR BASES (lib/initiative-tag-ops.js, row 519; lib/initiative-order.js,
// row 520): carriersOfTag, dropTag, reorder, archive and restore are own properties of those prototypes and this
// class inherits both layers, so an own-property read of this prototype no longer lists them - the chain does,
// which is how every caller reads an instance.
export class Initiatives extends InitiativeOrder {
  // `tags` is the board's tag registry (lib/initiative-tags.js). Optional: a fixture that predates tags still drives
  // this store, and a write then stores the ids it was given without checking them. With it, an unknown id is refused
  // by name - the check belongs where the write happens, so no caller can bypass it by posting straight to a route.
  constructor({ file = null, log = () => {}, now = () => Date.now(), tags = null, links = null } = {}) {
    // The base holds methods only and declares no state; a derived constructor must call it before touching `this`.
    super();
    this.file = file ? String(file) : null;
    this.log = log;
    this.now = now;
    this.tags = tags && typeof tags.byId === "function" ? tags : null;
    // THE BOARD-WIDE LINKS REGISTRY (lib/links.js). With it, this store's links section is a VIEW of one registry keyed
    // by normalised url, so an initiative pane and the Links tab cannot drift; without it (a fixture that predates the
    // registry), the legacy per-record list below still drives the same methods. The panel always passes it.
    this.links = links && typeof links.listForInitiative === "function" ? links : null;
    this.doc = { initiatives: [], trees: {} };
    this.status = { found: false, readable: true, error: null, at: null };
    // Cache stamp: `mtimeMs:size`, so a file edited by hand (or by the other panel instance a reader runs) is noticed
    // on the next read without re-parsing the document on every row of every snapshot.
    this.stamp = null;
    this.indexCache = null;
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

  // Read the document, from disk when it changed (or when the caller insists). A missing file is the normal first-run
  // answer: no initiatives, nothing to repair. A file that exists and cannot be read is the one answer that is NOT
  // "empty" - it is an unreadable store, and every write is refused until it is fixed.
  load({ fresh = false } = {}) {
    if (!this.file) {
      this.status = { found: false, readable: true, error: null, at: null };
      this.doc = { initiatives: [], trees: {} };
      this.indexCache = null;
      return this;
    }
    const stamp = this.stampOf();
    if (!fresh && stamp && stamp === this.stamp) return this;
    this.stamp = stamp;
    if (!existsSync(this.file)) {
      this.status = { found: false, readable: true, error: null, at: null };
      this.doc = { initiatives: [], trees: {} };
      this.indexCache = null;
      return this;
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8"));
    } catch (err) {
      const error = String((err && err.message) || err);
      this.status = { found: true, readable: false, error, at: null };
      this.doc = { initiatives: [], trees: {} };
      this.indexCache = null;
      return this;
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      this.status = { found: true, readable: false, error: "the file does not hold an object", at: null };
      this.doc = { initiatives: [], trees: {} };
      this.indexCache = null;
      return this;
    }
    const initiatives = [];
    const seen = new Set();
    for (const rec of Array.isArray(raw.initiatives) ? raw.initiatives : []) {
      const picked = pickInitiative(rec);
      if (!picked || seen.has(picked.id)) continue;
      seen.add(picked.id);
      initiatives.push(picked);
    }
    const knownIds = new Set(initiatives.map((i) => i.id));
    const trees = {};
    const rawTrees = raw.trees && typeof raw.trees === "object" && !Array.isArray(raw.trees) ? raw.trees : {};
    for (const [keyRaw, rec] of Object.entries(rawTrees)) {
      const picked = pickTreeRecord(rec, knownIds);
      if (!picked) continue;
      const key = normTreePath(keyRaw || picked.path);
      if (!key || !picked.initiatives.length) continue;
      trees[key] = { ...picked, path: picked.path || displayTreePath(keyRaw) };
    }
    this.status = {
      found: true,
      readable: true,
      error: null,
      at: typeof raw.savedAt === "string" ? raw.savedAt : null,
    };
    this.doc = { initiatives, trees };
    this.indexCache = null;
    return this;
  }

  // What a caller sees of the store itself: the file, whether it exists, whether it could be read, and the sentence a
  // reader can act on. `readable: true` with `found: false` is the empty board, not a problem.
  statusOf() {
    this.load();
    return {
      file: this.file,
      found: this.status.found,
      readable: this.status.readable,
      error: this.status.error,
      at: this.status.at,
    };
  }

  // Tree key -> [{ id, title }], built once per load. The snapshot overlays every row from this one map: building it
  // per row would be one walk of the document per worktree.
  //
  // AN ARCHIVED INITIATIVE IS NOT IN THIS MAP. This is the one place the chart, the project table and the per-row frame
  // read a tree's initiatives from (server.js `withInitiatives` and `rowExtras`), so dropping the archived ids here is
  // what makes the chip, the chart column's count and every per-row refresh forget an initiative the reader put away -
  // while its tree records stay exactly as they are, which is what Restore needs.
  index() {
    this.load();
    if (this.indexCache) return this.indexCache;
    const titles = new Map(this.doc.initiatives.filter((i) => !i.archivedAt).map((i) => [i.id, i.title]));
    const out = new Map();
    for (const [key, rec] of Object.entries(this.doc.trees)) {
      const list = rec.initiatives.map((id) => ({ id, title: titles.get(id) || "" })).filter((i) => i.title);
      if (list.length) out.set(key, list);
    }
    this.indexCache = out;
    return out;
  }

  // What one tree belongs to, for a per-row event (server.js `rowExtras`). An absent tree is `[]`, which is the whole
  // representation of "no initiative" - nothing is stored for it and nothing is enforced.
  forTree(treePath) {
    const key = normTreePath(treePath);
    if (!key) return [];
    return this.index().get(key) || [];
  }

  /**
   * WHAT THE STORE FORGETS (queue row 1236): a tree record whose PATH IS GONE AND WHOSE BRANCH IS GONE.
   *
   * The record is what the Initiatives tab draws as an attached, missing row, and the tree's membership in every
   * initiative it named. Dropping it is the only way an attachment to a removed tree stops being offered, because
   * that tab reads this store and nothing else. The rule is `lib/stale-store-scrub.js`, the one
   * `tools/stale-store-scrub.mjs` prints and applies.
   *
   * THREE KINDS ARE KEPT, and each says why: a tree still on disk (a branch renamed out from under a standing tree is
   * not a tree that went away); a record whose branch still exists (work that never landed, or was made by hand);
   * and a record that names NO branch - the shape most of this store has (measured 2026-12-18: 312 of 648 records
   * whose path is also gone), because the branch was optional when the record was written. That last kind is kept
   * UNLESS the caller's facts say every source the panel owns was asked and none named a branch
   * (`facts.branchSourced(path) === false`): the tool sets that after its backfill from the cut book and the board's
   * rows, and only then does a gone path with no branch anywhere drop (queue row 1247). This panel pass reads no
   * branch sources, so it keeps them. Guessing one from the directory name is exactly the guess this row refuses.
   */
  forgetDeadTrees({ facts = null, save = true } = {}) {
    this.load();
    if (!facts || typeof facts.branchLive !== "function") {
      return { dropped: [], kept: Object.keys(this.doc.trees).length, refused: "no liveness facts were handed in, so nothing was judged" };
    }
    const plan = planStore("initiatives", { trees: this.doc.trees }, facts);
    for (const row of plan.dropped) delete this.doc.trees[row.key];
    let wrote = null;
    if (plan.dropped.length) {
      this.indexCache = null;
      wrote = save ? this.save() : null;
    }
    return { dropped: plan.dropped, kept: plan.kept.length, refused: "", wrote };
  }

  // THE LIST'S ORDER. `order` first; a record that carries none - one this panel wrote before the field existed, or a
  // hand edit - is placed AFTER the ordered ones by its createdAt, newest first. When NO record carries an order (the
  // store as this panel wrote it until now) the whole list falls back to the rule it has always drawn with: the newest
  // edit first, createdAt standing in for a record nobody has edited. That fallback is what makes the ten cards the
  // reader sees today come back in the same sequence the moment this lands, and the first move is what numbers them.
  sortedInitiatives(list) {
    const all = Array.isArray(list) ? list : [];
    if (all.length <= 1) return all.slice();
    let anyOrdered = false;
    const keyed = new Array(all.length);
    for (let idx = 0; idx < all.length; idx += 1) {
      const item = all[idx];
      const hasOrder = item.order != null;
      if (hasOrder) anyOrdered = true;
      keyed[idx] = {
        item,
        hasOrder,
        order: hasOrder ? item.order : 0,
        edited: String(item.updatedAt || item.createdAt || ""),
        created: String(item.createdAt || ""),
      };
    }
    const cmpDesc = (a, b) => (a === b ? 0 : b < a ? -1 : 1);
    keyed.sort((a, b) => {
      if (!anyOrdered) return cmpDesc(a.edited, b.edited);
      if (a.hasOrder && b.hasOrder) return a.order - b.order || cmpDesc(a.edited, b.edited);
      if (a.hasOrder) return -1;
      if (b.hasOrder) return 1;
      return cmpDesc(a.created, b.created);
    });
    return keyed.map((entry) => entry.item);
  }

  get indexCache() {
    return this._indexCache;
  }

  set indexCache(val) {
    this._indexCache = val;
    if (val === null) {
      this._activeSorted = null;
      this._archivedSorted = null;
      // Belt and braces: the key goes with the lists, so a store that cleared its index can never be answered from a
      // list built against the array it held before.
      this._sortedFor = null;
    }
  }

  // THE SORT CACHE IS KEYED ON THE ARRAY, NOT ON THE DOCUMENT (queue row 1833). Every write in this store REPLACES
  // `doc.initiatives` - a map, a spread, or the loader's own fresh array - and nothing here ever replaces `doc` itself,
  // so a guard comparing `this.doc` compares two references that are equal by construction and can never fire. What
  // kept the cache honest instead was the `indexCache` setter and `save()`, two lines each of the thirteen mutations
  // had to remember. The array is the fact every one of those writes already changes, so keying the cache on its
  // IDENTITY makes the guard real and asks no call site for anything; a mutation that forgets every other line is
  // still seen. The setter's clear stays as belt and braces.
  //
  // The active list: what the tab draws, what the chart counts and what a reorder moves. Archived records are absent.
  initiativeList() {
    this.load();
    const forList = this.doc.initiatives;
    if (!this._activeSorted || this._sortedFor !== forList) {
      this._sortedFor = forList;
      this._activeSorted = this.sortedInitiatives(forList.filter((i) => !i.archivedAt));
      this._archivedSorted = null;
    }
    return this._activeSorted.slice();
  }

  // The archived list: the same records with their own saved order, drawn only by the tab's Archived view.
  archivedList() {
    this.load();
    const forList = this.doc.initiatives;
    if (!this._archivedSorted || this._sortedFor !== forList) {
      this._sortedFor = forList;
      this._archivedSorted = this.sortedInitiatives(forList.filter((i) => Boolean(i.archivedAt)));
      this._activeSorted = null;
    }
    return this._archivedSorted.slice();
  }

  initiativeById(id) {
    this.load();
    return this.doc.initiatives.find((i) => i.id === String(id || "")) || null;
  }

  // One initiative's history, NEWEST FIRST, which is the order the fold draws: the change a reader is looking for is
  // almost always the last one. A copy, so a caller cannot mutate the document through it.
  historyFor(id) {
    const rec = this.initiativeById(id);
    if (!rec) return [];
    return (Array.isArray(rec.history) ? rec.history : []).slice().reverse();
  }

  // One initiative's notes, NEWEST FIRST - the same rule and the same reason as `historyFor`: the note a reader is
  // looking for is the one just written. A copy, so a caller cannot mutate the log through this read.
  notesFor(id) {
    const rec = this.initiativeById(id);
    if (!rec) return [];
    return (Array.isArray(rec.notes) ? rec.notes : []).slice().reverse();
  }

  // One initiative's links, IN THE READER'S ORDER - the one list in this file that is not reversed: it is an ordered
  // section, and position 1 is the row the reader put first. A copy, so the page cannot reorder the store's array.
  linksFor(id) {
    // THE PANE READS ITS SUBSET FROM THE REGISTRY when one is wired: the same record the Links tab draws, in this
    // initiative's own order. A fixture without a registry keeps the legacy list in its own document.
    const rec = this.initiativeById(id);
    if (!rec) return [];
    const list = this.links ? this.links.listForInitiative(id) : (Array.isArray(rec.links) ? rec.links : []).slice();
    // EVERY LINK VIEW COMES THROUGH THIS READ, so the added stamp is resolved here once: the registry record's own
    // `createdAt` when the row joined the registry, and this card's `lastChangedAt` for a row left undated (a
    // hand-edited registry record, or a legacy row a fixture reads without one) - the same honest backfill
    // `pickLink` applies, never a made-up now.
    return list.map((l) => ({ ...l, createdAt: l.createdAt || rec.lastChangedAt || null }));
  }

  // THE INITIATIVE A LINE NAMES, by id or by its title. An assistant's `INITIATIVE NOTE` line is written by a model
  // that has seen a title on the board far more often than an id, so the title has to work; but a guess between two
  // records is worse than a refusal, so only an exact (case-insensitive) title counts and a duplicated title is
  // refused by name. `{ ok: false }` is the same shape every other refusal in this file uses.
  findForRef(ref) {
    const text = String(ref ?? "").trim();
    if (!text) return { ok: false, error: "name the initiative by its id or its title" };
    this.load();
    const byId = this.doc.initiatives.find((i) => i.id === text);
    if (byId) return { ok: true, initiative: byId };
    const wanted = text.toLowerCase();
    const matches = this.doc.initiatives.filter((i) => String(i.title || "").toLowerCase() === wanted);
    if (matches.length === 1) return { ok: true, initiative: matches[0] };
    if (matches.length > 1) {
      return { ok: false, error: `${matches.length} initiatives are titled "${clip(text, TITLE_MAX)}" - name the one you mean by its id` };
    }
    return { ok: false, error: `no such initiative: ${clip(text, TITLE_MAX)}` };
  }

  // WHO HAS BEEN RECORDED ON THIS INITIATIVE, oldest first: the owners of the queue rows filed into it. This is the
  // durable half of the card's Assistants section; the read joins the live queue rows on top (routes/initiatives-read.js).
  // A copy, so a caller cannot write the store's array.
  assistantsFor(initiativeId) {
    const rec = this.initiativeById(initiativeId);
    return (Array.isArray(rec?.assistants) ? rec.assistants : []).map((a) => ({ ...a }));
  }

  // Who attached this tree to this initiative, and when. `null` means there is no record - the tree is not in the
  // initiative, or the entry predates the field - and the `own` tier reads that as somebody else's (so it asks).
  attachmentInfo(treePath, initiativeId) {
    this.load();
    const rec = this.doc.trees[normTreePath(treePath)];
    const id = String(initiativeId || "");
    if (!rec || !rec.initiatives.includes(id)) return null;
    const m = rec.members?.[id] || null;
    return { at: m?.at || null, by: m?.by || null };
  }

  // Every initiative that carries at least one tree, with the tree records that point at it. The route builds the
  // projects/assistants view on top of this; nothing here knows about a registry or a queue.
  treesFor(initiativeId) {
    this.load();
    const id = String(initiativeId || "");
    const out = [];
    for (const [key, rec] of Object.entries(this.doc.trees)) {
      if (!rec.initiatives.includes(id)) continue;
      const m = rec.members?.[id] || null;
      // `at`/`by` are the last change to the record; `attachedAt`/`attachedBy` are the attachment itself. The page
      // shows the second on the tree's Remove hint and in the history, because that is what the `own` tier reads.
      // `branch` is the branch the row carried WHEN IT WAS FILED, the fallback for a tree the board has since lost:
      // a live row's branch always wins in the read.
      out.push({ key, path: rec.path, branch: rec.branch || null, at: rec.at, by: rec.by, attachedAt: m?.at || null, attachedBy: m?.by || null });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  // ---- writes ------------------------------------------------------------------------------------------------------

  // The one gate every write goes through. A store that exists and cannot be read is a refusal with the file and the
  // reason in the sentence; the caller answers 409 and the bytes stay where they are.
  refuse() {
    const status = this.statusOf();
    if (!status.readable) {
      return {
        ok: false,
        refused: "unreadable",
        file: status.file,
        error: `${status.file || "the initiative store"} could not be read (${status.error || "unknown error"}) - it was NOT overwritten. Fix or move that file, then try again: every initiative on the board lives in it.`,
      };
    }
    return null;
  }

  // Temp file + rename, like every other store in this panel: a reader never sees half a list, and a crash mid-write
  // leaves the previous document in place.
  save() {
    this._activeSorted = null;
    this._archivedSorted = null;
    if (!this.file) return { ok: false, error: "no initiatives file is configured" };
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const trees = {};
      for (const [key, rec] of Object.entries(this.doc.trees)) {
        if (!rec.initiatives.length) continue;
        const members = {};
        for (const id of rec.initiatives) {
          const m = rec.members?.[id];
          if (m) members[id] = { at: m.at || null, by: m.by || null };
        }
        trees[key] = { path: rec.path, initiatives: rec.initiatives.slice(), at: rec.at, by: rec.by, branch: rec.branch || null, members };
        if (Object.keys(trees).length >= TREES_MAX) break;
      }
      const body = {
        version: INITIATIVES_VERSION,
        savedAt: nowIso(this.now()),
        initiatives: this.doc.initiatives,
        trees,
      };
      const tmp = `${this.file}.tmp-${process.pid}`;
      writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, "utf8");
      renameSync(tmp, this.file);
      // The stamp has to move with the write, or the next read re-parses a document this process already holds.
      this.stamp = this.stampOf();
      this.status = { found: true, readable: true, error: null, at: body.savedAt };
      return { ok: true, file: this.file };
    } catch (err) {
      const error = String((err && err.message) || err);
      this.log(`initiatives: could not write ${this.file} (${error})`);
      return { ok: false, error };
    }
  }

  // ONE STAMP FOR A MODIFICATION WRITTEN ELSEWHERE. The registry-backed links section writes links.json, not this
  // document, so an initiative's own record has to be re-read and stamped after that write lands - the same
  // `lastChangedAt` a legacy (per-record) link write sets on its own save. `null` means the stamp could not be
  // written; the link itself is stored either way and the pane re-reads, so the cost is a card that keeps its old
  // place until the next modification, never a refused link.
  stampChanged(id, by = "reader", detail = "a change") {
    this.load({ fresh: true });
    if (this.refuse()) return null;
    const rec = this.doc.initiatives.find((i) => i.id === String(id || ""));
    if (!rec || rec.archivedAt) return null;
    const at = nowIso(this.now());
    const next = { ...rec, lastChangedAt: at };
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? next : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      this.log(`initiatives: stamped "${rec.title}" (${rec.id}) for ${detail} by ${String(by || "reader")} but the write failed: ${wrote.error}`);
      return null;
    }
    this.indexCache = null;
    return next;
  }

  // THE IDS A WRITE MAY STORE, checked against the registry. `undefined` means the caller said nothing about tags (an
  // update leaves them alone); anything else has to be a LIST, and every id in it has to be a tag that exists. An
  // unknown id is refused BY NAME because a caller that posted one meant it, and a card that silently lost a tag is
  // worse than a refusal that says which id is not a tag. No cap: an initiative may carry as many tags as it wants.
  tagIdsRefusal(list) {
    if (list === undefined) return { ok: true, ids: undefined };
    if (!Array.isArray(list)) return { ok: false, field: "tagIds", error: "tagIds is a list of tag ids, taken from GET /api/initiatives/tags" };
    const ids = [];
    for (const raw of list) {
      const id = String(raw ?? "").trim();
      if (!id || ids.includes(id)) continue;
      if (this.tags && !this.tags.byId(id)) {
        return { ok: false, field: "tagIds", code: "unknown-tag", error: `no such tag: ${id} - an initiative may only carry a tag that is in the registry` };
      }
      ids.push(id);
    }
    return { ok: true, ids };
  }

  create({ title = "", description = "", tagIds = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const clean = clip(title, TITLE_MAX);
    if (!clean) return { ok: false, error: "an initiative needs a title - one line saying what the work is" };
    const tagged = this.tagIdsRefusal(tagIds);
    if (!tagged.ok) return tagged;
    const at = nowIso(this.now());
    const actor = String(by || "reader");
    // WHERE A NEW CARD LANDS. A list the reader has ordered gets the new card at the TOP: every number moves up one
    // and the new record takes 1, so the numbers stay a positive 1..n (a zero or a negative would be "no order" to
    // `orderOf` and the card would lose its place on the next read). A store nothing has ordered yet leaves the field
    // empty: every record is then orderless and the list keeps the newest-first rule it draws today, which puts the
    // new card on top without renumbering anything.
    const numbered = this.doc.initiatives.some((i) => i.order != null);
    if (numbered) {
      this.doc.initiatives = this.doc.initiatives.map((i) => (i.order == null ? i : { ...i, order: i.order + 1 }));
    }
    const initiative = {
      id: newInitiativeId(this.now()),
      title: clean,
      description: cleanDescription(description),
      createdAt: at,
      updatedAt: at,
      // A NEW CARD IS THE NEWEST CHANGE. The stamp is written here rather than derived, so the recency view can draw
      // the card at the top of the list the moment the write answers, with no second read of anything.
      lastChangedAt: at,
      createdBy: actor,
      updatedBy: actor,
      order: numbered ? 1 : null,
      orderAt: null,
      orderBy: null,
      // A new card is not pinned: the flag and its place are the reader's, and a create never guesses them.
      pinned: false,
      pinOrder: null,
      archivedAt: null,
      archivedBy: null,
      // The tags this initiative carries, as registry ids. Written even when empty, so a reader opening the file sees
      // where a tag lands rather than having to guess.
      tagIds: tagged.ids || [],
      // The assistants a filing records. Written even when empty, so a reader opening the file sees where the card's
      // Assistants section is filled from.
      assistants: [],
      // A new initiative starts with an empty log. The field is written even when empty, so a reader opening the file
      // sees where a note will land rather than having to guess.
      notes: [],
      history: [{ at, by: actor, action: "create", tree: null, detail: clean }],
    };
    this.doc.initiatives = [...this.doc.initiatives, initiative];
    const wrote = this.save();
    if (!wrote.ok) {
      // Memory-first would let this process draw an initiative the next boot forgets. The document is re-read from
      // disk so what the page paints is what a restart will read.
      this.load({ fresh: true });
      return { ok: false, error: `the initiative was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(`initiatives: created "${initiative.title}" (${initiative.id}) by ${initiative.createdBy}`);
    return { ok: true, initiative, file: this.file };
  }

  // The title and the description are the two fields a reader - or an assistant - may edit freely. Membership is the
  // one field that is not: it goes through the permission box (the route `move` half), because it is the reader's map.
  // THE TAGS ARE THE THIRD EDITABLE FIELD (`tagIds`), and they are validated against the registry here: applying an
  // existing tag is exactly the freedom an assistant has (it may not create, rename or delete one), and `undefined`
  // leaves the list alone so an edit of the words never clears a card's tags by omission.
  update({ id = "", title = undefined, description = undefined, tagIds = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const cur = this.doc.initiatives.find((i) => i.id === String(id || ""));
    if (!cur) return { ok: false, error: `no such initiative: ${id || "(none)"}` };
    if (title === undefined && description === undefined && tagIds === undefined) {
      return { ok: false, error: "nothing to change: send a title, a description, a tag list, or several" };
    }
    const tagged = this.tagIdsRefusal(tagIds);
    if (!tagged.ok) return tagged;
    const next = { ...cur };
    const fields = [];
    if (title !== undefined) {
      const clean = clip(title, TITLE_MAX);
      if (!clean) return { ok: false, error: "an initiative needs a title - one line saying what the work is" };
      if (clean !== cur.title) fields.push("title");
      next.title = clean;
    }
    if (description !== undefined) {
      const clean = cleanDescription(description);
      if (clean !== cur.description) fields.push("description");
      next.description = clean;
    }
    if (tagged.ids !== undefined) {
      const before = Array.isArray(cur.tagIds) ? cur.tagIds : [];
      if (before.length !== tagged.ids.length || before.some((tid, at) => tid !== tagged.ids[at])) fields.push("tags");
      next.tagIds = tagged.ids;
    }
    // An edit that changes nothing is not an event: a card whose sentence says the reader edited the description when
    // the description is the same one would make the history a list of presses rather than a list of changes.
    if (!fields.length) return { ok: true, changed: false, initiative: cur, file: this.file };
    const at = nowIso(this.now());
    const actor = String(by || "reader");
    next.updatedAt = at;
    // THE RECENCY SORT'S ONE INPUT MOVES WITH THE WORDS. `updatedAt` is what the card's "edited ... ago" line reads;
    // this is what the list sorts by. They are stamped together on purpose - the definition of a modification is the
    // one the tab sorts on - and a write that changes nothing returns above without touching either.
    next.lastChangedAt = at;
    next.updatedBy = actor;
    // "the title and the description" for one pair, "the title, the description and the tags" for three: the history
    // line names what actually moved rather than one word for whatever the caller sent.
    const said = fields.length === 1 ? `the ${fields[0]}` : `the ${fields.slice(0, -1).join(", the ")} and the ${fields[fields.length - 1]}`;
    next.history = withHistory(cur, {
      at,
      by: actor,
      action: "edit",
      tree: null,
      detail: said,
    }).history;
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === cur.id ? next : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the change was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(`initiatives: edited "${next.title}" (${next.id}) by ${next.updatedBy}`);
    return { ok: true, initiative: next, file: this.file };
  }

  // ---- the note log: append, amend, remove -------------------------------------------------------------------------

  // ADD appends one entry. `id` and `at` are the panel's (minted here), `by` names the reader or the assistant whose
  // turn wrote the line, and a note whose whole text is a URL becomes a link with its host recorded. A URL already in
  // this initiative's log is NOT a second row: the answer carries the note that holds it and `changed: false`, the
  // same "already there" answer `move` gives. Every refusal is `{ ok: false, error }`; nothing here throws.
  //
  // A NOTE DOES NOT STAMP `lastChangedAt`. The note log is the card's memory, not its content: the tab's own header
  // says a note belongs to the work rather than changing it, and stamping here would let an assistant's passing remark
  // push a card to the top of the recency view. The field the list sorts by is the one `update`, the links section
  // and `move` write.
  addNote({ initiative = "", text = "", url = undefined, label = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.initiatives.find((i) => i.id === String(initiative || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such initiative: ${initiative || "(none)"}` };
    const notes = Array.isArray(rec.notes) ? rec.notes : [];
    if (notes.length >= NOTES_MAX) {
      return { ok: false, cap: "notes", error: `"${rec.title}" already holds ${NOTES_MAX} notes - delete one before adding another` };
    }
    const prose = normaliseNoteText(text);
    if (prose.length > NOTE_TEXT_MAX) {
      return { ok: false, cap: "note-text", error: `a note is at most ${NOTE_TEXT_MAX} characters - this one is ${prose.length}; trim it or split it` };
    }
    // An explicit `url` lets a caller log a reference with words beside it; the text alone is what the reader pastes.
    const given = url === undefined || url === null ? "" : String(url).trim();
    if (given && !noteUrlOf(given)) {
      return { ok: false, cap: "note-url", error: `a link has to be an http(s) url - "${clip(given, 80)}" is not one` };
    }
    const urlText = given || (noteUrlOf(prose) ? prose : null);
    if (urlText && urlText.length > NOTE_URL_MAX) {
      return { ok: false, cap: "note-url", error: `a link is at most ${NOTE_URL_MAX} characters - this one is ${urlText.length}` };
    }
    if (!prose && !urlText) {
      return { ok: false, cap: "note-text", error: "a note needs something to remember - a sentence, a ticket id, a link, or a decision" };
    }
    const cleanLabel = normaliseLabel(label);
    if (cleanLabel.length > NOTE_LABEL_MAX) {
      return { ok: false, cap: "note-label", error: `a label is at most ${NOTE_LABEL_MAX} characters - this one is ${cleanLabel.length}` };
    }
    if (urlText) {
      const key = noteUrlKey(urlText);
      const dup = notes.find((n) => n.kind === "link" && noteUrlKey(n.url) === key);
      // The row stands as written: a second paste does not overwrite the label the reader gave the first one.
      if (dup) return { ok: true, changed: false, duplicate: true, note: dup, initiative: rec, file: this.file };
    }
    const at = nowIso(this.now());
    const note = { id: newNoteId(this.now()), at, by: String(by || "reader"), kind: urlText ? "link" : "note", text: prose || urlText };
    if (urlText) {
      note.url = urlText;
      note.host = noteHostOf(urlText);
      note.label = cleanLabel;
    }
    const next = { ...rec, notes: [...notes, note] };
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? next : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the note was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(`initiatives: noted "${clip(note.text, 80)}"${note.url ? ` (${note.host})` : ""} on "${rec.title}" (${rec.id}) by ${note.by}`);
    return { ok: true, changed: true, note, initiative: next, file: this.file };
  }

  // AMEND one entry's words, or a link's label. The author stamps are NOT rewritten: `at`/`by` say who logged it, and
  // an edit adds `editedAt`/`editedBy` beside them, because "who wrote this" and "who changed it last" are two facts a
  // log has to keep apart. The initiative's own `updatedAt`/history are untouched for the reason the header gives.
  editNote({ initiative = "", note: noteId = "", text = undefined, label = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.initiatives.find((i) => i.id === String(initiative || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such initiative: ${initiative || "(none)"}` };
    const notes = Array.isArray(rec.notes) ? rec.notes : [];
    const index = notes.findIndex((n) => n.id === String(noteId || ""));
    if (index < 0) return { ok: false, notFound: true, error: `no such note on "${rec.title}": ${noteId || "(none)"}` };
    const cur = notes[index];
    if (text === undefined && label === undefined) return { ok: false, error: "nothing to change: send a text, a label, or both" };
    const next = { ...cur };
    const fields = [];
    if (text !== undefined) {
      const prose = normaliseNoteText(text);
      if (!prose) return { ok: false, cap: "note-text", error: "a note needs something to remember - a sentence, a ticket id, a link, or a decision" };
      if (prose.length > NOTE_TEXT_MAX) {
        return { ok: false, cap: "note-text", error: `a note is at most ${NOTE_TEXT_MAX} characters - this one is ${prose.length}; trim it or split it` };
      }
      if (prose !== cur.text) {
        // A LINK FOLLOWS ITS WORDS: replacing a link's text with another URL moves the row to that reference (and its
        // host), and replacing it with prose keeps the recorded reference and turns the words into the description
        // beside it. Prose never becomes a link by an edit - a pasted URL is ADDED, not typed over an old note, which
        // is what keeps the dedupe the reader relies on honest.
        if (cur.kind === "link" && noteUrlOf(prose)) {
          if (prose.length > NOTE_URL_MAX) {
            return { ok: false, cap: "note-url", error: `a link is at most ${NOTE_URL_MAX} characters - this one is ${prose.length}` };
          }
          const key = noteUrlKey(prose);
          const clash = notes.find((n, at) => at !== index && n.kind === "link" && noteUrlKey(n.url) === key);
          if (clash) return { ok: false, duplicate: true, error: `that url is already on "${rec.title}" as another note - one row per reference` };
          next.url = prose;
          next.host = noteHostOf(prose);
        }
        next.text = prose;
        fields.push("text");
      }
    }
    if (label !== undefined) {
      if (cur.kind !== "link") return { ok: false, error: "only a link carries a label - this note is prose; edit its text instead" };
      const cleanLabel = normaliseLabel(label);
      if (cleanLabel.length > NOTE_LABEL_MAX) {
        return { ok: false, cap: "note-label", error: `a label is at most ${NOTE_LABEL_MAX} characters - this one is ${cleanLabel.length}` };
      }
      if (cleanLabel !== (cur.label || "")) {
        next.label = cleanLabel;
        fields.push("label");
      }
    }
    if (!fields.length) return { ok: true, changed: false, note: cur, initiative: rec, file: this.file };
    next.editedAt = nowIso(this.now());
    next.editedBy = String(by || "reader");
    const list = notes.slice();
    list[index] = next;
    const updated = { ...rec, notes: list };
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? updated : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the change was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(`initiatives: edited a note (${fields.join(" and ")}) on "${rec.title}" (${rec.id}) by ${next.editedBy}`);
    return { ok: true, changed: true, note: next, initiative: updated, file: this.file };
  }

  // REMOVE one entry. The log is append-only in the sense that entries carry their own time and are never rewritten
  // in place; a note the reader or an assistant filed in error is still theirs to take out, and the route logs who
  // deleted what.
  deleteNote({ initiative = "", note: noteId = "", by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.initiatives.find((i) => i.id === String(initiative || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such initiative: ${initiative || "(none)"}` };
    const notes = Array.isArray(rec.notes) ? rec.notes : [];
    const index = notes.findIndex((n) => n.id === String(noteId || ""));
    if (index < 0) return { ok: false, notFound: true, error: `no such note on "${rec.title}": ${noteId || "(none)"}` };
    const deleted = notes[index];
    const next = { ...rec, notes: notes.filter((n) => n.id !== deleted.id) };
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? next : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the delete was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(`initiatives: deleted a note on "${rec.title}" (${rec.id}) by ${String(by || "reader")}`);
    return { ok: true, changed: true, deleted, initiative: next, file: this.file };
  }

  // ---- the links section: add, amend, remove, reorder ---------------------------------------------------------------

  // ADD appends one link. `id` and `order` are the panel's - the id is minted here and the position is the end of the
  // list - so the page never invents either. A KIND IS REQUIRED and must be one of the four: a missing kind and a
  // foreign one are both refused by name, because the pane's pre-fill is a convenience and this list is the guard. The
  // URL must be http(s): a `file:` or `javascript:` reference is refused by name, before anything is written. A URL
  // already in this section is not a second row - the same "already there" answer addNote gives, with the row kept.
  addLink({ initiative = "", title = "", description = "", url = "", kind = undefined, by = "reader" } = {}) {
    if (this.links) {
      const owner = this.initiativeById(initiative);
      if (!owner) return { ok: false, notFound: true, error: `no such initiative: ${initiative || "(none)"}` };
      const out = this.links.addToInitiative({ name: title, title, description, url, kind, initiative, by });
      // A LINK ADDED IS A MODIFICATION: the registry keeps the row, this store keeps the card's recency stamp, and an
      // "already there" answer (changed: false) stamps nothing - the card did not change.
      if (out.ok && out.changed !== false) this.stampChanged(initiative, by, "a link added");
      return out.ok ? { ...out, initiative: this.initiativeById(initiative) || owner } : out;
    }
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.initiatives.find((i) => i.id === String(initiative || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such initiative: ${initiative || "(none)"}` };
    const links = Array.isArray(rec.links) ? rec.links : [];
    if (links.length >= LINKS_MAX) {
      return { ok: false, cap: "links", error: `"${rec.title}" already holds ${LINKS_MAX} links - delete one before adding another` };
    }
    const cleanTitle = normaliseLabel(title);
    if (!cleanTitle) return { ok: false, cap: "link-title", error: "a link needs a title - one line saying what it points at" };
    if (cleanTitle.length > LINK_TITLE_MAX) {
      return { ok: false, cap: "link-title", error: `a link title is at most ${LINK_TITLE_MAX} characters - this one is ${cleanTitle.length}` };
    }
    const cleanUrl = String(url ?? "").trim();
    if (!noteUrlOf(cleanUrl)) {
      return {
        ok: false,
        cap: "link-url",
        error: `a link has to be an http(s) url - "${clip(cleanUrl, 80) || "(none)"}" is not one`,
      };
    }
    if (cleanUrl.length > LINK_URL_MAX) {
      return { ok: false, cap: "link-url", error: `a link is at most ${LINK_URL_MAX} characters - this one is ${cleanUrl.length}` };
    }
    const prose = normaliseNoteText(description);
    if (prose.length > LINK_DESCRIPTION_MAX) {
      return { ok: false, cap: "link-description", error: `a link description is at most ${LINK_DESCRIPTION_MAX} characters - this one is ${prose.length}` };
    }
    const given = String(kind ?? "").trim();
    if (!given) {
      return {
        ok: false,
        cap: "link-kind",
        error: `the kind is required - a link is one of ${LINK_KINDS.join(", ")}; the pane detects one from the url as a convenience, and this check is the guard`,
      };
    }
    const cleanKind = normaliseKind(given);
    if (!LINK_KINDS.includes(cleanKind)) {
      return {
        ok: false,
        cap: "link-kind",
        error: `the kind is required and "${clip(given, 40)}" is not one of them - a link is one of ${LINK_KINDS.join(", ")}; a missing or foreign kind is refused, never guessed`,
      };
    }
    const key = noteUrlKey(cleanUrl);
    const dup = links.find((l) => noteUrlKey(l.url) === key);
    if (dup) return { ok: true, changed: false, duplicate: true, link: dup, initiative: rec, file: this.file };
    const at = nowIso(this.now());
    const link = {
      id: newLinkId(this.now()),
      title: cleanTitle,
      description: cleanLinkDescription(prose),
      url: cleanUrl,
      kind: cleanKind,
      order: links.length + 1,
      // WHEN IT WAS ADDED, on the row itself (row 1181): the same instant the card's recency stamp takes below, so the
      // date the section draws and the card's own last change agree at the moment of the add. Every kind is stamped by
      // this one line - the kind is validated above and never decides whether a stamp is written.
      createdAt: at,
    };
    // The card changed - a reference joined it - so its recency stamp moves with the list's own save (one write, so
    // the row and the stamp cannot land apart).
    const next = { ...rec, links: [...links, link], lastChangedAt: at };
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? next : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the link was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(`initiatives: linked "${clip(link.title, 80)}" (${link.kind}) on "${rec.title}" (${rec.id}) by ${String(by || "reader")}`);
    return { ok: true, changed: true, link, initiative: next, file: this.file };
  }

  // AMEND one link's fields. Every field is optional (an absent one keeps its stored value) and every field that IS
  // sent is checked by the same rules addLink uses - so an edit cannot slip a foreign kind or a `file:` URL past the
  // guard the create refused. The id and the position are never rewritten here: a reorder is its own write.
  editLink({ initiative = "", link: linkId = "", title = undefined, description = undefined, url = undefined, kind = undefined, by = "reader" } = {}) {
    // THE REGISTRY OWNS THE ROW when one is wired. The pane's own guard is kept here: an initiative that does not
    // exist is a 404 with this store's sentence, exactly as it was before the registry.
    if (this.links) {
      const owner = this.initiativeById(initiative);
      if (!owner) return { ok: false, notFound: true, error: `no such initiative: ${initiative || "(none)"}` };
      const out = this.links.editForInitiative({ initiative, link: linkId, title, description, url, kind, by });
      // An amended link is a modification of the card; an edit that changed nothing (changed: false) is not.
      if (out.ok && out.changed !== false) this.stampChanged(initiative, by, "a link edited");
      return out.ok ? { ...out, initiative: this.initiativeById(initiative) || owner } : out;
    }
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.initiatives.find((i) => i.id === String(initiative || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such initiative: ${initiative || "(none)"}` };
    const links = Array.isArray(rec.links) ? rec.links : [];
    const index = links.findIndex((l) => l.id === String(linkId || ""));
    if (index < 0) return { ok: false, notFound: true, error: `no such link on "${rec.title}": ${linkId || "(none)"}` };
    if (title === undefined && description === undefined && url === undefined && kind === undefined) {
      return { ok: false, error: "nothing to change: send a title, a description, a url, a kind, or several" };
    }
    const cur = links[index];
    const next = { ...cur };
    const fields = [];
    if (title !== undefined) {
      const cleanTitle = normaliseLabel(title);
      if (!cleanTitle) return { ok: false, cap: "link-title", error: "a link needs a title - one line saying what it points at" };
      if (cleanTitle.length > LINK_TITLE_MAX) {
        return { ok: false, cap: "link-title", error: `a link title is at most ${LINK_TITLE_MAX} characters - this one is ${cleanTitle.length}` };
      }
      if (cleanTitle !== cur.title) {
        next.title = cleanTitle;
        fields.push("title");
      }
    }
    if (url !== undefined) {
      const cleanUrl = String(url ?? "").trim();
      if (!noteUrlOf(cleanUrl)) {
        return { ok: false, cap: "link-url", error: `a link has to be an http(s) url - "${clip(cleanUrl, 80) || "(none)"}" is not one` };
      }
      if (cleanUrl.length > LINK_URL_MAX) {
        return { ok: false, cap: "link-url", error: `a link is at most ${LINK_URL_MAX} characters - this one is ${cleanUrl.length}` };
      }
      if (cleanUrl !== cur.url) {
        const key = noteUrlKey(cleanUrl);
        const clash = links.find((l, at) => at !== index && noteUrlKey(l.url) === key);
        if (clash) return { ok: false, duplicate: true, error: `that url is already on "${rec.title}" as another link - one row per reference` };
        next.url = cleanUrl;
        fields.push("url");
      }
    }
    if (description !== undefined) {
      const prose = normaliseNoteText(description);
      if (prose.length > LINK_DESCRIPTION_MAX) {
        return { ok: false, cap: "link-description", error: `a link description is at most ${LINK_DESCRIPTION_MAX} characters - this one is ${prose.length}` };
      }
      const cleanDescription = cleanLinkDescription(prose);
      if (cleanDescription !== cur.description) {
        next.description = cleanDescription;
        fields.push("description");
      }
    }
    if (kind !== undefined) {
      const given = String(kind ?? "").trim();
      if (!given) {
        return { ok: false, cap: "link-kind", error: `the kind is required - a link is one of ${LINK_KINDS.join(", ")}; the pane detects one from the url as a convenience, and this check is the guard` };
      }
      const cleanKind = normaliseKind(given);
      if (!LINK_KINDS.includes(cleanKind)) {
        return { ok: false, cap: "link-kind", error: `the kind is required and "${clip(given, 40)}" is not one of them - a link is one of ${LINK_KINDS.join(", ")}; a missing or foreign kind is refused, never guessed` };
      }
      if (cleanKind !== cur.kind) {
        next.kind = cleanKind;
        fields.push("kind");
      }
    }
    if (!fields.length) return { ok: true, changed: false, link: cur, initiative: rec, file: this.file };
    const list = links.slice();
    list[index] = next;
    const updated = { ...rec, links: list, lastChangedAt: nowIso(this.now()) };
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? updated : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the change was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(`initiatives: edited a link (${fields.join(" and ")}) on "${rec.title}" (${rec.id}) by ${String(by || "reader")}`);
    return { ok: true, changed: true, link: next, fields, initiative: updated, file: this.file };
  }

  // REMOVE one link. The remaining rows are renumbered 1..n in the same save, so the list never keeps a hole where an
  // arrow's disabled end would be wrong until the next reorder.
  deleteLink({ initiative = "", link: linkId = "", by = "reader" } = {}) {
    // THE REGISTRY KEEPS THE ROW, and only this initiative's chip goes: the same reference may belong to another
    // initiative, or to none, and a link is taken off the board by its own Put away, never by a pane's Delete.
    if (this.links) {
      const owner = this.initiativeById(initiative);
      if (!owner) return { ok: false, notFound: true, error: `no such initiative: ${initiative || "(none)"}` };
      const out = this.links.deleteForInitiative({ initiative, link: linkId, by });
      // A LINK TAKEN OFF THE CARD IS A MODIFICATION, exactly as adding one is: the reference left, so the card's
      // recency stamp moves. The registry keeps the row - only this initiative's chip goes.
      if (out.ok && out.changed !== false) this.stampChanged(initiative, by, "a link removed");
      return out.ok ? { ...out, initiative: this.initiativeById(initiative) || owner } : out;
    }
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.initiatives.find((i) => i.id === String(initiative || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such initiative: ${initiative || "(none)"}` };
    const links = Array.isArray(rec.links) ? rec.links : [];
    const index = links.findIndex((l) => l.id === String(linkId || ""));
    if (index < 0) return { ok: false, notFound: true, error: `no such link on "${rec.title}": ${linkId || "(none)"}` };
    const deleted = links[index];
    const next = { ...rec, links: orderLinks(links.filter((l) => l.id !== deleted.id)), lastChangedAt: nowIso(this.now()) };
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? next : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the delete was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(`initiatives: deleted the link "${clip(deleted.title, 80)}" on "${rec.title}" (${rec.id}) by ${String(by || "reader")}`);
    return { ok: true, changed: true, deleted, initiative: next, file: this.file };
  }

  // SET THE ORDER. `ids` is the whole section, once each, in the order the reader put it: a list that is missing one
  // of this initiative's links, names a stranger, or repeats an id is REFUSED rather than half-applied - an order that
  // silently dropped a row would delete a reference nobody asked to delete. Position is 1-based on the way out.
  reorderLinks({ initiative = "", ids = [], by = "reader" } = {}) {
    if (this.links) {
      const owner = this.initiativeById(initiative);
      if (!owner) return { ok: false, notFound: true, error: `no such initiative: ${initiative || "(none)"}` };
      const out = this.links.reorderForInitiative({ initiative, ids, by });
      return out.ok ? { ...out, initiative: owner } : out;
    }
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const rec = this.doc.initiatives.find((i) => i.id === String(initiative || ""));
    if (!rec) return { ok: false, notFound: true, error: `no such initiative: ${initiative || "(none)"}` };
    const links = orderLinks(Array.isArray(rec.links) ? rec.links : []);
    const wanted = (Array.isArray(ids) ? ids : []).map((id) => String(id ?? "").trim());
    const known = new Set(links.map((l) => l.id));
    if (wanted.length !== links.length) {
      return {
        ok: false,
        cap: "links",
        error: `a reorder needs every link id, once - this initiative holds ${links.length} link${links.length === 1 ? "" : "s"} and the request named ${wanted.length}`,
      };
    }
    if (new Set(wanted).size !== wanted.length) return { ok: false, cap: "links", error: "a reorder names an id twice - every link appears exactly once" };
    const stranger = wanted.find((id) => !known.has(id));
    if (stranger !== undefined) {
      return { ok: false, notFound: true, error: `no such link on "${rec.title}": ${stranger || "(none)"} - the reorder names the whole section` };
    }
    const same = links.every((l, at) => l.id === wanted[at]);
    if (same) return { ok: true, changed: false, links, initiative: rec, file: this.file };
    const byId = new Map(links.map((l) => [l.id, l]));
    const ordered = wanted.map((id, at) => ({ ...byId.get(id), order: at + 1 }));
    const next = { ...rec, links: ordered };
    this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? next : i));
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the order was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(`initiatives: reordered the ${ordered.length} links on "${rec.title}" (${rec.id}) by ${String(by || "reader")}`);
    return { ok: true, changed: true, links: ordered, initiative: next, file: this.file };
  }

  // ADD or REMOVE one tree, for one initiative. Called by the permission box's resumed action, never by a plain POST:
  // the route asks first and passes THIS in as the resume, so nothing here runs until the reader answered.
  //
  // IT WRITES BOTH SECTIONS OF THE CARD (queue row 994). A filing names two things: the WORKTREE the row carries, when
  // it has one, and the ASSISTANT whose queue the row lives in, always. The tree is what the Projects section draws; the
  // assistant is what the Assistants section lists, and a row with no tree has only the second. So `assistant` (or
  // `assistants`, the plural the route uses when several rows name one tree) is recorded on the initiative itself, and
  // a move that names no tree is a legal filing of an assistant alone. Both halves are idempotent: a pair already
  // recorded adds nothing, writes nothing, and answers `changed: false` - the same answer a second attach of one tree
  // has always given.
  //
  // ONE EVENT, NOT TWO. A filing that adds a tree and an assistant at once writes ONE attach history entry that names
  // both, so a card's history reads as the act the caller made rather than as two writes that happened to be adjacent.
  move({ tree = "", initiative = "", action = "add", by = "reader", assistant = "", assistants = undefined, branch = "" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const key = normTreePath(tree);
    const verb = String(action || "add").toLowerCase();
    if (verb !== "add" && verb !== "remove") return { ok: false, error: `a move is add or remove, not ${action || "(none)"}` };
    const wanted = [];
    for (const item of Array.isArray(assistants) ? assistants : [assistant]) {
      const id = String(item ?? "").trim();
      if (id && !wanted.includes(id)) wanted.push(id);
    }
    if (!key && verb === "add" && !wanted.length) return { ok: false, error: "a move needs a worktree path" };
    if (!key && verb === "remove") return { ok: false, error: "a move needs a worktree path" };
    const rec = this.initiativeById(initiative);
    if (!rec) return { ok: false, error: `no such initiative: ${initiative || "(none)"}` };
    const cur = key ? this.doc.trees[key] || { path: displayTreePath(tree), initiatives: [], at: null, by: null, branch: null, members: {} } : null;
    const has = Boolean(cur && cur.initiatives.includes(rec.id));
    const recorded = (Array.isArray(rec.assistants) ? rec.assistants : []).map((a) => a.id);
    const fresh = verb === "add" ? wanted.filter((id) => !recorded.includes(id)) : [];
    // NOTHING NEW IS NOT A WRITE. A tree already attached and an assistant already recorded answer the same
    // `changed: false` a second attach always has: the caller reads the map as it stands, and no journal, history or
    // lastChanged stamp moves for a pair that was already there. The tree half counts only when there is one to add
    // and it is not already in - an assistant recorded at the filing of a row, followed by the cut that gives that
    // row its tree, is TWO acts and the second still has the membership to write.
    const treeNeeded = Boolean(key) && !has;
    if (verb === "add" && !treeNeeded && !fresh.length) return { ok: true, changed: false, initiative: rec, tree: cur ? { ...cur } : null, file: this.file };
    if (verb === "remove" && !has) return { ok: true, changed: false, initiative: rec, tree: cur ? { ...cur } : null, file: this.file };
    const at = nowIso(this.now());
    const actor = String(by || "reader");
    // ---- the tree half ----------------------------------------------------------------------------------------------
    // ONLY WHEN THE MEMBERSHIP ITSELF MOVED. A filing that adds an assistant to a tree already attached must not restamp
    // the attachment (`attachedAt`/`attachedBy` are what the `own` tier reads), so `next` is built on a real add or
    // remove, never on the assistant half alone.
    const treeMoves = Boolean(key) && ((verb === "add" && !has) || (verb === "remove" && has));
    let next = null;
    let trees = this.doc.trees;
    if (treeMoves) {
      const members = { ...(cur.members || {}) };
      if (verb === "add") members[rec.id] = { at, by: actor };
      else delete members[rec.id];
      next = {
        path: cur.path || displayTreePath(tree),
        initiatives: verb === "add" ? [...cur.initiatives, rec.id] : cur.initiatives.filter((id) => id !== rec.id),
        at,
        by: actor,
        // The branch is written with the FIRST filing that knows it and never blanked by a later one that does not.
        branch: verb === "add" ? String(branch || "").trim() || cur.branch || null : cur.branch || null,
        members,
      };
      trees = { ...this.doc.trees };
      if (next.initiatives.length) trees[key] = next;
      else delete trees[key];
      this.doc.trees = trees;
    }
    // ---- the assistant half -----------------------------------------------------------------------------------------
    if (fresh.length) {
      const assistantsNext = [...(Array.isArray(rec.assistants) ? rec.assistants : []), ...fresh.map((id) => ({ id, at, by: actor }))].slice(-ASSISTANTS_MAX);
      this.doc.initiatives = this.doc.initiatives.map((i) => (i.id === rec.id ? { ...i, assistants: assistantsNext } : i));
    }
    // The initiative keeps the same event the attachment records: one history, whoever moved what, so a removal can be
    // read against the actor who put the tree there instead of guessed (lib/initiative-permissions.js).
    // A TREE JOINING OR LEAVING IS A MODIFICATION OF THE CARD: its tasks come and go with it, which is the "tasks
    // added or removed" half of the definition - and it is stamped here, at the write, never derived from the queue.
    // An assistant-only filing is the same modification: the card's Assistants section is part of what the write changed.
    this.doc.initiatives = this.doc.initiatives.map((i) =>
      i.id === rec.id
        ? {
            ...withHistory(i, {
              at,
              by: actor,
              action: verb === "add" ? "attach" : "detach",
              tree: next ? next.path : null,
              detail: rec.title,
              // The assistant the filing recorded, on the event itself: a no-tree filing's history line has no tree to
              // name, and "attached a worktree" would be a false sentence for it.
              assistant: fresh[0] || null,
            }),
            lastChangedAt: at,
          }
        : i,
    );
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the move was not saved: ${wrote.error}` };
    }
    this.indexCache = null;
    this.log(
      `initiatives: ${verb} ${next ? next.path : `assistant ${fresh.join(", ") || "(none)"}`} ${verb === "add" ? "to" : "from"} "${rec.title}" (${rec.id}) by ${actor}`,
    );
    const stored = this.initiativeById(rec.id);
    return { ok: true, changed: true, initiative: stored || rec, tree: next ? next : null, file: this.file };
  }

}
