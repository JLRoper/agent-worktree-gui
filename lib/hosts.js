// Where a project's branches and pull requests actually live.
//
// The board used to know exactly one host. `https://github.com/<prRepo>/pull/<n>` was written out in server.js and
// `<repo>/tree/<branch>` in lib/project.js, and a project whose remote was not github.com got no link at all — which
// is why every SEFL Bitbucket repo on this board showed a PR number it could not open. That is a fact about a
// repository, not a fact about this code, so it now lives in a file the reader edits: hosts.json, in the panel's state folder
// (lib/paths.js puts it at <dataDir>/state/hosts.json, never inside the checkout).
//
// Three rules decide the shape of this module:
//
//   1. A host record is DATA, and every link is a TEMPLATE over the tokens `{base} {owner} {repo} {projectKey}
//      {projectKeyLower} {repoSlug} {branch} {sha} {pr} {main}`. A host nobody has seen yet (a GitLab, a Gitea, a
//      second Bitbucket) is mapped by adding a record, never by a patch: nothing in this file names github or
//      bitbucket except the seed file itself, and even that is read from disk. The folder card's CLONE route is the
//      same idea in a second template (`clone.ssh`), because an ssh clone URL is not an http link and must not be
//      forced through `{base}`.
//   2. An unmapped project gets NO link, and a sentence saying why. A guessed URL that 404s is worse than plain
//      text: it costs the reader a click to learn the panel was wrong. Nothing here derives a URL from a host
//      record it cannot resolve, and nothing falls back to github.com.
//   3. The landing doctrine is data too, and it is the host's, not the project's: what merging means on
//      git.sefl.com (a pull request into master for `code_review_java`, merged by a human) is not what it means on
//      GitHub. lib/merge-prompt.js injects it into the prompt a landing agent runs on.
//
// The file lives in the panel's own state folder, and NOT in projects.json, which the discovery sweep rewrites every
// pass. `hosts.seed.json` (committed) supplies the defaults — the two hosts this board actually has and the repos it
// monitors — and hosts.json overrides them per host id and per project,
// so a new seed record reaches an existing install without the reader merging anything by hand.
import { readFileSync, writeFileSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";

// The whole vocabulary a template may use. A template naming anything else is refused, at load time and at
// render time, instead of producing a URL with `{branch}` still in it. `{projectKeyLower}` is the same coordinate in
// the case a Bitbucket Server ssh path wants it: the board's ruling is `IT`, the clone route on that host is `/it/`.
export const HOST_TOKENS = ["base", "owner", "repo", "projectKey", "projectKeyLower", "repoSlug", "branch", "sha", "pr", "main"];

export const HOST_KINDS = ["github", "bitbucket-server"];

// Only a fallback for a caller that names no file: the server always passes `config.hostsFile` (lib/paths.js), which
// is inside the panel's state folder and not relative to wherever the process happens to be standing.
export const DEFAULT_HOSTS_FILE = "logs/hosts.json";
export const DEFAULT_SEED_FILE = "hosts.seed.json";

// The link kinds the board and the prompt know how to ask for. A host may carry any subset; `branch` and `pull`
// are the two the cells need, and a record missing either is invalid (see validateHost).
export const LINK_KINDS = ["repo", "branch", "pull", "commit", "newPull"];

// A caller may hand over the Hosts object (server.js and lib/scheduler.js do) or a plain loaded document (a test
// does). One helper, so neither has to know about the other — and so a caller cannot pass the OBJECT where a
// DOCUMENT is expected and silently get "no host mapping" back for a project that is mapped.
export function docOf(hosts) {
  return hosts && typeof hosts.doc === "function" ? hosts.doc() : hosts;
}


const TOKEN_RE = /\{([A-Za-z][A-Za-z0-9]*)\}/g;

function clean(value) {
  return String(value ?? "").trim();
}

function trimBase(value) {
  return clean(value).replace(/\/+$/, "");
}

// A record is only usable if every one of these holds. The errors are sentences the reader can act on, because the
// one place this is reported is a log line and the Settings-style summary, never a stack trace.
export function validateHostRecord(id, rec) {
  const errors = [];
  const name = clean(id);
  if (!name) errors.push("a host record needs an id");
  if (!rec || typeof rec !== "object") return [`host "${name}": not an object`];
  if (!HOST_KINDS.includes(clean(rec.kind))) {
    errors.push(`host "${name}": kind must be one of ${HOST_KINDS.join(", ")} (got ${JSON.stringify(rec.kind)})`);
  }
  const base = trimBase(rec.base);
  if (!/^https?:\/\/[^/\s]+/i.test(base)) errors.push(`host "${name}": base must be an http(s) URL (got ${JSON.stringify(rec.base)})`);
  if (rec.coordinates != null && typeof rec.coordinates !== "object") errors.push(`host "${name}": coordinates must be an object`);
  if (rec.links == null || typeof rec.links !== "object") {
    errors.push(`host "${name}": links is missing`);
  } else {
    for (const kind of LINK_KINDS) {
      const tpl = rec.links[kind];
      if (tpl == null) continue;
      if (typeof tpl !== "string" || !tpl.trim()) {
        errors.push(`host "${name}": links.${kind} must be a non-empty template`);
        continue;
      }
      for (const token of templateTokens(tpl)) {
        if (!HOST_TOKENS.includes(token)) errors.push(`host "${name}": links.${kind} uses unknown token {${token}}`);
      }
      if (!tpl.includes("{base}")) errors.push(`host "${name}": links.${kind} does not start from {base}`);
    }
    for (const kind of ["branch", "pull"]) {
      if (!rec.links[kind]) errors.push(`host "${name}": links.${kind} is required (the board's branch and PR cells read it)`);
    }
  }
  if (rec.api == null || typeof rec.api !== "object") {
    errors.push(`host "${name}": api is missing (listOpenPrs + tokenEnv are what a PR list needs)`);
  } else {
    if (!clean(rec.api.listOpenPrs)) errors.push(`host "${name}": api.listOpenPrs is required`);
    else {
      for (const token of templateTokens(rec.api.listOpenPrs)) {
        if (!HOST_TOKENS.includes(token)) errors.push(`host "${name}": api.listOpenPrs uses unknown token {${token}}`);
      }
    }
    if (rec.api.listPullRequests != null) {
      for (const token of templateTokens(rec.api.listPullRequests)) {
        if (!HOST_TOKENS.includes(token)) errors.push(`host "${name}": api.listPullRequests uses unknown token {${token}}`);
      }
    }
    if (!clean(rec.api.tokenEnv)) errors.push(`host "${name}": api.tokenEnv is required (the env var holding the token)`);
    if (rec.api.transport != null && !["rest", "gh"].includes(clean(rec.api.transport))) {
      errors.push(`host "${name}": api.transport must be "rest" or "gh" (got ${JSON.stringify(rec.api.transport)})`);
    }
  }
  // HOW FAST THIS HOST MAY BE DIALLED (queue row 1081), in ms between two new SSH connections. Optional, and 0 is a
  // real answer - it turns the gate off for this host - so only a value that is not a non-negative number is refused.
  if (rec.dialIntervalMs != null) {
    const ms = Number(rec.dialIntervalMs);
    if (!Number.isFinite(ms) || ms < 0) {
      errors.push(`host "${name}": dialIntervalMs must be a number of ms, 0 or more (got ${JSON.stringify(rec.dialIntervalMs)})`);
    }
  }
  // A CLONE template is optional, and the only template that is NOT a `links` kind: a clone route is ssh, not an
  // http page, so it must not be forced to start from `{base}`. It must still address ONE repository, or every clone
  // from that host would fetch the same repo; a record without one is a host the clone row refuses by name.
  if (rec.clone != null) {
    if (typeof rec.clone !== "object") errors.push(`host "${name}": clone must be an object with an ssh template`);
    else {
      const tpl = rec.clone.ssh;
      if (typeof tpl !== "string" || !tpl.trim()) errors.push(`host "${name}": clone.ssh must be a non-empty template`);
      else {
        for (const token of templateTokens(tpl)) {
          if (!HOST_TOKENS.includes(token)) errors.push(`host "${name}": clone.ssh uses unknown token {${token}}`);
        }
        if (!templateTokens(tpl).some((t) => t === "repo" || t === "repoSlug")) {
          errors.push(`host "${name}": clone.ssh must name {repo} or {repoSlug} (a clone route addresses one repository)`);
        }
      }
    }
  }
  if (!clean(rec.landing)) errors.push(`host "${name}": landing is required (the prose a landing agent is given)`);
  return errors;
}

export function templateTokens(template) {
  const out = [];
  for (const m of String(template || "").matchAll(TOKEN_RE)) out.push(m[1]);
  return out;
}

// The values a template sees. Coordinates are the only per-project part; `main` is the project's base branch and
// the rest come from the row being linked.
function valuesFor(mapping, extra = {}) {
  const c = mapping.coordinates || {};
  return {
    base: trimBase(mapping.base),
    owner: clean(c.owner),
    repo: clean(c.repo),
    projectKey: clean(c.projectKey),
    // Bitbucket Server's clone path is the project key in lower case (`ssh://git@host:7999/it/Menu.git`) while every
    // page and API link on the same host uses the key as the board records it (`IT`). Both spellings are tokens, so
    // a record can say which one its template wants instead of a renderer knowing about one host's URL scheme.
    projectKeyLower: clean(c.projectKey).toLowerCase(),
    repoSlug: clean(c.repoSlug),
    branch: clean(extra.branch),
    sha: clean(extra.sha),
    pr: extra.pr == null ? "" : clean(extra.pr),
    main: clean(extra.main),
  };
}

// A token is encoded by WHERE it sits, not by what it holds, because the two contexts want different answers for
// the same branch name: a GitHub `tree/feature/foo` needs the slash left alone (one path segment per branch
// segment, which is the shape GitHub documents), while Bitbucket's `browse?at=refs/heads/feature/foo` wants the
// whole ref as one query value (`refs%2Fheads%2Ffeature%2Ffoo`). `base` is a URL and is never encoded — encoding it
// per segment would turn `https://git.sefl.com` into `https%3A//git.sefl.com`.
export function renderTemplate(template, values = {}) {
  const tpl = String(template || "");
  if (!tpl.trim()) throw new Error("empty template");
  const queryAt = tpl.indexOf("?");
  return tpl.replace(TOKEN_RE, (whole, key, offset) => {
    if (!HOST_TOKENS.includes(key)) throw new Error(`unknown token ${whole}`);
    const raw = values[key];
    if (raw == null || String(raw) === "") throw new Error(`no value for ${whole}`);
    const text = String(raw);
    if (key === "base") return text;
    if (queryAt >= 0 && offset > queryAt) return encodeURIComponent(text);
    return text.split("/").map(encodeURIComponent).join("/");
  });
}

// Prose keeps its tokens but is not URL-encoded: a doctrine says `refs/heads/{branch}` and a reader has to read it.
// Unknown tokens are left alone here — the prose belongs to the reader, and a `{thing}` in their own sentence is
// their business, unlike a link, where it would be a broken URL.
export function renderProse(text, values = {}) {
  return String(text || "").replace(TOKEN_RE, (whole, key) => {
    if (!HOST_TOKENS.includes(key)) return whole;
    const raw = values[key];
    return raw == null || String(raw) === "" ? whole : String(raw);
  });
}

// Which host a project belongs to, and with which coordinates.
//
// Precedence, most specific last: the host record's own coordinates are the defaults (github's `JLRoper`,
// Bitbucket's `IT`), a project may carry its own on the record the discovery sweep keeps, and hosts.json's
// `projects.<name>.coordinates` wins over both — that file is the reader's ruling and the only one of the three the
// scan never rewrites. That is how one repo in `IT` and another in `SA` are told apart without a second host.
//
// A project NEITHER file names is read from its own remote (remoteMapping): an agent's fresh clone is discovered
// with a `remoteUrl` on the pass that finds it and appears in no hosts file at all, and its header must say where
// its links go without waiting for the reader to press the chip. An entry in either file wins over the derivation,
// because a written mapping is a ruling and the remote is only evidence; an ambiguous or unmatched remote keeps the
// sentence below rather than becoming a guess.
export function resolveMapping(doc, project = {}) {
  const name = clean(project.name);
  const entry = (doc?.projects || {})[name] || {};
  const hostId = clean(entry.host || project.host);
  if (!hostId) {
    const derived = remoteMapping(doc, project);
    if (derived) return derived;
    return { id: null, why: `${name || "this project"} has no host mapping — add projects.${name || "<name>"}.host in hosts.json (in the panel's state folder; Settings > Data names it) (the board will not guess a link)` };
  }
  const host = (doc?.hosts || {})[hostId];
  if (!host) return { id: hostId, why: `host "${hostId}" is not defined in hosts.json (in the panel's state folder; Settings > Data names it) (or it was refused: ${(doc?.warnings || []).find((w) => w.startsWith(`host "${hostId}"`)) || "no record with that id"})` };
  const coordinates = { ...(host.coordinates || {}), ...(project.coordinates || {}), ...(entry.coordinates || {}) };
  return { id: hostId, kind: clean(host.kind), base: trimBase(host.base), coordinates, links: host.links || {}, api: host.api || {}, landing: clean(host.landing) };
}

// One link of one kind, or null and the sentence explaining what is missing. Every caller gets the same words, so
// the branch cell, the PR cell, the detail strip and the tests cannot disagree about why a cell is plain text.
export function linkFor(doc, project, kind, extra = {}) {
  const mapping = resolveMapping(doc, project);
  if (!mapping.id) return { url: null, why: mapping.why, mapping };
  if (mapping.why) return { url: null, why: mapping.why, mapping };
  const template = mapping.links?.[kind];
  if (!template) return { url: null, why: `host "${mapping.id}" has no links.${kind} template`, mapping };
  try {
    const values = valuesFor(mapping, { main: project.mainBranch, ...extra });
    return { url: renderTemplate(template, values), why: "", mapping };
  } catch (e) {
    return { url: null, why: `host "${mapping.id}" cannot build links.${kind} for ${clean(project.name)}: ${String((e && e.message) || e)}`, mapping };
  }
}

// What a PR list would call. A host may name both the open-PR endpoint (the one the reader is handed) and the
// all-states one (which is what the board needs to know a branch's PR was merged); `listPullRequests` wins when it
// exists. `transport` says how the panel reads it: `gh` for a GitHub checkout with the CLI, `rest` for a JSON API
// reached with a bearer token from `tokenEnv`.
export function prListing(doc, project) {
  const mapping = resolveMapping(doc, project);
  if (!mapping.id) return { url: null, why: mapping.why, mapping };
  const api = mapping.api || {};
  const template = clean(api.listPullRequests) || clean(api.listOpenPrs);
  if (!template) return { url: null, why: `host "${mapping.id}" has no api.listOpenPrs endpoint`, mapping };
  try {
    return {
      url: renderTemplate(template, valuesFor(mapping, { main: project.mainBranch })),
      openUrl: api.listOpenPrs ? renderTemplate(api.listOpenPrs, valuesFor(mapping, { main: project.mainBranch })) : null,
      transport: clean(api.transport) || "rest",
      tokenEnv: clean(api.tokenEnv),
      kind: mapping.kind,
      coordinates: mapping.coordinates,
      id: mapping.id,
      why: "",
      mapping,
    };
  } catch (e) {
    return { url: null, why: `host "${mapping.id}" cannot build its PR list endpoint: ${String((e && e.message) || e)}`, mapping };
  }
}

// The doctrine, ready for a prompt: the prose with this project's own coordinates filled in. `extra` carries the
// branch being landed, which is the one token the prompt knows and the project record does not (the tree in front of
// the agent may be on any branch).
export function landingFor(doc, project, extra = {}) {
  const mapping = resolveMapping(doc, project);
  if (!mapping.id || !mapping.landing) return null;
  return {
    id: mapping.id,
    kind: mapping.kind,
    base: mapping.base,
    text: renderProse(mapping.landing, valuesFor(mapping, { main: project.mainBranch, ...extra })),
    pullUrl: (() => {
      const link = linkFor(doc, project, "pull", { pr: 1, ...extra });
      return link.url || null;
    })(),
  };
}

// ---- cloning ---------------------------------------------------------------------------------------------------

// The one place a clone URL is built. A clone is a REMOTE route, not a web page, so it is not a `links` kind: every
// link must start from `{base}`, and an ssh route has no https base to start from. It is still a template over the
// same vocabulary, carried on the host record as `clone.ssh`, and the shape is read from the TEMPLATE rather than
// from `kind`: a template naming `{repoSlug}` takes `<project key>/<repo slug>` (Bitbucket Server), one naming
// `{owner}` and `{repo}` takes `<owner>/<repo>` (GitHub), and one naming `{repo}` alone takes the repo name by itself.
// That is what keeps a third host a record: give it a clone.ssh and the folder card's dropdown clones from it with no
// code change.
//
// Nothing here guesses. No host chosen, an id that is not in the file, a record with no clone.ssh, a name that is a
// URL, a path, or carries `..` - each comes back with a sentence naming the host and what it could not resolve, and
// no URL. The route turns that into a 400; the page prints it beside the box.
const CLONE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

// Which coordinate shape a clone template takes, decided by the tokens that name the repository: `{repoSlug}` is the
// Bitbucket shape (project key + slug), `{owner}` + `{repo}` the GitHub shape, and `{repo}` alone a route that needs no
// prefix at all (a mirror, a fixture path). Nothing here reads `kind`, so a host of either kind can use either shape.
function cloneShapeOf(template) {
  const tokens = templateTokens(template);
  if (tokens.includes("repoSlug")) return "slug";
  if (tokens.includes("repo")) return tokens.includes("owner") ? "owner" : "repo";
  return "";
}

// Parse what the reader typed into the coordinates the host's template needs. `defaults` are the record's own
// coordinates - the github owner, the Bitbucket project key - so a bare repo name still resolves, exactly as the
// retired `config.cloneOwner` used to, but from the chosen host instead of from one hard-coded owner.
function cloneCoordinates(shape, input, defaults = {}) {
  const raw = clean(input);
  if (!raw) return { why: "no repo name typed" };
  // A URL, an scp-style remote, a drive letter or an absolute path is refused before anything is split, because each
  // of them would otherwise look like `owner/repo` to a splitter.
  if (/:\/\//.test(raw) || raw.includes("@") || /^[A-Za-z]:[\\/]/.test(raw)) return { why: `${raw} is a URL or a path, not a repo name` };
  if (raw.startsWith("/") || raw.startsWith("\\") || raw.includes("\\")) return { why: `${raw} is a path, not a repo name` };
  const parts = raw.split("/");
  // Traversal is named as traversal before the segment count: `sub/../../x` is refused for what it IS, not for
  // having three segments.
  if (parts.some((p) => p === "." || p === ".." || p.includes(".."))) return { why: `${raw} carries "..", which is not a repo name` };
  if (parts.length > 2) return { why: `${raw} is a path, not a repo name (at most one owner-or-project-key/ prefix)` };
  const repoPart = parts[parts.length - 1].replace(/\.git$/i, "");
  if (!CLONE_SEGMENT.test(repoPart)) return { why: `${raw} is not a repo name` };
  const prefix = parts.length === 2 ? parts[0] : "";
  if (prefix && !CLONE_SEGMENT.test(prefix)) return { why: `${raw} has an owner or project key that is not a plain name` };
  if (shape === "repo") {
    // The route names no owner and no project key, so a prefixed name has nowhere to put its prefix: refuse it rather
    // than drop half of what the reader typed.
    if (prefix) return { why: `${raw} carries an owner, but this host's clone route takes the repo name alone` };
    return { coordinates: { repo: repoPart }, destName: repoPart, why: "" };
  }
  if (shape === "slug") {
    // The board records a project key upper case (`CITDEV`); the clone path on that host is lower case, which the
    // record's `{projectKeyLower}` token renders. Typed case is not preserved as a coordinate for this shape: a key
    // is an identifier, and `citdev` and `CITDEV` are the same project.
    const projectKey = prefix ? prefix.toUpperCase() : clean(defaults.projectKey).toUpperCase();
    if (!projectKey) return { why: `${raw} names no project key, and this host records no coordinates.projectKey to fall back on` };
    return { coordinates: { projectKey, repoSlug: repoPart }, destName: repoPart, why: "" };
  }
  // GitHub: the OWNER's case is the owner's name (`JLRoper`), so it is kept exactly as typed or as recorded.
  const owner = prefix || clean(defaults.owner);
  if (!owner) return { why: `${raw} names no owner, and this host records no coordinates.owner to fall back on` };
  return { coordinates: { owner, repo: repoPart }, destName: repoPart, why: "" };
}

export function cloneTarget(doc, hostId, input) {
  const id = clean(hostId);
  const known = Object.keys(doc?.hosts || {});
  if (!id) {
    return { url: null, why: `no host chosen - pick one of ${known.join(", ") || "(no hosts are configured)"}; the panel will not guess a clone route` };
  }
  const rec = (doc?.hosts || {})[id];
  if (!rec) {
    return { url: null, host: id, why: `host "${id}" is not defined in hosts.json (in the panel's state folder; Settings > Data names it) - known hosts: ${known.join(", ") || "(none)"}` };
  }
  const template = clean(rec.clone?.ssh);
  if (!template) {
    return { url: null, host: id, why: `host "${id}" has no clone.ssh template - add a "clone": {"ssh": "..."} block to that record in hosts.json (or hosts.seed.json); the panel will not guess a clone URL` };
  }
  const shape = cloneShapeOf(template);
  if (!shape) {
    return { url: null, host: id, why: `host "${id}" clone.ssh names neither {repo} nor {repoSlug}, so it cannot address one repository` };
  }
  const parsed = cloneCoordinates(shape, input, rec.coordinates || {});
  if (parsed.why) return { url: null, host: id, why: `host "${id}": ${parsed.why}` };
  try {
    const url = renderTemplate(template, {
      base: trimBase(rec.base),
      ...parsed.coordinates,
      projectKeyLower: clean(parsed.coordinates.projectKey).toLowerCase(),
    });
    return {
      url,
      host: id,
      hostName: clean(rec.name) || id,
      kind: clean(rec.kind),
      coordinates: parsed.coordinates,
      destName: parsed.destName,
      why: "",
    };
  } catch (e) {
    return { url: null, host: id, why: `host "${id}" cannot build a clone URL: ${String((e && e.message) || e)}` };
  }
}

// ---- the file ------------------------------------------------------------------------------------------------

function emptyDoc(extra = {}) {
  return { version: 1, hosts: {}, projects: {}, warnings: [], file: null, seedFile: null, ...extra };
}

// Read one file, validating every host record. A record with a typo is DROPPED with a warning rather than taking
// the board's links down with it: one bad host id is a project with plain text, not a panel that will not start.
export function readHostsFile(file) {
  const doc = emptyDoc({ file: file ? path.resolve(file) : null });
  if (!file) return doc;
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    if (e && e.code === "ENOENT") return doc;
    doc.warnings.push(`${file}: ${String((e && e.message) || e)} — no host mapping is in force`);
    return doc;
  }
  if (!raw || typeof raw !== "object") {
    doc.warnings.push(`${file}: not a JSON object — no host mapping is in force`);
    return doc;
  }
  for (const [id, rec] of Object.entries(raw.hosts || {})) {
    const errors = validateHostRecord(id, rec);
    if (errors.length) {
      doc.warnings.push(...errors);
      continue;
    }
    doc.hosts[id] = rec;
  }
  for (const [name, entry] of Object.entries(raw.projects || {})) {
    if (!entry || typeof entry !== "object") {
      doc.warnings.push(`projects.${name}: not an object — ignored`);
      continue;
    }
    if (!clean(entry.host)) {
      doc.warnings.push(`projects.${name}: no host id — ignored`);
      continue;
    }
    doc.projects[name] = entry;
  }
  return doc;
}

// The seed supplies defaults; the live file wins per host id and per project. Merging (rather than copying the seed
// into the live file on first boot) is what lets a new host record ship in the seed and reach an install whose
// logs/hosts.json already exists.
export function mergeDocs(seed, live) {
  const doc = emptyDoc({ file: live?.file || null, seedFile: seed?.file || null });
  doc.hosts = { ...(seed?.hosts || {}), ...(live?.hosts || {}) };
  doc.projects = { ...(seed?.projects || {}), ...(live?.projects || {}) };
  doc.warnings = [...(seed?.warnings || []), ...(live?.warnings || [])];
  return doc;
}

// Read the pair and merge them. Cached on (mtime,size) of both files so the scan can ask for a link per row, per
// pass, without a stat storm — and a reader's edit is live on the next pass, not on the next restart.
const cache = new Map();
export function hostsDoc({ file = DEFAULT_HOSTS_FILE, seedFile = DEFAULT_SEED_FILE, ttlMs = 1500, now = Date.now() } = {}) {
  const livePath = file ? path.resolve(file) : null;
  const seedPath = seedFile ? path.resolve(seedFile) : null;
  const stamp = (p) => {
    if (!p) return "-";
    try {
      const s = statSync(p);
      return `${s.mtimeMs}:${s.size}`;
    } catch {
      return "missing";
    }
  };
  const key = `${stamp(livePath)}|${stamp(seedPath)}`;
  const hit = cache.get(livePath || "-");
  if (hit && hit.key === key && now - hit.at < ttlMs) return hit.doc;
  const doc = mergeDocs(readHostsFile(seedPath), readHostsFile(livePath));
  cache.set(livePath || "-", { key, at: now, doc });
  return doc;
}

export function resetHostsCache() {
  cache.clear();
}

// Create logs/hosts.json when it is not there, so the file the panel reads is a file the reader can find and edit.
// It starts EMPTY on purpose: the seed holds the defaults, and a copy of them here would freeze them.
export function ensureHostsFile({ file = DEFAULT_HOSTS_FILE, seedFile = DEFAULT_SEED_FILE, log = () => {} } = {}) {
  if (!file) return { created: false, file: null };
  const target = path.resolve(file);
  try {
    statSync(target);
    return { created: false, file: target };
  } catch {
    /* not there yet: write the skeleton */
  }
  const body = {
    version: 1,
    note: "Reader-edited host mappings: where this board's projects keep their branches and pull requests. Records here override hosts.seed.json per host id and per project; docs/hosts.md has the tokens and the doctrine. This file is not rewritten by the discovery scan.",
    hosts: {},
    projects: {},
  };
  try {
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(body, null, 2)}\n`, "utf8");
    log(`hosts: created ${target} (defaults come from ${seedFile ? path.resolve(seedFile) : "no seed"})`);
    resetHostsCache();
    return { created: true, file: target };
  } catch (e) {
    log(`hosts: could not create ${target}: ${String((e && e.message) || e)}`);
    return { created: false, file: target, error: String((e && e.message) || e) };
  }
}

// Write ONE project's mapping into the live file, leaving every host record and every other project exactly as it
// was. `coordinates` is replaced wholesale (a merge would make an override impossible to remove).
export function saveProjectMapping(file, projectName, { host, coordinates = null, log = () => {} } = {}) {
  const name = clean(projectName);
  const hostId = clean(host);
  if (!name) throw new Error("a project name is required");
  if (!hostId) throw new Error("a host id is required");
  const target = path.resolve(file || DEFAULT_HOSTS_FILE);
  let raw = { version: 1, hosts: {}, projects: {} };
  try {
    const parsed = JSON.parse(readFileSync(target, "utf8"));
    if (parsed && typeof parsed === "object") raw = { ...parsed };
  } catch (e) {
    if (e && e.code !== "ENOENT") throw new Error(`${target} is not readable JSON: ${String((e && e.message) || e)}`);
  }
  raw.version = raw.version || 1;
  raw.hosts = raw.hosts || {};
  raw.projects = { ...(raw.projects || {}) };
  const entry = { ...(raw.projects[name] || {}), host: hostId };
  const coords = {};
  for (const [k, v] of Object.entries(coordinates || {})) if (clean(v)) coords[k] = clean(v);
  if (Object.keys(coords).length) entry.coordinates = coords;
  else delete entry.coordinates;
  raw.projects[name] = entry;
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, `${JSON.stringify(raw, null, 2)}\n`, "utf8");
  resetHostsCache();
  log(`hosts: mapped ${name} -> ${hostId}${Object.keys(coords).length ? ` (${Object.entries(coords).map(([k, v]) => `${k}=${v}`).join(", ")})` : ""}`);
  return raw;
}

// ---- proposing a mapping ---------------------------------------------------------------------------------------

// What a remote URL says about where it lives: a host id this board ALREADY has (matched on the URL's hostname,
// never on the kind — a second Bitbucket is another record, not another code path) and the coordinates the paths
// carry. Anything else is refused with the reason, because the one thing a proposal must not do is invent a host.
//
// The shapes a real remote uses, all of them seen on this box:
//   git@github.com:owner/repo.git                      github, owner/repo
//   https://github.com/owner/repo(.git)                github, owner/repo
//   ssh://git@git.sefl.com/it/email-multi.git          bitbucket-server, IT + email-multi
//   https://git.sefl.com/scm/IT/email-multi.git        bitbucket-server, IT + email-multi
export function parseRemote(remoteUrl) {
  const url = clean(remoteUrl);
  if (!url) return { why: "this project has no remote URL to read" };
  const m = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[:/](.+)$/i.exec(url);
  if (!m) return { why: `cannot read a host out of ${url}` };
  const hostname = m[1].toLowerCase();
  // A drive letter or a bare directory ("C:/ProjectDevelopment/x") matches the shape of a remote and is not one.
  // A hostname has a dot; `localhost` is the one exception, and it is only ever a proof server.
  if (!hostname.includes(".") && hostname !== "localhost") return { why: `${url} is a local path, not a remote URL — there is no host to map` };
  const rest = m[2].replace(/^\/+/, "").replace(/\.git$/i, "").replace(/\/+$/, "");
  const segments = rest.split("/").filter(Boolean).map(decodeURIComponent);
  const keyed = segments[0] && segments[0].toLowerCase() === "scm" ? segments.slice(1) : segments;
  return { hostname, segments: keyed, path: keyed.slice(-2) };
}

// The host records whose base carries the remote's own hostname. A remote says where a repository lives; when two
// records answer to one hostname (a second Bitbucket, a mirror) it cannot say WHICH one, so this returns both and the
// callers refuse instead of taking the first. That is the difference between a refusal and a guess.
function hostsOn(doc, hostname) {
  return Object.entries(doc?.hosts || {}).filter(([, rec]) => {
    try {
      return new URL(trimBase(rec.base)).hostname.toLowerCase() === hostname;
    } catch {
      return false;
    }
  });
}

export function proposeMapping(doc, project, remoteUrl) {
  const parsed = parseRemote(remoteUrl);
  if (parsed.why) return { ok: false, why: parsed.why, remoteUrl: clean(remoteUrl) };
  const matches = hostsOn(doc, parsed.hostname);
  if (!matches.length) {
    return {
      ok: false,
      remoteUrl: clean(remoteUrl),
      hostname: parsed.hostname,
      why: `no host record has base ${parsed.hostname} — add one to hosts.json (in the panel's state folder; Settings > Data names it) (or hosts.seed.json) and this project can be mapped by template`,
    };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      remoteUrl: clean(remoteUrl),
      hostname: parsed.hostname,
      why: `${parsed.hostname} is the base of ${matches.length} host records (${matches.map(([id]) => id).join(", ")}) - a remote URL cannot say which one this project belongs to; name projects.<name>.host in hosts.json`,
    };
  }
  const [id, rec] = matches[0];
  if (parsed.path.length < 2) return { ok: false, remoteUrl: clean(remoteUrl), hostname: parsed.hostname, why: `${parsed.hostname} URL ${clean(remoteUrl)} does not carry two path segments (owner/repo or project/slug)` };
  const [first, second] = parsed.path;
  const coordinates = rec.kind === "bitbucket-server" ? { projectKey: first.toUpperCase(), repoSlug: second } : { owner: first, repo: second };
  return { ok: true, host: id, kind: rec.kind, base: trimBase(rec.base), coordinates, remoteUrl: clean(remoteUrl), hostname: parsed.hostname, why: "" };
}

