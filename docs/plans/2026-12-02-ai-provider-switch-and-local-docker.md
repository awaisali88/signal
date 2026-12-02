# AI provider switch + local Docker deployment

Date: 2026-12-02 · Branch: `feat/ai-provider-switch`

## Goal

1. Let Signal run on **Anthropic, OpenAI or OpenRouter**, chosen with one env var.
2. Run the whole thing on the local Docker host: the Next.js app in Docker Compose,
   backed by a **dedicated local Supabase stack** (not shared with any other project).

## Findings

- All LLM calls go through the Vercel AI SDK v6 (`ai@6.0.x`). Model ids live in
  `src/lib/ai/models.ts` (`MODELS.CHAT`, `EMAIL`, `STRUCTURED`, `BROWSER`, `LIGHT`, `AGENT`),
  but ~20 files call `anthropic(MODELS.X)` from `@ai-sdk/anthropic` directly.
- Anthropic-only extras (`providerOptions.anthropic.cacheControl`, `effort`) are namespaced, so
  other providers ignore them. No call site needs to change shape — only the model factory.
- Stagehand (browser automation) is configured in two places with `anthropic/<model>` and
  `ANTHROPIC_API_KEY`. Stagehand v3 accepts any AI SDK model through `AISdkClient`.
- `ANTHROPIC_API_KEY` is hard-checked in `hiring-scraper.ts`, `signals/runner.ts` and listed as
  required in `integrations.ts`.
- OpenAI in AI SDK 6 defaults to `strictJsonSchema: true`, which rejects schemas with optional
  fields. Signal's schemas use `.optional()` widely, so strict mode must default to off.
- Packages: `@ai-sdk/openai@3` (AI SDK 6 line) and `@openrouter/ai-sdk-provider@2.9.1`
  (the provider's documented release for AI SDK 6).

## Design

### Env

```
AI_PROVIDER=openrouter            # anthropic | openai | openrouter (default: anthropic)
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
OPENAI_BASE_URL=                  # optional, any OpenAI-compatible endpoint
OPENROUTER_API_KEY=
# Optional per-role overrides; otherwise the provider's defaults apply.
AI_MODEL_CHAT= AI_MODEL_AGENT= AI_MODEL_EMAIL= AI_MODEL_STRUCTURED= AI_MODEL_BROWSER= AI_MODEL_LIGHT=
```

### Code

- `src/lib/ai/provider.ts` (new): `getAIProvider()`, `modelId(role)`, `getModel(role | id)`,
  `getAIKey()`, `missingAIKeyEnv()`, `stagehandModelConfig(role)`.
  - OpenAI and OpenRouter use the Chat Completions API; OpenAI models are wrapped with
    `defaultSettingsMiddleware` to set `strictJsonSchema: false`.
- `MODELS` keeps its keys; values resolve per provider and per-role env override.
- Replace every `anthropic(X)` with `getModel(X)`; replace the three hard `ANTHROPIC_API_KEY`
  checks with the provider-aware check; Stagehand gets `llmClient: new AISdkClient(...)` for
  non-Anthropic providers.
- Cost estimates stay Claude-priced (labelled as estimates); usage metadata records the real model id.

### Docker / Supabase

- `supabase/config.toml`: move Signal's local stack to the 554xx port range so it runs beside
  the existing `api-local` stack (5432x). Clerk third-party auth enabled from `CLERK_FRONTEND_API_DOMAIN`.
- `docker-compose.yaml`: app joins the Supabase CLI network (`supabase_network_signal`) so the
  server reaches Kong by container name, while the browser uses `http://localhost:55421`.
  Adds `SUPABASE_URL` server override, the AI env vars, and a `cron` sidecar that calls
  `/api/jobs/tick` every minute with `CRON_SECRET` (replaces Vercel Cron).
- Build args carry the `NEXT_PUBLIC_*` values (Supabase + Clerk publishable key).

## Steps

1. Provider module + packages, swap call sites, key checks, Stagehand. Typecheck + unit tests.
2. Local Supabase: config ports, `supabase start`, migrations applied.
3. `.env` for Docker; user fills Clerk + AI keys (secrets are never typed by the agent).
4. `docker compose up -d --build`; health check; sign-in page loads; chat call against the
   selected provider once keys are in.
