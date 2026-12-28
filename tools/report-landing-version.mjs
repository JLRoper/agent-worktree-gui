#!/usr/bin/env node
// tools/report-landing-version.mjs - the version a landing-time report CLAIMS, against the version it LANDED AS.
//
// WHY THIS FILE EXISTS (row 1573). Three pages landed in one night naming a release they did not ship in:
// docs/reports/sleep-gap-wake-2026-12-28.html says in prose that its landing carries 3.46.0 and landed as 3.47.0
// (another lane took 3.46.0 mid-run); docs/reports/click-arm-quiet-3.45.0-2026-12-27.html and
// docs/reports/click-arm-warm-sandbox-3.44.4-2026-12-27.html carry the number in their file names, from the same
// cause. Each was written honestly at the time and became wrong when the number moved. Nothing in the repo compared
// the two, so nothing could refuse them.
//
// THE RULE, STATED PLAINLY - it is one field and one comparison.
//
//   A LANDING-TIME REPORT is a page under docs/reports/ that carries this, inside its <head>:
//
//       <meta name="landing-version" content="3.48.0">
//
//   It makes exactly one claim: the release that carries this page is 3.48.0. That number must be the release the
//   page actually landed in. THE FIELD IS THE WHOLE TEST. A page that does not carry it is not a landing-time report,
//   and this tool never reads its prose and never reads its file name - a page that discusses 3.44.4 because it
//   measured 3.44.4 is not making a claim about which release carries it, and flagging that page is the false red
//   that would teach everyone to ignore this gate.
//
// WHY A DECLARATION, AND NOT A READING OF THE PROSE. The three pages above state the claim in three different
// shapes: an English sentence ("The landing carries <code>3.46.0</code>"), a "Frozen at <strong>3.45.0</strong>"
// line, and a version in the file name. A gate over those shapes has to read English and still cannot tell "the
// release this ships in" from "the build this measured", and it would flag every page that mentions an older number.
// One field that says which one it is, is narrower, provable and cheap. A page can carry both numbers honestly: the
// field is the release, the prose is the build it measured.
//
// WHY THE PAGE CANNOT KNOW ITS OWN NUMBER. It cannot, and that is the honest half of this row. A report is written
// against the branch's number, and the number is spent on the base at merge time: another lane can claim it between
// the write and the merge (tools/version.mjs claim), and land-pr moves it above the lane that got there first
// (tools/land-pr.mjs landingBump / moveBranchBump). So the claim is a PREDICTION, and the only actor that knows the
// answer is the landing. The landing therefore writes the field: tools/land-pr.mjs rewrites it inside the bump
// commit that carries the number, before the merge, so the commit the release tag anchors declares the same number
// the page declares. A landing whose number does not move cannot rewrite an already-pushed bump commit; that landing
// REFUSES, naming the file and both numbers, which is the gate doing its job.
//
// THE REAL NUMBER - the tag and package.json at the merge commit, asked of git rather than of anybody's memory.
//
//   the page is already in a release   the FIRST v<major>.<minor>.<patch> tag whose commit carries the page, read
//                                      as the first tagged commit at or above the page's adding commit on the base's
//                                      first-parent chain. That tag is the release that shipped the page, and its
//                                      number is the only one a reader can follow from the tag.
//   no release carries it yet          package.json in the tree being judged: the number this landing will carry.
//                                      (On a branch that is the PR's number; after the merge the release tag above
//                                      takes over, so the page is judged the same way before and after it lands.)
//
// A page's own package.json is deliberately NOT the answer: click-arm-quiet-3.45.0 landed in a commit whose
// package.json read 3.45.0 and whose first release is v3.45.1, because the tag named the lane that claimed 3.45.0
// first. The tag is the claim a reader follows, so the tag is what is compared.
//
// WHAT IT REFUSES (exit 1):
//   mismatch    the page claims X, and the release that carries it (or the number this landing will carry) is Y.
//               The line names the file, the claimed number, the real one and the tag or commit it read.
//   ambiguous   the page carries more than one landing-version field, so there is no single claim to check.
//   unreadable  the field is not a <major>.<minor>.<patch> number. A gate that cannot read a claim has not checked
//               it, and a page that says content="3.48" or "next" is not declaring the release it ships in.
//   undeclared  a page this change ADDS under docs/reports/, where the change also writes package.json's version
//               line, and the page carries no field at all. This is the one rule that does not need the page's
//               cooperation: a report that ships WITH a number must say which number, or the next reader cannot
//               tell it from a page that measured an old build. A docs-only change (no version write) is exempt,
//               because a page landed without a number of its own cannot know the release that will carry it.
//
//   node tools/report-landing-version.mjs                     check this working tree (what a landing carries)
//   node tools/report-landing-version.mjs --ref <ref>         check another ref's pages and numbers
//   node tools/report-landing-version.mjs --base <ref>        the base the change is compared with (default: the
//                                                             remotes' main, as tools/version.mjs resolves it)
//   node tools/report-landing-version.mjs --json              one JSON object on stdout
//   node tools/report-landing-version.mjs --limit <n>         how many claims to print (default 20; 0 = all)
//   node tools/report-landing-version.mjs --explain <path>    what one page claims and what carries it, whether or
//                                                             not it declares a field (the shape a report cites)
//   node tools/report-landing-version.mjs --write <version>   rewrite (or insert) the field in the pages this change
//                                                             adds or changes THAT THIS REPOSITORY CARRIES: a page git
//                                                             does not track is never written, and the count is said in
//                                                             one line (row 1578: the landing's sweep used to rewrite
//                                                             the private copies an ignored docs/reports/ leaves in a
//                                                             checkout, then owe the operator a step over them)
//
// Exit codes: 0 every landing-time report agrees with the release that carries it and every page added with a number
// declares one; 1 a finding above; 2 the check could not run (no readable tree, a base that cannot be read, a
// --write with no version, or a page that cannot be written).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const FIELD = "landing-version";
export const REPORT_DIR = "docs/reports";
const SEMVER = /^\d+\.\d+\.\d+$/;

