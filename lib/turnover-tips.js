// THE SHA A TURNOVER BRANCH LAST CARRIED, kept where git cannot forget it.
//
// A branch name in `turnoverBranches` is a name, and git keeps no history for a ref that no longer exists: after a
// merge landing deletes the head branch, or a cleanup drops a landed container, there is nothing left to ask "what did
// this branch carry" or "was this branch renamed". Queue row 1217 needs both answers - an absent turnover must report
// the sha it used to carry, and a renamed one must be followed to the branch that now holds that commit - so the panel
// records the tip every time its ref read sees the branch.
//
// THE BOOK ALSO CARRIES THE FIRST-ABSENCE CLOCK (queue row 1465): `absentSince` is the instant the check FIRST reported
// the name gone, written by `noteAbsence` and read by lib/turnover-retire.js. It lives here, in a file, for the reason
// B's report measured: this panel restarted four times inside one hour, so a clock held in memory (or in a snapshot
// stamp) resets on every boot and a 30-day window never closes. A name that resolves again loses the field: the next
// absence starts its own clock, and a restart in between changes nothing.
//
//   { version: 1, savedAt: "<iso>", projects: { "<project>": { "<lower branch>": { branch, sha, at, absentSince } } } }
//
// `branch` keeps the reader's spelling (the key is the lower-cased lookup), `sha` is the commit the name resolved to,
// `at` is the instant that implementation was recorded and `absentSince` is the first check that found it gone (null
// while it resolves). An entry is bounded by TURNOVER_TIP_MAX per project, oldest
// `at` first, because a book that only grows is the ledger nobody prunes (lib/parents.js learned the same lesson).
//
// THIS IS NOT A REGISTRY AND IT NEVER WRITES config.json. A tip is evidence about a ref the panel READ; removing the
// name from the project's list stays the reader's act (or lib/turnover-retire.js, on the proof it plans).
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
const cleanIso = (value) => {
  const text = String(value ?? "").trim();
  if (!text) return "";
  const at = Date.parse(text);
  return Number.isFinite(at) ? new Date(at).toISOString() : "";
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
        // THE CLOCK IS ONLY ON THE RECORD WHEN THERE IS ONE: a record written before this field existed keeps its own
        // shape, so the file does not grow a `null` for every name the panel has ever seen.
        const since = cleanIso(row?.absentSince);
        kept[key] = { branch, sha, at: String(row?.at ?? "").trim() || null, ...(since ? { absentSince: since } : {}) };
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
      // not rewritten by a read that saw no movement. The first-absence clock rides along untouched either way - a
      // tip that moves is a branch someone moved, and the clock is about the name being GONE, not about the sha.
      if (prior && prior.sha === sha && cleanKey(prior.branch) === cleanKey(branch)) continue;
      next[key] = { branch, sha, at: prior && prior.sha === sha ? prior.at || at : at, ...(prior?.absentSince ? { absentSince: prior.absentSince } : {}) };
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

  /**
   * THE FIRST-ABSENCE CLOCK (queue row 1465). `absent` is every name the check just found resolving nowhere; every
   * other name this project has a tip for is one that resolves, and its clock is cleared. A name's clock is written
   * ONCE, on the first check that sees it gone, and is never moved by a later check - that is the whole point: a
   * restart, a re-read or a slow pass must not restart a thirty-day window. The file is written only when a clock
   * actually moved, so a steady pass rewrites nothing.
   *
   * A NAME WITH NO TIP HAS NO CLOCK, and this method does not invent a record for it: the book is evidence about refs
   * the panel READ, and a name it never saw resolve has no tip to be absent from. Such an entry is retired only by a
   * release stamp, which carries its own instant.
   *
   * @returns the number of clocks that changed
   */
  noteAbsence(project, { absent = [], at = new Date().toISOString() } = {}) {
    const name = String(project ?? "").trim();
    if (!name) return 0;
    const current = this.projects.get(name);
    if (!current || typeof current !== "object") return 0;
    const gone = new Set((Array.isArray(absent) ? absent : []).map(cleanKey).filter(Boolean));
    const when = cleanIso(at) || new Date().toISOString();
    let changed = 0;
    const next = {};
    for (const [key, row] of Object.entries(current)) {
      if (gone.has(key)) {
        if (!row.absentSince) {
          next[key] = { ...row, absentSince: when };
          changed += 1;
          continue;
        }
        next[key] = row;
        continue;
      }
      if (row.absentSince) {
        // A NAME THAT RESOLVES AGAIN HAS NO FIRST ABSENCE: the field is REMOVED, not set to null, so the record keeps the
        // shape an older build wrote and a later absence starts a fresh clock.
        const { absentSince, ...rest } = row;
        next[key] = rest;
        changed += 1;
        continue;
      }
      next[key] = row;
    }
    if (!changed) return 0;
    this.projects.set(name, next);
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
