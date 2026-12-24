#!/usr/bin/env node
// tools/stale-source-pins.mjs - a test pin that greps a source file for code a cut has emptied out of it.
//
// WHY THIS FILE EXISTS (row 1508, from the sweep in row 1507). This repo has spent twelve cuts moving code out of
// public/app.js into modules beside it. Every cut that empties a file leaves behind the tests that grep that file for
// the moved text, and the failure then surfaces only when a worker happens to run that one test file: row 1507 found
// six of them, five red and one - test/hot-agent-landing.test.js - NOT red and worse for it (its end marker had been
// cut, so slice(at, -1) became the rest of the file and its two assertions could be satisfied by anything below the
// function). A test that quietly stopped testing is the one a suite cannot report. So the sweep is a gate now.
//
// WHAT IT READS. Every test/*.test.js file, statically: no test is run, nothing is imported, no module is evaluated.
// For each local binding it resolves the set of repo files the binding's right-hand side reads, then collects every
// literal an assertion requires to BE in that set. A literal that no file of the set carries is a finding. The scan
// also reads the region markers a test slices by, and the end of a slice when it resolves to -1.
//
// THE FOUR SHAPES, named from row 1507's report (docs/reports/stale-source-pins-2026-12-24.html, section 7) because
// each one fooled its manual sweep, and a scan that does not handle them is noise that gets switched off:
//
//   ONE   a source binding, including a concatenation into one and a testkit family helper. `const app =
//         readFileSync(new URL("../public/app.js", import.meta.url))`; `${readFileSync(a) + "\n" + deliverRows}`;
//         `consoleSource()`, `queueCardsSource()`, `readRepliesModule()`, `deliverSource`, `readStyleSheets()`. The
//         family helpers' own file lists are PARSED out of the modules that define them (tools/panel-testkit.mjs,
//         test/deliver-source.js, public/index.html for the sheets), not hand-kept here: a second copy of a list is
//         the copy that drifts quiet, which is the defect this gate exists for.
//
//   TWO   a test-local reader arrow - `const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url))`. The
//         literal path is NOT in the binding; it is at the call site (`read("public/app.js")`), and resolving only
//         the binding hid test/settings-pipeline-tab-pdl and test/march-row from row 1507's first pass.
//
//   THREE region markers. `sliceBetween(src, "from", "to")` throws when a marker has left the file, and
//         `src.indexOf(marker)` feeding a slice does not: it returns -1. Either marker leaving the file is a finding,
//         because the region the test believes it is reading is not the region it gets.
//
//   FOUR  an end of -1. `src.slice(at, -1)` is "the rest of the file minus its last character", which is the hot-agent
//         shape: the end marker was cut, indexOf returned -1, and the band silently grew to the whole tail. This is
//         the only shape here that fails SILENTLY, so it is the one this gate exists for.
//
//   SIX   a pin on a SLICE of a source: `SRC.slice(a, b).includes("text")`. The receiver is not a plain identifier, so
//         the scan collected nothing at all: the pin could not go red and could not be reported unbound. Its subject
//         is the sliced expression, resolved through the same readSet a binding's right-hand side goes through, and
//         the file it is judged against is the file that expression was read from (a reader variable's call site, a
//         family helper, a declaration), never a path guessed from the test file's name. A base name that answers to
//         no binding is NOT-RUN, named with the test file, the line and the subject as the test wrote it.
//
// ABSENCE PINS ARE NOT THIS CLASS, and are excluded by rule rather than by allow-list: `assert.doesNotMatch(...)`,
// `assert.equal(x.includes(...), false)`, `assert.ok(!x.includes(...))` and `indexOf(...) === -1` all pass HARDER as
// code leaves a file. A gate that flagged them would refuse the very edits that retire dead code, so they are counted
// and skipped, and the count is printed on every run.
//
// A SCAN THAT CANNOT SEE ITS SUBJECT SAYS SO AND EXITS NON-ZERO. Exit 2 is NOT-RUN, never a pass: a test file that
// cannot be tokenized (an unterminated string, template or block comment), a test file that cannot be read, a
// binding whose source this scan cannot resolve (an expression shape it has no rule for), and A PIN WHOSE SUBJECT
// RESOLVES TO NO BINDING are each named with the file and the line. That is the difference between a gate and a
// suggestion: a file the scan could not parse is a pinned test nobody looked at, and reporting it as clean is the
// same failure this tool is about.
//
// THE SUBJECT THAT NAMES NOTHING (row 1523). Every pin has a subject - the value the literal must be in. A subject the
// scan cannot bind to a file judged NOTHING, and until this rule it did so SILENTLY: the pin was dropped with no
// finding, no NOT-RUN line and no trace. That is how main went red this morning behind a gate that printed PASS: the
// tree carried an older copy of this scan whose match-pin subject was the receiver `assert`, which answers to no
// binding, and the pin vanished. A subject that resolves to no binding is now NOT-RUN (exit 2) naming the test file,
// the line and the subject as the test wrote it. A SLICE pin's base (shape six) answers to the same rule.
//
// A subject that names no source binding BY DESIGN is an ALLOWANCE, named and counted on every run - never a skip:
// an expression subject (assert.match over a rendered value) that reads no repo file, a function parameter (including
// an object literal's method shorthand and a destructuring pattern), a loop variable, a name declared twice, assigned
// again or bound by a for-of, a declaration that reads no repo file, a declaration that reads a run-time path, a
// destructured local, an imported name, a reader arrow this file never calls, and a binding already reported NOT-RUN.
// The count line prints on every run, with a count per class, which is what makes a NEW silent drop impossible: a class
// that drops to zero still shows the total, and a class that grows names itself.
//
//   node tools/stale-source-pins.mjs                  # scan this tree, print findings, exit 1 on any
//   node tools/stale-source-pins.mjs --json           # the same as one JSON document (the landing gate reads this)
//   node tools/stale-source-pins.mjs --quiet          # findings only, no summary
//   node tools/stale-source-pins.mjs --root <dir>     # scan another build (a `git archive` of a base commit)
//   node tools/stale-source-pins.mjs --only <test>    # one test file's findings
//   node tools/stale-source-pins.mjs --base <ref>     # judge only what this change ADDS against <ref>: a finding the
//                                                     # base already carried is printed as carried and does not fail
//
// Exit 0 every pin resolves, 1 a stale pin was found, 2 the scan could not run (parse failure, unreadable file, a
// binding it cannot resolve, or a usage error).
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

// ---------- the tokenizer ----------
//
// A text scan of a JS file has four things to get past before any rule can be trusted: strings, template literals
// (with their own nested substitutions), comments, and regular expressions. `//` inside a regex is not a comment, and
// `"` inside a comment is not a string, so the file is tokenized once, properly, and every rule below reads tokens.
// The tokenizer is deliberately small: identifiers, string literals with their VALUE, template literals with their
// literal segments and their `${...}` expressions, numbers, regex literals, and punctuation. An unterminated string,
// template or block comment is a parse failure at the line it opens on.

// A `/` starts a regular expression unless the token before it ENDS an expression: `)`, `]` or `}` is a value, so a
// `/` after one is division. Everything else - an operator, an opening bracket, a comma, a keyword - means a regex,
// which is what keeps an apostrophe inside a pattern (`/changelog's links/`) from opening a string.
const EXPRESSION_ENDERS = new Set([")", "]", "}"]);
const REGEX_ALLOWED_WORDS = new Set([
  "return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "instanceof", "yield",
  "await",
]);
const IDENT_START = /[A-Za-z_$#]/;
const IDENT_PART = /[A-Za-z0-9_$]/;
const DIGIT = /[0-9]/;

function countLines(text) {
  let n = 0;
  for (let i = 0; i < text.length; i += 1) if (text[i] === "\n") n += 1;
  return n;
}

// The inside of a template's `${ ... }`: braces nested in a string, a comment or a nested template are not the brace
// that closes it. Returns { expr, end } where `end` is the index of the closing brace, or { error }.
function scanSubstitution(text, from) {
  const n = text.length;
  let depth = 1;
  let i = from;
  let lastSig = "";
  const skipString = (quote) => {
    i += 1;
    while (i < n) {
      if (text[i] === "\\") {
        i += 2;
        continue;
      }
      if (text[i] === quote) {
        i += 1;
        return null;
      }
      if (text[i] === "\n" && quote !== "`") return `a ${quote} string inside the substitution is not closed on its line`;
      i += 1;
    }
    return `a ${quote} string inside the substitution is never closed`;
  };
  const skipTemplate = () => {
    i += 1;
    while (i < n) {
      if (text[i] === "\\") {
        i += 2;
        continue;
      }
      if (text[i] === "`") {
        i += 1;
        return null;
      }
      if (text[i] === "$" && text[i + 1] === "{") {
        const inner = scanSubstitution(text, i + 2);
        if (inner.error) return inner.error;
        i = inner.end + 1;
        continue;
      }
      i += 1;
    }
    return "a nested template inside the substitution is never closed";
  };
  while (i < n) {
    const c = text[i];
    if (c === "\n" || c === " " || c === "\t" || c === "\r") {
      i += 1;
      continue;
    }
    if (c === '"' || c === "'") {
      const bad = skipString(c);
      if (bad) return { error: bad };
      lastSig = c;
      continue;
    }
    if (c === "`") {
      const bad = skipTemplate();
      if (bad) return { error: bad };
      lastSig = c;
      continue;
    }
    if (c === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") i += 1;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const close = text.indexOf("*/", i + 2);
      if (close < 0) return { error: "an unterminated /* comment inside the substitution" };
      i = close + 2;
      continue;
    }
    if (c === "/" && (lastSig === "" || "(,=:[!&|?{};+-*/%<>~^".includes(lastSig))) {
      // a regular expression inside the substitution: scan to its closing slash, or treat the slash as division
      let j = i + 1;
      let ok = false;
      while (j < n) {
        if (text[j] === "\\") {
          j += 2;
          continue;
        }
        if (text[j] === "/") {
          ok = true;
          j += 1;
          break;
        }
        if (text[j] === "\n") break;
        j += 1;
      }
      if (ok) {
        i = j;
        lastSig = "/";
        continue;
      }
    }
    if (c === "{") depth += 1;
    else if (c === "}") {
      depth -= 1;
      if (!depth) return { expr: text.slice(from, i), end: i };
    }
    lastSig = c;
    i += 1;
  }
  return { error: "the substitution is never closed" };
}

export function tokenize(text) {
  const tokens = [];
  const n = text.length;
  let i = 0;
  let line = 1;
  let last = null;
  let start = 0;
  const push = (tok) => {
    tokens.push({ ...tok, pos: start });
    if (tok.type !== "comment") last = tok;
  };
  const regexAllowed = () => {
    if (!last) return true;
    if (last.type === "punct") return !EXPRESSION_ENDERS.has(last.value);
    if (last.type === "ident") return REGEX_ALLOWED_WORDS.has(last.value);
    return false;
  };
  while (i < n) {
    start = i;
    const ch = text[i];
    if (ch === "\n") {
      line += 1;
      i += 1;
      continue;
    }
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\f" || ch === "\v") {
      i += 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end < 0) return { error: `an unterminated /* comment opened at line ${line}` };
      line += countLines(text.slice(i, end));
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const startLine = line;
      let value = "";
      i += 1;
      while (i < n && text[i] !== quote) {
        if (text[i] === "\n") return { error: `a string opened with ${quote} at line ${startLine} is not closed on its line` };
        if (text[i] === "\\") {
          const next = text[i + 1];
          if (next === undefined) return { error: `a string opened with ${quote} at line ${startLine} ends in a backslash` };
          value += next === "n" ? "\n" : next === "t" ? "\t" : next === "r" ? "\r" : next;
          i += 2;
          continue;
        }
        value += text[i];
        i += 1;
      }
      if (i >= n) return { error: `a string opened with ${quote} at line ${startLine} is never closed` };
      i += 1;
      push({ type: "string", value, line: startLine });
      continue;
    }
    if (ch === "`") {
      const startLine = line;
      const parts = [];
      let current = "";
      i += 1;
      let closed = false;
      while (i < n) {
        if (text[i] === "`") {
          i += 1;
          closed = true;
          break;
        }
        if (text[i] === "\\") {
          const next = text[i + 1];
          current += next === "n" ? "\n" : next === "t" ? "\t" : next === "r" ? "\r" : next ?? "";
          i += 2;
          continue;
        }
        if (text[i] === "$" && text[i + 1] === "{") {
          parts.push({ text: current, expr: null });
          current = "";
          // The substitution is scanned as its own little expression: braces inside a string, a comment or a nested
          // template are not the brace that closes it.
          const sub = scanSubstitution(text, i + 2);
          if (sub.error) return { error: `a \${ substitution opened at line ${line}: ${sub.error}` };
          const expr = sub.expr;
          line += countLines(expr);
          parts.push({ text: "", expr: expr.trim() });
          i = sub.end + 1;
          continue;
        }
        if (text[i] === "\n") line += 1;
        current += text[i];
        i += 1;
      }
      if (!closed) return { error: `a template opened at line ${startLine} is never closed` };
      parts.push({ text: current, expr: null });
      push({ type: "template", parts, line: startLine });
      continue;
    }
    if (ch === "/" && regexAllowed()) {
      const startLine = line;
      let j = i + 1;
      let body = "";
      let closed = false;
      while (j < n) {
        if (text[j] === "\\") {
          body += text[j] + (text[j + 1] ?? "");
          j += 2;
          continue;
        }
        if (text[j] === "/") {
          closed = true;
          j += 1;
          break;
        }
        if (text[j] === "\n") break;
        body += text[j];
        j += 1;
      }
      if (!closed) {
        // Not a regex after all (division), so fall through to punctuation and let the scan continue.
        push({ type: "punct", value: "/", line });
        i += 1;
        continue;
      }
      while (j < n && /[a-z]/i.test(text[j])) j += 1;
      push({ type: "regex", value: body, line: startLine });
      i = j;
      continue;
    }
    if (IDENT_START.test(ch)) {
      let j = i + 1;
      while (j < n && IDENT_PART.test(text[j])) j += 1;
      push({ type: "ident", value: text.slice(i, j), line });
      i = j;
      continue;
    }
    if (DIGIT.test(ch)) {
      let j = i + 1;
      while (j < n && /[0-9a-fA-FxX._]/.test(text[j])) j += 1;
      push({ type: "number", value: text.slice(i, j), line });
      i = j;
      continue;
    }
    const three = text.slice(i, i + 3);
    const two = text.slice(i, i + 2);
    if (["===", "!==", "**=", "...", ">>>", "&&=", "||=", "??="].includes(three)) {
      push({ type: "punct", value: three, line });
      i += 3;
      continue;
    }
    if (["=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "+=", "-=", "*=", "/=", "%=", "**"].includes(two)) {
      push({ type: "punct", value: two, line });
      i += 2;
      continue;
    }
    push({ type: "punct", value: ch, line });
    i += 1;
  }
  return { tokens };
}

