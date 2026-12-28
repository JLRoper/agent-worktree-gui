// The assistant's contract with the reader: every knob it can set, the rule table the page renders, and the
// one place that decides what a valid setting is.
//
// Nothing here reads state, opens a file or looks at a job. The constructor runs `stripConfig` over the
// config file's `assistant` block, `load`/`setSettings` run `pickSettings`/`pickRules` over what is on disk
// or on the wire, and `state()` hands `ruleDefs`/`escalations`/`autonomy`/`spawnModes` to the page. A knob's
// bounds, its default and the words the page uses for it are one decision, so they live in one file.
//
// This module imports nothing on purpose: every clamp below is arithmetic. lib/assistant.js imports these
// names back and re-exports the four the page and the harnesses read directly.

// Rule ids, the one-line description the page shows, and the escalation each one starts at.
//   log    journal only - the page never shows it
//   alert  the assistant's badge and alerts list
//   wake   alert, plus the assistant is handed a digest and asked what it thinks (rate limited)
//   act    wake, and the assistant may send a reply when it produces one (still gated by autonomy)
export const RULE_DEFS = {
  // A LOOP SHIPS AT WAKE. The default used to be `alert`, and row #904 measured what that cost: a worker
  // called patch twelve times with the same input, the board drew the loop, and the owning assistant was told
  // only because the Director read the board itself. A looping worker spends its whole budget, and the one
  // moment the loop is worth a decision is while the run is still going. The rule stays a rule: a reader who
  // sets it to `log` or `alert` gets the old silence, and `lib/loop-wake.js` is what the wake carries.
  loop: { label: "Same call repeating", hint: "the same tool with the same input, over and over in one turn - the wake names the tool, the repeat count and the argument, and says whether anything was written or committed since the loop began", default: "wake" },
  errorloop: { label: "Same error repeating", hint: "identical failing output several times in one turn", default: "alert" },
  quiet: { label: "No new output", hint: "a running turn has produced nothing for a while - a long build looks the same, so this is quiet by default", default: "log" },
  // THE HOST ITSELF, NOT A RUN (queue row 1570). `quiet` is a turn that has produced nothing; `stranded` is a card
  // nobody can move; this is the PANEL not running at all, which no rule could see before because every rule is
  // evaluated BY the loop that stopped. Measured 2026-12-28: the board was dark from 08:18:42Z to 13:01:08Z, the
  // sampler wrote `event loop pause classified system-sleep: wall 16820665ms, monotonic 16820812ms, uptime 66379s,
  // cpu 0%, activity idle` at 13:00:58, and every rule was silent - the darkness was found by a person, and it was
  // the third dark that week. The classifier already knew; nothing carried its verdict to the board.
  //
  // It ships at `wake` because the reader asked for it by name, and it is an EVENT (not in SWEEP_WAKE_RULES): a
  // suspend is one fact with no second chance, so the hour's budget may not drop it. The threshold that decides
  // "worth a turn" is SLEEP_GAP_WAKE_MS below; the classifier's own 15 s floor is about LABELLING a pause, not
  // about spending a turn on it.
  sleepgap: { label: "Host slept", hint: "the panel's own sampler came back from a suspend longer than the threshold - the host slept, the panel did not block, and no rule ran across the gap", default: "wake" },
  // THE MACHINE WATCHDOG'S OWN VERDICT (queue row 1574). `sleepgap` is the host sleeping and `quiet` is a turn
  // that has gone silent; this is the scheduled task AgentWorktreeGui_PanelWatchdog reporting that the panel's
  // event loop did not tick at all - the one fact no rule inside the panel can produce, because the task is the
  // only reader outside it. Row 1572 landed the check and its exit code and said the rest plainly: the log line
  // and the task result are honest, but someone still has to look. Three boards in 2026-12 were dark for 15h 44m,
  // 23h 13m and 4h 42m and every one was found by a person, so the check's Last Result now travels the wake path
  // every other rule uses (lib/watchdog-result.js `pollWatchdogResult`).
  //
  // It ships at `wake` and it is an EVENT, not in SWEEP_WAKE_RULES: a failed pass is one fact with no second
  // chance (the next pass overwrites it), and the whole point is that it must not be the thing the hour's budget
  // drops. What stops it flapping is in the rule, not here: one read per task cycle, and a failure seen while this
  // panel is up has to be seen twice before a turn is spent - a pass that ran before the boot needs no second look.
  watchdogresult: { label: "Panel watchdog failed", hint: "the scheduled task that proves the panel's event loop ticks recorded a non-zero Last Result - the wake carries the code and the check's last log line, so the freeze that nobody was told about arrives as a card; nothing restarts the panel, so the decision stays with you", default: "wake" },
  // NOT THE SAME AS QUIET, and that is the whole point of the rule. `quiet` says the stream has gone silent and a
  // long build looks exactly like this - a fact, not a verdict. `stranded` says the silence has been PROVED to be a
  // dead end: the card is waiting on a person while the gateway holds no matching control (`lib/jobs.js
  // sweepStrandedRuns`), so nothing on either side will ever move it. Measured 2026-12-07: an approval rebuilt from a
  // run's pending control, answered from the panel, /api/approvals empty, the run still waiting - and the board
  // reported it as "quiet" for the rest of the hour. It ships at `alert` because the reader has to go and stop it; the
  // alert names the tree so the card and the tree can be found from the alert alone.
  //
  // It is deliberately NOT in SWEEP_WAKE_RULES: that list is the pinned budgeted class (its own test holds it to the
  // eleven conditions), and a kind outside it is an EVENT - admitted even in a spent hour. A stranded run is news the
  // reader has to act on, so erring toward "never droppable" is the safe direction for it; nobody turns it to `wake`
  // by accident, and a reader who does still never loses the alert to a budget.
  stranded: { label: "Stranded run", hint: "a live run's card is waiting on a person while the gateway holds nothing it could be waiting for - nothing will move it, so the alert names its tree and the way out is a stop", default: "alert" },
  approval: { label: "Parked on approval", hint: "a flagged command has been waiting on you for longer than the threshold", default: "alert" },
  question: { label: "Worker asked you something", hint: "a turn parked on the clarify tool, or ended on a question in prose — answered from a standing rule when one fits, drafted, or left for you", default: "alert" },
  noevidence: { label: "Done with no evidence", hint: "an implementation-sounding turn finished without touching a file and without a deliverable", default: "log" },
  collision: { label: "Two agents in one tree", hint: "two live turns share a worktree", default: "alert" },
  context: { label: "Context nearly full", hint: "a live turn is close to its context ceiling", default: "log" },
  repeat: { label: "Same failure across turns", hint: "a thread has come back to the same failure in consecutive turns — a reply or a steer that did not change the outcome", default: "alert" },
  leftover: { label: "Uncommitted work in a finished tree", hint: "a worker ended and its worktree still holds modified or untracked files and no live run holds it — commits not on main are the normal state until you merge them, so they are context, not a trigger", default: "alert" },
  child: { label: "Subagent with no activity", hint: "a delegated child has written nothing for a while — say \"no activity\", never \"hung\": a long tool call looks the same", default: "alert" },
  // Alert, not wake, on purpose: a panel restart rewrites every running job as `interrupted` in one pass, and the
  // panel's own restart wake (`wakeAfterRestart`) already carries that news once. This rule is an event, so the
  // hourly budget does not touch it; a reader who wants the assistant's opinion on each cut-off run raises the rule
  // itself in Settings.
  interrupted: { label: "Turn ended interrupted", hint: "a turn stopped without finishing — usually a panel restart; check whether its work is already committed or merged before reviving it", default: "alert" },
  // The board's default notice, and the reason this rule exists at all: a run that ended `done` used to change only
  // its row. Nothing looked at it — the assistant woke on watches and on restart/loop/quiet/question, never on a
  // clean completion — so a branch that was ready to land sat unlanded until the reader happened to ask. It ships at
  // `wake`; the failed half is its own rule (`exited`) because a failure needs a different judgement, and the reader
  // can tune the two apart. The noise this could become is what the settle path's guardrails are for — no wake for
  // the assistant's own runs, one wake for however many runs settle together, and none at all for a thread a watch
  // already covers (see `noteSettle` in lib/assistant.js).
  settle: { label: "Run settled", hint: "a worker's run ended done and no watch covers its thread — the wake carries its final message and what its tree holds, so you can judge whether the branch is ready to land", default: "wake" },
  // The QUEUE's own rule, and it sits beside the settle because it is the same finish seen from the other side.
  // `settle` answers "is this branch ready to land"; this one answers "does the row that run carried now read
  // true" — a run could end `done` while its queue row still read `running`, or land a queued row's work without
  // ever closing the row, until a human read the tab. It ships at `wake` for the same reason the settle does.
  //
  // Its two triggers are the settle (a run that carried a row of THIS assistant's queue finished successfully) and
  // an idle failsafe (every run of that assistant quiet for `queueIdleMinutes`, default 30, 0 disables). Both carry
  // the same four-check sweep prompt (lib/assistant.js `queueSweepChecklist`): an unconstrained "mind the queue"
  // wake becomes a vibe, so the wake hands over the same list every time. De-duplicated on the settle's job id,
  // and it never becomes a second turn on a live thread — the wake queues behind the running one.
  queuesweep: { label: "Queue sweep", hint: "a run that carried a row of your queue settled, or every run of yours has been idle past the failsafe window - the wake is the four checks plus the wave rule: running rows against /api/jobs, queued rows against main, parked rows against their named blocker, a wave's next queued card once nothing of the wave runs, and that wave's auto switch deciding only the NEXT wave (on opens and starts its first card, off surfaces it and starts nothing, a next wave with no cards is named); then start what can be started or say the queue is clean", default: "wake" },
  // The card's EXITED chip is a `failed` run, and this is that run's own rule rather than a branch of `settle`: a
  // failure needs its thread's next turn, and the threshold under it is what lets a repair turn take the failure
  // over before the assistant is woken. It ships at `wake` for the same reason `settle` does — a failed run with no
  // watch is the board's news. The detector keys off the run's status, never the page's DOM (see `checkExit`), and
  // one terminal key is one wake.
  exited: { label: "Run exited", hint: "a worker's run ended failed — the card's EXITED chip — and no newer run on its thread has taken it over; the wake carries its final message and what its tree holds", default: "wake" },
  // A watch is the reader explicitly asking to be told; an alert alone is a notice nobody reads. A watch that
  // expires or finishes therefore wakes the assistant by default, which then reports what it sees.
  watch: { label: "Watch finished or overdue", hint: "something you asked the assistant to keep an eye on has finished or run past its deadline", default: "wake" },
  // The two halves of "a SPAWN line has to become something". Both ship at `alert`: the strip above the board
  // is what makes them impossible to miss, and an alert lands in the digest the next turn reads — a wake
  // default for four cards in one evening would spend the whole hourly budget on one quiet stretch. Raise
  // either to `wake` in Settings when a lost line is worth the assistant's own opinion.
  spawnidle: { label: "Spawn card not clicked", hint: "the assistant proposed a worker and the card has waited two minutes for a click — nothing runs until you press Start, and an unclicked card is not a started worker", default: "alert" },
  spawnlost: { label: "Lost SPAWN line", hint: "a turn wrote a SPAWN line and neither a worker nor a card appeared for it within two minutes — the failure the charter lists as unexplained", default: "alert" },
  // THE LINE THAT BECAME NOTHING, SAID AT THE MOMENT IT DIED (queue row 1100). `spawnlost` above is the two-minute
  // sweep; this is the same loss told to the author at once, with the parser's own reason and the row, so the line is
  // rewritten in the next reply instead of meeting a digest hours later. It ships at `wake` for that reason, and it
  // is an EVENT, not a sweep, so the hourly budget cannot drop it.
  "spawn-dropped": { label: "SPAWN line not carried out", hint: "a SPAWN-family line could not be parsed, or parsed and did not start the run it named - the wake carries the line, the reason and the row so the corrected line can be written in the next reply", default: "wake" },
};

