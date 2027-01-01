// The initiatives: one tab's read, the writes a reader or an assistant may make, and the permission tier that decides
// which of them asks first.
//
//   GET  /api/initiatives              the store, every active initiative with its projects, worktrees and history, and
//                                      the assistants that have worked on it (counts and recency); plus the archived
//                                      records in their own list, which nothing else in the panel reads
//   POST /api/initiatives              { title, description } - create
//   POST /api/initiatives/update       { id, title?, description? } - edit the words only
//   POST /api/initiatives/notes/add    { id, text, url?, label?, by? } - append one note to the initiative's log
//   POST /api/initiatives/notes/edit   { id, note, text?, label?, by? } - amend one entry's words or a link's label
//   POST /api/initiatives/notes/delete { id, note, by? } - remove one entry
//                                      THE THREE NOTE ROUTES NEVER ASK. The tier governs the map (whose worktrees
//                                      belong to what); a note is memory written on a record the reader already has,
//                                      and the assistant half of this feature logs notes from finished turns. A
//                                      question per note would make the log useless exactly where it matters. Each
//                                      write records its actor on the note itself and in the panel's log.
//   POST /api/initiatives/move         { tree, initiative, action: "add"|"remove" } - attach or detach, unless the
//                                      tier says this change has to ask
//   POST /api/initiatives/reorder      { id, to, by? } - move one ACTIVE initiative to a 1-based position, immediately.
//                                      ITS OWN PATH ON PURPOSE: `/move` above means a TREE, and a reorder posted there
//                                      would detach a worktree. `to` is the index in the list the tab draws, the same
//                                      contract as POST /api/waves/move, and the answer is the whole document the next
//                                      GET would answer, so the tab and the store cannot disagree about the order.
//   POST /api/initiatives/archive      { id, by? } - put one away, REFUSED while anything under it is open. The refusal
//                                      names the blocking rows (`blocked`: wave/task id and title) and reads its liveness
//                                      from the wave fold (archiveBlockers below), not from a second opinion.
//   POST /api/initiatives/restore      { id, by? } - put it back at the position it was archived with
//
//   GET    /api/initiatives/tags       the board's tag registry (lib/initiative-tags.js): every tag with its id, ident,
//                                      name, description, colour and createdAt, plus the palette and the caps. The tab
//                                      reads the same document inside GET /api/initiatives (`tags`), so the pane needs no
//                                      second request to draw its filter row; this route is for a caller that wants the
//                                      vocabulary alone.
//   POST   /api/initiatives/tags       { ident, name, description?, color? } - create one. 201 with the tag.
//   PATCH  /api/initiatives/tags       { id, ident?, name?, description?, color? } - rename or recolour the ONE entry,
//                                      which is what makes every card and every saved filter follow in one write.
//   DELETE /api/initiatives/tags       { id, confirm? } - delete it. REFUSED (409) while any initiative carries it,
//                                      with the COUNT and the titles in the sentence; `confirm: true` deletes it and
//                                      takes the id off every initiative in one save (Initiatives.dropTag).
//                                      THE THREE REGISTRY WRITES ARE THE READER'S ALONE. An assistant may apply an
//                                      existing tag (initiative create/update `tagIds`) but may not mint, rename or delete
//                                      one: a `by` that is not "reader" is a 403, because the board's vocabulary is the
//                                      reader's to decide and a worker that could rename a tag could silently reorganise
//                                      every filter the reader keeps. None of the three asks the permission tier - the
//                                      tier governs the MAP (which trees belong to what), not the words on the cards.
//
// WHY THE TIER IS A SETTING AND NOT FOUR ROUTES. The reader's question is "how often do I want to be interrupted about
// this map", and the answer is one of four levels (lib/initiative-permissions.js). The level decides ONLY whether the
// panel parks the question: the card, its wording, its once/deny answer and the resume closure are the same at every
// level, so moving the setting changes how often the reader is asked, not what a change does. At the levels that do
// not ask, the change is made at once and written into the initiative's history with the actor and the time, so an
// unasked change is still a recorded one.
//
// THE WRITES ARE THEIR OWN FILE. routes/initiatives-write.js holds the tag registry, the GET the tab draws and every
// POST/PATCH/DELETE this prefix answers, composed below by createInitiativeWrites.
//
// THE READ IS ITS OWN FILE TOO. routes/initiatives-read.js holds the fold the tab draws (initiativesView), the
// liveness the archive refusal names (archiveBlockers) and the three private helpers only the fold reads, moved line
// for line by row 516. Both public names are re-exported below, so this file is still the prefix's entry point. What
// stays here is the prefix, its two constants, the read's memo and the factory that composes the two halves.
//
// THE STORE IS REFUSED, NOT REPAIRED. Every write answers 409 with lib/initiatives.js's own sentence when the file
// exists and cannot be read, and that check runs BEFORE a question is parked: a card whose answer could only fail is
// worse than no card. The read carries the same status (`readable`, `error`, `file`) so the tab can say it.
//
// THE WAVE STORE IS THE AUTHORITY ON A WAVE, AND THIS TAB'S READ IS A MEMO OF A JOIN. GET /api/waves folds the wave
// store on every request; GET /api/initiatives answers a document kept for a moment and rebuilt behind the reader
// (cachedView). The memo is therefore served only while it was built against the wave store's current file, status and
// `mtimeMs:size` stamp, and while the member rows that can open or close a wave are unchanged: two callers cannot get
// two answers about whether a wave exists, is open, or has become unreadable. When the store moves, this read waits for
// a fresh fold rather than answering a lane the waves route would contradict. Everything else in the join (the board
// rows behind a gate's evidence, the queue rows that name no wave) keeps the memo's small window: those are reads of
// the world, not of the store, and the wave records they decorate are the same ones both routes fold.

