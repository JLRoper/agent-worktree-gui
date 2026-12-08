// tools/verify-assistant-gateway-picker.mjs - the assistant card's profile picker, driven in a real browser against a
// real panel with a stand-in gateway, and photographed for the row's report.
//
//   node tools/verify-assistant-gateway-picker.mjs
//   node tools/verify-assistant-gateway-picker.mjs --shots <dir>
//
// WHY A BROWSER GATE AND NOT ONLY THE ROUTE TESTS. test/gateway-profile-picker.test.js proves the route against a real
// server; test/assistant-gateway-picker-ui.test.js proves the option rules in the page's own functions. Neither can
// see what the reader sees: whether the control is actually DRAWN beside the cadence, whether the names in the select
// are the ones in the sandbox's gateway_state.json, whether a Test's sentence reaches the pane, and whether that
// sentence is still there after the pane's next repaint (the float is rebuilt on nearly every board frame, and a
// status that vanishes in a second is not a status).
//
// WHAT IS DRIVEN AND WHY EACH ONE MATTERS
//   1. THE GROUP IS DRAWN in Assistant #1's Settings pane, under the cadence group and before the escalation list.
//   2. THE OPTIONS ARE THE LIVE SERVED SET: exactly `default` plus the names in the sandbox's gateway_state.json.
//   3. THE SET IS READ AT USE TIME, NOT AT BOOT: a name added to the record while the panel runs appears in the
//      select after the pane is redrawn, with no panel restart; a name removed from it disappears.
//   4. TEST ASKS THE FIELD, NOT THE SAVED VALUE: with `intelligent-automation` picked but not saved, Test asks that
//      profile and the panel's stored choice is still "" afterwards.
//   5. A 401 IS SHOWN AS A REFUSAL: the profile is served and its .env carries no key, the gateway answers 401, and
//      the pane prints the status it got, in the bad ink, saying REFUSAL. It does not draw a tick.
//   6. A WORKING DOOR IS GREEN: `default` answers 200 on both checks and the line says a run there would be accepted.
//   7. THE ANSWER SURVIVES A REPAINT: switching to Chat and back to Settings rebuilds the pane, and the last Test's
//      sentence is still under the field.
//   8. SAVE PROFILE WRITES THE FIELD THE RESOLVER READS: the settings file on disk carries `gatewayProfile`.
//   9. NO KEY REACHES THE PAGE: the sandbox key appears nowhere in the rendered document.
//
// Nothing here presses a route that opens a file on the reader's desktop, starts a run, or writes a profile .env.
// The stand-in gateway is a local http server this script starts and stops; the panel is a throwaway sandbox
// (tools/panel-testkit.mjs) whose HERMES_HOME holds a gateway record and one keyless profile.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadPlaywright, withBrowser, openPage } from "./browser.mjs";
import { startPanel } from "./panel-testkit.mjs";
import { sendJson } from "../lib/http/respond.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (name, dflt = null) => {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : dflt;
};
const SHOT_DIR = path.resolve(process.cwd(), opt("--shots", process.env.PANEL_SHOT_DIR || path.join(HERE, "..", ".shots")));
const KEY = "sandbox-panel-key";
const IA = "intelligent-automation";

let checks = 0;
let failures = 0;
const ok = (name, cond, extra = "") => {
  checks += 1;
  if (cond) console.log(`PASS  ${name}${extra ? `: ${extra}` : ""}`);
  else {
    failures += 1;
    console.log(`FAIL  ${name}${extra ? ` - ${extra}` : ""}`);
  }
};
const eq = (name, got, want) =>
  ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got) === JSON.stringify(want) ? String(got) : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
const section = (name) => console.log(`\n-- ${name}`);

const playwright = loadPlaywright({ root: path.join(HERE, "..") });
if (!playwright) {
  console.log("BROWSER-HALF-NOT-RUN  no Playwright install found - set PANEL_PLAYWRIGHT_ROOT to a directory holding node_modules/playwright");
  process.exit(2);
}

// ---- the stand-in gateway: /health is open, /v1/capabilities wants the profile's own key -------------------------
const seen = [];
const gateway = http.createServer((req, res) => {
  const auth = String(req.headers.authorization || "");
  const key = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  seen.push({ path: req.url, key });
  if (/\/health$/.test(req.url)) return sendJson(res, 200, { ok: true });
  if (/\/v1\/capabilities$/.test(req.url)) {
    const profile = /^\/p\/([^/]+)\//.exec(req.url)?.[1] || "default";
    // `default` takes the panel's own key; `beta` has its own; `intelligent-automation` has none at all, which is the
    // live install's shape and the 401 this gate is about.
    const want = profile === "default" ? KEY : profile === "beta" ? "beta-key" : null;
    if (!want || key !== want) return sendJson(res, 401, { error: "unauthorized" });
    return sendJson(res, 200, { version: "0.9-gate", features: { run_submission: true } });
  }
  return sendJson(res, 404, { error: "no such route" });
});
await new Promise((resolve) => gateway.listen(0, "127.0.0.1", resolve));
const gwBase = `http://127.0.0.1:${gateway.address().port}`;

