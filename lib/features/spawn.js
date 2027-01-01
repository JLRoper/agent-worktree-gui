// ---- from "an agent should run here" to a job on the board ------------------------------------
// Three call sites ask the same question — the New-agent card (POST /api/agents), its preview
// (POST /api/agents/preview) and the assistant's own spawner, which the sentry reaches through
// `spawner` — and each used to answer it with its own copy of the same six steps: find the project,
// decide the directory, resolve a tree a rename may have moved, refuse an unborn HEAD, derive the
// owner path, and decide whether the run stays in the project's own checkout.
//
// The copies had drifted apart, which is the point of moving them: the path normaliser was declared
// twice under two names, and the owner path was derived twice with different fallbacks.
//
// The module reads no singleton. `getConfig()` is called per spawn because /api/reload swaps the
// whole config object; `getProjects()` because every registry refresh replaces the array; `jobs` is
// the store the composition root built. Nothing here touches the store, the scheduler or the HTTP
// layer, and it imports no module that imports it back.
import { gitIn } from "../scan.js";
import { gatewayRefusalText } from "../gateway-refusal.js";
import { resolveGatewayProfile } from "../gateway-profile.js";
import { resolveExistingTarget, resolutionNote } from "../spawn-target.js";
import { makeThreadName, previewRequest } from "../hermes-runtime.js";
// The question a cut answers before it makes a second tree: does this project already hold the tree this job
// belongs in? The key is the queue ROW or the spelled PHRASE, never words shared between two briefs
// (lib/spawn-reuse.js). `reuseKeyPaths` names the only trees the cut has to measure for fitness.
import { measureKeyTrees, reuseDecision, reuseKeyPaths, unfitSentence } from "../spawn-reuse.js";
// The reuse policy (queue row 323): the landed tree an unrelated new row must not be cut into, and the
// coder/reviewer pair whose two trees are one lineage rather than two attempts at the same job.
import { landedTreeCut, landedTreeOf, stagePairFor, stagePairNote, stageReviewBrief } from "../reuse-policy.js";
// The one sentence a refusal is thrown with, so the card, the route and the cut word it the same way.
import { cutRefusalFor, rootTreeRefusal, sentenceOf, treeKindRefusal } from "../spawn-check.js";
// The name a freshly cut tree is given: the ROW's own title, in whole words (lib/tree-slug.js), never the brief's.
import { rowTitle } from "../tree-slug.js";
// The policy the guard will obey for the project this run is in — the project's own if it carries one (this panel
// and heroes-js land by pushing a branch and opening a PR), else the global. It rides with the run so the worker's
// landing paragraph can say what a push would actually do here.
import { allowPushWithoutAskingFor, policyForProject } from "../remote-writes.js";
// RULE 5, one campaign one project: a turnover key belongs to ONE project, and the registry - not the cut's own
// project record - is what can say so (lib/project-turnover.js). The key a row's cut files under is derived there too
// (`turnoverRowKey`): a row id is a number in one assistant's queue, so the key names whose queue holds it.
import { turnoverKeyOwner, turnoverRowKey } from "../project-turnover.js";

