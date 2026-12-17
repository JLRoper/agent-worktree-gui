#!/usr/bin/env node
// THE PROOF FOR THE QUESTION-RENDERER CUT: the five bodies public/turn-question.js holds are the five bodies
// public/app.js held at the commit the cut was taken from, byte for byte.
//
// This is the method the per-surface CSS cut used (tools/verify-css-split.mjs): compare a stream read out of git
// against the same stream read out of the tree, so a body that was quietly rewritten cannot pass as a move. It is
// committed so the claim is rerunnable, not a sentence in a pull request.
//
//   node tools/split-proof.mjs                  # against the recorded base commit
//   node tools/split-proof.mjs --base <rev>     # against another commit (any rev git can read)
//
// WHAT IT CLAIMS
//
//   A. the five bodies. fmtCount, questionCutNote, questionEnded, questionPrompt and questionAnswered are read out
//      of <base>:public/app.js, each located as a top-level `function NAME(` and run to its matching closing brace,
//      and out of today's public/turn-question.js by the same reader. Each pair must be equal as a byte stream, and
//      each body must appear exactly once on each side.
//      A body a LATER landing changed on purpose is not a silent rewrite: it is named in EDITED with the row that
//      changed it, and this section reports it as EDIT instead of comparing it. Every body not named there is still
//      compared byte for byte, so a rewrite that does not declare itself still fails. EDITED SO FAR (row 1160, the
//      closed card's re-ask): questionEnded and questionAnswered each gained the store's re-ask record - a folded
//      one-line strip and the press that folds it - so neither is the cut's bytes any more; the other seven
//      declarations are still the base's, byte for byte. `git diff <base> -- public/turn-question.js` is that diff.
//   B. the constants and the clock they own. RECOMMENDED_RE, QUESTION_LONG_CHARS and WINDOW_OVER_NOTE are compared
//      as the single declaration line each is; fmtClock as a body, in the same reader as A.
//   C. the cut really happened. None of the nine declarations is left in today's public/app.js, so a copy that was
//      left behind (two bindings, one of them stale) fails here instead of in a browser.
//
// Line endings: the blobs git stores are LF and a checkout on this host is CRLF, so both sides are read through the
// same CRLF-to-LF normalization before they are compared, and every other byte is compared exactly. The byte counts
// the run prints are of the normalized stream.
//
// Exit: 0 every claim holds; 1 one failed; 2 the base commit or a file could not be read.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const argv = process.argv.slice(2);
const opt = (name, fallback = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : fallback;
};

// The commit the cut was taken from: origin/main when this row started (the tree was cut at it). A later main is a
// later landing, and `--base` is how this gate is pointed at it.
const BASE = opt("--base", "aef3efe2f8366420f94d2788608b7bcf50059979");
const MODULE = "public/turn-question.js";
const PAGE = "public/app.js";

const FUNCTIONS = ["fmtCount", "questionCutNote", "questionEnded", "questionPrompt", "questionAnswered"];
const CONSTANTS = ["RECOMMENDED_RE", "QUESTION_LONG_CHARS", "WINDOW_OVER_NOTE"];
const BODIES = [...FUNCTIONS, "fmtClock"];

// The bodies a later landing changed ON PURPOSE, each with the row that changed it. A body listed here is reported,
// not compared: the cut's claim is about the bytes the move carried, and those bytes are gone by design. The list is
// the declaration that keeps a silent rewrite impossible - a changed body that is NOT here still fails section A.
const EDITED = {
  questionEnded: "row 1160 - a re-asked question folds this card to its one line",
  questionAnswered: "row 1160 - the closed record carries the re-ask, and folds to the same line",
};

