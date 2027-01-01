// THE RUN LEDGER: the runs this panel POSTED, remembered independently of their cards (queue row 1265).
//
// MEASURED ON 2026-12-18, from the outside. At 13:47Z `/api/jobs` answered with only the two cancelled records from
// 12:42 while the gateway was still executing two runs this panel had posted. The panel had booted at 13:44Z onto a
// `jobs.json` that did not carry those two runs (a store write lost inside the debounce, which row 1259 fixed), so
// the job store had no record of either. Every SPAWN check reads absence from that store as FREE, the trees
// therefore read free, and a second worker was let into each one: two agents in one tree, the standing failure mode
// this panel exists to prevent, with nobody bypassing anything. The store said free and it was not.
//
// What this file is for: absence from the job store must stop meaning free. The job store is a SNAPSHOT of cards,
// capped at KEEP_JOBS, written on a debounce, and lost whole when the process dies in the window. A run's EXISTENCE
// is a smaller and more durable fact than its card, and it is the one a tree refusal needs, so it gets its own
// record and its own writer:
//
//   * WRITTEN SYNCHRONOUSLY, at the moment the gateway answers a POST with a run id (lib/jobs.js `armAcceptedRun`).
//     Small enough (a few hundred bytes per run) that a synchronous atomic write costs nothing, and the write has to
//     be on disk BEFORE anything else can go wrong. A run that dies between the debounce and its snapshot leaves a
//     ledger entry, and the entry is enough to hold its tree.
//   * NOT A CARD, and deliberately not one: it carries only the facts a tree refusal states - the run id, the job
//     id it was posted as, the thread, the tree, the branch, the door that accepted it and when. No prompt, no
//     transcript, no status. A record with a status would be a second card, and a second card is a second opinion
//     about whether a run is alive; the liveness therefore comes from the panel's own job store and the runs API,
//     asked per entry by lib/jobs.js `heldRunInTree` (`askHeldEntry`): a TERMINAL card there frees the tree, and so
//     does the gateway's own `unknown` word or a 404 (queue row 1329 - four runs whose cards read `interrupted` kept
//     their trees because only the gateway was asked).
//   * RELEASED ONLY ON AN ANSWER, never on silence. An entry goes when the panel's own record for the run is terminal,
//     when the runs API names the run terminal, when the gateway answers `unknown` for it, or when the door that
//     accepted it says it has no such run (404) - a run lives in one gateway process's memory, so a gateway that has
//     no record of it is not executing it. A read that could not be made, a 5xx, or a profile the prefix no longer
//     serves keeps the entry: a question nobody answered is not evidence that a tree is free.
//   * NEVER TRIMMED BY CARD CHURN. `clearFinished`, `clearThread` and the KEEP_JOBS slice touch cards; this file is
//     not a card, so a run that is still live keeps its entry however many conversations the reader clears.
//
// The entry is also what lets a boot put the run BACK on the board (lib/jobs/restore.js `restoreHeldRuns`): a run
// with no card is rebuilt as an `unknown` card, and the existing reconcile asks the runs API and either re-attaches
// it (alive) or records its ending (gone). So the panel's list stops dropping a live run as well as the checks
// stopping to call its tree free.
//
// The house rule this file follows is row 1259's: no write the store accepted may be dropped because the process
// ended inside a debounce window. That is why this one is synchronous, and why it writes through a temp file and a
// rename rather than in place.
import { existsSync, readFileSync } from "node:fs";
import { writeFileSyncAtomic } from "./persist.js";

// The most entries the file may carry. Each release is driven by an answer about a run that ended, so the normal
// file is empty or one or two entries; the cap only bounds the pathological case (a panel killed over and over
// before it could ask about its own runs). The OLDEST entries go first, and the drop is logged by name: an entry
// dropped without a word would be a tree that silently stopped being held.
export const RUN_LEDGER_MAX = 200;

