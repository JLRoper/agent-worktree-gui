// The pre-written prompts an initiative card's head offers: ONE served data file and ONE read of it.
//
//   GET /api/initiative-prompts      the prompts in docs/initiative-prompts.json, and what is wrong with any of them
//
// WHY A ROUTE OVER A FILE THE PAGE COULD FETCH. docs/ is served as its own root (lib/http/static.js), so the page
// could read /docs/initiative-prompts.json directly, and this door exists for the half a static read cannot do: the
// SHAPE. A prompt is a sentence that goes straight into an assistant's composer, so a template with an unknown
// placeholder, a token with no value or a duplicate id is a message that would reach an agent half-written. The route
// is the one place that checks the file, so a prompt is still edited without a rebuild AND a typo is reported in the
// popup with its reason instead of being sent.
//
// THE READ IS PER REQUEST, never memoised. The reader edits the file while the panel runs; a cached copy would make
// the edit wait for a restart, which is the one thing this door exists to avoid.
//
// WHAT AN ANSWER CARRIES: {ok, file, at, mtime, about, count, placeholders, prompts, problems, error}. Every entry the
// file declares is in `prompts`, each with its own `ok` and `problems`, because the popup DRAWS a broken entry with
// its refusal rather than dropping it: a list that quietly loses a prompt reads as a shorter list, not as a mistake.
// `ok` is false only when the file itself could not be read or parsed, and `error` then says which.
//
// THE PLACEHOLDERS ARE EXACTLY FIVE and this module owns the list: {initiative} (the card's title), {initiativeId},
// {waves} (its wave count), {openCards} (how many of its cards are still open) and {stamp} (the moment the prompt is
// pressed, ISO 8601 UTC). The client's fill enforces the same three rules - unknown token, token with no value, no
// token at all - over the same names, and the test beside this route holds the two to one list.
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The one path this prefix answers, and the row the mount table in server.js matches on. */
export const PROMPTS_PATH = "/api/initiative-prompts";
/** The file, relative to the repo root, that the reader edits. */
export const PROMPTS_REL = "docs/initiative-prompts.json";
/** Exactly the names a template may use. Nothing else is fillable. */
export const PROMPT_PLACEHOLDERS = ["initiative", "initiativeId", "waves", "openCards", "stamp"];
/** The four fields an entry must carry. */
export const PROMPT_FIELDS = ["id", "label", "group", "template"];

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** This checkout's own copy: the panel serves the tree it was started from, and so does this route. */
export const PROMPTS_FILE = path.join(HERE, "..", "docs", "initiative-prompts.json");

const text = (v) => String(v == null ? "" : v).trim();
const TOKEN = /\{([^{}]*)\}/g;

/**
 * Every {token} a template carries, in order, and whether an unmatched brace was left behind. `unclosed` is a brace
 * outside a well-formed token, which is the shape a half-typed placeholder takes.
 */
export function templateTokens(template) {
  const raw = typeof template === "string" ? template : "";
  const tokens = [];
  TOKEN.lastIndex = 0;
  let m;
  while ((m = TOKEN.exec(raw))) tokens.push(text(m[1]));
  return { tokens, unclosed: raw.replace(TOKEN, "").includes("{") || raw.replace(TOKEN, "").includes("}") };
}

/**
 * Why one entry could not be filled, in the order a reader would fix it. An empty list means the entry is sound.
 * This is the SERVER's reading of the file: the client re-checks at fill time, because the gate that matters is the
 * one between a press and a composer.
 */
