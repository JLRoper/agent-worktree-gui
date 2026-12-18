// THE FIVE STORES THAT STILL NAME A TREE NOBODY HAS (queue row 1236).
//
// After 30 trees and 103 branches were removed in one reap, five state stores still held records pointing at trees
// that no longer stand: collisions.json, initiatives.json, initiatives-cache.json, permissions-history.json and
// releases.json. The reap left them alone for a good reason - its scrub drops a record when it names one of the trees
// THIS pass removed, and it must never guess at a record's liveness from the shape of a name. A record that names a
// tree nobody removed is exactly the record a scrub has no business touching.
//
// So each store gets ONE rule, and the rule is the same question asked in that store's own shape:
//
//   an entry is dropped only when its TREE PATH IS GONE **AND** ITS BRANCH IS GONE.
//
// The two halves are read, never inferred:
//
//   the tree     the path does not exist on disk (`treeOnDisk`, existsSync by default). A leftover folder that git
//                no longer registers is still a tree on disk, and keeping it costs one record.
//   the branch   the branch is not in the repository that owns the path: neither `refs/heads/<branch>` nor
//                `refs/remotes/origin/<branch>`. A branch that exists only on origin is live work, so it keeps.
//
// AND EVERY KEPT ENTRY SAYS WHY IT WAS KEPT, because "kept" alone is a verdict a reader cannot check. The reasons, in
// the order the facts are trusted:
//
//   its tree is still on disk                       the path is there; nothing is dead about it
//   its branch still exists                         the tree is gone but the branch is not, which is a tree whose
//                                                   work was never landed (or was landed and kept by hand)
//   it names no branch                              the tree half answered and the branch half cannot: a fixture
//                                                   store, or a record written before the branch field existed
//   git could not be read for <repo>                a failed read is not a deleted branch
//   it names no tree path                           a record with no subject cannot be judged
//
// THE INITIATIVES STORE ASKS THE NO-BRANCH QUESTION WITH ONE MORE FACT (queue row 1247). Its records are the
// panel's map of worktrees, and 312 of them named no branch while their path was gone. A record whose branch no
// source can supply is normally kept, because the branch half cannot be answered. But for THAT store the branch is
// not the only subject: the record names a worktree, the path is gone, and when the caller has asked every source
// the panel owns (the cut book and the board's rows) and none names a branch, there is no worktree left for the
// record to name. The caller says so with `facts.branchSourced(path) === false`; a null or absent answer keeps the
// record, so the panel's own slow pass (which reads no branch sources) never guesses. No branch is ever invented
// from a directory name.
//
// WHERE A STORE CANNOT JUDGE SAFELY IT IS NAMED AND LEFT ENTIRELY ALONE, not emptied:
//
//   permissions-history.json   no record in the store carries a branch (measured 2026-12-18: 0 of 276), and the
//                              record is an APPROVAL: who was asked, what they pressed, when. Its tree names the
//                              context of the decision, not an index the popup opens (`public/core/permissions-history.js`
//                              draws `entry.tree`, never `treePath`). There is no branch half to answer, so the rule
//                              cannot fire, and dropping an approval to make a file smaller is the trade this row
//                              refuses. Verdict: KEPT, with this sentence.
//
//   initiatives-cache.json     not a store at all: it is the Initiatives tab's folded memo (`routes/initiatives.js`
//                              `viewCache`, answered only while its key matches). Editing its document would serve a
//                              page the key cannot vouch for, and its dead rows are derived from initiatives.json, so
//                              the memo is INVALIDATED whole (removed, after a backup) rather than scrubbed entry by
//                              entry. The next read rebuilds it from the scrubbed store.
//
// THE OTHER THREE ARE SCRUBBED, each in its own shape:
//
//   collisions.json            one record per PAIR. A pair is dropped only when BOTH sides are dead: a record whose
//                              other side still stands is the evidence that two trees were touching the same work,
//                              and one live side is enough to keep it. (A side that names no path keeps the record
//                              too: the pair cannot be judged on one leg.)
//   initiatives.json           one record per tree (`doc.trees`, keyed by the lowercased path). Dropping it removes
//                              the tree's membership from every initiative it was attached to - which is the point:
//                              the Initiatives tab otherwise draws an attachment to a tree that cannot be opened.
//                              This store is the one that asks the no-branch question with `branchSourced`: the
//                              tool backfills from the cut book and the board's rows, then says false for a path no
//                              source answered, and only that explicit false drops a no-branch record whose tree is
//                              gone. The panel's own pass reads no sources, so it keeps them.
//   releases.json              one request per tree, capped at 200. A SETTLED request (`removed`, `refused`) is
//                              dropped on the same rule; a `requested` one is still an ask nobody has answered, and a
//                              pending ask is kept however dead its tree looks, because dropping it would silently
//                              cancel a removal the reader asked for.
//
// WHY THE CAPS MAKE THIS MORE THAN TIDINESS: collisions.json holds 300 records (COLLISION_KEEP) and releases.json
// holds 200 (RELEASE_KEEP), and on 2026-12-18 both files were exactly full. A dead record inside a full cap is not
// just a corpse a page re-reads - it is a record that evicts a live one on the next write.
//
// THIS MODULE IS PURE. It reads no file and runs no git: the caller hands in the documents and a `facts` object with
// `treeOnDisk(path)` and `branchLive(path, branch)`. `tools/stale-store-scrub.mjs` is the caller that reads the state
// directory, asks git once per repository, prints the per-store before and after counts, and writes with a backup.
import { existsSync } from "node:fs";

