// The card's dollar fallback, measured on the one session row the research report used.
//
// Two limits of the panel's own price copy were priced out on 2026-12-14 (row 1103, report
// docs/reports/session-cache-read-rate-2026-12-14.html) and this file is the gate on both:
//
//   a cache read priced at the fresh input rate overstated a 99.81%-cached prompt 22.3x and a whole
//   session 6.08x, always high. The inventory sends a cache-read rate of its own, so the cache keeps it
//   and the arithmetic uses it; only a cache that has none falls back, and the tooltip then says so.
//
//   a session total priced at the model the session is ON is the same history at a rate a model pick can
//   move 24.75x ($70.59 on deepseek, $1,747.06 on gemini-3.8-flash). A session with no per-model cost row
//   and no session record therefore gets no figure, and a note that names the model.
import assert from "node:assert/strict";
import test from "node:test";

import { cleanPriceEntry } from "../lib/model-prices.js";
import { sessionCost } from "../lib/session-usage.js";

const DEEPSEEK = "deepseek/deepseek-v4.1-flash-1017";
const GEMINI_38 = "google/gemini-3.8-flash";

// The report's session as it stood while it was measured: input 29,889, cache read 399,232, output 3,780.
// The row carries the tokens and no recorded cost, which is the only path the panel's own arithmetic runs on.
const ROW = {
  model: DEEPSEEK,
  provider: "openrouter",
  api_call_count: 117,
  input_tokens: 29889,
  output_tokens: 3780,
  cache_read_tokens: 399232,
  cache_write_tokens: 0,
  estimated_cost_usd: null,
  actual_cost_usd: null,
  cost_status: null,
  cost_source: null,
};
const SESSION = {
  input_tokens: 29889,
  cache_read_tokens: 399232,
  cache_write_tokens: 0,
  output_tokens: 3780,
  model: DEEPSEEK,
  billing_provider: "openrouter",
  models: [ROW],
  cost: {},
};
// The same counters with no per-model row at all: the case the refusal below is about.
const NO_ROWS = { ...SESSION, models: [] };

const pricingWith = (row) => ({ providers: { openrouter: { [DEEPSEEK]: row, [GEMINI_38]: { input: "$0.75", output: "$3.75" } } } });

test("cleanPriceEntry keeps the cache-read rate the inventory sends", () => {
  assert.deepEqual(cleanPriceEntry({ input: "$0.03", output: "$0.26", cache: "$0.0013" }), {
    input: "$0.03",
    output: "$0.26",
    cache: "$0.0013",
  });
  // Absent stays absent: the caller must be able to tell "no rate" from "a rate of zero".
  assert.deepEqual(cleanPriceEntry({ input: "$0.03", output: "$0.26" }), { input: "$0.03", output: "$0.26" });
  assert.deepEqual(cleanPriceEntry({ input: "$0.03", output: "$0.26", cache: "" }), { input: "$0.03", output: "$0.26" });
  // A sentinel is still not a price, and a row of nothing but sentinels is still dropped whole.
  assert.deepEqual(cleanPriceEntry({ input: "$0.03", output: "$0.26", cache: "$-1000000.00" }), { input: "$0.03", output: "$0.26" });
  assert.equal(cleanPriceEntry({ input: "$-1000000.00", output: "$-1000000.00" }), null);
});

test("a cache read is priced at the cache rate the inventory sent, not at the input rate", () => {
  const cost = sessionCost(SESSION, pricingWith({ input: "$0.03", output: "$0.26", cache: "$0.0013" }));
  // 29,889 x $0.03 + 399,232 x $0.0013 + 3,780 x $0.26 = $0.0023984696, to a millionth.
  assert.equal(cost.usd, 0.002398);
  // The old rule, kept here as the number this test exists to refuse: the whole prompt at $0.03.
  assert.notEqual(cost.usd, 0.013856);
  assert.equal(cost.usd, 0.002398, "the cache read is 6.08x cheaper than pricing it as input");
  assert.match(cost.note, /\$0\.0013 cache read/);
  assert.doesNotMatch(cost.note, /cache reads priced as input/);
  assert.equal(cost.basis, "panel-models");
});

test("a cache with no cache-read rate falls back to the input rate and the tooltip says so", () => {
  const cost = sessionCost(SESSION, pricingWith({ input: "$0.03", output: "$0.26" }));
  // 429,121 prompt tokens x $0.03 + 3,780 x $0.26 = $0.013856: the figure the report measured at 6.08x
  // the store's own record, which is why it is printed as an estimate and named in the tooltip.
  assert.equal(cost.usd, 0.013856);
  assert.match(cost.note, /cache reads priced as input/);
  assert.match(cost.note, /\$0\.03 in \/ \$0\.26 out per Mtok/);
});

test("cache writes keep the input rate and the tooltip names them", () => {
  const row = { ...ROW, input_tokens: 1000, cache_read_tokens: 0, cache_write_tokens: 1000, output_tokens: 0 };
  const cost = sessionCost({ ...SESSION, models: [row] }, pricingWith({ input: "$0.03", output: "$0.26", cache: "$0.0013" }));
  // 1,000 fresh + 1,000 written, both at $0.03: there is no cache-WRITE rate in the inventory.
  assert.equal(cost.usd, 0.00006);
  assert.match(cost.note, /cache writes priced as input/);
});

test("a session with model history and no rows prints no figure and names the model", () => {
  const deepseek = sessionCost({ ...NO_ROWS, model: DEEPSEEK }, { providers: { openrouter: { [DEEPSEEK]: { input: "$0.026", output: "$0.26" } } } });
  const gemini = sessionCost({ ...NO_ROWS, model: GEMINI_38 }, { providers: { openrouter: { [GEMINI_38]: { input: "$0.75", output: "$3.75" } } } });
  // The same counters, two models: the old branch priced them $70.59 and $1,747.06, a 24.75x jump with no
  // tokens spent. Neither is a fact about this session, so neither is printed.
  for (const cost of [deepseek, gemini]) {
    assert.equal(cost.usd, null);
    assert.equal(cost.basis, "none");
    assert.match(cost.note, /^no dollar figure:/);
    assert.match(cost.note, /432,901 tokens/);
  }
  assert.match(deepseek.note, new RegExp(DEEPSEEK.replace(/[./]/g, "\\$&")));
  assert.match(gemini.note, new RegExp(GEMINI_38.replace(/[./]/g, "\\$&")));
});

test("a session that has spent nothing is not described as having uncosted history", () => {
  const empty = { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, model: DEEPSEEK, billing_provider: "openrouter", models: [], cost: {} };
  const cost = sessionCost(empty, pricingWith({ input: "$0.03", output: "$0.26", cache: "$0.0013" }));
  assert.equal(cost.usd, null);
  assert.doesNotMatch(cost.note, /24\.75x/);
});

test("a row's OWN rate still prices the row: the refusal is about a session total, not per-model rows", () => {
  const s = { ...SESSION, models: [{ model: DEEPSEEK, provider: "openrouter", input_tokens: 1000, output_tokens: 100, cache_read_tokens: 0, cache_write_tokens: 0, estimated_cost_usd: null, actual_cost_usd: null }] };
  const cost = sessionCost(s, pricingWith({ input: "$0.03", output: "$0.26", cache: "$0.0013" }));
  // 1,000 x $0.03 + 100 x $0.26 = $0.000056: the row names the model that spent the tokens.
  assert.equal(cost.usd, 0.000056);
  assert.equal(cost.basis, "panel-models");
});
