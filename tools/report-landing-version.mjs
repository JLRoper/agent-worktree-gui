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
//   no release carries it yet          THE NUMBER THIS LANDING WILL WRITE (row 1582): the next number above the
//                                      base's at the level the branch judged - the shape of its own bump, else what
//                                      `node tools/version.mjs suggest` reads out of its commits. It used to be
//                                      package.json in the tree being judged, which on a branch that leaves the bump
//                                      to the lander is the BASE's number: PR #1660's page claimed the next minor,
//                                      was judged against the branch's 3.53.3, and the gate blamed the page for a
//                                      branch that was the stale half. After the merge the release tag above takes
//                                      over, so the page is judged the same way before and after it lands.
//
// A page's own package.json is deliberately NOT the answer: click-arm-quiet-3.45.0 landed in a commit whose
// package.json read 3.45.0 and whose first release is v3.45.1, because the tag named the lane that claimed 3.45.0
// first. The tag is the claim a reader follows, so the tag is what is compared.
//
// WHOSE PAGE IT IS, AND WHY THAT DECIDES WHETHER IT REFUSES (row 1694). A page under docs/reports belongs to the
// landing that ADDED it, not to whoever runs this check next. So the check reads the change it is judging - git's own
// diff of docs/reports between the base and the tree - and splits every finding in two:
//
//   this change's  the page is ADDED or EDITED by this change. The branch wrote (or rewrote) the page, so the
//                  finding refuses, and the line says which of the two it is.
//   inherited      the page exists on the base and this change does not touch it. The finding is NAMED, with the
//                  release that carries the page, the landing that wrote the number it claims (the bump commit that
//                  declared it), and the sentence that this branch does not touch it - and it does NOT refuse the
//                  landing. Rows 1669 and 1685 established that wording for the shapes and version-tags gates: a
//                  finding the base already carried is the base's, named as inherited, and only a hit this change
//                  adds fails the gate. One stale stamp used to refuse EVERY landing in the fleet (row 1694: a page
//                  stamped 3.79.4 whose tag was never made, carried by v3.79.5); it now refuses nothing and names
//                  the landing that owns it. `--repair` is still the one command that fixes it.
//
// A change with no base to compare against cannot tell the two apart, so it refuses every claim it cannot resolve:
// "this is inherited" is a claim about the base, and a gate that did not read the base has not made it.
//
// HOW THE STAMP IS CHOSEN WHEN TWO LANDINGS ARE IN FLIGHT (row 1694). A page's field is written by the landing that
// adds it, and the number is the one THAT landing writes - re-derived from the base's CURRENT number at the moment of
// the write (tools/land-version.mjs's takeoverPlan, the same function that announces the number), never the branch's
// prediction and never a number read once. Two landings cut from the same base therefore both compute the next number,
// the first one to write spends it and tags it, and the second one's write sees the number taken on the base, takes the
// next one and stamps ITS page with that. Each page ends up naming the release whose tag carries its own add commit.
// The write also refuses to restamp a page a RELEASE already carries (the release's number is the page's, and this
// landing's is not): see writeLandingVersions, and --repair, which resolves each page against its own add commit and
// never applies one release's number to another release's page.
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
//   unverified  the page claims a release and the tree being judged has NO release line to compare it with: no
//               manifest declares a version, and neither .landing-version.json nor --no-release-line supplies one.
//               The claim is named rather than passed, because "there is no number here" must never read as "this
//               claim is fine".
//
// A REPOSITORY WITH NO RELEASE LINE IS STILL JUDGED (queue row 1563). package.json was the only manifest this tool
// could read, so a repository with none - IA/ai-pipeline-gui and IA/ai-development-factory are two - answered code 2
// for every page, and the queue's done gate read that as a red landing. Three receipts went red in one day that way
// while every touched blob matched the tested commit. The release line is now read from the first manifest that
// declares one (package.json, composer.json, pom.xml, gradle.properties, pyproject.toml, Cargo.toml, VERSION,
// version.txt); a repository with none may speak for itself in .landing-version.json
// (`{"releaseLine": false, "why": "..."}`, or `{"version": "x.y.z"}` when the number lives somewhere this reader
// cannot see); and --no-release-line declares the same thing for one run. In that mode the pages are read for an
// ambiguous, unreadable or unverifiable claim, and everything the check judged - the mode, the source of the number
// (or its absence), and the sentence why - is in its answer, so a receipt can never say "judged" and mean "skipped".
//
// WHAT THE SWEEP'S CANDIDATE SET IS, AND WHAT IT IS NOT (row 1579). A page's landing-version is the release that
// FIRST carried THAT page, so the one page a landing may stamp is a page it is the first to carry: the report the
// landing ADDS. The candidate set is therefore git's own diff (--diff-filter=A, base...HEAD) and never a read of
// docs/reports. The folder holds private copies this host's ignore file leaves in a checkout, and row 1578's sweep
// still built its list from that folder, so the 3.53.1 landing stamped 20 of them with its own number - pages from
// November that had landed at their own versions - and they were left claiming a release that never carried them.
// A page the change merely EDITS keeps the release that first carried it: rewriting it is the same defect in
// another file.
//
// --repair IS THE REPAIR FOR WHAT IS ALREADY STAMPED. For every page the check names it asks git the one question
// that has an answer - the commit that first added the page, and the first v<major>.<minor>.<patch> tag whose commit
// carries that add - and writes that tag's number. A page git does not carry has no such commit, so no release ever
// carried it: the field is REMOVED rather than given a number, and the page is named in the run's own line. A page
// whose first release cannot be resolved is reported, never guessed at.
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
//                                                             ADDS and THAT THIS REPOSITORY CARRIES: the candidate list
//                                                             is git's own diff, never the folder, and a page the change
//                                                             only edits keeps the release that first carried it (row
//                                                             1579: the folder-reading sweep stamped the current number
//                                                             onto 20 pages from November that landed at their own).
//                                                             A page a RELEASE already carries is never restamped: it
//                                                             is named and left byte-identical (row 1694), because
//                                                             that release's number is the page's and this landing's
//                                                             is another release's.
//   node tools/report-landing-version.mjs --repair            give every page the check names the release that FIRST
//                                                             carried it (the first v-tag whose commit carries the
//                                                             page's add commit), and REMOVE the field from a page git
//                                                             does not carry, which no release ever carried; --dry-run
//                                                             prints the same lines and writes nothing. It repairs
//                                                             inherited pages too (that is what the one command is
//                                                             for), and it never rewrites a page whose own number is
//                                                             the release that carries it - a number that is correct
//                                                             for ANOTHER release is not a licence to touch it.
//
// Exit codes: 0 every page this change touches agrees with the release that carries it, and every page added with a
// number declares one - inherited pages are named, never counted as this branch's failure; 1 a finding on a page this
// change touches (or a claim no release line can back); 2 the check could not run (no readable tree, a base that
// cannot be read, a --write with no version, or a page that cannot be written).

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// THE LANDER'S OWN ARITHMETIC, NOT A SECOND COPY OF IT (row 1582). What this landing will write is
// tools/land-version.mjs's question - the level the branch judged, then the next free number above the base's - and
// the page gate asks it rather than re-deriving the answer beside it. land-version.mjs imports landingPages and
// writeLandingVersions from this file, so the two modules see each other; neither calls the other at module scope,
// so the cycle is one of bindings, and test/report-landing-version.test.js pins that the two answer the same number.
import { levelChoice, suggestLevel, versionFor } from "./land-version.mjs";

export const FIELD = "landing-version";
export const REPORT_DIR = "docs/reports";
// WHAT THIS PASS MAY REWRITE: A REPORT PAGE, AND NOTHING ELSE (row 1770). The stamping pass reads a file's TEXT and
// writes it back as text, so any file whose bytes are not text is destroyed by the round trip - and a capture under
// `docs/reports/assets/` IS under `docs/reports/`, which is the only test the candidate list used to apply. On
// 2026-12-31 that cost three PNGs: the landing rewrote each capture's 0x89 (the PNG signature's first byte) as
// U+FFFD, EF BF BD, and grew the files 78 percent, and nothing in the diff a reader reviews said so. The rule is two
// checks, and both are needed: the PATH must be a page (extension), and the BYTES must survive a UTF-8 round trip
// (content). A path alone cannot answer it - a mis-named binary is still a binary - and content alone would let a
// .txt or a .json under the folder be stamped.
export const PAGE_EXT = ".html";

/** Is this path a page the landing may stamp? The extension, lower-cased, and nothing about the content. This is the
 * SAME rule tools/verify-landing.mjs applies as REPORT_PAGE (`^docs/reports/.*\.html$`) with the directory half left to
 * the caller, so a caller can say which half a path failed: this one, or the folder. */
