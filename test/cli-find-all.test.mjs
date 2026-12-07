import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = new URL("../bin/checks-not-prompts.mjs", import.meta.url).pathname;
const block = Array.from({ length: 12 }, (_, i) => `export function step${i}(a, b) {\n  const total = a * ${i} + b;\n  return total > ${i} ? total : -total;\n}`).join("\n");

function repoWithOldProblems(settings = {}) {
  const root = mkdtempSync(join(tmpdir(), "cnp-all-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
  git("init", "-q", "-b", "main");
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "checks-not-prompts.json"), JSON.stringify({ base: "main", copies: { src: { paths: ["src"], options: [] } }, ...settings }));
  writeFileSync(join(root, "src/a.js"), block);
  writeFileSync(join(root, "src/b.js"), block);
  writeFileSync(join(root, "src/c.test.js"), 'test.skip("waits", () => {});\n');
  git("add", ".");
  git("commit", "-qm", "old problems");
  return root;
}

const run = (root, ...args) => spawnSync("node", [cli, ...args], { cwd: root, encoding: "utf8" });

test("by default, problems already on the base pass", () => {
  const root = repoWithOldProblems();
  assert.equal(run(root, "copies").status, 0);
  assert.equal(run(root, "ignore-markers").status, 0);
});

test("--all finds every copy in the repo, old ones too", () => {
  const result = run(repoWithOldProblems(), "copies", "--all");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /src\/a\.js:\d+-\d+ copies src\/b\.js|src\/b\.js:\d+-\d+ copies src\/a\.js/);
});

test("--all finds every ignore marker in the repo, old ones too", () => {
  const result = run(repoWithOldProblems(), "ignore-markers", "--all");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /src\/c\.test\.js:1: has "test\.skip"/);
});

test('"find": "all" in the settings does the same without the flag', () => {
  const root = repoWithOldProblems({ find: "all" });
  assert.equal(run(root, "copies").status, 1);
  assert.equal(run(root, "ignore-markers").status, 1);
});

test("--new overrides the settings for one run", () => {
  const root = repoWithOldProblems({ find: "all" });
  assert.equal(run(root, "copies", "--new").status, 0);
  assert.equal(run(root, "ignore-markers", "--new").status, 0);
});

test("per folder: old problems fail where the folder says all, and pass elsewhere", () => {
  const root = repoWithOldProblems({ find: { src: "all" } });
  writeFileSync(join(root, "other.test.js"), 'test.skip("old", () => {});\n');
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "x", "--allow-empty"], { cwd: root });
  execFileSync("git", ["add", "."], { cwd: root });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "old outside src"], { cwd: root });
  const markers = run(root, "ignore-markers");
  assert.equal(markers.status, 1);
  assert.match(markers.stderr, /src\/c\.test\.js/);
  assert.doesNotMatch(markers.stderr, /other\.test\.js/);
  assert.equal(run(root, "copies").status, 1);
  assert.equal(run(repoWithOldProblems({ find: { lib: "all" } }), "copies").status, 0);
});
