// One heap sentinel for the panel process, and the memory line the log carries on a slow clock.
//
// The panel serves a large fleet from one V8 heap. When a retained structure starts growing, the first symptom
// used to be a fatal OOM four hours in (2026-11-28: 3944 MB heap, exit 134) with nothing in the log naming what
// held the memory. This watches `heapUsed` on a slow clock and writes exactly ONE warning when it first crosses
// the mark, naming the largest retained structure BY SIZE and the largest V8 heap space. It never restarts,
// kills, or otherwise acts on the process - the next climb is meant to be READ, not pre-empted.
//
// THE SIZES ARE BYTES (queue row 1641). The warning used to print a Map's ENTRY COUNT - "largest retained
// structure: clientRowPrints (669)" - which names nothing a reader can act on: 669 entries can be 40 KB or 40 MB.
// `retained` is therefore a map of name -> BYTES, measured by the caller over what it actually holds, and the
// one line that fires prints a size a reader can compare against the heap it is watching.
//
// AND THE LINE IS NOT ONLY THE WARNING. A climb is a slope, and one line at the mark says nothing about how it
// got there, so `line()` produces a plain memory line (rss, heapUsed/heapTotal, external, arrayBuffers, the
// largest heap space) that the server writes every 60 s. It is one line a minute: cheap, greppable, and the
// only durable record of a soak.
import v8 from "node:v8";

export const HIGH_WATER_BYTES = 1.5 * 1024 ** 3;
const MB = 1024 * 1024;

// A size a reader can act on: MB above a megabyte, KB above a kilobyte, bytes below that. One decimal above
// 100 MB so a climb of tens of megabytes is visible between two lines.
export function formatBytes(n) {
  // A missing figure is `unknown`, never 0: Number(null) is 0, and a line reading "external 0 B" would claim a
  // measurement nobody took.
  if (n === null || n === undefined || n === "") return "unknown";
  const value = Number(n);
  if (!Number.isFinite(value) || value < 0) return "unknown";
  if (value >= 1024 * MB) return `${(value / (1024 * MB)).toFixed(1)} GB`;
  if (value >= 100 * MB) return `${Math.round(value / MB)} MB`;
  if (value >= MB) return `${(value / MB).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${Math.round(value)} B`;
}

// The largest V8 heap space, by name and size. A warning that says only "heapUsed 2936 MB" leaves the reader
// guessing which pool grew; `large_object_space` says the megabytes are big strings and typed arrays, while
// `new_space` says a burst of short-lived objects. Answers null when the runtime cannot report spaces.
export function largestHeapSpace(spaces = null) {
  let list = spaces;
  if (list === null) {
    try {
      list = v8.getHeapSpaceStatistics();
    } catch {
      return null;
    }
  }
  if (!Array.isArray(list) || !list.length) return null;
  let biggest = null;
  for (const space of list) {
    const bytes = Number(space && space.space_size);
    if (!Number.isFinite(bytes)) continue;
    if (!biggest || bytes > biggest.bytes) biggest = { name: String(space.space_name || "?"), bytes };
  }
  return biggest;
}

// A retained structure as the caller can measure it. A plain number is BYTES - the shape 3.75.5 shipped, kept so
// an older caller keeps answering. An object adds the two figures a BOUND is judged by, and they are not optional
// decoration: `count` is what a reader compares with the rows the panel serves, and `cap` is the bound the map is
// held to, so "5.0 MB" becomes "619 entries against a bound of 618" - a map pinned at its bound, or over it.
//
// A figure the caller could not measure is null, never 0: a line reading "0 entries" would claim a count nobody took.
function retainedEntry(name, value) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = typeof value === "number";
  const bytes = Number(numeric ? value : value.bytes);
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
  const count = numeric ? null : Number.isFinite(Number(value.count)) ? Number(value.count) : null;
  const cap = numeric ? null : Number.isFinite(Number(value.cap)) ? Number(value.cap) : null;
  return { name, bytes, count, cap, over: count !== null && cap !== null ? Math.max(0, count - cap) : 0 };
}

// The retained report, normalised once per read: the warning, the stats and the diagnostics all read this shape, so
// the three of them cannot disagree about which structure is largest.
function retainedEntries(retained) {
  const sizes = retained && typeof retained === "object" ? retained : {};
  const out = [];
  for (const [name, value] of Object.entries(sizes)) {
    const entry = retainedEntry(name, value);
    if (entry) out.push(entry);
  }
  return out;
}