// ---------- git, quietly ----------

function git(root, args, { timeout = 30000, input = null } = {}) {
  try {
    return execFileSync("git", ["-C", root, ...args], {
      encoding: "utf8",
      // A question git answers on stdin (`check-ignore --stdin`) is asked with the same quiet helper, so a refusal
      // and an answer read the same way: no throw, no noise.
      input: input == null ? undefined : input,
      stdio: [input == null ? "ignore" : "pipe", "pipe", "ignore"],
      timeout,
      maxBuffer: 64 * 1024 * 1024,
    }).trim();
  } catch {
    return null;
  }
}

const short = (sha) => String(sha || "").slice(0, 10);
const lines = (text) => String(text || "").split("\n").map((l) => l.trim()).filter(Boolean);

function refExists(root, ref) {
  return Boolean(ref) && Boolean(git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]));
}

// The base the change is compared with: --base, else the remotes' own HEAD, else origin/main, else main. The same
// order tools/version.mjs resolves (this repository has one remote and one release branch; a second order would be a
// second answer to "which main").
export function resolveBase(root, asked = null) {
  if (asked) return refExists(root, asked) ? asked : null;
  const remoteHeads = lines(git(root, ["for-each-ref", "--format=%(refname:short)%09%(symref)", "refs/remotes/"]))
    .map((l) => l.split("\t"))
    .filter(([name, target]) => name && target)
    .map(([, target]) => target.replace(/^refs\/remotes\//, ""));
  for (const candidate of [...remoteHeads, "origin/main", "main", "master"]) {
    if (refExists(root, candidate)) return candidate;
  }
  return null;
}

// ---------- the claim, read out of the page ----------

function attribute(tag, key) {
  const m = new RegExp(`\\b${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i").exec(tag);
  if (!m) return null;
  return m[1] ?? m[2] ?? m[3] ?? "";
}

// Every landing-version claim the page carries, in document order. Two claims are ambiguous rather than merged:
// a page that says two different releases ships in two different releases, and no comparison can settle that.
export function parseClaims(html) {
  const claims = [];
  for (const m of String(html || "").matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const name = attribute(tag, "name");
    if (name == null || name.trim().toLowerCase() !== FIELD) continue;
    claims.push({ version: String(attribute(tag, "content") ?? "").trim(), tag });
  }
  return claims;
}

// The line the landing writes. One canonical shape, so the field is greppable and the rewrite is a replacement.
export function landingField(version) {
  return `<meta name="${FIELD}" content="${version}">`;
}

// Rewrite the claim in place, or insert it into <head>. A page is a self-contained file: the field is one line in
// its head, so the rewrite is one line and never a re-render of somebody's page.
export function writeClaim(html, version) {
  const text = String(html || "");
  const claims = parseClaims(text);
  if (claims.length) {
    let seen = 0;
    const out = text.replace(/<meta\b[^>]*>/gi, (tag) => {
      const name = attribute(tag, "name");
      if (name == null || name.trim().toLowerCase() !== FIELD) return tag;
      seen += 1;
      if (seen > 1) return tag; // a second claim is left for the check to refuse, never silently dropped
      if (/\bcontent\s*=/i.test(tag)) {
        return tag.replace(/(\bcontent\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s"'>]+)/i, `$1"${version}"`);
      }
      return tag.replace(/>$/, ` content="${version}">`);
    });
    if (seen) return { html: out, changed: out !== text, existed: true };
  }
  const line = landingField(version);
  const headEnd = text.search(/<\/head\s*>/i);
  if (headEnd >= 0) return { html: `${text.slice(0, headEnd)}  ${line}\n${text.slice(headEnd)}`, changed: true, existed: false };
  // A page with no </head> still gets the field at the top of the file rather than not at all: the check would
  // otherwise read it as undeclared and the fix would be invisible.
  const nl = text.indexOf("\n");
  if (nl >= 0) return { html: `${text.slice(0, nl + 1)}${line}\n${text.slice(nl + 1)}`, changed: true, existed: false };
  return { html: `${line}\n${text}`, changed: true, existed: false };
}

// ---------- the pages, and the version tree they live in ----------

function listPages(root, ref) {
  if (!ref) {
    const dir = path.join(root, REPORT_DIR);
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((f) => f.toLowerCase().endsWith(".html"))
      .sort()
      .map((f) => ({
        path: `${REPORT_DIR}/${f}`,
        html: readFileSync(path.join(dir, f), "utf8"),
      }));
  }
  const listed = lines(git(root, ["ls-tree", "-r", "--name-only", ref, "--", REPORT_DIR]));
  return listed
    .filter((p) => p.toLowerCase().endsWith(".html"))
    .map((p) => ({ path: p, html: git(root, ["show", `${ref}:${p}`]) || "" }));
}

// A version read out of a ref's tree, or null.
function versionAt(root, ref) {
  if (!ref) return null;
  const text = git(root, ["show", `${ref}:package.json`]);
  if (text == null) return null;
  try {
    return String(JSON.parse(text).version || "").trim() || null;
  } catch {
    return null;
  }
}

function treeVersion(root, ref) {
  const text = ref ? git(root, ["show", `${ref}:package.json`]) : readFileSync(path.join(root, "package.json"), "utf8");
  if (text == null) return null;
  try {
    const v = JSON.parse(text).version;
    return v == null ? null : String(v).trim() || null;
  } catch {
    return null;
  }
}

// The commit that ADDED each page, oldest answer wins (a page deleted and re-added is judged by its first add; the
// first release that carried it carried it). One git call for the whole folder.
function addsByPath(root, ref) {
  const raw = git(root, ["log", "--diff-filter=A", "--name-only", "--format=%x01%H", ref, "--", REPORT_DIR]);
  const out = new Map();
  if (raw == null) return out;
  for (const block of raw.split("\x01")) {
    const rest = block.trim();
    if (!rest) continue;
    const [sha, ...paths] = rest.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!/^[0-9a-f]{40}$/.test(sha || "")) continue;
    for (const p of paths) out.set(p, sha); // newest first, so the LAST write is the earliest add
  }
  return out;
}

// Every release tag, and the base's first-parent chain. The chain is what turns "the first release that carries
// this page" into a position lookup instead of a tag-by-tag ancestry test: a squash or a rebase lands the page on
// the chain, and the first tagged commit at or after its position IS the first release that carries it.
function releaseIndex(root, base) {
  const tags = [];
  for (const line of lines(git(root, ["for-each-ref", "--format=%(refname:short)%09%(creatordate:iso-strict)%09%(objectname)%09%(*objectname)", "refs/tags"]))) {
    const [name, date, object, peeled] = line.split("\t");
    const m = /^v(\d+\.\d+\.\d+)$/.exec(name || "");
    if (!m) continue;
    tags.push({ name, version: m[1], date: date || "", commit: peeled || object });
  }
  const chain = lines(git(root, ["rev-list", "--first-parent", "--reverse", base]));
  const position = new Map(chain.map((c, i) => [c, i]));
  const byCommit = new Map();
  for (const t of tags) {
    const held = byCommit.get(t.commit);
    if (!held || t.date < held.date) byCommit.set(t.commit, t);
  }
  return { base, tags, chain, position, byCommit };
}

// The first release that carries `commit`, or null when no release does. On the chain it is a forward scan; off it
// (a landing by a real merge commit puts the page on a side branch) git's own `tag --contains` answers, and the
// earliest of those by position is the release that got there first. Cached per commit: one call per page, not one
// per tag.
const containsCache = new Map();
function releaseCarrying(root, index, commit) {
  if (!index || !commit) return null;
  const at = index.position.get(commit);
  if (at != null) {
    for (let i = at; i < index.chain.length; i += 1) {
      const tag = index.byCommit.get(index.chain[i]);
      if (tag) return tag;
    }
    return null;
  }
  const key = `${index.base}|${commit}`;
  if (containsCache.has(key)) return containsCache.get(key);
  let best = null;
  for (const name of lines(git(root, ["tag", "--contains", commit]))) {
    const tag = index.tags.find((t) => t.name === name);
    if (!tag) continue;
    const pos = index.position.get(tag.commit);
    if (pos == null) continue;
    if (!best || pos < best.pos) best = { ...tag, pos };
  }
  containsCache.set(key, best);
  return best;
}

// ---------- what this change adds, and whether it writes the number ----------

function changedPages(root, base, ref) {
  const none = { added: new Set(), touched: new Set(), writesVersion: false, readable: false };
  if (!base) return none;
  const target = ref || "HEAD";
  const added = new Set(lines(git(root, ["diff", "--diff-filter=A", "--name-only", `${base}...${target}`, "--", REPORT_DIR])));
  const touched = new Set(lines(git(root, ["diff", "--name-only", `${base}...${target}`, "--", REPORT_DIR])));
  // A page on disk that HEAD's tree does not carry is added by this change even when the host's ignore file hides it
  // from git status: the index is not the evidence, the tree is (test/reports-are-tracked.test.js). A page HEAD DOES
  // carry is only touched when the diff says so - the landing's write must never reach a page this change does not
  // carry, and a page from an earlier release declares the release that carried it, not this one.
  if (!ref) {
    const inHead = new Set(lines(git(root, ["ls-tree", "-r", "--name-only", "HEAD", "--", REPORT_DIR])));
    const dir = path.join(root, REPORT_DIR);
    if (existsSync(dir)) {
      for (const f of readdirSync(dir)) {
        if (!f.toLowerCase().endsWith(".html")) continue;
        const p = `${REPORT_DIR}/${f}`;
        if (inHead.has(p)) continue;
        touched.add(p);
        added.add(p);
      }
    }
  }
  const baseVersion = ref ? treeVersion(root, base) : versionAt(root, base);
  const here = treeVersion(root, ref);
  const writesVersion = Boolean(baseVersion && here && baseVersion !== here);
  return { added, touched, writesVersion, readable: true, baseVersion, here };
}

// ---------- the check ----------

export function checkReportVersions({ root = process.cwd(), ref = null, base = null, limit = 20 } = {}) {
  const baseRef = resolveBase(root, base);
  if (base && !baseRef) {
    return { ok: false, code: 2, error: `the base ${base} cannot be read, so no change could be compared`, claims: [], findings: [], printed: [] };
  }
  const version = treeVersion(root, ref);
  if (!version) {
    return { ok: false, code: 2, error: "package.json in the tree being judged has no readable \"version\"", claims: [], findings: [], printed: [] };
  }
  const pages = listPages(root, ref);
  // Built on FIRST USE, not up front: a tree whose pages declare nothing (the state of this repository when the
  // gate was added) must not pay the history walk that only a declared claim needs. The gate's fixed cost is what
  // every landing pays, and 500 pages of prose are not evidence.
  let addsCache = null;
  let indexCache;
  const adds = () => (addsCache = addsCache || addsByPath(root, ref || "HEAD"));
  const index = () => {
    if (indexCache === undefined) indexCache = baseRef ? releaseIndex(root, baseRef) : null;
    return indexCache;
  };
  const changed = changedPages(root, baseRef, ref);
  const findings = [];
  const claims = [];

  for (const page of pages) {
    const parsed = parseClaims(page.html);
    if (parsed.length > 1) {
      findings.push({
        kind: "ambiguous",
        path: page.path,
        message: `${page.path} carries ${parsed.length} ${FIELD} fields (${parsed.map((c) => `"${c.version}"`).join(", ")}) - one page declares one release`,
      });
      continue;
    }
    if (!parsed.length) {
      // The one rule that does not need the page's cooperation: a page added by a change that spends a number must
      // say which number it spends. A docs-only change is exempt - the page cannot know the release that will carry
      // it, and the landing that does know writes the field then.
      if (changed.added.has(page.path) && changed.writesVersion) {
        findings.push({
          kind: "undeclared",
          path: page.path,
          suggested: version,
          message:
            `${page.path} is added by this change, which writes the version line (${changed.baseVersion} -> ${version}), ` +
            `and carries no ${FIELD} field - add ${landingField(version)} to its head; the landing rewrites it if the number moves`,
        });
      }
      continue;
    }
    const claim = parsed[0];
    if (!SEMVER.test(claim.version)) {
      findings.push({
        kind: "unreadable",
        path: page.path,
        claimed: claim.version,
        message:
          `${page.path} declares ${FIELD} "${claim.version}", which is not a <major>.<minor>.<patch> release - ` +
          `the field names the release this page ships in, so it cannot be a build, a range or a word`,
      });
      continue;
    }
    const add = adds().get(page.path) || null;
    const release = add ? releaseCarrying(root, index(), add) : null;
    const real = release ? release.version : version;
    const source = release
      ? `the release that carries it, ${release.name} at ${short(release.commit)}`
      : "the number this tree declares, with no release carrying the page yet";
    claims.push({ path: page.path, claimed: claim.version, real, tag: release ? release.name : null, ok: claim.version === real });
    if (claim.version !== real) {
      findings.push({
        kind: "mismatch",
        path: page.path,
        claimed: claim.version,
        real,
        tag: release ? release.name : null,
        commit: release ? release.commit : null,
        message: `${page.path} claims ${claim.version}, but the version it landed as is ${real} (${source})`,
      });
    }
  }

  const shown = limit > 0 ? findings.slice(0, limit) : findings;
  return {
    ok: findings.length === 0,
    code: findings.length ? 1 : 0,
    ref: ref || "the working tree",
    base: baseRef,
    version,
    pages: pages.length,
    claimed: claims.length,
    inFlight: claims.filter((c) => !c.tag).length,
    claims,
    findings,
    printed: shown,
    more: findings.length - shown.length,
    changed: { added: [...changed.added].length, writesVersion: changed.writesVersion, readable: changed.readable },
  };
}

// ---------- what the repository actually carries ----------

// A PATH GIT DOES NOT KNOW IS NOT A PAGE OF THIS LANDING (row 1578). The checkout is not the repository: this host's
// global ignore file carries `reports/`, so every private copy under docs/reports looks exactly like a page from the
// filesystem, and a sweep that reads the folder rewrites them all - after which the landing's own commit refuses
// them as ignored and the run ends owing a step nobody can act on (20 files on the 3.53.1 landing). The question
// "does this repository carry this page?" is asked of git, once, and never of the folder: `ls-files --cached` is the
// tree under judgement on a clean landing - a landing refuses a dirty tree, and the post-merge step runs right after
// a fast-forward, so the index IS the commit being written.
export function carriedPaths(root) {
  return new Set(lines(git(root, ["ls-files", "--cached", "--", REPORT_DIR])));
}

// Why a skipped page is skipped, for the one line a landing prints: an ignored page has a rule against it, an
// untracked one is simply a file nobody added. ADDING IT IS A SEPARATE ACT BY A PERSON, never something a landing
// does quietly, so the sentence says which it is and stops there.
function ignoredPaths(root, paths) {
  if (!paths.length) return new Set();
  const out = git(root, ["check-ignore", "--stdin"], { input: `${paths.join("\n")}\n` });
  return new Set(lines(out));
}

// ONE LINE, WITH THE COUNT AND THE REASON. A reader cannot act on a list of twenty paths, and must never be told
// they owe a step for a file the repository does not carry: the pages are counted, the reason is named, and the
// landing goes on to be green.
function skippedNote(root, skipped) {
  const ignored = ignoredPaths(root, skipped);
  const why =
    ignored.size === skipped.length
      ? "ignored by an ignore file"
      : ignored.size
        ? `${ignored.size} ignored by an ignore file and ${skipped.length - ignored.size} untracked`
        : "untracked";
  const them = skipped.length === 1 ? "it is" : "they are";
  return (
    `skipped ${skipped.length} page${skipped.length === 1 ? "" : "s"} under ${REPORT_DIR} that git does not track ` +
    `(${why}) - a landing rewrites only the pages this repository carries, so ${them} left byte-identical`
  );
}

// ---------- the landing step's write ----------

// Rewrite the field in the pages this change touches, and insert it into the pages this change ADDS. Called by
// tools/land-pr.mjs inside the bump commit, so the commit the release tag anchors carries the same number the page
// declares. It writes only what the landing knows: the version it is landing, never a guess at a future one.
//
// AND IT WRITES ONLY WHAT THE REPOSITORY CARRIES. Every candidate is checked against git before a byte is written;
// a path the index does not hold is skipped, counted and said in one line, and the landing owes nothing for it.
export function writeLandingVersions({ root = process.cwd(), version, base = null, ref = null, only = null } = {}) {
  if (!SEMVER.test(String(version || ""))) {
    return { ok: false, error: `--write needs a <major>.<minor>.<patch> version (got: ${JSON.stringify(version)})`, changed: [], added: [], skipped: [], note: null };
  }
  if (ref) return { ok: false, error: "--write writes this working tree; it cannot write another ref's files", changed: [], added: [], skipped: [], note: null };
  const baseRef = resolveBase(root, base);
  // A CALLER THAT KNOWS WHICH PAGES THIS LANDING CARRIED SAYS SO, INCLUDING WHEN THE ANSWER IS "NONE": an empty list
  // is a landing with no report page and writes nothing, never "the list was empty, so read the folder". Without a
  // list the folder is read, and the git check below is what keeps a private copy out of the write.
  const changed = only ? { touched: new Set(only), added: new Set(), writesVersion: true } : changedPages(root, baseRef, null);
  const touched = changed.touched;
  const carried = carriedPaths(root);
  const changedFiles = [];
  const addedFiles = [];
  const skipped = [];
  for (const rel of [...touched].sort()) {
    const file = path.join(root, rel);
    if (!existsSync(file)) continue;
    if (!carried.has(rel)) {
      skipped.push(rel);
      continue;
    }
    const before = readFileSync(file, "utf8");
    const out = writeClaim(before, String(version));
    if (!out.changed) continue;
    writeFileSync(file, out.html);
    (out.existed ? changedFiles : addedFiles).push(rel);
  }
  return { ok: true, version: String(version), changed: changedFiles, added: addedFiles, skipped, note: skipped.length ? skippedNote(root, skipped) : null };
}

// ---------- the command line ----------

function explain(root, rel) {
  const file = path.isAbsolute(rel) ? rel : path.join(root, rel);
  if (!existsSync(file)) return { ok: false, code: 2, error: `no page at ${rel}` };
  const html = readFileSync(file, "utf8");
  const repoRel = path.relative(root, file).replace(/\\/g, "/");
  const pages = listPages(root, null);
  if (!pages.some((p) => p.path === repoRel)) return { ok: false, code: 2, error: `${repoRel} is not a .html page under ${REPORT_DIR}` };
  const baseRef = resolveBase(root, null);
  const index = baseRef ? releaseIndex(root, baseRef) : null;
  const add = addsByPath(root, "HEAD").get(repoRel) || null;
  const release = add ? releaseCarrying(root, index, add) : null;
  const version = treeVersion(root, null);
  const claims = parseClaims(html);
  return {
    ok: true,
    code: 0,
    path: repoRel,
    claim: claims.length ? claims[0].version : null,
    claims: claims.length,
    addedAt: add,
    tag: release ? release.name : null,
    commit: release ? release.commit : null,
    real: release ? release.version : version,
    source: release ? `the first release that carries it, ${release.name} at ${short(release.commit)}` : `no release carries it yet, so it would land as ${version}`,
  };
}

function main(argv) {
  let ref = null;
  let base = null;
  let limit = 20;
  let json = false;
  let write = null;
  let explainPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--ref") ref = String(argv[(i += 1)] || "") || null;
    else if (a === "--base") base = String(argv[(i += 1)] || "") || null;
    else if (a === "--limit") limit = Math.max(0, Number(argv[(i += 1)]) || 0);
    else if (a === "--json") json = true;
    else if (a === "--write") write = String(argv[(i += 1)] || "");
    else if (a === "--explain") explainPath = String(argv[(i += 1)] || "");
    else if (a === "--help" || a === "-h") {
      console.log("node tools/report-landing-version.mjs [--ref <ref>] [--base <ref>] [--json] [--limit <n>] [--explain <page>] [--write <version>]");
      console.log(`  a landing-time report is a page under ${REPORT_DIR} carrying <meta name="${FIELD}" content="X">;`);
      console.log("  X must be the release that carries the page - the first v<version> tag whose commit carries it, or");
      console.log("  package.json's number in this tree while no release carries it yet.");
      return 0;
    } else {
      console.error(`report-versions: unknown argument: ${a}`);
      return 2;
    }
  }

  let root = process.cwd();
  const top = git(root, ["rev-parse", "--show-toplevel"]);
  if (!top) {
    console.error("report-versions: not inside a git tree, so nothing can be compared");
    return 2;
  }
  root = top;

  if (explainPath) {
    const e = explain(root, explainPath);
    if (!e.ok) {
      console.error(`report-versions: ${e.error}`);
      return e.code;
    }
    if (json) {
      console.log(JSON.stringify(e, null, 2));
      return 0;
    }
    console.log(`report-versions: ${e.path}`);
    console.log(`  claims    ${e.claim == null ? `nothing (no ${FIELD} field)` : e.claim}`);
    console.log(`  carries   ${e.real}  (${e.source})`);
    if (e.claim != null) console.log(`  verdict   ${e.claim === e.real ? "agrees" : `DISAGREES - claims ${e.claim}, landed as ${e.real}`}`);
    return 0;
  }

  if (write != null) {
    const out = writeLandingVersions({ root, version: write, base, ref });
    if (!out.ok) {
      console.error(`report-versions: ${out.error}`);
      return 2;
    }
    const total = out.changed.length + out.added.length;
    console.log(
      `report-versions: wrote ${FIELD} ${out.version} into ${total} page${total === 1 ? "" : "s"}` +
        ` (${out.changed.length} rewritten, ${out.added.length} declared for the first time)`,
    );
    for (const p of out.changed) console.log(`  rewritten  ${p}`);
    for (const p of out.added) console.log(`  declared   ${p}`);
    // ONE LINE, COUNTED, WHEN THE SWEEP LEFT A PAGE ALONE: a private copy in a checkout is not this repository's
    // page, and the person reading is told so once rather than handed twenty paths they cannot act on.
    if (out.note) console.log(`  ${out.note}`);
    if (!total && !out.skipped.length) console.log(`  no page under ${REPORT_DIR} was added or changed by this change, so nothing was written`);
    return 0;
  }

  const result = checkReportVersions({ root, ref, base, limit });
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return result.code;
  }
  if (result.code === 2) {
    console.error(`report-versions: ${result.error}`);
    return 2;
  }

  console.log(
    `report-versions: ${result.pages} page${result.pages === 1 ? "" : "s"} under ${REPORT_DIR}, ` +
      `${result.claimed} landing-time report${result.claimed === 1 ? "" : "s"}` +
      `${result.inFlight ? ` (${result.inFlight} with no release carrying ${result.inFlight === 1 ? "it" : "them"} yet)` : ""}` +
      `, judged against ${result.base || "no base"}: the release that carries each, or this tree's ${result.version}`,
  );
  for (const c of result.claims) {
    console.log(`  ${c.ok ? "agrees    " : "DISAGREES "} ${c.path} claims ${c.claimed}, landed as ${c.real}${c.tag ? ` (${c.tag})` : " (in flight)"}`);
  }
  if (result.findings.length) {
    console.log("");
    for (const f of result.printed) console.log(`  ${f.kind.padEnd(10)} ${f.message}`);
    if (result.more) console.log(`  ... and ${result.more} more (--limit 0 prints all)`);
    console.log("");
    const n = result.findings.length;
    console.log(
      `FAIL - ${n} finding${n === 1 ? "" : "s"} across ${result.claimed} landing-time report${result.claimed === 1 ? "" : "s"}:` +
        " a page must name the release that carries it, and the release must be the one the page landed in",
    );
    return 1;
  }
  console.log(
    result.claimed
      ? `  each one names the release that carries it, so a reader following a tag finds the page that measured it`
      : `  no page claims a landing version, so nothing was compared - a page that ships with a number should carry ${FIELD}`,
  );
  console.log("PASS");
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
