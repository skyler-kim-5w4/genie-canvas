import { z } from "zod";
import { UISpecSchema } from "./uispec.js";

/**
 * Live UI refinement. Users issue natural-language commands over a rendered
 * screen ("turn this list into a card grid", "sort by date", "make it bigger").
 */
export const RefineRequestSchema = z.object({
  current: UISpecSchema, // current screen spec
  command: z.string(),
  context: z.unknown().optional(), // related data/resources
});
export type RefineRequest = z.infer<typeof RefineRequestSchema>;

export const RefineResultSchema = z.object({
  next: UISpecSchema, // updated spec (full spec, schema-guaranteed via guided JSON)
  note: z.string().optional(), // one-line description of what changed
});
export type RefineResult = z.infer<typeof RefineResultSchema>;
