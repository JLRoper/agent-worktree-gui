// A project's own GATE: what a worker in this project runs while it works, what it runs to verify the surface it
// touched, and whether the full suite belongs to a turnover landing only.
//
// WHY A PROJECT FIELD. Row 768 made `npm test` refuse and gave every worker one panel-wide line ("the gate is
// `npm run test:changed` plus the row's `verify:<surface>`"), but a Gradle, Maven or Make project has no
// `test:changed`, and a node project with two verify scripts has no way to say so. The reader asked for ONE control
// switch at the project level rather than a rule inside every brief: this module is the record that switch writes,
// and the paragraph the prompt composer reads back out of it. Nothing here runs anything - the chip only records
// what the composer will say.
//
// THE SHAPE. One optional `gate` block on the project's config.json row:
//
//   "gate": {
//     "fast": "npm run test:changed",       // the fast gate, "" = none
//     "verify": ["npm run verify:ui"],      // the verify list, in order, [] = none
//     "full": "npm run test:full",          // the full-suite command, "" = none
//     "fullPolicy": "turnover-only"          // turnover-only | any-row | never
//   }
//
// ABSENT IS NOT THE SAME AS NONE. No `gate` key means the reader has not recorded one, and every brief stays
// byte-identical to what it was before this feature (gateBrief returns ""). A block with an empty fast, an empty
// verify list and an empty full is the reader's EXPLICIT "this project has no gate", and the brief says exactly
// that instead of falling back to a default nobody chose. That distinction is why the key is never removed by a
// save: `none` is an answer, and absence is the panel's silence.
//
// The command strings are complete on purpose (`npm run test:changed`, `gradle test`, `mvn verify`, `make check`),
// so the composer prints what it was given and the detection below cannot disagree with the record about which
// runner a bare name belongs to.
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

/** One command is a line, not a paragraph: the same cap the other project fields use for one-line text. */
export const GATE_MAX_CHARS = 200;

/** A verify list is short by nature: one script per surface, and more than a dozen is a build script. */
export const GATE_VERIFY_MAX = 12;

/** The full-suite policies, in the order the editor offers them. */
export const GATE_FULL_POLICIES = ["turnover-only", "any-row", "never"];

/** The default the panel already behaves by: the full suite is for a turnover landing. */
export const GATE_DEFAULT_FULL_POLICY = "turnover-only";

/** What each policy does, in the one place the page and the writer read it from. */
export const GATE_FULL_POLICY_INFO = {
  "turnover-only": {
    label: "turnover landings only",
    short: "turnover only",
    sentence: "run it only for a turnover landing - a child implementation tree merges into its turnover branch and leaves the full suite to the container",
  },
  "any-row": {
    label: "any row that asks",
    short: "any row",
    sentence: "a row may ask for the full suite, and a worker runs it only when its own brief names it",
  },
  never: {
    label: "never",
    short: "never",
    sentence: "no worker in this project runs the full suite",
  },
};

/** The build systems the detector knows. One project gets one, by this precedence. */
export const GATE_KINDS = ["node", "gradle", "maven", "make"];

const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

/** A command from a hand-edited file: one line, trimmed, capped. Non-strings read as none. */
export function gateCommandFrom(value) {
  if (typeof value !== "string") return "";
  const text = oneLine(value);
  return text.length > GATE_MAX_CHARS ? text.slice(0, GATE_MAX_CHARS) : text;
}

/** A policy id from a hand-edited file, defaulting to the panel's own answer. */
export function gatePolicyFrom(value) {
  const id = String(value ?? "").trim().toLowerCase();
  return GATE_FULL_POLICIES.includes(id) ? id : GATE_DEFAULT_FULL_POLICY;
}

/** The verify list: strings only, one line each, order kept, exact duplicates dropped, capped. */
export function gateVerifyFrom(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value) {
    const command = gateCommandFrom(item);
    if (!command || out.includes(command)) continue;
    out.push(command);
    if (out.length >= GATE_VERIFY_MAX) break;
  }
  return out;
}

