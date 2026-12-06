const SECRET_FILE = /(?:^|\/)(?:\.env(?:\.(?!example\b|sample\b|template\b)[\w-]+)*|[\w.-]+\.env|[\w.-]+\.pem|id_(?:rsa|ed25519|ecdsa)|\.npmrc|\.pypirc|\.netrc|credentials(?:\.json)?)$/;

const SECRET_VALUE = [
  /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{8,}/,
  /\bwhsec_[A-Za-z0-9]{16,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{60,}/,
  /\bsk-(?:ant-|proj-|or-v1-)?[A-Za-z0-9_-]{32,}/,
  /\bxox[abpors]-[A-Za-z0-9-]{10,}/,
  /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/
];

const FILE_NAME = String.raw`(?:\.env(?:\.(?!example\b|sample\b|template\b)[\w*?-]+)*\*?|[\w.*?-]+\.env|[\w.*?-]+\.pem|id_(?:rsa|ed25519|ecdsa))`;

const PRINTING = [
  [
    new RegExp(String.raw`(?:^|[\s;&|('"\`])(?:cat|less|more|head|tail|bat|tac|nl|xxd|od|strings|grep|rg|awk|sed|cut|sort|base64|jq)\s+(?:[^;&|\n]*?[\s/'"=])?${FILE_NAME}(?![\w.-])`),
    "a command that prints a secrets file"
  ],
  [/(?:^|[\s;&|('"`])printenv(?:\s+[\w ]*?(?:KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL)\b|\s*(?:$|[;&|'"`)]))/, "a command that prints secret variables"],
  [/(?:^|[;&|(`])\s*env\s*(?:$|[;&|)`])/, "a command that prints every variable"],
  [/\b(?:echo|printf)\b[^;&|\n]*\$\{?\w*(?:KEY|SECRET|TOKEN|PASSWORD|DATABASE_URL)\b/i, "a command that prints a secret variable"]
];

const SECRET_NAMES = [".env", ".env.local", ".env.production", "api.env", "key.pem", "id_rsa"];

function globRegex(glob) {
  const source = glob
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*\*\/|\*\*|\*|\?/g, (part) => ({ "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*", "?": "[^/]" })[part]);
  return new RegExp(`^${source}$`);
}

export function blockedReason(event) {
  const input = event.tool_input ?? {};
  const globsSecrets = typeof input.glob === "string" && SECRET_NAMES.some((name) => globRegex(input.glob).test(name));
  if (["Read", "Grep"].includes(event.tool_name) && (SECRET_FILE.test(input.file_path ?? input.path ?? "") || globsSecrets)) {
    return "reading a secrets file";
  }
  if (typeof input.command === "string") {
    for (const [pattern, what] of PRINTING) if (pattern.test(input.command)) return what;
  }
  const texts = [
    event.prompt,
    input.command,
    input.content,
    input.new_string,
    input.new_source,
    ...(input.edits ?? []).map((edit) => edit.new_string)
  ].filter((text) => typeof text === "string");
  return texts.some((text) => SECRET_VALUE.some((pattern) => pattern.test(text))) ? "a secret key" : null;
}

export const RULE =
  "Never print, paste or commit secrets. Keep them in the env file or the environment's settings, and give the owner a command to run instead of asking for the value.";
