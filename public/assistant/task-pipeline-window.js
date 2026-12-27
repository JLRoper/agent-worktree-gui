// assistant/task-pipeline-window.js - the task pipeline window: the dialog a queue row's pipeline chip opens, the
// form that puts a task on a pipeline or moves it to another stage, the clock that advances the time in stage, and
// the keys and presses that drive all three.
//
// CUT 1 of the cuts docs/reports/assistant-js-seams-2026-12-24.html ranks, and a MOVE rather than a rewrite. The
// block left public/assistant.js at lines 9498-10153, line for line: the section's own begin and end markers and
// the 654 lines between them, 26 top-level declarations (18 function, 4 async function, 4 const). Not one body was
// rewritten, not one name renamed and not one call site touched; the cut's report carries the two hashes of the
// span, and the comparison of the moved text with the base's own bytes.
//
// The map measured this band at 9513-10150, 638 lines, on its own base 6c455a2a. This cut is measured on f4712ba6,
// where the same declarations sit one line lower and where the marker pair adds the two lines the map's count
// leaves out: 9514-10151 for the declarations, 9498-10153 for the region a test slices. Both readings are the same
// band, and the report says which number came from which commit.
//
// WHY THIS BAND FIRST, in the map's words: it is the cleanest seam in the file - 5 dependencies in, 2 names back,
// and NOTHING ELSE IN THE FILE READS IT. Every other band over 500 lines is either read by other bands or needs 7
// to 14 dependencies, and the largest band with no readers at all (the wave writer, 936 lines) reads 85 names.
//
// WHY A FACTORY. public/assistant.js is one IIFE, and it is strict, so its declarations are not page names and a
// plain classic script could not reach them. This file therefore declares ONE thing: a factory, the contract
// public/assistant/watches.js and public/queue-cards.js already use. public/index.html loads it immediately before
// /assistant.js; the panel calls it once, when it loads, hands its helpers in, and gets two names back under
// exactly the spellings the call sites that remained in that file already use.
//
// WHAT IT REACHES OUT FOR, by name, at call time, exactly as before the move:
//
//   handed in                as$, queueAct, openInitiativeCard, openInitiativesTab and openQueueWaveSuggest, all of
//                            them bindings inside public/assistant.js's IIFE and given here as this factory's one
//                            argument. Every one is read inside a function body, so the factory call standing at
//                            the band's old line resolves all five: as$ and queueAct are consts declared above it,
//                            and the two initiative openers are hoisted function declarations.
//   page-wide already        esc and fmtDur (public/core/dom-format.js) and apiFetch (public/core/transport.js),
//                            which the dialog reads itself, as it did before the move.
//   page-wide, at call time  PipelineModal (public/pipeline-modal.js) and PipelineFlow (public/pipeline-flow.js),
//                            each read through a typeof guard, so a page that never loaded them opens no flow
//                            preview instead of throwing. Unchanged.
//
// WHAT IT HANDS BACK: openTaskPipelineWindow and pipeWindowWire, the two names the rest of public/assistant.js
// still reads. Both of that file's load-time statements stayed where they were - the door
// `window.__openTaskPipelineWindow = openTaskPipelineWindow;` that Settings > Bundles presses, and the boot's own
// `pipeWindowWire();` - because they run at the point in that file's load they always ran, and the order of this
// page's listener registrations is part of what the page does.

