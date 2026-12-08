import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { basename, extname } from "node:path";

const require = createRequire(import.meta.url);

const SCRIPT = new Set([".ts", ".tsx", ".mts", ".cts", ".mjs", ".js", ".jsx", ".cjs"]);
const HASH = new Set([".sh", ".bash", ".toml", ".ini", ".example", ".rb", ".r"]);
const YAML = new Set([".yml", ".yaml"]);
const HASH_NAMES = new Set(["Dockerfile", "Containerfile", "Caddyfile", "Makefile", ".gitignore", ".dockerignore"]);

const NAMES = String.raw`[\w@/-]+(\s*,\s*[\w@/-]+)*`;
const SCRIPT_DIRECTIVES = [
  String.raw`/\s*<reference \w+="[^"]*"\s*/>`,
  String.raw`\*?\s*@type \{.*\}`,
  String.raw`\*?\s*@(public|internal)`,
  `eslint-(disable|enable)(-next-line|-line)?( ${NAMES})?`,
  "eslint [\\w@/-]+: .*",
  String.raw`@ts-(expect-error|ignore|nocheck|check)`,
  "prettier-ignore",
  String.raw`biome-ignore \S+`,
  String.raw`(istanbul|c8|v8) ignore( (next|file|start|stop|if|else))?`,
  String.raw`@vitest-environment \w+`,
  String.raw`@jest-environment \w+`,
  "@vite-ignore",
  String.raw`@jsxImportSource \S+`,
  String.raw`webpack\w+: .*`,
  "[#@]__PURE__"
].join("|");
const SCRIPT_DIRECTIVE = new RegExp(`^(${SCRIPT_DIRECTIVES})$`);
const SCRIPT_DIRECTIVE_THEN_PROSE = new RegExp(`^(${SCRIPT_DIRECTIVES})\\s+\\S.*$`);

const HASH_DIRECTIVE =
  /^#(!.*|\s*syntax=\S+|cloud-config|\s*shellcheck (disable|enable|source|shell)=\S+|\s*yaml-language-server: \S.*|\s*v\d+(\.\d+)*|\s*-\*-.*-\*-)$/;
const PYTHON_DIRECTIVE =
  /^#(!.*|\s*-\*-.*-\*-|\s*(ruff:\s*)?noqa(:\s*[\w, ]+)?|\s*type:\s*ignore(\[[\w, -]+\])?|\s*pyright:\s*(ignore(\[[\w, ]+\])?|\w+)|\s*pragma:\s*no\s*cover|\s*fmt:\s*(off|on|skip)|\s*isort:\s*skip(_file)?|\s*mypy:\s*.+)$/;
const PYTHON_DIRECTIVE_THEN_PROSE =
  /^#\s*((ruff:\s*)?noqa(:\s*[\w, ]+)?|type:\s*ignore(\[[\w, -]+\])?|pyright:\s*ignore(\[[\w, ]+\])?|pragma:\s*no\s*cover)\s+\S.*$/;
const EXAMPLE_SETTING = /^#\s?[A-Z][A-Z0-9_]*=/;

const PYTHON_COMMENTS = `
import io, json, sys, tokenize
found = {}
for path in sys.argv[1:]:
    with open(path, "rb") as source:
        tokens = tokenize.tokenize(source.readline)
        found[path] = [[t.start[0], t.string] for t in tokens if t.type == tokenize.COMMENT]
print(json.dumps(found))
`;

let ts;
let YamlLexer;
const YAML_CONTROL = new Set(["\x02", "\x18", "\x1f"]);

const lineOf = (source, index) => source.slice(0, index).split("\n").length;

function scriptComments(path, source) {
  ts ??= require("@typescript/typescript6");
  const ext = extname(path);
  const kind = ext === ".tsx" ? ts.ScriptKind.TSX : ext === ".jsx" ? ts.ScriptKind.JSX : [".ts", ".mts", ".cts"].includes(ext) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind);
  const found = new Map();
  const jsxText = [];
  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.JsxText) jsxText.push([node.pos, node.end]);
    const ranges = [...(ts.getLeadingCommentRanges(source, node.pos) ?? []), ...(ts.getTrailingCommentRanges(source, node.end) ?? [])];
    for (const range of ranges) found.set(range.pos, source.slice(range.pos, range.end));
    for (const child of node.getChildren(file)) visit(child);
  };
  visit(file);
  return [...found]
    .filter(([position]) => !jsxText.some(([start, end]) => position >= start && position < end))
    .map(([position, text]) => [lineOf(source, position), (text.startsWith("/*") ? text.slice(2, -2) : text.slice(2)).trim()]);
}

function hashComment(line) {
  let quote = null;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quote) {
      if (char === "\\" && quote === '"') index += 1;
      else if (char === quote) quote = null;
    } else if (char === '"' || char === "'") quote = char;
    else if (char === "#" && (index === 0 || /\s/.test(line[index - 1]))) return line.slice(index);
  }
  return null;
}

