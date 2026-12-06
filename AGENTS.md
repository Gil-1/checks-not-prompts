# AGENTS.md

This repo holds checks that keep AI coding agents to a repo's rules. It follows its own rules.

- Run `npm test` and `npm run self-check` before pushing.
- A new check gets a test that proves it catches the bad case, and a failure message that says how to fix the code.
- A change to a check may make it stricter or reword it, never let more through.
- No code comments: say the why with a clearer name or a test.
- Checks stay generic: no rule, path or message that belongs to one project.
