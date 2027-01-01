// project-row.js - cut 2 of the three in public/render-projects.js: the row, and what hangs under it.
//
// Cut 2 of the three in the card for public/render-projects.js, entry 6 of the order of work in
// docs/reports/module-separation-2026-11-28.html (row 530). It is a move, not a rewrite: lines
// 562-1378 of the base file are below, verbatim, and no body was rewritten and no call site touched.
//
// WHAT IS HERE. The turnover container: TURNOVER_ROW_PREFIX, turnoverRowPath, isTurnoverRowPath,
// turnoverBranchNames, turnoverKeyOf, isTurnoverBranchRow, turnoverPlaceholderRow, applyTurnoverRows
// and dropTurnoverPlaceholder - every turnover branch a project names is a row of its own, standing on
// its worktree or on a placeholder. The parent line: isBaseRefName, chartParentKeyOf, parentGapOf,
// turnoverKeptKeys and turnoverKeepsRow read which row a tree hangs under and why a mark says it cannot.
// The grouping: childTreeOf, groupCtxOf and nestRowKeys, then foldTitle, foldButtonHtml,
// paintFoldButton, paintRowGroup, paintLanes with laneSignatures, paintUnder, markUnder,
// syncChildGroups and toggleChildFold, the one fold that only hides. The row itself: initiativeCellHtml
// and rowHtml, the template every cell is written into. The kind column: KIND_MARK, kindMarkHtml
// and parentGapHtml. The reviewed chip: reviewChipShown and reviewRowMarkHtml.
//
// THE LOAD CONTRACT. public/index.html loads CLASSIC scripts, so the page is one global scope: every
// top-level `function` here is a window property, every `const` a binding another script reads by bare
// name. This file DECLARES ONLY - TURNOVER_ROW_PREFIX, KIND_MARK and laneSignatures are literal
// initialisers - so being loaded before render-projects.js and app.js costs nothing.
// public/render-projects.js keeps the header and the record of this surface, and app.js re-exports the
// names on window.WMApp.projects.


// ---- children under their parent ---------------------------------------------------------------
// Every turnover branch a project NAMES is a container, and the chart draws it as a row of its own: the worktree
// standing on that branch when there is one, and a row of its own when nothing stands there yet. Its children are the
// trees cut from it, and the chart hangs them under it, one indent in, with the fold that puts the group out of sight.
//
// FIVE RULES KEEP THE PICTURE HONEST, and the first two are the container's:
//   • THE ATTACHMENT IS READ FROM THE CUT BOOK, through the server's `row.parentLine` (lib/parent-line.js, whose
//     RECORDED case goes through lib/worktrees.js `recordedParentFor` and nothing else). Only `kind: "recorded"`
//     attaches. A RECONSTRUCTED parent (a reflog, a shared ticket) and an UNKNOWN one attach NOWHERE - a guess drawn
//     as a group is a picture the reader cannot tell from a record - and the row says so with the ∅ mark
//     (`parentGapHtml`), whose tooltip carries the parent line's own reason. A row with no parent line at all (an
//     older snapshot, a fixture) falls back to `row.parent` ONLY when `row.parentSource` is "cut", which is the same
//     "the panel watched this cut" fact the book carries; a backfilled guess never attaches.
//   • A CONTAINER ROW HAS NOTHING ABOVE IT, and a container is never held back by the chart's top N: its children hang
//     under it, so a held container would leave its own children floating at the top level. `turnoverKeepsRow` is
//     the answer the chart's split asks (public/charts.js).
//   • a child hangs under its parent only while the PARENT IS ON THE CHART. The chart's top-N can hold a parent back
//     while its child ranks higher; the child then keeps its own row at the top level rather than hanging under a
//     row that is not drawn or disappearing with it.
//   • a record can point in a circle (two backfilled guesses). The loop is broken where it closes: the row that would
//     be its own ancestor is drawn at the top level, because a row cannot hang under itself.
//   • MAIN IS NEVER A ROW'S PARENT. The checkout's own row IS main, so a tree cut from main is its SIBLING, not its
//     child: the round's frozen parent tree is that case, and every stage tree of the round hangs under the parent
//     tree instead. A book written before the cut stopped recording `main` (lib/jobs.js `round: true`) still names
//     it, and refusing the edge here is what draws the sibling picture for that board without a migration - the same
//     rule lib/parents.js has always applied to a roll-up target.
//   • A ROUND'S OWN RECORD NAMES ITS CHILDREN. `row.round.parentPath` is read from the queue task that cut the tree
//     (lib/round-tree-names.js), the same record the row's NAME comes from. The branch edge arrives only with a
//     scanned row, so a board that has just booted drew every name and no group until each row's scan landed - and a
//     stage tree the parent book never recorded had no group at all. The record is exact (the panel cut the tree), so
//     it wins over a scanned branch edge; the same "parent must be a drawn row of this project" rule still applies.

// A synthetic container row's path. It starts with a prefix no directory can, so nothing that takes a row's path to
// the filesystem can mistake it for a tree; the branch half is the row's identity, because the row IS the branch.
const TURNOVER_ROW_PREFIX = "turnover:";
const turnoverRowPath = (branch) => `${TURNOVER_ROW_PREFIX}${String(branch || "").trim()}`;
const isTurnoverRowPath = (p) => String(p || "").startsWith(TURNOVER_ROW_PREFIX);

// ---- ONE PROJECT'S DERIVED FACTS, ANSWERED ONCE PER TABLE ------------------------------------------
// turnoverBranchNames, childTreeOf and turnoverKeptKeys answer the SAME thing for every row of one table, but the row
// builder asks for them once per built row: a scroll that patches in 24 rows walked the project's rows 24 times
// (queue row 1376 - childTreeOf 28.2 ms self, turnoverBranchNames 15.0, turnoverKeptKeys 6.6 in one 350 ms window).
//
// THE KEY IS THE FACTS, NEVER THE SLICE. Queue row 1374's own attempt counted the drawn window in its key, so every
// scroll was a miss (slow) and a project whose rows moved under a stale key was answered from the old set (wrong).
// The signature below is built only from what these three answers READ - the project's mainBranch, its turnover list,
// the container facts the server stamped, and every row's identity and parent edge - so a scroll leaves it unchanged
// and any change to the facts behind an answer invalidates it. A test that changes a project's turnover list or its
// rows between two builds (test/turnover-container-rows.test.js, test/row-actions-cell.test.js do exactly that)
// therefore sees a miss rather than a stale indent: there is no version counter to forget to bump.
function projectRowFactsSig(project) {
  const p = state.projects?.get?.(project);
  const parts = [String(p?.mainBranch || "")];
  for (const entry of Array.isArray(p?.turnoverBranches) ? p.turnoverBranches : []) {
    const isObj = entry && typeof entry === "object";
    parts.push(`T${String(isObj ? entry.branch || "" : entry || "").trim()}\u0001${String((isObj && entry.key) || "")}\u0001${String((isObj && entry.state) || "")}`);
  }
  for (const c of Array.isArray(p?.turnoverContainers) ? p.turnoverContainers : []) {
    const flag = (v) => (v === true ? "1" : v === false ? "0" : "-");
    parts.push(`C${String(c?.branch || "").trim().toLowerCase()}\u0001${flag(c?.tree)}${flag(c?.local)}${flag(c?.remote)}${flag(c?.run)}${flag(c?.dirty)}`);
  }
  for (const r of state.rows.values()) {
    if (r.project !== project) continue;
    parts.push(
      `R${r.path}\u0001${String(r.branch || "")}\u0001${String(r.branchKind || "")}\u0001${r.placeholder ? 1 : 0}${r.orphanGroup ? 1 : 0}` +
        `\u0001${String(r.parent || "")}\u0001${String(r.parentSource || "")}\u0001${String(r.round?.parentPath || "")}` +
        `\u0001${String(r.parentLine?.kind || "")}\u0001${String(r.parentLine?.parent || "")}`,
    );
  }
  return parts.join("\u0002");
}

const rowFactsByProject = new Map();
// The entry being computed, so a helper reached from inside it (isTurnoverBranchRow, one row at a time) reads the
// same facts instead of re-walking the project to rebuild the signature it is already standing on.
let rowFactsInFlight = null;

function projectRowFacts(project) {
  if (rowFactsInFlight && rowFactsInFlight.project === project) return rowFactsInFlight.entry;
  const sig = projectRowFactsSig(project);
  const hit = rowFactsByProject.get(project);
  if (hit && hit.sig === sig) return hit;
  const entry = { sig, names: null, tree: null, kept: null };
  rowFactsByProject.set(project, entry);
  return entry;
}

function inRowFacts(project, fn) {
  const entry = projectRowFacts(project);
  const prev = rowFactsInFlight;
  rowFactsInFlight = { project, entry };
  try {
    return fn(entry);
  } finally {
    rowFactsInFlight = prev;
  }
}

// Every turnover branch the project names, lowercased -> its own spelling. The list is `project.turnoverBranches`
// (lib/project-turnover.js `turnoverBranchesOf`, merged onto the record by lib/projects.js); the old single key is read
// once, at the config-file boundary, and arrives here as one entry of that list. The page does not read the singular.
//
// A NAME THE CHECK FOUND GONE IS NOT A ROW (queue row 1478). The chip counts with `turnoverEntries` (public/board-
// scaffold.js), which drops the entries the ref check answered `absent` or `released` - a name git answers nothing for
// cannot be cut from, so it is not a container on the chart. This function used to add every name the raw list carried,
// so a project with 12 gone names drew 12 rows nobody could press while the chip said "1 branch, 12 gone": the count and
// the rows were answering two different questions. They read ONE rule now, and the gone names keep their own surface -
// the bar's folded table, with each one's tip, verdict and drop control. A `no-tree` entry STAYS: its branch resolves,
// its children are still cut from it, and its row is the one this landing gives real actions to.
function turnoverBranchNames(project) {
  return inRowFacts(project, (entry) => {
    if (entry.names) return entry.names;
    const p = state.projects?.get?.(project);
    const out = new Map();
    const add = (entry0) => {
      const name = String(entry0 && typeof entry0 === "object" ? entry0.branch || "" : entry0 || "").trim();
      const gone = entry0 && typeof entry0 === "object" && (entry0.state === "absent" || entry0.state === "released");
      if (name && !gone && !out.has(name.toLowerCase())) out.set(name.toLowerCase(), name);
    };
    for (const e of Array.isArray(p?.turnoverBranches) ? p.turnoverBranches : []) add(e);
    entry.names = out;
    return out;
  });
}

