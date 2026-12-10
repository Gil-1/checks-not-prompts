import { hasRuffSettings, RUFF_IGNORABLE, RUFF_MINIMUM } from "./setup.mjs";

const PYTHON = /\.py$/;
const WEB = /\.(m?[jt]sx?|cjs)$/;

export function settingsFor(files) {
  const copies = {};
  if (files.some((path) => PYTHON.test(path))) copies.python = { paths: ["."], options: ["--format", "python", "--ignore-identifiers"] };
  if (files.some((path) => WEB.test(path))) copies.web = { paths: ["."], options: ["--format", "javascript,typescript,jsx,tsx", "--ignore-identifiers"] };
  const adrs = files.some((path) => path.startsWith("docs/adr/")) ? { adrs: ["docs/adr"] } : {};
  return { base: "origin/main", setup: { ci: [] }, ...adrs, ...(Object.keys(copies).length > 0 ? { copies } : {}) };
}

export function workflowFor(settings) {
  const inputs = [
    ...(settings.copies ? ["copies: true"] : []),
    ...(settings.adrs ? ["adr-names: true"] : []),
    "setup: true",
    "actionlint: true"
  ];
  return [
    "name: checks-not-prompts",
    "",
    "on:",
    "  pull_request:",
    "  push:",
    "    branches: [main]",
    "",
    "permissions:",
    "  contents: read",
    "",
    "jobs:",
    "  checks-not-prompts:",
    "    uses: edge-solutions-hq/checks-not-prompts/.github/workflows/checks.yml@v0",
    "    with:",
    ...inputs.map((input) => `      ${input}`),
    ""
  ].join("\n");
}

export const RUFF_TOML = `[lint]\nselect = ${JSON.stringify(RUFF_MINIMUM).replaceAll(",", ", ")}\nignore = ${JSON.stringify(RUFF_IGNORABLE)}\n`;

export const needsRuff = (files, ruffFiles) => files.some((path) => PYTHON.test(path)) && !ruffFiles.some(({ path, text }) => hasRuffSettings(path, text));

export const callsSharedWorkflow = (workflows) => workflows.some(({ text }) => text.includes("edge-solutions-hq/checks-not-prompts/.github/workflows/checks.yml"));
