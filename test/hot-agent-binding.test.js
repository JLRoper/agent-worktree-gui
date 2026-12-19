// Ctrl+Shift+Q is free: this is the static half of that proof, and it is a TEST rather than a paragraph because the
// claim decays - a later feature can bind the chord and nothing would notice.
//
// WHAT IS SCANNED. Every .js, .mjs and .html under public/ and lib/, plus the page's own roots, minus the vendored
// bundles: public/pipeline-map.html is a single-file cytoscape/mermaid build (a separate page, not the panel), and
// nothing in it can answer a press on the panel's page. The scan is not a grep for the letter q: it takes the lines
// that NAME the letter as its cheap entry, then asks whether the line is a comparison with a KEYBOARD EVENT - the
// event's own .key or .code, the legacy keyCode/which, a `case "q":` arm, or a variable the same file assigns from one
// of those - and, if it is, whether a modifier test is in that comparison. That is what distinguishes "the app binds
// Ctrl+Shift+Q" from "the app mentions q in a comment" and from "the app names something else q".
//
// WHY THE NAME IS NOT A BINDING (09b3c147, row 1276). The bugs page added a text FILTER whose state is called q:
// public/board/bugs-page.js writes data-bugs-page-filter="q" on the chip, compares the filter axis as `key === "q"`,
// and passes "q" to setBugPageFilter. That q is the query text the page trims, lowercases and splits on whitespace,
// requiring every word (bugPageMatches); it never reads a key. Read as a bare literal, that markup looked like a
// binding and this file went red on landed main. The scan now resolves what the literal is compared WITH, which is the
// question this file was always asking: a bare `if (e.key === "q")` still fails, and the canary below proves it does.
//
// THE ANSWER the brief asks for:
//   * exactly ONE chording handler mentions q: public/assistant.js's window keydown, which owns BOTH chords;
//   * the plain chord (Ctrl+Q) carries `!e.shiftKey`, so a held Shift cannot reach it: one press cannot be answered
//     by two bars;
//   * the shifted chord carries `!e.altKey && !e.metaKey`, so Ctrl+Alt+Q and Ctrl+Shift+Cmd+Q stay out of it;
//   * lib/ binds no keys at all: the server never sees a keydown;
//   * no element in the panel declares accesskey="q".
//
// The other half is a real press in a real page: tools/verify-hot-agent-search.mjs drives Ctrl+Shift+Q in headless
// Chromium and asserts the list opens with the box focused, which is the end-to-end proof this file supports.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const ROOT = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

// A vendored build is not the app's own key handling. Named individually so the exemption is a decision, not a glob
// that later hides a real handler.
const VENDORED = new Set(["public/pipeline-map.html"]);

function walk(dir, out = []) {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    const full = join(ROOT, rel);
    if (statSync(full).isDirectory()) {
      // public/reviews and public/docs are generated, gitignored artifacts (see .gitignore); nothing in them is the
      // panel's page, and a review report's prose can mention a q key without binding one.
      if (name === "node_modules" || name === ".git" || rel === "public/reviews" || rel === "public/docs") continue;
      walk(rel, out);
    } else if (/\.(js|mjs|html)$/.test(name) && !VENDORED.has(rel)) {
      out.push(rel);
    }
  }
  return out;
}

// The letter NAMED: `"q"`, `'Q'`, `KeyQ`, or the legacy keyCode. This is only the cheap entry - a line that names the
// letter at all - and isKeyComparison() below is what decides whether the line compares it with a keyboard event.
const KEY_Q = /(?:["']q["']|["']Q["']|["']KeyQ["']|keyCode\s*===?\s*81|which\s*===?\s*81)/;
// A keyboard event's own fields, read on the line itself: `e.key === "q"`, `"q" === e.key`, `e.key.toLowerCase()`,
// `e.code === "KeyQ"`, `["q","Q"].includes(e.key)`, `keyCode`/`which`. A filter axis compared under the name `key`
// (public/board/bugs-page.js reads `page.q`, not `e.key`) reads none of them, which is the difference between the bugs
// page's filter and a handler. The fields are named exactly: a dot followed by ANY property would match `page.q`.
const KEY_FIELD = /(?:\.key\b|\.code\b|\bkeyCode\b|\bwhich\b)/;
// A switch arm: `switch (e.key) { case "q": ... }` binds the letter without naming a field on that line.
const KEY_CASE = /\bcase\s*["'](?:q|Q|KeyQ)["']\s*:/;
// One step of indirection: a handler may read `const k = e.key` and compare `k` afterwards. Collect the identifiers the
// file assigns from a key field - and note that public/board/bugs-page.js's `const key = String(kind || "")` is not one
// of them, because it assigns from a dataset axis, not from an event.
function keyVariables(text) {
  const names = new Set();
  for (const line of String(text).split(/\r?\n/)) {
    const assigned = line.match(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*[^;]*?(?:\.key\b|\.code\b|\bkeyCode\b|\bwhich\b)/);
    if (assigned) names.add(assigned[1]);
    const destructured = line.match(/\b(?:const|let|var)\s*\{([^}]*)\}\s*=/);
    if (destructured) for (const field of destructured[1].matchAll(/\b(?:key|code)\b/g)) names.add(field[0]);
  }
  return names;
}

