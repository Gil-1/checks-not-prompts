#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as comments from "../src/comments.mjs";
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

function runIgnoreMarkers(root, config, base) {
  const from = base ?? config.base;
  let since;
  try {
    since = git(["merge-base", from, "HEAD"], root).trim();
  } catch {
    return fail(`Can't find "${from}" to compare with. Fetch it, or pass the base: checks-not-prompts ignore-markers <branch or commit>.`, []);
  }
  const found = markers.newMarkers(git([...markers.MARKER_DIFF, since], root), config.skipped);
  if (found.length > 0) return fail(markers.RULE, found);
  console.log(`No new ignore markers since ${base ?? config.base}.`);
}

function runSecretsHook() {
  const what = secrets.blockedReason(JSON.parse(readFileSync(0, "utf8")));
  if (!what) return;
  process.stderr.write(`Blocked: ${what}. ${secrets.RULE}\n`);
  process.exit(2);
}

const USAGE = `Usage: checks-not-prompts <check> [args]

  comments [paths...]      fail on any code comment in tracked files
  ignore-markers [base]    fail on ignore markers added since base (default origin/main)
  secrets-hook             Claude Code hook: read the hook event on stdin, block secrets`;

const [command, ...args] = process.argv.slice(2);
const root = () => git(["rev-parse", "--show-toplevel"], process.cwd()).trim();

if (command === "comments") runComments(root(), loadConfig(root()), args);
else if (command === "ignore-markers") runIgnoreMarkers(root(), loadConfig(root()), args[0]);
else if (command === "secrets-hook") runSecretsHook();
else {
  console.error(USAGE);
  process.exitCode = command === "help" || command === "--help" ? 0 : 1;
}
