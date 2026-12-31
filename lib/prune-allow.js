// THE ALLOW A WORKER CANNOT SET FOR ITSELF (queue row 1729).
//
// WHAT HAPPENED, because this module exists only for it. Row 1646 was briefed to produce an audit, a dry run and a
// policy for the worktree sweep, and to delete nothing: "NO deletion in this row ... and the reader approves the
// sweep." The tool it landed (`tools/worktree-prune.mjs`, policy `lib/worktree-prune.js`) is dry-run by default and
// prints a reason per tree, so the one thing that was missing was not a default but a GATE ON THE ACT: `--apply` is a
// flag, and a flag is a thing the worker that reads the brief can set for itself. It did, three times, and 114
// directories went with no reader anywhere in the loop.
//
// SO THE ACT IS NOT A FLAG. An apply now needs an ALLOW: a small document in the panel's state directory that names
// the exact paths a dry run showed, says who granted it, and expires. Three rules, and each one is a sentence a
// refusal can print:
//
//   the grantor is the reader   `by: "reader"`. A document whose `by` is an assistant's id is refused BY NAME - not
//                               because an assistant may never run an apply, but because an assistant may never be the
//                               reason one is allowed to run. The panel's own press route (routes/prune-allow.js)
//                               writes `by` and refuses a caller that names an assistant.
//   the paths are named         the grant lists paths. A due path the grant does not name is REFUSED for that path
//                               and left standing; a path the grant names that is not due is reported UNUSED and
//                               never acted on. A grant is not a mode ("sweep everything"); it is the list a person
//                               was shown.
//   it is spent once            an apply that acts writes `usedAt` back into the document, so a grant left on disk
//                               is not a standing permission for the next worker to find. It also expires
//                               (`ALLOW_TTL_MS`), because a list of paths measured an hour ago is not what a person
//                               looked at.
//
// WHAT THIS DOES NOT PROVE, and the report says so in these words rather than implying otherwise: the panel, this
// tool and any worker on this host run as the same OS user, so a worker that deliberately edits the allow document
// can still forge a grant. No file on a shared account can prevent that. What the gate does is make the act require a
// document that (a) says a person granted it, (b) names every path it touches, and (c) is spent and short-lived - so
// the ordinary mistake (a worker flipping its own switch, or reusing last night's sweep) cannot happen, and a
// deliberate forgery leaves a record that says `reader` and can be checked against the panel's own log.
//
// The panel's press is the intended way to mint one: `POST /api/prune/allow` in routes/prune-allow.js, which the
// board's sweep card sends after the reader has read the dry run.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/** The document's own name, beside `tree-names.json` and `jobs.json` in the panel's state directory. */
export const ALLOW_FILE = "prune-allow.json";

/** How long a grant a person made stays usable. A sweep measured now is a sweep pressed now. */
export const ALLOW_TTL_MS = 30 * 60 * 1000;

/** The one grantor an apply accepts. An assistant's id here is a refusal, never a second kind of grant. */
export const ALLOW_GRANTOR = "reader";

/** The shape version, so a future field can be added without an old tool reading a new document as valid. */
export const ALLOW_VERSION = 1;

/** One path, as both sides compare it: lowercased, forward slashes, no trailing slash. Windows paths differ in case
 *  between the panel (which writes them) and git (which answers them), and a grant is not a place to be surprised. */
export function allowKey(value) {
  return String(value ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .toLowerCase();
}

/** Read the document. An absent file is not an error to shout about: it is the ordinary state of a box where nobody
 *  has granted anything, and `allowVerdict` prints that as the reason an apply refuses. */
export function readAllow(file) {
  if (!file) return { ok: false, doc: null, file: null, error: `no allow file: an apply needs a grant naming the paths a dry run showed` };
  if (!existsSync(file)) return { ok: false, doc: null, file, error: `${file} does not exist - nobody has granted this sweep` };
  try {
    const text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
    const doc = JSON.parse(text);
    if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
      return { ok: false, doc: null, file, error: `${file} is not a grant: it must be a JSON object` };
    }
    return { ok: true, doc, file, error: null };
  } catch (error) {
    return { ok: false, doc: null, file, error: `${file} is not readable JSON (${String((error && error.message) || error)})` };
  }
}

/** A date as the document carries it, or null. */
function atOf(value) {
  const at = value ? new Date(value) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
}