/** Whether one line compares the letter with a keyboard event, rather than naming it for something else. */
function isKeyComparison(line, keyVars) {
  if (!KEY_Q.test(line)) return false;
  if (KEY_FIELD.test(line)) return true;
  if (KEY_CASE.test(line)) return true;
  for (const name of keyVars) {
    const id = name.replace(/\$/g, "\\$");
    const compared = new RegExp(
      `\\b${id}\\b\\s*(?:===?|!==?)\\s*["'](?:q|Q|KeyQ)["']` +
        `|["'](?:q|Q|KeyQ)["']\\s*(?:===?|!==?)\\s*\\b${id}\\b` +
        `|\\.includes\\(\\s*${id}\\b`,
    );
    if (compared.test(line)) return true;
  }
  return false;
}
// How many parentheses a snippet has open, so a condition that spans lines can be read as one string.
function depth(text) {
  let n = 0;
  for (const ch of text) {
    if (ch === "(") n += 1;
    else if (ch === ")") n -= 1;
  }
  return n;
}

function qSites() {
  const sites = [];
  for (const rel of walk("public")) {
    const text = readFileSync(join(ROOT, rel), "utf8");
    const lines = text.split(/\r?\n/);
    const keyVars = keyVariables(text);
    for (let i = 0; i < lines.length; i += 1) {
      if (!KEY_Q.test(lines[i])) continue;
      // A comment is not a handler. A line whose first non-space is // or * is prose about a key.
      const trimmed = lines[i].trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) continue;
      // A NAME is not a binding: the line has to compare the letter with a keyboard event before it is a site.
      if (!isKeyComparison(lines[i], keyVars)) continue;
      // The CONDITION this comparison belongs to: start at its line and keep reading until the parentheses balance,
      // which is the `if (...)` a multi-line chord test spans. Asking the window instead would let the plain chord see
      // the shifted one two lines above it and call itself shifted - a false pass for exactly the collision this file
      // exists to catch.
      let condition = lines[i];
      for (let j = i, guard = 0; guard < 6 && depth(condition) > 0 && j + 1 < lines.length; guard += 1) {
        j += 1;
        condition += "\n" + lines[j];
      }
      const code = condition
        .split(/\r?\n/)
        .filter((line) => {
          const t = line.trim();
          return !t.startsWith("//") && !t.startsWith("*");
        })
        .join("\n");
      sites.push({
        file: rel,
        line: i + 1,
        text: trimmed,
        condition: code.trim(),
        chording: /ctrlKey|metaKey/.test(code),
        // A chord REQUIRES Shift when it mentions shiftKey positively. `!e.shiftKey` is the plain chord REFUSING a
        // shifted press, which is the opposite of requiring one - reading both as "shifted" is exactly how a
        // collision between the two chords would be missed.
        shift: condition.includes("shiftKey") && !condition.includes("!e.shiftKey"),
        alt: /altKey/.test(code),
      });
    }
  }
  return sites;
}

test("no key handler in public/ binds a bare q or a shifted-only q", () => {
  const sites = qSites();
  assert.ok(sites.length >= 2, `the two chords are expected to be found (found ${sites.length} q sites)`);
  for (const site of sites) {
    const where = `${site.file}:${site.line}`;
    // Every q site is either part of a chord that tests ctrl/meta, or the comment-free body of one (the `return` and
    // the call inside the branch). A bare `if (e.key === "q")` with no modifier test would be the defect.
    assert.ok(
      site.chording || /openHotSearch|focusSearch|closeSearch|runSearch|e\.preventDefault/.test(site.text),
      `${where} compares q but is neither a chord nor the body of one: ${site.text}`,
    );
  }
});

