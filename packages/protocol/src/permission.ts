import type { SideEffect } from "./capability.js";

/**
 * destructive | sensitive tools require explicit user confirmation before
 * execution. The orchestrator enforces this: it surfaces a confirmation UI
 * (Modal) and only runs the tool after an approval action.
 */
export const REQUIRES_CONFIRMATION: readonly SideEffect[] = [
  "destructive",
  "sensitive",
];

export function requiresConfirmation(sideEffect: SideEffect): boolean {
  return REQUIRES_CONFIRMATION.includes(sideEffect);
}
