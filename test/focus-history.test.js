// The focus walk's ledger: public/core/focus-history.js, and the arithmetic Ctrl+P and Ctrl+Shift+P drive.
//
// WHY THIS FILE EXISTS. The reader's four decisions are one sentence each and each one can be broken by a small
// rewrite: repeated Ctrl+P goes one stop FURTHER BACK because a walk stop does not reorder the ledger; the stop
// becomes the head, so two boxes toggle on one press each way and a third is still reachable on the next press;
// both ends wrap; and a stop is every text box that took focus, deduped and capped at 100. The walk itself is the
// page's job (public/assistant.js resolves a key to a box and opens what holds it), so every rule that can be
// pinned without a DOM is pinned here - a page that breaks one of them fails these tests before a browser is warm.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import "../public/core/focus-history.js";

const F = globalThis.wtFocusHistory;
if (!F) throw new Error("public/core/focus-history.js publishes no globalThis.wtFocusHistory");

const stop = (name, extra = {}) => ({ key: `thread:${name}:reply`, thread: name, assistant: "", role: "reply", ...extra });
const keys = (list) => list.map((e) => e.key);

// A storage stub with the two methods the module reads, and one that refuses both, because a browser with storage
// off still has to walk the ledger it holds in memory.
const store = (initial = null) => {
  const box = { value: initial };
  return {
    getItem: () => box.value,
    setItem: (_k, v) => {
      box.value = String(v);
    },
    box,
  };
};
const refusing = () => ({
  getItem: () => {
    throw new Error("storage off");
  },
  setItem: () => {
    throw new Error("storage off");
  },
});

test("a stop is recorded at the front, and a second focus of the same box moves it there instead of doubling it", () => {
  let list = [];
  list = F.record(list, stop("a"));
  list = F.record(list, stop("b"));
  list = F.record(list, stop("c"));
  assert.deepEqual(keys(list), ["thread:c:reply", "thread:b:reply", "thread:a:reply"], "most recent first");
  list = F.record(list, stop("a"));
  assert.deepEqual(keys(list), ["thread:a:reply", "thread:c:reply", "thread:b:reply"], "a re-focused box is one stop, at the head");
  assert.equal(list.length, 3, "dedupe by key, never by identity");
});

test("the ledger is capped at 100, and it is the OLDEST stop that leaves", () => {
  let list = [];
  for (let i = 0; i < 105; i += 1) list = F.record(list, stop(`t${i}`));
  assert.equal(list.length, F.CAP, `the cap is ${F.CAP}`);
  assert.equal(F.CAP, 100, "the reader's number");
  assert.equal(list[0].key, "thread:t104:reply", "the newest stop is the head");
  assert.equal(list[99].key, "thread:t5:reply", "the hundred newest survive");
  assert.equal(list.some((e) => e.key === "thread:t4:reply"), false, "the five oldest left");
});

test("next goes one stop BACK through the ledger, and the ledger's order does not move under the walk", () => {
  const list = [stop("a"), stop("b"), stop("c")]; // a is the head, c the oldest
  const before = keys(list);
  const first = F.next(list, 0);
  const second = F.next(list, first.at);
  assert.equal(first.entry.key, "thread:b:reply");
  assert.equal(second.entry.key, "thread:c:reply", "a second press goes one stop FURTHER back");
  assert.deepEqual(keys(list), before, "the walk reads the order, it never writes it");
});

test("the box the walk stops on becomes the head: two boxes toggle on one press each way, and a third is one press further", () => {
  const list = [stop("a"), stop("b"), stop("c")];
  const back = F.next(list, 0);
  assert.equal(back.entry.key, "thread:b:reply");
  const forward = F.prev(list, back.at);
  assert.equal(forward.entry.key, "thread:a:reply", "Ctrl+Shift+P walks forward toward the head, from the stop it is standing on");
  assert.equal(F.prev(list, back.at).at, 0, "the promotion is the index, not a rewrite of the list");
  assert.equal(F.next(list, back.at).entry.key, "thread:c:reply", "and the promotion did not swallow the stop behind it");
  assert.equal(F.next(list, F.next(list, back.at).at).entry.key, "thread:a:reply", "so the third press wraps back round to the head");
});

test("both ends wrap: back from the oldest lands on the head, forward from the head lands on the oldest", () => {
  const list = [stop("a"), stop("b"), stop("c")];
  assert.equal(F.next(list, 2).entry.key, "thread:a:reply", "Ctrl+P on the oldest wraps to the head");
  assert.equal(F.next(list, 2).at, 0);
  assert.equal(F.prev(list, 0).entry.key, "thread:c:reply", "Ctrl+Shift+P on the head wraps to the oldest");
  assert.equal(F.prev(list, 0).at, 2);
  assert.equal(F.wrap(3, 3), 0, "wrap is the one arithmetic both ends use");
  assert.equal(F.wrap(-1, 3), 2);
});

test("one box in the ledger wraps onto itself rather than landing nowhere", () => {
  const list = [stop("a")];
  const step = F.next(list, 0);
  assert.equal(step.at, 0);
  assert.equal(step.entry.key, "thread:a:reply");
  assert.equal(F.prev(list, 0).at, 0);
});

