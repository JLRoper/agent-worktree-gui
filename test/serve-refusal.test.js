// Why a file request was refused, in one sentence per fault class (queue row 1753).
//
// MEASURED BEFORE THIS FILE, on the archived pre-change tree: two bare words answered three different faults -
//
//   /docs/../config.json            403 "forbidden"
//   /docs/reports   (a directory)   404 "not found"
//   /docs/no-such-file.html         404 "not found"
//
// - and nothing was logged for any of them. A page that arrived blank, a docs page a reader could not open and a
// request refused on purpose were the same two words from both ends.
//
// THE FOUR FACTS A REFUSAL NOW CARRIES: the check that failed (containment, stat, read, serve), the path it was about,
// the exception's own code and class when there was one, and what the answer was when nothing threw. The statuses do
// not move: a climb out of the root is still 403, a path that is not a file is still 404, and only a file this panel
// owns that could not be read is 500.
//
// ONE CLASS CANNOT BE PRODUCED ON A HEALTHY CHECKOUT - an EACCES on a file the process owns and can stat - so the
// module takes the two filesystem calls as an injected pair and the test hands in the failure. That seam is the only
// reason the 500 leg exists at all; without it the refusal a reader most needs (a page it could not read) would stay
// unproved.
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { SERVE_REFUSAL_CODES, serveRefusal } from "../lib/http/serve-refusal.js";
import { serveStatic } from "../lib/http/static.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function fakeRes() {
  const res = { code: null, headers: null, body: null };
  res.writeHead = (code, headers) => ((res.code = code), (res.headers = headers || {}), res);
  res.end = (body) => ((res.body = body), res);
  return res;
}

// A real error object of the class the filesystem would throw: the code is what the sentence reads.
function fsError(code, cls = Error, message = `${code}: a fabricated failure`) {
  const error = new cls(message);
  error.code = code;
  return error;
}

async function serve(route, io = null) {
  const res = fakeRes();
  await serveStatic({ url: route, headers: {}, method: "GET" }, res, route, null, io);
  return res;
}

test("every fault class has its own status, its own code and its own sentence", () => {
  const cases = [
    {
      what: "a path that climbs out of the root it named",
      input: { route: "/docs/../config.json", rootDir: "/repo/docs", filePath: "/repo/config.json", check: "containment" },
      status: 403,
      code: SERVE_REFUSAL_CODES.outside,
      names: /the containment check failed for \/repo\/config\.json/,
    },
    {
      what: "a path that exists and is not a file",
      input: { route: "/docs/reports", rootDir: "/repo/docs", filePath: "/repo/docs/reports", check: "stat", isFile: false },
      status: 404,
      code: SERVE_REFUSAL_CODES.noFile,
      names: /is not a file - the stat check answered isFile\(\) false/,
    },
    {
      what: "nothing at the path (ENOENT)",
      input: { route: "/docs/x.html", rootDir: "/repo/docs", filePath: "/repo/docs/x.html", check: "stat", error: fsError("ENOENT") },
      status: 404,
      code: SERVE_REFUSAL_CODES.missing,
      names: /the stat check answered ENOENT \(Error\), so there is no such path/,
    },
    {
      what: "the path is a directory (EISDIR)",
      input: { route: "/docs/x", rootDir: "/repo/docs", filePath: "/repo/docs/x", check: "stat", error: fsError("EISDIR") },
      status: 404,
      code: SERVE_REFUSAL_CODES.directory,
      names: /the stat check answered EISDIR \(Error\), so the path is a directory/,
    },
    {
      what: "a part of the path is not a directory (ENOTDIR)",
      input: { route: "/app.js/x.html", rootDir: "/repo/public", filePath: "/repo/public/app.js/x.html", check: "stat", error: fsError("ENOTDIR") },
      status: 404,
      code: SERVE_REFUSAL_CODES.notDirectory,
      names: /the stat check answered ENOTDIR \(Error\), so a part of the path is not a directory/,
    },
    {
      what: "the stat itself was refused (EACCES)",
      input: { route: "/docs/x.html", rootDir: "/repo/docs", filePath: "/repo/docs/x.html", check: "stat", error: fsError("EACCES") },
      status: 500,
      code: SERVE_REFUSAL_CODES.unreadable,
      names: /the stat check answered EACCES \(Error\), which is this panel's own file/,
    },
    {
      what: "the read was refused (EACCES)",
      input: { route: "/index.html", rootDir: "/repo/public", filePath: "/repo/public/index.html", check: "read", error: fsError("EACCES") },
      status: 500,
      code: SERVE_REFUSAL_CODES.unreadable,
      names: /the read check answered EACCES \(Error\)/,
    },
    {
      what: "a handle limit (EMFILE), which is not 'no such file'",
      input: { route: "/index.html", rootDir: "/repo/public", filePath: "/repo/public/index.html", check: "read", error: fsError("EMFILE") },
      status: 500,
      code: SERVE_REFUSAL_CODES.unreadable,
      names: /EMFILE \(Error\)/,
    },
    {
      what: "something that is not an Error at all",
      input: { route: "/index.html", rootDir: "/repo/public", filePath: "/repo/public/index.html", check: "read", error: "a string the caller threw" },
      status: 500,
      code: SERVE_REFUSAL_CODES.unreadable,
      names: /the read check answered a non-Error \(string\), which is this panel's own file/,
    },
    {
      what: "a failure after the read, in the send",
      input: { route: "/index.html", rootDir: "/repo/public", filePath: "/repo/public/index.html", check: "serve", error: new TypeError("res.writeHead is not a function") },
      status: 500,
      code: SERVE_REFUSAL_CODES.unreadable,
      names: /the serve check answered TypeError/,
    },
  ];
  const sentences = new Set();
  for (const c of cases) {
    const out = serveRefusal(c.input);
    assert.equal(out.status, c.status, `${c.what}: the status is the one the route already answered`);
    assert.equal(out.code, c.code, `${c.what}: the code names the class`);
    assert.match(out.text, c.names, `${c.what}: the sentence names the check and the fault`);
    assert.ok(out.text.startsWith(`refused ${c.status}: `), `${c.what}: the sentence opens with the status it answered`);
    assert.ok(!/\n/.test(out.text), `${c.what}: one line, never a stack`);
    sentences.add(out.code === SERVE_REFUSAL_CODES.unreadable ? `${out.code}:${out.text.replace(/[A-Z]+ \(/, "")}` : out.text);
  }
  // The three 404 classes must not answer one sentence any more: that was the whole complaint.
  const missing = new Set(cases.filter((c) => c.status === 404).map((c) => serveRefusal(c.input).text));
  assert.equal(missing.size, 4, "the four 404 shapes (not a file, ENOENT, EISDIR, ENOTDIR) say four different things");
});

