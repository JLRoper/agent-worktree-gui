// lib/skills.js: every place an agent's skills are absorbed from, and what is in each of them.
//
// The mechanics this pins, one per trap:
//
//   1. a junctioned directory inside the profile's `skills/` is its OWN source — with the target it points at —
//      and the parent does not list its skills a second time (dedupe is by realpath, so a copy reached by any
//      other route loses to the first source that claimed it);
//   2. a root that is not there, and a project checkout Hermes will not read, are SOURCES WITH A REASON rather
//      than silent gaps — "0 skills" on a directory that exists and "0 skills" on one that does not are
//      different answers;
//   3. `name` and `description` come out of the SKILL.md frontmatter (quoted, plain or folded), falling back to
//      the directory name and the first line of prose the way Hermes does, so the list agrees with the index the
//      agent loads;
//   4. the gateway's `GET /v1/skills` is merged in: a row it does not serve says so, a name it serves that no
//      root carries becomes a row of its own, and a gateway that cannot answer leaves every row unverified
//      instead of claiming either;
//   5. (row 1848) the walk reads its directories in waves instead of one synchronous block, so a tree WIDER
//      than a wave must still be walked whole, and an EDIT to an existing SKILL.md must be what the next read
//      answers - the write that moves a file's mtime and no directory's, which is why this walk keeps no cache.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { parseSkillText, readSkillsConfig, readSkillsIndex, readSkillsIndexCached, skillSources } from "../lib/skills.js";
import { closeActivityWorkers } from "../lib/activity.js";

// The batched gate force-exits; a worker thread the test transitively started (the SQLite activity workers) is then
// torn down mid-close and libuv asserts `!(handle->flags & UV_HANDLE_CLOSING)` on Windows. Close them after the file.
after(closeActivityWorkers);

const LINK_TYPE = process.platform === "win32" ? "junction" : "dir";

function sandbox(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wtgui-skills-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const write = (file, body) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body, "utf8");
};

const skill = (root, name, front = `name: ${name}\ndescription: ${name} does a thing.\n`) =>
  write(path.join(root, name, "SKILL.md"), `---\n${front}---\n\nbody text\n`);

