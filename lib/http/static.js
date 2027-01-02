// ---- the panel's own files ----------------------------------------------------------------
// public/ is read from disk on every request — the panel is edited while it runs, so nothing is
// cached — with the containment check that turns a `..` in the path into a 403 instead of a read of
// whatever sits beside public/.
//
// Since the client bundle carries a version (lib/build-version.js), the cache policy is split in
// two: the shell is no-store, because its URL can never move and a cached copy is exactly the stale
// HTML this panel must not run, while an asset whose URL carries the current version is immutable —
// a changed file changes its URL, not the bytes behind an old one. An asset with no ?v= (or an old
// one) is served no-store, so a stale URL can never be filled with new bytes either.
//
// Three roots, one handler: public/ for the panel's own files, docs/ at /docs/ and docs/reviews/
// at /reviews/ for the repo's own pages. Every root is derived from THIS file rather than from
// server.js, so the module is complete on its own: lib/http/../../ is the repo's own root.
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { TYPES, acceptsGzip, gzipAsync } from "./respond.js";
import { SHELL, rewriteShell } from "../build-version.js";

// One line, only when a file that exists cannot be read: the panel's log is where a blank page is
// explained, and nothing else in this module writes to it.
// The shared leveled logger (lib/log.js) replaces this module's own copy of the one-line console.log.
import { logger, log } from "../log.js";
// Why a request was refused and what it found: one sentence per fault class, written in one place so the four
// refusals below cannot drift apart (queue row 1753 - `forbidden` and `not found` named nothing, and two of the
// three refusals logged nothing at all).
import { serveRefusal } from "./serve-refusal.js";

// The checkout this module belongs to: lib/http/../../ is the repo's own root, so a panel started
// from a worktree serves that worktree's files and never another checkout's.
const REPO_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const PUBLIC_DIR = path.join(REPO_DIR, "public");
export const DOCS_DIR = path.join(REPO_DIR, "docs");
export const REVIEWS_DIR = path.join(REPO_DIR, "docs", "reviews");

// The repo's own pages, served as their own roots beside public/: /docs/... reads docs/ and
// /reviews/... reads docs/reviews/. `prefix` is compared WITH its separator, so `docs-old/x` is a
// public/ path and never this root. Each root has its own containment check (`insideRoot`), so a
// request can neither climb out of the root it named nor out of one root into the other.
export const PAGE_ROOTS = [
  { prefix: "docs/", dir: DOCS_DIR },
  { prefix: "reviews/", dir: REVIEWS_DIR },
];

// The page root a request path names, or null when the path is a public/ file.
export function pageRootFor(rel) {
  const clean = String(rel || "").replace(/\\/g, "/");
  return PAGE_ROOTS.find((root) => clean.startsWith(root.prefix)) || null;
}

// Is `target` the root itself or a file under it? The root's own directory is not a file and the
// read answers 404 for it, but it still has to pass HERE, so the refusal that stays is about
// containment rather than about a directory happening to fail a read.
function insideRoot(root, target) {
  return target === root || target.startsWith(root + path.sep);
}

const SHELL_CACHE = "no-store, must-revalidate";
const HASHED_CACHE = "public, max-age=31536000, immutable";
const PLAIN_CACHE = "no-store";

// Bounded LRU cache of gzipped static bodies keyed by filePath and validated against { mtimeMs, size }.
// Concurrent misses coalesce on `gzipInflight` so a burst of requests compresses a file once, off the loop.
export const GZIP_CACHE_MAX_ENTRIES = 200;
export const GZIP_CACHE_MAX_BYTES = 24 * 1024 * 1024;
const gzipCache = new Map(); // filePath -> { mtimeMs, size, gz, bytes }
const gzipInflight = new Map(); // `${filePath}\0${mtimeMs}\0${size}` -> Promise<Buffer>
let gzipCacheBytes = 0;

function deleteGzipEntry(key) {
  const entry = gzipCache.get(key);
  if (!entry) return;
  gzipCache.delete(key);
  gzipCacheBytes -= entry.bytes;
}

function setGzipEntry(key, mtimeMs, size, gz) {
  const bytes = gz.length;
  if (bytes > GZIP_CACHE_MAX_BYTES) return;
  deleteGzipEntry(key);
  while (gzipCache.size >= GZIP_CACHE_MAX_ENTRIES || (gzipCacheBytes + bytes > GZIP_CACHE_MAX_BYTES && gzipCache.size > 0)) {
    const oldest = gzipCache.keys().next().value;
    if (oldest === undefined) break;
    deleteGzipEntry(oldest);
  }
  gzipCache.set(key, { mtimeMs, size, gz, bytes });
  gzipCacheBytes += bytes;
}

