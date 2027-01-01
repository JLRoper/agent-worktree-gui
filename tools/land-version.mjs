#!/usr/bin/env node
// tools/land-version.mjs - THE LANDER OWNS THE VERSION AND THE CHANGELOG ENTRY, TAKEN FROM THE TARGET.
//
// WHY THIS FILE EXISTS (queue row 1577). Every branch wrote the same two things: a number in package.json and an
// entry in CHANGELOG.md. Two branches doing that at once is a conflict by construction - three forced rebases in
// two hours, PR #1651 sat CONFLICTING for forty minutes, and v3.48.0 was force-moved off a commit because two
// lanes picked the same number. The version is not the branch's to decide: it belongs to the one place many
// branches converge, which is the landing, and it is only authoritative there.
//
// SO THE LANDING TAKES BOTH FROM THE TARGET:
//
//   - the VERSION FIELD is rewritten on the branch to the TARGET's own number before the merge, so the branch
//     stops carrying a number at all and no two branches can disagree about one. After the merge, at the merged
//     tip, the lander reads the target's version again and writes the next one from the LEVEL the branch judged
//     (the shape of its own bump, else `node tools/version.mjs suggest`). That number is the release's.
//   - the CHANGELOG ENTRY is lifted out of the branch's copy of the file before the merge, and placed at the top
//     of the TARGET's own file after it. The branch's copy of the file is not what lands; the target's history is
//     never touched; and the entry's text survives VERBATIM - only its version heading and its placement come
//     from the target. Two entries with the same heading are two entries: this module never dedupes by text.
//
// WHY THE BRANCH IS REWRITTEN AND NOT JUST LEFT ALONE. GitHub's rebase merge replays the branch's commits one at a
// time, so the branch's own bump commit ("1.0.0 -> 1.1.0") conflicts with any main that got to 1.1.0 by another
// route, and its own changelog entry conflicts with any other entry inserted at the same place. Rewriting the
// version field and the file ACROSS the branch's own commits is the only thing that makes those diffs vanish: each
// replayed commit then changes neither file against main, and both merges are clean with no manual rebase. The
// rewrite keeps every commit's message, author, committer and every other tree entry byte for byte - only
// package.json's version line, CHANGELOG.md and the landing-version field of the branch's pages are pinned - and it
// is proved by a name-only diff before anything is pushed. A branch that never bumped and never edited the file
// needs no rewrite at all.
//
// THE LANDING IS IDEMPOTENT, AND IT FAILS LOUDLY. What the landing will write (the level and the entry) is recorded
// once, before the merge, under the panel's state directory; a re-run reads the record and the tree and does
// nothing when both are already in place. When the level cannot be read it refuses before the merge and names
// package.json and the command that settles it; when an entry cannot be placed it fails with the file and the
// reason rather than land a CHANGELOG that has lost one.
//
// WHERE THIS SITS IN tools/land-pr.mjs: the takeover is one more entry in the landing's own list of judged steps,
// before the render (the render and the tag move both read the version, so the version has to be written first),
// and the pre-merge half runs beside the report-version check the landing already makes.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { githubRepoUrl, renderRepo } from "./changelog.mjs";
import { REPORT_DIR, isPagePath, landingPages, writeLandingVersions } from "./report-landing-version.mjs";
import { resolveStateDir } from "../lib/landing-receipt.js";
import { compareVersions, inferLevel, nextVersion } from "./version-number.mjs";

export const CHANGELOG_FILE = "CHANGELOG.md";
export const PACKAGE_FILE = "package.json";
export const RECORD_DIR = "landing-versions";
export const RECORD_SCHEMA = "landing-version/1";
const DASHED = "\u2014"; // the separator tools/changelog.mjs writes into a section heading
const MID = " \u00b7 ";
const SECTION = /^##\s+v?(\d+\.\d+\.\d+)\b/;
const ANY_SECTION = /^##\s+/;
const DATE = /(\d{4}-\d{2}-\d{2})/;

function run(cmd, args, { cwd, timeout = 60000, input = null } = {}) {
  return String(
    execFileSync(cmd, args, {
      cwd,
      input: input === null ? undefined : input,
      encoding: "utf8",
      stdio: [input === null ? "ignore" : "pipe", "pipe", "pipe"],
      timeout,
      maxBuffer: 64 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    }) || "",
  );
}

const git = (root, args, opts = {}) => run("git", ["-C", root, ...args], { cwd: root, ...opts }).trim();

function gitOk(root, args, opts = {}) {
  try {
    return git(root, args, opts);
  } catch {
    return null;
  }
}

const short = (sha) => String(sha || "").slice(0, 7);

// Whether a commit is part of the target's history - the one question that tells a RELEASED number from a claim
// some branch made and has not landed.
function isAncestor(root, commit, ref) {
  try {
    git(root, ["merge-base", "--is-ancestor", commit, ref]);
    return true;
  } catch {
    return false;
  }
}

function today() {
  const now = new Date();
  const two = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

// ---------- the pure half: the two files, and what the landing takes from the target ----------

// The top-level "version" line of a package.json, and a writer that replaces exactly that line - so every other
// byte of the file (its formatting, its key order, its line endings) is what it was.
export function versionField(text) {
  const m = String(text ?? "").match(/^[ \t]*"version"[ \t]*:[ \t]*"([^"]*)"/m);
  return m ? String(m[1]).trim() || null : null;
}

export function writeVersionField(text, version) {
  let wrote = false;
  const out = String(text ?? "").replace(/^([ \t]*"version"[ \t]*:[ \t]*")[^"]*(")/m, (_m, a, b) => {
    wrote = true;
    return a + String(version) + b;
  });
  return { ok: wrote, text: out };
}

// One document split into its prose and its level-2 sections, keeping every byte. The version is read with a
// tolerant heading match on purpose: a branch edits this file by hand with a plain hyphen or a draft heading, and a
// parser that only knew the renderer's exact heading would drop such an entry on the floor - the one outcome this
// file exists to prevent.
export function splitDoc(text) {
  const raw = String(text ?? "");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = raw.split(/\r?\n/);
  const header = [];
  const sections = [];
  let current = null;
  for (const line of lines) {
    if (ANY_SECTION.test(line)) {
      current = { heading: line, version: (SECTION.exec(line) || [])[1] || null, date: (DATE.exec(line) || [])[1] || null, body: [] };
      sections.push(current);
    } else if (current) {
      current.body.push(line);
    } else {
      header.push(line);
    }
  }
  return {
    eol,
    header: header.join("\n").replace(/\s+$/, ""),
    sections: sections.map((s) => {
      // `text` is the section as the file carries it (its heading, its blank line, its body) - the target's history
      // has to come back out of this module byte for byte. `body` is the same text without its framing blank lines,
      // which is what an entry is lifted and placed as.
      const rawBody = s.body.join("\n").replace(/\s+$/, "");
      const body = rawBody.replace(/^\n+/, "");
      return { version: s.version, date: s.date, heading: s.heading, body, text: `${s.heading}${rawBody ? `\n${rawBody}` : ""}` };
    }),
  };
}

