import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  IntentTurnSchema,
  RefineRequestSchema,
  TurnResultSchema,
  RefineResultSchema,
  type TurnResult,
  type PendingAction,
} from "@anr/protocol";
import { createProviderFromEnv, createOpenClawFromEnv } from "@anr/llm";
import { Agent, CapabilityRegistry, type HostCapability } from "@anr/agent";
import { connectCapability, tsxStdio, type ConnectedCapability } from "@anr/mcp";
import { ProcessSandbox } from "@anr/sandbox";
import { StateStore, createMemoryCapability, createConfigCapability } from "@anr/state";
import { notesManifest } from "@anr/cap-notes";
import { tasksManifest } from "@anr/cap-tasks";
import { calendarManifest } from "@anr/cap-calendar";
import { galleryManifest } from "@anr/cap-gallery";
import { webManifest } from "@anr/cap-web";

// Load .env from repo root if present (Node native).
const repoRoot = resolve(process.cwd(), "../..");
const envPath = resolve(repoRoot, ".env");
if (existsSync(envPath)) process.loadEnvFile(envPath);

const PORT = Number(process.env.ORCHESTRATOR_PORT ?? 8787);

// --- MCP capability servers to spawn (Phase 2) ---
const CAPABILITY_SERVERS = [
  { name: "notes", entry: resolve(repoRoot, "capabilities/notes/src/server.ts"), templates: notesManifest.templates },
  { name: "tasks", entry: resolve(repoRoot, "capabilities/tasks/src/server.ts"), templates: tasksManifest.templates },
  { name: "calendar", entry: resolve(repoRoot, "capabilities/calendar/src/server.ts"), templates: calendarManifest.templates },
  { name: "gallery", entry: resolve(repoRoot, "capabilities/gallery/src/server.ts"), templates: galleryManifest.templates },
  { name: "web", entry: resolve(repoRoot, "capabilities/web/src/server.ts"), templates: webManifest.templates },
];

const provider = createProviderFromEnv();
// Optional OpenClaw deep-agent gateway for heavy/multi-step intents. Undefined
// (disabled or unconfigured) leaves the backend behaving exactly as before.
const openclaw = createOpenClawFromEnv();
const registry = new CapabilityRegistry();
const connected: ConnectedCapability[] = [];
const sandbox = new ProcessSandbox();

// Persistent user memory + event log (SQLite via node:sqlite, no native dep).
mkdirSync(resolve(repoRoot, "data"), { recursive: true });
const store = new StateStore(resolve(repoRoot, "data/anr.sqlite"));
const memoryCap = createMemoryCapability(store);
const configCap = createConfigCapability(store);

let primaryCap: HostCapability | undefined;

// Pending destructive/sensitive actions awaiting user confirmation, by session.
const pending = new Map<string, PendingAction>();

async function init(): Promise<void> {
  // In-process capabilities (share the SQLite store with the orchestrator).
  registry.register(memoryCap);
  registry.register(configCap);

  for (const spec of CAPABILITY_SERVERS) {
    const { command, args } = tsxStdio(spec.entry);
    const conn = await connectCapability({
      name: spec.name,
      command,
      args,
      templates: spec.templates,
    });
    connected.push(conn);
    registry.register(conn.capability);
    if (!primaryCap) primaryCap = conn.capability;
    console.error(
      `[orchestrator] connected MCP capability "${spec.name}" ` +
        `(${conn.capability.tools.length} tools, ${conn.capability.resources.length} resources)`,
    );
  }
}

const agent = new Agent(provider, registry, {
  sandbox,
  routingThinking: false,
  autonomous: openclaw,
  userContext: () => {
    const facts = store.recallAll();
    if (facts.length === 0) return undefined;
    return facts.map((f) => `- ${f.key}: ${f.value}`).join("\n");
  },
});

/** Initial canvas: render the primary capability's first template with live data. */
async function homeTurn(lang: "en" | "ko" = "en"): Promise<TurnResult> {
  const cap = primaryCap;
  const tpl = cap?.templates?.[0];
  const resource = cap?.resources[0];
  let ui;
  if (cap && tpl && resource) {
    const data = await cap.readResource(resource.name);
    ui = tpl.build(data);
  }
  const name = store.recall("name");
  const greeting =
    lang === "ko"
      ? name ? `다시 오셨네요, ${name}님. 무엇을 할까요?` : "무엇을 할까요?"
      : name ? `Welcome back, ${name}. What can I do for you?` : "What would you like to do?";
  return TurnResultSchema.parse({ speech: greeting, ui, actionsTaken: [] });
}

