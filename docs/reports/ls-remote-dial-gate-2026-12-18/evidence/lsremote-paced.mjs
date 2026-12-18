// THE PACED LS-REMOTE RUN (queue row 1080, proof for the dial gate on the branch read).
//
// Runs the SHIPPED readers against a live fleet: `remoteHeads` from <tree>/lib/project.js, handed the SHIPPED
// `dialGate` from <tree>/lib/scheduler.js, at the interval given. One `git ls-remote --heads origin` per dial, over
// the repositories under <reposRoot>, cycling.
//
//   node lsremote-paced.mjs <tree> <reposRoot> [tag] [gateMs] [dials] [out.tsv]
//
// <tree> is the checkout to import from and <reposRoot> is the folder holding the repositories, both passed in rather
// than written here: a drive-letter path in a committed file names one machine, and the panel's own absolute-paths
// gate refuses it.
//
// Writes a TSV: slot ts, tag, seq, repo, result, slot gap ms, gate wait ms, dial ms, head count, gate key, note.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [treeArg, reposRoot, tag = "paced", gateArg = "4000", dialArg = "20", out = "", namesArg = ""] = process.argv.slice(2);
if (!treeArg || !reposRoot) {
  console.error("usage: node lsremote-paced.mjs <tree> <reposRoot> [tag] [gateMs] [dials] [out.tsv] [names,comma,separated]");
  process.exit(2);
}
const TREE = pathToFileURL(path.resolve(treeArg)).href;
const gateMs = Number(gateArg);
const dials = Number(dialArg);
const R = path.resolve(reposRoot);

const { remoteHeads } = await import(`${TREE}/lib/project.js`);
const { Scheduler } = await import(`${TREE}/lib/scheduler.js`);
const { Hosts, hostIdFor } = await import(`${TREE}/lib/hosts.js`);
const { Store } = await import(`${TREE}/lib/store.js`);
const backoff = await import(`${TREE}/lib/remote-backoff.js`);

// Every directory under <reposRoot> that carries a git config with an origin, taken in name order: the same eleven
// git.sefl.com checkouts the ssh-fetch-burst report used are what that folder holds.
const repos = fs
  .readdirSync(R, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .filter((name) => fs.existsSync(path.join(R, name, ".git", "config")))
  .filter((name) => (namesArg ? namesArg.split(",").includes(name) : true))
  .sort();

const hosts = new Hosts({
  file: null,
  // From <tree>: the seed document has to resolve wherever this script is started from.
  seedFile: path.join(path.resolve(treeArg), "hosts.seed.json"),
});
const scheduler = new Scheduler({
  config: { projects: [], fetchHostIntervalMs: gateMs, remoteCacheSeconds: 60, threads: 1, scanMode: "all" },
  store: new Store(),
  getProjects: () => [],
  hosts,
});

const projects = repos.map((name) => {
  const p = path.join(R, name);
  const remoteUrl = fs
    .readFileSync(path.join(p, ".git", "config"), "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith("url = "))
    ?.slice("url = ".length);
  return { name, path: p.replace(/\\/g, "/"), remote: "origin", remoteUrl, mainBranch: "main" };
});
if (!projects.length) {
  console.error(`no repositories with an origin under ${reposRoot}`);
  process.exit(2);
}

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
