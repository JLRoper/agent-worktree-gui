// The turn fold's TWO SCROLL RULES and the routing that keeps them apart (queue row 1816).
//
// One fold gesture had three scroll writers on it and the reader's click owned none: the pane's foot stick, the
// rebuild's restore and app.js's page write. public/core/turn-scroll.js answers it with two rules, one cause each, and
// ONE door - and this file is the seam-free half of the proof. The geometry (a real press, a real typed sentence, the
// head's exact y) is tools/verify-turn-fold-owner.mjs, which drives a throwaway panel in a real browser.
//
// WHAT THIS FILE PROVES, and how each one is proven RED:
//
//   1. the table IS the routing: a press takes the manual entry and a typed send the auto entry, even when a caller
//      offers both, and a cause in neither runs nothing at all;
//   2. SWAP THE TWO ENTRIES AND BOTH PATHS REFUSE. The swapped copy is built from the shipped source and loaded in its
//      own context, and the same press and the same send that ran a moment ago are refused with "the two rules are
//      swapped" - so the gate this file checks is the gate that would fail, not a description of it;
//   3. AN AGENT'S TURN REACHES THE AUTO RULE ONLY IF THE ORIGIN GATE IS GONE. The ungated copy is built the same way,
//      and the watchdog turn that the shipped module refuses is RUN there (the landing is called) - which is what makes
//      the shipped refusal a measurement rather than a hope;
//   4. the shipped doors read the ONE origin fact (public/core/turn-origin.js) rather than testing for a missing record:
//      a press kind, a watchdog kind and a record nobody has taught the page all refuse, a `by: "reader"` record runs,
//      and NO record at all runs because the console's own box writes none;
//   5. the page's two call sites go through those doors - the click router offers `click`, the send path offers `send`
//      with the turn's own origin - so neither path can hand its gesture to the other rule.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../public/core/turn-scroll.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const page = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

// The ONE origin fact, the real module: these cases must be answered by the thing the page ships, not a stub of it.
await import("../public/core/turn-origin.js");
const origin = globalThis.wtTurnOrigin;

// ---- the harness ------------------------------------------------------------------------------------------------
// A fresh context per copy, so a swapped or ungated module cannot leak its state into the next case. The fake page is
// four elements: a turn head, the composer, the card body that is the pane's scroller, and the turn being landed.
const rect = (top, bottom) => ({ top, bottom, height: bottom - top, left: 0, right: 100, width: 100 });

function fakePage({ headTop = 300, composerTop = 500 } = {}) {
  const body = {
    isConnected: true,
    scrollTop: 0,
    scrollHeight: 340,
    clientHeight: 340,
    closest: (sel) => (sel === ".job.maximized" ? null : null),
  };
  const card = { dataset: { thread: "t-one" } };
  const withCard = (node) => Object.assign(node, { closest: (sel) => (sel === ".job" ? card : sel === ".job-body" ? body : null) });
  const head = withCard({ isConnected: true, dataset: { toggleTurn: "tkown1" }, getBoundingClientRect: () => rect(headTop, headTop + 40) });
  const composer = withCard({ isConnected: true, getBoundingClientRect: () => rect(composerTop, composerTop + 40) });
  const turn = withCard({ isConnected: true, getBoundingClientRect: () => rect(composerTop - 200, composerTop) });
  return { body, card, head, composer, turn };
}

function load(code) {
  const timers = [];
  const context = vm.createContext({
    wtTurnOrigin: origin,
    isCardScrollport: () => true,
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    // No ResizeObserver and no scrollBy on purpose: a rule that tries to move the PAGE cannot, so every case below is
    // about routing and nothing about geometry.
  });
  vm.runInContext(code, context, { filename: "turn-scroll.js" });
  const mod = context.wtTurnScroll;
  assert.ok(mod, "the module publishes wtTurnScroll");
  return { mod, timers, context };
}

const shipped = load(source);

// A rule the caller can watch: it counts its own calls instead of touching a page.
const spy = (name) => {
  const fn = () => {
    fn.calls += 1;
    return { rule: name };
  };
  fn.calls = 0;
  return fn;
};

