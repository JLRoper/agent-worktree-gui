// ---- How a response is written, and how a body is read --------------------------------------
// Every route on the panel answers through these, and nothing here knows what the route was about:
// `sendJson` writes the status, the headers and (over 2 KB, when the caller takes it) the gzip body;
// `readBody` and `readRawBody` turn a request stream into JSON or bytes; `TYPES` and `gzip` are what
// lib/http/static.js serves a file with. Who may write, and how an SSE reader attaches, stay in
// transport.js, because those two need to know who is calling rather than what is being answered.
//
// Status codes, Content-Type, Cache-Control, Vary, the 2 KB gzip threshold and the 400/413
// rejections are unchanged. Compressed responses stream without a precomputed Content-Length.
import { createHash } from "node:crypto";
import { createGzip, gzip as zlibGzip, gzipSync as zlibGzipSync } from "node:zlib";
import { promisify } from "node:util";
import { HttpError } from "../errors.js";
import { syncTiming } from "../sync-timing.js";
import { logger } from "../log.js";

const zlibGzipAsync = promisify(zlibGzip);

// What a served file will be called. The static server looks an extension up here, and anything not
// in the map is handed over as application/octet-stream.
export const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  // The favicon's PNG fallback: without this line the panel's own icon is served as
  // application/octet-stream, which a browser will not use as an icon.
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".webp": "image/webp",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

export const gzip = (buf) => zlibGzipSync(buf, { level: 6 });
export const gzipAsync = (buf) => zlibGzipAsync(buf, { level: 6 });

export function acceptsGzip(req) {
  return /\bgzip\b/.test(String((req && req.headers["accept-encoding"]) || ""));
}

export function weakEtag(text) {
  return `W/"${createHash("sha1").update(text).digest("hex").slice(0, 16)}"`;
}

function etagMatches(header, etag) {
  if (!header) return false;
  const raw = String(header).trim();
  if (!raw) return false;
  if (raw === "*") return true;
  const norm = (tag) => String(tag || "").trim().replace(/^W\//, "");
  const target = norm(etag);
  return raw.split(",").some((part) => {
    const token = part.trim();
    return token === "*" || norm(token) === target;
  });
}

function captureRead(res, code, text) {
  // A POLLED READ THE READ CACHE IS HOLDING (lib/read-cache.js, queue row 1287): the exact bytes this write produced are
  // what the next poll inside the window is answered with, so the stringify is paid once and a second poll costs no
  // scan. The capture is set on the response object by the composition root, and a response without one (every write,
  // the stream, the snapshot) is untouched.
  const capture = res && res.__wagReadCapture;
  if (typeof capture === "function") {
    try {
      capture(code, text);
    } catch {
      /* a cache that refuses a body must never fail the request that produced it */
    }
  }
}

// A body that is ALREADY the JSON text. The snapshot cache keeps one string per generation, so the board's polls
// and stream connects stop re-stringifying megabytes on the panel's one event loop; everything else here (status,
// headers, the 2 KB gzip threshold, the background compressor) is sendJson's behaviour unchanged.
export function sendJsonText(res, code, text, extraHeaders = null) {
  const req = res.req;
  const raw = syncTiming.measure("response UTF-8 encoding", () => Buffer.from(text));
  const head = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    Vary: "Accept-Encoding",
    ...(extraHeaders || {}),
  };
  // Compress large snapshots off the event loop. Commit the headers synchronously so callers can
  // still rely on headersSent when handling exceptions, then stream gzip with chunked framing;
  // the compressed length is not known before the background compressor runs.
  if (raw.length > 2048 && acceptsGzip(req)) {
    res.writeHead(code, { ...head, "Content-Encoding": "gzip" });
    if (req?.method === "HEAD") return res.end();
    try {
      const gz = createGzip({ level: 6 });
      gz.once("error", (error) => {
        logger.warn(`JSON gzip failed: ${String(error?.message || error)}`);
        if (!res.destroyed) res.destroy(error);
      });
      res.once("close", () => gz.destroy());
      res.once("error", () => gz.destroy());
      gz.pipe(res);
      gz.end(raw);
    } catch (error) {
      logger.warn(`JSON gzip setup failed: ${String(error?.message || error)}`);
      res.destroy(error);
    }
    return res;
  }
  res.writeHead(code, { ...head, "Content-Length": raw.length });
  res.end(raw);
}

// Weak-ETag JSON response for read-only GET endpoints: hashes the serialized body, emits
// `ETag` + `Cache-Control: no-cache`, and answers `304 Not Modified` when `If-None-Match` matches.
export function sendJsonEtag(req, res, code, body, opts = null) {
  const actualReq = req || res?.req;
  const text = syncTiming.measure("response JSON.stringify", () => JSON.stringify(body));
  captureRead(res, code, text);
  let hashInput = text;
  if (opts && Array.isArray(opts.etagOmit) && opts.etagOmit.length && body && typeof body === "object" && !Array.isArray(body)) {
    const stable = { ...body };
    for (const k of opts.etagOmit) delete stable[k];
    hashInput = JSON.stringify(stable);
  }
  const etag = weakEtag(hashInput);
  const headers = { ETag: etag, "Cache-Control": "no-cache" };
  if (code === 200 && etagMatches(actualReq?.headers?.["if-none-match"], etag)) {
    res.writeHead(304, { ...headers, Vary: "Accept-Encoding" });
    res.end();
    return res;
  }
  return sendJsonText(res, code, text, headers);
}

export function sendJson(res, code, body, opts = null) {
  if (opts && opts.etag) return sendJsonEtag(res?.req, res, code, body, opts);
  const text = syncTiming.measure("response JSON.stringify", () => JSON.stringify(body));
  captureRead(res, code, text);
  return sendJsonText(res, code, text);
}

// Attachments arrive as raw bytes (no multipart parser here): the filename rides in x-filename, so the
// body is exactly the file.
export function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let done = false;
    const chunks = [];
    req.on("data", (d) => {
      // Over the limit the body is discarded, not the connection: destroying the request here meant
      // the caller never received the 413 that says why - it saw a reset socket instead.
      if (done) return;
      size += d.length;
      if (size > limit) {
        done = true;
        reject(Object.assign(new HttpError(413, `attachment is larger than ${Math.round(limit / (1024 * 1024))} MB`), { tooLarge: true }));
        return;
      }
      chunks.push(d);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let done = false;
    const chunks = [];
    req.on("data", (d) => {
      if (done) return;
      size += d.length;
      if (size > limit) {
        // Answer 413 rather than resetting the socket: the caller has to be able to read the reason.
        done = true;
        reject(new HttpError(413, "body too large"));
        return;
      }
      chunks.push(d);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (e) {
        reject(new HttpError(400, `invalid JSON body: ${e.message}`));
      }
    });
    req.on("error", reject);
  });
}