import { normTreePath } from "../lib/initiatives.js";
import { initiativeTierFrom } from "../lib/initiative-permissions.js";
import { initiativeOrderModeFrom } from "../lib/initiative-view-order.js";
import { taskWithOwner, waveEvidenceNeeds, waveFileExistsPaths } from "../lib/waves.js";
import { readQueueFile } from "../lib/assistant/queue.js";
// The read's cache is a file beside the store (see cachedView): the tab's first read after a restart must not wait on
// the evidence join.
import { existsSync, readFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import path from "node:path";
// The read's own phase clock (off unless the request asks with `?profile=1`): a seam times itself so a slow answer can
// be cut at the seam that is slow rather than at the total.
import { timeAsync, timeSync } from "../lib/read-profile.js";
// The read half of this prefix: the fold, the archive blockers and the three private helpers only they read, moved by
// row 516. `nameOf` comes back because the write composition still hands it to a move's sentence.
import { archiveBlockers, initiativesView, nameOf } from "./initiatives-read.js";
// The write half of this prefix: the tag registry, the writes and the GET, composed below.
import { createInitiativeWrites } from "./initiatives-write.js";

/** The one path this prefix answers, and the row the mount table in server.js matches on. */
export const INITIATIVES_PATH = "/api/initiatives";
/** The board's tag registry, under the same prefix: `/api/initiatives/tags` (GET/POST/PATCH/DELETE). */
export const TAGS_PATH = `${INITIATIVES_PATH}/tags`;

// THE READ IS ITS OWN FILE (row 516): routes/initiatives-read.js holds the fold and the archive blockers, re-exported
// here so every caller and every test keeps importing this path - the prefix's entry point does not move.
export { archiveBlockers, initiativesView };

export function createInitiativesRoutes({
  initiatives,
  // THE BOARD'S TAG REGISTRY (lib/initiative-tags.js). Optional for a fixture, required for the tag routes: without it
  // GET/POST/PATCH/DELETE /api/initiatives/tags answer 503, and the read's `tags` is null. With it, the read hands the
  // registry over whole and the three writes go through its store.
  tags = null,
  // THE LINKS REGISTRY, for the tag delete's other half: a link may carry a tag as its own with no initiative anywhere,
  // so a delete counts and clears both kinds (routes/initiatives-write.js). Optional, like `tags`.
  links = null,
  remoteWrites,
  getConfig,
  registry,
  store,
  assistant,
  projectForPath,
  sendJson,
  readBody,
  authorised,
  // The wave store and its template read (lib/waves.js, routes/waves.js). Optional: a fixture that predates waves
  // still drives this route, and the tab then draws an empty lane rather than failing.
  waves = null,
  templateExists = null,
  // The live evidence behind a wave gate (lib/wave-evidence.js): the pull request read through the host's API and
  // the landing judged by content on origin/main. Supplied by the composition root, which is the only place the host
  // mapping and the project registry live. Absent, thrown, or missing a member, the gate reads cannot tell and blocks.
  waveEvidence = null,
  // Called after a write the tab should see at once (create, edit, an answered move): the composition root invalidates
  // the board snapshot and broadcasts it, so a chart chip appears the moment a membership changes rather than on the
  // next unrelated repaint. Defaulted so a fixture can drive the routes without a server.
  onChange = () => {},
  // THE BOARD'S UNFILED COUNT (row 975, R10): the tree half of lib/initiative-stats.js, supplied by the composition
  // root because only it holds the board's rows. It rides the tab's document (`board`) so the head's number and the
  // press beside it are drawn from the same read as the cards. Absent, the document carries `board: null` and the tab
  // draws no line.
  boardCounts = null,
  log = () => {},
} = {}) {
  if (!initiatives) throw new Error("createInitiativesRoutes needs the Initiatives store");
  if (!remoteWrites) throw new Error("createInitiativesRoutes needs RemoteWrites for the move question");
  if (typeof getConfig !== "function") throw new Error("createInitiativesRoutes needs getConfig from the composition root");
  if (typeof projectForPath !== "function") throw new Error("createInitiativesRoutes needs projectForPath from the composition root");
  if (typeof sendJson !== "function" || typeof readBody !== "function" || typeof authorised !== "function") {
    throw new Error("createInitiativesRoutes needs sendJson, readBody and authorised from the server's transport");
  }

  const rowFor = (project, treePath) => {
    const key = normTreePath(treePath);
    const rows = typeof store?.rowsFor === "function" ? store.rowsFor(project) || [] : [];
    return rows.find((r) => normTreePath(r.path) === key) || null;
  };
  // Per-rebuild indexed row lookup so `view()` never rescans `store.rows` linearly on every tree/task/wave lookup.
  const makeRowLookup = () => {
    if (store?.rows instanceof Map) {
      const byProject = new Map();
      for (const [rawKey, row] of store.rows) {
        const sep = String(rawKey).indexOf("::");
        if (sep < 0) continue;
        const project = String(rawKey).slice(0, sep);
        const treeKey = normTreePath(row?.path);
        let inner = byProject.get(project);
        if (!inner) {
          inner = new Map();
          byProject.set(project, inner);
        }
        if (!inner.has(treeKey)) inner.set(treeKey, row);
      }
      return (project, treePath) => byProject.get(String(project))?.get(normTreePath(treePath)) || null;
    }
    const byProject = new Map();
    return (project, treePath) => {
      const proj = String(project);
      let inner = byProject.get(proj);
      if (!inner) {
        inner = new Map();
        const rows = typeof store?.rowsFor === "function" ? store.rowsFor(project) || [] : [];
        for (const r of rows) {
          const k = normTreePath(r?.path);
          if (!inner.has(k)) inner.set(k, r);
        }
        byProject.set(proj, inner);
      }
      return inner.get(normTreePath(treePath)) || null;
    };
  };
  // The level in force is read from the live config on EVERY request, not captured at boot: the settings route writes
  // `config.initiativePermissions`, and a card that still asked under a level the reader has just relaxed would be a
  // setting that only applies after a restart.
  const tierOf = () => initiativeTierFrom(getConfig()?.initiativePermissions);
  // THE ORDER IN FORCE is the panel's own preference (config.json `initiativeOrder`), read on every request for the
  // tier's reason: a save applies to the next read rather than to the next boot, and every browser agrees.
  const orderModeOf = () => initiativeOrderModeFrom(getConfig()?.initiativeOrder);
  // Who is making the change. The page sends nothing and means the reader; an assistant sends its own id, and that id
  // is what the history records and what the `own` tier compares against the attachment's actor.
  const actorOf = (payload) => String(payload?.by || payload?.actor || "").trim() || "reader";
  const unreadable = () => {
    const status = initiatives.statusOf();
    if (status.readable) return null;
    return {
      refused: "unreadable",
      file: status.file,
      error: `${status.file || "the initiative store"} could not be read (${status.error || "unknown error"}) - it was NOT overwritten. Fix or move that file, then try again: every initiative on the board lives in it.`,
    };
  };
  // The members' rows, flattened EXACTLY as initiativesView builds them, so the evidence keys and the fold's member
  // keys are the same strings. Each row goes into the queue read and the evidence read unchanged; `waveMemberKey`
  // reads the task's own id and worktree, never the assistant it came from. `queueById` shares each assistant's
  // resolved queue view with `initiativesView` so `queueView(rec.id, queueContext)` runs once per assistant per rebuild.
  const waveTasks = (queueContext = null, queueById = null) => {
    const out = [];
    for (const rec of Array.isArray(assistant?.assistants) ? assistant.assistants : []) {
      let q = null;
      try {
        q = typeof assistant?.queueView === "function" ? assistant.queueView(rec.id, queueContext) : null;
      } catch {
        q = null; // its own pane reports the error; a wave read must not fail because one queue did
      }
      if (queueById) queueById.set(rec.id, q);
      const label = typeof assistant?.roleLabelOf === "function" ? assistant.roleLabelOf(rec) : "";
      for (const task of Array.isArray(q?.tasks) ? q.tasks : []) out.push(taskWithOwner(task, rec, label));
    }
    return out;
  };
  // One evidence read per request, shared by every initiative's lane: a Map keyed by waveMemberKey, or null when no
  // reader was supplied or the read threw. Null is cannot-tell for every gate - the fold still paints, the gates
  // never pass. `checks` is the gate vocabulary this answer contains (lib/waves.js `waveEvidenceNeeds`), so the read
  // asks the host and git for the halves a gate here actually consumes and no others.
  const evidenceFor = async (tasks, paths, checks, lookup = rowFor) => {
    if (typeof waveEvidence !== "function") return null;
    try {
      const map = await waveEvidence({ tasks, rowFor: lookup, paths, checks });
      if (map instanceof Map) return map;
      log("initiatives: the wave evidence reader answered no map, so every gate reads cannot tell");
    } catch (error) {
      log(`initiatives: the wave evidence read failed, so every gate reads cannot tell: ${String((error && error.message) || error)}`);
    }
    return null;
  };
  // `view` is async because the gates are a live read. It answers the whole document the tab draws; every caller
  // awaits it, so a POST's answer carries the same lane the next GET would.
  const view = async () => {
    // One queue context and one queueView map for the whole answer: waveTasks and the fold's queueFor both read from
    // the same map so each assistant's queue is built once per rebuild.
    const queueContext = typeof assistant?.queueContext === "function" ? assistant.queueContext() : null;
    const queueById = new Map();
    const tasks = timeSync("queues", () => waveTasks(queueContext, queueById));
    // Every wave this answer will fold: its gates are what decide which members owe an evidence read, and every
    // artefact path a `file-exists` gate names is read once for the whole answer.
    const records = timeSync("gate-paths", () => (typeof initiatives?.initiativeList === "function" ? initiatives.initiativeList() : []).flatMap((init) => (waves && typeof waves.wavesFor === "function" ? waves.wavesFor(init.id) : [])));
    const needs = timeSync("gate-paths", () => waveEvidenceNeeds(records));
    const paths = timeSync("gate-paths", () => waveFileExistsPaths(records));
    // THE MEMBERS A GATE CAN READ, and no others. A task in no wave, or in a wave whose gates judge its board row,
    // has no evidence a gate here consults: reading it would spend a host call and a git spawn on a field nobody
    // draws. The fold still receives every task (`boardTasks: tasks`), so membership and the lane are unchanged.
    const wanted = new Set(needs.waveIds);
    const members = wanted.size ? tasks.filter((task) => wanted.has(String(task?.waveId ?? ""))) : [];
    const storeGen = typeof store?.generation === "number" ? store.generation : null;
    const rowLookup = timeSync("row-index", () => makeRowLookup());
    const evidence = await timeAsync("evidence", () => evidenceFor(members, paths, needs.checks, rowLookup));
    const foldRowLookup =
      storeGen !== null && store?.generation === storeGen ? rowLookup : timeSync("row-index", () => makeRowLookup());
    return timeSync("fold", () =>
      initiativesView({
        initiatives,
        projectForPath,
        rowFor: foldRowLookup,
        assistants: Array.isArray(assistant?.assistants) ? assistant.assistants : [],
        queueFor: (id) => (queueById.has(id) ? queueById.get(id) : null),
        ownerLabel: (rec) => (typeof assistant?.roleLabelOf === "function" ? assistant.roleLabelOf(rec) : ""),
        tier: tierOf(),
        orderMode: orderModeOf(),
        waves,
        templateExists,
        boardTasks: tasks,
        tagStore: tags,
        boardCounts,
        evidenceFor: (member) => (evidence ? evidence.get(member.key) || null : null),
      }),
    );
  };

  // THE MEMO'S KEY: the store facts a memoised document was built against. The tab's read is a memo (cachedView) and
  // the writes are live, so a document folded before a store change is not an answer to this read.
  //
  // TWO STORES DECIDE IT. The wave store's identity - its file, whether it can be read, and its `mtimeMs:size` stamp -
  // is one half: the waves route reads the store on every request, and a memo built against another state would
  // contradict it. The initiatives store it MEMOISES is the other half (queue row 1247): its own file, found,
  // readable and stamp are in the key, so a scrub, a hand edit or the other panel's save invalidates the document
  // built before it. Before that half the memo could outlive the data behind it for as long as no wave moved.
  //
  // The member rows are in the key for the wave store's reason: a wave's open or closed state is folded from the
  // tasks that name it, and a queue write is not a wave write, so nothing else would notice one. Only rows that NAME
  // a wave are in it: an unrelated task's churn costs no rebuild.
  const viewKey = () => {
    const store = initiatives.statusOf();
    const storeStamp = typeof initiatives.stampOf === "function" ? initiatives.stampOf() : null;
    const waveStatus = waves && typeof waves.statusOf === "function" ? waves.statusOf() : null;
    const waveStamp = waves && typeof waves.stampOf === "function" ? waves.stampOf() : null;
    const members = [];
    for (const rec of Array.isArray(assistant?.assistants) ? assistant.assistants : []) {
      let queue = null;
      // THE QUEUE FILE, NOT THE DECORATED VIEW. `queueView` builds a queue context (every job summarised, every row
      // indexed) and this key is computed on every tab read; the key needs only the row's own fields, and
      // `readQueueFile` answers from its stat cache when nothing moved. Decoration adds the row and the run verdict, it
      // never rewrites `state`, `waveId`, `worktree` or the named abandonment.
      try {
        const file = typeof assistant?.queuePathOf === "function" ? assistant.queuePathOf(rec) : null;
        queue = file ? readQueueFile(file) : null;
      } catch {
        queue = null; // a queue that cannot be read is no wave fact; its own pane reports the error
      }
      for (const task of Array.isArray(queue?.tasks) ? queue.tasks : []) {
        const waveId = String(task?.waveId ?? "").trim();
        if (!waveId) continue;
        members.push(
          `${rec.id}:${task?.id ?? ""}:${waveId}:${String(task?.state || "")}:${task?.worktree ? "tree" : "no-tree"}:${JSON.stringify(task?.abandoned ?? null)}`,
        );
      }
    }
    members.sort();
    return JSON.stringify([
      store.file,
      store.found,
      store.readable,
      storeStamp,
      waveStatus ? waveStatus.file : "no-wave-store",
      waveStatus ? waveStatus.found : null,
      waveStatus ? waveStatus.readable : null,
      waveStatus ? waveStamp : null,
      members,
    ]);
  };

  // THE READ ANSWERS AT ONCE AND REBUILDS BEHIND THE READER. The join is the tab's whole document but the expensive
  // part of it is the wave gate evidence (PR reads and landing judgements per member, lib/wave-evidence.js), which
  // measured 25-52s on 2026-11-23 while the panel walked the fleet - longer than the client's 12s timeout, so the tab
  // showed "the panel server did not answer" and never got a first document to cache. The last built document is
  // therefore kept (in memory and on disk beside the store): a read returns it immediately and a stale one schedules a
  // rebuild for the next read. A write still drops it and answers with a fresh build, so a change is never read back
  // from a cache built before it.
  //
  // THE MEMO CARRIES THE KEY IT WAS BUILT AGAINST (viewKey). A read whose key does not match is answered by a build,
  // not by the memo: the waves route answers its store on every request, the initiatives store is the document this
  // memo IS, and a memo built against a different state - a wave created, edited or removed, an initiative or tree
  // record written by a scrub or another panel, a file that became unreadable - is exactly the pair of answers this
  // rule exists to make impossible. The cost is one blocking fold after such a change, which is the read that would
  // otherwise have shown a wave or a tree the store says is there.
  let viewCache = loadViewCache(); // { at, doc, key, tier }
  let building = null;
  const VIEW_STALE_MS = 2000;

  function viewCacheFile() {
    try {
      return path.join(path.dirname(initiatives.statusOf().file), "initiatives-cache.json");
    } catch {
      return null;
    }
  }
  function loadViewCache() {
    const file = viewCacheFile();
    if (!file || !existsSync(file)) return null;
    try {
      const raw = JSON.parse(readFileSync(file, "utf8"));
      // A document written before the key existed cannot say which wave store it was built from, so it is loaded with
      // no key and the first read after this version rebuilds instead of answering it. It is rewritten with a key at
      // the end of that build, so the restart's fast answer is lost only once.
      if (raw && raw.doc && Array.isArray(raw.doc.initiatives)) {
        // A document written before the tier was in the key is loaded with no tier and rebuilds on the first read,
        // the same way a document written before the wave key existed does: a memo that cannot say which level it
        // was folded under is not an answer to a read under a different one.
        return {
          at: Number(raw.at) || 0,
          doc: raw.doc,
          key: typeof raw.key === "string" ? raw.key : null,
          tier: typeof raw.tier === "string" ? raw.tier : null,
          // The order in force when the document was folded. A cache written before this key existed carries none and
          // rebuilds once, the same way one written before the tier did.
          mode: typeof raw.mode === "string" ? raw.mode : null,
        };
      }
    } catch {
      /* a corrupt cache is no cache */
    }
    return null;
  }
  let cacheWriteInFlight = null;
  let pendingCacheEntry = null;
  function saveViewCache(entry) {
    const file = viewCacheFile();
    if (!file) return Promise.resolve();
    pendingCacheEntry = entry;
    if (cacheWriteInFlight) return cacheWriteInFlight;
    // Serialized async temp+rename so writing the large initiatives cache never stalls the event loop or races on `.tmp`.
    cacheWriteInFlight = (async () => {
      try {
        while (pendingCacheEntry) {
          const current = pendingCacheEntry;
          pendingCacheEntry = null;
          try {
            const tmp = `${file}.tmp`;
            await writeFile(tmp, JSON.stringify(current), "utf8");
            await rename(tmp, file);
          } catch {
            /* the cache is an optimisation; the read still answers */
          }
        }
      } finally {
        cacheWriteInFlight = null;
      }
    })();
    return cacheWriteInFlight;
  }
  // ONE BUILD, TAKEN AGAINST ONE KEY. The document is folded live and kept only when the wave store (and the member
  // rows in the key) did not move while it was being folded: a document that cannot say which store it was built from
  // is not cached, so the next read rebuilds rather than answering a lane nobody can vouch for.
  // A DOCUMENT IS ANSWERED ONLY UNDER THE LEVEL IT WAS FOLDED AT. The tier decides what a change asks, and the tab
  // draws the level from this document (`tier.id`): a memo folded at `all` served after the reader moved the select
  // to `own` is a Settings row that says one thing and a card that asks another. The tier is read on every request
  // (the route's own rule), so it is part of the key the memo is answered against, not a field captured at boot.
  function rebuildView(key = viewKey()) {
    const tier = tierOf();
    const mode = orderModeOf();
    if (building) return building;
    building = (async () => {
      try {
        const doc = await view();
        const entry = viewKey() === key && tierOf() === tier && orderModeOf() === mode ? { at: Date.now(), doc, key, tier, mode } : null;
        viewCache = entry;
        if (entry) await saveViewCache(entry);
        return doc;
      } finally {
        building = null;
      }
    })();
    return building;
  }
  const cachedView = async () => {
    // A store that has become unreadable is never answered from the cache: `readable: false` and the parser's own
    // sentence are the tab's whole point on that path, and a stale "readable: true" would be a lie the reader would
    // act on. The status check is a stat plus the store's own memoised load, not the join below.
    if (!initiatives.statusOf().readable) {
      viewCache = null;
      return view();
    }
    // THE TWO STORES DECIDE WHETHER THIS MEMO IS AN ANSWER. GET /api/waves reads its store on every request, and this
    // document is a memo OF the initiatives store; it is served only while it was built against each store's current
    // file, status and stamp. When either store has moved, the read waits for a fresh build rather than answering a
    // lane the waves route would contradict, or a tree list a scrub or another panel has already changed - the
    // difference is a wave that exists and a tab that says it does not, or an attachment to a tree nobody has.
    const key = viewKey();
    const tier = tierOf();
    const mode = orderModeOf();
    if (viewCache && (viewCache.key !== key || viewCache.tier !== tier || viewCache.mode !== mode)) viewCache = null;
    if (viewCache) {
      if (Date.now() - viewCache.at > VIEW_STALE_MS && !building) {
        void rebuildView(key).catch(() => {
          /* the next read retries; this one already has a document to answer with */
        });
      }
      return viewCache.doc;
    }
    // A build already in flight was taken against whatever key it was started with. Wait for it, then answer only if
    // the document it left behind is this key's; otherwise fold again. One extra fold after a racing change is cheaper
    // than an answer the waves route disagrees with.
    // The building branch a few lines up compares both halves of the key too: a build taken under another tier is
    // not this read's answer.
    if (building) {
      await building.catch(() => null);
      if (viewCache && viewCache.key === key && viewCache.tier === tier && viewCache.mode === mode) return viewCache.doc;
    }
    return rebuildView(key);
  };
  const dropView = () => {
    viewCache = null;
  };
  // THE WRITES, COMPOSED IN. routes/initiatives-write.js holds the tag registry, every write this prefix accepts and
  // the GET the tab draws; it is handed the store, the tier reader, the transport and the read's memo, so the moved
  // code reads the names it read here and the answer to a write is the document the memo would answer.
  // WHO OWNS A TREE, for the explicit attach (queue row 994). An attach names a worktree, and the card must also record
  // the assistant whose queue row carries it - the same pair a wave filing writes. The queue files are the only place a
  // row's owner is known (they are the directories the panel keeps), and `readQueueFile` answers from its stat cache
  // when nothing moved, so an attach press pays one read per assistant. Several rows on one tree name several owners;
  // the store records each, because the card's Assistants section is about who worked the work, not about one "owner".
  const ownersForTree = (treePath) => {
    const key = normTreePath(treePath);
    if (!key) return [];
    const out = [];
    for (const rec of Array.isArray(assistant?.assistants) ? assistant.assistants : []) {
      let queue = null;
      try {
        const file = typeof assistant?.queuePathOf === "function" ? assistant.queuePathOf(rec) : null;
        queue = file ? readQueueFile(file) : null;
      } catch {
        queue = null; // a queue that cannot be read is no owner fact; its own pane reports the error
      }
      const owns = (Array.isArray(queue?.tasks) ? queue.tasks : []).some((task) => normTreePath(task?.worktree) === key);
      if (owns && !out.includes(rec.id)) out.push(String(rec.id));
    }
    return out;
  };

  const writes = createInitiativeWrites({
    INITIATIVES_PATH,
    TAGS_PATH,
    initiatives,
    tags,
    links,
    remoteWrites,
    projectForPath,
    sendJson,
    readBody,
    authorised,
    // AN ANSWERED QUESTION WRITES FROM OUTSIDE THIS PREFIX: POST /api/remote-write/answer resumes the parked create,
    // edit or move in server.js, which calls this hook and never the POST path below, so the `dropView()` at the head
    // of every write does not run for it. Dropping the memo at the one hook every write calls is what makes the next
    // GET the map the resumed write left behind instead of the document folded before the reader said yes.
    onChange: (why) => {
      dropView();
      onChange(why);
    },
    log,
    tierOf,
    actorOf,
    unreadable,
    view,
    cachedView,
    rebuildView,
    dropView,
    nameOf,
    archiveBlockers,
    ownersForTree,
    // The board's own row for a tree, so a new attach can write the branch the row already carries (queue row 1247):
    // the page sends no branch, and the route must not record an attach with the one identity the record is missing.
    rowFor,
  });

  const initiativesRoutes = async function initiativesRoutes(req, res, route, url) {
    if (route !== INITIATIVES_PATH && !route.startsWith(`${INITIATIVES_PATH}/`)) return false;
    const config = getConfig() || {};
    const params = url?.searchParams || new URL(req.url || "/", "http://127.0.0.1").searchParams;
    // The whole prefix answers through the write half: the tag registry, its own method guards, the GET, the body
    // parse and every write. The guard above keeps the prefix this file's; the read is the memo it built.
    return writes(req, res, route, url, config, params);
  };
  // THE MEMO IS DROPPED BY A WRITE ON ANOTHER PREFIX TOO. The board-wide links registry answers its own writes, and
  // the Initiatives tab draws the same links: without this hook a link saved from the Links tab would be missing from
  // an initiative's own section until the memo's two-second staleness expired, which is exactly the drift the one
  // registry exists to prevent. The composition root calls this from the links route's onChange.
  initiativesRoutes.dropView = dropView;
  return initiativesRoutes;
}