// The two doors' own shape: `click` offers one rule and `send` the other, and both take opts through `run`.
const clickOpts = (page) => ({
  key: "tkown1",
  findHead: () => page.head,
  toggle: () => {},
  anchor: () => {},
});
const sendOpts = (page, extra = {}) => ({
  origin: null,
  composer: () => page.composer,
  turn: () => page.turn,
  anchor: () => {},
  run: () => {},
  ...extra,
});

// ---- 1. the table is the routing -------------------------------------------------------------------------------
test("each cause takes its own rule, and only its own, even when a caller offers both", () => {
  const { mod } = shipped;
  assert.deepEqual({ ...mod.RULES }, { manual: "pointer-click", auto: "typed-send" }, "one cause per rule, written once");

  const manual = spy("manual");
  const auto = spy("auto");
  const offered = { [mod.MANUAL]: manual, [mod.AUTO]: auto };

  const press = mod.run(mod.CLICK, offered, {});
  assert.equal(press.ran, true);
  assert.equal(press.rule, "manual");
  assert.equal(manual.calls, 1, "the press ran the manual rule");
  assert.equal(auto.calls, 0, "and never the auto one, though it was offered");

  const send = mod.run(mod.SEND, offered, { origin: null });
  assert.equal(send.ran, true);
  assert.equal(send.rule, "auto");
  assert.equal(auto.calls, 1, "the typed send ran the auto rule");
  assert.equal(manual.calls, 1, "and never the manual one, though it was offered");

  // A cause in neither entry runs nothing at all: there is no default rule.
  for (const cause of ["", "scroll", "resize", "tick", null, undefined, "pointer-click "]) {
    const none = mod.run(cause, offered, {});
    assert.equal(none.ran, false, `${JSON.stringify(cause)} is not a cause`);
    assert.equal(none.rule, "", "and it names no rule");
  }
  assert.equal(manual.calls, 1, "no rule ran for a cause the table does not name");
  assert.equal(auto.calls, 1);
  assert.equal(mod.ruleFor(mod.CLICK), "manual");
  assert.equal(mod.ruleFor(mod.SEND), "auto");
  assert.equal(mod.ruleFor("scroll"), "");
});

test("a door whose own rule was not offered is refused, and says which one it wanted", () => {
  const { mod } = shipped;
  const manual = spy("manual");
  const auto = spy("auto");
  // A caller that offers only the OTHER rule is told the two are swapped - which is the shape every swapped door takes.
  const wrongForManual = mod.run(mod.CLICK, { [mod.AUTO]: auto }, {});
  assert.equal(wrongForManual.ran, false);
  assert.match(wrongForManual.refused, /the two rules are swapped/);
  assert.equal(auto.calls, 0, "the auto rule does not stand in for the manual one");
  const wrongForSend = mod.run(mod.SEND, { [mod.MANUAL]: manual }, { origin: null });
  assert.equal(wrongForSend.ran, false);
  assert.match(wrongForSend.refused, /the two rules are swapped/);
  assert.equal(manual.calls, 0, "the manual rule does not stand in for the auto one");
  // Nothing offered at all is the plainer refusal.
  const nothing = mod.run(mod.CLICK, {}, {});
  assert.equal(nothing.ran, false);
  assert.match(nothing.refused, /the manual rule was not offered/);
});

// ---- 2. RED WAY ONE: the rules swapped -------------------------------------------------------------------------
// The mutation is applied to the SHIPPED source, so this is the file the page loads with one line changed - the exact
// mistake the table exists to make impossible.
const SWAP_FROM = "const RULES = Object.freeze({ [MANUAL]: CLICK, [AUTO]: SEND });";
const SWAP_TO = "const RULES = Object.freeze({ [MANUAL]: SEND, [AUTO]: CLICK });";

