#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import * as comments from "../src/comments.mjs";
import * as copies from "../src/copies.mjs";
import { loadConfig } from "../src/config.mjs";
import * as markers from "../src/ignore-markers.mjs";
import * as secrets from "../src/secrets-hook.mjs";

const git = (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });

function fail(rule, problems) {
  console.error([rule, "", ...problems.map((problem) => `  ${problem}`)].join("\n"));
  process.exitCode = 1;
}

function runComments(root, config, prefixes) {
  const files = git(["ls-files", "--", ...prefixes], root)
    .split("\n")
    .filter((path) => path && !config.skipped(path));
  const python = comments.pythonComments(files.filter(comments.isPython), root);
  const plain = [];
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

function findsAll(config, args) {
  const flag = args.findLast((arg) => FLAGS.includes(arg));
  const find = flag ? flag.slice(2) : config.find;
  if (find !== "new" && find !== "all") throw new Error(`"find" in checks-not-prompts.json is "${find}": use "new" or "all".`);
  return find === "all";
}

function runIgnoreMarkers(root, config, args) {
  if (findsAll(config, args)) {
    const emptyTree = git(["hash-object", "-t", "tree", "/dev/null"], root).trim();
    const found = markers.newMarkers(git([...markers.MARKER_DIFF, emptyTree], root), config.skipped, "has");
    if (found.length > 0) return fail(markers.RULE, found);
    return console.log("No ignore markers in the repo.");
  }
  const base = args.find((arg) => !FLAGS.includes(arg));
  const from = base ?? config.base;
  const since = startOf(root, from);
  if (!since) return fail(`Can't find "${from}" to compare with. Fetch it, or pass the base: checks-not-prompts ignore-markers <branch or commit>.`, []);
  const found = markers.newMarkers(git([...markers.MARKER_DIFF, since], root), config.skipped);
  if (found.length > 0) return fail(markers.RULE, found);
  console.log(`No new ignore markers since ${from}.`);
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
  if (findsAll(config, args)) {
    const found = scans.flatMap((scan) => copies.newCopies(copiesIn(root, scan), { duplicates: [] }));
    if (found.length > 0) return fail(copies.ALL_RULE, found);
    return console.log("No copies in the repo.");
  }
  const since = startOf(root, from);
  if (!since) return fail(`Can't find "${from}" to compare with. Fetch it, or pass the base: checks-not-prompts copies --base=<branch or commit>.`, []);
  const baseTree = mkdtempSync(join(tmpdir(), "cnp-base-"));
  const archive = join(baseTree, "base.tar");
  const found = [];
  for (const scan of scans) {
    rmSync(archive, { force: true });
    git(["archive", "--format=tar", "--output", archive, since, "--", ...scan.paths], root);
    execFileSync("tar", ["-xf", archive, "-C", baseTree]);
    found.push(...copies.newCopies(copiesIn(root, scan), copiesIn(baseTree, scan)));
  }
  rmSync(baseTree, { recursive: true, force: true });
  if (found.length > 0) return fail(copies.RULE, found);
  console.log(`No new copies since ${from}.`);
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
  secrets-hook             Claude Code hook: read the hook event on stdin, block secrets`;

const [command, ...args] = process.argv.slice(2);
const root = () => git(["rev-parse", "--show-toplevel"], process.cwd()).trim();

if (command === "comments") runComments(root(), loadConfig(root()), args);
else if (command === "ignore-markers") runIgnoreMarkers(root(), loadConfig(root()), args);
else if (command === "copies") runCopies(root(), loadConfig(root()), args);
else if (command === "secrets-hook") runSecretsHook();
else {
  console.error(USAGE);
  process.exitCode = command === "help" || command === "--help" ? 0 : 1;
}
