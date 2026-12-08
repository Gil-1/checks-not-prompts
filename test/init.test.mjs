import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const cli = new URL("../bin/checks-not-prompts.mjs", import.meta.url).pathname;

function repo() {
  const root = mkdtempSync(join(tmpdir(), "cnp-init-"));
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  mkdirSync(join(root, "app"));
  mkdirSync(join(root, "docs/adr"), { recursive: true });
  writeFileSync(join(root, "app/main.py"), "x = 1\n");
  writeFileSync(join(root, "app/ui.js"), "export const x = 1;\n");
  writeFileSync(join(root, "docs/adr/0001-use-sqlite.md"), "# Use SQLite\n");
  execFileSync("git", ["add", "."], { cwd: root });
  return root;
}

const cnp = (root, command) => spawnSync("node", [cli, command], { cwd: root, encoding: "utf8" });

test("init writes settings, a CI workflow and a Ruff config at the minimum", () => {
  const root = repo();
  assert.equal(cnp(root, "init").status, 0);
  const settings = JSON.parse(readFileSync(join(root, "checks-not-prompts.json"), "utf8"));
  assert.deepEqual(settings.adrs, ["docs/adr"]);
  assert.deepEqual(Object.keys(settings.copies).sort(), ["python", "web"]);
  assert.match(readFileSync(join(root, ".github/workflows/checks-not-prompts.yml"), "utf8"), /setup: true/);
  assert.ok(existsSync(join(root, "ruff.toml")));
});

test("after init, setup fails only on the CI commands left to name", () => {
  const root = repo();
  cnp(root, "init");
  execFileSync("git", ["add", "."], { cwd: root });
  const result = cnp(root, "setup");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /"ci"/);
  assert.doesNotMatch(result.stderr, /Ruff/);
});

test("init writes a Ruff config when pyproject.toml has no Ruff settings", () => {
  const root = repo();
  writeFileSync(join(root, "pyproject.toml"), "[project]\nname = \"app\"\n");
  execFileSync("git", ["add", "."], { cwd: root });
  cnp(root, "init");
  assert.ok(existsSync(join(root, "ruff.toml")));
});

test("init never overwrites a file the repo has", () => {
  const root = repo();
  writeFileSync(join(root, "checks-not-prompts.json"), "{}\n");
  writeFileSync(join(root, "pyproject.toml"), "[tool.ruff]\n");
  const result = cnp(root, "init");
  assert.equal(readFileSync(join(root, "checks-not-prompts.json"), "utf8"), "{}\n");
  assert.ok(!existsSync(join(root, "ruff.toml")));
  assert.match(result.stdout, /checks-not-prompts\.json.*kept/);
});