// Which rules are SWEEPS — conditions the 5 s sentry polls, and the only wakes the hourly budget may
// refuse. Everything else (approval, question, settle, exited, watch, interrupted, complete, resume,
// restart, or no rule at all) is an EVENT and is never refused. Written as the sweeps on purpose: a new
// rule defaults to event, so a rule added later cannot silently become droppable.
export const SWEEP_WAKE_RULES = new Set([
  "quiet", "loop", "errorloop", "leftover", "repeat", "child",
  "noevidence", "context", "collision", "spawnidle", "spawnlost",
]);

// When a parked question is ASKED AGAIN. A run parked on `clarify` emits nothing: no event, no turn to
// end, so a question nobody answered stays exactly as it was — the one waiting state on the board that
// is invisible by its own silence. The sentry re-asks the reader on its own clock: the first repeat an
// hour after the question parked, then once an hour while it stays unanswered.
//
// The interval is measured from the LAST ask (the question's own `at` for the first one), not from the
// last sweep: a re-ask is a fact about the question, and the 5 s sentry must not turn one hour into
// three hundred reminders. The counters live on the wait (`reasks`, `lastAskedAt`) and on its alert
// (`asks`), so a restart neither loses the schedule nor resets the count the reader saw.
export const CLARIFY_REASK_AFTER_MS = 60 * 60_000;
export const CLARIFY_REASK_EVERY_MS = 60 * 60_000;

