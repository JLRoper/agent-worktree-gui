// How much of the board frame actually changes between two consecutive snapshots.
//
//   node tools/measure-frame-diff.mjs --base http://127.0.0.1:7391 --gap 5000 --out <file.json>
//
// It fetches /api/state twice, `--gap` ms apart, and reports:
//   bytes         each body, and the byte count of a textual diff
//   leaves        how many leaf values (JSON paths) differ, and how many bytes those leaves carry
//   rows          which worktree rows and which projects differ, by key
//   unchanged     the share of the frame that is byte-identical
//
// A leaf's bytes are `JSON.stringify(value).length`, so "the frame's changing part" is a number with a unit rather than
// an impression. Read-only: it never writes to the panel.
import { writeFileSync } from "node:fs";

const argv = process.argv.slice(2);
const opt = (n, d = null) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : d);
const BASE = String(opt("--base", "http://127.0.0.1:7391")).replace(/\/$/, "");
const GAP = Number(opt("--gap", 5000));
const OUT = opt("--out", "");
const ROUTE = opt("--route", "/api/state");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function body() {
  const s = performance.now();
  const res = await fetch(BASE + ROUTE, { signal: AbortSignal.timeout(120_000) });
  const text = await res.text();
  return { text, ms: Math.round((performance.now() - s) * 10) / 10, at: new Date().toISOString() };
}

// Every leaf, flattened to `path` -> value. Arrays of objects are keyed by their own identity field where they have
// one, so a row that moved is one changed path, not every path after it.
function flatten(value, path = "", out = new Map()) {
  if (value === null || typeof value !== "object") {
    out.set(path, value);
    return out;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const v = value[i];
      const id = v && typeof v === "object" ? v.name ?? v.key ?? v.id ?? v.thread ?? null : null;
      flatten(v, id === null ? `${path}[${i}]` : `${path}[${id}]`, out);
    }
    return out;
  }
  for (const k of Object.keys(value)) flatten(value[k], path ? `${path}.${k}` : k, out);
  return out;
}

const a = await body();
await sleep(GAP);
const b = await body();

const fa = flatten(JSON.parse(a.text));
const fb = flatten(JSON.parse(b.text));
let changed = 0;
let changedBytes = 0;
const byTop = new Map();
const examples = [];
for (const [k, v] of fb) {
  const had = fa.has(k);
  const same = had && JSON.stringify(fa.get(k)) === JSON.stringify(v);
  if (!same) {
    changed += 1;
    const bytes = JSON.stringify(v === undefined ? null : v).length;
    changedBytes += bytes;
    const top = k.split(/[.[]/)[0];
    byTop.set(top, (byTop.get(top) || 0) + 1);
    if (examples.length < 12) examples.push({ path: k, before: had ? String(JSON.stringify(fa.get(k))).slice(0, 80) : null, after: String(JSON.stringify(v)).slice(0, 80), bytes });
  }
}
for (const k of fa.keys()) if (!fb.has(k)) changed += 1;

const out = {
  at: new Date().toISOString(),
  route: ROUTE,
  gapMs: GAP,
  bytes: { first: a.text.length, second: b.text.length },
  ms: { first: a.ms, second: b.ms },
  leaves: { first: fa.size, second: fb.size, changed },
  changedLeafBytes: changedBytes,
  changedShareOfFrame: Math.round((changedBytes / b.text.length) * 10000) / 100,
  changedByTopLevel: Object.fromEntries([...byTop.entries()].sort((x, y) => y[1] - x[1])),
  examples,
  identicalBytes: b.text.length - Math.min(changedBytes, b.text.length),
};
if (OUT) writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
