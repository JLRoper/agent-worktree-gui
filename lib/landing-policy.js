// A project's LANDING POLICY: what the prompt composer tells a turnover container to do with its pull request.
//
// Reader decision 2026-11-30 (row 785): a row is not done until its feature is on origin/main, so the landing
// paragraph can no longer say "how the turnover tree itself lands is the project's own rule" and leave a worker to
// invent it. Every project resolves to ONE of three modes:
//
//   pr-only      open the pull request and stop; the row then parks on the reviewer with the PR and head sha
//                (hold null, reason `WAITING ON THE REVIEWER: <PR> at <sha>`). THE SHIPPED DEFAULT: absence is
//                never permission to merge somebody else's review.
//   self-merge   open the pull request and land it with the repository's own `npm run land:pr` script where its
//                package.json has one, else by the authenticated REST merge as the signed-in user; either way, read
//                back MERGED, and prove the touched files on origin/main. This is for a repository the reader owns
//                end to end.
//   sefl-promote open the pull request and stop; a reviewer merges it to master; a manager promotes the green
//                Jenkins Promote Que job for this branch, carried by a CM; no agent merges to master and no agent
//                promotes. This is a SEFL repository, where neither the merge nor the promote is an agent's to make,
//                so the row parks on the promote instead of on the reviewer.
//
// THE SELF-MERGE SENTENCE NAMES BOTH MECHANISMS, NOT ONE. It used to say "land it with `npm run land:pr`" outright,
// and two workers stopped on it in a repository with no root package.json and no land tool: the one command the mode
// named could not run (ai-development-factory rows 1169 and 1171). The composer is handed a MODE and nothing else - it
// does not probe a project for a script at compose time, because the paragraph is composed for projects whose files
// are not on the composing host, and a probe would make one config read two ways depending on where it was rendered.
// So the sentence names the script WITH the condition that picks it (its package.json has one) and the mechanism that
// needs no local script at all (the authenticated REST merge as the signed-in user), and the read-back and the proof
// bind both.
//
// WHERE THE VALUE COMES FROM, most specific first - the same walk lib/push-permissions.js uses for its two push
// controls, so the two project policies read as one family:
//
//   * the project's own `landing` on config.json's `projects[]` row (a mode string, or `{ mode }`);
//   * the defaults for the remote REPOSITORY the project pushes to (`landingPermissions.repos[<key>]`), the same
//     repo keys the push controls use (lib/push-permissions.js `repoKeyForProject`);
//   * the shipped default, `pr-only`.
//
// The shipped REPO table gives github/JLRoper `self-merge` - that host is this box's own account, so a PR there is
// the reader's own to land - and both git.sefl.com sections `pr-only`, because a SEFL reviewer decides when their
// master moves. A repo key neither table names answers the shipped default. NO PROJECT SHIPS `sefl-promote`: the table
// is left exactly as it was, so git.sefl.com/IT and /SA still resolve pr-only, and a project is moved onto the promote
// mode by its own row when the reader names it.
//
// THE CHIP AND THE PARAGRAPH READ THE SAME ANSWER. lib/projects.js normalises the project's own block and stamps
// the resolved mode on the record (`landing`, `landingMode`, `landingSource`), which is what the head line's chip
// draws; lib/jobs.js resolves the same way from the config row before it renders the LANDING paragraph, so a
// project cannot be told one thing and show another.
import { repoKeyForProject, repoLabel } from "./push-permissions.js";

/** The three modes, in the order the page and the bar offer them. */
export const LANDING_MODES = ["pr-only", "self-merge", "sefl-promote"];

/** The shipped default. A project that never said otherwise parks on the reviewer. */
export const DEFAULT_LANDING_MODE = "pr-only";

/** What each mode does, in the one place the composer, the route and the page read it from. */
export const LANDING_MODE_INFO = {
  "pr-only": {
    label: "PR only - open it and stop",
    short: "pr-only",
    sentence:
      "open the pull request and stop; the row then parks on the reviewer with the PR and head sha (hold null, reason `WAITING ON THE REVIEWER: <PR> at <sha>`)",
    note: "the row stays open until the PR reads MERGED",
  },
  "self-merge": {
    label: "self-merge - land it yourself",
    short: "self-merge",
    sentence:
      "open the pull request and land it with the repository's own `npm run land:pr` script where its package.json has one, else by the authenticated REST merge as the signed-in user; either way, read back MERGED, and prove the touched files on origin/main",
    note: "a row closes only when the PR reads MERGED and origin/main carries the tree",
  },
  "sefl-promote": {
    label: "SEFL - Promote Que",
    short: "sefl-promote",
    sentence:
      "open the pull request and stop; a reviewer merges it to master; a manager promotes the green Jenkins Promote Que job for this branch, carried by a CM; no agent merges to master and no agent promotes",
    note: "the row parks on WAITING ON THE PROMOTE, CM and Promote Que job named",
  },
};

/** The shipped answer per remote repository, keyed exactly as lib/push-permissions.js keys its sections. */
export const LANDING_REPO_DEFAULTS = {
  "github/JLRoper": "self-merge",
  "git.sefl.com/IT": "pr-only",
  "git.sefl.com/SA": "pr-only",
};