// WHAT THE CHECK SAID ABOUT ONE CONTAINER: its state (`no-tree` for a released container whose branch stands, `live`,
// `renamed`, or "" unchecked) and the release record the ledger wrote, if any. Read from the same list
// `turnoverBranchNames` walks, so the row and the chip cannot disagree about which entries exist.
function turnoverEntryFacts(project, branch) {
  const p = state.projects?.get?.(project);
  const want = String(branch || "").trim().toLowerCase();
  if (!want) return { state: "", treeReleasedAt: "", treeReleasedSha: "", key: "" };
  for (const entry of Array.isArray(p?.turnoverBranches) ? p.turnoverBranches : []) {
    const name = String(entry && typeof entry === "object" ? entry.branch || "" : entry || "").trim().toLowerCase();
    if (name !== want) continue;
    const isObj = entry && typeof entry === "object";
    return {
      state: String((isObj && entry.state) || "").trim(),
      treeReleasedAt: String((isObj && entry.treeReleasedAt) || "").trim(),
      treeReleasedSha: String((isObj && entry.treeReleasedSha) || "").trim(),
      key: String((isObj && entry.key) || "").trim(),
    };
  }
  return { state: "", treeReleasedAt: "", treeReleasedSha: "", key: "" };
}

// The feature key a named turnover branch carries, when the project's list records one. Used by the start press, so
// the container it makes is filed under the same key the branch already has.
function turnoverKeyOf(project, branch) {
  const p = state.projects?.get?.(project);
  const want = String(branch || "").trim().toLowerCase();
  for (const entry of Array.isArray(p?.turnoverBranches) ? p.turnoverBranches : []) {
    const name = String(entry && typeof entry === "object" ? entry.branch || "" : entry || "").trim();
    if (name.toLowerCase() === want) return String((entry && typeof entry === "object" && entry.key) || "");
  }
  return "";
}

// Is this row the container of a turnover branch? THE RECORD WINS when the row carries one: the kind is what the cut
// wrote, and a row whose record says research or implementation is a child even when its branch is one the project
// registered as a turnover branch (the six `wtgui/` children stamped turnover by an old writer are the mirror case).
// A row with no recorded kind is answered by the project's own list - a tree put on the branch before the kind rule
// existed - and by nothing else.
function isTurnoverBranchRow(row) {
  const branch = String(row?.branch || "").trim();
  if (!branch) return false;
  const kind = String(row?.branchKind || "").trim().toLowerCase();
  if (kind) return kind === "turnover";
  return turnoverBranchNames(row.project).has(branch.toLowerCase());
}

// A turnover branch with no worktree gets a row of its own so the chart can hang its children under it. It is NOT a
// worktree: `placeholder` says nothing may be read, renamed, locked, deleted or started IN it, and the two controls it
// carries are the press that makes it one (`btn-start-turnover`, POST /api/worktree/turnover-start) and - for a
// container whose tree was released and whose branch stands - the delete that only a PROVED SPENT branch earns
// (`btn-del-container-branch`, POST /api/project-turnover action delete-branch).
//
// ITS STATE TRAVELS WITH IT (queue row 1478). `containerState` is the ledger's answer for the branch - `no-tree` for a
// released container, `live` for an armed one, "" when the check has not run - and `treeReleasedAt`/`treeReleasedSha`
// are the record of when its tree went. The row draws its own chip from these, so a container with no worktree can never
// be mistaken for one that is armed and startable.
function turnoverPlaceholderRow(project, branch) {
  const key = turnoverKeyOf(project, branch);
  const facts = turnoverEntryFacts(project, branch);
  return {
    project,
    path: turnoverRowPath(branch),
    name: branch,
    branch,
    branchKind: "turnover",
    branchKindLabel: "turnover tree",
    branchKindParent: null,
    placeholder: true,
    turnoverBranch: branch,
    turnoverKey: key || null,
    containerState: facts.state || "unchecked",
    treeReleasedAt: facts.treeReleasedAt || "",
    treeReleasedSha: facts.treeReleasedSha || "",
    parent: null,
    parentSource: "unknown",
  };
}

// ---- orphan containers: the branches that are not in use --------------------------------------
// A CONTAINER ROW IS NOT A CONTAINER IN USE just because the project names the branch. The rule that decides is
// public/core/orphan-containers.js `containerFate`, and the facts it reads are stamped on the project record by the
// panel's turnover pass (`project.turnoverContainers`, server.js `stampTurnoverContainers`). The keeper reasons -
// a worktree on it, a local head, a live run, uncommitted changes - are why a live or half-pushed container still
// keeps its row exactly as before; the one fold reason is a branch that exists only on the remote with none of them.
//
// WHY ONE GROUP. Twenty such rows were drawn in agent-worktree-gui's chart on 2026-12-17, every one of them a
// 2026-12-03..05 branch whose work had landed and whose local head was gone, each drawn as a container with owner
// A1 and state `start` as if something waited there. They are one fact about the project, not twenty rows of work,
// so they are one collapsed group with its own count - and each member is still a row of its own behind the fold,
// with its branch name and its ahead count, because a branch that is behind a fold is hidden and not forgotten.
//
// NOTHING IS DELETED FROM HERE. The group is where a delete LIVES, and the card behind it names what the delete would
// lose - the ahead count, the last commit's subject and date, and whether the branch's own touched files are
// byte-identical to main. The sweep that acts on that answer is a separate decision and is not this page's.

const ORPHAN_GROUP_PREFIX = "orphans:";
const orphanGroupPath = (project) => `${ORPHAN_GROUP_PREFIX}${String(project || "").trim()}`;
const isOrphanGroupPath = (p) => String(p || "").startsWith(ORPHAN_GROUP_PREFIX);

// The page's one rule, read through the global its classic-script load publishes. Absent (a harness that slices this
// file without loading public/core) means NOTHING is folded - the fail-closed direction, exactly as an unstamped
// project record reads.
function orphanRule() {
  return typeof wtOrphanContainers !== "undefined" && wtOrphanContainers ? wtOrphanContainers : null;
}

// The facts the server stamped for one row's branch, or null. A row is only ever an orphan when the server has read
// its refs: an unread branch is not a dead one.
function orphanFactsOf(row) {
  const rule = orphanRule();
  if (!rule || !row || !row.branch) return null;
  const project = state.projects?.get?.(row.project);
  if (!project) return null;
  return rule.factsFor(project, row.branch);
}

// Does any REAL worktree row hang under this turnover branch? A placeholder row is drawn to give those children a
// container; with no child row, a released container (containerState "no-tree") is a leaf nobody is working in.
function hasWorktreeChildRow(project, branch) {
  const want = String(branch || "").trim().toLowerCase();
  if (!want) return false;
  for (const r of state.rows.values()) {
    if (!r || r.project !== project || r.placeholder || r.orphanGroup) continue;
    const line = r.parentLine && typeof r.parentLine === "object" ? r.parentLine : null;
    let par = "";
    if (line) {
      if (line.kind === "recorded") par = String(line.parent || "").trim();
    } else if (String(r.parentSource || "").trim().toLowerCase() === "cut") {
      par = String(r.parent || "").trim();
    }
    if (par && par.toLowerCase() === want) return true;
    const roundParent = r.round && typeof r.round === "object" ? normPath(r.round.parentPath || "").toLowerCase() : "";
    if (roundParent) {
      const pk = state.rows.get(keyOf(project, roundParent));
      if (pk && String(pk.branch || "").trim().toLowerCase() === want) return true;
    }
  }
  return false;
}

// Is this the row of a container that is not in use? The rule answers; this only asks it about a container row.
function isOrphanContainer(row) {
  if (!row || row.orphanGroup || !row.branch) return false;
  if (!row.placeholder && !isTurnoverBranchRow(row)) return false;
  const facts = orphanFactsOf(row);
  const rule = orphanRule();
  if (facts && rule && rule.containerFate(facts).fold) return true;
  // A RELEASED CONTAINER WITH NO CHILD WORKTREE ROW IS A DEAD LEAF: its tree went (containerState "no-tree") and no
  // worktree row hangs under it, so its local branch ref is the only thing keeping a row in the chart's live space.
  // Fold it into the orphan group like a remote-only orphan, instead of drawing an idle container row forever.
  if (row.placeholder && row.containerState === "no-tree" && !hasWorktreeChildRow(row.project, row.branch)) return true;
  return false;
}

// The group row itself. It is not a worktree, not a branch and not a container: it carries no start press, no lock,
// no ✕ and no verdict, and its one control is the delete card behind `data-orphan-delete`.
function orphanGroupRow(project, count) {
  const rule = orphanRule();
  const name = rule ? rule.groupName(count) : `orphan branches - ${count}, nothing running`;
  return {
    project,
    path: orphanGroupPath(project),
    name,
    branch: "",
    orphanGroup: true,
    orphanCount: count,
    parent: null,
    parentSource: "unknown",
  };
}

// Put the project's orphans under one group row, and take the group away again the moment there are none (a branch
// pushed, a tree started on it, or a registry prune that dropped it). Called from applyTurnoverRows, so the group
// arrives with the container rows it gathers and before a single row is painted.
function applyOrphanGroup(project) {
  const name = String(project || "").trim();
  if (!name) return null;
  const key = keyOf(name, orphanGroupPath(name));
  const members = [];
  for (const [k, r] of state.rows) {
    if (r.project !== name || k === key) continue;
    if (isOrphanContainer(r)) members.push(k);
  }
  if (!members.length) {
    if (state.rows.get(key)) {
      state.rowEls?.get(key)?.remove();
      state.rowEls?.delete(key);
      state.detailEls?.get(key)?.remove();
      state.detailEls?.delete(key);
      state.confirmEls?.get(key)?.remove();
      state.confirmEls?.delete(key);
      state.rows.delete(key);
      state.foldedParents?.delete(key);
    }
    return null;
  }
  const existing = state.rows.get(key);
  const row = existing || orphanGroupRow(name, members.length);
  row.orphanCount = members.length;
  row.name = orphanRule() ? orphanRule().groupName(members.length) : row.name;
  state.rows.set(key, row);
  // COLLAPSED WHEN IT FIRST APPEARS, and only then: the reader's own fold answer (state.foldedParents, remembered
  // per browser) is what decides on every later paint, so a snapshot cannot re-close a group the reader opened.
  if (!existing) {
    state.foldedParents?.add(key);
    if (typeof saveFoldedParents === "function") saveFoldedParents();
  }
  return row;
}

// WHAT A DELETE WOULD LOSE, as the card's own lines: one per orphan branch, from the facts the server stamped (the
// page reads no git). A branch the server could not read says so rather than printing a zero.
function orphanLossLines(project) {
  const rule = orphanRule();
  const record = state.projects?.get?.(String(project || "").trim());
  if (!rule || !record || typeof rule.lossesOf !== "function") return [];
  return rule.lossesOf(record);
}

