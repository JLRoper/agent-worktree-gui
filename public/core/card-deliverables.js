// core/card-deliverables.js - a CARD's two deliverable lists, as one pure merge.
//
// A card's files and links buttons are drawn from ONE conversation, and the answer has two sources:
//
//   the DELIVERABLES store  every `DELIVER <kind> <target> | <title>` a run settled with, read once by the page
//                           (public/board/deliver-rows.js deliverFetch) and narrowed here to the card's thread;
//   the recorded artifacts  the write_file paths the panel saw live (lib/jobs.js addFileArtifact), kept as the
//                           FALLBACK for a card old enough to have no DELIVER line.
//
// The store WINS on a target both know: a delivered row opens through /api/deliverables/open by its seq and its
// removal forgets the row, while an artifact row opens a path and its removal deletes the file. One row per
// normalised target, so a report written by a shell command and named once in the final message is not also listed
// as the write_file artifact of an earlier turn, and a delivery and an artifact spelled with different slashes or
// case are one row. A URL is a deliverable only when a DELIVER line names it: prose an agent printed is not a
// hand-back, which is the confusion this merge ends.
//
// Order is oldest first, because the popup's own head says "newest last". Nothing here touches the DOM, the store
// or the network: the page loads this as a classic script (`globalThis.wtCardDeliverables`) and
// test/card-deliverables.test.js imports the same file, so the merge a test drives is the merge the reader's page
// runs.
(function (root) {
  const LINK = "link";
  const KINDS = ["link", "file", "image"];

  function kindOf(kind) {
    const k = String(kind || "").toLowerCase();
    return KINDS.includes(k) ? k : "file";
  }

  // The key a target dedupes on: the store's own rule (lib/deliverables.js dedupeKey), restated because this file
  // is a classic script and cannot import it. A file is forward-slashed, lower-cased and stripped of trailing
  // slashes (Windows paths are case-insensitive); a link is the URL the store recorded, trimmed.
  function targetKey(kind, target) {
    const raw = String(target == null ? "" : target).trim();
    if (kind === LINK) {
      try {
        return `link:${new URL(raw).toString()}`;
      } catch {
        return `link:${raw}`;
      }
    }
    return `file:${raw.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()}`;
  }

  function millisAt(at) {
    if (typeof at === "number" && Number.isFinite(at)) return at;
    const parsed = Date.parse(String(at || ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }

  // The row's label: the delivered title where the store has one (it caps a title at DELIVER_TITLE_CAP when it
  // records it), the last segment for a fallback path, and the URL without its scheme for a link with no title.
  function labelOf(row) {
    const title = String((row && row.title) || "").trim();
    if (title) return title;
    const target = String((row && row.target) || "");
    if (row && row.kind === LINK) return target.replace(/^https?:\/\//i, "");
    const parts = target.split(/[\\/]/).filter(Boolean);
    return parts.length ? parts[parts.length - 1] : target;
  }

  // The merge. `thread` is the conversation's thread, `artifacts` the recorded write_file rows this conversation
  // produced (public/app.js artifactsFor, already deduped across turns), and `entries` the store's list as
  // GET /api/deliverables answers it (newest first, each with `href`). The two answers: files (kind file and image)
  // and urls (kind link, and nothing else).
  function merge(thread, artifacts, entries) {
    const want = String(thread || "").trim();
    const seen = new Set();
    const rows = [];
    if (want) {
      for (const entry of entries || []) {
        if (!entry || !entry.target) continue;
        if (String(entry.thread || "").trim() !== want) continue;
        const kind = kindOf(entry.kind);
        const key = targetKey(kind, entry.target);
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push({
          source: "deliver",
          kind,
          seq: Number(entry.seq) || null,
          target: String(entry.target),
          title: String(entry.title || ""),
          label: labelOf(entry),
          at: millisAt(entry.at),
          href: entry.href || null,
          // The three facts the row's meta line draws (public/core/deliver-scopes.js `metaText`): the task and the
          // thread a delivery was made for, and the size on disk. A card's merged row is the same row the header list
          // draws, so a null here is what makes an artifact row print the line it always did.
          task: entry.task || null,
          thread: entry.thread || null,
          bytes: Number.isFinite(Number(entry.bytes)) ? Number(entry.bytes) : null,
        });
      }
    }
    // The fallback: the write_file artifacts this conversation recorded, only where no delivery names the same
    // target. A URL artifact is never a fallback - a URL no DELIVER line names is not a deliverable.
    for (const a of artifacts || []) {
      if (!a || String(a.kind || "") === "url") continue;
      const target = String(a.path || "");
      if (!target) continue;
      const kind = kindOf(a.kind);
      const key = targetKey(kind, target);
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({
        source: "artifact",
        kind,
        seq: null,
        target,
        title: "",
        label: labelOf({ kind, target }),
        at: millisAt(a.at),
        href: null,
      });
    }
    rows.sort((a, b) => a.at - b.at || (Number(a.seq) || 0) - (Number(b.seq) || 0));
    return {
      files: rows.filter((r) => r.kind !== LINK),
      urls: rows.filter((r) => r.kind === LINK),
    };
  }

  root.wtCardDeliverables = { merge, targetKey, labelOf };
})(globalThis);
