import { runStdioCapability } from "@anr/mcp";
import { createTasksCapability } from "./index.js";

await runStdioCapability(createTasksCapability());
