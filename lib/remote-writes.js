// Who is allowed to put a branch on a REMOTE, and the permission box that grants it.
//
// The reader's rule: a worktree the panel cuts exists locally unless the work is going to land. Most of what this
// panel starts is research or a browser probe, and a remote branch per probe clutters a repository other people
// share. So local-only is the DEFAULT, and the exception is a grant the reader gives on purpose — never a default
// anybody has to remember to turn off.
//
// This module is the policy half: it holds the setting's three values, the grants the reader's answers produce,
// and the pending questions themselves. It owns no git and no UI: the panel's own remote-writing paths
// (the merge flow, POST /api/worktree/merge) and the installed pre-push hook both ask it, and the page draws
// whatever it reports. Anything it cannot hear back about inside its window is DENIED — the same fail-closed
// rule the approval transport uses, because a permission that is assumed is not a permission.
// The four answers the permission box offers, in the order the page draws them. Exported because the
// Permissions tab reports them and must move with this list rather than carry a copy of it.
import { resolvePushPermissions } from "./push-permissions.js";

export const GRANT_CHOICES = ["once", "session", "always", "deny"];
const CHOICES = new Set(GRANT_CHOICES);


// A parked request waits this long, and no longer than the cap: the guard polls for the answer, and a
// permission nobody answered must expire rather than hold a write open. The Permissions tab reports
// both numbers from here.
export const DEFAULT_GRANT_TIMEOUT_SECONDS = 300;
export const MAX_GRANT_TIMEOUT_SECONDS = 3600;

// HOW LONG AN ASKER'S SILENCE MEANS IT IS GONE. A push question is asked BY the pre-push guard (or by
// another process) and answered through the panel; the asker collects the answer by polling
// GET /api/remote-write/status?id=<id> once a second. When that polling stops - the guard was killed, the
// run ended, the shell died - nobody will ever collect the answer, and Allow once / Deny on the card would
// press and do nothing. A question the PANEL itself will resume (a wave, an initiative move, a new turnover
// branch, a merge: `resume` is a function) has no such hole: the process that asked is the one drawing it.
export const ASKER_SILENCE_MS = 20_000;

// What the setting governs is whether a branch may exist on a remote at all, so the names say exactly that:
//
//   local-only (default) every branch stays local. A remote write is REFUSED unless the reader grants it through
//                        the permission box — the box can be requested by the panel's own merge flow or by the
//                        installed pre-push guard, and once granted the write goes through.
//   allow                the reader has granted it standing: remote writes go through without asking. This is what
//                        "Always allow" in the box writes, so the box and the setting are the same fact.
//   deny                 never, and do not even ask: the guard refuses without offering a choice. For a repository
//                        nobody should push to from this box (a mirror, somebody else's checkout).
export const POLICIES = ["local-only", "allow", "deny"];
export const DEFAULT_POLICY = "local-only";

// A write that the SETTING allows goes through without a question — and, until this, without a record. The reader
// asked to see those too: a permission nobody is shown is indistinguishable from one nobody needed. So an
// auto-allowed write comes back as a REVIEW card once the panel can prove it landed (git ls-remote), with Keep and
// one named Unwind. The review is only ever a receipt plus the exact inverse the PANEL would run; nothing in it is
// executed on arrival.
const REVIEW_TTL_MS = 10 * 60_000;
// A branch with no slash is somebody's main line by convention, and the base branch of a landing merge is not a
// branch to offer to delete over the wire. Only a feature-shaped branch gets the delete inverse.
const PROTECTED_BRANCHES = new Set(["main", "master", "trunk", "develop", "development", "release", "head", "next"]);

export function policyFrom(value, fallback = DEFAULT_POLICY) {
  const v = String(value ?? "").trim().toLowerCase();
  if (POLICIES.includes(v)) return v;
  // A value that cannot be read must never silently open the door: an unknown string falls back to the DEFAULT,
  // which is the closed one.
  return POLICIES.includes(String(fallback || "").toLowerCase()) ? String(fallback).toLowerCase() : DEFAULT_POLICY;
}

// The policy in force for ONE project: its own `remoteBranchPolicy` (config.json's `projects[]`) overrides the
// global, and an unreadable value falls back to the global rather than inventing one. This exists because the
// global is not the last word about every repository: this panel and heroes-js land by pushing a branch and opening
// a PR, so a blanket local-only would break their own landing path, while every other checkout here is local work.
export function policyForProject(project, globalPolicy = DEFAULT_POLICY) {
  const own = String(project?.remoteBranchPolicy ?? "").trim().toLowerCase();
  if (POLICIES.includes(own)) return own;
  return policyFrom(globalPolicy);
}

