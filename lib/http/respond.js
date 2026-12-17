// ---- How a response is written, and how a body is read --------------------------------------
// Every route on the panel answers through these, and nothing here knows what the route was about:
// `sendJson` writes the status, the headers and (over 2 KB, when the caller takes it) the gzip body;
// `readBody` and `readRawBody` turn a request stream into JSON or bytes; `TYPES` and `gzip` are what
// lib/http/static.js serves a file with. Who may write, and how an SSE reader attaches, stay in
// transport.js, because those two need to know who is calling rather than what is being answered.
//
// Status codes, Content-Type, Cache-Control, Vary, the 2 KB gzip threshold and the 400/413
// rejections are unchanged. Compressed responses stream without a precomputed Content-Length.
import { createGzip, gzipSync as zlibGzipSync } from "node:zlib";
import { HttpError } from "../errors.js";
import { syncTiming } from "../sync-timing.js";
import { logger } from "../log.js";

// What a served file will be called. The static server looks an extension up here, and anything not
// in the map is handed over as application/octet-stream.
export const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  // The favicon's PNG fallback: without this line the panel's own icon is served as
  // application/octet-stream, which a browser will not use as an icon.
  ".png": "image/png",
  ".ico": "image/x-icon",
};

export const gzip = (buf) => zlibGzipSync(buf, { level: 6 });

export function acceptsGzip(req) {
  return /\bgzip\b/.test(String((req && req.headers["accept-encoding"]) || ""));
}

// A body that is ALREADY the JSON text. The snapshot cache keeps one string per generation, so the board's polls
// and stream connects stop re-stringifying megabytes on the panel's one event loop; everything else here (status,
// headers, the 2 KB gzip threshold, the background compressor) is sendJson's behaviour unchanged.
export function sendJsonText(res, code, text) {
  const req = res.req;
  const raw = syncTiming.measure("response UTF-8 encoding", () => Buffer.from(text));
  const head = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", Vary: "Accept-Encoding" };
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

export function sendJson(res, code, body) {
  return sendJsonText(res, code, syncTiming.measure("response JSON.stringify", () => JSON.stringify(body)));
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
