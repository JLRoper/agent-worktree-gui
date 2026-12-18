// The page the cleanup chip opens: one row per worktree and branch, the proof behind it, what a merge added, and
// the keep-or-drop call with its reason.
//
// Written into the TARGET repo, under docs/reports/, because that is where this project keeps a run's evidence and
// the reader finds it next to the trees it describes. The file is the run's own record: a dry run writes a plan,
// an apply writes the same plan with what each row's act returned, and both are written by the SAME renderer so the
// page a reader compares against is the page the run decided from.
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const humanBytes = (n) => {
  const v = Number(n) || 0;
  const abs = Math.abs(v);
  if (abs < 1024) return `${v} B`;
  if (abs < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
  return `${(v / (1024 * 1024)).toFixed(1)} MB`;
};

/** `worktree-cleanup-2026-11-14-0930.html`, under docs/reports/ of the repo the run is about. */
export function reportRelPath(at = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  const day = `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}`;
  return `docs/reports/worktree-cleanup-${day}-${p(at.getHours())}${p(at.getMinutes())}.html`;
}

const VERDICT_NOTE = {
  remove: "drop the tree and its branch",
  merge: "merge the branch --no-ff into a child, then keep the tree",
  keep: "keep it as it is",
  skip: "not the cleanup's to touch",
};

const CALL_LABEL = { drop: "drop", keep: "keep" };

/**
 * What the plan's ONE landing-record read answered, in the page's own words. The third proof has a source or it does
 * not, and a page that stayed silent about it would let a reader believe a branch was checked against GitHub when the
 * read never happened.
 */
function landingRecordLine(plan = {}) {
  const rec = plan?.landingRecord;
  if (!rec) return "";
  if (rec.answered && rec.mergedPrs > 0) {
    return `<p class="prov"><b>Landing record</b> ${rec.mergedPrs} merged pull request${rec.mergedPrs === 1 ? "" : "s"} from <code>${esc(rec.repo || "the repository")}</code>, ${rec.heads} distinct head name${rec.heads === 1 ? "" : "s"}, read once through the GitHub API. A branch whose TIP is one of those heads is landed, and its row cites the pull request number.</p>`;
  }
  if (rec.answered) {
    return `<p class="prov"><b>Landing record</b> the GitHub API answered, but no merged pull request came back, so no branch could be matched to a PR.</p>`;
  }
  return `<p class="prov"><b>Landing record</b> <span class="warn">not read</span>: ${esc(rec.error || "no reason was returned")}. Every row a merged pull request would have proved says so in its own proof, and the two git proofs decided alone.</p>`;
}

function mergeCell(row) {
  const m = row?.merge;
  if (!m) return `<span class="muted">-</span>`;
  if (m.error) return `<span class="bad">${esc(m.error)}</span>`;
  const bytes = Number(m.bytes) || 0;
  return [
    `<code>${esc(m.child || "")}</code>`,
    `<div class="small">${esc(m.base || "")} -&gt; ${esc(String(m.commit || "").slice(0, 12))}</div>`,
    `<div class="small">${Number(m.files) || 0} file${Number(m.files) === 1 ? "" : "s"}, ${humanBytes(bytes)}${bytes < 0 ? " (net removed)" : " added"}, +${Number(m.linesAdded) || 0}/-${Number(m.linesRemoved) || 0} lines</div>`,
    m.baseFallback ? `<div class="small warn">${esc(m.baseFallback)}</div>` : "",
    m.treeKept ? `<div class="small warn">the dirty tree was left in place, its working files untouched</div>` : "",
  ].filter(Boolean).join("");
}

function resultCell(row) {
  const r = row?.result;
  if (!r) return "";
  // The step is drawn with the sentence, so a failed row says WHICH step of its act failed and not only that
  // something did. A successful row has no step to name.
  const step = r.step ? `<div class="small">step: <code>${esc(r.step)}</code></div>` : "";
  if (r.acted && r.ok) return `<span class="ok">${esc(r.why)}</span>`;
  if (r.acted && !r.ok) return `<span class="bad">${esc(r.why)}</span>${step}`;
  if (r.ok === false) return `<span class="bad">${esc(r.why)}</span>${step}`;
  return `<span class="muted">${esc(r.why)}</span>`;
}

function dirtyCell(row) {
  if (!row?.dirty) return `<span class="muted">clean</span>`;
  const files = Array.isArray(row.dirtyFiles) ? row.dirtyFiles : [];
  const shown = files.slice(0, 4).map((f) => `<code>${esc(f)}</code>`).join(" ");
  return `<span class="warn">${files.length || "some"} file${files.length === 1 ? "" : "s"}</span>${shown ? `<div class="small">${shown}${files.length > 4 ? ` +${files.length - 4}` : ""}</div>` : ""}`;
}

/**
 * The page. `run` is `applyCleanup`'s answer, or null for a dry run: the same rows, the same proofs, and a header
 * that says which of the two the reader is holding.
 */
export function renderCleanupReport({ project = {}, plan = {}, run = null, at = new Date(), reportPath = "" } = {}) {
  const rows = Array.isArray(run?.rows) ? run.rows : Array.isArray(plan?.rows) ? plan.rows : [];
  const counts = run?.counts || plan?.counts || {};
  const applied = Boolean(run);
  const drop = Number(counts.remove) || 0;
  const merge = Number(counts.merge) || 0;
  const keep = Number(counts.keep) || 0;
  const skip = Number(counts.skip) || 0;
  const failed = Number(counts.failed) || 0;
  // A run that carries its own error stopped before it finished, and the page must not say APPLIED over it: the title
  // and the sentence below it are the difference between a record of an act and a record of a plan that was never
  // carried out.
  const stopped = Boolean(applied && run?.error);
  const when = `${String(at.getFullYear())}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")} ${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  const title = stopped
    ? `${project.name || "project"} cleanup - the apply stopped before it finished`
    : applied
      ? `${project.name || "project"} cleanup - ${drop} dropped, ${merge} merged, ${keep + skip} kept${failed ? `, ${failed} failed` : ""}`
      : `${project.name || "project"} cleanup plan - ${drop} to drop, ${merge} to merge, ${keep + skip} to keep`;

  const table = rows
    .map(
      (row) => `<tr>
      <td class="tree"><code>${esc(row.path || "")}</code><div class="small">${esc(row.branch || "no branch")}</div>${row.turnoverContainer === true ? `<div class="small warn">turnover container</div>` : ""}</td>
      <td><span class="verdict v-${esc(row.verdict)}">${esc(row.verdict)}</span><div class="small">${esc(VERDICT_NOTE[row.verdict] || "")}</div></td>
      <td>${row.verdict === "skip" ? `<span class="muted">-</span>` : `${esc(row.proof?.detail || "")}${row.proof?.kind && row.proof.kind !== "none" ? `<div class="small"><code>${esc(row.proof.kind)}</code></div>` : ""}`}</td>
      <td>${dirtyCell(row)}</td>
      <td>${mergeCell(row)}</td>
      <td><span class="call c-${esc(row.call || "keep")}">${esc(CALL_LABEL[row.call] || row.call || "keep")}</span><div class="small">${esc(row.reason || "")}</div>${resultCell(row)}</td>
    </tr>`,
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${esc(title)}</title>
<style>
  :root{ color-scheme:dark; --ink:#e8e6e1; --paper:#14161a; --rule:#2a2f38; --muted:#9aa3ad; --accent:#c8a6ff; --warn:#f0c674; --bad:#e5534b; --ok:#7ee2a8; --sunk:#1a1d22; }
  html,body{ margin:0; background:var(--paper); color:var(--ink); font:15px/1.55 -apple-system,Segoe UI,Helvetica,Arial,sans-serif; }
  main{ max-width:1180px; margin:0 auto; padding:36px 28px 80px; }
  h1{ font-size:26px; margin:0 0 4px; letter-spacing:-.01em; }
  h2{ font-size:18px; margin:34px 0 10px; padding-bottom:6px; border-bottom:1px solid var(--rule); }
  .sub{ color:var(--muted); margin:0 0 22px; }
  .prov{ color:var(--ink); margin:0 0 12px; }
  .prov b{ color:var(--accent); }
  .cards{ display:grid; grid-template-columns:repeat(auto-fit,minmax(140px,1fr)); gap:12px; margin:18px 0 6px; }
  .card{ border:1px solid var(--rule); border-radius:10px; padding:12px 14px; }
  .card b{ display:block; font-size:22px; letter-spacing:-.02em; }
  .card span{ color:var(--muted); font-size:13px; }
  table{ border-collapse:collapse; width:100%; font-size:13.5px; }
  th,td{ text-align:left; padding:7px 9px; border-bottom:1px solid var(--rule); vertical-align:top; }
  th{ color:var(--muted); font-weight:600; font-size:12px; text-transform:uppercase; letter-spacing:.04em; }
  td.tree{ min-width:220px; overflow-wrap:anywhere; }
  code{ font:12.5px ui-monospace,Consolas,monospace; background:rgba(127,127,127,.12); padding:1px 5px; border-radius:4px; }
  .small{ font-size:12px; color:var(--muted); }
  .muted{ color:var(--muted); }
  .ok{ color:var(--ok); }
  .warn{ color:var(--warn); }
  .bad{ color:var(--bad); }
  .verdict{ font:12px ui-monospace,Consolas,monospace; padding:1px 6px; border:1px solid var(--rule); border-radius:9px; }
  .v-remove{ color:var(--bad); border-color:#4a2622; }
  .v-merge{ color:var(--accent); border-color:#3b2d5c; }
  .v-keep{ color:var(--warn); border-color:#4a3a1f; }
  .v-skip{ color:var(--muted); }
  .call{ font:12px ui-monospace,Consolas,monospace; padding:1px 6px; border-radius:9px; border:1px solid var(--rule); }
  .c-drop{ color:var(--bad); border-color:#4a2622; background:#2a1817; }
  .c-keep{ color:var(--ok); border-color:#22402f; background:#16241c; }
  .box{ border:1px solid var(--rule); border-radius:10px; padding:14px 16px; margin:20px 0 0; background:var(--sunk); }
  .bad-box{ border-color:#4a2622; background:#241615; }
  .bad-box h2{ color:var(--bad); }
  .box h2{ margin:0 0 8px; border:0; padding:0; font-size:17px; }
  .box ol{ padding-left:22px; margin:6px 0 0; }
  .box li{ margin:6px 0; }
</style>
</head>
<body>
<main>

<h1>${esc(title)}</h1>
<p class="sub">Every verdict below was read from the tree at the moment of the run, never from a list written earlier. ${stopped ? "This run was an APPLY, and it stopped before it finished: each row says what the run could record for it." : applied ? "This run APPLIED the plan; each row says what its act returned." : "This is a DRY RUN: nothing was removed, merged or moved."}</p>
${applied && run?.error ? `<div class="box bad-box"><h2>The run stopped</h2><p>${esc(run.error)}</p><p class="small">Every row below carries what the run could record for it${failed ? `, and ${failed} act row${failed === 1 ? "" : "s"} carr${failed === 1 ? "ies" : "y"} a failure` : ""}. A row that was never reached says so.</p></div>` : ""}

<p class="prov"><b>Measured</b> ${esc(when)}, in <code>${esc(project.path || "")}</code>, against <code>${esc(plan.main || project.mainBranch || "main")}</code>${plan.turnoverBranch ? `, with turnover branch <code>${esc(plan.turnoverBranch)}</code>` : ", with no turnover branch configured"}. The panel's own tree${plan.ownPath ? ` (<code>${esc(plan.ownPath)}</code>)` : ""} and the primary checkout are never candidates.</p>

${landingRecordLine(plan)}

<div class="cards">
  <div class="card"><b>${drop}</b><span>worktrees and branches to drop</span></div>
  <div class="card"><b>${merge}</b><span>branches to merge into a child</span></div>
  <div class="card"><b>${keep}</b><span>kept, with a reason</span></div>
  <div class="card"><b>${skip}</b><span>not the cleanup's to touch</span></div>
</div>

<h2>One row per worktree</h2>
<div style="overflow-x:auto">
<table>
<thead><tr><th>Worktree</th><th>Verdict</th><th>Proof</th><th>Tree</th><th>Merge</th><th>Call, and why</th></tr></thead>
<tbody>
${table || `<tr><td colspan="6" class="muted">no worktrees were read for this project</td></tr>`}
</tbody>
</table>
</div>

<div class="box">
  <h2>The rules this plan obeys</h2>
  <ol>
    <li>The primary checkout and the panel's own tree are never touched.</li>
    <li>A locked worktree, or one a live job holds, is skipped.</li>
    <li>The project's base branch is never deleted. A turnover branch is kept while a worktree row was cut from it, or while it holds a commit main lacks that is not proved landed by history, by content or by a merged pull request.</li>
    <li>A turnover branch with neither is a dead container: it is an ordinary candidate, dropped only on an ordinary proof, and its row says <code>turnover container</code>.</li>
    <li>A worktree and branch are removed only when the branch is an ancestor of main, every commit main lacks is cherry-equivalent, or its TIP is the head of a merged pull request. The pr proof cites the PR number, and a branch whose name matches a merged PR but whose tip moved is not proved by it.</li>
    <li>Otherwise a branch holding work main lacks is merged <code>--no-ff</code> into a child of the turnover branch when the project has one, else of main.</li>
    <li>A dirty tree with such work has its branch merged and its working tree left alone, named here.</li>
    <li>When none of the three proofs answers, the row says plainly that there is no landedness proof, so a reader can tell an abandoned tree from a landed one.</li>
    <li>No <code>--force</code> anywhere, and nothing is pushed.</li>
  </ol>
</div>

<p class="small" style="margin-top:22px">Report written by the panel's cleanup chip to <code>${esc(reportPath || "")}</code>.</p>

</main>
</body>
</html>
`;
}

/** Write the page into the target repo. Returns where it landed, and the byte count it wrote. */
export async function writeCleanupReport({ repo, html, at = new Date() } = {}) {
  const dir = String(repo || "").trim();
  if (!dir) return { ok: false, error: "no repo to write the report into" };
  const rel = reportRelPath(at);
  const target = path.join(dir, ...rel.split("/"));
  try {
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, html, "utf8");
  } catch (e) {
    return { ok: false, error: `could not write ${target}: ${String((e && e.message) || e)}` };
  }
  return { ok: true, path: rel.replace(/\//g, path.sep), absPath: target, bytes: Buffer.byteLength(html, "utf8") };
}