const norm = (value) => String(value ?? "").replace(/\\/g, "/").replace(/\/+$/, "");
const lower = (value) => String(value ?? "").trim().toLowerCase();

/** The verdict kinds one entry can get. `dead` is the only one that drops anything. */
export const TREE_VERDICT = Object.freeze({
  DEAD: "dead",
  TREE_LIVE: "tree-live",
  BRANCH_LIVE: "branch-live",
  NO_BRANCH: "no-branch",
  NO_PATH: "no-path",
  UNREADABLE: "unreadable",
});

/** The store-level verdicts. `scrub` judges entries, `keep` refuses to judge, `invalidate` drops a derived memo. */
export const STORE_VERDICT = Object.freeze({
  SCRUB: "scrub",
  KEEP: "keep",
  INVALIDATE: "invalidate",
});

/**
 * The repository a worktree path belongs to: everything before its `/.worktrees/` segment. A path that carries no
 * such segment is its own repository candidate, which is how the primary checkouts (and one attached folder outside
 * any repo) are read. `null` when the path is empty.
 */
export function repoDirOf(treePath) {
  const full = norm(treePath);
  if (!full) return null;
  const at = full.toLowerCase().indexOf("/.worktrees/");
  return at > 0 ? full.slice(0, at) : full;
}

/** The no-branch policies a store can ask for. `keep` is the default every store but initiatives uses. */
export const NO_BRANCH_POLICY = Object.freeze({
  KEEP: "keep",
  SOURCE_OR_DEAD: "source-or-dead",
});

/**
 * The one liveness rule, per tree.
 *
 * @param {{path?: string, branch?: string}} ref the record's own two fields
 * @param {{treeOnDisk?: (path: string) => boolean, branchLive?: (path: string, branch: string) => boolean|null,
 *          branchSourced?: (path: string) => boolean|null}} facts
 *        `branchLive` answers true (the branch is in the repo), false (it is not), or null (the repo could not be
 *        read, or has no repository to read). A null is NEVER read as a deleted branch. `branchSourced` is asked only
 *        by a store that chose `SOURCE_OR_DEAD` and only for a record with no branch: false means every source the
 *        panel owns was asked and none named one, true or null means the question is not answered.
 * @param {{noBranch?: string}} options the store's no-branch policy
 * @returns {{dead: boolean, kind: string, why: string}}
 */
