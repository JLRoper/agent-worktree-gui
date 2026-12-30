// AN ARM'S ASSISTANT STATE IS SEEDED FROM THE LIVE STORE IT IS AN ARM OF (queue row 1650).
//
// WHAT WENT WRONG, measured on 2026-12-30. A run's turns are served by a panel instance of their own, kept in a
// run-scoped arm directory under the panel's scratch root: `<scratch>/<runId>/arm`, with its assistant state at
// `<scratch>/<runId>/arm/state/assistants/<id>/`. The instance that wrote that arm built its state from nothing, so
// its `queue.json` held `version, nextId, tasks` with ZERO tasks while the live store at
// `~/.wag/state/assistants/<id>/queue.json` held all 200 rows. Three SPAWN lines naming row 1648 were then refused
// with `no task #1648 in Assistant #3's queue - a SPAWN can only link a row that exists there`, and the reader read
// that as a row that did not exist: the row check was right about the store it was handed and wrong about the store
// it was supposed to answer from.
//
// THE FIX, in two halves, both here so the seed and the sentence cannot drift apart:
//
//   seed          an arm copies the live store's assistant state ONCE, at boot, when its own copy is still the empty
//                 scaffold: the roster when it holds nothing but the seeded Assistant #1, and each assistant's queue
//                 when it holds no rows. A SPAWN naming a row the live store holds then finds it, and the cut links
//                 it in the arm's own copy.
//   say it        `armQueueFacts` answers what the arm holds against the live store, so a refusal made on an arm
//                 whose queue is empty NAMES the arm and the row it cannot see instead of claiming there is no such
//                 row. That is lib/spawn-check.js `rowRefusal`, code `task-missing-arm`.
//
// WHAT THIS MODULE NEVER DOES: write the live store. The seed is a one-way copy live -> arm, of bytes, before the
// panel has written anything of its own; the arm's later writes (a row linked to a run, a row added, a row closed)
// stay in the arm. That is the promise the row asks for: the live store is unchanged by both.
//
// HOW AN ARM IS RECOGNISED, and why the rule is this narrow. Two shapes, in order:
//
//   1. an install that NAMES its live store: `armOf` in the panel's config, or `WAG_ARM_OF` in the environment. The
//      value is the live store's STATE directory, the one holding `assistants/<id>/queue.json`. A launcher that
//      builds an arm out of a second data directory sets this, and the link is then a fact rather than a guess.
//   2. the arm directory the panel already uses: `<scratch>/<one segment>/arm`, which is where every run-scoped arm
//      this board has written lives, with `<scratch>` read as the config's `scratchDir` when it names one and as the
//      panel's default `<os tmpdir>/wag` always. The segment is the run id and the leaf is literally `arm`, so a
//      sandbox opened at `<tmpdir>/wag/click-arm-warm` (one segment under the scratch root, no `arm` leaf) is NOT an
//      arm and keeps the empty board every verify tool depends on.
//
// A store that is neither is not an arm, and the panel behaves exactly as it did before this module existed.
//
// `armSeed: false` in the config (or `WAG_ARM_SEED=0`) leaves an arm deliberately empty. That is the shape the
// refusal is proved against: an arm nobody seeded must SAY it is an empty arm, because the one thing it must never
// do again is let a reader conclude the row does not exist.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { queuePathOf, readQueueFile } from "./assistant/queue.js";
import { PRIMARY_ASSISTANT, nameFor } from "./assistants.js";
import { SCRATCH_DIR_NAME } from "./paths.js";
import { ASSISTANT_AGENT_MANAGER_ID } from "./roles.js";

/** The leaf every run-scoped arm directory carries, under the panel's scratch root. */
export const ARM_DIR_NAME = "arm";
/** The config key and the environment variable that name the live store an arm is an arm OF. */
export const ARM_OF_KEY = "armOf";
export const ARM_OF_ENV = "WAG_ARM_OF";
/** The switch that leaves an arm empty on purpose: `armSeed: false` in the config, `WAG_ARM_SEED=0` in the env. */
export const ARM_SEED_KEY = "armSeed";
export const ARM_SEED_ENV = "WAG_ARM_SEED";
/** The queue file's own words, read for the seed decision: one row is a queue that has started. */
const OFF = new Set(["0", "false", "off", "no", "none"]);

const clean = (v) => String(v ?? "").trim();
/** One comparable form of a directory: resolved, forward slashes, no trailing slash, lower case on Windows. */
const dirKey = (p) =>
  clean(p)
    ? path
        .resolve(clean(p))
        .replace(/\\/g, "/")
        .replace(/\/+$/, "")
        .toLowerCase()
    : "";