// ---- the sandbox: a Hermes home with a served set, one keyless profile, and a panel over a throwaway config -------
const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-gwgate-"));
const hermes = path.join(dir, "hermes");
mkdirSync(path.join(hermes, "profiles", IA), { recursive: true });
writeFileSync(path.join(hermes, ".env"), `API_SERVER_KEY=${KEY}\n`);
const setServed = (names) =>
  writeFileSync(
    path.join(hermes, "gateway_state.json"),
    JSON.stringify({ platforms: { api_server: { listener_base: gwBase } }, served_profiles: names }),
  );
setServed(["default", IA]);

const panel = await startPanel({ dir, config: { apiServer: { url: gwBase, key: KEY } }, env: { API_SERVER_KEY: KEY } });
const profileFile = () => path.join(dir, "logs", "assistants", "assistant-1", "settings.json");
const readProfile = () => {
  try {
    return JSON.parse(readFileSync(profileFile(), "utf8"));
  } catch {
    return {};
  }
};

const pick = (page, name) => page.selectOption("#as-gw-1", name);
const options = (page) => page.$$eval("#as-gw-1 option", (els) => els.map((e) => e.value));
const statusLine = (page) =>
  page.$eval('[data-as-gwstatus="assistant-1"]', (el) => ({ text: el.textContent || "", cls: el.className }));
const waitForStatus = (page, needle) =>
  page.waitForFunction(
    ([sel, want]) => {
      const el = document.querySelector(sel);
      return Boolean(el) && (el.textContent || "").includes(want);
    },
    ['[data-as-gwstatus="assistant-1"]', needle],
    { timeout: 20_000 },
  );
const waitForOptions = (page, want) =>
  page.waitForFunction(
    ([sel, names]) => {
      const got = [...document.querySelectorAll(`${sel} option`)].map((o) => o.value);
      return JSON.stringify(got) === JSON.stringify(names);
    },
    ["#as-gw-1", want],
    { timeout: 20_000 },
  );
const openSettings = async (page) => {
  await page.click('#as-subtabs [data-as-subtab="settings"]');
  await page.waitForSelector('[data-as-gwgroup="assistant-1"]', { timeout: 15_000 });
};
const shot = async (page, name) => {
  mkdirSync(SHOT_DIR, { recursive: true });
  const file = path.join(SHOT_DIR, name);
  await page.locator('[data-as-gwgroup="assistant-1"]').screenshot({ path: file });
  console.log(`shot  ${file}`);
  return file;
};

