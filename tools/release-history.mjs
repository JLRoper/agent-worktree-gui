#!/usr/bin/env node
// tools/release-history.mjs — the one derivation of "which commit first declared each version".
//
// WHY: a tag is only an anchor if it points at the commit that declared the number, and a changelog is only
// honest if it reads the same history the tags do. Both the renderer (tools/changelog.mjs) and the gate
// (tools/verify-version-tags.mjs) read this module, so neither re-implements the walk and the two cannot
// disagree about where a version began.
//
// The walk is `git log --follow -p -- package.json` from a ref, oldest first, with the diff of each commit. A
// version FIRST APPEARS at the first commit whose patch writes a new value to the file's top-level "version"
// line. A commit that touches package.json without touching that line — a new script, a new dependency — is
// skipped, which is why the version count is smaller than the count of commits that touched the file.
//
// This history is not linear: two bumps (0.14.0) landed on a side branch and were merged, so a tag can point
// at a merge commit and consecutive ranges can share it. Ranges are still `previous..next`, which is what a
// reader means by "the commits between two tags"; the renderer drops merge commits, so the shared one is
// never printed twice.

import { execFileSync } from "node:child_process";

export const VERSION_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

function git(root, argv) {
  return execFileSync("git", argv, {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60000,
    // The package.json log with patches runs to a few megabytes on this repo; the default 1 MB buffer is not
    // enough and the failure (ENOBUFS) reads like a git crash.
    maxBuffer: 64 * 1024 * 1024,
  });
}

export function parseVersionTag(name) {
  const m = VERSION_TAG.exec(String(name || "").trim());
  return m ? `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}` : null;
}

// Git pathspecs are relative to the working directory, so a tool run from `tools/` would read no package.json at
// all and the gate would pass on an empty history. Every read in this module anchors on the repository root.
export function repoRoot(cwd = process.cwd()) {
  return execFileSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" }).trim();
}


export function compareVersions(a, b) {
  const pa = String(a).split(".").map(Number);
  const pb = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

// The log's own format: a record separator before each commit, then sha, author date and subject, then the
// patch. Splitting on the record separator keeps a subject that contains a newline (a squash body) out of the
// parse: only the first line of each block is read as the header. BOTH SIDES of the version line are read:
// `read` is the value this commit's patch replaced and `written` the value it put there. A commit's own
// transition is what `read -> written` says; the ordered walk's neighbour is the previous entry in commit-date
// order, which across a merge is a sibling lane rather than this commit's parent (v1.76.12 was read that way: its
// own patch went 1.76.11 -> 1.76.12 while the walk listed the 1.76.13 lane's bump first by commit date).
export function parseVersionHistory(text) {
  const blocks = String(text || "").split("\x1e").slice(1);
  const commits = blocks.map((block) => {
    const lines = block.split("\n");
    const [sha = "", date = "", subject = ""] = (lines[0] || "").split("\x1f");
    let written = null;
    let read = null;
    for (const line of lines.slice(1)) {
      const plus = /^\+[ \t]*"version"[ \t]*:[ \t]*"([^"]*)"/.exec(line);
      if (plus) written = plus[1];
      const minus = /^-[ \t]*"version"[ \t]*:[ \t]*"([^"]*)"/.exec(line);
      if (minus) read = minus[1];
    }
    return { sha: sha.trim(), date: date.trim(), subject: subject.trim(), written, read };
  });
  const out = [];
  let tracked = null;
  // blocks are newest-first; reverse to walk the file forward in time.
  for (const c of commits.slice().reverse()) {
    if (!c.written || c.written === tracked) continue;
    out.push({ version: c.written, sha: c.sha, date: c.date, subject: c.subject, from: tracked, read: c.read ?? null });
    tracked = c.written;
  }
  return out;
}

