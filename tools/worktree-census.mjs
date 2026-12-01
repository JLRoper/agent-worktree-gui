#!/usr/bin/env node
// tools/worktree-census.mjs
//
//   node tools/worktree-census.mjs                      the census of this checkout, as markdown
//   node tools/worktree-census.mjs --repo <dir>          another repository
//   node tools/worktree-census.mjs --json                the same rows as JSON
//   node tools/worktree-census.mjs --md <file>           write the markdown to a file as well
//   node tools/worktree-census.mjs --html <file>         write a standalone page
//   node tools/worktree-census.mjs --title <text>        the page's title
//
// Each row is one worktree: its branch, the branch it was cut from (parent), whether that branch's tip is contained
// in the parent, its last commit date and its idle age. The census READS ONLY - it removes nothing, merges nothing
// and writes no state. A tree whose branch reads "merged: yes" is still on disk afterwards, deliberately: the reader
// keeps the trees after use so he can tell whether the board creates too many.
//
// Parents come from the panel's two cut books when they exist (`branch-parents.json` and `parents.json` under the
// resolved state directory), and from git's own reflog creation line when they do not. `--no-books` skips the books
// and asks the reflog alone, which is what a repository outside this panel gets anyway.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveLayout } from "../lib/paths.js";
import { census, censusHtml, censusText, parentsFromBooks } from "../lib/worktree-census.js";

function fail(message, code = 2) {
  process.stderr.write(`worktree-census: ${message}\n`);
  process.exit(code);
}

function usage() {
  process.stdout.write(`worktree-census - every worktree, its branch, parent, merge state and idle age

  node tools/worktree-census.mjs [options]

  --repo <dir>      the repository to census (default: this checkout)
  --project <name>  the panel project name, for the books and the heading
  --json            print JSON instead of markdown
  --md <file>       also write the markdown to <file>
  --html <file>     also write a standalone HTML page to <file>
  --title <text>    the HTML page's title (default: Worktree census)
  --no-books        ignore the panel's cut books; resolve parents from each branch's reflog only
  -h, --help        this text
`);
}

const argv = process.argv.slice(2);
const opts = { repo: null, project: null, json: false, md: null, html: null, title: "Worktree census", books: true };
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  const value = () => {
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) fail(`${arg} needs a value`);
    i += 1;
    return next;
  };
  if (arg === "-h" || arg === "--help") {
    usage();
    process.exit(0);
  } else if (arg === "--repo") opts.repo = value();
  else if (arg === "--project") opts.project = value();
  else if (arg === "--json") opts.json = true;
  else if (arg === "--md") opts.md = value();
  else if (arg === "--html") opts.html = value();
  else if (arg === "--title") opts.title = value();
  else if (arg === "--no-books") opts.books = false;
  else fail(`unknown option ${arg}`);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(opts.repo || path.join(here, ".."));
if (!existsSync(repo)) fail(`no such directory: ${repo}`);

// The panel's own layout says where the two cut books live. A repository this panel does not manage simply has no
// books, and the reflog answers instead.
let project = opts.project;
let mainBranch = "main";
let parents = new Map();
if (opts.books) {
  let layout = null;
  try {
    layout = resolveLayout({ here: repo });
  } catch {
    layout = null;
  }
  const configured = (layout?.config?.projects || []).find((p) => p && p.path && path.resolve(p.path) === repo);
  if (configured) {
    project = project || configured.name || project;
    mainBranch = configured.mainBranch || mainBranch;
  }
  const readJson = (file) => {
    if (!file || !existsSync(file)) return null;
    try {
      return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch (e) {
      process.stderr.write(`worktree-census: ${file} is unreadable (${String((e && e.message) || e)}); continuing without it\n`);
      return null;
    }
  };
  parents = parentsFromBooks({
    cutBook: readJson(layout?.paths?.branchParentsFile),
    parentBook: readJson(layout?.paths?.parentsFile),
    project,
  });
}

const result = await census({ repoDir: repo, project, mainBranch, parents });
if (!result.ok) fail(result.error, 1);

if (opts.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
else process.stdout.write(censusText(result));

if (opts.md) {
  mkdirSync(path.dirname(path.resolve(opts.md)), { recursive: true });
  writeFileSync(path.resolve(opts.md), censusText(result));
  process.stderr.write(`worktree-census: wrote ${path.resolve(opts.md)}\n`);
}
if (opts.html) {
  const pkg = readJsonSafe(path.join(here, "..", "package.json"));
  const gitOut = (args) => {
    try {
      return execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return "";
    }
  };
  mkdirSync(path.dirname(path.resolve(opts.html)), { recursive: true });
  writeFileSync(
    path.resolve(opts.html),
    censusHtml(result, {
      title: opts.title,
      version: pkg?.version || null,
      baseSha: gitOut(["rev-parse", "--short=12", "HEAD"]) || null,
      branch: gitOut(["rev-parse", "--abbrev-ref", "HEAD"]) || null,
    }),
  );
  process.stderr.write(`worktree-census: wrote ${path.resolve(opts.html)}\n`);
}

function readJsonSafe(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}