// THE DELETE CARD. It is the inline confirm every row's ✕ uses (`tr.row-confirm`, public/board/worktrees.js), drawn
// under the group, and it is NOT a delete: its one control is Close. What it does is name the loss - the ahead count,
// the last commit and its date, and whether the branch's own touched files are byte-identical to main - because a
// reader who is about to lose twenty branches reads that first. The sweep that acts on the answer is the follow-up
// the row leaves to the reader, and it is not wired here.
function showOrphanDeleteCard(project) {
  const name = String(project || "").trim();
  const key = keyOf(name, orphanGroupPath(name));
  for (const el of document.querySelectorAll("tr.row-confirm")) el.remove();
  state.confirmEls?.clear?.();
  const rowEl = document.querySelector(`tr.row[data-key="${CSS.escape(key)}"]`);
  const row = state.rows.get(key);
  if (!rowEl || !row) return;
  const lines = orphanLossLines(name);
  const items = lines.length
    ? lines.map((loss) => `<li class="orphan-loss"><span class="mono">${esc(loss.branch)}</span> - ${esc(loss.ahead)}, ${esc(loss.last)}, ${esc(loss.identical)}</li>`).join("")
    : `<li class="orphan-loss dimmer">no branch's facts were read, so this card cannot name what a delete would lose</li>`;
  const card = document.createElement("tr");
  card.className = "row-confirm row-orphan-delete";
  card.dataset.confirmRow = key;
  card.innerHTML = `<td colspan="${wtColspan()}">
      <div class="row-confirm-cell">
        <span class="rc-msg"><span class="dimmer">Delete the orphan branches of</span> <b>${esc(name)}</b> <span class="dimmer">?</span> What it would lose, per branch:<ul class="orphan-losses">${items}</ul><span class="dimmer">Nothing is deleted from this card, and nothing is deleted by the fold: a branch here is kept until the reader asks for a sweep.</span></span>
        <span class="rc-actions"><button class="btn-del-no" type="button" data-orphan-close="${esc(key)}">Close</button></span>
      </div>
    </td>`;
  state.confirmEls.set(key, card);
  rowEl.after(card);
  if (typeof markUnder === "function") markUnder(card, key);
  row.orphanCardOpen = true;
}

// THE ORPHAN MEMBER'S ONE COUNT. A container row draws the chart's dash in the ahead column, because a branch with no
// worktree has no copy on the remote to count against. An orphan's count IS known: lib/turnover-prune.js
// `readContainerLosses` read `ahead` against the project's base and the server stamped it, so the member row prints
// that count and a read that did not answer prints the dash with the unread sentence - never a zero. `null` means
// "not an orphan", and the caller's own container dash stands.
function orphanAheadHtml(row) {
  const facts = isOrphanContainer(row) ? orphanFactsOf(row) : null;
  if (!facts) return null;
  const rule = orphanRule();
  const words = rule && typeof rule.aheadWords === "function" ? rule.aheadWords(facts) : "its ahead count was not read";
  const n = facts.ahead;
  if (n === null || n === undefined || !isFinite(Number(n))) return `<span class="dimmer" title="${esc(words)}">\u2014</span>`;
  const count = Math.max(0, Math.trunc(Number(n)));
  return `<span class="dim" title="${esc(words)}">${count === 0 ? "0" : "+" + count}</span>`;
}

// A placeholder whose branch the chart may stop drawing as its own top-level row: `applyTurnoverRows` still creates
// it (it is the row the group contains), and the fold is what puts it out of sight.
function applyTurnoverRows(project) {
  const name = String(project || "").trim();
  if (!name) return [];
  const branches = turnoverBranchNames(name);
  const standing = new Set();
  for (const r of state.rows.values()) {
    if (r.project !== name || r.placeholder) continue;
    const b = String(r.branch || "").trim().toLowerCase();
    if (b) standing.add(b);
  }
  const out = [];
  for (const [lower, branch] of branches) {
    if (standing.has(lower)) continue;
    const key = keyOf(name, turnoverRowPath(branch));
    const row = state.rows.get(key) || turnoverPlaceholderRow(name, branch);
    // THE STATE IS RE-READ EVERY PASS: a reused row is the same node, and a container that was released (or re-attached)
    // since it was made must not keep the chip it was born with. Nothing else on the row is rewritten.
    const facts = turnoverEntryFacts(name, branch);
    row.containerState = facts.state || "unchecked";
    row.treeReleasedAt = facts.treeReleasedAt || "";
    row.treeReleasedSha = facts.treeReleasedSha || "";
    state.rows.set(key, row);
    out.push(row);
  }
  // Two removals, in one pass: a placeholder whose branch now has a real row, and one the project no longer names.
  for (const [k, r] of [...state.rows]) {
    if (r.project !== name || !r.placeholder) continue;
    const lower = String(r.branch || "").toLowerCase();
    if (standing.has(lower) || !branches.has(lower)) {
      state.rowEls?.get(k)?.remove();
      state.rowEls?.delete(k);
      state.detailEls?.get(k)?.remove();
      state.detailEls?.delete(k);
      state.rows.delete(k);
      state.foldedParents?.delete(k);
    }
  }
  // AFTER the placeholders, so the group counts the rows that exist rather than the ones it hoped for.
  applyOrphanGroup(name);
  return out;
}

// The same answer for ONE arriving row: if it now stands on a branch the chart was drawing as a placeholder, the
// placeholder is gone before the row is painted. Called by placeRow, so a scan tick and a snapshot cannot disagree.
function dropTurnoverPlaceholder(project, branch) {
  const spelling = String(branch || "").trim();
  if (!spelling || !turnoverBranchNames(project).has(spelling.toLowerCase())) return false;
  const key = keyOf(project, turnoverRowPath(spelling));
  if (!state.rows.get(key)?.placeholder) return false;
  state.rows.delete(key);
  state.rowEls?.get(key)?.remove();
  state.rowEls?.delete(key);
  state.detailEls?.get(key)?.remove();
  state.detailEls?.delete(key);
  state.foldedParents?.delete(key);
  return true;
}

