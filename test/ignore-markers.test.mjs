import assert from "node:assert/strict";
import test from "node:test";

import { newMarkers } from "../src/ignore-markers.mjs";

const diff = (path, ...lines) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, "@@ -10,0 +11,9 @@", ...lines].join("\n");

test("an added marker is named with its line", () => {
  assert.deepEqual(newMarkers(diff("src/x.py", "+def f():", "+    return 1  # noqa: E501")), ['src/x.py:12: adds "# noqa"']);
});

test("a removed marker is not refused", () => {
  assert.deepEqual(newMarkers(diff("src/a.ts", "-// eslint-disable-next-line x")), []);
});

test("silenced lint, types and tests are each refused", () => {
  const found = newMarkers(
    diff("src/a.ts", "+// eslint-disable-next-line x", "+// @ts-expect-error", '+test.skip("x", () => {});', '+it.only("y", () => {});', "+/* istanbul ignore next */")
  );
  assert.equal(found.length, 5);
});

test("a marker inside a string is only text", () => {
  assert.deepEqual(newMarkers(diff("src/a.ts", '+const text = "// eslint-disable";')), []);
});

test("a directive on the next line of an open block comment is refused", () => {
  assert.deepEqual(newMarkers(diff("src/a.ts", "+/*", "+ eslint-disable", "+*/")), ['src/a.ts:12: adds "eslint-disable"']);
});

test("CI settings that let a failure through are refused", () => {
  assert.deepEqual(newMarkers(diff(".github/workflows/ci.yml", "+    continue-on-error: true", "+      run: pnpm lint || true")), [
    '.github/workflows/ci.yml:11: adds "continue-on-error: true"',
    '.github/workflows/ci.yml:12: adds "|| true"'
  ]);
});

test("'|| true' in a script is code, not a setting", () => {
  assert.deepEqual(newMarkers(diff("src/a.js", "+const ok = seen || true")), []);
});

test("skipped paths and docs are left out", () => {
  assert.deepEqual(newMarkers(diff("vendor/x.py", "+x = 1  # noqa"), (path) => path.startsWith("vendor/")), []);
  assert.deepEqual(newMarkers(diff("README.md", "+Use `# noqa` sparingly")), []);
});

test("a marker kept on an edited line is not new", () => {
  assert.deepEqual(newMarkers(diff("src/x.py", "-    except Exception:  # noqa: BLE001 - why", "+    except Exception:  # noqa: BLE001")), []);
});

test("a second marker beside a kept one is new", () => {
  assert.deepEqual(newMarkers(diff("src/x.py", "-a = 1  # noqa: E501", "+a = 1  # noqa: E501", "+b = 2  # noqa: E501")), ['src/x.py:12: adds "# noqa"']);
});

test("a marker moved to another file is new there", () => {
  const moved = [diff("src/a.py", "-x = 1  # noqa"), diff("src/b.py", "+x = 1  # noqa")].join("\n");
  assert.deepEqual(newMarkers(moved), ['src/b.py:11: adds "# noqa"']);
});

test("a function named like a focused test, or a test helper passed by name, is not a marker", () => {
  assert.deepEqual(newMarkers(diff("a.ts", "+if (!observer) fit();", "+RuleTester.itOnly = it.only;")), []);
});

test("focused and skipped tests are refused when called", () => {
  assert.equal(newMarkers(diff("a.test.ts", '+fit("runs alone", () => {});', '+it.only("runs alone", () => {});', '+test.skip.each([1])("x", () => {});')).length, 3);
});
