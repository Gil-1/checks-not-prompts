#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, posix, relative, resolve } from "node:path";
import * as adrs from "../src/adr-names.mjs";
import * as comments from "../src/comments.mjs";
import * as copies from "../src/copies.mjs";
import { loadConfig } from "../src/config.mjs";
import { findIn } from "../src/find.mjs";
import * as init from "../src/init.mjs";
import * as markers from "../src/ignore-markers.mjs";
import * as secrets from "../src/secrets-hook.mjs";
import * as setup from "../src/setup.mjs";

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

function fail(rule, problems) {
  console.error([rule, "", ...problems.map((problem) => `  ${problem}`)].join("\n"));
  process.exitCode = 1;
}

function descriptionsIn(value, found = []) {
  if (Array.isArray(value)) value.forEach((item) => descriptionsIn(item, found));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (key === "description" && typeof item === "string") found.push(item);
      descriptionsIn(item, found);
    }
  }
  return found;
}

function pythonStringSettings(root, config) {
  const { docstrings, sqlComments } = config;
  const readBy = docstrings?.readByMachineIn?.flatMap((path) => descriptionsIn(JSON.parse(readFileSync(join(root, path), "utf8"))));
  return { docstrings: readBy ? { readBy } : docstrings, sqlComments, python: config.python };
}

function runComments(root, config, prefixes) {
  const files = git(["ls-files", "--", ...prefixes], root)
    .split("\n")
    .filter((path) => path && !config.skipped(path));
  const pythonFiles = files.filter(comments.isPython);
  const python = comments.pythonComments(pythonFiles, root, config.python);
  const inStrings = comments.pythonStringComments(pythonFiles, root, pythonStringSettings(root, config));
  const plain = pythonFiles.flatMap((path) => inStrings[path].map((line) => `${path}:${line}`));
  const prose = {};
  for (const path of files) {
    const raw = comments.isPython(path) ? python[path] : comments.rawComments(path, readFileSync(resolve(root, path), "utf8"));
    const found = comments.classify(path, raw);
    plain.push(...found.plain.map((line) => `${path}:${line}`));
    if (found.prose.length > 0) prose[path] = found.prose.length;
  }
  const problems = [...plain, ...comments.directiveProseOff(files, prose, config.directiveProse)];
  if (problems.length > 0) return fail(comments.RULE, problems);
  console.log(`No code comments in ${files.length} files.`);
}

const FLAGS = ["--all", "--new"];

const findFor = (config, args) => findIn(config.find, args.findLast((arg) => FLAGS.includes(arg))?.slice(2));

function runIgnoreMarkers(root, config, args) {
  const find = findFor(config, args);
  const emptyTree = git(["hash-object", "-t", "tree", "/dev/null"], root).trim();
  const everyMarker = markers.markersIn(git([...markers.MARKER_DIFF, emptyTree], root), config.skipped);
  const old = everyMarker.filter((marker) => find(marker.path) === "all");
  const from = args.find((arg) => !FLAGS.includes(arg)) ?? config.base;
  let added = [];
  if (everyMarker.some((marker) => find(marker.path) === "new")) {
    const since = startOf(root, from);
    if (!since) return fail(`Can't find "${from}" to compare with. Fetch it, or pass the base: checks-not-prompts ignore-markers <branch or commit>.`, []);
    added = markers.markersIn(git([...markers.MARKER_DIFF, since], root), config.skipped).filter((marker) => find(marker.path) === "new");
  }
  const found = [...old.map((m) => `${m.path}:${m.line}: has "${m.found}"`), ...added.map((m) => `${m.path}:${m.line}: adds "${m.found}"`)];
  if (found.length > 0) return fail(markers.RULE, found);
  console.log("No ignore markers to fix.");
}

const JSCPD = join(dirname(createRequire(import.meta.url).resolve("jscpd/package.json")), "run-jscpd.js");

function copiesIn(tree, scan) {
  const output = mkdtempSync(join(tmpdir(), "cnp-copies-"));
  const scanned = scan.paths.map((path) => join(tree, path)).filter(existsSync);
  if (scanned.length === 0) return { duplicates: [] };
  execFileSync(process.execPath, [JSCPD, ...scanned, ...(scan.options ?? []), "--silent", "--reporters", "json", "--output", output], {
    stdio: ["ignore", "ignore", "inherit"]
  });
  const report = copies.readReport(join(output, "jscpd-report.json"));
  rmSync(output, { recursive: true, force: true });
  const located = (name) => (name.startsWith("/") ? name : scanned.map((folder) => join(folder, name)).find(existsSync) ?? resolve(tree, name));
  const inTree = (file) => ({ ...file, name: relative(tree, located(file.name)) });
  const placed = { duplicates: report.duplicates.map((clone) => ({ ...clone, firstFile: inTree(clone.firstFile), secondFile: inTree(clone.secondFile) })) };
  return copies.withText(placed, (name) => readFileSync(join(tree, name), "utf8"));
}

function startOf(root, from) {
  for (const args of [["merge-base", from, "HEAD"], ["rev-parse", "--verify", "--quiet", `${from}^{commit}`]]) {
    try {
      return git(args, root).trim();
    } catch {}
  }
  return undefined;
}

