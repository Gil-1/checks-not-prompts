import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { pythonStringComments } from "../src/comments.mjs";

const inFile = (source) => {
  const dir = mkdtempSync(join(tmpdir(), "cnp-py-"));
  writeFileSync(join(dir, "m.py"), source);
  return (settings) => pythonStringComments(["m.py"], dir, settings)["m.py"];
};

const module = `"""Module note."""
import os


def route():
    """Shown in the API docs."""


def helper():
    """Two
    lines."""
    return 1
`;

test("docstrings are comments once turned on, except the ones a program reads", () => {
  const read = inFile(module);
  assert.deepEqual(read({}), []);
  assert.deepEqual(read({ docstrings: true }), [1, 6, 10]);
  assert.deepEqual(read({ docstrings: { readBy: ["Shown in the API docs."] } }), [1, 10]);
});

test("a module that reads its own __doc__ keeps its docstring", () => {
  assert.deepEqual(inFile('"""Usage: run me."""\nHELP = __doc__\n')({ docstrings: true }), []);
});

test("SQL comments inside strings are found once turned on, a flag or a signature line is not", () => {
  const read = inFile('QUERY = """\n    SELECT 1\n    -- why\n    FROM t WHERE a = 1 -- also why\n"""\nSIGNATURE = f"-- \\n{QUERY}"\nFLAG = "--verbose"\n');
  assert.deepEqual(read({}), []);
  assert.deepEqual(read({ sqlComments: true }), [3, 4]);
  assert.deepEqual(read({ sqlComments: { skip: ["^m\\.py$"] } }), []);
});

test("the Python that reads the code can be named, for code newer than the system Python", () => {
  const dir = mkdtempSync(join(tmpdir(), "cnp-py-"));
  writeFileSync(join(dir, "m.py"), '"""Note."""\n');
  assert.deepEqual(pythonStringComments(["m.py"], dir, { docstrings: true, python: ["env", "python3"] })["m.py"], [1]);
  assert.throws(() => pythonStringComments(["m.py"], dir, { docstrings: true, python: ["no-such-python"] }));
});
