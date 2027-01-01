// WAVES OF WORK: an ordered, gated group of TASKS inside one initiative.
//
// A wave is the fourth container beside the initiative, the task row and the two pipelines, and it is deliberately
// the smallest one. The design is docs/reports/waves-of-work.html; this module is its section 3 and its section 4,
// and the five rules below are the ones that decide its shape:
//
//   1. A WAVE NEVER OWNS A TREE. A task does. Membership is membership of TASKS, and the link is the task's own
//      `waveId`. There is no `trees[]`, no wave branch and no wave worktree here: a second map of a fact a scan
//      already owns is stale after the first scan that moves a tree.
//   2. A WAVE NEVER STORES ITS OWN STATE. The record has no `state`, `done`, `doneAt`, `percent` or `blockedBy`;
//      its state is a FOLD over its members plus one live read of its gates, computed on every read. A stored
//      snapshot would be believed after the rows moved.
//   3. MEMBERSHIP IS EXPLICIT. A task is in a wave because it names the wave id - never because its path, branch or
//      lane looks like one. That is what lets one wave span projects, which an initiative already does.
//   4. GATES REUSE THE CLOSED EXIT-CHECK VOCABULARY. An entry or exit gate is `{check, ...params}` where `check` is
//      one of the 14 names lib/pipelines.js validates and the parameters are the ones EXIT_PARAM_SPEC already
//      describes. A check outside that list refuses the record at load; a check with no evaluator yet reads
//      `unknown` rather than passing.
//   5. A GATE OPENS ONLY ON A LIVE READ-BACK. `readWaveGate` answers met / unmet / cannot tell, and "cannot tell"
//      blocks: a gate never passes because a member said so or because a status word was written once. The evidence
//      behind a member's closure is lib/wave-evidence.js: the pull request read through the host's API, and the
//      landing judged by CONTENT on origin/main (this repo squashes, so a landed sha is not an ancestor). A task
//      row's own `pr.state` is drawn, never believed; an evidence read that throws is cannot tell.
//   6. A WAVE'S LANES ARE DERIVED, AND ITS CLOSE IS ONE JOIN. A wave may hold LANES: disjoint sets of its members that
//      run side by side, and its close joins them in ONE commit. Neither half is reinvented here. A lane cannot see
//      another lane's files because a lane runs in its own trees (lib/pipeline-fanout.js rule 2), and the close is one
//      commit because it is the aggregate's own merge (lib/pipeline-aggregate.js rule 2), called through
//      `joinWaveLanes`, with the aggregate's own message builder naming every lane. A pin is a commit AND a blob
//      (lib/stage-pin.js), which is what still identifies what landed after this repo's squash rewrites the sha.
//      What is added here is only what those three modules cannot know: WHICH members are in which lane, read from
//      the members' OWN records so a lane is never stored on the wave (a wave record has no `lanes` field, and one
//      written by hand is not read); that a lane set which shares a tree is refused rather than isolated; and that
//      the join's message names the lane set. Nothing here schedules, advances or switches anything: a lane set is
//      READ on every read, and a join happens only when a caller asks for one.
//      THE LANE HALF IS ITS OWN FILE SINCE ROW 509: lib/wave-lanes.js holds the lane read, the clash, the join and the
//      four member words they share, and this module imports it and re-exports every name it published, so a caller
//      keeps reading lib/waves.js and the two cuts a lane change and a state change make are in different files.
//   7. THE AUTO SWITCH OPENS THE NEXT WAVE ON A READ, AND THE OPEN STARTS ITS FIRST CARD. `auto` is authored per wave
//      and defaults false. When it is true and the wave's exit gate reads met from live evidence - the same read every
//      gate makes - the NEXT wave in position order is derived OPEN on that read, and the record names the one card
//      the open owes (`autoOpen.start`). Nothing is written between reads: `waveLane` is the one place that evaluates
//      it, and it is what GET /api/waves and the board's GET /api/initiatives both call. A read nobody makes opens
//      nothing; when a read does open a wave, the panel's own tick starts that card through the same door a person's
//      press uses (lib/waves-driver.js `planWaveStartOpened`), so "opened" and "started" cannot part company. An
//      auto-opened wave inherits no switch, so a chain cannot run away by inheritance. `waveAutoOpens` below is the
//      whole rule, and its comment says where the read happens.
//   8. A COMMAND GATE RUNS ITS ARGV, AND THE PANEL'S THREAD NEVER WAITS FOR IT. `command` was the one validated check
//      with no evaluator (queue row 1701): a wave whose exit gate read `{check: "command", argv: [...]}` could not
//      close at all, because every read answered cannot tell, and a wave that cannot close is worse than one that
//      closes on its membership. It is READ now: no shell, exit 0 is met, exit 1 is not met, any other end is cannot
//      tell, and a run that never started or was killed by its bound is cannot tell too - never a pass and never a
//      failing measurement. The run is `execFile`, never `execFileSync`, because W17's own gate measures this very
//      thread: a read that blocked it would make the gate unreadable and unpassable. The whole contract is stated in
//      the runner's section below.
//
// THE VIEW HALF IS ITS OWN FILE SINCE ROW 510. lib/wave-views.js holds one member and one wave as the lane draws
// them; this module imports the two helpers they share and re-exports every name it published before the cut, so a
// caller keeps reading lib/waves.js and a view change and a store change are in different files.
//
// THE STORE IS A SIBLING OF initiatives.json, keyed by initiative id, so an initiative write never rewrites a wave
// and a wave write never rewrites the initiative document. Its writer keeps the initiative store's three rules: the
// document is re-read before every write (`load({ fresh: true })`), a file that exists and cannot be read is REFUSED
// with its sentence and its path (`readable: false`), never overwritten, so the reader can salvage it, and the write
// is one temp file renamed over the target, so a reader never sees half a list. A missing file is the ordinary first
// run - zero waves, not an error.
//
// A WRITER CHANGES THE RECORD AND NOTHING ELSE. The fields `pickWave` validates are the whole of what this module
// writes, plus the provenance (`at`, `by`, `history`); everything else the tab draws - the state, the lanes, the
// members, the current wave, the auto open - is folded on the read and has no field to disagree with it. A posted
// `state`, `done`, `lanes` or member list is REFUSED by name rather than ignored: a stored state is believed after
// the rows move, which is the defect rule 2 exists to prevent.
//
// ONE BAD WAVE IS ONE WAVE THE TAB DOES NOT DRAW, WITH ITS SENTENCE (`skipped`), never the whole file refused: waves
// are a list a reader edits one record at a time, unlike the bundle's whole-or-nothing import.
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

import { EXIT_PARAM_SPEC, EXIT_CHECKS } from "./pipelines.js";
import { TASK_CAP } from "./assistant/queue.js";
// THE LANES LIVE IN THEIR OWN FILE. The lane read, the clash that refuses a lane set and the one-commit join were cut
// out of this module (row 509, module-separation report entry #13) into lib/wave-lanes.js. That file also owns the
// four member words the lane fold reads first - `clip`, `namedAbandon`, `waveMemberClosed` and `waveMemberOpen` -
// because the store and the gate read here ask them of the same records: they are imported back, and every name this
// module published before the cut is re-exported below, so no import site moved.
import { clip, namedAbandon, readWaveLane, text, waveLaneNamed, waveLanes, waveMemberOpen } from "./wave-lanes.js";
// THE VIEWS LIVE IN THEIR OWN FILE. One member and one wave as the lane draws them were cut out of this module (row
// 510) into lib/wave-views.js. The two helpers the record and the views both ask - `isObject` and `noneGate` - moved
// with them and are imported back here, the same direction row 509 used for `clip` and `namedAbandon`.
import { isObject, noneGate } from "./wave-views.js";
// THE STATE DIRECTORY, for the one thing a gate read writes: a command gate's output log. `resolveStateDir` is the
// panel's own answer to "where do the tools keep state" (WAG_STATE_DIR, else <WAG_HOME|~/.wag>/state), so a gate's
// output lands beside the stores a reader already opens instead of in a second convention invented here.
import { resolveStateDir } from "./landing-receipt.js";

// The lane and view names this module published before the cuts, re-exported from the files that now own them: an
// importer keeps reading lib/waves.js.
export { WAVE_LANE_STATES, WAVE_LANE_UNLANED, joinWaveLanes, waveMemberClosed } from "./wave-lanes.js";
export { readWaveLane, waveLaneNamed, waveLanes, waveMemberOpen };
export { currentWaveId, taskWithOwner, waveLane, waveMember, waveMemberKey, waveView } from "./wave-views.js";

// The document version this module WRITES. A version 1 file still loads: a missing `at`/`by`/`history` is not an
// error, and the first write stamps the whole document version 2. The read contract never depended on the number.
export const WAVES_VERSION = 2;
// One line a reader reads, so it is required and clipped at the initiative title's cap.
export const WAVE_TITLE_MAX = 120;
// A template is a bundle pipeline id: a name, never a copy. Clipped like an identifier, not like prose.
export const WAVE_TEMPLATE_MAX = 120;
// The bound the design names: 50 waves per initiative is generous, and it stops one hand-edited file from making
// every read of the Initiatives tab walk a list nobody authored.
export const WAVES_MAX = 50;
// Members are queue rows, so the queue's own cap is the ceiling: a wave read must not become a second scan of every
// queue. The route flattens the assistants' queues and this bound is applied per wave.
export const WAVE_MEMBERS_MAX = TASK_CAP;
export const WAVE_ID_MAX = 120;
// Who made a wave, clipped like an actor id. A record with no `by` is treated as somebody else's by the `own` tier,
// which is the reason the field is written at all.
export const WAVE_ACTOR_MAX = 80;
// A wave is a smaller object than an initiative and its story is shorter: newest last on disk, oldest dropped.
export const WAVE_HISTORY_MAX = 20;
// The closed vocabulary of a wave's own history. `remove` is kept although the record is deleted with it, so a file
// written by a later slice that archives a removal still round-trips through this door.
export const WAVE_HISTORY_ACTIONS = Object.freeze(["create", "edit", "move", "remove"]);
// THE WHOLE SHAPE OF A STORED WAVE, closed. `pickWave` refuses a field outside this list by name: a `state`, a
// `lanes`, a member list or a tree list is a second copy of a fact the read owns, and a second copy is believed after
// the first one moves.
export const WAVE_FIELDS = Object.freeze(["id", "initiativeId", "position", "title", "entryGate", "exitGate", "template", "auto", "at", "by", "history"]);
// What a CHANGE may name, which is narrower than what a record holds: `at`, `by` and `history` are provenance the
// store stamps, so a caller naming them is refused like any other field a wave does not author.
export const WAVE_WRITE_FIELDS = Object.freeze(["initiativeId", "id", "title", "entryGate", "exitGate", "template", "auto", "position", "by"]);
// The checks the tab's own picker can offer: the closed vocabulary's parameter-free names. A gate WITH parameters
// (a branch, an argv) is still postable to the route and is validated by `pickWaveGate`; the picker draws only the
// ones a one-line form can name without inventing an argument, and an existing gate with parameters is kept as-is.
export const WAVE_GATE_CHOICES = Object.freeze(EXIT_CHECKS.filter((check) => Object.keys(EXIT_PARAM_SPEC[check] || {}).length === 0));

// How many artefact paths one evidence read will carry. `file-exists` is the only gate that names a path, and a wave
// names one or two; the cap exists because the read runs on every request and each member whose tree is gone costs a
// few git calls per path. A gate past the cap reads cannot tell rather than being skipped silently.
export const WAVE_ARTEFACT_PATHS_MAX = 8;

