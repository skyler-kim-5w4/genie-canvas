import { describe, it, expect } from "vitest";
import { UISpecSchema } from "@anr/protocol";
import { toGuidedJsonSchema, createProviderFromEnv, GLMProvider } from "../src/index.js";

describe("toGuidedJsonSchema", () => {
  it("produces a $schema-free JSON schema object for UISpec", () => {
    const json = toGuidedJsonSchema(UISpecSchema);
    expect(json).toBeTypeOf("object");
    expect(json.$schema).toBeUndefined();
    // UISpec is an object with a "type" enum property
    expect(JSON.stringify(json)).toContain("Screen");
  });
});

describe("createProviderFromEnv", () => {
  it("builds a GLMProvider from explicit base url + key", () => {
    const p = createProviderFromEnv({
      LLM_BASE_URL: "http://localhost:8000/v1",
      LLM_API_KEY: "test-key",
      LLM_MODEL: "glm-5.1-fp8",
    });
    expect(p).toBeInstanceOf(GLMProvider);
    expect(p.name).toBe("glm-5.1-fp8");
  });

  it("derives the serverless base url from a RunPod endpoint id", () => {
    const p = createProviderFromEnv({
      RUNPOD_ENDPOINT_ID: "abc123",
      RUNPOD_API_KEY: "rp-key",
    });
    expect(p).toBeInstanceOf(GLMProvider);
  });

  it("throws when no base url or endpoint id is available", () => {
    expect(() => createProviderFromEnv({})).toThrow(/LLM_BASE_URL/);
  });

  it("throws when no api key is available", () => {
    expect(() =>
      createProviderFromEnv({ LLM_BASE_URL: "http://x/v1" }),
    ).toThrow(/LLM_API_KEY/);
  });
});

describe("GLMProvider flavor branching (buildBody)", () => {
  const opts = (extra: Record<string, unknown> = {}) => ({
    messages: [{ role: "user" as const, content: "hi" }],
    ...extra,
  });

  it("hosted 'openai' flavor: response_format json_schema, no vLLM extras", () => {
    const p = new GLMProvider({
      baseURL: "https://api.z.ai/api/paas/v4",
      apiKey: "k",
      flavor: "openai",
    });
    const body = p.buildBody(opts({ guidedJson: UISpecSchema }));
    expect(body.model).toBe("glm-5.1");
    expect(body.temperature).toBe(1.0);
    expect(body.guided_json).toBeUndefined();
    expect(body.chat_template_kwargs).toBeUndefined();
    expect(body.response_format).toMatchObject({ type: "json_schema" });
  });

  it("self-hosted 'vllm' flavor: guided_json + thinking, no response_format", () => {
    const p = new GLMProvider({
      baseURL: "http://localhost:8000/v1",
      apiKey: "k",
      flavor: "vllm",
    });
    const body = p.buildBody(opts({ guidedJson: UISpecSchema }));
    expect(body.model).toBe("glm-5.1-fp8");
    expect(body.guided_json).toBeTypeOf("object");
    expect(body.response_format).toBeUndefined();
    expect(body.chat_template_kwargs).toEqual({ enable_thinking: true });
  });

  it("passes tools through in OpenAI function format", () => {
    const p = new GLMProvider({ baseURL: "http://x/v1", apiKey: "k" });
    const body = p.buildBody(
      opts({
        tools: [
          { name: "notes.create", description: "d", parameters: { type: "object" } },
        ],
      }),
    );
    expect(Array.isArray(body.tools)).toBe(true);
    expect(body.tool_choice).toBe("auto");
  });
});