export function judgeTree(ref = {}, facts = {}, options = {}) {
  const treePath = norm(ref.path);
  if (!treePath) {
    return { dead: false, kind: TREE_VERDICT.NO_PATH, why: "it names no tree path" };
  }
  const onDisk = typeof facts.treeOnDisk === "function" ? facts.treeOnDisk(treePath) : null;
  if (onDisk === true) {
    return { dead: false, kind: TREE_VERDICT.TREE_LIVE, why: `its tree is still on disk (${treePath})` };
  }
  if (onDisk !== false) {
    return { dead: false, kind: TREE_VERDICT.UNREADABLE, why: `the disk could not be read for ${treePath}` };
  }
  const branch = String(ref.branch ?? "").trim();
  if (!branch) {
    if (options.noBranch === NO_BRANCH_POLICY.SOURCE_OR_DEAD) {
      const sourced = typeof facts.branchSourced === "function" ? facts.branchSourced(treePath) : null;
      if (sourced === false) {
        return {
          dead: true,
          kind: TREE_VERDICT.DEAD,
          why: `its tree is gone (${treePath}) and no cut-book entry or board row names a branch for it, so the record names no worktree that stands`,
        };
      }
    }
    return {
      dead: false,
      kind: TREE_VERDICT.NO_BRANCH,
      why: "its tree is gone and it names no branch, so the branch half of the rule cannot be answered",
    };
  }
  const live = typeof facts.branchLive === "function" ? facts.branchLive(treePath, branch) : null;
  if (live === true) {
    return {
      dead: false,
      kind: TREE_VERDICT.BRANCH_LIVE,
      why: `its tree is gone but its branch ${branch} still exists`,
    };
  }
  if (live !== false) {
    return {
      dead: false,
      kind: TREE_VERDICT.UNREADABLE,
      why: `its tree is gone and git could not be read for ${repoDirOf(treePath) || "its repository"}`,
    };
  }
  return {
    dead: true,
    kind: TREE_VERDICT.DEAD,
    why: `its tree is gone and its branch ${branch} is not in ${repoDirOf(treePath) || "its repository"}`,
  };
}

/** The tally of kept reasons, so a report can print "481 kept" as the facts behind it. */
export function tallyKept(kept = []) {
  const out = {};
  for (const row of kept) {
    const kind = row.kind || "other";
    out[kind] = (out[kind] || 0) + 1;
  }
  return out;
}

const recordKey = (rec, fallback) => {
  const key = rec && typeof rec.key === "string" ? rec.key.trim() : "";
  return key || fallback;
};

// ---- the five shapes -----------------------------------------------------------------------------------------------
//
// Each store declares: its file, its verdict, the unit its counts are in, `refs(doc)` (every tree the document names,
// for the caller's git pass), and `plan(doc, facts)` (the entry-by-entry judgement and the next document). `next` is
// null when the file is removed rather than rewritten.

/** collisions.json: one record per pair, `a` and `b`, each a side with `path` and `branch`. */
const collisionsStore = {
  id: "collisions",
  file: "collisions.json",
  verdict: STORE_VERDICT.SCRUB,
  unit: "records",
  refs(doc) {
    const out = [];
    for (const rec of Array.isArray(doc?.records) ? doc.records : []) {
      for (const side of [rec?.a, rec?.b]) {
        if (side && typeof side === "object") out.push({ path: side.path, branch: side.branch });
      }
    }
    return out;
  },
  plan(doc, facts) {
    const records = Array.isArray(doc?.records) ? doc.records : [];
    const dropped = [];
    const kept = [];
    const stay = [];
    records.forEach((rec, index) => {
      const key = recordKey(rec, `record #${index + 1}`);
      const sides = [rec?.a, rec?.b].filter((side) => side && typeof side === "object");
      const verdicts = sides.map((side) => judgeTree({ path: side.path, branch: side.branch }, facts));
      if (!verdicts.length) {
        kept.push({ key, kind: TREE_VERDICT.NO_PATH, why: "it names no tree on either side" });
        stay.push(rec);
        return;
      }
      if (verdicts.every((verdict) => verdict.dead)) {
        dropped.push({ key, why: verdicts.map((verdict) => verdict.why).join("; and ") });
        return;
      }
      // The live or unjudged side is the one the sentence names: it is what keeps the pair, and it is the side a
      // reader can still open.
      const holder = verdicts.find((verdict) => !verdict.dead) || verdicts[0];
      kept.push({ key, kind: holder.kind, why: holder.why });
      stay.push(rec);
    });
    return {
      before: records.length,
      after: stay.length,
      dropped,
      kept,
      next: { ...doc, records: stay },
    };
  },
};

