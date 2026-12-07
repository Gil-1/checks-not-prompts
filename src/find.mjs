const MODES = ["new", "all"];

export function findIn(find, flag) {
  if (flag) return () => flag;
  const folders = typeof find === "string" ? { ".": find } : { ".": "new", ...find };
  for (const [folder, mode] of Object.entries(folders)) {
    if (!MODES.includes(mode)) throw new Error(`"find" in checks-not-prompts.json gives "${folder}" the value "${mode}": use "new" or "all".`);
  }
  const ordered = Object.keys(folders)
    .map((folder) => folder.replace(/^\.\/?|\/+$/g, ""))
    .map((folder, index) => [folder, Object.values(folders)[index]])
    .sort(([a], [b]) => b.length - a.length);
  return (path) => ordered.find(([folder]) => folder === "" || path === folder || path.startsWith(`${folder}/`))[1];
}