export function isPagePath(rel) {
  return String(rel || "").toLowerCase().endsWith(PAGE_EXT);
}

/**
 * The file at `rel`, read as text, or the reason it must not be touched. `bytes` is the file as git holds it, never a
 * decoded string: a string has already lost the answer this asks. A refusal is a NAME and a REASON, so the caller
 * can print both and write nothing.
 *
 * @returns {{ok: boolean, text: string|null, why: string|null}}
 */
export function stampablePage(rel, bytes) {
  if (!isPagePath(rel)) {
    return {
      ok: false,
      text: null,
      why: `it is not a report page - the ${FIELD} field belongs in a ${PAGE_EXT} page, and a file that is not one is carried by git, never decoded and rewritten as characters`,
    };
  }
  const raw = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes == null ? [] : bytes);
  const text = raw.toString("utf8");
  const back = Buffer.from(text, "utf8");
  if (!back.equals(raw)) {
    let at = 0;
    const n = Math.min(back.length, raw.length);
    while (at < n && back[at] === raw[at]) at += 1;
    const byte = at < raw.length ? raw[at] : null;
    return {
      ok: false,
      text: null,
      why:
        `its bytes are not valid UTF-8 (byte ${at} is ${byte == null ? "missing" : `0x${byte.toString(16).padStart(2, "0")}`}), ` +
        `so rewriting it as text would replace it with U+FFFD and change the file`,
    };
  }
  return { ok: true, text, why: null };
}
// THE REPOSITORY'S OWN DECLARATION, for a repository whose docs carry no release line at all (queue row 1563).
// A page gate that answers "package.json in the tree being judged has no readable version" refuses EVERY page in a
// repository that has no package.json - IA/ai-pipeline-gui and IA/ai-development-factory are two, and three green
// landings went red on that sentence alone while every touched blob matched. The declaration is the repository
// speaking for itself:
//
//       { "releaseLine": false, "why": "this repository ships no versioned releases; its docs carry no release line" }
//
// and, for a repository whose number lives in no manifest the reader below knows, it may name one:
//
//       { "version": "2.4.1", "why": "the shared UI library's number lives in its build file" }
export const DECLARATION_FILE = ".landing-version.json";
const SEMVER = /^\d+\.\d+\.\d+$/;

// THE MANIFESTS A VERSION IS READ FROM, in the order a repository most likely keeps it. Reading the release line
// from "whatever manifest it does have" is what lets a Maven or Composer repository be judged at all; a file that
// does not exist is skipped, and a value that is not a version is skipped rather than guessed at.
const MANIFESTS = [
  { file: "package.json", read: (t) => jsonField(t, "version") },
  { file: "composer.json", read: (t) => jsonField(t, "version") },
  { file: "pom.xml", read: (t) => firstVersionTag(t) },
  { file: "gradle.properties", read: (t) => property(t, "version") },
  { file: "pyproject.toml", read: (t) => tomlVersion(t) },
  { file: "Cargo.toml", read: (t) => tomlVersion(t) },
  { file: "VERSION", read: (t) => t.trim() },
  { file: "version.txt", read: (t) => t.trim() },
];

function jsonField(text, key) {
  try {
    const doc = JSON.parse(text);
    return doc && typeof doc === "object" ? doc[key] : null;
  } catch {
    return null;
  }
}

function firstVersionTag(text) {
  // A Maven POM's <version> is the project's, and a child POM's first one can be its parent's: best effort, and the
  // sentence that records the source says which file answered, so a reader can check it.
  const m = /<version>\s*([^<\s]+)\s*<\/version>/i.exec(String(text || ""));
  return m ? m[1] : null;
}

function property(text, key) {
  const m = new RegExp(`^\\s*${key}\\s*[=:]\\s*(.+)$`, "m").exec(String(text || ""));
  return m ? m[1].trim().replace(/^["']|["']$/g, "") : null;
}

function tomlVersion(text) {
  // `version = "1.2.3"` under [project], [tool.poetry] or [package]; the first section that declares project
  // metadata wins, and a dependency's version line is never the answer.
  const lines = String(text || "").split("\n");
  let inProject = false;
  for (const line of lines) {
    const head = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (head) {
      inProject = /^(project|tool\.poetry|package)$/i.test(head[1].trim());
      continue;
    }
    if (!inProject) continue;
    const m = /^\s*version\s*=\s*"([^"]+)"/.exec(line);
    if (m) return m[1];
  }
  return null;
}

/** The file's text at `ref`, or null when that tree does not carry it. `ref` null reads the working tree. */
function fileAt(root, ref, rel) {
  if (ref) return git(root, ["show", `${ref}:${rel}`]);
  try {
    return readFileSync(path.join(root, rel), "utf8");
  } catch {
    return null;
  }
}

/** A version with the decorations that are not part of the release number taken off: `v1.2.3`, `1.2.3-SNAPSHOT`. */
function cleanVersion(value) {
  const raw = String(value == null ? "" : value).trim().replace(/^v(?=\d)/i, "");
  const bare = raw.replace(/[-+](?:SNAPSHOT|RELEASE|GA|FINAL|RC\d*|BETA\d*|ALPHA\d*)$/i, "");
  return bare || null;
}

/**
 * THE RELEASE LINE THE TREE DECLARES, and why: the version a page's claim is compared with. A manifest answers
 * first (see MANIFESTS); a repository with none may declare one in DECLARATION_FILE, or declare that its docs carry
 * no release line at all. The answer always carries its SOURCE and a sentence, so a receipt can say what it judged
 * against and why nothing was compared - never a silent skip.
 *
 * @returns {{version: string|null, source: string|null, declared: boolean, releaseLine: boolean, readable: boolean,
 *            why: string}}
 */
export function readReleaseLine(root, ref = null) {
  for (const manifest of MANIFESTS) {
    const text = fileAt(root, ref, manifest.file);
    if (text == null) continue;
    const version = cleanVersion(manifest.read(text));
    if (!version) continue;
    return {
      version,
      source: manifest.file,
      declared: true,
      releaseLine: true,
      readable: SEMVER.test(version),
      why: `${manifest.file} declares ${version}`,
    };
  }
  const text = fileAt(root, ref, DECLARATION_FILE);
  if (text != null) {
    let doc = null;
    try {
      doc = JSON.parse(text);
    } catch {
      doc = null;
    }
    const why = String((doc && doc.why) || "").trim();
    if (doc && doc.releaseLine === false) {
      return {
        version: null,
        source: DECLARATION_FILE,
        declared: true,
        releaseLine: false,
        readable: false,
        why: `${DECLARATION_FILE} declares this repository carries no release line${why ? ` - ${why}` : ""}`,
      };
    }
    const version = cleanVersion(doc && doc.version);
    if (version) {
      return {
        version,
        source: DECLARATION_FILE,
        declared: true,
        releaseLine: true,
        readable: SEMVER.test(version),
        why: `${DECLARATION_FILE} declares ${version}${why ? ` - ${why}` : ""}`,
      };
    }
    return {
      version: null,
      source: DECLARATION_FILE,
      declared: true,
      releaseLine: false,
      readable: false,
      why:
        `${DECLARATION_FILE} is present but names neither a version nor "releaseLine": false, so this repository's release line ` +
        `could not be read - write {"releaseLine": false, "why": "..."} or {"version": "x.y.z", "why": "..."}`,
    };
  }
  return {
    version: null,
    source: null,
    declared: false,
    releaseLine: false,
    readable: false,
    why:
      `no manifest in the tree being judged declares a version (looked for ${MANIFESTS.map((m) => m.file).join(", ")}) ` +
      `and ${DECLARATION_FILE} is absent, so there is no release line to compare a page's claim with`,
  };
}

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

// THE FIELD TAKEN BACK OUT (row 1579). A page the repository does not carry has no add commit, so no release ever
// carried it: the number it holds was written by a sweep, and the honest repair is to remove it rather than replace
// it with another guess. The whole line goes when the tag owned it, so the head is not left with a blank line where
// a claim was; a tag sharing a line with other markup loses only the tag.
export function removeClaim(html) {
  const text = String(html || "");
  if (!parseClaims(text).length) return { html: text, removed: false };
  // A FIELD ALONE ON ITS LINE TAKES THE WHOLE LINE, indentation included, so removing it never leaves the page with
  // a stray indent glued to the line that followed it (the landing writes the field as its own line).
  let out = text.replace(/^[ \t]*<meta\b[^>]*>[ \t]*(?:\r?\n)?/gim, (line) => {
    const name = attribute(line, "name");
    return name != null && name.trim().toLowerCase() === FIELD ? "" : line;
  });
  // A CLAIM sharing its line with other markup loses only the tag.
  out = out.replace(/<meta\b[^>]*>/gi, (tag) => {
    const name = attribute(tag, "name");
    return name != null && name.trim().toLowerCase() === FIELD ? "" : tag;
  });
  return { html: out, removed: out !== text };
}