// Is a ref name one of the project's bases? main/master/trunk/develop and the project's own mainBranch; a
// remote-tracking `origin/<base>` counts too, because a round is cut from origin/main and that is still the base.
function isBaseRefName(ref, mainBranch) {
  const name = String(ref || "").trim().toLowerCase();
  if (!name) return false;
  const names = new Set(["main", "master", "trunk", "develop"]);
  if (mainBranch) names.add(String(mainBranch).trim().toLowerCase());
  return names.has(name) || names.has(name.replace(/^origin\//, ""));
}

// The key of the row this one hangs under, or null. THE ONE RULE, in the order the facts are trusted:
//   0. the orphan group is the top of its own group, and an orphan container hangs under it;
//   1. a container row is the top of its own group;
//   2. a round child's edge is the record's own (the panel cut it for this round);
//   3. the cut book, through the row's `parentLine` - only `recorded` attaches;
//   4. no parent line at all: only a `parentSource: "cut"` edge attaches, never a backfilled guess.
function chartParentKeyOf(row, { byBranch, byPath, mainBranch, orphanGroup = null, orphans = null }) {
  if (!row) return null;
  if (row.orphanGroup) return null;
  const key = keyOf(row.project, row.path);
  // THE ORPHAN GROUP BEFORE THE CONTAINER RULE, because an orphan IS a container: its branch is one the project names
  // and it would otherwise be the top of its own group. It hangs under the group row instead, and only while that row
  // is on the chart (a project whose orphans have not been grouped yet draws them as it always did).
  if (orphans && orphans.has(key)) return orphanGroup || null;
  if (row.placeholder || isTurnoverBranchRow(row)) return null;
  const roundParent = row.round && typeof row.round === "object" ? normPath(row.round.parentPath || "").toLowerCase() : "";
  if (roundParent) {
    const pk = byPath.get(roundParent);
    return pk && pk !== key ? pk : null;
  }
  const line = row.parentLine && typeof row.parentLine === "object" ? row.parentLine : null;
  if (line) {
    if (line.kind !== "recorded") return null;
    const par = String(line.parent || "").trim();
    if (!par || par === String(row.branch || "").trim() || isBaseRefName(par, mainBranch)) return null;
    return byBranch.get(par) || null;
  }
  const par = String(row.parent || "").trim();
  if (!par || par === String(row.branch || "").trim() || isBaseRefName(par, mainBranch)) return null;
  if (String(row.parentSource || "").trim().toLowerCase() !== "cut") return null;
  return byBranch.get(par) || null;
}

// WHY A ROW ATTACHES NOWHERE. The chart draws the ∅ mark beside the name of a child whose parent the book cannot
// name, and this is the one sentence that mark carries. It answers only for a row the chart did NOT attach: a
// recorded parent that is drawn, a base, a container and a row with no record at all carry no gap.
function parentGapOf(row, tree = null) {
  if (!row || row.placeholder) return null;
  const key = keyOf(row.project, row.path);
  const groups = tree || childTreeOf(row.project);
  if (groups.parentOf.get(key)) return null;
  const line = row.parentLine && typeof row.parentLine === "object" ? row.parentLine : null;
  if (line) {
    if (line.kind === "reconstructed") {
      return {
        why: "attaches nowhere - its parent was reconstructed, not recorded",
        title: `${line.text} - a reconstruction is not a record, so the chart does not hang this tree under a guess`,
      };
    }
    if (line.kind === "unknown") {
      return {
        why: "attaches nowhere - the cut book cannot name its parent",
        title: `${line.text} - with no recorded parent there is nothing this tree can hang under`,
      };
    }
    if (line.kind === "recorded") {
      const par = String(line.parent || "").trim();
      if (!par) return null;
      return {
        why: `attaches nowhere - cut from ${par}, which has no row on this chart`,
        title: `the cut book records ${par} as its parent, and no row of this project stands on ${par} - the tree is drawn at the top level rather than under a row that is not there`,
      };
    }
    return null;
  }
  const par = String(row.parent || "").trim();
  if (par && String(row.parentSource || "").trim().toLowerCase() === "backfilled") {
    return {
      why: `attaches nowhere - ${par} was reconstructed, not recorded`,
      title: "the parent book guessed this parent; a guess is not a record, so the chart does not hang the tree under it",
    };
  }
  return null;
}

// A container, and every row under it, is drawn whatever the chart's top N says: the container is the shape of the
// group, and a held container would leave its own children floating at the top level. Built from ONE childTreeOf per
// call, so a caller that needs the whole set (the chart's split) does not build the tree once per row.
function turnoverKeptKeys(project) {
  return inRowFacts(project, (entry) => {
    if (entry.kept) return entry.kept;
    const containers = new Set();
    for (const [k, r] of state.rows) {
      if (r.project !== project) continue;
      // AN ORPHAN GROUP IS A CONTAINER FOR THIS RULE TOO: its members must not be separated from it by the chart's top
      // N, or the group would count rows the chart is not drawing.
      if (r.placeholder || r.orphanGroup || isTurnoverBranchRow(r)) containers.add(k);
    }
    if (!containers.size) {
      entry.kept = containers;
      return containers;
    }
    const kept = new Set(containers);
    const tree = childTreeOf(project);
    for (const k of tree.parentOf.keys()) {
      const seen = new Set([k]);
      for (let cur = tree.parentOf.get(k); cur; cur = tree.parentOf.get(cur)) {
        if (seen.has(cur)) break;
        seen.add(cur);
        if (containers.has(cur)) {
          kept.add(k);
          break;
        }
      }
    }
    entry.kept = kept;
    return kept;
  });
}

// The same answer for one row, for a caller that already holds the row.
function turnoverKeepsRow(row) {
  if (!row) return false;
  return turnoverKeptKeys(row.project).has(keyOf(row.project, row.path));
}

function childTreeOf(project) {
  return inRowFacts(project, (entry) => {
    if (entry.tree) return entry.tree;
    const byBranch = new Map();
    const byPath = new Map();
    for (const r of state.rows.values()) {
      if (r.project !== project) continue;
      const k = keyOf(project, r.path);
      const p = normPath(r.path).toLowerCase();
      if (p && !isTurnoverRowPath(r.path) && !byPath.has(p)) byPath.set(p, k);
      const b = String(r.branch || "").trim();
      if (!b) continue;
      if (!byBranch.has(b)) byBranch.set(b, k);
    }
    // The project's own main branch, and the names every project calls it. `state.projects` carries `mainBranch` from
    // the scan (a repo whose main is `dev` says so); the four literal names are the floor under a project the page has
    // not seen yet.
    const mainBranch = String(state.projects?.get?.(project)?.mainBranch || "").trim();
    const parentOf = new Map();
    // The orphan group, when the chart has one: the group row's own key, and the member keys that hang under it.
    const orphanGroupKey = keyOf(project, orphanGroupPath(project));
    const orphanGroup = state.rows.has(orphanGroupKey) ? orphanGroupKey : null;
    const orphans = new Set();
    if (orphanGroup) {
      for (const r of state.rows.values()) {
        if (r.project !== project) continue;
        if (isOrphanContainer(r)) orphans.add(keyOf(project, r.path));
      }
    }
    for (const r of state.rows.values()) {
      if (r.project !== project) continue;
      const k = keyOf(project, r.path);
      const pk = chartParentKeyOf(r, { byBranch, byPath, mainBranch, orphanGroup, orphans });
      if (pk && pk !== k) parentOf.set(k, pk);
    }
    for (const k of [...parentOf.keys()]) {
      const seen = new Set([k]);
      for (let cur = parentOf.get(k); cur; cur = parentOf.get(cur)) {
        if (seen.has(cur)) {
          parentOf.delete(k);
          break;
        }
        seen.add(cur);
      }
    }
    const childrenOf = new Map();
    for (const [k, pk] of parentOf) {
      const kids = childrenOf.get(pk) || [];
      kids.push(k);
      childrenOf.set(pk, kids);
    }
    entry.tree = { parentOf, childrenOf };
    return entry.tree;
  });
}

// What one row needs to know about its place: the row it hangs under (only while that row is drawn), how deep it is,
// how many of its own children are drawn, whether the reader has folded IT, and whether an ancestor is folded — the
// last one is what makes a rebuild come back folded instead of re-opening a group on the reader.
//
// The DEPTH counts the rows that are DRAWN above this one, never the records: the chart's top-N can hold a grandparent
// back while its child and grandchild are both on the chart, and a depth read off the records would step the grandchild
// in twice under a parent drawn at 0. A row that hangs under nothing is depth 0, a GROUP PARENT included, which is
// what puts its name in the same column as an ungrouped sibling's. The painter writes that number onto every row and
// public/chart.css turns it into the one indent rule the whole chart shares.
function groupCtxOf(tree, key, drawn = null) {
  const onChart = (k) => !drawn || drawn.has(k);
  const pk = tree.parentOf.get(key) || null;
  const parentKey = pk && onChart(pk) ? pk : null;
  let depth = 0;
  let hidden = false;
  for (let cur = parentKey; cur && onChart(cur); cur = tree.parentOf.get(cur)) {
    depth += 1;
    if (state.foldedParents.has(cur)) hidden = true;
  }
  return {
    parentKey,
    depth,
    childCount: (tree.childrenOf.get(key) || []).filter(onChart).length,
    folded: state.foldedParents.has(key),
    hidden,
  };
}

// The drawing order with every child moved directly under its parent — the one list both renderProjectRows() and
// reorder() paint from, so a scan tick and a full rebuild cannot disagree about where a child sits. A key whose
// parent is not in the list keeps its own place: that is the top-N case, and also a row of another project.
function nestRowKeys(parentOf, keys) {
  const inList = new Set(keys);
  const kidsOf = new Map();
  for (const k of keys) {
    const pk = parentOf.get(k);
    if (!pk || !inList.has(pk)) continue;
    const kids = kidsOf.get(pk) || [];
    kids.push(k);
    kidsOf.set(pk, kids);
  }
  const out = [];
  const seen = new Set();
  const emit = (k) => {
    if (seen.has(k)) return;
    seen.add(k);
    out.push(k);
    for (const c of kidsOf.get(k) || []) emit(c);
  };
  for (const k of keys) if (!inList.has(parentOf.get(k))) emit(k);
  for (const k of keys) emit(k);
  return out;
}

function foldTitle(row, count, folded) {
  return foldWords(row, count, folded).title;
}

// THE FOLD'S WORDS, in one place for the button's label and its title, because the group is not a worktree and a
// control that said "hide the 3 worktrees cut from this tree" over nineteen orphan branches would be a lie about what
// it hides. The worktree sentence is unchanged for every other row.
function foldWords(row, count, folded) {
  if (row?.orphanGroup) {
    const what = `${count} orphan branch${count === 1 ? "" : "es"} - remote only, nothing running`;
    return {
      label: `${folded ? "show" : "hide"} the ${what}`,
      title: folded
        ? `show the ${what}: each keeps its branch name and its ahead count, and nothing is deleted by opening this`
        : `hide the ${what}: they are folded one indent in, nothing is removed, and no branch is deleted by this fold`,
    };
  }
  const what = `${count} worktree${count === 1 ? "" : "s"} cut from ${row.branch || "this tree"}`;
  return {
    label: `${folded ? "show" : "hide"} the ${what}`,
    title: folded
      ? `show the ${what} — each keeps its own chips, actions and open panel; the fold only put them out of sight`
      : `hide the ${what} — folded one indent in under this row; nothing is removed and every open panel stays open behind the fold`,
  };
}

function foldButtonHtml(key, row, ctx) {
  const n = ctx.childCount;
  const words = foldWords(row, n, ctx.folded);
  return `<button class="btn-row-fold${ctx.folded ? " is-folded" : ""}" type="button" data-fold-tree="${esc(key)}" aria-expanded="${
    ctx.folded ? "false" : "true"
  }" aria-label="${esc(words.label)}" title="${esc(words.title)}">${ctx.folded ? "\u25b8" : "\u25be"}</button>`;
}

// Paint the fold control in place — the node is kept, never replaced, because the button is what the pointer and the
// keyboard are on when it flips.
function paintFoldButton(btn, key, row, ctx) {
  const n = ctx.childCount;
  const glyph = ctx.folded ? "\u25b8" : "\u25be";
  if (btn.textContent !== glyph) btn.textContent = glyph;
  if (btn.getAttribute("aria-expanded") !== (ctx.folded ? "false" : "true")) {
    btn.setAttribute("aria-expanded", ctx.folded ? "false" : "true");
  }
  const words = foldWords(row, n, ctx.folded);
  const label = words.label;
  if (btn.getAttribute("aria-label") !== label) btn.setAttribute("aria-label", label);
  const title = words.title;
  if (btn.title !== title) btn.title = title;
  btn.classList.toggle("is-folded", ctx.folded);
}

// Everything the grouping draws for ONE row: its child/parent classes, the indent, the fold control, and the lane
// that says "cut from the row above". The lead slot is filled in place so a re-rank or a scan tick never rebuilds a
// control the reader is pointing at.
//
// `place` is the DRAWN order's answer, never the records': the last child of a group closes its lane, and a re-rank
// can hand that place to another row, so syncChildGroups works it out from the table it is painting.
//   lastChild  this row is the last drawn child of its parent, so its L stops at the corner.
//   lanes      the depths of the ancestors whose own lanes stay open through this row, because that ancestor has a
//              later sibling below it: a grandchild hangs inside its parent's group, and the group's guide has to run
//              past it or the line breaks on exactly the rows that are deepest.
function paintRowGroup(tr, row, key, ctx, place = {}) {
  const child = Boolean(ctx.parentKey);
  tr.classList.toggle("is-child", child);
  tr.classList.toggle("is-parent", ctx.childCount > 0);
  // Hidden because an ANCESTOR is folded. The row itself stays in the document: folding is a class, not a removal,
  // which is what lets an open console, a half-typed reply and a scroll position survive it.
  tr.classList.toggle("is-fold-hidden", ctx.hidden);
  // Folded itself: the lane out of its own fold has nothing under it to continue into, so the sheet draws none.
  tr.classList.toggle("is-folded", ctx.folded);
  // The group's foot: the last DRAWN child of its parent. Its L turns the corner and stops there.
  tr.classList.toggle("is-last-child", child && Boolean(place.lastChild));
  // The depth is written for EVERY row, a group parent included: 0 is a real answer (it is what keeps the parent in an
  // ungrouped sibling's column) and one rule in public/chart.css reads it off every row, so the indent can no longer
  // depend on which markers a row happens to carry.
  const depth = String(ctx.depth);
  if (tr.dataset.depth !== depth) tr.dataset.depth = depth;
  if (tr.style.getPropertyValue("--child-depth") !== depth) tr.style.setProperty("--child-depth", depth);
  if (child) {
    if (tr.dataset.parentKey !== ctx.parentKey) tr.dataset.parentKey = ctx.parentKey;
  } else if (tr.hasAttribute("data-parent-key")) {
    tr.removeAttribute("data-parent-key");
  }
  const lead = tr.querySelector("td.name .row-lead");
  if (!lead) return;
  let tick = lead.querySelector(".child-tick");
  if (child && !tick) {
    // An EMPTY span on purpose: the L is drawn by public/chart.css as a border, so its vertical stroke stands exactly
    // on the guide axis and reaches the row's edges. The └ glyph it used to carry could do neither - a glyph's stroke
    // starts inside its box and stops above its baseline - which is what put the guide a few pixels right of the
    // parent's triangle and left every depth stepping away from the one above it.
    lead.insertAdjacentHTML("afterbegin", '<span class="child-tick" aria-hidden="true"></span>');
    tick = lead.querySelector(".child-tick");
  } else if (!child && tick) {
    tick.remove();
  }
  let btn = lead.querySelector(".btn-row-fold");
  if (ctx.childCount && !btn) {
    lead.insertAdjacentHTML("beforeend", foldButtonHtml(key, row, ctx));
    btn = lead.querySelector(".btn-row-fold");
  } else if (!ctx.childCount && btn) {
    btn.remove();
    btn = null;
  }
  if (btn) paintFoldButton(btn, key, row, ctx);
  paintLanes(lead, child ? place.lanes || [] : []);
}

// The lanes of the ancestors that are still open above a row. They are kept in place like the tick: only re-drawn when
// the set of depths moves, so a scan tick that repaints every row does not churn the DOM under the reader.
const laneSignatures = new WeakMap();
function paintLanes(lead, lanes) {
  if (!lead || typeof lead.querySelectorAll !== "function") return;
  const sig = lanes.join(",");
  if (laneSignatures.get(lead) === sig) return;
  laneSignatures.set(lead, sig);
  for (const el of lead.querySelectorAll(".child-lane")) el.remove();
  if (!lanes.length) return;
  lead.insertAdjacentHTML(
    "afterbegin",
    lanes.map((depth) => `<span class="child-lane" aria-hidden="true" style="--lane-depth:${Number(depth)}"></span>`).join(""),
  );
}

// The nodes painted UNDER a row — its detail, a question it is asking, the ⟳'s offer — say which row they hang from
// and hide with it. Everything here carries `data-parent-key`, so one selector finds a whole group.
function paintUnder(el, ctx) {
  if (!el) return;
  if (ctx.parentKey) el.dataset.parentKey = ctx.parentKey;
  else if (el.hasAttribute("data-parent-key")) el.removeAttribute("data-parent-key");
  el.classList.toggle("is-fold-hidden", ctx.hidden);
}

function markUnder(el, key) {
  const project = state.rows.get(key)?.project;
  if (!el || !project) return el;
  paintUnder(el, groupCtxOf(childTreeOf(project), key));
  return el;
}

// One pass over a project's drawn rows, so a rebuild, a single-row repaint and a re-rank cannot each draw a
// different picture of the same tree.
function syncChildGroups(project) {
  const tbody = state.tbodyEls.get(project);
  if (!tbody || !tbody.isConnected) return;
  const tree = childTreeOf(project);
  const rows = [...tbody.children].filter((el) => el.classList.contains("row"));
  // THE DRAWN SET IS THE WINDOW'S ORDER, not the rows on the page (queue row 1342). The table now holds only the rows
  // its viewport covers, and a child whose parent is above the band has no node here - reading the drawn set off the
  // nodes present would draw that child as a top-level row the moment its parent scrolled out of sight. The window
  // answers the whole order it was painted from, so the depth, the fold count and the lane are unchanged by a scroll.
  const windowDrawn = typeof rowWindowDrawnKeys === "function" ? rowWindowDrawnKeys(project) : null;
  const drawn = new Set(windowDrawn || rows.map((el) => el.dataset.key));
  const offers = new Map([...tbody.querySelectorAll("tr.refresh-offer")].map((el) => [el.dataset.refreshOffer, el]));
  // The place of each row in the table, in one pass: the last child of a parent closes the group's lane, and "last"
  // is the DRAWN order's answer. A re-rank moves a child, so reading it off the records would leave the corner on a
  // row that is no longer the group's foot.
  const ctxOf = new Map(rows.map((el) => [el.dataset.key, groupCtxOf(tree, el.dataset.key, drawn)]));
  const lastChildOf = new Map();
  for (const el of rows) {
    const ctx = ctxOf.get(el.dataset.key);
    if (ctx && ctx.parentKey) lastChildOf.set(ctx.parentKey, el.dataset.key);
  }
  // The lanes that stay open above a row: its ancestors' own lanes, each one only while that ancestor has a later
  // sibling below it. A depth-0 row has no lane of its own, and a row's own lane is drawn by its tick, not here.
  const laneDepthsOf = (key) => {
    const out = [];
    for (let cur = ctxOf.get(key)?.parentKey; cur; cur = ctxOf.get(cur)?.parentKey || null) {
      const up = ctxOf.get(cur);
      if (!up || !up.depth) continue;
      if (up.parentKey && lastChildOf.get(up.parentKey) !== cur) out.push(up.depth);
    }
    return out.sort((a, b) => a - b);
  };
  for (const tr of rows) {
    const key = tr.dataset.key;
    const row = state.rows.get(key);
    if (!row) continue;
    const ctx = ctxOf.get(key);
    paintRowGroup(tr, row, key, ctx, {
      lastChild: Boolean(ctx.parentKey) && lastChildOf.get(ctx.parentKey) === key,
      lanes: ctx.parentKey ? laneDepthsOf(key) : [],
    });
    for (const el of [state.detailEls.get(key), state.confirmEls.get(key), offers.get(key)]) paintUnder(el, ctx);
  }
}

// Fold or unfold one parent. It writes nothing but the reader's own book: the children are hidden where they stand,
// so their chips, their open panel and anything typed into it are exactly where they were when the fold opens again.
function toggleChildFold(key) {
  const row = state.rows.get(key);
  if (!row) return;
  if (state.foldedParents.has(key)) state.foldedParents.delete(key);
  else state.foldedParents.add(key);
  saveFoldedParents();
  syncChildGroups(row.project);
  // THE TABLE'S HEIGHT IS THE FOLD'S BUSINESS TOO (queue row 1485). The window's spacers stand for the rows they hide at
  // those rows' OWN heights, and a row a fold hides draws none - so a fold changes the table by the whole height of the
  // group it hides. Re-planning here is what keeps the table the height the reader is looking at, instead of the height
  // it had before the press until the next scroll wanders into it.
  if (typeof applyRowWindow === "function") applyRowWindow(row.project, { force: true });
}
// ---- end children under their parent

// A TREE THE DISK NO LONGER HAS. Two server states say it, and both draw the same word:
//
//   stale     the folder is gone and the row was kept for its cards (lib/store.js markStale, the cached or agent-owned
//             case) - the title is its last-seen sentence;
//   released  the path is not its own tree any more (lib/own-tree.js): the folder was deleted, or git's registration
//             was pruned while the file stayed, so every count on the row is empty by construction - the title is the
//             server's own why.
//
// The verdict badge at the end of the row says STALE or RELEASED; this says it on the NAME line, which is where the
// reader reported reading a live tree. Absent on every row whose tree is there.
function goneMarkHtml(row) {
  const stale = row?.stale;
  const released = row?.released;
  if (!stale && !released) return "";
  const line =
    String(stale?.line || "").trim() ||
    String(released?.why || "").trim() ||
    "the tree this row names is gone from disk - last seen at an earlier scan";
  return `<span class="row-gone" role="img" aria-label="this tree is gone from disk" title="${esc(line)}">gone</span>`;
}

// The initiative column: the big pieces of work a tree is behind, as chips. Absence is the normal case and is drawn as
// a dash with the reason in its tooltip, not as a scolding zero. More than one chip is legal: an initiative is a way to
// hold a piece of work together across projects, and two pieces of work can share a tree. The value comes from the
// side store keyed by tree path (lib/initiatives.js), overlaid by the server, so nothing here has to survive a scan.
// THE CHIP IS PRESSABLE, AND THE KEYBOARD REACHES IT. public/app.js delegates the press (a click, or Enter and Space
// on the focused chip) and public/assistant.js publishes the opener: the float on its Initiatives tab, that card
// unfolded, scrolled to and flashed. So the chip is a role="button" with a tabindex and nothing else changes - it is
// still one chip per initiative, still ellipsised to the cell's one line, and a tree with none still draws the dash
// below rather than an empty box.
function initiativeCellHtml(row) {
  const list = Array.isArray(row?.initiatives) ? row.initiatives.filter((i) => i && i.title) : [];
  if (!list.length) {
    return `<td class="initiative"><span class="dim" title="no initiative - nothing enforces one. The Initiatives tab beside Role counts the board's unfiled trees and filters the table to them in one press, and that is where this tree is added to a piece of work.">-</span></td>`;
  }
  const chips = list
    .map(
      (i) =>
        `<span class="chip initiative-chip" role="button" tabindex="0" data-initiative-id="${esc(i.id)}" title="initiative: ${esc(i.title)} - the Initiatives tab beside Role holds the whole piece of work">${esc(i.title)}</span>`,
    )
    .join("");
  return `<td class="initiative">${chips}</td>`;
}

// ---- the container's own chip: armed, released, or never started ---------------------------------
// A CONTAINER WITH NO WORKTREE MUST NOT READ LIVE (queue row 1478). The ledger answered "live" from the branch resolving,
// so a released container - the panel removed its tree and the branch stood - was drawn as an armed container for ever,
// on a row with nothing to press. The states are the row's own, read from the placeholder's facts:
//
//   released, no tree   the ledger wrote a release record (`treeReleasedAt`/`treeReleasedSha`): its tree went, the branch
//                       stands, and the row offers a fresh tree and a delete once the branch is proved spent
//   no tree yet          the branch resolves and no tree has ever stood on it: a container cut and not yet started
//   container            the check has not run for this project (`containerState: "unchecked"`), so the row says what it
//                       always said rather than inventing a state it did not measure
//
// IT IS THE VERDICT CELL, not a badge beside one: the cell answers "what is this row", and the answer for a released
// container is that chip. The words are the reader's own from the row that reported this, `released / no tree`.
function containerChipHtml(row) {
  const at = String(row?.treeReleasedAt || "").trim();
  const sha = String(row?.treeReleasedSha || "").trim().slice(0, 12);
  const state = String(row?.containerState || "").trim();
  const when = at ? ` at ${at}` : "";
  const atTip = sha ? `${when ? " and" : " at"} ${sha}` : "";
  if (at || sha) {
    return `<span class="chip chip-no-tree" title="${esc(
      `${row.branch} - released, no tree: the container's worktree was released${when}${atTip}, and the branch still resolves. Nothing runs here and nothing is read here. A cut from the branch is legal, its children are still drawn under it, and its press puts a fresh tree on it; the branch may be deleted only once it is proved spent - a merged pull request at its tip, 0 commits ahead of the base, or every file it touched byte-identical on the base.`,
    )}">released, no tree</span>`;
  }
  if (state === "no-tree") {
    return `<span class="chip chip-no-tree is-never-started" title="${esc(
      `${row.branch} - no tree yet: the branch resolves and no worktree stands on it, so nothing runs here. It is a container, not a tree: its press puts the first tree on it, and its children are drawn under it while none stands there.`,
    )}">no tree yet</span>`;
  }
  return `<span class="dim" title="a turnover branch drawn as its own row: children are cut from it and merge back into it, and no worktree stands on it yet">container</span>`;
}