// THE BRANCH'S ENTRY: the sections its copy of the file carries that the target's copy does not, in the branch's
// own order, verbatim. A section the target already carries is the target's history and is not the branch's;
// a section whose heading names no version (a draft) is a contribution with its number still to be assigned.
// More than one is refused rather than renumbered by guess - one landing writes one entry.
export function entriesOf({ branchText = "", targetText = "" } = {}) {
  const branch = splitDoc(branchText);
  const target = splitDoc(targetText);
  const carried = new Set(target.sections.map((s) => s.version).filter(Boolean));
  const entries = branch.sections
    .filter((s) => !s.version || !carried.has(s.version))
    .map((s) => ({ version: s.version, date: s.date, heading: s.heading, body: s.body, text: s.text }));
  if (entries.length > 1) {
    return {
      ok: false,
      entries: [],
      why:
        `the branch's ${CHANGELOG_FILE} carries ${entries.length} entries the target does not (${entries
          .map((e) => JSON.stringify(e.heading))
          .join(", ")}); one landing writes one entry, so this one would have to renumber the rest by guess - land one, or split the branch`,
    };
  }
  return { ok: true, entries, why: null };
}

// How many entries a section's body lists, which is the honest count for a heading the lander writes: a placed
// entry has no commit range of its own, and the heading's number is what the renderer reads as the section's size.
export function entryCount(body) {
  return String(body || "")
    .split("\n")
    .filter((line) => /^[-*]\s+/.test(line)).length;
}

// The section as it will sit in the target's file: the heading is the lander's (the version comes from the
// target's own arithmetic, and the heading is written in the renderer's own shape so the file still parses as a
// changelog), and everything below the heading is the branch's text, byte for byte.
export function placedSection({ entry, version, date = null, sha = null, repoUrl = null, previous = null }) {
  const day = date || entry.date || today();
  const lines = String(entry.body || "").split("\n");
  // A branch render's own anchor line names the branch's pre-merge commit and its own version pair. Both are the
  // lander's now - a rebase merge re-creates the commit, and the pair is this release's - so the line is replaced.
  // Everything below it is the branch's text, byte for byte; a hand-written entry has no such line at all.
  if (lines.length && /^(?:\[[^\]]*\]\([^)]*\)|`[0-9a-f]{7,40}`)/.test(lines[0].trim()) && lines[0].trim().length < 240) lines.shift();
  while (lines.length && lines[0].trim() === "") lines.shift();
  const body = lines.join("\n");
  const count = entryCount(body);
  const heading = `## v${version} ${DASHED} ${day}${MID}${count} commit${count === 1 ? "" : "s"}`;
  // THE SECTION'S ANCHOR IS THE LANDER'S TOO, and it is not decoration: the renderer keeps a section only when it
  // names a commit the base carries (tools/changelog.mjs sectionMatches), and the commit this step makes is the
  // one that first declares this number - so the placed section survives the render that follows it.
  const meta = [];
  if (sha) meta.push(repoUrl ? `[\`${String(sha).slice(0, 7)}\`](${repoUrl}/commit/${sha})` : `\`${String(sha).slice(0, 7)}\``);
  if (previous) {
    meta.push(
      repoUrl
        ? `[compare v${previous}...v${version}](${repoUrl}/compare/v${previous}...v${version})`
        : `the ${count} commit${count === 1 ? "" : "s"} after v${previous}`,
    );
  }
  const head = meta.length ? `${heading}\n\n${meta.join(MID)}` : heading;
  return { version, count, heading, body, text: body ? `${head}\n\n${body}` : head };
}

// The target's file with the landing's sections at the top: the target's prose, the placed entries, then the
// target's own history untouched. Only the placement is new; nothing the target carried is edited.
export function composePlaced({ targetText = "", placed = [] } = {}) {
  const target = splitDoc(targetText);
  const blocks = [target.header, ...placed.map((p) => p.text), ...target.sections.map((s) => s.text)].filter((b) => String(b || "").trim());
  return `${blocks.join("\n\n").replace(/\n+$/, "")}\n`;
}

// THE LEVEL IS THE BRANCH'S JUDGEMENT, READ - NOT INVENTED. A branch that bumped says its level by the shape of
// that bump (a different minor is a minor). A branch that did not bump says it in its commits, which is what
// `node tools/version.mjs suggest` reads. When neither answers, the landing refuses rather than pick a number.
export function levelChoice({ branchVersion = null, cutVersion = null, suggested = null, baseRef = "origin/main" } = {}) {
  const order = branchVersion && cutVersion ? compareVersions(branchVersion, cutVersion) : null;
  if (order === 1) {
    const level = inferLevel(branchVersion, cutVersion);
    return { level, source: "the branch's own bump", why: `the branch bumped ${cutVersion} to ${branchVersion}, which reads as a ${level}` };
  }
  if (suggested === "patch" || suggested === "minor" || suggested === "major") {
    return { level: suggested, source: "the branch's commits", why: `the branch did not bump, and its commits read as a ${suggested}` };
  }
  return {
    level: null,
    source: null,
    why:
      `the level cannot be read: ${PACKAGE_FILE} is not bumped above ${baseRef} (it reads ${branchVersion || "nothing"} against ` +
      `${cutVersion || "nothing"} at the merge base) and no commit on the branch carries a prefix this scale reads - ` +
      "state the level with `node tools/version.mjs apply patch|minor|major` and push, or say it in a commit subject",
  };
}

// The next free number above the target's, at the level the branch judged, never one a RELEASED history already
// holds. `blocked` is the caller's question ("does this number name a commit the target carries?"), because a tag
// another branch has claimed but not landed is not a release: that lane renumbers at its own landing by the same
// rule, and refusing its number here would make the target's own line wait for somebody else's draft.
export function versionFor({ targetVersion, level, tags = [], blocked = null, baseRef = "origin/main" }) {
  const held = (v) => (blocked ? Boolean(blocked(v)) : (tags || []).map(String).includes(String(v)));
  let to = nextVersion(targetVersion, level);
  for (let guard = 0; to && guard < 64; guard += 1) {
    const cmp = compareVersions(to, targetVersion);
    if (cmp !== null && cmp > 0 && !held(to)) return { ok: true, version: to };
    to = nextVersion(to, level);
  }
  return { ok: false, why: `no free number above ${baseRef}'s ${targetVersion || "unknown"} at ${level || "no level"}` };
}

// The bump commit's subject, in the one shape tools/changelog-scope.mjs drops from a release as the version line.
export function bumpSubject(version) {
  return `chore: ${version} - the version this landing carries`;
}

// A number a RELEASE already holds on the base: a v-tag naming it whose commit the base carries. A tag another
// branch claimed but has not landed is a draft, not a release - skipping a draft would make the landing expect a
// number no landing in the lane will write.
export function releasedAt(root, baseRef, version) {
  const commit = gitOk(root, ["rev-parse", "--verify", "--quiet", `v${version}^{commit}`]);
  return Boolean(commit) && isAncestor(root, commit, baseRef);
}