// ---------- token helpers ----------

const isPunct = (t, v) => Boolean(t) && t.type === "punct" && t.value === v;
const isIdent = (t, v) => Boolean(t) && t.type === "ident" && (v === undefined || t.value === v);
const isString = (t) => Boolean(t) && t.type === "string";

// The token after `open` that closes it, honouring nesting of () [] {}. -1 when it never closes.
function matchClose(tokens, open) {
  const pairs = { "(": ")", "[": "]", "{": "}" };
  const want = pairs[tokens[open].value];
  let depth = 0;
  for (let i = open; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type !== "punct") continue;
    if (t.value === tokens[open].value) depth += 1;
    else if (t.value === want) {
      depth -= 1;
      if (!depth) return i;
    }
  }
  return -1;
}

// The token before `close` that opens the same bracket. -1 when it never opens.
function matchOpen(tokens, close) {
  const pairs = { ")": "(", "]": "[", "}": "{" };
  const want = pairs[tokens[close].value];
  let depth = 0;
  for (let i = close; i >= 0; i -= 1) {
    const t = tokens[i];
    if (t.type !== "punct") continue;
    if (t.value === tokens[close].value) depth += 1;
    else if (t.value === want) {
      depth -= 1;
      if (!depth) return i;
    }
  }
  return -1;
}

// A statement's tokens: from `at` to the first `;` at depth 0, or (no semicolon) the first line break at depth 0.
function statementSlice(tokens, at) {
  let depth = 0;
  for (let i = at; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type === "punct") {
      if (t.value === "(" || t.value === "[" || t.value === "{") depth += 1;
      else if (t.value === ")" || t.value === "]" || t.value === "}") {
        depth -= 1;
        if (depth < 0) return tokens.slice(at, i);
      } else if (t.value === ";" && depth === 0) return tokens.slice(at, i);
    }
    if (i > at && depth === 0) {
      const prev = tokens[i - 1];
      if (t.line > prev.line && !isPunct(prev, "=") && !isPunct(prev, "+") && !isPunct(prev, "(") && !isPunct(prev, ",") && !isPunct(prev, "?") && !isPunct(prev, ":") && !isPunct(prev, "&&") && !isPunct(prev, "||") && !isPunct(prev, "=>")) {
        return tokens.slice(at, i);
      }
    }
  }
  return tokens.slice(at);
}

// ---------- path resolution ----------

const slash = (p) => String(p || "").replace(/\\/g, "/");

function relFromRoot(root, abs) {
  return slash(path.relative(root, abs));
}

function inside(root, abs) {
  const rel = path.relative(root, abs);
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? slash(rel) : null;
}

// ---------- the family helpers ----------
//
// The file sets behind the testkit's join helpers, PARSED from the modules that own them. Each derivation names the
// file and the shape it read, so a helper that changes shape is a NOT-RUN line naming the helper, never a wrong set.

function readStringArray(text, constName) {
  const re = new RegExp(`const\\s+${constName}\\s*=\\s*\\[([\\s\\S]*?)\\]`, "m");
  const m = re.exec(text);
  if (!m) return null;
  const out = [];
  const item = /"([^"]+)"|'([^']+)'/g;
  let one;
  while ((one = item.exec(m[1]))) out.push(one[1] ?? one[2]);
  return out.length ? out : null;
}

const PAGE_MODULE_FILES = [
  // tools/panel-testkit.mjs's sliceBetween re-splices these into a page whose marker was cut into one of them
  // (pageWithMovedModules). A marker that lives there is still the page's marker, so the marker check reads them.
  "public/board/question.js",
  "public/turn-question.js",
];

export function resolveFamilyHelpers(root) {
  const helpers = new Map();
  const notes = [];
  const kitPath = path.join(root, "tools", "panel-testkit.mjs");
  const kit = existsSync(kitPath) ? readFileSync(kitPath, "utf8") : null;
  if (kit) {
    const consoleFiles = readStringArray(kit, "CONSOLE_FILES");
    if (consoleFiles) helpers.set("consoleSource", { files: consoleFiles.map((f) => `public/${f}`), from: "tools/panel-testkit.mjs CONSOLE_FILES" });
    else notes.push({ name: "consoleSource", why: "tools/panel-testkit.mjs no longer declares CONSOLE_FILES as a string array" });
    const queueFiles = readStringArray(kit, "QUEUE_CARD_FILES");
    if (queueFiles) helpers.set("queueCardsSource", { files: queueFiles.map((f) => `public/${f}`), from: "tools/panel-testkit.mjs QUEUE_CARD_FILES" });
    else notes.push({ name: "queueCardsSource", why: "tools/panel-testkit.mjs no longer declares QUEUE_CARD_FILES as a string array" });
    // readRepliesModule reads the pieces the shell loads, or the one file on a tree with no pieces.
    const repliesDir = path.join(root, "public", "board", "replies");
    let pieces = [];
    try {
      pieces = readdirSync(repliesDir).filter((n) => n.endsWith(".js")).sort();
    } catch {
      pieces = [];
    }
    const replyFiles = pieces.length
      ? pieces.map((n) => `public/board/replies/${n}`)
      : existsSync(path.join(root, "public", "board", "replies.js"))
        ? ["public/board/replies.js"]
        : [];
    if (replyFiles.length) {
      helpers.set("readRepliesModule", { files: replyFiles, from: pieces.length ? "public/board/replies/*.js" : "public/board/replies.js" });
      helpers.set("readRepliesSource", { files: replyFiles, from: "test/replies-source.js -> readRepliesModule" });
    } else {
      notes.push({ name: "readRepliesModule", why: "neither public/board/replies/*.js nor public/board/replies.js is on disk" });
    }
    // consoleScriptTags is the same files as script tags, so a binding built from it reads the same text.
    if (helpers.has("consoleSource")) helpers.set("consoleScriptTags", { files: helpers.get("consoleSource").files, from: "tools/panel-testkit.mjs CONSOLE_FILES" });
  } else {
    notes.push({ name: "panel-testkit", why: "this tree carries no tools/panel-testkit.mjs" });
  }

  // test/deliver-source.js: the deliverables surface as the page loads it - two exported reads and the concatenation
  // of them. The paths are READ out of that module's own reader arrow, not restated here.
  const deliverPath = path.join(root, "test", "deliver-source.js");
  if (existsSync(deliverPath)) {
    const text = readFileSync(deliverPath, "utf8");
    const prefix = /readFileSync\(\s*new URL\(`([^`$]*)\$\{/.exec(text);
    const arrow = /const\s+read\s*=\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/.exec(text);
    if (prefix && arrow) {
      const base = prefix[1];
      for (const name of ["deliverEntry", "deliverRows"]) {
        const m = new RegExp(`export\\s+const\\s+${name}\\s*=\\s*read\\(\\s*"([^"]+)"\\s*\\)`).exec(text);
        if (m) {
          const rel = slash(path.relative(root, path.resolve(path.join(root, "test"), `${base}${m[1]}`)));
          helpers.set(name, { files: [rel], from: `test/deliver-source.js ${name}` });
        }
      }
      if (helpers.has("deliverEntry") && helpers.has("deliverRows")) {
        const both = [...helpers.get("deliverEntry").files, ...helpers.get("deliverRows").files];
        helpers.set("deliverSource", { files: both, from: "test/deliver-source.js deliverSource" });
        helpers.set("deliverBlock", { files: both, from: "test/deliver-source.js deliverBlock" });
      }
    } else {
      notes.push({ name: "deliver-source", why: "test/deliver-source.js no longer has the reader arrow and the two exports this scan reads" });
    }
  }

  // The sheets, filtered as test/style-sheets.js filters them: the page's linked order, minus chart.css and core/*.
  const indexPath = path.join(root, "public", "index.html");
  if (existsSync(indexPath)) {
    const html = readFileSync(indexPath, "utf8");
    const files = [...html.matchAll(/<link\s+rel="stylesheet"\s+href="\/([^"]+\.css)"/g)]
      .map((m) => m[1])
      .filter((href) => href !== "chart.css" && !href.startsWith("core/"))
      .map((href) => `public/${href}`);
    if (files.length) {
      helpers.set("readStyleSheets", { files, from: "public/index.html link order (test/style-sheets.js subset)" });
      helpers.set("styleSheetFiles", { files, from: "public/index.html link order (test/style-sheets.js subset)" });
    } else {
      notes.push({ name: "readStyleSheets", why: "public/index.html links no stylesheet this scan can read" });
    }
  }
  return { helpers, notes };
}

// ---------- the expression evaluator ----------
//
// One job: given a token slice, the set of repo files it reads, or null when the slice reads no file, or
// { unresolved } when it reads something this scan has no rule for. `readFileSync(...)` is the only way a test can
// read a file, so every reading shape reduces to how its ARGUMENT names a path: a URL literal, a URL template whose
// `${...}` is the reader's parameter, path.join(ROOT, ...), or a plain literal.

// The family helpers this scan knows by name. A tree that does not derive one of them (no panel-testkit, a helper
// whose file list changed shape) is a NOT-RUN the moment a test USES it - and nothing at all when no test does.
const KNOWN_HELPERS = new Set([
  "consoleSource",
  "consoleScriptTags",
  "queueCardsSource",
  "readRepliesModule",
  "readRepliesSource",
  "deliverEntry",
  "deliverRows",
  "deliverSource",
  "deliverBlock",
  "readStyleSheets",
  "styleSheetFiles",
]);

const TRANSFORM_METHODS = new Set(["replace", "replaceAll", "trim", "trimEnd", "trimStart", "toLowerCase", "normalize", "toString"]);
// The methods whose RESULT is still the file's own text (a substring, a line, a rewritten copy). A call to anything
// else on a source binding - `chip.turnoverChipHtml(...)`, `stateOf(markup(...))` - renders or computes a value from
// data, and judging it against the source is a false refusal; a property (`SEED.bundle.pipelines[0]`) is a field of a
// parsed file, not its text. Row 1516's assert.match fix exposed both shapes as findings that were never stale.
const TEXT_METHODS = new Set([...TRANSFORM_METHODS, "slice", "substring", "substr", "split", "match", "matchAll", "exec", "toUpperCase", "concat"]);

function stripTransforms(tokens) {
  let out = tokens.slice();
  for (;;) {
    if (!out.length || !isPunct(out[out.length - 1], ")")) return out;
    // walk back to the matching "(" of the final call, then check the callee is a known transform method
    let depth = 0;
    let open = -1;
    for (let i = out.length - 1; i >= 0; i -= 1) {
      if (isPunct(out[i], ")")) depth += 1;
      else if (isPunct(out[i], "(")) {
        depth -= 1;
        if (!depth) {
          open = i;
          break;
        }
      }
    }
    if (open < 1) return out;
    const callee = out[open - 1];
    const dot = out[open - 2];
    if (!isIdent(callee) || !TRANSFORM_METHODS.has(callee.value) || !isPunct(dot, ".")) return out;
    out = out.slice(0, open - 2);
  }
}

// The top-level pieces of `a + b + c`, or of a template with substitutions.
function plusParts(tokens) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type !== "punct") continue;
    if (t.value === "(" || t.value === "[" || t.value === "{") depth += 1;
    else if (t.value === ")" || t.value === "]" || t.value === "}") depth -= 1;
    else if (t.value === "+" && depth === 0) {
      parts.push(tokens.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(tokens.slice(start));
  return parts;
}

function splitTopLevel(tokens, sep) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type === "punct") {
      if (t.value === "(" || t.value === "[" || t.value === "{") depth += 1;
      else if (t.value === ")" || t.value === "]" || t.value === "}") depth -= 1;
      else if (t.value === sep && depth === 0) {
        parts.push(tokens.slice(start, i));
        start = i + 1;
      }
    }
  }
  parts.push(tokens.slice(start));
  return parts;
}

