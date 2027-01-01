// The card's readout, read from the store instead of from the run stream.
//
// The gateway only publishes a `run.usage` event from the path where it owns an agent object; on this
// box runs execute through the durable-admission path, which has no agent, so those events never
// arrive and the strip stayed empty. The numbers are written anyway — the agent records them on its
// session row — so they are read back here:
//
//   cache hit   cache_read_tokens / (input + cache_read + cache_write)   exact, the CLI's formula
//   context     _usage_anchor.prompt_tokens of the LAST api call         exact
//   context max context_length for the model from the OpenRouter catalog  exact, when the model is there
//   compactions a message flagged _compressed_summary=1 IS a compaction summary       exact
//               (messages.compacted is a different thing: it marks absorbed MESSAGES, 927 in one session
//               here, so it is never used for this figure)
//   t/s         the turn's output tokens over its generation time        ESTIMATED (see below)
//   tokens in/out  the session row's cumulative counters                 exact, and CUMULATIVE - see below
//   dollars     the store's own recorded cost per model, or the panel's cached per-million prices when the
//               store recorded none                                          measured, or ESTIMATED (see below)
//
// A figure with nothing behind it is omitted, never defaulted to 0: a 0% that was never measured reads
// as a measurement.
//
// WHY THE TOKEN COUNTS ARE THE SESSION'S OWN ROW AND NOT THE CONTEXT FIGURE. A compaction replaces the
// transcript with a summary, so context occupancy legitimately falls off a cliff mid-session — and a figure
// derived from it would read as "less spent", or reset outright. `sessions.input_tokens` / `output_tokens`
// are cumulative counters for the session (the agent adds every API call's share to them and never rewinds
// them for a compaction), so they keep rising across compaction and are re-read from the store after a panel
// restart. They are NOT how full the context is; that is the `context` figure above, and the two disagree on
// purpose. `_usage_anchor.prompt_tokens` is the per-call occupancy; `input_tokens` is every uncached prompt
// token this session has ever spent, with cache reads counted separately in `cache_read_tokens`.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { formatRate, priceEntry, readPricingCache } from "./model-prices.js";

// ONE READ-ONLY CONNECTION PER STORE, kept for the process's life.
//
// Opening the 7.35 GB store measured 0.3-413.6 ms and closing it again on every card read; a snapshot asks
// for every card at once, so that open/close pair was the cost, not the 1-90 ms query. The handle is read-only
// and the store is WAL, so a reader sees committed rows without blocking the gateway's writer.
//
// A failed read drops the handle and tries once on a fresh one: a store that was rolled away or a schema the
// old handle cannot see is the one case a long-lived connection must not keep. Tests (and a store swap) call
// closeSessionStore() so Windows can delete the file.
const storeHandles = new Map(); // dbPath -> DatabaseSync

function storeHandle(dbPath) {
  let db = storeHandles.get(dbPath);
  if (db) return db;
  db = new DatabaseSync(dbPath, { readOnly: true });
  storeHandles.set(dbPath, db);
  return db;
}

function withStore(dbPath, fn) {
  try {
    return fn(storeHandle(dbPath));
  } catch {
    closeSessionStore(dbPath);
    return fn(storeHandle(dbPath));
  }
}

export function closeSessionStore(dbPath) {
  const db = storeHandles.get(dbPath);
  if (!db) return;
  storeHandles.delete(dbPath);
  try {
    db.close();
  } catch {
    /* already closed */
  }
}

// A turn's final numbers land when it settles. Clearing the cached row at that moment lets the next read be the
// final one without forcing maxAgeMs 0 on every later snapshot (which re-read every settled card each tick).
export function forgetSessionUsage(sessionId) {
  if (!sessionId) return;
  rowCache.delete(String(sessionId));
  compactionCache.delete(String(sessionId));
}

// Two small caches: the catalog is a 1.4k-entry JSON, and a snapshot asks for every card at once.
let catalog = { path: null, mtimeMs: 0, byModel: new Map() };
let rowCache = new Map(); // sessionId -> { at, row }

// The compaction count walks every message row of the session (17,201 rows / 56 compactions on the biggest
// session: 104-183 ms, 4.9 s cold). It changes only when a compaction happens, so it gets its own 60 s cache
// across row refreshes: the readout can lag a compaction by a minute, the event loop cannot pay that scan
// every 3 s. A settle clears it with the row — that session will not compact again.
const COMPACTION_TTL_MS = 60_000;
const COMPACTION_CAP = 4000;
const compactionCache = new Map(); // sessionId -> { at, n }

function compactionCount(db, sessionId, now) {
  const hit = compactionCache.get(sessionId);
  if (hit && now - hit.at < COMPACTION_TTL_MS) return hit.n;
  let n = null;
  try {
    // Each compaction writes exactly one summary message and flags it. Counting flagged messages counts
    // events; counting messages.compacted would count what those events absorbed.
    n = db.prepare("select count(*) as n from messages where session_id = ? and _compressed_summary = 1").get(sessionId)?.n ?? 0;
  } catch {
    return null; // older store without the column: the figure is omitted, not guessed
  }
  if (compactionCache.size >= COMPACTION_CAP) compactionCache.delete(compactionCache.keys().next().value);
  compactionCache.set(sessionId, { at: now, n });
  return n;
}