/**
 * The project's gate block, normalized. `null` means the reader has not recorded one; a block with no commands is
 * the explicit none. A junk value (a string, a number, an array) reads as not recorded rather than as an error,
 * because discovery must boot a hand-edited config.json.
 */
export function gateFrom(project) {
  const raw = project?.gate;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return {
    fast: gateCommandFrom(raw.fast),
    verify: gateVerifyFrom(raw.verify),
    full: gateCommandFrom(raw.full),
    fullPolicy: gatePolicyFrom(raw.fullPolicy),
  };
}

/** True only for a RECORDED block whose three fields are all empty: the reader's explicit "no gate here". */
export function gateIsNone(gate) {
  return Boolean(gate) && !gate.fast && !gate.verify?.length && !gate.full;
}

/** The chip's short form of a command: the script/task/goal/target name without the runner. */
export function gateCommandShort(command) {
  const cmd = oneLine(command);
  if (!cmd) return "";
  const node = /^(?:npm|pnpm|yarn)\s+run\s+(\S+)$/.exec(cmd);
  if (node) return node[1];
  const gradle = /^(?:\.\/)?(?:gradlew|gradle)\s+(\S+)$/.exec(cmd);
  if (gradle) return gradle[1];
  const maven = /^(?:\.\/)?(?:mvnw|mvn)(?:\s+-[^\s]+)*\s+(\S+)$/.exec(cmd);
  if (maven) return maven[1];
  const make = /^make\s+(\S+)$/.exec(cmd);
  if (make) return make[1];
  return cmd.length > 40 ? `${cmd.slice(0, 39)}…` : cmd;
}

/** The policy's short word for the chip, and its full label for the editor. */
export function gatePolicyShort(id) {
  return GATE_FULL_POLICY_INFO[gatePolicyFrom(id)].short;
}

export function gatePolicyLabel(id) {
  return GATE_FULL_POLICY_INFO[gatePolicyFrom(id)].label;
}

/**
 * The chip's at-a-glance answer. Three facts on one line, in the row's own words:
 * `fast test:changed / verify ui,api / full test:full - turnover only`, or `none`, or `not set`. The verify part is
 * the LIST's short names, capped at two with `+N` for the rest; with no verify list it is omitted, which is the
 * shape the row's own example uses (`fast test:changed / full test:full - turnover only`).
 */
export function gateChipLabel(project) {
  const gate = gateFrom(project);
  if (!gate) return "not set";
  if (gateIsNone(gate)) return "none";
  const fast = gate.fast ? gateCommandShort(gate.fast) : "none";
  const names = gate.verify.map((v) => gateCommandShort(v).replace(/^verify:/, ""));
  const verify = !names.length
    ? ""
    : names.length <= 2
      ? ` / verify ${names.join(",")}`
      : ` / verify ${names.slice(0, 2).join(",")} +${names.length - 2}`;
  const full = gate.full ? gateCommandShort(gate.full) : "none";
  return `fast ${fast}${verify} / full ${full} - ${gatePolicyShort(gate.fullPolicy)}`;
}

/** The chip's tooltip: the whole record, said in sentences, and that nothing is ever run from here. */
export function gateChipTitle(project) {
  const gate = gateFrom(project);
  if (!gate) {
    return "no gate is recorded for this project, so its workers read the panel's default testing paragraph. Click to record the fast gate, the verify list and the full-suite policy - nothing here is ever run.";
  }
  if (gateIsNone(gate)) {
    return "this project records that it has NO gate: no fast test, no verify script and no full-suite command. Its workers are told that. Click to change it - nothing here is ever run.";
  }
  const fast = gate.fast ? `\`${gate.fast}\`` : "none";
  const verify = gate.verify.length ? gate.verify.map((v) => `\`${v}\``).join(", ") : "none";
  const full = gate.full ? `\`${gate.full}\`` : "none";
  return `fast gate: ${fast}. verify list: ${verify}. full suite: ${full} - ${GATE_FULL_POLICY_INFO[gate.fullPolicy].label}. This chip only records what the worker's brief says; nothing here is ever run. Click to edit.`;
}