function rowHtml(row, forceOwner = false) {
  const isOpen = rowDrawsOpen(keyOf(row.project, row.path));
  // A CONTAINER WITH NO WORKTREE. It is a chart row for a turnover BRANCH, not a tree: every control that acts on a
  // path is suppressed, the counts say nothing rather than "clean", and the one control it carries is the press that
  // makes it a worktree (`btn-start-turnover`, POST /api/worktree/turnover-start). The server's `placeholder` flag is
  // the only source for this - a real row standing on a turnover branch is an ordinary row with an ordinary ✕.
  // THE ORPHAN GROUP is neither a tree nor a branch: it is the project's one row for the containers that are not in
  // use, and its members hang under it (chartParentKeyOf). It draws no start press, no lock, no rename and no ✕; its
  // one control is the delete card, which names what a delete would lose and deletes nothing.
  const group = row.orphanGroup === true;
  const container = !group && row.placeholder === true;
  // A row whose path is no longer a tree of its own (lib/scan.js's RELEASED row) has no counts to show: "clean" would
  // be a claim about a worktree that is not there, so the cell says — with the reason in its tooltip.
  const releasedWhy = row.released ? String(row.released.why || "this path is not a worktree any more") : "";
  const dirty = group
    ? `<span class="dim" title="this row gathers orphan branches, not trees: there is no worktree here to read">—</span>`
    : container
    ? `<span class="dim" title="this row is the turnover BRANCH, not a worktree: there is nothing to read here until it is started">—</span>`
    : releasedWhy
      ? `<span class="dim" title="${esc(releasedWhy)}">—</span>`
      : row.dirty || row.untracked
        ? `<span class="dirty">${row.dirty}</span>${row.untracked ? ` <span class="dimmer">+${row.untracked}?</span>` : ""}`
        : `<span class="clean">clean</span>`;
  const pr = container || group ? "" : prCellHtml(row);
  const badge = group
    ? `<span class="dim" title="these branches exist only on the remote: no worktree stands on one, no live run holds one and nothing in them is uncommitted. Open the fold to read each branch and its ahead count, or press delete to read what deleting them would lose - nothing is deleted from that card">orphans</span>`
    : container
    ? containerChipHtml(row)
    : verdictHtml(row);
  // The project's own checkout is not a worktree anyone may delete or rename from here: it keeps the folder's name.
  const isProjectRoot = isProjectRootRow(row);
  // The start press, in the row's own words: what it starts and what it refuses are both in the tooltip, because a
  // control that silently refuses is the same as one that does nothing.
  //
  // A RELEASED CONTAINER SAYS `attach` (queue row 1478): its tree was released and its branch stands, so the press starts
  // a FRESH tree on that branch rather than opening a container for the first time. The route is the same one, because
  // the act is the same act; only the word the reader needs differs.
  const released = Boolean(row.treeReleasedAt || row.treeReleasedSha);
  const startTurnoverBtn = container
    ? `<button class="btn-start-turnover" type="button" data-start-turnover="${esc(row.branch)}" data-start-project="${esc(row.project)}" data-start-key="${esc(row.turnoverKey || "")}" title="${esc(`${
        released ? `re-attach a tree to ${row.branch} - its tree was released${row.treeReleasedAt ? ` at ${row.treeReleasedAt}` : ""}${row.treeReleasedSha ? ` at ${String(row.treeReleasedSha).slice(0, 12)}` : ""} and the branch still resolves` : `start this turnover container: put a worktree on ${row.branch} so its children can be rolled into it and reconciled`
      }. It cuts no commit and no branch, starts no agent, pushes nothing, opens no pull request and lands nothing. It refuses a branch this project does not name as a turnover branch, and it refuses when git cannot put a worktree on this one - the error says which.`)}">${released ? "attach" : "start"}</button>`
    : "";
  // THE DELETE A PROVED-SPENT BRANCH EARNS (queue row 1478). The press opens the row's own confirm (public/board/
  // worktrees.js showContainerBranchConfirm), and the server refuses unless the branch is proved spent - a MERGED pull
  // request at this tip, 0 commits ahead of the base, or every file it touched byte-identical on the base. A live branch
  // with unlanded commits is REAL WORK: the refusal names what it measured rather than hiding the row.
  const delBranchBtn = container
    ? `<button class="btn-del-container-branch" type="button" data-del-container-branch="${esc(row.branch)}" data-del-container-project="${esc(row.project)}" title="${esc(
        `delete the turnover branch ${row.branch} - refused unless it is proved spent: a merged pull request at its tip, 0 commits ahead of the base, or every file it touched byte-identical on the base. A branch with unlanded commits is real work and stays. A worktree standing on it refuses first; nothing is deleted without the confirm this press opens.`,
      )}">delete\u2026</button>`
    : "";
  // THE GROUP'S ONE CONTROL, and the place a delete lives. The press opens the card that names what the delete would
  // lose - the ahead count, the last commit's subject and date, and whether the branch's own touched files are
  // byte-identical to main - and the card deletes NOTHING. A sweep that acts on that answer is the reader's separate
  // decision, and no single click on a chart row deletes twenty branches.
  const orphanDeleteBtn = group
    ? `<button class="btn-orphan-delete" type="button" data-orphan-delete="${esc(row.project)}" title="read what deleting these ${row.orphanCount || 0} orphan branches would lose: each one's ahead count, the last commit's subject and date, and whether the files it touched are byte-identical to main. Nothing is deleted from here - the card only names it">delete\u2026</button>`
    : "";

  // A tree is named from the prompt, cut at 24 characters; the agent names itself better a moment later. The button
  // offers that name first and takes anything the reader types. The branch column already carries the real name, so
  // the row does not repeat it here.
  const shownTitle = treeTitleOf(row);
  const shownName = shownTitle || row.name;
  const suggestName = shownTitle || "";
  // Who gave this tree the name it has, and when — the panel's own record (lib/tree-names.js), the one fact about
  // naming that git does not hold. It is what makes "the panel will not rename this again by itself" visible.
  const namedLine = String(row.named?.line || "").trim();
  // A title the panel's own naming looked at and DECLINED (it promised a PR, a commit, a merge). The tree keeps
  // the name it was cut with, and the row says why rather than looking like a naming that never arrived.
  const offerLine = String(row.nameOffer?.line || "").trim();
  const renameBtn = isProjectRoot || container || group
    ? ""
    : `<button class="btn-row-rename" data-rename-tree="${esc(keyOf(row.project, row.path))}" data-rename-project="${esc(row.project)}" data-rename-path="${esc(row.path)}" data-rename-name="${esc(row.name)}" data-rename-suggest="${esc(suggestName)}" title="name this worktree by hand — renames its branch, and the directory when nothing is holding it${suggestName ? ` (offered: “${esc(suggestName)}”)` : ""}${namedLine ? ` · ${esc(namedLine)}` : ""}${offerLine ? ` · ${esc(offerLine)}` : ""}">\u270e</button>`;
  // ＋ cuts a CHILD worktree off this row's own branch (POST /api/worktree/child). It sits to the left of the ⟳
  // deliberately: the three controls read as one sentence down the row — make another tree from this branch, re-read
  // this one, remove this one. A row with no branch (a detached HEAD) has nothing to cut from, and the project's own
  // checkout is not a worktree, so neither draws it. The glyph is the ASCII plus on purpose: the mono stack this cell
  // is set in has no ⑂/⤷ on Windows, and a control that renders as nothing is worse than a plain one.
  const childBtn = isProjectRoot || container || group || !row.branch
    ? ""
    : `<button class="btn-child-tree" data-child-tree="${esc(keyOf(row.project, row.path))}" data-child-project="${esc(row.project)}" data-child-path="${esc(row.path)}" data-child-branch="${esc(row.branch)}" type="button" title="cut a child worktree off ${esc(row.branch)} — a new tree on a new branch cut from this one, on its own row below; nothing is started in it and nothing is pushed, and it is what the child's UNMERGED chip rolls back into ${esc(row.branch)}">+</button>`;
  // One ✕ per row, and whether it needs the question at all: merged + clean deletes straight away.
  const delKey = keyOf(row.project, row.path);
  const delDirect = !isProjectRoot && deletableWithoutAsking(delKey);
  const lock = row.lock || null;
  const lockKeyAttr = esc(keyOf(row.project, row.path));
  // The reader's lock, as a button on the row itself (lib/locks.js). TWO toggles, because the two scopes are a real
  // difference: the padlock in the actions strip is THIS worktree, the one in the branch cell is the BRANCH - and the
  // branch one keeps protecting trees cut from it later, which is the whole point of locking a turnover branch. Each
  // shows its own bit truthfully, so a tree protected only by its branch reads 🔓 in the strip and 🔒 beside the
  // branch, and neither can be mistaken for the other. A locked row also carries `is-locked` on the <tr>, so the
  // state is visible without reading a tooltip.

  const treeLocked = Boolean(lock?.tree);
  // The branch's NAME lives in `lock.branch`; the boolean lives in `lock.branchLocked`. Reading the name as a truthy
  // lock made every row with a branch draw as a locked branch.
  const branchLockedByBranch = Boolean(lock?.branchLocked);
  const lockTitle = treeLocked
    ? `${lock.line || "🔒 this worktree is locked"} — click to unlock it. Nothing may delete it while it is locked.`
    : branchLockedByBranch
      ? `this worktree is not locked itself, but ${lock.branch ? `branch ${lock.branch}` : "its branch"} is (see the 🔒 in the branch cell) — click to lock this worktree as well`
      : "lock this worktree — a locked worktree can never be deleted: not by this row's ✕, not by a merge agent, not by any route";
  const treeLockBtn = container || group
    ? ""
    : `<button class="btn-row-lock${treeLocked ? " is-locked" : ""}" type="button" data-lock-scope="tree" data-lock-tree="${lockKeyAttr}"
    title="${esc(lockTitle)}" aria-pressed="${treeLocked ? "true" : "false"}" aria-label="lock this worktree">${treeLocked ? "\u{1F512}" : "\u{1F513}"}</button>`;
  const branchLockTitle = branchLockedByBranch
    ? `${lock.line || "🔒 this branch is locked"} — click to unlock it. Every worktree on ${lock.branch || "this branch"}, now and later, is protected while it is locked.`
    : "lock this BRANCH — protects this worktree and every worktree created on the branch later (a turnover branch stays protected as trees come and go)";
  const branchLockBtn = isProjectRoot || container || group
    ? ""
    : `<button class="btn-row-lock btn-branch-lock${branchLockedByBranch ? " is-locked" : ""}" type="button" data-lock-scope="branch" data-lock-tree="${lockKeyAttr}"
      title="${esc(branchLockTitle)}" aria-pressed="${branchLockedByBranch ? "true" : "false"}" aria-label="lock this branch">${branchLockedByBranch ? "\u{1F512}" : "\u{1F513}"}</button>`;
  // THE LOCK AND THE RENAME LEFT THE NAME LINE (row 1172). They were drawn here as emoji-sized buttons beside the
  // name, where they competed with it for the cell's width and read a size larger than every other control on the
  // row. Both are in the `.row-actions` strip now, at that strip's own glyph size and in its own button shape, so a
  // row's controls live in ONE cell. The name line keeps what is ABOUT the name - the play press, the name itself,
  // the gone word, the parent gap and the two marks (the collision diamond and the amber review mark).
  //
  // The BRANCH lock is deliberately not one of them: it stays in the branch cell, where the branch is read, because
  // "this branch is locked" is a fact about the branch and not about this worktree's controls.
  //
  // The turnover mark is GONE (row 1172). A row standing on the project's turnover branch is already drawn with its
  // name in the panel's blue, and that colour says the same sentence the ⇄ did; a second mark for one fact spent the
  // name's width and read as a fourth kind of state. `isTurnoverBranchRow` stays, because the grouping region and the
  // container rows read it.
  const onTurnoverBranch = isTurnoverBranchRow(row);

  // One cell per column, keyed by the column's id (CHART_COLUMNS), so the row and the header cannot disagree about
  // which cell is which: a hidden column is simply not in `cells`, and the row is the shown set in table order. The
  // life and next-read cells carry their own <td> (both are painted in place every second), which is why `life` and
  // `nextread` are read, not wrapped.
  // The ahead cell's dash for every container row, and the orphan member's own count where the stamped facts have one
  // (orphanAheadHtml). `container` is false for the group, so the group keeps the plain dash.
  const containerAhead = `<span class="dimmer" title="this row is the turnover branch, not a worktree: it has no copy on the remote to count against">\u2014</span>`;
  const orphanAhead = container ? orphanAheadHtml(row) : null;
  const cells = {
    // The whole name as well as the drawn one: the name can be ellipsised (`td.name .row-name`, chart.css line 113),
    // and the copy handler (public/core/copy-full-value.js) answers a copy OR a highlight inside the cell with this
    // value instead of the fragment the selection covers. It is NOT `data-copy`, which is the console's block-lift
    // attribute and would grow a ⧉ button inside the cell.
    //
    // The row's RESULT chip is deliberately not in this line any more: it is the `reviewedExtra` cell below, a column
    // of its own beside the name. Two review chips in the name line pushed the name into an ellipsis on every row that
    // carried both; the amber mark and its press stay here, and the chip that prints the summary, the age and
    // "reviewed" moved out. The collision side is ONE diamond button in this line - it replaced both the per-pair
    // marks and the counts chip that used to sit after them, so the width those two spent is the name's again.
    name: `<td class="name" data-copy-value="${esc(shownName)}"><div class="name-line"><span class="row-lead"></span>${container || group ? "" : `<button class="btn-row-agent" data-agent-path="${esc(row.path)}" data-agent-name="${esc(row.name)}" data-agent-project="${esc(row.project)}"
      title="probe every NOT-RUNNING agent in this worktree — sends 'Continue if you can, exit if you are done' to each of them (the + under the agents starts a new one)">\u25b6</button>`}<span class="row-name${onTurnoverBranch ? " is-turnover" : ""}"${onTurnoverBranch ? ' style="color:var(--blue)"' : ""} title="${esc(group ? `${row.name} - the container rows whose branches exist only on the remote; each one is a row behind this fold, with its branch name and its ahead count` : container ? `${row.branch} - one of this project's turnover branches, drawn as its own row because no worktree stands on it${released ? ` - its tree was released${row.treeReleasedAt ? ` at ${row.treeReleasedAt}` : ""}${row.treeReleasedSha ? ` at ${String(row.treeReleasedSha).slice(0, 12)}` : ""} and the branch still resolves` : ""}; press ${released ? "attach" : "start"} to make the container tree` : row.path)}">${esc(shownName)}</span>${goneMarkHtml(row)}${parentGapHtml(row)}${container || group ? "" : collisionDiamondHtml(row, delKey)}${container || group ? "" : reviewRowMarkHtml(row)}${container || group ? "" : agentBadgeHtml(row)}</div></td>`,
    // THE SECOND REVIEW CHIP, in a cell of its own (CHART_COLUMNS `reviewedExtra`). Off means the whole column is
    // absent - header, cell and colspan - so there is no empty cell to leave behind; the amber mark in the name line
    // is a different chip with its own switch. A row with no delivery draws the chart's usual dash, never a blank.
    reviewedExtra: `<td class="reviewed-extra">${container || group ? `<span class="dimmer">—</span>` : resultChipHtml(row, delKey) || `<span class="dimmer">—</span>`}</td>`,
    // Same rule for the branch, whose whole column is one ellipsis (chart.css line 83). The cell also holds the
    // remote link, a `local` chip and the branch's padlock, so the value is the branch itself, never the cell's text.
    branch: `<td class="mono branch" data-copy-value="${esc(row.branch || "")}">${branchCellHtml(row)}${branchLockBtn}</td>`,
    // The owner column: the assistant's NAME from the owner cell region above — never the raw id, never the role
    // label and never a dash. OFF by default: lib/chart-columns.js `DEFAULT_HIDDEN_COLUMNS`, applied when the reader
    // has no stored list.
    assistant: ownerCellHtml(row),
    initiative: initiativeCellHtml(row),
    tip: `<td class="mono dim nowrap">${esc(row.head || "—")}</td>`,
    ahead: `<td class="mono nowrap ahead">${container || group ? orphanAhead || containerAhead : aheadBehindCellHtml(row)}</td>`,
    cherry: `<td class="mono dim nowrap">${container || group ? `<span class="dimmer" title="this row is the turnover branch, not a worktree: nothing has been cherry-read here">—</span>` : `+${row.cherryPlus ?? 0}/−${row.cherryMinus ?? 0}`}</td>`,
    pr: `<td class="pr">${pr}</td>`,
    dirty: `<td class="mono nowrap">${dirty}</td>`,
    life: group ? `<td class="age nowrap"><span class="age-line"><span class="age-num dimmer" title="this row gathers orphan branches: no agent is running in any of them">branch group</span></span></td>` : container ? `<td class="age nowrap"><span class="age-line"><span class="age-num dimmer" title="this row is a turnover branch, not a worktree - no agent has ever run in it">branch row</span></span></td>` : lifeCellHtml(row),
    nextread: group ? `<td class="nextread nowrap"><span class="dimmer" title="nothing to read: these branches exist only on the remote, and the panel reads a branch when a worktree stands on it">—</span></td>` : container ? `<td class="nextread nowrap"><span class="dimmer" title="nothing to read: this row is the branch, not a worktree - start it, then the container tree is read like any other row">—</span></td>` : nextReadCellHtml(row),
    verdict: `<td class="verdict">${badge}</td>`,
    // THE KIND revisited: the mark is in `kind`, a cell of its own to the LEFT of the verdict, because in the verdict
    // cell it clipped the words the reader needs (the badge is what says ON MAIN or MERGED). Empty is the honest
    // answer for a row with no record: the column says "nothing recorded", and no letter is invented for it.
    kind: `<td class="kind">${group ? `<span class="dimmer" title="no kind is recorded for a group of branches: the members behind the fold carry their own">—</span>` : kindMarkHtml(row)}</td>`,
    actions: `<td class="row-actions">${group ? orphanDeleteBtn : container ? `${startTurnoverBtn}${delBranchBtn}` : `${renameBtn}${treeLockBtn}${isProjectRoot ? "" : `${childBtn}<button class="btn-refresh-tree" data-refresh-tree="${esc(delKey)}" type="button" title="reconcile this one worktree — re-read its git state (dirty, ahead/behind, cherry, verdict, PR), then check its TODO list against what the tree now contains (a proposal, nothing closed) and its description, re-derived only if it has gone stale; every action is journalled under the row">\u27f3</button><button class="btn-del-tree${delDirect ? " is-direct" : ""}" data-del-tree="${esc(delKey)}" title="${delDirect ? "this worktree is merged and clean — deletes it straight away, its files go to the Recycle Bin and git's record is pruned" : "remove this worktree — asks first; its files go to the Recycle Bin and git's record of it is pruned"}">✕</button>`}`}</td>`,
  };
  // The lane is read through `typeof`: a scope without it reads as "no delivery" instead of throwing. The amber left
  // edge is part of the reviewed chip, so it goes when the chip's switch is off: a row still banded amber beside a
  // name line with no mark would be the chart half-hiding the thing the reader switched off.
  const reviewOn = reviewChipShown();
  return `<tr class="row${isOpen ? " expanded" : ""}${lock ? " is-locked" : ""}${group ? " is-orphan-group is-parent" : ""}${container ? " is-turnover-container" : ""}${reviewOn && !container && !group && typeof wtReviewLane !== "undefined" && wtReviewLane.awaiting(row) ? " has-review" : ""}${!container && !group && typeof wtReviewLane !== "undefined" && wtReviewLane.awaitingCollisions(row).length ? " has-collision" : ""}" data-key="${esc(keyOf(row.project, row.path))}">
    ${shownColumns(forceOwner).map((i) => cells[CHART_COLUMNS[i].id]).join("\n    ")}
  </tr>`;
}

