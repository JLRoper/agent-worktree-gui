// The DELIVERABLES hand-back list — the page's half.
//
// The plan (docs/plan/deliverables-handback.md) puts the harvest and the store in lib/, behind two routes, and the
// reader's list in the page. This file pins the page against the plan's five DECIDED choices and the two review
// findings that are reader-facing:
//
//   * the button's word is DELIVERABLES, one control in the header, between HUMAN and Collapse all (§5.1);
//   * one row per target, updated in place — the page must not paint a second row for a repeat (§4.3, Q2);
//   * a malformed DELIVER is a console line on the card, so this list never invents a row for one (§2.3, Q3);
//   * an `image` is a glyph and the OS viewer: no new route, no thumbnail (§2.2, Q4 — the DECIDED choice);
//   * the paragraph rides every tree turn; that is the backend's, and this file only asserts the page documents
//     the grammar in its empty state so a reader can tell an agent by hand (§3.3, Q5).
//
// Two blockers the review found are pinned here because a regression in either is invisible until a reader clicks:
// the row opens the agent by JOB ID, never by the `turn` counter (M7), and a target that is gone is said as `gone`
// rather than silently failing (B2/M6's reader-facing consequence).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sliceRegion } from "../tools/panel-testkit.mjs";
import { readStyleSheets } from "./style-sheets.js";
import { deliverBlock, deliverSource } from "./deliver-source.js";

const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
// The click router is public/board/click-router.js since step 2.1 (row 1518), loaded immediately before app.js: the
// card's popup press and the click-away beside it are the router's now, so the page's scripts are read in page order.
const app = [readFileSync(new URL("../public/board/click-router.js", import.meta.url), "utf8"), readFileSync(new URL("../public/app.js", import.meta.url), "utf8")].join("\n");
// The list's own code moved to public/deliverables.js in step 3 of docs/reports/module-map-2026-11-07.html's
// order of work; the page's wiring for it stayed in public/app.js. Row 643 then moved the badge, the rows, the
// keydown and the openers on to public/board/deliver-rows.js, so an assertion reads the surface as the page loads
// it - the entry point's region plus the rows file - rather than the file a function happened to live in.
const list = deliverSource;
const cssRaw = readStyleSheets();
// The stylesheet's comments argue the rules; a keyword in prose is not a rule.
const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, "");
const block = () => deliverBlock();
// The page's wiring for the list stayed in public/app.js (step 3); it has its own region there.
const wiring = () => sliceRegion(app, "deliverables wiring");

test("the header carries one DELIVERABLES button, between HUMAN and Collapse all", () => {
  const button = html.match(/<button id="btn-deliver"[^>]*>[\s\S]*?<\/button>/);
  assert.ok(button, "no #btn-deliver in the header");
  const tag = button[0];
  assert.match(tag, /type="button"/, "a header control is a plain button");
  // The plan's word, now Title Case with its leading glyph the way ✧ Assistant is ("📦 Deliverables"), and no
  // PERMANENT count: this is an archive, not a queue (§5.1, "No badge").
  assert.match(tag, />\s*<span id="deliver-label">📦 Deliverables<\/span>/, "the label is 📦 Deliverables (Title Case, leading glyph), in its own span so the badge can sit beside it");
  // The plan's "No badge" means no permanent count, and the zero case is now a REMOVAL rather than a hidden node: a
  // span that ships with "0" in it and is merely hidden still reads as part of the button ("DELIVERABLES0") and
  // measured 0x0 at (0,0). The markup therefore carries NO badge at all; public/app.js creates the pill only while
  // rows sit above the reader's persisted watermark and removes it when the count is zero.
  assert.doesNotMatch(tag, /id="deliver-badge"/, "the markup carries no badge — a zero count is not a node");
  assert.doesNotMatch(tag, /deliver-badge/, "…and no dead span of any kind inside the button");
  assert.match(list, /function paintDeliverBadge\(\)[\s\S]{0,900}?document\.createElement\("span"\)[\s\S]{0,400}?badge\.id = "deliver-badge"/, "the page creates the pill when there is something unseen");
  assert.match(list, /function paintDeliverBadge\(\)[\s\S]{0,1400}?badge\.remove\(\)/, "…and removes it when the count is zero");
  // The title has to say what the click does and that D is the key, because that sentence is the only
  // documentation a reader gets before the popover exists.
  assert.match(tag, /title="[^"]*every deliverable[^"]*"/i, "the title says what the list is");
  assert.match(tag, /title="[^"]*\bD\b[^"]*"/, "the title names the D key");

  const at = html.indexOf('id="btn-deliver"');
  const perms = html.indexOf('id="btn-permissions"');
  const collapse = html.indexOf('id="btn-collapse-all"');
  assert.ok(perms >= 0 && collapse >= 0, "the two neighbours this button sits between are still in the header");
  assert.ok(perms < at && at < collapse, "#btn-deliver sits after #btn-permissions and before #btn-collapse-all");
  assert.equal(html.indexOf('id="btn-human"'), -1, "the Human control that used to sit before it is gone");
  assert.equal(html.split('id="btn-deliver"').length - 1, 1, "exactly one DELIVERABLES button");
});