/**
 * The paragraph a worker's brief carries, or "" when the reader never recorded a gate.
 *
 * It rides beside the TESTING paragraph rather than replacing it: TESTING teaches the focused routine, and this says
 * which commands THIS project calls its gate. A project that recorded `none` is told so explicitly - silence there
 * would let a worker fall back to a suite the reader said does not exist.
 */
export function gateBrief(project) {
  const gate = gateFrom(project);
  if (!gate) return "";
  const name = String(project?.name ?? "").trim();
  const label = name ? `PROJECT GATE FOR ${name}` : "PROJECT GATE FOR THIS PROJECT";
  if (gateIsNone(gate)) {
    return (
      `${label}: the reader recorded NO gate for this project - there is no fast test, no verify script and no ` +
      "full-suite command to run here. Do not invent one; say in your report what you ran instead."
    );
  }
  const fast = gate.fast ? `\`${gate.fast}\`` : "none";
  const verify = gate.verify.length ? gate.verify.map((v) => `\`${v}\``).join(", ") : "none";
  const full = gate.full ? `\`${gate.full}\`` : "none";
  return (
    `${label}: the reader recorded this project's gate. Fast: ${fast}. Verify: ${verify}. Full suite: ${full} - ` +
    `${GATE_FULL_POLICY_INFO[gate.fullPolicy].sentence}. Run the recorded commands, not a suite guess.`
  );
}

/**
 * The save's strict half. The read is forgiving; a write that would silently change what the reader selected is
 * refused with the reason, and the editor's caps and this refusal are the same numbers.
 */
export function validateGate(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { error: "gate must be an object with fast, verify, full and fullPolicy" };
  }
  const fast = value.fast === undefined ? "" : value.fast;
  if (typeof fast !== "string") return { error: "gate.fast must be a command string, or \"\" for none" };
  if (oneLine(fast).length > GATE_MAX_CHARS) return { error: `gate.fast is longer than the cap of ${GATE_MAX_CHARS} characters` };
  const full = value.full === undefined ? "" : value.full;
  if (typeof full !== "string") return { error: "gate.full must be a command string, or \"\" for none" };
  if (oneLine(full).length > GATE_MAX_CHARS) return { error: `gate.full is longer than the cap of ${GATE_MAX_CHARS} characters` };

  const rawVerify = value.verify === undefined ? [] : value.verify;
  if (!Array.isArray(rawVerify)) return { error: "gate.verify must be a list of command strings, or [] for none" };
  if (rawVerify.length > GATE_VERIFY_MAX) return { error: `gate.verify carries at most ${GATE_VERIFY_MAX} commands` };
  const verify = [];
  for (let i = 0; i < rawVerify.length; i += 1) {
    const item = rawVerify[i];
    if (typeof item !== "string") return { error: `gate.verify ${i + 1} is not a string` };
    const command = oneLine(item);
    if (!command) return { error: `gate.verify ${i + 1} is empty - remove the row to leave it out` };
    if (command.length > GATE_MAX_CHARS) return { error: `gate.verify ${i + 1} is longer than the cap of ${GATE_MAX_CHARS} characters` };
    if (verify.includes(command)) return { error: `${command} is listed twice in gate.verify - one row per command` };
    verify.push(command);
  }

  const policyRaw = value.fullPolicy === undefined ? "" : value.fullPolicy;
  if (typeof policyRaw !== "string") return { error: `gate.fullPolicy must be one of ${GATE_FULL_POLICIES.join(", ")}` };
  const policy = String(policyRaw).trim().toLowerCase();
  if (policy && !GATE_FULL_POLICIES.includes(policy)) {
    return { error: `gate.fullPolicy must be one of ${GATE_FULL_POLICIES.join(", ")}` };
  }
  return {
    gate: {
      fast: oneLine(fast),
      verify,
      full: oneLine(full),
      fullPolicy: policy || GATE_DEFAULT_FULL_POLICY,
    },
  };
}