/** One mode from a stored value (a string, or `{ mode }`), or null when the record states none. */
export function landingModeOrNull(value) {
  // An ARRAY is not a mode even when it holds one: `String(["self-merge"])` would read as the word, and a junk record
  // must read as "not recorded" rather than as a value somebody meant.
  if (Array.isArray(value)) return null;
  const raw = value && typeof value === "object" ? value.mode : value;
  if (raw !== null && typeof raw === "object") return null;
  const mode = String(raw ?? "").trim().toLowerCase();
  return LANDING_MODES.includes(mode) ? mode : null;
}

/**
 * The project's own block, normalised: `{ mode }` when it states one, null when it does not. Junk (an array, a
 * number, an unknown word) reads as not recorded rather than as an error, because discovery has to boot a
 * hand-edited config.json.
 */
export function landingFrom(project) {
  const mode = landingModeOrNull(project?.landing);
  return mode ? { mode } : null;
}

/**
 * The repo section's own answer, or null. A config value wins over the shipped table: the table is what a fresh
 * install means, not a ceiling on what the reader may set.
 */
export function landingRepoRecord(gate, repo) {
  const key = String(repo ?? "").trim();
  if (!key) return null;
  const rec = gate?.landingPermissions?.repos?.[key];
  const mode = landingModeOrNull(rec);
  if (mode) return { mode, shipped: false };
  const shipped = landingModeOrNull(LANDING_REPO_DEFAULTS[key]);
  return shipped ? { mode: shipped, shipped: true } : null;
}

/**
 * The walk: the project's own value, then the remote repository's, then the shipped default. `source` names the
 * answer that decided, so the chip can say where it came from instead of printing a bare word.
 */
export function resolveLanding({ project = {}, gate = {} } = {}) {
  const repo = repoKeyForProject(project);
  const repoRecord = landingRepoRecord(gate, repo);
  const projectMode = landingModeOrNull(project?.landing);
  if (projectMode) {
    return { repo, repoLabel: repoLabel(repo), mode: projectMode, source: "project", projectMode, repoMode: repoRecord?.mode || null, repoDefault: repoRecord?.shipped === true, defaultMode: DEFAULT_LANDING_MODE };
  }
  if (repoRecord) {
    return { repo, repoLabel: repoLabel(repo), mode: repoRecord.mode, source: "repo", projectMode: null, repoMode: repoRecord.mode, repoDefault: repoRecord.shipped === true, defaultMode: DEFAULT_LANDING_MODE };
  }
  return { repo, repoLabel: repoLabel(repo), mode: DEFAULT_LANDING_MODE, source: "default", projectMode: null, repoMode: null, repoDefault: false, defaultMode: DEFAULT_LANDING_MODE };
}

/** The chip's two words, from a mode (a record's `landingMode` or a resolver answer's `mode`). */
export function landingChipLabel(mode) {
  return `landing: ${LANDING_MODE_INFO[landingModeOrNull(mode) || DEFAULT_LANDING_MODE].short}`;
}

/** Where the answer came from, in the reader's words: the project row, its repository, or the shipped default. */
export function landingSourceSentence({ source, repo, repoDefault } = {}) {
  const where = String(repo ?? "").trim();
  if (String(source) === "project") return "set on the project's own row";
  if (String(source) === "repo" && repoDefault === true) return `the shipped default for ${where || "this repository"}`;
  if (String(source) === "repo") return `set for ${where || "this repository"} in the panel settings`;
  return "the panel's shipped default (no project or repository value)";
}

/**
 * The chip's tooltip: the mode in force, where it came from, and the half of the row's done-rule it decides.
 * It reads the record lib/projects.js stamped (`landingMode`, `landingSource`, `landingRepo`, `landingRepoDefault`),
 * so the page needs no copy of the resolver. "nothing here is ever run" is the same promise the gate chip makes:
 * this record is what a worker is briefed with.
 */
export function landingChipTitle(project) {
  const mode = landingModeOrNull(project?.landingMode) || DEFAULT_LANDING_MODE;
  const info = LANDING_MODE_INFO[mode];
  const name = String(project?.name ?? "").trim() || "this project";
  const source = landingSourceSentence({ source: project?.landingSource, repo: project?.landingRepo, repoDefault: project?.landingRepoDefault === true });
  return `${name} lands its turnover containers by ${info.short} - ${source}. In force: ${info.sentence} - ${info.note}. Click to change it; nothing here is ever run.`;
}

/** The config row a save writes: every field kept, the `landing` key set to the block, or removed for a clear. */
export function projectLandingRow(existing, name, value) {
  const row = { ...(existing && typeof existing === "object" ? existing : {}) };
  if (!row.name) row.name = String(name ?? "").trim();
  const mode = landingModeOrNull(value);
  if (mode) row.landing = { mode };
  else delete row.landing;
  return row;
}

/**
 * The save's strict half. `""`/null is a real answer - clear the project's own value and let the repository
 * default decide - while a word nobody knows is refused with the list, because a typo must not silently become
 * the shipped default on a record that looks saved.
 */
export function validateLanding(value) {
  if (Array.isArray(value)) return { error: `landing.mode must be one of ${LANDING_MODES.join(", ")}` };
  const raw = value && typeof value === "object" ? value.mode : value;
  if (raw === undefined || raw === null || String(raw).trim() === "") return { mode: null };
  const mode = landingModeOrNull(raw);
  if (!mode) return { error: `landing.mode must be one of ${LANDING_MODES.join(", ")}` };
  return { mode };
}
