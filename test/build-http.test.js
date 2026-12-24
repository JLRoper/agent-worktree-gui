// What the panel answers over HTTP for the versioned bundle: the shell with its URLs stamped and
// no-store, the assets cacheable hard only under the current version, and GET /api/build carrying
// the version, the boot time and the per-file hashes.
//
// Boots the real server.js (tools/panel-testkit.mjs), so this is the wire, not the source.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test, { after } from "node:test";
import { boot, ROOT, stopBootedPanels, waitFor } from "../tools/panel-testkit.mjs";

// One file-level hook, registered once and never per test: boot()'s registry, swept after the last test.
after(stopBootedPanels);

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

// Every local script src and stylesheet href the shell carries, in the order it carries them.
function assetUrls(html) {
  const out = [];
  for (const tag of html.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const attr = /\b(?:src|href)\s*=\s*(["'])([^"']+)\1/i.exec(tag[0]);
    if (!attr) continue;
    const url = attr[2];
    if (url.startsWith("/") && !url.startsWith("//")) out.push(url);
  }
  return out;
}

let sharedPanel = null;
// THE FIXTURE PINS THE CHECKOUT'S MANIFEST AROUND EVERY READ (row 1127).
//
// /api/build answers two facts: `semver` is the release this PROCESS booted with (server.js:339, read once), and
// `restart.semver` is the release the checkout carries NOW (server.js:344, re-read on every request). Both are this
// file's subject, and the checkout is not ours alone while a batch runs: another test file, a landing committing in
// this tree, or a developer's editor can write package.json between the answer and the read that checks it. An
// assertion that compares the answer with a LATER read of the file is therefore order-dependent, which is exactly
// the red that filed this row.
//
// So nothing below compares a value in an answer with a later read. Two shapes cover it:
//
//   * `bootPin` is the manifest's version read on both sides of the boot. When the two agree, nothing wrote the
//     file while the process started, so that number is the release the process MUST serve and the first case
//     asserts it exactly. When they disagree, the file cannot witness what the process read, so that case proves
//     the other half of the same design: the boot value never moves between two answers.
//   * `pinnedBuild()` takes an answer and the manifest reads on both sides of it as ONE pair, and re-takes the pair
//     when a write landed inside it. Every `restart` assertion reads a settled pair, so a neighbour's write costs
//     one retry instead of a red - and a checkout that will not stand still for four tries still fails, by name.
const manifestVersion = async () => JSON.parse(await readFile(path.join(ROOT, "package.json"), "utf8")).version;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let bootPin = { before: null, after: null, pinned: null };

test.before(async () => {
  bootPin.before = await manifestVersion();
  sharedPanel = await boot({ token: "[masked]" });
  bootPin.after = await manifestVersion();
  bootPin.pinned = bootPin.before === bootPin.after ? bootPin.after : null;
});
test.after(async () => {
  if (sharedPanel) await sharedPanel.stop();
});

// One answer and the manifest reads on both sides of it, as ONE pair. `asked` is the release the request's own URL
// names (when it names one), and a pair only counts as settled when the file did not move across the request AND the
// answer's per-request read is that same number: then every assertion about `restart` is about a build that was
// really on disk, whatever else is writing this checkout. An unsettled checkout fails four tries later, by name.
async function pinnedBuild(urlFor = () => "/api/build") {
  let pair = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const asked = await manifestVersion();
    const answer = await (await fetch(`${sharedPanel.base}${urlFor(asked)}`)).json();
    pair = { asked, answer, disk: await manifestVersion() };
    pair.agrees = pair.asked === pair.disk && pair.answer.restart?.semver === pair.disk;
    if (pair.agrees) return pair;
    await sleep(40);
  }
  return pair;
}

// A `?v=` URL names the bytes, so the panel must answer it immutable - but only while the bundle it is holding still
// describes those bytes. lib/http/static.js says so and is right to: its watcher debounces, so a write under public/
// (another test file's fixture, a landing in this tree) can make ONE answer no-store while the next one is immutable
// again. The claim here is the steady state, so it is taken over a short settle: a panel that never caches an asset
// answers no-store on every attempt and is still red, while a neighbour's write costs this file one request.
async function cachedHard(versionedPath, { attempts = 4, settleMs = 150 } = {}) {
  let last = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const info = await (await fetch(`${sharedPanel.base}/api/build`)).json();
    const res = await fetch(`${sharedPanel.base}${versionedPath(info.version)}`);
    last = { info, res, cache: res.headers.get("cache-control") };
    if (last.cache === "public, max-age=31536000, immutable") return last;
    await sleep(settleMs);
  }
  return last;
}

