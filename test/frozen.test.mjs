import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const cli = new URL("../bin/checks-not-prompts.mjs", import.meta.url).pathname;

function repo(settings) {
  const root = mkdtempSync(join(tmpdir(), "cnp-frozen-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
  git("init", "-q", "-b", "main");
  mkdirSync(join(root, "migrations"));
  writeFileSync(join(root, "checks-not-prompts.json"), JSON.stringify({ base: "main", ...settings }));
  writeFileSync(join(root, "migrations/0001_users.sql"), "create table users ();\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("checkout", "-qb", "change");
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "change");
  };
  return { root, commit };
}

const run = (root) => spawnSync("node", [cli, "frozen"], { cwd: root, encoding: "utf8" });

test("a new file in a frozen folder passes", () => {
  const { root, commit } = repo({ frozen: ["migrations/"] });
  writeFileSync(join(root, "migrations/0002_teams.sql"), "create table teams ();\n");
  commit();
  assert.equal(run(root).status, 0);
});

test("editing, deleting or renaming a file the base has fails", () => {
  for (const change of [
    (root) => writeFileSync(join(root, "migrations/0001_users.sql"), "create table people ();\n"),
    (root) => rmSync(join(root, "migrations/0001_users.sql")),
    (root) => renameSync(join(root, "migrations/0001_users.sql"), join(root, "migrations/0003_users.sql"))
  ]) {
    const { root, commit } = repo({ frozen: ["migrations/"] });
    change(root);
    commit();
    const result = run(root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /migrations\/0001_users\.sql/);
  }
});

test("with no frozen folders set, the check says how to turn it on", () => {
  const { root } = repo({});
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /"frozen"/);
});
