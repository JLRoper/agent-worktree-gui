// THE WORKTREE CENSUS: every tree on one repository, in one read the reader can scan.
//
// The steward answers "which tree may be deleted". This answers the question the reader actually asks about a board
// that keeps growing: "is it making too many trees, and are they landing?" One row per tree, with the facts that
// answer it:
//
//   branch      the branch the tree holds (null in a detached HEAD)
//   parent      the branch it was cut from - the cut book (`branch-parents.json`), then the parent book
//               (`parents.json`), then git's own reflog creation line; nothing else is close enough to a parent
//   merged      whether that branch's TIP IS CONTAINED in its parent. `git rev-list --count <parent>..<branch>` is 0
//               exactly when the parent contains the branch, and its count is the work still outside the parent.
//               This is the reader's rule 4 in one column: a landing leaves no implementation branch unmerged, and
//               the tree may still stand on disk afterwards.
//   lastCommit  the branch's own last commit date
//   idle        now - lastCommit, printed as one short age
//
// THE CENSUS ONLY READS. It removes nothing, merges nothing, writes no state and does not require the panel to be
// running; the one thing a caller may do with it is render a page. A tree whose branch is merged still stands after
// the census, on purpose - the reader keeps the trees so he can tell whether the board creates too many.
import path from "node:path";
import { gitIn } from "./scan.js";
import { isMainName, reflogCut } from "./parents.js";
import { worktrees } from "./steward.js";

const norm = (p) => String(p ?? "").replace(/\\/g, "/").replace(/\/+$/, "");

// One row per branch, from the two books the panel writes at a cut. The CUT book (`branch-parents.json`, keyed
// `tag:<six hex>` and naming the tree as well as the branch) wins: it is written by the act that made the tree. The
// parent book (`parents.json`) is second, and only its exact (`cut`) and reconstructed (`backfilled`) answers are
// used; its `unknown` rows are carried as the reason a parent could not be named. Every fact keeps its source, so a
// guessed parent is never shown as if the cut had recorded it.
export function parentsFromBooks({ cutBook = null, parentBook = null, project = null } = {}) {
  const out = new Map();
  const put = (branch, rec) => {
    if (!branch) return;
    const cur = out.get(branch);
    // A cut record beats a guess, whichever book it came from.
    if (cur && cur.parent && cur.parentSource === "cut") return;
    out.set(branch, rec);
  };
  for (const rec of Object.values(cutBook && typeof cutBook === "object" ? cutBook : {})) {
    if (!rec || !rec.branch) continue;
    if (rec.parent) put(rec.branch, { parent: rec.parent, parentSource: "cut", why: "recorded at the cut in branch-parents.json", kind: rec.kind || null });
  }
  for (const rec of (parentBook && Array.isArray(parentBook.records) ? parentBook.records : [])) {
    if (!rec || !rec.branch) continue;
    if (project && rec.project && rec.project !== project) continue;
    if (rec.parent && (rec.parentSource === "cut" || rec.parentSource === "backfilled")) {
      put(rec.branch, { parent: rec.parent, parentSource: rec.parentSource, why: rec.why || "", kind: null });
    } else if (!rec.parent) {
      put(rec.branch, { parent: null, parentSource: "unknown", why: rec.why || "the parent book resolved no parent", kind: null });
    }
  }
  return out;
}