// THE NUMBER THE LANDING WRITES, RESOLVED FROM THE BASE AS IT IS NOW (queue row 1593).
//
// The number is announced before the merge and written after it, and between those two moments the base can move -
// three landings merged between one landing's rebase and its merge, and the number it had announced was no longer
// the number that fitting the base would produce. So the decision is made HERE, once, from the base's CURRENT
// number, and both halves of the landing call it: `readTakeover` for what it announces and `takeoverStep` for what
// it writes. A second copy of the arithmetic is how the two came to disagree.
//
// The state a re-run must not double-bump is the record's own: a record whose number the base already carries and
// whose step completed says this landing already wrote it, so it is kept. A number that is still ABOVE the base's
// and not released is kept too - the base moving by a patch does not spend a minor. Anything else is recomputed at
// the recorded level (else the level the caller read), which is the only way a landing whose number was taken can
// still write a number.
export function landingNumber({
  root = null,
  baseRef = "origin/main",
  level = null,
  recordedLevel = null,
  tags = [],
  blocked = null,
  recorded = null,
  recordedWritten = false,
  baseVersion = null,
} = {}) {
  const target = baseVersion === null ? (root ? readVersionAt(root, baseRef) : null) : baseVersion;
  if (target === null) {
    return { ok: false, why: `${baseRef} carries no readable ${PACKAGE_FILE} version, so no number can be written` };
  }
  const held = (v) => (blocked ? Boolean(blocked(v)) : root ? releasedAt(root, baseRef, v) : (tags || []).map(String).includes(String(v)));
  const order = recorded === null ? null : compareVersions(recorded, target);
  if (recordedWritten && order !== null && order <= 0) {
    return {
      ok: true,
      version: recorded,
      targetVersion: target,
      kept: true,
      why: `this landing already wrote ${recorded} and ${baseRef} carries it, so a re-run writes nothing`,
    };
  }
  if (recorded && order !== null && order > 0 && !held(recorded)) {
    return {
      ok: true,
      version: recorded,
      targetVersion: target,
      kept: true,
      why: `the record's ${recorded} is still above ${baseRef}'s ${target}, so this landing keeps the number it announced`,
    };
  }
  const at = recordedLevel || level;
  if (!at) {
    return {
      ok: false,
      targetVersion: target,
      why: recorded
        ? `${recorded} is not above ${baseRef}'s ${target} and no level survives to renumber at, so no number can be written`
        : `no level survives for this landing, so no number can be written above ${baseRef}'s ${target}`,
    };
  }
  const next = versionFor({
    targetVersion: target,
    level: at,
    tags,
    blocked: blocked || (root ? (v) => releasedAt(root, baseRef, v) : null),
    baseRef,
  });
  if (!next.ok) return { ok: false, targetVersion: target, why: next.why };
  return {
    ok: true,
    version: next.version,
    targetVersion: target,
    kept: false,
    renumbered: Boolean(recorded && recorded !== next.version),
    why: recorded && recorded !== next.version
      ? `${baseRef} moved to ${target} under this landing, so the number it announced (${recorded}) is no longer writable; at the same ${at} this landing writes ${next.version}`
      : `${baseRef} declares ${target}; at the ${at} this landing judges, it writes ${next.version}`,
  };
}

// WHAT THE LANDING OWES, AS A DECISION OVER FACTS. `noop` is the state a finished landing leaves, and re-running
// one must read it as nothing to do: the target already declares the number and the file already carries its
// section. `write` names the number and the entries. `refuse` names the file and the reason, never a guess.
//
// A NO-OP IS A PROOF, NOT A SECTION (queue row 1593). The file carrying a section is not the same fact as the tree
// declaring the number: a landing whose version step never ran leaves the page and the file claiming a release the
// tree does not carry (PR #1664: the page said 3.59.0, package.json said 3.58.0), and a plan that read only the
// section answered "nothing is owed" over it - a green step and an unwritten number. So every no-op here also needs
// the TREE to declare the number, and a section without that declaration is a `write` of the version line, which is
// idempotent because writeVersionField emits the same text for the same number. A tree that declares a number ABOVE
// the one this landing resolved is a refusal: a landing never writes downward.
//
// THE ENTRIES COME FROM THE RECORD AND NOWHERE ELSE. The record is what the branch contributed, captured before
// the branch's copy of the file was aligned away; reading them back out of the merged file instead would make two
// landings of the same text collapse into one (the file cannot tell a sibling's identical entry from this one).
export function takeoverPlan({
  tipVersion = null,
  tipText = "",
  record = null,
  level = null,
  mergedVersion = null,
  targetAtMergeVersion = null,
  baseVersion = null,
  tags = [],
  blocked = null,
  baseRef = "origin/main",
} = {}) {
  const doc = splitDoc(tipText);
  const carried = new Set(doc.sections.map((s) => s.version).filter(Boolean));
  const recorded = record && record.version ? String(record.version) : null;
  const recordedWritten = Boolean(record && record.status === "written");
  const order = compareVersions(tipVersion, recorded);

  if (recorded && order === 0 && carried.has(recorded)) {
    return {
      action: "noop",
      version: recorded,
      entries: [],
      why: `${baseRef} already declares ${recorded} and ${CHANGELOG_FILE} already carries its section, so this landing has nothing left to write`,
    };
  }

  let version = recorded;
  let why = recorded ? `this pull request's record names ${recorded}` : null;
  if (!version) {
    // No record: the merge itself is the evidence. A merged tree that declares a number above the target's at the
    // merge brought that number - it is the landing's, and re-bumping it would spend a second one. A merged tree at
    // the target's number carried none, and the next one has to be computed at the branch's level.
    const rank = mergedVersion && targetAtMergeVersion ? compareVersions(mergedVersion, targetAtMergeVersion) : null;
    if (rank === 1) {
      return {
        action: "noop",
        version: mergedVersion,
        entries: [],
        why: `the merge declared ${mergedVersion}, above ${baseRef}'s ${targetAtMergeVersion}, so that number is already the landing's`,
      };
    }
    if (!level) {
      return {
        action: "refuse",
        version: null,
        entries: [],
        why:
          "the level cannot be read for this landing and no record of it survives, so no number can be written: " +
          `${PACKAGE_FILE} reads ${tipVersion || "nothing"} and the branch neither bumped nor said a level - ` +
          "settle it with `node tools/version.mjs apply patch|minor|major` and run the landing again",
      };
    }
  }
  // THE NUMBER IS RESOLVED AGAINST THE BASE AS IT IS NOW, through the one function the announcement also uses. A
  // base that moved under this landing changes the answer here rather than leaving a spent number to be written.
  const target = baseVersion === null ? (mergedVersion === null ? tipVersion : mergedVersion) : baseVersion;
  const number = landingNumber({
    baseVersion: target,
    baseRef,
    level,
    recordedLevel: record && record.level ? String(record.level) : null,
    recorded,
    recordedWritten,
    tags,
    blocked,
  });
  if (!number.ok) return { action: "refuse", version: null, entries: [], why: number.why };
  version = number.version;
  why = number.why;
  const declares = compareVersions(tipVersion, version);
  if (declares !== null && declares > 0) {
    return {
      action: "refuse",
      version: null,
      entries: [],
      why:
        `${PACKAGE_FILE} at this tip declares ${tipVersion}, above the ${version} this landing resolved, so the landing ` +
        `would have to write a number below its own tree's - nothing was written; run the landing again from a tip at or below ${version}`,
    };
  }
  if (carried.has(version) && !(declares === 0)) {
    return {
      action: "write",
      version,
      entries: (record && Array.isArray(record.entries) ? record.entries : []).map((e) => ({ ...e })),
      why:
        `${CHANGELOG_FILE} already carries a section for ${version} but ${PACKAGE_FILE} declares ${tipVersion || "nothing"}, ` +
        `so the number the file claims was never written into the tree - this run writes it`,
    };
  }
  if (carried.has(version)) {
    return { action: "noop", version, entries: [], why: `${CHANGELOG_FILE} already carries a section for ${version}, and ${PACKAGE_FILE} declares it, so nothing is owed` };
  }
  const entries = (record && Array.isArray(record.entries) ? record.entries : []).map((e) => ({ ...e }));
  return { action: "write", version, entries, why };
}

// ---------- the record: what this landing will write, kept where a re-run can read it ----------