// ---- the kind a cut recorded, in a column of its own ------------------------------------------
// WHAT KIND OF TREE THIS IS, drawn from the record the cut wrote (lib/branch-kind.js, branch-parents.json) and the
// server stamps on the row (`branchKind`, `branchKindLabel`, `branchKindLifted`, `branchKindParent`).
//
// IT IS ONE LETTER, IN THE `kind` COLUMN (CHART_COLUMNS), immediately to the LEFT of the verdict. The name line
// already carries the row's own controls and marks, and the landing before this one had to move a review chip into a
// cell of its own because two chips squeezed the name out. This answers that with the smallest thing that can be
// read: T for the turnover tree (the feature container), R for a research tree, a title and an aria-label that spell
// the kind out, and the chart's legend decoding the pair.
//
// IT IS NOT IN THE VERDICT CELL, and a source comment that says it belongs there is what shipped the defect this
// column repairs: the letter led the badge, and the verdict cell clipped the words the reader needs (his screenshot
// showed an R chip where ON MAIN and MERGED used to be). The verdict cell is the badge alone; the kind is what the
// verdict's landing question MEETS - a research tree's push is refused until the reader lifts it - so the two sit
// side by side and neither can clip the other. The column is one more switch in Settings > Board > Chart columns,
// ON by default, and off means the whole cell is absent rather than an empty one.
//
// T is a STATEMENT: a turnover tree is the feature container - research and implementation trees are cut from it, and
// an implementation tree's work merges back into it locally. R and I are BUTTONS while the record is unlifted: pressing
// one opens the inline confirm (public/app.js `showKindConfirm`) that lifts the local-only kind through POST
// /api/worktree/kind-lift.
//
// A LIFT IS THE READER'S OWN ANSWER, AND A PANEL PRE-LIFT IS NOT. The cell reads T only when a person lifted the kind:
// that is the one grant that makes a local-only tree BEHAVE AS a turnover tree, and its tooltip says the kind it was.
// A tree the panel's SPAWN pre-lifted (`branchKindPreLiftedBy`, "row 861", "SPAWN FROM main") keeps its own letter:
// the pre-lift is the cut's line, not the reader's grant, so an implementation child cut by the panel still reads I -
// which is what the three worktreeLayer children do - and its push or landing is refused by name, not parked. The
// letter is still a button: a person may lift it, and then it really does behave as a turnover tree.
//
// NO CELL IS EVER BLANK (row 570). A tree with no recorded kind used to draw nothing at all, and a blank cell is an
// answer nobody gave: it reads as "there is nothing to say here" when the truth is "this row does not know". The cell
// now says unknown with the two facts that make it unknown - no kind in branch-parents.json, and a branch that is not
// one of the project's turnover branches (server.js `applyTreeKind` already stamps `turnover` for those, so an
// unclassified row is neither) - and it never invents R or I: the chart cannot tell a research tree from an
// implementation one without the cut's record, and a guess here would decide a push the reader never made.
const KIND_MARK = { turnover: "T", research: "R", implementation: "I" };

