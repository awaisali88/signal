import { modelIdFor, type ModelRole } from "./provider";

/**
 * Model id per task role for the active AI provider (AI_PROVIDER).
 *
 * Each value is resolved on read, so it follows AI_PROVIDER and any
 * AI_MODEL_<ROLE> override. Pass these to getModel() from ./provider.
 */
function role(name: ModelRole) {
  return {
    get: () => modelIdFor(name),
    enumerable: true,
  } as const;
}

export const MODELS = Object.defineProperties(
  {} as Readonly<Record<ModelRole, string>>,
  {
    AGENT: role("AGENT"),
    CHAT: role("CHAT"),
    EMAIL: role("EMAIL"),
    BROWSER: role("BROWSER"),
    STRUCTURED: role("STRUCTURED"),
    LIGHT: role("LIGHT"),
  },
);