// WHAT THIS RECORD IS KEYED BY, AND WHY NOT THE PR NUMBER ALONE. "PR #7" exists in every repository, and a landing
// record that a second project's landing could read is worse than no record at all - it would answer for a pull
// request this state directory never saw (a fixture's PR #7 once read the real panel's record). The key is the
// repository's COMMON git directory, so every worktree of one clone agrees and two clones never do.
export function repoKey(root) {
  const common =
    gitOk(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]) ||
    gitOk(root, ["rev-parse", "--git-common-dir"]) ||
    String(root || "");
  return String(common).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function recordFile(stateDir, pr, repo = null) {
  const dir = String(stateDir || "").trim();
  const n = Number(pr);
  if (!dir || !Number.isFinite(n) || n <= 0) return null;
  const slug = String(repo || "shared")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .slice(-48) || "shared";
  return path.join(dir, RECORD_DIR, `pr-${Math.trunc(n)}-${slug}.json`);
}

export function readRecord(stateDir, pr, repo = null) {
  const file = recordFile(stateDir, pr, repo);
  if (!file || !existsSync(file)) return null;
  try {
    const doc = JSON.parse(readFileSync(file, "utf8"));
    return doc && doc.schema === RECORD_SCHEMA ? doc : null;
  } catch {
    return null;
  }
}

export function writeRecord(stateDir, record, repo = null) {
  const file = recordFile(stateDir, record && record.pr, repo);
  if (!file) return { ok: false, error: "no state directory, so the landing's own record cannot be kept" };
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    writeFileSync(temp, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    renameSync(temp, file);
    return { ok: true, file };
  } catch (e) {
    return { ok: false, error: `${file}: ${String((e && e.message) || e).split("\n")[0]}` };
  }
}

// ---------- the repository half: reading the two trees ----------

export function readAt(root, ref, file) {
  return gitOk(root, ["show", `${ref}:${file}`]);
}

export function readVersionAt(root, ref) {
  const text = readAt(root, ref, PACKAGE_FILE);
  return text === null ? null : versionField(text);
}

// The level `node tools/version.mjs suggest` reads out of the branch's commits. Run in the tree the landing is
// running from, which for an unmerged pull request is the branch's own tree. A tool that cannot answer is not a
// level: the caller refuses rather than guess.
export function suggestLevel({ root = process.cwd(), timeout = 60000 } = {}) {
  const tool = path.join(root, "tools", "version.mjs");
  if (!existsSync(tool)) return { level: null, said: "no tools/version.mjs in this tree" };
  const out = spawnSync(process.execPath, [tool, "suggest"], {
    cwd: root,
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  const text = `${out.stdout || ""}${out.stderr || ""}`;
  const m = /^suggested level: (patch|minor|major)\b/m.exec(text);
  return { level: m ? m[1] : null, said: text.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 4).join(" | ") };
}

// Every v<major>.<minor>.<patch> the remote holds, so a number another lane claimed is skipped. A remote that
// cannot be read degrades to this checkout's own tags: the tag step reads the remote for itself afterwards.
export function remoteVersions(root, remote) {
  const local = () =>
    (gitOk(root, ["tag", "-l"]) || "")
      .split("\n")
      .map((t) => /^v(\d+\.\d+\.\d+)$/.exec(t.trim()))
      .filter(Boolean)
      .map((m) => m[1]);
  if (!remote) return { versions: local(), note: "no remote named, so only this checkout's tags were read" };
  try {
    const text = run("git", ["-C", root, "ls-remote", "--tags", remote], { cwd: root, timeout: 15000 });
    const versions = [];
    for (const line of String(text || "").split("\n")) {
      const m = /^refs\/tags\/v(\d+\.\d+\.\d+)$/.exec(line.split("\t")[1] || "");
      if (m) versions.push(m[1]);
    }
    return { versions, note: null };
  } catch (e) {
    const said = String((e.stderr || e.message || "").trim().split("\n").filter(Boolean)[0] || "unknown error");
    return { versions: local(), note: `could not read ${remote}'s tags (${said}), so only this checkout's tags were read` };
  }
}

// The commits of a branch range, oldest first, with the parents a rewrite has to remap. A merge commit in the
// range is carried with its parents remapped, never re-created as a single-parent commit.
export function branchCommits(root, from, tip) {
  const raw = git(root, ["log", "--reverse", "--topo-order", "--format=%H%x1f%P%x1f%s", `${from}..${tip}`]);
  return String(raw || "")
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha = "", parents = "", subject = ""] = line.split("\x1f");
      return { sha: sha.trim(), parents: parents.trim() ? parents.trim().split(/\s+/) : [], subject: subject.trim() };
    })
    .filter((c) => c.sha);
}

// One commit object with its tree and parent lines replaced and every other byte kept - the author, the committer
// and the message are what make the commit the same change, so a rewrite moves only what it means to move.
export function rewriteCommit(raw, { tree, parents = [] } = {}) {
  const lines = String(raw || "").split("\n");
  if (!lines.length || !lines[0].startsWith("tree ")) return null;
  let inHeader = true;
  const kept = [];
  for (const line of lines) {
    if (inHeader && line.startsWith("parent ")) continue;
    if (inHeader && line === "") inHeader = false;
    if (line.startsWith("tree ")) {
      kept.push(`tree ${tree}`);
      for (const p of parents) kept.push(`parent ${p}`);
      continue;
    }
    kept.push(line);
  }
  return kept.join("\n");
}

function hashObject(root, text, type = "blob") {
  return String(run("git", ["-C", root, "hash-object", "-w", "-t", type, "--stdin"], { cwd: root, input: text }) || "").trim() || null;
}

// A tree with the given [path, blob] pins applied, written through a private index so the checkout's own index is
// never touched by a rewrite that is not about the checkout.
function treeWith(root, tree, pins) {
  // A linked worktree's .git is a file, not a directory, so the private index lives in the temp directory the
  // process was given rather than beside the checkout it is rewriting.
  const index = path.join(os.tmpdir(), `wag-land-version-${process.pid}-${String(tree).slice(0, 8)}.index`);
  const env = { ...process.env, GIT_INDEX_FILE: index, GIT_TERMINAL_PROMPT: "0" };
  try {
    execFileSync("git", ["-C", root, "read-tree", tree], { env, stdio: ["ignore", "pipe", "pipe"], timeout: 60000 });
    for (const [file, blob] of pins) {
      execFileSync("git", ["-C", root, "update-index", "--add", "--cacheinfo", `100644,${blob},${file}`], {
        env,
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 60000,
      });
    }
    return String(execFileSync("git", ["-C", root, "write-tree"], { env, encoding: "utf8", timeout: 60000 }) || "").trim();
  } finally {
    rmSync(index, { force: true });
  }
}