// The derived states. Never stored: `state` on a wave view is this fold's answer for that read, and the record on
// disk has no field to disagree with it. `abandoned` is a CLOSED wave too: a member a person abandoned for a named
// reason is a decision, not work that landed, and the lane says which member and which reason rather than counting
// it as done.
export const WAVE_STATES = ["empty", "unentered", "unknown", "ready", "running", "blocked", "done", "abandoned"];
// What the lane says. "cannot tell" is a first-class answer: one is a fact about the work, the other a fact about
// the reader, and the design keeps the two words apart on purpose.
export const WAVE_STATE_WORDS = Object.freeze({
  empty: "no members",
  unentered: "not entered",
  unknown: "cannot tell",
  ready: "ready",
  running: "running",
  blocked: "blocked",
  done: "done",
  abandoned: "abandoned",
});

const nowIso = (now = Date.now()) => new Date(now).toISOString();

// ---- the gate vocabulary ------------------------------------------------------------------------------------------
// A gate is validated against the SAME closed list and parameter spec the pipeline definitions use. This function is
// the single door: the loader calls it, and a later write route would call the same one, so a hand-edited file and a
// posted record cannot be validated two different ways.
const PARAM_PROBLEMS = {
  positiveInteger: (v) => (Number.isInteger(Number(v)) && Number(v) > 0 ? null : "must be a positive whole number"),
  text: (v) => (typeof v === "string" && v.trim() ? null : "must be a non-empty string"),
  regex: (v) => {
    if (typeof v !== "string" || !v.trim()) return "must be a non-empty pattern";
    try {
      new RegExp(v);
      return null;
    } catch {
      return "must compile as a regular expression";
    }
  },
  textList: (v) =>
    Array.isArray(v) && v.length && v.every((x) => typeof x === "string" && x.trim()) ? null : "must be a non-empty list of names",
  argv: (v) => (Array.isArray(v) && v.length && v.every((x) => typeof x === "string") ? null : "must be one argv list of strings"),
};

/**
 * Normalise one gate, or refuse it with the sentence a reader can act on. `null` is a valid gate: "no gate" is a
 * state the design keeps (the first wave, or a wave a person opens or closes by hand), not a missing value.
 */
export function pickWaveGate(raw) {
  if (raw == null) return { gate: null };
  if (!isObject(raw)) return { error: "a gate is {check, ...params} or null" };
  const check = String(raw.check ?? "").trim();
  if (!EXIT_CHECKS.includes(check)) {
    return {
      error: `${JSON.stringify(check || null)} is not one of the panel's exit checks (${EXIT_CHECKS.join(", ")}) - a check outside the list is refused, never rendered empty`,
    };
  }
  const spec = EXIT_PARAM_SPEC[check] || {};
  const gate = { check };
  for (const [key, value] of Object.entries(raw)) {
    if (key === "check") continue;
    const rule = spec[key];
    if (!rule) return { error: `${check} takes no parameter ${JSON.stringify(key)}` };
    const problem = PARAM_PROBLEMS[rule.type] ? PARAM_PROBLEMS[rule.type](value) : null;
    if (problem) return { error: `${check}'s ${JSON.stringify(key)} ${problem}` };
    gate[key] =
      rule.type === "positiveInteger"
        ? Number(value)
        : rule.type === "textList"
          ? value.map((x) => String(x).trim())
          : rule.type === "argv"
            ? value.map((x) => String(x))
            : String(value).trim();
  }
  for (const [key, rule] of Object.entries(spec)) {
    if (rule.required && gate[key] === undefined) return { error: `${check} needs ${JSON.stringify(key)}` };
  }
  return { gate };
}

// ---- the record ---------------------------------------------------------------------------------------------------
// The one shape a stored wave has. `key` is the map key it was found under; the field and the key must agree, and a
// record that disagrees is REFUSED rather than moved - the key is the lookup, the field is the record's identity if a
// reader opens it on its own, and quietly rewriting one is how a wave ends up under an initiative nobody chose.
//
// THIS IS THE WRITE DOOR TOO. The loader calls it, and the four routes call the same one (through the store's
// mutators), so a hand-edited file and a posted record cannot be validated two different ways. A field outside
// `WAVE_FIELDS` is refused BY NAME rather than ignored: `state` and `lanes` are the two the invariant calls out, and
// a posted `state` that was silently dropped would let a client believe it had set one.
//
// `at`/`by`/`history` are PROVENANCE, not state. They answer who authored this wave - the question the `own` tier
// reads for a delete - and they are written on create and on every edit. A version 1 record has none of them and is
// not an error: absent reads as null and an empty history.
const cleanActor = (raw) => clip(String(raw ?? "").replace(/\s+/g, " ").trim(), WAVE_ACTOR_MAX);

// One history event, or null. The action vocabulary is closed so the page can draw a sentence without guessing at an
// unknown verb; an entry that does not fit is dropped rather than rendered as "undefined did something", which is the
// initiative store's own rule at a smaller cap.
function pickWaveEvent(raw) {
  if (!isObject(raw)) return null;
  const action = String(raw.action ?? "").trim().toLowerCase();
  if (!WAVE_HISTORY_ACTIONS.includes(action)) return null;
  const at = typeof raw.at === "string" && raw.at.trim() ? raw.at.trim() : null;
  if (!at) return null;
  return {
    at,
    by: cleanActor(raw.by) || "reader",
    action,
    detail: clip(String(raw.detail ?? "").replace(/\s+/g, " ").trim(), WAVE_TITLE_MAX),
  };
}

export function pickWave(raw, key, { strict = false } = {}) {
  if (!isObject(raw)) return { error: "a wave is an object" };
  const id = String(raw.id ?? "").trim();
  if (!id) return { error: "a wave needs an id" };
  if (id.length > WAVE_ID_MAX) return { error: `the id is longer than ${WAVE_ID_MAX} characters` };
  // TWO DOORS, ONE FIELD LIST. A record being WRITTEN is refused by name when it carries a field the store does not
  // hold, because a caller who posted it would otherwise believe it was kept. A record being READ is tolerant: a file
  // written before this shape existed may carry a `state` or a `lanes`, and the loader drops it rather than refusing
  // the whole record - the read slice's own rule, pinned by test/waves-derive.test.js, was that a hand-written state is
  // never believed. A refusal on LOAD would turn one stale field into a store nobody can add to.
  if (strict) {
    for (const field of Object.keys(raw)) {
      if (WAVE_FIELDS.includes(field)) continue;
      return {
        error: `${id} carries ${JSON.stringify(field)}, and a wave record has no such field - a state, a lane, a member list and a tree list are folded from the members on every read, never stored`,
      };
    }
  }
  const initiativeId = String(raw.initiativeId ?? "").trim();
  if (!initiativeId) return { error: `${id} carries no initiativeId` };
  if (initiativeId !== key) {
    return { error: `${id} says it belongs to ${initiativeId} but sits under ${key} - the key and the field must agree` };
  }
  const position = Number(raw.position);
  if (!Number.isInteger(position) || position < 1) return { error: `${id}'s position must be a whole number from 1` };
  const title = clip(String(raw.title ?? "").replace(/\s+/g, " ").trim(), WAVE_TITLE_MAX);
  if (!title) return { error: `${id} needs a title - one line saying what this wave is` };
  const entry = pickWaveGate(raw.entryGate);
  if (entry.error) return { error: `${id}'s entryGate: ${entry.error}` };
  const exit = pickWaveGate(raw.exitGate);
  if (exit.error) return { error: `${id}'s exitGate: ${exit.error}` };
  let template = null;
  if (raw.template != null && String(raw.template).trim()) template = clip(String(raw.template).trim(), WAVE_TEMPLATE_MAX);
  const history = [];
  for (const ev of Array.isArray(raw.history) ? raw.history : []) {
    const picked = pickWaveEvent(ev);
    if (picked) history.push(picked);
  }
  return {
    wave: {
      id,
      initiativeId,
      position,
      title,
      entryGate: entry.gate,
      exitGate: exit.gate,
      // A NAME, not a copy. A template the bundle no longer holds stays here and reads unresolved on the lane; it is
      // never silently nulled, because the next bundle may bring the id back.
      template,
      // Defaults false, and only a real boolean is true: a hand-edited "yes" is not an unattended start.
      auto: raw.auto === true,
      // Provenance: who authored the record and when, newest last in `history`.
      at: typeof raw.at === "string" && raw.at.trim() ? raw.at.trim() : null,
      by: cleanActor(raw.by) || null,
      history: history.slice(-WAVE_HISTORY_MAX),
    },
  };
}

/**
 * The id a title derives on create: lowercased, hyphenated, clipped to `WAVE_ID_MAX`, and suffixed `-2`, `-3` when
 * the store already holds it. The loader's duplicate check is on ids across the whole document, so this looks at
 * every id the store holds, not only this initiative's; a create refused for an id nobody can see would be a refusal
 * a person cannot act on.
 */
export function waveIdFrom(title, taken = new Set()) {
  const clean = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+/, "").replace(/-+$/, "");
  const base = clip(clean(title), WAVE_ID_MAX) || "wave";
  let id = base;
  let n = 2;
  while (typeof taken.has === "function" && taken.has(id)) {
    const suffix = `-${n}`;
    id = `${clip(base, Math.max(1, WAVE_ID_MAX - suffix.length)).replace(/-+$/, "")}${suffix}`;
    n += 1;
    if (n > 999) return `wave-${Date.now().toString(36)}`;
  }
  return id;
}

