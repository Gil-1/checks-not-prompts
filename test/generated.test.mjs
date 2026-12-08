import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const cli = new URL("../bin/checks-not-prompts.mjs", import.meta.url).pathname;

function repo(generated, typesOnDisk) {
  const root = mkdtempSync(join(tmpdir(), "cnp-generated-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
  git("init", "-q", "-b", "main");
  writeFileSync(join(root, "checks-not-prompts.json"), JSON.stringify({ generated }));
  writeFileSync(join(root, "api.txt"), "id\nname\n");
  writeFileSync(join(root, "types.txt"), typesOnDisk);
  git("add", ".");
  git("commit", "-qm", "base");
  return root;
}

const run = (root) => spawnSync("node", [cli, "generated"], { cwd: root, encoding: "utf8" });
const fromApi = [{ run: "cp api.txt types.txt", paths: ["types.txt"] }];

test("generated files that match their source pass", () => {
  const result = run(repo(fromApi, "id\nname\n"));
  assert.equal(result.status, 0, result.stderr);
});

test("a path written as ./file is the same file", () => {
  const result = run(repo([{ run: "cp api.txt types.txt", paths: ["./types.txt"] }], "id\nname\n"));
  assert.equal(result.status, 0, result.stderr);
});

test("a generated file that differs from what its command writes fails, and names the command", () => {
  const result = run(repo(fromApi, "id\n"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /types\.txt/);
  assert.match(result.stderr, /cp api\.txt types\.txt/);
});

test("a command that writes a file git does not have yet fails", () => {
  const result = run(repo([{ run: "cp api.txt more.txt", paths: ["more.txt"] }], "id\nname\n"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /more\.txt/);
});

test("a listed file the command does not write, or git does not track, fails", () => {
  const result = run(repo([{ run: "true", paths: ["types.txt", "missing.txt"] }], "id\nname\n"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing\.txt/);
});

test("a command that fails fails the check", () => {
  const result = run(repo([{ run: "exit 3", paths: ["types.txt"] }], "id\nname\n"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /exit 3/);
});

test("with no generated files set, the check says how to turn it on", () => {
  const result = run(repo(undefined, ""));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /"generated"/);
});