// ---- may this remote be pushed WITHOUT ASKING first? -------------------------------------------------------------
// The question the two four-way controls answer (lib/push-permissions.js) is per PROJECT and per branch KIND, not
// a boolean: `allow-name-gate` allows a turnover branch and asks about anything else. This boolean is the one they
// cannot express, and it survives only because lib/jobs.js (a file this landing does not touch) reads a boolean to
// decide whether its brief paragraph says ASK or ALLOWED-WITHOUT-ASKING. It means exactly "both kinds go through
// with no gate at all"; a name-gate project reads false here and the guard still allows the branch it should —
// the brief's paragraph leans towards asking, which is the safe side of that imprecision.
export const DEFAULT_ALLOW_PUSH_WITHOUT_ASKING = false;

export function allowPushWithoutAskingFor(project, gate = {}) {
  const resolved = resolvePushPermissions(project, gate);
  const denied = resolved.newBranches === "never" || resolved.existingBranches === "never";
  const enabled = !denied && resolved.newBranches === "allow-all" && resolved.existingBranches === "allow-all";
  const source = resolved.forced ? "repo" : resolved.newSource;
  return { enabled, stated: enabled, source, policy: policyForProject(project, gate?.remoteBranchPolicy), denied, resolved };
}

// The switch buys "do not ask me", never "push on your own": it answers the permission question only, so it is not
// narrowed by branch shape here — the branch policy and the LANDING paragraph still decide whether a push happens.

export function policyLabel(policy) {
  const p = policyFrom(policy);
  if (p === "allow") return "remote writes allowed";
  if (p === "deny") return "refused outright";
  return "local only unless you allow it";
}

const normKey = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

// Keyed on the worktree, because that is what the reader answers about: "this tree may push" is a decision about
// one piece of work, not about the repository or the box.
export class RemoteWrites {
  // `onEvent` carries what the page draws ({ type: "remote-write", request } / { type: "remote-write-answered", ... });
  // `getPolicy` is read at every decision so a settings change takes effect on the next write, with no restart.
  // `onPolicy`/`onGrant` are how a grant the reader gives here reaches the two places that hold a copy of the
  // answer: the panel's config.json ("Always allow" IS the setting) and the installed guard's own state file.
  constructor({ getPolicy = () => DEFAULT_POLICY, onEvent = () => {}, onLog = () => {}, timeoutSeconds = DEFAULT_GRANT_TIMEOUT_SECONDS, onPolicy = null, onGrant = null, onRecord = null, now = () => Date.now() } = {}) {
    this.getPolicy = getPolicy;
    this.onEvent = onEvent;
    this.log = onLog;
    // Injectable for the tests: an orphaned ask is the passage of time, and a test must be able to spend
    // 20 s without sleeping.
    this.now = now;
    this.onPolicy = onPolicy;
    this.onGrant = onGrant;
    // Every request this box holds is ALSO a permission this panel asked, so it belongs in the durable history
    // (lib/permissions-history.js) beside the CLI approvals and a run's own: that store is what the header's
    // Permissions button counts, and a card nobody is shown is indistinguishable from one nobody needed. `onRecord`
    // is handed the ask, the answer and the expiry from the one place that knows them; a panel built without one
    // (a test, a tool) still works and simply keeps the history in its own maps.
    this.onRecord = typeof onRecord === "function" ? onRecord : null;
    this.timeoutSeconds = Number(timeoutSeconds) > 0 ? Math.min(MAX_GRANT_TIMEOUT_SECONDS, Number(timeoutSeconds)) : DEFAULT_GRANT_TIMEOUT_SECONDS;
    this.pending = new Map(); // id -> request
    this.decisions = new Map(); // id -> { choice, at, by }
    // A grant that lasts the panel's own lifetime, per worktree. "Allow for this session" is exactly this and
    // nothing more: it is in memory, so a restart asks again.
    this.session = new Set(); // normKey(worktree)
    this.once = new Map(); // normKey(worktree) -> at (a grant that one write consumes)
    this.landing = new Set(); // normKey(worktree) of trees started to LAND — they push by design
    // id -> a write that went through WITHOUT a question, once the remote confirms it: { id, kind, worktree,
    // project, branch, remote, refs, command, why, at, state, confirmed, sha, unwind }. The page draws one card
    // each; the panel owns the inverse in `unwind`, so a page can name a record and never a command.
    this.reviews = new Map();
    this.verify = null; // setVerifier(): how the panel proves a reported write landed (git ls-remote, in server.js)
    this.timer = setInterval(() => this.sweep(), 5000);
    if (this.timer.unref) this.timer.unref();
  }