// The mapping a project's OWN remote implies, for a project neither hosts file has ever named.
//
// A repo an agent has just cloned is in hosts.json and hosts.seed.json for the first time on the pass that discovers
// it, and its header must say where its links go without waiting for the reader to press the chip and confirm. The
// remote is the evidence discovery already read (`project.remoteUrl`, lib/projects.js), so the mapping is derived here,
// per read, and nothing is written: hosts.json stays the reader's file.
//
// Nothing is guessed. A project with no remote, a remote that is a local path, a hostname no record has, a hostname
// two records share, and a path that is not owner/repo all answer null, and resolveMapping keeps the sentence it
// already carried ("no host mapping - add projects.<name>.host"). An entry in either hosts file never reaches this
// function, because resolveMapping returns it first.
export function remoteMapping(doc, project = {}) {
  const proposal = proposeMapping(doc, project, clean(project.remoteUrl));
  if (!proposal.ok) return null;
  const host = (doc?.hosts || {})[proposal.host];
  if (!host) return null;
  return {
    id: proposal.host,
    kind: clean(host.kind),
    base: trimBase(host.base),
    // The remote's own path is the most specific answer there is about WHICH repository this is, so it wins over the
    // host record's default coordinates (github's `owner`, Bitbucket's `projectKey`). A coordinate the project's own
    // record carries still sits under it: the remote is measured, the record is a default.
    coordinates: { ...(host.coordinates || {}), ...(project.coordinates || {}), ...proposal.coordinates },
    links: host.links || {},
    api: host.api || {},
    landing: clean(host.landing),
    // The page says so: a mapping read from the remote is not a mapping the reader wrote, and the chip's tooltip must
    // not imply a hosts.json entry that does not exist.
    derived: true,
  };
}