/**
 * The scratch roots an arm can sit under. `config.scratchDir` when the config names one, and ALWAYS the panel's own
 * default `<os tmpdir>/wag`: the measured arm was a PANEL_CONFIG instance that named a `dataDir` and no `scratchDir`,
 * so lib/paths.js resolved its scratch to `<dataDir>/scratch` - which is inside the arm, not above it - while the
 * directory itself sat at `<os tmpdir>/wag/<runId>/arm`. Matching on the config's scratch dir alone would have missed
 * exactly the shape this module exists for.
 */
export function armScratchRoots({ scratchDir = "", tmpdir = os.tmpdir() } = {}) {
  const roots = [];
  const own = clean(scratchDir);
  if (own) roots.push(dirKey(own));
  const byDefault = dirKey(path.join(clean(tmpdir) || os.tmpdir(), SCRATCH_DIR_NAME));
  if (byDefault && !roots.includes(byDefault)) roots.push(byDefault);
  return roots;
}

/**
 * Is this data directory the run-scoped arm directory the panel keeps, `<scratch>/<runId>/arm`?
 *
 * Two segments under a scratch root and a literal `arm` leaf, because that is the shape the measured arm had and the
 * shape a sandbox's own folder never has: a verify tool opens at `<tmpdir>/wag/click-arm-warm`, one segment, and
 * seeding that from the reader's live store would be the isolation every tool in tools/ depends on, gone.
 * @param {string} dataDir the panel's data directory (config.dataDir, resolved by lib/paths.js)
 * @param {string} [scratchDir] the panel's scratch root (config.scratchDir); the default `<tmpdir>/wag` is always tried
 */
export function armShapedDataDir(dataDir, scratchDir = "") {
  const d = dirKey(dataDir);
  if (!d) return false;
  for (const s of armScratchRoots({ scratchDir })) {
    if (!s || d === s || !d.startsWith(`${s}/`)) continue;
    const parts = d.slice(s.length + 1).split("/").filter(Boolean);
    if (parts.length === 2 && parts[1] === ARM_DIR_NAME) return true;
  }
  return false;
}

/** The default install's data directory: the one lib/paths.js resolves when nothing names another. */
const defaultDataDir = (home) => path.join(clean(home) || os.homedir(), ".wag");

/**
 * The live store a data directory stands beside, when the panel that owns it is the default install.
 * `<dataDir>/state` is `lib/paths.js` `statePaths`' answer for a split install, which is the only layout the live
 * board has ever had; an install that named its own store says so with `armOf` rather than relying on this.
 */
const stateDirOfData = (dataDir) => path.join(clean(dataDir), "state");

/**
 * Decide whether this panel is an arm, which live store it is an arm OF, and whether it may seed from it.
 *
 * Read once, at boot, from the panel's own config and environment: the answer is a fact about the process rather
 * than a question asked again on every write.
 *
 * @param {{config?: object, env?: object, home?: string}} o
 * @returns {{arm: boolean, source: string|null, liveStateDir: string|null, seed: boolean, seedSource: string}}
 */
export function armLinkFor({ config = {}, env = process.env, home = os.homedir() } = {}) {
  const named = clean(config[ARM_OF_KEY]) || clean(env[ARM_OF_ENV]);
  const shape = armShapedDataDir(config.dataDir, config.scratchDir);
  const arm = Boolean(named) || shape;
  if (!arm) return { arm: false, source: null, liveStateDir: null, seed: false, seedSource: "not-an-arm" };
  const liveStateDir = named || stateDirOfData(defaultDataDir(home));
  const seedSwitch = config[ARM_SEED_KEY];
  let seed = true;
  let seedSource = "default";
  if (seedSwitch === false || OFF.has(clean(seedSwitch).toLowerCase())) {
    seed = false;
    seedSource = ARM_SEED_KEY;
  } else if (seedSwitch === true) {
    seedSource = ARM_SEED_KEY;
  } else if (OFF.has(clean(env[ARM_SEED_ENV]).toLowerCase())) {
    seed = false;
    seedSource = ARM_SEED_ENV;
  }
  return { arm, source: named ? "named" : "arm-dir", liveStateDir, seed, seedSource };
}

// ---- the one-way copy ---------------------------------------------------------------------------------
// Every reader here answers null rather than throwing: a boot must not fail because a store beside it is unreadable,
// and an arm with no seed is a state the refusal now knows how to name.