// The anchor is the FIRST commit that declared a version. A history that re-declares a number it already had (a
// revert of a bump) keeps the original commit, so one tag still names one release; the transition that went back
// is still in the raw list for the gate to report.
export function firstAppearances(transitions) {
  const seen = new Set();
  const out = [];
  for (const t of transitions) {
    if (seen.has(t.version)) continue;
    seen.add(t.version);
    out.push(t);
  }
  return out;
}

export function readVersionHistory({ root = process.cwd(), ref = "HEAD" } = {}) {
  const text = git(repoRoot(root), [
    "log",
    "--follow",
    "-p",
    "--format=%x1e%H%x1f%ad%x1f%s",
    "--date=short",
    ref,
    "--",
    "package.json",
  ]);
  return parseVersionHistory(text);
}

// Every tag in the repository, with the commit it resolves to. `for-each-ref` peels an annotated tag's object
// to its commit in one call, so a 205-tag repository costs one subprocess rather than 205.
export function readTags(root = process.cwd()) {
  const raw = git(repoRoot(root), [
    "for-each-ref",
    "--format=%(refname:short)%09%(objecttype)%09%(objectname)%09%(*objectname)",
    "refs/tags",
  ]);
  return raw
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [name, objecttype, objectname, peeled] = line.split("\t");
      const annotated = objecttype === "tag";
      return { name, version: parseVersionTag(name), annotated, object: objectname, commit: annotated ? peeled : objectname };
    });
}

// What the tagged commit's own tree says. A tag for a version this ref has not carried yet can only be judged
// here: the walk from `ref` speaks for the ref's history, and a branch's bump commit is not in that history
// until the branch lands. `declares` is true only when package.json AT THAT COMMIT reads exactly the tag's
// version, so a tag naming a number its commit does not carry is still the orphan the gate documents.
export function readVersionAtCommit(root = process.cwd(), commit) {
  if (!commit) return null;
  try {
    const parsed = JSON.parse(git(repoRoot(root), ["show", `${commit}:package.json`]));
    return parsed && parsed.version != null ? String(parsed.version).trim() : null;
  } catch {
    return null;
  }
}

// The same answer for a whole list of commits, in ONE subprocess. This repository carries about 140 tags the walk
// cannot join, and one `git show` each cost 41 s on this host (a process spawn here is 100-300 ms against 2 ms for
// the read): a gate that is wired into every landing cannot afford that for a question git can answer in one call.
// `cat-file --batch` answers in request order, one entry per spec - `<oid> blob <size>\n<bytes>\n`, or
// `<spec> missing\n` - so the parse below walks the specs and the bytes together rather than trusting the output
// to be newline-delimited. A commit whose package.json cannot be read is absent from the map, which is the same
// `null` readVersionAtCommit gives.
export function readVersionsAtCommits(root = process.cwd(), commits = []) {
  const specs = [...new Set((commits || []).filter(Boolean))];
  const out = new Map();
  if (!specs.length) return out;
  let raw;
  try {
    raw = execFileSync("git", ["cat-file", "--batch"], {
      cwd: repoRoot(root),
      input: specs.map((c) => `${c}:package.json`).join("\n") + "\n",
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 120000,
      maxBuffer: 256 * 1024 * 1024,
    });
  } catch {
    return out; // the caller treats an absent entry as "cannot read" rather than guessing a version
  }
  let at = 0;
  for (const spec of specs) {
    const nl = raw.indexOf(0x0a, at);
    if (nl < 0) break;
    const header = raw.toString("utf8", at, nl);
    at = nl + 1;
    if (!/^[0-9a-f]{40,64} blob \d+$/.test(header)) continue; // `<spec> missing`, `<spec> ambiguous`, ...
    const size = Number(header.split(" ")[2]);
    const body = raw.toString("utf8", at, at + size);
    at += size + 1; // the newline cat-file writes after the object
    try {
      const parsed = JSON.parse(body);
      if (parsed && parsed.version != null) out.set(spec, String(parsed.version).trim());
    } catch {
      /* an unreadable package.json declares nothing */
    }
  }
  return out;
}

