// The boot pass's early paints. The board frame already reaches a client the moment it attaches; this adds the full
// snapshot BEFORE the first row is read (the cached tree-cache board) and then at most one per interval while the
// fleet is walked, instead of a single slice that waits for the first boot project's rows.
export function createBootSlice({ snapshot, intervalMs = 10_000, now = Date.now }) {
  if (typeof snapshot !== "function") throw new TypeError("createBootSlice needs a snapshot function");
  let lastAt = Number.NEGATIVE_INFINITY;
  return {
    start() {
      lastAt = now();
      snapshot();
    },
    slice() {
      const at = now();
      if (at - lastAt < intervalMs) return false;
      lastAt = at;
      snapshot();
      return true;
    },
  };
}