test("a stop that no longer resolves is stepped over, and a ledger with nothing left answers nothing", () => {
  const list = [stop("a"), stop("gone"), stop("c")];
  const resolves = (entry) => entry.key !== "thread:gone:reply";
  const step = F.walk(list, 0, 1, resolves);
  assert.equal(step.entry.key, "thread:c:reply", "the dead stop is skipped, not landed on");
  assert.deepEqual(step.skipped, ["thread:gone:reply"], "and the press can say which one it passed");
  const none = F.walk([stop("gone"), stop("gone-2")], 0, 1, () => false);
  assert.equal(none.entry, null, "a ledger where nothing resolves lands nowhere, and says so");
  assert.equal(none.at, -1);
  // With a dead stop as the ONLY other entry, the press comes back round to the box it started on - the wrap is not
  // a refusal.
  const round = F.walk([stop("a"), stop("gone")], 0, 1, resolves);
  assert.equal(round.entry.key, "thread:a:reply");
});

test("the ledger reads back from this browser, and a browser that refuses storage still walks what it holds", () => {
  const s = store();
  F.write(s, [stop("a"), stop("b")]);
  assert.deepEqual(keys(F.read(s)), ["thread:a:reply", "thread:b:reply"]);
  assert.deepEqual(
    JSON.parse(s.box.value),
    [
      { key: "thread:a:reply", thread: "a", assistant: "", role: "reply" },
      { key: "thread:b:reply", thread: "b", assistant: "", role: "reply" },
    ],
    "the record is plain JSON, one entry per stop",
  );
  s.box.value = "{not json";
  assert.deepEqual(F.read(s), [], "garbage reads as an empty ledger rather than a throw");
  assert.deepEqual(F.read(refusing()), []);
  assert.equal(F.write(refusing(), [stop("a")]).length, 1, "a refused write answers what the page still holds");
  assert.equal(F.KEY, "wtgui.focusWalk", "the key is the reader's own, per browser");
});

test("a box's key is its id, else its card's thread plus its role - and a thread with a colon still splits", () => {
  assert.equal(F.stopKey({ id: "job-prompt" }), "id:job-prompt");
  assert.equal(F.stopKey({ id: "job-prompt", thread: "x", role: "reply" }), "id:job-prompt", "an id wins: it is unique in the document");
  assert.equal(F.stopKey({ thread: "fx-agent-1", role: "reply" }), "thread:fx-agent-1:reply");
  assert.equal(F.stopKey({ thread: "", role: "reply" }), null, "a box with no stable address is not a stop");
  assert.equal(F.stopKey({}), null);
  assert.deepEqual(F.keyParts("id:as-first-text"), { id: "as-first-text", thread: "", role: "" });
  assert.deepEqual(F.keyParts("thread:a:b:reply"), { id: "", thread: "a:b", role: "reply" });
  assert.deepEqual(F.keyParts("nonsense"), { id: "", thread: "", role: "" });
});

test("clean keeps the first of a repeated key and drops the entries that carry no key", () => {
  const list = F.clean([{ key: "id:a" }, { key: "" }, null, { key: "id:a" }, { key: "id:b" }]);
  assert.deepEqual(keys(list), ["id:a", "id:b"]);
});

// ---- the landing's flash (queue row 1613) ---------------------------------------------------------------------
//
// THE WALK HANDS THE BOX IT LANDED IN TO THE FLASH. The page half is public/assistant.js - `landStop` asks for the
// flash with the box it just focused, and `flashLandedBox` puts a class on that box and takes it back on a timer - so
// this file reads those two functions out of the file and drives them with the two browser facts they use, a class
// list and a timer, the way test/agent-card-scroll-pin.test.js drives the console's scroller. No DOM is needed for
// either question: WHERE the call sits in landStop is read from the source, and WHAT it does is run in a sandbox.
//
// Why it is pinned at all: the flash is one line in a 12,000-line file and three separate lookings could each break
// it silently - a call put before the focus (a folded card's box flashes while it is still `display: none`), a class
// the sheet does not draw (a rename on one side), and a timer that never takes the class back (a second landing on
// the same box would then restart the fade or leave it stuck on).
const assistantSource = readFileSync(new URL("../public/assistant.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const feedbackSource = readFileSync(new URL("../public/feedback.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");

/** The body of one top-level function in public/assistant.js, by brace count. A rename fails here on purpose. */
function fnSource(name) {
  const start = assistantSource.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `public/assistant.js still declares ${name}()`);
  let depth = 0;
  for (let i = assistantSource.indexOf("{", start); i < assistantSource.length; i += 1) {
    if (assistantSource[i] === "{") depth += 1;
    else if (assistantSource[i] === "}") {
      depth -= 1;
      if (depth === 0) return assistantSource.slice(start, i + 1);
    }
  }
  throw new Error(`${name}() has no closing brace`);
}

// The class name and the fallback length as the page writes them, so a rename or a second opinion about the number
// the sheet falls back to (1300 ms) is the failure under test.
const FLASH_CLASS = (() => {
  const m = /const FOCUS_FLASH = "([^"]+)";/.exec(assistantSource);
  assert.ok(m, "public/assistant.js still names the landing flash's class in one constant");
  return m[1];
})();
const FLASH_MS = (() => {
  const m = /const FOCUS_FLASH_MS = (\d+);/.exec(assistantSource);
  assert.ok(m, "public/assistant.js still names the sheet's fallback length in one constant");
  return Number(m[1]);
})();