test("the scan reads a keyboard comparison, so a name is not a binding and a bare binding still is", () => {
  // The canary half: the bugs page's own lines (09b3c147) name the filter axis q and read no key, so none of them is a
  // site. Without this, "the scan found one chord" could mean "the scan cannot see a binding any more".
  assert.equal(isKeyComparison('data-bugs-page-filter="q" value="${esc(page.q)}"', new Set()), false, "the filter chip's attribute");
  assert.equal(isKeyComparison('if (key === "q") page.q = String(value ?? "");', new Set()), false, "the filter axis under the name key");
  assert.equal(isKeyComparison('setBugPageFilter("q", control.value);', new Set()), false, "the filter axis passed as a value");
  assert.equal(isKeyComparison('document.addEventListener("keydown", (e) => { if (e.key !== "Escape") return; });', new Set()), false, "a keydown listener that never names q");
  // The defect half: every shape a handler writes a bare binding in is still read as one, so the assertion above can
  // still bite. An empty set of key variables is the no-indirection case.
  assert.equal(isKeyComparison('if (e.key === "q") openHotSearch();', new Set()), true, "the plain comparison");
  assert.equal(isKeyComparison("if (e.code === 'KeyQ') openHotSearch();", new Set()), true, "the physical code");
  assert.equal(isKeyComparison('if (e.keyCode === 81) openHotSearch();', new Set()), true, "the legacy key code");
  assert.equal(isKeyComparison('if (["q", "Q"].includes(e.key)) openHotSearch();', new Set()), true, "the membership test");
  assert.equal(isKeyComparison('switch (e.key) { case "q": openHotSearch(); }', new Set()), true, "the switch arm");
  assert.equal(isKeyComparison('if (k === "q") openHotSearch();', keyVariables("const k = e.key;")), true, "one step of indirection");
  assert.equal(isKeyComparison('if (k === "q") openHotSearch();', keyVariables('const key = String(kind || "");')), false, "an axis named key is not one");
});

test("exactly two chords mention q: Ctrl+Q and Ctrl+Shift+Q, in one handler", () => {
  const chords = qSites().filter((site) => site.chording);
  const owners = [...new Set(chords.map((site) => site.file))];
  assert.deepEqual(owners, ["public/assistant.js"], "one file owns every q chord");
  const plain = chords.filter((site) => !site.shift);
  const shifted = chords.filter((site) => site.shift);
  assert.equal(plain.length, 1, "one plain chord: the turn search's Ctrl+Q");
  assert.equal(shifted.length, 1, "one shifted chord: the Hot Agent search's Ctrl+Shift+Q");
  assert.ok(plain[0].line < shifted[0].line + 40, "both live in the same window keydown handler");
});

test("the plain chord refuses Shift, so a press cannot reach both bars", () => {
  const js = readFileSync(join(ROOT, "public/assistant.js"), "utf8");
  const shiftedFirst = js.slice(js.indexOf("if (!e.repeat && e.ctrlKey && e.shiftKey"));
  // The Hot Agent branch comes first and returns, and it demands Shift.
  assert.match(shiftedFirst, /if \(!e\.repeat && e\.ctrlKey && e\.shiftKey && !e\.altKey && !e\.metaKey/);
  const called = shiftedFirst.slice(0, 900);
  assert.ok(called.includes("openHotSearch();"), "the shifted branch opens the Hot Agent search");
  const opened = called.indexOf("openHotSearch();");
  assert.ok(called.indexOf("return;", opened) > opened, "and returns, so the press never reaches the plain chord below it");
  assert.ok(called.includes('if (!headerButtonOn("ha-search-open")) return;'), "the branch also honours the header switch before it opens anything");
  // The turn search's branch then refuses every shifted press - not merely "ignores" it.
  const turnBranch = js.slice(js.indexOf("Ctrl+Q is the search box's own key"));
  assert.match(turnBranch, /e\.ctrlKey && !e\.altKey && !e\.metaKey && !e\.shiftKey/);
  // Both chords live in the ONE window keydown listener, so there is no second listener that could answer first.
  const listener = js.indexOf('window.addEventListener("keydown"');
  assert.ok(listener > 0, "the panel has a window keydown listener");
  assert.ok(js.indexOf("if (!e.repeat && e.ctrlKey && e.shiftKey") > listener, "the Hot Agent chord is inside it");
  assert.ok(js.indexOf("Ctrl+Q is the search box's own key") > listener, "so is the turn search's");
});

test("the server binds no keys: q is a page concern only", () => {
  for (const rel of walk("lib")) {
    const text = readFileSync(join(ROOT, rel), "utf8");
    assert.equal(KEY_Q.test(text), false, `${rel} reads a q key, which the server never receives`);
  }
});

test("no element in the panel claims accesskey=q", () => {
  for (const rel of walk("public")) {
    if (!rel.endsWith(".html")) continue;
    const html = readFileSync(join(ROOT, rel), "utf8");
    assert.doesNotMatch(html, /accesskey\s*=\s*["']q["']/i, `${rel} declares accesskey=q, which a browser answers itself`);
  }
});

test("the exemption list is a decision, and it is short", () => {
  assert.deepEqual([...VENDORED], ["public/pipeline-map.html"]);
  // The exempted file is a vendored build: if it ever stops being one, the exemption has to be revisited.
  const big = readFileSync(join(ROOT, "public/pipeline-map.html"), "utf8");
  assert.ok(big.length > 500_000, "pipeline-map.html is the single-file vendored build this exemption exists for");
});
