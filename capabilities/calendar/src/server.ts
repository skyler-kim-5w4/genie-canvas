import { runStdioCapability } from "@anr/mcp";
import { createCalendarCapability } from "./index.js";

await runStdioCapability(createCalendarCapability());
