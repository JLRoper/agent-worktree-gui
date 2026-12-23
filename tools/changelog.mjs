#!/usr/bin/env node
// tools/changelog.mjs — render CHANGELOG.md from the commits between consecutive version tags.
//
// WHY: the panel tells a reader which build a tab is running (`v0.84.0 · …` on the board's config line), and the
// question that follows is always "what changed since then". A version number alone cannot answer it; a tag at
// the commit that declared the number plus the commits between consecutive tags can. So this reads
// tools/release-history.mjs's walk (the same one tools/verify-version-tags.mjs gates) and writes one section per
// release, newest first, with the commits grouped by what a reader gets from them.
//
//   node tools/changelog.mjs                    rewrite CHANGELOG.md at the repository root
//   node tools/changelog.mjs --check            exit 1 when the file on disk is not what the history renders
//                                               (writes nothing; the CI-shaped use)
//   node tools/changelog.mjs --since v0.80.0    print only the releases after v0.80.0 - "my build vs now"
//   node tools/changelog.mjs --out <path>       write somewhere else
//   node tools/changelog.mjs --no-links         plain text, no commit or compare links - the deliberate opt-out for
//                                               a mirror this tool can find no GitHub remote on
//   node tools/changelog.mjs --full             rebuild every release from the first tag, ignoring what the file
//                                               already carries (see below)
//   node tools/changelog.mjs --ref <ref>        render from another ref (default HEAD): a branch's release line is
//                                               not main's, and its own bump must not become a section
//   node tools/changelog.mjs --main <ref>       the branch a release tag must be an ancestor of (default main)
//
// A RELEASE TAG MUST NAME A COMMIT MAIN CARRIES. The render writes one section per release, each naming the commit
// that first declared the number, and it refuses when a version tag for a section it is about to write points at a
// commit main never carried: the section would link a sha no reader of main can open, and the header's own claim
// ("anchored at the commit that first declared it on main") would be false. The check is on the sections this run
// writes and nothing else - a kept section is the file's own business and the gate's, and another branch's unlanded
// bump is not this render's claim - so a render of main is never blocked by a neighbour's draft. The tag, its
// commit and the branch holding it are named, so the repair is one `git tag -f` or one delete.
//
// THE RENDER IS INCREMENTAL, BECAUSE A FULL ONE DOES NOT FINISH INSIDE A LANDING. A section costs one
// `git log <previous-tag>..<tag>` subprocess, and this repository has hundreds of releases: the full walk ran to
// more than five minutes, past `tools/land.mjs`'s 600 second foreground cap, so the landing's post-merge render
// could never complete and CHANGELOG.md fell releases behind the base. A post-merge render only has to answer for
// the releases the file does NOT name yet — every section already in it was rendered from the same history and
// states for itself which commits it carries. So the default render reads CHANGELOG.md, keeps those sections byte
// for byte, lists commits only for the versions above the newest one it carries (and for a hole below it), and
// rewrites the header's count and range from the same sections. `--full` is the complete rebuild from the first
// tag: use it for a file damaged past what a forward render repairs, or when the whole history is wanted at once.
// The two agree on a file that was written by a render and is only missing its newest releases.
//
// The grouping is the conventional-commit prefix each subject already carries:
// perf/Performance, refactor/style/build/ci/revert/Changed, docs/doc/test/Docs & tests, and everything else
// (chore:, a bare subject) under Other. Merge commits are dropped: a merge says how the work arrived, not what
// changed.
//
// THE SCOPE IS THIS REPOSITORY'S OWN WORK. A docs commit that names another project - in its subject, or in a
// path it adds or edits - is left out of the release it fell in, and a section the file already carries that
// names one is rendered again rather than kept, so a report that already reached CHANGELOG.md is repaired by the
// next forward render instead of waiting for a `--full` walk the landing cannot afford. The projects are listed
// in tools/changelog-scope.json, one deliberate edit per project, and .githooks/commit-msg reads the same list and
// refuses the commit: the render half is the repair, the hook half is the stop. A commit that DELETES another
// project's report is this repo's own cleanup and stays in the changelog.
//
// A SALVAGE COMMIT IS NOT A RELEASE. The panel saves a reaped run's uncommitted files as `wip: row <id> salvaged
// from run <run>`, and `wip:` is not a conventional prefix, so such a commit used to fall through to "### Other"
// and read as a change this release ships. It is dropped from the release it fell in, beside another project's
// report and by the one predicate in tools/changelog-scope.mjs (`isSalvageSubject`), and the commits AROUND it
// are untouched: the drop is one commit, never the feature commit that follows it. tools/land-pr.mjs reads the
// same predicate and folds the commit into its successor before the merge, so the subject stops reaching the
// base at all. The lines a file already carries are the file's own history (a forward render keeps them byte for
// byte): a full render is what rewrites an old section, and that is a deliberate, minutes-long run.
//
// THE LANDING'S OWN VERSION BUMP IS NOT AN ENTRY, IT IS THE VERSION LINE. land:pr writes its bump as its own commit,
// `chore: <version> - the version this landing carries`, and that commit is what the release tag anchors. A section
// lists every commit between two tags, so the bump was published as a bullet - the only bullet of a release the
// landing carried nothing else for, and one line of noise in every other release, which tells a reader what the
// heading above it already said. `tools/changelog-scope.mjs`'s `isLandingBumpSubject` drops it by its exact shape
// AND by naming the same version as the release, and counts it apart from the scope's docs commits and the salvage
// commits (`bumped`), so the CLI can say how many were left out rather than the omission being silent. A release
// left with nothing listed still reports its version: its heading keeps its number, date, anchor and compare link,
// and its body is one line saying the range carried nothing but that bump. Releases are NOT folded together - one
// section per release is what `parseChangelog` and the forward render seed on, and a bump-only release is rare
// enough (the landing almost always carries work) that a fold would buy one line and cost the file's own shape.
// A `chore:` commit that is not this bump - a real tidy-up, or a chore that names another version because a sibling
// lane's bump arrived with a merge - does not match and stays listed under Other exactly as it did before.
//
// THE LINKS COME FROM THE CLONE'S OWN REMOTES. The resolver takes the first remote whose URL is a GitHub one,
// preferring `origin` when it exists: a clone whose GitHub remote is named otherwise is still a clone of the same
// repository, and its changelog deserves its links. With links on — the default — and no GitHub remote to take them
// from, the render REFUSES. The old behaviour read a remote named `origin` and nothing else, so such a clone got a
// link-less file that read exactly like a successful render, `--check` could never agree with the file it had just
// written, and the base's own landing step (`tools/land.mjs` renders through this module too) would strip the links
// the base's changelog carries and commit that. `--no-links` is the deliberate way to write a link-less file.

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { branchesHolding, compareVersions, readReleaseHistory, repoRoot } from "./release-history.mjs";
import { foreignCommit, landingBumpCommit, loadScope, salvageCommit, sectionNamesForeignProject } from "./changelog-scope.mjs";

