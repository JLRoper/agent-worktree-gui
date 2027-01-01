// The assistant card's profile picker: what it may OFFER, what it says about a name it cannot serve, and how the
// Test's answer reaches the pane.
//
// The route side (the live served set, the two probes, the 401) is test/gateway-profile-picker.test.js, against a
// real server. This file pins the PAGE's half, which no route test can see:
//
//   1. THE OPTIONS ARE THE SERVED NAMES AND NOTHING ELSE, plus `default` - which is offered by rule because Hermes
//      serves the listener's own profile at the base and needs no entry in the list. A name the panel has never been
//      served is not offered, however it got into the file.
//
//   2. A STORED NAME THAT IS NOT SERVED IS SHOWN WITH THAT SAID, and selected. The resolver refuses a run for it by
//      name; a picker that quietly drew `default` instead would hide the refusal the reader has to see.
//
//   3. A PROFILE WITH NO KEY IS LABELLED, so the reader can tell before pressing Test why it will answer 401.
//
//   4. THE TEST'S SENTENCE IS THE SERVER'S, PRINTED AS GIVEN, coloured by `ok`. The page composes no verdict of its
//      own and never mentions a key value: no Authorisation header, no `keyRef`, no `API_SERVER_KEY=`.
//
//   5. THE CONTROL SITS BESIDE THE CADENCE, in the same pane, and both of its presses are wired (`data-as-gwsave`
//      writes `gatewayProfile` through /api/assistant/profile; `data-as-gwtest` asks /api/assistant/gateway-test).
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const page = (await readFile(new URL("../public/assistant.js", import.meta.url), "utf8")).replace(/\r/g, "");

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// The function alone, cut from its declaration to its own closing brace (the source is CRLF and the bodies hold
// blocks, so a line-based search for "the next }" would cut short).
function sliceFunction(source, name) {
  const head = source.indexOf(`function ${name}(`);
  assert.ok(head >= 0, `${name} is declared`);
  const open = source.indexOf("{", head);
  assert.ok(open > head, `${name} opens`);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(head, i + 1);
    }
  }
  assert.fail(`${name} closes`);
}

const picker = new Function(
  "esc",
  "state",
  "gatewayServed",
  "gatewayField",
  // The page reads its own state through one accessor (bug #23) and the cut functions read it that way, so the
  // harness hands the same one in: `state` stays the object the picker is driven with, reached the page's way.
  "assistantStateHome",
  `${sliceFunction(page, "gatewayProfileValue")}
${sliceFunction(page, "gatewayOptionsHtml")}
${sliceFunction(page, "gatewayServedLine")}
return { gatewayProfileValue, gatewayOptionsHtml, gatewayServedLine };`,
);

const make = ({ stored = "", served = [], keyed = {}, field = new Map() } = {}) => {
  const state = { assistant: { gatewayProfile: { "assistant-2": stored } } };
  return picker(esc, state, { served, keyed, listener: "http://127.0.0.1:8642", error: "", at: 1 }, field, () => state);
};

