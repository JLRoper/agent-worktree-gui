// The chunked serializer must be the built-in's bytes, and must not hold the loop while it writes them.
import test from "node:test";
import assert from "node:assert/strict";
import { stringifyInChunks } from "../lib/json-chunks.js";

const tricky = {
  a: 1,
  b: -0,
  c: [1, "two", null, true, false],
  d: { nested: { deeper: [1, 2, 3] } },
  e: "quotes \" and \\ backslash \n newline \t tab",
  f: "unicode: ✓ 日本語 \u0000 control",
  g: [],
  h: {},
  i: [undefined, () => {}, Symbol("s"), 1],
  j: { u: undefined, f: () => {}, keep: 2 },
  k: 1e21,
  l: 0.1 + 0.2,
  m: new Date("2026-11-24T00:00:00.000Z"),
  n: null,
  o: "line\u2028separator\u2029",
};

test("stringifyInChunks writes exactly the bytes JSON.stringify writes", async () => {
  const out = await stringifyInChunks(tricky);
  assert.equal(out, JSON.stringify(tricky));
});

test("and it is identical for the shapes a board is made of", async () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({
    name: `tree-${i}`,
    path: `C:/x/${i}`,
    files: Array.from({ length: 5 }, (_, j) => `f${j}.js`),
    nested: { a: i, b: [i, i + 1], c: null },
    unicode: "→ ✓",
  }));
  const doc = { generatedAt: "2026-11-24T00:00:00.000Z", projects: [{ name: "p", worktrees: rows }] };
  assert.equal(await stringifyInChunks(doc), JSON.stringify(doc));
});

test("it yields to the loop while it writes a large document", async () => {
  const big = { rows: Array.from({ length: 20000 }, (_, i) => ({ i, s: `value-${i}`, a: [i, i, i] })) };
  let yields = 0;
  let maxGap = 0;
  let last = Date.now();
  const started = Date.now();
  const text = await stringifyInChunks(big, {
    budgetMs: 4,
    yieldTo: (resolve) =>
      setImmediate(() => {
        yields += 1;
        const now = Date.now();
        maxGap = Math.max(maxGap, now - last);
        last = now;
        resolve();
      }),
  });
  const tookMs = Date.now() - started;
  assert.equal(text, JSON.stringify(big), "the bytes are still the built-in's");
  assert.ok(yields > 2, `expected several slices, saw ${yields} in ${tookMs}ms`);
  assert.ok(maxGap < 100, `a slice held the loop for ${maxGap}ms`);
});

test("a small value needs no slice at all", async () => {
  let yields = 0;
  const out = await stringifyInChunks({ a: 1 }, { budgetMs: 1000, yieldTo: (r) => { yields += 1; r(); } });
  assert.equal(out, '{"a":1}');
  assert.equal(yields, 0);
});

// Row 1273: the write path now serializes its full frame through this writer at the 8ms budget the caches use, so
// the case that matters is a BOARD-SIZED body - 3 to 4 MB on the live panel - written in more than one turn and as
// exactly the built-in's bytes.
test("a board-sized body is written in slices, not in one turn", async () => {
  const rows = Array.from({ length: 4000 }, (_, i) => ({
    path: `C:/repos/p${i % 40}/.worktrees/tree-${i}`,
    branch: `branch-${i}`,
    sync: { ahead: i % 3, behind: i % 2 },
    todo: {
      total: 3,
      done: 1,
      items: Array.from({ length: 3 }, (_, j) => ({ id: j, text: `a todo line for row ${i} item ${j} `.repeat(6), status: "todo" })),
    },
  }));
  const doc = { generatedAt: "2026-12-19T00:00:00.000Z", projects: [{ name: "p", worktrees: rows }] };
  const bytes = JSON.stringify(doc).length;
  assert.ok(bytes > 3_000_000, `the fixture has to be board-sized, saw ${bytes} bytes`);

  let yields = 0;
  let maxGap = 0;
  let last = Date.now();
  const text = await stringifyInChunks(doc, {
    budgetMs: 8,
    yieldTo: (resolve) =>
      setImmediate(() => {
        yields += 1;
        const now = Date.now();
        maxGap = Math.max(maxGap, now - last);
        last = now;
        resolve();
      }),
  });
  assert.equal(text, JSON.stringify(doc), "the bytes are still the built-in's");
  assert.ok(yields > 5, `a ${(bytes / 1048576).toFixed(1)}MB body must yield repeatedly, saw ${yields}`);
  assert.ok(maxGap < 250, `a slice held the loop for ${maxGap}ms`);
});