function runCopies(root, config, args) {
  const from = args.find((arg) => arg.startsWith("--base="))?.slice("--base=".length) ?? config.base;
  const named = args.filter((arg) => !arg.startsWith("--base=") && !FLAGS.includes(arg));
  const all = config.copies ?? {};
  const unknown = named.filter((name) => !(name in all));
  if (unknown.length > 0) return fail(`No "copies" scan named ${unknown.join(", ")} in checks-not-prompts.json.`, []);
  const scans = (named.length > 0 ? named : Object.keys(all)).map((name) => all[name]);
  if (scans.length === 0) return fail(`No "copies" scans in checks-not-prompts.json: name each, with the folders to check and their jscpd options.`, []);
  const find = findFor(config, args);
  const isOld = (clone) => find(clone.firstFile.name) === "all" || find(clone.secondFile.name) === "all";
  const baseTree = mkdtempSync(join(tmpdir(), "cnp-base-"));
  const archive = join(baseTree, "base.tar");
  let since;
  const found = [];
  let anyOld = false;
  for (const scan of scans) {
    const current = copiesIn(root, scan);
    const every = copies.newClones(current, { duplicates: [] });
    const kept = every.filter(isOld);
    anyOld ||= kept.length > 0;
    if (every.some((clone) => !isOld(clone))) {
      since ??= startOf(root, from);
      if (!since) return fail(`Can't find "${from}" to compare with. Fetch it, or pass the base: checks-not-prompts copies --base=<branch or commit>.`, []);
      rmSync(archive, { force: true });
      git(["archive", "--format=tar", "--output", archive, since, "--", ...scan.paths], root);
      execFileSync("tar", ["-xf", archive, "-C", baseTree]);
      const added = new Set(copies.newClones(current, copiesIn(baseTree, scan)));
      kept.push(...every.filter((clone) => !isOld(clone) && added.has(clone)));
    }
    found.push(...kept.map(copies.describe));
  }
  rmSync(baseTree, { recursive: true, force: true });
  if (found.length > 0) return fail(anyOld ? copies.ALL_RULE : copies.RULE, found);
  console.log("No copies to fix.");
}

function runAdrNames(root, config) {
  const folders = config.adrs;
  if (!folders?.length) return fail(`Turn this check on in checks-not-prompts.json with "adrs": the folders that hold ADRs, such as ["docs/adr"].`, []);
  const problems = folders.flatMap((folder) => {
    const at = join(root, folder);
    if (!existsSync(at)) return [`${folder} does not exist: fix "adrs" in checks-not-prompts.json.`];
    const files = readdirSync(at).filter((name) => name.endsWith(".md"));
    return adrs.adrProblems(folder, files.map((name) => ({ name, text: readFileSync(join(at, name), "utf8") })));
  });
  if (problems.length > 0) return fail(adrs.RULE, problems);
  console.log(`ADR names follow their titles in ${folders.join(", ")}.`);
}

function runFrozen(root, config, args) {
  const paths = config.frozen;
  if (!paths?.length) return fail(`Turn this check on in checks-not-prompts.json with "frozen": the folders or files that never change once on the base, such as ["db/migrations/"].`, []);
  const from = args.find((arg) => arg.startsWith("--base="))?.slice("--base=".length) ?? config.base;
  const since = startOf(root, from);
  if (!since) return fail(`Can't find "${from}" to compare with. Fetch it, or pass the base: checks-not-prompts frozen --base=<branch or commit>.`, []);
  const changed = git(["diff", "--name-status", "--no-renames", "--diff-filter=MDT", since, "HEAD", "--", ...paths], root)
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t")[1]);
  if (changed.length > 0) return fail(FROZEN_RULE, changed.map((path) => `${path} is on ${from} already`));
  console.log(`No file in ${paths.join(", ")} changed since ${from}.`);
}

const FROZEN_RULE = [
  "These files never change once they are on the main branch: something already ran them or relies on them as they are.",
  "Put the change in a new file instead, such as a new migration. Never edit, delete or renumber one that is there."
].join("\n");

const tracked = (root, config) =>
  git(["ls-files", "-z", "--cached", "--others", "--exclude-standard"], root)
    .split("\0")
    .filter((path) => path && !config.skipped(path));

const withText = (root, paths) => paths.map((path) => ({ path, text: readFileSync(join(root, path), "utf8") }));

function runSetup(root, config) {
  if (!config.setup) {
    return fail(`Turn this check on in checks-not-prompts.json with "setup": {"ci": [...]}: the lint, type check and test commands CI must run.`, []);
  }
  const files = tracked(root, config).filter((path) => existsSync(join(root, path)));
  const matching = (pattern) => files.filter((path) => pattern.test(path));
  const problems = [
    ...setup.ciProblems(config.setup.ci, withText(root, matching(setup.WORKFLOW_FILES))),
    ...setup.ruffProblems(withText(root, matching(setup.RUFF_FILES)), files.some((path) => path.endsWith(".py"))),
    ...setup.tsconfigProblems(matching(setup.TSCONFIG_FILES), root),
    ...setup.biomeProblems(withText(root, matching(setup.BIOME_FILES)))
  ];
  if (problems.length > 0) return fail(setup.RULE, problems);
  console.log("The setup meets the minimum.");
}