/**
 * The config row a save writes: the project's own fields kept, the gate block replaced. The key is always written,
 * including for the explicit none, because absence means "not recorded" and a save is a record.
 */
export function projectGateRow(existing, name, gate) {
  const checked = validateGate(gate);
  const out = { ...(existing && typeof existing === "object" ? existing : {}) };
  if (!out.name) out.name = name;
  out.gate = checked.gate || {
    fast: gateCommandFrom(gate?.fast),
    verify: gateVerifyFrom(gate?.verify),
    full: gateCommandFrom(gate?.full),
    fullPolicy: gatePolicyFrom(gate?.fullPolicy),
  };
  return out;
}

// ---- detection: the candidates the editor offers -----------------------------------------------------------------
//
// One build system per project, by precedence: package.json, then build.gradle(.kts), then pom.xml, then a Makefile.
// The candidates are complete commands, so choosing one is the same act as recording it. The ROLE is a hint for the
// editor's preselection, never a refusal: every field lists every candidate, and "none" is always an option.

const fileExists = async (p) => {
  try {
    return (await stat(p)).isFile();
  } catch {
    return false;
  }
};

const readText = async (p) => {
  try {
    return await readFile(p, "utf8");
  } catch {
    return null;
  }
};

const uniquePush = (list, item) => {
  if (item && !list.includes(item)) list.push(item);
};

const byCandidateOrder = (commands, suggested) => {
  const wanted = [suggested.fast, ...(suggested.verify || []), suggested.full].filter(Boolean);
  const rank = (c) => {
    const at = wanted.indexOf(c.command);
    return at >= 0 ? at : wanted.length + (c.role ? 1 : 2);
  };
  return commands.slice().sort((a, b) => rank(a) - rank(b) || a.command.localeCompare(b.command));
};

function nodeCandidate(scripts, pkg) {
  const commands = [];
  const suggested = { fast: "", verify: [], full: "" };
  const names = Object.keys(scripts || {}).filter((n) => typeof scripts[n] === "string");
  for (const name of names) {
    const command = `npm run ${name}`;
    let role = null;
    if (/^verify(:|$)/.test(name)) role = "verify";
    else if (/^(test:full|test:all|test:batches)$/.test(name) || /(^|:)full$/.test(name)) role = "full";
    else if (name === "test" || /^test:/.test(name)) role = "fast";
    commands.push({ command, label: name, role });
  }
  const take = (...names) => {
    for (const n of names) {
      if (typeof scripts[n] === "string") return `npm run ${n}`;
    }
    return "";
  };
  suggested.fast = take("test:changed", "test:fast", "test:module", "test");
  suggested.verify = names.filter((n) => /^verify(:|$)/.test(n)).slice(0, 8).map((n) => `npm run ${n}`);
  suggested.full = take("test:full", "test:all", "test:batches", "test");
  return {
    kind: "node",
    file: pkg,
    runner: "npm",
    commands: byCandidateOrder(commands, suggested),
    suggested,
  };
}

