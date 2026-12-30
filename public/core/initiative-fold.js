// initiative-fold.js - the Initiatives tab's small rules, as pure functions with a test beside them.
//
// WHY THIS IS A MODULE AND NOT THREE LINES IN THE HANDLER. Each rule here has a wrong answer that still looks right
// on a screenshot, which is exactly the kind that ships:
//
//   * A PRESS ON A CARD means one of four things depending on where it landed. Answering "the card toggles" for
//     every press inside it folds the initiative out from under a reader who pressed a worktree link; answering
//     "only controls act" for every press leaves the title card dead. The four answers, and which one wins, are the
//     function below.
//   * THE DESCRIPTION'S PREVIEW is "the first two lines and then three dots" - and the dots are a lie when the text
//     fits, or when the cut halved a word. The `...` is the caller's to draw, but where the text stops is decided
//     here so it can be tested without a browser: the layout says where line two ends, this backs that offset up to
//     a whole word.
//   * THE PER-ASSISTANT STRIP is four chips in a fixed order, zeros included, because a strip that grew a chip when
//     a count stopped being zero would shift the row sideways every time work moved. The fifth state the route
//     counts - ready - is the one exception, drawn only while it has work, because a zero ready chip would widen
//     every strip for a state most rows never enter. The order, the labels and the tones are one list here, so the
//     pane cannot draw three of them and forget the fourth.
//
// Published on globalThis as `wtInitiativeFold`, loaded as a classic script by public/index.html (before
// assistant.js) and imported by test/initiative-fold.test.js - the same load contract public/core/search-dismiss.js
// has. Nothing here touches the DOM: `press` takes a node that can answer `closest`/`contains`, so the test can
// answer it with stubs.
(function (root) {
  "use strict";

  // Three ASCII dots, the marker the panel's folded command cards already end with. Drawn in its own span so the
  // text a copy takes is the description itself, not a sentence that ends in punctuation it never had.
  const DOTS = "...";

  // A folded description is the first two lines the card actually draws, at any width.
  const PREVIEW_LINES = 2;

  // ---- what a press inside an initiative card means ------------------------------------------------
  // The description's header answers first: it toggles the description and nothing else. Then the TITLE CARD, which
  // is itself a button - so it must be answered before the "acts on itself" rule, or the head button would swallow
  // every press on the title and the card would never fold. Then anything that acts on itself - a link, a button, a
  // box being typed in, or any element that says so with `data-init-act`. Then the card's own dead space. On a card
  // that is already unfolded, a press on the body's dead space (the chips, the "edited two days ago" hint) means
  // nothing at all: folding an initiative out from under a reader who was reading it is worse than a press that does
  // nothing.
  const DESC_SELECTOR = "[data-init-desc-fold]";
  const HEAD_SELECTOR = "[data-init-card-toggle]";
  const SELF_SELECTOR = "a, button, input, textarea, select, [data-init-act]";

  const KINDS = Object.freeze(["none", "outside", "description", "self", "card"]);

  function contains(card, node) {
    if (!card || !node) return false;
    if (card === node) return true;
    return typeof card.contains === "function" && Boolean(card.contains(node));
  }

  /**
   * What a press on `target` means, inside initiative card `card`.
   *
   *   "none"        nothing: a press this pane does not answer (a synthetic event, a press on the open body's dead
   *                 space)
   *   "outside"     the press is not inside the card at all - the caller's other controls answer it
   *   "description" fold or unfold that initiative's description, and leave the card open
   *   "card"        fold or unfold the initiative
   *   "self"        a control that acts on itself: a project fold, a worktree link, an assistant's name, Edit
   *
   * `open` is the card's own state, because a folded card is all title card: a press anywhere on it unfolds it.
   */
  function press(target, { card = null, open = true } = {}) {
    if (!target) return "none";
    if (card && !contains(card, target)) return "outside";
    const near = (selector) => (typeof target.closest === "function" ? target.closest(selector) : null);
    if (near(DESC_SELECTOR)) return "description";
    if (near(HEAD_SELECTOR)) return "card";
    if (near(SELF_SELECTOR)) return "self";
    return open ? "none" : "card";
  }

  // ---- the folded description's text ---------------------------------------------------------------
  /**
   * The preview text for a description the layout cut at `at`.
   *
   * `at` is the character offset the folded section's line box ends after - a fact only the browser has, since it
   * depends on the width the card is drawn at and the font it is drawn in. Everything from `at` on is out of the
   * preview, and the last partial word comes out with it: the cut backs up to the whitespace before it, because a
   * preview that ends "…onto Ok" reads as a typo. A cut at or past the end is no cut at all - a description that
   * fits its two lines comes back whole, and the caller draws no dots.
   *
   * Paragraph breaks are kept: the text is never flattened, so a preview of two short paragraphs reads as those
   * two paragraphs and a preview of one long one ends at the word the second line stops on.
   */
  function cut(text, at) {
    const src = String(text == null ? "" : text).replace(/\r\n?/g, "\n");
    const limit = Math.max(0, Math.min(src.length, Math.floor(Number(at) || 0)));
    if (!src || limit >= src.length) return { text: src, truncated: false };
    const head = src.slice(0, limit);
    // The layout stopped BETWEEN two words when the character it did not draw is whitespace: then the head already
    // ends on a whole word and there is nothing to back up over. Otherwise the word at the cut is a partial one and
    // the preview ends before it - that is the whole point of backing up.
    const space = head.search(/\s\S*$/);
    const between = /\s/.test(src.charAt(limit));
    // No whitespace to back up to (one unbreakable token, a URL), or only the one at the very start: the layout's
    // own offset is the honest answer, mid-word and all.
    const keep = between ? limit : space > 0 ? space : head.length;
    const preview = head.slice(0, keep).replace(/\s+$/, "");
    return { text: preview, truncated: Boolean(preview) };
  }

  // ---- the per-assistant strip --------------------------------------------------------------------
  // The order a task moves through, which is also the order the reader reads the strip in: queued first because it
  // is the state before running. `tone` is the chip class the panel already has for that state - running `good`,
  // parked `warn`, and nothing new for the two quiet states: a fourth colour for the state that has not started yet
  // would make the strip read as four different things instead of one count of four buckets.
  //
  // READY IS THE FIFTH, AND THE ONE CHIP DRAWN ONLY WHEN IT HAS A COUNT. The queue's five states are queued,
  // running, ready, parked and done (lib/assistant/queue.js), and ready is the row whose work is finished and whose
  // branch is pushed with an open, mergeable pull request - waiting on a reviewer, not on a run. A zero ready chip
  // would widen every strip on the tab for a state most rows never enter, so a strip with no ready work keeps the
  // four always-drawn chips and a strip with ready work draws all five; the chips then add up to the task count the
  // row shows, which the four-chip strip could not do while it dropped the ready bucket. Its blue is the Links
  // classifier's own ready literal (public/core/link-kind.js `READY_TONE`), asked for at draw time because that
  // module loads after this one: the same word paints one colour on both surfaces.
  const COUNT_CHIPS = Object.freeze([
    { key: "queued", label: "queued", tone: "", what: "queued on this initiative's worktrees - filed and not started yet" },
    { key: "running", label: "running", tone: "good", what: "running on this initiative's worktrees, right now" },
    { key: "ready", label: "ready", tone: "is-ready", optional: true, what: "ready on this initiative's worktrees - finished work waiting on a reviewer, not on a run" },
    { key: "done", label: "completed", tone: "", what: "completed on this initiative's worktrees" },
    { key: "parked", label: "parked", tone: "warn", what: "parked on this initiative's worktrees - waiting on something outside the assistant" },
  ]);

  /**
   * The chips, in order: four always, five when the ready count is above zero.
   *
   * A zero among the four is drawn as a zero rather than left out, so those columns never shift sideways. A zero
   * ready is left out, per the reader's rule: five chips when ready is counted, four when it is not. `style` is the
   * chip's own ink when it has one - only ready does, and only while it is drawn.
   */
  function countChips(counts) {
    const c = counts || {};
    const readyInk = () => {
      const classifier = root.wtLinkKind;
      const tone = classifier && classifier.READY_TONE;
      return tone && tone.color ? String(tone.color) : "";
    };
    return COUNT_CHIPS
      .map((chip) => ({ chip, n: Math.max(0, Math.floor(Number(c[chip.key]) || 0)) }))
      .filter(({ chip, n }) => !chip.optional || n > 0)
      .map(({ chip, n }) => {
        const tone = n ? chip.tone : "";
        const ink = chip.key === "ready" && n ? readyInk() : "";
        return {
          key: chip.key,
          label: chip.label,
          count: n,
          zero: n === 0,
          tone,
          cls: `chip${tone ? ` ${tone}` : ""}${n ? "" : " is-zero"}`,
          style: ink ? `color:${ink}` : "",
          text: `${n} ${chip.label}`,
          title: `${n} task${n === 1 ? "" : "s"} ${chip.what}`,
        };
      });
  }

  // ---- the exact tasks, under one assistant --------------------------------------------------------
  // A task's state, in the reader's four words and the panel's own tones: running is `good`, parked is `warn`, and
  // the two quiet states stay quiet. `done` is drawn as "done" HERE and as "completed" in the count strip: the strip
  // counts a bucket, the row names the state the queue file stores, and both are the same four states.
  const TASK_STATE_INFO = Object.freeze([
    { id: "queued", label: "queued", tone: "", what: "filed on this initiative's worktrees and not started yet" },
    { id: "running", label: "running", tone: "good", what: "live on this initiative's worktrees right now" },
    { id: "parked", label: "parked", tone: "warn", what: "parked on this initiative's worktrees, waiting on something outside the assistant" },
    { id: "done", label: "done", tone: "", what: "finished on this initiative's worktrees" },
  ]);

  /**
   * The chip one task row wears. An unknown or missing state is drawn as itself rather than dropped: a row the queue
   * cannot place is still a task the reader should see, and a blank chip would read as a rendering defect.
   */
  function taskChip(state) {
    const id = String(state == null ? "" : state);
    const info = TASK_STATE_INFO.find((row) => row.id === id) || null;
    const label = info ? info.label : id || "unknown";
    const tone = info ? info.tone : "";
    return {
      state: id,
      label,
      tone,
      cls: `chip init-task-state${tone ? ` ${tone}` : ""}`,
      title: info ? info.what : `the queue stores "${id || "(no state)"}" for this task`,
    };
  }

  /**
   * The key one assistant's task fold is kept under: the initiative AND the assistant, because two assistants under
   * one initiative fold separately, and the same assistant under two initiatives is two rows in two cards.
   */
  function taskFoldKey(initiativeId, assistantId) {
    return `${String(initiativeId == null ? "" : initiativeId)}::${String(assistantId == null ? "" : assistantId)}`;
  }

  // ---- the cards one fold draws, and how many of them ------------------------------------------------
  // A compact card is the QUEUE's own card (public/queue-cards.js `taskCardHtml`, mode "compact"), so this module
  // decides only the two things the fold adds: WHICH cards come first, and HOW MANY are painted before the reader
  // asks for the rest. An assistant can carry 169 rows on one initiative, and painting all of them into a tab that
  // is usually closed is the cost this window exists to avoid.
  //
  // THE ORDER. Running, then queued, then parked - the states somebody is acting on or waiting on - then the most
  // recent done rows. Within a bucket the caller's order is kept: the route hands the rows newest activity first, so
  // the first `running` row is the one that moved most recently. It is the queue pane's own bucket order
  // (`QUEUE_BUCKET` in queue-cards.js), so the two surfaces cannot disagree about which task matters now.
  const TASK_CARD_BUCKET = Object.freeze({ running: 0, queued: 1, parked: 2, done: 3 });
  // How many cards a fold draws before its "show more": enough that an assistant with a handful of rows is complete
  // on the first look, few enough that the fold never becomes the tab's whole height.
  const TASK_CARD_FIRST = 6;
  // What one press adds, the queue pane's own slice size, so the two "more" controls move in the same steps.
  const TASK_CARD_MORE = 50;

  /**
   * The rows in the order a fold draws them: the states being acted on first, then the finished ones.
   */
  function taskCardOrder(rows) {
    const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
    return list
      .map((row, at) => ({ row, at }))
      .sort((a, b) => {
        const ab = TASK_CARD_BUCKET[String(a.row.state || "")];
        const bb = TASK_CARD_BUCKET[String(b.row.state || "")];
        return (ab === undefined ? 2 : ab) - (bb === undefined ? 2 : bb) || a.at - b.at;
      })
      .map((x) => x.row);
  }

  /**
   * The window one fold paints: the first `shown` rows in `taskCardOrder`, and an honest count of what is left.
   *
   * `hidden` is the number NOT drawn, `more` is how many one press adds (never more than is left), and `total` is
   * every row the fold holds - the number the count chip beside the fold already carries. `shown` below one is the
   * first window rather than an empty list: a fold that opens on nothing is not a state any caller asked for.
   */
  function taskCardWindow(rows, shown = TASK_CARD_FIRST) {
    const ordered = taskCardOrder(rows);
    const want = Math.max(1, Math.floor(Number(shown)) || TASK_CARD_FIRST);
    const visible = ordered.slice(0, want);
    const hidden = ordered.length - visible.length;
    return { visible, hidden, more: Math.min(TASK_CARD_MORE, hidden), total: ordered.length };
  }

  // ---- one line of an initiative's history ---------------------------------------------------------
  /**
   * What one stored event says, in the reader's words.
   *
   * The actor is the point: the history exists so a removal can be judged against who put the tree there, and a fold
   * that said "attached a tree" without naming who would leave the reader exactly where the guess was. `reader` is
   * drawn as "you" (the panel's own word for the person pressing), an assistant keeps its id, and the time is handed
   * back untouched for the caller to draw - `at` is the ISO string, and the relative sentence belongs to the page's
   * clock, not to this module.
   */
  function historyLine(event) {
    const ev = event && typeof event === "object" ? event : {};
    const by = String(ev.by || "reader");
    const who = by === "reader" ? "you" : by;
    const name =
      String(ev.tree || "")
        .replace(/\\/g, "/")
        .replace(/\/+$/, "")
        .split("/")
        .filter(Boolean)
        .pop() || String(ev.tree || "");
    let what;
    switch (String(ev.action || "")) {
      case "create":
        what = "created this initiative";
        break;
      case "edit":
        what = `edited ${String(ev.detail || "the words").trim() || "the words"}`;
        break;
      case "attach":
        what = name ? `attached ${name}` : ev.assistant ? `recorded ${String(ev.assistant)}` : "attached a worktree";
        break;
      case "detach":
        what = name ? `removed ${name}` : "removed a worktree";
        break;
      default:
        what = "changed this initiative";
    }
    return { who, what, at: typeof ev.at === "string" ? ev.at : null };
  }

  // ---- the initiative's route mark -----------------------------------------------------------------
  // A FOLDED INITIATIVE MUST SAY WHERE THE WORK HAS GOT TO. Round A found the folded card spent its pixels on the
  // title and the description preview and showed nothing about the thing the tab exists for; round B's second
  // finding was that the tab has no rank. The mark is the smallest honest answer: one dot per wave in the wave's own
  // derived state, and a label naming the current station - both read straight from the payload, never invented. A
  // wave with no state is drawn idle, a store that cannot be read says so instead of saying "no waves", and an
  // initiative with no waves says that.
  const WAVE_TONES = Object.freeze({
    running: "is-running",
    ready: "is-ready",
    blocked: "is-blocked",
    unknown: "is-unknown",
    done: "is-done",
    abandoned: "is-abandoned",
    empty: "is-empty",
    unentered: "is-unentered",
  });

  /**
   * The route mark for one initiative: `{ dots, label, tone, title }`.
   *
   * `dots` is one entry per wave, in position order as the route returned them, carrying the wave's own `state` and
   * whether it is the one `waveCurrentId` names. `label` is the status word the folded row shows - "W3 running", or
   * the honest "no waves" / "waves unreadable". `tone` is the class the pill wears, from the same state vocabulary.
   */
  function routeGlyph(init, waveStatus = null) {
    const unreadable = Boolean(waveStatus && waveStatus.readable === false);
    if (unreadable) {
      return {
        dots: [],
        label: "waves unreadable",
        tone: "is-unknown",
        title: `the wave store cannot be read, so this initiative's position is unknown: ${String(waveStatus.error || "no reason given")}`,
      };
    }
    const waves = Array.isArray(init && init.waves) ? init.waves : [];
    if (!waves.length) {
      return { dots: [], label: "no waves", tone: "is-idle", title: "no wave is recorded on this initiative yet - a wave is a named position a task joins by naming its id" };
    }
    const currentId = init && init.waveCurrentId ? String(init.waveCurrentId) : "";
    const dots = waves.map((w) => {
      const state = String((w && w.state) || "empty");
      return {
        id: String((w && w.id) || ""),
        position: Number(w && w.position) > 0 ? Number(w.position) : null,
        state,
        tone: WAVE_TONES[state] || "is-empty",
        current: Boolean(currentId) && String((w && w.id) || "") === currentId,
      };
    });
    const current = dots.find((d) => d.current) || null;
    const why = current ? String((waves.find((w) => String(w && w.id) === current.id) || {}).stateWhy || "") : "";
    const label = current ? `W${current.position || "?"} ${current.state}` : `${dots.length} wave${dots.length === 1 ? "" : "s"}`;
    const route = dots.map((d) => `W${d.position || "?"} ${d.state}${d.current ? " (current)" : ""}`).join(", ");
    return {
      dots,
      label,
      tone: current ? current.tone : "is-idle",
      title: `${route} - the current station is the one the stated order makes current${why ? `: ${why}` : ""}`,
    };
  }

  // ---- the ledger: one horizontal bar per wave -------------------------------------------------------
  // THE MARK BESIDE AN INITIATIVE'S TITLE is a small ledger (row 1386, the shape the reader chose in three
  // rounds of cards: the taller-bars mock, wave-stack-taller-bars-2026-12-22.html, in the reader's reports
  // folder). One horizontal bar per wave, wave one on top, each bar split in proportion to that wave's OWN
  // cards by state - done, running, not started, parked. The five rules, and what each one protects:
  //
  //   1. EVERY BAR IS THE FULL LEDGER_WIDTH (58px), whatever that wave's card count. The bar's length is the
  //      column's own measure, not a second reading of the count: a proportional length drew a ten-card wave
  //      long and a one-card wave as a stub, so the column read as a ragged staircase. The counts are still in
  //      the bar - its segments share the 58px in proportion to that wave's OWN cards (the stylesheet's
  //      `flex: <count>`), which is where a reader compares waves anyway.
  //   2. ROW HEIGHT IS min(8, max(1.5, 64 / waves)) (`ledgerRow`): taller bars while the initiative is short,
  //      and the block never grows past `LEDGER_MAX` however many waves are added.
  //   3. ROWS SIT FLUSH with a 1px dark line inside each row's top edge (the stylesheet's inset shadow). That
  //      is the separator, and it costs no height - which is why the height rule has no gap term.
  //   4. A PARKED SEGMENT IS THE SAME BOX AS EVERY OTHER, its amber the only thing that marks it. Row 1509 drew
  //      it at half height as a second channel; the READER DROPPED THAT ON 2026-12-30 because it carried no
  //      second meaning: no full-height amber stands beside it, no other state draws a band, and the amber means
  //      parked alone - so the band and the hue said one fact twice, and the band is gone. The rule is measured at
  //      an 8px row and at a 2.13px one by tools/verify-wave-ledger.mjs.
  //   5. THE RUNNING SEGMENT CARRIES A 1PX LIGHTER OUTLINE (the stylesheet).
  //
  // THE COUNTS COME FROM THE SNAPSHOT THE EXPANDED CARD ALREADY BUILDS. `init.waves[].members` is folded on
  // the read (lib/waves.js `waveLane`) for every initiative, open or folded, so nothing here opens a card,
  // fetches anything or reads a second store: the counts are one reduce over members. That reduce is
  // memoised on the waves array itself (`ledgerCounts`), so a repaint pays it once per initiative per
  // snapshot - the array is replaced when the snapshot is - and a closed card costs nothing after the first
  // paint. tools/verify-wave-ledger.mjs measures what the uncached path would add per paint.
  const LEDGER_WIDTH = 58;
  const LEDGER_MAX = 64;
  const LEDGER_ROW_MAX = 8;
  const LEDGER_ROW_MIN = 1.5;
  const LEDGER_STATES = ["done", "running", "queued", "parked"];
  const ledgerCounts = new WeakMap();

  /** The height of one bar at `waves` waves: min(8, max(1.5, 64 / waves)). */
  function ledgerRow(waves) {
    const n = Math.max(1, Number(waves) || 0);
    return Math.min(LEDGER_ROW_MAX, Math.max(LEDGER_ROW_MIN, LEDGER_MAX / n));
  }

  // A wave's own cards in the four channels the ledger draws. A NAMED ABANDONMENT IS CLOSED WORK - the lane
  // draws it in place of a state word for the same reason - so it counts as done, never as the state the row
  // happened to be in when it was abandoned.
  function ledgerCount(wave) {
    const counts = { done: 0, running: 0, queued: 0, parked: 0 };
    for (const m of Array.isArray(wave && wave.members) ? wave.members : []) {
      if (!m || m.abandoned || m.state === "done") counts.done += 1;
      else if (m.state === "running") counts.running += 1;
      else if (m.state === "parked") counts.parked += 1;
      else counts.queued += 1;
    }
    return counts;
  }

  /**
   * The ledger for one initiative: `{ bars, waves, rowH, height, width, label, tone, title }`.
   *
   * `bars` is one entry per wave in position order, each `{ id, position, total, width, segs }` where a
   * segment is `{ key, n, cls }` and `cls` is the state's own class. `label`, `tone` and `title` are the
   * route mark's - the status word beside the ledger still says where the work has got to, and the title
   * still names every wave, so the block is never colour alone.
   */
  function waveLedger(init, waveStatus = null) {
    const route = routeGlyph(init, waveStatus);
    const waves = Array.isArray(init && init.waves) ? init.waves : [];
    const rowH = ledgerRow(waves.length);
    let bars = waves.length ? ledgerCounts.get(waves) : null;
    if (!bars && waves.length) {
      const counted = waves.map((wave) => ({ wave, counts: ledgerCount(wave) }));
      const totalOf = (c) => LEDGER_STATES.reduce((sum, k) => sum + c[k], 0);
      bars = counted.map(({ wave, counts }) => {
        const total = totalOf(counts);
        return {
          id: String((wave && wave.id) || ""),
          position: Number(wave && wave.position) > 0 ? Number(wave.position) : null,
          total,
          width: LEDGER_WIDTH,
          segs: LEDGER_STATES.filter((k) => counts[k] > 0).map((k) => ({ key: k, n: counts[k], cls: `is-${k}` })),
        };
      });
      ledgerCounts.set(waves, bars);
    }
    const n = waves.length;
    return {
      ...route,
      bars: bars || [],
      waves: n,
      rowH: n ? rowH : 0,
      // The arithmetic height, for a test and a tooltip; the DOM is what proves it (the rows are what lay out).
      height: n ? Math.min(LEDGER_MAX, rowH * n) : 0,
      width: LEDGER_WIDTH,
    };
  }

  // ---- the board's tags: the chips a card draws, the filter, and its URL record ---------------------
  // THE CHIP CAP IS THREE. An initiative may carry as many tags as it wants, but a card's facts row is a summary and
  // a seventh chip would push the waves chip off a narrow rail: the card draws the FIRST THREE in the registry's order
  // and one "+N" chip for the rest. Where the rest are listed is the expanded card's business (and the +N chip's own
  // title), never the folded row's - the folded row is the whole card for a reader who has not pressed it.
  const TAG_CHIP_FIRST = 3;

  /**
   * The tags one card draws: `{ head, rest, hidden, total }`.
   *
   * `head` is the first `limit` tags (three by default), `rest` what the +N chip stands for, `hidden` its number. A
   * tag with no registry entry is dropped by the caller before this is asked - an id the registry cannot name draws
   * nothing rather than a chip reading "[object Object]".
   */
  function tagChips(tags, limit = TAG_CHIP_FIRST) {
    const list = Array.isArray(tags) ? tags.filter(Boolean) : [];
    const n = Math.max(1, Math.floor(Number(limit)) || TAG_CHIP_FIRST);
    return { head: list.slice(0, n), rest: list.slice(n), hidden: Math.max(0, list.length - n), total: list.length };
  }

  /**
   * Does an initiative match the tag filter?
   *
   * `tagIds` is the card's own list (absent = none), `selected` the ids the filter row has pressed, and `mode` "any"
   * (a card matching ONE selected tag) or "all" (a card matching EVERY one). NO SELECTED TAG IS NO FILTER, which is
   * what makes the row's default - every tag pressed - show the whole board, and what stops a reader who unpressed the
   * last tag from staring at an empty pane with no idea why. An UNTAGGED card is out under any non-empty selection:
   * "show me the SSO work" must not include the work with no tags at all.
   */
  function tagFilterMatch(tagIds, selected, mode = "any") {
    const have = Array.isArray(tagIds) ? tagIds.map((id) => String(id ?? "")).filter(Boolean) : [];
    const want = Array.isArray(selected) ? selected.map((id) => String(id ?? "")).filter(Boolean) : [];
    if (!want.length) return true;
    if (!have.length) return false;
    if (String(mode) === "all") return want.every((id) => have.includes(id));
    return want.some((id) => have.includes(id));
  }

  /** "a,b , c" -> ["a","b","c"]: the spelling a URL query and a stored record both use, deduped in place. */
  function tagFilterParse(value) {
    const out = [];
    const src = Array.isArray(value) ? value.join(",") : String(value == null ? "" : value);
    for (const part of src.split(",")) {
      const id = part.trim();
      if (id && !out.includes(id)) out.push(id);
    }
    return out;
  }

  /**
   * The URL half of the filter's saved state, as a query string WITHOUT the leading "?".
   *
   * `tags: null` is the default (every tag pressed) and writes NOTHING - a page with no tag filter keeps the plain
   * URL it had. A list writes `initTags=…`, and "all" adds `initTagMode=all`; "any" is the default and is left out, so
   * the shortest URL is the commonest state. `{ tags: [] }` is a filter with nothing pressed, which `tagFilterMatch`
   * reads as no filter - it still writes nothing, because it IS nothing to persist.
   */
  function tagFilterQuery(state) {
    const ids = state && state.tags !== null && state.tags !== undefined ? tagFilterParse(state.tags) : [];
    const mode = String(state && state.mode) === "all" ? "all" : "any";
    if (!ids.length) return "";
    const params = [`initTags=${encodeURIComponent(ids.join(","))}`];
    if (mode === "all") params.push("initTagMode=all");
    return params.join("&");
  }

  /**
   * The filter a URL carries, or `null` when it carries none.
   *
   * `null` and `{ tags: [] }` are different facts: no `initTags` parameter at all means the reader has never filtered
   * (every tag pressed), while `initTags=` with nothing after it means they unpressed them all - which is a filter
   * with nothing to match, and the pane draws it rather than pretending it did not happen. The caller falls back to
   * localStorage only on `null`.
   */
  function tagFilterFromUrl(search) {
    let q;
    try {
      q = new URLSearchParams(String(search == null ? "" : search).replace(/^\?/, ""));
    } catch {
      return null;
    }
    if (!q.has("initTags")) return null;
    return { tags: tagFilterParse(q.get("initTags")), mode: q.get("initTagMode") === "all" ? "all" : "any" };
  }

  root.wtInitiativeFold = {
    DOTS, PREVIEW_LINES, KINDS, COUNT_CHIPS, TASK_STATE_INFO, TASK_CARD_BUCKET, TASK_CARD_FIRST, TASK_CARD_MORE,
    TAG_CHIP_FIRST,
    press, cut, countChips, historyLine, taskChip, taskFoldKey, taskCardOrder, taskCardWindow, routeGlyph,
    waveLedger, ledgerRow, LEDGER_WIDTH, LEDGER_MAX, LEDGER_ROW_MAX, LEDGER_ROW_MIN,
    tagChips, tagFilterMatch, tagFilterParse, tagFilterQuery, tagFilterFromUrl,
  };
})(globalThis);