function readJson(file) {
  try {
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** The roster as a list, in the shape both the seed rule and the queue seed need: `[{id, name, roleId, rules}]`. */
function rosterOf(doc) {
  const list = Array.isArray(doc) ? doc : Array.isArray(doc?.assistants) ? doc.assistants : [];
  return list.filter((r) => r && typeof r === "object" && /^assistant-\d+$/.test(clean(r.id)));
}

/**
 * Is this roster the seed scaffold rather than a decision? A missing file reads as the scaffold, and so does the one
 * record `readAssistantsFile` writes when it finds no file: Assistant #1, its derived name, the manager role, no
 * rules of its own. Anything else - a second assistant, a renamed #1, a rule - is the arm's own store and is left
 * exactly as it is.
 */
function rosterIsScaffold(roster) {
  if (!roster || !roster.length) return true;
  if (roster.length > 1) return false;
  const only = roster[0];
  return (
    clean(only.id) === PRIMARY_ASSISTANT &&
    clean(only.name) === nameFor(PRIMARY_ASSISTANT) &&
    clean(only.roleId || ASSISTANT_AGENT_MANAGER_ID) === ASSISTANT_AGENT_MANAGER_ID &&
    !(Array.isArray(only.rules) && only.rules.length)
  );
}

function copyFile(from, to) {
  const bytes = readFileSync(from);
  mkdirSync(path.dirname(to), { recursive: true });
  const tmp = `${to}.arm-seed.tmp`;
  writeFileSync(tmp, bytes);
  renameSync(tmp, to);
  return bytes.length;
}

/**
 * Seed an arm's assistant state from the live store it is an arm OF.
 *
 * THE ROSTER comes first, because it names which queues the arm should hold: a live roster with assistants #1 to #3
 * is copied over an arm whose own roster is the seeded #1 alone, and an arm that already carries a roster of its own
 * keeps it. THE QUEUES come second: for every assistant in the (possibly just copied) roster, the live queue is
 * copied when the arm's own file is missing or holds no rows AND the live one holds at least one. A queue the arm
 * has already started is never overwritten - a boot that read rows back must not be handed the live store's older
 * copy of them.
 *
 * @param {{armStateDir: string, assistantsFile: string, liveStateDir: string, log?: Function}} o
 * @returns {{roster: {copied: boolean, ids: string[], from: string|null, error?: string}, queues: Array<{id: string, tasks: number, file: string}>, liveStateDir: string}}
 */
export function seedArmState({ armStateDir, assistantsFile, liveStateDir, log = () => {} } = {}) {
  const out = { roster: { copied: false, ids: [], from: null }, queues: [], liveStateDir: clean(liveStateDir) };
  const liveRosterFile = path.join(clean(liveStateDir), "assistants.json");
  const liveRoster = rosterOf(readJson(liveRosterFile));
  const armRosterFile = clean(assistantsFile) || path.join(clean(armStateDir), "assistants.json");
  const armRoster = rosterOf(readJson(armRosterFile));
  let ids = armRoster.map((r) => clean(r.id));
  if (rosterIsScaffold(armRoster) && liveRoster.length > armRoster.length) {
    try {
      copyFile(liveRosterFile, armRosterFile);
      out.roster = { copied: true, ids: liveRoster.map((r) => clean(r.id)), from: liveRosterFile };
      ids = out.roster.ids;
      log(`arm: seeded ${armRosterFile} from ${liveRosterFile} (${ids.length} assistants)`);
    } catch (err) {
      out.roster.error = String((err && err.message) || err);
      log(`arm: could not seed ${armRosterFile} from ${liveRosterFile} (${out.roster.error}) - its queues start where the live store's do not reach`);
    }
  }
  for (const id of ids) {
    const liveFile = queuePathOf(clean(liveStateDir), id);
    const armFile = queuePathOf(clean(armStateDir), id);
    const live = readQueueFile(liveFile);
    const held = readQueueFile(armFile);
    if (!live.tasks.length) continue;
    if (held.tasks.length) continue;
    try {
      copyFile(liveFile, armFile);
      out.queues.push({ id, tasks: live.tasks.length, file: armFile });
      log(`arm: seeded ${armFile} from ${liveFile} (${live.tasks.length} rows)`);
    } catch (err) {
      log(`arm: could not seed ${armFile} from ${liveFile} (${String((err && err.message) || err)}) - a SPAWN naming one of those rows will say so`);
    }
  }
  return out;
}

/**
 * What one assistant's queue holds ON THE ARM against what the live store holds for it.
 *
 * This is the refusal's evidence, read at the moment the row check asks: the arm's own count (0 for an arm left
 * empty, by the switch or by a seed that could not reach its store) and the live store's count for the same
 * assistant. Both are reads; nothing is written, and the live store is never opened for writing here.
 *
 * @returns {{arm: true, assistantId: string, armFile: string, armTasks: number, liveFile: string, liveTasks: number, seedSource: string}}
 */
export function armQueueFacts({ armStateDir, liveStateDir, assistantId, seedSource = "default" } = {}) {
  const id = clean(assistantId);
  const armFile = queuePathOf(clean(armStateDir), id);
  const liveFile = queuePathOf(clean(liveStateDir), id);
  return {
    arm: true,
    assistantId: id,
    armFile,
    armTasks: readQueueFile(armFile).tasks.length,
    liveFile,
    liveTasks: readQueueFile(liveFile).tasks.length,
    seedSource,
  };
}
