// The write gate's refusal says WHICH check refused the caller (queue row 1753).
//
// MEASURED BEFORE THIS FILE (`node tools/...` on the archived pre-change tree, one boot per fault): three different
// faults answered one sentence -
//
//   no PANEL_TOKEN set at all     403 {"error":"bad or missing x-panel-token"}
//   no x-panel-token header sent  403 {"error":"bad or missing x-panel-token"}
//   the header is not the token   403 {"error":"bad or missing x-panel-token"}
//
// - and only the log line told them apart. The reader on the other machine got a refusal that named none of the
// three, which is the same shape as the bare `abort(403)` this row is about, in the panel's own gate.
//
// WHAT IS PINNED HERE:
//
//   1. each fault class gets its own sentence, its own `code`, and the SAME 403 the caller already matched on;
//   2. neither the token that was sent nor the one this panel holds is ever echoed back;
//   3. `refuseWrite` answers once, through the panel's own writer, and never answers a loopback caller;
//   4. EVERY write route the panel dispatches - the ones server.js guards inline and the ones a route module guards -
//      answers the named refusal for each of the three faults, over the wire, on one boot;
//   5. no source file carries the retired sentence again, which is the only thing that keeps a new route from
//      copying a sentence nobody can act on.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { LOOPBACK_ONLY, WRITE_REFUSAL_CODES, refuseWrite, writeRefusal } from "../lib/http/transport.js";
import { post, startPanel } from "../tools/panel-testkit.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RETIRED = "error: \"bad or missing x-panel-token\"";

// A request with nothing but what the refusal reads: the header it was sent and the address it came from.
const request = (headers = {}, addr = "10.0.0.9") => ({ headers, socket: { remoteAddress: addr } });

function answeringRes(req) {
  const res = { req, code: null, headers: null, body: null };
  res.writeHead = (code, headers) => ((res.code = code), (res.headers = headers || {}), res);
  res.end = (body) => ((res.body = body), res);
  return res;
}

test("each fault class gets its own sentence, and the status never moves", () => {
  const cases = [
    {
      what: "the panel has no PANEL_TOKEN at all",
      token: "",
      req: request({ "x-panel-token": "anything" }),
      code: WRITE_REFUSAL_CODES.unset,
      names: /has no PANEL_TOKEN set/,
    },
    { what: "no x-panel-token header was sent", token: "s3cret", req: request({}), code: WRITE_REFUSAL_CODES.absent, names: /carried no x-panel-token header/ },
    {
      what: "the header was sent empty",
      token: "s3cret",
      req: request({ "x-panel-token": "" }),
      code: WRITE_REFUSAL_CODES.absent,
      names: /carried no x-panel-token header \(or carried it empty\)/,
    },
    {
      what: "the header is not this panel's token",
      token: "s3cret",
      req: request({ "x-panel-token": "not-the-token" }),
      code: WRITE_REFUSAL_CODES.mismatch,
      names: /the token-match check failed/,
    },
    {
      what: "the route takes no token at all, so only this machine may write",
      token: LOOPBACK_ONLY,
      req: request({ "x-panel-token": "anything" }),
      code: WRITE_REFUSAL_CODES.loopback,
      names: /only from the machine the panel runs on/,
    },
  ];
  const sentences = new Set();
  for (const c of cases) {
    const refusal = writeRefusal(c.req, c.token);
    assert.equal(refusal.status, 403, `${c.what}: the caller's status is the one it always matched on`);
    assert.equal(refusal.code, c.code, `${c.what}: the code names the check`);
    assert.match(refusal.error, c.names, `${c.what}: the sentence names the check that failed`);
    assert.match(refusal.error, /^the write from 10\.0\.0\.9 was refused: /, `${c.what}: and the address it came from`);
    sentences.add(refusal.error);
  }
  const distinctCodes = new Set(cases.map((c) => c.code));
  assert.equal(sentences.size, distinctCodes.size, "two checks share a sentence, which is the fault this row is about");
  assert.notEqual(WRITE_REFUSAL_CODES.unset, WRITE_REFUSAL_CODES.absent);
  assert.notEqual(WRITE_REFUSAL_CODES.absent, WRITE_REFUSAL_CODES.mismatch);
});

