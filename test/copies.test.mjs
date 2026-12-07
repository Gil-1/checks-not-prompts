import assert from "node:assert/strict";
import test from "node:test";

import { newCopies, withText } from "../src/copies.mjs";

const at = (name, start, end) => ({ name, startLoc: { line: start }, endLoc: { line: end } });
const clone = (firstFile, secondFile, fragment = "total = price * count", kind = "exact", secondText = fragment) => ({
  firstFile: { ...firstFile, text: fragment },
  secondFile: { ...secondFile, text: secondText },
  fragment,
  kind
});
const report = (...duplicates) => ({ duplicates });
const none = report();

test("a new copy of other lines is refused with both places", () => {
  assert.deepEqual(newCopies(report(clone(at("a.py", 1, 20), at("b.py", 5, 24))), none), [
    "a.py:1-20 copies b.py:5-24"
  ]);
});

test("a copy already on the base is not refused", () => {
  const copy = clone(at("a.py", 1, 20), at("b.py", 5, 24));
  assert.deepEqual(newCopies(report(copy), report(copy)), []);
});

test("a copy already on the base is not refused once lines above it moved", () => {
  const base = clone(at("a.py", 1, 20), at("b.py", 5, 24));
  const moved = clone(at("b.py", 2, 21), at("a.py", 10, 29));
  assert.deepEqual(newCopies(report(moved), report(base)), []);
});

test("a renamed copy on the base does not excuse one whose names changed", () => {
  const base = clone(at("a.ts", 1, 3), at("b.ts", 1, 3), "  run(Bug);\n  run(Check);", "renamed");
  const changed = clone(at("a.ts", 1, 3), at("b.ts", 1, 3), "  run(Check);\n  run(ChevronLeft);", "renamed");
  assert.deepEqual(newCopies(report(changed), report(base)), ["a.ts:1-3 copies b.ts:1-3"]);
});

test("an exact copy whose text changed is new", () => {
  const base = clone(at("a.py", 1, 20), at("b.py", 1, 20), "total = price * count");
  const changed = clone(at("a.py", 1, 20), at("b.py", 1, 20), "total = price * amount");
  assert.deepEqual(newCopies(report(changed), report(base)), ["a.py:1-20 copies b.py:1-20"]);
});

test("the same code copied into one more place is new", () => {
  const base = clone(at("a.py", 1, 20), at("b.py", 1, 20));
  const again = clone(at("a.py", 1, 20), at("c.py", 1, 20));
  assert.deepEqual(newCopies(report(base, again), report(base)), ["a.py:1-20 copies c.py:1-20"]);
});

test("the same code copied once more between the same files is new", () => {
  const base = clone(at("a.py", 1, 20), at("b.py", 1, 20));
  const again = clone(at("a.py", 1, 20), at("b.py", 40, 59));
  assert.deepEqual(newCopies(report(base, again), report(base)), ["a.py:1-20 copies b.py:40-59"]);
});

test("a long list matching itself one line down is no copy", () => {
  assert.deepEqual(newCopies(report(clone(at("app.py", 186, 215), at("app.py", 187, 216))), none), []);
});

test("two separate places in one file are still a copy", () => {
  assert.deepEqual(newCopies(report(clone(at("app.py", 10, 30), at("app.py", 40, 60))), none), [
    "app.py:10-30 copies app.py:40-60"
  ]);
});

test("a renamed match made only of names, as in two icon maps, is no copy", () => {
  const names = clone(
    at("icons.ts", 10, 22),
    at("icons.ts", 40, 52),
    "  type: Shapes,\n  tag: Tag,\n  steamLink: PUBLIC_ICONS.steamLink,",
    "renamed"
  );
  assert.deepEqual(newCopies(report(names), none), []);
});

test("a renamed match holding any code besides names is still a copy", () => {
  const code = clone(at("a.ts", 1, 3), at("b.ts", 1, 3), "  type: shape(kind),\n  tag: Tag,", "renamed");
  assert.deepEqual(newCopies(report(code), none), ["a.ts:1-3 copies b.ts:1-3"]);
});

test("an exact match made only of names is still a copy", () => {
  const names = clone(at("a.ts", 1, 3), at("b.ts", 1, 3), "  type: Shapes,\n  tag: Tag,");
  assert.deepEqual(newCopies(report(names), none), ["a.ts:1-3 copies b.ts:1-3"]);
});

test("a renamed match of statements is still a copy, keywords included", () => {
  const statements = clone(at("a.py", 1, 3), at("b.py", 1, 3), "    yield records.item\n    pass\n    yield records.other", "renamed");
  assert.deepEqual(newCopies(report(statements), none), ["a.py:1-3 copies b.py:1-3"]);
});

