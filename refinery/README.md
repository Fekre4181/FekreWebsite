# Refinery

The copilot for RevOps and GTM ops. You set goals for your CRM in chat. Small swarms find what is wrong and propose fixes. People approve every change, and can undo what can be undone.

## Run it

```
pnpm install
pnpm dev
```

Needs Node 22 and pnpm. Open http://127.0.0.1:3000 and pick a person. `pnpm dev` starts its own Postgres, a worker and a simulated CRM with a demo company in it. `pnpm dev --reset` starts over.

| Person | Role | Can |
|---|---|---|
| Avery | Owner | Everything |
| Sam | Approver | Approve, reject, apply, undo |
| Jo | Operator | Create goals, start checks |
| Lee | Viewer | Look and ask |

Without a model the chat answers fixed requests from your data. For the full copilot, copy `.env.example` to `.env`, set the model and its prices, and sign in:

```
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

## What is real and what is not

- **Works:** find, propose, approve, apply, verify, undo, goals, roles, stopping agents. The approval rule lives in the database, so code or an agent can't skip it.
- **Simulated:** the CRM, and the eight weeks of history behind the charts.
- **Started:** finding causes. `packages/core/src/architecture/` ranks design faults, such as two tools overwriting one field, by how many problems each may explain. It is tested and not yet on a screen.
- **Not built:** HubSpot and Salesforce, invites, policies, alerts.
- **Not tried:** a live model call, a hosted Supabase project, Google or email sign-in.

## Build the rest

`BUILD.md` is the plan: what is built, what is left, and one small task per row for a swarm of agents. Start at section 13.1.

## Check it

`pnpm check` for types and tests, `pnpm test:e2e` for the main path in a browser, `tools/db-test.sh` for the database rules.