// The host id a project's remote resolves to — the key the host backoff holds on (lib/remote-backoff.js) and
// the name the row's host chip prints. `project.host` is NOT a field the project registry sets, so every call
// site that needs the id must resolve it here; the PR-list path reads the same resolution as `listing.id`
// (lib/project.js `prIndex`), and the fetch and ls-remote paths take it from this helper.
export function hostIdFor(hosts, project) {
  const mapping = resolveMapping(docOf(hosts), project);
  return mapping.id || null;
}

// THE PACE A HOST MAY BE DIALLED AT, in ms between two new SSH connections, or null when the record names none
// (queue row 1081). How many handshakes a host will accept in a minute is a fact about THAT host: a burst of about
// twenty a minute is what git.sefl.com takes before it resets at the banner (docs/reports/ssh-fetch-burst-2026-12-18),
// while github answered the same burst without a reset. So the number lives on the record, in the same file as the
// other facts about the host, and the scheduler's gate reads it per host. A record that names none gets the panel's
// fleet-wide default, which is what keeps every other host at the pace it already had.
//
// 0 is a real value and means "no gate for this host"; only a non-negative finite number is read, so a typo is a
// missing pace rather than a pace of zero (the validator refuses the typo, this reader just declines to guess).
export function dialIntervalMs(hosts, hostId) {
  const id = clean(hostId);
  if (!id) return null;
  const doc = docOf(hosts);
  const rec = doc && doc.hosts ? doc.hosts[id] : null;
  if (!rec || rec.dialIntervalMs == null) return null;
  const ms = Number(rec.dialIntervalMs);
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
}