test("the shell is served no-store with every asset URL versioned, and /api/build names the build", async () => {
  // A token is set on purpose: /api/build is a read, and reads stay open — the page polls it from
  // whichever machine opened the board.
  const panel = sharedPanel;

  const infoResponse = await fetch(`${panel.base}/api/build`);
  assert.equal(infoResponse.status, 200, "/api/build answers without the panel token");
  assert.equal(infoResponse.headers.get("cache-control"), "no-store", "the answer must never be cached by the page");
  const info = await infoResponse.json();
  assert.match(info.version, /^[0-9a-f]{12}$/, "a short hex version");
  assert.ok(!Number.isNaN(Date.parse(info.bootedAt)), "the boot time is a real timestamp");
  assert.ok(Number.isInteger(info.uptimeSeconds) && info.uptimeSeconds >= 0, "and the uptime is derived from it");
  assert.ok(info.files["index.html"], "the shell is in the payload");
  assert.equal(info.files["app.js"], sha256(await readFile(path.join(ROOT, "public", "app.js"))), "a per-file hash is the sha256 of that file");
  assert.equal(info.files["chrome.css"], sha256(await readFile(path.join(ROOT, "public", "chrome.css"))), "the split sheets are hashed by name");
  assert.equal(info.files["chart.css"], sha256(await readFile(path.join(ROOT, "public", "chart.css"))), "and the sheet that stayed put is still in the bundle");
  assert.ok(info.files["core/transport.js"], "everything under public/core is hashed too");

  const shell = await fetch(`${panel.base}/`);
  assert.equal(shell.status, 200);
  assert.equal(shell.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(shell.headers.get("cache-control"), "no-store, must-revalidate", "the shell is the one file a browser must not keep");
  const html = await shell.text();
  assert.match(html, new RegExp(`<meta name="panel-build" content="${info.version}"`), "the page can read the build it loaded");
  assert.match(html, new RegExp(`<meta name="panel-version" content="${info.semver}"`), "the shell carries the release too, so the chip can name the range");
  if (bootPin.pinned && (await manifestVersion()) === bootPin.pinned) {
    // The manifest stood still on both sides of the boot and still carries that number, so it witnesses the read
    // the process made.
    assert.equal(info.semver, bootPin.pinned, "and the answer names the release this process serves");
  } else {
    // Something wrote package.json around the boot or after it, so the file cannot say which of its versions the
    // process read. The guarantee that survives is the one the design makes: the number is read once and never moves.
    const again = await (await fetch(`${panel.base}/api/build`)).json();
    assert.equal(again.semver, info.semver, "the release this process serves does not move between two answers");
  }
  const urls = assetUrls(html);
  assert.ok(urls.length >= 8, `the shell loads its scripts (saw ${urls.length})`);
  for (const url of urls) {
    assert.ok(url.includes(`?v=${info.version}`), `${url} carries the build version`);
  }
  assert.ok(urls.some((u) => u.startsWith("/app.js?")), "app.js is one of them");
  assert.ok(urls.some((u) => u.startsWith("/base.css?")), "the first per-surface sheet is one of them");

  const index = await fetch(`${panel.base}/index.html`);
  assert.equal(index.headers.get("cache-control"), "no-store, must-revalidate", "the explicit shell URL is no-store too");
});

// The page's recorder is always served: its console/error half is what makes a tab's last words readable after the
// tab is gone, and the perf observers inside it stay opt-in with ?perf=1. The tag carries a versioned URL like every
// other bundle file.
test("the recorder is the first script of every shell, versioned", async () => {
  const panel = sharedPanel;

  const info = await (await fetch(`${panel.base}/api/build`)).json();
  for (const [label, url] of [["a plain shell", `${panel.base}/`], ["an asked shell", `${panel.base}/?perf=1`]]) {
    const asked = await fetch(url);
    assert.equal(asked.status, 200);
    assert.equal(asked.headers.get("cache-control"), "no-store, must-revalidate", `${label} is still the un-cacheable shell`);
    const html = await asked.text();
    assert.ok(html.includes(`<script src="/perf-log.js?v=${info.version}"></script>`), `${label} names the recorder under its version`);
    assert.ok(html.indexOf("/perf-log.js") < html.indexOf("/core/dom-format.js"), `${label} loads it before the app's own scripts`);
  }

  const file = await fetch(`${panel.base}/perf-log.js`);
  assert.equal(file.status, 200, "the recorder itself serves");
  assert.equal(file.headers.get("cache-control"), "no-store", "an unversioned URL is never cached");
  const stamped = await cachedHard((version) => `/perf-log.js?v=${version}`);
  assert.equal(stamped.res.headers.get("cache-control"), "public, max-age=31536000, immutable", "under the version it is cacheable like any asset");
});

test("an asset under the current version is cached hard; any other URL is no-store", async () => {
  const panel = sharedPanel;

  const stamped = await cachedHard((version) => `/app.js?v=${version}`);
  assert.equal(stamped.res.status, 200);
  assert.equal(stamped.cache, "public, max-age=31536000, immutable", "the URL names the bytes, so the URL may be kept");
  assert.equal(stamped.res.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(await stamped.res.text(), await readFile(path.join(ROOT, "public", "app.js"), "utf8"), "the bytes behind a versioned URL are the file");
  const info = stamped.info;

  const core = await cachedHard((version) => `/core/sse.js?v=${version}`);
  assert.equal(core.cache, "public, max-age=31536000, immutable", "core/ is in the bundle too");

  for (const url of ["/app.js", "/app.js?v=000000000000", "/initiatives.css?v=oldbuild", "/index.html?v=" + info.version]) {
    const r = await fetch(`${panel.base}${url}`);
    assert.equal(r.status, 200, `${url} still serves (a stale URL must not 404 into a broken page)`);
    const cache = r.headers.get("cache-control");
    assert.ok(!/immutable/.test(cache), `${url} may never be filled with bytes it does not name`);
    assert.match(cache, /no-store/, `${url} is revalidated every time`);
    if (!url.startsWith("/index.html")) assert.equal(cache, "no-store", `${url} is not the shell, so it carries no must-revalidate`);
  }
});

// The update chip's expanded panel reads this answer: what a reload would put into service, and the
// changelog line for every release between the tab's build and that one. The tab names its own
// release with ?since=; the server holds the changelog parse against the file's mtime, so a poll
// pays one stat (the cache itself is test/release-notes.test.js's subject).
test("GET /api/build names the restart build and the releases between the tab's build and it", async () => {
  const panel = sharedPanel;
  // The answer and the manifest belong to one settled pair: `disk` is the release the checkout carried across the
  // request, so every number below is about that build rather than about whichever version a neighbour left behind.
  const { answer: info, disk } = await pinnedBuild();
  assert.ok(info.restart?.semver === disk, `the checkout's release settled (answer said ${info.restart?.semver}, disk said ${disk})`);

  assert.deepEqual(info.restart, { semver: disk, version: info.version }, "a reload would serve these bytes, at this number");
  assert.equal(info.since, null, "no ?since= means the query named no running release");
  assert.deepEqual(info.releases.map((r) => r.version), [disk], "so only the build on disk is listed");

  const ranged = await pinnedBuild(() => "/api/build?since=1.76.27");
  const answer = ranged.answer;
  assert.equal(answer.since, "1.76.27", "the range is echoed, so the page can tell an empty range from an ignored one");
  const versions = answer.releases.map((r) => r.version);
  assert.equal(versions[0], ranged.disk, "the build on disk comes first, before its own section is rendered");
  assert.ok(versions.includes("1.77.0") && versions.includes("1.76.28"), `every release above the tab's build is listed (saw ${versions.join(", ")})`);
  assert.ok(!versions.includes("1.76.27") && !versions.includes("1.76.26"), "the running release and everything below it are not");
  const newest = answer.releases.find((r) => r.version === "1.77.0");
  assert.equal(newest.note, "feat: keep another project's docs commit out of the changelog (e4aa989)", "the release's top non-docs bullet, markdown reduced to what a reader says");
  assert.equal(newest.docs, false, "a release with a product bullet is not flagged docs-only");
  assert.ok(answer.changelog && answer.changelog.state === "ok" && Date.parse(answer.changelog.mtime) > 0, "the answer says which revision of the changelog it came from");

  // The URL asks about the version read straight before it, so the pair's own `asked` is the tab's release and the
  // answer's `restart` has to confirm it before the emptiness below means anything.
  const current = await pinnedBuild((at) => `/api/build?since=${at}`);
  assert.deepEqual(current.answer.releases, [], "a tab on the disk release has nothing between it and the disk");

  // THE PAYLOAD'S DOCS FLAG (queue row 1500). The parse drops docs bullets, so `note` alone cannot tell the
  // page a release carried documentation from a release the changelog has no section for yet. This route is
  // where the page reads that difference, so it is asserted here and not only in the parser's own test.
  const docsOnly = await (await fetch(`${panel.base}/api/build?since=1.73.4`)).json();
  const hit = docsOnly.releases.find((r) => r.version === "1.73.5");
  assert.ok(hit, "a docs-only release in the range is still listed");
  assert.equal(hit.note, null, "with no product line - the parse never hands out a docs bullet as the release's line");
  assert.equal(hit.docs, true, "and flagged, which is what lets the chip say \"docs only\" instead of implying the changelog is missing");
});

// THE BOOT PASS AND THE FETCH BOOK ARE ON /api/build (queue row 1246). The boot timing line existed only in stdout, so
// a reader asking why a restart is slow had no answer in the page they were holding; and a remote skipped because it
// resets the handshake has to say so somewhere the panel is. Both ride the route the page already polls.
test("GET /api/build names the boot pass and the fetch book", async () => {
  const panel = sharedPanel;
  // The boot pass runs behind the HTTP server, so the route answers before the numbers exist (bootMs null). Poll for the
  // pass to settle rather than assuming the order: a fixture with no projects finishes it in milliseconds.
  const boot = await waitFor(
    async () => {
      const info = await (await fetch(`${panel.base}/api/build`)).json();
      return info.boot && info.boot.bootMs != null ? info.boot : false;
    },
    { timeoutMs: 20_000, stepMs: 100, what: "the boot pass to report its numbers" },
  );
  assert.ok(boot, "the boot pass reported bootMs on /api/build");
  assert.equal(typeof boot.bootMs, "number", "bootMs is a duration");
  assert.ok(boot.bootMs >= 0);
  assert.match(boot.at, /^\d{4}-\d{2}-\d{2}T/, "and it names when the pass ran");
  for (const key of ["metaMs", "reconcileMs", "boardMs", "remoteMs", "rowsMs"]) {
    assert.ok(Number.isFinite(boot.phases?.[key]) && boot.phases[key] >= 0, `phase ${key} is a number on the answer`);
  }
  assert.equal(typeof boot.slices, "number", "and how many times the pass handed the loop back");
  assert.ok(boot.stallLimitMs > 0 && boot.sliceMs > 0, "the budget it walked by is named too");

  const answer = await (await fetch(`${panel.base}/api/build`)).json();
  assert.ok(answer.remotes && typeof answer.remotes.pass === "number", "the fetch book names the pass it is on");
  assert.ok(Array.isArray(answer.remotes.held), "and the remotes it is holding");
  assert.ok(answer.remotes.backoffPasses >= 1, "with the window it holds them for");
});