// THE ALIGNMENT, AS THE BRANCH'S OWN REWRITE. Every commit of the range is re-created so that package.json's version
// line, CHANGELOG.md and the landing-version field of the branch's pages are the TARGET's - the branch's number and
// its copy of the file stop existing before the merge, which is what makes two concurrent landings clean. The tip's
// tree is proved to differ from the old tip's in those paths only; the branch is moved with a lease, so a branch
// that moved underneath is refused rather than overwritten.
export function alignBranch({ root, baseRef, tipCommit, branch, remote, targetVersion, targetText, pages = [], timeout = 120000 }) {
  // The pages this landing rewrote are EXPECTED to be modified in the working tree - their content is what gets
  // pinned into the rewritten commits, and the reset at the end restores exactly that content. Anything else dirty is
  // somebody's work, and a rewrite that carried it would attribute it to the wrong commit.
  const owned = new Set(pages);
  // The status line is two characters of state then the path, but the helper trims the whole output, so the FIRST
  // line has already lost its leading space ("M path" where the second line reads " M path"). A fixed slice(3) then
  // eats the first character of the first path - "ocs/reports/..." - and the owned set never matches it, so the
  // landing refused on the page it had just written. The state prefix is matched, not counted.
  const dirty = (gitOk(root, ["status", "--porcelain", "-uno"]) || "")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.replace(/^[ MADRCU?!]{1,2}\s+/, "").trim())
    .filter((p) => p && !owned.has(p));
  if (dirty.length) {
    return {
      ok: false,
      why: `the landing tree ${root} carries ${dirty.length} tracked change${dirty.length === 1 ? "" : "s"} (${dirty.slice(0, 3).join("; ")}), so rewriting the branch would carry somebody else's work`,
    };
  }
  const commits = branchCommits(root, baseRef, tipCommit);
  if (!commits.length) return { ok: false, why: `the branch carries no commit above ${baseRef}, so there is nothing to align` };
  // THE REF IS WHAT IS REWRITTEN, so the ref is what the rewrite reads. A caller's tip can be a commit it read
  // earlier (a pull request's head sha, a commit this clone kept), and a branch that moved since - a rebase onto a
  // moved main, a worker's push - would then be rewritten against the wrong parent and refused by its own lease.
  const tip = gitOk(root, ["rev-parse", `refs/heads/${branch}^{commit}`]) || tipCommit;
  if (tip !== tipCommit) {
    const reread = branchCommits(root, baseRef, tip);
    if (reread.length) commits.splice(0, commits.length, ...reread);
  }
  const changelogBlob = hashObject(root, targetText);
  if (!changelogBlob) return { ok: false, why: `the target's ${CHANGELOG_FILE} could not be written as a blob` };
  const pageBlobs = new Map();
  for (const page of pages) {
    const file = path.join(root, page);
    if (!existsSync(file)) continue;
    const blob = hashObject(root, readFileSync(file, "utf8"));
    if (blob) pageBlobs.set(page, blob);
  }
  const map = new Map();
  try {
    for (const c of commits) {
      const tree = git(root, ["rev-parse", `${c.sha}^{tree}`]);
      const pkgText = gitOk(root, ["show", `${c.sha}:${PACKAGE_FILE}`]);
      if (pkgText === null) throw new Error(`${short(c.sha)} carries no ${PACKAGE_FILE}, so its version line cannot be aligned`);
      const nextPkg = writeVersionField(pkgText, targetVersion);
      if (!nextPkg.ok) throw new Error(`${short(c.sha)}'s ${PACKAGE_FILE} carries no version line to align`);
      const pins = [
        [PACKAGE_FILE, hashObject(root, nextPkg.text)],
        [CHANGELOG_FILE, changelogBlob],
      ];
      for (const [page, blob] of pageBlobs) {
        // A page a later commit adds is pinned from the commit that carries it: pinning it earlier would invent it.
        if (gitOk(root, ["cat-file", "-e", `${c.sha}:${page}`]) !== null) pins.push([page, blob]);
      }
      const newTree = treeWith(root, tree, pins);
      const remapped = c.parents.map((p) => map.get(p) || p);
      // A commit whose whole content was the number or the entry carries nothing once both are taken from the
      // target, and replaying it would put an empty commit on the base (or, worse, a commit that re-writes the
      // very line the merge is trying to keep clean). It is dropped, and its children attach to its parent.
      if (remapped.length === 1) {
        const parentTree = gitOk(root, ["rev-parse", `${remapped[0]}^{tree}`]);
        if (parentTree && parentTree === newTree) {
          map.set(c.sha, remapped[0]);
          continue;
        }
      }
      const rewritten = rewriteCommit(git(root, ["cat-file", "commit", c.sha]), { tree: newTree, parents: remapped });
      if (!rewritten) throw new Error(`${short(c.sha)} is not a commit object this rewrite could re-create`);
      const written = hashObject(root, rewritten, "commit");
      if (!written) throw new Error(`${short(c.sha)} could not be written as a rewritten commit`);
      map.set(c.sha, written);
    }
  } catch (e) {
    return { ok: false, why: `the branch could not be aligned - ${String((e && (e.stderr || e.message)) || e).trim().split("\n")[0] || "unknown error"}` };
  }
  const newTip = map.get(tip);
  if (!newTip) return { ok: false, why: `the branch tip ${short(tip)} was not in the range ${baseRef}..${tip}` };
  const changed = (gitOk(root, ["diff", "--name-only", tip, newTip]) || "").split("\n").filter(Boolean);
  const allowed = new Set([PACKAGE_FILE, CHANGELOG_FILE, ...pages]);
  const beyond = changed.filter((f) => !allowed.has(f));
  if (beyond.length) {
    return { ok: false, why: `the aligned tip ${short(newTip)} would change ${beyond.join(", ")}, which the alignment does not own, so it is refused` };
  }
  try {
    git(root, ["update-ref", `refs/heads/${branch}`, newTip, tip]);
  } catch (e) {
    return { ok: false, why: `the branch could not be moved to the aligned tip - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}` };
  }
  try {
    git(root, ["push", `--force-with-lease=refs/heads/${branch}:${tip}`, remote, `refs/heads/${branch}:refs/heads/${branch}`], { timeout });
  } catch (e) {
    try {
      git(root, ["update-ref", `refs/heads/${branch}`, tip, newTip]);
    } catch {
      /* the rollback is a courtesy; the error below already says the push failed */
    }
    return {
      ok: false,
      why: `the aligned branch is written locally but the push to ${remote} was refused (the branch was moved back) - ${String((e.stderr || e.message || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "unknown error")}`,
    };
  }
  const there = (gitOk(root, ["ls-remote", remote, `refs/heads/${branch}`]) || "").split(/\s+/)[0] || "";
  if (there !== newTip) {
    return { ok: false, why: `the push returned, but ${remote}/${branch} reads ${short(there) || "nothing"}, not ${short(newTip)}` };
  }
  // The tree the landing runs from is on this branch, and the rewrite is what its HEAD is now: a clean tree is
  // brought forward rather than left reading as every file changed against a commit it did not make.
  try {
    git(root, ["reset", "-q", "--hard", newTip]);
  } catch {
    /* the branch and the remote are already right; a stale working tree is named by the landing's next step */
  }
  return { ok: true, sha: newTip, before: tip, commits: map.size, changed };
}

// ---------- the takeover itself: the number and the entry, written at the merged tip ----------