test("D opens and closes the list, and a d typed into a field stays in the field", () => {
  const src = `${block()}\n${wiring()}`;
  // The bare-key precedent, both halves: the letter and the two guards (M13, N10). The guard is the page's one
  // text-entry test, shared with every other bare key.
  assert.match(src, /textEntryFocused\(document\.activeElement\)/, "a caret in any field owns the keystroke");
  assert.match(src, /e\.repeat/, "holding the key must not race the toggle");
  assert.match(src, /if \(e\.key !== "d" && e\.key !== "D"\) return;/, "bare d/D only");
  assert.match(src, /toggleDeliverPop\(\)/, "the key toggles the list");
  // The button itself toggles too, and says whether it is open to AT.
  assert.match(src, /aria-expanded/, "the button carries aria-expanded");
});

test("a row shows every deliverable with its age, its agent and its project", () => {
  const src = block();
  assert.match(src, /fmtAgo\(/, "the age is fmtAgo — '3m ago' means the same thing here as on every card");
  // Newest first is the panel's own order; the page must not sort by anything else.
  assert.match(src, /entries/, "the page paints the store's entries");
  assert.doesNotMatch(src, /\.sort\(/, "the store writes itself newest-first; the page does not re-order it");
  assert.match(src, /dl-name/, "the title is the row's link");
  assert.match(src, /open agent/, "the row offers the agent as a keyboard/AT button");
  // Day separators, so a 200-row scroll has landmarks (§5.5).
  assert.match(src, /TODAY/, "day separators are landmarks in a long list");
  assert.match(src, /YESTERDAY/);
});

test("the row opens the agent by JOB ID, never by the turn counter (M7)", () => {
  const src = block();
  // The page's landing paths look a turn up as `t.id === <the turn's id>`; each turn's id IS the job id. `turn` is
  // `siblings.length + 1` and moves backwards when old jobs are trimmed, so it cannot address a turn.
  assert.match(src, /t\.id === .*jobId/, "the turn is found by job id");
  assert.doesNotMatch(src, /turnOpen\.set\(\s*(?:entry|e|it)\.turn\b/, "never page a turn in by the counter");
  assert.doesNotMatch(src, /t\.turn === /, "never match a turn by the counter");
  // The three fallbacks are said, not swallowed (§6.2).
  assert.match(src, /no longer on the board/, "a trimmed turn is reported");
  assert.match(src, /opened its worktree/, "a gone thread falls back to its worktree");
});

test("an image is a glyph and the OS viewer — no new route, no thumbnail (Q4, DECIDED)", () => {
  const src = block();
  assert.match(src, /🖼/, "an image gets its own glyph");
  assert.match(src, /🔗/, "a link gets its glyph");
  assert.match(src, /📄/, "a file gets its glyph");
  // One route opens all three; the kind decides which program. A thumbnail route is the thing the decision
  // deferred, so neither the page nor the stylesheet may grow one.
  assert.match(src, /\/api\/deliverables\/open/, "the open goes through the recorded entry's route");
  assert.doesNotMatch(app, /deliverables\/thumbnail/, "no thumbnail route on the page half");
  assert.doesNotMatch(html, /deliverables\/thumbnail/);
  assert.doesNotMatch(src, /<img\b/, "no image bytes are painted");
  // The target is what the store recorded; the page never sends a path back.
  assert.match(src, /JSON\.stringify\(\{\s*seq/, "the page sends only a seq");
});

test("a gone target says gone, and the click still tries", () => {
  const src = block();
  assert.match(src, /missingAt/, "the row reads the store's missingAt");
  assert.match(src, /gone/, "the chip says what the reader sees");
  assert.match(src, />\s*gone\s*</i, "the chip is text, not only a colour");
  // A click must not be disabled: the file may have been restored.
  assert.doesNotMatch(src, /data-dl-open="[^"]*"[^>]*disabled/, "a gone row still tries the click");
});

test("a 200 {open:'launch'} says what it opened and with which opener - and claims no window", () => {
  const src = block();
  // The branch exists at all: the page used to clear the refusal and say nothing, which the audit read as silence.
  // The route's answer vocabulary is launch | focus | reopen, and the page reads it: `focus` and `reopen` are the two
  // reuses (below), and everything else is a first open.
  assert.match(src, /d\.open === "focus"/, "the page reads the route's `open` field");
  assert.match(src, /d\.opener/, "the opener's basename is the route's answer, not a guess");
  // What it opened is named too — the target's last segment, from the answer, not from the row's truncated tail.
  assert.match(src, /deliverTargetName\(/, "the row names what was handed over");
  // The row carries it, in the same place a refusal goes, and announces it.
  assert.match(src, /dl-opened/, "the answer is painted on the row");
  assert.match(src, /dl-opened" role="status"/, "the answer is announced politely, as a status rather than an alert");
  // The claim stops at what a detached spawn proves. The audit's limit is the page's sentence, not a footnote.
  assert.match(src, /cannot see whether a window appeared/, "the row does not claim the viewer appeared");
  assert.doesNotMatch(src, /opened a window|the viewer opened\b/i, "no sentence may assert a window");
  // A refusal still wins and still says the route's own words: this change must not compose a sentence for one.
  assert.match(src, /sayDeliverWhy\(entry\.seq, String\(d\.error/, "403/404 still show the body's own error");
  assert.match(src, /delete deliver\.opened\[seq\]/, "a later refusal replaces an earlier answer on that row");
});

test("a 200 {open:'focus'} says the file is already open, and that this click started nothing", () => {
  const src = block();
  // The route's second answer, in its current words: a repeat inside five minutes raises the window that already
  // shows the file (`focus`) or launches the URL again when no window can be raised (`reopen`). The focus row must not
  // print a second "opened ... with msedge.exe" for a click that started no process - and must not claim a window.
  assert.match(src, /d\.open === "focus"/, "the page reads the route's focus answer");
  assert.match(src, /already open in/, "the row says the file is already on screen");
  assert.match(src, /brought the open tab to the front/, "and that nothing was launched this time");
  assert.match(src, /deliverAgeText\(/, "the row says how long ago the open it is reusing was");
  assert.match(src, /reused: mode !== "launch"/, "the reuse flag rides the row's own record, not a second lookup");
});

test("the popover is the artifacts-pop idiom: fixed, above the board, scrolling", () => {
  const rule = css.match(/\.deliver-pop \{([^}]*)\}/);
  assert.ok(rule, "no .deliver-pop rule");
  assert.match(rule[1], /position:\s*fixed/, "it hangs off a header button, so it is fixed");
  assert.match(rule[1], /z-index:\s*60/, "above the board, the same layer the artifacts pop uses");
  assert.match(rule[1], /max-height:\s*min\(70vh, 640px\)/, "bounded height, so 200 rows scroll");
  assert.match(rule[1], /width:\s*min\(560px, 92vw\)/, "the plan's width, still readable on a narrow window");
  assert.match(css, /\.deliver-pop \.dl-body \{[^}]*overflow-y:\s*auto/, "the rows scroll, the head and footer stay");
  assert.match(css, /#btn-deliver/, "the button has its own rule");
});

test("the empty state documents the grammar; a failed read says so and offers retry", () => {
  const src = block();
  assert.match(src, /Nothing has been delivered yet/, "an empty list says nothing has been delivered");
  assert.match(src, /DELIVER file C:\/path\/to\/report\.html \| The report/, "one valid example, in a code line");
  // The definition, where the reader looks for it — and ONCE: the same sentence is in every brief, so a second copy
  // on the page would be the page explaining itself twice.
  assert.match(src, /A deliverable is a file or URL the reader can open, not a description of one/, "the help text defines a deliverable");
  const all = `${app}\n${list}\n${html}`;
  assert.equal(all.split("not a description of one").length - 1, 1, "the definition is stated once on the page");
  assert.match(src, /could not read the list/i, "a failed read is not an empty list");
  assert.match(src, /retry/i, "and it offers the retry");
});

test("the list is bounded by the store's cap, and the cap line appears only at the cap", () => {
  const src = block();
  assert.match(src, /older rows are forgotten/, "the footer says what the cap does to the list");
  assert.match(src, /files stay on disk/, "and that pruning never deletes a file");
  // The footer only shows at the cap: a number below the cap has nothing to explain.
  assert.match(src, /cap/, "the page reads the store's cap");
  assert.match(src, /kept\s*>=\s*.*cap|cap\s*<=\s*.*kept/, "the cap line is gated on being at the cap");
});

// THE LIST IS NEVER OLDER THAN THE STORE, which is the defect a reader hit and could not see: a delivery recorded
// while the board's tab was in the background was in the store, was answered by GET /api/deliverables, and was in no
// list on the page. Two doors were closed at once, both measured on the live panel 2026-12-15: a card's files popup
// opened with NO read at all (0 GETs), and the reader coming back to the tab issued no read either (0 GETs), so the
// header popover that was already open and the card's popup both painted `deliver.entries` as it stood before the
// delivery. The 60 s poll is not the answer to that: it returns early on a hidden page on purpose.
//
// The row is therefore dropped by the INPUT every filter shares, not by a scope, a chip or a query - which is why the
// fix is one named re-read that both doors call, and why these assertions are about who calls it rather than about a
// filter changing.
test("a surface about to paint from the store asks the store first: a card's popup, and the reader coming back to the tab", () => {
  // One named door, and it is the quiet read (a "reading…" line over a list the reader is looking at is not a refresh).
  assert.match(list, /function deliverRefresh\(\) \{\s*return deliverFetch\(\{ quiet: true \}\);\s*\}/, "deliverRefresh is the one re-read, and it is quiet");
  // The poll keeps its rule: a hidden page polls nothing. That rule is WHY the two doors below exist.
  assert.match(list, /function deliverPollTick\(\) \{[\s\S]{0,200}if \(document\.hidden\) return;/, "the poll still refuses a hidden page");
  // A card's files popup asks before it paints. The call sits in the popup's own open, after the session mark.
  const popupOpen = /markScopeSeenText\?\.\(`session:\$\{thread\}`\);([\s\S]{0,600}?)return;/.exec(app);
  assert.ok(popupOpen, "the card's files popup open is where it was");
  assert.match(popupOpen[1], /void deliverRefresh\(\);/, "opening a card's files popup re-reads the store");
  // The reader coming back is the other door: one quiet read, and only when the page is visible again.
  assert.match(wiring(), /document\.addEventListener\("visibilitychange", \(\) => \{\s*if \(!document\.hidden\) void deliverRefresh\(\);/, "coming back to the tab re-reads the store");
  // The two lists stay one row: the header's meta line is the scopes module's, so a delivery cannot say one thing in
  // the popover and another on a card.
  assert.match(list, /window\.wtDeliverScopes\.metaText\(entry\)/, "the header's row draws the shared meta line");
});