/** initiatives.json: one record per tree under `doc.trees`, keyed by the lowercased path. */
const initiativesStore = {
  id: "initiatives",
  file: "initiatives.json",
  verdict: STORE_VERDICT.SCRUB,
  unit: "tree records",
  refs(doc) {
    const trees = doc?.trees && typeof doc.trees === "object" && !Array.isArray(doc.trees) ? doc.trees : {};
    return Object.entries(trees)
      .filter(([, rec]) => rec && typeof rec === "object")
      .map(([key, rec]) => ({ path: rec.path || key, branch: rec.branch }));
  },
  plan(doc, facts) {
    const trees = doc?.trees && typeof doc.trees === "object" && !Array.isArray(doc.trees) ? doc.trees : {};
    const dropped = [];
    const kept = [];
    const next = {};
    for (const [key, rec] of Object.entries(trees)) {
      if (!rec || typeof rec !== "object") {
        kept.push({ key, kind: TREE_VERDICT.NO_PATH, why: "it is not a tree record" });
        next[key] = rec;
        continue;
      }
      const verdict = judgeTree({ path: rec.path || key, branch: rec.branch }, facts, { noBranch: NO_BRANCH_POLICY.SOURCE_OR_DEAD });
      if (verdict.dead) {
        dropped.push({ key, why: verdict.why });
        continue;
      }
      kept.push({ key, kind: verdict.kind, why: verdict.why });
      next[key] = rec;
    }
    const before = Object.keys(trees).length;
    return { before, after: Object.keys(next).length, dropped, kept, next: { ...doc, trees: next } };
  },
};

/** releases.json: one request per tree under `doc.requests`, keyed `<project>::<path>`. */
const releasesStore = {
  id: "releases",
  file: "releases.json",
  verdict: STORE_VERDICT.SCRUB,
  unit: "requests",
  refs(doc) {
    const requests = doc?.requests && typeof doc.requests === "object" && !Array.isArray(doc.requests) ? doc.requests : {};
    return Object.values(requests)
      .filter((rec) => rec && typeof rec === "object")
      .map((rec) => ({ path: rec.path, branch: rec.branch }));
  },
  plan(doc, facts) {
    const requests = doc?.requests && typeof doc.requests === "object" && !Array.isArray(doc.requests) ? doc.requests : {};
    const dropped = [];
    const kept = [];
    const next = {};
    for (const [key, rec] of Object.entries(requests)) {
      if (!rec || typeof rec !== "object") {
        kept.push({ key, kind: TREE_VERDICT.NO_PATH, why: "it is not a release record" });
        next[key] = rec;
        continue;
      }
      const state = String(rec.state || "requested").trim().toLowerCase();
      if (state === "requested") {
        // A pending ask is never dropped on liveness: the tree may be gone and the request is still the reader's
        // instruction to finish the removal (or to refuse it), and no size win buys that.
        kept.push({ key, kind: "pending", why: "it is a removal request nobody has answered yet" });
        next[key] = rec;
        continue;
      }
      const verdict = judgeTree({ path: rec.path, branch: rec.branch }, facts);
      if (verdict.dead) {
        dropped.push({ key, why: verdict.why });
        continue;
      }
      kept.push({ key, kind: verdict.kind, why: verdict.why });
      next[key] = rec;
    }
    const before = Object.keys(requests).length;
    return { before, after: Object.keys(next).length, dropped, kept, next: { ...doc, requests: next } };
  },
};