  policy() {
    return policyFrom(this.getPolicy());
  }

  // Why a write from this worktree is or is not allowed right now, in one word plus the reason, so both the guard
  // and the panel's own paths can act on the same answer instead of each deciding for itself.
  //
  // `allowPushWithoutAsking` is the legacy boolean (lib/remote-writes.js `allowPushWithoutAskingFor`), already
  // resolved for the tree's project. `pushMode` is the new answer and wins: it is "allow", "ask" or "refuse" from
  // lib/push-permissions.js `pushModeFor`, which knows the branch and whether it is new. A "refuse" is absolute and
  // is returned before the policy, the grants and the landing mark are consulted; "ask" skips the three policy
  // values (they are the model this replaced) and falls through to the grants the reader has already given.
  //
  // `kindRefusal` is the refusal a recorded LOCAL-ONLY tree earns (lib/push-permissions.js `treeKindRefusal`). It is
  // a REFUSAL, not a question: only a turnover tree may be granted a push or a landing, so the box offers no card and
  // no grant of a session, a one-shot or a landing mark answers it. `never` is still reported first, because that
  // control refuses the whole push and names itself.
  decision(worktree, policyOverride = null, { allowPushWithoutAsking = false, pushMode = null, kindRefusal = null } = {}) {
    // The policy in force for THIS tree: a project may carry its own (lib/remote-writes.js `policyForProject`), and
    // the panel passes it here so a tree in a repo that lands by PR is not decided by another repo's setting.
    const policy = policyOverride ? policyFrom(policyOverride, this.policy()) : this.policy();
    const key = normKey(worktree);
    // A recorded LOCAL-ONLY kind turns an ASK into a REFUSAL: the sentence names the tree and the kind, and NO card is
    // drawn. An ALLOW from the reader's standing controls is not a grant, so it is answered first and the kind cannot
    // refuse it. The refusal is checked before every grant, so a landing mark or a session grant left on a tree from
    // before this rule cannot open it.
    if (pushMode === "refuse") return { allowed: false, why: kindRefusal || "the push control for this branch is never", ask: false };
    if (pushMode === "allow") return { allowed: true, why: "the push control allows this branch without asking", ask: false };
    if (kindRefusal) return { allowed: false, why: kindRefusal, ask: false };
    if (pushMode !== "ask") {
      if (policy === "allow") return { allowed: true, why: "the setting allows remote writes" };
      if (policy === "deny") return { allowed: false, why: "the setting refuses remote writes outright", ask: false };
      if (allowPushWithoutAsking === true) return { allowed: true, why: "this remote's push controls allow it without asking", ask: false };
    }
    if (key && this.landing.has(key)) return { allowed: true, why: "this tree was started to land", ask: false };
    if (key && this.session.has(key)) return { allowed: true, why: "allowed for this session", ask: false };
    if (key && this.once.has(key)) return { allowed: true, why: "allowed once", ask: false, consume: true };
    return {
      allowed: false,
      why: pushMode === "ask" ? "the push control for this branch says always ask" : "this tree is local only",
      ask: true,
    };
  }

  // The hook and the merge flow both call this. Returning `consume: true` means the caller is taking the one-shot
  // grant: it must call `spend()` when it actually pushes, or a refused push would eat the reader's answer.
  spend(worktree) {
    const key = normKey(worktree);
    if (key) this.once.delete(key);
  }

  // ---- the writes nobody was asked about ----------------------------------------------------------------
  // How the panel proves a reported write landed. lib/remote-writes.js owns no git, so server.js hands in the
  // reader (git ls-remote): `{found, sha}`. Without one, every report is treated as unconfirmed and dropped.
  setVerifier(fn) {
    this.verify = typeof fn === "function" ? fn : null;
  }