function asLiteral(tokens) {
  if (tokens.length === 1 && isString(tokens[0])) return tokens[0].value;
  if (tokens.length === 1 && tokens[0].type === "template" && tokens[0].parts.length === 1) return tokens[0].parts[0].text;
  if (tokens.length === 1 && tokens[0].type === "template" && tokens[0].parts.some((p) => p.expr)) return null;
  return null;
}

// The params and body of a `(a, b) => expr` or `a => expr` arrow, or null for anything else.
function arrowOf(tokens) {
  if (!tokens.length) return null;
  if (isIdent(tokens[0], "async")) tokens = tokens.slice(1);
  if (isPunct(tokens[0], "(")) {
    const close = matchClose(tokens, 0);
    if (close < 0 || !isPunct(tokens[close + 1], "=>")) return null;
    const params = splitTopLevel(tokens.slice(1, close), ",")
      .map((p) => (p.length === 1 && isIdent(p[0]) ? p[0].value : null))
      .filter(Boolean);
    return { params, body: tokens.slice(close + 2) };
  }
  if (isIdent(tokens[0]) && isPunct(tokens[1], "=>")) return { params: [tokens[0].value], body: tokens.slice(2) };
  return null;
}

// A reader arrow's shape, read off the ARGUMENT OF ITS READ rather than off the whole body: an arrow that builds a
// URL for `cache.begin(...)` is not a reader, and treating it as one made a fixture's http URL look like a repo path.
// The shape is where the path comes from (the module, a const directory such as ROOT, or the repo root) and the
// prefix/suffix around the parameter the call site fills in.
function readerShapeFrom(argTokens, params, env) {
  const text = stripTransforms(argTokens);
  if (!text.length) return null;
  for (let i = 0; i < text.length; i += 1) {
    if (isIdent(text[i], "URL") && isIdent(text[i - 1], "new") && isPunct(text[i + 1], "(")) {
      const close = matchClose(text, i + 1);
      if (close < 0) return null;
      const args = splitTopLevel(text.slice(i + 2, close), ",");
      const base = (args[1] || []).map((t) => t.value).join("");
      let baseDir = null;
      if (/^import\.meta\.url$/.test(base)) baseDir = env.moduleDir;
      else if (args[1] && args[1].length === 1 && isIdent(args[1][0]) && env.constDirs.has(args[1][0].value)) baseDir = env.constDirs.get(args[1][0].value);
      if (!baseDir) return null;
      const first = args[0] || [];
      if (first.length === 1 && isIdent(first[0]) && params.includes(first[0].value)) {
        return { mode: "dir", baseDir, param: first[0].value, prefix: "", suffix: "" };
      }
      if (first.length === 1 && first[0].type === "template" && first[0].parts.filter((p) => p.expr).length === 1) {
        const parts = first[0].parts;
        const at = parts.findIndex((p) => p.expr);
        const inner = tokenize(parts[at].expr).tokens || [];
        if (!(inner.length === 1 && isIdent(inner[0]) && params.includes(inner[0].value))) return null;
        return {
          mode: "dir",
          baseDir,
          param: inner[0].value,
          prefix: parts.slice(0, at).map((p) => p.text).join(""),
          suffix: parts.slice(at + 1).map((p) => p.text).join(""),
        };
      }
      return null;
    }
    if ((isIdent(text[i], "join") || isIdent(text[i], "resolve")) && isPunct(text[i + 1], "(") && (isPunct(text[i - 1], ".") || i === 0)) {
      const close = matchClose(text, i + 1);
      if (close < 0) return null;
      const args = splitTopLevel(text.slice(i + 2, close), ",");
      const base = joinBase(args, env);
      if (!base) return null;
      const rest = base.rest.length === 1 ? [base.rest[base.rest.length - 1]] : [];
      if (!rest.length) return null;
      if (rest.length === 1 && rest[0].length === 1 && isIdent(rest[0][0]) && params.includes(rest[0][0].value)) {
        return { mode: "dir", baseDir: base.dir, param: rest[0][0].value, prefix: "", suffix: "" };
      }
      if (rest.length === 1 && rest[0].length === 1 && rest[0][0].type === "template" && rest[0][0].parts.filter((p) => p.expr).length === 1) {
        const parts = rest[0][0].parts;
        const at = parts.findIndex((p) => p.expr);
        const inner = tokenize(parts[at].expr).tokens || [];
        if (!(inner.length === 1 && isIdent(inner[0]) && params.includes(inner[0].value))) return null;
        return {
          mode: "dir",
          baseDir: base.dir,
          param: inner[0].value,
          prefix: parts.slice(0, at).map((p) => p.text).join(""),
          suffix: parts.slice(at + 1).map((p) => p.text).join(""),
        };
      }
      return null;
    }
  }
  // A bare parameter: `(file) => readFileSync(file, "utf8")`. The call site's argument is the path.
  if (text.length === 1 && isIdent(text[0]) && params.includes(text[0].value)) {
    return { mode: "bare", param: text[0].value, prefix: "", suffix: "" };
  }
  return null;
}

function firstReadCall(tokens) {
  for (let i = 0; i < tokens.length; i += 1) {
    if (isIdent(tokens[i], "readFileSync") || isIdent(tokens[i], "readFile")) {
      const open = i + 1;
      if (!isPunct(tokens[open], "(")) continue;
      const close = matchClose(tokens, open);
      if (close < 0) continue;
      return { callee: tokens[i].value, args: splitTopLevel(tokens.slice(open + 1, close), ",") };
    }
  }
  return null;
}

/**
 * The files a token slice reads. Returns one of:
 *   { files: ["public/app.js", ...] }        resolved
 *   { none: true }                           it reads no file (a plain string, a number, a runtime value)
 *   { unresolved: "the shape" }              it reads a file but this scan has no rule for how it names it
 */
export function readSet(tokens, ctx) {
  const text = stripTransforms(tokens);
  if (!text.length) return { none: true };

  // A template or concatenation: the union of its parts, and the literal parts read nothing.
  if (text.length === 1 && text[0].type === "template") {
    const exprs = text[0].parts.filter((p) => p.expr);
    if (!exprs.length) return { none: true };
    const files = new Set();
    for (const part of exprs) {
      const sub = tokenize(part.expr);
      if (sub.error) return { unresolved: `a \${} expression this scan could not tokenize (${sub.error})` };
      const got = readSet(sub.tokens, ctx);
      if (got.unresolved) return got;
      if (got.runtime) return got;
      if (got.files) for (const f of got.files) files.add(f);
    }
    return files.size ? { files: [...files] } : { none: true };
  }
  if (text.some((t) => isPunct(t, "+"))) {
    const parts = plusParts(text);
    if (parts.length > 1) {
      const files = new Set();
      for (const part of parts) {
        if (part.length === 1 && isString(part[0])) continue;
        const got = readSet(part, ctx);
        if (got.unresolved) return got;
        if (got.runtime) return got;
        if (got.files) for (const f of got.files) files.add(f);
      }
      return files.size ? { files: [...files] } : { none: true };
    }
  }

  // An identifier: a binding, a helper the testkit exports, or nothing.
  if (text.length === 1 && isIdent(text[0])) {
    const name = text[0].value;
    const bound = ctx.bindings.get(name);
    if (bound && bound.files) return { files: bound.files };
    if (bound && bound.reader) return { none: true };
    const helper = ctx.helpers.get(name);
    if (helper) return { files: helper.files };
    if (KNOWN_HELPERS.has(name)) return { unresolved: `${name} is a family helper this tree does not derive` };
    return { none: true };
  }

  // A call to a helper or to a local reader: consoleSource(), read("public/app.js"), readSource("lib/x.js").
  if (isIdent(text[0]) && isPunct(text[1], "(")) {
    const close = matchClose(text, 1);
    if (close === text.length - 1) {
      const name = text[0].value;
      const args = splitTopLevel(text.slice(2, close), ",");
      const helper = ctx.helpers.get(name);
      if (helper) return { files: helper.files };
      if (KNOWN_HELPERS.has(name)) return { unresolved: `${name}() is a family helper this tree does not derive` };
      if (name === "readSource" && args.length) return resolvePathArg(args[0], ctx, { mode: "root", prefix: "", suffix: "" });
      const bound = ctx.bindings.get(name);
      if (bound && bound.reader && args.length) {
        const shape = bound.reader;
        return resolvePathArg(args[0], ctx, shape);
      }
      if (name === "readFileSync") return resolvePathArg(args[0], ctx, { mode: "none" });
      return { none: true };
    }
  }

  // [read(a), read(b)].join("\n") - the shape a test writes when a surface is two files (the Initiatives prefix is
  // routes/initiatives.js plus routes/initiatives-read.js). Without this rule the union was silently ONE file, which
  // is the most dangerous kind of wrong: every literal the other file carries reads as missing.
  if (isPunct(text[0], "[")) {
    const close = matchClose(text, 0);
    if (close > 0 && isPunct(text[close + 1], ".") && isIdent(text[close + 2]) && /^(join|map)$/.test(text[close + 2].value)) {
      const items = splitTopLevel(text.slice(1, close), ",").filter((part) => part.length);
      const files = new Set();
      for (const item of items) {
        const got = readSet(item, ctx);
        if (got.unresolved) return got;
        if (got.runtime) return got;
        if (got.files) for (const f of got.files) files.add(f);
      }
      if (files.size) return { files: [...files] };
    }
  }

  // arr.map((f) => readFileSync(new URL(f, import.meta.url))).join("\n"): the union of the array's own literals.
  const mapAt = text.findIndex((t, i) => isIdent(t, "map") && isPunct(t[i - 1], "."));
  if (mapAt > 0) {
    const base = text.slice(0, mapAt - 1);
    const arr = asStringArray(base);
    if (arr) {
      const files = new Set();
      for (const item of arr) {
        const got = resolvePathArg([{ type: "string", value: item, line: 0 }], ctx, { mode: "url", prefix: "", suffix: "" });
        if (got.unresolved) return got;
        if (got.files) for (const f of got.files) files.add(f);
      }
      if (files.size) return { files: [...files] };
    }
  }

  // readFileSync(...) anywhere in the slice (the top-level call, or one wrapped in JSON.parse for a data file).
  const read = firstReadCall(text);
  if (read) {
    if (!read.args.length) return { unresolved: `${read.callee}() with no argument` };
    return resolvePathArg(read.args[0], ctx, { mode: "none" });
  }

  // A `.slice`/indexOf derived value of a family binding: the same files, narrowed.
  return derivedFiles(tokens, ctx);
}

function asStringArray(tokens) {
  const open = tokens.findIndex((t) => isPunct(t, "["));
  if (open !== 0) return null;
  const close = matchClose(tokens, 0);
  if (close !== tokens.length - 1) return null;
  const items = splitTopLevel(tokens.slice(1, close), ",").filter((p) => p.length);
  const out = items.map((p) => asLiteral(p));
  return out.every((x) => typeof x === "string") ? out : null;
}

// Any expression that mentions a family binding is a substring (or a transform) of that family's text, so it reads
// the same files. This is what makes `const body = SRC.slice(at, end)` and `const needle = BODY.trim()` judgeable.
function derivedFiles(tokens, ctx) {
  const files = new Set();
  let sawFamily = false;
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isIdent(tokens[i])) continue;
    // A member name after `.` is a property, not a binding, and a key in an object literal is not a value.
    if (!isValuePosition(tokens, i)) continue;
    const bound = ctx.bindings.get(tokens[i].value);
    if (bound && bound.files) {
      // A VALUE COMPUTED BY the binding is not the binding's text (row 1516). `chip.turnoverChipHtml("demo")` renders
      // a row from fixture data and `SEED.bundle.pipelines[0]` is a field of a parsed file; only a bare mention, an
      // index, or a call to a method whose result is still text (slice, trim, match, split, replace) is a substring of
      // the file the binding reads. Without this, every rendered string was judged against the source that built it.
      if (isPunct(tokens[i + 1], ".") && isIdent(tokens[i + 2])) {
        const method = tokens[i + 2].value;
        if (!isPunct(tokens[i + 3], "(") || !TEXT_METHODS.has(method)) continue;
      }
      sawFamily = true;
      for (const f of bound.files) files.add(f);
      continue;
    }
    const helper = ctx.helpers.get(tokens[i].value);
    if (helper && !isPunct(tokens[i + 1], "(")) {
      sawFamily = true;
      for (const f of helper.files) files.add(f);
    }
  }
  if (sawFamily && files.size) return { files: [...files] };
  return { none: true };
}