export function createSpawn({ getConfig, getProjects, jobs, getRows = null }) {
  // The panel's own path key: separators to `/`, no trailing slash, lower case. Windows compares
  // paths case-insensitively and the same tree can be written by either spelling — this is the
  // `normPathKey` the rest of the server uses, kept here as `normPath` because that is the name the
  // two spawn copies had given it.
  const normPath = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

  // Which project a directory belongs to: the innermost project root that contains it (a project can be nested inside
  // another checkout), matched on a path boundary so `…/app-other` is not inside `…/app`.
  const projectForPath = (dir) => {
    const key = normPath(dir);
    if (!key) return null;
    let best = null;
    for (const proj of getProjects()) {
      const root = normPath(proj.path);
      if (!root) continue;
      if (key !== root && !key.startsWith(`${root}/`)) continue;
      if (!best || root.length > normPath(best.path).length) best = proj;
    }
    return best;
  };

  const findProject = (name) => getProjects().find((p) => p.name === name) || null;

  // The board's own row for a tree, when the scanner has one. The landed-tree and stage-pair questions are read
  // from that record rather than from a fresh git call, because it is the same record the pre-flight route answers
  // with (lib/reuse-policy.js), so the card and the pre-flight cannot disagree about what a tree is.
  const rowsNow = () => {
    try {
      return typeof getRows === "function" ? getRows() || [] : [];
    } catch {
      return [];
    }
  };
  const rowFor = (tree) => rowsNow().find((r) => r && normPath(r.path) === normPath(tree)) || null;

  // A worktree branches from HEAD, so a repo with no commits cannot host one. Refuse with a reason up
  // front instead of letting the run start in a tree that cannot exist.
  //
  // THE HEADER'S OWN ANSWER, WHEN THE CALLER HAS IT (queue row 1671). `resolveExistingTarget` proves the directory
  // is a tree of its own and hands that child's other two facts on (`own`); the two refusals below are exactly those
  // facts, so a spawn that has just resolved a path reads them once instead of three times. Three guards keep the
  // decision identical: the answer is used only for THIS directory, only when `ownTree` actually reached the
  // question (`own.head` null means `rev-parse` stopped earlier - a bare repository, say - and the read below still
  // runs as it always did), and both sentences are unchanged, because the card, the journal and the dry run word a
  // refusal the same way everywhere.
  async function spawnBlocker(cwd, target, own = null) {
    if (target?.empty) {
      return `${target.name} has no commits yet (unborn HEAD), so a worktree cannot be created there — make an initial commit first.`;
    }
    if (own && normPath(own.dir) === normPath(cwd)) {
      if (own.notRepo) return `${cwd} is not a git repository — an agent works in a worktree, which needs one.`;
      if (own.ok && own.head && own.head.ok === false) {
        return `${cwd} has no commits yet (unborn HEAD), so a worktree cannot be created there — make an initial commit first.`;
      }
      if (own.ok && own.head?.ok) return null;
    }
    const head = await gitIn(cwd, ["rev-parse", "--verify", "--quiet", "HEAD"], 15000);
    if (head.ok) return null;
    const err = String(head.err || head.out || "");
    if (/not a git repository/i.test(err)) return `${cwd} is not a git repository — an agent works in a worktree, which needs one.`;
    return `${cwd} has no commits yet (unborn HEAD), so a worktree cannot be created there — make an initial commit first.`;
  }

  // The git top level of a directory. `git rev-parse --show-toplevel` fails in a repository with no
  // commit, and a directory that is already the answer keeps it rather than becoming null.
  //
  // That line is the third answer `ownTree`'s one child printed, so a caller that has just resolved the path hands
  // the answer on (queue row 1671) and this asks git nothing; `own.top` is the string the read returned. A tree whose
  // top could not be named keeps the directory it was given, exactly as before.
  async function topLevel(cwd, own = null) {
    if (own && own.ok && own.top && normPath(own.dir) === normPath(cwd)) return own.top;
    const top = await gitIn(cwd, ["rev-parse", "--show-toplevel"]);
    return top.ok && top.out ? top.out : cwd;
  }

  // The gateway is not a detail to find out after a card says "starting": a stopped gateway or a key
  // that went missing is the answer to "why did nothing happen". Returns the reason, or null when the
  // Runs API can be used.
  //
  // The sentence comes from lib/gateway-refusal.js, which words a TIMEOUT differently from a refusal: a
  // probe that ran out of its 4s budget says nothing about the gateway's health, and reporting it as
  // "the gateway is not usable" was wrong every time the same host answered the same route in 4-14 ms.
  // `jobs.probe()` retries a timeout once before this is ever drawn.
  async function gatewayRefusal() {
    const transport = await jobs.probe();
    if (transport.reachable && transport.capabilities?.runs) return null;
    return gatewayRefusalText(transport, transport.url);
  }

  // The card's first three steps: which project this spawn is for, and which directory it is about.
  // The directory is the ground truth: a cwd inside a known project overrides a stale project picker,
  // so a spawn aimed at one worktree can never be checked, filed or cut against another project.
  // `project` is returned only when the typed one has to be corrected.
  function targetForSpawn(body = {}) {
    const pickerTarget = body.project ? findProject(body.project) : null;
    if (body.project && !pickerTarget) return { ok: false, error: `unknown project: ${body.project}` };
    const cwdProject = projectForPath(body.cwd);
    return {
      ok: true,
      project: cwdProject && body.project !== cwdProject.name ? cwdProject.name : undefined,
      cwdProject,
      target: cwdProject || pickerTarget,
    };
  }

  // THE PREVIEW'S DOOR (queue row 1029): the card says it shows the exact request that would be sent, so the base it
  // names has to be the base the run would be posted to. A stated profile resolves through the same resolver create()
  // uses; a name that cannot resolve keeps the listener, because the run itself refuses by name and a preview must not
  // invent a `/p/` path the gateway does not serve.
  function previewDoor(body = {}) {
    const wanted = String(body?.gatewayProfile ?? "").trim();
    if (!wanted) return jobs.panelDoor();
    try {
      const resolved = resolveGatewayProfile(wanted, { listener: jobs.panelDoor().url });
      return { profile: resolved.profile, url: resolved.base };
    } catch {
      return jobs.panelDoor();
    }
  }

  // The preview the confirm box draws: the exact request that would be sent, and the answer to "would
  // this even work", both before anything is promised. The thread name carries a random suffix, so the
  // preview shows its shape rather than a name the run will have.
  async function previewPayload(body = {}) {
    const target = body?.project ? findProject(body.project) : null;
    const cwd = body?.cwd || target?.path || getConfig().defaultCwd;
    const blocked = await spawnBlocker(cwd, target);
    const req0 = previewRequest({
      ...(body || {}),
      thread: makeThreadName(body?.prompt || ""),
      // A preview that hides the clarify hint is not a preview of what will be sent.
      clarifyInstruction: jobs.clarify?.instruction?.() || "",
    });
    return {
      transport: jobs.transportInfo(),
      request: req0,
      cwd,
      project: target?.name || null,
      blocked,
      command: `POST ${previewDoor(body).url}${req0.path}\n${JSON.stringify(req0.body, null, 1)}`,
    };
  }

  // The dry run the New-agent card asks for before it commits to anything: the same request, sent
  // nowhere. No gateway probe here on purpose — this is the shape of the request, not a promise.
  function dryRunPayload(body = {}, target = null) {
    const req0 = previewRequest({ ...body, clarifyInstruction: jobs.clarify?.instruction?.() || "" });
    return {
      dryRun: true,
      project: body.project || null,
      transport: jobs.transportInfo(),
      request: req0,
      cwd: body.cwd || target?.path || getConfig().defaultCwd,
      command: `POST ${previewDoor(body).url}${req0.path}\n${JSON.stringify(req0.body, null, 1)}`,
    };
  }

  // The rest of the card's procedure: the gateway, the tree a stale path really means, the unborn-HEAD
  // refusal, the owner path, and the one question the card must answer honestly — is this run going to
  // stay in the project's own checkout rather than a branch of its own? Returns either a refusal to
  // send, or the fields `jobs.create` wants.
  async function linkSpawn(body = {}, target = null, cwdProject = null) {
    const refused = await gatewayRefusal();
    if (refused) return { ok: false, status: 503, payload: { error: refused } };
    let cwd = body.cwd || target?.path || getConfig().defaultCwd;
    // "existing": run in a directory that is already there (a worktree you picked), so no
    // worktree is created and the agent's edits land directly in that tree.
    const existing = Boolean(body.existing);
    // A directory that is already there is still the first answer, but a missing one is no longer the end of
    // the request: the panel renames a finished run's worktree directory and its branch after the thread
    // title, so a path this card was holding can be one rename out of date while the tree stands. Resolved
    // against git's own worktree list — one match is used and named on the card, several list themselves,
    // none keeps the refusal this endpoint always gave.
    let picked = null;
    if (existing) {
      picked = await resolveExistingTarget({ target: cwd, project: cwdProject || target, projects: getProjects() });
      if (!picked.ok) return { ok: false, status: 400, payload: { error: picked.error, candidates: picked.candidates } };
      cwd = picked.path;
    }
    const blocked = await spawnBlocker(cwd, existing ? null : target, picked?.own);
    if (blocked) return { ok: false, status: 400, payload: { error: blocked, blocked } };
    // Attach to the worktree the spawn actually runs in, not to the directory that was typed: a cwd
    // inside `…/lib` is still the same worktree, and an owner path matching no row would show up as
    // unattached even though it is sitting in a tree we know.
    const ownerPath = existing ? await topLevel(cwd, picked?.own) : null;
    // A spawn that stays in the project's own checkout is not "an existing worktree": the card should
    // say so, because that is the difference between an agent working in a branch of its own and one
    // editing the tree the reader has checked out. A resolved tree can belong to a project the typed
    // directory never named (a branch is not a path).
    const home = (picked?.project ? findProject(picked.project) : null) || cwdProject || null;
    const baseCheckout = Boolean(existing && home && normPath(ownerPath || cwd) === normPath(home.path));
    const note = picked ? resolutionNote(picked) : "";
    // CASE 3, NOT REUSE: a reader's card aimed at a landed or finished tree. The reader may deliberately re-enter a
    // tree they know, so this is a WARNING that names the tree, its branch, its verdict and the attachment it
    // carries - never a silent cut, and never a fresh row inheriting an initiative it never earned.
    const landedNote = landedTreeCut({ row: rowFor(ownerPath || cwd), mainBranch: home?.mainBranch || target?.mainBranch || "main", projectPath: home?.path || null }).note;
    // A run the reader marked "may land" (the spawn card's own toggle) is told WHICH remote and which base to land
    // on, so the brief's first line names the landing step instead of leaving a placeholder to guess at. Nothing
    // else changes: the panel still never pushes.
    const land = body.landing ? { remote: target?.remote || null, baseBranch: target?.mainBranch || null } : {};
    // Which project's policy governs this run: the tree's own project when it is a project checkout, else the one the
    // card was aimed at. The worker's landing paragraph quotes it, so it has to be the same answer the guard was
    // installed with — one resolver (lib/remote-writes.js `policyForProject`) for both.
    const governs = home || target || cwdProject || null;
    return {
      ok: true,
      fields: {
        cwd,
        existing,
        ownerPath,
        ownerPending: !existing,
        baseCheckout,
        branchPolicy: policyForProject(governs, getConfig().remoteBranchPolicy),
        // …and whether that same project's per-remote switch means the push is not asked about (lib/remote-writes.js
        // `allowPushWithoutAskingFor`), so the paragraph and the guard cannot tell two stories about one tree.
        allowPushWithoutAsking: allowPushWithoutAskingFor(governs, getConfig()).enabled,
        remote: governs?.remote || target?.remote || null,
        ...land,
        // The card says which tree a stale path resolved to, not just that something ran.
        note: [note ? `SPAWN IN ${note}` : "", landedNote].filter(Boolean).join(" · ") || null,
      },
    };
  }

  // Start a worker on the assistant's behalf. Deliberately the same mechanics as the New-agent card —
  // registry for the project, gateway probe before anything is promised, `git rev-parse`/`worktree add` in
  // lib/jobs.js — but with no dry run and no model field, so the worker runs on the gateway default rather
  // than on the small model the assistant itself uses.
  async function assistantSpawnRun(spec = {}) {
    const prompt = String(spec.prompt || "").trim();
    if (!prompt) throw new Error("a spawn needs a prompt");
    // The QUEUE ROW this SPAWN answers, when its line named one, in either form: a leading task id (`SPAWN #12 ...`)
    // or the ROW token (`SPAWN ROW 12 ...`). Two values, because the two forms differ in exactly one place.
    //
    //   campaignRow  the id a cut files under (`task <id>`). A row is a task whose acceptance is a pushed branch and
    //                a pull request, so the cut below records its tree LIFTED with the row named as the reason - and
    //                this id is also the campaign key the project's turnover list and the one-campaign-one-project
    //                rule are scoped to.
    //   linkedRow    the row the line LINKS. It is the campaign row for a task id, and the ROW token's id for a
    //                line that must stay keyless: `task <id>` may already be a campaign another project files, so
    //                the row is linked and named on the card while the campaign key stays exactly as a keyless
    //                line's (queue row 891, measured on rows 880, 886 and 887).
    const campaignRow = Number(spec.taskId) > 0 ? Number(spec.taskId) : null;
    const linkedRow = Number(spec.rowId) > 0 ? Number(spec.rowId) : campaignRow;
    const refused = await gatewayRefusal();
    if (refused) throw new Error(refused);
    const target = spec.project ? findProject(spec.project) : projectForPath(spec.target);

    // ---- the cut, asked whether it is a second tree for one job ------------------------------------------
    // A SPAWN names a job, not a directory. The key is the queue ROW (the tree its work went to) or the spelled
    // PHRASE (the exact directory it names) - never words shared between two briefs. Row 828's worker was placed
    // in row 797's tree twice and row 818's landed branch once because the briefs shared admin, agent, card,
    // detail, fix and json, while `SPAWN AS <phrase>` never cut a tree. lib/spawn-reuse.js decides: a key that
    // names a usable tree is reused (`existing` true), a key that names a tree a worker cannot use is a REFUSAL
    // naming the rule, and a key that names nothing cuts a fresh tree. A `SPAWN IN` the caller wrote is never
    // overridden, and a `SPAWN FROM` names its own parent, so neither asks this question.
    let reuseNote = "";
    let reused = null;
    // The parent a `SPAWN FROM <ref> <project>` named. Read once here: the reuse question below must not answer it
    // (a tree that already carries the task has its own parent, so reusing it would silently ignore the ref the line
    // named), and the cut has to refuse a ref that resolves to nothing BEFORE a job exists - lib/jobs.js turns a failed
    // cut into a failed RUN, and a card that says "started" beside a failed run is not the refusal this line owes.
    const fromRef = String(spec.from ?? "").trim() || null;
    if (!spec.existing && fromRef && target && typeof jobs.namedStartRefOf === "function") {
      await jobs.namedStartRefOf(target.path, fromRef);
    }
    if (!spec.existing && target && !fromRef) {
      let rows = [];
      try {
        rows = typeof getRows === "function" ? getRows() || [] : [];
      } catch {
        rows = [];
      }
      const mainBranch = target.mainBranch || "main";
      const jobList = typeof jobs.list === "function" ? jobs.list() : [];
      // A PROSE ROW IS A LINK, NOT A TREE PREFERENCE (queue row 1201): the brief named it, so the cut must still make
      // the tree the line asked for (a spelled phrase, a fresh cut) and link the row at the same moment. Letting the
      // row's recorded tree re-point the cut is the "AS plus ROW cuts nothing" half of the defect: the phrase's tree
      // was never made and the line was reported dropped.
      const taskRow = spec.taskRow && Number(spec.taskRow.id) > 0 && spec.rowSource !== "prose" ? spec.taskRow : null;
      // THE FITNESS MEASUREMENT, before the recommendation is made. The row's cheap scan carries `dirty` but never
      // how far behind main a tree is, and the two questions a reuse must answer are both git's: is the working tree
      // clean, and has main left its base behind? Measured only for the trees a key can name - the row's own tree and
      // the exact directory the phrase names - so a project with forty trees pays for one or two, not all of them.
      // The measurement and the sentence are lib/spawn-reuse.js's own, so the dry run asks the same question with the
      // same code rather than a copy that could word a different obstacle.
      const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
      const fit = await measureKeyTrees({ jobs, paths: reuseKeyPaths({ phrase: spec.phrase || "", row: taskRow, rows, jobs: jobList }), mainBranch });
      const decision = reuseDecision({
        task: prompt,
        phrase: spec.phrase || "",
        row: taskRow,
        rows,
        jobs: jobList,
        project: target,
        mainBranch,
        // A key that names a STALE tree is a REFUSAL, not a silent fresh cut: the key already names this job's tree,
        // and a second tree under it is the duplication this rule stops. A dirty tree is NOT one of those any more
        // (queue row 989): the key reuses it, and the cut's own brief says to read the files before overwriting them.
        // The reason travels into the sentence, so the card says which fact refused it (a base main left behind).
        unfit: (tree) => unfitSentence(fit.get(norm(tree.path)), { tree, mainBranch }),
        // AND ITS COUNTS (queue row 1817): the decision's empty-tree rule reads `ahead` and `dirty`, and git's
        // answer is the one that cannot be stale. A tree that holds work is never cut over on a cheap read.
        measured: (treePath) => fit.get(norm(treePath)),
      });
      reuseNote = decision.note || "";
      // THE HAND-OFF'S NAME. A fresh cut is named by the phrase the line spelled, unless the decision says that
      // family is spent: when the phrase names a tree the ROW itself just left (landed, held, unfit), naming the new
      // tree with it would make one phrase resolve to two trees. The decision answers `phrase: null` there, and the
      // row's own title names the tree (lib/jobs.js makeWorktree's `treeSlug(title)` path).
      if (!decision.reuse && !decision.refusal) spec = { ...spec, phrase: decision.phrase || null };
      if (decision.reuse) {
        reused = decision.reuse;
        // The tree the key names IS the tree this spawn runs in. A copy rather than a mutation of the caller's
        // object: the assistant's journal read `SPAWN`/`SPAWN IN` off this spec before the call.
        spec = { ...spec, existing: true, target: decision.reuse.path };
      } else if (decision.refusal) {
        // Nothing is cut: the key names a tree that cannot take the worker, and the sentence names the rule that
        // refused (ROW or PHRASE) plus the obstacle and the fix. `check` is what lib/assistant.js raises a card on.
        throw Object.assign(new Error(sentenceOf(decision.refusal)), {
          code: decision.refusal.code,
          check: decision.refusal.check,
          reason: decision.refusal.reason,
          remedy: decision.refusal.remedy,
          holder: decision.refusal.holder || null,
        });
      }
    }

    if (spec.existing) {
      // `SPAWN IN` starts in a tree that already stands, so there is nothing to cut and no parent to choose. A caller
      // that named one anyway is refused rather than silently ignored: the tree's parent is the one it was cut with.
      if (fromRef) throw new Error(`SPAWN IN starts in a tree that already exists, so it cannot be cut from ${fromRef}`);
      // An agent in a directory that already exists: no tree is cut, and the card attaches to the git top level.
      // The directory named is not taken on trust any more: the panel renames a finished run's worktree directory
      // AND its branch after the thread title, so the path an assistant wrote down when it watched that worker
      // finish, or a reader typed from an older report, is one rename out of date while the tree stands. Resolve
      // it against git's own worktree list (lib/spawn-target.js) — one match is used and named on the card,
      // several are an error that lists them, none keeps the refusal this line always gave.
      const res = await resolveExistingTarget({
        target: spec.target || target?.path,
        // A path inside a project is that project's business; a branch or a bare worktree name carries no path to
        // place, so the registry is the search space.
        project: target,
        projects: getProjects(),
        thread: spec.thread || null,
      });
      if (!res.ok) throw new Error(res.error);
      const cwd = res.path;
      // The same refusal the New-agent card makes: a directory that is not a git repository, or is one
      // with no commits, cannot host a turn — the agent's first `git status` fails and the card says
      // "starting" while nothing can work. The verdict used to be measured here and thrown away, on the
      // assumption that lib/jobs.js's `create` refuses an unborn HEAD for whichever tree it is handed.
      // It does not: that guard sits inside the worktree-cutting branch (`!opts.existing`), and an
      // existing tree never goes near it. Measured, not reasoned: `git worktree list --porcelain`
      // answers in an unborn repo and lib/spawn-target.js resolves it, so a `SPAWN IN` on a repo with no
      // HEAD reached the next line and started a run. lib/assistant.js tells the reader the server
      // refuses this, so honouring it here is keeping a documented promise, not adding a refusal.
      // The resolution above already proved this directory is a tree of its own and read its HEAD and its top level
      // in that one child, so both answers are handed on (queue row 1671) rather than asked again.
      const blocked = await spawnBlocker(cwd, null, res.own);
      if (blocked) throw new Error(blocked);
      const ownerPath = await topLevel(cwd, res.own);
      // A resolved tree can name a project the line itself never did (a branch is not a path), and that project is
      // what decides whether this run stays in the project's own checkout rather than a branch of its own.
      const home = target || findProject(res.project) || null;
      // A SPAWN IN MAY STATE THE KIND, AND THE TREE'S OWN RECORD DECIDES. An existing tree's kind was settled at its
      // cut and cannot be rewritten (lib/jobs.js `rememberParent`), so a line that states another word is refused by
      // name rather than silently ignored; a tree with no record accepts the word as the line's account of it.
      const saidKind = String(spec.kind ?? "").trim().toLowerCase();
      if (saidKind) {
        const recorded = typeof jobs.treeKindFor === "function" ? jobs.treeKindFor({ tree: cwd, branch: String(spec.branch || "").trim() || null }) : null;
        const there = String(recorded?.kind || "").trim().toLowerCase();
        // THE SENTENCE IS lib/spawn-check.js's (queue row 1764), chosen by `cutRefusalFor`, so the pre-flight that
        // answers the same question before the line reads the identical words. It used to be spelled here only, and
        // the SPAWN IN's answer lived in lib/assistant.js as a near-copy - two sentences for one obstacle.
        const refusal = cutRefusalFor({ kind: treeKindRefusal({ recorded: there, stated: saidKind }) });
        if (refusal) {
          // A POLICY REFUSAL, CODED (queue row 1101). It used to be a bare Error, so the harvest journalled it
          // `spawn-failed` - a kind the command audit deliberately does not read as a refusal - and the entry was then
          // reconciled against the job store, which found the tree's FINISHED run and called the line applied. The
          // code puts it on lib/cut-refusal.js's list, so the line is refused by name, with its reason and remedy,
          // in the journal and on the entry.
          throw Object.assign(new Error(sentenceOf(refusal)), {
            code: refusal.code,
            reason: refusal.reason,
            remedy: refusal.remedy,
          });
        }
      }
      const note = resolutionNote(res);
      // AN IMPLEMENTATION RUN DOES NOT STAND IN THE REPOSITORY ROOT (queue row 1799). The resolved tree is the one this
      // run would work in and `home` is the project that owns it, so the question is the pre-flight's own
      // (lib/spawn-check.js `rootTreeRefusal`): is the tree the project's own checkout, and does this run call itself
      // an implementation? That run is landing work with no branch of its own to land, and the row would read as a tree
      // the panel cut when the tree was the reader's checkout all along. The word is the LINE's when it stated one,
      // else the tree's own record - a standing tree's kind is what the panel treats the run as.
      let resolvedKind = saidKind;
      if (!resolvedKind) {
        try {
          resolvedKind = String(jobs.treeKindFor?.({ tree: cwd, branch: String(spec.branch || "").trim() || null })?.kind || "")
            .trim()
            .toLowerCase();
        } catch {
          resolvedKind = ""; // a book that cannot answer states no kind, and the check below never guesses one
        }
      }
      const rootTree = rootTreeRefusal({
        tree: ownerPath || cwd,
        project: (home || target)?.name || "",
        projectPath: (home || target)?.path || "",
        kind: resolvedKind,
        branch: String(spec.branch || "").trim() || null,
      });
      if (rootTree) {
        throw Object.assign(new Error(sentenceOf(rootTree)), { code: rootTree.code, reason: rootTree.reason, remedy: rootTree.remedy });
      }
      // CASE 3, NOT REUSE (queue row 323): a LANDED or FINISHED tree cannot take an unrelated new row. A line that
      // carries a row is refused here, before a run exists, because that is the defect row 313 hit - a new row cut
      // into an old landed tree started against a stale base and took the old tree's initiative attachment. A line
      // with no row is warned on the card, because a person may deliberately re-enter a tree they know. Either way
      // the message names the tree, its branch and its verdict.
      const rows = rowsNow();
      const scanned = rows.find((r) => r && normPath(r.path) === normPath(cwd)) || null;
      const mainBranch = home?.mainBranch || target?.mainBranch || "main";
      // THE SCANNED ROW IS NOT THE WHOLE ANSWER (queue row 952). A row that reads NO COMMITS with no dirt can sit
      // over a tree holding seven modified files, and the cut would refuse the very resume the work needs. So a
      // finished-reading row is measured with git first - the same `treeFitness` read `jobs.create` makes a moment
      // later - and that answer decides the split: dirty and uncommitted resumes, clean and uncommitted refuses.
      let measured = null;
      if (scanned && landedTreeOf(scanned)) {
        try {
          measured = await jobs.treeFitness(cwd, { mainBranch });
        } catch {
          measured = null; // a git that will not answer falls back to the scanned row, never to a guess
        }
      }
      const landed = landedTreeCut({ row: scanned, measured, taskId: linkedRow, mainBranch, projectPath: (home || target)?.path || null });
      if (landed.refusal) throw new Error(sentenceOf(landed.refusal));
      // CASE 2, STAGE PING-PONG: the reviewer's tree of a coder/reviewer pair. The two trees are ONE lineage and the
      // round is anchored at the SHA the review branch was cut from, so neither tree is treated as the other's
      // duplicate; the reviewer's brief says how to cut the round branch and what to anchor it on.
      const pair = stagePairFor({ row: scanned, rows });
      // A RECOVERY's note is the WORKER's paragraph, not a card line: lib/jobs.js writes it into the brief and puts
      // its own one-line reason on the card (queue row 899), so adding it here would say the same thing twice.
      const policyNotes = [landed.recovery ? "" : landed.note, pair?.pair ? stagePairNote(pair) : ""].filter(Boolean);
      // Who asked for this run: the assistant's own SPAWN grammar by default, or whatever the caller names (the row's
      // ⟳ starts one to double-check its own reconciliation, and the card must say so rather than "started by the
      // assistant"). The `where` and any rename detail are the panel's to add, never the caller's.
      const origin = spec.origin && typeof spec.origin === "object" ? spec.origin : { kind: "assistant-spawn" };
      return jobs.create({
        prompt,
        cwd,
        existing: true,
        ownerPath,
        ownerPending: false,
        baseCheckout: Boolean(home && normPath(ownerPath) === normPath(home.path)),
        // THE RUN'S BUDGET (queue row 915), resolved by lib/assistant.js `startSpawn` from the SPAWN line's BUDGET
        // token or the queue row's own number. Absent for a run that states none, so lib/jobs.js applies the panel
        // default exactly as it did before. It is passed for the two jobs.create branches alike: a SPAWN IN run is
        // just as able to outlive 1800 s as a fresh cut.
        ...(Number(spec.budget) > 0 ? { budget: Number(spec.budget) } : {}),
        // The project's base name, so the cut's own fitness measurement (clean tree, base not left far behind by main)
        // reads the branch this project calls its base rather than a hardcoded word.
        mainBranch,
        // The policy in force for the project this tree belongs to, so the worker's landing paragraph says what a
        // push from it would actually do (a repo that lands by PR vs one whose branches merge into their parent).
        branchPolicy: policyForProject(home, getConfig().remoteBranchPolicy),
        allowPushWithoutAsking: allowPushWithoutAskingFor(home, getConfig()).enabled,
        remote: home?.remote || null,
        // The landing the STAGE's artifact earns, when the caller is the pipeline driver: `local` makes lib/jobs.js
        // render the paragraph that says commit on the branch and report — never push, never open a PR. Absent for
        // every ordinary spawn, whose paragraph the parent branch decides exactly as before.
        ...(spec.remoteWrite ? { remoteWrite: spec.remoteWrite } : {}),
        // …and the branch it names, when the caller knows it: a stage start carries the branch from the row's own
        // record, and an existing tree is not cut here, so the job has none of its own at this instant.
        ...(spec.branch ? { branch: spec.branch } : {}),
        // THE ROW THIS RESUME ANSWERS (queue row 1053). A SPAWN IN's job carried no `queueRow`, so the job store could
        // not answer which row a run in a standing tree was cut for - the field's own contract (lib/jobs/job-record.js
        // `queueRow`). The row is linked by `linkSpawnTask` either way; this is the same fact on the run's own record,
        // which the row's live-run check and a later reader read first.
        queueRow: Number(linkedRow) > 0 ? Number(linkedRow) : null,
        // The assistant's TODO lines for this card become the tree's list, in order, BEFORE the worker is handed it —
        // the same seeding lib/jobs.js does for a brief of its own, and the reason the ids the worker reads are the
        // ids of its own items.
        todoSeed: Array.isArray(spec.todos) ? spec.todos : [],
        // Whose run this is (the assistant's SPAWN), so the store can answer which assistant owns this thread.
        assistantId: spec.assistantId || null,
        // A run marked EPHEMERAL on its SPAWN line leaves no session at the gateway when it settles (lib/jobs.js
        // `retireEphemeralSession`). Carried here, at the cut, because that is the one moment the flag is read and
        // the run's own record is where the settle looks for it.
        ephemeral: spec.ephemeral === true,
        // The files this worker was handed: the block the harvest verified (lib/attachments.js) rides in
        // the run's input beside the brief, and whatever it had to refuse is said on the card. Both are
        // empty for a SPAWN whose turn carried no attachment, so that run's request is unchanged.
        attachmentBlock: spec.attachmentBlock || "",
        notes: [...(Array.isArray(spec.attachmentNotes) ? spec.attachmentNotes : []), ...policyNotes],
        // The reviewer's round rule travels in the brief beside the TODO list, so the worker is told how to cut its
        // per-round branch from the coder's branch and what SHA to anchor it on (lib/reuse-policy.js).
        ...(pair?.pair ? { policyBrief: stageReviewBrief(pair) } : {}),
        // The card says which tree a stale name resolved to, not just that something ran - and, when the cut
        // chose this tree because it already carries the task, that it was reused rather than freshly cut.
        note: [reuseNote, note ? `SPAWN IN ${note}` : ""].filter(Boolean).join(" · ") || null,
        origin: {
          ...origin,
          where: "existing",
          // The assistant turn that WROTE the SPAWN line, when the caller knows it: a digest row points back at it,
          // and the read tool answers that turn rather than the newest one on the thread.
          ...(spec.turn?.id ? { turnId: String(spec.turn.id), turnThread: spec.turn.thread ? String(spec.turn.thread) : null } : {}),
          ...(res.resolved ? { resolvedFrom: res.asked, resolvedPath: res.path, resolvedHow: res.how } : {}),
          ...(reused ? { reused: { path: reused.path, branch: reused.branch, rule: reused.rule } } : {}),
          // The case the cut recognised, for the row and the card: a stage pair records its lineage and anchor, so a
          // later reader can tell a review round from a reused tree without asking git.
          ...(pair?.pair ? { stagePair: { case: "stage", with: pair.coder.path, lineage: pair.lineage, round: pair.round, anchor: pair.anchor } } : {}),
        },
      });
    }
    if (!target) throw new Error(`unknown project: ${spec.target || spec.project || "(none)"}`);
    // RULE 5: ONE CAMPAIGN, ONE PROJECT. The key this cut would file under names one campaign, and a campaign lives in
    // one project. Every lookup below is scoped to `target`, so without this check the second project simply accepts
    // the key, cuts its own container and its own child, and one piece of work becomes two campaigns in two repos. The
    // registry is read BEFORE the first job or tree exists, and the refusal names the campaign and the project that
    // already owns it, because that project is where the work belongs.
    //
    // THE ROW KEY CARRIES ITS ASSISTANT (`turnoverRowKey`): `task assistant-2#12` is #12 in that assistant's queue, and
    // it is a different campaign from `task assistant-3#12` - which is what stops the two cuts sharing one container.
    const campaignKey = campaignRow
      ? turnoverRowKey(campaignRow, spec.assistantId)
      : spec.turnoverKey
        ? String(spec.turnoverKey).trim()
        : spec.initiativeId
          ? `initiative ${String(spec.initiativeId).trim()}`
          : "";
    const owner = campaignKey ? turnoverKeyOwner({ projects: getProjects(), project: target, key: campaignKey }) : null;
    if (owner) {
      throw new Error(
        `refused: the campaign \`${campaignKey}\` is already filed on project ${owner.project} (${owner.branch}) - one ` +
          `campaign belongs to one project, so nothing was cut in ${target.name}. Start the work in ${owner.project}, or ` +
          `give this one its own key`,
      );
    }
    // THE CUT'S OWN PLAN, ASKED BEFORE A JOB EXISTS (queue row 1053). `planCut` was asked by the dry run (queue row
    // 1051) and again inside makeWorktree, so a line the kind rule refuses answered ok at the pre-flight and then left
    // a FAILED job record behind although no tree was ever cut - a refusal that "leaves no tree and no job" it was
    // not. The order here is the dry run's own: after the reuse decision (a reused tree is not cut at all) and after
    // the campaign rule, before the job. The predicate is the cut's own `jobs.cutPlanFor`, so the three answers (dry
    // run, this refusal, makeWorktree) cannot drift apart.
    if (typeof jobs.cutPlanFor === "function") {
      const plan = await jobs.cutPlanFor({
        repoDir: target.path,
        project: target.name,
        from: fromRef || null,
        turnoverKey: campaignKey,
        mainBranch: target.mainBranch || "main",
        kind: spec.kind,
        brief: prompt,
      });
      if (plan && plan.ok === false) {
        throw Object.assign(new Error(plan.refusal.message), {
          code: plan.refusal.code,
          reason: plan.refusal.message,
          remedy: plan.refusal.remedy,
        });
      }
    }
    const blocked = await spawnBlocker(target.path, target);
    if (blocked) throw new Error(blocked);
    return jobs.create({
      prompt,
      cwd: target.path,
      project: target.name,
      existing: false,
      mainBranch: target.mainBranch || "main",
      // The tree's name is the ROW's own title, folded to whole words (lib/tree-slug.js), and never the brief's first
      // sentence: a brief can open with a negation, and a name that inverts it is how good work gets reverted (job
      // 91b460ea). A PHRASE the SPAWN wrote (`AS <phrase>`), or the row's own title folded to one, outranks it at
      // the cut. A cut with no row and no phrase is named `agent-<tag>`, which says nothing rather than the opposite.
      title: rowTitle(spec.taskRow || null),
      // The phrase, when this spec carries one (row 796): lib/jobs.js names the directory `<phrase>-<tag>` and the
      // branch `wtgui/<phrase>-<tag>`, and a cut FROM a turnover branch inherits that branch's phrase when this is
      // empty. Absent is `null`, never an invented word.
      phrase: spec.phrase || null,
      // The parent this cut starts from, when the SPAWN named one (`SPAWN FROM <ref> <project>`). lib/jobs.js resolves
      // it in the project's repo for the record and refuses one that is not a ref there; this is the name, not a sha.
      ...(fromRef ? { from: fromRef } : {}),
      // The KEY this cut files under, for a project whose turnover policy is one-per-feature: the queue row a SPAWN
      // carries is `task <assistant>#<id>` (or the bare `task <id>` when the cut knows no assistant), and an
      // initiative named on the line is `initiative <id>`. lib/jobs.js hands it to the project's turnover lookup, so a
      // second cut for one feature starts from the branch the first one created - and two assistants' row 12 are two
      // features with two containers, not one.
      ...(campaignRow
        ? { turnoverKey: turnoverRowKey(campaignRow, spec.assistantId) }
        : spec.turnoverKey
          ? { turnoverKey: String(spec.turnoverKey).trim() }
          : spec.initiativeId
            ? { turnoverKey: `initiative ${String(spec.initiativeId).trim()}` }
            : {}),
      // THE ROW this cut would park if the project's turnover policy asks first. The ask is not a failure: lib/jobs.js
      // hands the record back as `asked` with this number on it, and the assistant parks THAT row on the permission card
      // so the answer resumes the same row (lib/turnover-ask.js). Without it the question would name no row to hold.
      ...(linkedRow ? { queueRow: linkedRow } : {}),
      // A `ROW <id>` cut links its row but files under NO campaign key, and the permission card's answer restarts the
      // SAME shape of line: without this flag the resume would read `task <id>`, which is the campaign key the whole
      // token exists to leave alone.
      ...(linkedRow && !campaignRow ? { rowOnly: true } : {}),
      // THE ANSWER'S OWN BRANCH, when a card has already decided it (lib/turnover-ask.js `allowTurnoverAsk`). The
      // reader allowed this feature's turnover branch and the container was cut for it; the restarted cut must STAND
      // ON THAT BRANCH rather than put the same question a second time. lib/jobs.js reads a NAMED container as the
      // answer and does not consult the project's policy at all, so one allowance is one card and one cut - never a
      // second record, a second tree and no worker on either.
      ...(String(spec.turnoverBranch || "").trim() ? { turnoverBranch: String(spec.turnoverBranch).trim() } : {}),
      // The card says so when this tree was cut only because the tree that already carries the task was held by a
      // live run: a second tree for one job is a fact the reader has to see, not a silent default. A row's fresh cut
      // also says what it does NOT inherit: a new row gets a tree of its own, never an older tree's attachment.
      note:
        [reuseNote, linkedRow ? `row #${linkedRow} cuts a FRESH tree from the project's base at current HEAD - it inherits no worktree attachment from an earlier tree` : ""]
          .filter(Boolean)
          .join(" · ") || null,
      // A tree cut here is cut FROM the project checkout's own branch, and this is the policy its guard will carry.
      branchPolicy: policyForProject(target, getConfig().remoteBranchPolicy),
      allowPushWithoutAsking: allowPushWithoutAskingFor(target, getConfig()).enabled,
      remote: target.remote || null,
      // THE RUN'S BUDGET (queue row 915), as the SPAWN IN branch carries it: the line's BUDGET token or the row's own
      // number, and nothing at all for a run that states none.
      ...(Number(spec.budget) > 0 ? { budget: Number(spec.budget) } : {}),
      // The same stage landing the `SPAWN IN` branch carries. A cut is never a pipeline stage's tree (the driver cuts
      // its own), but a spec that named it must not be silently dropped: the paragraph and the caller agree.
      ...(spec.remoteWrite ? { remoteWrite: spec.remoteWrite } : {}),
      // A SPAWN that NAMES A QUEUE ROW cuts a tree that is meant to land: the row's acceptance is a pushed branch and
      // a pull request. `landing: true` is the mechanism that already existed - lib/jobs.js writes the record as
      // `kind: research` with `lifted: true` (so the worker's push meets the ordinary controls, not the research
      // refusal) and `preLiftedBy: "row <id>"` (so a later reader can tell this panel pre-lift from a person's lift).
      // A SPAWN with NO row changes nothing: research, local only, lifted only by a person.
      ...(linkedRow ? { landing: true, preLiftedBy: `row ${linkedRow}` } : {}),
      // WHAT THE ROW SAID ITS TREE IS. `kind` is read off the queue row in lib/assistant.js `startSpawn` (the row is
      // the one place its own intent is written down) or stated by the caller on the spec; lib/branch-kind.js
      // `planCut` decides whether that word is one a cut can answer, and the record it writes says WHICH half of the
      // kind was stated. No default is invented here: a row that says nothing leaves this absent, the cut records
      // `statedKind: null`, and the existing derivation names the inferred kind.
      ...(String(spec.kind ?? "").trim() ? { kind: String(spec.kind).trim() } : {}),
      // THIS CUT ANSWERS THE KIND QUESTION even when it is pinned to a named ref: `SPAWN FROM <ref>` is a person's cut
      // with a chosen parent, not a pipeline's frozen commit. A SPAWN cut that never asked is the tree whose Kind
      // column read "-" and whose push nothing gated (measured: three live trees, `kind` absent from the book).
      kindCut: true,
      // WHO ASKED FOR THE CUT, on the record where the panel and a later reader can find it: the assistant's own SPAWN
      // grammar, the row it carried out, and the assistant whose turn wrote the line.
      cutBy: `the assistant's SPAWN${linkedRow ? ` (row ${linkedRow})` : ""}${spec.assistantId ? ` for ${spec.assistantId}` : ""}`,
      // The assistant's TODO lines for this card become the NEW tree's list, in order, before the worker is handed it.
      todoSeed: Array.isArray(spec.todos) ? spec.todos : [],
      // Whose run this is: the assistant whose SPAWN cut the tree. The tree itself becomes that assistant's at the
      // same moment (lib/assistant.js `claimTreeFor`).
      assistantId: spec.assistantId || null,
      // The EPHEMERAL marker from the SPAWN line (queue row 783): the run's session is deleted when it settles.
      ephemeral: spec.ephemeral === true,
      // The reader's files that SPAWN carried (see the SPAWN IN branch above): named in the run's input, refused
      // ones named on the card. Empty for a turn with no attachment.
      attachmentBlock: spec.attachmentBlock || "",
      notes: Array.isArray(spec.attachmentNotes) ? spec.attachmentNotes : [],
      // The worktree appears a moment later; adoptFromJob files the card under its own row when it does.
      ownerPending: true,
      origin: {
        kind: "assistant-spawn",
        project: target.name,
        // The parent ref the line asked for, when it named one. The job's own `parent`/`parentSha` are the RESOLVED
        // answer (lib/jobs.js writes them from the cut record); this is what was asked for.
        ...(fromRef ? { fromRef } : {}),
        // The sending turn, as above: the assistant turn that wrote the SPAWN line this run answers.
        ...(spec.turn?.id ? { turnId: String(spec.turn.id), turnThread: spec.turn.thread ? String(spec.turn.thread) : null } : {}),
        // A tree carries this task already and a live run holds it: the cut was refused before this point, so the
        // record has no `reuseBlocked` field to write. The refusal is the card's record.
      },
    });
  }

  return { assistantSpawnRun, dryRunPayload, gatewayRefusal, linkSpawn, previewPayload, projectForPath, targetForSpawn };
}