/** permissions-history.json: the approval record. No entry carries a branch, so nothing is judged and nothing goes. */
const permissionsHistoryStore = {
  id: "permissions-history",
  file: "permissions-history.json",
  verdict: STORE_VERDICT.KEEP,
  unit: "entries",
  sentence:
    "KEPT: an approval record, not an index. No entry in this store carries a branch (0 of the records read), so the " +
    "branch half of the rule cannot be answered, and the tree field is the context of who was asked - the popup draws " +
    "the tree NAME and never links the path (public/core/permissions-history.js). Dropping an approval to make a file " +
    "smaller is the trade this row refuses.",
  refs(doc) {
    return (Array.isArray(doc?.entries) ? doc.entries : [])
      .filter((rec) => rec && typeof rec === "object")
      .map((rec) => ({ path: rec.treePath, branch: null }));
  },
  plan(doc, facts) {
    const entries = Array.isArray(doc?.entries) ? doc.entries : [];
    const kept = entries.map((rec, index) => {
      const path = norm(rec?.treePath);
      const onDisk = path && typeof facts.treeOnDisk === "function" ? facts.treeOnDisk(path) : null;
      const why =
        onDisk === false
          ? "its tree is gone, but an approval record names no branch, so the rule cannot judge it"
          : "an approval record; its tree is the context of the decision, not an index";
      return { key: `${rec?.seq ?? index + 1}`.trim(), kind: "audit", why };
    });
    return { before: entries.length, after: entries.length, dropped: [], kept, next: doc };
  },
};

/** initiatives-cache.json: the folded memo. Invalidated whole, never edited. */
const initiativesCacheStore = {
  id: "initiatives-cache",
  file: "initiatives-cache.json",
  verdict: STORE_VERDICT.INVALIDATE,
  unit: "tree rows",
  sentence:
    "INVALIDATED: the Initiatives tab's folded memo, not a store. Its document is answered only while the key beside " +
    "it matches, and editing the document would serve a page the key cannot vouch for. Its dead rows are derived " +
    "from initiatives.json, so the memo is removed (after a backup) and the next read rebuilds it from the scrubbed " +
    "store. Nothing is lost: the file is an optimisation and its own writer says so.",
  refs(doc) {
    const out = [];
    const walk = (node) => {
      if (Array.isArray(node)) {
        for (const item of node) walk(item);
        return;
      }
      if (!node || typeof node !== "object") return;
      if (typeof node.path === "string" && node.path) out.push({ path: node.path, branch: node.branch || null });
      for (const value of Object.values(node)) if (value && typeof value === "object") walk(value);
    };
    walk(doc);
    return out;
  },
  plan(doc, facts) {
    const refs = initiativesCacheStore.refs(doc);
    const gone = new Set();
    for (const ref of refs) {
      const verdict = judgeTree({ path: ref.path, branch: ref.branch }, facts);
      if (verdict.kind === TREE_VERDICT.TREE_LIVE || verdict.kind === TREE_VERDICT.UNREADABLE) continue;
      gone.add(lower(ref.path));
    }
    const dropped = gone.size
      ? [{ key: "initiatives-cache.json", why: `the memo's document names ${gone.size} tree path(s) that are gone` }]
      : [];
    return {
      before: gone.size,
      after: 0,
      dropped,
      kept: [],
      // `next: null` is the tool's instruction to REMOVE the file: a memo is never rewritten by this rule.
      next: dropped.length ? null : doc,
    };
  },
};

/** Every store this rule knows, in the order the report prints them. */
export const SCRUB_STORES = Object.freeze([
  collisionsStore,
  initiativesStore,
  initiativesCacheStore,
  permissionsHistoryStore,
  releasesStore,
]);

