#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import * as adrs from "../src/adr-names.mjs";
import * as comments from "../src/comments.mjs";
import * as copies from "../src/copies.mjs";
import { loadConfig } from "../src/config.mjs";
import { findIn } from "../src/find.mjs";
import * as markers from "../src/ignore-markers.mjs";
import * as secrets from "../src/secrets-hook.mjs";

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
  secrets-hook             Claude Code hook: read the hook event on stdin, block secrets`;

const [command, ...args] = process.argv.slice(2);
const root = () => git(["rev-parse", "--show-toplevel"], process.cwd()).trim();

if (command === "comments") runComments(root(), loadConfig(root()), args);
else if (command === "ignore-markers") runIgnoreMarkers(root(), loadConfig(root()), args);
else if (command === "copies") runCopies(root(), loadConfig(root()), args);
else if (command === "adr-names") runAdrNames(root(), loadConfig(root()));
else if (command === "frozen") runFrozen(root(), loadConfig(root()), args);
else if (command === "secrets-hook") runSecretsHook();
else {
  console.error(USAGE);
  process.exitCode = command === "help" || command === "--help" ? 0 : 1;
}
