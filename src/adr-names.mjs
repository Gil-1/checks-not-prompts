const NAME = /^(\d{4})-[a-z0-9]+(-[a-z0-9]+)*\.md$/;
const NUMBERED = /^\d+[-_]/;
const LABEL = /^((ADR|Decision)[\s-]*\d*\s*[:.-]?\s*|\d+[.:)-]\s*|\d{4}-\d{2}-\d{2}\s*[:-]?\s*)/i;

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

const namesFor = (number, title) => {
  const clauses = title.split(/[,;]/);
  return clauses.map((_, end) => `${number}-${slug(clauses.slice(0, end + 1).join(" "))}.md`).reverse();
};

function titleProblem(where, name, text) {
  const title = text.split("\n").find((line) => line.trim())?.match(/^# (.+)$/)?.[1].trim();
  if (!title) return `${where} has no "# " title on its first line.`;
  const label = title.match(LABEL)?.[0];
  if (label) return `${where} starts its title with "${label.trim()}": the title names the decision only, the number is in the file name.`;
  const names = namesFor(name.slice(0, 4), title);
  if (names.includes(name)) return null;
  const shorter = names.length > 1 ? `, or its title cut at a comma or semicolon (${names.at(-1)})` : "";
  return `${where} is titled "${title}": name it ${names[0]}${shorter}.`;
}

export function adrProblems(folder, adrs) {
  const problems = [];
  const byNumber = new Map();
  for (const { name, text } of [...adrs].sort((a, b) => a.name.localeCompare(b.name))) {
    const where = `${folder}/${name}`;
    if (!NUMBERED.test(name)) continue;
    const number = name.match(NAME)?.[1];
    if (!number) {
      problems.push(`${where} is not named NNNN-slug.md: four digits, a hyphen, then the title in lowercase words joined by hyphens.`);
      continue;
    }
    const problem = titleProblem(where, name, text);
    if (problem) problems.push(problem);
    byNumber.set(number, [...(byNumber.get(number) ?? []), where]);
  }
  const highest = Math.max(0, ...[...byNumber.keys()].map(Number));
  let next = highest;
  for (const [number, places] of byNumber) {
    if (places.length < 2) continue;
    next += 1;
    problems.push(`${places.join(" and ")} share number ${number}: give the newer one the next free number, ${String(next).padStart(4, "0")}.`);
  }
  return problems;
}

export const RULE = [
  "ADRs follow one format: docs/adr/NNNN-slug.md, numbered one after the highest, named after a \"# \" title that states the decision.",
  "Rename the file or fix the title so the two agree. Never drop a check, or renumber an ADR the main branch already has to fit a new one."
].join("\n");
