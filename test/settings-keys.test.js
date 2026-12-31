// Settings > Keys: the table of every hotkey the panel binds, and the pin that keeps it true to the code.
//
// WHAT THIS FILE IS FOR. public/settings-keys.js carries the table the Settings > Keys tab draws: one row per chord,
// its source, and the key tokens that source tests. A table like that rots in two directions, and both are refused
// here:
//
//   1. A ROW DRIFTS OFF ITS HANDLER. Every row names the `file:line` of the keydown handler that accepts it (or of
//      the pure key rule a handler delegates to). This file re-reads those handlers out of public/** and refuses a
//      row whose source is no longer a handler, whose handler no longer tests one of the row's keys, or whose handler
//      tests none of the modifiers the row names.
//   2. A KEY LANDS UNDOCUMENTED. The other direction is the one the row exists for: every key literal ANY keydown
//      handler in public/** tests must appear in some row, or the handler must be named in TEST_ONLY_CHORDS with the
//      reason it binds no chord. A new chord in a new handler fails this file until the table carries it.
//
// THE COUNT IS THE GATE, NOT A SAMPLE (row 1797). This pin used to walk the rows and stop at the first failure, so a
// table whose refs had rotted one by one read as "the pin is red on its first unresolvable row" and nobody knew how
// much of it was left: 77 of 131 refs had stopped resolving before anyone counted them. The pin now records every
// script file the table reads and how many refs it carries (REFS_BY_FILE), asserts the table's own row and ref totals
// (ROWS and REFS), and reads EVERY ref before it answers - so a partial table cannot pass, and a table that lost a
// file, gained a row, or dropped a ref is a red that says which number moved. Naming each path here is also what
// makes `npm run test:changed` PICK this file: its text rule selects a test whose own text names a changed path, so a
// landing that moves a handler in any of these files runs this pin rather than finding the rot 77 refs later.
//
// A ROW THAT CANNOT CERTIFY IS A MARK IN THE TABLE, NOT A SENTENCE IN A HEADING. The repair for a ref that stops
// resolving is either a re-point or `uncertified: KEYS.UNCERTIFIED_NOTE` on the row, and the tab draws that mark on
// the row itself (`data-keys-uncertified="1"` plus the chip). The shipped table has no such row - all 132 refs
// resolve - so the mark's own proof is the broken ref below: one deliberately broken source makes this pin red, and
// the same row drawn with the mark is read out of the rendered nodes.
//
// THE HANDLER SCAN. `public/**` holds about eighty keydown regions and no DOM is involved, so the scan is a source
// read: each `addEventListener("keydown", ...)` call (a listener written as a bare function name is resolved to that
// function's body, which is where its chords are), plus the pure key rules a handler delegates to
// (DELEGATED_KEY_FUNCTIONS: search-popover's and the pipeline dialog's `keyIntent`, the deliverables list's
// `deliverKeydown`, the reply box's `onReplyBoxKey` and the task pipeline window's `pipeWindowKey`). A region's keys
// are the literals it compares against `.key`, `.code` or a `key`/`k` parameter; its modifiers are the `*Key` flags
// it tests. " " and "Spacebar" are the one key, and a `code` name is its key ("KeyQ" is "Q", "BracketLeft" is "[").
//
// THE MARK FOR A CHORD THAT IS WAITING is pinned in both directions: a row with `pending` names no handler, and the
// moment any handler in the tree tests that chord the mark is a lie and this file says to drop it. Ctrl+P and
// Ctrl+Shift+P were written that way while the focus-walk worker (row 1606) was landing them, and are read from
// their handler now that it is in the tree.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import "../public/settings-keys.js";

const KEYS = globalThis.wtSettingsKeys;
const ROOT = fileURLToPath(new URL("..", import.meta.url));

// ---- the handler scan ------------------------------------------------------------------------------------------

function filesUnder(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) filesUnder(full, out);
    else if (name.endsWith(".js")) out.push(full);
  }
  return out;
}