/** One store by id, or null. The tool takes `--store` and refuses an unknown id by name. */
export function storeById(id) {
  const want = String(id ?? "").trim().toLowerCase();
  return SCRUB_STORES.find((store) => store.id === want) || null;
}

/** Every tree a document names, for the caller's one git pass over the repositories involved. */
export function refsOf(id, doc) {
  const store = storeById(id);
  return store ? store.refs(doc) : [];
}

/**
 * Judge one store's document.
 *
 * @returns the plan plus the store's own identity: `{ id, file, verdict, unit, before, after, dropped, kept, byWhy,
 *          next, sentence }`. `before` and `after` are in the store's own unit, so a report never compares a count of
 *          records with a count of tree rows.
 */
export function planStore(id, doc, facts = {}) {
  const store = storeById(id);
  if (!store) return { id, file: null, verdict: null, unit: null, before: 0, after: 0, dropped: [], kept: [], byWhy: {}, next: doc, sentence: "no rule for this store" };
  const plan = store.plan(doc, facts);
  return {
    id: store.id,
    file: store.file,
    verdict: store.verdict,
    unit: store.unit,
    before: plan.before,
    after: plan.after,
    dropped: plan.dropped,
    kept: plan.kept,
    byWhy: tallyKept(plan.kept),
    next: plan.next,
    sentence: plan.sentence || store.sentence || null,
  };
}

/** Is `path` on disk? The default fact, and the one a fixture overrides. */
export function treeOnDisk(path) {
  try {
    return existsSync(norm(path));
  } catch {
    return false;
  }
}

/**
 * The branch names in one `git for-each-ref --format=%(refname) refs/heads refs/remotes/origin` answer.
 *
 * A local head and an origin head of the same name are one name: a branch that exists only on origin is live work,
 * so it keeps its record exactly as a local one does. `origin/HEAD` is a symbolic ref, not a branch, and is skipped.
 */
export function branchesFromRefs(text) {
  const names = new Set();
  for (const line of String(text ?? "").split("\n")) {
    const ref = line.trim();
    if (!ref) continue;
    if (ref.startsWith("refs/heads/")) names.add(ref.slice("refs/heads/".length));
    else if (ref.startsWith("refs/remotes/origin/")) {
      const branch = ref.slice("refs/remotes/origin/".length);
      if (branch && branch !== "HEAD") names.add(branch);
    }
  }
  return names;
}

/**
 * The facts, from a map of repository directory to its branch names.
 *
 * This is the shape the panel's own pass already has: it reads `git for-each-ref` per project on its slow clock
 * (server.js `warmParents`) and hands the answer here. A repository absent from the map, or mapped to `null`, is one
 * that was not read - and a repository that was not read keeps every entry that names one of its branches.
 *
 * @param {Map<string, Set<string>|string[]|null>} repos keyed by the lowercased repository directory
 */
export function factsFromRepos(repos = new Map(), { onDisk = treeOnDisk } = {}) {
  const sets = new Map();
  for (const [dir, names] of repos) {
    if (!names) sets.set(lower(dir), null);
    else sets.set(lower(dir), names instanceof Set ? names : new Set(names));
  }
  return {
    treeOnDisk: onDisk,
    branchLive(treePath, branch) {
      const repo = repoDirOf(treePath);
      if (!repo) return null;
      const key = lower(repo);
      if (!sets.has(key)) return null;
      const names = sets.get(key);
      if (!names) return null;
      return names.has(String(branch ?? "").trim());
    },
  };
}

/**
 * Judge a live store's records through its own shape, for a store that keeps its document in memory.
 *
 * The store hands in the document it holds and gets back the keys to forget plus the sentences behind them, so the
 * panel's slow pass and `tools/stale-store-scrub.mjs` cannot disagree about which record is dead: both call
 * `planStore`.
 */
export function forgottenFor(id, doc, facts) {
  const plan = planStore(id, doc, facts);
  return { keys: plan.dropped.map((row) => row.key), dropped: plan.dropped, kept: plan.kept, plan };
}
