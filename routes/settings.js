// The settings prefix: the Settings panel's twenty-seven answers, lifted out of server.js's if-chain.
//
// Step 8 of docs/reports/module-map-2026-11-08.html moves one route prefix at a time into routes/, mounted from the
// PREFIX_MOUNTS table. routes/assistant-queue.js and routes/assistant-delete.js were the two rows cut out of lib/
// modules; routes/state.js was the first lifted out of server.js's own chain, routes/jobs.js the second,
// routes/pipelines.js the third, and this is the fourth and last. The twenty-six blocks below stood in that chain, in
// three runs with other routes between them, and they stand here in the same order, with the same literals, the same
// status codes and the same body sentences.
//
//   GET  /api/settings/sessions           the CLI's list limit, and whether the installed patch reads it.
//   GET  /api/settings/skills             every root a SKILL.md is read from, and what the gateway serves.
//   GET  /api/settings/permissions        the five config.yaml blocks in force, each one's file:line, the gateway's
//                                         surface and this panel's remote-write layer.
//   POST /api/settings/sessions           {listLimit|limit} - the one Hermes setting the CLI's picker obeys.
//   GET  /api/settings/approvals          approvals.timeout, and whether this panel may write it.
//   POST /api/settings/approvals          {timeoutSeconds|timeout} - the window a parked approval waits.
//   GET  /api/settings/provider           the endpoint every run talks to; never the key itself.
//   POST /api/settings/provider           {baseUrl?, apiKey?, clearKey?} - config.yaml's model block.
//   GET  /api/settings/provider/profiles  the saved (URL, key) pairs; each key is "set" and its last four.
//   POST /api/settings/provider/profiles  {id?, name, baseUrl, apiKey?} - save or update one pair.
//   POST /api/settings/provider/profiles/delete  {id} - delete one pair, and the key it held.
//   POST /api/settings/provider/apply     {id} - write a saved pair through the same writer the rows use.
//   GET  /api/settings/matrix             the bridge's process state.
//   POST /api/settings/matrix             {scriptPath?, pythonPath?, roomId?, autoStart?} - the whitelisted block.
//   POST /api/settings/matrix/start       start the bridge process.
//   POST /api/settings/matrix/stop        stop it.
//   POST /api/settings/matrix/test        one --self-test, with the state beside it.
//   POST /api/settings/push-project       {project, kind, value} - one project's two push controls.
//   POST /api/settings/push-repo          {repo, kind?, value?, force?} - one repository's defaults and override.
//   POST /api/settings/scan               {mode} - refresh everything, or only what is on screen.
//   POST /api/settings/scan-roots         {roots} - the folders the board scans, as a whole list.
//   POST /api/settings/cleanup            {agentCleanup} - the board's veto on an agent releasing its own tree.
//   POST /api/settings/initiative-tier    {tier} - how often a change to an initiative asks the reader: all, remove, own, none.
//   POST /api/settings/initiative-order   {mode} - the order the Initiatives tab draws in: recency (sort on entry) or position.
//   POST /api/settings/links-sort         {mode} - the order the Links tab draws in: edited (newest change first) or created.
//   POST /api/settings/chart-top          {count} - how many trees a project's chart draws before its arrow.
//   POST /api/settings/tree-caps          {perAssistant?, perBranch?} - the live-tree caps a SPAWN is refused on.
//   POST /api/settings/collapse-after     {seconds} - how long a collapsed parent keeps its children's folds.
//   POST /api/settings/task-price-limit  {usd} - the price a task card's total is warned against; 0 or empty is NO limit.
//   POST /api/settings/con-thought-side  {px} - the reasoning rows' own side margin beside the console's text margin.
//   POST /api/settings/con-thought-measure {ch} - the reasoning block's WIDTH, the measure of its reading column.
//   GET  /api/settings/prompt-budget    the prompt's sections, caps and the three turns the Prompt tab draws.
//   POST /api/settings/general            {threads?, worktreeSeconds?, briefingBudgetChars?} - the scan knobs.
//   POST /api/settings/columns            {hidden} - which of the chart's columns are not drawn.
//   POST /api/settings/looks              {projectHues?, termSize?, termWeight?, conRowSpace?, addBarBright?,
//                                         addBarTop?, cmdLook?, theme?, adopt?} - the panel's LOOKS, and the page's one-time
//                                         adoption (per name: an adopted field the file already holds is refused).
//
// The seam is the live config and the composition root's own facts. `getConfig` is a FUNCTION rather than the object
// boot handed in, because these routes both read the config and write it back (`config.agentCleanup = allowed`) and
// POST /api/reload REPLACES the object: a captured copy would answer from the boot's values and then report a save
// that never reached the object the page reads. Everything else travels in beside it: `jobs` and `registry` for the
// gateway and the project list, `assistant` for the turn budget, `scheduler` for the scan mode and the row cadence,
// `matrixBridge` for the bridge's process, `broadcast` and `snapshot` for the repaint a save makes, `settingsOut` for
// the shape the page paints, `log`, `patchPanelConfig`, the two push setters, the scan-root readers, the two config
// normalisers, `rebuildPool` for the one live swap, and the two paths the Permissions read names. The transport
// helpers are the ones server.js imports from lib/http/respond.js; this module imports no HTTP layer and defines none
// of sendJson, readBody or authorised, so a test can drive a route with a recorder and the wire bytes are the ones
// lib/http/respond.js writes.
//
// Every path is an exact compare - the mount table's prefix test is only what decides whether this file is asked at
// all - and a path or method this file does not answer falls through (`return false`) to the rest of server.js's
// chain, which is where the unmatched method answered before the cut, so `PUT /api/settings/sessions` is still the
// chain's own 404 rather than a 405 invented here.

import path from "node:path";
import { PUSH_CHOICES } from "../lib/push-permissions.js";
import {
  approvalState, writeApprovalTimeout, APPROVAL_TIMEOUT_MIN, APPROVAL_TIMEOUT_MAX,
  sessionSettings, writeSessionListLimit, SESSION_LIST_MIN, SESSION_LIST_MAX,
  providerState, writeProviderSettings,
} from "../lib/hermes-config.js";
import { listProfiles, saveProfile, deleteProfile, profileWithKey } from "../lib/provider-profiles.js";
import { matrixBlock, matrixPatchFrom } from "../lib/matrix-bridge.js";
import { readSkillsIndexCached } from "../lib/skills.js";
import { readPermissions } from "../lib/gateway-permissions.js";
import { chartColumnsFrom } from "../lib/chart-columns.js";
// The panel's four LOOKS: the theme colours, the console's size and weight and its row spacing, as config.json holds
// them. One validator and one normaliser, the same pair the boot loader uses, so a value this route stores is a value
// the next boot reads back unchanged.
import { LOOKS_FIELDS, looksCopy, looksField, looksHeld, looksFrom, describeLooks } from "../lib/looks.js";
// The live-tree caps' range, the one reading of a stored value, and the record a save keeps truthful. The same module
// the cut refuses through, so a number this route accepts is the number the next SPAWN meets.
import { TREE_CAP_MIN, TREE_CAP_MAX, treeCapSettingOf, treeCapAccepted } from "../lib/spawn-check.js";
// The initiative permission tier: the four levels, the value a save may write, and the row the Settings select draws.
import { INITIATIVE_TIERS, initiativeTierFrom, initiativeTierInfo } from "../lib/initiative-permissions.js";
import { INITIATIVE_ORDER_MODES, initiativeOrderModeFrom, initiativeOrderModeInfo } from "../lib/initiative-view-order.js";
import { LINK_SORT_MODES, linkSortModeFrom, linkSortModeInfo } from "../lib/link-view-order.js";
// Where config.yaml and the skill roots live: the same function the CLI patch and the gateway client read, so the
// Permissions tab and the Skills tab report on the home a run actually uses rather than a guessed one.
import { hermesHome } from "../lib/jobs.js";
// The assistant pane's frame vocabulary: the same validator the config loader uses, so a save cannot put a frame
// into config.json that the next boot would refuse.
import { DOCK_MODES, pickDock } from "../lib/assistant/config.js";