/** From an opening bracket, the index just past its matching one; strings, template literals and comments skipped. */
function spanEnd(src, openAt) {
  const pairs = { "(": ")", "{": "}", "[": "]" };
  const stack = [];
  for (let i = openAt; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      const quote = c;
      for (i++; i < src.length; i++) {
        if (src[i] === "\\") i++;
        else if (src[i] === quote) break;
      }
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i++;
      continue;
    }
    if (pairs[c]) stack.push(pairs[c]);
    else if (c === ")" || c === "}" || c === "]") {
      if (stack.pop() !== c) return i + 1;
      if (!stack.length) return i + 1;
    }
  }
  return src.length;
}

/** A declared function: where it starts and the text of its body (its parameters AND its block). */
function functionAt(src, name, from = 0) {
  const re = new RegExp(`function\\s+${name}\\s*\\(`, "g");
  re.lastIndex = from;
  const match = re.exec(src);
  if (!match) return null;
  const paramsOpen = src.indexOf("(", match.index + "function".length);
  const paramsEnd = spanEnd(src, paramsOpen);
  const braceOpen = src.indexOf("{", paramsEnd);
  if (braceOpen < 0) return null;
  return { at: match.index, end: spanEnd(src, braceOpen) };
}

const DELEGATED_KEY_FUNCTIONS = ["keyIntent", "deliverKeydown", "onReplyBoxKey", "pipeWindowKey"];

