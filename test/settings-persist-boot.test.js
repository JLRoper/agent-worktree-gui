// Every settings surface the reader can move, proved across a REAL node restart.
//
// The difference between "the panel says 6" and "the panel says 6 after it has been stopped and started again" is the
// whole of this file. A settings route that writes only the live object answers every assertion taken before a
// restart, so the two-boot shape is the only one that tests the promise the Settings window makes: a saved value is
// still there tomorrow.
//
// The surfaces, in the order the pane draws them:
//
//   General      threads, worktreeSeconds, dockMode, briefingBudgetChars
//   Board        chartTopCount, collapseAfterSeconds, the two live-tree caps, agent cleanup, scan mode,
//                the initiative tier and order, the links sort
//   Columns      hiddenColumns
//   Push         the repository defaults (and their force-override) and one project's own row
//   Assistant #1 its knobs in assistant.json, and the role prompt / escalation list in its own settings file
//   Extra        one created assistant's knobs, role prompt, cadence and gateway profile
//   Gateway      sessions.list_limit, approvals.timeout and model.base_url in HERMES_HOME/config.yaml
//
// The gateway three are written through the panel's one-line editors into a throwaway config.yaml, so the restart
// proves the file is where the value went - not the panel's memory of it.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { boot, configureRepo, git, post, stopBootedPanels, waitFor, waitForState } from "../tools/panel-testkit.mjs";

after(stopBootedPanels);

const slash = (p) => String(p || "").replace(/\\/g, "/");

// A repo the board can discover, so the Push tab's per-project row has a project to write against.
async function makeRepo(root) {
  const repo = path.join(root, "demo");
  await mkdir(repo, { recursive: true });
  await git(repo, ["init", "-q", "-b", "main"]);
  configureRepo(repo);
  await writeFile(path.join(repo, "README.md"), "demo\n", "utf8");
  await git(repo, ["add", "README.md"]);
  await git(repo, ["commit", "-qm", "init"]);
  return repo;
}

// A config.yaml with the three blocks the gateway editors touch, written the way a real install has it (comments and
// all) so the panel's line editor is exercised rather than a JSON round-trip of its own creation.
const HERMES_CONFIG = [
  "# a minimal Hermes config for the restart test",
  "model:",
  "  default: \"probe/model\"",
  "  base_url: \"https://openrouter.ai/api/v1\"",
  "approvals:",
  "  timeout: 300",
  "  mode: manual",
  "sessions:",
  "  list_limit: 10",
  "",
].join("\n");

