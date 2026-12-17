// THE THREE GATES FOR "EVERY DOOR READS THE SAME RESOLVER" (queue row 1029).
//
// This file is the DEFAULT-BASE GATE: it fails while any of the seventeen doors still builds its URL from the default
// base alone. Two halves, and both have to hold:
//
//   1. THE TABLE. Every door is named by number, name, file and the function that sends its request, and that
//      function's body must name the resolver. A door whose request is rewritten to `api.url` again fails HERE, by
//      door number, instead of only when a profile is live on the box.
//
//   2. THE NEGATIVE SCAN. No file outside the resolver may build a URL out of `api.url` in a template literal. That is
//      the exact shape a door takes when it stops asking the resolver: `${api.url}/v1/...`. The two files allowed to
//      name it are the resolver itself (where the fallback order lives) and lib/hermes-runtime.js (which defines
//      `apiConfig` - it is where `api.url` is MADE, not where a door is built).
//
// The runtime halves - the poll base, the stop and the steer - are exercised in test/gateway-door-exercise.test.js.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.join(import.meta.dirname, "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");

// The body of one method, from its marker to the first line that closes it at the same two-space indent. Enough to ask
// "does THIS door name the resolver" without a parser.
function bodyOf(src, marker) {
  const at = src.indexOf(marker);
  assert.ok(at >= 0, `the door's own function is still in the tree (marker: ${marker})`);
  const rest = src.slice(at + marker.length);
  const end = rest.indexOf("\n  }");
  return end === -1 ? rest : rest.slice(0, end);
}

// THE SEVENTEEN DOORS, re-derived in THIS tree at 2.17.0 before any edit. Nine of the first review's anchors had moved,
// so each row names the function rather than a line number: a line number is a fact about one commit.
const DOORS = [
  { n: 1, name: "run create", file: "lib/jobs/post-run.js", ok: (src) => /\$\{door\.url\}\/v1\/runs\b/.test(src) },
  {
    n: 2,
    name: "spawn gate (readCapabilities)",
    file: "lib/jobs.js",
    ok: (src) => /readCapabilities\(this\.doorFor\(j\)\)/.test(bodyOf(src, "const modelOptions = reasoningModelOptions(reasoningEffort);")),
  },
  {
    n: 2,
    name: "spawn pre-flight refusal names the door it probed",
    file: "lib/features/spawn.js",
    ok: (src) => src.includes("gatewayRefusalText(transport, transport.url)"),
  },
  {
    n: 3,
    name: "event stream (streamOnce)",
    file: "lib/jobs.js",
    ok: (src) => /\$\{this\.doorFor\(j\)\.url\}\/v1\/runs\/\$\{j\.runId\}\/events/.test(bodyOf(src, "async streamOnce(j, runCtrl) {")),
  },
  {
    n: 4,
    name: "status poll (poll)",
    file: "lib/jobs.js",
    ok: (src) => /this\.doorFor\(j\)\.url/.test(bodyOf(src, "async poll(j) {")),
  },
  {
    n: 5,
    name: "quiet reaper (runProbe, the sweep and its 404 decision)",
    file: "lib/jobs.js",
    // The invite is still the resolver: `runProbe` names `this.doorFor(j)` once and reads `door.url` / `this.headersOf(door)`
    // from it, because the 404 it reads now has to say WHICH profile's prefix refused (queue row 1030). A door that fell
    // back to `api.url` would name neither. The marker carries the options bag `runProbe` grew (a caller-supplied
    // timeout), because a marker is a fact about the signature and the signature moved.
    ok: (src) => {
      const body = bodyOf(src, "async runProbe(j, {");
      return (
        /this\.doorFor\(j\)/.test(body) &&
        /\$\{door\.url\}\/v1\/runs\/\$\{j\.runId\}/.test(body) &&
        bodyOf(src, "async sweepOrphanedRuns(now = Date.now()) {").includes("this.runProbe(j)") &&
        bodyOf(src, "async decideRestoredRun(j, { pointers = null } = {}) {").includes("p.known === false")
      );
    },
  },
  {
    n: 6,
    name: "stop, reader cancel (stop)",
    file: "lib/jobs/control.js",
    ok: (src) => /\$\{this\.doorFor\(j\)\.url\}\/v1\/runs\/\$\{j\.runId\}\/stop/.test(bodyOf(src, "async stop(id) {")),
  },
  {
    n: 7,
    name: "stop, give-up and reap (stopRunAtGateway)",
    file: "lib/jobs.js",
    ok: (src) => /this\.doorFor\(j\)\.url/.test(bodyOf(src, "async stopRunAtGateway(j, { reason = \"\" } = {}) {")),
  },
  {
    n: 8,
    name: "steer",
    file: "lib/jobs/control.js",
    ok: (src) => /\$\{this\.doorFor\(j\)\.url\}\/v1\/runs\/\$\{j\.runId\}\/steer/.test(bodyOf(src, "async steer(id, text) {")),
  },
  {
    n: 9,
    name: "approval response and its retry",
    file: "lib/jobs/control.js",
    ok: (src) => {
      const body = bodyOf(src, "async approve(id, choice, requestId) {");
      return /\$\{this\.doorFor\(j\)\.url\}\/v1\/runs\/\$\{j\.runId\}\/approval/.test(body) && body.includes("const retry = await fetch");
    },
  },
  {
    n: 10,
    name: "clarify answer",
    file: "lib/jobs/control.js",
    ok: (src) => /\$\{this\.doorFor\(j\)\.url\}\/v1\/runs\/\$\{j\.runId\}\/clarify/.test(bodyOf(src, "async answerQuestion(id, answer, requestId, ctx = {}) {")),
  },
  {
    n: 11,
    name: "session delete (retireEphemeralSession)",
    file: "lib/jobs.js",
    ok: (src) => /this\.doorFor\(j\)/.test(bodyOf(src, "retireEphemeralSession(j) {")),
  },
  {
    n: 12,
    name: "model list",
    file: "lib/hermes-models.js",
    ok: (src) => src.includes("const d = door || api;") && src.includes("`${base}/api/model/options?refresh=true`"),
  },
  {
    n: 12,
    name: "model list, fed by the panel's own door",
    file: "server.js",
    ok: (src) => (src.match(/door: jobs\.panelDoor\(\)/g) || []).length >= 2,
  },
  {
    n: 13,
    name: "skills list, fed by the panel's own door",
    file: "routes/settings.js",
    ok: (src) => src.includes("gateway: jobs.panelDoor()"),
  },
  {
    n: 13,
    name: "approvals settings read (its local-gateway test)",
    file: "routes/settings.js",
    ok: (src) => (src.match(/gatewayUrl: jobs\.panelDoor\(\)\.url/g) || []).length >= 3,
  },
  {
    n: 14,
    name: "resolve unknown and reset (a run id answers on its own door)",
    file: "lib/assistant/reset.js",
    ok: (src) => src.includes("jobs.doorForRunId(runId)") && src.includes("/resolve-unknown"),
  },
  {
    n: 15,
    name: "compaction (compact)",
    file: "lib/jobs.js",
    ok: (src) => /this\.doorFor\(j\)\.url/.test(bodyOf(src, "async compact(id, { percent = null, now = Date.now() } = {}) {")),
  },
  {
    n: 16,
    name: "restart path (the proof turn's credentials)",
    file: "server.js",
    ok: (src) => src.includes("credentials: () => jobs.panelDoor()"),
  },
  {
    n: 16,
    name: "restart path (the proof turn reads url and key from that door)",
    file: "lib/restart-checks.js",
    ok: (src) => bodyOf(src, "export async function proveGatewayTurn({").includes("const url = String(api?.url || \"\")"),
  },
  {
    n: 17,
    name: "session attribution (every served profile's store)",
    file: "lib/activity.js",
    ok: (src) => src.includes("export function hermesStores(") && src.includes("servedProfiles({ home })") && src.includes("hermesStores()"),
  },
];