// ---------- the pages, and the version tree they live in ----------

// EVERY page under the folder, at every depth. The `--ref` half has always read a tree recursively (ls-tree -r), so a
// working-tree read that stopped at the top level judged 554 of this repository's pages as 543 and left eleven pages
// in subdirectories unaccounted for. One walk, and the same list either way.
function htmlUnder(dir, rel, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const at = `${rel}/${entry.name}`;
    if (entry.isDirectory()) htmlUnder(path.join(dir, entry.name), at, out);
    else if (entry.name.toLowerCase().endsWith(".html")) out.push(at);
  }
  return out;
}

// EVERY PAGE AT A REF IN ONE GIT CALL (row 1694). The `--ref` half used to run one `git show` per page, and this
// repository carries more than a thousand of them: a read of another commit cost minutes and made a check of a
// landing receipt's tree unaffordable. `git cat-file --batch` answers every path in one process, and the pages are
// parsed from the same bytes `git show` would have printed.
function blobsAt(root, ref, paths) {
  const out = new Map();
  if (!paths.length) return out;
  let raw;
  try {
    raw = execFileSync("git", ["-C", root, "cat-file", "--batch"], {
      input: `${paths.map((p) => `${ref}:${p}`).join("\n")}\n`,
      maxBuffer: 256 * 1024 * 1024,
      timeout: 120000,
    });
  } catch {
    return out;
  }
  let at = 0;
  for (const rel of paths) {
    const nl = raw.indexOf(10, at);
    if (nl < 0) break;
    const header = raw.slice(at, nl).toString("utf8").trim();
    at = nl + 1;
    const m = /^([0-9a-f]+) blob (\d+)$/.exec(header);
    if (!m) {
      // `<ref>:<path> missing` - a path ls-tree listed but the batch could not read is an empty page, never a throw.
      out.set(rel, "");
      continue;
    }
    const size = Number(m[2]);
    out.set(rel, raw.slice(at, at + size).toString("utf8"));
    at += size + 1; // the newline cat-file writes after each object's bytes
  }
  return out;
}

function listPages(root, ref) {
  if (!ref) {
    const dir = path.join(root, REPORT_DIR);
    if (!existsSync(dir)) return [];
    return htmlUnder(dir, REPORT_DIR)
      .sort()
      .map((rel) => ({ path: rel, html: readFileSync(path.join(root, rel), "utf8") }));
  }
  const listed = lines(git(root, ["ls-tree", "-r", "--name-only", ref, "--", REPORT_DIR])).filter((p) => p.toLowerCase().endsWith(".html"));
  const blobs = blobsAt(root, ref, listed);
  return listed.map((p) => ({ path: p, html: blobs.get(p) || "" }));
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
  // A TREE WITHOUT package.json ANSWERS NULL, NEVER A THROW (queue row 1563). This read was an unguarded
  // readFileSync, so a repository with no package.json at all crashed the change-scope read before the release-line
  // rule ever ran - the second half of the same defect the versionless repositories exposed.
  const text = fileAt(root, ref, "package.json");
  if (text == null) return null;
  try {
    const v = JSON.parse(text).version;
    return v == null ? null : String(v).trim() || null;
  } catch {
    return null;
  }
}

