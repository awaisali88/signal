# Running Signal on a local Docker host

This runs Signal entirely on one machine: a dedicated local Supabase stack
(started by the Supabase CLI) and the Next.js app plus a cron sidecar (Docker Compose).

| What                | Where                                                     |
| ------------------- | --------------------------------------------------------- |
| Signal app          | http://localhost:3100                                     |
| Supabase API (Kong) | http://localhost:55421                                    |
| Supabase Studio     | http://localhost:55423                                    |
| Postgres            | `postgresql://postgres:postgres@localhost:55422/postgres` |
| Mail catcher        | http://localhost:55424                                    |

The Supabase ports are 554xx (not the CLI default 543xx) so this stack can run
next to other Supabase CLI projects on the same host.

## 1. Choose the AI provider

In `.env`:

```dotenv
AI_PROVIDER=openrouter        # anthropic | openai | openrouter
OPENROUTER_API_KEY=sk-or-...
```

Only the active provider's key is needed. Per-task models can be overridden with
`AI_MODEL_CHAT`, `AI_MODEL_AGENT`, `AI_MODEL_EMAIL`, `AI_MODEL_STRUCTURED`,
`AI_MODEL_BROWSER`, `AI_MODEL_LIGHT` and `AI_MODEL_JUDGE` (the contact
employer check; keep it on a strong model); defaults are in
[`src/lib/ai/provider.ts`](../src/lib/ai/provider.ts). `OPENAI_BASE_URL` points the
OpenAI provider at any OpenAI-compatible endpoint (Azure, LiteLLM, vLLM, Ollama).

Switching provider needs only a restart (`docker compose up -d`), not a rebuild.

## 2. Clerk

Create an application at https://dashboard.clerk.com, then in `.env` set
`NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` and
`CLERK_FRONTEND_API_DOMAIN` (the host of the Frontend API URL, e.g.
`your-app.clerk.accounts.dev`). In Clerk, enable the Supabase integration
(Configure → Integrations → Supabase) so session tokens carry `role: authenticated`.

Set `[auth.third_party.clerk] enabled = true` in `supabase/config.toml` so local
Supabase accepts Clerk tokens, then restart Supabase. `supabase start` does not
reload a stack that is already running, so stop it first:
`npx -y supabase@2.122.1 stop`, then `bash scripts/docker-local.sh`.

## 3. Start

```bash
bash scripts/docker-local.sh        # Supabase stack + app (+ rebuild)
bash scripts/docker-local.sh stop   # stop both; data stays in Docker volumes
```

The script refuses to start while the Clerk keys or the active provider's key are missing.

## Notes

- `NEXT_PUBLIC_*` values are compiled into the image, so changing the Supabase URL,
  Clerk publishable key or app URL needs a rebuild (`docker compose up -d --build`).
- The server reaches Supabase through `SUPABASE_INTERNAL_URL`
  (`http://host.docker.internal:55421`), while the browser uses `NEXT_PUBLIC_SUPABASE_URL`.
  For a hosted Supabase project, leave `SUPABASE_INTERNAL_URL` empty.
- The `cron` service replaces Vercel Cron and calls `/api/jobs/tick` every minute with
  `CRON_SECRET`.
- Supabase CLI is pinned to 2.122.1; CLI 3.x rejects this repo's `config.toml`.
- Cost estimates in the cost centre are still priced as Claude models.