const norm = (text) => String(text).replace(/\r\n/g, "\n");
const line = (s = "") => console.log(s);
let failures = 0;
const ok = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `: ${extra}` : ""}`);
  if (!cond) failures += 1;
  return cond;
};

// A JavaScript scanner that walks from one character to its matching brace without being fooled by a brace inside a
// string, a template literal, a comment or a regular expression. That is the whole reason this file exists: the
// five bodies hold all four shapes (the count regex, `${...}` interpolations, an escaped quote in a template), so a
// naive brace counter would cut a body short and a short body would compare unequal for the wrong reason.
// The mode is a stack: code frames carry their brace depth; a template's `${` pushes a code frame that closes at
// its `}` back into the template instead of counting.
function matchBrace(text, openAt) {
  const stack = [{ kind: "code", depth: 0, fromTemplate: false }];
  const top = () => stack[stack.length - 1];
  let i = openAt;
  let prevSignificant = "";
  const n = text.length;
  while (i < n) {
    const frame = top();
    const ch = text[i];
    if (frame.kind === "line") {
      if (ch === "\n") stack.pop();
      i += 1;
      continue;
    }
    if (frame.kind === "block") {
      if (ch === "*" && text[i + 1] === "/") {
        stack.pop();
        i += 2;
      } else i += 1;
      continue;
    }
    if (frame.kind === "sq" || frame.kind === "dq") {
      if (ch === "\\") i += 2;
      else {
        if (ch === frame.quote) stack.pop();
        i += 1;
      }
      continue;
    }
    if (frame.kind === "re") {
      if (ch === "\\") i += 2;
      else {
        if (ch === "/") stack.pop();
        i += 1;
      }
      continue;
    }
    if (frame.kind === "tpl") {
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === "`") {
        stack.pop();
        i += 1;
        prevSignificant = "`";
        continue;
      }
      if (ch === "$" && text[i + 1] === "{") {
        stack.push({ kind: "code", depth: 0, fromTemplate: true });
        i += 2;
        prevSignificant = "{";
        continue;
      }
      i += 1;
      continue;
    }
    // code
    if (ch === "/" && text[i + 1] === "/") {
      stack.push({ kind: "line" });
      i += 2;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      stack.push({ kind: "block" });
      i += 2;
      continue;
    }
    if (ch === "'") {
      stack.push({ kind: "sq", quote: "'" });
      i += 1;
      continue;
    }
    if (ch === '"') {
      stack.push({ kind: "dq", quote: '"' });
      i += 1;
      continue;
    }
    if (ch === "`") {
      stack.push({ kind: "tpl" });
      i += 1;
      continue;
    }
    if (ch === "/" && (/[(,=:[!&|?{};+\-*%<>~^]$/.test(prevSignificant) || prevSignificant === "")) {
      stack.push({ kind: "re" });
      i += 1;
      continue;
    }
    if (ch === "{") {
      frame.depth += 1;
      i += 1;
      prevSignificant = "{";
      continue;
    }
    if (ch === "}") {
      if (frame.depth === 0 && frame.fromTemplate) {
        stack.pop();
        i += 1;
        prevSignificant = "}";
        continue;
      }
      frame.depth -= 1;
      i += 1;
      prevSignificant = "}";
      if (frame.depth === 0 && stack.length === 1) return i;
      continue;
    }
    if (!/\s/.test(ch)) prevSignificant = ch;
    i += 1;
  }
  return -1;
}

// One top-level declaration: the whole `function name(...) { ... }` text, or null when the file does not hold it at
// a line start. `\r` is gone by then, so the slice is the normalized stream.
export function functionSource(text, name) {
  const re = new RegExp(`^function ${name}\\(`, "m");
  const m = re.exec(text);
  if (!m) return null;
  const openAt = text.indexOf("{", m.index);
  if (openAt < 0) return null;
  const end = matchBrace(text, openAt);
  if (end < 0) return null;
  return text.slice(m.index, end);
}

// `const NAME = ...` on one line (the three constants are one-liners by construction, and a multi-line one is a
// failure of this reader rather than a pass).
export function constSource(text, name) {
  const re = new RegExp(`^const ${name} =[^\\n]*$`, "m");
  const m = re.exec(text);
  return m ? m[0] : null;
}

const count = (text, needle) => {
  let n = 0;
  let at = text.indexOf(needle);
  while (at >= 0) {
    n += 1;
    at = text.indexOf(needle, at + needle.length);
  }
  return n;
};

