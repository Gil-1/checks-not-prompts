import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { classify, commentLines, directiveProseOff, pythonComments } from "../src/comments.mjs";

test("a script comment is found, a lint directive is not", () => {
  const source = ["// why this", "const a = 1;", "// eslint-disable-next-line no-console", "/* block */", "const b = 2; // tail"].join("\n");
  assert.deepEqual(commentLines("a.ts", source), { plain: [1, 4, 5], prose: [] });
});

test("text after a directive counts apart, to be held by its allowance", () => {
  assert.deepEqual(commentLines("a.mjs", "// eslint-disable-next-line no-console -- logs\nconsole.log(1);"), { plain: [], prose: [1] });
});

test("JSX text that looks like a comment is not one", () => {
  assert.deepEqual(commentLines("a.tsx", "export const A = () => <p>// not a comment</p>;"), { plain: [], prose: [] });
});

test("YAML, shell and SQL comments are found, shebangs and action version tags are not", () => {
  assert.deepEqual(commentLines("w.yml", "on: push\n# why\nx: \"# not\"\nuses: a/b@0123 # v4\n"), { plain: [2], prose: [] });
  assert.deepEqual(commentLines("r.sh", "#!/bin/sh\necho '# not' # why\n"), { plain: [2], prose: [] });
  assert.deepEqual(commentLines("m.sql", "SELECT 1; -- why\n"), { plain: [1], prose: [] });
});

test("an example file may show settings as comments", () => {
  assert.deepEqual(commentLines(".env.example", "# API_KEY=\n# set this first\n"), { plain: [2], prose: [] });
});

test("Python comments come from its tokenizer, so strings stay strings", () => {
  const dir = mkdtempSync(join(tmpdir(), "cnp-"));
  writeFileSync(join(dir, "m.py"), '#!/usr/bin/env python3\nx = "# not"  # why\ny = 1  # noqa: E501\nz = 2  # noqa: E501 - long\n');
  const { "m.py": found } = pythonComments(["m.py"], dir);
  assert.deepEqual(classify("m.py", found), { plain: [2], prose: [4] });
});

test("a directive allowance must match its count, so it only goes down", () => {
  assert.deepEqual(directiveProseOff(["a.ts", "b.ts"], { "a.ts": 2 }, { "a.ts": 1, "b.ts": 1 }), [
    "a.ts: 2 directives with text after them, checks-not-prompts.json allows 1",
    "b.ts: 0 directives with text after them, checks-not-prompts.json allows 1"
  ]);
});