const normTree = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").trim().toLowerCase();
const clean = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "").trim();

/** One entry, from the record a run leaves: only the fields a tree refusal states. */
export function ledgerEntryOf(job = {}, { at = null } = {}) {
  const runId = String(job.runId || "").trim();
  if (!runId) return null;
  return {
    runId,
    jobId: String(job.id || "").trim() || null,
    thread: String(job.thread || "").trim() || null,
    session: String(job.sessionId || "").trim() || null,
    tree: clean(job.tree || job.worktreePath || job.ownerPath || job.cwd || "") || null,
    branch: String(job.branch || "").trim() || null,
    queueRow: Number(job.queueRow) > 0 ? Number(job.queueRow) : null,
    projectPath: clean(job.projectPath || "") || null,
    gateway: job.gateway && typeof job.gateway === "object" ? { profile: job.gateway.profile ?? null, base: job.gateway.base ?? null } : null,
    gatewayPid: job.gatewayPid ?? null,
    gatewayStart: job.gatewayStart ?? null,
    assistant: job.assistant === true,
    assistantId: job.assistantId ? String(job.assistantId) : null,
    title: String(job.title || "").trim() || null,
    at: String(at || new Date().toISOString()),
  };
}

// THE WRITE-AHEAD HOLD (queue row 1808): a run is remembered BEFORE the POST, not only after its answer.
//
// The entry above is written when the gateway ANSWERS a POST. A panel that dies between writing the request and
// reading the answer therefore leaves nothing - and a gateway that admitted that request is executing the run
// anyway. Measured 2026-12-31: a panel posted run 4ecf9a4b into 20261231_1223_ASSISTANT-3_watchdogLauncher at
// 17:23:31Z, logged the POST, and ended; the gateway ran the session for 62 minutes with no card and no ledger entry,
// and the replacement panel (which reads exactly these two sources) let a second worker into the same tree 61 seconds
// later. So the hold is now written BEFORE the request, keyed `pending:<job id>`, and released when the answer names
// the run or when the POST throws. An entry no answer ever claimed is released by AGE: the gateway may still be
// executing it, and a tree must not read free while that is possible, but a record nothing can ever confirm must not
// block a tree for ever either.
export const POST_HOLD_MS = 15 * 60_000;

/** The ledger key of a POST this panel made and has not seen answered: one per job, so an ack replaces it in place. */
export const pendingRunId = (jobId) => `pending:${String(jobId ?? "").trim()}`;

/** Is this ledger key a write-ahead POST hold rather than a run the gateway named? */
export const isPendingRunId = (runId) => /^pending:/.test(String(runId || "").trim());

/**
 * The entry written before the POST. Everything here is known without the gateway: the job, the thread and session it
 * will start, the tree it will work in, and the gateway process that is about to be asked. `pending: true` is what
 * `lib/jobs.js askHeldEntry` reads to decide the entry by its window rather than by a run id it does not have.
 */
export function postHoldEntryOf({ jobId, thread = null, session = null, tree = null, branch = null, projectPath = null, gateway = null, gatewayPid = null, gatewayStart = null, assistant = false, assistantId = null, title = null, at = null } = {}) {
  const id = String(jobId || "").trim();
  if (!id) return null;
  return {
    runId: pendingRunId(id),
    pending: true,
    jobId: id,
    thread: String(thread || "").trim() || null,
    session: String(session || "").trim() || null,
    tree: clean(tree) || null,
    branch: String(branch || "").trim() || null,
    queueRow: null,
    projectPath: clean(projectPath) || null,
    gateway: gateway && typeof gateway === "object" ? { profile: gateway.profile ?? null, base: gateway.base ?? null } : null,
    gatewayPid: gatewayPid ?? null,
    gatewayStart: gatewayStart ?? null,
    assistant: assistant === true,
    assistantId: assistantId ? String(assistantId) : null,
    title: String(title || "").trim() || null,
    at: String(at || new Date().toISOString()),
  };
}