test("every settings surface survives a node restart", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "wtgui-settings-persist-"));
  const repos = path.join(dir, "repos");
  await mkdir(repos, { recursive: true });
  await mkdir(path.join(dir, "hermes"), { recursive: true });
  await writeFile(path.join(dir, "hermes", "config.yaml"), HERMES_CONFIG, "utf8");
  await makeRepo(repos);
  t.after(async () => {
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
  });

  const bootOptions = { dir, keep: true, config: { scanRoots: [repos], threads: 1, worktreeSeconds: 60 } };

  // ---- boot one: set every surface -------------------------------------------------------------------
  const first = await boot(bootOptions);
  let assistantId = null;
  try {
    const expect = async (route, body, status = 200) => {
      const r = await post(first.base, route, { body });
      assert.equal(r.status, status, `${route}: ${r.text}`);
      return r.json;
    };

    await expect("/api/settings/general", { threads: 3, worktreeSeconds: 15, dockMode: "floating", briefingBudgetChars: 5000 });
    await expect("/api/settings/chart-top", { count: 7 });
    await expect("/api/settings/collapse-after", { seconds: 11 });
    await expect("/api/settings/tree-caps", { perAssistant: 5, perBranch: 2 });
    await expect("/api/settings/cleanup", { agentCleanup: false });
    await expect("/api/settings/initiative-tier", { tier: "none" });
    await expect("/api/settings/initiative-order", { mode: "position" });
    await expect("/api/settings/links-sort", { mode: "created" });
    await expect("/api/settings/columns", { hidden: ["tip", "cherry", "pr"] });
    await expect("/api/settings/scan", { mode: "visible" });
    await expect("/api/settings/push-repo", { repo: "git.sefl.com/IT", kind: "new", value: "never", force: true });
    // The panel's LOOKS. The four were localStorage-only until they became config.json's `looks` record, which is the
    // half of this file that a restart used to lose: an origin change or a browser that keeps no site data took the
    // reader's colours and console leading with it. The add-agent bar's green and place and the command card's seven
    // numbers were the second half - the same failure, one row later - and they are saved here with the rest so the
    // restart below proves all three.
    const CARD = { rows: 3, side: 18, pad: 8, padTop: 0, padBottom: 0, blank: 0, con: 14 };
    const looks = await expect("/api/settings/looks", {
      projectHues: { demo: 123 },
      termSize: 13,
      termWeight: "600",
      conRowSpace: 1.65,
      addBarBright: 75,
      addBarTop: false,
      cmdLook: CARD,
      theme: "linear-oled",
    });
    const LOOKS = { projectHues: { demo: 123 }, termSize: 13, termWeight: "600", conRowSpace: 1.65, addBarBright: 75, addBarTop: false, cmdLook: CARD, theme: "linear-oled" };
    assert.deepEqual(looks.looks, LOOKS, "the answer is the whole record, the theme included");

    // The project row waits for discovery: the board merges config.projects onto the repository it scanned.
    const board = await waitForState(first.base, (s) => (s.projects || []).some((p) => p.name === "demo"), "demo to be discovered");
    assert.ok(board.projects.some((p) => slash(p.path).toLowerCase().endsWith("/demo")), "the seeded repo is the demo project");
    await expect("/api/settings/push-project", { project: "demo", kind: "existing", value: "allow-name-gate" });

    // Assistant #1's own knobs, then the two fields that live in its settings file rather than assistant.json.
    const a1 = await expect("/api/assistant/settings", {
      quietSeconds: 123,
      maxWakesPerHour: 17,
      queueDigestSize: 4,
      model: "probe/one",
      autonomy: "auto-safe",
      spawn: "auto",
    });
    assert.equal(a1.settings.quietSeconds, 123);

    // One extra assistant, created the way the Role tab creates one, then its knobs and profile fields.
    const created = await post(first.base, "/api/assistant/assistants", { body: {} });
    assert.equal(created.status, 201, created.text);
    assistantId = created.json.created.id;
    assert.equal(assistantId, "assistant-2", "the next number, as the record store assigns it");

    await expect("/api/assistant/settings", {
      assistantId,
      quietSeconds: 77,
      maxWakesPerHour: 8,
      briefingBudgetChars: 1111,
      model: "probe/two",
    });
    await expect("/api/assistant/profile", {
      assistantId,
      prompt: "PERSIST-2 prompt",
      escalateTo: ["assistant-1"],
      wakeEveryMinutes: 30,
      gatewayProfile: "probe-profile",
    });
    await expect("/api/assistant/profile", { assistantId: "assistant-1", prompt: "PERSIST-1 prompt", escalateTo: [assistantId] });

    // The gateway's three files, through the panel's own editors.
    const sessions = await expect("/api/settings/sessions", { listLimit: 42 });
    assert.equal(sessions.listLimit, 42);
    const approvals = await expect("/api/settings/approvals", { timeoutSeconds: 333 });
    assert.equal(approvals.timeoutSeconds, 333);
    const provider = await expect("/api/settings/provider", { baseUrl: "http://127.0.0.1:9999/v1" });
    assert.equal(provider.baseUrl, "http://127.0.0.1:9999/v1");

    // The durable half, read from the files the next boot will read.
    const cfg = JSON.parse(await readFile(path.join(dir, "config.json"), "utf8"));
    assert.equal(cfg.threads, 3, "config.json carries the General numbers");
    assert.equal(cfg.hiddenColumns.length, 3, "config.json carries the hidden columns");
    const profile = JSON.parse(await readFile(path.join(dir, "logs", "assistants", assistantId, "settings.json"), "utf8"));
    assert.equal(profile.settings.quietSeconds, 77, "the extra assistant's knobs are in ITS file");

    // Assistant #1's own store is written by a debounced save, not by the route: the route answers from memory. Before
    // the process is stopped, wait for the file the NEXT boot will read to carry the value - otherwise this test
    // measures a flush timing rather than persistence.
    await waitFor(
      async () => {
        try {
          const doc = JSON.parse(await readFile(path.join(dir, "logs", "assistant.json"), "utf8"));
          return doc.settings?.quietSeconds === 123 && doc.settings?.maxWakesPerHour === 17;
        } catch {
          return false;
        }
      },
      { timeoutMs: 20_000, what: "assistant.json to be flushed with #1's knobs" },
    );
  } finally {
    await first.stop();
  }

  // ---- boot two: the same folder, the same files, a new process --------------------------------------
  // `reuseConfig` and NOT the first boot's `config`: an explicit value here would overwrite the very numbers this
  // test is about, and a restart test that hands the kit its own defaults proves nothing.
  const second = await boot({ dir, keep: true, reuseConfig: true });
  try {
    const state = await waitForState(
      second.base,
      (s) => s.settings?.threads === 3 && s.settings?.worktreeSeconds === 15 && s.settings?.dockMode === "floating",
      "the General numbers to come back after the restart",
      { timeout: 90_000 },
    );

    // General + Board + Columns, from the snapshot the page actually paints.
    assert.equal(state.settings.threads, 3, "threads");
    assert.equal(state.settings.worktreeSeconds, 15, "worktreeSeconds");
    assert.equal(state.settings.dockMode, "floating", "dockMode");
    assert.equal(state.settings.briefingBudgetChars, 5000, "Assistant #1's turn budget, set from General");
    assert.equal(state.settings.chartTopCount, 7, "chartTopCount");
    assert.equal(state.settings.collapseAfterSeconds, 11, "collapseAfterSeconds");
    assert.equal(state.settings.treeCapPerAssistant, 5, "live trees per assistant");
    assert.equal(state.settings.treeCapPerBranch, 2, "live child trees per branch");
    assert.equal(state.settings.agentCleanup, false, "agent cleanup");
    assert.equal(state.settings.initiativeTier, "none", "initiative tier");
    assert.equal(state.settings.initiativeOrder, "position", "initiative order");
    assert.equal(state.settings.linksSort, "created", "links sort");
    assert.equal(state.settings.scanMode, "visible", "scan mode");
    assert.deepEqual(state.settings.hiddenColumns, ["tip", "cherry", "pr"], "hidden columns");
    assert.deepEqual(
      state.settings.looks,
      {
        projectHues: { demo: 123 },
        termSize: 13,
        termWeight: "600",
        conRowSpace: 1.65,
        addBarBright: 75,
        addBarTop: false,
        cmdLook: { rows: 3, side: 18, pad: 8, padTop: 0, padBottom: 0, blank: 0, con: 14 },
        theme: "linear-oled",
      },
      "the panel's looks - the colours, the console's size and leading, the add-agent bar, the command card, the theme",
    );
    assert.deepEqual(state.settings.looksHeld, ["projectHues", "termSize", "termWeight", "conRowSpace", "addBarBright", "addBarTop", "cmdLook", "theme"], "and the file holds all eight after the restart");

    // Push: the repository defaults with their force-override, and the project's own row. The project row resolves
    // on the first discovery sweep after a boot, not at the moment /api/state first answers (the board opens on the
    // cached list), so it is waited for by its own name.
    const it = state.settings.pushPermissions.repos["git.sefl.com/IT"];
    assert.equal(it.newBranches, "never", "the repo's new-branch default");
    assert.equal(it.force, true, "the force-override");
    const withProject = await waitForState(
      second.base,
      (s) => s.settings?.pushPermissions?.projects?.demo?.existingBranches === "allow-name-gate",
      "the project's own push row to resolve after the restart",
      { timeout: 90_000 },
    );
    assert.equal(withProject.settings.pushPermissions.projects.demo.existingBranches, "allow-name-gate", "the project's own row");

    // Assistant #1 and the extra assistant, from the assistant's own read - the answer the pane paints.
    const a = await (await fetch(`${second.base}/api/assistant`)).json();
    assert.equal(a.settings.quietSeconds, 123, "#1 quietSeconds");
    assert.equal(a.settings.maxWakesPerHour, 17, "#1 maxWakesPerHour");
    assert.equal(a.settings.queueDigestSize, 4, "#1 queueDigestSize");
    assert.equal(a.settings.briefingBudgetChars, 5000, "#1 briefingBudgetChars");
    assert.equal(a.settings.model, "probe/one", "#1 model");
    const extra = a.assistantSettings?.[assistantId];
    assert.ok(extra, "the created assistant is still on the board");
    assert.equal(extra.quietSeconds, 77, "its quietSeconds");
    assert.equal(extra.maxWakesPerHour, 8, "its maxWakesPerHour");
    assert.equal(extra.briefingBudgetChars, 1111, "its briefingBudgetChars");
    assert.equal(extra.model, "probe/two", "its model");
    assert.deepEqual(a.escalateTo["assistant-1"], [assistantId], "#1's escalation list");
    assert.deepEqual(a.escalateTo[assistantId], ["assistant-1"], "its escalation list");

    const role1 = await (await fetch(`${second.base}/api/assistant/role?assistantId=assistant-1`)).json();
    assert.equal(role1.prompt, "PERSIST-1 prompt", "#1's role prompt");
    const role2 = await (await fetch(`${second.base}/api/assistant/role?assistantId=${assistantId}`)).json();
    assert.equal(role2.prompt, "PERSIST-2 prompt", "the extra assistant's role prompt");
    assert.equal(role2.wakeEveryMinutes, 30, "its standing cadence");
    assert.equal(role2.gatewayProfile, "probe-profile", "its gateway profile");

    // The gateway's three, read back through the same routes the Gateway tab uses.
    const sessions = await (await fetch(`${second.base}/api/settings/sessions`)).json();
    assert.equal(sessions.listLimit, 42, "sessions.list_limit");
    assert.equal(sessions.fromFile, true, "read from config.yaml, not the default");
    const approvals = await (await fetch(`${second.base}/api/settings/approvals`)).json();
    assert.equal(approvals.timeoutSeconds, 333, "approvals.timeout");
    assert.equal(approvals.fromFile, true, "read from config.yaml");
    const provider = await (await fetch(`${second.base}/api/settings/provider`)).json();
    assert.equal(provider.baseUrl, "http://127.0.0.1:9999/v1", "model.base_url");
  } finally {
    await second.stop();
  }
});