export function createMemoryWatch({
  thresholdBytes = HIGH_WATER_BYTES,
  memory = () => process.memoryUsage(),
  // name -> BYTES, or name -> { bytes, count, cap }. Measured by the caller: this is a size and, when it can say so,
  // the count against the bound that size is held to.
  retained = () => ({}),
  // name -> { space_size } entries, as v8 reports them. Injected so a test can name a space without a heap.
  heapSpaces = () => {
    try {
      return v8.getHeapSpaceStatistics();
    } catch {
      return [];
    }
  },
  warn = () => {},
} = {}) {
  let warned = false;
  let last = null;
  const sample = () => {
    const usage = memory() || {};
    last = {
      heapUsed: Number(usage.heapUsed) || 0,
      heapTotal: Number(usage.heapTotal) || 0,
      rss: Number(usage.rss) || 0,
      external: Number(usage.external) || 0,
      arrayBuffers: Number(usage.arrayBuffers) || 0,
    };
    return last;
  };
  // THE BYTES, LARGEST FIRST. A retained entry that is not a finite number is skipped rather than printed as
  // NaN: a size the caller could not measure is a hole in the line, not a lie in it.
  const biggestRetained = () => {
    let biggest = null;
    for (const entry of retainedEntries(retained())) {
      if (!biggest || entry.bytes > biggest.bytes) biggest = entry;
    }
    return biggest;
  };
  // The bytes and, when the caller measured them, the entries against the bound - one clause, so the high-water line
  // stays a sentence rather than becoming a table.
  const describeRetained = (entry) => {
    if (!entry) return "";
    const counted = entry.count === null ? "" : `, ${entry.count} entries`;
    const bounded =
      entry.cap === null ? "" : entry.over > 0 ? ` (${entry.over} over the ${entry.cap} bound)` : ` (bound ${entry.cap})`;
    return `; largest retained structure: ${entry.name} ${formatBytes(entry.bytes)}${counted}${bounded}`;
  };
  return {
    get warned() {
      return warned;
    },
    // Returns true only on the call that crosses the mark. Every later call is a no-op for logging.
    check() {
      const usage = sample();
      if (warned || usage.heapUsed < thresholdBytes) return false;
      warned = true;
      const where = biggestRetained();
      const space = largestHeapSpace(heapSpaces());
      const named = describeRetained(where);
      const pooled = space ? `; largest heap space: ${space.name} ${formatBytes(space.bytes)}` : "";
      warn(
        `memory high-water: heapUsed ${formatBytes(usage.heapUsed)} crossed the ${formatBytes(thresholdBytes)} mark` +
          `${named}${pooled} (rss ${formatBytes(usage.rss)}, heapTotal ${formatBytes(usage.heapTotal)})`,
      );
      return true;
    },
    // THE LINE A SOAK IS READ FROM. Deliberately one plain sentence with every field process.memoryUsage()
    // reports that a reader can act on, plus the heaviest heap space, so two lines a minute apart answer "is it
    // flat, and where" without a profile. Never throws: a memory readout must not be able to take the clock down.
    line() {
      const usage = sample();
      const space = largestHeapSpace(heapSpaces());
      const pooled = space ? ` largest space ${space.name} ${formatBytes(space.bytes)}` : "";
      return (
        `memory: rss ${formatBytes(usage.rss)} heapUsed ${formatBytes(usage.heapUsed)} ` +
        `heapTotal ${formatBytes(usage.heapTotal)} external ${formatBytes(usage.external)} ` +
        `arrayBuffers ${formatBytes(usage.arrayBuffers)}${pooled}`
      );
    },
    stats() {
      const entries = retainedEntries(retained());
      const biggest = entries.reduce((best, e) => (!best || e.bytes > best.bytes ? e : best), null);
      return {
        thresholdBytes,
        warned,
        heapUsed: last ? last.heapUsed : null,
        heapTotal: last ? last.heapTotal : null,
        rss: last ? last.rss : null,
        external: last ? last.external : null,
        arrayBuffers: last ? last.arrayBuffers : null,
        // The same figures as the warning names, so /api/diagnostics answers in bytes too. Kept as the flat
        // name -> bytes shape 3.75.5 shipped: a reader of it does not have to learn a new shape for the old answer.
        retainedBytes: (() => {
          const out = {};
          for (const entry of entries) out[entry.name] = entry.bytes;
          return out;
        })(),
        // THE SIZES WITH THE BOUND (row 1644): bytes, entries and the cap each map is held to, plus how many entries
        // are over it. This is the readout that says a bound HOLDS - count at or under cap - instead of a number
        // that only says a map is big. A map that reports no cap answers cap null rather than a made-up ceiling.
        retained: Object.fromEntries(entries.map((e) => [e.name, { bytes: e.bytes, count: e.count, cap: e.cap, over: e.over }])),
        retainedLargest: biggest,
        retainedOver: entries.filter((e) => e.over > 0).map((e) => ({ name: e.name, over: e.over, cap: e.cap })),
        largestSpace: largestHeapSpace(heapSpaces()),
      };
    },
  };
}