// Which of these commits this checkout has at all, in one call. A tag on origin can name a commit this clone has
// never fetched; the gate names those rather than calling them held or orphans. `cat-file --batch-check` answers
// one line per spec, in order, with `<spec> missing` for the ones it cannot see.
export function commitsPresent(root = process.cwd(), commits = []) {
  const specs = [...new Set((commits || []).filter(Boolean))];
  const out = new Set();
  if (!specs.length) return out;
  let raw;
  try {
    raw = execFileSync("git", ["cat-file", "--batch-check"], {
      cwd: repoRoot(root),
      input: specs.map((s) => `${s}^{commit}`).join("\n") + "\n",
      encoding: "utf8",
      stdio: ["pipe", "pipe", "ignore"],
      timeout: 120000,
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return out;
  }
  raw.split("\n").forEach((line, i) => {
    if (i < specs.length && / commit \d+$/.test(line)) out.add(specs[i]);
  });
  return out;
}

// ---------- ancestry: a tag is an anchor only where the release branch carries its commit ----------
//
// THE ANCHOR IS JUDGED AGAINST MAIN, NOT AGAINST THE REF THAT HAPPENS TO BE CHECKED OUT. A tag is a
// repository-wide claim, and a reader of main can only follow a commit main carries, so a tag whose commit main
// never took is not an anchor whatever package.json at that commit says. `git rev-list main` answers "is this on
// main" for every tag in ONE subprocess; asking `merge-base --is-ancestor` 855 times took minutes on this history.
//
// `branchesHolding` answers the other half of a refusal: which branch the commit sits on instead. A commit no
// branch holds is reachable only by its own tag. That is the difference between a claim somebody can still land
// and a fossil of a rewritten history, so the callers name it rather than lumping the two together.
export function readReachable(root = process.cwd(), ref = "main") {
  const at = repoRoot(root);
  let commit;
  try {
    commit = execFileSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], {
      cwd: at,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 20000,
    }).trim();
  } catch {
    return null; // no such ref: the caller must say it cannot judge ancestry rather than pass every tag
  }
  if (!commit) return null;
  const raw = execFileSync("git", ["rev-list", commit], {
    cwd: at,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 256 * 1024 * 1024,
    timeout: 120000,
  });
  return { ref, commit, commits: new Set(raw.split("\n").filter(Boolean)) };
}

export function branchesHolding(root = process.cwd(), commit) {
  if (!commit) return [];
  try {
    return git(repoRoot(root), [
      "for-each-ref",
      "--contains",
      commit,
      "--format=%(refname:short)",
      "refs/heads",
      "refs/remotes",
    ])
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    return []; // a commit git cannot walk is held by nothing this checkout can name
  }
}

// The commits any branch or remote branch carries, in one walk. It is the cheap half of "which branch holds this
// tag": a commit missing from this set is a fossil and needs no per-tag `for-each-ref --contains` (89 of those on
// this repository cost a minute), while the handful that are in it get their branch named one call each.
export function readBranchReach(root = process.cwd()) {
  try {
    const raw = execFileSync("git", ["rev-list", "--branches", "--remotes"], {
      cwd: repoRoot(root),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      maxBuffer: 256 * 1024 * 1024,
      timeout: 120000,
    });
    return new Set(raw.split("\n").filter(Boolean));
  } catch {
    return null; // the caller names no branch rather than claiming there is none
  }
}