  // A write the guard is STARTING without asking (its own policy file says `allow`, or the tree is marked landing, so
  // it returns before the request route ever runs), or one this panel allowed from a standing grant. Nothing is
  // drawn yet: the record is confirmed against the remote first, and only a write that really landed is broadcast —
  // a review card for a push that never left the box would be its own false record. The route or hook gets its id
  // back at once; the confirmation runs on its own clock.
  review(input = {}) {
    const id = `rwv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const rec = {
      id,
      kind: String(input.kind || "push"),
      worktree: String(input.worktree || ""),
      project: String(input.project || ""),
      branch: String(input.branch || ""),
      remote: String(input.remote || ""),
      refs: String(input.refs || "").slice(0, 600),
      command: String(input.command || ""),
      why: String(input.why || ""),
      at: Date.now(),
      state: "checking",
      confirmed: false,
      sha: "",
      unwind: null,
    };
    this.reviews.set(id, rec);
    this.log(`remote-write review ${id}: ${rec.command || rec.kind} from ${rec.worktree || "(no tree)"} went through without asking — confirming on the remote`);
    const settle = (out) => {
      const live = this.reviews.get(id);
      if (!live || live.state !== "checking") return;
      if (!out || !out.found) {
        this.reviews.delete(id);
        this.log(`remote-write review ${id}: the remote does not show ${rec.remote}/${rec.branch} — nothing ran, so there is nothing to review`);
        return;
      }
      live.state = "ran";
      live.confirmed = true;
      live.sha = String(out.sha || "");
      live.at = Date.now();
      live.unwind = this.unwindFor(live);
      this.onEvent({ type: "remote-write-review", review: this.publicReview(live) });
      this.log(`remote-write review ${id}: confirmed ${rec.remote}/${rec.branch} at ${live.sha || "?"} — the reader has Keep / ${live.unwind.type}`);
    };
    if (!this.verify) {
      settle(null);
      return rec;
    }
    // Asked NOW, not on the next tick: the read of the remote starts while the push is still finishing, which is the
    // whole reason the verifier retries. A verifier that throws synchronously is a failed read, not a crash.
    let proof;
    try {
      proof = Promise.resolve(this.verify(rec));
    } catch (e) {
      proof = Promise.reject(e);
    }
    proof
      .then(settle)
      .catch((e) => {
        this.log(`remote-write review ${id}: could not read the remote (${String((e && e.message) || e)}) — no card is drawn`);
        settle(null);
      });
    return rec;
  }

  // What "Unwind" would do, NAMED EXACTLY. A push of a feature-shaped branch has one safe inverse — delete that one
  // remote branch — and because the button names it, the click is its own confirmation. Everything else (a base
  // branch, a merge flow, a write with no branch, one the remote does not show) has NO safe inverse, and there the
  // offer is a message to the agent: never a command this panel would run on somebody's behalf.
  unwindFor(rec) {
    const branch = String(rec?.branch || "").trim();
    const remote = String(rec?.remote || "").trim();
    const name = branch.replace(/^refs\/heads\//, "");
    const deletable =
      rec?.confirmed &&
      rec?.kind === "push" &&
      Boolean(name) &&
      Boolean(remote) &&
      name.includes("/") &&
      !PROTECTED_BRANCHES.has(name.toLowerCase());
    if (deletable) {
      return {
        type: "delete-branch",
        label: `delete remote branch ${remote}/${name}`,
        command: `git push ${remote} --delete ${name}`,
      };
    }
    return {
      type: "message",
      label: "draft a message to the agent",
      text:
        `You were allowed to ${rec?.kind === "merge" ? "start a merge" : `push ${name || "a branch"}`} without being asked` +
        `${rec?.why ? ` (${rec.why})` : ""}. Please say what that ${rec?.kind === "merge" ? "merge" : "push"} carried, and do not repeat it until I say so.`,
    };
  }

  reviewFor(id) {
    return this.reviews.get(String(id)) || null;
  }

  // Keep: the write stands and the record goes. The page draws the dismissal at once; this is the server's copy.
  keepReview(id) {
    const key = String(id);
    if (!this.reviews.has(key)) return { ok: false, error: "unknown review" };
    this.reviews.delete(key);
    this.onEvent({ type: "remote-write-review-done", id: key, action: "keep" });
    this.log(`remote-write review ${key}: kept by the reader`);
    return { ok: true };
  }

  // The panel ran the record's own inverse (server.js does the git, and only ever for `delete-branch`). The record
  // becomes the receipt of the undo and is broadcast again, so every open page says the same thing.
  markUnwound(id, { did = "", alreadyGone = false, error = "" } = {}) {
    const key = String(id);
    const rec = this.reviews.get(key);
    if (!rec) return null;
    if (error) return null;
    rec.state = "unwound";
    rec.unwoundAt = Date.now();
    rec.at = Date.now(); // a fresh receipt: the 90 s on the page starts at the undo, not at the push
    rec.did = String(did || rec.unwind?.label || "");
    rec.alreadyGone = Boolean(alreadyGone);
    this.onEvent({ type: "remote-write-review-done", id: key, action: "unwind", review: this.publicReview(rec) });
    return rec;
  }

  publicReview(rec) {
    return {
      id: rec.id,
      kind: rec.kind,
      worktree: rec.worktree,
      project: rec.project,
      branch: rec.branch,
      remote: rec.remote,
      refs: rec.refs,
      command: rec.command,
      why: rec.why,
      at: rec.at,
      state: rec.state,
      confirmed: rec.confirmed,
      sha: rec.sha,
      unwind: rec.unwind,
      did: rec.did || "",
      alreadyGone: Boolean(rec.alreadyGone),
    };
  }

  // Which tree a settled request was about — the guard polls after the request has left `pending`, and the
  // one-shot grant it was given has to be spent against that tree.
  treeOfDecision(id) {
    return this.decisions.get(String(id))?.worktree || "";
  }

  markLanding(worktree) {
    const key = normKey(worktree);
    if (!key) return;
    this.landing.add(key);
    this.onEvent({ type: "remote-write-state", state: this.state() });
  }

  unmarkLanding(worktree) {
    const key = normKey(worktree);
    if (!key) return;
    if (this.landing.delete(key)) this.onEvent({ type: "remote-write-state", state: this.state() });
  }

  // One line to the durable history, when this panel was given a store to write it. The shape is the one
  // lib/permissions-history.js `ask`/`answered`/`expired` read; a failure to record is a lost row in a popup, never a
  // lost permission, so it is swallowed with a log line rather than thrown into the write it is about.
  note(type, payload = {}) {
    if (!this.onRecord) return;
    try {
      this.onRecord({ type, ...payload });
    } catch (e) {
      this.log(`remote-write history: could not record ${type} (${String((e && e.message) || e)})`);
    }
  }

  // A question, parked until the reader answers or the window closes. `kind` says WHAT would be written
  // ("push" from the guard, "merge" from the panel's own flow), and `resume` is what the panel does when the
  // answer is a yes — kept in the process, never in the store: a permission request that outlives the process
  // cannot be answered, and pretending otherwise would leave a button that does nothing.
  request(input = {}) {
    const worktree = String(input.worktree || "");
    const kind = String(input.kind || "push");
    const command = String(input.command || "");
    const title = String(input.title || "");
    const grants = input.grants !== false;
    const dedupeKey = String(input.dedupeKey || "").trim();
    const now = this.now();
    // ONE CARD FOR ONE ASK. A question the PANEL itself will resume (grants false: a wave delete, an
    // initiative move, a new turnover branch) can be posted twice by a caller that retried - a 202 that a
    // client read as a failure, one click sent twice, two runs asking the same question. The caller names the
    // SUBJECT it is asking about (`dedupeKey`, e.g. wave-remove:<initiative>:<wave>), and while that question is
    // still pending under that key the second post is the SAME ask: it reuses the record and its request id, so
    // the reader sees one card and the one resume runs once. No key means no collapsing - an unnamed question
    // has no identity the panel can prove. A GRANTING question is never collapsed: two guards pushing from one
    // tree are two handshakes, and one "Allow once" must not answer both.
    if (!grants && dedupeKey) {
      for (const live of this.pending.values()) {
        if (live.grants !== false || live.dedupeKey !== dedupeKey || this.orphaned(live, now)) continue;
        // Re-broadcast so a page that missed the first event still draws the one card.
        this.onEvent({ type: "remote-write", request: this.publicRequest(live) });
        return live;
      }
    }
    const id = String(input.id || "").trim() || `rw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const timeoutSeconds = Number(input.timeoutSeconds) > 0 ? Math.min(MAX_GRANT_TIMEOUT_SECONDS, Number(input.timeoutSeconds)) : this.timeoutSeconds;
    const offered = (Array.isArray(input.allowed) && input.allowed.length ? input.allowed : GRANT_CHOICES).map((c) => String(c).toLowerCase());
    // A QUESTION THAT GRANTS NOTHING OFFERS ITS OWN CHOICES. The grant words (once / session / always / deny) are what
    // a PUSH question offers; a question the panel itself will act on - the fresh-base card's `stash-ff`,
    // `cut-from-remote` and `cancel` - names its own three answers, and only those. A granting question is still
    // limited to the grant words, because an answer it did not understand must never open the door.
    const allowed = grants ? offered.filter((c) => CHOICES.has(c)) : offered;
    const request = {
      id,
      // The id the answer route addresses. A record from another feed that names the same live request (a run's
      // mirrored copy, the permission history) merges on this, so one request is one card.
      requestId: id,
      // WHO IS WAITING FOR THIS ANSWER. `panel` when the process drawing the card is also the one that resumes it
      // on a yes; `guard` when a separate process polls the status route and collects the answer, which is the
      // only kind of ask that can be orphaned.
      asker: String(input.asker || "") || (typeof input.resume === "function" ? "panel" : "guard"),
      pulledAt: 0, // the last time the asker polled for this request's state
      kind,
      worktree,
      project: String(input.project || ""),
      branch: String(input.branch || ""),
      remote: String(input.remote || ""),
      refs: String(input.refs || "").slice(0, 600),
      title,
      command,
      description: String(input.description || ""),
      allowed: allowed.length ? allowed : ["once", "deny"],
      // DOES THIS ANSWER GRANT A REMOTE WRITE? Every push-shaped question does, and the answer is spent against the
      // tree by `decision()`. A question that only ASKS the reader to confirm a change the panel will make itself (an
      // initiative move) sets this false: "once" then means "yes, do it" and must not leave a push grant behind that
      // the next `git push` from that tree would silently ride.
      grants,
      // The subject this question is about, when the caller can name one: two posts with the same key while the
      // first is pending are one ask (see the reuse above). Kept on the record, never published to the page.
      dedupeKey,
      timeoutSeconds,
      at: new Date(now).toISOString(),
      // The page draws the same deadline + countdown the in-card approval box does; the guard gives up 5 s
      // earlier so its refusal is its own message rather than a race with the panel's sweep.
      deadline: now + Math.max(1, timeoutSeconds - 5) * 1000,
      resume: typeof input.resume === "function" ? input.resume : null,
    };
    this.pending.set(id, request);
    this.decisions.delete(id);
    this.onEvent({ type: "remote-write", request: this.publicRequest(request) });
    this.note("ask", { request: this.publicRequest(request) });
    this.log(`remote-write ${id}: ${request.kind} from ${worktree || "(no tree)"} on ${request.branch || "?"} — waiting on the reader`);
    return request;
  }

