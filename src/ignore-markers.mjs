const MARKERS = [
  /#\s*(ruff:\s*)?(noqa|type:\s*ignore|pyright:\s*ignore|pragma:\s*no\s*cover|fmt:\s*(off|skip)|isort:\s*skip|jscpd:\s*ignore|nosec|rubocop:\s*disable|shellcheck\s+disable)/,
  /\bpytest\.mark\.(skip|skipif|xfail)\b/,
  /\bpytest\.(skip|xfail)\(/,
  /\bunittest\.skip\w*\b/,
  /\b(test|it|describe)\.(skip|skipIf|runIf|todo|fails|only)\b(?=\s*[(.])/,
  /(?<![\w.$])(xit|xdescribe|xtest|fit|fdescribe)\(\s*""/,
  /^\s*(collect_ignore(_glob)?\s*=|def pytest_ignore_collect|def pytest_collection_modifyitems)/,
  /\/\/\s*(nolint|#nosec|lint:ignore)\b/,
  /#\[allow\(/,
  /@Suppress(Warnings)?\(/
];

const SETTINGS = [
  /["']?\b(ignoreBuildErrors|ignoreDuringBuilds)["']?\s*:\s*true/,
  /^\s*["']?continue-on-error["']?\s*:\s*["']?true/,
  /^\s*["']?if["']?\s*:\s*["']?(\$\{\{\s*)?false/
];

const SHELL = /(\.(sh|bash|ya?ml)|(^|\/)(Dockerfile|Containerfile|Makefile))$/;
const SHELL_SETTINGS = [/\|\|\s*(true|:)\s*$/, /^\s*set\s+\+e\b/];

const DIRECTIVE = /(eslint-disable|@ts-(ignore|expect-error|nocheck)|jscpd:\s*ignore|(istanbul|c8|v8) ignore|prettier-ignore|biome-ignore|oxlint-disable|deno-lint-ignore)/;
const IN_COMMENT = new RegExp(`(\\/\\/|\\/\\*)\\s*${DIRECTIVE.source}`);
const IN_OPEN_BLOCK = new RegExp(`^\\s*\\*?\\s*${DIRECTIVE.source}`);
const STRING = /(["'`])(?:\\.|(?!\1).)*\1/g;

export const MARKER_DIFF = ["diff", "--text", "--unified=0", "--no-color", "--find-renames"];

const markerIn = (raw, inBlock) => {
  const body = raw.replace(STRING, '""');
  const marker = [...MARKERS, IN_COMMENT, ...(inBlock ? [IN_OPEN_BLOCK] : [])].find((pattern) => pattern.test(body));
  return { body, found: marker ? body.match(marker)[0].trim() : null };
};

const leavesBlock = (body, inBlock) => body.lastIndexOf("/*") > body.lastIndexOf("*/") || (inBlock && !body.includes("*/"));

export function newMarkers(diff, skipped = () => false, verb = "adds") {
  return markersIn(diff, skipped).map(({ path, line, found }) => `${path}:${line}: ${verb} "${found}"`);
}

export function markersIn(diff, skipped = () => false) {
  const added = [];
  const removed = new Map();
  let path = null;
  let line = 0;
  let inAdded = false;
  let inRemoved = false;
  for (const text of diff.split("\n")) {
    const file = text.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (file) {
      path = file[2];
      inAdded = false;
      inRemoved = false;
      continue;
    }
    const hunk = text.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (!path || skipped(path) || /\.(md|mdx|txt)$/.test(path) || text.startsWith("+++ ") || text.startsWith("--- ")) continue;
    if (text.startsWith("-")) {
      const { body, found } = markerIn(text.slice(1), inRemoved);
      if (found) removed.set(`${path}\0${found}`, (removed.get(`${path}\0${found}`) ?? 0) + 1);
      inRemoved = leavesBlock(body, inRemoved);
      continue;
    }
    if (!text.startsWith("+")) continue;
    const raw = text.slice(1);
    const { body, found } = markerIn(raw, inAdded);
    const setting = [...SETTINGS, ...(SHELL.test(path) ? SHELL_SETTINGS : [])].find((pattern) => pattern.test(raw));
    if (found) added.push([path, line, found]);
    else if (setting) added.push([path, line, raw.match(setting)[0].trim()]);
    inAdded = leavesBlock(body, inAdded);
    line += 1;
  }
  return added
    .filter(([path, , found]) => {
      const key = `${path}\0${found}`;
      const left = removed.get(key) ?? 0;
      if (left === 0) return true;
      removed.set(key, left - 1);
      return false;
    })
    .map(([path, line, found]) => ({ path, line, found }));
}

export const RULE = [
  "A failing check reports a real problem in your change. Fix its cause:",
  "- copied code: make it one shared function, component, list or module that every place uses;",
  "- a lint, type or test failure: change the code until it passes for the right reason.",
  "Never pad, reorder, rename or reformat code, add an ignore marker, skip a test,",
  "or weaken a check, its allow-list or its settings to get a change through.",
  "Exceptions decided by design already sit in the check with their reason; none is added for one change."
].join("\n");