// A stub gateway: one answer per case, and a log of what it was asked.
async function stubGateway(t, answer) {
  const server = createServer((req, res) => {
    if (req.url.split("?")[0] !== "/v1/skills") {
      res.writeHead(404, { "content-type": "application/json" });
      res.end("{}");
      return;
    }
    res.writeHead(answer.status || 200, { "content-type": "application/json" });
    res.end(JSON.stringify(answer.body ?? {}));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  );
  return `http://127.0.0.1:${server.address().port}`;
}

test("SKILL.md frontmatter: plain, quoted, folded, and the fallbacks Hermes uses", () => {
  const plain = parseSkillText("---\nname: alpha\ndescription: A plain line.\n---\nbody\n");
  assert.equal(plain.name, "alpha");
  assert.equal(plain.description, "A plain line.");

  const quoted = parseSkillText(`---\nname: "beta"\ndescription: 'A quoted line.'\n---\n`);
  assert.equal(quoted.name, "beta", "quotes are stripped from a name");
  assert.equal(quoted.description, "A quoted line.", "and from a description");

  const folded = parseSkillText("---\nname: gamma\ndescription: >\n  One long\n  sentence.\n---\n");
  assert.equal(folded.description, "One long sentence.", "a folded block is joined into one line");

  const described = parseSkillText("---\nname: delta\n---\n\nFirst line of prose.\nSecond.\n");
  assert.equal(described.description, null, "the frontmatter reader reports what the file says, not a guess");
  assert.equal(described.name, "delta");
  assert.match(described.body, /^\s*First line of prose\./, "and hands the body back for the caller's fallback");

  const bare = parseSkillText("# A heading\n\nProse here.\n");
  assert.equal(bare.name, null, "no frontmatter at all leaves the name to the caller");
  assert.equal(bare.description, null, "and the description to the body fallback");
});

test("a SKILL.md with no description is listed by its first line of prose, and no name by its directory", async (t) => {
  const dir = sandbox(t);
  const home = path.join(dir, "hermes");
  write(path.join(home, "skills", "prose-only", "SKILL.md"), "---\nname: prose-only\n---\n# Heading\n\nThe first line says it.\n");
  write(path.join(home, "skills", "nameless", "SKILL.md"), "---\ndescription: Named by its folder.\n---\n");
  const index = await readSkillsIndex({ home, configText: "", projects: [] });
  assert.equal(index.skills.find((s) => s.name === "prose-only").description, "The first line says it.",
    "Hermes reads the first non-heading body line, and this list must agree with the index the agent loads");
  assert.equal(index.skills.find((s) => s.name === "nameless").description, "Named by its folder.");
  assert.ok(index.skills.some((s) => s.name === "nameless"), "the directory name stands in for a missing name");
});

test("the skills block: create_dir, external_dirs and trusted_project_dirs, relative to HERMES_HOME", () => {
  const home = path.join(os.tmpdir(), "home-a");
  const config = readSkillsConfig(
    [
      "skills:",
      "  # comments and blank lines are skipped, not parsed",
      "  create_dir: new-skills",
      "  external_dirs:",
      "    - shared",
      "    - 'C:/elsewhere/team'",
      "    - missing-but-listed",
      "  trusted_project_dirs:",
      "    - C:/ProjectDevelopment/demo",
      "  project_discovery: true",
      "",
    ].join("\n"),
    { home },
  );
  assert.equal(config.createDir, path.resolve(home, "new-skills"), "a relative create_dir resolves against HERMES_HOME");
  assert.deepEqual(config.externalDirs, [
    path.resolve(home, "shared"),
    path.resolve("C:/elsewhere/team"),
    path.resolve(home, "missing-but-listed"),
  ], "every external entry is kept, quotes and all — whether it exists is the walk's question");
  assert.deepEqual(config.trustedProjectDirs, [path.resolve("C:/ProjectDevelopment/demo")]);
  assert.equal(config.projectDiscovery, true);

  const none = readSkillsConfig("model:\n  base_url: x\n", { home });
  assert.equal(none.createDir, null);
  assert.deepEqual(none.externalDirs, [], "no skills block is no sources, not a crash");
  assert.deepEqual(none.trustedProjectDirs, []);
});

test("sources: the profile always, configured roots when set, a project only when it carries the dir", (t) => {
  const dir = sandbox(t);
  const home = path.join(dir, "hermes");
  const trusted = path.join(dir, "repo-trusted");
  const untrusted = path.join(dir, "repo-untrusted");
  skill(path.join(trusted, ".hermes", "skills"), "eta", "name: eta\ndescription: Trusted project skill.\n");
  skill(path.join(untrusted, ".hermes", "skills"), "theta", "name: theta\ndescription: Untrusted project skill.\n");
  write(path.join(home, "config.yaml"), [
    "skills:",
    "  external_dirs:",
    `    - ${path.join(dir, "shared").replace(/\\/g, "/")}`,
    "  trusted_project_dirs:",
    `    - ${trusted.replace(/\\/g, "/")}`,
    "",
  ].join("\n"));

  const sources = skillSources({
    home,
    skills: readSkillsConfig("", { home }),
    projects: [
      { name: "trusted", path: trusted },
      { name: "untrusted", path: untrusted },
    ],
  });
  assert.deepEqual(sources.map((s) => s.key), ["profile", "project:trusted:.hermes/skills", "project:untrusted:.hermes/skills"],
    "no create_dir and no external_dirs in that text, so the profile and the two projects with a dir are the roots");
  const untrustedSource = sources.find((s) => s.key.startsWith("project:untrusted"));
  assert.equal(untrustedSource.status, "ignored");
  assert.match(untrustedSource.reason, /trusted_project_dirs/, "the reason names the config key that decides it");
});

test("a junction inside the profile is its own source, with its target, and its skills are listed once", async (t) => {
  const dir = sandbox(t);
  const home = path.join(dir, "hermes");
  const skills = path.join(home, "skills");
  skill(skills, "alpha", "name: alpha\ndescription: Profile skill.\n");
  write(path.join(skills, "cat", "beta", "SKILL.md"), "---\nname: beta\ndescription: Categorised skill.\n---\n");
  const team = path.join(dir, "team-skills");
  skill(team, "delta", "name: delta\ndescription: Team skill.\n");
  skill(team, "echo", "name: echo\ndescription: Another team skill.\n");
  symlinkSync(team, path.join(skills, "sefl"), LINK_TYPE);

  const index = await readSkillsIndex({ home, configText: "", projects: [] });
  const link = index.sources.find((s) => s.kind === "link");
  assert.ok(link, "the junction is a source of its own");
  assert.equal(link.key, "link:sefl");
  assert.equal(link.label, "sefl");
  assert.equal(link.isLink, true);
  assert.equal(link.target, path.resolve(team), "and it records what it points at");
  assert.equal(link.count, 2, "both team skills are read from it");

  const profile = index.sources.find((s) => s.key === "profile");
  assert.equal(profile.count, 2, "the profile's own skills only — the walk does not descend into the link");
  assert.equal(index.counts.skills, 4, "four skills in total, each listed once");
  assert.deepEqual(index.duplicates, [], "nothing was dropped as a duplicate, because nothing was walked twice");

  const delta = index.skills.find((s) => s.name === "delta");
  assert.equal(delta.source, "link:sefl");
  assert.equal(delta.isLink, true, "a row reached through a link says so");
  assert.equal(delta.category, "sefl", "and keeps the category its position in the tree gives it, as Hermes reads it");
  assert.ok(delta.path.startsWith(skills), "the path is the one the agent's own tree names, not the target's");
  assert.equal(delta.realPath, path.resolve(path.join(team, "delta", "SKILL.md")));

  const alpha = index.skills.find((s) => s.name === "alpha");
  assert.equal(alpha.isLink, false, "a plain skill is not a link");
  assert.equal(alpha.category, null, "a skill at the top of the root has no category");
  const beta = index.skills.find((s) => s.name === "beta");
  assert.equal(beta.category, "cat");
  assert.deepEqual(index.skills.map((s) => s.name), ["alpha", "beta", "delta", "echo"], "category, then name, within a source");

  // The path the list DRAWS is relative to the source's own base, so the heading can print the absolute base once.
  assert.equal(alpha.rel, "alpha/SKILL.md", "a row at the top of a source is drawn relative to that source's base");
  assert.equal(beta.rel, "cat/beta/SKILL.md", "a categorised row keeps its category folder in the short path");
  assert.equal(delta.rel, "sefl/delta/SKILL.md", "a linked source's rows are relative to the tree the agent reads, not the target");
  assert.ok(alpha.path.endsWith(alpha.rel.replace(/\//g, path.sep)), "the short path is the tail of the absolute one");
});

test("the same target listed twice is deduped by realpath, and the first source keeps it", async (t) => {
  const dir = sandbox(t);
  const home = path.join(dir, "hermes");
  const skills = path.join(home, "skills");
  mkdirSync(skills, { recursive: true });
  const team = path.join(dir, "team-skills");
  skill(team, "delta", "name: delta\ndescription: Team skill.\n");
  symlinkSync(team, path.join(skills, "sefl"), LINK_TYPE);
  const configText = ["skills:", "  external_dirs:", `    - ${team.replace(/\\/g, "/")}`, ""].join("\n");

  const index = await readSkillsIndex({ home, configText, projects: [] });
  assert.equal(index.counts.skills, 1, "one skill, not two copies of the same file");
  assert.equal(index.skills[0].source, "link:sefl", "the link claimed it first");
  const external = index.sources.find((s) => s.kind === "external");
  assert.equal(external.count, 0, "the external source that points at the same target holds nothing");
  assert.equal(index.counts.duplicates, 1, "and the copy it would have added is counted as a duplicate");
  assert.equal(index.duplicates[0].name, "delta");
  assert.equal(index.duplicates[0].keptBy, "link:sefl");
});

test("a root that is not there, and a source Hermes ignores, both say why", async (t) => {
  const dir = sandbox(t);
  const home = path.join(dir, "hermes");
  mkdirSync(path.join(home, "skills"), { recursive: true });
  const missing = path.join(dir, "not-there");
  const project = path.join(dir, "repo");
  skill(path.join(project, ".hermes", "skills"), "theta", "name: theta\ndescription: Not loaded.\n");
  const configText = ["skills:", "  external_dirs:", `    - ${missing.replace(/\\/g, "/")}`, ""].join("\n");

  const index = await readSkillsIndex({ home, configText, projects: [{ name: "repo", path: project }] });
  const external = index.sources.find((s) => s.kind === "external");
  assert.equal(external.status, "missing");
  assert.equal(external.reason, "this directory does not exist", "the missing dir is a reason, not a silent zero");
  const ignored = index.sources.find((s) => s.kind === "project");
  assert.equal(ignored.status, "ignored");
  assert.equal(ignored.count, 0);
  assert.match(ignored.reason, /trusted_project_dirs/);
  assert.equal(index.skills.some((s) => s.name === "theta"), false, "an ignored source contributes no rows");
});

test("the gateway's answer is merged: served, not served, gateway-only", async (t) => {
  const dir = sandbox(t);
  const home = path.join(dir, "hermes");
  const skills = path.join(home, "skills");
  skill(skills, "alpha", "name: alpha\ndescription: Served.\n");
  skill(skills, "hidden", "name: hidden\ndescription: Not served.\n");
  const url = await stubGateway(t, {
    body: {
      object: "list",
      data: [
        { name: "alpha", description: "Served.", category: null },
        { name: "plugin:maker", description: "A plugin's own skill.", category: "plugin" },
      ],
    },
  });

  const index = await readSkillsIndex({ home, configText: "", projects: [], gateway: { url, key: "k" } });
  assert.equal(index.gateway.ok, true);
  assert.equal(index.gateway.count, 2);
  assert.equal(index.skills.find((s) => s.name === "alpha").served, true);
  assert.equal(index.skills.find((s) => s.name === "hidden").served, false, "a row the gateway does not serve says so");
  const plugin = index.skills.find((s) => s.name === "plugin:maker");
  assert.ok(plugin, "a name the gateway serves and no root carries is still a row");
  assert.equal(plugin.source, "gateway");
  assert.equal(plugin.path, null, "there is no file to point at, and the row says nothing rather than guessing");
  assert.equal(plugin.rel, null, "and no short path either — there is no source base to be relative to");
  assert.equal(index.counts.gatewayOnly, 1);
  assert.equal(index.counts.served, 2, "alpha and the plugin skill");
  assert.equal(index.counts.unserved, 1);
  assert.equal(index.counts.unknown, 0);
});

test("a gateway that cannot answer leaves every row unverified, with the reason", async (t) => {
  const dir = sandbox(t);
  const home = path.join(dir, "hermes");
  skill(path.join(home, "skills"), "alpha", "name: alpha\ndescription: x\n");
  const url = await stubGateway(t, { status: 500, body: { error: { message: "Failed to enumerate skills" } } });

  const index = await readSkillsIndex({ home, configText: "", projects: [], gateway: { url, key: "k" } });
  assert.equal(index.gateway.ok, false);
  assert.equal(index.gateway.status, 500);
  assert.match(index.gateway.reason, /Failed to enumerate skills/, "the gateway's own words are the reason");
  assert.equal(index.skills[0].served, null, "unverified is neither served nor not served");
  assert.equal(index.counts.served, null);
  assert.equal(index.counts.unknown, 1);

  const refused = await readSkillsIndex({ home, configText: "", projects: [], gateway: { url: "http://127.0.0.1:9/none" } });
  assert.equal(refused.gateway.ok, false);
  assert.match(refused.gateway.reason, /cannot reach the gateway|did not answer/, "an unreachable gateway is a reason too");
  assert.equal(refused.counts.unknown, refused.skills.length);
});

// readSkillsIndexCached is the route's memo: one walk serves every load inside its ten-second window. The
// window is real time, so this pins the two things that do not need a clock — the same inputs share the
// SAME promise (one walk, one gateway ask), and different inputs are their own key.
test("readSkillsIndexCached serves the same inputs from one walk, and keys per inputs", async (t) => {
  const dir = sandbox(t);
  const home = path.join(dir, "hermes");
  skill(path.join(home, "skills"), "alpha", "name: alpha\ndescription: x\n");
  const url = await stubGateway(t, { body: { object: "list", data: [{ name: "alpha", description: "Served.", category: null }] } });

  const a = readSkillsIndexCached({ home, configText: "", projects: [], gateway: { url, key: "k" } });
  const b = readSkillsIndexCached({ home, configText: "", projects: [], gateway: { url, key: "k" } });
  assert.equal(a, b, "a second load inside the window is the same read, not a second walk");
  const [ia, ib] = await Promise.all([a, b]);
  assert.equal(ia, ib, "and both loads see the one answer");
  assert.equal(ia.gateway.ok, true, "the shared read is the real index, gateway and all");

  const c = readSkillsIndexCached({ home, configText: "", projects: [], gateway: { url, key: "k" } });
  assert.equal(c, a, "and still the same promise while the window holds");

  const other = path.join(dir, "other-home");
  const d = readSkillsIndexCached({ home: other, configText: "", projects: [], gateway: { url, key: "k" } });
  assert.notEqual(d, a, "different inputs are their own key");
  await d.catch(() => {});
});

// ---- row 1848: the walk is batched, and it still reads the disk every time --------------------------------
//
// The walk used to pay its 304 readdir, 304 realpath and 121 readFile calls in ONE synchronous block (89.9 ms
// p50, 122.9 max on this profile, a window in which a 1 ms timer fired zero times). It now reads its
// directories in waves of WALK_WIDTH and the SKILL.md files a wave found in one batch of the same width. Two
// things batching can break, one test each: a tree WIDER than one wave must still be walked whole (a loop
// bounded to a single batch would answer 32 skills and call it complete), and an EDIT to an existing
// SKILL.md must be what the next read answers. The second is the guard the row asks for and it has teeth:
// memoize this walk on a DIRECTORY's mtime, or on the file's size alone, and it fails - the two descriptions
// below are the same length on purpose.

test("the walk reads a tree wider than one wave: no skill past the first batch is lost", async (t) => {
  const dir = sandbox(t);
  const home = path.join(dir, "hermes");
  const skills = path.join(home, "skills");
  const names = [];
  // Root -> category -> skill, 40 of them, so the wave that finds the skill directories has 40 to read and
  // the 32-wide batch cannot hold them in one go.
  for (let i = 0; i < 40; i++) {
    const name = `skill-${String(i).padStart(2, "0")}`;
    names.push(name);
    skill(path.join(skills, "cat"), name, `name: ${name}\ndescription: Number ${i}.\n`);
  }
  const index = await readSkillsIndex({ home, configText: "", projects: [] });
  assert.equal(index.counts.skills, 40, "every directory past the first batch is still walked");
  assert.deepEqual(index.skills.map((s) => s.name).sort(), names, "and every one of them is a row");
  assert.deepEqual(index.skills.map((s) => s.name), names, "category, then name, as the list draws it");
  assert.equal(index.sources[0].count, 40, "the source's own count agrees");
  assert.deepEqual(index.duplicates, [], "and nothing was dropped on the way");
});

test("an edit to an existing SKILL.md is what the next read answers, with no window behind it", async (t) => {
  const dir = sandbox(t);
  const home = path.join(dir, "hermes");
  const file = path.join(home, "skills", "alpha", "SKILL.md");
  write(file, "---\nname: alpha\ndescription: Read before any edit.\n---\n\nbody\n");
  const before = await readSkillsIndex({ home, configText: "", projects: [] });
  assert.equal(before.skills[0].description, "Read before any edit.");

  // The write that matters: the SAME file, edited to the same length. It moves the FILE's mtime and no
  // directory's, and it leaves the size alone - so neither a directory key nor a size key can answer it.
  write(file, "---\nname: alpha\ndescription: Read after the edit!!\n---\n\nbody\n");
  const after = await readSkillsIndex({ home, configText: "", projects: [] });
  assert.equal(after.skills[0].description, "Read after the edit!!", "the next read is the edited file, not the one before it");
});