// HOW LONG A SUSPEND HAS TO BE BEFORE THE BOARD OWES THE READER A SENTENCE.
//
// The sampler labels any zero-CPU, idle gap of 15 s or more `system-sleep` (lib/loop-lag.js LOOP_SUSPEND_MIN_MS),
// and that number is about NAMING a pause correctly. A wake is a turn, and a turn costs tokens and a thread, so the
// bar for spending one is different: five minutes is the first moment the board has already failed to say something
// it is otherwise built to say. `quietSeconds` (240 s) is the window a live turn may be silent before the board
// files its own notice, so at five minutes a silence nobody filed already exists; the default sentry pass is 5 s, so
// five minutes is sixty passes that did not happen; and the queue sweep's own failsafe (30 minutes) has missed a
// sixth of its clock. Below five minutes a suspend is indistinguishable in cost terms from a slow disk, an AV scan
// or a laptop lid, and a wake for each of those is noise the reader would turn off inside a week. Every measured
// dark is far above it (4h 42m, 15h 44m, 23h 13m), so this default would have caught all three.
//
// A READER-SET KNOB IS THE NATURAL NEXT STEP, not a quiet-hours exception: this is an EVENT and the darkness it
// reports is exactly the kind that happens overnight, so suppressing it at night would recreate the silence the
// row exists to end. A `sleepGapSeconds` knob belongs in SETTINGS_SCOPE's watchdog tier when it proves noisy, with
// the same bound shape as `quietSeconds`; the constant is the working default until a reader asks for the bar.
export const SLEEP_GAP_WAKE_MS = 5 * 60_000;