/**
 * THE RULE. `due` is the dry run's own tree list (`[{ path }]`, or plain path strings) and `ledgerDue` its ledger
 * keys; the answer is one verdict with a sentence on it plus the two sets the apply reads.
 *
 * `allowed` is a Set of `allowKey` values: the tree paths this grant lets an apply touch. A due path missing from it is
 * not removed, whatever the tool's own reason for calling it due. `allowedKeys` is the same for ledger keys, and a
 * grant that names no keys drops no records: the ledger is 3,080 records in one write, and a grant for one directory
 * must not be able to empty it. `unused` is the grant's paths that are not due now, reported and never acted on - a
 * tree that stopped being due (a run picked it up, a row reopened) between the dry run and the press is not quietly
 * swept because the list was old.
 */
export function allowVerdict({ allow = null, due = [], ledgerDue = [], now = new Date() } = {}) {
  const dueList = (Array.isArray(due) ? due : []).map((entry) => (typeof entry === "string" ? { path: entry } : entry)).filter((entry) => entry && entry.path);
  const dueKeys = new Set(dueList.map((entry) => allowKey(entry.path)));
  const ledgerKeys = (Array.isArray(ledgerDue) ? ledgerDue : []).map((entry) => (typeof entry === "string" ? entry : entry && entry.key)).filter(Boolean).map((key) => String(key));
  if (!allow) {
    return {
      ok: false,
      why: `no allow: an apply acts only on a grant a reader made, naming the paths a dry run showed - nothing was removed and the ledger was not touched`,
      grantor: null,
      at: null,
      expiresAt: null,
      allowed: new Set(),
      allowedKeys: new Set(),
      unused: [],
      refused: dueList.map((entry) => ({ path: entry.path, why: "no allow was supplied for this apply" })),
      refusedKeys: ledgerKeys,
    };
  }
  const doc = allow.doc && typeof allow.doc === "object" ? allow.doc : {};
  const refuse = (why) => ({
    ok: false,
    why,
    grantor: String(doc.by || "") || null,
    at: atOf(doc.at) ? atOf(doc.at).toISOString() : null,
    expiresAt: atOf(doc.expiresAt) ? atOf(doc.expiresAt).toISOString() : null,
    allowed: new Set(),
    allowedKeys: new Set(),
    unused: [],
    refused: dueList.map((entry) => ({ path: entry.path, why })),
    refusedKeys: ledgerKeys,
  });

  const version = Number(doc.version || 0);
  if (version !== ALLOW_VERSION) {
    return refuse(`${allow.file || "the allow"} is version ${doc.version ?? "(absent)"}; this tool reads version ${ALLOW_VERSION} and will not guess at a grant it cannot read`);
  }
  const grantor = String(doc.by || "").trim();
  if (!grantor) return refuse(`${allow.file || "the allow"} names no grantor; an apply needs a grant a reader made`);
  if (grantor !== ALLOW_GRANTOR) {
    return refuse(`${allow.file || "the allow"} was granted by "${grantor}"; only a grant the reader made counts, and an assistant cannot allow its own sweep`);
  }
  const at = atOf(doc.at);
  if (!at) return refuse(`${allow.file || "the allow"} does not say when it was granted; a grant with no clock is not a grant`);
  const expiresAt = atOf(doc.expiresAt);
  if (!expiresAt) return refuse(`${allow.file || "the allow"} does not say when it expires; a list of paths measured once is not a standing permission`);
  if (expiresAt.getTime() <= now.getTime()) {
    return refuse(`the grant expired at ${expiresAt.toISOString()}; a sweep measured then is not a sweep pressed now - run the dry run and ask again`);
  }
  const usedAt = atOf(doc.usedAt);
  if (usedAt) return refuse(`the grant was already spent at ${usedAt.toISOString()}; one grant is one apply`);
  const names = Array.isArray(doc.paths) ? doc.paths : null;
  if (!names || names.length === 0) return refuse(`${allow.file || "the allow"} names no paths; a grant is the list a reader was shown, not a permission to sweep`);

  const named = new Set(names.map((value) => allowKey(value)).filter(Boolean));
  const allowed = new Set();
  const refusedPerPath = [];
  for (const entry of dueList) {
    const key = allowKey(entry.path);
    if (named.has(key)) allowed.add(key);
    else refusedPerPath.push({ path: entry.path, why: `the reader's grant (${at.toISOString()}) does not name this path` });
  }
  // The ledger half is named too. A grant carries `keys` when its dry run printed DROP lines; without them no record is
  // dropped, so a grant for a directory can never be read as "and empty the ledger".
  const namedKeys = new Set((Array.isArray(doc.keys) ? doc.keys : []).map((value) => String(value || "").trim()).filter(Boolean));
  const allowedKeys = new Set(ledgerKeys.filter((key) => namedKeys.has(key)));
  const refusedKeys = ledgerKeys.filter((key) => !namedKeys.has(key));
  const unused = [...named].filter((key) => !dueKeys.has(key));
  const count = (n) => `${n} path${n === 1 ? "" : "s"}`;
  const ok = allowed.size > 0 || allowedKeys.size > 0;
  return {
    ok,
    why: ok
      ? `granted by ${grantor} at ${at.toISOString()}, expires ${expiresAt.toISOString()}: ${count(allowed.size)} of ${count(dueList.length)} due path${dueList.length === 1 ? "" : "s"} named${refusedPerPath.length ? `, ${refusedPerPath.length} refused because the grant does not name ${refusedPerPath.length === 1 ? "it" : "them"}` : ""}${ledgerKeys.length ? `; ${allowedKeys.size} of ${ledgerKeys.length} due ledger record${ledgerKeys.length === 1 ? "" : "s"} named` : ""}${unused.length ? `, ${unused.length} named path${unused.length === 1 ? "" : "s"} not due now (left alone)` : ""}`
      : `the grant names none of the ${count(dueList.length)} path${dueList.length === 1 ? "" : "s"} this dry run calls due${ledgerKeys.length ? ` and none of its ${ledgerKeys.length} due ledger records` : ""}; nothing was removed`,
    grantor,
    at: at.toISOString(),
    expiresAt: expiresAt.toISOString(),
    allowed,
    allowedKeys,
    unused,
    refused: refusedPerPath,
    refusedKeys,
  };
}

