import assert from "node:assert/strict";
import test from "node:test";

import { blockedReason } from "../src/secrets-hook.mjs";

const bash = (command) => ({ tool_name: "Bash", tool_input: { command } });

test("reading a secrets file is blocked, its example is not", () => {
  assert.equal(blockedReason({ tool_name: "Read", tool_input: { file_path: "/repo/.env.local" } }), "reading a secrets file");
  assert.equal(blockedReason({ tool_name: "Read", tool_input: { file_path: "/repo/.env.example" } }), null);
  assert.equal(blockedReason({ tool_name: "Grep", tool_input: { glob: "**/.env*" } }), "reading a secrets file");
});

test("commands that print secrets are blocked", () => {
  assert.equal(blockedReason(bash("cat deploy/.env")), "a command that prints a secrets file");
  assert.equal(blockedReason(bash("printenv")), "a command that prints secret variables");
  assert.equal(blockedReason(bash("ls && env")), "a command that prints every variable");
  assert.equal(blockedReason(bash('echo "$OPENAI_API_KEY"')), "a command that prints a secret variable");
  assert.equal(blockedReason(bash("env FOO=1 node x.mjs")), null);
});

test("a key pasted into a prompt or written to a file is blocked", () => {
  assert.equal(blockedReason({ prompt: `use sk_live_${"a".repeat(24)}` }), "a secret key");
  assert.equal(blockedReason({ tool_name: "Write", tool_input: { content: `key = "AKIA${"A".repeat(16)}"` } }), "a secret key");
  assert.equal(blockedReason({ tool_name: "Edit", tool_input: { new_string: "-----BEGIN RSA PRIVATE KEY-----" } }), "a secret key");
  assert.equal(blockedReason({ prompt: "how do I rotate the key?" }), null);
});
