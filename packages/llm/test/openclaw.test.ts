import { describe, it, expect } from "vitest";
import { OpenClawProvider, createOpenClawFromEnv } from "../src/index.js";

describe("createOpenClawFromEnv", () => {
  it("returns undefined when disabled or unset", () => {
    expect(createOpenClawFromEnv({})).toBeUndefined();
    expect(createOpenClawFromEnv({ OPENCLAW_ENABLED: "0" })).toBeUndefined();
    expect(createOpenClawFromEnv({ OPENCLAW_ENABLED: "false" })).toBeUndefined();
  });

  it("builds a provider when enabled, with sensible defaults", () => {
    const p = createOpenClawFromEnv({ OPENCLAW_ENABLED: "1" });
    expect(p).toBeInstanceOf(OpenClawProvider);
    expect(p?.url).toBe("http://127.0.0.1:18789");
    expect(p?.name).toBe("openclaw:openclaw");
  });

  it("honors url/model overrides and trims a trailing slash", () => {
    const p = createOpenClawFromEnv({
      OPENCLAW_ENABLED: "true",
      OPENCLAW_URL: "http://gateway.local:9000/",
      OPENCLAW_MODEL: "glm-5.2",
    });
    expect(p?.url).toBe("http://gateway.local:9000");
    expect(p?.name).toBe("openclaw:glm-5.2");
  });
});

describe("OpenClawProvider", () => {
  it("requires a url", () => {
    expect(() => new OpenClawProvider({ url: "" })).toThrow();
  });

  it("exposes the normalized gateway origin and model in its name", () => {
    const p = new OpenClawProvider({ url: "http://127.0.0.1:18789", model: "openclaw" });
    expect(p.url).toBe("http://127.0.0.1:18789");
    expect(p.name).toBe("openclaw:openclaw");
  });
});
