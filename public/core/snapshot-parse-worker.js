// The full snapshot's JSON.parse, off the page's main thread (public/core/sse.js).
//
// One message in, one out: {id, text} -> {id, value} (or {id, error}). The structured clone of the parsed object is
// the main thread's remaining cost; the parse itself is the ~1.2 s the 2026-11-30 boot trace measured in sse.js.
self.onmessage = (e) => {
  const id = e.data && e.data.id;
  try {
    self.postMessage({ id, value: JSON.parse(e.data.text) });
  } catch (error) {
    self.postMessage({ id, error: String((error && error.message) || error) });
  }
};