export function modelContextLength(model, catalogPath) {
  if (!model || !catalogPath || !existsSync(catalogPath)) return null;
  try {
    const st = statSync(catalogPath);
    if (catalog.path !== catalogPath || catalog.mtimeMs !== st.mtimeMs) {
      const raw = JSON.parse(readFileSync(catalogPath, "utf8"));
      const byModel = new Map();
      for (const [id, meta] of Object.entries(raw || {})) {
        const len = meta && meta.context_length;
        if (typeof len === "number" && len > 0) byModel.set(id.toLowerCase(), len);
      }
      catalog = { path: catalogPath, mtimeMs: st.mtimeMs, byModel };
    }
    const key = String(model).toLowerCase();
    return catalog.byModel.get(key) ?? catalog.byModel.get(key.replace(/^[^/]+\//, "")) ?? null;
  } catch {
    return null;
  }
}

// The panel's own price cache (`model-prices.json`, beside the job store), read the same way and for the
// same reason as the catalog above: the readout prices a session the store recorded no cost for, it asks
// once per card per snapshot, and it may never wait on a network call. Keyed by path+mtime, so the Settings
// refresh (which rewrites the file) is picked up on the next read without a restart.
let priceCache = { path: null, mtimeMs: 0, cache: { providers: {} } };
export function modelPrices(pricingPath) {
  if (!pricingPath || !existsSync(pricingPath)) return { providers: {} };
  try {
    const st = statSync(pricingPath);
    if (priceCache.path !== pricingPath || priceCache.mtimeMs !== st.mtimeMs) {
      priceCache = { path: pricingPath, mtimeMs: st.mtimeMs, cache: readPricingCache(pricingPath) };
    }
    return priceCache.cache;
  } catch {
    return { providers: {} };
  }
}

// id -> { title, at } for every session. `title` is the name Hermes gave it (auto-named from the first
// prompt, or set with /title); `at` is when it was last used, in ms - `last_activity_at` is null for one-shot
// `hermes chat -q` sessions on this build, so it falls back to the newest message. Read in one query and
// cached, because a job summary asks for it on every event.
let indexCache = { path: null, at: 0, byId: new Map() };
export function sessionIndex({ dbPath, maxAgeMs = 60_000 } = {}) {
  if (!dbPath) return new Map();
  // THE CACHE IS ASKED FIRST. `jobs.list()` summarises every job and each summary asks for a session's title, so this
  // ran an `existsSync` per job per list - measured 2026-11-25 at 1.1s of every 25s on an idle board, all of it stats
  // of one file whose answer was already in memory. A cached answer does not need the disk to confirm it.
  //
  // AND AN ABSENT STORE IS AN ANSWER TOO (queue row 1692). The byId.size half of this test meant that a panel whose
  // Hermes store does not exist - every sandbox, and a box that has not run a gateway yet - never cached anything and
  // stat'd the file once per job per list: measured on a live-size board, 1,282 ms of one board pass was these stats.
  // The empty map is cached under the same clock as a full one, so a card's title is answered from it and the next
  // look at the disk is at most maxAgeMs later (60 s here, 15 s on the title fallback below) - a store that appears
  // after the boot is picked up by that fallback, not never.
  if (indexCache.path === dbPath && Date.now() - indexCache.at < maxAgeMs) return indexCache.byId;
  if (!existsSync(dbPath)) {
    indexCache = { path: dbPath, at: Date.now(), byId: new Map() };
    return indexCache.byId;
  }
  const byId = new Map();
  try {
    withStore(dbPath, (db) => {
      const sql =
        "select s.id, s.title, coalesce(s.last_activity_at, " +
        "(select max(m.timestamp) from messages m where m.session_id = s.id)) as at from sessions s";
      for (const r of db.prepare(sql).all()) {
        const at = Number(r.at) * 1000;
        byId.set(r.id, { title: r.title || null, at: Number.isFinite(at) && at > 0 ? at : null });
      }
    });
  } catch {
    return indexCache.byId;
  }
  indexCache = { path: dbPath, at: Date.now(), byId };
  return byId;
}

// One session's usage, straight from the store. Returns null when the session is not there (a card
// rebuilt from a run the panel watched but whose session row the gateway has since rolled away).
export function sessionUsage(sessionId, { dbPath, catalogPath, maxAgeMs = 3000, now = Date.now() } = {}) {
  if (!sessionId || !dbPath || !existsSync(dbPath)) return null;
  const hit = rowCache.get(sessionId);
  if (hit && now - hit.at < maxAgeMs) return hit.row;
  let row = null;
  try {
    row = withStore(dbPath, (db) => {
      const s = db
        .prepare(
          "select input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, api_call_count, model, model_config, message_count, " +
            "billing_provider, estimated_cost_usd, actual_cost_usd, cost_status, cost_source from sessions where id = ?",
        )
        .get(sessionId);
      if (s) {
        let anchor = null;
        try {
          anchor = JSON.parse(s.model_config || "{}")?._usage_anchor?.prompt_tokens ?? null;
        } catch {
          /* a model_config the gateway wrote in another shape: fall back to the counters */
        }
        // A 60 s cache: the count only changes at a compaction, and the scan is a full pass over the session's
        // messages (see compactionCount above).
        const compactions = compactionCount(db, sessionId, now);
        // The same counters, split the way the gateway splits them: one row per model per task. Only the
        // session's OWN task ("") is used, because that is exactly the set of rows the session's counters are
        // made of — verified against this store, where sum(rows where task='') equals the session row's
        // input/output/cache_read counters for every one of the 203 sessions that have any, to the token.
        // The other tasks (background_review, compression, approval, title_generation) are real spend, but it
        // is spend the counters beside them do not include, so folding it into the dollar figure would make
        // the two disagree on the same line. Their recorded cost is carried separately (see `other_cost_usd`).
        let models = [];
        let otherCost = null;
        try {
          const rows = db
            .prepare(
              "select model, billing_provider, task, api_call_count, input_tokens, output_tokens, cache_read_tokens, " +
                "cache_write_tokens, estimated_cost_usd, actual_cost_usd, cost_status, cost_source " +
                "from session_model_usage where session_id = ? order by model, task",
            )
            .all(sessionId);
          for (const r of rows) {
            if (r.task === "") {
              models.push({
                model: r.model || null,
                provider: r.billing_provider || null,
                api_call_count: num(r.api_call_count),
                input_tokens: num(r.input_tokens),
                output_tokens: num(r.output_tokens),
                cache_read_tokens: num(r.cache_read_tokens),
                cache_write_tokens: num(r.cache_write_tokens),
                estimated_cost_usd: num(r.estimated_cost_usd),
                actual_cost_usd: num(r.actual_cost_usd),
                cost_status: r.cost_status || null,
                cost_source: r.cost_source || null,
              });
              continue;
            }
            const recorded = recordedCost(r);
            if (recorded) otherCost = Math.round(((otherCost || 0) + recorded.usd) * 1e9) / 1e9;
          }
        } catch {
          /* a store without the per-model table: the readout still has the session's own counters */
        }
        return {
          input_tokens: num(s.input_tokens),
          output_tokens: num(s.output_tokens),
          cache_read_tokens: num(s.cache_read_tokens),
          cache_write_tokens: num(s.cache_write_tokens),
          api_call_count: num(s.api_call_count),
          message_count: num(s.message_count),
          model: s.model || null,
          billing_provider: s.billing_provider || null,
          anchor_prompt_tokens: num(anchor),
          compactions: num(compactions),
          // What the store itself says this session cost. Kept whole (not folded into a number) so the
          // readout can say whose figure it is showing and on what the model was billed.
          cost: {
            estimated_cost_usd: num(s.estimated_cost_usd),
            actual_cost_usd: num(s.actual_cost_usd),
            cost_status: s.cost_status || null,
            cost_source: s.cost_source || null,
          },
          models,
          other_cost_usd: otherCost,
        };
      }
      return null;
    });
  } catch {
    row = null;
  }
  // A miss is cached briefly, not for the full window: the row is written while a turn is still going,
  // and a miss remembered for three seconds blanked the strip on a card that had numbers a moment later.
  rowCache.set(sessionId, { at: row ? now : now - maxAgeMs + 400, row });
  return row;
}

function num(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

// ---- the rate the store itself recorded for one model -----------------------------------------
// The panel's price cache keeps the gateway's two-decimal strings, so a true $0.026 arrives as "$0.03", and a
// model the gateway prices can be missing from the cache entirely (gemini-3.7-flash: the store recorded
// $0.753890625 for it and the cache has no row). Neither is visible from inside the cache, so the Settings
// refresh asks the store what it actually charged, and lib/model-prices.js compares the pair.
//
// The store records COST per model, never rates, so a rate has to be derived. One row is one equation, so a
// pair of rows that read no cache solves input and output together, and a row that did read a cache then
// solves the cache-read rate against those two. Pairs are solved only over the model's NEWEST rows and the
// median answer is taken, because a model's price changes over time: the panel-assistant deepseek row has
// accumulated since 11-03 and implies $0.1432/Mtok against today's $0.026, so a fit over the whole table
// would report a rate this box has not charged for months.
const RATE_ROWS = 60; // the newest priced rows per model: enough pairs for a median, few enough to stay recent
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};
const rate9 = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v * 1e9) / 1e9 : null);