/** The prefix every path below sits under, and the row the mount table in server.js matches on. */
export const SETTINGS_PATH = "/api/settings";

// Which of the record's fields the FILE speaks about (lib/looks.js `looksHeld`). server.js keeps it on the live config
// beside the record it completes for the page; a config that came from elsewhere (a test's, a reload's) is read from
// the record itself.
const heldOf = (config) => (Array.isArray(config.looksHeld) ? config.looksHeld.slice() : looksHeld(config.looks));

export function createSettingsRoutes({
  getConfig,
  jobs,
  registry,
  assistant,
  scheduler,
  matrixBridge,
  broadcast,
  snapshot,
  // The board's own caches, dropped by a save whose value travels with the snapshot: /api/state answers the last
  // built text while a rebuild runs behind it, so a save that only broadcasts leaves the next read describing the
  // value from before it. Same rule the job store's status moves follow (server.js broadcastJobs and dropBoardText).
  dropBoardText,
  settingsOut,
  log,
  patchPanelConfig,
  pushKindOf,
  setProjectPushSetting,
  setRepoPushSetting,
  readScanRootsBody,
  scanRootsOut,
  applyScanRoots,
  chartTopCountFrom,
  collapseAfterSecondsFrom,
  taskPriceLimitUsdFrom,
  conThoughtSideFrom,
  conThoughtMeasureFrom,
  rebuildPool,
  CONFIG_PATH,
  HERE,
  DEFAULT_SCAN_ROOT,
  sendJson,
  readBody,
  authorised,
} = {}) {
  // Every value below is a seam this module does not own, and a missing one is a boot-time error rather than a 500 on
  // the first Settings open. The name in the message is the one the composition root forgot.
  const functions = {
    getConfig, broadcast, snapshot, settingsOut, log, patchPanelConfig, pushKindOf, setProjectPushSetting,
    setRepoPushSetting, readScanRootsBody, scanRootsOut, applyScanRoots, chartTopCountFrom,
    collapseAfterSecondsFrom, taskPriceLimitUsdFrom, conThoughtSideFrom, conThoughtMeasureFrom, rebuildPool, dropBoardText, sendJson, readBody, authorised,
  };
  for (const [name, fn] of Object.entries(functions)) {
    if (typeof fn !== "function") throw new Error(`createSettingsRoutes needs ${name} from the composition root`);
  }
  const values = { jobs, registry, scheduler, assistant, matrixBridge, DEFAULT_SCAN_ROOT };
  for (const [name, value] of Object.entries(values)) {
    if (!value) throw new Error(`createSettingsRoutes needs ${name} from the composition root`);
  }

  return async function settingsRoutes(req, res, route) {
    // The LIVE config, asked for once per request: these routes read it and write it back (`config.agentCleanup =
    // allowed` after the file is written), and POST /api/reload REPLACES the object. A copy captured at boot would
    // answer from the boot's values and then report a save that never reached the object settingsOut() paints.
    const config = getConfig();

    // ---- the one Hermes setting the panel can change ------------------------------------
    // approvals.timeout is the gateway's clock, not the panel's: the gate that waits for the answer
    // runs inside the process executing the turn. It lives in <HERMES_HOME>/config.yaml, so this
    // reads and writes there rather than config.json, and it refuses when the gateway is another
    // machine. Read on demand — it is opened from Settings, never folded into the 30 s snapshot.
    // ---- how many sessions the CLI's picker shows ------------------------------------------
    // `sessions.list_limit`, read by the local CLI patch. The store itself is not capped — this
    // reports what it actually holds, so "only ten are kept" is answerable — and `patched: false`
    // means the installed CLI has no patch (a `hermes update` replaced it), which makes the value
    // in config.yaml inert. Saying that is the point: a setting that quietly does nothing is worse
    // than no setting.
    if (route === "/api/settings/sessions" && req.method === "GET") {
      sendJson(res, 200, await sessionSettings());
      return true;
    }

    // ---- where these agents' skills are absorbed from ------------------------------------------
    // The Skills tab's whole answer, and the one read in Settings that opens more than one file: every
    // root Hermes reads skills from (the profile's own `skills/`, a junctioned directory as its own
    // source, `skills.create_dir`, `skills.external_dirs`, a trusted project's `.hermes/skills`), the
    // name and description out of each SKILL.md, and the gateway's `GET /v1/skills` for what a run is
    // actually SERVED. The tab is the only caller and the page asks on every load, so this goes through
    // lib/skills.js's ten-second memo (readSkillsIndexCached): one walk serves every load inside the
    // window — and a cached answer is served without awaits, which keeps it out of the slow-request ring
    // while a page-load burst holds the loop. A skill added a minute ago is still there next load, and a
    // gateway that cannot answer is a reason in the payload rather than a failed request.
    if (route === "/api/settings/skills" && req.method === "GET") {
      sendJson(
        res,
        200,
        await readSkillsIndexCached({
          home: hermesHome(),
          projects: registry.projects.map((p) => ({ name: p.name, path: p.path })),
          gateway: jobs.panelDoor(),
        }),
      );
      return true;
    }

    // ---- what permissions are in force, and where each one comes from ----------------------------
    // The Permissions tab's whole answer: the five config.yaml blocks the gateway actually reads
    // (parsed at request time, every row carrying its own file:line), the gateway's advertised
    // surface (a 401 is "not exposed, needs a token", never a guess at the features), and this
    // panel's remote-write layer — config.json's policy and lib/remote-writes.js's grants.
    // Read on demand, so the tab reports the file as it is now rather than a snapshot from boot.
    if (route === "/api/settings/permissions" && req.method === "GET") {
      sendJson(
        res,
        200,
        await readPermissions({
          home: hermesHome(),
          // THIS instance's config, as this process resolved it at boot — never `path.join(HERE, "config.json")`,
          // which is the checkout's file and is what a PANEL_CONFIG sandbox used to have reported back to it.
          panelConfigPath: CONFIG_PATH,
          modulePath: path.join(HERE, "lib", "remote-writes.js"),
          gateway: jobs.panelDoor(),
        }),
      );
      return true;
    }

    if (route === "/api/settings/sessions" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req);
      const state = await sessionSettings();
      if (!state.editable) {
        sendJson(res, 409, { ...state, error: state.reason || "not editable" });
        return true;
      }
      const limit = Number(body.listLimit ?? body.limit);
      if (!Number.isInteger(limit) || limit < SESSION_LIST_MIN || limit > SESSION_LIST_MAX) {
        sendJson(res, 400, {
          ...state,
          error: `the session list must be a whole number between ${SESSION_LIST_MIN} and ${SESSION_LIST_MAX}`,
        });
        return true;
      }
      try {
        writeSessionListLimit(limit);
      } catch (e) {
        sendJson(res, 500, { ...state, error: String((e && e.message) || e) });
        return true;
      }
      log(`sessions.list_limit = ${limit} written to ${state.configPath}`);
      sendJson(res, 200, {
        ...(await sessionSettings()),
        written: true,
        // The CLI reads config at start-up of each invocation, so the next /sessions uses it.
        note: "saved — the next hermes session's /sessions and /resume use it",
      });
      return true;
    }

    if (route === "/api/settings/approvals" && req.method === "GET") {
      sendJson(res, 200, approvalState({ gatewayUrl: jobs.panelDoor().url }));
      return true;
    }

    if (route === "/api/settings/approvals" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req);
      const state = approvalState({ gatewayUrl: jobs.panelDoor().url });
      if (!state.editable) {
        sendJson(res, 409, { ...state, error: state.reason || "not editable" });
        return true;
      }
      const seconds = Number(body.timeoutSeconds ?? body.timeout);
      if (!Number.isInteger(seconds) || seconds < APPROVAL_TIMEOUT_MIN || seconds > APPROVAL_TIMEOUT_MAX) {
        sendJson(res, 400, {
          ...state,
          error: `the approval window must be a whole number of seconds between ${APPROVAL_TIMEOUT_MIN} and ${APPROVAL_TIMEOUT_MAX}`,
        });
        return true;
      }
      try {
        writeApprovalTimeout(seconds);
      } catch (e) {
        sendJson(res, 500, { ...state, error: String((e && e.message) || e) });
        return true;
      }
      log(`approvals.timeout = ${seconds}s written to ${state.configPath}`);
      sendJson(res, 200, {
        ...approvalState({ gatewayUrl: jobs.panelDoor().url }),
        written: true,
        // Hermes re-reads config.yaml when the file signature changes and reads this per request,
        // so the next prompt uses the new window without restarting the gateway.
        note: "saved",
      });
      return true;
    }

    // The provider endpoint every run talks to: OpenRouter's URL and the key it authenticates with. The
    // key itself never leaves this process - GET reports whether one is set, where it came from and its
    // last four characters; POST writes into config.yaml's model block (the file the gateway re-reads).
    if (route === "/api/settings/provider" && req.method === "GET") {
      sendJson(res, 200, providerState());
      return true;
    }

    if (route === "/api/settings/provider" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const state = providerState();
      if (!state.editable) {
        sendJson(res, 409, { ...state, error: state.reason || "not editable" });
        return true;
      }
      try {
        const wrote = writeProviderSettings({
          baseUrl: body.baseUrl,
          apiKey: body.apiKey,
          clearKey: Boolean(body.clearKey),
        });
        const what = [wrote.wroteUrl ? "model.base_url" : null, wrote.wroteKey ? "model.api_key" : null, wrote.clearedKey ? "model.api_key removed" : null]
          .filter(Boolean)
          .join(", ");
        log(`${what || "provider settings"} written to ${wrote.configPath}`);
        sendJson(res, 200, {
          ...providerState(),
          written: true,
          note: "saved — the next run uses it; a run already in flight keeps the endpoint and key it started with",
        });
        return true;
      } catch (e) {
        sendJson(res, 400, { ...providerState(), error: String((e && e.message) || e) });
        return true;
      }
    }

    // ---- the saved provider profiles: a named (URL, key) pair ------------------------------
    // One store, four answers, and one rule that shapes all of them: a key is written here and applied here, and
    // no answer carries it back. What a list row says about a key is whether it is set and its last four — the
    // same sentence the config.yaml field already speaks. Apply is server-side for exactly that reason: the
    // browser names a profile, this process reads the key out of the state file and hands it to
    // writeProviderSettings, so the secret is never in a request body or in a response.
    // The path is lib/paths.js's (statePaths.providerProfilesFile, assigned onto this config at boot), never a
    // literal built here: it must stay inside the panel's own state folder and outside every checkout.
    const profilesFile = config.providerProfilesFile;

    if (route === "/api/settings/provider/profiles" && req.method === "GET") {
      sendJson(res, 200, listProfiles({ file: profilesFile }));
      return true;
    }

    if (route === "/api/settings/provider/profiles" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      try {
        const saved = saveProfile({ file: profilesFile, id: body.id || null, name: body.name, baseUrl: body.baseUrl, apiKey: body.apiKey });
        log(`provider profile ${saved.created ? "saved" : "updated"}: "${saved.profile.name}" (${saved.profile.baseUrl}) in ${profilesFile}`);
        sendJson(res, 200, {
          ...listProfiles({ file: profilesFile }),
          saved: saved.profile,
          note: saved.created
            ? `profile "${saved.profile.name}" saved — its key stays in the panel's own state folder, never in the repository`
            : `profile "${saved.profile.name}" updated${body.apiKey ? "" : " — the stored key was kept because the key box was empty"}`,
        });
        return true;
      } catch (e) {
        sendJson(res, Number(e.status) || 400, { ...listProfiles({ file: profilesFile }), error: String((e && e.message) || e) });
        return true;
      }
    }

    if (route === "/api/settings/provider/profiles/delete" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      try {
        const dropped = deleteProfile({ file: profilesFile, id: body.id });
        if (!dropped) {
          sendJson(res, 404, { ...listProfiles({ file: profilesFile }), error: `no profile with id ${String(body.id || "(none)")}` });
          return true;
        }
        log(`provider profile deleted: "${dropped.removed.name}" — its stored key was removed with it, from ${profilesFile}`);
        sendJson(res, 200, {
          ...listProfiles({ file: profilesFile }),
          removed: dropped.removed,
          note: `profile "${dropped.removed.name}" deleted, and the key it held with it`,
        });
        return true;
      } catch (e) {
        sendJson(res, Number(e.status) || 400, { ...listProfiles({ file: profilesFile }), error: String((e && e.message) || e) });
        return true;
      }
    }

    // Apply writes the chosen pair through the SAME function the URL/key rows use, so there is one writer of
    // model.base_url and model.api_key in this process and one set of checks on the way in.
    if (route === "/api/settings/provider/apply" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const state = providerState();
      if (!state.editable) {
        sendJson(res, 409, { ...state, error: state.reason || "not editable" });
        return true;
      }
      const profile = profileWithKey({ file: profilesFile, id: body.id });
      if (!profile) {
        sendJson(res, 404, { ...providerState(), error: `no saved profile with id ${String(body.id || "(none)")}` });
        return true;
      }
      if (!profile.apiKey) {
        sendJson(res, 400, { ...providerState(), error: `profile "${profile.name}" holds no key — open it and press Edit with a key in the box` });
        return true;
      }
      try {
        const wrote = writeProviderSettings({ baseUrl: profile.baseUrl, apiKey: profile.apiKey });
        log(`provider profile applied: "${profile.name}" (${profile.baseUrl}) -> ${wrote.configPath}`);
        sendJson(res, 200, {
          ...providerState(),
          applied: { id: profile.id, name: profile.name, baseUrl: profile.baseUrl },
          written: true,
          note: `profile "${profile.name}" applied — the next run uses it; a run already in flight keeps the endpoint and key it started with`,
        });
        return true;
      } catch (e) {
        sendJson(res, 400, { ...providerState(), error: String((e && e.message) || e) });
        return true;
      }
    }

    // ---- the Matrix bridge: a process this panel starts and stops ------------------------------
    // The bridge is a standalone Python program (Matrix sync + E2EE + the Hermes CLI), with its credentials in
    // bridge.env beside it. These routes are the whole of the panel's involvement. Nothing here opens that
    // file: `credentialsPresent` is whether it exists, and no answer carries a value from it.
    //
    // Liveness is the OS's answer for the pid this panel recorded, never the pid file's existence — a record
    // outlives the process it names (a crash, a reboot), and a stale one must never read as a running bot.
    if (route === "/api/settings/matrix" && req.method === "GET") {
      sendJson(res, 200, matrixBridge.state());
      return true;
    }

    // The four fields beside Start/Stop write through here. It accepts ONLY the keys lib/matrix-bridge.js names
    // (scriptPath, pythonPath, roomId, autoStart) and writes ONLY those into config.json's `matrix` block — a
    // `password` in the body is ignored and has nowhere to reappear, because the answer is the GET shape and the
    // written block is the whitelist. An empty roomId is saved as "no room set": start and self-test refuse loudly
    // rather than launching the bridge into nothing.
    if (route === "/api/settings/matrix" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const { values, error } = matrixPatchFrom(body);
      if (error) {
        sendJson(res, 400, { ...matrixBridge.state(), error });
        return true;
      }
      const next = matrixBlock(config.matrix, values);
      try {
        await patchPanelConfig({ matrix: next });
      } catch (e) {
        sendJson(res, 500, { ...matrixBridge.state(), error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      // The running panel answers from the same object the file now holds: a GET straight after the save reads the
      // new room, and the next boot spawn uses it too.
      config.matrix = next;
      log(`matrix bridge settings saved: script ${next.scriptPath || "(none)"} | interpreter ${next.pythonPath || "(none)"} | room ${next.roomId || "(none)"} | auto-start ${next.autoStart ? "on" : "off"}`);
      sendJson(res, 200, {
        ...matrixBridge.state(),
        note: `saved — ${next.roomId ? `room ${next.roomId}` : "no room set, so Start and Run self-test will refuse"} · auto-start ${next.autoStart ? "on" : "off"}`,
      });
      return true;
    }

    if (route === "/api/settings/matrix/start" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const out = await matrixBridge.start();
      const { status, ...body } = out;
      sendJson(res, Number(status) || 200, body);
      return true;
    }

    if (route === "/api/settings/matrix/stop" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const out = await matrixBridge.stop();
      const { status, ...body } = out;
      sendJson(res, Number(status) || 200, body);
      return true;
    }

    if (route === "/api/settings/matrix/test" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      // The self-test's own answer is the `ok`/`output`/`exitCode` triple the bridge defines; the state rides
      // along so the page can repaint the dot and the log from one response.
      const result = await matrixBridge.selfTest();
      sendJson(res, 200, { ...matrixBridge.state(), ...result });
      return true;
    }

    // ONE PROJECT'S TWO CONTROLS. The card's selects and the Settings → Repo tab both write here, one kind at a
    // time. The value must be one of the four — anything else is a 400 rather than a guess — and a project under a
    // repo force-override is a 409 naming the repository, because that select is rendered disabled and a hand-written
    // request must not slip past the same rule the page shows.
    if (route === "/api/settings/push-project" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const name = String(body.project || "").trim();
      const kind = pushKindOf(body.kind);
      if (!kind) {
        sendJson(res, 400, { error: "kind must be new or existing", settings: settingsOut() });
        return true;
      }
      if (!PUSH_CHOICES.includes(String(body.value || "").trim().toLowerCase())) {
        sendJson(res, 400, { error: `value must be one of: ${PUSH_CHOICES.join(", ")}`, settings: settingsOut() });
        return true;
      }
      const out = await setProjectPushSetting(name, { [kind]: body.value }, { by: "the project card" });
      if (out.error) {
        sendJson(res, out.status || 500, { error: out.error, settings: settingsOut() });
        return true;
      }
      sendJson(res, 200, { ok: true, project: name, resolved: out.resolved, settings: settingsOut(), note: `saved — ${name}: ${kind === "newBranches" ? "new" : "existing"} branches ${out.resolved[kind]}` });
      return true;
    }

    // ONE REMOTE REPOSITORY'S DEFAULTS (and its force-override). A repo section edits BOTH controls and the toggle
    // through this route, because they are one record in config.json and two writers would be two chances to lose a
    // key. The answer carries the settings again so every open tab repaints from the server's copy.
    if (route === "/api/settings/push-repo" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const repo = String(body.repo || "").trim();
      const patch = {};
      if (body.kind !== undefined || body.value !== undefined) {
        const kind = pushKindOf(body.kind);
        if (!kind) {
          sendJson(res, 400, { error: "kind must be new or existing", settings: settingsOut() });
          return true;
        }
        if (!PUSH_CHOICES.includes(String(body.value || "").trim().toLowerCase())) {
          sendJson(res, 400, { error: `value must be one of: ${PUSH_CHOICES.join(", ")}`, settings: settingsOut() });
          return true;
        }
        patch[kind] = body.value;
      }
      if (body.force !== undefined) {
        if (typeof body.force !== "boolean") {
          sendJson(res, 400, { error: "force must be true or false", settings: settingsOut() });
          return true;
        }
        patch.force = body.force;
      }
      if (!Object.keys(patch).length) {
        sendJson(res, 400, { error: "nothing to save: send kind+value, force, or both", settings: settingsOut() });
        return true;
      }
      const out = await setRepoPushSetting(repo, patch, { by: "the Settings → Repo tab" });
      if (out.error) {
        sendJson(res, out.status || 500, { error: out.error, settings: settingsOut() });
        return true;
      }
      sendJson(res, 200, { ok: true, repo, record: out.record, settings: settingsOut(), note: `${repo}: ${out.record.force ? "force-override ON — this repository's values win for every project in it" : "each project's own values win"}` });
      return true;
    }

    // Refresh everything, or only what is on screen. Server-side: the scans happen here, so the choice has to
    // outlive a tab and apply to whichever browser is open.
    if (route === "/api/settings/scan" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const mode = String(body.mode || "").toLowerCase() === "visible" ? "visible" : "all";
      try {
        await patchPanelConfig({ scanMode: mode });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      config.scanMode = mode;
      scheduler.cfg.scanMode = mode;
      // Switching back to "all" must not wait for the visibility heartbeat to lapse.
      if (mode === "all") scheduler.noteVisible(null);
      log(`scan mode: ${mode}`);
      dropBoardText();
      broadcast({ type: "snapshot", data: snapshot() });
      sendJson(res, 200, { ok: true, mode, settings: settingsOut() });
      return true;
    }

    // Which folders the board scans, as a WRITE. The body is the whole list (`{ roots: [...] }`), because the tab
    // edits a list rather than adding to a file behind the reader's back: remove a folder and it stops being scanned.
    // Every entry must be an absolute path to an existing folder, duplicates are refused, and an empty list is allowed
    // — it means the fallback (the folder this panel sits in), which the answer names so the page can say so.
    //
    // Discovery is re-run BEFORE the answer goes out. That is the half that makes the list useful without a restart:
    // the project registry walks the new roots, the store learns the projects under them, and the snapshot broadcast
    // after it repaints the board with one card per folder. A discovery that throws is logged, not turned into a 500:
    // the file is already written, and the next sweep will read it.
    if (route === "/api/settings/scan-roots" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const checked = await readScanRootsBody(body);
      if (checked.error) {
        sendJson(res, 400, { error: checked.error, ...(await scanRootsOut()) });
        return true;
      }
      try {
        await patchPanelConfig({ scanRoots: checked.roots });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}`, ...(await scanRootsOut()) });
        return true;
      }
      applyScanRoots(config, checked.roots);
      log(
        `scan roots: ${config.scanRootsConfigured.length ? config.scanRootsConfigured.join(", ") : `(none named — scanning ${DEFAULT_SCAN_ROOT})`}`,
      );
      let projects = null;
      try {
        projects = (await registry.refresh({ after: true })).length;
      } catch (e) {
        log(`discovery after the scan-roots write failed: ${String((e && e.message) || e)}`);
      }
      dropBoardText();
      broadcast({ type: "snapshot", data: snapshot() });
      sendJson(res, 200, { ok: true, projects, ...(await scanRootsOut()) });
      return true;
    }

    // Whether an agent may take its own tree off this disk once the work has landed: Settings → Board → Agents
    // clean up. Server-side like the two rows above, because this process is what hands out the RELEASE paragraph
    // and what sweeps the release executor — so the switch has to outlive a tab and apply to every browser.
    //
    // It is a VETO: on leaves each project's own `releaseWorktrees` grant deciding, so pressing it on never opens a
    // delete; off closes every project at once. Only a literal boolean in the body is written — a body that names
    // no `agentCleanup` writes OFF, because a delete permission that is assumed is not one.
    if (route === "/api/settings/cleanup" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const allowed = body.agentCleanup === true;
      try {
        await patchPanelConfig({ agentCleanup: allowed });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      config.agentCleanup = allowed;
      log(`agent cleanup: ${allowed ? "on — a project's own releaseWorktrees grant decides" : "off — no worktree is removed automatically"}`);
      dropBoardText(["settings"]);
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, { ok: true, agentCleanup: allowed, settings: settingsOut() });
      return true;
    }

    // How often the panel asks the reader before a change to an initiative (lib/initiative-permissions.js). Server-side
    // for the same reason the refresh mode is: the level lives in this panel's config.json, so it survives a restart and
    // applies to whichever browser is open - and to the workers, which have no browser at all. The route reads the live
    // config on every request, so a save takes effect on the next change rather than at the next boot.
    if (route === "/api/settings/initiative-tier" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const asked = String(body.tier ?? body.initiativeTier ?? "").trim().toLowerCase();
      if (!INITIATIVE_TIERS.includes(asked)) {
        sendJson(res, 400, { error: `the initiative tier is one of ${INITIATIVE_TIERS.join(", ")}, not ${asked || "(none)"}` });
        return true;
      }
      try {
        await patchPanelConfig({ initiativePermissions: asked });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      config.initiativePermissions = initiativeTierFrom(asked);
      const info = initiativeTierInfo(asked);
      log(`initiatives: permission tier is now ${asked} - ${info.hint}`);
      // The level travels in the snapshot (`settings.initiativeTier`), so the caches holding the last board are
      // dropped before the repaint: /api/state answers the last built text while a rebuild runs, and the settings
      // select would otherwise open on the level from before this save. The part it moved is named, so the commit
      // after it is that field and not the board (queue row 1365).
      dropBoardText(["settings"]);
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, { ok: true, initiativeTier: config.initiativePermissions, tier: info, settings: settingsOut() });
      return true;
    }

    // THE ORDER THE INITIATIVES TAB DRAWS IN (lib/initiative-view-order.js): `recency` sorts the unpinned cards by
    // their last modification when the tab is entered, `position` draws the order the arrows set. Server-side like the
    // tier above and for the same reasons: the mode lives in this panel's config.json, so it survives a restart and
    // applies to whichever browser is open, and the tab reads it on the document it already draws. A value outside the
    // two is refused by name rather than stored as a third, unreadable mode.
    if (route === "/api/settings/initiative-order" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const asked = String(body.mode ?? body.initiativeOrder ?? "")
        .trim()
        .toLowerCase();
      if (!INITIATIVE_ORDER_MODES.includes(asked)) {
        sendJson(res, 400, { error: `the initiative order is one of ${INITIATIVE_ORDER_MODES.join(", ")}, not ${asked || "(none)"}` });
        return true;
      }
      try {
        await patchPanelConfig({ initiativeOrder: asked });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      config.initiativeOrder = initiativeOrderModeFrom(asked);
      const info = initiativeOrderModeInfo(asked);
      log(`initiatives: the list is drawn ${info.label} - ${info.hint}`);
      // The mode travels with the initiatives document (routes/initiatives-read.js `orderMode`), whose own memo keys
      // on it; dropping the board text keeps the snapshots from describing the mode from before this save. The board
      // frame's part here is `settings` alone (queue row 1365).
      dropBoardText(["settings"]);
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, { ok: true, mode: config.initiativeOrder, orderMode: { id: info.id, label: info.label, hint: info.hint }, settings: settingsOut() });
      return true;
    }

    // THE ORDER THE LINKS TAB DRAWS IN (lib/link-view-order.js): `edited` sorts the rows by their newest change (the
    // registry's own answer, and the default), `created` by the instant they were filed. Server-side like the switch
    // above and for the same reasons: the mode lives in this panel's config.json, so it survives a reload and a restart
    // and applies to whichever browser is open. The tag filter, the initiative chip and the search box are unchanged -
    // they narrow which rows are drawn, and this decides the order those rows are drawn in. A value outside the two is
    // refused by name rather than stored as a third, unreadable mode.
    if (route === "/api/settings/links-sort" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const asked = String(body.mode ?? body.linksSort ?? "")
        .trim()
        .toLowerCase();
      if (!LINK_SORT_MODES.includes(asked)) {
        sendJson(res, 400, { error: `the links order is one of ${LINK_SORT_MODES.join(", ")}, not ${asked || "(none)"}` });
        return true;
      }
      try {
        await patchPanelConfig({ linksSort: asked });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      config.linksSort = linkSortModeFrom(asked);
      const info = linkSortModeInfo(asked);
      log(`links: the tab is drawn ${info.label} - ${info.hint}`);
      // The mode travels with every snapshot (`settings.linksSort`) and the pane sorts what it already holds from it,
      // so the board text is dropped before the repaint: /api/state answers the last built text while a rebuild runs.
      dropBoardText(["settings"]);
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, { ok: true, mode: config.linksSort, sort: { id: info.id, label: info.label, hint: info.hint }, settings: settingsOut() });
      return true;
    }

    // How many worktrees a project's chart draws before its arrow lists the rest, so the board can open on the top
    // of each chart. Server-side for the same reason the refresh mode is: the number goes into this panel's own
    // config.json, so it survives a restart and applies to whichever browser is open — and it is the config.json the
    // reader edits by hand. `count: 0` draws every tree.
    if (route === "/api/settings/chart-top" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const count = chartTopCountFrom(body.count);
      try {
        await patchPanelConfig({ chartTopCount: count });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      config.chartTopCount = count;
      log(`chart: ${count ? `the top ${count} worktree${count === 1 ? "" : "s"} drawn (the chart's arrow shows the rest)` : "every worktree drawn"}`);
      dropBoardText();
      broadcast({ type: "snapshot", data: snapshot() });
      sendJson(res, 200, { ok: true, count, settings: settingsOut() });
      return true;
    }

    // How long a parent the reader collapsed keeps the cards under it as they were before the page writes every one
    // of them into its remembered fold set. Server-side like the age threshold above: the number goes into this
    // panel's own config.json, so it survives a restart and applies to whichever browser is open. `seconds: 0`
    // disables the cascade — a collapsed parent then leaves its children's folds alone, which is what the panel did
    // before this row existed.
    if (route === "/api/settings/collapse-after" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const seconds = collapseAfterSecondsFrom(body.seconds);
      try {
        await patchPanelConfig({ collapseAfterSeconds: seconds });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      config.collapseAfterSeconds = seconds;
      log(`collapse cascade: ${seconds ? `a parent collapsed for ${seconds}s minimizes every card under it` : "off — a collapsed parent leaves its cards as they are"}`);
      dropBoardText(["settings"]);
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, { ok: true, seconds, settings: settingsOut() });
      return true;
    }

    // THE TASK CARD'S PRICE LIMIT (queue row 1322). The card's total is coloured against this number, and until this
    // route existed the number was a constant in the renderer, so a reader could not calibrate a warning that fires at a
    // fixed figure. Ten dollars is the DEFAULT (TASK_PRICE_LIMIT_USD_DEFAULT, server.js), which is what the card did
    // before this row, so a panel that never saves this route behaves exactly as it did.
    //
    // ZERO OR EMPTY IS NO LIMIT, and it is stored as 0 rather than as an absence: the card still draws its total, in the
    // neutral colour, and its hover says nothing is limited. Storing the reader's 0 is what makes the next boot read the
    // DECISION instead of falling back to the default.
    //
    // Everything else that is not a number of dollars at or above 0 is REFUSED BY NAME before anything is written. The
    // route does not lean on the boot normaliser's default for a bad value: a typo in this box must never quietly switch
    // the warning back on at ten dollars while the reader believes they set something else.
    if (route === "/api/settings/task-price-limit" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      if (body.usd === undefined) {
        sendJson(res, 400, { error: "pass usd (the price limit in dollars; 0 or an empty value means NO limit)" });
        return true;
      }
      const blank = body.usd === null || body.usd === "";
      const asked = blank ? 0 : Number(body.usd);
      if (!blank && (!Number.isFinite(asked) || asked < 0)) {
        sendJson(res, 400, {
          error: `the price limit must be a number of dollars at or above 0, or empty for no limit - got ${JSON.stringify(body.usd)}`,
        });
        return true;
      }
      const usd = taskPriceLimitUsdFrom(blank ? 0 : asked);
      try {
        await patchPanelConfig({ taskPriceLimitUsd: usd });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      config.taskPriceLimitUsd = usd;
      log(
        usd
          ? `task price limit: ${usd.toFixed(2)} USD - a task card's total is coloured against it`
          : "task price limit: none - a task card's total is drawn neutral and nothing is marked",
      );
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, { ok: true, usd, settings: settingsOut() });
      return true;
    }

    // THE REASONING ROWS' OWN SIDE MARGIN (queue row 1308, floor and ceiling settled by row 1461). A thinking row's
    // inset was the console text side margin (--con-side, 10px) and nothing else, so the reader could not set the
    // reasoning apart from the output under it: moving the console's text moved every line with it. Ten px is the
    // DEFAULT (CON_THOUGHT_SIDE_DEFAULT, server.js), which is exactly the inset the rows take today, so a panel that
    // never saves this route draws what it drew before the row existed.
    //
    // THE RANGE IS 10..60 AND ITS FLOOR IS NOT ARBITRARY: the number is an inset counted from the console's box edge,
    // and the console spends its own --con-side as padding, so the row's margin is the difference - anything under ten
    // is a NEGATIVE margin on a console at its default margin, which is how the reasoning came to sit over the
    // console's left padding. A stored 0..9 from row 1308's wider range is migrated up to ten at boot (server.js
    // loadConfig), so this route never has to write one.
    //
    // A value that is not a whole number of px inside 10..60 is REFUSED BY NAME before anything is written, the rule the
    // caps and the price limit follow: a save that quietly stored something else would leave the box showing one number
    // while the reasoning is drawn at another. The boot normaliser (server.js conThoughtSideFrom) is the forgiving half,
    // for a file edited by hand.
    if (route === "/api/settings/con-thought-side" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      if (body.px === undefined) {
        sendJson(res, 400, { error: "pass px (the reasoning rows' side margin in pixels, 10 to 60)" });
        return true;
      }
      const asked = Number(body.px);
      if (body.px === "" || body.px === null || !Number.isFinite(asked) || asked !== Math.round(asked) || asked < 10 || asked > 60) {
        sendJson(res, 400, {
          error: `the thought side margin must be a whole number of px from 10 to 60 - got ${JSON.stringify(body.px)}; under 10 the row would be a negative margin, outside the console's text column`,
        });
        return true;
      }
      const px = conThoughtSideFrom(asked);
      try {
        await patchPanelConfig({ conThoughtSide: px });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      config.conThoughtSide = px;
      log(`thought side margin: ${px}px - the reasoning rows keep their own inset (10px is the console text margin, and the floor)`);
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, { ok: true, px, settings: settingsOut() });
      return true;
    }

    // THE REASONING BLOCK'S OWN WIDTH (queue row 1475). The row's side margin above moves WHERE the thought sits;
    // this is how WIDE it is, and until this row that width was a hard-coded 68ch in public/console.css that no
    // setting could reach - the reader could widen the gutters and the column never moved. It is a PANEL setting for
    // the same reason the side margin is: the dial has to survive a restart and reach every browser. The stylesheet
    // reads it as one CSS variable (--con-thought-measure) with 68ch as the fallback, and BOTH of its hard-coded
    // uses read that variable - the block's max-width and the row's 92px live-mark reservation - so a wider column
    // reserves its own room instead of being drawn under the live mark. A panel that never saves it draws the 68
    // characters everyone has had since row 1389.
    //
    // THE RANGE IS 40..140, AND BOTH ENDS ARE ABOUT WHAT THE DIAL CLAIMS: under 40 characters the column stops being
    // the reading measure row 1389 built, and past 140 the block is wider than any console this board draws, so it
    // fills the row whatever the number says - a dial that no longer moves what it names. A value that is not a
    // whole number of ch inside the range is REFUSED BY NAME before anything is written, the rule the side margin and
    // the caps follow. The boot normaliser (server.js conThoughtMeasureFrom) is the forgiving half, for a file edited
    // by hand.
    if (route === "/api/settings/con-thought-measure" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      if (body.ch === undefined) {
        sendJson(res, 400, { error: "pass ch (the reasoning block's width in characters, 40 to 140)" });
        return true;
      }
      const asked = Number(body.ch);
      if (body.ch === "" || body.ch === null || !Number.isFinite(asked) || asked !== Math.round(asked) || asked < 40 || asked > 140) {
        sendJson(res, 400, {
          error: `the thought width must be a whole number of ch from 40 to 140 - got ${JSON.stringify(body.ch)}`,
        });
        return true;
      }
      const ch = conThoughtMeasureFrom(asked);
      try {
        await patchPanelConfig({ conThoughtMeasure: ch });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      config.conThoughtMeasure = ch;
      log(`thought width: ${ch}ch - the reasoning block's reading column (68ch is the default and the sheet's fallback)`);
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, { ok: true, ch, settings: settingsOut() });
      return true;
    }

    // THE TWO LIVE-TREE CAPS a SPAWN is refused on (Settings > Board). Both default to the compiled numbers
    // (lib/spawn-check.js), so a panel that has never touched this row behaves exactly as it did before the row
    // existed. The numbers live in this panel's config.json, so they survive a restart and apply to every browser,
    // and they are written onto the LIVE config object here: `Assistant#cutCapCheck` reads them on every cut, so the
    // very next SPAWN meets the new number without a restart.
    //
    // A value that is not a whole number inside the range is REFUSED BY NAME rather than clamped or silently
    // defaulted: the reader typed it, and a cap that quietly does something other than what the box says is worse
    // than one that says no. Both halves are validated before either is written, so a request naming a good
    // perAssistant and a bad perBranch stores nothing.
    if (route === "/api/settings/tree-caps" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const asked = ["perAssistant", "perBranch"].filter((key) => body[key] !== undefined);
      if (!asked.length) {
        sendJson(res, 400, {
          error: "pass perAssistant (live trees per assistant) or perBranch (live child trees per turnover branch)",
        });
        return true;
      }
      const patch = {};
      if (body.perAssistant !== undefined) {
        const n = treeCapSettingOf(body.perAssistant);
        if (n === null) {
          sendJson(res, 400, {
            error: `the live trees per assistant must be a whole number between ${TREE_CAP_MIN} and ${TREE_CAP_MAX} - got ${JSON.stringify(body.perAssistant)}`,
          });
          return true;
        }
        patch.treeCapPerAssistant = n;
      }
      if (body.perBranch !== undefined) {
        const n = treeCapSettingOf(body.perBranch);
        if (n === null) {
          sendJson(res, 400, {
            error: `the live child trees per turnover branch must be a whole number between ${TREE_CAP_MIN} and ${TREE_CAP_MAX} - got ${JSON.stringify(body.perBranch)}`,
          });
          return true;
        }
        patch.treeCapPerBranch = n;
      }
      try {
        await patchPanelConfig(patch);
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      if (patch.treeCapPerAssistant !== undefined) config.treeCapPerAssistant = patch.treeCapPerAssistant;
      if (patch.treeCapPerBranch !== undefined) config.treeCapPerBranch = patch.treeCapPerBranch;
      // THE SOURCE RECORD FOLLOWS THE SAVE (queue row 1230): the value this route just wrote is the value in force, so
      // the record /api/state serves stops warning about it. The OTHER key keeps whatever the boot found - a save of
      // one cap must not clear a warning about the other, which is still the rejected one in the file.
      const sources = config.treeCapSources && typeof config.treeCapSources === "object" ? config.treeCapSources : {};
      config.treeCapSources = {
        ...sources,
        ...(patch.treeCapPerAssistant !== undefined ? { perAssistant: treeCapAccepted(sources.perAssistant, patch.treeCapPerAssistant) } : {}),
        ...(patch.treeCapPerBranch !== undefined ? { perBranch: treeCapAccepted(sources.perBranch, patch.treeCapPerBranch) } : {}),
      };
      config.settingsWarnings = [config.treeCapSources.perAssistant?.warning, config.treeCapSources.perBranch?.warning].filter(Boolean);
      const said = [];
      if (patch.treeCapPerAssistant !== undefined) said.push(`${patch.treeCapPerAssistant} live tree${patch.treeCapPerAssistant === 1 ? "" : "s"} per assistant`);
      if (patch.treeCapPerBranch !== undefined) said.push(`${patch.treeCapPerBranch} live child tree${patch.treeCapPerBranch === 1 ? "" : "s"} per turnover branch`);
      log(`tree caps: ${said.join(" · ")} - a cut past either one is refused with that number`);
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, {
        ok: true,
        treeCapPerAssistant: config.treeCapPerAssistant,
        treeCapPerBranch: config.treeCapPerBranch,
        settings: settingsOut(),
      });
      return true;
    }

    // ---- the prompt's own budget, for the Prompt tab ------------------------------------------
    // Read on demand: it measures the assistant's NEXT turn, so the answer is stale the moment a rule,
    // a note, a watch, a project or the charter changes. `promptBudget()` is READ-ONLY - it does not
    // advance the charter's send record or the board's sweep tick - so opening the tab cannot make the
    // next real turn a marker for text nobody was sent. The caps and the section table live in
    // lib/assistant/prompt-budget.js, which the briefing builder itself imports.
    if (route === "/api/settings/prompt-budget" && req.method === "GET") {
      try {
        sendJson(res, 200, assistant.promptBudget());
      } catch (err) {
        sendJson(res, 500, { error: `the prompt budget could not be measured: ${(err && err.message) || String(err)}` });
      }
      return true;
    }

    // ---- Settings → General: what the panel costs the machine -------------------------------------
    // Three numbers that were config.json-only until now, and one route for all three because they are one
    // surface: how many git scans run at once (`threads`), how often a row is re-read (`worktreeSeconds`), and the
    // ceiling on what one assistant turn appends (`briefingBudgetChars`, stored on the assistant, not here). The
    // fourth field is not a number: `dockMode` is the assistant pane's frame, one choice for every assistant, which
    // became the panel's when it moved out of each assistant's own Settings pane.
    //
    // `threads` and `worktreeSeconds` are the spawn knobs. Measured on this machine, a CreateProcess costs 0.6-4.7s
    // under the endpoint agent, and the scan pool was running five of them continuously beside every agent tool
    // call; a panel at 5s x 5 workers is the load the fleet's own commands then queue behind. The route applies
    // both LIVE: a new pool replaces the old one (the scheduler takes the reference, and the retired pool closes
    // its workers once their scan returns), and the cadence is written into the scheduler's own cfg, so no restart
    // is needed and nothing on the board is dropped.
    //
    // `briefingBudgetChars` rides the assistant's OWN settings route (/api/assistant/settings) because it belongs
    // to that file; this route names it only so one Save can carry all three. It is forwarded there and reported
    // back in the same answer, and a refused value leaves the other two unwritten only when it is refused first.
    if (route === "/api/settings/general" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const int = (value, lo, hi) => {
        const n = Number(value);
        if (!Number.isFinite(n)) return null;
        const rounded = Math.round(n);
        return rounded < lo || rounded > hi ? null : rounded;
      };
      const threads = body.threads === undefined ? config.threads : int(body.threads, 1, 16);
      const worktreeSeconds = body.worktreeSeconds === undefined ? config.worktreeSeconds : int(body.worktreeSeconds, 5, 120);
      const budget = body.briefingBudgetChars === undefined ? null : int(body.briefingBudgetChars, 0, 40_000);
      // THE PANE'S FRAME, one choice for every assistant's pane. `pickDock(value, null)` is the validator: anything
      // that is not one of the two modes is refused here, by name, rather than written and read back as a default.
      const dockAsked = body.dockMode !== undefined;
      const dockMode = dockAsked ? pickDock(body.dockMode, null) : config.dockMode;
      if (threads === null) {
        sendJson(res, 400, { error: "scan workers must be a whole number from 1 to 16" });
        return true;
      }
      if (worktreeSeconds === null) {
        sendJson(res, 400, { error: "row refresh must be a whole number of seconds from 5 to 120" });
        return true;
      }
      if (dockAsked && dockMode === null) {
        sendJson(res, 400, { error: `the assistant pane must be ${DOCK_MODES.join(" or ")}` });
        return true;
      }
      if (body.briefingBudgetChars !== undefined && budget === null) {
        sendJson(res, 400, { error: "the turn briefing budget must be a whole number of characters from 0 (off) to 40000" });
        return true;
      }
      const patch = {};
      if (threads !== config.threads) patch.threads = threads;
      if (worktreeSeconds !== config.worktreeSeconds) patch.worktreeSeconds = worktreeSeconds;
      if (dockAsked && dockMode !== config.dockMode) patch.dockMode = dockMode;
      if (Object.keys(patch).length) {
        try {
          await patchPanelConfig(patch);
        } catch (e) {
          sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
          return true;
        }
      }
      if (patch.worktreeSeconds !== undefined) {
        config.worktreeSeconds = worktreeSeconds;
        if (scheduler && scheduler.cfg) scheduler.cfg.worktreeSeconds = worktreeSeconds;
        log(`row refresh: every ${worktreeSeconds}s`);
      }
      if (patch.threads !== undefined) {
        config.threads = threads;
        // The swap is the composition root's: `pool` is a binding in server.js and the scheduler holds its
        // reference, so this route asks for it by name. RETIRE, never close: the save runs while the fleet is being
        // scanned, and `close()` would terminate workers mid-scan.
        rebuildPool(threads);
        log(`scan workers: ${threads} (the pool was rebuilt live; the old one retires when its scans settle)`);
      }
      if (patch.dockMode !== undefined) {
        config.dockMode = dockMode;
        // THE PER-ASSISTANT KEY IS RETIRED IN THE SAME BREATH. A second copy of a panel-wide choice is a value that
        // can disagree with the panel — the thing this move exists to end — so every assistant's file loses the
        // `dock` key as soon as the panel's own key exists. `from` is the assistant the PAGE was showing, which is
        // the value the one-time migration adopted; it is not a write, only the name in the log line.
        const dropped = assistant.retireDockField();
        const cameFrom = assistant.assistants.find((a) => a.id === String(body.from || "")) || null;
        log(
          `pane frame: ${dockMode} — the panel's one frame${cameFrom ? `, taken from ${cameFrom.name} (the assistant the panel was showing)` : ""}${
            dropped.length ? `; ${dropped.length} per-assistant value${dropped.length === 1 ? "" : "s"} retired` : ""
          }`,
        );
      }
      let settings = settingsOut();
      if (budget !== null) {
        try {
          const saved = assistant.setSettingsFor(undefined, { briefingBudgetChars: budget });
          settings = { ...settings, briefingBudgetChars: saved.briefingBudgetChars };
          log(`turn briefing budget: ${budget ? `${budget} chars` : "off — a turn is sent whole"}`);
        } catch (e) {
          sendJson(res, 400, { error: String((e && e.message) || e) });
          return true;
        }
      }
      dropBoardText(["settings"]);
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, { ok: true, settings });
      return true;
    }

    // Which of the worktree chart's columns are drawn. Server-side like the age threshold above: the list goes into
    // this panel's own config.json, so it survives a restart and applies to whichever browser is open. The body names
    // the columns to HIDE, not the ones to show, so a column added to the chart later arrives visible for every
    // reader; lib/chart-columns.js is the one place that decides which ids are real.
    if (route === "/api/settings/columns" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const hidden = chartColumnsFrom(body.hidden);
      try {
        await patchPanelConfig({ hiddenColumns: hidden });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}` });
        return true;
      }
      config.hiddenColumns = hidden;
      log(`chart columns: ${hidden.length ? `${hidden.join(", ")} hidden` : "all drawn"}`);
      // `settings`, not a snapshot: the page has to rebuild the tables (a hidden column is a missing cell in every
      // row), and that is what the settings handler does for every open tab. The record is the frame's part (row 1365).
      dropBoardText(["settings"]);
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, { ok: true, hidden, settings: settingsOut() });
      return true;
    }

    // ---- the panel's four LOOKS ---------------------------------------------------------------
    // The project theme colours (Ctrl+click a project's title row), the console's text size and weight, and the
    // console's row spacing. They were localStorage-only until this route existed, which made them per ORIGIN: the
    // same reader opening the board on 0.0.0.0, localhost or 127.0.0.1 saw three different sets, and a browser that
    // keeps no site data had none at all. They are the reader's picture of the whole panel, so they live in its
    // config.json and every browser draws the same ones.
    //
    // `adopt: true` is the ONE-TIME ADOPTION, and it is a compare-and-set rather than a write: the page posts its own
    // browser's values only when /api/state answered `looks: null` (this file has no record), and this route stores
    // them only while that is STILL true. Two browsers opening an empty server at the same moment therefore end on
    // one record - the first writes it, the second is handed the first one's values and paints those (adopted:false).
    // Without the guard the second tab's stale cache would overwrite the record the reader just made in the first.
    //
    // A partial body saves those fields only: changing the console size must not have to resend the project colours
    // it did not touch. Every field is validated BY NAME before anything is written (lib/looks.js), so a refused
    // value leaves the file exactly as it was rather than half saved.
    if (route === "/api/settings/looks" && req.method === "POST") {
      if (!authorised(req, config.token)) {
        sendJson(res, 403, { error: "bad or missing x-panel-token" });
        return true;
      }
      const body = await readBody(req).catch(() => ({}));
      const asked = LOOKS_FIELDS.filter((field) => body[field] !== undefined);
      if (!asked.length) {
        sendJson(res, 400, {
          error: `nothing to save: send ${LOOKS_FIELDS.join(", ")}, or adopt: true with the page's values`,
          settings: settingsOut(),
        });
        return true;
      }
      const patch = {};
      for (const field of asked) {
        const checked = looksField(field, body[field]);
        if (!checked.ok) {
          sendJson(res, 400, { error: checked.error, settings: settingsOut() });
          return true;
        }
        patch[field] = checked.value;
      }
      // The adoption, and the only place it is decided: a field the record already HOLDS is never overwritten by a
      // page's guess. The check is per NAME, not per record: a config.json written before the add-agent bar's green
      // and the command card's numbers existed holds the first four, and this browser's saved green is still the
      // reader's only copy of it - so that one may be adopted (once) while the four keep the values the file has.
      const adopting = body.adopt === true;
      const heldBefore = heldOf(config);
      const missing = adopting ? asked.filter((field) => !heldBefore.includes(field)) : asked;
      if (!missing.length) {
        log(`looks: this panel already holds ${asked.join(", ")} - this browser's values were NOT adopted`);
        sendJson(res, 200, {
          ok: true,
          adopted: false,
          adoptedFields: [],
          looks: looksCopy(config.looks),
          looksHeld: heldBefore,
          settings: settingsOut(),
        });
        return true;
      }
      // A partial save on a panel with no record yet writes a WHOLE record: the fields nobody named are the defaults,
      // which is what the page is drawing for them already. The command card's seven numbers are merged on top of
      // the record's own, so a body that names one row keeps the other six. The three fields this row added are
      // written only when the body named them: a name nobody has ever saved stays ABSENT in the file, which is what
      // lets the next browser adopt its own cache for it instead of having a default painted over it. `merged` starts
      // from the fields the FILE holds, not from the live record - the live one is complete, and starting from it
      // would write a default for every name nobody has ever chosen.
      const merged = {};
      for (const field of heldBefore) merged[field] = config.looks[field];
      for (const field of missing) {
        merged[field] = field === "cmdLook" ? { ...(merged.cmdLook || {}), ...patch[field] } : patch[field];
      }
      const next = looksFrom(merged);
      const stored = {
        projectHues: next.projectHues,
        termSize: next.termSize,
        termWeight: next.termWeight,
        conRowSpace: next.conRowSpace,
      };
      for (const field of ["addBarBright", "addBarTop", "cmdLook", "theme"]) {
        if (merged[field] !== undefined) stored[field] = next[field];
      }
      try {
        await patchPanelConfig({ looks: stored });
      } catch (e) {
        sendJson(res, 500, { error: `could not write config.json: ${String((e && e.message) || e)}`, settings: settingsOut() });
        return true;
      }
      config.looks = next;
      config.looksHeld = looksHeld(stored);
      const heldAfter = config.looksHeld;
      log(`looks: ${adopting ? `adopted this browser's ${missing.join(", ")} - ` : ""}${describeLooks(next)}`);
      // The record travels in every snapshot, so the caches holding the last board are dropped before the answer
      // goes out: /api/state serves the last built text while a rebuild runs behind it, and a second tab would
      // otherwise paint the values from before this save. `settings` is the part it moved, so the commit after it is
      // that record and not the board (queue row 1365).
      dropBoardText(["settings"]);
      broadcast({ type: "settings", settings: settingsOut() });
      sendJson(res, 200, { ok: true, adopted: adopting, adoptedFields: adopting ? missing : [], looks: looksCopy(next), looksHeld: heldAfter, settings: settingsOut() });
      return true;
    }

    // A path or method this file does not answer is not its own: `false` hands the request back to the rest of
    // server.js's chain, which is where it was answered before the cut.
    return false;
  };
}