function logEvents(
  actions: { tool: string; args?: unknown }[],
  sessionId: string,
): void {
  for (const a of actions) {
    store.appendEvent({
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      ts: Date.now(),
      capability: a.tool.split(".")[0] ?? "unknown",
      tool: a.tool,
      args: a.args,
      result: null,
      sessionId,
    });
  }
}

// --- http plumbing ---

function cors(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}
function json(res: ServerResponse, status: number, body: unknown): void {
  cors(res);
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}
function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      try {
        resolveBody(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") {
      cors(res);
      res.writeHead(204);
      res.end();
      return;
    }

    const url = req.url ?? "/";
    if (req.method === "GET" && url === "/health") {
      json(res, 200, {
        ok: true,
        phase: 4,
        provider: provider.name,
        openclaw: openclaw
          ? { name: openclaw.name, url: openclaw.url, reachable: await openclaw.health() }
          : null,
        capabilities: registry.capabilities().map((c) => c.name),
      });
      return;
    }
    if (req.method === "GET" && url.startsWith("/api/home")) {
      const lang = (new URL(url, "http://x").searchParams.get("lang") ?? "en") as "en" | "ko";
      json(res, 200, await homeTurn(lang));
      return;
    }
    if (req.method === "POST" && url === "/api/turn") {
      const intent = IntentTurnSchema.parse(await readBody(req));
      const result = await agent.runTurn(intent);
      if (result.confirm) pending.set(intent.sessionId, result.confirm);
      else pending.delete(intent.sessionId);
      logEvents(result.actionsTaken, intent.sessionId);
      json(res, 200, TurnResultSchema.parse(result));
      return;
    }
    if (req.method === "POST" && url === "/api/action") {
      const body = (await readBody(req)) as {
        tool?: string;
        args?: unknown;
        view?: string;
        sessionId?: string;
      };
      if (!body.tool) {
        json(res, 400, { error: "tool is required" });
        return;
      }
      const result = await agent.runAction({ tool: body.tool, args: body.args, view: body.view });
      const sid = body.sessionId ?? "default";
      if (result.confirm) pending.set(sid, result.confirm);
      logEvents(result.actionsTaken, sid);
      json(res, 200, TurnResultSchema.parse(result));
      return;
    }
    if (req.method === "POST" && url === "/api/confirm") {
      const body = (await readBody(req)) as { sessionId?: string };
      const sessionId = body.sessionId ?? "";
      const action = pending.get(sessionId);
      if (!action) {
        json(res, 200, { speech: "Nothing to confirm.", actionsTaken: [] });
        return;
      }
      pending.delete(sessionId);
      json(res, 200, TurnResultSchema.parse(await agent.confirmAndRun(action)));
      return;
    }
    if (req.method === "POST" && url === "/api/cancel") {
      const body = (await readBody(req)) as { sessionId?: string };
      pending.delete(body.sessionId ?? "");
      json(res, 200, { speech: "Cancelled.", actionsTaken: [] });
      return;
    }
    if (req.method === "POST" && url === "/api/refine") {
      const reqBody = RefineRequestSchema.parse(await readBody(req));
      json(res, 200, RefineResultSchema.parse(await agent.refine(reqBody)));
      return;
    }

    json(res, 404, { error: "not found" });
  } catch (err) {
    console.error("[orchestrator] error:", err);
    json(res, 500, {
      error: err instanceof Error ? err.message : "internal error",
    });
  }
});

async function shutdown(): Promise<void> {
  await Promise.allSettled([
    ...connected.map((c) => c.close()),
    sandbox.closeAll(),
  ]);
  store.close();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

init()
  .then(() => {
    server.listen(PORT, () => {
      console.log(
        `[orchestrator] MCP host listening on http://localhost:${PORT} ` +
          `(provider=${provider.name}, capabilities=[${registry
            .capabilities()
            .map((c) => c.name)
            .join(", ")}])`,
      );
    });
  })
  .catch((err) => {
    console.error("[orchestrator] failed to start:", err);
    process.exit(1);
  });
