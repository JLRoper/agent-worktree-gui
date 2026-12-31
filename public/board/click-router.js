// board/click-router.js - the board's delegated click router: the one document click listener that reads a press
// against the page's own controls, branch by branch, in the order it has always run.
//
// WHY THIS FILE EXISTS. The router was the largest single statement left in public/app.js: 1,676 lines, measured at
// public/app.js:5727-7402 and the same span on the base it lands on (734f7d4b, version 3.43.152), where it was first
// read on 0ab184bd (3.43.150). It is step 2.1 of the route in
// docs/reports/appjs-5k-route-2026-12-24.html, which prices the loader seam at five steps and the file at about 7,174.
// The route measured this band at 6,170-7,845. Phase 1's fifteen cuts removed about 2,700 lines above it, so the band
// is located here by its own banners rather than by the route's numbers, and it is the same 1,676-line span: one
// statement from its `document.addEventListener("click", async (e) => {` to its closing `});`.
//
// IT IS A SEAM REFACTOR, NOT A MOVE, and that is the difference that matters in this file. Phase 1's cuts were moves: a
// contiguous block left app.js byte for byte, and the proof was a hash. This one cannot be a move, because the
// statement's own registration cannot leave. It is a load-time statement, it keeps its position among the page's
// eleven document click listeners, and that order is what decides which listener wins a stopPropagation. So the
// registration stayed in app.js and the body came here, which is the one text change this step is allowed to make.
//
// WHAT IS HERE, EXACTLY. async function onBoardClick(e), whose 1,674 body lines are the base arrow's body byte for
// byte, in the base's order. Two lines differ, and they are the two that had to:
//
//   the base's  document.addEventListener("click", async (e) => {   reads here  async function onBoardClick(e) {
//   the base's  });                                                  reads here  }
//
// Every branch, selector, comment, blank line and local name inside the body is the base's text: nothing renamed,
// nothing reordered, nothing reflowed, nothing tidied. The 23 em dashes in the moved comments are the base's own
// characters and are left exactly as they were.
//
// WHAT IS NOT HERE. The registration, which is app.js's line at the position it always ran. And the three names the
// body reads that belong to the pointer gesture beside it rather than to a click: codePress, its two pointerdown
// listeners and codeBoxHit(e) all stay in app.js, and the body still calls codeBoxHit(e) at press time.
//
// LOAD ORDER AND CALL TIME. public/index.html loads this file immediately before /app.js, the slot console-pins.js
// takes, because app.js's registration line reads onBoardClick while it runs. Nothing here runs at load: the one
// declaration only declares. Every other name the body reads, state among them, is read inside the body when a press
// happens, from a classic script the shell has already loaded, so each is the same page-wide binding it was before.
//
// THE ONE THING TO KEEP TRUE. The if-chain's order is the behaviour: the branches are read top to bottom and the ones
// that answer a press return where they stand, so a branch moved above another is a press doing a different thing.
// Never split this into a table of selectors, and never install the listeners from here.
async function onBoardClick(e) {
  // A click is the reader taking over: stop chasing the box a spawn wanted focused. Clicking inside
  // that agent's own card keeps the target, so reading its output does not undo it.
  if (state.pendingFocus && !e.target.closest(`.job[data-thread="${CSS.escape(state.pendingFocus.thread)}"]`)) {
    state.pendingFocus = null;
  }
  // The held reply's editor, its own three controls first, so a press inside the editor is never read as a fold, a
  // send or a click away from itself: clicking the held text opens it, Save writes the edit back to that one entry,
  // Cancel leaves that entry exactly as it was. None of the three sends anything.
  const editSave = e.target.closest?.("[data-edit-save]");
  if (editSave) {
    e.preventDefault();
    e.stopPropagation();
    saveQueuedEdit(editSave.dataset.editThread, Number(editSave.dataset.editSave) || 0);
    return;
  }
  const editCancel = e.target.closest?.("[data-edit-cancel]");
  if (editCancel) {
    e.preventDefault();
    e.stopPropagation();
    cancelQueuedEdit(editCancel.dataset.editThread, Number(editCancel.dataset.editCancel) || 0);
    return;
  }
  // The held reply's text is the handle. A click on a link inside it still opens the link.
  const editOpen = e.target.closest?.("[data-edit-queued-open]");
  if (editOpen && !e.target.closest("a[data-open-url]")) {
    e.preventDefault();
    e.stopPropagation();
    openQueuedEdit(editOpen.dataset.editThread, Number(editOpen.dataset.editQueuedOpen) || 0);
    return;
  }
  // Clicking away from an open editor means REVERT, every time — the same one thing Escape means. Asked here, before
  // any branch below can return, so a click on the card head, on another held reply or on empty page all mean it too.
  revertEditOnClickAway(e.target);
  // The context readout right of the model: one click moves the session's ceiling to the next size.
  const ctxPick = e.target.closest?.("[data-context-pick]");
  if (ctxPick) {
    e.preventDefault();
    e.stopPropagation();
    void cycleContext(ctxPick.dataset.contextPick);
    return;
  }
  // Files this agent produced: the button opens the list, a row opens that file in an editor, and
  // the copy button takes the full path. Clicking anywhere else closes the list.
  const artBtn = e.target.closest("[data-artifacts]");
  const insidePop = e.target.closest("[data-artifacts-pop]");
  if (!artBtn && !insidePop) closeArtifactPops();
  if (artBtn) {
    e.preventDefault();
    e.stopPropagation();
    const thread = artBtn.dataset.artifacts;
    const kind = artBtn.dataset.artifactsKind === "url" ? "url" : "file";
    const pop = document.querySelector(
      `[data-artifacts-pop="${CSS.escape(thread)}"][data-artifacts-kind="${kind}"]`,
    );
    if (pop) {
      const wasHidden = pop.hidden;
      closeArtifactPops();
      pop.hidden = !wasHidden;
      if (!pop.hidden) {
        // Fixed positioning in viewport space: the head is sticky-ish and the list must not be
        // clipped by the card, so it hangs off the button itself. The position is remembered so a
        // repaint can put the list back where the reader left it.
        const r = artBtn.getBoundingClientRect();
        const left = Math.max(8, Math.min(window.innerWidth - 420, r.left));
        const top = r.bottom + 6;
        pop.style.left = `${left}px`;
        pop.style.top = `${top}px`;
        state.openArtifacts.set(thread, { left, top, kind });
        // Opening IS seeing, for THIS conversation only: the session mark moves, the board's watermark and every
        // wave's glow stay exactly where they were.
        void window.wtDeliverScopes?.markScopeSeenText?.(`session:${thread}`);
        // AND THE POPUP PAINTS THE STORE, not the page's last read. This list is built with the card and redrawn only
        // when the store's list changes, so a delivery recorded while this tab was in the background is missing from
        // it; the header popover re-reads when IT opens, and this is the same door for a card (measured on the live
        // panel 2026-12-15: opening this popup issued no GET /api/deliverables at all).
        void deliverRefresh();
      }
    }
    return;
  }
  // The row's own ⟳ re-reads this one worktree (git facts, TODO reconcile, description, journal) and may offer the
  // double-check agent as one card under the row.
  const childTree = e.target.closest("[data-child-tree]");
  if (childTree) {
    e.preventDefault();
    void cutChildTree(childTree);
    return;
  }
  // Fold a parent's children out of sight, or back into it. A picture, not a write: no request leaves the page, no row
  // is rebuilt, and the children are only hidden where they stand — an open console, a half-typed reply and a scroll
  // position are all still there when the fold opens again.
  const foldTree = e.target.closest("[data-fold-tree]");
  if (foldTree) {
    e.preventDefault();
    e.stopPropagation();
    toggleChildFold(foldTree.dataset.foldTree);
    return;
  }
  const refreshTree = e.target.closest("[data-refresh-tree]");
  if (refreshTree) {
    e.preventDefault();
    e.stopPropagation();
    void refreshTreeRow(refreshTree);
    return;
  }
  const refreshOfferYes = e.target.closest("[data-refresh-offer-yes]");
  if (refreshOfferYes) {
    e.preventDefault();
    e.stopPropagation();
    void startRefreshAgentFromCard(refreshOfferYes);
    return;
  }
  const refreshOfferNo = e.target.closest("[data-refresh-offer-no]");
  if (refreshOfferNo) {
    e.preventDefault();
    e.stopPropagation();
    clearRefreshOffer(refreshOfferNo.dataset.refreshOfferNo);
    return;
  }
  const delTree = e.target.closest("[data-del-tree]");
  if (delTree) {
    e.preventDefault();
    e.stopPropagation();
    const key = delTree.dataset.delTree;
    // Merged and clean: nothing here that main does not already have, so no question. A locked row never gets here
    // (deletableWithoutAsking says no) — it goes to showWorktreeConfirm, which shows the refusal instead.
    if (deletableWithoutAsking(key)) void confirmDeleteWorktree(key);
    else showWorktreeConfirm(key);
    return;
  }
  // The reader's lock: one press per scope, and the row repaints from the snapshot the server broadcasts. The button
  // is answered on the release for the same reason the delete is — the board re-ranks rows under the cursor.
  const lockBtn = e.target.closest("[data-lock-scope]");
  if (lockBtn) {
    e.preventDefault();
    e.stopPropagation();
    void toggleWorktreeLock(lockBtn.dataset.lockScope === "branch" ? "branch" : "tree", lockBtn.dataset.lockTree);
    return;
  }
  const renameTree = e.target.closest("[data-rename-tree]");
  if (renameTree) {
    e.preventDefault();
    e.stopPropagation();
    void renameWorktreePrompt(renameTree);
    return;
  }
  // The row's kind mark: R on a research tree opens the inline lift confirm under THIS row (the board's table and the
  // assistant's Worktrees tab both draw it, so the press names the row it came from). T is a statement and has no
  // handler; a lifted R stops being a button at all.
  const kindLift = e.target.closest("[data-kind-lift]");
  if (kindLift) {
    e.preventDefault();
    e.stopPropagation();
    showKindConfirm(kindLift.dataset.kindLift, kindLift);
    return;
  }
  const kindLiftYes = e.target.closest("[data-kind-lift-yes]");
  if (kindLiftYes) {
    e.preventDefault();
    e.stopPropagation();
    void confirmKindLift(kindLiftYes.dataset.kindLiftYes, kindLiftYes);
    return;
  }
  const kindLiftNo = e.target.closest("[data-kind-lift-no]");
  if (kindLiftNo) {
    e.preventDefault();
    e.stopPropagation();
    closeKindConfirm(kindLiftNo.dataset.kindLiftNo, { focusTrigger: true });
    return;
  }
  const delTreeYes = e.target.closest("[data-del-tree-yes]");
  if (delTreeYes) {
    e.preventDefault();
    e.stopPropagation();
    answerRowConfirm("yes", delTreeYes.dataset.delTreeYes);
    return;
  }
  const delTreeNo = e.target.closest("[data-del-tree-no]");
  if (delTreeNo) {
    e.preventDefault();
    e.stopPropagation();
    answerRowConfirm("no", delTreeNo.dataset.delTreeNo);
    return;
  }
  // The x on a DELIVERED row asks about the LIST, not the disk: "remove ... from this list? The file stays on disk",
  // and the yes forgets the row through the store. The old rows keep their own confirm below ("delete this file on
  // disk"), because an artifact is a file this panel wrote and a delivery is a hand-back the reader owns.
  const forgetBtn = e.target.closest("[data-deliver-forget]");
  if (forgetBtn) {
    e.preventDefault();
    e.stopPropagation();
    const seq = Number(forgetBtn.dataset.deliverForget);
    const pop = forgetBtn.closest("[data-artifacts-pop]");
    const row = forgetBtn.closest(".ap-row");
    const entry = deliverEntryBySeq(seq);
    const name = entry ? entry.title || baseNameOf(entry.target) : `deliverable ${seq}`;
    if (row) {
      row.innerHTML = `<span class="ap-confirm mono" title="${esc(entry ? entry.target : "")}">Remove ${esc(name)} from this list? The file stays on disk.</span>
        <button type="button" class="ap-del-no" data-del-no="${esc(seq)}" data-pop="${esc(pop?.dataset.artifactsPop || "")}">cancel</button>
        <button type="button" class="ap-del-yes" data-deliver-forget-yes="${esc(seq)}" data-pop="${esc(pop?.dataset.artifactsPop || "")}">yes, remove</button>`;
    }
    return;
  }
  const forgetYes = e.target.closest("[data-deliver-forget-yes]");
  if (forgetYes) {
    e.preventDefault();
    e.stopPropagation();
    void forgetDeliverable(forgetYes.dataset.pop, Number(forgetYes.dataset.deliverForgetYes));
    return;
  }
  const delBtn = e.target.closest("[data-del-artifact]");
  if (delBtn) {
    e.preventDefault();
    e.stopPropagation();
    const key = delBtn.dataset.delArtifact;
    const pop = delBtn.closest("[data-artifacts-pop]");
    const row = delBtn.closest(".ap-row");
    const isUrl = /^https?:\/\//i.test(key);
    if (row) {
      row.innerHTML = `<span class="ap-confirm mono" title="${esc(key)}">Delete ${esc(isUrl ? "this URL from the list" : baseNameOf(key))}?</span>
        <button type="button" class="ap-del-no" data-del-no="${esc(key)}" data-pop="${esc(pop?.dataset.artifactsPop || "")}">cancel</button>
        <button type="button" class="ap-del-yes" data-del-yes="${esc(key)}" data-pop="${esc(pop?.dataset.artifactsPop || "")}">yes, delete</button>`;
    }
    return;
  }
  const delYes = e.target.closest("[data-del-yes]");
  if (delYes) {
    e.preventDefault();
    e.stopPropagation();
    void deleteArtifact(delYes.dataset.pop, delYes.dataset.delYes);
    return;
  }
  const delNo = e.target.closest("[data-del-no]");
  if (delNo) {
    e.preventDefault();
    e.stopPropagation();
    renderArtifactsPop(delNo.dataset.pop);
    return;
  }
  const openDeliveredLinkBtn = e.target.closest("[data-open-deliverable-link]");
  if (openDeliveredLinkBtn) {
    e.preventDefault();
    e.stopPropagation();
    openDeliveredLink(openDeliveredLinkBtn.dataset.openDeliverableLink);
    return;
  }
  const openDeliveredFileBtn = e.target.closest("[data-open-deliverable]");
  if (openDeliveredFileBtn) {
    e.preventDefault();
    e.stopPropagation();
    void openDeliveredFile(openDeliveredFileBtn.dataset.openDeliverable);
    return;
  }
  const openUrlBtn = e.target.closest("[data-open-url]");
  if (openUrlBtn) {
    e.preventDefault();
    e.stopPropagation();
    void openArtifactUrl(openUrlBtn.dataset.openUrl);
    return;
  }
  // A clarify card's FILE link: the panel's own opener (POST /api/open-file -> lib/open-url.js's ladder), which is
  // what knows the reader's registered browser. `#` in the href is prevented here - there is no page to go to.
  const openFileBtn = e.target.closest("[data-open-file]");
  if (openFileBtn) {
    e.preventDefault();
    e.stopPropagation();
    void openQuestionFile(openFileBtn.dataset.openFile, openFileBtn.dataset.openFileBase || "");
    return;
  }
  const openBtn = e.target.closest("[data-open-path]");
  if (openBtn) {
    e.preventDefault();
    e.stopPropagation();
    void openArtifact(openBtn.dataset.openPath);
    return;
  }
  const copyBtn = e.target.closest("[data-copy-path]");
  if (copyBtn) {
    e.preventDefault();
    e.stopPropagation();
    void copyText(copyBtn.dataset.copyPath).then((ok) => {
      copyBtn.textContent = ok ? "copied" : "failed";
      copyBtn.classList.toggle("is-copied", ok);
      setTimeout(() => {
        copyBtn.textContent = "copy";
        copyBtn.classList.remove("is-copied");
      }, 1200);
    });
    return;
  }
  const apBtn = e.target.closest("[data-approval-choice]");
  if (apBtn) {
    e.preventDefault();
    e.stopPropagation();
    void answerApproval(apBtn.dataset.approvalId, apBtn.dataset.approvalChoice, apBtn);
    return;
  }
  const plus = e.target.closest(".btn-plus");
  if (plus) {
    e.stopPropagation();
    e.preventDefault();
    focusSpawn(plus.dataset.spawnProject);
    return;
  }
  const rrecent = e.target.closest("[data-root-recent]");
  if (rrecent) {
    e.stopPropagation();
    e.preventDefault();
    toggleRootRecent(rrecent.dataset.rootRecent);
    return;
  }
  const rcollapse = e.target.closest("[data-root-collapse]");
  if (rcollapse) {
    e.stopPropagation();
    e.preventDefault();
    toggleAllInRoot(rcollapse.dataset.rootCollapse);
    return;
  }
  const rclone = e.target.closest("[data-root-clone]");
  if (rclone) {
    e.stopPropagation();
    e.preventDefault();
    const root = rclone.dataset.rootClone;
    const form = document.querySelector(`[data-clone-form="${CSS.escape(root)}"]`);
    showCloneForm(root, form ? form.hidden : true); // the "+" toggles the row
    return;
  }
  const rgo = e.target.closest("[data-clone-go]");
  if (rgo) {
    e.stopPropagation();
    e.preventDefault();
    void cloneIntoRoot(rgo.dataset.cloneGo);
    return;
  }
  const rnew = e.target.closest("[data-project-new]");
  if (rnew) {
    e.stopPropagation();
    e.preventDefault();
    void newProjectInRoot(rnew);
    return;
  }
  // The host chip and its Discover strip. The chip sits inside the project header, whose click toggles the section,
  // so every one of these stops propagation — pressing "host: sefl-bitbucket" must not also collapse the project.
  const rhost = e.target.closest("[data-host-project]");
  if (rhost) {
    e.stopPropagation();
    e.preventDefault();
    void proposeHostMapping(rhost.dataset.hostProject);
    return;
  }
  const rhsave = e.target.closest("[data-host-save]");
  if (rhsave) {
    e.stopPropagation();
    e.preventDefault();
    void saveHostMapping(rhsave.dataset.hostSave);
    return;
  }
  const rhcancel = e.target.closest("[data-host-cancel]");
  if (rhcancel) {
    e.stopPropagation();
    e.preventDefault();
    state.hostPanel = null;
    closeBar(rhcancel.dataset.hostCancel, "host");
    repaintHostPanel(rhcancel.dataset.hostCancel);
    return;
  }
  // The rules chip, and the editor in the bar it opens. The chip sits in the same header line as the host chip, so it
  // stops propagation for the same reason: pressing "rules: 3" must not also collapse the project. The editor's four
  // gestures are one line each here and one save each in board-scaffold.js (`saveProjectRules`).
  const rrules = e.target.closest("[data-rules-project]");
  if (rrules) {
    e.stopPropagation();
    e.preventDefault();
    void toggleRulesBar(rrules.dataset.rulesProject);
    return;
  }
  // The board chip and the claim list it opens: the third chip of the same head line, so it stops propagation for
  // the same reason. The close button carries only its own attribute - the chip's `data-board-project` is what
  // toggles, and the two must not both answer one press.
  const rboard = e.target.closest("[data-board-project]");
  if (rboard) {
    e.stopPropagation();
    e.preventDefault();
    toggleBoardBar(rboard.dataset.boardProject);
    return;
  }
  const rboardClose = e.target.closest("[data-board-close]");
  if (rboardClose) {
    e.stopPropagation();
    e.preventDefault();
    closeBoardBar(rboardClose.dataset.boardClose);
    return;
  }
  // The cleanup chip, and the keep-or-drop calls in the bar it opens. A fifth chip of the same head line, so it stops
  // propagation for the same reason: pressing "cleanup" must not also collapse the project. The chip's press is the
  // dry run or, once it is armed, the apply (`runCleanupChip`); a row's button is one call (`answerCleanupCall`),
  // where `drop` posts the panel's own delete route and `keep` writes nothing.
  const rcleanup = e.target.closest("[data-cleanup-chip]");
  if (rcleanup) {
    e.stopPropagation();
    e.preventDefault();
    void runCleanupChip(rcleanup.dataset.cleanupChip);
    return;
  }
  const rcleanupCall = e.target.closest("[data-cleanup-call]");
  if (rcleanupCall) {
    e.stopPropagation();
    e.preventDefault();
    void answerCleanupCall(rcleanupCall.dataset.cleanupCall, rcleanupCall);
    return;
  }
  // The drop-all button and the confirm it opens. The button itself opens the confirm (nothing is removed by that
  // press), the confirm's own button runs the drops through the panel's single-row delete, and cancel closes the
  // confirm without writing anything. All three stop propagation for the same reason the chip does.
  const rdropAll = e.target.closest("[data-cleanup-drop-all]");
  if (rdropAll) {
    e.stopPropagation();
    e.preventDefault();
    openCleanupDropAllConfirm(rdropAll.dataset.cleanupDropAll);
    return;
  }
  const rdropGo = e.target.closest("[data-cleanup-confirm-go]");
  if (rdropGo) {
    e.stopPropagation();
    e.preventDefault();
    void runCleanupDropAll(rdropGo.dataset.cleanupConfirmGo);
    return;
  }
  const rdropCancel = e.target.closest("[data-cleanup-confirm-cancel]");
  if (rdropCancel) {
    e.stopPropagation();
    e.preventDefault();
    closeCleanupDropAllConfirm(rdropCancel.dataset.cleanupConfirmCancel);
    return;
  }
  const rcleanupOpen = e.target.closest("[data-cleanup-open]");
  if (rcleanupOpen) {
    e.stopPropagation();
    e.preventDefault();
    const c = cleanupOf(rcleanupOpen.dataset.cleanupOpen);
    const target = c?.report?.absPath || c?.report?.path;
    if (target) void openQuestionFile(target);
    else showBanner("cleanup: this run wrote no report page to open");
    return;
  }
  const rcleanupClose = e.target.closest("[data-cleanup-close]");
  if (rcleanupClose) {
    e.stopPropagation();
    e.preventDefault();
    closeCleanupBar(rcleanupClose.dataset.cleanupClose);
    return;
  }
  const rmove = e.target.closest("[data-rule-move]");
  if (rmove) {
    e.stopPropagation();
    e.preventDefault();
    moveRule(rmove.dataset.ruleProject, rmove.dataset.ruleIndex, rmove.dataset.ruleMove);
    return;
  }
  const rdel = e.target.closest("[data-rule-delete]");
  if (rdel) {
    e.stopPropagation();
    e.preventDefault();
    deleteRule(rdel.dataset.ruleProject, rdel.dataset.ruleDelete);
    return;
  }
  const radd = e.target.closest("[data-rules-add]");
  if (radd) {
    e.stopPropagation();
    e.preventDefault();
    addRule(radd.dataset.rulesAdd);
    return;
  }
  const rclose = e.target.closest("[data-rules-close]");
  if (rclose) {
    e.stopPropagation();
    e.preventDefault();
    closeRulesBar(rclose.dataset.rulesClose);
    return;
  }
  // The turnover chip and the one field it opens: the fourth chip of the same head line, so it stops propagation for
  // the same reason. Save and close carry their own attributes - the chip's `data-turnover-project` is what toggles,
  // and the three must not answer one press between them.
  const rturnover = e.target.closest("[data-turnover-project]");
  if (rturnover) {
    e.stopPropagation();
    e.preventDefault();
    void toggleTurnoverBar(rturnover.dataset.turnoverProject);
    return;
  }
  // THE SWEEP'S PRESS (queue row 1719), on the chip strip beside "N branches with no worktree". The first press
  // opens the bar and nothing else: the dry run it draws is a READ of the checkout. The bar's own two controls are
  // answered here - the second press, which posts the plan the dry run named, and close, which touches nothing.
  //
  // A PRESS WHILE THE READ IS IN FLIGHT IS REFUSED, NOT A TOGGLE (queue row 1742). The chip is drawn `disabled` and
  // `aria-busy` in that state, so a pointer cannot reach this branch; a stale node or a synthetic press can, and it must
  // not close the bar - the answer already in flight would be discarded with it (its own guard drops a reply for a bar
  // that is gone), which is the 27 seconds a second press used to cost. `refuseSweepPress` says so on the control.
  const rsweep = e.target.closest("[data-sweep-project]");
  if (rsweep) {
    e.stopPropagation();
    e.preventDefault();
    const project = rsweep.dataset.sweepProject;
    if (typeof sweepBusy === "function" && sweepBusy(project)) {
      if (typeof refuseSweepPress === "function") refuseSweepPress(project);
      return;
    }
    void toggleSweepBar(project);
    return;
  }
  const rsweepGo = e.target.closest("[data-sweep-apply]");
  if (rsweepGo) {
    e.stopPropagation();
    e.preventDefault();
    void pressSweepBranches(rsweepGo.dataset.sweepApply);
    return;
  }
  const rsweepShut = e.target.closest("[data-sweep-close]");
  if (rsweepShut) {
    e.stopPropagation();
    e.preventDefault();
    closeSweepBar(rsweepShut.dataset.sweepClose);
    return;
  }
  const rtSave = e.target.closest("[data-turnover-save]");
  if (rtSave) {
    e.stopPropagation();
    e.preventDefault();
    void saveProjectTurnover(rtSave.dataset.turnoverSave);
    return;
  }
  // The bar's two list gestures, DOM only: nothing is written until save, so a press here cannot create a branch the
  // reader did not ask for.
  const rtAdd = e.target.closest("[data-turnover-add]");
  if (rtAdd) {
    e.stopPropagation();
    e.preventDefault();
    addTurnoverRow(rtAdd.dataset.turnoverAdd);
    return;
  }
  const rtDrop = e.target.closest("[data-turnover-drop]");
  if (rtDrop) {
    e.stopPropagation();
    e.preventDefault();
    dropTurnoverRow(rtDrop.dataset.turnoverDrop, rtDrop.dataset.turnoverIndex);
    return;
  }
  // The gone branches' fold (queue row 1383): one press, DOM only, and it must not repaint the bar - the rows beside
  // it may hold a name the reader has not saved yet.
  const rtGone = e.target.closest("[data-turnover-gone-toggle]");
  if (rtGone) {
    e.stopPropagation();
    e.preventDefault();
    toggleTurnoverGone(rtGone.dataset.turnoverGoneToggle);
    return;
  }
  const rtClose = e.target.closest("[data-turnover-close]");
  if (rtClose) {
    e.stopPropagation();
    e.preventDefault();
    closeTurnoverBar(rtClose.dataset.turnoverClose);
    return;
  }
  // The gate chip and the editor it opens. Same rule as the chips beside it: the press stops here, and each control
  // carries its own attribute so save, add, drop and close cannot answer one press between them.
  const rgate = e.target.closest("[data-gate-project]");
  if (rgate) {
    e.stopPropagation();
    e.preventDefault();
    void toggleGateBar(rgate.dataset.gateProject);
    return;
  }
  const rgSave = e.target.closest("[data-gate-save]");
  if (rgSave) {
    e.stopPropagation();
    e.preventDefault();
    void saveProjectGate(rgSave.dataset.gateSave);
    return;
  }
  const rgAdd = e.target.closest("[data-gate-add]");
  if (rgAdd) {
    e.stopPropagation();
    e.preventDefault();
    addGateVerify(rgAdd.dataset.gateAdd);
    return;
  }
  const rgDrop = e.target.closest("[data-gate-drop]");
  if (rgDrop) {
    e.stopPropagation();
    e.preventDefault();
    dropGateVerify(rgDrop.dataset.gateDrop, rgDrop.dataset.gateIndex);
    return;
  }
  const rgClose = e.target.closest("[data-gate-close]");
  if (rgClose) {
    e.stopPropagation();
    e.preventDefault();
    closeGateBar(rgClose.dataset.gateClose);
    return;
  }
  // The bugs chip, and the list it opens: the same rule as the chips beside it - the press stops here, so the head's
  // fold gesture never sees it. The bar's own controls (reload, close, the status select, the promote form) live in
  // public/board/bugs.js and are not in the head, so they never reach this chain.
  const rbugs = e.target.closest("[data-bugs-project]");
  if (rbugs) {
    e.stopPropagation();
    e.preventDefault();
    void toggleBugsBar(rbugs.dataset.bugsProject);
    return;
  }
  // The landing chip beside the gate's, and the one-select bar it opens. The same rule: the press stops here, and each
  // control carries its own attribute so chip, save and close cannot answer one press between them.
  const rland = e.target.closest("[data-landing-project]");
  if (rland) {
    e.stopPropagation();
    e.preventDefault();
    void toggleLandingBar(rland.dataset.landingProject);
    return;
  }
  const rlSave = e.target.closest("[data-landing-save]");
  if (rlSave) {
    e.stopPropagation();
    e.preventDefault();
    void saveProjectLanding(rlSave.dataset.landingSave);
    return;
  }
  const rlClose = e.target.closest("[data-landing-close]");
  if (rlClose) {
    e.stopPropagation();
    e.preventDefault();
    closeLandingBar(rlClose.dataset.landingClose);
    return;
  }
  // The clear button inside the folder search box: restore the full list and put the caret back.
  const searchClear = e.target.closest?.("[data-root-search-clear]");
  if (searchClear) {
    e.preventDefault();
    e.stopPropagation();
    const root = searchClear.dataset.rootSearchClear;
    const box = document.querySelector(`[data-root-search="${CSS.escape(root)}"]`);
    if (box) {
      box.value = "";
      box.focus();
    }
    setRootFilter(root, "");
    return;
  }
  // The search box lives in the folder head; a click in it is the reader typing, not a request to fold
  // the folder under the caret.
  if (e.target.closest?.(".root-filter")) return;
  const rhead = e.target.closest(".root-head[data-toggle-root]");
  if (rhead) {
    const root = rhead.dataset.toggleRoot;
    keepInPlace(() => document.querySelector(`.root-head[data-toggle-root="${CSS.escape(root)}"]`), () => toggleRoot(root));
    return;
  }
  // The project's panel chip is a button only while something is running: jump to that agent instead of
  // toggling the project the chip sits in.
  const panelJump = e.target.closest("[data-jump-panel]");
  if (panelJump) {
    e.preventDefault();
    e.stopPropagation();
    jumpToPanelAgent(panelJump.dataset.jumpPanel, { running: panelJump.dataset.jumpRunning === "1" });
    return;
  }
  // The project's attention chip: the ONE control that says a human is needed here, and the only one that lands on the
  // surface holding the wait - the approvals dock while an approval is waiting, the clarify history otherwise. Same
  // delegated shape as the panels chip above; the gesture itself is board-scaffold.js `jumpToProjectAttention`.
  const attentionJump = e.target.closest("[data-jump-attention]");
  if (attentionJump) {
    e.preventDefault();
    e.stopPropagation();
    jumpToProjectAttention(attentionJump.dataset.jumpAttention, {
      surface: attentionJump.dataset.attentionSurface || "",
      approval: attentionJump.dataset.attentionApproval || "",
    });
    return;
  }
  // The project head's fold, with its own guard: a press inside the top bar is the header's double-click gesture,
  // never a fold. `foldProjectFromClick` returns whether it took the press.
  if (foldProjectFromClick(e)) return;
  // The fixed cards (New agent / Agents): the title row collapses them, but their own controls
  // (Minimize all, Clear finished, the chips) must keep working.
  const fixedHead = e.target.closest("[data-toggle-fixed]");
  if (fixedHead) {
    if (e.target.closest("button, input, select, textarea, a, label")) return;
    e.preventDefault();
    const id = fixedHead.dataset.toggleFixed;
    keepInPlace(() => document.querySelector(`[data-toggle-fixed="${CSS.escape(id)}"]`), () => toggleFixed(id));
    return;
  }
  // The row's green ▶: probe every NOT-RUNNING agent in that worktree with the continue sentence.
  const rowAgent = e.target.closest(".btn-row-agent");
  if (rowAgent) {
    e.stopPropagation();
    e.preventDefault();
    void probeWorktreeAgents(rowAgent.dataset.agentPath || "", rowAgent);
    return;
  }
  // The container row's START press: put a worktree on a turnover branch that has none, so its children can be rolled
  // into it and the row reconciled. Nothing is pushed, landed or opened as a PR; the route says which gate refused.
  const startTurnover = e.target.closest(".btn-start-turnover");
  if (startTurnover) {
    e.stopPropagation();
    e.preventDefault();
    void startTurnoverContainer(startTurnover);
    return;
  }
  // A RELEASED CONTAINER'S DELETE (queue row 1478): the card first, because the press can lose a ref; the route's own
  // proof is what decides, and its refusal is what the banner prints. Cancel closes the card and touches nothing.
  const delBranch = e.target.closest(".btn-del-container-branch");
  if (delBranch) {
    e.stopPropagation();
    e.preventDefault();
    if (typeof showContainerBranchConfirm === "function") {
      showContainerBranchConfirm(delBranch.dataset.delContainerBranch || "", delBranch.dataset.delContainerProject || "");
    }
    return;
  }
  const delBranchNo = e.target.closest("[data-del-branch-no]");
  if (delBranchNo) {
    e.stopPropagation();
    e.preventDefault();
    const key = delBranchNo.dataset.delBranchNo || "";
    state.confirmEls.get(key)?.remove();
    state.confirmEls.delete(key);
    const row = state.rows.get(key);
    if (row) row.branchCardOpen = false;
    return;
  }
  const delBranchYes = e.target.closest("[data-del-branch-yes]");
  if (delBranchYes) {
    e.stopPropagation();
    e.preventDefault();
    void deleteContainerBranch(delBranchYes);
    return;
  }
  // THE ORPHAN GROUP'S DELETE PRESS (queue row 1175). It opens the card that names what deleting those branches would
  // lose - ahead count, last commit and its date, byte-identity of the files each branch touched. The card deletes
  // nothing: the sweep that acts on it is the reader's separate decision, so this press cannot lose a branch.
  const orphanDelete = e.target.closest("[data-orphan-delete]");
  if (orphanDelete) {
    e.stopPropagation();
    e.preventDefault();
    if (typeof showOrphanDeleteCard === "function") showOrphanDeleteCard(orphanDelete.dataset.orphanDelete);
    return;
  }
  // ...and the card's one control: Close. It forgets the card and says nothing else, because nothing was asked of it.
  const orphanClose = e.target.closest("[data-orphan-close]");
  if (orphanClose) {
    e.stopPropagation();
    e.preventDefault();
    const key = orphanClose.dataset.orphanClose;
    state.confirmEls.get(key)?.remove();
    state.confirmEls.delete(key);
    const row = state.rows.get(key);
    if (row) row.orphanCardOpen = false;
    return;
  }
  // The + bar under a row's agents: start a new agent in this worktree. This is what the ▶ used to do.
  // The green + bar: it becomes a text field in place. The field itself carries the same data attributes, so this
  // matches the button only - a click inside the input must not re-open it.
  const addAgent = e.target.closest("button.btn-add-agent");
  if (addAgent) {
    e.stopPropagation();
    e.preventDefault();
    openAddAgent(addAgent);
    return;
  }
  // The row's agent badge: open the row so the agents block is visible.
  const openRowBtn = e.target.closest("[data-open-row]");
  if (openRowBtn) {
    e.stopPropagation();
    e.preventDefault();
    openAgentsBlock(openRowBtn.dataset.openRow);
    return;
  }
  // "revive" on a session the row reports but that has no card: ask the server to rebuild one.
  const reviveBtn = e.target.closest("[data-revive-session]");
  if (reviveBtn) {
    e.stopPropagation();
    e.preventDefault();
    void reviveSession(reviveBtn);
    return;
  }
  // The dock's own controls, then the dock itself. The ▾ folds and unfolds; the HEAD and any CARD take the reader to
  // the agent that asked — a click there must never fold, which would hide the thing they just aimed at.
  const dockFold = e.target.closest("#btn-dock-approvals");
  if (dockFold) {
    e.preventDefault();
    e.stopPropagation();
    try {
      localStorage.setItem(APPROVALS_FOLDED_KEY, approvalsFolded() ? "0" : "1");
    } catch {
      /* private mode: the fold still works, it just does not survive a reload */
    }
    applyApprovalsFold();
    return;
  }
  if (e.target.closest("#approvals")) {
    // The one control an ORPHANED ask offers: its asker is gone, so the card is cleared rather than answered.
    const dismissAskBtn = e.target.closest("[data-dismiss-ask]");
    if (dismissAskBtn) {
      e.preventDefault();
      e.stopPropagation();
      void dismissAsk(dismissAskBtn.dataset.dismissAsk, dismissAskBtn.dataset.askFeed || "write");
      return;
    }
    const dismiss = e.target.closest("[data-rw-dismiss]");
    if (dismiss) {
      e.preventDefault();
      e.stopPropagation();
      state.rwDecided.delete(dismiss.dataset.rwDismiss);
      renderApprovals();
      return;
    }
    // `clear` empties its own group: the decided receipts, or the reviews (which the panel keeps on its own side
    // until its window closes — a cleared review does not come back on this page).
    const clear = e.target.closest("[data-rw-clear]");
    if (clear) {
      e.preventDefault();
      e.stopPropagation();
      if (clear.dataset.rwClear === "review") for (const r of state.rwReviews.values()) r.kept = true;
      else state.rwDecided.clear();
      renderApprovals();
      return;
    }
    const keep = e.target.closest("[data-rw-review-keep]");
    if (keep) {
      e.preventDefault();
      e.stopPropagation();
      void keepReview(keep.dataset.rwReviewKeep);
      return;
    }
    const unwind = e.target.closest("[data-rw-review-unwind]");
    if (unwind) {
      e.preventDefault();
      e.stopPropagation();
      void unwindReview(unwind.dataset.rwReviewUnwind);
      return;
    }
    // The choice buttons keep the pointerup path that answers them; every other button inside a card (a link, a
    // control this function does not know) must not turn into a jump. `summary` and `details` are here for the
    // review card's disclosure: the jump path calls preventDefault(), which would swallow the toggle itself.
    if (e.target.closest("button, a, input, select, textarea, label, summary, details")) return;
    e.preventDefault();
    e.stopPropagation();
    dockGoto(e.target.closest("[data-approval], [data-remote-write], [data-rw-record], [data-rw-review]"));
    return;
  }
  // "waiting on your answer →" on an agent card: take the reader to the question box in that card, unfolding
  // the card first if they had minimised it (a folded card renders no turn body, so there is nothing to jump to).
  const qJump = e.target.closest("[data-question-jump]");
  if (qJump) {
    e.preventDefault();
    e.stopPropagation();
    const thread = qJump.dataset.questionJump;
    if (state.collapsedJobs.has(thread)) {
      state.collapsedJobs.delete(thread);
      renderConversation(thread);
    }
    const box = document.querySelector(`.job[data-thread="${CSS.escape(thread)}"] .turn-question`);
    if (box) {
      box.scrollIntoView({ block: "center", behavior: "smooth" });
      box.classList.add("jump");
      setTimeout(() => box.classList.remove("jump"), 1600);
    }
    return;
  }
  // "waiting on you →" on an agent card: take the reader to the approval that is blocking it. The dock is fixed,
  // so this unfolds it and scrolls its own list — scrollIntoView on a fixed element only moves the page.
  const apJump = e.target.closest("[data-approval-jump]");
  if (apJump) {
    e.preventDefault();
    e.stopPropagation();
    const dock = $("approvals");
    try {
      localStorage.setItem(APPROVALS_FOLDED_KEY, "0");
    } catch {
      /* the jump still happens */
    }
    applyApprovalsFold(dock);
    const card = document.querySelector(`.approval[data-approval="${CSS.escape(apJump.dataset.approvalJump)}"]`);
    if (card) {
      card.scrollIntoView({ block: "nearest", behavior: "smooth" });
      card.classList.add("jump");
      setTimeout(() => card.classList.remove("jump"), 1600);
    }
    return;
  }
  // The approval card's "⧉ agent": jump to the agent that is blocked (works outside #projects too).
  const apAgent = e.target.closest(".approval [data-agent-thread]");
  if (apAgent) {
    e.preventDefault();
    jumpToAgent(apAgent.dataset.agentThread);
    return;
  }
  // Only the Send reply button: the Steer turn button wears .btn-reply too, and this branch used to answer its
  // click with sendReply(undefined) - which looks for a box for the thread "undefined" and quietly does nothing,
  // so the button was dead and its own branch below was unreachable.
  const replyBtn = e.target.closest(".btn-reply[data-thread]");
  if (replyBtn) {
    // The press's own box travels with the send: one thread can be drawn twice, and the box that typed the words is
    // the one that must be cleared, focused, and given them back if the panel refuses.
    await sendReply(replyBtn.dataset.thread, null, null, { box: pressBoxFor(replyBtn.dataset.thread, replyBtn) });
    return;
  }
  // "Pull this chat out": the maximise button sits inside the head, so it must not also toggle
  // the card's collapse state.
  const maxBtn = e.target.closest("[data-max-thread]");
  if (maxBtn) {
    e.preventDefault();
    e.stopPropagation();
    setMaximized(maxBtn.dataset.maxThread);
    return;
  }
  const clearBtn = e.target.closest("[data-clear-thread]");
  if (clearBtn) {
    e.preventDefault();
    e.stopPropagation();
    await clearThread(clearBtn);
    return;
  }
  const renameBtn = e.target.closest("[data-rename-thread]");
  if (renameBtn) {
    e.preventDefault();
    e.stopPropagation();
    beginRename(renameBtn.dataset.renameThread);
    return;
  }
  // "attach": if the agent's own directory is a worktree we know, attach it there straight away;
  // only ask which one when there is no obvious answer.
  const attachToggle = e.target.closest("[data-attach-toggle]");
  if (attachToggle) {
    e.preventDefault();
    e.stopPropagation();
    const thread = attachToggle.dataset.attachToggle;
    const conv = conversations().find((c) => c.thread === thread);
    const cwd = conv ? conv.latest.cwd || conv.first.cwd || "" : "";
    const match = matchWorktree(cwd);
    if (match) {
      const ok = await attachAgent(thread, match.path);
      if (ok) showNote(`attached to ${match.project} · ${match.name}`);
      return;
    }
    const row = document.querySelector(`[data-attach-row="${CSS.escape(thread)}"]`);
    if (row) {
      // A minimized card would show a dropdown hanging off a one-liner; unfold it first so the
      // picker has context, then reveal it on the rebuilt card.
      const card = attachToggle.closest(".job");
      const minimized = Boolean(card && card.classList.contains("collapsed"));
      if (minimized) {
        state.collapsedJobs.delete(thread);
        saveCollapsedJobs();
        renderConversation(thread);
      }
      const fresh = document.querySelector(`[data-attach-row="${CSS.escape(thread)}"]`);
      if (fresh) fresh.hidden = false;
      if (fresh) {
        // Built on demand: the card may be rendered before any worktree row exists.
        const sel = fresh.querySelector("select");
        const root = worktreeRootOf(cwd);
        if (sel && !sel.options.length) sel.innerHTML = worktreeOptionsHtml();
        // The picker's first answer is the tree the card is ALREADY in. When the board has no row for that tree,
        // it is still the tree the attach is about, so offer it by name (project · tree) at the top of the list
        // and select it, instead of opening on a disabled placeholder that names only the last path segment and
        // leaving every other tree as the only thing the reader can press. The option value is the real tree
        // path, so the press asks the server for that tree and the server's own refusal, if any, names it.
        if (
          sel &&
          root &&
          ![...sel.options].some((o) => o.value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === root.toLowerCase())
        ) {
          const own = document.createElement("option");
          own.value = root;
          own.textContent = `${projectOfTree(root) || "worktree"} · ${root.split("/").pop()} (not read)`;
          sel.insertBefore(own, sel.firstChild);
        }
        // Start from the tree the run is ACTUALLY in — its own `.worktrees/<name>` directory — and only then from the
        // agent's recorded owner. Never from "whatever the list happens to start with": the first option is the
        // project's own checkout, and a card for a run one directory down landed there with one press (job
        // 24695761).
        const want = matchWorktree(cwd)?.path || null;
        const owner = conv && (conv.latest.ownerPath || conv.first.ownerPath);
        const pick = (value) =>
          value ? [...sel.options].find((o) => !o.disabled && o.value.toLowerCase() === String(value).toLowerCase()) || null : null;
        const hit = pick(want) || (!root ? pick(owner) : null) || (root ? pick(root) : null);
        const go = fresh.querySelector("[data-attach-go]");
        if (sel) {
          if (hit) sel.value = hit.value;
          go?.removeAttribute("disabled");
        }
        sel?.focus();
      }
    }
    return;
  }
  const attachGo = e.target.closest("[data-attach-go]");
  if (attachGo) {
    e.preventDefault();
    e.stopPropagation();
    await attachAgent(attachGo.dataset.attachGo);
    return;
  }
  // A turn folds on its own: the head row or the one-line request opens/closes that turn,
  // independently of the conversation card it sits in.
  // Star a turn: it also shows, still accordionable, in the pinned block above the paged turns.
  const starBtn = e.target.closest("[data-star-turn]");
  if (starBtn) {
    e.preventDefault();
    e.stopPropagation();
    const id = starBtn.dataset.starTurn;
    const job = state.jobs.get(id);
    if (state.pinnedTurns.has(id)) state.pinnedTurns.delete(id);
    else state.pinnedTurns.add(id);
    const thread = job ? job.thread || job.id : null;
    if (thread) {
      // Pinning inserts a block above the page, so the star just clicked would slide down out from
      // under the pointer (and a second click to undo would land somewhere else). Anchor on the PAGE
      // copy of that star (the pinned one is a different element at a different place), then scroll
      // by however far it moved so it stays where the cursor is.
      const pageStar = findTurnStar(thread, id);
      const beforeTop = pageStar ? pageStar.getBoundingClientRect().top : null;
      renderConversation(thread);
      // Correct, then correct again once the browser has settled layout: inserting the pinned block
      // changes the page height in two passes (the card now, its line boxes at the next layout), so a
      // single correction leaves the star short of where it started.
      const keepStarPut = () => {
        const anchor = findTurnStar(thread, id);
        if (beforeTop == null || !anchor) return;
        const delta = anchor.getBoundingClientRect().top - beforeTop;
        if (Math.abs(delta) > 1) window.scrollBy(0, delta);
      };
      // Now, then once layout has definitely settled: inserting the pinned block can change the page
      // height again on the next layout pass (line boxes, images), which would leave the star adrift.
      keepStarPut();
      setTimeout(keepStarPut, 0);
      setTimeout(keepStarPut, 80);
    }
    return;
  }
  // Liveness evidence folds in place; collapsed, the strongest line rides to the right of the header.
  const liveToggle = e.target.closest("[data-toggle-live]");
  if (liveToggle) {
    e.preventDefault();
    e.stopPropagation();
    const key = liveToggle.dataset.toggleLive;
    const block = document.querySelector(`[data-live-block="${CSS.escape(key)}"]`);
    if (block) {
      const open = state.liveOpen.has(key);
      if (open) state.liveOpen.delete(key);
      else state.liveOpen.add(key);
      block.classList.toggle("collapsed", open);
      const chev = liveToggle.querySelector(".chev");
      if (chev) chev.textContent = open ? "\u25b8" : "\u25be";
      let first = liveToggle.querySelector(".live-first");
      const firstLine = block.querySelector("ul li");
      if (open) {
        if (!first && firstLine) {
          first = document.createElement("span");
          first.className = "live-first mono";
          first.textContent = firstLine.textContent;
          first.title = firstLine.textContent;
          liveToggle.appendChild(first);
        }
      } else if (first) {
        first.remove();
      }
      liveToggle.title = `${open ? "unfold" : "fold"} the liveness evidence`;
    }
    return;
  }
  // What this branch was started to do folds like the two strips below it, except that its UNFOLDED state is
  // REMEMBERED (localStorage, `wm.openDescs`): the block starts folded, so the remembering is what keeps a reader's
  // opened rows open across a reload. Folded, it keeps its first bullet to the right of the header the way the other
  // two strips keep their first line.
  const descToggle = e.target.closest("[data-toggle-desc]");
  if (descToggle) {
    e.preventDefault();
    e.stopPropagation();
    const key = descToggle.dataset.toggleDesc;
    const block = document.querySelector(`[data-desc-block="${CSS.escape(key)}"]`);
    if (block) {
      const open = state.openDescs.has(key);
      if (open) state.openDescs.delete(key);
      else state.openDescs.add(key);
      saveOpenDescs();
      block.classList.toggle("collapsed", open);
      const chev = descToggle.querySelector(".chev");
      if (chev) chev.textContent = open ? "\u25b8" : "\u25be";
      let first = descToggle.querySelector(".desc-first");
      const lead = block.querySelector(".desc-body li");
      if (open) {
        if (!first && lead) {
          first = document.createElement("span");
          first.className = "desc-first mono";
          first.textContent = lead.textContent;
          first.title = lead.textContent;
          descToggle.appendChild(first);
        }
      } else if (first) {
        first.remove();
      }
      descToggle.title = `${open ? "unfold" : "fold"} what this branch was started to do`;
    }
    return;
  }
  // The TODO section folds like the strips around it, and its unfold is REMEMBERED (localStorage, `wm.openTodos`) —
  // the section starts folded, so the remembering is what keeps a reader's opened rows open across a reload. The head
  // is a <button>, so this also runs on Enter/Space; nothing else in the row is rebuilt.
  const todoToggle = e.target.closest("[data-toggle-todo]");
  if (todoToggle) {
    e.preventDefault();
    e.stopPropagation();
    const key = todoToggle.dataset.toggleTodo;
    const block = document.querySelector(`[data-todo-block="${CSS.escape(key)}"]`);
    if (block) {
      const open = state.todoOpen.has(key);
      if (open) state.todoOpen.delete(key);
      else state.todoOpen.add(key);
      saveOpenTodos();
      // UNFOLDING IS WHAT ASKS FOR THE LIST (queue row 1300). The snapshot carries the counts and the oldest open item;
      // the items and the journal arrive from GET /api/todos on this press, and the strip repaints when they land.
      if (!open && !todoListLoaded(key)) void loadTodoList(key);
      block.classList.toggle("collapsed", open);
      const chev = todoToggle.querySelector(".chev");
      if (chev) chev.textContent = open ? "\u25b8" : "\u25be";
      todoToggle.setAttribute("aria-expanded", open ? "false" : "true");
      let first = todoToggle.querySelector(".todo-first");
      if (open) {
        // Folded again: the OLDEST item still open goes back on the head line (never the last one that moved).
        if (!first) {
          first = document.createElement("span");
          first.className = "todo-first mono";
          todoToggle.appendChild(first);
        }
        first.textContent = todoPeekFor(key);
        first.title = first.textContent;
      } else if (first) {
        first.remove();
      }
      todoToggle.title = `${open ? "unfold" : "fold"} this worktree's TODO list — folded it reads the OLDEST item still open`;
    }
    return;
  }
  // One item's fact bullets: a disclosure of its own, and a class flip rather than a repaint — so nothing else in the
  // block moves, an item the reader is editing keeps its caret, and the toggle never reaches the row's own fold (the
  // row ignores clicks on a <button> anyway, and this stops the event here as well). The control is a real <button>,
  // so Tab reaches it and Enter/Space fire this same click. Remembered per worktree + item, never defaulted open.
  const factsToggle = e.target.closest?.("[data-toggle-todo-facts]");
  if (factsToggle) {
    e.preventDefault();
    e.stopPropagation();
    const key = String(factsToggle.dataset.todoKey || "");
    const id = String(factsToggle.dataset.toggleTodoFacts || "");
    const factsKey = `${key}::${id}`;
    const item = factsToggle.closest(".todo-item");
    const open = state.todoFactsOpen.has(factsKey);
    if (open) state.todoFactsOpen.delete(factsKey);
    else state.todoFactsOpen.add(factsKey);
    saveOpenTodoFacts();
    item?.classList.toggle("collapsed", open);
    const chev = factsToggle.querySelector(".chev");
    if (chev) chev.textContent = open ? "\u25b8" : "\u25be";
    factsToggle.setAttribute("aria-expanded", open ? "false" : "true");
    factsToggle.setAttribute("aria-label", `${open ? "show" : "hide"} the facts for TODO #${id}`);
    factsToggle.title = `${open ? "show" : "hide"} what the panel knows about TODO #${id} — its owner, who touched it and when`;
    return;
  }
  // The reader's own buttons on a TODO item: add, edit, complete, drop, reopen. Every one of them is a POST to
  // /api/todos stamped `by: "reader"`, and a refusal (an id that is not in the list, empty text) comes back as a
  // banner rather than as a press that silently did nothing.
  const todoBtn = e.target.closest("[data-todo-op]");
  if (todoBtn) {
    e.preventDefault();
    e.stopPropagation();
    const op = String(todoBtn.dataset.todoOp || "");
    const key = String(todoBtn.dataset.todoKey || "");
    const cut = key.indexOf("::");
    const project = cut < 0 ? key : key.slice(0, cut);
    const path = cut < 0 ? "" : key.slice(cut + 2);
    const id = todoBtn.dataset.todoId ? Number(todoBtn.dataset.todoId) : null;
    const block = document.querySelector(`[data-todo-block="${CSS.escape(key)}"]`);
    const draftText = () => String(block?.querySelector(".todo-edit, .todo-add-input")?.value ?? "").trim();
    if (op === "add-start" || op === "edit-start") {
      const item = op === "edit-start" ? todoItemsOf(key).find((i) => Number(i.id) === id) : null;
      state.todoDraft = { key, id: op === "edit-start" ? id : null, text: item?.text || "" };
      if (!state.todoOpen.has(key)) {
        state.todoOpen.add(key);
        saveOpenTodos();
      }
      repaintTodoBlock(key);
      return;
    }
    if (op === "add-cancel" || op === "edit-cancel") {
      state.todoDraft = null;
      repaintTodoBlock(key);
      return;
    }
    if (op === "add-save" || op === "edit-save") {
      const text = draftText();
      if (!text) {
        showBanner("a TODO item needs some text");
        return;
      }
      state.todoDraft = null;
      void todoPost({ project, path, op: op === "add-save" ? "add" : "edit", id: op === "add-save" ? null : id, text });
      return;
    }
    void todoPost({ project, path, op, id });
    return;
  }
  // The git / commit / diff accordion inside a worktree's detail row: fold and unfold in place, so
  // nothing else in the row (agent cards, scroll positions) is rebuilt.
  const gitToggle = e.target.closest("[data-toggle-git]");
  if (gitToggle) {
    e.preventDefault();
    e.stopPropagation();
    const key = gitToggle.dataset.toggleGit;
    const block = document.querySelector(`[data-git-block="${CSS.escape(key)}"]`);
    if (block) {
      const open = state.gitOpen.has(key);
      if (open) state.gitOpen.delete(key);
      else state.gitOpen.add(key);
      block.classList.toggle("collapsed", open);
      const chev = gitToggle.querySelector(".chev");
      if (chev) chev.textContent = open ? "\u25b8" : "\u25be";
      gitToggle.title = `${open ? "unfold" : "fold"} the git, commit and diff detail`;
    }
    return;
  }
  // The Modified / Untracked strips inside merge state fold on their own: each flips just its own class and its own
  // chevron, so one opens without touching the merge state strip around it or its sibling, and nothing in the row
  // is rebuilt (which would cost the agent cards their consoles and the reader their scroll position).
  const subToggle = e.target.closest("[data-toggle-git-sub]");
  if (subToggle) {
    e.preventDefault();
    e.stopPropagation();
    const subKey = subToggle.dataset.toggleGitSub;
    const sub = document.querySelector(`[data-git-sub="${CSS.escape(subKey)}"]`);
    if (sub) {
      const open = state.gitSubOpen.has(subKey);
      if (open) state.gitSubOpen.delete(subKey);
      else state.gitSubOpen.add(subKey);
      sub.classList.toggle("collapsed", open);
      const chev = subToggle.querySelector(".chev");
      if (chev) chev.textContent = open ? "\u25b8" : "\u25be";
      subToggle.title = `${open ? "unfold" : "fold"} the ${subKey.endsWith("::modified") ? "changed" : "untracked"} files`;
    }
    return;
  }
  const turnToggle = e.target.closest("[data-toggle-turn]");
  if (turnToggle) {
    e.preventDefault();
    const key = turnToggle.dataset.toggleTurn;
    // THE MANUAL RULE, THROUGH ITS ONE OWNER (public/core/turn-scroll.js). The pressed head keeps its exact y in
    // whichever scroller holds it - the card's own body when the sheet makes it a scroller, the page everywhere else -
    // and the reading anchor stands down for the gesture. Two things are the fix here:
    //   * the selector is the SAME key the toggle works on (`data-toggle-turn`), so a starred copy's click resolves its
    //     own head. It used to look up `[data-turn-head="<fold key>"]`, and a pin's key (`pin:<id>`) is on no
    //     `data-turn-head` at all, so a pin's click found nothing and ran with no correction; a page copy under a pin
    //     found the PIN's head (drawn above it) and corrected the wrong node.
    //   * the correction goes to the box that actually moved, not always the page.
    wtTurnScroll.click({
      key,
      findHead: () => document.querySelector(`[data-toggle-turn="${CSS.escape(key)}"]`),
      toggle: () => toggleTurn(key),
      anchor: (ms) => (typeof holdAnchorFor === "function" ? holdAnchorFor(ms) : null),
    });
    return;
  }
  // Turn pagination: the arrows sit in the card head, next to the turn count. Going up and back down IS the collapse
  // gesture — the page just left folds, and only a starred turn's pinned copy is left for the reader's own click
  // (public/core/turn-fold.js). An arrow pressed at its own end left no page, so nothing folds and nothing repaints.
  const pageBtn = e.target.closest("[data-turn-page]");
  if (pageBtn) {
    e.preventDefault();
    e.stopPropagation();
    const thread = pageBtn.dataset.threadPage;
    const conv = conversations().find((c) => c.thread === thread);
    if (conv) {
      const moved = wtTurnFold.stepPage(state, thread, conv.turns.length, pageBtn.dataset.turnPage);
      if (moved) {
        wtTurnFold.foldPage(state, conv.turns, moved.left.offset);
        renderConversation(thread);
      }
    }
    return;
  }
  // A click on anything interactive inside the head belongs to that control, never to the fold:
  // attach, clear, maximize, cancel, the attach picker and its select all live in the head row.
  // The not-running pill on a stopped card, which is the continue button: send the canned nudge and start the next
  // turn. It is a <button>, so the fold handler below would leave it alone anyway - this stops the click at the
  // control even if the pill is later drawn as something else.
  const continueBtn = e.target.closest("[data-continue-thread]");
  if (continueBtn) {
    e.preventDefault();
    e.stopPropagation();
    void continueThread(continueBtn.dataset.continueThread || "", continueBtn);
    return;
  }
  // The COMPLETE chip, on a card whose latest turn is done: queue one ask for the board assistant and send nothing to
  // the agent. Its own hook (`data-complete-ask`), so it can never fall into the continue branch above.
  const completeBtn = e.target.closest("[data-complete-ask]");
  if (completeBtn) {
    e.preventDefault();
    e.stopPropagation();
    void askComplete(completeBtn);
    return;
  }
  // The re-attach pill: ask the gateway about this one card's run and let the panel take the same decision its boot
  // reconcile takes. Nothing is drawn from the response — the decision emits the job events the card is repainted
  // from — so the press is answered in words, and a refusal says why instead of leaving a pill that looks broken.
  const reattachBtn = e.target.closest("[data-reattach-job]");
  if (reattachBtn) {
    e.preventDefault();
    e.stopPropagation();
    void reattachCard(reattachBtn);
    return;
  }
  const head = e.target.closest(".job-head");
  // A minimized card is one row plus its preview line, and both are the handle: clicking the preview (or
  // any empty part of the row) expands it. Buttons inside the head keep their own behaviour, and an open
  // card is only folded by its head — its body is full of things to click.
  const foldedCard = e.target.closest(".job.collapsed");
  if (
    (head || foldedCard) &&
    !e.target.closest("button, a, input, select, textarea, label, [data-attach-row], [data-toggle-turn]")
  ) {
    const id = head ? head.dataset.toggle : foldedCard.dataset.thread;
    keepInPlace(() => document.querySelector(`.job[data-thread="${CSS.escape(id)}"] .job-head`), () => toggleJob(id));
    return;
  }
  // The × on a queued entry: take that ONE entry back, by its own identity. Nothing is sent, nothing is
  // steered, and no other held reply on the thread is touched.
  const queueCancel = e.target.closest("[data-queue-cancel]");
  if (queueCancel) {
    e.preventDefault();
    e.stopPropagation();
    cancelQueuedReply(queueCancel.dataset.queueCancel, Number(queueCancel.dataset.queueCancelAt) || 0);
    return;
  }
  // The Retry on a parked entry: ask the panel to revive that one record, then let the drain try it once more.
  const queueRetry = e.target.closest("[data-queue-retry]");
  if (queueRetry) {
    e.preventDefault();
    e.stopPropagation();
    const thread = queueRetry.dataset.queueRetry;
    const at = Number(queueRetry.dataset.queueRetryAt) || 0;
    const entry = replyQueued(thread).find((x) => x && x.at === at);
    void retryHeldReply(entry, thread);
    return;
  }
  // Queue reply: hold the text (do not send) because a turn is running on this thread.
  const queueBtn = e.target.closest("[data-queue-reply]");
  if (queueBtn) {
    e.preventDefault();
    e.stopPropagation();
    // The same press Ctrl/Cmd+Enter makes: one function, so the button and the keystroke cannot drift apart. The
    // press's own box travels with it.
    void queueReplyFromBox(queueBtn.dataset.queueReply, pressBoxFor(queueBtn.dataset.queueReply, queueBtn));
    return;
  }
  // Answer an approval a run is parked on. The buttons come from the host's own choice list.
  const approveBtn = e.target.closest("[data-approve]");
  if (approveBtn) {
    e.preventDefault();
    e.stopPropagation();
    void answerRunApproval(approveBtn);
    return;
  }
  // Send what the question box holds: a typed answer wins (that is the tool's "Other"), otherwise the
  // ticked choices go back as one array — the clarify tool decodes it as a multi-select answer.
  const qSend = e.target.closest("[data-qsend]");
  if (qSend) {
    e.preventDefault();
    e.stopPropagation();
    const turnId = qSend.dataset.qsend;
    const copy = qSend.dataset.qcopy || "";
    const box = qSend.closest(".turn-question");
    const typed = (box?.querySelector(".tq-other")?.value || "").trim();
    if (typed) {
      void answerRunQuestion(turnId, typed, qSend.dataset.qrequest, box);
      return;
    }
    const labels = [...(box?.querySelectorAll(".tq-choice[data-qvalue]") || [])].map((el) => el.dataset.qvalue);
    const picked = [...(questionPicks.get(`${turnId}${copy}`) || new Set())].sort((a, b) => a - b).map((i) => labels[i]).filter(Boolean);
    if (!picked.length) {
      const warn = box?.querySelector("[data-qwarn]");
      if (warn) warn.textContent = "pick an answer, or type one";
      return;
    }
    void answerRunQuestion(turnId, picked, qSend.dataset.qrequest, box);
    return;
  }
  // The panel's own fold: the card kept a result's head, and this is the reader asking for the rest of it. The
  // click reads ONE row out of the session store (whole, uncapped) and the burst is redrawn with it — nothing
  // goes into the job's lines, so the console's 600-line ring buffer is not what holds a 5,000-line result.
  const foldRead = e.target.closest("[data-tool-fold]");
  if (foldRead) {
    e.preventDefault();
    e.stopPropagation();
    void expandToolFold(foldRead);
    return;
  }
  // A thinking row: clipped to a few lines in the console, a press opens the whole thought in place. A press that
  // was the end of a drag-select is a selection, not a fold, exactly like the call rows below.
  const thinkRow = e.target.closest?.(".jl-think[data-think-row]");
  if (thinkRow) {
    const picked = document.getSelection ? document.getSelection() : null;
    if (picked && !picked.isCollapsed && picked.containsNode && picked.containsNode(thinkRow, true)) return;
    e.preventDefault();
    e.stopPropagation();
    const lid = String(thinkRow.dataset.lid || "");
    if (!lid) return;
    const open = !thinkRow.classList.contains("is-open");
    if (open) holdConsoleFor(thinkRow);
    thinkRow.classList.toggle("is-open", open);
    thinkRow.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) thinkOpenRows.add(lid);
    else thinkOpenRows.delete(lid);
    return;
  }
  // A row of the stream's tool-usage group: the call's own line, and the handle for the box that call returned. The
  // box starts shut (a burst of five calls reads as five rows), so a press opens it in place — no rebuild, nothing
  // else on the card moving — and opening it also asks the session store for the result, because the live preview
  // for a call is routinely empty and the row would otherwise open onto "no output in the session store yet".
  const usageRow = e.target.closest("[data-tgrp-call]");
  if (usageRow) {
    const block = usageRow.closest(".tgrp-call");
    const boxEl = block && block.querySelector(":scope > .tgrp-out");
    const key = usageRow.dataset.tgrpCall || "";
    // A press that was the end of a drag-select is a selection, not a fold (the rule a call block's caret follows).
    const picked = document.getSelection ? document.getSelection() : null;
    if (picked && !picked.isCollapsed && block && picked.containsNode && picked.containsNode(block, true)) return;
    if (boxEl && key) {
      e.preventDefault();
      e.stopPropagation();
      const open = boxEl.hidden;
      if (open) holdConsoleFor(usageRow);
      boxEl.hidden = !open;
      block.classList.toggle("is-open", open);
      usageRow.setAttribute("aria-expanded", open ? "true" : "false");
      usageRow.title = `${open ? "hide" : "show"} what ${usageRow.dataset.callTool || "this call"} returned`;
      if (open) state.callOpen.add(key);
      else state.callOpen.delete(key);
      // One entry per row the reader ever opened; a long-lived tab should not keep every one of them forever.
      while (state.callOpen.size > 500) state.callOpen.delete(state.callOpen.values().next().value);
      if (open) {
        // The row IS its box's opener. What sits behind a row is a console box like any other - open, with its head
        // still able to fold it - because the box is the same one the condensed view draws, and a reader who opened
        // the row asked to see what the call returned, not for a second thing to click. So the box's own book is
        // written here as if its head had been pressed: one action, one box, and the box still folds on any press.
        for (const head of boxEl.querySelectorAll("[data-code-fold][data-code-key]")) {
          const book = head.dataset.codeInverted === "1" ? state.codeBoxShut : state.codeBoxOpen;
          if (head.dataset.codeInverted === "1") book.delete(head.dataset.codeKey);
          else book.add(head.dataset.codeKey);
          const inner = head.parentElement && head.parentElement.querySelector(":scope > .code-body");
          if (inner) inner.hidden = false;
          if (head.parentElement) head.parentElement.classList.add("is-open");
          head.setAttribute("aria-expanded", "true");
          const caret = head.querySelector(".code-caret");
          if (caret) caret.textContent = "\u25be";
        }
        const grp = block.closest(".tgrp");
        const turnId = String(grp?.dataset.tgrp || "").split("#")[0];
        const tool = usageRow.dataset.callTool || "";
        if (grp && turnId && tool) void ensureToolStore(turnId, tool, grp);
      }
    }
    return;
  }
  // A tool call's own row: fold or unfold THAT call's output, and nothing else on the card. The caret is a real
  // button (Tab reaches it, Enter and Space press it, and it carries aria-expanded) and the row around it is the
  // same handle, so a press anywhere on the call line works. The press is stopped here so the burst's own row
  // handler and the reply box's gestures never see a fold as a click on them, and the copy button is a sibling of
  // this block rather than a child of it, so copying is not a fold.
  const callRow = e.target.closest("[data-call-fold], .call-head");
  if (callRow) {
    const call = callRow.closest(".call");
    const key = callRow.dataset.callKey || (call && call.dataset.callKey) || "";
    const body = call && call.querySelector(":scope > .call-body");
    // A press that was the end of a drag-select is a selection, not a fold: the reader who dragged across the
    // call's text gets the selection and the fold left alone. A plain click collapses the selection on mousedown,
    // so by the time it arrives here there is nothing to see.
    const sel = document.getSelection ? document.getSelection() : null;
    if (sel && !sel.isCollapsed && call && sel.containsNode && sel.containsNode(call, true)) return;
    if (body && key) {
      e.preventDefault();
      e.stopPropagation();
      const folded = !body.hidden;
      if (!folded) holdConsoleFor(callRow);
      body.hidden = folded;
      call.classList.toggle("is-folded", folded);
      const btn = call.querySelector("[data-call-fold]");
      if (btn) {
        btn.setAttribute("aria-expanded", folded ? "false" : "true");
        btn.textContent = folded ? "\u25b8" : "\u25be";
        btn.setAttribute("aria-label", `${folded ? "show" : "fold"} this call's output (${call.querySelector(".call-n")?.textContent || ""})`);
      }
      const hint = call.querySelector(".call-hint");
      if (hint) hint.hidden = !folded;
      const title = call.querySelector(".call-head");
      if (title) title.title = `${folded ? "show" : "fold"} this call's output`;
      if (folded) state.callFolded.add(key);
      else state.callFolded.delete(key);
      // One entry per call the reader ever folded; a long-lived tab should not keep every one of them forever.
      while (state.callFolded.size > 500) state.callFolded.delete(state.callFolded.values().next().value);
    }
    return;
  }
  // The console's own views, before the code-box fold: a fence's "show N lines" button, the raw toggle and focus.
  // Each is a press on ONE console but the state is the TURN's, so every copy of it (the card's and the pinned
  // strip's) moves together.
  const fenceBtn = e.target.closest("[data-md-fence]");
  if (fenceBtn) {
    e.preventDefault();
    e.stopPropagation();
    toggleConsoleFence(fenceBtn);
    return;
  }
  const rawBtn = e.target.closest("[data-md-raw]");
  if (rawBtn) {
    e.preventDefault();
    e.stopPropagation();
    toggleConsoleRaw(rawBtn);
    return;
  }
  const focusBtn = e.target.closest("[data-md-focus]");
  if (focusBtn) {
    e.preventDefault();
    e.stopPropagation();
    toggleConsoleFocus(focusBtn);
    return;
  }
  // A result box inside a burst: a tool's output, and every command card in a reply. THE WHOLE BOX IS THE HANDLE -
  // a press anywhere inside it folds or unfolds it, because the frame no longer tells the reader to click its head
  // (core/console-format.js) and a two-row body with a 20px strip of buttons above it is a card that reads as inert.
  // The head is still a real button: Tab reaches it, Enter and Space press it, and it carries aria-expanded, which
  // the one branch below keeps honest for either kind of press. The fold is remembered by key (the burst plus the
  // segment), because every rebuild replaces this markup and a box that snapped shut under the cursor would read as
  // the panel losing the click. Which book it is written in depends on the box: every box starts folded and the book
  // holds the ones that were opened; the one drawn open because the reader asked for it (data-code-inverted - the
  // whole stored text a fold note reads) is the other way round.
  const codeFold = e.target.closest("[data-code-fold]") || codeBoxHit(e);
  if (codeFold) {
    e.preventDefault();
    e.stopPropagation();
    const box = codeFold.closest(".code-box");
    const body = box && box.querySelector(".code-body");
    if (body) {
      // A clamped card (`data-code-clamp`) shows its body folded to N lines rather than shut, so its own state is
      // the class and never `hidden`: folding it back re-clamps it and the body stays on the page. Every other box
      // is the shut one it has always been, and asks `hidden` as it always did.
      const clamp = Number(box.dataset.codeClamp) || 0;
      const open = clamp ? !box.classList.contains("is-open") : body.hidden;
      // Opening this result hands the console over: the view stays on the line the reader was reading, instead of
      // sliding to the bottom of the output that just unfolded (Settings > Agent cards, off by default).
      if (open) holdConsoleFor(codeFold);
      if (clamp) {
        body.hidden = false;
        box.classList.toggle("is-clamped", !open);
      } else {
        body.hidden = !open;
      }
      box.classList.toggle("is-open", open);
      // The folded card's last preview row ends with three ASCII dots and no earlier row does: opening the card puts
      // the whole prompt back, folding it measures and marks it again (public/board/console.js holds the painter, and
      // the same one runs for every card a render path places).
      if (clamp && typeof clearCommandFoldMark === "function") {
        if (open) clearCommandFoldMark(box);
        else paintCommandFoldMark(box);
      }
      codeFold.setAttribute("aria-expanded", open ? "true" : "false");
      const caret = codeFold.querySelector(".code-caret");
      if (caret) caret.textContent = open ? "▾" : "▸";
      const key = codeFold.dataset.codeKey || "";
      const book = codeFold.dataset.codeInverted === "1" ? state.codeBoxShut : state.codeBoxOpen;
      // Boxes that start folded remember the ones opened; boxes that start open remember the ones shut.
      if (open !== (codeFold.dataset.codeInverted === "1")) book.add(key);
      else book.delete(key);
      // A long-lived tab would otherwise keep one entry per box it ever opened.
      while (book.size > 500) book.delete(book.values().next().value);
    }
    return;
  }
  // The "+ N commands" tail of a batch: before the row handler, because the button lives inside that row.
  const batchBtn = e.target.closest("[data-batch-tool]");
  if (batchBtn) {
    e.preventDefault();
    e.stopPropagation();
    void loadBatchCalls(batchBtn);
    return;
  }
  // Steer the turn that is running: the primary action while the agent is busy.
  const tgrpRow = e.target.closest("[data-tgrp-tool]");
  if (tgrpRow) {
    e.preventDefault();
    e.stopPropagation();
    const grp = tgrpRow.closest(".tgrp");
    if (grp) {
      const tool = tgrpRow.dataset.tgrpTool;
      const active = grp.dataset.filter === tool;
      const key = grp.dataset.tgrp || "";
      // Read the identity and the console BEFORE the rebuild: `grp` is detached by it, and a turn drawn twice (the
      // pinned card and its paged copy) shares every key — the lookup has to stay in the console the reader clicked.
      const gstate = grp.dataset.gstate || "";
      const scope = grp.closest("pre.job-out") || document;
      if (!active) holdConsoleFor(tgrpRow);
      rebuildToolGroup(grp, { filter: active ? "" : tool, open: !active });
      if (!active) {
        // Opening a call asks for its stored output: the live stream's preview for this tool is routinely empty,
        // and a bare "↳ patch" header is exactly the report.
        const fresh = scope.querySelector(`.tgrp[data-gstate="${CSS.escape(gstate)}"]`);
        void ensureToolStore(String(key).split("#")[0], tool, fresh);
      }
    }
    return;
  }
  const tgrpMore = e.target.closest("[data-tgrp-more]");
  if (tgrpMore) {
    e.preventDefault();
    e.stopPropagation();
    const grp = tgrpMore.closest(".tgrp");
    if (grp) {
      // "all N" while one tool is being shown clears the filter; otherwise it just folds the block.
      const filtered = Boolean(grp.dataset.filter);
      const bodyEl = grp.querySelector(".tgrp-body");
      const open = filtered || Boolean(bodyEl && bodyEl.hidden);
      const gstate = grp.dataset.gstate || "";
      const turnId = String(grp.dataset.tgrp || "").split("#")[0];
      const scope = grp.closest("pre.job-out") || document;
      if (open) holdConsoleFor(tgrpMore);
      rebuildToolGroup(grp, { filter: "", open });
      // Opening the whole run asks every tool's store, not only the one that was filtered: the reader opened this
      // to read what the calls returned.
      if (open) {
        const fresh = scope.querySelector(`.tgrp[data-gstate="${CSS.escape(gstate)}"]`);
        if (fresh) for (const tool of burstStoreTools(groupLines(fresh))) void ensureToolStore(turnId, tool, fresh);
      }
    }
    return;
  }
  const toBottom = e.target.closest("[data-to-bottom]");
  if (toBottom) {
    e.preventDefault();
    e.stopPropagation();
    const box = toBottom.closest(".out-wrap")?.querySelector("pre.job-out");
    if (box) {
      // Ask for the tail explicitly: the jump is the reader's, so the console must stop holding its old
      // position and follow the newest line again.
      pinConsole(box.dataset.out);
      setScroll(box, box.scrollHeight);
      // In the docked Chat pane (and a maximized card) the console cannot scroll: the card's session scroller does,
      // and the chip is drawn on the newest console for exactly this press. The reader's own jump re-pins it, so the
      // next streamed line follows again.
      const body = cardBodyOf(box);
      if (body) {
        // The reader's jump is a submit's equal: it arms the latch, so the next arriving turn follows too, and it
        // pins here (board/conversation.js's one writer).
        followTailEvent(body, "jump", { thread: followTailThreadOf(body) });
      }
      paintToBottom(box);
    }
    return;
  }
  const pinBtn = e.target.closest("[data-pin-thread]");
  if (pinBtn) {
    e.preventDefault();
    e.stopPropagation();
    toggleAnchorPin(pinBtn.dataset.pinThread);
    return;
  }
  const thinkBtn = e.target.closest("[data-think-thread]");
  if (thinkBtn) {
    e.preventDefault();
    e.stopPropagation();
    const thread = thinkBtn.dataset.thinkThread;
    // The card the press came from travels with the choice, so the repaint lands under the pointer even when the same
    // thread is drawn somewhere else as well.
    setThinking(thread, !thinkingOn(thread), thinkBtn.closest(".job[data-thread]"));
    return;
  }
  const subsCollect = e.target.closest("[data-subs-collect]");
  if (subsCollect) {
    e.preventDefault();
    e.stopPropagation();
    const turn = [...state.jobs.values()].find((j) => j.id === subsCollect.dataset.subsCollect);
    if (turn) void collectThread(turn);
    return;
  }
  const subsHead = e.target.closest("[data-subs-toggle]");
  if (subsHead) {
    e.preventDefault();
    e.stopPropagation();
    toggleSubs(subsHead.dataset.subsToggle);
    return;
  }
  const subRow = e.target.closest("[data-sub-console]");
  if (subRow) {
    e.preventDefault();
    e.stopPropagation();
    await toggleSubConsole(subRow.dataset.subConsole);
    return;
  }
  const steerBtn = e.target.closest("[data-steer]");
  if (steerBtn) {
    e.preventDefault();
    e.stopPropagation();
    // The same press Ctrl/Cmd+Enter makes: one function, so the button and the keystroke cannot drift apart.
    await steerFromBox(steerBtn.closest(".job")?.dataset.thread || "", steerBtn.dataset.steer, steerBtn);
    return;
  }
  const btn = e.target.closest(".btn-cancel");
  if (!btn) return;
  btn.disabled = true;
  try {
    await apiFetch("/api/jobs/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: btn.dataset.id }) });
  } catch {
    btn.disabled = false;
  }
}
