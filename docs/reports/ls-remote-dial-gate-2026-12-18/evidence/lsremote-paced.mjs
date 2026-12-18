// THE PACED LS-REMOTE RUN (queue row 1080, proof for the dial gate on the branch read).
//
// Runs the SHIPPED readers against the live fleet: `remoteHeads` from lib/project.js in this worktree, handed the
// SHIPPED `dialGate` from lib/scheduler.js, at the interval in gateMs. Twenty dials over the eleven git.sefl.com
// repositories the ssh-fetch-burst report used, cycling, one `git ls-remote --heads origin` per dial.
//
// Writes a TSV: slot ts, tag, seq, repo, result, gate gap ms, dial ms, head count, first line of anything unusual.
import fs from "node:fs";

const TREE = "file:///C:/ProjectDevelopment/agent-worktree-gui/.worktrees/20261218_1407_ASSISTANT-1_fetchDialGateLsRemote";
const { remoteHeads } = await import(`${TREE}/lib/project.js`);
const { Scheduler } = await import(`${TREE}/lib/scheduler.js`);
const { Hosts, DEFAULT_SEED_FILE, hostIdFor } = await import(`${TREE}/lib/hosts.js`);
const { Store } = await import(`${TREE}/lib/store.js`);
const backoff = await import(`${TREE}/lib/remote-backoff.js`);

const tag = process.argv[2] || "paced-4s";
const gateMs = Number(process.argv[3] || 4000);
const dials = Number(process.argv[4] || 20);
const out = process.argv[5];
const repos = [
  "n8n-kubernetes",
  "poc-guidelines",
  "Menu",
  "python-ruleset",
  "java-ruleset",
  "fleet-kafka",
  "n8n-pipelines",
  "oauth2-multi",
  "sales-territory-poc",
  "pictureviewer",
  "web-service-multi",
];

const hosts = new Hosts({
  file: null,
  // Absolute: DEFAULT_SEED_FILE is "hosts.seed.json", which only resolves when the process runs from the panel's
  // root. A relative seed here silently resolved every project to NO host, and the run paced on the path key instead
  // of the host key - the unpaced shape this row exists to remove (see evidence/lsremote-unpaced-seedbug.tsv).
  seedFile: "C:/ProjectDevelopment/agent-worktree-gui/.worktrees/20261218_1407_ASSISTANT-1_fetchDialGateLsRemote/hosts.seed.json",
});
const scheduler = new Scheduler({
  config: { projects: [], fetchHostIntervalMs: gateMs, remoteCacheSeconds: 60, threads: 1, scanMode: "all" },
  store: new Store(),
  getProjects: () => [],
  hosts,
});

const projects = repos.map((name) => {
  const path = `C:/ProjectDevelopment/${name}`;
  const remoteUrl = fs
    .readFileSync(`${path}/.git/config`, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith("url = "))
    ?.slice("url = ".length);
  return { name, path, remote: "origin", remoteUrl, mainBranch: "main" };
});

const hostId = hostIdFor(hosts, projects[0]);
const slots = [];
const keys = [];
const gate = async (key) => {
  await scheduler.dialGate(key);
  slots.push(Date.now());
  keys.push(key);
};

const lines = [];
const t0 = Date.now();
for (let i = 1; i <= dials; i += 1) {
  const project = projects[(i - 1) % projects.length];
  const held = hostId ? backoff.heldBack(hostId) : false;
  let result = "OK";
  let size = 0;
  let waitMs = 0;
  let dialMs = 0;
  let note = "";
  const before = Date.now();
  let slotAt = before;
  if (held) {
    result = "HELD";
    note = `${Math.max(1, Math.round(held.ms / 1000))}s left`;
  } else {
    const heads = await remoteHeads(project, 0.001, hosts, gate);
    const done = Date.now();
    size = heads.size;
    // The two halves of the call, kept apart: the wait is the gate holding the dial until the host's next slot, and
    // the dial is the connection itself. Adding them together would hide the pacing inside the connection time.
    slotAt = slots[slots.length - 1] || before;
    waitMs = slotAt - before;
    dialMs = done - slotAt;
    if (size === 0) result = "FAILED";
  }
  const gap = slots.length > 1 ? slotAt - slots[slots.length - 2] : 0;
  const row = [slotAt, tag, i, project.name, result, gap, waitMs, dialMs, size, keys[keys.length - 1] || "", note].join("\t");
  lines.push(row);
  console.log(
    `${String(i).padStart(2)} ${project.name.padEnd(22)} ${result.padEnd(7)} slot-gap ${String(gap).padStart(5)}ms  gate-wait ${String(waitMs).padStart(5)}ms  dial ${String(dialMs).padStart(5)}ms  heads ${String(size).padStart(2)}  ${keys[keys.length - 1] || ""} ${note}`,
  );
}
const elapsed = Date.now() - t0;
const ok = lines.filter((l) => l.split("\t")[4] === "OK").length;
console.log(`--- ${tag}: ${ok}/${dials} OK, elapsed ${(elapsed / 1000).toFixed(1)}s, achieved ${((ok / elapsed) * 60000).toFixed(1)} dials/min, gate ${gateMs}ms, host ${hostId}`);
if (out) fs.writeFileSync(out, `${lines.join("\n")}\n`);