// How one argument names a path. `shape` is the reader that consumes it: `dir` builds the path inside a known
// directory (the module's own, or a const such as ROOT), `root` joins it to the repo root, `bare` takes it as it
// comes, and `none` means the argument stands alone (a readFileSync's own argument).
function resolvePathArg(argTokens, ctx, shape) {
  const text = stripTransforms(argTokens);
  if (!text.length) return { none: true };

  // The call site's value, substituted into the reader's own template when there is one.
  const sub = (value) => {
    const built = `${(shape && shape.prefix) || ""}${value}${(shape && shape.suffix) || ""}`;
    if (shape && shape.mode === "root") return { files: [slash(path.posix.normalize(built))] };
    if (shape && shape.mode === "dir") return { files: [toRel(ctx.root, shape.baseDir, built)] };
    if (shape && shape.mode === "bare") return { files: [looksLikeRepoPath(value) ? slash(path.posix.normalize(value)) : toRel(ctx.root, ctx.moduleDir, value)] };
    return { files: [looksLikeRepoPath(value) ? slash(path.posix.normalize(value)) : toRel(ctx.root, ctx.moduleDir, value)] };
  };
  const literal = asLiteral(text);
  if (typeof literal === "string") return sub(literal);

  // A one-substitution template over a const string: `${FILE}` or `../public/${name}`.
  if (text.length === 1 && text[0].type === "template") {
    const parts = text[0].parts;
    if (parts.filter((p) => p.expr).length === 1) {
      const at = parts.findIndex((p) => p.expr);
      const inner = tokenize(parts[at].expr).tokens || [];
      const value = inner.length === 1 && isIdent(inner[0]) ? ctx.constStrings.get(inner[0].value) : null;
      if (typeof value === "string") {
        const built = `${parts.slice(0, at).map((p) => p.text).join("")}${value}${parts.slice(at + 1).map((p) => p.text).join("")}`;
        return sub(built);
      }
      return { runtime: "a template path whose substitution this test decides at run time" };
    }
  }

  // new URL(<path>, <base>)
  for (let i = 0; i < text.length; i += 1) {
    if (isIdent(text[i], "URL") && isIdent(text[i - 1], "new") && isPunct(text[i + 1], "(")) {
      const close = matchClose(text, i + 1);
      if (close < 0) return { unresolved: "a new URL(...) this scan could not close" };
      const args = splitTopLevel(text.slice(i + 2, close), ",");
      const first = args[0] || [];
      const base = (args[1] || []).map((t) => t.value).join("");
      let baseDir = null;
      if (/^import\.meta\.url$/.test(base)) baseDir = ctx.moduleDir;
      else if (args[1] && args[1].length === 1 && isIdent(args[1][0]) && ctx.constDirs.has(args[1][0].value)) baseDir = ctx.constDirs.get(args[1][0].value);
      const inner = asLiteral(first);
      if (typeof inner === "string" && baseDir) return { files: [toRel(ctx.root, baseDir, inner)] };
      const tpl = first.length === 1 ? first[0] : null;
      if (tpl && tpl.type === "template" && tpl.parts.filter((p) => p.expr).length === 1 && baseDir) {
        const at = tpl.parts.findIndex((p) => p.expr);
        const exprTokens = tokenize(tpl.parts[at].expr).tokens || [];
        const value = exprTokens.length === 1 && isIdent(exprTokens[0]) ? ctx.constStrings.get(exprTokens[0].value) : null;
        if (typeof value === "string") {
          const built = `${tpl.parts.slice(0, at).map((p) => p.text).join("")}${value}${tpl.parts.slice(at + 1).map((p) => p.text).join("")}`;
          return { files: [toRel(ctx.root, baseDir, built)] };
        }
        return runtimeOrOpaque(first, ctx, `a URL template whose \${${tpl.parts[at].expr}} this scan cannot resolve to one path`);
      }
      return runtimeOrOpaque(first, ctx, "a new URL(...) whose first argument this scan cannot resolve");
    }
  }

  // path.join(<root>, ...) or a bare join(ROOT, ...) from `import { join } from "node:path"`.
  for (let i = 0; i < text.length; i += 1) {
    if ((isIdent(text[i], "join") || isIdent(text[i], "resolve")) && isPunct(text[i + 1], "(") && (isPunct(text[i - 1], ".") || i === 0)) {
      const close = matchClose(text, i + 1);
      if (close < 0) return { unresolved: `a path.${text[i].value}(...) this scan could not close` };
      const args = splitTopLevel(text.slice(i + 2, close), ",");
      const base = joinBase(args, ctx);
      if (!base) return { runtime: `a path.${text[i].value}(...) inside a directory this test makes at run time` };
      const pieces = [];
      for (const arg of base.rest) {
        const lit = asLiteral(arg);
        if (typeof lit === "string") {
          pieces.push(lit);
          continue;
        }
        if (arg.length === 1 && isIdent(arg[0]) && typeof ctx.constStrings.get(arg[0].value) === "string") {
          pieces.push(ctx.constStrings.get(arg[0].value));
          continue;
        }
        return runtimeOrOpaque(arg, ctx, "a path.join(...) with a part this scan cannot resolve");
      }
      return { files: [toRel(ctx.root, base.dir, pieces.join("/"))] };
    }
  }

  return runtimeOrOpaque(text, ctx, "a path expression this scan has no rule for");
}

// TWO ANSWERS, KEPT APART. A path built from runtime state - a fixture directory, a state file, a tmp path - is not a
// source pin: the test reads DATA that does not exist until it runs, and judging it would refuse every fixture in the
// suite. A path that names a repo file by an expression this scan has no rule for is a NOT-RUN: it is a pinned source
// nobody looked at, and reporting it as clean is the failure this tool exists for. A member access (`panel.dir`) or a
// call (`profileFile(id)`) as the path's root is the runtime half.
function runtimeOrOpaque(tokens, ctx, why) {
  const text = stripTransforms(tokens);
  for (let i = 1; i < text.length; i += 1) {
    if (!isPunct(text[i], ".") || !isIdent(text[i + 1])) continue;
    if (!isIdent(text[i - 1]) && !isPunct(text[i - 1], "]") && !isPunct(text[i - 1], ")")) continue;
    const rootName = text[i - 1].value;
    if (/^(ROOT|root|PANEL_ROOT|import|path|ctx|context)$/.test(rootName)) continue;
    if (isIdent(text[i + 1], "meta")) continue;
    return { runtime: `a path through ${rootName}.${text[i + 1].value}` };
  }
  // A path under a directory the test DERIVES from a value it made: `path.join(path.dirname(file), aside[0])`, where
  // `file` is a fixture path the test wrote (test/deliverables.test.js's corrupt-file case). The head is not a repo
  // const, so nothing in this expression is a source pin - it is the same answer `panel.dir` gets above.
  for (let i = 0; i < text.length; i += 1) {
    if (!isIdent(text[i], "dirname") || !isPunct(text[i + 1], "(")) continue;
    const close = matchClose(text, i + 1);
    if (close < 0) continue;
    const inner = text.slice(i + 2, close);
    if (inner.length === 1 && isIdent(inner[0]) && !/^(ROOT|PANEL_ROOT|root)$/.test(inner[0].value)) {
      return { runtime: `a path under a directory the test derives from ${inner[0].value}` };
    }
  }
  const first = text[0];
  if (isIdent(first) && isPunct(text[1], "(") && !/^(join|String|Number)$/.test(first.value)) return { runtime: `a path from ${first.value}()` };
  if (isIdent(first) && isIdent(text[1])) return { runtime: `a path from ${first.value} ${text[1].value}` };
  if (typeof ctx.constStrings.get(first && first.value) === "string") {
    const value = ctx.constStrings.get(first.value);
    if (looksLikeRepoPath(value)) return { files: [slash(path.posix.normalize(value))] };
    return { runtime: `a path from ${first.value}, which is not a repo path` };
  }
  // A const that was itself built from path pieces (`const TOOL = path.join(ROOT, "tools", "x.mjs")`) is a source
  // path, and the pre-pass resolved it; anything else standing alone is a value the test makes at run time.
  if (ctx.constPaths && ctx.constPaths.has(first && first.value)) return { files: ctx.constPaths.get(first.value) };
  if (text.length === 1 && isIdent(first)) return { runtime: `a path from ${first.value}, a value this test makes at run time` };
  return { unresolved: why };
}

// What directory a `path.join(...)`'s parts hang from: the repo root when the head is ROOT/PANEL_ROOT or there is no
// head at all (a test's cwd is the repo root), and a const the file declared itself when the head is one of those -
// which is how a testkit-free test writes `const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")`.
// A head that is neither (a fixture directory, a tmp path) is null: the path is made at run time.
function joinBase(args, env) {
  const first = args[0] || [];
  if (first.length === 1 && isIdent(first[0])) {
    const name = first[0].value;
    if (/^(ROOT|PANEL_ROOT)$/.test(name)) return { dir: env.root, rest: args.slice(1) };
    if (env.constDirs && env.constDirs.has(name)) return { dir: env.constDirs.get(name), rest: args.slice(1) };
    return null;
  }
  return { dir: env.root, rest: args };
}

function looksLikeRepoPath(p) {
  return /^(public|lib|tools|test|routes|data|docs|harness|public\/.*)\//.test(p) || /^[A-Za-z0-9_.-]+\.(js|mjs|cjs|json|css|html|md)$/.test(p);
}

function toRel(root, moduleDir, rel) {
  return slash(path.posix.normalize(slash(path.relative(root, path.resolve(moduleDir, rel)))));
}

// ---------- one test file ----------

const DECL = new Set(["const", "let", "var"]);
const sameFileSet = (a, b) => a.length === b.length && a.every((f) => b.includes(f));

// THE METHODS WHOSE RESULT IS STILL THE FILE'S OWN TEXT (shape six). `src.slice(a, b).includes("text")` is a pin on
// a REGION of a source: the literal must be inside the region the test cut out. Until this rule the scan collected a
// pin only when its receiver was a plain identifier, so every one of these was collected by neither the finding loop
// nor the sentence that names a subject it could not bind: it could not go red, and it could not be reported NOT-RUN.
// The receiver is resolved as the expression the slice was taken from, through the same readSet a binding's
// right-hand side and an assert.match expression go through, never from the test file's own name.
const SLICE_METHODS = new Set(["slice", "substring", "substr"]);

// The receiver of `tokens[methodAt](...)`: `name` is the binding the expression is rooted in, `at` is where the
// receiver begins, and `expr` is the whole sliced expression when the method is called on a slice of that name. A
// property chain (`foo.bar.includes`) is not a binding this scan tracks, so it is still not collected.
function receiverOf(tokens, methodAt) {
  const end = methodAt - 2;
  if (end < 0) return null;
  if (isIdent(tokens[end])) {
    if (isPunct(tokens[end - 1], ".") || isPunct(tokens[end - 1], "?.")) return null;
    return { name: tokens[end].value, at: end, expr: null };
  }
  if (!isPunct(tokens[end], ")")) return null;
  const open = matchOpen(tokens, end);
  if (open < 2) return null;
  const callee = tokens[open - 1];
  if (!isIdent(callee) || !SLICE_METHODS.has(callee.value) || !isPunct(tokens[open - 2], ".")) return null;
  const base = tokens[open - 3];
  if (!isIdent(base) || isPunct(tokens[open - 4], ".") || isPunct(tokens[open - 4], "?.")) return null;
  return { name: base.value, at: open - 3, expr: tokens.slice(open - 3, methodAt - 1), slice: callee.value };
}

