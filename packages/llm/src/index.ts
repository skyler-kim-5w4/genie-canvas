export * from "./provider.js";
export * from "./guided.js";
export * from "./glm-provider.js";
export * from "./openclaw-provider.js";

import { GLMProvider, type GLMFlavor } from "./glm-provider.js";
import type { LLMProvider } from "./provider.js";

/**
 * Build the default provider from environment. Works for a hosted
 * OpenAI-compatible GLM-5.1 API (Z.ai / OpenRouter) and for self-hosted vLLM
 * (RunPod pod or serverless).
 *
 *   LLM_BASE_URL  full OpenAI-compatible base url (preferred)
 *   LLM_API_KEY   bearer token (Z.ai key / pod --api-key / RUNPOD_API_KEY)
 *   LLM_MODEL     model name (hosted: glm-5.1, vLLM: glm-5.1-fp8)
 *   LLM_FLAVOR    "openai" (hosted, default) | "vllm" (self-hosted)
 *
 * For RunPod serverless, the base url is derived from:
 *   RUNPOD_ENDPOINT_ID + RUNPOD_API_KEY  (implies vllm flavor)
 */
export function createProviderFromEnv(
  env: Record<string, string | undefined> = process.env,
): LLMProvider {
  let baseURL = env.LLM_BASE_URL;
  let apiKey = env.LLM_API_KEY;
  let flavor = env.LLM_FLAVOR as GLMFlavor | undefined;

  if (!baseURL && env.RUNPOD_ENDPOINT_ID) {
    baseURL = `https://api.runpod.ai/v2/${env.RUNPOD_ENDPOINT_ID}/openai/v1`;
    apiKey = apiKey ?? env.RUNPOD_API_KEY;
    flavor = flavor ?? "vllm";
  }

  if (!baseURL) {
    throw new Error(
      "LLM_BASE_URL (or RUNPOD_ENDPOINT_ID) must be set to create the GLM provider",
    );
  }
  if (!apiKey) {
    throw new Error(
      "LLM_API_KEY (or RUNPOD_API_KEY) must be set to create the GLM provider",
    );
  }

  // Heuristic: RunPod / localhost vLLM endpoints default to the vllm flavor.
  if (!flavor) {
    flavor = /runpod\.ai|localhost|127\.0\.0\.1|:8000/.test(baseURL)
      ? "vllm"
      : "openai";
  }

  const model = env.LLM_MODEL ?? (flavor === "vllm" ? "glm-5.1-fp8" : "glm-5.1");

  return new GLMProvider({ baseURL, apiKey, model, flavor });
}
