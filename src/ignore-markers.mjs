const MARKERS = [
  /#\s*(ruff:\s*)?(noqa|type:\s*ignore|pyright:\s*ignore|pragma:\s*no\s*cover|fmt:\s*(off|skip)|isort:\s*skip|jscpd:\s*ignore|nosec|rubocop:\s*disable|shellcheck\s+disable)/,
  /\bpytest\.mark\.(skip|skipif|xfail)\b/,
  /\bpytest\.(skip|xfail)\(/,
  /\bunittest\.skip\w*\b/,
  /\b(test|it|describe)\.(skip|skipIf|runIf|todo|fails|only)\b/,
  /\b(xit|xdescribe|xtest|fit|fdescribe)\(/,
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

export function newMarkers(diff, skipped = () => false) {
  const found = [];
  let path = null;
  let line = 0;
  let inBlock = false;
  for (const text of diff.split("\n")) {
    const file = text.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (file) {
      path = file[2];
      inBlock = false;
      continue;
    }
    const hunk = text.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (!path || skipped(path) || /\.(md|mdx|txt)$/.test(path) || !text.startsWith("+") || text.startsWith("+++ ")) continue;
    const raw = text.slice(1);
    const body = raw.replace(STRING, '""');
    const marker = [...MARKERS, IN_COMMENT, ...(inBlock ? [IN_OPEN_BLOCK] : [])].find((pattern) => pattern.test(body));
    const setting = [...SETTINGS, ...(SHELL.test(path) ? SHELL_SETTINGS : [])].find((pattern) => pattern.test(raw));
    if (marker) found.push(`${path}:${line}: adds "${body.match(marker)[0].trim()}"`);
    else if (setting) found.push(`${path}:${line}: adds "${raw.match(setting)[0].trim()}"`);
    inBlock = body.lastIndexOf("/*") > body.lastIndexOf("*/") || (inBlock && !body.includes("*/"));
    line += 1;
  }
  return found;
}

export const RULE = [
  "A failing check reports a real problem in your change. Fix its cause:",
  "- copied code: make it one shared function, component, list or module that every place uses;",
  "- a lint, type or test failure: change the code until it passes for the right reason.",
  "Never pad, reorder, rename or reformat code, add an ignore marker, skip a test,",
  "or weaken a check, its allow-list or its settings to get a change through.",
  "Exceptions decided by design already sit in the check with their reason; none is added for one change."
].join("\n");
