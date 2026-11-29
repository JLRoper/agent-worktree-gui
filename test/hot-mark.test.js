// The header's ACTIVE AGENTS marker: the bolt that is drawn only while an agent is working.
//
// One predicate decides what "active" means (public/core/hot-mark.js), and four surfaces read it: the button's
// existence, its count, its tooltip and the press that steps to an agent. This file drives the module directly with
// turn records in the shape the store writes, and pins the wiring of each surface by slicing the files that draw
// them - the approach test/review-lane.test.js takes, because a predicate nothing calls is not a marker.
//
// The control read "Hot" before the rename. Its module, its global and its ids (#btn-hot, #hot-label, #hot-badge)
// keep that word on the wire on purpose, so a stored setting and an older build keep reading; every string a person
// reads says Active, which is what the label and the tooltip assertions below pin.
//
// The line this file protects is the one the control exists to read: ACTIVE is not LIVE. A turn parked on a permission
// or a question is live (the panel counts it so, and must), and it is exactly what the red Human count is for. The
// bolt is the other half: an agent burning right now.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { readStyleSheets } from "./style-sheets.js";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
function sliceBetween(source, from, to) {
  const a = source.indexOf(from);
  assert.ok(a >= 0, `${from} is in the file`);
  const b = source.indexOf(to, a + from.length);
  assert.ok(b > a, `${to} follows ${from}`);
  return source.slice(a, b);
}

await import("../public/core/hot-mark.js");
const mark = globalThis.wtHotMark;

const turn = (over = {}) => ({
  id: "t1",
  thread: "thread-1",
  status: "running",
  startedAt: "2026-11-18T10:00:00.000Z",
  approval: null,
  approvalDone: null,
  question: null,
  questionDone: null,
  ...over,
});

// ---- 1. the one predicate -------------------------------------------------------------------------------------

test("a turn is hot while it is working, and not once it has stopped", () => {
  for (const status of ["running", "starting", "waiting", "queued"]) {
    assert.equal(mark.hot(turn({ status })), true, `${status} is an agent's own clock moving`);
  }
  for (const status of ["done", "failed", "cancelled", "interrupted", ""]) {
    assert.equal(mark.hot(turn({ status })), false, `${status} is an agent that has stopped`);
  }
  assert.equal(mark.hot(null), false, "no turn is no agent");
});

test("a turn parked on the reader is NOT hot, whatever its status still says", () => {
  const open = { requestId: "r1", command: "git push", deadline: Date.now() + 60_000 };
  assert.equal(mark.hot(turn({ status: "waiting_for_approval" })), false, "the parked status is not in HOT_STATUS");
  // The status event and the approval event arrive on different frames: the record can read `running` with a park
  // already on it, and counting that as hot is how one question would sit in two counts.
  assert.equal(mark.hot(turn({ status: "running", approval: open })), false, "an open approval is a park");
  assert.equal(mark.hot(turn({ status: "running", question: open })), false, "an open question is a park");
  assert.equal(mark.hot(turn({ status: "running", approval: { ...open, deadline: Date.now() - 1 } })), true, "a window that closed is over: the gateway denied it itself and the run moved on");
});

test("an answered park lets the same turn be hot again, and a record with no deadline counts as open", () => {
  const open = { requestId: "r1", command: "git push" };
  assert.equal(mark.hot(turn({ approval: open })), false, "no readable deadline is open, not closed");
  assert.equal(mark.hot(turn({ approval: { ...open, deadline: Date.now() + 1000 }, approvalDone: { choice: "once" } })), true, "an answered approval is behind the run");
  assert.equal(mark.hot(turn({ question: { ...open, deadline: Date.now() + 1000 }, questionDone: { answer: "a" } })), true);
});

