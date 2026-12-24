// A project's own GATE: the config block, the chip that draws it, the editor that writes it, and the paragraph the
// prompt composer reads out of it.
//
// What is pinned here, each one a way this feature can look right and be wrong:
//
//   1. the READ is forgiving and the WRITE is strict: absent is "not recorded", a block with three empty fields is the
//      reader's explicit `none`, and junk in a hand-edited config.json boots rather than throws;
//   2. the DETECTOR names the right candidates for a node, a gradle and a none fixture, and never invents a build
//      system a project does not have;
//   3. the CHIP says the three facts at a glance - fast, verify count, full and policy - and distinguishes `not set`
//      from `none`;
//   4. the EDITOR's save posts all three fields in one block, and a refusal keeps the route's sentence on the bar;
//   5. the COMPOSED PROMPT changes with the record, and a project that never recorded one is byte-identical to before;
//   6. the ROUTE answers 200/400/403/404/405, and a save lands in config.json and rides the next `/api/state` record.
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import {
  GATE_DEFAULT_FULL_POLICY,
  GATE_FULL_POLICIES,
  GATE_MAX_CHARS,
  GATE_VERIFY_MAX,
  detectGate,
  gateBrief,
  gateChipLabel,
  gateChipTitle,
  gateCommandShort,
  gateFrom,
  gateIsNone,
  projectGateRow,
  validateGate,
} from "../lib/project-gate.js";
import { GATE_PATH, createProjectGateRoutes, gateBase, gateOut } from "../routes/project-gate.js";
import { boot, configureRepo, git as runGit, sliceRegion, stopBootedPanels } from "../tools/panel-testkit.mjs";
import { Jobs } from "../lib/jobs.js";
import { readStyleSheets } from "./style-sheets.js";

after(stopBootedPanels);

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const tmp = (name) => mkdtempSync(path.join(tmpdir(), `wtgui-gate-${name}-`));

// ---- 1: the read side ------------------------------------------------------------------------------------------
test("absent is not recorded, an empty block is none, and junk reads without throwing", () => {
  for (const junk of [undefined, null, "", "npm test", 3, true, ["x"]]) {
    assert.equal(gateFrom({ gate: junk }), null, `${JSON.stringify(junk)} is not a recorded gate`);
  }
  const gate = gateFrom({
    gate: {
      fast: "  npm run test:changed  ",
      verify: [" npm run verify:ui ", "", 7, "npm run verify:ui", "npm run verify:api"],
      full: "npm run test:full\n",
      fullPolicy: "ANY-ROW",
    },
  });
  assert.deepEqual(gate, {
    fast: "npm run test:changed",
    verify: ["npm run verify:ui", "npm run verify:api"],
    full: "npm run test:full",
    fullPolicy: "any-row",
  });
  // A policy nobody knows reads as the panel's default, not as an unknown word the bar would draw.
  assert.equal(gateFrom({ gate: { fast: "", verify: [], full: "", fullPolicy: "sometimes" } }).fullPolicy, GATE_DEFAULT_FULL_POLICY);
  assert.equal(gateIsNone(gate), false);
  assert.equal(gateIsNone(gateFrom({ gate: { fast: "", verify: [], full: "" } })), true);
  assert.equal(gateIsNone(null), false);
  // The short form is the script/task/goal/target, for all four runners the detector knows.
  assert.equal(gateCommandShort("npm run test:changed"), "test:changed");
  assert.equal(gateCommandShort("./gradlew check"), "check");
  assert.equal(gateCommandShort("mvn -q verify"), "verify");
  assert.equal(gateCommandShort("make check"), "check");
});