// Pure, so the arithmetic can be exercised without a store: rows of {input, output, cache_read, cache_write,
// cost_usd}. Returns {input, output, cache, pairs, fresh, cache_rows, residual}; a rate the rows cannot
// isolate is null, never guessed.
export function deriveModelRates(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const fresh = [];
  const cached = [];
  for (const r of list) {
    const cost = Number(r.cost_usd);
    const input = Number(r.input_tokens) || 0;
    const output = Number(r.output_tokens) || 0;
    const cacheRead = Number(r.cache_read_tokens) || 0;
    const cacheWrite = Number(r.cache_write_tokens) || 0;
    if (!Number.isFinite(cost) || cost <= 0) continue;
    if (!input && !output && !cacheRead && !cacheWrite) continue;
    const one = { input, output, cacheRead, cacheWrite, micro: cost * 1e6 };
    if (!cacheRead && !cacheWrite && input > 0 && output > 0) fresh.push(one);
    if (!cacheWrite) cached.push(one);
  }
  const pairs = [];
  for (let i = 0; i < fresh.length; i += 1) {
    for (let j = i + 1; j < fresh.length; j += 1) {
      const a = fresh[i];
      const b = fresh[j];
      const det = a.input * b.output - b.input * a.output;
      // Two rows that spent their tokens at the same ratio are one equation twice: no pair to read.
      if (Math.abs(det) / Math.max(a.input * b.output, b.input * a.output, 1) < 1e-3) continue;
      const input = (a.micro * b.output - b.micro * a.output) / det;
      const output = (a.input * b.micro - b.input * a.micro) / det;
      if (input < 0 || output < 0) continue;
      pairs.push({ input, output });
    }
  }
  if (!pairs.length) return { input: null, output: null, cache: null, pairs: 0, fresh: fresh.length, cache_rows: 0, residual: null };
  const input = median(pairs.map((p) => p.input));
  const output = median(pairs.map((p) => p.output));
  // How far the median pair is out on the rows it came from: a model whose price moved inside the window
  // has no single rate, and the comparison must not call the cache wrong on the strength of a bad fit.
  const residual = fresh.length ? median(fresh.map((r) => Math.abs(r.micro - (r.input * input + r.output * output)) / r.micro)) : null;
  const cacheRates = [];
  for (const r of cached) {
    if (!r.cacheRead) continue;
    const implied = (r.micro - r.input * input - r.output * output) / r.cacheRead;
    if (implied >= 0 && implied <= input) cacheRates.push(implied); // a cache read above the input rate is not this rate
  }
  return {
    input: rate9(input),
    output: rate9(output),
    cache: cacheRates.length ? rate9(median(cacheRates)) : null,
    pairs: pairs.length,
    fresh: fresh.length,
    cache_rows: cacheRates.length,
    residual: rate9(residual),
  };
}