function kindMarkHtml(row) {
  const kind = String(row?.branchKind || "").toLowerCase();
  const mark = KIND_MARK[kind];
  if (!mark) {
    // The sentence is built here, not in a helper, because this file's test harness evaluates THIS function alone;
    // a second top-level function would be a name it cannot resolve.
    const branch = String(row?.branch || "").trim();
    const says = branch
      ? `kind unknown - the cut recorded no kind for this tree (branch-parents.json has no kind for it, or the tree was cut before kinds were recorded), and ${branch} is not one of the project's turnover branches; the chart cannot say research or implementation without inventing one`
      : "kind unknown - this row carries no branch and no kind record, so the chart cannot say whether it is a turnover, research or implementation tree; the cell does not guess";
    return `<span class="kind-mark kind-unknown" role="img" aria-label="kind unknown" title="${esc(says)}">?</span>`;
  }
  const label = String(row.branchKindLabel || (kind === "research" ? "research tree" : kind === "implementation" ? "implementation tree" : "turnover tree"));
  const parent = String(row.branchKindParent || "").trim() || (kind === "turnover" ? "the project's base" : "the project's main parent");
  if (kind === "turnover") {
    const says = `${label} - the feature container${parent ? ` (cut from ${parent})` : ""}: research and implementation trees are cut from it, and an implementation tree's work merges back into it locally. How the turnover tree itself lands is the project's own rule, and its push meets the ordinary controls.`;
    return `<span class="kind-mark kind-turnover" role="img" aria-label="${esc(label)}" title="${esc(says)}">${mark}</span>`;
  }
  // THE READER'S OWN LIFT, and only that: no `branchKindPreLiftedBy` means a person answered at /api/worktree/kind-lift,
  // and the cell names what the tree now behaves as - a turnover tree. The record still says research or
  // implementation, and the tooltip is where that survives.
  if (row.branchKindLifted === true && !String(row.branchKindPreLiftedBy || "").trim()) {
    const was = kind === "research" ? "a research tree" : "an implementation tree";
    const says = `cut from ${parent}; was ${was}, lifted by the reader; it behaves as a turnover tree for a push or a landing, and its push meets the ordinary controls.`;
    return `<span class="kind-mark kind-turnover is-lifted" role="img" aria-label="${esc(`${label}, lifted by the reader - it behaves as a turnover tree`)}" title="${esc(says)}">T</span>`;
  }
  // A PANEL PRE-LIFT IS NOT THAT ANSWER: the tree keeps its own letter. The button is still there, because the reader
  // may give the lift themselves - and that reader's answer is the one that counts.
  const pre = String(row.branchKindPreLiftedBy || "").trim();
  const says = pre
    ? `${label} - cut from ${parent}; the panel's SPAWN pre-lifted it (${pre}), and a panel pre-lift is not the reader's grant, so it is still ${kind === "research" ? "a research" : "an implementation"} tree. A push or a landing from it is refused by name where the panel is asked, not parked. Press to lift it yourself: the kind stays ${kind}, the record keeps your answer, and the tree then behaves as a turnover tree for a push or a landing.`
    : kind === "research"
      ? `${label} - cut from ${parent}, local only: it commits, is copied out and released, and a push or a landing is refused by name where the panel is asked - only a turnover tree may be granted one. Press to lift: the kind stays research, the record keeps your answer, and the tree then behaves as a turnover tree for a push or a landing.`
      : `${label} - cut from ${parent}, local only: its work merges into its turnover branch, or into main only on your grant, and a push or a landing is refused by name where the panel is asked - only a turnover tree may be granted one. Press to lift: the kind stays implementation, the record keeps your answer, and the tree then behaves as a turnover tree for a push or a landing.`;
  return `<button class="kind-mark kind-${kind}" type="button" data-kind-lift="${esc(keyOf(row.project, row.path))}" aria-label="${esc(`${label}${pre ? ", pre-lifted by the panel" : ", local only"} - press to lift`)}" title="${esc(says)}">${mark}</button>`;
}

