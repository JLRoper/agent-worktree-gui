// THE CLOSED VOCABULARIES: the exit checks a gate may verify, the parameters each one takes, and the placeholders a
// prompt may carry. Pure data - this file reads no file, no git and no UI.
//
// A pipeline in this panel is a TASK's stage sequence: the PDL document in `config.pipelineBundleFile`, carried on a
// queue row as `pipelineRun`. Its stages declare an artifact, and the GATE after a stage names the check that ends it
// (`verified_by`); `lib/waves.js` reads EXIT_CHECKS and EXIT_PARAM_SPEC to offer gate choices, and `renderPrompt` in
// `lib/pipelines.js` fills a stage's prompt from the closed hole list. There is no ladder kind and no per-tree
// pipeline: the tree's rung was removed, so a document is a document and never a rank.

// The whole vocabulary a gate may verify. A `verified_by` outside this list is refused when a document is imported;
// nothing here evaluates one, but the name and its parameters have to be right or the catalogue is a promise the panel
// cannot keep.
export const EXIT_CHECKS = [
  "clean",
  "commits",
  "branch-exists",
  "branch-name",
  "pushed",
  "main-moved",
  "pr-open",
  "pr-head",
  "reviewers-exact",
  "pr-comments",
  "pr-approved",
  "pr-merged",
  "file-exists",
  "command",
];

// What each check's parameters may be, and which are required. `text` is a non-empty string (a `{{placeholder}}` is
// allowed); `regex` must compile; `positiveInteger` is a `min`; `textList` is a non-empty list of names (the
// reviewers); `argv` is one argv list (the command's words, never a shell line).
const P = (type, required = false) => ({ type, required });
export const EXIT_PARAM_SPEC = {
  clean: {},
  commits: { min: P("positiveInteger"), base: P("text") },
  "branch-exists": { branch: P("text", true) },
  "branch-name": { pattern: P("regex", true), branch: P("text") },
  pushed: { remote: P("text"), branch: P("text") },
  "main-moved": { remote: P("text"), main: P("text") },
  "pr-open": {},
  "pr-head": {},
  "reviewers-exact": { who: P("textList", true) },
  "pr-comments": { lastSeen: P("text") },
  "pr-approved": {},
  "pr-merged": {},
  "file-exists": { path: P("text", true) },
  command: { argv: P("argv", true) },
};

// The closed set a prompt may name. A prompt with a silently missing `{{ticket}}` is the brief that produces a branch
// called `_`, so an empty hole refuses to start the stage rather than rendering as nothing.
export const PROMPT_PLACEHOLDERS = ["tree", "branch", "main", "project", "remote", "host", "ticket", "desc", "pr", "sha", "lastSeen"];

// Whitespace inside the braces is the way a person writes a hole (`{{ ticket }}`), so it is part of the expression:
// a scanner that cannot see the padding validates the hole as prose, and `{{ nope }}` is saved. The capture is the
// bare name, with or without padding, so the renderer and its error sentences agree about which hole is on the page.
export const PLACEHOLDER_RE = /\{\{\s*([A-Za-z][A-Za-z0-9]*)\s*\}\}/g;

export const clean = (value) => String(value ?? "").trim();
export const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