// Every model the store recorded a cost for, with the rate its own rows imply. Read-only and one query per
// model: the model list is short (this box: two) and the row window is capped, so a press can afford it and
// a board read never calls it.
export function recordedModelRates({ dbPath, maxRows = RATE_ROWS } = {}) {
  if (!dbPath || !existsSync(dbPath)) return [];
  try {
    return withStore(dbPath, (db) => {
      const COST = "case when actual_cost_usd > 0 then actual_cost_usd else estimated_cost_usd end";
      let groups = [];
      try {
        groups = db
          .prepare(
            `select model, coalesce(billing_provider, '') as provider, count(*) as n, sum(${COST}) as cost ` +
              `from session_model_usage where ${COST} > 0 group by model, coalesce(billing_provider, '')`,
          )
          .all();
      } catch {
        return []; // a store without the per-model table: nothing to compare
      }
      const out = [];
      for (const g of groups) {
        if (!g.model) continue;
        const rows = db
          .prepare(
            `select input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, ${COST} as cost_usd from session_model_usage ` +
              `where model = ? and coalesce(billing_provider, '') = ? and ${COST} > 0 ` +
              `and coalesce(input_tokens, 0) + coalesce(output_tokens, 0) + coalesce(cache_read_tokens, 0) + coalesce(cache_write_tokens, 0) > 0 ` +
              `order by coalesce(last_seen, first_seen, 0) desc limit ?`,
          )
          .all(g.model, g.provider || "", Math.max(2, Math.min(400, Number(maxRows) || RATE_ROWS)));
        const rates = deriveModelRates(rows);
        out.push({
          model: g.model,
          provider: g.provider || null,
          rows: Number(g.n) || 0,
          cost_usd: Number.isFinite(g.cost) ? Math.round(g.cost * 1e9) / 1e9 : null,
          ...rates,
        });
      }
      return out.sort((a, b) => (b.cost_usd || 0) - (a.cost_usd || 0));
    });
  } catch {
    return [];
  }
}

// ---- what the session has cost ---------------------------------------------------------------
// Two prices exist for a session and they are not interchangeable:
//
//   the store's own   `estimated_cost_usd` / `actual_cost_usd` with `cost_status` and `cost_source`, written
//                     per session AND per session+model+task row. What the provider's billing model says,
//                     which is the only figure that knows about cache-read rates and any discount.
//   the panel's copy  "$x.xx" per Mtok in and out, plus the cache-read rate when the gateway sent one, from
//                     the model inventory the Settings refresh caches. A fallback, and an estimate: its rates
//                     are the gateway's own rounding of the true ones, which the Settings press measures.
//
// So the recorded figure wins wherever it exists, and the arithmetic is only used where it does not. Which one
// is on screen is never left to the reader to guess: `basis` names it and `note` spells it out for the tooltip.
//
// `measured` distinguishes a figure that is not an estimate (billed, or a real recorded price) from one that
// is, because the readout prints `~` in front of the second kind and nothing in front of the first.
function centsRounded(v) {
  return Math.round(v * 1e6) / 1e6; // a millionth of a dollar: enough to keep 7.5802M × $0.02/M exact
}

function recordedCost(r) {
  if (!r) return null;
  const actual = num(r.actual_cost_usd);
  const estimated = num(r.estimated_cost_usd);
  const status = String(r.cost_status || "").trim().toLowerCase();
  if (actual !== null && actual > 0) {
    return { usd: actual, measured: true, kind: "record", status: status || "actual", source: r.cost_source || null };
  }
  if (estimated !== null && estimated > 0) {
    return { usd: estimated, measured: false, kind: "record", status: status || "estimated", source: r.cost_source || null };
  }
  // A recorded ZERO is a price only when the gateway says it priced the row — a model that is genuinely free.
  // cost_status "unknown" is the gateway saying it could not price it, and the row must then fall through to
  // the panel's copy rather than claim the session cost nothing.
  if (estimated === 0 && (status === "estimated" || status === "actual")) {
    return { usd: 0, measured: status === "actual", kind: "record", status, source: r.cost_source || null };
  }
  return null;
}

