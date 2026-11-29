#!/usr/bin/env node
// THE PAGE'S RECORDER, END TO END: a console warning and an uncaught error in a real browser must reach
// GET /api/diagnostics after the flush, and the `__wagPerf` commands must still answer in the tab.
//
//   node tools/verify-client-log.mjs
//
// HARNESS: LIVE GATE
//
// RED PROOF. Run this file against a build that does not inject public/perf-log.js and it fails on the first check
// (no `__wagPerf`). Run it against a build whose recorder never posts and the server-ring checks fail while the tab
// checks pass — the two halves are asserted separately for exactly that reason.
//
// It prints BROWSER-HALF-NOT-RUN and exits 2 when Playwright is absent, rather than passing a half that never ran.
import { loadPlaywright, withBrowser } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";

const pw = loadPlaywright();
if (!pw) {
  console.log("BROWSER-HALF-NOT-RUN  the page's recorder was not exercised in a browser.");
  console.log("  re-run with a Playwright install, e.g. PANEL_PLAYWRIGHT_ROOT=<dir with node_modules/playwright> node tools/verify-client-log.mjs");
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
  await withBrowser(async ({ page, context }) => {
    await page.goto(`${panel.base}/`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.waitForFunction(() => Boolean(window.__wagPerf), null, { timeout: 15_000 });
    check(true, "the recorder is the shell's first script and defines __wagPerf");

    const plainDetail = await page.evaluate(() => window.__wagPerf.summary().detail);
    check(plainDetail === false, "a plain tab does not turn on the perf observers");

    await page.evaluate(() => {
      console.warn("verify-client-log-marker");
      setTimeout(() => {
        throw new Error("verify-client-log-error");
      }, 0);
    });
    await page.waitForTimeout(3500);

    const summary = await page.evaluate(() => window.__wagPerf.summary());
    check(
      summary.console.some((row) => String(row.text).includes("verify-client-log-marker")),
      "the console warning is in the tab's own ring",
      JSON.stringify(summary.console.slice(-3)),
    );
    check(
      summary.errors.some((row) => String(row.text).includes("verify-client-log-error")),
      "the uncaught error is in the tab's own ring",
      JSON.stringify(summary.errors.slice(-3)),
    );

    const diag = await (await fetch(`${panel.base}/api/diagnostics`)).json();
    check(Boolean(diag.client), "diagnostics carries the client ring");
    const entries = (diag.client && diag.client.entries) || [];
    check(
      entries.some((row) => String(row.text).includes("verify-client-log-marker")),
      "the warning reached the server's ring",
      `kept ${diag.client?.kept ?? 0}`,
    );
    check(
      entries.some((row) => String(row.text).includes("verify-client-log-error")),
      "the uncaught error reached the server's ring",
      `kept ${diag.client?.kept ?? 0}`,
    );
    check(entries.every((row) => !String(row.page).includes("?")), "no page path carries a query");

    // The pagehide path is a sendBeacon, and its Blob is what must pass the route's JSON guard.
    const beaconed = await page.evaluate(() =>
      navigator.sendBeacon(
        "/api/client-log",
        new Blob([JSON.stringify({ page: "/", entries: [{ kind: "console", level: "warn", text: "verify-client-log-beacon" }] })], {
          type: "application/json",
        }),
      ),
    );
    check(beaconed, "a sendBeacon body is queued by the browser");
    await page.waitForTimeout(500);
    const afterBeacon = await (await fetch(`${panel.base}/api/diagnostics`)).json();
    check(
      ((afterBeacon.client && afterBeacon.client.entries) || []).some((row) => String(row.text).includes("verify-client-log-beacon")),
      "the beacon reached the server's ring",
    );

    // The perf half's own `[wag perf]` lines are the tab's diagnostic, not the panel's record. Force one so the
    // check does not depend on a long task happening, then read the server ring: it must not be there, while the
    // tab's own ring must keep it.
    await page.evaluate(() => console.warn("[wag perf] verify detail line 999ms"));
    await page.waitForTimeout(2200);
    const afterDetail = await (await fetch(`${panel.base}/api/diagnostics`)).json();
    check(
      !((afterDetail.client && afterDetail.client.entries) || []).some((row) => String(row.text).includes("[wag perf]")),
      "the perf detail lines are not shipped to the server's ring",
    );
    check(
      (await page.evaluate(() => window.__wagPerf.logs())).some((row) => String(row.text).includes("[wag perf] verify detail line")),
      "the tab's own ring keeps its detail line",
    );

    const shipped = await page.evaluate(async () => {
      const ok = await window.__wagPerf.ship();
      return { ok: Boolean(ok), pending: window.__wagPerf.summary().pending, logs: window.__wagPerf.logs().length };
    });
    check(shipped.ok && shipped.pending === 0, "the ship command drains the queue", JSON.stringify(shipped));
    check(shipped.logs > 0, "the logs command answers the tab's console ring");

    // ?perf=1 is the detail switch: the same script, the observers on.
    const perfPage = await context.newPage();
    await perfPage.goto(`${panel.base}/?perf=1`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await perfPage.waitForFunction(() => Boolean(window.__wagPerf), null, { timeout: 15_000 });
    const detail = await perfPage.evaluate(() => window.__wagPerf.summary().detail);
    check(detail === true, "?perf=1 turns the detail observers on");
    await perfPage.close();

    check(/client (warn|error) \//.test(panel.log()), "the server log carries the mirror line");
  });
} catch (e) {
  failures += 1;
  console.log(`FAIL  the run threw: ${String((e && e.stack) || e).split("\n").slice(0, 8).join("\n      ")}`);
} finally {
  await panel.stop().catch(() => {});
}

console.log(`\nRESULT: ${failures ? "FAIL" : "PASS"} — ${checks} checks, ${failures} failed`);
process.exit(failures ? 1 : 0);