// ---- the store ----------------------------------------------------------------------------------------------------
export class Waves {
  constructor({ file = null, log = () => {}, now = () => Date.now() } = {}) {
    this.file = file ? String(file) : null;
    this.log = log;
    this.now = now;
    this.doc = { byInitiative: {} };
    this.status = { found: false, readable: true, error: null, at: null };
    // `mtimeMs:size`, the initiative store's stamp: a hand-edited file (or the other panel instance a reader runs) is
    // noticed on the next read without re-parsing the document on every row of every snapshot.
    this.stamp = null;
    this.skipped = [];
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

  // Read the document, from disk when it changed (or when the caller insists). A missing file is the ordinary first
  // run: zero waves. A file that exists and cannot be read is the one answer that is NOT "empty".
  load({ fresh = false } = {}) {
    if (!this.file) {
      this.status = { found: false, readable: true, error: null, at: null };
      this.doc = { byInitiative: {} };
      this.skipped = [];
      return this;
    }
    const stamp = this.stampOf();
    if (!fresh && stamp && stamp === this.stamp) return this;
    this.stamp = stamp;
    const empty = (status) => {
      this.status = status;
      this.doc = { byInitiative: {} };
      this.skipped = [];
    };
    if (!existsSync(this.file)) {
      empty({ found: false, readable: true, error: null, at: null });
      return this;
    }
    let raw;
    try {
      raw = JSON.parse(readFileSync(this.file, "utf8"));
    } catch (err) {
      empty({ found: true, readable: false, error: String((err && err.message) || err), at: null });
      return this;
    }
    if (!isObject(raw)) {
      empty({ found: true, readable: false, error: "the file does not hold an object", at: null });
      return this;
    }
    const source = isObject(raw.byInitiative) ? raw.byInitiative : {};
    const byInitiative = {};
    const skipped = [];
    const seenIds = new Set();
    for (const [keyRaw, list] of Object.entries(source)) {
      const key = String(keyRaw || "").trim();
      if (!key) {
        skipped.push({ initiativeId: null, id: null, error: "a wave list sits under an empty initiative key" });
        continue;
      }
      if (!Array.isArray(list)) {
        skipped.push({ initiativeId: key, id: null, error: `the waves under ${key} are not a list` });
        continue;
      }
      const out = [];
      const positions = new Set();
      for (const rec of list) {
        if (out.length >= WAVES_MAX) {
          skipped.push({ initiativeId: key, id: null, error: `more than ${WAVES_MAX} waves under ${key} - the rest were not read` });
          break;
        }
        const picked = pickWave(rec, key);
        if (picked.error) {
          skipped.push({ initiativeId: key, id: isObject(rec) && rec.id != null ? String(rec.id) : null, error: picked.error });
          continue;
        }
        const wave = picked.wave;
        if (seenIds.has(wave.id)) {
          skipped.push({ initiativeId: key, id: wave.id, error: `${wave.id} appears twice in the file - the second record was not read` });
          continue;
        }
        if (positions.has(wave.position)) {
          skipped.push({ initiativeId: key, id: wave.id, error: `${wave.id} repeats position ${wave.position} within ${key} - positions are unique, and a hand-edited duplicate is refused rather than renumbered` });
          continue;
        }
        seenIds.add(wave.id);
        positions.add(wave.position);
        out.push(wave);
      }
      if (!out.length) continue;
      // Position order, then id, so a hand-edited gap is visible as a gap rather than silently renumbered.
      out.sort((a, b) => a.position - b.position || a.id.localeCompare(b.id));
      byInitiative[key] = out;
    }
    this.status = {
      found: true,
      readable: true,
      error: null,
      at: typeof raw.savedAt === "string" ? raw.savedAt : null,
    };
    this.doc = { byInitiative };
    this.skipped = skipped;
    for (const row of skipped) this.log(`waves: did not read ${row.id || "a record"}${row.initiativeId ? ` under ${row.initiativeId}` : ""}: ${row.error}`);
    return this;
  }

  // What a caller sees of the store itself: the file, whether it exists, whether it could be read, and the sentence a
  // reader can act on. `readable: true` with `found: false` is an empty board, not a problem.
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

  // One initiative's waves, in position order, as copies: a caller cannot mutate the document through this.
  wavesFor(initiativeId) {
    this.load();
    const id = String(initiativeId || "");
    const list = this.doc.byInitiative[id] || [];
    return list.map((wave) => copyWave(wave));
  }

  waveById(id) {
    this.load();
    const wanted = String(id || "");
    for (const list of Object.values(this.doc.byInitiative)) {
      const found = list.find((wave) => wave.id === wanted);
      if (found) return copyWave(found);
    }
    return null;
  }

  // Every initiative the store holds a list for, in the document's own order. A caller that has to walk the waves of
  // the whole board - the auto switch's hand-off (lib/waves-driver.js `advanceOpenedPass`) is the one - needs the keys,
  // and reading them off `doc` from outside the store would make the store's shape a contract.
  initiativeIds() {
    this.load();
    return Object.keys(this.doc.byInitiative || {});
  }

  // The records the loader refused, one sentence each, for the initiative the tab is drawing.
  skippedFor(initiativeId) {
    this.load();
    const id = String(initiativeId || "");
    return this.skipped.filter((row) => row.initiativeId === id || row.initiativeId === null);
  }

  // ---- writes ------------------------------------------------------------------------------------------------------

  // The one gate every write goes through, BEFORE it validates a body: an unreadable store is a refusal with the file
  // and the reason in the sentence, and a store holding a record the loader skipped is a refusal too. The second rule
  // is decision 3 of the design, and the reason is mechanical: a write serialises the document it loaded, so a record
  // the loader could not read would be dropped by the write rather than repaired. The bytes stay where they are, the
  // sentences are named, and the reader repairs the file.
  refuse() {
    this.load();
    return this.refusal();
  }

  // The refusal for the document ALREADY IN MEMORY. `save()` uses this one and never `refuse()`, because a reload
  // between the mutator's change and the write would discard the change it is about to persist: a store whose file
  // does not exist yet has no stamp, so `load()` treats every call as "changed" and empties the document.
  refusal() {
    const status = { file: this.file, found: this.status.found, readable: this.status.readable, error: this.status.error };
    if (!status.readable) {
      return {
        ok: false,
        refused: "unreadable",
        file: status.file,
        error: `${status.file || "the wave store"} could not be read (${status.error || "unknown error"}) - it was NOT overwritten. Fix or move that file, then try again: every wave on the board lives in it.`,
      };
    }
    if (this.skipped.length) {
      const first = this.skipped[0];
      const name = `${first.id || "a record"}${first.initiativeId ? ` under ${first.initiativeId}` : ""}`;
      return {
        ok: false,
        refused: "skipped",
        file: status.file,
        skipped: this.skipped.slice(),
        error: `${status.file || "the wave store"} holds ${this.skipped.length} record${this.skipped.length === 1 ? "" : "s"} the loader refused, starting with ${name}: ${first.error} - a write would serialise the document and drop it, so nothing was written. Repair the file, then try again.`,
      };
    }
    return null;
  }

  // One atomic save: temp file + rename, like the initiative store, so a reader never sees half a list and a crash
  // mid-write leaves the previous document in place. `version` is this module's WRITE version; a version 1 document
  // is written back as version 2 here, which is the whole migration.
  save() {
    if (!this.file) return { ok: false, error: "no wave store file is configured" };
    // The in-memory status, not a re-read: the mutator has already loaded fresh and changed `this.doc`, and reloading
    // here would throw that change away (see `refusal`).
    const refused = this.refusal();
    if (refused) return refused;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const byInitiative = {};
      for (const [key, list] of Object.entries(this.doc.byInitiative)) {
        if (!Array.isArray(list) || !list.length) continue;
        byInitiative[key] = list.map((wave) => {
          const out = {
            id: wave.id,
            initiativeId: wave.initiativeId,
            position: wave.position,
            title: wave.title,
            entryGate: wave.entryGate ? { ...wave.entryGate } : null,
            exitGate: wave.exitGate ? { ...wave.exitGate } : null,
            template: wave.template ?? null,
            auto: wave.auto === true,
            at: wave.at || null,
            by: wave.by || null,
          };
          // A version 1 record has no history; writing an empty list would add a field a reader never authored, so
          // the pair is written only when there is a story to keep.
          if (Array.isArray(wave.history) && wave.history.length) out.history = wave.history.map((ev) => ({ ...ev }));
          return out;
        });
      }
      const body = {
        version: WAVES_VERSION,
        savedAt: nowIso(this.now()),
        byInitiative,
      };
      // A UNIQUE TEMP NAME, because two stores over one path in one process would otherwise write the same temp file.
      const tmp = `${this.file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
      writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, "utf8");
      // THE RENAME IS THE ATOMIC STEP, and it is retried for a moment on a Windows lock. An antivirus scanner or a
      // reader holding the target can answer EPERM/EBUSY for a few milliseconds after the temp file appears, and a save
      // is not a lost write because a scanner was looking at it: the same rename is attempted again before the caller is
      // told it failed. The target is never left half-written either way - the temp file is complete before the rename.
      let renameError = null;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        try {
          renameSync(tmp, this.file);
          renameError = null;
          break;
        } catch (err) {
          renameError = err;
          if (!["EPERM", "EBUSY", "EACCES"].includes(String(err && err.code))) break;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        }
      }
      if (renameError) {
        try {
          rmSync(tmp, { force: true });
        } catch {
          /* a temp file that will not go is a leftover, not a failed write */
        }
        throw renameError;
      }
      // The stamp has to move with the write, or the next read re-parses a document this process already holds.
      this.stamp = this.stampOf();
      this.status = { found: true, readable: true, error: null, at: body.savedAt };
      this.skipped = [];
      return { ok: true, file: this.file, at: body.savedAt };
    } catch (err) {
      const error = String((err && err.message) || err);
      this.log(`waves: could not write ${this.file} (${error})`);
      return { ok: false, error };
    }
  }

  // CREATE one wave. The id is derived from the title unless the caller posted one, the position lands last unless
  // the caller posted one, and a posted id or position that is already taken is REFUSED BY NAME rather than
  // renumbered: the loader refuses a duplicate with a sentence, and a writer that silently renumbered would make the
  // file and the reader disagree.
  create(opts = {}) {
    // THE SAME CLOSED DOOR THE LOADER HAS, for a caller that is not the route: a `state`, a `lane`, a member list or
    // a tree list handed to `create` is refused by name rather than dropped, because a writer that quietly ignored it
    // would leave a caller believing the record holds something it never will.
    const extra = Object.keys(opts).find((key) => !WAVE_WRITE_FIELDS.includes(key));
    if (extra) return { ok: false, error: `a wave change carries no ${JSON.stringify(extra)} field - a state, a lane, a member list and a tree list are folded from the members on every read, never written` };
    const { initiativeId = "", id = undefined, title = "", entryGate = undefined, exitGate = undefined, template = undefined, auto = undefined, position = undefined, by = "reader" } = opts;
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const initId = String(initiativeId || "").trim();
    if (!initId) return { ok: false, error: "a wave lives inside one initiative - send initiativeId" };
    const list = this.doc.byInitiative[initId] || [];
    if (list.length >= WAVES_MAX) {
      return { ok: false, error: `${initId} already holds ${WAVES_MAX} waves, which is the cap - remove one before adding another` };
    }
    const taken = new Set();
    for (const rows of Object.values(this.doc.byInitiative)) for (const wave of rows) taken.add(wave.id);
    const posted = id === undefined || id === null ? "" : String(id).trim();
    const waveId = posted || waveIdFrom(title, taken);
    if (taken.has(waveId)) {
      return { ok: false, error: `a wave already uses the id ${JSON.stringify(waveId)} - ids are unique across the whole wave store, so nothing was created` };
    }
    const at = nowIso(this.now());
    const actor = cleanActor(by) || "reader";
    const last = list.reduce((max, wave) => Math.max(max, Number(wave.position) || 0), 0);
    const rawPosition = position === undefined || position === null ? last + 1 : position;
    const picked = pickWave(
      {
        id: waveId,
        initiativeId: initId,
        position: rawPosition,
        title,
        entryGate: entryGate === undefined ? null : entryGate,
        exitGate: exitGate === undefined ? null : exitGate,
        template: template === undefined ? null : template,
        auto: auto === true,
        at,
        by: actor,
        history: [{ at, by: actor, action: "create", detail: `W${rawPosition}, position ${rawPosition}` }],
      },
      initId,
      { strict: true },
    );
    if (picked.error) return { ok: false, error: picked.error };
    const wave = picked.wave;
    if (list.some((row) => row.position === wave.position)) {
      return {
        ok: false,
        error: `${initId} already has a wave at position ${wave.position} - positions are unique inside one initiative, and a taken one is refused rather than renumbered`,
      };
    }
    this.doc.byInitiative = {
      ...this.doc.byInitiative,
      [initId]: [...list, wave].sort((a, b) => a.position - b.position || a.id.localeCompare(b.id)),
    };
    const wrote = this.save();
    if (!wrote.ok) {
      // Memory-first would let this process draw a wave the next boot forgets. The document is re-read from disk so
      // what the page paints is what a restart will read.
      this.load({ fresh: true });
      return { ok: false, error: `the wave was not saved: ${wrote.error}` };
    }
    this.log(`waves: created "${wave.title}" (${wave.id}) at position ${wave.position} of ${initId} by ${wave.by}`);
    return { ok: true, changed: true, wave: copyWave(wave), file: this.file };
  }

  // EDIT the words, the gates, the template and the switch. Position is not one of them: a reorder is `move`, so one
  // write cannot be a bit of both. Every field is optional and `undefined` means "leave it"; an explicit `null` on a
  // gate or the template clears it.
  update({ initiativeId = "", id = "", title = undefined, entryGate = undefined, exitGate = undefined, template = undefined, auto = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const initId = String(initiativeId || "").trim();
    const waveId = String(id || "").trim();
    if (!waveId) return { ok: false, error: "an edit needs the wave id" };
    const list = this.doc.byInitiative[initId] || [];
    const cur = list.find((wave) => wave.id === waveId) || null;
    if (!cur) {
      const elsewhere = this.waveById(waveId);
      return {
        ok: false,
        notFound: true,
        error: elsewhere ? `${waveId} belongs to ${elsewhere.initiativeId}, not ${initId || "(none)"}` : `no such wave in ${initId || "(none)"}: ${waveId}`,
      };
    }
    if ([title, entryGate, exitGate, template, auto].every((value) => value === undefined)) {
      return { ok: false, error: "nothing to change: send a title, an entry gate, an exit gate, a template or the switch" };
    }
    const at = nowIso(this.now());
    const actor = cleanActor(by) || "reader";
    const raw = { ...cur, at, by: actor };
    if (title !== undefined) raw.title = title;
    if (entryGate !== undefined) raw.entryGate = entryGate;
    if (exitGate !== undefined) raw.exitGate = exitGate;
    if (template !== undefined) raw.template = template;
    if (auto !== undefined) raw.auto = auto === true;
    const picked = pickWave(raw, initId, { strict: true });
    if (picked.error) return { ok: false, error: picked.error };
    const next = picked.wave;
    const fields = [];
    if (next.title !== cur.title) fields.push("the title");
    if (JSON.stringify(next.entryGate) !== JSON.stringify(cur.entryGate)) fields.push("the entry gate");
    if (JSON.stringify(next.exitGate) !== JSON.stringify(cur.exitGate)) fields.push("the exit gate");
    if (next.template !== cur.template) fields.push("the template");
    if (next.auto !== cur.auto) fields.push("the switch");
    // An edit that changes nothing is not an event: a history that recorded every press would be a list of presses
    // rather than a list of changes, which is the initiative store's own rule.
    if (!fields.length) return { ok: true, changed: false, wave: copyWave(cur), file: this.file };
    next.history = [...(Array.isArray(cur.history) ? cur.history : []), { at, by: actor, action: "edit", detail: fields.join(", ") }].slice(-WAVE_HISTORY_MAX);
    this.doc.byInitiative = {
      ...this.doc.byInitiative,
      [initId]: list.map((wave) => (wave.id === cur.id ? next : wave)),
    };
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the change was not saved: ${wrote.error}` };
    }
    this.log(`waves: edited ${next.id} (${fields.join(", ")}) by ${actor}`);
    return { ok: true, changed: true, wave: copyWave(next), file: this.file };
  }

  // MOVE one wave to a 1-based position and renumber the list 1..n inside ONE write. A duplicate position is
  // impossible by construction here, which is why the loader's duplicate refusal never has to fight the writer; a gap
  // a reader made by hand is closed by the first reorder, and that is the one normalisation a write may perform. A
  // `to` past either end is CLAMPED and the answer carries where it landed, because the intent is "put it last", not
  // an index error.
  move({ initiativeId = "", id = "", to = undefined, by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const initId = String(initiativeId || "").trim();
    const waveId = String(id || "").trim();
    if (!waveId) return { ok: false, error: "a move needs the wave id" };
    const current = this.doc.byInitiative[initId] || [];
    const index = current.findIndex((wave) => wave.id === waveId);
    if (index < 0) {
      const elsewhere = this.waveById(waveId);
      return {
        ok: false,
        notFound: true,
        error: elsewhere ? `${waveId} belongs to ${elsewhere.initiativeId}, not ${initId || "(none)"}` : `no such wave in ${initId || "(none)"}: ${waveId}`,
      };
    }
    const wanted = Number(to);
    if (!Number.isInteger(wanted)) return { ok: false, error: "a move needs `to`, the 1-based position the wave should end at" };
    const list = current.slice();
    const target = Math.min(Math.max(wanted, 1), list.length);
    const moved = list.splice(index, 1)[0];
    const from = moved.position;
    list.splice(target - 1, 0, moved);
    const contiguous = current.every((wave, at) => wave.position === at + 1);
    if (index === target - 1 && contiguous) {
      return { ok: true, changed: false, to: target, waves: this.wavesFor(initId), file: this.file };
    }
    const at = nowIso(this.now());
    const actor = cleanActor(by) || "reader";
    const renumbered = list.map((wave, at2) => ({ ...wave, position: at2 + 1 }));
    const next = renumbered.map((wave) => {
      if (wave.id !== moved.id) return wave;
      const detail = index === target - 1 ? `positions renumbered 1..${list.length}` : `position ${from} to ${wave.position}`;
      return {
        ...wave,
        at,
        by: actor,
        history: [...(Array.isArray(wave.history) ? wave.history : []), { at, by: actor, action: "move", detail }].slice(-WAVE_HISTORY_MAX),
      };
    });
    this.doc.byInitiative = { ...this.doc.byInitiative, [initId]: next };
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the move was not saved: ${wrote.error}` };
    }
    this.log(`waves: moved ${waveId} from position ${from} to ${target} of ${initId} by ${actor}`);
    return { ok: true, changed: true, to: target, waves: this.wavesFor(initId), file: this.file };
  }

  // REMOVE one record. It does not touch a task: membership is the task's own `waveId`, so a member row keeps its
  // field and simply reads as a member of no wave on the next read. Rewriting queue rows would be a second writer on
  // another store; the route counts the rows that still name the id and says so in its answer. The record's own field
  // set is the only thing that changes: the remaining positions are renumbered 1..n so the route has no hole in it.
  remove({ initiativeId = "", id = "", by = "reader" } = {}) {
    this.load({ fresh: true });
    const refused = this.refuse();
    if (refused) return refused;
    const initId = String(initiativeId || "").trim();
    const waveId = String(id || "").trim();
    if (!waveId) return { ok: false, error: "a delete needs the wave id" };
    const list = this.doc.byInitiative[initId] || [];
    const found = list.find((wave) => wave.id === waveId) || null;
    if (!found) {
      const elsewhere = this.waveById(waveId);
      return {
        ok: false,
        notFound: true,
        error: elsewhere ? `${waveId} belongs to ${elsewhere.initiativeId}, not ${initId || "(none)"}` : `no such wave in ${initId || "(none)"}: ${waveId}`,
      };
    }
    const byInitiative = { ...this.doc.byInitiative };
    // THE GAP IS CLOSED IN THE SAME WRITE. A delete at the end needs nothing, but a delete in the middle would leave
    // the survivors labelled 1, 3, 4 - a route whose first station reads W1 and whose third reads W4 is a lie about how
    // many waves the initiative holds, and the station marks are the only place that count is drawn. The survivors are
    // renumbered 1..n and nothing else about them changes: their words, gates and provenance are untouched, because a
    // position shift is bookkeeping rather than an edit of the wave.
    const rest = list.filter((wave) => wave.id !== waveId).map((wave, at2) => (wave.position === at2 + 1 ? wave : { ...wave, position: at2 + 1 }));
    if (rest.length) byInitiative[initId] = rest;
    else delete byInitiative[initId];
    this.doc.byInitiative = byInitiative;
    const wrote = this.save();
    if (!wrote.ok) {
      this.load({ fresh: true });
      return { ok: false, error: `the delete was not saved: ${wrote.error}` };
    }
    this.log(`waves: removed "${found.title}" (${found.id}) from ${initId} by ${cleanActor(by) || "reader"}`);
    return { ok: true, changed: true, wave: copyWave(found), file: this.file };
  }
}

// A record as a caller's own copy: the two gates and the history are objects, and a caller that held the document's
// own would be one `push` away from changing a wave without a write.
function copyWave(wave) {
  return {
    ...wave,
    entryGate: wave.entryGate ? { ...wave.entryGate } : null,
    exitGate: wave.exitGate ? { ...wave.exitGate } : null,
    history: Array.isArray(wave.history) ? wave.history.map((ev) => ({ ...ev })) : [],
  };
}

// ---- the gate read ------------------------------------------------------------------------------------------------
// The checks this slice can READ today, and the evidence each one asks. `clean` and `commits` are row facts the scan
// already measured; `pr-open`, `pr-merged` and `main-moved` are EVIDENCE reads (lib/wave-evidence.js) made on this
// request: the pull request's state through the host's API and the member's content on origin/main; `file-exists` is
// read from the member's own tree, else from a commit on the wave's main, by the same module (`readMemberPath`);
// `command` runs its own argv and reads no evidence at all (the runner's section below is its whole contract).
// Everything else in the vocabulary reads `unknown`: the panel validates those names (lib/pipelines.js) and has no
// evaluator for them yet, and a slice that claimed otherwise would be a gate that passes because nothing looked.
//
// A MEMBER'S STORED WORD IS NEVER A GATE'S EVIDENCE. `member.pr` is what the last scan wrote and the lane draws it;
// `readWaveGate` does not read it. When no evidence reader is supplied, or the reader throws, or the read it made
// says it could not answer, the gate answers cannot tell - which blocks.
//
// Where the evidence is a MEMBER, every member must have something to say. One member with no board row and no PR
// makes the answer "cannot tell" rather than "not met": the work's state and the reader's ability to see it are
// different facts, and the design keeps different words for them.
const PR_MERGED = /^MERGED/i;
const PR_OPEN = /^OPEN$/i;

const unmet = (check, why) => ({ check, state: "unmet", met: false, cannotTell: false, closed: false, why });
const met = (check, why) => ({ check, state: "met", met: true, cannotTell: false, closed: true, why });
const cannotTell = (check, why) => ({ check, state: "unknown", met: false, cannotTell: true, closed: false, why });
const abandonedGate = (check, why, abandoned) => ({ check, state: "abandoned", met: false, cannotTell: false, closed: true, abandoned, why });
// `noneGate` lives in ./wave-views.js, beside the view that draws it; the gate read below imports it back from there.

const idsOf = (list) => list.map((m) => `#${m.id}`).join(", ");

// A bare abandonment: a status word with no reason, and it closes nothing. `namedAbandon` lives in ./wave-lanes.js
// beside the two closure words, because the lane fold reads all three of them first; this is the gate read's question.
const bareAbandon = (m) => Boolean(m && m.abandoned) && !namedAbandon(m);

/**
 * A WAVE IS OPEN unless its own fold says the work is over: done, abandoned, or empty (no card names it). `state` is
 * the derived word on every wave view, folded by `deriveWaveState` from the members and the gates - so this reads the
 * same answer the lane draws and the wave drive closes a wave on, not a stored field.
 */
export const waveIsOpen = (view) => Boolean(view) && !(view.state === "done" || view.state === "abandoned" || view.state === "empty");

// The ref a main-moved gate names, from its own params. The evidence is read against the project's main; a gate that
// names another ref is not silently judged against this one (see the mismatch check below).
const mainRefOf = (gate) => `${String(gate.remote || "origin").trim() || "origin"}/${String(gate.main || "main").trim() || "main"}`;

/**
 * Every path the given wave records' gates read for `file-exists`, unique and in the order the gates name them. The
 * routes hand this to the evidence read, because only the request knows which waves it is about to fold: the read is
 * one per path, and a `file-exists` gate whose path is not in the set answers cannot tell rather than passing on a
 * read nobody made. Capped by `WAVE_ARTEFACT_PATHS_MAX` - the same cap the evidence read applies, so a path dropped
 * here is a path the gate reports as unread, never one silently read as absent.
 */
export function waveFileExistsPaths(records = []) {
  const out = [];
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || typeof record !== "object") continue;
    for (const gate of [record.entryGate, record.exitGate]) {
      if (!gate || gate.check !== "file-exists") continue;
      const rel = String(gate.path ?? "").trim();
      if (!rel || out.includes(rel)) continue;
      out.push(rel);
      if (out.length >= WAVE_ARTEFACT_PATHS_MAX) return out;
    }
  }
  return out;
}