test("the route refuses with the sentence, and never with the old bare words", async () => {
  const climb = await serve("/docs/../config.json");
  assert.equal(climb.code, 403);
  assert.match(String(climb.body), /^refused 403: the request for "\/docs\/\.\.\/config\.json" leaves the root it named/);
  assert.ok(String(climb.body).includes(path.join(ROOT, "config.json")), "the path it resolved to is named");

  const missing = await serve("/docs/no-such-file.html");
  assert.equal(missing.code, 404);
  assert.match(String(missing.body), /the stat check answered ENOENT/, "a real ENOENT, not a fabricated one");

  const directory = await serve("/docs/reports");
  assert.equal(directory.code, 404);
  assert.match(String(directory.body), /is not a file - the stat check answered isFile\(\) false/);

  for (const answer of [climb, missing, directory]) {
    const body = String(answer.body);
    assert.notEqual(body, "forbidden", "the bare word is gone");
    assert.notEqual(body, "not found", "the other bare word is gone");
    assert.ok(body.length > 40, "the refusal says something a reader can act on");
  }
});

test("a read this machine cannot fail is proved through the seam: 500, naming the class, the path and the check", async () => {
  const doomed = { stat: async () => ({ isFile: () => true, size: 12, mtimeMs: 1 }), readFile: async () => { throw fsError("EACCES"); } };
  const answer = await serve("/app.js", doomed);
  assert.equal(answer.code, 500, "a file this panel owns that cannot be read is the server's problem");
  const body = String(answer.body);
  assert.match(body, /^refused 500: /, "it says what it answered");
  assert.match(body, /the read check answered EACCES \(Error\)/, "it names the check and the exception");
  assert.ok(body.includes(path.join(ROOT, "public", "app.js")), "and the file it was reading");
  assert.match(body, /not the caller's mistake/, "so a caller does not go looking on its own side");
  assert.notEqual(body, "could not read that file", "the old bare refusal is gone");
});

test("a stat the process could not make is a 500 naming the stat, not a 404 that hides it", async () => {
  const doomed = { stat: async () => { throw fsError("EPERM", Error, "EPERM: operation not permitted, stat"); }, readFile: async () => Buffer.from("never read") };
  const answer = await serve("/app.js", doomed);
  assert.equal(answer.code, 500);
  assert.match(String(answer.body), /the stat check answered EPERM \(Error\)/);
});