export function promptProblems(raw) {
  const out = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ["the entry is not an object"];
  for (const field of PROMPT_FIELDS) {
    if (!text(raw[field])) out.push(`no ${field}`);
  }
  const template = typeof raw.template === "string" ? raw.template : "";
  if (template.trim()) {
    const { tokens, unclosed } = templateTokens(template);
    for (const name of tokens) {
      if (!PROMPT_PLACEHOLDERS.includes(name)) {
        out.push(`names {${name}}, which is not a placeholder this panel fills (${PROMPT_PLACEHOLDERS.map((p) => `{${p}}`).join(", ")})`);
      }
    }
    if (unclosed) out.push("carries a brace that does not close a placeholder");
    if (!tokens.length) out.push("carries no placeholder, so the message could name no initiative");
  }
  return out;
}

/**
 * The whole answer for one file: the entries as the popup draws them, and every problem found. Never throws - a file
 * that cannot be read is an answer with `ok: false` and its reason, because the popup has to say something.
 */
export function readPromptsDoc(file = PROMPTS_FILE) {
  const at = new Date().toISOString();
  let mtime = null;
  try {
    mtime = new Date(statSync(file).mtimeMs).toISOString();
  } catch {
    mtime = null;
  }
  const base = { file, at, mtime, about: "", count: 0, placeholders: [...PROMPT_PLACEHOLDERS], prompts: [], problems: [], error: null };
  let raw = "";
  try {
    raw = readFileSync(file, "utf8");
  } catch (e) {
    const why = String((e && e.message) || e);
    return { ...base, ok: false, problems: [`${PROMPTS_REL} could not be read: ${why}`], error: `${PROMPTS_REL} could not be read: ${why}` };
  }
  let doc = null;
  try {
    doc = JSON.parse(raw);
  } catch (e) {
    const why = String((e && e.message) || e);
    return { ...base, ok: false, problems: [`${PROMPTS_REL} is not JSON: ${why}`], error: `${PROMPTS_REL} is not JSON: ${why}` };
  }
  // The file's own shape is {version, about, placeholders, prompts}; a bare array is accepted as the list alone, so a
  // hand-trimmed copy still serves rather than answering zero prompts with no reason.
  const list = Array.isArray(doc) ? doc : Array.isArray(doc?.prompts) ? doc.prompts : null;
  if (!list) {
    const why = `${PROMPTS_REL} carries no prompts array`;
    return { ...base, ok: false, problems: [why], error: why };
  }
  const prompts = [];
  const problems = [];
  // A duplicated id breaks BOTH copies, so both are flagged: a press names an id, and a reader who edited the second
  // entry cannot tell which one a press would send.
  const ids = list.map((entry) => text(entry?.id));
  const twice = new Set(ids.filter((id, i) => id && ids.indexOf(id) !== i));
  for (const entry of list) {
    const id = text(entry?.id);
    const own = promptProblems(entry);
    if (id && twice.has(id)) own.push(`the id "${id}" is used twice - a press names one entry, so two cannot share it`);
    if (own.length) problems.push(`${id || "(no id)"}: ${own.join("; ")}`);
    prompts.push({
      id,
      label: text(entry?.label),
      group: text(entry?.group),
      template: typeof entry?.template === "string" ? entry.template : "",
      ok: own.length === 0,
      problems: own,
    });
  }
  if (!prompts.length) problems.push(`${PROMPTS_REL} carries no prompts at all`);
  return {
    ...base,
    ok: true,
    about: text(doc?.about),
    count: prompts.length,
    prompts,
    problems,
    error: null,
  };
}

/**
 * The route. `file` is a seam for the test that points it at a broken copy; the panel always reads this checkout's
 * own docs/initiative-prompts.json.
 */
export function createInitiativePromptsRoutes({ file = PROMPTS_FILE, sendJson } = {}) {
  if (typeof sendJson !== "function") throw new Error("createInitiativePromptsRoutes needs sendJson from the server's transport");
  return async function initiativePromptsRoutes(req, res, route) {
    if (route !== PROMPTS_PATH) return false;
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(res, 405, { ok: false, error: "only GET reads the prompts; the file is edited on disk, not over this route" });
      return true;
    }
    sendJson(res, 200, readPromptsDoc(file));
    return true;
  };
}