// The arithmetic half: counts × the panel's cached per-million prices. The copy the panel keeps carries an
// input rate, an output rate and, when the inventory sent one, a CACHE-READ rate. A cache read is priced at
// that rate; only when it is absent does the read fall back to the INPUT rate, which measured 22.3x high on
// a 99.81%-cached prompt and 6.08x high over a session, and the tooltip says which of the two happened.
// A cache WRITE has no rate of its own in the inventory, so it stays at the input rate and is named too.
// A side whose tokens are non-zero but has no price makes the whole figure null rather than a partial sum:
// half a bill presented as the bill is worse than no bill.
function panelCost(counts, price) {
  if (!price) return null;
  const input = counts.input_tokens || 0;
  const cacheRead = counts.cache_read_tokens || 0;
  const cacheWrite = counts.cache_write_tokens || 0;
  const output = counts.output_tokens || 0;
  if ((input || cacheRead || cacheWrite) && price.input === null) return null;
  if (output && price.output === null) return null;
  if (!input && !cacheRead && !cacheWrite && !output) return null;
  const hasCacheRate = price.cache !== null && price.cache !== undefined;
  const cacheRate = hasCacheRate ? price.cache : price.input;
  const inUsd = ((input + cacheWrite) * price.input) / 1e6;
  const cacheUsd = (cacheRead * cacheRate) / 1e6;
  const outUsd = (output * price.output) / 1e6;
  return {
    usd: centsRounded(inUsd + cacheUsd + outUsd),
    measured: false,
    kind: "panel",
    cache_read_at_input: cacheRead > 0 && !hasCacheRate,
    cache_write_at_input: cacheWrite > 0,
    input_usd: centsRounded(inUsd),
    cache_usd: centsRounded(cacheUsd),
    output_usd: centsRounded(outUsd),
    price,
  };
}

function tokensOf(r) {
  return (r.input_tokens || 0) + (r.output_tokens || 0) + (r.cache_read_tokens || 0) + (r.cache_write_tokens || 0);
}

const modelList = (names) => [...new Set(names.filter(Boolean))].join(", ");

// How the tooltip describes a figure computed from the panel's copy: the rates it used, including the
// cache-read rate when the cache has one, and the one guess left when it does not.
function priceNote(what, price, { cacheReadAtInput = false, cacheWriteAtInput = false } = {}) {
  const cacheRate =
    price.cache === null || price.cache === undefined ? "" : ` / ${formatRate(price.cache)} cache read`;
  return (
    `${what} (${formatRate(price.input)} in / ${formatRate(price.output)} out${cacheRate} per Mtok` +
    `${cacheReadAtInput ? ", cache reads priced as input" : ""}${cacheWriteAtInput ? ", cache writes priced as input" : ""})`
  );
}

// What this session has cost, and whose figure it is. Pure: the caller hands it the session's row as read
// above plus the panel's parsed price cache, so the arithmetic can be checked without a store.
//
// Order, and why:
//   1. one row per model for the session's own turns — the counters the card prints ARE these rows summed,
//      so the dollars and the counts are two readings of one thing, and a session that changed models
//      mid-way is priced by each model's own recorded cost (or, failing that, its own price) instead of
//      being approximated at whatever model it happens to be on now.
//   2. the session row's own recorded cost, when some model row had no record to use.
//   3. nothing. A session with no per-model cost and no record is NEVER priced at the model it is on now:
//      that rate belongs to whichever model ran the tokens, and the same history priced at a different pick
//      measured $70.59 on deepseek and $1,747.06 on gemini-3.8-flash (24.75x on tokens nobody spent twice).
// Nothing priced at all -> `usd: null` and a note saying which model, so the readout prints the counts and no
// dollar figure rather than a zero.
export function sessionCost(s, pricing) {
  if (!s) return null;
  const rows = (s.models || []).filter((r) => tokensOf(r) > 0);
  const unpriced = [];
  if (rows.length) {
    const parts = rows.map((r) => ({ model: r.model, cost: recordedCost(r) || panelCost(r, priceEntry(pricing, r.model, r.provider)) }));
    for (const p of parts) if (!p.cost) unpriced.push(p.model);
    if (!unpriced.length) {
      const usd = centsRounded(parts.reduce((n, p) => n + p.cost.usd, 0));
      const multi = new Set(rows.map((r) => r.model)).size > 1;
      const fromPanel = parts.filter((p) => p.cost.kind === "panel");
      const estimatedParts = parts.filter((p) => p.cost.kind === "record" && !p.cost.measured);
      const billedParts = parts.filter((p) => p.cost.kind === "record" && p.cost.measured);
      const measured = parts.every((p) => p.cost.measured);
      const bits = [];
      if (fromPanel.length) {
        bits.push(priceNote(`the panel's cached prices for ${modelList(fromPanel.map((p) => p.model))}`, fromPanel[0].cost.price, {
          cacheReadAtInput: fromPanel[0].cost.cache_read_at_input,
          cacheWriteAtInput: fromPanel[0].cost.cache_write_at_input,
        }));
      }
      if (billedParts.length) {
        const sources = modelList(billedParts.map((p) => p.cost.source));
        bits.push(`what was actually billed for ${modelList(billedParts.map((p) => p.model))}${sources ? ` (${sources})` : ""}`);
      }
      if (estimatedParts.length) {
        const sources = modelList(estimatedParts.map((p) => p.cost.source));
        bits.push(`the gateway's own recorded estimate${sources ? ` (${sources})` : ""}`);
      }
      return {
        usd,
        measured,
        basis: fromPanel.length && !estimatedParts.length && !billedParts.length ? "panel-models" : multi ? "per-model" : "record",
        models: rows.length,
        note: (multi ? `each of this session's ${rows.length} models priced on its own — ` : "") + (bits.length ? bits.join(" and ") : "this session's model-by-model record"),
        multi,
      };
    }
  }
  const rec = recordedCost(s.cost);
  if (rec) {
    return {
      usd: rec.usd,
      measured: rec.measured,
      basis: "record",
      models: rows.length,
      note:
        (rec.status === "actual" ? "what was actually billed for this session" : "the gateway's own recorded estimate for this session") +
        `${rec.source ? ` (${rec.source})` : ""}`,
      multi: false,
    };
  }
  // No per-model cost and no session record: the only rate left in reach is the one for the model the session
  // is on NOW, and that model is a pick, not evidence. A session whose counters are not zero has a history
  // another model may have spent, so it gets no figure and a note that names the model instead.
  if (!rows.length && tokensOf(s) > 0) {
    return {
      usd: null,
      measured: false,
      basis: "none",
      models: 0,
      multi: false,
      note: `no dollar figure: the store kept no per-model cost for this session's ${String(tokensOf(s)).replace(
        /\B(?=(\d{3})+(?!\d))/g,
        ",",
      )} tokens, and the only rate left to price them at is ${modelList([s.model]) || "the model it is on now"}, the model it is on now - a model pick moves that number 24.75x`,
    };
  }
  return {
    usd: null,
    measured: false,
    basis: "none",
    models: rows.length,
    multi: new Set(rows.map((r) => r.model)).size > 1,
    note: unpriced.length
      ? `no dollar figure: ${modelList(unpriced)} ${unpriced.length === 1 ? "has" : "have"} no price in the panel's copy - Settings > Gateway > Models & prices rebuilds it`
      : `no dollar figure: the store recorded no cost for this session and ${modelList([s.model]) || "its model"} has no price in the panel's copy`,
  };
}