async function gradleCandidate(dir) {
  for (const file of ["build.gradle", "build.gradle.kts"]) {
    const text = await readText(path.join(dir, file));
    if (text == null) continue;
    const tasks = [];
    for (const re of [/(?:^|\n)\s*task\s+([A-Za-z0-9_.:-]+)/g, /tasks\.(?:register|create)\(\s*["']([^"']+)["']/g]) {
      let m;
      while ((m = re.exec(text))) uniquePush(tasks, m[1]);
    }
    for (const t of ["test", "check", "build", "assemble", "jar", "verify", "publish"]) {
      // Gradle's own tasks are not written in the file; they are the candidates a project almost always means.
      uniquePush(tasks, t);
    }
    const runner = (await fileExists(path.join(dir, "gradlew.bat"))) || (await fileExists(path.join(dir, "gradlew"))) ? "./gradlew" : "gradle";
    const commands = tasks.map((task) => ({
      command: `${runner} ${task}`,
      label: task,
      role: task === "test" ? "fast" : task === "check" || task === "verify" ? "verify" : null,
    }));
    // `check` lifecycles the test task, so it is the full suite; `test` alone is the fast gate.
    const suggested = { fast: `${runner} test`, verify: tasks.includes("check") ? [`${runner} check`] : [], full: `${runner} check` };
    return { kind: "gradle", file, runner, commands: byCandidateOrder(commands, suggested), suggested };
  }
  return null;
}

async function mavenCandidate(dir) {
  const file = "pom.xml";
  const text = await readText(path.join(dir, file));
  if (text == null) return null;
  const goals = [];
  const goalRe = /<goal>\s*([^<\s]+)\s*<\/goal>/g;
  let m;
  while ((m = goalRe.exec(text))) uniquePush(goals, m[1]);
  for (const g of ["test", "package", "verify", "install", "integration-test"]) uniquePush(goals, g);
  const commands = goals.map((goal) => ({
    command: `mvn ${goal}`,
    label: goal,
    role: goal === "test" ? "fast" : goal === "verify" || goal === "integration-test" ? "verify" : null,
  }));
  const suggested = { fast: "mvn test", verify: goals.includes("verify") ? ["mvn verify"] : [], full: "mvn verify" };
  return { kind: "maven", file, runner: "mvn", commands: byCandidateOrder(commands, suggested), suggested };
}

async function makeCandidate(dir) {
  for (const file of ["Makefile", "makefile", "GNUmakefile"]) {
    const text = await readText(path.join(dir, file));
    if (text == null) continue;
    const targets = [];
    for (const line of text.split(/\r?\n/)) {
      // A target line starts in column 1, is not a variable assignment, and is not a pattern or a dot target.
      const m = /^([A-Za-z0-9][A-Za-z0-9_.-]*)\s*:(?!=)/.exec(line);
      if (m && !m[1].startsWith(".") && !m[1].includes("%")) uniquePush(targets, m[1]);
    }
    const commands = targets.map((target) => ({
      command: `make ${target}`,
      label: target,
      role: target === "test" ? "fast" : target === "check" || target === "verify" || target === "lint" ? "verify" : null,
    }));
    const suggested = {
      fast: targets.includes("test") ? "make test" : "",
      verify: targets.filter((t) => t === "check" || t === "verify" || t === "lint").map((t) => `make ${t}`),
      full: targets.includes("check") ? "make check" : targets.includes("all") ? "make all" : "",
    };
    return { kind: "make", file, runner: "make", commands: byCandidateOrder(commands, suggested), suggested };
  }
  return null;
}

/**
 * The candidates for one project, read from its checkout. Cheap and on demand (the bar's GET calls it, never the
 * discovery pass), so a project that adds a script shows it the next time the editor opens. No file means no
 * candidates, which is the "none" fixture: the editor can still record none.
 */
export async function detectGate(dir) {
  const root = String(dir || "").trim();
  const none = { kind: null, file: null, runner: null, commands: [], suggested: { fast: "", verify: [], full: "" } };
  if (!root) return none;
  const pkgPath = path.join(root, "package.json");
  const pkgText = await readText(pkgPath);
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText);
      if (pkg && pkg.scripts && typeof pkg.scripts === "object" && Object.keys(pkg.scripts).length) {
        return nodeCandidate(pkg.scripts, "package.json");
      }
    } catch {
      /* a broken package.json is not a build system: fall through to the next file */
    }
  }
  const gradle = await gradleCandidate(root);
  if (gradle) return gradle;
  const maven = await mavenCandidate(root);
  if (maven) return maven;
  const make = await makeCandidate(root);
  if (make) return make;
  return none;
}