export class RunLedger {
  constructor({ file = null, log = () => {} } = {}) {
    this.file = file || null;
    this.log = typeof log === "function" ? log : () => {};
    this.runs = new Map();
    this.loaded = false;
    this.load();
  }

  // Read the file back. A file that cannot be parsed is not an error this store can act on: it is replaced by the
  // next write, and the fact is logged rather than thrown into a boot.
  load() {
    this.loaded = true;
    if (!this.file || !existsSync(this.file)) return 0;
    try {
      const saved = JSON.parse(readFileSync(this.file, "utf8"));
      const list = Array.isArray(saved?.runs) ? saved.runs : [];
      for (const entry of list) {
        const runId = String(entry?.runId || "").trim();
        if (!runId) continue;
        this.runs.set(runId, { ...entry, runId });
      }
      return this.runs.size;
    } catch (e) {
      this.log(`run ledger: ${this.file} could not be read (${String((e && e.message) || e)}); it is replaced by the next write`);
      return 0;
    }
  }

  entries() {
    return [...this.runs.values()].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
  }

  entryFor(runId) {
    return this.runs.get(String(runId || "").trim()) || null;
  }

  /** The entries whose tree is this one. The comparison is the job store's own: a path key, no trailing slash. */
  inTree(tree) {
    const want = normTree(tree);
    if (!want) return [];
    return this.entries().filter((e) => normTree(e.tree) === want);
  }

  // A run was accepted. Upsert by run id (a replaced session keeps one entry per run, and the old one is released by
  // its caller), then write the file before returning: the caller posts the run and moves on, and a crash after this
  // call must still leave the entry on disk.
  note(entry = {}) {
    const runId = String(entry?.runId || "").trim();
    if (!runId) return null;
    const had = this.runs.has(runId);
    const record = { ...(this.runs.get(runId) || {}), ...entry, runId };
    this.runs.set(runId, record);
    this.trim();
    this.write(had ? "updated" : "noted");
    return record;
  }

  // The run is over, by an answer or by the panel's own settle. Removing the entry is what lets the tree go.
  release(runId, why = "") {
    const id = String(runId || "").trim();
    if (!id || !this.runs.has(id)) return false;
    this.runs.delete(id);
    this.write("released");
    if (why) this.log(`run ledger: released run ${id} - ${why}`);
    return true;
  }

  releaseTree(tree, why = "") {
    let n = 0;
    for (const entry of this.inTree(tree)) if (this.release(entry.runId, why)) n += 1;
    return n;
  }

  // The cap, oldest first. A drop is logged, because this file is the only place a live run can be remembered.
  trim() {
    if (this.runs.size <= RUN_LEDGER_MAX) return 0;
    const oldest = this.entries().slice(0, this.runs.size - RUN_LEDGER_MAX);
    for (const entry of oldest) {
      this.runs.delete(entry.runId);
      this.log(`run ledger: dropped run ${entry.runId} (tree ${entry.tree || "none"}) to stay under ${RUN_LEDGER_MAX} entries - the oldest record goes first`);
    }
    return oldest.length;
  }

  // The file, atomically, synchronously. No file (a bare Jobs in a test or a tool) means nothing is kept: this store
  // is a restart's memory, and a store with no file has no restart to survive.
  write(why = "") {
    if (!this.file) return false;
    try {
      const body = JSON.stringify({ savedAt: new Date().toISOString(), runs: this.entries() }, null, 0);
      writeFileSyncAtomic(this.file, body);
      return true;
    } catch (e) {
      this.log(`run ledger: could not write ${this.file} (${String((e && e.message) || e)}) - a run this panel posted may not be remembered across a restart`);
      return false;
    }
  }

  /** What GET /api/stats serves: where the file is, how many runs it holds, and each one. */
  state() {
    const runs = this.entries();
    return { file: this.file, count: runs.length, runs };
  }
}