test("a list matching itself on the base does not let a new copy of it through", () => {
  const itself = clone(at("app.py", 1, 20), at("app.py", 2, 21));
  const copied = clone(at("app.py", 1, 20), at("app.py", 40, 59));
  assert.deepEqual(newCopies(report(itself, copied), report(itself)), ["app.py:1-20 copies app.py:40-59"]);
});

test("a renamed copy on the base does not excuse one whose strings changed", () => {
  const base = clone(at("a.ts", 1, 3), at("b.ts", 1, 3), '  client.post("read-account");', "renamed");
  const changed = clone(at("a.ts", 1, 3), at("b.ts", 1, 3), '  client.post("delete-account");', "renamed");
  assert.deepEqual(newCopies(report(changed), report(base)), ["a.ts:1-3 copies b.ts:1-3"]);
});

test("an exact copy on the base does not excuse one whose string spacing changed", () => {
  const base = clone(at("a.py", 1, 3), at("b.py", 1, 3), 'say("a  b")');
  const changed = clone(at("a.py", 1, 3), at("b.py", 1, 3), 'say("a b")');
  assert.deepEqual(newCopies(report(changed), report(base)), ["a.py:1-3 copies b.py:1-3"]);
});

test("a renamed copy on the base does not excuse one whose keywords changed", () => {
  const base = clone(at("a.py", 1, 3), at("b.py", 1, 3), "if pending:\n    drain(pending)", "renamed");
  const changed = clone(at("a.py", 1, 3), at("b.py", 1, 3), "while pending:\n    drain(pending)", "renamed");
  assert.deepEqual(newCopies(report(changed), report(base)), ["a.py:1-3 copies b.py:1-3"]);
});

test("a copy on the base does not excuse one whose indentation changed", () => {
  const base = clone(at("a.py", 1, 3), at("b.py", 1, 3), "if ready:\n    send()\naudit()");
  const changed = clone(at("a.py", 1, 3), at("b.py", 1, 3), "if ready:\n    send()\n    audit()");
  assert.deepEqual(newCopies(report(changed), report(base)), ["a.py:1-3 copies b.py:1-3"]);
});

test("a renamed copy on the base does not excuse one whose numbers or patterns changed", () => {
  const base = clone(at("a.ts", 1, 3), at("b.ts", 1, 3), "return /cat/.test(value) && mask === 0xFF;", "renamed");
  const changed = clone(at("a.ts", 1, 3), at("b.ts", 1, 3), "return /dog/.test(value) && mask === 0xAA;", "renamed");
  assert.deepEqual(newCopies(report(changed), report(base)), ["a.ts:1-3 copies b.ts:1-3"]);
});

test("a renamed copy on the base does not excuse one whose second side changed", () => {
  const base = clone(at("a.ts", 1, 3), at("b.ts", 1, 3), "client.fetch(account);", "renamed", "api.fetch(user);");
  const changed = clone(at("a.ts", 1, 3), at("b.ts", 9, 11), "client.fetch(account);", "renamed", "api.erase(user);");
  assert.deepEqual(newCopies(report(changed), report(base)), ["a.ts:1-3 copies b.ts:9-11"]);
});

test("each side of a copy is read from its own lines", () => {
  const files = { "a.ts": "one\ntwo\nthree\nfour", "b.ts": "five\nsix" };
  const found = withText({ duplicates: [{ firstFile: at("a.ts", 2, 3), secondFile: at("b.ts", 1, 1) }] }, (name) => files[name]);
  assert.deepEqual(
    found.duplicates.map(({ firstFile, secondFile }) => [firstFile.text, secondFile.text]),
    [["two\nthree", "five"]]
  );
});

test("an import list with an alias and a last name without a comma is names only", () => {
  const list = 'export {\n  Fn,\n  type LucideIcon,\n  Map as MapGlyph,\n  vec3\n} from "three/tsl";';
  assert.deepEqual(newCopies(report(clone(at("a.ts", 1, 6), at("b.ts", 1, 6), list, "renamed")), none), []);
  const items = "  Fn,\n  Map as MapGlyph,\n  vec3";
  assert.deepEqual(newCopies(report(clone(at("a.ts", 2, 4), at("b.ts", 2, 4), items, "renamed")), none), []);
});

test("bare names on several lines are statements, not a list", () => {
  const statements = clone(at("a.py", 1, 3), at("b.py", 1, 3), "    pass\n    break", "renamed");
  assert.deepEqual(newCopies(report(statements), none), ["a.py:1-3 copies b.py:1-3"]);
});

test("a list that goes on into code is a copy", () => {
  const code = clone(at("a.ts", 1, 4), at("b.ts", 1, 4), '  Fn,\n  vec3\n} from "three/tsl";\nrun(Fn);', "renamed");
  assert.deepEqual(newCopies(report(code), none), ["a.ts:1-4 copies b.ts:1-4"]);
});