// THE TURNOVER MARK IS GONE (row 1172). A row standing on the project's turnover branch used to draw a blue ⇄
// beside a blue name, saying the same sentence twice: the name's colour already says the tree stands on the
// turnover branch, and a reader who cannot separate the colours has the name's own tooltip (the path, the branch and
// the row's kind column). `turnoverFor` (public/board-scaffold.js) is still the branch the head chip edits and the
// value a cut starts from, and `isTurnoverBranchRow` (this file) still answers which rows stand on it for the
// grouping region and the container rows - what went is the second mark in the name line, never the fact.

// THE ∅ MARK: a tree the chart did not hang under a parent, with the reason in a tooltip. It is drawn from
// `parentGapOf` (the grouping region), which answers only when the cut book cannot give the chart a parent it can
// trust - a reconstruction, an unknown, or a recorded parent with no row on this chart. A tree cut from the base, a
// container and a plain row carry nothing: silence there is the truth, not a gap.
function parentGapHtml(row, tree = null) {
  const gap = parentGapOf(row, tree);
  if (!gap) return "";
  return `<span class="parent-gap" role="img" aria-label="${esc(gap.why)}" title="${esc(gap.title)}">\u2205</span>`;
}

// ---- reviewed chip: the amber mark, its press, and the switch that takes both away -----------------
// THE AMBER REVIEW MARK, and the one press that clears it. A row is marked while its last run left something to
// check (lib/review-inbox.js), and the mark means exactly that: "this row has a result you have not looked at".
//
// IT IS NOT THE OTHER TWO. The padlock in the actions strip is the reader's lock ("nothing may delete this tree") and
// the red diamond is a collision between two rows; neither reads this one's state and this one borrows neither
// other's shape or colour: it is an amber ▣ (a filled square, the shape of a box to tick), its own class, its own
// tooltip, and its own aria-label. A row can carry it with either, both or neither.
//
// The button sits on the row rather than inside the card on purpose: the lane's promise is that a finished result
// cannot be forgotten, and a control that costs a click to reveal is a control the reader skips. It is also the
// element the Human rotation lands on, so H then Enter clears one without a mouse.
//
// Whether the reader's Reviewed chip is drawn at all. The switch lives with the chart's columns (Settings > Board >
// Chart columns), the same stored list, so the one answer is `chartChipShown("reviewed")` in public/charts.js. Read
// through `typeof` so a harness that slices this file without charts.js still draws a row: a chip nobody has switched
// off is the default, exactly as every chart toggle starts ON.
function reviewChipShown() {
  return typeof chartChipShown === "function" ? chartChipShown("reviewed") : true;
}

function reviewRowMarkHtml(row) {
  // Switched off means the element is NOT EMITTED: no span, no button, no placeholder. Hiding it with a class would
  // leave the name line's gap behind and make the chart lie about what it is drawing.
  if (!reviewChipShown()) return "";
  const rec = row?.review;
  if (!rec || !rec.summary) return "";
  const awaiting = typeof wtReviewLane !== "undefined" && wtReviewLane ? wtReviewLane.awaiting(row) : !rec.reviewedAt;
  if (!awaiting) return "";
  const say = typeof wtReviewLane !== "undefined" && wtReviewLane ? wtReviewLane.markerTitle(row) : `result to review - ${rec.summary}`;
  const press = "mark this result reviewed - it leaves the review lane and the header count, and the card stays here with what the run left";
  return `<span class="review-mark" role="img" aria-label="${esc(say)}" title="${esc(say)}">\u25a3</span><button class="btn-review-done" type="button" data-review-done="${esc(keyOf(row.project, row.path))}" data-review-project="${esc(row.project)}" data-review-path="${esc(row.path)}" title="${esc(press)}">\u2713 Reviewed</button>`;
}
// ---- end reviewed chip

// THE VIOLET COLLISION DIAMOND, drawn by public/board-scaffold.js `collisionDiamondHtml`. A row carries ONE of them
// while any pair of live trees in its project is touching the same work (lib/collisions.js), and it is the button the
// pair card sits behind: the per-pair marks and the "0 open . 1 resolved" counts chip that used to share this line
// were the width the reader asked back. The state and the count are in the button's own name and title, so the
// distinction the chip carried is still there - spoken instead of drawn.