/** Every keydown region of one file: its start, and the text whose keys it answers. */
function keyRegions(src) {
  const regions = [];
  const listener = /addEventListener\??\.?\(\s*["']keydown["']\s*,\s*([^)]*)/g;
  let match;
  while ((match = listener.exec(src))) {
    const open = src.indexOf("(", match.index + "addEventListener".length);
    let at = match.index;
    let end = spanEnd(src, open);
    // A listener written as a bare name hands its keys to that function; its chords are in that body, not here.
    const first = String(match[1] || "").split(",")[0].trim();
    if (/^[A-Za-z_$][\w$]*$/.test(first)) {
      const body = functionAt(src, first);
      if (body) {
        at = body.at;
        end = body.end;
      }
    }
    regions.push({ kind: "handler", at, end, text: src.slice(at, end) });
  }
  for (const name of DELEGATED_KEY_FUNCTIONS) {
    let from = 0;
    for (;;) {
      const body = functionAt(src, name, from);
      if (!body) break;
      regions.push({ kind: "rule", at: body.at, end: body.end, text: src.slice(body.at, body.end) });
      from = body.end;
    }
  }
  const seen = new Set();
  return regions.filter((region) => (seen.has(region.at) ? false : (seen.add(region.at), true)));
}

const CODE_ALIAS = { BracketLeft: "[", BracketRight: "]", Comma: ",", Equal: "=", Minus: "-", Digit0: "0" };

function normKey(key) {
  if (key === " " || key === "Spacebar" || key === "Space") return "Space";
  if (CODE_ALIAS[key]) return CODE_ALIAS[key];
  if (/^Key[A-Z]$/.test(key)) return key.slice(3);
  return key;
}

const TOKEN = /(?:\.key\s*[!=]==?\s*"([^"]+)")|(?:\.code\s*[!=]==?\s*"([^"]+)")|(?:\bkey\s*[!=]==?\s*"([^"]+)")|(?:\bk\s*[!=]==?\s*"([^"]+)")/g;
const SET_LITERAL = /new Set\(\s*\[([^\]]*)\]\s*\)/g;
// A handler tests the event's flags (`e.shiftKey`); a pure key rule is handed the flag itself (`keyIntent(key, shift)`),
// so the bare parameter name is the same modifier there.
const MODIFIERS = [
  ["ctrlKey", /\bctrlKey\b|\bctrl\b/],
  ["shiftKey", /\bshiftKey\b|\bshift\b/],
  ["altKey", /\baltKey\b|\balt\b/],
  ["metaKey", /\bmetaKey\b|\bmeta\b/],
];

function regionFacts(region) {
  const tokens = new Set();
  TOKEN.lastIndex = 0;
  let match;
  while ((match = TOKEN.exec(region.text))) {
    const raw = match[1] || match[2] || match[3] || match[4];
    if (raw) tokens.add(normKey(raw));
  }
  SET_LITERAL.lastIndex = 0;
  while ((match = SET_LITERAL.exec(region.text))) {
    for (const quoted of match[1].match(/"[^"]+"/g) || []) tokens.add(normKey(quoted.slice(1, -1)));
  }
  return { tokens: [...tokens].sort(), mods: MODIFIERS.filter(([, test]) => test.test(region.text)).map(([name]) => name) };
}

/** Every keydown region in public/**, keyed `file:line`, with the keys and modifiers it answers. */
function scanHandlers() {
  const regions = new Map();
  for (const file of filesUnder(join(ROOT, "public"))) {
    const src = readFileSync(file, "utf8");
    const rel = relative(ROOT, file).split("\\").join("/");
    for (const region of keyRegions(src)) {
      const line = src.slice(0, region.at).split("\n").length;
      const key = `${rel}:${line}`;
      const facts = regionFacts(region);
      const previous = regions.get(key);
      // Two listeners that resolve to one function body are one region; take the union so neither half is lost.
      regions.set(
        key,
        previous
          ? { ...facts, tokens: [...new Set([...previous.tokens, ...facts.tokens])].sort(), mods: [...new Set([...previous.mods, ...facts.mods])] }
          : facts,
      );
    }
  }
  return regions;
}

const HANDLERS = scanHandlers();

const sourceOf = (ref) => ref.split(":")[0];
const lineOf = (ref) => Number(ref.split(":").pop());

// ---- the count, per script file --------------------------------------------------------------------------------
// How many refs the table carries, file by file, measured against the tree this pin reads. The numbers are the gate:
// a re-point that drops a row, a row that loses a source, or a file the table stops reading all move one of them, and
// the failure names the file. A table whose refs have rotted is not "red on its first bad row" any more, it is a table
// whose total stopped adding up.
const REFS_BY_FILE = {
  "public/app.js": 55,
  "public/assistant.js": 17,
  "public/assistant/task-pipeline-window.js": 2,
  "public/board-scaffold.js": 2,
  "public/board/banner.js": 1,
  "public/board/bugs-page.js": 1,
  "public/board/chip-paste.js": 5,
  "public/board/deliver-rows.js": 3,
  "public/board/project-order.js": 2,
  "public/board/worktrees.js": 1,
  "public/charts.js": 1,
  "public/clarify-history.js": 5,
  "public/collision-history.js": 6,
  "public/core/deliver-scopes.js": 1,
  "public/core/model-menu.js": 4,
  "public/core/pipeline-mermaid.js": 1,
  "public/core/search-popover.js": 7,
  "public/core/waves-lane.js": 2,
  "public/deliverables.js": 1,
  "public/initiative-prompts.js": 1,
  "public/permissions-history.js": 5,
  "public/pipeline-map.js": 1,
  "public/pipeline-modal.js": 2,
  "public/settings-display.js": 1,
  "public/settings-window.js": 5,
};
const ROWS = 106;
const REFS = 132;

/**
 * Every way a table fails to certify, read from one pass over the WHOLE table: a row marked uncertified that still
 * names a source, a source that is no region in public/**, a region that does not test one of the row's keys, and a
 * region that does not test one of the row's modifiers. `checked` is how many refs were actually read, which is the
 * half that makes a partial table visible - a table that lost a row is one whose `checked` is short.
 */
function certify(table, handlers) {
  const failures = [];
  let checked = 0;
  for (const row of table) {
    if (row.uncertified) {
      if (row.sources.length) failures.push(`${row.chord}: marked uncertified and still names ${row.sources.join(", ")}`);
      continue;
    }
    for (const ref of row.sources) {
      checked += 1;
      const region = handlers.get(ref);
      if (!region) {
        failures.push(`${row.chord}: ${ref} must be a keydown handler (or a pure key rule) in public/**`);
        continue;
      }
      for (const key of row.keys) {
        if (!region.tokens.includes(normKey(key))) failures.push(`${row.chord}: ${ref} tests "${key}"`);
      }
      for (const mod of row.mods) {
        if (!region.mods.includes(mod)) failures.push(`${row.chord}: ${ref} tests ${mod}`);
      }
    }
  }
  return { failures, checked };
}

/** The refs a table carries, per script file, in a stable order. */
function refsByFile(table) {
  const counts = new Map();
  for (const row of table) {
    for (const ref of row.sources) counts.set(sourceOf(ref), (counts.get(sourceOf(ref)) || 0) + 1);
  }
  return Object.fromEntries([...counts].sort(([a], [b]) => a.localeCompare(b)));
}

// ---- the table, read as data -----------------------------------------------------------------------------------

test("the table is data the tab can draw: a group, a chord, what it does, where, and a source", () => {
  assert.ok(KEYS, "public/settings-keys.js publishes wtSettingsKeys");
  assert.deepEqual(
    KEYS.GROUPS.map((group) => group.key),
    ["assistant", "board", "search", "settings", "console"],
    "the five areas the brief names, in the order the tab draws them",
  );
  assert.ok(KEYS.TABLE.length >= 40, `the table documents the panel's chords (${KEYS.TABLE.length} rows)`);
  const groups = new Set(KEYS.GROUPS.map((group) => group.key));
  for (const row of KEYS.TABLE) {
    assert.ok(groups.has(row.group), `${row.chord}: "${row.group}" is one of the tab's groups`);
    assert.match(row.chord, /\S/, "every row names a chord");
    assert.ok(String(row.does || "").length > 20, `${row.chord} says what it does`);
    assert.ok(String(row.where || "").length > 5, `${row.chord} says where it applies`);
    assert.ok(Array.isArray(row.keys) && row.keys.length, `${row.chord} names the key tokens its handler tests`);
    assert.ok(Array.isArray(row.mods), `${row.chord} names its modifiers as a list`);
    assert.ok(Array.isArray(row.sources), `${row.chord} names its sources as a list`);
    if (!row.pending && !row.uncertified) assert.ok(row.sources.length > 0, `${row.chord} names the handler that accepts it`);
  }
  for (const group of KEYS.GROUPS) {
    assert.ok(KEYS.rowsOf(group.key).length > 0, `the "${group.label}" group has rows`);
    assert.match(group.note, /\S/, `the "${group.label}" group says which part of the panel it covers`);
  }
  // A chord waits for its handler only with no source and the mark; the focus-walk chords that waited for row 1606
  // are in the tree now, so they are ordinary rows and nothing is marked.
  for (const row of KEYS.TABLE.filter((r) => r.pending)) {
    assert.deepEqual(row.sources, [], `${row.chord}: a pending chord names no handler, because there is none yet`);
  }
  for (const chord of ["Ctrl+P", "Ctrl+Shift+P"]) {
    const row = KEYS.TABLE.find((r) => r.chord === chord);
    assert.ok(row, `${chord} is documented`);
    assert.ok(!row.pending, `${chord} landed with the focus walk: it is read from its handler, not marked as waiting`);
    assert.ok(row.sources.length > 0, `${chord} names the handler that answers it`);
  }
});

test("every ref in the table resolves, and the count per script file is the gate", () => {
  const { failures, checked } = certify(KEYS.TABLE, HANDLERS);
  assert.deepEqual(failures, [], `every one of the table's refs certifies against this tree (${checked} refs read)`);
  assert.equal(checked, REFS, `the pin read every ref the table names: ${checked} of ${REFS}`);
  assert.equal(KEYS.TABLE.length, ROWS, `the table is ${KEYS.TABLE.length} rows: ${ROWS} after the re-point`);
  assert.deepEqual(refsByFile(KEYS.TABLE), REFS_BY_FILE, "the refs per script file are the ones this pin records");
  // A row without a handler is only allowed as a MARKED one, and the mark says why. None exists today: every ref the
  // table names resolves, so the tab's table is certified as a whole rather than described.
  const marked = KEYS.TABLE.filter((row) => row.uncertified).map((row) => `${row.chord} (${row.where})`);
  assert.deepEqual(marked, [], `no row is described rather than certified (${marked.length} marked)`);
  assert.equal(
    KEYS.UNCERTIFIED_NOTE,
    "handler not found - the behaviour is described, not certified",
    "the mark a row would carry says what it means",
  );
});

test("a landing that moves a handler this table reads selects this pin", () => {
  // tools/test-select.mjs puts a test in the set when its own text names a changed path. This is that wiring, pinned:
  // a file the table reads is a file whose name is written here, so `npm run test:changed` runs this pin on the
  // landing that moves a handler in it - the defect row 1797 exists for, where the debt grew in landings that never
  // selected a pin.
  const own = readFileSync(new URL(import.meta.url), "utf8");
  for (const file of Object.keys(REFS_BY_FILE)) {
    assert.ok(own.includes(file), `${file} is named in this pin's own text, so a change to it selects this file`);
  }
});

test("one broken ref is a red that names the row, and a marked row draws its mark on the row", () => {
  // A ref broken by a handler that moved: the pin must name the row and the ref, and must still read every other ref
  // while it is at it, rather than stopping at the first failure the way the sampling pin did.
  const lostRow = KEYS.TABLE[0];
  const lostRef = `${sourceOf(lostRow.sources[0])}:1`;
  const broken = KEYS.TABLE.map((row) => (row === lostRow ? { ...row, sources: [lostRef] } : row));
  const red = certify(broken, HANDLERS);
  assert.deepEqual(
    red.failures,
    [`${lostRow.chord}: ${lostRef} must be a keydown handler (or a pure key rule) in public/**`],
    "one broken ref makes the pin red and names the row it belongs to",
  );
  assert.equal(red.checked, REFS, "and the pin still read every ref, so one bad source cannot hide the rest");

  // The repair for that row is the mark instead of the source. Drawn, it is a chip ON THE ROW plus a tally on the
  // host, both read here out of the rendered nodes - the mark never lives in a heading sentence.
  const marked = KEYS.TABLE.map((row) =>
    row === lostRow ? { ...lostRow, sources: [], uncertified: KEYS.UNCERTIFIED_NOTE } : row,
  );
  const doc = stubDocument();
  const host = doc.createElement("div");
  assert.equal(KEYS.renderSettingsKeys(host, doc, marked), KEYS.TABLE.length, "the marked table still draws every row");
  const drawn = host.querySelectorAll(".keys-row").filter((line) => line.getAttribute("data-keys-uncertified") === "1");
  assert.deepEqual(
    drawn.map((line) => line.getAttribute("data-chord")),
    [lostRow.chord],
    "exactly the row that lost its handler carries the mark",
  );
  const chip = drawn[0].querySelectorAll(".keys-uncertified")[0];
  assert.ok(chip, `${lostRow.chord}: the mark is drawn as its own chip on the row`);
  assert.equal(chip.textContent, KEYS.UNCERTIFIED_NOTE, "and the chip says what it means");
  assert.equal(host.getAttribute("data-keys-uncertified"), "1", "the host tallies the row it could not certify");
  assert.equal(host.getAttribute("data-keys-certified"), String(KEYS.TABLE.length - 1), "and the rows it could");

  // The shipped table, drawn the same way, carries no mark at all: its tally is zero and so is its chip count.
  const shipped = doc.createElement("div");
  KEYS.renderSettingsKeys(shipped, doc);
  assert.deepEqual(
    shipped.querySelectorAll(".keys-row").filter((line) => line.getAttribute("data-keys-uncertified")),
    [],
    "no row of the shipped table carries the uncertified mark",
  );
  assert.equal(shipped.getAttribute("data-keys-uncertified"), "0", "the shipped table describes no row rather than certifying it");
  assert.equal(shipped.getAttribute("data-keys-certified"), String(ROWS), "and it certifies every row it draws");
});

test("every key a public/** keydown handler tests is in the table, or in the explicit allowlist", () => {
  const allow = new Map(KEYS.TEST_ONLY_CHORDS.map((entry) => [entry.source, entry]));
  for (const [ref, region] of HANDLERS) {
    if (!region.tokens.length) continue;
    const documented = new Set();
    for (const row of KEYS.TABLE) {
      if (!row.sources.includes(ref)) continue;
      for (const key of row.keys) documented.add(normKey(key));
    }
    const allowed = allow.get(ref);
    const missing = region.tokens.filter((token) => !documented.has(token) && !(allowed && allowed.tokens.includes(token)));
    assert.deepEqual(
      missing,
      [],
      `${ref} tests ${JSON.stringify(region.tokens)} and ${JSON.stringify(missing)} ` +
        `${missing.length === 1 ? "is" : "are"} in no row of Settings > Keys` +
        (allowed ? ` (its allowlist entry covers ${JSON.stringify(allowed.tokens)})` : ""),
    );
    if (allowed) assert.match(allowed.why, /\S/, `${ref}: the allowlist entry says why it binds no chord`);
  }
});

test("the allowlist's own source resolves, so a stale entry cannot go quiet", () => {
  // The reverse direction reads TEST_ONLY_CHORDS as an exemption, and an exemption whose `file:line` no longer
  // resolves exempts nothing while looking like it does: the handler it was written for can move and the entry stays
  // silently dead. So the allowlist is held to the same rule as a row's source.
  for (const entry of KEYS.TEST_ONLY_CHORDS) {
    const region = HANDLERS.get(entry.source);
    assert.ok(region, `${entry.source}: the allowlist names a handler in the tree`);
    for (const token of entry.tokens) {
      assert.ok(region.tokens.includes(normKey(token)), `${entry.source}: it tests ${token}`);
    }
    assert.match(entry.why, /\S/, `${entry.source}: the allowlist entry says why it binds no chord`);
  }
});

test("a chord marked as waiting is not in the tree yet, and stops being marked the moment it is", () => {
  for (const row of KEYS.TABLE.filter((r) => r.pending)) {
    for (const [ref, region] of HANDLERS) {
      const same = row.keys.some((key) => region.tokens.includes(normKey(key)));
      const modifiers = row.mods.every((mod) => region.mods.includes(mod));
      assert.ok(!(same && modifiers), `${row.chord} is in the tree at ${ref}: drop \`pending\` from its row in public/settings-keys.js`);
    }
    assert.match(KEYS.PENDING_NOTE, /landing in this release/, `${row.chord}: the mark says why`);
  }
  // The chords that waited for the focus walk are read from their handler now: both are answered by one branch of
  // the float's own keydown handler, which tests Ctrl and (for the forward half) Shift.
  const walk = KEYS.TABLE.filter((row) => row.chord === "Ctrl+P" || row.chord === "Ctrl+Shift+P");
  assert.equal(walk.length, 2, "the walk's two chords are documented");
  for (const row of walk) {
    const [ref] = row.sources;
    const region = HANDLERS.get(ref);
    assert.ok(region, `${row.chord}: ${ref} must be a handler in the tree`);
    assert.ok(region.tokens.includes("p") || region.tokens.includes("P"), `${row.chord}: ${ref} tests the P key`);
    assert.ok(region.mods.includes("ctrlKey"), `${row.chord}: ${ref} tests Ctrl`);
  }
});

// ---- the table, drawn ------------------------------------------------------------------------------------------

/** A document stub: what renderSettingsKeys is allowed to touch, and nothing else. */
function stubDocument() {
  const node = (tag) => ({
    tagName: tag,
    className: "",
    id: "",
    textContent: "",
    children: [],
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    removeChild(child) {
      this.children = this.children.filter((x) => x !== child);
      return child;
    },
    get firstChild() {
      return this.children[0] || null;
    },
    querySelectorAll(selector) {
      const found = [];
      const want = String(selector || "").trim();
      const walk = (n) => {
        for (const child of n.children) {
          if (want.startsWith(".") && String(child.className || "").split(/\s+/).includes(want.slice(1))) found.push(child);
          else if (want.startsWith("[") && child.getAttribute(want.slice(1, -1).split("=")[0])) found.push(child);
          walk(child);
        }
      };
      walk(this);
      return found;
    },
  });
  return { createElement: (tag) => node(tag) };
}

test("the render draws one section per group and one line per row, with the mark only on a chord that is waiting", () => {
  const doc = stubDocument();
  const host = doc.createElement("div");
  const drawn = KEYS.renderSettingsKeys(host, doc);
  assert.equal(drawn, KEYS.TABLE.length, "one line per row of the table");
  assert.equal(host.getAttribute("data-keys-rows"), String(KEYS.TABLE.length), "the host records how many it drew");
  assert.equal(
    host.getAttribute("data-keys-uncertified"),
    "0",
    "the shipped table draws no row it cannot certify",
  );
  assert.equal(
    host.getAttribute("data-keys-certified"),
    String(KEYS.TABLE.length),
    "and certifies every row it draws, which is the tally a reader reads against the rows below it",
  );
  const sections = host.querySelectorAll(".keys-group");
  assert.equal(sections.length, KEYS.GROUPS.length, "one section per group, in the tab's order");
  assert.deepEqual(
    sections.map((section) => section.getAttribute("data-keys-group")),
    KEYS.GROUPS.map((group) => group.key),
    "the sections are the groups, in order",
  );
  for (const section of sections) {
    const key = section.getAttribute("data-keys-group");
    assert.equal(section.querySelectorAll(".keys-row").length, KEYS.rowsOf(key).length, `the ${key} section draws its rows`);
    const head = section.querySelectorAll(".keys-group-title")[0];
    assert.equal(head.textContent, KEYS.GROUPS.find((group) => group.key === key).label, `${key}: the heading is the area's name`);
  }
  const lines = host.querySelectorAll(".keys-row");
  const chords = lines.map((line) => line.getAttribute("data-chord"));
  assert.deepEqual(chords, KEYS.TABLE.map((row) => row.chord), "every line carries its row's chord, in the table's order");
  const marked = lines.filter((line) => line.getAttribute("data-keys-pending") === "1").map((line) => line.getAttribute("data-chord"));
  assert.deepEqual(marked, KEYS.TABLE.filter((row) => row.pending).map((row) => row.chord), "exactly the waiting chords carry the mark");
  for (const line of lines) {
    const says = line.querySelectorAll(".keys-does")[0];
    const where = line.querySelectorAll(".keys-where")[0];
    assert.ok(says && says.textContent.length > 20, `${line.getAttribute("data-chord")}: the line says what it does`);
    assert.ok(where && where.textContent.length > 5, `${line.getAttribute("data-chord")}: the line says where it applies`);
  }
  // A second paint replaces the first rather than doubling it, and an empty host renders nothing.
  KEYS.renderSettingsKeys(host, doc);
  assert.equal(host.querySelectorAll(".keys-row").length, KEYS.TABLE.length, "a repaint does not double the table");
  assert.equal(KEYS.renderSettingsKeys(doc.createElement("div"), doc), KEYS.TABLE.length, "a fresh host draws the whole table");
  assert.equal(KEYS.initSettingsKeys({ getElementById: () => null }), 0, "no host in the document is no paint, not a throw");
});

// ---- the panel's own markup ------------------------------------------------------------------------------------

test("the Keys tab is a real tab: its panel in the markup, its tab in the strip, and its host where the render lands", () => {
  const html = readFileSync(new URL("../public/index.html", import.meta.url), "utf8");
  const keysTab = html.match(/<button type="button" class="settings-tab"[^>]*data-settings-tab="keys"[\s\S]*?<\/button>/);
  assert.ok(keysTab, "index.html carries the Keys tab");
  assert.match(keysTab[0], /role="tab"/, "it is a tab of the strip");
  assert.match(keysTab[0], /aria-controls="settings-panel-keys"/, "it controls the Keys panel");
  assert.match(keysTab[0], /<span class="settings-tab-label">Keys<\/span>/, "it is labelled Keys");
  assert.match(keysTab[0], /title="[^"]+"/, "its tooltip says what the tab is");
  const panel = html.match(/<div class="settings-group" id="settings-panel-keys"[^>]*>/);
  assert.ok(panel, "index.html carries the Keys panel");
  assert.match(panel[0], /data-settings-group="keys"/, "the panel is keyed the way the strip's tab paints");
  assert.match(panel[0], /role="tabpanel"/, "it is a tabpanel");
  assert.match(panel[0], /aria-labelledby="settings-tab-keys"/, "and it is named by its tab");
  const start = html.indexOf('id="settings-panel-keys"');
  const body = html.slice(start, html.indexOf('<div class="settings-group', start + 10));
  assert.match(body, new RegExp(`id="${KEYS.HOST_ID}"`), `the panel carries the render's host (#${KEYS.HOST_ID})`);
  assert.doesNotMatch(body, /<input|<select|<textarea/, "the tab is a list to read: it carries no editable control");
  // The script tag is what fills it: without it the panel is an empty box in the page.
  assert.match(html, /<script src="\/settings-keys.js"><\/script>/, "index.html loads the module as a classic script");
  assert.ok(
    html.indexOf('<script src="/settings-window.js">') < html.indexOf('<script src="/settings-keys.js">'),
    "loaded after the Settings window it draws a tab inside",
  );
  assert.ok(
    html.indexOf('<script src="/settings-keys.js">') < html.indexOf('<script src="/app.js">'),
    "and before app.js, which re-exports the page's own modules at load",
  );
  // The window's search walks a panel's direct children, so a grouped tab answers through its own painter (the
  // Skills, Permissions and Bundles tabs do the same). Without this door a query would hide the Keys tab whole.
  const windowSrc = readFileSync(new URL("../public/settings-window.js", import.meta.url), "utf8");
  assert.match(
    windowSrc,
    /settingsGroup === "keys"\s*\?\s*paintKeysSearch\(query, matched\)/,
    "the window's search routes the Keys tab to its own painter",
  );
  assert.match(
    windowSrc,
    /function paintKeysSearch\(query, matched\)\s*\{[\s\S]*?wtSettingsKeys[\s\S]*?paintSettingsKeysSearch/,
    "and that painter is the module's, read at call time",
  );
});

test("the stylesheet carries the tab's own rules, and they are the window's cascade", () => {
  const css = readFileSync(new URL("../public/settings.css", import.meta.url), "utf8");
  assert.match(css, /\n\.keys-group\s*\{[^}]*margin-top/, "a group is spaced from the one above it");
  assert.match(css, /\n\.keys-group-head\s*\{[^}]*display:\s*flex/, "a group's heading is a row");
  assert.match(css, /\n\.keys-group-title\s*\{[^}]*font-size/, "the heading is a label");
  assert.match(css, /\n\.settings-row\.keys-row\s*\{[^}]*display:\s*grid/, "a key line is a grid: chord, then what it does");
  assert.match(css, /\n\.keys-chord\s*\{[^}]*var\(--mono\)/, "the chord is set in the mono face, as keys are");
  assert.match(css, /\n\.keys-does\s*\{[^}]*color:\s*var\(--text\)/, "what it does reads as the line's own ink");
  assert.match(css, /\n\.keys-where\s*\{[^}]*color:\s*var\(--dimmer\)/, "where it applies is the quieter half");
  assert.match(css, /\n\.keys-pending\s*\{[^}]*border/, "the pending mark is drawn as its own chip");
});
