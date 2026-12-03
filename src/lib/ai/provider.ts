/**
 * LLM provider switch.
 *
 * Signal can run on Anthropic (direct), OpenAI (direct, or any OpenAI-compatible
 * endpoint via OPENAI_BASE_URL) or OpenRouter. Pick one with AI_PROVIDER; every
 * model call in the app goes through getModel(), so nothing else changes.
 *
 *   AI_PROVIDER=anthropic | openai | openrouter     (default: anthropic)
 *
 * Each task role has a default model per provider (see DEFAULT_MODELS) and can be
 * overridden with AI_MODEL_<ROLE>, e.g. AI_MODEL_LIGHT=openai/gpt-5.4-mini.
 *
 * Anthropic-only call options (providerOptions.anthropic.cacheControl, effort)
 * are namespaced, so the other providers simply ignore them.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import {
  defaultSettingsMiddleware,
  wrapLanguageModel,
  type LanguageModel,
} from "ai";

export type AIProvider = "anthropic" | "openai" | "openrouter";

export const AI_PROVIDERS: readonly AIProvider[] = [
  "anthropic",
  "openai",
  "openrouter",
] as const;

/** Task roles. Keys of MODELS in ./models.ts. */
export type ModelRole =
  | "AGENT"
  | "CHAT"
  | "EMAIL"
  | "BROWSER"
  | "STRUCTURED"
  | "LIGHT"
  | "JUDGE";

export const MODEL_ROLES: readonly ModelRole[] = [
  "AGENT",
  "CHAT",
  "EMAIL",
  "BROWSER",
  "STRUCTURED",
  "LIGHT",
  "JUDGE",
] as const;

/**
 * Default model per provider and role. The Anthropic column is upstream
 * Signal's original choice; the OpenRouter column routes to the same Claude
 * models so prompts behave the same, and the OpenAI column uses the GPT-5 line.
 */
export const DEFAULT_MODELS: Record<AIProvider, Record<ModelRole, string>> = {
  anthropic: {
    AGENT: "claude-sonnet-4-6",
    CHAT: "claude-sonnet-4-6",
    EMAIL: "claude-opus-5",
    BROWSER: "claude-sonnet-4-6",
    STRUCTURED: "claude-sonnet-4-6",
    LIGHT: "claude-haiku-4-5-20251001",
    JUDGE: "claude-sonnet-4-6",
  },
  openai: {
    AGENT: "gpt-5.5",
    CHAT: "gpt-5.5",
    EMAIL: "gpt-5.5",
    BROWSER: "gpt-5.5",
    STRUCTURED: "gpt-5.5",
    LIGHT: "gpt-5.4-mini",
    JUDGE: "gpt-5.5",
  },
  openrouter: {
    AGENT: "anthropic/claude-sonnet-4.6",
    CHAT: "anthropic/claude-sonnet-4.6",
    EMAIL: "anthropic/claude-opus-5",
    BROWSER: "anthropic/claude-sonnet-4.6",
    STRUCTURED: "anthropic/claude-sonnet-4.6",
    LIGHT: "anthropic/claude-haiku-4.5",
    JUDGE: "anthropic/claude-sonnet-4.6",
  },
};

export const PROVIDER_KEY_ENV: Record<AIProvider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/** The configured provider. Unknown values fail loudly instead of silently falling back. */
export function getAIProvider(): AIProvider {
  const raw = env("AI_PROVIDER")?.toLowerCase();
  if (!raw) return "anthropic";
  if ((AI_PROVIDERS as readonly string[]).includes(raw)) {
    return raw as AIProvider;
  }
  throw new Error(
    `AI_PROVIDER="${raw}" is not supported. Use one of: ${AI_PROVIDERS.join(", ")}.`,
  );
}

/** Model id for a role under the active provider, honouring AI_MODEL_<ROLE>. */
export function modelIdFor(role: ModelRole): string {
  return env(`AI_MODEL_${role}`) ?? DEFAULT_MODELS[getAIProvider()][role];
}

/** API key env var name for the active provider. */
export function aiKeyEnvName(provider: AIProvider = getAIProvider()): string {
  return PROVIDER_KEY_ENV[provider];
}

export function getAIKey(
  provider: AIProvider = getAIProvider(),
): string | undefined {
  return env(PROVIDER_KEY_ENV[provider]);
}

/** Name of the missing key env var for the active provider, or null when set. */
export function missingAIKeyEnv(): string | null {
  return getAIKey() ? null : aiKeyEnvName();
}

/**
 * Hard-coded Claude ids still appear in a few places (signal recipes, older
 * call sites). Under another provider, map them onto the equivalent role so a
 * recipe written for Claude still runs.
 */