/**
 * WHICH GATE CHECKS READ EVIDENCE AT ALL, and which half of it each one consumes. This table is the reason a read does
 * not have to guess: `clean` and `commits` judge the board row and never touch the evidence map, so a wave gated on
 * either owes no live read; `pr-open` reads the pull request only, `pr-merged` the pull request and the landing,
 * `main-moved` the landing only, and `file-exists` the artefact path only. `readWaveGate` is the other half of this
 * contract - if a case is added there that calls `evidenceFor`, it belongs here too.
 *
 * A CHECK NOT IN THIS TABLE NEEDS NO EVIDENCE. The gate's default case answers cannot tell without reading one, so a
 * name this table does not know is a name that never wanted a read. `command` is the first check that is READ and owes
 * no evidence anyway: its whole answer comes from the argv it runs, so a board read pays no host call for it - and a
 * lane that only guards a command gate must not be sent looking for a pull request it will never use.
 */
export const WAVE_EVIDENCE_READS = Object.freeze({
  "pr-open": Object.freeze({ pr: true, landing: false, files: false }),
  "pr-merged": Object.freeze({ pr: true, landing: true, files: false }),
  "main-moved": Object.freeze({ pr: false, landing: true, files: false }),
  "file-exists": Object.freeze({ pr: false, landing: false, files: true }),
});