// The pre-merge half: what this landing will write, read from the two trees and the branch's own judgement, and
// kept in the record so a re-run does not have to guess it. `entries` is [] on a branch that carries none.
export function readTakeover({ root, baseRef, tipRef, level, tags = [], blocked = null }) {
  const targetVersion = readVersionAt(root, baseRef);
  const targetText = readAt(root, baseRef, CHANGELOG_FILE);
  const branchVersion = readVersionAt(root, tipRef);
  const branchText = readAt(root, tipRef, CHANGELOG_FILE);
  if (targetVersion === null) return { ok: false, why: `${baseRef} carries no readable ${PACKAGE_FILE} version` };
  if (targetText === null) return { ok: false, why: `${baseRef} carries no readable ${CHANGELOG_FILE}` };
  if (branchVersion === null) return { ok: false, why: `the branch carries no readable ${PACKAGE_FILE} version` };
  if (branchText === null) return { ok: false, why: `the branch carries no readable ${CHANGELOG_FILE}` };
  const entries = entriesOf({ branchText, targetText });
  if (!entries.ok) return { ok: false, why: entries.why };
  // THE ANNOUNCEMENT AND THE WRITE ARE ONE FUNCTION (queue row 1593). `landingNumber` reads the base's number and
  // the level once; the post-merge write resolves the number again through it, so a base that moves in between
  // cannot leave the landing announcing one number and writing another.
  const next = landingNumber({ baseVersion: targetVersion, level, tags, blocked, baseRef });
  if (!next.ok) return { ok: false, why: next.why };
  const cmp = compareVersions(branchVersion, targetVersion);
  return {
    ok: true,
    targetVersion,
    targetText,
    branchVersion,
    entries: entries.entries,
    version: next.version,
    needsAlign: cmp !== 0 || entries.entries.length > 0,
    // THE PAGES THIS LANDING IS THE FIRST TO CARRY: the reports the pull request ADDS, named by git's own diff of its
    // tip against the base. Not every page in the folder, and not an older page the branch merely edits - a page's
    // field names the release that FIRST carried it (row 1579). The landing step writes exactly this list.
    pages: landingPages(root, baseRef, tipRef),
    why:
      `the branch's ${branchVersion} ${cmp === 1 ? "is above" : cmp === -1 ? "is below" : "equals"} ${baseRef}'s ${targetVersion}; ` +
      `at a ${level} this landing carries ${next.version}, with ${entries.entries.length} entr${entries.entries.length === 1 ? "y" : "ies"} from the branch`,
  };
}