// The literals an assertion requires, with the pin's polarity. Absence is not this class.
function assertionNeedles(tokens) {
  const needles = [];
  const absences = [];
  const skippedRegex = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const method = tokens[i];
    if (!isIdent(method)) continue;
    if (!isPunct(tokens[i - 1], ".") && !isPunct(tokens[i - 1], "?.")) continue;
    const open = i + 1;
    if (!isPunct(tokens[open], "(")) continue;
    const recv = receiverOf(tokens, i);
    if (!recv) continue;
    const close = matchClose(tokens, open);
    if (close < 0) continue;
    const args = splitTopLevel(tokens.slice(open + 1, close), ",");
    const after = tokens.slice(close + 1, close + 4);
    const before = tokens[recv.at - 1];
    const line = tokens[recv.at].line;
    const sliced = Boolean(recv.expr);

    if (method.value === "includes" || method.value === "startsWith" || method.value === "endsWith") {
      const lit = asLiteral(args[0] || []);
      if (typeof lit !== "string" || !lit) continue;
      const negated =
        isPunct(before, "!") ||
        (/^(===|==|!==|!=)$/.test((after[0] && after[0].value) || "") && /^(false|0)$/.test((after[1] && after[1].value) || "")) ||
        (isPunct(after[0], ",") && /^(false)$/.test((after[1] && after[1].value) || ""));
      const how = sliced
        ? `${recv.name}.${recv.slice}(...).${method.value}(${JSON.stringify(lit).slice(0, 50)})`
        : `${method.value}(${JSON.stringify(lit).slice(0, 60)})`;
      const entry = { name: recv.name, literal: lit, line, how, expr: recv.expr, slice: sliced };
      (negated ? absences : needles).push(entry);
      i = close;
      continue;
    }
    // A position or a count measured against a slice is a different claim from a presence pin, and this scan does
    // not guess at it: it is left uncollected rather than judged against the whole file.
    if (sliced) {
      i = close;
      continue;
    }
    if (method.value === "indexOf" || method.value === "lastIndexOf") {
      const lit = asLiteral(args[0] || []);
      if (typeof lit !== "string" || !lit) continue;
      const cmp = tokens.slice(close + 1, close + 3);
      const operator = cmp[0] && cmp[0].type === "punct" && /^(===|!==|==|!=|>=|<=|>|<)$/.test(cmp[0].value);
      // assert.equal(x.indexOf(y), -1) is the same absence pin as x.indexOf(y) === -1, and it is the spelling four
      // tests in this suite use. The value is the argument after the comma; a negative literal is two tokens.
      const inEqual = isPunct(cmp[0], ",");
      if (!operator && !inEqual) {
        // A position with no comparison is a marker for a slice (the region rules judge those), not an assertion.
        i = close;
        continue;
      }
      const cmpOp = operator ? cmp[0].value : "==";
      const rest = operator ? tokens.slice(close + 2, close + 4) : tokens.slice(close + 2, close + 5);
      const cmpVal = rest[0] && rest[0].type === "punct" && rest[0].value === "-" ? `-${rest[1] ? rest[1].value : ""}` : (rest[0] ? rest[0].value : "");
      const entry = { name: recv.name, literal: lit, line, how: `${method.value}(${JSON.stringify(lit).slice(0, 60)}) ${cmpOp} ${cmpVal}`.trim() };
      // A position compared to a bound is a REQUIREMENT when it says "is at or after 0"; compared to -1 or below 0 it
      // is the absence pin. An indexOf with no comparison is a marker for a slice, handled by the region rules.
      if (/^(>==|>=)$/.test(cmpOp) && cmpVal === "0") needles.push(entry);
      else if (cmpOp === ">" && cmpVal === "-1") needles.push(entry);
      else if (/^(===|==|!==|!=)$/.test(cmpOp) && cmpVal === "-1") {
        if (cmpOp.startsWith("!")) needles.push(entry);
        else absences.push(entry);
      } else if (/^(<)$/.test(cmpOp) && (cmpVal === "0" || cmpVal === "1")) absences.push(entry);
      else if (cmpOp) needles.push(entry);
      i = close;
      continue;
    }
    if (method.value === "match") {
      // assert.match(SRC, /pattern/) - only a pattern that is plain text can be read as a required substring.
      // THE SUBJECT IS THE FIRST ARGUMENT for node:assert and the RECEIVER for a string's own method. Reading the
      // receiver for both named every assert.match pin `assert`, which is no binding, so the pin was skipped in
      // silence - and a real member of this class is red on main behind exactly that: test/skills-search-chord
      // asserts a page assignment that a later cut moved to public/settings-display.js (row 1516's steer).
      const assertReceiver = recv.name === "assert";
      const subject = assertReceiver && args[0] && args[0].length === 1 && isIdent(args[0][0]) ? args[0][0].value : recv.name;
      // AN EXPRESSION SUBJECT IS NOT A NAME (row 1523). `assert.match(SRC.slice(a, b), /x/)` names no binding - its
      // subject is a value DERIVED from one - so the pin carries the argument and the pin loop resolves it through
      // readSet, which knows the derived shapes. Without this the subject read as the receiver `assert`, which answers
      // to nothing, and the pin left the scan with no trace. A receiver that is not `assert` is still its own subject.
      const expr = assertReceiver && args[0] && args[0].length && !(args[0].length === 1 && isIdent(args[0][0])) ? args[0] : null;
      const lit = asLiteral(args[1] || []);
      if (typeof lit === "string" && lit) {
        needles.push({ name: subject, literal: lit, line, expr, how: `match(${JSON.stringify(lit).slice(0, 60)})` });
      } else {
        const re = (args[1] || []).find((x) => x.type === "regex");
        const plain = re ? regexToLiteral(re.value) : null;
        if (plain) needles.push({ name: subject, literal: plain, line, expr, how: `match(/${re.value.slice(0, 40)}/) as text` });
        else if (re) skippedRegex.push({ line, name: subject, pattern: re.value.slice(0, 60) });
      }
      i = close;
      continue;
    }
    if (method.value === "doesNotMatch") {
      absences.push({ name: recv.name, literal: "", line, how: "doesNotMatch" });
      i = close;
      continue;
    }
    if (method.value === "split") {
      // SRC.split("x").length - 1 >= 2 / assert.equal(SRC.split("x").length - 1, 2): a count is a requirement only
      // when it asks for at least one occurrence.
      const lit = asLiteral(args[0] || []);
      if (typeof lit !== "string" || !lit) continue;
      const tail = tokens.slice(close + 1, close + 10).map((x) => x.value).join(" ");
      if (/length\s*-\s*1\s*(>=|>)\s*[1-9]/.test(tail) || /length\s*-\s*1\s*,\s*[1-9]/.test(tail)) {
        needles.push({ name: recv.name, literal: lit, line, how: `split(${JSON.stringify(lit).slice(0, 40)}).length` });
      }
      continue;
    }
  }
  return { needles, absences, skippedRegex };
}

// A regex the scan can read as plain required text: literal characters, escaped punctuation, optional anchors. Any
// alternation, quantifier, character class, or shorthand class makes it unreadable here and it is counted, not guessed.
function regexToLiteral(pattern) {
  if (/[|*+?[\]{}]/.test(pattern.replace(/\\[|*+?[\]{}]/g, ""))) return null;
  if (/\\[dDwWsSbB]/.test(pattern)) return null;
  let body = pattern.replace(/^\^/, "").replace(/\$$/, "");
  let out = "";
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === "\\") {
      const next = body[i + 1];
      if (next === undefined) return null;
      if (/[.*+?^${}()|[\]\\/]/.test(next)) {
        out += next;
        i += 1;
        continue;
      }
      return null;
    }
    out += body[i];
  }
  return out || null;
}

