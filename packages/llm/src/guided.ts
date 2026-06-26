import type { z } from "zod";
import { zodToJsonSchema } from "zod-to-json-schema";

/**
 * Convert a zod schema to the JSON Schema that vLLM's `guided_json` expects.
 *
 * UISpec is recursive (a node's children are nodes), so we must KEEP `$ref` +
 * `definitions` — inlining (`$refStrategy: "none"`) would collapse the recursion
 * to `any` and defeat guided decoding for nested UI. vLLM's guided backends
 * (xgrammar / outlines) resolve `$ref`. We only drop the `$schema` key, which
 * some backends reject.
 */
export function toGuidedJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const json = zodToJsonSchema(schema, {
    target: "jsonSchema7",
  }) as Record<string, unknown>;
  delete json.$schema;
  return json;
}
