// The Settings refresh, held to the two limits of the panel's price cache.
//
// The cache keeps the gateway's own two-decimal strings, so a true $0.026 is in it as "$0.03", and a model
// the gateway priced can be missing from the file entirely (on this box gemini-3.7-flash has recorded cost
// and no row in the cache). Neither is visible from inside the cache, so the press compares it with the rate
// the store itself recorded for the same model and carries BOTH numbers back.
//
// What is driven here: the derivation from real session_model_usage rows (two cache-free rows solve input
// and output as a pair, a cached row then solves the cache-read rate), the comparison and its verdicts, and
// the whole refresh against a stand-in gateway, so the reply a Settings press draws is read off the module
// that produces it rather than off a description of it.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { rateGapText, rateGaps, readPricingCache } from "../lib/model-prices.js";
import { closeSessionStore, deriveModelRates, recordedModelRates } from "../lib/session-usage.js";
import { refreshModelCatalogue } from "../lib/hermes-models.js";

const STALE = "acme/stale-flash";
const COARSE = "acme/coarse-flash";
const MISSING = "google/gemini-3.7-flash";

// A store with three models, each row priced at the rate named in its comment. Only session_model_usage is
// needed: the derivation reads nothing else.
function store(t, { dir = mkdtempSync(path.join(tmpdir(), "wag-rate-gaps-")) } = {}) {
  const dbPath = path.join(dir, "state.db");
  const db = new DatabaseSync(dbPath);
  db.exec(
    "create table session_model_usage (session_id text, model text, billing_provider text, task text, " +
      "api_call_count integer, input_tokens integer, output_tokens integer, cache_read_tokens integer, " +
      "cache_write_tokens integer, estimated_cost_usd real, actual_cost_usd real, cost_status text, " +
      "cost_source text, first_seen real, last_seen real)",
  );
  const add = (model, { input = 0, output = 0, cacheRead = 0, cacheWrite = 0, cost, seen = 1 }) =>
    db
      .prepare(
        "insert into session_model_usage (session_id, model, billing_provider, task, api_call_count, input_tokens, " +
          "output_tokens, cache_read_tokens, cache_write_tokens, estimated_cost_usd, actual_cost_usd, cost_status, " +
          "cost_source, first_seen, last_seen) values (?, ?, ?, '', 1, ?, ?, ?, ?, ?, 0, 'estimated', 'provider_models_api', ?, ?)",
      )
      .run(`s-${model}-${seen}`, model, "openrouter", input, output, cacheRead, cacheWrite, cost, seen, seen);
  // acme/stale-flash: $0.02 in, $0.20 out, $0.004 per cached token, at a million tokens each.
  add(STALE, { input: 1_000_000, output: 100_000, cost: 0.04, seen: 30 });
  add(STALE, { input: 500_000, output: 300_000, cost: 0.07, seen: 29 });
  add(STALE, { input: 100_000, output: 10_000, cacheRead: 20_000_000, cost: 0.084, seen: 28 });
  // acme/coarse-flash: $0.026 in, $0.26 out, $0.0013 per cached token.
  add(COARSE, { input: 1_000_000, output: 100_000, cost: 0.052, seen: 20 });
  add(COARSE, { input: 500_000, output: 300_000, cost: 0.091, seen: 19 });
  add(COARSE, { input: 100_000, output: 10_000, cacheRead: 20_000_000, cost: 0.0312, seen: 18 });
  // google/gemini-3.7-flash: one priced row, so no pair to solve a rate from. The cache has no row for it.
  add(MISSING, { input: 1_000_000, output: 100_000, cost: 1.125, seen: 10 });
  t.after(() => {
    closeSessionStore(dbPath);
    try {
      db.close();
    } catch {
      /* already closed */
    }
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, dbPath };
}

function cacheFile(t, providers) {
  const dir = mkdtempSync(path.join(tmpdir(), "wag-rate-cache-"));
  const file = path.join(dir, "model-prices.json");
  writeFileSync(file, `${JSON.stringify({ at: Date.now(), url: "test", providers })}\n`, "utf8");
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return file;
}

test("two cache-free rows solve a model's own rate, and a cached row solves the cache rate", () => {
  const rows = [
    { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 0.04 },
    { input_tokens: 500_000, output_tokens: 300_000, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 0.07 },
    { input_tokens: 100_000, output_tokens: 10_000, cache_read_tokens: 20_000_000, cache_write_tokens: 0, cost_usd: 0.084 },
  ];
  const rates = deriveModelRates(rows);
  assert.equal(rates.input, 0.02);
  assert.equal(rates.output, 0.2);
  assert.equal(rates.cache, 0.004);
  assert.equal(rates.pairs, 1);
  assert.equal(rates.cache_rows, 1);
  assert.equal(rates.residual, 0);
});

test("one row is one equation: no rate is claimed from a model the store cannot separate", () => {
  const rates = deriveModelRates([{ input_tokens: 1_000_000, output_tokens: 100_000, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: 1.125 }]);
  assert.equal(rates.input, null);
  assert.equal(rates.output, null);
  assert.equal(rates.cache, null);
  assert.equal(rates.pairs, 0);
});

test("the store's own rates come back per model, newest rows first", (t) => {
  const s = store(t);
  const recorded = recordedModelRates({ dbPath: s.dbPath });
  const byModel = Object.fromEntries(recorded.map((r) => [r.model, r]));
  assert.deepEqual(Object.keys(byModel).sort(), [COARSE, MISSING, STALE].sort());
  assert.equal(byModel[STALE].input, 0.02);
  assert.equal(byModel[STALE].output, 0.2);
  assert.equal(byModel[STALE].cache, 0.004);
  assert.equal(byModel[STALE].rows, 3);
  assert.equal(byModel[COARSE].input, 0.026);
  assert.equal(byModel[COARSE].cache, 0.0013);
  assert.equal(byModel[MISSING].input, null, "one row cannot separate input from output");
  // $0.75 + $0.375 for the single gemini row, which the cache has no rate for at all.
  assert.equal(byModel[MISSING].cost_usd, 1.125);
});

test("a coarse two-decimal rate and a model the cache lacks both surface, with both numbers", (t) => {
  const s = store(t);
  const file = cacheFile(t, {
    openrouter: {
      // The cache as the gateway writes it: two decimals, so $0.026 is "$0.03" and $0.02 is "$0.02".
      [STALE]: { input: "$0.03", output: "$0.20" },
      [COARSE]: { input: "$0.03", output: "$0.26", cache: "$0.0013" },
    },
  });
  const check = rateGaps(readPricingCache(file), recordedModelRates({ dbPath: s.dbPath }));
  assert.equal(check.checked, 3);
  assert.equal(check.gaps.length, 3, "every model the store priced has something to say");

  const byModel = Object.fromEntries(check.gaps.map((g) => [g.model, g]));
  // $0.03 cached against $0.02 recorded is 50% high: more than a cent can explain, so the rate is wrong.
  assert.equal(byModel[STALE].verdict, "stale");
  const inputGap = byModel[STALE].rates.find((r) => r.rate === "input");
  assert.equal(inputGap.cached, 0.03);
  assert.equal(inputGap.recorded, 0.02);
  assert.equal(inputGap.pct, 50);
  assert.equal(inputGap.verdict, "stale");
  // The cache holds no cache-read rate at all, and the store says it charged $0.004.
  assert.equal(byModel[STALE].rates.find((r) => r.rate === "cache").verdict, "absent");

  // $0.03 against $0.026 is the cache's own last digit doing its work: coarse, not wrong.
  assert.equal(byModel[COARSE].verdict, "rounded");
  assert.match(rateGapText(byModel[COARSE]), /rounded to the cache's own last digit, 15\.4% high/);
  assert.match(rateGapText(byModel[COARSE]), /\$0\.03 against \$0\.026 recorded/);

  // A model the gateway priced and the cache never carried: named, with what the store recorded for it.
  assert.equal(byModel[MISSING].missing, true);
  assert.equal(byModel[MISSING].verdict, "absent");
  assert.match(rateGapText(byModel[MISSING]), /google\/gemini-3\.7-flash/);
  assert.match(rateGapText(byModel[MISSING]), /\$1\.13 over 1 row/);
  assert.equal(byModel[MISSING].rows, 1);
});

test("a cache that agrees with the store produces no gaps", (t) => {
  const s = store(t);
  const file = cacheFile(t, {
    openrouter: {
      [STALE]: { input: "$0.02", output: "$0.20", cache: "$0.004" },
      [COARSE]: { input: "$0.03", output: "$0.26", cache: "$0.0013" },
      [MISSING]: { input: "$0.75", output: "$3.75", cache: "$0.075" },
    },
  });
  const check = rateGaps(readPricingCache(file), recordedModelRates({ dbPath: s.dbPath }));
  // Only the coarse one can still differ, and only by its own last digit.
  assert.deepEqual(check.gaps.map((g) => `${g.model}:${g.verdict}`), [`${COARSE}:rounded`]);
  assert.match(check.summary, /1 of 3 models the store priced disagree with the cache/);
});

// The whole press: a stand-in gateway answers the inventory, the panel writes its cache, and the reply
// carries the comparison. This is the half a unit test cannot show and the reader's Settings control draws.
async function standInGateway(payload) {
  const server = createServer((req, res) => {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test("the refresh reply keeps the cache-read rate and carries the comparison both ways", async (t) => {
  const home = mkdtempSync(path.join(tmpdir(), "wag-rate-home-"));
  const s = store(t, { dir: home });
  const pricingFile = path.join(home, "model-prices.json");
  const { server, url } = await standInGateway({
    providers: [
      {
        slug: "openrouter",
        models: [STALE, COARSE],
        pricing: {
          [STALE]: { input: "$0.03", output: "$0.20", cache: "$0.004" },
          [COARSE]: { input: "$0.03", output: "$0.26", cache: "$0.0013" },
        },
      },
    ],
  });
  t.after(() => {
    server.close();
    closeSessionStore(s.dbPath);
    rmSync(home, { recursive: true, force: true });
  });

  const logged = [];
  const result = await refreshModelCatalogue({ home, pricingFile, door: { url }, log: (line) => logged.push(line) });

  // R1's producer half: the file the dropdown and the card read now carries the cache-read rate, because
  // cleanPriceEntry kept it out of the gateway's answer instead of dropping it.
  const written = JSON.parse(readFileSync(pricingFile, "utf8"));
  assert.equal(written.providers.openrouter[COARSE].cache, "$0.0013");
  assert.equal(written.providers.openrouter[STALE].cache, "$0.004");

  // R3's consumer half: the reply names the model the cache never carried, and shows both rates for the one
  // whose cached number is wrong, so a Settings press states the two limits instead of hiding them.
  assert.equal(result.rateGaps.checked, 3);
  const lines = result.rateGaps.lines;
  assert.ok(lines.some((l) => l.includes(MISSING) && l.includes("no rate for it at all")), lines.join(" | "));
  assert.ok(lines.some((l) => l.includes(STALE) && l.includes("$0.03 against $0.02 recorded")), lines.join(" | "));
  assert.equal(result.rateGaps.models.length, 3);
  // The comparison is in the log too, where a press with no page open still leaves a trace.
  assert.ok(logged.some((l) => l.includes("rates against the store")), logged.join("\n"));
});