// What to ask the assistant for when a rule wakes it. "Say what you make of it" produced replies that restated
// the alert; each rule now carries the one thing worth doing about it.
export const WAKE_HINTS = {
  watch: "look at that worker's latest output: if it is still moving say what it is doing, if it has finished say how it ended, and if it looks stuck say what you would steer it with.",
  loop: "say what it is repeating and what you would change; a TO line drafts the steer.",
  errorloop: "say what the failure is and what you would try; a TO line drafts the steer.",
  approval: "say what the command does in one line. Do not answer the approval — that stays on the agent's own card.",
  question: "draft the answer with TO only if your rules or notes cover it; otherwise say what you would send.",
  collision: "say which tree they share and which one you would move.",
  restart: "say where each interrupted run had got to and whether its work still needs picking up.",
  quiet: "say whether it looks stalled or just slow, and what you would check.",
  // The host's own gap. The turn has just come back and the board is older than its own clocks, so the errand is a
  // read, not a restatement: what the gap was, what it cost, and what needs picking up now.
  sleepgap: "say what the gap was in wall and monotonic terms and what did not run across it - sentry passes, watch deadlines, queue sweeps, live runs nobody read - then read the board once before starting anything: name what has to be revived, re-queued or re-watched, and say plainly if the board came back clean.",
  // The machine watchdog's one thing. The card already carries the code and the log line; the turn's job is to say
  // what the panel was doing when the pass failed, and NOT to restart anything: row 1571 left that with the reader.
  watchdogresult: "say what the code and the log line mean for the board - whether the panel was frozen, unreachable or refused to run, what it was serving before and after, and which runs and rows were left unread across it. Do not restart the panel or re-register the task, and if the answer is that a person has to look, say that plainly.",
  stranded: "say what the run was waiting for and that the gateway no longer holds it, then stop it through POST /api/jobs/stop with the card's id - the tree it names is released by that stop, and nothing else will move the run.",
  context: "say whether it is worth finishing this turn or starting a fresh one.",
  noevidence: "say what evidence is missing and what you would ask the worker for.",
  repeat: "say what keeps failing and what you would change; a TO line drafts the steer, and if the fix belongs somewhere else, SPAWN a worker for it.",
  leftover: "say what is left in that tree and what you would do with it — commit it, merge it, or drop it; SPAWN IN that directory starts a worker on it if it needs finishing.",
  child: "say what the child was doing and whether you would wait or have its parent called off; you cannot reach a child directly, only through its parent.",
  interrupted: "say whether that turn's work is already committed or merged, and whether the thread needs its one resume; a TO line drafts the revive.",
  // The default settle notice. The reader's complaint it answers is landed-ready work sitting unlanded, so the one
  // thing worth doing is the landing judgement — not a restatement of the completion payload under it.
  settle: "judge whether that branch is ready to land: what its final message claims, what its tree actually holds (commits on its branch, files still dirty), and whether it needs a merge, a fix or another turn. Say which, and ask for the push and PR if the answer is the push and the PR.",
  // The sweep's one thing. The four checks themselves are appended to the wake text by `queueSweepChecklist` — this
  // is the instruction that points at them, kept short so the checklist is what the turn reads.
  queuesweep: "sweep your queue before anything else: the four checks are appended below, in the order they have to be done, and the sweep is not finished until it ends in a start or a plain \"the queue is clean\".",
  // A CAP PARK's one thing. It is the one wait in a row with no world-state that could release it, and the reader
  // decided it must not be silent: the row parks, and this wake says what the cap was, what each stage's visit count
  // was and what the last verdict said, so the answer (release the cap, or end the loop) can be made now.
  pipelinecap: "a pipeline row stopped at its loop's cap — read the cap, the visit counts and the last verdict in the line, then say which it needs: a pipeline-release {release: \"cap\"} to let the loop go on, or an end to the work. Do not send the release yourself unless your rules or notes say the loop should continue.",
  // The EXITED rule's one thing: a failed run is not finished work, so do not judge it as ready to land. Say what
  // it died on and whether the thread needs its next turn.
  exited: "say what that run failed on — its exit status, its final message, and what its tree holds — and what you would try next; a TO line drafts the steer. A repair turn on the same thread is a new run, not a second wake, so do not report this one again.",
  // The Director's standing wake. It is not a rule the reader can tune: the interval in the profile is the timer,
  // and the wake's whole point is the three cross-queue conditions the charter lists. The hint says what to do
  // rather than what to think, because a cadence turn that only muses is a pass that did nothing.
  cadence: "read every assistant's queue in the briefing, then act on the three conditions the charter names — a running row whose thread has no live job, a row parked for more than an hour, and a queued row nobody has started. File the row with the assistant that owns the tree or the work (QUEUE <assistant> | <what to do>), or message that assistant (MESSAGE <assistant> | <what it needs to know>), and say which assistant you chose and why. Never SPAWN, never write a TO line to a worker, and never start an agent yourself. If every queue is clean, say so in one line and stop.",
  // The DAILY CLOCK's look (queue row 1112). Deliberately NOT in SWEEP_WAKE_RULES: the reader asked for this
  // look once a day, so the hour's budget may not refuse it and no rule level gates it - and the sentry calls
  // the wake path directly (`Assistant#checkWakeTimes`), so there is no level to read. The instruction points
  // at the queue, because "reset the interval to the floor and look now" is the whole errand.
  wakeclock: "the daily clock's look: your queue is due a read right now - every open row, in the queuesweep order (running rows against /api/jobs, queued rows against main, parked rows against their named blocker) - and the look is not finished until it ends in a start or a plain \"the queue is clean\".",
  // Both spawn watchdogs. Neither asks for a worker: the card is the reader's click, so the assistant's job is
  // to say which one is waiting and what it would start, and never to start it.
  spawnidle: "say which card is waiting and what it would start. Do not start it and do not write another SPAWN line for the same work — spawn cards are confirmed by the reader's click, and a second card is a second card.",
  spawnlost: "say what the lost line asked for and whether it is still wanted; re-issue it as ONE SPAWN line if it is. Nothing was started, so do not tell the reader a worker exists.",
  // Not a rule of its own: this hint rides with the ask the reader queues by pressing the COMPLETE chip on a finished card
  // (`askAboutComplete`). It is the one thing worth doing about that press, in the assistant's own terms.
  complete: "judge the claim on the evidence — the commits really on main, the PR's state, what the report says it proved and what it admits it did not — not on the agent saying done; then say what is still owed to that worktree and who owns it.",
};

