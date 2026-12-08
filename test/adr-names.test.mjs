import assert from "node:assert/strict";
import test from "node:test";
import { adrProblems } from "../src/adr-names.mjs";

const adr = (name, text) => ({ name, text });

test("a name made of four digits and the title's slug passes", () => {
  assert.deepEqual(adrProblems("docs/adr", [adr("0001-event-sourced-orders.md", "# Event-sourced orders\n\nWhy.")]), []);
});

test("a name that does not follow the title says which name to use", () => {
  assert.deepEqual(adrProblems("docs/adr", [adr("0002-postgres.md", "# Postgres for the write model\n")]), [
    'docs/adr/0002-postgres.md is titled "Postgres for the write model": name it 0002-postgres-for-the-write-model.md.'
  ]);
});

test("a title may be cut at a comma or semicolon in the name", () => {
  assert.deepEqual(adrProblems("docs/adr", [adr("0003-ban-code-comments.md", "# Ban code comments, keep directives\n")]), []);
});

test("numbers have four digits and a file without one is not an ADR", () => {
  assert.deepEqual(adrProblems("docs/adr", [adr("1-x.md", "# X\n"), adr("README.md", "# ADRs\n")]), [
    "docs/adr/1-x.md is not named NNNN-slug.md: four digits, a hyphen, then the title in lowercase words joined by hyphens."
  ]);
});

test("two ADRs with one number are refused, as two branches each took the next one", () => {
  assert.deepEqual(adrProblems("docs/adr", [adr("0004-a.md", "# A\n"), adr("0004-b.md", "# B\n")]), [
    "docs/adr/0004-a.md and docs/adr/0004-b.md share number 0004: give the newer one the next free number, 0005."
  ]);
});

test("the title comes first, as one heading with no number, date or ADR label", () => {
  assert.deepEqual(adrProblems("docs/adr", [adr("0005-x.md", "Some text\n")]), ['docs/adr/0005-x.md has no "# " title on its first line.']);
  assert.deepEqual(adrProblems("docs/adr", [adr("0006-adr-6-x.md", "# ADR 6: X\n")]), [
    'docs/adr/0006-adr-6-x.md starts its title with "ADR 6:": the title names the decision only, the number is in the file name.'
  ]);
});