function yamlComments(source) {
  YamlLexer ??= require("yaml").Lexer;
  const found = [];
  let position = 0;
  for (const token of new YamlLexer().lex(source)) {
    if (YAML_CONTROL.has(token)) continue;
    if (token.startsWith("#")) found.push([lineOf(source, position), token]);
    position += token.length;
  }
  return found;
}

function lineComments(source, marker) {
  return source.split("\n").flatMap((line, index) => {
    const comment = marker === "#" ? hashComment(line) : line.match(/(^|\s)(--.*)$/)?.[2];
    return comment == null ? [] : [[index + 1, comment]];
  });
}

export const isPython = (path) => extname(path) === ".py";

const runPython = (python = ["python3"], script, args, cwd) =>
  JSON.parse(execFileSync(python[0], [...python.slice(1), "-I", "-c", script, ...args], { cwd, encoding: "utf8", maxBuffer: 1 << 28 }));

export function pythonComments(paths, cwd, python) {
  if (paths.length === 0) return {};
  return runPython(python, PYTHON_COMMENTS, paths, cwd);
}

const PYTHON_STRINGS = `
import ast, inspect, json, re, sys
settings = json.loads(sys.argv[1])
docstrings = settings.get("docstrings")
read_by = set(docstrings.get("readBy", [])) if isinstance(docstrings, dict) else set()
sql = settings.get("sqlComments")
sql_skip = [re.compile(p) for p in (sql.get("skip", []) if isinstance(sql, dict) else [])]
SQL_COMMENT = re.compile(r"(^|\\s)--[ \\t]+\\S")
found = {}
for path in sys.argv[2:]:
    source = open(path, encoding="utf-8").read()
    lines = set()
    tree = ast.parse(source)
    if sql and not any(p.search(path) for p in sql_skip):
        for node in ast.walk(tree):
            if isinstance(node, ast.Constant) and isinstance(node.value, str):
                lines.update(node.lineno + i for i, line in enumerate(node.value.splitlines()) if SQL_COMMENT.search(line))
    if docstrings:
        reads_its_doc = re.search(r"\\b__doc__\\b", source) is not None
        for node in ast.walk(tree):
            if not isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            doc = ast.get_docstring(node, clean=False)
            if not doc or (isinstance(node, ast.Module) and reads_its_doc):
                continue
            if inspect.cleandoc(doc).split("\\f")[0] not in read_by:
                lines.add(node.body[0].lineno)
    found[path] = sorted(lines)
print(json.dumps(found))
`;

export function pythonStringComments(paths, cwd, settings) {
  if (paths.length === 0 || !(settings.docstrings || settings.sqlComments)) return Object.fromEntries(paths.map((path) => [path, []]));
  return runPython(settings.python, PYTHON_STRINGS, [JSON.stringify(settings), ...paths], cwd);
}

export function classify(path, comments) {
  const example = path.endsWith(".example");
  const plain = [];
  const prose = [];
  for (const [line, raw] of comments) {
    if (SCRIPT.has(extname(path))) {
      if (SCRIPT_DIRECTIVE.test(raw)) continue;
      if (SCRIPT_DIRECTIVE_THEN_PROSE.test(raw)) prose.push(line);
      else plain.push(line);
    } else if (isPython(path)) {
      if (PYTHON_DIRECTIVE.test(raw.trim())) continue;
      if (PYTHON_DIRECTIVE_THEN_PROSE.test(raw.trim())) prose.push(line);
      else plain.push(line);
    } else if (!HASH_DIRECTIVE.test(raw.trim()) && !(example && EXAMPLE_SETTING.test(raw))) plain.push(line);
  }
  const byLine = (a, b) => a - b;
  return { plain: plain.sort(byLine), prose: prose.sort(byLine) };
}

export function rawComments(path, source) {
  const ext = extname(path);
  if (SCRIPT.has(ext)) return scriptComments(path, source);
  if (ext === ".css" || ext === ".scss") return [...source.matchAll(/\/\*[\s\S]*?\*\//g)].map((match) => [lineOf(source, match.index), match[0]]);
  if (ext === ".sql") return lineComments(source, "--");
  if (YAML.has(ext)) return yamlComments(source);
  if (HASH.has(ext) || HASH_NAMES.has(basename(path))) return lineComments(source, "#");
  return [];
}

export function commentLines(path, source) {
  return classify(path, rawComments(path, source));
}

export function directiveProseOff(scanned, counts, allowed) {
  return scanned
    .filter((path) => (counts[path] ?? 0) !== (allowed[path] ?? 0))
    .map((path) => `${path}: ${counts[path] ?? 0} directives with text after them, checks-not-prompts.json allows ${allowed[path] ?? 0}`);
}

export const RULE = [
  "Code comments are banned. Say the why with a clearer name, a test, or a decision record.",
  "Only what a program reads may stay: lint, type and format directives, shebangs, encoding lines.",
  "Text after a directive is a comment too. Its allowed count per file (directiveProse in checks-not-prompts.json) only goes down."
].join("\n");