export const ESCALATIONS = ["log", "alert", "wake", "act"];
export const AUTONOMY = ["draft", "auto-safe", "auto"];
export const SPAWN_MODES = ["off", "ask", "auto"];
// How the assistant's pane is drawn: the docked rail it has always been, or a floating window over the board.
// ONE choice for the whole panel, stored in the panel's own config.json (`dockMode`) and saved through
// /api/settings/general — not a field of any one assistant's settings file, and not a key in DEFAULTS: nothing a
// turn is told and nothing the sentry reads ever comes from here. `docked` is the default so that a reader who
// never touches the row keeps exactly the panel they had before the row existed.
export const DOCK_MODES = ["docked", "floating"];
export const DOCK_DEFAULT = DOCK_MODES[0];
/** A dock mode, or the default for anything that is not one (a hand-edited file, an older build's value). */
export const pickDock = (value, fallback = DOCK_DEFAULT) => (DOCK_MODES.includes(value) ? value : fallback);
// What the panel does with a turn whose command lines were not all carried out:
//   off     nothing is read, nothing is written — the audit costs nothing at all
//   report  a red card and a journal line, which is the record the digest reads back
//   enforce the same, plus the lines nothing accounts for are carried out once on the next pass
export const COMMAND_AUDIT_MODES = ["off", "report", "enforce"];