// THE ADD COMMIT OF ONE PAGE, ASKED ONE PATH AT A TIME (row 1571). A folder-wide `git log --diff-filter=A -- docs/reports`
// is NOT the same question as the per-page `git log --diff-filter=A -1 -- <path>`: when both sides of a rename sit
// inside the pathspec, git pairs them, the commit's status is R, and --diff-filter=A drops it; asked about the one
// path, the source is outside the diff and the same commit reads as an A. boot-pass-live-answer-3.58.0.html is such a
// page - 23f7f804 renamed it from boot-pass-live-answer-3.56.0.html - and the folder scan answered "no commit adds it
// yet" for a page git's own query resolves, and whose tags (v3.58.0, v3.59.0) carry it. The per-page query IS the
// resolver, the whole resolver: there is no folder scan beside it to disagree with it, and a page no commit adds
// still answers null.
const addQuery = (rel) => `git log --diff-filter=A -1 --format=%H -- ${rel}`;
export function addOf(root, rel, ref = "HEAD", cache = new Map()) {
  const key = `${ref}\u0000${rel}`;
  if (cache.has(key)) return cache.get(key);
  const out = git(root, ["log", "--diff-filter=A", "-1", "--format=%H", ref, "--", rel]);
  const line = out ? out.split("\n")[0].trim() : "";
  const add = /^[0-9a-f]{40}$/.test(line) ? line : null;
  cache.set(key, add);
  return add;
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

// ---------- the landing that wrote a page, named (row 1694) ----------

// THE BUMP COMMIT IS THE ONE SENTENCE A LANDING SIGNS. Every landing writes its number in a commit subject
// `chore: <version> - the version this landing carries` (tools/land-version.mjs's bumpSubject). When the tag that
// landing made is not on the base any more - the 3.79.4 collision, where the bump landed and the tag did not - that
// subject is the only trace back to the landing whose page went stale, so an inherited finding names it.
const BUMP_SUBJECT = /^chore:\s*(\d+\.\d+\.\d+)\s+-\s+/;

// The base's first-parent commits that declare a number, newest first, read ONCE per release index. Only asked for when
// an inherited finding needs a name, so a folder of agreeing pages pays nothing for it.
function bumpCommits(root, index) {
  if (!index) return [];
  if (index.bumpCommits !== undefined) return index.bumpCommits;
  index.bumpCommits = [];
  for (const line of lines(git(root, ["log", "--first-parent", "--format=%H%x09%s", index.base]))) {
    const tab = line.indexOf("\t");
    if (tab < 0) continue;
    const m = BUMP_SUBJECT.exec(line.slice(tab + 1).trim());
    if (m) index.bumpCommits.push({ sha: line.slice(0, tab), version: m[1] });
  }
  return index.bumpCommits;
}

// The commit on the base's first-parent chain that first declared `version`, or null. The log is newest-first, so the
// last match is the first one. A version is declared once per release; the walk is over the base, not the branch.
function declaredAt(root, index, version) {
  let found = null;
  for (const bump of bumpCommits(root, index)) if (bump.version === version) found = bump.sha;
  return found;
}

// EVERY FACT AN INHERITED LINE NEEDS, asked of git once per page: the commit that added it, the release whose tag
// carries that commit, and the landing that wrote the number the page claims (its bump commit, and whether a tag
// names that number at all). A page the page's own landing never tagged is exactly the row-1694 shape, and the
// sentence says so rather than accusing the page.
function pageOwner(root, rel, claim, index, adds, ref = "HEAD") {
  const addedAt = addOf(root, rel, ref, adds);
  const release = addedAt && index ? releaseCarrying(root, index, addedAt) : null;
  const declared = claim && SEMVER.test(String(claim)) ? declaredAt(root, index, claim) : null;
  const named = claim && SEMVER.test(String(claim)) && refExists(root, `v${claim}`) ? `v${claim}` : null;
  return { addedAt, release, declaredAt: declared, claimedTag: named };
}

// THE LINE FOR A PAGE THIS CHANGE DOES NOT TOUCH, in the wording rows 1669 and 1685 gave the other gates: the finding
// is real, it is named WITH the landing that owns it, and it says in the same sentence that it is not this branch's.
function inheritedSentence(path, claim, real, tag, commit, owner) {
  const cameIn = owner.addedAt ? `the page was added at ${short(owner.addedAt)}` : "git carries no commit that adds the page";
  const wrote =
    owner.declaredAt == null
      ? ""
      : `, under the number ${claim} its landing wrote at ${short(owner.declaredAt)}${owner.claimedTag ? ` (${owner.claimedTag})` : ", which no release tag names"}`;
  return (
    `${path} claims ${claim}, but the release that carries it is ${real} (${tag} at ${short(commit)}) - inherited: ` +
    `${cameIn}${wrote}, and this change does not touch the page, so it is not this branch's to repair; ` +
    `node tools/report-landing-version.mjs --repair restores the release that first carried it`
  );
}

// ---------- what this change adds, and whether it writes the number ----------

function changedPages(root, base, ref) {
  const none = { added: new Set(), touched: new Set(), writesVersion: false, readable: false, onBase: null };
  if (!base) return none;
  const target = ref || "HEAD";
  const onBase = basePageSet(root, base);
  const added = new Set(lines(git(root, ["diff", "--diff-filter=A", "--name-only", `${base}...${target}`, "--", REPORT_DIR])));
  const touched = new Set(lines(git(root, ["diff", "--name-only", `${base}...${target}`, "--", REPORT_DIR])));
  // A PAGE THE BASE ALREADY CARRIES IS NOT ADDED BY THIS CHANGE (row 1807). The diff says "added" because the merge
  // base does not hold the page, and on a branch that stands behind the base that is a statement about the branch's
  // position, not about the merge: the base holds the page, and merging this branch onto the base adds nothing. Two
  // readings follow, and the second is the honest one for a landing that went in by squash - the base's copy and this
  // tree's copy are the same bytes, so this change does not touch the page either, and the page keeps its release.
  for (const p of [...added]) {
    if (!onBase.has(p)) continue;
    added.delete(p);
    if (blobAt(root, base, p) === blobAt(root, target, p)) touched.delete(p);
  }
  // A page on disk that HEAD's tree does not carry is added by this change even when the host's ignore file hides it
  // from git status: the index is not the evidence, the tree is (test/reports-are-tracked.test.js). A page HEAD DOES
  // carry is only touched when the diff says so - the landing's write must never reach a page this change does not
  // carry, and a page from an earlier release declares the release that carried it, not this one. A page the BASE
  // carries is not this change's at all: it is the base's copy sitting in a tree that stands behind it (row 1807).
  if (!ref) {
    const inHead = new Set(lines(git(root, ["ls-tree", "-r", "--name-only", "HEAD", "--", REPORT_DIR])));
    for (const p of htmlUnder(path.join(root, REPORT_DIR), REPORT_DIR)) {
      if (inHead.has(p)) continue;
      if (onBase.has(p)) continue;
      touched.add(p);
      added.add(p);
    }
  }
  const baseVersion = ref ? treeVersion(root, base) : versionAt(root, base);
  const here = treeVersion(root, ref);
  const writesVersion = Boolean(baseVersion && here && baseVersion !== here);
  return { added, touched, writesVersion, readable: true, baseVersion, here, onBase };
}

// ---------- the number this landing will write ----------

// THE VERSION A LANDING WRITES IS A DECISION, NOT A FIELD READ (row 1582). A branch cut from main and left alone
// still declares main's number, so "package.json in the tree being judged" answers the BASE's version to a change
// that has not bumped - and a page that honestly predicts the next minor is refused against a number nobody is
// about to write. The lander already knows the answer before the merge (readTakeover, tools/land-version.mjs): the
// level is the branch's own judgement and the number is the next free one above the base's. This asks the same two
// questions of the same functions, so the gate and the landing cannot name different numbers.
//
// IT ANSWERS NOTHING OUTSIDE A LANDING: another ref's tree (its release already happened, so its tag is the
// authority), no base, or a tree that IS the base (a released tree, whose package.json is the last release's).
// `given` is the lander's own answer, passed when it has already read it, and it always wins.
export function landingNumberFor({ root = process.cwd(), baseRef = null, ref = null, given = null } = {}) {
  if (given != null && SEMVER.test(String(given))) return { version: String(given), why: "the number the lander read for this merge" };
  if (ref) return { version: null, why: `the tree judged is ${ref}, whose landing already happened, so its tags are the authority` };
  if (!baseRef) return { version: null, why: "no base ref, so no landing could be compared" };
  const head = git(root, ["rev-parse", "HEAD"]);
  const baseCommit = git(root, ["rev-parse", baseRef]);
  if (!head || !baseCommit) return { version: null, why: `HEAD or ${baseRef} cannot be read, so no landing could be compared` };
  if (head === baseCommit) return { version: null, why: `this tree is ${baseRef} itself, so no landing is in flight and its own number is the release's` };
  const branchVersion = treeVersion(root, null);
  const baseVersion = versionAt(root, baseRef);
  if (!branchVersion || !baseVersion) return { version: null, why: `package.json cannot be read on both HEAD and ${baseRef}, so no landing could be compared` };
  const cutBase = git(root, ["merge-base", "HEAD", baseRef]);
  const cutVersion = cutBase ? versionAt(root, cutBase) : null;
  const suggestion = suggestLevel({ root });
  const choice = levelChoice({ branchVersion, cutVersion, suggested: suggestion.level, baseRef });
  if (!choice.level) return { version: null, why: choice.why };
  const next = versionFor({ targetVersion: baseVersion, level: choice.level, tags: [], blocked: (v) => releasedAt(root, baseRef, v), baseRef });
  if (!next.ok) return { version: null, why: next.why };
  return { version: next.version, level: choice.level, source: choice.source, why: `${choice.why}; the landing writes ${next.version}` };
}

// A number a RELEASE already holds on the base is skipped by the lander (tools/land-pr.mjs's `blocked`), and a tag
// another branch claimed but has not landed is a draft, not a release: skipping a draft would make this gate expect a
// number no landing in the lane will write.
function releasedAt(root, baseRef, version) {
  const commit = git(root, ["rev-parse", "--verify", "--quiet", `v${version}^{commit}`]);
  return Boolean(commit) && isAncestor(root, commit, baseRef);
}

function isAncestor(root, commit, ref) {
  return git(root, ["merge-base", "--is-ancestor", commit, ref]) !== null;
}

// ---------- the pages the change itself carries ----------

// WHAT THE BASE CARRIES, ASKED OF THE BASE'S OWN TREE (row 1807). "Added by this change" is a claim about the MERGE,
// and the merge writes onto the base: a page the base already carries is not new to it, whatever the branch's diff
// says. A landing that went in by squash leaves exactly that shape - the branch still holds its own add commit, with
// a sha the base has never seen, so `git diff --diff-filter=A base...HEAD` reports the page as ADDED on a branch that
// only stands behind - and the check refused the landing for a page main carried (row 1799 and row 1738 each lost a
// landing to it). The question is asked once, of the base's tree, and never of the branch's position.
function basePageSet(root, base) {
  if (!base) return null;
  return new Set(lines(git(root, ["ls-tree", "-r", "--name-only", base, "--", REPORT_DIR])).filter((p) => p.toLowerCase().endsWith(".html")));
}

// The blob one path holds on one ref, or null when the ref does not carry it.
function blobAt(root, ref, rel) {
  if (!ref) return null;
  return git(root, ["rev-parse", "--verify", "--quiet", `${ref}:${rel}`]) || null;
}

// THE SWEEP'S CANDIDATE SET, AND THE ONLY ONE (row 1579). The pages this change ADDS - git's own diff,
// --diff-filter=A, base...HEAD - and nothing else. Not every page in the folder, and not every page the change
// EDITS: a page's landing-version names the release that FIRST carried THAT page, so the only page a landing may
// stamp is one it is the first to carry. A page the change merely touches keeps the number it landed as, which is
// the rule the check reads back (the position of the page's ADD commit, releaseCarrying below).
//
// AND A PAGE THE BASE ALREADY CARRIES IS NOT ONE THIS CHANGE ADDS (row 1807): the merge writes onto the base, where
// the page - and the release that carried it - already exist, so a diff add against a branch that stands behind the
// base is the base's page twice, not a new page.
export function landingPages(root, baseRef, ref = "HEAD") {
  if (!baseRef) return [];
  const target = ref || "HEAD";
  const onBase = basePageSet(root, baseRef);
  return lines(git(root, ["diff", "--diff-filter=A", "--name-only", `${baseRef}...${target}`, "--", REPORT_DIR]))
    .filter((p) => p.toLowerCase().endsWith(".html"))
    .filter((p) => !onBase.has(p))
    .filter((p) => git(root, ["cat-file", "-e", `${target}:${p}`]) !== null)
    .sort();
}

// ---------- the check ----------

export function checkReportVersions({ root = process.cwd(), ref = null, base = null, limit = 20, landingVersion = null, noReleaseLine = false } = {}) {
  const baseRef = resolveBase(root, base);
  if (base && !baseRef) {
    return { ok: false, code: 2, error: `the base ${base} cannot be read, so no change could be compared`, claims: [], findings: [], printed: [] };
  }
  // THE RELEASE LINE, AND THE MODE THE PAGES ARE JUDGED IN (queue row 1563). A repository with no version at all is
  // no longer a code 2 "nothing could be judged": its pages are still read for an ambiguous, unreadable or
  // unprovable claim, and the answer carries the mode, the source of the number and the sentence that says why no
  // release could be compared. A repository WITH a number is judged exactly as before.
  const releaseLine = readReleaseLine(root, ref);
  const version = releaseLine.version;
  const mode = !version ? "no-release-line" : releaseLine.readable ? "release" : "unreadable-version";
  const declaredBy = mode === "release" || mode === "unreadable-version" ? "manifest" : releaseLine.source === DECLARATION_FILE ? "file" : noReleaseLine ? "flag" : "none";
  const releaseWhy =
    mode === "release"
      ? `${releaseLine.why}; a page's claim is compared with the release that carries it, or with the number this landing will write`
      : `${releaseLine.why}; the pages were judged for an ambiguous, unreadable or unprovable claim instead, because there is no release line to compare one with` +
        (noReleaseLine && mode === "no-release-line" ? " (the caller declared --no-release-line, and this receipt records it)" : "");
  const pages = listPages(root, ref);
  // THE NUMBER THIS LANDING WILL WRITE, not the number the branch happens to declare (row 1582). The lander passes
  // its own answer; a check run before the lander derives it from the branch's judgement, and outside a landing
  // (another ref, no base, the base's own tree) it answers nothing and the tree's number stays the comparandum.
  const landing = landingNumberFor({ root, baseRef, ref, given: landingVersion });
  const carriedPages = landing.version ? new Set(landingPages(root, baseRef, ref || "HEAD")) : null;
  // Built on FIRST USE, not up front: a tree whose pages declare nothing (the state of this repository when the
  // gate was added) must not pay the history walk that only a declared claim needs. The gate's fixed cost is what
  // every landing pays, and 500 pages of prose are not evidence.
  // THE ADD COMMIT IS ASKED OF ONE PAGE AT A TIME (row 1571), and only for a page that declares a claim: the gate's
  // fixed cost must stay off a folder of prose. The map is this call's own, so one repository's page path never
  // answers for another's (a fixture and this checkout both hold docs/reports/the-report.html).
  const adds = new Map();
  let indexCache;
  const index = () => {
    if (indexCache === undefined) indexCache = baseRef ? releaseIndex(root, baseRef) : null;
    return indexCache;
  };
  const changed = changedPages(root, baseRef, ref);
  // WHOSE PAGE IT IS (row 1694). With a base to compare against, a page this change adds or edits is this branch's,
  // and anything else under docs/reports is the base's - named as inherited, never counted as this branch's failure.
  // With no base, the distinction cannot be made, so every claim stays the refusal it was: "inherited" is a claim
  // about the base, and a check that could not read the base has not made it.
  const touchable = changed.readable;
  const ownedPage = (rel) => !touchable || changed.added.has(rel) || changed.touched.has(rel);
  const findings = [];
  const claims = [];

  // The inherited line for one page, in the rows-1669/1685 wording: the release that carries it, the landing that
  // wrote the number it claims, and the sentence that this branch does not touch it.
  const inheritedFor = (page, base, claim) => {
    // The page's add commit - and so the release that carried it - belongs to whoever carries the page: the base,
    // when the base has it (row 1807), and this tree only for a page the base has never seen.
    const ownerRef = changed.onBase && changed.onBase.has(page.path) ? baseRef : ref || "HEAD";
    const owner = pageOwner(root, page.path, claim, index(), adds, ownerRef);
    const release = owner.release || base;
    return {
      ...base,
      inherited: true,
      real: release ? release.version : base.real,
      tag: release ? release.tag || release.name : null,
      commit: release ? release.commit : null,
      owner: {
        addedAt: owner.addedAt,
        declaredAt: owner.declaredAt,
        claimedTag: owner.claimedTag,
        release: release ? release.name || release.tag : null,
      },
      message: release
        ? inheritedSentence(page.path, claim, release.version, release.name || release.tag, release.commit, owner)
        : `${page.path} claims ${claim}, and no release carries the page - inherited: this change does not touch it, so it is not this branch's to repair; node tools/report-landing-version.mjs --repair names it`,
    };
  };

  for (const page of pages) {
    const parsed = parseClaims(page.html);
    const owned = ownedPage(page.path);
    if (parsed.length > 1) {
      const message = owned
        ? `${page.path} ${changed.added.has(page.path) ? "is added by this change" : "is touched by this change"} and carries ${parsed.length} ${FIELD} fields (${parsed.map((c) => `"${c.version}"`).join(", ")}) - one page declares one release`
        : `${page.path} carries ${parsed.length} ${FIELD} fields (${parsed.map((c) => `"${c.version}"`).join(", ")}) - inherited: this change does not touch the page, and a page with two claims has no single release for --repair to restore`;
      findings.push({ kind: "ambiguous", path: page.path, inherited: !owned, message });
      continue;
    }
    if (!parsed.length) {
      // The one rule that does not need the page's cooperation: a page added by a change that spends a number must
      // say which number it spends. A docs-only change is exempt - the page cannot know the release that will carry
      // it, and the landing that does know writes the field then. A repository with no release line has no number
      // for the page to declare, so the rule does not apply there either (queue row 1563).
      if (mode === "release" && changed.added.has(page.path) && changed.writesVersion) {
        findings.push({
          kind: "undeclared",
          path: page.path,
          inherited: false,
          suggested: landing.version || version,
          message:
            `${page.path} is added by this change, which writes the version line (${changed.baseVersion} -> ${landing.version || version}), ` +
            `and carries no ${FIELD} field - add ${landingField(landing.version || version)} to its head; the landing rewrites it if the number moves`,
        });
      }
      continue;
    }
    const claim = parsed[0];
    if (!SEMVER.test(claim.version)) {
      const message = owned
        ? `${page.path} declares ${FIELD} "${claim.version}", which is not a <major>.<minor>.<patch> release - ` +
          `the field names the release this page ships in, so it cannot be a build, a range or a word`
        : `${page.path} declares ${FIELD} "${claim.version}", which is not a <major>.<minor>.<patch> release - inherited: ` +
          `this change does not touch the page, so it is not this branch's to repair (node tools/report-landing-version.mjs --repair ` +
          `removes a field no release can back)`;
      findings.push({ kind: "unreadable", path: page.path, inherited: !owned, claimed: claim.version, message });
      continue;
    }
    // A REPOSITORY WITH NO RELEASE LINE CANNOT JUDGE A CLAIM, AND SAYS SO (queue row 1563). The page is still read,
    // and a page that declares a release the repository cannot back is named rather than passed in silence: "the
    // manifest is absent" must never become "every claim is fine". This finding is about the REPOSITORY, not about a
    // page's landing: there is no release anywhere to be the page's, so it stays a refusal in either ownership.
    if (mode !== "release") {
      findings.push({
        kind: "unverified",
        path: page.path,
        inherited: false,
        claimed: claim.version,
        message:
          `${page.path} claims ${claim.version}, but ${releaseLine.why}, so no release can be compared with it - ` +
          `remove the ${FIELD} field, or give this repository a release line (${MANIFESTS.map((m) => m.file).join(", ")}, or ${DECLARATION_FILE})`,
      });
      continue;
    }
    // A PAGE THE BASE ALREADY CARRIES KEEPS THE BASE'S RELEASE (row 1807). The release that first carried the page is
    // a fact about the base, so it is asked of the base: the branch's own copy of that add commit can be a different
    // object (a squash landing leaves exactly that, and asking the branch resolves to no release at all), and the page
    // was then judged against the number this landing will write and refused for a page main already carries.
    const onBasePage = Boolean(changed.onBase && changed.onBase.has(page.path));
    const add = addOf(root, page.path, onBasePage ? baseRef : ref || "HEAD", adds);
    const release = add ? releaseCarrying(root, index(), add) : null;
    // A PAGE THIS LANDING IS THE FIRST TO CARRY IS JUDGED AGAINST THE NUMBER IT WILL WRITE (row 1582). The branch's
    // package.json is not that number when the branch left the bump to the lander: it still declares the base's,
    // and a feat commit whose page names the next minor is the change working, not the page lying.
    const carriedHere = Boolean(!release && carriedPages && carriedPages.has(page.path));
    const real = release ? release.version : carriedHere ? landing.version : version;
    const source = release
      ? `the release that carries it, ${release.name} at ${short(release.commit)}`
      : carriedHere
        ? "the number this landing will write"
        : "the number this tree declares, with no release carrying the page yet";
    claims.push({ path: page.path, claimed: claim.version, real, tag: release ? release.name : null, landing: carriedHere, inherited: !owned, ok: claim.version === real });
    if (claim.version === real) continue;
    const bare = {
      kind: "mismatch",
      path: page.path,
      claimed: claim.version,
      real,
      tag: release ? release.name : null,
      commit: release ? release.commit : null,
      landing: carriedHere,
    };
    if (!owned) {
      // THE PAGE BELONGS TO AN EARLIER LANDING: named, with its owner, and never this branch's refusal (row 1694).
      findings.push(inheritedFor(page, bare, claim.version));
      continue;
    }
    findings.push({
      ...bare,
      inherited: false,
      message: carriedHere
        ? `${page.path} claims ${claim.version}, but this landing will write ${real} - this change ${changed.added.has(page.path) ? "adds" : "touches"} the page`
        : `${page.path} claims ${claim.version}, but the version it landed as is ${real} (${source}) - this change ${changed.added.has(page.path) ? "adds" : "touches"} the page`,
    });
  }

  const ownedFindings = findings.filter((f) => !f.inherited);
  const inheritedFindings = findings.filter((f) => f.inherited);
  const shown = limit > 0 ? ownedFindings.slice(0, limit) : ownedFindings;
  return {
    ok: ownedFindings.length === 0,
    code: ownedFindings.length ? 1 : 0,
    ref: ref || "the working tree",
    base: baseRef,
    version,
    mode,
    releaseLine: mode === "release",
    versionSource: releaseLine.source,
    declaredBy,
    why: releaseWhy,
    landingVersion: landing.version || null,
    landingWhy: landing.why || null,
    carried: carriedPages ? carriedPages.size : null,
    pages: pages.length,
    claimed: claims.length,
    inFlight: claims.filter((c) => !c.tag).length,
    claims,
    findings,
    owned: ownedFindings,
    inherited: inheritedFindings,
    printed: shown,
    more: ownedFindings.length - shown.length,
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

// ---------- the repair: what the gate names, resolved against git ----------

// THE ONE QUESTION WITH AN ANSWER. A page's landing version is the release whose commit FIRST carried the page, so the
// repair asks git for the commit that added it and for the v-tags whose commits carry that add; the first of those in
// the base's own order is the release the page shipped in. A page git does not carry has no add commit and no
// release: its field is REMOVED. Nothing is written from a guess, and a page whose release cannot be resolved is
// reported rather than given a number.
export function repairLandingVersions({ root = process.cwd(), base = null, ref = null, apply = true } = {}) {
  if (ref) {
    return { ok: false, error: "repair writes this working tree; it cannot repair another ref's files", applied: false, repaired: [], removed: [], unresolved: [], agreed: [], pages: 0 };
  }
  const read = checkReportVersions({ root, ref, base, limit: 0 });
  if (read.code === 2) {
    return { ok: false, error: read.error, applied: false, repaired: [], removed: [], unresolved: [], agreed: [], pages: 0 };
  }
  const carried = carriedPaths(root);
  const adds = new Map();
  const index = read.base ? releaseIndex(root, read.base) : null;
  const repaired = [];
  const removed = [];
  const unresolved = [];
  const agreed = [];
  for (const finding of read.findings) {
    // A page with TWO claims has no single release to restore, and a page with NO field is not this repair's (the
    // landing writes that one). Both are left for a person, and the check keeps naming them.
    if (finding.kind === "ambiguous" || finding.kind === "undeclared") continue;
    const rel = finding.path;
    const add = addOf(root, rel, "HEAD", adds);
    const query = add
      ? `${addQuery(rel)} -> ${short(add)}`
      : `${addQuery(rel)} -> no commit adds it`;
    if (!carried.has(rel)) {
      const file = path.join(root, rel);
      if (!existsSync(file)) {
        unresolved.push({ path: rel, claimed: finding.claimed || null, why: "it is neither in the index nor on disk, so no commit and no release carries it", query });
        continue;
      }
      const judged = stampablePage(rel, readFileSync(file));
      if (!judged.ok) {
        unresolved.push({ path: rel, claimed: finding.claimed || null, why: judged.why, query });
        continue;
      }
      const out = removeClaim(judged.text);
      if (apply && out.removed) writeFileSync(file, out.html);
      removed.push({
        path: rel,
        claimed: finding.claimed || null,
        why: "no commit in HEAD carries it, so no release ever carried it, and the field is removed rather than given a number",
        query,
      });
      continue;
    }
    if (!add) {
      unresolved.push({ path: rel, claimed: finding.claimed || null, why: "it is in the index but no commit adds it yet, so the release that carries it cannot be resolved", query });
      continue;
    }
    const release = releaseCarrying(root, index, add);
    if (!release) {
      unresolved.push({ path: rel, claimed: finding.claimed || null, why: `no v<major>.<minor>.<patch> tag carries ${short(add)}, the commit that adds it`, query });
      continue;
    }
    const contains = lines(git(root, ["tag", "--contains", add])).sort();
    const answer = `${query}; git tag --contains ${short(add)} -> ${contains.length ? contains.join(", ") : "none"}; first on ${read.base} is ${release.name}`;
    if (finding.claimed === release.version) continue;
    // A NUMBER THAT IS CORRECT FOR ANOTHER RELEASE IS NOT A LICENCE TO REWRITE THIS PAGE (row 1694): the page's own
    // release is asked of its own add commit, so a claim that names a real release which does NOT carry this page is
    // the wrong number FOR THIS PAGE and is rewritten - while a page the claim's release does carry was skipped
    // above, untouched. The line says which of the two happened.
    const claimedIsRelease =
      finding.claimed && SEMVER.test(String(finding.claimed)) && refExists(root, `v${finding.claimed}`) ? `v${finding.claimed}` : null;
    if (apply) {
      const file = path.join(root, rel);
      const judged = stampablePage(rel, readFileSync(file));
      if (!judged.ok) {
        unresolved.push({ path: rel, claimed: finding.claimed || null, why: judged.why, query: answer });
        continue;
      }
      const out = writeClaim(judged.text, release.version);
      if (out.changed) writeFileSync(file, out.html);
    }
    repaired.push({
      path: rel,
      claimed: finding.claimed || null,
      version: release.version,
      tag: release.name,
      commit: release.commit,
      inherited: Boolean(finding.inherited),
      claimedRelease: claimedIsRelease,
      why: claimedIsRelease
        ? `${claimedIsRelease} is a release of its own and it does not carry this page, so its number belongs to another page - ${release.name} is the release that first carried this one`
        : `${release.name} is the first release whose commit carries the page`,
      query: answer,
    });
  }
  // THE PAGES THAT ALREADY AGREE ARE ANSWERED TOO, with the same git question and answer, so a repair run on a clean
  // tree still shows that each claim is the release whose commit first carried the page - not a silence a reader has
  // to trust.
  const seen = new Set(repaired.map((r) => r.path));
  for (const claim of read.claims) {
    if (!claim.ok || seen.has(claim.path)) continue;
    const add = addOf(root, claim.path, "HEAD", adds);
    if (!add) continue;
    const release = releaseCarrying(root, index, add);
    if (!release || release.version !== claim.claimed) continue;
    const contains = lines(git(root, ["tag", "--contains", add])).sort();
    agreed.push({
      path: claim.path,
      claimed: claim.claimed,
      version: release.version,
      tag: release.name,
      commit: release.commit,
      // THE PAGE THE REPAIR REFUSES TO TOUCH: it already names the release that first carried it, so its number is
      // that release's - never this tree's, never another page's (row 1694).
      why: `its claim is the release that first carried it, so the repair leaves it alone even where another page in this tree names another release`,
      query: `git log --diff-filter=A -1 --format=%H -- ${claim.path} -> ${short(add)}; git tag --contains ${short(add)} -> ${contains.length ? contains.join(", ") : "none"}; first on ${read.base} is ${release.name}`,
    });
  }
  return {
    ok: true,
    applied: Boolean(apply),
    base: read.base,
    pages: read.pages,
    findings: read.findings.length,
    repaired,
    removed,
    unresolved,
    agreed: agreed.sort((a, b) => a.path.localeCompare(b.path)),
  };
}

// ---------- the landing step's write ----------

// Rewrite the field in the pages this change ADDS. Called by tools/land-pr.mjs inside the bump commit, so the commit
// the release tag anchors carries the same number the page declares. It writes only what the landing knows: the
// version it is landing, never a guess at a future one.
//
// AND IT WRITES ONLY WHAT THE REPOSITORY CARRIES, AND ONLY WHAT THE LANDING CARRIES. The candidate list is a
// caller's own page list or git's diff of the pages it adds (landingPages above) - never a readdir of docs/reports.
// Every candidate is still checked against the index before a byte is written: a path git does not hold is skipped,
// counted and said in one line, so a caller that names a private copy is answered rather than obeyed.
export function writeLandingVersions({ root = process.cwd(), version, base = null, ref = null, only = null } = {}) {
  if (!SEMVER.test(String(version || ""))) {
    return { ok: false, error: `--write needs a <major>.<minor>.<patch> version (got: ${JSON.stringify(version)})`, changed: [], added: [], kept: [], foreign: [], skipped: [], refused: [], note: null };
  }
  if (ref) return { ok: false, error: "--write writes this working tree; it cannot write another ref's files", changed: [], added: [], kept: [], foreign: [], skipped: [], refused: [], note: null };
  const baseRef = resolveBase(root, base);
  // A CALLER THAT KNOWS WHICH PAGES THIS LANDING CARRIED SAYS SO, INCLUDING WHEN THE ANSWER IS "NONE": an empty list
  // is a landing with no report page and writes nothing, never "the list was empty, so read the folder". Without a
  // list the change's OWN diff answers - the pages it adds - and the FOLDER IS NEVER READ (row 1579: reading it is
  // how the 3.53.1 landing stamped 20 private copies of pages from November with its own number).
  if (!only && !baseRef) {
    return {
      ok: false,
      error: "the base cannot be read, so the pages this change adds cannot be named - pass --base, or repair the stamped pages with --repair",
      changed: [],
      added: [],
      kept: [],
      foreign: [],
      skipped: [],
      refused: [],
      note: null,
    };
  }
  const touched = only ? new Set(only) : new Set(landingPages(root, baseRef, "HEAD"));
  const carried = carriedPaths(root);
  const changedFiles = [];
  const addedFiles = [];
  const kept = [];
  const foreign = [];
  const skipped = [];
  // A FILE THIS PASS MAY NOT REWRITE, NAMED WITH ITS REASON AND LEFT BYTE-IDENTICAL (row 1770). It is not the same
  // finding as `skipped` (a path git does not carry) or `foreign` (a page another release owns): these are candidates
  // the caller named - or the merge's own diff named - that are not text, and the answer is that nothing was written.
  const refused = [];
  // THE RELEASE INDEX IS BUILT ON FIRST USE AND ONLY WHEN A PAGE IS NAMED (row 1694): a landing with no report page
  // pays nothing for it, and the folder is never read either way. It answers one question per candidate - does a
  // RELEASE already carry this page? - before a byte is written.
  const adds = new Map();
  let indexCache;
  let indexBuilt = false;
  const index = () => {
    if (!indexBuilt) {
      indexBuilt = true;
      indexCache = baseRef ? releaseIndex(root, baseRef) : null;
    }
    return indexCache;
  };
  for (const rel of [...touched].sort()) {
    const file = path.join(root, rel);
    if (!existsSync(file)) continue;
    if (!carried.has(rel)) {
      skipped.push(rel);
      continue;
    }
    // THE TWO GUARDS, IN THIS ORDER (row 1770): the path must be a page, and its BYTES must survive a UTF-8 round
    // trip. Read with no encoding - a decoded string has already thrown away the answer - and a file that fails
    // either test is named in `refused` and left exactly as it was on disk. This is the write that corrupted three
    // PNG captures into `EF BF BD 50 4E 47` and grew them 78 percent; it can no longer reach a file that is not text.
    const raw = readFileSync(file);
    const judged = stampablePage(rel, raw);
    if (!judged.ok) {
      refused.push({ path: rel, why: judged.why });
      continue;
    }
    const before = judged.text;
    const claims = parseClaims(before);
    // A PAGE A RELEASE ALREADY CARRIES IS NEVER RESTAMPED (row 1694). The release's number is the page's first
    // release - the claim a reader follows from the tag - so rewriting it to THIS landing's number would make it
    // name a release that never carried it. The page is named and left byte-identical; a page whose claim is not
    // that release's is left for --repair, which restores the release that first carried it.
    const add = addOf(root, rel, "HEAD", adds);
    const release = add ? releaseCarrying(root, index(), add) : null;
    if (release && release.version !== String(version)) {
      if (claims.length === 1 && claims[0].version === release.version) {
        kept.push({ path: rel, version: release.version, tag: release.name, commit: release.commit, why: "it names the release that carries it, and this landing's number is another release's" });
      } else {
        foreign.push({
          path: rel,
          claimed: claims.length ? claims[0].version : null,
          version: release.version,
          tag: release.name,
          commit: release.commit,
          why: `${release.name} carries the page, so its number is the page's, not ${version} - node tools/report-landing-version.mjs --repair rewrites it`,
        });
      }
      continue;
    }
    const out = writeClaim(before, String(version));
    if (!out.changed) {
      kept.push({ path: rel, version: String(version), tag: release ? release.name : null, why: "it already names the number this landing writes" });
      continue;
    }
    writeFileSync(file, out.html);
    (out.existed ? changedFiles : addedFiles).push(rel);
  }
  return {
    ok: true,
    version: String(version),
    changed: changedFiles,
    added: addedFiles,
    kept,
    foreign,
    skipped,
    refused,
    note: skipped.length ? skippedNote(root, skipped) : null,
  };
}

// ---------- the landing's own confirmation, after its write ----------

// WRITE, THEN CONFIRM (row 1694). The write above is what puts the landing's number into the pages the landing adds;
// this is the reading that says whether it took, asked after the version step has written and tagged. For every page
// the landing carried it resolves the same two facts the check resolves - the release whose tag carries the page, else
// the number this landing writes - and answers "confirmed" only when the page's field is that number. It writes
// NOTHING: a page a landing did not just write is either already right or belongs to another release, and neither is
// a reason for a post-merge rewrite. It is the lander's own line, printed with the landing's steps.
export function confirmLandingVersions({ root = process.cwd(), version, base = null, pages = [], ref = null } = {}) {
  const answer = { ok: false, version: String(version || ""), confirmed: [], wrong: [], missing: [] };
  if (!SEMVER.test(answer.version)) {
    answer.error = `confirm needs a <major>.<minor>.<patch> version (got: ${JSON.stringify(version)})`;
    return answer;
  }
  const baseRef = resolveBase(root, base);
  const adds = new Map();
  const index = baseRef ? releaseIndex(root, baseRef) : null;
  for (const rel of [...new Set(pages || [])].sort()) {
    if (!String(rel).toLowerCase().endsWith(".html")) continue;
    const file = path.join(root, rel);
    if (!existsSync(file)) {
      answer.missing.push(rel);
      continue;
    }
    const claims = parseClaims(readFileSync(file, "utf8"));
    const add = addOf(root, rel, ref || "HEAD", adds);
    const release = add && index ? releaseCarrying(root, index, add) : null;
    const expected = release ? release.version : answer.version;
    const claimed = claims.length === 1 ? claims[0].version : null;
    if (claimed === expected) {
      answer.confirmed.push({ path: rel, version: expected, tag: release ? release.name : null });
      continue;
    }
    answer.wrong.push({ path: rel, claimed, real: expected, tag: release ? release.name : null, commit: release ? release.commit : null });
  }
  answer.ok = answer.wrong.length === 0 && answer.missing.length === 0;
  return answer;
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
  const add = addOf(root, repoRel, "HEAD");
  const release = add ? releaseCarrying(root, index, add) : null;
  const version = treeVersion(root, null);
  const landing = landingNumberFor({ root, baseRef });
  const carried = Boolean(landing.version) && landingPages(root, baseRef, "HEAD").includes(repoRel);
  const changed = changedPages(root, baseRef, null);
  // WHOSE PAGE IT IS (row 1694): the same reading the check makes, so one page's verdict can be asked on its own.
  const touched = changed.readable ? changed.added.has(repoRel) || changed.touched.has(repoRel) : null;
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
    real: release ? release.version : carried ? landing.version : version,
    touched,
    source: release
      ? `the first release that carries it, ${release.name} at ${short(release.commit)}`
      : carried
        ? `no release carries it yet, and this landing will write ${landing.version}`
        : `no release carries it yet, so it would land as ${version}`,
  };
}

function main(argv) {
  let ref = null;
  let base = null;
  let limit = 20;
  let json = false;
  let write = null;
  let explainPath = null;
  let repair = false;
  let dryRun = false;
  let landingVersion = null;
  let noReleaseLine = false;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--ref") ref = String(argv[(i += 1)] || "") || null;
    else if (a === "--base") base = String(argv[(i += 1)] || "") || null;
    else if (a === "--limit") limit = Math.max(0, Number(argv[(i += 1)]) || 0);
    else if (a === "--json") json = true;
    else if (a === "--write") write = String(argv[(i += 1)] || "");
    else if (a === "--explain") explainPath = String(argv[(i += 1)] || "");
    else if (a === "--repair") repair = true;
    else if (a === "--dry-run") dryRun = true;
    else if (a === "--landing-version") landingVersion = String(argv[(i += 1)] || "") || null;
    else if (a === "--no-release-line") noReleaseLine = true;
    else if (a === "--help" || a === "-h") {
      console.log("node tools/report-landing-version.mjs [--ref <ref>] [--base <ref>] [--landing-version <v>] [--json] [--limit <n>] [--explain <page>] [--write <version>] [--repair [--dry-run]]");
      console.log(`  a landing-time report is a page under ${REPORT_DIR} carrying <meta name="${FIELD}" content="X">;`);
      console.log("  X must be the release that carries the page - the first v<version> tag whose commit carries it, or");
      console.log("  the number this landing will write while no release carries it yet (--landing-version names it;");
      console.log("  without it the check derives the number from the branch's own level, as the lander does).");
      console.log(`  the release line is read from the first of ${MANIFESTS.map((m) => m.file).join(", ")} that declares a version;`);
      console.log(`  a repository with none may declare {"releaseLine": false, "why": "..."} or {"version": "x.y.z"} in ${DECLARATION_FILE},`);
      console.log("  and --no-release-line says the same thing for one run, recorded in the result's declaredBy/why.");
      console.log("  a repository with no release line still has its pages read: an ambiguous or unreadable claim, and a");
      console.log("  claim no release can back, are named; a page that declares nothing is not a finding there.");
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
    console.log(`  owner     ${e.touched === null ? "no base to compare, so the change cannot be told from the tree" : e.touched ? "this change touches the page, so the finding is this branch's" : "this change does not touch the page, so a finding here is inherited"}`);
    if (e.claim != null) console.log(`  verdict   ${e.claim === e.real ? "agrees" : `DISAGREES - claims ${e.claim}, landed as ${e.real}`}`);
    return 0;
  }

  if (repair) {
    const out = repairLandingVersions({ root, base, ref, apply: !dryRun });
    if (!out.ok) {
      console.error(`report-versions: ${out.error}`);
      return 2;
    }
    const total = out.repaired.length + out.removed.length;
    console.log(
      `report-versions: repair of ${out.findings} finding${out.findings === 1 ? "" : "s"} across ${out.pages} page${out.pages === 1 ? "" : "s"}` +
        `${dryRun ? " (dry run, nothing written)" : ""} - the release that first carried each page, asked of git`,
    );
    for (const r of out.repaired) {
      console.log(`  repaired   ${r.path}${r.inherited ? " (inherited)" : ""} claims ${r.claimed || "nothing readable"} -> ${r.version} (${r.tag} at ${short(r.commit)})`);
      console.log(`             ${r.why}`);
      console.log(`             ${r.query}`);
    }
    for (const r of out.removed) {
      console.log(`  removed    ${r.path} (claimed ${r.claimed || "nothing readable"}) - ${r.why}`);
      console.log(`             ${r.query}`);
    }
    for (const r of out.unresolved) console.log(`  unresolved ${r.path} (claimed ${r.claimed || "nothing readable"}) - ${r.why}`);
    const shown = limit > 0 ? out.agreed.slice(0, limit) : out.agreed;
    for (const r of shown) {
      console.log(`  agrees     ${r.path} names ${r.version} (${r.tag} at ${short(r.commit)})`);
      console.log(`             ${r.why}`);
      console.log(`             ${r.query}`);
    }
    if (out.agreed.length > shown.length) console.log(`  ... and ${out.agreed.length - shown.length} more already agreeing (--limit 0 prints all)`);
    console.log(
      `report-versions: ${out.repaired.length} repaired, ${out.removed.length} field${out.removed.length === 1 ? "" : "s"} removed, ` +
        `${out.unresolved.length} unresolved${dryRun ? " (nothing written)" : ""}`,
    );
    if (!total && !out.unresolved.length) console.log("  every page the check named already names the release that first carried it");
    if (!dryRun) {
      const after = checkReportVersions({ root, ref: null, base, limit: 0 });
      console.log(
        after.code === 0
          ? `report-versions: the check after the repair reads PASS (${after.pages} page${after.pages === 1 ? "" : "s"}, ${after.claimed} landing-time report${after.claimed === 1 ? "" : "s"})`
          : `report-versions: the check after the repair reads FAIL - ${after.findings.length} finding${after.findings.length === 1 ? "" : "s"} left`,
      );
    }
    return out.unresolved.length ? 1 : 0;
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
    // A PAGE A RELEASE ALREADY CARRIES KEEPS ITS NUMBER (row 1694): named, left byte-identical, and never
    // relabelled with this write's number.
    for (const p of out.kept) console.log(`  kept       ${p.path} names ${p.version}${p.tag ? ` (${p.tag})` : ""} - ${p.why}`);
    for (const p of out.foreign) console.log(`  refused    ${p.path} claims ${p.claimed || "nothing"}, but ${p.why}`);
    // A FILE THAT IS NOT A TEXT PAGE IS REFUSED BY NAME, AND THE RUN FAILS: this is the guard that would have stopped
    // three PNG captures from being rewritten as characters (row 1770). Nothing was written to any path named here.
    for (const p of out.refused) console.error(`  refused    ${p.path} was not stamped - ${p.why}; nothing was written`);
    // ONE LINE, COUNTED, WHEN THE SWEEP LEFT A PAGE ALONE: a private copy in a checkout is not this repository's
    // page, and the person reading is told so once rather than handed twenty paths they cannot act on.
    if (out.note) console.log(`  ${out.note}`);
    if (!total && !out.skipped.length && !out.refused.length) console.log(`  no page under ${REPORT_DIR} was added or changed by this change, so nothing was written`);
    return out.refused.length ? 1 : 0;
  }

  const result = checkReportVersions({ root, ref, base, limit, landingVersion, noReleaseLine });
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
      `, judged against ${result.base || "no base"}: ` +
      (result.mode === "release"
        ? `the release that carries each, or ${result.landingVersion ? `the number this landing will write (${result.landingVersion})` : `this tree's ${result.version}`}`
        : `NO RELEASE LINE (${result.mode}: ${result.why})`),
  );
  for (const c of result.claims) {
    const label = c.ok ? "agrees    " : c.inherited ? "inherited " : "DISAGREES ";
    const where = c.tag ? ` (${c.tag})` : c.landing ? " (this landing)" : " (in flight)";
    console.log(`  ${label} ${c.path} claims ${c.claimed}, landed as ${c.real}${where}${c.inherited && !c.ok ? " - not this branch's page" : ""}`);
  }
  // INHERITED FINDINGS ARE NAMED, NOT COUNTED AS THIS BRANCH'S FAILURE (row 1694): the page belongs to the landing
  // that added it, the line names that landing and the release that carries the page, and the run goes on to PASS.
  if (result.inherited.length) {
    console.log("");
    console.log(
      `  ${result.inherited.length} inherited finding${result.inherited.length === 1 ? "" : "s"} on page${result.inherited.length === 1 ? "" : "s"} this change does not touch - named, not this branch's:`,
    );
    for (const f of result.inherited) console.log(`  ${"inherited".padEnd(10)} ${f.message}`);
  }
  if (result.findings.length && result.printed.length) {
    console.log("");
    for (const f of result.printed) console.log(`  ${f.kind.padEnd(10)} ${f.message}`);
    if (result.more) console.log(`  ... and ${result.more} more (--limit 0 prints all)`);
    console.log("");
    const n = result.owned.length;
    console.log(
      `FAIL - ${n} finding${n === 1 ? "" : "s"} across ${result.claimed} landing-time report${result.claimed === 1 ? "" : "s"}:` +
        ` a page must name the release that carries it${result.landingVersion ? `, or the number this landing will write (${result.landingVersion})` : ""}`,
    );
    return 1;
  }
  if (!result.ok) {
    // A repository-level refusal (no release line to compare a claim with) has no page to name in `printed`; it is
    // still a refusal, and says why.
    console.log("");
    for (const f of result.owned) console.log(`  ${f.kind.padEnd(10)} ${f.message}`);
    console.log(`FAIL - ${result.owned.length} finding${result.owned.length === 1 ? "" : "s"}: this repository cannot back the claim`);
    return 1;
  }
  console.log(
    result.inherited.length
      ? `  every page this change touches names the release that carries it; ${result.inherited.length} inherited page${result.inherited.length === 1 ? "" : "s"} named above, none of them this branch's`
      : result.claimed
        ? result.landingVersion && result.claims.some((c) => c.landing)
          ? `  each one names the release that carries it, or the number this landing will write (${result.landingVersion}) - the tag follows the merge`
          : `  each one names the release that carries it, so a reader following a tag finds the page that measured it`
        : `  no page claims a landing version, so nothing was compared - a page that ships with a number should carry ${FIELD}`,
  );
  console.log("PASS");
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