  /**
   * Is the asker gone? Only a question asked by a SEPARATE process can be orphaned, and that process's
   * sign of life is its poll of the status route (`status()` stamps it). No poll for ASKER_SILENCE_MS
   * since the question was asked (or since the last poll) means nobody will collect an answer.
   */
  orphaned(request, now = this.now()) {
    if (!request || request.asker !== "guard") return false;
    const polled = Number(request.pulledAt) || 0;
    const asked = Date.parse(String(request.at || "")) || now;
    return now - Math.max(polled, asked) > ASKER_SILENCE_MS;
  }

  /** Whether the pending request with this id is an orphan the reader may only dismiss. */
  askerGone(id) {
    const req = this.pending.get(String(id));
    return Boolean(req) && this.orphaned(req);
  }

  // What the guard polls. A request nobody answered reads as "deny" once its window has gone: the write must not
  // sit parked forever waiting for a click that is never coming. `status` is PURE; the asker's poll goes through
  // `poll`, which stamps the sign of life an orphan is measured against.
  status(id) {
    const key = String(id);
    const req = this.pending.get(key);
    if (req) return { status: "pending", choice: null, deadline: req.deadline, timeoutSeconds: req.timeoutSeconds };
    const d = this.decisions.get(key);
    // `by` is what tells a deny from an EXPIRY: the sweep records `by: "timeout"` for a question nobody answered inside
    // the window, and a reader's own press records the reader. A queue row parked on this record is released either way,
    // but its reason has to say which happened (lib/turnover-ask.js `permissionStateOf`).
    if (d) return { status: "answered", choice: d.choice, at: new Date(d.at).toISOString(), why: d.why || "", by: d.by || null, expired: String(d.by || "") === "timeout" };
    return { status: "unknown", choice: null };
  }

