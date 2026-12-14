// What each model costs per million tokens, as this panel cached it.
//
// Two readers want these numbers and neither may reach through the other: the model menu
// (lib/hermes-models.js) decorates each row of the dropdown with them, and the card's readout
// (lib/session-usage.js) prices a session the gateway recorded no cost for. hermes-models already imports
// session-usage for the context window, so the reader moved down to this leaf module — both import it and
// neither imports the other.
//
// The strings stay exactly as the gateway formats them (`_apply_pricing` in hermes_cli/inventory.py reads
// OpenRouter's `pricing` block): "input" and "output" are "$x.xx" per Mtok, "free" for a zero rate, "?" when
// one side is unset. Only the point of use turns them into numbers, because the menu prints the gateway's
// own strings and the arithmetic needs per-million floats.
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// A JSON file read once, or null: both halves of this module's job need it, and neither may throw over a
// file that is absent or half-written.
export const readJson = (file) => {
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
  } catch {
    return null;
  }
};

// A router sentinel — the "-1000000" some endpoints serve to mean "not priced" — is not a price.
// Anything that is not a plain "$<digit>…" is refused, which also drops "$-1000000.00", "-1" and
// the gateway's own "?" marker, so a row keeps its bare id rather than advertising a negative rate.
export function cleanPrice(value) {
  const s = String(value ?? "").trim();
  if (!s) return "";
  if (s === "free") return s;
  if (!/^\$\d/.test(s)) return "";
  const n = Number(s.slice(1));
  return Number.isFinite(n) && n >= 0 ? s : "";
}

// Artificial Analysis' 0-10 rating, or "" when the model has not been benchmarked. The gateway
// already omits the field for an unrated model; this guard is what keeps a sentinel from becoming a
// rating if one ever reaches the file.
export function cleanCoding(value) {
  const s = String(value ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return "";
  const n = Number(s);
  return n > 0 && n <= 10 ? s : "";
}

// One model's row as the dropdown is allowed to show it: both prices and the rating, or nothing.
// A side that is unset renders as the gateway's own "?" only when the other side has a price.
//
// The cache-READ rate is kept when the inventory sends one, because the card's dollar fallback prices
// every cache read with it and nothing else in the repo knows the rate: without it the fallback prices a
// cache read at the fresh input rate, which measured 22.3x high on a 99.81%-cached prompt and 6.08x high
// over a session (docs/reports/session-cache-read-rate-2026-12-14.html). Its own string is kept, because
// the gateway widens precision below a cent per Mtok ("$0.0013"), so this loses nothing it was sent.
export function cleanPriceEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const input = cleanPrice(entry.input);
  const output = cleanPrice(entry.output);
  const coding = cleanCoding(entry.coding);
  if (!input && !output && !coding) return null;
  const row = {};
  if (input || output) {
    row.input = input || "?";
    row.output = output || "?";
    const cache = cleanPrice(entry.cache);
    if (cache) row.cache = cache;
  }
  if (coding) row.coding = coding;
  return row;
}

// What the dropdown reads, cleaned on the way in: a cache file written by an older build (or
// hand-edited) can never put a sentinel on the page.
export function readPricingCache(file) {
  const empty = { providers: {}, at: null, pricedCount: 0, ratedCount: 0, source: null };
  if (!file) return empty;
  const raw = readJson(file);
  if (!raw || typeof raw !== "object" || !raw.providers || typeof raw.providers !== "object") return empty;
  const providers = {};
  let pricedCount = 0;
  let ratedCount = 0;
  for (const [pid, rows] of Object.entries(raw.providers)) {
    if (!rows || typeof rows !== "object") continue;
    const clean = {};
    for (const [mid, entry] of Object.entries(rows)) {
      const row = cleanPriceEntry(entry);
      if (!row) continue;
      clean[mid] = row;
      pricedCount += 1;
      if (row.coding) ratedCount += 1;
    }
    if (Object.keys(clean).length) providers[pid] = clean;
  }
  const at = Number(raw.at);
  return {
    providers,
    at: Number.isFinite(at) && at > 0 ? at : null,
    pricedCount,
    ratedCount,
    source: typeof raw.url === "string" ? raw.url : null,
  };
}