test("neither the token that was sent nor the one this panel holds is echoed back", () => {
  const configured = "configured-token-ALPHA";
  const sent = "sent-token-BRAVO";
  for (const headers of [{ "x-panel-token": sent }, {}]) {
    const refusal = writeRefusal(request(headers), configured);
    assert.ok(!refusal.error.includes(configured), "the configured token is not in the refusal");
    assert.ok(!refusal.error.includes(sent), "the token the caller sent is not in the refusal");
  }
  const unset = writeRefusal(request({ "x-panel-token": sent }), "");
  assert.ok(!unset.error.includes(sent), "a panel with no token still does not echo what arrived");
});

test("refuseWrite answers once, in the body the routes ship, and admits a loopback caller", () => {
  const remoteReq = request({}, "10.0.0.9");
  const remote = answeringRes(remoteReq);
  assert.equal(refuseWrite(remoteReq, remote, "s3cret"), true, "a refused write says it answered");
  assert.equal(remote.code, 403);
  const body = JSON.parse(String(remote.body));
  assert.equal(body.ok, false);
  assert.equal(body.code, "panel-token-absent");
  assert.match(body.error, /carried no x-panel-token header/);

  const localReq = request({}, "127.0.0.1");
  const local = answeringRes(localReq);
  assert.equal(refuseWrite(localReq, local, "s3cret"), false, "loopback is the board's own page and is let through");
  assert.equal(local.code, null, "and nothing was written for it");

  // A route that never takes a token says THAT, rather than claiming the panel holds none.
  const onlyLocalReq = request({ "x-panel-token": "s3cret" }, "10.0.0.9");
  const onlyLocal = answeringRes(onlyLocalReq);
  assert.equal(refuseWrite(onlyLocalReq, onlyLocal, LOOPBACK_ONLY), true);
  assert.equal(JSON.parse(String(onlyLocal.body)).code, "loopback-only");
  assert.match(JSON.parse(String(onlyLocal.body)).error, /does not accept one/);
});

// ---- every route the panel dispatches, one boot, three faults ------------------------------------------------
// The two shapes a write route is guarded in: an inline `route === "..." && req.method === "POST"` in server.js, and a
// module that compares its own path and checks POST in the same block. Both are read out of the source, so a route
// added later is in this fixture without anybody editing the list, and the counts below are what makes a parse that
// found nothing a red instead of a green that never ran.
function inlineWriteRoutes(src) {
  const out = new Set();
  for (const m of src.matchAll(/route === "(\/api\/[^"]*)" && req\.method === "POST"/g)) out.add(m[1]);
  return out;
}

// The routes whose gate is `authorised(req)` - loopback and nothing else - answer the loopback-only refusal for any
// token shape, so the fixture expects that code for them and the fault's own code everywhere else.
function loopbackOnlyRoutes(src) {
  const out = new Set();
  const lines = src.split("\n");
  lines.forEach((line, i) => {
    if (!line.includes("refuseWrite(req, res, LOOPBACK_ONLY)")) return;
    // The guard sits a few lines under the route it belongs to, sometimes behind its own preconditions.
    for (let back = i; back >= Math.max(0, i - 10); back--) {
      const m = /route === "(\/api\/[^"]+)"/.exec(lines[back]);
      if (m) {
        out.add(m[1]);
        return;
      }
    }
  });
  return out;
}

function moduleWriteRoutes(src) {
  const out = new Set();
  if (!src.includes("refuseWrite(")) return out;
  const lines = src.split("\n");
  lines.forEach((line, i) => {
    const paths = [...line.matchAll(/route === "(\/api\/[^"]+)"/g)].map((m) => m[1]);
    if (!paths.length) return;
    const block = lines.slice(i, i + 6).join("\n");
    if (!/req\.method === "POST"|req\.method !== "POST"/.test(block)) return;
    for (const p of paths) out.add(p);
  });
  return out;
}

async function dispatchedWriteRoutes() {
  const server = await readFile(path.join(ROOT, "server.js"), "utf8");
  const inline = inlineWriteRoutes(server);
  const onlyLocal = loopbackOnlyRoutes(server);
  const modules = new Map();
  for (const file of (await readdir(path.join(ROOT, "routes"))).filter((f) => f.endsWith(".js"))) {
    const src = await readFile(path.join(ROOT, "routes", file), "utf8");
    for (const p of moduleWriteRoutes(src)) modules.set(p, file);
  }
  return { inline, modules, onlyLocal };
}

