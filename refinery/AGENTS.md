# Refinery

Agent-first copilot for RevOps: goals, small swarms, human approval. `BUILD.md` is the specification and the task list.

- **Worker:** run `node tools/tasks.mjs claim`, then `node tools/tasks.mjs card <ID>`. Do that task only. Read BUILD.md sections 2 and 13.3 first.
- **Lead:** read all of BUILD.md. Your rules are in section 13.4.

Commands

- `pnpm dev`: the whole app with a simulated CRM on http://127.0.0.1:3000. `--reset` starts over
- `pnpm check <paths>`: types, import direction and tests for those paths
- `pnpm test:e2e`: the main path in a real browser
- `tools/db-test.sh`: migrations and database tests on a throwaway Postgres. Add `--supabase` to use Supabase's image
- `node --test tools/tasks.test.mjs`: tests for the task tool

Never: write to a CRM outside the applier, treat chat text as approval, use a role that bypasses RLS, call a live CRM, put a model name in code, or commit a secret.