// "3d 4h", "7h 12m", "42m", "9s" - one short age, the shape the board's own chips use. A missing date is a dash.
export function formatAge(ms) {
  const n = Number(ms);
  if (ms === null || ms === undefined || !Number.isFinite(n)) return "-";
  const s = Math.max(0, Math.round(n / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${String(m % 60).padStart(2, "0")}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

// A tree's path as the census shows it: relative to the repository root, with forward slashes, so a rendered page
// names no folder on the machine that wrote it. A tree outside the repository keeps its `..` path.
export function displayPath(repoDir, treePath) {
  const rel = path.relative(norm(repoDir), norm(treePath));
  return (rel || ".").replace(/\\/g, "/");
}

// One `for-each-ref` answers every branch's tip and commit date at once; a branch that is not in it (a tree on a
// detached HEAD, or a ref deleted under the tree) is a row with no commit rather than a missing row.
async function branchFacts(repoDir) {
  const r = await gitIn(repoDir, ["for-each-ref", "--format=%(refname:short)%09%(objectname)%09%(committerdate:iso-strict)", "refs/heads"], 25000);
  const out = new Map();
  for (const line of r.ok ? r.out.split("\n").filter(Boolean) : []) {
    const [name, sha, date] = line.split("\t");
    if (name) out.set(name, { sha: sha || null, date: date || null });
  }
  return out;
}

// The census itself. `parents` is the Map from parentsFromBooks(); a branch it does not name falls through to its
// reflog creation line, and a branch that is a main branch is answered "no parent" without asking git anything.
export async function census({ repoDir, project = null, mainBranch = "main", parents = new Map(), now = Date.now() } = {}) {
  const repo = norm(repoDir);
  if (!repo) return { ok: false, error: "no repository path" };
  const listing = await worktrees(repo);
  if (!listing.ok) return { ok: false, error: `cannot read the worktrees: ${listing.error}` };
  const facts = await branchFacts(repo);
  const branchNames = [...facts.keys()];
  const recOf = (branch) => (parents instanceof Map ? parents.get(branch) : parents && typeof parents === "object" ? parents[branch] : null);

  const rows = [];
  for (const tree of listing.trees) {
    const branch = tree.branch || null;
    let rec = branch ? recOf(branch) : null;
    if (branch && !rec) {
      if (isMainName(branch, mainBranch)) {
        rec = { parent: null, parentSource: "unknown", why: `${branch} is a main branch - it has no parent to be merged into`, kind: null };
      } else {
        const cut = await reflogCut(repo, branch, branchNames);
        rec = cut && cut.parent
          ? { parent: cut.parent, parentSource: "reflog", why: cut.why || `its reflog records the cut from ${cut.parent}`, kind: null }
          : { parent: null, parentSource: "unknown", why: (cut && cut.why) || "no cut record and its reflog names no local branch", kind: null };
      }
    }
    const parent = rec?.parent || null;
    let merged = null;
    let ahead = null;
    let mergedWhy = "";
    if (!branch) {
      mergedWhy = "a detached HEAD holds no branch to compare";
    } else if (!parent) {
      mergedWhy = rec?.why || "no parent branch resolved";
    } else if (!facts.has(parent)) {
      mergedWhy = `its parent ${parent} is not a local branch any more`;
    } else {
      const count = await gitIn(repo, ["rev-list", "--count", `${parent}..${branch}`], 20000);
      if (count.ok) {
        ahead = Number.parseInt(count.out, 10);
        if (Number.isFinite(ahead)) {
          merged = ahead === 0;
          mergedWhy = merged ? `its tip is contained in ${parent}` : `${ahead} commit(s) of it are not in ${parent}`;
        } else {
          mergedWhy = `${parent}..${branch} did not answer a count`;
        }
      } else {
        mergedWhy = `${parent}..${branch} could not be read (${(count.err || count.out || "").slice(0, 120)})`;
      }
    }
    const fact = branch ? facts.get(branch) : null;
    const lastCommit = fact?.date || null;
    const at = lastCommit ? Date.parse(lastCommit) : NaN;
    const idleMs = Number.isFinite(at) ? Math.max(0, Number(now) - at) : null;
    rows.push({
      path: tree.path,
      display: displayPath(repo, tree.path),
      branch,
      kind: rec?.kind || null,
      parent,
      parentSource: rec?.parentSource || "unknown",
      parentWhy: rec?.why || "",
      merged,
      ahead,
      mergedWhy,
      lastCommit,
      idleMs,
      idleAge: formatAge(idleMs),
      locked: Boolean(tree.locked),
    });
  }
  // Oldest first: a tree nobody has touched for a week is the one the reader is looking for. A row with no commit
  // date sorts last.
  rows.sort((a, b) => (b.idleMs ?? -1) - (a.idleMs ?? -1) || String(a.branch || "").localeCompare(String(b.branch || "")));
  const counts = {
    trees: rows.length,
    onBranch: rows.filter((r) => r.branch).length,
    merged: rows.filter((r) => r.merged === true).length,
    unmerged: rows.filter((r) => r.merged === false).length,
    unknown: rows.filter((r) => r.merged === null).length,
    locked: rows.filter((r) => r.locked).length,
  };
  return {
    ok: true,
    project: String(project || ""),
    repo,
    repoName: path.basename(repo),
    mainBranch: mainBranch || "main",
    at: new Date(Number(now)).toISOString(),
    counts,
    trees: rows,
  };
}

// The markdown a reader gets from the command line: the same rows, nothing hidden.
export function censusText(c) {
  if (!c || !c.ok) return `# Worktree census\n\ncould not read the worktrees: ${c?.error || "unknown error"}\n`;
  const lines = [
    `# Worktree census${c.project ? ` - ${c.project}` : ` - ${c.repoName}`}`,
    ``,
    `generated: ${c.at}`,
    `main branch: ${c.mainBranch} (no parent to be merged into)`,
    `trees: ${c.counts.trees} - ${c.counts.merged} merged into their parent, ${c.counts.unmerged} not merged, ${c.counts.unknown} never asked (no parent or detached)`,
    `paths are relative to the repository root. This census only reads: it removes nothing.`,
    ``,
    `| tree | branch | kind | parent | merged into parent | last commit | idle |`,
    `| --- | --- | --- | --- | --- | --- | --- |`,
  ];
  for (const row of c.trees) {
    const merged = row.merged === true ? "yes" : row.merged === false ? "no" : "-";
    lines.push(`| ${row.display} | ${row.branch || "(detached)"} | ${row.kind || "-"} | ${row.parent || "-"} | ${merged} | ${row.lastCommit || "-"} | ${row.idleAge} |`);
  }
  return `${lines.join("\n")}\n`;
}

const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// A standalone page, for the run that wants the census to be openable rather than printed. No server, no script, no
// local path: the rows are inline and the punctuation is escaped.
export function censusHtml(c, { title = "Worktree census", version = null, baseSha = null, branch = null } = {}) {
  if (!c || !c.ok) {
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body><h1>${esc(title)}</h1><p>could not read the worktrees: ${esc(c?.error || "unknown error")}</p></body></html>`;
  }
  const rows = c.trees
    .map((row) => {
      const merged = row.merged === true ? `<span class="yes">yes</span>` : row.merged === false ? `<span class="no">no</span>` : `<span class="na">-</span>`;
      return `<tr><td class="path">${esc(row.display)}</td><td>${esc(row.branch || "(detached)")}</td><td>${esc(row.kind || "-")}</td><td>${esc(row.parent || "-")}</td><td>${merged}</td><td class="when">${esc(row.lastCommit || "-")}</td><td class="when">${esc(row.idleAge)}</td></tr>`;
    })
    .join("\n");
  const measured = [version ? `version ${esc(version)}` : null, baseSha ? `base ${esc(baseSha)}` : null, branch ? `tree branch ${esc(branch)}` : null].filter(Boolean).join(", ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { color-scheme: dark; }
  body { margin: 28px; background: #0f1115; color: #d7dbe0; font: 14px/1.5 "Segoe UI", system-ui, sans-serif; }
  h1 { font-size: 20px; margin: 0 0 4px; font-weight: 600; }
  .sub { color: #8b949e; margin-bottom: 18px; }
  .counts { display: flex; gap: 18px; flex-wrap: wrap; margin: 0 0 18px; }
  .counts div { background: #161b22; border: 1px solid #30363d; border-radius: 6px; padding: 8px 12px; }
  .counts b { display: block; font-size: 20px; color: #f0f3f6; }
  table { border-collapse: collapse; width: 100%; }
  th, td { text-align: left; padding: 6px 10px; border-bottom: 1px solid #21262d; vertical-align: top; }
  th { color: #8b949e; font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; position: sticky; top: 0; background: #0f1115; }
  tr:hover td { background: #141920; }
  .path { font-family: Consolas, ui-monospace, monospace; font-size: 12px; color: #9ecbff; }
  .when { font-variant-numeric: tabular-nums; color: #a5b1bd; }
  .yes { color: #56d364; font-weight: 600; }
  .no { color: #f0883e; font-weight: 600; }
  .na { color: #6e7681; }
  .note { margin-top: 18px; color: #8b949e; font-size: 12px; max-width: 900px; }
  code { background: #161b22; border: 1px solid #30363d; border-radius: 4px; padding: 0 4px; }
</style>
</head>
<body>
<h1>${esc(title)}</h1>
<div class="sub">${c.project ? esc(c.project) : esc(c.repoName)} &middot; main branch <code>${esc(c.mainBranch)}</code> &middot; generated ${esc(c.at)}${measured ? ` &middot; measured at ${measured}` : ""}</div>
<div class="counts">
  <div><b>${c.counts.trees}</b>trees</div>
  <div><b>${c.counts.merged}</b>merged into parent</div>
  <div><b>${c.counts.unmerged}</b>not merged</div>
  <div><b>${c.counts.unknown}</b>no parent / detached</div>
</div>
<table>
<thead><tr><th>tree</th><th>branch</th><th>kind</th><th>parent</th><th>merged into parent</th><th>last commit</th><th>idle</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
<p class="note">This census only reads: it removes nothing, merges nothing and writes no state. A tree whose branch
reads <span class="yes">yes</span> still stands on disk, on purpose - the trees are kept after use so the board's
tree count can be judged. Paths are relative to the repository root.</p>
</body>
</html>
`;
}