test("the options are the served names, plus the listener's own profile by rule", () => {
  const { gatewayOptionsHtml } = make({ served: ["default", "alpha", "beta"] });
  const html = gatewayOptionsHtml("assistant-2");
  const values = [...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(values, ["", "alpha", "beta"], "default first (the listener's own), then the served names in the record's order");
  assert.match(html, /default - the listener's own profile/, "the default row says what it is");
  assert.ok(!/ghost/.test(html), "a name the gateway did not publish is not offered");
});

test("a directory on disk is not a name: an unread roster offers only default", () => {
  const html = make({ served: [] }).gatewayOptionsHtml("assistant-2");
  assert.deepEqual([...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]), [""], "nothing to offer but the listener");
});

test("a stored name that is not served is shown as such and stays selected", () => {
  const html = make({ stored: "ghost", served: ["default", "alpha"] }).gatewayOptionsHtml("assistant-2");
  assert.match(html, /<option value="ghost" selected>ghost - not served by the gateway now<\/option>/, "the reader sees the truth, not a silent default");
  const values = [...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(values, ["", "alpha", "ghost"], "and it is the only unserved name in the list");
});

test("a profile with no key is labelled, and one with a key is not", () => {
  const html = make({ served: ["default", "alpha", "beta"], keyed: { alpha: false, beta: true } }).gatewayOptionsHtml("assistant-2");
  assert.match(html, /<option value="alpha">alpha - no API_SERVER_KEY in its \.env<\/option>/, "alpha will answer 401, and the picker says so");
  assert.match(html, /<option value="beta">beta<\/option>/, "beta carries a key and needs no warning");
});

test("the stored field has one spelling of the listener's own profile", () => {
  assert.equal(make({ stored: "default" }).gatewayProfileValue("assistant-2"), "", "a file holding `default` is the same door as an empty field");
  assert.equal(make({ stored: "Alpha" }).gatewayProfileValue("assistant-2"), "Alpha", "the page does not second-guess the stored name");
});

test("an unsaved choice stays in the field across a repaint, and is what a Test asks about", () => {
  const field = new Map([["assistant-2", { pick: "beta" }]]);
  const held = make({ stored: "alpha", served: ["default", "alpha", "beta"], field });
  assert.equal(held.gatewayProfileValue("assistant-2"), "beta", "the reader's pick wins over the saved value");
  assert.match(held.gatewayOptionsHtml("assistant-2"), /<option value="beta" selected>/, "and stays selected in the redrawn list");
  // Save profile clears the entry, so the saved value is the field again.
  field.clear();
  assert.equal(held.gatewayProfileValue("assistant-2"), "alpha");
});

test("a Test's sentence survives a repaint with its verdict", () => {
  const field = new Map([["assistant-2", { pick: "beta", note: "health 200; capabilities 401 - no API_SERVER_KEY in this profile's own .env - that is a REFUSAL, not a working door", ok: false }]]);
  // The group is what draws it, so the fact is pinned where it is written: the pane reads the field's memory, not a
  // page-level variable that a repaint could drop.
  assert.match(page, /const held = gatewayField\.get\(id\) \|\| \{\};/, "the group reads the remembered answer");
  assert.match(page, /const noteClass = held\.ok === true \? "as-hint is-ok" : held\.ok === false \? "as-hint is-bad" : "as-hint";/, "and its verdict decides the colour");
  assert.match(page, /<span class="\$\{noteClass\}" id="as-gwstatus-\$\{esc\(n\)\}" data-as-gwstatus=/, "the class is drawn on the status line");
  assert.equal(field.get("assistant-2").ok, false, "the entry is what the group reads");
});

test("the line under the control says what was read, and which listener", () => {
  const read = make({ served: ["default", "alpha"] });
  assert.match(read.gatewayServedLine(), /served now: default, alpha/);
  assert.match(read.gatewayServedLine(), /at http:\/\/127\.0\.0\.1:8642/);
  const not = picker(esc, { assistant: { gatewayProfile: {} } }, { served: null, keyed: {}, listener: "", error: "" });
  assert.match(not.gatewayServedLine(), /reading the live served set/, "the first paint says it is reading, not that the set is empty");
  const bad = picker(esc, { assistant: { gatewayProfile: {} } }, { served: [], keyed: {}, listener: "", error: "HTTP 403" });
  assert.match(bad.gatewayServedLine(), /could not be read: HTTP 403/, "a failed read is said, not drawn as an empty set");
});

test("the group sits beside the cadence, in the assistant's own Settings pane", () => {
  const cadence = page.indexOf('id="as-cad-');
  const group = page.indexOf("${gatewayProfileGroupHtml(id)}");
  const escalate = page.indexOf("Escalate to");
  assert.ok(cadence > 0 && group > cadence, "the profile group is drawn after the cadence control");
  assert.ok(escalate > group, "and before the escalation list, so the two adjacent groups stay one block");
  assert.match(page, /void paintGatewayRoster\(id\);/, "the pane asks for the live names when it paints");
});

test("both presses are wired to the routes the row names", () => {
  assert.match(page, /if \(t\.dataset\.asGwsave\)/, "Save profile is handled");
  assert.match(page, /asPost\("\/api\/assistant\/profile", \{ assistantId: own, gatewayProfile: name \}\)/, "it writes the field the resolver reads");
  assert.match(page, /if \(t\.dataset\.asGwtest\)/, "Test is handled");
  assert.match(page, /asPost\("\/api\/assistant\/gateway-test", \{ assistantId: own, profile: name \}\)/, "it asks the test route for the name IN THE FIELD, saved or not");
  assert.match(page, /apiFetch\("\/api\/assistant\/gateway-profiles"/, "and the names come from the live-served-set route");
  assert.match(page, /line\.className = ok \? "as-hint is-ok" : "as-hint is-bad";/, "the verdict colours the line");
  assert.match(page, /const said = String\(d\.summary \|\|/, "and the sentence printed is the server's own");
});

test("the pane composes no verdict and handles no key", () => {
  assert.ok(!/Authorization|Bearer/.test(page), "the page sends no key of its own");
  assert.ok(!/keyRef/.test(page), "it does not know the key's reference either");
  assert.ok(!/API_SERVER_KEY=/.test(page), "and never writes a key value");
  // The words the pane uses about itself: it says the rule, so a later edit cannot quietly drop it.
  assert.match(page, /It never writes a profile's/, "the .env promise is stated on the control");
  assert.match(page, /never shows its key/, "and the no-key promise");
});