// The strip's fields. `turn` is the run's own usage ({output}) and `seconds` its wall clock, because
// throughput is a property of THIS turn while cache and context are properties of the session.
export function usageStats(sessionId, { turn, seconds, toolSeconds = 0, dbPath, catalogPath, pricingPath = null, maxAgeMs = 3000 } = {}) {
  const s = sessionUsage(sessionId, { dbPath, catalogPath, maxAgeMs });
  if (!s) return null;
  const out = {};
  const prompt = (s.input_tokens || 0) + (s.cache_read_tokens || 0) + (s.cache_write_tokens || 0);
  if (prompt > 0 && (s.cache_read_tokens || 0) > 0) {
    out.cache_hit_pct = Math.round(Math.min(100, ((s.cache_read_tokens || 0) / prompt) * 100) * 10) / 10;
  }
  const used = s.anchor_prompt_tokens || (prompt > 0 ? prompt : null);
  if (s.compactions !== null) out.compressions = s.compactions;
  // What this session has spent, in tokens and in dollars. Both are cumulative for the session (the store's
  // own counters, summed from the session's per-model rows), which is the whole point: the context figure
  // beside them falls when the transcript is compacted, and these two must not. They live in the job summary
  // the server builds, so they also come back the same after a panel restart — the page holds nothing but
  // what the server last read out of the store.
  if (s.input_tokens !== null || s.output_tokens !== null) {
    out.input_tokens = s.input_tokens || 0;
    out.output_tokens = s.output_tokens || 0;
    if (s.cache_read_tokens) out.cache_read_tokens = s.cache_read_tokens;
    if (s.cache_write_tokens) out.cache_write_tokens = s.cache_write_tokens;
  }
  const cost = sessionCost(s, modelPrices(pricingPath));
  if (cost) {
    out.cost_usd = cost.usd; // null = nothing could price it: the readout then prints no figure at all
    out.cost_estimated = !cost.measured; // the `~` on the readout, and the only difference between the two
    out.cost_basis = cost.basis; // 'per-model' | 'record' | 'panel-models' | 'none'
    out.cost_note = cost.note; // the tooltip's sentence: which figure the reader is looking at
    out.cost_models = cost.models;
    if (cost.multi) out.cost_multi = true;
    // Spend the session's own counters do not include (background review, compaction, approvals), recorded
    // by the store and reported separately so the dollars never silently disagree with the counts above.
    if (s.other_cost_usd) out.cost_other_usd = s.other_cost_usd;
  }
  if (used) {
    out.context_used = used;
    const max = modelContextLength(s.model, catalogPath);
    if (max) {
      out.context_max = max;
      out.context_percent = Math.round((used / max) * 1000) / 10;
    }
  }
  // Throughput and latency are the one pair the store does not record: there is no per-call duration
  // in it. They are computed over the turn's wall clock minus the time its tools were running, and
  // flagged so the card can say they are an estimate rather than a measurement.
  const output = num(turn && turn.output);
  const wall = num(seconds);
  if (output !== null && wall !== null && wall > 0) {
    const generating = Math.max(0.2, wall - Math.max(0, num(toolSeconds) || 0));
    if (output > 0) {
      out.avg_tps = Math.round((output / generating) * 10) / 10;
      out.tps_estimated = true;
    }
    if (s.api_call_count) {
      out.avg_latency_s = Math.round((generating / s.api_call_count) * 10) / 10;
      out.latency_estimated = true;
    }
  }
  return Object.keys(out).length ? out : null;
}