/**
 * What a set of wave records asks the evidence read for: the check names, the wave ids whose gates read anything, and
 * the three halves to read. An empty answer is the common case and it is a fact, not an error: a lane of waves with no
 * gates (or gates that judge the row) owes no host read and no git spawn, so the read that folds it costs the fold.
 *
 * The member scope is the wave ids, not the initiative's trees: a wave's members are the tasks that NAME it, and a task
 * that names no wave is in no wave's gate.
 */
export function waveEvidenceNeeds(records = []) {
  const checks = [];
  const waveIds = [];
  const reads = { pr: false, landing: false, files: false };
  for (const record of Array.isArray(records) ? records : []) {
    if (!record || typeof record !== "object") continue;
    for (const gate of [record.entryGate, record.exitGate]) {
      const check = String(gate?.check ?? "").trim();
      const want = WAVE_EVIDENCE_READS[check];
      if (!want) continue;
      if (!checks.includes(check)) checks.push(check);
      const id = String(record.id ?? "");
      if (id && !waveIds.includes(id)) waveIds.push(id);
      reads.pr = reads.pr || want.pr;
      reads.landing = reads.landing || want.landing;
      reads.files = reads.files || want.files;
    }
  }
  return { checks, waveIds, reads };
}

/**
 * Judge every member's answer into the gate's one answer. Not-met outranks cannot-tell because it is the stronger
 * truth: one member's PR is definitely OPEN, so the gate is definitely not closed, whatever another read could not
 * see. With no not-met, any blindness is cannot tell. With everything met and at least one named abandonment, the
 * gate is CLOSED AS ABANDONED and names the member and its reason - never counted as done.
 */
function judgeAnswers(check, answers, metWhy) {
  const missed = answers.filter((a) => a.state === "unmet");
  if (missed.length) return unmet(check, missed.map((a) => a.why).join("; "));
  const blind = answers.filter((a) => a.state === "unknown");
  if (blind.length) return cannotTell(check, blind.map((a) => a.why).join("; "));
  const gone = answers.filter((a) => a.state === "abandoned");
  if (gone.length) return abandonedGate(check, gone.map((a) => a.why).join("; "), gone.map((a) => a.abandoned));
  return met(check, metWhy);
}

// ---- the command gate's runner (queue row 1701) --------------------------------------------------------------------
// A `command` GATE IS THE ONE CHECK THAT RUNS SOMETHING. These six rules are the whole of how it does that, and the
// first two are the ones that go wrong loudly if they are got wrong.
//
// 1. NO SHELL, EVER. `argv` is one list run as itself: `execFile(argv[0], argv.slice(1), {shell: false})`. A shell would
//    give `&&`, `|`, quotes and `$VAR` meanings the validated record never carried, and a gate is a measurement, not a
//    script. The cost is named and measured (row 1686): `npm` is a `.cmd` on Windows, and a shell-free runner gets
//    ENOENT for it - which is exactly why W17's stored argv is the node form, `["node", "tools/verify-latency.mjs",
//    "--gate"]`, and why the sentence a person is shown for an ENOENT says so.
//
// 2. THE PANEL'S THREAD IS NEVER HELD. This fold is synchronous on every GET /api/state, /api/waves and
//    /api/initiatives, and W17's own gate measures that very thread: a synchronous run would freeze the panel for the
//    command's whole life AND make the gate unreadable, because a blocked panel answers no /api/diagnostics, so
//    verify-latency --gate would refuse every sample and could never pass. So a read either quotes the last verdict
//    this process measured or STARTS the run and says it did; it never waits. Nothing runs between reads either: the
//    read is the trigger, exactly like the auto switch, and a gate nobody reads starts nothing.
//
// 3. AN EXIT CODE AND NO EXIT CODE ARE DIFFERENT ANSWERS. 0 is met. 1 is NOT met: the command ran and its own
//    measurement failed. Any other end - a code above 1 (2 is verify-latency's own REFUSED), a run the runner killed at
//    its bound, one killed by a signal, one that never started at all (ENOENT, a directory that is gone) - left no
//    answer the gate can place, so it is CANNOT TELL: never met, never a failing measurement. The discriminator is
//    `typeof error.code === "number"`, the same one lib/collision-merge.js uses for git ("a timeout or a missing binary
//    has none, and must never be read as a conflict").
//
//    THE HONEST BOUNDARY OF THAT RULE: a tool that starts and then breaks, exiting 1 with a stack trace, is
//    indistinguishable from a tool that measured a failure, and reads not met. The exit code and the command's own last
//    line are in the sentence, so a person sees the stack trace where there is one - and a tool that wants to say "I
//    could not measure" has a code for it, 2, which is what verify-latency --gate does.
//
// 4. A VERDICT IS QUOTED WITH ITS AGE AND REFRESHED, NEVER WITHDRAWN. The answer is the last run THIS PROCESS made; the
//    sentence carries how long ago it ran; and a verdict older than WAVE_COMMAND_TTL_MS starts ONE background refresh
//    while still answering what it last measured. Withdrawing a stale verdict instead would make every command-gated
//    wave flicker to `cannot tell` for a poll cycle whenever its verdict aged out - a wave that cannot close, which is
//    the exact defect this row exists to remove.
//
// 5. WHAT IS KEPT, AND WHERE. The verdict itself is NEVER written down: the entry lives in this process, so a restart
//    answers cannot tell for one run rather than believing a word from its last life. The OUTPUT is kept, because "why
//    is this wave open" has to be answerable by a person: one log per (argv, directory) under the panel's state
//    directory (`wave-gates/`), overwritten by each run, with its path in the gate's sentence beside the command's own
//    last line.
//
// 6. WHERE IT RUNS: the project root the members' trees sit under, never a member's own tree. A tree is one row's
//    branch; a wave's exit gate judges the wave's project. Members that name different roots are cannot tell - the
//    panel will not guess which project a command belongs to - and so is a wave whose members name no tree at all.

/** How long one run may take before the runner kills it. A gate that waits a minute for a dead tool is a gate nobody
 *  can use; verify-latency --gate's own five samples take about seven seconds. */
export const WAVE_COMMAND_TIMEOUT_MS = 120_000;

/** How old a verdict may be before a read starts a refresh (rule 4). */
export const WAVE_COMMAND_TTL_MS = 5 * 60 * 1000;

/** How much of each stream is kept in memory for the sentence; the log file keeps everything the child wrote. */
export const WAVE_COMMAND_OUTPUT_MAX = 64 * 1024;

/** How much of the command's own last line the lane shows. The rest is in the log. */
export const WAVE_COMMAND_LINE_MAX = 240;

/** How much the child may write before the runner kills it - the buffer lib/collision-merge.js gives git. */
const WAVE_COMMAND_BUFFER_MAX = 8 * 1024 * 1024;

/** The runs THIS PROCESS made, keyed by argv + directory + bound. Never persisted: see rule 5. */
const gateCommandRuns = new Map();

/** The argv as one line a reader can recognise: the words, quoted only where a shell-free split would be ambiguous. */
const gateCommandLine = (argv) =>
  (Array.isArray(argv) ? argv : [])
    .map((word) => {
      const value = String(word);
      return /^[A-Za-z0-9_\-./:=@\\]+$/.test(value) ? value : `"${value.replace(/"/g, '\\"')}"`;
    })
    .join(" ");

/** An age in the unit a reader thinks in. */
const gateCommandAge = (ms) => {
  const seconds = Math.max(0, Math.round(Number(ms) / 1000));
  if (seconds < 90) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 90 ? `${minutes} min` : `${Math.round(minutes / 60)} h`;
};

/** The command's own last non-empty line: the sentence a tool ends with is the one worth quoting. */
const gateCommandLastLine = (value) => {
  const lines = String(value ?? "")
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length ? lines[lines.length - 1] : "";
};

/** Why a child never started, in the words that say what to do about it - the npm `.cmd` case by name. */
function gateCommandSpawnWhy(error) {
  const code = String((error && error.code) || "").trim();
  const message = String((error && error.message) || error || "").replace(/\s+/g, " ").trim();
  const hint =
    code === "ENOENT"
      ? " - a shell-free runner starts an .exe on PATH and not a .cmd, so name the node form (node <script> <args>) instead of npm"
      : "";
  return `${code ? `${code}: ` : ""}${clip(message || "the child never started", WAVE_COMMAND_LINE_MAX)}${hint}`;
}

/**
 * Where one run's output is kept: one file per (argv, directory), so two checkouts running the same command keep two
 * logs and two waves never overwrite each other's reason. Under the panel's state directory, beside its other stores.
 */
export function waveCommandLogFile({ argv, cwd }) {
  const words = `${(argv && argv[0]) || "command"} ${(argv || []).slice(1).join(" ")}`.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  const stamp = createHash("sha1").update(`${(argv || []).join("\0")}\0${cwd}`).digest("hex").slice(0, 8);
  return path.join(resolveStateDir(), "wave-gates", `${(words || "command").slice(0, 60)}-${stamp}.log`);
}