function translateForeignId(id: string, provider: AIProvider): string {
  if (provider === "anthropic") return id;
  const bare = id.replace(/^anthropic\//, "");
  if (!bare.startsWith("claude-")) return id;
  // A Claude id that is already an OpenRouter slug is valid there as-is.
  if (provider === "openrouter" && id.startsWith("anthropic/")) return id;
  if (bare.includes("opus")) return modelIdFor("EMAIL");
  if (bare.includes("haiku")) return modelIdFor("LIGHT");
  return modelIdFor("STRUCTURED");
}

/** Resolve a role name or a concrete model id to the id the active provider should call. */
export function resolveModelId(roleOrId: ModelRole | string): string {
  const provider = getAIProvider();
  if ((MODEL_ROLES as readonly string[]).includes(roleOrId)) {
    return modelIdFor(roleOrId as ModelRole);
  }
  return translateForeignId(roleOrId, provider);
}

type ProviderFactory = (modelId: string) => LanguageModel;

let cached: { key: string; factory: ProviderFactory } | null = null;

function factoryFor(provider: AIProvider): ProviderFactory {
  const apiKey = getAIKey(provider);
  const baseURL = provider === "openai" ? env("OPENAI_BASE_URL") : undefined;
  const cacheKey = `${provider}|${apiKey ?? ""}|${baseURL ?? ""}`;
  if (cached?.key === cacheKey) return cached.factory;

  let factory: ProviderFactory;
  switch (provider) {
    case "anthropic": {
      const anthropic = createAnthropic(apiKey ? { apiKey } : {});
      factory = (id) => anthropic(id);
      break;
    }
    case "openai": {
      const openai = createOpenAI({ apiKey, ...(baseURL ? { baseURL } : {}) });
      // Chat Completions keeps persisted chat history provider-neutral (the
      // Responses API stores item ids that break when switching providers).
      // AI SDK 6 turns strict JSON schema on by default for OpenAI, which
      // rejects Signal's many `.optional()` fields, so default it off.
      factory = (id) =>
        wrapLanguageModel({
          model: openai.chat(id),
          middleware: defaultSettingsMiddleware({
            settings: {
              providerOptions: { openai: { strictJsonSchema: false } },
            },
          }),
        });
      break;
    }
    case "openrouter": {
      const openrouter = createOpenRouter({
        apiKey,
        baseURL: env("OPENROUTER_BASE_URL") ?? OPENROUTER_BASE_URL,
        appName: "Signal",
        appUrl: env("NEXT_PUBLIC_APP_URL") ?? "http://localhost:3000",
      });
      factory = (id) => openrouter.chat(id) as LanguageModel;
      break;
    }
  }
  cached = { key: cacheKey, factory };
  return factory;
}

/**
 * The model to pass to generateText / streamText / generateObject.
 * Accepts a role ("LIGHT") or a concrete id (MODELS.LIGHT, a recipe's model).
 */
export function getModel(roleOrId: ModelRole | string): LanguageModel {
  const provider = getAIProvider();
  return factoryFor(provider)(resolveModelId(roleOrId));
}

/** Human-readable label for logs and usage metadata, e.g. "openrouter:anthropic/claude-haiku-4.5". */
export function modelLabel(roleOrId: ModelRole | string): string {
  return `${getAIProvider()}:${resolveModelId(roleOrId)}`;
}

/**
 * Stagehand options for the active provider. Anthropic keeps upstream's
 * built-in `anthropic/<model>` config; other providers hand Stagehand an AI SDK
 * model through its AISdkClient.
 *
 * `recipeModel` is a recipe's optional "provider/model" override; it is only
 * honoured when it matches the active provider.
 */
export async function stagehandModelOptions(recipeModel?: string): Promise<
  | { model: { modelName: string; apiKey: string } }
  | {
      llmClient: InstanceType<
        typeof import("@browserbasehq/stagehand").AISdkClient
      >;
    }
> {
  const provider = getAIProvider();
  const apiKey = getAIKey(provider);
  if (!apiKey) {
    throw new Error(
      `Stagehand needs ${aiKeyEnvName(provider)} for AI_PROVIDER=${provider}.`,
    );
  }
  if (provider === "anthropic") {
    return {
      model: {
        modelName: recipeModel?.startsWith("anthropic/")
          ? recipeModel
          : `anthropic/${modelIdFor("BROWSER")}`,
        apiKey,
      },
    };
  }
  // Stagehand 3.x bundles AI SDK 5 and only accepts LanguageModelV2 models,
  // while getModel() returns AI SDK 6 (v3) models. So Stagehand gets its own
  // model from @ai-sdk/openai-compatible 1.x (an AI SDK 5 provider) over
  // Chat Completions, which both OpenAI and OpenRouter serve.
  const [{ AISdkClient }, { createOpenAICompatible }] = await Promise.all([
    import("@browserbasehq/stagehand"),
    import("@ai-sdk/openai-compatible-v2"),
  ]);
  const override =
    recipeModel &&
    !recipeModel.startsWith("anthropic/") &&
    provider === "openai"
      ? recipeModel.replace(/^openai\//, "")
      : undefined;
  const compat = createOpenAICompatible({
    name: provider,
    apiKey,
    // Send a json_schema response_format. In plain JSON mode Claude via
    // OpenRouter answers in prose ("Here is the link: ...") and Stagehand's
    // extract/observe fail with "could not parse the response".
    supportsStructuredOutputs: true,
    baseURL:
      provider === "openrouter"
        ? (env("OPENROUTER_BASE_URL") ?? OPENROUTER_BASE_URL)
        : (env("OPENAI_BASE_URL") ?? "https://api.openai.com/v1"),
    ...(provider === "openrouter"
      ? {
          headers: {
            "HTTP-Referer":
              env("NEXT_PUBLIC_APP_URL") ?? "http://localhost:3000",
            "X-Title": "Signal",
          },
        }
      : {}),
  });
  return {
    llmClient: new AISdkClient({
      model: compat.chatModel(override ?? resolveModelId("BROWSER")),
    }),
  };
}
