// What the page says about a repair whose session the panel had to replace.
//
// Two facts are the reader's: the failed turn OFFERS the retry that performs the repair (without which a card ending
// `unknown_execution` has no verb on it at all), and the turn the retry starts is marked `new session` in its head, so
// an answer that did not continue the conversation above it cannot be mistaken for one that did. Read out of the page
// and run with no browser, like test/ahead-behind-cell.test.js.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sliceRegion } from "../tools/panel-testkit.mjs";

const src = readFileSync(new URL("../public/app.js", import.meta.url), "utf8");
const turns = readFileSync(new URL("../public/turns.js", import.meta.url), "utf8");
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const { retryableError } = new Function(`${sliceRegion(src, "retry")}; return { retryableError };`)();
const { sessionReplacedHtml } = new Function("esc", `${sliceRegion(turns, "session replaced")}; return { sessionReplacedHtml };`)(esc);

test("unknown_execution offers the retry — the one verb that repairs a fenced session", () => {
  // The gateway's exact body code, and the same word inside a longer sentence a build might wrap it in.
  assert.equal(retryableError("unknown_execution"), true);
  assert.equal(retryableError("unknown_execution — the session is fenced"), true);
  // Controls: the predicate still refuses what it always refused, and still accepts what it always accepted.
  assert.equal(retryableError("no API key configured for the gateway"), false);
  assert.equal(retryableError("gateway refused the run (HTTP 400)"), false);
  assert.equal(retryableError("the gateway did not answer within 20s"), true);
});

test("the replaced turn's head says so, in the gateway's words and with both ids in the tooltip", () => {
  const html = sessionReplacedHtml({
    sessionReplaced: { from: "wtgui-old-thread-a1b2c3", to: "wtgui-new-thread-d4e5f6", why: "run run_741516853a… ended unknown_execution" },
  });
  const text = html.replace(/<[^>]*>/g, "");
  assert.match(text, /new session/);
  assert.match(html, /data-session-replaced="wtgui-old-thread-a1b2c3"/);
  const title = /title="([^"]*)"/.exec(html)[1];
  assert.match(title, /lost session wtgui-old-thread-a1b2c3/);
  assert.match(title, /run_741516853a… ended unknown_execution/);
  assert.match(title, /starts wtgui-new-thread-d4e5f6 in the same tree/);
});

test("an ordinary turn draws nothing — a warm retry must not look like a cold start", () => {
  assert.equal(sessionReplacedHtml({}), "");
  assert.equal(sessionReplacedHtml({ sessionReplaced: null }), "");
  assert.equal(sessionReplacedHtml(null), "");
  // Half a record is not a claim either: a chip with no id to name would read as a defect on the card.
  assert.equal(sessionReplacedHtml({ sessionReplaced: { from: "", to: "wtgui-new-a1b2c3" } }), "");
  assert.equal(sessionReplacedHtml({ sessionReplaced: { from: "wtgui-old-a1b2c3", to: "" } }), "");
});

test("nothing from the job store is trusted as markup", () => {
  const html = sessionReplacedHtml({ sessionReplaced: { from: 'a"<script>alert(1)</script>', to: "wtgui-new-a1b2c3", why: "<b>why</b>" } });
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&quot;&lt;script&gt;/);
});

test("the turn head draws the chip between the origin note and the inline prompt", () => {
  // The head is one template literal and its chips are placed by name inside it. An exact-adjacency regex was what
  // this test used to hold, and it went red when 6100cf45 put the gateway-profile chip in the same run of chips: the
  // claim the reader needs is the ORDER - the origin note, then "new session", then the request itself - not that no
  // other chip can ever stand between them. So the order is what is asserted, and each name must still be in the head.
  //
  // THE TURN'S OWN TEXT IS READ AS THE SHAPE THE HEAD EMITS (queue row 1129). This test was red on main for a needle
  // that said `<span class="turn-text">`, because public/turns.js has carried the figures' tooltip on that span since
  // before the row: the bare-span needle could not match a span that now opens with a conditional attribute. Two
  // facts are pinned separately, so either one going missing fails and neither is a near enough - the title, which
  // must be the figures' and must be guarded by tokensTitle so that a turn with no figures draws no empty title; and
  // the text, which is the label and the state and nothing else. A match on `class="turn-text"` alone would pass with
  // both gone, which is the loosening this assertion avoids.
  const span = /<span class="turn-text"([^>]*)>([^<]*)<\/span>/.exec(turns);
  assert.ok(span, "the turn head carries the turn's own text in a .turn-text span");
  const [, attrs, text] = span;
  assert.match(attrs, /title="\$\{esc\(tokensTitle\)\}"/, "the span carries the figures' tooltip as its title");
  assert.match(attrs, /\$\{tokensTitle \?/, "and only when the turn has figures - never an empty title on every turn");
  assert.equal(text, "${esc(label)} · ${esc(state_)}", "the span carries the turn's label and state, escaped");
  const at = (needle) => {
    const i = turns.indexOf(needle);
    assert.ok(i > 0, `the turn head carries ${needle}`);
    return i;
  };
  const head = span.index;
  const origin = at("${originHtml(turn)}");
  const replaced = at("${sessionReplacedHtml(turn)}");
  const prompt = at("${inlinePrompt(turn, inline)}");
  assert.ok(head < origin, "the origin note follows the turn's own text");
  assert.ok(origin < replaced, "the new-session chip stands after the origin note");
  assert.ok(replaced < prompt, "and before the request it explains");
});
