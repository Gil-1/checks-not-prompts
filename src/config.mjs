import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const CONFIG_FILE = "checks-not-prompts.json";

const DEFAULTS = {
  skip: ["(^|/)node_modules/", "\\.lock$", "(^|/)pnpm-lock\\.yaml$", "(^|/)package-lock\\.json$"],
  base: "origin/main",
  find: "new",
  directiveProse: {}
};

export function loadConfig(root) {
  const path = join(root, CONFIG_FILE);
  const own = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  const config = { ...DEFAULTS, ...own, skip: [...DEFAULTS.skip, ...(own.skip ?? [])] };
  return { ...config, skipped: (file) => config.skip.some((pattern) => new RegExp(pattern).test(file)) };
}