// Tool time from the console lines: the only record of how long the model was NOT generating.
//
// Three shapes have to be handled, because none of them is complete on its own:
//   "  ↳ terminal · 1.40s"   a printed duration (older streams)
//   kind "tool" / "tool-out" a start and an end with timestamps but no duration
//   kind "tool" with no end  a tool still running
//
// A running tool used to count as generation time: a turn parked in `sleep 120` looked like a model
// that had been thinking for two minutes, throughput decayed toward 1 t/s and latency climbed past a
// minute. And once it finished, its time vanished instead, so the settled card disagreed with the live
// one. Both are handled here: completed tools count end-minus-start, the in-flight one counts to `now`.
export function toolSecondsFromLines(lines, { now = Date.now() } = {}) {
  let total = 0;
  const starts = [];
  for (const l of lines || []) {
    const text = String(l && l.text ? l.text : "");
    const printed = /↳\s+\S+\s+·\s+([\d.]+)s/.exec(text);
    if (l && l.kind === "tool") {
      starts.push(Number(l.at) || 0);
      continue;
    }
    if (l && l.kind === "tool-out") {
      const begin = starts.shift() || 0;
      if (printed) total += Number(printed[1]) || 0;
      else if (begin) total += Math.max(0, ((Number(l.at) || begin) - begin) / 1000);
      continue;
    }
    // A duration printed on a line that is not a tool-out: the stream's own measurement, take it as-is.
    if (printed && !(l && l.kind === "tool")) total += Number(printed[1]) || 0;
  }
  for (const begin of starts) if (begin) total += Math.max(0, (now - begin) / 1000);
  return total;
}

export function clearUsageCache() {
  rowCache = new Map();
  catalog = { path: null, mtimeMs: 0, byModel: new Map() };
  priceCache = { path: null, mtimeMs: 0, cache: { providers: {} } };
}

// ---- what each session has already spent (queue row 1331) --------------------------------------
//
// A task card's dollar total is drawn from the figures the job records carry, and each of those figures is read
// out of the gateway's store by SESSION ID. So the moment the sessions behind a card are cleaned up or detached,
// the figures go with them and the card reads as if it had never cost anything - the reader watched three settled
// cards lose their chips that way. This file is the record that outlives the sessions.
//
// THE FILE: one JSON object keyed by session id, `<stateDir>/session-spend.json`:
//
//   { "<sessionId>": { cardId, thread, sessionId, usd, estimated, at }, ... }
//
//   cardId    `<assistant>:<row id>` - a queue row id is PER ASSISTANT (#1331 of one queue is not #1331 of another)
//             and one state directory holds every queue, so the assistant is part of the card's name here.
//   thread    the thread the session ran on, as the job recorded it.
//   sessionId the session the figure belongs to. THE KEY IS THE SESSION, NOT THE THREAD: one thread hosts several
//             sessions over its life, and a per-thread total is wrong in one direction or the other - adding a
//             recorded figure back while the session row is still there double counts, taking a max loses the older
//             session when a thread is reused.
//   usd       the session's recorded cost, whole (not re-derived from tokens here).
//   estimated the job's own `cost_estimated`, kept because the card prints `~` in front of an estimate: dropping it
//             would print a gateway estimate as if it had been billed.
//   at        when the entry was last written, ISO. A second write for the same session updates the one entry; it is
//             never a second charge.
//
// WHAT THE CARD DOES WITH IT: it adds the recorded spend of every finished session on the card PLUS the live cost of
// each thread's current session, counted once (public/board/queue-row.js queueTaskTally). The store is served beside
// the queue, so a card whose sessions are all pruned still draws its chip with the recorded figure.
export const SESSION_SPEND_FILE = "session-spend.json";

/** A card's own name in the store: `<assistant>:<row id>`, or the bare id when no assistant is known. */
export function sessionSpendCard(assistant, cardId) {
  const id = String(cardId ?? "").trim();
  if (!id) return "";
  const who = String(assistant || "").trim();
  return who ? `${who}:${id}` : id;
}

const spendByCardCache = new WeakMap();

function spendIndexFor(snapshot) {
  let idx = spendByCardCache.get(snapshot);
  if (idx) return idx;
  idx = new Map();
  const list = snapshot instanceof Map ? snapshot.values() : Object.values(snapshot || {});
  for (const rec of list) {
    if (!rec) continue;
    const cardId = String(rec.cardId || "");
    if (!cardId) continue;
    const usd = Number(rec.usd);
    if (!Number.isFinite(usd)) continue;
    let bucket = idx.get(cardId);
    if (!bucket) {
      bucket = [];
      idx.set(cardId, bucket);
    }
    bucket.push({
      thread: String(rec.thread || ""),
      sessionId: String(rec.sessionId || ""),
      usd,
      estimated: rec.estimated === true,
      at: rec.at || null,
    });
  }
  spendByCardCache.set(snapshot, idx);
  return idx;
}

