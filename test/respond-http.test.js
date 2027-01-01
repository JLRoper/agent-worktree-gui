import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { once } from "node:events";
import { Writable } from "node:stream";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { gunzipSync } from "node:zlib";
import { sendJson, sendJsonEtag } from "../lib/http/respond.js";

const large = { text: "synthetic state ".repeat(1000) };

function get(port, path, encoding, method = "GET", extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { "accept-encoding": encoding, ...extraHeaders } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("error", reject);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("JSON HTTP responses retain status, encoding and cache headers with streamed gzip", async (t) => {
  const server = createServer((req, res) => {
    if (req.url === "/large") return sendJson(res, 201, large);
    return sendJson(res, 400, { error: "synthetic" });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  const compressed = await get(port, "/large", "gzip");
  assert.equal(compressed.status, 201);
  assert.equal(compressed.headers["content-type"], "application/json; charset=utf-8");
  assert.equal(compressed.headers["cache-control"], "no-store");
  assert.equal(compressed.headers.vary, "Accept-Encoding");
  assert.equal(compressed.headers["content-encoding"], "gzip");
  assert.equal(compressed.headers["content-length"], undefined);
  assert.equal(compressed.headers["transfer-encoding"], "chunked");
  assert.deepEqual(JSON.parse(gunzipSync(compressed.body)), large);
  const head = await get(port, "/large", "gzip", "HEAD");
  assert.equal(head.status, 201);
  assert.equal(head.headers["content-encoding"], "gzip");
  assert.equal(head.headers["content-length"], undefined);
  assert.equal(head.body.length, 0);
  const plain = await get(port, "/large", "identity");
  assert.equal(plain.status, 201);
  assert.equal(plain.headers["content-encoding"], undefined);
  assert.equal(Number(plain.headers["content-length"]), plain.body.length);
  assert.deepEqual(JSON.parse(plain.body), large);
  const small = await get(port, "/small", "gzip");
  assert.equal(small.status, 400);
  assert.equal(small.headers["content-encoding"], undefined);
  assert.deepEqual(JSON.parse(small.body), { error: "synthetic" });
});

test("gzip commits headers immediately but completes without blocking the caller", async () => {
  const chunks = [];
  const res = new Writable({ write(chunk, encoding, cb) { chunks.push(chunk); cb(); } });
  res.req = { headers: { "accept-encoding": "gzip" } };
  res.writeHead = function (code, headers) { this.code = code; this.headers = headers; };
  assert.strictEqual(sendJson(res, 202, large), res);
  assert.equal(res.code, 202);
  assert.equal(res.headers["Content-Encoding"], "gzip");
  assert.equal(res.headers["Content-Length"], undefined);
  assert.equal(res.writableFinished, false);
  await once(res, "finish");
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.concat(chunks))), large);
});

test("an aborted compressed response leaves the server able to answer", async (t) => {
  const body = { text: randomBytes(512 * 1024).toString("hex") };
  const server = createServer((req, res) => sendJson(res, 200, req.url === "/big" ? body : { ok: true }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  await new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/big", headers: { "accept-encoding": "gzip" } }, (res) => {
      res.once("close", resolve);
      res.destroy();
    });
    req.once("error", reject);
    req.end();
  });
  const healthy = await get(port, "/health", "identity");
  assert.deepEqual(JSON.parse(healthy.body), { ok: true });
});

test("sendJsonEtag emits weak ETag with no-cache and returns 304 on matching If-None-Match", async (t) => {
  let version = 1;
  let tick = 0;
  const server = createServer((req, res) => {
    if (req.url === "/direct") return sendJsonEtag(req, res, 200, { version, items: [1, 2, 3] });
    if (req.url === "/opt") return sendJson(res, 200, { version, at: `2026-01-01T00:00:0${tick++}Z` }, { etag: true, etagOmit: ["at"] });
    return sendJsonEtag(req, res, 200, large);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;

  const first = await get(port, "/direct", "identity");
  assert.equal(first.status, 200);
  assert.match(first.headers.etag, /^W\/"[0-9a-f]{16}"$/);
  assert.equal(first.headers["cache-control"], "no-cache");
  assert.deepEqual(JSON.parse(first.body), { version: 1, items: [1, 2, 3] });

  const exact = await get(port, "/direct", "identity", "GET", { "if-none-match": first.headers.etag });
  assert.equal(exact.status, 304);
  assert.equal(exact.headers.etag, first.headers.etag);
  assert.equal(exact.headers["cache-control"], "no-cache");
  assert.equal(exact.body.length, 0);

  const list = await get(port, "/direct", "identity", "GET", { "if-none-match": `"other", ${first.headers.etag.replace(/^W\//, "")}` });
  assert.equal(list.status, 304);

  const star = await get(port, "/direct", "identity", "GET", { "if-none-match": "*" });
  assert.equal(star.status, 304);

  const miss = await get(port, "/direct", "identity", "GET", { "if-none-match": 'W/"0000000000000000"' });
  assert.equal(miss.status, 200);

  version = 2;
  const updated = await get(port, "/direct", "identity", "GET", { "if-none-match": first.headers.etag });
  assert.equal(updated.status, 200);
  assert.notEqual(updated.headers.etag, first.headers.etag);

  const opt1 = await get(port, "/opt", "identity");
  assert.equal(opt1.status, 200);
  const opt2 = await get(port, "/opt", "identity", "GET", { "if-none-match": opt1.headers.etag });
  assert.equal(opt2.status, 304, "omitted clock field must not defeat 304 revalidation");

  const gz = await get(port, "/large", "gzip");
  assert.equal(gz.status, 200);
  assert.equal(gz.headers["content-encoding"], "gzip");
  assert.match(gz.headers.etag, /^W\/"[0-9a-f]{16}"$/);
  assert.deepEqual(JSON.parse(gunzipSync(gz.body)), large);
});