// One model's per-million rates as numbers, for arithmetic. "free" is a real price of 0; "" and "?" are
// not prices at all, so a side that was never priced comes back null and the caller must say so rather
// than price it at zero.
export function pricePerMillion(value) {
  const clean = cleanPrice(value);
  if (!clean) return null;
  if (clean === "free") return 0;
  const n = Number(clean.slice(1));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// The one-line form the tooltip prints, so the reader can see the rates the figure was computed from.
// Matches the gateway's own shape above $1 ($10.00) and keeps a sub-dollar rate readable without a run of
// trailing zeros ($0.02, $0.002). Takes the per-million NUMBER, because that is what priceEntry hands out.
export function formatRate(perMillion) {
  if (perMillion === null || perMillion === undefined || !Number.isFinite(perMillion)) return "?";
  if (perMillion === 0) return "free";
  if (perMillion >= 1) return `$${perMillion.toFixed(2)}`;
  return `$${String(Number(perMillion.toFixed(5)))}`;
}

// The same, for the gateway's own strings ("$0.02" / "free" / "?" as read from the cache file).
export function formatPrice(value) {
  return formatRate(pricePerMillion(value));
}

// Every lookup answer, keyed by the cache object itself: a rebuilt cache is a new object and starts over,
// and a snapshot asks for the same handful of session models on every card.
const lookupCache = new WeakMap();

// What one model costs per million tokens, in numbers. The model id is matched exactly and
// case-insensitively, then by its bare name (a provider that lists "deepseek-v4.1-flash" where a session
// row says "deepseek/deepseek-v4.1-flash"), and the session's own billing provider is tried first so two
// providers serving the same id cannot silently swap rates.
export function priceEntry(cache, model, provider = null) {
  const id = String(model || "").trim();
  if (!cache || !id) return null;
  const bare = id.includes("/") ? id.slice(id.indexOf("/") + 1) : id;
  const key = `${id.toLowerCase()}|${String(provider || "").toLowerCase()}|${bare.toLowerCase()}`;
  let memo = lookupCache.get(cache);
  if (!memo) {
    memo = new Map();
    lookupCache.set(cache, memo);
  }
  if (memo.has(key)) return memo.get(key);
  const providers = cache.providers || {};
  const wanted = [id.toLowerCase(), bare.toLowerCase()];
  const order = [String(provider || "").toLowerCase(), ...Object.keys(providers).map((p) => p.toLowerCase())];
  let answer = null;
  for (const pid of order) {
    const rows = providers[pid];
    if (!rows) continue;
    for (const [mid, row] of Object.entries(rows)) {
      const lower = mid.toLowerCase();
      if (wanted.includes(lower) || (mid.includes("/") && wanted.includes(mid.slice(mid.indexOf("/") + 1).toLowerCase()))) {
        answer = {
          model: mid,
          provider: pid,
          input: pricePerMillion(row.input),
          output: pricePerMillion(row.output),
          // null means the cache holds no cache-read rate for this model: the caller must fall back to the
          // input rate and say so, never price a cache read at zero.
          cache: pricePerMillion(row.cache),
          // The cache's own strings, so a comparison can tell a rate that was rounded to the cent from one
          // that is simply wrong: "$0.03" cannot carry more than half a cent of truth.
          text: { input: cleanPrice(row.input), output: cleanPrice(row.output), cache: cleanPrice(row.cache) },
        };
        break;
      }
    }
    if (answer) break;
  }
  memo.set(key, answer);
  return answer;
}

// ---- the cache's rate against the rate the store recorded --------------------------------------
// The cache keeps the gateway's own two-decimal $/Mtok strings, so a true $0.026 arrives as "$0.03", and a
// model the gateway prices can be missing from the file entirely (gemini-3.7-flash has recorded cost in the
// store and no row in the cache). Neither is visible from inside the cache. `recorded` is what
// `recordedModelRates` derives from the store's own cost rows; this compares the pair and prints BOTH
// numbers, with the verdict the cache's own precision can support:
//
//   match    the cached string IS the recorded rate
//   rounded  the cached string is the recorded rate rounded to its own last digit ("$0.03" for $0.026)
//   stale    the difference is larger than that digit can explain: the cached rate is wrong, not coarse
//   absent   the cache holds no rate at all for a model the store priced
//   mixed    the store's own rows disagree with each other, so no rate is claimed from them
//
// A rate the store's rows cannot isolate comes back null and is skipped, never guessed: one row is one
// equation and cannot separate the input rate from the output rate.
const RATE_KEYS = ["input", "output", "cache"];
const RATE_LABEL = { input: "input", output: "output", cache: "cache read" };
// The most a two-decimal "$x.xx" can be out by: half of its last digit. A sub-cent rate arrives widened
// ("$0.0013"), and its step is half of THAT digit, so the bound follows the string it was sent.
const halfStep = (text) => {
  const clean = cleanPrice(text);
  if (!clean) return null;
  if (clean === "free") return 0;
  return 0.5 * 10 ** -((clean.split(".")[1] || "").length);
};
const usdText = (v) => (typeof v === "number" && Number.isFinite(v) ? `$${v.toFixed(2)}` : "no cost");

export function rateGaps(cache, recorded) {
  const rows = Array.isArray(recorded) ? recorded : [];
  const gaps = [];
  let rounded = 0;
  for (const r of rows) {
    const price = priceEntry(cache, r.model, r.provider);
    const entry = {
      model: r.model,
      provider: r.provider || null,
      missing: !price,
      rows: Number(r.rows) || 0,
      cost_usd: typeof r.cost_usd === "number" ? r.cost_usd : null,
      rates: [],
    };
    if (!price) {
      entry.verdict = "absent";
      gaps.push(entry);
      continue;
    }
    const mixed = typeof r.residual === "number" && r.residual > 0.02;
    for (const key of RATE_KEYS) {
      const want = r[key];
      if (want === null || want === undefined) continue;
      const have = price[key] === undefined ? null : price[key];
      const step = halfStep(price.text[key]);
      let verdict;
      if (have === null) verdict = "absent";
      else if (have === want) verdict = "match";
      else if (!mixed && step !== null && Math.abs(have - want) <= step * 1.000001) verdict = "rounded";
      else verdict = mixed ? "mixed" : "stale";
      if (verdict === "rounded") rounded += 1;
      entry.rates.push({
        rate: key,
        cached: have,
        recorded: want,
        pct: want > 0 ? Math.round((have / want - 1) * 1000) / 10 : null,
        verdict,
      });
    }
    entry.verdict = entry.rates.some((x) => x.verdict === "stale" || x.verdict === "mixed")
      ? "stale"
      : entry.rates.some((x) => x.verdict === "absent")
        ? "absent"
        : entry.rates.some((x) => x.verdict === "rounded")
          ? "rounded"
          : "match";
    if (entry.verdict !== "match") gaps.push(entry);
  }
  const checked = rows.length;
  return {
    checked,
    gaps,
    rounded,
    summary: checked
      ? gaps.length
        ? `${gaps.length} of ${checked} models the store priced disagree with the cache`
        : `every one of ${checked} models the store priced agrees with the cache`
      : "the store has no priced model rows to compare the cache against",
  };
}

// One gap as the sentence Settings prints under the model list. Both numbers are always on the line,
// because "the cache is coarse here" is only checkable if the reader can see what it should have been.
export function rateGapText(entry) {
  if (!entry) return "";
  const name = entry.provider ? `${entry.model} (${entry.provider})` : entry.model;
  if (entry.missing) {
    return `${name}: the store recorded ${usdText(entry.cost_usd)} over ${entry.rows} row${entry.rows === 1 ? "" : "s"}, and the cache has no rate for it at all`;
  }
  const bits = entry.rates
    .filter((x) => x.verdict !== "match")
    .map((x) => {
      const cached = x.cached === null ? "none cached" : formatRate(x.cached);
      const recorded = `${formatRate(x.recorded)} recorded`;
      if (x.verdict === "rounded") {
        return `${RATE_LABEL[x.rate]} ${cached} against ${recorded} (rounded to the cache's own last digit${x.pct === null ? "" : `, ${Math.abs(x.pct)}% ${x.pct > 0 ? "high" : "low"}`})`;
      }
      if (x.verdict === "absent") return `${RATE_LABEL[x.rate]} ${cached} against ${recorded}`;
      if (x.verdict === "mixed") return `${RATE_LABEL[x.rate]} ${cached} against ${recorded} (the store's rows for this model disagree with each other, so the rate is not firm)`;
      return `${RATE_LABEL[x.rate]} ${cached} against ${recorded} (${x.pct === null ? "wrong" : `${Math.abs(x.pct)}% ${x.pct > 0 ? "high" : "low"}`}, beyond what the cache's last digit can explain)`;
    });
  return `${name}: ${bits.length ? bits.join("; ") : "the cache agrees with the store"}`;
}

// ---- the committed OpenRouter snapshot, as the table's base layer ------------------------------
// `tools/openrouter-prices.py` asks OpenRouter for its public model list and Artificial Analysis for a
// 0-10 Intelligence Index, and writes `data/openrouter-model-prices.json`. That file is OPTIONAL, and it
// is NOT a second table: `menuPricing` folds it into the same per-provider rows the panel's own cache
// produces, and /api/models serves exactly one table. It is here because it supplies two things the cache
// cannot:
//   * a price for an OpenRouter model the gateway's inventory did not price, and
//   * a 0-10 benchmark rating. The gateway sends Artificial Analysis' coding index for some models and
//     nothing at all for the rest, and on this panel it has been absent for every row; the snapshot has
//     a rating for every model the benchmark has scored.
// A row the cache priced keeps the cache's price: that came from the gateway and is newer. The same rule
// holds field by field, so a priced-but-unrated row gains the snapshot's rating and nothing else.
export const SNAPSHOT_PATH = path.join(ROOT, "data", "openrouter-model-prices.json");
// The file describes ONE provider's public price list, so its rows are only ever applied to that provider.
// A Copilot row must never be decorated with an OpenRouter rate.
const SNAPSHOT_PROVIDER = "openrouter";

const finiteRate = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

// The snapshot → the same entry shape the cache's rows clean to. Numbers become the gateway's own
// strings here (`formatRate`), so the menu prints one format whichever layer the row came from.
function snapshotRows(parsed) {
  const byId = new Map();
  const byBare = new Map(); // the id without its vendor, for a panel id that drops the prefix
  for (const row of Array.isArray(parsed?.models) ? parsed.models : []) {
    const id = typeof row?.id === "string" ? row.id : "";
    if (!id) continue;
    const input = finiteRate(row.inputPerMillion);
    const output = finiteRate(row.outputPerMillion);
    const average = finiteRate(row.averagePerMillion);
    const rating = finiteRate(row.rating);
    const entry = {};
    if (input !== null || output !== null) {
      entry.input = formatRate(input);
      entry.output = formatRate(output);
      if (average !== null) entry.average = average;
      if (row.variablePricing === true) entry.variable = true;
    }
    if (rating !== null && rating > 0 && rating <= 10) {
      entry.rating = rating;
      entry.ratingSource = "intelligence"; // Artificial Analysis Intelligence Index, over ten
      if (row.ratingEstimated === true) entry.ratingEstimated = true;
    }
    // Nothing to say about this model: no price and no rating.
    if (!entry.input && typeof entry.rating !== "number") continue;
    byId.set(id, entry);
    const bare = id.includes("/") ? id.slice(id.lastIndexOf("/") + 1) : id;
    if (!byBare.has(bare)) byBare.set(bare, entry);
  }
  return {
    byId,
    byBare,
    at: typeof parsed?.generatedAt === "string" ? parsed.generatedAt : null,
    unit: parsed?.unit || "per 1M tokens",
    source: parsed?.source || null,
  };
}

// Read once per file version, the way the rest of this panel treats a generated file: the script rewrites
// the whole thing, so mtime+size identifies it. Absent is null — "no snapshot here", not an error.
let snapshotCache = { stamp: "", value: null };
export function readSnapshot(file = SNAPSHOT_PATH) {
  try {
    const st = statSync(file);
    const stamp = `${st.mtimeMs}:${st.size}`;
    if (stamp === snapshotCache.stamp) return snapshotCache.value;
    const value = snapshotRows(JSON.parse(readFileSync(file, "utf8")));
    snapshotCache = { stamp, value };
    return value;
  } catch {
    return null;
  }
}

// ---- the one table the menu reads --------------------------------------------------------------
// Provider slug → model id → the row the picker prints. This is the panel's answer to "what does this
// model cost and how good is it", and it is the only one: the page never reads either file, and no other
// module composes a second map. `cacheFile` is the panel's own copy of the gateway's inventory (rebuilt by
// Settings → Models & prices → Refresh models & prices, which re-fetches the list and rebuilds this from the
// same gateway answer); the snapshot fills the gaps it leaves, for its own provider only.
export function menuPricing({ cacheFile = null, providers = [], snapshotFile = SNAPSHOT_PATH } = {}) {
  const cache = readPricingCache(cacheFile);
  const snapshot = readSnapshot(snapshotFile);
  const table = {};
  let pricedCount = 0;
  let ratedCount = 0;
  let fromSnapshot = 0;
  for (const p of providers || []) {
    const pid = String(p?.id || "");
    if (!pid) continue;
    const cached = cache.providers[pid] || {};
    const snap = pid === SNAPSHOT_PROVIDER ? snapshot : null;
    const rows = {};
    for (const model of p?.models || []) {
      const id = String(model);
      const known = cached[id];
      const bare = id.includes("/") ? id.slice(id.lastIndexOf("/") + 1) : id;
      const extra = snap ? snap.byId.get(id) || snap.byBare.get(bare) : null;
      if (!known && !extra) continue;
      const row = {};
      // Price: the gateway's strings when it priced the model, the snapshot's numbers when it did not.
      const input = known ? cleanPrice(known.input) : "";
      const output = known ? cleanPrice(known.output) : "";
      if (input || output) {
        row.input = input || "?";
        row.output = output || "?";
        // The cache-read rate rides along, so a row's full price is one lookup: the menu prints only the
        // input/output pair, but the card's dollar fallback and the Settings rate check both need this one.
        if (known && cleanPrice(known.cache)) row.cache = cleanPrice(known.cache);
        const inRate = pricePerMillion(row.input);
        const outRate = pricePerMillion(row.output);
        if (inRate !== null && outRate !== null) row.average = Number(((inRate + outRate) / 2).toFixed(5));
      } else if (extra && (extra.input || extra.output)) {
        row.input = extra.input || "?";
        row.output = extra.output || "?";
        if (extra.average !== undefined) row.average = extra.average;
        if (extra.variable) row.variable = true;
      }
      // Rating: the gateway's coding index when it sent one, otherwise the snapshot's 0-10 benchmark.
      const coding = known ? cleanCoding(known.coding) : "";
      if (coding) {
        row.coding = coding;
      } else if (extra && typeof extra.rating === "number") {
        row.rating = extra.rating;
        row.ratingSource = extra.ratingSource;
        if (extra.ratingEstimated) row.ratingEstimated = true;
      }
      // A row with no price and no rating says nothing the id does not; leave it out rather than print an
      // empty pair of columns for it.
      if (!row.input && !row.coding && typeof row.rating !== "number") continue;
      rows[id] = row;
      if (row.input || row.output) pricedCount += 1;
      if (row.coding || typeof row.rating === "number") ratedCount += 1;
      if ((!input && !output && extra) || (!coding && extra && typeof extra.rating === "number")) fromSnapshot += 1;
    }
    if (Object.keys(rows).length) table[pid] = rows;
  }
  return {
    providers: table,
    at: cache.at,
    // readPricingCache names this `source` (the URL the cache was built from); serving it as `url` above
    // was a key that no longer exists, so /api/models' pricingSource was always absent.
    url: cache.source,
    unit: "per 1M tokens",
    pricedCount,
    ratedCount,
    fromSnapshot,
    snapshotAt: snapshot?.at || null,
    snapshotSource: snapshot?.source || null,
  };
}