/** The recorded sessions of ONE card, read out of a snapshot. A pure function of the store's contents. */
export function sessionSpendFor(snapshot, assistant, cardId) {
  const key = sessionSpendCard(assistant, cardId);
  if (!key || !snapshot || typeof snapshot !== "object") return [];
  if (snapshot instanceof Map) {
    const hit = spendIndexFor(snapshot).get(key);
    return hit ? hit.slice() : [];
  }
  const out = [];
  for (const rec of Object.values(snapshot)) {
    if (!rec || String(rec.cardId || "") !== key) continue;
    const usd = Number(rec.usd);
    if (!Number.isFinite(usd)) continue;
    out.push({
      thread: String(rec.thread || ""),
      sessionId: String(rec.sessionId || ""),
      usd,
      estimated: rec.estimated === true,
      at: rec.at || null,
    });
  }
  return out;
}

// ONE STORE PER STATE DIRECTORY, shared by the job store (which writes, as a turn settles) and the queue read
// (which serves). Two instances over one file is the normal case, so `snapshot()` re-reads when the file's stamp
// moved: a reader holding an old copy would never see the entry the settling process just wrote, and the card would
// draw a stale total for as long as the panel lived. The write is debounced - a boot that restores two hundred
// settled cards records every one of them, and that must be ONE write, not two hundred.
export class SessionSpendStore {
  constructor({ file = null, log = () => {}, now = () => Date.now(), flushMs = 250 } = {}) {
    this.file = file || null;
    this.log = typeof log === "function" ? log : () => {};
    this.now = typeof now === "function" ? now : () => Date.now();
    this.flushMs = Math.max(0, Number(flushMs) || 0);
    this.entries = new Map(); // sessionId -> record
    this.stamp = null; // the file's `mtimeMs:size` this map was read from (or written as)
    this.dirty = false;
    this.timer = null;
  }

  /** The file's own stamp, or "" when there is no file. */
  stampNow() {
    if (!this.file) return "";
    try {
      const st = statSync(this.file);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return "";
    }
  }

  /** Every entry, read from the file when it moved since the last read. */
  snapshot() {
    if (!this.file) return this.entries;
    const stamp = this.stampNow();
    if (stamp === this.stamp) return this.entries;
    const entries = new Map();
    if (stamp) {
      try {
        const parsed = JSON.parse(readFileSync(this.file, "utf8"));
        for (const [id, rec] of Object.entries(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {})) {
          if (!rec || typeof rec !== "object") continue;
          const key = String(rec.sessionId || id || "");
          const usd = Number(rec.usd);
          if (!key || !Number.isFinite(usd)) continue;
          entries.set(key, {
            cardId: String(rec.cardId || ""),
            thread: String(rec.thread || ""),
            sessionId: key,
            usd,
            estimated: rec.estimated === true,
            at: rec.at || null,
          });
        }
      } catch (e) {
        this.log(`session spend: could not read ${this.file} (${String((e && e.message) || e)}) - the recorded totals read empty this time`);
      }
    }
    this.entries = entries;
    this.stamp = stamp;
    // A pending write is this process's own newer truth: it is not overwritten by a read of the older file.
    if (this.dirty) this.schedule();
    return this.entries;
  }

  /**
   * Record one session's spend against the card it ran for. Answers the entry, or null when there is nothing to
   * write (no file, no session, no priced figure). A rewrite of an unchanged entry touches nothing.
   */
  record({ assistant = "", cardId = null, thread = "", sessionId = "", usd = null, estimated = false, at = null } = {}) {
    if (!this.file) return null;
    const id = String(sessionId || "").trim();
    const money = Number(usd);
    const card = sessionSpendCard(assistant, cardId);
    if (!id || !card || !Number.isFinite(money) || money < 0) return null;
    const entries = this.snapshot();
    const record = {
      cardId: card,
      thread: String(thread || "").trim(),
      sessionId: id,
      usd: Math.round(money * 1e9) / 1e9,
      estimated: estimated === true,
      at: at || new Date(this.now()).toISOString(),
    };
    const had = entries.get(id);
    if (had && had.cardId === record.cardId && had.thread === record.thread && had.usd === record.usd && had.estimated === record.estimated) return had;
    entries.set(id, record);
    spendByCardCache.delete(entries);
    this.dirty = true;
    this.schedule();
    return record;
  }

  schedule() {
    if (!this.file || this.timer) return;
    const run = () => {
      this.timer = null;
      this.flush();
    };
    this.timer = setTimeout(run, this.flushMs);
    // A pending flush must never hold the process open: the panel exits on its own signal, and a timer here would be
    // the one handle that made a shutdown wait for a quarter of a second.
    if (this.timer && typeof this.timer.unref === "function") this.timer.unref();
  }

  /** Write the store now (atomic: a temporary file beside it, then a rename). Answers the document written. */
  flush() {
    if (!this.file) return {};
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const doc = {};
    for (const [id, rec] of [...this.entries.entries()].sort(([a], [b]) => String(a).localeCompare(String(b)))) doc[id] = rec;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
      renameSync(tmp, this.file);
      this.stamp = this.stampNow();
      this.dirty = false;
    } catch (e) {
      this.log(`session spend: could not write ${this.file} (${String((e && e.message) || e)}) - the recorded totals are kept in memory this run`);
    }
    return doc;
  }

  /** Stop the clock and write anything still pending. */
  dispose() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.dirty) this.flush();
  }
}
