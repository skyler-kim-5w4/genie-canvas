import { runStdioCapability } from "@anr/mcp";
import { createGalleryCapability } from "./index.js";

await runStdioCapability(createGalleryCapability());