/** Write one run's output beside the stores. A log that cannot be written is NAMED in the sentence, never thrown. */
function writeGateCommandLog(file, run) {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const head = [
      `# ${new Date(run.startedAt).toISOString()} in ${run.cwd}`,
      `# ${gateCommandLine(run.argv)}`,
      run.code !== null
        ? `# exit ${run.code} after ${run.ms} ms`
        : `# no exit code: ${run.killed ? `killed with ${run.signal || "a signal"}` : run.error || "the child never started"} after ${run.ms} ms`,
    ].join("\n");
    const body = [run.out, run.err].filter((part) => String(part || "").length).join("\n");
    writeFileSync(file, `${head}\n\n${body}${!body || body.endsWith("\n") ? "" : "\n"}`, "utf8");
    return { file };
  } catch (error) {
    return { error: String((error && error.message) || error) };
  }
}

/**
 * Start one run and return its record. The record is settled ONCE, by the child's own callback, and `done` is the
 * promise a test (and only a test) waits on: the panel never does, because rule 2 says a read never waits.
 */
function startGateCommand({ argv, cwd, timeoutMs, logFile }) {
  const run = { argv, cwd, timeoutMs, logFile, startedAt: Date.now(), settledAt: null, ms: null, code: null, killed: false, signal: null, error: null, out: "", err: "", log: null, logError: null };
  run.done = new Promise((resolve) => {
    const settle = (error, stdout, stderr) => {
      run.ms = Math.max(0, Date.now() - run.startedAt);
      run.settledAt = Date.now();
      const out = String(stdout ?? "");
      const err = String(stderr ?? "");
      run.out = out.length > WAVE_COMMAND_OUTPUT_MAX ? out.slice(-WAVE_COMMAND_OUTPUT_MAX) : out;
      run.err = err.length > WAVE_COMMAND_OUTPUT_MAX ? err.slice(-WAVE_COMMAND_OUTPUT_MAX) : err;
      if (!error) run.code = 0;
      else if (typeof error.code === "number") run.code = error.code;
      else {
        run.killed = error.killed === true;
        run.signal = error.signal || null;
        run.error = gateCommandSpawnWhy(error);
      }
      const written = writeGateCommandLog(run.logFile, run);
      run.log = written.file || null;
      run.logError = written.error || null;
      resolve(run);
    };
    try {
      execFile(
        argv[0],
        argv.slice(1),
        {
          cwd,
          timeout: timeoutMs,
          windowsHide: true,
          shell: false,
          encoding: "utf8",
          maxBuffer: WAVE_COMMAND_BUFFER_MAX,
          // A gate command may read git, and a prompt nobody can answer must fail fast rather than hold a run slot.
          env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "echo" },
        },
        (error, stdout, stderr) => settle(error, stdout, stderr),
      );
    } catch (error) {
      settle(error, "", "");
    }
  });
  return run;
}

/** One settled run, as a gate answer. `tail` is the refresh clause a stale verdict carries. */
function gateCommandVerdict(run, age, tail = "") {
  const line = gateCommandLastLine(run.out) || gateCommandLastLine(run.err);
  const said = line ? `: ${clip(line, WAVE_COMMAND_LINE_MAX)}` : "";
  const kept = run.log ? ` - its output is in ${run.log}` : run.logError ? ` - its output could not be written: ${clip(run.logError, WAVE_COMMAND_LINE_MAX)}` : "";
  const when = `ran ${run.ms} ms, ${gateCommandAge(age)} ago`;
  const command = gateCommandLine(run.argv);
  if (run.code === 0) return met("command", `the command ${command} exited 0${said} (${when}${kept})${tail}`);
  if (run.code === 1) {
    return unmet("command", `the command ${command} exited 1${said} (${when}${kept}) - the command ran and did not pass, so the gate is not met${tail}`);
  }
  if (run.code !== null) {
    return cannotTell(
      "command",
      `the command ${command} exited ${run.code}${said} (${when}${kept}) - not 0 (a pass) and not 1 (a failing measurement): the command did not answer the gate's question, so nothing is claimed${tail}`,
    );
  }
  const why = run.killed
    ? `the command ${command} was killed by the runner after ${run.ms} ms (its bound is ${run.timeoutMs} ms${run.signal ? `, signal ${run.signal}` : ""}) - no exit code was left, so this is an error, not a failing measurement`
    : `the command ${command} could not be run: ${run.error || "no exit code was left"}`;
  return cannotTell("command", `${why}${kept}${tail}`);
}

/**
 * The directory a command gate runs in (rule 6): the project root its members' trees sit under. A member's tree is
 * one row's branch and its own checkout; the wave's gate judges the project the wave's work landed in, so the root is
 * what a command names. Zero roots, two roots and a root that is gone are all cannot tell, each with its own sentence:
 * the panel guesses none of them.
 */
export function waveCommandDir(members = []) {
  const roots = [];
  for (const member of Array.isArray(members) ? members : []) {
    const tree = String((member && member.worktree) || "").replace(/\\/g, "/").replace(/\/+$/, "");
    if (!tree) continue;
    const at = tree.toLowerCase().indexOf("/.worktrees/");
    const root = at > 0 ? tree.slice(0, at) : "";
    if (!root || roots.some((seen) => seen.toLowerCase() === root.toLowerCase())) continue;
    roots.push(root);
  }
  if (!roots.length) return { why: "no member names a tree, so the panel has no directory to run the command in" };
  if (roots.length > 1) {
    return { why: `the members name ${roots.length} project roots (${roots.join(", ")}), and a command gate runs in one directory: this gate cannot say which` };
  }
  if (!existsSync(roots[0])) return { why: `the directory ${roots[0]} does not exist, so nothing was run` };
  return { dir: roots[0] };
}

/** Whether a command gate would run anything at all here - the same questions `readGateCommand` asks first, without a
 *  run, so a caller that wants to explain a gate rather than read it does not duplicate these rules. */
export function waveCommandRuns(gate, members = []) {
  const argv = Array.isArray(gate && gate.argv) ? gate.argv.map((word) => String(word)) : [];
  if (!argv.length || !argv[0].trim()) return { ok: false, why: "the command gate names no argv, so there is nothing to run" };
  const where = waveCommandDir(members);
  return where.dir ? { ok: true, argv, dir: where.dir } : { ok: false, why: where.why };
}

/**
 * Read one command gate. Synchronous on purpose: the fold it sits in is synchronous, so this answers from the memo and
 * never waits for a child (rule 2). `options` shortens the bound and the freshness for a caller that needs to - the
 * tests do, and the panel passes none.
 */
export function readGateCommand(gate, members = [], options = null) {
  const opts = isObject(options) ? options : {};
  const ready = waveCommandRuns(gate, members);
  if (!ready.ok) return cannotTell("command", ready.why);
  const { argv, dir } = ready;
  const timeoutMs = Number.isFinite(Number(opts.timeoutMs)) && Number(opts.timeoutMs) > 0 ? Math.trunc(Number(opts.timeoutMs)) : WAVE_COMMAND_TIMEOUT_MS;
  const ttlMs = Number.isFinite(Number(opts.ttlMs)) && Number(opts.ttlMs) >= 0 ? Math.trunc(Number(opts.ttlMs)) : WAVE_COMMAND_TTL_MS;
  const key = `${dir}\0${timeoutMs}\0${argv.join("\0")}`;
  const entry = gateCommandRuns.get(key) || { key, argv, cwd: dir, timeoutMs, current: null, last: null };
  gateCommandRuns.set(key, entry);
  // ONE REFRESH AT A TIME, and the verdict it replaces stays readable while it runs (rule 4). The settle is the only
  // writer of `last`, so nothing can half-apply a run.
  const refresh = () => {
    if (entry.current) return false;
    const run = startGateCommand({ argv, cwd: dir, timeoutMs, logFile: waveCommandLogFile({ argv, cwd: dir }) });
    entry.current = run;
    run.done.then(() => {
      entry.last = run;
      if (entry.current === run) entry.current = null;
    });
    return true;
  };
  const now = Date.now();
  if (!entry.last) {
    const already = Boolean(entry.current);
    if (!already) refresh();
    const running = entry.current;
    if (running) {
      return cannotTell(
        "command",
        already
          ? `the command ${gateCommandLine(argv)} is still running in ${dir} (started ${gateCommandAge(now - running.startedAt)} ago) - this read has no verdict yet`
          : `the command ${gateCommandLine(argv)} has not been run by this panel yet - this read started it in ${dir}, and the next read carries its verdict (a gate never holds the panel's thread: W17's own gate measures that thread)`,
      );
    }
    return cannotTell("command", `the command ${gateCommandLine(argv)} has no verdict in this panel yet`);
  }
  const last = entry.last;
  const age = now - (last.settledAt || last.startedAt);
  const stale = age > ttlMs;
  if (stale) refresh();
  const tail = stale
    ? ` - that verdict is older than this panel's ${Math.round(ttlMs / 1000)} s freshness bound, so a refresh started on this read`
    : "";
  return gateCommandVerdict(last, age, tail);
}

/** Forget every run this process made. The panel has no caller for it; the tests clear the memo between cases so one
 *  case's verdict cannot answer another's. */
export function forgetWaveGateCommands() {
  gateCommandRuns.clear();
}

/** The runs still in flight, as one promise. `await waveGateCommandsIdle()` is how a test waits for the child a read
 *  started; nothing in the panel waits, because rule 2 forbids it. */
export function waveGateCommandsIdle() {
  const runs = [...gateCommandRuns.values()].map((entry) => entry.current).filter(Boolean);
  return Promise.all(runs.map((run) => run.done));
}

/**
 * One live read of a gate against the wave's members. Answers met / unmet / abandoned / cannot tell, never throws,
 * and never reads a stored word: `evidenceFor(member)` is the live read lib/wave-evidence.js made on this request.
 *
 * `evidenceFor` is called once per member and may throw; a throw is cannot tell for that member, and the gate never
 * becomes met because a reader failed.
 *
 * `commandOptions` reaches the `command` case alone, which needs no evidence read: see the runner's section above.
 */
