// THE JOB STORE'S RESTORE HALF: load() and revive(), out of lib/jobs.js.
//
// load() reads the store file back and decides what each card is owed after a restart. A live card WITH a run id
// comes back UNKNOWN (queue row 1207): the run lives in the gateway and only the gateway can say whether it is
// alive, so the card is neither running nor written off until `reconcileRestored()` asks, and `settleRestoredRun()`
// is the one writer that resolves it - `running` for a run the gateway still holds, `interrupted` with the reason
// for one it answers as unknown or gone, `unknown` again for a read that could not reach the gateway. A live card
// with no run id keeps the immediate write-off, because there is nothing to ask. Every id, line id and stat the
// store carried is restored on the way in.
//
// revive() puts a Hermes session back on the board after the panel lost its record - a reset store, a close, a
// fresh clone. The session never needed reviving; what was lost was the card pointing at it.
//
// Both methods reached their module-level names through lib/jobs.js, which a method module cannot import: the
// heritage clause `class Jobs extends JobsRestore` reads this module's binding while both are evaluated, so an
// import back is an eager cycle rather than an inert one. The counter and the predicate therefore had to have
// owners first, and they do - lib/line-seq.js holds foldLineSeq/nextLineSeq and lib/live-status.js holds
// isLiveJobStatus. Neither is re-declared and neither is closed over here.
//
// Everything else these two read is a field or a method on `this`, reached through the heritage chain:
// Jobs (lib/jobs.js) extends JobsRestore (here) extends JobsControl (control.js) extends JobsPersist (persist.js)
// extends JobsTreeRecord (tree-record.js). A base class may call a method a subclass defines, and every one of
// these is invoked on a Jobs instance at run time, so fillStats, measureTree, clarifyHistory, firstOfThread,
// todoTailFor, saveLabels, emit, emitJobs and summary all still land.

import { existsSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { foldLineSeq, nextLineSeq } from "../line-seq.js";
import { isLiveJobStatus, UNKNOWN_JOB_STATUS } from "../live-status.js";
import { lastSeenIso } from "../hermes-runtime.js";
import { JobsControl } from "./control.js";

// How long the record's own boot settle waits for the caller's reconcile to go first (queue row 1697). One beat, not
// a timeout: the panel's server asks at listen and is the better-placed asker, and this pass only has to cover the
// boots where that ask never happens (the gateway is not up yet, so the server returns before its reconcile). Long
// enough for a local reconcile over a reachable gateway (milliseconds, plus the probe it makes), short enough that a
// reader never sees a stuck chip for it.
const BOOT_SETTLE_DELAY_MS = 1500;

export class JobsRestore extends JobsControl {
  // ---- persistence ---------------------------------------------------------------------
  load() {
    this.loadCards();
    // A RUN THE STORE LOST IS STILL A RUN (queue row 1265). Every ledger entry with no card comes back as an
    // `unknown` card, so the board's own list - and every check that reads it - keeps naming the tree a live run is
    // in. The boot reconcile then asks the runs API about the card and either re-attaches it (alive) or records its
    // ending (gone or terminal). A panel whose jobs.json is missing entirely still takes this path: the ledger is the
    // file that survives the store's own write.
    this.restoreHeldRuns();
    // WHICH CARDS ARE THE RECORD'S OWN (queue row 1714). The pass below is a BOOT question: it asks the gateway
    // about the cards this store just restored, and it fires on a timer a beat after the panel comes up. A card
    // created in this process after that snapshot is not a boot question at all - it has its own `follow()` and the
    // orphan sweep - and asking about it was a second writer racing that follow: on 2026-12-31 a run whose events
    // answered 404 was adopted by this pass while its own stream handler was still in its bounded re-read, so the
    // card settled without the salvage and without the `resolvedWithoutStream` mark the follow path writes.
    this.bootCards = new Set([...this.jobs.keys()].map((id) => String(id)));
    // THE SETTLE THE RECORD OWES ITS OWN RUNS, fired here and not from the server's listen callback (queue row
    // 1697). Everything above has just decided that each card the store called live is now a QUESTION (`unknown`,
    // `awaitingGateway`), and this is the one place that knows the record exists. It runs even when the server's
    // probe finds the gateway down - where the server returns before its reconcile and every restored card would
    // otherwise sit unresolved with nothing said about why.
    //
    // IT WAITS ONE BEAT SO THE CALLER'S OWN RECONCILE GOES FIRST. The panel's server asks at listen
    // (`reconcileRestored`), and it is the better-placed asker: it knows the gateway's capabilities and it wakes the
    // assistant once with what it found. This pass is the BACKSTOP for the boots where that never happens, so it
    // gives the caller a moment and then asks only about cards still waiting for an answer (the single-flight
    // `reconciling` makes the overlap harmless if the beat was not long enough). `unref` on purpose: a boot must
    // never be held open by a question, and a process that exits first has nothing to settle.
    if (this.bootSettle !== false && this.config?.bootSettle !== false) {
      const stated = Number(this.config?.bootSettleDelayMs);
      const delayMs = Number.isFinite(stated) ? Math.max(0, stated) : BOOT_SETTLE_DELAY_MS;
      const timer = setTimeout(() => {
        void this.settleBootRuns({ reason: "boot" }).catch((e) =>
          this.onLog(`boot settle: the pass failed (${String((e && e.message) || e).split("\n")[0]}) - the orphan sweep asks again`),
        );
      }, delayMs);
      timer.unref?.();
    }
  }

  loadCards() {
    if (!this.storePath || !existsSync(this.storePath)) return;
    try {
      const saved = JSON.parse(readFileSync(this.storePath, "utf8"));
      const restored = [];
      for (const j of saved.jobs || []) {
        // A run lives in the gateway, not in this process, so a panel restart does not necessarily
        // mean the agent stopped — and until this panel asks, it does not know. A card that was live
        // with a run id therefore comes back UNKNOWN, not running: writing it `interrupted` here was the
        // panel claiming an ending nobody had reported, and one restart put that word over three runs
        // the gateway was still executing. Stamping it `running` was the same guess in the other
        // direction, and it was the one that hurt (queue row 1207): at the 00:34:14Z restart four runs
        // the gateway had killed at 21:17-21:33 came back `running` with 182-198 minute ages, held
        // their trees against every SPAWN and fed the long-run watchdog; one card (06d9c105) read
        // `running` for 49 hours with nothing executing it. `unknown` is the honest word for "this
        // panel has not been told": it holds no tree and counts as no run, and `reconcileRestored()`
        // asks the run's own endpoint and resolves it three ways - `running` for a run the gateway
        // still holds, `interrupted` with the reason for one it answers as unknown or gone, and
        // `unknown` again, retryable, for a read that could not reach the gateway. `settleRestoredRun()`
        // is the only thing allowed to leave the word or replace it.
        // A live card with NO run id is the one case that cannot be asked about: the POST never became
        // a run (or the 429 hold never sent one), so it keeps the old, immediate write-off.
        if (isLiveJobStatus(j.status) && j.runId) {
          j.status = UNKNOWN_JOB_STATUS;
          j.restoredLive = true;
          // The pending marker the boot reconcile, the orphan sweep and the manual chip all read. It is
          // persisted, so a second death before the answer does not lose the fact that this card is owed one.
          j.awaitingGateway = true;
          // Any answer a previous process recorded is about a run id that process was watching; this one
          // asks for itself, so the old reading is dropped rather than inherited.
          j.liveness = null;
          // …AND SO IS EVERY STAMP THAT GATES THE ASKING (queue row 1697). The rule above is written for `liveness`
          // and it was true of the flags beside it as well: `reconciled`, `runGone`, `reattached`, `streamGone` and
          // the two answer counters are all records of a PREVIOUS process's asking, and the boot reconcile skips a
          // card carrying `reconciled` while its own candidate filter never asks one carrying `runGone`. A card that
          // was once re-attached, or once answered 404 and then came back, therefore crossed a bounce with those
          // stamps set and no later pass would ask about its run again - the card read `running` with a frozen
          // console (a persisted `streamGone` even suppresses the line that arms the poller) and every repair door
          // refused it. A new process has heard nothing, so it asks.
          j.reconciled = false;
          j.runGone = false;
          j.reattached = false;
          j.streamGone = false;
          j.streamMode = null;
          j.unknownAnswers = null;
          j.unclaimedAnswers = null;
          j.bootSettledAt = null;
          // The run's own clock was never stopped, and a live card has no completion: an older store may
          // carry the wording a previous build wrote here, which is a guess the ask is about to replace.
          j.endedAt = null;
          if (/^the panel restarted while this was running/.test(String(j.error || ""))) j.error = "";
          if (j.completion?.word === "interrupted") j.completion = null;
          j.outcome = null;
        } else if (j.status === "running" || j.status === "starting" || j.status === "waiting") {
          const wasHeld = j.status === "waiting";
          j.status = "interrupted";
          j.error = j.error || (wasHeld
            ? "the panel restarted while this turn was held waiting for a run slot (HTTP 429 — the gateway was at its concurrent-run cap)"
            : `the panel restarted while this was running${j.runId ? ` (run ${j.runId} may still be live in the gateway)` : ""}`);
          // The turn's clock has to stop where this panel last saw it work. With no end it counted from
          // `startedAt` to now on every repaint: a turn cut off at 03:09 still drew "interrupted · 79m22s" at
          // 04:17, and the number grew while the reader watched it.
          j.endedAt = j.endedAt || lastSeenIso(j);
          // What this process INHERITED as a live turn. `stopStaleRuns` asks for a stop on the ones whose run
          // belongs to a gateway that is no longer running, and it must not touch a card created here.
          j.restoredLive = true;
          restored.push(j);
        }
        j.waiting = null;
        j.cancelRequested = false;
        j.child = null;
        j.timer = null;
        j.poller = null;
        // Older store files carry the run object on result lines as `json`. Nothing reads it, and it was the only
        // JSON that reached the browser inside the console, so drop it on the way in.
        for (const l of j.lines || []) if (l && "json" in l) delete l.json;
        this.jobs.set(j.id, j);
        this.fillStats(j); // a card from before the strip existed still has its numbers in the store
        for (const l of j.lines || []) foldLineSeq(l.lid);
      }
      // A turn a restart cut off still has to be able to say what it left behind: its completion is built
      // from what the panel last saw, and rebuilt if the run turns out to have finished on its own.
      for (const j of restored) void this.measureTree(j);
      // A question the history still calls open can only stay open while the turn that asked it is still here with
      // that same prompt parked. A restart mid-question, or a turn the store no longer holds, otherwise left a row
      // saying "unanswered" about a card nobody can answer; this closes each one with the word it can defend.
      this.clarifyHistory.reconcile([...this.jobs.values()]);
      this.onLog(`restored ${this.jobs.size} job(s) from ${this.storePath}`);
    } catch (e) {
      this.onLog(`could not read ${this.storePath}: ${String((e && e.message) || e)}`);
    }
  }

  // A CARD THE STORE LOST, REBUILT FROM THE RUN LEDGER (queue row 1265). The ledger is written before the card is
  // emitted and survives a store that never got its snapshot, so a boot can find a run the board has no card for. The
  // card rebuilt here is deliberately the THIRD STATE (`unknown`, queue row 1207): this panel has not asked the
  // gateway about the run yet, and the boot reconcile is what asks. It holds no tree by itself, which is why the cut
  // and the pre-flight read the ledger directly as well; what it buys is that the board's own list stops dropping a
  // live run, so the tree draws as an agent's tree instead of as free.
  //
  // Nothing is invented: the prompt says the card was rebuilt, the run id, thread, tree and branch are the entry's own
  // fields, and `restoredFromLedger` records the rebuild so a later reader can tell this card from one the store kept.
  restoreHeldRuns() {
    const held = this.runLedger?.entries?.() || [];
    if (!held.length) return 0;
    let made = 0;
    for (const entry of held) {
      const runId = String(entry.runId || "").trim();
      if (!runId) continue;
      const known = [...this.jobs.values()].some((j) => String(j.runId || "") === runId);
      if (known) continue;
      const wanted = String(entry.jobId || "").trim();
      const id = wanted && !this.jobs.has(wanted) ? wanted : randomUUID().slice(0, 8);
      const at = String(entry.at || new Date().toISOString());
      const tree = String(entry.tree || "").trim() || null;
      const thread = String(entry.thread || entry.session || "").trim() || `wtgui-${id}`;
      const card = {
        id,
        thread,
        sessionId: String(entry.session || entry.thread || "").trim() || null,
        turn: 1,
        prompt: `(this card was rebuilt from the run ledger: run ${runId}${tree ? ` in ${tree}` : ""} had no record in the job store)`,
        title: String(entry.title || "").trim() || null,
        assistant: entry.assistant === true,
        assistantId: entry.assistantId ? String(entry.assistantId) : null,
        cwd: tree,
        worktreePath: tree,
        ownerPath: tree,
        projectPath: String(entry.projectPath || "").trim() || null,
        branch: String(entry.branch || "").trim() || null,
        queueRow: Number(entry.queueRow) > 0 ? Number(entry.queueRow) : null,
        runId,
        status: UNKNOWN_JOB_STATUS,
        awaitingGateway: true,
        restoredLive: true,
        restoredFromLedger: { at: new Date().toISOString(), runId, entryAt: at },
        gateway: entry.gateway || null,
        gatewayPid: entry.gatewayPid ?? null,
        gatewayStart: entry.gatewayStart ?? null,
        startedAt: at,
        endedAt: null,
        exitCode: null,
        existing: Boolean(tree),
        artifacts: [],
        attachments: [],
        lines: [],
      };
      this.jobs.set(id, card);
      made += 1;
      this.onLog(`run ledger: run ${runId}${tree ? ` in ${tree}` : ""} had no card in the store; rebuilt as unknown until the gateway answers`);
    }
    if (made) this.schedulePersist();
    return made;
  }

  // Bring a Hermes session back onto the board after the panel lost its record — a reset store, a
  // `✕`, a fresh clone. The session itself never needed reviving: it lives in the gateway, and what
  // the panel lost was the card pointing at it. One record carrying the thread is enough for the
  // reply path (`firstOfThread`) to continue the real conversation, so this deliberately does NOT
  // import a transcript: the tail is shown as history, everything older stays in the gateway.
  revive({ thread, ownerPath, projectPath, cwd, title, prompt, tail, at } = {}) {
    const id = String(thread || "").trim();
    if (!id) return { ok: false, code: "no_session", error: "a session id is required" };
    if (this.firstOfThread(id)) return { ok: false, code: "already", error: "that session is already on the board" };
    const when = at && Number.isFinite(Number(at)) ? new Date(Number(at)).toISOString() : new Date().toISOString();
    const dir = cwd ? String(cwd).replace(/\\/g, "/").replace(/\/+$/, "") : null;
    const said = (role) => [...(tail || [])].reverse().find((m) => m.role === role && m.text)?.text || null;
    const j = {
      id: randomUUID().slice(0, 8),
      thread: id,
      turn: 1,
      replyTo: null,
      reply: false,
      existing: true,
      // The question it was asked, so the card is recognisable at a glance rather than an empty shell.
      prompt: String(prompt || said("user") || title || `revived session ${id.slice(0, 14)}`).slice(0, 2000),
      yolo: false,
      model: null,
      status: "done",
      runId: null,
      lines: [
        {
          kind: "dim",
          text: `revived from the Hermes session store — the conversation itself is in the gateway, so a reply continues it where it stopped${title ? ` · ${title}` : ""}`,
        },
      ],
      artifacts: [],
      worktree: null,
      cwd: dir,
      sessionId: id,
      startedAt: when,
      endedAt: when,
      exitCode: null,
      fatal: null,
      worktreePath: dir,
      ownerPath: ownerPath ? String(ownerPath).replace(/\\/g, "/").replace(/\/+$/, "") : null,
      ownerPending: false,
      projectPath: projectPath || null,
      maxTurns: null,
      budget: null,
      tokens: null,
      durationMs: null,
      error: null,
      timer: null,
      revived: true,
    };
    const last = said("assistant");
    if (last) j.lines.push({ kind: "text", text: last });
    // A revive is a thread coming back to a tree it left: the card carries the tree's TODO list — the same block a
    // new brief is handed — so the reader sees what is still open before they reply, and the next turn is handed it
    // again by create(). The list is keyed on the ROW, so it outlives the panel, the card and the thread.
    const todoCarried = this.todoTailFor(j);
    if (todoCarried) j.lines.push({ kind: "dim", text: `⇢ the worktree's TODO list, handed to this thread:${todoCarried}` });
    for (const l of j.lines) {
      l.lid = nextLineSeq();
      l.at = when;
    }
    this.jobs.set(j.id, j);
    if (title) this.labels.set(id, String(title).replace(/\s+/g, " ").trim().slice(0, 80));
    this.saveLabels();
    // A thread nobody has a card for means renderConversation() has no element to update, so it
    // falls back to a full render — which is what puts this card under the row that owns it.
    this.emit(j);
    this.emitJobs();
    return { ok: true, job: this.summary(j) };
  }
}