async function cachedGzip(filePath, fileStat, body) {
  const hit = gzipCache.get(filePath);
  if (hit && hit.mtimeMs === fileStat.mtimeMs && hit.size === fileStat.size) {
    // Refresh insertion order for LRU eviction.
    gzipCache.delete(filePath);
    gzipCache.set(filePath, hit);
    return hit.gz;
  }
  const flightKey = `${filePath}\0${fileStat.mtimeMs}\0${fileStat.size}`;
  const pending = gzipInflight.get(flightKey);
  if (pending) return await pending;
  const run = gzipAsync(body).then((gz) => {
    setGzipEntry(filePath, fileStat.mtimeMs, fileStat.size, gz);
    return gz;
  });
  gzipInflight.set(flightKey, run);
  try {
    return await run;
  } finally {
    if (gzipInflight.get(flightKey) === run) gzipInflight.delete(flightKey);
  }
}

export function resetGzipCache() {
  gzipCache.clear();
  gzipInflight.clear();
  gzipCacheBytes = 0;
}

export function gzipCacheStats() {
  return { entries: gzipCache.size, bytes: gzipCacheBytes, maxEntries: GZIP_CACHE_MAX_ENTRIES, maxBytes: GZIP_CACHE_MAX_BYTES };
}

function etagFor(fileStat) {
  return `W/"${fileStat.size.toString(16)}-${Math.floor(fileStat.mtimeMs * 1000).toString(16)}"`;
}

function stripWeak(tag) {
  const t = String(tag || "").trim();
  return t.startsWith("W/") ? t.slice(2).trim() : t;
}

function etagMatches(header, etag) {
  if (!header || !etag) return false;
  const raw = String(header).trim();
  if (!raw) return false;
  if (raw === "*") return true;
  const target = stripWeak(etag);
  return raw.split(",").some((part) => {
    const candidate = part.trim();
    return candidate === "*" || stripWeak(candidate) === target;
  });
}

// True when the bytes on disk are still the ones the held build hashed. The held bundle is what
// the watcher proved, so it can lag a write by its debounce; this is asked only to decide whether
// one file may be cached as immutable, never to decide whether the bundle moved.
function unchangedSinceHeld(fileStat, held) {
  if (!held || !fileStat) return false;
  return fileStat.mtimeMs === held.mtimeMs && fileStat.size === held.size;
}