export function readWaveGate(gate, members = [], evidenceFor = null, commandOptions = null) {
  if (!gate || !gate.check) return noneGate("no gate is named");
  const check = gate.check;
  const list = Array.isArray(members) ? members : [];
  if (!list.length) return noneGate(`${check} has no member to read`, check);
  const blind = list.filter((m) => !m.hasRow);
  const evidenceOf = (m) => {
    if (typeof evidenceFor !== "function") return { evidence: null, why: `no evidence read was made for #${m.id}` };
    try {
      const evidence = evidenceFor(m);
      if (!evidence) return { evidence: null, why: `no evidence was read for #${m.id}` };
      if (evidence.error) return { evidence: null, why: `the evidence read for #${m.id} failed: ${String(evidence.error)}` };
      return { evidence, why: null };
    } catch (error) {
      return { evidence: null, why: `the evidence read for #${m.id} threw: ${String((error && error.message) || error)}` };
    }
  };
  // The three answers that need a live read. Every one of them treats a named abandonment as a closed member and an
  // unnamed one as a status word, and none of them looks at `m.pr`.
  const judgeEvidence = (member, read) => {
    const closed = abandonedAnswer(member);
    if (closed) return closed;
    const { evidence, why } = evidenceOf(member);
    if (!evidence) return { state: "unknown", why };
    return read(evidence, member.id);
  };
  // A member a person abandoned for a named reason is a CLOSED member for every check: it is not judged on its row
  // facts or its PR any more, and the gate closes as abandoned rather than met. An unnamed one is a status word and
  // answers cannot tell. This sits above the switch so no check can quietly count an abandoned member as done.
  const abandonedAnswer = (member) => {
    const named = namedAbandon(member);
    if (named) return { state: "abandoned", why: `#${member.id} was abandoned: ${named.reason}`, abandoned: { id: member.id, reason: named.reason } };
    if (bareAbandon(member)) return { state: "unknown", why: `#${member.id} is marked abandoned with no reason, and an unnamed abandonment is a status word that cannot close a gate` };
    return null;
  };
  switch (check) {
    case "clean": {
      const answers = list.map((m) =>
        abandonedAnswer(m) || (!m.hasRow
          ? { state: "unknown", why: `no board row for #${m.id}, so the dirty count cannot be read` }
          : Number(m.dirty) > 0
            ? { state: "unmet", why: `#${m.id} holds dirty work` }
            : { state: "met", why: `#${m.id} is clean` }),
      );
      return judgeAnswers(check, answers, "every member's tree is clean");
    }
    case "commits": {
      const min = Number(gate.min) > 0 ? Number(gate.min) : 1;
      const answers = list.map((m) =>
        abandonedAnswer(m) || (!m.hasRow
          ? { state: "unknown", why: `no board row for #${m.id}, so the commits ahead cannot be read` }
          : Number(m.ahead) >= min
            ? { state: "met", why: `#${m.id} is ${Number(m.ahead)} ahead` }
            : { state: "unmet", why: `#${m.id} is ${Number(m.ahead) || 0} ahead, not ${min}` }),
      );
      return judgeAnswers(check, answers, `every member is at least ${min} commit${min === 1 ? "" : "s"} ahead`);
    }
    case "pr-open": {
      const answers = list.map((m) =>
        judgeEvidence(m, (evidence, id) => {
          if (!evidence.pr) return { state: "unknown", why: `#${id} ${evidence.why || "names no pull request"}, so there is nothing to read` };
          const word = String(evidence.pr.state || "");
          if (PR_OPEN.test(word)) return { state: "met", why: `#${id}'s pull request #${evidence.pr.number} reads OPEN` };
          return { state: "unmet", why: `#${id}'s pull request #${evidence.pr.number} reads ${word || "no state"}, not OPEN` };
        }),
      );
      return judgeAnswers(check, answers, "every member's pull request reads OPEN through the API");
    }
    case "pr-merged": {
      const answers = list.map((m) =>
        judgeEvidence(m, (evidence, id) => {
          if (!evidence.pr) return { state: "unknown", why: `#${id} ${evidence.why || "names no pull request"}, so merging cannot be confirmed` };
          const word = String(evidence.pr.state || "");
          if (!PR_MERGED.test(word)) return { state: "unmet", why: `#${id}'s pull request #${evidence.pr.number} reads ${word || "no state"}, not MERGED` };
          const landed = evidence.landing || null;
          if (!landed || landed.state === "unknown") {
            return { state: "unknown", why: `#${id}'s pull request #${evidence.pr.number} reads MERGED, but its landing cannot be read: ${(landed && landed.why) || "no landing read was made"}` };
          }
          if (landed.state !== "landed") {
            return { state: "unmet", why: `#${id}'s pull request #${evidence.pr.number} reads MERGED, but ${landed.why}` };
          }
          return { state: "met", why: `#${id}'s pull request #${evidence.pr.number} reads MERGED and ${landed.why}` };
        }),
      );
      return judgeAnswers(check, answers, answers.map((x) => x.why).join("; "));
    }
    case "main-moved": {
      const wanted = mainRefOf(gate);
      const answers = list.map((m) =>
        judgeEvidence(m, (evidence, id) => {
          const landed = evidence.landing || null;
          if (!landed || landed.state === "unknown") return { state: "unknown", why: `#${id}'s content on main cannot be read: ${(landed && landed.why) || "no landing read was made"}` };
          const read = String(landed.main || "");
          if (read && read !== wanted) return { state: "unknown", why: `#${id}'s content was read against ${read}, but the gate names ${wanted}, so the two cannot be compared` };
          if (landed.state !== "landed") return { state: "unmet", why: `#${id}'s content is not on ${wanted}: ${landed.why}` };
          return { state: "met", why: `#${id}: ${landed.why}` };
        }),
      );
      return judgeAnswers(check, answers, answers.map((x) => x.why).join("; "));
    }
    case "file-exists": {
      const rel = text(gate.path);
      // NO BOARD ROW IS REQUIRED, and that is the point of this check: `clean` and `commits` read the row because the row
      // IS the fact, but an artefact's fact is the read, and a landed local-only wave whose tree the scan has dropped
      // (its own cleanup) must still close on its landing commit. The row is the tree's display, not this check's
      // evidence; a member with nothing read for the path answers cannot tell below.
      const answers = list.map((m) =>
        abandonedAnswer(m) ||
        judgeEvidence(m, (evidence, id) => {
          // The read the evidence carries is the one made for THIS path on this request. No read is cannot tell,
          // never an absence: the gate must not read unmet because the caller forgot to ask.
          const found = evidence.files && isObject(evidence.files[rel]) ? evidence.files[rel] : null;
          if (!found) return { state: "unknown", why: `no read of ${rel} was made for #${id}, so there is nothing to say it exists` };
          if (found.state === "present") return { state: "met", why: `#${id}'s ${rel}: ${found.why}` };
          if (found.state === "absent") return { state: "unmet", why: `#${id}'s ${rel} is absent: ${found.why}` };
          return { state: "unknown", why: `#${id}'s ${rel} cannot be told: ${found.why}` };
        }),
      );
      return judgeAnswers(check, answers, answers.map((x) => x.why).join("; "));
    }
    case "command":
      // A COMMAND ANSWERS FOR THE WAVE, NOT FOR EACH MEMBER: one run, one verdict, and no member loop. An abandoned
      // member is not counted as a pass here, and its abandonment does not close this gate - the command is the only
      // answer this check has, and a wave that wants an abandonment to close it names a check that reads members.
      return readGateCommand(gate, list, commandOptions);
    default:
      return cannotTell(check, `no evaluator reads "${check}" yet - the name is validated, not run (lib/pipelines.js)`);
  }
}

// ---- the fold -----------------------------------------------------------------------------------------------------
/**
 * A wave's state, DERIVED on every read: no wave record carries one, and storing this answer would be the snapshot
 * the design forbids.
 *
 * The order is the design's, with one clause the reader's acceptance adds: a RUNNING member outranks a met exit
 * gate. A wave must never read done or closed while a member is still running, so `running` and `blocked` are
 * settled first; the design's own table already says blocked means "a member is parked and none is running".
 *
 * THE LANES ADD EXACTLY TWO CLAUSES, both about whether a close can be named: a lane set two of whose lanes hold one
 * tree cannot be isolated, so the wave is blocked on a fact about the record (not on a reader's blindness); and a
 * wave that holds two or more lanes and has met its exit gate still cannot close when a lane cannot be named, so it
 * answers cannot tell. A wave of one implicit lane takes neither clause and folds exactly as it did before lanes.
 */
export function deriveWaveState({ wave, members = [], readGate = readWaveGate, evidenceFor = null, lanes = null, readLane = readWaveLane } = {}) {
  const list = Array.isArray(members) ? members : [];
  if (!list.length) return { state: "empty", why: "no task names this wave" };
  // A RUNNING member holds the wave whatever the gate says, and an abandoned member cannot dodge that: a task that
  // is still running has not stopped, and the reader's acceptance is that a wave never closes under a live run.
  const running = list.filter((m) => m.state === "running");
  if (running.length) return { state: "running", why: `${idsOf(running)} ${running.length === 1 ? "is" : "are"} running` };
  // A parked member blocks UNLESS a person abandoned it for a named reason: that park is over by decision, and the
  // exit gate below is the read that says whether the wave may close.
  const parked = list.filter((m) => m.state === "parked" && !namedAbandon(m));
  if (parked.length) return { state: "blocked", why: `${idsOf(parked)} ${parked.length === 1 ? "is" : "are"} parked` };
  // The lane set is the caller's when it already read one, and derived here otherwise: one fold, one lane set, so a
  // state and the lanes drawn beside it are never two different answers.
  const set = lanes && Array.isArray(lanes.lanes) ? lanes : waveLanes(list, { readLane });
  if (set.refused) return { state: "blocked", why: set.refused.why };
  // A WAVE THAT NAMES NO EXIT GATE CLOSES ON ITS MEMBERSHIP. A gate nobody authored must never be required: when
  // every member is closed - `done`, or `abandoned` for a reason a person wrote - the wave's work is finished, and
  // reading it `ready` forever is what left a finished wave waiting for a press while the next one never came (the
  // reader's own report). A BARE abandonment closes nothing (it is a status word, not a decision). The lane set is read
  // first, deliberately: a wave whose commits cannot be told apart is still the reader's to repair, and closing it here
  // would hide a defect that reopening it would show again.
  if (!wave || !wave.exitGate) {
    const open = list.filter(waveMemberOpen);
    if (!open.length) {
      const closed = list.filter((m) => m.state === "done").length;
      const abandoned = list.length - closed;
      const tail = abandoned ? `, ${abandoned} abandoned for a named reason` : "";
      return {
        state: "done",
        why: `no exit gate is named, and every member is closed: ${closed} done${tail} - the wave closes on its membership`,
      };
    }
  }
  // THE EXIT GATE IS READ ONCE, above the close and above the fall-through, because its answer is the reason a wave
  // stays open when it does not close: the chip, the fold and the sentence a reader acts on are one read, never two.
  const exit = wave && wave.exitGate ? readGate(wave.exitGate, list, evidenceFor) : null;
  if (exit) {
    // A CLOSED EXIT CLOSES THE WAVE even with a member still queued: the design says a wave can exit on a merged PR
    // while one member is queued for a follow-up (docs/reports/waves-of-work.html, the derived state table). What it
    // can never do is close while a member is RUNNING - that clause is settled above, and it is the reader's own
    // acceptance for this slice. An exit closed by a named abandonment says so, and says which member and why.
    if (exit.closed && exit.state === "abandoned") return { state: "abandoned", why: `the exit gate closed as abandoned: ${exit.why}` };
    if (exit.met) {
      // A wave that holds lanes closes by joining them, so a lane it cannot name is a close it cannot make. This is
      // cannot tell, not blocked: nothing on the record says the lane failed, the panel just cannot read what it ran in.
      const blind = set.joinOwed ? set.lanes.filter((lane) => !lane.read || !lane.read.ok) : [];
      if (blind.length) {
        return {
          state: "unknown",
          why: `the exit gate reads met, but ${blind
            .map((lane) => (lane.read && lane.read.why) || `lane ${lane.label} cannot be read`)
            .join("; ")} - a wave that holds lanes joins them in one commit, so it cannot close on a lane set it cannot name`,
        };
      }
      const joined = set.joinOwed ? `; its ${set.count} lanes can each be named, so the close is one join` : "";
      return { state: "done", why: `the exit gate reads met: ${exit.why}${joined}` };
    }
  }
  if (!wave || !wave.entryGate) {
    // A NAMED EXIT GATE THAT DID NOT PASS IS WHY THE WAVE IS OPEN, and the sentence says so (queue row 1701): the old
    // one - "there is no entry gate, so the wave opens by hand" - described a wave with no gate at all and read as
    // though the exit gate did not exist, which is how a wave with five done members and a failing command gate read
    // as a wave waiting for a press. The STATE is unchanged (a wave nobody has closed still opens by hand); only the
    // reason grows the exit answer, which is where a reader sees why a wave is open.
    if (exit && !exit.met) {
      const word = exit.cannotTell ? "cannot be read" : "reads not met";
      return {
        state: "ready",
        why: `its exit gate ${word}: ${exit.why} - the wave stays open until that gate passes, and a person may open it by hand anyway`,
      };
    }
    return { state: "ready", why: "there is no entry gate, so the wave opens by hand" };
  }
  const entry = readGate(wave.entryGate, list, evidenceFor);
  if (entry.met) return { state: "ready", why: `the entry gate reads met: ${entry.why}` };
  if (entry.cannotTell) return { state: "unknown", why: `the entry gate cannot be read: ${entry.why}` };
  return { state: "unentered", why: `the entry gate reads not met: ${entry.why}` };
}