function lanAddress() {
  return Object.values(os.networkInterfaces())
    .flat()
    .find((n) => n && n.family === "IPv4" && !n.internal)?.address || null;
}

test("every write route the panel dispatches answers the named refusal for all three faults", async (t) => {
  const { inline, modules, onlyLocal } = await dispatchedWriteRoutes();
  assert.ok(onlyLocal.size >= 8, `the loopback-only write routes are enumerable (found ${onlyLocal.size})`);
  assert.ok(inline.size >= 80, `server.js's own write routes are enumerable (found ${inline.size})`);
  assert.ok(modules.size >= 30, `the route modules' write routes are enumerable (found ${modules.size})`);
  const lan = lanAddress();
  if (!lan) return t.skip("no non-loopback IPv4 address on this machine to call the panel from");
  // `holdProbe: true` because /api/diagnostics/hold-probe answers its own 404 before the gate on a panel that was not
  // booted to expect one: with it, all of the panel's write routes are behind the same gate and one boot covers them.
  const panel = await startPanel({ token: "route-sweep-token", config: { host: "0.0.0.0", holdProbe: true } });
  t.after(() => panel.stop());
  const base = `http://${lan}:${panel.port}`;
  const faults = [
    { what: "no header", token: null, code: WRITE_REFUSAL_CODES.absent, names: /carried no x-panel-token header/ },
    { what: "wrong header", token: "not-the-token", code: WRITE_REFUSAL_CODES.mismatch, names: /the token-match check failed/ },
    { what: "an empty header", token: "", code: WRITE_REFUSAL_CODES.absent, names: /carried no x-panel-token header/ },
  ];
  let asked = 0;
  for (const route of [...inline, ...modules.keys()].sort()) {
    for (const fault of faults) {
      const answer = await post(base, route, fault.token === null ? { body: {} } : { body: {}, token: fault.token });
      asked += 1;
      assert.equal(answer.status, 403, `${route} must refuse a caller with ${fault.what} (got ${answer.status}: ${String(answer.json?.error || answer.text || "").slice(0, 140)})`);
      if (onlyLocal.has(route)) {
        assert.equal(answer.json?.code, "loopback-only", `${route} takes no token, and says so for ${fault.what}`);
        assert.match(String(answer.json?.error || ""), /only from the machine the panel runs on/);
        continue;
      }
      assert.equal(answer.json?.code, fault.code, `${route} names the check for ${fault.what}`);
      assert.match(String(answer.json?.error || ""), fault.names, `${route} does not name the check for ${fault.what}`);
    }
  }
  assert.equal(
    asked,
    (inline.size + modules.size) * faults.length,
    `every enumerated write route was asked, ${inline.size} inline + ${modules.size} from route modules`,
  );
});

// ---- and the sentence cannot come back ------------------------------------------------------------------------
test("no source file carries the retired sentence: a new route answers through refuseWrite", async () => {
  const files = [path.join(ROOT, "server.js")];
  for (const file of (await readdir(path.join(ROOT, "routes"))).filter((f) => f.endsWith(".js"))) files.push(path.join(ROOT, "routes", file));
  for (const file of (await readdir(path.join(ROOT, "lib"), { recursive: true })).filter((f) => String(f).endsWith(".js"))) {
    files.push(path.join(ROOT, "lib", String(file)));
  }
  const guilty = [];
  for (const file of files) {
    const src = await readFile(file, "utf8");
    if (src.includes(RETIRED)) guilty.push(path.relative(ROOT, file));
  }
  assert.deepEqual(guilty, [], "a route answers the retired one-sentence refusal again");
  // The other half: the modules that gate writes really do answer through the one function.
  const transport = await readFile(path.join(ROOT, "lib", "http", "transport.js"), "utf8");
  assert.match(transport, /export function refuseWrite/, "the gate's refusal is written in one place");
  const server = await readFile(path.join(ROOT, "server.js"), "utf8");
  assert.ok(server.includes("refuseWrite(req, res"), "server.js's write routes answer through it");
});