test("HOT_STATUS is a subset of the page's LIVE_STATUS, so the bolt can never call a dead turn hot", () => {
  // Read, not restated: the two lists live in different files and a status added to one has to be considered by the
  // other. The bolt may only ever be narrower than "live".
  const scaffold = read("public/board-scaffold.js");
  const found = scaffold.match(/const LIVE_STATUS = new Set\(\[([^\]]*)\]\)/);
  assert.ok(found, "public/board-scaffold.js still declares LIVE_STATUS");
  const live = [...found[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(live.length >= 5, `LIVE_STATUS parsed: ${JSON.stringify(live)}`);
  for (const status of mark.HOT_STATUS) {
    assert.ok(live.includes(status), `${status} is hot and must also be live`);
  }
  assert.ok(!mark.HOT_STATUS.has("waiting_for_approval"), "the parked status is the red count's, not the amber one");
});

// ---- 2. the agents, and the press's rotation -------------------------------------------------------------------

const conv = (thread, turns) => ({ thread, turns, latest: turns[turns.length - 1], first: turns[0] });

test("one entry per agent, the newest hot turn, in the caller's order", () => {
  const list = mark.agents([
    conv("a", [turn({ id: "a1", status: "done" }), turn({ id: "a2", status: "running", startedAt: "2026-11-18T10:00:02.000Z" })]),
    conv("b", [turn({ id: "b1", status: "done" })]),
    conv("c", [turn({ id: "c1", status: "waiting", startedAt: "2026-11-18T10:00:03.000Z" })]),
  ]);
  assert.deepEqual(list.map((a) => a.key), ["a", "c"], "a stopped agent is not in the list, and order is the caller's");
  assert.equal(list[0].turn.id, "a2", "the entry is read from the newest hot turn of the thread");
  assert.equal(mark.count(list), 2);
  assert.deepEqual(mark.agents([]), []);
  assert.deepEqual(mark.agents(null), []);
});

test("the press walks forward and wraps, and a key that left the list starts again at the first", () => {
  const list = [{ key: "a" }, { key: "b" }, { key: "c" }];
  assert.equal(mark.step(list, null).key, "a", "the first press is the newest agent");
  assert.equal(mark.step(list, "a").key, "b");
  assert.equal(mark.step(list, "c").key, "a", "it wraps past the last one");
  assert.equal(mark.step(list, "gone").key, "a", "an agent that finished hands the press back to the first");
  assert.equal(mark.step([], "a"), null);
});

test("the tooltip names the agents and their trees, and says what the press does", () => {
  const text = mark.title([
    { key: "a", name: "the light", where: "hot-tree" },
    { key: "b", name: "turn-fix" },
  ]);
  assert.match(text, /^Active agents - /, "the tooltip leads with the word the reader sees");
  assert.doesNotMatch(text, /Hot Agents/, "and no title still says Hot Agents");
  assert.match(text, /2 agents working right now/);
  assert.match(text, /the light \(hot-tree\)/, "an agent on a worktree row is named with its tree");
  assert.match(text, /Click to land on the next one/);
  assert.match(text, /Permissions and Clarify are where that is counted/, "the line between working and stopped is said where the reader reads it");
  assert.match(text, /not active/, "the parked-agent sentence uses the new word");
  assert.match(text, /Settings > General > "Show the Active agents button in the floating header" turns this button off/, "the tooltip names the row that can take the control out of the header");
  assert.match(mark.title([]), /nothing is working right now/);
  assert.match(mark.title([]), /^Active agents - /, "the empty tooltip says Active too");
  assert.match(mark.title([{ key: "a", name: "one" }]), /1 agent working right now/, "one agent is singular");
});

// ---- 3. the surfaces that draw it ------------------------------------------------------------------------------

test("the markup is a header control of the same family, immediately before the Hot Agent search", () => {
  const html = read("public/index.html");
  const header = html.match(/<header class="topbar">[\s\S]*?<\/header>/)[0];
  assert.match(header, /<button id="btn-hot" type="button" hidden[ >]/, "it ships hidden: zero is absent, not a dead bolt");
  const at = (needle) => header.indexOf(needle);
  assert.ok(at('id="btn-hot"') > 0, "#btn-hot is in the header");
  assert.equal(at('id="btn-human"'), -1, "the Human control this used to sit before is gone");
  assert.ok(at('id="btn-hot"') < at('id="ha-search-open"'), "the button sits before the Hot Agent search in the group");
  assert.ok(at('id="btn-assistant"') < at('id="btn-hot"'), "and after Assistant, in the same row");
  assert.match(header, /<span id="hot-label">⚡ Active<\/span>/, "one glyph, a space, Title Case - and the word is Active");
  assert.match(header, /<span id="hot-badge" hidden>0<\/span>/, "the count is its own pill, quiet at zero");
  // Every string a person reads on the closed control says Active, and the tooltip names the setting and the pen.
  const tag = header.match(/<button id="btn-hot"[\s\S]*?<\/button>/)[0];
  assert.match(tag, /title="Active agents - /, "the button's own tooltip opens with the new word");
  assert.doesNotMatch(tag, /Hot Agents/, "no title or label on this control still says Hot Agents");
  assert.match(tag, /Show the Active agents button in the floating header/, "the tooltip names the setting that draws it");
  assert.match(tag, /Hot Agent pen search/, "and says the pen beside it is a different control");
  assert.ok(html.includes('src="/core/hot-mark.js"') || html.includes('src="/core/hot-mark.js"'), "the module is loaded by the page");
  assert.ok(html.includes('src="/core/active-button.js"'), "the visibility module is loaded by the page");
  assert.ok(html.indexOf('src="/core/review-lane.js"') < html.indexOf('src="/core/hot-mark.js"'), "loaded beside the other lane module, before app.js");
  assert.ok(html.indexOf('src="/core/hot-mark.js"') < html.indexOf('src="/core/active-button.js"'), "the switch's module follows the marker's");
  assert.ok(html.indexOf('src="/core/active-button.js"') < html.indexOf('src="/app.js"'), "before app.js, which wires it");
});

test("the button's amber is the panel's amber, not the lock's and not the turnover's", () => {
  const css = readStyleSheets();
  // The control's box is the block layer's: `#btn-hot` is the first selector of public/blocks.css's inline-flex
  // button rule, shared with the deliver, assistant and aggressive buttons. The rules that shape its states are
  // chrome.css's, and both are read here from the page's own concatenation.
  const start = css.indexOf("#btn-hot,\n");
  assert.ok(start > 0, "public/blocks.css names #btn-hot in the shared button rule");
  const block = css.slice(start, css.indexOf("}", start) + 1);
  assert.match(css, /#btn-hot\[hidden\] \{ display: none; \}/, "an explicit rule, or the flex display would beat the hidden attribute");
  assert.match(css, /#btn-hot\.is-hot \{/, "the amber state is a class, so one rule owns it");
  assert.match(css, /#hot-badge\[hidden\] \{ display: none; \}/);
  assert.doesNotMatch(block, /#ffb454/, "the lock's and the review mark's own amber is not this control's colour");
  assert.doesNotMatch(block, /--violet/, "the turnover mark is blue-violet: not this");
});

test("the painter reads the module, the count, the tooltip and the switch, and hides the button at zero", () => {
  const app = read("public/app.js");
  const hotAgents = sliceBetween(app, "function hotAgents()", "function paintHotButton()");
  assert.match(hotAgents, /wtHotMark\.agents\(/, "the list is the module's");
  assert.match(hotAgents, /assistantSessionFor/, "an assistant's own turn is not a board agent");
  assert.match(hotAgents, /agentNameOf\(/, "the name is the one the board already calls that agent");

  const paint = sliceBetween(app, "function paintHotButton()", "function hotStep()");
  assert.match(paint, /wtHotMark\.title\(/, "the tooltip is the module's wording");
  assert.match(paint, /const on = activeButtonOn\(\)/, "the paint asks the settings switch once");
  assert.match(paint, /btn\.hidden = !wtActiveButton\.show\(list, on\)/, "zero is ABSENT, and so is a switched-off row: the module decides, not the paint");
  assert.match(paint, /Active agents - \$\{list\.length\} working right now/, "the aria-label says Active");
  assert.match(paint, /⚡ Active \$\{at \+ 1\}\/\$\{list\.length\}/, "the label steps with the new word");
  assert.match(paint, /classList\.toggle\("is-hot"/);
  assert.match(paint, /const sig = /, "the paint is signature-guarded");
  assert.match(paint, /hot-label/);
  assert.match(paint, /hot-badge/);

  // The switch is read through the module (one default, one key) and the page's own read is cached in state.
  const on = sliceBetween(app, "function activeButtonOn()", "function paintHotButton()");
  assert.match(on, /wtActiveButton\.read\(localStorage\)/);
  assert.match(on, /state\.hot\.on/, "one browser read per page, then the state the row moves");
});

test("the press lands on the next working agent through the board's own jump, and does nothing while the row is off", () => {
  const app = read("public/app.js");
  const step = sliceBetween(app, "function hotStep()", '$("btn-hot")?.addEventListener');
  assert.match(step, /wtHotMark\.step\(/, "the rotation arithmetic is the module's");
  assert.match(step, /revealAgentHome\(/, "the landing is the one the dock already uses: unfold, then jump");
  assert.match(step, /paintHotButton\(\)/);
  assert.match(step, /if \(!activeButtonOn\(\)\) return;/, "a switched-off button has no rotation to step into");
  assert.match(app, /\$\("btn-hot"\)\?\.addEventListener\("click",[\s\S]{0,80}hotStep\(\)/, "the press is bound by id");
});

test("a turn starting or stopping repaints it, on every seam a turn change passes through", () => {
  const scaffold = read("public/board-scaffold.js");
  const repaint = sliceBetween(scaffold, "function repaintAgentState()", "// The project header");
  assert.match(repaint, /paintHotButton\(\)/, "every turn change passes through repaintAgentState");
  const jobs = ["public/board/stream-body.js", "public/board/conversation.js", "public/render-jobs.js"].map((f) => read(f)).join("\n");
  assert.match(jobs, /paintHotButton\(\)/, "a job frame repaints it too");
  const app = read("public/app.js");
  // tickApprovals was cut out of app.js into public/board/approvals.js (cut 1 of the eight in
  // docs/reports/module-separation-2026-11-28.html); the interval that drives it is registered in app.js with the
  // page's other load-time wiring, so the function is sliced from the file that now carries it.
  const approvals = read("public/board/approvals.js");
  const tick = sliceBetween(approvals, "function tickApprovals", "const approvalSent = new Map();");
  assert.doesNotMatch(tick, /paintHumanButton/, "the 1 s clock no longer repaints a Human button: there is none");
  assert.match(tick, /paintHotButton\(\)/, "and the same clock repaints the bolt: a turn's own clock moves without a job frame");
});