export function analyzeTestFile({ relPath, text, ctx }) {
  const tokens = tokenize(text);
  if (tokens.error) return { error: tokens.error };
  const list = tokens.tokens;
  const findings = [];
  const unresolved = [];
  const runtime = [];
  const constStrings = new Map();
  const constDirs = new Map();

  // Module-level constants the rules below read: a string literal (a path written once and used in a template), and a
  // directory - `const ROOT = new URL("../", import.meta.url)` or `path.dirname(fileURLToPath(import.meta.url))` -
  // because a test-local reader may build its path from one of those rather than from import.meta.url.
  for (let i = 0; i < list.length; i += 1) {
    if (isIdent(list[i]) && DECL.has(list[i].value) && isIdent(list[i + 1]) && isPunct(list[i + 2], "=")) {
      const rhs = statementSlice(list, i + 3);
      const name = list[i + 1].value;
      const lit = asLiteral(rhs);
      if (typeof lit === "string") constStrings.set(name, lit);
      const values = rhs.map((t) => t.value);
      const text = values.join(" ");
      if (/^new URL \( .+ , import \. meta \. url \)$/.test(text)) {
        const inner = asLiteral(rhs.slice(3, 3 + (rhs.slice(3).findIndex((t) => isPunct(t, ",")) || 0)));
        if (typeof inner === "string") constDirs.set(name, path.resolve(ctx.moduleDir, inner));
      } else if (/fileURLToPath \( import \. meta \. url \)/.test(text)) {
        const dots = rhs.filter((t) => t.type === "string").map((t) => t.value);
        const rel = dots.find((d) => /^(\.\.?\/?)+$/.test(d) || d.startsWith(".."));
        if (rel) constDirs.set(name, path.resolve(ctx.moduleDir, rel));
        else if (/dirname/.test(text) && !dots.length) constDirs.set(name, ctx.moduleDir);
      }
    }
  }
  const constPaths = new Map();
  for (let i = 0; i < list.length; i += 1) {
    if (!isIdent(list[i]) || !DECL.has(list[i].value) || !isIdent(list[i + 1]) || !isPunct(list[i + 2], "=")) continue;
    const name = list[i + 1].value;
    if (constStrings.has(name) || constDirs.has(name)) continue;
    const rhs = statementSlice(list, i + 3);
    if (!rhs.length) continue;
    const got = resolvePathArg(rhs, { ...ctx, constStrings, constDirs }, { mode: "none" });
    if (got.files && got.files.length === 1) constPaths.set(name, got.files);
  }
  const fileCtx = { ...ctx, constStrings, constDirs, constPaths, moduleDir: ctx.moduleDir };

  // Bindings: declarations whose right-hand side reads files, and reader arrows whose call sites do.
  const bindings = new Map();
  const decls = [];
  for (let i = 0; i < list.length; i += 1) {
    const isExportDecl = isIdent(list[i], "export") && isIdent(list[i + 1]) && DECL.has(list[i + 1].value);
    const at = isExportDecl ? i + 1 : i;
    if (!isIdent(list[at]) || !DECL.has(list[at].value)) continue;
    if (!isIdent(list[at + 1]) || !isPunct(list[at + 2], "=")) continue;
    const name = list[at + 1].value;
    const rhs = statementSlice(list, at + 3);
    // A declaration that AWAITS a reader reads the file all the same: `const html = await read("index.html")` is the
    // spelling four real tests use, and without this the name was a declaration that reads no repo file, so a pin on
    // a slice of it was never judged (row 1531's acceptance set: test/turn-question-module.test.js).
    const readRhs = isIdent(rhs[0], "await") ? rhs.slice(1) : rhs;
    decls.push({ name, rhs, line: list[at + 1].line, at });
    const arrow = arrowOf(readRhs);
    let shape = null;
    if (arrow) {
      const read = firstReadCall(arrow.body);
      if (read && read.args.length) shape = readerShapeFrom(read.args[0], arrow.params, fileCtx);
    }
    const reads = shape || !readRhs.length ? { none: true } : readSet(readRhs, { ...fileCtx, bindings });
    const prev = bindings.get(name);
    // A name declared twice is not one source, so it is dropped - unless EVERY declaration resolves to the same
    // non-empty file set. Two `await read("index.html")` in two tests name the same file, and judging either is
    // right; a name reused for rendered output resolves to no file or a different one and stays an allowance.
    if (shape) {
      if (prev) bindings.set(name, { ambiguous: true });
      else bindings.set(name, { reader: shape, files: null, line: list[at + 1].line });
    } else if (prev) {
      const agrees = !prev.ambiguous && prev.files && prev.files.length && reads.files && reads.files.length && sameFileSet(prev.files, reads.files);
      if (!agrees) bindings.set(name, { ambiguous: true });
    } else if (reads.files) bindings.set(name, { files: reads.files, line: list[at + 1].line });
    else if (reads.unresolved) {
      bindings.set(name, { unresolved: reads.unresolved, line: list[at + 1].line });
      unresolved.push({ name, line: list[at + 1].line, why: reads.unresolved, rhs: rhs.map((t) => t.value).join(" ").slice(0, 120) });
    } else if (reads.runtime) {
      bindings.set(name, { runtime: reads.runtime, line: list[at + 1].line });
      runtime.push({ name, line: list[at + 1].line, why: reads.runtime });
    } else bindings.set(name, { none: true, line: list[at + 1].line });
  }

  // A second pass: reader arrows' CALL SITES decide the files, and a derived declaration inherits its family's.
  const family = new Map();
  for (;;) {
    let grew = false;
    for (const decl of decls) {
      const bound = bindings.get(decl.name);
      if (!bound || bound.ambiguous) continue;
      if (bound.files && !family.has(decl.name)) {
        family.set(decl.name, bound.files);
        grew = true;
        continue;
      }
      if (bound.reader) {
        const sites = [];
        for (let i = 0; i < list.length; i += 1) {
          if (!isIdent(list[i], decl.name) || isPunct(list[i - 1], ".") || !isPunct(list[i + 1], "(")) continue;
          const close = matchClose(list, i + 1);
          if (close < 0) continue;
          const args = splitTopLevel(list.slice(i + 2, close), ",");
          if (!args.length) continue;
          const got = resolvePathArg(args[0], fileCtx, bound.reader);
          if (got.files) for (const f of got.files) sites.push(f);
          else if (got.runtime) runtime.push({ name: decl.name, line: list[i].line, why: got.runtime });
          else if (got.unresolved) unresolved.push({ name: decl.name, line: list[i].line, why: got.unresolved, rhs: `call site ${args[0].map((t) => t.value).join(" ").slice(0, 120)}` });
        }
        if (sites.length) {
          const set = [...new Set(sites)];
          bound.files = set;
          if (!family.has(decl.name)) {
            family.set(decl.name, set);
            grew = true;
          }
        }
        continue;
      }
      if (family.has(decl.name)) continue;
      const named = familyNamesIn(decl.rhs, family);
      if (named.length) {
        const set = new Set();
        for (const n of named) for (const f of family.get(n)) set.add(f);
        const files = [...set];
        family.set(decl.name, files);
        bindings.set(decl.name, { ...bound, files });
        grew = true;
      }
    }
    if (!grew) break;
  }

  // Assignments to a family name that are not declarations shadow it.
  for (let i = 0; i < list.length; i += 1) {
    if (!isIdent(list[i]) || !family.has(list[i].value)) continue;
    if (!isPunct(list[i + 1], "=")) continue;
    if (isIdent(list[i - 1]) && DECL.has(list[i - 1].value)) continue;
    family.delete(list[i].value);
    bindings.set(list[i].value, { ambiguous: true });
  }

  // A LOOP VARIABLE IS A DECLARATION TOO (row 1516). `for (const button of buttons)` rebinds a name the file also binds
  // to a source, and the loop body's `assert.match(button, /aria-label="/)` is about rendered markup, not about the
  // sheet the other `button` was matched out of. The scan has no scope model, so the name is dropped - the answer a
  // duplicate declaration already gets - rather than judged against a file the loop never reads.
  for (let i = 0; i < list.length; i += 1) {
    if (!isIdent(list[i], "for") || !isPunct(list[i + 1], "(")) continue;
    if (!isIdent(list[i + 2]) || !DECL.has(list[i + 2].value) || !isIdent(list[i + 3])) continue;
    if (!isIdent(list[i + 4], "of") && !isIdent(list[i + 4], "in")) continue;
    const name = list[i + 3].value;
    if (!family.has(name) && !bindings.has(name)) continue;
    family.delete(name);
    bindings.set(name, { ambiguous: true });
  }

  const ctxFinal = { ...fileCtx, bindings, family, relPath };
  const { needles, absences, skippedRegex } = assertionNeedles(list);
  // THE SUBJECT THAT NAMES NOTHING (row 1523). Every pin has a subject: the value its literal must be in. Until this
  // rule a subject the scan could not bind to a file was DROPPED in silence - no finding, no NOT-RUN line, no trace -
  // and that is how a stale pin survived behind a PASS. A subject with no binding is NOT-RUN now, unless one of the
  // allowances below names why it answers to nothing BY DESIGN. Every class is counted on every run, so a new silent
  // drop is impossible even when its own class is empty: the total prints always.
  const allowances = [];
  const unbound = [];
  const paramNames = parameterNames(list);
  const destructured = destructuredNames(list);
  const imported = importedNames(list);
  const loopNames = loopVariableNames(list);
  const subjectAllowance = (name) => {
    const bound = bindings.get(name);
    if (bound) {
      if (bound.reader) return { kind: "a reader arrow this file never calls", why: `${name} is a reader arrow, and no call site of it names a file` };
      if (bound.ambiguous) return { kind: "a name declared twice or rebound", why: `${name} is declared twice, assigned again, or bound by a for-of in this file` };
      if (bound.unresolved) return { kind: "a binding already reported NOT-RUN", why: `${name} is already named NOT-RUN by its declaration` };
      if (bound.runtime) return { kind: "a declaration that reads a run-time path", why: `${name} holds a value the test makes at run time` };
      if (bound.none) return { kind: "a declaration that reads no repo file", why: `${name} is a declaration whose right-hand side reads no file` };
    }
    if (loopNames.has(name)) return { kind: "a loop variable", why: `${name} is bound by a for-of or for-in in this file` };
    if (paramNames.has(name)) return { kind: "a function parameter", why: `${name} is a parameter of a function or arrow in this file` };
    if (destructured.has(name)) return { kind: "a name this file destructures", why: `${name} comes out of a destructuring pattern this scan does not track` };
    if (imported.has(name)) return { kind: "a name this file imports", why: `${name} is imported from another module, so the file behind it is not this tree's scan` };
    return null;
  };
  const allow = (needle, at, verdict) => {
    allowances.push({ test: relPath, line: at, name: needle.name, literal: needle.literal, kind: verdict.kind, why: verdict.why });
  };

  // A checked-out file is CRLF on Windows, and a pin that slices by a "\n" marker normalizes what it reads
  // (`.replace(/\r\n/g, "\n")`, which every one of these tests does). Both forms are searched, so the gate judges
  // the text the test sees and never a line ending this host happens to use.
  const lfCache = new Map();
  const textForms = (rel) => {
    if (!lfCache.has(rel)) {
      const raw = ctxFinal.readText(rel);
      lfCache.set(rel, raw.includes("\r\n") ? [raw, raw.replace(/\r\n/g, "\n")] : [raw]);
    }
    return lfCache.get(rel);
  };
  const present = (literal, files) => files.some((f) => textForms(f).some((t) => t.includes(literal)));
  const presentAnywhere = (literal) => (file) => textForms(file).some((t) => t.includes(literal));
  const gone = new Set();
  for (const [, files] of family) {
    for (const f of files) {
      if (gone.has(f)) continue;
      if (ctxFinal.exists && !ctxFinal.exists(f) && !isSourcePath(f)) continue;
      if (ctxFinal.exists && !ctxFinal.exists(f)) {
        gone.add(f);
        findings.push({
          kind: "missing-file",
          test: relPath,
          line: 0,
          name: f,
          literal: f,
          how: `the binding reads ${f}, which this tree does not carry`,
          files: [f],
          moved: null,
        });
      }
    }
  }

  for (const needle of needles) {
    // An expression subject is resolved through the same evaluator a binding's right-hand side goes through, so a
    // value DERIVED from a source (`SRC.slice(a, b)`, `[read(a), read(b)].join()`) is judged against that source
    // rather than dropped: the subject names no binding, but it still names files.
    let files = family.get(needle.name);
    let name = needle.name;
    if ((!files || !files.length) && needle.expr) {
      const subjectText = needle.expr.map((t) => t.value).join(" ");
      const got = readSet(needle.expr, ctxFinal);
      if (got.files && got.files.length) {
        files = got.files;
        name = subjectText;
      } else if (got.unresolved) {
        unbound.push({ name, subject: subjectText, line: needle.line, literal: needle.literal, how: needle.how, why: got.unresolved });
        continue;
      } else if (needle.slice && !got.runtime) {
        // A SLICE PIN'S SUBJECT NAMES NOTHING (shape six). A name that answers to no binding is NOT-RUN, never a
        // silent skip; a name that answers to one of the allowance classes is that named allowance, so the count
        // line keeps saying how many pins this scan did not judge and why.
        const verdict = subjectAllowance(needle.name);
        if (verdict) {
          allow(needle, needle.line, verdict);
          continue;
        }
        unbound.push({
          name: needle.name,
          subject: subjectText,
          line: needle.line,
          literal: needle.literal,
          how: needle.how,
          why: `${needle.name} names no binding in this test file: the slice was taken from a name no declaration, reader arrow, family helper or parameter answers to`,
        });
        continue;
      } else {
        allow(needle, needle.line, {
          kind: got.runtime ? "an expression subject that reads a run-time path" : "an expression subject that reads no repo file",
          why: got.runtime || `${subjectText} names no source binding and reads no file`,
        });
        continue;
      }
    }
    if (!files || !files.length) {
      const verdict = subjectAllowance(name);
      if (verdict) {
        allow(needle, needle.line, verdict);
        continue;
      }
      unbound.push({
        name,
        subject: name,
        line: needle.line,
        literal: needle.literal,
        how: needle.how,
        why: `${name} names no binding in this test file: no declaration, reader arrow, family helper or parameter answers to that name`,
      });
      continue;
    }
    if (files.some((f) => gone.has(f))) continue;
    if (present(needle.literal, files)) continue;
    findings.push({
      kind: "literal",
      test: relPath,
      line: needle.line,
      name,
      literal: needle.literal,
      how: needle.how,
      files,
      moved: locate(needle.literal, ctxFinal),
    });
  }

  // REGION MARKERS (shape three) and the end of a slice (shape four).
  const indexMarkers = new Map();
  for (let i = 0; i < list.length; i += 1) {
    if (isIdent(list[i]) && DECL.has(list[i].value) && isIdent(list[i + 1]) && isPunct(list[i + 2], "=")) {
      const name = list[i + 1].value;
      const rhs = statementSlice(list, i + 3);
      // const END = SRC.indexOf("marker"[, START])
      if (rhs.length >= 4 && isIdent(rhs[0]) && isPunct(rhs[1], ".") && (isIdent(rhs[2], "indexOf") || isIdent(rhs[2], "lastIndexOf")) && isPunct(rhs[3], "(")) {
        const close = matchClose(rhs, 3);
        const args = close > 3 ? splitTopLevel(rhs.slice(4, close), ",") : [];
        const lit = asLiteral(args[0] || []);
        if (typeof lit === "string" && lit) indexMarkers.set(name, { base: rhs[0].value, literal: lit, line: list[i + 1].line, at: i });
      }
    }
  }
  for (const [name, marker] of indexMarkers) {
    const files = family.get(marker.base);
    if (!files || !files.length) continue;
    if (present(marker.literal, files) || presentInPageModules(marker.literal, files, ctxFinal)) continue;
    if (markerIsAbsenceOnly(list, name)) {
      absences.push({ name, literal: marker.literal, line: marker.line, how: "a marker its region only asserts absent" });
      continue;
    }
    // Only a marker that feeds a slice is a stale pin. A bare position assertion fails loudly on its own.
    const feedsSlice = feedsSliceEnd(list, name, marker.base) || feedsSliceStart(list, name, marker.base);
    findings.push({
      kind: "marker",
      test: relPath,
      line: marker.line,
      name,
      literal: marker.literal,
      how: `${marker.base}.indexOf(...) feeds a slice${feedsSlice ? "" : " (no slice found)"}`,
      files,
      moved: locate(marker.literal, ctxFinal),
    });
  }

  // sliceBetween / sliceRegion: both markers must be in the text the helper will slice.
  for (let i = 0; i < list.length; i += 1) {
    if (!isIdent(list[i]) || !isPunct(list[i + 1], "(")) continue;
    const name = list[i].value;
    const helper = /^(sliceBetween|sliceRegion|sliceRegions)$/.test(name);
    if (!helper) continue;
    if (isPunct(list[i - 1], ".") || isPunct(list[i - 1], "function")) continue;
    const close = matchClose(list, i + 1);
    if (close < 0) continue;
    const args = splitTopLevel(list.slice(i + 2, close), ",");
    if (args.length < 2) continue;
    const baseName = args[0].length === 1 && isIdent(args[0][0]) ? args[0][0].value : null;
    const files = baseName ? family.get(baseName) : null;
    if (!files || !files.length) continue;
    const markers = [];
    if (name === "sliceBetween") {
      for (const arg of args.slice(1, 3)) {
        const lit = asLiteral(arg);
        if (typeof lit === "string" && lit) markers.push(lit);
      }
    } else {
      const lit = asLiteral(args[1] || []);
      const endName = asLiteral(args[2] || []);
      if (typeof lit === "string" && lit) markers.push(`// ---- ${lit}`);
      if (typeof endName === "string" && endName) markers.push(`// ---- end ${endName}`);
    }
    for (const marker of markers) {
      if (present(marker, files) || presentInPageModules(marker, files, ctxFinal)) continue;
      findings.push({
        kind: "marker",
        test: relPath,
        line: list[i].line,
        name: baseName,
        literal: marker,
        how: `${name}(...) marker`,
        files,
        moved: locate(marker, ctxFinal),
      });
    }
  }

  // The end of a slice that resolves to -1: an explicit -1 end, or an end that came from a marker that is gone.
  for (let i = 0; i < list.length; i += 1) {
    if (!isIdent(list[i], "slice") || !isPunct(list[i + 1], "(") || !isPunct(list[i - 1], ".")) continue;
    const close = matchClose(list, i + 1);
    if (close < 0) continue;
    const args = splitTopLevel(list.slice(i + 2, close), ",");
    if (args.length !== 2) continue;
    const endTokens = args[1];
    const endIsMinusOne = endTokens.length === 2 && isPunct(endTokens[0], "-") && endTokens[1].type === "number" && endTokens[1].value === "1";
    const baseName = isIdent(list[i - 2]) ? list[i - 2].value : null;
    const files = baseName ? family.get(baseName) : null;
    if (!files || !files.length) continue;
    const startText = args[0].map((t) => t.value).join(" ");
    if (endIsMinusOne && !/^0$/.test(startText)) {
      findings.push({
        kind: "end-minus-one",
        test: relPath,
        line: list[i].line,
        name: baseName,
        literal: `${baseName}.slice(${startText}, -1)`,
        how: "the slice ends at -1, which is the rest of the file minus its last character",
        files,
        moved: null,
      });
      continue;
    }
    // An end that is an identifier holding this same base's indexOf: -1 when the marker is gone. Already reported as
    // a marker finding above; this names the consequence when the marker check could not see the base.
    if (args[1].length === 1 && isIdent(args[1][0]) && indexMarkers.has(args[1][0].value)) {
      const marker = indexMarkers.get(args[1][0].value);
      if (marker.base !== baseName) continue;
      if (present(marker.literal, files) || presentInPageModules(marker.literal, files, ctxFinal)) continue;
      // reported once, by the marker loop
    }
  }

  return { findings, absences: absences.length, subjects: needles.length + absences.length, skippedRegex, unresolved, runtime, unbound, allowances, bindings: family.size, constStrings, familyNames: [...family.keys()] };
}

