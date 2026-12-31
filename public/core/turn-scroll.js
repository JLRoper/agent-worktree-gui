// core/turn-scroll.js - the turn fold's two scroll rules, one owner each, and the routing that keeps them apart.
//
// WHY THIS FILE EXISTS (queue row 1816). One fold gesture had three scroll writers acting on it and the reader's click
// owned none of them:
//
//   public/board/conversation.js   the rebuild put the card body back on its foot when it was at its foot, and put the
//                                  page back to the scrollY it had - the streaming pane's follow rule applied to a hand
//   public/board/job-line.js       `stickCardBodySoon` / `stickCardBody` then stuck that body to its new foot in the
//                                  animation frame after the repaint (the pane's own follow rule again)
//   public/app.js                  `keepInPlace` measured the head, toggled, and wrote `window.scrollBy` - the PAGE,
//                                  even when the box that moved was the card's own body
//
// So a click on a collapsed turn's head in the rail's Chat pane moved the head 215 px: measured, this tree, before this
// module (tools/verify-turn-fold-owner.mjs case 1: y 194.5 -> 409.5, body scrollTop 215 -> 0). The click had a
// correction; it went to the wrong scroller, and two other writers were still free to move the one it missed.
//
// THE TWO RULES, AND THE ONE CAUSE EACH MAY BE REACHED FROM:
//
//   manual   `pointer-click` only. A real press on a turn head. The head the reader pressed keeps its exact pixel y in
//            whichever scroller holds it - the card's own body when the sheet makes it a scroller (a maximized card,
//            the rail's Chat pane), the page everywhere else - on three passes (now, the next task, and 80 ms later,
//            which is when a repaint has settled). It takes the reading anchor down for the length of the gesture
//            (public/board/anchor.js) so the anchor cannot answer the same growth a frame later, in the other
//            direction.
//   auto     `typed-send` only, AND only when a person typed the words (public/core/turn-origin.js `readerWrote`).
//            The reader's own send: the new turn's bottom edge is seated at the composer's top edge and the composer
//            does not move, so the turn grows UPWARD. Written through the composer's own scroller - never the page on
//            a card that has a pane, which is the defect row 968 measured (a page write scrolled the whole board while
//            the console it meant to land on sat where it already was).
//   neither  a turn an agent, a watchdog or a watch started, and a Continue press: neither rule runs, because the
//            auto rule's gate is the origin record and the manual rule's gate is a pointer press. And because nothing
//            may move, the pane's own rebuild restore stands down too - `still(body, offset)` keeps the line the reader
//            already had while the new turn is drawn under it, on the same passes a fold gets.
//
// THE HOLD. While a rule owns a gesture, `holdsBody(body)` is true for the body it owns, and the page's other scroll
// writers ask before they act: the pane's foot stick stands down (a hand opened a turn; the pane is not following a
// line), and the rebuild does not re-place the body before the rule has corrected the head. The hold expires on its
// own clock, so a page that never reaches its last pass cannot leave a body frozen.
//
// No DOM at load: the two rules take their elements through getters, so a test can drive them with fakes (the routing
// test is test/turn-scroll-owner.test.js) and the page drives them with the real card (the geometry is
// tools/verify-turn-fold-owner.mjs). Published on globalThis as `wtTurnScroll`; loaded after turn-fold.js and
// turn-origin.js, before app.js in public/index.html.
(function (root) {
  "use strict";

  // THE CAUSES. A cause is what happened, not who called: a press on a head, or a typed send answering. Nothing else
  // in the page is either of them, which is why nothing else can reach a rule.
  const CLICK = "pointer-click";
  const SEND = "typed-send";
  const MANUAL = "manual";
  const AUTO = "auto";

  // ONE CAUSE, ONE RULE. This table IS the routing: a press runs the manual rule and a typed send runs the auto rule,
  // and a cause that is in neither runs nothing. Swap two entries here and every one of these paths refuses.
  const RULES = Object.freeze({ [MANUAL]: CLICK, [AUTO]: SEND });

  // How long a rule holds the scroll for one gesture: longer than the last pass (80 ms), shorter than a reader's next
  // action.
  const HOLD_MS = 1200;
  // A correction bigger than this is not this gesture's growth - it is the board rearranging - and chasing it would be
  // worse than letting it move. The same bound `keepInPlace` has always used.
  const MAX_DELTA = 600;

  let Hold = null;

  function ruleFor(cause) {
    const c = String(cause == null ? "" : cause);
    for (const rule of Object.keys(RULES)) if (RULES[rule] === c) return rule;
    return "";
  }

  // Is a fold rule holding this place right now? `body` null asks about the gesture as a whole; a body asks about its
  // CARD, because the repaint replaces the node the gesture started on and the new one must be held too.
  function holdsBody(body, now = Date.now()) {
    if (!Hold || !Hold.owner) return false;
    if (now > Hold.until) {
      Hold = null;
      return false;
    }
    if (body === undefined || body === null) return true;
    if (Hold.body === body) return true;
    const thread = body && typeof body.closest === "function" ? String(body.closest(".job")?.dataset?.thread || "") : "";
    return Boolean(Hold.thread && thread && thread === Hold.thread);
  }

  function holdOwner() {
    return holdsBody(undefined) ? Hold.owner : "";
  }

  // What a rule is holding, for a caller that has to say why it stood down.
  function holding() {
    return holdsBody(undefined) ? { ...Hold } : null;
  }

  function release() {
    Hold = null;
  }

  // ---- the still rule ------------------------------------------------------------------------------------------
  // NOT A THIRD CAUSE. A turn that is not the reader's own arrives COLLAPSED and moves NOTHING (queue row 1816): an
  // agent's turn, a watchdog's, a watch's, a Continue press. Nothing opens and nothing is followed, so there is no cause
  // for a rule to answer - but the pane's own rebuild restore is still a writer, and it broke that promise on its own:
  // it placed the FRESH body before the new turn was laid out, so the box's maximum was the short one it had at that
  // moment and the reader's line came back 56 px up (measured, tools/verify-turn-fold-owner.mjs case 5b: body 120 -> 64
  // on a watch arrival; 654 -> 19 on a Continue press, identical on the base because this write is the base's).
  //
  // So this keeps a place the reader ALREADY HAD, across the same passes a fold gets, because the content the rebuild
  // is still drawing changes that maximum on each one. It is asked only where the reader's line must stay: a compact
  // board card's restore is the same code, and holding there would freeze a body the sheet does not even scroll.
  const STILL_MS = HOLD_MS;
  let Still = null;

  // Is an arrival holding this body's line right now? `body` null asks about any of them.
  function stillHolds(body, now = Date.now()) {
    if (!Still) return false;
    if (now > Still.until) {
      Still = null;
      return false;
    }
    if (body === undefined || body === null) return true;
    if (Still.body === body) return true;
    const thread = body && typeof body.closest === "function" ? String(body.closest(".job")?.dataset?.thread || "") : "";
    return Boolean(Still.thread && thread && thread === Still.thread);
  }

  // Both kinds of hold, for the writers that must stand down for either: a fold gesture's (the reader moved something)
  // and an arrival's (the reader moved nothing, and the panel must not either).
  function holdsPlace(body, now = Date.now()) {
    return holdsBody(body, now) || stillHolds(body, now);
  }

  // Seat a body at the place the rebuild intends - the offset the reader had, or its foot when the pane was following -
  // and keep it there while the rebuild's own content lands. Returns what it wrote, so a caller (and the routing test)
  // can say which pass moved the box.
  //
  // `offset` is a number, or the word "foot" for the maximum the box has at each pass. A pass only writes while the box
  // is still where the last pass left it: a writer that is not this one (the reader's own scroll, a gesture that has
  // taken the body) ends the hold rather than being overwritten by it.
  const FOOT = "foot";
  function still(body, offset, opts = {}) {
    if (!body || !body.isConnected) return { ran: false, refused: "no card body to hold" };
    const foot = offset === FOOT;
    const want = foot ? FOOT : Math.max(0, Math.round(Number(offset) || 0));
    const thread = String(body.closest?.(".job")?.dataset?.thread || "");
    Still = { body, thread, offset: want, foot, mine: Math.round(body.scrollTop), until: (Number(opts.now) || Date.now()) + STILL_MS };
    const writes = [];
    const seat = (label) => {
      const s = Still;
      const b = s && s.body;
      if (!b || !b.isConnected) return;
      if (Math.abs(Math.round(b.scrollTop) - s.mine) > 1) {
        Still = null; // somebody else moved it, and that somebody is not this hold
        return;
      }
      const max = Math.max(0, b.scrollHeight - b.clientHeight);
      const to = s.foot ? max : Math.min(s.offset, max);
      const from = Math.round(b.scrollTop);
      if (Math.abs(from - to) < 1) return;
      b.scrollTop = to;
      s.mine = Math.round(b.scrollTop);
      writes.push({ what: "body.scrollTop", from, to: s.mine, pass: label });
      // The box has just been placed by the panel, so the record the next append path reads is this one, not the short
      // box the rebuild measured a moment ago.
      if (typeof root.noteCardBodyScroll === "function") root.noteCardBodyScroll(b, 0);
    };
    seat("now");
    if (typeof root.setTimeout === "function") {
      root.setTimeout(() => seat("t+0"), 0);
      root.setTimeout(() => seat("t+80"), 80);
      // The card's stored console heights and fitted rows land after any frame, and each one changes the maximum this
      // seat is clamped by - the same reason the auto rule keeps its clock for the length of its hold.
      root.setTimeout(() => seat("t+400"), 400);
    }
    return { ran: true, rule: "still", offset: want, foot, body: true, writes };
  }

  function stillRelease() {
    Still = null;
  }

  // ---- the two rules -------------------------------------------------------------------------------------------
  // The scroller a head lives in: the card's own body when the sheet draws it as one (the same question
  // board/job-line.js `isCardScrollport` answers), else null - "the page".
  function scrollportOf(el) {
    const body = el && typeof el.closest === "function" ? el.closest(".job-body") : null;
    if (!body) return null;
    const isPort = typeof root.isCardScrollport === "function" ? root.isCardScrollport(body) : Boolean(body.closest?.(".job.maximized"));
    return isPort ? body : null;
  }

  // ONE write, to the box that actually moved. A page card gets the page write `keepInPlace` always used; a card in a
  // pane gets that pane's own scrollTop, which is the correction the click has never had.
  function writeScroll(body, delta, writes) {
    const d = Math.round(Number(delta) || 0);
    if (!d) return 0;
    if (body && body.isConnected) {
      const from = body.scrollTop;
      const max = Math.max(0, body.scrollHeight - body.clientHeight);
      const to = Math.max(0, Math.min(from + d, max));
      if (to === from) return 0;
      body.scrollTop = to;
      if (writes) writes.push({ what: "body.scrollTop", from: Math.round(from), to: Math.round(to), delta: d });
      return to - from;
    }
    if (body) return 0;
    if (typeof root.programmaticScroll === "function") root.programmaticScroll();
    if (typeof root.scrollBy === "function") root.scrollBy(0, d);
    if (writes) writes.push({ what: "window.scrollBy", delta: d });
    return d;
  }

  // THE MANUAL RULE. `findHead` is a getter because the repaint replaces the node: it is called before the toggle and
  // again on every pass, and it must answer the SAME head (the fold key, public/turns.js `data-toggle-turn`).
  function manualRule(opts = {}) {
    const findHead = typeof opts.findHead === "function" ? opts.findHead : () => null;
    const el = findHead();
    if (!el || !el.isConnected) return { ran: false, refused: "no turn head on the page to hold" };
    const y = el.getBoundingClientRect().top;
    const body = scrollportOf(el);
    if (Hold) {
      Hold.body = body || null;
      Hold.thread = String(el.closest?.(".job")?.dataset?.thread || "");
    }
    const writes = [];
    if (typeof opts.anchor === "function") opts.anchor(HOLD_MS);
    if (typeof opts.toggle === "function") opts.toggle(opts.key);
    const correct = (label) => {
      const after = findHead();
      if (!after || !after.isConnected) return;
      const nowY = after.getBoundingClientRect().top;
      const delta = nowY - y;
      if (!delta || Math.abs(delta) >= MAX_DELTA) return;
      // The box is re-resolved from the CURRENT head every pass: a repaint replaces the card and its body with it,
      // so the node captured before the toggle is detached and a write to it would move nothing.
      const box = scrollportOf(after);
      if (Hold) Hold.body = box || null;
      const moved = writeScroll(box, delta, writes);
      if (moved && writes.length) writes[writes.length - 1].pass = label;
    };
    // Three passes: this task (the repaint is synchronous here), the next task (a writer that ran after it), and the
    // one 80 ms out where a rebuild has settled - the same three the page's own accordions use.
    correct("now");
    if (typeof root.setTimeout === "function") {
      root.setTimeout(() => correct("t+0"), 0);
      root.setTimeout(() => {
        correct("t+80");
        if (typeof root.refreshAnchorBaseline === "function") root.refreshAnchorBaseline();
      }, 80);
    }
    return { ran: true, rule: MANUAL, key: String(opts.key == null ? "" : opts.key), y, body: Boolean(body), writes };
  }

  // THE AUTO RULE. `run` is the landing (the fold book plus the repaint); `composer` and `turn` are getters, so the
  // same two elements are measured before and after it.
  function autoRule(opts = {}) {
    const composer = typeof opts.composer === "function" ? opts.composer : () => null;
    const turn = typeof opts.turn === "function" ? opts.turn : () => null;
    const before = composer();
    const y0 = before && before.isConnected ? before.getBoundingClientRect().top : null;
    // The composer's own scroller is the only box this rule may write. On a board card it is the page, and the rule
    // writes nothing there: row 968's measurement is that the layout carries the box, and a page write scrolled the
    // whole board through its projects.
    const body = before ? scrollportOf(before) : null;
    const writes = [];
    if (Hold) {
      Hold.body = null;
      Hold.thread = String(before?.closest?.(".job")?.dataset?.thread || "");
    }
    if (typeof opts.anchor === "function") opts.anchor(HOLD_MS);
    if (typeof opts.run === "function") opts.run();
    const correct = (label) => {
      const c = composer();
      if (!c || !c.isConnected) return;
      // The pane is re-resolved with the composer: the landing repaints the card, and the node captured before it is
      // gone.
      const box = scrollportOf(c);
      if (Hold) Hold.body = box || null;
      // THE ONLY BOX THIS RULE MAY WRITE IS THE CARD'S OWN PANE, and on a board card there is none: row 968's
      // measurement is that the layout carries that box, and a page write scrolled the whole board through its
      // projects. So a card with no scrollport is a refusal to write, never a page write.
      if (!box) return;
      // (a) the composer stays put.
      if (y0 != null) {
        const moved = c.getBoundingClientRect().top - y0;
        if (moved && Math.abs(moved) < MAX_DELTA) writeScroll(box, moved, writes);
      }
      // (b) the new turn's bottom edge sits at the composer's top edge, so what grew is the turn's own height ABOVE it.
      //
      // NO MAX_DELTA HERE. That bound is the manual rule's guard against chasing a board rearrangement under a pressed
      // head; this rule is seating a turn whose console is drawn a moment after the landing, and the distance is
      // whatever the card has already grown. Measured on this tree (tools/verify-turn-fold-owner.mjs case 4): the new
      // turn's foot was 630 px below the composer once its console arrived, and a 600 px bound refused exactly that
      // correction. The box's own maximum is the only bound, and a pass that lands short is taken again below.
      const t = turn();
      if (!t || !t.isConnected) return;
      const gap = t.getBoundingClientRect().bottom - c.getBoundingClientRect().top;
      if (gap) writeScroll(box, gap, writes);
      if (writes.length) writes[writes.length - 1].pass = label;
    };
    correct("now");
    // AND IT KEEPS THE PLACE UNTIL THE TURN HAS SETTLED. A landing grows after every pass above: the fresh body is
    // laid out short, the answered turn's console is filled a moment later, the card's stored heights are applied and
    // the rows are fitted. Measured on this tree, case 4: the "now" pass could write only 31 px because that was the
    // box's whole maximum at the time, and the content that arrived afterwards left the new turn's foot 1130.8 against
    // a composer at 500.8. So the rule re-seats on its own clock for the length of its hold, re-resolving the composer
    // and the turn each pass (the landing repaints the card, so the nodes captured before it are gone), and stands down
    // the moment the hold expires or another gesture takes it.
    let watcher = null;
    const deadline = (Number(opts.now) || Date.now()) + HOLD_MS - 100;
    const owned = () => Boolean(Hold) && Hold.cause === String(SEND);
    const stop = () => {
      if (watcher) watcher.disconnect();
      watcher = null;
    };
    // A growth between two passes is the same correction one frame earlier; the observer follows the turn the landing
    // draws now, not the node it drew before the repaint.
    const observe = () => {
      if (typeof root.ResizeObserver !== "function" || !owned()) return;
      const target = turn();
      if (!target || !target.isConnected) return;
      if (watcher && watcher.__turn === target) return;
      stop();
      watcher = new root.ResizeObserver(() => correct("grew"));
      watcher.__turn = target;
      watcher.observe(target);
    };
    observe();
    const sweep = () => {
      if (!owned() || Date.now() >= deadline) {
        stop();
        if (typeof root.refreshAnchorBaseline === "function") root.refreshAnchorBaseline();
        return;
      }
      correct("settle");
      observe();
      if (typeof root.setTimeout === "function") root.setTimeout(sweep, 100);
    };
    if (typeof root.setTimeout === "function") {
      root.setTimeout(() => {
        correct("t+0");
        observe();
      }, 0);
      root.setTimeout(() => {
        correct("t+80");
        if (typeof root.refreshAnchorBaseline === "function") root.refreshAnchorBaseline();
      }, 80);
      root.setTimeout(sweep, 160);
    }
    const after = composer();
    const t = turn();
    return {
      ran: true,
      rule: AUTO,
      composerTop: y0,
      composerAfter: after && after.isConnected ? after.getBoundingClientRect().top : null,
      turnBottom: t && t.isConnected ? t.getBoundingClientRect().bottom : null,
      body: Boolean(body),
      writes,
    };
  }

  const IMPL = { [MANUAL]: manualRule, [AUTO]: autoRule };

  // ONE DOOR. `impl` is the rule the caller believes it is running; a cause whose rule was not offered is refused
  // rather than run, which is what makes the wrong rule unreachable from the other path. The auto rule is gated again
  // here, on the one origin fact, so no caller can hand it a machine's turn.
  function run(cause, impl, opts = {}) {
    const rule = ruleFor(cause);
    if (!rule) return { ran: false, rule: "", refused: `no rule is caused by ${JSON.stringify(String(cause == null ? "" : cause))}` };
    const offered = impl && typeof impl === "object" ? impl : {};
    const fn = offered[rule];
    if (typeof fn !== "function") {
      const other = rule === MANUAL ? AUTO : MANUAL;
      return {
        ran: false,
        rule,
        refused: offered[other]
          ? `the ${other} rule was offered for the ${rule} cause: the two rules are swapped`
          : `the ${rule} rule was not offered for its own cause`,
      };
    }
    if (rule === AUTO) {
      const origin = root.wtTurnOrigin;
      const wrote = origin && typeof origin.readerWrote === "function" ? origin.readerWrote(opts.origin) : opts.origin == null;
      if (!wrote) return { ran: false, rule, refused: "an agent-initiated turn moves nothing: only a person typing in the box runs the auto rule" };
    }
    const now = Number(opts.now) || Date.now();
    Hold = { owner: rule, body: null, until: now + HOLD_MS, cause: String(cause) };
    let result;
    try {
      result = fn({ ...opts, now });
    } catch (err) {
      release();
      throw err;
    }
    return { ran: true, rule, ...(result && typeof result === "object" ? result : { result }) };
  }

  // The two named doors the page uses. `click` offers the manual rule and `send` the auto one, so each path can only
  // ever run its own - and each still goes through the table above, which is where a swap would be caught.
  function click(opts = {}) {
    return run(CLICK, { [MANUAL]: IMPL[MANUAL] }, opts);
  }
  function send(opts = {}) {
    return run(SEND, { [AUTO]: IMPL[AUTO] }, opts);
  }

  root.wtTurnScroll = {
    CLICK,
    SEND,
    MANUAL,
    AUTO,
    RULES,
    HOLD_MS,
    MAX_DELTA,
    STILL_MS,
    FOOT,
    ruleFor,
    holdsBody,
    holdsPlace,
    holdOwner,
    holding,
    release,
    stillHolds,
    still,
    stillRelease,
    scrollportOf,
    run,
    click,
    send,
    manualRule,
    autoRule,
  };
})(globalThis);