test("RED: with the two entries swapped, a press is routed into the auto rule and both doors refuse", () => {
  assert.ok(source.includes(SWAP_FROM), "the shipped table is where this mutation expects it");
  const swapped = load(source.replace(SWAP_FROM, SWAP_TO));
  assert.deepEqual({ ...swapped.mod.RULES }, { manual: "typed-send", auto: "pointer-click" }, "the swap landed");

  const manual = spy("manual");
  const auto = spy("auto");
  const offered = { [swapped.mod.MANUAL]: manual, [swapped.mod.AUTO]: auto };

  // THE TABLE ITSELF MIS-ROUTES: a press is now caused by the auto rule and a typed send by the manual one.
  const press = swapped.mod.run(swapped.mod.CLICK, offered, {});
  assert.equal(press.ran, true, "with both offered, a press is routed rather than refused");
  assert.equal(press.rule, "auto", "and it is routed INTO the rule it has nothing to do with");
  assert.equal(auto.calls, 1, "the auto rule ran for a pointer press");
  assert.equal(manual.calls, 0);
  const send = swapped.mod.run(swapped.mod.SEND, offered, { origin: null });
  assert.equal(send.rule, "manual", "and a typed send is routed into the manual rule");
  assert.equal(manual.calls, 1);
  assert.equal(auto.calls, 1);

  // THE DOORS THE PAGE ACTUALLY CALLS refuse both gestures, because each offers only its own rule: this is the shape
  // the defect would take on the page, and the reason the routing table is checked at all.
  const page = fakePage();
  const pressed = swapped.mod.click(clickOpts(page));
  const sent = swapped.mod.send(sendOpts(page));
  assert.equal(pressed.ran, false);
  assert.equal(sent.ran, false);
  assert.match(String(pressed.refused), /not offered|swapped/, "a refusal names the routing as the reason");
  assert.match(String(sent.refused), /not offered|swapped/);

  // …and the shipped copy runs the same two gestures, which is the green half measured beside the red one.
  const good = fakePage();
  const goodPress = shipped.mod.click(clickOpts(good));
  const goodSend = shipped.mod.send(sendOpts(good));
  assert.equal(goodPress.ran, true);
  assert.equal(goodPress.rule, "manual", "a press on the shipped table runs the manual rule");
  assert.equal(goodSend.ran, true);
  assert.equal(goodSend.rule, "auto", "a typed send runs the auto one");
});

// ---- 3. RED WAY TWO: an agent's turn reaching the auto rule -----------------------------------------------------
const GATE_FROM = '      if (!wrote) return { ran: false, rule, refused: "an agent-initiated turn moves nothing: only a person typing in the box runs the auto rule" };';
const GATE_TO = "      void wrote; // the gate removed: this copy runs the landing for any turn";

test("RED: without the origin gate an agent's turn runs the auto rule and its landing", () => {
  assert.ok(source.includes(GATE_FROM), "the shipped gate is where this mutation expects it");
  const ungated = load(source.replace(GATE_FROM, GATE_TO));
  const page = fakePage();
  let landed = 0;
  const agentTurn = { kind: "watchdog", reason: "[watch] a run worth reporting" };

  // The shipped module refuses this turn by name, and the landing is never called.
  let shippedLanded = 0;
  const refused = shipped.mod.send(sendOpts(page, { origin: agentTurn, run: () => (shippedLanded += 1) }));
  assert.equal(refused.ran, false, "an agent's turn never reaches the auto rule on the page we ship");
  assert.match(refused.refused, /agent-initiated turn moves nothing/, "and the refusal says why");
  assert.equal(shippedLanded, 0, "the landing is not called for a turn nobody typed");

  // The ungated copy runs it: this is the red the shipped refusal is measured against.
  const ran = ungated.mod.send(sendOpts(page, { origin: agentTurn, run: () => (landed += 1) }));
  assert.equal(ran.ran, true, "with the gate gone the same turn runs the auto rule");
  assert.equal(landed, 1, "and its landing is called - which is the defect the gate exists to stop");
});

