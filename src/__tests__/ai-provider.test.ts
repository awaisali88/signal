import { afterEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_MODELS,
  getAIProvider,
  getModel,
  missingAIKeyEnv,
  modelIdFor,
  resolveModelId,
  stagehandModelOptions,
} from "@/lib/ai/provider";
import { MODELS } from "@/lib/ai/models";
import { INTEGRATIONS } from "@/lib/integrations";

const ENV_KEYS = [
  "AI_PROVIDER",
  "AI_MODEL_LIGHT",
  "AI_MODEL_CHAT",
  "AI_MODEL_JUDGE",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "OPENROUTER_API_KEY",
];

afterEach(() => {
  vi.unstubAllEnvs();
});

function setEnv(values: Record<string, string>) {
  for (const key of ENV_KEYS) vi.stubEnv(key, "");
  for (const [k, v] of Object.entries(values)) vi.stubEnv(k, v);
}

describe("AI provider switch", () => {
  it("defaults to anthropic with upstream's models", () => {
    setEnv({});
    expect(getAIProvider()).toBe("anthropic");
    expect(MODELS.CHAT).toBe("claude-sonnet-4-6");
    expect(MODELS.EMAIL).toBe("claude-opus-5");
  });

  it("follows AI_PROVIDER for every role", () => {
    setEnv({ AI_PROVIDER: "OpenRouter" });
    expect(getAIProvider()).toBe("openrouter");
    expect(MODELS.LIGHT).toBe(DEFAULT_MODELS.openrouter.LIGHT);

    setEnv({ AI_PROVIDER: "openai" });
    expect(MODELS.CHAT).toBe(DEFAULT_MODELS.openai.CHAT);
  });

  it("keeps the employer judge off the cheap LIGHT model by default", () => {
    // Overriding LIGHT to a nano-class model must not take the judge with it.
    for (const provider of ["anthropic", "openai", "openrouter"] as const) {
      setEnv({ AI_PROVIDER: provider, AI_MODEL_LIGHT: "openai/gpt-5-nano" });
      expect(MODELS.JUDGE).toBe(DEFAULT_MODELS[provider].STRUCTURED);
    }
    setEnv({ AI_PROVIDER: "openrouter", AI_MODEL_JUDGE: "openai/gpt-5.5" });
    expect(MODELS.JUDGE).toBe("openai/gpt-5.5");
  });

  it("honours per-role overrides", () => {
    setEnv({
      AI_PROVIDER: "openrouter",
      AI_MODEL_LIGHT: "google/gemini-2.5-flash",
    });
    expect(modelIdFor("LIGHT")).toBe("google/gemini-2.5-flash");
    expect(modelIdFor("CHAT")).toBe(DEFAULT_MODELS.openrouter.CHAT);
  });

  it("rejects an unknown provider instead of falling back silently", () => {
    setEnv({ AI_PROVIDER: "gemini" });
    expect(() => getAIProvider()).toThrow(/not supported/);
  });

  it("maps hard-coded Claude ids onto the active provider's roles", () => {
    setEnv({ AI_PROVIDER: "openai" });
    expect(resolveModelId("claude-haiku-4-5")).toBe(
      DEFAULT_MODELS.openai.LIGHT,
    );
    expect(resolveModelId("claude-opus-5")).toBe(DEFAULT_MODELS.openai.EMAIL);
    expect(resolveModelId("claude-sonnet-4-6")).toBe(
      DEFAULT_MODELS.openai.STRUCTURED,
    );
    expect(resolveModelId("gpt-5.4-nano")).toBe("gpt-5.4-nano");

    setEnv({ AI_PROVIDER: "openrouter" });
    expect(resolveModelId("anthropic/claude-opus-5")).toBe(
      "anthropic/claude-opus-5",
    );

    setEnv({ AI_PROVIDER: "anthropic" });
    expect(resolveModelId("claude-haiku-4-5")).toBe("claude-haiku-4-5");
  });

  it("builds a model object for each provider", () => {
    for (const [provider, key] of [
      ["anthropic", "ANTHROPIC_API_KEY"],
      ["openai", "OPENAI_API_KEY"],
      ["openrouter", "OPENROUTER_API_KEY"],
    ] as const) {
      setEnv({ AI_PROVIDER: provider, [key]: "test-key" });
      const model = getModel("LIGHT") as { modelId?: string };
      expect(model.modelId).toBe(DEFAULT_MODELS[provider].LIGHT);
    }
  });

  it("reports the missing key for the active provider", () => {
    setEnv({ AI_PROVIDER: "openrouter" });
    expect(missingAIKeyEnv()).toBe("OPENROUTER_API_KEY");
    setEnv({ AI_PROVIDER: "openrouter", OPENROUTER_API_KEY: "test-key" });
    expect(missingAIKeyEnv()).toBeNull();
  });

  it("points the required-key banner at the active provider", () => {
    const ai = INTEGRATIONS.find(
      (i) => i.category === "ai" && i.severity === "required",
    );
    setEnv({ AI_PROVIDER: "openai" });
    expect(ai?.envVars).toEqual(["OPENAI_API_KEY"]);
    setEnv({});
    expect(ai?.envVars).toEqual(["ANTHROPIC_API_KEY"]);
  });

  it("gives Stagehand an AI SDK client outside Anthropic", async () => {
    setEnv({ AI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "test-key" });
    expect(await stagehandModelOptions()).toEqual({
      model: {
        modelName: `anthropic/${DEFAULT_MODELS.anthropic.BROWSER}`,
        apiKey: "test-key",
      },
    });

    // Stagehand 3.x bundles AI SDK 5, which rejects anything but v2 models
    // ("Unsupported model version v3"), so check the version it receives.
    for (const [provider, key] of [
      ["openrouter", "OPENROUTER_API_KEY"],
      ["openai", "OPENAI_API_KEY"],
    ] as const) {
      setEnv({ AI_PROVIDER: provider, [key]: "test-key" });
      const opts = await stagehandModelOptions("anthropic/claude-sonnet-4-6");
      expect("llmClient" in opts).toBe(true);
      const model = (
        opts as unknown as {
          llmClient: {
            model: {
              specificationVersion: string;
              modelId: string;
              supportsStructuredOutputs?: boolean;
            };
          };
        }
      ).llmClient.model;
      expect(model.specificationVersion).toBe("v2");
      expect(model.modelId).toBe(DEFAULT_MODELS[provider].BROWSER);
      // JSON mode lets Claude answer in prose; Stagehand needs schema output.
      expect(model.supportsStructuredOutputs).toBe(true);
    }
    // A cold import of Stagehand can take longer than vitest's 5s default.
  }, 30_000);
});