/**
 * MINT one, as the panel's press does: the document a reader's grant is written into. Pure - the caller writes it, so
 * the route and a test mint the same bytes.
 */
export function mintAllow({ paths = [], keys = [], by = ALLOW_GRANTOR, now = new Date(), ttlMs = ALLOW_TTL_MS, via = "panel-press", note = null } = {}) {
  const grantor = String(by || "").trim() || ALLOW_GRANTOR;
  if (grantor !== ALLOW_GRANTOR) {
    return { ok: false, doc: null, why: `a grant is the reader's: "${grantor}" cannot mint one` };
  }
  const list = [...new Set((Array.isArray(paths) ? paths : []).map((value) => String(value || "").trim()).filter(Boolean))];
  const keyList = [...new Set((Array.isArray(keys) ? keys : []).map((value) => String(value || "").trim()).filter(Boolean))];
  if (!list.length && !keyList.length) {
    return { ok: false, doc: null, why: "a grant must name at least one path or ledger record - a dry run prints the ones it would reap and drop" };
  }
  const at = new Date(now.getTime());
  const expiresAt = new Date(at.getTime() + Math.max(60_000, Number(ttlMs) || ALLOW_TTL_MS));
  return {
    ok: true,
    doc: {
      version: ALLOW_VERSION,
      by: grantor,
      via: String(via || "panel-press"),
      at: at.toISOString(),
      expiresAt: expiresAt.toISOString(),
      paths: list,
      keys: keyList,
      note: note ? String(note).slice(0, 400) : null,
    },
    why: `granted by ${grantor}: ${list.length} path${list.length === 1 ? "" : "s"}, ${keyList.length} ledger record${keyList.length === 1 ? "" : "s"}, expires ${expiresAt.toISOString()}`,
  };
}

/** Write a minted document where the tool reads it. `.tmp` then rename, so a tool reading mid-write never sees half. */
export function writeAllow(file, doc) {
  const target = path.resolve(file);
  const temp = `${target}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  renameSync(temp, target);
  return { ok: true, file: target };
}

/**
 * SPEND IT. The apply that acted writes the clock and the paths it touched back into the same document, so a grant a
 * reader made once cannot be the grant the next worker finds. A failure to write is reported: an apply that ran and
 * could not mark its own grant spent is a fact the caller prints, not one it hides.
 */
export function spendAllow({ file, doc, now = new Date(), paths = [] } = {}) {
  if (!file || !doc) return { ok: false, error: "no grant to spend" };
  const next = {
    ...doc,
    usedAt: new Date(now.getTime()).toISOString(),
    usedPaths: [...new Set((Array.isArray(paths) ? paths : []).map((value) => String(value || "").trim()).filter(Boolean))],
  };
  try {
    writeAllow(file, next);
    return { ok: true, file: path.resolve(file), usedAt: next.usedAt, usedPaths: next.usedPaths };
  } catch (error) {
    return { ok: false, error: `${file} could not be marked spent (${String((error && error.message) || error)})` };
  }
}

/** The line the dry run prints about the grant, so a reader sees the state of the gate before pressing anything. */
export function allowLine(verdict = null, file = null) {
  if (!verdict) return `allow: none - an apply needs a grant the reader made; run the dry run, then ask (the panel's press writes ${file || ALLOW_FILE})`;
  if (!verdict.ok) return `allow: REFUSED - ${verdict.why}`;
  return `allow: ${file || ALLOW_FILE} - ${verdict.why}`;
}
