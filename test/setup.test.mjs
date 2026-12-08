import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

const cli = new URL("../bin/checks-not-prompts.mjs", import.meta.url).pathname;

const STRICT_RUFF = '[tool.ruff.lint]\nselect = ["E", "F", "I", "UP", "B", "BLE", "C4", "ARG", "RUF100"]\nignore = ["E501"]\n';
const CI = "on: pull_request\njobs:\n  test:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: uv run pytest\n";

function repo(files) {
  const root = mkdtempSync(join(tmpdir(), "cnp-setup-"));
  const all = {
    "checks-not-prompts.json": JSON.stringify({ setup: { ci: ["uv run pytest"] } }),
    ".github/workflows/ci.yml": CI,
    ...files
  };
  for (const [path, text] of Object.entries(all)) {
    if (text === null) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
  execFileSync("git", ["add", "."], { cwd: root });
  return root;
}

const run = (root) => spawnSync("node", [cli, "setup"], { cwd: root, encoding: "utf8" });

function fails(files, pattern) {
  const result = run(repo(files));
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, pattern);
}

const passes = (files) => {
  const result = run(repo(files));
  assert.equal(result.status, 0, result.stderr);
};

test("with no setup settings, the check says how to turn it on", () => {
  fails({ "checks-not-prompts.json": "{}" }, /"setup"/);
});

test("a command named in setup.ci that no workflow runs fails", () => {
  fails({ "checks-not-prompts.json": JSON.stringify({ setup: { ci: ["uv run pytest", "uv run ruff check"] } }) }, /uv run ruff check/);
  passes({});
});

test("a step that never runs, or only names the command, does not count", () => {
  fails({ ".github/workflows/ci.yml": CI.replace("      - run: uv run pytest", "      - if: false\n        run: uv run pytest") }, /uv run pytest/);
  fails({ ".github/workflows/ci.yml": CI.replace("run: uv run pytest", "run: echo uv run pytest") }, /uv run pytest/);
  fails({ ".github/workflows/ci.yml": CI.replace("      - run: uv run pytest", "      - if: ${{false}}\n        run: uv run pytest") }, /uv run pytest/);
  passes({ ".github/workflows/ci.yml": CI.replace("run: uv run pytest", "run: |\n          uv sync\n          uv run pytest -x") });
  passes({ ".github/workflows/ci.yml": CI.replace("run: uv run pytest", "run: uv sync && uv run pytest") });
});

test("an empty setup.ci fails: CI must run the lint, types and tests", () => {
  fails({ "checks-not-prompts.json": JSON.stringify({ setup: { ci: [] } }) }, /"ci"/);
});

test("Python code without a Ruff config fails", () => {
  fails({ "app/main.py": "x = 1\n" }, /Ruff/);
});

test("a Ruff config below the minimum rules fails, and names the missing ones", () => {
  fails({ "app/main.py": "x = 1\n", "pyproject.toml": '[tool.ruff]\nline-length = 160\n' }, /BLE/);
  fails({ "app/main.py": "x = 1\n", "ruff.toml": 'lint.select = ["E", "F"]\n' }, /ARG/);
  fails({ "app/main.py": "x = 1\n", "ruff.toml": 'lint.select = ["E", "F", "I", "UP", "B", "C4", "ARG", "RUF100"]\n' }, /BLE/);
});

test("ignoring a minimum Ruff rule fails, except E501 the formatter handles", () => {
  fails({ "app/main.py": "x = 1\n", "pyproject.toml": STRICT_RUFF.replace('["E501"]', '["E501", "BLE001"]') }, /BLE001/);
  fails({ "app/main.py": "x = 1\n", "ruff.toml": '[lint]\nselect = ["ALL"]\nignore = ["ALL"]\n' }, /ALL/);
  fails({ "app/main.py": "x = 1\n", "pyproject.toml": `${STRICT_RUFF}extend-ignore = ["F401"]\n` }, /F401/);
  passes({ "app/main.py": "x = 1\n", "pyproject.toml": STRICT_RUFF });
  passes({ "app/main.py": "x = 1\n", "ruff.toml": '[lint]\nselect = ["ALL"]\n' });
  passes({ "app/main.py": "x = 1\n", "pyproject.toml": '[tool.ruff.lint]\nselect = ["E", "F"]\nextend-select = ["I", "UP", "B", "BLE", "C4", "ARG", "RUF100"]\n' });
});

test("a path git quotes is still read", () => {
  fails({ "café/tsconfig.json": '{ "compilerOptions": {} }' }, /café\/tsconfig\.json/);
});

test("a tsconfig without strict, or turning a strict flag off, fails", () => {
  fails({ "tsconfig.json": '{ "compilerOptions": { "strict": false } }' }, /tsconfig\.json.*strict/);
  fails({ "web/tsconfig.json": '{ "compilerOptions": {} }' }, /web\/tsconfig\.json/);
  fails({ "tsconfig.json": '{ "compilerOptions": { "strict": true, "strictNullChecks": false } }' }, /strictNullChecks/);
  passes({ "tsconfig.json": '{\n  // read as JSONC\n  "compilerOptions": { "strict": true, },\n}' });
  passes({ "tsconfig.base.json": '{ "compilerOptions": { "strict": true } }', "tsconfig.json": '{ "extends": "./tsconfig.base.json" }' });
});

test("a Biome config turning a lint rule or the recommended set off fails", () => {
  fails({ "biome.json": JSON.stringify({ linter: { rules: { recommended: true, correctness: { noUnusedVariables: "off" } } } }) }, /noUnusedVariables/);
  fails({ "biome.json": JSON.stringify({ linter: { rules: { style: { useConst: { level: "off" } } } } }) }, /useConst/);
  fails({ "biome.jsonc": JSON.stringify({ linter: { rules: { recommended: false } } }) }, /recommended/);
  fails({ "biome.json": JSON.stringify({ linter: { enabled: false } }) }, /linter/);
  fails({ "biome.json": JSON.stringify({ overrides: [{ includes: ["a/**"], linter: { rules: { style: { useConst: "off" } } } }] }) }, /useConst/);
  passes({ "biome.json": JSON.stringify({ formatter: { enabled: false }, linter: { rules: { recommended: true, style: { useConst: "error" } } } }) });
});