// The order a reader scans a release in: what is new, what was fixed, what got faster, what moved, what is
// housekeeping. A group with no commits is not printed.
export const GROUPS = [
  ["added", "Added"],
  ["fixed", "Fixed"],
  ["performance", "Performance"],
  ["changed", "Changed"],
  ["docs", "Docs & tests"],
  ["other", "Other"],
];

const TYPES = {
  feat: "added",
  fix: "fixed",
  perf: "performance",
  refactor: "changed", style: "changed", build: "changed", ci: "changed", revert: "changed",
  docs: "docs", doc: "docs", test: "docs", tests: "docs",
  chore: "other",
};

export function classify(subject) {
  const m = /^([A-Za-z][A-Za-z0-9_-]*)(\([^)]*\))?!?:/.exec(String(subject || ""));
  return m ? TYPES[m[1].toLowerCase()] || "other" : "other";
}

// Group a release's commits, keeping each group's own chronological order. Returns [[key, label, commits], …].
export function groupCommits(commits) {
  const buckets = new Map(GROUPS.map(([key]) => [key, []]));
  for (const c of commits) buckets.get(classify(c.subject)).push(c);
  return GROUPS.filter(([key]) => buckets.get(key).length).map(([key, label]) => [key, label, buckets.get(key)]);
}

