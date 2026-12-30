// THE SEARCH'S CEILING MATCHES WHAT A COLD SEARCH COSTS (queue row 1639).
//
// The reader photographed the failure: the assistant's turn box read "search failed: the panel server did not answer
// within 8s - it may be restarting; try again" for the query `turn`, with the `mine` chip lit. The query had hits. Row
// 1639 measured the route with the page's OWN parameters - GET /api/assistant/search?q=turn&scope=all&limit=30 - at
// 8,464 ms cold and 1,716 ms warm, against a fetch bound of 8,000 ms: the box promised eight seconds and the panel
// needed eight and a half, because the search waits behind the panel's own multi-megabyte reads on the same loop.
//
// Two halves are pinned here, and neither is a number in a comment:
//
//   * the BOUND is a named constant, quoted against the measured cold arm, and the fetch uses it. A later "tighten the
//     timeout" cannot put 8,000 back without this file going red, which is the whole point of asserting the value.
//   * the WAIT IS DRAWN while it happens: the popover's own sentence counts the seconds against the same bound, so a
//     slow answer is progress the reader can see instead of a box that looks dead, and the failure sentence names the
//     bound and the one press that retries instead of guessing "it may be restarting".
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const assistantSource = readFileSync(path.join(ROOT, "public", "assistant.js"), "utf8");

// The cold arm this row reproduced, with the page's own parameters (row 1639, re-measured in this row's report). The
// ceiling must clear it with room: a bound equal to the measurement is the defect that was shipped.
const MEASURED_COLD_SEARCH_MS = 8464;

await import("../public/core/search-popover.js");
const { waitText } = globalThis.wtSearchPopover;

function constant(name) {
  const m = new RegExp(`const ${name} = (\\d[\\d_]*);`).exec(assistantSource);
  return m ? Number(m[1].replace(/_/g, "")) : null;
}

test("the search's ceiling is a named constant, and it clears the measured cold arm with room", () => {
  const bound = constant("SEARCH_TIMEOUT_MS");
  assert.equal(typeof bound, "number", "public/assistant.js names its own bound (const SEARCH_TIMEOUT_MS)");
  assert.ok(bound >= MEASURED_COLD_SEARCH_MS * 2, `the bound (${bound} ms) is at least twice the measured cold search (${MEASURED_COLD_SEARCH_MS} ms)`);
  assert.ok(bound <= 60_000, `the bound (${bound} ms) is still BOUNDED: a wait that never ends is not a fix for a timeout`);
});

test("the search fetch uses that bound, and the old fixed 8,000 ms is gone from it", () => {
  assert.match(assistantSource, /\/api\/assistant\/search\?\$\{params\.toString\(\)\}`, \{\}, \{ timeoutMs: SEARCH_TIMEOUT_MS \}/, "the fetch asks for the named bound");
  const fetchLine = assistantSource.split("\n").find((line) => line.includes("/api/assistant/search?${params"));
  assert.ok(fetchLine, "the search fetch is still one line the reader can find");
  assert.equal(/timeoutMs: 8000/.test(fetchLine), false, "the fixed 8,000 ms that the reader saw fail is not back on this fetch");
});

test("the wait is drawn while it happens, from the same bound", () => {
  assert.match(assistantSource, /function beginSearchWait\(\)/, "the wait has its own painter");
  assert.match(assistantSource, /bar\.note\(line\)/, "the popover carries the wait line");
  assert.match(assistantSource, /waitText\(Date\.now\(\) - startedAt, SEARCH_TIMEOUT_MS\)/, "the line counts against the bound the read uses");
  assert.match(assistantSource, /const SEARCH_WAIT_FIRST_MS = \d+;/, "and it starts after a named delay, so a warm answer never flashes it");
  assert.match(assistantSource, /endSearchWait\(\);/, "the painter is stopped on the answer, the failure and a cleared search");
  assert.equal((assistantSource.match(/endSearchWait\(\);/g) || []).length >= 3, true, "every exit path stops the tick");
});

test("the wait sentence counts seconds against the bound and never guesses why", () => {
  assert.equal(waitText(0, 20_000), "searching... 0s of a 20s wait");
  assert.equal(waitText(4_200, 20_000), "searching... 4s of a 20s wait");
  assert.equal(waitText(19_999, 20_000), "searching... 19s of a 20s wait");
  assert.equal(waitText(90_000, 20_000), "searching... 90s of a 20s wait", "an overrun still prints both numbers rather than clamping the clock");
  assert.equal(/restart/i.test(waitText(5_000, 20_000)), false, "it does not claim the panel is restarting: the measured cause is a busy loop");
});

test("a timeout says the bound it used and the press that retries, and keeps any other failure's own words", () => {
  assert.match(assistantSource, /no answer in \$\{Math\.round\(SEARCH_TIMEOUT_MS \/ 1000\)\}s/, "the failure names the measured bound");
  assert.match(assistantSource, /press Enter to ask again/, "and the one press that retries it");
  assert.match(assistantSource, /\/did not answer within\/\.test\(words\)/, "a timeout is told apart from every other failure");
  assert.match(assistantSource, /\: words;/, "any other failure keeps the words the route gave it");
});