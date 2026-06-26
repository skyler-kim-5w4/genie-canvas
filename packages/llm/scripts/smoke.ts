/**
 * Live smoke test for the configured GLM-5.1 endpoint.
 *
 *   pnpm --filter @anr/llm smoke
 *
 * Reads .env at the repo root (LLM_BASE_URL / LLM_API_KEY / LLM_MODEL /
 * LLM_FLAVOR, or RUNPOD_*). Runs two checks:
 *   1. a plain completion
 *   2. a single tool-calling round-trip (does the model emit a tool call?)
 *
 * No secrets are printed.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import { createProviderFromEnv } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../../../.env");
if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
  console.log(`[smoke] loaded env from ${envPath}`);
} else {
  console.log("[smoke] no .env file found; relying on process env");
}

async function main() {
  const provider = createProviderFromEnv();
  console.log(`[smoke] provider: ${provider.name}`);

  // 1) plain completion
  console.log("\n[smoke] (1) plain completion…");
  const r1 = await provider.generate({
    system: "You are concise.",
    messages: [{ role: "user", content: "Reply with exactly: PONG" }],
    maxTokens: 64,
  });
  console.log("  text:", JSON.stringify(r1.text.slice(0, 200)));

  // 2) tool-calling round-trip
  console.log("\n[smoke] (2) tool-calling round-trip…");
  const r2 = await provider.generate({
    system:
      "You can create notes. When the user asks to make a note, call the notes.create tool.",
    messages: [
      { role: "user", content: "Make a note titled 'Groceries' that says buy milk." },
    ],
    tools: [
      {
        name: "notes.create",
        description: "Create a note",
        parameters: {
          type: "object",
          properties: {
            title: { type: "string" },
            body: { type: "string" },
          },
          required: ["title"],
        },
      },
    ],
  });
  console.log("  text:", JSON.stringify(r2.text.slice(0, 200)));
  console.log("  toolCalls:", JSON.stringify(r2.toolCalls, null, 2));

  // 3) structured output (guided / response_format), best-effort
  console.log("\n[smoke] (3) structured output…");
  const Person = z.object({ name: z.string(), age: z.number() });
  try {
    const r3 = await provider.generate({
      messages: [
        { role: "user", content: "Give me a person named Ada who is 36, as JSON." },
      ],
      guidedJson: Person,
      maxTokens: 128,
    });
    console.log("  raw:", JSON.stringify(r3.text.slice(0, 200)));
    const parsed = Person.safeParse(JSON.parse(r3.text || "{}"));
    console.log("  zod-valid:", parsed.success);
  } catch (e) {
    console.log("  structured output not supported here:", (e as Error).message);
  }

  const ok = r1.text.length > 0 && r2.toolCalls.length > 0;
  console.log(`\n[smoke] result: ${ok ? "PASS ✅" : "PARTIAL ⚠️ (check output above)"}`);
  if (!ok) process.exitCode = 1;
}

main().catch((e) => {
  console.error("[smoke] FAILED:", e);
  process.exit(1);
});