export const DEFAULTS = {
  enabled: true,
  // draft: nothing is ever sent to a worker without a click.
  // auto-safe: a reply the ASSISTANT itself wrote is sent; rule-derived drafts are still drafts.
  // auto: any draft this module has text for is sent.
  autonomy: "draft",
  // Creating a worktree and starting a worker is a bigger act than replying, so it has its own switch:
  // off - it may not propose one; ask - a SPAWN line becomes a card you confirm; auto - it starts at once.
  spawn: "ask",
  // The spawn watchdog's other half. A card in `ask` mode is the reader's to start, and nothing on the board
  // moves until they do — so a card that sits past its deadline is reported (always) and, with this on, started
  // by the panel itself: one attempt, never a second. Off by default: the card exists so that a person decides.
  spawnAutoStart: false,
  // The reconciliation of what the assistant wrote against what the panel did. Off by default: it reads every
  // turn a second time, and a panel that has been running for weeks needs its reader to choose that first.
  commandAudit: "off",
  model: "",
  // Where the assistant's own turns run. It does no work in a directory, but the gateway refuses a run
  // without an existing cwd, so it gets one of its own instead of borrowing a project checkout that may be
  // gone (a live panel failed every turn with "cwd is not an existing directory"). Empty means: a folder
  // beside the job store, created on demand.
  cwd: "",
  seconds: 5,
  repeatLimit: 3,
  quietSeconds: 240,
  approvalSeconds: 120,
  // How long a failed run's card may read EXITED before its rule wakes the assistant. A repair turn on the same
  // thread before then takes the failure over, so a failure that is already being fixed is not a wake; 0 wakes on
  // the transition itself.
  exitedSeconds: 30,
  // The queue sweep's failsafe, in minutes: how long every run of an assistant may be quiet before its queue is
  // swept anyway. The settle trigger catches the row whose run just ended; this catches the row nothing will ever
  // settle — a blocker that closed somewhere else, a SPAWN line that never became a run, a board that has gone
  // quiet with work left on it. 0 turns the TIMER off (the settle trigger is the rule's own level, not this clock),
  // and the panel draws it as the queuesweep rule's bar beside the other watchdog settings.
  queueIdleMinutes: 30,
  contextPercent: 90,
  // How recently a turn must have ended for its leftover work to be worth mentioning, and how long a delegated
  // child may be silent before it is worth a look.
  leftoverMinutes: 15,
  childQuietSeconds: 300,
  // How many consecutive turns of one thread must end on the same failure before that is worth saying.
  repeatTurns: 3,
  // The queue digest that rides in THIS assistant's preamble: how many queued tasks it lists (the top of the queue,
  // oldest first), and how often it is refreshed — one wake in N. 1 means every wake; 2 halves the cost of a queue
  // nobody is changing, at the price of a turn occasionally starting without seeing a task just added. The digest is
  // the only per-turn text an assistant turn appends (the standing briefing is system text), so this is the knob that
  // decides what a wake costs. Both are per-assistant knobs in the same file as its model and its wake budget, and
  // both are clamped by `pickSettings`.
  queueDigestSize: 5,
  queueSweepEveryNWakes: 2,
  // The ceiling on the turn half this assistant appends (queue digest + board digest/marker + charter), in
  // characters. 0 is off, which is what every panel did before the knob existed. It is a ceiling and not a
  // target: the turn is sent whole when it fits, and cut at a line boundary with a sentence naming the budget
  // when it does not — the queue is the head and stays, the board and charter are the tail and go. Chosen in
  // Settings → General, beside the scan cadence, because both are the numbers that decide what a turn costs.
  briefingBudgetChars: 0,
  maxWakesPerHour: 6,
  // A rule that has fired for a subject does not fire again for it inside this window.
  rearmSeconds: 900,
  rules: Object.fromEntries(Object.entries(RULE_DEFS).map(([id, def]) => [id, def.default])),
};

// ------------------------------------------------------------------------------------------------
// WHO OWNS EACH KEY
//
// The Settings surface is two panes, and every knob belongs to exactly one of them:
//
//   watchdog   the panel's ONE sentry - the switches that decide whether it watches and what it may do,
//              the journal/logging switch, the pass clock and the bars a pass measures a rule against, and
//              the per-rule escalation table that pass reads. One value, one panel.
//   assistant  one assistant's own file (state/assistants/<id>/settings.json): what ITS turns run on, its
//              wake budget and quiet windows, and - through the profile route - its role prompt and the
//              escalation list it would hand a subject to.
//
// This table is the single answer to "which pane draws this key". A page that decided for itself would
// drift from the store the first time a knob was added, and a key drawn in both panes is two controls for
// one value - the defect this split exists to prevent. `test/assistant-settings-split.test.js` pins it:
// every key in DEFAULTS and every profile field has exactly one owner, and the two panes' rendered
// `data-as-set` keys do not intersect.
export const SETTINGS_SCOPE = {
  // --- the panel's watchdog: one sentry, one value ----------------------------------------------
  enabled: "watchdog", // the alert switch: while it is off no rule is evaluated at all
  rules: "watchdog", // the per-rule escalation table (log / alert / wake / act)
  commandAudit: "watchdog", // journal and logging: what a turn's written command lines are checked against
  spawnAutoStart: "watchdog", // the watchdog's own act on a spawn card nobody clicked
  seconds: "watchdog", // the pass clock
  repeatLimit: "watchdog",
  approvalSeconds: "watchdog",
  exitedSeconds: "watchdog",
  // The queue sweep's failsafe clock. The rule's LEVEL is an assistant's (its own escalation table), but the clock
  // is the panel's: one sentry runs it for every assistant, so a per-assistant copy would be two clocks for one
  // cadence. It is drawn as the queuesweep rule's own bar in the Watchdog tab.
  queueIdleMinutes: "watchdog",
  contextPercent: "watchdog",
  leftoverMinutes: "watchdog",
  repeatTurns: "watchdog",
  rearmSeconds: "watchdog",
  // --- one assistant's own file ------------------------------------------------------------------
  autonomy: "assistant", // what THIS assistant may send without a click
  spawn: "assistant", // whether THIS assistant may cut a worktree and start a worker
  model: "assistant", // the model ITS turns run on
  cwd: "assistant", // where ITS turns run
  maxWakesPerHour: "assistant", // its hourly wake budget
  quietSeconds: "assistant", // its quiet windows: the bars its own `quiet` and `child` rules read
  childQuietSeconds: "assistant",
  // Its own task queue: how much of it a wake's preamble carries, and how often that digest is refreshed. The queue
  // itself lives in state/assistants/<id>/queue.json, beside this file.
  queueDigestSize: "assistant",
  queueSweepEveryNWakes: "assistant",
  // The ceiling on what a turn appends, in characters. It belongs to the assistant whose turns it bounds, and it
  // sits beside the queue digest above because it is the same cost seen from the other side: the digest decides
  // what a wake carries and this decides how much of it is allowed to leave.
  briefingBudgetChars: "assistant",
  // Profile fields rather than `pickSettings` knobs: the role prompt and the escalation list are written by
  // their own route into the same per-assistant file.
  prompt: "assistant",
  escalateTo: "assistant",
  // There is no `dock` here any more. The pane's frame used to be the third kind of field in an assistant's own
  // file; it is the PANEL's now — one `dockMode` in config.json, chosen from Settings → General and applied to
  // every assistant's pane at once — so it is nobody's per-assistant key and has no row in this table.
};