// A name is a VALUE here unless it is an object literal's key (`{ order: 2 }`) - row 1507's third false-positive
// shape, where a variable reused for rendered output shadowed the page source. The key test is the one that stops a
// rendered row from inheriting the files of a binding whose name it happens to reuse.
function isValuePosition(tokens, i) {
  if (isPunct(tokens[i - 1], ".") || isPunct(tokens[i - 1], "?.")) return false;
  if (isPunct(tokens[i + 1], ":") && (isPunct(tokens[i - 1], "{") || isPunct(tokens[i - 1], ","))) return false;
  return true;
}

function familyNamesIn(tokens, family) {
  const out = new Set();
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isIdent(tokens[i])) continue;
    if (!isValuePosition(tokens, i)) continue;
    if (!family.has(tokens[i].value)) continue;
    // The rule derivedFiles applies (row 1516): a value COMPUTED BY a family - `chip.turnoverChipHtml("demo")` - or a
    // field of one - `SEED.bundle.pipelines[0]` - is not its text, so it does not inherit the binding's files.
    if (isPunct(tokens[i + 1], ".") && isIdent(tokens[i + 2])) {
      const method = tokens[i + 2].value;
      if (!isPunct(tokens[i + 3], "(") || !TEXT_METHODS.has(method)) continue;
    }
    out.add(tokens[i].value);
  }
  return [...out];
}

// THE NAMES A TEST FILE DECLARES THAT ARE NOT SOURCE BINDINGS (row 1523). A pin's subject can be a function
// parameter, a field of something the test made (a destructuring pattern, which this scan does not model), or a name
// it imports from another module. None of those answers to a file, and each is an explicitly NAMED allowance rather
// than a silent skip, so the run says how many pins it did not judge and why.
const DEFAULT_ASSIGN = (part) => part.length === 3 && isPunct(part[1], "=") && isIdent(part[0]);

function parameterNames(tokens) {
  const names = new Set();
  const pattern = (part) => {
    // A destructuring parameter - `({ args }) =>`, `({ remoteBranch = "exists" } = {}) =>` - binds the names inside it.
    for (let j = 0; j < part.length; j += 1) {
      if (!isIdent(part[j])) continue;
      if (isPunct(part[j - 1], ".") || isPunct(part[j + 1], ":")) continue;
      names.add(part[j].value);
    }
  };
  const add = (slice) => {
    for (const part of splitTopLevel(slice, ",")) {
      if (!part.length) continue;
      if (isPunct(part[0], "{") || isPunct(part[0], "[")) pattern(part);
      else if (part.length === 1 && isIdent(part[0])) names.add(part[0].value);
      else if (DEFAULT_ASSIGN(part)) names.add(part[0].value);
    }
  };
  const CONTROL = /^(if|for|while|switch|catch|function|return|do|else|with)$/;
  for (let i = 0; i < tokens.length; i += 1) {
    if (isIdent(tokens[i], "function")) {
      const open = isIdent(tokens[i + 1]) ? i + 2 : i + 1;
      if (!isPunct(tokens[open], "(")) continue;
      const close = matchClose(tokens, open);
      if (close > open) add(tokens.slice(open + 1, close));
      continue;
    }
    if (isIdent(tokens[i], "catch") && isPunct(tokens[i + 1], "(")) {
      const close = matchClose(tokens, i + 1);
      if (close > i + 1) add(tokens.slice(i + 2, close));
      continue;
    }
    // An object literal's method shorthand: `insertAdjacentHTML(where, html) {`. Its params are params, and without
    // this rule the `html` those lines pin read as a subject that names no binding (test/chart-nesting).
    if (isIdent(tokens[i]) && !CONTROL.test(tokens[i].value) && isPunct(tokens[i + 1], "(") && (isPunct(tokens[i - 1], "{") || isPunct(tokens[i - 1], ","))) {
      const close = matchClose(tokens, i + 1);
      if (close > i + 1 && isPunct(tokens[close + 1], "{")) add(tokens.slice(i + 2, close));
      continue;
    }
    // A bare-parameter arrow: `button => button.includes("x")`.
    if (isIdent(tokens[i]) && isPunct(tokens[i + 1], "=>")) {
      names.add(tokens[i].value);
      continue;
    }
    if (!isPunct(tokens[i], "(")) continue;
    const close = matchClose(tokens, i);
    if (close < 0 || !isPunct(tokens[close + 1], "=>")) continue;
    add(tokens.slice(i + 1, close));
  }
  return names;
}

// `const { stdout, stderr: err } = spawnSync(...)` and `const [first, second] = parts.split(",")`: a field, not a
// declaration the scan can bind to a file.
function destructuredNames(tokens) {
  const names = new Set();
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isIdent(tokens[i]) || !DECL.has(tokens[i].value)) continue;
    if (!isPunct(tokens[i + 1], "{") && !isPunct(tokens[i + 1], "[")) continue;
    const close = matchClose(tokens, i + 1);
    if (close < 0 || !isPunct(tokens[close + 1], "=")) continue;
    for (let j = i + 2; j < close; j += 1) {
      if (!isIdent(tokens[j])) continue;
      // In `{ a: renamed }` the key `a` is not a name and `renamed` is; in `[a, b]` both are.
      if (isPunct(tokens[j - 1], ".") || isPunct(tokens[j + 1], ":")) continue;
      names.add(tokens[j].value);
    }
  }
  return names;
}

// A LOOP VARIABLE IS A DECLARATION (row 1523 measured this on eleven real files): `for (const line of listing.split("\n"))`
// binds a name the file never declares, and its `.startsWith` pins a run-time string, not a source. The destructured
// forms (`for (const [i, board] of boards.entries())`) are the same shape.
function loopVariableNames(tokens) {
  const names = new Set();
  const pattern = (at) => {
    const close = matchClose(tokens, at);
    if (close < 0) return;
    if (!isIdent(tokens[close + 1], "of") && !isIdent(tokens[close + 1], "in")) return;
    for (let j = at + 1; j < close; j += 1) {
      if (!isIdent(tokens[j])) continue;
      if (isPunct(tokens[j - 1], ".") || isPunct(tokens[j + 1], ":")) continue;
      names.add(tokens[j].value);
    }
  };
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isIdent(tokens[i], "for") || !isPunct(tokens[i + 1], "(")) continue;
    if (!isIdent(tokens[i + 2]) || !DECL.has(tokens[i + 2].value)) continue;
    const at = i + 3;
    if (isIdent(tokens[at]) && (isIdent(tokens[at + 1], "of") || isIdent(tokens[at + 1], "in"))) names.add(tokens[at].value);
    else if (isPunct(tokens[at], "[") || isPunct(tokens[at], "{")) pattern(at);
  }
  return names;
}

function importedNames(tokens) {
  const names = new Set();
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isIdent(tokens[i], "import") || isPunct(tokens[i - 1], ".")) continue;
    const at = i + 1;
    if (!tokens[at] || tokens[at].type === "string" || isIdent(tokens[at], "from")) continue;
    if (isPunct(tokens[at], "*")) {
      if (isIdent(tokens[at + 2])) names.add(tokens[at + 2].value);
      continue;
    }
    if (isPunct(tokens[at], "{")) {
      const close = matchClose(tokens, at);
      if (close < 0) continue;
      for (const part of splitTopLevel(tokens.slice(at + 1, close), ",")) {
        const idents = part.filter((t) => t.type === "ident");
        if (idents.length) names.add(idents[idents.length - 1].value);
      }
      continue;
    }
    if (isIdent(tokens[at])) names.add(tokens[at].value);
  }
  return names;
}

// THE ABSENCE PIN INSIDE A REGION (row 1508). `const at = css.indexOf(".gone"); if (at >= 0)
// assert.doesNotMatch(css.slice(at, end), /border/)` is an absence pin with a marker in front of it: the marker is
// EXPECTED to leave, and that is what makes the rule's removal pass harder. So a marker is a finding only when the
// region it bounds is used for something the pin REQUIRES; a marker that every one of its uses only asserts absent is
// counted with the absence pins and skipped.
function statementAround(tokens, at) {
  let a = at;
  let b = at;
  while (a > 0 && !isPunct(tokens[a - 1], ";") && !isPunct(tokens[a - 1], "}") && !isPunct(tokens[a - 1], "{")) a -= 1;
  while (b < tokens.length - 1 && !isPunct(tokens[b], ";")) b += 1;
  return tokens.slice(a, b + 1);
}

function absenceStatement(tokens) {
  const text = tokens.map((t) => t.value).join(" ");
  if (/\bdoesNotMatch\b/.test(text)) return true;
  if (/!\s*[\w.$]+\s*\.\s*(includes|match|test)\s*\(/.test(text)) return true;
  if (/\.\s*includes\s*\(.*\)\s*(===|==)\s*false/.test(text)) return true;
  if (/\.\s*(indexOf|lastIndexOf)\s*\(.*\)\s*(===|==)\s*-\s*1/.test(text)) return true;
  if (/\.\s*(indexOf|lastIndexOf)\s*\(.*\)\s*<\s*0/.test(text)) return true;
  return false;
}

// The REGIONS the marker bounds, and whether every one of them is only asserted absent. A marker that no slice uses is
// judged by its own statements; a marker that bounds a region the pin requires is this class and is reported.
function markerIsAbsenceOnly(tokens, name) {
  let regions = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isIdent(tokens[i], "slice") || !isPunct(tokens[i + 1], "(") || !isPunct(tokens[i - 1], ".")) continue;
    const close = matchClose(tokens, i + 1);
    if (close < 0) continue;
    const args = splitTopLevel(tokens.slice(i + 2, close), ",");
    if (!args.some((arg) => arg.length === 1 && isIdent(arg[0], name))) continue;
    regions += 1;
    if (!absenceStatement(statementAround(tokens, i))) return false;
  }
  if (regions) return true;
  let uses = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isIdent(tokens[i], name) || !isValuePosition(tokens, i)) continue;
    if (isIdent(tokens[i - 1]) && DECL.has(tokens[i - 1].value)) continue;
    uses += 1;
    if (!absenceStatement(statementAround(tokens, i))) return false;
  }
  return uses > 0;
}

function feedsSliceEnd(tokens, name, base) {
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isIdent(tokens[i], "slice") || !isPunct(tokens[i + 1], "(")) continue;
    const close = matchClose(tokens, i + 1);
    if (close < 0) continue;
    const args = splitTopLevel(tokens.slice(i + 2, close), ",");
    if (args.length !== 2) continue;
    if (args[1].length === 1 && isIdent(args[1][0], name)) return true;
  }
  return false;
}

function feedsSliceStart(tokens, name, base) {
  for (let i = 0; i < tokens.length; i += 1) {
    if (!isIdent(tokens[i], "slice") || !isPunct(tokens[i + 1], "(")) continue;
    const close = matchClose(tokens, i + 1);
    if (close < 0) continue;
    const args = splitTopLevel(tokens.slice(i + 2, close), ",");
    if (!args.length) continue;
    const first = args[0];
    if (first.length >= 3 && isIdent(first[0], name)) return true;
  }
  return false;
}

