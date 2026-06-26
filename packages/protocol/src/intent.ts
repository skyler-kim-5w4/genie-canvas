import { z } from "zod";
import { UISpecSchema } from "./uispec.js";

export const IntentInputSchema = z.object({
  kind: z.enum(["text", "voice"]),
  text: z.string(),
});

export const LangSchema = z.enum(["en", "ko"]).default("en");
export type Lang = z.infer<typeof LangSchema>;

export const IntentTurnSchema = z.object({
  input: IntentInputSchema,
  sessionId: z.string(),
  /** UI language. "en" (default) or "ko". */
  lang: LangSchema.optional(),
});
export type IntentTurn = z.infer<typeof IntentTurnSchema>;

export const ActionTakenSchema = z.object({
  tool: z.string(),
  args: z.unknown(),
});
export type ActionTaken = z.infer<typeof ActionTakenSchema>;

/**
 * A destructive/sensitive tool the agent wants to run but is holding for the
 * user's confirmation. The orchestrator stores it and only executes on approval.
 */
export const PendingActionSchema = z.object({
  tool: z.string(),
  args: z.unknown(),
  sideEffect: z.enum(["destructive", "sensitive"]),
  label: z.string(), // human-readable description of what will happen
});
export type PendingAction = z.infer<typeof PendingActionSchema>;

export const TurnResultSchema = z.object({
  speech: z.string().optional(), // text/voice response
  ui: UISpecSchema.optional(), // UI to render on the canvas (may be absent)
  actionsTaken: z.array(ActionTakenSchema),
  /** present when a tool needs confirmation before it runs */
  confirm: PendingActionSchema.optional(),
  /** id of the canvas currently being viewed/edited, so edits persist to it */
  canvasId: z.string().optional(),
});
export type TurnResult = z.infer<typeof TurnResultSchema>;
