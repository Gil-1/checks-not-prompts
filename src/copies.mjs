import { readFileSync } from "node:fs";

const line = (file) => [file.startLoc.line, file.endLoc.line];

const overlapsItself = ({ firstFile, secondFile }) => {
  if (firstFile.name !== secondFile.name) return false;
  const [firstStart, firstEnd] = line(firstFile);
  const [secondStart, secondEnd] = line(secondFile);
  return firstStart <= secondEnd && secondStart <= firstEnd;
};

const NAME = String.raw`[A-Za-z_$][\w$]*`;
const VALUE = String.raw`${NAME}(\.${NAME})*`;
const ITEM = String.raw`(type\s+)?${VALUE}(\s+as\s+${NAME})?`;
const NAME_ENTRY = new RegExp(String.raw`^\s*(${NAME}\s*:\s*${VALUE}\s*,?|${ITEM}\s*,)\s*$`);
const LAST_ITEM = new RegExp(String.raw`^\s*${ITEM}\s*$`);
const LIST_OPEN = /^\s*((import|export)(\s+type)?\s*)?\{\s*$/;
const LIST_CLOSE = /^\s*\}(\s*from\s*("[^"]*"|'[^']*'))?\s*;?\s*$/;

const names = (text) => {
  const entries = text.split("\n").filter((entry) => entry.trim());
  const listed = (entry, index) =>
    NAME_ENTRY.test(entry) ||
    (index === 0 && LIST_OPEN.test(entry)) ||
    (index === entries.length - 1 && (LIST_CLOSE.test(entry) || LAST_ITEM.test(entry))) ||
    (index === entries.length - 2 && LAST_ITEM.test(entry) && LIST_CLOSE.test(entries[index + 1]));
  return entries.every(listed);
};

const onlyNames = ({ kind, firstFile, secondFile }) => kind === "renamed" && names(firstFile.text) && names(secondFile.text);

const side = ({ name, text }) => [name, text];

const key = (clone) => JSON.stringify([clone.kind, ...[side(clone.firstFile), side(clone.secondFile)].sort()]);

export function withText(report, read) {
  const lines = (file) => read(file.name).split("\n").slice(file.startLoc.line - 1, file.endLoc.line).join("\n");
  const texted = (file) => ({ ...file, text: lines(file) });
  return {
    ...report,
    duplicates: report.duplicates.map((clone) => ({ ...clone, firstFile: texted(clone.firstFile), secondFile: texted(clone.secondFile) }))
  };
}

export function newCopies(report, baseReport) {
  return newClones(report, baseReport).map(describe);
}

export const describe = ({ firstFile, secondFile }) =>
  `${firstFile.name}:${firstFile.startLoc.line}-${firstFile.endLoc.line} copies ${secondFile.name}:${secondFile.startLoc.line}-${secondFile.endLoc.line}`;

export function newClones(report, baseReport) {
  const onBase = new Map();
  for (const clone of baseReport.duplicates.filter((clone) => !overlapsItself(clone))) onBase.set(key(clone), (onBase.get(key(clone)) ?? 0) + 1);
  return report.duplicates
    .filter((clone) => {
      if (overlapsItself(clone) || onlyNames(clone)) return false;
      const left = onBase.get(key(clone)) ?? 0;
      onBase.set(key(clone), left - 1);
      return left <= 0;
    });
}

export const readReport = (path) => JSON.parse(readFileSync(path, "utf8"));

export const ALL_RULE = [
  "This code is copied in more than one place. Make it one shared function, component, list or module that every place uses.",
  "Names count as equal where the settings say so, so a copy with renamed variables is still a copy.",
  "Never pad, reorder, rename or reformat code, or add an ignore marker, to get past this check."
].join("\n");

export const RULE = [
  "This change copies code that is already somewhere else. Make it one shared function, component, list or module that every place uses.",
  "Names count as equal where the settings say so, so a copy with renamed variables is still a copy.",
  "Never pad, reorder, rename or reformat code, or add an ignore marker, to get past this check."
].join("\n");