test("a save is refused when it would change what the reader selected, and the caps are the page's", () => {
  assert.deepEqual(validateGate({ fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full", fullPolicy: "turnover-only" }), {
    gate: { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full", fullPolicy: "turnover-only" },
  });
  // Empty is a legal SAVE: it is the explicit none, distinct from an absent key.
  assert.deepEqual(validateGate({ fast: "", verify: [], full: "" }).gate, { fast: "", verify: [], full: "", fullPolicy: GATE_DEFAULT_FULL_POLICY });
  assert.match(validateGate({ fast: 5 }).error, /gate\.fast must be a command string/);
  assert.match(validateGate({ verify: "npm run verify:ui" }).error, /gate\.verify must be a list/);
  assert.match(validateGate({ verify: ["ok", "  "] }).error, /gate\.verify 2 is empty/);
  assert.match(validateGate({ verify: ["same", "same"] }).error, /listed twice/);
  assert.match(validateGate({ full: "x".repeat(GATE_MAX_CHARS + 1) }).error, new RegExp(`cap of ${GATE_MAX_CHARS}`));
  assert.match(validateGate({ verify: Array.from({ length: GATE_VERIFY_MAX + 1 }, (_, i) => `cmd ${i}`) }).error, /at most/);
  assert.match(validateGate({ fullPolicy: "sometimes" }).error, new RegExp(GATE_FULL_POLICIES.join(", ")));
});

test("the config row keeps every field it had and always writes the block, even for none", () => {
  const existing = { name: "menu", path: "/srv/repos/menu", remote: "origin", mainBranch: "main", pushNewBranches: "never" };
  const row = projectGateRow(existing, "menu", { fast: "npm run test:changed", verify: [], full: "", fullPolicy: "never" });
  assert.deepEqual(row, { ...existing, gate: { fast: "npm run test:changed", verify: [], full: "", fullPolicy: "never" } });
  assert.equal(existing.gate, undefined, "the row handed in is not mutated");
  // No path invented for a project config.json does not name yet: discovery owns where the repo is.
  assert.deepEqual(projectGateRow(null, "menu", { fast: "", verify: [], full: "" }), {
    name: "menu",
    gate: { fast: "", verify: [], full: "", fullPolicy: GATE_DEFAULT_FULL_POLICY },
  });
});

// ---- 2: the detector -------------------------------------------------------------------------------------------
test("the detector names a candidate list for node, gradle and none, and no system for none", async () => {
  const base = tmp("detect");
  try {
    const node = path.join(base, "node-proj");
    mkdirSync(node);
    writeFileSync(
      path.join(node, "package.json"),
      JSON.stringify({
        scripts: {
          test: "node --test",
          "test:changed": "node tools/test-changed.mjs",
          "test:full": "node --test test/*.test.js",
          "verify:ui": "node tools/verify-ui.mjs",
          "verify:api": "node tools/verify-api.mjs",
          lint: "eslint .",
        },
      }),
    );
    const gradle = path.join(base, "gradle-proj");
    mkdirSync(gradle);
    writeFileSync(path.join(gradle, "build.gradle"), 'plugins { id "java" }\ntasks.register("smoke") { }\n');
    const none = path.join(base, "none-proj");
    mkdirSync(none);

    const nodeDet = await detectGate(node);
    assert.equal(nodeDet.kind, "node");
    assert.equal(nodeDet.file, "package.json");
    assert.equal(nodeDet.suggested.fast, "npm run test:changed");
    assert.deepEqual(nodeDet.suggested.verify, ["npm run verify:ui", "npm run verify:api"]);
    assert.equal(nodeDet.suggested.full, "npm run test:full");
    // Every script is offered, and the recommended ones come first: the editor is a list of choices, not a filter.
    assert.deepEqual(nodeDet.commands.slice(0, 4).map((c) => c.command), [
      "npm run test:changed",
      "npm run verify:ui",
      "npm run verify:api",
      "npm run test:full",
    ]);
    assert.equal(nodeDet.commands.some((c) => c.command === "npm run lint"), true, "an unrelated script is still a choice");

    const gradleDet = await detectGate(gradle);
    assert.equal(gradleDet.kind, "gradle");
    assert.equal(gradleDet.file, "build.gradle");
    assert.equal(gradleDet.suggested.fast, "gradle test");
    assert.equal(gradleDet.suggested.full, "gradle check");
    assert.equal(gradleDet.commands.some((c) => c.command === "gradle smoke"), true, "a registered task is read out of the file");

    const noneDet = await detectGate(none);
    assert.deepEqual(noneDet, { kind: null, file: null, runner: null, commands: [], suggested: { fast: "", verify: [], full: "" } });
  } finally {
    rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

// ---- 3: the chip's copy ----------------------------------------------------------------------------------------
test("the chip draws the three facts, and not set reads differently from none", () => {
  const node = { name: "node-proj", gate: { fast: "npm run test:changed", verify: ["npm run verify:ui", "npm run verify:api"], full: "npm run test:full", fullPolicy: "turnover-only" } };
  assert.equal(gateChipLabel(node), "fast test:changed / verify ui,api / full test:full - turnover only");
  assert.match(gateChipTitle(node), /fast gate: `npm run test:changed`/);
  assert.match(gateChipTitle(node), /verify list: `npm run verify:ui`, `npm run verify:api`/);
  assert.match(gateChipTitle(node), /full suite: `npm run test:full` - turnover landings only/);
  assert.match(gateChipTitle(node), /nothing here is ever run/);

  const gradle = { name: "gradle-proj", gate: { fast: "gradle test", verify: ["gradle check"], full: "gradle check", fullPolicy: "any-row" } };
  assert.equal(gateChipLabel(gradle), "fast test / verify check / full check - any row");

  assert.equal(gateChipLabel({ name: "none-proj", gate: { fast: "", verify: [], full: "" } }), "none");
  assert.match(gateChipTitle({ name: "none-proj", gate: { fast: "", verify: [], full: "" } }), /NO gate/);
  assert.equal(gateChipLabel({ name: "unset-proj" }), "not set");
  assert.match(gateChipTitle({ name: "unset-proj" }), /no gate is recorded/);
});

// ---- 4-5: the prompt paragraph ---------------------------------------------------------------------------------
test("the composed prompt line changes with the three fields, and is absent when nothing was recorded", () => {
  const node = { name: "node-proj", gate: { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full", fullPolicy: "turnover-only" } };
  const first = gateBrief(node);
  assert.match(first, /^PROJECT GATE FOR node-proj: /);
  assert.match(first, /Fast: `npm run test:changed`/);
  assert.match(first, /Verify: `npm run verify:ui`/);
  assert.match(first, /Full suite: `npm run test:full` - run it only for a turnover landing/);

  const changed = gateBrief({ ...node, gate: { ...node.gate, fast: "gradle check", verify: [], fullPolicy: "never" } });
  assert.notEqual(changed, first);
  assert.match(changed, /Fast: `gradle check`/);
  assert.match(changed, /Verify: none/);
  assert.match(changed, /no worker in this project runs the full suite/);

  // The explicit none is a sentence, never silence: a worker told nothing would fall back to a suite the reader said
  // does not exist.
  assert.match(gateBrief({ name: "none-proj", gate: { fast: "", verify: [], full: "" } }), /recorded NO gate/);
  // Absence is silence, which is what keeps every other project's brief byte-identical to before the feature.
  assert.equal(gateBrief({ name: "unset-proj" }), "");
});

// ---- 6: the route's contract, with a recorder instead of a socket -----------------------------------------------
function routeHarness({ body = {}, token = null, method = "POST", query = "" } = {}) {
  const sent = [];
  const calls = [];
  const registry = {
    projects: [
      { name: "alpha", path: "/srv/repos/alpha", gate: { fast: "npm run test:changed", verify: [], full: "", fullPolicy: "turnover-only" } },
      { name: "beta", path: "/srv/repos/beta" },
    ],
  };
  const routes = createProjectGateRoutes({
    getConfig: () => ({ token }),
    registry,
    setProjectGate: async (name, gate) => {
      calls.push({ name, gate });
      const found = registry.projects.find((p) => p.name === name);
      if (!found) return { status: 404, error: "unknown project: nope" };
      const checked = validateGate(gate);
      if (checked.error) return { status: 400, error: checked.error };
      found.gate = checked.gate;
      return { ok: true, project: name, gate: checked.gate };
    },
    detectGate: async () => ({ kind: "node", file: "package.json", runner: "npm", commands: [{ command: "npm run test:changed", label: "test:changed", role: "fast" }], suggested: { fast: "npm run test:changed", verify: [], full: "" } }),
    sendJson: (res, status, payload) => sent.push({ status, payload }),
    readBody: async () => body,
    authorised: (req) => req.authorised !== false,
  });
  const req = { method, url: `${GATE_PATH}${query}`, authorised: true };
  return { routes, req, sent, calls, registry };
}

test("the route answers the shapes a caller can send, and the read carries the candidates", async () => {
  // The list read: every project's block, and an absent one present as null rather than an empty object.
  {
    const h = routeHarness({ method: "GET" });
    assert.equal(await h.routes(h.req, {}, GATE_PATH, new URL(`http://x${GATE_PATH}`)), true);
    assert.equal(h.sent[0].status, 200);
    assert.deepEqual(h.sent[0].payload.projects, {
      alpha: { fast: "npm run test:changed", verify: [], full: "", fullPolicy: "turnover-only" },
      beta: null,
    });
    assert.deepEqual(h.sent[0].payload.policies, GATE_FULL_POLICIES);
    assert.equal(h.sent[0].payload.defaultPolicy, GATE_DEFAULT_FULL_POLICY);
  }
  // One project: its block, its label, and the candidates the editor's selects draw.
  {
    const h = routeHarness({ method: "GET" });
    await h.routes(h.req, {}, GATE_PATH, new URL(`http://x${GATE_PATH}?project=alpha`));
    assert.equal(h.sent[0].payload.gate.fast, "npm run test:changed");
    assert.equal(h.sent[0].payload.gateLabel, "fast test:changed / full none - turnover only");
    assert.equal(h.sent[0].payload.detection.kind, "node");
    assert.equal(h.sent[0].payload.maxChars, GATE_MAX_CHARS);
    assert.equal(h.sent[0].payload.verifyMax, GATE_VERIFY_MAX);
  }
  // A project the board does not carry is a 404, not an empty block.
  {
    const h = routeHarness({ method: "GET" });
    await h.routes(h.req, {}, GATE_PATH, new URL(`http://x${GATE_PATH}?project=nope`));
    assert.equal(h.sent[0].status, 404);
    assert.match(h.sent[0].payload.error, /unknown project/);
  }
  // A save: all three fields in one block, and the answer is what the writer stored.
  {
    const h = routeHarness({ body: { project: "alpha", gate: { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full", fullPolicy: "any-row" } } });
    await h.routes(h.req, {}, GATE_PATH, new URL(`http://x${GATE_PATH}`));
    assert.equal(h.sent[0].status, 200);
    assert.deepEqual(h.calls[0], { name: "alpha", gate: { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full", fullPolicy: "any-row" } });
    assert.equal(h.sent[0].payload.gateLabel, "fast test:changed / verify ui / full test:full - any row");
  }
  // The refusals: no project, no gate, a bad block, an unknown project, a bad method, a bad token.
  {
    const h = routeHarness({ body: { gate: {} } });
    await h.routes(h.req, {}, GATE_PATH, new URL(`http://x${GATE_PATH}`));
    assert.equal(h.sent[0].status, 400);
    assert.match(h.sent[0].payload.error, /project is required/);
  }
  {
    const h = routeHarness({ body: { project: "alpha" } });
    await h.routes(h.req, {}, GATE_PATH, new URL(`http://x${GATE_PATH}`));
    assert.equal(h.sent[0].status, 400);
    assert.match(h.sent[0].payload.error, /gate is required/);
  }
  {
    const h = routeHarness({ body: { project: "alpha", gate: { verify: ["same", "same"] } } });
    await h.routes(h.req, {}, GATE_PATH, new URL(`http://x${GATE_PATH}`));
    assert.equal(h.sent[0].status, 400);
    assert.match(h.sent[0].payload.error, /listed twice/);
    assert.deepEqual(h.calls, [], "a refused block never reaches the writer");
    assert.equal(h.sent[0].payload.gate.fast, "npm run test:changed", "the refusal carries what the panel still holds");
  }
  {
    const h = routeHarness({ body: { project: "nope", gate: { fast: "", verify: [], full: "" } } });
    await h.routes(h.req, {}, GATE_PATH, new URL(`http://x${GATE_PATH}`));
    assert.equal(h.sent[0].status, 404);
  }
  {
    const h = routeHarness({ method: "PUT" });
    await h.routes(h.req, {}, GATE_PATH, new URL(`http://x${GATE_PATH}`));
    assert.equal(h.sent[0].status, 405);
    assert.match(h.sent[0].payload.error, /PUT is not allowed/);
  }
  {
    const h = routeHarness({ body: { project: "alpha", gate: { fast: "", verify: [], full: "" } }, token: "tok-test-alpha" });
    h.req.authorised = false;
    await h.routes(h.req, {}, GATE_PATH, new URL(`http://x${GATE_PATH}`));
    assert.equal(h.sent[0].status, 403);
    assert.deepEqual(h.calls, [], "an unauthorised save never reaches the writer");
  }
  // A path this prefix does not answer falls through to the rest of the chain.
  {
    const h = routeHarness({ method: "GET" });
    assert.equal(await h.routes(h.req, {}, "/api/settings/general", new URL("http://x/api/settings/general")), false);
    assert.deepEqual(h.sent, []);
  }
});

test("gateOut is the read's one shape, and gateBase is the one vocabulary", async () => {
  const registry = { projects: [{ name: "alpha", gate: { fast: "make check", verify: [], full: "", fullPolicy: "never" } }, { name: "beta" }] };
  const one = await gateOut(registry, "beta", null);
  assert.deepEqual(one, { ...gateBase(), project: "beta", gate: null, gateLabel: "not set", detection: null });
  const missing = await gateOut(registry, "nope", null);
  assert.equal(missing.gate, null);
  assert.match(missing.error, /unknown project/);
});

// ---- 7: the chip and the editor, run out of the page's own section ---------------------------------------------
const scaffold = readFileSync(new URL("../public/board-scaffold.js", import.meta.url), "utf8");
const projectsSource = readFileSync(new URL("../public/board/project-order.js", import.meta.url), "utf8");
// The gate editor's presses moved out of app.js into public/board/click-router.js (step 2.1), which the page loads
// immediately before app.js.
const appSource = [readFileSync(new URL("../public/board/click-router.js", import.meta.url), "utf8"), readFileSync(new URL("../public/app.js", import.meta.url), "utf8")].join("\n");
const css = readStyleSheets();
const gateCode = sliceRegion(scaffold, "the gate chip");

const CANDIDATES = [
  { command: "npm run test:changed", label: "test:changed", role: "fast" },
  { command: "npm run verify:ui", label: "verify:ui", role: "verify" },
  { command: "npm run verify:api", label: "verify:api", role: "verify" },
  { command: "npm run test:full", label: "test:full", role: "full" },
];

function uiHarness({ gate = null, answer = () => ({ ok: true, status: 200, body: {} }), selects = {} } = {}) {
  const seen = { fetches: [], bars: new Map(), painted: [], questions: [] };
  const state = {
    projects: new Map([["acme", { name: "acme", gate }]]),
    bars: new Map(),
    gateBar: null,
    gateCandidates: CANDIDATES,
    gateDetected: { kind: "node", file: "package.json", suggested: { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full" } },
    gatePolicies: null,
    gatePolicyLabels: null,
    gateDefaultPolicy: null,
    gateCaps: null,
  };
  const document = {
    querySelectorAll: (sel) => selects[sel] || [],
    querySelector: (sel) => (selects[sel] ? selects[sel][0] : null),
  };
  const api = new Function(
    "state", "esc", "projectNode", "barsOf", "openBar", "closeBar", "repaintBars", "repaintBar", "apiFetch", "document",
    `${gateCode}\nreturn { gateOf, gateChipHtml, gateBarHtml, gateSummary, gateBarOpen, gateLine, toggleGateBar, closeGateBar, addGateVerify, dropGateVerify, gateVerifyTyped, saveProjectGate };`,
  )(
    state,
    esc,
    () => null,
    (name) => [...(seen.bars.get(name) || [])],
    (name, kind) => {
      seen.bars.set(name, [...(seen.bars.get(name) || []).filter((k) => k !== kind), kind]);
    },
    (name) => {
      seen.bars.delete(name);
    },
    (name) => seen.painted.push(`bars:${name}`),
    (name, kind) => seen.painted.push(`${name}:${kind}`),
    async (url, opts = {}) => {
      seen.fetches.push({ url, body: opts.body ? JSON.parse(opts.body) : null });
      const r = await answer(seen.fetches.length, url, opts);
      return { ok: r.ok !== false, status: r.status || 200, json: async () => r.body || {} };
    },
    document,
  );
  return { api, state, seen };
}

test("the chip is drawn beside turnover, at not-set and has-gate, and the bar draws the three fields", () => {
  {
    const { api } = uiHarness();
    const html = api.gateChipHtml("acme");
    assert.match(html, /class="btn-gate"/, "not set still draws the control");
    assert.match(html, />gate: not set</);
    assert.match(html, /data-gate-project="acme"/);
    assert.match(html, /aria-expanded="false"/);
    assert.match(html, /no gate is recorded for acme/);
  }
  {
    const gate = { fast: "npm run test:changed", verify: ["npm run verify:ui", "npm run verify:api"], full: "npm run test:full", fullPolicy: "turnover-only" };
    const { api, state, seen } = uiHarness({ gate });
    const html = api.gateChipHtml("acme");
    assert.match(html, /class="btn-gate has-gate"/);
    assert.match(html, />gate: fast test:changed \/ verify ui,api \/ full test:full - turnover only</);
    // The bar: one select per field, the saved value marked, none always offered, and the policy words from the read.
    seen.bars.set("acme", ["gate"]);
    state.gateBar = { project: "acme", verify: gate.verify.slice(), busy: false, line: api.gateLine("acme"), error: false };
    state.gatePolicies = GATE_FULL_POLICIES;
    state.gatePolicyLabels = { "turnover-only": "turnover landings only", "any-row": "any row that asks", never: "never" };
    const bar = api.gateBarHtml("acme");
    assert.match(bar, /data-gate-bar="acme"/);
    assert.match(bar, /data-gate-fast="acme"/);
    assert.match(bar, /<option value="npm run test:changed" selected title="npm run test:changed">test:changed<\/option>/);
    assert.match(bar, /data-gate-verify="acme" data-gate-index="0"/);
    assert.match(bar, /data-gate-verify="acme" data-gate-index="1"/);
    assert.equal((bar.match(/data-gate-verify=/g) || []).length, 2, "one select per saved verify entry");
    assert.match(bar, /data-gate-full="acme"/);
    assert.match(bar, /data-gate-policy="acme"/);
    assert.match(bar, /<option value="turnover-only" selected/);
    assert.match(bar, /<option value="" ?>/);
    assert.match(bar, /detected from package\.json \(node\)/);
  }
});

test("the editor's save posts all three fields in one block, and a refusal keeps the route's sentence", async () => {
  const gate = { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full", fullPolicy: "turnover-only" };
  const selects = {
    "[data-gate-fast]": [{ dataset: { gateFast: "acme" }, value: "npm run test:changed" }],
    "[data-gate-full]": [{ dataset: { gateFull: "acme" }, value: "npm run test:full" }],
    "[data-gate-policy]": [{ dataset: { gatePolicy: "acme" }, value: "any-row" }],
    "[data-gate-verify]": [
      { dataset: { gateVerify: "acme" }, value: "npm run verify:ui" },
      { dataset: { gateVerify: "acme" }, value: "npm run verify:api" },
    ],
  };
  {
    const { api, state, seen } = uiHarness({
      gate,
      selects,
      answer: () => ({ ok: true, status: 200, body: { gate: { ...gate, verify: ["npm run verify:ui", "npm run verify:api"], fullPolicy: "any-row" }, gateLabel: "fast test:changed / verify ui,api / full test:full - any row" } }),
    });
    state.bars.set("acme", ["gate"]);
    state.gateBar = { project: "acme", verify: ["npm run verify:ui"], busy: false, line: "", error: false };
    const ok = await api.saveProjectGate("acme");
    assert.equal(ok, true);
    assert.deepEqual(seen.fetches[0], {
      url: "/api/project-gate",
      body: { project: "acme", gate: { fast: "npm run test:changed", verify: ["npm run verify:ui", "npm run verify:api"], full: "npm run test:full", fullPolicy: "any-row" } },
    });
    assert.equal(state.projects.get("acme").gate.verify.length, 2, "the answer, not the request, is the record");
    assert.equal(state.gateBar.line, "gate saved: fast test:changed / verify ui,api / full test:full - any row");
  }
  {
    const { api, state, seen } = uiHarness({ gate, selects, answer: () => ({ ok: false, status: 400, body: { error: "npm run verify:api is listed twice - one row per command" } }) });
    state.bars.set("acme", ["gate"]);
    state.gateBar = { project: "acme", verify: ["npm run verify:ui"], busy: false, line: "", error: false };
    const ok = await api.saveProjectGate("acme");
    assert.equal(ok, false);
    assert.equal(state.gateBar.line, "npm run verify:api is listed twice - one row per command", "the route's own sentence, verbatim");
    assert.equal(state.gateBar.error, true);
    assert.equal(seen.fetches.length, 1);
  }
});

test("opening the bar reads the candidates and preselects the detected gate for an unrecorded project", async () => {
  const { api, state, seen } = uiHarness({
    answer: () => ({
      ok: true,
      status: 200,
      body: {
        gate: null,
        policies: GATE_FULL_POLICIES,
        policyLabels: { "turnover-only": "turnover landings only", "any-row": "any row that asks", never: "never" },
        defaultPolicy: "turnover-only",
        maxChars: GATE_MAX_CHARS,
        verifyMax: GATE_VERIFY_MAX,
        detection: { kind: "node", file: "package.json", suggested: { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full" }, commands: CANDIDATES },
      },
    }),
  });
  await api.toggleGateBar("acme");
  assert.equal(seen.fetches[0].url, "/api/project-gate?project=acme");
  assert.deepEqual(state.gateBar.verify, ["npm run verify:ui"], "the detected verify list is the draft");
  assert.deepEqual(state.gatePolicies, GATE_FULL_POLICIES);
  assert.equal(state.gateDefaultPolicy, "turnover-only");
  assert.equal(state.gateCandidates.length, CANDIDATES.length);
  assert.equal(api.gateBarOpen("acme"), true);
  const bar = api.gateBarHtml("acme");
  assert.match(bar, /<option value="npm run test:changed" selected/, "the detected fast gate is preselected");
  assert.match(bar, /<option value="npm run test:full" selected/, "the detected full command is preselected");
  assert.match(bar, /press save to record them/);
});

// ---- 8: the wiring, pinned from the files the page loads -------------------------------------------------------
test("the chip is in the project's head line and in the repaint path, and the pill is the same pillow", () => {
  assert.match(projectsSource, /\$\{turnoverChipHtml\(name\)\}\$\{gateChipHtml\(name\)\}\$\{landingChipHtml\(name\)\}\$\{boardChipHtml\(name\)\}/, "the gate chip sits beside turnover in the meta line, with the landing chip on its other side");
  assert.match(projectsSource, /refreshGateChip\(name\)/, "a snapshot repaints the chip");
  assert.match(appSource, /void toggleGateBar\(rgate\.dataset\.gateProject\)/, "the chip's press is wired");
  assert.match(appSource, /void saveProjectGate\(rgSave\.dataset\.gateSave\)/, "the save is wired");
  assert.match(appSource, /addGateVerify\(rgAdd\.dataset\.gateAdd\)/, "add is wired");
  assert.match(appSource, /dropGateVerify\(rgDrop\.dataset\.gateDrop, rgDrop\.dataset\.gateIndex\)/, "drop is wired");
  assert.match(css, /button\.btn-gate\s*\{[^}]*padding: 1px 7px;[^}]*font: 10\.5px\/1\.6 var\(--mono\);[^}]*border-radius: 9px;/s, "the chip is the same pillow as the four beside it");
  assert.match(css, /button\.btn-gate\.has-gate\s*\{/);
  assert.match(css, /\.gate-form \.gate-select\s*\{/);
});

// ---- 9: the round trip through a real panel --------------------------------------------------------------------
test("a save lands in config.json, reads back out of the route, and rides the next project record", async () => {
  const dir = tmp("panel");
  const repos = path.join(dir, "repos");
  mkdirSync(repos, { recursive: true });
  const paths = {};
  for (const name of ["alpha", "beta"]) {
    const repo = path.join(repos, name);
    mkdirSync(repo, { recursive: true });
    runGit(repo, ["init", "-q", "-b", "main"]);
    configureRepo(repo);
    writeFileSync(path.join(repo, "package.json"), JSON.stringify({ name, private: true, scripts: { "test:changed": "node tools/test-changed.mjs", "test:full": "node --test", "verify:ui": "node tools/verify-ui.mjs" } }, null, 1));
    runGit(repo, ["add", "-A"]);
    runGit(repo, ["commit", "-q", "-m", "first"]);
    paths[name] = repo.replace(/\\/g, "/");
  }
  const panel = await boot({
    dir,
    keep: false,
    config: {
      scanRoots: [repos.replace(/\\/g, "/")],
      projects: [
        { name: "alpha", path: paths.alpha, mainBranch: "main" },
        { name: "beta", path: paths.beta, mainBranch: "main", gate: { fast: "", verify: [], full: "", fullPolicy: "never" } },
      ],
      assistant: { enabled: false },
      worktreeSeconds: 60,
      midSeconds: 60,
      dormantSeconds: 60,
      slowSeconds: 60,
    },
  });
  const get = async (query = "") => {
    const r = await fetch(`${panel.base}${GATE_PATH}${query}`);
    return { status: r.status, json: await r.json() };
  };
  const postGate = async (project, gate) => {
    const r = await fetch(`${panel.base}${GATE_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project, gate }),
    });
    return { status: r.status, json: await r.json() };
  };
  try {
    for (let i = 0; i < 100; i++) {
      const state = await (await fetch(`${panel.base}/api/state`)).json();
      if ((state.projects || []).length >= 2) break;
      await new Promise((r) => setTimeout(r, 150));
    }

    // alpha has no block and reads as null; beta's hand-written none reads as the explicit none and stays distinct.
    const all = await get();
    assert.equal(all.status, 200);
    assert.equal(all.json.projects.alpha, null);
    assert.deepEqual(all.json.projects.beta, { fast: "", verify: [], full: "", fullPolicy: "never" });

    const one = await get("?project=alpha");
    assert.equal(one.status, 200);
    assert.equal(one.json.detection.kind, "node");
    assert.equal(one.json.detection.suggested.fast, "npm run test:changed");

    const saved = await postGate("alpha", { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full", fullPolicy: "turnover-only" });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json.gate, { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full", fullPolicy: "turnover-only" });

    // THE FILE is the store: read it rather than trust the answer. The row keeps the project's own fields and adds
    // exactly one key.
    const file = JSON.parse(await readFile(path.join(dir, "config.json"), "utf8"));
    const alpha = file.projects.find((p) => p.name === "alpha");
    assert.deepEqual(alpha.gate, { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full", fullPolicy: "turnover-only" });
    assert.equal(alpha.path, paths.alpha, "the row keeps the path it already had");
    assert.deepEqual(file.projects.find((p) => p.name === "beta").gate, { fast: "", verify: [], full: "", fullPolicy: "never" }, "a sibling's block is untouched");

    // The record the chip draws from: the save has to reach `/api/state` before the next discovery pass.
    let record = null;
    for (let i = 0; i < 40; i++) {
      const state = await (await fetch(`${panel.base}/api/state`)).json();
      record = (state.projects || []).find((p) => p.name === "alpha");
      if (record && record.gate && record.gate.verify.length === 1) break;
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.deepEqual(record.gate, { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full", fullPolicy: "turnover-only" }, "the snapshot carries the saved block");

    // A refusal is a 400 and the file is untouched: a duplicate row is refused, never silently dropped.
    const dup = await postGate("alpha", { fast: "npm run test:changed", verify: ["npm run verify:ui", "npm run verify:ui"], full: "npm run test:full", fullPolicy: "turnover-only" });
    assert.equal(dup.status, 400);
    assert.match(dup.json.error, /listed twice/);
    const after = JSON.parse(await readFile(path.join(dir, "config.json"), "utf8"));
    assert.deepEqual(after.projects.find((p) => p.name === "alpha").gate.verify, ["npm run verify:ui"]);

    // The explicit none is a real save, and it STAYS a block rather than removing the key.
    const none = await postGate("alpha", { fast: "", verify: [], full: "", fullPolicy: "never" });
    assert.equal(none.status, 200);
    const cleared = JSON.parse(await readFile(path.join(dir, "config.json"), "utf8"));
    assert.deepEqual(cleared.projects.find((p) => p.name === "alpha").gate, { fast: "", verify: [], full: "", fullPolicy: "never" });

    assert.equal((await get("?project=nope")).status, 404);
  } finally {
    // STOP THE PANEL, THEN WAIT FOR IT, THEN REMOVE THE SANDBOX. The assertions above all pass against a live
    // panel; what fails is the walk below. `boot()` unrefs its child, so nothing here guarantees the server has
    // exited, and a panel still inside this directory - or a `git` it spawned with its cwd in `repos/` - holds a
    // handle the walk cannot delete, which surfaces as `EPERM ... rm` on the DIRECTORY (row 1323). `stop()` is the
    // door that waits: it closes the child, waits for its exit, sweeps the sandbox's own process pids, and (for
    // `keep: false`) removes the tree itself with retries. The rmSync stays as the belt for a stop that answered
    // without removing anything.
    await panel.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  }
});

// ---- 10: what the worker actually reads, off a stub runs API ---------------------------------------------------
process.env.HERMES_HOME = tmp("home");
process.env.API_SERVER_KEY = "";

async function stubGateway() {
  const submitted = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/v1/capabilities") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ version: "stub", features: { run_submission: true, run_events_sse: true } }));
    }
    if (url.pathname === "/v1/runs" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => (raw += c));
      req.on("end", () => {
        try {
          submitted.push(JSON.parse(raw || "{}"));
        } catch {
          submitted.push({});
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ run_id: `stub-run-${submitted.length}`, status: "running" }));
      });
      return;
    }
    if (/^\/v1\/runs\/[^/]+\/events$/.test(url.pathname)) {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.write(`event: run.completed\ndata: ${JSON.stringify({ event: "run.completed", output: "done", exit_code: 0 })}\n\n`);
      return res.end();
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ run_id: "stub-run-0", status: "completed" }));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    submitted,
    last: () => String(submitted[submitted.length - 1]?.input || ""),
    stop: () =>
      new Promise((r) => {
        server.closeAllConnections?.();
        server.close(() => r());
      }),
  };
}

// A cutting fixture states its KIND (lib/branch-kind.js, the 1.208.0 guardrail); `research` is the kind that may stand at the repository root.
const KIND = "research";

function makeRepo() {
  const dir = tmp("repo");
  runGit(dir, ["init", "-q", "-b", "main"]);
  configureRepo(dir);
  writeFileSync(path.join(dir, "README.md"), "# gate fixture\n");
  writeFileSync(
    path.join(dir, "package.json"),
    JSON.stringify({ name: "fixture", private: true, type: "module", scripts: { test: "node tools/test-guard.mjs", "test:full": "node --test test/*.test.js", "test:changed": "node tools/test-changed.mjs", "test:module": "node tools/test-module.mjs" } }, null, 1),
  );
  runGit(dir, ["add", "-A"]);
  runGit(dir, ["commit", "-q", "-m", "first"]);
  return dir;
}

function makeJobs(dir, url, projects) {
  const jobs = new Jobs({
    config: { apiServer: { url }, jobsFile: path.join(dir, "logs", "jobs.json"), jobMaxRuntimeSeconds: 3600, projects },
    onEvent: () => {},
    onLog: () => {},
  });
  jobs.dispose = () => {
    for (const j of jobs.jobs.values()) {
      clearTimeout(j.timer);
      clearTimeout(j.persistTimer);
      clearInterval(j.poller);
      clearInterval(j.statsTimer);
      try {
        j.ctrl?.abort();
      } catch {
        /* an aborted stream is the point */
      }
    }
    clearTimeout(jobs.persistTimer);
  };
  return jobs;
}

test("the worker's composed prompt carries the project gate, and changes when the reader edits it", async (t) => {
  const stub = await stubGateway();
  const repo = makeRepo();
  const dir = tmp("jobs");
  const project = {
    name: "fixture",
    path: repo.replace(/\\/g, "/"),
    gate: { fast: "npm run test:changed", verify: ["npm run verify:ui"], full: "npm run test:full", fullPolicy: "turnover-only" },
  };
  const jobs = makeJobs(dir, stub.url, [project]);
  t.after(async () => {
    jobs.dispose();
    await stub.stop();
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
    rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
  });

  await jobs.create({ prompt: "prove the gate paragraph", cwd: repo, existing: false, project: "fixture", kind: KIND });
  const first = stub.last();
  assert.match(first, /PROJECT GATE FOR fixture: the reader recorded this project's gate\./);
  assert.match(first, /Fast: `npm run test:changed`\. Verify: `npm run verify:ui`\./);
  assert.match(first, /Full suite: `npm run test:full` - run it only for a turnover landing/);
  // It rides after the brief and after the TESTING paragraph, and it never runs anything itself.
  assert.ok(first.indexOf("PROJECT GATE FOR fixture") > first.indexOf("TESTING - the full suite"));

  // The reader edits the project's row: the next composed prompt is the new gate, not a cached copy.
  project.gate = { fast: "gradle check", verify: [], full: "", fullPolicy: "never" };
  await jobs.create({ prompt: "prove the gate paragraph moved", cwd: repo, existing: false, project: "fixture", kind: KIND });
  const second = stub.last();
  assert.match(second, /Fast: `gradle check`\. Verify: none\. Full suite: none - no worker in this project runs the full suite/);
  assert.doesNotMatch(second, /npm run test:changed`\. Verify: `npm run verify:ui`/);

  // A project that never recorded a gate hears nothing new: the byte-identical promise.
  project.gate = null;
  await jobs.create({ prompt: "prove the silent project", cwd: repo, existing: false, project: "fixture", kind: KIND });
  const third = stub.last();
  assert.equal(third.includes("PROJECT GATE"), false);
});