// One entry per version, oldest first, each with the commits its range adds over the previous version. `seen`
// is the guard for a non-linear history: two ranges can share a commit when a side branch was merged, and the
// earlier release keeps it rather than both printing it.
//
// `startIndex` and `skip` are what make a FORWARD render cheap: `startIndex` drops the releases below the oldest
// one the file already carries (their sections are the file's, and their ranges are never listed), and `skip`
// returns a release with no commits listed at all because its section is being kept verbatim. `previous` is still
// read from the full walk, so a section rendered above the seed still names the tag it followed.
//
// `scope` is tools/changelog-scope.mjs's list: a docs commit that names another project is not this repo's work
// and is left out of the release it fell in, and `dropped` records how many were, so the CLI can say so rather
// than the omission being invisible. A deletion of another project's report is not a match (the file's status is
// D), which is what keeps the commit that removed the reports in the changelog.
//
// A SALVAGE commit is left out whatever the scope list says, and counted apart (`salvaged`): it is machine
// provenance with no reader, so it must not be reported as another project's report. Only the commit itself is
// dropped - the list keeps its own order, so the feature commit written after the salvage still renders.
//
// THE LANDING'S OWN BUMP is left out the same way and counted apart (`bumped`): it names the version the release
// heading already reports, so as an entry it repeats the heading. The match is against THIS release's version, so a
// sibling lane's bump that arrived with a merge (naming a number this release does not carry) is still listed.
export function collectReleases(versions, listCommits, { startIndex = 0, skip = null, scope = null } = {}) {
  const seen = new Set();
  const releases = [];
  for (let i = startIndex; i < versions.length; i += 1) {
    const v = versions[i];
    const previous = i ? versions[i - 1].version : null;
    if (skip && skip(v)) {
      releases.push({ ...v, previous, commits: [], dropped: 0, salvaged: 0, bumped: 0 });
      continue;
    }
    const from = i ? versions[i - 1].sha : null;
    const listed = listCommits(from, v.sha).filter((c) => {
      if (seen.has(c.sha)) return false;
      seen.add(c.sha);
      return true;
    });
    const commits = [];
    let dropped = 0;
    let salvaged = 0;
    let bumped = 0;
    for (const c of listed) {
      if (scope && foreignCommit(c, scope)) {
        dropped += 1;
        continue;
      }
      if (salvageCommit(c)) {
        salvaged += 1;
        continue;
      }
      if (landingBumpCommit(c, v.version)) {
        bumped += 1;
        continue;
      }
      commits.push(c);
    }
    releases.push({ ...v, previous, commits, dropped, salvaged, bumped });
  }
  return releases;
}

function commitRef(repoUrl, sha) {
  const short = String(sha).slice(0, 7);
  return repoUrl ? `[\`${short}\`](${repoUrl}/commit/${sha})` : `\`${short}\``;
}

// ---------- reading the file back, and rendering forward from it ----------
//
// A section is one `git log <previous-tag>..<tag>`, so a render's cost is the number of releases it renders — 400
// subprocesses on this repository, minutes of wall clock, past the landing's 600 second cap. The file's own
// sections were rendered from the same history and each states the commits it carries, so a post-merge render only
// needs the releases the file does not name. These three functions are that half: read the file into sections,
// keep them, render the rest.

// The heading the renderer writes and nothing else in the file starts with: `## v1.53.6 — 2026-11-07 · 2 commits`.
export const SECTION_HEADING = /^## v(\d+\.\d+\.\d+) — (\d{4}-\d{2}-\d{2}) · (\d+) commits?$/;

const trimBlank = (lines) => {
  const out = lines.slice();
  while (out.length && out[out.length - 1].trim() === "") out.pop();
  while (out.length && out[0].trim() === "") out.shift();
  return out;
};

// The commit a section's meta line names — its own release's tag commit. With links that is the
// `/commit/<40 hex>` URL; without them (`--no-links`) it is the short sha in backticks. Read from the top of the
// section, because a bullet's sha is a commit the release CONTAINS, not the commit the release IS.
export function sectionSha(section) {
  const m = /(?:commit\/([0-9a-f]{40})|`([0-9a-f]{7,40})`)/.exec(String(section?.text || ""));
  return m ? m[1] || m[2] : null;
}

// Every commit the ref carries, and their short prefixes, in one `rev-list` — the one question a kept section has
// to answer. A rebase merge RE-CREATES the branch's commits with new shas, so a section rendered on the branch
// names a commit the base never carried; `tools/land.mjs` refuses that render outright, and the forward render
// must render such a section again rather than preserve it for ever. A section naming an ANCESTOR the walk no
// longer calls the version's anchor is left alone: it is the file's own section, and only `--full` rewrites those.
export function reachableShas(root, ref = "HEAD") {
  const raw = execFileSync("git", ["rev-list", ref], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 64 * 1024 * 1024,
  });
  const full = new Set(raw.split("\n").filter(Boolean));
  return { full, short: new Set([...full].map((s) => s.slice(0, 7))) };
}

export function sectionMatches(section, reachable) {
  const sha = sectionSha(section);
  if (!sha) return false;
  return reachable.full.has(sha) || reachable.short.has(sha.slice(0, 7));
}

