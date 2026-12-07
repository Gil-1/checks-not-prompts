import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cli = new URL("../bin/checks-not-prompts.mjs", import.meta.url).pathname;
const block = Array.from({ length: 12 }, (_, i) => `export function step${i}(a, b) {\n  const total = a * ${i} + b;\n  return total > ${i} ? total : -total;\n}`).join("\n");

function shallowCheckout() {
  const root = mkdtempSync(join(tmpdir(), "cnp-cli-"));
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root });
  git("init", "-q", "-b", "main");
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "checks-not-prompts.json"), JSON.stringify({ copies: { src: { paths: ["src"], options: [] } } }));
  writeFileSync(join(root, "src/a.js"), block);
  git("add", ".");
  git("commit", "-qm", "base");
  const base = git("rev-parse", "HEAD").toString().trim();
  git("checkout", "-q", "--orphan", "pr");
  git("commit", "-qm", "pr without shared history");
  return { root, base, git };
}

test("a base with no shared history, as in a shallow CI clone, is compared as it is", () => {
  const { root, base } = shallowCheckout();
  const result = spawnSync("node", [cli, "copies", `--base=${base}`], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
});

test("a copy added on top of such a base still fails", () => {
  const { root, base, git } = shallowCheckout();
  writeFileSync(join(root, "src/b.js"), block);
  git("add", ".");
  git("commit", "-qm", "copy");
  const result = spawnSync("node", [cli, "copies", `--base=${base}`], { cwd: root, encoding: "utf8" });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /src\/b\.js/);
});
