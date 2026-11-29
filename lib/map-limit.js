// A bounded async map, for the places a pass reads a project's whole row set.
//
// `Promise.all(rows.map(...))` starts EVERY call at once. That is right for cheap bookkeeping and wrong for work that
// leaves the process: a project's full pass read seven of ai-development-factory's trees at once on 2026-11-29, each a
// 6.2 s git scan, and the loop stalled behind them (the static bundle scan missed its 1.2 s deadline three times).
// The pass-level scan gate counts PASSES, not the rows a pass contains, so the rows need their own bound.
export async function mapLimit(items, limit, fn) {
  const list = Array.isArray(items) ? items : Array.from(items || []);
  const width = Math.max(1, Math.min(Math.floor(Number(limit)) || 1, list.length || 1));
  let next = 0;
  const run = async () => {
    while (next < list.length) {
      const index = next;
      next += 1;
      await fn(list[index], index);
    }
  };
  await Promise.all(Array.from({ length: width }, run));
}