  // The asker's own poll: the one call that proves a separate process is still waiting to collect an answer.
  poll(id) {
    const key = String(id);
    const req = this.pending.get(key);
    if (req) req.pulledAt = this.now();
    return this.status(key);
  }

  /** Whether this store holds the request at all. A pure read: asking it must not look like the asker polling. */
  holds(id) {
    return this.pending.has(String(id));
  }

  // The reader's answer. `allow` is applied HERE, so the two surfaces that ask (the hook and the panel's own merge
  // flow) cannot disagree about what was granted.
  answer(id, choice, { by = "reader" } = {}) {
    const key = String(id);
    const req = this.pending.get(key);
    if (!req) {
      const d = this.decisions.get(key);
      return { ok: false, error: d ? "that request was already answered" : "unknown or already-resolved request", settled: Boolean(d) };
    }
    // A press on an orphan: nobody is collecting answers for this one, so recording the choice would be a
    // decision the reader believes was taken and no process will ever act on. Say the asker is gone; the card
    // offers a dismiss instead.
    if (this.orphaned(req)) {
      return { ok: false, askerGone: true, error: "the asker is gone - nobody is collecting answers for this request; dismiss the card" };
    }
    const clean = String(choice || "").toLowerCase();
    if (!req.allowed.includes(clean)) return { ok: false, error: `${clean || "(none)"} is not one of the choices offered: ${req.allowed.join(", ")}` };
    const tree = normKey(req.worktree);
    let why = "denied by the reader";
    if (req.grants === false) {
      // A question that grants nothing: the panel's own resumed action does the work, and the answer is only whether it
      // may. No grant, no session entry, no settings write - a "yes" here must never open a push from this tree. The
      // answer's own word is kept so the resume can tell a route (`stash-ff`, `cut-from-remote`) from a cancel.
      why = clean === "deny" || clean === "cancel" ? "denied by the reader" : `allowed - ${clean}`;
    } else if (clean === "once") {
      if (tree) this.once.set(tree, Date.now());
      why = "allowed once";
    } else if (clean === "session") {
      if (tree) this.session.add(tree);
      why = "allowed for this session";
    } else if (clean === "always") {
      // "Always allow" is the SETTING, not a private list: the reader asked for remote writes to be permitted from
      // now on, and a fact that only lives in this process would be one they have to give again after a restart.
      why = "always allowed — the setting now permits remote writes";
      const out = this.onPolicy ? this.onPolicy("allow", { by, request: req }) : null;
      if (out && out.error) return { ok: false, error: out.error };
    }
    this.pending.delete(key);
    // `worktree` travels with the decision: the guard polls the status route AFTER the request has left `pending`,
    // and the one-shot grant it was just given has to be spent against the right tree.
    this.decisions.set(key, { choice: clean, at: Date.now(), by, why, worktree: req.worktree || "" });
    if (this.decisions.size > 60) {
      const cut = Date.now() - 10 * 60_000;
      for (const [k, d] of this.decisions) if (d.at < cut) this.decisions.delete(k);
    }
    // The installed guard keeps its own copy of the answer (its state file), so a tree the reader just allowed
    // does not have to reach the panel to find that out.
    // The installed guard keeps its own copy of the answer (its state file), so a tree the reader just allowed
    // does not have to reach the panel to find that out. A question that grants nothing has no copy to write.
    if (this.onGrant && req.grants !== false) {
      try {
        this.onGrant({ request: req, choice: clean });
      } catch (e) {
        this.log(`remote-write ${key}: could not write the guard's copy of the grant (${String((e && e.message) || e)})`);
      }
    }
    this.onEvent({ type: "remote-write-answered", id: key, choice: clean, why, kind: req.kind, worktree: req.worktree, branch: req.branch });
    this.note("answered", { request: req, choice: clean, by: String(by || "reader") });
    this.log(`remote-write ${key}: ${clean} (${why})`);
    return { ok: true, choice: clean, why, request: this.publicRequest(req) };
  }