function runGenerated(root, config) {
  const generated = config.generated;
  if (!generated?.length) {
    return fail(`Turn this check on in checks-not-prompts.json with "generated": [{"run": "<command>", "paths": ["<files it writes>"]}].`, []);
  }
  const problems = generated.flatMap(({ run, paths: named }) => {
    const paths = named.map((path) => posix.normalize(path));
    const result = spawnSync("sh", ["-c", run], { cwd: root, stdio: ["ignore", process.stderr, process.stderr] });
    if (result.status !== 0) return [`"${run}" failed: fix it so it writes ${paths.join(", ")}.`];
    const trackedPaths = new Set(git(["ls-files", "-z", "--", ...paths], root).split("\0").filter(Boolean));
    const missing = paths.filter((path) => !existsSync(join(root, path)) || !trackedPaths.has(path));
    const changed = git(["status", "--porcelain", "-z", "--untracked-files=all", "--", ...paths], root)
      .split("\0")
      .filter(Boolean)
      .map((line) => line.slice(3))
      .filter((path) => !missing.includes(path));
    return [
      ...missing.map((path) => `${path} is not in git as "${run}" writes it: run the command and commit the file.`),
      ...changed.map((path) => `${path} differs from what "${run}" writes`)
    ];
  });
  if (problems.length > 0) return fail(GENERATED_RULE, problems);
  console.log(`Generated files match their commands: ${generated.flatMap((item) => item.paths).join(", ")}.`);
}

const GENERATED_RULE = [
  "Generated files are committed exactly as their command writes them, so code and its generated types never drift apart.",
  "Run the command and commit what it writes. Never edit a generated file by hand."
].join("\n");

function writeNew(root, path, text) {
  if (existsSync(join(root, path))) return console.log(`${path}: kept, the repo has it.`);
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  console.log(`${path}: written.`);
}

function runInit(root) {
  const config = loadConfig(root);
  const files = tracked(root, config);
  const settings = init.settingsFor(files);
  writeNew(root, "checks-not-prompts.json", `${JSON.stringify(settings, null, 2)}\n`);
  const workflows = withText(root, files.filter((path) => setup.WORKFLOW_FILES.test(path) && existsSync(join(root, path))));
  if (!init.callsSharedWorkflow(workflows)) writeNew(root, ".github/workflows/checks-not-prompts.yml", init.workflowFor(settings));
  const ruffFiles = withText(root, files.filter((path) => setup.RUFF_FILES.test(path) && existsSync(join(root, path))));
  if (init.needsRuff(files, ruffFiles)) writeNew(root, "ruff.toml", init.RUFF_TOML);
  console.log("\nNext: run checks-not-prompts setup and fix what it lists.");
}

function runSecretsHook() {
  const what = secrets.blockedReason(JSON.parse(readFileSync(0, "utf8")));
  if (!what) return;
  process.stderr.write(`Blocked: ${what}. ${secrets.RULE}\n`);
  process.exit(2);
}

const USAGE = `Usage: checks-not-prompts <check> [args]

  comments [paths...]      fail on any code comment in tracked files
  ignore-markers [base] [--all|--new]
                           fail on ignore markers added since base (default origin/main), or on every one with --all
  copies [scan...] [--base=<commit>] [--all|--new]
                           fail on code copied since base, or on every copy with --all, with jscpd (named scans in checks-not-prompts.json)
  adr-names                fail when an ADR's file name and title disagree, or two ADRs share a number ("adrs" in checks-not-prompts.json)
  frozen [--base=<commit>] fail when a file under "frozen" in checks-not-prompts.json changed since base
  setup                    fail when CI skips a command named in "setup" or a Ruff, tsconfig or Biome setting is below the minimum
  generated                fail when a command under "generated" in checks-not-prompts.json changes the files it writes
  init                     write checks-not-prompts.json, a CI workflow and a Ruff config where the repo has none
  secrets-hook             Claude Code hook: read the hook event on stdin, block secrets`;

const [command, ...args] = process.argv.slice(2);
const root = () => git(["rev-parse", "--show-toplevel"], process.cwd()).trim();

if (command === "comments") runComments(root(), loadConfig(root()), args);
else if (command === "ignore-markers") runIgnoreMarkers(root(), loadConfig(root()), args);
else if (command === "copies") runCopies(root(), loadConfig(root()), args);
else if (command === "adr-names") runAdrNames(root(), loadConfig(root()));
else if (command === "frozen") runFrozen(root(), loadConfig(root()), args);
else if (command === "setup") runSetup(root(), loadConfig(root()));
else if (command === "generated") runGenerated(root(), loadConfig(root()));
else if (command === "init") runInit(root());
else if (command === "secrets-hook") runSecretsHook();
else {
  console.error(USAGE);
  process.exitCode = command === "help" || command === "--help" ? 0 : 1;
}
