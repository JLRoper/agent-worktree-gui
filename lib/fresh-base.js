// A FRESH BASE BEFORE A CUT FROM MAIN (reader decision 2026-12-01, item 2).
//
// The defect: the panel cut a tree from whatever the project's checkout had fetched, so a tree cut the morning after
// a landing started on a base nobody had fetched, and the worker's first report was a merge conflict. The reader
// asked for one rule before a cut that starts at main:
//
//   fetch, then compare the checkout's main with its upstream;
//   clean and behind    -> fast-forward automatically, and cut at the tip;
//   dirty or diverged   -> raise the permission card, with three routes: stash and fast-forward, cut from the remote,
//                          or cancel.
//
// This module owns the git half and the decision, and no card: `decideFreshBase` is pure, `freshBaseForCut` reads and
// moves the repository, and lib/jobs.js raises the question (the composition root wires the permission record). A
// fetch that cannot run - no remote, no network, a fixture with neither - answers `skip`, never a refusal: a cut must
// not stop working because a repository has no upstream to be fresh against.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// The three routes the card offers, in the order it draws them. `cancel` is a real answer: nothing is stashed, fetched
// or cut, and the row goes back to the queue with the reason.
export const FRESH_BASE_CHOICES = ["stash-ff", "cut-from-remote", "cancel"];

export const FRESH_BASE_LABELS = {
  "stash-ff": "stash the checkout's changes, fast-forward it, then cut",
  "cut-from-remote": "leave the checkout alone and cut from the remote's main",
  cancel: "cancel - cut nothing",
};

// WHAT EACH ANSWER DOES, in one sentence the card can print under its own button (queue row 1750). The labels above
// are what the answer IS - short enough to sit inside a sentence - and these are the consequence a reader needs
// before pressing one: which of their files move, and what is cut.
//
// ITS OTHER COPY IS THE DOCK'S. public/board/approvals.js `FRESH_BASE_LINE` draws the same three sentences under the
// same three answers, and it is a browser module that cannot import this one, so the two lists exist twice. They must
// say the same thing: test/fresh-base.test.js reads that block off the sheet and compares it to this map, so a
// sentence changed in one place and not the other fails the gate rather than reaching two surfaces that disagree.
export const FRESH_BASE_ANSWER_EFFECTS = {
  "stash-ff": "moves the checkout's uncommitted files into a git stash, fast-forwards main, then cuts",
  "cut-from-remote": "leaves the checkout and its files exactly as they are, and cuts from the remote's main",
  cancel: "cuts nothing - the row goes back to the queue as it was",
};

// THE CARD'S OWN BODY (queue row 1750), in the reader's words and with the two commits they are choosing between.
//
// A cut that parks on this question holds a queue row and a permission record, and that record is what
// `GET /api/approvals` now carries (lib/jobs.js `cutAskCards`). The row it draws is read on its own - by a person
// scrolling the corner, by an agent asked what the panel is waiting on - so it has to say the whole thing without the
// dock's markup: what disagrees, the two commits, what each answer will do, and nothing about a push (this card
// grants nothing and writes nothing to a remote).
//
// `checkout` is the directory, `branch`/`branchSha` the commit the checkout stands on, `upstream`/`baseSha` the commit
// a cut from the remote would start at. An unread commit is said to be unread, never printed as a guess.
export function freshBaseAskBody({
  why = "",
  checkout = "",
  branch = "main",
  branchSha = "",
  upstream = "",
  baseSha = "",
  behind = 0,
  ahead = 0,
  dirty = 0,
  files = [],
  choices = FRESH_BASE_CHOICES,
  row = null,
} = {}) {
  const name = String(branch || "main").trim() || "main";
  const up = String(upstream || "").trim() || `origin/${name}`;
  const offered = (Array.isArray(choices) && choices.length ? choices : FRESH_BASE_CHOICES).map(String);
  const lines = [];
  lines.push(String(why || `${name} and ${up} disagree`).trim());
  lines.push(`base      ${up} at ${baseSha ? String(baseSha).slice(0, 8) : "a commit the panel could not read"}`);
  lines.push(`branch    ${name} at ${branchSha ? String(branchSha).slice(0, 8) : "a commit the panel could not read"}`);
  if (checkout) lines.push(`checkout  ${checkout}`);
  const left = [];
  if (Number(behind) > 0) left.push(`${Number(behind)} to take`);
  if (Number(ahead) > 0) left.push(`${Number(ahead)} of the checkout's own`);
  if (Number(dirty) > 0) left.push(`${Number(dirty)} uncommitted file${Number(dirty) === 1 ? "" : "s"}`);
  if (left.length) lines.push(`differ    ${left.join(", ")}`);
  if (Array.isArray(files) && files.length) lines.push(`files     ${files.slice(0, 8).join(", ")}${files.length > 8 ? `, and ${files.length - 8} more` : ""}`);
  lines.push("");
  lines.push(`this card picks the commit the new tree starts from, and writes nothing to ${up}.`);
  for (const choice of offered) {
    const effect = FRESH_BASE_ANSWER_EFFECTS[choice];
    if (effect) lines.push(`  ${choice} - ${effect}`);
  }
  lines.push(
    row
      ? `no answer inside the panel's window leaves row #${row} where it is and cuts nothing.`
      : "no answer inside the panel's window cuts nothing.",
  );
  return lines.join("\n");
}

