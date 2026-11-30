#!/usr/bin/env node
// THE SNAPSHOT PARSE WORKER, LIVE: the file serves, a real browser constructs it, and a parse round-trips.
//
//   node tools/verify-snapshot-worker.mjs
//
// HARNESS: LIVE GATE
//
// RED PROOF. Delete public/core/snapshot-parse-worker.js (or answer it with 404) and the first check fails; break the
// worker's postMessage shape and the round-trip fails. The big-frame path in public/core/sse.js falls back to a sync
// parse on any of those, so a broken worker is silent on the board — this gate is how it is caught.
import { loadPlaywright, withBrowser } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-HALF-NOT-RUN  the snapshot worker was not exercised in a browser.");
  process.exit(2);
}

let checks = 0;
let failures = 0;
const check = (ok, label, detail = "") => {
  checks += 1;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  [${detail}]` : ""}`);
};

const panel = await startPanel({
  config: {
    assistant: { enabled: false },
    apiServer: { url: "http://127.0.0.1:9", key: "sandbox-key" },
    refreshSeconds: 3600,
    worktreeSeconds: 3600,
    midSeconds: 3600,
    dormantSeconds: 3600,
    slowSeconds: 3600,
    fetchSeconds: -1,
  },
});

try {
  const file = await fetch(`${panel.base}/core/snapshot-parse-worker.js`);
  check(file.status === 200, "the worker file serves", `status ${file.status}`);
  check((await file.text()).includes("JSON.parse"), "and it is the parse worker");

  await withBrowser(async ({ page }) => {
    await page.goto(`${panel.base}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    const roundTrip = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const timer = setTimeout(() => resolve({ error: "timeout" }), 8000);
          let worker = null;
          try {
            worker = new Worker("/core/snapshot-parse-worker.js");
            worker.onmessage = (e) => {
              clearTimeout(timer);
              resolve(e.data);
              worker.terminate();
            };
            worker.onerror = (e) => {
              clearTimeout(timer);
              resolve({ error: String((e && e.message) || "worker error") });
              try {
                worker.terminate();
              } catch {
                /* already gone */
              }
            };
            worker.postMessage({ id: 7, text: JSON.stringify({ hello: "world", n: 2 }) });
          } catch (e) {
            clearTimeout(timer);
            resolve({ error: String((e && e.message) || e) });
          }
        }),
    );
    check(roundTrip && roundTrip.id === 7, "the worker answers the frame's id", JSON.stringify(roundTrip).slice(0, 120));
    check(roundTrip && roundTrip.value && roundTrip.value.hello === "world" && roundTrip.value.n === 2, "and the parsed value round-trips", JSON.stringify(roundTrip && roundTrip.value));
  });
} catch (e) {
  failures += 1;
  console.log(`FAIL  the run threw: ${String((e && e.stack) || e).split("\n").slice(0, 6).join("\n      ")}`);
} finally {
  await panel.stop().catch(() => {});
}

console.log(`\nRESULT: ${failures ? "FAIL" : "PASS"} — ${checks} checks, ${failures} failed`);
process.exit(failures ? 1 : 0);
