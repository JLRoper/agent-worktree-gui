// THE SHA A TURNOVER BRANCH LAST CARRIED, kept where git cannot forget it.
//
// A branch name in `turnoverBranches` is a name, and git keeps no history for a ref that no longer exists: after a
// merge landing deletes the head branch, or a cleanup drops a landed container, there is nothing left to ask "what did
// this branch carry" or "was this branch renamed". Queue row 1217 needs both answers - an absent turnover must report
// the sha it used to carry, and a renamed one must be followed to the branch that now holds that commit - so the panel
// records the tip every time its ref read sees the branch.
//
// THE BOOK IS ONE FILE beside the panel's other ledgers (state/turnover-tips.json), written atomically (tmp + rename)
// and only when an answer MOVED: a read every 30 seconds that sees the same sha must not rewrite the file. Shape:
//
//   { version: 1, savedAt: "<iso>", projects: { "<project>": { "<lower branch>": { branch, sha, at } } } }
//
// `branch` keeps the reader's spelling (the key is the lower-cased lookup), `sha` is the commit the name resolved to,
// and `at` is the instant that implementation was recorded. An entry is bounded by TURNOVER_TIP_MAX per project, oldest
// `at` first, because a book that only grows is the ledger nobody prunes (lib/parents.js learned the same lesson).
//
// THIS IS NOT A REGISTRY AND IT NEVER WRITES config.json. A tip is evidence about a ref the panel READ; removing the
// name from the project's list stays the reader's act (or the prune's, for an entry the panel never saw live).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export const TURNOVER_TIPS_VERSION = 1;
/** How many branch tips one project's book may carry. A project with more turnover branches than this is not a shape
 *  that exists on this board, and the cap keeps a corrupted read from growing the file without bound. */
export const TURNOVER_TIP_MAX = 500;

const cleanKey = (value) => String(value ?? "").trim().toLowerCase();
const cleanSha = (value) => {
  const sha = String(value ?? "").trim().toLowerCase();
  return /^[0-9a-f]{7,64}$/.test(sha) ? sha : "";
};

function readBook(file) {
  if (!file || !existsSync(file)) return {};
  try {
    const saved = JSON.parse(readFileSync(file, "utf8"));
    const projects = saved && typeof saved.projects === "object" && saved.projects ? saved.projects : {};
    const out = {};
    for (const [name, rows] of Object.entries(projects)) {
      if (!name || !rows || typeof rows !== "object") continue;
      const kept = {};
      for (const [lower, row] of Object.entries(rows)) {
        const key = cleanKey(lower);
        const branch = String(row?.branch ?? "").trim();
        const sha = cleanSha(row?.sha);
        if (!key || !branch || !sha) continue;
        kept[key] = { branch, sha, at: String(row?.at ?? "").trim() || null };
      }
      if (Object.keys(kept).length) out[name] = kept;
    }
    return out;
  } catch (e) {
    return null;
  }
}

/** The panel's recorded turnover tips, one file per panel. Read through `get`, written through `remember`. */
export class TurnoverTips {
  constructor({ file = null, onLog = () => {} } = {}) {
    this.file = file;
    this.log = typeof onLog === "function" ? onLog : () => {};
    this.projects = new Map();
    this.load();
  }

  load() {
    if (!this.file) return;
    const saved = readBook(this.file);
    if (saved === null) {
      this.log(`turnover tips: ${this.file} is unreadable - starting empty`);
      return;
    }
    for (const [name, rows] of Object.entries(saved)) this.projects.set(name, rows);
  }

  /** One project's recorded tips, keyed by the lower-cased branch name. Read-only for every caller. */
  get(project) {
    const name = String(project ?? "").trim();
    return name ? this.projects.get(name) || {} : {};
  }

  /** The lower-cased names this project has a tip for. The registry prune reads this to keep a recorded dead entry
   *  (report it absent) instead of dropping a name whose disappearance it can explain. */
  names(project) {
    return Object.keys(this.get(project));
  }

  /**
   * APPLY ONE CHECK'S ANSWER. `set` is `{ lower: { branch, sha, at } }`, `drop` the names a rename moved away from.
   * Nothing is written when no sha and no branch name moved: `at` alone is not news, and the file is on the panel's
   * disk, not in the read's hot path.
   *
   * @returns the number of records that actually changed
   */
  remember(project, { set = null, drop = [] } = {}) {
    const name = String(project ?? "").trim();
    if (!name) return 0;
    const current = this.projects.get(name) || {};
    const next = { ...current };
    let changed = 0;
    for (const lower of Array.isArray(drop) ? drop : []) {
      const key = cleanKey(lower);
      if (key && next[key]) {
        delete next[key];
        changed += 1;
      }
    }
    for (const [lower, row] of Object.entries(set && typeof set === "object" ? set : {})) {
      const key = cleanKey(lower);
      const branch = String(row?.branch ?? "").trim();
      const sha = cleanSha(row?.sha);
      if (!key || !branch || !sha) continue;
      const prior = next[key];
      const at = String(row?.at ?? "").trim() || new Date().toISOString();
      // The same sha under the same name is not news: keep the `at` the tip was first recorded with, so the file is
      // not rewritten by a read that saw no movement.
      if (prior && prior.sha === sha && cleanKey(prior.branch) === cleanKey(branch)) continue;
      next[key] = { branch, sha, at: prior && prior.sha === sha ? prior.at || at : at };
      changed += 1;
    }
    if (!changed) return 0;
    // Bounded per project, oldest recorded tip dropped first. A tie keeps insertion order, which is stable.
    const rows = Object.entries(next).sort((a, b) => String(a[1].at || "").localeCompare(String(b[1].at || "")));
    const trimmed = rows.slice(Math.max(0, rows.length - TURNOVER_TIP_MAX));
    const kept = Object.fromEntries(trimmed);
    if (Object.keys(kept).length) this.projects.set(name, kept);
    else this.projects.delete(name);
    this.save();
    return changed;
  }

  save() {
    if (!this.file) return false;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const projects = {};
      for (const [name, rows] of this.projects) if (Object.keys(rows).length) projects[name] = rows;
      const tmp = `${this.file}.tmp`;
      writeFileSync(tmp, JSON.stringify({ version: TURNOVER_TIPS_VERSION, savedAt: new Date().toISOString(), projects }, null, 0));
      renameSync(tmp, this.file);
      return true;
    } catch (e) {
      this.log(`turnover tips: could not save ${this.file}: ${String((e && e.message) || e)}`);
      return false;
    }
  }
}
