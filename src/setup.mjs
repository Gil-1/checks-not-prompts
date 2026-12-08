import { createRequire } from "node:module";
import { dirname } from "node:path";
import { parse as parseToml } from "smol-toml";
import { parse as parseYaml } from "yaml";

const require = createRequire(import.meta.url);

export const RUFF_MINIMUM = ["E", "F", "I", "UP", "B", "BLE", "C4", "ARG", "RUF100"];
export const RUFF_IGNORABLE = ["E501"];
export const STRICT_FLAGS = [
  "strict",
  "noImplicitAny",
  "noImplicitThis",
  "strictNullChecks",
  "strictFunctionTypes",
  "strictBindCallApply",
  "strictPropertyInitialization",
  "strictBuiltinIteratorReturn",
  "alwaysStrict",
  "useUnknownInCatchVariables"
];

export const RUFF_FILES = /(^|\/)(pyproject\.toml|\.?ruff\.toml)$/;
export const TSCONFIG_FILES = /(^|\/)tsconfig(\.[\w-]+)*\.json$/;
export const BIOME_FILES = /(^|\/)biome\.jsonc?$/;
export const WORKFLOW_FILES = /^\.github\/workflows\/[^/]+\.ya?ml$/;

export const RULE = [
  "A repo meets the minimum setup: CI runs its lint, type and test commands, and lint settings are never looser than the minimum.",
  "Fix the code the stricter settings flag, and add the missing step to CI. Never loosen a setting to pass."
].join("\n");

const ruffSettings = (path, text) => {
  const toml = parseToml(text);
  const ruff = path.endsWith("pyproject.toml") ? toml.tool?.ruff : toml;
  if (!ruff) return undefined;
  const lint = ruff.lint ?? {};
  return {
    select: [...(lint.select ?? ruff.select ?? ["E4", "E7", "E9", "F"]), ...(lint["extend-select"] ?? ruff["extend-select"] ?? [])],
    ignore: [...(lint.ignore ?? ruff.ignore ?? []), ...(lint["extend-ignore"] ?? ruff["extend-ignore"] ?? [])]
  };
};

const covers = (selector, code) => selector === "ALL" || selector === code || (code.startsWith(selector) && /\d/.test(code[selector.length]));

export const hasRuffSettings = (path, text) => Boolean(ruffSettings(path, text));

export function ruffProblems(files, hasPython) {
  const configs = files.map(({ path, text }) => ({ path, settings: ruffSettings(path, text) })).filter((config) => config.settings);
  if (configs.length === 0) {
    return hasPython ? [`The repo has Python code and no Ruff config: add [tool.ruff.lint] to pyproject.toml with select = ${JSON.stringify(RUFF_MINIMUM)}.`] : [];
  }
  return configs.flatMap(({ path, settings }) => {
    const missing = RUFF_MINIMUM.filter((rule) => !settings.select.some((chosen) => covers(chosen, rule)));
    const loosened = settings.ignore.filter(
      (ignored) => !RUFF_IGNORABLE.includes(ignored) && RUFF_MINIMUM.some((rule) => covers(rule, ignored) || covers(ignored, rule))
    );
    return [
      ...(missing.length > 0 ? [`${path}: Ruff does not select ${missing.join(", ")}: add ${missing.length > 1 ? "them" : "it"} to lint.select.`] : []),
      ...loosened.map((ignored) => `${path}: Ruff ignores ${ignored}, one of the minimum rules: remove it and fix the code it finds.`)
    ];
  });
}

let ts;

export function tsconfigProblems(paths, root) {
  ts ??= require("@typescript/typescript6");
  return paths.flatMap((path) => {
    const file = `${root}/${path}`;
    const read = ts.readConfigFile(file, ts.sys.readFile);
    if (read.error) return [`${path}: can't read it: ${ts.flattenDiagnosticMessageText(read.error.messageText, " ")}`];
    const { options } = ts.parseJsonConfigFileContent(read.config, ts.sys, dirname(file), undefined, file);
    if (options.strict !== true) return [`${path}: TypeScript runs without "strict": true: turn it on and fix the type errors.`];
    return STRICT_FLAGS.filter((flag) => options[flag] === false).map((flag) => `${path}: "${flag}": false turns off part of strict: remove it and fix the type errors.`);
  });
}

const offRules = (rules) =>
  Object.entries(rules ?? {}).flatMap(([group, entries]) =>
    entries && typeof entries === "object"
      ? Object.entries(entries)
          .filter(([, value]) => value === "off" || value?.level === "off")
          .map(([name]) => `${group}/${name}`)
      : []
  );

export function biomeProblems(files) {
  ts ??= require("@typescript/typescript6");
  return files.flatMap(({ path, text }) => {
    const { config, error } = ts.parseConfigFileTextToJson(path, text);
    if (error) return [`${path}: can't read it.`];
    const linters = [config.linter, ...(config.overrides ?? []).map((override) => override.linter)].filter(Boolean);
    return linters.flatMap((linter) => [
      ...(linter.enabled === false ? [`${path}: turns the Biome linter off: turn it back on.`] : []),
      ...(linter.rules?.recommended === false ? [`${path}: turns Biome's recommended rules off: remove "recommended": false.`] : []),
      ...offRules(linter.rules).map((rule) => `${path}: turns Biome's ${rule} off: remove it and fix the code it finds.`)
    ]);
  });
}

const never = (condition) => condition === false || (typeof condition === "string" && condition.replace(/^\s*\$\{\{|\}\}\s*$/g, "").trim() === "false");

const runsIn = (workflow) =>
  Object.values(parseYaml(workflow)?.jobs ?? {})
    .filter((job) => !never(job?.if))
    .flatMap((job) => (job?.steps ?? []).filter((step) => !never(step?.if)).map((step) => step?.run))
    .filter((run) => typeof run === "string")
    .flatMap((run) => run.split(/\n|&&|;/).map((line) => line.trim()));

const runsCommand = (line, command) => line === command || line.startsWith(`${command} `);

export function ciProblems(commands, workflows) {
  if (!commands?.length) {
    return [`Name the commands CI must run in "setup": {"ci": [...]} in checks-not-prompts.json: the lint, type check and test commands, such as "uv run pytest".`];
  }
  const runs = workflows.flatMap(({ text }) => runsIn(text));
  return commands.filter((command) => !runs.some((line) => runsCommand(line, command))).map((command) => `No workflow in .github/workflows runs "${command}": add a step that does.`);
}
