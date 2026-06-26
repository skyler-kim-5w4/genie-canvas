import { describe, it, expect, afterAll } from "vitest";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { ProcessSandbox } from "../src/index.js";

// A pure, import-free generated capability (what the codegen prompt asks for).
const COUNTER_CODE = `
export const tools = [
  { name: "counter.inc", description: "increment", input: { type: "object", properties: {} }, sideEffect: "write" },
  { name: "counter.get", description: "get the count", input: { type: "object", properties: {} }, sideEffect: "read" }
];
let n = 0;
export async function execute(tool, args) {
  if (tool === "counter.inc") { n += 1; return { n }; }
  if (tool === "counter.get") { return { n }; }
  throw new Error("unknown tool " + tool);
}
export const resources = [{ name: "counter.state", description: "current count" }];
export async function readResource(name) { return { n }; }
`;

// Must live inside the repo: the sandbox grants fs-read on the repo root, and
// macOS tmp dirs (/var/folders, a symlink) would break module realpath resolution.
const generatedDir = join(process.cwd(), "generated", ".test");
mkdirSync(generatedDir, { recursive: true });
const sandbox = new ProcessSandbox({ generatedDir, startupTimeoutMs: 25_000 });

afterAll(async () => {
  await sandbox.closeAll();
  rmSync(generatedDir, { recursive: true, force: true });
});

describe("ProcessSandbox (real node --permission child)", () => {
  it("runs generated code in isolation and exposes it as a capability", async () => {
    const cap = await sandbox.run({
      name: "counter",
      purpose: "count things",
      code: COUNTER_CODE,
    });

    const toolNames = cap.tools.map((t) => t.name).sort();
    expect(toolNames).toEqual(["counter.get", "counter.inc"]);
    // side-effect classification survived the MCP round-trip
    expect(cap.tools.find((t) => t.name === "counter.inc")?.sideEffect).toBe("write");

    await cap.execute("counter.inc", {});
    await cap.execute("counter.inc", {});
    const got = (await cap.execute("counter.get", {})) as { n: number };
    expect(got.n).toBe(2);

    const state = (await cap.readResource("counter.state")) as { n: number };
    expect(state.n).toBe(2);
  }, 30_000);
});