// The whole mapping, as the page reads it: what the project resolves to today, the repository page it can build, and
// the two templates the cells will use. Deliberately no sample branch or PR: the header's job is to say where a link
// GOES, and inventing `master` for a row whose branch is something else would be the kind of guess this module exists
// to refuse.
export function mappingView(doc, project) {
  const mapping = resolveMapping(doc, project);
  const out = {
    project: clean(project.name),
    host: mapping.id || null,
    kind: mapping.id ? mapping.kind : null,
    coordinates: mapping.id ? mapping.coordinates : null,
    why: mapping.id ? "" : mapping.why,
    links: {},
    templates: {},
    api: null,
    landing: false,
    // True when the mapping was read from the project's own remote rather than written in a hosts file. The header
    // says so beside the host, so a derived mapping is never mistaken for one the reader confirmed.
    derived: Boolean(mapping.derived),
  };
  if (mapping.id) {
    const repo = linkFor(doc, project, "repo", {});
    if (repo.url) out.links.repo = repo.url;
    out.templates = { branch: mapping.links?.branch || null, pull: mapping.links?.pull || null };
    out.api = mapping.api?.listOpenPrs || null;
    out.landing = Boolean(mapping.landing);
  }
  return out;
}

// The object the server hands around: one file pair, one cache, the same answers the pure functions give. A caller
// that holds this never has to think about mtime or about which file won.
export class Hosts {
  constructor({ file = DEFAULT_HOSTS_FILE, seedFile = DEFAULT_SEED_FILE, ttlMs = 1500, log = () => {} } = {}) {
    this.file = file;
    this.seedFile = seedFile;
    this.ttlMs = ttlMs;
    this.log = log;
    this.cached = null;
    this.at = 0;
  }
  doc({ fresh = false } = {}) {
    const now = Date.now();
    if (!fresh && this.cached && now - this.at < this.ttlMs) return this.cached;
    this.cached = hostsDoc({ file: this.file, seedFile: this.seedFile, now, ttlMs: this.ttlMs });
    this.at = now;
    return this.cached;
  }
  linkFor(project, kind, extra = {}) {
    return linkFor(this.doc(), project, kind, extra);
  }
  prListing(project) {
    return prListing(this.doc(), project);
  }
  landing(project, extra = {}) {
    return landingFor(this.doc(), project, extra);
  }
  // The clone route the folder card's dropdown asks for: the chosen host's own record, or the sentence naming why it
  // cannot resolve one. Never a URL from a host this file did not define.
  clone(hostId, name) {
    return cloneTarget(this.doc(), hostId, name);
  }
  view(project) {
    return mappingView(this.doc(), project);
  }
  ensure() {
    return ensureHostsFile({ file: this.file, seedFile: this.seedFile, log: this.log });
  }
  save(projectName, mapping) {
    return saveProjectMapping(this.file, projectName, { ...mapping, log: this.log });
  }
  // What /api/state carries: the host ids a reader can choose from, and where the file is. The per-project mapping
  // travels with each project instead (see projectHosts), so a section repaint reads it from its own project.
  // `name` is the human label the clone dropdown draws and `clone` says whether that host carries a clone.ssh route;
  // a host without one still lists (the reader can see it exists) and the route refuses it by name.
  state() {
    const doc = this.doc();
    return {
      file: doc.file,
      seedFile: doc.seedFile,
      hosts: Object.fromEntries(
        Object.entries(doc.hosts).map(([id, rec]) => [
          id,
          {
            name: clean(rec.name) || id,
            kind: clean(rec.kind),
            base: trimBase(rec.base),
            coordinates: rec.coordinates || {},
            landing: Boolean(clean(rec.landing)),
            clone: Boolean(clean(rec.clone?.ssh)),
            // The pace the scheduler dials this host at (queue row 1081), exactly as the gate resolves it, so the page
            // and /api/hosts can show the number the gate is using rather than the raw field.
            dialIntervalMs: dialIntervalMs(doc, id),
            api: rec.api || null,
          },
        ]),
      ),
      warnings: doc.warnings,
    };
  }
}