// The history and the tags it should be anchored by, joined. `transitions` is every change to the version line in
// the order it happened (a number that went backwards is visible there); `versions` is the first appearance of
// each number, each carrying its tag, or null when the bump was never tagged.
//
// `mainRef` is opt-in because only the two release tools judge a tag against main: when it is given, every tag
// carries `onMain` (true, false, or absent when the ref could not be read), and `main` records which commit was
// judged. A caller that does not ask pays no ancestry walk.
export function readReleaseHistory({ root = process.cwd(), ref = "HEAD", mainRef = null } = {}) {
  const transitions = readVersionHistory({ root, ref });
  const byName = new Map(readTags(root).map((t) => [t.name, t]));
  const main = mainRef ? readReachable(root, mainRef) : null;
  const mark = (t) => (t && main ? { ...t, onMain: main.commits.has(t.commit) } : t);
  const versions = firstAppearances(transitions).map((v) => {
    const tag = byName.get(`v${v.version}`) || null;
    return { ...v, tag: mark(tag) };
  });
  const known = new Set(versions.map((v) => `v${v.version}`));
  // A version the ref's walk does not carry is not automatically a false claim: a live branch bumps and tags
  // before it lands, and that tag is honest about its own commit. Read each such commit's tree and record what it
  // says, so the tools report only the tags whose own package.json does not declare the number. One batched read
  // for all of them: this is the group that made a 41 s gate out of a list of `git show`s.
  const unjoined = [...byName.values()].filter((t) => t.version && !known.has(t.name));
  const declared = readVersionsAtCommits(root, unjoined.map((t) => t.commit));
  const orphanTags = unjoined.map((t) => ({ ...mark(t), declares: declared.get(t.commit) === t.version }));
  const commit = git(repoRoot(root), ["rev-parse", `${ref}^{commit}`]).trim();
  return {
    ref,
    commit,
    main: main ? { ref: main.ref, commit: main.commit, commits: main.commits } : null,
    transitions,
    versions,
    tags: [...byName.values()].map(mark),
    orphanTags,
  };
}

// Every version tag whose commit main never carried, each with the branches that still hold it. `release` says the
// ref carries that version (so a render prints its section and the gate expects its anchor at `releaseSha`);
// `ownTopAnchor` says it is the ref's own newest bump, tagged on the commit the ref's walk says declared it. That
// last shape is the pre-landing anchor `version.mjs apply` writes, and docs/versioning.md has the branch carry it
// so the gate can read it, so the tools hold it rather than refuse it.
//
// A tag with no branch at all is a fossil of a rewritten history: no commit can still be landed from it. It is
// returned too, and the callers report it as a note, because a refusal nobody can act on is noise in every
// landing's gate.
export function offMainTags(history, { root = process.cwd() } = {}) {
  if (!history || !history.main) return [];
  const top = history.versions[history.versions.length - 1] || null;
  const byVersion = new Map(history.versions.map((v) => [v.version, v]));
  const onBranch = readBranchReach(root);
  return history.tags
    .filter((t) => t.version && t.onMain === false)
    .map((t) => {
      const v = byVersion.get(t.version) || null;
      const held = onBranch ? onBranch.has(t.commit) : true;
      return {
        ...t,
        release: Boolean(v),
        releaseSha: v ? v.sha : null,
        ownTopAnchor: Boolean(v && top && v.version === top.version && t.commit === v.sha),
        branches: held ? branchesHolding(root, t.commit) : [],
      };
    });
}

// Where a number may be anchored: the commit whose patch FIRST writes it to package.json's top-level version
// line, in the history reachable from `ref` — the same walk, and the same first-appearance rule, the gate
// judges. A ref's TREE is not an anchor: a changelog render commit on top of a bump still reads the bumped
// number, and a tag placed there names a commit whose diff touches only CHANGELOG.md. That mis-anchor is why
// `version.mjs tag` asks this function instead of reading the tree and tagging the tip.
//
// `declaration` is null when the walk has no commit writing that number — a merge resolution that changed the
// line is invisible to `git log -p` unless -m/--cc is given, and a shallow clone can hide the commit that
// declared it. Both leave no honest anchor, so the caller refuses rather than falling back to the tip.
export function findDeclaration({ root = process.cwd(), ref = "HEAD", version } = {}) {
  const history = readReleaseHistory({ root, ref });
  const want = String(version == null ? "" : version).trim();
  return {
    ref: history.ref,
    tip: history.commit,
    version: want,
    declaration: history.versions.find((v) => v.version === want) || null,
    versions: history.versions,
  };
}