// A marker cut into a module that sliceBetween splices back into the page is still the page's marker.
function presentInPageModules(literal, files, ctx) {
  if (!files.some((f) => f === "public/app.js")) return false;
  return PAGE_MODULE_FILES.some((f) => {
    const raw = ctx.readText(f);
    return raw.includes(literal) || raw.replace(/\r\n/g, "\n").includes(literal);
  });
}

// THE SOURCE TREE, by path: a test that reads a file it made (a temp config, a spawn log, a fixture board) is not a
// source pin, and a "missing file" is only a finding inside the tree a cut can empty. Everything a cut moves lives
// under public/, and the tools, routes, lib and test trees are read the same way.
const SOURCE_DIRS = ["public/", "lib/", "tools/", "test/", "routes/", "harness/", "docs/", "data/", "matrix-bridge/"];
const SOURCE_ROOT_FILES = ["server.js", "package.json"];
function isSourcePath(rel) {
  return SOURCE_DIRS.some((d) => rel.startsWith(d)) || SOURCE_ROOT_FILES.includes(rel);
}

// Where a literal the pin requires DOES live, when it lives in one shipped file: the useful half of the finding.
function locate(literal, ctx) {
  if (!literal || literal.length < 4) return null;
  const candidates = [];
  for (const file of ctx.shippedFiles()) {
    const raw = ctx.readText(file);
    if (raw.includes(literal) || raw.replace(/\r\n/g, "\n").includes(literal)) candidates.push(file);
    if (candidates.length >= 3) break;
  }
  return candidates.length ? candidates : null;
}

// ---------- the tree ----------

export function testFiles(root) {
  const dir = path.join(root, "test");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".test.js"))
    .sort()
    .map((f) => `test/${f}`);
}

export function shippedFiles(root) {
  const out = [];
  const walk = (rel) => {
    const abs = path.join(root, rel);
    let entries = [];
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const childRel = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (["node_modules", ".git", ".worktrees", "backups"].includes(entry.name)) continue;
        walk(childRel);
      } else if (/\.(js|mjs|cjs|css|html)$/.test(entry.name)) out.push(childRel);
    }
  };
  walk("public");
  for (const extra of ["server.js"]) if (existsSync(path.join(root, extra))) out.push(extra);
  return out.sort();
}

/**
 * The whole scan. `readText(relPath)` is how every file is read, so a caller can judge another ref (the landing gate
 * passes a git-backed reader) without this module knowing about git.
 */
export function scan({ root = ROOT, readText = null, only = null, now = () => 0 } = {}) {
  const started = Date.now();
  const reader = readText || ((rel) => readFileSync(path.join(root, rel), "utf8"));
  // A source file a pin reads that is GONE is the loudest member of this class, so it is a finding, not a crash: the
  // read answers "" and the binding records the absence by name.
  const read = (rel) => {
    try {
      return reader(rel);
    } catch {
      return "";
    }
  };
  const { helpers, notes } = resolveFamilyHelpers(root);
  const shipped = shippedFiles(root);
  const ctxBase = {
    root,
    helpers,
    readText: read,
    exists: (rel) => existsSync(path.join(root, rel)),
    shippedFiles: () => shipped,
    moduleDir: path.join(root, "test"),
  };
  const files = only ? [only] : testFiles(root);
  const findings = [];
  const parseErrors = [];
  const unresolved = [];
  const runtime = [];
  const unbound = [];
  const allowances = [];
  const stats = { files: 0, parsed: 0, bindings: 0, absences: 0, subjects: 0, skippedRegex: 0, runtime: 0, literals: 0, subjectsAllowed: 0 };
  for (const relPath of files) {
    stats.files += 1;
    let text;
    try {
      text = read(relPath);
    } catch (err) {
      parseErrors.push({ test: relPath, line: 0, why: `the file could not be read (${err.code || err.message})` });
      continue;
    }
    const got = analyzeTestFile({ relPath, text, ctx: ctxBase });
    if (got.error) {
      parseErrors.push({ test: relPath, line: 0, why: got.error });
      continue;
    }
    stats.parsed += 1;
    stats.bindings += got.bindings;
    stats.absences += got.absences;
    stats.subjects += got.subjects;
    stats.skippedRegex += got.skippedRegex.length;
    stats.literals += got.findings.length + got.absences;
    findings.push(...got.findings);
    unresolved.push(...got.unresolved.map((u) => ({ test: relPath, ...u })));
    runtime.push(...got.runtime.map((u) => ({ test: relPath, ...u })));
    unbound.push(...got.unbound.map((u) => ({ test: relPath, ...u })));
    allowances.push(...got.allowances.map((a) => ({ test: relPath, ...a })));
    stats.subjectsAllowed += got.allowances.length;
    stats.runtime += got.runtime.length;
  }
  const seconds = (Date.now() - started) / 1000;
  const allowanceCounts = [];
  for (const a of allowances) {
    const at = allowanceCounts.find((c) => c.kind === a.kind);
    if (at) at.count += 1;
    else allowanceCounts.push({ kind: a.kind, count: 1, why: a.why });
  }
  allowanceCounts.sort((a, b) => b.count - a.count);
  return { root, files, stats, findings, parseErrors, unresolved, runtime, unbound, allowances, allowanceCounts, helpers: [...helpers].map(([name, h]) => ({ name, files: h.files, from: h.from })), helperNotes: notes, seconds };
}

// ---------- the base ref ----------
//
// THE LANDING PATH ONLY REFUSES WHAT A CHANGE ADDS (row 1506). A stale pin main already carries is not this landing's
// finding: it is the one who cut the file that owes the fix, and a gate that refused every later landing for it would
// be switched off inside a week. So a finding is compared with the base: the base's own copy of the test file, read
// with the same rules, against the base's own copy of the sources it reads. A base finding with the same identity is
// printed as carried and does not refuse.
export function findingIdentity(finding) {
  return [finding.test, finding.kind, finding.literal].join("\u0000");
}

function gitShow(root, ref, relPath) {
  try {
    return execFileSync("git", ["-C", root, "show", `${ref}:${relPath}`], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 20000,
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

export function carriedAtBase({ root = ROOT, base, finding }) {
  const text = gitShow(root, base, finding.test);
  if (text === null) return { carried: false, why: `the base does not carry ${finding.test}` };
  const cache = new Map();
  const readText = (rel) => {
    if (cache.has(rel)) return cache.get(rel);
    let value = "";
    try {
      value = readFileSync(path.join(root, rel), "utf8");
    } catch {
      value = "";
    }
    cache.set(rel, value);
    return value;
  };
  // At the base, the file to judge is the base's copy of that source when it carries one.
  const readAtBase = (rel) => {
    if (cache.has(`base:${rel}`)) return cache.get(`base:${rel}`);
    const at = gitShow(root, base, rel);
    const value = at === null ? "" : at;
    cache.set(`base:${rel}`, value);
    return value;
  };
  const { helpers } = resolveFamilyHelpers(root);
  const shipped = shippedFiles(root);
  const ctx = { root, helpers, readText: readAtBase, exists: (rel) => true, shippedFiles: () => shipped, moduleDir: path.join(root, "test") };
  const got = analyzeTestFile({ relPath: finding.test, text, ctx });
  if (got.error) return { carried: false, why: `the base's ${finding.test} could not be scanned (${got.error})` };
  const ids = new Set(got.findings.map(findingIdentity));
  return { carried: ids.has(findingIdentity(finding)), why: null, findings: got.findings.length };
}

// ---------- the command line ----------

const USAGE = "usage: node tools/stale-source-pins.mjs [--json] [--quiet] [--root <dir>] [--only <test-file>] [--base <ref>]";

function main(argv) {
  if (argv.includes("-h") || argv.includes("--help")) {
    console.log(USAGE);
    console.log("");
    console.log("  --json           print one JSON document instead of lines");
    console.log("  --quiet          findings only, no summary");
    console.log("  --root <dir>     scan another build (a `git archive` of a base commit)");
    console.log("  --only <test>    one test file's findings");
    console.log("  --base <ref>     judge only what this change ADDS against <ref>");
    console.log("");
    console.log("exit 0 every pin resolves, 1 a stale pin was found, 2 the scan could not run (parse failure,");
    console.log("unreadable file, a binding it cannot resolve, a pin whose subject names no binding, or a usage error)");
    return 0;
  }
  let json = false;
  let quiet = false;
  let root = ROOT;
  let only = null;
  let base = null;
  const rest = [];
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--json") json = true;
    else if (a === "--quiet") quiet = true;
    else if (a === "--root") root = path.resolve(String(argv[(i += 1)] || ""));
    else if (a === "--only") only = String(argv[(i += 1)] || "").replace(/^\.\//, "");
    else if (a === "--base") base = String(argv[(i += 1)] || "") || null;
    else rest.push(a);
  }
  if (rest.length) {
    console.error(`stale-source-pins: unknown argument "${rest[0]}"`);
    console.error(USAGE);
    return 2;
  }
  if (!existsSync(path.join(root, "test"))) {
    console.error(`stale-source-pins: NOT-RUN - ${path.join(root, "test")} is not in this tree, so there is nothing to scan`);
    return 2;
  }
  const result = scan({ root, only });
  const carried = [];
  const fresh = [];
  for (const finding of result.findings) {
    if (!base) {
      fresh.push(finding);
      continue;
    }
    const at = carriedAtBase({ root, base, finding });
    if (at.carried) carried.push({ ...finding, base });
    else fresh.push(finding);
  }
  const out = { ...result, findings: fresh, carried, base };
  if (json) {
    console.log(JSON.stringify({ ...out, seconds: Number(out.seconds.toFixed(3)) }, null, 2));
  } else {
    const say = (line) => {
      if (!quiet) console.log(line);
    };
    say(`stale-source-pins - ${out.stats.parsed}/${out.stats.files} test file(s) parsed, ${out.stats.bindings} source binding(s), ${out.stats.subjects} pin subject(s) collected, ${out.stats.absences} absence pin(s) excluded, ${out.stats.subjectsAllowed} subject(s) allowed${base ? `, ${carried.length} carried from ${base}` : ""}, ${out.seconds.toFixed(2)}s`);
    // THE COUNT LINE PRINTS ON EVERY RUN, and it prints even under --quiet. A subject the scan cannot bind is a pin
    // nobody judged, and a class that speaks only when it is non-empty is how a silent drop stays invisible (row 1523).
    console.log(
      `stale-source-pins: ${out.stats.subjectsAllowed} pin subject(s) name no source binding, each by a named allowance` +
        (out.allowanceCounts.length ? ` (${out.allowanceCounts.map((c) => `${c.count} ${c.kind}`).join(", ")})` : ""),
    );
    for (const f of out.findings) {
      console.log(`${f.test}:${f.line}  ${f.kind}  ${f.name}`);
      console.log(`    requires ${JSON.stringify(f.literal)} - no file of ${f.files.join(", ")} carries it`);
      if (f.moved) console.log(`    it lives in ${f.moved.join(", ")}`);
      if (f.how) console.log(`    shape: ${f.how}`);
    }
    for (const f of carried) {
      say(`${f.test}:${f.line}  carried from ${base}  ${f.kind}  ${JSON.stringify(f.literal)}`);
    }
    for (const e of out.parseErrors) console.log(`NOT-RUN  ${e.test}:${e.line || "?"}  ${e.why}`);
    for (const u of out.unresolved) console.log(`NOT-RUN  ${u.test}:${u.line || "?"}  ${u.name}: ${u.why}${u.rhs ? ` (${u.rhs})` : ""}`);
    for (const u of out.unbound) {
      console.log(`NOT-RUN  ${u.test}:${u.line || "?"}  the subject ${JSON.stringify(u.subject)} names no binding: ${u.why}`);
      if (u.literal) console.log(`    the pin requires ${JSON.stringify(u.literal).slice(0, 80)}${u.how ? ` (${u.how})` : ""}`);
    }
    for (const n of out.helperNotes) console.log(`note  the family helper ${n.name} is not in this tree: ${n.why}`);
    if (!quiet) {
      console.log("");
      const couldNot = out.parseErrors.length + out.unresolved.length + out.unbound.length;
      if (couldNot) {
        console.log(`stale-source-pins: NOT-RUN - ${couldNot} pin(s) this scan could not judge. That is not a pass: fix the shape, bind the subject, or teach this scan the rule (a shape that names nothing by design is a named allowance).`);
      } else if (out.findings.length) {
        console.log(`stale-source-pins: REFUSED - ${out.findings.length} pin(s) read a file that no longer carries what they assert`);
      } else {
        console.log(`stale-source-pins: PASS - every pin's literal is in a file its binding reads${base ? `, and nothing this change adds` : ""}`);
      }
    }
  }
  if (out.parseErrors.length || out.unresolved.length || out.unbound.length) return 2;
  return out.findings.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