test("the default-base gate: every one of the 17 doors names the resolver, none builds a URL from the default base", () => {
  const failures = [];
  for (const door of DOORS) {
    const src = read(door.file);
    if (!door.ok(src)) failures.push(`door ${door.n} (${door.name}) in ${door.file} no longer reads the resolver`);
  }
  assert.deepEqual(failures, [], `doors that fell back to the default base:\n${failures.join("\n")}`);
});

test("the default-base gate: no door template builds a URL from api.url outside the resolver", () => {
  // The one shape a door takes when it stops asking the resolver. A message that PRINTS the listener is not a door, so
  // this is the template form only, and the resolver plus apiConfig are where `api.url` is legitimately read.
  const allowed = new Set(["lib/gateway-profile.js", "lib/hermes-runtime.js"]);
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(path.join(ROOT, dir))) {
      const rel = path.posix.join(dir, entry);
      const stat = statSync(path.join(ROOT, rel));
      if (stat.isDirectory()) walk(rel);
      else if (entry.endsWith(".js") && !entry.endsWith(".test.js")) files.push(rel);
    }
  };
  for (const dir of ["lib", "routes"]) walk(dir);
  files.push("server.js");
  const offenders = [];
  for (const rel of files) {
    if (allowed.has(rel)) continue;
    const src = read(rel);
    for (const m of src.matchAll(/\$\{[^}\n]*\bapi\.url\b[^}\n]*\}/g)) {
      offenders.push(`${rel}: ${m[0]}`);
    }
  }
  assert.deepEqual(offenders, [], `a door still builds its URL from the default base alone:\n${offenders.join("\n")}`);
});
