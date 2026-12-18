// THE PACED FETCH-DIAL RUN (queue row 1081, proof for the per-host dial interval).
//
// Runs the SHIPPED fetch path against a live fleet: `maybeFetch` from <tree>/lib/scheduler.js, with no pace in the
// config at all, so the interval is the one the SHIPPED host book names for the host the projects resolve to
// (hosts.seed.json: sefl-bitbucket 6000 ms). One `git fetch <remote> --prune --no-tags` per dial, over the
// git.sefl.com checkouts under <reposRoot>, cycling.
//
//   node dial-paced.mjs <tree> <reposRoot> [tag] [dials] [out.tsv]
//
// <tree> is the checkout to import from and <reposRoot> is the folder holding the repositories, both passed in rather
// than written here: a drive-letter path in a committed file names one machine, and the panel's own absolute-paths
// gate refuses it.
//
// Writes a TSV: slot ts, tag, seq, repo, result, slot gap ms, gate wait ms, dial ms, exit, gate key, interval ms, note.
// The slot is the moment the git child was spawned, which is the moment the SSH connection was attempted - the gap the
// host actually sees between two connections.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [treeArg, reposRoot, tag = "paced", dialArg = "24", out = ""] = process.argv.slice(2);
if (!treeArg || !reposRoot) {
  console.error("usage: node dial-paced.mjs <tree> <reposRoot> [tag] [dials] [out.tsv]");
  process.exit(2);
}
const TREE = pathToFileURL(path.resolve(treeArg)).href;
const dials = Number(dialArg);
const R = path.resolve(reposRoot);

const { Scheduler, hostDialInterval } = await import(`${TREE}/lib/scheduler.js`);
const { Hosts, hostIdFor, dialIntervalMs } = await import(`${TREE}/lib/hosts.js`);
const { Store } = await import(`${TREE}/lib/store.js`);
const { gitIn } = await import(`${TREE}/lib/scan.js`);

// Every directory under <reposRoot> that carries a git config with a git.sefl.com origin, in name order: the same
// eleven checkouts the ssh-fetch-burst report and the row-1080 ls-remote run used.
const repos = fs
  .readdirSync(R, { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .filter((name) => {
    const cfg = path.join(R, name, ".git", "config");
    try {
      return fs.readFileSync(cfg, "utf8").includes("git.sefl.com");
    } catch {
      return false;
    }
  })
  .sort();

const hosts = new Hosts({
  file: null,
  // From <tree>: the seed document this run reads its pace from has to be the shipped one.
  seedFile: path.join(path.resolve(treeArg), "hosts.seed.json"),
});
// NO fetchHostIntervalMs AND NO fetchRetryMs: the run's pace is whatever the host book says, which is the claim under
// test. fetchSeconds 0 makes every project due; force is passed per dial, so the holds are not what paces this run.
const config = { projects: [], fetchSeconds: 0, fetchConcurrency: 4, fetchStaggerMs: 0, fetchPassSeconds: 30, threads: 1, scanMode: "all" };
const scheduler = new Scheduler({ config, store: new Store(), getProjects: () => [], hosts });

const projects = repos.map((name) => {
  const p = path.join(R, name);
  const remoteUrl = fs
    .readFileSync(path.join(p, ".git", "config"), "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith("url = "))
    ?.slice("url = ".length);
  return { name, path: p.replace(/\\/g, "/"), remote: "origin", remoteUrl, mainBranch: "main", tier: "recent" };
});
if (!projects.length) {
  console.error(`no git.sefl.com checkouts under ${reposRoot}`);
  process.exit(2);
}

const hostId = hostIdFor(hosts, projects[0]);
const interval = hostDialInterval(hosts, config, hostId || `path:${projects[0].path}`);
console.log(`host key ${hostId || `path:${projects[0].path}`} - book dialIntervalMs ${dialIntervalMs(hosts, hostId)} - gate interval ${interval}ms - ${projects.length} checkouts`);

// EVERY git child this run spawns is a dial: its start is recorded before the answer, because the spacing is between
// the STARTS of the connections and not between their endings. The scheduler's own gitIn is replaced, so the gate,
// the fetch arguments and the retry are the shipped ones.
const spawned = [];
scheduler.gitIn = async (cwd, args, timeout) => {
  const at = Date.now();
  const r = await gitIn(cwd, args, timeout);
  spawned.push({ at, cwd: String(cwd), ok: r.ok, err: String(r.err || ""), ms: Date.now() - at });
  return r;
};

const lines = [];
const t0 = Date.now();
let lastSlot = 0;
let seq = 0;
for (let i = 1; i <= dials; i += 1) {
  const project = projects[(i - 1) % projects.length];
  const before = Date.now();
  await scheduler.maybeFetch(project, true);
  // ONE ROW PER GIT CHILD: a dial is the connection itself, so a transient retry is a second dial in the record
  // rather than a footnote on the first. `asked` numbers the maybeFetch calls, `seq` the connections.
  const created = spawned.filter((s) => s.at >= before);
  if (!created.length) {
    lines.push([before, tag, `ask${i}`, project.name, "NODIAL", 0, 0, 0, 0, hostId || "", interval, "no git child"].join("\t"));
    console.log(`${String(i).padStart(2)} ${project.name.padEnd(22)} NODIAL - no git child was spawned`);
    continue;
  }
  for (const dial of created) {
    seq += 1;
    const gap = lastSlot ? dial.at - lastSlot : 0;
    const waitMs = dial.at - before;
    lastSlot = dial.at;
    const result = dial.ok ? "OK" : /kex|reset|could not read from remote|timed out|temporarily unavailable/i.test(dial.err) ? "RESET" : "FAILED";
    const note = dial.ok ? "" : String(dial.err || "").split("\n").filter(Boolean).slice(-1)[0].slice(0, 160);
    const row = [dial.at, tag, seq, project.name, result, gap, waitMs, dial.ms, created.length, hostId || "", interval, note];
    lines.push(row.join("\t"));
    console.log(
      `${String(seq).padStart(2)} ${project.name.padEnd(22)} ${result.padEnd(6)} slot-gap ${String(gap).padStart(5)}ms  gate-wait ${String(waitMs).padStart(5)}ms  dial ${String(dial.ms).padStart(5)}ms  children ${created.length}  ${note}`,
    );
  }
}
const elapsed = Date.now() - t0;
const ok = lines.filter((l) => l.split("\t")[4] === "OK").length;
const reset = lines.filter((l) => l.split("\t")[4] === "RESET").length;
const gaps = lines
  .map((l) => Number(l.split("\t")[5]))
  .filter((ms) => ms > 0)
  .sort((a, b) => a - b);
const mean = gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : 0;
console.log(
  `--- ${tag}: ${ok}/${lines.length} OK, ${reset} reset(s), ${spawned.length} git children, elapsed ${(elapsed / 1000).toFixed(1)}s, achieved ${((ok / elapsed) * 60000).toFixed(1)} dials/min, slot gaps ${gaps[0] || 0} to ${gaps[gaps.length - 1] || 0}ms (mean ${mean}), gate ${interval}ms`,
);
if (out) fs.writeFileSync(out, `${lines.join("\n")}\n`);
