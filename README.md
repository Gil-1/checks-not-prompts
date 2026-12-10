# checks-not-prompts

An AI coding agent follows a rule when a check fails if the rule is broken. A rule written only in `AGENTS.md` or a prompt is a wish: under pressure to get green, the agent skips it, or silences the check that holds it.

This repo collects strict, deterministic checks that hold the rules agents break most, and the ones that stop an agent from getting around the others.

## The approach

1. **A rule never stays as text.** Each rule gets a check. `AGENTS.md` names the check, it doesn't replace it.
2. **No way around a check.** A change can't add an ignore marker, skip a test or let CI pass on failure.
3. **Checks only get stricter.** Allow-lists and counts only go down.
4. **Each check proves it catches the bad case,** with a test.
5. **Each failure says how to fix the code,** not only what is wrong, so the agent fixes the cause.

## Checks

| Check | Fails when |
| --- | --- |
| `comments` | A tracked file has a code comment. Lint, type and format directives, shebangs and action version tags are kept. Covers JS/TS, Python, YAML, shell, SQL, CSS, Docker files. |
| `ignore-markers [base] [--all]` | The change adds an ignore marker since `base` (default `origin/main`): `eslint-disable`, `@ts-expect-error`, `noqa`, `type: ignore`, skipped or focused tests, `continue-on-error: true`, `\|\| true` in CI, and more. With `--all`, every marker in the repo. |
| `copies [scan...] [--base=<commit>] [--all]` | The change adds code that copies code elsewhere, found with [jscpd](https://github.com/kucherenko/jscpd). Copies already on the base pass, so it can start on a repo that has some. A copy whose names changed still counts where a scan passes `--ignore-identifiers`. A long list matching itself one line down, and a match made only of names (two icon maps), are not copies. With `--all`, every copy in the repo. |
| `adr-names` | An ADR breaks [Matt Pocock's ADR format](https://github.com/mattpocock/skills/blob/main/skills/engineering/domain-modeling/ADR-FORMAT.md): its file is not `NNNN-slug.md`, its first line is not a `# ` title naming the decision (no number, date or "ADR" label), the slug does not follow the title (cutting it at a comma or semicolon is fine), or two ADRs share a number, as when two branches each took the next one. Turned on by `adrs`. |
| `frozen [--base=<commit>]` | A file under `frozen` that the base already has is edited, deleted or renamed, such as an applied migration. New files pass. Turned on by `frozen`. |
| `setup` | The repo is below the minimum setup: a command named in `setup.ci` runs in no workflow under `.github/workflows`, Python code has no Ruff config, Ruff does not select `E, F, I, UP, B, BLE, C4, ARG, RUF100` or ignores one of them (`E501` aside, the formatter's job), a `tsconfig*.json` runs without `strict` or turns one of its flags off (`extends` followed), or a Biome config turns the linter, its recommended rules or any rule off. The minimum lives in this package, so a repo can't lower it. Not read yet: ESLint (its config is code), Ruff `per-file-ignores` and `extend`, Biome `extends`. A tsconfig extending an npm package needs the repo's dependencies installed first. Turned on by `setup`. |
| `generated` | A generated file differs from what its command writes, such as API types built from an OpenAPI schema: each command under `generated` runs, then any change to its `paths` fails. Run it in the CI job that has the tools the command needs. |
| `init` | Not a check: writes `checks-not-prompts.json`, a workflow calling the reusable one and, for Python without one, a `ruff.toml` at the minimum. It never overwrites a file. Then run `setup` and fix what it lists. |
| `secrets-hook` | A Claude Code hook: blocks reading `.env` files, commands that print secrets, and keys pasted into prompts or files. |
| reusable workflow | Runs the checks above on each pull request, plus a gitleaks scan of its commits and, with `actionlint: true`, [actionlint](https://github.com/rhysd/actionlint) on the workflows. Each check is an input, off unless turned on, except `comments`, `ignore-markers` and `secrets`. |

## Use it

Node 22 or later. No install: run it from GitHub, pinned to a tag.

```sh
npx -y github:edge-solutions-hq/checks-not-prompts#v0 comments
npx -y github:edge-solutions-hq/checks-not-prompts#v0 ignore-markers origin/main
npx -y github:edge-solutions-hq/checks-not-prompts#v0 copies
```

In CI:

```yaml
jobs:
  checks-not-prompts:
    uses: edge-solutions-hq/checks-not-prompts/.github/workflows/checks.yml@v0
```

Before each push, with [lefthook](https://lefthook.dev):

```yaml
remotes:
  - git_url: https://github.com/edge-solutions-hq/checks-not-prompts
    ref: v0
```

For Claude Code, in `.claude/settings.json`:

```json
{
  "hooks": {
    "UserPromptSubmit": [{ "hooks": [{ "type": "command", "command": "npx -y github:edge-solutions-hq/checks-not-prompts#v0 secrets-hook" }] }],
    "PreToolUse": [{ "matcher": "Bash|Read|Grep|Write|Edit|MultiEdit", "hooks": [{ "type": "command", "command": "npx -y github:edge-solutions-hq/checks-not-prompts#v0 secrets-hook" }] }]
  }
}
```

## Settings

`checks-not-prompts.json` at the repo root:

```json
{
  "skip": ["^src/generated/"],
  "base": "origin/main",
  "find": { "web/src": "all" },
  "directiveProse": { "src/client.py": 1 },
  "docstrings": true,
  "sqlComments": { "skip": ["^db/migrations/"] },
  "adrs": ["docs/adr"],
  "frozen": ["db/migrations/"],
  "setup": { "ci": ["uv run pytest", "uv run ruff check", "npx tsc --noEmit"] },
  "generated": [{ "run": "scripts/gen-api-types.sh", "paths": ["web/api.d.ts"] }],
  "copies": {
    "web": { "paths": ["web/src"], "options": ["--ignore-identifiers", "--ignore", "**/*.json"] },
    "python": { "paths": ["src"], "options": ["--format", "python", "--ignore-identifiers"] }
  }
}
```

- `find`: what fails, for the whole repo or per folder. `new` (the default) fails only on what a change adds since `base`, so a check can start on a repo that already has problems. `all` fails on every copy and ignore marker already there. Give one value (`"find": "all"`) or folders (`"find": {"web/src": "all", "web/legacy": "new"}`): the deepest folder that holds a file wins, `"."` sets the rest of the repo, and anything not named stays `new`. A copy counts as `all` when either of its two places is. `--all` and `--new` override it for one run, to list everything left to clean.
- `docstrings`: `true` counts Python docstrings as comments, except a module's own when it reads `__doc__`. `{"readByMachineIn": ["openapi.json"]}` also keeps a docstring whose text is a `description` in one of those JSON files, such as the API docs FastAPI builds from route docstrings. Off by default.
- `sqlComments`: `true` counts `-- ` comments inside Python strings, the SQL a query sends. `{"skip": ["^db/migrations/"]}` leaves paths out. Off by default.
- `python`: the command that reads Python code, as a list, when the code needs a newer Python than the system one: `["uv", "run", "--no-sync", "python"]`. Default `["python3"]`.
- `adrs`: the folders that hold ADRs. Without it, `adr-names` is off.
- `frozen`: folders (ending in `/`) or files that never change once on the base. Without it, `frozen` is off.
- `setup`: `ci` lists the commands at least one workflow step must run (a step's `run` contains the text): the lint, type check and test commands. Without it, `setup` is off.
- `generated`: each `run` is a shell command, and `paths` the files it writes. Without it, `generated` is off.
- `skip`: regular expressions for paths no check reads, such as generated code.
- `copies`: named scans, each with the `paths` to read and the jscpd `options` for them. With no scan named, `copies` runs them all.
- `directiveProse`: files allowed some text after a directive (`# noqa: BLE001 - why`). The count must match, so it only goes down as the code changes.

## Your own rules

Most rules that matter are about your own code: which module may do what, how a value is spelled. Write them as checks the same way: a lint rule or a test, a test that proves it catches the bad case, and a message that says how to fix the code.