// ---- 4. the doors read the ONE fact, not a missing record -------------------------------------------------------
test("the auto rule's gate is the origin fact: a person's own words only", () => {
  const { mod } = shipped;
  const page = fakePage();
  const run = () => {};

  // A person: no record at all (the console's own box writes none), or a door that names the reader.
  for (const [label, record] of [
    ["no record at all", null],
    ["a record that names the reader", { kind: "assistant-reply", by: "reader" }],
  ]) {
    const r = mod.send(sendOpts(page, { origin: record, run }));
    assert.equal(r.ran, true, `${label} is the reader's own send, so the auto rule runs`);
    assert.equal(r.rule, "auto");
  }

  // Nobody else, including the three presses and a kind the page has never been taught.
  for (const record of [
    { kind: "watchdog" },
    { kind: "assistant-wake", reason: "[watch] a run finished" },
    { kind: "assistant-spawn" },
    { kind: "assistant-message" },
    { kind: "subagent-delivery" },
    { kind: "continue-press", via: "not-running pill" },
    { kind: "retry-press", via: "retry turn" },
    { kind: "panel-press", via: "ask owner" },
    { kind: "a-writer-added-later" },
    {},
    "watchdog",
  ]) {
    const r = mod.send(sendOpts(page, { origin: record, run }));
    assert.equal(r.ran, false, `${JSON.stringify(record)} moves nothing`);
    assert.match(r.refused, /agent-initiated turn moves nothing/);
  }

  // The gate is asked of the module by name, at call time: a page whose fact says otherwise is obeyed.
  const real = shipped.context.wtTurnOrigin;
  shipped.context.wtTurnOrigin = { ...real, readerWrote: () => false };
  try {
    const r = mod.send(sendOpts(page, { origin: null, run }));
    assert.equal(r.ran, false, "the rule asks the fact, it does not decide for it");
  } finally {
    shipped.context.wtTurnOrigin = real;
  }
  assert.equal(mod.send(sendOpts(page, { origin: null, run })).ran, true, "back to the shipped fact");
});

test("the manual rule needs a pointer press and nothing else", () => {
  const { mod } = shipped;
  const page = fakePage();
  const good = mod.click(clickOpts(page));
  assert.equal(good.ran, true);
  assert.equal(good.rule, "manual");
  assert.equal(good.key, "tkown1");

  // No head to hold is a refusal, not a rule that runs blind.
  const none = mod.click({ ...clickOpts(page), findHead: () => null });
  assert.equal(none.ran, false);
  assert.match(none.refused, /no turn head/);

  // A head that is gone from the page is the same refusal.
  const detached = mod.click({ ...clickOpts(page), findHead: () => ({ isConnected: false }) });
  assert.equal(detached.ran, false);

  // A send never reaches the manual rule, and a press never reaches the auto one: the doors offer one rule each.
  const sent = mod.send(sendOpts(page));
  assert.equal(sent.rule, "auto", "the send door's rule is the auto one");
  assert.notEqual(sent.rule, "manual");
});

// ---- 5. the page's call sites go through the doors --------------------------------------------------------------
test("the click router offers the press to `click`, and the send path offers the typed send to `send`", () => {
  const router = page("public/board/click-router.js");
  const app = page("public/app.js");
  assert.match(router, /wtTurnScroll\.click\(\{/, "the turn head's press goes through the manual door");
  assert.match(router, /findHead: \(\) => document\.querySelector\(`\[data-toggle-turn="\$\{CSS\.escape\(key\)\}"\]`\)/, "and it holds the SAME key the toggle works on, so a starred copy resolves its own head");
  assert.doesNotMatch(router, /wtTurnScroll\.send\(/, "a press never offers the send path's rule");

  assert.match(app, /wtTurnScroll\.send\(\{/, "the reader's own send goes through the auto door");
  assert.match(app, /origin: turn \? turn\.origin : null/, "and it hands the rule the turn's OWN origin record, which is where the gate reads");
  assert.match(app, /composer: \(\) => cardNow\(\)\?\.querySelector\("\.reply"\)/, "the composer is resolved on the card the press came from");
  assert.doesNotMatch(app, /wtTurnScroll\.click\(/, "the send path never offers the press's rule");

  // And the module is loaded before both, so a call site cannot run against nothing.
  const html = page("public/index.html");
  const k = html.indexOf('<script src="/core/turn-scroll.js"></script>');
  const a = html.indexOf('<script src="/app.js"></script>');
  assert.ok(k > 0, "public/index.html loads /core/turn-scroll.js");
  assert.ok(a > k, "before app.js, which calls it at send time");
  assert.ok(html.indexOf('<script src="/board/click-router.js"></script>') > k, "and after the router that calls it on a press");
  assert.ok(k > html.indexOf('<script src="/core/turn-origin.js"></script>'), "the origin fact is loaded first, because the auto rule asks it");
});
