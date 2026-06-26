import { z } from "zod";

/**
 * Common event log. Each capability owns its own data tables; every tool call
 * also appends here for history / undo inference.
 */
export const EventLogEntrySchema = z.object({
  id: z.string(),
  ts: z.number(),
  capability: z.string(),
  tool: z.string(),
  args: z.unknown(),
  result: z.unknown(),
  sessionId: z.string(),
});
export type EventLogEntry = z.infer<typeof EventLogEntrySchema>;
