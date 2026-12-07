import assert from "node:assert/strict";
import test from "node:test";
import { findIn } from "../src/find.mjs";

test("one value applies to the whole repo", () => {
  assert.equal(findIn("all")("web/a.ts"), "all");
  assert.equal(findIn(undefined)("web/a.ts"), "new");
});

test("folders take their own value, the deepest folder wins, the rest stays new", () => {
  const find = findIn({ web: "all", "web/legacy/": "new" });
  assert.equal(find("web/src/a.ts"), "all");
  assert.equal(find("web/legacy/b.ts"), "new");
  assert.equal(find("webapp/c.ts"), "new");
  assert.equal(find("api/d.py"), "new");
});

test("a default for the rest of the repo can be set with '.'", () => {
  assert.equal(findIn({ ".": "all", vendor: "new" })("src/a.py"), "all");
});

test("a flag for one run wins over the settings", () => {
  assert.equal(findIn({ web: "all" }, "new")("web/a.ts"), "new");
});

test("an unknown value is refused with where it is", () => {
  assert.throws(() => findIn({ web: "every" }), /"web" the value "every"/);
});