window.WMApp = window.WMApp || {};
window.WMApp.taskPipelineWindow = function taskPipelineWindow(deps) {
  "use strict";
  // THE BAG IS CHECKED HERE, ONCE, AND A MISSING NAME IS NAMED. Every one of these five is called from a press or
  // from the tick, never at load, so a bag that lost one threw a bare ReferenceError inside a click handler: the
  // initiative chip pressed and no card opened, and the reason sat in a console nobody was reading (the defect row
  // 1546 counted twelve tests on, all of them this one name). Refusing at construction moves the failure to the
  // wiring that is wrong and puts the dependency's own name in the message. This reads `deps` rather than the
  // bindings below, so a name that is destructured but never handed in still counts as missing.
  const REQUIRED = ["as$", "queueAct", "openInitiativeCard", "openInitiativesTab", "openQueueWaveSuggest"];
  const missing = REQUIRED.filter((name) => typeof (deps || {})[name] !== "function");
  if (missing.length) {
    throw new Error(
      `taskPipelineWindow: missing ${missing.length === 1 ? "dependency" : "dependencies"} ${missing.join(", ")} - every one of these is called from a press or the tick, so the page is not wired`,
    );
  }
  const { as$, queueAct, openInitiativeCard, openInitiativesTab, openQueueWaveSuggest } = deps;

  // ---- the task pipeline window -----------------------------------------------------------------
  //
  // What one queue row's pipeline holds, opened from the row. The DATA is the server's (`/api/assistant/task-pipeline`,
  // lib/pipeline-window.js): every stage in the bundle's order, which one is current, the gate that ended the one before
  // it, and the time in stage computed from the record's stored `enteredAt` against the request's clock. This file draws
  // that answer and owns three things the server cannot: the dialog's behaviour, the tick, and the words.
  //
  // Three states, and no fourth — the same three lib/task-pipeline.js names:
  //   pipeline            every stage, the current one marked, its `position of count`, the artifact each produces, the
  //                       gate that ended the previous stage, and "in this stage 2h30m00s since …";
  //   assistant-decides   the DEFAULT path in words, with no stage list to mistake for one;
  //   unresolved          the reason, no stage marked current, and the sentence that says this is NOT the default path.
  //
  // The clock is a DISPLAY of stored data. `data-pipew-ms` is the number the server computed from `enteredAt`;
  // `pipeWindowElapsedAt` adds only the time since that answer (`data-pipew-at`), so a window opened after the panel sat
  // closed for an hour shows the hour — because the server recomputed on open, not because a timer kept counting.
  const PIPE_WINDOW_ID = "pipew";
  const PIPE_CARD_ID = "pipew-card";
  // What Tab may land on inside the dialog. The card itself has tabindex -1 (it is the thing focused on open), so it is
  // deliberately not in this list.
  const PIPE_TABBABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  // The one open window's frame of reference: the row the caret came from, the ids needed to find it again after a
  // repaint, and the timer. It is a record, not a DOM flag, so the tick can be stopped without reading the page.
  const pipeWindowState = { opener: null, assistantId: null, taskId: null, at: 0, timer: null, model: null, catalogue: null, busy: false };

  // How long a stage has been lived in, `tick` ms after the answer that said `ms`. The server's number is the base: this
  // adds nothing but the wall clock since, and a clock that went backwards takes nothing away from the stage.
  function pipeWindowElapsedAt(ms, at, now) {
    const base = Number(ms);
    if (!Number.isFinite(base)) return null;
    const since = Number(now) - Number(at);
    return Math.max(0, base + (Number.isFinite(since) ? Math.max(0, since) : 0));
  }

  function pipeWindowElapsedText(ms) {
    return ms == null || !Number.isFinite(Number(ms)) ? "—" : fmtDur(ms);
  }

  // A stamp in the reader's own timezone, with the stored instant in the tooltip: the panel stores UTC, the reader reads
  // a clock. A date the browser cannot parse is drawn as it was stored, never as "Invalid Date".
  function pipeWindowStamp(iso) {
    const ms = Date.parse(String(iso || ""));
    return Number.isFinite(ms) ? new Date(ms).toLocaleString() : String(iso || "");
  }

  // What a row's phase means, in the words a reader needs rather than the model's own names.
  function pipeWindowPhaseWords(phase) {
    if (phase === "current") return "current stage";
    if (phase === "before") return "before this stage";
    if (phase === "after") return "still ahead";
    return "not in this pipeline";
  }

  // The gate that ends one stage: its name, the artifact it decides on, and the values a decision can be read back as.
  // A gate with no decision is a PAUSE (the studio's own word), and saying so is better than an empty line.
  function pipeWindowGateLine(gate) {
    if (!gate) return "";
    const d = gate.decision;
    const decision = d ? `${esc(d.path)} (${d.outcomes.map((o) => esc(o)).join(", ")})` : "a pause — no decision artifact";
    return `<span class="pipew-gate">gate <b>${esc(gate.name)}</b> — decides ${decision}</span>`;
  }

  // The line above the sequence: the gate that ended the stage before this one, or the handoff that joined them when the
  // bundle draws no gate there. That is the "what came before" a reader cannot get from an index.
  function pipeWindowPreviousLine(previous) {
    if (!previous || !previous.stage) return "";
    if (previous.gate) {
      const d = previous.gate.decision;
      const decision = d ? `${esc(d.path)} (${d.outcomes.map((o) => esc(o)).join(", ")})` : "a pause — no decision artifact";
      return `<div class="pipew-prev">ended the stage before — <b>${esc(previous.gate.name)}</b> on ${esc(previous.gate.artifact)}, decided in ${decision}</div>`;
    }
    const hand = previous.handoff;
    return `<div class="pipew-prev">no gate between <b>${esc(previous.stage.title)}</b> and the current stage — ${hand ? `handoff ${esc(hand.id)} carried ${esc(hand.artifact)}` : "the bundle draws no edge there either"}</div>`;
  }

  // One stage row. The current one carries the moment it began and the elapsed span the tick advances; every row carries
  // its position, the artifact it produces, and the gate that ends it.
  function pipeWindowStageRow(stage, model) {
    const current = stage.phase === "current";
    const ms = current && model.elapsed && model.elapsed.ok ? Number(model.elapsed.ms) : null;
    const at = Date.parse(String(model.computedAt || ""));
    const live = current
      ? `<span class="pipew-live">in this stage <b data-pipew-elapsed data-pipew-ms="${esc(String(ms ?? ""))}" data-pipew-at="${esc(String(Number.isFinite(at) ? at : ""))}">${esc(pipeWindowElapsedText(ms))}</b> since <span class="pipew-since" title="${esc(model.enteredAt || "")}">${esc(pipeWindowStamp(model.enteredAt))}</span>${
          model.elapsed && model.elapsed.future ? ` <span class="pipew-warn">(the stamp is ahead of this clock — shown as 0)</span>` : ""
        }</span>`
      : "";
    return `<li class="pipew-stage is-${esc(stage.phase)}" data-pipew-stage="${esc(stage.id)}" data-pipew-phase="${esc(stage.phase)}">
        <span class="pipew-n mono">${esc(String(stage.position))}</span>
        <span class="pipew-name">${esc(stage.title)}</span>
        <span class="pipew-pos mono">${esc(`${stage.position} of ${model.count}`)}</span>
        <span class="pipew-phase">${esc(pipeWindowPhaseWords(stage.phase))}</span>
        ${current && model.visit ? `<span class="pipew-visit mono" data-pipew-visit="${esc(String(model.visit))}">visit ${esc(String(model.visit))}${model.stageRun ? ` · ${esc(model.stageRun)}` : ""}</span>` : ""}
        ${current && model.decision && model.decision.reason ? `<span class="pipew-decision" data-pipew-decision="${esc(model.decision.code || "")}">last decision — ${esc(model.decision.reason)}</span>` : ""}
        ${live}
        <span class="pipew-artifact">${esc(stage.artifact.id)} → ${esc(stage.artifact.path)} · ${esc(stage.artifact.schema)} · ${esc(stage.artifact.writer)}</span>
        ${pipeWindowGateLine(stage.gateEnding)}
      </li>`;
  }

  // The pipelines a catalogue offers, or none. Kept as one reader so the form and the dependent stage select cannot
  // disagree about what "the bundle holds" means.
  function pipeWindowPipelines(catalogue) {
    return catalogue && catalogue.ok === true && Array.isArray(catalogue.pipelines) ? catalogue.pipelines : [];
  }

  // The stage options for ONE pipeline, with `selectedId` marked when that pipeline holds it. The form's first paint and
  // the change handler both call this, so choosing another pipeline can never leave a stage id from the old one
  // selected — an id the new pipeline does not hold falls back to its first stage, visibly, rather than being kept.
  function pipeWindowStageOptions(catalogue, pipelineId, selectedId) {
    const list = pipeWindowPipelines(catalogue);
    const chosen = list.find((p) => p.id === String(pipelineId || "")) || list[0] || null;
    if (!chosen) return '<option value="">(no stage)</option>';
    const want = String(selectedId || "");
    const keep = chosen.stages.some((s) => s.id === want) ? want : (chosen.stages[0] && chosen.stages[0].id) || "";
    return chosen.stages.map((s) => `<option value="${esc(s.id)}"${s.id === keep ? " selected" : ""}>${esc(`${s.position}. ${s.title}`)}</option>`).join("");
  }

  // The control that puts a task ON a pipeline, moves it, or sends it back to the default. Three answers, and each of
  // them is an explicit press: this never assigns anything on its own, and it never draws the form against a bundle the
  // server said it could not read — the reason is printed where the selects would have been.
  function pipeWindowAssignHtml(model, catalogue) {
    if (!catalogue) {
      return `<div class="pipew-assign" data-pipew-assign><div class="pipew-note">reading the pipelines a task can be put on…</div></div>`;
    }
    const pipelines = pipeWindowPipelines(catalogue);
    if (catalogue.ok !== true || !pipelines.length) {
      return `<div class="pipew-assign" data-pipew-assign><div class="pipew-note is-bad"><b>no pipeline can be chosen</b> — ${esc(
        catalogue.reason || "the bundle holds no pipeline",
      )}${catalogue.code ? ` <span class="mono">(${esc(catalogue.code)})</span>` : ""}${catalogue.file ? ` <span class="mono">${esc(catalogue.file)}</span>` : ""}</div></div>`;
    }
    const mode = model.mode;
    const current = model.current || null;
    const inForce = model.pipeline && pipelines.some((p) => p.id === model.pipeline.id) ? model.pipeline.id : null;
    const chosen = inForce || pipelines[0].id;
    const stageId = inForce && current ? current.id : "";
    const heading = mode === "pipeline" ? "move this task to another stage" : "put this task on a pipeline";
    const apply = mode === "pipeline" ? "move it to this stage" : "put it on this pipeline";
    // An unresolved record is REPAIRED by an assignment, and saying so is the difference between a repair and a silent
    // fallback: the broken record is replaced because the reader pressed a button that says it will be.
    const repair =
      mode === "unresolved"
        ? `<div class="pipew-note">this record cannot be read by the bundle — assigning a pipeline here <b>replaces</b> it with a stage the bundle holds. It is the repair, not a fallback that pretends the record was the default path.</div>`
        : "";
      const clear =
        mode === "pipeline"
          ? `<button type="button" class="pipew-clear" data-pipew-clear title="clear the assignment — the task goes back to the assistant decides, and no stage or time in stage is claimed for it" aria-label="clear the pipeline assignment, back to the assistant decides">clear — back to the assistant decides</button>`
          : "";
      // The two parks only a READER can release (§6.4 of the design): a cap is a bound the panel just enforced, and a
      // routing change is a re-export somebody has to acknowledge. Without the cap's reset a requeue re-parks on the
      // next settle, because the count is compared as `used + 1 > limit` and a requeue never touches it.
      const wait = model.position && model.position.waitingFor ? model.position.waitingFor : null;
      const releaseKind = wait && (wait.kind === "cap" || wait.kind === "route") ? wait.kind : null;
      const release = releaseKind
        ? `<button type="button" class="pipew-release" data-pipew-release="${esc(releaseKind)}" title="${
            releaseKind === "cap"
              ? "release the cap — resets this loop edge's crossing count to zero and returns the row to the queue"
              : "accept the re-export — re-stamps the routing fingerprint at this stage and returns the row to the queue"
          }">release the ${releaseKind === "cap" ? "cap" : "routing change"}</button>`
        : "";
    return `<div class="pipew-assign" data-pipew-assign data-pipew-mode="${esc(mode)}">
      <div class="pipew-assign-head"><b>${esc(heading)}</b> — the choice is stored on the task, and entering a stage stamps that moment; the assistant decides only while no pipeline is assigned.</div>
      ${repair}
      <div class="pipew-form">
        <label>pipeline <select data-pipew-pipe>${pipelines
          .map((p) => `<option value="${esc(p.id)}"${p.id === chosen ? " selected" : ""}>${esc(p.title)} (${esc(p.id)})</option>`)
          .join("")}</select></label>
        <label>starting stage <select data-pipew-stage>${pipeWindowStageOptions(catalogue, chosen, stageId)}</select></label>
        <button type="button" class="primary" data-pipew-apply>${esc(apply)}</button>
        ${clear}
        ${release}
        <span class="pipew-assign-note" data-pipew-assign-note role="status" aria-live="polite"></span>
      </div>
    </div>`;
  }

  // The whole dialog body, from the server's model. `null` is the press's first paint: the read is in flight and the
  // window is already open, so the reader sees what is happening instead of a dead row.
  function pipelineWindowHtml(model, catalogue = null) {
    const close = `<button type="button" class="pipew-close" data-pipew-close title="close (Esc) — focus goes back to the task row" aria-label="close the pipeline window">✕</button>`;
    const bar = (title, sub) =>
      `<div class="pipew-bar"><span class="pipew-kicker">pipeline window</span><b class="pipew-title" id="pipew-title">${esc(title)}</b>${
        sub ? `<span class="pipew-sub mono">${esc(sub)}</span>` : ""
      }<span class="spacer"></span>${close}</div>`;

    if (!model) return `${bar("reading…", "")}<div class="pipew-body"><div class="pipew-note">reading this task's pipeline…</div></div>`;

    const task = model.task || {};
    const named = `${task.id != null ? `#${task.id} ` : ""}${task.title || "task"}`;
    const head = (sub) => bar(named, sub);

    if (model.error) {
      return `${head("")}<div class="pipew-body"><div class="pipew-note is-bad"><b>could not read this task's pipeline</b> — ${esc(model.error)}</div></div>`;
    }

    if (model.mode === "assistant-decides") {
      return `${head("no pipeline")}<div class="pipew-body">
        <div class="pipew-note"><b>This task is on the default path</b> — no pipeline is assigned, so the assistant decides what it does next. There is no stage to be in, and no time in stage to measure.</div>
        ${pipeWindowAssignHtml(model, catalogue)}
      </div>`;
    }

    if (model.mode !== "pipeline") {
      const why = model.unresolved ? model.unresolved.reason : model.reason;
      const rows = (model.stages || []).map((s) => pipeWindowStageRow(s, model)).join("");
      return `${head("unresolved")}<div class="pipew-body">
        <div class="pipew-note is-bad"><b>UNRESOLVED</b> — ${esc(why || "this task's pipeline record cannot be read")}</div>
        <div class="pipew-note"><b>Never treated as the default path</b> — a record the bundle cannot read is shown as it is, because calling it “the assistant decides” would silently drop the pipeline this task was put on. The stages below are the sequence the bundle still holds${rows ? ", with nothing marked current" : ""}.</div>
        ${model.bundle && model.bundle.ok === false && model.bundle.file ? `<div class="pipew-note mono">bundle ${esc(model.bundle.file)} — ${esc(model.bundle.code || "refused")}${model.bundle.where ? ` at ${esc(model.bundle.where)}` : ""}</div>` : ""}
        ${rows ? `<ol class="pipew-stages">${rows}</ol>` : ""}
        ${pipeWindowAssignHtml(model, catalogue)}
      </div>`;
    }

    const current = model.current || {};
    const count = model.count;
    const rows = (model.stages || []).map((s) => pipeWindowStageRow(s, model)).join("");
    const elapsed = model.elapsed && model.elapsed.ok ? pipeWindowElapsedText(model.elapsed.ms) : "—";
    const entered = model.enteredAt ? pipeWindowStamp(model.enteredAt) : "";
    // The row's clock, from `createdAt` — never `startedAt`, which a pipeline row rewrites at every stage move. It sits
    // beside the stage's clock because the two answer different questions: "in this stage 5 m 32 s" and "on this row
    // 1 h 19 m 44 s". A record with no readable createdAt draws no line at all rather than a zero.
    const rowAge = model.sinceCreated && model.sinceCreated.ok ? pipeWindowElapsedText(model.sinceCreated.ms) : null;
    const created = model.sinceCreated && model.sinceCreated.at ? pipeWindowStamp(model.sinceCreated.at) : "";
    const rowClock = rowAge
      ? `<span class="pipew-sub" data-pipew-rowclock="${esc(String(model.sinceCreated.ms ?? ""))}" title="from the row's own createdAt — the row's age, not the stage's${created ? ` (filed ${esc(created)})` : ""}">on this row ${esc(rowAge)}</span>`
      : "";
    return `${head(`${current.position} of ${count} — ${current.title || current.id}`)}<div class="pipew-body">
      <div class="pipew-meta">
        <span class="pipew-pipe">${esc(model.pipeline.title || model.pipeline.id)} <code>${esc(model.pipeline.id)}</code></span>
        <span class="pipew-sub mono">stage ${esc(String(current.position))} of ${esc(String(count))} · ${esc(current.title || current.id)} <code>${esc(current.id)}</code></span>
        <span class="pipew-since">began ${esc(entered)}</span>
        <span class="pipew-sub">in this stage ${esc(elapsed)}</span>
        ${rowClock}
      </div>
      ${pipeWindowPreviousLine(model.previous)}
      <ol class="pipew-stages">${rows}</ol>
      ${pipeWindowAssignHtml(model, catalogue)}
    </div>`;
  }

  // Draw the dialog. `doc` is an argument, not a global, so the whole controller can be driven by a test with a stub
  // page — the same reason the queue's renderer takes `esc`.
  function pipeWindowShow({ doc = document, model = null, catalogue = null, opener = null, assistantId = null, taskId = null } = {}) {
    const host = doc.getElementById(PIPE_WINDOW_ID);
    const card = doc.getElementById(PIPE_CARD_ID);
    if (!host || !card) return null;
    host.hidden = false;
    card.innerHTML = pipelineWindowHtml(model, catalogue);
    // The state, on the element: reading / pipeline / assistant-decides / unresolved / error. A harness (and a reader of
    // the DOM with devtools) can tell a window that is still reading from one that answered without reading the words.
    card.dataset.pipewMode = model ? (model.error ? "error" : model.mode || "unknown") : "reading";
    doc.body?.classList?.add("pipew-open");
    pipeWindowState.opener = opener || pipeWindowState.opener;
    pipeWindowState.assistantId = assistantId ?? model?.assistantId ?? pipeWindowState.assistantId;
    pipeWindowState.taskId = taskId ?? model?.task?.id ?? pipeWindowState.taskId;
    pipeWindowState.at = Date.now();
    pipeWindowState.model = model;
    pipeWindowState.catalogue = catalogue;
    // The dialog takes the caret on open — it is a modal, and the reader's next key must land in it. `preventScroll`
    // because focusing a fixed card must not move the page behind it.
    card.focus?.({ preventScroll: true });
    return pipeWindowState;
  }

  // Close it, and hand the caret back to the row it came from. The opener is usually still there; after a repaint of the
  // queue pane it is detached, so the row is found again by the ids it carries (an assistant's queue is the only scope
  // where a task id is unique).
  function pipeWindowClose({ doc = document, restore = true } = {}) {
    const host = doc.getElementById(PIPE_WINDOW_ID);
    const card = doc.getElementById(PIPE_CARD_ID);
    if (!host || host.hidden) return false;
    host.hidden = true;
    if (card) card.innerHTML = "";
    doc.body?.classList?.remove("pipew-open");
    pipeWindowStopClock();
    const from = pipeWindowState.opener;
    const ids = { own: pipeWindowState.assistantId, task: pipeWindowState.taskId };
    pipeWindowState.opener = null;
    pipeWindowState.model = null;
    if (restore) {
      const again = from && from.isConnected !== false
        ? from
        : ids.own && ids.task
          ? doc.querySelector?.(`[data-as-qpipe="${String(ids.task).replace(/"/g, "")}"][data-as-qown="${String(ids.own).replace(/"/g, "")}"]`)
          : null;
      (again || doc.getElementById("as-queue") || doc.getElementById("as-queue-0"))?.focus?.({ preventScroll: true });
    }
    return true;
  }

  // Escape closes; Tab cycles inside. Returns true when it handled the key, so the caller knows the press was consumed.
  // `stopPropagation` on Escape is the load-bearing line: the rail's own Escape handler would otherwise close the whole
  // assistant panel behind an open dialog.
  function pipeWindowKey(e, { doc = document } = {}) {
    const host = doc.getElementById(PIPE_WINDOW_ID);
    if (!host || host.hidden) return false;
    if (e.key === "Escape") {
      e.preventDefault?.();
      e.stopPropagation?.();
      pipeWindowClose({ doc });
      return true;
    }
    if (e.key !== "Tab") return false;
    const card = doc.getElementById(PIPE_CARD_ID);
    const items = card && typeof card.querySelectorAll === "function" ? [...card.querySelectorAll(PIPE_TABBABLE)] : [];
    if (!items.length) return false;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && doc.activeElement === first) {
      e.preventDefault?.();
      last.focus?.();
      return true;
    }
    if (!e.shiftKey && doc.activeElement === last) {
      e.preventDefault?.();
      first.focus?.();
      return true;
    }
    return false;
  }

  // Advance the one number a tick may advance. It re-reads the span the last answer drew and adds only the wall clock
  // since that answer, so a stage change on the server is never invented here — reopening is what re-asks.
  function pipeWindowTick(doc = document) {
    const el = doc.querySelector?.("[data-pipew-elapsed]");
    if (!el || !el.dataset) return null;
    // An elapsed the server could NOT compute (a stamp that is missing or local-time) is drawn as "—" and has no base to
    // advance: a tick that read the empty attribute as 0 would count up from the moment the window opened, which is a
    // number nobody can defend. The window keeps saying it does not know.
    const raw = el.dataset.pipewMs;
    if (raw == null || raw === "" || !Number.isFinite(Number(raw))) return null;
    const ms = pipeWindowElapsedAt(Number(raw), Number(el.dataset.pipewAt), Date.now());
    if (ms == null) return null;
    el.textContent = pipeWindowElapsedText(ms);
    return ms;
  }

  function pipeWindowStopClock() {
    if (pipeWindowState.timer) {
      clearInterval(pipeWindowState.timer);
      pipeWindowState.timer = null;
    }
  }

  // One second, and only while the tab is VISIBLE: a background tab repainting a number nobody is reading is the
  // request-free version of a repaint loop. Coming back to the tab ticks at once, so the number is never stale by a
  // visible frame.
  function pipeWindowStartClock(doc = document) {
    pipeWindowStopClock();
    pipeWindowState.timer = setInterval(() => {
      if (doc.hidden) return;
      pipeWindowTick(doc);
    }, 1000);
  }

  // The press: open at once with the reading state, then draw what the server says. A failed read is a window with the
  // reason in it, never a press that did nothing.
  //
  // TWO reads, in parallel: the task's own answer, and the catalogue the assignment control offers. They are separate
  // routes because the catalogue is panel-wide (one bundle per install) and the window's model is one row's — but they
  // are asked at the same moment, so the control is not a second wait after the window has already answered.
  async function openTaskPipelineWindow(assistantId, taskId, opener = null) {
    if (!assistantId || !taskId) return;
    const doc = document;
    pipeWindowShow({ doc, model: null, catalogue: pipeWindowState.catalogue, opener, assistantId, taskId });
    pipeWindowStartClock(doc);
    const readJson = async (url) => {
      const r = await apiFetch(url);
      const body = await r.json().catch(() => null);
      if (!r.ok) throw new Error((body && body.error) || `the panel answered ${r.status}`);
      return body;
    };
    let model;
    let catalogue;
    const [taskRead, catalogueRead] = await Promise.allSettled([
      readJson(`/api/assistant/task-pipeline?assistantId=${encodeURIComponent(assistantId)}&task=${encodeURIComponent(taskId)}`),
      readJson(`/api/assistant/pipeline-catalogue?assistantId=${encodeURIComponent(assistantId)}`),
    ]);
    model = taskRead.status === "fulfilled" ? taskRead.value : { mode: "error", error: String((taskRead.reason && taskRead.reason.message) || taskRead.reason) };
    // A catalogue that could not be read is a REFUSAL the control prints, in the same shape the route's own refusals
    // take — never null, which the window would draw as "still reading" forever.
    catalogue =
      catalogueRead.status === "fulfilled"
        ? catalogueRead.value
        : { ok: false, code: "error", reason: String((catalogueRead.reason && catalogueRead.reason.message) || catalogueRead.reason), pipelines: [] };
    // The reader may have closed it, or opened another row's, while the read was in flight: only the window that is
    // still on this task is drawn again.
    if (!pipeWindowState.opener || String(pipeWindowState.taskId) !== String(taskId)) return;
    pipeWindowShow({ doc, model, catalogue, opener: pipeWindowState.opener, assistantId, taskId });
  }

  // The FLOW press's whole read: one task answer, drawn as the sequence. It is a READ — the modal shows where the record
  // is and lets the reader step a PREVIEW through the stages (nothing is written, and the preview says so); the chip
  // beside it opens the window, which is where a task is assigned or moved.
  async function openTaskPipelineFlow(assistantId, taskId, opener = null) {
    if (!assistantId || !taskId) return null;
    const modal = typeof PipelineModal === "undefined" ? null : PipelineModal;
    const flowApi = typeof PipelineFlow === "undefined" ? null : PipelineFlow;
    if (!modal || !flowApi) return null;
    modal.open({ mode: "position", title: `#${taskId}`, loading: true, opener });
    let model;
    let catalogue;
    const readJson = async (url) => {
      const r = await apiFetch(url);
      const body = await r.json().catch(() => null);
      if (!r.ok) throw new Error((body && body.error) || `the panel answered ${r.status}`);
      return body;
    };
    // Two reads, in parallel, both already on the server: the task's own answer (which stage, since when) and the
    // catalogue (the pipeline's FULL shape — every gate, every handoff, a loop's cap). The window's model carries the
    // gate that ends each stage but only the joining handoff, so the loops a reader is looking for live in the bundle;
    // drawing the flow from the catalogue's pipeline is what makes the arcs complete.
    const [taskRead, catalogueRead] = await Promise.allSettled([
      readJson(`/api/assistant/task-pipeline?assistantId=${encodeURIComponent(assistantId)}&task=${encodeURIComponent(taskId)}`),
      readJson(`/api/assistant/pipeline-catalogue?assistantId=${encodeURIComponent(assistantId)}`),
    ]);
    if (taskRead.status === "fulfilled") model = taskRead.value;
    else model = { mode: "error", error: String((taskRead.reason && taskRead.reason.message) || taskRead.reason) };
    catalogue = catalogueRead.status === "fulfilled" ? catalogueRead.value : null;
    // The reader may have closed it while the read was in flight: a closed dialog is not repainted.
    if (!modal.isOpen()) return null;
    const task = (model && model.task) || { id: taskId, title: null };
    const title = `${task.id != null ? `#${task.id} ` : `#${taskId} `}${task.title || "task"}`;
    if (!model || model.error) {
      modal.open({ mode: "position", title, note: `could not read this task's pipeline — ${(model && model.error) || "the panel answered nothing"}`, facts: [], opener });
      return null;
    }
    const current = model.current || null;
    const count = model.count;
    if (model.mode === "assistant-decides") {
      modal.open({
        mode: "position",
        title,
        subtitle: "no pipeline",
        facts: [{ label: "path", value: "the assistant decides" }],
        note: "This task is on the default path — no pipeline is assigned, so there is no sequence and nothing to mark. The chip beside this press opens the window where a pipeline and a stage can be chosen.",
        opener,
      });
      return null;
    }
    const bundlePipeline =
      catalogue && catalogue.ok === true && model.pipeline ? (catalogue.pipelines || []).find((p) => p.id === model.pipeline.id) || null : null;
    const flow = bundlePipeline ? flowApi.fromBundle(bundlePipeline) : flowApi.fromWindowModel(model);
    const elapsed = model.elapsed && model.elapsed.ok ? fmtDur(model.elapsed.ms) : "—";
    const entered = model.enteredAt ? pipeWindowStamp(model.enteredAt) : "—";
    const placed = model.mode === "pipeline" && current;
    const note = placed
      ? "the marks read the record — everything before this stage is done, this one is current, and everything after it is not reached. The preview below moves nothing."
      : `UNRESOLVED — ${model.unresolved && model.unresolved.reason ? model.unresolved.reason : model.reason || "this task's pipeline record cannot be read"}. The stages are drawn with nothing marked current; this is never read as the default path.`;
    modal.open({
      mode: "position",
      title,
      subtitle: placed ? `${current.position} of ${count} — ${current.title || current.id}` : "unresolved",
      pipeline: flow,
      position: placed ? { stage: current.id } : null,
      preview: flow.stages.length > 0,
      facts: placed
        ? [
            { label: "pipeline", value: `${model.pipeline.title || model.pipeline.id} (${model.pipeline.id})` },
            { label: "began", value: entered },
            { label: "in this stage", value: elapsed },
            ...(model.sinceCreated && model.sinceCreated.ok ? [{ label: "on this row", value: fmtDur(model.sinceCreated.ms) }] : []),
            { label: "stages", value: String(count) },
          ]
        : [
            { label: "pipeline", value: (model.unresolved && model.unresolved.pipeline) || "—" },
            { label: "stage", value: (model.unresolved && model.unresolved.stage) || "—" },
            { label: "stages", value: String(count || 0) },
          ],
      note,
      opener,
    });
    return model;
  }

  // One assignment press: the pipeline and stage the selects hold, or `clear`. It writes through the QUEUE's route (the
  // record's one door), then re-reads the window at the new clock so the stage, its position and its elapsed span come
  // from the record the write just produced — never from the form.
  async function pipeWindowAssign({ clear = false, doc = document } = {}) {
    if (pipeWindowState.busy) return null;
    const card = doc.getElementById(PIPE_CARD_ID);
    if (!card) return null;
    const note = card.querySelector("[data-pipew-assign-note]");
    const pipeSel = card.querySelector("select[data-pipew-pipe]");
    // `select[...]`, not the bare attribute: the stage ROWS carry `data-pipew-stage` too and they are drawn ABOVE the
    // form, so a bare lookup matches the first <li> — whose `.value` is undefined — and the press answers "choose a
    // pipeline and a stage first" for a stage the reader did choose.
    const stageSel = card.querySelector("select[data-pipew-stage]");
    const body = clear
      ? { clear: true }
      : { pipeline: pipeSel ? pipeSel.value : "", stage: stageSel ? stageSel.value : "" };
    if (!clear && (!body.pipeline || !body.stage)) {
      if (note) note.textContent = "choose a pipeline and a stage first";
      return null;
    }
    const { assistantId, taskId, opener } = pipeWindowState;
    if (!assistantId || !taskId) return null;
    pipeWindowState.busy = true;
    if (note) note.textContent = clear ? "clearing…" : "assigning…";
    // The card is repainted by the re-read, so a busy note is a status on the form, not a lock on the dialog: Esc still
    // closes it, and the write already sent is the server's to finish.
    try {
      const out = await queueAct(assistantId, "pipeline", { id: taskId, ...body });
      if (!out) {
        if (note) note.textContent = "the panel refused the change — see the error above";
        return null;
      }
      await openTaskPipelineWindow(assistantId, taskId, opener);
      // A successful assignment/clear is a QUEUE write, and any surface drawing a task's place from the queue has just
      // gone stale. One event on the document, carrying only the ids the window already holds: the Settings > Bundles
      // tab listens for it and re-reads when it is the tab on screen. A page with no such listener ignores it.
      try {
        document.dispatchEvent(new CustomEvent("wtgui:task-pipeline-assigned", { detail: { assistantId, taskId } }));
      } catch {
        /* an environment without CustomEvent (a stub document in a unit test) needs no notice */
      }
      return out;
    } finally {
      pipeWindowState.busy = false;
    }
  }

  // The reader's release of a cap or a routing-change park (§6.4): one queue write, then the window is re-read at the
  // new clock. It deliberately does NOT start anything — the row returns to `queued`, and the driver's next pass is
  // what starts its stage, exactly as for any other queued pipeline row.
  async function pipeWindowRelease(kind = "cap", { doc = document } = {}) {
    if (pipeWindowState.busy) return null;
    const card = doc.getElementById(PIPE_CARD_ID);
    const note = card ? card.querySelector("[data-pipew-assign-note]") : null;
    const { assistantId, taskId, opener } = pipeWindowState;
    if (!assistantId || !taskId) return null;
    pipeWindowState.busy = true;
    if (note) note.textContent = kind === "cap" ? "releasing the cap…" : "accepting the new routing…";
    try {
      const out = await queueAct(assistantId, "pipeline-release", { id: taskId, release: kind });
      if (!out) {
        if (note) note.textContent = "the panel refused the release — see the error above";
        return null;
      }
      await openTaskPipelineWindow(assistantId, taskId, opener);
      try {
        document.dispatchEvent(new CustomEvent("wtgui:task-pipeline-assigned", { detail: { assistantId, taskId } }));
      } catch {
        /* an environment without CustomEvent needs no notice */
      }
      return out;
    } finally {
      pipeWindowState.busy = false;
    }
  }

  // Delegated on the float (the pane is rebuilt on every change, so a per-row listener would die with it) and on the
  // dialog's own host for the keys. `capture` on the press is what keeps the row body's console opener from also firing:
  // one press, one window.
  function pipeWindowWire() {
    // The FLOW press is the row's own: capture, and stop before the row body's console opener can read it too. Two
    // presses on one row must never do two things.
    as$("assistant")?.addEventListener(
      "click",
      (e) => {
        const btn = e.target?.closest?.("[data-as-qflow]");
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        void openTaskPipelineFlow(btn.dataset.asQown, btn.dataset.asQflow, btn);
      },
      true,
    );
    as$("assistant")?.addEventListener(
      "click",
      (e) => {
        const btn = e.target?.closest?.("[data-as-qpipe]");
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        void openTaskPipelineWindow(btn.dataset.asQown, btn.dataset.asQpipe, btn);
      },
      true,
    );
    // THE ROW'S INITIATIVE CHIP (queue row 928), on the pipeline chip's line and routed the same way: capture, so the
    // row body's console opener cannot fire as well. A chip naming an initiative opens THAT card - the same opener the
    // chart's initiative chip publishes, so the press has one meaning on both surfaces. The muted "no initiative" chip
    // carries no id and opens the tab unfiltered, because there is no card to land on and a press that did nothing
    // would read as broken.
    as$("assistant")?.addEventListener(
      "click",
      (e) => {
        const btn = e.target?.closest?.("[data-as-qinit]");
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        const id = String(btn.dataset.asQinit || "").trim();
        if (id) openInitiativeCard(id);
        else openInitiativesTab();
      },
      true,
    );
    // THE NO WAVE CHIP (queue row 1243), routed the same way and for the same reason: it sits inside the card body,
    // which is the console opener, and a chip that also opened a console would be two actions on one press. The read
    // is the route's, and the picker it fills is drawn by the pane on the answer (public/board/queue-detail.js
    // openQueueWaveSuggest). Nothing is written here: the attach is the pick.
    as$("assistant")?.addEventListener(
      "click",
      (e) => {
        const btn = e.target?.closest?.("[data-as-qwave-open]");
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        void openQueueWaveSuggest(btn.dataset.asQown, btn.dataset.asQid);
      },
      true,
    );
    const host = document.getElementById(PIPE_WINDOW_ID);
    host?.addEventListener("keydown", (e) => {
      if (pipeWindowKey(e)) return;
    });
    // Choosing another pipeline redraws the stage list from THAT pipeline. A native select's change is the press; the
    // first paint and this handler share `pipeWindowStageOptions`, so the two can never offer different stages.
    host?.addEventListener("change", (e) => {
      const sel = e.target?.closest?.("[data-pipew-pipe]");
      if (!sel) return;
      // The same qualification as the assignment press: the stage rows carry this attribute too, and repainting the
      // first <li>'s innerHTML would replace the row the reader is looking at with a list of <option> elements.
      const stageSel = document.getElementById(PIPE_CARD_ID)?.querySelector?.("select[data-pipew-stage]");
      if (stageSel) stageSel.innerHTML = pipeWindowStageOptions(pipeWindowState.catalogue, sel.value, "");
    });
    // A press on the backdrop or the ✕ closes it; a press inside the card does not. The two assignment presses are the
    // card's own and are handled before the close test, so a press on them never reads as a backdrop press.
    host?.addEventListener("click", (e) => {
      if (e.target?.closest?.("[data-pipew-apply]")) {
        e.preventDefault();
        void pipeWindowAssign();
        return;
      }
      if (e.target?.closest?.("[data-pipew-clear]")) {
        e.preventDefault();
        void pipeWindowAssign({ clear: true });
        return;
      }
      if (e.target?.closest?.("[data-pipew-release]")) {
        e.preventDefault();
        const kind = e.target.closest("[data-pipew-release]").getAttribute("data-pipew-release") || "cap";
        void pipeWindowRelease(kind);
        return;
      }
      if (e.target === host || e.target?.closest?.("[data-pipew-close]")) {
        e.preventDefault();
        pipeWindowClose();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) pipeWindowTick(document);
    });
  }

  // ---- end the task pipeline window -------------------------------------------------------------

  // The two names the panel keeps reading after the move: the opener Settings > Bundles presses into, and the
  // wiring the page's own load-time statement calls at the point in assistant.js it always ran.
  return { openTaskPipelineWindow, pipeWindowWire };
};