/** The keys one pane draws, in the order the table declares them. Derived, never typed out twice. */
export const WATCHDOG_KEYS = Object.keys(SETTINGS_SCOPE).filter((k) => SETTINGS_SCOPE[k] === "watchdog");
export const ASSISTANT_KEYS = Object.keys(SETTINGS_SCOPE).filter((k) => SETTINGS_SCOPE[k] === "assistant");

/**
 * One owner per key, and `null` for a key nobody declared: a new knob has to be placed here before a pane
 * can draw it, which is what keeps "every key has exactly one owner" a fact rather than a hope.
 */
export const scopeOf = (key) => SETTINGS_SCOPE[key] || null;

export const ALERT_CAP = 80;
// How long a spawn card may sit with no run behind it before the panel says so out loud. Two minutes is long
// enough for a reader who is reading the card to press it, and short enough that a card left behind is named
// while they are still at the board. A bound, not a knob: the reader turns the AUTO-START on or off, not the clock.
export const SPAWN_WATCH_MS = 2 * 60_000;
export const JOURNAL_CAP = 300;
// The spawn watchdog's window is the SAME clock for both halves: how long a spawn card may sit unclicked, and how
// long a turn's SPAWN line may take to become a card or a job. One constant, declared once, because two copies of
// the number is two clocks that can disagree.
// How many SPAWN lines the debt list remembers. It is a small multiple of what a busy hour can produce, so a
// restart in the middle of one keeps every line that is still owed.
export const SPAWN_INTENT_CAP = 60;
// The scratchpad's cap, in characters — and it is deliberately the SAME number `preamble()` clips a pad to
// before a turn reads it (lib/assistant.js, `clip(notes, 1200)`). The two used to disagree by 6,800 characters:
// a store that accepted 8,000 held ~85% of itself in text no turn ever saw, and the clip dropped the tail in
// silence. A pad is only worth keeping up to what is read, so the writers refuse an oversized save rather than
// keeping bytes nobody reads. Every path that bounds a pad reads this one constant.
export const NOTES_CAP = 1200;
// One NOTE line's own cap, in characters of the STORED pad line: the `- ` bullet, the text and the clip marker
// all count, so no line in a pad is ever over this. NOTES_CAP is the pad's whole budget and what a turn reads;
// without a per-line cap one 500-character note took 500 of the 1,200, and the third such note made `fitNotesText`
// drop the OLDEST whole line - a long note silently evicted the fact before it. A clipped line keeps whole words
// and ends with `NOTE_CLIP_MARK`, and the NOTE action journals the full text so nothing written is lost.
export const NOTE_LINE_CAP = 200;
// How much of one NOTE the JOURNAL keeps. The pad line above is 200 characters, so a NOTE longer than that is cut
// in the pad and would be lost without the journal entry holding the whole text. 4,000 is the message ceiling
// (`MESSAGE_TEXT_CAP`, ./messages.js) and generous for one fact; a note longer than that is still cut, and the
// journal entry is the only place the full text ever went. The NOTE action reads this cap, not journalAdd's 500.
export const NOTE_TEXT_CAP = 4000;
// NOT the pad's cap: this bounds the composed ask text for a finished card (lib/assistant.js `askAboutComplete`),
// which is built by the panel and has its own reader. Kept separate so cutting the pad cannot truncate that ask.
export const ASK_TEXT_CAP = 8000;
// The continuity file: the long tier of the assistant's memory, beside the job store like the scratchpad.
export const CHARTER_FILE = "assistant-charter.md";
export const MAX_LINES = 60;
// Clamping is reading a number off a config file or off the page's own request: anything that is not one
// falls back to the knob's base, which is why every bound in `pickSettings` goes through it.
export const num = (v, fallback) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

export function stripConfig(assistant) {
  // config.json may carry a partial `assistant` block; only the known knobs are honoured.
  const { rules, ...rest } = assistant || {};
  return pickSettings(rest);
}