// The post-merge write, in one function so the whole step is decided before it is half done: the version commit,
// its tag, the entry placed at the top of the target's file, and the pages that name the number. Returns the facts
// the landing's step line reports, or an error naming the file and the reason - never a partial landing.
export function applyTakeover({ root, baseRef, remote, version, entries = [], pages = [], carriedVersion = false, ownWrite = false, date = null, previous = null, timeout = 120000 }) {
  const notes = [];
  const carriers = new Set();
  if (!carriedVersion) {
    const file = path.join(root, PACKAGE_FILE);
    const before = readFileSync(file, "utf8");
    const written = writeVersionField(before, version);
    if (!written.ok) return { ok: false, error: `${file}: no top-level "version" line to write`, notes };
    // A RE-RUN FINDS THE LINE ALREADY WRITTEN. Committing then fails with "nothing to commit" and reports a step red
    // over work a previous run did; idempotent is the state, not the exit code.
    if (written.text !== before) {
      writeFileSync(file, written.text, "utf8");
      try {
        git(root, ["add", "--", PACKAGE_FILE]);
        git(root, ["commit", "-q", "-m", bumpSubject(version), "--", PACKAGE_FILE]);
      } catch (e) {
        return { ok: false, error: `${PACKAGE_FILE}: the version line is written but the bump commit refused - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}`, notes };
      }
      carriers.add(PACKAGE_FILE);
      notes.push(`wrote ${version} into ${PACKAGE_FILE} (${short(git(root, ["rev-parse", "HEAD"]))})`);
    } else {
      notes.push(`${PACKAGE_FILE} already declares ${version}`);
    }
  }
  const head = git(root, ["rev-parse", "HEAD"]);
  // THE NUMBER IS CHECKED AGAINST THE BASE AT THE MOMENT IT IS WRITTEN (queue row 1593). `landingNumber` decides
  // what to write from the base as it is now, so this guard is the last line: a number that is not ABOVE the base's
  // is a number the landing will not write. Writing it would either be a silent no-change over another release's
  // number (the entry then lands under a heading main already spent) or a step backwards in the file. The one
  // exemption is a re-run that finds its own write already on the base, which the anchor check below recognises.
  const baseVersion = readVersionAt(root, baseRef);
  const aboveBase = baseVersion === null ? null : compareVersions(version, baseVersion);
  // The number's tag is CLAIMED here. A tag another actor already put on this number is moved only when its commit
  // is not part of the target - a branch's own pre-merge claim, or a claim whose branch never landed. A tag the
  // target carries is a release that spent the number, and moving that one would rewrite a published anchor.
  const existing = gitOk(root, ["rev-parse", `v${version}^{commit}`]);
  // A TAG THE BASE ALREADY CARRIES, AT A COMMIT THAT DECLARES THIS NUMBER, IS THE ANCHOR THIS LANDING WOULD WRITE -
  // a re-run after a step that failed later (the pages, the render) finds it and has nothing to move. Refusing it as
  // "already released" would make the repair impossible. A tag the base carries that declares ANOTHER number is a
  // release that spent this one, and that is still a refusal.
  const anchored = Boolean(existing) && existing !== head && isAncestor(root, existing, baseRef);
  const anchoredHere = anchored && readVersionAt(root, existing) === version;
  if (aboveBase !== null && aboveBase < 0) {
    return {
      ok: false,
      error:
        `${PACKAGE_FILE}: this landing would write ${version}, which is below ${baseRef}'s ${baseVersion} - a landing ` +
        `never writes a number its base has already passed, so nothing was written`,
      notes,
    };
  }
  if (aboveBase === 0 && !anchoredHere && !ownWrite) {
    return {
      ok: false,
      error:
        `${PACKAGE_FILE}: ${baseRef} already declares ${version} and this landing has no record of writing it, so the ` +
        `number is spent - nothing was written; run the landing again and it will renumber above ${baseVersion}`,
      notes,
    };
  }
  if (aboveBase === 0 && anchoredHere) notes.push(`${baseRef} already declares ${version}, which this landing wrote - a re-run repairs the rest of the step, not the number`);
  const force = Boolean(existing) && existing !== head && !anchoredHere;
  if (force && isAncestor(root, existing, baseRef)) {
    return { ok: false, error: `v${version}: the number is already released at ${short(existing)} on ${baseRef}, so this landing may not claim it`, notes };
  }
  if (anchoredHere) notes.push(`v${version} is already anchored at ${short(existing)} on ${baseRef}, the commit that declares it`);
  if (!anchoredHere) {
    try {
      git(root, ["tag", ...(force ? ["-f"] : []), "-a", `v${version}`, "-m", `v${version}`, head]);
      if (force) notes.push(`v${version} was claimed at ${short(existing)}, which ${baseRef} does not carry, so the tag is moved to ${short(head)} - the commit that declares it`);
    } catch (e) {
      return { ok: false, error: `v${version}: the tag could not be written - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}`, notes };
    }
  }
  // The pages that claim this landing's number, written before the file is composed so one commit carries both.
  // ONLY THE LANDING'S OWN PAGES: the list is what it carried, never what lies on disk, and an EMPTY list is a
  // landing with no report page and writes none. It used to read `pages.length ? pages : null`, and null meant "read
  // the folder" - which on this host swept the private copies an ignored docs/reports/ leaves in the checkout, wrote
  // them into a commit the ignore file then refused, and ended the landing owing a step over files that are not the
  // repository's (row 1578).
  const wrotePages = writeLandingVersions({ root, version, base: baseRef, only: pages });
  if (!wrotePages.ok) notes.push(`the landing-version field was not written - ${wrotePages.error}`);
  // A page git does not carry is skipped by that write and said in ONE line: those copies are not the landing's and
  // nothing is owed for them, so the step finishes green with the count and the reason on the transcript.
  if (wrotePages.note) notes.push(wrotePages.note);
  // A PAGE A RELEASE ALREADY CARRIES IS NAMED, NEVER RESTAMPED (row 1694): the release's number is the page's, and the
  // step goes on - it is not this landing's page to relabel.
  for (const f of wrotePages.foreign || []) notes.push(`${f.path} was not restamped - ${f.why}`);
  // A FILE THAT IS NOT A TEXT PAGE IS REFUSED BY NAME AND LEFT BYTE-IDENTICAL (row 1770), and the line is on the
  // landing's transcript: the capture that was decoded and rewritten here is what three PNG assets were, and the
  // refusal is the answer a reader needs rather than a silent skip.
  for (const f of wrotePages.refused || []) notes.push(`${f.path} was not stamped - ${f.why}; nothing was written`);
  for (const rel of [...(wrotePages.changed || []), ...(wrotePages.added || [])]) carriers.add(rel);
  const claimed = (wrotePages.changed || []).length + (wrotePages.added || []).length;
  if (claimed) notes.push(`${claimed} page${claimed === 1 ? "" : "s"} now name${claimed === 1 ? "s" : ""} v${version}`);
  if (entries.length) {
    const repoUrl = githubRepoUrl(root);
    const placed = entries.map((entry) => placedSection({ entry, version, date, sha: head, repoUrl, previous }));
    const targetText = readAt(root, "HEAD", CHANGELOG_FILE);
    if (targetText === null) return { ok: false, error: `${CHANGELOG_FILE}: the merged tip carries no readable file, so an entry cannot be placed`, notes };
    writeFileSync(path.join(root, CHANGELOG_FILE), composePlaced({ targetText, placed }), "utf8");
    // The renderer composes the final text: it keeps every section the file carries byte for byte (including the
    // entry just placed) and rewrites the prose's count and range from those sections. Writing its own output is
    // what makes `changelog --check` agree with the file in the same run, which is what the landing's render step
    // then reads as current rather than stale.
    let final;
    try {
      const rendered = renderRepo({ root, ref: "HEAD" });
      if (!rendered) return { ok: false, error: `${CHANGELOG_FILE}: the renderer came back empty, so the entry cannot be placed`, notes };
      final = rendered.text;
    } catch (e) {
      return { ok: false, error: `${CHANGELOG_FILE}: the renderer refused the placed entry - ${String((e && e.message) || e).split("\n")[0]}`, notes };
    }
    writeFileSync(path.join(root, CHANGELOG_FILE), final, "utf8");
    for (const section of placed) {
      if (!final.includes(section.heading)) {
        return { ok: false, error: `${CHANGELOG_FILE}: the placed heading "${section.heading}" is not in the rendered file, so the entry would be lost`, notes };
      }
    }
    carriers.add(CHANGELOG_FILE);
    notes.push(`placed ${entries.length} entr${entries.length === 1 ? "y" : "ies"} at the top of ${CHANGELOG_FILE} under v${version}`);
  }
  const docs = [...carriers].filter((f) => f !== PACKAGE_FILE);
  if (docs.length) {
    try {
      // `-f` BECAUSE THE PAGE LIVES IN A FOLDER THIS HOST'S IGNORE FILE HIDES. Measured on git 2.56.1: adding a
      // TRACKED page with a plain `git add -- docs/reports/page.html` stages it and still exits 1 with "The following
      // paths are ignored", because the pathspec's leading directory is ignored - so the commit below never ran and
      // the landing reported an owed step over a file that was already staged (row 1578). Force names the files this
      // landing OWNS, and every one of them was checked against the index before it was written, so nothing ignored
      // and untracked can ride in on it.
      git(root, ["add", "-f", "--", ...docs]);
      git(root, ["commit", "-q", "-m", `docs: v${version} - the landing's changelog entry and the number its pages name`, "--", ...docs]);
    } catch (e) {
      return { ok: false, error: `${docs.join(", ")}: the documentation commit refused - ${String((e.stderr || e.message || "").trim().split("\n")[0] || "unknown error")}`, notes };
    }
  }
  if (!carriers.size) return { ok: true, notes, carried: [], version };
  const branchName = baseRef.replace(/^[^/]+\//, "");
  // A landing that wrote a number is a base push above the base's own, which the pre-push gate accepts. A landing
  // that only placed an entry is a documentation commit at the base's number, which the gate refuses by design -
  // the same bypass `npm run land` takes for its one-file render, taken only when every path in the push is a
  // document, and printed rather than silent.
  const sent = (gitOk(root, ["diff", "--name-only", `${baseRef}..HEAD`]) || "").split("\n").filter(Boolean);
  const docsOnly = sent.length > 0 && sent.every((f) => f === CHANGELOG_FILE || f.startsWith("docs/"));
  const bypass = carriedVersion && docsOnly;
  try {
    // The tag refspec is forced only when this landing had to move a claim; the branch refspec never is.
    const tagRef = `${force ? "+" : ""}refs/tags/v${version}`;
    git(root, ["push", ...(bypass ? ["--no-verify"] : []), remote, `HEAD:refs/heads/${branchName}`, tagRef], { timeout });
  } catch (e) {
    return {
      ok: false,
      error: `the write is committed locally but the push to ${remote} was refused - ${String((e.stderr || e.message || "").trim().split("\n").filter(Boolean).slice(-1)[0] || "unknown error")}`,
      notes,
    };
  }
  if (bypass) notes.push("the push carried documents only, so it passed --no-verify (the version gate demands a bump a docs push cannot have)");
  const there = (gitOk(root, ["ls-remote", remote, `refs/heads/${branchName}`]) || "").split(/\s+/)[0] || "";
  const tip = git(root, ["rev-parse", "HEAD"]);
  if (there !== tip) {
    return { ok: false, error: `the push returned, but ${baseRef} reads ${short(there) || "nothing"}, not ${short(tip)}`, notes };
  }
  // The commit the release tag anchors is the one that first declared the number - the bump commit above - not the
  // documentation commit that carries the entry. A step line that named the latter would send a reader to the wrong
  // tree for the release.
  return { ok: true, notes, carried: [...carriers], version, commit: head, pushed: tip, tag: `v${version}` };
}

// The whole step as the landing's own record wants it: the state of the tree and the record decides whether
// anything is owed, and the answer names what was written or what could not be.
export function takeoverStep({ root, baseRef, remote, record = null, level = null, date = null, stateDir = null, repo = null, pages = [], tags = [], blocked = null } = {}) {
  const merged = gitOk(root, ["rev-parse", "HEAD"]);
  if (!merged) return { done: false, said: "the merged tip cannot be read in this checkout", left: "run npm run land:pr again from the checkout" };
  const tipVersion = readVersionAt(root, "HEAD");
  if (tipVersion === null) {
    return {
      done: false,
      said: `${PACKAGE_FILE} carries no readable version at the merged tip`,
      left: `write the version by hand and push it, or run npm run land:pr again from a tree that carries ${PACKAGE_FILE}`,
    };
  }
  const tipText = readAt(root, "HEAD", CHANGELOG_FILE) || "";
  const firstParent = gitOk(root, ["rev-parse", `${merged}^1`]);
  const atMerge = firstParent ? readVersionAt(root, firstParent) : null;
  // THE BASE IS READ AGAIN HERE, AT THE MOMENT OF THE WRITE (queue row 1593). The number was announced before the
  // merge; a landing is merged into a base that may have moved since it was rebased, so the decision is made from
  // the base's CURRENT number by the same function that made the announcement. Only the tree's own facts are read
  // from this checkout - the merged tip and its first parent.
  const baseVersion = baseRef ? readVersionAt(root, baseRef) : null;
  const plan = takeoverPlan({
    tipVersion,
    tipText,
    record,
    level,
    mergedVersion: tipVersion,
    targetAtMergeVersion: atMerge,
    baseVersion: baseVersion === null ? null : baseVersion,
    tags,
    blocked,
    baseRef,
  });
  // `tip` is where the render starts: the tip this step leaves, so the render step reads "nothing was owed" instead
  // of claiming the version step's own commit as a render.
  if (plan.action === "noop") return { done: true, version: plan.version, why: plan.why, carried: [], tip: merged };
  if (plan.action === "refuse") {
    return { done: false, said: plan.why, left: "settle the number, then run npm run land:pr again; nothing was written" };
  }
  // THE PAGES THIS LANDING CARRIED, AND NOT ONE MORE. The record names them (written before the merge); when it does
  // not, the merge's own file list does. Older reports lying in an ignored docs/reports/ are somebody else's claim,
  // and rewriting them fails the commit over paths the ignore file refuses.
  const recordedPages = Array.isArray(record && record.pages) ? record.pages : [];
  const mergedPages = (gitOk(root, ["diff", "--name-only", `${merged}^1`, merged, "--", REPORT_DIR]) || "").split("\n").filter(Boolean);
  // AND ONLY THE PAGES THIS LANDING ADDED carry its number. The rule the gate reads is "the page declares the FIRST
  // release whose commit carries it" (tools/report-landing-version.mjs, the position of the page's ADD commit), so a
  // landing that merely TOUCHES an older page must not rewrite its claim: the page would then name a release that is
  // not the one that shipped it, which is the finding the gate exists to raise. A page the base already carries keeps
  // the number it landed as.
  //
  // A RE-RUN STILL NAMES THE PAGES ITS FIRST RUN ADDED (row 1694). The filter below used to drop every page the
  // merge already carries, so a landing whose first run wrote its number but lost its tag could renumber to the next
  // release and leave its own page naming the number that never became a release - the 3.79.4/3.79.5 collision. The
  // write now decides per page from git instead: a page a RELEASE carries keeps that release's number, and a page no
  // release carries yet is stamped with the number this landing writes. The pull request's own added pages (from the
  // branch diff) and the record are therefore named even when the merge above already carries them.
  // THE CANDIDATES ARE PAGES, AND ONLY PAGES (row 1770). Both lists below are built from a DIRECTORY PREFIX, and
  // `docs/reports/assets/` is under that prefix: the landing that carried three PNG captures handed them to the
  // stamping pass, which read each capture as text and wrote it back, replacing `0x89` with U+FFFD and growing the
  // file 78 percent. A prefix says where a file lives; it says nothing about what it is. The extension does, and
  // report-landing-version.mjs's own writer refuses anything else again - two checks, because a mis-named binary
  // would pass this one.
  const declaredPages = [...new Set([...pages, ...recordedPages])].filter((rel) => String(rel).startsWith(`${REPORT_DIR}/`) && isPagePath(rel));
  const mergedAdded = mergedPages.filter(
    (rel) => rel.startsWith(`${REPORT_DIR}/`) && isPagePath(rel) && gitOk(root, ["cat-file", "-e", `${merged}^1:${rel}`]) === null,
  );
  const ownPages = [...new Set([...declaredPages, ...mergedAdded])].filter((rel) => existsSync(path.join(root, rel)));
  const wrote = applyTakeover({ root, baseRef, remote, version: plan.version, entries: plan.entries, pages: ownPages, carriedVersion: Boolean(plan.carriedVersion) || tipVersion === plan.version, ownWrite: Boolean(record && record.status === "written"), date, previous: tipVersion });
  if (!wrote.ok) {
    const file = String(wrote.error).split(":")[0];
    return { done: false, said: wrote.error, left: `fix ${file} and run npm run land:pr again; the merge is not undone`, notes: wrote.notes };
  }
  const why =
    `${wrote.carried.includes(PACKAGE_FILE) ? `wrote ${plan.version} into ${PACKAGE_FILE}` : `${PACKAGE_FILE} already declared ${plan.version}`}; ` +
    `${plan.entries.length ? `${plan.entries.length} entr${plan.entries.length === 1 ? "y" : "ies"} placed in ${CHANGELOG_FILE} under v${plan.version}` : "no entry was owed"}; ` +
    `v${plan.version} is tagged at ${short(wrote.commit)}`;
  if (stateDir && record) writeRecord(stateDir, { ...record, status: "written", version: plan.version, mergeCommit: merged, at: new Date().toISOString() }, repo);
  return { done: true, version: plan.version, commit: wrote.commit, tip: wrote.pushed || wrote.commit, carried: wrote.carried, notes: wrote.notes, why };
}

// ---------- the CLI: a probe over the two trees, so the reading is checkable without a landing ----------

export function parseArgs(argv) {
  const opt = { base: "main", pr: null, tip: null, json: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--base") opt.base = String(argv[(i += 1)] || "");
    else if (a === "--pr") opt.pr = String(argv[(i += 1)] || "");
    else if (a === "--tip") opt.tip = String(argv[(i += 1)] || "");
    else if (a === "--json") opt.json = true;
    else if (a === "--help" || a === "-h") opt.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return opt;
}

function main(argv) {
  let opt;
  try {
    opt = parseArgs(argv);
  } catch (e) {
    console.error(`land-version: ${e.message}`);
    return 2;
  }
  if (opt.help) {
    console.log("node tools/land-version.mjs [--pr <n>] [--base <ref>] [--tip <ref>] [--json]");
    console.log("  read what the landing takes from the target: the level, the number and the branch's entry");
    return 0;
  }
  const root = process.cwd();
  const stateDir = process.env.WAG_STATE_DIR || resolveStateDir();
  const record = opt.pr ? readRecord(stateDir, opt.pr) : null;
  const tip = opt.tip || (record && record.tip) || "HEAD";
  const baseRef = `origin/${opt.base}`;
  const baseVersion = readVersionAt(root, baseRef);
  const branchVersion = readVersionAt(root, tip);
  const cutBase = gitOk(root, ["merge-base", tip, baseRef]);
  const cutVersion = cutBase ? readVersionAt(root, cutBase) : null;
  const choice = levelChoice({ branchVersion, cutVersion, suggested: suggestLevel({ root }).level, baseRef });
  const read = choice.level
    ? readTakeover({ root, baseRef, tipRef: tip, level: choice.level, tags: remoteVersions(root, "origin").versions })
    : { ok: false, why: choice.why };
  const out = {
    baseRef,
    baseVersion,
    branchVersion,
    level: choice,
    record: record ? { version: record.version, status: record.status, entries: (record.entries || []).length } : null,
    read,
  };
  if (opt.json) console.log(JSON.stringify(out, null, 2));
  else {
    console.log(`land-version: ${tip} reads ${branchVersion || "nothing"} against ${baseRef}'s ${baseVersion || "nothing"}`);
    console.log(`land-version: ${choice.level ? `level ${choice.level} (${choice.source}) - ${choice.why}` : `refused - ${choice.why}`}`);
    if (read.ok) {
      console.log(
        `land-version: ${read.why}${read.needsAlign ? `; the branch's version line and ${CHANGELOG_FILE} would be taken from ${baseRef} before the merge` : ""} (writes nothing)`,
      );
    } else console.error(`land-version: refused - ${read.why}`);
  }
  return read.ok ? 0 : 1;
}

export function invokedAsScript(argv1 = process.argv[1]) {
  if (!argv1) return false;
  const real = (p) => {
    let at = p;
    try {
      at = realpathSync.native(p);
    } catch {
      /* a path that is not on disk cannot be this file */
    }
    return process.platform === "win32" ? at.toLowerCase() : at;
  };
  return real(path.resolve(argv1)) === real(fileURLToPath(import.meta.url));
}

if (invokedAsScript()) process.exitCode = main(process.argv.slice(2));