  /**
   * Dismiss an ORPHANED ask: its asker is gone, so Allow once / Deny promise a handshake that cannot happen.
   * The question settles as denied BY DISMISSAL (not by the reader's decision about the write, and not by its
   * window), the card leaves every page, and the durable history says who ended it and why. A LIVE request is
   * refused by name: dismissing it would deny a writer that is still waiting without telling it anything.
   */
  dismiss(id, { by = "reader" } = {}) {
    const key = String(id);
    const req = this.pending.get(key);
    if (!req) return { ok: false, error: "unknown or already-resolved request" };
    if (!this.orphaned(req)) return { ok: false, error: "the asker is still waiting for this one - answer it, or let its window close" };
    const now = this.now();
    this.pending.delete(key);
    this.decisions.set(key, {
      choice: "deny",
      at: now,
      by: "dismissed",
      why: "the asker was gone; the reader dismissed it",
      worktree: req.worktree || "",
    });
    this.onEvent({
      type: "remote-write-answered",
      id: key,
      choice: "deny",
      expired: true,
      dismissed: true,
      why: "the asker was gone; the reader dismissed it",
      kind: req.kind,
      worktree: req.worktree,
      branch: req.branch,
    });
    this.note("expired", { request: req, why: "the asker was gone; the reader dismissed it" });
    this.log(`remote-write ${key}: dismissed - its asker was gone`);
    return { ok: true, dismissed: true, id: key };
  }