export async function serveStatic(req, res, route, build = null, io = null) {
  // The two filesystem calls are the module's own unless a caller hands in its own. There is no other way to make
  // a READ fail on a checkout that owns its files - this host cannot be talked into an EACCES on a file it can stat -
  // so the one refusal a healthy machine can never produce is proved through this seam, and nothing else uses it.
  const statFile = (io && io.stat) || stat;
  const readFileOf = (io && io.readFile) || readFile;
  // One spelling for both separators before anything is joined: a URL carries `/`, and Windows
  // accepts `\` as a separator too, so a path must not be matched one way and read another.
  const asked = route === "/" ? SHELL : route.replace(/^\/+/, "").replace(/\\/g, "/");
  // Which folder answers: public/ for the panel's own files, or the page root the path names with
  // its prefix taken off. `docs-old/x` matches no prefix, so it stays a public/ path.
  const mount = pageRootFor(asked);
  const rootDir = mount ? mount.dir : PUBLIC_DIR;
  const rel = mount ? asked.slice(mount.prefix.length) : asked;
  const filePath = path.join(rootDir, rel);
  // A `..` that leaves the root is a 403, never a read beside it: /docs/../config.json is the
  // repo's own config, and /reviews/../architecture-modules.html is a docs/ page reached by
  // climbing out of the root that was named. No percent-decoding happens on the way in, so an
  // encoded `..` is a literal file name that the read answers 404 for instead of a way through.
  if (!insideRoot(rootDir, filePath)) {
    // A refusal on purpose, and the loudest one: a request that climbed out of its root is either a caller probing
    // the panel or a page with a broken link, and both are worth a log line. The body names the check, the root and
    // the path it resolved to (queue row 1753).
    const refusal = serveRefusal({ route, rootDir, filePath, check: "containment" });
    logger.warn(`static ${rel} refused: ${refusal.text}`);
    res.writeHead(refusal.status, { "Content-Type": "text/plain" }).end(refusal.text);
    return;
  }
  // WHICH step of the serve the failure came from, so the refusal can name it: the stat, the read, or the send that
  // follows the read. Set as the handler walks, read only by the catch below.
  let phase = "serve";
  try {
    phase = "stat";
    const fileStat = await statFile(filePath);
    if (!fileStat.isFile()) {
      // The path exists and is not a file to serve - a directory, most often. Nothing throws here, so without the
      // refusal's own words this was the day's `not found`.
      const refusal = serveRefusal({ route, rootDir, filePath, check: "stat", isFile: false });
      logger.debug(`static ${rel} refused: ${refusal.text}`);
      res.writeHead(refusal.status, { "Content-Type": "text/plain" }).end(refusal.text);
      return;
    }
    const type = TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream";
    // Read once per request: it is the answer to "which build is this?" and, for the shell, what the
    // URLs inside it are rewritten to. It is a held value, never a disk read — the watcher in
    // lib/build-version.js is what proves it fresh, so this call cannot wait on a stat or a scan.
    const info = build ? await build.current() : null;
    let cache = PLAIN_CACHE;
    if (rel === SHELL) {
      // The one file a browser must never keep: it is how the tab learns about every other change.
      cache = SHELL_CACHE;
    } else if (!mount && info && info.version && info.files[rel]) {
      // The URL itself names the bytes, so only the URL that names THIS build may be kept — and
      // only while the held build still describes the bytes on disk. The held version can trail an
      // edit by the watcher's debounce (that lag is what keeps the request off the check), and a
      // file the held bundle has not caught up with must not be cached for a year under a URL that
      // names the previous bytes. One stat of the one file being served says which it is.
      //
      // Only public/ is versioned: the build manifest is taken over public/, so a docs/ page can
      // never be immutable, whatever its name collides with.
      const askedVersion = new URL(req.url, "http://localhost").searchParams.get("v");
      cache = askedVersion === info.version && unchangedSinceHeld(fileStat, info.stamps?.[rel]) ? HASHED_CACHE : PLAIN_CACHE;
    }
    const head = { "Content-Type": type, "Cache-Control": cache, Vary: "Accept-Encoding" };
    // Never emit ETag / 304 for the no-store shell (`index.html`), since its content depends on the
    // rewritten build version as well as the file on disk and browsers must always re-fetch it.
    if (cache !== SHELL_CACHE) {
      const etag = etagFor(fileStat);
      head.ETag = etag;
      if (etagMatches(req && req.headers && req.headers["if-none-match"], etag)) {
        res.writeHead(304, head);
        res.end();
        return;
      }
    }
    phase = "read";
    let body = await readFileOf(filePath);
    phase = "serve";
    if (rel === SHELL && info && info.version) {
      // The shell always carries the page's recorder tag (rewriteShell injects it as the first script): its
      // console/error half is what makes a tab's last words readable after the tab is gone. The perf observers
      // inside the recorder stay opt-in with ?perf=1. See public/perf-log.js.
      body = Buffer.from(rewriteShell(body.toString("utf8"), info.version, info.files, info.semver), "utf8");
    }
    // app.js is ~80KB of text the client parses on every load; gzip is free at this size and cached off the loop.
    if (body.length > 2048 && /^(text\/|application\/(javascript|json))/.test(type) && acceptsGzip(req)) {
      const gz = cache === SHELL_CACHE ? await gzipAsync(body) : await cachedGzip(filePath, fileStat, body);
      res.writeHead(200, { ...head, "Content-Encoding": "gzip", "Content-Length": gz.length });
      return res.end(gz);
    }
    res.writeHead(200, { ...head, "Content-Length": body.length });
    res.end(body);
  } catch (e) {
    // Not every failure means "no such file": a permission problem, a directory, or a handle limit used to be
    // answered "not found" as well, which is how a page that could not read index.html arrived blank with nothing in
    // the log to explain it. The refusal now names WHICH step failed, the path it was about and the exception's own
    // code and class (queue row 1753), and the three that are genuinely "nothing to serve" are still 404 while
    // everything else is the server's problem and says so.
    if (res.headersSent) return res.destroy();
    const refusal = serveRefusal({ route, rootDir, filePath, check: phase, error: e });
    if (refusal.status >= 500) logger.warn(`static ${rel} refused: ${refusal.text}${e && e.stack ? `\n${e.stack}` : ""}`);
    else logger.debug(`static ${rel} refused: ${refusal.text}`);
    res.writeHead(refusal.status, { "Content-Type": "text/plain" }).end(refusal.text);
  }
}
