/**
 * notes MCP server entry. Spawned over stdio by the orchestrator (MCP host).
 *   node --import tsx capabilities/notes/src/server.ts
 */
import { runStdioCapability } from "@anr/mcp";
import { createNotesCapability, seedCanvases } from "./index.js";

// Seed the pinned setup + credentials canvases so they're always at the top.
await runStdioCapability(createNotesCapability(seedCanvases()));