// CHANGELOG.md read back into the release sections it carries, newest first, each with its own text and the commit
// count its heading claims, plus the prose above the first heading. A CRLF checkout is normalised: the blob is LF,
// and a render that kept the line endings it was handed would rewrite every line of a file it did not change.
export function parseChangelog(text) {
  const header = [];
  const sections = [];
  let current = null;
  const LF = String.fromCharCode(10);
  const CR = String.fromCharCode(13);
  const normalised = String(text ?? "").split(CR + LF).join(LF).split(LF);
  for (const line of normalised) {
    const m = SECTION_HEADING.exec(line);
    if (m) {
      current = { version: m[1], date: m[2], commits: Number(m[3]), lines: [line] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    } else {
      header.push(line);
    }
  }
  return {
    header: trimBlank(header),
    sections: sections.map((s) => ({ version: s.version, date: s.date, commits: s.commits, text: trimBlank(s.lines).join("\n") })),
  };
}

const NO_COMMITS = "_No commits between the two tags._";
const ONLY_THE_BUMP = "_Only the landing's own version bump: this release carried nothing else._";

// One release's section, as lines. Shared by the full render and the forward one, so a section kept from the file
// and a section rendered beside it cannot differ in shape.
function renderRelease(r, repoUrl) {
  const commits = r.commits.length;
  const lines = [`## v${r.version} — ${r.date} · ${commits} commit${commits === 1 ? "" : "s"}`, ""];
  const meta = [commitRef(repoUrl, r.sha)];
  if (repoUrl && r.previous) meta.push(`[compare v${r.previous}...v${r.version}](${repoUrl}/compare/v${r.previous}...v${r.version})`);
  else if (r.previous) meta.push(`the ${commits} commit${commits === 1 ? "" : "s"} after v${r.previous}`);
  lines.push(meta.join(" · "), "");
  if (!commits) {
    // Two different nothings, and the reader should not have to guess which one this release is: a range with no
    // commits at all, or a range whose only commit was the landing's own version bump - which IS the version line,
    // and would otherwise be published as the sole entry of the release it declares. Either way the heading above
    // still reports the version number, the date and the anchor, which is what a reader came for.
    lines.push(r.bumped ? ONLY_THE_BUMP : NO_COMMITS, "");
    return lines;
  }
  for (const [, label, group] of groupCommits(r.commits)) {
    lines.push(`### ${label}`, "");
    for (const c of group) lines.push(`- ${c.subject} (${commitRef(repoUrl, c.sha)})`);
    lines.push("");
  }
  return lines;
}

// The prose above the first section. Its range and counts describe WHAT THE FILE CARRIES, which for a forward
// render is the sections it kept plus the ones it added — not necessarily every tag the repository has.
function renderHeader({ newest, oldest, releaseCount, commitCount }) {
  if (!newest) return ["# Changelog", ""];
  const lines = ["# Changelog", ""];
  lines.push(
    "Every released version of the panel, newest first: the commits each release carried over the tag before it,",
    "grouped by what a reader gets from them. Generated from git history — `npm run changelog` rewrites this file and",
    "`npm run changelog:check` fails when it is stale. Do not edit it by hand.",
    "",
  );
  lines.push(`**What changed since the build I am running?** The board's config line names the build (\`v${newest.version} · …\`).`, "Pass that version here and read only what came after it:", "");
  lines.push("```", "npm run changelog -- --since v0.80.0", "```", "");
  lines.push(
    `${releaseCount} releases from v${oldest.version} (${oldest.date}) to v${newest.version} (${newest.date}), ` +
      `${commitCount} commits listed between the tags. The landing's own version bump`,
    "(`chore: <version> - the version this landing carries`) is the version line itself and is never listed as an",
    "entry, so a count here means entries; a release that carried nothing else says so under its own heading.",
    "Every release is anchored by an annotated tag at the commit that first declared its version on main;",
    "`npm run verify:version-tags` fails when a bump has no tag, or when a version tag names a commit main never carried.",
    "",
  );
  return lines;
}

// The file: the header, then one block per section, one blank line between them and one trailing newline.
function composeChangelog(header, blocks) {
  const lines = [...header];
  for (const b of blocks) lines.push(...b);
  return `${lines.join("\n").replace(/\n+$/, "")}\n`;
}

export function renderChangelog({ releases, repoUrl = null, since = null }) {
  const all = releases.slice().sort((a, b) => compareVersions(b.version, a.version));
  if (since) {
    const shown = all.filter((r) => compareVersions(r.version, since) > 0);
    const commitsShown = shown.reduce((n, r) => n + r.commits.length, 0);
    return composeChangelog(
      [
        `# Changes since v${since}`,
        "",
        `${shown.length} release${shown.length === 1 ? "" : "s"} after v${since}, newest first — ${commitsShown} commit${commitsShown === 1 ? "" : "s"} (the landing's own version bump not listed).`,
        "This is the same grouping CHANGELOG.md carries, cut at the build you are running.",
        "",
      ],
      shown.map((r) => renderRelease(r, repoUrl)),
    );
  }
  return composeChangelog(
    renderHeader({
      newest: all[0],
      oldest: all[all.length - 1],
      releaseCount: all.length,
      commitCount: all.reduce((n, r) => n + r.commits.length, 0),
    }),
    all.map((r) => renderRelease(r, repoUrl)),
  );
}

// The forward render: the file's own sections kept byte for byte, and a section rendered for every release above
// the oldest one it carries. `releases` is the tail of the walk from that version up, so the ranges below it are
// never listed; a release in it carrying no commits was KEPT, and `sections` supplies its text and its count.
export function renderChangelogForward({ releases, sections, repoUrl = null }) {
  const carried = new Map(sections.map((s) => [s.version, s]));
  const all = releases.slice().sort((a, b) => compareVersions(b.version, a.version));
  const blocks = [];
  const rendered = [];
  let commitCount = 0;
  for (const r of all) {
    const kept = carried.get(r.version);
    if (kept) {
      blocks.push([...kept.text.split("\n"), ""]);
      commitCount += kept.commits;
    } else {
      blocks.push(renderRelease(r, repoUrl));
      commitCount += r.commits.length;
      rendered.push(r.version);
    }
  }
  const header = renderHeader({ newest: all[0] || null, oldest: all[all.length - 1] || null, releaseCount: all.length, commitCount });
  return { text: composeChangelog(header, blocks), rendered, kept: all.length - rendered.length };
}

// Every remote this clone carries, `origin` first and then the rest in git's own order — the preference order the
// link resolver reads. Name and URL together, so a refusal can quote what it actually looked at.
export function listRemotes(root) {
  let names;
  try {
    names = execFileSync("git", ["remote"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .split("\n")
      .map((n) => n.trim())
      .filter(Boolean);
  } catch {
    return []; // not a repository, or git is not there: no remotes, which the caller refuses on rather than assumes around
  }
  const ordered = [...names.filter((n) => n === "origin"), ...names.filter((n) => n !== "origin")];
  return ordered.map((name) => ({ name, url: remoteUrl(root, name) }));
}

function remoteUrl(root, name) {
  try {
    return execFileSync("git", ["remote", "get-url", name], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return ""; // a remote whose URL cannot be read carries no GitHub URL; the name alone renders no link
  }
}

// The GitHub web URL a remote's URL names, or null for anything else — and asked of the URL, never of the remote's
// name. `origin` is a convention, not a fact: this clone may hold the same repository under `github`, `upstream` or
// anything else, while a remote NAMED origin can perfectly well point at a mirror somewhere else.
export function githubUrlFrom(remoteUrl) {
  const raw = String(remoteUrl || "").trim().replace(/\/+$/, "");
  const m = /github\.com[:/]([^/]+)\/(.+?)(?:\.git)?$/.exec(raw);
  return m ? `https://github.com/${m[1]}/${m[2]}` : null;
}

// Which remote the links come from, and what the clone carried when it could not answer one. A GitHub URL beats a
// plain one, and `origin` beats the rest among equals, because that is the name a landing pushes to and the one a
// render made by a clone cut from it would take its shas from.
export function resolveGithubRemote(root) {
  const remotes = listRemotes(root);
  const github = remotes.filter((r) => githubUrlFrom(r.url));
  const first = github.find((r) => r.name === "origin") || github[0] || null;
  return { url: first ? githubUrlFrom(first.url) : null, remote: first ? first.name : null, remotes };
}

// A GitHub remote's web URL, or null when this clone carries none (see resolveGithubRemote for which, and why).
export function githubRepoUrl(root) {
  return resolveGithubRemote(root).url;
}

// The sentence a refusal prints: what the clone has, and the one command that fixes it. A clone with nine remotes
// does not need all nine read out to learn that none of them is GitHub.
export function noGithubRemoteMessage(remotes = []) {
  const seen = remotes.length
    ? `this clone's remotes are ${remotes.map((r) => `${r.name} (${r.url || "no url"})`).join(", ")}`
    : "this clone has no remotes at all";
  return (
    `no GitHub remote to take the changelog's links from — ${seen}. ` +
    "Every release heading would be written without its commit and compare links, and --check could then never agree " +
    "with the file this tool had just written, so nothing was rendered. " +
    "Add the repository's GitHub remote (`git remote add origin https://github.com/<owner>/<repo>.git`) and run " +
    "again, or render without links on purpose with --no-links."
  );
}

// A refusal, not a git failure, so a caller can tell the two apart: tools/land.mjs renders this same file and must
// refuse alongside the CLI rather than commit a link-less render over the linked one the base carries.
export class NoGithubRemoteError extends Error {
  constructor(remotes = []) {
    super(noGithubRemoteMessage(remotes));
    this.name = "NoGithubRemoteError";
    this.remotes = remotes;
  }
}

// The other refusal: a version tag for a release this render is about to write, whose commit main never carried.
// The section would link a sha no reader of main can open, and the header's own claim ("anchored at the commit
// that first declared it") would be false the moment it was committed. Like the remote refusal it is a typed
// error, because tools/land.mjs renders through the same function and must stop rather than write it.
export class OffMainAnchorError extends Error {
  constructor(tags = []) {
    const one = (t) => {
      const held = t.branches && t.branches.length ? `held by ${t.branches.join(", ")}` : "no branch holds it";
      return `${t.name} at ${String(t.commit).slice(0, 10)} (${held})`;
    };
    const shown = tags.slice(0, 6).map(one).join("; ");
    super(
      `refused - ${tags.length} version tag${tags.length === 1 ? "" : "s"} name${tags.length === 1 ? "s" : ""} a commit ` +
        `main never carried, so the section would link a sha no reader of main can open: ${shown}` +
        (tags.length > 6 ? `, and ${tags.length - 6} more` : "") +
        ". Re-point each tag at the commit main carries, or delete it and name the branch that held it. Nothing was rendered.",
    );
    this.name = "OffMainAnchorError";
    this.tags = tags;
  }
}

// One render, from one ref, for both this CLI and tools/land.mjs: the landing's last step has to write byte for
// byte what `npm run changelog` writes, or the two disagree about the same history. Returns null when the walk
// comes back empty, so the caller refuses instead of rendering a changelog of nothing, and THROWS a
// NoGithubRemoteError when links were asked for and this clone carries no GitHub remote — a link-less file is the
// one outcome both callers must refuse, because it reads as a successful render while no check can ever agree with
// it and the base's own landing step would commit it over a file that has its links.
//
// `full` rebuilds every release from the first tag. The default renders FORWARD from what CHANGELOG.md already
// carries (the note at the top of this file says why), and the seed is always the repository's own CHANGELOG.md —
// never `--out`: the versions are read from the file the repository carries, and a render written elsewhere must
// still start where that file reaches.
export function renderRepo({ root = process.cwd(), ref = "HEAD", mainRef = "main", links = true, full = false, moveTag = null } = {}) {
  const history = readReleaseHistory({ root, ref, mainRef });
  if (!history.versions.length) return null;
  const found = resolveGithubRemote(root);

  // WHAT THIS RENDER IS ABOUT TO CLAIM. A section the render writes names the first-declaration commit, and a tag
  // main never carried says the number was released from a commit no reader of main can open, so the section would
  // link a sha main cannot follow and the header's claim would be false. The check is on the releases this run
  // WRITES and nothing else: a kept section is the file's own business and the gate's, and a version tag for
  // another branch's unlanded bump is not this render's claim at all (a render of main must not be blocked by a
  // neighbour's draft). That is why this runs after the walk and not as a scan of every tag in the repository.
  //
  // THE LANDING OWNS ONE ANCHOR, AND NAMES IT. `moveTag` is the version whose `v<version>` tag the CALLER is about
  // to move onto the commit this ref carries: tools/land.mjs renders here and then runs tools/release-tag.mjs,
  // which re-points exactly that tag. A rebase merge re-creates the branch's bump commit, so once main carries it
  // the tag legitimately names the branch's pre-merge sha while the walk declares the number at the merged one;
  // refusing it would deadlock the landing, because the step that repairs it runs after this render.
  //
  // TWO SHAPES ARE EXEMPT, AND BOTH NAME THE SAME ANCHOR. A tag that names the commit THIS ref's walk says first
  // declared the number is the branch's own pre-landing anchor (`version.mjs apply` wrote it so the gate can read
  // it), and a tag named by `moveTag` is the one the landing is about to move. The allowance is the caller's and
  // never a rule this renderer infers: a plain render of main, and the `--check` gate, carry no `moveTag`, which
  // is what tells a pre-merge twin, repaired by the landing, apart from a tag force-moved onto a side branch while
  // main declares the number on a commit of its own - that one is still refused.
  const here = (r) => Boolean(r.tag && r.sha && r.tag.commit === r.sha);
  const moved = (r) => Boolean(moveTag && r.tag && r.tag.name === `v${r.version}` && String(moveTag) === String(r.version));
  const refuseUnlanded = (written) => {
    const off = written.filter((r) => r.tag && r.tag.onMain === false && !here(r) && !moved(r));
    if (!off.length) return;
    throw new OffMainAnchorError(
      off.map((r) => ({ ...r.tag, version: r.version, branches: branchesHolding(root, r.tag.commit) })),
    );
  };

  if (links && !found.url) throw new NoGithubRemoteError(found.remotes);
  const repoUrl = links ? found.url : null;
  const common = { repoUrl, remote: links ? found.remote : null, remotes: found.remotes };
  const scope = loadScope(root);
  const listAll = (from, to) => listCommits(root, from, to);

  // `--no-links` is an opt-out about the FILE, not only about the releases this run adds: a section kept from a
  // linked file would keep its links, so a linked file is not a seed for a link-less render. `--full` seeds from
  // nothing on purpose: it rebuilds every section from the walk.
  const carried = readChangelog(path.join(root, "CHANGELOG.md"));
  const seed = full ? null : !links && carried && carried.sections.some((s) => /\]\(https?:\/\//.test(s.text)) ? null : carried;
  if (seed && seed.sections.length) {
    const reachable = reachableShas(root, ref);
    // Keep only sections naming a commit this ref carries. A section naming a sha the ref never had is a branch
    // render whose commits the merge re-created, and the base's own render step exists to repair exactly that;
    // anything the ref does carry is the file's section, kept as it stands.
    const sections = seed.sections.filter((s) => sectionMatches(s, reachable));
    // A section whose bullets name another project is NOT kept: it is rendered again from its own range, where
    // collectReleases leaves the foreign commits out. So a file that already carries the report repairs itself
    // on the next forward render, without the minutes-long `--full` walk a landing cannot afford.
    const keepable = sections.filter((s) => !sectionNamesForeignProject(s.text, scope));
    const kept = new Set(keepable.map((s) => s.version));
    // The walk's own order decides where the file's oldest section starts: every version below it is history the
    // file deliberately begins after, so its range is never listed and its section is never regenerated. It starts
    // at the oldest version the file NAMES, not at the oldest the file still matches, so a section that stopped
    // matching is rendered again in place instead of being dropped with the releases below it.
    const named = new Set(seed.sections.map((s) => s.version));
    const startIndex = history.versions.findIndex((v) => named.has(v.version));
    if (startIndex >= 0) {
      const releases = collectReleases(history.versions, listAll, { startIndex, skip: (v) => kept.has(v.version), scope });
      refuseUnlanded(releases.filter((r) => !kept.has(r.version)));
      const forward = renderChangelogForward({ releases, sections: keepable, repoUrl });
      return {
        ...common,
        scope,
        releases,
        text: forward.text,
        releaseCount: releases.length,
        kept: forward.kept,
        rendered: forward.rendered,
        dropped: droppedOf(releases),
        salvaged: salvagedOf(releases),
        bumped: bumpedOf(releases),
        mode: "forward",
      };
    }
  }
  const releases = collectReleases(history.versions, listAll, { scope });
  refuseUnlanded(releases);
  return {
    ...common,
    scope,
    releases,
    text: renderChangelog({ releases, repoUrl }),
    releaseCount: releases.length,
    kept: 0,
    rendered: releases.map((r) => r.version),
    dropped: droppedOf(releases),
    salvaged: salvagedOf(releases),
    bumped: bumpedOf(releases),
    mode: "full",
  };
}

// How many commits the scope left out of a walk: the CLI says so on every render, so an omission is a printed
// fact rather than a section that silently got shorter.
function droppedOf(releases) {
  return releases.reduce((n, r) => n + (r.dropped || 0), 0);
}

// The salvage commits left out, counted apart from the scope's docs commits: the two are different reasons for
// an omission, and one sentence must not claim the other's number.
function salvagedOf(releases) {
  return releases.reduce((n, r) => n + (r.salvaged || 0), 0);
}

// The landing's own version bumps left out of the entries, counted apart again: a release's own bump is not an
// omission from its history (the heading still reports the version), it is a commit that never had a bullet.
function bumpedOf(releases) {
  return releases.reduce((n, r) => n + (r.bumped || 0), 0);
}

function readChangelog(file) {
  try {
    return parseChangelog(readFileSync(file, "utf8"));
  } catch {
    return null; // a missing file carries nothing to keep: the render falls back to the whole walk
  }
}

// Every commit in the range, with the status and path of each file it changed. The paths are read in the SAME
// `git log` as the subjects: the scope guard needs them to tell a commit that ADDS another project's report (out
// of the changelog) from one that DELETES it (this repo's own cleanup), and a second pass over the range would
// double the subprocesses a forward render already saves.
function listCommits(root, from, to) {
  const range = from ? `${from}..${to}` : to;
  const raw = execFileSync("git", ["log", "--reverse", "--no-merges", "--name-status", "--format=%H%x1f%ad%x1f%s", "--date=short", range], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 64 * 1024 * 1024,
  });
  const commits = [];
  let current = null;
  for (const line of raw.split("\n")) {
    if (!line) continue;
    if (line.includes("\x1f")) {
      const [sha = "", date = "", subject = ""] = line.split("\x1f");
      current = { sha: sha.trim(), date: date.trim(), subject: subject.trim(), files: [] };
      commits.push(current);
      continue;
    }
    if (!current) continue;
    // A / M / D line is "<status>\t<path>"; a rename or copy is "R100\t<from>\t<to>" and is judged by where the
    // file went, because that is the path a reader of this release would open.
    const [status = "", firstName = "", secondName = ""] = line.split("\t");
    if (!status || !firstName) continue;
    const renamed = status.startsWith("R") || status.startsWith("C");
    current.files.push(renamed ? { status: status[0], from: firstName, path: secondName || firstName } : { status: status[0], path: firstName });
  }
  return commits;
}

function parseArgs(argv) {
  const opt = { out: "CHANGELOG.md", check: false, since: null, links: true, full: false, ref: "HEAD", main: "main", help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--check") opt.check = true;
    else if (a === "--full") opt.full = true;
    else if (a === "--out") opt.out = String(argv[(i += 1)] || "");
    else if (a === "--since") opt.since = String(argv[(i += 1)] || "");
    else if (a === "--ref") opt.ref = String(argv[(i += 1)] || "HEAD");
    else if (a === "--main") opt.main = String(argv[(i += 1)] || "main");
    else if (a === "--no-links") opt.links = false;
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
    console.error(`changelog: ${e.message}`);
    return 2;
  }
  if (opt.help) {
    console.log("node tools/changelog.mjs [--check] [--since <version>] [--out <path>] [--no-links] [--full] [--ref <ref>] [--main <ref>]");
    console.log("  renders CHANGELOG.md from the commits between consecutive v<version> tags.");
    console.log("  By default the render is INCREMENTAL: the sections CHANGELOG.md already carries are kept byte for");
    console.log("  byte and only the releases above them are rendered, which is what lets a post-merge render finish.");
    console.log("  --full        rebuild every release from the first tag (minutes on a history this size)");
    console.log("  --ref <ref>   render from another ref (default HEAD); a branch's release line is not main's");
    console.log("  --main <ref>  the branch a release tag must be an ancestor of (default main)");
    console.log("  The commit and compare links come from this clone's first GitHub remote (origin wins).");
    console.log("  A clone carrying no GitHub remote is REFUSED - the file would be link-less and --check could");
    console.log("  never agree with it. `--no-links` writes that file deliberately.");
    console.log("  A release's own version bump (`chore: <version> - the version this landing carries`) is not listed");
    console.log("  as an entry: it is the version line. A release that carried nothing else says so under its heading.");
    console.log("  A version tag for a release the render would write, naming a commit main never carried, is");
    console.log("  REFUSED too: the section would link a sha no reader of main can open.");
    return 0;
  }

  const root = repoRoot(process.cwd());
  let rendered;
  try {
    rendered = renderRepo({ root, ref: opt.ref, mainRef: opt.main, links: opt.links, full: opt.full || Boolean(opt.since) });
  } catch (e) {
    if (e instanceof NoGithubRemoteError) {
      console.error(`changelog: ${e.message}`);
      return 2;
    }
    if (e instanceof OffMainAnchorError) {
      console.error(`changelog: ${e.message}`);
      return 1; // a finding about the tags, not a tool that could not run
    }
    throw e;
  }
  if (!rendered) {
    console.error("changelog: package.json's history came back empty — refusing to render a changelog of nothing");
    return 2;
  }
  const { releases, repoUrl, remote, text, releaseCount, kept, dropped, salvaged, bumped, rendered: renderedVersions, mode } = rendered;

  if (opt.since) {
    const want = opt.since.replace(/^v/, "");
    if (!releases.some((r) => r.version === want)) {
      console.error(`changelog: no release v${want}. Known: v${releases[0].version} .. v${releases[releases.length - 1].version}`);
      return 2;
    }
    process.stdout.write(renderChangelog({ releases, repoUrl, since: want }));
    return 0;
  }

  const out = path.resolve(root, opt.out);
  if (opt.check) {
    let disk = null;
    try {
      disk = readFileSync(out, "utf8");
    } catch {
      /* missing is stale */
    }
    // A checkout with core.autocrlf hands this file back with CRLF while the render is LF; the content is the
    // same file, so compare the lines rather than the bytes.
    const same = disk !== null && disk.replace(/\r\n/g, "\n") === text;
    if (!same) {
      console.error(`changelog: ${path.relative(root, out)} is out of date — run npm run changelog and commit the result`);
      return 1;
    }
    console.log(`changelog: ${path.relative(root, out)} is current — ${releaseCount} releases`);
    return 0;
  }
  writeFileSync(out, text);
  const commits = parseChangelog(text).sections.reduce((n, s) => n + s.commits, 0);
  const how = mode === "full" ? "full rebuild" : `${kept} kept, ${renderedVersions.length} rendered`;
  console.log(
    `changelog: wrote ${path.relative(root, out)} — ${releaseCount} releases (${how}), ${commits} commits, ` +
      `${text.length} chars${repoUrl ? `, links from ${remote}` : ", no links: --no-links was asked for"}` +
      (dropped ? `, ${dropped} docs commit${dropped === 1 ? "" : "s"} named another project and ${dropped === 1 ? "was" : "were"} left out` : "") +
      (salvaged ? `, ${salvaged} salvage commit${salvaged === 1 ? "" : "s"} ${salvaged === 1 ? "was" : "were"} left out` : "") +
      (bumped ? `, ${bumped} landing version bump${bumped === 1 ? "" : "s"} ${bumped === 1 ? "is" : "are"} the version line and ${bumped === 1 ? "was" : "were"} not listed` : ""),
  );
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main(process.argv.slice(2)));
}
