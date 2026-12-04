// THE WORD "GONE" ON THE TWO SURFACES THE READER REPORTED. Manually deleted worktrees and branches must stop showing
// as live in the panel, and half of that is drawing: a tree whose folder is gone must say so where the reader looks,
// not only in a badge's tooltip.
//
// What is pinned here, read out of the page and run with no browser (the same slice approach test/row-chips.test.js
// takes, because a function nothing calls is not a mark):
//
//   1. the board row's name line carries the gone mark when the server recorded the tree as stale, and nothing when it
//      did not - a row whose tree is there draws no claim;
//   2. the mark's title is the server's own last-seen sentence, so the reader can find where and when the tree was;
//   3. the name cell CALLS the mark (the wiring, not only the function), and the stylesheet carries the rule that
//      draws it - a mark with no rule is a word in the flow;
//   4. the queue card's gone chip is the other half (test/assistant-queue-ui.test.js pins that one, and this file pins
//      the stylesheet rule it uses so a renamed class is caught here too).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..");
const read = (p) => readFileSync(path.join(ROOT, p), "utf8");
const projectRow = read("public/board/project-row.js");
const queueDetail = read("public/board/queue-detail.js");
const boardCss = read("public/board-table.css");
const queueCss = read("public/queue.css");

const esc = (s) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

// The function alone, cut from its declaration to its own closing brace (the file is CRLF, so a line-based search for
// "the next }" would cut it short at an inner block).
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

const goneMarkHtml = new Function("esc", `${sliceFunction(projectRow, "goneMarkHtml")}\nreturn goneMarkHtml;`)(esc);

test("a row whose tree is gone carries the word beside its name, and a live row does not", () => {
  const gone = goneMarkHtml({ project: "p", path: "C:/gone/tree", stale: { reason: "the folder is gone from disk", lastSeenAt: "2026-12-03T10:00:00.000Z", line: "last seen 2026-12-03 10:00:00 at C:/gone/tree - the folder is gone from disk" } });
  assert.match(gone, /class="row-gone"/, "the mark is drawn");
  assert.match(gone, />gone<\/span>/, "with the word");
  assert.match(gone, /aria-label="this tree is gone from disk"/, "and an accessible name");
  assert.match(gone, /title="last seen 2026-12-03 10:00:00 at C:\/gone\/tree - the folder is gone from disk"/, "the server's sentence is the title");
  assert.equal(goneMarkHtml({ project: "p", path: "C:/live/tree", verdict: "MERGED (1 commit)" }), "", "a row with a tree draws nothing");
  // A RELEASED row is the other way the server says the tree is not there (lib/own-tree.js): the folder was deleted, or
  // git's registration was pruned while the file stayed. Its own sentence is the title.
  const released = goneMarkHtml({ project: "p", path: "C:/gone/released", verdict: "RELEASED", released: { why: "C:/gone/released is not its own tree - git answers for C:/live/checkout here" } });
  assert.match(released, /class="row-gone"/, "a released row draws the mark too");
  assert.match(released, /title="C:\/gone\/released is not its own tree/, "with the server's why");
  const bare = goneMarkHtml({ stale: {} });
  assert.match(bare, /the tree this row names is gone from disk/, "a stale record with no line still says it, honestly");
});

test("the name cell draws the mark - the function is wired, not merely defined", () => {
  const line = /name: `<td class="name"[\s\S]*?\${esc\(shownName\)}<\/span>\$\{goneMarkHtml\(row\)\}/.exec(projectRow);
  assert.ok(line, "the name cell calls goneMarkHtml right after the name");
});

test("both stylesheets draw the mark they are named for", () => {
  assert.match(boardCss, /td\.name \.row-gone \{[^}]*color: #ffca7a/, "the board's gone mark has its own rule");
  assert.match(queueCss, /\.as-gone-chip \{[^}]*text-transform: uppercase/, "the queue card's gone chip has its own rule");
  assert.match(queueDetail, /as-gone-chip/, "the card is what draws the chip");
});
