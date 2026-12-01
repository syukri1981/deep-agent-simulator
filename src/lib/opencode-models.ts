import type { Provider } from "./types";

/**
 * Browser-safe OpenCode Console / Inference API metadata and endpoint resolver.
 *
 * OpenCode exposes two distinct plans under `opencode.ai/inference`:
 * - Pay-as-you-go (`opencode_payg`): `https://opencode.ai/inference/openai/v1/chat/completions`
 * - OpenCode Go (`opencode`): `https://opencode.ai/inference/go/openai/v1/chat/completions`
 *
 * Both translate across model families when called on the OpenAI Chat Completions path
 * (`https://opencode.ai/docs/console/harnesses#base-urls`). Free-tier chat models require the
 * OpenCode CLI and return HTTP 403 for external API keys, so presets include paid chat models.
 */
export const OPENCODE_DOCS_MODELS_URL = "https://opencode.ai/docs/models/";
export const OPENCODE_MODELS_LIST_URL = "https://opencode.ai/inference/v1/models";
export const OPENCODE_PAYG_ENDPOINT = "https://opencode.ai/inference/openai/v1/chat/completions";
export const OPENCODE_GO_ENDPOINT = "https://opencode.ai/inference/go/openai/v1/chat/completions";

export interface OpenCodePresetModel {
  modelId: string;
  label: string;
  family: string;
}

export const OPENCODE_PAYG_PRESET_MODELS: readonly OpenCodePresetModel[] = [
  { modelId: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", family: "Anthropic" },
  { modelId: "claude-opus-5-5", label: "Claude Opus 5.5", family: "Anthropic" },
  { modelId: "claude-haiku-5-5", label: "Claude Haiku 5.5", family: "Anthropic" },
  { modelId: "gpt-6.2-astra", label: "GPT 6.2 Astra", family: "OpenAI" },
  { modelId: "gpt-6.1-sol", label: "GPT 6.1 Sol", family: "OpenAI" },
  { modelId: "gpt-6-luna", label: "GPT 6 Luna", family: "OpenAI" },
  { modelId: "gemini-4-argon", label: "Gemini 4 Argon", family: "Google" },
  { modelId: "gemini-3.8-flash", label: "Gemini 3.8 Flash", family: "Google" },
  { modelId: "kimi-k3", label: "Kimi K3", family: "Moonshot" },
  { modelId: "glm-5.3", label: "GLM 5.3", family: "Z.AI" },
  { modelId: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash", family: "DeepSeek" },
  { modelId: "qwen3.8-max", label: "Qwen3.8 Max", family: "Qwen" },
  { modelId: "minimax-m3", label: "MiniMax M3", family: "MiniMax" },
  { modelId: "grok-4.7", label: "Grok 4.7", family: "xAI" },
  { modelId: "mistral-large-4", label: "Mistral Large 4", family: "Mistral" },
];

export function isOpenCodeProvider(provider: Provider | string): boolean {
  return provider === "opencode" || provider === "opencode_payg";
}

export function resolveProviderEndpoint(provider: Provider, modelId: string): string {
  switch (provider) {
    case "openai":
      return "https://api.openai.com/v1/chat/completions";
    case "opencode":
      return OPENCODE_GO_ENDPOINT;
    case "opencode_payg":
      return OPENCODE_PAYG_ENDPOINT;
    case "anthropic":
      return "https://api.anthropic.com/v1/messages";
    case "google":
      return `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`;
  }
}
