import { runStdioCapability } from "@anr/mcp";
import { createWebCapability } from "./index.js";

await runStdioCapability(createWebCapability());