  // Nothing answered by the deadline is a denial. The guard is told, the box is taken off the page, and the record
  // says the reader never decided — the same shape the approval transport uses.
  //
  // The sweep also ANNOUNCES an orphan the moment it becomes one: the page flips the card to its own state (a
  // dismiss, no choices) on this same 5 s clock rather than waiting for the next snapshot.
  sweep() {
    const now = this.now();
    for (const [id, req] of this.pending) {
      if (now < req.deadline) continue;
      this.pending.delete(id);
      this.decisions.set(id, { choice: "deny", at: now, by: "timeout", why: "no answer inside the window" });
      this.onEvent({ type: "remote-write-answered", id, choice: "deny", expired: true, why: "no answer inside the window", kind: req.kind, worktree: req.worktree, branch: req.branch });
      this.note("expired", { request: req, why: "timed out" });
      this.log(`remote-write ${id}: nobody answered inside ${req.timeoutSeconds}s — denied`);
    }
    for (const [id, req] of this.pending) {
      if (req.orphanSaid === true) continue;
      if (!this.orphaned(req, now)) continue;
      req.orphanSaid = true;
      this.onEvent({ type: "remote-write-orphaned", id, requestId: req.requestId || id, kind: req.kind, reason: "the asker stopped polling" });
      this.log(`remote-write ${id}: its asker stopped polling - the card is a dismiss, not a choice`);
    }
    // A review nobody kept is a record, not a fixture: it ages out of the panel's own memory on this clock. The
    // page ages the drawn card much sooner (90 s); this bound is only so a long-lived panel does not accumulate them.
    for (const [id, r] of this.reviews) if (now - (Number(r.at) || 0) > REVIEW_TTL_MS) this.reviews.delete(id);
  }

  // What the guard writes into `<hooks>/state.json` and what GET /api/remote-write/state answers: the same facts,
  // so a hook and the page can never disagree about which trees are allowed to write.
  state() {
    return {
      policy: this.policy(),
      label: policyLabel(this.policy()),
      timeoutSeconds: this.timeoutSeconds,
      session: [...this.session],
      once: [...this.once.keys()],
      landing: [...this.landing],
      pending: [...this.pending.values()].map((r) => this.publicRequest(r)),
      // The receipts of writes the setting allowed, so a reload inside their window comes back to the same card.
      reviews: [...this.reviews.values()].filter((r) => r.state !== "checking").map((r) => this.publicReview(r)),
    };
  }

  publicRequest(req) {
    return {
      id: req.id,
      // The id the answer route addresses, and the key the dock merges the two feeds on.
      requestId: req.requestId || req.id,
      // Who is waiting: `panel` (this process resumes it) or `guard` (a separate process polls for it). With
      // `orphaned`, the page knows whether a press can lead anywhere.
      asker: req.asker || "guard",
      pulledAt: Number(req.pulledAt) || 0,
      orphaned: this.orphaned(req),
      kind: req.kind,
      worktree: req.worktree,
      project: req.project,
      branch: req.branch,
      remote: req.remote,
      refs: req.refs,
      title: req.title,
      command: req.command,
      description: req.description,
      allowed: req.allowed,
      // False when the answer grants no remote write (an initiative move). The page draws the box by `kind`; a reader
      // of the record can tell a "yes" that only made a change from one that also opened a push.
      grants: req.grants !== false,
      at: req.at,
      deadline: req.deadline,
      timeoutSeconds: req.timeoutSeconds,
    };
  }

  list() {
    return [...this.pending.values()].map((r) => this.publicRequest(r));
  }

  // A pending merge is resumed by the answer, so the panel needs the request itself (its `resume`) and not the
  // public copy. Kept here rather than handed around the server, so a resumed action cannot be run twice.
  takeResume(id) {
    const req = this.pending.get(String(id)) || null;
    return req ? req.resume : null;
  }

  stop() {
    clearInterval(this.timer);
  }
}