function git(rev, file) {
  return execFileSync("git", ["-C", ROOT, "show", `${rev}:${file}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function main() {
  let basePage;
  try {
    basePage = norm(git(BASE, PAGE));
  } catch (err) {
    console.log(`FAIL  ${BASE}:${PAGE} could not be read: ${String((err && err.message) || err).split("\n")[0]}`);
    process.exit(2);
  }
  const moduleText = norm(readFileSync(path.join(ROOT, MODULE), "utf8"));
  const pageText = norm(readFileSync(path.join(ROOT, PAGE), "utf8"));

  line(`BASE   ${BASE}`);
  line(`  ${PAGE.padEnd(24)} ${String(basePage.split("\n").length - 1).padStart(6)} lines`);
  line(`  ${MODULE.padEnd(24)} ${String(moduleText.split("\n").length - 1).padStart(6)} lines   (the cut)`);
  line(`  ${PAGE.padEnd(24)} ${String(pageText.split("\n").length - 1).padStart(6)} lines   (today)`);
  line();

  line("A  the five bodies, base app.js against the module (byte-identical, or a declared edit)");
  let moved = 0;
  let edits = 0;
  for (const name of FUNCTIONS) {
    const before = functionSource(basePage, name);
    const after = functionSource(moduleText, name);
    if (!before) {
      ok(name, false, `not found as a top-level declaration in ${BASE}:${PAGE}`);
      continue;
    }
    if (!after) {
      ok(name, false, `not found as a top-level declaration in ${MODULE}`);
      continue;
    }
    // A DECLARED EDIT, not a rewrite. The base text is still required above, so a body the cut never held cannot be
    // smuggled in under this list; every body the list does not name is compared byte for byte below.
    if (EDITED[name]) {
      line(`EDIT  ${name}: ${EDITED[name]}`);
      edits += 1;
      continue;
    }
    const bytes = Buffer.byteLength(before, "utf8");
    const same = before === after;
    moved += before.split("\n").length;
    ok(name, same, same ? `${String(before.split("\n").length).padStart(4)} lines, ${String(bytes).padStart(6)} bytes` : `DIFFERS (${bytes} bytes before, ${Buffer.byteLength(after, "utf8")} after)`);
    if (!same) {
      const a = before.split("\n");
      const b = after.split("\n");
      for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
        if (a[i] !== b[i]) {
          line(`      first difference at line ${i + 1}`);
          line(`        base   ${JSON.stringify(a[i] === undefined ? "(no line)" : a[i])}`);
          line(`        module ${JSON.stringify(b[i] === undefined ? "(no line)" : b[i])}`);
          break;
        }
      }
    }
  }
  line();

  line("B  the constants and the clock they own, the same comparison");
  for (const name of CONSTANTS) {
    const before = constSource(basePage, name);
    const after = constSource(moduleText, name);
    const same = Boolean(before) && before === after;
    ok(name, same, same ? "one declaration line, identical" : !before ? `not found in ${BASE}:${PAGE}` : "DIFFERS");
  }
  {
    const before = functionSource(basePage, "fmtClock");
    const after = functionSource(moduleText, "fmtClock");
    const same = Boolean(before) && before === after;
    ok("fmtClock", same, same ? `${before.split("\n").length} lines, identical` : !before ? "not found in the base" : "DIFFERS");
  }
  line();

  line("C  the cut happened: not one of the nine is left in today's app.js");
  const left = [...BODIES, ...CONSTANTS].filter(
    (name) => functionSource(pageText, name) !== null || constSource(pageText, name) !== null,
  );
  ok("app.js holds none of them", left.length === 0, left.length ? `still declared: ${left.join(", ")}` : "nine of nine moved");
  const twice = BODIES.filter((name) => count(moduleText, `function ${name}(`) !== 1);
  ok("the module declares each body exactly once", twice.length === 0, twice.length ? `duplicated: ${twice.join(", ")}` : `${BODIES.length} bodies`);
  line();

  const bodiesLines = FUNCTIONS.reduce((a, name) => a + (functionSource(basePage, name) || "").split("\n").length, 0);
  line(
    `${failures ? "FAIL" : "PASS"}  ${FUNCTIONS.length} bodies, ${bodiesLines} lines moved (${moved} counted before the comparison)` +
      `${edits ? `, ${edits} edited since the cut by a declared landing` : ""}`,
  );
  process.exit(failures ? 1 : 0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