// The code `makeWorktree` throws the question with, and the one `create()` turns into `{ asked: true }` instead of a
// failed run (the same shape lib/turnover-ask.js uses for the turnover policy's question).
export const FRESH_BASE_ASK_CODE = "fresh-base-ask";

const cleanLine = (line) => String(line ?? "").trim();

// A commit as the reader is shown it in a sentence: eight hex characters, lowercase, or nothing at all. The card
// names both commits (queue row 1750) - the branch the checkout stands on and the base it would start from - and an
// unread one is said as unread rather than printed as a guess.
const shortSha = (sha) => (/^[0-9a-f]{7,64}$/i.test(String(sha ?? "").trim()) ? String(sha).trim().toLowerCase().slice(0, 8) : "");

// The decision, without a repository.
//
//   behind  commits the upstream has that the local branch does not
//   ahead   commits the local branch has that the upstream does not
//   dirty   files that would make an automatic fast-forward unsafe
//
// `behind` with nothing ahead is the only fast-forwardable case; equal tips are already fresh. Anything else - local
// work, uncommitted files, a divergence - is the reader's question, because the panel cannot choose between keeping
// their work and cutting from a tip they have not seen.
export function decideFreshBase({ behind = 0, ahead = 0, dirty = 0 } = {}) {
  const b = Math.max(0, Number(behind) || 0);
  const a = Math.max(0, Number(ahead) || 0);
  const d = Math.max(0, Number(dirty) || 0);
  if (a === 0 && b === 0) return { action: "current", behind: 0, ahead: 0, dirty: d };
  if (aheadZero(a) && d === 0) return { action: "ff", behind: b, ahead: 0, dirty: 0 };
  if (a > 0 && b === 0) return { action: "ahead", behind: 0, ahead: a, dirty: d };
  return { action: "ask", behind: b, ahead: a, dirty: d };
}

const aheadZero = (ahead) => Number(ahead) === 0;