// ---- the auto switch ----------------------------------------------------------------------------------------------
// ONE SWITCH PER WAVE, DEFAULT OFF, EVALUATED ON A READ AND NOWHERE ELSE.
//
// `auto` is authored on the wave record and `pickWave` keeps only a real boolean `true`. When it is ON, this wave
// may open the NEXT wave in the initiative's position order - not a member, not a tree, and never itself. The
// question it answers is narrow: has THIS wave closed on evidence a reader can go and look at? So the read below
// consults the PREVIOUS wave's own exit gate answer, which `waveView` already made against the live evidence for
// this read (lib/wave-evidence.js through `evidenceFor`). There is no second read and no status word: the record's
// `auto` says only "may I", and the gate's met says "may I now".
//
// A CANNOT-TELL GATE BLOCKS. So does a gate that reads not met, an exit closed as abandoned (a decision about the
// work, not a landing), and a wave that still reads running, blocked or unknown: a successor never opens under a wave
// that has not closed, however green its gate is. That last clause is the fold's own - deriveWaveState holds a wave
// open while a member runs - and this read applies it rather than going around it.
//
// A WAVE WITH NO EXIT GATE IS NOT A WAVE THAT CAN NEVER OPEN THE NEXT ONE. It closes on its membership (every member
// done, or abandoned for a named reason - deriveWaveState), and once it reads done its switch opens the next wave
// exactly like a gated close. The gate nobody authored is never required; the membership is the evidence.
//
// WHAT A PERSON IS TOLD. Every record carries `surface`: the one sentence the lane draws when there is something for
// the reader to do and no switch will do it. Auto off under a closed wave says "W1 done, W2 ready - press to open";
// a next wave with no cards says "W2 has no members - file its tasks"; an entry gate that has not opened says so in
// its own words. `surface` is null when there is nothing to press.
//
// WHERE THE READ HAPPENS, EXACTLY: `waveLane` calls `waveAutoOpens` once per initiative, and `waveLane` is what
// GET /api/waves (routes/waves.js) and the board's GET /api/initiatives (routes/initiatives.js) both call. Those are
// the only two callers in the panel. If nobody is looking, NOTHING OPENS: there is no scheduler, no cron and no
// timer here, and this row adds none. The next read is the next evaluation, and its answer is that read's answer - an
// open is a fact about the read, not a row written somewhere that a later read would believe.
//
// NOTHING IS STORED. The answer rides on the wave VIEW as `autoOpen`, and `pickWave` has no field to hold it: a reader
// who writes `openedBy` or `openedAt` into waves.json is not read, exactly like a hand-written `state`.
//
// AN AUTO-OPENED WAVE INHERITS NOTHING. Its own `auto` is whatever its record says - absent is false - so opening
// wave 2 does not open wave 3, and switching wave 1's auto back off shuts wave 2 on the very next read. The record
// `autoOpen` carries is the answer for that read: `open` (did a switch open this wave), `by` ("auto" or "hand"),
// `from` (the wave whose switch was read, null for the first), `switchOn` (was that switch on), `gate` (that wave's
// exit gate answer, the one the lane draws beside it), `start` (the ONE card the open owes: the wave's first queued
// member when it reads ready, null when it holds none or its entry gate has not opened) and `why` (the sentence a
// reader acts on). An open that starts nothing is the defect row 1795 measured, so `start` is what the performer
// reads and `why` says which card it is.
export const WAVE_AUTO_BY = Object.freeze(["auto", "hand"]);

const handOpened = (why, { from = null, switchOn = false, gate = null, surface = null, start = null } = {}) => ({ open: false, by: "hand", from, switchOn, gate, surface, start, why });

/**
 * The record for a wave a switch opened on this read: what opened it, and the ONE card the open owes.
 *
 * `start` is the hand-off. An open that names no card is a label and nothing else - the defect queue row 1795
 * measured: W20 read open while its first card sat queued - so a wave that is `ready` always names its first queued
 * member here, and the performer (lib/waves-driver.js `planWaveStartOpened`) starts exactly that card through the
 * same door a person's press uses. A wave that is not `ready` (its entry gate has not opened) names no card: nothing
 * starts under a shut gate, and the sentence says so.
 *
 * A wave with NO members is still opened, because the switch's own answer is about the sequence and the sentence
 * beside it is the reader's ("W2 has no members - file its tasks"); what it never does is invent a member to start.
 */
function autoOpened({ previous, view, from, exit, surface = null, reason }) {
  const here = waveLabel(view);
  const before = waveLabel(previous);
  const state = String((view && view.state) || "");
  const members = Array.isArray(view && view.members) ? view.members : [];
  if (state === "empty") {
    return {
      open: true,
      by: "auto",
      from,
      switchOn: true,
      gate: exit,
      surface,
      start: null,
      why: `${reason}, so ${here} opened by itself on this read - and it has no members, so nothing can start: file its tasks`,
    };
  }
  const queued = state === "ready" ? members.find((m) => String((m && m.state) || "") === "queued") || null : null;
  const start = queued && Number(queued.id) > 0 ? { taskId: Number(queued.id) } : null;
  const why = start
    ? `${reason}, so ${here} opened by itself on this read and starts #${start.taskId}, its first queued card, through the same door a press uses`
    : state === "ready"
      ? `${reason}, so ${here} opened by itself on this read - and it holds no queued card to start`
      : state === "done" || state === "abandoned"
        ? `${reason}, so ${here} opened by itself on this read - and it already reads ${state}, so there is nothing to start`
        : `${reason}, so ${here} opened by itself on this read - and it reads ${state || "no state"}, so nothing starts under a gate that has not opened: ${(view && view.stateWhy) || "no reason was given"}`;
  return { open: true, by: "auto", from, switchOn: true, gate: exit, surface, start, why };
}

// The lane's name for a wave in a sentence: its position in the sequence, which is what the reader counts by, and the
// id only as a fallback for a view a caller built without one.
const waveLabel = (view) => {
  const position = Number(view && view.position);
  if (Number.isFinite(position) && position > 0) return `W${position}`;
  return String((view && view.id) || "") || "this wave";
};

/**
 * The one sentence a person is owed when a closed wave's successor will not open by itself. Read off the same views
 * the lane draws, so it cannot disagree with the state beside it, and null when there is nothing to press.
 */
function autoSurface(view, previous) {
  if (!previous || previous.state !== "done") return null;
  const before = waveLabel(previous);
  const here = waveLabel(view);
  const state = String((view && view.state) || "");
  if (state === "empty") return `${before} done, ${here} has no members - file its tasks`;
  if (state === "running" || state === "done" || state === "abandoned") return null;
  if (previous.auto === true) return null;
  if (state === "ready") return `${before} done, ${here} ready - press to open`;
  if (state === "unentered") return `${before} done, ${here} waits on its entry gate - ${view.stateWhy || "the entry gate reads not met"}`;
  if (state === "unknown") return `${before} done, ${here}'s entry gate cannot be read - ${view.stateWhy || "no reason was given"}`;
  if (state === "blocked") return `${before} done, ${here} is blocked - ${view.stateWhy || "a member is parked"}`;
  return null;
}

/**
 * Derive, for every wave in position order, whether a switch opened it. Pure: it reads the views a caller already
 * folded (`state`, `stateWhy`, `auto`, `gates.exit`), so the gate answer it judges is the SAME answer drawn on the
 * lane - one live read, never a second opinion.
 *
 * The first wave has no predecessor, so nothing can open it but a person. Every later wave reads the wave before it:
 * switch off means the gate is not consulted at all, and a switch on is answered by that wave's exit gate, which must
 * read met, and by that wave's own state, which must read done. A wave with no exit gate answers that second question
 * with its membership instead - done is done, and the close is what the switch reads.
 *
 * Every record carries `surface` as well: the sentence a reader acts on when nothing will open the next wave, or null.
 */
export function waveAutoOpens(views = []) {
  const list = Array.isArray(views) ? views.filter((view) => view && typeof view === "object") : [];
  return list.map((view, index) => {
    const id = String(view.id || "");
    const previous = index > 0 ? list[index - 1] : null;
    if (!previous) {
      return handOpened(`${id || "the first wave"} is first in this initiative's sequence, and no earlier wave's switch can open it: a person opens it`);
    }
    const from = String(previous.id || "");
    const exit = previous.gates && previous.gates.exit && typeof previous.gates.exit === "object" ? previous.gates.exit : null;
    const surface = autoSurface(view, previous);
    if (previous.auto !== true) {
      // The default, and it is not a lesser case: a wave with no switch never opens the next one, even when its exit
      // gate reads met, and the sentence says so rather than leaving the reader to infer it.
      return handOpened(`${from} has auto off, so it never opens ${id} whatever its exit gate reads: a person opens it`, { from, gate: exit, surface });
    }
    if (!exit || exit.state === "none") {
      // NO GATE NOBODY AUTHORED. The wave closes on its membership, so a done wave is a closed wave and the switch is
      // answered by that close; a wave that has not closed yet still never opens its successor.
      if (previous.state === "done") {
        return autoOpened({
          previous,
          view,
          from,
          exit,
          surface,
          reason: `${from} names no exit gate, and every member is closed, so it reads done on membership`,
        });
      }
      return handOpened(
        `${from} has auto on, but it names no exit gate and still reads ${previous.state || "no state"}: ${id} stays shut - a successor never opens under a wave that has not closed`,
        { from, switchOn: true, gate: exit, surface },
      );
    }
    if (exit.met !== true) {
      const answer = exit.cannotTell
        ? "cannot be read"
        : exit.state === "abandoned"
          ? "closed as abandoned, which is a decision about the work and not a landing"
          : "reads not met";
      // A cannot-tell gate is named as blindness, with the evidence reader's own sentence: "nothing opened" and "the
      // panel could not see" are different facts, and the reader is told which one this was.
      return handOpened(`${from} has auto on, but its exit gate ${answer}: ${id} stays shut - ${exit.why || "no reason was given"}`, { from, switchOn: true, gate: exit, surface });
    }
    if (previous.state !== "done") {
      // A met exit is necessary and not enough. The fold keeps a wave open while a member runs (or a park holds it),
      // and a successor must not overtake a run the previous wave still holds.
      return handOpened(
        `${from} has auto on and its exit gate reads met, but ${from} still reads ${previous.state || "no state"}: ${previous.stateWhy || "no reason was given"} - a successor never opens under a wave that has not closed`,
        { from, switchOn: true, gate: exit, surface },
      );
    }
    return autoOpened({
      previous,
      view,
      from,
      exit,
      surface,
      reason: `${from} has auto on and its exit gate reads met (${exit.why || "no reason was given"})`,
    });
  });
}
