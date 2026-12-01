// PIPELINES: the closed vocabulary a constraint is checked against, the wait mechanic that must not be a sleeping
// worker, and the durable book of what each TREE is waiting on.
//
// A pipeline in this panel is a TASK's stage sequence: a PDL document in `config.pipelineBundleFile`, carried on a
// queue row as `pipelineRun` and driven by `lib/task-pipeline-drive.js`. A tree carries no pipeline and no rung: the
// per-tree ladder, its kinds, its refusals and its switching route were removed, so there is nothing here that says
// what a tree is FOR. The one thing this module still stores per tree is a WAIT - the reviewer's re-check or the
// stage's own run (docs/pipelines.md §6) - in `state/tree-waits.json`, keyed by the tree's path.
//
// Three rules decide the shape of this module:
//
//   1. The vocabulary is DATA (`lib/pipeline-validate.js`): the closed exit checks, their parameters and the prompt
//      placeholders. Nothing here ranks a definition: a document is the sequence its stages name.
//   2. A wait names the DOCUMENT and the STAGE it is about. `pipelineDefinitionOf` resolves that document from the
//      PDL bundle and from nothing else - a tree record has no id or stage to fall back on, and a job record's stale
//      `pipeline` field is never read.
//   3. The wait book is a PATH, not a position. A record holds `pipelineWait`, the `reviewRead` stamped on it and the
//      `crossings` a loop has spent; it never holds a tree's place in a ladder, because there is no ladder.
//
// This module owns no git and no UI. Validation lives in `lib/pipeline-validate.js`, the wait itself in
// `lib/pipeline-waits.js`, and the PDL document is read through `lib/pipeline-source.js`.
import { mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { PLACEHOLDER_RE, PROMPT_PLACEHOLDERS, clean } from "./pipeline-validate.js";

// The closed vocabularies a gate and a prompt are checked against. `lib/waves.js` reads the two EXIT names and the
// renderer below reads the placeholders; the re-export keeps `lib/pipelines.js` the path importers already read.
export { EXIT_CHECKS, EXIT_PARAM_SPEC, PROMPT_PLACEHOLDERS } from "./pipeline-validate.js";

// THE WAIT lives in `lib/pipeline-waits.js`: the review and run holds, the exit read, the due/claim/settle clock and
// the two host payloads normalised for it (docs/pipelines.md §6). The re-export below keeps `lib/pipelines.js` the
// path every importer and test already reads, so a caller never has to know which file a name landed in.
export {
  HOLD_OWNER_MS,
  QUIET_WAKE_AFTER_MS,
  REVIEW_WAIT_CHECKS,
  REVIEW_WAIT_KIND,
  RUN_WAIT_KIND,
  WAIT_CLAIM_GRACE_MS,
  WAIT_FIRST_MS,
  WAIT_MAX_MS,
  claimWait,
  holdOwnerFrom,
  isRunWait,
  observeBitbucketPr,
  observeGithubPr,
  observePullRequest,
  readReviewExit,
  reviewExitOf,
  reviewGateFor,
  reviewReadOf,
  reviewWaitFor,
  settleWait,
  stageRunWaitFor,
  waitDueAt,
  waitIsDue,
  waitKind,
} from "./pipeline-waits.js";

// A stage's prompt, with the closed set of holes filled - or a refusal naming the hole that was empty. §1.4: a
// placeholder that resolves to nothing refuses to START the stage, because a prompt handed over with `{{desc}}` still
// in it is the brief that produces a branch called `_`. The unknown-hole case is refused too, even though a PDL stage
// cannot carry one: this is also the renderer a hand-written document goes through.
export function renderPrompt(prompt, values = {}) {
  const text = String(prompt ?? "");
  const empty = [];
  const unknown = [];
  const out = text.replace(PLACEHOLDER_RE, (whole, name) => {
    if (!PROMPT_PLACEHOLDERS.includes(name)) {
      unknown.push(name);
      return whole;
    }
    const raw = values[name];
    const filled = typeof raw === "number" ? String(raw) : clean(raw);
    if (!filled) {
      empty.push(name);
      return whole;
    }
    return filled;
  });
  if (unknown.length) {
    return { ok: false, text: out, missing: [...new Set(unknown)], why: `the prompt uses {{${unknown[0]}}}, which is not one of the closed placeholders` };
  }
  if (empty.length) {
    return { ok: false, text: out, missing: [...new Set(empty)], why: `{{${empty[0]}}} resolved to nothing, so the stage cannot start` };
  }
  return { ok: true, text: out, missing: [], why: "" };
}

// ---- the durable wait book, on the TREE ---------------------------------------------------------------------------
// The job store keeps 80 conversations and marks in-flight runs interrupted on restart; a review loop runs for days.
// So the durable fact is keyed by the TREE's path, in the panel's state folder beside hosts.json, and it is only the
// wait: `pipelineWait` (the reviewer's re-check or the stage's own run), the `reviewRead` stamped on the pull request
// and the `crossings` a capped loop has spent. A wake, a restart or a second panel reads this book.
const normKey = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

export class TreeWaits {
  constructor({ file = null, log = () => {}, ttlMs = 500 } = {}) {
    this.file = file;
    this.log = log;
    this.ttlMs = ttlMs;
    this.cached = null;
    this.stamp = null;
    this.at = 0;
  }

  stampOf() {
    if (!this.file) return "-";
    try {
      const s = statSync(this.file);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return "missing";
    }
  }

  // The whole book: `{version, trees}`. Cached on the file's stamp for a moment, and re-read outright when `fresh`
  // is asked for - the sweep treats its own read as the authority, because a wake is a claim.
  //
  // `loaded` says whether the book that is there was actually read. A missing file is an empty book and a loadable
  // one - the first hold has to be able to create it. A file that exists but throws is NOT: the empty book this
  // function then holds is a guess, and `set` must refuse to write that guess back over every other tree's wait.
  doc({ fresh = false } = {}) {
    const now = Date.now();
    const stamp = this.stampOf();
    if (!fresh && this.cached && this.stamp === stamp && now - this.at < this.ttlMs) return this.cached;
    const doc = { version: 1, trees: {}, file: this.file ? path.resolve(this.file) : null, loaded: true };
    if (this.file && this.stampOf() !== "missing") {
      try {
        const raw = JSON.parse(readFileSync(this.file, "utf8").replace(/^\uFEFF/, ""));
        for (const [key, rec] of Object.entries((raw && raw.trees) || {})) {
          if (!rec || typeof rec !== "object") {
            this.log(`tree waits: ${this.file} holds a record for ${key} that is not an object - ignored`);
            continue;
          }
          doc.trees[key] = rec;
        }
      } catch (e) {
        doc.loaded = false;
        this.log(`tree waits: could not read ${this.file}: ${String((e && e.message) || e)} - no tree wait is in force, and the book will not be rewritten from it`);
      }
    }
    this.cached = doc;
    this.stamp = stamp;
    this.at = now;
    return doc;
  }

  get(tree, { fresh = false } = {}) {
    const key = normKey(tree);
    if (!key) return null;
    const rec = this.doc({ fresh }).trees[key] || null;
    return rec ? { ...rec } : null;
  }

  // Write one tree's record, and return it ONLY when the write happened. `trees` is rewritten whole from the loaded
  // document, so a book that could not be read is the one book this must never write: the empty book `doc()` produced
  // is a guess, and writing it back would delete every other tree's wait. A failed read, a failed write and a full
  // disk all return `null`; the caller turns that into a refusal instead of telling a card the wait was stored.
  //
  // Written through `<file>.tmp` and renamed into place: `writeFileSync` truncates before it writes, so a panel
  // killed mid-write used to leave a truncated book for the next `set` to replace with a single record.
  set(tree, record) {
    const key = normKey(tree);
    if (!key || !record || typeof record !== "object") return null;
    const doc = this.doc({ fresh: true });
    if (!doc.loaded) {
      this.log(`tree waits: refusing to write ${this.file} for ${tree} - the book could not be read, and rewriting it now would replace every other tree's wait with an empty one`);
      return null;
    }
    const next = { ...doc, trees: { ...doc.trees, [key]: record } };
    if (this.file) {
      const tmp = `${this.file}.tmp`;
      try {
        mkdirSync(path.dirname(this.file), { recursive: true });
        writeFileSync(tmp, `${JSON.stringify({ version: 1, trees: next.trees }, null, 2)}\n`, "utf8");
        renameSync(tmp, this.file);
      } catch (e) {
        try {
          unlinkSync(tmp);
        } catch {
          /* the failed write's own leftovers, if any; the real error is the one reported */
        }
        this.log(`tree waits: could not write ${this.file}: ${String((e && e.message) || e)} - the record for ${tree} is not durable and nothing was changed`);
        return null;
      }
    }
    this.cached = next;
    this.stamp = this.stampOf();
    this.at = Date.now();
    return record;
  }

  state() {
    return { file: this.file ? path.resolve(this.file) : null, trees: this.doc().trees };
  }
}
