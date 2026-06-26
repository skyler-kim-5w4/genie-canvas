import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { connectCapability, type ConnectedCapability } from "@anr/mcp";
import type {
  GeneratedCapabilityRequest,
  HostCapability,
  Sandbox,
} from "@anr/agent";

export interface ProcessSandboxOptions {
  /** where generated module + metadata files are written */
  generatedDir?: string;
  /** ms to wait for the sandboxed server to come up */
  startupTimeoutMs?: number;
  /** soft memory cap for the child (MB) */
  maxOldSpaceMb?: number;
}

/**
 * Runs each generated capability as its own `node --permission` child process
 * (no child_process, no fs writes, scoped fs reads) speaking MCP over stdio.
 * Network is not covered by Node's permission model, so the agent additionally
 * static-scans generated code before it ever reaches here.
 */
export class ProcessSandbox implements Sandbox {
  private readonly generatedDir: string;
  private readonly startupTimeoutMs: number;
  private readonly maxOldSpaceMb: number;
  private readonly runEntry: string;
  private readonly repoRoot: string;
  private readonly connections: ConnectedCapability[] = [];

  constructor(opts: ProcessSandboxOptions = {}) {
    const here = dirname(fileURLToPath(import.meta.url)); // <repo>/sandbox/src
    this.runEntry = resolve(here, "run-capability.mjs");
    this.repoRoot = resolve(here, "../.."); // <repo> (holds node_modules)
    this.generatedDir = opts.generatedDir ?? resolve(here, "../generated");
    this.startupTimeoutMs = opts.startupTimeoutMs ?? 20_000;
    this.maxOldSpaceMb = opts.maxOldSpaceMb ?? 128;
    mkdirSync(this.generatedDir, { recursive: true });
  }

  async run(req: GeneratedCapabilityRequest): Promise<HostCapability> {
    const modulePath = resolve(this.generatedDir, `${req.name}.mjs`);
    writeFileSync(modulePath, req.code, "utf8");

    // Read-only access to exactly: the repo (node_modules + sandbox runner) and
    // the generated-module dir. No fs writes, no child processes, no workers.
    const command = process.execPath;
    const args = [
      "--permission",
      `--allow-fs-read=${this.repoRoot}`,
      `--allow-fs-read=${this.generatedDir}`,
      `--max-old-space-size=${this.maxOldSpaceMb}`,
      this.runEntry,
      modulePath,
      req.name,
    ];

    const conn = await this.withTimeout(
      connectCapability({ name: req.name, command, args }),
      this.startupTimeoutMs,
      `sandbox "${req.name}" did not start in time`,
    );
    this.connections.push(conn);

    // Persist metadata so the capability can be reconstructed later.
    writeFileSync(
      resolve(this.generatedDir, `${req.name}.json`),
      JSON.stringify(
        {
          name: req.name,
          purpose: req.purpose,
          tools: conn.capability.tools.map((t) => ({
            name: t.name,
            sideEffect: t.sideEffect,
          })),
          createdAt: Date.now(),
        },
        null,
        2,
      ),
      "utf8",
    );

    return conn.capability;
  }

  async closeAll(): Promise<void> {
    await Promise.allSettled(this.connections.map((c) => c.close()));
    this.connections.length = 0;
  }

  private async withTimeout<T>(
    p: Promise<T>,
    ms: number,
    message: string,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    });
    try {
      return await Promise.race([p, timeout]);
    } finally {
      clearTimeout(timer!);
    }
  }
}