export function pickSettings(from = {}, base = DEFAULTS) {
  const out = {};
  if (typeof from.enabled === "boolean") out.enabled = from.enabled;
  if (AUTONOMY.includes(from.autonomy)) out.autonomy = from.autonomy;
  if (SPAWN_MODES.includes(from.spawn)) out.spawn = from.spawn;
  if (typeof from.spawnAutoStart === "boolean") out.spawnAutoStart = from.spawnAutoStart;
  if (COMMAND_AUDIT_MODES.includes(from.commandAudit)) out.commandAudit = from.commandAudit;
  if (typeof from.model === "string") out.model = from.model.slice(0, 120);
  // An absolute path, or empty for the default beside the job store. Not resolved here: `ensureCwd()` does
  // that at the point of use, where the fallback is known.
  if (typeof from.cwd === "string") out.cwd = from.cwd.trim().slice(0, 500);
  for (const [key, lo, hi] of [
    ["seconds", 2, 120],
    ["repeatLimit", 2, 12],
    ["quietSeconds", 30, 3600],
    ["approvalSeconds", 15, 3600],
    ["exitedSeconds", 0, 3600],
    // The queue sweep's failsafe: 0 is "the timer is off", and a day is the ceiling (a row worth sweeping is not
    // worth a week of silence). read as minutes, the same unit the panel draws.
    ["queueIdleMinutes", 0, 1440],
    ["contextPercent", 50, 100],
    ["leftoverMinutes", 1, 240],
    ["childQuietSeconds", 60, 3600],
    ["repeatTurns", 2, 10],
    ["maxWakesPerHour", 0, 60],
    ["rearmSeconds", 60, 86_400],
    // The queue digest's two knobs. 1 is "every wake" and the floor: 0 would mean a digest that never appears.
    ["queueDigestSize", 1, 20],
    ["queueSweepEveryNWakes", 1, 20],
    // 0 is the off switch, so it is in range rather than below it: a budget of zero means "send the turn whole",
    // which is what every panel did before the knob existed.
    ["briefingBudgetChars", 0, 40_000],
  ]) {
    if (from[key] !== undefined && from[key] !== null && from[key] !== "") out[key] = Math.max(lo, Math.min(hi, num(from[key], base[key])));
  }
  return out;
}

export function pickRules(rules) {
  const out = {};
  for (const [k, v] of Object.entries(rules || {})) if (RULE_DEFS[k] && ESCALATIONS.includes(v)) out[k] = v;
  return out;
}

// ------------------------------------------------------------------------------------------------
// The aggressive assistant profile: what the "⚡ Aggressive" switch at the top of an assistant's Settings sub-pane
// holds while it is on.
//
// Every number here is a bound `pickSettings` itself enforces, so nothing the profile writes can be
// discarded on the way to disk: the wake budget is the top of [0, 60], and each detection window is the end
// of its own range that notices SOONER (the sentry looks twice as often, and calls something quiet, parked,
// looping, full, stale or silent at the first moment the rule allows).
//
// `enabled` is in the profile on purpose and is the one knob the reader did not name: a mode whose whole
// point is that the assistant wakes on everything is meaningless with the sentry switched off, so switching
// aggressive on switches the sentry on. It is remembered like every other key, so turning aggressive off
// puts a switched-off assistant back to switched off.
//
// Two rules are worth a word, because the profile overrides a default that was chosen deliberately:
//   interrupted - ships at `alert` ON PURPOSE (a panel restart rewrites every running job as `interrupted` in
//     one pass, and the restart wake already says so once). Aggressive mode is the reader saying "spend it":
//     every rule goes to the top rung, and this one is why the mode costs tokens.
//   watch - already `wake` (a watch is the reader explicitly asking to be told, so an alert alone would be a
//     notice nobody reads). The profile takes it to `act` like the rest, which only adds the reply it may
//     already send when autonomy allows.
export const AGGRESSIVE = {
  enabled: true,
  autonomy: "auto",
  spawn: "auto",
  seconds: 2,
  repeatLimit: 2,
  quietSeconds: 30,
  approvalSeconds: 15,
  exitedSeconds: 0,
  contextPercent: 50,
  leftoverMinutes: 1,
  childQuietSeconds: 60,
  repeatTurns: 2,
  maxWakesPerHour: 60,
  rearmSeconds: 60,
};
// The top rung: `wake`, plus the assistant may send a reply when it produces one (still gated by autonomy).
export const AGGRESSIVE_RULE_LEVEL = "act";
// The knobs and rule ids the profile writes, in the order the Settings tab shows them. Derived, never typed
// out again: a rule added to RULE_DEFS is held by the profile the moment it exists.
export const AGGRESSIVE_KEYS = Object.keys(AGGRESSIVE);
export const AGGRESSIVE_RULE_IDS = Object.keys(RULE_DEFS);