async function git(cwd, args, timeout = 20_000) {
  try {
    const { stdout } = await execFileAsync("git", ["-C", cwd, ...args], { timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
    return { ok: true, out: String(stdout ?? "") };
  } catch (e) {
    return { ok: false, out: String(e?.stdout ?? ""), err: String(e?.stderr || e?.message || e) };
  }
}

// The remote a base comparison reads: `origin` when the checkout has it, else the only remote there is, else none. A
// project may call its remote `github`; the panel's convention honours that one answer rather than inventing `origin`.
export async function freshRemoteOf(repoDir) {
  const out = await git(repoDir, ["remote"]);
  if (!out.ok) return { remote: null, why: `git could not list the remotes: ${cleanLine(out.err)}` };
  const remotes = out.out.split(/\r?\n/).map(cleanLine).filter(Boolean);
  if (!remotes.length) return { remote: null, why: "this checkout has no remote" };
  if (remotes.includes("origin")) return { remote: "origin", why: "" };
  if (remotes.length === 1) return { remote: remotes[0], why: "" };
  return { remote: null, why: `this checkout has ${remotes.length} remotes and none is origin, so there is no one upstream to compare against` };
}

// The files that make an automatic fast-forward unsafe: tracked changes, and untracked files a merge could overwrite.
// The panel's own `.worktrees/` directory is excluded - every checkout on this host carries it as untracked, and
// counting it would turn every cut in every project into a permission card.
export async function dirtyFilesOf(repoDir) {
  const out = await git(repoDir, ["status", "--porcelain", "--untracked-files=normal"]);
  if (!out.ok) return { read: false, files: [], why: cleanLine(out.err) };
  const files = out.out
    .split(String.fromCharCode(10))
    .map((line) => line.replace(/\s+$/, ""))
    .filter(Boolean)
    .filter((line) => !/^\?\?\s+\.worktrees(\/|$)/.test(line))
    .map((line) => line.slice(3).trim())
    .filter(Boolean);
  return { read: true, files, why: "" };
}

// ---- the grant: the reader's answer, kept against the project and checkout -------------------------------------
//
// THE LOOP (DMR-45335, reproduced 2026-12-10). A SPAWN FROM a project whose checkout is two commits behind parks on
// the fresh-base card. The reader answers `cut-from-remote`; the panel records the answer, replays the owed SPAWN
// against the SAME unchanged checkout, runs the freshness read again (still two behind, still carrying the reader's
// untracked `.kilo/`), and mints a NEW permission id - three ids in 100 seconds, the same card re-asking for ever.
//
// The answer is a fact about the PROJECT AND CHECKOUT, not about the card that asked it: a card is a conversation,
// and a conversation that has been answered must not be had again because a replay looked at the same checkout. So
// the grant is recorded here, keyed by the project name and the checkout path (the key is stable across cards, rows,
// replays and process lifetimes because it is made of the two things the answer was about), and the next cut for that
// checkout starts at the remote's tip without reading, moving or asking about the checkout at all.
//
// It holds only while the checkout is the same one the reader answered for: the grant records the local main's sha,
// and a checkout whose main has moved since (the reader committed, fetched and fast-forwarded) is a different
// question - the ordinary freshness read decides it. `cut-from-remote` records the grant; `stash-ff` and `cancel`
// clear it, because the reader's latest answer for this checkout is the one that counts.
const freshGrants = new Map(); // fresh-base:<project>:<checkout> -> { choice, project, checkout, branch, upstream, remote, localSha, at }
const freshAsks = new Map(); // normalized checkout -> { project, branch, upstream, at } - the project a pending card is about

// One spelling for a checkout, so a card and a replay handed the path by two callers cannot key two trees.
function normCheckout(p) {
  return String(p ?? "").trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

/** The stable key a fresh-base answer is recorded against: the project it was asked for and the checkout it moves. */
export function freshGrantKey({ project = "", repoDir = "" } = {}) {
  const checkout = normCheckout(repoDir);
  if (!checkout) return "";
  const name = String(project ?? "").trim().toLowerCase();
  return `fresh-base:${name || "-"}:${checkout}`;
}

/** Remember which project a pending question is about, so the answer can be filed against it without the card caller
 *  having to hand the project to the resume (server.js's resume closure carries the checkout, the branch and the
 *  upstream, and the ask was raised by a cut that knew the project). */
export function noteFreshBaseAsk({ project = "", repoDir = "", branch = "", upstream = "", localSha = "", remoteSha = "", card = "" } = {}) {
  const checkout = normCheckout(repoDir);
  if (!checkout) return null;
  const record = {
    project: String(project ?? "").trim(),
    branch: String(branch ?? "").trim(),
    upstream: String(upstream ?? "").trim(),
    // THE TWO COMMITS and the card that asked (queue row 1750). The card's own id rides the ask so the panel can
    // answer "what did this permission record ask?" after the fact, which is what the defect notice on the read needs.
    localSha: String(localSha ?? "").trim().toLowerCase(),
    remoteSha: String(remoteSha ?? "").trim().toLowerCase(),
    card: String(card ?? "").trim(),
    at: Date.now(),
  };
  freshAsks.set(checkout, record);
  // A long-lived panel asks about many checkouts; the map is a bridge from an ask to its answer, so it needs only the
  // live ones. Drop the oldest when it grows past a page of projects.
  if (freshAsks.size > 200) freshAsks.delete(freshAsks.keys().next().value);
  return record;
}

/** The project a checkout's pending question was asked for, or "" when this process never asked one. */
export function freshAskProjectFor(repoDir) {
  return freshAsks.get(normCheckout(repoDir))?.project || "";
}

/** The grant recorded for one project and checkout, or null. */
export function freshBaseGrantFor({ project = "", repoDir = "" } = {}) {
  const key = freshGrantKey({ project, repoDir });
  return key ? freshGrants.get(key) || null : null;
}

/** Drop the grant for one project and checkout - the reader's latest answer is not `cut-from-remote`. */
export function forgetFreshBaseGrant({ project = "", repoDir = "" } = {}) {
  const key = freshGrantKey({ project, repoDir });
  if (key) freshGrants.delete(key);
  return key ? true : false;
}

/** Record the reader's `cut-from-remote` for this project and checkout. `localSha` is the fact the grant is bounded
 *  by: the answer was given about THIS checkout state, and a main that has moved since is another question. */
export function noteFreshBaseGrant({ project = "", repoDir = "", branch = "", upstream = "", remote = "", localSha = "" } = {}) {
  const key = freshGrantKey({ project, repoDir });
  if (!key) return null;
  const record = {
    choice: "cut-from-remote",
    project: String(project ?? "").trim(),
    checkout: normCheckout(repoDir),
    branch: String(branch ?? "").trim() || "main",
    upstream: String(upstream ?? "").trim(),
    remote: String(remote ?? "").trim(),
    localSha: String(localSha ?? "").trim().toLowerCase(),
    at: Date.now(),
  };
  freshGrants.set(key, record);
  return record;
}

/** Whether a grant still answers for the checkout as it stands: the same branch, and the same local tip the reader
 *  was shown. A checkout that has moved since is deliberately NOT answered by the old grant. */
export async function freshBaseGrantHolds(grant, { repoDir = "", branch = "main" } = {}) {
  if (!grant || grant.choice !== "cut-from-remote") return false;
  const name = String(branch ?? "").trim() || "main";
  if (grant.branch && grant.branch !== name) return false;
  if (!grant.localSha) return false;
  const local = await git(repoDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]);
  const sha = cleanLine(local.out).toLowerCase();
  return Boolean(local.ok) && sha === grant.localSha;
}

/** THE REF A GRANTED cut-from-remote STARTS ON. A fetch updates the remote-tracking refs and nothing else: the
 *  checkout's branch, its index, its untracked files and its HEAD are untouched, which is the promise the answer
 *  makes. The remote is the one the reader's card compared against, not an invented `origin`. */
export async function remoteTipForCut({ repoDir, branch = "main", remote = "" } = {}) {
  const where = String(repoDir ?? "").trim();
  const name = String(branch ?? "").trim() || "main";
  if (!where) return { ok: false, why: "no repository directory" };
  const picked = String(remote ?? "").trim() ? { remote: String(remote).trim(), why: "" } : await freshRemoteOf(where);
  if (!picked.remote) return { ok: false, why: picked.why || "no remote to resolve" };
  const upstream = `${picked.remote}/${name}`;
  const fetched = await git(where, ["fetch", "--quiet", picked.remote, name], 25_000);
  if (!fetched.ok) return { ok: false, why: `fetching ${upstream} failed: ${cleanLine(fetched.err) || "no answer"}` };
  const up = await git(where, ["rev-parse", "--verify", "--quiet", `refs/remotes/${upstream}`]);
  const sha = cleanLine(up.out).toLowerCase();
  if (!up.ok || !/^[0-9a-f]{40,64}$/.test(sha)) return { ok: false, why: `this checkout has no ${upstream} to cut from` };
  return { ok: true, ref: upstream, sha, remote: picked.remote };
}

// THE READ AND THE MOVE. Answers:
//
//   { action: "skip",     why }                      nothing to compare, or the fetch could not run - cut as before
//   { action: "current",  branch, upstream, sha }    the checkout is level with its upstream
//   { action: "ahead",    branch, upstream, ahead }  the checkout is ahead: its own work is the base, cut as before
//   { action: "ff",       branch, upstream, sha, behind }  it was fast-forwarded to the upstream's tip
//   { action: "ask",      branch, upstream, behind, ahead, dirty, files, why }  the reader decides
export async function freshBaseForCut({ repoDir, mainBranch = "main", remote = null, project = "" } = {}) {
  const branch = String(mainBranch ?? "").trim() || "main";
  const where = String(repoDir ?? "").trim();
  if (!where) return { action: "skip", why: "no repository directory" };
  // The project a question is asked for rides the ask, so the answer can be filed against it: the card's resume
  // carries the checkout and the branch, and this is the one half of the pair the resume would otherwise not know.
  const asking = (answer) => {
    noteFreshBaseAsk({
      project,
      repoDir: where,
      branch: answer.branch,
      upstream: answer.upstream,
      localSha: answer.localSha,
      remoteSha: answer.remoteSha,
    });
    return answer;
  };
  const picked = remote ? { remote: String(remote).trim(), why: "" } : await freshRemoteOf(where);
  if (!picked.remote) return { action: "skip", why: picked.why || "no remote to compare against" };
  // The local branch is what a cut from main starts on. A checkout with no local main (a fresh clone parked on
  // something else) has nothing to fast-forward; the cut's own resolution reads the remote ref.
  const local = await git(where, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  const localSha = cleanLine(local.out).toLowerCase();
  if (!local.ok || !/^[0-9a-f]{40,64}$/.test(localSha)) return { action: "skip", why: `this checkout has no local ${branch} branch to compare` };
  const upstream = `${picked.remote}/${branch}`;
  // The fetch is bounded and its failure is not a refusal: a checkout that cannot reach its remote cuts the base it
  // has, exactly as it did before this rule existed.
  const fetched = await git(where, ["fetch", "--quiet", picked.remote, branch], 25_000);
  if (!fetched.ok) return { action: "skip", why: `fetching ${upstream} failed: ${cleanLine(fetched.err) || "no answer"}` };
  const up = await git(where, ["rev-parse", "--verify", "--quiet", `refs/remotes/${upstream}`]);
  const upSha = cleanLine(up.out).toLowerCase();
  if (!up.ok || !/^[0-9a-f]{40,64}$/.test(upSha)) return { action: "skip", why: `this checkout has no ${upstream} to compare against` };
  if (upSha === localSha) return { action: "current", branch, upstream, sha: localSha, remote: picked.remote };
  const counts = await git(where, ["rev-list", "--left-right", "--count", `refs/heads/${branch}...refs/remotes/${upstream}`]);
  if (!counts.ok) return { action: "skip", why: `comparing ${branch} with ${upstream} failed: ${cleanLine(counts.err)}` };
  const [aheadRaw, behindRaw] = cleanLine(counts.out).split(/\s+/);
  const ahead = Number(aheadRaw) || 0;
  const behind = Number(behindRaw) || 0;
  const dirty = await dirtyFilesOf(where);
  const decision = decideFreshBase({ behind, ahead, dirty: dirty.files.length });
  if (decision.action === "current") return { action: "current", branch, upstream, sha: localSha, remote: picked.remote };
  if (decision.action === "ahead") return { action: "ahead", branch, upstream, ahead, behind: 0, remote: picked.remote };
  if (decision.action === "ff") {
    const moved = await fastForward(where, branch, upstream);
    if (moved.ok) return { action: "ff", branch, upstream, sha: moved.sha, from: localSha, behind, remote: picked.remote };
    // A move that git refused is the reader's question, not a silent cut at a stale base: the files it named are the
    // evidence the card draws.
    return asking({
      action: "ask",
      branch,
      upstream,
      behind,
      ahead: 0,
      dirty: dirty.files.length,
      files: dirty.files,
      why: `the fast-forward was refused: ${moved.why} - the checkout's ${branch} stays at ${shortSha(localSha) || "a commit the panel could not read"}, and ${upstream} is at ${shortSha(upSha) || "a commit the panel could not read"}`,
      remote: picked.remote,
      // THE TWO COMMITS THE READER IS CHOOSING BETWEEN (queue row 1750): the branch the checkout stands on, and the
      // base a cut from the remote would start at. They ride the answer, so the card and the read carry them without
      // reading the repository again.
      localSha,
      remoteSha: upSha,
    });
  }
  return asking({
    action: "ask",
    branch,
    upstream,
    behind,
    ahead,
    dirty: dirty.files.length,
    files: dirty.files,
    // BOTH COMMITS ARE IN THE FINDING ITSELF (queue row 1750). The card's body quotes this sentence as its first
    // line, so the reader deciding a base can see the two commits they are deciding between without opening a
    // terminal: "<branch> is at <sha>, <upstream> is at <sha>".
    why:
      dirty.files.length && behind && !ahead
        ? `the checkout is ${behind} commit${behind === 1 ? "" : "s"} behind ${upstream} and carries ${dirty.files.length} uncommitted file${dirty.files.length === 1 ? "" : "s"} - ${branch} is at ${shortSha(localSha) || "a commit the panel could not read"}, and ${upstream} is at ${shortSha(upSha) || "a commit the panel could not read"}`
        : `the checkout has diverged from ${upstream}: ${ahead} commit${ahead === 1 ? "" : "s"} of its own, ${behind} behind - ${branch} is at ${shortSha(localSha) || "a commit the panel could not read"}, and ${upstream} is at ${shortSha(upSha) || "a commit the panel could not read"}`,
    remote: picked.remote,
    localSha,
    remoteSha: upSha,
  });
}

// A fast-forward of the LOCAL main branch, whichever branch the checkout is standing on. Checked out: `merge
// --ff-only`, which git refuses rather than rewrites. Not checked out: a fetch of the remote ref into the local branch,
// which is also ff-only (no `+`, so git refuses a non-fast-forward refspec).
async function fastForward(repoDir, branch, upstream) {
  const head = await git(repoDir, ["symbolic-ref", "--short", "HEAD"]);
  const on = cleanLine(head.out);
  if (head.ok && on === branch) {
    const merged = await git(repoDir, ["merge", "--ff-only", "--quiet", upstream], 60_000);
    if (!merged.ok) return { ok: false, why: cleanLine(merged.err) || "git merge --ff-only refused" };
  } else {
    const fetched = await git(repoDir, ["fetch", "--quiet", ".", `refs/remotes/${upstream}:refs/heads/${branch}`], 60_000);
    if (!fetched.ok) return { ok: false, why: cleanLine(fetched.err) || "git fetch refused to move the local branch" };
  }
  const sha = await git(repoDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
  const out = cleanLine(sha.out).toLowerCase();
  return /^[0-9a-f]{40,64}$/.test(out) ? { ok: true, sha: out } : { ok: false, why: "the branch did not resolve after the fast-forward" };
}

// THE CARD'S ROUTE: the two answers that do a write before the cut restarts. `stash-ff` keeps the reader's bytes in a
// named stash and then fast-forwards; `cut-from-remote` moves nothing. Both answer the cut's own next step - the row is
// restarted by lib/turnover-ask.js `resumeRowAfterAsk`, with `from: origin/main` for the second route so the checkout
// is never touched.
//
// A `cut-from-remote` is also recorded as the GRANT for this project and checkout (see the block above): the panel's
// resume carries the checkout, the branch and the upstream, and the project comes from the question this process
// asked, so a replay of the same SPAWN cuts from the remote's tip instead of minting the card again.
export async function applyFreshBaseChoice({ repoDir, branch = "main", upstream = "", choice = "", project = "" } = {}) {
  const picked = String(choice ?? "").trim().toLowerCase();
  const name = String(branch ?? "").trim() || "main";
  const up = String(upstream ?? "").trim() || `origin/${name}`;
  const askedProject = String(project ?? "").trim() || freshAskProjectFor(repoDir);
  if (picked === "cut-from-remote") {
    // THE GRANT, bounded by the tip the reader was shown: a checkout whose main moves after the answer is a new
    // question, not a silent cut against this one.
    const local = await git(repoDir, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]);
    const localSha = cleanLine(local.out).toLowerCase();
    const grant = noteFreshBaseGrant({
      project: askedProject,
      repoDir,
      branch: name,
      upstream: up,
      remote: String(up).split("/")[0] || "",
      localSha: /^[0-9a-f]{40,64}$/.test(localSha) ? localSha : "",
    });
    return { ok: true, action: "cut-from-remote", stash: null, sha: null, grant: grant || null };
  }
  // ANY OTHER ANSWER CLEARS THE GRANT. A cancel says "cut nothing", and a stash-ff is about to move the checkout
  // itself - neither leaves a grant behind for a replay to ride.
  forgetFreshBaseGrant({ project: askedProject, repoDir });
  if (picked !== "stash-ff") return { ok: false, error: `${picked || "(none)"} is not a fresh-base choice` };
  const dirty = await dirtyFilesOf(repoDir);
  let stash = null;
  if (dirty.files.length) {
    const saved = await git(repoDir, ["stash", "push", "--include-untracked", "-m", `wag: before a cut from ${up} (${new Date().toISOString()})`], 60_000);
    if (!saved.ok) return { ok: false, error: `stashing the checkout's changes failed: ${cleanLine(saved.err)}` };
    // `git stash` prints "No local changes to save" with exit 0 in some versions; only a real save names a stash.
    stash = /Saved working directory/.test(saved.out) ? "stash@{0}" : null;
  }
  const moved = await fastForward(repoDir, name, up);
  if (!moved.ok) return { ok: false, error: `the fast-forward after the stash was refused: ${moved.why}`, stash };
  return { ok: true, action: "stash-ff", stash, sha: moved.sha, upstream: up };
}