// The two functions, run against the one browser fact focusFlashMs reads (the computed --flash-ring) and the timers.
const flashKit = (ring = "40ms") => {
  const sandbox = {
    document: { documentElement: {} },
    getComputedStyle: () => ({ getPropertyValue: () => ring }),
    setTimeout,
    clearTimeout,
  };
  vm.createContext(sandbox);
  vm.runInContext(
    [
      `const FOCUS_FLASH = ${JSON.stringify(FLASH_CLASS)};`,
      `const FOCUS_FLASH_MS = ${FLASH_MS};`,
      fnSource("focusFlashMs"),
      fnSource("flashLandedBox"),
      "globalThis.flash = flashLandedBox; globalThis.flashMs = focusFlashMs;",
    ].join("\n"),
    sandbox,
  );
  return sandbox;
};

const fakeBox = () => {
  const classes = new Set();
  return {
    offsetWidth: 0,
    classes,
    classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
  };
};

test("the walk hands the box it landed in to the flash, after the focus and only once the box took the caret", () => {
  const body = fnSource("landStop");
  const flashAt = body.indexOf("flashLandedBox(box)");
  const focusAt = body.indexOf("box.focus(");
  assert.ok(flashAt > 0, "landStop() calls flashLandedBox(box): the walk hands the landed element to the flash");
  assert.ok(focusAt > 0 && flashAt > focusAt, "and it asks AFTER the focus, so a card the landing had to open is already painted");
  assert.match(body, /if \(document\.activeElement !== box\) return false;/, "the flash is reached only when the box really took the caret");
  assert.doesNotMatch(body, /flashLandedBox\((?!box\))/, "the flash is asked for the BOX, never the card around it");
});

test("the flash class is the sheet's, drawn as the clarify card's ring at the reader's flash time", () => {
  const cls = FLASH_CLASS.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.equal(FLASH_MS, 1300, "the page's fallback is the length the sheet draws when --flash-ring is unset");
  assert.match(
    feedbackSource,
    new RegExp(`\\.${cls}\\s*\\{[^}]*animation:\\s*flash-focus-ring\\s+var\\(--flash-ring,\\s*1300ms\\)\\s+ease-out;`),
    "feedback.css draws the class with the ring keyframe at --flash-ring",
  );
  assert.match(
    feedbackSource,
    /@keyframes flash-focus-ring \{\s*from \{ box-shadow: 0 0 0 2px #a371f7 inset, 0 0 12px rgba\(163, 113, 247, \.45\); \}\s*to \{ box-shadow: 0 0 0 2px transparent inset, 0 0 0 rgba\(163, 113, 247, 0\); \}/,
    "the keyframe is flash-clarify-ring's own shape: a 2px inset ring and a 12px glow fading to nothing",
  );
  assert.match(
    feedbackSource,
    new RegExp(`@media \\(prefers-reduced-motion: reduce\\) \\{\\s*\\.${cls} \\{ animation: none;`),
    "reduced motion keeps the ring and stops the animation, as the sheet's other motion is switched off",
  );
});

test("the flash is a class and a timer: on the landed box, back off after the flash time, never restarted on a live one", async () => {
  const kit = flashKit(" 40ms ");
  assert.equal(kit.flashMs(), 40, "the reader's flash time is what the timer counts down");
  const box = fakeBox();
  kit.flash(box);
  assert.equal(box.classList.contains(FLASH_CLASS), true, "the landed box wears the class");
  assert.ok(box._focusFlashT, "and carries the timer that will take it back");
  const first = box._focusFlashT;
  kit.flash(box); // a second landing inside the flash window
  assert.equal(box._focusFlashT, first, "a box that is already flashing keeps the animation it has");
  assert.equal(box.classList.contains(FLASH_CLASS), true);
  await new Promise((resolve) => setTimeout(resolve, 140));
  assert.equal(box.classList.contains(FLASH_CLASS), false, "the class is taken back after the flash time, so the next landing starts clean");
  assert.equal(box._focusFlashT, null);

  // The reader's number decides the length; an unset or unreadable one falls back to the sheet's own 1300 ms.
  assert.equal(flashKit(" 900ms ").flashMs(), 900);
  assert.equal(flashKit("").flashMs(), FLASH_MS);
  assert.equal(flashKit("nonsense").flashMs(), FLASH_MS);
  // Nothing to flash is not a throw: a landing that did not resolve never reaches here, and a bare node must not.
  assert.doesNotThrow(() => kit.flash(null));
  assert.doesNotThrow(() => kit.flash({}));
});