const shots = [];
try {
  await withBrowser(async ({ page, pageErrors }) => {
    await openFloat(page, panel.base);
    {
      const heading = await page.$eval('[data-as-gwgroup="assistant-1"] h4', (el) => el.textContent.trim());
      eq("the group's heading", heading, "Its gateway profile");
      const placement = await page.$eval('[data-as-gwgroup="assistant-1"]', (el) => {
        const texts = [...el.parentElement.querySelectorAll("h4")].map((h) => h.textContent.trim());
        return texts;
      });
      const before = placement.indexOf("Its cadence");
      const here = placement.indexOf("Its gateway profile");
      const escalate = placement.findIndex((t) => t.startsWith("Escalate to"));
      ok("it sits under the cadence group", before >= 0 && here === before + 1, `${before} -> ${here}`);
      ok("and before the escalation list", escalate > here, `${here} < ${escalate}`);
      const help = await page.$eval('[data-as-gwgroup="assistant-1"] .as-help', (el) => el.textContent.replace(/\s+/g, " ").trim());
      ok("the help text states the no-.env and no-key rules", /never writes a profile's \.env/.test(help) && /never shows its key/.test(help));

      section("2. the options are the live served set");
      eq("options are default plus the record's names", await options(page), ["", IA]);
      const servedLine = await page.$eval('[data-as-gwstate="assistant-1"]', (el) => el.textContent);
      ok("the line names the served set and the listener", servedLine.includes(`served now: default, ${IA}`) && servedLine.includes(gwBase), servedLine);

      section("3. the set is read at use time, not at boot");
      mkdirSync(path.join(hermes, "profiles", "beta"), { recursive: true });
      writeFileSync(path.join(hermes, "profiles", "beta", ".env"), "API_SERVER_KEY=beta-key\n");
      setServed(["default", IA, "beta"]);
      await sleep(3200); // past the page's short memo, so the next paint reads the record again
      await page.click('#as-subtabs [data-as-subtab="chat"]');
      await openSettings(page);
      await waitForOptions(page, ["", IA, "beta"]);
      eq("a name added to the record appears, with no panel restart", await options(page), ["", IA, "beta"]);
      setServed(["default", IA]);
      await sleep(3200);
      await page.click('#as-subtabs [data-as-subtab="chat"]');
      await openSettings(page);
      await waitForOptions(page, ["", IA]);
      eq("a name removed from it disappears", await options(page), ["", IA]);

      section("4. Test asks the field, not the saved value");
      await pick(page, IA);
      await page.click('[data-as-gwtest="assistant-1"]');
      await waitForStatus(page, "401");
      const keyless = await statusLine(page);
      ok("the 401 is printed with the status it got", /capabilities 401/.test(keyless.text), keyless.text);
      ok("and the sentence calls it a refusal", /REFUSAL, not a working door/.test(keyless.text));
      ok("in the bad ink, not a tick", /is-bad/.test(keyless.cls) && !/is-ok/.test(keyless.cls), keyless.cls);
      eq("the panel's stored choice is untouched by a Test", readProfile().gatewayProfile ?? "", "");
      shots.push(await shot(page, "gateway-profile-401.png"));

      section("5. a working door is green");
      await pick(page, "");
      await page.click('[data-as-gwtest="assistant-1"]');
      await waitForStatus(page, "would be accepted");
      const green = await statusLine(page);
      ok("both checks answered 200", /health 200; capabilities 200/.test(green.text), green.text);
      ok("in the ok ink", /is-ok/.test(green.cls), green.cls);
      shots.push(await shot(page, "gateway-profile-ok.png"));

      section("6. the answer survives the pane's next repaint");
      await page.click('#as-subtabs [data-as-subtab="chat"]');
      await openSettings(page);
      const again = await statusLine(page);
      eq("the sentence is still under the field", again.text, green.text);
      ok("with its verdict", /is-ok/.test(again.cls), again.cls);

      section("7. Save profile writes the field the resolver reads");
      await pick(page, IA);
      await page.click('[data-as-gwsave="assistant-1"]');
      // The save is a POST the pane answers with a repaint; the panel's own read is asked from HERE (not from the page,
      // where a repeat fetch of /api/state can be answered from the browser's cache) until it carries the choice.
      const savedState = await waitForState(panel.base, (d) => d?.assistant?.gatewayProfile?.["assistant-1"] === IA);
      const written = readProfile();
      eq("the settings file carries gatewayProfile", written.gatewayProfile, IA);
      eq("and the board's read agrees", savedState.assistant.gatewayProfile["assistant-1"], IA);

      section("8. no key reaches the page");
      const html = await page.content();
      ok("the sandbox key is nowhere in the document", !html.includes(KEY), KEY);
      ok("and no Authorization header was rendered into it", !html.includes("Bearer "));
      ok("the page raised no error", pageErrors.length === 0, pageErrors.join(" | "));
    }
  });
} finally {
  await panel.stop();
  await new Promise((resolve) => gateway.close(resolve));
}

console.log(`\n-- ${checks} checks, ${failures} failed`);
if (shots.length) console.log(`   screenshots: ${SHOT_DIR}`);
process.exit(failures ? 1 : 0);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// One bounded poll of the panel's own read, from this process. Twenty tries at 250 ms is five seconds, which is a
// save's whole path (one POST, one file write, one repaint); anything longer is a failure, not a slow disk.
async function waitForState(base, predicate) {
  for (let i = 0; i < 20; i += 1) {
    const d = await fetch(`${base}/api/state`).then((r) => r.json());
    if (predicate(d)) return d;
    await sleep(250);
  }
  throw new Error("the panel never answered with the saved choice");
}

// The page opens on the board; #btn-assistant shows the float, and the float remembers its own state in localStorage,
// so a press on a float that is already open would CLOSE it. `openPage` waits for the button, then the state is read
// and only a closed float is opened (the same rule tools/capture-wave-lane-options.mjs uses).
async function openFloat(page, base) {
  await openPage(page, base, { selector: "#btn-assistant" });
  await page.waitForSelector("section.project, .topbar", { timeout: 60_000 });
  const open = await page.evaluate(() => {
    const el = document.getElementById("assistant");
    return Boolean(el) && !el.hidden && getComputedStyle(el).display !== "none";
  });
  if (!open) await page.click("#btn-assistant");
  await page.waitForSelector("#assistant:not([hidden])", { timeout: 15_000 });
  await page.waitForSelector('#as-subtabs [data-as-subtab="settings"]', { timeout: 15_000 });
  await openSettings(page);
}
